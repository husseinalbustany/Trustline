import '../src/env.js';
import { randomBytes } from 'node:crypto';
import { and, asc, eq, sql } from 'drizzle-orm';
import { createDatabase } from '../src/database/client.js';
import { auditLog, measureSnapshots, plans } from '../src/database/schema.js';
import { TenantDb } from '../src/database/tenant-db.service.js';
import { requireEnv } from '../src/env.js';
import { dayOf, shiftDay, startOfDay } from '../src/i18n/time-zones.js';
import { MeasureSnapshotCheck } from '../src/reports/measure-snapshot.check.js';
import { MEASURE_DEFINITIONS, metOf } from '../src/reports/measures.js';
import { riskFigures } from '../src/reports/risk-measures.js';
import { MeasureSnapshots, monthOf, nextMonth } from '../src/reports/snapshots.service.js';
import { riskPackSection } from '../src/risks/pack-section.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

const NO_LIMITS = { users: null, sites: null, storageMb: null, aiCreditsPerMonth: null };
const NO_EXTRAS = { sso: false, publicReporting: false, clinicalAiSuggestions: false };
const RISK_MEASURES = ['actions.overdue', 'risks.past_review', 'risks.not_addressed'];

type Series = {
  measures: {
    code: string;
    module: string;
    target: number | null;
    months: { month: string; value: number | null; numerator: number | null; denominator: number | null; method: string; met: boolean | null }[];
    current: { value: number | null; numerator: number | null; denominator: number | null; met: boolean | null };
  }[];
};

/**
 * Risk management, step 9 (docs/specs/risk-management.md, "Measures and
 * reports"): the risk measures in `reports/measures.ts`, `actions.overdue`
 * taken by the month-end snapshot with actions under their risk's unit,
 * the month worked out from history the same as from the records, the
 * Reports series and the dashboard agreeing, who sees the figures, and the
 * committee pack's "Risks" section.
 */
