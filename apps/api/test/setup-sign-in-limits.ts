import { beforeAll, beforeEach } from 'vitest';
import { signInLimits } from '../src/identity/sign-in-limits.js';

/**
 * The sign-in routes take SIGN_IN_PER_ADDRESS requests per network address
 * in ten minutes (security review 46, S5), and every test calls from one
 * address. The counts are forgotten before each test, as a suite forgets
 * `forgotByAddress` or the public limits, here for all of them: a test of
 * the ceiling itself counts from none, and no other test meets it by what
 * ran before. The test bench forgets them too as it signs its people in
 * (test/support/hospital.ts), since a suite may people a hospital with more
 * than that in one `beforeAll`.
 */
beforeAll(() => signInLimits.forget());
beforeEach(() => signInLimits.forget());
