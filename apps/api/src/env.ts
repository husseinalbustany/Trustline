import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Loads the repo-root .env when it exists. Variables already set in the
// environment win, so CI and production configure the process directly.
const envFile = resolve(import.meta.dirname, '../../../.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

/**
 * Secrets given as files (Docker secrets, mounted key files): for each of
 * Trustline's secrets, `NAME_FILE` whose `NAME` is not set, `NAME` is read from that file, its
 * final line break dropped. Set this way, the value is in this process's
 * memory only, never in its environment as the container started it
 * (`docker inspect`, `/proc/<pid>/environ`). A named file that cannot be
 * read stops the process: a secret silently missing is worse.
 */
const SECRET_VARIABLES = new Set([
  'DATABASE_URL',
  'APP_DATABASE_URL',
  'PLATFORM_DATABASE_URL',
  'AUDIT_SIGNING_KEY',
  'AUDIT_REDACTION_KEY',
  'EXPORT_SIGNING_KEY',
  'EXPORT_STORAGE_KEY',
  'SIGNING_PIN_PEPPER',
  'TWO_FACTOR_KEY',
  'EMAIL_LINK_SECRET',
  'SMTP_PASSWORD',
  'ATTACHMENT_STORAGE_KEY',
  'PLATFORM_ADMIN_PASSWORD',
]);
/** Trustline's secrets that may come from a file: those above, and the AI credentials. */
const takesFile = (name: string) => SECRET_VARIABLES.has(name) || /^AI_CREDENTIAL_(ANTHROPIC|BEDROCK)_[A-Z0-9_]+$/.test(name);

export function loadSecretFiles(env: NodeJS.ProcessEnv = process.env) {
  for (const [key, path] of Object.entries(env)) {
    if (!key.endsWith('_FILE') || !path) continue;
    const name = key.slice(0, -'_FILE'.length);
    if (!takesFile(name) || env[name]) continue;
    try {
      env[name] = readFileSync(path, 'utf8').replace(/\r?\n$/, '');
    } catch {
      throw new Error(`${key} names a file that cannot be read`);
    }
  }
}
loadSecretFiles();

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}
