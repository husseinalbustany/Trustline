import '../src/env.js';
import { randomBytes, randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { actions, auditLog, committeeMeetings, committeeProposedActions, tenants } from '../src/database/schema.js';
import { dayOf, shiftDay } from '../src/i18n/time-zones.js';
import { monthOf } from '../src/reports/snapshots.service.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/** Security review 27 of committees: M1 to M5, L2 and L6 (L5 is `src/database/migration-names.spec.ts`). */
describe('committees: security review 27', () => {
  const run = randomBytes(4).toString('hex');
  const password = `hospital-pass-${run}`;
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let quality: Staff;
  let chair: Staff;
  let member: Staff;
  let viewer: Staff;
  let riskManager: Staff; // risks.manage for the whole organization, no committees.*
  let d1: string;
  let today: string;
  let committee: { id: string; revision: number };
  type Meeting = { id: string; revision: number; status: string; contentHash: string | null; items: { id: string }[] };
  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
    put: (url: string) => http().put(url).set('Cookie', who.cookie),
    patch: (url: string) => http().patch(url).set('Cookie', who.cookie),
  });
  const audits = (action: string) =>
    bench.owner.db.select({ changes: auditLog.changes }).from(auditLog).where(and(eq(auditLog.tenantId, h.id), eq(auditLog.action, action)));
  /** A meeting of the committee, written and sent to the chair by quality. */
  async function sentMeeting(dueOn: string): Promise<Meeting> {
    let m = (await as(quality).post(`/committees/${committee.id}/meetings`).send({ meetingOn: today }).expect(201)).body as Meeting;
    m = (await as(quality).put(`/committees/meetings/${m.id}/attendees`).send({ attendees: [{ userId: chair.id, status: 'present' }], revision: m.revision }).expect(200)).body;
    m = (await as(quality).post(`/committees/meetings/${m.id}/items`).send({ title: { en: 'Falls' }, decision: { en: 'Act.' }, revision: m.revision }).expect(201)).body;
    m = (await as(quality).put(`/committees/meetings/${m.id}/items/${m.items[0].id}/actions`).send({ actions: [{ title: { en: 'Do it' }, ownerId: member.id, dueOn }], revision: m.revision }).expect(200)).body;
    return (await as(quality).post(`/committees/meetings/${m.id}/send`).send({ chairId: chair.id, revision: m.revision }).expect(200)).body;
  }

  beforeAll(async () => {
    bench = await testBench('cs27', run);
    h = await bench.createHospital('main');
    const [tenant] = await bench.owner.db.select({ timeZone: tenants.timeZone }).from(tenants).where(eq(tenants.id, h.id));
    today = dayOf(new Date(), tenant.timeZone);
    const facility = await bench.createUnit(h, 'facility', 'F', null);
    d1 = await bench.createUnit(h, 'department', 'D1', facility);
    await bench.createRole(h, 'cmtchair', ['reports.view']);
    await bench.createRole(h, 'cmtmember', ['incidents.report']);
    await bench.createRole(h, 'cmtviewer', ['committees.view']);
    await bench.createRole(h, 'riskmgr', ['risks.view', 'risks.manage']);
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    chair = await bench.createStaff(h, 'chair', [{ role: 'reporter', orgUnitId: null }, { role: 'cmtchair', orgUnitId: null }]);
    member = await bench.createStaff(h, 'member', [{ role: 'reporter', orgUnitId: null }, { role: 'cmtmember', orgUnitId: null }]);
    viewer = await bench.createStaff(h, 'viewer', { role: 'cmtviewer', orgUnitId: null });
    riskManager = await bench.createStaff(h, 'riskmgr', { role: 'riskmgr', orgUnitId: null });
    committee = (
      await as(quality).post('/committees').send({ code: `quality_${run}`, name: { en: 'Quality committee' }, memberRoleId: h.roles.cmtmember, chairRoleId: h.roles.cmtchair }).expect(201)
    ).body;
  }, 120_000);

  afterAll(() => bench?.close());

  it('M1: names a committee’s roles only with committees.manage, and never one’s own, on either route', async () => {
    // risks.manage alone: not the roles, through the risk settings.
    expect((await as(riskManager).patch(`/risks/settings/committees/${committee.id}`).send({ chairRoleId: h.roles.riskmgr, revision: committee.revision }).expect(403)).body).toMatchObject({
      code: 'missing_permission',
      permission: 'committees.manage',
    });
    expect((await as(riskManager).post('/risks/settings/committees').send({ code: `mine_${run}`, name: { en: 'Mine' }, chairRoleId: h.roles.riskmgr }).expect(403)).body.code).toBe('missing_permission');
    // Its name, still.
    committee = (await as(riskManager).patch(`/risks/settings/committees/${committee.id}`).send({ name: { en: 'Quality and safety committee' }, revision: committee.revision }).expect(200)).body;
    // committees.manage, but a role the caller holds: refused on both routes.
    expect((await as(quality).patch(`/committees/${committee.id}`).send({ chairRoleId: h.roles.quality_officer, revision: committee.revision }).expect(403)).body.code).toBe('cannot_change_self');
    expect((await as(quality).patch(`/risks/settings/committees/${committee.id}`).send({ memberRoleId: h.roles.quality_officer, revision: committee.revision }).expect(403)).body.code).toBe('cannot_change_self');
    expect((await as(quality).post('/committees').send({ code: `self_${run}`, name: { en: 'Self' }, chairRoleId: h.roles.quality_officer }).expect(403)).body.code).toBe('cannot_change_self');
    // Another role: fine.
    committee = (await as(quality).patch(`/committees/${committee.id}`).send({ memberRoleId: h.roles.cmtmember, chairRoleId: h.roles.cmtchair, revision: committee.revision }).expect(200)).body;
  });

  it('M2: writes no text of the minutes, place or reason in the audit trail', async () => {
    const secret = `Patient details ${run}`;
    let m = (await as(quality).post(`/committees/${committee.id}/meetings`).send({ meetingOn: shiftDay(today, 3), place: { en: `Room ${secret}` } }).expect(201)).body as Meeting;
    m = (await as(quality).patch(`/committees/meetings/${m.id}`).send({ place: { en: `Hall ${secret}` }, revision: m.revision }).expect(200)).body;
    m = (await as(quality).post(`/committees/meetings/${m.id}/items`).send({ title: { en: `Title ${secret}` }, discussion: { en: secret }, revision: m.revision }).expect(201)).body;
    m = (await as(quality).patch(`/committees/meetings/${m.id}/items/${m.items[0].id}`).send({ discussion: { en: `${secret} again` }, decision: { en: secret }, revision: m.revision }).expect(200)).body;
    await as(quality).post(`/committees/meetings/${m.id}/cancel`).send({ reason: secret, revision: m.revision }).expect(200);
    const all = [
      ...(await audits('committee_meeting_planned')),
      ...(await audits('committee_meeting_updated')),
      ...(await audits('committee_item_added')),
      ...(await audits('committee_item_updated')),
      ...(await audits('committee_meeting_cancelled')),
    ];
    expect(all.length).toBeGreaterThanOrEqual(5);
    expect(JSON.stringify(all)).not.toContain(run);
    expect((await audits('committee_item_updated')).at(-1)!.changes).toEqual({ itemId: m.items[0].id, changed: ['decision', 'discussion'] });
    expect((await audits('committee_meeting_updated')).at(-1)!.changes).toEqual({ changed: ['place'] });
    expect((await audits('committee_meeting_cancelled')).at(-1)!.changes).toMatchObject({ reasonGiven: true });
  });

  it('M3: the chair does not send minutes to themselves', async () => {
    let m = (await as(chair).post(`/committees/${committee.id}/meetings`).send({ meetingOn: today }).expect(201)).body as Meeting;
    m = (await as(chair).put(`/committees/meetings/${m.id}/attendees`).send({ attendees: [{ userId: chair.id, status: 'present' }], revision: m.revision }).expect(200)).body;
    m = (await as(chair).post(`/committees/meetings/${m.id}/items`).send({ title: { en: 'Item' }, revision: m.revision }).expect(201)).body;
    expect((await as(chair).post(`/committees/meetings/${m.id}/send`).send({ chairId: chair.id, revision: m.revision }).expect(409)).body.code).toBe('chair_is_preparer');
    // Another sends it to them.
    await as(quality).post(`/committees/meetings/${m.id}/send`).send({ chairId: chair.id, revision: m.revision }).expect(200);
  });

  it('M5: a view-only reader reads the header of minutes not signed, and signed minutes in full', async () => {
    const m = await sentMeeting(shiftDay(today, 10));
    const seen = (await as(viewer).get(`/committees/meetings/${m.id}`).expect(200)).body;
    expect(seen).toMatchObject({ id: m.id, status: 'awaiting_signature', headerOnly: true, items: [], attendees: [], mattersArising: [], contentHash: null });
    expect((await as(member).get(`/committees/meetings/${m.id}`).expect(200)).body.items).toHaveLength(1);
    await as(chair).post(`/committees/meetings/${m.id}/sign`).send({ password, contentHash: m.contentHash }).expect(200);
    const signed = (await as(viewer).get(`/committees/meetings/${m.id}`).expect(200)).body;
    expect(signed.headerOnly).toBeUndefined();
    expect(signed.items).toHaveLength(1);
  });

  it('L6: says before the signature that a proposed due day has passed', async () => {
    const m = await sentMeeting(shiftDay(today, 10));
    await bench.owner.db.update(committeeProposedActions).set({ dueOn: shiftDay(today, -1) }).where(eq(committeeProposedActions.meetingId, m.id));
    // Before the password is even tried.
    expect((await as(chair).post(`/committees/meetings/${m.id}/sign`).send({ password: 'wrong', contentHash: m.contentHash }).expect(409)).body).toEqual({ code: 'action_due_passed', itemIds: [m.items[0].id] });
    expect((await as(chair).post(`/committees/meetings/${m.id}/sign`).send({ password, contentHash: m.contentHash }).expect(409)).body.code).toBe('action_due_passed');
    expect((await as(quality).get(`/committees/meetings/${m.id}`).expect(200)).body.status).toBe('awaiting_signature');
  });

  it('L2: the database keeps a meeting’s shape, and the keys of its actions', async () => {
    const open = await sentMeeting(shiftDay(today, 10));
    await expect(bench.owner.db.update(committeeMeetings).set({ reference: 'CMT-1999-00001' }).where(eq(committeeMeetings.id, open.id))).rejects.toThrow();
    await expect(bench.owner.db.update(committeeMeetings).set({ createdBy: chair.id }).where(eq(committeeMeetings.id, open.id))).rejects.toThrow();
    await expect(bench.owner.db.update(committeeProposedActions).set({ actionId: randomUUID() }).where(eq(committeeProposedActions.meetingId, open.id))).rejects.toThrow();
    // A signed meeting's action named against another meeting's item.
    const signed = await sentMeeting(shiftDay(today, 10));
    await as(chair).post(`/committees/meetings/${signed.id}/sign`).send({ password, contentHash: signed.contentHash }).expect(200);
    await expect(
      bench.owner.db.update(actions).set({ committeeItemId: open.items[0].id }).where(eq(actions.committeeMeetingId, signed.id)),
    ).rejects.toThrow();
  });

  it('M4: puts the committee’s actions in the organization’s pack only', async () => {
    const month = monthOf(shiftDay(monthOf(today), -1)).slice(0, 7);
    const unitPack = (await as(quality).post('/reports/packs').send({ kind: 'monthly_quality', month, unitId: d1 }).expect(201)).body;
    const unitSent = (await as(quality).post(`/reports/packs/${unitPack.id}/submit`).send({ committeeId: committee.id, meetingOn: today, chairId: chair.id, revision: unitPack.revision }).expect(200)).body;
    expect(unitSent.content.committeeActions).toBeUndefined();
    const orgPack = (await as(quality).post('/reports/packs').send({ kind: 'monthly_quality', month }).expect(201)).body;
    const orgSent = (await as(quality).post(`/reports/packs/${orgPack.id}/submit`).send({ committeeId: committee.id, meetingOn: today, chairId: chair.id, revision: orgPack.revision }).expect(200)).body;
    expect(orgSent.content.committeeActions).toMatchObject({ open: expect.any(Number), overdue: 0 });
  });
});
