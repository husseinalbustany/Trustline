import '../src/env.js';
import { randomBytes } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { actions, auditLog, tenants } from '../src/database/schema.js';
import { dayOf, shiftDay } from '../src/i18n/time-zones.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * Quality review 7 (docs/specs/actions.md, "Settings"): the effectiveness
 * check becomes required of a record's open actions when the record becomes
 * serious later, audited; and, without the actions module, the live overdue
 * figure counts incidents', investigations' and committees' actions.
 */
describe('actions: the check required later, and the overdue figure without the module', () => {
  const run = randomBytes(4).toString('hex');
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let bare: Hospital; // no actions module
  let today: string;
  let d1: string;
  let quality: Staff;
  let nurse: Staff;
  let reporter: Staff;
  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
  });
  const day = (n: number) => shiftDay(today, n);
  const report = async (hospital: Hospital, unit: string, who: Staff, text: string) =>
    (
      await as(who)
        .post('/incidents')
        .send({ type: 'incident', categoryId: Object.values(hospital.categories)[0], orgUnitId: unit, occurredAt: new Date(Date.now() - 3_600_000).toISOString(), description: `${text} ${run}.`, harmLevel: 'none', anonymous: false })
        .expect(201)
    ).body as { id: string };
  const triage = async (who: Staff, id: string, unit: string, isSentinel: boolean) => {
    const page = (await as(who).get(`/incidents/${id}`).expect(200)).body;
    await as(who).post(`/incidents/${id}/triage`).send({ harmLevel: isSentinel ? 'severe' : 'none', isSentinel, ownerUnitId: unit, revision: page.revision }).expect(200);
  };
  const addAction = async (who: Staff, incidentId: string, owner: Staff) => {
    const page = (await as(who).get(`/incidents/${incidentId}`).expect(200)).body;
    return (await as(who).post(`/incidents/${incidentId}/actions`).send({ revision: page.revision, title: { en: 'Fit alarms' }, ownerId: owner.id, dueOn: day(20), strength: 'intermediate' }).expect(201)).body as { id: string; checkRequired: boolean };
  };
  const required = async (id: string) => (await bench.owner.db.select({ v: actions.checkRequired }).from(actions).where(eq(actions.id, id)))[0].v;
  const audited = (id: string) =>
    bench.owner.db.select({ changes: auditLog.changes, actorId: auditLog.actorId }).from(auditLog).where(and(eq(auditLog.entityId, id), eq(auditLog.action, 'action_check_required')));

  beforeAll(async () => {
    bench = await testBench('acrl', run);
    h = await bench.createHospital('main');
    bare = await bench.createHospital('bare');
    await bench.withoutModules(bare, ['actions']);
    const [tenant] = await bench.owner.db.select({ timeZone: tenants.timeZone }).from(tenants).where(eq(tenants.id, h.id));
    today = dayOf(new Date(), tenant.timeZone);
    d1 = await bench.createUnit(h, 'department', 'D1', null);
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    nurse = await bench.createStaff(h, 'nurse', { role: 'reporter', orgUnitId: d1 });
    reporter = await bench.createStaff(h, 'reporter', { role: 'reporter', orgUnitId: null });
  }, 120_000);

  afterAll(() => bench.close());

  it('requires the check of an incident’s open actions once it is flagged a sentinel event, audited', async () => {
    const incident = await report(h, d1, reporter, 'A fall');
    await triage(quality, incident.id, d1, false);
    const open = await addAction(quality, incident.id, nurse);
    const done = await addAction(quality, incident.id, nurse);
    const doneRow = (await as(nurse).get(`/actions/${done.id}`).expect(200)).body;
    await as(nurse).post(`/actions/${done.id}/complete`).send({ revision: doneRow.revision, note: 'Done' }).expect(200);
    expect(await required(open.id)).toBe(false);
    await triage(quality, incident.id, d1, true);
    expect(await required(open.id)).toBe(true);
    // A completed action keeps what it had.
    expect(await required(done.id)).toBe(false);
    expect(await audited(open.id)).toEqual([{ actorId: quality.id, changes: { reference: expect.stringMatching(/^ACT-/), sourceType: 'incident', sourceId: incident.id, reason: 'incident_sentinel' } }]);
    // Flagged again: nothing more.
    await triage(quality, incident.id, d1, false);
    await triage(quality, incident.id, d1, true);
    expect(await audited(open.id)).toHaveLength(1);
  });

  it('requires it of an incident linked later to a sentinel event’s investigation, and of an investigation that comes to cover one', async () => {
    const sentinel = await report(h, d1, reporter, 'A wrong dose');
    await triage(quality, sentinel.id, d1, true);
    const other = await report(h, d1, reporter, 'A second dose');
    await triage(quality, other.id, d1, false);
    const otherAction = await addAction(quality, other.id, nurse);
    const sentinelInv = (await as(quality).post('/investigations').send({ incidentIds: [sentinel.id], title: { en: 'Doses' }, leadId: quality.id }).expect(201)).body;
    expect(await required(otherAction.id)).toBe(false);
    await as(quality).post(`/investigations/${sentinelInv.id}/incidents`).send({ incidentId: other.id, revision: sentinelInv.revision }).expect(200);
    expect(await required(otherAction.id)).toBe(true);
    expect((await audited(otherAction.id))[0].changes).toMatchObject({ reason: 'linked_to_sentinel_investigation' });

    // An investigation of an incident not yet a sentinel event, with an action.
    const later = await report(h, d1, reporter, 'A third dose');
    await triage(quality, later.id, d1, false);
    const inv = (await as(quality).post('/investigations').send({ incidentIds: [later.id], title: { en: 'Third dose' }, leadId: quality.id }).expect(201)).body;
    const cause = (await as(quality).post(`/investigations/${inv.id}/causes`).send({ text: { en: 'Storage' }, classification: 'root' }).expect(201)).body;
    const rec = (await as(quality).post(`/investigations/${inv.id}/recommendations`).send({ text: { en: 'Separate them' }, strength: 'stronger', causeIds: [cause.id] }).expect(201)).body;
    const made = (await as(quality).post(`/investigations/${inv.id}/recommendations/${rec.id}/action`).send({ title: { en: 'Separate the strengths' }, description: null, ownerId: nurse.id, dueOn: day(30), revision: rec.revision }).expect(201)).body;
    const actionId = (made.action?.id ?? made.actionId ?? made.id) as string;
    expect(await required(actionId)).toBe(false);
    await triage(quality, later.id, d1, true);
    expect(await required(actionId)).toBe(true);
    expect((await audited(actionId))[0].changes).toMatchObject({ sourceType: 'investigation', sourceId: inv.id, reason: 'investigation_sentinel' });
  });

  it('counts an incident’s overdue action in the live figure, without the actions module', async () => {
    const unit = await bench.createUnit(bare, 'department', 'B1', null);
    const q = await bench.createStaff(bare, 'quality', { role: 'quality_officer', orgUnitId: null });
    const n = await bench.createStaff(bare, 'nurse', { role: 'reporter', orgUnitId: unit });
    const incident = await report(bare, unit, q, 'A slip');
    await triage(q, incident.id, unit, false);
    const action = await addAction(q, incident.id, n);
    await bench.owner.db.update(actions).set({ dueOn: day(-3) }).where(eq(actions.id, action.id));
    const summary = (await as(q).get('/risks/summary').expect(200)).body;
    expect(summary.overdueActions).toMatchObject({ count: 1, of: 1 });
  });
});
