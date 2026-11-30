import '../src/env.js';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq, sql } from 'drizzle-orm';
import { auditLog } from '../src/database/schema.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * A training record's certificate as a PDF (docs/specs/training.md,
 * "Certificates"): in one of the client's languages or two side by side,
 * for the person and the readers of their training, refused for a voided
 * record, marked when expired, and audited.
 */
describe('training: certificates', () => {
  const run = randomBytes(4).toString('hex');
  const password = `hospital-pass-${run}`;
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let other: Hospital;
  let d1: string;
  let quality: Staff;
  let d1Manager: Staff;
  let learner: Staff;
  let d2Person: Staff;
  let dir: string;
  let record: { id: string; certificateNumber: string; contentHash: string };

  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
    put: (url: string) => http().put(url).set('Cookie', who.cookie),
  });
  /** The PDF's text, the direction marks taken out and spaces collapsed; and its pages. */
  const read = async (body: Buffer, name: string) => {
    const file = join(dir, `${name}.pdf`);
    await writeFile(file, body);
    const pages = Number(/Pages:\s+(\d+)/.exec(execFileSync('pdfinfo', [file], { encoding: 'utf8' }))![1]);
    const text = execFileSync('pdftotext', ['-raw', file, '-'], { encoding: 'utf8' })
      .replace(/[‎‏‪-‮⁦-⁩]/g, '')
      .replace(/\s+/g, ' ');
    return { pages, text };
  };
  const certificate = (who: { cookie: string }, id: string, query = '') =>
    as(who)
      .get(`/training/records/${id}/certificate${query}`)
      .buffer(true)
      .parse((r, done) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => done(null, Buffer.concat(chunks)));
      });

  beforeAll(async () => {
    bench = await testBench('trc', run);
    h = await bench.createHospital('main', { locales: ['en', 'ar', 'fr'], defaultLocale: 'en' });
    other = await bench.createHospital('other');
    const facility = await bench.createUnit(h, 'facility', 'F', null);
    d1 = await bench.createUnit(h, 'department', 'D1', facility);
    const d2 = await bench.createUnit(h, 'department', 'D2', facility);
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    d1Manager = await bench.createStaff(h, 'd1manager', { role: 'department_manager', orgUnitId: d1 });
    learner = await bench.createStaff(h, 'learner', { role: 'reporter', orgUnitId: null });
    d2Person = await bench.createStaff(h, 'd2person', { role: 'reporter', orgUnitId: null });
    await http().patch(`/users/${learner.id}`).set('Cookie', h.cookie).send({ orgUnitId: d1, employeeNumber: 'E-4417' }).expect(200);
    await http().patch(`/users/${d2Person.id}`).set('Cookie', h.cookie).send({ orgUnitId: d2 }).expect(200);
    const made = (
      await as(quality)
        .post('/training/courses')
        .send({
          code: 'HAND-01',
          name: { en: 'Hand hygiene', ar: 'نظافة اليدين', fr: 'Hygiène des mains' },
          delivery: 'online',
          ownerId: quality.id,
          ownerUnitId: null,
          durationMinutes: 30,
          renewalMonths: 12,
          locales: ['en', 'ar', 'fr'],
        })
        .expect(201)
    ).body;
    const draft = (
      await as(quality)
        .put(`/training/courses/${made.id}/versions/draft`)
        .send({ content: [{ heading: null, text: { en: 'Wash.', ar: 'اغسل.', fr: 'Lavez.' } }], revision: made.revision })
        .expect(200)
    ).body;
    await as(quality).post(`/training/courses/${made.id}/versions/draft/publish`).send({ retrainingNeeded: false, password, revision: draft.revision }).expect(200);
    await as(d1Manager).post('/training/assignments').send({ courseId: made.id, userIds: [learner.id], dueOn: new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10), reason: 'New starter' }).expect(201);
    record = (await as(learner).post(`/training/courses/${made.id}/complete`).send({ password }).expect(201)).body;
    dir = await mkdtemp(join(tmpdir(), 'trc-'));
  }, 120_000);

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
    await bench.close();
  });

  it('is for the person and the readers of their training only, with known languages', async () => {
    await http().get(`/training/records/${record.id}/certificate`).expect(401);
    await as(d2Person).get(`/training/records/${record.id}/certificate`).expect(404);
    await as(other).get(`/training/records/${record.id}/certificate`).expect(404);
    await as(learner).get('/training/records/not-an-id/certificate').expect(404);
    for (const query of ['?locale=de', '?other=1']) await as(learner).get(`/training/records/${record.id}/certificate${query}`).expect(400);
    expect((await as(learner).get(`/training/records/${record.id}/certificate?locale=en&second=en`).expect(400)).body).toEqual({ code: 'language_mismatch', field: 'second' });
  });

  it('says who, what, when, until when and which certificate, with a fingerprint of the record, and is audited', async () => {
    const res = await certificate(learner, record.id).expect(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['cache-control']).toBe('no-store');
    const { pages, text } = await read(res.body as Buffer, 'en');
    expect(pages).toBe(1);
    for (const said of [
      'Certificate of training',
      'Person learner',
      'Hand hygiene',
      'HAND-01',
      'E-4417',
      'Online course',
      'Valid until',
      record.certificateNumber,
      record.contentHash.slice(0, 16),
      'Page 1 of 1',
    ]) {
      expect(`${said}: ${text.includes(said)}`).toBe(`${said}: true`);
    }
    expect(text).not.toContain('Expired on');
    // A reader of the person's training may print it too.
    await certificate(d1Manager, record.id).expect(200);
    const entries = await bench.owner.db
      .select({ actorId: auditLog.actorId, changes: auditLog.changes })
      .from(auditLog)
      .where(and(eq(auditLog.tenantId, h.id), eq(auditLog.action, 'training_certificate_printed')));
    expect(entries).toContainEqual({
      actorId: learner.id,
      changes: { recordId: record.id, certificateNumber: record.certificateNumber, languages: ['en'], pages: 1, sha256: res.headers['x-content-sha256'] },
    });
    expect(entries.map((e) => e.actorId)).toContain(d1Manager.id);
  }, 60_000);

  it('is in Arabic, and side by side with French', async () => {
    const res = await certificate(learner, record.id, '?locale=ar&second=fr').expect(200);
    const { pages, text } = await read(res.body as Buffer, 'ar-fr');
    // On one page, landscape.
    expect(pages).toBe(1);
    for (const word of ['شهادة', 'تدريب', 'نظافة', 'Attestation de formation', 'Hygiène des mains', 'Valable jusqu’au']) {
      expect(`${word}: ${text.includes(word)}`).toBe(`${word}: true`);
    }
    expect(text).toContain(record.certificateNumber);
  }, 60_000);

  it('is marked when expired, and refused when voided', async () => {
    // As if completed long ago, and past its expiry.
    await bench.owner.db.execute(sql`update training_records set completed_on = current_date - 400, expires_on = current_date - 3 where id = ${record.id}`);
    const { text } = await read((await certificate(learner, record.id).expect(200)).body as Buffer, 'expired');
    expect(text).toContain('Expired on');
    await as(quality).post(`/training/records/${record.id}/void`).send({ reason: 'Recorded in error', password }).expect(200);
    expect((await as(learner).get(`/training/records/${record.id}/certificate`).expect(410)).body).toEqual({ code: 'voided' });
  }, 60_000);
});
