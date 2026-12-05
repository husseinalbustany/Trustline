import '../src/env.js';
import { randomBytes } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { AuthService } from '../src/identity/auth.service.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * "Forgot password" answers as fast for an account that exists as for one
 * that does not, or an organization that does not (security review 40, M2):
 * nothing is looked up before the answer. In TIMING_FILES: it times answers.
 */
describe('forgot password: timing', () => {
  const run = randomBytes(4).toString('hex');
  let bench: TestBench;
  let h: Hospital;
  let people: Staff[];
  let auth: AuthService;

  beforeAll(async () => {
    bench = await testBench('forgottime', run);
    auth = bench.app.get(AuthService, { strict: false });
    h = await bench.createHospital('main');
    // Eligible accounts, each asked for no more than its hourly allowance.
    people = [];
    for (let i = 0; i < 6; i += 1) people.push(await bench.createStaff(h, `eligible${i}`, { role: 'reporter', orgUnitId: null }));
  }, 180_000);

  afterAll(() => bench?.close());

  const median = (xs: number[]) => {
    const s = [...xs].sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)];
  };

  it('takes as long for an eligible account as for an unknown address or an unknown organization', async () => {
    const cases = {
      eligible: (i: number) => ({ org: h.slug, email: people[i % people.length].email }),
      unknownAddress: (i: number) => ({ org: h.slug, email: `nobody-${i}-${run}@test.invalid` }),
      unknownOrganization: (i: number) => ({ org: `no-such-${run}`, email: `nobody-${i}-${run}@test.invalid` }),
    };
    const times: Record<keyof typeof cases, number[]> = { eligible: [], unknownAddress: [], unknownOrganization: [] };
    const ask = async (body: Record<string, unknown>) => {
      // Each request alone: the last one's work, after its answer, done first.
      await auth.forgotSettled();
      auth.forgotByAddress.clear();
      const start = performance.now();
      await bench.http().post('/auth/password/forgot').send(body).expect(202);
      return performance.now() - start;
    };
    // Warm up every path, then interleave, so that drift falls on all three alike.
    for (const make of Object.values(cases)) await ask(make(0));
    for (let i = 0; i < 18; i += 1) {
      for (const [name, make] of Object.entries(cases) as [keyof typeof cases, (i: number) => Record<string, unknown>][]) {
        times[name].push(await ask(make(i)));
      }
    }
    await auth.forgotSettled();
    const medians = Object.values(times).map(median);
    const fastest = Math.min(...medians);
    // Before the fix the eligible account's median was about four times the
    // unknown organization's (security review 40: 19.5 ms against 5.3 ms).
    expect(Math.max(...medians) - fastest).toBeLessThan(Math.max(3, fastest * 0.5));
  }, 120_000);
});
