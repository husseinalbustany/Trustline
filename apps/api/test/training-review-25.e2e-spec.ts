import '../src/env.js';
import { randomBytes } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { trainingAssignments, trainingCourseVersions, trainingRecords, userJobRoles } from '../src/database/schema.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * Security review 25 of training (H1, H2, M1 to M4, L1, L2): nobody eases
 * what is asked of others or of themselves, records done elsewhere expire
 * as the course does, and voiding works after the course is asked again.
 */
describe('training: security review 25', () => {
  const run = randomBytes(4).toString('hex');
  const password = `hospital-pass-${run}`;
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let d1: string;
  let d2: string;
  let quality: Staff;
  let d1Manager: Staff;
  let d1Person: Staff;
  let d2Person: Staff;

  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
    put: (url: string) => http().put(url).set('Cookie', who.cookie),
    patch: (url: string) => http().patch(url).set('Cookie', who.cookie),
  });
  const day = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

  async function course(who: Staff, code: string, ownerUnitId: string | null, delivery = 'online') {
    const made = (
      await as(who)
        .post('/training/courses')
        .send({ code, name: { en: `Course ${code}` }, delivery, ownerId: who.id, ownerUnitId, durationMinutes: 30, renewalMonths: 12, locales: ['en'] })
        .expect(201)
    ).body;
    const draft = (await as(who).put(`/training/courses/${made.id}/versions/draft`).send({ content: [{ heading: null, text: { en: 'Text.' } }], revision: made.revision }).expect(200)).body;
    return (await as(who).post(`/training/courses/${made.id}/versions/draft/publish`).send({ retrainingNeeded: false, password, revision: draft.revision }).expect(200)).body;
  }

  beforeAll(async () => {
    bench = await testBench('trs', run);
    h = await bench.createHospital('main');
    const facility = await bench.createUnit(h, 'facility', 'F', null);
    d1 = await bench.createUnit(h, 'department', 'D1', facility);
    d2 = await bench.createUnit(h, 'department', 'D2', facility);
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    d1Manager = await bench.createStaff(h, 'd1manager', { role: 'department_manager', orgUnitId: d1 });
    d1Person = await bench.createStaff(h, 'd1person', { role: 'reporter', orgUnitId: null });
    d2Person = await bench.createStaff(h, 'd2person', { role: 'reporter', orgUnitId: null });
    for (const [who, unit] of [[d1Manager, d1], [d1Person, d1], [d2Person, d2]] as const) {
      await http().patch(`/users/${who.id}`).set('Cookie', h.cookie).send({ orgUnitId: unit }).expect(200);
    }
  }, 120_000);

  afterAll(() => bench.close());

  it('H1: only training.manage over the owning unit changes what it asks, and a course is not switched off over others’ requirements', async () => {
    // An owner with no training permission.
    const c = await course(quality, 'H1-01', d1);
    let page = (await as(quality).patch(`/training/courses/${c.id}`).send({ ownerId: d1Person.id, revision: c.revision }).expect(200)).body;
    for (const body of [{ active: false }, { renewalMonths: 1 }, { retrainWithinDays: 1 }]) {
      expect((await as(d1Person).patch(`/training/courses/${c.id}`).send({ ...body, revision: page.revision }).expect(403)).body.code).toBe('missing_permission');
    }
    // The owner still keeps its wording.
    page = (await as(d1Person).patch(`/training/courses/${c.id}`).send({ durationMinutes: 40, revision: page.revision }).expect(200)).body;
    // A requirement for the whole organization: the D1 manager may not switch it off.
    await as(quality).post('/training/requirements').send({ courseId: c.id, orgUnitId: null, kind: 'mandatory' }).expect(201);
    expect((await as(d1Manager).patch(`/training/courses/${c.id}`).send({ active: false, revision: page.revision }).expect(409)).body.code).toBe('requirements_out_of_reach');
    await as(quality).patch(`/training/courses/${c.id}`).send({ active: false, revision: page.revision }).expect(200);
  });

  it('H2: a manager neither moves nor withdraws their own assignment, and a due day is at most a year away', async () => {
    const c = await course(quality, 'H2-01', null);
    await as(quality).post('/training/assignments').send({ courseId: c.id, userIds: [d1Manager.id, d1Person.id], dueOn: day(10), reason: 'For all' }).expect(201);
    expect((await as(quality).post('/training/assignments').send({ courseId: c.id, userIds: [d2Person.id], dueOn: day(400), reason: 'x' }).expect(400)).body.code).toBe('due_too_far');
    const mine = (await as(d1Manager).get('/training/me').expect(200)).body.items.find((a: { courseId: string }) => a.courseId === c.id);
    expect((await as(d1Manager).post(`/training/assignments/${mine.id}/due`).send({ dueOn: day(20), reason: 'x', revision: mine.revision }).expect(403)).body.code).toBe('same_person');
    expect((await as(d1Manager).post(`/training/assignments/${mine.id}/withdraw`).send({ reason: 'x', revision: mine.revision }).expect(403)).body.code).toBe('same_person');
    const theirs = (await as(d1Person).get('/training/me').expect(200)).body.items.find((a: { courseId: string }) => a.courseId === c.id);
    expect((await as(d1Manager).post(`/training/assignments/${theirs.id}/due`).send({ dueOn: day(400), reason: 'x', revision: theirs.revision }).expect(400)).body.code).toBe('due_too_far');
    await as(d1Manager).post(`/training/assignments/${theirs.id}/due`).send({ dueOn: day(20), reason: 'On leave', revision: theirs.revision }).expect(200);
  });

  it('M2: nobody changes their own job roles', async () => {
    const role = (await as(h).post('/job-roles').send({ code: 'nurse', name: { en: 'Nurse' } }).expect(201)).body;
    expect((await http().put(`/users/${h.adminId}/job-roles`).set('Cookie', h.cookie).send({ jobRoleIds: [role.id] }).expect(409)).body.code).toBe('cannot_change_self');
    await as(h).put(`/users/${d1Person.id}/job-roles`).send({ jobRoleIds: [role.id] }).expect(200);
  });

  it('M3: training done elsewhere expires as the course does, and is not dated before a floor', async () => {
    const c = await course(quality, 'M3-01', null, 'classroom');
    const body = { userId: d1Person.id, courseId: c.id, completedOn: day(-30), issuer: 'An outside body', number: 'N-1', password };
    expect((await as(d1Manager).post('/training/records/external').send({ ...body, expiresOn: null }).expect(400)).body.code).toBe('expiry_beyond_renewal');
    expect((await as(d1Manager).post('/training/records/external').send({ ...body, expiresOn: day(800) }).expect(400)).body.code).toBe('expiry_beyond_renewal');
    expect((await as(d1Manager).post('/training/records/external').send({ ...body, completedOn: '1990-01-01' }).expect(400)).body.code).toBe('completed_too_early');
    const made = (await as(d1Manager).post('/training/records/external').send(body).expect(201)).body;
    expect(made.expiresOn).not.toBeNull();
  });

  it('M4: languages are fixed once a version is published, and always hold the client’s own', async () => {
    const c = await course(quality, 'M4-01', null);
    expect((await as(quality).patch(`/training/courses/${c.id}`).send({ locales: ['en', 'ar'], revision: c.revision }).expect(409)).body.code).toBe('locales_fixed');
    expect(
      (await as(quality).post('/training/courses').send({ code: 'M4-02', name: { en: 'x' }, delivery: 'online', ownerId: quality.id, ownerUnitId: null, durationMinutes: 5, locales: [] }).expect(400)).status,
    ).toBe(400);
  });

  it('M1, L1 and L2: retraining out of reach needs the whole organization; voiding after retraining works; and only within reach of the person', async () => {
    // A D1 course with a D2 holder.
    const c = await course(quality, 'M1-01', d1);
    await as(quality).post('/training/assignments').send({ courseId: c.id, userIds: [d2Person.id, d1Person.id], dueOn: day(10), reason: 'x' }).expect(201);
    const d2Record = (await as(d2Person).post(`/training/courses/${c.id}/complete`).send({ password }).expect(201)).body;
    await as(d1Person).post(`/training/courses/${c.id}/complete`).send({ password }).expect(201);
    let page = (await as(d1Manager).get(`/training/courses/${c.id}`).expect(200)).body;
    page = (await as(d1Manager).put(`/training/courses/${c.id}/versions/draft`).send({ changeSummary: { en: 'New' }, revision: page.revision }).expect(200)).body;
    expect((await as(d1Manager).post(`/training/courses/${c.id}/versions/draft/publish`).send({ retrainingNeeded: true, password, revision: page.revision }).expect(403)).body.code).toBe('retraining_out_of_reach');
    // L2: the D1 manager manages the course, not the D2 person's record.
    await as(d1Manager).post(`/training/records/${d2Record.id}/void`).send({ reason: 'x', password }).expect(404);
    page = (await as(quality).post(`/training/courses/${c.id}/versions/draft/publish`).send({ retrainingNeeded: true, password, revision: page.revision }).expect(200)).body;
    // L1: asked again already; the old record is still voided, and that open assignment stands.
    const voided = (await as(quality).post(`/training/records/${d2Record.id}/void`).send({ reason: 'Wrong person', password }).expect(200)).body;
    expect(voided.voided).toBe(true);
    const open = (await bench.owner.db.select().from(trainingAssignments).where(and(eq(trainingAssignments.userId, d2Person.id), eq(trainingAssignments.courseId, c.id)))).filter(
      (a) => a.status === 'open',
    );
    expect(open).toHaveLength(1);
    expect(open[0].reasons).toEqual(['retraining']);
  });

  it('L3 to L5: the database ties an assignment to its own record, ends a job role once, and keeps a published version', async () => {
    const [someone] = await bench.owner.db.select().from(trainingRecords).where(eq(trainingRecords.userId, d2Person.id)).limit(1);
    const [open] = await bench.owner.db
      .select()
      .from(trainingAssignments)
      .where(and(eq(trainingAssignments.userId, d1Manager.id), eq(trainingAssignments.status, 'open')))
      .limit(1);
    await expect(
      bench.owner.db.update(trainingAssignments).set({ status: 'completed', completedAt: new Date(), recordId: someone.id }).where(eq(trainingAssignments.id, open.id)),
    ).rejects.toMatchObject({ cause: { constraint: 'training_assignments_own_record' } });
    const [ended] = await bench.owner.db.select().from(userJobRoles).where(eq(userJobRoles.tenantId, h.id)).limit(1);
    await bench.owner.db.update(userJobRoles).set({ untilAt: new Date() }).where(eq(userJobRoles.id, ended.id));
    await expect(bench.owner.db.update(userJobRoles).set({ untilAt: null }).where(eq(userJobRoles.id, ended.id))).rejects.toMatchObject({
      cause: { constraint: 'user_job_roles_fixed' },
    });
    const [published] = await bench.owner.db
      .select()
      .from(trainingCourseVersions)
      .where(and(eq(trainingCourseVersions.tenantId, h.id), eq(trainingCourseVersions.status, 'published')))
      .limit(1);
    await expect(
      bench.owner.db.update(trainingCourseVersions).set({ retiredAt: new Date() }).where(eq(trainingCourseVersions.id, published.id)),
    ).rejects.toMatchObject({ cause: { constraint: 'training_course_versions_fixed' } });
  });
});
