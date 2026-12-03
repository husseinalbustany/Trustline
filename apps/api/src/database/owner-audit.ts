import { requireEnv } from '../env.js';
import { createDatabase } from './client.js';
import { sql } from 'drizzle-orm';

/**
 * Every statement of the owner role audited (security review 34, M5): with
 * pgaudit where the server has it (Azure Flexible Server, once
 * `shared_preload_libraries` includes it), else PostgreSQL's own
 * statement log. Run once, as the owner (DATABASE_URL), after the first
 * migration; safe to run again. The API's roles are left alone.
 */
export async function auditOwner() {
  const { pool, db } = createDatabase(requireEnv('DATABASE_URL'));
  try {
    const { rows } = await db.execute<{ loaded: boolean }>(
      sql`select exists (select from pg_available_extensions where name = 'pgaudit') and current_setting('shared_preload_libraries') like '%pgaudit%' as loaded`,
    );
    if (rows[0]?.loaded) {
      await db.execute(sql`create extension if not exists pgaudit`);
      await db.execute(sql.raw(`alter role current_user set pgaudit.log = 'all'`));
      return 'pgaudit';
    }
    await db.execute(sql.raw(`alter role current_user set log_statement = 'all'`));
    return 'log_statement';
  } finally {
    await pool.end();
  }
}

if (import.meta.main) {
  console.log(`Owner role audited by ${await auditOwner()}.`);
}
