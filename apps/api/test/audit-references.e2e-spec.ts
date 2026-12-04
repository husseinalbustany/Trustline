import '../src/env.js';
import { randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { tenants } from '../src/database/schema.js';
import { dayOf, shiftDay } from '../src/i18n/time-zones.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * Quality review 8, should-fix 3: the audit trail found by an
 * investigation's, a risk's, an action's or a committee meeting's reference
 * (INV-, RSK-, ACT-, CMT-), as by an incident's or a document's; each entry
 * labelled with it. Only the caller's own client's records.
 */
describe('the audit trail by reference', () => {
  const run = randomBytes(4).toString('hex');
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let other: Hospital;
  let today: string;
  let d1: string;
  let quality: Staff;
  let lead: Staff;
  let reporter: Staff;

  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
  });
  type Entry = { action: string; entity: { type: string; id: string; label: string | null; canOpen: boolean } };
  const entries = async (who: { cookie: string }, reference: string) =>
    (await as(who).get(`/audit/entries?reference=${encodeURIComponent(reference)}`).expect(200)).body.items as Entry[];

  beforeAll(async () => {
    bench = await testBench('audref', run);
    h = await bench.createHospital('main');
    other = await bench.createHospital('other');
    const [tenant] = await bench.owner.db.select({ timeZone: tenants.timeZone }).from(tenants).where(eq(tenants.id, h.id));
    today = dayOf(new Date(), tenant.timeZone);
    d1 = await bench.createUnit(h, 'department', 'D1', null);
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    lead = await bench.createStaff(h, 'lead', { role: 'department_manager', orgUnitId: d1 });
    reporter = await bench.createStaff(h, 'reporter', { role: 'reporter', orgUnitId: null });
  }, 120_000);

  afterAll(() => bench.close());

  it('finds an action’s, a risk’s, an investigation’s and a committee meeting’s entries by reference, in any case', async () => {
    const action = (
      await as(quality)
        .post('/actions')
        .send({ title: { en: `Label ${run}` }, ownerId: reporter.id, orgUnitId: d1, dueOn: shiftDay(today, 10), strength: 'weaker' })
        .expect(201)
    ).body;
    const settings = (await as(quality).get('/risks/settings').expect(200)).body;
    const risk = (
      await as(quality)
        .post('/risks')
        .send({
          orgUnitId: d1,
          categoryId: settings.categories[0].id,
          title: { en: `Rails ${run}` },
          cause: { en: 'A cause.' },
          event: { en: 'An event.' },
          consequence: { en: 'A consequence.' },
          ownerId: lead.id,
          inherent: { likelihood: 3, impact: 3 },
          current: { likelihood: 2, impact: 2 },
        })
        .expect(201)
    ).body;
    const incident = (
      await as(reporter)
        .post('/incidents')
        .send({ type: 'incident', categoryId: Object.values(h.categories)[0], orgUnitId: d1, occurredAt: new Date(Date.now() - 3_600_000).toISOString(), description: `A fall ${run}.`, harmLevel: 'moderate', anonymous: false })
        .expect(201)
    ).body;
    const investigation = (await as(lead).post('/investigations').send({ incidentIds: [incident.id], title: { en: 'Falls' }, leadId: lead.id }).expect(201)).body;
    const committeeId = (
      await as(h)
        .post('/committees')
        .send({ code: `aud_${run}`, name: { en: 'Quality committee' }, chairRoleId: h.roles.quality_officer })
        .expect(201)
    ).body.id as string;
    const meeting = (await as(quality).post(`/committees/${committeeId}/meetings`).send({ meetingOn: shiftDay(today, 7) }).expect(201)).body;
    for (const [record, type, kind] of [
      [action, 'action', 'action_created'],
      [risk, 'risk', 'risk_created'],
      [investigation, 'investigation', 'investigation_opened'],
      [meeting, 'committee_meeting', 'committee_meeting_planned'],
    ] as const) {
      const reference = (record as { reference: string }).reference;
      expect(reference).toMatch(/^(ACT|RSK|INV|CMT)-\d{4}-\d{5,}$/);
      const found = await entries(h, reference.toLowerCase());
      expect(found.length).toBeGreaterThan(0);
      expect(found.every((e) => e.entity.type === type && e.entity.id === (record as { id: string }).id && e.entity.label === reference)).toBe(true);
      expect(found.map((e) => e.action)).toContain(kind);
      // Another client: never this client's record, whatever it numbers its own.
      expect((await entries(other, reference)).every((e) => e.entity.id !== (record as { id: string }).id)).toBe(true);
    }
    // Nothing for a reference that names nothing; 401 without a session.
    expect(await entries(h, 'ACT-1999-99999')).toEqual([]);
    await http().get(`/audit/entries?reference=${action.reference}`).expect(401);
  });

  it('finds a third-party provider’s entries by its TPP- reference, labelled with it (security review 35, I2)', async () => {
    await bench.withoutModules(h, []);
    const created = (
      await as(quality)
        .post('/providers')
        .send({ name: { en: `Processor ${run}` }, services: { en: 'Settles payments.' }, accountData: 'handles', ownerId: reporter.id })
        .expect(201)
    ).body as { id: string; reference: string; revision: number };
    await http().patch(`/providers/${created.id}`).set('Cookie', quality.cookie).send({ accountData: 'could_affect', revision: created.revision }).expect(200);
    expect(created.reference).toMatch(/^TPP-\d{4}-\d{5,}$/);
    const found = await entries(h, created.reference.toLowerCase());
    expect(found.map((e) => e.action)).toEqual(expect.arrayContaining(['provider_created', 'provider_updated']));
    expect(found.every((e) => e.entity.type === 'provider' && e.entity.id === created.id && e.entity.label === created.reference)).toBe(true);
    // Labelled in the trail by area too.
    const all = (await as(h).get('/audit/entries?area=providers').expect(200)).body.items as Entry[];
    expect(all.some((e) => e.entity.id === created.id)).toBe(true);
    expect(all.filter((e) => e.entity.id === created.id).every((e) => e.entity.label === created.reference)).toBe(true);
    // Never another client's.
    expect((await entries(other, created.reference)).every((e) => e.entity.id !== created.id)).toBe(true);
    await http().get(`/audit/entries?reference=${created.reference}`).expect(401);
  });
});
