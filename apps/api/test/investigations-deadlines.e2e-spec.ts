import '../src/env.js';
import { randomBytes } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { investigations, notifications } from '../src/database/schema.js';
import { InvestigationCheck } from '../src/investigations/investigation-check.service.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * Investigations, step 5 (docs/specs/investigations.md, decisions 6 and 7):
 * a sentinel event is not closed until an investigation covering it is
 * approved, where the client has the module; the team is reminded 7 days
 * before the due day and once it has passed, each once; those who manage
 * investigations are told weekly how many are overdue; the team is told
 * when it is put on one.
 */
describe('investigations: sentinel events, deadlines and notifications', () => {
  const run = randomBytes(4).toString('hex');
  const password = `hospital-pass-${run}`;
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let without: Hospital;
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
  const sentinelIn = async (hospital: Hospital, reporter: Staff, triager: Staff, unit: string) => {
    const made = (
      await as(reporter)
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
    ).body as { id: string };
    await as(triager).post(`/incidents/${made.id}/triage`).send({ harmLevel: 'severe', isSentinel: true, ownerUnitId: unit }).expect(200);
    return made.id;
  };
  const kindsFor = async (userId: string, investigationId: string) =>
    (
      await bench.owner.db
        .select({ kind: notifications.kind })
        .from(notifications)
        .where(and(eq(notifications.userId, userId), eq(notifications.investigationId, investigationId)))
    ).map((n) => n.kind);

  beforeAll(async () => {
    bench = await testBench('invd', run);
    check = bench.app.get(InvestigationCheck, { strict: false });
    h = await bench.createHospital('main');
    without = await bench.createHospital('without');
    await bench.withoutModules(without, ['investigations']);
    d1 = await bench.createUnit(h, 'department', 'D1', null);
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    quality2 = await bench.createStaff(h, 'quality2', { role: 'quality_officer', orgUnitId: null });
    lead = await bench.createStaff(h, 'lead', { role: 'department_manager', orgUnitId: d1 });
    member = await bench.createStaff(h, 'member', { role: 'reporter', orgUnitId: null });
  }, 120_000);

  afterAll(() => bench.close());

  it('keeps a sentinel event open until an investigation covering it is approved', async () => {
    const id = await sentinelIn(h, member, quality, d1);
    // Asking for the sign-off stays open; the closing itself waits.
    await as(quality).post(`/incidents/${id}/status`).send({ to: 'awaiting_sign_off', note: 'Done.' }).expect(200);
    let revision = (await as(quality2).get(`/incidents/${id}`).expect(200)).body.revision;
    expect((await as(quality2).post(`/incidents/${id}/status`).send({ to: 'closed', revision }).expect(409)).body.code).toBe('investigation_required');
    // An investigation open, then in review: still not.
    const inv = (await as(lead).post('/investigations').send({ incidentIds: [id], title: { en: 'Sentinel fall' }, leadId: lead.id }).expect(201)).body;
    expect(inv).toMatchObject({ sentinel: true });
    const cause = (await as(lead).post(`/investigations/${inv.id}/causes`).send({ text: { en: 'No check of rails' }, classification: 'root' }).expect(201)).body;
    // A sentinel event's actions need their effectiveness checked (actions' settings).
    const rec = (
      await as(lead)
        .post(`/investigations/${inv.id}/recommendations`)
        .send({ text: { en: 'Fit rail sensors' }, strength: 'stronger', causeIds: [cause.id], proposedOwnerId: lead.id, proposedDueOn: new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10) })
        .expect(201)
    ).body;
    const made = (await as(quality).post(`/investigations/${inv.id}/recommendations/${rec.id}/action`).send({ title: { en: 'Fit rail sensors' }, revision: 1 }).expect(201)).body;
    expect(made.action.checkRequired).toBe(true);
    const draft = (
      await as(lead)
        .patch(`/investigations/${inv.id}/report`)
        .send({ summary: { en: 'S' }, findings: { en: 'F' }, conclusions: { en: 'C' }, revision: inv.revision })
        .expect(200)
    ).body;
    const submitted = (await as(lead).post(`/investigations/${inv.id}/report/submit`).send({ revision: draft.revision }).expect(200)).body;
    revision = (await as(quality2).get(`/incidents/${id}`).expect(200)).body.revision;
    expect((await as(quality2).post(`/incidents/${id}/status`).send({ to: 'closed', revision }).expect(409)).body.code).toBe('investigation_required');
    await as(quality).post(`/investigations/${inv.id}/report/approve`).send({ revision: submitted.revision, password }).expect(200);
    // Approved: it closes, by the second sign-off as before.
    expect((await as(quality2).post(`/incidents/${id}/status`).send({ to: 'closed', revision }).expect(200)).body.status).toBe('closed');
  });

  it('leaves a sentinel event’s closing as it was where the client has no investigations module', async () => {
    const wq = await bench.createStaff(without, 'wquality', { role: 'quality_officer', orgUnitId: null });
    const wq2 = await bench.createStaff(without, 'wquality2', { role: 'quality_officer', orgUnitId: null });
    const unit = await bench.createUnit(without, 'department', 'W1', null);
    const id = await sentinelIn(without, wq, wq, unit);
    await as(wq).post(`/incidents/${id}/status`).send({ to: 'awaiting_sign_off', note: 'Done.' }).expect(200);
    const revision = (await as(wq2).get(`/incidents/${id}`).expect(200)).body.revision;
    await as(wq2).post(`/incidents/${id}/status`).send({ to: 'closed', revision }).expect(200);
    await as(wq).get('/investigations').expect(404);
  });

  it('tells the team when it is put on one, 7 days before its due day and once overdue, and managers weekly', async () => {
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
    let inv = (await as(quality).post('/investigations').send({ incidentIds: [incident.id], title: { en: 'Falls' }, leadId: lead.id, memberIds: [member.id] }).expect(201)).body;
    expect(await kindsFor(member.id, inv.id)).toEqual(['investigation_team_added']);
    expect(await kindsFor(quality.id, inv.id)).toEqual([]);
    // In the bell, with the investigation to open.
    const bell = (await as(member).get('/notifications').expect(200)).body.items.find((n: { kind: string }) => n.kind === 'investigation_team_added');
    expect(bell).toMatchObject({ investigation: { id: inv.id }, incident: null, data: { reference: inv.reference } });
    // Due in 3 days: reminded once.
    inv = (await as(quality).patch(`/investigations/${inv.id}`).send({ dueOn: day(3), dueReason: 'Board meets early', revision: inv.revision }).expect(200)).body;
    await check.run(new Date(), [h.id]);
    await check.run(new Date(), [h.id]);
    expect((await kindsFor(member.id, inv.id)).filter((k) => k === 'investigation_due_soon')).toHaveLength(1);
    expect((await kindsFor(lead.id, inv.id)).filter((k) => k === 'investigation_due_soon')).toHaveLength(1);
    // Past its due day: overdue once, and counted in the managers' week.
    await bench.owner.db.update(investigations).set({ dueOn: day(-1) }).where(eq(investigations.id, inv.id));
    await check.run(new Date(), [h.id]);
    await check.run(new Date(), [h.id]);
    expect((await kindsFor(member.id, inv.id)).filter((k) => k === 'investigation_overdue')).toHaveLength(1);
    const digests = await bench.owner.db
      .select({ userId: notifications.userId, data: notifications.data })
      .from(notifications)
      .where(and(eq(notifications.tenantId, h.id), eq(notifications.kind, 'investigations_overdue_digest')));
    // Every holder of investigations.manage over its unit: the Administrator too.
    expect(digests.map((d) => d.userId).sort()).toEqual([quality.id, quality2.id, lead.id, h.adminId].sort());
    expect(digests.every((d) => d.data.overdue === 1)).toBe(true);
  });
});
