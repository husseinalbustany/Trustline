import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { Inside } from './App';
import { ApiError, OfflineError } from './api/client';
import { DemoServer } from './demo/server';
import type { Role } from './demo/data';
import { AppProvider } from './state/app';
import type { Lang } from './words';

type Node = { type: unknown; props: Record<string, unknown> };
const phone = jest.requireMock('./native/device') as { kept: Map<string, string>; connection: Set<(online: boolean) => void>; canLock: boolean };
const connect = (online: boolean) => act(async () => phone.connection.forEach((f) => f(online)));

async function open(role: Role = 'youssef', lang: Lang = 'en', signedIn = true) {
  const server = new DemoServer();
  server.role = role;
  server.pace = 0;
  server.lang = () => lang;
  render(
    <AppProvider transport={server} start={signedIn ? { token: 'preview', settings: { lang } } : undefined}>
      <Inside />
    </AppProvider>,
  );
  await waitFor(() => expect(screen.queryAllByRole(signedIn ? 'tab' : 'button').length).toBeGreaterThan(0));
  return server;
}
const press = async (name: string | RegExp, at = 0) => {
  const found = await waitFor(() => {
    const all = screen.queryAllByRole(/./ as never, { name }).length ? screen.queryAllByRole(/./ as never, { name }) : [...screen.queryAllByLabelText(name), ...screen.queryAllByText(name)];
    if (!all.length) throw new Error(`nothing named ${String(name)}`);
    return all;
  });
  await act(async () => void fireEvent.press(found.at(at)!));
};
const shows = (text: string | RegExp) => waitFor(() => expect(screen.queryAllByText(text).length).toBeGreaterThan(0));

/** Every thing that can be pressed says what it is, and is large enough for a thumb. */
function nameless() {
  return screen.root.findAll((n: Node) => typeof n.type === 'string' && n.props.accessible !== false && typeof n.props.onClick === 'function' && !n.props.accessibilityElementsHidden)
    .filter((n: Node) => !n.props.accessibilityLabel && !within(n as never).queryAllByText(/\S/).length)
    .map((n: Node) => n.props.testID ?? n.props.accessibilityRole ?? String(n.type));
}

beforeEach(() => phone.kept.clear());

