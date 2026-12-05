import '../src/env.js';
import { randomBytes } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { auditLog, documents, risks, trainingCourses } from '../src/database/schema.js';
import { INFOSEC_STARTER_COURSES, INFOSEC_STARTER_DOCUMENTS, INFOSEC_STARTER_RISKS } from '../src/identity/infosec-content.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

type Item = { key: string; loaded: { id: string; reference: string | null } | null; inCatalogue?: { id: string; reference: string } | null };
type List = { available: boolean; risks: Item[] | null; documents: Item[] | null; courses: Item[] | null };
type Result = { loaded: { key: string; id: string; reference: string | null }[]; skipped: { key: string; reason: string }[] };

/** Starter content (docs/specs/starter-content.md). */
describe('starter content', () => {
  const run = randomBytes(4).toString('hex');
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital; // information security, English and Arabic
  let hospital: Hospital; // healthcare: nothing to load
  let other: Hospital; // another information-security client
  let officer: Staff; // quality_officer everywhere: manages the three modules
  let riskOnly: Staff; // risks.manage everywhere, nothing else
  let unitManager: Staff; // department_manager of one unit: manages, but not everywhere
  let reporter: Staff;
  let hospitalOfficer: Staff;
  let otherOfficer: Staff;
  let d1: string;
  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
  });
  const list = async (who: Staff) => (await as(who).get('/starter').expect(200)).body as List;
  const loads = (hospitalId: string) =>
    bench.owner.db.select({ changes: auditLog.changes, actorId: auditLog.actorId }).from(auditLog).where(and(eq(auditLog.tenantId, hospitalId), eq(auditLog.action, 'starter_item_loaded')));

  beforeAll(async () => {
    bench = await testBench('starter', run);
    h = await bench.createHospital('main', { industryProfile: 'infosec', accreditationStandard: 'PCI_DSS_4', name: { en: 'Main', ar: 'الرئيسية' }, locales: ['en', 'ar'] });
    hospital = await bench.createHospital('care');
    other = await bench.createHospital('other', { industryProfile: 'infosec', accreditationStandard: 'PCI_DSS_4' });
    d1 = await bench.createUnit(h, 'department', 'D1', null);
    await bench.createRole(h, `riskmgr_${run}`, ['risks.manage', 'risks.view']);
    officer = await bench.createStaff(h, 'officer', { role: 'quality_officer', orgUnitId: null });
    riskOnly = await bench.createStaff(h, 'riskonly', { role: `riskmgr_${run}`, orgUnitId: null });
    unitManager = await bench.createStaff(h, 'unitmgr', { role: 'department_manager', orgUnitId: d1 });
    reporter = await bench.createStaff(h, 'reporter', { role: 'reporter', orgUnitId: null });
    hospitalOfficer = await bench.createStaff(hospital, 'officer', { role: 'quality_officer', orgUnitId: null });
    otherOfficer = await bench.createStaff(other, 'officer', { role: 'quality_officer', orgUnitId: null });
  });

  afterAll(() => bench?.close());

  it('lists what the profile offers, by what the reader manages for the whole organization', async () => {
    await http().get('/starter').expect(401);
    const all = await list(officer);
    expect(all.available).toBe(true);
    expect(all.risks).toHaveLength(INFOSEC_STARTER_RISKS.length);
    expect(all.documents).toHaveLength(INFOSEC_STARTER_DOCUMENTS.length);
    expect(all.courses).toHaveLength(INFOSEC_STARTER_COURSES.length);
    expect([...all.risks!, ...all.documents!, ...all.courses!].every((i) => i.loaded === null)).toBe(true);
    expect(all.documents!.map((d) => d.key)).toContain('18a');

    const some = await list(riskOnly);
    expect(some.risks).toHaveLength(INFOSEC_STARTER_RISKS.length);
    expect(some.documents).toBeNull();
    expect(some.courses).toBeNull();

    // Managing one unit, or managing nothing, is not enough.
    await as(unitManager).get('/starter').expect(403);
    await as(reporter).get('/starter').expect(403);
    // A healthcare client is offered nothing.
    expect(await list(hospitalOfficer)).toEqual({ available: false, risks: null, documents: null, courses: null });
  });

  it('refuses what the caller may not load, and what is not on the list', async () => {
    const key = INFOSEC_STARTER_RISKS[0].key;
    await http().post('/starter/risks').send({ keys: [key] }).expect(401);
    await as(reporter).post('/starter/risks').send({ keys: [key] }).expect(403);
    await as(unitManager).post('/starter/risks').send({ keys: [key] }).expect(403);
    await as(riskOnly).post('/starter/documents').send({ keys: ['1'], unitId: d1 }).expect(403);
    await as(riskOnly).post('/starter/courses').send({ keys: ['privacy'] }).expect(403);
    await as(hospitalOfficer).post('/starter/risks').send({ keys: [key] }).expect(409);
    expect((await as(officer).post('/starter/risks').send({ keys: ['no_such_risk'] }).expect(400)).body).toMatchObject({ code: 'unknown_item' });
    await as(officer).post('/starter/risks').send({ keys: [] }).expect(400);
    await as(officer).post('/starter/risks').send({ keys: [key], extra: true }).expect(400);
    expect((await as(officer).post('/starter/documents').send({ keys: ['1'] }).expect(400)).body).toMatchObject({ code: 'unit_required' });
    // Another client's unit is not a unit.
    const theirs = await bench.createUnit(other, 'department', 'X1', null);
    expect((await as(officer).post('/starter/documents').send({ keys: ['1'], unitId: theirs }).expect(400)).body).toMatchObject({ code: 'unknown_unit' });
    expect(await loads(h.id)).toHaveLength(0);
  });

  it('loads risks as unrated proposals, once each, audited', async () => {
    const [first, second, third] = INFOSEC_STARTER_RISKS;
    const done = (await as(riskOnly).post('/starter/risks').send({ keys: [first.key, second.key, first.key] }).expect(200)).body as Result;
    expect(done.loaded.map((l) => l.key)).toEqual([first.key, second.key]);
    expect(done.skipped).toEqual([]);
    const rows = await bench.owner.db.select().from(risks).where(eq(risks.tenantId, h.id));
    expect(rows).toHaveLength(2);
    const risk = rows.find((r) => r.id === done.loaded[0].id)!;
    expect(risk).toMatchObject({ status: 'proposed', ownerId: riskOnly.id, orgUnitId: null, reference: done.loaded[0].reference });
    // In the client's languages only.
    expect(Object.keys(risk.title).sort()).toEqual(['ar', 'en']);
    expect(risk.title.en).toBe(first.title.en);

    // Again, with one more: only the new one is made.
    const again = (await as(officer).post('/starter/risks').send({ keys: [first.key, third.key] }).expect(200)).body as Result;
    expect(again.loaded.map((l) => l.key)).toEqual([third.key]);
    expect(again.skipped).toEqual([{ key: first.key, reason: 'already_loaded' }]);
    expect(await bench.owner.db.select({ id: risks.id }).from(risks).where(eq(risks.tenantId, h.id))).toHaveLength(3);

    const listed = await list(officer);
    expect(listed.risks!.find((r) => r.key === first.key)!.loaded).toEqual({ id: done.loaded[0].id, reference: done.loaded[0].reference });
    expect(listed.risks!.filter((r) => r.loaded).map((r) => r.key).sort()).toEqual([first.key, second.key, third.key].sort());

    const audited = await loads(h.id);
    expect(audited).toHaveLength(3);
    expect(audited.find((a) => (a.changes as { code: string }).code === first.key)).toMatchObject({
      actorId: riskOnly.id,
      changes: { kind: 'risk', code: first.key, recordId: done.loaded[0].id, reference: done.loaded[0].reference },
    });
    // The register's own entry is there too.
    const created = await bench.owner.db.select({ id: auditLog.id }).from(auditLog).where(and(eq(auditLog.tenantId, h.id), eq(auditLog.action, 'risk_created'), eq(auditLog.entityId, done.loaded[0].id)));
    expect(created).toHaveLength(1);
  });

  it('makes one record when two people load the same item at once', async () => {
    const key = INFOSEC_STARTER_RISKS[5].key;
    const both = await Promise.all([as(officer).post('/starter/risks').send({ keys: [key] }), as(riskOnly).post('/starter/risks').send({ keys: [key] })]);
    // One loads it. The other either ran after it (200, skipped) or met it
    // running (409 `load_in_progress`, refused at once: security review 36, L5).
    const done = both.filter((r) => r.status === 200).map((r) => r.body as Result);
    const refused = both.filter((r) => r.status === 409);
    expect(done.length + refused.length).toBe(2);
    for (const r of refused) expect(r.body).toEqual({ code: 'load_in_progress' });
    expect(done.flatMap((r) => r.loaded)).toHaveLength(1);
    expect(done.flatMap((r) => r.skipped)).toEqual(done.length === 2 ? [{ key, reason: 'already_loaded' }] : []);
    const made = await bench.owner.db.select({ id: risks.id }).from(risks).where(eq(risks.id, done.flatMap((r) => r.loaded)[0].id));
    expect(made).toHaveLength(1);
  });

  it('refuses a load at once while another runs (409 load_in_progress), never waiting for it', async () => {
    const key = INFOSEC_STARTER_RISKS[6].key;
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    let held!: () => void;
    const holding = new Promise<void>((resolve) => (held = resolve));
    // Another load, as far as the lock goes: the same client's lock, held.
    const other = bench.owner.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`starter:${h.id}`}, 0))`);
      held();
      await released;
    });
    await holding;
    const started = Date.now();
    try {
      expect((await as(officer).post('/starter/risks').send({ keys: [key] }).expect(409)).body).toEqual({ code: 'load_in_progress' });
      expect(Date.now() - started).toBeLessThan(4_000);
    } finally {
      release();
      await other;
    }
    // Once the other is done, it loads.
    expect(((await as(officer).post('/starter/risks').send({ keys: [key] }).expect(200)).body as Result).loaded).toHaveLength(1);
  });

  it('loads documents as drafts of the chosen unit, with the review period and an outline', async () => {
    const policy = INFOSEC_STARTER_DOCUMENTS.find((d) => d.number === '6')!; // reviewed every 6 months
    const done = (await as(officer).post('/starter/documents').send({ keys: ['6', '18a'], unitId: d1 }).expect(200)).body as Result;
    expect(done.loaded.map((l) => l.key)).toEqual(['6', '18a']);
    const [doc] = await bench.owner.db.select().from(documents).where(eq(documents.id, done.loaded[0].id));
    expect(doc).toMatchObject({ tenantId: h.id, status: 'draft', ownerId: officer.id, ownerUnitId: d1, reviewMonths: 6, number: done.loaded[0].reference });
    expect(doc.title.en).toBe(policy.title.en);
    const detail = (await as(officer).get(`/policies/documents/${doc.id}`).expect(200)).body as { inProgress: { id: string } };
    const version = (await as(officer).get(`/policies/documents/${doc.id}/versions/${detail.inProgress.id}`).expect(200)).body as { status: string; content: Record<string, Record<string, string>> };
    expect(version.status).toBe('draft');
    expect(version.content.en.responsibilities).toContain('Suggested owner: PCI compliance manager');
    expect(version.content.en.responsibilities).toContain('Review every 6 months.');
    expect(Object.keys(version.content).sort()).toEqual(['ar', 'en']);

    const again = (await as(officer).post('/starter/documents').send({ keys: ['6'], unitId: d1 }).expect(200)).body as Result;
    expect(again).toEqual({ loaded: [], skipped: [{ key: '6', reason: 'already_loaded' }] });
    expect((await list(officer)).documents!.filter((d) => d.loaded).map((d) => d.key)).toEqual(['6', '18a']);
  });

  it('loads the two documents every member of staff acknowledges each year with that already set (PCI DSS 12.6.3)', async () => {
    const done = (await as(officer).post('/starter/documents').send({ keys: ['1', '4', '2'], unitId: d1 }).expect(200)).body as Result;
    expect(done.loaded.map((l) => l.key)).toEqual(['1', '4', '2']);
    const asked: Record<string, { reacknowledgeMonths: number | null; acknowledgementRequired: boolean }> = {};
    for (const l of done.loaded) {
      const detail = (await as(officer).get(`/policies/documents/${l.id}`).expect(200)).body as { reacknowledgeMonths: number | null; inProgress: { id: string } };
      const version = (await as(officer).get(`/policies/documents/${l.id}/versions/${detail.inProgress.id}`).expect(200)).body as { acknowledgementRequired: boolean };
      asked[l.key] = { reacknowledgeMonths: detail.reacknowledgeMonths, acknowledgementRequired: version.acknowledgementRequired };
    }
    expect(asked).toEqual({
      '1': { reacknowledgeMonths: 12, acknowledgementRequired: true },
      '4': { reacknowledgeMonths: 12, acknowledgementRequired: true },
      // Any other: as before, asked once if at all.
      '2': { reacknowledgeMonths: null, acknowledgementRequired: false },
    });
  });

  it('loads courses as drafts, and skips one whose code the client already uses', async () => {
    const privacy = INFOSEC_STARTER_COURSES.find((c) => c.code === 'privacy')!;
    const phishing = INFOSEC_STARTER_COURSES.find((c) => c.code === 'phishing')!;
    // The client made a course of its own under the code the starter one would take.
    const own = await as(officer)
      .post('/training/courses')
      .send({ code: phishing.catalogueCode, name: { en: 'Our own phishing course' }, delivery: 'online', ownerId: officer.id, ownerUnitId: null, durationMinutes: 20, renewalMonths: 12, locales: ['en'] })
      .expect(201);
    const done = (await as(officer).post('/starter/courses').send({ keys: ['privacy', 'phishing'] }).expect(200)).body as Result;
    expect(done.loaded.map((l) => l.key)).toEqual(['privacy']);
    expect(done.skipped).toEqual([{ key: 'phishing', reason: 'code_taken' }]);
    const [course] = await bench.owner.db.select().from(trainingCourses).where(eq(trainingCourses.id, done.loaded[0].id));
    expect(course).toMatchObject({ tenantId: h.id, code: privacy.catalogueCode, ownerId: officer.id, renewalMonths: privacy.renewalMonths });
    const listed = await list(officer);
    expect(listed.courses!.find((c) => c.key === 'privacy')!.loaded).toMatchObject({ id: course.id });
    // Not remembered as loaded: it can be loaded once the code is free.
    expect(listed.courses!.find((c) => c.key === 'phishing')!.loaded).toBeNull();
    // But listed as in the catalogue already, with the course that holds the code.
    expect(listed.courses!.find((c) => c.key === 'phishing')!.inCatalogue).toEqual({ id: own.body.id, reference: phishing.catalogueCode });
    expect(listed.courses!.find((c) => c.key === 'privacy')!.inCatalogue).toBeNull();
  });

  it('keeps each client to its own', async () => {
    const theirs = await list(otherOfficer);
    expect([...theirs.risks!, ...theirs.documents!, ...theirs.courses!].every((i) => i.loaded === null)).toBe(true);
    // The first client's own course under a starter code is not this one's.
    expect(theirs.courses!.every((c) => c.inCatalogue === null)).toBe(true);
    expect(await loads(other.id)).toHaveLength(0);
    const key = INFOSEC_STARTER_RISKS[0].key;
    const done = (await as(otherOfficer).post('/starter/risks').send({ keys: [key] }).expect(200)).body as Result;
    expect(done.loaded).toHaveLength(1);
    const [made] = await bench.owner.db.select({ tenantId: risks.tenantId }).from(risks).where(eq(risks.id, done.loaded[0].id));
    expect(made.tenantId).toBe(other.id);
  });

  it('offers nothing of a module the client does not have', async () => {
    await bench.withoutModules(h, ['training']);
    const listed = await list(officer);
    expect(listed.courses).toBeNull();
    expect(listed.risks).not.toBeNull();
    await as(officer).post('/starter/courses').send({ keys: ['privacy'] }).expect(403);
  });
});
