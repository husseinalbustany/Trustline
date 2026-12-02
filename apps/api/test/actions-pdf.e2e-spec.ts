import '../src/env.js';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import { auditLog, tenants } from '../src/database/schema.js';
import { dayOf, shiftDay } from '../src/i18n/time-zones.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * One action printed (quality review 6, A6): `GET /actions/:id/pdf`, for
 * whoever reads the action, in one of the client's languages, with its
 * history, completion, check and earlier cycles, corrected text only, and
 * audited.
 */
describe('actions: one action printed', () => {
  const run = randomBytes(4).toString('hex');
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let other: Hospital;
  let today: string;
  let d1: string;
  let quality: Staff;
  let nurse: Staff;
  let reporter: Staff;
  let otherQuality: Staff;
  let dir: string;
  let action: { id: string; reference: string };
  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
  });
  const fetchPdf = (who: { cookie: string }, url: string) =>
    as(who)
      .get(url)
      .buffer(true)
      .parse((r, done) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => done(null, Buffer.concat(chunks)));
      });
  const text = async (body: Buffer, name: string) => {
    const file = join(dir, `${name}.pdf`);
    await writeFile(file, body);
    return execFileSync('pdftotext', ['-raw', file, '-'], { encoding: 'utf8' }).replace(/[\u2066-\u2069\u202a-\u202e\u200e\u200f]/g, '').replace(/\s+/g, ' ');
  };

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'action-pdf-'));
    bench = await testBench('apdf', run);
    h = await bench.createHospital('main', { locales: ['en', 'ar', 'fr'], defaultLocale: 'en' });
    other = await bench.createHospital('other');
    const [tenant] = await bench.owner.db.select({ timeZone: tenants.timeZone }).from(tenants).where(eq(tenants.id, h.id));
    today = dayOf(new Date(), tenant.timeZone);
    d1 = await bench.createUnit(h, 'department', 'D1', null);
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    nurse = await bench.createStaff(h, 'nurse', { role: 'reporter', orgUnitId: d1 });
    reporter = await bench.createStaff(h, 'reporter', { role: 'reporter', orgUnitId: null });
    otherQuality = await bench.createStaff(other, 'quality', { role: 'quality_officer', orgUnitId: null });
    // An improvement idea: done, checked not effective and reopened, done
    // again, and its text corrected after.
    let a = (
      await as(quality)
        .post('/actions')
        .send({ title: { en: `Night lights in the corridor ${run}`, ar: 'إضاءة ليلية في الممر' }, description: { en: 'Along the medical ward.' }, ownerId: nurse.id, orgUnitId: d1, dueOn: shiftDay(today, 20), strength: 'stronger', hierarchy: 'engineering' })
        .expect(201)
    ).body;
    a = (await as(nurse).post(`/actions/${a.id}/complete`).send({ revision: a.revision, note: `First lights fitted ${run}.`, evidenceReference: 'Work order 17' }).expect(200)).body;
    a = (await as(quality).post(`/actions/${a.id}/verify`).send({ revision: a.revision, outcome: 'not_effective', note: 'Falls went on at the far end.', next: 'reopen' }).expect(200)).body;
    a = (await as(nurse).post(`/actions/${a.id}/complete`).send({ revision: a.revision, note: `Original text with a name in it ${run}.` }).expect(200)).body;
    a = (await as(quality).post(`/actions/${a.id}/corrections`).send({ revision: a.revision, field: 'completionNote', text: `Lights fitted along the whole corridor ${run}.` }).expect(200)).body;
    action = a;
  }, 120_000);

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
    await bench?.close();
  });

  it('is for whoever reads the action, in one of the client’s languages', async () => {
    const url = `/actions/${action.id}/pdf`;
    await http().get(url).expect(401);
    await as(reporter).get(url).expect(404);
    await as(otherQuality).get(url).expect(404);
    await as(quality).get(`${url}?locale=de`).expect(400);
    await as(quality).get(`${url}?extra=1`).expect(400);
    const res = await fetchPdf(nurse, url).expect(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['content-disposition']).toBe(`attachment; filename="${action.reference}-en.pdf"`);
    expect(res.headers['x-content-sha256']).toMatch(/^[0-9a-f]{64}$/);
  });

  it('prints its source, owner, unit, dates, strength, history, completion, check and earlier cycle, corrected text only', async () => {
    const body = (await fetchPdf(quality, `/actions/${action.id}/pdf`).expect(200)).body as Buffer;
    const words = await text(body, 'en');
    for (const expected of [
      `Night lights in the corridor ${run}`,
      action.reference,
      'Improvement idea',
      nurse.name,
      'Unit D1',
      'First due date',
      'Due date',
      'Stronger',
      'Engineering controls',
      'History',
      'Completed',
      'Effectiveness checked: Not effective',
      'Earlier cycles',
      `First lights fitted ${run}.`,
      'Work order 17',
      `Lights fitted along the whole corridor ${run}.`,
      'Hospital main',
      `Printed by ${quality.name}`,
    ]) {
      expect(words).toContain(expected);
    }
    // Never the text a correction replaced.
    expect(words).not.toContain('Original text with a name in it');
    const [entry] = await bench.owner.db.select({ actorId: auditLog.actorId, changes: auditLog.changes }).from(auditLog).where(and(eq(auditLog.tenantId, h.id), eq(auditLog.action, 'action_printed')));
    expect(entry).toMatchObject({ actorId: expect.any(String), changes: { reference: action.reference, locale: 'en', pages: expect.any(Number), sha256: expect.stringMatching(/^[0-9a-f]{64}$/) } });
  });

  it('prints in Arabic, right to left', async () => {
    const body = (await fetchPdf(quality, `/actions/${action.id}/pdf?locale=ar`).expect(200)).body as Buffer;
    const words = await text(body, 'ar');
    // pdftotext gives right-to-left words back in reverse order: word by word.
    for (const word of ['إضاءة', 'ليلية', 'الممر', 'موعد', 'الدورات', 'السابقة', 'طباعة']) expect(words).toContain(word);
  });
});
