import '../src/env.js';
import { randomBytes, randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { auditLog } from '../src/database/schema.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * Investigations, step 2 (docs/specs/investigations.md, decisions 8 to 12):
 * the timeline, notes, chains of 5 Whys, the fishbone's categories and the
 * causes, classified. Written by the team and the managers while open; read
 * by the investigation's readers, the notes only by the team and managers;
 * audited without their text.
 */
describe('investigations: the analysis', () => {
  const run = randomBytes(4).toString('hex');
  const secret = `secret-${run}`;
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let other: Hospital;
  let d1: string;
  let quality: Staff;
  let lead: Staff;
  let member: Staff;
  let reader: Staff;
  let outsider: Staff;
  let otherQuality: Staff;
  let inv: { id: string; revision: number };

  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
    patch: (url: string) => http().patch(url).set('Cookie', who.cookie),
    delete: (url: string) => http().delete(url).set('Cookie', who.cookie),
  });
  const report = async (who: Staff, unit: string, category: string) =>
    (
      await as(who)
        .post('/incidents')
        .send({
          type: 'incident',
          categoryId: category,
          orgUnitId: unit,
          occurredAt: new Date(Date.now() - 3_600_000).toISOString(),
          description: 'A fall near the bed.',
          harmLevel: 'moderate',
          anonymous: false,
        })
        .expect(201)
    ).body as { id: string };
  const day = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
  const audits = async (action: string, id: string) =>
    bench.owner.db.select().from(auditLog).where(and(eq(auditLog.action, action), eq(auditLog.entityId, id)));

  beforeAll(async () => {
    bench = await testBench('inva', run);
    h = await bench.createHospital('main', { locales: ['en', 'ar'] });
    other = await bench.createHospital('other');
    d1 = await bench.createUnit(h, 'department', 'D1', null);
    const d2 = await bench.createUnit(h, 'department', 'D2', null);
    await bench.createRole(h, 'inv_reader', ['investigations.view']);
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    lead = await bench.createStaff(h, 'lead', { role: 'department_manager', orgUnitId: d1 });
    member = await bench.createStaff(h, 'member', { role: 'reporter', orgUnitId: null });
    reader = await bench.createStaff(h, 'reader', { role: 'inv_reader', orgUnitId: d1 });
    outsider = await bench.createStaff(h, 'outsider', { role: 'department_manager', orgUnitId: d2 });
    otherQuality = await bench.createStaff(other, 'otherquality', { role: 'quality_officer', orgUnitId: null });
    const incident = await report(member, d1, Object.values(h.categories)[0]);
    inv = (
      await as(quality)
        .post('/investigations')
        .send({ incidentIds: [incident.id], title: { en: 'Falls' }, leadId: lead.id, memberIds: [member.id] })
        .expect(201)
    ).body;
  }, 120_000);

  afterAll(() => bench.close());

  it('keeps a timeline sorted by moment, written by the team, and answers 401, 403, 404 and 400', async () => {
    const url = `/investigations/${inv.id}/timeline`;
    const body = { moment: { precision: 'minute', at: new Date(Date.now() - 7_200_000).toISOString() }, text: { en: 'Found on the floor' }, source: 'statement' };
    await http().post(url).send(body).expect(401);
    expect((await as(reader).post(url).send(body).expect(403)).body.code).toBe('not_on_team');
    await as(outsider).post(url).send(body).expect(404);
    await as(otherQuality).post(url).send(body).expect(404);
    await as(member).post(`/investigations/${randomUUID()}/timeline`).send(body).expect(404);
    await as(member).post(url).send({ ...body, extra: 1 }).expect(400);
    await as(member).post(url).send({ ...body, source: 'rumour' }).expect(400);
    expect((await as(member).post(url).send({ ...body, moment: { precision: 'day', on: day(2) } }).expect(400)).body.code).toBe('in_future');
    expect((await as(member).post(url).send({ ...body, text: { ar: 'نص' } }).expect(400)).body.code).toBe('unsupported_language');
    const later = (await as(member).post(url).send(body).expect(201)).body;
    const earlier = (await as(lead).post(url).send({ ...body, moment: { precision: 'day', on: day(-1) }, text: { en: 'Bed rails reported loose' }, source: 'record' }).expect(201)).body;
    let analysis = (await as(reader).get(`/investigations/${inv.id}/analysis`).expect(200)).body;
    expect(analysis.timeline.map((t: { id: string }) => t.id)).toEqual([earlier.id, later.id]);
    expect(analysis.timeline[0]).toMatchObject({ precision: 'day', on: day(-1), source: 'record', writtenBy: { id: lead.id } });
    expect(analysis).toMatchObject({ notes: null, canWrite: false });
    // Changed at its revision; a stale one is refused.
    await as(member).patch(`${url}/${later.id}`).send({ text: { en: 'Found on the floor by the door' }, revision: 1 }).expect(200);
    expect((await as(lead).patch(`${url}/${later.id}`).send({ source: 'record', revision: 1 }).expect(409)).body.code).toBe('stale_entry');
    await as(lead).patch(`${url}/${randomUUID()}`).send({ source: 'record', revision: 1 }).expect(404);
    await as(member).delete(`${url}/${earlier.id}?revision=1`).expect(200);
    analysis = (await as(member).get(`/investigations/${inv.id}/analysis`).expect(200)).body;
    expect(analysis.timeline).toHaveLength(1);
    expect(analysis.canWrite).toBe(true);
    await as(outsider).get(`/investigations/${inv.id}/analysis`).expect(404);
    const [changed] = await audits('investigation_entry_changed', inv.id);
    expect(changed.changes).toMatchObject({ entry: 'timeline_entry', entryId: later.id, changed: ['text'] });
  });

  it('keeps notes in one language for the team and managers, corrected with a reason, never audited with their text', async () => {
    const url = `/investigations/${inv.id}/notes`;
    await as(member).post(url).send({ kind: 'interview', text: { en: 'a', ar: 'ب' } }).expect(400);
    await as(member).post(url).send({ kind: 'rumour', text: { en: 'a' } }).expect(400);
    expect((await as(member).post(url).send({ kind: 'interview', text: { fr: 'Entretien' } }).expect(400)).body.code).toBe('unsupported_language');
    // A note may be in a language other than the client's default.
    const note = (await as(member).post(url).send({ kind: 'interview', text: { ar: `مقابلة ${secret}` } }).expect(201)).body;
    const evidence = (
      await as(lead).post(url).send({ kind: 'evidence', text: { en: `Camera log ${secret}` }, evidenceReference: 'Camera log 12, held by Security' }).expect(201)
    ).body;
    await as(reader).post(url).send({ kind: 'meeting', text: { en: 'x' } }).expect(403);
    // A correction needs a reason.
    await as(member).patch(`${url}/${note.id}`).send({ text: { ar: 'مقابلة مصححة' }, revision: 1 }).expect(400);
    await as(member).patch(`${url}/${note.id}`).send({ text: { ar: 'مقابلة مصححة' }, reason: 'Wrong shift written', revision: 1 }).expect(200);
    const seen = (await as(quality).get(`/investigations/${inv.id}/analysis`).expect(200)).body;
    expect(seen.notes).toHaveLength(2);
    expect(seen.notes.find((n: { id: string }) => n.id === note.id)).toMatchObject({
      kind: 'interview',
      text: { ar: 'مقابلة مصححة' },
      correctionReason: 'Wrong shift written',
      correctedBy: { id: member.id },
    });
    expect(seen.notes.find((n: { id: string }) => n.id === evidence.id).evidenceReference).toBe('Camera log 12, held by Security');
    // Readers outside the team never see the notes.
    const read = (await as(reader).get(`/investigations/${inv.id}/analysis`).expect(200)).body;
    expect(read.notes).toBeNull();
    expect(JSON.stringify(read)).not.toContain(secret);
    const entries = [...(await audits('investigation_entry_added', inv.id)), ...(await audits('investigation_entry_changed', inv.id))];
    expect(JSON.stringify(entries.map((e) => e.changes))).not.toContain(secret);
    expect(entries.find((e) => (e.changes as { entryId?: string }).entryId === note.id && e.action === 'investigation_entry_changed')?.changes).toMatchObject({
      entry: 'investigation_note',
      reasonGiven: true,
    });
  });

  it('holds chains of whys, the fishbone with its starting categories, and causes marked contributing or root', async () => {
    let analysis = (await as(member).get(`/investigations/${inv.id}/analysis`).expect(200)).body;
    expect(analysis.categories.map((c: { code: string }) => c.code)).toEqual([
      'people',
      'tasks',
      'equipment',
      'environment',
      'organization',
      'communication',
      'person_served',
    ]);
    const people = analysis.categories[0];
    const whys = Array.from({ length: 8 }, (_, i) => ({ en: `Why ${i + 1}` }));
    await as(member).post(`/investigations/${inv.id}/whys`).send({ problem: { en: 'The fall' }, whys }).expect(400);
    await as(member).post(`/investigations/${inv.id}/whys`).send({ problem: { en: 'The fall' }, whys: [] }).expect(400);
    const chain = (await as(member).post(`/investigations/${inv.id}/whys`).send({ problem: { en: 'The fall' }, whys: whys.slice(0, 3) }).expect(201)).body;
    await as(member).patch(`/investigations/${inv.id}/whys/${chain.id}`).send({ whys: whys.slice(0, 5), revision: 1 }).expect(200);
    // A team's own category; a starting one keeps its wording.
    const own = (await as(lead).post(`/investigations/${inv.id}/categories`).send({ name: { en: 'Night shift' } }).expect(201)).body;
    expect((await as(lead).patch(`/investigations/${inv.id}/categories/${people.id}`).send({ name: { en: 'Staff' }, revision: 1 }).expect(409)).body.code).toBe(
      'starting_category',
    );
    await as(lead).patch(`/investigations/${inv.id}/categories/${own.id}`).send({ name: { en: 'Night shifts' }, revision: 1 }).expect(200);
    // Causes, under a category of this investigation and from its chain.
    expect(
      (await as(member).post(`/investigations/${inv.id}/causes`).send({ text: { en: 'x' }, categoryId: randomUUID() }).expect(400)).body.code,
    ).toBe('unknown_category');
    const root = (
      await as(member).post(`/investigations/${inv.id}/causes`).send({ text: { en: 'No check of bed rails' }, chainId: chain.id, categoryId: people.id, classification: 'root' }).expect(201)
    ).body;
    const factor = (await as(member).post(`/investigations/${inv.id}/causes`).send({ text: { en: 'Low light' }, categoryId: own.id }).expect(201)).body;
    await as(member).patch(`/investigations/${inv.id}/causes/${factor.id}`).send({ classification: 'contributing', revision: 1 }).expect(200);
    analysis = (await as(reader).get(`/investigations/${inv.id}/analysis`).expect(200)).body;
    expect(analysis).toMatchObject({ rootCauses: 1, contributingFactors: 1 });
    expect(analysis.chains[0].whys).toHaveLength(5);
    expect(analysis.causes.find((c: { id: string }) => c.id === root.id)).toMatchObject({ chainId: chain.id, categoryId: people.id, classification: 'root' });
    // A category or chain a cause stands under stays.
    expect((await as(member).delete(`/investigations/${inv.id}/categories/${own.id}?revision=2`).expect(409)).body.code).toBe('in_use');
    expect((await as(member).delete(`/investigations/${inv.id}/whys/${chain.id}?revision=2`).expect(409)).body.code).toBe('in_use');
    await as(member).delete(`/investigations/${inv.id}/causes/${factor.id}?revision=2`).expect(200);
    await as(member).delete(`/investigations/${inv.id}/categories/${own.id}?revision=2`).expect(200);
    const [marked] = (await audits('investigation_entry_changed', inv.id)).filter((e) => (e.changes as { entryId?: string }).entryId === factor.id);
    expect(marked.changes).toMatchObject({ entry: 'cause', classification: { from: 'unclassified', to: 'contributing' } });
  });

  it('is written no more once the investigation is not open', async () => {
    const incident = await report(member, d1, Object.values(h.categories)[0]);
    let second = (await as(quality).post('/investigations').send({ incidentIds: [incident.id], title: { en: 'Short' }, leadId: lead.id }).expect(201)).body;
    second = (await as(quality).post(`/investigations/${second.id}/cancel`).send({ reason: 'Not needed', revision: second.revision }).expect(200)).body;
    expect(
      (await as(lead).post(`/investigations/${second.id}/notes`).send({ kind: 'meeting', text: { en: 'Late' } }).expect(409)).body.code,
    ).toBe('not_open');
    expect((await as(lead).get(`/investigations/${second.id}/analysis`).expect(200)).body.canWrite).toBe(false);
  });
});
