import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadSecretFiles } from './env.js';

/** Secrets as files (security review 34, L5). */
describe('secrets given as files', () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'env-files-'));
    await writeFile(join(dir, 'pepper'), 'a-secret-value\n');
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it('reads a named secret from its file, without its final line break, and leaves a set one alone', () => {
    const env: NodeJS.ProcessEnv = { SIGNING_PIN_PEPPER_FILE: join(dir, 'pepper'), EMAIL_LINK_SECRET: 'set', EMAIL_LINK_SECRET_FILE: join(dir, 'missing') };
    loadSecretFiles(env);
    expect(env.SIGNING_PIN_PEPPER).toBe('a-secret-value');
    expect(env.EMAIL_LINK_SECRET).toBe('set');
  });

  it('stops on a secret file that cannot be read, and ignores files that are not Trustline secrets', () => {
    expect(() => loadSecretFiles({ SMTP_PASSWORD_FILE: join(dir, 'missing') })).toThrow('SMTP_PASSWORD_FILE names a file that cannot be read');
    const env: NodeJS.ProcessEnv = { SOME_TOOL_FILE: join(dir, 'missing'), AI_CREDENTIAL_ANTHROPIC_MAIN_FILE: join(dir, 'pepper') };
    expect(() => loadSecretFiles(env)).not.toThrow();
    expect(env.SOME_TOOL).toBeUndefined();
    expect(env.AI_CREDENTIAL_ANTHROPIC_MAIN).toBe('a-secret-value');
  });
});
