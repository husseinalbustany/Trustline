import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Loads the repo-root .env when it exists. Variables already set in the
// environment win, so CI and production configure the process directly.
const envFile = resolve(import.meta.dirname, '../../../.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);
/** The repo-root `.env`, whether or not it exists. */
export const ENV_FILE = envFile;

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
  'WHATSAPP_KEY',
  'WHATSAPP_APP_SECRET',
  'WHATSAPP_VERIFY_TOKEN',
  'TRANSCRIPTION_CREDENTIAL',
]);
/** A mail connection's credential (docs/specs/email.md, "Per-client mail delivery"). */
const MAIL_CREDENTIAL = /^MAIL_CREDENTIAL_[A-Z0-9_]{1,50}$/;
/**
 * An AI connection's credential (docs/specs/ai-providers-and-allowances.md):
 * `AI_CREDENTIAL_` and at most 50 capitals, digits and `_`, as
 * `CREDENTIAL_ENV` in ai/providers.ts, named for a kind
 * (`AI_CREDENTIAL_ANTHROPIC_…`, `AI_CREDENTIAL_BEDROCK_…`), since a
 * connection may name only a credential of its own kind.
 */
export const AI_CREDENTIAL = /^AI_CREDENTIAL_(?=(?:ANTHROPIC|BEDROCK)_[A-Z0-9_]+$)[A-Z0-9_]{1,50}$/;
/** A WhatsApp number's access token (docs/specs/whatsapp-reporting.md), named by its channel. */
const WHATSAPP_TOKEN = /^WHATSAPP_TOKEN_[A-Z0-9_]{1,50}$/;
/** Trustline's secrets that may come from a file: those above, and the AI, mail and WhatsApp credentials. */
const takesFile = (name: string) =>
  SECRET_VARIABLES.has(name) || AI_CREDENTIAL.test(name) || MAIL_CREDENTIAL.test(name) || WHATSAPP_TOKEN.test(name);

/**
 * Reads a file of `<NAME>=value` lines into `env`, each name matching
 * `allowed`; blank lines and lines starting with `#` are passed over. Any
 * other line stops the process, naming its number only, never what it
 * holds. A variable already set wins. Nothing read is ever logged.
 */
function loadCredentialFile(env: NodeJS.ProcessEnv, fileVariable: string, allowed: RegExp, shape: string) {
  const path = env[fileVariable];
  if (!path) return;
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    throw new Error(`${fileVariable} names a file that cannot be read`);
  }
  for (const [i, raw] of text.split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const at = line.indexOf('=');
    const name = at > 0 ? line.slice(0, at).trim() : '';
    const value = at > 0 ? line.slice(at + 1).trim() : '';
    if (!allowed.test(name) || !value) {
      throw new Error(`${fileVariable} line ${i + 1} is not ${shape}`);
    }
    if (!env[name]) env[name] = value;
  }
}

/**
 * The mail connections' credentials, together in one file
 * (`MAIL_CREDENTIALS_FILE`, one Docker secret however many connections
 * there are): one `MAIL_CREDENTIAL_<NAME>=value` per line.
 */
export function loadMailCredentials(env: NodeJS.ProcessEnv = process.env) {
  loadCredentialFile(env, 'MAIL_CREDENTIALS_FILE', MAIL_CREDENTIAL, 'MAIL_CREDENTIAL_<NAME>=<value>');
}

/**
 * The AI connections' credentials, together in one file
 * (`AI_CREDENTIALS_FILE`, one Docker secret however many connections there
 * are): one `AI_CREDENTIAL_ANTHROPIC_<NAME>=value` or
 * `AI_CREDENTIAL_BEDROCK_<NAME>=value` per line, as the mail credentials'
 * file. A name of no kind (`AI_CREDENTIAL_<NAME>`) or of any other secret
 * stops the process, naming the line's number only.
 */
export function loadAiCredentials(env: NodeJS.ProcessEnv = process.env) {
  loadCredentialFile(env, 'AI_CREDENTIALS_FILE', AI_CREDENTIAL, 'AI_CREDENTIAL_ANTHROPIC_<NAME>=<value> or AI_CREDENTIAL_BEDROCK_<NAME>=<value>');
}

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
loadMailCredentials();
loadAiCredentials();

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}
