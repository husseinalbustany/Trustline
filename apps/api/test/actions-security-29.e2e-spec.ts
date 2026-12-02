import '../src/env.js';
import { randomBytes } from 'node:crypto';
import { asc, eq } from 'drizzle-orm';
import { actionTextVersions, tenants } from '../src/database/schema.js';
import { dayOf, shiftDay } from '../src/i18n/time-zones.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * Security review 29, M1: the text of a reopened action's earlier cycles is
 * corrected as any text on an action is (`POST /actions/:id/corrections`,
 * `field: 'earlier'`), so that a detail of a person typed by mistake can be
 * taken out of what readers see; the text replaced is kept, restricted, and
 * nothing is updated or deleted.
 */
describe('actions: security review 29, correcting earlier cycles', () => {
  const run = randomBytes(4).toString('hex');
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let other: Hospital;
  let today: string;
  let d1: string;
  let quality: Staff;
  let d1Manager: Staff;
  let nurse: Staff;
  let otherQuality: Staff;

  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
  });

  beforeAll(async () => {
    bench = await testBench('sr29', run);
    h = await bench.createHospital('main');
    other = await bench.createHospital('other');
    const [tenant] = await bench.owner.db.select({ timeZone: tenants.timeZone }).from(tenants).where(eq(tenants.id, h.id));
    today = dayOf(new Date(), tenant.timeZone);
    d1 = await bench.createUnit(h, 'department', 'D1', null);
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    d1Manager = await bench.createStaff(h, 'd1manager', { role: 'department_manager', orgUnitId: d1 });
    nurse = await bench.createStaff(h, 'nurse', { role: 'reporter', orgUnitId: d1 });
    otherQuality = await bench.createStaff(other, 'quality', { role: 'quality_officer', orgUnitId: null });
  }, 120_000);

  afterAll(() => bench.close());

  it('corrects the text of an earlier cycle, so that readers no longer see what it replaced', async () => {
    const made = (
      await as(quality)
        .post('/actions')
        .send({ title: { en: `Rails ${run}` }, ownerId: nurse.id, orgUnitId: d1, dueOn: shiftDay(today, 10), strength: 'stronger' })
        .expect(201)
    ).body;
    const done = (
      await as(nurse).post(`/actions/${made.id}/complete`).send({ revision: made.revision, note: `Fitted, told Mr Example ${run}`, evidenceReference: 'WO-7' }).expect(200)
    ).body;
    // Not effective, the note naming a patient by mistake, reopened in the same call.
    const reopened = (
      await as(d1Manager)
        .post(`/actions/${made.id}/verify`)
        .send({ revision: done.revision, outcome: 'not_effective', note: `Patient Jane Example ${run} fell again`, next: 'reopen' })
        .expect(200)
    ).body;
    expect(reopened.earlier).toHaveLength(1);
    const cycle = reopened.earlier[0];
    expect(cycle).toMatchObject({ verificationNote: `Patient Jane Example ${run} fell again`, completionNote: `Fitted, told Mr Example ${run}`, corrected: false });
    const url = `/actions/${made.id}/corrections`;
    const body = { revision: reopened.revision, field: 'earlier', versionId: cycle.versionId, part: 'verificationNote', text: 'A patient fell again.' };
    await http().post(url).send(body).expect(401);
    // Its owner corrects nothing; another client's manager does not find it.
    await as(nurse).post(url).send(body).expect(403);
    await as(otherQuality).post(url).send(body).expect(404);
    await as(quality).post(url).send({ ...body, part: 'title' }).expect(400);
    await as(quality).post(url).send({ ...body, extra: 1 }).expect(400);
    await as(quality).post(url).send({ ...body, versionId: '00000000-0000-4000-8000-000000000000' }).expect(404);
    expect((await as(quality).post(url).send({ ...body, part: 'cancelReason' }).expect(409)).body.code).toBe('nothing_to_correct');
    const corrected = (await as(quality).post(url).send(body).expect(200)).body;
    expect(corrected.earlier).toHaveLength(1);
    expect(corrected.earlier[0]).toMatchObject({
      verificationNote: 'A patient fell again.',
      completionNote: `Fitted, told Mr Example ${run}`,
      evidenceReference: 'WO-7',
      effectiveness: 'not_effective',
      completedBy: nurse.id,
      verifiedBy: d1Manager.id,
      // Who reopened it, as it was: not who corrected it.
      reopenedBy: d1Manager.id,
      corrected: true,
    });
    expect(corrected.earlier[0].versionId).not.toBe(cycle.versionId);
    // The cycle replaced is no longer to be corrected; the new one is.
    await as(quality).post(url).send({ ...body, revision: corrected.revision }).expect(404);
    const again = (
      await as(quality)
        .post(url)
        .send({ revision: corrected.revision, field: 'earlier', versionId: corrected.earlier[0].versionId, part: 'completionNote', text: 'Fitted.' })
        .expect(200)
    ).body;
    // The reopening's reason was the same text: corrected as the note it is.
    const before = (await as(quality).get(`/actions/${made.id}`).expect(200)).body;
    const reason = before.events.find((e: { kind: string }) => e.kind === 'reopened');
    expect(reason.note.text).toBe(`Patient Jane Example ${run} fell again`);
    await as(quality)
      .post(url)
      .send({ revision: again.revision, field: 'note', noteId: reason.details.noteId, text: 'A patient fell again.' })
      .expect(200);
    const page = (await as(nurse).get(`/actions/${made.id}`).expect(200)).body;
    expect(page.earlier).toEqual([expect.objectContaining({ completionNote: 'Fitted.', verificationNote: 'A patient fell again.' })]);
    expect(JSON.stringify(page)).not.toContain('Jane Example');
    expect(JSON.stringify(page)).not.toContain('Mr Example');
    const corrections = page.events.filter((e: { kind: string }) => e.kind === 'text_corrected').map((e: { details: Record<string, unknown> }) => e.details);
    expect(corrections).toEqual([
      expect.objectContaining({ field: 'earlier', part: 'verificationNote' }),
      expect.objectContaining({ field: 'earlier', part: 'completionNote' }),
      expect.objectContaining({ field: 'note' }),
    ]);
    // Kept, restricted, insert-only: the first cycle, its two replacements,
    // and the two texts they replaced.
    const kept = await bench.owner.db
      .select({ reason: actionTextVersions.reason, field: actionTextVersions.field, text: actionTextVersions.text, replaces: actionTextVersions.replaces })
      .from(actionTextVersions)
      .where(eq(actionTextVersions.actionId, made.id))
      .orderBy(asc(actionTextVersions.supersededAt));
    expect(kept.filter((k) => k.reason === 'reopened')).toHaveLength(3);
    expect(kept.filter((k) => k.reason === 'corrected').map((k) => k.text)).toEqual(
      expect.arrayContaining([`Patient Jane Example ${run} fell again`, `Fitted, told Mr Example ${run}`]),
    );
  });
});
