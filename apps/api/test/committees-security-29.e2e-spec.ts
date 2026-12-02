import '../src/env.js';
import { randomBytes } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { CommitteeCheck } from '../src/committees/committee-check.service.js';
import { committeeMeetings, notifications, roleAssignments, tenants } from '../src/database/schema.js';
import { dayOf, shiftDay } from '../src/i18n/time-zones.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * Security review 29 of committees (L2, L3) and language review 18 (H3):
 * reminders only to who still prepares the minutes, names kept at sending,
 * and the committee's name, not its code, in "not met".
 */
describe('committees: security review 29 and language review 18', () => {
  const run = randomBytes(4).toString('hex');
  const password = `hospital-pass-${run}`;
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let quality: Staff;
  let chair: Staff;
  let chair2: Staff;
  let member: Staff;
  let today: string;
  let committee: { id: string };
  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
    put: (url: string) => http().put(url).set('Cookie', who.cookie),
  });
  const told = (userId: string, kind: string) =>
    bench.owner.db
      .select({ data: notifications.data })
      .from(notifications)
      .where(and(eq(notifications.tenantId, h.id), eq(notifications.userId, userId), sql`${notifications.kind}::text = ${kind}`));
  const written = async (who: Staff, meetingOn: string) => {
    let m = (await as(who).post(`/committees/${committee.id}/meetings`).send({ meetingOn }).expect(201)).body;
    m = (await as(who).put(`/committees/meetings/${m.id}/attendees`).send({ attendees: [{ userId: chair.id, status: 'present' }, { userId: member.id, status: 'present' }], revision: m.revision }).expect(200)).body;
    return (await as(who).post(`/committees/meetings/${m.id}/items`).send({ title: { en: 'Falls' }, decision: { en: 'Act.' }, revision: m.revision }).expect(201)).body;
  };

  beforeAll(async () => {
    bench = await testBench('cs29', run);
    h = await bench.createHospital('main');
    const [tenant] = await bench.owner.db.select({ timeZone: tenants.timeZone }).from(tenants).where(eq(tenants.id, h.id));
    today = dayOf(new Date(), tenant.timeZone);
    await bench.createRole(h, 'cmtchair', ['reports.view']);
    await bench.createRole(h, 'cmtmember', ['incidents.report']);
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    chair = await bench.createStaff(h, 'chair', [{ role: 'reporter', orgUnitId: null }, { role: 'cmtchair', orgUnitId: null }]);
    chair2 = await bench.createStaff(h, 'chairtwo', [{ role: 'reporter', orgUnitId: null }, { role: 'cmtchair', orgUnitId: null }]);
    member = await bench.createStaff(h, 'member', [{ role: 'reporter', orgUnitId: null }, { role: 'cmtmember', orgUnitId: null }]);
    committee = (
      await as(quality)
        .post('/committees')
        .send({ code: `quality_${run}`, name: { en: 'Quality committee' }, memberRoleId: h.roles.cmtmember, chairRoleId: h.roles.cmtchair, minutesDueDays: 2 })
        .expect(201)
    ).body;
  }, 120_000);

  afterAll(() => bench?.close());

  it('L2: reminds who planned the meeting only while they still prepare the minutes; else those who keep committees', async () => {
    const kept = await written(chair2, shiftDay(today, -4));
    const lost = await written(chair, shiftDay(today, -4));
    // The chair is no longer one: the role is taken away.
    await bench.owner.db.delete(roleAssignments).where(and(eq(roleAssignments.userId, chair.id), eq(roleAssignments.roleId, h.roles.cmtchair)));
    await bench.app.get(CommitteeCheck).run(new Date(), [h.id]);
    expect((await told(chair2.id, 'committee_minutes_not_sent')).map((n) => (n.data as { meetingId: string }).meetingId)).toEqual([kept.id]);
    expect(await told(chair.id, 'committee_minutes_not_sent')).toEqual([]);
    expect((await told(quality.id, 'committee_minutes_not_sent')).map((n) => (n.data as { meetingId: string }).meetingId)).toEqual([lost.id]);
    await bench.owner.db.insert(roleAssignments).values({ tenantId: h.id, userId: chair.id, roleId: h.roles.cmtchair, orgUnitId: null });
  });

  it('L3: signs the names as they were sent, whoever is renamed meanwhile', async () => {
    let m = await written(quality, today);
    m = (await as(quality).post(`/committees/meetings/${m.id}/send`).send({ chairId: chair.id, revision: m.revision }).expect(200)).body;
    await http().patch(`/users/${member.id}`).set('Cookie', h.cookie).send({ name: { en: `Renamed ${run}` } }).expect(200);
    const signed = (await as(chair).post(`/committees/meetings/${m.id}/sign`).send({ password, contentHash: m.contentHash }).expect(200)).body;
    expect(signed.status).toBe('signed');
    expect(signed.attendees.find((a: { id: string }) => a.id === member.id).name).toEqual({ en: member.name });
    const [row] = await bench.owner.db.select({ sentNames: committeeMeetings.sentNames }).from(committeeMeetings).where(eq(committeeMeetings.id, m.id));
    expect(row.sentNames?.people[member.id]).toEqual({ en: member.name });
    await http().patch(`/users/${member.id}`).set('Cookie', h.cookie).send({ name: { en: member.name } }).expect(200);
  });

  it('says each action arising’s effectiveness check, so a page can show “Not effective”', async () => {
    let m = await written(quality, today);
    m = (await as(quality).put(`/committees/meetings/${m.id}/items/${m.items[0].id}/actions`).send({ actions: [{ title: { en: 'Fix it' }, ownerId: member.id, dueOn: shiftDay(today, 10) }], revision: m.revision }).expect(200)).body;
    m = (await as(quality).post(`/committees/meetings/${m.id}/send`).send({ chairId: chair.id, revision: m.revision }).expect(200)).body;
    const signed = (await as(chair).post(`/committees/meetings/${m.id}/sign`).send({ password, contentHash: m.contentHash }).expect(200)).body;
    const [arising] = signed.items[0].actions as { id: string; effectiveness: string | null }[];
    expect(arising.effectiveness).toBeNull();
    let action = (await as(member).get(`/actions/${arising.id}`).expect(200)).body;
    action = (await as(member).post(`/actions/${arising.id}/complete`).send({ revision: action.revision, note: 'Done.' }).expect(200)).body;
    await as(quality).post(`/actions/${arising.id}/verify`).send({ revision: action.revision, outcome: 'not_effective', note: 'Falls went on.' }).expect(200);
    const page = (await as(member).get(`/committees/${committee.id}`).expect(200)).body;
    expect(page.allActions.find((a: { id: string }) => a.id === arising.id)).toMatchObject({ effectiveness: 'not_effective' });
    expect((await as(member).get(`/committees/meetings/${m.id}`).expect(200)).body.items[0].actions[0]).toMatchObject({ effectiveness: 'not_effective' });
  });

  it('H3: says the committee’s name, not its code, when it has not met', async () => {
    const board = (await as(quality).post('/committees').send({ code: `board_${run}`, name: { en: 'Board' }, frequency: 'monthly' }).expect(201)).body;
    await bench.owner.db.execute(sql`update committees set created_at = now() - interval '3 months' where id = ${board.id}::uuid`);
    await bench.app.get(CommitteeCheck).run(new Date(), [h.id]);
    const [notice] = (await told(quality.id, 'committee_not_met')).filter((n) => (n.data as { committeeId: string }).committeeId === board.id);
    expect(notice.data).toMatchObject({ name: { en: 'Board' } });
    expect(notice.data).not.toHaveProperty('code');
  });
});