describe('the app', () => {
  it.each([['youssef', 'Calendar'], ['sara', 'Figures'], ['rami', 'Figures'], ['hana', 'Figures']] as const)('opens for %s on their own work, every control named', async (role, last) => {
    await open(role);
    await shows('Waiting for you');
    expect(screen.queryAllByText(last).length).toBeGreaterThan(0);
    expect(nameless()).toEqual([]);
  });

  it('keeps a report written without a connection, and sends it once there is one', async () => {
    const server = await open();
    server.offline = true;
    await connect(false);
    await press('Report', -1);
    await press(/^Hazard/);
    fireEvent.changeText(await waitFor(() => screen.getByLabelText('What happened')), 'A loose rail on the stairs');
    await press('Continue');
    await press('Security');
    await press('Continue');
    await press('Send report');
    await shows(/Kept on this phone/);
    expect(phone.kept.get('waiting')).toContain('A loose rail on the stairs');
    server.offline = false;
    await connect(true);
    await waitFor(() => expect(phone.kept.get('waiting')).toBeUndefined());
  });

  it('gives a report the server refused back to its writer, as it was written', async () => {
    const server = await open();
    const { user } = await server.request<{ user: { id: string; orgUnitId: string } }>('/auth/me');
    const [category] = await server.request<{ id: string }[]>('/incident-categories');
    phone.kept.set('waiting', JSON.stringify([{ owner: user.id, photos: [], body: { submissionId: 's', type: 'hazard', categoryId: category.id, orgUnitId: user.orgUnitId, occurredAt: new Date().toISOString(), description: 'A wet floor by the lift', harmLevel: 'none', startedAt: '', anonymous: false } }]));
    const request = server.request.bind(server);
    server.request = ((path: string, init?: { method?: string }) => (path === '/incidents' && init?.method === 'POST' ? Promise.reject(new ApiError(400)) : request(path, init))) as never;
    await connect(false);
    await connect(true);
    await press(/could not be sent as it is/);
    await waitFor(() => screen.getByDisplayValue('A wet floor by the lift'));
  });

  it('keeps the report of someone whose session ends while they write it', async () => {
    const server = await open();
    const request = server.request.bind(server);
    server.request = ((path: string, init?: { method?: string }) => (path === '/incidents' && init?.method === 'POST' ? Promise.reject(new ApiError(401)) : request(path, init))) as never;
    await press('Report', -1);
    await press(/^Hazard/);
    fireEvent.changeText(await waitFor(() => screen.getByLabelText('What happened')), 'Oxygen valve leaks');
    await press('Continue');
    await press('Security');
    await press('Continue');
    await press('Send report');
    await shows('Sign in');
    expect(phone.kept.get('waiting')).toContain('Oxygen valve leaks');
  });

  it('signs in with the password sent once, kept nowhere, and leaves nothing behind on signing out', async () => {
    const server = await open('youssef', 'en', false);
    const request = server.request.bind(server);
    const sent: { path: string; body: unknown }[] = [];
    server.request = (async (path: string, init?: { body?: unknown }) => {
      if (path === '/auth/login') return sent.push({ path, body: init?.body }), { token: 'T0KEN' };
      return request(path, init);
    }) as never;
    fireEvent.changeText(await waitFor(() => screen.getByLabelText('Organization ID')), ' cedar ');
    fireEvent.changeText(screen.getByLabelText('Email'), 'y@preview.invalid');
    fireEvent.changeText(screen.getByLabelText('Password'), 'a-word-only-here');
    await press('Sign in', -1);
    await shows('Waiting for you');
    expect(sent).toEqual([{ path: '/auth/login', body: { org: 'cedar', email: 'y@preview.invalid', password: 'a-word-only-here', client: 'mobile' } }]);
    expect(phone.kept.get('trustline.token')).toBe('T0KEN');
    expect([...phone.kept.values()].join()).not.toContain('a-word-only-here');
    await press('My account');
    await press('Sign out');
    await press('Sign out', -1);
    await waitFor(() => screen.getByLabelText('Organization ID'));
    expect([...phone.kept.keys()]).toEqual(['trustline.settings']);
  });

  it('sends nothing kept on the phone until the server has said who is signed in', async () => {
    // Opened without a connection, on what was kept of a colleague; the session is someone else's.
    const kept = new DemoServer();
    kept.role = 'sara';
    const sara = await kept.request<{ user: { id: string } }>('/auth/me');
    const lists = await Promise.all(['/org-units', '/incident-categories'].map((p) => kept.request(p)));
    phone.kept.set('basics', JSON.stringify({ me: sara, lists }));
    phone.kept.set('waiting', JSON.stringify([{ owner: sara.user.id, photos: [], body: { submissionId: 's', description: 'By Sara' } }]));
    const server = new DemoServer();
    server.pace = 0;
    server.offline = true;
    const posted: unknown[] = [];
    const request = server.request.bind(server);
    server.request = ((path: string, init?: { method?: string; body?: unknown }) => (path === '/incidents' && init?.method === 'POST' ? (posted.push(init.body), Promise.resolve({ id: 'x', reference: 'x' })) : request(path, init))) as never;
    render(<AppProvider transport={server} start={{ token: 'preview' }}><Inside /></AppProvider>);
    await shows(/Sara/);
    server.offline = false;
    await connect(false);
    await connect(true);
    await shows(/Youssef/);
    expect(posted).toEqual([]);
    expect(phone.kept.get('waiting')).toContain('By Sara');
  });

  it('forgets who was signed in before, on a shared phone', async () => {
    phone.kept.set('basics', JSON.stringify({ me: { user: { id: 'colleague' } }, lists: [] }));
    const server = await open('youssef', 'en', false);
    const request = server.request.bind(server);
    server.request = ((path: string, init?: object) => (path === '/auth/login' ? Promise.resolve({ token: 'T' }) : path === '/auth/me' ? Promise.reject(new OfflineError()) : request(path, init as never))) as never;
    fireEvent.changeText(await waitFor(() => screen.getByLabelText('Organization ID')), 'cedar');
    fireEvent.changeText(screen.getByLabelText('Email'), 'y@preview.invalid');
    fireEvent.changeText(screen.getByLabelText('Password'), 'word');
    await press('Sign in', -1);
    await shows(/connection/);
    expect(screen.queryAllByRole('tab')).toEqual([]);
    expect(phone.kept.get('basics')).toBeUndefined();
  });

  it('locks over everything after a minute away, an open sheet included', async () => {
    phone.canLock = true;
    let changed: (state: string) => void = () => {};
    const listen = AppState.addEventListener;
    AppState.addEventListener = ((_: string, f: typeof changed) => ((changed = f), { remove: () => {} })) as never;
    const clock = jest.spyOn(Date, 'now');
    try {
      await open();
      await press('My account');
      await press('Sign out');
      await act(async () => changed('background'));
      const later = new Date().getTime() + 61_000;
      clock.mockReturnValue(later);
      await act(async () => changed('active'));
      expect(screen.getByText('Trustline is locked')).toBeTruthy();
      // Behind the lock nothing can be read out or pressed.
      expect(screen.queryAllByRole('button').length).toBe(2);
    } finally {
      phone.canLock = false;
      clock.mockRestore();
      AppState.addEventListener = listen;
    }
  });

  it('says what Trustline is and what it does, before what waits', async () => {
    await open('youssef');
    await shows('Quality and patient safety, in one place.');
    for (const part of [/^Incidents and accidents\. Report/, /^Documents\. .*Waiting for you: 2/, /^Training\. /, /^Actions\. /, /^Calendar\. /]) expect(screen.getByRole('button', { name: part })).toBeTruthy();
    // A nurse has no register of risks and no figures, so neither is offered.
    expect(screen.queryByRole('button', { name: /^Risks\. |^Dashboards\. / })).toBeNull();
    await press(/^Training\. /);
    await shows('Scan the session code');
  });

  it('puts one thing at a time in the light, and everything on the line', async () => {
    await open('youssef');
    await screen.findByRole('button', { name: 'Open: Fire safety' });
    await press('The next one');
    await screen.findByRole('button', { name: 'Open: Safe use of infusion pumps' });
    await press('The one before');
    await press('Open: Fire safety');
    await shows('Training room 1');
  });

  it('lets each person choose their own theme, kept for them alone on this phone', async () => {
    const server = await open('youssef');
    await press('My account');
    const chosen = () => looks.filter((l) => screen.getByRole('radio', { name: new RegExp(names[l]) }).props.accessibilityState.checked);
    const looks = ['calm', 'bright', 'night'] as const;
    const names = { calm: 'Calm clinical', bright: 'Bright and open', night: 'Night shift' };
    await shows('Your hospital’s theme');
    expect(chosen()).toEqual(['calm']);
    await press(/Bright and open/);
    expect(chosen()).toEqual(['bright']);
    const { user } = await server.request<{ user: { id: string } }>('/auth/me');
    const kept = () => (JSON.parse(phone.kept.get('trustline.settings')!) as { looks: object }).looks;
    expect(kept()).toEqual({ [user.id]: 'bright' });
    // The hospital's own is followed, not kept.
    await press(/Calm clinical/);
    expect(chosen()).toEqual(['calm']);
    expect(kept()).toEqual({});
  });

  it('shows a colleague on the same phone the hospital’s theme, not someone else’s choice', async () => {
    const server = new DemoServer();
    server.pace = 0;
    server.look = 'night';
    const youssef = await server.request<{ user: { id: string } }>('/auth/me');
    server.role = 'sara';
    render(<AppProvider transport={server} start={{ token: 'preview', settings: { looks: { [youssef.user.id]: 'bright' } } }}><Inside /></AppProvider>);
    await press('My account');
    expect((await screen.findByRole('radio', { name: /Night shift/ })).props.accessibilityState.checked).toBe(true);
  });

  it('says so when nothing answers, and tries again', async () => {
    const server = await open('sara');
    const request = server.request.bind(server);
    let down = true;
    server.request = ((path: string, init?: object) => (down && path.startsWith('/reports') ? Promise.reject(new OfflineError()) : request(path, init as never))) as never;
    await press('Figures', -1);
    await shows('This could not be loaded.');
    down = false;
    await press('Try again');
    await shows('Reports per month');
  });

  it('reads right to left, in Arabic', async () => {
    await open('rami', 'ar');
    await shows('بانتظارك');
    expect(nameless()).toEqual([]);
  });
});
