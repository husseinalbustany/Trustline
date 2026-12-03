import '../src/env.js';
import { randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { investigations } from '../src/database/schema.js';
import { TenantDb } from '../src/database/tenant-db.service.js';
import { CSV_FILES, COVERAGE } from '../src/exports/coverage.js';
import { dayOf } from '../src/i18n/time-zones.js';
import { investigationsPackSection } from '../src/investigations/pack-section.js';
import { investigationFigures } from '../src/reports/investigation-measures.js';
import { packPdfHtml } from '../src/reports/packs/pdf.js';
import { PACK_WORDING, packWording } from '../src/reports/packs/wording.js';
import { MeasureSnapshots, monthOf } from '../src/reports/snapshots.service.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * Investigations in reports (docs/specs/investigations.md): the three
 * measures (completed on time, overdue, sentinel events investigated in
 * time) with their snapshots and who sees them; the committee pack's
 * "Investigations" section; the full export's files.
 */
describe('investigations: measures, pack section and export', () => {
  const run = randomBytes(4).toString('hex');
  const password = `hospital-pass-${run}`;
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let d1: string;
  let quality: Staff;
  let quality2: Staff;
  let lead: Staff;
  let member: Staff;
  let reportsOnly: Staff;
  let readsInvestigations: Staff;
  let approved: { id: string; reference: string };
  let overdue: { id: string; reference: string };
  let sentinelAlone: string;

  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
    patch: (url: string) => http().patch(url).set('Cookie', who.cookie),
  });
  const report = async () =>
    (
      await as(member)
        .post('/incidents')
        .send({
          type: 'incident',
          categoryId: Object.values(h.categories)[0],
          orgUnitId: d1,
          occurredAt: new Date(Date.now() - 3_600_000).toISOString(),
          description: 'A fall near the bed.',
          harmLevel: 'severe',
          anonymous: false,
        })
        .expect(201)
    ).body as { id: string; reference: string };
  const flag = async (id: string) => {
    const { revision } = (await as(quality).get(`/incidents/${id}`).expect(200)).body;
    await as(quality).post(`/incidents/${id}/triage`).send({ harmLevel: 'severe', isSentinel: true, ownerUnitId: d1, revision }).expect(200);
  };
  const open = async (incidentId: string, title: string) =>
    (await as(quality).post('/investigations').send({ incidentIds: [incidentId], title: { en: `${title} ${run}` }, leadId: lead.id }).expect(201)).body as {
      id: string;
      reference: string;
      revision: number;
    };
  const inClient = <T>(fn: Parameters<TenantDb['withTenant']>[1]) => bench.app.get(TenantDb).withTenant(h.id, fn) as Promise<T>;

  beforeAll(async () => {
    bench = await testBench('invm', run);
    h = await bench.createHospital('main');
    d1 = await bench.createUnit(h, 'department', 'D1', null);
    await bench.createRole(h, 'reports_only', ['reports.view', 'reports.manage']);
    await bench.createRole(h, 'reads_investigations', ['reports.view', 'investigations.view']);
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    quality2 = await bench.createStaff(h, 'quality2', { role: 'quality_officer', orgUnitId: null });
    lead = await bench.createStaff(h, 'lead', { role: 'department_manager', orgUnitId: d1 });
    member = await bench.createStaff(h, 'member', { role: 'reporter', orgUnitId: null });
    reportsOnly = await bench.createStaff(h, 'reportsonly', { role: 'reports_only', orgUnitId: null });
    readsInvestigations = await bench.createStaff(h, 'readsinv', { role: 'reads_investigations', orgUnitId: null });

    // Approved by its due day, covering a sentinel event.
    const s1 = await report();
    await flag(s1.id);
    const a = await open(s1.id, 'Approved');
    await as(lead).post(`/investigations/${a.id}/causes`).send({ text: { en: 'No check of rails' }, classification: 'root' }).expect(201);
    const draft = (
      await as(lead).patch(`/investigations/${a.id}/report`).send({ summary: { en: 'S' }, findings: { en: 'F' }, conclusions: { en: 'C' }, noRecommendationReason: { en: 'R' }, noStrongActionReason: { en: 'R' }, revision: a.revision }).expect(200)
    ).body;
    const submitted = (await as(lead).post(`/investigations/${a.id}/report/submit`).send({ revision: draft.revision }).expect(200)).body;
    await as(quality2).post(`/investigations/${a.id}/report/approve`).send({ revision: submitted.revision, password }).expect(200);
    approved = a;
    // Overdue: past its due day, open.
    overdue = await open((await report()).id, 'Overdue');
    await bench.owner.db.update(investigations).set({ dueOn: dayOf(new Date(Date.now() - 2 * 86_400_000), 'UTC') }).where(eq(investigations.id, overdue.id));
    // Cancelled: left out of everything.
    const c = await open((await report()).id, 'Cancelled');
    await as(quality).post(`/investigations/${c.id}/cancel`).send({ reason: 'Not needed', revision: c.revision }).expect(200);
    // A sentinel event with no investigation.
    sentinelAlone = (await report()).id;
    await flag(sentinelAlone);
  }, 180_000);

  afterAll(() => bench.close());

  it('works out the three measures as defined', async () => {
    const from = new Date(Date.now() - 30 * 86_400_000);
    const until = new Date(Date.now() + 86_400_000);
    // With deadlines of 0 days, both sentinel events' deadlines fall in the window.
    const figures = await inClient<Awaited<ReturnType<typeof investigationFigures>>>((tx) =>
      investigationFigures(tx, { units: null, from, until, zone: 'UTC', sentinelDays: 0 }),
    );
    expect(figures.get('')).toEqual({ measured: 2, onTime: 1, approved: 1, overdue: 1, open: 1, sentinelDue: 2, sentinelOnTime: 1 });
    // By unit: all of it is D1's.
    const byUnit = await inClient<Awaited<ReturnType<typeof investigationFigures>>>((tx) =>
      investigationFigures(tx, { units: [d1], from, until, zone: 'UTC', sentinelDays: 0 }),
    );
    expect(byUnit.get(d1)).toMatchObject({ measured: 2, onTime: 1, overdue: 1, sentinelDue: 2 });
  });

  it('takes them at the month’s end, and shows them to who reads investigations, the sentinel one with incidents', async () => {
    const month = monthOf(dayOf(new Date(), 'UTC'));
    const rows = await inClient<Awaited<ReturnType<MeasureSnapshots['compute']>>>((tx) =>
      new MeasureSnapshots().compute(tx, { module: 'investigations', month, zone: 'UTC', history: false, now: new Date() }),
    );
    const codes = [...new Set(rows.map((r) => r.measure))].sort();
    expect(codes).toEqual(['investigations.on_time', 'investigations.overdue', 'investigations.sentinel_on_time']);
    expect(rows.find((r) => r.measure === 'investigations.overdue' && r.orgUnitId === d1)).toMatchObject({ unitBasis: 'investigation_unit' });
    const visible = async (who: Staff) =>
      ((await as(who).get(`/reports/measures?from=${month.slice(0, 7)}&to=${month.slice(0, 7)}`).expect(200)).body.measures as { code: string }[])
        .map((m) => m.code)
        .filter((c) => c.startsWith('investigations.'))
        .sort();
    expect(await visible(quality)).toEqual(['investigations.on_time', 'investigations.overdue', 'investigations.sentinel_on_time']);
    expect(await visible(readsInvestigations)).toEqual(['investigations.on_time', 'investigations.overdue']);
    expect(await visible(reportsOnly)).toEqual([]);
  });

  it('builds the "Investigations" section from references and counts only, within the reach given', async () => {
    // This month's (a pack is made only for a month ended: the section itself here).
    const month = monthOf(dayOf(new Date(), 'UTC'));
    const section = await inClient<Awaited<ReturnType<typeof investigationsPackSection>>>((tx) =>
      investigationsPackSection(tx, { month, zone: 'UTC', unitId: null, reach: 'all', incidentReach: 'all', sentinelDays: 45 }),
    );
    expect(section.opened.count).toBe(3);
    expect(section.approved).toMatchObject({ count: 1, onTime: 1, list: [{ reference: approved.reference, onTime: true }] });
    expect(section.overdue.list).toEqual([expect.objectContaining({ reference: overdue.reference })]);
    expect(section.sentinelWithoutApproved.list).toEqual([expect.objectContaining({ investigation: null, pastDeadline: false })]);
    // No title, no text: nothing written by people.
    expect(JSON.stringify(section)).not.toContain(run);
    const elsewhere = await inClient<Awaited<ReturnType<typeof investigationsPackSection>>>((tx) =>
      investigationsPackSection(tx, { month, zone: 'UTC', unitId: null, reach: [], incidentReach: [], sentinelDays: 45 }),
    );
    expect([elsewhere.opened.count, elsewhere.overdue.count, elsewhere.sentinelWithoutApproved.count]).toEqual([0, 0, 0]);
  });

  it('puts the section in a committee pack for its preparers who read investigations, and prints it', async () => {
    const lastMonth = monthOf(dayOf(new Date(Date.now() - 32 * 86_400_000), 'UTC')).slice(0, 7);
    const pack = (await as(quality).post('/reports/packs').send({ kind: 'monthly_quality', month: lastMonth }).expect(201)).body;
    expect(pack.content.sections).toContain('investigations');
    expect(pack.content.investigations).toMatchObject({ opened: { count: expect.any(Number) }, sentinelWithoutApproved: { count: expect.any(Number) } });
    // Printed with the section (a draft is printed only once issued: its page here).
    for (const locale of ['en', 'ar', 'fr'] as const) {
      const html = packPdfHtml({ locale, defaultLocale: 'en', organization: { en: 'Organization' }, zone: 'UTC', view: pack, fontFaces: '' });
      expect(html).toContain(PACK_WORDING[locale].investigations.sentinel);
      // For an information security client, in its terms (docs/specs/industry-profiles.md, decision 9).
      const infosec = packPdfHtml({ locale, profile: 'infosec', defaultLocale: 'en', organization: { en: 'Organization' }, zone: 'UTC', view: pack, fontFaces: '' });
      expect(infosec).toContain(packWording(locale, 'infosec').investigations.sentinel);
      expect(infosec).not.toContain(PACK_WORDING[locale].investigations.sentinel);
    }
    expect(packWording('en', 'infosec').investigations.sentinel).toBe('Major incidents without an approved investigation');
    // A preparer who does not read investigations makes a pack without it.
    const theirs = (await as(reportsOnly).post('/reports/packs').send({ kind: 'monthly_quality', month: lastMonth, unitId: d1 }).expect(201)).body;
    expect(theirs.content.sections).not.toContain('investigations');
    expect(theirs.content.investigations).toBeUndefined();
  }, 60_000);

  it('puts every investigation table in the full export, and investigations, causes and recommendations as CSV', () => {
    for (const table of [
      'investigations',
      'investigation_members',
      'investigation_incidents',
      'investigation_timeline',
      'investigation_notes',
      'investigation_note_versions',
      'investigation_why_chains',
      'investigation_categories',
      'investigation_causes',
      'investigation_recommendations',
      'investigation_recommendation_causes',
      'investigation_reports',
      'investigation_due_changes',
      'investigation_settings',
    ]) {
      expect(`${table}: ${(COVERAGE[table] as { kind: string } | undefined)?.kind}`).toBe(`${table}: export`);
    }
    expect(Object.keys(CSV_FILES)).toEqual(expect.arrayContaining(['investigations', 'investigation_causes', 'investigation_recommendations']));
  });
});
