import '../src/env.js';
import { randomBytes } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { ActionCheck } from '../src/actions/action-check.service.js';
import { actions, emailQueue, notifications, tenants } from '../src/database/schema.js';
import { dayOf, shiftDay } from '../src/i18n/time-zones.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

const NO_LIMITS = { users: null, sites: null, storageMb: null, aiCreditsPerMonth: null };
const NO_EXTRAS = { sso: false, publicReporting: false, clinicalAiSuggestions: false };

/**
 * docs/specs/actions.md:
 * - an action is made in its source's unit, or a unit its maker holds
 *   `actions.manage` over; a committee's in any unit ("Security review 28");
 * - a client without the actions module still has its committee's and its
 *   incidents' actions reminded, and its managers the weekly count, in the
 *   app and by email ("Reminders").
 */
describe('actions: where they are made, and their reminders without the module', () => {
  const run = randomBytes(4).toString('hex');
  const password = `hospital-pass-${run}`;
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let today: string;
  let d1: string;
  let d2: string;
  let quality: Staff;
  let d1Manager: Staff;
  let nurse: Staff;

  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
    put: (url: string) => http().put(url).set('Cookie', who.cookie),
  });
  const day = (n: number) => shiftDay(today, n);
  const report = async (who: Staff, hospital: Hospital, unit: string) =>
    (
      await as(who)
        .post('/incidents')
        .send({
          type: 'incident',
          categoryId: Object.values(hospital.categories)[0],
          orgUnitId: unit,
          occurredAt: new Date(Date.now() - 3_600_000).toISOString(),
          description: `A fall ${run}.`,
          harmLevel: 'moderate',
          anonymous: false,
        })
        .expect(201)
    ).body as { id: string };
  const noticesOf = (tenantId: string, userId: string, kind: string) =>
    bench.owner.db
      .select({ id: notifications.id, data: notifications.data })
      .from(notifications)
      .where(and(eq(notifications.tenantId, tenantId), eq(notifications.userId, userId), sql`${notifications.kind}::text = ${kind}`));

  beforeAll(async () => {
    bench = await testBench('arr', run);
    h = await bench.createHospital('main');
    const [tenant] = await bench.owner.db.select({ timeZone: tenants.timeZone }).from(tenants).where(eq(tenants.id, h.id));
    today = dayOf(new Date(), tenant.timeZone);
    d1 = await bench.createUnit(h, 'department', 'D1', null);
    d2 = await bench.createUnit(h, 'department', 'D2', null);
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    d1Manager = await bench.createStaff(h, 'd1manager', { role: 'department_manager', orgUnitId: d1 });
    nurse = await bench.createStaff(h, 'nurse', { role: 'reporter', orgUnitId: null });
  }, 120_000);

  afterAll(() => bench.close());

  it('makes a risk’s action in its unit, or one its maker manages actions over', async () => {
    const owner = await bench.createStaff(h, 'riskowner', { role: 'reporter', orgUnitId: d1 });
    const settings = (await as(quality).get('/risks/settings').expect(200)).body;
    let risk = (
      await as(quality)
        .post('/risks')
        .send({
          orgUnitId: d1,
          categoryId: settings.categories[0].id,
          title: { en: `Rails ${run}` },
          cause: { en: 'A cause naming nobody.' },
          event: { en: 'An event.' },
          consequence: { en: 'A consequence.' },
          ownerId: owner.id,
          inherent: { likelihood: 3, impact: 3 },
          current: { likelihood: 2, impact: 2 },
        })
        .expect(201)
    ).body;
    const add = (who: Staff, orgUnitId?: string | null) =>
      as(who)
        .post(`/risks/${risk.id}/actions`)
        .send({ revision: risk.revision, title: { en: 'Fit guards' }, ownerId: nurse.id, dueOn: day(10), strength: 'stronger', ...(orgUnitId !== undefined && { orgUnitId }) });
    // Its owner, who manages its actions and no unit's: not elsewhere, nor the whole organization.
    expect((await add(owner, d2).expect(403)).body.code).toBe('unit_out_of_reach');
    expect((await add(owner, null).expect(403)).body.code).toBe('unit_out_of_reach');
    const made = (await add(owner, d1).expect(201)).body;
    expect(made.orgUnitId ?? made.action?.orgUnitId).toBe(d1);
    risk = (await as(quality).get(`/risks/${risk.id}`).expect(200)).body;
    // Left out: the risk's own unit.
    const plain = (await add(owner).expect(201)).body;
    expect(plain.orgUnitId ?? plain.action?.orgUnitId).toBe(d1);
    risk = (await as(quality).get(`/risks/${risk.id}`).expect(200)).body;
    // The Quality officer, over the whole organization, anywhere.
    await add(quality, d2).expect(201);
  });

  it('makes an investigation’s action in its unit, or one its maker manages actions over', async () => {
    const incident = await report(nurse, h, d1);
    const inv = (await as(quality).post('/investigations').send({ incidentIds: [incident.id], title: { en: 'Falls' }, leadId: d1Manager.id }).expect(201)).body;
    const cause = (await as(d1Manager).post(`/investigations/${inv.id}/causes`).send({ text: { en: 'No check of bed rails' }, classification: 'root' }).expect(201)).body.id;
    const rec = (
      await as(d1Manager)
        .post(`/investigations/${inv.id}/recommendations`)
        .send({ text: { en: 'Fit bed sensors' }, strength: 'stronger', hierarchy: 'engineering', causeIds: [cause], proposedOwnerId: nurse.id, proposedDueOn: day(20) })
        .expect(201)
    ).body;
    const make = `/investigations/${inv.id}/recommendations/${rec.id}/action`;
    // D1's manager manages its actions (investigations.manage over D1) and D1's actions, not D2's.
    expect((await as(d1Manager).post(make).send({ title: { en: 'Fit bed sensors' }, orgUnitId: d2, revision: rec.revision }).expect(403)).body.code).toBe('unit_out_of_reach');
    const made = (await as(d1Manager).post(make).send({ title: { en: 'Fit bed sensors' }, orgUnitId: d1, revision: rec.revision }).expect(201)).body.action;
    expect(made.orgUnitId).toBe(d1);
  });

  it('without the actions module: committee and incident actions are reminded, and their managers counted weekly, by email too', async () => {
    const bare = await bench.createHospital('bare');
    const plan = (
      await http()
        .post('/platform/plans')
        .set('Cookie', bench.platform)
        .send({ code: `arr-${run}`, name: { en: 'Plan', ar: 'خطة', fr: 'Offre' }, modules: ['incidents', 'policies'], limits: NO_LIMITS, extras: NO_EXTRAS })
        .expect(201)
    ).body;
    await http().patch(`/platform/tenants/${bare.id}/subscription`).set('Cookie', bench.platform).send({ planId: plan.id }).expect(200);
    const ward = await bench.createUnit(bare, 'department', 'W', null);
    await bench.createRole(bare, 'cmtchair', ['reports.view']);
    await bench.createRole(bare, 'cmtmember', ['incidents.report']);
    const bQuality = await bench.createStaff(bare, 'quality', { role: 'quality_officer', orgUnitId: null });
    const wardManager = await bench.createStaff(bare, 'wardmanager', { role: 'department_manager', orgUnitId: ward });
    const chair = await bench.createStaff(bare, 'chair', [{ role: 'reporter', orgUnitId: null }, { role: 'cmtchair', orgUnitId: null }]);
    const member = await bench.createStaff(bare, 'member', [{ role: 'reporter', orgUnitId: null }, { role: 'cmtmember', orgUnitId: null }]);
    const bNurse = await bench.createStaff(bare, 'nurse', { role: 'reporter', orgUnitId: null });

    // A committee's two actions, signed by a chair who manages no unit's
    // actions: one for the ward (any unit, as committees' are), due soon;
    // one of the organization, to be long overdue.
    const committeeId = (
      await as(bare)
        .post('/committees')
        .send({ code: `quality_${run}`, name: { en: 'Quality committee' }, memberRoleId: bare.roles.cmtmember, chairRoleId: bare.roles.cmtchair })
        .expect(201)
    ).body.id as string;
    let m = (await as(chair).post(`/committees/${committeeId}/meetings`).send({ meetingOn: day(-1) }).expect(201)).body;
    m = (
      await as(bQuality)
        .put(`/committees/meetings/${m.id}/attendees`)
        .send({ attendees: [{ userId: chair.id, status: 'present' }, { userId: member.id, status: 'present' }], revision: m.revision })
        .expect(200)
    ).body;
    m = (await as(bQuality).post(`/committees/meetings/${m.id}/items`).send({ title: { en: 'Falls' }, decision: { en: 'Act.' }, revision: m.revision }).expect(201)).body;
    m = (
      await as(bQuality)
        .put(`/committees/meetings/${m.id}/items/${m.items[0].id}/actions`)
        .send({
          actions: [
            { title: { en: `Ward rota ${run}` }, ownerId: member.id, orgUnitId: ward, dueOn: day(3) },
            { title: { en: `Policy ${run}` }, ownerId: member.id, dueOn: day(30) },
          ],
          revision: m.revision,
        })
        .expect(200)
    ).body;
    m = (await as(bQuality).post(`/committees/meetings/${m.id}/send`).send({ chairId: chair.id, revision: m.revision }).expect(200)).body;
    await as(chair).post(`/committees/meetings/${m.id}/sign`).send({ password, contentHash: m.contentHash }).expect(200);
    const made = await bench.owner.db
      .select({ id: actions.id, reference: actions.reference, orgUnitId: actions.orgUnitId, dueOn: actions.dueOn })
      .from(actions)
      .where(eq(actions.tenantId, bare.id));
    const rota = made.find((a) => a.orgUnitId === ward)!;
    const policy = made.find((a) => a.orgUnitId === null)!;
    expect(rota.dueOn).toBe(day(3));
    await bench.owner.db.transaction(async (tx) => {
      await tx.execute(sql`set local session_replication_role = replica`);
      await tx.execute(sql`update actions set due_on = ${day(-40)}::date, original_due_on = ${day(-40)}::date where id = ${policy.id}`);
    });

    // An incident's action, due soon, and one of the ward long overdue.
    const incident = await report(bNurse, bare, ward);
    const page = (await as(bQuality).get(`/incidents/${incident.id}`).expect(200)).body;
    const soon = (
      await as(bQuality)
        .post(`/incidents/${incident.id}/actions`)
        .send({ revision: page.revision, title: { en: 'Fit bed alarms' }, ownerId: bNurse.id, dueOn: day(2), strength: 'stronger' })
        .expect(201)
    ).body;
    const page2 = (await as(bQuality).get(`/incidents/${incident.id}`).expect(200)).body;
    const late = (
      await as(bQuality)
        .post(`/incidents/${incident.id}/actions`)
        .send({ revision: page2.revision, title: { en: 'Train on alarms' }, ownerId: bNurse.id, dueOn: day(1), strength: 'weaker' })
        .expect(201)
    ).body;
    await bench.owner.db.transaction(async (tx) => {
      await tx.execute(sql`set local session_replication_role = replica`);
      await tx.execute(sql`update actions set due_on = ${day(-40)}::date, original_due_on = ${day(-40)}::date where id = ${late.id}`);
    });

    await bench.app.get(ActionCheck).run(new Date(), [bare.id]);

    // Due soon, to each owner.
    const dueSoon = (who: Staff) => noticesOf(bare.id, who.id, 'action_due_soon').then((r) => r.map((n) => (n.data as { reference: string }).reference));
    expect(await dueSoon(member)).toContain(rota.reference);
    expect(await dueSoon(bNurse)).toContain(soon.reference);
    // Overdue, to each owner.
    const overdue = (who: Staff) => noticesOf(bare.id, who.id, 'action_overdue').then((r) => r.map((n) => (n.data as { reference: string }).reference));
    expect(await overdue(member)).toContain(policy.reference);
    expect(await overdue(bNurse)).toContain(late.reference);
    // The weekly count: the Quality officer (the whole organization: both),
    // the ward's manager (the ward's one); queued as the weekly email.
    const [q] = await noticesOf(bare.id, bQuality.id, 'actions_overdue_digest');
    expect(q.data).toMatchObject({ count: 2, days: 14 });
    const [w] = await noticesOf(bare.id, wardManager.id, 'actions_overdue_digest');
    expect(w.data).toMatchObject({ count: 1, days: 14 });
    const queued = await bench.owner.db
      .select({ notificationId: emailQueue.notificationId, category: emailQueue.category })
      .from(emailQueue)
      .where(and(eq(emailQueue.tenantId, bare.id), sql`${emailQueue.notificationId} in (${q.id}, ${w.id})`));
    expect(queued.map((r) => r.category)).toEqual(['weekly_digest', 'weekly_digest']);
    expect(await noticesOf(bare.id, member.id, 'actions_overdue_digest')).toHaveLength(0);
  }, 180_000);
});
