import '../src/env.js';
import { randomBytes, randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { contentHash } from '../src/approvals/signatures.js';
import { signatures, trainingAssignments, trainingRecords } from '../src/database/schema.js';
import { recordContent } from '../src/training/records.service.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * Training records (docs/specs/training.md, "Training records", step 4):
 * an online course completed and signed, training done elsewhere recorded
 * by a manager, a record voided, and a new version that needs retraining
 * asking again those who hold an earlier one.
 */
describe('training: records and retraining', () => {
  const run = randomBytes(4).toString('hex');
  const password = `hospital-pass-${run}`;
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let other: Hospital;
  let d1: string;
  let d2: string;
  let quality: Staff;
  let d1Manager: Staff;
  let learner: Staff;
  let d2Person: Staff;
  let otherQuality: Staff;
  let online: { id: string; code: string; revision: number };
  let classroom: { id: string; code: string; revision: number };

  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
    put: (url: string) => http().put(url).set('Cookie', who.cookie),
    patch: (url: string) => http().patch(url).set('Cookie', who.cookie),
  });

  async function course(code: string, delivery: string) {
    const made = (
      await as(quality)
        .post('/training/courses')
        .send({ code, name: { en: `Course ${code}` }, delivery, ownerId: quality.id, ownerUnitId: null, durationMinutes: 30, renewalMonths: 12, locales: ['en'] })
        .expect(201)
    ).body;
    const draft = (await as(quality).put(`/training/courses/${made.id}/versions/draft`).send({ content: [{ heading: null, text: { en: 'What to do.' } }], revision: made.revision }).expect(200)).body;
    return (await as(quality).post(`/training/courses/${made.id}/versions/draft/publish`).send({ retrainingNeeded: false, password, revision: draft.revision }).expect(200)).body;
  }

  const due = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
  const openOf = async (userId: string, courseId: string) =>
    (await bench.owner.db.select().from(trainingAssignments).where(and(eq(trainingAssignments.userId, userId), eq(trainingAssignments.courseId, courseId)))).filter(
      (a) => a.status === 'open',
    );

  beforeAll(async () => {
    bench = await testBench('trr', run);
    h = await bench.createHospital('main');
    other = await bench.createHospital('other');
    const facility = await bench.createUnit(h, 'facility', 'F', null);
    d1 = await bench.createUnit(h, 'department', 'D1', facility);
    d2 = await bench.createUnit(h, 'department', 'D2', facility);
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    d1Manager = await bench.createStaff(h, 'd1manager', { role: 'department_manager', orgUnitId: d1 });
    learner = await bench.createStaff(h, 'learner', { role: 'reporter', orgUnitId: null });
    d2Person = await bench.createStaff(h, 'd2person', { role: 'reporter', orgUnitId: null });
    otherQuality = await bench.createStaff(other, 'otherquality', { role: 'quality_officer', orgUnitId: null });
    await http().patch(`/users/${learner.id}`).set('Cookie', h.cookie).send({ orgUnitId: d1 }).expect(200);
    await http().patch(`/users/${d2Person.id}`).set('Cookie', h.cookie).send({ orgUnitId: d2 }).expect(200);
    online = await course('PRIV-01', 'online');
    classroom = await course('LIFT-01', 'classroom');
  }, 120_000);

  afterAll(() => bench.close());

  it('completes an online course asked of the person, signed, and completes the assignment', async () => {
    await http().post(`/training/courses/${online.id}/complete`).send({ password }).expect(401);
    await as(learner).post(`/training/courses/${online.id}/complete`).send({}).expect(400);
    await as(learner).post(`/training/courses/${randomUUID()}/complete`).send({ password }).expect(404);
    await http().post(`/training/courses/${online.id}/complete`).set('Cookie', other.cookie).send({ password }).expect(404);
    expect((await as(learner).post(`/training/courses/${online.id}/complete`).send({ password }).expect(409)).body.code).toBe('nothing_to_complete');
    await as(d1Manager).post('/training/assignments').send({ courseId: online.id, userIds: [learner.id], dueOn: due(10), reason: 'New starter' }).expect(201);
    await as(d1Manager).post('/training/assignments').send({ courseId: classroom.id, userIds: [learner.id], dueOn: due(10), reason: 'New starter' }).expect(201);
    expect((await as(learner).post(`/training/courses/${classroom.id}/complete`).send({ password }).expect(400)).body.code).toBe('not_online');
    await as(learner).post(`/training/courses/${online.id}/complete`).send({ password: 'wrong' }).expect(401);
    const record = (await as(learner).post(`/training/courses/${online.id}/complete`).send({ password }).expect(201)).body;
    expect(record).toMatchObject({ how: 'online', userId: learner.id, certificateNumber: expect.stringMatching(/^CRT-\d{4}-\d{5}$/) });
    expect(record.expiresOn).not.toBeNull();
    expect(await openOf(learner.id, online.id)).toEqual([]);
    const [signature] = await bench.owner.db.select().from(signatures).where(eq(signatures.id, record.signatureId));
    expect(signature).toMatchObject({ userId: learner.id, subjectType: 'training_record', subjectId: record.id, meaning: 'training_completed' });
    const page = (await as(quality).get(`/training/courses/${online.id}`).expect(200)).body;
    expect(signature.contentHash).toBe(
      contentHash(recordContent({ ...record, code: online.code, version: page.published.version, versionHash: page.published.contentHash })),
    );
    // The person's records: theirs, and their readers'; nobody else's.
    const mine = (await as(learner).get(`/training/people/${learner.id}/records`).expect(200)).body.items;
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ counts: true, voided: false, course: { code: 'PRIV-01' } });
    await as(d1Manager).get(`/training/people/${learner.id}/records`).expect(200);
    await as(d2Person).get(`/training/people/${learner.id}/records`).expect(404);
    await as(otherQuality).get(`/training/people/${learner.id}/records`).expect(404);
    await as(otherQuality).get(`/training/records/${record.id}`).expect(404);
    await http().get(`/training/records/${record.id}`).expect(401);
  });

  it('records training done elsewhere, signed by a manager of the person, never for themselves', async () => {
    const body = { userId: learner.id, courseId: classroom.id, completedOn: due(-30), issuer: 'An outside training body', number: 'EXT-778', password };
    await http().post('/training/records/external').send(body).expect(401);
    await as(learner).post('/training/records/external').send(body).expect(403);
    await as(d1Manager).post('/training/records/external').send({ ...body, extra: 1 }).expect(400);
    expect((await as(d1Manager).post('/training/records/external').send({ ...body, userId: d2Person.id }).expect(400)).body.code).toBe('unknown_person');
    expect((await as(otherQuality).post('/training/records/external').send(body).expect(400)).body.code).toBe('unknown_person');
    expect((await as(d1Manager).post('/training/records/external').send({ ...body, userId: d1Manager.id }).expect(403)).body.code).toBe('same_person');
    expect((await as(d1Manager).post('/training/records/external').send({ ...body, completedOn: due(5) }).expect(400)).body.code).toBe('completed_in_future');
    const record = (await as(d1Manager).post('/training/records/external').send(body).expect(201)).body;
    expect(record).toMatchObject({ how: 'external', recordedBy: d1Manager.id, externalIssuer: 'An outside training body' });
    expect(await openOf(learner.id, classroom.id)).toEqual([]);
  });

  it('voids a record made in error, signed, by a manager of the course who is not its person, and opens the assignment again', async () => {
    const [record] = (await as(learner).get(`/training/people/${learner.id}/records`).expect(200)).body.items.filter((r: { how: string }) => r.how === 'external');
    await http().post(`/training/records/${record.id}/void`).send({ reason: 'x', password }).expect(401);
    await as(learner).post(`/training/records/${record.id}/void`).send({ reason: 'Wrong person', password }).expect(403);
    await as(quality).post(`/training/records/${record.id}/void`).send({ password }).expect(400);
    await as(otherQuality).post(`/training/records/${record.id}/void`).send({ reason: 'x', password }).expect(404);
    // A department manager does not manage a course of the whole organization.
    await as(d1Manager).post(`/training/records/${record.id}/void`).send({ reason: 'x', password }).expect(403);
    const voided = (await as(quality).post(`/training/records/${record.id}/void`).send({ reason: 'Recorded for the wrong person', password }).expect(200)).body;
    expect(voided).toMatchObject({ voided: true, counts: false });
    expect((await as(quality).post(`/training/records/${record.id}/void`).send({ reason: 'Again', password }).expect(409)).body.code).toBe('already_voided');
    expect(await openOf(learner.id, classroom.id)).toHaveLength(1);
    // The record itself is kept, unchanged.
    expect(await bench.owner.db.select().from(trainingRecords).where(eq(trainingRecords.id, record.id))).toHaveLength(1);
  });

  it('asks again, after a version that needs retraining, those who hold an earlier one', async () => {
    const page = (await as(quality).get(`/training/courses/${online.id}`).expect(200)).body;
    const draft = (await as(quality).put(`/training/courses/${online.id}/versions/draft`).send({ changeSummary: { en: 'New rules' }, revision: page.revision }).expect(200)).body;
    const published = (await as(quality).post(`/training/courses/${online.id}/versions/draft/publish`).send({ retrainingNeeded: true, password, revision: draft.revision }).expect(200)).body;
    expect(published.published.version).toBe(2);
    const open = await openOf(learner.id, online.id);
    expect(open).toHaveLength(1);
    expect(open[0].reasons).toEqual(['retraining']);
    // The old record stays, and no longer counts.
    const records = (await as(learner).get(`/training/people/${learner.id}/records`).expect(200)).body.items.filter((r: { courseId: string }) => r.courseId === online.id);
    expect(records).toMatchObject([{ counts: false, version: 1 }]);
    // Completing the new version counts again.
    const again = (await as(learner).post(`/training/courses/${online.id}/complete`).send({ password }).expect(201)).body;
    const after = (await as(learner).get(`/training/records/${again.id}`).expect(200)).body;
    expect(after).toMatchObject({ counts: true, version: 2 });
  });
});
