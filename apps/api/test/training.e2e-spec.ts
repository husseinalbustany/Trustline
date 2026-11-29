import '../src/env.js';
import { randomBytes, randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { contentHash } from '../src/approvals/signatures.js';
import {
  auditLog,
  notifications,
  signatures,
  trainingAssignments,
  userJobRoles,
} from '../src/database/schema.js';
import { EmailWorker } from '../src/email/email-worker.service.js';
import { TrainingCheck } from '../src/training/training-check.service.js';
import { versionContent } from '../src/training/catalogue.service.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * Training and awareness, steps 1 to 3 (docs/specs/training.md): the core
 * list of job roles and who holds them, the course catalogue with signed
 * versions, the training matrix, the assignments the training check makes
 * and withdraws, a manager's own assignments, and the reminders.
 */
describe('training: job roles, catalogue, matrix and assignments', () => {
  const run = randomBytes(4).toString('hex');
  const password = `hospital-pass-${run}`;
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let other: Hospital;
  let facility: string;
  let d1: string;
  let u1: string;
  let d2: string;
  let quality: Staff;
  let d1Manager: Staff;
  let nurse: Staff;
  let porter: Staff;
  let d2Person: Staff;
  let otherQuality: Staff;
  let otherPerson: Staff;
  let check: TrainingCheck;

  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
    patch: (url: string) => http().patch(url).set('Cookie', who.cookie),
    put: (url: string) => http().put(url).set('Cookie', who.cookie),
  });

  /** A course, published, for the matrix. */
  async function publishedCourse(code: string, ownerUnitId: string | null = null) {
    const made = (
      await as(quality)
        .post('/training/courses')
        .send({ code, name: { en: `Course ${code}` }, delivery: 'classroom', ownerId: quality.id, ownerUnitId, durationMinutes: 60, locales: ['en'] })
        .expect(201)
    ).body;
    const published = await as(quality)
      .post(`/training/courses/${made.id}/versions/draft/publish`)
      .send({ retrainingNeeded: false, password, revision: made.revision })
      .expect(200);
    return published.body as { id: string; code: string; revision: number };
  }

  const assignmentsOf = (userId: string, courseId: string) =>
    bench.owner.db
      .select({ id: trainingAssignments.id, status: trainingAssignments.status, reasons: trainingAssignments.reasons, dueOn: trainingAssignments.dueOn, withdrawnWhy: trainingAssignments.withdrawnWhy })
      .from(trainingAssignments)
      .where(and(eq(trainingAssignments.userId, userId), eq(trainingAssignments.courseId, courseId)));

  beforeAll(async () => {
    bench = await testBench('trn', run);
    h = await bench.createHospital('main');
    other = await bench.createHospital('other');
    facility = await bench.createUnit(h, 'facility', 'F', null);
    d1 = await bench.createUnit(h, 'department', 'D1', facility);
    u1 = await bench.createUnit(h, 'unit', 'U1', d1);
    d2 = await bench.createUnit(h, 'department', 'D2', facility);
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    d1Manager = await bench.createStaff(h, 'd1manager', { role: 'department_manager', orgUnitId: d1 });
    nurse = await bench.createStaff(h, 'nurse', { role: 'reporter', orgUnitId: null });
    porter = await bench.createStaff(h, 'porter', { role: 'reporter', orgUnitId: null });
    d2Person = await bench.createStaff(h, 'd2person', { role: 'reporter', orgUnitId: null });
    otherQuality = await bench.createStaff(other, 'otherquality', { role: 'quality_officer', orgUnitId: null });
    otherPerson = await bench.createStaff(other, 'otherperson', { role: 'reporter', orgUnitId: null });
    // Places: the nurse and the porter in U1 (beneath D1), one in D2.
    for (const [who, unit] of [[nurse, u1], [porter, u1], [d2Person, d2]] as const) {
      await http().patch(`/users/${who.id}`).set('Cookie', h.cookie).send({ orgUnitId: unit }).expect(200);
    }
    check = bench.app.get(TrainingCheck);
  }, 120_000);

  afterAll(() => bench.close());

  describe('job roles (core)', () => {
    it('answers 401, 403, 400 and 409, and keeps who held a job role when', async () => {
      await http().get('/job-roles').expect(401);
      await http().post('/job-roles').send({}).expect(401);
      await as(d1Manager).post('/job-roles').send({ code: 'nurse', name: { en: 'Nurse' } }).expect(403);
      await as(h).post('/job-roles').send({ code: 'Not Valid', name: { en: 'x' } }).expect(400);
      await as(h).post('/job-roles').send({ code: 'nurse', name: { ar: 'ممرض' } }).expect(400);
      const role = (await as(h).post('/job-roles').send({ code: 'nurse', name: { en: 'Registered nurse' } }).expect(201)).body;
      expect((await as(h).post('/job-roles').send({ code: 'nurse', name: { en: 'Again' } }).expect(409)).body.code).toBe('code_taken');
      // Read by anyone signed in, never by another client.
      expect((await as(nurse).get('/job-roles').expect(200)).body.items.map((r: { code: string }) => r.code)).toContain('nurse');
      expect((await as(otherQuality).get('/job-roles').expect(200)).body.items).toEqual([]);
      await as(otherQuality).patch(`/job-roles/${role.id}`).send({ active: false, revision: role.revision }).expect(403);
      await http().patch(`/job-roles/${role.id}`).set('Cookie', other.cookie).send({ active: false, revision: role.revision }).expect(404);
      expect((await as(h).patch(`/job-roles/${role.id}`).send({ name: { en: 'Nurse' }, revision: role.revision + 5 }).expect(409)).body.code).toBe('stale_job_role');
      const renamed = (await as(h).patch(`/job-roles/${role.id}`).send({ name: { en: 'Registered nurse (RN)' }, revision: role.revision }).expect(200)).body;
      expect(renamed.revision).toBe(role.revision + 1);
    });

    it('gives a person job roles within the reach of users.manage, and ends the ones dropped', async () => {
      const roles = (await as(h).get('/job-roles').expect(200)).body.items as { id: string; code: string }[];
      const nurseRole = roles.find((r) => r.code === 'nurse')!;
      const porterRole = (await as(h).post('/job-roles').send({ code: 'porter', name: { en: 'Porter' } }).expect(201)).body;
      await http().put(`/users/${nurse.id}/job-roles`).send({ jobRoleIds: [] }).expect(401);
      await as(nurse).put(`/users/${nurse.id}/job-roles`).send({ jobRoleIds: [nurseRole.id] }).expect(403);
      await as(h).put(`/users/${nurse.id}/job-roles`).send({ jobRoleIds: ['x'] }).expect(400);
      expect((await as(h).put(`/users/${nurse.id}/job-roles`).send({ jobRoleIds: [randomUUID()] }).expect(400)).body.code).toBe('unknown_job_role');
      await as(h).put(`/users/${otherPerson.id}/job-roles`).send({ jobRoleIds: [nurseRole.id] }).expect(404);
      await as(otherQuality).put(`/users/${nurse.id}/job-roles`).send({ jobRoleIds: [] }).expect(403);
      await http().put(`/users/${nurse.id}/job-roles`).set('Cookie', other.cookie).send({ jobRoleIds: [] }).expect(404);
      const set = (await as(h).put(`/users/${nurse.id}/job-roles`).send({ jobRoleIds: [nurseRole.id, porterRole.id] }).expect(200)).body;
      expect(set.items.map((r: { code: string }) => r.code)).toEqual(['nurse', 'porter']);
      await as(h).put(`/users/${nurse.id}/job-roles`).send({ jobRoleIds: [nurseRole.id] }).expect(200);
      await as(h).put(`/users/${porter.id}/job-roles`).send({ jobRoleIds: [porterRole.id] }).expect(200);
      expect((await as(h).get(`/users/${nurse.id}/job-roles`).expect(200)).body.items.map((r: { code: string }) => r.code)).toEqual(['nurse']);
      const held = await bench.owner.db.select().from(userJobRoles).where(eq(userJobRoles.userId, nurse.id));
      expect(held).toHaveLength(2);
      expect(held.find((r) => r.jobRoleId === porterRole.id)!.untilAt).not.toBeNull();
      const [entry] = await bench.owner.db
        .select({ changes: auditLog.changes })
        .from(auditLog)
        .where(and(eq(auditLog.action, 'user_job_roles_changed'), eq(auditLog.entityId, nurse.id)))
        .orderBy(auditLog.occurredAt)
        .limit(1);
      expect(entry.changes).toEqual({ before: [], jobRoles: [nurseRole.id, porterRole.id].sort((a, b) => (a < b ? -1 : 1)) });
    });
  });

  describe('the catalogue', () => {
    it('answers 401, 403, 400 and 404, and shows a course to staff only once published', async () => {
      await http().get('/training/courses').expect(401);
      await http().post('/training/courses').send({}).expect(401);
      const body = { code: 'FIRE-01', name: { en: 'Fire safety' }, delivery: 'online', ownerId: quality.id, ownerUnitId: null, durationMinutes: 45, renewalMonths: 12, locales: ['en'] };
      await as(nurse).post('/training/courses').send(body).expect(403);
      // A department manager keeps courses of their department, not the organization's.
      await as(d1Manager).post('/training/courses').send(body).expect(403);
      await as(quality).post('/training/courses').send({ ...body, code: 'fire 01' }).expect(400);
      await as(quality).post('/training/courses').send({ ...body, extra: true }).expect(400);
      expect((await as(quality).post('/training/courses').send({ ...body, locales: ['fr'] }).expect(400)).body.code).toBe('unsupported_language');
      expect((await as(quality).post('/training/courses').send({ ...body, ownerId: otherPerson.id }).expect(400)).body.code).toBe('unknown_owner');
      expect((await as(quality).post('/training/courses').send({ ...body, documentIds: [randomUUID()] }).expect(400)).body.code).toBe('unknown_document');
      const course = (await as(quality).post('/training/courses').send(body).expect(201)).body;
      expect(course.draft.version).toBe(1);
      expect(course.published).toBeNull();
      expect((await as(quality).post('/training/courses').send(body).expect(409)).body.code).toBe('code_taken');
      // Not published yet: its managers only.
      await as(nurse).get(`/training/courses/${course.id}`).expect(404);
      expect((await as(nurse).get('/training/courses').expect(200)).body.items.map((c: { code: string }) => c.code)).not.toContain('FIRE-01');
      await as(otherQuality).get(`/training/courses/${course.id}`).expect(404);
      await as(nurse).patch(`/training/courses/${course.id}`).send({ durationMinutes: 50, revision: course.revision }).expect(404);
      await as(d1Manager).patch(`/training/courses/${course.id}`).send({ durationMinutes: 50, revision: course.revision }).expect(404);
    });

    it('publishes a complete draft, signed, and retires the version before', async () => {
      const list = (await as(quality).get('/training/courses?q=FIRE').expect(200)).body.items;
      let course = (await as(quality).get(`/training/courses/${list[0].id}`).expect(200)).body;
      // An online course needs content.
      expect(
        (await as(quality).post(`/training/courses/${course.id}/versions/draft/publish`).send({ retrainingNeeded: false, password, revision: course.revision }).expect(400)).body.code,
      ).toBe('no_content');
      await as(quality).put(`/training/courses/${course.id}/versions/draft`).send({ content: [{ heading: null, text: { en: 'x' } }], links: [{ url: 'http://example.test/v', label: { en: 'Video' } }], revision: course.revision }).expect(400);
      expect(
        (await as(quality).put(`/training/courses/${course.id}/versions/draft`).send({ content: [{ heading: null, text: { ar: 'نص' } }], revision: course.revision }).expect(400)).body.code,
      ).toBe('unsupported_language');
      course = (
        await as(quality)
          .put(`/training/courses/${course.id}/versions/draft`)
          .send({
            content: [{ heading: { en: 'Raising the alarm' }, text: { en: 'Break the glass, call the number on the sign.' } }],
            links: [{ url: 'https://video.example.test/fire', label: { en: 'Fire safety video' } }],
            revision: course.revision,
          })
          .expect(200)
      ).body;
      expect((await as(quality).put(`/training/courses/${course.id}/versions/draft`).send({ name: { en: 'Fire' }, revision: course.revision - 1 }).expect(409)).body.code).toBe('stale_course');
      // A wrong password signs nothing.
      await as(quality).post(`/training/courses/${course.id}/versions/draft/publish`).send({ retrainingNeeded: false, password: 'wrong', revision: course.revision }).expect(401);
      const published = (
        await as(quality).post(`/training/courses/${course.id}/versions/draft/publish`).send({ retrainingNeeded: true, password, revision: course.revision }).expect(200)
      ).body;
      expect(published.published.version).toBe(1);
      // Nothing before it: no retraining.
      expect(published.published.retrainingNeeded).toBe(false);
      expect(published.draft).toBeNull();
      const [signature] = await bench.owner.db.select().from(signatures).where(eq(signatures.id, published.published.signatureId));
      expect(signature.subjectType).toBe('training_course_version');
      expect(signature.contentHash).toBe(contentHash(versionContent(published, { ...published.published })));
      expect(published.published.contentHash).toBe(signature.contentHash);
      // Now every member of staff reads it, without its drafts.
      const seen = (await as(nurse).get(`/training/courses/${course.id}`).expect(200)).body;
      expect(seen.manages).toBe(false);
      expect(seen.versions).toEqual([]);
      await as(nurse).put(`/training/courses/${course.id}/versions/draft`).send({ name: { en: 'Mine' }, revision: seen.revision }).expect(403);
      // A second version retires the first, and needs retraining if asked.
      const draft = (await as(quality).put(`/training/courses/${course.id}/versions/draft`).send({ changeSummary: { en: 'New assembly point' }, revision: published.revision }).expect(200)).body;
      expect(draft.draft.version).toBe(2);
      const second = (await as(quality).post(`/training/courses/${course.id}/versions/draft/publish`).send({ retrainingNeeded: true, password, revision: draft.revision }).expect(200)).body;
      expect(second.published.version).toBe(2);
      expect(second.published.retrainingNeeded).toBe(true);
      expect(second.versions.map((v: { status: string }) => v.status)).toEqual(['published', 'retired']);
    });
  });

  describe('the matrix and assignments', () => {
    let course: { id: string; code: string };
    let nurseRole: string;

    beforeAll(async () => {
      course = await publishedCourse('BLS-01');
      nurseRole = ((await as(h).get('/job-roles').expect(200)).body.items as { id: string; code: string }[]).find((r) => r.code === 'nurse')!.id;
    });

    it('answers 401, 403, 400, 404 and 409 for requirements', async () => {
      await http().get('/training/requirements').expect(401);
      await http().post('/training/requirements').send({}).expect(401);
      await as(nurse).get('/training/requirements').expect(403);
      await as(nurse).post('/training/requirements').send({ courseId: course.id, orgUnitId: d1, kind: 'mandatory' }).expect(403);
      // A department manager keeps the matrix of their department only.
      await as(d1Manager).post('/training/requirements').send({ courseId: course.id, orgUnitId: d2, kind: 'mandatory' }).expect(403);
      await as(quality).post('/training/requirements').send({ courseId: course.id, orgUnitId: d1, kind: 'always' }).expect(400);
      expect((await as(quality).post('/training/requirements').send({ courseId: randomUUID(), orgUnitId: d1, kind: 'mandatory' }).expect(400)).body.code).toBe('unknown_course');
      expect((await as(otherQuality).post('/training/requirements').send({ courseId: course.id, orgUnitId: null, kind: 'mandatory' }).expect(400)).body.code).toBe('unknown_course');
      const draftOnly = (await as(quality).post('/training/courses').send({ code: 'DRAFT-01', name: { en: 'Draft' }, delivery: 'classroom', ownerId: quality.id, ownerUnitId: null, durationMinutes: 30, locales: ['en'] }).expect(201)).body;
      expect((await as(quality).post('/training/requirements').send({ courseId: draftOnly.id, orgUnitId: d1, kind: 'mandatory' }).expect(409)).body.code).toBe('course_not_published');
    });

    it('assigns the people of a unit and beneath it who hold the job role, and withdraws when they no longer do', async () => {
      const res = await as(d1Manager).post('/training/requirements').send({ courseId: course.id, orgUnitId: d1, jobRoleId: nurseRole, kind: 'mandatory', dueDays: 14 }).expect(201);
      expect(res.body).toMatchObject({ dueDays: 14 });
      const made = res.body;
      expect(made).toMatchObject({ covers: 1, pending: true, dueDays: 14 });
      expect((await as(quality).post('/training/requirements').send({ courseId: course.id, orgUnitId: d1, jobRoleId: nurseRole, kind: 'recommended' }).expect(409)).body.code).toBe('requirement_exists');
      // Another client's check never touches this one.
      await check.run(new Date(), [other.id]);
      expect(await assignmentsOf(nurse.id, course.id)).toEqual([]);
      const first = await check.run(new Date(), [h.id]);
      expect(first.assigned).toBe(1);
      const [assignment] = await assignmentsOf(nurse.id, course.id);
      expect(assignment).toMatchObject({ status: 'open', reasons: ['requirement'] });
      expect(await assignmentsOf(porter.id, course.id)).toEqual([]);
      expect(await assignmentsOf(d2Person.id, course.id)).toEqual([]);
      // Once: a second run makes nothing more.
      expect((await check.run(new Date(), [h.id])).assigned).toBe(0);
      const mine = (await as(nurse).get('/training/me').expect(200)).body;
      expect(mine.items).toHaveLength(1);
      expect(mine.items[0]).toMatchObject({ state: 'due', course: { code: 'BLS-01' } });
      const told = await bench.owner.db.select().from(notifications).where(and(eq(notifications.userId, nurse.id), eq(notifications.kind, 'training_assigned')));
      expect(told).toHaveLength(1);
      expect(told[0].data).toMatchObject({ code: 'BLS-01', dueOn: assignment.dueOn });
      // The nurse's job role taken away: withdrawn, kept.
      await as(h).put(`/users/${nurse.id}/job-roles`).send({ jobRoleIds: [] }).expect(200);
      expect((await check.run(new Date(), [h.id])).withdrawn).toBe(1);
      expect(await assignmentsOf(nurse.id, course.id)).toMatchObject([{ status: 'withdrawn', withdrawnWhy: 'left_requirement' }]);
      // Back again: a new assignment.
      await as(h).put(`/users/${nurse.id}/job-roles`).send({ jobRoleIds: [nurseRole] }).expect(200);
      expect((await check.run(new Date(), [h.id])).assigned).toBe(1);
      // Ending the requirement withdraws it too.
      await as(quality).post(`/training/requirements/${made.id}/end`).send({ reason: 'Moved to the site-wide line', revision: made.revision + 9 }).expect(409);
      await as(quality).post(`/training/requirements/${made.id}/end`).send({ reason: 'Moved to the site-wide line', revision: made.revision }).expect(200);
      expect((await check.run(new Date(), [h.id])).withdrawn).toBe(1);
      const list = (await as(quality).get(`/training/requirements?courseId=${course.id}&includeEnded=true`).expect(200)).body.items;
      expect(list).toHaveLength(1);
      expect(list[0].active).toBe(false);
    });

    it('lets a manager ask, move and withdraw, within their reach, and reminds once per due day', async () => {
      const today = new Date().toISOString().slice(0, 10);
      const due = new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10);
      await http().post('/training/assignments').send({}).expect(401);
      await as(nurse).post('/training/assignments').send({ courseId: course.id, userIds: [porter.id], dueOn: due, reason: 'After the incident' }).expect(403);
      await as(quality).post('/training/assignments').send({ courseId: course.id, userIds: [porter.id], dueOn: due }).expect(400);
      // Out of reach, or of another client, alike.
      expect((await as(d1Manager).post('/training/assignments').send({ courseId: course.id, userIds: [d2Person.id], dueOn: due, reason: 'x' }).expect(400)).body.code).toBe('unknown_person');
      expect((await as(quality).post('/training/assignments').send({ courseId: course.id, userIds: [otherPerson.id], dueOn: due, reason: 'x' }).expect(400)).body.code).toBe('unknown_person');
      const asked = (await as(d1Manager).post('/training/assignments').send({ courseId: course.id, userIds: [porter.id], dueOn: due, reason: 'After the incident' }).expect(201)).body;
      expect(asked).toEqual({ asked: 1, made: 1 });
      const [open] = (await assignmentsOf(porter.id, course.id)).filter((a) => a.status === 'open');
      // Its person and the readers of their training read it; nobody else.
      const seen = (await as(porter).get(`/training/assignments/${open.id}`).expect(200)).body;
      expect(seen.moves).toEqual([]);
      await as(d2Person).get(`/training/assignments/${open.id}`).expect(404);
      await as(otherQuality).get(`/training/assignments/${open.id}`).expect(404);
      await as(porter).post(`/training/assignments/${open.id}/due`).send({ dueOn: due, reason: 'x', revision: seen.revision }).expect(403);
      await as(d1Manager).post(`/training/assignments/${open.id}/due`).send({ dueOn: '2000-01-01', reason: 'x', revision: seen.revision }).expect(400);
      const later = new Date(Date.now() + 40 * 86_400_000).toISOString().slice(0, 10);
      const moved = (await as(d1Manager).post(`/training/assignments/${open.id}/due`).send({ dueOn: later, reason: 'On leave', revision: seen.revision }).expect(200)).body;
      expect(moved).toMatchObject({ dueOn: later, originalDueOn: due });
      // The list, within reach.
      const listed = (await as(d1Manager).get(`/training/assignments?courseId=${course.id}&state=open`).expect(200)).body;
      expect(listed.items.map((a: { userId: string }) => a.userId)).toContain(porter.id);
      expect((await as(otherQuality).get(`/training/assignments?courseId=${course.id}`).expect(200)).body.total).toBe(0);
      await as(nurse).get('/training/assignments').expect(403);
      // Overdue: told once for that due day.
      await bench.owner.db.update(trainingAssignments).set({ dueOn: '2020-01-01' }).where(eq(trainingAssignments.id, open.id));
      expect((await check.run(new Date(), [h.id])).notified).toBeGreaterThanOrEqual(1);
      await check.run(new Date(), [h.id]);
      const overdue = await bench.owner.db.select().from(notifications).where(and(eq(notifications.trainingAssignmentId, open.id), eq(notifications.kind, 'training_overdue')));
      expect(overdue).toHaveLength(1);
      expect((await as(porter).get('/training/me').expect(200)).body.items.find((a: { id: string }) => a.id === open.id).state).toBe('overdue');
      // Withdrawn by a manager, with a reason; then it changes no more.
      const current = (await as(d1Manager).get(`/training/assignments/${open.id}`).expect(200)).body;
      await as(d1Manager).post(`/training/assignments/${open.id}/withdraw`).send({ reason: 'Left the unit', revision: current.revision }).expect(200);
      expect((await as(d1Manager).post(`/training/assignments/${open.id}/withdraw`).send({ reason: 'Again', revision: current.revision }).expect(409)).body.code).toBe('not_open');
      expect(today <= later).toBe(true);
    });
  });

  describe('the morning digest', () => {
    it('names the training due within 7 days or overdue, by code and count only, to its person', async () => {
      const course = (await as(quality).get('/training/courses?q=BLS-01').expect(200)).body.items[0];
      const soon = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
      const later = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
      await as(quality).post('/training/assignments').send({ courseId: course.id, userIds: [porter.id], dueOn: soon, reason: 'Before the audit' }).expect(201);
      await as(quality).post('/training/assignments').send({ courseId: course.id, userIds: [d2Person.id], dueOn: later, reason: 'Next quarter' }).expect(201);
      const worker = bench.app.get(EmailWorker, { strict: false });
      const hour = worker.digestHour;
      worker.digestHour = 0;
      try {
        await worker.run(new Date(), [h.id]);
      } finally {
        worker.digestHour = hour;
      }
      const { rows: mails } = await bench.owner.db.execute<{ user_id: string; category: string; text_body: string; html_body: string }>(sql`
        select q.user_id, q.category, o.text_body, o.html_body
        from email_outbox o join email_queue q on q.id = o.queue_id
        where o.tenant_id = ${h.id} and q.category = 'daily_digest'`);
      const porters = mails.find((m) => m.user_id === porter.id)!;
      expect(porters.text_body).toMatch(/Training due: 1/);
      expect(porters.text_body).toContain('BLS-01');
      expect(porters.text_body).toContain('/en/training');
      // The code, never the course's name or the reason given.
      expect(porters.text_body).not.toContain('Course BLS-01');
      expect(porters.html_body).not.toContain('Before the audit');
      // Due in 30 days: not yet in anyone's digest.
      const theirs = mails.find((m) => m.user_id === d2Person.id);
      expect(theirs?.text_body ?? '').not.toContain('Training due');
    });
  });

  describe('settings', () => {
    it('are read by anyone, and changed for the whole organization only', async () => {
      await http().get('/training/settings').expect(401);
      const settings = (await as(nurse).get('/training/settings').expect(200)).body;
      expect(settings).toMatchObject({ defaultDueDays: 30, complianceTarget: 90 });
      await as(d1Manager).patch('/training/settings').send({ defaultDueDays: 20, revision: settings.revision }).expect(403);
      await as(quality).patch('/training/settings').send({ defaultDueDays: 0, revision: settings.revision }).expect(400);
      const changed = (await as(quality).patch('/training/settings').send({ defaultDueDays: 20, revision: settings.revision }).expect(200)).body;
      expect(changed).toMatchObject({ defaultDueDays: 20, revision: settings.revision + 1 });
      expect((await as(quality).patch('/training/settings').send({ defaultDueDays: 21, revision: settings.revision }).expect(409)).body.code).toBe('stale_settings');
      expect((await as(otherQuality).get('/training/settings').expect(200)).body.defaultDueDays).toBe(30);
    });
  });
});
