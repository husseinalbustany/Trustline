import { inject } from 'vitest';
import { execFileSync } from 'node:child_process';
import { createPublicKey, generateKeyPairSync, randomBytes, verify } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { and, asc, eq, sql } from 'drizzle-orm';
import { AuditChainCheck } from '../src/audit/chain-check.service.js';
import { bodyOf, checkpointMessage, GENESIS_HASH, ipCommitmentOf, linkHash, sha256 } from '../src/audit/chain.js';
import { createDatabase } from '../src/database/client.js';
import {
  auditChain,
  auditChainCheckpoints,
  auditChainHeads,
  auditChainVerifications,
  auditLog,
  auditRedactions,
  notifications,
  platformAuditLog,
  tenants,
} from '../src/database/schema.js';
import { TenantDb } from '../src/database/tenant-db.service.js';
import { requireEnv } from '../src/env.js';
import { keyIdOf } from '../src/audit/audit-keys.js';
import { RedactionKeys } from '../src/audit/redaction-keys.js';
import { bodyHashNow, parseSeq, redactAuditEntry } from '../src/platform/redact-audit-entry.js';
import { momentIn, startOfDay } from '../src/i18n/time-zones.js';
import { daytimeZone, testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * The audit trail's seal (docs/specs/audit-trail.md, "Tamper evidence"):
 * every entry chained by the database at commit, whoever wrote it; the
 * daily check that finds each kind of tampering done as the owner role;
 * signed checkpoints; the notices of a break; and the status route.
 */
describe('the audit chain', () => {
  const run = randomBytes(4).toString('hex');
  let bench: TestBench;
  let check: AuditChainCheck;
  let a: Hospital;
  let b: Hospital;
  let quality: Staff;
  let reporter: Staff;
  const http = () => bench.http();
  const status = (cookie: string, query = '') => http().get(`/audit/status${query}`).set('Cookie', cookie);

  /** A hospital of its own for each tampering, so that each break is its own. */
  const fresh = (suffix: string) => bench.createHospital(suffix);

  const chainOf = (tenantId: string) =>
    bench.owner.db
      .select()
      .from(auditChain)
      .where(eq(auditChain.tenantId, tenantId))
      .orderBy(asc(auditChain.seq));

  const entriesOf = (tenantId: string) =>
    bench.owner.db.select().from(auditLog).where(eq(auditLog.tenantId, tenantId));

  const told = (userId: string) =>
    bench.owner.db
      .select({ data: notifications.data })
      .from(notifications)
      .where(and(eq(notifications.userId, userId), eq(notifications.kind, 'audit_chain_broken')));

  beforeAll(async () => {
    bench = await testBench('aud', run);
    check = bench.app.get(AuditChainCheck);
    a = await bench.createHospital('a');
    b = await bench.createHospital('b');
    quality = await bench.createStaff(a, 'quality', { role: 'quality_officer', orgUnitId: null });
    reporter = await bench.createStaff(a, 'reporter', { role: 'reporter', orgUnitId: null });
  }, 60_000);

  afterAll(() => bench.close());

  describe('sealing', () => {
    it('chains every entry at commit, from 1 with no gaps, the body the same in the database and here', async () => {
      // An entry of the admin portal's, written in raw SQL by the platform role.
      await http()
        .patch(`/platform/tenants/${a.id}/subscription`)
        .set('Cookie', bench.platform)
        .send({ limitOverrides: { sites: 40 } })
        .expect(200);
      const chain = await chainOf(a.id);
      const entries = await entriesOf(a.id);
      expect(chain.length).toBe(entries.length);
      expect(chain.map((c) => c.seq)).toEqual(entries.map((_, i) => i + 1));
      expect(new Set(chain.map((c) => c.entryId))).toEqual(new Set(entries.map((e) => e.id)));
      expect(entries.map((e) => e.action)).toEqual(expect.arrayContaining(['sign_in', 'user_created', 'subscription_changed']));
      const [head] = await bench.owner.db.select().from(auditChainHeads).where(eq(auditChainHeads.tenantId, a.id));
      expect(head).toMatchObject({ seq: chain.length, hash: chain.at(-1)!.hash });

      // Rebuilt here as the database built it, link by link.
      const { rows } = await bench.owner.db.execute<{
        seq: string;
        body: string;
        id: string;
        occurred_at: string;
        actor_id: string | null;
        action: string;
        entity_type: string | null;
        entity_id: string | null;
        changes: string | null;
        ip_address: string | null;
        ip_salt: string | null;
        ip_commitment: string | null;
      }>(sql`
        select c.seq::text as seq, audit_chain_body(e, c.seq, c.ip_commitment) as body, e.id,
               to_char(e.occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as occurred_at,
               e.actor_id, e.action, e.entity_type, e.entity_id, e.changes::text as changes,
               e.ip_address, e.ip_salt, c.ip_commitment
        from audit_chain c join audit_log e on e.id = c.entry_id
        where c.tenant_id = ${a.id} order by c.seq`);
      let prev = GENESIS_HASH;
      for (const [i, row] of rows.entries()) {
        const seq = Number(row.seq);
        const body = bodyOf(
          {
            id: row.id,
            tenantId: a.id,
            occurredAt: row.occurred_at,
            actorId: row.actor_id,
            action: row.action,
            entityType: row.entity_type,
            entityId: row.entity_id,
            changes: row.changes,
          },
          seq,
          row.ip_commitment,
        );
        expect(body).toBe(row.body);
        expect(chain[i]).toMatchObject({
          prevHash: prev,
          bodyHash: sha256(body),
          hash: linkHash(seq, prev, sha256(body)),
          sealedLate: false,
        });
        prev = chain[i].hash;
        // An address is kept with its salt, and the body holds only the
        // commitment to it.
        if (row.ip_address !== null) {
          expect(row.ip_salt).toMatch(/^[0-9a-f]{64}$/);
          expect(row.ip_commitment).toBe(ipCommitmentOf(row.ip_salt, row.ip_address));
          expect(body).not.toContain(row.ip_address);
        } else {
          expect(row.ip_commitment).toBeNull();
        }
      }
      expect(rows.some((r) => r.action === 'sign_in' && r.ip_address !== null)).toBe(true);
    });

    it('seals nothing of a transaction that is rolled back, nor of a savepoint undone', async () => {
      const app = createDatabase(requireEnv('APP_DATABASE_URL'));
      const tenantDb = new TenantDb(app.db);
      const before = (await chainOf(a.id)).length;
      const undone = new Error('undone');
      try {
        await expect(
          tenantDb.withTenant(a.id, async (tx) => {
            await tx.insert(auditLog).values({ tenantId: a.id, action: 'sign_out', entityType: 'user', entityId: a.adminId });
            throw undone;
          }),
        ).rejects.toBe(undone);
        await tenantDb.withTenant(a.id, async (tx) => {
          await tx
            .transaction(async (sp) => {
              await sp.insert(auditLog).values({ tenantId: a.id, action: 'sign_out', entityType: 'user', entityId: a.adminId });
              throw undone;
            })
            .catch(() => undefined);
          await tx.insert(auditLog).values({ tenantId: a.id, action: 'sign_out', entityType: 'user', entityId: quality.id });
        });
      } finally {
        await app.pool.end();
      }
      const chain = await chainOf(a.id);
      expect(chain.length).toBe(before + 1);
      const [last] = await bench.owner.db.select().from(auditLog).where(eq(auditLog.id, chain.at(-1)!.entryId));
      expect(last).toMatchObject({ action: 'sign_out', entityId: quality.id });
      expect((await entriesOf(a.id)).length).toBe(chain.length);
    });

    it('cannot be written by the application, nor read by the admin portal beyond the results', async () => {
      const app = createDatabase(requireEnv('APP_DATABASE_URL'));
      const platform = createDatabase(requireEnv('PLATFORM_DATABASE_URL'));
      const tenantDb = new TenantDb(app.db);
      const denied = { cause: { code: '42501' } };
      try {
        const [first] = await chainOf(a.id);
        const attempts = [
          (tx: Parameters<Parameters<TenantDb['withTenant']>[1]>[0]) =>
            tx.insert(auditChain).values({ ...first, seq: 999_999, entryId: a.id }),
          (tx: Parameters<Parameters<TenantDb['withTenant']>[1]>[0]) => tx.update(auditChain).set({ hash: GENESIS_HASH }),
          (tx: Parameters<Parameters<TenantDb['withTenant']>[1]>[0]) => tx.delete(auditChain),
          (tx: Parameters<Parameters<TenantDb['withTenant']>[1]>[0]) => tx.update(auditChainHeads).set({ seq: 1 }),
          (tx: Parameters<Parameters<TenantDb['withTenant']>[1]>[0]) => tx.update(auditChainCheckpoints).set({ seq: 1 }),
          (tx: Parameters<Parameters<TenantDb['withTenant']>[1]>[0]) => tx.delete(auditChainVerifications),
          (tx: Parameters<Parameters<TenantDb['withTenant']>[1]>[0]) =>
            tx.execute(sql`select audit_chain_seal_entry(e, false) from audit_log e limit 1`),
        ];
        for (const attempt of attempts) {
          await expect(tenantDb.withTenant(a.id, attempt)).rejects.toMatchObject(denied);
        }
        // The break notice to Trustline's log: for its own client only.
        await expect(
          tenantDb.withTenant(a.id, (tx) =>
            tx.execute(sql`select audit_chain_report_break(${b.id}::uuid, 'gap', 1, null)`),
          ),
        ).rejects.toMatchObject(denied);
        await expect(platform.db.select().from(auditChain)).rejects.toMatchObject(denied);
        await expect(platform.db.select().from(auditLog)).rejects.toMatchObject(denied);
        await platform.db.select().from(auditChainVerifications).limit(1);
        // Another client's chain is not seen.
        expect(await tenantDb.withTenant(a.id, (tx) => tx.select().from(auditChain).where(eq(auditChain.tenantId, b.id)))).toEqual([]);
      } finally {
        await app.pool.end();
        await platform.pool.end();
      }
    });
  });

  describe('the daily verification', () => {
    it('passes an unbroken chain and signs its head with the published key', async () => {
      const result = await check.verify(a.id, { full: true });
      const [head] = await bench.owner.db.select().from(auditChainHeads).where(eq(auditChainHeads.tenantId, a.id));
      expect(result).toMatchObject({ result: 'passed', full: true, fromSeq: 1, toSeq: head.seq, signed: true, kind: null });
      const [cp] = await bench.owner.db
        .select()
        .from(auditChainCheckpoints)
        .where(eq(auditChainCheckpoints.tenantId, a.id));
      expect(cp).toMatchObject({ seq: head.seq, hash: head.hash, keyId: expect.stringMatching(/^ed25519-[0-9a-f]{16}$/) });
      // Anyone can check it with the key Trustline publishes, signed in or not.
      const keys = (await http().get('/audit/keys').expect(200)).body.keys as { keyId: string; publicKey: string; current: boolean }[];
      const key = keys.find((k) => k.keyId === cp.keyId)!;
      expect(key).toMatchObject({ algorithm: 'Ed25519', current: true });
      const publicKey = createPublicKey({ key: Buffer.from(key.publicKey, 'base64'), format: 'der', type: 'spki' });
      expect(verify(null, Buffer.from(checkpointMessage({ ...cp, tenantId: a.id })), publicKey, Buffer.from(cp.signature!, 'base64'))).toBe(true);
      // And daily, from that checkpoint on.
      const second = bench.cookieOf(await bench.login(a.slug, reporter.email).expect(200));
      await http().post('/auth/logout').set('Cookie', second).expect(204);
      const daily = await check.verify(a.id);
      expect(daily).toMatchObject({ result: 'passed', full: false, fromSeq: head.seq, toSeq: head.seq + 2 });
    });

    it('runs once a day per client, from 02:00 on its calendar, the first one in full', async () => {
      const h = await fresh('daily');
      // A time zone where it is now between 03:00 and 22:00: the check runs
      // at the database's time, which it records (security review 12, M1).
      const zone = daytimeZone();
      await http().patch(`/platform/tenants/${h.id}`).set('Cookie', bench.platform).send({ timeZone: zone }).expect(200);
      const today = momentIn(new Date(), zone).slice(0, 10);
      const one = new Date(startOfDay(today, zone).getTime() + 3_600_000);
      const runs = () => bench.owner.db.select().from(auditChainVerifications).where(eq(auditChainVerifications.tenantId, h.id));
      expect(await check.run(one, [h.id])).toMatchObject({ checked: 0 });
      expect(await runs()).toEqual([]);
      expect(await check.run(new Date(), [h.id])).toMatchObject({ checked: 1, broken: 0 });
      expect(await check.run(new Date(Date.now() + 60_000), [h.id])).toMatchObject({ checked: 0, failed: 0 });
      expect(await runs()).toEqual([expect.objectContaining({ result: 'passed', full: true })]);
    });

    describe('finds tampering done as the owner role', () => {
      const broken = async (h: Hospital, full = true) => (await check.verify(h.id, { full }))!;

      it('an entry changed', async () => {
        const h = await fresh('changed');
        const [entry] = await bench.owner.db.select().from(auditLog).where(and(eq(auditLog.tenantId, h.id), eq(auditLog.action, 'sign_in')));
        const [seal] = await bench.owner.db.select().from(auditChain).where(eq(auditChain.entryId, entry.id));
        await bench.owner.db.update(auditLog).set({ changes: { client: 'elsewhere' } }).where(eq(auditLog.id, entry.id));
        expect(await broken(h)).toMatchObject({ result: 'failed', kind: 'content_changed', firstBadSeq: seal.seq, firstBadEntryId: entry.id });
      });

      it('an entry deleted', async () => {
        const h = await fresh('deleted');
        const [entry] = await bench.owner.db.select().from(auditLog).where(and(eq(auditLog.tenantId, h.id), eq(auditLog.action, 'user_created')));
        const [seal] = await bench.owner.db.select().from(auditChain).where(eq(auditChain.entryId, entry.id));
        await bench.owner.db.delete(auditLog).where(eq(auditLog.id, entry.id));
        expect(await broken(h)).toMatchObject({ kind: 'missing_entry', firstBadSeq: seal.seq });
      });

      it('an entry added with the triggers disabled', async () => {
        const h = await fresh('replica');
        await bench.owner.db.transaction(async (tx) => {
          await tx.execute(sql`set local session_replication_role = replica`);
          await tx.execute(sql`
            insert into audit_log (tenant_id, action, entity_type, entity_id, occurred_at)
            values (${h.id}, 'sign_out', 'user', ${h.adminId}, now() - interval '20 minutes')`);
        });
        const [unsealed] = await bench.owner.db
          .select({ id: auditLog.id })
          .from(auditLog)
          .where(and(eq(auditLog.tenantId, h.id), sql`not exists (select from audit_chain c where c.entry_id = ${auditLog.id})`));
        expect(await broken(h)).toMatchObject({ kind: 'missing_seal', firstBadSeq: null, firstBadEntryId: unsealed.id });
      });

      it('the end of the chain cut off, against a checkpoint', async () => {
        const h = await fresh('rewound');
        expect(await check.verify(h.id)).toMatchObject({ result: 'passed', signed: true });
        const [head] = await bench.owner.db.select().from(auditChainHeads).where(eq(auditChainHeads.tenantId, h.id));
        const [last] = await bench.owner.db
          .select()
          .from(auditChain)
          .where(and(eq(auditChain.tenantId, h.id), eq(auditChain.seq, head.seq)));
        await bench.owner.db.delete(auditChain).where(and(eq(auditChain.tenantId, h.id), eq(auditChain.seq, head.seq)));
        await bench.owner.db.delete(auditLog).where(eq(auditLog.id, last.entryId));
        await bench.owner.db
          .update(auditChainHeads)
          .set({ seq: head.seq - 1, hash: last.prevHash })
          .where(eq(auditChainHeads.tenantId, h.id));
        expect(await broken(h, false)).toMatchObject({ kind: 'head_rewound', firstBadSeq: head.seq });
      });

      it('an entry dated before the checkpoint it follows', async () => {
        const h = await fresh('backdated');
        expect(await check.verify(h.id)).toMatchObject({ result: 'passed' });
        // Sealed as any other, by the trigger: only its time gives it away.
        await bench.owner.db.execute(sql`
          insert into audit_log (tenant_id, action, entity_type, entity_id, occurred_at)
          values (${h.id}, 'sign_out', 'user', ${h.adminId}, now() - interval '1 day')`);
        const [head] = await bench.owner.db.select().from(auditChainHeads).where(eq(auditChainHeads.tenantId, h.id));
        expect(await broken(h, false)).toMatchObject({ kind: 'backdated', firstBadSeq: head.seq });
      });

      it('a checkpoint changed', async () => {
        const h = await fresh('checkpoint');
        expect(await check.verify(h.id)).toMatchObject({ result: 'passed' });
        await bench.owner.db.update(auditChainCheckpoints).set({ hash: GENESIS_HASH }).where(eq(auditChainCheckpoints.tenantId, h.id));
        expect(await broken(h)).toMatchObject({ kind: 'bad_checkpoint' });
      });
    });

    it('says a break at once: in the result, in Trustline’s log, and to those who may see the trail, once', async () => {
      const h = await fresh('told');
      const hQuality = await bench.createStaff(h, 'hquality', { role: 'quality_officer', orgUnitId: null });
      const hReporter = await bench.createStaff(h, 'hreporter', { role: 'reporter', orgUnitId: null });
      const [entry] = await bench.owner.db.select().from(auditLog).where(and(eq(auditLog.tenantId, h.id), eq(auditLog.action, 'sign_in')));
      await bench.owner.db.update(auditLog).set({ action: 'sign_out' }).where(eq(auditLog.id, entry.id));
      const found = (await check.verify(h.id, { full: true }))!;
      expect(found).toMatchObject({ result: 'failed', kind: 'content_changed' });
      const [logged] = await bench.owner.db
        .select()
        .from(platformAuditLog)
        .where(and(eq(platformAuditLog.targetTenantId, h.id), eq(platformAuditLog.action, 'audit_chain_broken')));
      expect(logged).toMatchObject({ adminId: null, details: { kind: 'content_changed', firstBadSeq: found.firstBadSeq, firstBadEntryId: entry.id } });
      // The Administrator (audit.view, settings.manage) and the Quality
      // officer (audit.view); not someone who holds neither.
      for (const who of [h.adminId, hQuality.id]) {
        expect(await told(who)).toEqual([{ data: { kind: 'content_changed', firstBadSeq: found.firstBadSeq!, serious: true } }]);
      }
      expect(await told(hReporter.id)).toEqual([]);
      // Found again the next day: recorded, not told again.
      expect(await check.verify(h.id, { full: true })).toMatchObject({ result: 'failed' });
      expect(await told(h.adminId)).toHaveLength(1);
      // Shown on the status, and kept there.
      expect((await status(h.cookie).expect(200)).body).toMatchObject({
        lastCheck: { result: 'failed', kind: 'content_changed', firstBadSeq: found.firstBadSeq },
        broken: { kind: 'content_changed', firstBadSeq: found.firstBadSeq, firstBadEntryId: entry.id },
      });
      // Another client's trail knows nothing of it.
      expect((await status(b.cookie).expect(200)).body.broken).toBeNull();
    });
  });

  describe('GET /audit/status', () => {
    it('is refused without a session, without audit.view for the whole organization, and with any query', async () => {
      await http().get('/audit/status').expect(401);
      expect((await status(reporter.cookie).expect(403)).body).toMatchObject({ code: 'missing_permission', permission: 'audit.view' });
      // Granted for one unit only: a unit's trail would still name what
      // lies outside it.
      const unit = await bench.createUnit(a, 'department', `AUD-${run}`, null);
      await bench.createRole(a, 'unit_auditor', ['audit.view']);
      const unitAuditor = await bench.createStaff(a, 'unitauditor', { role: 'unit_auditor', orgUnitId: unit });
      await status(unitAuditor.cookie).expect(403);
      await status(a.cookie, '?full=true').expect(400);
    });

    it('shows the head, the last check, where the seal began, and whether checkpoints are signed', async () => {
      const h = await fresh('status');
      const empty = (await status(h.cookie).expect(200)).body;
      expect(empty).toMatchObject({ lastCheck: null, broken: null, sealedOn: null, sealedBefore: 0, signing: 'signed' });
      await check.verify(h.id, { full: true });
      const [head] = await bench.owner.db.select().from(auditChainHeads).where(eq(auditChainHeads.tenantId, h.id));
      const body = (await status(h.cookie).expect(200)).body;
      expect(body).toMatchObject({
        head: { seq: head.seq, at: expect.any(String) },
        lastCheck: { result: 'passed', full: true, fromSeq: 1, toSeq: head.seq, kind: null, signed: true, redacted: 0 },
        broken: null,
      });
      // The Quality officer may read it too.
      await status(quality.cookie).expect(200);
    });

    // Needs a client from before migration 0058: a test database copied from development (test/global-setup.ts).
    it.runIf(inject('clientsBeforeMigrations'))('says, for a client that existed before the seal, how many entries were recorded before it', async () => {
      const [demo] = await bench.owner.db
        .select({ changes: auditLog.changes, tenantId: auditLog.tenantId })
        .from(auditLog)
        .innerJoin(tenants, eq(tenants.id, auditLog.tenantId))
        .where(and(eq(tenants.slug, 'demo-jci'), eq(auditLog.action, 'audit_chain_started')));
      expect(demo.changes).toMatchObject({ migration: '0058_audit_chain_seal', sealedBefore: expect.any(Number), sealedOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });
      const late = await bench.owner.db
        .select({ seq: auditChain.seq })
        .from(auditChain)
        .where(and(eq(auditChain.tenantId, demo.tenantId), eq(auditChain.sealedLate, true)));
      expect(late.map((r) => r.seq)).toEqual(
        Array.from({ length: (demo.changes as { sealedBefore: number }).sealedBefore }, (_, i) => i + 1),
      );
    });
  });

  describe('audit.view', () => {
    it('is held by the Administrator and the Quality officer, existing clients included, and the grant was audited', async () => {
      for (const cookie of [a.cookie, quality.cookie]) {
        expect((await http().get('/auth/me').set('Cookie', cookie).expect(200)).body.permissions).toContain('audit.view');
      }
      expect((await http().get('/auth/me').set('Cookie', reporter.cookie).expect(200)).body.permissions).not.toContain('audit.view');
      const { rows } = await bench.owner.db.execute<{ slug: string; permissions: string[] }>(sql`
        select t.slug, r.permissions from roles r join tenants t on t.id = r.tenant_id
        where t.slug like 'demo-%' and r.is_system and r.code in ('administrator', 'quality_officer')`);
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.filter((r) => !r.permissions.includes('audit.view'))).toEqual([]);
      // Who had it given by migration 0059 needs clients from before it (test/global-setup.ts).
      if (!inject('clientsBeforeMigrations')) return;
      const { rows: audited } = await bench.owner.db.execute<{ n: number }>(sql`
        select count(distinct a.tenant_id)::int as n from audit_log a join tenants t on t.id = a.tenant_id
        where t.slug like 'demo-%' and a.action = 'built_in_roles_changed_by_system'
          and a.changes ->> 'migration' = '0059_audit_view_for_existing_clients'`);
      const { rows: demos } = await bench.owner.db.execute<{ n: number }>(sql`select count(*)::int as n from tenants where slug like 'demo-%'`);
      expect(audited[0].n).toBe(demos[0].n);
    });
  });

  describe('given policies.import', () => {
    const importNotices = (userId: string) =>
      bench.owner.db
        .select({ data: notifications.data })
        .from(notifications)
        .where(and(eq(notifications.userId, userId), eq(notifications.kind, 'policies_import_granted')));

    it('by a role, tells the other Quality officers and Administrators, not the one who gave it nor the one given it', async () => {
      const second = await bench.createStaff(a, 'secondadmin', { role: 'administrator', orgUnitId: null });
      const person = await bench.createStaff(a, 'importer', { role: 'reporter', orgUnitId: null });
      await http()
        .put(`/users/${person.id}/roles`)
        .set('Cookie', a.cookie)
        .send({ roles: [{ roleId: a.roles.quality_officer, orgUnitId: null }] })
        .expect(200);
      for (const who of [quality.id, second.id]) {
        expect(await importNotices(who)).toEqual(
          expect.arrayContaining([{ data: { personId: person.id, serious: false } }]),
        );
      }
      for (const who of [a.adminId, person.id, reporter.id]) {
        expect((await importNotices(who)).filter((n) => n.data.personId === person.id)).toEqual([]);
      }
      // Shown with the person's name.
      const shown = (await http().get('/notifications').set('Cookie', quality.cookie).expect(200)).body.items;
      expect(shown.find((n: { kind: string }) => n.kind === 'policies_import_granted')).toMatchObject({
        person: { id: person.id, name: { en: 'Person importer' } },
        document: null,
        incident: null,
      });
      // Given the same again: nobody is told twice.
      const before = (await importNotices(quality.id)).length;
      await http()
        .put(`/users/${person.id}/roles`)
        .set('Cookie', a.cookie)
        .send({ roles: [{ roleId: a.roles.quality_officer, orgUnitId: null }, { roleId: a.roles.reporter, orgUnitId: null }] })
        .expect(200);
      expect(await importNotices(quality.id)).toHaveLength(before);
    });

    it('by a role it is added to, tells the same of each of its holders', async () => {
      await bench.createRole(a, 'doc_keeper', ['policies.view']);
      const keeper = await bench.createStaff(a, 'keeper', { role: 'doc_keeper', orgUnitId: null });
      const [role] = (await http().get('/roles').set('Cookie', a.cookie).expect(200)).body.roles.filter(
        (r: { code: string }) => r.code === 'doc_keeper',
      );
      await http()
        .patch(`/roles/${role.id}`)
        .set('Cookie', a.cookie)
        .send({ permissions: ['policies.view', 'policies.import'] })
        .expect(200);
      expect(await importNotices(quality.id)).toEqual(
        expect.arrayContaining([{ data: { personId: keeper.id, serious: false } }]),
      );
      expect((await importNotices(a.adminId)).filter((n) => n.data.personId === keeper.id)).toEqual([]);
    });
  });

  describe('new entries', () => {
    it('keep no email address of a new user, and keep the roles a user held before', async () => {
      const person = await bench.createStaff(a, 'roles', { role: 'reporter', orgUnitId: null });
      const [created] = await bench.owner.db
        .select({ changes: auditLog.changes })
        .from(auditLog)
        .where(and(eq(auditLog.entityId, person.id), eq(auditLog.action, 'user_created')));
      expect(created.changes).toBeNull();
      await http()
        .put(`/users/${person.id}/roles`)
        .set('Cookie', a.cookie)
        .send({ roles: [{ roleId: a.roles.quality_officer, orgUnitId: null }] })
        .expect(200);
      const [changed] = await bench.owner.db
        .select({ changes: auditLog.changes })
        .from(auditLog)
        .where(and(eq(auditLog.entityId, person.id), eq(auditLog.action, 'user_roles_changed')));
      expect(changed.changes).toEqual({
        before: [{ roleId: a.roles.reporter, orgUnitId: null }],
        roles: [{ roleId: a.roles.quality_officer, orgUnitId: null }],
      });
    });
  });

  describe('a field masked on the client’s order (the redaction register)', () => {
    const MARKER = '[card data removed, INC-2026-00042]';
    /** An entry written as the owner role (a free-text field a person filled in), sealed at commit as any other. */
    const entry = async (h: Hospital, changes: unknown) => {
      const { rows } = await bench.owner.db.execute<{ id: string }>(sql`
        insert into audit_log (tenant_id, action, entity_type, entity_id, changes)
        values (${h.id}, 'risk_control_updated', 'risk', ${h.adminId}, ${JSON.stringify(changes)}::jsonb) returning id::text as id`);
      const [seal] = await bench.owner.db.select().from(auditChain).where(eq(auditChain.entryId, rows[0].id));
      return { id: rows[0].id, seq: seal.seq };
    };
    const written = { description: { en: 'Paid with the card written here', fr: 'Payé avec la carte écrite ici' }, kind: 'Ward 3' };
    const redact = (h: Hospital, seq: number, fieldPath: string[]) =>
      redactAuditEntry(bench.owner.db, { tenantId: h.id, seq, fieldPath, marker: MARKER, orderedBy: 'Head of quality, by email', reason: `Card data written in a note (${run})`, operator: 'operator@example.test' }, keys());
    const keys = () => bench.app.get(RedactionKeys);
    const registerOf = (tenantId: string) =>
      bench.owner.db.select().from(auditRedactions).where(eq(auditRedactions.tenantId, tenantId)).orderBy(asc(auditRedactions.redactedAt));

    it('masks the field, records it, and the checks report it as redacted and read on past it, daily and in full', async () => {
      const h = await fresh('redacted');
      // A checkpoint before the entry: the daily check reads it.
      const first = (await check.verify(h.id, { full: true }))!;
      expect(first).toMatchObject({ result: 'passed', redactedSeqs: [] });
      const x = await entry(h, written);
      const y = await entry(h, { kind: 'Ward 4' });
      const [seal] = await bench.owner.db.select().from(auditChain).where(eq(auditChain.entryId, x.id));

      const done = await redact(h, x.seq, ['description', 'en']);
      expect(done).toMatchObject({ seq: x.seq, entryId: x.id, fieldPath: ['description', 'en'], originalBodyHash: seal.bodyHash });
      const [masked] = await bench.owner.db.select({ changes: auditLog.changes }).from(auditLog).where(eq(auditLog.id, x.id));
      expect(masked.changes).toEqual({ ...written, description: { ...written.description, en: MARKER } });
      // The seal, the links and the checkpoints are untouched.
      const [after] = await bench.owner.db.select().from(auditChain).where(eq(auditChain.entryId, x.id));
      expect(after).toEqual(seal);
      // The register: the hash of the value, never the value.
      const register = await registerOf(h.id);
      expect(register).toEqual([
        expect.objectContaining({
          id: done.id,
          seq: x.seq,
          entryId: x.id,
          fieldPath: ['description', 'en'],
          marker: MARKER,
          operator: 'operator@example.test',
          keyId: keys().signer!.keyId,
          signature: expect.any(String),
          originalBodyHash: seal.bodyHash,
          redactedBodyHash: done.redactedBodyHash,
          orderedBy: 'Head of quality, by email',
        }),
      ]);
      expect(JSON.stringify(register)).not.toContain(written.description.en);
      // Trustline's own log, without the value.
      const logged = await bench.owner.db
        .select()
        .from(platformAuditLog)
        .where(and(eq(platformAuditLog.targetTenantId, h.id), eq(platformAuditLog.action, 'audit_redaction')));
      expect(logged).toEqual([expect.objectContaining({ adminId: null, details: expect.objectContaining({ redactionId: done.id, seq: x.seq, fieldPath: ['description', 'en'] }) })]);
      expect(JSON.stringify(logged)).not.toContain(written.description.en);
      expect(logged[0].details).toMatchObject({ operator: 'operator@example.test', keyId: keys().signer!.keyId });
      expect(logged[0].details).not.toHaveProperty('originalValueHash');
      // The client's own trail says it, sealed as any entry (security review 39, M1).
      const [told] = await bench.owner.db
        .select({ id: auditLog.id, changes: auditLog.changes })
        .from(auditLog)
        .where(and(eq(auditLog.tenantId, h.id), eq(auditLog.action, 'audit_entry_redacted')));
      expect(told.changes).toEqual({ redactionId: done.id, seq: x.seq, fieldPath: 'description.en', orderedBy: 'Head of quality, by email', reason: `Card data written in a note (${run})` });
      expect(await bench.owner.db.select({ seq: auditChain.seq }).from(auditChain).where(eq(auditChain.entryId, told.id))).toHaveLength(1);

      // Daily, from the checkpoint: passed, past the entry, a new checkpoint signed.
      const daily = (await check.verify(h.id))!;
      expect(daily).toMatchObject({ result: 'passed', full: false, fromSeq: first.toSeq, toSeq: y.seq + 1, redactedSeqs: [x.seq], signed: true });
      // In full: the same.
      const full = (await check.verify(h.id, { full: true }))!;
      expect(full).toMatchObject({ result: 'passed', full: true, fromSeq: 1, toSeq: y.seq + 1, redactedSeqs: [x.seq] });
      // Those who may see the trail are told, once per redaction, not on every check.
      const notices = await bench.owner.db
        .select({ data: notifications.data })
        .from(notifications)
        .where(and(eq(notifications.userId, h.adminId), eq(notifications.kind, 'audit_entry_redacted')));
      expect(notices).toEqual([{ data: { redactionId: done.id, seq: x.seq, fieldPath: 'description.en', serious: false } }]);
      const runs = await bench.owner.db
        .select({ redacted: auditChainVerifications.redacted, result: auditChainVerifications.result })
        .from(auditChainVerifications)
        .where(eq(auditChainVerifications.tenantId, h.id))
        .orderBy(asc(auditChainVerifications.runAt));
      expect(runs).toEqual([
        { redacted: 0, result: 'passed' },
        { redacted: 1, result: 'passed' },
        { redacted: 1, result: 'passed' },
      ]);
      // The status says how many, on the last check.
      expect((await status(h.cookie).expect(200)).body.lastCheck).toMatchObject({ result: 'passed', redacted: 1 });

      // A second field of the same entry: chained to the first redaction.
      const again = await redact(h, x.seq, ['description', 'fr']);
      expect(again.originalBodyHash).toBe(done.redactedBodyHash);
      expect(await check.verify(h.id, { full: true })).toMatchObject({ result: 'passed', redactedSeqs: [x.seq] });
      // Masked twice: refused, nothing written.
      await expect(redact(h, x.seq, ['description', 'fr'])).rejects.toThrow(/masked already/);
      // A field that is not there: refused.
      await expect(redact(h, x.seq, ['description', 'ar'])).rejects.toThrow(/has no field/);
      expect(await registerOf(h.id)).toHaveLength(2);
    });

    it('still finds the entry changed again after its redaction', async () => {
      const h = await fresh('redacted-again');
      const x = await entry(h, written);
      await redact(h, x.seq, ['description', 'en']);
      await bench.owner.db
        .update(auditLog)
        .set({ changes: { ...written, description: { ...written.description, en: MARKER }, kind: 'Ward 9' } })
        .where(eq(auditLog.id, x.id));
      expect(await check.verify(h.id, { full: true })).toMatchObject({ result: 'failed', kind: 'content_changed', firstBadSeq: x.seq, firstBadEntryId: x.id });
    });

    it('still finds an entry after the redacted one changed', async () => {
      const h = await fresh('redacted-later');
      const x = await entry(h, written);
      const y = await entry(h, { kind: 'Ward 4' });
      await redact(h, x.seq, ['description', 'en']);
      await bench.owner.db.update(auditLog).set({ changes: { kind: 'Ward 5' } }).where(eq(auditLog.id, y.id));
      expect(await check.verify(h.id, { full: true })).toMatchObject({ result: 'failed', kind: 'content_changed', firstBadSeq: y.seq, firstBadEntryId: y.id });
    });

    it('still finds an entry before the redacted one changed', async () => {
      const h = await fresh('redacted-earlier');
      const [signIn] = await bench.owner.db.select().from(auditLog).where(and(eq(auditLog.tenantId, h.id), eq(auditLog.action, 'sign_in')));
      const [signInSeal] = await bench.owner.db.select().from(auditChain).where(eq(auditChain.entryId, signIn.id));
      const x = await entry(h, written);
      await redact(h, x.seq, ['description', 'en']);
      await bench.owner.db.update(auditLog).set({ action: 'sign_out' }).where(eq(auditLog.id, signIn.id));
      expect(await check.verify(h.id, { full: true })).toMatchObject({ kind: 'content_changed', firstBadSeq: signInSeal.seq });
    });

    it('refuses to mask an entry changed otherwise: tampering is never laundered', async () => {
      const h = await fresh('redact-tampered');
      const x = await entry(h, written);
      await bench.owner.db.update(auditLog).set({ changes: { ...written, kind: 'Ward 9' } }).where(eq(auditLog.id, x.id));
      await expect(redact(h, x.seq, ['description', 'en'])).rejects.toThrow(/not as sealed/);
      expect(await registerOf(h.id)).toEqual([]);
      const [still] = await bench.owner.db.select({ changes: auditLog.changes }).from(auditLog).where(eq(auditLog.id, x.id));
      expect(still.changes).toEqual({ ...written, kind: 'Ward 9' });
      expect(await check.verify(h.id, { full: true })).toMatchObject({ kind: 'content_changed', firstBadSeq: x.seq });
    });

    it('takes no register row the job did not sign: a change passed off as a redaction is a break (security review 39, M1)', async () => {
      // As the reviewer did: the owner changes an entry, then records it in the register with the right hashes.
      const forge = async (h: Hospital, sign: (row: Record<string, unknown>) => { keyId: string | null; signature: string | null }) => {
        const x = await entry(h, written);
        const [seal] = await bench.owner.db.select().from(auditChain).where(eq(auditChain.entryId, x.id));
        await bench.owner.db.update(auditLog).set({ action: 'sign_in', changes: {} }).where(eq(auditLog.id, x.id));
        const now = await bodyHashNow(bench.owner.db, h.id, x.seq);
        const row = {
          tenantId: h.id, seq: x.seq, entryId: x.id, fieldPath: ['description'], marker: MARKER,
          originalBodyHash: seal.bodyHash, redactedBodyHash: now.now, orderedBy: 'x', reason: 'x', operator: 'x',
          redactedAt: new Date(Math.floor(Date.now() / 1000) * 1000),
        };
        await bench.owner.db.insert(auditRedactions).values({ ...row, ...sign(row) });
        return x;
      };
      // Unsigned.
      const h1 = await fresh('forged-unsigned');
      const x1 = await forge(h1, () => ({ keyId: null, signature: null }));
      expect(await check.verify(h1.id, { full: true })).toMatchObject({ result: 'failed', kind: 'content_changed', firstBadSeq: x1.seq });
      // A signature that is not the key's.
      const h2 = await fresh('forged-signature');
      const x2 = await forge(h2, () => ({ keyId: keys().signer!.keyId, signature: Buffer.alloc(64, 7).toString('base64') }));
      expect(await check.verify(h2.id, { full: true })).toMatchObject({ result: 'failed', kind: 'content_changed', firstBadSeq: x2.seq });
      // A signed row whose words the owner changed afterwards, round the triggers.
      const h3 = await fresh('forged-words');
      const x3 = await entry(h3, written);
      await redact(h3, x3.seq, ['description', 'en']);
      expect(await check.verify(h3.id, { full: true })).toMatchObject({ result: 'passed', redactedSeqs: [x3.seq] });
      await bench.owner.db.transaction(async (tx) => {
        await tx.execute(sql`set local session_replication_role = replica`);
        await tx.update(auditRedactions).set({ orderedBy: 'someone else' }).where(eq(auditRedactions.tenantId, h3.id));
      });
      expect(await check.verify(h3.id, { full: true })).toMatchObject({ result: 'failed', kind: 'content_changed', firstBadSeq: x3.seq });
      // And the job does not build on a row it did not sign (security review 41, C2).
      await expect(redact(h1, x1.seq, ['description'])).rejects.toThrow(/register row Trustline did not sign/);
    });

    it('publishes the redaction keys at /audit/keys, apart from the checkpoints’ and the exports’ keys', async () => {
      const body = (await http().get('/audit/keys').expect(200)).body as {
        keys: { keyId: string }[];
        exportKeys: { keyId: string }[];
        redactionKeys: { keyId: string; algorithm: string; publicKey: string | null; retired: boolean }[];
      };
      const id = keys().signer!.keyId;
      expect(body.redactionKeys).toEqual([{ keyId: id, algorithm: 'Ed25519', publicKey: expect.stringMatching(/^[A-Za-z0-9+/]+=*$/), retired: false, retiredAt: null }]);
      // The same public key checks a row: what a verifier outside Trustline would use.
      const published = createPublicKey({ key: Buffer.from(body.redactionKeys[0].publicKey!, 'base64'), format: 'der', type: 'spki' });
      expect(new RedactionKeys({ AUDIT_REDACTION_PUBLIC_KEYS: published.export({ type: 'spki', format: 'pem' }).toString() }).verifiers.has(id)).toBe(true);
      // Never among the other lists, nor theirs among it.
      expect([...body.keys, ...body.exportKeys].map((k) => k.keyId)).not.toContain(id);
      expect(body.redactionKeys.map((k) => k.keyId)).not.toEqual(expect.arrayContaining(body.keys.map((k) => k.keyId)));
    });

    it('ties every signed redaction to its own entry in the trail, both ways, and sees one undone (security review 41, S1 and C1)', async () => {
      // A row signed with the redaction key, inserted round the job: no entry in the trail says it.
      const h1 = await fresh('redaction-untold');
      const x1 = await entry(h1, written);
      const [seal] = await bench.owner.db.select().from(auditChain).where(eq(auditChain.entryId, x1.id));
      await bench.owner.db.execute(sql`
        update audit_log set changes = jsonb_set(changes, '{description,en}', to_jsonb(${MARKER}::text), false) where id = ${x1.id}`);
      const now = await bodyHashNow(bench.owner.db, h1.id, x1.seq);
      const row = {
        tenantId: h1.id, seq: x1.seq, entryId: x1.id, fieldPath: ['description', 'en'], marker: MARKER,
        originalBodyHash: seal.bodyHash, redactedBodyHash: now.now, orderedBy: 'x', reason: 'x', operator: 'x',
        redactedAt: new Date(Math.floor(Date.now() / 1000) * 1000),
      };
      await bench.owner.db.insert(auditRedactions).values({ ...row, ...keys().sign(row)! });
      expect(await check.verify(h1.id, { full: true })).toMatchObject({ result: 'failed', kind: 'content_changed', firstBadSeq: x1.seq });

      // An entry of the trail naming a redaction that is not there.
      const h2 = await fresh('redaction-ghost');
      const { rows } = await bench.owner.db.execute<{ id: string }>(sql`
        insert into audit_log (tenant_id, action, entity_type, entity_id, changes)
        values (${h2.id}, 'audit_entry_redacted', 'tenant', ${h2.id}, ${JSON.stringify({ redactionId: h2.id, seq: 1, fieldPath: 'x', orderedBy: 'x', reason: 'x' })}::jsonb)
        returning id::text as id`);
      const [ghost] = await bench.owner.db.select().from(auditChain).where(eq(auditChain.entryId, rows[0].id));
      expect(await check.verify(h2.id, { full: true })).toMatchObject({ result: 'failed', kind: 'content_changed', firstBadSeq: ghost.seq });

      // The masked value put back: the body matches its seal again, and still a break.
      const h3 = await fresh('redaction-undone');
      const x3 = await entry(h3, written);
      await redact(h3, x3.seq, ['description', 'en']);
      expect(await check.verify(h3.id, { full: true })).toMatchObject({ result: 'passed', redactedSeqs: [x3.seq] });
      await bench.owner.db.update(auditLog).set({ changes: written }).where(eq(auditLog.id, x3.id));
      expect(await check.verify(h3.id, { full: true })).toMatchObject({ result: 'failed', kind: 'content_changed', firstBadSeq: x3.seq });
    });

    it('holds every signed row to the job’s rules, and never masks the trail’s record of a redaction (security review 43, S1 and C2)', async () => {
      // A row the redaction key signed, with a marker the job would refuse: forged.
      const h1 = await fresh('redaction-off-rules');
      const x1 = await entry(h1, written);
      const [seal] = await bench.owner.db.select().from(auditChain).where(eq(auditChain.entryId, x1.id));
      await bench.owner.db.execute(sql`
        update audit_log set changes = jsonb_set(changes, '{description,en}', to_jsonb('Something else entirely'::text), false) where id = ${x1.id}`);
      const now = await bodyHashNow(bench.owner.db, h1.id, x1.seq);
      const row = {
        tenantId: h1.id, seq: x1.seq, entryId: x1.id, fieldPath: ['description', 'en'], marker: 'Something else entirely',
        originalBodyHash: seal.bodyHash, redactedBodyHash: now.now, orderedBy: 'x', reason: 'x', operator: 'x',
        redactedAt: new Date(Math.floor(Date.now() / 1000) * 1000),
      };
      expect(keys().check({ ...row, ...keys().sign(row)! })).toBe('valid');
      await bench.owner.db.insert(auditRedactions).values({ ...row, ...keys().sign(row)! });
      expect(await check.verify(h1.id, { full: true })).toMatchObject({ result: 'failed', kind: 'content_changed', firstBadSeq: x1.seq });

      // The trail's own entry of a redaction is never masked.
      const h2 = await fresh('redaction-record');
      const x2 = await entry(h2, written);
      const done = await redact(h2, x2.seq, ['description', 'en']);
      const [told] = await bench.owner.db
        .select({ seq: auditChain.seq })
        .from(auditChain)
        .innerJoin(auditLog, eq(auditLog.id, auditChain.entryId))
        .where(and(eq(auditLog.tenantId, h2.id), eq(auditLog.action, 'audit_entry_redacted')));
      expect(told.seq).toBeGreaterThan(done.seq);
      await expect(redact(h2, told.seq, ['reason'])).rejects.toThrow(/records a redaction/);
      expect(await check.verify(h2.id, { full: true })).toMatchObject({ result: 'passed', redactedSeqs: [x2.seq] });
    });

    /** The trail's own entries of a redaction, with their numbers in the chain, in order. */
    const saidOf = (tenantId: string) =>
      bench.owner.db
        .select({ seq: auditChain.seq, changes: auditLog.changes })
        .from(auditChain)
        .innerJoin(auditLog, eq(auditLog.id, auditChain.entryId))
        .where(and(eq(auditLog.tenantId, tenantId), eq(auditLog.action, 'audit_entry_redacted')))
        .orderBy(asc(auditChain.seq));
    /** An entry of the trail, written as the owner role and sealed, that says a redaction (again, or falsely). */
    const say = async (h: Hospital, changes: unknown) => {
      const { rows } = await bench.owner.db.execute<{ id: string }>(sql`
        insert into audit_log (tenant_id, action, entity_type, entity_id, changes)
        values (${h.id}, 'audit_entry_redacted', 'tenant', ${h.id}, ${JSON.stringify(changes)}::jsonb) returning id::text as id`);
      const [seal] = await bench.owner.db.select().from(auditChain).where(eq(auditChain.entryId, rows[0].id));
      return seal.seq;
    };
    const lastCheckpoint = async (tenantId: string) => {
      const [cp] = await bench.owner.db.select().from(auditChainCheckpoints).where(eq(auditChainCheckpoints.tenantId, tenantId)).orderBy(sql`${auditChainCheckpoints.at} desc`).limit(1);
      return cp;
    };

    describe('a retired redaction key (security review 43, S4)', () => {
      // A second redaction key, as one replaced: the API knows its public
      // key; whoever holds the private one (the job before it was retired,
      // a thief after) signs with it.
      const old = generateKeyPairSync('ed25519');
      const oldId = keyIdOf(createPublicKey(old.privateKey));
      const holder = new RedactionKeys({ AUDIT_REDACTION_KEY: old.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() });
      const withOld = (h: Hospital, seq: number, fieldPath: string[]) =>
        redactAuditEntry(bench.owner.db, { tenantId: h.id, seq, fieldPath, marker: MARKER, orderedBy: 'Head of quality, by email', reason: `Card data written in a note (${run})`, operator: 'operator@example.test' }, holder);
      /** What the API is told at its start: the key is retired, with this cut-off. */
      const retire = (cutOff: Date) => {
        keys().retired.add(oldId);
        keys().cutOffs.set(oldId, cutOff);
      };

      beforeAll(() => {
        keys().verifiers.set(oldId, createPublicKey(old.privateKey));
      });
      afterEach(() => {
        keys().retired.delete(oldId);
        keys().cutOffs.delete(oldId);
      });
      afterAll(() => {
        keys().verifiers.delete(oldId);
      });

      it('still checks the rows a checkpoint covered by its cut-off, daily and in full', async () => {
        const h = await fresh('retired-before');
        const x = await entry(h, written);
        const done = await withOld(h, x.seq, ['description', 'en']);
        expect(done.keyId).toBe(oldId);
        // The nightly check signs a checkpoint over the redaction's entry in the trail.
        expect(await check.verify(h.id, { full: true })).toMatchObject({ result: 'passed', redactedSeqs: [x.seq], signed: true });
        retire((await lastCheckpoint(h.id)).at);
        await entry(h, { kind: 'Ward 4' });
        expect(await check.verify(h.id)).toMatchObject({ result: 'passed', full: false });
        expect(await check.verify(h.id, { full: true })).toMatchObject({ result: 'passed', full: true, redactedSeqs: [x.seq] });
      });

      it('finds a row it signed after the cut-off, on the daily check: the job’s own, by whoever holds the key', async () => {
        const h = await fresh('retired-after-daily');
        const x = await entry(h, written);
        await withOld(h, x.seq, ['description', 'en']);
        expect(await check.verify(h.id, { full: true })).toMatchObject({ result: 'passed', redactedSeqs: [x.seq] });
        retire((await lastCheckpoint(h.id)).at);
        // The key, retired for the API, still signs for whoever holds it.
        const y = await entry(h, written);
        await withOld(h, y.seq, ['description', 'fr']);
        expect(await check.verify(h.id)).toMatchObject({ result: 'failed', full: false, kind: 'content_changed', firstBadSeq: y.seq });
        // Without the cut-off (as it was before): such a row passes, which is what review 43 found.
        keys().cutOffs.delete(oldId);
        const other = await fresh('retired-no-cut-off');
        const z = await entry(other, written);
        await withOld(other, z.seq, ['description', 'en']);
        expect(await check.verify(other.id, { full: true })).toMatchObject({ result: 'passed', redactedSeqs: [z.seq] });
      });

      it('finds one in full too, whatever time the row itself claims, and one made of an entry older than the daily window', async () => {
        const h = await fresh('retired-after-full');
        const x = await entry(h, written);
        const y = await entry(h, written);
        await withOld(h, x.seq, ['description', 'en']);
        expect(await check.verify(h.id, { full: true })).toMatchObject({ result: 'passed', redactedSeqs: [x.seq] });
        const cutOff = (await lastCheckpoint(h.id)).at;
        retire(cutOff);
        // As a thief of the key and the owner's URL would: an old entry (under
        // the checkpoint already) rewritten, the row dated a day before the cut-off.
        const [seal] = await bench.owner.db.select().from(auditChain).where(eq(auditChain.entryId, y.id));
        await bench.owner.db.execute(sql`
          update audit_log set changes = jsonb_set(changes, '{description,en}', to_jsonb(${MARKER}::text), false) where id = ${y.id}`);
        const row = {
          tenantId: h.id, seq: y.seq, entryId: y.id, fieldPath: ['description', 'en'], marker: MARKER,
          originalBodyHash: seal.bodyHash, redactedBodyHash: (await bodyHashNow(bench.owner.db, h.id, y.seq)).now,
          orderedBy: 'x', reason: 'x', operator: 'x', redactedAt: new Date(Math.floor(cutOff.getTime() / 1000) * 1000 - 86_400_000),
        };
        expect(holder.check({ ...row, ...holder.sign(row)! })).toBe('valid');
        const [made] = await bench.owner.db.insert(auditRedactions).values({ ...row, ...holder.sign(row)! }).returning({ id: auditRedactions.id });
        await say(h, { redactionId: made.id, seq: y.seq, fieldPath: 'description.en', orderedBy: 'x', reason: 'x' });
        // Daily: the masked entry is older than the window; the entry that says it is read, and the row is past the cut-off.
        const daily = (await check.verify(h.id))!;
        expect(daily.fromSeq).toBeGreaterThan(y.seq);
        expect(daily).toMatchObject({ result: 'failed', full: false, kind: 'content_changed', firstBadSeq: y.seq });
        expect(await check.verify(h.id, { full: true })).toMatchObject({ result: 'failed', full: true, kind: 'content_changed', firstBadSeq: y.seq });
      });

      it('checks every row until the cut-off has come, and none that no checkpoint covered by then', async () => {
        const h = await fresh('retired-moments');
        const x = await entry(h, written);
        await withOld(h, x.seq, ['description', 'en']);
        // Retired from tomorrow: today's rows hold, before any checkpoint.
        retire(new Date(Date.now() + 86_400_000));
        expect(await check.verify(h.id)).toMatchObject({ result: 'passed', redactedSeqs: [x.seq] });
        // Retired from a moment before that checkpoint: the row was not anchored by then.
        retire(new Date((await lastCheckpoint(h.id)).at.getTime() - 1));
        expect(await check.verify(h.id, { full: true })).toMatchObject({ result: 'failed', kind: 'content_changed', firstBadSeq: x.seq });
      });
    });

    it('counts the trail’s entries of a redaction inside the daily window, for an entry older than it (security review 43, C1)', async () => {
      // Said twice since the last checkpoint.
      const h1 = await fresh('said-twice');
      const x1 = await entry(h1, written);
      await entry(h1, { kind: 'Ward 4' });
      const first1 = (await check.verify(h1.id, { full: true }))!;
      expect(first1.toSeq).toBeGreaterThan(x1.seq);
      const done1 = await redact(h1, x1.seq, ['description', 'en']);
      const [said1] = await saidOf(h1.id);
      const twice = await say(h1, said1.changes);
      const daily1 = (await check.verify(h1.id))!;
      // The window starts after the masked entry: its row is not read against its body today.
      expect(daily1.fromSeq).toBeGreaterThan(done1.seq);
      expect(daily1).toMatchObject({ result: 'failed', full: false, kind: 'content_changed', firstBadSeq: twice });

      // Said once before the last checkpoint, and once more since.
      const h2 = await fresh('said-again');
      const x2 = await entry(h2, written);
      await entry(h2, { kind: 'Ward 4' });
      await check.verify(h2.id, { full: true });
      await redact(h2, x2.seq, ['description', 'en']);
      await entry(h2, { kind: 'Ward 5' });
      // Said once, in the window, of an entry older than it: passed.
      expect(await check.verify(h2.id)).toMatchObject({ result: 'passed', full: false, redactedSeqs: [] });
      const [said2] = await saidOf(h2.id);
      const again = await say(h2, said2.changes);
      const daily2 = (await check.verify(h2.id))!;
      expect(daily2.fromSeq).toBeGreaterThan(said2.seq);
      expect(daily2).toMatchObject({ result: 'failed', full: false, kind: 'content_changed', firstBadSeq: again });
    });

    it('the chain file carries the register, and the published script reads past a masked entry as the full check does', async () => {
      const h = await fresh('redacted-file');
      const x = await entry(h, written);
      const y = await entry(h, { ...written, description: { en: 'Nothing to remove', fr: 'Rien à retirer' } });
      const done = await redact(h, x.seq, ['description', 'en']);
      await redact(h, x.seq, ['description', 'fr']);
      expect(await check.verify(h.id, { full: true })).toMatchObject({ result: 'passed', redactedSeqs: [x.seq] });
      const dir = mkdtempSync(join(tmpdir(), 'trustline-redacted-chain-'));
      const file = join(dir, 'chain.jsonl');
      const keysFile = join(dir, 'keys.json');
      const script = resolve(import.meta.dirname, '../scripts/verify-audit-chain.mjs');
      const published = (await http().get('/audit/keys').expect(200)).body as { keys: unknown[]; redactionKeys: { keyId: string; retired: boolean; retiredAt: string | null }[] };
      /** The script's exit code and what it printed, for a file and a set of published keys. */
      const verdict = (text: string, keysBody: unknown = published) => {
        writeFileSync(file, text);
        writeFileSync(keysFile, JSON.stringify(keysBody));
        try {
          return { code: 0, out: execFileSync(process.execPath, [script, file, keysFile], { encoding: 'utf8', stdio: 'pipe' }) };
        } catch (error) {
          return { code: (error as { status: number }).status, out: String((error as { stdout: unknown }).stdout) };
        }
      };
      const edit = (text: string, change: (line: Record<string, unknown>) => Record<string, unknown> | null | undefined) =>
        text.split('\n').filter(Boolean).map((l) => {
          const line = JSON.parse(l) as Record<string, unknown>;
          const changed = change(line);
          return changed === null ? null : JSON.stringify(changed ?? line);
        }).filter((l) => l !== null).join('\n');
      try {
        const text = (await http().get('/audit/exports/chain').set('Cookie', h.cookie).expect(200)).text;
        const lines = text.split('\n').filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>);
        // The register's rows of the masked entry, as signed; never the value.
        const rows = lines.filter((l) => l.type === 'redaction');
        expect(rows).toHaveLength(2);
        expect(rows[0]).toEqual({
          type: 'redaction', id: done.id, tenant: h.id, seq: x.seq, entryId: x.id, fieldPath: ['description', 'en'], marker: MARKER,
          originalBodyHash: done.originalBodyHash, redactedBodyHash: done.redactedBodyHash, orderedBy: 'Head of quality, by email',
          reason: `Card data written in a note (${run})`, operator: 'operator@example.test',
          redactedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}000Z$/), keyId: keys().signer!.keyId, signature: expect.any(String),
        });
        expect(text).not.toContain(written.description.en);
        // The entry's line: the body as it is now, the hash as sealed.
        const masked = lines.find((l) => l.type === 'entry' && l.seq === x.seq)!;
        expect(sha256(masked.body as string)).toBe(rows[1].redactedBodyHash);
        expect(masked.bodyHash).toBe(done.originalBodyHash);

        // Held, and said: as the full check passes it and reports it.
        const held = verdict(text);
        expect(held.out).toContain('Every check held.');
        expect(held.out).toContain(`1 entry has a field masked as the redaction register records: ${x.seq}.`);
        expect(held.code).toBe(0);

        // Without the register's rows: an entry changed, as before.
        const bare = verdict(edit(text, (l) => (l.type === 'redaction' ? null : undefined)));
        expect(bare.code).toBe(1);
        expect(bare.out).toContain(`FAILED: entry ${x.seq}: its body is not what was sealed`);
        // Without the redaction keys published, or with the checkpoints' keys passed off as them: no row holds.
        expect(verdict(text, { keys: published.keys }).code).toBe(1);
        expect(verdict(text, { keys: published.keys, redactionKeys: (published.keys as { keyId: string }[]).map((k) => ({ ...k, retired: false, retiredAt: null })) }).code).toBe(1);
        // A row's words changed: its signature no longer holds.
        const reworded = verdict(edit(text, (l) => (l.type === 'redaction' && l.id === done.id ? { ...l, orderedBy: 'Someone else' } : undefined)));
        expect(reworded.code).toBe(1);
        expect(reworded.out).toContain(`FAILED: entry ${x.seq}: its body is not what was sealed, nor as the redaction register says`);
        // A row of the first entry passed off as the second's.
        expect(verdict(edit(text, (l) => (l.type === 'redaction' ? { ...l, seq: y.seq } : undefined))).code).toBe(1);
        // The masked entry changed again, the marker kept.
        const again = verdict(edit(text, (l) => (l.type === 'entry' && l.seq === x.seq ? { ...l, body: (l.body as string).replace('Ward 3', 'Ward 9') } : undefined)));
        expect(again.code).toBe(1);
        expect(again.out).toContain(`FAILED: entry ${x.seq}: its body is not what was sealed, nor as the redaction register says`);
        // The trail's own entry of a redaction left out of the range: the row is not said.
        const [said] = await saidOf(h.id);
        const short = (await http().get(`/audit/exports/chain?toSeq=${said.seq - 1}`).set('Cookie', h.cookie).expect(200)).text;
        const unsaid = verdict(short);
        expect(unsaid.out).toContain(`FAILED: entry ${x.seq}: the trail's own entry of its redaction is not in the file`);
        expect(unsaid.code).toBe(1);

        // A retired key's cut-off, as published: at the checkpoint that covers the rows, they hold; before it, they do not.
        const cp = await lastCheckpoint(h.id);
        const retiredAt = (at: Date) => ({ ...published, redactionKeys: published.redactionKeys.map((k) => ({ ...k, retired: true, retiredAt: at.toISOString() })) });
        expect(verdict(text, retiredAt(cp.at)).code).toBe(0);
        const late = verdict(text, retiredAt(new Date(cp.at.getTime() - 1)));
        expect(late.code).toBe(1);
        expect(late.out).toContain(`FAILED: entry ${x.seq}: its redaction is signed with a key retired before a checkpoint covered it`);

        // The masked value put back: the body matches its seal again, and the file fails as the full check does.
        await bench.owner.db.update(auditLog).set({ changes: written }).where(eq(auditLog.id, x.id));
        expect(await check.verify(h.id, { full: true })).toMatchObject({ result: 'failed', kind: 'content_changed', firstBadSeq: x.seq });
        const undone = verdict((await http().get('/audit/exports/chain').set('Cookie', h.cookie).expect(200)).text);
        expect(undone.code).toBe(1);
        expect(undone.out).toContain(`FAILED: entry ${x.seq}: its body is not what was sealed, nor as the redaction register says`);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });

    it('refuses a path or marker it should not take', async () => {
      const h = await fresh('redact-input');
      const x = await entry(h, written);
      await expect(redact(h, x.seq, ['description', "en'; drop table audit_log; --"])).rejects.toThrow(/path of 1 to 10 keys/);
      await expect(redact(h, x.seq, [])).rejects.toThrow(/path of 1 to 10 keys/);
      await expect(redact(h, x.seq, ['description', '-1'])).rejects.toThrow(/path of 1 to 10 keys/);
      await expect(
        redactAuditEntry(bench.owner.db, { tenantId: h.id, seq: x.seq, fieldPath: ['description', 'en'], marker: 'card 4000000000000002', orderedBy: 'x', reason: 'y', operator: 'o' }, keys()),
      ).rejects.toThrow(/no other text/);
      // A card number however typed, in any of the words (security review 39, S2).
      const words = { tenantId: h.id, seq: x.seq, fieldPath: ['description', 'en'], marker: MARKER, orderedBy: 'x', reason: 'y', operator: 'o' };
      await expect(redactAuditEntry(bench.owner.db, { ...words, marker: '[card data removed, 4111 1111 1111 1111]' }, keys())).rejects.toThrow(/no other text/);
      await expect(redactAuditEntry(bench.owner.db, { ...words, marker: '[card data removed, INC-2026-123456]' }, keys())).rejects.toThrow(/no other text/);
      await expect(redactAuditEntry(bench.owner.db, { ...words, reason: 'The note held 4111-1111-1111-1111' }, keys())).rejects.toThrow(/reason looks like it holds a card number/);
      await expect(redactAuditEntry(bench.owner.db, { ...words, orderedBy: 'Card 4111 1111 1111 1111 owner' }, keys())).rejects.toThrow(/who ordered it looks like/);
      // Without the signing key, nothing is made.
      await expect(redactAuditEntry(bench.owner.db, words, { signer: null } as RedactionKeys)).rejects.toThrow(/AUDIT_REDACTION_KEY/);
      // Nor with a retired key.
      const retiredSigner = { signer: keys().signer, retired: new Set([keys().signer!.keyId]) } as unknown as RedactionKeys;
      await expect(redactAuditEntry(bench.owner.db, words, retiredSigner)).rejects.toThrow(/retired key/);
      // The entry's number, in digits only (C2).
      for (const bad of ['0x10', '1e1', '0', '-3', ' 4', '4.0', '']) expect(() => parseSeq(bad)).toThrow(/in digits/);
      expect(parseSeq('42')).toBe(42);
      await expect(redact(h, 999_999, ['description', 'en'])).rejects.toThrow(/no entry 999999/);
      expect(await registerOf(h.id)).toEqual([]);
    });

    it('is written by the owner’s job only: never by the application or the admin portal, and never changed', async () => {
      const h = await fresh('redact-roles');
      const x = await entry(h, written);
      const done = await redact(h, x.seq, ['description', 'en']);
      const app = createDatabase(requireEnv('APP_DATABASE_URL'));
      const platform = createDatabase(requireEnv('PLATFORM_DATABASE_URL'));
      const tenantDb = new TenantDb(app.db);
      const denied = { cause: { code: '42501' } };
      try {
        const row = {
          tenantId: h.id,
          seq: x.seq,
          entryId: x.id,
          fieldPath: ['kind'],
          originalBodyHash: GENESIS_HASH,
          redactedBodyHash: GENESIS_HASH,
          orderedBy: 'nobody',
          reason: 'none',
        };
        type Tx = Parameters<Parameters<TenantDb['withTenant']>[1]>[0];
        for (const attempt of [
          (tx: Tx) => tx.insert(auditRedactions).values(row),
          (tx: Tx) => tx.update(auditRedactions).set({ reason: 'changed' }),
          (tx: Tx) => tx.delete(auditRedactions),
          (tx: Tx) => tx.execute(sql`truncate audit_redactions`),
        ]) {
          await expect(tenantDb.withTenant(h.id, attempt)).rejects.toMatchObject(denied);
        }
        // The application reads its own client's register, for the check; not another's.
        expect(await tenantDb.withTenant(h.id, (tx) => tx.select({ id: auditRedactions.id }).from(auditRedactions))).toEqual([{ id: done.id }]);
        expect(await tenantDb.withTenant(a.id, (tx) => tx.select({ id: auditRedactions.id }).from(auditRedactions).where(eq(auditRedactions.tenantId, h.id)))).toEqual([]);
        await expect(platform.db.select().from(auditRedactions)).rejects.toMatchObject(denied);
        await expect(platform.db.insert(auditRedactions).values(row)).rejects.toMatchObject(denied);
        // The owner is refused too: a guard against accidents (replica mode
        // gets round it); the signature is what holds (security review 39, C1).
        const refused = { cause: { code: '23514' } };
        await expect(bench.owner.db.update(auditRedactions).set({ reason: 'changed' }).where(eq(auditRedactions.id, done.id))).rejects.toMatchObject(refused);
        await expect(bench.owner.db.delete(auditRedactions).where(eq(auditRedactions.id, done.id))).rejects.toMatchObject(refused);
        await expect(bench.owner.db.execute(sql`truncate audit_redactions`)).rejects.toMatchObject(refused);
        expect(await registerOf(h.id)).toHaveLength(1);
      } finally {
        await app.pool.end();
        await platform.pool.end();
      }
    });
  });
});
