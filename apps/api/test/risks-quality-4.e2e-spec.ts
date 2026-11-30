import '../src/env.js';
import { randomBytes } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { contentHash } from '../src/approvals/signatures.js';
import { notifications, riskCommittees } from '../src/database/schema.js';
import { TenantDb } from '../src/database/tenant-db.service.js';
import { dayOf, shiftDay } from '../src/i18n/time-zones.js';
import { RiskCheck } from '../src/risks/risk-check.service.js';
import { riskPackSection } from '../src/risks/pack-section.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * Quality review 4 of risk management, the pilot conditions:
 * - R1: a closure states its basis; "treated" needs a current rating within
 *   tolerance; the signed content holds the current rating and the
 *   committee; a risk before a committee closes only with a member of it
 *   signing; a closed risk has no standing; the month's closures of High,
 *   Extreme or escalated risks are in the pack.
 * - R2: a row raised from an assessment carries its rating onto the
 *   proposal; proposals rated High or Extreme are counted; the unit's
 *   managers are reminded of one waiting 14 days, once.
 * - R3: "review due" uses the reminder lead, not a fixed 30 days.
 */
describe('risk management: quality review 4', () => {
  const run = randomBytes(4).toString('hex');
  const password = `hospital-pass-${run}`;
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let d1: string;
  let quality: Staff;
  let quality2: Staff;
  let d1Manager: Staff;
  let owner: Staff;
  let categories: Record<string, string>;
  let committees: Record<string, string>;

  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
    patch: (url: string) => http().patch(url).set('Cookie', who.cookie),
  });
  const today = () => dayOf(new Date(), 'UTC');
  type Risk = { id: string; reference: string; revision: number; [k: string]: unknown };
  const create = async (current: { likelihood: number; impact: number }, target?: { likelihood: number; impact: number }): Promise<Risk> =>
    (
      await as(quality)
        .post('/risks')
        .send({
          orgUnitId: d1,
          categoryId: categories.people_safety,
          title: { en: `A risk of quality review 4 ${run}` },
          cause: { en: 'A part wears out.' },
          event: { en: 'It fails in use.' },
          consequence: { en: 'A service stops.' },
          ownerId: owner.id,
          inherent: { likelihood: 4, impact: 4 },
          current,
          ...(target && { target }),
        })
        .expect(201)
    ).body;
  const fresh = async (id: string): Promise<Risk> => (await as(quality).get(`/risks/${id}`).expect(200)).body;
  const noticesOf = (userId: string, kind: string, riskId: string) =>
    bench.owner.db
      .select({ id: notifications.id, data: notifications.data })
      .from(notifications)
      .where(and(eq(notifications.userId, userId), sql`${notifications.kind}::text = ${kind}`, eq(notifications.riskId, riskId)));

  beforeAll(async () => {
    bench = await testBench('rq4', run);
    h = await bench.createHospital('main');
    const facility = await bench.createUnit(h, 'facility', 'F', null);
    d1 = await bench.createUnit(h, 'department', 'D1', facility);
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    quality2 = await bench.createStaff(h, 'quality2', { role: 'quality_officer', orgUnitId: null });
    d1Manager = await bench.createStaff(h, 'd1manager', { role: 'department_manager', orgUnitId: d1 });
    owner = await bench.createStaff(h, 'owner', { role: 'reporter', orgUnitId: null });
    const settings = (await as(quality).get('/risks/settings').expect(200)).body;
    categories = Object.fromEntries(settings.categories.map((c: { code: string; id: string }) => [c.code, c.id]));
    committees = Object.fromEntries(settings.committees.map((c: { code: string; id: string }) => [c.code, c.id]));
  }, 120_000);

  afterAll(() => bench.close());

  it('R1: a closure states its basis; treated needs the rating within tolerance first', async () => {
    // High 12, above the tolerance of Medium.
    const r = await create({ likelihood: 3, impact: 4 }, { likelihood: 1, impact: 3 });
    const close = (body: Record<string, unknown>) => as(quality).post(`/risks/${r.id}/close`).send({ revision: r.revision, reason: 'Done', ...body });
    await close({}).expect(400);
    await close({ basis: 'gone' }).expect(400);
    expect((await close({ basis: 'merged' }).expect(400)).body.code).toBe('basis_mismatch');
    expect((await close({ basis: 'no_longer_exists', mergedIntoId: r.id }).expect(400)).body.code).toBe('basis_mismatch');
    expect((await close({ basis: 'treated' }).expect(409)).body.code).toBe('not_within_tolerance');
    // Medium 6, within tolerance and never higher: closed at once, as treated.
    const within = await create({ likelihood: 2, impact: 3 });
    const closed = await as(quality).post(`/risks/${within.id}/close`).send({ revision: within.revision, reason: 'Done', basis: 'treated' }).expect(200);
    expect(closed.body).toMatchObject({ status: 'closed' });
    // A closed risk stands nowhere: no standing pill.
    expect(closed.body.standing).toBeNull();
  });

  it('R1: a risk before a committee closes only with a member of it signing, over its rating and the committee', async () => {
    // Extreme 16: put before the governing body on its own.
    const r = await create({ likelihood: 4, impact: 4 }, { likelihood: 1, impact: 3 });
    expect(r.escalatedToCommitteeId).toBe(committees.governing_body);
    // The governing body has nobody yet who may sign.
    const none = await as(quality).post(`/risks/${r.id}/close`).send({ revision: r.revision, reason: 'Gone', basis: 'no_longer_exists' }).expect(409);
    expect(none.body).toMatchObject({ code: 'no_committee_signer', committeeId: committees.governing_body });
    await bench.createRole(h, 'board', ['risks.view', 'risks.approve']);
    const member = await bench.createStaff(h, 'board', { role: 'board', orgUnitId: null });
    const [committee] = await bench.owner.db.select({ revision: riskCommittees.revision }).from(riskCommittees).where(eq(riskCommittees.id, committees.governing_body));
    await as(quality).patch(`/risks/settings/committees/${committees.governing_body}`).send({ revision: committee.revision, memberRoleId: h.roles.board }).expect(200);

    const asked = await as(quality)
      .post(`/risks/${r.id}/close`)
      .send({ revision: (await fresh(r.id)).revision, reason: 'Gone', basis: 'no_longer_exists' })
      .expect(200);
    // The closure route's step, then the committee's.
    const first = await as(quality2).post(`/risks/${r.id}/closure/approve`).send({ revision: asked.body.revision, password }).expect(200);
    expect(first.body.status).toBe('open');
    // The last step is the committee's: not the closure route's signer.
    await as(quality2).post(`/risks/${r.id}/closure/approve`).send({ revision: first.body.revision, password }).expect(403);
    expect((await noticesOf(member.id, 'risk_step_assigned', r.id)).length).toBe(1);
    const signed = await as(member).post(`/risks/${r.id}/closure/approve`).send({ revision: first.body.revision, password }).expect(200);
    expect(signed.body).toMatchObject({ status: 'closed', standing: null, closure: { basis: 'no_longer_exists' } });
    // Each step names its role, and the committee's step says so.
    const steps = signed.body.closure.runs.at(-1).steps as { roleName: unknown; committeeId: string | null; assigneeRoleId: string }[];
    expect(steps.at(-1)).toMatchObject({ assigneeRoleId: h.roles.board, committeeId: committees.governing_body, roleName: expect.any(Object) });
    expect(steps.slice(0, -1).every((s) => s.committeeId === null && s.roleName !== null)).toBe(true);
    expect(signed.body.closure.signatures.at(-1)).toMatchObject({ userId: member.id, meaning: 'risk_closure_approved' });
    expect(signed.body.closure.signatures.at(-1).contentHash).toBe(
      contentHash({
        riskId: r.id,
        reference: r.reference,
        title: r.title,
        closeReason: 'Gone',
        basis: 'no_longer_exists',
        mergedIntoId: null,
        highestBand: 'extreme',
        current: { likelihood: 4, impact: 4, score: 16, band: 'extreme', matrixId: signed.body.matrixId },
        committeeId: committees.governing_body,
        requestedBy: quality.id,
      }),
    );

    // R1, decision Q3: in the month's pack, with its basis.
    const month = `${today().slice(0, 7)}-01`;
    const section = await bench.app
      .get(TenantDb)
      .withTenant(h.id, (tx) => riskPackSection(tx, { month, zone: 'UTC', unitId: null, reach: 'all' }));
    expect(section.closed).toContainEqual(
      expect.objectContaining({ reference: r.reference, highestBand: 'extreme', basis: 'no_longer_exists', committeeId: committees.governing_body, signedOff: true }),
    );
  }, 30_000);

  it('R2: a raised row carries its rating, is counted, and its unit’s managers are reminded after 14 days, once', async () => {
    const before = (await as(quality).get('/risks/summary').expect(200)).body;
    const area = (await as(quality).get('/risks/assessments/forms').expect(200)).body.items.find((f: { code: string }) => f.code === 'area_assessment');
    let a = (await as(d1Manager).post('/risks/assessments').send({ formId: area.id, orgUnitId: d1, subject: { en: `Corridor ${run}` } }).expect(201)).body;
    const row = a.rows[0];
    a = (await as(d1Manager).patch(`/risks/assessments/${a.id}/rows/${row.id}`).send({ revision: a.revision, answer: 'risk', rating: { likelihood: 4, impact: 4 } }).expect(200)).body;
    a = (
      await as(d1Manager)
        .post(`/risks/assessments/${a.id}/rows/${row.id}/raise`)
        .send({ revision: a.revision, title: { en: `Slips in the corridor ${run}` }, categoryId: categories.people_safety, ownerId: d1Manager.id })
        .expect(200)
    ).body;
    const riskId = a.rows[0].riskId as string;
    const proposal = await fresh(riskId);
    expect(proposal).toMatchObject({ status: 'proposed', current: { likelihood: 4, impact: 4, score: 16, band: 'extreme' } });
    const after = (await as(quality).get('/risks/summary').expect(200)).body;
    expect(after.proposalsHighOrExtreme).toBe(before.proposalsHighOrExtreme + 1);
    expect(after.highAndExtreme).toBe(before.highAndExtreme + 1);
    expect(after.aboveToleranceNotAddressed).toBe(before.aboveToleranceNotAddressed + 1);
    expect(after.openRisks).toBe(before.openRisks);

    const check = bench.app.get(RiskCheck, { strict: false });
    await check.run(new Date(), [h.id]);
    expect(await noticesOf(d1Manager.id, 'risk_proposal_waiting', riskId)).toHaveLength(0);
    // 13 days on, not yet; 15 days on, once.
    await check.run(new Date(Date.now() + 13 * 86_400_000), [h.id]);
    expect(await noticesOf(d1Manager.id, 'risk_proposal_waiting', riskId)).toHaveLength(0);
    await check.run(new Date(Date.now() + 15 * 86_400_000), [h.id]);
    await check.run(new Date(Date.now() + 16 * 86_400_000), [h.id]);
    const told = await noticesOf(d1Manager.id, 'risk_proposal_waiting', riskId);
    expect(told).toHaveLength(1);
    expect(told[0].data).toMatchObject({ days: 14 });
  });

  it('S5: "My tasks" holds the caller’s reviews, actions and signatures, overdue first, and nobody else’s', async () => {
    await http().get('/risks/tasks').expect(401);
    const worker = await bench.createStaff(h, 'worker', { role: 'reporter', orgUnitId: null });
    const empty = (await as(worker).get('/risks/tasks').expect(200)).body;
    expect(empty).toEqual({
      counts: { reviewsOverdue: 0, reviewsDue: 0, actionsOpen: 0, actionsOverdue: 0, actionsDueSoon: 0, signatures: 0 },
      total: 0,
      items: [],
    });
    // A risk they own, its review passed; an action of theirs due in 3 days.
    const r = (
      await as(quality)
        .post('/risks')
        .send({
          orgUnitId: d1,
          categoryId: categories.people_safety,
          title: { en: `Worker's risk ${run}` },
          cause: { en: 'x' },
          event: { en: 'x' },
          consequence: { en: 'x' },
          ownerId: worker.id,
          inherent: { likelihood: 2, impact: 3 },
          current: { likelihood: 2, impact: 3 },
        })
        .expect(201)
    ).body as Risk;
    await bench.owner.db.execute(sql`update risks set next_review_on = ${shiftDay(today(), -2)}::date where id = ${r.id}`);
    const action = (
      await as(quality)
        .post(`/risks/${r.id}/actions`)
        .send({ revision: (await fresh(r.id)).revision, title: { en: 'Fit a rail' }, ownerId: worker.id, dueOn: shiftDay(today(), 3), strength: 'weaker' })
        .expect(201)
    ).body;
    const mine = (await as(worker).get('/risks/tasks').expect(200)).body;
    expect(mine.counts).toEqual({ reviewsOverdue: 1, reviewsDue: 0, actionsOpen: 1, actionsOverdue: 0, actionsDueSoon: 1, signatures: 0 });
    expect(mine.total).toBe(2);
    expect(mine.items).toEqual([
      { kind: 'review', riskId: r.id, actionId: null, reference: r.reference, title: r.title, dueOn: shiftDay(today(), -2), overdue: true },
      { kind: 'action', riskId: r.id, actionId: action.id, reference: action.reference, title: { en: 'Fit a rail' }, dueOn: shiftDay(today(), 3), overdue: false },
    ]);
    // Someone else's tasks are not theirs.
    const others = (await as(d1Manager).get('/risks/tasks').expect(200)).body;
    expect(others.items.map((i: { riskId: string }) => i.riskId)).not.toContain(r.id);
  });

  it('S2: the printed register and its CSV carry the cause, controls, treatment, target day and a short list of actions', async () => {
    const r = await create({ likelihood: 3, impact: 4 }, { likelihood: 1, impact: 3 });
    let page = await fresh(r.id);
    await as(quality)
      .post(`/risks/${r.id}/controls`)
      .send({ revision: page.revision, description: { en: `Daily check ${run}` }, kind: 'preventive', ownerId: owner.id, effectiveness: 'partly_effective', assessedOn: today() })
      .expect(201);
    page = await fresh(r.id);
    await as(quality).patch(`/risks/${r.id}`).send({ revision: page.revision, treatment: 'reduce', targetOn: shiftDay(today(), 60) }).expect(200);
    page = await fresh(r.id);
    const action = (
      await as(quality)
        .post(`/risks/${r.id}/actions`)
        .send({ revision: page.revision, title: { en: `Replace the part ${run}` }, ownerId: owner.id, dueOn: shiftDay(today(), 20), strength: 'stronger' })
        .expect(201)
    ).body;
    const printed = (await as(quality).get(`/risks/print?q=${encodeURIComponent(r.reference)}`).expect(200)).body;
    expect(printed.items).toHaveLength(1);
    expect(printed.items[0]).toMatchObject({
      reference: r.reference,
      cause: { en: 'A part wears out.' },
      treatment: 'reduce',
      targetOn: shiftDay(today(), 60),
      controls: [{ description: { en: `Daily check ${run}` }, effectiveness: 'partly_effective' }],
      actions: [{ reference: action.reference, title: { en: `Replace the part ${run}` }, status: 'open', dueOn: shiftDay(today(), 20) }],
      actionsTotal: 1,
    });
    const text = (await as(quality).get(`/risks/exports/register?q=${encodeURIComponent(r.reference)}`).expect(200)).text;
    expect(text).toContain('"Cause"');
    expect(text).toContain('"A part wears out."');
    expect(text).toContain(`"Daily check ${run} (Partly effective)"`);
    expect(text).toContain(`"${action.reference}: Replace the part ${run} (Open, ${shiftDay(today(), 20)})"`);
    // Within the same reach: a reader of nothing in that unit gets no row.
    const outside = await bench.createStaff(h, 'outside', { role: 'reporter', orgUnitId: null });
    expect((await as(outside).get(`/risks/print?q=${encodeURIComponent(r.reference)}`).expect(200)).body.items).toEqual([]);
  });

  it('R3: a risk is "review due" within its reminder lead, not within 30 days', async () => {
    // Extreme: reviewed every 30 days; due a quarter of that, 7 days, ahead.
    const r = await create({ likelihood: 4, impact: 4 }, { likelihood: 1, impact: 3 });
    const page = await fresh(r.id);
    expect(page.nextReviewOn).toBe(shiftDay(today(), 30));
    expect(page.review).toBeNull();
    const due = async () => (await as(quality).get('/risks/reviews?state=due').expect(200)).body.items.map((x: { id: string }) => x.id);
    expect(await due()).not.toContain(r.id);
    await bench.owner.db.execute(sql`update risks set next_review_on = ${shiftDay(today(), 8)}::date where id = ${r.id}`);
    expect((await fresh(r.id)).review).toBeNull();
    await bench.owner.db.execute(sql`update risks set next_review_on = ${shiftDay(today(), 7)}::date where id = ${r.id}`);
    expect((await fresh(r.id)).review).toBe('due');
    expect(await due()).toContain(r.id);
    const listed = (await as(quality).get('/risks?review=due&pageSize=100').expect(200)).body.items.map((x: { id: string }) => x.id);
    expect(listed).toContain(r.id);
  });
});
