import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openSecret, sealSecret } from '../security/totp.js';
import { ensureTwoFactorKey } from './seed-sign-in.js';

/**
 * The seeds' check that their administrators can be enrolled in two-factor
 * sign-in before anything is built: `pnpm db:seed` with the default `.env`
 * (no `TWO_FACTOR_KEY`) used to fail at the first administrator's sign-in,
 * 503 `two_factor_unavailable`, and leave the showcase hospital half-built.
 */
describe('the seed’s two-factor key', () => {
  const dir = mkdtempSync(join(tmpdir(), 'trustline-seed-key-'));
  const file = (name: string, text: string) => {
    const path = join(dir, name);
    writeFileSync(path, text, { mode: 0o600 });
    return path;
  };
  const quiet = () => undefined;

  it('is left alone when one is set', () => {
    const envFile = file('set.env', 'DATABASE_URL=postgres://x\n');
    const env: NodeJS.ProcessEnv = { TWO_FACTOR_KEY: 'k'.repeat(32) };
    expect(ensureTwoFactorKey({ env, envFile, log: quiet })).toBe('set');
    // In production too.
    expect(ensureTwoFactorKey({ env: { ...env, NODE_ENV: 'production' }, envFile, log: quiet })).toBe('set');
    expect(readFileSync(envFile, 'utf8')).toBe('DATABASE_URL=postgres://x\n');
  });

  it('is not needed outside production when two-factor is not required, and nothing is written', () => {
    const envFile = file('off.env', 'A=1\n');
    expect(ensureTwoFactorKey({ env: { TWO_FACTOR_ENFORCEMENT: 'off' }, envFile, log: quiet })).toBe('not_needed');
    expect(readFileSync(envFile, 'utf8')).toBe('A=1\n');
  });

  it('is made for local work when none is set, kept in the .env, and never shown', () => {
    const envFile = file('local.env', 'DATABASE_URL=postgres://x');
    const env: NodeJS.ProcessEnv = {};
    const said: string[] = [];
    expect(ensureTwoFactorKey({ env, envFile, log: (line) => said.push(line) })).toBe('made');
    const key = env.TWO_FACTOR_KEY!;
    expect(key.length).toBeGreaterThanOrEqual(32);
    const text = readFileSync(envFile, 'utf8');
    // What was there stays, and the file stays private.
    expect(text.startsWith('DATABASE_URL=postgres://x\n')).toBe(true);
    expect(text.endsWith(`\nTWO_FACTOR_KEY=${key}\n`)).toBe(true);
    expect(statSync(envFile).mode & 0o777).toBe(0o600);
    expect(said).toHaveLength(1);
    expect(said[0]).toContain(envFile);
    expect(said[0]).not.toContain(key);
    // The next run, and the API started next, read it from the file: nothing more is written.
    expect(ensureTwoFactorKey({ env: { TWO_FACTOR_KEY: key }, envFile, log: quiet })).toBe('set');
    expect(readFileSync(envFile, 'utf8')).toBe(text);
  });

  it('fills in an empty assignment instead of adding a second one', () => {
    const envFile = file('empty.env', 'A=1\nTWO_FACTOR_KEY=\nB=2\n');
    const env: NodeJS.ProcessEnv = { TWO_FACTOR_KEY: '' };
    expect(ensureTwoFactorKey({ env, envFile, log: quiet })).toBe('made');
    expect(readFileSync(envFile, 'utf8')).toBe(`A=1\nTWO_FACTOR_KEY=${env.TWO_FACTOR_KEY}\nB=2\n`);
  });

  it('makes a key that seals a secret and opens it again', () => {
    const env: NodeJS.ProcessEnv = {};
    ensureTwoFactorKey({ env, envFile: file('seal.env', ''), log: quiet });
    const kept = process.env.TWO_FACTOR_KEY;
    process.env.TWO_FACTOR_KEY = env.TWO_FACTOR_KEY;
    try {
      const secret = Buffer.from('an authenticator secret');
      expect(openSecret(sealSecret(secret, 'tenant', 'user'), 'tenant', 'user').equals(secret)).toBe(true);
    } finally {
      process.env.TWO_FACTOR_KEY = kept;
    }
  });

  it('is refused, with nothing written, in production, with no .env to keep it in, and when too short', () => {
    const envFile = file('refused.env', 'A=1\n');
    expect(() => ensureTwoFactorKey({ env: { NODE_ENV: 'production' }, envFile, log: quiet })).toThrow(/TWO_FACTOR_KEY is not set.*Nothing was changed.*TWO_FACTOR_KEY_FILE/);
    // Production ignores the switch, as the API does.
    expect(() => ensureTwoFactorKey({ env: { NODE_ENV: 'production', TWO_FACTOR_ENFORCEMENT: 'off' }, envFile, log: quiet })).toThrow(/TWO_FACTOR_KEY is not set/);
    expect(() => ensureTwoFactorKey({ env: {}, envFile: join(dir, 'missing.env'), log: quiet })).toThrow(/TWO_FACTOR_KEY is not set.*\.env\.example/);
    expect(() => ensureTwoFactorKey({ env: { TWO_FACTOR_KEY: 'short' }, envFile, log: quiet })).toThrow(/shorter than 32 characters/);
    expect(readFileSync(envFile, 'utf8')).toBe('A=1\n');
  });
});
