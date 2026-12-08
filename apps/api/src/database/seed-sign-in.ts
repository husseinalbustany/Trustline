import { appendFileSync, chmodSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { signInLimits } from '../identity/sign-in-limits.js';
import { codeAt, fromBase32, stepAt } from '../security/totp.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Call = <T = any>(method: string, path: string, body?: unknown, cookie?: string) => Promise<T>;

/**
 * How the demonstration seeds sign their people in: through the real
 * sign-in, two-factor included (docs/specs/two-factor.md). Someone whose
 * roles require two-factor is enrolled the way a person is, over the API,
 * with the secret the API shows once; nothing is skipped and nothing can be
 * switched off. The secrets are kept for the run, so a second sign-in of
 * the same person answers its code, and `printEnrolled` hands them over
 * once at the end, for the demo accounts to be added to an authenticator
 * app. Demonstration clients only: invented people.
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
    // The seed signs all its people in from this machine, through an API of
    // its own in this process: the ceiling per address on sign-in (security
    // review 46, S5) is not for it, and a client of more than thirty people
    // would stop half-built. The running API is another process: untouched.
    signInLimits.forget();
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

  /**
   * Where the setup links go (security review 46, C6): never to a
   * terminal, whose scrollback keeps them. To the file `SEED_TWO_FACTOR_FILE`
   * names (added to, readable by its owner only); without one, at a terminal,
   * to a new file of the run's own. Only an output already sent elsewhere
   * (the demo server keeps the seed's whole output in a root-only file:
   * deploy/demo-server/trustline/seed-demo.sh) still gets them as before.
   */
  function printEnrolled() {
    if (secrets.size === 0) return;
    const lines = [...secrets].map(([email, { otpauthUri }]) => `${email}: ${otpauthUri}`);
    const named = process.env.SEED_TWO_FACTOR_FILE?.trim();
    if (!named && !process.stdout.isTTY) {
      console.log('Enrolled in two-factor sign-in by this run; add each to an authenticator app (shown once):');
      for (const line of lines) console.log(`  ${line}`);
      return;
    }
    const file = named || join(mkdtempSync(join(tmpdir(), 'trustline-seed-')), `two-factor-${org}.txt`);
    appendFileSync(file, `# Two-factor setup links for "${org}", made by the seed. Keep this file secret.\n${lines.join('\n')}\n`, { mode: 0o600 });
    chmodSync(file, 0o600);
    console.log(`Enrolled ${secrets.size} in two-factor sign-in by this run; the links to add each to an authenticator app are in ${file} (readable by you only).`);
  }

  return { login, printEnrolled };
}
