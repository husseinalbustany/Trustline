import '../src/env.js';
import { randomBytes } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { auditLog, incidents, notifications } from '../src/database/schema.js';
import { TenantDb } from '../src/database/tenant-db.service.js';
import { incidentFigures, ORGANIZATION_KEY } from '../src/reports/measures.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

type Reported = { id: string; reference: string; followUpCode?: string };

/**
 * Duplicate incident reports (docs/specs/incident-duplicates.md): a report
 * of an event already reported is marked as a duplicate of the incident
 * kept, linked, never folded or deleted; counted once; its reporter kept
 * informed without either reporter learning who the other is.
 */
describe('incidents: duplicate reports', () => {
  const run = randomBytes(4).toString('hex');
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let other: Hospital;
  let d1: string;
  let d2: string;
  let c1: string;
  let c2: string;
  let quality: Staff;
  let d1Triager: Staff;
  let d1Viewer: Staff;
  let nurse: Staff;
  let nurse2: Staff;
  let otherQuality: Staff;
  let a: Reported;
  let b: Reported;
  let anon: Reported;
  let theirs: Reported;

  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
  });
  const report = async (who: Staff, hospital: Hospital, unit: string, category: string, extra: Record<string, unknown> = {}) =>
    (
      await as(who)
        .post('/incidents')
        .send({ type: 'incident', categoryId: category, orgUnitId: unit, occurredAt: new Date(Date.now() - 3_600_000).toISOString(), description: `Patient slipped by bed 4 ${run}.`, harmLevel: 'none', anonymous: false, ...extra })
        .expect(201)
    ).body as Reported;
  const mark = (who: { cookie: string }, id: string, body: Record<string, unknown>) => as(who).post(`/incidents/${id}/duplicate`).send(body);

  beforeAll(async () => {
    bench = await testBench('dupl', run);
    h = await bench.createHospital('main');
    other = await bench.createHospital('other');
    d1 = await bench.createUnit(h, 'department', 'D1', null);
    d2 = await bench.createUnit(h, 'department', 'D2', null);
    [c1, c2] = Object.values(h.categories);
    await bench.createRole(h, `triager_${run}`, ['incidents.view', 'incidents.triage']);
    await bench.createRole(h, `viewer_${run}`, ['incidents.view']);
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    d1Triager = await bench.createStaff(h, 'triager', { role: `triager_${run}`, orgUnitId: d1 });
    d1Viewer = await bench.createStaff(h, 'viewer', { role: `viewer_${run}`, orgUnitId: d1 });
    nurse = await bench.createStaff(h, 'nurse', { role: 'reporter', orgUnitId: d1 });
    nurse2 = await bench.createStaff(h, 'nurse2', { role: 'reporter', orgUnitId: d1 });
    otherQuality = await bench.createStaff(other, 'quality', { role: 'quality_officer', orgUnitId: null });
    a = await report(nurse, h, d1, c1);
    b = await report(nurse2, h, d1, c1, { description: `Saw a patient fall near bed 4 ${run}.` });
    anon = await report(nurse2, h, d1, c1, { anonymous: true, description: `Fall at bed 4, reported without my name ${run}.` });
    const o1 = await bench.createUnit(other, 'department', 'O1', null);
    theirs = await report(otherQuality, other, o1, Object.values(other.categories)[0] as string);
  }, 180_000);

  afterAll(async () => {
    await bench?.close();
  });

  it('offers possible duplicates to those who may triage: same unit, same category, within 48 hours', async () => {
    const elsewhere = await report(nurse, h, d2, c1);
    const otherKind = await report(nurse, h, d1, c2);
    const late = await report(nurse, h, d1, c1, { occurredAt: new Date(Date.now() - 3 * 86_400_000).toISOString() });
    await http().get(`/incidents/${a.id}/duplicates/candidates`).expect(401);
    expect((await as(nurse).get(`/incidents/${a.id}/duplicates/candidates`).expect(403)).body).toEqual({ code: 'missing_permission', permission: 'incidents.triage' });
    await as(d1Viewer).get(`/incidents/${a.id}/duplicates/candidates`).expect(403);
    await as(otherQuality).get(`/incidents/${a.id}/duplicates/candidates`).expect(404);
    await as(quality).get('/incidents/not-a-uuid/duplicates/candidates').expect(404);
    const found = (await as(d1Triager).get(`/incidents/${a.id}/duplicates/candidates`).expect(200)).body as { items: { id: string; descriptionExcerpt: string; why: string[]; blocked: string | null }[]; withinHours: number };
    expect(found.items.find((i) => i.id === b.id)).toMatchObject({ why: ['same_unit', 'same_category', 'within_48h'], blocked: null, category: { id: c1 }, orgUnit: { id: d1 } });
    expect(found.withinHours).toBe(48);
    const ids = found.items.map((i) => i.id);
    expect(ids).toEqual(expect.arrayContaining([b.id, anon.id]));
    for (const id of [a.id, elsewhere.id, otherKind.id, late.id]) expect(ids).not.toContain(id);
    expect(JSON.stringify(found)).not.toContain(nurse2.name);
  });

  it('refuses without a session, without triage over the kept one, another hospital’s, and bad input', async () => {
    const body = { keptId: a.id, reason: `Same fall ${run}` };
    await http().post(`/incidents/${b.id}/duplicate`).send(body).expect(401);
    await http().post(`/incidents/${b.id}/duplicate/undo`).send({ reason: 'x' }).expect(401);
    expect((await mark(d1Viewer, b.id, body).expect(403)).body).toEqual({ code: 'missing_permission', permission: 'incidents.triage' });
    // Its own reporter does not even see the other report.
    await mark(nurse2, b.id, body).expect(404);
    // Another hospital's: not found, either way round.
    await mark(otherQuality, b.id, body).expect(404);
    await mark(quality, b.id, { keptId: theirs.id, reason: 'x' }).expect(404);
    await mark(quality, '00000000-0000-4000-8000-000000000000', body).expect(404);
    await mark(quality, 'nope', body).expect(404);
    await mark(quality, b.id, { keptId: a.id }).expect(400);
    await mark(quality, b.id, { keptId: a.id, reason: '' }).expect(400);
    await mark(quality, b.id, { keptId: 'INC-1', reason: 'x' }).expect(400);
    await mark(quality, b.id, { ...body, extra: true }).expect(400);
    expect((await mark(quality, b.id, { keptId: b.id, reason: 'x' }).expect(400)).body).toEqual({ code: 'same_incident' });
    // Nor by the status route.
    await as(quality).post(`/incidents/${b.id}/status`).send({ to: 'duplicate', note: 'x' }).expect(409);
  });

  it('marks a duplicate: linked, never folded; audited with the reason; its reporter told, nobody named to the other', async () => {
    const marked = (await mark(d1Triager, b.id, { keptId: a.id, reason: `Same fall as the earlier report ${run}` }).expect(200)).body;
    expect(marked).toMatchObject({ status: 'duplicate', duplicateOf: { id: a.id, reference: a.reference, status: 'new', closureSummary: null } });
    // The duplicate stays whole.
    expect(marked.description).toBe(`Saw a patient fall near bed 4 ${run}.`);

    // The kept one: "Also reported as", with the duplicate's own text; its
    // reporter only to one told reporters.
    const kept = (await as(quality).get(`/incidents/${a.id}`).expect(200)).body;
    expect(kept.duplicates).toEqual([
      expect.objectContaining({ id: b.id, reference: b.reference, description: `Saw a patient fall near bed 4 ${run}.`, reason: `Same fall as the earlier report ${run}`, canUndo: true, markedBy: { id: d1Triager.id, name: { en: d1Triager.name } }, reporterShown: true, reporter: { id: nurse2.id, name: { en: nurse2.name } } }),
    ]);
    const keptForTriager = (await as(d1Triager).get(`/incidents/${a.id}`).expect(200)).body;
    expect(keptForTriager.duplicates[0]).toMatchObject({ id: b.id, reporter: null, reporterShown: false });
    // The kept one's reporter sees no other report, nor its reporter.
    const keptForReporter = (await as(nurse).get(`/incidents/${a.id}`).expect(200)).body;
    expect(keptForReporter.duplicates).toEqual([]);
    expect(JSON.stringify(keptForReporter)).not.toContain(nurse2.name);

    // The duplicate's reporter keeps following it: the kept one's status,
    // which one it is, never why, nor who reported it.
    const own = (await as(nurse2).get(`/incidents/${b.id}`).expect(200)).body;
    expect(own).toMatchObject({ status: 'duplicate', access: 'reporter', duplicateOf: { reference: a.reference, status: 'new' } });
    const event = own.events.find((e: { kind: string }) => e.kind === 'marked_duplicate');
    expect(event.details).toEqual({ keptReference: a.reference });
    expect(JSON.stringify(own)).not.toContain('Same fall as the earlier report');
    expect(JSON.stringify(own)).not.toContain(`"${nurse.name}"`);
    const [told] = await bench.owner.db
      .select({ data: notifications.data })
      .from(notifications)
      .where(and(eq(notifications.userId, nurse2.id), eq(notifications.incidentId, b.id), sql`${notifications.kind}::text = 'status_changed'`));
    expect(told.data).toMatchObject({ change: 'duplicate', keptReference: a.reference });
    expect(JSON.stringify(told.data)).not.toContain(`"${nurse.name}"`);

    const [entry] = await bench.owner.db
      .select({ actorId: auditLog.actorId, changes: auditLog.changes })
      .from(auditLog)
      .where(and(eq(auditLog.entityId, b.id), eq(auditLog.action, 'incident_marked_duplicate')));
    expect(entry).toEqual({ actorId: d1Triager.id, changes: { from: 'new', keptId: a.id, keptReference: a.reference, reason: `Same fall as the earlier report ${run}` } });

    // In the list and its CSV, by the kept one's number.
    const csv = (await as(quality).get(`/incidents/export.csv?reference=${b.reference}`).expect(200)).text as string;
    expect(csv).toContain(`"${a.reference}"`);
  });

  it('shows an anonymous reporter, by their follow-up code, the kept incident’s status and nothing else', async () => {
    await mark(quality, anon.id, { keptId: a.id, reason: `Same fall ${run}` }).expect(200);
    const view = (await http().post(`/public/follow-up/${h.slug}`).set('X-Forwarded-For', '198.51.100.71').send({ code: anon.followUpCode }).expect(200)).body;
    expect(view.status).toBe('duplicate');
    expect(view.duplicateOf).toEqual({ status: 'new', closureSummary: null });
    expect(JSON.stringify(view)).not.toContain(`"${nurse.name}"`);
    expect(JSON.stringify(view)).not.toContain(a.id);
  });

  it('keeps chains, severe reports and unfinished work out', async () => {
    // A duplicate is not kept for another, and one kept for others is not a duplicate.
    const c = await report(nurse, h, d1, c1);
    expect((await mark(quality, c.id, { keptId: b.id, reason: 'x' }).expect(409)).body.code).toBe('kept_not_usable');
    expect((await mark(quality, a.id, { keptId: c.id, reason: 'x' }).expect(409)).body.code).toBe('has_duplicates');
    // The kept one cannot be set aside while reports point to it.
    expect((await as(quality).post(`/incidents/${a.id}/status`).send({ to: 'rejected', note: 'x' }).expect(409)).body.code).toBe('has_duplicates');
    // A death or a sentinel event is never the duplicate of a lesser one.
    const death = await report(nurse, h, d1, c1, { harmLevel: 'death' });
    expect((await mark(quality, death.id, { keptId: c.id, reason: 'x' }).expect(409)).body.code).toBe('duplicate_is_severe');
    const sentinel = await report(nurse, h, d1, c1);
    await as(quality).post(`/incidents/${sentinel.id}/triage`).send({ harmLevel: 'severe', isSentinel: true, ownerUnitId: d1 }).expect(200);
    expect((await mark(quality, sentinel.id, { keptId: c.id, reason: 'x' }).expect(409)).body.code).toBe('duplicate_is_severe');
    // But the lesser one may be the duplicate of the severe one.
    await mark(quality, c.id, { keptId: death.id, reason: 'x' }).expect(200);
    // Open actions first moved or closed.
    const withAction = await report(nurse, h, d1, c1);
    const page = (await as(quality).post(`/incidents/${withAction.id}/triage`).send({ harmLevel: 'none', isSentinel: false, ownerUnitId: d1 }).expect(200)).body;
    await as(quality).post(`/incidents/${withAction.id}/actions`).send({ revision: page.revision, title: { en: `Fix the rail ${run}` }, ownerId: quality.id, dueOn: '2099-01-01', strength: 'stronger' }).expect(201);
    expect((await mark(quality, withAction.id, { keptId: death.id, reason: 'x' }).expect(409)).body).toEqual({ code: 'has_open_actions', count: 1 });
    // An investigation too.
    const investigated = await report(nurse, h, d1, c1);
    await as(quality).post(`/incidents/${investigated.id}/triage`).send({ harmLevel: 'moderate', isSentinel: false, ownerUnitId: d1 }).expect(200);
    await as(quality).post('/investigations').send({ incidentIds: [investigated.id], title: { en: `Bed rails ${run}` }, leadId: quality.id }).expect(201);
    expect((await mark(quality, investigated.id, { keptId: death.id, reason: 'x' }).expect(409)).body.code).toBe('has_investigation');
    // A stale revision.
    const fresh = await report(nurse, h, d1, c1);
    expect((await mark(quality, fresh.id, { keptId: a.id, reason: 'x', revision: 99 }).expect(409)).body.code).toBe('stale_incident');
  });

  it('undoes, with a reason, until the kept one is closed; audited', async () => {
    await as(d1Viewer).post(`/incidents/${b.id}/duplicate/undo`).send({ reason: 'x' }).expect(403);
    await as(otherQuality).post(`/incidents/${b.id}/duplicate/undo`).send({ reason: 'x' }).expect(404);
    await as(quality).post(`/incidents/${b.id}/duplicate/undo`).send({}).expect(400);
    expect((await as(quality).post(`/incidents/${a.id}/duplicate/undo`).send({ reason: 'x' }).expect(409)).body.code).toBe('not_duplicate');
    const undone = (await as(d1Triager).post(`/incidents/${b.id}/duplicate/undo`).send({ reason: `Different patients after all ${run}` }).expect(200)).body;
    expect(undone).toMatchObject({ status: 'new', duplicateOf: null });
    const [entry] = await bench.owner.db
      .select({ changes: auditLog.changes })
      .from(auditLog)
      .where(and(eq(auditLog.entityId, b.id), eq(auditLog.action, 'incident_duplicate_undone')));
    expect(entry.changes).toEqual({ to: 'new', keptId: a.id, keptReference: a.reference, reason: `Different patients after all ${run}` });

    // Marked again, then the kept one closed: no undo after that.
    await mark(quality, b.id, { keptId: a.id, reason: 'x' }).expect(200);
    await as(quality).post(`/incidents/${a.id}/triage`).send({ harmLevel: 'none', isSentinel: false, ownerUnitId: d1 }).expect(200);
    await as(quality).post(`/incidents/${a.id}/status`).send({ to: 'closed', note: `Rail fixed; thank you for reporting ${run}` }).expect(200);
    expect((await as(quality).post(`/incidents/${b.id}/duplicate/undo`).send({ reason: 'x' }).expect(409)).body.code).toBe('kept_closed');
    // Nor is anything newly joined to it; the candidates say so beforehand.
    const late = await report(nurse2, h, d1, c1);
    const offered = (await as(quality).get(`/incidents/${late.id}/duplicates/candidates`).expect(200)).body.items as { id: string; blocked: string | null }[];
    expect(offered.find((i) => i.id === a.id)!.blocked).toBe('kept_closed');
    expect((await mark(quality, late.id, { keptId: a.id, reason: 'x' }).expect(409)).body.code).toBe('kept_closed');
    expect((await as(quality).get(`/incidents/${a.id}`).expect(200)).body.duplicates[0].canUndo).toBe(false);
    // Its reporter now reads the kept one's closing words.
    const own = (await as(nurse2).get(`/incidents/${b.id}`).expect(200)).body;
    expect(own.duplicateOf).toMatchObject({ status: 'closed', closureSummary: `Rail fixed; thank you for reporting ${run}` });
  });

  it('counts the event once, duplicates beside it, and time to report from the earliest report', async () => {
    // The dashboard's month so far (the hospital's clock is UTC here).
    const month = new Date().toISOString().slice(0, 7);
    const measures = (await as(quality).get(`/reports/measures?from=${month}&to=${month}`).expect(200)).body.measures as { code: string; current: { value: number; details: { duplicates: number } } }[];
    const reported = measures.find((m) => m.code === 'incidents.reported')!.current;
    const all = await bench.owner.db.select({ status: incidents.status }).from(incidents).where(eq(incidents.tenantId, h.id));
    const duplicates = all.filter((i) => i.status === 'duplicate').length;
    expect(duplicates).toBeGreaterThanOrEqual(3);
    expect(reported.value).toBe(all.length - duplicates);
    expect(reported.details.duplicates).toBe(duplicates);
    // The reports' breakdown, as packs and their CSV take it.
    const byType = (await as(quality).get(`/reports/incidents?by=type&from=${month}&to=${month}`).expect(200)).body;
    expect(byType).toMatchObject({ total: all.length - duplicates, duplicates });

    // The duplicate reported first, in 30 seconds; the kept one later, in 15 minutes.
    const first = await report(nurse2, h, d2, c2);
    const kept = await report(nurse, h, d2, c2);
    const now = Date.now();
    await bench.owner.db.update(incidents).set({ reportedAt: new Date(now - 120_000), reportStartedAt: new Date(now - 150_000) }).where(eq(incidents.id, first.id));
    await bench.owner.db.update(incidents).set({ reportedAt: new Date(now - 60_000), reportStartedAt: new Date(now - 960_000) }).where(eq(incidents.id, kept.id));
    await mark(quality, first.id, { keptId: kept.id, reason: 'x' }).expect(200);
    const figures = await bench.app.get(TenantDb).withTenant(h.id, (tx) =>
      incidentFigures(tx, { units: null, from: new Date(now - 3_600_000), until: new Date(now + 60_000), at: new Date(), where: inArray(incidents.id, [first.id, kept.id]) }),
    );
    const f = figures.get(ORGANIZATION_KEY)!;
    expect(f).toMatchObject({ reported: 1, duplicates: 1, medianSeconds: 30, withStartTime: 1 });
  });

  it('keeps each hospital apart in the database too', async () => {
    // The application role cannot point one hospital's report at another's.
    await expect(
      bench.app.get(TenantDb).withTenant(h.id, (tx) =>
        tx.update(incidents).set({ status: 'duplicate', duplicateOf: theirs.id, duplicateMarkedAt: new Date() }).where(eq(incidents.id, a.id)),
      ),
    ).rejects.toThrow();
    // Nor make a chain behind the API's back.
    const [x] = await bench.owner.db.select({ id: incidents.id }).from(incidents).where(and(eq(incidents.tenantId, h.id), eq(incidents.status, 'new'))).limit(1);
    await expect(
      bench.app.get(TenantDb).withTenant(h.id, (tx) => tx.update(incidents).set({ status: 'duplicate', duplicateOf: b.id, duplicateMarkedAt: new Date() }).where(eq(incidents.id, x.id))),
    ).rejects.toThrow();
  });
});
