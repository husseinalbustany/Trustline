import '../src/env.js';
import { randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * An external reviewer reads only (decision of 3 Dec): never assigned an
 * incident, never a document's or a risk's owner. 400
 * `external_reviewer_not_assignable`; a member of staff still can be.
 */
describe('an external reviewer is never assigned or made an owner', () => {
  const run = randomBytes(4).toString('hex');
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let quality: Staff;
  let nurse: Staff;
  let reviewer: Staff;
  let unit: string;

  beforeAll(async () => {
    bench = await testBench('extrev', run);
    h = await bench.createHospital('main');
    unit = await bench.createUnit(h, 'department', 'D1', null);
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    nurse = await bench.createStaff(h, 'nurse', { role: 'reporter', orgUnitId: unit });
    reviewer = await bench.createStaff(h, 'reviewer', { role: 'external_reviewer', orgUnitId: null });
    await bench.owner.db.execute(
      sql`update users set kind = 'external_reviewer', access_from = current_date - 1, access_until = current_date + 3 where id = ${reviewer.id}`,
    );
  }, 120_000);

  afterAll(() => bench?.close());

  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
  });

  it('refuses one as the assignee at triage', async () => {
    const incident = (
      await as(nurse)
        .post('/incidents')
        .send({ type: 'incident', categoryId: Object.values(h.categories)[0], orgUnitId: unit, occurredAt: new Date(Date.now() - 3_600_000).toISOString(), description: `A fall ${run}.`, harmLevel: 'moderate', anonymous: false })
        .expect(201)
    ).body;
    const triage = (assignedTo: string) => as(quality).post(`/incidents/${incident.id}/triage`).send({ harmLevel: 'moderate', isSentinel: false, ownerUnitId: unit, assignedTo });
    expect((await triage(reviewer.id).expect(400)).body.code).toBe('external_reviewer_not_assignable');
    await triage(nurse.id).expect(200);
  });

  it('refuses one as a risk’s owner', async () => {
    const settings = (await as(quality).get('/risks/settings').expect(200)).body;
    const risk = (ownerId: string) =>
      as(quality)
        .post('/risks')
        .send({
          orgUnitId: unit,
          categoryId: settings.categories[0].id,
          title: { en: `Falls ${run}` },
          cause: { en: 'A cause.' },
          event: { en: 'An event.' },
          consequence: { en: 'A consequence.' },
          ownerId,
          inherent: { likelihood: 3, impact: 3 },
          current: { likelihood: 2, impact: 2 },
        });
    expect((await risk(reviewer.id).expect(400)).body.code).toBe('external_reviewer_not_assignable');
    await risk(nurse.id).expect(201);
  });

  it('refuses one as a document’s owner', async () => {
    const types = (await as(quality).get('/policies/types').expect(200)).body as { id: string }[];
    const categories = (await as(quality).get('/policies/categories').expect(200)).body as { id: string }[];
    const document = (ownerId: string) =>
      as(quality)
        .post('/policies/documents')
        .send({ typeId: types[0].id, categoryId: categories[0].id, title: { en: `Handling a spill ${run}` }, ownerId, ownerUnitId: unit });
    expect((await document(reviewer.id).expect(400)).body.code).toBe('external_reviewer_not_assignable');
    await document(nurse.id).expect(201);
  });
});
