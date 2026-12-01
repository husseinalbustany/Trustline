import '../src/env.js';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { requireEnv } from '../src/env.js';
import { runMigrations } from '../src/database/migrate.js';
import { seed } from '../src/database/seed.js';
import { testDatabaseUrl } from './test-database.js';

/**
 * Tests run against a real Postgres: a database of their own
 * (test/test-database.ts, `DATABASE_URL` as vitest.config.ts sets it),
 * migrated and seeded with the demo tenants. When missing, it is made as a
 * copy of the development database (`pg_dump` and `pg_restore`), so that
 * the tests of what a migration did to the clients that existed before it
 * still find such clients. A database is never copied into itself.
 */
export default async function setup() {
  const url = requireEnv('DATABASE_URL');
  if (testDatabaseUrl(url) !== url) throw new Error('The tests must run on their own database: see test/test-database.ts');
  const development = process.env.TEST_SOURCE_DATABASE_URL;
  if (development === url) throw new Error('The test database cannot be a copy of itself');
  if (await createIfMissing(url) && development) copyInto(development, url);
  await runMigrations();
  await seed();
}

/** Creates the test database, as its owner, from the server's maintenance database; true when it made it. */
async function createIfMissing(url: string) {
  const target = new URL(url);
  const name = decodeURIComponent(target.pathname.slice(1));
  const maintenance = new URL(url);
  maintenance.pathname = '/postgres';
  const client = new pg.Client({ connectionString: maintenance.toString() });
  await client.connect();
  try {
    const { rowCount } = await client.query('select from pg_database where datname = $1', [name]);
    if (rowCount) return false;
    // Two runs starting at once: the second finds it made, and leaves it.
    return await client.query(`create database "${name.replaceAll('"', '""')}"`).then(
      () => true,
      (error: { code?: string }) => {
        if (error.code !== '42P04') throw error;
        return false;
      },
    );
  } finally {
    await client.end();
  }
}

/**
 * Copies the development database into the new, empty test database, as its
 * owner, then takes back what a new database gives everyone and migration
 * 0063 took away (temporary tables), which a copy of one database does not
 * carry. The migrations then bring it up to date.
 */
function copyInto(from: string, to: string) {
  const dir = mkdtempSync(join(tmpdir(), 'trustline-test-db-'));
  try {
    const file = join(dir, 'development.dump');
    execFileSync('pg_dump', ['--format=custom', `--file=${file}`, from], { stdio: 'inherit' });
    execFileSync('pg_restore', ['--no-owner', `--dbname=${to}`, file], { stdio: 'inherit' });
    const name = decodeURIComponent(new URL(to).pathname.slice(1));
    execFileSync('psql', ['-q', '-v', 'ON_ERROR_STOP=1', '-c', `revoke temporary on database "${name.replaceAll('"', '""')}" from public`, to], { stdio: 'inherit' });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
