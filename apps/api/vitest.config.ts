import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { configDefaults, defineConfig } from 'vitest/config';
import { DATABASE_VARIABLES, pointAtTestDatabase } from './test/test-database.js';
import { TIMING_FILES } from './test/timing-files.js';

// The tests' own database (test/test-database.ts): the .env's, with `_test`
// after its name. Set here, before the global setup and the workers start,
// and passed to the workers below; src/env.ts lets what is set win.
const envFile = join(import.meta.dirname, '../../.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);
// What a new test database is copied from: the development one.
process.env.TEST_SOURCE_DATABASE_URL ??= process.env.DATABASE_URL;
pointAtTestDatabase(process.env);
const databases = Object.fromEntries(DATABASE_VARIABLES.flatMap((name) => (process.env[name] ? [[name, process.env[name]!]] : [])));

// A key for the audit chain's checkpoints, made afresh for each run: no
// key is kept anywhere (docs/specs/audit-trail.md, "Signed checkpoints").
const auditKey = generateKeyPairSync('ed25519')
  .privateKey.export({ type: 'pkcs8', format: 'der' })
  .toString('base64');
// Likewise for full data exports: the manifest's key, and the key that
// wraps each archive's own (docs/specs/data-export.md).
const exportKey = generateKeyPairSync('ed25519')
  .privateKey.export({ type: 'pkcs8', format: 'der' })
  .toString('base64');
// The redaction register's own key (security review 41, M1): the job signs
// with it; the API checks with its public key only.
const redactionPair = generateKeyPairSync('ed25519');
const redactionKey = redactionPair.privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64');
const redactionPublicKey = redactionPair.publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
const storageKey = randomBytes(32).toString('base64');
// Where the run's archives are kept: a directory of its own, named, as a
// deployment names its storage (security review 20, L3).
const storageDir = mkdtempSync(join(tmpdir(), 'trustline-exports-test-'));

export default defineConfig({
  // Resolves the path aliases declared in tsconfig.json, including the ones
  // added by `nest g library`. Requires Vite 8, which ships this option.
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['src/**/*.spec.ts', 'test/**/*.e2e-spec.ts'],
    // Timed with the wall clock: run on their own, after (test/timing-files.ts).
    exclude: [...configDefaults.exclude, ...TIMING_FILES],
    globalSetup: ['./test/global-setup.ts'],
    // Every test calls from one address: the sign-in ceiling per address is
    // forgotten before each (test/setup-sign-in-limits.ts).
    setupFiles: ['./test/setup-sign-in-limits.ts'],
    // No test ever sends mail, whatever a developer's .env configures:
    // email goes to the outbox table (docs/specs/email.md). A test of the
    // SMTP sender talks to a server of its own on this machine.
    env: {
      ...databases,
      MAIL_TRANSPORT: 'outbox',
      // A pepper for the tests' signing PINs only: no real PIN is ever made
      // with it (docs/specs/identity-signing-pin.md).
      SIGNING_PIN_PEPPER: 'test-only-pepper-for-signing-pins-0000000000',
      // A key for the tests' two-factor secrets only (docs/specs/two-factor.md).
      TWO_FACTOR_KEY: 'test-only-key-for-two-factor-secrets-00000000',
      // Outside production, the rule that administrators must use two-factor
      // can be turned off, so the other tests sign administrators in with a
      // password alone. test/two-factor.e2e-spec.ts turns it back on.
      TWO_FACTOR_ENFORCEMENT: 'off',
      AUDIT_SIGNING_KEY: auditKey,
      AUDIT_PREVIOUS_PUBLIC_KEYS: '',
      AUDIT_REDACTION_KEY: redactionKey,
      AUDIT_REDACTION_PUBLIC_KEYS: redactionPublicKey,
      EXPORT_SIGNING_KEY: exportKey,
      EXPORT_PREVIOUS_PUBLIC_KEYS: '',
      EXPORT_STORAGE_KEY: storageKey,
      EXPORT_STORAGE_DIR: storageDir,
      // No test ever calls a real AI provider: every request is answered by
      // the fake one (ai/providers.ts), which is also what a test run gets
      // whatever is set, and a real adapter built under test throws.
      AI_PROVIDERS: 'fake',
      // WhatsApp reporting's secrets, for the tests only
      // (docs/specs/whatsapp-reporting.md): Meta is never called under test
      // (whatsapp/cloud-api.ts), and the tests sign their own webhook posts.
      WHATSAPP_KEY: 'test-only-key-for-whatsapp-numbers-000000000',
      WHATSAPP_APP_SECRET: 'test-only-whatsapp-app-secret',
      WHATSAPP_VERIFY_TOKEN: 'test-only-whatsapp-verify-token',
    },
  },
});
