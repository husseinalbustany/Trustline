import { RealProviderUnderTestError, underTest } from '../ai/provider.js';

/** What sending or downloading needs to know of a client's number. */
export type Channel = { phoneNumberId: string; tokenEnv: string };

/**
 * Meta's WhatsApp Cloud API, as Trustline uses it: send a text message and
 * download a voice note. One implementation talks to Meta; the fake one,
 * for tests and for a server with no WhatsApp set up, talks to nobody.
 */
export interface WhatsAppApi {
  readonly kind: 'cloud' | 'fake';
  sendText(channel: Channel, to: string, body: string): Promise<{ waMessageId: string }>;
  download(channel: Channel, mediaId: string): Promise<{ bytes: Buffer; mimeType: string }>;
}

export const WHATSAPP_API = Symbol('WHATSAPP_API');

/** A voice note larger than this is not downloaded: 16 MB, WhatsApp's own limit for audio. */
export const MAX_AUDIO_BYTES = 16 * 1024 * 1024;

const GRAPH = 'https://graph.facebook.com/v21.0';

/** Meta answered with an error, or could not be reached: worth trying again later unless `permanent`. */
export class WhatsAppApiError extends Error {
  constructor(
    readonly code: string,
    readonly permanent: boolean,
  ) {
    super(`WhatsApp API: ${code}`);
    this.name = 'WhatsAppApiError';
  }
}

/**
 * Where Meta keeps media for download: its own hosts only, so that a link in
 * an answer can never send the server's token, or its request, elsewhere.
 */
const MEDIA_HOST = /^(?:[a-z0-9-]+\.)*(?:fbsbx\.com|fbcdn\.net|whatsapp\.net)$/;

export class CloudApi implements WhatsAppApi {
  readonly kind = 'cloud' as const;

  constructor(
    private readonly env: NodeJS.ProcessEnv = process.env,
    private readonly fetchImpl: typeof fetch | null = null,
  ) {
    if (underTest(env) && !fetchImpl) throw new RealProviderUnderTestError('whatsapp');
  }

  private token(channel: Channel) {
    if (!/^WHATSAPP_TOKEN_[A-Z0-9_]{1,50}$/.test(channel.tokenEnv)) throw new WhatsAppApiError('token_variable_invalid', true);
    const token = this.env[channel.tokenEnv]?.trim();
    if (!token) throw new WhatsAppApiError('token_missing', true);
    return token;
  }

  private async call(url: string, init: RequestInit) {
    const f = this.fetchImpl ?? fetch;
    let res: Response;
    try {
      res = await f(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(20_000) });
    } catch {
      throw new WhatsAppApiError('unreachable', false);
    }
    if (!res.ok) {
      // 4xx other than rate limits will fail the same way again.
      const permanent = res.status >= 400 && res.status < 500 && res.status !== 429 && res.status !== 408;
      throw new WhatsAppApiError(`http_${res.status}`, permanent);
    }
    return res;
  }

  async sendText(channel: Channel, to: string, body: string) {
    const res = await this.call(`${GRAPH}/${encodeURIComponent(channel.phoneNumberId)}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.token(channel)}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: to.replace(/^\+/, ''),
        type: 'text',
        text: { preview_url: false, body },
      }),
    });
    const answer = (await res.json().catch(() => null)) as { messages?: { id?: unknown }[] } | null;
    const id = answer?.messages?.[0]?.id;
    if (typeof id !== 'string' || id.length === 0 || id.length > 200) throw new WhatsAppApiError('unexpected_answer', false);
    return { waMessageId: id };
  }

  async download(channel: Channel, mediaId: string) {
    const token = this.token(channel);
    const meta = await this.call(`${GRAPH}/${encodeURIComponent(mediaId)}`, { headers: { Authorization: `Bearer ${token}` } });
    const info = (await meta.json().catch(() => null)) as { url?: unknown; mime_type?: unknown; file_size?: unknown } | null;
    if (typeof info?.url !== 'string') throw new WhatsAppApiError('unexpected_answer', false);
    let url: URL;
    try {
      url = new URL(info.url);
    } catch {
      throw new WhatsAppApiError('media_url_invalid', true);
    }
    if (url.protocol !== 'https:' || !MEDIA_HOST.test(url.hostname)) throw new WhatsAppApiError('media_host_not_allowed', true);
    if (typeof info.file_size === 'number' && info.file_size > MAX_AUDIO_BYTES) throw new WhatsAppApiError('media_too_large', true);
    const res = await this.call(url.toString(), { headers: { Authorization: `Bearer ${token}` } });
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length > MAX_AUDIO_BYTES) throw new WhatsAppApiError('media_too_large', true);
    const mimeType = typeof info.mime_type === 'string' ? info.mime_type.split(';')[0].trim().toLowerCase() : 'audio/ogg';
    return { bytes, mimeType };
  }
}

/**
 * Sends nothing and downloads from a map of its own: for tests, and for a
 * server where WHATSAPP_API is `fake`. What it was asked to send is kept in
 * `sent`.
 */
export class FakeWhatsAppApi implements WhatsAppApi {
  readonly kind = 'fake' as const;
  sent: { phoneNumberId: string; to: string; body: string; waMessageId: string }[] = [];
  media = new Map<string, { bytes: Buffer; mimeType: string }>();
  /** Set to make the next sends fail, as Meta being unreachable would. */
  failing = false;
  private counter = 0;

  async sendText(channel: Channel, to: string, body: string) {
    if (this.failing) throw new WhatsAppApiError('unreachable', false);
    const waMessageId = `wamid.fake.${++this.counter}.${Date.now()}`;
    this.sent.push({ phoneNumberId: channel.phoneNumberId, to, body, waMessageId });
    return { waMessageId };
  }

  async download(_channel: Channel, mediaId: string) {
    const found = this.media.get(mediaId);
    if (!found) throw new WhatsAppApiError('http_404', true);
    return found;
  }
}

/** The implementation WHATSAPP_API names: `cloud` (the default in production) or `fake`. */
export function whatsappApiFromEnvironment(env: NodeJS.ProcessEnv = process.env): WhatsAppApi {
  const chosen = env.WHATSAPP_API?.trim() || (env.NODE_ENV === 'production' ? 'cloud' : 'fake');
  if (underTest(env) || chosen === 'fake') return new FakeWhatsAppApi();
  return new CloudApi(env);
}
