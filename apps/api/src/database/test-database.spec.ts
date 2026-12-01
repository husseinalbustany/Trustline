import { pointAtTestDatabase, testDatabaseUrl } from '../../test/test-database.js';

describe('the test suite’s database', () => {
  it('is the configured one with _test after its name, never the configured one itself', () => {
    expect(testDatabaseUrl('postgres://u:p@localhost:5432/trustline')).toBe('postgres://u:p@localhost:5432/trustline_test');
    expect(testDatabaseUrl('postgres://u:p@localhost:5432/trustline_test')).toBe('postgres://u:p@localhost:5432/trustline_test');
    expect(testDatabaseUrl('postgres://u:p@db:5432/trustline?sslmode=disable')).toBe('postgres://u:p@db:5432/trustline_test?sslmode=disable');
    const env: NodeJS.ProcessEnv = { DATABASE_URL: 'postgres://a@h/x', APP_DATABASE_URL: 'postgres://b@h/x', OTHER: 'postgres://c@h/x' };
    pointAtTestDatabase(env);
    expect(env).toEqual({ DATABASE_URL: 'postgres://a@h/x_test', APP_DATABASE_URL: 'postgres://b@h/x_test', OTHER: 'postgres://c@h/x' });
  });

  it('is what this run uses', () => {
    for (const name of ['DATABASE_URL', 'APP_DATABASE_URL', 'PLATFORM_DATABASE_URL']) {
      expect(new URL(process.env[name]!).pathname).toMatch(/_test$/);
    }
  });
});
