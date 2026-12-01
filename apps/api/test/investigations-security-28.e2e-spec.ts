import '../src/env.js';
import { randomBytes } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { auditLog, incidents, investigationNoteVersions, investigationReports } from '../src/database/schema.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * Security review 28 (investigations): M1 the sentinel rule kept when the
 * flag is taken off, released only by a second person; M2 nobody who
 * prepared a report approves it; L3 a note's earlier text kept; L4 a
 * decided report frozen; L5 the working draft only to the team and
 * managers; L6 an action's owner reads it only while it is live.
 */
describe('investigations: security review 28', () => {
  const run = randomBytes(4).toString('hex');
  const password = `hospital-pass-${run}`;
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let d1: string;
  let quality: Staff;
  let quality2: Staff;
  let quality3: Staff;
  let lead: Staff;
  let member: Staff;
  let reader: Staff;
  let nurse: Staff;

  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
    put: (url: string) => http().put(url).set('Cookie', who.cookie),
    patch: (url: string) => http().patch(url).set('Cookie', who.cookie),
  });
  const report = async (harmLevel = 'severe') =>
    (
      await as(member)
        .post('/incidents')
        .send({
          type: 'incident',
          categoryId: Object.values(h.categories)[0],
          orgUnitId: d1,
          occurredAt: new Date(Date.now() - 3_600_000).toISOString(),
          description: 'A fall near the bed.',
          harmLevel,
          anonymous: false,
        })
        .expect(201)
    ).body.id as string;
  const revisionOf = async (id: string) => (await as(quality).get(`/incidents/${id}`).expect(200)).body.revision as number;
  const triage = async (id: string, isSentinel: boolean) =>
    as(quality)
      .post(`/incidents/${id}/triage`)
      .send({ harmLevel: 'severe', isSentinel, ownerUnitId: d1, revision: await revisionOf(id) })
      .expect(200);
  const day = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

  beforeAll(async () => {
    bench = await testBench('inv28', run);
    h = await bench.createHospital('main');
    d1 = await bench.createUnit(h, 'department', 'D1', null);
    await bench.createRole(h, 'inv_reader', ['investigations.view']);
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    quality2 = await bench.createStaff(h, 'quality2', { role: 'quality_officer', orgUnitId: null });
    quality3 = await bench.createStaff(h, 'quality3', { role: 'quality_officer', orgUnitId: null });
    lead = await bench.createStaff(h, 'lead', { role: 'department_manager', orgUnitId: d1 });
    member = await bench.createStaff(h, 'member', { role: 'reporter', orgUnitId: null });
    reader = await bench.createStaff(h, 'reader', { role: 'inv_reader', orgUnitId: d1 });
    nurse = await bench.createStaff(h, 'nurse', { role: 'reporter', orgUnitId: null });
  }, 120_000);

  afterAll(() => bench.close());

  it('M1: keeps the rule when the flag is taken off, until a second person releases it', async () => {
    const id = await report();
    await triage(id, true);
    // Taken off at triage: the rule holds, as the second sign-off does.
    await triage(id, false);
    await as(quality).post(`/incidents/${id}/status`).send({ to: 'awaiting_sign_off', note: 'Done.' }).expect(200);
    expect((await as(quality2).post(`/incidents/${id}/status`).send({ to: 'closed', revision: await revisionOf(id) }).expect(409)).body.code).toBe(
      'investigation_required',
    );
    // The database keeps the memory, whatever is written.
    await bench.owner.db.update(incidents).set({ sentinelFlagged: false }).where(eq(incidents.id, id));
    expect((await bench.owner.db.select({ f: incidents.sentinelFlagged }).from(incidents).where(eq(incidents.id, id)))[0].f).toBe(true);
    // Released by a second person, with a reason: not by whoever took the flag off.
    const url = `/incidents/${id}/sentinel-release`;
    await http().post(url).send({ reason: 'Not a sentinel event', revision: await revisionOf(id) }).expect(401);
    await as(member).post(url).send({ reason: 'x', revision: await revisionOf(id) }).expect(403);
    await as(quality2).post(url).send({ revision: await revisionOf(id) }).expect(400);
    expect((await as(quality).post(url).send({ reason: 'Not a sentinel event', revision: await revisionOf(id) }).expect(403)).body.code).toBe('same_person');
    await as(quality2).post(url).send({ reason: 'Harm was from the illness, not care', revision: await revisionOf(id) }).expect(200);
    expect((await as(quality2).post(url).send({ reason: 'Again', revision: await revisionOf(id) }).expect(409)).body.code).toBe('not_flagged');
    const [entry] = await bench.owner.db.select().from(auditLog).where(and(eq(auditLog.action, 'incident_sentinel_released'), eq(auditLog.entityId, id)));
    expect(entry.changes).toMatchObject({ clearedBy: quality.id, reasonGiven: true });
    expect((await as(quality2).post(`/incidents/${id}/status`).send({ to: 'closed', revision: await revisionOf(id) }).expect(200)).body.status).toBe('closed');
    // A flagged one is never released while flagged.
    const flagged = await report();
    await triage(flagged, true);
    expect((await as(quality2).post(`/incidents/${flagged}/sentinel-release`).send({ reason: 'x', revision: await revisionOf(flagged) }).expect(409)).body.code).toBe(
      'still_flagged',
    );
    // Its investigation is not cancelled, nor the event taken off it, once the flag is taken off.
    const inv = (await as(quality).post('/investigations').send({ incidentIds: [flagged], title: { en: 'Fall' }, leadId: lead.id }).expect(201)).body;
    await triage(flagged, false);
    const now = (await as(quality).get(`/investigations/${inv.id}`).expect(200)).body;
    expect(now.moves).not.toContain('cancel');
    expect((await as(quality).post(`/investigations/${inv.id}/cancel`).send({ reason: 'x', revision: now.revision }).expect(409)).body.code).toBe('sentinel_needs_investigation');
  });

  it('M2: nobody who prepared the report decides it; the list is kept on the report; L5: readers get no draft', async () => {
    const id = await report('moderate');
    let inv = (await as(quality).post('/investigations').send({ incidentIds: [id], title: { en: 'Falls' }, leadId: lead.id, memberIds: [quality3.id] }).expect(201)).body;
    // A member taken off before submission still prepared it.
    inv = (await as(quality).put(`/investigations/${inv.id}/members`).send({ memberIds: [], revision: inv.revision }).expect(200)).body;
    // A Quality officer off the team writes the draft and a root cause.
    await as(quality2).post(`/investigations/${inv.id}/causes`).send({ text: { en: 'No check of rails' }, classification: 'root' }).expect(201);
    const saved = (
      await as(quality2)
        .patch(`/investigations/${inv.id}/report`)
        .send({ summary: { en: 'S' }, findings: { en: 'F' }, conclusions: { en: 'C' }, noRecommendationReason: { en: 'Answered by the ward redesign under way' }, revision: inv.revision })
        .expect(200)
    ).body;
    // L5: the working draft to the team and managers only.
    expect((await as(reader).get(`/investigations/${inv.id}/report`).expect(200)).body.draft).toBeNull();
    expect((await as(lead).get(`/investigations/${inv.id}/report`).expect(200)).body.draft.summary).toEqual({ en: 'S' });
    const submitting = await as(lead).post(`/investigations/${inv.id}/report/submit`).send({ revision: saved.revision });
    expect(submitting.body).toMatchObject({ status: "in_review" });
    const submitted = submitting.body;
    const [row] = await bench.owner.db.select().from(investigationReports).where(eq(investigationReports.investigationId, inv.id));
    expect(row.preparedBy).toEqual(expect.arrayContaining([lead.id, quality2.id, quality3.id]));
    expect(row.preparedBy).not.toContain(quality.id);
    for (const who of [quality2, quality3]) {
      expect((await as(who).post(`/investigations/${inv.id}/report/approve`).send({ revision: submitted.revision, password }).expect(403)).body.code).toBe('same_person');
    }
    const approved = (await as(quality).post(`/investigations/${inv.id}/report/approve`).send({ revision: submitted.revision, password }).expect(200)).body;
    expect(approved.status).toBe('approved');
    // L5: the submitted content to readers.
    expect((await as(reader).get(`/investigations/${inv.id}/report`).expect(200)).body.current.content.summary).toEqual({ en: 'S' });
    // L4: a decided report changes no more, whoever writes.
    await expect(bench.owner.db.update(investigationReports).set({ status: 'returned' }).where(eq(investigationReports.id, row.id))).rejects.toThrow();
  });

  it('L3: keeps a note’s earlier text when it is corrected', async () => {
    const id = await report('moderate');
    const inv = (await as(quality).post('/investigations').send({ incidentIds: [id], title: { en: 'Notes' }, leadId: lead.id, memberIds: [member.id] }).expect(201)).body;
    const note = (await as(member).post(`/investigations/${inv.id}/notes`).send({ kind: 'interview', text: { en: 'Said the rail was loose.' } }).expect(201)).body;
    await as(lead).patch(`/investigations/${inv.id}/notes/${note.id}`).send({ text: { en: 'Said nothing.' }, reason: 'Wrong person', revision: 1 }).expect(200);
    const kept = await bench.owner.db.select().from(investigationNoteVersions).where(eq(investigationNoteVersions.noteId, note.id));
    expect(kept).toEqual([expect.objectContaining({ text: { en: 'Said the rail was loose.' }, revision: 1, replacedBy: lead.id })]);
  });

  it('L6: an action’s owner reads it only while it is live', async () => {
    const id = await report('moderate');
    const inv = (await as(quality).post('/investigations').send({ incidentIds: [id], title: { en: 'Actions' }, leadId: lead.id }).expect(201)).body;
    const cause = (await as(lead).post(`/investigations/${inv.id}/causes`).send({ text: { en: 'Low light' }, classification: 'root' }).expect(201)).body;
    const rec = (
      await as(lead)
        .post(`/investigations/${inv.id}/recommendations`)
        .send({ text: { en: 'Fix the lights' }, strength: 'intermediate', causeIds: [cause.id], proposedOwnerId: nurse.id, proposedDueOn: day(20) })
        .expect(201)
    ).body;
    const made = (await as(quality).post(`/investigations/${inv.id}/recommendations/${rec.id}/action`).send({ title: { en: 'Replace lights' }, revision: 1 }).expect(201)).body;
    const url = `/investigations/actions/${made.action.id}`;
    await as(nurse).get(url).expect(200);
    await as(quality).post(`${url}/cancel`).send({ revision: made.action.revision, reason: 'Done another way' }).expect(200);
    await as(nurse).get(url).expect(404);
    await as(quality).get(url).expect(200);
  });
});
