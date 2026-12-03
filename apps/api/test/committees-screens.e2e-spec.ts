import '../src/env.js';
import { randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { tenants } from '../src/database/schema.js';
import { dayOf, shiftDay } from '../src/i18n/time-zones.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * What the Actions and committee screens needed of the API: a people picker,
 * a committee's roles, a meeting's moves, a meeting by reference, matters
 * arising from the same day, an action notification's source type, and the
 * tracker's totals.
 */
describe('committees and actions: what the screens need', () => {
  const run = randomBytes(4).toString('hex');
  const password = `hospital-pass-${run}`;
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let other: Hospital;
  let quality: Staff;
  let chair: Staff;
  let member: Staff;
  let reporter: Staff;
  let d1Manager: Staff;
  let d1Person: Staff;
  let d2Person: Staff;
  let otherQuality: Staff;
  let today: string;
  let committeeId: string;
  let first: { id: string; reference: string; items: { id: string; actions: { id: string }[] }[] };
  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
    put: (url: string) => http().put(url).set('Cookie', who.cookie),
  });
  type Person = { id: string; name: Record<string, string>; unit: { id: string } | null };

  beforeAll(async () => {
    bench = await testBench('cscr', run);
    h = await bench.createHospital('main');
    other = await bench.createHospital('other');
    const [tenant] = await bench.owner.db.select({ timeZone: tenants.timeZone }).from(tenants).where(eq(tenants.id, h.id));
    today = dayOf(new Date(), tenant.timeZone);
    const facility = await bench.createUnit(h, 'facility', 'F', null);
    const d1 = await bench.createUnit(h, 'department', 'D1', facility);
    const d2 = await bench.createUnit(h, 'department', 'D2', facility);
    await bench.createRole(h, 'cmtchair', ['reports.view']);
    await bench.createRole(h, 'cmtmember', ['incidents.report']);
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    chair = await bench.createStaff(h, 'chair', [{ role: 'reporter', orgUnitId: null }, { role: 'cmtchair', orgUnitId: null }]);
    member = await bench.createStaff(h, 'member', [{ role: 'reporter', orgUnitId: null }, { role: 'cmtmember', orgUnitId: null }]);
    reporter = await bench.createStaff(h, 'reporter', { role: 'reporter', orgUnitId: null });
    d1Manager = await bench.createStaff(h, 'd1manager', { role: 'department_manager', orgUnitId: d1 });
    d1Person = await bench.createStaff(h, 'd1person', { role: 'reporter', orgUnitId: null });
    d2Person = await bench.createStaff(h, 'd2person', { role: 'reporter', orgUnitId: null });
    otherQuality = await bench.createStaff(other, 'quality', { role: 'quality_officer', orgUnitId: null });
    for (const [who, unit] of [[d1Manager, d1], [d1Person, d1], [d2Person, d2]] as const) {
      await http().patch(`/users/${who.id}`).set('Cookie', h.cookie).send({ orgUnitId: unit }).expect(200);
    }
    committeeId = (
      await as(quality).post('/committees').send({ code: `quality_${run}`, name: { en: 'Quality committee' }, memberRoleId: h.roles.cmtmember, chairRoleId: h.roles.cmtchair }).expect(201)
    ).body.id;
    // A meeting this morning, signed, with two actions for the member.
    let m = (await as(quality).post(`/committees/${committeeId}/meetings`).send({ meetingOn: today }).expect(201)).body;
    m = (await as(quality).put(`/committees/meetings/${m.id}/attendees`).send({ attendees: [{ userId: chair.id, status: 'present' }, { userId: member.id, status: 'present' }], revision: m.revision }).expect(200)).body;
    m = (await as(quality).post(`/committees/meetings/${m.id}/items`).send({ title: { en: 'Falls' }, decision: { en: 'Act.' }, revision: m.revision }).expect(201)).body;
    m = (
      await as(quality)
        .put(`/committees/meetings/${m.id}/items/${m.items[0].id}/actions`)
        .send({ actions: [{ title: { en: 'One' }, ownerId: member.id, dueOn: shiftDay(today, 10) }, { title: { en: 'Two' }, ownerId: member.id, dueOn: shiftDay(today, 20) }], revision: m.revision })
        .expect(200)
    ).body;
    m = (await as(quality).post(`/committees/meetings/${m.id}/send`).send({ chairId: chair.id, revision: m.revision }).expect(200)).body;
    first = (await as(chair).post(`/committees/meetings/${m.id}/sign`).send({ password, contentHash: m.contentHash }).expect(200)).body;
  }, 120_000);

  afterAll(() => bench?.close());

  it('1. picks people within what the caller may assign, by id, name and unit only', async () => {
    await http().get('/people?for=committee').expect(401);
    await as(reporter).get('/people?for=committee').expect(403);
    await as(reporter).get('/people?for=action').expect(403);
    await as(quality).get('/people?for=everyone').expect(400);
    await as(quality).get('/people').expect(400);
    const everyone = (await as(quality).get('/people?for=committee').expect(200)).body as { items: Person[]; more: boolean };
    expect(everyone.items.map((p) => p.id)).toEqual(expect.arrayContaining([d1Person.id, d2Person.id, member.id]));
    // Roles and job roles added for the pop-up picker (3 Dec); still never an email or an employee number.
    for (const p of everyone.items) expect(Object.keys(p).sort()).toEqual(['id', 'jobRole', 'jobRoles', 'name', 'roles', 'unit']);
    // A committee's chair picks for it too.
    await as(chair).get('/people?for=committee').expect(200);
    // An action's manager within their reach: D1 only.
    const inD1 = ((await as(d1Manager).get('/people?for=action').expect(200)).body.items as Person[]).map((p) => p.id);
    expect(inD1).toContain(d1Person.id);
    expect(inD1).not.toContain(d2Person.id);
    // Search, and never another client's people.
    const found = ((await as(quality).get(`/people?for=committee&search=${encodeURIComponent(d2Person.name)}`).expect(200)).body.items as Person[]).map((p) => p.id);
    expect(found).toEqual([d2Person.id]);
    expect((await as(otherQuality).get(`/people?for=committee&search=${encodeURIComponent(d2Person.name)}`).expect(200)).body.items).toEqual([]);
  });

  it('2. gives a committee’s roles, with names, to those who keep committees only', async () => {
    const listed = (await as(quality).get('/committees').expect(200)).body.items.find((c: { id: string }) => c.id === committeeId);
    expect(listed).toMatchObject({ memberRoleId: h.roles.cmtmember, chairRoleId: h.roles.cmtchair, chairRole: { id: h.roles.cmtchair, name: { en: 'cmtchair' } } });
    expect((await as(quality).get(`/committees/${committeeId}`).expect(200)).body.committee).toMatchObject({ memberRole: { id: h.roles.cmtmember } });
    const asMember = (await as(member).get('/committees').expect(200)).body.items.find((c: { id: string }) => c.id === committeeId);
    expect(asMember.memberRoleId).toBeUndefined();
    expect((await as(member).get(`/committees/${committeeId}`).expect(200)).body.committee.chairRoleId).toBeUndefined();
    await as(chair).get('/committees/roles').expect(403);
    const roles = (await as(quality).get('/committees/roles').expect(200)).body.items as { id: string; name: unknown }[];
    expect(roles.map((r) => r.id)).toContain(h.roles.cmtchair);
    for (const r of roles) expect(Object.keys(r).sort()).toEqual(['id', 'name']);
  });

  it('3 and 5. says what each may do with a meeting, and counts a meeting signed the same day as a matter arising', async () => {
    let next = (await as(quality).post(`/committees/${committeeId}/meetings`).send({ meetingOn: today }).expect(201)).body;
    expect(next.you).toMatchObject({ maySendBack: false, mayCancel: true });
    expect((await as(member).get(`/committees/meetings/${next.id}`).expect(200)).body.you).toMatchObject({ maySendBack: false, mayCancel: false });
    // The morning's actions are its matters arising, the same day.
    expect(next.mattersArising.map((a: { id: string }) => a.id).sort()).toEqual(first.items[0].actions.map((a) => a.id).sort());
    next = (await as(quality).put(`/committees/meetings/${next.id}/attendees`).send({ attendees: [{ userId: chair.id, status: 'present' }], revision: next.revision }).expect(200)).body;
    next = (await as(quality).post(`/committees/meetings/${next.id}/items`).send({ title: { en: 'Matters arising' }, revision: next.revision }).expect(201)).body;
    next = (await as(quality).post(`/committees/meetings/${next.id}/send`).send({ chairId: chair.id, revision: next.revision }).expect(200)).body;
    expect((await as(chair).get(`/committees/meetings/${next.id}`).expect(200)).body.you).toMatchObject({ signs: true, maySendBack: true, mayCancel: true });
    expect((await as(member).get(`/committees/meetings/${next.id}`).expect(200)).body.you).toMatchObject({ maySendBack: false, mayCancel: false });
    // A signed meeting is never its own matter arising.
    expect((await as(member).get(`/committees/meetings/${first.id}`).expect(200)).body.mattersArising).toEqual([]);
  });

  it('4. finds a meeting by its reference for those who read it, and an empty list otherwise, never 404', async () => {
    expect((await as(member).get(`/committees/meetings?reference=${first.reference}`).expect(200)).body.items).toEqual([
      expect.objectContaining({ id: first.id, reference: first.reference, status: 'signed', committee: expect.objectContaining({ id: committeeId }) }),
    ]);
    expect((await as(member).get(`/committees/meetings?reference=${first.reference.toLowerCase()}`).expect(200)).body.items).toHaveLength(1);
    expect((await as(reporter).get(`/committees/meetings?reference=${first.reference}`).expect(200)).body.items).toEqual([]);
    expect((await as(otherQuality).get(`/committees/meetings?reference=${first.reference}`).expect(200)).body.items).toEqual([]);
    expect((await as(member).get('/committees/meetings?reference=CMT-1999-00001').expect(200)).body.items).toEqual([]);
    await as(member).get('/committees/meetings').expect(400);
  });

  it('6. tells an action’s source type in its notification', async () => {
    const items = (await as(member).get('/notifications').expect(200)).body.items as { kind: string; data: Record<string, unknown> }[];
    const assigned = items.filter((n) => n.kind === 'action_assigned');
    expect(assigned).toHaveLength(2);
    for (const n of assigned) expect(n.data).toMatchObject({ sourceType: 'committee', sourceReference: first.reference });
  });

  it('7. counts every action of a tab beside the open ones', async () => {
    const [one] = first.items[0].actions;
    const action = (await as(member).get(`/actions/${one.id}`).expect(200)).body;
    await as(member).post(`/actions/${one.id}/complete`).send({ revision: action.revision, note: 'Done.' }).expect(200);
    const counts = (await as(member).get('/actions/counts').expect(200)).body;
    expect(counts.views.mine).toBe(1);
    expect(counts.totals.mine).toBe(2);
    expect(counts.totals.all).toBeGreaterThanOrEqual(counts.views.all);
  });
});
