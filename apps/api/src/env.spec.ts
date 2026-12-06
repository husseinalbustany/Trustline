import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadAiCredentials, loadMailCredentials, loadSecretFiles } from './env.js';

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

  it('reads a mail connection’s credential from its own file, and the mail credentials together from one file', async () => {
    const one: NodeJS.ProcessEnv = { MAIL_CREDENTIAL_RELAY_FILE: join(dir, 'pepper') };
    loadSecretFiles(one);
    expect(one.MAIL_CREDENTIAL_RELAY).toBe('a-secret-value');
    await writeFile(join(dir, 'mail'), '# the connections\n\nMAIL_CREDENTIAL_SENDGRID_A=SG.key-one\nMAIL_CREDENTIAL_RELAY=from-file\nMAIL_CREDENTIAL_RELAY_HOST=smtp.relay.example\n');
    const env: NodeJS.ProcessEnv = { MAIL_CREDENTIALS_FILE: join(dir, 'mail'), MAIL_CREDENTIAL_RELAY: 'set' };
    loadMailCredentials(env);
    expect(env.MAIL_CREDENTIAL_SENDGRID_A).toBe('SG.key-one');
    // The host a credential is pinned to, beside it.
    expect(env.MAIL_CREDENTIAL_RELAY_HOST).toBe('smtp.relay.example');
    expect(env.MAIL_CREDENTIAL_RELAY).toBe('set');
  });

  it('takes only MAIL_CREDENTIAL_ variables from the mail credentials’ file, and never says what a bad line holds', async () => {
    await writeFile(join(dir, 'bad'), 'MAIL_CREDENTIAL_OK=fine\nDATABASE_URL=postgres://elsewhere\n');
    const env: NodeJS.ProcessEnv = { MAIL_CREDENTIALS_FILE: join(dir, 'bad') };
    expect(() => loadMailCredentials(env)).toThrow('MAIL_CREDENTIALS_FILE line 2 is not MAIL_CREDENTIAL_<NAME>=<value>');
    expect(env.DATABASE_URL).toBeUndefined();
    expect(() => loadMailCredentials({ MAIL_CREDENTIALS_FILE: join(dir, 'missing') })).toThrow('MAIL_CREDENTIALS_FILE names a file that cannot be read');
    // An empty file, as generate-secrets.sh writes it: nothing.
    await writeFile(join(dir, 'empty'), '');
    expect(() => loadMailCredentials({ MAIL_CREDENTIALS_FILE: join(dir, 'empty') })).not.toThrow();
  });

  it('reads the AI connections’ credentials together from one file, leaving a set one alone', async () => {
    const text = ['# the connections', '', 'AI_CREDENTIAL_ANTHROPIC_CLIENT_A=sk-ant-one', '  AI_CREDENTIAL_BEDROCK_B = AKIA:secret=with=equals', 'AI_CREDENTIAL_ANTHROPIC_SET=from-file', ''];
    // Line breaks as Windows writes them, too.
    await writeFile(join(dir, 'ai'), text.join(String.fromCharCode(13, 10)));
    const env: NodeJS.ProcessEnv = { AI_CREDENTIALS_FILE: join(dir, 'ai'), AI_CREDENTIAL_ANTHROPIC_SET: 'set' };
    loadAiCredentials(env);
    expect(env.AI_CREDENTIAL_ANTHROPIC_CLIENT_A).toBe('sk-ant-one');
    expect(env.AI_CREDENTIAL_BEDROCK_B).toBe('AKIA:secret=with=equals');
    expect(env.AI_CREDENTIAL_ANTHROPIC_SET).toBe('set');
    // Nothing set when the variable is not.
    expect(() => loadAiCredentials({})).not.toThrow();
    await writeFile(join(dir, 'empty-ai'), '');
    expect(() => loadAiCredentials({ AI_CREDENTIALS_FILE: join(dir, 'empty-ai') })).not.toThrow();
  });

  it('takes only credentials named for a kind from the AI file, and never says what a bad line holds', async () => {
    const lines = [
      'DATABASE_URL=postgres://elsewhere',
      // Of no kind: a connection could not name it.
      'AI_CREDENTIAL_CLIENT_A=sk-ant-secret-value',
      'MAIL_CREDENTIAL_RELAY=sk-ant-secret-value',
      'AI_CREDENTIAL_anthropic_a=sk-ant-secret-value',
      'AI_CREDENTIAL_OPENAI_A=sk-ant-secret-value',
      `AI_CREDENTIAL_ANTHROPIC_${'X'.repeat(41)}=sk-ant-secret-value`,
      'AI_CREDENTIAL_ANTHROPIC_EMPTY=',
      'sk-ant-secret-value',
    ];
    for (const bad of lines) {
      await writeFile(join(dir, 'bad-ai'), ['AI_CREDENTIAL_ANTHROPIC_OK=fine', bad, ''].join('\n'));
      const env: NodeJS.ProcessEnv = { AI_CREDENTIALS_FILE: join(dir, 'bad-ai') };
      let message = '';
      try {
        loadAiCredentials(env);
      } catch (e) {
        message = (e as Error).message;
      }
      expect([bad, message]).toEqual([bad, 'AI_CREDENTIALS_FILE line 2 is not AI_CREDENTIAL_ANTHROPIC_<NAME>=<value> or AI_CREDENTIAL_BEDROCK_<NAME>=<value>']);
      expect(message).not.toContain('secret');
      expect(env.DATABASE_URL).toBeUndefined();
    }
    expect(() => loadAiCredentials({ AI_CREDENTIALS_FILE: join(dir, 'missing') })).toThrow('AI_CREDENTIALS_FILE names a file that cannot be read');
  });
});
