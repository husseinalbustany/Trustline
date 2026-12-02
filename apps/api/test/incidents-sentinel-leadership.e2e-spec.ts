import '../src/env.js';
import { randomBytes } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { emailQueue, notifications } from '../src/database/schema.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * Quality review 8, decision 4: leadership is alerted to every sentinel
 * event. Whoever views incidents for the whole organization (the medical
 * director's role, as the guide sets it) is told when an incident is made a
 * sentinel event, once, and by email at once; a viewer of another unit is
 * not.
 */
describe('incidents: sentinel events reach leadership', () => {
  const run = randomBytes(4).toString('hex');
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let other: Hospital;
  let d1: string;
  let quality: Staff;
  let director: Staff;
  let d2Viewer: Staff;
  let reporter: Staff;
  let otherDirector: Staff;
  let quality2: Staff;

  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
  });
  const flaggedFor = (userId: string, incidentId: string) =>
    bench.owner.db
      .select({ id: notifications.id })
      .from(notifications)
      .where(and(eq(notifications.userId, userId), eq(notifications.incidentId, incidentId), sql`${notifications.kind}::text = 'sentinel_flagged'`));

  beforeAll(async () => {
    bench = await testBench('sentl', run);
    h = await bench.createHospital('main');
    other = await bench.createHospital('other');
    d1 = await bench.createUnit(h, 'department', 'D1', null);
    const d2 = await bench.createUnit(h, 'department', 'D2', null);
    await bench.createRole(h, 'med_director', ['incidents.view']);
    await bench.createRole(other, 'med_director', ['incidents.view']);
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    director = await bench.createStaff(h, 'director', { role: 'med_director', orgUnitId: null });
    d2Viewer = await bench.createStaff(h, 'd2viewer', { role: 'med_director', orgUnitId: d2 });
    reporter = await bench.createStaff(h, 'reporter', { role: 'reporter', orgUnitId: null });
    otherDirector = await bench.createStaff(other, 'director', { role: 'med_director', orgUnitId: null });
    quality2 = await bench.createStaff(h, 'quality2', { role: 'quality_officer', orgUnitId: null });
  }, 120_000);

  afterAll(() => bench.close());

  it('tells the whole organization’s viewers once, by email at once, and nobody of another unit or client', async () => {
    const incident = (
      await as(reporter)
        .post('/incidents')
        .send({ type: 'incident', categoryId: Object.values(h.categories)[0], orgUnitId: d1, occurredAt: new Date(Date.now() - 3_600_000).toISOString(), description: `A fall ${run}.`, harmLevel: 'severe', anonymous: false })
        .expect(201)
    ).body;
    // Not before it is a sentinel event.
    expect(await flaggedFor(director.id, incident.id)).toHaveLength(0);
    await as(quality).post(`/incidents/${incident.id}/triage`).send({ harmLevel: 'severe', isSentinel: true, ownerUnitId: d1 }).expect(200);
    const [told] = await flaggedFor(director.id, incident.id);
    expect(told).toBeDefined();
    const queued = await bench.owner.db.select({ category: emailQueue.category }).from(emailQueue).where(inArray(emailQueue.notificationId, [told.id]));
    expect(queued).toEqual([{ category: 'immediate' }]);
    // The director reads it in full.
    await as(director).get(`/incidents/${incident.id}`).expect(200);
    // Once, however many groups a person is in: a second Quality officer signs off, triages and views everywhere.
    expect(await flaggedFor(director.id, incident.id)).toHaveLength(1);
    expect(await flaggedFor(quality2.id, incident.id)).toHaveLength(1);
    // Not a viewer of another unit, nor another client's, nor who flagged it.
    expect(await flaggedFor(d2Viewer.id, incident.id)).toHaveLength(0);
    expect(await flaggedFor(otherDirector.id, incident.id)).toHaveLength(0);
    expect(await flaggedFor(quality.id, incident.id)).toHaveLength(0);
  });
});
