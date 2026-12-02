import '../src/env.js';
import { randomBytes } from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';
import { auditLog, incidentCategories } from '../src/database/schema.js';
import { DEFAULT_INCIDENT_CATEGORIES } from '../src/incidents/categories.js';
import { INCIDENT_CATEGORIES_LIMIT } from '../src/incidents/categories.service.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

type Category = { id: string; code: string; name: Record<string, string>; position: number; active: boolean; clinical: boolean; revision: number; incidents: number };

/**
 * Quality review 8, decision 7: each client keeps its own incident
 * categories (`/settings/incident-categories`): added, renamed, reordered,
 * switched off and on, never deleted, each with a code that never changes.
 */
describe('incident categories, kept by each client', () => {
  const run = randomBytes(4).toString('hex');
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let other: Hospital;
  let bilingual: Hospital;
  let d1: string;
  let nurse: Staff;
  let deptSettings: Staff;
  const URL = '/settings/incident-categories';
  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
    patch: (url: string) => http().patch(url).set('Cookie', who.cookie),
    put: (url: string) => http().put(url).set('Cookie', who.cookie),
  });
  const listOf = async (who: { cookie: string }) => (await as(who).get(URL).expect(200)).body.items as Category[];
  const report = (who: Staff, categoryId: string) =>
    as(who)
      .post('/incidents')
      .send({ type: 'incident', categoryId, orgUnitId: d1, occurredAt: new Date(Date.now() - 3_600_000).toISOString(), description: `Something happened ${run}.`, harmLevel: 'none', anonymous: false });

  beforeAll(async () => {
    bench = await testBench('icat', run);
    h = await bench.createHospital('main');
    other = await bench.createHospital('other');
    bilingual = await bench.createHospital('bi', { name: { en: 'Hospital bi', ar: 'مستشفى ثنائي' }, locales: ['en', 'ar'], defaultLocale: 'en' });
    d1 = await bench.createUnit(h, 'department', 'D1', null);
    nurse = await bench.createStaff(h, 'nurse', { role: 'reporter', orgUnitId: d1 });
    await bench.createRole(h, `settings_${run}`, ['settings.manage']);
    deptSettings = await bench.createStaff(h, 'dept', { role: `settings_${run}`, orgUnitId: d1 });
  }, 120_000);

  afterAll(async () => {
    await bench?.close();
  });

  it('starts every client with the ten defaults, same codes, in order', async () => {
    const items = await listOf(h);
    expect(items.map((c) => c.code)).toEqual(DEFAULT_INCIDENT_CATEGORIES.map((c) => c.code));
    expect(items.every((c) => c.active && c.revision === 1 && c.incidents === 0)).toBe(true);
    expect(items[0].name).toEqual(DEFAULT_INCIDENT_CATEGORIES[0].name);
  });

  it('refuses without a session, without the permission for the whole organization, and bad input', async () => {
    await http().get(URL).expect(401);
    await http().post(URL).send({ code: `x_${run}`, name: { en: 'X' } }).expect(401);
    await as(nurse).get(URL).expect(403);
    await as(nurse).post(URL).send({ code: `x_${run}`, name: { en: 'X' } }).expect(403);
    // settings.manage held for one department only is not enough.
    await as(deptSettings).get(URL).expect(403);
    await as(deptSettings).put(`${URL}/order`).send({ ids: [] }).expect(403);
    const [first] = await listOf(h);
    await as(deptSettings).patch(`${URL}/${first.id}`).send({ active: false, revision: 1 }).expect(403);

    await as(h).post(URL).send({ code: 'Bad Code', name: { en: 'X' } }).expect(400);
    await as(h).post(URL).send({ code: `x_${run}`, name: { en: '' } }).expect(400);
    await as(h).post(URL).send({ code: `x_${run}`, name: { en: 'X' }, clinical: false }).expect(400);
    await as(h).patch(`${URL}/${first.id}`).send({ revision: first.revision }).expect(400);
    await as(h).patch(`${URL}/${first.id}`).send({ code: 'other_code', revision: first.revision }).expect(400);
    await as(h).put(`${URL}/order`).send({ ids: [first.id, first.id] }).expect(400);
    // A language the client does not use.
    const bad = await as(h).post(URL).send({ code: `x_${run}`, name: { en: 'X', ar: 'س' } }).expect(400);
    expect(bad.body.code).toBe('unsupported_language');
    // A code or a name already there.
    expect((await as(h).post(URL).send({ code: 'fall', name: { en: `Fall ${run}` } }).expect(409)).body.code).toBe('code_taken');
    expect((await as(h).post(URL).send({ code: `x_${run}`, name: { en: ' fall ' } }).expect(409)).body.code).toBe('name_taken');
  });

  it('adds, renames, switches off and on, audited; the switched-off one stays on its incidents', async () => {
    const created = (await as(h).post(URL).send({ code: `pressure_${run}`, name: { en: `Pressure injury ${run}` } }).expect(201)).body as Category;
    expect(created).toMatchObject({ code: `pressure_${run}`, position: 11, active: true, clinical: true, revision: 1, incidents: 0 });
    // Offered to a reporter at once.
    const offered = (await as(nurse).get('/incident-categories').expect(200)).body as { id: string }[];
    expect(offered.map((c) => c.id)).toContain(created.id);
    const filed = (await report(nurse, created.id).expect(201)).body as { id: string; reference: string };

    const renamed = (await as(h).patch(`${URL}/${created.id}`).send({ name: { en: `Pressure ulcer ${run}` }, revision: 1 }).expect(200)).body as Category;
    expect(renamed).toMatchObject({ code: `pressure_${run}`, name: { en: `Pressure ulcer ${run}` }, revision: 2, incidents: 1 });
    expect((await as(h).patch(`${URL}/${created.id}`).send({ active: false, revision: 1 }).expect(409)).body.code).toBe('stale_category');
    const off = (await as(h).patch(`${URL}/${created.id}`).send({ active: false, revision: 2 }).expect(200)).body as Category;
    expect(off).toMatchObject({ active: false, revision: 3 });

    // No longer offered, nor accepted for a new report.
    expect(((await as(nurse).get('/incident-categories').expect(200)).body as { id: string }[]).map((c) => c.id)).not.toContain(created.id);
    expect((await report(nurse, created.id).expect(400)).body.code).toBe('unknown_category');
    // Still on its incident, under its new name, and in the list's filter.
    const detail = (await as(h).get(`/incidents/${filed.id}`).expect(200)).body;
    expect(detail.category).toMatchObject({ id: created.id, name: { en: `Pressure ulcer ${run}` } });
    const filtered = (await as(h).get(`/incidents?categoryId=${created.id}`).expect(200)).body;
    expect(filtered.items.map((i: { id: string }) => i.id)).toEqual([filed.id]);
    const csv = (await as(h).get(`/incidents/export.csv?categoryId=${created.id}`).expect(200)).text as string;
    expect(csv).toContain(`Pressure ulcer ${run}`);
    const every = (await as(h).get('/incident-categories?includeInactive=true').expect(200)).body as { id: string; active: boolean }[];
    expect(every.find((c) => c.id === created.id)).toMatchObject({ active: false });
    await as(nurse).get('/incident-categories?includeInactive=true').expect(403);
    await as(nurse).get('/incident-categories?includeInactive=maybe').expect(400);

    // On again.
    await as(h).patch(`${URL}/${created.id}`).send({ active: true, revision: 3 }).expect(200);

    const entries = await bench.owner.db
      .select({ action: auditLog.action, entityId: auditLog.entityId, changes: auditLog.changes })
      .from(auditLog)
      .where(and(eq(auditLog.tenantId, h.id), inArray(auditLog.action, ['incident_category_created', 'incident_category_updated'])));
    expect(entries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ action: 'incident_category_created', entityId: created.id, changes: expect.objectContaining({ code: `pressure_${run}` }) }),
        expect.objectContaining({ action: 'incident_category_updated', changes: { name: { en: `Pressure ulcer ${run}` } } }),
        expect.objectContaining({ action: 'incident_category_updated', changes: { active: false } }),
        expect.objectContaining({ action: 'incident_category_updated', changes: { active: true } }),
      ]),
    );
  });

  it('reorders the whole list, audited with the codes; a list that is not the current one is refused', async () => {
    const items = await listOf(h);
    const reversed = [...items].reverse().map((c) => c.id);
    await as(h).put(`${URL}/order`).send({ ids: reversed.slice(1) }).expect(409);
    const after = (await as(h).put(`${URL}/order`).send({ ids: reversed }).expect(200)).body.items as Category[];
    expect(after.map((c) => c.id)).toEqual(reversed);
    expect(after.map((c) => c.position)).toEqual(after.map((_, i) => i + 1));
    // The report form follows the order.
    const offered = (await as(nurse).get('/incident-categories').expect(200)).body as { id: string }[];
    expect(offered.map((c) => c.id)).toEqual(reversed.filter((id) => after.find((c) => c.id === id)!.active));
    const [entry] = await bench.owner.db
      .select({ changes: auditLog.changes })
      .from(auditLog)
      .where(and(eq(auditLog.tenantId, h.id), eq(auditLog.action, 'incident_categories_reordered')));
    expect(entry.changes).toEqual({ order: [...items].reverse().map((c) => c.code) });
  });

  it('keeps each client to its own list: another hospital’s category is not found', async () => {
    const mine = await listOf(h);
    const theirs = await listOf(other);
    expect(theirs.map((c) => c.id)).not.toEqual(expect.arrayContaining([mine[0].id]));
    await as(other).patch(`${URL}/${mine[0].id}`).send({ active: false, revision: mine[0].revision }).expect(404);
    await as(other).patch(`${URL}/not-a-uuid`).send({ active: false, revision: 1 }).expect(404);
    // Mixing in another hospital's id is not the list.
    await as(other).put(`${URL}/order`).send({ ids: [...theirs.slice(1).map((c) => c.id), mine[0].id] }).expect(409);
    // Their own codes are theirs: the same code is free in another hospital.
    await as(other).post(URL).send({ code: `pressure_${run}`, name: { en: `Pressure injury ${run}` } }).expect(201);
    expect((await listOf(h)).find((c) => c.id === mine[0].id)).toMatchObject({ active: mine[0].active });
  });

  it('takes a name in each of the client’s languages', async () => {
    const created = (await as(bilingual).post(URL).send({ code: `burn_${run}`, name: { en: `Burn ${run}`, ar: `حرق ${run}` } }).expect(201)).body as Category;
    expect(created.name).toEqual({ en: `Burn ${run}`, ar: `حرق ${run}` });
    expect((await as(bilingual).post(URL).send({ code: `x_${run}`, name: { fr: 'Brûlure' } }).expect(400)).body.code).toBe('unsupported_language');
  });

  it('never lets the last category in use be switched off, a code change or a deletion through', async () => {
    const items = await listOf(other);
    for (const c of items.filter((x) => x.active).slice(0, -1)) {
      await as(other).patch(`${URL}/${c.id}`).send({ active: false, revision: c.revision }).expect(200);
    }
    const last = (await listOf(other)).find((c) => c.active)!;
    expect((await as(other).patch(`${URL}/${last.id}`).send({ active: false, revision: last.revision }).expect(400)).body.code).toBe('last_category');
    // The database itself keeps the code, and the application role cannot delete.
    const app = bench.app.get((await import('../src/database/tenant-db.service.js')).TenantDb);
    await expect(app.withTenant(other.id, (tx) => tx.update(incidentCategories).set({ code: 'renamed_code' }).where(eq(incidentCategories.id, last.id)))).rejects.toThrow();
    await expect(app.withTenant(other.id, (tx) => tx.delete(incidentCategories).where(eq(incidentCategories.id, last.id)))).rejects.toThrow();
  });

  it('L4 (security review 31): at most 200 categories per client, switched-off ones included', async () => {
    const full = await bench.createHospital('full');
    const have = (await listOf(full)).length;
    // Up to one short of the cap, put in directly; then the API takes one more, and no further.
    await bench.owner.db.insert(incidentCategories).values(
      Array.from({ length: INCIDENT_CATEGORIES_LIMIT - have - 1 }, (_, i) => ({ tenantId: full.id, code: `bulk_${i}`, name: { en: `Bulk ${i} ${run}` }, position: have + i + 1, active: i % 2 === 0 })),
    );
    await as(full).post(URL).send({ code: `last_${run}`, name: { en: `Last ${run}` } }).expect(201);
    const refused = await as(full).post(URL).send({ code: `over_${run}`, name: { en: `Over ${run}` } }).expect(409);
    expect(refused.body).toEqual({ code: 'too_many_categories', limit: INCIDENT_CATEGORIES_LIMIT });
    // The whole list still reorders.
    const items = await listOf(full);
    expect(items).toHaveLength(INCIDENT_CATEGORIES_LIMIT);
    await as(full).put(`${URL}/order`).send({ ids: [...items].reverse().map((c) => c.id) }).expect(200);
  });
});
