import '../src/env.js';
import { randomBytes } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { notifications } from '../src/database/schema.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

type Reported = { id: string; reference: string };

/**
 * Quality review 9 on duplicate reports: no investigation from or for a
 * duplicate (finding 3); the duplicates' named reporters told when the
 * incident kept is closed or reopened (finding 4); the kept incident's
 * handler told when a report is joined to it (finding 6).
 */
describe('incidents: duplicate reports, quality review 9', () => {
  const run = randomBytes(4).toString('hex');
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let other: Hospital;
  let d1: string;
  let c1: string;
  let quality: Staff;
  let handler: Staff;
  let nurse: Staff;
  let nurse2: Staff;
  let otherQuality: Staff;

  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
  });
  const report = async (who: Staff, extra: Record<string, unknown> = {}) =>
    (
      await as(who)
        .post('/incidents')
        .send({ type: 'incident', categoryId: c1, orgUnitId: d1, occurredAt: new Date(Date.now() - 3_600_000).toISOString(), description: `A fall by bed 2 ${run}.`, harmLevel: 'none', anonymous: false, ...extra })
        .expect(201)
    ).body as Reported;
  const triage = (id: string, assignedTo?: string) =>
    as(quality).post(`/incidents/${id}/triage`).send({ harmLevel: 'none', isSentinel: false, ownerUnitId: d1, ...(assignedTo && { assignedTo }) }).expect(200);
  const mark = (id: string, keptId: string) => as(quality).post(`/incidents/${id}/duplicate`).send({ keptId, reason: `Same fall ${run}` }).expect(200);
  const toldOf = (who: Staff, incidentId: string) =>
    bench.owner.db
      .select({ kind: notifications.kind, data: notifications.data })
      .from(notifications)
      .where(and(eq(notifications.userId, who.id), eq(notifications.incidentId, incidentId)));

  beforeAll(async () => {
    bench = await testBench('dupq9', run);
    h = await bench.createHospital('main');
    other = await bench.createHospital('other');
    d1 = await bench.createUnit(h, 'department', 'D1', null);
    c1 = Object.values(h.categories)[0] as string;
    await bench.createRole(h, `handler_${run}`, ['incidents.view', 'incidents.triage']);
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    handler = await bench.createStaff(h, 'handler', { role: `handler_${run}`, orgUnitId: d1 });
    nurse = await bench.createStaff(h, 'nurse', { role: 'reporter', orgUnitId: d1 });
    nurse2 = await bench.createStaff(h, 'nurse2', { role: 'reporter', orgUnitId: d1 });
    otherQuality = await bench.createStaff(other, 'quality', { role: 'quality_officer', orgUnitId: null });
  }, 180_000);

  afterAll(() => bench?.close());

  it('finding 3: a duplicate opens no investigation and joins none; the kept one still does', async () => {
    const kept = await report(nurse);
    const dup = await report(nurse2);
    await triage(kept.id);
    await mark(dup.id, kept.id);
    // Its page offers none, to one who could open one otherwise.
    const page = (await as(quality).get(`/incidents/${dup.id}`).expect(200)).body;
    expect(page.canOpenInvestigation).toBe(false);
    expect((await as(quality).get(`/incidents/${kept.id}`).expect(200)).body.canOpenInvestigation).toBe(true);
    // Candidates: 409 for the duplicate; the usual refusals still first.
    await http().get(`/incidents/${dup.id}/investigation-candidates`).expect(401);
    await as(nurse2).get(`/incidents/${dup.id}/investigation-candidates`).expect(403);
    await as(otherQuality).get(`/incidents/${dup.id}/investigation-candidates`).expect(404);
    expect((await as(quality).get(`/incidents/${dup.id}/investigation-candidates`).expect(409)).body.code).toBe('incident_is_duplicate');
    // Opening one from it, alone or beside the kept one: 409.
    const open = (incidentIds: string[]) => as(quality).post('/investigations').send({ incidentIds, title: { en: 'Fall' }, leadId: handler.id });
    expect((await open([dup.id]).expect(409)).body.code).toBe('incident_is_duplicate');
    expect((await open([kept.id, dup.id]).expect(409)).body.code).toBe('incident_is_duplicate');
    // Linking it to an open investigation: 409; the kept one links.
    const inv = (await open([kept.id]).expect(201)).body as { id: string; revision: number };
    const elsewhere = await report(nurse);
    await triage(elsewhere.id);
    const second = (await open([elsewhere.id]).expect(201)).body as { id: string; revision: number };
    expect((await as(quality).post(`/investigations/${second.id}/incidents`).send({ incidentId: dup.id, revision: second.revision }).expect(409)).body.code).toBe('incident_is_duplicate');
    expect(inv.id).toBeTruthy();
    // Undone, it is a report like any other again.
    await as(quality).post(`/incidents/${dup.id}/duplicate/undo`).send({ reason: `Different falls ${run}` }).expect(200);
    expect((await as(quality).get(`/incidents/${dup.id}`).expect(200)).body.canOpenInvestigation).toBe(true);
    await as(quality).get(`/incidents/${dup.id}/investigation-candidates`).expect(200);
  });

  it('finding 6: the kept incident’s handler is told in-app that a report was joined, not which one', async () => {
    const kept = await report(nurse);
    await triage(kept.id, handler.id);
    const dup = await report(nurse2);
    await mark(dup.id, kept.id);
    const told = await toldOf(handler, kept.id);
    expect(told).toEqual(expect.arrayContaining([{ kind: 'status_changed', data: expect.objectContaining({ change: 'report_joined' }) }]));
    expect(JSON.stringify(told)).not.toContain(dup.reference);
    // The kept incident's reporter is not told of it.
    expect((await toldOf(nurse, kept.id)).filter((n) => (n.data as { change?: string } | null)?.change === 'report_joined')).toEqual([]);
  });

  it('finding 4: closed and reopened, the kept incident’s news reaches its duplicates’ named reporters', async () => {
    const kept = await report(nurse);
    const dup = await report(nurse2);
    const anon = await report(nurse2, { anonymous: true, description: `The same fall, without my name ${run}.` });
    await triage(kept.id);
    await mark(dup.id, kept.id);
    await mark(anon.id, kept.id);
    await as(quality).post(`/incidents/${kept.id}/status`).send({ to: 'closed', note: `Rail fixed ${run}` }).expect(200);
    // The kept incident's reporter, as before; the duplicate's, through their own report.
    expect(await toldOf(nurse, kept.id)).toEqual(expect.arrayContaining([{ kind: 'status_changed', data: expect.objectContaining({ change: 'closed' }) }]));
    expect(await toldOf(nurse2, dup.id)).toEqual(expect.arrayContaining([{ kind: 'status_changed', data: expect.objectContaining({ change: 'kept_closed', keptReference: kept.reference }) }]));
    // Nobody is told through an anonymous report, and the duplicate's reporter not through the kept one.
    expect(await toldOf(nurse2, anon.id)).toEqual([]);
    expect(await toldOf(nurse2, kept.id)).toEqual([]);
    await as(quality).post(`/incidents/${kept.id}/status`).send({ to: 'in_progress', note: `The rail failed again ${run}` }).expect(200);
    expect(await toldOf(nurse2, dup.id)).toEqual(expect.arrayContaining([{ kind: 'status_changed', data: expect.objectContaining({ change: 'kept_reopened', keptReference: kept.reference }) }]));
    // What the duplicate's reporter reads of it.
    const notices = (await as(nurse2).get('/notifications').expect(200)).body;
    expect(JSON.stringify(notices)).toContain('kept_reopened');
    expect(JSON.stringify(notices)).not.toContain(nurse.name);
  });
});
