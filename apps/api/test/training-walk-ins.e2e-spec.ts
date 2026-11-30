import '../src/env.js';
import { randomBytes } from 'node:crypto';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * A walk-in on a trainer's shared device (docs/specs/training.md, "Signed
 * attendance"): found by exact employee number or email, never by a
 * search that lists people, then signing with their own password.
 */
describe('training: walk-ins on a shared device', () => {
  const run = randomBytes(4).toString('hex');
  const password = `hospital-pass-${run}`;
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let other: Hospital;
  let quality: Staff;
  let trainer: Staff;
  let walker: Staff;
  let listed: Staff;
  let otherQuality: Staff;
  let courseId: string;

  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
    put: (url: string) => http().put(url).set('Cookie', who.cookie),
  });

  async function signingSession(walkIns: boolean) {
    let s = (
      await as(quality)
        .post('/training/sessions')
        .send({
          courseId,
          orgUnitId: null,
          startsAt: new Date(Date.now() - 10 * 60_000).toISOString(),
          endsAt: new Date(Date.now() + 50 * 60_000).toISOString(),
          place: { en: 'Room' },
          locale: 'en',
          trainerIds: [trainer.id],
          walkIns,
        })
        .expect(201)
    ).body;
    s = (await as(quality).put(`/training/sessions/${s.id}/people`).send({ add: [listed.id], revision: s.revision }).expect(200)).body;
    return (await as(trainer).post(`/training/sessions/${s.id}/signing/open`).send({ revision: s.revision }).expect(200)).body as { id: string };
  }

  beforeAll(async () => {
    bench = await testBench('trwi', run);
    h = await bench.createHospital('main');
    other = await bench.createHospital('other');
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    trainer = await bench.createStaff(h, 'trainer', { role: 'reporter', orgUnitId: null });
    walker = await bench.createStaff(h, 'walker', { role: 'reporter', orgUnitId: null });
    listed = await bench.createStaff(h, 'listed', { role: 'reporter', orgUnitId: null });
    otherQuality = await bench.createStaff(other, 'otherquality', { role: 'quality_officer', orgUnitId: null });
    await http().patch(`/users/${walker.id}`).set('Cookie', h.cookie).send({ employeeNumber: `EMP-${run}` }).expect(200);
    const made = (
      await as(quality)
        .post('/training/courses')
        .send({ code: 'WALK-01', name: { en: 'Course' }, delivery: 'classroom', ownerId: quality.id, ownerUnitId: null, durationMinutes: 60, locales: ['en'] })
        .expect(201)
    ).body;
    const draft = (await as(quality).put(`/training/courses/${made.id}/versions/draft`).send({ content: [{ heading: null, text: { en: 'Text.' } }], revision: made.revision }).expect(200)).body;
    await as(quality).post(`/training/courses/${made.id}/versions/draft/publish`).send({ retrainingNeeded: false, password, revision: draft.revision }).expect(200);
    courseId = made.id;
  }, 120_000);

  afterAll(() => bench.close());

  it('finds one person by exact employee number or email, for a trainer of a session that takes walk-ins', async () => {
    const session = await signingSession(true);
    const url = (find: string) => `/training/sessions/${session.id}/walk-in?find=${encodeURIComponent(find)}`;
    await http().get(url(`EMP-${run}`)).expect(401);
    await as(listed).get(url(`EMP-${run}`)).expect(403);
    await as(walker).get(url(`EMP-${run}`)).expect(404);
    await as(otherQuality).get(url(`EMP-${run}`)).expect(404);
    await as(trainer).get(`/training/sessions/${session.id}/walk-in`).expect(400);
    expect((await as(trainer).get(url(`EMP-${run}`)).expect(200)).body).toEqual({ id: walker.id, name: { en: walker.name } });
    expect((await as(trainer).get(url(walker.email.toUpperCase())).expect(200)).body.id).toBe(walker.id);
    // Never a search: part of a number, or of an email, finds no one.
    await as(trainer).get(url('EMP-')).expect(404);
    await as(trainer).get(url('walker')).expect(404);
    // Another client's person: no one.
    await as(trainer).get(url(otherQuality.email)).expect(404);
    // Found, they sign on the tablet with their own password, and join the list.
    expect((await as(trainer).post(`/training/sessions/${session.id}/attendance`).send({ userId: walker.id, password }).expect(201)).body.how).toBe('shared_device');
    const list = (await as(trainer).get(`/training/sessions/${session.id}`).expect(200)).body.list as { userId: string; state: string }[];
    expect(list.find((p) => p.userId === walker.id)).toMatchObject({ state: 'attended' });
  });

  it('is refused for a session that takes no walk-ins', async () => {
    const session = await signingSession(false);
    expect((await as(trainer).get(`/training/sessions/${session.id}/walk-in?find=EMP-${run}`).expect(409)).body.code).toBe('no_walk_ins');
    expect((await as(trainer).post(`/training/sessions/${session.id}/attendance`).send({ userId: walker.id, password }).expect(403)).body.code).toBe('not_on_list');
  });
});
