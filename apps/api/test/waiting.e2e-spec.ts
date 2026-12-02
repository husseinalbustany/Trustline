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
