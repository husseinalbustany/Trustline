import { RealProviderUnderTestError, underTest } from '../ai/provider.js';

/**
 * Turns a voice note into text, in the language it was spoken
 * (docs/specs/whatsapp-reporting.md, "Voice notes"). Which service does it
 * is the deployment's choice and decides where the audio goes: none is set
 * by default, and then a voice note is kept for the reviewer to listen to,
 * with no transcript.
 */
export interface TranscriptionProvider {
  readonly kind: 'none' | 'openai-compatible' | 'fake';
  transcribe(audio: Buffer, mimeType: string): Promise<{ text: string } | null>;
}

export const TRANSCRIPTION = Symbol('TRANSCRIPTION');

/** No service: nothing is transcribed. */
export class NoTranscription implements TranscriptionProvider {
  readonly kind = 'none' as const;
  async transcribe() {
    return null;
  }
}

const EXTENSIONS: Record<string, string> = {
  'audio/ogg': 'ogg',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/aac': 'aac',
  'audio/amr': 'amr',
  'audio/wav': 'wav',
  'audio/webm': 'webm',
};

/**
 * A service that answers `POST /audio/transcriptions` as OpenAI's does
 * (multipart, `file` and `model`, `{ text }` back): OpenAI's own, a
 * self-hosted Whisper server, or another that speaks the same API.
 * TRANSCRIPTION_URL is its base address (https), TRANSCRIPTION_MODEL the
 * model, TRANSCRIPTION_CREDENTIAL its key, if it needs one.
 */
export class OpenAiCompatibleTranscription implements TranscriptionProvider {
  readonly kind = 'openai-compatible' as const;

  constructor(
    private readonly url: string,
    private readonly model: string,
    private readonly credential: string | null,
    private readonly fetchImpl: typeof fetch | null = null,
  ) {
    if (underTest() && !fetchImpl) throw new RealProviderUnderTestError('transcription');
  }

  async transcribe(audio: Buffer, mimeType: string) {
    const form = new FormData();
    const type = mimeType.split(';')[0].trim().toLowerCase();
    form.append('file', new Blob([new Uint8Array(audio)], { type }), `voice.${EXTENSIONS[type] ?? 'ogg'}`);
    form.append('model', this.model);
    const f = this.fetchImpl ?? fetch;
    const res = await f(`${this.url.replace(/\/+$/, '')}/audio/transcriptions`, {
      method: 'POST',
      headers: this.credential ? { Authorization: `Bearer ${this.credential}` } : {},
      body: form,
      redirect: 'error',
      signal: AbortSignal.timeout(120_000),
    });
    if (!res.ok) throw new Error(`transcription_http_${res.status}`);
    const answer = (await res.json().catch(() => null)) as { text?: unknown } | null;
    if (typeof answer?.text !== 'string') throw new Error('transcription_unexpected_answer');
    const text = answer.text.trim().slice(0, 20_000);
    return text ? { text } : null;
  }
}

/** Answers what a test tells it to, or a fixed sentence. */
export class FakeTranscription implements TranscriptionProvider {
  readonly kind = 'fake' as const;
  next: string | null = 'A patient slipped near the nurses station this morning.';
  calls = 0;
  async transcribe() {
    this.calls += 1;
    return this.next === null ? null : { text: this.next };
  }
}

/**
 * The provider TRANSCRIPTION_PROVIDER names: `none` (the default),
 * `openai-compatible` or `fake`. A setting that cannot be used is returned
 * as `problem`, which stops the API from starting in production.
 */
export function transcriptionFromEnvironment(env: NodeJS.ProcessEnv = process.env): { provider: TranscriptionProvider; problem: string | null } {
  const chosen = env.TRANSCRIPTION_PROVIDER?.trim() || 'none';
  if (underTest(env)) return { provider: new FakeTranscription(), problem: null };
  if (chosen === 'none') return { provider: new NoTranscription(), problem: null };
  if (chosen === 'fake') return { provider: new FakeTranscription(), problem: null };
  if (chosen === 'openai-compatible') {
    const url = env.TRANSCRIPTION_URL?.trim() ?? '';
    const model = env.TRANSCRIPTION_MODEL?.trim() ?? '';
    if (!/^https:\/\/[^\s/]+(\/[^\s]*)?$/.test(url)) return { provider: new NoTranscription(), problem: 'TRANSCRIPTION_URL must be an https address' };
    if (!/^[A-Za-z0-9._:/-]{1,100}$/.test(model)) return { provider: new NoTranscription(), problem: 'TRANSCRIPTION_MODEL must name the model' };
    return { provider: new OpenAiCompatibleTranscription(url, model, env.TRANSCRIPTION_CREDENTIAL?.trim() || null), problem: null };
  }
  return { provider: new NoTranscription(), problem: 'TRANSCRIPTION_PROVIDER must be none, openai-compatible or fake' };
}
