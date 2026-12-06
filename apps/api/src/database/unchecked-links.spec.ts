import { sql } from 'drizzle-orm';
import { requireEnv } from '../env.js';
import { createDatabase } from './client.js';
import { UNCHECKED_LINKS_REFUSED, withUncheckedLinks } from './unchecked-links.js';

/**
 * Removing a client's rows as an owner that is not a superuser, as on the
 * demo server: refused with a clear message without the grant, and done
 * with only `GRANT SET ON PARAMETER session_replication_role`. Everything
 * here, the probe role included, is rolled back.
 */
describe('withUncheckedLinks', () => {
  const { pool, db } = createDatabase(requireEnv('DATABASE_URL'));
  afterAll(() => pool.end());

  const ROLLBACK = new Error('rolled back on purpose');
  const probe = 'tl_unchecked_links_probe';

  async function inRolledBack(work: (tx: Parameters<Parameters<typeof db.transaction>[0]>[0]) => Promise<void>) {
    await expect(
      db.transaction(async (tx) => {
        await work(tx);
        throw ROLLBACK;
      }),
    ).rejects.toBe(ROLLBACK);
  }

  const replicationRole = async (tx: { execute: typeof db.execute }) =>
    ((await tx.execute(sql`select current_setting('session_replication_role') as v`)).rows[0] as { v: string }).v;

  it('turns the checks off for the work only, as a role allowed to', async () => {
    await inRolledBack(async (tx) => {
      const inside = await withUncheckedLinks(tx, () => replicationRole(tx));
      expect(inside).toBe('replica');
      expect(await replicationRole(tx)).toBe('origin');
    });
  });

  it('refuses, saying what to grant, for an owner without the right, and works once granted', async () => {
    const { rows } = await db.execute(sql`select rolsuper as superuser from pg_roles where rolname = current_user`);
    // Making the probe and granting it needs the superuser, as on a server.
    if (!(rows[0] as { superuser: boolean }).superuser) return;
    await inRolledBack(async (tx) => {
      await tx.execute(sql.raw(`create role ${probe} nologin nosuperuser`));
      await tx.execute(sql.raw(`set local role ${probe}`));
      await expect(withUncheckedLinks(tx, async () => 'ran')).rejects.toThrow(UNCHECKED_LINKS_REFUSED);
      expect(await replicationRole(tx)).toBe('origin');

      await tx.execute(sql`reset role`);
      await tx.execute(sql.raw(`grant set on parameter session_replication_role to ${probe}`));
      await tx.execute(sql.raw(`set local role ${probe}`));
      expect(await withUncheckedLinks(tx, () => replicationRole(tx))).toBe('replica');
      expect(await replicationRole(tx)).toBe('origin');
    });
  });
});
