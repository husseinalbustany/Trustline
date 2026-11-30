import '../src/env.js';
import { randomBytes } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { auditLog, trainingAttendance, trainingSessionPeople, users } from '../src/database/schema.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * Security review 26, the training sessions' items: a trainer's shared
 * tablet cannot lock anyone out (3 wrong tries a person in 10 minutes,
 * counted even for requests at once), says nothing of anyone's account,
 * and the failure entries name the tablet's holder; a held session's list
 * and attendance are fixed in the database; signing and sign-off stay
 * open while the subscription is suspended (decision 21).
 */
describe('training: security review 26, sessions', () => {
  const run = randomBytes(4).toString('hex');
  const password = `hospital-pass-${run}`;
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let quality: Staff;
  let trainer: Staff;
  let people: Staff[];
  let session: { id: string; revision: number };

  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
    put: (url: string) => http().put(url).set('Cookie', who.cookie),
  });
  const fresh = async () => (session = (await as(trainer).get(`/training/sessions/${session.id}`).expect(200)).body);

  beforeAll(async () => {
    bench = await testBench('trs26', run);
    h = await bench.createHospital('main');
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    trainer = await bench.createStaff(h, 'trainer', { role: 'reporter', orgUnitId: null });
    people = [];
    for (let i = 1; i <= 5; i += 1) people.push(await bench.createStaff(h, `p${i}`, { role: 'reporter', orgUnitId: null }));
    const made = (
      await as(quality)
        .post('/training/courses')
        .send({ code: 'S26-01', name: { en: 'Course' }, delivery: 'classroom', ownerId: quality.id, ownerUnitId: null, durationMinutes: 60, locales: ['en'] })
        .expect(201)
    ).body;
    const draft = (await as(quality).put(`/training/courses/${made.id}/versions/draft`).send({ content: [{ heading: null, text: { en: 'Text.' } }], revision: made.revision }).expect(200)).body;
    await as(quality).post(`/training/courses/${made.id}/versions/draft/publish`).send({ retrainingNeeded: false, password, revision: draft.revision }).expect(200);
    session = (
      await as(quality)
        .post('/training/sessions')
        .send({
          courseId: made.id,
          orgUnitId: null,
          startsAt: new Date(Date.now() - 10 * 60_000).toISOString(),
          endsAt: new Date(Date.now() + 50 * 60_000).toISOString(),
          place: { en: 'Room' },
          locale: 'en',
          trainerIds: [trainer.id],
        })
        .expect(201)
    ).body;
    session = (await as(quality).put(`/training/sessions/${session.id}/people`).send({ add: people.map((p) => p.id), revision: session.revision }).expect(200)).body;
    session = (await as(trainer).post(`/training/sessions/${session.id}/signing/open`).send({ revision: session.revision }).expect(200)).body;
  }, 120_000);

  afterAll(() => bench.close());

  const onTablet = (who: Staff, pw: string) => as(trainer).post(`/training/sessions/${session.id}/attendance`).send({ userId: who.id, password: pw });

  it('item 1: at most 3 wrong tries a person on a tablet, and the failures name the tablet’s holder', async () => {
    const [p1] = people;
    for (let i = 0; i < 3; i += 1) expect((await onTablet(p1, `wrong-${i}`).expect(401)).body.code).toBe('wrong_password');
    expect((await onTablet(p1, password).expect(429)).body.code).toBe('too_many_attempts');
    // Not locked out: they sign on their own device.
    await as(p1).post(`/training/sessions/${session.id}/attendance`).send({ password }).expect(201);
    const failures = await bench.owner.db
      .select({ changes: auditLog.changes })
      .from(auditLog)
      .where(and(eq(auditLog.entityId, p1.id), eq(auditLog.action, 'password_confirmation_failed')));
    expect(failures).toHaveLength(3);
    for (const f of failures) expect(f.changes).toMatchObject({ purpose: 'training_attendance', deviceUserId: trainer.id });
  });

  it('item 2: requests at once are all counted', async () => {
    const [, p2] = people;
    const answers = await Promise.all(Array.from({ length: 6 }, (_, i) => onTablet(p2, `wrong-${i}`)));
    const statuses = answers.map((a) => a.status).sort((x, y) => x - y);
    expect(statuses).toEqual([401, 401, 401, 429, 429, 429]);
    // A right password, then, is the fourth try: refused, and not counted as a signature.
    await onTablet(p2, password).expect(429);
  }, 30_000);

  it('item 3: every refusal on a tablet is the same 401', async () => {
    const [, , p3] = people;
    // Locked by too many wrong passwords at sign-in.
    await bench.owner.db.update(users).set({ lockedUntil: new Date(Date.now() + 15 * 60_000) }).where(eq(users.id, p3.id));
    expect((await onTablet(p3, password).expect(401)).body).toEqual({ code: 'wrong_password' });
    // On their own device, the person is told why.
    expect((await as(p3).post(`/training/sessions/${session.id}/attendance`).send({ password }).expect(401)).body.code).toBe('password_locked');
    await bench.owner.db.update(users).set({ lockedUntil: null, failedAttempts: 0 }).where(eq(users.id, p3.id));
    // A right password on the tablet signs.
    expect((await onTablet(p3, password).expect(201)).body.how).toBe('shared_device');
  });

  it('decision 21: signing and the sign-off stay open while suspended; planning waits', async () => {
    const [, , , p4] = people;
    await http().patch(`/platform/tenants/${h.id}/subscription`).set('Cookie', bench.platform).send({ status: 'suspended' }).expect(200);
    try {
      await as(p4).post(`/training/sessions/${session.id}/attendance`).send({ password }).expect(201);
      await fresh();
      await as(quality).put(`/training/sessions/${session.id}/people`).send({ remove: [people[4].id], revision: session.revision }).expect(403);
      await as(trainer).post(`/training/sessions/${session.id}/sign-off`).send({ password, revision: session.revision }).expect(200);
    } finally {
      await http().patch(`/platform/tenants/${h.id}/subscription`).set('Cookie', bench.platform).send({ status: 'active' }).expect(200);
    }
  });

  it('item 6: a held session’s list and attendance are fixed in the database', async () => {
    await expect(
      bench.owner.db.update(trainingSessionPeople).set({ state: 'attended' }).where(and(eq(trainingSessionPeople.sessionId, session.id), eq(trainingSessionPeople.userId, people[4].id))),
    ).rejects.toMatchObject({ cause: { constraint: 'training_session_list_fixed' } });
    await expect(
      bench.owner.db.insert(trainingAttendance).values({ tenantId: h.id, sessionId: session.id, userId: people[4].id, how: 'paper', paperReference: 'late', recordedBy: trainer.id }),
    ).rejects.toMatchObject({ cause: { constraint: 'training_session_list_fixed' } });
  });
});
