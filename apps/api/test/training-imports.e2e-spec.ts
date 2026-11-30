import '../src/env.js';
import { randomBytes } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { auditLog, trainingRecords } from '../src/database/schema.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * Quality review 5 of training, T9: what a hospital loads before it goes
 * live. Who holds which job role, and past training records, each from a
 * CSV, checked first and then imported all or none; records signed by the
 * importer and marked `imported`.
 */
describe('training: importing job roles and past records', () => {
  const run = randomBytes(4).toString('hex');
  const tag = run.slice(0, 4).toUpperCase();
  const password = `hospital-pass-${run}`;
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let other: Hospital;
  let quality: Staff;
  let d1Manager: Staff;
  let a1: Staff;
  let a2: Staff;
  let stranger: Staff; // another hospital's, with an employee number used in the CSV
  let fire: { id: string };
  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
    put: (url: string) => http().put(url).set('Cookie', who.cookie),
  });
  const day = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10);
  const number = (who: string) => `E-${run}-${who}`;

  beforeAll(async () => {
    bench = await testBench('timp', run);
    h = await bench.createHospital('main');
    other = await bench.createHospital('other');
    const facility = await bench.createUnit(h, 'facility', 'F', null);
    const d1 = await bench.createUnit(h, 'department', 'D1', facility);
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    d1Manager = await bench.createStaff(h, 'd1manager', { role: 'department_manager', orgUnitId: d1 });
    a1 = await bench.createStaff(h, 'a1', { role: 'reporter', orgUnitId: null });
    a2 = await bench.createStaff(h, 'a2', { role: 'reporter', orgUnitId: null });
    stranger = await bench.createStaff(other, 'stranger', { role: 'reporter', orgUnitId: null });
    for (const [who, n] of [[a1, 'a1'], [a2, 'a2'], [d1Manager, 'm']] as const) {
      await http().patch(`/users/${who.id}`).set('Cookie', h.cookie).send({ orgUnitId: d1, employeeNumber: number(n) }).expect(200);
    }
    await http().patch(`/users/${stranger.id}`).set('Cookie', other.cookie).send({ employeeNumber: number('x') }).expect(200);
    for (const code of [`nurse_${run}`, `porter_${run}`]) {
      await http().post('/job-roles').set('Cookie', h.cookie).send({ code, name: { en: `Role ${code}` } }).expect(201);
    }
    const made = (
      await as(quality)
        .post('/training/courses')
        .send({ code: `FIRE-${tag}`, name: { en: 'Fire safety' }, delivery: 'classroom', ownerId: quality.id, ownerUnitId: null, durationMinutes: 30, renewalMonths: 12, locales: ['en'] })
        .expect(201)
    ).body;
    const draft = (await as(quality).put(`/training/courses/${made.id}/versions/draft`).send({ content: [{ heading: null, text: { en: 'What to do.' } }], revision: made.revision }).expect(200)).body;
    await as(quality).post(`/training/courses/${made.id}/versions/draft/publish`).send({ retrainingNeeded: false, password, revision: draft.revision }).expect(200);
    fire = made;
    await as(quality).post('/training/assignments').send({ courseId: fire.id, userIds: [a1.id, a2.id], dueOn: day(-10), reason: 'Annual' }).expect(201);
  }, 120_000);

  afterAll(() => bench?.close());

  describe('job roles', () => {
    const good = () => `﻿employee_number;job_role\r\n${number('a1')};nurse_${run}\r\n${number('a2')};porter_${run}\r\n${number('a2')};nurse_${run}\r\n`;

    it('is for those who manage users everywhere, with a strict body', async () => {
      await http().post('/job-roles/imports/check').send({ csv: good() }).expect(401);
      await as(d1Manager).post('/job-roles/imports/check').send({ csv: good() }).expect(403);
      await as(d1Manager).post('/job-roles/imports').send({ csv: good(), listHash: '0'.repeat(64) }).expect(403);
      await as(h).post('/job-roles/imports/check').send({ csv: good(), extra: 1 }).expect(400);
      await as(h).post('/job-roles/imports/check').send({ csv: 'name,role\nx,y' }).expect(400).expect(({ body }) => expect(body.code).toBe('csv_headings'));
      await as(h).post('/job-roles/imports/check').send({ csv: 'employee_number,job_role\n"E-1,x' }).expect(400).expect(({ body }) => expect(body.code).toBe('not_csv'));
    });

    it('finds the problems of each row, another hospital’s people unknown, and imports nothing while there are any', async () => {
      const csv = `employee_number,job_role\n${number('a1')},nurse_${run}\n${number('x')},nurse_${run}\n${number('a1')},surgeon_${run}\n${number('a1')},nurse_${run}\n`;
      const check = (await as(h).post('/job-roles/imports/check').send({ csv }).expect(200)).body;
      expect(check.rows.map((r: { line: number; problems: string[] }) => [r.line, r.problems])).toEqual([
        [2, []],
        [3, ['unknown_person']],
        [4, ['unknown_job_role']],
        [5, ['duplicate_row']],
      ]);
      const refused = (await as(h).post('/job-roles/imports').send({ csv, listHash: check.listHash }).expect(400)).body;
      expect(refused.code).toBe('import_has_problems');
      expect(refused.rows).toHaveLength(3);
    });

    it('imports what was checked, adding to what people hold, audited per person', async () => {
      const check = (await as(h).post('/job-roles/imports/check').send({ csv: good() }).expect(200)).body;
      expect(check).toMatchObject({ total: 3, problems: 0 });
      expect(check.rows[0]).toMatchObject({ line: 2, person: { id: a1.id }, jobRole: { code: `nurse_${run}` }, held: false });
      // Not what was checked: refused.
      await as(h).post('/job-roles/imports').send({ csv: good(), listHash: '0'.repeat(64) }).expect(409).expect(({ body }) => expect(body.code).toBe('list_changed'));
      const done = (await as(h).post('/job-roles/imports').send({ csv: good(), listHash: check.listHash }).expect(201)).body;
      expect(done).toMatchObject({ rows: 3, people: 2, added: 3 });
      const entries = await bench.owner.db
        .select({ entityId: auditLog.entityId, changes: auditLog.changes })
        .from(auditLog)
        .where(and(eq(auditLog.tenantId, h.id), eq(auditLog.action, 'user_job_roles_changed')));
      expect(entries.map((e) => e.entityId).sort((x, y) => (x ?? '').localeCompare(y ?? ''))).toEqual([a1.id, a2.id].sort((x, y) => x.localeCompare(y)));
      // Again: everything is held already, nothing is added.
      const again = (await as(h).post('/job-roles/imports/check').send({ csv: good() }).expect(200)).body;
      expect(again.rows.every((r: { held: boolean }) => r.held)).toBe(true);
      expect((await as(h).post('/job-roles/imports').send({ csv: good(), listHash: again.listHash }).expect(201)).body).toMatchObject({ people: 0, added: 0 });
    });
  });

  describe('past training records', () => {
    const headings = 'employee_number,course_code,completed_on,expires_on,reference';
    const good = () => `${headings}\n${number('a1')},FIRE-${tag},${day(30)},,OLD-1\n${number('a2')},FIRE-${tag},${day(800)},,\n`;

    it('is for those who manage training everywhere, with a strict body', async () => {
      await http().post('/training/records/imports/check').send({ csv: good() }).expect(401);
      await as(d1Manager).post('/training/records/imports/check').send({ csv: good() }).expect(403);
      await as(d1Manager).post('/training/records/imports').send({ csv: good(), listHash: '0'.repeat(64), password }).expect(403);
      await as(quality).post('/training/records/imports/check').send({ csv: good(), extra: 1 }).expect(400);
      await as(quality).post('/training/records/imports').send({ csv: good(), listHash: 'nope', password }).expect(400);
      await as(quality).post('/training/records/imports/check').send({ csv: 'employee_number,course_code\nx,y' }).expect(400).expect(({ body }) => expect(body.code).toBe('csv_headings'));
    });

    it('finds the problems of each row, another hospital’s people unknown, and imports nothing while there are any', async () => {
      const csv = [
        headings,
        `${number('x')},FIRE-${tag},${day(30)},,`,
        `${number('a1')},NOPE-${tag},${day(30)},,`,
        `${number('a1')},FIRE-${tag},${day(-3)},,`,
        `${number('a1')},FIRE-${tag},${day(30)},${day(-800)},`,
        `${number('a1')},FIRE-${tag},2026-02-30,,`,
        `${number('a1')},FIRE-${tag},${day(40)},,`,
      ].join('\n');
      const check = (await as(quality).post('/training/records/imports/check').send({ csv }).expect(200)).body;
      expect(check.rows.map((r: { line: number; problems: string[] }) => [r.line, r.problems])).toEqual([
        [2, ['unknown_person']],
        [3, ['unknown_course']],
        [4, ['completed_in_future']],
        [5, ['expiry_beyond_renewal']],
        [6, ['bad_completed_on']],
        [7, []],
      ]);
      expect(check.rows[5]).toMatchObject({ person: { id: a1.id }, course: { id: fire.id, version: 1 } });
      expect(check.rows[5].course.versionHash).toBeUndefined();
      await as(quality).post('/training/records/imports').send({ csv, listHash: check.listHash, password }).expect(400).expect(({ body }) => expect(body.code).toBe('import_has_problems'));
      const [none] = await bench.owner.db.select({ id: trainingRecords.id }).from(trainingRecords).where(and(eq(trainingRecords.tenantId, h.id), eq(trainingRecords.how, 'imported')));
      expect(none).toBeUndefined();
    });

    it('imports what was checked under the importer’s password, signed and marked imported, completing what counts', async () => {
      const check = (await as(quality).post('/training/records/imports/check').send({ csv: good() }).expect(200)).body;
      expect(check).toMatchObject({ total: 2, problems: 0 });
      await as(quality).post('/training/records/imports').send({ csv: good(), listHash: '0'.repeat(64), password }).expect(409).expect(({ body }) => expect(body.code).toBe('list_changed'));
      await as(quality).post('/training/records/imports').send({ csv: good(), listHash: check.listHash, password: 'wrong' }).expect(401);
      const done = (await as(quality).post('/training/records/imports').send({ csv: good(), listHash: check.listHash, password }).expect(201)).body;
      expect(done).toMatchObject({ listHash: check.listHash, imported: 2, assignmentsCompleted: 1 });
      const rows = await bench.owner.db
        .select({ id: trainingRecords.id, userId: trainingRecords.userId, how: trainingRecords.how, recordedBy: trainingRecords.recordedBy, recordedSignatureId: trainingRecords.recordedSignatureId, signatureId: trainingRecords.signatureId, externalNumber: trainingRecords.externalNumber, expiresOn: trainingRecords.expiresOn })
        .from(trainingRecords)
        .where(and(eq(trainingRecords.tenantId, h.id), eq(trainingRecords.how, 'imported')));
      expect(rows).toHaveLength(2);
      for (const r of rows) expect(r).toMatchObject({ how: 'imported', recordedBy: quality.id, recordedSignatureId: expect.any(String), signatureId: null });
      expect(rows.find((r) => r.userId === a1.id)).toMatchObject({ externalNumber: 'OLD-1' });
      // The person's file: a1's is completed by it; a2's expired one is not.
      const a1File = (await as(quality).get(`/training/people/${a1.id}/file`).expect(200)).body;
      expect(a1File.records[0]).toMatchObject({ how: 'imported', expired: false });
      expect(a1File.assignments[0].state).toBe('completed');
      const a2File = (await as(quality).get(`/training/people/${a2.id}/file`).expect(200)).body;
      expect(a2File.records[0]).toMatchObject({ how: 'imported', expired: true });
      expect(a2File.assignments[0].state).not.toBe('completed');
      const entries = await bench.owner.db
        .select({ entityId: auditLog.entityId, changes: auditLog.changes, actorId: auditLog.actorId })
        .from(auditLog)
        .where(and(eq(auditLog.tenantId, h.id), eq(auditLog.action, 'training_record_imported')));
      expect(entries).toHaveLength(2);
      for (const e of entries) expect(e).toMatchObject({ actorId: quality.id, changes: expect.objectContaining({ batchId: done.batchId, listHash: check.listHash }) });
      // Twice: already recorded.
      const again = (await as(quality).post('/training/records/imports/check').send({ csv: good() }).expect(200)).body;
      expect(again.rows.map((r: { problems: string[] }) => r.problems)).toEqual([['already_recorded'], ['already_recorded']]);
    });
  });
});
