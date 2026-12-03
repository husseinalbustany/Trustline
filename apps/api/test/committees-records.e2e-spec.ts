import '../src/env.js';
import { randomBytes, randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { auditLog, committeeItemRecords, tenants } from '../src/database/schema.js';
import { dayOf, shiftDay } from '../src/i18n/time-zones.js';
import { monthOf } from '../src/reports/snapshots.service.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * Quality review 8, should-fix 2: a minute item names the records it
 * discussed (incidents, investigations, risks), chosen among those its
 * preparer reads, frozen with the minutes when signed, and shown back on
 * each record to those who read both; a reader who cannot open a record
 * sees its reference only.
 */
describe('committees: the records a minute item discussed', () => {
  const run = randomBytes(4).toString('hex');
  const password = `hospital-pass-${run}`;
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let other: Hospital;
  let quality: Staff; // committees.manage, reads every record
  let chair: Staff; // chairs the committee: prepares its minutes, reads no record
  let member: Staff; // reads the minutes, no record
  let nurse: Staff; // reported the incident
  let d1Manager: Staff; // reads D1's records, not the committee
  let otherQuality: Staff;
  let today: string;
  let committee: { id: string };
  let incident: { id: string; reference: string };
  let investigation: { id: string; reference: string };
  let risk: { id: string; reference: string };
  let foreignIncident: { id: string };
  type Record = { type: string; id: string | null; reference: string; canOpen: boolean };
  type Meeting = { id: string; revision: number; status: string; contentHash: string | null; items: { id: string; records: Record[] }[] };
  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
    put: (url: string) => http().put(url).set('Cookie', who.cookie),
    delete: (url: string) => http().delete(url).set('Cookie', who.cookie),
  });
  const reportIncident = async (hospital: Hospital, who: Staff, unit: string) =>
    (
      await as(who)
        .post('/incidents')
        .send({
          type: 'incident',
          categoryId: Object.values(hospital.categories)[0],
          orgUnitId: unit,
          occurredAt: new Date(Date.now() - 3_600_000).toISOString(),
          description: `A fall ${run}.`,
          harmLevel: 'moderate',
          anonymous: false,
        })
        .expect(201)
    ).body as { id: string; reference: string };
  async function meetingWithItem(meetingOn = today): Promise<Meeting> {
    let m = (await as(quality).post(`/committees/${committee.id}/meetings`).send({ meetingOn }).expect(201)).body as Meeting;
    m = (await as(quality).put(`/committees/meetings/${m.id}/attendees`).send({ attendees: [{ userId: chair.id, status: 'present' }], revision: m.revision }).expect(200)).body;
    return (await as(quality).post(`/committees/meetings/${m.id}/items`).send({ title: { en: 'Falls' }, decision: { en: 'Noted.' }, revision: m.revision }).expect(201)).body;
  }
  const recordsOf = (m: Meeting) => `/committees/meetings/${m.id}/items/${m.items[0].id}/records`;
  const all = () => [
    { type: 'incident', id: incident.id },
    { type: 'investigation', id: investigation.id },
    { type: 'risk', id: risk.id },
  ];

  beforeAll(async () => {
    bench = await testBench('cmrec', run);
    h = await bench.createHospital('main');
    other = await bench.createHospital('other');
    const [tenant] = await bench.owner.db.select({ timeZone: tenants.timeZone }).from(tenants).where(eq(tenants.id, h.id));
    today = dayOf(new Date(), tenant.timeZone);
    const d1 = await bench.createUnit(h, 'department', 'D1', null);
    await bench.createRole(h, 'cmtchair', ['reports.view']);
    await bench.createRole(h, 'cmtmember', ['incidents.report']);
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    chair = await bench.createStaff(h, 'chair', [{ role: 'reporter', orgUnitId: null }, { role: 'cmtchair', orgUnitId: null }]);
    member = await bench.createStaff(h, 'member', [{ role: 'reporter', orgUnitId: null }, { role: 'cmtmember', orgUnitId: null }]);
    nurse = await bench.createStaff(h, 'nurse', { role: 'reporter', orgUnitId: d1 });
    d1Manager = await bench.createStaff(h, 'd1manager', { role: 'department_manager', orgUnitId: d1 });
    otherQuality = await bench.createStaff(other, 'quality', { role: 'quality_officer', orgUnitId: null });
    committee = (
      await as(quality).post('/committees').send({ code: `quality_${run}`, name: { en: 'Quality committee' }, memberRoleId: h.roles.cmtmember, chairRoleId: h.roles.cmtchair }).expect(201)
    ).body;

    incident = await reportIncident(h, nurse, d1);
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
    const otherNurse = await bench.createStaff(other, 'nurse', { role: 'reporter', orgUnitId: null });
    foreignIncident = await reportIncident(other, otherNurse, (await bench.createUnit(other, 'department', 'D1', null)) as string);
  }, 180_000);

  afterAll(() => bench?.close());

  it('refuses without a session, to a reader who does not prepare, for another client, and for bad input', async () => {
    const m = await meetingWithItem();
    const body = { records: all(), revision: m.revision };
    await http().put(recordsOf(m)).send(body).expect(401);
    expect((await as(member).put(recordsOf(m)).send(body).expect(403)).body.code).toBe('missing_permission');
    await as(otherQuality).put(recordsOf(m)).send(body).expect(404);
    await as(otherQuality).get(`/committees/meetings/${m.id}`).expect(404);
    // Unknown items, wrong types, unknown fields, too many.
    await as(quality).put(`/committees/meetings/${m.id}/items/${randomUUID()}/records`).send(body).expect(404);
    await as(quality).put(recordsOf(m)).send({ records: [{ type: 'action', id: incident.id }], revision: m.revision }).expect(400);
    await as(quality).put(recordsOf(m)).send({ records: [{ type: 'incident', id: incident.id, reference: 'INC-1' }], revision: m.revision }).expect(400);
    await as(quality).put(recordsOf(m)).send({ records: [{ type: 'incident', id: 'nope' }], revision: m.revision }).expect(400);
    await as(quality).put(recordsOf(m)).send({ records: all() }).expect(400);
    const eleven = Array.from({ length: 11 }, () => ({ type: 'incident', id: randomUUID() }));
    expect((await as(quality).put(recordsOf(m)).send({ records: eleven, revision: m.revision }).expect(400)).body.code).toBe('too_many_records');
    // A record of another client, or of the wrong type: as one that does not exist.
    expect((await as(quality).put(recordsOf(m)).send({ records: [{ type: 'incident', id: foreignIncident.id }], revision: m.revision }).expect(400)).body.code).toBe('unknown_record');
    expect((await as(quality).put(recordsOf(m)).send({ records: [{ type: 'risk', id: incident.id }], revision: m.revision }).expect(400)).body.code).toBe('unknown_record');
    // A record the preparer does not read: the chair prepares, and reads no incident.
    expect((await as(chair).put(recordsOf(m)).send({ records: [{ type: 'incident', id: incident.id }], revision: m.revision }).expect(400)).body.code).toBe('unknown_record');
    // A stale revision.
    expect((await as(quality).put(recordsOf(m)).send({ records: all(), revision: m.revision + 5 }).expect(409)).body.code).toBe('stale_meeting');
    // Nothing was kept.
    expect(await bench.owner.db.select().from(committeeItemRecords).where(eq(committeeItemRecords.meetingId, m.id))).toEqual([]);
  });

  it('names the records, audits them, shows a reader who cannot open one its reference only, and freezes them when signed', async () => {
    let m = await meetingWithItem();
    m = (await as(quality).put(recordsOf(m)).send({ records: [...all(), { type: 'incident', id: incident.id }], revision: m.revision }).expect(200)).body;
    expect(m.items[0].records).toEqual([
      { type: 'incident', id: incident.id, reference: incident.reference, canOpen: true },
      { type: 'investigation', id: investigation.id, reference: investigation.reference, canOpen: true },
      { type: 'risk', id: risk.id, reference: risk.reference, canOpen: true },
    ]);
    const [entry] = await bench.owner.db
      .select({ changes: auditLog.changes, actorId: auditLog.actorId })
      .from(auditLog)
      .where(and(eq(auditLog.tenantId, h.id), eq(auditLog.action, 'committee_item_records_set'), eq(auditLog.entityId, m.id)));
    expect(entry.actorId).toBe(quality.id);
    expect(JSON.stringify(entry.changes)).toContain(incident.reference);
    expect(JSON.stringify(entry.changes)).toContain(risk.reference);

    // A member reads the minutes, and none of the records: references only.
    const seen = (await as(member).get(`/committees/meetings/${m.id}`).expect(200)).body as Meeting;
    expect(seen.items[0].records).toEqual([
      { type: 'incident', id: null, reference: incident.reference, canOpen: false },
      { type: 'investigation', id: null, reference: investigation.reference, canOpen: false },
      { type: 'risk', id: null, reference: risk.reference, canOpen: false },
    ]);
    expect(JSON.stringify(seen)).not.toContain(incident.id);

    // The chair, who reads none of them, can neither take them off nor lose
    // them by writing the item's records again: they are kept as they are
    // (decision of 3 Dec on the minute records).
    m = (await as(chair).put(recordsOf(m)).send({ records: all().slice(0, 2), revision: m.revision }).expect(200)).body;
    expect(m.items[0].records.map((r) => r.reference)).toEqual([incident.reference, investigation.reference, risk.reference]);
    m = (await as(quality).put(recordsOf(m)).send({ records: all(), revision: m.revision }).expect(200)).body;

    // Not "discussed" until signed.
    expect((await as(quality).get(`/committees/discussed?type=incident&id=${incident.id}`).expect(200)).body.items).toEqual([]);

    m = (await as(quality).post(`/committees/meetings/${m.id}/send`).send({ chairId: chair.id, revision: m.revision }).expect(200)).body;
    await as(chair).post(`/committees/meetings/${m.id}/sign`).send({ password, contentHash: m.contentHash }).expect(200);
    const signed = (await as(quality).get(`/committees/meetings/${m.id}`).expect(200)).body as Meeting;
    expect(signed.status).toBe('signed');
    expect(signed.items[0].records).toHaveLength(3);

    // Frozen: by the API and by the database.
    expect((await as(quality).put(recordsOf(m)).send({ records: [], revision: signed.revision }).expect(409)).body.code).toBe('minutes_frozen');
    // (The owner's deletes are let through, for clearing test data; its changes and additions are not.)
    await expect(bench.owner.db.update(committeeItemRecords).set({ reference: 'INC-0' }).where(eq(committeeItemRecords.meetingId, m.id))).rejects.toThrow();
    const [one] = await bench.owner.db.select().from(committeeItemRecords).where(eq(committeeItemRecords.meetingId, m.id)).limit(1);
    await expect(bench.owner.db.insert(committeeItemRecords).values({ ...one, id: randomUUID(), reference: `${one.reference}-x` })).rejects.toThrow();
    expect(await bench.owner.db.select().from(committeeItemRecords).where(eq(committeeItemRecords.meetingId, m.id))).toHaveLength(3);

    // Shown back on each record, to readers of both.
    for (const r of all()) {
      const body = (await as(quality).get(`/committees/discussed?type=${r.type}&id=${r.id}`).expect(200)).body;
      expect(body.items).toEqual([
        {
          committee: { id: committee.id, code: `quality_${run}`, name: { en: 'Quality committee' } },
          meeting: { id: m.id, reference: expect.stringMatching(/^CMT-/), meetingOn: today },
          item: { id: m.items[0].id, position: 1, title: { en: 'Falls' } },
        },
      ]);
    }
    // A reader of the record who does not read the committee: none of it.
    expect((await as(d1Manager).get(`/committees/discussed?type=incident&id=${incident.id}`).expect(200)).body.items).toEqual([]);
    // One who reads the committee and not the record: 404, as for one that does not exist.
    await as(member).get(`/committees/discussed?type=incident&id=${incident.id}`).expect(404);
    await as(otherQuality).get(`/committees/discussed?type=incident&id=${incident.id}`).expect(404);
    await as(quality).get(`/committees/discussed?type=incident&id=${randomUUID()}`).expect(404);
    await as(quality).get(`/committees/discussed?type=risk&id=${incident.id}`).expect(404);
    await http().get(`/committees/discussed?type=incident&id=${incident.id}`).expect(401);
    await as(quality).get(`/committees/discussed?type=action&id=${incident.id}`).expect(400);
    await as(quality).get(`/committees/discussed?type=incident&id=${incident.id}&extra=1`).expect(400);
  });

  it('takes an item’s records with it when the item is removed', async () => {
    let m = await meetingWithItem();
    m = (await as(quality).put(recordsOf(m)).send({ records: all(), revision: m.revision }).expect(200)).body;
    m = (await as(quality).delete(`/committees/meetings/${m.id}/items/${m.items[0].id}?revision=${m.revision}`).expect(200)).body;
    expect(m.items).toEqual([]);
    expect(await bench.owner.db.select().from(committeeItemRecords).where(eq(committeeItemRecords.meetingId, m.id))).toEqual([]);
  });

  it('lists in the organization’s pack the records the month’s signed minutes discussed, by reference', async () => {
    const lastMonth = monthOf(shiftDay(monthOf(today), -1));
    let m = await meetingWithItem(lastMonth);
    m = (await as(quality).put(recordsOf(m)).send({ records: [{ type: 'risk', id: risk.id }, { type: 'incident', id: incident.id }], revision: m.revision }).expect(200)).body;
    m = (await as(quality).post(`/committees/meetings/${m.id}/send`).send({ chairId: chair.id, revision: m.revision }).expect(200)).body;
    await as(chair).post(`/committees/meetings/${m.id}/sign`).send({ password, contentHash: m.contentHash }).expect(200);
    const pack = (await as(quality).post('/reports/packs').send({ kind: 'monthly_quality', month: lastMonth.slice(0, 7) }).expect(201)).body;
    const sent = (await as(quality).post(`/reports/packs/${pack.id}/submit`).send({ committeeId: committee.id, meetingOn: today, chairId: chair.id, revision: pack.revision }).expect(200)).body;
    const listed = sent.content.committeeActions.recordsDiscussed as { type: string; reference: string; meeting: string; meetingOn: string }[];
    expect(listed.filter((r) => r.meetingOn === lastMonth).map((r) => r.reference).sort()).toEqual([incident.reference, risk.reference].sort());
    expect(JSON.stringify(listed)).not.toContain(incident.id);
    // This month's minutes are not in last month's pack.
    expect(listed.every((r) => r.meetingOn.slice(0, 7) === lastMonth.slice(0, 7))).toBe(true);
  });
});
