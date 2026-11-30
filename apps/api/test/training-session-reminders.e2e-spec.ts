import '../src/env.js';
import { randomBytes } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { notifications, trainingSessions } from '../src/database/schema.js';
import { TrainingCheck } from '../src/training/training-check.service.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * The training check's reminders about sessions (docs/specs/training.md,
 * "Expiry, renewal and reminders"): the day before, to the list and the
 * trainers; two days after one that is not signed off, to the trainers and
 * the course's managers. Each once.
 */
describe('training: session reminders', () => {
  const run = randomBytes(4).toString('hex');
  const password = `hospital-pass-${run}`;
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let other: Hospital;
  let quality: Staff;
  let trainer: Staff;
  let attendee: Staff;
  let check: TrainingCheck;

  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
    put: (url: string) => http().put(url).set('Cookie', who.cookie),
  });
  const told = (sessionId: string, kind: 'training_session_tomorrow' | 'training_session_not_signed_off') =>
    bench.owner.db.select().from(notifications).where(and(eq(notifications.trainingSessionId, sessionId), eq(notifications.kind, kind)));

  beforeAll(async () => {
    bench = await testBench('trsr', run);
    h = await bench.createHospital('main');
    other = await bench.createHospital('other');
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    trainer = await bench.createStaff(h, 'trainer', { role: 'reporter', orgUnitId: null });
    attendee = await bench.createStaff(h, 'attendee', { role: 'reporter', orgUnitId: null });
    check = bench.app.get(TrainingCheck);
  }, 120_000);

  afterAll(() => bench.close());

  async function session(code: string, startsAt: Date, endsAt: Date) {
    const made = (
      await as(quality)
        .post('/training/courses')
        .send({ code, name: { en: `Course ${code}` }, delivery: 'classroom', ownerId: quality.id, ownerUnitId: null, durationMinutes: 60, locales: ['en'] })
        .expect(201)
    ).body;
    const draft = (await as(quality).put(`/training/courses/${made.id}/versions/draft`).send({ content: [{ heading: null, text: { en: 'Text.' } }], revision: made.revision }).expect(200)).body;
    await as(quality).post(`/training/courses/${made.id}/versions/draft/publish`).send({ retrainingNeeded: false, password, revision: draft.revision }).expect(200);
    const planned = (
      await as(quality)
        .post('/training/sessions')
        .send({ courseId: made.id, orgUnitId: null, startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString(), place: { en: 'Room' }, locale: 'en', trainerIds: [trainer.id] })
        .expect(201)
    ).body;
    return (await as(quality).put(`/training/sessions/${planned.id}/people`).send({ add: [attendee.id], revision: planned.revision }).expect(200)).body as { id: string; reference: string };
  }

  it('reminds the list and trainers the day before, and the trainers and managers of one not signed off, once each', async () => {
    const tomorrow = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate() + 1, 10));
    const soon = await session('REM-01', tomorrow, new Date(+tomorrow + 3_600_000));
    const ended = new Date(Date.now() - 3 * 86_400_000);
    // Planned in the past by the owner role, as a session never signed off.
    const past = await session('REM-02', new Date(Date.now() + 86_400_000 * 5), new Date(Date.now() + 86_400_000 * 5 + 3_600_000));
    await bench.owner.db.update(trainingSessions).set({ startsAt: new Date(+ended - 3_600_000), endsAt: ended }).where(eq(trainingSessions.id, past.id));
    await check.run(new Date(), [other.id]);
    expect(await told(soon.id, 'training_session_tomorrow')).toEqual([]);
    await check.run(new Date(), [h.id]);
    await check.run(new Date(), [h.id]);
    const tomorrowTold = await told(soon.id, 'training_session_tomorrow');
    expect(tomorrowTold.map((n) => n.userId).sort()).toEqual([trainer.id, attendee.id].sort());
    expect(tomorrowTold[0].data).toMatchObject({ reference: soon.reference, code: 'REM-01', serious: false });
    const late = await told(past.id, 'training_session_not_signed_off');
    expect(late.map((n) => n.userId).sort()).toEqual([trainer.id, quality.id, h.adminId].sort());
    // Not the day before for the one that ended, nor late for tomorrow's.
    expect(await told(past.id, 'training_session_tomorrow')).toEqual([]);
    expect(await told(soon.id, 'training_session_not_signed_off')).toEqual([]);
    // In the bell, with the session to open.
    const bell = (await as(attendee).get('/notifications?pageSize=50').expect(200)).body.items.find((n: { kind: string }) => n.kind === 'training_session_tomorrow');
    expect(bell.trainingSession).toEqual({ id: soon.id });
  });
});
