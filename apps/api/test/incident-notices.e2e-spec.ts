import '../src/env.js';
import { randomBytes, randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { createDatabase } from '../src/database/client.js';
import { auditLog, incidentNotices, notifications } from '../src/database/schema.js';
import { TenantDb } from '../src/database/tenant-db.service.js';
import { requireEnv } from '../src/env.js';
import { NoticeCheck } from '../src/incidents/notice-check.service.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

type Notice = { id: string; recipientType: string; name: string; dueHours: number | null; dueAt: string; status: string; suggested: boolean; overdue: boolean; revision: number; theirReference: string | null };
type Log = { incident: { id: string; reference: string }; suspectedAt: string; mayKeep: boolean; items: Notice[] };

/** External notifications of an incident (docs/specs/incident-notifications.md, PCI DSS 12.10.1). */
describe('incidents: external notifications', () => {
  const run = randomBytes(4).toString('hex');
  let bench: TestBench;
  const http = () => bench.http();
  let secure: Hospital; // infosec
  let hospital: Hospital; // healthcare
  let s1: string;
  let s2: string;
  let iso: Staff; // quality_officer: triage everywhere, settings
  let handler: Staff; // triage over S1
  let s1Viewer: Staff; // view over S1
  let s2Triager: Staff; // triage over S2 only
  let reporter: Staff;
  let hq: Staff;
  const HOUR = 3_600_000;
  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
    put: (url: string) => http().put(url).set('Cookie', who.cookie),
    patch: (url: string) => http().patch(url).set('Cookie', who.cookie),
  });
  const report = async (h: Hospital, who: Staff, unit: string) =>
    (
      await as(who)
        .post('/incidents')
        .send({ type: 'incident', categoryId: Object.values(h.categories)[0], orgUnitId: unit, occurredAt: new Date(Date.now() - HOUR).toISOString(), description: `Card data seen in a log ${run}.`, harmLevel: 'none', anonymous: false })
        .expect(201)
    ).body as { id: string; reference: string; revision: number };
  const triage = async (who: Staff, id: string, unit: string, harmLevel: string, isSentinel = false, assignedTo?: string) => {
    const revision = (await as(who).get(`/incidents/${id}`).expect(200)).body.revision as number;
    return as(who).post(`/incidents/${id}/triage`).send({ harmLevel, isSentinel, ownerUnitId: unit, revision, ...(assignedTo && { assignedTo }) }).expect(200);
  };
  const log = async (who: Staff, id: string) => (await as(who).get(`/incidents/${id}/notices`).expect(200)).body as Log;
  const audits = (action: string, id: string) =>
    bench.owner.db.select({ changes: auditLog.changes }).from(auditLog).where(and(eq(auditLog.tenantId, secure.id), eq(auditLog.action, action), eq(auditLog.entityId, id)));

  beforeAll(async () => {
    bench = await testBench('notices', run);
    secure = await bench.createHospital('secure', { industryProfile: 'infosec', accreditationStandard: 'PCI_DSS_4' });
    hospital = await bench.createHospital('hospital');
    s1 = await bench.createUnit(secure, 'department', 'S1', null);
    s2 = await bench.createUnit(secure, 'department', 'S2', null);
    await bench.createRole(secure, `handler_${run}`, ['incidents.view', 'incidents.triage']);
    await bench.createRole(secure, `viewer_${run}`, ['incidents.view']);
    iso = await bench.createStaff(secure, 'iso', { role: 'quality_officer', orgUnitId: null });
    handler = await bench.createStaff(secure, 'handler', { role: `handler_${run}`, orgUnitId: s1 });
    s1Viewer = await bench.createStaff(secure, 'viewer', { role: `viewer_${run}`, orgUnitId: s1 });
    s2Triager = await bench.createStaff(secure, 's2', { role: `handler_${run}`, orgUnitId: s2 });
    reporter = await bench.createStaff(secure, 'reporter', { role: 'reporter', orgUnitId: s1 });
    hq = await bench.createStaff(hospital, 'hq', { role: 'quality_officer', orgUnitId: null });
  }, 180_000);

  afterAll(() => bench?.close());

  it('suggests the defaults once an infosec incident becomes Critical or Major, due from the time of suspicion; never for healthcare', async () => {
    const inc = await report(secure, reporter, s1);
    // Not grave: nothing suggested.
    await triage(iso, inc.id, s1, 'severe');
    expect((await log(iso, inc.id)).items).toEqual([]);
    await triage(iso, inc.id, s1, 'death', false, handler.id);
    const l = await log(handler, inc.id);
    expect(l.mayKeep).toBe(true);
    expect(l.items.map((n) => [n.recipientType, n.name, n.dueHours, n.suggested])).toEqual(
      expect.arrayContaining([
        ['acquirer', 'Acquirer', 24, true],
        ['card_brand', 'Visa', 72, true],
        ['card_brand', 'Mastercard', 24, true],
        ['card_brand', 'American Express', 72, true],
        ['data_protection_authority', 'Data protection authority', 72, true],
      ]),
    );
    const visa = l.items.find((n) => n.name === 'Visa')!;
    expect(new Date(visa.dueAt).getTime()).toBe(new Date(l.suspectedAt).getTime() + 72 * HOUR);
    expect((await audits('incident_notices_suggested', inc.id))[0].changes).toMatchObject({ suspectedAt: l.suspectedAt });
    // Triaged again, still grave: not suggested twice.
    await triage(iso, inc.id, s1, 'death', true, handler.id);
    expect((await log(iso, inc.id)).items).toHaveLength(5);
    // A Major incident too.
    const major = await report(secure, reporter, s1);
    await triage(iso, major.id, s1, 'moderate', true);
    expect((await log(iso, major.id)).items).toHaveLength(5);
    // A healthcare client: nothing suggested, though the log may be used.
    const h1 = await bench.createUnit(hospital, 'department', 'H1', null);
    const nurse = await bench.createStaff(hospital, 'nurse', { role: 'reporter', orgUnitId: h1 });
    const clinical = await report(hospital, nurse, h1);
    await triage(hq, clinical.id, h1, 'death', true);
    expect((await log(hq, clinical.id)).items).toEqual([]);
    await as(hq).post(`/incidents/${clinical.id}/notices`).send({ recipientType: 'regulator', name: 'Health ministry', dueHours: 24 }).expect(201);
  });

  it('refuses without a session or permission, outside the incident’s reach, another client’s, and bad input', async () => {
    const inc = await report(secure, reporter, s1);
    const url = `/incidents/${inc.id}/notices`;
    await http().get(url).expect(401);
    await http().post(url).send({ recipientType: 'acquirer', name: 'x', dueHours: 1 }).expect(401);
    // Its reporter, who does not see it in full: 404, as the incident's other internal parts (security review 36, L4).
    await as(reporter).get(url).expect(404);
    // Reads, does not keep.
    expect((await log(s1Viewer, inc.id)).mayKeep).toBe(false);
    expect((await as(s1Viewer).post(url).send({ recipientType: 'acquirer', name: 'x', dueHours: 1 }).expect(403)).body.permission).toBe('incidents.triage');
    // Triage elsewhere: does not see it in full, so 404.
    await as(s2Triager).get(url).expect(404);
    await as(s2Triager).post(url).send({ recipientType: 'acquirer', name: 'x', dueHours: 1 }).expect(404);
    // Another client's.
    await as(hq).get(url).expect(404);
    await as(hq).put(`${url}/clock`).send({ suspectedAt: new Date().toISOString() }).expect(404);
    await as(iso).get(`/incidents/${randomUUID()}/notices`).expect(404);
    // Bad input.
    await as(handler).post(url).send({ recipientType: 'brand', name: 'x', dueHours: 1 }).expect(400);
    await as(handler).post(url).send({ recipientType: 'acquirer', name: 'x', dueHours: 1, extra: 1 }).expect(400);
    expect((await as(handler).post(url).send({ recipientType: 'acquirer', name: 'x' }).expect(400)).body.code).toBe('due_required');
    expect((await as(handler).post(url).send({ recipientType: 'acquirer', name: 'x', dueHours: 1, dueAt: new Date().toISOString() }).expect(400)).body.code).toBe('due_required');
    expect((await as(handler).put(`${url}/clock`).send({ suspectedAt: new Date(Date.now() + HOUR).toISOString() }).expect(400)).body.code).toBe('suspected_in_future');
    // No card number in a note or a name (industry profiles, decision 10).
    expect((await as(handler).post(url).send({ recipientType: 'acquirer', name: 'Acquirer', dueHours: 1, note: 'Card 4111 1111 1111 1111 seen' }).expect(400)).body.code).toBe('card_number_detected');
    expect(await bench.owner.db.select().from(incidentNotices).where(eq(incidentNotices.incidentId, inc.id))).toEqual([]);
  });

  it('keeps the log: added, the clock moved, sent and not required; each audited, the note never', async () => {
    const inc = await report(secure, reporter, s1);
    const url = `/incidents/${inc.id}/notices`;
    let l = (await as(handler).post(url).send({ recipientType: 'customer_bank', name: `Bank ${run}`, dueHours: 48, note: `Contract clause 9 ${run}` }).expect(201)).body as Log;
    l = (await as(handler).post(url).send({ recipientType: 'regulator', name: 'Central bank', dueAt: new Date(Date.now() + 5 * HOUR).toISOString() }).expect(201)).body;
    const bank = l.items.find((n) => n.recipientType === 'customer_bank')!;
    const regulator = l.items.find((n) => n.recipientType === 'regulator')!;
    // The clock moved: the bank (hours from it) moves, the regulator (a set time) does not.
    const suspected = new Date(Date.now() - 10 * HOUR);
    l = (await as(handler).put(`${url}/clock`).send({ suspectedAt: suspected.toISOString() }).expect(200)).body;
    expect(new Date(l.items.find((n) => n.id === bank.id)!.dueAt).getTime()).toBe(suspected.getTime() + 48 * HOUR);
    expect(l.items.find((n) => n.id === regulator.id)!.dueAt).toBe(regulator.dueAt);
    expect((await audits('incident_notice_clock_set', inc.id))[0].changes).toMatchObject({ to: suspected.toISOString(), moved: 1 });
    // Sent: when, how, their reference.
    const b = l.items.find((n) => n.id === bank.id)!;
    expect((await as(handler).patch(`${url}/${bank.id}`).send({ revision: b.revision + 5, sent: { at: new Date().toISOString(), method: 'email' } }).expect(409)).body.code).toBe('stale_notice');
    expect((await as(handler).patch(`${url}/${bank.id}`).send({ revision: b.revision, sent: { at: new Date(Date.now() + HOUR).toISOString(), method: 'email' } }).expect(400)).body.code).toBe('sent_in_future');
    const sentAt = new Date(Date.now() - HOUR).toISOString();
    l = (await as(handler).patch(`${url}/${bank.id}`).send({ revision: b.revision, sent: { at: sentAt, method: 'portal', theirReference: `CASE-${run}` } }).expect(200)).body;
    expect(l.items.find((n) => n.id === bank.id)).toMatchObject({ status: 'sent', theirReference: `CASE-${run}`, overdue: false });
    expect((await as(handler).patch(`${url}/${bank.id}`).send({ revision: b.revision + 1, name: 'x' }).expect(409)).body.code).toBe('notice_closed');
    // Not required, with a reason.
    l = (await as(handler).patch(`${url}/${regulator.id}`).send({ revision: regulator.revision, notRequired: { reason: 'No personal data involved.' } }).expect(200)).body;
    expect(l.items.find((n) => n.id === regulator.id)!.status).toBe('not_required');
    const updates = (await audits('incident_notice_updated', inc.id)).map((a) => a.changes as Record<string, unknown>);
    expect(updates).toEqual(expect.arrayContaining([expect.objectContaining({ noticeId: bank.id, status: 'sent', method: 'portal', sentAt })]));
    const all = JSON.stringify(await bench.owner.db.select({ changes: auditLog.changes }).from(auditLog).where(eq(auditLog.entityId, inc.id)));
    expect(all).not.toContain(`Contract clause 9 ${run}`);
    expect(all).not.toContain('No personal data involved.');
    // Not deleted by the application, and not seen under another client.
    const app = createDatabase(requireEnv('APP_DATABASE_URL'));
    try {
      const tenantDb = new TenantDb(app.db);
      await expect(tenantDb.withTenant(secure.id, (tx) => tx.delete(incidentNotices).where(eq(incidentNotices.incidentId, inc.id)))).rejects.toMatchObject({ cause: { code: '42501' } });
      expect(await tenantDb.withTenant(hospital.id, (tx) => tx.select().from(incidentNotices).where(eq(incidentNotices.incidentId, inc.id)))).toEqual([]);
    } finally {
      await app.pool.end();
    }
  });

  it('security review 36, L4: its assignee reads the log without incidents.view, as the PDF and the reminder have it', async () => {
    // Assigned to someone who holds no incident permission at all.
    const assignee = await bench.createStaff(secure, 'assignee', { role: 'reporter', orgUnitId: s2 });
    const inc = await report(secure, reporter, s1);
    await triage(iso, inc.id, s1, 'death', false, assignee.id);
    const l = await log(assignee, inc.id);
    expect(l.items.length).toBeGreaterThan(0);
    expect(l.mayKeep).toBe(false);
    // Reading is not keeping.
    expect((await as(assignee).post(`/incidents/${inc.id}/notices`).send({ recipientType: 'acquirer', name: 'x', dueHours: 1 }).expect(403)).body.permission).toBe('incidents.triage');
    // Not assigned any more: 404.
    await triage(iso, inc.id, s1, 'death', false, handler.id);
    await as(assignee).get(`/incidents/${inc.id}/notices`).expect(404);
  });

  it('security review 36, L3: a sent or not-required notification is final in the database too', async () => {
    const inc = await report(secure, reporter, s1);
    const url = `/incidents/${inc.id}/notices`;
    let l = (await as(handler).post(url).send({ recipientType: 'acquirer', name: 'Acquirer', dueHours: 24 }).expect(201)).body as Log;
    l = (await as(handler).post(url).send({ recipientType: 'regulator', name: 'Regulator', dueHours: 72 }).expect(201)).body;
    const [acq, reg] = [l.items.find((n) => n.name === 'Acquirer')!, l.items.find((n) => n.name === 'Regulator')!];
    await as(handler).patch(`${url}/${acq.id}`).send({ revision: acq.revision, sent: { at: new Date().toISOString(), method: 'phone' } }).expect(200);
    await as(handler).patch(`${url}/${reg.id}`).send({ revision: reg.revision, notRequired: { reason: 'Not in scope.' } }).expect(200);
    const app = createDatabase(requireEnv('APP_DATABASE_URL'));
    try {
      const tenantDb = new TenantDb(app.db);
      for (const id of [acq.id, reg.id]) {
        await expect(tenantDb.withTenant(secure.id, (tx) => tx.update(incidentNotices).set({ status: 'pending', sentAt: null, method: null, notRequiredReason: null }).where(eq(incidentNotices.id, id)))).rejects.toMatchObject({ cause: { code: '23514' } });
        await expect(tenantDb.withTenant(secure.id, (tx) => tx.update(incidentNotices).set({ note: 'changed' }).where(eq(incidentNotices.id, id)))).rejects.toMatchObject({ cause: { code: '23514' } });
      }
      // A pending one still changes, as the clock and the reminders need.
      const [pending] = (await as(handler).post(url).send({ recipientType: 'other', name: 'Police', dueHours: 48 }).expect(201)).body.items.filter((n: Notice) => n.name === 'Police');
      await tenantDb.withTenant(secure.id, (tx) => tx.update(incidentNotices).set({ remindedDueAt: new Date() }).where(eq(incidentNotices.id, pending.id)));
    } finally {
      await app.pool.end();
    }
    // The clock moves the pending one only.
    await as(handler).put(`${url}/clock`).send({ suspectedAt: new Date(Date.now() - 2 * HOUR).toISOString() }).expect(200);
    const after = await log(handler, inc.id);
    expect(after.items.find((n) => n.id === acq.id)!.status).toBe('sent');
    expect(after.items.find((n) => n.id === reg.id)!.status).toBe('not_required');
  });

  it('keeps each client’s defaults in its settings, used for the next suggestion', async () => {
    expect((await as(secure).get('/settings/incident-notices').expect(200)).body).toMatchObject({ starting: true, defaults: expect.arrayContaining([{ recipientType: 'card_brand', name: 'Visa', hours: 72 }]) });
    // Triage over one unit only: not the organization's defaults.
    expect((await as(handler).get('/settings/incident-notices').expect(403)).body).toEqual({ code: 'missing_permission', permission: 'settings.manage' });
    await as(handler).put('/settings/incident-notices').send({ defaults: [] }).expect(403);
    await http().get('/settings/incident-notices').expect(401);
    // The security officer (triage for the whole organization) keeps them too, audited.
    await as(iso).put('/settings/incident-notices').send({ defaults: [{ recipientType: 'card_brand', name: 'Visa', hours: 72 }] }).expect(200);
    const [set] = await bench.owner.db.select({ actorId: auditLog.actorId, changes: auditLog.changes }).from(auditLog).where(and(eq(auditLog.tenantId, secure.id), eq(auditLog.action, 'incident_notice_defaults_set')));
    expect(set).toMatchObject({ actorId: iso.id, changes: { defaults: ['card_brand: 72 h'] } });
    await as(secure).put('/settings/incident-notices').send({ defaults: [{ recipientType: 'acquirer', name: 'x', hours: -1 }] }).expect(400);
    await as(secure).put('/settings/incident-notices').send({ defaults: [{ recipientType: 'acquirer', name: `Acquirer ${run}`, hours: 4 }] }).expect(200);
    expect((await as(hospital).get('/settings/incident-notices').expect(200)).body.starting).toBe(true);
    const inc = await report(secure, reporter, s1);
    await triage(iso, inc.id, s1, 'death');
    expect((await log(iso, inc.id)).items.map((n) => [n.name, n.dueHours])).toEqual([[`Acquirer ${run}`, 4]]);
    await as(secure).put('/settings/incident-notices').send({ defaults: [] }).expect(200);
  });

  it('tells the assignee and those who triage everywhere of an overdue notification, once, by email at once', async () => {
    const inc = await report(secure, reporter, s1);
    await triage(iso, inc.id, s1, 'moderate', false, handler.id);
    const url = `/incidents/${inc.id}/notices`;
    await as(handler).post(url).send({ recipientType: 'card_brand', name: 'Visa', dueHours: 72 }).expect(201);
    await as(handler).put(`${url}/clock`).send({ suspectedAt: new Date(Date.now() - 100 * HOUR).toISOString() }).expect(200);
    const check = bench.app.get(NoticeCheck, { strict: false });
    await check.run(new Date(), [secure.id]);
    const told = await bench.owner.db
      .select({ userId: notifications.userId, id: notifications.id })
      .from(notifications)
      .where(and(eq(notifications.incidentId, inc.id), eq(notifications.kind, 'incident_notice_overdue')));
    const to = new Set(told.map((n) => n.userId));
    expect(to.has(handler.id)).toBe(true);
    expect(to.has(iso.id)).toBe(true);
    expect(to.has(reporter.id)).toBe(false);
    expect(to.has(s1Viewer.id)).toBe(false);
    const { rows } = await bench.owner.db.execute<{ category: string }>(sql`select q.category from email_queue q join notifications n on n.id = q.notification_id where n.incident_id = ${inc.id} and n.kind = 'incident_notice_overdue'`);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.category === 'immediate')).toBe(true);
    // Once per due time.
    expect((await check.run(new Date(), [secure.id])).notified).toBe(0);
    expect((await log(handler, inc.id)).items[0].overdue).toBe(true);
  });
});
