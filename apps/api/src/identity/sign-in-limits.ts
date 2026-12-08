import type { Request, Response } from 'express';
import { tooManyRequests } from '../incidents/public-limits.js';
import { clientKey, RateLimiter } from '../security/rate-limiter.js';

/** Requests one network address may make of each sign-in route in SIGN_IN_WINDOW_MINUTES. */
export const SIGN_IN_PER_ADDRESS = 30;
export const SIGN_IN_WINDOW_MINUTES = 10;

const USES = ['login', 'emailCode', 'twoFactor', 'enrolStart', 'enrolConfirm', 'acceptInvite'] as const;
export type SignInUse = (typeof USES)[number];

/**
 * A ceiling per network address on the routes that sign someone in or set
 * a password, none of which has a session to count against (security
 * review 46, S5): SIGN_IN_PER_ADDRESS requests of each route in
 * SIGN_IN_WINDOW_MINUTES. Without it one address could try five passwords
 * against every account of a hospital each quarter of an hour, and keep
 * every sign-in waiting behind its own slow password hashes.
 *
 * Counted first thing in the handler, before the body is read, so the
 * refusal (429 `too_many_requests`, with `Retry-After`) is the same
 * whatever was sent, and tells nothing of an organization or an account.
 * Every request counts, right or wrong: a right password is still a hash.
 * Each route has a count of its own, so the steps of one sign-in do not
 * use each other's up.
 *
 * The address is the one Express worked out under the proxy setting of
 * app.setup.ts, read as `clientKey` reads it (a /56 for IPv6; anything
 * that is not an address counts as one client). A hospital whose staff
 * reach Trustline from one address shares one count. In memory, so per
 * API process: see RateLimiter. One for the process, not per application
 * instance, so that the tests, which all call from one address, can
 * forget the counts between cases (test/setup-sign-in-limits.ts).
 */
export class SignInLimits {
  private readonly limiters = Object.fromEntries(
    USES.map((use) => [use, new RateLimiter(SIGN_IN_PER_ADDRESS, SIGN_IN_WINDOW_MINUTES * 60_000)]),
  ) as Record<SignInUse, RateLimiter>;

  /** Counts this request, or refuses it with 429 `too_many_requests`. No header is read here. */
  count(use: SignInUse, req: Request, res: Response) {
    const wait = this.limiters[use].hit(clientKey(req.ip));
    if (wait === 0) return;
    throw tooManyRequests(res, wait);
  }

  /** Forgets every count, as a restart of the process would. For tests. */
  forget() {
    for (const limiter of Object.values(this.limiters)) limiter.clear();
  }
}

export const signInLimits = new SignInLimits();
