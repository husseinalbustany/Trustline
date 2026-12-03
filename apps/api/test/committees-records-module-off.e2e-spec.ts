import '../src/env.js';
import { randomBytes } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { auditLog, tenants } from '../src/database/schema.js';
import { dayOf } from '../src/i18n/time-zones.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * Security review 32, L1: a record named on a minute item whose module the
 * client no longer has can be opened by nobody. A preparer with
 * `committees.manage` for the whole organization may take it off, audited;
 * any other preparer keeps it, as any record they cannot open.
 */
describe('committees: a record of a module no longer used', () => {
  const run = randomBytes(4).toString('hex');
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let quality: Staff;
  let chair: Staff;
  type Meeting = { id: string; revision: number; items: { id: string; records: { type: string; id: string | null; reference: string; canOpen: boolean }[] }[] };
  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
    put: (url: string) => http().put(url).set('Cookie', who.cookie),
  });

  beforeAll(async () => {
    bench = await testBench('cmoff', run);
    h = await bench.createHospital('main');
    await bench.createRole(h, 'offchair', ['reports.view']);
    await bench.createRole(h, 'offmember', ['incidents.report']);
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    chair = await bench.createStaff(h, 'chair', [
      { role: 'reporter', orgUnitId: null },
      { role: 'offchair', orgUnitId: null },
    ]);
  }, 120_000);

  afterAll(() => bench?.close());

  it('lets a preparer for the whole organization take it off, audited, while another preparer keeps it', async () => {
    const unit = await bench.createUnit(h, 'department', 'D1', null);
    const committee = (
      await as(quality).post('/committees').send({ code: `risk_${run}`, name: { en: 'Risk committee' }, memberRoleId: h.roles.offmember, chairRoleId: h.roles.offchair }).expect(201)
    ).body;
    const settings = (await as(quality).get('/risks/settings').expect(200)).body;
    const risk = (
      await as(quality)
        .post('/risks')
        .send({
          orgUnitId: unit,
          categoryId: settings.categories[0].id,
          title: { en: `Falls ${run}` },
          cause: { en: 'A cause.' },
          event: { en: 'An event.' },
          consequence: { en: 'A consequence.' },
          ownerId: quality.id,
          inherent: { likelihood: 3, impact: 3 },
          current: { likelihood: 2, impact: 2 },
        })
        .expect(201)
    ).body;
    const [tenant] = await bench.owner.db.select({ timeZone: tenants.timeZone }).from(tenants).where(eq(tenants.id, h.id));
    let m = (await as(quality).post(`/committees/${committee.id}/meetings`).send({ meetingOn: dayOf(new Date(), tenant.timeZone) }).expect(201)).body as Meeting;
    m = (await as(quality).post(`/committees/meetings/${m.id}/items`).send({ title: { en: 'Falls' }, revision: m.revision }).expect(201)).body;
    const recordsOf = (meeting: Meeting) => `/committees/meetings/${meeting.id}/items/${meeting.items[0].id}/records`;
    m = (await as(quality).put(recordsOf(m)).send({ records: [{ type: 'risk', id: risk.id }], revision: m.revision }).expect(200)).body;

    // The client gives up the risks module: nobody opens the risk now.
    await bench.withoutModules(h, ['risks']);
    m = (await as(quality).get(`/committees/meetings/${m.id}`).expect(200)).body;
    // Marked removable for the Quality officer only.
    // With its id, so the screen can send it back to keep it.
    expect(m.items[0].records).toEqual([{ type: 'risk', id: risk.id, reference: risk.reference, canOpen: false, removable: true }]);
    const asChair = (await as(chair).get(`/committees/meetings/${m.id}`).expect(200)).body as Meeting;
    expect(asChair.items[0].records).toEqual([{ type: 'risk', id: null, reference: risk.reference, canOpen: false }]);

    // The chair prepares the minutes but not for the whole organization: it stays.
    m = (await as(chair).put(recordsOf(m)).send({ records: [], revision: m.revision }).expect(200)).body;
    expect(m.items[0].records.map((r) => r.reference)).toEqual([risk.reference]);
    expect(JSON.stringify(asChair)).not.toContain(risk.id);
    // The Quality officer keeps it by sending back what the view gave, as a save of the screen does...
    m = (await as(quality).get(`/committees/meetings/${m.id}`).expect(200)).body;
    const sendBack = m.items[0].records.map((r) => ({ type: r.type, id: r.id }));
    m = (await as(quality).put(recordsOf(m)).send({ records: sendBack, revision: m.revision }).expect(200)).body;
    expect(m.items[0].records).toEqual([{ type: 'risk', id: risk.id, reference: risk.reference, canOpen: false, removable: true }]);
    // ...or take it off by not sending it, audited.
    m = (await as(quality).put(recordsOf(m)).send({ records: [], revision: m.revision }).expect(200)).body;
    expect(m.items[0].records).toEqual([]);
    const entries = await bench.owner.db
      .select({ changes: auditLog.changes, actorId: auditLog.actorId })
      .from(auditLog)
      .where(and(eq(auditLog.tenantId, h.id), eq(auditLog.action, 'committee_item_records_set'), eq(auditLog.entityId, m.id)));
    const last = entries.find((e) => (e.changes as { takenOffUnavailable?: unknown }).takenOffUnavailable);
    expect(last).toMatchObject({ actorId: quality.id, changes: { records: [], takenOffUnavailable: [{ type: 'risk', reference: risk.reference }] } });
  });
});
