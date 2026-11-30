import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq, sql } from 'drizzle-orm';
import { contentHash } from '../src/approvals/signatures.js';
import { auditLog, emailQueue, notifications, reportPacks, signatures } from '../src/database/schema.js';
import { MeasureSnapshotCheck } from '../src/reports/measure-snapshot.check.js';
import { TenantDb } from '../src/database/tenant-db.service.js';
import { dayOf, shiftDay } from '../src/i18n/time-zones.js';
import { monthOf } from '../src/reports/snapshots.service.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * Committee packs (docs/specs/reports-and-measures.md, step 8): drafted by
 * a holder of `reports.manage` over the scope, commented in the client's
 * languages, sent to the committee's chair with its content fixed and
 * hashed, issued by the chair's signature, then readable to `reports.view`
 * over the scope and printable as a PDF.
 */
describe('committee packs', () => {
  const run = randomBytes(4).toString('hex');
  const password = `hospital-pass-${run}`;
  let bench: TestBench;
  let a: Hospital;
  let b: Hospital;
  let facility: string;
  let dept: string;
  let ward: string;
  let quality: Staff; // prepares, everywhere
  let chair: Staff; // the Approving authority: reports.view, everywhere
  let manager: Staff; // department manager of dept: reports.view and incidents.view there
  let viewer: Staff; // reports.view over dept, no incident permission
  let reporter: Staff; // no reports.view
  let lastMonth: string;
  let thisMonth: string;
  let dir: string;
  let severe: string;
  // The committees packs are presented to, each with its chair role
  // (quality review 4, P1).
  let qualityCommittee: string; // chaired by the Approving authority
  let deptCommittee: string; // chaired by department managers
  let unitCommittee: string; // chaired by those who read reports for a unit
  let noChairCommittee: string;
  let meeting: string;
  const committee = async (h: Hospital, code: string, chairRoleId: string | null) =>
    (
      await bench.owner.db.execute<{ id: string }>(sql`
        insert into committees (tenant_id, code, name, chair_role_id) values (${h.id}, ${code}, ${JSON.stringify({ en: `Committee ${code}` })}::jsonb, ${chairRoleId})
        returning id`)
    ).rows[0].id;
  const http = () => bench.http();
  const get = (who: { cookie: string }, url: string) => http().get(url).set('Cookie', who.cookie);
  const post = (who: { cookie: string }, url: string, body: object = {}) => http().post(url).set('Cookie', who.cookie).send(body);
  const patch = (who: { cookie: string }, url: string, body: object) => http().patch(url).set('Cookie', who.cookie).send(body);
  const audited = (action: string, id: string) =>
    bench.owner.db
      .select({ changes: auditLog.changes, actorId: auditLog.actorId })
      .from(auditLog)
      .where(and(eq(auditLog.tenantId, a.id), eq(auditLog.action, action), eq(auditLog.entityId, id)));
  const report = async (at: string, extra: Record<string, unknown> = {}) =>
    (
      await post(reporter, '/incidents', {
        type: 'incident',
        categoryId: a.categories.equipment,
        orgUnitId: at,
        occurredAt: new Date(Date.now() - 3_600_000).toISOString(),
        description: `Private detail ${run}: a bed rail would not lock.`,
        harmLevel: 'none',
        anonymous: false,
        ...extra,
      }).expect(201)
    ).body as { id: string; reference: string };

  beforeAll(async () => {
    bench = await testBench('pack', run);
    a = await bench.createHospital('a');
    b = await bench.createHospital('b');
    facility = await bench.createUnit(a, 'facility', 'F', null);
    dept = await bench.createUnit(a, 'department', 'D', facility);
    ward = await bench.createUnit(a, 'unit', 'W', dept);
    quality = await bench.createStaff(a, 'quality', { role: 'quality_officer', orgUnitId: null });
    chair = await bench.createStaff(a, 'chair', { role: 'approving_authority', orgUnitId: null });
    manager = await bench.createStaff(a, 'manager', { role: 'department_manager', orgUnitId: dept });
    await bench.createRole(a, 'readsreports', ['reports.view']);
    viewer = await bench.createStaff(a, 'viewer', { role: 'readsreports', orgUnitId: dept });
    reporter = await bench.createStaff(a, 'reporter', { role: 'reporter', orgUnitId: null });
    const zone = (await get(a, '/auth/me').expect(200)).body.tenant.timeZone as string;
    thisMonth = monthOf(dayOf(new Date(), zone));
    lastMonth = monthOf(shiftDay(thisMonth, -1));
    // Last month, in the ward: three reports, one severe; one in the department.
    const at = `${lastMonth.slice(0, 7)}-15T12:00:00Z`;
    const made = [
      await report(ward, { harmLevel: 'severe' }),
      await report(ward),
      await report(ward, { type: 'near_miss' }),
      await report(dept, { harmLevel: 'mild' }),
    ];
    severe = made[0].reference;
    for (const m of made) await bench.owner.db.execute(sql`update incidents set reported_at = ${at}::timestamptz where id = ${m.id}`);
    await http().patch(`/users/${manager.id}`).set('Cookie', a.cookie).send({ orgUnitId: dept }).expect(200);
    // Training due by the end of last month (quality review 4, S1): the
    // reporter (no unit) completed it, the manager (department D) has not.
    const course = (
      await post(quality, '/training/courses', {
        code: `PK-${run}`.toUpperCase().slice(0, 12),
        name: { en: 'Fire safety' },
        delivery: 'online',
        ownerId: quality.id,
        ownerUnitId: null,
        durationMinutes: 20,
        renewalMonths: 12,
        locales: ['en'],
      }).expect(201)
    ).body;
    const draft = (await http().put(`/training/courses/${course.id}/versions/draft`).set('Cookie', quality.cookie).send({ content: [{ heading: null, text: { en: 'Exits.' } }], revision: course.revision }).expect(200)).body;
    await post(quality, `/training/courses/${course.id}/versions/draft/publish`, { retrainingNeeded: false, password, revision: draft.revision }).expect(200);
    // Mandatory for everyone (quality review 5, T4: only mandatory
    // requirements count).
    const line = (await post(quality, '/training/requirements', { courseId: course.id, orgUnitId: null, kind: 'mandatory' }).expect(201)).body;
    await post(quality, '/training/assignments', { courseId: course.id, userIds: [reporter.id, manager.id], dueOn: new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10), reason: 'Annual' }).expect(201);
    await post(reporter, `/training/courses/${course.id}/complete`, { password }).expect(201);
    // As it stood at the end of last month, from the history the figure is
    // worked out from: asked by the requirement 20 days before the month
    // ended, due 10 days before, done by the reporter 5 days before.
    await bench.owner.db.transaction(async (tx) => {
      await tx.execute(sql`set local session_replication_role = replica`);
      const before = `${shiftDay(thisMonth, -20)}T00:00:00Z`;
      const due = shiftDay(thisMonth, -10);
      await tx.execute(sql`update training_requirements set created_at = ${before}::timestamptz where id = ${line.id}`);
      await tx.execute(sql`update users set created_at = ${before}::timestamptz where id in (${reporter.id}, ${manager.id})`);
      await tx.execute(sql`update training_assignments set requirement_id = ${line.id}, reasons = array['requirement'],
        assigned_at = ${before}::timestamptz, due_on = ${due}::date, original_due_on = ${due}::date where course_id = ${course.id}`);
      await tx.execute(sql`update training_assignment_events set at = ${before}::timestamptz,
        to_value = case when kind = 'assigned' then ${due} else to_value end
        where assignment_id in (select id from training_assignments where course_id = ${course.id})`);
      await tx.execute(sql`update training_records set completed_on = ${shiftDay(thisMonth, -5)}::date,
        created_at = ${`${shiftDay(thisMonth, -5)}T12:00:00Z`}::timestamptz where course_id = ${course.id}`);
    });
    dir = await mkdtemp(join(tmpdir(), 'packs-'));
    qualityCommittee = await committee(a, `quality_${run}`, a.roles.approving_authority);
    // A chair role is held for the whole organization (security review 26,
    // item 4): the department's and the unit's chairs hold one of their own.
    await bench.createRole(a, 'deptchair', ['incidents.report']);
    await bench.createRole(a, 'unitchair', ['incidents.report']);
    for (const [who, role] of [[manager, a.roles.deptchair], [viewer, a.roles.unitchair]] as const) {
      await bench.owner.db.execute(sql`insert into role_assignments (tenant_id, user_id, role_id, org_unit_id) values (${a.id}, ${who.id}, ${role}, null)`);
    }
    deptCommittee = await committee(a, `dept_${run}`, a.roles.deptchair);
    unitCommittee = await committee(a, `unit_${run}`, a.roles.unitchair);
    noChairCommittee = await committee(a, `nochair_${run}`, null);
    meeting = `${thisMonth.slice(0, 7)}-05`;
  }, 120_000);

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
    await bench.close();
  });

  const month = () => lastMonth.slice(0, 7);
  let orgPack: { id: string; revision: number; number: string; contentHash: string | null };

  describe('drafting', () => {
    it('refuses without a session, without reports.view or reports.manage, and bad input', async () => {
      await http().get('/reports/packs').expect(401);
      await http().post('/reports/packs').send({ kind: 'monthly_quality', month: month() }).expect(401);
      expect((await get(reporter, '/reports/packs').expect(403)).body).toMatchObject({ code: 'missing_permission', permission: 'reports.view' });
      expect((await post(manager, '/reports/packs', { kind: 'monthly_quality', month: month(), unitId: dept }).expect(403)).body).toMatchObject({
        permission: 'reports.manage',
      });
      for (const body of [
        { kind: 'monthly_quality' },
        { kind: 'weekly', month: month() },
        { kind: 'monthly_quality', month: '2026-13' },
        { kind: 'monthly_quality', month: month(), extra: 1 },
        { kind: 'monthly_quality', month: month(), unitId: 'ward' },
      ]) {
        await post(quality, '/reports/packs', body).expect(400);
      }
      expect((await post(quality, '/reports/packs', { kind: 'monthly_quality', month: thisMonth.slice(0, 7) }).expect(409)).body).toEqual({ code: 'month_not_ended' });
      // Another hospital's unit: as if it were not there.
      const bUnit = await bench.createUnit(b, 'department', 'B', null);
      await post(quality, '/reports/packs', { kind: 'monthly_quality', month: month(), unitId: bUnit }).expect(404);
    });

    it('drafts a pack of the sections its preparer may see, with no free text and no channel', async () => {
      const made = (await post(quality, '/reports/packs', { kind: 'monthly_quality', month: month() }).expect(201)).body;
      expect(made).toMatchObject({ status: 'draft', month: month(), unitId: null, number: expect.stringMatching(/^RPT-\d{4}-\d{5}$/), contentHash: null });
      expect(made.content.sections).toEqual(expect.arrayContaining(['measures', 'incidents', 'documents', 'training']));
      // Who is trained by the month's end, by unit, counts only (quality review 4, S1).
      expect(made.content.training.total).toEqual({ due: 2, completed: 1, overdue: 1, share: 50, expired: 0, expiring: 0 });
      expect(made.content.training.definition).toBe('training.compliance');
      expect(made.content.training.byUnit).toEqual(
        expect.arrayContaining([
          { unitId: dept, due: 1, completed: 0, share: 0, overdue: 1, expired: 0, expiring: 0 },
          { unitId: null, due: 1, completed: 1, share: 100, overdue: 0, expired: 0, expiring: 0 },
        ]),
      );
      expect(made.content.beforeCommittees).toEqual({ risks: [], committees: {} });
      expect(made.content.incidents).toMatchObject({ reported: 4 });
      expect(made.content.incidents.byHarm).toContainEqual({ level: 'severe', count: 1 });
      expect(made.content.incidents.serious).toEqual([expect.objectContaining({ reference: severe, harmLevel: 'severe', orgUnitId: ward })]);
      const text = JSON.stringify(made.content);
      expect(text).not.toContain(`Private detail ${run}`);
      expect(text).not.toMatch(/"channel"|"anonymous"|"named"/);
      expect(await audited('report_pack_created', made.id)).toEqual([
        { actorId: quality.id, changes: expect.objectContaining({ number: made.number, month: month(), unitId: null }) },
      ]);
      // One in preparation per month and scope.
      expect((await post(quality, '/reports/packs', { kind: 'monthly_quality', month: month() }).expect(409)).body).toEqual({ code: 'pack_in_preparation', packId: made.id });
      orgPack = made;
    }, 30_000);

    it('is read by its preparers only while a draft', async () => {
      await get(quality, `/reports/packs/${orgPack.id}`).expect(200);
      await get(chair, `/reports/packs/${orgPack.id}`).expect(404);
      await get(manager, `/reports/packs/${orgPack.id}`).expect(404);
      await get(b, `/reports/packs/${orgPack.id}`).expect(404);
      await get(quality, '/reports/packs/not-an-id').expect(400);
      expect((await get(chair, '/reports/packs').expect(200)).body.items.map((p: { id: string }) => p.id)).not.toContain(orgPack.id);
    });

    it('takes commentary per section in the client’s languages, on its revision', async () => {
      const url = `/reports/packs/${orgPack.id}`;
      await patch(quality, url, { commentary: {}, revision: orgPack.revision }).expect(400);
      await patch(quality, url, { commentary: { measures: { en: 'x' } }, revision: orgPack.revision, extra: 1 }).expect(400);
      await patch(quality, url, { commentary: { elsewhere: { en: 'x' } }, revision: orgPack.revision }).expect(400);
      expect((await patch(quality, url, { commentary: { measures: { ar: 'نص' } }, revision: orgPack.revision }).expect(400)).body).toEqual({
        code: 'language_mismatch',
        field: 'commentary.measures',
      });
      // A reader who does not prepare it: told nothing more than 404 / 403.
      await patch(manager, url, { commentary: { measures: { en: 'x' } }, revision: orgPack.revision }).expect(404);
      const saved = (await patch(quality, url, { commentary: { incidents: { en: 'Falls rose on the ward.\n\nA review is under way.' } }, revision: orgPack.revision }).expect(200)).body;
      expect(saved).toMatchObject({ commentary: { incidents: { en: 'Falls rose on the ward.\n\nA review is under way.' } }, revision: orgPack.revision + 1 });
      expect((await patch(quality, url, { commentary: { measures: { en: 'x' } }, revision: orgPack.revision }).expect(409)).body).toEqual({ code: 'stale_pack' });
      expect(await audited('report_pack_commentary_changed', orgPack.id)).toHaveLength(1);
      const refreshed = (await post(quality, `${url}/refresh`, { revision: saved.revision }).expect(200)).body;
      expect(refreshed).toMatchObject({ revision: saved.revision + 1, commentary: saved.commentary });
      orgPack = refreshed;
    }, 30_000);
  });

  describe('signing', () => {
    it('goes to an eligible chair with its content fixed and hashed', async () => {
      const url = `/reports/packs/${orgPack.id}/submit`;
      const to = (chairId: string | undefined, committeeId = qualityCommittee, meetingOn = meeting) => ({ committeeId, meetingOn, ...(chairId ? { chairId } : {}), revision: orgPack.revision });
      // Presented to a named committee at a meeting after the month (quality review 4, P1).
      await post(quality, url, { chairId: chair.id, revision: orgPack.revision }).expect(400);
      expect((await post(quality, url, to(chair.id, randomUUID())).expect(400)).body).toMatchObject({ code: 'unknown_committee' });
      expect((await post(quality, url, to(chair.id, noChairCommittee)).expect(409)).body).toEqual({ code: 'committee_has_no_chair' });
      expect((await post(quality, url, to(chair.id, qualityCommittee, `${lastMonth.slice(0, 7)}-28`)).expect(400)).body).toMatchObject({ code: 'meeting_before_month_end' });
      // The chair holds the committee's chair role.
      expect((await post(quality, url, to(manager.id)).expect(400)).body).toMatchObject({ code: 'chair_not_eligible' });
      expect((await post(quality, url, to(quality.id)).expect(409)).body).toEqual({ code: 'chair_is_sender' });
      // Nor the one who prepared it, sent on by another (security review 24, L1).
      expect((await post(a, url, to(quality.id)).expect(409)).body).toEqual({ code: 'chair_is_preparer' });
      expect((await post(quality, url, to(reporter.id)).expect(400)).body).toMatchObject({ code: 'chair_not_eligible' });
      // A unit's reader cannot chair the organization's pack.
      await post(quality, url, to(viewer.id, unitCommittee)).expect(400);
      await post(quality, url, to(b.adminId)).expect(400);
      // The committees it may go to, for one who prepares it.
      const committees = (await get(quality, `/reports/packs/${orgPack.id}/committees`).expect(200)).body.committees as { id: string }[];
      expect(committees.map((c) => c.id)).toEqual(expect.arrayContaining([qualityCommittee, deptCommittee]));
      expect(committees.map((c) => c.id)).not.toContain(noChairCommittee);
      await get(manager, `/reports/packs/${orgPack.id}/committees`).expect(404);
      // Who may chair it, for one who prepares it: active staff with reports.view over its scope, the caller left out.
      await http().get(`/reports/packs/${orgPack.id}/chairs`).expect(401);
      await get(manager, `/reports/packs/${orgPack.id}/chairs`).expect(404);
      const chairs = (await get(quality, `/reports/packs/${orgPack.id}/chairs`).expect(200)).body.chairs as { id: string; name: unknown }[];
      expect(chairs).toContainEqual({ id: chair.id, name: { en: chair.name } });
      expect(chairs.map((c) => c.id)).not.toContain(quality.id);
      expect(chairs.map((c) => c.id)).not.toContain(reporter.id);
      expect(chairs.map((c) => c.id)).not.toContain(viewer.id);
      for (const c of chairs) expect(Object.keys(c).sort()).toEqual(['id', 'name']);
      // Its chair role's one holder in reach is the chair, without naming them.
      const onlyChairs = (await get(quality, `/reports/packs/${orgPack.id}/chairs?committeeId=${qualityCommittee}`).expect(200)).body.chairs as { id: string }[];
      expect(onlyChairs.map((c) => c.id)).toEqual([chair.id]);
      const sent = (await post(quality, url, to(undefined)).expect(200)).body;
      expect(sent).toMatchObject({
        status: 'awaiting_signature',
        chair: { id: chair.id },
        committee: { id: qualityCommittee, name: { en: `Committee quality_${run}` } },
        meetingOn: meeting,
        contentHash: expect.stringMatching(/^[0-9a-f]{64}$/),
      });
      // Salted with a secret of the pack's (security review 24, H1): never
      // given out, so no reader can rebuild the fingerprint from what they
      // see; the server can.
      const shown = { committeeId: qualityCommittee, meetingOn: meeting, number: sent.number, kind: 'monthly_quality', month: lastMonth, unitId: null, content: sent.content, commentary: sent.commentary, asAt: new Date(sent.asAt).toISOString() };
      expect(JSON.stringify(sent)).not.toMatch(/salt/i);
      expect(contentHash(shown)).not.toBe(sent.contentHash);
      const [{ salt }] = (await bench.owner.db.execute<{ salt: string }>(sql`select content_salt as salt from report_packs where id = ${orgPack.id}`)).rows;
      expect(salt).toMatch(/^[0-9a-f]{64}$/);
      expect(contentHash({ ...shown, salt })).toBe(sent.contentHash);
      expect(JSON.stringify((await get(quality, '/reports/packs').expect(200)).body)).not.toContain(salt);
      await patch(quality, `/reports/packs/${orgPack.id}`, { commentary: { measures: { en: 'late' } }, revision: sent.revision }).expect(409);
      await post(quality, `/reports/packs/${orgPack.id}/refresh`, { revision: sent.revision }).expect(409);
      // The database keeps what was sent, whoever writes.
      await expect(
        bench.app.get(TenantDb).withTenant(a.id, (tx) => tx.execute(sql`update report_packs set content = '{}'::jsonb where id = ${orgPack.id}`)),
      ).rejects.toThrow();
      // The chair now reads it, and sees it waits for them.
      expect((await get(chair, '/reports/packs').expect(200)).body.items).toContainEqual(expect.objectContaining({ id: orgPack.id, awaitingMe: true }));
      expect((await get(chair, `/reports/packs/${orgPack.id}`).expect(200)).body.may).toEqual({ prepare: false, sendBack: true, sign: true });
      // The chair is told, in the app and by email at once.
      const told = await bench.owner.db.select().from(notifications).where(and(eq(notifications.userId, chair.id), eq(notifications.kind, 'report_pack_to_sign')));
      expect(told).toEqual([expect.objectContaining({ data: expect.objectContaining({ packId: orgPack.id, number: sent.number }) })]);
      expect(await bench.owner.db.select({ category: emailQueue.category }).from(emailQueue).where(eq(emailQueue.notificationId, told[0].id))).toEqual([{ category: 'immediate' }]);
      orgPack = sent;
    });

    it('is signed by the chair alone, with their password, on the hash they were shown', async () => {
      const url = `/reports/packs/${orgPack.id}/sign`;
      await http().post(url).send({ password, contentHash: orgPack.contentHash }).expect(401);
      expect((await post(quality, url, { password, contentHash: orgPack.contentHash }).expect(403)).body).toEqual({ code: 'not_the_chair' });
      await post(manager, url, { password, contentHash: orgPack.contentHash }).expect(404);
      await post(chair, url, { password, contentHash: 'abc' }).expect(400);
      await post(chair, url, { password: `${password}-wrong`, contentHash: orgPack.contentHash }).expect(401);
      expect((await post(chair, url, { password, contentHash: '0'.repeat(64) }).expect(409)).body).toEqual({ code: 'stale_pack' });
      const issued = (await post(chair, url, { password, contentHash: orgPack.contentHash }).expect(200)).body;
      expect(issued).toMatchObject({ status: 'issued', issuedAt: expect.any(String), signature: { meaning: 'pack_reviewed_by_committee', contentHash: orgPack.contentHash } });
      const [stored] = await bench.owner.db.select().from(signatures).where(eq(signatures.id, issued.signature.id));
      expect(stored).toMatchObject({ userId: chair.id, subjectType: 'report_pack', subjectId: orgPack.id, contentHash: orgPack.contentHash });
      expect(await audited('report_pack_issued', orgPack.id)).toEqual([
        { actorId: chair.id, changes: { number: orgPack.number, contentHash: orgPack.contentHash, signatureId: issued.signature.id } },
      ]);
      // Issued, nothing of it changes.
      await post(chair, url, { password, contentHash: orgPack.contentHash }).expect(409);
      await post(quality, `/reports/packs/${orgPack.id}/send-back`, { reason: 'Too late.', revision: issued.revision }).expect(409);
      await expect(
        bench.app.get(TenantDb).withTenant(a.id, (tx) => tx.execute(sql`update report_packs set commentary = '{}'::jsonb where id = ${orgPack.id}`)),
      ).rejects.toThrow();
      orgPack = issued;
    }, 30_000);

    it('is read, issued, by everyone holding reports.view over its scope', async () => {
      await get(chair, `/reports/packs/${orgPack.id}`).expect(200);
      // The organization's pack: not for those who read reports for a unit.
      await get(manager, `/reports/packs/${orgPack.id}`).expect(404);
      await get(reporter, `/reports/packs/${orgPack.id}`).expect(403);
    });
  });

  describe('the committee at signing (security review 26, item 4)', () => {
    it('is still there, active and with a chair role, held for the whole organization', async () => {
      // A chair role held only for a unit makes no chair.
      await bench.createRole(a, 'unitonlychair', ['incidents.report']);
      await bench.owner.db.execute(sql`insert into role_assignments (tenant_id, user_id, role_id, org_unit_id) values (${a.id}, ${reporter.id}, ${a.roles.unitonlychair}, ${dept})`);
      const unitOnly = await committee(a, `unitonly_${run}`, a.roles.unitonlychair);
      const made = (await post(quality, '/reports/packs', { kind: 'monthly_quality', month: '2025-02' }).expect(201)).body;
      expect((await post(quality, `/reports/packs/${made.id}/submit`, { committeeId: unitOnly, meetingOn: meeting, chairId: reporter.id, revision: made.revision }).expect(400)).body).toMatchObject({
        code: 'chair_not_eligible',
      });
      // Sent to a committee that is then switched off, or loses its chair role: not signed.
      const temp = await committee(a, `temp_${run}`, a.roles.approving_authority);
      const sent = (await post(quality, `/reports/packs/${made.id}/submit`, { committeeId: temp, meetingOn: meeting, revision: made.revision }).expect(200)).body;
      const sign = () => post(chair, `/reports/packs/${made.id}/sign`, { password, contentHash: sent.contentHash, noFiguresConfirmed: true });
      await bench.owner.db.execute(sql`update committees set active = false where id = ${temp}`);
      expect((await sign().expect(403)).body).toEqual({ code: 'chair_not_eligible' });
      await bench.owner.db.execute(sql`update committees set active = true, chair_role_id = null where id = ${temp}`);
      expect((await sign().expect(403)).body).toEqual({ code: 'chair_not_eligible' });
      await bench.owner.db.execute(sql`update committees set chair_role_id = ${a.roles.approving_authority} where id = ${temp}`);
      await sign().expect(200);
    }, 60_000);
  });

  describe('a month with no figures (quality review 4, S1)', () => {
    it('is signed only when the chair confirms it', async () => {
      const made = (await post(quality, '/reports/packs', { kind: 'monthly_quality', month: '2025-01' }).expect(201)).body;
      expect(made.noFigures).toBe(true);
      const sent = (await post(quality, `/reports/packs/${made.id}/submit`, { committeeId: qualityCommittee, meetingOn: meeting, revision: made.revision }).expect(200)).body;
      expect((await post(chair, `/reports/packs/${made.id}/sign`, { password, contentHash: sent.contentHash }).expect(409)).body).toEqual({ code: 'no_figures' });
      await post(chair, `/reports/packs/${made.id}/sign`, { password, contentHash: sent.contentHash, noFiguresConfirmed: true }).expect(200);
      // A month with figures is not flagged.
      expect((await get(quality, `/reports/packs/${orgPack.id}`).expect(200)).body.noFigures).toBe(false);
    }, 60_000);
  });

  describe('a unit’s pack', () => {
    it('can be sent back by its chair, and hides small incident cells from a reader without incidents.view', async () => {
      const made = (await post(quality, '/reports/packs', { kind: 'monthly_quality', month: month(), unitId: dept }).expect(201)).body;
      expect(made.content.incidents.reported).toBe(4);
      const sent = (await post(quality, `/reports/packs/${made.id}/submit`, { committeeId: deptCommittee, meetingOn: meeting, chairId: manager.id, revision: made.revision }).expect(200)).body;
      await post(viewer, `/reports/packs/${made.id}/send-back`, { reason: 'x', revision: sent.revision }).expect(404);
      await post(manager, `/reports/packs/${made.id}/send-back`, { reason: '', revision: sent.revision }).expect(400);
      const back = (await post(manager, `/reports/packs/${made.id}/send-back`, { reason: 'Add the ward’s commentary.', revision: sent.revision }).expect(200)).body;
      expect(back).toMatchObject({ status: 'draft', contentHash: null, chair: null });
      expect(await audited('report_pack_sent_back', made.id)).toEqual([{ actorId: manager.id, changes: { number: made.number, reason: 'Add the ward’s commentary.' } }]);
      const again = (await post(quality, `/reports/packs/${made.id}/submit`, { committeeId: deptCommittee, meetingOn: meeting, revision: back.revision }).expect(200)).body;
      await post(manager, `/reports/packs/${made.id}/sign`, { password, contentHash: again.contentHash }).expect(200);
      const told = (await get(manager, `/reports/packs/${made.id}`).expect(200)).body;
      expect(told.content.incidents.byHarm).toContainEqual({ level: 'severe', count: 1 });
      const hidden = (await get(viewer, `/reports/packs/${made.id}`).expect(200)).body;
      // The small-cell rule wins (security review 24, H2): no list of serious
      // events, their count hidden under 5, every small cell hidden with
      // another beside it, and the month's total under 5 hidden too.
      const inc = hidden.content.incidents;
      expect(inc.serious).toBeUndefined();
      expect(inc).toMatchObject({ seriousCount: null, seriousFewerThanFive: true, reported: null, reportedFewerThanFive: true });
      for (const split of [inc.byHarm, inc.byType, inc.topCategories] as { count: number | null; fewerThanFive?: true }[][]) {
        expect(split.every((c) => c.count === null || c.count === 0 || c.count >= 5)).toBe(true);
        const hiddenCells = split.filter((c) => c.fewerThanFive).length;
        expect(hiddenCells === 0 || hiddenCells >= 2 || split.filter((c) => (c.count ?? 1) > 0).length === 1).toBe(true);
      }
      expect(JSON.stringify(hidden.content)).not.toContain(severe);
      // Training too (security review 26, item 5): the department's one
      // assignment due is "fewer than 5", and so is the total that would
      // give it back, for a reader without training rights over it.
      expect(hidden.content.training.byUnit).toEqual([{ unitId: dept, due: null, completed: null, share: null, overdue: null, expired: null, expiring: null, fewerThanFive: true }]);
      expect(hidden.content.training.total).toMatchObject({ due: null, fewerThanFive: true });
      // The department's manager, who keeps its training, sees the counts.
      expect(told.content.training.byUnit).toEqual([{ unitId: dept, due: 1, completed: 0, share: 0, overdue: 1, expired: 0, expiring: 0 }]);
      // Nor can a reader of hidden cells try values against the fingerprint:
      // whatever they put in, without the salt it never matches.
      for (const severeCount of [0, 1, 2, 3, 4]) {
        const tried = { ...told.content, incidents: { ...told.content.incidents, byHarm: told.content.incidents.byHarm.map((c: { level: string; count: number }) => (c.level === 'severe' ? { ...c, count: severeCount } : c)) } };
        expect(contentHash({ number: told.number, kind: 'monthly_quality', month: lastMonth, unitId: dept, content: tried, commentary: told.commentary, asAt: new Date(told.asAt).toISOString() })).not.toBe(hidden.contentHash);
      }
      expect(JSON.stringify(hidden)).not.toMatch(/salt/i);
      expect((await get(viewer, '/reports/packs').expect(200)).body.items.map((p: { id: string }) => p.id)).toEqual([made.id]);
      // The department's hidden cells are hidden in the organization's pack
      // too, for a reader without incident rights (security review 24, M1):
      // else the organization's figure, less nothing, gives them back.
      const orgForChair = (await get(chair, `/reports/packs/${orgPack.id}`).expect(200)).body.content.incidents;
      expect(orgForChair.serious).toBeUndefined();
      expect(orgForChair).toMatchObject({ seriousFewerThanFive: true, reported: null });
      expect(orgForChair.byHarm).toContainEqual({ level: 'severe', count: null, fewerThanFive: true });
      const orgForQuality = (await get(quality, `/reports/packs/${orgPack.id}`).expect(200)).body.content.incidents;
      expect(orgForQuality.serious).toEqual([expect.objectContaining({ reference: severe })]);
    }, 60_000);
  });

  describe('a chair who may no longer read the pack (security review 24, M2)', () => {
    it('neither reads nor signs it', async () => {
      const made = (await post(quality, '/reports/packs', { kind: 'monthly_quality', month: month(), unitId: ward }).expect(201)).body;
      const sent = (await post(quality, `/reports/packs/${made.id}/submit`, { committeeId: unitCommittee, meetingOn: meeting, chairId: viewer.id, revision: made.revision }).expect(200)).body;
      await get(viewer, `/reports/packs/${made.id}`).expect(200);
      await bench.owner.db.execute(sql`delete from role_assignments where user_id = ${viewer.id}`);
      await get(viewer, `/reports/packs/${made.id}`).expect(403);
      await bench.owner.db.execute(sql`
        insert into role_assignments (tenant_id, user_id, role_id, org_unit_id) values (${a.id}, ${viewer.id}, ${a.roles.reporter}, null)`);
      await get(viewer, `/reports/packs/${made.id}`).expect(403);
      await post(viewer, `/reports/packs/${made.id}/sign`, { password, contentHash: sent.contentHash }).expect(403);
      // Given reports.view again, but over another unit only: not the chair any more.
      await bench.owner.db.execute(sql`
        insert into role_assignments (tenant_id, user_id, role_id, org_unit_id) values (${a.id}, ${viewer.id}, ${a.roles.readsreports}, ${facility})`);
      await bench.owner.db.execute(sql`delete from role_assignments where user_id = ${viewer.id} and org_unit_id = ${facility}`);
      const other = await bench.createUnit(a, 'department', 'X', facility);
      await bench.owner.db.execute(sql`
        insert into role_assignments (tenant_id, user_id, role_id, org_unit_id) values (${a.id}, ${viewer.id}, ${a.roles.readsreports}, ${other})`);
      await get(viewer, `/reports/packs/${made.id}`).expect(404);
      await post(viewer, `/reports/packs/${made.id}/sign`, { password, contentHash: sent.contentHash }).expect(404);
      // Back over the department, as before.
      await bench.owner.db.execute(sql`delete from role_assignments where user_id = ${viewer.id}`);
      await bench.owner.db.execute(sql`
        insert into role_assignments (tenant_id, user_id, role_id, org_unit_id) values (${a.id}, ${viewer.id}, ${a.roles.readsreports}, ${dept})`);
      await post(quality, `/reports/packs/${made.id}/send-back`, { reason: 'Chair changed.', revision: sent.revision }).expect(200);
    }, 60_000);
  });

  describe('the draft Trustline makes after the month’s figures', () => {
    it('drafts the organization’s pack once, with every section, tells its preparers, and holds a preparer to their reach', async () => {
      const c = await bench.createHospital('c');
      const cUnit = await bench.createUnit(c, 'department', 'C', null);
      await bench.owner.db.execute(sql`update org_units set created_at = now() - interval '200 days' where tenant_id = ${c.id}`);
      await bench.owner.db.execute(sql`
        insert into module_starts (tenant_id, module, started_on) values (${c.id}, 'incidents', ${lastMonth}::date)
        on conflict (tenant_id, module) do update set started_on = excluded.started_on`);
      expect(cUnit).toBeDefined();
      const check = bench.app.get(MeasureSnapshotCheck);
      await check.run(new Date(), [c.id]);
      const drafts = await bench.owner.db.select().from(reportPacks).where(eq(reportPacks.tenantId, c.id));
      expect(drafts).toEqual([expect.objectContaining({ month: lastMonth, orgUnitId: null, status: 'draft', preparedBy: null })]);
      const draft = drafts[0];
      expect(draft.content.sections).toEqual(expect.arrayContaining(['measures', 'incidents', 'documents']));
      // Once a month.
      await check.run(new Date(), [c.id]);
      expect(await bench.owner.db.select({ id: reportPacks.id }).from(reportPacks).where(eq(reportPacks.tenantId, c.id))).toHaveLength(1);
      // Its preparers are told.
      const told = await bench.owner.db.select().from(notifications).where(and(eq(notifications.userId, c.adminId), eq(notifications.kind, 'report_pack_drafted')));
      expect(told).toEqual([expect.objectContaining({ data: expect.objectContaining({ packId: draft.id, number: draft.number }) })]);
      const [made] = await bench.owner.db.select({ actorId: auditLog.actorId }).from(auditLog).where(and(eq(auditLog.tenantId, c.id), eq(auditLog.action, 'report_pack_created')));
      expect(made).toEqual({ actorId: null });
      // A preparer who sees no incidents reads it without them, and cannot send it on.
      await bench.createRole(c, 'packsonly', ['reports.view', 'reports.manage']);
      const narrow = await bench.createStaff(c, 'narrow', { role: 'packsonly', orgUnitId: null });
      const read = (await get(narrow, `/reports/packs/${draft.id}`).expect(200)).body;
      expect(read.preparedBy).toBeNull();
      expect(read.content.sections).toEqual(['measures']);
      expect(read.content.incidents).toBeUndefined();
      expect(read.content.outOfReach).toEqual(expect.arrayContaining(['incidents', 'documents']));
      const chairOfC = (await get(narrow, `/reports/packs/${draft.id}/chairs`).expect(200)).body.chairs as { id: string }[];
      expect(chairOfC.map((x) => x.id)).toContain(c.adminId);
      expect((await post(narrow, `/reports/packs/${draft.id}/submit`, { committeeId: await committee(c, `c_${run}`, c.roles.administrator), meetingOn: meeting, chairId: c.adminId, revision: read.revision }).expect(409)).body).toMatchObject({
        code: 'section_out_of_reach',
        sections: expect.arrayContaining(['incidents', 'documents']),
      });
      // Commentary only on what one may see, and shown only with it (security review 24, L3).
      expect((await patch(narrow, `/reports/packs/${draft.id}`, { commentary: { incidents: { en: 'x' } }, revision: read.revision }).expect(403)).body).toMatchObject({
        code: 'section_out_of_reach',
      });
      const commented = (await patch(c, `/reports/packs/${draft.id}`, { commentary: { incidents: { en: 'Seen by those who see incidents.' } }, revision: read.revision }).expect(200)).body;
      expect(commented.commentary).toEqual({ incidents: { en: 'Seen by those who see incidents.' } });
      expect((await get(narrow, `/reports/packs/${draft.id}`).expect(200)).body.commentary).toEqual({});
      // The administrator sees it whole.
      expect((await get(c, `/reports/packs/${draft.id}`).expect(200)).body.content.sections).toEqual(draft.content.sections);
    }, 90_000);
  });

  describe('the PDF', () => {
    it('is made of an issued pack only, in one of the client’s languages, and audited', async () => {
      const drafted = (await post(quality, '/reports/packs', { kind: 'monthly_quality', month: shiftDay(lastMonth, -1).slice(0, 7) }).expect(201)).body;
      expect((await get(quality, `/reports/packs/${drafted.id}/pdf`).expect(409)).body).toEqual({ code: 'not_issued' });
      await get(quality, `/reports/packs/${orgPack.id}/pdf?locale=fr`).expect(400);
      await get(quality, `/reports/packs/${orgPack.id}/pdf?other=1`).expect(400);
      await get(manager, `/reports/packs/${orgPack.id}/pdf`).expect(404);
      const res = await get(quality, `/reports/packs/${orgPack.id}/pdf`).buffer(true).parse((r, done) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => done(null, Buffer.concat(chunks)));
      }).expect(200);
      expect(res.headers['content-type']).toBe('application/pdf');
      expect(res.headers['cache-control']).toBe('no-store');
      const file = join(dir, 'pack.pdf');
      await writeFile(file, res.body as Buffer);
      const pages = Number(/Pages:\s+(\d+)/.exec(execFileSync('pdfinfo', [file], { encoding: 'utf8' }))![1]);
      expect(pages).toBeGreaterThanOrEqual(2);
      for (let i = 1; i <= pages; i++) {
        const text = execFileSync('pdftotext', ['-raw', '-f', String(i), '-l', String(i), file, '-'], { encoding: 'utf8' })
          .replace(/[‎‏‪-‮⁦-⁩]/g, '')
          .replace(/\s+/g, ' ');
        expect(`page ${i}: ${text.includes(orgPack.number)}`).toBe(`page ${i}: true`);
        expect(`page ${i}: ${text.includes(`Page ${i} of ${pages}`)}`).toBe(`page ${i}: true`);
        expect(`page ${i}: ${text.includes(orgPack.contentHash!.slice(0, 16))}`).toBe(`page ${i}: true`);
      }
      const all = execFileSync('pdftotext', ['-raw', file, '-'], { encoding: 'utf8' }).replace(/[⁦-⁩]/g, '').replace(/\s+/g, ' ');
      expect(all).toContain('Monthly quality report');
      expect(all).toContain(severe);
      expect(all).toContain('Falls rose on the ward.');
      expect(all).toContain('Training due by the end of the month, by unit');
      expect(all).toContain('Risks before a committee');
      // The committee, its meeting, and what the chair's signature attests.
      expect(all).toContain(`Committee quality_${run}`);
      expect(all).toContain(`Presented to and reviewed by Committee quality_${run}`);
      expect(all).not.toContain('Not set Not set');
      expect(all).not.toContain(`Private detail ${run}`);
      // In Arabic, for a client that works in it: the page right to left, its words Arabic.
      await bench.owner.db.execute(sql`update tenants set locales = array['en', 'ar'] where id = ${a.id}`);
      const arabic = await get(quality, `/reports/packs/${orgPack.id}/pdf?locale=ar`).buffer(true).parse((r, done) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => done(null, Buffer.concat(chunks)));
      }).expect(200);
      await writeFile(join(dir, 'pack-ar.pdf'), arabic.body as Buffer);
      const arText = execFileSync('pdftotext', ['-raw', join(dir, 'pack-ar.pdf'), '-'], { encoding: 'utf8' }).replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '');
      for (const word of ['الشهري', 'الحوادث', 'الصفحة']) expect(arText).toContain(word);
      expect(arText).toContain(orgPack.number);
      expect((await audited('report_pack_pdf_made', orgPack.id)).map((e) => (e.changes as { locale: string }).locale).sort()).toEqual(['ar', 'en']);
      expect((await audited('report_pack_pdf_made', orgPack.id)).filter((e) => (e.changes as { locale: string }).locale === 'en')).toEqual([
        { actorId: quality.id, changes: expect.objectContaining({ number: orgPack.number, locale: 'en', pages, sha256: res.headers['x-content-sha256'] }) },
      ]);
    }, 90_000);
  });
});