describe('risk management: measures', () => {
  const run = randomBytes(4).toString('hex');
  let bench: TestBench;
  const http = () => bench.http();
  let check: MeasureSnapshotCheck;
  let app: ReturnType<typeof createDatabase>;
  let tenantDb: TenantDb;

  let h: Hospital;
  let facility: string;
  let d1: string;
  let d2: string;
  let quality: Staff;
  let d1Manager: Staff;
  let owner: Staff;
  let doer: Staff;
  let analyst: Staff;
  let categories: Record<string, string>;
  let zone: string;
  let thisMonth: string;
  let lastMonth: string;
  const risk: Record<string, { id: string; reference: string; revision: number }> = {};
  let action: { id: string; reference: string };

  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
    patch: (url: string) => http().patch(url).set('Cookie', who.cookie),
  });
  const create = async (unit: string | null, current: { likelihood: number; impact: number }, extra: Record<string, unknown> = {}) =>
    (
      await as(quality)
        .post('/risks')
        .send({
          orgUnitId: unit,
          categoryId: categories.people_safety,
          title: { en: `Measured risk ${run}` },
          cause: { en: `A cause naming nobody ${run}` },
          event: { en: 'An event.' },
          consequence: { en: 'A consequence.' },
          ownerId: owner.id,
          inherent: { likelihood: 5, impact: 4 },
          current,
          target: current.likelihood * current.impact > 6 ? { likelihood: 1, impact: 3 } : undefined,
          ...extra,
        })
        .expect(201)
    ).body;
  const months = (from: string, to: string) => `from=${from.slice(0, 7)}&to=${to.slice(0, 7)}`;
  const measuresOf = async (who: Staff, query: string) => (await as(who).get(`/reports/measures?${query}`).expect(200)).body as Series;
  const inClient = <T>(fn: Parameters<TenantDb['withTenant']>[1]) => tenantDb.withTenant(h.id, fn) as Promise<T>;

  beforeAll(async () => {
    bench = await testBench('rm', run);
    check = bench.app.get(MeasureSnapshotCheck);
    app = createDatabase(requireEnv('APP_DATABASE_URL'));
    tenantDb = new TenantDb(app.db);
    h = await bench.createHospital('main');
    facility = await bench.createUnit(h, 'facility', 'F', null);
    d1 = await bench.createUnit(h, 'department', 'D1', facility);
    d2 = await bench.createUnit(h, 'department', 'D2', facility);
    await bench.owner.db.execute(sql`update org_units set created_at = now() - interval '200 days' where tenant_id = ${h.id}`);
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    d1Manager = await bench.createStaff(h, 'd1manager', { role: 'department_manager', orgUnitId: d1 });
    owner = await bench.createStaff(h, 'owner', { role: 'reporter', orgUnitId: null });
    doer = await bench.createStaff(h, 'doer', { role: 'reporter', orgUnitId: d2 });
    await bench.createRole(h, 'analyst', ['reports.view', 'incidents.view']);
    analyst = await bench.createStaff(h, 'analyst', { role: 'analyst', orgUnitId: null });
    zone = (await as(quality).get('/auth/me').expect(200)).body.tenant.timeZone;
    thisMonth = monthOf(dayOf(new Date(), zone));
    lastMonth = monthOf(shiftDay(thisMonth, -1));
    const settings = (await as(quality).get('/risks/settings').expect(200)).body;
    categories = Object.fromEntries(settings.categories.map((c: { code: string; id: string }) => [c.code, c.id]));
    // High, nothing addressing it; Medium; the organization's own, Extreme,
    // nothing addressing it; High, being reduced with an open action.
    risk.high = await create(d1, { likelihood: 3, impact: 4 });
    risk.medium = await create(d1, { likelihood: 2, impact: 3 });
    risk.whole = await create(null, { likelihood: 4, impact: 4 });
    risk.treated = await create(d2, { likelihood: 3, impact: 4 }, { treatment: 'reduce' });
    // An action on a D2 risk, of a D1 unit, past its due day.
    action = (
      await as(quality)
        .post(`/risks/${risk.treated.id}/actions`)
        .send({ revision: risk.treated.revision, title: { en: 'Fit a guard' }, ownerId: doer.id, orgUnitId: d1, dueOn: shiftDay(dayOf(new Date(), zone), 10), strength: 'stronger' })
        .expect(201)
    ).body;
    await bench.owner.db.execute(sql`update actions set due_on = current_date - 3 where id = ${action.id}`);
  }, 180_000);

  afterAll(async () => {
    await app.pool.end();
    await bench.close();
  });

  it('defines the risk measures beside the others, with the targets of decision 23', () => {
    expect(MEASURE_DEFINITIONS['risks.past_review']).toMatchObject({ module: 'risks', target: 5, direction: 'below', valueUnit: 'percent', unitBasis: 'risk_unit', taken: true });
    expect(MEASURE_DEFINITIONS['risks.not_addressed']).toMatchObject({ module: 'risks', target: 0, direction: 'at_most', valueUnit: 'count', taken: true });
    // Every source's actions: the actions module's measure, taken for every client.
    expect(MEASURE_DEFINITIONS['actions.overdue']).toMatchObject({ module: 'actions', target: 10, unitBasis: 'risk_unit', taken: true });
    expect([metOf('at_most', 0, 0), metOf('at_most', 1, 0), metOf('at_most', null, 0)]).toEqual([true, false, null]);
  });

  it('counts the month so far, the actions under their risk’s unit, and the dashboard agrees', async () => {
    const live = await measuresOf(quality, months(thisMonth, thisMonth));
    const current = (code: string) => live.measures.find((m) => m.code === code)!.current;
    expect(current('risks.not_addressed')).toMatchObject({ value: 2, numerator: 2, denominator: 4, met: false });
    expect(current('risks.past_review')).toMatchObject({ value: 0, numerator: 0, denominator: 4, met: true });
    expect(current('actions.overdue')).toMatchObject({ value: 100, numerator: 1, denominator: 1, met: false });
    const summary = (await as(quality).get('/risks/summary').expect(200)).body;
    for (const code of RISK_MEASURES) {
      expect([code, summary.measures[code]]).toEqual([code, expect.objectContaining({ value: current(code).value, numerator: current(code).numerator, denominator: current(code).denominator, met: current(code).met })]);
    }
    expect(summary.aboveToleranceNotAddressed).toBe(summary.measures['risks.not_addressed'].value);
    expect(summary.overdueActions).toMatchObject({ count: 1, of: 1, percent: 100 });
    // Under the risk's unit: D2 counts the action, D1 (its own unit) does not.
    const d2Live = await measuresOf(quality, `${months(thisMonth, thisMonth)}&unitId=${d2}`);
    expect(d2Live.measures.find((m) => m.code === 'actions.overdue')!.current).toMatchObject({ numerator: 1, denominator: 1 });
    const d1Live = await measuresOf(quality, `${months(thisMonth, thisMonth)}&unitId=${d1}`);
    expect(d1Live.measures.find((m) => m.code === 'actions.overdue')!.current).toMatchObject({ numerator: 0, denominator: 0 });
    // The organization's own risk counts in the organization's row only.
    expect(d1Live.measures.find((m) => m.code === 'risks.not_addressed')!.current).toMatchObject({ value: 1, denominator: 2 });
    expect((await measuresOf(quality, `${months(thisMonth, thisMonth)}&unitId=${facility}`)).measures.find((m) => m.code === 'risks.not_addressed')!.current).toMatchObject({ value: 1, denominator: 3 });
  });

  it('shows the figures to readers of the register over the unit only, and none while the module is off', async () => {
    const theirs = (await measuresOf(analyst, months(thisMonth, thisMonth))).measures.map((m) => m.code);
    for (const code of RISK_MEASURES) expect(theirs).not.toContain(code);
    const own = await measuresOf(d1Manager, `${months(thisMonth, thisMonth)}&unitId=${d1}`);
    expect(own.measures.map((m) => m.code)).toEqual(expect.arrayContaining(RISK_MEASURES));
    await as(d1Manager).get(`/reports/measures?${months(thisMonth, thisMonth)}&unitId=${d2}`).expect(404);
    const [everything] = await bench.owner.db.select({ id: plans.id }).from(plans).where(eq(plans.code, 'everything'));
    const plan = await http()
      .post('/platform/plans')
      .set('Cookie', bench.platform)
      .send({ code: `${bench.prefix}-norisk`, name: { en: 'No risks', ar: 'بلا مخاطر', fr: 'Sans risques' }, modules: ['incidents', 'policies'], limits: NO_LIMITS, extras: NO_EXTRAS })
      .expect(201);
    await http().patch(`/platform/tenants/${h.id}/subscription`).set('Cookie', bench.platform).send({ planId: plan.body.id }).expect(200);
    try {
      const codes = (await measuresOf(quality, months(thisMonth, thisMonth))).measures.map((m) => m.code);
      for (const code of ['risks.past_review', 'risks.not_addressed']) expect(codes).not.toContain(code);
      // Overdue actions stay: every source's, for whoever manages actions.
      expect(codes).toContain('actions.overdue');
      const analysts = (await measuresOf(analyst, months(thisMonth, thisMonth))).measures.map((m) => m.code);
      expect(analysts).not.toContain('actions.overdue');
    } finally {
      await http().patch(`/platform/tenants/${h.id}/subscription`).set('Cookie', bench.platform).send({ planId: everything.id }).expect(200);
    }
  });

  it('is taken at month end for every month since the module started, with the organization and every unit', async () => {
    // The risks as if made last month: their timelines and ratings moved back.
    const mid = startOfDay(shiftDay(lastMonth, 14), zone);
    const back = sql`${`${Math.ceil((Date.now() - mid.getTime()) / 86_400_000)} days`}::interval`;
    await bench.owner.db.execute(sql`update risk_events set occurred_at = occurred_at - ${back} where tenant_id = ${h.id}`);
    await bench.owner.db.execute(sql`update risk_ratings set rated_at = rated_at - ${back} where tenant_id = ${h.id}`);
    await bench.owner.db.execute(sql`update action_events set occurred_at = occurred_at - ${back} where tenant_id = ${h.id}`);
    await bench.owner.db.execute(sql`
      insert into module_starts (tenant_id, module, started_on) values (${h.id}, 'risks', ${shiftDay(lastMonth, -20)}::date), (${h.id}, 'actions', ${shiftDay(lastMonth, -20)}::date)
      on conflict (tenant_id, module) do update set started_on = excluded.started_on`);
    const done = await check.run(new Date(), [h.id]);
    expect(done.failed).toBe(0);
    const rowsOf = (measure: string, month: string, unit: string | null) =>
      bench.owner.db
        .select()
        .from(measureSnapshots)
        .where(
          and(
            eq(measureSnapshots.tenantId, h.id),
            eq(measureSnapshots.measure, measure),
            eq(measureSnapshots.month, month),
            unit === null ? sql`${measureSnapshots.orgUnitId} is null` : eq(measureSnapshots.orgUnitId, unit),
          ),
        )
        .orderBy(asc(measureSnapshots.revision));
    const [org] = await rowsOf('risks.not_addressed', lastMonth, null);
    expect(org).toMatchObject({ method: 'reconstructed', unitBasis: 'risk_unit', target: 0, status: 'final' });
    expect(Number(org.value)).toBe(2);
    expect((await rowsOf('risks.not_addressed', lastMonth, d1))[0]).toMatchObject({ numerator: 1 });
    const [overdue] = await rowsOf('actions.overdue', lastMonth, d2);
    expect(overdue).toMatchObject({ denominator: 1 });
    expect((await rowsOf('risks.past_review', monthOf(shiftDay(lastMonth, -1)), null))[0]).toMatchObject({ denominator: 0 });
    expect(await rowsOf('risks.not_addressed', thisMonth, null)).toEqual([]);
    const audited = await bench.owner.db
      .select({ changes: auditLog.changes })
      .from(auditLog)
      .where(and(eq(auditLog.tenantId, h.id), eq(auditLog.action, 'measures_snapshot_taken')));
    expect(audited.map((a) => (a.changes as { module: string }).module)).toContain('risks');
    expect((await check.run(new Date(), [h.id])).months).toBe(0);
    // The series shows the month, with its target and whether it was met.
    const series = await measuresOf(quality, months(lastMonth, thisMonth));
    expect(series.measures.find((m) => m.code === 'risks.not_addressed')!.months).toEqual([
      expect.objectContaining({ month: lastMonth.slice(0, 7), value: 2, met: false }),
    ]);
  });

  it('works a month out from history as the records give it, and a moment before a change as it stood', async () => {
    const compute = (history: boolean) =>
      inClient<Awaited<ReturnType<MeasureSnapshots['compute']>>>((tx) =>
        new MeasureSnapshots().compute(tx, { module: 'risks', month: thisMonth, zone, history, now: new Date() }),
      );
    const values = (rows: Awaited<ReturnType<typeof compute>>) =>
      Object.fromEntries(rows.map((r) => [`${r.measure} ${r.orgUnitId ?? ''}`, [r.figure.value, r.figure.numerator, r.figure.denominator]]));
    const fromRecords = values(await compute(false));
    expect(values(await compute(true))).toEqual(fromRecords);
    expect(fromRecords['risks.not_addressed ']).toEqual([2, 2, 4]);
    // Moved to D2, and its action completed: as it stood before, D1 had it.
    const moment = new Date();
    const now = (await as(quality).get(`/risks/${risk.medium.id}`).expect(200)).body;
    await as(quality).patch(`/risks/${risk.medium.id}`).send({ revision: now.revision, orgUnitId: d2, reason: 'Moved' }).expect(200);
    const live = await as(quality).get(`/risks/actions/${action.id}`).expect(200);
    await as(doer).post(`/risks/actions/${action.id}/complete`).send({ revision: live.body.revision, note: 'Fitted.' }).expect(200);
    const at = (moment: Date | null) =>
      inClient<Awaited<ReturnType<typeof riskFigures>>>((tx) =>
        riskFigures(tx, { units: [d1, d2], day: nextMonth(thisMonth), at: moment, from: startOfDay(thisMonth, zone), until: new Date(Date.now() + 60_000) }),
      );
    const before = await at(moment);
    expect([before.get(d1)!.open, before.get(d2)!.open, before.get(d2)!.actionsOpen]).toEqual([2, 1, 1]);
    const after = await at(null);
    expect([after.get(d1)!.open, after.get(d2)!.open, after.get(d2)!.actionsOpen]).toEqual([1, 2, 0]);
    expect(await at(new Date(Date.now() + 1000))).toEqual(after);
    expect(after.get(d2)!.actionsCompleted).toBe(1);
  });

  it('gives the committee pack its "Risks" section within the preparer’s reach, with no free text but the title', async () => {
    const section = (unitId: string | null, reach: 'all' | string[]) =>
      inClient<Awaited<ReturnType<typeof riskPackSection>>>((tx) => riskPackSection(tx, { month: thisMonth, zone, unitId, reach }));
    const whole = await section(null, 'all');
    expect(whole.seriousRisks.map((r) => r.reference).sort()).toEqual([risk.high.reference, risk.whole.reference, risk.treated.reference].sort());
    expect(whole.seriousRisks.find((r) => r.reference === risk.whole.reference)).toMatchObject({
      title: { en: `Measured risk ${run}` },
      currentBand: 'extreme',
      standing: 'above_not_addressed',
      orgUnitId: null,
    });
    expect(whole.seriousRisks.find((r) => r.reference === risk.treated.reference)!.standing).toBe('above_not_addressed');
    expect(JSON.stringify(whole)).not.toContain('A cause naming nobody');
    expect(JSON.stringify(whole)).not.toContain(owner.id);
    // Within reach: a D1 preparer sees D1's only, never the organization's own.
    const d1Only = await section(null, [d1]);
    expect(d1Only.seriousRisks.map((r) => r.reference)).toEqual([risk.high.reference]);
    expect((await section(d2, 'all')).seriousRisks.map((r) => r.reference)).toEqual([risk.treated.reference]);
    expect(whole.units[d1]).toBeDefined();
  });
});
