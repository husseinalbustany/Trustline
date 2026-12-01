import '../src/env.js';
import { randomBytes, randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { auditLog } from '../src/database/schema.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * Investigations, step 3 (docs/specs/investigations.md, decision 13):
 * recommendations answering the root causes and contributing factors, the
 * weak-actions warning, and actions made through the shared engine with
 * source `investigation`, worked by their owners and the managers.
 */
describe('investigations: recommendations and actions', () => {
  const run = randomBytes(4).toString('hex');
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let other: Hospital;
  let d1: string;
  let quality: Staff;
  let lead: Staff;
  let member: Staff;
  let reader: Staff;
  let nurse: Staff;
  let outsider: Staff;
  let otherQuality: Staff;
  let inv: { id: string; revision: number };
  let root: string;
  let factor: string;
  let unclassified: string;

  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
    patch: (url: string) => http().patch(url).set('Cookie', who.cookie),
    delete: (url: string) => http().delete(url).set('Cookie', who.cookie),
  });
  const day = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
  const audits = async (action: string, id: string) =>
    bench.owner.db.select().from(auditLog).where(and(eq(auditLog.action, action), eq(auditLog.entityId, id)));

  beforeAll(async () => {
    bench = await testBench('invr', run);
    h = await bench.createHospital('main');
    other = await bench.createHospital('other');
    d1 = await bench.createUnit(h, 'department', 'D1', null);
    const d2 = await bench.createUnit(h, 'department', 'D2', null);
    await bench.createRole(h, 'inv_reader', ['investigations.view']);
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    lead = await bench.createStaff(h, 'lead', { role: 'department_manager', orgUnitId: d1 });
    member = await bench.createStaff(h, 'member', { role: 'reporter', orgUnitId: null });
    reader = await bench.createStaff(h, 'reader', { role: 'inv_reader', orgUnitId: d1 });
    nurse = await bench.createStaff(h, 'nurse', { role: 'reporter', orgUnitId: null });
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
      await as(quality)
        .post('/investigations')
        .send({ incidentIds: [incident.id], title: { en: 'Falls' }, leadId: lead.id, memberIds: [member.id] })
        .expect(201)
    ).body;
    const cause = async (text: string, classification: string) =>
      (await as(member).post(`/investigations/${inv.id}/causes`).send({ text: { en: text }, classification }).expect(201)).body.id as string;
    root = await cause('No check of bed rails', 'root');
    factor = await cause('Low light', 'contributing');
    unclassified = await cause('Busy shift', 'none');
  }, 120_000);

  afterAll(() => bench.close());

  it('takes recommendations from the team against root causes and contributing factors, and warns when all are weaker', async () => {
    const url = `/investigations/${inv.id}/recommendations`;
    const body = { text: { en: 'Retrain staff on bed rails' }, strength: 'weaker', causeIds: [root] };
    await http().post(url).send(body).expect(401);
    expect((await as(reader).post(url).send(body).expect(403)).body.code).toBe('not_on_team');
    await as(outsider).post(url).send(body).expect(404);
    await as(otherQuality).post(url).send(body).expect(404);
    await as(member).post(url).send({ ...body, strength: 'strong' }).expect(400);
    await as(member).post(url).send({ ...body, causeIds: [] }).expect(400);
    expect((await as(member).post(url).send({ ...body, causeIds: [unclassified] }).expect(400)).body.code).toBe('unknown_cause');
    expect((await as(member).post(url).send({ ...body, causeIds: [randomUUID()] }).expect(400)).body.code).toBe('unknown_cause');
    expect((await as(member).post(url).send({ ...body, proposedOwnerId: otherQuality.id }).expect(400)).body.code).toBe('unknown_person');
    expect((await as(member).post(url).send({ ...body, proposedDueOn: day(-2) }).expect(400)).body.code).toBe('due_in_past');
    const weak = (await as(member).post(url).send({ ...body, proposedOwnerId: nurse.id, proposedDueOn: day(30) }).expect(201)).body;
    expect(weak).toMatchObject({ revision: 1, weakOnly: true });
    let list = (await as(reader).get(url).expect(200)).body;
    expect(list).toMatchObject({ weakOnly: true, canWrite: false, canMakeActions: false });
    expect(list.items[0]).toMatchObject({ id: weak.id, causeIds: [root], proposedOwner: { id: nurse.id } });
    const strong = (await as(lead).post(url).send({ text: { en: 'Fit bed sensors' }, strength: 'stronger', hierarchy: 'engineering', causeIds: [root, factor] }).expect(201)).body;
    expect(strong.weakOnly).toBe(false);
    // A cause a recommendation answers stays.
    expect((await as(member).delete(`/investigations/${inv.id}/causes/${factor}?revision=1`).expect(409)).body.code).toBe('in_use');
    await as(member).patch(`${url}/${strong.id}`).send({ causeIds: [root], revision: 1 }).expect(200);
    expect((await as(member).patch(`${url}/${strong.id}`).send({ strength: 'weaker', revision: 1 }).expect(409)).body.code).toBe('stale_entry');
    const [changed] = await audits('investigation_recommendation_changed', inv.id);
    expect(changed.changes).toMatchObject({ recommendationId: strong.id, causeIds: { from: [root, factor].sort(), to: [root] } });
    expect((await as(member).delete(`${url}/${strong.id}?revision=2`).expect(200)).body.weakOnly).toBe(true);
    list = (await as(quality).get(url).expect(200)).body;
    expect(list).toMatchObject({ canWrite: true, canMakeActions: true });
    expect(list.items).toHaveLength(1);
    await as(outsider).get(url).expect(404);
  });

  it('makes an action of a recommendation through the engine, for managers only, once', async () => {
    const url = `/investigations/${inv.id}/recommendations`;
    const rec = (await as(member).post(url).send({ text: { en: 'Fix the lights' }, strength: 'intermediate', causeIds: [factor], proposedOwnerId: nurse.id, proposedDueOn: day(20) }).expect(201)).body;
    const make = `${url}/${rec.id}/action`;
    const body = { title: { en: 'Replace ward lights' }, revision: 1 };
    await http().post(make).send(body).expect(401);
    await as(member).post(make).send(body).expect(403);
    await as(outsider).post(make).send(body).expect(404);
    await as(otherQuality).post(make).send(body).expect(404);
    await as(quality).post(make).send({ ...body, extra: true }).expect(400);
    await as(quality).post(`${url}/${randomUUID()}/action`).send(body).expect(404);
    const made = (await as(lead).post(make).send(body).expect(201)).body;
    expect(made.action).toMatchObject({
      sourceType: 'investigation',
      investigationId: inv.id,
      ownerId: nurse.id,
      dueOn: day(20),
      strength: 'intermediate',
      orgUnitId: d1,
      reference: expect.stringMatching(/^ACT-\d{4}-\d{5}$/),
      // Not a sentinel event's: no effectiveness check required.
      checkRequired: false,
    });
    expect((await as(quality).post(make).send({ ...body, revision: 2 }).expect(409)).body.code).toBe('action_made');
    expect((await as(member).delete(`${url}/${rec.id}?revision=2`).expect(409)).body.code).toBe('action_made');
    const list = (await as(reader).get(url).expect(200)).body;
    expect(list.actions).toHaveLength(1);
    expect(list.summary).toMatchObject({ open: 1, overdue: 0, allWeaker: false });
    expect(list.items.find((r: { id: string }) => r.id === rec.id).actionId).toBe(made.action.id);
    const [entry] = await audits('investigation_action_made', inv.id);
    expect(entry.changes).toMatchObject({ recommendationId: rec.id, actionId: made.action.id });
    // A recommendation with no owner or due day needs them given.
    const bare = (await as(member).post(url).send({ text: { en: 'Audit rails weekly' }, strength: 'intermediate', causeIds: [root] }).expect(201)).body;
    expect((await as(quality).post(`${url}/${bare.id}/action`).send(body).expect(400)).body.code).toBe('owner_required');
    expect((await as(quality).post(`${url}/${bare.id}/action`).send({ ...body, ownerId: nurse.id }).expect(400)).body.code).toBe('due_required');
  });

  it('lets the action’s owner and the managers work it, and nobody else see it', async () => {
    const list = (await as(quality).get(`/investigations/${inv.id}/recommendations`).expect(200)).body;
    const action = list.actions[0];
    const url = `/investigations/actions/${action.id}`;
    // Its owner, who does not read the investigation, sees the action and its reference only.
    const seen = (await as(nurse).get(url).expect(200)).body;
    expect(seen.investigation).toEqual({ id: inv.id, reference: expect.any(String) });
    expect(seen.moves).toEqual(['edit', 'complete']);
    expect((await as(reader).get(url).expect(200)).body.investigation.title).toEqual({ en: 'Falls' });
    await as(outsider).get(url).expect(404);
    await as(otherQuality).get(url).expect(404);
    await http().get(url).expect(401);
    await as(nurse).post(`${url}/cancel`).send({ revision: action.revision, reason: 'No' }).expect(403);
    const done = (await as(nurse).post(`${url}/complete`).send({ revision: action.revision, note: 'Lights replaced' }).expect(200)).body;
    expect(done.status).toBe('completed');
    await as(nurse).post(`${url}/verify`).send({ revision: done.revision, outcome: 'effective' }).expect(403);
    expect((await as(lead).post(`${url}/verify`).send({ revision: done.revision, outcome: 'effective' }).expect(200)).body.status).toBe('verified');
  });
});
