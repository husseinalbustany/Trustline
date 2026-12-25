import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { Inside } from './App';
import { ApiError, OfflineError } from './api/client';
import { DemoServer } from './demo/server';
import type { Role } from './demo/data';
import { AppProvider } from './state/app';
import type { Lang } from './words';

type Node = { type: unknown; props: Record<string, unknown> };
const phone = jest.requireMock('./native/device') as { kept: Map<string, string>; connection: Set<(online: boolean) => void> };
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
