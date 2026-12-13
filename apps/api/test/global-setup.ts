import '../src/env.js';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { requireEnv } from '../src/env.js';
import { runMigrations } from '../src/database/migrate.js';
import { seed } from '../src/database/seed.js';
import type { TestProject } from 'vitest/node';
import { testDatabaseUrl } from './test-database.js';

declare module 'vitest' {
  export interface ProvidedContext {
    /**
     * The test database held demonstration clients before this run's
     * migrations: it is a copy of a development database, or one an earlier
     * run seeded. Only then can the tests of what a migration did to the
     * clients that existed before it find such clients. A new database copied
     * from an empty one (as in CI) has none, and those checks are not made.
     */
    clientsBeforeMigrations: boolean;
  }
}

/**
 * Tests run against a real Postgres: a database of their own
 * (test/test-database.ts, `DATABASE_URL` as vitest.config.ts sets it),
 * migrated and seeded with the demo tenants. When missing, it is made as a
 * copy of the development database (`pg_dump` and `pg_restore`), so that
 * the tests of what a migration did to the clients that existed before it
 * still find such clients. A database is never copied into itself.
 */
export default async function setup(project: TestProject) {
  const url = requireEnv('DATABASE_URL');
  if (testDatabaseUrl(url) !== url) throw new Error('The tests must run on their own database: see test/test-database.ts');
  const development = process.env.TEST_SOURCE_DATABASE_URL;
  if (development === url) throw new Error('The test database cannot be a copy of itself');
  if (await createIfMissing(url) && development) copyInto(development, url);
  project.provide('clientsBeforeMigrations', await hasDemonstrationClients(url));
  await runMigrations();
  await seed();
}

/** Whether the database already holds demonstration clients, before any migration of this run. */
async function hasDemonstrationClients(url: string) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const { rows } = await client.query<{ table: string | null }>(`select to_regclass('public.tenants')::text as table`);
    if (!rows[0]?.table) return false;
    const { rowCount } = await client.query(`select 1 from tenants where slug like 'demo-%' limit 1`);
    return (rowCount ?? 0) > 0;
  } finally {
    await client.end();
  }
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
