import '../src/env.js';
import { randomBytes } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { tenants } from '../src/database/schema.js';
import { dayOf, shiftDay } from '../src/i18n/time-zones.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * The tracker and every source (security review 27, L3 and L4; the
 * committees' actions): a committee's action is worked by its owner
 * through `/actions/:id`, under the committee's own rules; its members and
 * readers read it; the risks routes do not know it; the command palette
 * finds an action by its reference; and only staff own an action.
 */
describe('actions: committee actions through the tracker', () => {
  const run = randomBytes(4).toString('hex');
  const password = `hospital-pass-${run}`;
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let other: Hospital;
  let quality: Staff;
  let chair: Staff;
  let member: Staff;
  let viewer: Staff;
  let outsider: Staff;
  let otherQuality: Staff;
  let today: string;
  let action: { id: string; reference: string; revision: number };

  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
    put: (url: string) => http().put(url).set('Cookie', who.cookie),
  });
  const day = (n: number) => shiftDay(today, n);

  beforeAll(async () => {
    bench = await testBench('acs', run);
    h = await bench.createHospital('main');
    other = await bench.createHospital('other');
    const [tenant] = await bench.owner.db.select({ timeZone: tenants.timeZone }).from(tenants).where(eq(tenants.id, h.id));
    today = dayOf(new Date(), tenant.timeZone);
    await bench.createRole(h, 'cmtchair', ['reports.view']);
    await bench.createRole(h, 'cmtmember', ['incidents.report']);
    await bench.createRole(h, 'cmtviewer', ['committees.view']);
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    chair = await bench.createStaff(h, 'chair', [{ role: 'reporter', orgUnitId: null }, { role: 'cmtchair', orgUnitId: null }]);
    member = await bench.createStaff(h, 'member', [{ role: 'reporter', orgUnitId: null }, { role: 'cmtmember', orgUnitId: null }]);
    viewer = await bench.createStaff(h, 'viewer', { role: 'cmtviewer', orgUnitId: null });
    outsider = await bench.createStaff(h, 'outsider', { role: 'reporter', orgUnitId: null });
    otherQuality = await bench.createStaff(other, 'quality', { role: 'quality_officer', orgUnitId: null });
    const committeeId = (
      await http()
        .post('/risks/settings/committees')
        .set('Cookie', h.cookie)
        .send({ code: `quality_${run}`, name: { en: 'Quality and safety committee' }, memberRoleId: h.roles.cmtmember, chairRoleId: h.roles.cmtchair })
        .expect(201)
    ).body.id;
    // A meeting whose signed minutes make an action owned by a member.
    let m = (await as(chair).post(`/committees/${committeeId}/meetings`).send({ meetingOn: day(-1), place: { en: 'Board room' } }).expect(201)).body;
    m = (
      await as(quality)
        .post(`/committees/meetings/${m.id}/items`)
        .send({ title: { en: 'Falls on ward 3' }, decision: { en: 'Review night staffing.' }, revision: m.revision })
        .expect(201)
    ).body;
    m = (
      await as(quality)
        .put(`/committees/meetings/${m.id}/items/${m.items[0].id}/actions`)
        .send({ actions: [{ title: { en: `Review the night rota ${run}` }, ownerId: member.id, dueOn: day(10) }], revision: m.revision })
        .expect(200)
    ).body;
    m = (
      await as(quality)
        .put(`/committees/meetings/${m.id}/attendees`)
        .send({ attendees: [{ userId: chair.id, status: 'present' }, { userId: member.id, status: 'present' }], revision: m.revision })
        .expect(200)
    ).body;
    m = (await as(quality).post(`/committees/meetings/${m.id}/send`).send({ chairId: chair.id, revision: m.revision }).expect(200)).body;
    m = (await as(chair).post(`/committees/meetings/${m.id}/sign`).send({ password, contentHash: m.contentHash }).expect(200)).body;
    const found = (await as(member).get(`/actions?view=mine&source=committee`).expect(200)).body.items;
    expect(found).toHaveLength(1);
    action = found[0];
  }, 120_000);

  afterAll(() => bench.close());

  it('L3: the risks routes do not know a committee’s action: 404, never 500', async () => {
    for (const who of [member, quality]) {
      await as(who).get(`/risks/actions/${action.id}`).expect(404);
      await as(who).post(`/risks/actions/${action.id}/complete`).send({ revision: action.revision, note: 'x' }).expect(404);
    }
  });

  it('is read by its owner, the committee’s members and readers, and nobody else', async () => {
    for (const who of [member, chair, viewer, quality]) {
      expect((await as(who).get(`/actions?source=committee&q=${encodeURIComponent(`night rota ${run}`)}`).expect(200)).body.total).toBe(1);
    }
    expect((await as(outsider).get(`/actions?source=committee`).expect(200)).body.total).toBe(0);
    await as(outsider).get(`/actions/${action.id}`).expect(404);
    await as(otherQuality).get(`/actions/${action.id}`).expect(404);
    const page = (await as(viewer).get(`/actions/${action.id}`).expect(200)).body;
    expect(page).toMatchObject({ sourceType: 'committee', source: { type: 'committee' }, moves: [] });
  });

  it('is worked by its owner and checked by the committee’s chair, under the committee’s rules', async () => {
    let a = (await as(member).get(`/actions/${action.id}`).expect(200)).body;
    expect(a.moves).toEqual(['edit', 'complete']);
    a = (await as(member).post(`/actions/${action.id}/complete`).send({ revision: a.revision, note: 'Rota changed from next week' }).expect(200)).body;
    expect(a.status).toBe('completed');
    await as(member).post(`/actions/${action.id}/verify`).send({ revision: a.revision, outcome: 'effective' }).expect(403);
    // A reader of the committee only reads.
    await as(viewer).post(`/actions/${action.id}/verify`).send({ revision: a.revision, outcome: 'effective' }).expect(403);
    a = (await as(chair).post(`/actions/${action.id}/verify`).send({ revision: a.revision, outcome: 'effective' }).expect(200)).body;
    expect(a).toMatchObject({ status: 'verified', effectiveness: 'effective' });
  });

  it('finds an action by its reference, in any case, for the command palette', async () => {
    const found = (await as(chair).get(`/actions?reference=${action.reference.toLowerCase()}`).expect(200)).body;
    expect(found.items.map((i: { id: string }) => i.id)).toEqual([action.id]);
    expect((await as(outsider).get(`/actions?reference=${action.reference}`).expect(200)).body.items).toEqual([]);
    await as(chair).get('/actions?reference=RSK-2026-00001').expect(400);
  });

  it('L4: only an active member of staff owns an action', async () => {
    const reviewerLike = await bench.createStaff(h, 'reviewerlike', { role: 'reporter', orgUnitId: null });
    await bench.owner.db.execute(sql`update users set kind = 'external_reviewer', access_from = ${day(0)}::date, access_until = ${day(4)}::date where id = ${reviewerLike.id}`);
    const body = { title: { en: 'Label the fridges' }, ownerId: reviewerLike.id, orgUnitId: null, dueOn: day(10), strength: 'intermediate' };
    expect((await as(quality).post('/actions').send(body).expect(400)).body.code).toBe('unknown_owner');
    await as(quality).post('/actions').send({ ...body, ownerId: member.id }).expect(201);
  });
});
