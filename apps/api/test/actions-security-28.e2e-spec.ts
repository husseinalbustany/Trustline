import '../src/env.js';
import { randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { tenants } from '../src/database/schema.js';
import { dayOf, shiftDay } from '../src/i18n/time-zones.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * Security review 28 on the actions engine:
 * - H1: an investigation's lead manages its actions only by a manage right,
 *   on the tracker's routes as on the investigation's;
 * - L1: an action's unit moves only within the caller's reach (or, for a
 *   sourced action, to its source's unit);
 * - L2: while suspended, only completing goes through.
 */
describe('actions: security review 28', () => {
  const run = randomBytes(4).toString('hex');
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let today: string;
  let d1: string;
  let d2: string;
  let quality: Staff;
  let d1Manager: Staff;
  let lead: Staff;
  let nurse: Staff;
  let reporter: Staff;

  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
    patch: (url: string) => http().patch(url).set('Cookie', who.cookie),
  });
  const day = (n: number) => shiftDay(today, n);
  const report = async (who: Staff, hospital: Hospital, unit: string) =>
    (
      await as(who)
        .post('/incidents')
        .send({
          type: 'incident',
          categoryId: Object.values(hospital.categories)[0],
          orgUnitId: unit,
          occurredAt: new Date(Date.now() - 3_600_000).toISOString(),
          description: `A fall ${run}.`,
          harmLevel: 'moderate',
          anonymous: false,
        })
        .expect(201)
    ).body as { id: string };
  const incidentAction = async (by: Staff, incidentId: string, ownerId: string, orgUnitId?: string) => {
    const page = (await as(by).get(`/incidents/${incidentId}`).expect(200)).body;
    return (
      await as(by)
        .post(`/incidents/${incidentId}/actions`)
        .send({ revision: page.revision, title: { en: 'Fit bed alarms' }, ownerId, dueOn: day(20), strength: 'stronger', ...(orgUnitId && { orgUnitId }) })
        .expect(201)
    ).body as { id: string; revision: number };
  };

  beforeAll(async () => {
    bench = await testBench('sr28a', run);
    h = await bench.createHospital('main');
    const [tenant] = await bench.owner.db.select({ timeZone: tenants.timeZone }).from(tenants).where(eq(tenants.id, h.id));
    today = dayOf(new Date(), tenant.timeZone);
    d1 = await bench.createUnit(h, 'department', 'D1', null);
    d2 = await bench.createUnit(h, 'department', 'D2', null);
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    d1Manager = await bench.createStaff(h, 'd1manager', { role: 'department_manager', orgUnitId: d1 });
    // A lead with no manage right at all.
    lead = await bench.createStaff(h, 'lead', { role: 'reporter', orgUnitId: d1 });
    nurse = await bench.createStaff(h, 'nurse', { role: 'reporter', orgUnitId: null });
    reporter = await bench.createStaff(h, 'reporter', { role: 'reporter', orgUnitId: null });
  }, 120_000);

  afterAll(() => bench.close());

  it('H1: an investigation’s lead without a manage right manages none of its actions, on either route', async () => {
    const incident = await report(reporter, h, d1);
    const inv = (await as(quality).post('/investigations').send({ incidentIds: [incident.id], title: { en: 'Falls' }, leadId: lead.id }).expect(201)).body;
    const cause = (await as(lead).post(`/investigations/${inv.id}/causes`).send({ text: { en: 'No check of bed rails' }, classification: 'root' }).expect(201)).body.id;
    const rec = (
      await as(lead)
        .post(`/investigations/${inv.id}/recommendations`)
        .send({ text: { en: 'Fit bed sensors' }, strength: 'stronger', hierarchy: 'engineering', causeIds: [cause], proposedOwnerId: nurse.id, proposedDueOn: day(20) })
        .expect(201)
    ).body;
    // The lead makes no action of it; the Quality officer does.
    await as(lead).post(`/investigations/${inv.id}/recommendations/${rec.id}/action`).send({ title: { en: 'Fit bed sensors' }, revision: rec.revision }).expect(403);
    const made = (await as(quality).post(`/investigations/${inv.id}/recommendations/${rec.id}/action`).send({ title: { en: 'Fit bed sensors' }, revision: rec.revision }).expect(201)).body.action;
    for (const base of ['/actions', '/investigations/actions']) {
      const seen = (await as(lead).get(`${base}/${made.id}`).expect(200)).body;
      expect(seen.moves).toEqual([]);
      expect(seen.editable).toBeNull();
      await as(lead).patch(`${base}/${made.id}`).send({ revision: seen.revision, title: { en: 'Something else' } }).expect(403);
      await as(lead).patch(`${base}/${made.id}`).send({ revision: seen.revision, ownerId: lead.id }).expect(403);
      await as(lead).post(`${base}/${made.id}/cancel`).send({ revision: seen.revision, reason: 'Not needed' }).expect(403);
    }
    // Completed by its owner: the lead checks nothing either.
    let a = (await as(nurse).post(`/actions/${made.id}/complete`).send({ revision: made.revision, note: 'Fitted' }).expect(200)).body;
    for (const base of ['/actions', '/investigations/actions']) {
      await as(lead).post(`${base}/${made.id}/verify`).send({ revision: a.revision, outcome: 'effective' }).expect(403);
      await as(lead).post(`${base}/${made.id}/reopen`).send({ revision: a.revision, reason: 'Again' }).expect(403);
    }
    // Whoever manages investigations over its unit still does.
    a = (await as(d1Manager).post(`/actions/${made.id}/verify`).send({ revision: a.revision, outcome: 'effective' }).expect(200)).body;
    expect(a.status).toBe('verified');
  });

  it('L1: a standalone action moves only into a unit the caller manages actions over', async () => {
    const made = (
      await as(d1Manager).post('/actions').send({ title: { en: 'Label the cupboards' }, ownerId: nurse.id, orgUnitId: d1, dueOn: day(10), strength: 'weaker' }).expect(201)
    ).body;
    expect((await as(d1Manager).patch(`/actions/${made.id}`).send({ revision: made.revision, orgUnitId: d2 }).expect(403)).body.code).toBe('unit_out_of_reach');
    expect((await as(d1Manager).patch(`/actions/${made.id}`).send({ revision: made.revision, orgUnitId: null }).expect(403)).body.code).toBe('unit_out_of_reach');
    // Still D1's, unchanged.
    expect((await as(d1Manager).get(`/actions/${made.id}`).expect(200)).body).toMatchObject({ orgUnitId: d1, revision: made.revision });
    // The Quality officer, over the whole organization, moves it.
    expect((await as(quality).patch(`/actions/${made.id}`).send({ revision: made.revision, orgUnitId: d2 }).expect(200)).body.orgUnitId).toBe(d2);
  });

  it('L1: a sourced action moves to its source’s unit, or a unit the caller manages actions over', async () => {
    // A D1 risk owned by a reporter, who manages its actions as its owner
    // and holds no `actions.manage` anywhere.
    const owner = await bench.createStaff(h, 'riskowner', { role: 'reporter', orgUnitId: d1 });
    const settings = (await as(quality).get('/risks/settings').expect(200)).body;
    const risk = (
      await as(quality)
        .post('/risks')
        .send({
          orgUnitId: d1,
          categoryId: settings.categories[0].id,
          title: { en: `Rails ${run}` },
          cause: { en: 'A cause naming nobody.' },
          event: { en: 'An event.' },
          consequence: { en: 'A consequence.' },
          ownerId: owner.id,
          inherent: { likelihood: 3, impact: 3 },
          current: { likelihood: 2, impact: 2 },
        })
        .expect(201)
    ).body;
    // Made by the Quality officer for D2.
    const made = (
      await as(quality)
        .post(`/risks/${risk.id}/actions`)
        .send({ revision: risk.revision, title: { en: 'Fit guards' }, ownerId: nurse.id, orgUnitId: d2, dueOn: day(10), strength: 'stronger' })
        .expect(201)
    ).body;
    // Its owner brings it back to the risk's unit…
    const back = (await as(owner).patch(`/actions/${made.id}`).send({ revision: made.revision, orgUnitId: d1 }).expect(200)).body;
    expect(back.orgUnitId).toBe(d1);
    // …but sends it to no other unit, nor to the whole organization.
    expect((await as(owner).patch(`/actions/${made.id}`).send({ revision: back.revision, orgUnitId: d2 }).expect(403)).body.code).toBe('unit_out_of_reach');
    expect((await as(owner).patch(`/actions/${made.id}`).send({ revision: back.revision, orgUnitId: null }).expect(403)).body.code).toBe('unit_out_of_reach');
    // On the incidents' route too, the Quality officer (actions over the
    // whole organization) moves an incident's action anywhere.
    const incident = await report(reporter, h, d1);
    const onIncident = await incidentAction(quality, incident.id, nurse.id, d1);
    await as(quality).patch(`/incidents/actions/${onIncident.id}`).send({ revision: onIncident.revision, orgUnitId: d2 }).expect(200);
  });

  it('L2: while suspended, an action is only completed', async () => {
    const s = await bench.createHospital('susp');
    const sUnit = await bench.createUnit(s, 'department', 'W', null);
    const sQuality = await bench.createStaff(s, 'quality', { role: 'quality_officer', orgUnitId: null });
    const sNurse = await bench.createStaff(s, 'nurse', { role: 'reporter', orgUnitId: null });
    const incident = await report(sNurse, s, sUnit);
    const open = await incidentAction(sQuality, incident.id, sNurse.id);
    const toCheck = await incidentAction(sQuality, incident.id, sNurse.id);
    const completed = (await as(sNurse).post(`/incidents/actions/${toCheck.id}/complete`).send({ revision: toCheck.revision, note: 'Done' }).expect(200)).body;
    await http().patch(`/platform/tenants/${s.id}/subscription`).set('Cookie', bench.platform).send({ status: 'suspended' }).expect(200);
    const refused = async (req: ReturnType<ReturnType<typeof as>['post']>) => expect((await req.expect(403)).body.code).toBe('subscription_suspended');
    const base = `/incidents/actions`;
    await refused(as(sQuality).patch(`${base}/${open.id}`).send({ revision: open.revision, title: { en: 'Other' } }));
    await refused(as(sNurse).patch(`${base}/${open.id}`).send({ revision: open.revision, status: 'in_progress' }));
    await refused(as(sQuality).post(`${base}/${open.id}/cancel`).send({ revision: open.revision, reason: 'No' }));
    await refused(as(sQuality).post(`${base}/${completed.id}/verify`).send({ revision: completed.revision, outcome: 'effective' }));
    await refused(as(sQuality).post(`${base}/${completed.id}/reopen`).send({ revision: completed.revision, reason: 'Again' }));
    // Completing still goes through.
    expect((await as(sNurse).post(`${base}/${open.id}/complete`).send({ revision: open.revision, note: 'Done' }).expect(200)).body.status).toBe('completed');
    // It makes a hospital of its own to suspend.
  }, 60_000);
});
