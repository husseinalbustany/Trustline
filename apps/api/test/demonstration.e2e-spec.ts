import '../src/env.js';
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { pgErrorCode } from '../src/database/errors.js';
import { tenants } from '../src/database/schema.js';
import { TenantDb } from '../src/database/tenant-db.service.js';
import { ArchiveBuilder } from '../src/exports/archive.js';
import { DEMONSTRATION_NOTICE } from '../src/i18n/demonstration.js';
import { dayOf, shiftDay } from '../src/i18n/time-zones.js';
import { ProvisioningService } from '../src/identity/provisioning.service.js';
import { PdfRenderer } from '../src/policies/pdf/renderer.js';
import { testBench, type Hospital, type TestBench } from './support/hospital.js';

/**
 * Demonstration clients (docs/specs/demonstration-clients.md): a client
 * whose records are invented is marked so by Trustline's staff alone,
 * audited in Trustline's log and the client's own, and every one of its
 * signed-in sessions, PDFs and full exports says so. No client starts as
 * one, and none can take the mark off itself.
 */
describe('demonstration clients', () => {
  const run = randomBytes(4).toString('hex');
  let bench: TestBench;
  const http = () => bench.http();
  let a: Hospital;
  let b: Hospital;
  let dir: string;

  const portal = (path: string) => http().put(path).set('Cookie', bench.platform);
  const me = async (h: Hospital) => (await http().get('/auth/me').set('Cookie', h.cookie).expect(200)).body as { tenant: { demonstration: boolean } };
  const platformLog = async (tenantId: string) =>
    (
      await bench.owner.db.execute<{ admin_id: string | null; details: Record<string, unknown> }>(
        sql`select admin_id, details from platform_audit_log where action = 'client_demonstration_set' and target_tenant_id = ${tenantId} order by created_at`,
      )
    ).rows;
  const clientLog = async (tenantId: string) =>
    (
      await bench.owner.db.execute<{ actor_id: string | null; changes: Record<string, unknown> }>(
        sql`select actor_id, changes from audit_log where tenant_id = ${tenantId} and action = 'client_settings_changed_by_platform' order by occurred_at, id`,
      )
    ).rows;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'demonstration-'));
    bench = await testBench('demo', run);
    a = await bench.createHospital('a', { locales: ['en', 'ar'], defaultLocale: 'en' });
    b = await bench.createHospital('b');
  }, 60_000);

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
    await bench?.close();
  });

  it('is off for every client until Trustline says otherwise', async () => {
    expect((await me(a)).tenant.demonstration).toBe(false);
    const detail = (await http().get(`/platform/tenants/${a.id}`).set('Cookie', bench.platform).expect(200)).body;
    expect(detail.demonstration).toBe(false);
    const listed = (await http().get('/platform/tenants').set('Cookie', bench.platform).expect(200)).body as { id: string; demonstration: boolean }[];
    expect(listed.find((t) => t.id === b.id)?.demonstration).toBe(false);
  });

  it('is refused without a session of Trustline staff, a hospital administrator’s included', async () => {
    await http().put(`/platform/tenants/${a.id}/demonstration`).send({ demonstration: true }).expect(401);
    await http().put(`/platform/tenants/${a.id}/demonstration`).set('Cookie', a.cookie).send({ demonstration: true }).expect(401);
    const [row] = await bench.owner.db.select({ demonstration: tenants.demonstration }).from(tenants).where(eq(tenants.id, a.id));
    expect(row.demonstration).toBe(false);
  });

  it('refuses invalid input, and an unknown client with 404', async () => {
    for (const body of [{}, { demonstration: 'yes' }, { demonstration: null }, { demonstration: true, extra: 1 }]) {
      await portal(`/platform/tenants/${a.id}/demonstration`).send(body).expect(400);
    }
    await portal('/platform/tenants/not-an-id/demonstration').send({ demonstration: true }).expect(404);
    await portal(`/platform/tenants/${randomUUID()}/demonstration`).send({ demonstration: true }).expect(404);
    // Not through the form of the client's settings either.
    await http().patch(`/platform/tenants/${a.id}`).set('Cookie', bench.platform).send({ demonstration: true }).expect(400);
    expect(await platformLog(a.id)).toEqual([]);
  });

  it('is set by Trustline staff, audited in both logs, and read by that client alone', async () => {
    const res = await portal(`/platform/tenants/${a.id}/demonstration`).send({ demonstration: true }).expect(200);
    expect(res.body).toMatchObject({ id: a.id, demonstration: true });
    expect(res.body).not.toHaveProperty('accessResetAt');

    const [entry] = await platformLog(a.id);
    expect(entry.admin_id).toEqual(expect.any(String));
    expect(entry.details).toEqual({ from: false, to: true });
    expect(await clientLog(a.id)).toEqual([
      { actor_id: null, changes: { changes: { demonstration: { from: false, to: true } }, platformAdminId: entry.admin_id, platformAdminName: 'Staff' } },
    ]);
    // The portal's page of the client shows it, and its activity.
    const detail = (await http().get(`/platform/tenants/${a.id}`).set('Cookie', bench.platform).expect(200)).body;
    expect(detail.demonstration).toBe(true);
    expect(detail.activity[0]).toMatchObject({ action: 'client_demonstration_set', adminName: 'Staff' });

    // The client's people see it on their session; another client does not.
    expect((await me(a)).tenant.demonstration).toBe(true);
    expect((await me(b)).tenant.demonstration).toBe(false);
    expect(await clientLog(b.id)).toEqual([]);

    // The client's own trail words it.
    const trail = (await http().get('/audit/entries?actions=client_settings_changed_by_platform').set('Cookie', a.cookie).expect(200)).body as {
      items: { detailLines: string[] }[];
    };
    expect(trail.items[0].detailLines.join(' ')).toContain('Demonstration data: No → Yes');

    // Sent again: nothing changes, nothing more is written.
    await portal(`/platform/tenants/${a.id}/demonstration`).send({ demonstration: true }).expect(200);
    expect(await platformLog(a.id)).toHaveLength(1);
    expect(await clientLog(a.id)).toHaveLength(1);
  });

  it('cannot be taken off by the client itself: its role may not write the column', async () => {
    const refused = await bench.app
      .get(TenantDb)
      .withTenant(a.id, (tx) => tx.update(tenants).set({ demonstration: false }).where(eq(tenants.id, a.id)))
      .then(() => null, (error: unknown) => error);
    // Permission denied, not some other failure.
    expect(pgErrorCode(refused)).toBe('42501');
    const [row] = await bench.owner.db.select({ demonstration: tenants.demonstration }).from(tenants).where(eq(tenants.id, a.id));
    expect(row.demonstration).toBe(true);
  });

  it('is set by a seed through markDemonstration, audited in the client’s log', async () => {
    const provisioning = bench.app.get(ProvisioningService);
    const by = { platformAdminId: null, platformAdminName: 'Seed (test)' };
    const change = await bench.owner.db.transaction((tx) => provisioning.markDemonstration(tx, b.id, by));
    expect(change).toEqual({ from: false, to: true });
    expect(await bench.owner.db.transaction((tx) => provisioning.markDemonstration(tx, b.id, by))).toBeNull();
    expect((await me(b)).tenant.demonstration).toBe(true);
    expect(await clientLog(b.id)).toEqual([
      { actor_id: null, changes: { changes: { demonstration: { from: false, to: true } }, platformAdminId: null, platformAdminName: 'Seed (test)' } },
    ]);
    // And taken off again by Trustline staff.
    const res = await portal(`/platform/tenants/${b.id}/demonstration`).send({ demonstration: false }).expect(200);
    expect(res.body.demonstration).toBe(false);
    expect((await platformLog(b.id)).map((e) => e.details)).toEqual([{ from: true, to: false }]);
    expect((await me(b)).tenant.demonstration).toBe(false);
    // No such client: refused.
    await expect(bench.owner.db.transaction((tx) => provisioning.markDemonstration(tx, randomUUID(), by))).rejects.toThrow();
  });

  it('says so at the top of the README of a full export', async () => {
    const work = join(dir, 'export');
    const built = await bench.app.get(ArchiveBuilder).build(
      { id: randomUUID(), tenantId: a.id, locale: 'ar', reason: 'test', includePdfs: false, requestedBy: a.adminId, approvedBy: null, trustline: null },
      work,
      async () => {},
    );
    const out = join(dir, 'export-out');
    execFileSync('unzip', ['-q', built.zipPath, '-d', out]);
    const english = await readFile(join(out, 'README.en.txt'), 'utf8');
    const arabic = await readFile(join(out, 'README.ar.txt'), 'utf8');
    expect(english.split('\r\n')[2]).toMatch(/^DEMONSTRATION DATA\. .+ is a demonstration organization/);
    expect(english).toContain('is real compliance evidence');
    expect(arabic.split('\r\n')[2]).toMatch(/^بيانات للعرض التوضيحي\./);
    const organization = JSON.parse((await readFile(join(out, 'organization/organization.jsonl'), 'utf8')).trim());
    expect(organization.demonstration).toBe(true);
    const manifest = JSON.parse(await readFile(join(out, 'manifest.json'), 'utf8'));
    expect(manifest.organization.demonstration).toBe(true);
  }, 120_000);

  it('says so on the PDFs it prints, and not on another client’s', async (ctx) => {
    const renderer = bench.app.get(PdfRenderer);
    if (!renderer.remote && !renderer.browser) {
      ctx.skip();
      return;
    }
    const text = async (body: Buffer, name: string) => {
      const file = join(dir, `${name}.pdf`);
      await writeFile(file, body);
      return execFileSync('pdftotext', ['-raw', file, '-'], { encoding: 'utf8' }).replace(/\s+/g, ' ');
    };
    const today = dayOf(new Date(), 'UTC');
    const create = async (h: Hospital) =>
      (
        await http()
          .post('/actions')
          .set('Cookie', h.cookie)
          .send({ title: { en: `Check the corridor lights ${run}` }, ownerId: h.adminId, orgUnitId: null, dueOn: shiftDay(today, 10), strength: 'stronger' })
          .expect(201)
      ).body as { id: string };
    const pdfOf = async (h: Hospital, id: string) =>
      (
        await http()
          .get(`/actions/${id}/pdf`)
          .set('Cookie', h.cookie)
          .buffer(true)
          .parse((r, done) => {
            const chunks: Buffer[] = [];
            r.on('data', (c: Buffer) => chunks.push(c));
            r.on('end', () => done(null, Buffer.concat(chunks)));
          })
          .expect(200)
      ).body as Buffer;
    const marked = await text(await pdfOf(a, (await create(a)).id), 'marked');
    expect(marked).toContain(DEMONSTRATION_NOTICE.en.replace(/\s+/g, ' ').slice(0, 40));
    expect(marked).toContain(`Check the corridor lights ${run}`);
    // Another client: no notice.
    const plain = await text(await pdfOf(b, (await create(b)).id), 'plain');
    expect(plain).toContain(`Check the corridor lights ${run}`);
    expect(plain).not.toContain('Demonstration data');
  }, 120_000);
});
