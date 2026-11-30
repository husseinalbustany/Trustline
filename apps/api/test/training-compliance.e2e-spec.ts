import '../src/env.js';
import { randomBytes } from 'node:crypto';
import { and, desc, eq, sql } from 'drizzle-orm';
import { auditLog } from '../src/database/schema.js';
import { TenantDb } from '../src/database/tenant-db.service.js';
import { dayOf, shiftDay } from '../src/i18n/time-zones.js';
import { MEASURE_DEFINITIONS } from '../src/reports/measures.js';
import { trainingFigures } from '../src/reports/training-measures.js';
import { TrainingCheck } from '../src/training/training-check.service.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * Quality review 5 of training:
 * - T4: `training.compliance`, mandatory requirements only, compliant when
 *   holding a record that counts, worked out from the history;
 * - T1: compliance by unit (with the units beneath it), by course and by job
 *   role, the people behind each figure, a CSV of each, and the
 *   assignments filtered by a unit with the units beneath it.
 *
 * Five people under a mandatory requirement for the facility: one
 * compliant, one expiring within 60 days, one expired (non-compliant at
 * once, decision Q2), one overdue, one not yet due (left out).
 */
describe('training: compliance', () => {
  const run = randomBytes(4).toString('hex');
  const password = `hospital-pass-${run}`;
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let other: Hospital;
  let facility: string;
  let d1: string;
  let d2: string;
  let quality: Staff;
  let lead: Staff;
  let reporter: Staff;
  let otherQuality: Staff;
  const people: Record<'compliant' | 'expiring' | 'expired' | 'overdue' | 'notYetDue', Staff> = {} as never;
  let courseId: string;
  let completedAt: Date;
  let today: string;

  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
    put: (url: string) => http().put(url).set('Cookie', who.cookie),
  });

  beforeAll(async () => {
    bench = await testBench('tcm', run);
    h = await bench.createHospital('main');
    other = await bench.createHospital('other');
    facility = await bench.createUnit(h, 'facility', 'F', null);
    d1 = await bench.createUnit(h, 'department', 'D1', facility);
    d2 = await bench.createUnit(h, 'department', 'D2', facility);
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    otherQuality = await bench.createStaff(other, 'otherquality', { role: 'quality_officer', orgUnitId: null });
    // Reads training in D1 only.
    await bench.createRole(h, 'd1_reader', ['training.view']);
    lead = await bench.createStaff(h, 'lead', { role: 'd1_reader', orgUnitId: d1 });
    reporter = await bench.createStaff(h, 'reporter', { role: 'reporter', orgUnitId: null });
    const units = { compliant: d1, expiring: d1, expired: d2, overdue: d1, notYetDue: d1 } as const;
    for (const [k, unit] of Object.entries(units) as [keyof typeof units, string][]) {
      people[k] = await bench.createStaff(h, k.toLowerCase(), { role: 'reporter', orgUnitId: null });
      await http().patch(`/users/${people[k].id}`).set('Cookie', h.cookie).send({ orgUnitId: unit }).expect(200);
    }
    today = dayOf(new Date(), (await as(quality).get('/auth/me').expect(200)).body.tenant.timeZone);
    const made = (
      await as(quality)
        .post('/training/courses')
        .send({ code: 'BLS-1', name: { en: 'Basic life support' }, delivery: 'online', ownerId: quality.id, ownerUnitId: null, durationMinutes: 30, renewalMonths: 12, locales: ['en'] })
        .expect(201)
    ).body;
    const draft = (await as(quality).put(`/training/courses/${made.id}/versions/draft`).send({ content: [{ heading: null, text: { en: 'Text.' } }], revision: made.revision }).expect(200)).body;
    courseId = (await as(quality).post(`/training/courses/${made.id}/versions/draft/publish`).send({ retrainingNeeded: false, password, revision: draft.revision }).expect(200)).body.id;
    // Mandatory for the facility and everything beneath it.
    await as(quality).post('/training/requirements').send({ courseId, orgUnitId: facility, kind: 'mandatory' }).expect(201);
    const external = (who: Staff, completedOn: string, expiresOn: string) =>
      as(quality).post('/training/records/external').send({ userId: who.id, courseId, completedOn, expiresOn, issuer: 'An outside body', number: `N-${who.id.slice(0, 6)}`, password }).expect(201);
    await external(people.expiring, shiftDay(today, -340), shiftDay(today, 25));
    await external(people.expired, shiftDay(today, -400), shiftDay(today, -35));
    await bench.app.get(TrainingCheck).run(new Date(), [h.id]);
    completedAt = new Date();
    await as(people.compliant).post(`/training/courses/${courseId}/complete`).send({ password }).expect(201);
    // Overdue: its due day, as set when it was asked, was yesterday.
    await bench.owner.db.transaction(async (tx) => {
      await tx.execute(sql`set local session_replication_role = replica`);
      const yesterday = shiftDay(today, -1);
      await tx.execute(sql`update training_assignments set due_on = ${yesterday}::date, original_due_on = ${yesterday}::date
        where user_id = ${people.overdue.id} and course_id = ${courseId}`);
      await tx.execute(sql`update training_assignment_events set to_value = ${yesterday}
        where assignment_id in (select id from training_assignments where user_id = ${people.overdue.id} and course_id = ${courseId})`);
    });
  }, 120_000);

  afterAll(() => bench.close());

  it('answers 401 without a session, 403 without training, 400 for what it does not take', async () => {
    for (const url of ['/training/compliance', '/training/compliance/people?state=overdue', '/training/compliance/export', '/training/compliance/people/export?state=overdue']) {
      await http().get(url).expect(401);
      await as(reporter).get(url).expect(403);
    }
    await as(quality).get('/training/compliance?by=ward').expect(400);
    await as(quality).get('/training/compliance/people').expect(400);
    await as(quality).get('/training/compliance?orgUnitId=x').expect(400);
    await as(quality).get('/training/compliance/export?locale=xx').expect(400);
  });

  it('T4: counts mandatory courses due or done, compliant when a record counts; expired at once; not yet due left out', async () => {
    const all = (await as(quality).get('/training/compliance').expect(200)).body;
    expect(all.total).toEqual({ counted: 4, compliant: 2, expiring: 1, expired: 1, overdue: 1, share: 50 });
    expect(all.measure).toEqual({ value: 50, numerator: 2, denominator: 4, target: MEASURE_DEFINITIONS['training.compliance'].target, met: false });
    // From the history: before the compliant person completed it, they were
    // not yet due and left out; the others stood as they do now.
    const before = (await bench.app.get(TenantDb).withTenant(h.id, (tx) => trainingFigures(tx, { units: null, on: today, at: completedAt }))).get('')!;
    expect(before).toEqual({ counted: 3, compliant: 1, expiring: 1, expired: 1, overdue: 1 });
    // Another hospital's course is nothing here.
    expect((await as(otherQuality).get(`/training/compliance?courseId=${courseId}`).expect(200)).body.total.counted).toBe(0);
  });

  it('T1: by unit with the units beneath it, by course and by job role, within the reader’s reach', async () => {
    const byUnit = (await as(quality).get('/training/compliance?by=unit').expect(200)).body;
    const row = (id: string) => byUnit.rows.find((r: { key: string }) => r.key === id);
    expect(row(facility)).toMatchObject({ counted: 4, compliant: 2, share: 50 });
    expect(row(d1)).toMatchObject({ counted: 3, compliant: 2, overdue: 1, expired: 0 });
    expect(row(d2)).toMatchObject({ counted: 1, compliant: 0, expired: 1, share: 0 });
    expect(byUnit.names[d1]).toEqual({ en: 'Unit D1' });
    const byCourse = (await as(quality).get('/training/compliance?by=course').expect(200)).body;
    expect(byCourse.rows).toEqual([{ key: courseId, counted: 4, compliant: 2, share: 50, overdue: 1, expired: 1, expiring: 1 }]);
    expect(byCourse.names[courseId]).toMatchObject({ code: 'BLS-1', en: 'Basic life support' });
    const byRole = (await as(quality).get('/training/compliance?by=job_role').expect(200)).body;
    expect(byRole.rows).toEqual([{ key: null, counted: 4, compliant: 2, share: 50, overdue: 1, expired: 1, expiring: 1 }]);
    // A reader of D1 sees D1's people only.
    const mine = (await as(lead).get('/training/compliance').expect(200)).body;
    expect(mine.total).toMatchObject({ counted: 3, compliant: 2, expired: 0, overdue: 1 });
    expect(mine.rows.map((r: { key: string }) => r.key)).toEqual([d1]);
  });

  it('T1: each figure gives its people, and a CSV of each, audited without names', async () => {
    const list = async (who: Staff, state: string) => (await as(who).get(`/training/compliance/people?state=${state}`).expect(200)).body.items;
    expect((await list(quality, 'expired')).map((i: { person: { id: string } }) => i.person.id)).toEqual([people.expired.id]);
    expect(await list(lead, 'expired')).toEqual([]);
    const overdue = await list(quality, 'overdue');
    expect(overdue).toEqual([
      { person: expect.objectContaining({ id: people.overdue.id, orgUnitId: d1 }), course: { id: courseId, code: 'BLS-1', name: { en: 'Basic life support' } }, state: 'overdue', dueOn: shiftDay(today, -1), validUntil: null },
    ]);
    expect((await list(quality, 'expiring'))[0]).toMatchObject({ person: { id: people.expiring.id }, validUntil: shiftDay(today, 25) });
    expect((await list(quality, 'compliant')).map((i: { person: { id: string } }) => i.person.id).sort()).toEqual([people.compliant.id, people.expiring.id].sort());

    const file = await as(quality).get('/training/compliance/people/export?state=overdue').expect(200);
    expect(file.headers['content-type']).toContain('text/csv');
    expect(file.headers['content-disposition']).toMatch(/^attachment; filename="training-overdue-\d{4}-\d{2}-\d{2}\.csv"$/);
    expect(file.text.startsWith('﻿"Person","Employee number","Unit","Course","State","Due on","Valid until"')).toBe(true);
    expect(file.text).toContain('"Person overdue"');
    expect(file.text).toContain('"Overdue"');
    const byUnit = (await as(quality).get('/training/compliance/export?by=unit').expect(200)).text;
    expect(byUnit.startsWith('﻿"Unit (with the units beneath it)","Due or done","Compliant","Compliance (%)"')).toBe(true);
    expect(byUnit).toContain('"Unit D2","1","0","0","0","1","0"');
    const [entry] = await bench.owner.db
      .select({ changes: auditLog.changes })
      .from(auditLog)
      .where(and(eq(auditLog.tenantId, h.id), eq(auditLog.action, 'training_compliance_exported')))
      .orderBy(desc(auditLog.occurredAt));
    expect(entry.changes).toMatchObject({ view: 'summary', groupedBy: 'unit', rows: 3 });
    expect(JSON.stringify(entry.changes)).not.toContain('Person');
  });

  it('T5: readers of training over its unit read a session and its list, and do nothing on it', async () => {
    const made = (
      await as(quality)
        .post('/training/courses')
        .send({ code: 'FIRE-1', name: { en: 'Fire safety' }, delivery: 'classroom', ownerId: quality.id, ownerUnitId: null, durationMinutes: 60, renewalMonths: 12, locales: ['en'] })
        .expect(201)
    ).body;
    const draft = (await as(quality).put(`/training/courses/${made.id}/versions/draft`).send({ content: [{ heading: null, text: { en: 'Exits.' } }], revision: made.revision }).expect(200)).body;
    await as(quality).post(`/training/courses/${made.id}/versions/draft/publish`).send({ retrainingNeeded: false, password, revision: draft.revision }).expect(200);
    let session = (
      await as(quality)
        .post('/training/sessions')
        .send({
          courseId: made.id,
          orgUnitId: d1,
          startsAt: new Date(Date.now() + 86_400_000).toISOString(),
          endsAt: new Date(Date.now() + 90_000_000).toISOString(),
          place: { en: 'Room 2' },
          locale: 'en',
          trainerIds: [quality.id],
          capacity: 5,
        })
        .expect(201)
    ).body;
    session = (await as(quality).put(`/training/sessions/${session.id}/people`).send({ add: [people.overdue.id], revision: session.revision }).expect(200)).body;
    // A reader of D1 lists it and reads its list, with nothing to do.
    expect((await as(lead).get('/training/sessions').expect(200)).body.items.map((s: { id: string }) => s.id)).toContain(session.id);
    const read = (await as(lead).get(`/training/sessions/${session.id}`).expect(200)).body;
    expect(read.list.map((p: { userId: string }) => p.userId)).toEqual([people.overdue.id]);
    expect(read.moves).toEqual([]);
    expect(read.manages).toBe(false);
    // Nor may they change it.
    await as(lead).put(`/training/sessions/${session.id}/people`).send({ add: [people.compliant.id], revision: read.revision }).expect(403);
    // A reader of D2 does not see it.
    await bench.createRole(h, 'd2_reader', ['training.view']);
    const d2Reader = await bench.createStaff(h, 'd2reader', { role: 'd2_reader', orgUnitId: d2 });
    expect((await as(d2Reader).get('/training/sessions').expect(200)).body.items.map((s: { id: string }) => s.id)).not.toContain(session.id);
    await as(d2Reader).get(`/training/sessions/${session.id}`).expect(404);
  });

  it('T1: the assignments of a unit include those of the units beneath it, with each person’s unit', async () => {
    const items = (await as(quality).get(`/training/assignments?orgUnitId=${facility}&courseId=${courseId}&pageSize=100`).expect(200)).body.items;
    const units = new Set(items.map((i: { person: { orgUnitId: string } }) => i.person.orgUnitId));
    expect(units).toEqual(new Set([d1, d2]));
  });
});
