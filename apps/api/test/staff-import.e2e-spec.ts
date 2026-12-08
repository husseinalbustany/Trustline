import '../src/env.js';
import { randomBytes } from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';
import { auditLog, emailOutbox, roleAssignments, userJobRoles, users, userTokens } from '../src/database/schema.js';
import { DEFAULT_ROUTE, MailRoutes } from '../src/email/mail-routes.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * Staff import (the pilot set-up's staff list): a CSV checked first with
 * each row's problems, then imported all or none, within the plan's user
 * limit, audited per person, invitations emailed only when asked.
 */
describe('staff import', () => {
  const run = randomBytes(4).toString('hex');
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let other: Hospital;
  let reporter: Staff;
  let ward: string;
  let icu: string;
  const WARD = `W${run}`.toUpperCase();
  const ICU = `I${run}`.toUpperCase();
  const JOB = `nurse_${run}`;

  const as = (who: { cookie: string }) => ({
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
  });
  const email = (name: string) => `${name}-${run}@test.invalid`;
  const csv = (rows: string[][], headings = ['name', 'email', 'employee_number', 'unit_code', 'roles', 'job_role']) =>
    [headings, ...rows].map((r) => r.map((c) => `"${c}"`).join(',')).join('\r\n');
  const check = (who: { cookie: string }, text: string) => as(who).post('/staff-imports/check').send({ csv: text });

  beforeAll(async () => {
    bench = await testBench('staffimp', run);
    h = await bench.createHospital('main');
    other = await bench.createHospital('other');
    ward = await bench.createUnit(h, 'department', WARD, null);
    icu = await bench.createUnit(h, 'department', ICU, null);
    reporter = await bench.createStaff(h, 'reporter', { role: 'reporter', orgUnitId: ward });
    await http().post('/job-roles').set('Cookie', h.cookie).send({ code: JOB, name: { en: 'Nurse' } }).expect(201);
  }, 120_000);

  afterAll(() => bench.close());

  it('refuses without a session (401), without users.manage for the whole organization (403), and an invalid body (400)', async () => {
    const text = csv([['A', email('a'), 'E1', WARD, 'reporter', '']]);
    await http().post('/staff-imports/check').send({ csv: text }).expect(401);
    await http().post('/staff-imports').send({ csv: text, listHash: 'a'.repeat(64), sendInvites: false }).expect(401);
    await check(reporter, text).expect(403);
    await as(reporter).post('/staff-imports').send({ csv: text, listHash: 'a'.repeat(64), sendInvites: false }).expect(403);
    await check(h, '').expect(400);
    await as(h).post('/staff-imports/check').send({ csv: text, extra: 1 }).expect(400);
    await as(h).post('/staff-imports').send({ csv: text, listHash: 'a'.repeat(64) }).expect(400);
    expect((await check(h, 'name,email\n"A","b"').expect(400)).body.code).toBe('csv_headings');
    expect((await check(h, csv([])).expect(400)).body.code).toBe('csv_empty');
  });

  it('checks each row, writing nothing: duplicates by email or employee number reported, another hospital’s units and roles unknown', async () => {
    const text = csv([
      ['Ana Example', email('ana'), `E-${run}-1`, WARD, `reporter|department_manager@${ICU}`, JOB],
      ['Taken Email', reporter.email, `E-${run}-2`, WARD, 'reporter', ''],
      ['Twice A', email('twice'), `E-${run}-3`, WARD, 'reporter', ''],
      ['Twice B', email('twice'), `E-${run}-3`, WARD, 'reporter', ''],
      ['', 'not-an-email', '', 'NOWHERE', '', 'no_such_job'],
      ['Admin Try', email('adm'), `E-${run}-4`, WARD, 'administrator@all;external_reviewer', ''],
      ['Bad Place', email('place'), `E-${run}-5`, WARD, 'reporter@NOWHERE', ''],
    ]);
    const body = (await check(h, text).expect(200)).body;
    expect(body).toMatchObject({ total: 7, problems: 6, limit: { max: null, adding: 7, fits: true } });
    const [ana, taken, a, b, empty, admin, place] = body.rows;
    expect(ana).toMatchObject({
      line: 2,
      email: email('ana'),
      unit: { id: ward, code: WARD },
      roles: [
        { code: 'reporter', place: { id: ward } },
        { code: 'department_manager', place: { id: icu } },
      ],
      jobRole: { code: JOB },
      problems: [],
    });
    expect(taken.problems).toEqual(['email_taken']);
    expect(a.problems).toEqual(['email_repeated', 'employee_number_repeated']);
    expect(b.problems).toEqual(['email_repeated', 'employee_number_repeated']);
    expect(empty.problems).toEqual(['name_required', 'email_invalid', 'employee_number_required', 'unknown_unit', 'roles_required', 'unknown_job_role']);
    // The administrator is a whole-organization role the hospital's own administrator may grant; an external reviewer's is never imported.
    expect(admin.problems).toEqual(['role_not_allowed']);
    expect(admin.roles[0]).toMatchObject({ code: 'administrator', place: null });
    expect(place.problems).toEqual(['unknown_role_place']);
    // Nothing was written.
    expect(await bench.owner.db.select({ id: users.id }).from(users).where(eq(users.email, email('ana')))).toHaveLength(0);
    // Another hospital: its units and job role are not this one's.
    const elsewhere = (await check(other, csv([['X', email('x'), `E-${run}-9`, WARD, 'reporter', JOB]])).expect(200)).body;
    expect(elsewhere.rows[0].problems).toEqual(['unknown_unit', 'unknown_job_role']);
  });

  it('imports only what was checked, all or none, never over a row with a problem', async () => {
    const bad = csv([
      ['One', email('one'), `E-${run}-10`, WARD, 'reporter', ''],
      ['Dup', reporter.email, `E-${run}-11`, WARD, 'reporter', ''],
    ]);
    const { listHash } = (await check(h, bad).expect(200)).body;
    const refused = (await as(h).post('/staff-imports').send({ csv: bad, listHash, sendInvites: false }).expect(400)).body;
    expect(refused).toMatchObject({ code: 'import_has_problems', rows: [{ line: 3, problems: ['email_taken'] }] });
    const good = csv([['One', email('one'), `E-${run}-10`, WARD, 'reporter', '']]);
    expect((await as(h).post('/staff-imports').send({ csv: good, listHash, sendInvites: false }).expect(409)).body.code).toBe('list_changed');
    expect(await bench.owner.db.select({ id: users.id }).from(users).where(eq(users.email, email('one')))).toHaveLength(0);
  });

  it('adds invited users with their roles and job role, audited per person, with no link when invitations are not asked for', async () => {
    const text = csv([
      ['Bea Example', email('bea'), `E-${run}-20`, WARD, `reporter|department_manager@${ICU}`, JOB],
      ['Cal Example', email('cal'), `E-${run}-21`, ICU, 'reporter', ''],
    ]);
    const { listHash } = (await check(h, text).expect(200)).body;
    const done = (await as(h).post('/staff-imports').send({ csv: text, listHash, sendInvites: false }).expect(201)).body;
    expect(done).toMatchObject({ listHash, invitations: null, created: [{ line: 2, email: email('bea') }, { line: 3, email: email('cal') }] });
    const ids = done.created.map((c: { id: string }) => c.id);
    const made = await bench.owner.db
      .select({ id: users.id, name: users.name, status: users.status, orgUnitId: users.orgUnitId, employeeNumber: users.employeeNumber, tenantId: users.tenantId })
      .from(users)
      .where(inArray(users.id, ids));
    expect(made.find((u) => u.id === ids[0])).toMatchObject({ name: { en: 'Bea Example' }, status: 'invited', orgUnitId: ward, employeeNumber: `E-${run}-20`, tenantId: h.id });
    const grants = await bench.owner.db.select({ roleId: roleAssignments.roleId, orgUnitId: roleAssignments.orgUnitId }).from(roleAssignments).where(eq(roleAssignments.userId, ids[0]));
    expect(grants).toEqual(expect.arrayContaining([{ roleId: h.roles.reporter, orgUnitId: ward }, { roleId: h.roles.department_manager, orgUnitId: icu }]));
    expect(await bench.owner.db.select({ id: userJobRoles.id }).from(userJobRoles).where(eq(userJobRoles.userId, ids[0]))).toHaveLength(1);
    const audited = await bench.owner.db
      .select({ action: auditLog.action, entityId: auditLog.entityId, actorId: auditLog.actorId })
      .from(auditLog)
      .where(and(eq(auditLog.tenantId, h.id), inArray(auditLog.entityId, ids)));
    expect(audited.filter((a) => a.action === 'user_created').map((a) => a.entityId).sort((x, y) => (x! < y! ? -1 : 1))).toEqual([...ids].sort((x, y) => (x < y ? -1 : 1)));
    expect(audited.filter((a) => a.action === 'user_job_roles_changed').map((a) => a.entityId)).toEqual([ids[0]]);
    expect(audited.every((a) => a.actorId === h.adminId)).toBe(true);
    expect(await bench.owner.db.select({ id: userTokens.id }).from(userTokens).where(inArray(userTokens.userId, ids))).toHaveLength(0);
    // The same file again: everyone is now a duplicate, and nobody is written over.
    const again = (await check(h, text).expect(200)).body;
    expect(again.rows.map((r: { problems: string[] }) => r.problems)).toEqual([
      ['email_taken', 'employee_number_taken'],
      ['email_taken', 'employee_number_taken'],
    ]);
  });

  it('emails each person a first sign-in link when asked, and says how many were sent', async () => {
    const text = csv([['Dee Example', email('dee'), `E-${run}-30`, WARD, 'reporter', '']]);
    const { listHash } = (await check(h, text).expect(200)).body;
    const done = (await as(h).post('/staff-imports').send({ csv: text, listHash, sendInvites: true }).expect(201)).body;
    expect(done.invitations).toEqual({ sent: 1, notSent: [] });
    const id = done.created[0].id;
    const [token] = await bench.owner.db.select({ purpose: userTokens.purpose }).from(userTokens).where(eq(userTokens.userId, id));
    expect(token.purpose).toBe('invitation');
    const mail = await bench.owner.db.select({ subject: emailOutbox.subject, textBody: emailOutbox.textBody }).from(emailOutbox).where(eq(emailOutbox.toAddress, email('dee')));
    expect(mail).toHaveLength(1);
    expect(mail[0].subject).toBe('Invitation to Trustline: set your password');
    expect(mail[0].textBody).toContain('/invite#');
    const [entry] = await bench.owner.db
      .select({ changes: auditLog.changes })
      .from(auditLog)
      .where(and(eq(auditLog.action, 'sign_in_link_created'), eq(auditLog.entityId, id)));
    // Marked as the import's, which the limits of emailed links leave out.
    expect(entry.changes).toEqual({ purpose: 'invitation', byEmail: true, source: 'import' });
  });

  it('does not use up the emailed links of the client’s administrators: after 31 invitations, a reset is still emailed, and 3 to one person at most (security review 47, S1)', async () => {
    // A client of its own, so that no other test's links count here.
    const lim = await bench.createHospital('lim');
    const unit = `L${run}`.toUpperCase();
    const unitId = await bench.createUnit(lim, 'department', unit, null);
    const known = await bench.createStaff(lim, 'known', { role: 'reporter', orgUnitId: unitId });
    const text = csv(Array.from({ length: 31 }, (_, i) => [`Many ${i}`, email(`many-${i}`), `E-${run}-m${i}`, unit, 'reporter', '']));
    const { listHash } = (await check(lim, text).expect(200)).body;
    const done = (await as(lim).post('/staff-imports').send({ csv: text, listHash, sendInvites: true }).expect(201)).body;
    expect(done.invitations).toEqual({ sent: 31, notSent: [] });
    const entries = await bench.owner.db
      .select({ changes: auditLog.changes, actorId: auditLog.actorId })
      .from(auditLog)
      .where(and(eq(auditLog.tenantId, lim.id), eq(auditLog.action, 'sign_in_link_created')));
    // More than the client's 30 an hour, all by the one administrator.
    expect(entries.filter((e) => (e.changes as { source?: string }).source === 'import' && e.actorId === lim.adminId)).toHaveLength(31);

    const ask = (id: string) => as(lim).post(`/users/${id}/invite`).send({ sendByEmail: true });
    // A reset, for someone who has a password: emailed, by the same administrator.
    expect((await ask(known.id).expect(202)).body).toEqual({ byEmail: true, expiresAt: expect.any(String) });
    expect(await bench.owner.db.select({ id: emailOutbox.id }).from(emailOutbox).where(eq(emailOutbox.toAddress, known.email))).toHaveLength(1);
    // The import's own email to a person is not one of their 3 either; the
    // 3 an administrator has emailed them still hold.
    const imported = done.created[0].id as string;
    for (let i = 0; i < 3; i++) await ask(imported).expect(202);
    const refused = await ask(imported).expect(429);
    expect(refused.body).toMatchObject({ code: 'too_many_requests' });
    expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
    // The import's and the three asked for: no fifth.
    expect(await bench.owner.db.select({ id: emailOutbox.id }).from(emailOutbox).where(eq(emailOutbox.toAddress, email('many-0')))).toHaveLength(4);
  }, 120_000);

  it('refuses to email invitations, adding nobody, while the client’s mail service is paused after a refused login (security review of the email worker, finding 11)', async () => {
    const routes = bench.app.get(MailRoutes);
    const text = csv([['Gil Example', email('gil'), `E-${run}-90`, WARD, 'reporter', '']]);
    const { listHash } = (await check(h, text).expect(200)).body;
    routes.pauses.set(DEFAULT_ROUTE, { until: Date.now() + 60_000, reason: 'login', code: 'EAUTH' });
    try {
      expect((await as(h).post('/staff-imports').send({ csv: text, listHash, sendInvites: true }).expect(503)).body).toEqual({ code: 'link_not_sent' });
      expect(await bench.owner.db.select({ id: users.id }).from(users).where(eq(users.email, email('gil')))).toHaveLength(0);
    } finally {
      routes.pauses.clear();
    }
    // Over: sent as before.
    expect((await as(h).post('/staff-imports').send({ csv: text, listHash, sendInvites: true }).expect(201)).body.invitations).toEqual({ sent: 1, notSent: [] });
  });

  it('respects the plan’s named-user limit: says so when checking, and adds nobody beyond it', async () => {
    const small = await bench.createHospital('small');
    const unit = await bench.createUnit(small, 'department', `S${run}`.toUpperCase(), null);
    await http().patch(`/platform/tenants/${small.id}/subscription`).set('Cookie', bench.platform).send({ limitOverrides: { users: 2 } }).expect(200);
    const text = csv([
      ['Eve Example', email('eve'), `E-${run}-40`, `S${run}`.toUpperCase(), 'reporter', ''],
      ['Fay Example', email('fay'), `E-${run}-41`, `S${run}`.toUpperCase(), 'reporter', ''],
    ]);
    const checked = (await check(small, text).expect(200)).body;
    expect(checked.limit).toEqual({ max: 2, used: 1, adding: 2, fits: false });
    const refused = (await as(small).post('/staff-imports').send({ csv: text, listHash: checked.listHash, sendInvites: false }).expect(409)).body;
    expect(refused).toMatchObject({ code: 'limit_reached', limit: 'users', max: 2 });
    expect(await bench.owner.db.select({ id: users.id }).from(users).where(eq(users.orgUnitId, unit))).toHaveLength(0);
  });
  it('security 30, L6: a users.manage-only holder may not grant more than they hold; a unit-scoped one is refused 403', async () => {
    await bench.createRole(h, `usermgr_${run}`, ['users.manage']);
    const manager = await bench.createStaff(h, 'usermgr', { role: `usermgr_${run}`, orgUnitId: null });
    const text = csv([
      ['Gus Example', email('gus'), `E-${run}-50`, WARD, 'administrator@all', ''],
      ['Hal Example', email('hal'), `E-${run}-51`, WARD, 'quality_officer', ''],
      ['Ida Example', email('ida'), `E-${run}-52`, WARD, `usermgr_${run}@ALL`, ''],
    ]);
    const body = (await check(manager, text).expect(200)).body;
    expect(body.rows.map((r: { problems: string[] }) => r.problems)).toEqual([['cannot_grant_higher_access'], ['cannot_grant_higher_access'], []]);
    // `@ALL`, in any case, is the whole organization (decision 6).
    expect(body.rows[2].roles[0].place).toBeNull();
    const scoped = await bench.createStaff(h, 'scopedmgr', { role: `usermgr_${run}`, orgUnitId: ward });
    await check(scoped, text).expect(403);
    await as(scoped).post('/staff-imports').send({ csv: text, listHash: body.listHash, sendInvites: false }).expect(403);
  });

  it('security 30, M1 and L1: one person per employee number and email, even with two imports at once', async () => {
    // By hand: a taken employee number is refused on Add user and on a change.
    const taken = `E-${run}-20`;
    const add = await http()
      .post('/users')
      .set('Cookie', h.cookie)
      .send({ name: { en: 'Copy' }, email: email('copy'), orgUnitId: ward, employeeNumber: taken, roles: [{ roleId: h.roles.reporter, orgUnitId: ward }] })
      .expect(409);
    expect(add.body.code).toBe('employee_number_taken');
    const changed = await http().patch(`/users/${reporter.id}`).set('Cookie', h.cookie).send({ employeeNumber: taken }).expect(409);
    expect(changed.body.code).toBe('employee_number_taken');
    // Two imports of the same people at once: one adds them, the other is refused, never a 500, never a duplicate.
    for (const [label, rowsOf] of [
      ['number', (i: number) => [`Jo ${i}`, email(`jo${i}`), `E-${run}-60`, WARD, 'reporter', '']],
      ['email', (i: number) => [`Kim ${i}`, email('kim'), `E-${run}-7${i}`, WARD, 'reporter', '']],
    ] as const) {
      const files = [csv([[...rowsOf(1)]]), csv([[...rowsOf(2)]])];
      const hashes = await Promise.all(files.map(async (f) => (await check(h, f).expect(200)).body.listHash as string));
      const answers = await Promise.all(files.map((f, i) => as(h).post('/staff-imports').send({ csv: f, listHash: hashes[i], sendInvites: false })));
      const statuses = answers.map((a) => a.status).sort((x, y) => x - y);
      expect(statuses[0], label).toBe(201);
      // Refused as changed since the check, or, if the first had already committed, as a duplicate.
      expect([[409, 'list_changed'], [400, 'import_has_problems']], label).toContainEqual([statuses[1], answers.find((a) => a.status !== 201)!.body.code]);
    }
    expect(await bench.owner.db.select({ id: users.id }).from(users).where(and(eq(users.tenantId, h.id), eq(users.employeeNumber, `E-${run}-60`)))).toHaveLength(1);
    expect(await bench.owner.db.select({ id: users.id }).from(users).where(eq(users.email, email('kim')))).toHaveLength(1);
  });

  it('security 30, L3: at most 100 invitations per import; a larger file is imported without them', async () => {
    const many = csv(Array.from({ length: 101 }, (_, i) => [`Many ${i}`, email(`many${i}`), `M-${run}-${i}`, WARD, 'reporter', '']));
    const checked = (await check(h, many).expect(200)).body;
    expect(checked.maxInvitations).toBe(100);
    const refused = (await as(h).post('/staff-imports').send({ csv: many, listHash: checked.listHash, sendInvites: true }).expect(400)).body;
    expect(refused).toEqual({ code: 'too_many_invitations', limit: 100 });
    expect(await bench.owner.db.select({ id: users.id }).from(users).where(eq(users.email, email('many0')))).toHaveLength(0);
    const done = (await as(h).post('/staff-imports').send({ csv: many, listHash: checked.listHash, sendInvites: false }).expect(201)).body;
    expect(done.created).toHaveLength(101);
    // 101 people made, each with their roles and audit entries, twice
    // checked: more than the default 5 seconds in a full run beside other files.
  }, 60_000);

  it('security 30, decision 6: the unit code ALL is reserved', async () => {
    const refused = await http().post('/org-units').set('Cookie', h.cookie).send({ type: 'department', code: 'ALL', name: { en: 'All' } }).expect(400);
    expect(refused.body.code).toBe('code_reserved');
    await expect(bench.createUnit(h, 'department', 'ALL', null)).rejects.toThrow();
  });
});
