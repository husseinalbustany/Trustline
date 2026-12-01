import '../src/env.js';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import { CommitteeCheck } from '../src/committees/committee-check.service.js';
import { actions, auditLog, committeeMinuteItems, notifications, tenants } from '../src/database/schema.js';
import { dayOf, shiftDay } from '../src/i18n/time-zones.js';
import { monthOf } from '../src/reports/snapshots.service.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * Committees (docs/specs/committees.md): a committee's page, its meetings,
 * minutes signed by the chair, actions arising through the shared engine,
 * matters arising, the pack's "Actions from the committee" section, the
 * minutes' PDF and the day-before reminder.
 */
describe('committees: meetings, minutes and actions arising', () => {
  const run = randomBytes(4).toString('hex');
  const password = `hospital-pass-${run}`;
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let other: Hospital;
  let quality: Staff;
  let chair: Staff;
  let member: Staff;
  let viewer: Staff; // committees.view only
  let outsider: Staff;
  let otherQuality: Staff;
  let committeeId: string;
  let dir: string;
  let today: string;
  type Meeting = { id: string; reference: string; revision: number; status: string; contentHash: string | null; items: { id: string; proposedActions: { action: { reference: string } | null }[]; actions: { id: string; addedAfterSigning: boolean }[] }[]; mattersArising: { id: string; overdue: boolean }[] };
  let first: Meeting;
  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
    put: (url: string) => http().put(url).set('Cookie', who.cookie),
    patch: (url: string) => http().patch(url).set('Cookie', who.cookie),
    delete: (url: string) => http().delete(url).set('Cookie', who.cookie),
  });
  const day = (offset: number) => shiftDay(today, offset);
  const told = async (userId: string, kind: string) =>
    bench.owner.db
      .select({ data: notifications.data })
      .from(notifications)
      .where(and(eq(notifications.tenantId, h.id), eq(notifications.userId, userId), eq(notifications.kind, kind as 'committee_meeting_scheduled')));

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'committees-'));
    bench = await testBench('cmt', run);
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
    committeeId = (
      await http()
        .post('/risks/settings/committees')
        .set('Cookie', h.cookie)
        .send({ code: `quality_${run}`, name: { en: 'Quality and safety committee' }, memberRoleId: h.roles.cmtmember, chairRoleId: h.roles.cmtchair })
        .expect(201)
    ).body.id;
  }, 120_000);

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
    await bench?.close();
  });

  it('shows a committee to its members and readers only', async () => {
    await http().get('/committees').expect(401);
    await http().get(`/committees/${committeeId}`).expect(401);
    await as(outsider).get(`/committees/${committeeId}`).expect(404);
    await as(otherQuality).get(`/committees/${committeeId}`).expect(404);
    expect((await as(outsider).get('/committees').expect(200)).body.items.map((c: { id: string }) => c.id)).not.toContain(committeeId);
    const listed = (await as(member).get('/committees').expect(200)).body.items.find((c: { id: string }) => c.id === committeeId);
    expect(listed).toMatchObject({ role: 'member', openActions: 0, overdueActions: 0, nextMeeting: null });
    const page = (await as(viewer).get(`/committees/${committeeId}`).expect(200)).body;
    expect(page.members.chairs.map((m: { id: string }) => m.id)).toEqual([chair.id]);
    expect(page.members.members.map((m: { id: string }) => m.id)).toEqual([member.id]);
    expect(page.you).toEqual({ reads: true, prepares: false, chairs: false });
    expect(page).toMatchObject({ packs: [], meetings: [], openActions: [], mattersArising: [] });
    // A reader does not plan; nor a member; the chair does.
    await as(viewer).post(`/committees/${committeeId}/meetings`).send({ meetingOn: day(-1) }).expect(403);
    await as(member).post(`/committees/${committeeId}/meetings`).send({ meetingOn: day(-1) }).expect(403);
    await as(otherQuality).post(`/committees/${committeeId}/meetings`).send({ meetingOn: day(-1) }).expect(404);
    await as(chair).post(`/committees/${committeeId}/meetings`).send({ meetingOn: 'yesterday' }).expect(400);
    await as(chair).post(`/committees/${committeeId}/meetings`).send({ meetingOn: day(-1), extra: 1 }).expect(400);
    await as(chair).post(`/committees/${committeeId}/meetings`).send({ meetingOn: day(-1), place: { fr: 'Salle' } }).expect(400);
  });

  it('plans a meeting, records who came, and writes its minutes item by item', async () => {
    first = (await as(chair).post(`/committees/${committeeId}/meetings`).send({ meetingOn: day(-1), place: { en: 'Board room' } }).expect(201)).body;
    expect(first).toMatchObject({ status: 'planned', reference: expect.stringMatching(/^CMT-\d{4}-\d{5}$/), attendees: [], items: [] });
    expect(await told(member.id, 'committee_meeting_scheduled')).toHaveLength(1);
    await as(outsider).get(`/committees/meetings/${first.id}`).expect(404);
    await as(otherQuality).get(`/committees/meetings/${first.id}`).expect(404);
    expect((await as(quality).put(`/committees/meetings/${first.id}/attendees`).send({ attendees: [{ userId: outsider.id, status: 'present' }], revision: first.revision }).expect(400)).body.code).toBe('not_a_member');
    first = (await as(quality).put(`/committees/meetings/${first.id}/attendees`).send({ attendees: [{ userId: chair.id, status: 'present' }, { userId: member.id, status: 'apologies' }], revision: first.revision }).expect(200)).body;
    expect(first.status).toBe('draft');
    await as(quality).post(`/committees/meetings/${first.id}/items`).send({ title: { en: 'Falls' }, revision: 1 }).expect(409);
    first = (
      await as(quality)
        .post(`/committees/meetings/${first.id}/items`)
        .send({ title: { en: 'Falls on ward 3' }, discussion: { en: 'Falls rose in the month.\n\nNight staffing was short.' }, decision: { en: 'Review night staffing.' }, revision: first.revision })
        .expect(201)
    ).body;
    first = (await as(quality).post(`/committees/meetings/${first.id}/items`).send({ title: { en: 'Hand hygiene audit' }, revision: first.revision }).expect(201)).body;
    const [falls, hygiene] = first.items;
    expect((await as(quality).put(`/committees/meetings/${first.id}/items/${hygiene.id}/actions`).send({ actions: [{ title: { en: 'X' }, ownerId: member.id, dueOn: day(10) }], revision: first.revision }).expect(400)).body.code).toBe('no_decision');
    expect((await as(quality).put(`/committees/meetings/${first.id}/items/${falls.id}/actions`).send({ actions: [{ title: { en: 'X' }, ownerId: member.id, dueOn: day(-3) }], revision: first.revision }).expect(400)).body.code).toBe('due_in_past');
    first = (
      await as(quality)
        .put(`/committees/meetings/${first.id}/items/${falls.id}/actions`)
        .send({ actions: [{ title: { en: 'Review the night rota' }, ownerId: member.id, dueOn: day(10) }, { title: { en: 'Audit bed alarms' }, ownerId: chair.id, dueOn: day(20) }], revision: first.revision })
        .expect(200)
    ).body;
    expect(first.items[0].proposedActions).toHaveLength(2);
    first = (await as(quality).put(`/committees/meetings/${first.id}/items/order`).send({ itemIds: [hygiene.id, falls.id], revision: first.revision }).expect(200)).body;
    expect(first.items.map((i) => i.id)).toEqual([hygiene.id, falls.id]);
  });

  it('is sent to its chair, who alone signs; signing creates the actions and freezes the minutes', async () => {
    expect((await as(quality).post(`/committees/meetings/${first.id}/send`).send({ chairId: member.id, revision: first.revision }).expect(400)).body.code).toBe('chair_not_eligible');
    first = (await as(quality).post(`/committees/meetings/${first.id}/send`).send({ chairId: chair.id, revision: first.revision }).expect(200)).body;
    expect(first).toMatchObject({ status: 'awaiting_signature', contentHash: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect(await told(chair.id, 'committee_minutes_to_sign')).toHaveLength(1);
    // Frozen while it waits.
    expect((await as(quality).post(`/committees/meetings/${first.id}/items`).send({ title: { en: 'Late' }, revision: first.revision }).expect(409)).body.code).toBe('minutes_frozen');
    const sign = (who: Staff, body: Record<string, unknown>) => as(who).post(`/committees/meetings/${first.id}/sign`).send(body);
    expect((await sign(member, { password, contentHash: first.contentHash }).expect(403)).body.code).toBe('not_the_chair');
    await sign(chair, { password: 'wrong', contentHash: first.contentHash }).expect(401);
    expect((await sign(chair, { password, contentHash: '0'.repeat(64) }).expect(409)).body.code).toBe('content_changed');
    first = (await sign(chair, { password, contentHash: first.contentHash }).expect(200)).body;
    expect(first.status).toBe('signed');
    const falls = first.items[1];
    expect(falls.proposedActions.map((p) => p.action?.reference)).toEqual([expect.stringMatching(/^ACT-/), expect.stringMatching(/^ACT-/)]);
    expect(falls.actions.map((a) => a.addedAfterSigning)).toEqual([false, false]);
    const made = await bench.owner.db.select({ sourceType: actions.sourceType, meetingId: actions.committeeMeetingId, itemId: actions.committeeItemId }).from(actions).where(eq(actions.tenantId, h.id));
    expect(made).toEqual([
      { sourceType: 'committee', meetingId: first.id, itemId: falls.id },
      { sourceType: 'committee', meetingId: first.id, itemId: falls.id },
    ]);
    expect(await told(member.id, 'action_assigned')).toHaveLength(1);
    const [entry] = await bench.owner.db.select({ actorId: auditLog.actorId, changes: auditLog.changes }).from(auditLog).where(and(eq(auditLog.tenantId, h.id), eq(auditLog.action, 'committee_minutes_signed')));
    expect(entry).toMatchObject({ actorId: chair.id, changes: expect.objectContaining({ reference: first.reference, contentHash: first.contentHash }) });
    // Nothing of it changes now, in the API or the database.
    expect((await as(quality).post(`/committees/meetings/${first.id}/cancel`).send({ reason: 'Late', revision: first.revision }).expect(409)).body.code).toBe('minutes_frozen');
    await expect(bench.owner.db.update(committeeMinuteItems).set({ position: 9 }).where(eq(committeeMinuteItems.id, falls.id))).rejects.toThrow();
    // An action added afterwards, through the engine, says so.
    await as(member).post(`/committees/meetings/${first.id}/items/${falls.id}/actions`).send({ title: { en: 'More' }, ownerId: member.id, dueOn: day(30) }).expect(403);
    const added = (await as(chair).post(`/committees/meetings/${first.id}/items/${falls.id}/actions`).send({ title: { en: 'Check the alarms again' }, ownerId: member.id, dueOn: day(30) }).expect(201)).body;
    expect(added).toMatchObject({ addedAfterSigning: true, item: { id: falls.id }, meeting: { id: first.id } });
  });

  it('prints the signed minutes, and refuses minutes not signed', async () => {
    const pdf = await as(viewer)
      .get(`/committees/meetings/${first.id}/minutes.pdf`)
      .buffer(true)
      .parse((r, done) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => done(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(pdf.headers['x-content-sha256']).toMatch(/^[0-9a-f]{64}$/);
    const file = join(dir, 'minutes.pdf');
    await writeFile(file, pdf.body as Buffer);
    const text = execFileSync('pdftotext', ['-raw', file, '-'], { encoding: 'utf8' }).replace(/[⁦-⁩]/g, '').replace(/\s+/g, ' ');
    for (const words of ['Minutes', first.reference, 'Falls on ward 3', 'Night staffing was short.', 'Review night staffing.', 'Noted; no decision.', 'Review the night rota', 'Apologies']) {
      expect(text).toContain(words);
    }
    // The fingerprint, which may wrap at the end of the line.
    expect(text.replace(/ /g, '')).toContain(first.contentHash!);
    // The action added after signing is not in the minutes signed.
    expect(text).not.toContain('Check the alarms again');
    await as(outsider).get(`/committees/meetings/${first.id}/minutes.pdf`).expect(404);
    await as(viewer).get(`/committees/meetings/${first.id}/minutes.pdf?locale=fr`).expect(400);
    const later = (await as(quality).post(`/committees/${committeeId}/meetings`).send({ meetingOn: day(0) }).expect(201)).body;
    expect((await as(viewer).get(`/committees/meetings/${later.id}/minutes.pdf`).expect(409)).body.code).toBe('not_signed');
    const [printed] = await bench.owner.db.select({ changes: auditLog.changes }).from(auditLog).where(and(eq(auditLog.tenantId, h.id), eq(auditLog.action, 'committee_minutes_printed')));
    expect(printed.changes).toMatchObject({ reference: first.reference, locale: 'en' });
  });

  it('shows earlier meetings’ open actions as matters arising, overdue first, and keeps them with the minutes sent', async () => {
    // One of them overdue.
    const [late] = await bench.owner.db.select({ id: actions.id }).from(actions).where(and(eq(actions.tenantId, h.id), eq(actions.ownerId, chair.id)));
    await bench.owner.db.update(actions).set({ dueOn: day(-2) }).where(eq(actions.id, late.id));
    const page = (await as(member).get(`/committees/${committeeId}`).expect(200)).body;
    expect(page.openActions).toHaveLength(3);
    expect(page.openActions[0]).toMatchObject({ id: late.id, overdue: true });
    const [today_] = page.meetings.filter((m: { meetingOn: string }) => m.meetingOn === day(0));
    let second = (await as(member).get(`/committees/meetings/${today_.id}`).expect(200)).body as Meeting;
    expect(second.mattersArising.map((a) => a.id)).toEqual(page.openActions.map((a: { id: string }) => a.id));
    second = (await as(chair).put(`/committees/meetings/${second.id}/attendees`).send({ attendees: [{ userId: chair.id, status: 'present' }], revision: second.revision }).expect(200)).body;
    second = (await as(chair).post(`/committees/meetings/${second.id}/items`).send({ title: { en: 'Matters arising' }, decision: { en: 'Noted.' }, revision: second.revision }).expect(201)).body;
    second = (await as(quality).post(`/committees/meetings/${second.id}/send`).send({ chairId: chair.id, revision: second.revision }).expect(200)).body;
    // Completing one now does not change the list sent.
    await bench.owner.db.update(actions).set({ dueOn: day(5) }).where(eq(actions.id, late.id));
    const kept = (await as(member).get(`/committees/meetings/${second.id}`).expect(200)).body as Meeting;
    expect(kept.mattersArising[0]).toMatchObject({ id: late.id, overdue: true });
    await bench.owner.db.update(actions).set({ dueOn: day(-2) }).where(eq(actions.id, late.id));
  });

  it('puts the committee’s actions in the pack sent to it', async () => {
    const lastMonth = monthOf(shiftDay(monthOf(today), -1));
    const pack = (await as(quality).post('/reports/packs').send({ kind: 'monthly_quality', month: lastMonth.slice(0, 7) }).expect(201)).body;
    const sent = (await as(quality).post(`/reports/packs/${pack.id}/submit`).send({ committeeId, meetingOn: day(0), chairId: chair.id, revision: pack.revision }).expect(200)).body;
    expect(sent.content.committeeActions).toMatchObject({ open: 3, overdue: 1, completedInMonth: 0, overdueList: [expect.objectContaining({ dueOn: day(-2), meeting: first.reference })] });
    const issued = (await as(chair).post(`/reports/packs/${pack.id}/sign`).send({ password, contentHash: sent.contentHash, noFiguresConfirmed: true }).expect(200)).body;
    expect(issued.status).toBe('issued');
    expect((await as(viewer).get(`/committees/${committeeId}`).expect(200)).body.packs.map((p: { id: string }) => p.id)).toEqual([pack.id]);
    // A meeting presents it; another committee's pack is refused.
    const planned = (await as(quality).post(`/committees/${committeeId}/meetings`).send({ meetingOn: day(7), packId: pack.id }).expect(201)).body;
    expect(planned.pack).toMatchObject({ id: pack.id, number: sent.number });
    await as(quality).post(`/committees/${committeeId}/meetings`).send({ meetingOn: day(7), packId: first.id }).expect(400);
  });

  it('reminds the members the day before, once, and a cancelled meeting is fixed', async () => {
    const tomorrow = (await as(quality).post(`/committees/${committeeId}/meetings`).send({ meetingOn: day(1) }).expect(201)).body;
    const check = bench.app.get(CommitteeCheck);
    const before = (await told(member.id, 'committee_meeting_tomorrow')).length;
    await check.run(new Date(), [h.id]);
    await check.run(new Date(), [h.id]);
    const after = await told(member.id, 'committee_meeting_tomorrow');
    expect(after).toHaveLength(before + 1);
    expect(after.at(-1)!.data).toMatchObject({ meetingId: tomorrow.id, mattersArising: 3 });
    const cancelled = (await as(quality).post(`/committees/meetings/${tomorrow.id}/cancel`).send({ reason: 'Chair away', revision: tomorrow.revision }).expect(200)).body;
    expect(cancelled).toMatchObject({ status: 'cancelled', cancelled: { reason: 'Chair away' } });
    expect((await as(quality).patch(`/committees/meetings/${tomorrow.id}`).send({ meetingOn: day(2), revision: cancelled.revision }).expect(409)).body.code).toBe('minutes_frozen');
  });
});
