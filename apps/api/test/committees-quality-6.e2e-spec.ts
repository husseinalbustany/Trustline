import '../src/env.js';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq, sql } from 'drizzle-orm';
import { CommitteeCheck } from '../src/committees/committee-check.service.js';
import { auditLog, committeeMeetings, committees, notifications, tenants } from '../src/database/schema.js';
import { dayOf, shiftDay } from '../src/i18n/time-zones.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * Quality review 6 of committees: minutes that stall (C1), real attendance
 * and a quorum (C2), names as signed (C3), every action a committee decided
 * (C4), and how often it meets (C5).
 */
describe('committees: quality review 6', () => {
  const run = randomBytes(4).toString('hex');
  const password = `hospital-pass-${run}`;
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let quality: Staff;
  let chair: Staff;
  let member: Staff;
  let member2: Staff;
  let guest: Staff; // staff, not a member
  let today: string;
  let dir: string;
  let committee: { id: string; revision: number };
  type Meeting = { id: string; reference: string; revision: number; status: string; contentHash: string | null; items: { id: string; actions: { id: string; status: string }[] }[] };
  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
    put: (url: string) => http().put(url).set('Cookie', who.cookie),
    patch: (url: string) => http().patch(url).set('Cookie', who.cookie),
  });
  const told = (userId: string, kind: string) =>
    bench.owner.db
      .select({ data: notifications.data })
      .from(notifications)
      .where(and(eq(notifications.tenantId, h.id), eq(notifications.userId, userId), sql`${notifications.kind}::text = ${kind}`));
  const pdfText = async (id: string) => {
    const res = await as(member)
      .get(`/committees/meetings/${id}/minutes.pdf`)
      .buffer(true)
      .parse((r, done) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => done(null, Buffer.concat(chunks)));
      })
      .expect(200);
    const file = join(dir, `${id}.pdf`);
    await writeFile(file, res.body as Buffer);
    return execFileSync('pdftotext', ['-raw', file, '-'], { encoding: 'utf8' }).replace(/[⁦-⁩]/g, '').replace(/\s+/g, ' ');
  };
  /** A meeting written and attended, ready to send. */
  async function written(meetingOn: string, attendance?: Record<string, unknown>): Promise<Meeting> {
    let m = (await as(quality).post(`/committees/${committee.id}/meetings`).send({ meetingOn }).expect(201)).body as Meeting;
    m = (
      await as(quality)
        .put(`/committees/meetings/${m.id}/attendees`)
        .send({ attendees: [{ userId: chair.id, status: 'present' }, { userId: member.id, status: 'present' }], revision: m.revision, ...attendance })
        .expect(200)
    ).body;
    m = (await as(quality).post(`/committees/meetings/${m.id}/items`).send({ title: { en: 'Falls' }, decision: { en: 'Act.' }, revision: m.revision }).expect(201)).body;
    return (
      await as(quality)
        .put(`/committees/meetings/${m.id}/items/${m.items[0].id}/actions`)
        .send({ actions: [{ title: { en: 'Review the rota' }, ownerId: member.id, dueOn: shiftDay(today, 20) }], revision: m.revision })
        .expect(200)
    ).body;
  }

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'committees-q6-'));
    bench = await testBench('cq6', run);
    h = await bench.createHospital('main');
    const [tenant] = await bench.owner.db.select({ timeZone: tenants.timeZone }).from(tenants).where(eq(tenants.id, h.id));
    today = dayOf(new Date(), tenant.timeZone);
    await bench.createRole(h, 'cmtchair', ['reports.view']);
    await bench.createRole(h, 'cmtmember', ['incidents.report']);
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    chair = await bench.createStaff(h, 'chair', [{ role: 'reporter', orgUnitId: null }, { role: 'cmtchair', orgUnitId: null }]);
    member = await bench.createStaff(h, 'member', [{ role: 'reporter', orgUnitId: null }, { role: 'cmtmember', orgUnitId: null }]);
    member2 = await bench.createStaff(h, 'membertwo', [{ role: 'reporter', orgUnitId: null }, { role: 'cmtmember', orgUnitId: null }]);
    guest = await bench.createStaff(h, 'guest', { role: 'reporter', orgUnitId: null });
    committee = (
      await as(quality)
        .post('/committees')
        .send({ code: `quality_${run}`, name: { en: 'Quality committee' }, memberRoleId: h.roles.cmtmember, chairRoleId: h.roles.cmtchair, quorum: 3, minutesDueDays: 2 })
        .expect(201)
    ).body;
  }, 120_000);

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
    await bench?.close();
  });

  it('C2: records who was absent and who else attended, a quorum line, and who prepared the minutes', async () => {
    await as(quality).post(`/committees/${committee.id}/meetings`).send({ meetingOn: today, quorum: 2 }).expect(400);
    const base = (await as(quality).post(`/committees/${committee.id}/meetings`).send({ meetingOn: today }).expect(201)).body as Meeting;
    const set = (body: Record<string, unknown>) => as(quality).put(`/committees/meetings/${base.id}/attendees`).send({ revision: base.revision, ...body });
    expect((await set({ attendees: [], inAttendance: [{ userId: member.id }] }).expect(400)).body.code).toBe('member_in_attendance');
    await set({ attendees: [], inAttendance: [{ userId: guest.id, name: 'Both' }] }).expect(400);
    await set({ attendees: [{ userId: member.id, status: 'late' }] }).expect(400);
    const m = (
      await set({
        attendees: [{ userId: chair.id, status: 'present' }, { userId: member.id, status: 'present' }, { userId: member2.id, status: 'absent' }],
        inAttendance: [{ userId: guest.id }, { name: `Dr Visitor ${run}` }],
      }).expect(200)
    ).body;
    expect(m.attendees).toEqual(expect.arrayContaining([expect.objectContaining({ id: member2.id, status: 'absent' })]));
    expect(m.inAttendance).toEqual([{ userId: guest.id, name: { en: guest.name } }, { userId: null, name: `Dr Visitor ${run}` }]);
    expect(m.quorum).toEqual({ required: 3, present: 2, met: false });
    expect(m.preparedBy).toMatchObject({ id: quality.id });
    const [entry] = await bench.owner.db.select({ changes: auditLog.changes }).from(auditLog).where(and(eq(auditLog.tenantId, h.id), eq(auditLog.action, 'committee_attendees_set'), eq(auditLog.entityId, base.id)));
    expect(entry.changes).toMatchObject({ absent: [member2.id], inAttendance: [guest.id], outsiders: 1 });
    expect(JSON.stringify(entry.changes)).not.toContain('Visitor');
  });

  it('C1: a sending back says why and tells who sent the minutes; minutes not sent, then not signed, are reminded once', async () => {
    let m = await written(shiftDay(today, -3));
    const check = bench.app.get(CommitteeCheck);
    await check.run(new Date(), [h.id]);
    await check.run(new Date(), [h.id]);
    // Two days after the meeting, not sent: who planned it is told, once.
    expect(await told(quality.id, 'committee_minutes_not_sent')).toEqual([{ data: expect.objectContaining({ meetingId: m.id, days: 2 }) }]);
    m = (await as(quality).post(`/committees/meetings/${m.id}/send`).send({ chairId: chair.id, revision: m.revision }).expect(200)).body;
    await as(chair).post(`/committees/meetings/${m.id}/return`).send({ revision: m.revision }).expect(400);
    m = (await as(chair).post(`/committees/meetings/${m.id}/return`).send({ comment: `Item 1 needs the figures ${run}`, revision: m.revision }).expect(200)).body;
    expect(m).toMatchObject({ status: 'draft', returned: { comment: `Item 1 needs the figures ${run}`, by: { id: chair.id } } });
    const returned = await told(quality.id, 'committee_minutes_returned');
    expect(returned).toEqual([{ data: expect.objectContaining({ meetingId: m.id, reference: m.reference }) }]);
    expect(JSON.stringify(returned)).not.toContain(run);
    const audits = await bench.owner.db.select({ changes: auditLog.changes }).from(auditLog).where(and(eq(auditLog.tenantId, h.id), eq(auditLog.action, 'committee_minutes_returned')));
    expect(audits.at(-1)!.changes).toMatchObject({ reasonGiven: true });
    expect(JSON.stringify(audits)).not.toContain(run);
    // A member reads the minutes, not the comment.
    expect((await as(member).get(`/committees/meetings/${m.id}`).expect(200)).body.returned).toBeNull();
    // Sent again, and not signed a week later: the chair is told, once.
    m = (await as(quality).post(`/committees/meetings/${m.id}/send`).send({ chairId: chair.id, revision: m.revision }).expect(200)).body;
    await bench.owner.db.execute(sql`update committee_meetings set sent_at = now() - interval '8 days' where id = ${m.id}::uuid`);
    await check.run(new Date(), [h.id]);
    await check.run(new Date(), [h.id]);
    expect(await told(chair.id, 'committee_minutes_signature_due')).toEqual([{ data: expect.objectContaining({ meetingId: m.id, days: 7 }) }]);
  });

  it('C3: prints the names as signed, the actions added after signing, and the effectiveness wording', async () => {
    let m = await written(today, { inAttendance: [{ userId: guest.id }] });
    m = (await as(quality).post(`/committees/meetings/${m.id}/send`).send({ chairId: chair.id, revision: m.revision }).expect(200)).body;
    m = (await as(chair).post(`/committees/meetings/${m.id}/sign`).send({ password, contentHash: m.contentHash }).expect(200)).body;
    await as(chair).post(`/committees/meetings/${m.id}/items/${m.items[0].id}/actions`).send({ title: { en: 'Later' }, ownerId: member.id, dueOn: shiftDay(today, 30) }).expect(201);
    // Renamed after signing: the minutes keep the name they were signed with.
    await http().patch(`/users/${member.id}`).set('Cookie', h.cookie).send({ name: { en: `Renamed ${run}` } }).expect(200);
    await bench.owner.db.update(committees).set({ name: { en: `Renamed committee ${run}` } }).where(eq(committees.id, committee.id));
    const view = (await as(member).get(`/committees/meetings/${m.id}`).expect(200)).body;
    expect(view.committee.name).toEqual({ en: 'Quality committee' });
    expect(view.attendees.find((a: { id: string }) => a.id === member.id).name).toEqual({ en: member.name });
    expect(view.addedAfterSigning).toBe(1);
    const [row] = await bench.owner.db.select({ signedContent: committeeMeetings.signedContent }).from(committeeMeetings).where(eq(committeeMeetings.id, m.id));
    expect(row.signedContent).toMatchObject({ names: { committee: { en: 'Quality committee' } } });
    expect(row.signedContent).not.toHaveProperty('salt');
    const text = await pdfText(m.id);
    expect(text).toContain(member.name);
    expect(text).not.toContain(`Renamed ${run}`);
    expect(text).toContain('Actions added after the minutes were signed, not part of them: 1');
    expect(text).toContain('In attendance');
    expect(text).toContain('Prepared by');
    expect(text).toMatch(/Quorum 2 of the 3 members required present: quorum not met/);
    await http().patch(`/users/${member.id}`).set('Cookie', h.cookie).send({ name: { en: member.name } }).expect(200);
    await bench.owner.db.update(committees).set({ name: { en: 'Quality committee' } }).where(eq(committees.id, committee.id));
  });

  it('C4: lists every action the committee decided, and the tracker filters by committee', async () => {
    const page = (await as(member).get(`/committees/${committee.id}`).expect(200)).body;
    const [one] = page.openActions as { id: string }[];
    const action = (await as(member).get(`/actions/${one.id}`).expect(200)).body;
    await as(member).post(`/actions/${one.id}/complete`).send({ revision: action.revision, note: 'Done.' }).expect(200);
    const after = (await as(member).get(`/committees/${committee.id}`).expect(200)).body;
    expect(after.openActions.map((a: { id: string }) => a.id)).not.toContain(one.id);
    expect(after.allActions).toEqual(expect.arrayContaining([expect.objectContaining({ id: one.id, status: 'completed' })]));
    expect(after.allActions.length).toBe(after.openActions.length + 1);
    const tracked = (await as(quality).get(`/actions?committeeId=${committee.id}&pageSize=200`).expect(200)).body.items as { id: string }[];
    expect(tracked.map((a) => a.id).sort()).toEqual(after.allActions.map((a: { id: string }) => a.id).sort());
    await as(quality).get('/actions?committeeId=nope').expect(400);
  });

  it('C5: says when a committee has not met in its frequency, and tells those who keep committees once', async () => {
    const other = (await as(quality).post('/committees').send({ code: `board_${run}`, name: { en: 'Board' }, frequency: 'quarterly' }).expect(201)).body;
    await as(quality).post('/committees').send({ code: `bad_${run}`, name: { en: 'Bad' }, frequency: 'weekly' }).expect(400);
    expect((await as(quality).get(`/committees/${other.id}`).expect(200)).body.cadence).toMatchObject({ frequency: 'quarterly', lastMetOn: null, notMet: false });
    await bench.owner.db.execute(sql`update committees set created_at = now() - interval '4 months' where id = ${other.id}::uuid`);
    const page = (await as(quality).get(`/committees/${other.id}`).expect(200)).body;
    expect(page.cadence).toMatchObject({ frequency: 'quarterly', lastMetOn: null, notMet: true, dueBy: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });
    expect((await as(quality).get('/committees').expect(200)).body.items.find((c: { id: string }) => c.id === other.id)).toMatchObject({ notMet: true });
    const check = bench.app.get(CommitteeCheck);
    await check.run(new Date(), [h.id]);
    await check.run(new Date(), [h.id]);
    const notices = (await told(quality.id, 'committee_not_met')).filter((n) => (n.data as { committeeId: string }).committeeId === other.id);
    expect(notices).toEqual([{ data: expect.objectContaining({ frequency: 'quarterly', dueBy: page.cadence.dueBy }) }]);
    // Meeting resets it.
    await as(quality).post(`/committees/${other.id}/meetings`).send({ meetingOn: today }).expect(201);
    expect((await as(quality).get(`/committees/${other.id}`).expect(200)).body.cadence).toMatchObject({ lastMetOn: today, notMet: false });
  });
});
