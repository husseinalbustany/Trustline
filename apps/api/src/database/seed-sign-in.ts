import { codeAt, fromBase32, stepAt } from '../security/totp.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Call = <T = any>(method: string, path: string, body?: unknown, cookie?: string) => Promise<T>;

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
