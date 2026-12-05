import '../src/env.js';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq, sql } from 'drizzle-orm';
import { screenOf } from '../src/audit/details.js';
import { auditLog, tenants, users } from '../src/database/schema.js';
import { byNumber, EVIDENCE_LIMITS, requirementOf } from '../src/evidence/pci-evidence.service.js';
import { dayOf, shiftDay } from '../src/i18n/time-zones.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

type Rec = {
  kind: string;
  id: string;
  reference: string;
  title: Record<string, string>;
  status: string;
  nextDueOn?: string | null;
  responsibility?: string;
  major?: boolean;
  notices?: { sent: number; pending: number; overdue: number; notRequired: number };
};
type View = { available: boolean; hidden: string[]; truncated: boolean; requirements: { number: string; items: { ref: string; records: Rec[] }[] }[] };

/** The PCI DSS evidence view (docs/specs/pci-evidence-view.md). */
describe('PCI DSS evidence view', () => {
  const run = randomBytes(4).toString('hex');
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let hospital: Hospital;
  let other: Hospital;
  let officer: Staff; // quality_officer: reads and manages everything
  let secondOfficer: Staff;
  let reviewer: Staff; // external_reviewer
  let reportsOnly: Staff; // reports.view everywhere, no module's records
  let unitReader: Staff; // reports.view over one unit only
  let reporter: Staff;
  let hospitalOfficer: Staff;
  let otherOfficer: Staff;
  let unit: string;
  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
    put: (url: string) => http().put(url).set('Cookie', who.cookie),
    patch: (url: string) => http().patch(url).set('Cookie', who.cookie),
  });
  const view = async (who: Staff) => (await as(who).get('/pci-evidence').expect(200)).body as View;
  const item = (v: View, ref: string) => v.requirements.find((r) => r.number === ref.split('.')[0])!.items.find((i) => i.ref === ref);

  beforeAll(async () => {
    bench = await testBench('pcievi', run);
    const infosec = { industryProfile: 'infosec', accreditationStandard: 'PCI_DSS_4' };
    h = await bench.createHospital('main', infosec);
    hospital = await bench.createHospital('care');
    other = await bench.createHospital('other', infosec);
    unit = await bench.createUnit(h, 'department', 'D1', null);
    await bench.createRole(h, `reports_${run}`, ['reports.view']);
    officer = await bench.createStaff(h, 'officer', { role: 'quality_officer', orgUnitId: null });
    secondOfficer = await bench.createStaff(h, 'officer2', { role: 'quality_officer', orgUnitId: null });
    reviewer = await bench.createStaff(h, 'reviewer', { role: 'external_reviewer', orgUnitId: null });
    reportsOnly = await bench.createStaff(h, 'reports', { role: `reports_${run}`, orgUnitId: null });
    unitReader = await bench.createStaff(h, 'unitreports', { role: `reports_${run}`, orgUnitId: unit });
    reporter = await bench.createStaff(h, 'reporter', { role: 'reporter', orgUnitId: null });
    hospitalOfficer = await bench.createStaff(hospital, 'officer', { role: 'quality_officer', orgUnitId: null });
    otherOfficer = await bench.createStaff(other, 'officer', { role: 'quality_officer', orgUnitId: null });
  });

  afterAll(() => bench?.close());

  const fetchFile = (who: { cookie: string }, url: string) =>
    as(who)
      .get(url)
      .buffer(true)
      .parse((r, done) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => done(null, Buffer.concat(chunks)));
      });
  const exportsOf = (actorId: string) =>
    bench.owner.db
      .select({ changes: auditLog.changes })
      .from(auditLog)
      .where(and(eq(auditLog.tenantId, h.id), eq(auditLog.actorId, actorId), eq(auditLog.action, 'pci_evidence_exported')));

  it('reads a requirement from a reference line, and orders numbers as the standard does', () => {
    expect(requirementOf('PCI DSS 12.10.7')).toBe('12.10.7');
    expect(requirementOf(' pci dss v4.0.1 3.2 ')).toBe('3.2');
    expect(requirementOf('PCI DSS requirement 6.2.2')).toBe('6.2.2');
    expect(requirementOf('12.4.2')).toBe('12.4.2');
    for (const not of ['PCI DSS v4.0.1', 'ISO 27001 A.5.1', 'PCI DSS 13.1', 'PCI DSS 0.1', 'A3.2.1', 'see 12.4', '']) expect(`${not}: ${requirementOf(not)}`).toBe(`${not}: null`);
    expect(['12.10', '2.10', '12.4.2', '2.1', '12', '12.4'].sort(byNumber)).toEqual(['2.1', '2.10', '12', '12.4', '12.4.2', '12.10']);
  });

  it('is for whoever reads reports or the audit trail for the whole organization, on an information-security client', async () => {
    await http().get('/pci-evidence').expect(401);
    await as(reporter).get('/pci-evidence').expect(403);
    await as(unitReader).get('/pci-evidence').expect(403);
    expect(await view(hospitalOfficer)).toEqual({ available: false, hidden: [], truncated: false, requirements: [] });
    const empty = await view(officer);
    expect(empty.available).toBe(true);
    expect(empty.hidden).toEqual([]);
    expect(empty.requirements.map((r) => r.number)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12']);
    // The numbers the starting content speaks of are listed, with nothing under them yet.
    expect(item(empty, '12.10.7')).toEqual({ ref: '12.10.7', records: [] });
    expect(empty.requirements.flatMap((r) => r.items).every((i) => i.records.length === 0)).toBe(true);
    // Each requirement's own line comes first, then its parts in order.
    const twelve = empty.requirements[11].items.map((i) => i.ref);
    expect(twelve[0]).toBe('12');
    expect(twelve.indexOf('12.4.2')).toBeLessThan(twelve.indexOf('12.10.1'));
  });

  it('lists the records that name each requirement', async () => {
    const [tenant] = await bench.owner.db.select({ timeZone: tenants.timeZone }).from(tenants).where(eq(tenants.id, h.id));
    const today = dayOf(new Date(), tenant.timeZone);
    // A starter risk (3.2, 3.4, 12.10.7), document 6 (12.5.1 …) and the privacy course (no requirement).
    const risk = (await as(officer).post('/starter/risks').send({ keys: ['card_numbers_outside_cde'] }).expect(200)).body.loaded[0];
    const doc = (await as(officer).post('/starter/documents').send({ keys: ['6'], unitId: unit }).expect(200)).body.loaded[0];
    const course = (await as(officer).post('/starter/courses').send({ keys: ['secure_coding', 'privacy'] }).expect(200)).body.loaded[0];
    const check = (
      await as(officer)
        .post('/compliance/checks')
        .send({ title: { en: 'Scope confirmation' }, requirements: ['12.5.2', '12.5.2.1', 'A3.2.1'], frequencyMonths: 6, performerId: officer.id, reviewerId: secondOfficer.id, firstDueOn: shiftDay(today, 30) })
        .expect(201)
    ).body as { id: string; reference: string };
    const provider = (await as(officer).post('/providers').send({ name: { en: `Cloud host ${run}` }, services: { en: 'Hosting.' }, accountData: 'handles', ownerId: officer.id }).expect(201)).body as {
      id: string;
      reference: string;
      revision: number;
    };
    await as(officer)
      .put(`/providers/${provider.id}/responsibilities`)
      .send({ revision: provider.revision, lines: [{ requirement: '9', responsibility: 'provider' }, { requirement: '12', responsibility: 'shared' }] })
      .expect(200);

    const v = await view(officer);
    expect(item(v, '3.2')!.records).toEqual([expect.objectContaining({ kind: 'risk', id: risk.id, reference: risk.reference, status: 'proposed' })]);
    expect(item(v, '12.10.7')!.records.map((r) => r.id)).toEqual([risk.id]);
    expect(item(v, '12.5.2.1')!.records.map((r) => [r.kind, r.reference])).toEqual([
      ['document', doc.reference],
      ['check', check.reference],
    ]);
    expect(item(v, '12.5.2.1')!.records[1]).toMatchObject({ status: 'active', nextDueOn: shiftDay(today, 30), title: { en: 'Scope confirmation' } });
    expect(item(v, '12.5.2.1')!.records[0]).toMatchObject({ status: 'draft' });
    // A starter course is loaded as a draft: its manager sees it, as a draft and never as "active".
    expect(item(v, '6.2.2')!.records).toEqual([expect.objectContaining({ kind: 'course', id: course.id, status: 'draft' })]);
    expect(v.truncated).toBe(false);
    expect(item(v, '9')!.records).toEqual([expect.objectContaining({ kind: 'provider', id: provider.id, reference: provider.reference, responsibility: 'provider' })]);
    expect(item(v, '12')!.records).toEqual([expect.objectContaining({ kind: 'provider', responsibility: 'shared' })]);
    // An appendix requirement is not one of the twelve: left out, not misfiled.
    expect(v.requirements.flatMap((r) => r.items).some((i) => i.ref.startsWith('A'))).toBe(false);

    // A reference the client typed itself counts, and one that is not a requirement does not.
    const settings = (await as(officer).get('/risks/settings').expect(200)).body as { categories: { id: string }[] };
    const typed = (
      await as(officer)
        .post('/risks')
        .send({ orgUnitId: null, categoryId: settings.categories[0].id, title: { en: 'Old firewall rules' }, cause: { en: 'c' }, event: { en: 'e' }, consequence: { en: 'q' }, ownerId: officer.id, references: ['PCI DSS v4.0.1 1.2.7', 'ISO 27001 A.8.20'] })
        .expect(201)
    ).body as { id: string };
    expect(item(await view(officer), '1.2.7')!.records.map((r) => r.id)).toEqual([typed.id]);
  });

  it('records an external reviewer reading it, and nobody else', async () => {
    const read = () =>
      bench.owner.db
        .select({ changes: auditLog.changes })
        .from(auditLog)
        .where(and(eq(auditLog.tenantId, h.id), eq(auditLog.action, 'external_reviewer_viewed'), sql`${auditLog.changes} ->> 'route' like '%pci-evidence%'`));
    await view(officer);
    await view(reviewer); // holds the role, and is staff
    expect(await read()).toEqual([]);
    // The same person as an assessor with dated access.
    const now = dayOf(new Date(), 'UTC');
    await bench.owner.db
      .update(users)
      .set({ kind: 'external_reviewer', accessFrom: shiftDay(now, -1), accessUntil: shiftDay(now, 7) })
      .where(eq(users.id, reviewer.id));
    try {
      await view(reviewer);
      const rows = await read();
      expect(rows).toHaveLength(1);
      expect(screenOf((rows[0].changes as { route: string }).route)).toBe('pciEvidence');
    } finally {
      await bench.owner.db.update(users).set({ kind: 'staff', accessFrom: null, accessUntil: null }).where(eq(users.id, reviewer.id));
    }
  });

  it('shows each reader only the kinds of record they read in full', async () => {
    // The assessor reads documents, risks, training and providers; the calendar too where the role holds it.
    const theirs = await view(reviewer);
    expect(theirs.available).toBe(true);
    expect(theirs.hidden.filter((k) => k !== 'check')).toEqual([]);
    expect(item(theirs, '9')!.records).toHaveLength(1);
    expect(item(theirs, '12.5.2.1')!.records.map((r) => r.kind)).toContain('document');
    // Within a kind, only what they could open in its module (security review 37): not a risk still proposed, which
    // is its managers' and its raiser's, nor a course with no published version. A risk on the register, yes.
    expect(item(theirs, '3.2')!.records).toEqual([]);
    expect(item(theirs, '12.10.7')!.records).toEqual([]);
    expect(item(theirs, '6.2.2')!.records).toEqual([]);
    expect(item(theirs, '1.2.7')).toBeUndefined(); // typed in, and still a proposal: not even its number is listed
    // Another manager takes it onto the register (whoever raised it may not).
    const [typed] = item(await view(officer), '1.2.7')!.records;
    const { revision } = (await as(secondOfficer).get(`/risks/${typed.id}`).expect(200)).body as { revision: number };
    await as(secondOfficer)
      .post(`/risks/${typed.id}/proposal/accept`)
      .send({ revision, ownerId: officer.id, current: { likelihood: 2, impact: 2 }, inherent: { likelihood: 3, impact: 2 } })
      .expect(200);
    expect(item(await view(reviewer), '1.2.7')!.records).toEqual([expect.objectContaining({ kind: 'risk', status: 'open' })]);
    const [proposed] = item(await view(officer), '3.2')!.records;
    await as(reviewer).get(`/risks/${proposed.id}`).expect(404);
    await as(reviewer).get(`/training/courses/${item(await view(officer), '6.2.2')!.records[0].id}`).expect(404);

    // Past the most that is read, the view says it is cut short.
    const most = EVIDENCE_LIMITS.most;
    EVIDENCE_LIMITS.most = 1;
    try {
      expect((await view(officer)).truncated).toBe(true);
    } finally {
      EVIDENCE_LIMITS.most = most;
    }
    expect((await view(officer)).truncated).toBe(false);

    // Someone who reads reports and nothing else sees the list of requirements, and no record.
    const bare = await view(reportsOnly);
    expect([...bare.hidden].sort()).toEqual(['check', 'course', 'document', 'incident', 'provider', 'risk']);
    expect(bare.requirements.flatMap((r) => r.items).every((i) => i.records.length === 0)).toBe(true);
    expect(item(bare, '3.2')).toEqual({ ref: '3.2', records: [] });

    // A module switched off hides its kind.
    await bench.withoutModules(h, ['providers']);
    const without = await view(officer);
    expect(without.hidden).toEqual(['provider']);
    expect(item(without, '9')!.records).toEqual([]);
  });

  it('lists major incidents and incidents with a log of external notifications under 12.10.1, for those who see incidents in full', async () => {
    const said = `Card data seen in a log ${run}`;
    const report = async () =>
      (
        await as(reporter)
          .post('/incidents')
          .send({ type: 'incident', categoryId: Object.values(h.categories)[0], orgUnitId: unit, occurredAt: new Date(Date.now() - 3_600_000).toISOString(), description: said, harmLevel: 'none', anonymous: false })
          .expect(201)
      ).body as { id: string; reference: string };
    const plain = await report();
    const major = await report();
    const told = await report();
    // One is made a major incident: its log starts with the client's default entries.
    const { revision } = (await as(officer).get(`/incidents/${major.id}`).expect(200)).body as { revision: number };
    await as(officer).post(`/incidents/${major.id}/triage`).send({ harmLevel: 'severe', isSentinel: true, ownerUnitId: unit, revision }).expect(200);
    // Another has two entries added by hand, one of them sent.
    const url = `/incidents/${told.id}/notices`;
    await as(officer).post(url).send({ recipientType: 'customer_bank', name: `Bank ${run}`, dueHours: 48 }).expect(201);
    const log = (await as(officer).post(url).send({ recipientType: 'acquirer', name: 'Acquirer', dueHours: 4 }).expect(201)).body as { items: { id: string; revision: number; recipientType: string }[] };
    const bank = log.items.find((n) => n.recipientType === 'customer_bank')!;
    await as(officer)
      .patch(`${url}/${bank.id}`)
      .send({ revision: bank.revision, sent: { at: new Date(Date.now() - 60_000).toISOString(), method: 'email' } })
      .expect(200);

    const v = await view(officer);
    expect(v.hidden).not.toContain('incident');
    const listed = item(v, '12.10.1')!.records.filter((r) => r.kind === 'incident');
    expect(listed.map((r) => r.id).sort()).toEqual([major.id, told.id].sort());
    expect(listed.map((r) => r.id)).not.toContain(plain.id);
    const m = listed.find((r) => r.id === major.id)!;
    expect(m).toMatchObject({ reference: major.reference, major: true, status: 'triaged' });
    expect(m.notices!.pending).toBeGreaterThan(0);
    expect(listed.find((r) => r.id === told.id)).toMatchObject({ major: false, notices: { sent: 1, pending: 1, overdue: 0, notRequired: 0 } });
    // Named by its category; nothing of what was written, nor of who reported it.
    expect(Object.keys(m.title)).toContain('en');
    expect(JSON.stringify(v)).not.toContain(said);
    expect(JSON.stringify(v)).not.toContain(reporter.id);
    // Nowhere else than 12.10.1.
    expect(v.requirements.flatMap((r) => r.items).filter((i) => i.records.some((r) => r.kind === 'incident')).map((i) => i.ref)).toEqual(['12.10.1']);

    // The assessor reads incidents across the organization, so sees them; a reader of reports alone does not.
    expect(item(await view(reviewer), '12.10.1')!.records.filter((r) => r.kind === 'incident')).toHaveLength(2);
    const bare = await view(reportsOnly);
    expect(bare.hidden).toContain('incident');
    expect(item(bare, '12.10.1')!.records).toEqual([]);
  });

  it('exports the view as CSV and PDF: the same records as the page, with whose they are, the day, the reader and the note; audited', async () => {
    const url = '/pci-evidence/export';
    await http().get(`${url}?format=csv`).expect(401);
    await as(reporter).get(`${url}?format=csv`).expect(403);
    await as(officer).get(url).expect(400);
    await as(officer).get(`${url}?format=xlsx`).expect(400);
    expect((await as(officer).get(`${url}?format=csv&locale=ar`).expect(400)).body).toMatchObject({ code: 'language_mismatch' });
    expect((await as(hospitalOfficer).get(`${url}?format=csv`).expect(404)).body).toEqual({ code: 'not_available' });

    const shown = (await view(officer)).requirements.flatMap((r) => r.items).flatMap((i) => i.records);
    const res = await fetchFile(officer, `${url}?format=csv`).expect(200);
    expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['content-disposition']).toMatch(/^attachment; filename="pci-dss-evidence-\d{4}-\d{2}-\d{2}-en\.csv"$/);
    const file = (res.body as Buffer).toString('utf8');
    const lines = file.replace(/^\ufeff/, '').split('\r\n');
    expect(lines[0]).toBe('"PCI DSS evidence"');
    expect(lines[1]).toBe(`"Organization","Hospital main"`);
    expect(lines[2]).toMatch(/^"Date","\d{4}-\d{2}-\d{2}"$/);
    expect(lines[3]).toBe(`"Exported by","${officer.name}"`);
    expect(lines[4]).toContain('it does not say that a requirement is met');
    // The providers module is off since the test before last: the file says which kind is left out, as the page does.
    expect(file).toContain('Not shown: providers');
    expect(file).toContain('"Requirement","Number","Kind","Reference","Title","State"');
    for (const r of shown) expect(file).toContain(`"${r.reference}"`);
    expect(shown.length).toBeGreaterThan(4);
    expect(file).toContain('"Draft, not published yet"');
    expect(file).toContain('"12.10.7"');
    expect(file).toMatch(/"1\. [^"]+","1","","","","Nothing recorded yet"/);
    expect(file).not.toContain(reporter.id);
    const [csvAudit] = await exportsOf(officer.id);
    expect(csvAudit.changes).toEqual({ format: 'csv', locale: 'en', rows: shown.length, sha256: res.headers['x-content-sha256'] });

    // A reader of reports alone: the requirements, and not one record.
    const bare = ((await fetchFile(reportsOnly, `${url}?format=csv`).expect(200)).body as Buffer).toString('utf8');
    for (const r of shown) expect(bare).not.toContain(`"${r.reference}"`);
    expect(bare).toContain('Not shown: ');

    // The PDF, through the renderer.
    const dir = await mkdtemp(join(tmpdir(), 'pcievi-'));
    try {
      const pdf = await fetchFile(officer, `${url}?format=pdf&locale=en`).expect(200);
      expect(pdf.headers['content-type']).toBe('application/pdf');
      expect(pdf.headers['content-disposition']).toMatch(/-en\.pdf"$/);
      const path = join(dir, 'evidence.pdf');
      await writeFile(path, pdf.body as Buffer);
      const words = execFileSync('pdftotext', ['-raw', path, '-'], { encoding: 'utf8' }).replace(/[\u2066-\u2069\u202a-\u202e\u200e\u200f]/g, '').replace(/\s+/g, ' ');
      for (const expected of ['PCI DSS evidence', 'Hospital main', 'Exported by', officer.name, 'it does not say that a requirement is met', '12. ', 'Nothing recorded yet', 'Draft, not published yet', ...shown.map((r) => r.reference)]) {
        expect(words).toContain(expected);
      }
      const audits = await exportsOf(officer.id);
      expect(audits.map((a) => (a.changes as { format: string }).format).sort()).toEqual(['csv', 'pdf']);
      expect(audits.find((a) => (a.changes as { format: string }).format === 'pdf')!.changes).toMatchObject({ locale: 'en', rows: shown.length, pages: expect.any(Number), sha256: pdf.headers['x-content-sha256'] });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }

    // The assessor's copy is theirs to take, and is recorded like anyone's.
    await fetchFile(reviewer, `${url}?format=csv`).expect(200);
    expect(await exportsOf(reviewer.id)).toHaveLength(1);
  }, 120_000);

  it('keeps each client to its own', async () => {
    const theirs = await view(otherOfficer);
    expect(theirs.available).toBe(true);
    expect(theirs.requirements.flatMap((r) => r.items).every((i) => i.records.length === 0)).toBe(true);
  });
});
