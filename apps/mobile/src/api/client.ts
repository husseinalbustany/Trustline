import type { WordKey } from '../words';

/** What the server refused, with its own code (`stale_incident`, `wrong_password`…). */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code?: string,
    readonly retryAfter?: number,
  ) {
    super(`API ${status}${code ? ` ${code}` : ''}`);
  }
}
/** Nothing answered: no connection, or no answer in time. */
export class OfflineError extends Error {}

export type Photo = { uri: string; name: string };
export type Request = { method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; body?: unknown };

/** One way to reach a server: the real one, or the preview's invented one. */
export interface Transport {
  request<R>(path: string, init?: Request): Promise<R>;
  /** A file as the raw body, its name in a header, as the API takes it. */
  upload<R>(path: string, photo: Photo): Promise<R>;
  /** A picture kept as evidence, as a data URI: held in memory, where an address would leave it in the phone's image cache. */
  picture(id: string): Promise<string>;
}

const TIMEOUT_MS = 20_000;
/** A photo over a ward's weak signal takes longer. */
const UPLOAD_TIMEOUT_MS = 90_000;

/**
 * The real server. The session is a bearer token: the server hands it to a
 * phone once (`client: "mobile"`), and never sets a cookie for it.
 */
export function liveTransport(base: string, token: () => string | null, fetcher: typeof fetch = fetch): Transport {
  async function send<R>(path: string, init: RequestInit, wait = TIMEOUT_MS, read: (res: Response) => Promise<unknown> = (res) => res.json()): Promise<R> {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), wait);
    const bearer = token();
    let res: Response;
    try {
      res = await fetcher(`${base}${path}`, {
        ...init,
        credentials: 'omit',
        cache: 'no-store',
        signal: abort.signal,
        headers: { Accept: 'application/json', ...(bearer && { Authorization: `Bearer ${bearer}` }), ...init.headers },
      });
    } catch {
      throw new OfflineError();
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { code?: unknown };
      const after = Number(res.headers.get('Retry-After'));
      throw new ApiError(res.status, typeof data?.code === 'string' ? data.code : undefined, after > 0 ? after : undefined);
    }
    return (res.status === 204 ? undefined : await read(res)) as R;
  }
  return {
    request: (path, init) =>
      send(path, {
        method: init?.method ?? 'GET',
        ...(init?.body !== undefined && { body: JSON.stringify(init.body), headers: { 'Content-Type': 'application/json' } }),
      }),
    async upload(path, photo) {
      let blob: Blob;
      try {
        blob = await (await fetcher(photo.uri)).blob();
      } catch {
        throw new OfflineError();
      }
      return send(path, {
        method: 'POST',
        body: blob,
        headers: { 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(photo.name) },
      }, UPLOAD_TIMEOUT_MS);
    },
    async picture(id) {
      const blob = await send<Blob>(`/attachments/${id}/download`, { method: 'GET' }, UPLOAD_TIMEOUT_MS, (res) => res.blob());
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).replace(/^data:[^;,]*/, 'data:image/jpeg'));
        reader.onerror = () => reject(new OfflineError());
        reader.readAsDataURL(blob);
      });
    },
  };
}

/** What to say for a refusal. */
export function wordsOf(err: unknown): WordKey {
  if (err instanceof OfflineError) return 'e_network';
  if (!(err instanceof ApiError)) return 'e_generic';
  switch (err.code) {
    case 'wrong_password':
      return 'e_password';
    case 'password_locked':
      return 'e_locked';
    case 'signing_pin_locked':
      return 'e_pinLocked';
    case 'same_person':
      return 'e_samePerson';
    case 'investigation_required':
      return 'e_investigation';
    case 'note_required':
      return 'e_noteRequired';
    case 'subscription_suspended':
      return 'e_suspended';
    case 'card_number_detected':
      return 'e_card';
    case 'two_factor_failed':
      return 'e_code';
  }
  if (err.code?.startsWith('stale') || err.code === 'invalid_transition' || err.code === 'revision_required' || err.status === 409) return 'e_stale';
  if (err.status === 401) return 'sessionEnded';
  if (err.status === 403) return 'e_permission';
  if (err.status === 429) return 'e_tooMany';
  return 'e_generic';
}

/** A 401 that means the session is over, not that a signature was refused. */
export const sessionOver = (err: unknown) =>
  err instanceof ApiError && err.status === 401 && err.code !== 'wrong_password' && err.code !== 'password_locked' && err.code !== 'two_factor_failed';
