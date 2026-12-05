import '../src/env.js';
import { randomBytes } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { auditLog, controlCheckOccurrences, emailQueue, notifications, tenants } from '../src/database/schema.js';
import { ComplianceCheck, REVIEW_OVERDUE_DAYS } from '../src/compliance/compliance-check.service.js';
import { EmailWorker } from '../src/email/email-worker.service.js';
import { monthsAfter } from '../src/compliance/compliance.service.js';
import { INFOSEC_STARTER_CHECKS } from '../src/compliance/starters.js';
import { dayOf, shiftDay } from '../src/i18n/time-zones.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * The compliance calendar (docs/specs/compliance-calendar.md): recurring
 * control checks, performed then reviewed and signed by someone else,
 * final once signed; reminders; starter checks; the card-number guard; one
 * hospital only.
 */
describe('compliance calendar', () => {
  const run = randomBytes(4).toString('hex');
  const password = `hospital-pass-${run}`;
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let other: Hospital;
  let quality: Staff;
  let performer: Staff;
  let reviewer: Staff;
  let third: Staff;
  let reporter: Staff;
  let otherQuality: Staff;
  let check: ComplianceCheck;
  let today: string;

  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
    patch: (url: string) => http().patch(url).set('Cookie', who.cookie),
  });
  const body = (extra: Record<string, unknown> = {}) => ({
    title: { en: `Quarterly operational review ${run}` },
    requirements: ['12.4.2', '12.4.2.1'],
    frequencyMonths: 3,
    performerId: performer.id,
    reviewerId: reviewer.id,
    firstDueOn: shiftDay(today, 10),
    ...extra,
  });
  type Occurrence = {
    id: string;
    dueOn: string;
    status: string;
    performedAt: string | null;
    mayPerform: boolean;
    maySign: boolean;
    signature: { contentHash: string } | null;
  };
  type Check = { id: string; reference: string; revision: number; nextDueOn: string; occurrences: Occurrence[] };
  /** When the result of an occurrence was recorded, as the reviewer reads it on the check. */
  const seen = async (who: { cookie: string }, checkId: string, occurrenceId: string) =>
    ((await as(who).get(`/compliance/checks/${checkId}`).expect(200)).body as Check).occurrences.find((o) => o.id === occurrenceId)!.performedAt;
  /** As the application, never as the owner: what `trustline_app` may do to these tables. */
  const asApp = (tenantId: string, statement: ReturnType<typeof sql>) =>
    bench.owner.db.transaction(async (tx) => {
      await tx.execute(sql`set local role trustline_app`);
      await tx.execute(sql`select set_config('app.tenant_id', ${tenantId}, true)`);
      return tx.execute(statement);
    });
  const kinds = async (userId: string) =>
    (await bench.owner.db.select({ kind: notifications.kind }).from(notifications).where(eq(notifications.userId, userId))).map((n) => n.kind);

  /** The notifications queued for email at once, about these records. */
  const queued = async (tenantId: string) =>
    (
      await bench.owner.db
        .select({ kind: notifications.kind, userId: notifications.userId, data: notifications.data, category: emailQueue.category })
        .from(emailQueue)
        .innerJoin(notifications, eq(notifications.id, emailQueue.notificationId))
        .where(eq(emailQueue.tenantId, tenantId))
    ).map((m) => ({ ...m, kind: m.kind as string }));
  /** The emails sent at once to a person, after the worker's run. */
  const sentTo = async (tenantId: string, userId: string) => {
    await bench.app.get(EmailWorker, { strict: false }).run(new Date(), [tenantId]);
    return (
      await bench.owner.db.execute<{ subject: string; text_body: string }>(sql`
        select o.subject, o.text_body from email_outbox o join email_queue q on q.id = o.queue_id
        where o.tenant_id = ${tenantId} and q.user_id = ${userId} and q.category = 'immediate'`)
    ).rows;
  };

  beforeAll(async () => {
    bench = await testBench('calendar', run);
    check = bench.app.get(ComplianceCheck, { strict: false });
    h = await bench.createHospital('main', { industryProfile: 'infosec', accreditationStandard: 'PCI_DSS_4' });
    other = await bench.createHospital('other');
    const [tenant] = await bench.owner.db.select({ timeZone: tenants.timeZone }).from(tenants).where(eq(tenants.id, h.id));
    today = dayOf(new Date(), tenant.timeZone);
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    performer = await bench.createStaff(h, 'performer', { role: 'reporter', orgUnitId: null });
    // A reviewer holds compliance.manage for the whole organization (12.4.2.1; quality review 10).
    await bench.createRole(h, `creviewer_${run}`, ['compliance.manage']);
    reviewer = await bench.createStaff(h, 'reviewer', { role: `creviewer_${run}`, orgUnitId: null });
    third = await bench.createStaff(h, 'third', { role: 'reporter', orgUnitId: null });
    reporter = await bench.createStaff(h, 'reporter', { role: 'reporter', orgUnitId: null });
    otherQuality = await bench.createStaff(other, 'oq', { role: 'quality_officer', orgUnitId: null });
  }, 120_000);

  afterAll(() => bench?.close());

  it('refuses without a session (401), without compliance.manage (403), and invalid input (400), the reviewer never the performer', async () => {
    await http().get('/compliance/checks').expect(401);
    await http().post('/compliance/checks').send(body()).expect(401);
    await as(reporter).post('/compliance/checks').send(body()).expect(403);
    await as(reporter).get('/compliance/starters').expect(403);
    await as(quality).post('/compliance/checks').send(body({ frequencyMonths: 0 })).expect(400);
    await as(quality).post('/compliance/checks').send(body({ requirements: ['not a requirement'] })).expect(400);
    await as(quality).post('/compliance/checks').send(body({ extra: 1 })).expect(400);
    expect((await as(quality).post('/compliance/checks').send(body({ reviewerId: performer.id })).expect(400)).body.code).toBe('reviewer_is_performer');
    expect((await as(quality).post('/compliance/checks').send(body({ reviewerId: otherQuality.id })).expect(400)).body.code).toBe('unknown_person');
    expect((await as(quality).post('/compliance/checks').send(body({ starterCode: 'nothing_like_it' })).expect(400)).body.code).toBe('unknown_starter');
  });

  it('runs a cycle: performed by the performer, signed by the independent reviewer with a password, final, the next one due a frequency later', async () => {
    let c = (await as(quality).post('/compliance/checks').send(body()).expect(201)).body as Check;
    expect(c.reference).toMatch(/^CHK-\d{4}-\d{5}$/);
    expect(c.occurrences).toHaveLength(1);
    const first = c.occurrences[0];
    expect(first).toMatchObject({ dueOn: shiftDay(today, 10), status: 'open' });
    // Only the performer records it.
    expect((await as(reviewer).post(`/compliance/occurrences/${first.id}/perform`).send({ result: 'done' }).expect(403)).body.code).toBe('not_performer');
    // Not signed before it is performed.
    expect((await as(reviewer).post(`/compliance/occurrences/${first.id}/sign`).send({ password, attachmentIds: [], performedAt: new Date().toISOString() }).expect(409)).body.code).toBe('not_performed');
    c = (await as(performer).post(`/compliance/occurrences/${first.id}/perform`).send({ result: 'done_with_issues', note: { en: 'One alert answered late.' }, evidenceReference: 'TICKET-123' }).expect(200)).body;
    expect(c.occurrences[0]).toMatchObject({ status: 'performed', maySign: false });
    // The reviewer reads the result; the performer records it again meanwhile, as they may while it is not signed.
    const read = await seen(reviewer, c.id, first.id);
    expect(read).toEqual(expect.any(String));
    await as(performer).post(`/compliance/occurrences/${first.id}/perform`).send({ result: 'done', evidenceReference: 'TICKET-124' }).expect(200);
    // The signature binds to what the reviewer read: not this any more (security review 36, L1).
    expect((await as(reviewer).post(`/compliance/occurrences/${first.id}/sign`).send({ password, attachmentIds: [], performedAt: read }).expect(409)).body.code).toBe('occurrence_changed');
    await as(reviewer).post(`/compliance/occurrences/${first.id}/sign`).send({ password }).expect(400);
    const current = await seen(reviewer, c.id, first.id);
    expect(current).not.toBe(read);
    // Only the reviewer signs, and with their password.
    expect((await as(performer).post(`/compliance/occurrences/${first.id}/sign`).send({ password, attachmentIds: [], performedAt: current }).expect(403)).body.code).toBe('not_reviewer');
    await as(reviewer).post(`/compliance/occurrences/${first.id}/sign`).send({ password: 'not it', attachmentIds: [], performedAt: current }).expect(401);
    c = (await as(reviewer).post(`/compliance/occurrences/${first.id}/sign`).send({ password, attachmentIds: [], performedAt: current, reviewNote: { en: 'Seen.' } }).expect(200)).body;
    const signed = c.occurrences.find((o) => o.id === first.id)!;
    expect(signed).toMatchObject({ status: 'signed' });
    expect(signed.signature!.contentHash).toMatch(/^[0-9a-f]{64}$/);
    // The next is due three months after the first was due, not after the signature.
    expect(c.nextDueOn).toBe(monthsAfter(shiftDay(today, 10), 3));
    expect(c.occurrences.find((o) => o.status === 'open')!.dueOn).toBe(monthsAfter(shiftDay(today, 10), 3));
    // Final: neither recorded again nor changed in the database.
    expect((await as(performer).post(`/compliance/occurrences/${first.id}/perform`).send({ result: 'not_done' }).expect(409)).body.code).toBe('occurrence_signed');
    await expect(bench.owner.db.update(controlCheckOccurrences).set({ result: 'not_done' }).where(eq(controlCheckOccurrences.id, first.id))).rejects.toThrow();
    // Nor by the application itself; and it deletes neither occurrences nor checks (security review 36, I2).
    await expect(asApp(h.id, sql`update control_check_occurrences set result = 'not_done' where id = ${first.id}::uuid`)).rejects.toThrow();
    await expect(asApp(h.id, sql`delete from control_check_occurrences where id = ${first.id}::uuid`)).rejects.toThrow();
    await expect(asApp(h.id, sql`delete from control_checks where id = ${c.id}::uuid`)).rejects.toThrow();
    // Audited: that an evidence reference was given, never its text (security review 36, M1).
    const entries = await bench.owner.db.select({ action: auditLog.action, changes: auditLog.changes }).from(auditLog).where(and(eq(auditLog.tenantId, h.id), eq(auditLog.entityId, c.id)));
    expect(entries.map((a) => a.action)).toEqual(expect.arrayContaining(['control_check_created', 'control_check_performed', 'control_check_signed']));
    const performed = entries.filter((a) => a.action === 'control_check_performed');
    expect(performed.map((a) => a.changes)).toEqual([expect.objectContaining({ evidenceReferenceGiven: true }), expect.objectContaining({ evidenceReferenceGiven: true })]);
    expect(JSON.stringify(entries.map((a) => a.changes))).not.toMatch(/TICKET-12[34]/);
  });

  it('audits that an ended check had a reason, never the reason', async () => {
    const c = (await as(quality).post('/compliance/checks').send(body()).expect(201)).body as Check;
    const reason = `Replaced by the quarterly review of ${run}`;
    await as(quality).post(`/compliance/checks/${c.id}/end`).send({ revision: c.revision, reason: { en: reason } }).expect(200);
    const [ended] = await bench.owner.db.select({ changes: auditLog.changes }).from(auditLog).where(and(eq(auditLog.entityId, c.id), eq(auditLog.action, 'control_check_ended')));
    expect(ended.changes).toEqual({ reasonGiven: true });
    expect(JSON.stringify(ended.changes)).not.toContain(reason);
  });

  it('takes a check away from a performer and a reviewer once replaced', async () => {
    let c = (await as(quality).post('/compliance/checks').send(body()).expect(201)).body as Check;
    await as(performer).get(`/compliance/checks/${c.id}`).expect(200);
    await as(reviewer).get(`/compliance/checks/${c.id}`).expect(200);
    // Their successors: people of their own, so that no other test finds them holding a check.
    const nextPerformer = await bench.createStaff(h, 'nextperformer', { role: 'reporter', orgUnitId: null });
    const nextReviewer = await bench.createStaff(h, 'nextreviewer', { role: `creviewer_${run}`, orgUnitId: null });
    c = (await as(quality).patch(`/compliance/checks/${c.id}`).send({ revision: c.revision, performerId: nextPerformer.id, reviewerId: nextReviewer.id }).expect(200)).body;
    // The performer neither reads it nor records it any more (I2). The
    // reviewer, a compliance manager (quality review 10), still reads every
    // check, but signs this one no more.
    await as(performer).get(`/compliance/checks/${c.id}`).expect(404);
    await as(performer).post(`/compliance/occurrences/${c.occurrences[0].id}/perform`).send({ result: 'done' }).expect(404);
    await as(nextPerformer).post(`/compliance/occurrences/${c.occurrences[0].id}/perform`).send({ result: 'done' }).expect(200);
    const performedAt = await seen(nextReviewer, c.id, c.occurrences[0].id);
    expect((await as(reviewer).post(`/compliance/occurrences/${c.occurrences[0].id}/sign`).send({ password, attachmentIds: [], performedAt }).expect(403)).body.code).toBe('not_reviewer');
    expect(((await as(performer).get('/compliance/checks?mine=true').expect(200)).body.items as { id: string }[]).map((i) => i.id)).not.toContain(c.id);
    // The new ones do.
    await as(nextPerformer).get(`/compliance/checks/${c.id}`).expect(200);
    await as(nextReviewer).get(`/compliance/checks/${c.id}`).expect(200);
  });

  it('never lets whoever recorded the result sign it, even once named reviewer', async () => {
    // A compliance manager performs it, then is named its reviewer (someone who may review).
    const dual = await bench.createStaff(h, 'dual', { role: `creviewer_${run}`, orgUnitId: null });
    let c = (await as(quality).post('/compliance/checks').send(body({ performerId: dual.id })).expect(201)).body as Check;
    const occ = c.occurrences[0];
    await as(dual).post(`/compliance/occurrences/${occ.id}/perform`).send({ result: 'done' }).expect(200);
    // The people change: the one who performed it is now the reviewer.
    c = (await as(quality).patch(`/compliance/checks/${c.id}`).send({ revision: c.revision, performerId: third.id, reviewerId: dual.id }).expect(200)).body;
    expect((await as(dual).post(`/compliance/occurrences/${occ.id}/sign`).send({ password, attachmentIds: [], performedAt: await seen(dual, c.id, occ.id) }).expect(403)).body.code).toBe('same_person');
    // And the database refuses a reviewer who is the performer.
    expect((await as(quality).patch(`/compliance/checks/${c.id}`).send({ revision: c.revision, reviewerId: third.id }).expect(400)).body.code).toBe('reviewer_is_performer');
  });

  it('names as reviewer only who holds compliance.manage for the whole organization (12.4.2.1)', async () => {
    // Staff without it: refused on create and on a change of reviewer.
    expect((await as(quality).post('/compliance/checks').send(body({ reviewerId: third.id })).expect(400)).body).toEqual({ code: 'reviewer_not_compliance_manager' });
    // Over one unit only: not the organization's compliance manager either.
    const unit = await bench.createUnit(h, 'department', 'DR', null);
    const unitManager = await bench.createStaff(h, 'unitmanager', { role: `creviewer_${run}`, orgUnitId: unit });
    expect((await as(quality).post('/compliance/checks').send(body({ reviewerId: unitManager.id })).expect(400)).body.code).toBe('reviewer_not_compliance_manager');
    let c = (await as(quality).post('/compliance/checks').send(body()).expect(201)).body as Check;
    expect((await as(quality).patch(`/compliance/checks/${c.id}`).send({ revision: c.revision, reviewerId: third.id }).expect(400)).body.code).toBe('reviewer_not_compliance_manager');
    // The quality officer (Information security officer) holds it: may review.
    c = (await as(quality).patch(`/compliance/checks/${c.id}`).send({ revision: c.revision, reviewerId: quality.id }).expect(200)).body;
    // A change of performer alone does not ask again about the reviewer already named.
    await as(quality).patch(`/compliance/checks/${c.id}`).send({ revision: c.revision, performerId: third.id }).expect(200);
    // The reviewer picker (for=compliance_reviewer) offers exactly those the route takes.
    const offered = ((await as(quality).get('/people?for=compliance_reviewer').expect(200)).body as { items: { id: string }[] }).items.map((p) => p.id);
    expect(offered).toEqual(expect.arrayContaining([quality.id, reviewer.id]));
    for (const no of [performer.id, third.id, reporter.id, unitManager.id, otherQuality.id]) expect(offered).not.toContain(no);
    await http().get('/people?for=compliance_reviewer').expect(401);
    expect((await as(reporter).get('/people?for=compliance_reviewer').expect(403)).body).toEqual({ code: 'missing_permission', permission: 'compliance.manage' });
    expect((await as(unitManager).get('/people?for=compliance_reviewer').expect(403)).body.permission).toBe('compliance.manage');
  });

  it('reminds the performer before the due day and after it, the managers once overdue, and the reviewer once performed, each once', async () => {
    const due = (await as(quality).post('/compliance/checks').send(body({ firstDueOn: shiftDay(today, 5) })).expect(201)).body as Check;
    const late = (await as(quality).post('/compliance/checks').send(body({ firstDueOn: shiftDay(today, 1) })).expect(201)).body as Check;
    await bench.owner.db.update(controlCheckOccurrences).set({ dueOn: shiftDay(today, -2) }).where(eq(controlCheckOccurrences.id, late.occurrences[0].id));
    const toReview = (await as(quality).post('/compliance/checks').send(body({ firstDueOn: shiftDay(today, 40) })).expect(201)).body as Check;
    await as(performer).post(`/compliance/occurrences/${toReview.occurrences[0].id}/perform`).send({ result: 'done' }).expect(200);
    const first = await check.run(new Date(), [h.id]);
    expect(first).toMatchObject({ clients: 1, failed: 0 });
    await check.run(new Date(), [h.id]);
    const performerKinds = await kinds(performer.id);
    expect(performerKinds.filter((k) => k === 'control_check_due').length).toBeGreaterThanOrEqual(1);
    expect(performerKinds).toContain('control_check_overdue');
    expect(await kinds(quality.id)).toContain('control_check_overdue');
    expect(await kinds(reviewer.id)).toContain('control_check_review_due');
    // Once each, per occurrence.
    const [{ count }] = (
      await bench.owner.db.execute<{ count: number }>(
        sql`select count(*) as count from control_check_reminders where occurrence_id = ${due.occurrences[0].id}::uuid and kind = 'due'`,
      )
    ).rows;
    expect(Number(count)).toBe(1);
  });

  it('offers the starter checks to an information-security client, none to a hospital', async () => {
    const starters = (await as(quality).get('/compliance/starters').expect(200)).body.items as { code: string; requirements: string[] }[];
    expect(starters.map((s) => s.code)).toEqual(INFOSEC_STARTER_CHECKS.map((s) => s.code));
    expect(starters.find((s) => s.code === 'operational_review')!.requirements).toEqual(['12.4.2', '12.4.2.1']);
    expect((await as(otherQuality).get('/compliance/starters').expect(200)).body.items).toEqual([]);
    const fromStarter = (await as(quality).post('/compliance/checks').send(body({ starterCode: 'scope_confirmation', frequencyMonths: 6 })).expect(201)).body;
    expect(fromStarter).toMatchObject({ starterCode: 'scope_confirmation', frequencyMonths: 6 });
  });

  it('refuses a card number in any of its text, for an information-security client', async () => {
    expect((await as(quality).post('/compliance/checks').send(body({ title: { en: 'Card 4111 1111 1111 1111' } })).expect(400)).body).toEqual({
      code: 'card_number_detected',
    });
    const c = (await as(quality).post('/compliance/checks').send(body()).expect(201)).body as Check;
    expect(
      (await as(performer).post(`/compliance/occurrences/${c.occurrences[0].id}/perform`).send({ result: 'done', evidenceReference: 'Log line 4111111111111111' }).expect(400)).body,
    ).toEqual({ code: 'card_number_detected' });
  });

  it('signs a result not done or done with issues only with its remediation: a note and an action raised from it (12.4.2.1)', async () => {
    const c = (await as(quality).post('/compliance/checks').send(body({ title: { en: `Remediation ${run}` } })).expect(201)).body as Check;
    const occ = c.occurrences[0];
    const actionBody = (extra: Record<string, unknown> = {}) => ({ revision: 1, title: { en: 'Name an owner for the two firewall rules' }, ownerId: performer.id, dueOn: shiftDay(today, 20), strength: 'intermediate', ...extra });
    await as(performer).post(`/compliance/occurrences/${occ.id}/perform`).send({ result: 'done_with_issues', note: { en: 'Two rules without an owner.' } }).expect(200);
    const sign = async (status: number) => {
      const performedAt = await seen(reviewer, c.id, occ.id);
      return (await as(reviewer).post(`/compliance/occurrences/${occ.id}/sign`).send({ password, performedAt, attachmentIds: [] }).expect(status)).body as { code?: string; missing?: string[] };
    };
    // Neither yet.
    let refused = await sign(409);
    expect(refused).toEqual({ code: 'remediation_required', missing: ['note', 'action'] });
    // The note: no session, a reporter with nothing to do with it (404), another hospital (404), bad input (400).
    await http().post(`/compliance/occurrences/${occ.id}/remediation`).send({ note: { en: 'x' } }).expect(401);
    await as(reporter).post(`/compliance/occurrences/${occ.id}/remediation`).send({ note: { en: 'x' } }).expect(404);
    await as(otherQuality).post(`/compliance/occurrences/${occ.id}/remediation`).send({ note: { en: 'x' } }).expect(404);
    await as(performer).post(`/compliance/occurrences/${occ.id}/remediation`).send({ note: { en: '' } }).expect(400);
    await as(performer).post(`/compliance/occurrences/${occ.id}/remediation`).send({ note: { en: 'x' }, extra: 1 }).expect(400);
    await as(performer).post(`/compliance/occurrences/${occ.id}/remediation`).send({ note: { en: 'Owners to be named under OPS-412.' } }).expect(200);
    refused = await sign(409);
    expect(refused).toEqual({ code: 'remediation_required', missing: ['action'] });
    // The action: the same refusals, then the performer raises it.
    await http().post(`/compliance/occurrences/${occ.id}/actions`).send(actionBody()).expect(401);
    await as(reporter).post(`/compliance/occurrences/${occ.id}/actions`).send(actionBody()).expect(404);
    await as(otherQuality).post(`/compliance/occurrences/${occ.id}/actions`).send(actionBody()).expect(404);
    await as(performer).post(`/compliance/occurrences/${occ.id}/actions`).send(actionBody({ strength: 'strongest' })).expect(400);
    const action = (await as(performer).post(`/compliance/occurrences/${occ.id}/actions`).send(actionBody()).expect(201)).body as { id: string; reference: string };
    expect(action.reference).toMatch(/^ACT-\d{4}-\d{5,}$/);
    const listed = (await as(reviewer).get(`/compliance/occurrences/${occ.id}/actions`).expect(200)).body as { items: { id: string }[]; mayAdd: boolean };
    expect(listed.items.map((i) => i.id)).toEqual([action.id]);
    await as(otherQuality).get(`/compliance/occurrences/${occ.id}/actions`).expect(404);
    // The action's own page reads it for whoever reads the check, not for another hospital.
    await as(reviewer).get(`/actions/${action.id}`).expect(200);
    await as(otherQuality).get(`/actions/${action.id}`).expect(404);
    // Now it is signed; the remediation is part of what is signed, and nothing more is added.
    await sign(200);
    await as(performer).post(`/compliance/occurrences/${occ.id}/remediation`).send({ note: { en: 'Later.' } }).expect(409);
    expect((await as(performer).post(`/compliance/occurrences/${occ.id}/actions`).send(actionBody()).expect(409)).body.code).toBe('occurrence_signed');
    const [audit] = await bench.owner.db.select({ changes: auditLog.changes }).from(auditLog).where(and(eq(auditLog.tenantId, h.id), eq(auditLog.action, 'control_check_remediation_set'), eq(auditLog.entityId, c.id)));
    expect(audit.changes).toMatchObject({ occurrenceId: occ.id });
  });

  it('A5: lists a check\'s actions in the tracker for whoever reads the check, by the compliance module\'s rule, and links them back to the check', async () => {
    const c = (await as(quality).post('/compliance/checks').send(body({ title: { en: `Tracker ${run}` } })).expect(201)).body as Check;
    const occ = c.occurrences[0];
    await as(performer).post(`/compliance/occurrences/${occ.id}/perform`).send({ result: 'done_with_issues', note: { en: 'One rule without an owner.' } }).expect(200);
    // Owned by someone else, so the performer reads it as the check's performer, not as its owner.
    const action = (
      await as(performer)
        .post(`/compliance/occurrences/${occ.id}/actions`)
        .send({ revision: 1, title: { en: `Name an owner ${run}` }, ownerId: quality.id, dueOn: shiftDay(today, 20), strength: 'intermediate' })
        .expect(201)
    ).body as { id: string };
    type Listed = { id: string; source: { type: string; id: string; path: string | null } | null };
    const listed = async (who: { cookie: string }) =>
      ((await as(who).get(`/actions?source=control_check&q=${encodeURIComponent(`Name an owner ${run}`)}&pageSize=200`).expect(200)).body.items as Listed[]).find((i) => i.id === action.id);
    const path = `/compliance/checks/${c.id}`;
    // The performer (no compliance permission) and the reviewer (a compliance manager) read it, with the check's page.
    expect((await listed(performer))?.source).toEqual({ type: 'control_check', id: occ.id, reference: c.reference, path });
    expect((await listed(reviewer))?.source).toMatchObject({ path });
    // Someone with nothing to do with the check, and another hospital, do not.
    expect(await listed(reporter)).toBeUndefined();
    expect(await listed(otherQuality)).toBeUndefined();
    // The action's own page links to the check too.
    expect((await as(performer).get(`/actions/${action.id}`).expect(200)).body.source).toMatchObject({ type: 'control_check', id: occ.id, path });
  });

  it('shows a check to its people and to readers only, and stays within one hospital', async () => {
    const c = (await as(quality).post('/compliance/checks').send(body()).expect(201)).body as Check;
    await as(performer).get(`/compliance/checks/${c.id}`).expect(200);
    await as(reviewer).get(`/compliance/checks/${c.id}`).expect(200);
    await as(reporter).get(`/compliance/checks/${c.id}`).expect(404);
    expect((await as(reporter).get('/compliance/checks').expect(200)).body.total).toBe(0);
    expect((await as(performer).get('/compliance/checks?mine=true').expect(200)).body.total).toBeGreaterThan(0);
    // Another hospital: not found, and listed nowhere.
    await as(otherQuality).get(`/compliance/checks/${c.id}`).expect(404);
    await as(otherQuality).post(`/compliance/occurrences/${c.occurrences[0].id}/perform`).send({ result: 'done' }).expect(404);
    expect((await as(otherQuality).get('/compliance/checks').expect(200)).body.total).toBe(0);
  });

  it('offers any active member of staff as performer or reviewer (for=compliance), to those who keep the calendar for the whole organization only', async () => {
    await http().get('/people?for=compliance').expect(401);
    expect((await as(reporter).get('/people?for=compliance').expect(403)).body).toEqual({ code: 'missing_permission', permission: 'compliance.manage' });
    // The performer acts on a check without compliance.manage, but chooses no one.
    await as(performer).get('/people?for=compliance').expect(403);
    // compliance.manage over one unit counts for nothing, as on the calendar's routes.
    const unit = await bench.createUnit(h, 'department', 'DC', null);
    await bench.createRole(h, `cmanage_${run}`, ['compliance.manage']);
    const unitKeeper = await bench.createStaff(h, 'unitkeeper', { role: `cmanage_${run}`, orgUnitId: unit });
    expect((await as(unitKeeper).get('/people?for=compliance').expect(403)).body).toEqual({ code: 'missing_permission', permission: 'compliance.manage' });
    expect((await as(unitKeeper).get('/people/filters?for=compliance').expect(403)).body.permission).toBe('compliance.manage');
    await as(unitKeeper).post('/compliance/checks').send(body()).expect(403);
    // For the whole organization: everyone of this client's staff, never an external reviewer, never another client's.
    const all = (await as(quality).get('/people?for=compliance').expect(200)).body as { items: { id: string }[] };
    const ids = all.items.map((p) => p.id);
    expect(ids).toEqual(expect.arrayContaining([performer.id, reviewer.id, third.id]));
    expect(ids).not.toContain(otherQuality.id);
    const outsider = await bench.createStaff(h, 'outsider', { role: 'external_reviewer', orgUnitId: null });
    await bench.owner.db.execute(sql`update users set kind = 'external_reviewer', access_from = ${shiftDay(today, -1)}::date, access_until = ${shiftDay(today, 4)}::date where id = ${outsider.id}`);
    expect(((await as(quality).get('/people?for=compliance').expect(200)).body as { items: { id: string }[] }).items.map((p) => p.id)).not.toContain(outsider.id);
    await as(quality).get('/people/filters?for=compliance').expect(200);
  });

  it('quality review 10, item 7: emails each reminder, and escalates a check performed and left unsigned past REVIEW_OVERDUE_DAYS to the reviewer and the managers, once', async () => {
    expect(REVIEW_OVERDUE_DAYS).toBe(7);
    const due = (await as(quality).post('/compliance/checks').send(body({ firstDueOn: shiftDay(today, 3) })).expect(201)).body as Check;
    const stale = (await as(quality).post('/compliance/checks').send(body({ firstDueOn: shiftDay(today, 40) })).expect(201)).body as Check;
    const fresh = (await as(quality).post('/compliance/checks').send(body({ firstDueOn: shiftDay(today, 40) })).expect(201)).body as Check;
    for (const c of [stale, fresh]) await as(performer).post(`/compliance/occurrences/${c.occurrences[0].id}/perform`).send({ result: 'done' }).expect(200);
    // Performed eight days ago, and six days ago: only the first is late.
    const eightDaysAgo = new Date(Date.now() - 8 * 86_400_000);
    await bench.owner.db.update(controlCheckOccurrences).set({ performedAt: eightDaysAgo }).where(eq(controlCheckOccurrences.id, stale.occurrences[0].id));
    await bench.owner.db.update(controlCheckOccurrences).set({ performedAt: new Date(Date.now() - 6 * 86_400_000) }).where(eq(controlCheckOccurrences.id, fresh.occurrences[0].id));

    expect(await check.run(new Date(), [h.id])).toMatchObject({ failed: 0 });
    await check.run(new Date(), [h.id]);
    const mails = await queued(h.id);
    const about = (c: Check, kind: string) => mails.filter((m) => m.kind === kind && (m.data as { occurrenceId?: string }).occurrenceId === c.occurrences[0].id);
    // Due soon and waiting for the signature, by email at once.
    expect(about(due, 'control_check_due').map((m) => [m.userId, m.category])).toEqual([[performer.id, 'immediate']]);
    expect(about(stale, 'control_check_review_due').map((m) => m.userId)).toEqual([reviewer.id]);
    // Late for its signature: the reviewer and those who manage compliance for the whole organization, never the performer; once.
    const late = about(stale, 'control_check_review_overdue');
    // Those who manage compliance for the whole organization are exactly whom the reviewer picker lists.
    const managers = ((await as(quality).get('/people?for=compliance_reviewer').expect(200)).body as { items: { id: string }[] }).items.map((p) => p.id);
    expect(managers).toEqual(expect.arrayContaining([reviewer.id, quality.id, h.adminId]));
    expect(managers).not.toContain(performer.id);
    expect(new Set(late.map((m) => m.userId))).toEqual(new Set([reviewer.id, ...managers]));
    expect(late).toHaveLength(new Set([reviewer.id, ...managers]).size);
    expect(late.every((m) => m.category === 'immediate')).toBe(true);
    expect(late[0].data).toMatchObject({ reference: stale.reference, performedOn: shiftDay(today, -8), days: 7 });
    expect(about(fresh, 'control_check_review_overdue')).toEqual([]);
    const [{ count }] = (
      await bench.owner.db.execute<{ count: number }>(
        sql`select count(*) as count from control_check_reminders where occurrence_id = ${stale.occurrences[0].id}::uuid and kind = 'review_overdue'`,
      )
    ).rows;
    expect(Number(count)).toBe(1);
    // Not for another client.
    expect((await queued(other.id)).filter((m) => m.kind.startsWith('control_check_'))).toEqual([]);

    // Sent, in the person's language, with a link to the check.
    const toReviewer = await sentTo(h.id, reviewer.id);
    const escalation = toReviewer.find((m) => m.subject === `Control check ${stale.reference}: still not signed`)!;
    expect(escalation.text_body).toContain('more than 7 days');
    expect(escalation.text_body).toContain(`/en/compliance/checks/${stale.id}`);
    expect(toReviewer.map((m) => m.subject)).toContain(`Control check ${stale.reference}: waiting for your signature`);
    // The due day as the person's language writes it.
    expect((await sentTo(h.id, performer.id)).some((m) => m.subject.startsWith(`Control check ${due.reference} is due on `))).toBe(true);
  });

  it('security review 38, item 5: refuses a reviewer who no longer holds compliance.manage for the whole organization, and reminds those who do instead', async () => {
    const leaver = await bench.createStaff(h, 'leaver', { role: `creviewer_${run}`, orgUnitId: null });
    const c = (await as(quality).post('/compliance/checks').send(body({ reviewerId: leaver.id, firstDueOn: shiftDay(today, 40) })).expect(201)).body as Check;
    const occ = c.occurrences[0];
    await as(performer).post(`/compliance/occurrences/${occ.id}/perform`).send({ result: 'done' }).expect(200);
    const performedAt = await seen(leaver, c.id, occ.id);
    // No longer a compliance manager.
    await http().put(`/users/${leaver.id}/roles`).set('Cookie', h.cookie).send({ roles: [{ roleId: h.roles.reporter, orgUnitId: null }] }).expect(200);
    expect((await as(leaver).post(`/compliance/occurrences/${occ.id}/sign`).send({ password, attachmentIds: [], performedAt }).expect(403)).body.code).toBe('reviewer_not_compliance_manager');
    expect((await bench.owner.db.select({ status: controlCheckOccurrences.status }).from(controlCheckOccurrences).where(eq(controlCheckOccurrences.id, occ.id)))[0].status).toBe('performed');

    // The reminders follow: waiting for a signature, and late for it, go to those who may sign or name another, never to them.
    await bench.owner.db.update(controlCheckOccurrences).set({ performedAt: new Date(Date.now() - 8 * 86_400_000) }).where(eq(controlCheckOccurrences.id, occ.id));
    await check.run(new Date(), [h.id]);
    const told = (await bench.owner.db.select({ userId: notifications.userId, kind: notifications.kind, data: notifications.data }).from(notifications).where(eq(notifications.tenantId, h.id))).filter(
      (n) => (n.data as { occurrenceId?: string }).occurrenceId === occ.id,
    );
    expect(told.some((n) => n.userId === leaver.id)).toBe(false);
    expect(told.filter((n) => n.userId === quality.id).map((n) => n.kind as string)).toEqual(expect.arrayContaining(['control_check_review_due', 'control_check_review_overdue']));
  });

  it('answers as if it did not exist for a client without the module', async () => {
    const without = await bench.createHospital('nocalendar');
    await bench.withoutModules(without, ['compliance']);
    const res = await http().get('/compliance/checks').set('Cookie', without.cookie);
    expect([403, 404]).toContain(res.status);
  });
});
