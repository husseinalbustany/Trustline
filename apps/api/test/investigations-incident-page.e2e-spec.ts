import '../src/env.js';
import { randomBytes } from 'node:crypto';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * The incident page's investigation (docs/specs/investigations.md,
 * decisions 5 and 6): for those who see all of an incident, the
 * investigation covering it (reference, status, whether they may open
 * it), whether one is required (by the remembered sentinel flag), whether
 * they may open one, and whether the flag's memory waits for a release.
 */
describe('investigations: the incident page', () => {
  const run = randomBytes(4).toString('hex');
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let without: Hospital;
  let d1: string;
  let quality: Staff;
  let quality2: Staff;
  let viewer: Staff;
  let member: Staff;

  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
  });
  const report = async (hospital: Hospital, who: Staff, unit: string) =>
    (
      await as(who)
        .post('/incidents')
        .send({
          type: 'incident',
          categoryId: Object.values(hospital.categories)[0],
          orgUnitId: unit,
          occurredAt: new Date(Date.now() - 3_600_000).toISOString(),
          description: 'A fall near the bed.',
          harmLevel: 'severe',
          anonymous: false,
        })
        .expect(201)
    ).body.id as string;
  const triage = async (triager: Staff, id: string, unit: string, isSentinel: boolean) => {
    const { revision } = (await as(triager).get(`/incidents/${id}`).expect(200)).body;
    await as(triager).post(`/incidents/${id}/triage`).send({ harmLevel: 'severe', isSentinel, ownerUnitId: unit, revision }).expect(200);
  };

  beforeAll(async () => {
    bench = await testBench('invi', run);
    h = await bench.createHospital('main');
    without = await bench.createHospital('without');
    await bench.withoutModules(without, ['investigations']);
    d1 = await bench.createUnit(h, 'department', 'D1', null);
    await bench.createRole(h, 'incident_viewer', ['incidents.view']);
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    quality2 = await bench.createStaff(h, 'quality2', { role: 'quality_officer', orgUnitId: null });
    viewer = await bench.createStaff(h, 'viewer', { role: 'incident_viewer', orgUnitId: null });
    member = await bench.createStaff(h, 'member', { role: 'reporter', orgUnitId: null });
  }, 120_000);

  afterAll(() => bench.close());

  it('says whether an investigation is required, covers it, and may be opened', async () => {
    const id = await report(h, member, d1);
    await triage(quality, id, d1, true);
    let page = (await as(quality).get(`/incidents/${id}`).expect(200)).body;
    expect(page).toMatchObject({ investigation: null, investigationRequired: true, canOpenInvestigation: true, sentinelReleasable: false });
    // The reporter sees none of it.
    expect((await as(member).get(`/incidents/${id}`).expect(200)).body).toMatchObject({ investigation: null, investigationRequired: false, canOpenInvestigation: false });
    const inv = (await as(quality).post('/investigations').send({ incidentIds: [id], title: { en: 'Fall' }, leadId: quality2.id }).expect(201)).body;
    page = (await as(quality).get(`/incidents/${id}`).expect(200)).body;
    expect(page).toMatchObject({
      investigation: { id: inv.id, reference: inv.reference, status: 'open', canOpen: true },
      investigationRequired: true,
      canOpenInvestigation: false,
    });
    // One who sees the incident but no investigation: its reference, not to open.
    expect((await as(viewer).get(`/incidents/${id}`).expect(200)).body).toMatchObject({
      investigation: { reference: inv.reference, canOpen: false },
      investigationRequired: true,
      canOpenInvestigation: false,
    });
    // Taken off at triage: still required, and a release is waiting.
    await triage(quality, id, d1, false);
    expect((await as(quality).get(`/incidents/${id}`).expect(200)).body).toMatchObject({ investigationRequired: true, sentinelReleasable: true });
  });

  it('says nothing of investigations where the client has no module', async () => {
    const wq = await bench.createStaff(without, 'wquality', { role: 'quality_officer', orgUnitId: null });
    const unit = await bench.createUnit(without, 'department', 'W1', null);
    const id = await report(without, wq, unit);
    await triage(wq, id, unit, true);
    expect((await as(wq).get(`/incidents/${id}`).expect(200)).body).toMatchObject({ investigation: null, investigationRequired: false, canOpenInvestigation: false });
  });
});
