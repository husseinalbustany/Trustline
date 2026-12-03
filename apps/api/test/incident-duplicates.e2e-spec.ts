import '../src/env.js';
import { randomBytes } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { auditLog, incidents, notifications, tenants } from '../src/database/schema.js';
import { dayOf, shiftDay, startOfDay } from '../src/i18n/time-zones.js';
import { InvestigationCheck } from '../src/investigations/investigation-check.service.js';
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
    // No deadline while it is a duplicate, in its detail or the list.
    expect(marked).toMatchObject({ triageDueAt: null, closeDueAt: null, overdue: null });
    const listed = (await as(quality).get(`/incidents?reference=${b.reference}`).expect(200)).body.items[0];
    expect(listed).toMatchObject({ status: 'duplicate', triageDueAt: null, closeDueAt: null, overdue: null });
    // The duplicate stays whole.
    expect(marked.description).toBe(`Saw a patient fall near bed 4 ${run}.`);

    // The kept one: "Also reported as", with the duplicate's own text; its
    // reporter only to one told reporters.
    const kept = (await as(quality).get(`/incidents/${a.id}`).expect(200)).body;
    expect(kept.duplicates).toEqual([
      expect.objectContaining({ id: b.id, reference: b.reference, description: `Saw a patient fall near bed 4 ${run}.`, reason: `Same fall as the earlier report ${run}`, canUndo: true, markedBy: { id: d1Triager.id, name: { en: d1Triager.name } }, reporterShown: true, reporter: { id: nurse2.id, name: { en: nurse2.name } } }),
    ]);
    const keptForTriager = (await as(d1Triager).get(`/incidents/${a.id}`).expect(200)).body;
    // L3 (security review 33): not the reason either, which may name its reporter, nor on the duplicate's timeline.
    expect(keptForTriager.duplicates[0]).toMatchObject({ id: b.id, reporter: null, reporterShown: false, reason: null, canUndo: true });
    const dupForTriager = (await as(d1Triager).get(`/incidents/${b.id}`).expect(200)).body;
    expect(dupForTriager.events.find((e: { kind: string }) => e.kind === 'marked_duplicate').details).toMatchObject({ note: null, keptReference: a.reference });
    expect(JSON.stringify(dupForTriager)).not.toContain('Same fall as the earlier report');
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
    // B1 (quality review 9): on the kept record too, its timeline and its audit trail.
    const joinedStep = kept.events.find((e: { kind: string }) => e.kind === 'duplicate_joined');
    expect(joinedStep).toMatchObject({ actor: { id: d1Triager.id }, details: { note: `Same fall as the earlier report ${run}`, duplicateId: b.id, duplicateReference: b.reference } });
    const forTriager = keptForTriager.events.find((e: { kind: string }) => e.kind === 'duplicate_joined');
    expect(forTriager.details).toMatchObject({ note: null, duplicateReference: b.reference });
    expect(keptForReporter.events.map((e: { kind: string }) => e.kind)).not.toContain('duplicate_joined');
    const [joinedEntry] = await bench.owner.db
      .select({ actorId: auditLog.actorId, changes: auditLog.changes })
      .from(auditLog)
      .where(and(eq(auditLog.entityId, a.id), eq(auditLog.action, 'incident_duplicate_joined')));
    expect(joinedEntry).toEqual({ actorId: d1Triager.id, changes: { duplicateId: b.id, duplicateReference: b.reference, reason: `Same fall as the earlier report ${run}` } });
    expect(kept.revision).toBeGreaterThan(1);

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
    // L1 (security review 33): nor the kept one's number, in its timeline either.
    expect(JSON.stringify(view)).not.toContain(a.reference);
    const step = view.events.find((e: { kind: string }) => e.kind === 'marked_duplicate');
    expect(step).toBeDefined();
    expect(step.details).toBeNull();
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
    // And separated again, on the kept record.
    const separated = await bench.owner.db
      .select({ changes: auditLog.changes })
      .from(auditLog)
      .where(and(eq(auditLog.entityId, a.id), eq(auditLog.action, 'incident_duplicate_separated')));
    expect(separated.map((x) => x.changes)).toContainEqual({ duplicateId: b.id, duplicateReference: b.reference, reason: `Different patients after all ${run}` });
    const keptAfter = (await as(quality).get(`/incidents/${a.id}`).expect(200)).body;
    expect(keptAfter.events.find((e: { kind: string }) => e.kind === 'duplicate_separated').details).toMatchObject({ duplicateReference: b.reference, note: `Different patients after all ${run}` });

    // Marked again, then the kept one closed: no undo after that.
    await mark(quality, b.id, { keptId: a.id, reason: 'x' }).expect(200);
    await as(quality).post(`/incidents/${a.id}/triage`).send({ harmLevel: 'none', isSentinel: false, ownerUnitId: d1 }).expect(200);
    await as(quality).post(`/incidents/${a.id}/status`).send({ to: 'closed', note: `Rail fixed; thank you for reporting ${run}` }).expect(200);
    expect((await as(quality).post(`/incidents/${b.id}/duplicate/undo`).send({ reason: 'x' }).expect(409)).body.code).toBe('kept_closed');
    // A late report of the closed event may still be joined to it (quality
    // review 9, decision 3); its reporter reads the closing words at once,
    // and it cannot be separated again.
    const late = await report(nurse2, h, d1, c1);
    const offered = (await as(quality).get(`/incidents/${late.id}/duplicates/candidates`).expect(200)).body.items as { id: string; blocked: string | null }[];
    expect(offered.find((i) => i.id === a.id)!.blocked).toBeNull();
    await mark(quality, late.id, { keptId: a.id, reason: 'Found later on a chart audit' }).expect(200);
    expect((await as(nurse2).get(`/incidents/${late.id}`).expect(200)).body.duplicateOf).toMatchObject({ status: 'closed', closureSummary: `Rail fixed; thank you for reporting ${run}` });
    expect((await as(quality).post(`/incidents/${late.id}/duplicate/undo`).send({ reason: 'x' }).expect(409)).body.code).toBe('kept_closed');
    expect((await as(quality).get(`/incidents/${a.id}`).expect(200)).body.duplicates.every((d: { canUndo: boolean }) => !d.canUndo)).toBe(true);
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
    // Each report's own form time counts (quality review 9, decision 2): 30 seconds and 15 minutes.
    expect(f).toMatchObject({ reported: 1, duplicates: 1, medianSeconds: 465, withStartTime: 2, quick: 1 });
    // The marking is the duplicate's triage decision (decision 4): on time here;
    // the kept one, untriaged and within its deadline, is pending.
    expect(f).toMatchObject({ triageMeasured: 1, triageOnTime: 1, triagePending: 1 });
    // A report left untriaged past its deadline stays late when marked.
    const overdue = await report(nurse2, h, d2, c2);
    await bench.owner.db.update(incidents).set({ triageDueAt: new Date(now - 60_000) }).where(eq(incidents.id, overdue.id));
    await mark(quality, overdue.id, { keptId: kept.id, reason: 'x' }).expect(200);
    const late = (
      await bench.app.get(TenantDb).withTenant(h.id, (tx) =>
        incidentFigures(tx, { units: null, from: new Date(now - 3_600_000), until: new Date(Date.now() + 60_000), at: new Date(), where: inArray(incidents.id, [overdue.id]) }),
      )
    ).get(ORGANIZATION_KEY)!;
    expect(late).toMatchObject({ reported: 0, duplicates: 1, triageMeasured: 1, triageOnTime: 0 });
  });

  it('keeps each hospital apart in the database too', async () => {
    // The application role cannot point one hospital's report at another's:
    // a fresh report, which nothing points to, so that only the foreign key
    // can refuse it (security review 33, L4).
    const fresh = await report(nurse, h, d1, c1);
    const refused = await bench.app
      .get(TenantDb)
      .withTenant(h.id, (tx) => tx.update(incidents).set({ status: 'duplicate', duplicateOf: theirs.id, duplicateMarkedAt: new Date() }).where(eq(incidents.id, fresh.id)))
      .then(() => null, (error: { cause?: { constraint?: string }; constraint?: string }) => error.cause?.constraint ?? error.constraint);
    expect(refused).toBe('incidents_duplicate_of_fk');
    // Nor make a chain behind the API's back.
    const [x] = await bench.owner.db.select({ id: incidents.id }).from(incidents).where(and(eq(incidents.tenantId, h.id), eq(incidents.status, 'new'))).limit(1);
    await expect(
      bench.app.get(TenantDb).withTenant(h.id, (tx) => tx.update(incidents).set({ status: 'duplicate', duplicateOf: b.id, duplicateMarkedAt: new Date() }).where(eq(incidents.id, x.id))),
    ).rejects.toThrow();
    // Nor written so from the start (decision 4: the guard on INSERT too).
    const [row] = await bench.owner.db.select().from(incidents).where(eq(incidents.id, fresh.id));
    const { id: _id, reference: _ref, ...copy } = row;
    const inserted = await bench.app
      .get(TenantDb)
      .withTenant(h.id, (tx) =>
        tx.insert(incidents).values({ ...copy, reference: `INC-2026-9${run.slice(0, 4)}`, status: 'duplicate', duplicateOf: b.id, duplicateMarkedAt: new Date() }),
      )
      .then(() => null, (error: { cause?: { constraint?: string }; constraint?: string }) => error.cause?.constraint ?? error.constraint);
    expect(inserted).toBe('incidents_duplicate_kept_is_not_one');
  });

  describe('security review 33', () => {
    let d2Triager: Staff;
    let d1Only: Staff;

    beforeAll(async () => {
      await bench.createRole(h, `triager2_${run}`, ['incidents.view', 'incidents.triage', 'incidents.report']);
      d2Triager = await bench.createStaff(h, 't2', { role: `triager2_${run}`, orgUnitId: d2 });
      d1Only = await bench.createStaff(h, 't1only', { role: `triager2_${run}`, orgUnitId: d1 });
    });

    it('H1: marking takes triage over both incidents; undo takes triage over either, the duplicate’s own triagers always', async () => {
      // A D1 incident assigned to a D2 triager: they see it, and may not close it this way.
      const x = await report(quality, h, d1, c1, { harmLevel: 'moderate' });
      await as(quality).post(`/incidents/${x.id}/triage`).send({ harmLevel: 'moderate', isSentinel: false, ownerUnitId: d1, assignedTo: d2Triager.id }).expect(200);
      const y = await report(quality, h, d2, c1, { harmLevel: 'moderate' });
      expect((await mark(d2Triager, x.id, { keptId: y.id, reason: 'x' }).expect(403)).body).toEqual({ code: 'outside_scope' });
      // Nor one they reported in D1.
      const own = await report(d2Triager, h, d1, c1);
      expect((await mark(d2Triager, own.id, { keptId: y.id, reason: 'x' }).expect(403)).body).toEqual({ code: 'outside_scope' });
      // The other way round too: a D1 triager cannot join to a D2 incident (which they do not even see).
      await mark(d1Only, x.id, { keptId: y.id, reason: 'x' }).expect(404);

      // Marked by one who triages both; each unit's triager may undo.
      await mark(quality, x.id, { keptId: y.id, reason: 'x' }).expect(200);
      const seen = (await as(d1Only).get(`/incidents/${x.id}`).expect(200)).body;
      expect(seen).toMatchObject({ status: 'duplicate', canUndoDuplicate: true });
      await as(d1Only).post(`/incidents/${x.id}/duplicate/undo`).send({ reason: 'Not the same' }).expect(200);
      await mark(quality, x.id, { keptId: y.id, reason: 'x' }).expect(200);
      const kept = (await as(d2Triager).get(`/incidents/${y.id}`).expect(200)).body;
      expect(kept.duplicates.find((d: { id: string }) => d.id === x.id)).toMatchObject({ canUndo: true });
      await as(d2Triager).post(`/incidents/${x.id}/duplicate/undo`).send({ reason: 'Not the same' }).expect(200);
      // One who triages neither: refused.
      await mark(quality, x.id, { keptId: y.id, reason: 'x' }).expect(200);
      expect((await as(d1Viewer).post(`/incidents/${x.id}/duplicate/undo`).send({ reason: 'x' }).expect(403)).body.code).toBe('missing_permission');
    });

    it('H2 and M1: the kept incident must be at least as severe, by what staff graded, never a public sender’s claim', async () => {
      await http().put('/settings/reporting').set('Cookie', h.cookie).send({ publicReporting: true }).expect(200);
      const death = await report(quality, h, d1, c1, { harmLevel: 'death' });
      const description = `Public ${run} ${randomBytes(3).toString('hex')}`;
      await http()
        .post(`/public/reporting/${h.slug}`)
        .set('X-Forwarded-For', '198.51.100.91')
        .send({ type: 'incident', categoryId: c1, orgUnitId: d1, occurredAt: new Date(Date.now() - 3_600_000).toISOString(), description, harmLevel: 'death' })
        .expect(201);
      const [p] = await bench.owner.db.select({ id: incidents.id }).from(incidents).where(and(eq(incidents.tenantId, h.id), eq(incidents.description, description)));
      // The reviewer's proof: the public report's own claim of a death does not make it severe enough.
      expect((await mark(quality, death.id, { keptId: p.id, reason: 'same' }).expect(409)).body.code).toBe('duplicate_is_severe');
      // Once a triager has graded it a death, it may be kept; and then it takes two people to close.
      await as(quality).post(`/incidents/${p.id}/triage`).send({ harmLevel: 'death', isSentinel: false, ownerUnitId: d1 }).expect(200);
      await mark(quality, death.id, { keptId: p.id, reason: 'same' }).expect(200);
      const [weight] = await bench.owner.db.select({ signOffNeeded: incidents.signOffNeeded }).from(incidents).where(eq(incidents.id, p.id));
      expect(weight.signOffNeeded).toBe(true);
      // Not triaged down below the death joined to it.
      expect((await as(quality).post(`/incidents/${p.id}/triage`).send({ harmLevel: 'none', isSentinel: false, ownerUnitId: d1 }).expect(409)).body.code).toBe('duplicates_more_severe');
      const after = (await as(quality).post(`/incidents/${p.id}/status`).send({ to: 'closed', note: 'done' }).expect(409)).body;
      expect(after.code).toBe('sign_off_required');

      // M1: a severe report is not the duplicate of a lesser one either.
      const severe = await report(quality, h, d1, c1, { harmLevel: 'severe' });
      const minor = await report(quality, h, d1, c1, { harmLevel: 'mild' });
      expect((await mark(quality, severe.id, { keptId: minor.id, reason: 'x' }).expect(409)).body.code).toBe('duplicate_is_severe');
      await mark(quality, minor.id, { keptId: severe.id, reason: 'x' }).expect(200);
      // A sentinel report only to a sentinel event.
      const flagged = await report(quality, h, d1, c1, { harmLevel: 'severe' });
      await as(quality).post(`/incidents/${flagged.id}/triage`).send({ harmLevel: 'severe', isSentinel: true, ownerUnitId: d1 }).expect(200);
      const plain = await report(quality, h, d1, c1, { harmLevel: 'severe' });
      expect((await mark(quality, flagged.id, { keptId: plain.id, reason: 'x' }).expect(409)).body.code).toBe('duplicate_is_severe');
    });

    it('keeps a sentinel memory while a sentinel report is joined, and leaves a sentinel duplicate out of alerts and the pack’s overdue list', async () => {
      const quality2 = await bench.createStaff(h, 'quality2', { role: 'quality_officer', orgUnitId: null });
      const [{ timeZone }] = await bench.owner.db.select({ timeZone: tenants.timeZone }).from(tenants).where(eq(tenants.id, h.id));
      const thisMonth = `${dayOf(new Date(), timeZone).slice(0, 7)}-01`;
      const lastMonth = `${shiftDay(thisMonth, -1).slice(0, 7)}-01`;
      // Kept and duplicate both sentinel events; and one alike, not a duplicate, to show what is left out.
      const sentinel = async () => {
        const r = await report(quality, h, d1, c1, { harmLevel: 'severe' });
        await as(quality).post(`/incidents/${r.id}/triage`).send({ harmLevel: 'severe', isSentinel: true, ownerUnitId: d1 }).expect(200);
        return r;
      };
      const kept = await sentinel();
      const duplicate = await sentinel();
      const alike = await sentinel();
      await mark(quality, duplicate.id, { keptId: kept.id, reason: 'x' }).expect(200);

      // The kept one's flag taken off at triage (its memory stays), then the
      // memory's release refused while the sentinel duplicate is joined.
      const off = (await as(quality).post(`/incidents/${kept.id}/triage`).send({ harmLevel: 'severe', isSentinel: false, ownerUnitId: d1 }).expect(200)).body;
      expect((await as(quality2).post(`/incidents/${kept.id}/sentinel-release`).send({ reason: 'Not a sentinel event after all', revision: off.revision }).expect(409)).body.code).toBe('duplicates_more_severe');
      // Undone, it may be released.
      await as(quality).post(`/incidents/${duplicate.id}/duplicate/undo`).send({ reason: 'x' }).expect(200);
      const fresh = (await as(quality).get(`/incidents/${kept.id}`).expect(200)).body;
      await as(quality2).post(`/incidents/${kept.id}/sentinel-release`).send({ reason: 'Not a sentinel event after all', revision: fresh.revision }).expect(200);

      // L2: joined to a sentinel event that stays one.
      const other = await sentinel();
      await mark(quality, duplicate.id, { keptId: other.id, reason: 'x' }).expect(200);
      // Reported last month, past its deadlines; untracked by any investigation.
      const reportedAt = startOfDay(shiftDay(thisMonth, -10), timeZone);
      const closeDueAt = startOfDay(shiftDay(thisMonth, -2), timeZone);
      for (const id of [duplicate.id, alike.id]) {
        await bench.owner.db.transaction(async (tx) => {
          await tx.execute(sql`set local session_replication_role = replica`);
          await tx.update(incidents).set({ reportedAt, occurredAt: new Date(reportedAt.getTime() - 3_600_000), closeDueAt }).where(eq(incidents.id, id));
        });
      }
      await bench.app.get(InvestigationCheck, { strict: false }).run(new Date(), [h.id]);
      const alerted = async (incidentId: string) =>
        (
          await bench.owner.db
            .select({ kind: notifications.kind })
            .from(notifications)
            .where(and(eq(notifications.incidentId, incidentId), sql`${notifications.kind}::text = 'sentinel_without_investigation'`))
        ).length;
      expect(await alerted(alike.id)).toBeGreaterThan(0);
      expect(await alerted(duplicate.id)).toBe(0);
      const listed = (await as(quality).get('/investigations/sentinel-events').expect(200)).body.items as { incident: { id: string } }[];
      expect(listed.map((x) => x.incident.id)).toContain(alike.id);
      expect(listed.map((x) => x.incident.id)).not.toContain(duplicate.id);
      const pack = (await as(quality).post('/reports/packs').send({ kind: 'monthly_quality', month: lastMonth.slice(0, 7) }).expect(201)).body;
      const overdue = (pack.content.incidents.overdue as { reference: string }[]).map((o) => o.reference);
      expect(overdue).toContain(alike.reference);
      expect(overdue).not.toContain(duplicate.reference);
      const unapproved = JSON.stringify(pack.content.investigations ?? {});
      expect(unapproved).toContain(alike.reference);
      expect(unapproved).not.toContain(duplicate.reference);
    });

    it('B1 (quality review 9): a second signature carried over to the kept record is audited there, naming its cause', async () => {
      const kept = await report(quality, h, d1, c1, { harmLevel: 'death' });
      // As if stored before the need was remembered: the carry-over is then the one change.
      await bench.owner.db.transaction(async (tx) => {
        await tx.execute(sql`set local session_replication_role = replica`);
        await tx.update(incidents).set({ signOffNeeded: false }).where(eq(incidents.id, kept.id));
      });
      const death = await report(quality, h, d1, c1, { harmLevel: 'death' });
      const before = (await as(quality).get(`/incidents/${kept.id}`).expect(200)).body.revision as number;
      await mark(quality, death.id, { keptId: kept.id, reason: 'Same death' }).expect(200);
      const [row] = await bench.owner.db.select({ signOffNeeded: incidents.signOffNeeded, revision: incidents.revision }).from(incidents).where(eq(incidents.id, kept.id));
      expect(row).toEqual({ signOffNeeded: true, revision: before + 1 });
      const [carried] = await bench.owner.db
        .select({ actorId: auditLog.actorId, changes: auditLog.changes })
        .from(auditLog)
        .where(and(eq(auditLog.entityId, kept.id), eq(auditLog.action, 'incident_sign_off_carried_over')));
      expect(carried).toEqual({ actorId: quality.id, changes: { duplicateId: death.id, duplicateReference: death.reference } });
      const step = (await as(quality).get(`/incidents/${kept.id}`).expect(200)).body.events.find((e: { kind: string }) => e.kind === 'duplicate_joined');
      expect(step.details).toMatchObject({ duplicateReference: death.reference, signOffCarriedOver: true });
    });
  });
});
