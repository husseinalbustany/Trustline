import { createHash, createHmac, pbkdf2Sync, randomBytes } from 'node:crypto';

/**
 * How the migration step gives the API's login roles their passwords
 * without the password ever reaching the database server in plain text.
 *
 * The owner role that runs the migrations has every statement logged
 * (`log_statement = 'all'`, security review 34, M5). A plain
 * `ALTER ROLE … PASSWORD '<password>'`, or a query that carries the
 * password as a parameter, would write it to the server's log on every
 * run. Instead the SCRAM-SHA-256 verifier is computed here and sent: the
 * server stores it as it is (as it does any password already in that
 * form), and the log shows only the verifier, from which the password
 * cannot be read back.
 */

/** PostgreSQL's own number of iterations (`scram_iterations`, default 4096). */
export const SCRAM_ITERATIONS = 4096;
const SALT_BYTES = 16;

/**
 * What a verifier looks like: `SCRAM-SHA-256$<iterations>:<salt>$<StoredKey>:<ServerKey>`,
 * in base64, with a 16-byte salt and two 32-byte keys. Anything else the
 * server would not recognise as a verifier, and would store as a plain
 * password instead.
 */
export const SCRAM_VERIFIER = /^SCRAM-SHA-256\$[1-9]\d*:[A-Za-z0-9+/]{22}==\$[A-Za-z0-9+/]{43}=:[A-Za-z0-9+/]{43}=$/;

/**
 * The SCRAM-SHA-256 verifier PostgreSQL stores for `password` (RFC 5802 and
 * RFC 7677, as `pg_be_scram_build_secret` makes it).
 *
 * PostgreSQL passes a password through SASLprep before hashing it, which
 * leaves printable ASCII as it is but may change other characters. Rather
 * than imitate SASLprep, a password with anything but printable ASCII is
 * refused: the passwords Trustline generates are letters and digits.
 */
export function scramVerifier(password: string, salt: Buffer = randomBytes(SALT_BYTES), iterations = SCRAM_ITERATIONS): string {
  if (!/^[\x20-\x7e]+$/.test(password)) {
    throw new Error('A database role password must be printable ASCII characters only');
  }
  const salted = pbkdf2Sync(password, salt, iterations, 32, 'sha256');
  const clientKey = createHmac('sha256', salted).update('Client Key').digest();
  const storedKey = createHash('sha256').update(clientKey).digest();
  const serverKey = createHmac('sha256', salted).update('Server Key').digest();
  return `SCRAM-SHA-256$${iterations}:${salt.toString('base64')}$${storedKey.toString('base64')}:${serverKey.toString('base64')}`;
}

/**
 * Only these names, which come from the code, are ever written into the
 * statement, and always double-quoted, so that a keyword such as
 * `current_user` or `public` is read as a plain name.
 */
const ROLE_NAME = /^[a-z_][a-z0-9_]*$/;

/**
 * The statement that lets `role` log in with `password`, carrying its
 * verifier and never the password. The role name and the verifier are both
 * checked against strict patterns, so neither can end the quoted literal.
 */
export function loginPasswordStatement(role: string, password: string, salt?: Buffer): string {
  if (!ROLE_NAME.test(role)) throw new Error(`Not a role name: ${role}`);
  const verifier = scramVerifier(password, salt);
  if (!SCRAM_VERIFIER.test(verifier)) throw new Error('The SCRAM verifier is malformed');
  return `alter role "${role}" login password '${verifier}'`;
}

/**
 * The statements that give each login role the password in its connection
 * URL: for each role whose URL is set, names that role and carries a
 * password. Built before anything is changed, so that a URL or password
 * that cannot be used stops the run before the migrations, not after. An
 * error names the variable, never its value: the URL holds the password.
 */
export function loginPasswordStatements(
  roles: Record<string, string>,
  env: NodeJS.ProcessEnv = process.env,
): { role: string; statement: string }[] {
  const statements: { role: string; statement: string }[] = [];
  for (const [role, variable] of Object.entries(roles)) {
    const url = env[variable];
    if (!url) continue;
    let username: string;
    let password: string;
    try {
      ({ username, password } = new URL(url));
      password = decodeURIComponent(password);
    } catch {
      // Not the parser's error: Node's carries the whole URL as its input.
      throw new Error(`${variable} is not a valid connection URL`);
    }
    if (username !== role || !password) continue;
    try {
      statements.push({ role, statement: loginPasswordStatement(role, password) });
    } catch (error) {
      throw new Error(`${variable}: ${(error as Error).message}`);
    }
  }
  return statements;
}

/**
 * Runs the statements from `loginPasswordStatements`. Returns the roles it
 * set.
 */
export async function setLoginPasswords(
  run: (statement: string) => Promise<unknown>,
  statements: { role: string; statement: string }[],
): Promise<string[]> {
  for (const { statement } of statements) await run(statement);
  return statements.map(({ role }) => role);
}
