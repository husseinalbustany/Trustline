import '../src/env.js';
import { randomBytes, randomUUID } from 'node:crypto';
import { and, desc, eq, sql } from 'drizzle-orm';
import { auditLog } from '../src/database/schema.js';
import { dayOf, shiftDay } from '../src/i18n/time-zones.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * The actions module (docs/specs/actions.md, "The actions module" and
 * "Incidents"): the tracker across every source, standalone actions, an
 * action's page and changes, and actions on incidents, which work under the
 * incidents module.
 */
describe('actions: the tracker and actions on incidents', () => {
  const run = randomBytes(4).toString('hex');
  const password = `hospital-pass-${run}`;
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let other: Hospital;
  let d1: string;
  let d2: string;
  let quality: Staff;
  let d1Manager: Staff;
  let d2Manager: Staff;
  let d1Person: Staff;
  let reporter: Staff;
  let otherQuality: Staff;
  let today: string;

  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
    patch: (url: string) => http().patch(url).set('Cookie', who.cookie),
  });
  const standalone = (extra: Record<string, unknown> = {}) => ({
    title: { en: `Label the fridges ${run}` },
    ownerId: d1Person.id,
    orgUnitId: d1,
    dueOn: shiftDay(today, 10),
    strength: 'intermediate',
    ...extra,
  });

  beforeAll(async () => {
    bench = await testBench('act', run);
    h = await bench.createHospital('main');
    other = await bench.createHospital('other');
    const facility = await bench.createUnit(h, 'facility', 'F', null);
    d1 = await bench.createUnit(h, 'department', 'D1', facility);
    d2 = await bench.createUnit(h, 'department', 'D2', facility);
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    d1Manager = await bench.createStaff(h, 'd1manager', { role: 'department_manager', orgUnitId: d1 });
    d2Manager = await bench.createStaff(h, 'd2manager', { role: 'department_manager', orgUnitId: d2 });
    d1Person = await bench.createStaff(h, 'd1person', { role: 'reporter', orgUnitId: null });
    reporter = await bench.createStaff(h, 'reporter', { role: 'reporter', orgUnitId: null });
    otherQuality = await bench.createStaff(other, 'otherquality', { role: 'quality_officer', orgUnitId: null });
    for (const [who, unit] of [[d1Manager, d1], [d2Manager, d2], [d1Person, d1]] as const) {
      await http().patch(`/users/${who.id}`).set('Cookie', h.cookie).send({ orgUnitId: unit }).expect(200);
    }
    today = dayOf(new Date(), (await as(quality).get('/auth/me').expect(200)).body.tenant.timeZone);
  }, 120_000);

  afterAll(() => bench.close());

  it('answers 401 without a session, 403 without the right, 400 for what it does not take, 404 for another client’s', async () => {
    for (const url of ['/actions', '/actions/counts', '/actions/export', `/actions/${randomUUID()}`]) await http().get(url).expect(401);
    await http().post('/actions').send(standalone()).expect(401);
    expect((await as(reporter).post('/actions').send(standalone()).expect(403)).body.code).toBe('missing_permission');
    // A manager of D2 makes nothing in D1.
    await as(d2Manager).post('/actions').send(standalone()).expect(403);
    await as(quality).post('/actions').send({ ...standalone(), extra: 1 }).expect(400);
    await as(quality).post('/actions').send({ ...standalone(), strength: 'strongest' }).expect(400);
    await as(quality).get('/actions?state=late').expect(400);
    const made = (await as(quality).post('/actions').send(standalone()).expect(201)).body;
    await as(otherQuality).get(`/actions/${made.id}`).expect(404);
    await as(otherQuality).post(`/actions/${made.id}/complete`).send({ revision: made.revision, note: 'x' }).expect(404);
    await as(quality).get('/actions/not-an-id').expect(404);
  });

  it('makes a standalone action, read by its owner and its unit’s managers only, and takes it through its life', async () => {
    let a = (await as(quality).post('/actions').send(standalone({ title: { en: `Standalone ${run}` }, strength: 'stronger' })).expect(201)).body;
    expect(a).toMatchObject({ sourceType: 'standalone', source: null, ownerId: d1Person.id, orgUnitId: d1, status: 'open', strength: 'stronger' });
    expect(a.reference).toMatch(/^ACT-\d{4}-\d{5}$/);
    // Read by its owner, a manager of D1 and the quality officer; not by D2's.
    for (const who of [d1Person, d1Manager, quality]) expect((await as(who).get(`/actions?q=${encodeURIComponent(`Standalone ${run}`)}`).expect(200)).body.total).toBe(1);
    expect((await as(d2Manager).get(`/actions?q=${encodeURIComponent(`Standalone ${run}`)}`).expect(200)).body.total).toBe(0);
    await as(d2Manager).get(`/actions/${a.id}`).expect(404);
    expect((await as(d1Person).get(`/actions/${a.id}`).expect(200)).body).toMatchObject({ editable: 'progress', moves: ['edit', 'complete'] });
    // Its owner moves the due day, with a reason.
    expect((await as(d1Person).patch(`/actions/${a.id}`).send({ revision: a.revision, dueOn: shiftDay(today, 20) }).expect(400)).body.code).toBe('reason_required');
    a = (await as(d1Person).patch(`/actions/${a.id}`).send({ revision: a.revision, dueOn: shiftDay(today, 20), reason: 'Waiting for labels' }).expect(200)).body;
    expect(a).toMatchObject({ dueOn: shiftDay(today, 20), dueMoved: true });
    // A manager reassigns it.
    a = (await as(d1Manager).patch(`/actions/${a.id}`).send({ revision: a.revision, ownerId: d1Manager.id }).expect(200)).body;
    expect(a.ownerId).toBe(d1Manager.id);
    a = (await as(d1Manager).patch(`/actions/${a.id}`).send({ revision: a.revision, ownerId: d1Person.id }).expect(200)).body;
    a = (await as(d1Person).post(`/actions/${a.id}/complete`).send({ revision: a.revision, note: 'Labelled all six' }).expect(200)).body;
    expect(a).toMatchObject({ status: 'completed', awaitingCheck: true });
    // Its effectiveness: never its owner's.
    await as(d1Person).post(`/actions/${a.id}/verify`).send({ revision: a.revision, outcome: 'effective' }).expect(403);
    a = (await as(d1Manager).post(`/actions/${a.id}/verify`).send({ revision: a.revision, outcome: 'effective' }).expect(200)).body;
    expect(a).toMatchObject({ status: 'verified', effectiveness: 'effective' });
    expect(a.events.map((e: { kind: string }) => e.kind)).toEqual(['created', 'due_changed', 'updated', 'updated', 'completed', 'verified']);
    // Verified, its owner no longer reads it in the tracker.
    await as(d1Person).get(`/actions/${a.id}`).expect(404);
  });

  it('filters by view, source, state, strength and moved due days, counts its tabs, and exports a CSV audited without the search text', async () => {
    const late = (await as(quality).post('/actions').send(standalone({ title: { en: `Late ${run}` }, strength: 'weaker' })).expect(201)).body;
    await bench.owner.db.transaction(async (tx) => {
      await tx.execute(sql`set local session_replication_role = replica`);
      await tx.execute(sql`update actions set due_on = ${shiftDay(today, -3)}::date, original_due_on = ${shiftDay(today, -3)}::date where id = ${late.id}`);
    });
    const ids = async (who: Staff, query: string) => (await as(who).get(`/actions?${query}`).expect(200)).body.items.map((i: { id: string }) => i.id);
    expect(await ids(quality, 'state=overdue')).toContain(late.id);
    expect(await ids(quality, 'state=due_soon')).not.toContain(late.id);
    expect(await ids(quality, 'strength=weaker&source=standalone')).toContain(late.id);
    expect(await ids(quality, 'source=incident')).not.toContain(late.id);
    expect(await ids(d1Person, 'view=mine')).toContain(late.id);
    expect(await ids(d1Manager, 'view=unit')).toContain(late.id);
    expect(await ids(d2Manager, 'view=unit')).not.toContain(late.id);
    expect(await ids(quality, `orgUnitId=${d1}`)).toContain(late.id);
    expect(await ids(quality, 'dueMoved=true')).not.toContain(late.id);
    const list = (await as(quality).get('/actions?state=overdue').expect(200)).body;
    expect(list.items[0]).toMatchObject({ id: late.id, overdue: true, source: null });
    expect(list.people[d1Person.id]).toBeDefined();
    const counts = (await as(d1Person).get('/actions/counts').expect(200)).body;
    expect(counts.views.mine).toBeGreaterThanOrEqual(1);
    expect(counts.states.overdue).toBeGreaterThanOrEqual(1);

    const file = await as(quality).get(`/actions/export?q=${encodeURIComponent(`Late ${run}`)}`).expect(200);
    expect(file.headers['content-type']).toContain('text/csv');
    expect(file.headers['content-disposition']).toMatch(/^attachment; filename="actions-\d{4}-\d{2}-\d{2}\.csv"$/);
    expect(file.text.startsWith('﻿"Reference","Title","Source"')).toBe(true);
    expect(file.text).toContain(`"${late.reference}","Late ${run}","Improvement idea"`);
    expect(file.text).toContain('"Weaker","Open","Yes"');
    const [entry] = await bench.owner.db
      .select({ changes: auditLog.changes })
      .from(auditLog)
      .where(and(eq(auditLog.tenantId, h.id), eq(auditLog.action, 'actions_exported')))
      .orderBy(desc(auditLog.occurredAt));
    expect(entry.changes).toMatchObject({ rows: 1, filters: { search: { used: true } } });
    expect(JSON.stringify(entry.changes)).not.toContain(run);

    // actions.overdue counts every source's actions, the standalone one
    // included, for whoever manages actions over its unit; not for D2's.
    const tile = async (who: Staff) => (await as(who).get('/risks/summary').expect(200)).body;
    const mine = await tile(d1Manager);
    expect(mine.overdueActions.count).toBeGreaterThanOrEqual(1);
    expect(mine.measures['actions.overdue'].numerator).toBe(mine.overdueActions.count);
    expect((await tile(d2Manager)).overdueActions.count).toBe(0);
  });

  it('adds actions to an incident under the incidents module, warns when all are weaker, and closes it with them open', async () => {
    const incident = (
      await as(reporter)
        .post('/incidents')
        .send({
          type: 'incident',
          categoryId: h.categories.equipment,
          orgUnitId: d1,
          occurredAt: new Date(Date.now() - 3_600_000).toISOString(),
          description: `A pump alarm did not sound ${run}.`,
          harmLevel: 'none',
          anonymous: false,
        })
        .expect(201)
    ).body;
    let page = (await as(quality).get(`/incidents/${incident.id}`).expect(200)).body;
    const body = { revision: page.revision, title: { en: `Remind staff ${run}` }, ownerId: d1Person.id, dueOn: shiftDay(today, 14), strength: 'weaker' };
    // Who reported it, seeing it only as its reporter, neither reads nor adds.
    await as(reporter).get(`/incidents/${incident.id}/actions`).expect(404);
    await as(reporter).post(`/incidents/${incident.id}/actions`).send(body).expect(404);
    await as(otherQuality).post(`/incidents/${incident.id}/actions`).send(body).expect(404);
    await as(quality).post(`/incidents/${incident.id}/actions`).send({ ...body, revision: page.revision + 9 }).expect(409);
    await as(quality).post(`/incidents/${incident.id}/actions`).send({ ...body, strength: 'x' }).expect(400);
    const made = (await as(quality).post(`/incidents/${incident.id}/actions`).send(body).expect(201)).body;
    expect(made).toMatchObject({ sourceType: 'incident', source: { type: 'incident', id: incident.id, reference: incident.reference, allWeaker: true }, orgUnitId: d1 });
    let list = (await as(quality).get(`/incidents/${incident.id}/actions`).expect(200)).body;
    expect(list).toMatchObject({ allWeaker: true, mayAdd: true });
    expect(list.items).toHaveLength(1);
    // A stronger one ends the warning.
    await as(quality).post(`/incidents/${incident.id}/actions`).send({ ...body, title: { en: 'Fit a louder alarm' }, strength: 'stronger' }).expect(201);
    list = (await as(quality).get(`/incidents/${incident.id}/actions`).expect(200)).body;
    expect(list.allWeaker).toBe(false);
    // Its owner reads it, under the incidents module and in the tracker; never the reporter's name.
    expect((await as(d1Person).get(`/incidents/actions/${made.id}`).expect(200)).body.moves).toEqual(['edit', 'complete']);
    expect(JSON.stringify((await as(d1Person).get(`/incidents/actions/${made.id}`).expect(200)).body)).not.toContain(reporter.id);
    expect((await as(quality).get(`/actions?source=incident&q=${encodeURIComponent(`Remind staff ${run}`)}`).expect(200)).body.items[0]).toMatchObject({
      id: made.id,
      source: { type: 'incident', id: incident.id, reference: incident.reference },
    });
    // Closed with its actions open: allowed, and its timeline says how many.
    await as(quality).post(`/incidents/${incident.id}/triage`).send({ harmLevel: 'none', isSentinel: false, ownerUnitId: d1 }).expect(200);
    const closed = await as(quality).post(`/incidents/${incident.id}/status`).send({ to: 'closed', note: 'Done' });
    expect([200, 201]).toContain(closed.status);
    page = (await as(quality).get(`/incidents/${incident.id}`).expect(200)).body;
    expect(page.status).toBe('closed');
    const closing = (page.events ?? page.timeline).find((e: { toStatus?: string; kind?: string }) => e.toStatus === 'closed');
    expect(closing.details).toMatchObject({ openActions: 2 });
    // A closed incident takes no new action.
    expect((await as(quality).post(`/incidents/${incident.id}/actions`).send({ ...body, revision: page.revision }).expect(409)).body.code).toBe('incident_closed');
    // The reporter reads the closure, without the count.
    const theirs = (await as(reporter).get(`/incidents/${incident.id}`).expect(200)).body;
    expect(JSON.stringify(theirs)).not.toContain('openActions');
    void password;
  });
});
