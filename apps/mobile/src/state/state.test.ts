import { ApiError, liveTransport, OfflineError, sessionOver, wordsOf, type Transport } from '../api/client';
import { Store } from '../api/store';
import { Outbox, type ReportBody } from './outbox';

const answer = (status: number, body?: unknown, headers: Record<string, string> = {}) =>
  ({ ok: status < 400, status, headers: { get: (k: string) => headers[k] ?? null }, json: async () => body }) as unknown as Response;
const body = (n: number): ReportBody => ({ submissionId: `s${n}`, type: 'hazard', categoryId: 'c', orgUnitId: 'u', occurredAt: '', description: `report ${n}`, harmLevel: 'none', startedAt: '', anonymous: false });
function box() {
  let file: string | null = null;
  const sealed = { read: async () => file, write: async (text: string) => void (file = text), clear: async () => void (file = null) };
  return { outbox: new Outbox(sealed), held: () => file };
}
/** A server that knows what it already has, by the report's own number. */
function server(rules: Record<string, () => never> = {}) {
  const got: string[] = [];
  const photos: string[] = [];
  const transport = {
    request: async (_: string, init: { body: ReportBody }) => {
      rules[init.body.submissionId]?.();
      if (!got.includes(init.body.submissionId)) got.push(init.body.submissionId);
      return { id: `i-${init.body.submissionId}`, reference: 'INC' };
    },
    upload: async (path: string) => (rules.upload?.(), photos.push(path), {}),
    picture: async () => '',
  } as unknown as Transport;
  return { transport, got, photos };
}

describe('the server link', () => {
  it('sends the session as a bearer token, never a cookie, and nothing of it before signing in', async () => {
    const asked: RequestInit[] = [];
    let token: string | null = null;
    const link = liveTransport('https://x/api', () => token, (async (_: string, init: RequestInit) => (asked.push(init), answer(200, {}))) as never);
    await link.request('/a');
    token = 'T';
    await link.request('/a', { method: 'POST', body: { a: 1 } });
    expect(asked.map((i) => (i.headers as Record<string, string>).Authorization)).toEqual([undefined, 'Bearer T']);
    expect(asked.every((i) => i.credentials === 'omit')).toBe(true);
  });
  it('sends a photo as its bytes, and reads one back, without a data address going to fetch', async () => {
    const photo = Uint8Array.from({ length: 70_001 }, (_, i) => (i * 31) % 256);
    const asked: [string, RequestInit][] = [];
    const link = liveTransport('https://x/api', () => 'T', (async (url: string, init: RequestInit) => {
      asked.push([url, init]);
      return { ...answer(200, {}), arrayBuffer: async () => photo.buffer };
    }) as never);
    const uri = await link.picture('p');
    expect(Buffer.from(uri.split(',')[1], 'base64').equals(Buffer.from(photo))).toBe(true);
    await link.upload('/attachments', { uri, name: 'صورة.jpg' });
    expect(asked.map(([url]) => url)).toEqual(['https://x/api/attachments/p/download', 'https://x/api/attachments']);
    expect(Buffer.from(asked[1][1].body as unknown as Uint8Array).equals(Buffer.from(photo))).toBe(true);
    expect(asked[1][1].headers).toMatchObject({ 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent('صورة.jpg') });
  });
  it('tells no connection from a refusal, and a refused signature from a session that ended', async () => {
    const link = (f: () => Promise<Response>) => liveTransport('', () => null, f as never).request('/a').catch((e: unknown) => e);
    expect(await link(async () => Promise.reject(new TypeError('Network request failed')))).toBeInstanceOf(OfflineError);
    const wrong = await link(async () => answer(401, { code: 'wrong_password' }));
    expect([sessionOver(wrong), wordsOf(wrong)]).toEqual([false, 'e_password']);
    expect(sessionOver(await link(async () => answer(401)))).toBe(true);
    expect(await link(async () => answer(429, {}, { 'Retry-After': '30' }))).toMatchObject({ status: 429, retryAfter: 30 });
  });
});

describe('what the server answered', () => {
  it('is asked for once however many screens want it, and dropped when it was asked for before a change', async () => {
    const wait: ((v: unknown) => void)[] = [];
    const request = jest.fn(() => new Promise((r) => wait.push(r)));
    const store = new Store(() => ({ request }) as unknown as Transport);
    void store.load('/a');
    void store.load('/a');
    expect(request).toHaveBeenCalledTimes(1);
    store.changed();
    const second = store.load('/a');
    wait[1]('new');
    await second;
    wait[0]('old');
    await Promise.resolve();
    expect(store.get('/a').data).toBe('new');
    store.clear();
    expect(store.get('/a').data).toBeUndefined();
  });
});

describe('reports written without a connection', () => {
  it('are sent once each, in order, with their photos, and then gone from the phone', async () => {
    const { outbox, held } = box();
    const s = server();
    await Promise.all([1, 2].map((n) => outbox.add({ owner: 'me', body: body(n), photos: [{ uri: 'data:', name: 'p.jpg' }] })));
    const [a, b] = await Promise.all([outbox.flush('me', s.transport), outbox.flush('me', s.transport)]);
    expect([a.sent.length, b.sent.length]).toEqual([2, 0]);
    expect([s.got, s.photos.length, held()]).toEqual([['s1', 's2'], 2, null]);
  });
  it('stay while there is no connection, or while the server is busy or does not know who asks', async () => {
    for (const why of [new OfflineError(), new ApiError(503), new ApiError(429), new ApiError(401)]) {
      const { outbox } = box();
      await outbox.add({ owner: 'me', body: body(1), photos: [] });
      await outbox.flush('me', server({ s1: () => { throw why; } }).transport);
      expect(await outbox.count('me')).toBe(1);
    }
  });
  it('are given back to their writer when refused, and do not hold up the next', async () => {
    const { outbox } = box();
    const s = server({ s1: () => { throw new ApiError(400); } });
    for (const n of [1, 2]) await outbox.add({ owner: 'me', body: body(n), photos: [] });
    await outbox.flush('me', s.transport);
    expect(s.got).toEqual(['s2']);
    expect((await outbox.returned('me')).map((w) => w.body.description)).toEqual(['report 1']);
    expect(await outbox.count('me')).toBe(0);
    await outbox.drop('s1');
    expect(await outbox.returned('me')).toEqual([]);
  });
  it('are never sent, or shown, as someone else’s on a shared phone', async () => {
    const { outbox } = box();
    const s = server();
    await outbox.add({ owner: 'me', body: body(1), photos: [] });
    await outbox.flush('colleague', s.transport);
    expect([s.got, await outbox.count('colleague'), await outbox.count('me')]).toEqual([[], 0, 1]);
  });
  it('are deleted for the one who signs out only', async () => {
    const { outbox } = box();
    await outbox.add({ owner: 'me', body: body(1), photos: [] });
    await outbox.add({ owner: 'colleague', body: body(2), photos: [] });
    await outbox.clear('me');
    expect([await outbox.count('me'), await outbox.count('colleague')]).toEqual([0, 1]);
  });
  it('are not lost when a photo fails', async () => {
    const { outbox } = box();
    await outbox.add({ owner: 'me', body: body(1), photos: [{ uri: 'data:', name: 'p.jpg' }] });
    const { sent } = await outbox.flush('me', server({ upload: () => { throw new ApiError(500); } }).transport);
    expect(sent).toEqual([{ report: { id: 'i-s1', reference: 'INC' }, photosFailed: true }]);
  });
});
