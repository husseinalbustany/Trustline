import '../src/env.js';
import { randomBytes } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { emailQueue, notifications, tenants } from '../src/database/schema.js';
import { dayOf, shiftDay } from '../src/i18n/time-zones.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * Quality review 7, decision 1 (docs/specs/actions.md, "The effectiveness
 * check"): after "not effective", an action whose check was required is
 * reopened or followed up (400 `next_required` otherwise); one whose check
 * was not required may end there, and its source's managers are told, by
 * email at once.
 */
describe('actions: quality review 7, nothing next after "not effective"', () => {
  const run = randomBytes(4).toString('hex');
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let other: Hospital;
  let today: string;
  let d1: string;
  let quality: Staff;
  let d1Manager: Staff;
  let nurse: Staff;
  let reporter: Staff;
  let otherQuality: Staff;

  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
  });
  const day = (n: number) => shiftDay(today, n);
  const told = (userId: string, actionId: string) =>
    bench.owner.db
      .select({ id: notifications.id, data: notifications.data })
      .from(notifications)
      .where(and(eq(notifications.userId, userId), eq(notifications.actionId, actionId), sql`${notifications.kind}::text = 'action_not_effective'`));
  const completed = async (made: { id: string; revision: number }) =>
    (await as(nurse).post(`/actions/${made.id}/complete`).send({ revision: made.revision, note: 'Done' }).expect(200)).body as { id: string; revision: number };

  beforeAll(async () => {
    bench = await testBench('aq7', run);
    h = await bench.createHospital('main');
    other = await bench.createHospital('other');
    const [tenant] = await bench.owner.db.select({ timeZone: tenants.timeZone }).from(tenants).where(eq(tenants.id, h.id));
    today = dayOf(new Date(), tenant.timeZone);
    d1 = await bench.createUnit(h, 'department', 'D1', null);
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    d1Manager = await bench.createStaff(h, 'd1manager', { role: 'department_manager', orgUnitId: d1 });
    nurse = await bench.createStaff(h, 'nurse', { role: 'reporter', orgUnitId: d1 });
    reporter = await bench.createStaff(h, 'reporter', { role: 'reporter', orgUnitId: null });
    otherQuality = await bench.createStaff(other, 'quality', { role: 'quality_officer', orgUnitId: null });
  }, 120_000);

  afterAll(() => bench.close());

  it('refuses "nothing next" when the check was required, and takes a reopening or a follow-up', async () => {
    const incident = (
      await as(reporter)
        .post('/incidents')
        .send({ type: 'incident', categoryId: Object.values(h.categories)[0], orgUnitId: d1, occurredAt: new Date(Date.now() - 3_600_000).toISOString(), description: `A fall ${run}.`, harmLevel: 'severe', anonymous: false })
        .expect(201)
    ).body;
    await as(quality).post(`/incidents/${incident.id}/triage`).send({ harmLevel: 'severe', isSentinel: true, ownerUnitId: d1 }).expect(200);
    const add = async () => {
      const page = (await as(quality).get(`/incidents/${incident.id}`).expect(200)).body;
      return (await as(quality).post(`/incidents/${incident.id}/actions`).send({ revision: page.revision, title: { en: 'Fit alarms' }, ownerId: nurse.id, dueOn: day(20), strength: 'stronger' }).expect(201)).body;
    };
    const a = await completed(await add());
    const url = `/actions/${a.id}/verify`;
    await http().post(url).send({ revision: a.revision, outcome: 'not_effective', note: 'Falls went on.' }).expect(401);
    await as(otherQuality).post(url).send({ revision: a.revision, outcome: 'not_effective', note: 'Falls went on.' }).expect(404);
    await as(quality).post(url).send({ revision: a.revision, outcome: 'not_effective', note: 'Falls went on.', next: 'never' }).expect(400);
    for (const next of [undefined, 'nothing']) {
      const refused = await as(quality).post(url).send({ revision: a.revision, outcome: 'not_effective', note: 'Falls went on.', ...(next && { next }) }).expect(400);
      expect(refused.body.code).toBe('next_required');
    }
    // Still awaiting its check: nothing was written.
    expect((await as(quality).get(`/actions/${a.id}`).expect(200)).body).toMatchObject({ status: 'completed', effectiveness: null });
    // Effective needs nothing next.
    const b = await completed(await add());
    await as(quality).post(`/actions/${b.id}/verify`).send({ revision: b.revision, outcome: 'effective' }).expect(200);
    // Reopened, as the decision asks.
    const reopened = (await as(quality).post(url).send({ revision: a.revision, outcome: 'not_effective', note: 'Falls went on.', next: 'reopen' }).expect(200)).body;
    expect(reopened.status).toBe('open');
    expect(await told(d1Manager.id, a.id)).toHaveLength(0);
  });

  it('lets an action whose check was not required end there, and tells its source’s managers by email at once', async () => {
    const make = async () =>
      (
        await as(quality)
          .post('/actions')
          .send({ title: { en: `Label ${run}` }, ownerId: nurse.id, orgUnitId: d1, dueOn: day(10), strength: 'weaker' })
          .expect(201)
      ).body as { id: string; revision: number; checkRequired: boolean };
    const a = await make();
    expect(a.checkRequired).toBe(false);
    const done = await completed(a);
    const checked = (await as(quality).post(`/actions/${a.id}/verify`).send({ revision: done.revision, outcome: 'not_effective', note: 'Nobody read it.', next: 'nothing' }).expect(200)).body;
    expect(checked).toMatchObject({ status: 'verified', effectiveness: 'not_effective' });
    // An improvement idea's managers: actions.manage over its unit. Not the
    // one who checked it, nor its owner.
    const [notice] = await told(d1Manager.id, a.id);
    expect(notice.data).toMatchObject({ reference: expect.stringMatching(/^ACT-/), sourceType: 'standalone' });
    expect(await told(quality.id, a.id)).toHaveLength(0);
    expect(await told(nurse.id, a.id)).toHaveLength(0);
    const queued = await bench.owner.db
      .select({ category: emailQueue.category })
      .from(emailQueue)
      .where(inArray(emailQueue.notificationId, [notice.id]));
    expect(queued).toEqual([{ category: 'immediate' }]);
    // Left out, "nothing next" is the same.
    const b = await make();
    const bDone = await completed(b);
    await as(quality).post(`/actions/${b.id}/verify`).send({ revision: bDone.revision, outcome: 'not_effective', note: 'Ignored.' }).expect(200);
    expect(await told(d1Manager.id, b.id)).toHaveLength(1);
    // Effective tells nobody.
    const c = await make();
    const cDone = await completed(c);
    await as(quality).post(`/actions/${c.id}/verify`).send({ revision: cDone.revision, outcome: 'effective' }).expect(200);
    expect(await told(d1Manager.id, c.id)).toHaveLength(0);
  });
});
