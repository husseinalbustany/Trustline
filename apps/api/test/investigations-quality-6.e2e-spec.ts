import '../src/env.js';
import { randomBytes } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { auditLog, incidents, investigationReports, investigations, notifications } from '../src/database/schema.js';
import { InvestigationCheck } from '../src/investigations/investigation-check.service.js';
import type { ReportContent } from '../src/investigations/report-content.js';
import { REPORT_WORDING, reportPdfHtml } from '../src/investigations/report-pdf.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * Quality review 6 (investigations): I1 sentinel events tracked from the day
 * they were reported, with a deadline nothing moves; I2 what a report needs
 * before it is submitted; I3 the PDF's evidence; I4 why nobody can approve;
 * Q6 a sentinel incident where no RCA is tracked.
 */
describe('investigations: quality review 6', () => {
  const run = randomBytes(4).toString('hex');
  const password = `hospital-pass-${run}`;
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let d1: string;
  let quality: Staff;
  let quality2: Staff;
  let lead: Staff;
  let member: Staff;
  let check: InvestigationCheck;

  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
    patch: (url: string) => http().patch(url).set('Cookie', who.cookie),
  });
  const day = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
  const report = async (hospital: Hospital, who: Staff, unit: string, daysAgo = 0) => {
    const id = (
      await as(who)
        .post('/incidents')
        .send({
          type: 'incident',
          categoryId: Object.values(hospital.categories)[0],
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
  const triage = async (who: Staff, id: string, unit: string, isSentinel: boolean) => {
    const { revision } = (await as(who).get(`/incidents/${id}`).expect(200)).body;
    await as(who).post(`/incidents/${id}/triage`).send({ harmLevel: 'severe', isSentinel, ownerUnitId: unit, revision }).expect(200);
  };
  const kinds = async (userId: string, where: { investigationId?: string; incidentId?: string }) =>
    (
      await bench.owner.db
        .select({ kind: notifications.kind })
        .from(notifications)
        .where(
          and(
            eq(notifications.userId, userId),
            where.investigationId ? eq(notifications.investigationId, where.investigationId) : eq(notifications.incidentId, where.incidentId!),
          ),
        )
    ).map((n) => n.kind);

  beforeAll(async () => {
    bench = await testBench('inv6', run);
    check = bench.app.get(InvestigationCheck, { strict: false });
    h = await bench.createHospital('main');
    d1 = await bench.createUnit(h, 'department', 'D1', null);
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    quality2 = await bench.createStaff(h, 'quality2', { role: 'quality_officer', orgUnitId: null });
    lead = await bench.createStaff(h, 'lead', { role: 'department_manager', orgUnitId: d1 });
    member = await bench.createStaff(h, 'member', { role: 'reporter', orgUnitId: null });
  }, 120_000);

  afterAll(() => bench.close());

  it('I1: starts the sentinel clock the day it was reported, and brings an open investigation’s deadline in when the flag comes later', async () => {
    // Reported ten days ago, triaged today: 45 days from the report.
    const old = await report(h, member, d1, 10);
    await triage(quality, old, d1, true);
    const first = (await as(quality).post('/investigations').send({ incidentIds: [old], title: { en: 'Old' }, leadId: lead.id }).expect(201)).body;
    expect(first).toMatchObject({ sentinel: true, dueOn: day(35), sentinelDueOn: day(35) });
    // Flagged after opening: the deadline comes in at once.
    const later = await report(h, member, d1);
    let inv = (await as(quality).post('/investigations').send({ incidentIds: [later], title: { en: 'Later' }, leadId: lead.id, memberIds: [member.id] }).expect(201)).body;
    expect(inv).toMatchObject({ sentinel: false, dueOn: day(60), sentinelDueOn: null });
    await triage(quality, later, d1, true);
    inv = (await as(quality).get(`/investigations/${inv.id}`).expect(200)).body;
    expect(inv).toMatchObject({ sentinel: true, dueOn: day(45), sentinelDueOn: day(45), originalDueOn: day(60) });
    const [entry] = await bench.owner.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, 'investigation_updated'), eq(auditLog.entityId, inv.id)));
    expect(entry).toMatchObject({ actorId: quality.id, changes: expect.objectContaining({ incidentId: later, changed: ['sentinel', 'sentinelDueOn', 'dueOn'] }) });
    // Moving the due day later does not move the sentinel deadline.
    inv = (await as(quality).patch(`/investigations/${inv.id}`).send({ dueOn: day(70), dueReason: 'Waiting for the coroner', revision: inv.revision }).expect(200)).body;
    expect(inv).toMatchObject({ dueOn: day(70), sentinelDueOn: day(45), overdue: false });
    // Past the sentinel deadline: late, whatever the due day says, and the managers are told at once.
    await bench.owner.db.update(investigations).set({ sentinelDueOn: day(-1) }).where(eq(investigations.id, inv.id));
    expect((await as(quality).get(`/investigations/${inv.id}`).expect(200)).body).toMatchObject({ dueOn: day(70), overdue: true });
    expect((await as(quality).get('/investigations?overdue=true&pageSize=100').expect(200)).body.items.map((i: { id: string }) => i.id)).toContain(inv.id);
    await check.run(new Date(), [h.id]);
    expect(await kinds(member.id, { investigationId: inv.id })).toContain('investigation_overdue');
    expect(await kinds(quality2.id, { investigationId: inv.id })).toContain('investigation_overdue');
  });

  it('I1: tells the managers of a sentinel event with no investigation, once, and lists it', async () => {
    const settings = (await as(quality).get('/investigations/settings').expect(200)).body;
    expect(settings.untrackedAlertDays).toBe(7);
    await as(quality).patch('/investigations/settings').send({ untrackedAlertDays: 0, revision: settings.revision }).expect(400);
    await as(lead).patch('/investigations/settings').send({ untrackedAlertDays: 5, revision: settings.revision }).expect(403);
    const untracked = await report(h, member, d1, 8);
    await triage(quality, untracked, d1, true);
    const recent = await report(h, member, d1, 2);
    await triage(quality, recent, d1, true);
    await check.run(new Date(), [h.id]);
    await check.run(new Date(), [h.id]);
    const told = async (who: Staff, incidentId: string) => (await kinds(who.id, { incidentId })).filter((k) => k === 'sentinel_without_investigation');
    expect(await told(quality, untracked)).toEqual(['sentinel_without_investigation']);
    expect(await told(lead, untracked)).toEqual(['sentinel_without_investigation']);
    expect(await told(member, untracked)).toEqual([]);
    expect(await told(quality, recent)).toEqual([]);
    const listed = (await as(quality).get('/investigations/sentinel-events').expect(200)).body.items as { incident: { id: string }; deadline: string; investigation: unknown }[];
    expect(listed.find((x) => x.incident.id === untracked)).toMatchObject({ deadline: day(37), investigation: null, pastDeadline: false });
    expect(listed.find((x) => x.incident.id === recent)).toBeDefined();
    // The reach of investigations only: a reporter lists none.
    expect((await as(member).get('/investigations/sentinel-events').expect(200)).body.total).toBe(0);
    await http().get('/investigations/sentinel-events').expect(401);
  });

  it('I2 and I3: a sentinel RCA needs a stronger or intermediate action or a stated reason, and its PDF shows the evidence', async () => {
    const id = await report(h, member, d1);
    await triage(quality, id, d1, true);
    const inv = (await as(quality).post('/investigations').send({ incidentIds: [id], title: { en: 'Evidence' }, leadId: lead.id }).expect(201)).body;
    const cause = (await as(lead).post(`/investigations/${inv.id}/causes`).send({ text: { en: 'No check of rails' }, classification: 'root', categoryId: undefined }).expect(201)).body;
    await as(lead).post(`/investigations/${inv.id}/whys`).send({ problem: { en: 'The fall' }, whys: [{ en: 'Rail loose' }, { en: 'Never checked' }] }).expect(201);
    await as(lead)
      .post(`/investigations/${inv.id}/recommendations`)
      .send({ text: { en: 'Remind staff' }, strength: 'weaker', causeIds: [cause.id], proposedOwnerId: lead.id, proposedDueOn: day(20) })
      .expect(201);
    let saved = (await as(lead).patch(`/investigations/${inv.id}/report`).send({ summary: { en: 'S' }, findings: { en: 'F' }, conclusions: { en: 'C' }, revision: inv.revision }).expect(200)).body;
    expect((await as(lead).get(`/investigations/${inv.id}/report`).expect(200)).body.missing).toEqual(['strong_action']);
    expect((await as(lead).post(`/investigations/${inv.id}/report/submit`).send({ revision: saved.revision, acknowledgeWeakOnly: true }).expect(409)).body).toMatchObject({
      code: 'report_incomplete',
      missing: ['strong_action'],
    });
    saved = (await as(lead).patch(`/investigations/${inv.id}/report`).send({ noStrongActionReason: { en: 'The rails are replaced next month under the estates plan.' }, revision: saved.revision }).expect(200)).body;
    const submitted = (await as(lead).post(`/investigations/${inv.id}/report/submit`).send({ revision: saved.revision, acknowledgeWeakOnly: true }).expect(200)).body;
    await as(quality2).post(`/investigations/${inv.id}/report/approve`).send({ revision: submitted.revision, password }).expect(200);
    const [row] = await bench.owner.db.select().from(investigationReports).where(eq(investigationReports.investigationId, inv.id));
    const content = row.content as ReportContent;
    expect(content).toMatchObject({
      noStrongActionReason: { en: 'The rails are replaced next month under the estates plan.' },
      weakOnlyAcknowledged: true,
      sentinelSince: day(0),
      sentinelDueOn: day(45),
      chains: [{ problem: { en: 'The fall' } }],
      recommendations: [expect.objectContaining({ proposedOwner: expect.objectContaining({ id: lead.id }), proposedDueOn: day(20) })],
    });
    const html = reportPdfHtml({
      locales: ['en', 'ar'],
      defaultLocale: 'en',
      organization: { en: 'Organization' },
      zone: 'UTC',
      today: day(0),
      unitName: null,
      status: 'approved',
      approvedAt: row.decidedAt,
      number: row.number,
      submittedAt: row.submittedAt,
      contentHash: row.contentHash,
      content,
      decisions: [],
      fontFaces: '',
    });
    for (const label of [REPORT_WORDING.en.sentinelDueOn, REPORT_WORDING.en.approvedOn, REPORT_WORDING.en.whys, REPORT_WORDING.en.noStrongActionReason, REPORT_WORDING.ar.whys]) {
      expect(html).toContain(label);
    }
    expect(html).toContain('Never checked');
    expect(html).toContain('dir="auto"');
  });

  it('I4: says why nobody is left to approve; Q6: says no RCA is tracked where the client has no module', async () => {
    const small = await bench.createHospital('small');
    const unit = await bench.createUnit(small, 'department', 'S1', null);
    const only = await bench.createStaff(small, 'onlyquality', { role: 'quality_officer', orgUnitId: null });
    const id = await report(small, only, unit);
    const inv = (await as(only).post('/investigations').send({ incidentIds: [id], title: { en: 'Small' }, leadId: only.id }).expect(201)).body;
    await as(only).post(`/investigations/${inv.id}/causes`).send({ text: { en: 'Cause' }, classification: 'root' }).expect(201);
    const saved = (
      await as(only)
        .patch(`/investigations/${inv.id}/report`)
        .send({ summary: { en: 'S' }, findings: { en: 'F' }, conclusions: { en: 'C' }, noRecommendationReason: { en: 'R' }, revision: inv.revision })
        .expect(200)
    ).body;
    expect((await as(only).post(`/investigations/${inv.id}/report/submit`).send({ revision: saved.revision }).expect(409)).body).toMatchObject({
      code: 'no_assignee',
      position: 1,
      reason: 'prepared',
    });
    // Without the module: a sentinel incident says no RCA is tracked.
    const without = await bench.createHospital('without');
    await bench.withoutModules(without, ['investigations']);
    const wUnit = await bench.createUnit(without, 'department', 'W1', null);
    const wq = await bench.createStaff(without, 'wquality', { role: 'quality_officer', orgUnitId: null });
    const sentinel = await report(without, wq, wUnit);
    await triage(wq, sentinel, wUnit, true);
    expect((await as(wq).get(`/incidents/${sentinel}`).expect(200)).body).toMatchObject({ investigationNotTracked: true, investigationRequired: false });
    const plain = await report(without, wq, wUnit);
    expect((await as(wq).get(`/incidents/${plain}`).expect(200)).body.investigationNotTracked).toBe(false);
    const withModule = await report(h, member, d1);
    await triage(quality, withModule, d1, true);
    expect((await as(quality).get(`/incidents/${withModule}`).expect(200)).body.investigationNotTracked).toBe(false);
  });
});
