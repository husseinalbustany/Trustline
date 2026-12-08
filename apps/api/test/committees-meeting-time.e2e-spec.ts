import '../src/env.js';
import { randomBytes } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { auditLog, committeeMeetings, tenants } from '../src/database/schema.js';
import { dayOf, shiftDay } from '../src/i18n/time-zones.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * A committee meeting's time of day (calendar contract; security review 44,
 * decision 2): optional, `HH:mm` on the client's clock, kept beside the day,
 * audited, answered wherever the day is, and part of what the chair signs
 * when given.
 */
describe('committees: a meeting’s time of day', () => {
  const run = randomBytes(4).toString('hex');
  const password = `hospital-pass-${run}`;
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let other: Hospital;
  let quality: Staff;
  let chair: Staff;
  let member: Staff;
  let otherQuality: Staff;
  let committeeId: string;
  let today: string;
  type Meeting = { id: string; revision: number; status: string; meetingOn: string; startsAtTime: string | null; contentHash: string | null; items: { id: string }[] };
  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
    put: (url: string) => http().put(url).set('Cookie', who.cookie),
    patch: (url: string) => http().patch(url).set('Cookie', who.cookie),
  });
  const audits = (action: string, id: string) =>
    bench.owner.db
      .select({ changes: auditLog.changes })
      .from(auditLog)
      .where(and(eq(auditLog.tenantId, h.id), eq(auditLog.action, action), eq(auditLog.entityId, id)));
  const plan = (body: object) => as(quality).post(`/committees/${committeeId}/meetings`).send(body);
  const calendarOf = async (who: Staff, id: string) => {
    const { body } = await as(who).get(`/calendar?from=${shiftDay(today, -5)}&to=${shiftDay(today, 40)}&scope=all&types=committee_meeting`).expect(200);
    return (body.items as { id: string; date: string; time?: string }[]).find((i) => i.id === id);
  };

  beforeAll(async () => {
    bench = await testBench('cmttime', run);
    h = await bench.createHospital('main');
    other = await bench.createHospital('other');
    const [tenant] = await bench.owner.db.select({ timeZone: tenants.timeZone }).from(tenants).where(eq(tenants.id, h.id));
    today = dayOf(new Date(), tenant.timeZone);
    await bench.createRole(h, 'cmtchair', ['reports.view']);
    await bench.createRole(h, 'cmtmember', ['incidents.report']);
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    chair = await bench.createStaff(h, 'chair', [{ role: 'reporter', orgUnitId: null }, { role: 'cmtchair', orgUnitId: null }]);
    member = await bench.createStaff(h, 'member', [{ role: 'reporter', orgUnitId: null }, { role: 'cmtmember', orgUnitId: null }]);
    otherQuality = await bench.createStaff(other, 'quality', { role: 'quality_officer', orgUnitId: null });
    committeeId = (await as(quality).post('/committees').send({ code: `quality_${run}`, name: { en: 'Quality committee' }, memberRoleId: h.roles.cmtmember, chairRoleId: h.roles.cmtchair }).expect(201)).body.id;
  }, 120_000);

  afterAll(() => bench?.close());

  it('takes only HH:mm, 24 hours, or none', async () => {
    for (const startsAtTime of ['9:30', '24:00', '09:60', '09:30:00', '9.30', '0930', ' 09:30', '09:30 PM', '', 930, true]) {
      await plan({ meetingOn: shiftDay(today, 5), startsAtTime }).expect(400);
    }
    const none = (await plan({ meetingOn: shiftDay(today, 5) }).expect(201)).body as Meeting;
    expect(none.startsAtTime).toBeNull();
    const explicit = (await plan({ meetingOn: shiftDay(today, 5), startsAtTime: null }).expect(201)).body as Meeting;
    expect(explicit.startsAtTime).toBeNull();
    for (const startsAtTime of ['25:00', '09:30:00']) await as(quality).patch(`/committees/meetings/${none.id}`).send({ startsAtTime, revision: none.revision }).expect(400);
    for (const startsAtTime of ['00:00', '23:59']) {
      expect((await plan({ meetingOn: shiftDay(today, 6), startsAtTime }).expect(201)).body.startsAtTime).toBe(startsAtTime);
    }
  });

  it('keeps the time given when planning, answers it wherever the day is, and audits it', async () => {
    const m = (await plan({ meetingOn: shiftDay(today, 7), startsAtTime: '09:30' }).expect(201)).body as Meeting;
    expect(m).toMatchObject({ meetingOn: shiftDay(today, 7), startsAtTime: '09:30', status: 'planned' });
    // As the column keeps it: a time with no zone.
    const [row] = await bench.owner.db.select({ time: committeeMeetings.startsAtTime }).from(committeeMeetings).where(eq(committeeMeetings.id, m.id));
    expect(row.time).toBe('09:30:00');
    expect((await as(member).get(`/committees/meetings/${m.id}`).expect(200)).body.startsAtTime).toBe('09:30');
    const page = (await as(member).get(`/committees/${committeeId}`).expect(200)).body;
    expect(page.meetings.find((x: { id: string }) => x.id === m.id)).toMatchObject({ meetingOn: shiftDay(today, 7), startsAtTime: '09:30' });
    expect((await audits('committee_meeting_planned', m.id))[0].changes).toMatchObject({ meetingOn: shiftDay(today, 7), startsAtTime: '09:30' });
    // The calendar: `time` for the meeting, in either scope.
    expect(await calendarOf(member, m.id)).toMatchObject({ date: shiftDay(today, 7), time: '09:30' });
    expect(await calendarOf(quality, m.id)).toMatchObject({ time: '09:30' });
    // Another hospital: nothing of it.
    await as(otherQuality).get(`/committees/meetings/${m.id}`).expect(404);
    await as(otherQuality).patch(`/committees/meetings/${m.id}`).send({ startsAtTime: '10:00', revision: m.revision }).expect(404);
    expect(await calendarOf(otherQuality, m.id)).toBeUndefined();
  });

  it('changes and clears the time, audited as the day is; the same time again changes nothing', async () => {
    let m = (await plan({ meetingOn: shiftDay(today, 8), startsAtTime: '09:30' }).expect(201)).body as Meeting;
    // A member does not change it; nor a stale revision.
    await as(member).patch(`/committees/meetings/${m.id}`).send({ startsAtTime: '10:00', revision: m.revision }).expect(403);
    await as(quality).patch(`/committees/meetings/${m.id}`).send({ startsAtTime: '10:00', revision: m.revision + 1 }).expect(409);
    const same = (await as(quality).patch(`/committees/meetings/${m.id}`).send({ startsAtTime: '09:30', revision: m.revision }).expect(200)).body as Meeting;
    expect(same.revision).toBe(m.revision);
    expect(await audits('committee_meeting_updated', m.id)).toHaveLength(0);
    m = (await as(quality).patch(`/committees/meetings/${m.id}`).send({ startsAtTime: '14:05', revision: m.revision }).expect(200)).body;
    expect(m.startsAtTime).toBe('14:05');
    expect(await audits('committee_meeting_updated', m.id)).toEqual([{ changes: { startsAtTime: '14:05', changed: ['startsAtTime'] } }]);
    expect((await calendarOf(member, m.id))!.time).toBe('14:05');
    // Another field alone leaves the time as it is.
    m = (await as(quality).patch(`/committees/meetings/${m.id}`).send({ meetingOn: shiftDay(today, 9), revision: m.revision }).expect(200)).body;
    expect(m).toMatchObject({ meetingOn: shiftDay(today, 9), startsAtTime: '14:05' });
    m = (await as(quality).patch(`/committees/meetings/${m.id}`).send({ startsAtTime: null, revision: m.revision }).expect(200)).body;
    expect(m.startsAtTime).toBeNull();
    expect((await audits('committee_meeting_updated', m.id)).map((a) => a.changes)).toContainEqual({ startsAtTime: null, changed: ['startsAtTime'] });
    const item = await calendarOf(member, m.id);
    expect(item).toBeDefined();
    expect(item).not.toHaveProperty('time');
  });

  it('is part of what the chair signs, and cannot change after the minutes are sent', async () => {
    let m = (await plan({ meetingOn: today, startsAtTime: '08:15' }).expect(201)).body as Meeting;
    m = (await as(quality).put(`/committees/meetings/${m.id}/attendees`).send({ attendees: [{ userId: chair.id, status: 'present' }], revision: m.revision }).expect(200)).body;
    m = (await as(quality).post(`/committees/meetings/${m.id}/items`).send({ title: { en: 'Falls' }, revision: m.revision }).expect(201)).body;
    m = (await as(quality).post(`/committees/meetings/${m.id}/send`).send({ chairId: chair.id, revision: m.revision }).expect(200)).body;
    expect(m).toMatchObject({ status: 'awaiting_signature', startsAtTime: '08:15' });
    expect((await as(quality).patch(`/committees/meetings/${m.id}`).send({ startsAtTime: '11:00', revision: m.revision })).status).toBeGreaterThanOrEqual(400);
    // A time changed under the signature is noticed: the hash no longer matches.
    await bench.owner.db.update(committeeMeetings).set({ startsAtTime: '11:00' }).where(eq(committeeMeetings.id, m.id));
    expect((await as(chair).post(`/committees/meetings/${m.id}/sign`).send({ password, contentHash: m.contentHash }).expect(409)).body.code).toBe('content_changed');
    await bench.owner.db.update(committeeMeetings).set({ startsAtTime: '08:15' }).where(eq(committeeMeetings.id, m.id));
    const signed = (await as(chair).post(`/committees/meetings/${m.id}/sign`).send({ password, contentHash: m.contentHash }).expect(200)).body as Meeting;
    expect(signed).toMatchObject({ status: 'signed', startsAtTime: '08:15' });
    const [kept] = await bench.owner.db.select({ content: committeeMeetings.signedContent }).from(committeeMeetings).where(eq(committeeMeetings.id, m.id));
    expect(kept.content).toMatchObject({ meetingOn: today, startsAtTime: '08:15' });
    // Done, on the calendar, with its time.
    expect(await calendarOf(member, m.id)).toMatchObject({ time: '08:15', state: 'done' });
  });

  it('leaves what is signed for a meeting with no time as it was before the column', async () => {
    let m = (await plan({ meetingOn: today }).expect(201)).body as Meeting;
    m = (await as(quality).put(`/committees/meetings/${m.id}/attendees`).send({ attendees: [{ userId: chair.id, status: 'present' }], revision: m.revision }).expect(200)).body;
    m = (await as(quality).post(`/committees/meetings/${m.id}/items`).send({ title: { en: 'Falls' }, revision: m.revision }).expect(201)).body;
    m = (await as(quality).post(`/committees/meetings/${m.id}/send`).send({ chairId: chair.id, revision: m.revision }).expect(200)).body;
    await as(chair).post(`/committees/meetings/${m.id}/sign`).send({ password, contentHash: m.contentHash }).expect(200);
    const [kept] = await bench.owner.db.select({ content: committeeMeetings.signedContent }).from(committeeMeetings).where(eq(committeeMeetings.id, m.id));
    expect(kept.content).not.toHaveProperty('startsAtTime');
  });
});
