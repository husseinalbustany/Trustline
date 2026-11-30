import '../src/env.js';
import { randomBytes, randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { auditLog, plans } from '../src/database/schema.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

const NO_LIMITS = { users: null, sites: null, storageMb: null, aiCreditsPerMonth: null };
const NO_EXTRAS = { sso: false, publicReporting: false, clinicalAiSuggestions: false };

type Cell = { likelihood: number; impact: number; band: string; count: number };
type HeatMap = { rating: string; cells: Cell[]; total: number; unrated: number; otherVersion: number; matrix: { id: string; likelihood: unknown[]; impact: unknown[] } };

/**
 * Risk management, step 8 (docs/specs/risk-management.md): the heat map,
 * whose counts are the list's under the same filters; the register as a
 * CSV file, by the rules of `csv.ts`, in the client's languages, audited
 * without the search text; and what the register and a risk print.
 */
describe('risk management: heat map, export and print', () => {
  const run = randomBytes(4).toString('hex');
  let bench: TestBench;
  const http = () => bench.http();

  let h: Hospital;
  let other: Hospital;
  let d1: string;
  let d2: string;
  let quality: Staff;
  let d1Manager: Staff;
  let owner: Staff;
  let nobody: Staff;
  let otherQuality: Staff;
  let categories: Record<string, string>;
  const created: { id: string; reference: string }[] = [];

  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
  });
  const create = async (unit: string | null, current: { likelihood: number; impact: number } | undefined, extra: Record<string, unknown> = {}) => {
    const body = {
      orgUnitId: unit,
      categoryId: categories.people_safety,
      title: { en: `Heat map risk ${run}`, ar: `خطر ${run}`, fr: `Risque ${run}` },
      cause: { en: 'A cause.' },
      event: { en: 'An event.' },
      consequence: { en: 'A consequence.' },
      ownerId: owner.id,
      inherent: current ? { likelihood: 5, impact: 4 } : undefined,
      current,
      target: current && current.likelihood * current.impact > 6 ? { likelihood: 1, impact: 3 } : undefined,
      ...extra,
    };
    const res = await as(quality).post('/risks').send(body).expect(201);
    created.push(res.body);
    return res.body as { id: string; reference: string; revision: number };
  };
  const query = (params: Record<string, string | number | undefined>) =>
    Object.entries(params)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
      .join('&');

  beforeAll(async () => {
    bench = await testBench('rv', run);
    h = await bench.createHospital('main', { locales: ['en', 'ar', 'fr'] });
    other = await bench.createHospital('other');
    const facility = await bench.createUnit(h, 'facility', 'F', null);
    d1 = await bench.createUnit(h, 'department', 'D1', facility);
    d2 = await bench.createUnit(h, 'department', 'D2', facility);
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    d1Manager = await bench.createStaff(h, 'd1manager', { role: 'department_manager', orgUnitId: d1 });
    owner = await bench.createStaff(h, 'owner', { role: 'reporter', orgUnitId: null });
    nobody = await bench.createStaff(h, 'nobody', { role: 'reporter', orgUnitId: null });
    otherQuality = await bench.createStaff(other, 'otherquality', { role: 'quality_officer', orgUnitId: null });
    const settings = (await as(quality).get('/risks/settings').expect(200)).body;
    categories = Object.fromEntries(settings.categories.map((c: { code: string; id: string }) => [c.code, c.id]));
    await create(d1, { likelihood: 2, impact: 3 });
    await create(d1, { likelihood: 2, impact: 3 });
    await create(d1, { likelihood: 4, impact: 4 });
    await create(d2, { likelihood: 3, impact: 4 });
    await create(d2, { likelihood: 1, impact: 1 }, { categoryId: categories.finance });
    await create(d1, undefined);
    // Text a spreadsheet would run as a formula.
    await create(d2, { likelihood: 1, impact: 2 }, { title: { en: `=HYPERLINK("x") ${run}` } });
    await create(null, { likelihood: 2, impact: 2 });
  }, 180_000);

  afterAll(() => bench.close());

  it('answers 401 without a session', async () => {
    for (const url of ['/risks/heat-map', '/risks/exports/register', '/risks/print', `/risks/${randomUUID()}/print`]) {
      await http().get(url).expect(401);
    }
  });

  it('refuses what it does not take', async () => {
    for (const q of ['rating=residual', 'likelihood=9', 'impact=0', 'extra=1', 'band=huge']) {
      await as(quality).get(`/risks/heat-map?${q}`).expect(400);
    }
    await as(quality).get('/risks/exports/register?sort=size').expect(400);
    expect((await as(otherQuality).get('/risks/exports/register?locale=ar').expect(400)).body.code).toBe('language_mismatch');
  });

  describe('the heat map', () => {
    const cellsOf = async (who: Staff, params: Record<string, string | number | undefined> = {}) =>
      (await as(who).get(`/risks/heat-map?${query({ q: run, ...params })}`).expect(200)).body as HeatMap;
    const listTotal = async (who: Staff, params: Record<string, string | number | undefined>) =>
      (await as(who).get(`/risks?${query({ q: run, ...params })}`).expect(200)).body.total as number;

    it('counts per cell of the matrix in use what the list gives for that cell, for every reader and filter', async () => {
      for (const [who, params] of [
        [quality, {}],
        [quality, { categoryId: categories.people_safety }],
        [quality, { unitId: d2 }],
        [quality, { band: 'high' }],
        [quality, { rating: 'inherent' }],
        [quality, { rating: 'target', status: 'open' }],
        [d1Manager, {}],
        [owner, { mine: 'true' }],
      ] as const) {
        const map = await cellsOf(who, params);
        expect(map.total).toBe(await listTotal(who, params));
        expect(map.cells.reduce((n, c) => n + c.count, 0) + map.unrated + map.otherVersion).toBe(map.total);
        for (const cell of map.cells.filter((c) => c.count > 0)) {
          expect([params, cell.likelihood, cell.impact, await listTotal(who, { ...params, likelihood: cell.likelihood, impact: cell.impact })]).toEqual([
            params,
            cell.likelihood,
            cell.impact,
            cell.count,
          ]);
        }
      }
    });

    it('shows every cell with its band, likelihood from the highest, and the proposals not rated', async () => {
      const map = await cellsOf(quality);
      expect(map.cells).toHaveLength(25);
      expect(map.cells[0]).toMatchObject({ likelihood: 5, impact: 1 });
      expect(map.cells.find((c) => c.likelihood === 2 && c.impact === 3)).toMatchObject({ band: 'medium', count: 2 });
      expect(map.cells.find((c) => c.likelihood === 4 && c.impact === 4)).toMatchObject({ band: 'extreme', count: 1 });
      expect(map.unrated).toBe(1);
      expect(map.total).toBe(8);
      expect(map.matrix.likelihood).toHaveLength(5);
    });

    it('counts only what the reader sees, and nothing of another client', async () => {
      expect((await cellsOf(nobody)).total).toBe(0);
      expect((await cellsOf(otherQuality)).total).toBe(0);
      // The D1 manager: D1's risks and none of the organization's own.
      expect((await cellsOf(d1Manager)).total).toBe(4);
    });

    it('is gone while the risks module is off', async () => {
      const [everything] = await bench.owner.db.select({ id: plans.id }).from(plans).where(eq(plans.code, 'everything'));
      const plan = await http()
        .post('/platform/plans')
        .set('Cookie', bench.platform)
        .send({ code: `${bench.prefix}-norisk`, name: { en: 'No risks', ar: 'بلا مخاطر', fr: 'Sans risques' }, modules: ['incidents'], limits: NO_LIMITS, extras: NO_EXTRAS })
        .expect(201);
      await http().patch(`/platform/tenants/${h.id}/subscription`).set('Cookie', bench.platform).send({ planId: plan.body.id }).expect(200);
      try {
        for (const url of ['/risks/heat-map', '/risks/exports/register', '/risks/print', `/risks/${created[0].id}/print`]) {
          expect((await as(quality).get(url)).status).toBeGreaterThanOrEqual(403);
        }
      } finally {
        await http().patch(`/platform/tenants/${h.id}/subscription`).set('Cookie', bench.platform).send({ planId: everything.id }).expect(200);
      }
    });
  });

  describe('the register as a CSV file', () => {
    const file = async (who: Staff, params: Record<string, string | number | undefined> = {}) => {
      const res = await as(who).get(`/risks/exports/register?${query({ q: run, ...params })}`).expect(200);
      return { res, text: res.text };
    };

    it('follows the CSV rules, with the list’s risks in its order, and is audited without the search text', async () => {
      const { res, text } = await file(quality, { sort: 'reference' });
      expect(res.headers['content-type']).toContain('text/csv');
      expect(res.headers['content-disposition']).toMatch(/^attachment; filename="risk-register-\d{4}-\d{2}-\d{2}\.csv"$/);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(text.startsWith('﻿"Reference","Title","Cause","Unit","Category","Owner","Status"')).toBe(true);
      const lines = text.slice(1).split('\r\n').filter((l) => l.length > 0);
      expect(lines).toHaveLength(9);
      for (const line of lines) expect(line.startsWith('"')).toBe(true);
      const references = lines.slice(1).map((l) => l.split('","')[0].slice(1));
      expect(references).toEqual(created.map((c) => c.reference).toSorted((x, y) => x.localeCompare(y)));
      // A cell that would run as a formula is written as text.
      expect(text).toContain(`"'=HYPERLINK(""x"") ${run}"`);
      expect(text).toContain('"Whole organization"');
      expect(text).toContain('"Extreme"');
      const entries = await bench.owner.db
        .select({ changes: auditLog.changes, actorId: auditLog.actorId })
        .from(auditLog)
        .where(and(eq(auditLog.tenantId, h.id), eq(auditLog.action, 'risks_exported')));
      expect(entries.at(-1)).toMatchObject({ actorId: quality.id, changes: { locale: 'en', rows: 8, filters: { search: { used: true, length: run.length }, sort: 'reference' } } });
      expect(JSON.stringify(entries)).not.toContain(run);
    });

    it('is worded in the language asked for, one of the client’s', async () => {
      const ar = (await file(quality, { locale: 'ar' })).text;
      expect(ar).toContain('"المرجع","العنوان"');
      expect(ar).toContain(`"خطر ${run}"`);
      const fr = (await file(quality, { locale: 'fr', status: 'proposed' })).text;
      expect(fr).toContain('"Référence","Titre"');
      expect(fr).toContain('"Proposé"');
      expect(fr.split('\r\n').filter((l) => l.length > 0)).toHaveLength(2);
    });

    it('holds only what the reader sees', async () => {
      const lines = (await file(d1Manager)).text.split('\r\n').filter((l) => l.length > 0);
      expect(lines).toHaveLength(5);
      expect((await file(nobody)).text.split('\r\n').filter((l) => l.length > 0)).toHaveLength(1);
    });
  });

  describe('print', () => {
    it('gives the register with the heat map of the same filters', async () => {
      const printed = (await as(quality).get(`/risks/print?${query({ q: run, unitId: d1, sort: 'reference' })}`).expect(200)).body;
      const map = (await as(quality).get(`/risks/heat-map?${query({ q: run, unitId: d1 })}`).expect(200)).body;
      expect(printed.heatMap).toEqual(map);
      expect(printed).toMatchObject({ organization: { en: 'Hospital main' }, total: 4, truncated: false, filters: { unitId: d1, sort: 'reference' } });
      const references: string[] = printed.items.map((r: { reference: string }) => r.reference);
      expect(references).toEqual(references.toSorted((x, y) => x.localeCompare(y)));
      expect(printed.units[d1]).toBeDefined();
    });

    it('gives one risk as its reader sees it, with nothing to do on paper', async () => {
      const printed = (await as(quality).get(`/risks/${created[0].id}/print`).expect(200)).body;
      expect(printed).toMatchObject({ access: 'full', reference: created[0].reference, printedOn: expect.any(String) });
      expect(printed.moves).toBeUndefined();
      expect(printed.ratings.length).toBeGreaterThan(0);
      await as(nobody).get(`/risks/${created[0].id}/print`).expect(404);
      await as(otherQuality).get(`/risks/${created[0].id}/print`).expect(404);
      await as(quality).get('/risks/not-an-id/print').expect(404);
    });
  });
});
