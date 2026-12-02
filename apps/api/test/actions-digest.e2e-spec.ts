import '../src/env.js';
import { randomBytes } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { tenants } from '../src/database/schema.js';
import { EmailWorker } from '../src/email/email-worker.service.js';
import { dayOf, shiftDay } from '../src/i18n/time-zones.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

const NO_LIMITS = { users: null, sites: null, storageMb: null, aiCreditsPerMonth: null };
const NO_EXTRAS = { sso: false, publicReporting: false, clinicalAiSuggestions: false };

/**
 * Quality review 8, B2 (docs/specs/actions.md, "Reminders"): the morning
 * digest's "Actions due" lists the person's own actions of every source,
 * linked to /actions/:id, for a client without the risks or actions module
 * too.
 */
describe('the morning digest: actions due of every source', () => {
  const run = randomBytes(4).toString('hex');
  const password = `hospital-pass-${run}`;
  let bench: TestBench;
  const http = () => bench.http();
  let bare: Hospital;
  let today: string;

  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
    put: (url: string) => http().put(url).set('Cookie', who.cookie),
  });
  const day = (n: number) => shiftDay(today, n);

  beforeAll(async () => {
    bench = await testBench('adig', run);
    bare = await bench.createHospital('bare');
    const [tenant] = await bench.owner.db.select({ timeZone: tenants.timeZone }).from(tenants).where(eq(tenants.id, bare.id));
    today = dayOf(new Date(), tenant.timeZone);
    // Incidents and policies only: no risks, no actions module.
    const plan = (
      await http()
        .post('/platform/plans')
        .set('Cookie', bench.platform)
        .send({ code: `adig-${run}`, name: { en: 'Plan', ar: 'خطة', fr: 'Offre' }, modules: ['incidents', 'policies'], limits: NO_LIMITS, extras: NO_EXTRAS })
        .expect(201)
    ).body;
    await http().patch(`/platform/tenants/${bare.id}/subscription`).set('Cookie', bench.platform).send({ planId: plan.id }).expect(200);
  }, 120_000);

  afterAll(() => bench.close());

  it('lists an incident action and a committee action, linked to the action, nothing beyond a week', async () => {
    const ward = await bench.createUnit(bare, 'department', 'W', null);
    await bench.createRole(bare, 'cmtchair', ['reports.view']);
    await bench.createRole(bare, 'cmtmember', ['incidents.report']);
    const quality = await bench.createStaff(bare, 'quality', { role: 'quality_officer', orgUnitId: null });
    const chair = await bench.createStaff(bare, 'chair', [{ role: 'reporter', orgUnitId: null }, { role: 'cmtchair', orgUnitId: null }]);
    const owner: Staff = await bench.createStaff(bare, 'owner', [{ role: 'reporter', orgUnitId: null }, { role: 'cmtmember', orgUnitId: null }]);
    // An incident's action, due in 3 days.
    const incident = (
      await as(owner)
        .post('/incidents')
        .send({ type: 'incident', categoryId: Object.values(bare.categories)[0], orgUnitId: ward, occurredAt: new Date(Date.now() - 3_600_000).toISOString(), description: `A fall ${run}.`, harmLevel: 'moderate', anonymous: false })
        .expect(201)
    ).body;
    const page = (await as(quality).get(`/incidents/${incident.id}`).expect(200)).body;
    const onIncident = (
      await as(quality)
        .post(`/incidents/${incident.id}/actions`)
        .send({ revision: page.revision, title: { en: `Fit alarms ${run}` }, ownerId: owner.id, dueOn: day(3), strength: 'stronger' })
        .expect(201)
    ).body;
    // A committee's actions: one due in 5 days, one in 30 (not yet in the digest).
    const committeeId = (
      await as(bare)
        .post('/committees')
        .send({ code: `adig_${run}`, name: { en: 'Quality committee' }, memberRoleId: bare.roles.cmtmember, chairRoleId: bare.roles.cmtchair })
        .expect(201)
    ).body.id as string;
    let m = (await as(chair).post(`/committees/${committeeId}/meetings`).send({ meetingOn: day(-1) }).expect(201)).body;
    m = (
      await as(quality)
        .put(`/committees/meetings/${m.id}/attendees`)
        .send({ attendees: [{ userId: chair.id, status: 'present' }, { userId: owner.id, status: 'present' }], revision: m.revision })
        .expect(200)
    ).body;
    m = (await as(quality).post(`/committees/meetings/${m.id}/items`).send({ title: { en: 'Falls' }, decision: { en: 'Act.' }, revision: m.revision }).expect(201)).body;
    m = (
      await as(quality)
        .put(`/committees/meetings/${m.id}/items/${m.items[0].id}/actions`)
        .send({
          actions: [
            { title: { en: `Rota ${run}` }, ownerId: owner.id, dueOn: day(5) },
            { title: { en: `Later ${run}` }, ownerId: owner.id, dueOn: day(30) },
          ],
          revision: m.revision,
        })
        .expect(200)
    ).body;
    m = (await as(quality).post(`/committees/meetings/${m.id}/send`).send({ chairId: chair.id, revision: m.revision }).expect(200)).body;
    await as(chair).post(`/committees/meetings/${m.id}/sign`).send({ password, contentHash: m.contentHash }).expect(200);
    const mine = (await as(owner).get('/actions?view=mine').expect(200)).body.items as { id: string; reference: string; dueOn: string }[];
    const rota = mine.find((a) => a.dueOn === day(5))!;
    const later = mine.find((a) => a.dueOn === day(30))!;

    const worker = bench.app.get(EmailWorker, { strict: false });
    const hour = worker.digestHour;
    worker.digestHour = 0;
    try {
      await worker.run(new Date(), [bare.id]);
    } finally {
      worker.digestHour = hour;
    }
    const { rows } = await bench.owner.db.execute<{ text_body: string }>(sql`
      select o.text_body from email_outbox o join email_queue q on q.id = o.queue_id
      where o.tenant_id = ${bare.id} and q.user_id = ${owner.id} and q.category = 'daily_digest'`);
    expect(rows).toHaveLength(1);
    const body = rows[0].text_body;
    expect(body).toContain('Actions due: 2');
    for (const a of [onIncident, rota]) {
      expect(body).toContain(a.reference);
      expect(body).toContain(`/en/actions/${a.id}`);
    }
    expect(body).not.toContain(later.reference);
    // References and counts only: never a title.
    expect(body).not.toContain(run);
  }, 120_000);
});
