import '../src/env.js';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import { auditLog, tenants } from '../src/database/schema.js';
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
  let dir: string;
  let named: { id: string; reference: string };
  let anonymous: { id: string; reference: string };
  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
  });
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
    today = dayOf(new Date(), tenant.timeZone);
    d1 = await bench.createUnit(h, 'department', 'D1', null);
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    nurse = await bench.createStaff(h, 'nurse', { role: 'reporter', orgUnitId: d1 });
    colleague = await bench.createStaff(h, 'colleague', { role: 'reporter', orgUnitId: d1 });
    otherQuality = await bench.createStaff(other, 'quality', { role: 'quality_officer', orgUnitId: null });
    named = await report(nurse, `A fall in the corridor ${run}.`, false);
    anonymous = await report(colleague, `A spill left on the floor ${run}.`, true);
    const page = (await as(quality).get(`/incidents/${named.id}`).expect(200)).body;
    await as(quality).post(`/incidents/${named.id}/triage`).send({ harmLevel: 'none', isSentinel: false, ownerUnitId: d1, revision: page.revision }).expect(200);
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
  });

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
});
