import '../src/env.js';
import { randomBytes } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { committeeItemRecords, tenants } from '../src/database/schema.js';
import { dayOf, shiftDay } from '../src/i18n/time-zones.js';
import { monthOf } from '../src/reports/snapshots.service.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * The records a minute item discussed, from the side of the readers a
 * security review asks about: an external reviewer, a member of another
 * committee, a reader limited to another unit, minutes cancelled, and the
 * pack's list of records discussed, read only by the pack's readers.
 */
describe('committees: the records discussed, by reader', () => {
  const run = randomBytes(4).toString('hex');
  const password = `hospital-pass-${run}`;
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let quality: Staff;
  let chair: Staff;
  let member: Staff;
  let reviewer: Staff; // the built-in External reviewer
  let otherMember: Staff; // member of another committee; reads every incident
  let d2Reader: Staff; // committees.view; reads records of D2 only
  let d2Chair: Staff; // chairs (so prepares) the committee; reads records of D2 only
  let d1Reports: Staff; // reports.view over D1 only
  let d2Unit: string;
  let today: string;
  let lastMonth: string;
  let committee: { id: string };
  let incident: { id: string; reference: string };
  let investigation: { id: string; reference: string };
  let risk: { id: string; reference: string };
  type Record = { type: string; id: string | null; reference: string; canOpen: boolean };
  type Meeting = { id: string; revision: number; status: string; contentHash: string | null; headerOnly?: true; items: { id: string; records: Record[] }[] };
  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
    put: (url: string) => http().put(url).set('Cookie', who.cookie),
    patch: (url: string) => http().patch(url).set('Cookie', who.cookie),
  });
  const all = () => [
    { type: 'incident', id: incident.id },
    { type: 'investigation', id: investigation.id },
    { type: 'risk', id: risk.id },
  ];
  const recordsOf = (m: Meeting) => `/committees/meetings/${m.id}/items/${m.items[0].id}/records`;
  const discussed = (r: { type: string; id: string }) => `/committees/discussed?type=${r.type}&id=${r.id}`;
  async function meetingWithRecords(meetingOn = today): Promise<Meeting> {
    let m = (await as(quality).post(`/committees/${committee.id}/meetings`).send({ meetingOn }).expect(201)).body as Meeting;
    m = (await as(quality).put(`/committees/meetings/${m.id}/attendees`).send({ attendees: [{ userId: chair.id, status: 'present' }], revision: m.revision }).expect(200)).body;
    m = (await as(quality).post(`/committees/meetings/${m.id}/items`).send({ title: { en: 'Falls' }, decision: { en: 'Noted.' }, revision: m.revision }).expect(201)).body;
    return (await as(quality).put(recordsOf(m)).send({ records: all(), revision: m.revision }).expect(200)).body;
  }
  async function signed(meetingOn = today): Promise<Meeting> {
    let m = await meetingWithRecords(meetingOn);
    m = (await as(quality).post(`/committees/meetings/${m.id}/send`).send({ chairId: chair.id, revision: m.revision }).expect(200)).body;
    await as(chair).post(`/committees/meetings/${m.id}/sign`).send({ password, contentHash: m.contentHash }).expect(200);
    return (await as(quality).get(`/committees/meetings/${m.id}`).expect(200)).body;
  }

  beforeAll(async () => {
    bench = await testBench('cmreach', run);
    h = await bench.createHospital('main');
    const [tenant] = await bench.owner.db.select({ timeZone: tenants.timeZone }).from(tenants).where(eq(tenants.id, h.id));
    today = dayOf(new Date(), tenant.timeZone);
    lastMonth = monthOf(shiftDay(monthOf(today), -1));
    const d1 = await bench.createUnit(h, 'department', 'D1', null);
    const d2 = await bench.createUnit(h, 'department', 'D2', null);
    d2Unit = d2;
    await bench.createRole(h, 'cmtchair', ['reports.view']);
    await bench.createRole(h, 'cmtmember', ['incidents.report']);
    await bench.createRole(h, 'icchair', ['reports.view']);
    await bench.createRole(h, 'icmember', ['incidents.report']);
    await bench.createRole(h, 'cmtviewer', ['committees.view']);
    await bench.createRole(h, 'allincidents', ['incidents.view']);
    await bench.createRole(h, 'unitreader', ['incidents.view', 'investigations.view', 'risks.view']);
    await bench.createRole(h, 'unitreports', ['reports.view']);
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    chair = await bench.createStaff(h, 'chair', [{ role: 'reporter', orgUnitId: null }, { role: 'cmtchair', orgUnitId: null }]);
    member = await bench.createStaff(h, 'member', [{ role: 'reporter', orgUnitId: null }, { role: 'cmtmember', orgUnitId: null }]);
    reviewer = await bench.createStaff(h, 'reviewer', { role: 'external_reviewer', orgUnitId: null });
    await bench.owner.db.execute(sql`update users set kind = 'external_reviewer', access_from = ${shiftDay(today, -1)}::date, access_until = ${shiftDay(today, 4)}::date where id = ${reviewer.id}`);
    otherMember = await bench.createStaff(h, 'othermember', [{ role: 'icmember', orgUnitId: null }, { role: 'allincidents', orgUnitId: null }]);
    d2Reader = await bench.createStaff(h, 'd2reader', [{ role: 'cmtviewer', orgUnitId: null }, { role: 'unitreader', orgUnitId: d2 }]);
    d2Chair = await bench.createStaff(h, 'd2chair', [{ role: 'cmtchair', orgUnitId: null }, { role: 'unitreader', orgUnitId: d2 }]);
    d1Reports = await bench.createStaff(h, 'd1reports', [{ role: 'reporter', orgUnitId: d1 }, { role: 'unitreports', orgUnitId: d1 }]);
    committee = (
      await as(quality).post('/committees').send({ code: `quality_${run}`, name: { en: 'Quality committee' }, memberRoleId: h.roles.cmtmember, chairRoleId: h.roles.cmtchair }).expect(201)
    ).body;
    // Another committee, of which otherMember is a member.
    await as(quality).post('/committees').send({ code: `infection_${run}`, name: { en: 'Infection committee' }, memberRoleId: h.roles.icmember, chairRoleId: h.roles.icchair }).expect(201);

    const nurse = await bench.createStaff(h, 'nurse', { role: 'reporter', orgUnitId: d1 });
    const d1Manager = await bench.createStaff(h, 'd1manager', { role: 'department_manager', orgUnitId: d1 });
    incident = (
      await as(nurse)
        .post('/incidents')
        .send({ type: 'incident', categoryId: Object.values(h.categories)[0], orgUnitId: d1, occurredAt: new Date(Date.now() - 3_600_000).toISOString(), description: `A fall ${run}.`, harmLevel: 'moderate', anonymous: false })
        .expect(201)
    ).body;
    await as(quality).post(`/incidents/${incident.id}/triage`).send({ harmLevel: 'moderate', isSentinel: false, ownerUnitId: d1 }).expect(200);
    investigation = (await as(quality).post('/investigations').send({ incidentIds: [incident.id], title: { en: 'Fall' }, leadId: d1Manager.id }).expect(201)).body;
    const settings = (await as(quality).get('/risks/settings').expect(200)).body;
    risk = (
      await as(quality)
        .post('/risks')
        .send({
          orgUnitId: d1,
          categoryId: settings.categories[0].id,
          title: { en: `Falls ${run}` },
          cause: { en: 'A cause.' },
          event: { en: 'An event.' },
          consequence: { en: 'A consequence.' },
          ownerId: d1Manager.id,
          inherent: { likelihood: 3, impact: 3 },
          current: { likelihood: 2, impact: 2 },
        })
        .expect(201)
    ).body;
  }, 180_000);

  afterAll(() => bench?.close());

  it('an external reviewer: no records in minutes not yet signed, the references of signed ones, and nothing to change', async () => {
    const draft = await meetingWithRecords();
    const seenDraft = (await as(reviewer).get(`/committees/meetings/${draft.id}`).expect(200)).body as Meeting;
    expect(seenDraft.headerOnly).toBe(true);
    expect(seenDraft.items).toEqual([]);
    expect(JSON.stringify(seenDraft)).not.toContain(incident.reference);
    expect((await as(reviewer).put(recordsOf(draft)).send({ records: [], revision: draft.revision }).expect(403)).body.code).toBe('read_only_access');

    const m = await signed();
    const seen = (await as(reviewer).get(`/committees/meetings/${m.id}`).expect(200)).body as Meeting;
    // The reviewer reads incidents, investigations and risks for the whole organization.
    expect(seen.items[0].records.map((r) => [r.reference, r.canOpen])).toEqual([
      [incident.reference, true],
      [investigation.reference, true],
      [risk.reference, true],
    ]);
    const body = (await as(reviewer).get(discussed({ type: 'incident', id: incident.id })).expect(200)).body;
    expect(body.items.map((i: { meeting: { id: string } }) => i.meeting.id)).toContain(m.id);
    expect(body.items.map((i: { meeting: { id: string } }) => i.meeting.id)).not.toContain(draft.id);
  });

  it('a member of another committee: none of this committee’s minutes, nor where its records were discussed', async () => {
    const m = await signed();
    await as(otherMember).get(`/committees/meetings/${m.id}`).expect(404);
    await as(otherMember).put(recordsOf(m)).send({ records: [], revision: m.revision }).expect(404);
    // They read the incident, and no committee that discussed it.
    expect((await as(otherMember).get(discussed({ type: 'incident', id: incident.id })).expect(200)).body.items).toEqual([]);
    // Nor the investigation or the risk: 404.
    await as(otherMember).get(discussed({ type: 'investigation', id: investigation.id })).expect(404);
    await as(otherMember).get(discussed({ type: 'risk', id: risk.id })).expect(404);
  });

  it('a reader limited to another unit: references only, no "discussed at", and naming none of them', async () => {
    const m = await signed();
    const seen = (await as(d2Reader).get(`/committees/meetings/${m.id}`).expect(200)).body as Meeting;
    expect(seen.items[0].records).toEqual([
      { type: 'incident', id: null, reference: incident.reference, canOpen: false },
      { type: 'investigation', id: null, reference: investigation.reference, canOpen: false },
      { type: 'risk', id: null, reference: risk.reference, canOpen: false },
    ]);
    for (const r of all()) {
      expect(JSON.stringify(seen)).not.toContain(r.id);
      await as(d2Reader).get(discussed(r)).expect(404);
    }
    // As the committee's chair, they prepare its minutes, and name no record of D1.
    let draft = (await as(d2Chair).post(`/committees/${committee.id}/meetings`).send({ meetingOn: today }).expect(201)).body as Meeting;
    draft = (await as(d2Chair).post(`/committees/meetings/${draft.id}/items`).send({ title: { en: 'Falls' }, revision: draft.revision }).expect(201)).body;
    for (const r of all()) {
      expect((await as(d2Chair).put(recordsOf(draft)).send({ records: [r], revision: draft.revision }).expect(400)).body.code).toBe('unknown_record');
    }
  });

  it('a preparer who cannot read a record already named keeps it: a replacement takes off and adds only what they read', async () => {
    // Named by the Quality officer: three records of D1.
    const named = await meetingWithRecords();
    const asChair = (await as(d2Chair).get(`/committees/meetings/${named.id}`).expect(200)).body as Meeting;
    expect(asChair.items[0].records.map((r) => r.id)).toEqual([null, null, null]);
    // The screen sends back what it can: nothing. The three stay.
    let m = (await as(d2Chair).put(recordsOf(named)).send({ records: [], revision: asChair.revision }).expect(200)).body as Meeting;
    const byQuality = async () => ((await as(quality).get(`/committees/meetings/${named.id}`).expect(200)).body as Meeting).items[0].records.map((r) => r.id);
    expect(await byQuality()).toEqual(all().map((r) => r.id));
    // Sent again by someone who knows an id: kept once, not refused.
    m = (await as(d2Chair).put(recordsOf(named)).send({ records: [all()[0]], revision: m.revision }).expect(200)).body;
    expect(await byQuality()).toEqual(all().map((r) => r.id));
    // A record of D2 they read is added after them.
    const d2Nurse = await bench.createStaff(h, 'd2nurse', { role: 'reporter', orgUnitId: d2Unit });
    const d2Incident = (
      await as(d2Nurse)
        .post('/incidents')
        .send({ type: 'incident', categoryId: Object.values(h.categories)[0], orgUnitId: d2Unit, occurredAt: new Date(Date.now() - 3_600_000).toISOString(), description: `A slip ${run}.`, harmLevel: 'moderate', anonymous: false })
        .expect(201)
    ).body;
    m = (await as(d2Chair).put(recordsOf(named)).send({ records: [{ type: 'incident', id: d2Incident.id }], revision: m.revision }).expect(200)).body;
    expect(await byQuality()).toEqual([...all().map((r) => r.id), d2Incident.id]);
    expect(m.items[0].records.map((r) => r.id)).toEqual([null, null, null, d2Incident.id]);
    // And taken off again, the three still kept.
    m = (await as(d2Chair).put(recordsOf(named)).send({ records: [], revision: m.revision }).expect(200)).body;
    expect(await byQuality()).toEqual(all().map((r) => r.id));
  });

  it('cancelled minutes: their records are frozen, and listed nowhere as discussed', async () => {
    const m = await meetingWithRecords();
    const cancelled = (await as(quality).post(`/committees/meetings/${m.id}/cancel`).send({ reason: 'Postponed', revision: m.revision }).expect(200)).body as Meeting;
    expect(cancelled.status).toBe('cancelled');
    expect((await as(quality).put(recordsOf(m)).send({ records: [], revision: cancelled.revision }).expect(409)).body.code).toBe('minutes_frozen');
    await expect(bench.owner.db.update(committeeItemRecords).set({ reference: 'INC-0' }).where(eq(committeeItemRecords.meetingId, m.id))).rejects.toThrow();
    expect(await bench.owner.db.select().from(committeeItemRecords).where(eq(committeeItemRecords.meetingId, m.id))).toHaveLength(3);
    for (const r of all()) {
      const ids = (await as(quality).get(discussed(r)).expect(200)).body.items.map((i: { meeting: { id: string } }) => i.meeting.id);
      expect(ids).not.toContain(m.id);
    }
  });

  it('the pack’s records discussed: read by the pack’s readers alone', async () => {
    await signed(lastMonth);
    const pack = (await as(quality).post('/reports/packs').send({ kind: 'monthly_quality', month: lastMonth.slice(0, 7) }).expect(201)).body;
    const sent = (await as(quality).post(`/reports/packs/${pack.id}/submit`).send({ committeeId: committee.id, meetingOn: today, chairId: chair.id, revision: pack.revision }).expect(200)).body;
    expect((sent.content.committeeActions.recordsDiscussed as { reference: string }[]).map((r) => r.reference)).toEqual(
      expect.arrayContaining([incident.reference, investigation.reference, risk.reference]),
    );
    const notTold = async (who: Staff, status: number) => {
      const res = await as(who).get(`/reports/packs/${pack.id}`).expect(status);
      expect(JSON.stringify(res.body)).not.toContain(incident.reference);
      await as(who).get(`/reports/packs/${pack.id}/pdf`).expect(status);
      const list = (await as(who).get('/reports/packs?page=1&pageSize=100')).body;
      expect(JSON.stringify(list)).not.toContain(incident.reference);
    };
    // Awaiting signature: its preparer and chair only.
    await notTold(member, 403); // no reports.view
    await notTold(d2Reader, 403);
    await notTold(d1Reports, 404); // reports.view over a unit, not the organization
    await notTold(reviewer, 404); // reports.view, but not the preparer or chair of a pack not issued
    const issued = (await as(chair).post(`/reports/packs/${pack.id}/sign`).send({ password, contentHash: sent.contentHash, noFiguresConfirmed: true }).expect(200)).body;
    expect(issued.status).toBe('issued');
    // Issued: still none of it for those without reports.view over the organization.
    await notTold(member, 403);
    await notTold(d1Reports, 404);
    // A committee meeting presenting the pack names it by number, never its content.
    let next = (await as(quality).post(`/committees/${committee.id}/meetings`).send({ meetingOn: today }).expect(201)).body as Meeting & { pack: unknown };
    next = (await as(quality).patch(`/committees/meetings/${next.id}`).send({ packId: pack.id, revision: next.revision }).expect(200)).body;
    const memberView = (await as(member).get(`/committees/meetings/${next.id}`).expect(200)).body;
    expect(memberView.pack).toMatchObject({ id: pack.id });
    expect(JSON.stringify(memberView)).not.toContain(incident.reference);
  });
});
