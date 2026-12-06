import { randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { Client } from 'pg';
import { requireEnv } from '../env.js';
import { createDatabase } from './client.js';
import { SCRAM_VERIFIER, loginPasswordStatement, loginPasswordStatements, scramVerifier, setLoginPasswords } from './role-passwords.js';

/**
 * The migration step gives the API's login roles their passwords as SCRAM
 * verifiers, so the password never reaches the server, whose log records
 * every statement of the owner role (security review of the demo server,
 * finding 3).
 */
describe('login role passwords set by the migration step', () => {
  it('are sent as a SCRAM-SHA-256 verifier, never as the password', () => {
    const password = 'Pl41nTextPasswordThatMustNotLeak';
    const statement = loginPasswordStatement('trustline_app', password);
    expect(statement).toMatch(/^alter role "trustline_app" login password 'SCRAM-SHA-256\$4096:[^']+'$/);
    expect(statement).not.toContain(password);
    expect(SCRAM_VERIFIER.test(statement.slice(statement.indexOf("'") + 1, -1))).toBe(true);
  });

  it('get a fresh salt each time, and the same verifier for the same salt', () => {
    expect(scramVerifier('same password')).not.toBe(scramVerifier('same password'));
    const salt = Buffer.alloc(16, 7);
    expect(scramVerifier('same password', salt)).toBe(scramVerifier('same password', salt));
  });

  it('refuse a password that is not printable ASCII, and a name that is not a role name', () => {
    expect(() => scramVerifier('pässword')).toThrow(/printable ASCII/);
    expect(() => scramVerifier('tab\there')).toThrow(/printable ASCII/);
    expect(() => loginPasswordStatement("x'; drop role y; --", 'password')).toThrow(/Not a role name/);
    // A keyword is quoted, so it names a role called current_user, not the caller.
    expect(loginPasswordStatement('current_user', 'password')).toMatch(/^alter role "current_user" /);
  });

  it('do not take a malformed verifier for one', () => {
    const good = scramVerifier('password');
    expect(SCRAM_VERIFIER.test(good)).toBe(true);
    // A short key: the server would store this as a plain password.
    expect(SCRAM_VERIFIER.test(good.replace(/:[^:]+$/, ':AAAA'))).toBe(false);
    expect(SCRAM_VERIFIER.test(good.replace('$4096:', '$0:'))).toBe(false);
  });

  it('name the variable, never the URL or the password, when they cannot be used', () => {
    const roles = { trustline_app: 'APP_DATABASE_URL' };
    const bad = (url: string) => {
      try {
        loginPasswordStatements(roles, { APP_DATABASE_URL: url });
      } catch (error) {
        return (error as Error).message;
      }
      return 'no error';
    };
    const malformed = bad('postgres://trustline_app:a%2Fb c#d@db:x/y');
    expect(malformed).toBe('APP_DATABASE_URL is not a valid connection URL');
    const notAscii = bad(`postgres://trustline_app:${encodeURIComponent('pässwordSecret')}@db/x`);
    expect(notAscii).toMatch(/^APP_DATABASE_URL: .*printable ASCII/);
    expect(notAscii).not.toContain('Secret');
  });

  it('are set only for a URL that names the role and carries a password, decoded', async () => {
    const statements: string[] = [];
    const run = async (statement: string) => void statements.push(statement);
    const roles = { trustline_app: 'APP_DATABASE_URL', trustline_platform: 'PLATFORM_DATABASE_URL', other: 'OTHER_URL' };
    const done = await setLoginPasswords(run, loginPasswordStatements(roles, {
      APP_DATABASE_URL: 'postgres://trustline_app:s3cret%21Value@db:5432/trustline',
      // Another user in the URL: left alone, as before.
      PLATFORM_DATABASE_URL: 'postgres://someone_else:pw@db:5432/trustline',
      // No password: left alone.
      OTHER_URL: 'postgres://other@db:5432/trustline',
    }));
    expect(done).toEqual(['trustline_app']);
    expect(statements).toHaveLength(1);
    expect(statements[0]).not.toContain('s3cret');
    expect(statements[0]).not.toContain('Value');
  });

  describe('against the database', () => {
    const { pool, db } = createDatabase(requireEnv('DATABASE_URL'));
    const role = `zz_scram_${randomBytes(4).toString('hex')}`;
    const password = randomBytes(18).toString('base64url');
    const target = new URL(requireEnv('DATABASE_URL'));
    const connectAs = async (pass: string) => {
      const client = new Client({
        host: target.hostname,
        port: Number(target.port || 5432),
        database: decodeURIComponent(target.pathname.slice(1)),
        user: role,
        password: pass,
      });
      try {
        await client.connect();
        const { rows } = await client.query<{ me: string }>('select current_user as me');
        return rows[0].me;
      } finally {
        await client.end().catch(() => undefined);
      }
    };

    beforeAll(async () => {
      await db.execute(sql.raw(`create role ${role} nologin`));
      await db.execute(sql.raw(`grant connect on database "${target.pathname.slice(1)}" to ${role}`));
    });
    afterAll(async () => {
      await db.execute(sql.raw(`revoke connect on database "${target.pathname.slice(1)}" from ${role}`)).catch(() => undefined);
      await db.execute(sql.raw(`drop role if exists ${role}`));
      await pool.end();
    });

    it('let the role log in with its password, and with no other', async () => {
      const url = `postgres://${role}:${encodeURIComponent(password)}@${target.host}${target.pathname}`;
      await setLoginPasswords(
        (statement) => db.execute(sql.raw(statement)),
        loginPasswordStatements({ [role]: 'ROLE_URL' }, { ROLE_URL: url }),
      );
      expect(await connectAs(password)).toBe(role);
      // 28P01: invalid_password. The server checks passwords over TCP with
      // SCRAM here, as in CI and production (never `trust`).
      await expect(connectAs(`${password}x`)).rejects.toMatchObject({ code: '28P01' });
    });
  });
});
