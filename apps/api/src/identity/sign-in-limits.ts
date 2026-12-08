import type { Request, Response } from 'express';
import { tooManyRequests } from '../incidents/public-limits.js';
import { clientKey, RateLimiter } from '../security/rate-limiter.js';

/** Refused requests one network address may make of each sign-in route in SIGN_IN_WINDOW_MINUTES. */
export const SIGN_IN_FAILURES_PER_ADDRESS = 30;
/** Requests of any kind it may make of each route in that time. */
export const SIGN_IN_REQUESTS_PER_ADDRESS = 300;
export const SIGN_IN_WINDOW_MINUTES = 10;

const USES = ['login', 'emailCode', 'twoFactor', 'enrolStart', 'enrolConfirm', 'acceptInvite'] as const;
export type SignInUse = (typeof USES)[number];

const limiters = (limit: number) =>
  Object.fromEntries(USES.map((use) => [use, new RateLimiter(limit, SIGN_IN_WINDOW_MINUTES * 60_000)])) as Record<
    SignInUse,
    RateLimiter
  >;

/**
 * Two ceilings per network address on the routes that sign someone in or
 * set a password, none of which has a session to count against (security
 * review 46, S5; review 47, S2), each over SIGN_IN_WINDOW_MINUTES:
 *
 * - SIGN_IN_FAILURES_PER_ADDRESS requests the route refused: a wrong
 *   password or code, an unknown organization or address, a challenge or
 *   link past its time, a body it cannot read. Any 4xx it answers, the 429
 *   below excepted. Without it one address could try five passwords
 *   against every account of a hospital each quarter of an hour.
 * - SIGN_IN_REQUESTS_PER_ADDRESS requests of any kind, right or wrong: a
 *   right password is still a slow hash, and this bounds how many one
 *   address can keep every other sign-in waiting behind.
 *
 * A step that succeeds counts toward the second only. The first alone, on
 * every request, refused a hospital whose staff share one address at each
 * change of shift, and let anyone at that address hold it full for nothing
 * (review 47, S2).
 *
 * Checked first thing in the handler, before the body is read, so the
 * refusal (429 `too_many_requests`, with `Retry-After`) is the same
 * whatever was sent, and tells nothing of an organization or an account.
 * A refused request is counted when its answer has been sent, from the
 * status of that answer: whatever the route threw, and wherever, it cannot
 * be left out, and a route that calls `count` needs nothing more. Two
 * things follow. Requests sent together are all checked before any of
 * their answers is counted, so a burst is held by the second ceiling, not
 * the first. And a request abandoned before its answer counts toward the
 * second only: it has cost a hash, and learnt nothing.
 *
 * Each route has counts of its own, so the steps of one sign-in do not use
 * each other's up.
 *
 * The address is the one Express worked out under the proxy setting of
 * app.setup.ts, read as `clientKey` reads it (a /56 for IPv6; anything
 * that is not an address counts as one client). A hospital whose staff
 * reach Trustline from one address shares its counts. In memory, so per
 * API process: see RateLimiter. One for the process, not per application
 * instance, so that the tests, which all call from one address, can
 * forget the counts between cases (test/setup-sign-in-limits.ts).
 */
export class SignInLimits {
  private readonly failures = limiters(SIGN_IN_FAILURES_PER_ADDRESS);
  private readonly requests = limiters(SIGN_IN_REQUESTS_PER_ADDRESS);

  /**
   * Counts this request, or refuses it with 429 `too_many_requests`; and
   * counts it as refused, if that is how the route answers it. No header
   * is read here.
   */
  count(use: SignInUse, req: Request, res: Response) {
    const key = clientKey(req.ip);
    // A request refused here is counted nowhere, so an address that keeps
    // trying is let back in when the window has passed.
    const wait = this.failures[use].waitFor(key) || this.requests[use].hit(key);
    if (wait > 0) throw tooManyRequests(res, wait);
    res.once('finish', () => {
      const refused = res.statusCode >= 400 && res.statusCode < 500 && res.statusCode !== 429;
      if (refused) this.failures[use].hit(key);
    });
  }

  /** Forgets every count, as a restart of the process would. For tests. */
  forget() {
    for (const limiter of [...Object.values(this.failures), ...Object.values(this.requests)]) limiter.clear();
  }
}

export const signInLimits = new SignInLimits();
