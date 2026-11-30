import '../src/env.js';
import { randomBytes } from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import pg from 'pg';
import { auditLog, trainingCourseVersions } from '../src/database/schema.js';
import { requireEnv } from '../src/env.js';
import { TrainingCheck } from '../src/training/training-check.service.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * Security review 25 of training, the items left over (docs/specs/
 * training.md, "Security review 25, as folded in"):
 * - M4: a course's languages are set per version, through its draft;
 * - L6: drafts audited, the check's dropped reasons counted, records
 *   audited as `training_record`;
 * - L7: requirement counts and job roles only within reach;
 * - L9: the check's lock is the client's own.
 */
describe('training: security review 25, the rest', () => {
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
  let check: TrainingCheck;

  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
    put: (url: string) => http().put(url).set('Cookie', who.cookie),
    patch: (url: string) => http().patch(url).set('Cookie', who.cookie),
  });
  const day = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
  const auditOf = (action: string, entityId: string) =>
    bench.owner.db
      .select({ entityType: auditLog.entityType, entityId: auditLog.entityId, changes: auditLog.changes })
      .from(auditLog)
      .where(and(eq(auditLog.tenantId, h.id), eq(auditLog.action, action), eq(auditLog.entityId, entityId)))
      .orderBy(desc(auditLog.occurredAt), desc(auditLog.id));

  async function course(code: string, locales = ['en']) {
    const made = (
      await as(quality)
        .post('/training/courses')
        .send({ code, name: { en: `Course ${code}` }, delivery: 'online', ownerId: quality.id, ownerUnitId: null, durationMinutes: 30, renewalMonths: 12, locales })
        .expect(201)
    ).body;
    const draft = (await as(quality).put(`/training/courses/${made.id}/versions/draft`).send({ content: [{ heading: null, text: { en: 'Text.' } }], revision: made.revision }).expect(200)).body;
    return (await as(quality).post(`/training/courses/${made.id}/versions/draft/publish`).send({ retrainingNeeded: false, password, revision: draft.revision }).expect(200)).body;
  }

  beforeAll(async () => {
    bench = await testBench('trr', run);
    check = bench.app.get(TrainingCheck);
    h = await bench.createHospital('main', { locales: ['en', 'ar'] });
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

  it('M4: a new version sets the languages, complete in each, the client’s among them; a published version keeps them', async () => {
    const c = await course('M4-10');
    expect(c.published).toMatchObject({ locales: ['en'] });
    // On the course, fixed once published; on the draft, set freely.
    expect((await as(quality).patch(`/training/courses/${c.id}`).send({ locales: ['en', 'ar'], revision: c.revision }).expect(409)).body.code).toBe('locales_fixed');
    const put = (body: Record<string, unknown>, revision: number) => as(quality).put(`/training/courses/${c.id}/versions/draft`).send({ ...body, revision });
    expect((await put({ locales: ['ar'] }, c.revision).expect(400)).body.code).toBe('missing_language');
    expect((await put({ locales: ['en', 'fr'] }, c.revision).expect(400)).body.code).toBe('unsupported_language');
    // Arabic text is refused while the draft is in English only.
    expect((await put({ name: { en: 'Course M4-10', ar: 'دورة' } }, c.revision).expect(400)).body.code).toBe('unsupported_language');
    let draft = (await put({ locales: ['en', 'ar'] }, c.revision).expect(200)).body;
    expect(draft.draft).toMatchObject({ locales: ['en', 'ar'] });
    // Not complete in Arabic yet: not published.
    const publish = (revision: number) =>
      as(quality).post(`/training/courses/${c.id}/versions/draft/publish`).send({ retrainingNeeded: false, password, revision });
    expect((await publish(draft.revision).expect(400)).body.code).toBe('missing_language');
    draft = (
      await put(
        { name: { en: 'Course M4-10', ar: 'دورة M4-10' }, content: [{ heading: null, text: { en: 'Text.', ar: 'نص.' } }], changeSummary: { en: 'Arabic added' } },
        draft.revision,
      ).expect(200)
    ).body;
    // The change summary too must be complete.
    expect((await publish(draft.revision).expect(400)).body.code).toBe('missing_language');
    draft = (await put({ changeSummary: { en: 'Arabic added', ar: 'أُضيفت العربية' } }, draft.revision).expect(200)).body;
    const published = (await publish(draft.revision).expect(200)).body;
    expect(published.locales).toEqual(['en', 'ar']);
    expect(published.published).toMatchObject({ version: 2, locales: ['en', 'ar'] });
    // The database keeps a published version's languages.
    await expect(
      bench.owner.db.update(trainingCourseVersions).set({ locales: ['en'] }).where(eq(trainingCourseVersions.id, published.published.id)),
    ).rejects.toMatchObject({ cause: { constraint: 'training_course_versions_fixed' } });
  }, 30_000);

  it('L6: a draft written is audited with what changed, and a record is audited as itself', async () => {
    const c = await course('L6-10');
    const audits = await auditOf('training_course_draft_saved', c.id);
    expect(audits[0].changes).toEqual({ version: 1, changed: ['content'] });
    const put = (await as(quality).put(`/training/courses/${c.id}/versions/draft`).send({ locales: ['en', 'ar'], revision: c.revision }).expect(200)).body;
    expect((await auditOf('training_course_draft_saved', c.id))[0].changes).toEqual({ version: 2, changed: ['locales'], locales: ['en', 'ar'] });
    expect(put.revision).toBe(c.revision + 1);
    await as(quality).post('/training/assignments').send({ courseId: c.id, userIds: [d1Person.id], dueOn: day(10), reason: 'For the ward' }).expect(201);
    const record = (await as(d1Person).post(`/training/courses/${c.id}/complete`).send({ password }).expect(201)).body;
    const [completed] = await auditOf('training_completed', record.id);
    expect(completed).toMatchObject({ entityType: 'training_record', entityId: record.id, changes: { courseId: c.id, version: 1 } });
  }, 30_000);

  it('L9 and L6: the check’s lock is the client’s own, and the reasons it drops are counted', async () => {
    const c = await course('L9-10');
    const line = (await as(quality).post('/training/requirements').send({ courseId: c.id, orgUnitId: d1, kind: 'mandatory' }).expect(201)).body;
    const other = new pg.Client({ connectionString: requireEnv('DATABASE_URL') });
    await other.connect();
    try {
      // Held under this client's key, its run is passed over.
      await other.query('select pg_advisory_lock(hashtextextended($1, 0))', [`trustline.training-check.${h.id}`]);
      expect((await check.run(new Date(), [h.id])).assigned).toBe(0);
      await other.query('select pg_advisory_unlock(hashtextextended($1, 0))', [`trustline.training-check.${h.id}`]);
      // The old pair of 32-bit keys, which two clients could share, no longer stops it.
      await other.query("select pg_advisory_lock(hashtext('training_check'), hashtext($1))", [h.id]);
      expect((await check.run(new Date(), [h.id])).assigned).toBeGreaterThan(0);
      await other.query("select pg_advisory_unlock(hashtext('training_check'), hashtext($1))", [h.id]);
    } finally {
      await other.end();
    }
    // Asked by a manager as well; the requirement ended: the matrix's reason
    // is dropped, kept open for the manager's, and counted.
    await as(quality).post('/training/assignments').send({ courseId: c.id, userIds: [d1Person.id], dueOn: day(10), reason: 'For the ward' }).expect(201);
    await as(quality).post(`/training/requirements/${line.id}/end`).send({ reason: 'Moved', revision: line.revision }).expect(200);
    await check.run(new Date(), [h.id]);
    const [entry] = await auditOf('training_assigned_by_system', h.id);
    expect(entry.changes).toMatchObject({ reasonsDropped: 1 });
  }, 30_000);

  it('L7: requirement counts and job roles only within reach', async () => {
    const c = await course('L7-10');
    await as(quality).post('/training/requirements').send({ courseId: c.id, orgUnitId: null, kind: 'mandatory' }).expect(201);
    await as(quality).post('/training/requirements').send({ courseId: c.id, orgUnitId: d1, kind: 'recommended' }).expect(201);
    await check.run(new Date(), [h.id]);
    // Reads training and manages people in D1 only.
    await bench.createRole(h, 'd1_lead', ['training.view', 'users.manage']);
    const d1Lead = await bench.createStaff(h, 'd1lead', { role: 'd1_lead', orgUnitId: d1 });
    const lines = (await as(d1Lead).get(`/training/requirements?courseId=${c.id}`).expect(200)).body.items;
    expect(lines.find((l: { orgUnitId: string | null }) => l.orgUnitId === null).openAssignments).toBeNull();
    expect(typeof lines.find((l: { orgUnitId: string | null }) => l.orgUnitId === d1).openAssignments).toBe('number');
    const all = (await as(quality).get(`/training/requirements?courseId=${c.id}`).expect(200)).body.items;
    expect(all.every((l: { openAssignments: number | null }) => typeof l.openAssignments === 'number')).toBe(true);
    // Job roles: read and set in D1 only; D2's are unknown to them.
    await as(d1Lead).get(`/users/${d1Person.id}/job-roles`).expect(200);
    await as(d1Lead).get(`/users/${d2Person.id}/job-roles`).expect(404);
    await as(d1Lead).put(`/users/${d2Person.id}/job-roles`).send({ jobRoleIds: [] }).expect(404);
    await as(d1Lead).put(`/users/${d1Person.id}/job-roles`).send({ jobRoleIds: [] }).expect(200);
  }, 30_000);
});
