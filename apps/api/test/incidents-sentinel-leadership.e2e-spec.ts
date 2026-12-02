import '../src/env.js';
import { randomBytes } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { emailQueue, notifications, tenants, users } from '../src/database/schema.js';
import { TenantDb } from '../src/database/tenant-db.service.js';
import { AccessService } from '../src/identity/access.service.js';
import { dayOf, shiftDay } from '../src/i18n/time-zones.js';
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

  it('L3 (security review 31): never an external reviewer, in their window or not; holders() counts one only within it', async () => {
    const [tenant] = await bench.owner.db.select({ timeZone: tenants.timeZone }).from(tenants).where(eq(tenants.id, h.id));
    const today = dayOf(new Date(), tenant.timeZone);
    const external = async (name: string, from: string, until: string) => {
      const created = await http()
        .post('/users/external')
        .set('Cookie', h.cookie)
        .send({ name: { en: `Surveyor ${name}` }, email: `${name}-${run}@test.invalid`, organization: 'Accreditation body', purpose: 'Survey', from, until, roleId: h.roles.external_reviewer })
        .expect(201);
      const id = created.body.reviewer.id as string;
      // As if they had accepted their invitation.
      await bench.owner.db.update(users).set({ status: 'active' }).where(eq(users.id, id));
      return id;
    };
    const open = await external('open', today, shiftDay(today, 4));
    const notYet = await external('notyet', shiftDay(today, 2), shiftDay(today, 6));
    const past = await external('past', today, shiftDay(today, 4));
    await bench.owner.db.update(users).set({ accessFrom: shiftDay(today, -10), accessUntil: shiftDay(today, -1) }).where(eq(users.id, past));
    const ended = await external('ended', today, shiftDay(today, 4));
    await bench.owner.db.update(users).set({ accessEndedAt: new Date() }).where(eq(users.id, ended));

    // Who holds what, for every notification: only the one in their window, and not as staff.
    const holders = await bench.app.get(TenantDb).withTenant(h.id, (tx) => bench.app.get(AccessService).holders(tx, ['incidents.view'], [d1]));
    const viewers = holders.everywhere('incidents.view');
    expect(viewers.has(open)).toBe(true);
    for (const id of [notYet, past, ended]) {
      expect(viewers.has(id)).toBe(false);
      expect(holders.of('incidents.view', [d1]).has(id)).toBe(false);
    }
    const staff = holders.everywhere('incidents.view', { staffOnly: true });
    expect(staff.has(open)).toBe(false);
    expect(staff.has(director.id)).toBe(true);

    const incident = (
      await as(reporter)
        .post('/incidents')
        .send({ type: 'incident', categoryId: Object.values(h.categories)[0], orgUnitId: d1, occurredAt: new Date(Date.now() - 3_600_000).toISOString(), description: `Another fall ${run}.`, harmLevel: 'severe', anonymous: false })
        .expect(201)
    ).body;
    await as(quality).post(`/incidents/${incident.id}/triage`).send({ harmLevel: 'severe', isSentinel: true, ownerUnitId: d1 }).expect(200);
    expect(await flaggedFor(director.id, incident.id)).toHaveLength(1);
    for (const id of [open, notYet, past, ended]) {
      expect(await flaggedFor(id, incident.id)).toHaveLength(0);
    }
    // No email about it either.
    const mails = await bench.owner.db.select({ category: emailQueue.category }).from(emailQueue).where(inArray(emailQueue.userId, [open, notYet, past, ended]));
    expect(mails).toEqual([]);
  });
});
