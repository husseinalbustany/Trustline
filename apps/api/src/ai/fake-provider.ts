import {
  underTest,
  type AiProvider,
  type ProviderCall,
  type ProviderRequest,
  type ProviderResult,
} from './provider.js';
import { sampleAnswer } from './fake-script.js';

/**
 * What the fake provider answers. Given the request as it would have been
 * sent (names already removed) and the attempt (1, or 2 for the retry), it
 * returns the answer's text, or a whole result, or throws an
 * `AiProviderError` to fail as a provider would. It may also never answer,
 * to be timed out.
 */
export type FakeHandler = (
  request: ProviderRequest,
  attempt: number,
) => string | ProviderResult | Promise<string | ProviderResult>;

/** Roughly how many tokens a text is: a quarter of its characters. */
export const tokensOf = (text: string) => Math.ceil(text.length / 4);

/**
 * The default answer: deterministic, and saying back the last thing the
 * person wrote, placeholders included, so that their restoring can be
 * seen. Data, when data was asked for.
 */
export function echo(request: ProviderRequest): string {
  const last = [...request.messages].reverse().find((m) => m.role === 'user');
  const said = last?.content ?? '';
  return request.output ? JSON.stringify({ answer: `Fake answer: ${said}` }) : `Fake answer: ${said}`;
}

/**
 * The fake provider's state, for the process: the handler answering, and
 * every request it was sent, so that a test can see exactly what would
 * have left Trustline.
 */
export const fakeAi = {
  handler: null as FakeHandler | null,
  calls: [] as { request: ProviderRequest; attempt: number }[],
  /** Answers with this from now on. Under test only. */
  respondWith(handler: FakeHandler) {
    if (!underTest()) throw new Error('fakeAi.respondWith is for tests only');
    this.handler = handler;
  },
  /** Back to the default answer, with no calls recorded. */
  reset() {
    this.handler = null;
    this.calls = [];
  },
};

/**
 * What the fake answers with, as the portal shows it beside the mode:
 * - `scripted`: a test's own answers (`respondWith`);
 * - `sample`: the built-in sample answers for development
 *   (`fake-script.ts`), outside tests and outside production only, each
 *   saying it is sample text from the fake provider;
 * - `echo`: the request said back, in tests not scripted and in production.
 */
export type FakeAnswers = 'scripted' | 'sample' | 'echo';

export function fakeAnswers(env: NodeJS.ProcessEnv = process.env): FakeAnswers {
  if (fakeAi.handler) return 'scripted';
  return !underTest(env) && env.NODE_ENV !== 'production' ? 'sample' : 'echo';
}

/** The default answer: the sample where it applies, else the echo. */
const byDefault: FakeHandler = (request) =>
  (fakeAnswers() === 'sample' ? sampleAnswer(request) : null) ?? echo(request);

/**
 * A provider for tests and development: scripted answers, never the
 * network. The default whenever real providers are not switched on
 * (`AiProviders`), and the only one a test can reach.
 */
export class FakeAiProvider implements AiProvider {
  private attempt = 0;

  async complete(request: ProviderRequest, call: ProviderCall): Promise<ProviderResult> {
    this.attempt++;
    // Only under test: elsewhere, the fake is what answers by default, and
    // keeping what it was sent would hold record text in memory for ever
    // (security review 13, M6).
    if (underTest()) fakeAi.calls.push({ request: structuredClone(request), attempt: this.attempt });
    const handler = fakeAi.handler ?? byDefault;
    const answer = await Promise.race([
      Promise.resolve(handler(request, this.attempt)),
      new Promise<never>((_, reject) => {
        if (call.signal.aborted) reject(new Error('aborted'));
        call.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
      }),
    ]);
    if (typeof answer !== 'string') return answer;
    const sent = [request.system ?? '', ...request.messages.map((m) => m.content)].join('\n');
    return { text: answer, usage: { inputTokens: tokensOf(sent), outputTokens: tokensOf(answer) } };
  }
}
