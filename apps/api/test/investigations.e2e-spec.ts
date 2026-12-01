import '../src/env.js';
import { randomBytes, randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { auditLog, investigationDueChanges } from '../src/database/schema.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * Investigations, step 1 (docs/specs/investigations.md): opened from
 * incidents the opener sees in full, of the first incident's unit, with a
 * lead and a team, a due day from the settings (a sentinel event's from its
 * flag), incidents linked and taken off, cancelled with a reason; read by
 * the unit's readers and the team, never by anyone else.
 */
describe('investigations: opening, team and incidents', () => {
  const run = randomBytes(4).toString('hex');
  const secret = `secret-${run}`;
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let other: Hospital;
  let d1: string;
  let d2: string;
  let quality: Staff;
  let d1Manager: Staff;
  let d2Manager: Staff;
  let reporter: Staff;
  let member: Staff;
  let otherQuality: Staff;
  let incidentA: { id: string; reference: string };
  let incidentB: { id: string; reference: string };
  let sentinel: { id: string; reference: string };
  let sentinel2: { id: string; reference: string };
  let incidentC: { id: string; reference: string };
  let theirs: { id: string };

  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
    put: (url: string) => http().put(url).set('Cookie', who.cookie),
    patch: (url: string) => http().patch(url).set('Cookie', who.cookie),
    delete: (url: string) => http().delete(url).set('Cookie', who.cookie),
  });
  const report = async (hospital: Hospital, who: Staff, unit: string, category: string) =>
    (
      await as(who)
        .post('/incidents')
        .send({
          type: 'incident',
          categoryId: category,
          orgUnitId: unit,
          occurredAt: new Date(Date.now() - 3_600_000).toISOString(),
          description: `A fall near the bed. ${secret}`,
          harmLevel: 'moderate',
          anonymous: false,
        })
        .expect(201)
    ).body as { id: string; reference: string };
  const day = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

  beforeAll(async () => {
    bench = await testBench('inv', run);
    h = await bench.createHospital('main');
    other = await bench.createHospital('other');
    const facility = await bench.createUnit(h, 'facility', 'F', null);
    d1 = await bench.createUnit(h, 'department', 'D1', facility);
    d2 = await bench.createUnit(h, 'department', 'D2', facility);
    const otherUnit = await bench.createUnit(other, 'department', 'OD', null);
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    d1Manager = await bench.createStaff(h, 'd1manager', { role: 'department_manager', orgUnitId: d1 });
    d2Manager = await bench.createStaff(h, 'd2manager', { role: 'department_manager', orgUnitId: d2 });
    reporter = await bench.createStaff(h, 'reporter', { role: 'reporter', orgUnitId: null });
    member = await bench.createStaff(h, 'member', { role: 'reporter', orgUnitId: null });
    otherQuality = await bench.createStaff(other, 'otherquality', { role: 'quality_officer', orgUnitId: null });
    const category = Object.values(h.categories)[0];
    incidentA = await report(h, reporter, d1, category);
    incidentB = await report(h, reporter, d1, category);
    sentinel = await report(h, reporter, d1, category);
    await as(quality)
      .post(`/incidents/${sentinel.id}/triage`)
      .send({ harmLevel: 'severe', isSentinel: true, ownerUnitId: d1 })
      .expect(200);
    sentinel2 = await report(h, reporter, d1, category);
    await as(quality)
      .post(`/incidents/${sentinel2.id}/triage`)
      .send({ harmLevel: 'severe', isSentinel: true, ownerUnitId: d1 })
      .expect(200);
    incidentC = await report(h, reporter, d1, category);
    theirs = await report(other, otherQuality, otherUnit, Object.values(other.categories)[0]);
  }, 120_000);

  afterAll(() => bench.close());

  it('is opened by a manager of the unit from incidents they see in full, and answers 401, 403, 400, 404 and 409', async () => {
    const body = { incidentIds: [incidentA.id], title: { en: 'Falls near beds' }, leadId: d1Manager.id, memberIds: [member.id] };
    await http().post('/investigations').send(body).expect(401);
    await as(reporter).post('/investigations').send(body).expect(403);
    await as(d2Manager).post('/investigations').send(body).expect(400);
    await as(quality).post('/investigations').send({ ...body, extra: 1 }).expect(400);
    expect((await as(quality).post('/investigations').send({ ...body, incidentIds: [theirs.id] }).expect(400)).body.code).toBe('unknown_incident');
    expect((await as(quality).post('/investigations').send({ ...body, incidentIds: [randomUUID()] }).expect(400)).body.code).toBe('unknown_incident');
    expect((await as(quality).post('/investigations').send({ ...body, leadId: otherQuality.id }).expect(400)).body.code).toBe('unknown_person');
    const made = (await as(d1Manager).post('/investigations').send(body).expect(201)).body;
    expect(made).toMatchObject({
      reference: expect.stringMatching(/^INV-\d{4}-\d{5}$/),
      orgUnitId: d1,
      status: 'open',
      sentinel: false,
      dueOn: day(60),
      lead: { id: d1Manager.id },
      members: [{ id: member.id }],
      incidents: [{ id: incidentA.id, reference: incidentA.reference, canOpen: true }],
    });
    // Nothing of the incident's text, ever.
    expect(JSON.stringify(made)).not.toContain(secret);
    expect((await as(quality).post('/investigations').send(body).expect(409)).body.code).toBe('already_investigated');
    // Read by the unit's readers and the team; nobody else.
    await as(member).get(`/investigations/${made.id}`).expect(200);
    await as(d2Manager).get(`/investigations/${made.id}`).expect(404);
    await as(reporter).get(`/investigations/${made.id}`).expect(404);
    await as(otherQuality).get(`/investigations/${made.id}`).expect(404);
    await http().get(`/investigations/${made.id}`).expect(401);
    expect((await as(member).get('/investigations?mine=true').expect(200)).body.items.map((i: { id: string }) => i.id)).toEqual([made.id]);
    // The list counts the incidents covered, as the detail does.
    expect((await as(quality).get(`/investigations?incidentId=${incidentA.id}`).expect(200)).body.items).toEqual([
      expect.objectContaining({ id: made.id, incidentCount: 1 }),
    ]);
    expect((await as(d2Manager).get('/investigations').expect(200)).body.total).toBe(0);
    const [entry] = await bench.owner.db.select().from(auditLog).where(and(eq(auditLog.action, 'investigation_opened'), eq(auditLog.entityId, made.id)));
    expect(entry.changes).toMatchObject({ incidentIds: [incidentA.id], leadId: d1Manager.id });
  });

  it('takes a sentinel event’s due day from its flag, and keeps a sentinel event investigated (security review 27, M6)', async () => {
    let inv = (await as(quality).post('/investigations').send({ incidentIds: [incidentB.id], title: { en: 'Pattern' }, leadId: quality.id }).expect(201)).body;
    expect(inv.dueOn).toBe(day(60));
    await as(member).post(`/investigations/${inv.id}/incidents`).send({ incidentId: sentinel.id, revision: inv.revision }).expect(403);
    inv = (await as(quality).post(`/investigations/${inv.id}/incidents`).send({ incidentId: sentinel.id, revision: inv.revision }).expect(200)).body;
    expect(inv).toMatchObject({ sentinel: true, dueOn: day(45) });
    expect(inv.incidents).toHaveLength(2);
    expect(inv.moves).not.toContain('cancel');
    expect((await as(quality).post(`/investigations/${inv.id}/cancel`).send({ reason: 'Wrong', revision: inv.revision }).expect(409)).body.code).toBe('sentinel_needs_investigation');
    expect((await as(quality).post(`/investigations/${inv.id}/incidents`).send({ incidentId: sentinel.id, revision: inv.revision - 1 }).expect(409)).body.code).toBe('stale_investigation');
    // The sentinel event is never taken off while no other investigation covers it.
    expect((await as(quality).delete(`/investigations/${inv.id}/incidents/${sentinel.id}?revision=${inv.revision}`).expect(409)).body.code).toBe(
      'sentinel_needs_investigation',
    );
    // The other incident may go; then the sentinel event is the last one.
    inv = (await as(quality).delete(`/investigations/${inv.id}/incidents/${incidentB.id}?revision=${inv.revision}`).expect(200)).body;
    expect(inv.incidents.map((i: { id: string }) => i.id)).toEqual([sentinel.id]);
    expect((await as(quality).delete(`/investigations/${inv.id}/incidents/${sentinel.id}?revision=${inv.revision}`).expect(409)).body.code).toBe('last_incident');
    // An incident flagged sentinel after the investigation was opened counts too.
    let second = (await as(quality).post('/investigations').send({ incidentIds: [incidentB.id], title: { en: 'Later flagged' }, leadId: quality.id }).expect(201)).body;
    expect(second.moves).toContain('cancel');
    await as(quality).post(`/incidents/${incidentB.id}/triage`).send({ harmLevel: 'severe', isSentinel: true, ownerUnitId: d1 }).expect(200);
    second = (await as(quality).get(`/investigations/${second.id}`).expect(200)).body;
    expect(second.moves).not.toContain('cancel');
    expect((await as(quality).post(`/investigations/${second.id}/cancel`).send({ reason: 'Not needed', revision: second.revision }).expect(409)).body.code).toBe(
      'sentinel_needs_investigation',
    );
    // Any other is cancelled with a reason: its incidents are free again, and it changes no more.
    let third = (await as(quality).post('/investigations').send({ incidentIds: [incidentC.id], title: { en: 'Short' }, leadId: quality.id }).expect(201)).body;
    third = (await as(quality).post(`/investigations/${third.id}/cancel`).send({ reason: 'Covered by another', revision: third.revision }).expect(200)).body;
    expect(third.status).toBe('cancelled');
    await as(quality).post('/investigations').send({ incidentIds: [incidentC.id], title: { en: 'Again' }, leadId: quality.id }).expect(201);
    expect((await as(quality).put(`/investigations/${third.id}/members`).send({ memberIds: [], revision: third.revision }).expect(409)).body.code).toBe('not_open');
  });

  it('changes the lead, the team and the due day (with a reason)', async () => {
    let inv = (await as(quality).post('/investigations').send({ incidentIds: [sentinel2.id], title: { en: 'Sentinel' }, leadId: quality.id }).expect(201)).body;
    expect(inv).toMatchObject({ sentinel: true, dueOn: day(45) });
    await as(quality).patch(`/investigations/${inv.id}`).send({ dueOn: day(50), revision: inv.revision }).expect(400);
    inv = (await as(quality).patch(`/investigations/${inv.id}`).send({ dueOn: day(50), dueReason: 'Waiting for an outside review', revision: inv.revision }).expect(200)).body;
    expect(inv.dueOn).toBe(day(50));
    // The reason is kept, and the audit names it (security review 27, L1).
    const [kept] = await bench.owner.db.select().from(investigationDueChanges).where(eq(investigationDueChanges.investigationId, inv.id));
    expect(kept).toMatchObject({ fromOn: day(45), toOn: day(50), reason: 'Waiting for an outside review', changedBy: quality.id });
    const [moved] = await bench.owner.db.select().from(auditLog).where(and(eq(auditLog.action, 'investigation_updated'), eq(auditLog.entityId, inv.id)));
    expect(moved.changes).toMatchObject({ noteId: kept.id, reasonGiven: true });
    inv = (await as(quality).patch(`/investigations/${inv.id}`).send({ leadId: d1Manager.id, revision: inv.revision }).expect(200)).body;
    expect(inv.lead.id).toBe(d1Manager.id);
    expect(inv.members.map((m: { id: string }) => m.id)).toEqual([quality.id]);
    inv = (await as(quality).put(`/investigations/${inv.id}/members`).send({ memberIds: [member.id], revision: inv.revision }).expect(200)).body;
    expect(inv.members.map((m: { id: string }) => m.id)).toEqual([member.id]);
    // The team writes nothing of the team.
    await as(member).put(`/investigations/${inv.id}/members`).send({ memberIds: [], revision: inv.revision }).expect(403);
  });

  it('lists by sentinel event and lead with names, looks one up by reference, and names the roles a route may use', async () => {
    const all = (await as(quality).get('/investigations?pageSize=100').expect(200)).body.items as {
      id: string;
      reference: string;
      sentinel: boolean;
      leadId: string;
      lead: { id: string; name: unknown };
      unit: { id: string; name: unknown } | null;
    }[];
    expect(all.length).toBeGreaterThan(0);
    for (const item of all) {
      expect(item.lead).toEqual({ id: item.leadId, name: expect.objectContaining({ en: expect.any(String) }) });
      expect(item.unit).toEqual({ id: d1, name: { en: 'Unit D1' } });
    }
    const sentinels = (await as(quality).get('/investigations?sentinel=true&pageSize=100').expect(200)).body.items as { sentinel: boolean }[];
    expect(sentinels.length).toBeGreaterThan(0);
    expect(sentinels.every((i) => i.sentinel)).toBe(true);
    const byLead = (await as(quality).get(`/investigations?leadId=${d1Manager.id}&pageSize=100`).expect(200)).body.items as { leadId: string }[];
    expect(byLead.length).toBeGreaterThan(0);
    expect(byLead.every((i) => i.leadId === d1Manager.id)).toBe(true);
    await as(quality).get('/investigations?leadId=nobody').expect(400);
    // By reference: one, or none; never 404, and never one out of reach.
    const one = all[0];
    expect((await as(quality).get(`/investigations?reference=${one.reference}`).expect(200)).body).toMatchObject({ total: 1, items: [{ id: one.id }] });
    expect((await as(quality).get('/investigations?reference=INV-1999-99999').expect(200)).body).toMatchObject({ total: 0, items: [] });
    expect((await as(d2Manager).get(`/investigations?reference=${one.reference}`).expect(200)).body.total).toBe(0);
    expect((await as(otherQuality).get(`/investigations?reference=${one.reference}`).expect(200)).body.total).toBe(0);
    // The roles a step may name: those holding investigations.manage, id and name only.
    const roles = (await as(quality).get('/investigations/settings/route/roles').expect(200)).body.items as { id: string; name: unknown }[];
    expect(roles.map((r) => r.id)).toEqual(expect.arrayContaining([h.roles.quality_officer, h.roles.department_manager, h.roles.administrator]));
    expect(roles.map((r) => r.id)).not.toContain(h.roles.reporter);
    expect(Object.keys(roles[0]).sort()).toEqual(['id', 'name']);
    await as(reporter).get('/investigations/settings/route/roles').expect(403);
    await http().get('/investigations/settings/route/roles').expect(401);
  });

  it('has settings read by anyone with the module and changed for the whole organization', async () => {
    const s = (await as(reporter).get('/investigations/settings').expect(200)).body;
    expect(s).toMatchObject({ sentinelDays: 45, otherDays: 60 });
    await as(d1Manager).patch('/investigations/settings').send({ otherDays: 30, revision: s.revision }).expect(403);
    await as(quality).patch('/investigations/settings').send({ otherDays: 0, revision: s.revision }).expect(400);
    expect((await as(quality).patch('/investigations/settings').send({ otherDays: 30, revision: s.revision }).expect(200)).body).toMatchObject({ otherDays: 30 });
    expect((await as(otherQuality).get('/investigations/settings').expect(200)).body.otherDays).toBe(60);
  });
});
