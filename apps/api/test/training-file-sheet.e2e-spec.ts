import '../src/env.js';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import { auditLog } from '../src/database/schema.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * Quality review 5 of training: a person's training file (T2) and a held
 * session's attendance sheet (T5), on screen and as CSV and PDF, for the
 * person or the trainers and for readers of training over the unit.
 */
describe('training: the training file and the attendance sheet', () => {
  const run = randomBytes(4).toString('hex');
  const password = `hospital-pass-${run}`;
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let other: Hospital;
  let d1: string;
  let quality: Staff;
  let d1Manager: Staff;
  let trainer: Staff;
  let a1: Staff;
  let a2: Staff;
  let a3: Staff;
  let reader: Staff; // training.view over D1, as the External reviewer reads
  let outsider: Staff; // in D2, no training rights
  let session: { id: string; reference: string; revision: number };
  let dir: string;
  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
    put: (url: string) => http().put(url).set('Cookie', who.cookie),
  });
  const binary = (who: { cookie: string }, url: string) =>
    as(who)
      .get(url)
      .buffer(true)
      .parse((r, done) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => done(null, Buffer.concat(chunks)));
      });
  const pdfText = async (body: Buffer, name: string) => {
    const file = join(dir, `${name}.pdf`);
    await writeFile(file, body);
    return execFileSync('pdftotext', ['-raw', file, '-'], { encoding: 'utf8' }).replace(/[⁦-⁩]/g, '').replace(/\s+/g, ' ');
  };
  async function published(code: string, delivery: string) {
    const made = (
      await as(quality)
        .post('/training/courses')
        .send({ code, name: { en: `Course ${code}` }, delivery, ownerId: quality.id, ownerUnitId: null, durationMinutes: 30, renewalMonths: 12, locales: ['en'] })
        .expect(201)
    ).body;
    const draft = (await as(quality).put(`/training/courses/${made.id}/versions/draft`).send({ content: [{ heading: null, text: { en: 'What to do.' } }], revision: made.revision }).expect(200)).body;
    return (await as(quality).post(`/training/courses/${made.id}/versions/draft/publish`).send({ retrainingNeeded: false, password, revision: draft.revision }).expect(200)).body as { id: string };
  }

  beforeAll(async () => {
    bench = await testBench('tfs', run);
    h = await bench.createHospital('main');
    other = await bench.createHospital('other');
    const facility = await bench.createUnit(h, 'facility', 'F', null);
    d1 = await bench.createUnit(h, 'department', 'D1', facility);
    const d2 = await bench.createUnit(h, 'department', 'D2', facility);
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    d1Manager = await bench.createStaff(h, 'd1manager', { role: 'department_manager', orgUnitId: d1 });
    trainer = await bench.createStaff(h, 'trainer', { role: 'reporter', orgUnitId: null });
    a1 = await bench.createStaff(h, 'a1', { role: 'reporter', orgUnitId: null });
    a2 = await bench.createStaff(h, 'a2', { role: 'reporter', orgUnitId: null });
    a3 = await bench.createStaff(h, 'a3', { role: 'reporter', orgUnitId: null });
    await bench.createRole(h, 'trainingreader', ['training.view']);
    reader = await bench.createStaff(h, 'reader', { role: 'trainingreader', orgUnitId: d1 });
    outsider = await bench.createStaff(h, 'outsider', { role: 'reporter', orgUnitId: null });
    for (const who of [d1Manager, trainer, a1, a2, a3]) await http().patch(`/users/${who.id}`).set('Cookie', h.cookie).send({ orgUnitId: d1 }).expect(200);
    await http().patch(`/users/${outsider.id}`).set('Cookie', h.cookie).send({ orgUnitId: d2 }).expect(200);
    const fire = await published(`FIRE-${run.slice(0, 4).toUpperCase()}`, 'classroom');
    const online = await published(`HAND-${run.slice(0, 4).toUpperCase()}`, 'online');
    const due = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
    await as(quality).post('/training/assignments').send({ courseId: fire.id, userIds: [a1.id, a2.id, a3.id], dueOn: due, reason: 'Annual' }).expect(201);
    await as(quality).post('/training/assignments').send({ courseId: online.id, userIds: [a1.id], dueOn: due, reason: 'Annual' }).expect(201);
    await as(a1).post(`/training/courses/${online.id}/complete`).send({ password }).expect(201);
    // A session: a1 signs on their own phone, a2 is recorded from the
    // paper sheet, a3 is signed on the shared device and then struck.
    session = (
      await as(d1Manager)
        .post('/training/sessions')
        .send({
          courseId: fire.id,
          orgUnitId: d1,
          startsAt: new Date(Date.now() - 10 * 60_000).toISOString(),
          endsAt: new Date(Date.now() + 50 * 60_000).toISOString(),
          place: { en: 'Room 2' },
          locale: 'en',
          trainerIds: [trainer.id],
        })
        .expect(201)
    ).body;
    session = (await as(d1Manager).put(`/training/sessions/${session.id}/people`).send({ add: [], remove: [], fromAssignments: true, revision: session.revision }).expect(200)).body;
    session = (await as(trainer).post(`/training/sessions/${session.id}/signing/open`).send({ revision: session.revision }).expect(200)).body;
    await as(a1).post(`/training/sessions/${session.id}/attendance`).send({ password }).expect(201);
    const shared = (await as(trainer).post(`/training/sessions/${session.id}/attendance`).send({ userId: a3.id, password }).expect(201)).body as { id: string };
    session = (await as(trainer).get(`/training/sessions/${session.id}`).expect(200)).body;
    session = (await as(trainer).post(`/training/sessions/${session.id}/paper`).send({ userId: a2.id, paperReference: 'S-7', revision: session.revision }).expect(200)).body;
    session = (await as(trainer).post(`/training/sessions/${session.id}/attendance/${shared.id}/strike`).send({ reason: 'Was not there', revision: session.revision }).expect(200)).body;
    dir = await mkdtemp(join(tmpdir(), 'tfs-'));
  }, 180_000);

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
    await bench.close();
  });

  describe('the attendance sheet (T5)', () => {
    it('is for a held session only', async () => {
      expect((await as(trainer).get(`/training/sessions/${session.id}/sheet`).expect(409)).body).toEqual({ code: 'not_held' });
      session = (await as(trainer).post(`/training/sessions/${session.id}/sign-off`).send({ password, revision: session.revision }).expect(200)).body;
    });

    it('is read by its trainers and readers of training over its unit; nobody else', async () => {
      await http().get(`/training/sessions/${session.id}/sheet`).expect(401);
      await as(outsider).get(`/training/sessions/${session.id}/sheet`).expect(404);
      await as(other).get(`/training/sessions/${session.id}/sheet`).expect(404);
      await as(reader).get(`/training/sessions/${session.id}/sheet/export?format=xls`).expect(400);
      const sheet = (await as(reader).get(`/training/sessions/${session.id}/sheet`).expect(200)).body;
      expect(sheet.signOff).toMatchObject({ by: { en: trainer.name }, at: expect.any(String), listHash: expect.stringMatching(/^[0-9a-f]{64}$/) });
      const byName = (name: string) => sheet.rows.find((r: { name: { en: string } }) => r.name.en === name);
      expect(byName(a1.name)).toMatchObject({ state: 'attended', how: 'own_device', signatureId: expect.any(String) });
      // Paper: recorded from the sheet, with no signature of the person.
      expect(byName(a2.name)).toMatchObject({ how: 'paper', paperReference: 'S-7', signatureId: null });
      expect(sheet.struck).toEqual([expect.objectContaining({ name: { en: a3.name }, how: 'shared_device', reason: 'Was not there' })]);
    });

    it('is a CSV and a PDF, paper rows never read as signed, audited', async () => {
      const csv = (await as(reader).get(`/training/sessions/${session.id}/sheet/export?format=csv`).expect(200)).text as string;
      const lines = csv.replace(/^﻿/, '').trim().split('\r\n');
      const line = (name: string) => lines.find((l) => l.includes(`"${name}"`) && !l.includes('Struck entries'))!;
      expect(line(a1.name)).toContain('"Signed on their own device"');
      expect(line(a2.name)).toContain('"Recorded from paper (sheet S-7)"');
      expect(line(a2.name)).not.toMatch(/"Signed/);
      // On the list, absent; among the struck entries, with its reason.
      expect(line(a3.name)).toContain('"Absent"');
      expect(lines.find((l) => l.includes(`"${a3.name}"`) && l.includes('"Struck entries"'))).toContain('"Was not there"');
      const pdf = await binary(reader, `/training/sessions/${session.id}/sheet/export?format=pdf`).expect(200);
      expect(pdf.headers['content-type']).toBe('application/pdf');
      const text = await pdfText(pdf.body as Buffer, 'sheet');
      for (const said of ['Attendance sheet', session.reference, 'Signed off by', 'Recorded from paper (sheet S-7)', 'Struck entries', 'Was not there']) {
        expect(`${said}: ${text.includes(said)}`).toBe(`${said}: true`);
      }
      const entries = await bench.owner.db
        .select({ changes: auditLog.changes, actorId: auditLog.actorId })
        .from(auditLog)
        .where(and(eq(auditLog.tenantId, h.id), eq(auditLog.action, 'training_attendance_exported')));
      expect(entries.map((e) => (e.changes as { format: string }).format).sort()).toEqual(['csv', 'pdf']);
      expect(entries.every((e) => e.actorId === reader.id)).toBe(true);
    }, 60_000);
  });

  describe('a person’s training file (T2)', () => {
    it('is read by the person and the readers of their training; nobody else', async () => {
      await http().get(`/training/people/${a1.id}/file`).expect(401);
      await as(outsider).get(`/training/people/${a1.id}/file`).expect(404);
      await as(other).get(`/training/people/${a1.id}/file`).expect(404);
      await as(a1).get(`/training/people/${a1.id}/file`).expect(200);
      const file = (await as(reader).get(`/training/people/${a1.id}/file`).expect(200)).body;
      expect(file.person).toMatchObject({ id: a1.id, name: { en: a1.name } });
      expect(file.assignments.map((x: { state: string }) => x.state).sort()).toEqual(['completed', 'completed']);
      expect(file.records).toHaveLength(2);
      expect(file.attendance).toEqual([expect.objectContaining({ how: 'own_device', session: expect.objectContaining({ reference: session.reference }), struck: null })]);
      expect(file.quizzes).toEqual([]);
      // Newest first.
      const days = file.records.map((r: { completedOn: string }) => r.completedOn);
      expect([...days].sort((x: string, y: string) => y.localeCompare(x))).toEqual(days);
    });

    it('says paper is recorded from paper, never signed, in its CSV, and is a PDF too, audited', async () => {
      await as(reader).get(`/training/people/${a2.id}/file/export?format=csv&locale=fr`).expect(400);
      const csv = (await as(reader).get(`/training/people/${a2.id}/file/export?format=csv`).expect(200)).text as string;
      const attendance = csv.split('\r\n').find((l) => l.includes('"Sessions attended"'))!;
      expect(attendance).toContain('"Recorded from paper (sheet S-7)"');
      expect(attendance).not.toMatch(/"Signed/);
      const pdf = await binary(reader, `/training/people/${a1.id}/file/export?format=pdf`).expect(200);
      const text = await pdfText(pdf.body as Buffer, 'file');
      for (const said of ['Training file', a1.name, 'Training records', 'Sessions attended', 'Signed on their own device']) {
        expect(`${said}: ${text.includes(said)}`).toBe(`${said}: true`);
      }
      const entries = await bench.owner.db
        .select({ entityId: auditLog.entityId, changes: auditLog.changes })
        .from(auditLog)
        .where(and(eq(auditLog.tenantId, h.id), eq(auditLog.action, 'training_file_exported')));
      expect(entries).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ entityId: a2.id, changes: expect.objectContaining({ format: 'csv', locale: 'en' }) }),
          expect.objectContaining({ entityId: a1.id, changes: expect.objectContaining({ format: 'pdf' }) }),
        ]),
      );
    }, 60_000);
  });
});
