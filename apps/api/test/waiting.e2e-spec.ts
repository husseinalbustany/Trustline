import '../src/env.js';
import { randomBytes } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { ActionCheck } from '../src/actions/action-check.service.js';
import { tenants } from '../src/database/schema.js';
import { EmailWorker } from '../src/email/email-worker.service.js';
import { dayOf, shiftDay } from '../src/i18n/time-zones.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

const NO_LIMITS = { users: null, sites: null, storageMb: null, aiCreditsPerMonth: null };
const NO_EXTRAS = { sso: false, publicReporting: false, clinicalAiSuggestions: false };

/**
 * What waits on the signed-in person (.branch-backups/contracts/waiting-api-contract.md):
 * `GET /me/waiting` for the sidebar, `GET /actions/mine/counts` for the
 * dashboard's "My tasks", and the morning digest's effectiveness checks.
 */
describe('what waits on me: the sidebar counts', () => {
  const run = randomBytes(4).toString('hex');
  const password = `hospital-pass-${run}`;
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let bare: Hospital;
  let today: string;
  let d1: string;
  let quality: Staff;
  let d1Manager: Staff;
  let nurse: Staff;
  let reporter: Staff;

  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
    put: (url: string) => http().put(url).set('Cookie', who.cookie),
  });
  const day = (n: number) => shiftDay(today, n);
  const waiting = async (who: Staff) => (await as(who).get('/me/waiting').expect(200)).body;
  const standalone = async (dueOn: string) =>
    (await as(quality).post('/actions').send({ title: { en: `Task ${run}` }, ownerId: nurse.id, orgUnitId: d1, dueOn, strength: 'intermediate' }).expect(201)).body as {
      id: string;
      reference: string;
      revision: number;
    };
  const backdate = (id: string, column: 'due_on' | 'check_due_on', to: string) =>
    bench.owner.db.transaction(async (tx) => {
      await tx.execute(sql`set local session_replication_role = replica`);
      if (column === 'due_on') await tx.execute(sql`update actions set due_on = ${to}::date, original_due_on = ${to}::date where id = ${id}`);
      else await tx.execute(sql`update actions set check_due_on = ${to}::date where id = ${id}`);
    });

  beforeAll(async () => {
    bench = await testBench('wait', run);
    h = await bench.createHospital('main');
    bare = await bench.createHospital('bare');
    const [tenant] = await bench.owner.db.select({ timeZone: tenants.timeZone }).from(tenants).where(eq(tenants.id, h.id));
    today = dayOf(new Date(), tenant.timeZone);
    d1 = await bench.createUnit(h, 'department', 'D1', null);
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    d1Manager = await bench.createStaff(h, 'd1manager', { role: 'department_manager', orgUnitId: d1 });
    nurse = await bench.createStaff(h, 'nurse', { role: 'reporter', orgUnitId: d1 });
    reporter = await bench.createStaff(h, 'reporter', { role: 'reporter', orgUnitId: null });
    // A client with incidents and policies only: no actions, risks, training or investigations module.
    const plan = (
      await http()
        .post('/platform/plans')
        .set('Cookie', bench.platform)
        .send({ code: `wait-${run}`, name: { en: 'Plan', ar: 'خطة', fr: 'Offre' }, modules: ['incidents', 'policies'], limits: NO_LIMITS, extras: NO_EXTRAS })
        .expect(201)
    ).body;
    await http().patch(`/platform/tenants/${bare.id}/subscription`).set('Cookie', bench.platform).send({ planId: plan.id }).expect(200);
  }, 120_000);

  afterAll(() => bench.close());

  it('counts the caller’s own actions exactly, for the sidebar and "My tasks", and nobody else’s', async () => {
    await http().get('/me/waiting').expect(401);
    await http().get('/actions/mine/counts').expect(401);
    expect((await waiting(nurse)).actions).toEqual({ open: 0, overdue: 0, dueSoon: 0, checksDue: 0, checksOverdue: 0 });
    await standalone(day(3));
    const late = await standalone(day(20));
    await standalone(day(30));
    await backdate(late.id, 'due_on', day(-2));
    const mine = { open: 3, overdue: 1, dueSoon: 1 };
    expect((await as(nurse).get('/actions/mine/counts').expect(200)).body).toEqual(mine);
    expect((await waiting(nurse)).actions).toMatchObject(mine);
    // Not the Quality officer's, who made them; not another client's.
    expect((await waiting(quality)).actions).toMatchObject({ open: 0, overdue: 0, dueSoon: 0 });
    expect((await as(bare).get('/actions/mine/counts').expect(200)).body).toEqual({ open: 0, overdue: 0, dueSoon: 0 });
  });

  it('counts the effectiveness checks waiting on a manager, and the morning digest lists them', async () => {
    const a = await standalone(day(10));
    await as(nurse).post(`/actions/${a.id}/complete`).send({ revision: a.revision, note: 'Done' }).expect(200);
    await backdate(a.id, 'check_due_on', day(-2));
    await bench.app.get(ActionCheck).run(new Date(), [h.id]);
    expect((await waiting(d1Manager)).actions).toMatchObject({ checksDue: 1, checksOverdue: 1 });
    // Never its owner's, who may not check it.
    expect((await waiting(nurse)).actions).toMatchObject({ checksDue: 0 });
    const worker = bench.app.get(EmailWorker, { strict: false });
    const hour = worker.digestHour;
    worker.digestHour = 0;
    try {
      await worker.run(new Date(), [h.id]);
    } finally {
      worker.digestHour = hour;
    }
    const { rows } = await bench.owner.db.execute<{ text_body: string }>(sql`
      select o.text_body from email_outbox o join email_queue q on q.id = o.queue_id
      where o.tenant_id = ${h.id} and q.user_id = ${d1Manager.id} and q.category = 'daily_digest'`);
    expect(rows).toHaveLength(1);
    expect(rows[0].text_body).toContain('Effectiveness checks to make: 1');
    expect(rows[0].text_body).toContain(a.reference);
    expect(rows[0].text_body).toContain(`/actions/${a.id}`);
    expect(rows[0].text_body).not.toContain(`Task ${run}`);
    // Checked: no longer waiting.
    const rev = (await as(quality).get(`/actions/${a.id}`).expect(200)).body.revision;
    await as(quality).post(`/actions/${a.id}/verify`).send({ revision: rev, outcome: 'effective' }).expect(200);
    expect((await waiting(d1Manager)).actions).toMatchObject({ checksDue: 0, checksOverdue: 0 });
  });

  it('counts the investigations the caller is on the team of, and their courses due', async () => {
    const incident = (
      await as(reporter)
        .post('/incidents')
        .send({ type: 'incident', categoryId: Object.values(h.categories)[0], orgUnitId: d1, occurredAt: new Date(Date.now() - 3_600_000).toISOString(), description: `A fall ${run}.`, harmLevel: 'moderate', anonymous: false })
        .expect(201)
    ).body;
    await as(quality).post('/investigations').send({ incidentIds: [incident.id], title: { en: 'Falls' }, leadId: nurse.id }).expect(201);
    expect((await waiting(nurse)).investigations).toEqual({ assigned: 1, overdue: 0 });
    expect((await waiting(d1Manager)).investigations).toEqual({ assigned: 0, overdue: 0 });
    const course = (
      await as(quality)
        .post('/training/courses')
        .send({ code: `W-${run}`.toUpperCase().slice(0, 12), name: { en: 'Fire safety' }, delivery: 'online', ownerId: quality.id, ownerUnitId: null, durationMinutes: 20, renewalMonths: 12, locales: ['en'] })
        .expect(201)
    ).body;
    const draft = (await as(quality).put(`/training/courses/${course.id}/versions/draft`).send({ content: [{ heading: null, text: { en: 'Exits.' } }], revision: course.revision }).expect(200)).body;
    await as(quality).post(`/training/courses/${course.id}/versions/draft/publish`).send({ retrainingNeeded: false, password, revision: draft.revision }).expect(200);
    await as(quality).post('/training/assignments').send({ courseId: course.id, userIds: [nurse.id], dueOn: day(5), reason: 'Annual' }).expect(201);
    expect((await waiting(nurse)).training).toEqual({ due: 1, overdue: 0 });
    const all = await waiting(nurse);
    expect(all).toMatchObject({ suspended: false, acknowledgements: expect.any(Number) });
    expect(all.approvals).toEqual({ total: 0, documents: 0, risks: 0, investigations: 0, committeeMinutes: 0, reportPacks: 0 });
  });

  // Approvals, one real step of each kind: counted for whoever may decide
  // it now, nobody else, and gone once decided. Another client and another
  // unit's people see none of it (the area's own assignment rules).
  describe('steps to sign', () => {
    let other: Hospital;
    let otherQuality: Staff;
    let authority: Staff;
    let d2Manager: Staff;
    // The routes' own roles, held for unit D2 only: D1's steps are not theirs.
    let d2Quality: Staff;
    let d2Authority: Staff;
    const patch = (who: { cookie: string }, url: string, body: object) => http().patch(url).set('Cookie', who.cookie).send(body);
    const approvalsOf = async (who: Staff) => (await waiting(who)).approvals;

    beforeAll(async () => {
      other = await bench.createHospital('other');
      otherQuality = await bench.createStaff(other, 'quality', { role: 'quality_officer', orgUnitId: null });
      authority = await bench.createStaff(h, 'authority', { role: 'approving_authority', orgUnitId: null });
      const d2 = await bench.createUnit(h, 'department', 'D2', null);
      d2Manager = await bench.createStaff(h, 'd2manager', { role: 'department_manager', orgUnitId: d2 });
      d2Quality = await bench.createStaff(h, 'd2quality', { role: 'quality_officer', orgUnitId: d2 });
      d2Authority = await bench.createStaff(h, 'd2authority', { role: 'approving_authority', orgUnitId: d2 });
    }, 60_000);

    it('counts a document’s review and approval steps for each assignee in turn, and nothing once decided', async () => {
      await bench.createRole(h, 'writer', ['policies.view', 'policies.manage']);
      const writer = await bench.createStaff(h, 'writer', { role: 'writer', orgUnitId: null });
      const types = Object.fromEntries((await as(writer).get('/policies/types').expect(200)).body.map((t: { code: string; id: string }) => [t.code, t.id]));
      const categories = Object.fromEntries((await as(writer).get('/policies/categories').expect(200)).body.map((t: { code: string; id: string }) => [t.code, t.id]));
      const doc = (
        await as(writer)
          .post('/policies/documents')
          .send({ typeId: types.procedure, categoryId: categories.SAF, title: { en: `Doc ${run}` }, ownerId: writer.id, ownerUnitId: d1 })
          .expect(201)
      ).body;
      let version = (await as(writer).get(`/policies/documents/${doc.id}/versions/${doc.inProgress.id}`).expect(200)).body;
      version = (
        await patch(writer, `/policies/documents/${doc.id}/versions/${version.id}`, {
          content: { en: { purpose: 'Why.', scope: 'Who.', responsibilities: 'Whose.', steps: '1. First.' } },
          revision: version.revision,
        }).expect(200)
      ).body;
      const before = { quality: (await approvalsOf(quality)).documents, authority: (await approvalsOf(authority)).documents };
      const decide = async (who: Staff, action: 'submit' | 'approve') => {
        version = (
          await as(who)
            .post(`/policies/documents/${doc.id}/versions/${version.id}/${action}`)
            .send({ revision: version.revision, ...(action === 'approve' && { password }) })
            .expect(200)
        ).body;
      };
      await decide(writer, 'submit');
      // The Quality officer's step first; the Approving authority's waits.
      expect((await approvalsOf(quality)).documents).toBe(before.quality + 1);
      expect((await approvalsOf(authority)).documents).toBe(before.authority);
      expect((await approvalsOf(writer)).documents).toBe(0);
      expect((await approvalsOf(otherQuality)).documents).toBe(0);
      expect((await approvalsOf(d2Quality)).documents).toBe(0);
      await decide(quality, 'approve');
      expect((await approvalsOf(quality)).documents).toBe(before.quality);
      expect((await approvalsOf(authority)).documents).toBe(before.authority + 1);
      expect((await approvalsOf(d2Authority)).documents).toBe(0);
      const counted = await approvalsOf(authority);
      expect(counted.total).toBeGreaterThanOrEqual(1);
      await decide(authority, 'approve');
      expect(version.status).toBe('approved');
      expect((await approvalsOf(authority)).documents).toBe(before.authority);
    });

    it('counts a risk acceptance for whoever signs it, not its owner, another unit or another client', async () => {
      const owner = await bench.createStaff(h, 'riskowner', { role: 'reporter', orgUnitId: null });
      const settings = (await as(quality).get('/risks/settings').expect(200)).body;
      const people = settings.categories.find((c: { code: string }) => c.code === 'people_safety') ?? settings.categories[0];
      const risk = (
        await as(quality)
          .post('/risks')
          .send({
            orgUnitId: d1,
            categoryId: people.id,
            title: { en: `A risk of the waiting spec ${run}` },
            cause: { en: 'A part wears out.' },
            event: { en: 'It fails in use.' },
            consequence: { en: 'A service stops.' },
            ownerId: owner.id,
            inherent: { likelihood: 4, impact: 4 },
            // High (12): above the tolerance of Medium.
            current: { likelihood: 3, impact: 4 },
            target: { likelihood: 1, impact: 3 },
          })
          .expect(201)
      ).body;
      const before = (await approvalsOf(authority)).risks;
      const asked = (
        await as(owner)
          .post(`/risks/${risk.id}/acceptance`)
          .send({ revision: risk.revision, rationale: { en: 'The second machine is on order.' }, conditions: { en: 'Checked weekly.' }, until: day(90) })
          .expect(200)
      ).body;
      expect((await approvalsOf(authority)).risks).toBe(before + 1);
      // Its owner asked for it, and signs nothing of it; nor another unit's manager, nor another client.
      expect((await approvalsOf(owner)).risks).toBe(0);
      expect((await approvalsOf(d2Manager)).risks).toBe(0);
      expect((await approvalsOf(d2Authority)).risks).toBe(0);
      expect((await approvalsOf(otherQuality)).risks).toBe(0);
      await as(authority).post(`/risks/${risk.id}/acceptance/approve`).send({ revision: asked.revision, password }).expect(200);
      expect((await approvalsOf(authority)).risks).toBe(before);
    });

    it('counts an investigation report for the Quality officers who did not prepare it, and nothing once approved', async () => {
      const lead = await bench.createStaff(h, 'invlead', { role: 'department_manager', orgUnitId: d1 });
      const incident = (
        await as(reporter)
          .post('/incidents')
          .send({ type: 'incident', categoryId: Object.values(h.categories)[0], orgUnitId: d1, occurredAt: new Date(Date.now() - 3_600_000).toISOString(), description: `A fall ${run}.`, harmLevel: 'moderate', anonymous: false })
          .expect(201)
      ).body;
      const inv = (await as(lead).post('/investigations').send({ incidentIds: [incident.id], title: { en: 'Falls' }, leadId: lead.id }).expect(201)).body;
      const url = `/investigations/${inv.id}/report`;
      const revisionOf = async () => (await as(lead).get(`/investigations/${inv.id}`).expect(200)).body.revision as number;
      await patch(lead, url, { summary: { en: 'A patient fell.' }, findings: { en: 'Rails were loose.' }, conclusions: { en: 'No check of rails.' }, revision: await revisionOf() }).expect(200);
      const cause = (await as(lead).post(`/investigations/${inv.id}/causes`).send({ text: { en: 'No check of bed rails' }, classification: 'root' }).expect(201)).body;
      await as(lead).post(`/investigations/${inv.id}/recommendations`).send({ text: { en: 'Fit rail sensors' }, strength: 'stronger', hierarchy: 'engineering', causeIds: [cause.id] }).expect(201);
      const before = (await approvalsOf(quality)).investigations;
      const submitted = (await as(lead).post(`${url}/submit`).send({ revision: await revisionOf(), acknowledgeWeakOnly: true }).expect(200)).body;
      expect((await approvalsOf(quality)).investigations).toBe(before + 1);
      // Its lead prepared it; another unit's manager and another client have none.
      expect((await approvalsOf(lead)).investigations).toBe(0);
      expect((await approvalsOf(d2Manager)).investigations).toBe(0);
      expect((await approvalsOf(d2Quality)).investigations).toBe(0);
      expect((await approvalsOf(otherQuality)).investigations).toBe(0);
      await as(quality).post(`${url}/approve`).send({ revision: submitted.revision, password }).expect(200);
      expect((await approvalsOf(quality)).investigations).toBe(before);
    });
  });

  // Security review 30: the counts follow each area's read rule too (L4,
  // L5, decision 4), and a person named on the organization-wide
  // investigation route can read every unit (decision 5).
  describe('security review 30', () => {
    const setRoles = (who: Staff, roles: { roleId: string; orgUnitId: string | null }[]) =>
      http().put(`/users/${who.id}/roles`).set('Cookie', h.cookie).send({ roles }).expect(200);

    it('names on the investigation route only people who read every unit, and counts a report only while its signer can open it', async () => {
      const d2 = await bench.createUnit(h, 'department', 'D2b', null);
      const narrow = await bench.createStaff(h, 'narrowsigner', { role: 'quality_officer', orgUnitId: d2 });
      const signer = await bench.createStaff(h, 'wide_signer', { role: 'quality_officer', orgUnitId: null });
      const route = (await as(quality).get('/investigations/settings/route').expect(200)).body;
      const named = (userId: string) => ({ steps: [{ kind: 'approve', userId, dueInDays: 7 }], revision: route.revision });
      const refused = await as(quality).put('/investigations/settings/route').send(named(narrow.id)).expect(400);
      expect(refused.body).toMatchObject({ code: 'signer_not_organization_wide', userId: narrow.id });
      await as(quality).put('/investigations/settings/route').send(named(signer.id)).expect(200);
      // A D1 report goes to them.
      const lead = await bench.createStaff(h, 'sr30lead', { role: 'department_manager', orgUnitId: d1 });
      const incident = (
        await as(reporter)
          .post('/incidents')
          .send({ type: 'incident', categoryId: Object.values(h.categories)[0], orgUnitId: d1, occurredAt: new Date(Date.now() - 3_600_000).toISOString(), description: `A fall ${run}.`, harmLevel: 'moderate', anonymous: false })
          .expect(201)
      ).body;
      const inv = (await as(lead).post('/investigations').send({ incidentIds: [incident.id], title: { en: 'Falls' }, leadId: lead.id }).expect(201)).body;
      const url = `/investigations/${inv.id}/report`;
      const revisionOf = async () => (await as(lead).get(`/investigations/${inv.id}`).expect(200)).body.revision as number;
      await http()
        .patch(url)
        .set('Cookie', lead.cookie)
        .send({ summary: { en: 'A patient fell.' }, findings: { en: 'Rails were loose.' }, conclusions: { en: 'No check of rails.' }, revision: await revisionOf() })
        .expect(200);
      const cause = (await as(lead).post(`/investigations/${inv.id}/causes`).send({ text: { en: 'No check of bed rails' }, classification: 'root' }).expect(201)).body;
      await as(lead).post(`/investigations/${inv.id}/recommendations`).send({ text: { en: 'Fit rail sensors' }, strength: 'stronger', hierarchy: 'engineering', causeIds: [cause.id] }).expect(201);
      await as(lead).post(`${url}/submit`).send({ revision: await revisionOf(), acknowledgeWeakOnly: true }).expect(200);
      expect((await waiting(signer)).approvals.investigations).toBe(1);
      await as(signer).get(`/investigations/${inv.id}`).expect(200);
      // Their grant narrowed to D2: the report answers 404, and is no longer counted (L4).
      await setRoles(signer, [{ roleId: h.roles.quality_officer, orgUnitId: d2 }]);
      await as(signer).get(`/investigations/${inv.id}`).expect(404);
      expect((await waiting(signer)).approvals.investigations).toBe(0);
      // Put back as it was, for the tests after.
      const current = (await as(quality).get('/investigations/settings/route').expect(200)).body;
      await as(quality)
        .put('/investigations/settings/route')
        .send({ steps: [{ kind: 'approve', roleId: h.roles.quality_officer, dueInDays: 7 }], revision: current.revision })
        .expect(200);
    }, 60_000);

    it('counts packs and minutes for a chair only while they may open them', async () => {
      // The chair role reads no reports; reports.view comes with a role of its own.
      await bench.createRole(h, 'sr30chair', ['incidents.report']);
      await bench.createRole(h, 'sr30member', ['incidents.report']);
      await bench.createRole(h, 'sr30viewer', ['reports.view']);
      const chair = await bench.createStaff(h, 'sr30chair', [
        { role: 'sr30chair', orgUnitId: null },
        { role: 'sr30viewer', orgUnitId: null },
      ]);
      const member = await bench.createStaff(h, 'sr30member', { role: 'sr30member', orgUnitId: null });
      const committeeId = (
        await as(h)
          .post('/committees')
          .send({ code: `sr30_${run}`, name: { en: 'Safety committee' }, memberRoleId: h.roles.sr30member, chairRoleId: h.roles.sr30chair })
          .expect(201)
      ).body.id as string;
      // A pack sent to the chair to sign.
      const lastMonth = shiftDay(`${today.slice(0, 7)}-01`, -1).slice(0, 7);
      const pack = (await as(quality).post('/reports/packs').send({ kind: 'monthly_quality', month: lastMonth }).expect(201)).body;
      await as(quality)
        .post(`/reports/packs/${pack.id}/submit`)
        .send({ committeeId, meetingOn: today, chairId: chair.id, revision: pack.revision })
        .expect(200);
      // Minutes sent to the chair to sign.
      let m = (await as(chair).post(`/committees/${committeeId}/meetings`).send({ meetingOn: day(-1) }).expect(201)).body;
      m = (
        await as(quality)
          .put(`/committees/meetings/${m.id}/attendees`)
          .send({ attendees: [{ userId: chair.id, status: 'present' }, { userId: member.id, status: 'present' }], revision: m.revision })
          .expect(200)
      ).body;
      m = (await as(quality).post(`/committees/meetings/${m.id}/items`).send({ title: { en: 'Falls' }, decision: { en: 'Act.' }, revision: m.revision }).expect(201)).body;
      m = (await as(quality).post(`/committees/meetings/${m.id}/send`).send({ chairId: chair.id, revision: m.revision }).expect(200)).body;
      expect((await waiting(chair)).approvals).toMatchObject({ reportPacks: 1, committeeMinutes: 1 });
      // Without reports.view, the pack cannot be opened (403: the route needs it) and is no longer counted;
      // the minutes still are, by the chair role (L5).
      await setRoles(chair, [{ roleId: h.roles.sr30chair, orgUnitId: null }]);
      await as(chair).get(`/reports/packs/${pack.id}`).expect(403);
      expect((await waiting(chair)).approvals).toMatchObject({ reportPacks: 0, committeeMinutes: 1 });
      // Without the chair role either, the minutes answer 404 and go too.
      await setRoles(chair, [{ roleId: h.roles.reporter, orgUnitId: null }]);
      await as(chair).get(`/committees/meetings/${m.id}`).expect(404);
      expect((await waiting(chair)).approvals).toMatchObject({ reportPacks: 0, committeeMinutes: 0 });
    }, 60_000);
  });

  it('counts minutes to sign on a client without the modules, null for what it lacks, and nothing to sign while suspended', async () => {
    await bench.createRole(bare, 'cmtchair', ['reports.view']);
    await bench.createRole(bare, 'cmtmember', ['incidents.report']);
    const bareQuality = await bench.createStaff(bare, 'quality', { role: 'quality_officer', orgUnitId: null });
    const chair = await bench.createStaff(bare, 'chair', [{ role: 'reporter', orgUnitId: null }, { role: 'cmtchair', orgUnitId: null }]);
    const member = await bench.createStaff(bare, 'member', [{ role: 'reporter', orgUnitId: null }, { role: 'cmtmember', orgUnitId: null }]);
    const committeeId = (
      await as(bare)
        .post('/committees')
        .send({ code: `w_${run}`, name: { en: 'Quality committee' }, memberRoleId: bare.roles.cmtmember, chairRoleId: bare.roles.cmtchair })
        .expect(201)
    ).body.id as string;
    let m = (await as(chair).post(`/committees/${committeeId}/meetings`).send({ meetingOn: day(-1) }).expect(201)).body;
    m = (
      await as(bareQuality)
        .put(`/committees/meetings/${m.id}/attendees`)
        .send({ attendees: [{ userId: chair.id, status: 'present' }, { userId: member.id, status: 'present' }], revision: m.revision })
        .expect(200)
    ).body;
    m = (await as(bareQuality).post(`/committees/meetings/${m.id}/items`).send({ title: { en: 'Falls' }, decision: { en: 'Act.' }, revision: m.revision }).expect(201)).body;
    m = (
      await as(bareQuality)
        .put(`/committees/meetings/${m.id}/items/${m.items[0].id}/actions`)
        .send({ actions: [{ title: { en: `Rota ${run}` }, ownerId: member.id, dueOn: day(10) }], revision: m.revision })
        .expect(200)
    ).body;
    m = (await as(bareQuality).post(`/committees/meetings/${m.id}/send`).send({ chairId: chair.id, revision: m.revision }).expect(200)).body;
    const chairs = await waiting(chair);
    expect(chairs).toMatchObject({
      approvals: { total: 1, committeeMinutes: 1, reportPacks: 0, documents: 0, risks: null, investigations: null },
      training: null,
      investigations: null,
      acknowledgements: expect.any(Number),
    });
    expect((await waiting(member)).approvals.committeeMinutes).toBe(0);
    await as(chair).post(`/committees/meetings/${m.id}/sign`).send({ password, contentHash: m.contentHash }).expect(200);
    expect((await waiting(chair)).approvals.committeeMinutes).toBe(0);
    // The committee's action, worked without the actions module.
    expect((await as(member).get('/actions/mine/counts').expect(200)).body).toEqual({ open: 1, overdue: 0, dueSoon: 0 });
    expect((await waiting(member)).actions).toMatchObject({ open: 1 });
    // Suspended: still read, nothing to sign.
    await http().patch(`/platform/tenants/${bare.id}/subscription`).set('Cookie', bench.platform).send({ status: 'suspended' }).expect(200);
    const suspended = await waiting(member);
    expect(suspended).toMatchObject({ suspended: true, approvals: { total: 0, committeeMinutes: 0 }, actions: { open: 1 } });
  }, 60_000);
});
