import '../src/env.js';
import { randomBytes, randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { contentHash } from '../src/approvals/signatures.js';
import { auditLog, investigationReports, notifications, signatures } from '../src/database/schema.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * Investigations, step 4 (docs/specs/investigations.md, decision 14): the
 * report's draft, written by the team; submitted, its content fixed and
 * hashed and taken through the route `investigation`, decided only by
 * those who did not prepare it, each decision signed; returned, open again;
 * approved, closed; printed as a PDF in one language or two.
 */
describe('investigations: the report and its approval', () => {
  const run = randomBytes(4).toString('hex');
  const password = `hospital-pass-${run}`;
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let other: Hospital;
  let quality: Staff;
  let quality2: Staff;
  let lead: Staff;
  let member: Staff;
  let reader: Staff;
  let outsider: Staff;
  let otherQuality: Staff;
  let inv: { id: string; revision: number };

  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
    put: (url: string) => http().put(url).set('Cookie', who.cookie),
    patch: (url: string) => http().patch(url).set('Cookie', who.cookie),
  });
  const revisionOf = async (id: string) => (await as(quality).get(`/investigations/${id}`).expect(200)).body.revision as number;
  const audits = async (action: string, id: string) =>
    bench.owner.db.select().from(auditLog).where(and(eq(auditLog.action, action), eq(auditLog.entityId, id)));

  beforeAll(async () => {
    bench = await testBench('invp', run);
    h = await bench.createHospital('main', { locales: ['en', 'ar'] });
    other = await bench.createHospital('other');
    const d1 = await bench.createUnit(h, 'department', 'D1', null);
    const d2 = await bench.createUnit(h, 'department', 'D2', null);
    await bench.createRole(h, 'inv_reader', ['investigations.view']);
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    quality2 = await bench.createStaff(h, 'quality2', { role: 'quality_officer', orgUnitId: null });
    lead = await bench.createStaff(h, 'lead', { role: 'department_manager', orgUnitId: d1 });
    member = await bench.createStaff(h, 'member', { role: 'reporter', orgUnitId: null });
    reader = await bench.createStaff(h, 'reader', { role: 'inv_reader', orgUnitId: d1 });
    outsider = await bench.createStaff(h, 'outsider', { role: 'department_manager', orgUnitId: d2 });
    otherQuality = await bench.createStaff(other, 'otherquality', { role: 'quality_officer', orgUnitId: null });
    const incident = (
      await as(member)
        .post('/incidents')
        .send({
          type: 'incident',
          categoryId: Object.values(h.categories)[0],
          orgUnitId: d1,
          occurredAt: new Date(Date.now() - 3_600_000).toISOString(),
          description: 'A fall near the bed.',
          harmLevel: 'moderate',
          anonymous: false,
        })
        .expect(201)
    ).body;
    inv = (
      await as(lead)
        .post('/investigations')
        .send({ incidentIds: [incident.id], title: { en: 'Falls' }, leadId: lead.id, memberIds: [member.id] })
        .expect(201)
    ).body;
    await as(member)
      .post(`/investigations/${inv.id}/timeline`)
      .send({ moment: { precision: 'minute', at: new Date(Date.now() - 7_200_000).toISOString() }, text: { en: 'Found on the floor' }, source: 'statement' })
      .expect(201);
  }, 120_000);

  afterAll(() => bench.close());

  it('keeps a draft written by the team, and submits it only whole, with a root cause', async () => {
    const url = `/investigations/${inv.id}/report`;
    let revision = await revisionOf(inv.id);
    await http().patch(url).send({ summary: { en: 'S' }, revision }).expect(401);
    expect((await as(reader).patch(url).send({ summary: { en: 'S' }, revision }).expect(403)).body.code).toBe('not_on_team');
    await as(outsider).patch(url).send({ summary: { en: 'S' }, revision }).expect(404);
    await as(otherQuality).patch(url).send({ summary: { en: 'S' }, revision }).expect(404);
    await as(member).patch(url).send({ summary: { en: 'S' }, extra: 1, revision }).expect(400);
    expect((await as(member).patch(url).send({ summary: { ar: 'ملخص' }, revision }).expect(400)).body.code).toBe('unsupported_language');
    let saved = (await as(member).patch(url).send({ summary: { en: 'A patient fell at night.', ar: 'سقط مريض ليلًا.' }, revision }).expect(200)).body;
    expect(saved.changed).toEqual(['summary']);
    expect((await as(lead).patch(url).send({ findings: { en: 'F' }, revision }).expect(409)).body.code).toBe('stale_investigation');
    revision = saved.revision;
    let report = (await as(member).get(url).expect(200)).body;
    expect(report).toMatchObject({ canEdit: true, canSubmit: false, missing: ['findings', 'conclusions', 'root_cause'] });
    expect((await as(member).post(`${url}/submit`).send({ revision }).expect(409)).body).toMatchObject({
      code: 'report_incomplete',
      missing: ['findings', 'conclusions', 'root_cause'],
    });
    saved = (await as(lead).patch(url).send({ findings: { en: 'Rails were loose.' }, conclusions: { en: 'No check of rails.' }, revision }).expect(200)).body;
    revision = saved.revision;
    const cause = (await as(member).post(`/investigations/${inv.id}/causes`).send({ text: { en: 'No check of bed rails' }, classification: 'root' }).expect(201)).body;
    // Quality review 6, I2: each root cause answered by a recommendation, or a reason stated.
    report = (await as(member).get(url).expect(200)).body;
    expect(report).toMatchObject({ canSubmit: false, missing: ['recommendation_for_root_cause'] });
    await as(member).post(`/investigations/${inv.id}/recommendations`).send({ text: { en: 'Remind staff to check rails' }, strength: 'weaker', causeIds: [cause.id] }).expect(201);
    report = (await as(member).get(url).expect(200)).body;
    expect(report).toMatchObject({ canSubmit: true, missing: [], weakOnly: true });
    await as(reader).post(`${url}/submit`).send({ revision }).expect(403);
    // Only weaker recommendations: the submitter acknowledges it.
    expect((await as(member).post(`${url}/submit`).send({ revision }).expect(409)).body.code).toBe('weak_only_unacknowledged');
    await as(member).post(`${url}/submit`).send({ revision, acknowledgeWeakOnly: false }).expect(400);
    const submitted = (await as(member).post(`${url}/submit`).send({ revision, acknowledgeWeakOnly: true }).expect(200)).body;
    expect(submitted.status).toBe('in_review');
    // Fixed: the analysis and the draft change no more.
    expect((await as(member).post(`/investigations/${inv.id}/notes`).send({ kind: 'meeting', text: { en: 'Late' } }).expect(409)).body.code).toBe('not_open');
    expect((await as(member).patch(url).send({ summary: { en: 'Changed' }, revision: submitted.revision }).expect(409)).body.code).toBe('not_open');
    const [row] = await bench.owner.db.select().from(investigationReports).where(eq(investigationReports.investigationId, inv.id));
    expect(row).toMatchObject({ number: 1, status: 'in_review', submittedBy: member.id });
    expect(row.contentHash).toBe(contentHash(row.content));
    expect(row.content).toMatchObject({ weakOnly: true, weakOnlyAcknowledged: true, dueOn: expect.any(String), originalDueOn: expect.any(String), sentinelDueOn: null });
    expect(JSON.stringify(row.content)).not.toContain('A fall near the bed.');
    const [entry] = await audits('investigation_report_submitted', inv.id);
    expect(entry.changes).toMatchObject({ contentHash: row.contentHash, rootCauses: 1, recommendations: 1 });
    // The step's assignees are told at once; nobody who prepared it is.
    const told = await bench.owner.db
      .select({ userId: notifications.userId })
      .from(notifications)
      .where(and(eq(notifications.investigationId, inv.id), eq(notifications.kind, 'investigation_step_assigned')));
    expect(told.map((t) => t.userId).sort()).toEqual([quality.id, quality2.id].sort());
  });

  it('is decided only by an assignee who did not prepare it, with a signature; returned, it is open again', async () => {
    const url = `/investigations/${inv.id}/report`;
    let revision = await revisionOf(inv.id);
    const body = { revision, password, comment: 'Say more about the night shift.' };
    await http().post(`${url}/return`).send(body).expect(401);
    await as(reader).post(`${url}/return`).send(body).expect(403);
    await as(otherQuality).post(`${url}/return`).send(body).expect(404);
    // The lead manages the unit, but prepared it and holds no role of the route.
    expect((await as(lead).post(`${url}/return`).send(body).expect(403)).body.code).toBe('not_assignee');
    await as(quality).post(`${url}/return`).send({ revision, password }).expect(400);
    expect((await as(quality).get(url).expect(200)).body).toMatchObject({ canDecide: true, current: { number: 1, status: 'in_review' } });
    const back = (await as(quality).post(`${url}/return`).send(body).expect(200)).body;
    expect(back.status).toBe('open');
    const [returned] = await bench.owner.db.select().from(signatures).where(and(eq(signatures.subjectType, 'investigation_report'), eq(signatures.userId, quality.id)));
    expect(returned.meaning).toBe('investigation_report_returned');
    const decided = await bench.owner.db
      .select({ userId: notifications.userId })
      .from(notifications)
      .where(and(eq(notifications.investigationId, inv.id), eq(notifications.kind, 'investigation_decided')));
    expect(decided.map((d) => d.userId).sort()).toEqual([lead.id, member.id].sort());
    // Changed and submitted again: a second report.
    revision = back.revision;
    const saved = (await as(member).patch(url).send({ findings: { en: 'Rails were loose; the night shift was short.' }, revision }).expect(200)).body;
    const again = (await as(lead).post(`${url}/submit`).send({ revision: saved.revision, acknowledgeWeakOnly: true }).expect(200)).body;
    // A team member who is a Quality officer would not decide either; the
    // one who returned it may decide the new run.
    const approved = (await as(quality2).post(`${url}/approve`).send({ revision: again.revision, password }).expect(200)).body;
    expect(approved.status).toBe('approved');
    const reports = await bench.owner.db.select().from(investigationReports).where(eq(investigationReports.investigationId, inv.id));
    const second = reports.find((r) => r.number === 2)!;
    expect(second.status).toBe('approved');
    const [signed] = await bench.owner.db.select().from(signatures).where(and(eq(signatures.subjectId, second.id), eq(signatures.userId, quality2.id)));
    expect(signed).toMatchObject({ meaning: 'investigation_report_approved', contentHash: second.contentHash });
    expect((await audits('investigation_approved', inv.id))[0].changes).toMatchObject({ contentHash: second.contentHash });
    expect((await as(quality).post(`${url}/approve`).send({ revision: approved.revision, password }).expect(409)).body.code).toBe('not_in_review');
    const view = (await as(reader).get(url).expect(200)).body;
    expect(view.submissions.map((s: { number: number; status: string }) => [s.number, s.status])).toEqual([
      [2, 'approved'],
      [1, 'returned'],
    ]);
    expect(view.submissions[1].steps[0]).toMatchObject({ status: 'returned', comment: 'Say more about the night shift.', decidedBy: { id: quality.id } });
  });

  it('prints the report as a PDF in one language or two, for its readers', async () => {
    const url = `/investigations/${inv.id}/report/pdf`;
    await http().get(url).expect(401);
    await as(outsider).get(url).expect(404);
    await as(otherQuality).get(url).expect(404);
    expect((await as(reader).get(`${url}?second=fr`).expect(400)).body.code).toBe('language_mismatch');
    await as(reader).get(`${url}?bogus=1`).expect(400);
    const one = await as(reader).get(url).buffer(true).expect(200);
    expect(one.headers['content-type']).toBe('application/pdf');
    expect(one.headers['x-content-sha256']).toMatch(/^[0-9a-f]{64}$/);
    const two = await as(member).get(`${url}?locale=ar&second=en`).buffer(true).expect(200);
    expect(two.headers['content-disposition']).toMatch(/-ar-en\.pdf"$/);
    const printed = await audits('investigation_report_printed', inv.id);
    expect(printed.map((p) => (p.changes as { languages: string[] }).languages)).toEqual(expect.arrayContaining([['en'], ['ar', 'en']]));
  }, 60_000);

  it('has a route set for the whole organization, of steps that can approve', async () => {
    const route = (await as(quality).get('/investigations/settings/route').expect(200)).body;
    expect(route.steps).toEqual([expect.objectContaining({ position: 1, kind: 'approve', roleId: h.roles.quality_officer, dueInDays: 7 })]);
    await as(member).get('/investigations/settings/route').expect(403);
    const steps = [{ kind: 'review', roleId: h.roles.department_manager, dueInDays: 5 }, { kind: 'approve', roleId: h.roles.quality_officer, dueInDays: 7 }];
    await as(lead).put('/investigations/settings/route').send({ steps, revision: route.revision }).expect(403);
    await as(quality).put('/investigations/settings/route').send({ steps, revision: route.revision, extra: 1 }).expect(400);
    expect((await as(quality).put('/investigations/settings/route').send({ steps: [steps[1], steps[0]], revision: route.revision }).expect(400)).body.code).toBe(
      'last_step_must_approve',
    );
    expect(
      (await as(quality).put('/investigations/settings/route').send({ steps: [{ kind: 'approve', roleId: h.roles.reporter, dueInDays: 7 }], revision: route.revision }).expect(400))
        .body.code,
    ).toBe('role_cannot_approve');
    expect((await as(quality).put('/investigations/settings/route').send({ steps: [{ kind: 'approve', roleId: randomUUID(), dueInDays: 7 }], revision: route.revision }).expect(400)).body.code).toBe(
      'unknown_role',
    );
    const set = (await as(quality).put('/investigations/settings/route').send({ steps, revision: route.revision }).expect(200)).body;
    expect(set.steps).toHaveLength(2);
    expect((await as(quality).put('/investigations/settings/route').send({ steps, revision: route.revision }).expect(409)).body.code).toBe('stale_route');
    const [changed] = await bench.owner.db.select().from(auditLog).where(and(eq(auditLog.action, 'investigation_route_changed'), eq(auditLog.tenantId, h.id)));
    expect(changed.changes).toMatchObject({ steps: { to: steps } });
  });
});
