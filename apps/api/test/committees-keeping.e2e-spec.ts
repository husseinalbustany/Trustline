import '../src/env.js';
import { randomBytes } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { auditLog, tenants } from '../src/database/schema.js';
import { dayOf, shiftDay } from '../src/i18n/time-zones.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

const NO_LIMITS = { users: null, sites: null, storageMb: null, aiCreditsPerMonth: null };
const NO_EXTRAS = { sso: false, publicReporting: false, clinicalAiSuggestions: false };

/**
 * Committees kept under their own routes, for a client without risk
 * management (docs/specs/committees.md, decision 2); notifications about a
 * committee's actions shown to such a client (actions, decision 3); and the
 * theme on the account (docs/specs/ui-refresh.md, step 1b).
 */
describe('committees without risk management, action notifications, and the theme', () => {
  const run = randomBytes(4).toString('hex');
  const password = `hospital-pass-${run}`;
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital; // no risks module
  let other: Hospital;
  let quality: Staff;
  let chair: Staff;
  let member: Staff;
  let reporter: Staff;
  let otherQuality: Staff;
  let today: string;
  let committee: { id: string; revision: number };
  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
    put: (url: string) => http().put(url).set('Cookie', who.cookie),
    patch: (url: string) => http().patch(url).set('Cookie', who.cookie),
  });

  beforeAll(async () => {
    bench = await testBench('cmk', run);
    h = await bench.createHospital('main');
    other = await bench.createHospital('other');
    const plan = await http()
      .post('/platform/plans')
      .set('Cookie', bench.platform)
      .send({ code: `${bench.prefix}-norisk`, name: { en: 'No risks', ar: 'بلا مخاطر', fr: 'Sans risques' }, modules: ['incidents', 'policies'], limits: NO_LIMITS, extras: NO_EXTRAS })
      .expect(201);
    await http().patch(`/platform/tenants/${h.id}/subscription`).set('Cookie', bench.platform).send({ planId: plan.body.id }).expect(200);
    const [tenant] = await bench.owner.db.select({ timeZone: tenants.timeZone }).from(tenants).where(eq(tenants.id, h.id));
    today = dayOf(new Date(), tenant.timeZone);
    await bench.createRole(h, 'cmtchair', ['incidents.report']);
    await bench.createRole(h, 'cmtmember', ['incidents.report']);
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    chair = await bench.createStaff(h, 'chair', [{ role: 'reporter', orgUnitId: null }, { role: 'cmtchair', orgUnitId: null }]);
    member = await bench.createStaff(h, 'member', [{ role: 'reporter', orgUnitId: null }, { role: 'cmtmember', orgUnitId: null }]);
    reporter = await bench.createStaff(h, 'reporter', { role: 'reporter', orgUnitId: null });
    otherQuality = await bench.createStaff(other, 'quality', { role: 'quality_officer', orgUnitId: null });
  }, 120_000);

  afterAll(() => bench?.close());

  describe('keeping committees under /committees', () => {
    const body = () => ({ code: `quality_${run}`, name: { en: 'Quality committee' }, memberRoleId: h.roles.cmtmember, chairRoleId: h.roles.cmtchair });

    it('creates one, for committees.manage only, with a strict, checked body', async () => {
      // The risk settings are not there for this client.
      await as(h).post('/risks/settings/committees').send(body()).expect(404);
      await http().post('/committees').send(body()).expect(401);
      expect((await as(reporter).post('/committees').send(body()).expect(403)).body).toMatchObject({ code: 'missing_permission', permission: 'committees.manage' });
      await as(quality).post('/committees').send({ ...body(), extra: 1 }).expect(400);
      await as(quality).post('/committees').send({ ...body(), code: 'Bad Code' }).expect(400);
      expect((await as(quality).post('/committees').send({ ...body(), name: { fr: 'Comité' } }).expect(400)).body.code).toBe('language_mismatch');
      expect((await as(quality).post('/committees').send({ ...body(), chairRoleId: other.roles.reporter }).expect(400)).body.code).toBe('unknown_role');
      committee = (await as(quality).post('/committees').send(body()).expect(201)).body;
      expect(committee).toMatchObject({ code: `quality_${run}`, active: true, chairRoleId: h.roles.cmtchair });
      expect((await as(quality).post('/committees').send(body()).expect(409)).body.code).toBe('code_taken');
      const [entry] = await bench.owner.db.select({ actorId: auditLog.actorId }).from(auditLog).where(and(eq(auditLog.tenantId, h.id), eq(auditLog.action, 'committee_created'), eq(auditLog.entityId, committee.id)));
      expect(entry).toMatchObject({ actorId: quality.id });
    });

    it('edits one at its revision, and another client’s is not there', async () => {
      await as(otherQuality).patch(`/committees/${committee.id}`).send({ name: { en: 'X' }, revision: committee.revision }).expect(404);
      await as(chair).patch(`/committees/${committee.id}`).send({ name: { en: 'X' }, revision: committee.revision }).expect(403);
      await as(quality).patch(`/committees/${committee.id}`).send({ name: { en: 'X' }, revision: 99 }).expect(409);
      await as(quality).patch(`/committees/${committee.id}`).send({ code: 'other', revision: committee.revision }).expect(400);
      committee = (await as(quality).patch(`/committees/${committee.id}`).send({ name: { en: 'Quality and safety committee' }, revision: committee.revision }).expect(200)).body;
      expect(committee).toMatchObject({ name: { en: 'Quality and safety committee' }, revision: 2 });
      const page = (await as(member).get(`/committees/${committee.id}`).expect(200)).body;
      expect(page).toMatchObject({ committee: { name: { en: 'Quality and safety committee' } }, escalatedRisks: null });
    });

    it('tells a committee action’s owner, in a client without risk management', async () => {
      let m = (await as(chair).post(`/committees/${committee.id}/meetings`).send({ meetingOn: today }).expect(201)).body;
      m = (await as(chair).put(`/committees/meetings/${m.id}/attendees`).send({ attendees: [{ userId: chair.id, status: 'present' }], revision: m.revision }).expect(200)).body;
      m = (await as(chair).post(`/committees/meetings/${m.id}/items`).send({ title: { en: 'Falls' }, decision: { en: 'Act.' }, revision: m.revision }).expect(201)).body;
      m = (await as(chair).put(`/committees/meetings/${m.id}/items/${m.items[0].id}/actions`).send({ actions: [{ title: { en: 'Review the rota' }, ownerId: member.id, dueOn: shiftDay(today, 10) }], revision: m.revision }).expect(200)).body;
      m = (await as(quality).post(`/committees/meetings/${m.id}/send`).send({ chairId: chair.id, revision: m.revision }).expect(200)).body;
      m = (await as(chair).post(`/committees/meetings/${m.id}/sign`).send({ password, contentHash: m.contentHash }).expect(200)).body;
      const reference = m.items[0].proposedActions[0].action.reference as string;
      const listed = (await as(member).get('/notifications').expect(200)).body.items as { kind: string; action: { reference: string; canOpen: boolean } | null }[];
      expect(listed.find((n) => n.kind === 'action_assigned')).toMatchObject({ action: { reference, canOpen: true } });
      expect((await as(member).get('/notifications/count').expect(200)).body.unread).toBeGreaterThan(0);
    });

    it('is not switched off while a meeting is still open, and is then', async () => {
      const m = (await as(quality).post(`/committees/${committee.id}/meetings`).send({ meetingOn: shiftDay(today, 5) }).expect(201)).body;
      expect((await as(quality).patch(`/committees/${committee.id}`).send({ active: false, revision: committee.revision }).expect(409)).body.code).toBe('committee_in_use');
      await as(quality).post(`/committees/meetings/${m.id}/cancel`).send({ reason: 'Not needed', revision: m.revision }).expect(200);
      committee = (await as(quality).patch(`/committees/${committee.id}`).send({ active: false, revision: committee.revision }).expect(200)).body;
      expect(committee.revision).toBe(3);
      expect((await as(quality).post(`/committees/${committee.id}/meetings`).send({ meetingOn: shiftDay(today, 6) }).expect(409)).body.code).toBe('committee_inactive');
    });
  });

  describe('the theme on the account', () => {
    it('is the person’s own, validated, returned by /auth/me and audited', async () => {
      await http().put('/me/theme').send({ theme: 'dark' }).expect(401);
      expect((await as(reporter).get('/auth/me').expect(200)).body.user.theme).toBe('system');
      await as(reporter).put('/me/theme').send({ theme: 'purple' }).expect(400);
      await as(reporter).put('/me/theme').send({ theme: 'dark', userId: member.id }).expect(400);
      expect((await as(reporter).put('/me/theme').send({ theme: 'dark' }).expect(200)).body).toEqual({ theme: 'dark' });
      expect((await as(reporter).get('/auth/me').expect(200)).body.user.theme).toBe('dark');
      // Another person's is untouched.
      expect((await as(member).get('/auth/me').expect(200)).body.user.theme).toBe('system');
      // The same again changes nothing.
      await as(reporter).put('/me/theme').send({ theme: 'dark' }).expect(200);
      const entries = await bench.owner.db
        .select({ actorId: auditLog.actorId, entityId: auditLog.entityId, changes: auditLog.changes })
        .from(auditLog)
        .where(and(eq(auditLog.tenantId, h.id), eq(auditLog.action, 'user_theme_changed')));
      expect(entries).toEqual([{ actorId: reporter.id, entityId: reporter.id, changes: { theme: { from: 'system', to: 'dark' } } }]);
    });
  });
});
