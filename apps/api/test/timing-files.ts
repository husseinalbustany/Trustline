/**
 * The test files that time the API's answers with the wall clock (the
 * public form's refusals, held to a fixed step: `REFUSAL_STEP_MS`; the AI
 * redaction's speed on long Arabic text). Their
 * upper bounds hold on a machine doing nothing else, not beside 160 other
 * files: so they run on their own, one at a time, after the rest
 * (`pnpm test` = `test:main`, then `test:timing`; vitest.timing.config.ts).
 *
 * A new test that asserts how long an answer took goes in one of these
 * files, or its file is added here.
 */
export const TIMING_FILES = [
  'src/ai/redaction-performance.spec.ts',
  'test/incident-reopen-and-pause.e2e-spec.ts',
  'test/incident-safeguards.e2e-spec.ts',
  'test/modules-and-subscriptions.e2e-spec.ts',
  'test/forgot-password-timing.e2e-spec.ts',
];
