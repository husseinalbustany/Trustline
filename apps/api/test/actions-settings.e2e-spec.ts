import '../src/env.js';
import { randomBytes } from 'node:crypto';
import { and, desc, eq, sql } from 'drizzle-orm';
import { ActionCheck } from '../src/actions/action-check.service.js';
import { actions, auditLog, measureSnapshots, notifications, tenants } from '../src/database/schema.js';
import { dayOf, shiftDay } from '../src/i18n/time-zones.js';
import { MeasureSnapshotCheck } from '../src/reports/measure-snapshot.check.js';
import { monthOf } from '../src/reports/snapshots.service.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

const NO_LIMITS = { users: null, sites: null, storageMb: null, aiCreditsPerMonth: null };
const NO_EXTRAS = { sso: false, publicReporting: false, clinicalAiSuggestions: false };

/**
 * Actions across modules (docs/specs/actions.md, "Settings" and "The
 * measure"): an action is worked by its owner and its source's managers
 * without the actions module; the client's action settings (reminder days,
 * a required effectiveness check for serious records, a weekly escalation
 * count); the pack's Actions section; and `actions.overdue` taken for every
 * client.
 */
describe('actions: without the module, settings, the pack and the measure', () => {
  const run = randomBytes(4).toString('hex');
  const password = `hospital-pass-${run}`;
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let bare: Hospital;
  let today: string;
  let quality: Staff;
  let d1Manager: Staff;
  let reporter: Staff;
  let d1: string;
  // On the client without the actions module.
  let chair: Staff;
  let member: Staff;
  let outsider: Staff;
  let committeeAction: { id: string; revision: number };

  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
    put: (url: string) => http().put(url).set('Cookie', who.cookie),
  });
  const day = (n: number) => shiftDay(today, n);
  const noticesOf = (tenantId: string, userId: string, kind: string) =>
    bench.owner.db
      .select({ data: notifications.data })
      .from(notifications)
      .where(and(eq(notifications.tenantId, tenantId), eq(notifications.userId, userId), sql`${notifications.kind}::text = ${kind}`));

  beforeAll(async () => {
    bench = await testBench('aset', run);
    h = await bench.createHospital('main');
    bare = await bench.createHospital('bare');
    const [tenant] = await bench.owner.db.select({ timeZone: tenants.timeZone }).from(tenants).where(eq(tenants.id, h.id));
    today = dayOf(new Date(), tenant.timeZone);
    const facility = await bench.createUnit(h, 'facility', 'F', null);
    d1 = await bench.createUnit(h, 'department', 'D1', facility);
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    d1Manager = await bench.createStaff(h, 'd1manager', { role: 'department_manager', orgUnitId: d1 });
    reporter = await bench.createStaff(h, 'reporter', { role: 'reporter', orgUnitId: null });

    // A client with incidents and policies only: no actions, no risks; its committees are core.
    const plan = (
      await http()
        .post('/platform/plans')
        .set('Cookie', bench.platform)
        .send({ code: `aset-${run}`, name: { en: 'Plan', ar: 'خطة', fr: 'Offre' }, modules: ['incidents', 'policies'], limits: NO_LIMITS, extras: NO_EXTRAS })
        .expect(201)
    ).body;
    await http().patch(`/platform/tenants/${bare.id}/subscription`).set('Cookie', bench.platform).send({ planId: plan.id }).expect(200);
    await bench.createRole(bare, 'cmtchair', ['reports.view']);
    await bench.createRole(bare, 'cmtmember', ['incidents.report']);
    const bareQuality = await bench.createStaff(bare, 'quality', { role: 'quality_officer', orgUnitId: null });
    chair = await bench.createStaff(bare, 'chair', [{ role: 'reporter', orgUnitId: null }, { role: 'cmtchair', orgUnitId: null }]);
    member = await bench.createStaff(bare, 'member', [{ role: 'reporter', orgUnitId: null }, { role: 'cmtmember', orgUnitId: null }]);
    outsider = await bench.createStaff(bare, 'outsider', { role: 'reporter', orgUnitId: null });
    const committeeId = (
      await http()
        .post('/committees')
        .set('Cookie', bare.cookie)
        .send({ code: `quality_${run}`, name: { en: 'Quality committee' }, memberRoleId: bare.roles.cmtmember, chairRoleId: bare.roles.cmtchair })
        .expect(201)
    ).body.id as string;
    let m = (await as(chair).post(`/committees/${committeeId}/meetings`).send({ meetingOn: day(-1), place: { en: 'Board room' } }).expect(201)).body;
    m = (
      await as(bareQuality)
        .put(`/committees/meetings/${m.id}/attendees`)
        .send({ attendees: [{ userId: chair.id, status: 'present' }, { userId: member.id, status: 'present' }], revision: m.revision })
        .expect(200)
    ).body;
    m = (await as(bareQuality).post(`/committees/meetings/${m.id}/items`).send({ title: { en: 'Falls' }, decision: { en: 'Review the rota.' }, revision: m.revision }).expect(201)).body;
    m = (
      await as(bareQuality)
        .put(`/committees/meetings/${m.id}/items/${m.items[0].id}/actions`)
        .send({ actions: [{ title: { en: `Review the rota ${run}` }, ownerId: member.id, dueOn: day(10) }], revision: m.revision })
        .expect(200)
    ).body;
    m = (await as(bareQuality).post(`/committees/meetings/${m.id}/send`).send({ chairId: chair.id, revision: m.revision }).expect(200)).body;
    await as(chair).post(`/committees/meetings/${m.id}/sign`).send({ password, contentHash: m.contentHash }).expect(200);
    const mine = (await as(member).get('/actions?view=mine').expect(200)).body.items;
    expect(mine).toHaveLength(1);
    committeeAction = mine[0];
  }, 180_000);

  afterAll(() => bench.close());

  it('without the actions module, its owner and its source’s managers work an action; the full tracker is the module’s', async () => {
    // The full tracker answers as if it did not exist.
    for (const url of ['/actions', '/actions?view=all', '/actions?view=unit', '/actions/counts', '/actions/export']) await as(member).get(url).expect(404);
    await as(member).post('/actions').send({ title: { en: 'x' }, ownerId: member.id, orgUnitId: null, dueOn: day(5), strength: 'weaker' }).expect(404);
    let a = (await as(member).get(`/actions/${committeeAction.id}`).expect(200)).body;
    expect(a.moves).toEqual(['edit', 'complete']);
    await as(outsider).get(`/actions/${committeeAction.id}`).expect(404);
    a = (await as(member).post(`/actions/${committeeAction.id}/complete`).send({ revision: a.revision, note: 'Rota changed' }).expect(200)).body;
    a = (await as(chair).post(`/actions/${committeeAction.id}/verify`).send({ revision: a.revision, outcome: 'effective' }).expect(200)).body;
    expect(a.status).toBe('verified');
  });

  it('keeps the action settings, changed with actions.manage for the whole organization, audited', async () => {
    await http().get('/actions/settings').expect(401);
    expect((await as(reporter).get('/actions/settings').expect(200)).body).toEqual({
      reminderDays: 7,
      escalateAfterDays: 14,
      checkRequiredWhenSerious: true,
      checkDueDays: 90,
      revision: 0,
      mayChange: false,
    });
    await as(reporter).put('/actions/settings').send({ reminderDays: 3, revision: 0 }).expect(403);
    // A manager of one unit only does not change the organization's settings.
    await as(d1Manager).put('/actions/settings').send({ reminderDays: 3, revision: 0 }).expect(403);
    await as(quality).put('/actions/settings').send({ reminderDays: 0, revision: 0 }).expect(400);
    await as(quality).put('/actions/settings').send({ revision: 0 }).expect(400);
    const set = (await as(quality).put('/actions/settings').send({ reminderDays: 3, escalateAfterDays: 5, revision: 0 }).expect(200)).body;
    expect(set).toMatchObject({ reminderDays: 3, escalateAfterDays: 5, checkRequiredWhenSerious: true, revision: 1, mayChange: true });
    expect((await as(quality).put('/actions/settings').send({ reminderDays: 4, revision: 0 }).expect(409)).body.code).toBe('stale_settings');
    const [entry] = await bench.owner.db
      .select({ changes: auditLog.changes })
      .from(auditLog)
      .where(and(eq(auditLog.tenantId, h.id), eq(auditLog.action, 'action_settings_changed')))
      .orderBy(desc(auditLog.occurredAt));
    expect(entry.changes).toEqual({ changes: { reminderDays: { from: 7, to: 3 }, escalateAfterDays: { from: 14, to: 5 } } });
  });

  it('requires the effectiveness check of a sentinel incident’s actions, as the settings say', async () => {
    const report = async () =>
      (
        await as(reporter)
          .post('/incidents')
          .send({ type: 'incident', categoryId: h.categories.equipment, orgUnitId: d1, occurredAt: new Date(Date.now() - 3_600_000).toISOString(), description: `A fall ${run}.`, harmLevel: 'severe', anonymous: false })
          .expect(201)
      ).body as { id: string };
    const add = async (incidentId: string) => {
      const page = (await as(quality).get(`/incidents/${incidentId}`).expect(200)).body;
      return (await as(quality).post(`/incidents/${incidentId}/actions`).send({ revision: page.revision, title: { en: 'Fit bed alarms' }, ownerId: d1Manager.id, dueOn: day(20), strength: 'stronger' }).expect(201)).body;
    };
    const sentinel = await report();
    await as(quality).post(`/incidents/${sentinel.id}/triage`).send({ harmLevel: 'severe', isSentinel: true, ownerUnitId: d1 }).expect(200);
    expect((await add(sentinel.id)).checkRequired).toBe(true);
    const plain = await report();
    expect((await add(plain.id)).checkRequired).toBe(false);
    const now = (await as(quality).get('/actions/settings').expect(200)).body;
    await as(quality).put('/actions/settings').send({ checkRequiredWhenSerious: false, revision: now.revision }).expect(200);
    expect((await add(sentinel.id)).checkRequired).toBe(false);
  });

  it('reminds with the client’s days, and counts overdue actions weekly to their unit’s managers, once', async () => {
    const make = async (dueOn: string, title: string) =>
      (await as(quality).post('/actions').send({ title: { en: title }, ownerId: reporter.id, orgUnitId: d1, dueOn, strength: 'intermediate' }).expect(201)).body as { id: string };
    const soon = await make(day(3), 'Due in three days');
    const later = await make(day(5), 'Due in five days');
    const late = await make(day(1), `Long overdue ${run}`);
    await bench.owner.db.transaction(async (tx) => {
      await tx.execute(sql`set local session_replication_role = replica`);
      await tx.execute(sql`update actions set due_on = ${day(-40)}::date, original_due_on = ${day(-40)}::date where id = ${late.id}`);
    });
    const check = bench.app.get(ActionCheck);
    await check.run(new Date(), [h.id]);
    await check.run(new Date(), [h.id]);
    const dueSoon = (await noticesOf(h.id, reporter.id, 'action_due_soon')).map((n) => n.data as { reference?: string });
    const refs = await bench.owner.db.select({ id: actions.id, reference: actions.reference }).from(actions).where(eq(actions.tenantId, h.id));
    const ref = (id: string) => refs.find((r) => r.id === id)!.reference;
    expect(dueSoon.map((d) => d.reference)).toContain(ref(soon.id));
    expect(dueSoon.map((d) => d.reference)).not.toContain(ref(later.id));
    // The weekly count: to D1's manager and the quality officer (whole
    // organization), once each this week.
    for (const who of [d1Manager, quality]) {
      const counts = await noticesOf(h.id, who.id, 'actions_overdue_digest');
      expect(counts).toHaveLength(1);
      expect(counts[0].data).toMatchObject({ days: 5 });
      expect((counts[0].data as { count: number }).count).toBeGreaterThanOrEqual(1);
    }
    expect(await noticesOf(h.id, reporter.id, 'actions_overdue_digest')).toHaveLength(0);
  });

  it('puts an Actions section in the pack: counts by source, and the overdue ones by reference', async () => {
    const lastMonth = monthOf(shiftDay(monthOf(today), -1));
    const overdue = (await as(quality).post('/actions').send({ title: { en: `Pack ${run}` }, ownerId: reporter.id, orgUnitId: d1, dueOn: day(1), strength: 'weaker' }).expect(201)).body;
    await bench.owner.db.transaction(async (tx) => {
      await tx.execute(sql`set local session_replication_role = replica`);
      await tx.execute(sql`update actions set due_on = ${shiftDay(lastMonth, 3)}::date, original_due_on = ${shiftDay(lastMonth, 3)}::date where id = ${overdue.id}`);
    });
    const pack = (await as(quality).post('/reports/packs').send({ kind: 'monthly_quality', month: lastMonth.slice(0, 7) }).expect(201)).body;
    expect(pack.content.sections).toContain('actions');
    const section = pack.content.actions;
    expect(section.bySource.find((s: { source: string }) => s.source === 'standalone')).toMatchObject({ overdue: expect.any(Number), weaker: expect.any(Number) });
    expect(section.overdue.map((o: { reference: string }) => o.reference)).toContain(overdue.reference);
    expect(JSON.stringify(section)).not.toContain(`Pack ${run}`);
    // A reporter prepares no pack with it.
    await as(reporter).post('/reports/packs').send({ kind: 'monthly_quality', month: lastMonth.slice(0, 7) }).expect(403);
  });

  it('takes actions.overdue at the month’s end for a client without risks', async () => {
    // Its actions counted since before last month (as reports.e2e-spec.ts starts a module).
    await bench.owner.db.execute(sql`
      insert into module_starts (tenant_id, module, started_on) values (${bare.id}, 'actions', ${day(-70)}::date)
      on conflict (tenant_id, module) do update set started_on = excluded.started_on`);
    expect((await bench.app.get(MeasureSnapshotCheck).run(new Date(), [bare.id])).failed).toBe(0);
    const taken = await bench.owner.db
      .select({ measure: measureSnapshots.measure })
      .from(measureSnapshots)
      .where(eq(measureSnapshots.tenantId, bare.id));
    expect(taken.map((t) => t.measure)).toContain('actions.overdue');
    expect(taken.map((t) => t.measure)).not.toContain('risks.past_review');
  });
});
