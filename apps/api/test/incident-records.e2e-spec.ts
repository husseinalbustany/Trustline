import '../src/env.js';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, desc, eq } from 'drizzle-orm';
import { auditLog, incidents, tenants } from '../src/database/schema.js';
import { momentIn } from '../src/i18n/time-zones.js';
import { IncidentRecords } from '../src/incidents/records.service.js';
import { readCsv } from '../src/policies/csv.js';
import { dayOf, shiftDay } from '../src/i18n/time-zones.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * Quality review 8, should-fix 1: an incident printed (`GET
 * /incidents/:id/pdf`), as its page shows it to the reader, and the incident
 * list exported as filtered (`GET /incidents/export.csv`), both audited.
 */
describe('incidents: printed and exported', () => {
  const run = randomBytes(4).toString('hex');
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let other: Hospital;
  let today: string;
  let d1: string;
  let quality: Staff;
  let nurse: Staff;
  let colleague: Staff;
  let otherQuality: Staff;
  let assignee: Staff;
  let surveyor: Staff;
  let zone: string;
  let dir: string;
  let named: { id: string; reference: string };
  let anonymous: { id: string; reference: string };
  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
  });
  // Each PDF is printed by a browser started for it alone, with a profile of
  // its own (src/policies/pdf/renderer.ts): one to two seconds each, more in
  // a full run beside other files. A test printing several needs more than
  // the default 5 seconds, as the other PDF tests have (document-pdf,
  // actions-pdf).
  const PDF_TEST_MS = 60_000;
  const binary = (who: { cookie: string }, url: string) =>
    as(who)
      .get(url)
      .buffer(true)
      .parse((r, done) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => done(null, Buffer.concat(chunks)));
      });
  const text = async (body: Buffer, name: string) => {
    const file = join(dir, `${name}.pdf`);
    await writeFile(file, body);
    return execFileSync('pdftotext', ['-raw', file, '-'], { encoding: 'utf8' }).replace(/[⁦-⁩]/g, '').replace(/\s+/g, ' ');
  };
  const report = async (who: Staff, description: string, anon: boolean) =>
    (
      await as(who)
        .post('/incidents')
        .send({ type: 'incident', categoryId: Object.values(h.categories)[0], orgUnitId: d1, occurredAt: new Date(Date.now() - 3_600_000).toISOString(), description, harmLevel: 'none', anonymous: anon })
        .expect(201)
    ).body as { id: string; reference: string };

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'incident-records-'));
    bench = await testBench('irec', run);
    h = await bench.createHospital('main');
    other = await bench.createHospital('other');
    const [tenant] = await bench.owner.db.select({ timeZone: tenants.timeZone }).from(tenants).where(eq(tenants.id, h.id));
    zone = tenant.timeZone;
    today = dayOf(new Date(), tenant.timeZone);
    d1 = await bench.createUnit(h, 'department', 'D1', null);
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    nurse = await bench.createStaff(h, 'nurse', { role: 'reporter', orgUnitId: d1 });
    colleague = await bench.createStaff(h, 'colleague', { role: 'reporter', orgUnitId: d1 });
    otherQuality = await bench.createStaff(other, 'quality', { role: 'quality_officer', orgUnitId: null });
    assignee = await bench.createStaff(h, 'assignee', { role: 'quality_officer', orgUnitId: null });
    // Reads incidents and the audit trail for the whole hospital, and is not told who reported (the shape of an external reviewer).
    await bench.createRole(h, `surveyor_${run}`, ['audit.view', 'incidents.view']);
    surveyor = await bench.createStaff(h, 'surveyor', { role: `surveyor_${run}`, orgUnitId: null });
    named = await report(nurse, `A fall in the corridor ${run}.`, false);
    anonymous = await report(colleague, `A spill left on the floor ${run}.`, true);
    const page = (await as(quality).get(`/incidents/${named.id}`).expect(200)).body;
    await as(quality).post(`/incidents/${named.id}/triage`).send({ harmLevel: 'none', isSentinel: false, ownerUnitId: d1, assignedTo: assignee.id, revision: page.revision }).expect(200);
    await as(quality).post(`/incidents/${named.id}/comments`).send({ body: `Internal note ${run}`, visibility: 'internal' }).expect(201);
    await as(quality).post(`/incidents/${named.id}/comments`).send({ body: `Thank you for reporting ${run}`, visibility: 'everyone' }).expect(201);
    const fresh = (await as(quality).get(`/incidents/${named.id}`).expect(200)).body;
    await as(quality).post(`/incidents/${named.id}/actions`).send({ revision: fresh.revision, title: { en: `Fix the corridor light ${run}` }, ownerId: nurse.id, dueOn: shiftDay(today, 14), strength: 'stronger' }).expect(201);
  }, 120_000);

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
    await bench?.close();
  });

  it('prints an incident for whoever reads it, and only what they read', async () => {
    const url = `/incidents/${named.id}/pdf`;
    await http().get(url).expect(401);
    await as(colleague).get(url).expect(404);
    await as(otherQuality).get(url).expect(404);
    await as(quality).get(`${url}?locale=ar`).expect(400);
    await as(quality).get(`${url}?extra=1`).expect(400);
    const res = await binary(quality, url).expect(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['content-disposition']).toBe(`attachment; filename="${named.reference}-en.pdf"`);
    expect(res.headers['x-content-sha256']).toMatch(/^[0-9a-f]{64}$/);
    const handler = await text(res.body as Buffer, 'handler');
    for (const words of ['Incident record', named.reference, `A fall in the corridor ${run}.`, nurse.name, `Internal note ${run}`, `Thank you for reporting ${run}`, `Fix the corridor light ${run}`, 'Timeline', 'Investigation', `Printed by ${quality.name}`]) {
      expect(handler).toContain(words);
    }
    // Its reporter: their own report, without what is internal.
    const own = await text((await binary(nurse, url).expect(200)).body as Buffer, 'reporter');
    expect(own).toContain(`A fall in the corridor ${run}.`);
    expect(own).toContain(`Thank you for reporting ${run}`);
    expect(own).not.toContain(`Internal note ${run}`);
    expect(own).not.toContain(`Fix the corridor light ${run}`);
    // An anonymous report names nobody.
    const anon = await text((await binary(quality, `/incidents/${anonymous.id}/pdf`).expect(200)).body as Buffer, 'anonymous');
    expect(anon).toContain('Anonymous');
    expect(anon).not.toContain(colleague.name);
    const entries = await bench.owner.db.select({ entityId: auditLog.entityId, changes: auditLog.changes }).from(auditLog).where(and(eq(auditLog.tenantId, h.id), eq(auditLog.action, 'incident_printed')));
    expect(entries.map((e) => e.entityId)).toEqual(expect.arrayContaining([named.id, anonymous.id]));
    expect(entries[0].changes).toMatchObject({ locale: 'en', pages: expect.any(Number), sha256: expect.stringMatching(/^[0-9a-f]{64}$/) });
  }, PDF_TEST_MS);

  it('exports the list as filtered, as the list gives it to the reader, audited without the filters’ values', async () => {
    await http().get('/incidents/export.csv').expect(401);
    await as(quality).get('/incidents/export.csv?status=bogus').expect(400);
    await as(quality).get('/incidents/export.csv?page=2').expect(400);
    await as(nurse).get('/incidents/export.csv?channel=app').expect(403);
    const all = await as(quality).get('/incidents/export.csv').expect(200);
    expect(all.headers['content-type']).toMatch(/^text\/csv/);
    expect(all.headers['content-disposition']).toMatch(/^attachment; filename="incidents-\d{4}-\d{2}-\d{2}\.csv"$/);
    const csv = all.text as string;
    expect(csv.split('\r\n')[0]).toContain('"Reference","Type","Category","Where it happened"');
    expect(csv).toContain(named.reference);
    expect(csv).toContain(anonymous.reference);
    const triaged = (await as(quality).get(`/incidents/export.csv?status=triaged&reference=${named.reference}`).expect(200)).text as string;
    expect(triaged).toContain(named.reference);
    expect(triaged).not.toContain(anonymous.reference);
    // A reporter's list: their own reports only, as on screen.
    const own = (await as(nurse).get('/incidents/export.csv').expect(200)).text as string;
    expect(own).toContain(named.reference);
    expect(own).not.toContain(anonymous.reference);
    const entries = await bench.owner.db.select({ changes: auditLog.changes }).from(auditLog).where(and(eq(auditLog.tenantId, h.id), eq(auditLog.action, 'incidents_exported')));
    expect(entries.map((e) => e.changes)).toEqual(expect.arrayContaining([expect.objectContaining({ filters: ['reference', 'status'], locale: 'en', rows: 1 })]));
    expect(JSON.stringify(entries)).not.toContain(named.reference);
  });

  it('prints for a handler who is not told who reported "Not shown"; a reporter’s copy has no deadlines and no assignee', async () => {
    const url = `/incidents/${named.id}/pdf`;
    const [row] = await bench.owner.db.select({ triageDueAt: incidents.triageDueAt, closeDueAt: incidents.closeDueAt }).from(incidents).where(eq(incidents.id, named.id));
    const closeDue = momentIn(row.closeDueAt!, zone);
    const handler = await text((await binary(quality, url).expect(200)).body as Buffer, 'handler-2');
    expect(handler).toContain(assignee.name);
    expect(handler).toContain(closeDue);
    const surveyed = await text((await binary(surveyor, url).expect(200)).body as Buffer, 'surveyor');
    // (The nurse is named elsewhere only as the owner of an action.)
    expect(surveyed).toContain('Reported by Not shown');
    expect(surveyed).toContain('The reporter Reported');
    const own = await text((await binary(nurse, url).expect(200)).body as Buffer, 'reporter-2');
    expect(own).not.toContain(assignee.name);
    expect(own).not.toContain(closeDue);
    expect(own).not.toContain(momentIn(row.triageDueAt!, zone));
  }, PDF_TEST_MS);

  it('H1 (security review 31): a reporter printing their own incident is not named, in the trail or its files, to one not told who reported', async () => {
    const own = await report(nurse, `Printed by its reporter ${run}.`, false);
    await binary(nurse, `/incidents/${own.id}/pdf`).expect(200);
    // Its handler prints it by name, as on the timeline.
    await binary(quality, `/incidents/${own.id}/pdf`).expect(200);
    const [printed] = await bench.owner.db
      .select({ id: auditLog.id, changes: auditLog.changes })
      .from(auditLog)
      .where(and(eq(auditLog.entityId, own.id), eq(auditLog.action, 'incident_printed'), eq(auditLog.actorId, nurse.id)));
    expect(printed.changes).toMatchObject({ byReporter: true });
    type Entry = { id: string; action: string; actor: { kind: string; name?: unknown }; details?: Record<string, unknown> | null };
    const seen = (await as(surveyor).get(`/audit/entries?reference=${own.reference}`).expect(200)).body.items as Entry[];
    const prints = seen.filter((e) => e.action === 'incident_printed');
    expect(prints).toHaveLength(2);
    expect(prints.find((e) => e.id === printed.id)!.actor).toEqual({ kind: 'reporter' });
    expect(JSON.stringify(prints.find((e) => e.id === printed.id))).not.toContain('byReporter');
    expect(prints.find((e) => e.id !== printed.id)!.actor).toMatchObject({ kind: 'person' });
    expect(JSON.stringify(seen)).not.toContain(nurse.name);
    // Nor by listing what the reporter did.
    const byNurse = (await as(surveyor).get(`/audit/entries?actorId=${nurse.id}&actions=incident_printed`).expect(200)).body.items as Entry[];
    expect(byNurse.map((e) => e.id)).not.toContain(printed.id);
    // Nor in the trail's CSV file.
    const file = (await as(surveyor).get(`/audit/exports/entries?actions=incident_printed`).expect(200)).text as string;
    expect(file).not.toContain(nurse.name);
    // One told who reported sees who printed it.
    const told = (await as(quality).get(`/audit/entries?reference=${own.reference}`).expect(200)).body.items as Entry[];
    expect(told.find((e) => e.id === printed.id)!.actor).toMatchObject({ kind: 'person', id: nurse.id });
  }, PDF_TEST_MS);

  it('L1, L2 and csvCell (security review 31): sentinel=false audited; past the limit refused, never cut; formulas neutralised; a reporter’s deadlines blank', async () => {
    await as(quality).get('/incidents/export.csv?sentinel=false&mine=false&open=false').expect(200);
    const [entry] = await bench.owner.db
      .select({ changes: auditLog.changes })
      .from(auditLog)
      .where(and(eq(auditLog.tenantId, h.id), eq(auditLog.action, 'incidents_exported')))
      .orderBy(desc(auditLog.occurredAt))
      .limit(1);
    expect(entry.changes).toMatchObject({ filters: ['sentinel'] });

    const formula = await report(nurse, `=HYPERLINK("https://example.invalid") ${run}`, false);
    const at = await report(nurse, `@SUM(A1) ${run}`, false);
    const parsed = readCsv((await as(quality).get('/incidents/export.csv').expect(200)).text as string)!;
    const excerpts = new Map(parsed.rows.map((r) => [r.cells[0], r.cells[13]]));
    expect(parsed.headings).toHaveLength(14);
    expect(excerpts.get(formula.reference)).toBe(`'=HYPERLINK("https://example.invalid") ${run}`);
    expect(excerpts.get(at.reference)).toBe(`'@SUM(A1) ${run}`);

    // A reporter's own rows: the deadline columns blank; a handler's: filled.
    const mine = readCsv((await as(nurse).get('/incidents/export.csv').expect(200)).text as string)!;
    const theirs = mine.rows.find((r) => r.cells[0] === named.reference)!;
    expect([theirs.cells[10], theirs.cells[11], theirs.cells[12]]).toEqual(['', '', '']);
    const handled = readCsv((await as(quality).get('/incidents/export.csv').expect(200)).text as string)!.rows.find((r) => r.cells[0] === named.reference)!;
    expect(handled.cells[11]).not.toBe('');

    const records = bench.app.get(IncidentRecords);
    records.limit = 1;
    try {
      const refused = await as(quality).get('/incidents/export.csv').expect(422);
      expect(refused.body).toMatchObject({ code: 'too_many_rows', limit: 1 });
      await as(quality).get(`/incidents/export.csv?reference=${named.reference}`).expect(200);
    } finally {
      records.limit = 10_000;
    }
  });
});
