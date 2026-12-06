import '../src/env.js';
import { randomBytes } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { contentHash } from '../src/approvals/signatures.js';
import { ComplianceCheck } from '../src/compliance/compliance-check.service.js';
import { monthsAfter } from '../src/compliance/compliance.service.js';
import { RECORD_LATER_DAYS } from '../src/compliance/recorded-later.js';
import { auditLog, controlCheckOccurrences, controlChecks, signatures, tenants } from '../src/database/schema.js';
import { wordDay } from '../src/i18n/dates.js';
import { dayOf, shiftDay } from '../src/i18n/time-zones.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * Checks recorded later (docs/specs/compliance-calendar.md, decisions 12
 * and 13): a check performed before the client used the calendar, recorded
 * with its true day and shown everywhere as recorded later; refused for an
 * occurrence due after the calendar's first day, which keeps the moment it
 * is recorded; signed with its own statement; counted on time by the day
 * performed, and counted apart.
 */
describe('compliance calendar: checks recorded later', () => {
  const run = randomBytes(4).toString('hex');
  const password = `hospital-pass-${run}`;
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let other: Hospital;
  let quality: Staff;
  let performer: Staff;
  let reviewer: Staff;
  let reporter: Staff;
  let otherQuality: Staff;
  let today: string;
  const day = (n: number) => shiftDay(today, n);

  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
    patch: (url: string) => http().patch(url).set('Cookie', who.cookie),
  });
  type Occurrence = {
    id: string;
    dueOn: string;
    status: string;
    performedAt: string | null;
    performedOn: string | null;
    recordedAt: string | null;
    recordedOn: string | null;
    recordedLate: boolean;
    lateReason: Record<string, string> | null;
    onTime: boolean | null;
    scheduledOn: string;
    moved: boolean;
    mayPerform: boolean;
    mayRecordLater: boolean;
    signature: { meaning: string; contentHash: string } | null;
  };
  type Check = {
    id: string;
    reference: string;
    title: Record<string, string>;
    requirements: string[];
    overdue: boolean;
    nextDueOn: string | null;
    recordLater: { startedOn: string; closesOn: string; latestPerformedOn: string; open: boolean };
    occurrences: Occurrence[];
  };
  const make = async (firstDueOn: string, extra: Record<string, unknown> = {}) =>
    (
      await as(quality)
        .post('/compliance/checks')
        .send({
          title: { en: `Quarterly operational review ${run}` },
          requirements: ['12.4.2', '12.4.2.1'],
          frequencyMonths: 3,
          performerId: performer.id,
          reviewerId: reviewer.id,
          firstDueOn,
          ...extra,
        })
        .expect(201)
    ).body as Check;
  const late = (extra: Record<string, unknown> = {}) => ({
    result: 'done',
    note: { en: 'Logs, firewall rules and alerts reviewed per the procedure.' },
    evidenceReference: 'Paper register, binder OPS-7',
    performedOn: day(-62),
    lateReason: { en: 'Performed before the calendar was used; brought in from the paper register.' },
    ...extra,
  });
  /** A file's body as text, whatever its type. */
  const text = async (who: { cookie: string }, url: string) =>
    (
      await as(who)
        .get(url)
        .buffer(true)
        .parse((r, done) => {
          const chunks: Buffer[] = [];
          r.on('data', (c: Buffer) => chunks.push(c));
          r.on('end', () => done(null, Buffer.concat(chunks)));
        })
        .expect(200)
    ).body.toString('utf8') as string;
  const recordLate = (who: Staff, occurrenceId: string, body: Record<string, unknown>) => as(who).post(`/compliance/occurrences/${occurrenceId}/perform`).send(body);

  beforeAll(async () => {
    bench = await testBench('recordlater', run);
    h = await bench.createHospital('main', { industryProfile: 'infosec', accreditationStandard: 'PCI_DSS_4' });
    other = await bench.createHospital('other', { industryProfile: 'infosec', accreditationStandard: 'PCI_DSS_4' });
    const [tenant] = await bench.owner.db.select({ timeZone: tenants.timeZone }).from(tenants).where(eq(tenants.id, h.id));
    today = dayOf(new Date(), tenant.timeZone);
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    performer = await bench.createStaff(h, 'performer', { role: 'reporter', orgUnitId: null });
    await bench.createRole(h, `creviewer_${run}`, ['compliance.manage']);
    reviewer = await bench.createStaff(h, 'reviewer', { role: `creviewer_${run}`, orgUnitId: null });
    reporter = await bench.createStaff(h, 'reporter', { role: 'reporter', orgUnitId: null });
    otherQuality = await bench.createStaff(other, 'oq', { role: 'quality_officer', orgUnitId: null });
  }, 120_000);

  afterAll(() => bench?.close());

  it('opens the window on the calendar\'s first day, for 90 days, and says so on the check', async () => {
    const c = await make(day(-60));
    expect(RECORD_LATER_DAYS).toBe(90);
    // The module was switched on for this client today.
    expect(c.recordLater).toEqual({ startedOn: today, closesOn: day(89), latestPerformedOn: day(-1), open: true });
    const occ = c.occurrences[0];
    // A compliance manager who is not its reviewer may; the reviewer, and the performer without the permission, may not.
    expect(occ.mayRecordLater).toBe(true);
    expect((await as(reviewer).get(`/compliance/checks/${c.id}`).expect(200)).body.occurrences[0].mayRecordLater).toBe(false);
    expect((await as(performer).get(`/compliance/checks/${c.id}`).expect(200)).body.occurrences[0].mayRecordLater).toBe(false);
    // An occurrence due from the first day on: never.
    expect((await make(day(10))).occurrences[0].mayRecordLater).toBe(false);
  });

  it('refuses without a session (401), without compliance.manage (403), another hospital\'s occurrence (404), and invalid input (400)', async () => {
    const c = await make(day(-60));
    const occ = c.occurrences[0].id;
    await http().post(`/compliance/occurrences/${occ}/perform`).send(late()).expect(401);
    // The performer records the result, but recording later is for whoever keeps the calendar.
    expect((await recordLate(performer, occ, late()).expect(403)).body).toEqual({ code: 'missing_permission', permission: 'compliance.manage' });
    expect((await recordLate(reporter, occ, late()).expect(403)).body.code).toBe('missing_permission');
    // Another hospital's compliance manager: as if it did not exist.
    await recordLate(otherQuality, occ, late()).expect(404);
    // Strict input: a reason without a day, a day that is not one, an unknown field.
    await recordLate(quality, occ, { result: 'done', lateReason: { en: 'Why' } }).expect(400);
    await recordLate(quality, occ, late({ performedOn: '2026-02-30' })).expect(400);
    await recordLate(quality, occ, late({ performedOn: 'yesterday' })).expect(400);
    await recordLate(quality, occ, late({ recordedAt: new Date().toISOString() })).expect(400);
    await recordLate(quality, occ, late({ lateReason: { en: '' } })).expect(400);
    // Nothing was recorded.
    const [row] = await bench.owner.db.select({ status: controlCheckOccurrences.status }).from(controlCheckOccurrences).where(eq(controlCheckOccurrences.id, occ));
    expect(row.status).toBe('open');
  });

  it('refuses a check recorded later without its reason or where the original record is kept', async () => {
    const c = await make(day(-60));
    const occ = c.occurrences[0].id;
    const { lateReason: _reason, ...noReason } = late();
    expect((await recordLate(quality, occ, noReason).expect(400)).body).toEqual({ code: 'recorded_later_incomplete', missing: ['reason'] });
    expect((await recordLate(quality, occ, late({ evidenceReference: null })).expect(400)).body).toEqual({ code: 'recorded_later_incomplete', missing: ['evidenceReference'] });
    const { evidenceReference: _evidence, ...neither } = noReason;
    expect((await recordLate(quality, occ, neither).expect(400)).body).toEqual({ code: 'recorded_later_incomplete', missing: ['reason', 'evidenceReference'] });
  });

  it('refuses a day in the future, a day from the calendar\'s first day on, and a day of an earlier cycle', async () => {
    const c = await make(day(-60));
    const occ = c.occurrences[0].id;
    expect((await recordLate(quality, occ, late({ performedOn: day(1) })).expect(400)).body).toEqual({ code: 'performed_on_future', today });
    // Today is the calendar's first day: a check performed today is recorded as it is, not later.
    expect((await recordLate(quality, occ, late({ performedOn: today })).expect(400)).body).toEqual({ code: 'performed_after_start', startedOn: today, latestPerformedOn: day(-1) });
    // Not after the previous cycle's due day: it would be that cycle's.
    const earliest = shiftDay(monthsAfter(day(-60), -3), 1);
    expect((await recordLate(quality, occ, late({ performedOn: shiftDay(earliest, -1) })).expect(400)).body).toEqual({ code: 'performed_before_cycle', earliestPerformedOn: earliest });
    await recordLate(quality, occ, late({ performedOn: earliest })).expect(200);
  });

  it('refuses the check\'s reviewer, who signs it', async () => {
    const c = await make(day(-60));
    expect((await recordLate(reviewer, c.occurrences[0].id, late()).expect(403)).body.code).toBe('reviewer_cannot_record');
  });

  it('records it with its true day, keeps the moment it was recorded, shows it as recorded later, and reminds of nothing but its review', async () => {
    const c = await make(day(-60));
    const occ = c.occurrences[0];
    // Overdue while not performed.
    expect(c.overdue).toBe(true);
    const before = Date.now();
    const done = (await recordLate(quality, occ.id, late()).expect(200)).body as Check;
    const after = Date.now();
    const o = done.occurrences.find((x) => x.id === occ.id)!;
    expect(o).toMatchObject({
      status: 'performed',
      performedOn: day(-62),
      recordedOn: today,
      recordedLate: true,
      onTime: true,
      lateReason: { en: 'Performed before the calendar was used; brought in from the paper register.' },
      // Its performer may still record it again until it is signed; the one who recorded it later is not its performer.
      mayPerform: false,
    });
    // The moment it was recorded, never the day it was performed.
    expect(o.recordedAt).toBe(o.performedAt);
    expect(new Date(o.recordedAt!).getTime()).toBeGreaterThanOrEqual(before - 1000);
    expect(new Date(o.recordedAt!).getTime()).toBeLessThanOrEqual(after + 1000);
    const [row] = await bench.owner.db.select().from(controlCheckOccurrences).where(eq(controlCheckOccurrences.id, occ.id));
    expect(row).toMatchObject({ performedOn: day(-62), recordedLate: true, performedBy: quality.id });
    expect(row.performedAt!.getTime()).toBeGreaterThanOrEqual(before - 1000);
    // Performed: no longer overdue, on the check and in the list.
    expect(done.overdue).toBe(false);
    const listed = ((await as(quality).get(`/compliance/checks?q=${encodeURIComponent(c.reference)}`).expect(200)).body.items as (Check & { current: Occurrence })[])[0];
    expect(listed.overdue).toBe(false);
    expect(listed.current).toMatchObject({ id: occ.id, status: 'performed', performedOn: day(-62), recordedOn: today, recordedLate: true, recordedAt: o.recordedAt });
    const overdueList = (await as(quality).get('/compliance/checks?state=overdue').expect(200)).body.items as { id: string }[];
    expect(overdueList.map((i) => i.id)).not.toContain(c.id);

    // Reminders: no overdue one once recorded; its review is due from when it was recorded, not from the day performed.
    await bench.app.get(ComplianceCheck, { strict: false }).run(new Date(), [h.id]);
    const sent = (
      await bench.owner.db.execute<{ kind: string }>(sql`select kind from control_check_reminders where occurrence_id = ${occ.id}::uuid`)
    ).rows.map((r) => r.kind);
    expect(sent).toEqual(['review_due']);
    // Still unsigned a week after it was recorded: late for its review, and the reminder names the day it was performed.
    await bench.owner.db.update(controlCheckOccurrences).set({ performedAt: new Date(Date.now() - 8 * 86_400_000) }).where(eq(controlCheckOccurrences.id, occ.id));
    await bench.app.get(ComplianceCheck, { strict: false }).run(new Date(), [h.id]);
    const { rows: told } = await bench.owner.db.execute<{ data: Record<string, unknown> }>(
      sql`select data from notifications where tenant_id = ${h.id} and kind = 'control_check_review_overdue' and data ->> 'occurrenceId' = ${occ.id}`,
    );
    expect(told.length).toBeGreaterThan(0);
    expect(told.every((n) => n.data.performedOn === day(-62) && n.data.days === 7)).toBe(true);
  });

  it('signs it with its own statement, which covers both days, and sets the next one from the due day', async () => {
    const c = await make(day(-60), { title: { en: `Signed later ${run}` } });
    const occ = c.occurrences[0];
    const done = (await recordLate(quality, occ.id, late()).expect(200)).body as Check;
    const o = done.occurrences.find((x) => x.id === occ.id)!;
    // Whoever recorded it never signs it, but they are not its reviewer; the reviewer signs it.
    const signed = (await as(reviewer).post(`/compliance/occurrences/${occ.id}/sign`).send({ password, attachmentIds: [], performedAt: o.performedAt }).expect(200)).body as Check;
    const s = signed.occurrences.find((x) => x.id === occ.id)!;
    expect(s.signature!.meaning).toBe('control_check_reviewed_recorded_later');
    expect(s).toMatchObject({ status: 'signed', performedOn: day(-62), recordedOn: today, recordedLate: true });
    // What was signed, both days and the statement naming them among it.
    const expected = {
      statement: { meaning: 'control_check_reviewed_recorded_later', performedOn: day(-62), recordedOn: today },
      recordedLater: { performedOn: day(-62), recordedOn: today, reason: { en: 'Performed before the calendar was used; brought in from the paper register.' } },
      check: { id: c.id, reference: c.reference, title: c.title, requirements: c.requirements },
      occurrence: {
        id: occ.id,
        dueOn: day(-60),
        result: 'done',
        note: { en: 'Logs, firewall rules and alerts reviewed per the procedure.' },
        evidenceReference: 'Paper register, binder OPS-7',
        performedBy: quality.id,
        performedAt: o.performedAt,
        remediationNote: null,
      },
      evidence: [],
      reviewNote: null,
    };
    expect(s.signature!.contentHash).toBe(contentHash(expected));
    const [stored] = await bench.owner.db.select({ meaning: signatures.meaning }).from(signatures).where(eq(signatures.subjectId, occ.id));
    expect(stored.meaning).toBe('control_check_reviewed_recorded_later');
    // The next is due three months after this one was due: the calendar does not move.
    expect(signed.nextDueOn).toBe(monthsAfter(day(-60), 3));
    // Final: neither recorded again nor recorded later again.
    expect((await recordLate(quality, occ.id, late()).expect(409)).body.code).toBe('occurrence_signed');

    // Audited, with the day performed and that it was recorded later, never the reason nor the reference.
    const entries = await bench.owner.db
      .select({ action: auditLog.action, changes: auditLog.changes })
      .from(auditLog)
      .where(and(eq(auditLog.tenantId, h.id), eq(auditLog.entityId, c.id)));
    const performed = entries.find((e) => e.action === 'control_check_performed')!;
    expect(performed.changes).toEqual({
      occurrenceId: occ.id,
      dueOn: day(-60),
      result: 'done',
      evidenceReferenceGiven: true,
      performedOn: day(-62),
      recordedLate: true,
      reasonGiven: true,
    });
    expect(entries.find((e) => e.action === 'control_check_signed')!.changes).toMatchObject({ occurrenceId: occ.id, performedOn: day(-62), recordedLate: true });
    expect(JSON.stringify(entries.map((e) => e.changes))).not.toMatch(/paper register|OPS-7/i);
    // Worded in the audit trail.
    const trail = await text(h, '/audit/exports/entries?actions=control_check_performed&locale=en');
    expect(trail).toContain('Recorded later than performed: Yes');
    expect(trail).toContain(`Performed on: ${wordDay(day(-62), 'en')}`);
  });

  it('keeps the real moment for a check due after the calendar\'s first day, even when late, and the usual statement for it', async () => {
    const later = await bench.createHospital('started', { industryProfile: 'infosec', accreditationStandard: 'PCI_DSS_4' });
    const keeper = await bench.createStaff(later, 'keeper', { role: 'quality_officer', orgUnitId: null });
    const doer = await bench.createStaff(later, 'doer', { role: 'reporter', orgUnitId: null });
    await bench.createRole(later, `lreviewer_${run}`, ['compliance.manage']);
    const signer = await bench.createStaff(later, 'signer', { role: `lreviewer_${run}`, orgUnitId: null });
    // This client started the calendar 30 days ago.
    await bench.owner.db.execute(sql`update module_starts set started_on = ${day(-30)}::date where tenant_id = ${later.id} and module = 'compliance'`);
    const body = (firstDueOn: string) => ({ title: { en: `Late check ${run}` }, requirements: ['12.4.2'], frequencyMonths: 3, performerId: doer.id, reviewerId: signer.id, firstDueOn });
    const c = (await as(keeper).post('/compliance/checks').send(body(day(-10))).expect(201)).body as Check;
    const occ = c.occurrences[0];
    expect(occ.mayRecordLater).toBe(false);
    // Due ten days ago, after the calendar's first day: it is late, and cannot be made to look otherwise.
    expect((await recordLate(keeper, occ.id, late({ performedOn: day(-40) })).expect(400)).body).toEqual({ code: 'due_after_start', dueOn: day(-10), scheduledOn: day(-10), startedOn: day(-30) });
    expect((await recordLate(keeper, occ.id, late({ performedOn: day(-12) })).expect(400)).body.code).toBe('due_after_start');
    // Recorded now, by its performer: performed today, late, not recorded later.
    const done = (await as(doer).post(`/compliance/occurrences/${occ.id}/perform`).send({ result: 'done' }).expect(200)).body as Check;
    const o = done.occurrences.find((x) => x.id === occ.id)!;
    expect(o).toMatchObject({ performedOn: today, recordedOn: today, recordedLate: false, onTime: false, lateReason: null });
    const signed = (await as(signer).post(`/compliance/occurrences/${occ.id}/sign`).send({ password, attachmentIds: [], performedAt: o.performedAt }).expect(200)).body as Check;
    expect(signed.occurrences.find((x) => x.id === occ.id)!.signature!.meaning).toBe('control_check_reviewed');

    // An occurrence due before the first day may still be recorded later, while the window is open...
    const old = (await as(keeper).post('/compliance/checks').send(body(day(-45))).expect(201)).body as Check;
    expect(old.occurrences[0].mayRecordLater).toBe(true);
    // ... but not performed after the first day.
    expect((await recordLate(keeper, old.occurrences[0].id, late({ performedOn: day(-30) })).expect(400)).body.code).toBe('performed_after_start');
    // Once the window has closed (the 90th day, counting the first, has passed): never.
    await bench.owner.db.execute(sql`update module_starts set started_on = ${day(-90)}::date where tenant_id = ${later.id} and module = 'compliance'`);
    const closed = (await as(keeper).get(`/compliance/checks/${old.id}`).expect(200)).body as Check;
    expect(closed.recordLater).toEqual({ startedOn: day(-90), closesOn: day(-1), latestPerformedOn: day(-91), open: false });
    expect(closed.occurrences[0].mayRecordLater).toBe(false);
    expect((await recordLate(keeper, old.occurrences[0].id, late({ performedOn: day(-100) })).expect(403)).body).toEqual({ code: 'record_later_closed', closedOn: day(-1), startedOn: day(-90) });
    // With no first day recorded at all: closed (fails closed).
    await bench.owner.db.execute(sql`delete from module_starts where tenant_id = ${later.id} and module = 'compliance'`);
    expect((await recordLate(keeper, old.occurrences[0].id, late({ performedOn: day(-50) })).expect(403)).body.code).toBe('record_later_closed');
    // And the database holds the three together: a day without a reason is refused whoever writes it.
    await expect(
      bench.owner.db.update(controlCheckOccurrences).set({ performedOn: day(-50), recordedLate: true }).where(eq(controlCheckOccurrences.id, old.occurrences[0].id)),
    ).rejects.toThrow();
  });

  it('security review H1: never backdates an occurrence scheduled after the calendar\'s first day by moving its due day first', async () => {
    const c = await make(day(10), { title: { en: `Moved then backdated ${run}` } });
    const occ = c.occurrences[0];
    expect(occ).toMatchObject({ scheduledOn: day(10), moved: false });
    // A due day never moves onto a day already past.
    expect((await as(quality).patch(`/compliance/checks/${c.id}`).send({ revision: 1, nextDueOn: day(-40) }).expect(400)).body).toEqual({ code: 'next_due_in_past', today });
    // Moved forward it may be, and today too.
    await as(quality).patch(`/compliance/checks/${c.id}`).send({ revision: 1, nextDueOn: today }).expect(200);
    // Even if its due day were moved into the past by other means, it was scheduled after go-live: refused.
    await bench.owner.db.update(controlCheckOccurrences).set({ dueOn: day(-40) }).where(eq(controlCheckOccurrences.id, occ.id));
    const moved = (await as(quality).get(`/compliance/checks/${c.id}`).expect(200)).body as Check;
    expect(moved.occurrences[0]).toMatchObject({ dueOn: day(-40), scheduledOn: day(10), moved: true, mayRecordLater: false });
    expect((await recordLate(quality, occ.id, late({ performedOn: day(-41) })).expect(400)).body).toEqual({ code: 'due_after_start', dueOn: day(-40), scheduledOn: day(10), startedOn: today });
    // The day it was scheduled is never changed, whoever writes.
    await expect(bench.owner.db.update(controlCheckOccurrences).set({ scheduledOn: day(-40) }).where(eq(controlCheckOccurrences.id, occ.id))).rejects.toThrow();
    await expect(bench.owner.db.update(controlCheckOccurrences).set({ scheduledFrequencyMonths: 12 }).where(eq(controlCheckOccurrences.id, occ.id))).rejects.toThrow();
  });

  it('security review L2: counts the cycle by the frequency in force when it was scheduled, not one raised since', async () => {
    const c = await make(day(-60), { title: { en: `Frequency raised ${run}` } });
    // Every year from now on: the quarter already scheduled stays a quarter.
    await as(quality).patch(`/compliance/checks/${c.id}`).send({ revision: 1, frequencyMonths: 12 }).expect(200);
    const earliest = shiftDay(monthsAfter(day(-60), -3), 1);
    expect((await recordLate(quality, c.occurrences[0].id, late({ performedOn: shiftDay(earliest, -1) })).expect(400)).body).toEqual({ code: 'performed_before_cycle', earliestPerformedOn: earliest });
  });

  it('security review L1: the database refuses a day performed on or after the day recorded, and an open occurrence recorded later', async () => {
    const c = await make(day(-60), { title: { en: `Database guard ${run}` } });
    const occ = c.occurrences[0].id;
    await recordLate(quality, occ, late()).expect(200);
    const reason = { en: 'x' };
    // The day recorded (today, on the client's calendar) or later: refused.
    await expect(bench.owner.db.update(controlCheckOccurrences).set({ performedOn: today, recordedLateReason: reason }).where(eq(controlCheckOccurrences.id, occ))).rejects.toThrow();
    await expect(bench.owner.db.update(controlCheckOccurrences).set({ performedOn: day(3) }).where(eq(controlCheckOccurrences.id, occ))).rejects.toThrow();
    // The day before: as the API wrote it, accepted.
    await bench.owner.db.update(controlCheckOccurrences).set({ performedOn: day(-61) }).where(eq(controlCheckOccurrences.id, occ));
    // Recorded later and open: refused, even with everything else in place.
    const open = await make(day(-60), { title: { en: `Database guard open ${run}` } });
    await expect(
      bench.owner.db
        .update(controlCheckOccurrences)
        .set({ performedOn: day(-62), recordedLate: true, recordedLateReason: reason, evidenceReference: 'x', performedAt: new Date() })
        .where(eq(controlCheckOccurrences.id, open.occurrences[0].id)),
    ).rejects.toThrow();
  });

  it('shows both days in the PCI DSS evidence view and its file', async () => {
    const c = await make(day(-60), { title: { en: `Evidence later ${run}` }, requirements: ['12.10.2'] });
    await recordLate(quality, c.occurrences[0].id, late()).expect(200);
    const view = (await as(quality).get('/pci-evidence').expect(200)).body as {
      requirements: { number: string; items: { ref: string; records: { id: string; kind: string; lastPerformed: Record<string, unknown> | null }[] }[] }[];
    };
    const record = view.requirements
      .find((r) => r.number === '12')!
      .items.find((i) => i.ref === '12.10.2')!
      .records.find((r) => r.id === c.id)!;
    expect(record.lastPerformed).toMatchObject({ occurrenceId: c.occurrences[0].id, dueOn: day(-60), performedOn: day(-62), recordedOn: today, recordedLate: true, onTime: true, signed: false });
    expect(record.lastPerformed!.recordedAt).toEqual(expect.any(String));
    // A check never performed says so.
    const never = await make(day(20), { title: { en: `Never performed ${run}` }, requirements: ['12.10.2'] });
    const again = (await as(quality).get('/pci-evidence').expect(200)).body as typeof view;
    expect(again.requirements.find((r) => r.number === '12')!.items.find((i) => i.ref === '12.10.2')!.records.find((r) => r.id === never.id)!.lastPerformed).toBeNull();
    // The file says what the page says (the CSV writes days as a spreadsheet reads them, as it does the next due day).
    const csv = await text(quality, '/pci-evidence/export?format=csv');
    const line = csv.split('\n').find((l) => l.includes(c.reference))!;
    expect(line).toContain(`Last performed: ${day(-62)} · recorded later, on ${today} · waiting for its review`);
  });

  it('counts on-time performance by the day performed, recorded-later ones counted apart (decision 13)', async () => {
    // A period of its own: occurrences due 200 to 190 days ago.
    const onTime = await make(day(-200), { title: { en: `Measured on time ${run}` } });
    const lateOne = await make(day(-195), { title: { en: `Measured late ${run}` } });
    await make(day(-192), { title: { en: `Measured not performed ${run}` } });
    // Not done, recorded later: its own bucket, never on time (security review, M2).
    const notDone = await make(day(-198), { title: { en: `Measured not done ${run}` } });
    // Moved forward, out of the period: still counted, against the day it was scheduled (M1).
    const moved = await make(day(-193), { title: { en: `Measured moved ${run}` } });
    await recordLate(quality, onTime.occurrences[0].id, late({ performedOn: day(-205) })).expect(200);
    await recordLate(quality, lateOne.occurrences[0].id, late({ performedOn: day(-190) })).expect(200);
    const nd = (await recordLate(quality, notDone.occurrences[0].id, late({ result: 'not_done', performedOn: day(-199) })).expect(200)).body as Check;
    expect(nd.occurrences[0]).toMatchObject({ performedOn: day(-199), onTime: null });
    const mv = (await as(quality).patch(`/compliance/checks/${moved.id}`).send({ revision: 1, nextDueOn: day(5) }).expect(200)).body as Check;
    expect(mv.occurrences[0]).toMatchObject({ dueOn: day(5), scheduledOn: day(-193), moved: true });
    const url = `/compliance/measures?from=${day(-200)}&to=${day(-190)}`;
    await http().get(url).expect(401);
    expect((await as(reporter).get(url).expect(403)).body).toEqual({ code: 'missing_permission', permission: 'compliance.view' });
    // The performer acts on their checks, but does not read the calendar's figures.
    await as(performer).get(url).expect(403);
    await as(quality).get(`/compliance/measures?from=${day(-190)}&to=${day(-200)}`).expect(400);
    await as(quality).get(`/compliance/measures?from=${day(-200)}&to=${day(-190)}&unit=x`).expect(400);
    await as(quality).get('/compliance/measures?from=2026-13-01').expect(400);
    const figures = (await as(quality).get(url).expect(200)).body;
    expect(figures).toEqual({
      from: day(-200),
      to: day(-190),
      today,
      due: 5,
      measured: 5,
      performed: 3,
      onTime: 1,
      late: 1,
      notDone: 1,
      notPerformed: 2,
      notYetDue: 0,
      signed: 0,
      moved: 1,
      recordedLate: { total: 3, onTime: 1, late: 1, notDone: 1 },
      onTimePercent: 20,
    });
    // The last twelve months by default.
    expect((await as(quality).get('/compliance/measures').expect(200)).body).toMatchObject({ to: today, from: shiftDay(monthsAfter(today, -12), 1) });
    // Another hospital's figures hold none of these.
    expect((await as(otherQuality).get(url).expect(200)).body).toMatchObject({ due: 0, performed: 0 });
    // The checks themselves are still this hospital's only.
    const [{ n }] = (await bench.owner.db.execute<{ n: number }>(sql`select count(*)::int as n from ${controlChecks} where tenant_id = ${other.id}`)).rows;
    expect(n).toBe(0);
  });
});
