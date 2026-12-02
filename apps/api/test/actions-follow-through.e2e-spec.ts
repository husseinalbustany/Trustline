import '../src/env.js';
import { randomBytes } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { ActionCheck } from '../src/actions/action-check.service.js';
import { actionTextVersions, notifications, tenants } from '../src/database/schema.js';
import { dayOf, shiftDay } from '../src/i18n/time-zones.js';
import { monthOf } from '../src/reports/snapshots.service.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * Quality review 6 on actions (docs/specs/actions.md, "The effectiveness
 * check", "Due days", "Corrections"):
 * - A1: a check due after completion, reminded and escalated; the checkers
 *   told when the source has no owner; a sentinel RCA's actions checked;
 *   "not effective" with a note, reopened or followed up; its filter, state
 *   and counts;
 * - A2: the reasons and the from and to in the timeline;
 * - A3: "my tasks" counts for every source;
 * - A4: corrected text kept, restricted; earlier cycles labelled;
 * - A5: an owner moves their due date once, never once overdue; the measure
 *   against first due dates;
 * - A6: the CSV's check columns and the evidence reference.
 */
describe('actions: quality review 6', () => {
  const run = randomBytes(4).toString('hex');
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let other: Hospital;
  let today: string;
  let d1: string;
  let quality: Staff;
  let d1Manager: Staff;
  let nurse: Staff;
  let reporter: Staff;
  let otherQuality: Staff;

  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
    put: (url: string) => http().put(url).set('Cookie', who.cookie),
    patch: (url: string) => http().patch(url).set('Cookie', who.cookie),
  });
  const day = (n: number) => shiftDay(today, n);
  const standalone = async (title: string, extra: Record<string, unknown> = {}) =>
    (
      await as(quality)
        .post('/actions')
        .send({ title: { en: `${title} ${run}` }, ownerId: nurse.id, orgUnitId: d1, dueOn: day(10), strength: 'intermediate', ...extra })
        .expect(201)
    ).body as { id: string; reference: string; revision: number };
  const noticesOf = (userId: string, kind: string) =>
    bench.owner.db
      .select({ actionId: notifications.actionId, data: notifications.data })
      .from(notifications)
      .where(and(eq(notifications.tenantId, h.id), eq(notifications.userId, userId), sql`${notifications.kind}::text = ${kind}`));
  const backdate = (id: string, column: 'due_on' | 'check_due_on', to: string) =>
    bench.owner.db.transaction(async (tx) => {
      await tx.execute(sql`set local session_replication_role = replica`);
      if (column === 'due_on') await tx.execute(sql`update actions set due_on = ${to}::date, original_due_on = ${to}::date where id = ${id}`);
      else await tx.execute(sql`update actions set check_due_on = ${to}::date where id = ${id}`);
    });

  beforeAll(async () => {
    bench = await testBench('aft', run);
    h = await bench.createHospital('main');
    other = await bench.createHospital('other');
    const [tenant] = await bench.owner.db.select({ timeZone: tenants.timeZone }).from(tenants).where(eq(tenants.id, h.id));
    today = dayOf(new Date(), tenant.timeZone);
    d1 = await bench.createUnit(h, 'department', 'D1', null);
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    d1Manager = await bench.createStaff(h, 'd1manager', { role: 'department_manager', orgUnitId: d1 });
    nurse = await bench.createStaff(h, 'nurse', { role: 'reporter', orgUnitId: d1 });
    reporter = await bench.createStaff(h, 'reporter', { role: 'reporter', orgUnitId: null });
    otherQuality = await bench.createStaff(other, 'quality', { role: 'quality_officer', orgUnitId: null });
  }, 120_000);

  afterAll(() => bench.close());

  it('A1: the check is due the client’s days after completion, with the evidence’s reference; with no source owner, the managers are told', async () => {
    await as(quality).put('/actions/settings').send({ checkDueDays: 0, revision: 0 }).expect(400);
    await as(quality).put('/actions/settings').send({ checkDueDays: 366, revision: 0 }).expect(400);
    expect((await as(quality).put('/actions/settings').send({ checkDueDays: 30, revision: 0 }).expect(200)).body).toMatchObject({ checkDueDays: 30, revision: 1 });
    const a = await standalone('Label the cupboards');
    await http().post(`/actions/${a.id}/complete`).send({ revision: a.revision, note: 'Done' }).expect(401);
    await as(nurse).post(`/actions/${a.id}/complete`).send({ revision: a.revision, note: 'Done', evidenceReference: 'x'.repeat(301) }).expect(400);
    await as(otherQuality).post(`/actions/${a.id}/complete`).send({ revision: a.revision, note: 'Done' }).expect(404);
    const done = (await as(nurse).post(`/actions/${a.id}/complete`).send({ revision: a.revision, note: 'Labelled.', evidenceReference: 'Ward file 12/4' }).expect(200)).body;
    expect(done).toMatchObject({ status: 'completed', evidenceReference: 'Ward file 12/4', checkDueOn: day(30), checkOverdue: false });
    // An improvement idea has no owner of its own: its managers check it.
    for (const who of [d1Manager, quality]) {
      expect((await noticesOf(who.id, 'action_completed')).map((n) => n.actionId)).toContain(a.id);
    }
    expect((await noticesOf(nurse.id, 'action_completed')).map((n) => n.actionId)).not.toContain(a.id);
    await as(quality).put('/actions/settings').send({ checkDueDays: 90, revision: 1 }).expect(200);
  });

  it('A1: a check due soon, overdue and long overdue is reminded to its checkers and escalated to the managers, once', async () => {
    const soon = await standalone('Check soon');
    const late = await standalone('Check late');
    for (const a of [soon, late]) await as(nurse).post(`/actions/${a.id}/complete`).send({ revision: a.revision, note: 'Done' }).expect(200);
    await backdate(soon.id, 'check_due_on', day(3));
    await backdate(late.id, 'check_due_on', day(-20));
    const check = bench.app.get(ActionCheck);
    await check.run(new Date(), [h.id]);
    await check.run(new Date(), [h.id]);
    const ids = async (who: Staff, kind: string) => (await noticesOf(who.id, kind)).map((n) => n.actionId);
    expect(await ids(d1Manager, 'action_check_due_soon')).toEqual([soon.id]);
    expect(await ids(d1Manager, 'action_check_overdue')).toEqual([late.id]);
    expect(await ids(d1Manager, 'action_check_escalated')).toEqual([late.id]);
    // Never to the action's owner, who may not check it.
    expect(await ids(nurse, 'action_check_overdue')).toEqual([]);
    // The tracker's state and count.
    const overdue = (await as(quality).get('/actions?state=check_overdue').expect(200)).body.items.map((i: { id: string }) => i.id);
    expect(overdue).toContain(late.id);
    expect(overdue).not.toContain(soon.id);
    expect((await as(quality).get('/actions/counts').expect(200)).body.states.check_overdue).toBeGreaterThanOrEqual(1);
    await as(quality).get('/actions?state=late').expect(400);
  });

  it('A1: a sentinel event’s RCA’s actions need their check', async () => {
    const incident = (
      await as(reporter)
        .post('/incidents')
        .send({ type: 'incident', categoryId: Object.values(h.categories)[0], orgUnitId: d1, occurredAt: new Date(Date.now() - 3_600_000).toISOString(), description: `A fall ${run}.`, harmLevel: 'severe', anonymous: false })
        .expect(201)
    ).body;
    await as(quality).post(`/incidents/${incident.id}/triage`).send({ harmLevel: 'severe', isSentinel: true, ownerUnitId: d1 }).expect(200);
    const inv = (await as(quality).post('/investigations').send({ incidentIds: [incident.id], title: { en: 'Fall' }, leadId: d1Manager.id }).expect(201)).body;
    expect(inv.sentinel).toBe(true);
    const cause = (await as(d1Manager).post(`/investigations/${inv.id}/causes`).send({ text: { en: 'No rails' }, classification: 'root' }).expect(201)).body.id;
    const rec = (
      await as(d1Manager)
        .post(`/investigations/${inv.id}/recommendations`)
        .send({ text: { en: 'Fit rails' }, strength: 'stronger', hierarchy: 'engineering', causeIds: [cause], proposedOwnerId: nurse.id, proposedDueOn: day(20) })
        .expect(201)
    ).body;
    const made = (await as(quality).post(`/investigations/${inv.id}/recommendations/${rec.id}/action`).send({ title: { en: 'Fit rails' }, revision: rec.revision }).expect(201)).body.action;
    expect((await as(quality).get(`/actions/${made.id}`).expect(200)).body.checkRequired).toBe(true);
  });

  it('A1: "not effective" says why, and reopens the action or follows it up in the same call', async () => {
    const a = await standalone('Retrain');
    const b = await standalone('Remind');
    const c = await standalone('Poster');
    for (const x of [a, b, c]) await as(nurse).post(`/actions/${x.id}/complete`).send({ revision: x.revision, note: 'Done' }).expect(200);
    const rev = async (id: string) => (await as(quality).get(`/actions/${id}`).expect(200)).body.revision as number;
    expect((await as(quality).post(`/actions/${a.id}/verify`).send({ revision: await rev(a.id), outcome: 'not_effective' }).expect(400)).body.code).toBe('note_required');
    expect((await as(quality).post(`/actions/${a.id}/verify`).send({ revision: await rev(a.id), outcome: 'effective', next: 'reopen' }).expect(400)).body.code).toBe('next_not_allowed');
    expect((await as(quality).post(`/actions/${a.id}/verify`).send({ revision: await rev(a.id), outcome: 'not_effective', note: 'No', next: 'follow_up' }).expect(400)).body.code).toBe(
      'follow_up_required',
    );
    await as(quality).post(`/actions/${a.id}/verify`).send({ revision: await rev(a.id), outcome: 'not_effective', note: 'No', extra: 1 }).expect(400);
    // Reopened: back to its owner, the earlier cycle kept and labelled.
    const reopened = (
      await as(quality).post(`/actions/${a.id}/verify`).send({ revision: await rev(a.id), outcome: 'not_effective', note: 'Falls went on.', next: 'reopen' }).expect(200)
    ).body;
    expect(reopened).toMatchObject({ status: 'open', effectiveness: null, completionNote: null, checkDueOn: null });
    expect(reopened.earlier).toEqual([
      expect.objectContaining({ status: 'verified', effectiveness: 'not_effective', completionNote: 'Done', verificationNote: 'Falls went on.', completedBy: nurse.id, verifiedBy: quality.id }),
    ]);
    expect(reopened.events.map((e: { kind: string }) => e.kind).slice(-2)).toEqual(['verified', 'reopened']);
    expect(reopened.events.at(-1).note).toMatchObject({ text: 'Falls went on.', writtenBy: quality.id });
    // Followed up: a new action of the same source, in the same unit.
    const checked = (
      await as(quality)
        .post(`/actions/${b.id}/verify`)
        .send({
          revision: await rev(b.id),
          outcome: 'not_effective',
          note: 'Reminders were ignored.',
          next: 'follow_up',
          followUp: { title: { en: 'Fit a door alarm' }, ownerId: nurse.id, dueOn: day(30), strength: 'stronger' },
        })
        .expect(200)
    ).body;
    expect(checked).toMatchObject({ status: 'verified', effectiveness: 'not_effective' });
    const verifiedEvent = checked.events.find((e: { kind: string }) => e.kind === 'verified');
    expect(verifiedEvent.details).toMatchObject({ next: 'follow_up', followUpReference: expect.stringMatching(/^ACT-/) });
    const followUp = (await as(quality).get(`/actions/${verifiedEvent.details.followUpId}`).expect(200)).body;
    expect(followUp).toMatchObject({ sourceType: 'standalone', orgUnitId: d1, strength: 'stronger', status: 'open' });
    expect(followUp.events[0].details).toMatchObject({ followUpOf: b.id, followUpOfReference: b.reference });
    // The filter and its count.
    const notEffective = (await as(quality).get('/actions?effectiveness=not_effective').expect(200)).body.items.map((i: { id: string }) => i.id);
    expect(notEffective).toContain(b.id);
    expect(notEffective).not.toContain(c.id);
    expect((await as(quality).get('/actions/counts').expect(200)).body.effectiveness.not_effective).toBeGreaterThanOrEqual(1);
    await as(quality).get('/actions?effectiveness=maybe').expect(400);
  });

  it('A2 and A5: the reasons and the from and to show; an owner moves their due date once, never once overdue', async () => {
    const a = await standalone('Move me');
    let x = (await as(nurse).patch(`/actions/${a.id}`).send({ revision: a.revision, dueOn: day(20), reason: 'Waiting for parts' }).expect(200)).body;
    expect((await as(nurse).patch(`/actions/${a.id}`).send({ revision: x.revision, dueOn: day(25), reason: 'Again' }).expect(403)).body.code).toBe('due_moved_once');
    // A manager moves it, and reassigns it.
    x = (await as(d1Manager).patch(`/actions/${a.id}`).send({ revision: x.revision, dueOn: day(25), reason: 'Supplier confirmed' }).expect(200)).body;
    x = (await as(d1Manager).patch(`/actions/${a.id}`).send({ revision: x.revision, ownerId: d1Manager.id }).expect(200)).body;
    const page = (await as(d1Manager).get(`/actions/${a.id}`).expect(200)).body;
    const moves = page.events.filter((e: { kind: string }) => e.kind === 'due_changed');
    expect(moves.map((e: { note: { text: string } }) => e.note.text)).toEqual(['Waiting for parts', 'Supplier confirmed']);
    expect(moves.map((e: { details: { byOwner: boolean } }) => e.details.byOwner)).toEqual([true, false]);
    const reassigned = page.events.find((e: { kind: string; details: Record<string, unknown> }) => e.kind === 'updated' && e.details.ownerId);
    expect(reassigned.details.ownerId).toEqual({ from: nurse.id, to: d1Manager.id });
    expect(Object.keys(page.people)).toEqual(expect.arrayContaining([nurse.id, d1Manager.id]));
    // Overdue: its owner does not move it; a manager does.
    const late = await standalone('Late one');
    await backdate(late.id, 'due_on', day(-3));
    const r = (await as(nurse).get(`/actions/${late.id}`).expect(200)).body.revision;
    expect((await as(nurse).patch(`/actions/${late.id}`).send({ revision: r, dueOn: day(5), reason: 'Sorry' }).expect(403)).body.code).toBe('due_move_overdue');
    await as(nurse).patch(`/actions/${late.id}`).send({ revision: r, status: 'in_progress' }).expect(200);
    await as(d1Manager)
      .patch(`/actions/${late.id}`)
      .send({ revision: r + 1, dueOn: day(5), reason: 'Agreed' })
      .expect(200);
    // The measure against first due dates: the late one still counts there.
    const month = monthOf(today);
    const measures = (await as(quality).get(`/reports/measures?from=${month.slice(0, 7)}&to=${month.slice(0, 7)}`).expect(200)).body;
    const overdue = measures.measures.find((m: { code: string }) => m.code === 'actions.overdue');
    expect(overdue.current.details.againstFirstDue.numerator).toBeGreaterThanOrEqual(1);
    expect(overdue.current.details.againstFirstDue.numerator).toBeGreaterThanOrEqual(overdue.current.numerator);
  });

  it('A3: my tasks count every source, with or without the module', async () => {
    await http().get('/actions/mine/counts').expect(401);
    const mine = (await as(nurse).get('/actions/mine/counts').expect(200)).body;
    const list = (await as(nurse).get('/actions?view=mine&status=open').expect(200)).body;
    expect(mine.open).toBeGreaterThanOrEqual(list.total);
    expect(mine).toMatchObject({ open: expect.any(Number), overdue: expect.any(Number), dueSoon: expect.any(Number) });
    expect((await as(otherQuality).get('/actions/mine/counts').expect(200)).body).toEqual({ open: 0, overdue: 0, dueSoon: 0 });
  });

  it('A4: a correction keeps the text it replaced, restricted; no reader is shown it', async () => {
    const settings = (await as(quality).get('/risks/settings').expect(200)).body;
    const risk = (
      await as(quality)
        .post('/risks')
        .send({
          orgUnitId: d1,
          categoryId: settings.categories[0].id,
          title: { en: `Rails ${run}` },
          cause: { en: 'A cause.' },
          event: { en: 'An event.' },
          consequence: { en: 'A consequence.' },
          ownerId: d1Manager.id,
          inherent: { likelihood: 3, impact: 3 },
          current: { likelihood: 2, impact: 2 },
        })
        .expect(201)
    ).body;
    const made = (
      await as(quality)
        .post(`/risks/${risk.id}/actions`)
        .send({ revision: risk.revision, title: { en: 'Fit guards' }, ownerId: nurse.id, dueOn: day(10), strength: 'stronger' })
        .expect(201)
    ).body;
    const done = (await as(nurse).post(`/risks/actions/${made.id}/complete`).send({ revision: made.revision, note: `Fitted, told Mr Example ${run}`, evidenceReference: 'WO-1' }).expect(200)).body;
    await as(nurse).post(`/risks/actions/${made.id}/corrections`).send({ revision: done.revision, field: 'completionNote', text: 'Fitted.' }).expect(403);
    await as(otherQuality).post(`/risks/actions/${made.id}/corrections`).send({ revision: done.revision, field: 'completionNote', text: 'Fitted.' }).expect(404);
    await as(quality).post(`/risks/actions/${made.id}/corrections`).send({ revision: done.revision, field: 'evidenceReference', text: '' }).expect(400);
    const corrected = (await as(quality).post(`/risks/actions/${made.id}/corrections`).send({ revision: done.revision, field: 'completionNote', text: 'Fitted.' }).expect(200)).body;
    expect(corrected.completionNote).toBe('Fitted.');
    const kept = await bench.owner.db
      .select({ reason: actionTextVersions.reason, field: actionTextVersions.field, text: actionTextVersions.text, by: actionTextVersions.supersededBy })
      .from(actionTextVersions)
      .where(eq(actionTextVersions.actionId, made.id));
    expect(kept).toEqual([{ reason: 'corrected', field: 'completionNote', text: `Fitted, told Mr Example ${run}`, by: quality.id }]);
    // Never served: not on the action's page, its CSV or its earlier cycles.
    const page = (await as(quality).get(`/actions/${made.id}`).expect(200)).body;
    expect(JSON.stringify(page)).not.toContain('Mr Example');
    expect(page.earlier).toEqual([]);
    const csv = (await as(quality).get(`/actions/export?reference=${page.reference}`).expect(200)).text;
    expect(csv).not.toContain('Mr Example');
  });

  it('A6: the CSV has the completion, its evidence and its check', async () => {
    const a = await standalone('Exported');
    await as(nurse).post(`/actions/${a.id}/complete`).send({ revision: a.revision, note: 'All labelled.', evidenceReference: 'Audit sheet 7' }).expect(200);
    const rev = (await as(quality).get(`/actions/${a.id}`).expect(200)).body.revision;
    await as(quality).post(`/actions/${a.id}/verify`).send({ revision: rev, outcome: 'effective' }).expect(200);
    const en = (await as(quality).get(`/actions/export?reference=${a.reference}&locale=en`).expect(200)).text;
    const [header, row] = en.replace(/^﻿/, '').trim().split(/\r?\n/);
    expect(header).toContain('State');
    for (const column of ['What was done', 'Where the evidence is kept', 'Effectiveness check required', 'Effectiveness check due date', 'Checked by', 'Checked on']) expect(header).toContain(column);
    expect(row).toContain('All labelled.');
    expect(row).toContain('Audit sheet 7');
    expect(row).toContain(today);
  });
});
