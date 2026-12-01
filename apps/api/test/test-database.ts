/**
 * The database the test suite runs on: the one `.env` names, with `_test`
 * after its name (`trustline` → `trustline_test`), on the same server, with
 * the same roles. Never the development database itself: an API started
 * with `pnpm dev`, or any other process on that database, runs the
 * background checks (deadlines, reminders, the email worker, digests) over
 * every client in it, the tests' own included, and took a test's
 * notifications, emails and digests from under it while it ran. Created
 * when missing, then migrated and seeded by the global setup.
 */
const SUFFIX = '_test';

/** A connection URL naming the test database instead of its own. */
export function testDatabaseUrl(url: string): string {
  const parsed = new URL(url);
  const name = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
  if (!name) throw new Error('A database URL must name its database');
  if (name.endsWith(SUFFIX)) return url;
  parsed.pathname = `/${encodeURIComponent(name + SUFFIX)}`;
  return parsed.toString();
}

/** The variables that name databases, pointed at the test database. */
export const DATABASE_VARIABLES = ['DATABASE_URL', 'APP_DATABASE_URL', 'PLATFORM_DATABASE_URL'] as const;

export function pointAtTestDatabase(env: NodeJS.ProcessEnv) {
  for (const name of DATABASE_VARIABLES) {
    const value = env[name];
    if (value) env[name] = testDatabaseUrl(value);
  }
}
