import '../src/env.js';
import { randomBytes, randomUUID } from 'node:crypto';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * What a training certificate says (docs/specs/training.md,
 * "Certificates"): the data the server's PDF lays out, from one record,
 * and its check by number.
 */
describe('training: certificate data', () => {
  const run = randomBytes(4).toString('hex');
  const password = `hospital-pass-${run}`;
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let other: Hospital;
  let quality: Staff;
  let learner: Staff;
  let colleague: Staff;
  let otherQuality: Staff;
  let record: { id: string; certificateNumber: string; contentHash: string; completedOn: string; expiresOn: string };
  let courseId: string;

  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
    put: (url: string) => http().put(url).set('Cookie', who.cookie),
  });

  beforeAll(async () => {
    bench = await testBench('trc', run);
    h = await bench.createHospital('main');
    other = await bench.createHospital('other');
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    learner = await bench.createStaff(h, 'learner', { role: 'reporter', orgUnitId: null });
    colleague = await bench.createStaff(h, 'colleague', { role: 'reporter', orgUnitId: null });
    otherQuality = await bench.createStaff(other, 'otherquality', { role: 'quality_officer', orgUnitId: null });
    const made = (
      await as(quality)
        .post('/training/courses')
        .send({ code: 'CERT-01', name: { en: 'Hand hygiene' }, delivery: 'online', ownerId: quality.id, ownerUnitId: null, durationMinutes: 20, renewalMonths: 24, locales: ['en'] })
        .expect(201)
    ).body;
    courseId = made.id;
    const draft = (await as(quality).put(`/training/courses/${made.id}/versions/draft`).send({ content: [{ heading: null, text: { en: 'Wash.' } }], revision: made.revision }).expect(200)).body;
    await as(quality).post(`/training/courses/${made.id}/versions/draft/publish`).send({ retrainingNeeded: false, password, revision: draft.revision }).expect(200);
    const due = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
    await as(quality).post('/training/assignments').send({ courseId: made.id, userIds: [learner.id], dueOn: due, reason: 'New starter' }).expect(201);
    record = (await as(learner).post(`/training/courses/${made.id}/complete`).send({ password }).expect(201)).body;
  }, 120_000);

  afterAll(() => bench.close());

  it('gives the certificate’s data to the person and the readers of their training, and nobody else', async () => {
    await http().get(`/training/records/${record.id}/certificate-data`).expect(401);
    await as(colleague).get(`/training/records/${record.id}/certificate-data`).expect(404);
    await as(otherQuality).get(`/training/records/${record.id}/certificate-data`).expect(404);
    await as(learner).get(`/training/records/${randomUUID()}/certificate-data`).expect(404);
    await as(learner).get('/training/records/not-an-id/certificate-data').expect(404);
    const data = (await as(learner).get(`/training/records/${record.id}/certificate-data`).expect(200)).body;
    expect(data).toEqual({
      certificateNumber: record.certificateNumber,
      status: 'valid',
      organization: { name: { en: 'Hospital main' }, locales: ['en'], defaultLocale: 'en' },
      person: { id: learner.id, name: { en: learner.name }, employeeNumber: null },
      course: { id: expect.any(String), code: 'CERT-01', name: { en: 'Hand hygiene' }, version: 1 },
      how: 'online',
      completedOn: record.completedOn,
      expiresOn: record.expiresOn,
      session: null,
      external: null,
      contentHash: record.contentHash,
      hashShort: record.contentHash.slice(0, 16),
      verifyPath: `/training/certificates/${record.certificateNumber}`,
    });
    await as(quality).get(`/training/records/${record.id}/certificate-data`).expect(200);
  });

  it('is checked by its number, and a voided record has no certificate', async () => {
    await http().get(`/training/certificates/${record.certificateNumber}`).expect(401);
    await as(quality).get('/training/certificates/XYZ').expect(404);
    await as(quality).get('/training/certificates/CRT-2000-99999').expect(404);
    await as(otherQuality).get(`/training/certificates/${record.certificateNumber}`).expect(404);
    expect((await as(quality).get(`/training/certificates/${record.certificateNumber}`).expect(200)).body).toMatchObject({ status: 'valid', course: { code: 'CERT-01' } });
    await as(quality).post(`/training/records/${record.id}/void`).send({ reason: 'Recorded in error', password }).expect(200);
    expect((await as(learner).get(`/training/records/${record.id}/certificate-data`).expect(410)).body.code).toBe('voided');
    expect((await as(learner).get(`/training/certificates/${record.certificateNumber}`).expect(200)).body.status).toBe('voided');
  });

  it('says superseded once a version needing retraining is published (quality review 5, T14)', async () => {
    await as(quality).post('/training/assignments').send({ courseId, userIds: [learner.id], dueOn: new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10), reason: 'Again' }).expect(201);
    const again = (await as(learner).post(`/training/courses/${courseId}/complete`).send({ password }).expect(201)).body;
    expect((await as(learner).get(`/training/certificates/${again.certificateNumber}`).expect(200)).body.status).toBe('valid');
    const page = (await as(quality).get(`/training/courses/${courseId}`).expect(200)).body;
    const draft = (await as(quality).put(`/training/courses/${courseId}/versions/draft`).send({ changeSummary: { en: 'New method' }, revision: page.revision }).expect(200)).body;
    await as(quality).post(`/training/courses/${courseId}/versions/draft/publish`).send({ retrainingNeeded: true, password, revision: draft.revision }).expect(200);
    expect((await as(learner).get(`/training/certificates/${again.certificateNumber}`).expect(200)).body.status).toBe('superseded');
    expect((await as(learner).get(`/training/records/${again.id}/certificate-data`).expect(200)).body.status).toBe('superseded');
  });
});
