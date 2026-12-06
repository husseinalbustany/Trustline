import { sql } from 'drizzle-orm';

/** Anything that runs SQL in the transaction: a Drizzle transaction. */
type Tx = { execute: (query: ReturnType<typeof sql>) => Promise<{ rows: unknown[] }> };

/** What the owner is told when it may not set the parameter (docs/deployments/demo-server.md, "Trustline's database"). */
export const UNCHECKED_LINKS_REFUSED =
  'The database owner may not set session_replication_role, which removing a client needs (its tables point at each other every way). ' +
  'Nothing was removed. As the PostgreSQL superuser, once: GRANT SET ON PARAMETER session_replication_role TO <the owner role>; ' +
  'on the demo server, run new-app-db.sh again with --replication-role (docs/deployments/demo-server.md).';

/**
 * Runs `work` with the links between rows, and the tables' triggers, not
 * checked: for removing every row of one client, whose tables point at
 * each other every way (a document and its published version). Within the
 * caller's transaction only (`set local`), and back on afterwards.
 *
 * The owner role needs the right to set `session_replication_role`: a
 * superuser has it, on PostgreSQL 15 and later a superuser can grant just
 * that (`GRANT SET ON PARAMETER`), and managed servers give it their own
 * way. The owner owns every table and could drop their triggers anyway, so
 * the right adds nothing it could not already do. The setting is tried
 * first, in a savepoint, before anything is removed: refused (42501), it
 * says what to do instead of failing with Postgres' own words.
 */
export async function withUncheckedLinks<T>(tx: Tx, work: () => Promise<T>): Promise<T> {
  await tx.execute(sql`savepoint unchecked_links`);
  try {
    await tx.execute(sql`set local session_replication_role = replica`);
  } catch (error) {
    if (codeOf(error) !== '42501') throw error;
    await tx.execute(sql`rollback to savepoint unchecked_links`);
    throw new Error(UNCHECKED_LINKS_REFUSED, { cause: error });
  }
  await tx.execute(sql`release savepoint unchecked_links`);
  const result = await work();
  await tx.execute(sql`set local session_replication_role = origin`);
  return result;
}

/** Postgres' SQLSTATE, on the error or on its cause (Drizzle wraps it). */
function codeOf(error: unknown): string | undefined {
  for (let e: unknown = error; e && typeof e === 'object'; e = (e as { cause?: unknown }).cause) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === 'string') return code;
  }
  return undefined;
}
