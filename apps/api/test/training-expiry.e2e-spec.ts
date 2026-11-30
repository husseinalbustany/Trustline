import '../src/env.js';
import { randomBytes } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { notifications, trainingAssignments, trainingRecords, trainingSessions } from '../src/database/schema.js';
import { TrainingCheck } from '../src/training/training-check.service.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * Quality review 5 (T3, T13): a record about to expire is renewed, due on
 * its expiry day; one that lapsed is expired at once, never "due" again;
 * the person is told 60, 30 and 7 days before and when it lapses; those
 * who manage training are told each week of what is overdue past the
 * escalation days; the course's renewal window comes from the settings;
 * and signing closes two hours after a session's end.
 */
describe('training: expiry, renewal and escalation', () => {
  const run = randomBytes(4).toString('hex');
  const password = `hospital-pass-${run}`;
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let quality: Staff;
  let soon: Staff;
  let lapsed: Staff;
  let trainer: Staff;
  let check: TrainingCheck;
  let course: { id: string; renewBeforeDays: number };

  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
    put: (url: string) => http().put(url).set('Cookie', who.cookie),
    patch: (url: string) => http().patch(url).set('Cookie', who.cookie),
  });
  const day = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
  const openOf = async (userId: string) =>
    (await bench.owner.db.select().from(trainingAssignments).where(and(eq(trainingAssignments.userId, userId), eq(trainingAssignments.courseId, course.id)))).filter(
      (a) => a.status === 'open',
    );
  const kindsFor = async (userId: string) =>
    (await bench.owner.db.select().from(notifications).where(eq(notifications.userId, userId))).map((n) => n.kind).sort();

  beforeAll(async () => {
    bench = await testBench('trex', run);
    h = await bench.createHospital('main');
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    soon = await bench.createStaff(h, 'soon', { role: 'reporter', orgUnitId: null });
    lapsed = await bench.createStaff(h, 'lapsed', { role: 'reporter', orgUnitId: null });
    trainer = await bench.createStaff(h, 'trainer', { role: 'reporter', orgUnitId: null });
    check = bench.app.get(TrainingCheck);
    // The renewal window and the escalation from the settings.
    const settings = (await as(quality).get('/training/settings').expect(200)).body;
    await as(quality).patch('/training/settings').send({ renewBeforeDays: 45, escalateAfterDays: 1, revision: settings.revision }).expect(200);
    const made = (
      await as(quality)
        .post('/training/courses')
        .send({ code: 'BLS-EX', name: { en: 'Life support' }, delivery: 'classroom', ownerId: quality.id, ownerUnitId: null, durationMinutes: 60, renewalMonths: 12, locales: ['en'] })
        .expect(201)
    ).body;
    expect(made.renewBeforeDays).toBe(45);
    const draft = (await as(quality).put(`/training/courses/${made.id}/versions/draft`).send({ content: [{ heading: null, text: { en: 'Text.' } }], revision: made.revision }).expect(200)).body;
    course = (await as(quality).post(`/training/courses/${made.id}/versions/draft/publish`).send({ retrainingNeeded: false, password, revision: draft.revision }).expect(200)).body;
    await as(quality).post('/training/requirements').send({ courseId: course.id, orgUnitId: null, kind: 'mandatory' }).expect(201);
    await check.run(new Date(), [h.id]);
    // Both trained elsewhere a while ago: one expires in 20 days, one in 5.
    for (const [who, expiresIn] of [[soon, 20], [lapsed, 5]] as const) {
      await as(quality)
        .post('/training/records/external')
        .send({ userId: who.id, courseId: course.id, completedOn: day(-300), expiresOn: day(expiresIn), issuer: 'An outside body', number: `N-${who.name}`, password })
        .expect(201);
      expect(await openOf(who.id)).toEqual([]);
    }
    // Time passes for one of them: their record lapsed yesterday.
    await bench.owner.db.update(trainingRecords).set({ expiresOn: day(-1) }).where(eq(trainingRecords.userId, lapsed.id));
  }, 120_000);

  afterAll(() => bench.close());

  it('renews before expiry, due on the expiry day; a lapsed record is expired at once; each is told; managers each week', async () => {
    await check.run(new Date(), [h.id]);
    await check.run(new Date(), [h.id]);
    const [renewal] = await openOf(soon.id);
    expect(renewal).toMatchObject({ reasons: ['renewal'], dueOn: day(20) });
    const mine = (await as(soon).get('/training/me').expect(200)).body.items.find((a: { id: string }) => a.id === renewal.id);
    expect(mine.state).toBe('due');
    const [gone] = await openOf(lapsed.id);
    expect(gone).toMatchObject({ reasons: ['renewal'], dueOn: day(-1) });
    expect((await as(lapsed).get('/training/me').expect(200)).body.items.find((a: { id: string }) => a.id === gone.id).state).toBe('expired');
    const listed = (await as(quality).get(`/training/assignments?courseId=${course.id}&state=expired`).expect(200)).body.items;
    expect(listed.map((a: { userId: string }) => a.userId)).toEqual([lapsed.id]);
    // Told: 30 days before (not 60, being 20 away), and the lapsed one once.
    expect(await kindsFor(soon.id)).toEqual(['training_assigned', 'training_assigned', 'training_expiring'].sort());
    const [expiring] = await bench.owner.db.select().from(notifications).where(and(eq(notifications.userId, soon.id), eq(notifications.kind, 'training_expiring')));
    expect(expiring.data).toMatchObject({ code: 'BLS-EX', days: 30, dueOn: day(20) });
    expect((await kindsFor(lapsed.id)).filter((k) => k === 'training_expired')).toHaveLength(1);
    expect((await kindsFor(lapsed.id)).filter((k) => k === 'training_overdue')).toHaveLength(0);
    // Each week, to those who manage training over the person's unit.
    const digests = await bench.owner.db.select().from(notifications).where(eq(notifications.kind, 'training_overdue_digest'));
    const mineDigest = digests.filter((d) => d.tenantId === h.id);
    expect(mineDigest.map((d) => d.userId).sort()).toEqual([quality.id, h.adminId].sort());
    expect(mineDigest[0].data).toMatchObject({ overdue: 1, days: 1 });
  });

  it('closes signing two hours after a session ends', async () => {
    let session = (
      await as(quality)
        .post('/training/sessions')
        .send({
          courseId: course.id,
          orgUnitId: null,
          startsAt: new Date(Date.now() - 10 * 60_000).toISOString(),
          endsAt: new Date(Date.now() + 50 * 60_000).toISOString(),
          place: { en: 'Room' },
          locale: 'en',
          trainerIds: [trainer.id],
        })
        .expect(201)
    ).body;
    session = (await as(quality).put(`/training/sessions/${session.id}/people`).send({ add: [soon.id], revision: session.revision }).expect(200)).body;
    session = (await as(trainer).post(`/training/sessions/${session.id}/signing/open`).send({ revision: session.revision }).expect(200)).body;
    // It ended three hours ago.
    await bench.owner.db
      .update(trainingSessions)
      .set({ startsAt: new Date(Date.now() - 4 * 3_600_000), endsAt: new Date(Date.now() - 3 * 3_600_000) })
      .where(eq(trainingSessions.id, session.id));
    await check.run(new Date(), [h.id]);
    const view = (await as(trainer).get(`/training/sessions/${session.id}`).expect(200)).body;
    expect(view.signingClosedAt).not.toBeNull();
    expect((await as(soon).post(`/training/sessions/${session.id}/attendance`).send({ password }).expect(409)).body.code).toBe('too_late');
  });
});
