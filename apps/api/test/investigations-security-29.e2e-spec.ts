import '../src/env.js';
import { randomBytes } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { auditLog, incidents, investigations, notifications } from '../src/database/schema.js';
import { categoryOf } from '../src/email/kinds.js';
import { InvestigationCheck } from '../src/investigations/investigation-check.service.js';
import type { ReportContent } from '../src/investigations/report-content.js';
import { REPORT_WORDING, reportPdfHtml } from '../src/investigations/report-pdf.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * Security review 29 (M2: the sentinel deadline never moves later, in the
 * code and in the database; L1: the sentinel events list names only the
 * investigations the caller reads) and quality review 7 (a second alert at
 * the deadline and the weekly count; the due day's reasons; the incident
 * panel's deadline; `sentinelDays` 1 to 45, shown on the PDF).
 */
describe('investigations: security review 29 and quality review 7', () => {
  const run = randomBytes(4).toString('hex');
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let d1: string;
  let d2: string;
  let quality: Staff;
  let lead: Staff;
  let manager2: Staff;
  let viewer: Staff;
  let member: Staff;
  let check: InvestigationCheck;

  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
    patch: (url: string) => http().patch(url).set('Cookie', who.cookie),
    delete: (url: string) => http().delete(url).set('Cookie', who.cookie),
  });
  const day = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
  const report = async (who: Staff, unit: string, daysAgo = 0) => {
    const id = (
      await as(who)
        .post('/incidents')
        .send({
          type: 'incident',
          categoryId: Object.values(h.categories)[0],
          orgUnitId: unit,
          occurredAt: new Date(Date.now() - 3_600_000).toISOString(),
          description: 'A fall near the bed.',
          harmLevel: 'severe',
          anonymous: false,
        })
        .expect(201)
    ).body.id as string;
    if (daysAgo > 0) {
      await bench.owner.db
        .update(incidents)
        .set({ reportedAt: new Date(Date.now() - daysAgo * 86_400_000) })
        .where(eq(incidents.id, id));
    }
    return id;
  };
  const triage = async (id: string, unit: string, isSentinel: boolean) => {
    const { revision } = (await as(quality).get(`/incidents/${id}`).expect(200)).body;
    await as(quality).post(`/incidents/${id}/triage`).send({ harmLevel: 'severe', isSentinel, ownerUnitId: unit, revision }).expect(200);
  };
  const setDays = async (sentinelDays: number, status = 200) => {
    const { revision } = (await as(quality).get('/investigations/settings').expect(200)).body;
    return as(quality).patch('/investigations/settings').send({ sentinelDays, revision }).expect(status);
  };
  const audits = (action: string, entityId: string) =>
    bench.owner.db
      .select({ changes: auditLog.changes })
      .from(auditLog)
      .where(and(eq(auditLog.action, action), eq(auditLog.entityId, entityId)));
  const kinds = async (userId: string, incidentId: string) =>
    (
      await bench.owner.db
        .select({ kind: notifications.kind })
        .from(notifications)
        .where(and(eq(notifications.userId, userId), eq(notifications.incidentId, incidentId)))
    ).map((n) => n.kind);

  beforeAll(async () => {
    bench = await testBench('inv29', run);
    check = bench.app.get(InvestigationCheck, { strict: false });
    h = await bench.createHospital('main');
    d1 = await bench.createUnit(h, 'department', 'D1', null);
    d2 = await bench.createUnit(h, 'department', 'D2', null);
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    lead = await bench.createStaff(h, 'lead', { role: 'department_manager', orgUnitId: d1 });
    manager2 = await bench.createStaff(h, 'manager2', { role: 'department_manager', orgUnitId: d2 });
    await bench.createRole(h, 'invviewer', ['investigations.view', 'incidents.view']);
    viewer = await bench.createStaff(h, 'viewer', { role: 'invviewer', orgUnitId: null });
    member = await bench.createStaff(h, 'member', { role: 'reporter', orgUnitId: null });
  }, 120_000);

  afterAll(() => bench.close());

  it('M2: keeps the sentinel days in force at opening; unlinking never moves the deadline later, and a change is audited', async () => {
    // Opened with 20 days, then the setting goes back to 45.
    await setDays(20);
    const sentinel = await report(member, d1, 10);
    await triage(sentinel, d1, true);
    const other = await report(member, d1);
    let inv = (await as(quality).post('/investigations').send({ incidentIds: [sentinel, other], title: { en: 'Kept' }, leadId: lead.id }).expect(201)).body;
    expect(inv).toMatchObject({ sentinel: true, sentinelDueOn: day(10), sentinelDays: 20 });
    await setDays(45);
    // Before the fix, taking off any incident recomputed with 45 days: day 35.
    inv = (await as(quality).delete(`/investigations/${inv.id}/incidents/${other}?revision=${inv.revision}`).expect(200)).body;
    expect(inv).toMatchObject({ sentinel: true, sentinelDueOn: day(10), sentinelDays: 20 });
    const [unlinked] = await audits('investigation_incident_unlinked', inv.id);
    expect(unlinked.changes).toEqual({ incidentId: other });
    // A sentinel event linked later is counted with the investigation's 20 days, not 45, and audited from and to.
    const later = await report(member, d1, 5);
    await triage(later, d1, true);
    inv = (await as(quality).post(`/investigations/${inv.id}/incidents`).send({ incidentId: later, revision: inv.revision }).expect(200)).body;
    expect(inv).toMatchObject({ sentinelDueOn: day(10), sentinelDays: 20 });
    const earlier = await report(member, d1, 15);
    await triage(earlier, d1, true);
    inv = (await as(quality).post(`/investigations/${inv.id}/incidents`).send({ incidentId: earlier, revision: inv.revision }).expect(200)).body;
    expect(inv).toMatchObject({ sentinelDueOn: day(5), dueOn: day(5) });
    const linked = await audits('investigation_incident_linked', inv.id);
    expect(linked.map((l) => l.changes)).toContainEqual(expect.objectContaining({ incidentId: earlier, sentinelDueOn: { from: day(10), to: day(5) } }));
  });

  it('M2: a flag after opening sets the deadline with the setting then, kept, and audits it from and to', async () => {
    const plain = await report(member, d1);
    let inv = (await as(quality).post('/investigations').send({ incidentIds: [plain], title: { en: 'Flag' }, leadId: lead.id }).expect(201)).body;
    expect(inv).toMatchObject({ sentinel: false, sentinelDueOn: null, sentinelDays: null });
    await triage(plain, d1, true);
    inv = (await as(quality).get(`/investigations/${inv.id}`).expect(200)).body;
    expect(inv).toMatchObject({ sentinel: true, sentinelDueOn: day(45), sentinelDays: 45 });
    const [entry] = await audits('investigation_updated', inv.id);
    expect(entry.changes).toMatchObject({ changed: ['sentinel', 'sentinelDueOn', 'dueOn'], sentinelDueOn: { from: null, to: day(45) } });
  });

  it('M2: the database refuses a later sentinel deadline, or other sentinel days, while it is a sentinel event’s', async () => {
    const s = await report(member, d1, 1);
    await triage(s, d1, true);
    const inv = (await as(quality).post('/investigations').send({ incidentIds: [s], title: { en: 'Trigger' }, leadId: lead.id }).expect(201)).body;
    const db = bench.owner.db;
    await expect(db.update(investigations).set({ sentinelDueOn: day(60) }).where(eq(investigations.id, inv.id))).rejects.toThrow();
    await expect(db.update(investigations).set({ sentinelDueOn: null }).where(eq(investigations.id, inv.id))).rejects.toThrow();
    await expect(db.update(investigations).set({ sentinelDays: 10 }).where(eq(investigations.id, inv.id))).rejects.toThrow();
    // Earlier is allowed; and cleared once it covers no sentinel event.
    await db.update(investigations).set({ sentinelDueOn: day(30) }).where(eq(investigations.id, inv.id));
    await db.update(investigations).set({ sentinel: false, sentinelDueOn: null }).where(eq(investigations.id, inv.id));
    const [row] = await db.select({ sentinelDueOn: investigations.sentinelDueOn, sentinelDays: investigations.sentinelDays }).from(investigations).where(eq(investigations.id, inv.id));
    expect(row).toEqual({ sentinelDueOn: null, sentinelDays: 45 });
  });

  it('L1: lists a sentinel event with an investigation the caller does not read as under way, without naming it', async () => {
    // The investigation is D1's (its first incident's); the D2 event is in manager2's reach, the investigation is not.
    const first = await report(member, d1);
    const inD2 = await report(member, d2, 3);
    await triage(inD2, d2, true);
    const inv = (await as(quality).post('/investigations').send({ incidentIds: [first, inD2], title: { en: 'Two units' }, leadId: lead.id }).expect(201)).body;
    expect(inv.orgUnitId).toBe(d1);
    const of = async (who: Staff) =>
      ((await as(who).get('/investigations/sentinel-events').expect(200)).body.items as { incident: { id: string }; investigation: unknown }[]).find((x) => x.incident.id === inD2);
    expect((await of(manager2))!.investigation).toEqual({ underWay: true, id: null, reference: null, status: null });
    expect((await of(quality))!.investigation).toEqual({ underWay: true, id: inv.id, reference: inv.reference, status: 'open' });
    await http().get('/investigations/sentinel-events').expect(401);
  });

  it('quality 7: a second alert once the deadline passes with no investigation, by email at once, and the weekly count', async () => {
    const pastDeadline = await report(member, d2, 50);
    await triage(pastDeadline, d2, true);
    const firstOnly = await report(member, d2, 8);
    await triage(firstOnly, d2, true);
    await check.run(new Date(), [h.id]);
    await check.run(new Date(), [h.id]);
    const sentinelKinds = async (who: Staff, id: string) => (await kinds(who.id, id)).filter((k) => k.startsWith('sentinel_without') || k.startsWith('sentinel_untracked'));
    // Past its deadline before any alert: the second only, once.
    expect(await sentinelKinds(manager2, pastDeadline)).toEqual(['sentinel_untracked_past_deadline']);
    expect(await sentinelKinds(quality, pastDeadline)).toEqual(['sentinel_untracked_past_deadline']);
    expect(await sentinelKinds(lead, pastDeadline)).toEqual([]);
    expect(await sentinelKinds(manager2, firstOnly)).toEqual(['sentinel_without_investigation']);
    const [told] = await bench.owner.db
      .select({ data: notifications.data })
      .from(notifications)
      .where(and(eq(notifications.userId, manager2.id), eq(notifications.incidentId, pastDeadline)));
    expect(told.data).toMatchObject({ reference: expect.any(String), dueOn: day(-5) });
    // Both are emailed at once (language review 18).
    expect(categoryOf('sentinel_without_investigation', { serious: true })).toBe('immediate');
    expect(categoryOf('sentinel_untracked_past_deadline', { serious: true })).toBe('immediate');
    // The week's count to manager2 counts the event past its deadline.
    const [digest] = await bench.owner.db
      .select({ data: notifications.data })
      .from(notifications)
      .where(and(eq(notifications.userId, manager2.id), eq(notifications.kind, 'investigations_overdue_digest')));
    expect(digest.data).toMatchObject({ untracked: 1 });
  });

  it('quality 7: shows the due day’s moves with their reasons to the team and managers, and the deadline on the incident panel', async () => {
    const s = await report(member, d1, 2);
    await triage(s, d1, true);
    let inv = (await as(quality).post('/investigations').send({ incidentIds: [s], title: { en: 'Reasons' }, leadId: lead.id }).expect(201)).body;
    expect(inv.dueChanges).toEqual([]);
    inv = (await as(quality).patch(`/investigations/${inv.id}`).send({ dueOn: day(60), dueReason: 'Waiting for the external expert', revision: inv.revision }).expect(200)).body;
    expect(inv.dueChanges).toEqual([
      { fromOn: day(43), toOn: day(60), reason: 'Waiting for the external expert', changedBy: { id: quality.id, name: expect.anything() }, changedAt: expect.any(String) },
    ]);
    expect((await as(lead).get(`/investigations/${inv.id}`).expect(200)).body.dueChanges).toHaveLength(1);
    // A reader neither on the team nor managing it: no reasons, as for the cancel reason.
    const seen = (await as(viewer).get(`/investigations/${inv.id}`).expect(200)).body;
    expect(seen).not.toHaveProperty('dueChanges');
    // Another hospital's investigation: 404.
    const other = await bench.createHospital('other');
    const otherQuality = await bench.createStaff(other, 'oq', { role: 'quality_officer', orgUnitId: null });
    await as(otherQuality).get(`/investigations/${inv.id}`).expect(404);
    // The incident's page: the due day and the sentinel deadline beside it.
    const incident = (await as(quality).get(`/incidents/${s}`).expect(200)).body;
    expect(incident.investigation).toMatchObject({ id: inv.id, canOpen: true, dueOn: day(60), sentinelDueOn: day(43), overdue: false });
  });

  it('quality 7: sentinelDays is 1 to 45, and the PDF shows the days applied', async () => {
    await setDays(46, 400);
    await setDays(0, 400);
    const { revision } = (await as(quality).get('/investigations/settings').expect(200)).body;
    await as(lead).patch('/investigations/settings').send({ sentinelDays: 30, revision }).expect(403);
    await http().patch('/investigations/settings').send({ sentinelDays: 30, revision }).expect(401);
    await setDays(45);
    // The database holds every profile's range (up to 90 for information
    // security); a hospital's 45 is the API's cap, refused above (setDays(46) above).
    await expect(bench.owner.db.execute(sql`update investigation_settings set sentinel_days = 91 where tenant_id = ${h.id}::uuid`)).rejects.toThrow();
    const content = {
      reference: 'INV-2026-00001',
      title: { en: 'PDF' },
      orgUnitId: null,
      sentinel: true,
      openedOn: day(0),
      incidents: [],
      team: { lead: { id: lead.id, name: { en: 'Lead' } }, members: [] },
      summary: null,
      findings: null,
      conclusions: null,
      timeline: [],
      rootCauses: [],
      contributingFactors: [],
      recommendations: [],
      weakOnly: false,
      sentinelDueOn: day(20),
      sentinelDays: 20,
    } satisfies ReportContent;
    const html = reportPdfHtml({
      locales: ['en', 'ar', 'fr'],
      defaultLocale: 'en',
      organization: { en: 'Organization' },
      zone: 'UTC',
      today: day(0),
      unitName: null,
      status: 'in_review',
      approvedAt: null,
      number: 1,
      submittedAt: new Date(),
      contentHash: 'a'.repeat(64),
      content,
      decisions: [],
      fontFaces: '',
    });
    for (const l of ['en', 'ar', 'fr'] as const) expect(html).toContain(REPORT_WORDING[l].sentinelDays);
    expect(REPORT_WORDING.en.dueOn).toBe('Due date');
    expect(REPORT_WORDING.ar.notYet).toBe('لم يُعتمد بعد');
    expect(REPORT_WORDING.fr.sentinelDueOn).toBe('Date limite (événement sentinelle)');
  });
});
