import '../src/env.js';
import { randomBytes } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { tenants } from '../src/database/schema.js';
import { EmailWorker } from '../src/email/email-worker.service.js';
import { dayOf, shiftDay } from '../src/i18n/time-zones.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * The morning digest's training sections (docs/specs/training.md, "Email"):
 * training expiring, sessions in the next 7 days, and for those who manage
 * the course or teach the session, sessions to sign off and courses where
 * someone has used every quiz attempt; by code or reference, never a name; only
 * what the reader may see.
 */
describe('the morning digest: training', () => {
  const run = randomBytes(4).toString('hex');
  const password = `hospital-pass-${run}`;
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let today: string;
  let d1: string;
  let quality: Staff;
  let d1Manager: Staff;
  let d2Manager: Staff;
  let learner: Staff;
  let trainer: Staff;

  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
    put: (url: string) => http().put(url).set('Cookie', who.cookie),
  });
  const day = (n: number) => shiftDay(today, n);
  const course = async (code: string, delivery: 'online' | 'classroom', quiz = false, extra: Record<string, unknown> = {}) => {
    let made = (
      await as(quality)
        .post('/training/courses')
        .send({ code, name: { en: `Course ${code}` }, delivery, ownerId: quality.id, ownerUnitId: d1, durationMinutes: 30, renewalMonths: 12, locales: ['en'], ...extra })
        .expect(201)
    ).body;
    const id = made.id as string;
    made = (await as(quality).put(`/training/courses/${id}/versions/draft`).send({ content: [{ heading: null, text: { en: 'Text.' } }], revision: made.revision }).expect(200)).body;
    if (quiz) {
      const q = { prompt: { en: 'Which?' }, kind: 'single', options: [{ key: 'a', label: { en: 'Right' }, correct: true }, { key: 'b', label: { en: 'Wrong' }, correct: false }] };
      await as(quality).put(`/training/courses/${id}/quiz`).send({ passMark: 100, maxAttempts: 1, questions: [q], revision: made.revision }).expect(200);
    }
    const page = (await as(quality).get(`/training/courses/${id}`).expect(200)).body;
    await as(quality).post(`/training/courses/${id}/versions/draft/publish`).send({ retrainingNeeded: false, password, revision: page.revision }).expect(200);
    return { id, code };
  };
  const digestOf = async (who: Staff) => {
    const { rows } = await bench.owner.db.execute<{ text_body: string }>(sql`
      select o.text_body from email_outbox o join email_queue q on q.id = o.queue_id
      where o.tenant_id = ${h.id} and q.user_id = ${who.id} and q.category = 'daily_digest'`);
    return rows.map((r) => r.text_body).join('\n');
  };

  beforeAll(async () => {
    bench = await testBench('trdig', run);
    h = await bench.createHospital('main');
    const [tenant] = await bench.owner.db.select({ timeZone: tenants.timeZone }).from(tenants).where(eq(tenants.id, h.id));
    today = dayOf(new Date(), tenant.timeZone);
    d1 = await bench.createUnit(h, 'department', 'D1', null);
    const d2 = await bench.createUnit(h, 'department', 'D2', null);
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    d1Manager = await bench.createStaff(h, 'd1manager', { role: 'department_manager', orgUnitId: d1 });
    d2Manager = await bench.createStaff(h, 'd2manager', { role: 'department_manager', orgUnitId: d2 });
    learner = await bench.createStaff(h, 'learner', { role: 'reporter', orgUnitId: d1 });
    trainer = await bench.createStaff(h, 'trainer', { role: 'reporter', orgUnitId: null });
    // The learner works in D1, where the sessions' people come from.
    await http().patch(`/users/${learner.id}`).set('Cookie', h.cookie).send({ orgUnitId: d1 }).expect(200);
  }, 120_000);

  afterAll(() => bench.close());

  it('lists expiring training, coming sessions, sessions to sign off and people out of attempts, to whom each concerns', async () => {
    // Expiring: a renewal due in 30 days (made by the daily check as a record nears its expiry).
    const renew = await course(`R-${run}`.toUpperCase().slice(0, 12), 'online');
    await as(quality).post('/training/assignments').send({ courseId: renew.id, userIds: [learner.id], dueOn: day(30), reason: 'Renewal' }).expect(201);
    await bench.owner.db.execute(sql`update training_assignments set reasons = array['renewal'] where course_id = ${renew.id}`);
    // A session in 2 days the learner attends; one ended 4 days ago, not signed off.
    const classroom = await course(`C-${run}`.toUpperCase().slice(0, 12), 'classroom');
    const session = async (startsInHours: number) => {
      const made = (
        await as(d1Manager)
          .post('/training/sessions')
          .send({
            courseId: classroom.id,
            orgUnitId: d1,
            startsAt: new Date(Date.now() + startsInHours * 3_600_000).toISOString(),
            endsAt: new Date(Date.now() + (startsInHours + 1) * 3_600_000).toISOString(),
            place: { en: 'Room 2' },
            locale: 'en',
            trainerIds: [trainer.id],
            capacity: 5,
          })
          .expect(201)
      ).body;
      return (await as(d1Manager).put(`/training/sessions/${made.id}/people`).send({ add: [learner.id], revision: made.revision }).expect(200)).body as { id: string; reference: string };
    };
    const coming = await session(48);
    const ended = await session(1);
    await bench.owner.db.execute(sql`update training_sessions set starts_at = starts_at - interval '5 days', ends_at = ends_at - interval '5 days' where id = ${ended.id}`);
    // Out of attempts: one attempt, failed.
    const quizzed = await course(`Q-${run}`.toUpperCase().slice(0, 12), 'online', true);
    await as(quality).post('/training/assignments').send({ courseId: quizzed.id, userIds: [learner.id], dueOn: day(20), reason: 'Everyone' }).expect(201);
    const attempt = (await as(learner).post(`/training/courses/${quizzed.id}/attempts`).expect(201)).body;
    await as(learner).post(`/training/attempts/${attempt.id}/submit`).send({ answers: Object.fromEntries(attempt.questions.map((x: { id: string }) => [x.id, ['b']])) }).expect(200);

    const worker = bench.app.get(EmailWorker, { strict: false });
    const hour = worker.digestHour;
    worker.digestHour = 0;
    try {
      await worker.run(new Date(), [h.id]);
    } finally {
      worker.digestHour = hour;
    }
    const learners = await digestOf(learner);
    expect(learners).toContain('Training expiring within 60 days: 1');
    expect(learners).toContain(renew.code);
    expect(learners).toContain('Training sessions in the next 7 days: 1');
    expect(learners).toContain(coming.reference);
    expect(learners).toContain(`/en/training/sessions/${coming.id}`);
    // Nothing a learner does not manage.
    expect(learners).not.toContain('to sign off');
    expect(learners).not.toContain('used every quiz attempt');
    // The trainer: teaching the coming session, and the ended one to sign off.
    const trainers = await digestOf(trainer);
    expect(trainers).toContain('Training sessions in the next 7 days: 1');
    expect(trainers).toContain('Training sessions to sign off: 1');
    expect(trainers).toContain(ended.reference);
    // D1's manager manages the courses (training.manage over D1): sign-off and attempts, never the person's name.
    const managers = await digestOf(d1Manager);
    expect(managers).toContain('Training sessions to sign off: 1');
    expect(managers).toContain('Courses where someone has used every quiz attempt: 1');
    expect(managers).toContain(quizzed.code);
    expect(managers).toContain(`/en/training/courses/${quizzed.id}`);
    expect(managers).not.toContain('learner');
    // Another unit's manager: none of it.
    const others = await digestOf(d2Manager);
    expect(others).not.toContain('to sign off');
    expect(others).not.toContain('used every quiz attempt');
  }, 120_000);

  it('lists a course whose linked procedure published a new version after the course’s own, to whom manages the course', async () => {
    // People of their own, whose morning digest is not yet sent today.
    await bench.createRole(h, 'writer', ['policies.view', 'policies.manage']);
    const writer = await bench.createStaff(h, 'writer', { role: 'writer', orgUnitId: null });
    const authority = await bench.createStaff(h, 'authority', { role: 'approving_authority', orgUnitId: null });
    const owner = await bench.createStaff(h, 'courseowner', { role: 'reporter', orgUnitId: d1 });
    const policies = (path: string) => `/policies${path}`;
    const decide = async (doc: { id: string }, version: { id: string; revision: number; status?: string }) => {
      let v = version;
      for (const [who, step] of [
        [writer, 'submit'],
        [quality, 'approve'],
        [authority, 'approve'],
        [writer, 'publish'],
      ] as const) {
        v = (
          await as(who)
            .post(policies(`/documents/${doc.id}/versions/${v.id}/${step}`))
            .send({ revision: v.revision, ...(step === 'approve' && { password }) })
            .expect(200)
        ).body;
      }
      return v;
    };
    // A procedure, published (version 1).
    const types = Object.fromEntries((await as(writer).get(policies('/types')).expect(200)).body.map((t: { code: string; id: string }) => [t.code, t.id]));
    const categories = Object.fromEntries((await as(writer).get(policies('/categories')).expect(200)).body.map((t: { code: string; id: string }) => [t.code, t.id]));
    const doc = (
      await as(writer)
        .post(policies('/documents'))
        .send({ typeId: types.procedure, categoryId: categories.SAF, title: { en: `Hand hygiene ${run}` }, ownerId: writer.id, ownerUnitId: d1 })
        .expect(201)
    ).body;
    let v1 = (await as(writer).get(policies(`/documents/${doc.id}/versions/${doc.inProgress.id}`)).expect(200)).body;
    v1 = (
      await http()
        .patch(policies(`/documents/${doc.id}/versions/${v1.id}`))
        .set('Cookie', writer.cookie)
        .send({ content: { en: { purpose: 'Why.', scope: 'Who.', responsibilities: 'Whose.', steps: '1. First.' } }, revision: v1.revision })
        .expect(200)
    ).body;
    await decide(doc, v1);
    // A course teaching it, published now: up to date.
    const taught = await course(`H-${run}`.toUpperCase().slice(0, 12), 'online', false, { ownerId: owner.id, documentIds: [doc.id] });
    // The procedure re-issued (version 2), after the course's version.
    let v2 = (await as(writer).post(policies(`/documents/${doc.id}/versions`)).expect(201)).body;
    v2 = (
      await http()
        .patch(policies(`/documents/${doc.id}/versions/${v2.id}`))
        .set('Cookie', writer.cookie)
        .send({ revision: v2.revision, changeSummary: { en: 'Re-issued.' }, content: { en: { steps: '1. First.\n2. Then.' } } })
        .expect(200)
    ).body;
    const published = await decide(doc, v2);
    expect(published.status).toBe('published');
    // A second course on it, published after version 2: up to date, not listed.
    const current = await course(`J-${run}`.toUpperCase().slice(0, 12), 'online', false, { ownerId: owner.id, documentIds: [doc.id] });

    // The test before already queued today's digests for this client: queue them again.
    await bench.owner.db.execute(sql`update email_settings set digests_queued_on = null where tenant_id = ${h.id}`);
    const worker = bench.app.get(EmailWorker, { strict: false });
    const hour = worker.digestHour;
    worker.digestHour = 0;
    try {
      await worker.run(new Date(), [h.id]);
    } finally {
      worker.digestHour = hour;
    }
    const owners = await digestOf(owner);
    expect(owners).toContain('Courses with a linked document revised since their current version: 1');
    expect(owners).toContain(taught.code);
    expect(owners).toContain(`/en/training/courses/${taught.id}`);
    expect(owners).not.toContain(current.code);
    // Not to whoever does not manage the course: the writer, another unit's manager.
    expect(await digestOf(writer)).not.toContain('linked document revised');
    expect(await digestOf(d2Manager)).not.toContain('linked document revised');
  }, 120_000);
});
