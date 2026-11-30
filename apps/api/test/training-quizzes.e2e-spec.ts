import '../src/env.js';
import { randomBytes, randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { notifications, trainingAssignments, trainingQuestions, trainingQuizzes, trainingRecords } from '../src/database/schema.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * Quizzes (docs/specs/training.md, "Quizzes"): written for a draft, taken
 * by a person with the course open, scored by the API, with the right
 * answers never sent before, attempts limited and given again by a
 * manager; a pass lets an online course be completed and makes the record
 * of a session that waited for it.
 */
describe('training: quizzes', () => {
  const run = randomBytes(4).toString('hex');
  const password = `hospital-pass-${run}`;
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let other: Hospital;
  let quality: Staff;
  let learner: Staff;
  let second: Staff;
  let trainer: Staff;
  let otherQuality: Staff;
  let course: { id: string; revision: number };

  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
    put: (url: string) => http().put(url).set('Cookie', who.cookie),
  });
  const due = () => new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
  const q = (n: number, kind = 'single') => ({
    kind,
    prompt: { en: `Question ${n}` },
    options:
      kind === 'true_false'
        ? [
            { key: 't', label: { en: 'True' }, correct: true },
            { key: 'f', label: { en: 'False' }, correct: false },
          ]
        : [
            { key: 'a', label: { en: 'Right' }, correct: true },
            { key: 'b', label: { en: 'Wrong' }, correct: kind === 'multiple' },
            { key: 'c', label: { en: 'Also wrong' }, correct: false },
          ],
  });
  const quiz = (revision: number, extra: Record<string, unknown> = {}) => ({ passMark: 67, maxAttempts: 2, questions: [q(1), q(2, 'multiple'), q(3, 'true_false')], revision, ...extra });

  /** The right answers, read from the database as a test may. */
  async function rightAnswers(courseId: string) {
    const [published] = await bench.owner.db.select().from(trainingQuizzes).where(eq(trainingQuizzes.courseId, courseId));
    const rows = await bench.owner.db.select().from(trainingQuestions).where(eq(trainingQuestions.quizId, published.id));
    return Object.fromEntries(rows.map((r) => [r.id, r.options.filter((o) => o.correct).map((o) => o.key)]));
  }

  async function draftCourse(code: string, delivery: string) {
    const made = (
      await as(quality)
        .post('/training/courses')
        .send({ code, name: { en: `Course ${code}` }, delivery, ownerId: quality.id, ownerUnitId: null, durationMinutes: 30, renewalMonths: 12, locales: ['en'] })
        .expect(201)
    ).body;
    return (await as(quality).put(`/training/courses/${made.id}/versions/draft`).send({ content: [{ heading: null, text: { en: 'Text.' } }], revision: made.revision }).expect(200)).body;
  }

  beforeAll(async () => {
    bench = await testBench('trq', run);
    h = await bench.createHospital('main');
    other = await bench.createHospital('other');
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    learner = await bench.createStaff(h, 'learner', { role: 'reporter', orgUnitId: null });
    second = await bench.createStaff(h, 'second', { role: 'reporter', orgUnitId: null });
    trainer = await bench.createStaff(h, 'trainer', { role: 'reporter', orgUnitId: null });
    otherQuality = await bench.createStaff(other, 'otherquality', { role: 'quality_officer', orgUnitId: null });
    course = await draftCourse('QUIZ-01', 'online');
  }, 120_000);

  afterAll(() => bench.close());

  it('is written for the draft by the course’s managers, complete and well formed', async () => {
    await http().put(`/training/courses/${course.id}/quiz`).send(quiz(course.revision)).expect(401);
    await as(learner).put(`/training/courses/${course.id}/quiz`).send(quiz(course.revision)).expect(404);
    await as(otherQuality).put(`/training/courses/${course.id}/quiz`).send(quiz(course.revision)).expect(404);
    await as(quality).put(`/training/courses/${course.id}/quiz`).send({ ...quiz(course.revision), extra: 1 }).expect(400);
    const twoRight = { ...q(1), options: q(1).options.map((o) => ({ ...o, correct: true })) };
    expect((await as(quality).put(`/training/courses/${course.id}/quiz`).send(quiz(course.revision, { questions: [twoRight] })).expect(400)).body.code).toBe('invalid_question');
    const french = { ...q(1), prompt: { fr: 'Question' } };
    expect((await as(quality).put(`/training/courses/${course.id}/quiz`).send(quiz(course.revision, { questions: [french] })).expect(400)).body.code).toBe('missing_language');
    expect((await as(quality).put(`/training/courses/${course.id}/quiz`).send(quiz(course.revision, { questionsPerAttempt: 9 })).expect(400)).body.code).toBe('too_few_questions');
    const written = (await as(quality).put(`/training/courses/${course.id}/quiz`).send(quiz(course.revision)).expect(200)).body;
    expect(written.draft).toMatchObject({ passMark: 67, maxAttempts: 2, questionCount: 3 });
    const page = (await as(quality).get(`/training/courses/${course.id}`).expect(200)).body;
    course = (await as(quality).post(`/training/courses/${course.id}/versions/draft/publish`).send({ retrainingNeeded: false, password, revision: page.revision }).expect(200)).body;
    // Published: fixed, here and in the database.
    expect((await as(quality).put(`/training/courses/${course.id}/quiz`).send(quiz(course.revision)).expect(409)).body.code).toBe('no_draft');
    const [published] = await bench.owner.db.select().from(trainingQuizzes).where(eq(trainingQuizzes.courseId, course.id));
    await expect(bench.owner.db.update(trainingQuizzes).set({ passMark: 1 }).where(eq(trainingQuizzes.id, published.id))).rejects.toMatchObject({
      cause: { constraint: 'training_quizzes_draft_only' },
    });
  });

  it('is taken by a person with the course open, without the answers, scored by the API, and lets them complete it', async () => {
    expect((await as(learner).post(`/training/courses/${course.id}/attempts`).expect(409)).body.code).toBe('nothing_to_complete');
    await as(quality).post('/training/assignments').send({ courseId: course.id, userIds: [learner.id, second.id], dueOn: due(), reason: 'Everyone' }).expect(201);
    expect((await as(learner).post(`/training/courses/${course.id}/complete`).send({ password }).expect(409)).body.code).toBe('quiz_not_passed');
    await http().post(`/training/courses/${course.id}/attempts`).expect(401);
    const attempt = (await as(learner).post(`/training/courses/${course.id}/attempts`).expect(201)).body;
    expect(attempt.questions).toHaveLength(3);
    expect(JSON.stringify(attempt)).not.toContain('correct');
    // Running: the same attempt again.
    expect((await as(learner).post(`/training/courses/${course.id}/attempts`).expect(201)).body.id).toBe(attempt.id);
    await as(second).post(`/training/attempts/${attempt.id}/submit`).send({ answers: {} }).expect(404);
    await as(learner).post(`/training/attempts/${attempt.id}/submit`).send({ answers: { [randomUUID()]: ['a'] } }).expect(400);
    const failed = (await as(learner).post(`/training/attempts/${attempt.id}/submit`).send({ answers: Object.fromEntries(attempt.questions.map((x: { id: string }) => [x.id, ['c']])) }).expect(200)).body;
    expect(failed).toMatchObject({ passed: false, score: 0, rightAnswers: null });
    expect(failed.wrong).toHaveLength(3);
    expect((await as(learner).post(`/training/attempts/${attempt.id}/submit`).send({ answers: {} }).expect(409)).body.code).toBe('already_submitted');
    const next = (await as(learner).post(`/training/courses/${course.id}/attempts`).expect(201)).body;
    const right = await rightAnswers(course.id);
    const passed = (await as(learner).post(`/training/attempts/${next.id}/submit`).send({ answers: Object.fromEntries(next.questions.map((x: { id: string }) => [x.id, right[x.id]])) }).expect(200)).body;
    expect(passed).toMatchObject({ passed: true, score: 100, wrong: [] });
    expect(Object.keys(passed.rightAnswers)).toHaveLength(3);
    expect((await as(learner).post(`/training/courses/${course.id}/attempts`).expect(409)).body.code).toBe('already_passed');
    const mine = (await as(learner).get(`/training/courses/${course.id}/quiz`).expect(200)).body;
    expect(mine.published.questions).toBeUndefined();
    expect(mine.mine).toMatchObject({ passed: true, allowed: 2, left: 0 });
    await as(learner).post(`/training/courses/${course.id}/complete`).send({ password }).expect(201);
  });

  it('runs out of attempts, and a manager of the person gives more, never to themselves', async () => {
    for (let i = 0; i < 2; i += 1) {
      const a = (await as(second).post(`/training/courses/${course.id}/attempts`).expect(201)).body;
      await as(second).post(`/training/attempts/${a.id}/submit`).send({ answers: {} }).expect(200);
    }
    expect((await as(second).post(`/training/courses/${course.id}/attempts`).expect(409)).body.code).toBe('no_attempts_left');
    // The course's managers are told, naming the person.
    const [told] = await bench.owner.db.select().from(notifications).where(and(eq(notifications.userId, quality.id), eq(notifications.kind, 'training_attempts_used')));
    expect(told.data).toMatchObject({ code: 'QUIZ-01', personId: second.id });
    await as(second).post(`/training/courses/${course.id}/attempts/grant`).send({ userId: second.id, extra: 1, reason: 'x' }).expect(403);
    expect((await as(quality).post(`/training/courses/${course.id}/attempts/grant`).send({ userId: quality.id, extra: 1, reason: 'x' }).expect(403)).body.code).toBe('same_person');
    await as(quality).post(`/training/courses/${course.id}/attempts/grant`).send({ userId: second.id, extra: 0, reason: 'x' }).expect(400);
    expect((await as(otherQuality).post(`/training/courses/${course.id}/attempts/grant`).send({ userId: second.id, extra: 1, reason: 'x' }).expect(404)).status).toBe(404);
    const standing = (await as(quality).post(`/training/courses/${course.id}/attempts/grant`).send({ userId: second.id, extra: 1, reason: 'Read the procedure again' }).expect(200)).body;
    expect(standing).toMatchObject({ allowed: 3, left: 1 });
    await as(second).post(`/training/courses/${course.id}/attempts`).expect(201);
  });

  it('makes the record of a session attended once its quiz is passed', async () => {
    const classroom = await draftCourse('QUIZ-02', 'classroom');
    await as(quality).put(`/training/courses/${classroom.id}/quiz`).send(quiz(classroom.revision, { maxAttempts: 3 })).expect(200);
    const page = (await as(quality).get(`/training/courses/${classroom.id}`).expect(200)).body;
    await as(quality).post(`/training/courses/${classroom.id}/versions/draft/publish`).send({ retrainingNeeded: false, password, revision: page.revision }).expect(200);
    await as(quality).post('/training/assignments').send({ courseId: classroom.id, userIds: [learner.id], dueOn: due(), reason: 'Everyone' }).expect(201);
    let session = (
      await as(quality)
        .post('/training/sessions')
        .send({
          courseId: classroom.id,
          orgUnitId: null,
          startsAt: new Date(Date.now() - 10 * 60_000).toISOString(),
          endsAt: new Date(Date.now() + 50 * 60_000).toISOString(),
          place: { en: 'Room 1' },
          locale: 'en',
          trainerIds: [trainer.id],
        })
        .expect(201)
    ).body;
    session = (await as(quality).put(`/training/sessions/${session.id}/people`).send({ add: [learner.id], revision: session.revision }).expect(200)).body;
    session = (await as(trainer).post(`/training/sessions/${session.id}/signing/open`).send({ revision: session.revision }).expect(200)).body;
    await as(learner).post(`/training/sessions/${session.id}/attendance`).send({ password }).expect(201);
    session = (await as(trainer).get(`/training/sessions/${session.id}`).expect(200)).body;
    await as(trainer).post(`/training/sessions/${session.id}/sign-off`).send({ password, revision: session.revision }).expect(200);
    // Not passed yet: no record, the assignment open.
    expect(await bench.owner.db.select().from(trainingRecords).where(eq(trainingRecords.sessionId, session.id))).toEqual([]);
    const attempt = (await as(learner).post(`/training/courses/${classroom.id}/attempts`).expect(201)).body;
    const right = await rightAnswers(classroom.id);
    const passed = (await as(learner).post(`/training/attempts/${attempt.id}/submit`).send({ answers: Object.fromEntries(attempt.questions.map((x: { id: string }) => [x.id, right[x.id]])) }).expect(200)).body;
    expect(passed.records).toHaveLength(1);
    const [record] = await bench.owner.db.select().from(trainingRecords).where(eq(trainingRecords.sessionId, session.id));
    expect(record).toMatchObject({ userId: learner.id, how: 'session', recordedBy: trainer.id });
    const [assignment] = await bench.owner.db
      .select()
      .from(trainingAssignments)
      .where(and(eq(trainingAssignments.userId, learner.id), eq(trainingAssignments.courseId, classroom.id)));
    expect(assignment.status).toBe('completed');
  });
});
