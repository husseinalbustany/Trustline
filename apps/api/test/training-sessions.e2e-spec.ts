import '../src/env.js';
import { randomBytes, randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { contentHash } from '../src/approvals/signatures.js';
import { notifications, signatures, trainingAssignments, trainingRecords } from '../src/database/schema.js';
import { EmailWorker } from '../src/email/email-worker.service.js';
import { dayOf } from '../src/i18n/time-zones.js';
import { attendanceContent } from '../src/training/sessions.service.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * Training sessions and signed attendance (docs/specs/training.md,
 * "Sessions" and "Signed attendance"): planned by a manager of the unit,
 * signed by each attendee with their own password on their own device, on
 * the trainer's shared device or by the QR code, struck or marked by the
 * trainer, and signed off, which makes the training records.
 */
describe('training: sessions and signed attendance', () => {
  const run = randomBytes(4).toString('hex');
  const password = `hospital-pass-${run}`;
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let other: Hospital;
  let d1: string;
  let quality: Staff;
  let d1Manager: Staff;
  let trainer: Staff;
  let a1: Staff;
  let a2: Staff;
  let a3: Staff;
  let a4: Staff;
  let outsider: Staff;
  let otherQuality: Staff;
  let course: { id: string; code: string };
  let online: { id: string };
  let session: { id: string; revision: number; reference: string };

  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
    put: (url: string) => http().put(url).set('Cookie', who.cookie),
    patch: (url: string) => http().patch(url).set('Cookie', who.cookie),
  });
  const fresh = async () => (session = (await as(trainer).get(`/training/sessions/${session.id}`).expect(200)).body);

  async function published(code: string, delivery: string) {
    const made = (
      await as(quality)
        .post('/training/courses')
        .send({ code, name: { en: `Course ${code}` }, delivery, ownerId: quality.id, ownerUnitId: null, durationMinutes: 60, renewalMonths: 12, locales: ['en'] })
        .expect(201)
    ).body;
    const draft = (await as(quality).put(`/training/courses/${made.id}/versions/draft`).send({ content: [{ heading: null, text: { en: 'Text.' } }], revision: made.revision }).expect(200)).body;
    return (await as(quality).post(`/training/courses/${made.id}/versions/draft/publish`).send({ retrainingNeeded: false, password, revision: draft.revision }).expect(200)).body;
  }

  beforeAll(async () => {
    bench = await testBench('trse', run);
    h = await bench.createHospital('main');
    other = await bench.createHospital('other');
    const facility = await bench.createUnit(h, 'facility', 'F', null);
    d1 = await bench.createUnit(h, 'department', 'D1', facility);
    const d2 = await bench.createUnit(h, 'department', 'D2', facility);
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    d1Manager = await bench.createStaff(h, 'd1manager', { role: 'department_manager', orgUnitId: d1 });
    trainer = await bench.createStaff(h, 'trainer', { role: 'reporter', orgUnitId: null });
    a1 = await bench.createStaff(h, 'a1', { role: 'reporter', orgUnitId: null });
    a2 = await bench.createStaff(h, 'a2', { role: 'reporter', orgUnitId: null });
    a3 = await bench.createStaff(h, 'a3', { role: 'reporter', orgUnitId: null });
    a4 = await bench.createStaff(h, 'a4', { role: 'reporter', orgUnitId: null });
    outsider = await bench.createStaff(h, 'outsider', { role: 'reporter', orgUnitId: null });
    otherQuality = await bench.createStaff(other, 'otherquality', { role: 'quality_officer', orgUnitId: null });
    for (const who of [d1Manager, trainer, a1, a2, a3, a4]) await http().patch(`/users/${who.id}`).set('Cookie', h.cookie).send({ orgUnitId: d1 }).expect(200);
    await http().patch(`/users/${outsider.id}`).set('Cookie', h.cookie).send({ orgUnitId: d2 }).expect(200);
    course = await published('FIRE-01', 'classroom');
    online = await published('ONLINE-01', 'online');
    const due = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
    await as(quality).post('/training/assignments').send({ courseId: course.id, userIds: [a1.id], dueOn: due, reason: 'New starter' }).expect(201);
  }, 120_000);

  afterAll(() => bench.close());

  const body = () => ({
    courseId: course.id,
    orgUnitId: d1,
    startsAt: new Date(Date.now() - 10 * 60_000).toISOString(),
    endsAt: new Date(Date.now() + 50 * 60_000).toISOString(),
    place: { en: 'Room 2' },
    locale: 'en',
    trainerIds: [trainer.id],
    capacity: 2,
  });

  it('is planned by a manager of the unit, for a session course, and seen only by its people', async () => {
    await http().post('/training/sessions').send(body()).expect(401);
    await as(a1).post('/training/sessions').send(body()).expect(403);
    await as(d1Manager).post('/training/sessions').send({ ...body(), extra: 1 }).expect(400);
    await as(d1Manager).post('/training/sessions').send({ ...body(), orgUnitId: null }).expect(403);
    expect((await as(d1Manager).post('/training/sessions').send({ ...body(), courseId: online.id }).expect(400)).body.code).toBe('not_a_session_course');
    // One body, so its end is exactly its start (two calls could straddle a millisecond).
    const same = body();
    expect((await as(d1Manager).post('/training/sessions').send({ ...same, endsAt: same.startsAt }).expect(400)).body.code).toBe('ends_before_start');
    expect((await as(d1Manager).post('/training/sessions').send({ ...body(), trainerIds: [otherQuality.id] }).expect(400)).body.code).toBe('unknown_trainer');
    expect((await as(otherQuality).post('/training/sessions').send({ ...body(), orgUnitId: null }).expect(400)).body.code).toBe('unknown_course');
    session = (await as(d1Manager).post('/training/sessions').send(body()).expect(201)).body;
    expect(session.reference).toMatch(/^TRS-\d{4}-\d{5}$/);
    expect(JSON.stringify(session)).not.toContain('checkInSecret');
    await as(outsider).get(`/training/sessions/${session.id}`).expect(404);
    await as(otherQuality).get(`/training/sessions/${session.id}`).expect(404);
    await http().get(`/training/sessions/${session.id}`).expect(401);
    expect((await as(trainer).get(`/training/sessions/${session.id}`).expect(200)).body.isTrainer).toBe(true);
  });

  it('takes people within reach up to its capacity, never its trainer', async () => {
    const put = (who: Staff, b: Record<string, unknown>) => as(who).put(`/training/sessions/${session.id}/people`).send({ ...b, revision: session.revision });
    await put(a1, { add: [a1.id] }).expect(403);
    expect((await put(d1Manager, { add: [outsider.id] }).expect(400)).body.code).toBe('unknown_person');
    expect((await put(d1Manager, { add: [trainer.id] }).expect(400)).body.code).toBe('trainer_on_list');
    session = (await put(d1Manager, { add: [a2.id], fromAssignments: true }).expect(200)).body;
    expect((session as unknown as { list: { userId: string }[] }).list.map((p) => p.userId).sort()).toEqual([a1.id, a2.id].sort());
    expect((await put(d1Manager, { add: [a3.id] }).expect(409)).body.code).toBe('full');
    session = (await as(d1Manager).patch(`/training/sessions/${session.id}`).send({ capacity: 4, revision: session.revision }).expect(200)).body;
    session = (await put(d1Manager, { add: [a3.id, a4.id] }).expect(200)).body;
    // Those put on the list are told, by the session's reference.
    const [invited] = await bench.owner.db.select().from(notifications).where(and(eq(notifications.userId, a3.id), eq(notifications.kind, 'training_session_invited')));
    expect(invited).toMatchObject({ trainingSessionId: session.id, data: { reference: session.reference, code: 'FIRE-01', serious: false } });
    // People on the list see it, without the list.
    const seen = (await as(a1).get(`/training/sessions/${session.id}`).expect(200)).body;
    expect(seen.list).toBeNull();
    expect(seen.me).toMatchObject({ state: 'invited', attendance: null });
  });

  it('is signed by each attendee with their own password: own device, shared device, QR code', async () => {
    expect((await as(a1).post(`/training/sessions/${session.id}/attendance`).send({ password }).expect(409)).body.code).toBe('not_signing');
    await as(a1).post(`/training/sessions/${session.id}/signing/open`).send({ revision: session.revision }).expect(403);
    session = (await as(trainer).post(`/training/sessions/${session.id}/signing/open`).send({ revision: session.revision }).expect(200)).body;
    // Own device.
    await as(a1).post(`/training/sessions/${session.id}/attendance`).send({ password: 'wrong' }).expect(401);
    const own = (await as(a1).post(`/training/sessions/${session.id}/attendance`).send({ password }).expect(201)).body;
    expect(own.how).toBe('own_device');
    expect((await as(a1).post(`/training/sessions/${session.id}/attendance`).send({ password }).expect(409)).body.code).toBe('already_signed');
    const [signature] = await bench.owner.db.select().from(signatures).where(eq(signatures.id, own.signatureId));
    expect(signature).toMatchObject({ userId: a1.id, subjectType: 'training_attendance', meaning: 'training_attended' });
    const view = (await as(trainer).get(`/training/sessions/${session.id}`).expect(200)).body;
    expect(signature.contentHash).toBe(
      contentHash(
        attendanceContent({
          sessionId: session.id,
          reference: session.reference,
          courseId: course.id,
          code: course.code,
          versionId: view.versionId,
          version: view.course.version,
          day: dayOf(new Date(view.startsAt), 'UTC'),
          trainerIds: [trainer.id],
          userId: a1.id,
          how: 'own_device',
        }),
      ),
    );
    // A shared device: only a trainer's, with the attendee's own password.
    expect((await as(a1).post(`/training/sessions/${session.id}/attendance`).send({ userId: a2.id, password }).expect(403)).body.code).toBe('not_a_trainer');
    const shared = (await as(trainer).post(`/training/sessions/${session.id}/attendance`).send({ userId: a2.id, password }).expect(201)).body;
    expect(shared).toMatchObject({ how: 'shared_device', userId: a2.id });
    // The QR code: the trainer's, changing; a wrong one is an unknown session.
    await as(a3).get(`/training/sessions/${session.id}/qr`).expect(403);
    const { code } = (await as(trainer).get(`/training/sessions/${session.id}/qr`).expect(200)).body;
    expect(code).toMatch(/^[0-9a-f]{16}$/);
    await as(a3).post('/training/check-in').send({ sessionId: session.id, code: '0'.repeat(16), password }).expect(404);
    await as(a3).post('/training/check-in').send({ sessionId: randomUUID(), code, password }).expect(404);
    await http().post('/training/check-in').set('Cookie', otherQuality.cookie).send({ sessionId: session.id, code, password }).expect(404);
    expect((await as(outsider).post('/training/check-in').send({ sessionId: session.id, code, password }).expect(403)).body.code).toBe('not_on_list');
    // The list says where the reader stands on each session, and nobody else (the mobile app's day).
    const mine = async (who: Staff) => (await as(who).get('/training/sessions?mine=true').expect(200)).body.items.find((x: { id: string }) => x.id === session.id);
    expect((await mine(a3)).me).toEqual({ state: 'invited', attendance: null });
    expect((await as(a3).post('/training/check-in').send({ sessionId: session.id, code, password }).expect(201)).body.how).toBe('qr');
    expect((await mine(a3)).me).toMatchObject({ attendance: { signedAt: expect.any(String) } });
    expect((await mine(trainer)).me).toBeNull();
  });

  it('stops a shared device after three wrong passwords for one person in ten minutes', async () => {
    for (let i = 0; i < 3; i += 1) {
      await as(trainer).post(`/training/sessions/${session.id}/attendance`).send({ userId: a4.id, password: `wrong-${i}` }).expect(401);
    }
    expect((await as(trainer).post(`/training/sessions/${session.id}/attendance`).send({ userId: a4.id, password }).expect(429)).body.code).toBe('too_many_attempts');
  }, 30_000);

  it('is signed off by its trainer, after strikes and marks; the records are made and the assignment completed', async () => {
    await fresh();
    const list = (session as unknown as { list: { userId: string; attendanceId: string | null }[] }).list;
    const a2Attendance = list.find((p) => p.userId === a2.id)!.attendanceId!;
    await as(a1).post(`/training/sessions/${session.id}/attendance/${a2Attendance}/strike`).send({ reason: 'x', revision: session.revision }).expect(403);
    session = (await as(trainer).post(`/training/sessions/${session.id}/attendance/${a2Attendance}/strike`).send({ reason: 'Was not there', revision: session.revision }).expect(200)).body;
    expect((await as(trainer).put(`/training/sessions/${session.id}/states`).send({ states: [{ userId: a1.id, state: 'absent' }], revision: session.revision }).expect(409)).body.code).toBe(
      'already_signed',
    );
    session = (await as(trainer).put(`/training/sessions/${session.id}/states`).send({ states: [{ userId: a4.id, state: 'excused' }], revision: session.revision }).expect(200)).body;
    await as(a1).post(`/training/sessions/${session.id}/sign-off`).send({ password, revision: session.revision }).expect(403);
    await as(trainer).post(`/training/sessions/${session.id}/sign-off`).send({ password: 'wrong', revision: session.revision }).expect(401);
    expect((await as(trainer).post(`/training/sessions/${session.id}/sign-off`).send({ password, revision: session.revision - 1 }).expect(409)).body.code).toBe('stale_session');
    const held = (await as(trainer).post(`/training/sessions/${session.id}/sign-off`).send({ password, revision: session.revision }).expect(200)).body;
    expect(held.status).toBe('held');
    expect(held.listHash).toMatch(/^[0-9a-f]{64}$/);
    const records = await bench.owner.db.select().from(trainingRecords).where(eq(trainingRecords.sessionId, session.id));
    expect(records.map((r) => r.userId).sort()).toEqual([a1.id, a3.id].sort());
    expect(records.every((r) => r.how === 'session' && r.recordedBy === trainer.id && r.expiresOn !== null)).toBe(true);
    const [assignment] = await bench.owner.db
      .select()
      .from(trainingAssignments)
      .where(and(eq(trainingAssignments.userId, a1.id), eq(trainingAssignments.courseId, course.id)));
    expect(assignment.status).toBe('completed');
    // The certificate names the session and its trainer.
    const a1Record = records.find((r) => r.userId === a1.id)!;
    const data = (await as(a1).get(`/training/records/${a1Record.id}/certificate-data`).expect(200)).body;
    expect(data).toMatchObject({ how: 'session', session: { reference: session.reference, trainers: [{ id: trainer.id }] } });
    // Held: fixed.
    expect((await as(d1Manager).put(`/training/sessions/${session.id}/people`).send({ add: [a4.id], revision: held.revision }).expect(409)).body.code).toBe('already_held');
    expect((await as(a4).post(`/training/sessions/${session.id}/attendance`).send({ password }).expect(409)).body.code).toBe('not_signing');
  });

  it('lists the people to choose within the caller’s training reach: id, name and unit only', async () => {
    await http().get('/training/people').expect(401);
    await as(a1).get('/training/people').expect(403);
    await as(d1Manager).get('/training/people?extra=1').expect(400);
    const mine = (await as(d1Manager).get('/training/people?pageSize=100').expect(200)).body;
    const ids = mine.items.map((p: { id: string }) => p.id);
    expect(ids).toEqual(expect.arrayContaining([a1.id, a2.id, trainer.id]));
    expect(ids).not.toContain(outsider.id);
    expect(Object.keys(mine.items[0]).sort()).toEqual(['id', 'name', 'orgUnitId']);
    const found = (await as(d1Manager).get('/training/people?search=a1').expect(200)).body;
    expect(found.items.map((p: { id: string }) => p.id)).toEqual([a1.id]);
    // The whole organization's reach: everyone, never another client's.
    const all = (await as(quality).get('/training/people?pageSize=100').expect(200)).body.items.map((p: { id: string }) => p.id);
    expect(all).toContain(outsider.id);
    expect(all).not.toContain(otherQuality.id);
  });

  it('is cancelled by a manager with a reason, and then changes no more', async () => {
    const planned = (await as(d1Manager).post('/training/sessions').send(body()).expect(201)).body;
    await as(trainer).post(`/training/sessions/${planned.id}/cancel`).send({ reason: 'x', revision: planned.revision }).expect(403);
    const cancelled = (await as(d1Manager).post(`/training/sessions/${planned.id}/cancel`).send({ reason: 'Trainer unwell', revision: planned.revision }).expect(200)).body;
    expect(cancelled.status).toBe('cancelled');
    const told = await bench.owner.db.select().from(notifications).where(and(eq(notifications.trainingSessionId, planned.id), eq(notifications.kind, 'training_session_changed')));
    expect(told.map((n) => n.userId)).toEqual([trainer.id]);
    expect(told[0].data).toMatchObject({ change: 'cancelled' });
    // Emailed at once, by reference and code only.
    const worker = bench.app.get(EmailWorker, { strict: false });
    await worker.run(new Date(), [h.id]);
    const { rows: mails } = await bench.owner.db.execute<{ subject: string; text_body: string; category: string }>(sql`
      select o.subject, o.text_body, q.category from email_outbox o join email_queue q on q.id = o.queue_id
      where q.notification_id = ${told[0].id}`);
    expect(mails).toHaveLength(1);
    expect(mails[0]).toMatchObject({ category: 'immediate', subject: `Training session ${planned.reference} is cancelled` });
    expect(mails[0].text_body).toContain('FIRE-01');
    expect(mails[0].text_body).toContain(`/en/training/sessions/${planned.id}`);
    expect(mails[0].text_body).not.toContain('Trainer unwell');
    expect((await as(d1Manager).patch(`/training/sessions/${planned.id}`).send({ capacity: 9, revision: cancelled.revision }).expect(409)).body.code).toBe('not_planned');
    const mine = (await as(trainer).get('/training/sessions?mine=true').expect(200)).body;
    expect(mine.total).toBe(2);
  });
});
