import '../src/env.js';
import { randomBytes } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { trainingAssignments, trainingRecords } from '../src/database/schema.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * Quality review 5, T8: a blended course needs both its online part and
 * the session. The online part alone completes nothing; the session's
 * record is made once both are done, whichever comes first. And (T6) the
 * list shows the paper sheet an attendance came from and why one was
 * struck.
 */
describe('training: blended courses', () => {
  const run = randomBytes(4).toString('hex');
  const password = `hospital-pass-${run}`;
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let quality: Staff;
  let trainer: Staff;
  let first: Staff;
  let later: Staff;
  let papered: Staff;
  let struck: Staff;
  let courseId: string;

  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
    put: (url: string) => http().put(url).set('Cookie', who.cookie),
  });
  const due = () => new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
  const recordsOf = (userId: string) =>
    bench.owner.db.select().from(trainingRecords).where(and(eq(trainingRecords.userId, userId), eq(trainingRecords.courseId, courseId)));
  const statusOf = async (userId: string) =>
    (await bench.owner.db.select().from(trainingAssignments).where(and(eq(trainingAssignments.userId, userId), eq(trainingAssignments.courseId, courseId))))[0].status;

  beforeAll(async () => {
    bench = await testBench('trbl', run);
    h = await bench.createHospital('main');
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    trainer = await bench.createStaff(h, 'trainer', { role: 'reporter', orgUnitId: null });
    first = await bench.createStaff(h, 'first', { role: 'reporter', orgUnitId: null });
    later = await bench.createStaff(h, 'later', { role: 'reporter', orgUnitId: null });
    papered = await bench.createStaff(h, 'papered', { role: 'reporter', orgUnitId: null });
    struck = await bench.createStaff(h, 'struck', { role: 'reporter', orgUnitId: null });
    const made = (
      await as(quality)
        .post('/training/courses')
        .send({ code: 'ALS-01', name: { en: 'Advanced life support' }, delivery: 'blended', ownerId: quality.id, ownerUnitId: null, durationMinutes: 240, renewalMonths: 24, locales: ['en'] })
        .expect(201)
    ).body;
    const draft = (await as(quality).put(`/training/courses/${made.id}/versions/draft`).send({ content: [{ heading: null, text: { en: 'Theory.' } }], revision: made.revision }).expect(200)).body;
    await as(quality).post(`/training/courses/${made.id}/versions/draft/publish`).send({ retrainingNeeded: false, password, revision: draft.revision }).expect(200);
    courseId = made.id;
    await as(quality).post('/training/assignments').send({ courseId, userIds: [first.id, later.id, papered.id, struck.id], dueOn: due(), reason: 'Required' }).expect(201);
  }, 120_000);

  afterAll(() => bench.close());

  it('takes the online part, which completes nothing by itself', async () => {
    const part = (await as(first).post(`/training/courses/${courseId}/complete`).send({ password }).expect(201)).body;
    expect(part).toMatchObject({ onlinePart: { id: expect.any(String) }, records: [] });
    expect(await recordsOf(first.id)).toEqual([]);
    expect(await statusOf(first.id)).toBe('open');
    expect((await as(first).post(`/training/courses/${courseId}/complete`).send({ password }).expect(409)).body.code).toBe('already_completed');
  });

  it('makes the record at the sign-off for those who did the online part, and later for the others when they do', async () => {
    let session = (
      await as(quality)
        .post('/training/sessions')
        .send({
          courseId,
          orgUnitId: null,
          startsAt: new Date(Date.now() - 10 * 60_000).toISOString(),
          endsAt: new Date(Date.now() + 50 * 60_000).toISOString(),
          place: { en: 'Skills lab' },
          locale: 'en',
          trainerIds: [trainer.id],
        })
        .expect(201)
    ).body;
    session = (await as(quality).put(`/training/sessions/${session.id}/people`).send({ add: [first.id, later.id, papered.id, struck.id], revision: session.revision }).expect(200)).body;
    session = (await as(trainer).post(`/training/sessions/${session.id}/signing/open`).send({ revision: session.revision }).expect(200)).body;
    for (const who of [first, later, struck]) await as(who).post(`/training/sessions/${session.id}/attendance`).send({ password }).expect(201);
    session = (await as(trainer).post(`/training/sessions/${session.id}/paper`).send({ userId: papered.id, paperReference: 'Sheet 14', revision: (await as(trainer).get(`/training/sessions/${session.id}`).expect(200)).body.revision }).expect(200)).body;
    const struckRow = (session as unknown as { list: { userId: string; attendanceId: string }[] }).list.find((p) => p.userId === struck.id)!;
    session = (await as(trainer).post(`/training/sessions/${session.id}/attendance/${struckRow.attendanceId}/strike`).send({ reason: 'Left after ten minutes', revision: session.revision }).expect(200)).body;
    // T6: the list says where an attendance came from and why one was struck.
    const list = (session as unknown as { list: { userId: string; paperReference: string | null; strikeReason: string | null }[] }).list;
    expect(list.find((p) => p.userId === papered.id)).toMatchObject({ paperReference: 'Sheet 14', strikeReason: null });
    expect(list.find((p) => p.userId === struck.id)).toMatchObject({ strikeReason: 'Left after ten minutes' });
    await as(trainer).post(`/training/sessions/${session.id}/sign-off`).send({ password, revision: session.revision }).expect(200);
    // Only the one who did the online part has a record now.
    expect(await recordsOf(first.id)).toHaveLength(1);
    expect(await statusOf(first.id)).toBe('completed');
    expect(await recordsOf(later.id)).toEqual([]);
    expect(await statusOf(later.id)).toBe('open');
    // The other does it now: the session's record is made, and the assignment completed.
    const part = (await as(later).post(`/training/courses/${courseId}/complete`).send({ password }).expect(201)).body;
    expect(part.records).toHaveLength(1);
    const [record] = await recordsOf(later.id);
    expect(record).toMatchObject({ how: 'session', sessionId: session.id });
    expect(await statusOf(later.id)).toBe('completed');
  });
});
