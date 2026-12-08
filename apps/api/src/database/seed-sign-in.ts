import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { ENV_FILE } from '../env.js';
import { codeAt, fromBase32, stepAt } from '../security/totp.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Call = <T = any>(method: string, path: string, body?: unknown, cookie?: string) => Promise<T>;

const KEY = 'TWO_FACTOR_KEY';
/** As security/totp.ts reads it: 32 characters or more. */
const KEY_LENGTH = 32;

/**
 * Makes sure, before a seed changes anything, that its administrators can
 * be enrolled in two-factor sign-in: enrolment seals each secret with
 * `TWO_FACTOR_KEY` (security/totp.ts), and without it the first
 * administrator's sign-in answers 503 `two_factor_unavailable`, which used
 * to leave a client half-built.
 *
 * - A key is set: nothing to do.
 * - Outside production with `TWO_FACTOR_ENFORCEMENT=off`: nobody is
 *   required to enrol, so none is needed.
 * - Outside production, no key, and the repository's `.env` exists (local
 *   work): a random key is made and written to that file, which git
 *   ignores, so that the API started next (`pnpm dev`) opens the secrets
 *   this run seals. The key itself is never printed.
 * - Otherwise (production, or no `.env` to keep it in): refused, with
 *   nothing changed. A key made for one run would seal enrolments no API
 *   could open again.
 */
export function ensureTwoFactorKey({
  env = process.env,
  envFile = ENV_FILE,
  log = console.log,
}: { env?: NodeJS.ProcessEnv; envFile?: string; log?: (line: string) => void } = {}): 'set' | 'not_needed' | 'made' {
  const value = env[KEY]?.trim() ?? '';
  if (value.length >= KEY_LENGTH) return 'set';
  const production = env.NODE_ENV === 'production';
  if (!production && env.TWO_FACTOR_ENFORCEMENT === 'off') return 'not_needed';
  const why = `${KEY} ${value ? `is shorter than ${KEY_LENGTH} characters` : 'is not set'}: the seed's administrators could not be enrolled in two-factor sign-in (503 two_factor_unavailable). Nothing was changed.`;
  if (value) throw new Error(`${why} Set one of ${KEY_LENGTH} characters or more.`);
  if (production) throw new Error(`${why} Run the seed with the API's own key (${KEY} or ${KEY}_FILE).`);
  if (!existsSync(envFile)) {
    throw new Error(`${why} Set ${KEY} to the key the API runs with (.env.example says how to make one), or copy .env.example to .env and run the seed again: it then makes one there.`);
  }
  const made = randomBytes(32).toString('base64url');
  const text = readFileSync(envFile, 'utf8');
  const line = `${KEY}=${made}`;
  // An empty assignment is filled in; otherwise the key is added at the end.
  const empty = new RegExp(`^[ \\t]*${KEY}[ \\t]*=[ \\t]*$`, 'm');
  const note = '# Two-factor sign-in, for local work: made by `pnpm db:seed`. Changing it voids every enrolment.';
  writeFileSync(envFile, empty.test(text) ? text.replace(empty, line) : `${text}${text.endsWith('\n') || text === '' ? '' : '\n'}${note}\n${line}\n`);
  env[KEY] = made;
  log(`${KEY} was not set: a key for local work was made and written to ${envFile} (git ignores it). The API started from this checkout uses it; the key is not shown.`);
  return 'made';
}

/**
 * How the demonstration seeds sign their people in: through the real
 * sign-in, two-factor included (docs/specs/two-factor.md). Someone whose
 * roles require two-factor is enrolled the way a person is, over the API,
 * with the secret the API shows once; nothing is skipped and nothing can be
 * switched off. The secrets are kept for the run, so a second sign-in of
 * the same person answers its code, and `printEnrolled` shows them once at
 * the end, as the run's password is, for the demo accounts to be added to
 * an authenticator app. Demonstration clients only: invented people.
 */
export function seedSignIn(call: Call, org: string, password: string) {
  const secrets = new Map<string, { secret: Buffer; otpauthUri: string; lastStep: number }>();

  /** A code of a step not used yet for this person (no replay), waiting for the next step if need be. */
  async function nextCode(email: string) {
    const kept = secrets.get(email)!;
    let step = stepAt(new Date());
    // One step late or early is accepted; past that, wait for a new step.
    while (step + 1 <= kept.lastStep) {
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      step = stepAt(new Date());
    }
    const use = Math.max(step - 1, kept.lastStep + 1);
    kept.lastStep = use;
    return codeAt(kept.secret, use);
  }

  /** Signs in with the run's password, or with this person's own when they have one. */
  async function login(email: string, own?: string): Promise<string> {
    const first = await call<{ cookie?: string; code?: string; challenge?: string }>('POST', '/auth/login', { org, email, password: own ?? password });
    if (first.cookie) return first.cookie;
    if (first.code === 'two_factor_enrolment_required') {
      const shown = await call<{ secret: string; otpauthUri: string }>('POST', '/auth/login/two-factor/enrol', { org, challenge: first.challenge });
      const step = stepAt(new Date());
      secrets.set(email, { secret: fromBase32(shown.secret), otpauthUri: shown.otpauthUri, lastStep: step - 2 });
      const done = await call<{ cookie: string }>('POST', '/auth/login/two-factor/enrol/confirm', { org, challenge: first.challenge, code: await nextCode(email) });
      return done.cookie;
    }
    if (first.code === 'two_factor_required' && secrets.has(email)) {
      const done = await call<{ cookie: string }>('POST', '/auth/login/two-factor', { org, challenge: first.challenge, code: await nextCode(email) });
      return done.cookie;
    }
    throw new Error(`The seed cannot sign ${email} in (${first.code ?? 'no session'}).`);
  }

  function printEnrolled() {
    if (secrets.size === 0) return;
    console.log('Enrolled in two-factor sign-in by this run; add each to an authenticator app (shown once):');
    for (const [email, { otpauthUri }] of secrets) console.log(`  ${email}: ${otpauthUri}`);
  }

  return { login, printEnrolled };
}
