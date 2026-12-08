import '../src/env.js';
import { randomBytes } from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import { auditLog, emailOutbox, notifications, twoFactorRecoveryCodes, users, userTwoFactor } from '../src/database/schema.js';
import { EmailWorker } from '../src/email/email-worker.service.js';
import { COMPULSORY_FOR_EVERYONE } from '../src/email/kinds.js';
import { MAX_FAILED_ATTEMPTS } from '../src/identity/auth.service.js';
import {
  SIGN_IN_FAILURES_PER_ADDRESS,
  SIGN_IN_REQUESTS_PER_ADDRESS,
  SIGN_IN_WINDOW_MINUTES,
  signInLimits,
} from '../src/identity/sign-in-limits.js';
import { ENROL_MINUTES, RESET_LINK_EMAIL_ONLY_HOURS, SESSION_CODE_TRIES } from '../src/identity/two-factor.service.js';
import { codeAt, STEP_SECONDS, stepAt } from '../src/security/totp.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * Two-factor sign-in (docs/specs/two-factor.md): enrolment, the two-step
 * sign-in, replay, the lock, recovery codes, and the reset by another
 * administrator, across two hospitals.
 */
// A test may wait for the next 30-second step to begin (freshStep), up to 9 s.
describe('two-factor sign-in', { timeout: 30_000 }, () => {
  const run = randomBytes(4).toString('hex');
  const password = `hospital-pass-${run}`;
  let bench: TestBench;
  let a: Hospital;
  let b: Hospital;
  const http = () => bench.http();

  const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  function fromBase32(text: string) {
    let bits = 0;
    let value = 0;
    const out: number[] = [];
    for (const char of text) {
      value = (value << 5) | BASE32.indexOf(char);
      bits += 5;
      if (bits >= 8) {
        out.push((value >>> (bits - 8)) & 255);
        bits -= 8;
      }
    }
    return Buffer.from(out);
  }

  /** The code of the step now, or `offset` steps from it. */
  const code = (secret: Buffer, offset = 0) => codeAt(secret, stepAt(new Date()) + offset);

  /**
   * Waits, when the current 30-second step is about to end, for the next to
   * begin: a test that uses several steps then has them all in the window.
   */
  async function freshStep() {
    const into = (Date.now() / 1000) % STEP_SECONDS;
    if (into > STEP_SECONDS - 8) await new Promise((r) => setTimeout(r, (STEP_SECONDS - into + 0.5) * 1000));
  }

  /** Enrols someone from their settings; their secret and recovery codes. */
  async function enrol(person: Staff) {
    const started = await http().post('/auth/two-factor/enrol').set('Cookie', person.cookie).send({ password }).expect(200);
    const secret = fromBase32(started.body.secret);
    const confirmed = await http()
      .post('/auth/two-factor/confirm')
      .set('Cookie', person.cookie)
      .send({ code: code(secret, -1) })
      .expect(200);
    return { secret, recoveryCodes: confirmed.body.recoveryCodes as string[], otpauthUri: started.body.otpauthUri as string };
  }

  const passwordStep = (hospital: Hospital, person: { email: string }) =>
    http().post('/auth/login').send({ org: hospital.slug, email: person.email, password });

  const lastAudit = async (tenantId: string, action: string, entityId: string) => {
    const [row] = await bench.owner.db
      .select({ actorId: auditLog.actorId, changes: auditLog.changes })
      .from(auditLog)
      .where(and(eq(auditLog.tenantId, tenantId), eq(auditLog.action, action), eq(auditLog.entityId, entityId)))
      .orderBy(desc(auditLog.occurredAt))
      .limit(1);
    return row;
  };

  const auditOf = (tenantId: string, entityId: string) =>
    bench.owner.db
      .select({ action: auditLog.action, changes: auditLog.changes })
      .from(auditLog)
      .where(and(eq(auditLog.tenantId, tenantId), eq(auditLog.entityId, entityId)));

  let n = 0;
  const staff = (hospital: Hospital, role = 'tf_plain') => bench.createStaff(hospital, `p${++n}`, { role, orgUnitId: null });

  beforeAll(async () => {
    bench = await testBench('tf', run);
    a = await bench.createHospital('a');
    b = await bench.createHospital('b');
    for (const h of [a, b]) {
      await bench.createRole(h, 'tf_plain', ['reports.view']);
      await bench.createRole(h, 'tf_manager', ['users.manage', 'reports.view']);
      await bench.createRole(h, 'tf_mail_log', ['email.log.view']);
    }
  });

  afterAll(async () => {
    await bench?.close();
  });

  afterEach(() => {
    process.env.TWO_FACTOR_ENFORCEMENT = 'off';
  });

  describe('state and enrolment from settings', () => {
    it('needs a session', async () => {
      await http().get('/auth/two-factor').expect(401);
      await http().post('/auth/two-factor/enrol').send({ password }).expect(401);
      await http().post('/auth/two-factor/confirm').send({ code: '123456' }).expect(401);
      await http().post('/auth/two-factor/recovery-codes').send({ password, code: '123456' }).expect(401);
    });

    it('is optional for staff without administrative permissions, required for those with', async () => {
      const plain = await staff(a);
      const manager = await staff(a, 'tf_manager');
      process.env.TWO_FACTOR_ENFORCEMENT = 'on';
      const mine = await http().get('/auth/two-factor').set('Cookie', plain.cookie).expect(200);
      expect(mine.body).toEqual({ enabled: false, enrolledAt: null, recoveryCodesLeft: 0, required: false });
      const theirs = await http().get('/auth/two-factor').set('Cookie', manager.cookie).expect(200);
      expect(theirs.body.required).toBe(true);
      // Without two-factor, someone optional signs in with the password alone.
      const res = await passwordStep(a, plain).expect(200);
      expect(bench.cookieOf(res)).toContain('=');
    });

    it('is required for whoever reads the sent-email log, as for the audit trail', async () => {
      const reader = await staff(a, 'tf_mail_log');
      process.env.TWO_FACTOR_ENFORCEMENT = 'on';
      expect((await http().get('/auth/two-factor').set('Cookie', reader.cookie).expect(200)).body.required).toBe(true);
      // No session from the password alone: two-factor is set up first.
      const res = await passwordStep(a, reader).expect(200);
      expect(res.body.code).toBe('two_factor_enrolment_required');
      expect(res.get('Set-Cookie')).toBeUndefined();
    });

    it('refuses bad input, a wrong password and a wrong code', async () => {
      const person = await staff(a);
      await http().post('/auth/two-factor/enrol').set('Cookie', person.cookie).send({}).expect(400);
      await http().post('/auth/two-factor/enrol').set('Cookie', person.cookie).send({ password, extra: 1 }).expect(400);
      const wrong = await http().post('/auth/two-factor/enrol').set('Cookie', person.cookie).send({ password: 'not-it' }).expect(401);
      expect(wrong.body.code).toBe('wrong_password');
      await http().post('/auth/two-factor/confirm').set('Cookie', person.cookie).send({ code: 'abc' }).expect(400);
      const none = await http().post('/auth/two-factor/confirm').set('Cookie', person.cookie).send({ code: '123456' }).expect(409);
      expect(none.body.code).toBe('no_enrolment');
      const started = await http().post('/auth/two-factor/enrol').set('Cookie', person.cookie).send({ password }).expect(200);
      const secret = fromBase32(started.body.secret);
      const right = code(secret);
      const bad = await http()
        .post('/auth/two-factor/confirm')
        .set('Cookie', person.cookie)
        .send({ code: right === '000000' ? '111111' : '000000' })
        .expect(400);
      expect(bad.body.code).toBe('two_factor_wrong_code');
    });

    it('turns on with the first code, gives ten recovery codes once, and keeps no secret readable', async () => {
      await freshStep();
      const person = await staff(a);
      const { secret, recoveryCodes, otpauthUri } = await enrol(person);
      expect(otpauthUri).toMatch(/^otpauth:\/\/totp\/Trustline:/);
      expect(recoveryCodes).toHaveLength(10);
      expect(new Set(recoveryCodes).size).toBe(10);
      const state = await http().get('/auth/two-factor').set('Cookie', person.cookie).expect(200);
      expect(state.body).toMatchObject({ enabled: true, recoveryCodesLeft: 10 });
      const again = await http().post('/auth/two-factor/enrol').set('Cookie', person.cookie).send({ password }).expect(409);
      expect(again.body.code).toBe('two_factor_enabled');

      // At rest: the secret encrypted, the codes hashed.
      const [row] = await bench.owner.db.select().from(userTwoFactor).where(eq(userTwoFactor.userId, person.id));
      expect(row.secretEncrypted).toMatch(/^v1\./);
      expect(row.secretEncrypted).not.toContain(new URL(otpauthUri).searchParams.get('secret')!);
      const stored = await bench.owner.db
        .select({ codeHash: twoFactorRecoveryCodes.codeHash })
        .from(twoFactorRecoveryCodes)
        .where(eq(twoFactorRecoveryCodes.userId, person.id));
      expect(stored).toHaveLength(10);
      for (const c of recoveryCodes) expect(stored.map((s) => s.codeHash)).not.toContain(c);

      // Audited, without the secret or a code.
      const entry = await lastAudit(a.id, 'two_factor_enrolled', person.id);
      expect(entry.changes).toEqual({ during: 'settings' });
      const trail = JSON.stringify(await auditOf(a.id, person.id));
      expect(trail).not.toContain(secret.toString('hex'));
      expect(trail).not.toContain(new URL(otpauthUri).searchParams.get('secret')!);
      for (const c of recoveryCodes) expect(trail).not.toContain(c);
    });
  });

  describe('turning it on ends the other sessions (security review 46, S2)', () => {
    it('keeps the session it was turned on in, and ends every other one of the person, and nobody else\'s', async () => {
      await freshStep();
      const person = await staff(a);
      const colleague = await staff(a);
      // A second session of theirs, opened with the password alone.
      const other = bench.cookieOf(await passwordStep(a, person).expect(200));
      await http().get('/auth/me').set('Cookie', other).expect(200);
      // A wrong first code turns nothing on and ends nothing.
      const started = await http().post('/auth/two-factor/enrol').set('Cookie', person.cookie).send({ password }).expect(200);
      const secret = fromBase32(started.body.secret);
      const right = [code(secret, -1), code(secret), code(secret, 1)];
      const wrong = ['000000', '111111', '222222', '333333'].find((c) => !right.includes(c))!;
      await http().post('/auth/two-factor/confirm').set('Cookie', person.cookie).send({ code: wrong }).expect(400);
      await http().get('/auth/me').set('Cookie', other).expect(200);
      await http().post('/auth/two-factor/confirm').set('Cookie', person.cookie).send({ code: code(secret) }).expect(200);
      await http().get('/auth/me').set('Cookie', other).expect(401);
      await http().get('/auth/me').set('Cookie', person.cookie).expect(200);
      await http().get('/auth/me').set('Cookie', colleague.cookie).expect(200);
    });
  });

  describe('a change that newly requires two-factor ends the sessions (security review 46, S1)', () => {
    const giveRoles = (cookie: string, userId: string, hospital: Hospital, codes: string[]) =>
      http().put(`/users/${userId}/roles`).set('Cookie', cookie).send({ roles: codes.map((c) => ({ roleId: hospital.roles[c], orgUnitId: null })) });
    const ended = (userId: string) => lastAudit(a.id, 'two_factor_required_sessions_ended', userId);

    it('needs a session, the permission, valid input and a person of this hospital, and ends nothing otherwise', async () => {
      const person = await staff(a);
      const plain = await staff(a);
      process.env.TWO_FACTOR_ENFORCEMENT = 'on';
      await http().put(`/users/${person.id}/roles`).send({ roles: [{ roleId: a.roles.tf_manager, orgUnitId: null }] }).expect(401);
      await giveRoles(plain.cookie, person.id, a, ['tf_manager']).expect(403);
      await http().put(`/users/${person.id}/roles`).set('Cookie', a.cookie).send({ roles: 'tf_manager' }).expect(400);
      // Hospital B's administrator, with B's own role: not found there.
      await giveRoles(b.cookie, person.id, b, ['tf_manager']).expect(404);
      await http().get('/auth/me').set('Cookie', person.cookie).expect(200);
      expect(await ended(person.id)).toBeUndefined();
    });

    it('signs out someone given a role that requires it, who has not set it up, and asks them to set it up next', async () => {
      const person = await staff(a);
      const second = bench.cookieOf(await passwordStep(a, person).expect(200));
      const bystander = await staff(a);
      process.env.TWO_FACTOR_ENFORCEMENT = 'on';
      // A role that does not require it changes nothing.
      await giveRoles(a.cookie, person.id, a, ['tf_plain']).expect(200);
      await http().get('/auth/me').set('Cookie', person.cookie).expect(200);
      expect(await ended(person.id)).toBeUndefined();
      await giveRoles(a.cookie, person.id, a, ['tf_plain', 'tf_manager']).expect(200);
      await http().get('/auth/me').set('Cookie', person.cookie).expect(401);
      await http().get('/auth/me').set('Cookie', second).expect(401);
      await http().get('/auth/me').set('Cookie', bystander.cookie).expect(200);
      expect(await ended(person.id)).toEqual({ actorId: a.adminId, changes: null });
      expect(await ended(bystander.id)).toBeUndefined();
      const next = await passwordStep(a, person).expect(200);
      expect(next.body.code).toBe('two_factor_enrolment_required');
      expect(next.get('Set-Cookie')).toBeUndefined();
    });

    it('leaves alone someone who has set it up, and someone who already had to', async () => {
      await freshStep();
      const enrolled = await staff(a);
      await enrol(enrolled);
      // Signed in with a password alone while it was not enforced, already holding such a role.
      const already = await staff(a, 'tf_manager');
      process.env.TWO_FACTOR_ENFORCEMENT = 'on';
      await giveRoles(a.cookie, enrolled.id, a, ['tf_manager']).expect(200);
      await http().get('/auth/me').set('Cookie', enrolled.cookie).expect(200);
      expect(await ended(enrolled.id)).toBeUndefined();
      await giveRoles(a.cookie, already.id, a, ['tf_manager', 'tf_mail_log']).expect(200);
      await http().get('/auth/me').set('Cookie', already.cookie).expect(200);
      expect(await ended(already.id)).toBeUndefined();
    });

    it('signs out the holders of a role that is given a permission requiring it, and only those who have not set it up', async () => {
      await freshStep();
      const role = `tf_grows_${++n}`;
      await bench.createRole(a, role, ['reports.view']);
      await bench.createRole(b, role, ['reports.view']);
      const holder = await staff(a, role);
      const enrolledHolder = await staff(a, role);
      await enrol(enrolledHolder);
      const notHolder = await staff(a);
      const elsewhere = await staff(b, role);
      const widen = (cookie: string, hospital: Hospital, permissions: string[]) =>
        http().patch(`/roles/${hospital.roles[role]}`).set('Cookie', cookie).send({ permissions });
      process.env.TWO_FACTOR_ENFORCEMENT = 'on';
      await http().patch(`/roles/${a.roles[role]}`).send({ permissions: ['reports.view', 'audit.view'] }).expect(401);
      await widen(notHolder.cookie, a, ['reports.view', 'audit.view']).expect(403);
      await widen(a.cookie, a, ['reports.view', 'not.a.permission']).expect(400);
      // Hospital A's role, asked of hospital B: not found there.
      await http().patch(`/roles/${a.roles[role]}`).set('Cookie', b.cookie).send({ permissions: ['reports.view', 'audit.view'] }).expect(404);
      await http().get('/auth/me').set('Cookie', holder.cookie).expect(200);
      // A permission that does not require it ends nothing.
      await widen(a.cookie, a, ['reports.view', 'incidents.report']).expect(200);
      await http().get('/auth/me').set('Cookie', holder.cookie).expect(200);
      await widen(a.cookie, a, ['reports.view', 'audit.view']).expect(200);
      await http().get('/auth/me').set('Cookie', holder.cookie).expect(401);
      await http().get('/auth/me').set('Cookie', enrolledHolder.cookie).expect(200);
      await http().get('/auth/me').set('Cookie', notHolder.cookie).expect(200);
      await http().get('/auth/me').set('Cookie', elsewhere.cookie).expect(200);
      expect(await ended(holder.id)).toEqual({ actorId: a.adminId, changes: null });
      expect(await ended(enrolledHolder.id)).toBeUndefined();
      expect(await lastAudit(b.id, 'two_factor_required_sessions_ended', elsewhere.id)).toBeUndefined();
      expect((await passwordStep(a, holder).expect(200)).body.code).toBe('two_factor_enrolment_required');
    });
  });

  describe('signing in with two-factor', () => {
    it('asks for a code after the password, opens the session on a right one, and refuses a replay', async () => {
      await freshStep();
      const person = await staff(a);
      const { secret } = await enrol(person); // uses step -1
      const first = await passwordStep(a, person).expect(200);
      expect(first.body.code).toBe('two_factor_required');
      expect(first.get('Set-Cookie')).toBeUndefined();
      const used = code(secret);
      const ok = await http().post('/auth/login/two-factor').send({ org: a.slug, challenge: first.body.challenge, code: used }).expect(200);
      expect(bench.cookieOf(ok)).toContain('=');
      expect((await lastAudit(a.id, 'sign_in', person.id)).changes).toMatchObject({ secondFactor: 'totp' });
      // The challenge is used up, and the same code refused on a new one.
      await http().post('/auth/login/two-factor').send({ org: a.slug, challenge: first.body.challenge, code: used }).expect(401);
      const second = await passwordStep(a, person).expect(200);
      const replay = await http().post('/auth/login/two-factor').send({ org: a.slug, challenge: second.body.challenge, code: used }).expect(401);
      expect(replay.body.code).toBe('two_factor_failed');
      // An earlier step than the last one used is refused too.
      await http().post('/auth/login/two-factor').send({ org: a.slug, challenge: second.body.challenge, code: code(secret, -1) }).expect(401);
      // The next step is still accepted (one step of drift).
      await http().post('/auth/login/two-factor').send({ org: a.slug, challenge: second.body.challenge, code: code(secret, 1) }).expect(200);
    });

    it('refuses bad input, and a challenge in another hospital', async () => {
      await freshStep();
      const person = await staff(a);
      const { secret } = await enrol(person);
      const first = await passwordStep(a, person).expect(200);
      await http().post('/auth/login/two-factor').send({ org: a.slug, challenge: first.body.challenge }).expect(400);
      await http().post('/auth/login/two-factor').send({ org: a.slug, challenge: first.body.challenge, code: '12;--' }).expect(400);
      await http()
        .post('/auth/login/two-factor')
        .send({ org: a.slug, challenge: first.body.challenge, code: code(secret), extra: true })
        .expect(400);
      // Hospital A's challenge, given to hospital B: not found there.
      await http().post('/auth/login/two-factor').send({ org: b.slug, challenge: first.body.challenge, code: code(secret) }).expect(401);
      // And still good in A: B's refusal touched nothing of A's.
      await http().post('/auth/login/two-factor').send({ org: a.slug, challenge: first.body.challenge, code: code(secret) }).expect(200);
    });

    it('takes a recovery code once, and says how many are left', async () => {
      await freshStep();
      const person = await staff(a);
      const { recoveryCodes } = await enrol(person);
      const first = await passwordStep(a, person).expect(200);
      const typed = recoveryCodes[0].toUpperCase().replace(/-/g, ' ');
      const ok = await http().post('/auth/login/two-factor').send({ org: a.slug, challenge: first.body.challenge, code: typed }).expect(200);
      expect(ok.body.recoveryCodesLeft).toBe(9);
      expect((await lastAudit(a.id, 'sign_in', person.id)).changes).toMatchObject({ secondFactor: 'recovery_code' });
      const used = await lastAudit(a.id, 'two_factor_recovery_code_used', person.id);
      expect(used.changes).toEqual({ codesLeft: 9 });
      const second = await passwordStep(a, person).expect(200);
      await http().post('/auth/login/two-factor').send({ org: a.slug, challenge: second.body.challenge, code: recoveryCodes[0] }).expect(401);
      // Another person's code is not theirs.
      const other = await staff(a);
      const { recoveryCodes: otherCodes } = await enrol(other);
      await http().post('/auth/login/two-factor').send({ org: a.slug, challenge: second.body.challenge, code: otherCodes[0] }).expect(401);
      expect(JSON.stringify(await auditOf(a.id, person.id))).not.toContain(recoveryCodes[0]);
    });

    it('locks the account after repeated wrong codes, as wrong passwords do', async () => {
      await freshStep();
      const person = await staff(a);
      const { secret } = await enrol(person);
      const right = code(secret);
      const wrong = right === '000000' ? '111111' : '000000';
      const first = await passwordStep(a, person).expect(200);
      for (let i = 0; i < MAX_FAILED_ATTEMPTS; i++) {
        await http().post('/auth/login/two-factor').send({ org: a.slug, challenge: first.body.challenge, code: wrong }).expect(401);
      }
      const [row] = await bench.owner.db.select({ lockedUntil: users.lockedUntil }).from(users).where(eq(users.id, person.id));
      expect(row.lockedUntil!.getTime()).toBeGreaterThan(Date.now());
      const failed = await lastAudit(a.id, 'sign_in_failed', person.id);
      expect(failed.changes).toMatchObject({ reason: 'wrong_two_factor_code' });
      // The challenge is used up, and the password alone is refused while locked.
      await http().post('/auth/login/two-factor').send({ org: a.slug, challenge: first.body.challenge, code: right }).expect(401);
      await passwordStep(a, person).expect(401);
    });

    it('does not count a right password back to no failures before the code', async () => {
      await freshStep();
      const person = await staff(a);
      const { secret } = await enrol(person);
      const wrong = code(secret) === '000000' ? '111111' : '000000';
      // Wrong codes on successive challenges, each after the right password.
      for (let i = 0; i < MAX_FAILED_ATTEMPTS; i++) {
        const step = await passwordStep(a, person).expect(200);
        await http().post('/auth/login/two-factor').send({ org: a.slug, challenge: step.body.challenge, code: wrong }).expect(401);
      }
      await passwordStep(a, person).expect(401);
    });
  });

  describe('enrolment required at sign-in', () => {
    it('makes an administrator set up two-factor before any session, then asks for it each time', async () => {
      await freshStep();
      const manager = await staff(a, 'tf_manager');
      process.env.TWO_FACTOR_ENFORCEMENT = 'on';
      const first = await passwordStep(a, manager).expect(200);
      expect(first.body.code).toBe('two_factor_enrolment_required');
      expect(first.get('Set-Cookie')).toBeUndefined();
      // Not a challenge for a code: there is no secret yet.
      await http().post('/auth/login/two-factor').send({ org: a.slug, challenge: first.body.challenge, code: '123456' }).expect(401);
      const again = await passwordStep(a, manager).expect(200);
      const challenge = again.body.challenge as string;
      await http().post('/auth/login/two-factor/enrol').send({ org: a.slug }).expect(400);
      await http().post('/auth/login/two-factor/enrol').send({ org: b.slug, challenge }).expect(401);
      const started = await http().post('/auth/login/two-factor/enrol').send({ org: a.slug, challenge }).expect(200);
      const secret = fromBase32(started.body.secret);
      await http().post('/auth/login/two-factor/enrol/confirm').send({ org: a.slug, challenge, code: 'abcdef' }).expect(400);
      const wrong = code(secret, -1) === '000000' ? '111111' : '000000';
      await http().post('/auth/login/two-factor/enrol/confirm').send({ org: a.slug, challenge, code: wrong }).expect(401);
      const done = await http()
        .post('/auth/login/two-factor/enrol/confirm')
        .send({ org: a.slug, challenge, code: code(secret, -1) })
        .expect(200);
      expect(done.body.recoveryCodes).toHaveLength(10);
      expect(bench.cookieOf(done)).toContain('=');
      expect((await lastAudit(a.id, 'two_factor_enrolled', manager.id)).changes).toEqual({ during: 'sign_in' });
      const next = await passwordStep(a, manager).expect(200);
      expect(next.body.code).toBe('two_factor_required');
      await http().post('/auth/login/two-factor').send({ org: a.slug, challenge: next.body.challenge, code: code(secret) }).expect(200);
    });
  });

  describe('new recovery codes', () => {
    it('needs the password and a code from the authenticator, and voids the old ones', async () => {
      await freshStep();
      const person = await staff(a);
      const unenrolled = await staff(a);
      const notOn = await http()
        .post('/auth/two-factor/recovery-codes')
        .set('Cookie', unenrolled.cookie)
        .send({ password, code: '123456' })
        .expect(409);
      expect(notOn.body.code).toBe('two_factor_not_enabled');
      const { secret, recoveryCodes } = await enrol(person);
      await http().post('/auth/two-factor/recovery-codes').set('Cookie', person.cookie).send({ password }).expect(400);
      await http().post('/auth/two-factor/recovery-codes').set('Cookie', person.cookie).send({ password: 'nope', code: code(secret) }).expect(401);
      const renewed = await http()
        .post('/auth/two-factor/recovery-codes')
        .set('Cookie', person.cookie)
        .send({ password, code: code(secret) })
        .expect(200);
      expect(renewed.body.recoveryCodes).toHaveLength(10);
      expect(await lastAudit(a.id, 'two_factor_recovery_codes_renewed', person.id)).toBeDefined();
      const step = await passwordStep(a, person).expect(200);
      await http().post('/auth/login/two-factor').send({ org: a.slug, challenge: step.body.challenge, code: recoveryCodes[1] }).expect(401);
      await http().post('/auth/login/two-factor').send({ org: a.slug, challenge: step.body.challenge, code: renewed.body.recoveryCodes[0] }).expect(200);
    });
  });

  describe('wrong codes for new recovery codes (security review 46, M1)', () => {
    const renew = (cookie: string, typed: string) =>
      http().post('/auth/two-factor/recovery-codes').set('Cookie', cookie).send({ password, code: typed });
    /** A code that is none of the three the secret answers now. */
    const wrongFor = (secret: Buffer) => {
      const right = [code(secret, -1), code(secret), code(secret, 1)];
      return ['000000', '111111', '222222', '333333'].find((c) => !right.includes(c))!;
    };

    it('locks after five, whatever the right password before each, ends the session they came from, and then refuses the right code', async () => {
      await freshStep();
      const person = await staff(a);
      const { secret } = await enrol(person); // uses step -1
      for (let i = 0; i < SESSION_CODE_TRIES - 1; i++) {
        const wrong = await renew(person.cookie, wrongFor(secret)).expect(400);
        expect(wrong.body.code).toBe('two_factor_wrong_code');
      }
      // The right password each time set the account's own count back: these are counted apart.
      const [account] = await bench.owner.db.select({ failedAttempts: users.failedAttempts, lockedUntil: users.lockedUntil }).from(users).where(eq(users.id, person.id));
      expect(account).toEqual({ failedAttempts: 0, lockedUntil: null });
      const [counted] = await bench.owner.db.select({ failedAttempts: userTwoFactor.failedAttempts }).from(userTwoFactor).where(eq(userTwoFactor.userId, person.id));
      expect(counted.failedAttempts).toBe(SESSION_CODE_TRIES - 1);
      // The fifth locks it, and ends the session the guesses came from.
      const fifth = await renew(person.cookie, wrongFor(secret)).expect(403);
      expect(fifth.body.code).toBe('two_factor_locked');
      await http().get('/auth/me').set('Cookie', person.cookie).expect(401);
      await renew(person.cookie, wrongFor(secret)).expect(401);
      const entry = await lastAudit(a.id, 'two_factor_locked', person.id);
      expect(entry).toEqual({ actorId: person.id, changes: { failures: SESSION_CODE_TRIES, purpose: 'two_factor_recovery_codes' } });
      const [row] = await bench.owner.db.select({ lockedUntil: userTwoFactor.lockedUntil }).from(userTwoFactor).where(eq(userTwoFactor.userId, person.id));
      expect(row.lockedUntil!.getTime()).toBeGreaterThan(Date.now() + 14 * 60_000);
      // Signing in is not what was locked: a new session, with the code.
      const step = await passwordStep(a, person).expect(200);
      const cookie = bench.cookieOf(await http().post('/auth/login/two-factor').send({ org: a.slug, challenge: step.body.challenge, code: code(secret) }).expect(200));
      // A sixth wrong code there, then the right one: both refused while locked.
      expect((await renew(cookie, wrongFor(secret)).expect(403)).body.code).toBe('two_factor_locked');
      expect((await renew(cookie, code(secret, 1)).expect(403)).body.code).toBe('two_factor_locked');
      // Nothing was made, and the session that only met the lock is kept.
      expect(await lastAudit(a.id, 'two_factor_recovery_codes_renewed', person.id)).toBeUndefined();
      await http().get('/auth/me').set('Cookie', cookie).expect(200);
      // Once the lock has passed, the right code makes them, and the count starts again.
      await bench.owner.db.update(userTwoFactor).set({ lockedUntil: new Date(Date.now() - 1_000) }).where(eq(userTwoFactor.userId, person.id));
      const renewed = await renew(cookie, code(secret, 1)).expect(200);
      expect(renewed.body.recoveryCodes).toHaveLength(10);
      const [after] = await bench.owner.db.select({ failedAttempts: userTwoFactor.failedAttempts, lockedUntil: userTwoFactor.lockedUntil }).from(userTwoFactor).where(eq(userTwoFactor.userId, person.id));
      expect(after).toEqual({ failedAttempts: 0, lockedUntil: null });
    });

    it('counts nothing against another hospital\'s person, and a right code sets the count back', async () => {
      await freshStep();
      const person = await staff(a);
      const other = await staff(b);
      const { secret } = await enrol(person);
      await enrol(other);
      await renew(person.cookie, wrongFor(secret)).expect(400);
      await renew(person.cookie, wrongFor(secret)).expect(400);
      const [theirs] = await bench.owner.db.select({ failedAttempts: userTwoFactor.failedAttempts }).from(userTwoFactor).where(eq(userTwoFactor.userId, other.id));
      expect(theirs.failedAttempts).toBe(0);
      await renew(person.cookie, code(secret)).expect(200);
      const [mine] = await bench.owner.db.select({ failedAttempts: userTwoFactor.failedAttempts }).from(userTwoFactor).where(eq(userTwoFactor.userId, person.id));
      expect(mine.failedAttempts).toBe(0);
    });
  });

  describe('the user list', () => {
    it('says who has two-factor on, and nothing of the secret', async () => {
      await freshStep();
      const on = await staff(a);
      const off = await staff(a);
      await enrol(on);
      const list = await http().get('/users').set('Cookie', a.cookie).expect(200);
      const find = (id: string) => list.body.find((u: { id: string }) => u.id === id);
      expect(find(on.id).twoFactorEnabled).toBe(true);
      expect(find(off.id).twoFactorEnabled).toBe(false);
      expect(JSON.stringify(list.body)).not.toMatch(/secret|recovery/i);
      const one = await http().get(`/users/${on.id}`).set('Cookie', a.cookie).expect(200);
      expect(one.body.twoFactorEnabled).toBe(true);
    });
  });

  describe('forgot password (security review 40)', () => {
    const tokenFor = async (email: string) => {
      let token: string | undefined;
      await expect
        .poll(async () => {
          const [mail] = await bench.owner.db
            .select({ text: emailOutbox.textBody })
            .from(emailOutbox)
            .where(and(eq(emailOutbox.tenantId, a.id), eq(emailOutbox.toAddress, email)))
            .orderBy(desc(emailOutbox.createdAt))
            .limit(1);
          token = mail ? /token=([A-Za-z0-9_-]+)/.exec(mail.text ?? '')?.[1] : undefined;
          return token;
        }, { timeout: 5_000 })
        .toBeDefined();
      return token!;
    };
    const forgot = (email: string) => http().post('/auth/password/forgot').send({ org: a.slug, email }).expect(202);
    const accept = (body: Record<string, unknown>) => http().post('/auth/invite/accept').send({ org: a.slug, ...body });

    it('sends no link to someone who must use two-factor and has not set it up, and records why', async () => {
      const manager = await staff(a, 'tf_manager');
      process.env.TWO_FACTOR_ENFORCEMENT = 'on';
      const res = await forgot(manager.email);
      expect(res.body).toEqual({ ok: true });
      await new Promise((r) => setTimeout(r, 500));
      const mails = await bench.owner.db
        .select({ id: emailOutbox.id })
        .from(emailOutbox)
        .where(and(eq(emailOutbox.tenantId, a.id), eq(emailOutbox.toAddress, manager.email)));
      expect(mails).toHaveLength(0);
      const entry = await lastAudit(a.id, 'password_reset_requested', manager.id);
      expect(entry.changes).toEqual({ sent: false, reason: 'two_factor_not_enrolled' });
    });

    it('asks for a code to set the password, keeps the link on a missing or wrong one, and leaves two-factor as it was', async () => {
      await freshStep();
      const person = await staff(a);
      const { secret, recoveryCodes } = await enrol(person); // step -1
      const [before] = await bench.owner.db.select().from(userTwoFactor).where(eq(userTwoFactor.userId, person.id));
      await forgot(person.email);
      const token = await tokenFor(person.email);
      const checked = await http().post('/auth/invite/check').send({ org: a.slug, token }).expect(200);
      expect(checked.body.secondFactor).toBe(true);
      const fresh = `tf-new-${run}-password`;
      const missing = await accept({ token, password: fresh }).expect(401);
      expect(missing.body.code).toBe('two_factor_code_required');
      const wrongCode = code(secret) === '000000' ? '111111' : '000000';
      const wrong = await accept({ token, password: fresh, code: wrongCode }).expect(401);
      expect(wrong.body.code).toBe('two_factor_failed');
      expect((await lastAudit(a.id, 'sign_in_failed', person.id)).changes).toMatchObject({ reason: 'wrong_two_factor_code' });
      // The old password still works: nothing was set.
      const pending = await passwordStep(a, person).expect(200);
      expect(pending.body.code).toBe('two_factor_required');
      // With the code, set; the person is not signed in.
      const done = await accept({ token, password: fresh, code: code(secret) }).expect(204);
      expect(done.get('Set-Cookie')).toBeUndefined();
      // The sign-in that was waiting for its code is ended with the old password (M3).
      await http().post('/auth/login/two-factor').send({ org: a.slug, challenge: pending.body.challenge, code: code(secret, 1) }).expect(401);
      // Two-factor untouched (decision 2): same secret, same codes, still asked.
      const [after] = await bench.owner.db.select().from(userTwoFactor).where(eq(userTwoFactor.userId, person.id));
      expect(after.secretEncrypted).toBe(before.secretEncrypted);
      expect(after.enabledAt).toEqual(before.enabledAt);
      const codes = await bench.owner.db
        .select({ usedAt: twoFactorRecoveryCodes.usedAt, voidedAt: twoFactorRecoveryCodes.voidedAt })
        .from(twoFactorRecoveryCodes)
        .where(eq(twoFactorRecoveryCodes.userId, person.id));
      expect(codes.filter((c) => !c.usedAt && !c.voidedAt)).toHaveLength(10);
      const next = await http().post('/auth/login').send({ org: a.slug, email: person.email, password: fresh }).expect(200);
      expect(next.body.code).toBe('two_factor_required');
      expect(next.get('Set-Cookie')).toBeUndefined();
      await http().post('/auth/login/two-factor').send({ org: a.slug, challenge: next.body.challenge, code: recoveryCodes[0] }).expect(200);
    });

    it('takes a recovery code in place of the app code', async () => {
      await freshStep();
      const person = await staff(a);
      const { recoveryCodes } = await enrol(person);
      await forgot(person.email);
      const token = await tokenFor(person.email);
      await accept({ token, password: `tf-other-${run}-password`, code: recoveryCodes[2] }).expect(204);
      expect((await lastAudit(a.id, 'two_factor_recovery_code_used', person.id)).changes).toEqual({ codesLeft: 9 });
    });

    it('asks nothing more of someone without two-factor', async () => {
      const person = await staff(a);
      await forgot(person.email);
      const token = await tokenFor(person.email);
      const checked = await http().post('/auth/invite/check').send({ org: a.slug, token }).expect(200);
      expect(checked.body.secondFactor).toBe(false);
      await accept({ token, password: `tf-plain-${run}-password` }).expect(204);
    });
  });

  describe('a new-password link from an administrator (security review 46, S3)', () => {
    const reason = { en: 'Lost phone, identity checked in person' };
    const ask = (userId: string, cookie = a.cookie) => http().post(`/users/${userId}/invite`).set('Cookie', cookie);
    const mailsTo = (email: string) =>
      bench.owner.db
        .select({ text: emailOutbox.textBody })
        .from(emailOutbox)
        .where(and(eq(emailOutbox.tenantId, a.id), eq(emailOutbox.toAddress, email)));
    /** Emailed to the person, and nothing of the link in the answer. */
    const expectEmailedOnly = async (res: { status: number; body: Record<string, unknown> }, person: Staff) => {
      expect(res.status).toBe(202);
      expect(Object.keys(res.body).sort()).toEqual(['byEmail', 'expiresAt']);
      expect(res.body.byEmail).toBe(true);
      const mails = await mailsTo(person.email);
      const token = /token=([A-Za-z0-9_-]+)/.exec(mails.map((m) => m.text ?? '').join('\n'))?.[1];
      expect(token).toBeDefined();
      expect(JSON.stringify(res.body)).not.toContain(token);
      expect((await lastAudit(a.id, 'sign_in_link_created', person.id)).changes).toEqual({ purpose: 'password_reset', byEmail: true });
    };

    it('needs a session and users.manage, valid input, and a person of this hospital', async () => {
      await freshStep();
      const person = await staff(a);
      await enrol(person);
      const plain = await staff(a);
      await http().post(`/users/${person.id}/invite`).expect(401);
      await ask(person.id, plain.cookie).expect(403);
      await ask(person.id).send({ sendByEmail: 'yes' }).expect(400);
      await ask(person.id, b.cookie).expect(404);
      expect(await mailsTo(person.email)).toHaveLength(0);
      expect(await lastAudit(a.id, 'sign_in_link_created', person.id)).toBeUndefined();
    });

    it('is still handed to the administrator for someone without two-factor, and for a first invitation', async () => {
      const person = await staff(a);
      const handed = await ask(person.id).expect(201);
      expect(handed.body.token).toEqual(expect.any(String));
      expect(await mailsTo(person.email)).toHaveLength(0);
      // Invited, never signed in, with a role that requires two-factor: there is no password to take over yet.
      const invited = await bench.createStaff(a, `p${++n}`, { role: 'tf_manager', orgUnitId: null }, { signIn: false });
      process.env.TWO_FACTOR_ENFORCEMENT = 'on';
      const first = await ask(invited.id).expect(201);
      expect(first.body.token).toEqual(expect.any(String));
    });

    it('is emailed only, never returned, for someone who has two-factor on', async () => {
      await freshStep();
      const person = await staff(a);
      await enrol(person);
      await expectEmailedOnly(await ask(person.id), person);
    });

    it('is emailed only for someone whose roles require two-factor', async () => {
      const manager = await staff(a, 'tf_manager');
      // Not required while it is not enforced: handed, as before.
      expect((await ask(manager.id).expect(201)).body.token).toEqual(expect.any(String));
      process.env.TWO_FACTOR_ENFORCEMENT = 'on';
      await expectEmailedOnly(await ask(manager.id), manager);
    });

    it('is emailed only for a day after their two-factor was reset, and handed again after it', async () => {
      await freshStep();
      const person = await staff(a);
      await enrol(person);
      await http().post(`/users/${person.id}/two-factor/reset`).set('Cookie', a.cookie).send({ reason }).expect(204);
      await expectEmailedOnly(await ask(person.id), person);
      await bench.owner.db
        .update(userTwoFactor)
        .set({ resetAt: new Date(Date.now() - (RESET_LINK_EMAIL_ONLY_HOURS * 60 + 5) * 60_000) })
        .where(eq(userTwoFactor.userId, person.id));
      expect((await ask(person.id).expect(201)).body.token).toEqual(expect.any(String));
    });

    it('is refused, and no link made, where the email could not be sent', async () => {
      await freshStep();
      const person = await staff(a);
      await enrol(person);
      // In production a link is never kept readable in the outbox.
      const env = process.env.NODE_ENV;
      process.env.NODE_ENV = 'production';
      try {
        expect((await ask(person.id).expect(503)).body).toEqual({ code: 'link_not_sent' });
      } finally {
        process.env.NODE_ENV = env;
      }
      expect(await mailsTo(person.email)).toHaveLength(0);
      expect(await lastAudit(a.id, 'sign_in_link_created', person.id)).toBeUndefined();
    });
  });

  describe('a stored secret that cannot be opened (security review 46, S6)', () => {
    // As after TWO_FACTOR_KEY was changed: sealed, but not under this key.
    const unreadable = () => `v1.${randomBytes(48).toString('base64url')}`;

    it('refuses the code as a wrong one at sign-in, at renewal and on an emailed link, never with a 500', async () => {
      await freshStep();
      const person = await staff(a);
      const { secret, recoveryCodes } = await enrol(person);
      await http().post('/auth/password/forgot').send({ org: a.slug, email: person.email }).expect(202);
      let token: string | undefined;
      await expect
        .poll(async () => {
          const mails = await bench.owner.db.select({ text: emailOutbox.textBody }).from(emailOutbox).where(and(eq(emailOutbox.tenantId, a.id), eq(emailOutbox.toAddress, person.email)));
          token = /token=([A-Za-z0-9_-]+)/.exec(mails.map((m) => m.text ?? '').join('\n'))?.[1];
          return token;
        }, { timeout: 5_000 })
        .toBeDefined();
      await bench.owner.db.update(userTwoFactor).set({ secretEncrypted: unreadable() }).where(eq(userTwoFactor.userId, person.id));
      const step = await passwordStep(a, person).expect(200);
      expect(step.body.code).toBe('two_factor_required');
      const refused = await http().post('/auth/login/two-factor').send({ org: a.slug, challenge: step.body.challenge, code: code(secret) }).expect(401);
      expect(refused.body.code).toBe('two_factor_failed');
      const renewal = await http().post('/auth/two-factor/recovery-codes').set('Cookie', person.cookie).send({ password, code: code(secret) }).expect(400);
      expect(renewal.body.code).toBe('two_factor_wrong_code');
      const link = await http().post('/auth/invite/accept').send({ org: a.slug, token, password: `tf-unreadable-${run}-pw`, code: code(secret) }).expect(401);
      expect(link.body.code).toBe('two_factor_failed');
      // A recovery code needs no secret: it still signs them in under the same key.
      const again = await passwordStep(a, person).expect(200);
      await http().post('/auth/login/two-factor').send({ org: a.slug, challenge: again.body.challenge, code: recoveryCodes[0] }).expect(200);
    });

    it('drops a pending secret that cannot be opened, to start again', async () => {
      const person = await staff(a);
      const started = await http().post('/auth/two-factor/enrol').set('Cookie', person.cookie).send({ password }).expect(200);
      await bench.owner.db.update(userTwoFactor).set({ pendingSecretEncrypted: unreadable() }).where(eq(userTwoFactor.userId, person.id));
      const res = await http().post('/auth/two-factor/confirm').set('Cookie', person.cookie).send({ code: code(fromBase32(started.body.secret)) }).expect(409);
      expect(res.body.code).toBe('no_enrolment');
      const [row] = await bench.owner.db.select().from(userTwoFactor).where(eq(userTwoFactor.userId, person.id));
      expect(row).toMatchObject({ pendingSecretEncrypted: null, pendingCreatedAt: null, enabledAt: null });
      await http().post('/auth/two-factor/enrol').set('Cookie', person.cookie).send({ password }).expect(200);
    });
  });

  describe('the ceilings per network address on sign-in (security review 46, S5; 47, S2)', () => {
    const routes = [
      '/auth/login',
      '/auth/login/code',
      '/auth/login/two-factor',
      '/auth/login/two-factor/enrol',
      '/auth/login/two-factor/enrol/confirm',
      '/auth/invite/accept',
    ];

    it.each(routes)(`%s refuses ${SIGN_IN_FAILURES_PER_ADDRESS} requests from one address in ten minutes, then answers 429 whatever the body`, async (path) => {
      for (let i = 0; i < SIGN_IN_FAILURES_PER_ADDRESS; i++) await http().post(path).send({}).expect(400);
      const refused = await http().post(path).send({}).expect(429);
      expect(refused.body).toEqual({ statusCode: 429, code: 'too_many_requests' });
      const wait = Number(refused.get('Retry-After'));
      expect(wait).toBeGreaterThan(0);
      expect(wait).toBeLessThanOrEqual(SIGN_IN_WINDOW_MINUTES * 60);
      // The same for a body that names a hospital, real or not.
      const named = await http().post(path).send({ org: a.slug, email: 'nobody@test.invalid', password, challenge: 'x', code: '123456', token: 'x' }).expect(429);
      expect(named.body).toEqual(refused.body);
      expect((await http().post(path).send({ org: 'no-such-hospital' }).expect(429)).body).toEqual(refused.body);
      expect(refused.get('Set-Cookie')).toBeUndefined();
    });

    it('refuses the right password past it, counts each route apart, and lets the address back in when the window has passed', async () => {
      const person = await staff(a);
      signInLimits.forget();
      for (let i = 0; i < SIGN_IN_FAILURES_PER_ADDRESS; i++) await http().post('/auth/login').send({}).expect(400);
      const refused = await passwordStep(a, person).expect(429);
      expect(refused.get('Set-Cookie')).toBeUndefined();
      // The other routes have counts of their own, and a session is not counted at all.
      await http().post('/auth/login/two-factor').send({}).expect(400);
      await http().post('/auth/invite/accept').send({}).expect(400);
      await http().get('/auth/me').set('Cookie', person.cookie).expect(200);
      // Nothing was looked up or counted against the person.
      const [row] = await bench.owner.db.select({ failedAttempts: users.failedAttempts }).from(users).where(eq(users.id, person.id));
      expect(row.failedAttempts).toBe(0);
      // As after ten minutes, or a restart.
      signInLimits.forget();
      expect(bench.cookieOf(await passwordStep(a, person).expect(200))).toContain('=');
    });
  });

  describe('what counts toward them (security review 47, S2)', () => {
    const tooMany = { statusCode: 429, code: 'too_many_requests' };

    it('lets through more sign-ins that succeed than the ceiling on refused ones, then stops the address at that many refusals, the right password included', async () => {
      const person = await staff(a);
      const decoy = await staff(a);
      signInLimits.forget();
      // A change of shift behind one address: every one is signed in.
      for (let i = 0; i <= SIGN_IN_FAILURES_PER_ADDRESS; i++) {
        expect(bench.cookieOf(await passwordStep(a, person).expect(200))).toContain('=');
      }
      // None of them counted as refused: the whole allowance of refusals is
      // still there, whatever each is refused for, and each is answered as
      // it always was.
      const login = (body: Record<string, unknown>) => http().post('/auth/login').send(body);
      const refusals = [
        () => login({ org: a.slug, email: `nobody-${run}@test.invalid`, password }).expect(401),
        () => login({ org: `no-such-hospital-${run}`, email: person.email, password }).expect(401),
        () => login({}).expect(400),
      ];
      const answers: unknown[] = [];
      // A wrong password for a real account, fewer than would lock it.
      for (let i = 0; i < 3; i++) answers.push((await login({ org: a.slug, email: decoy.email, password: `wrong-${run}-${i}` }).expect(401)).body);
      for (let i = 3; i < SIGN_IN_FAILURES_PER_ADDRESS; i++) {
        const res = await refusals[i % refusals.length]();
        if (res.status === 401) answers.push(res.body);
      }
      // One and the same 401, whatever was wrong.
      expect(new Set(answers.map((body) => JSON.stringify(body))).size).toBe(1);
      const refused = await passwordStep(a, person).expect(429);
      expect(refused.body).toEqual(tooMany);
      expect(Number(refused.get('Retry-After'))).toBeGreaterThan(0);
      expect(Number(refused.get('Retry-After'))).toBeLessThanOrEqual(SIGN_IN_WINDOW_MINUTES * 60);
      expect(refused.get('Set-Cookie')).toBeUndefined();
      // The 429 itself is not one more refusal, and the other routes are open.
      await passwordStep(a, person).expect(429);
      await http().post('/auth/login/two-factor').send({}).expect(400);
      // The right password was not looked at.
      const [row] = await bench.owner.db.select({ failedAttempts: users.failedAttempts }).from(users).where(eq(users.id, person.id));
      expect(row.failedAttempts).toBe(0);
    });

    it('does not count a step that succeeds between refused ones', async () => {
      const person = await staff(a);
      signInLimits.forget();
      for (let i = 0; i < SIGN_IN_FAILURES_PER_ADDRESS - 1; i++) {
        await http().post('/auth/login').send({}).expect(400);
        if (i % 10 === 0) await passwordStep(a, person).expect(200);
      }
      // One refusal short of the ceiling: still signed in.
      await passwordStep(a, person).expect(200);
      await http().post('/auth/login').send({}).expect(400);
      await passwordStep(a, person).expect(429);
    });

    it(`answers 429 past ${SIGN_IN_REQUESTS_PER_ADDRESS} requests of one route from one address, though every one succeeded`, async () => {
      const person = await staff(a);
      signInLimits.forget();
      // Ten at a time: the count is taken as each arrives, not as it is answered.
      for (let sent = 0; sent < SIGN_IN_REQUESTS_PER_ADDRESS; sent += 10) {
        await Promise.all(Array.from({ length: 10 }, () => passwordStep(a, person).expect(200)));
      }
      const refused = await passwordStep(a, person).expect(429);
      expect(refused.body).toEqual(tooMany);
      const wait = Number(refused.get('Retry-After'));
      expect(wait).toBeGreaterThan(0);
      expect(wait).toBeLessThanOrEqual(SIGN_IN_WINDOW_MINUTES * 60);
      expect(refused.get('Set-Cookie')).toBeUndefined();
      // Whatever the body, and for this route only.
      expect((await http().post('/auth/login').send({}).expect(429)).body).toEqual(tooMany);
      await http().post('/auth/login/two-factor').send({}).expect(400);
      // As after ten minutes, or a restart.
      signInLimits.forget();
      await passwordStep(a, person).expect(200);
    }, 120_000);
  });

  describe('what is kept (security review 46, C2 and C4)', () => {
    const addressOf = async (action: string, entityId: string) => {
      const [row] = await bench.owner.db
        .select({ ipAddress: auditLog.ipAddress })
        .from(auditLog)
        .where(and(eq(auditLog.tenantId, a.id), eq(auditLog.action, action), eq(auditLog.entityId, entityId)))
        .orderBy(desc(auditLog.occurredAt))
        .limit(1);
      return row?.ipAddress ?? null;
    };

    it('records the network address when a password is set from a link, and when its code is wrong', async () => {
      await freshStep();
      const person = await staff(a);
      // The bench set their first password through the link it was given.
      expect(await addressOf('password_set', person.id)).toEqual(expect.stringMatching(/127\.0\.0\.1|::1/));
      const { secret } = await enrol(person);
      await http().post('/auth/password/forgot').send({ org: a.slug, email: person.email }).expect(202);
      let token: string | undefined;
      await expect
        .poll(async () => {
          const mails = await bench.owner.db.select({ text: emailOutbox.textBody }).from(emailOutbox).where(and(eq(emailOutbox.tenantId, a.id), eq(emailOutbox.toAddress, person.email)));
          token = /token=([A-Za-z0-9_-]+)/.exec(mails.map((m) => m.text ?? '').join('\n'))?.[1];
          return token;
        }, { timeout: 5_000 })
        .toBeDefined();
      const right = [code(secret, -1), code(secret), code(secret, 1)];
      const wrong = ['000000', '111111', '222222', '333333'].find((c) => !right.includes(c))!;
      await http().post('/auth/invite/accept').send({ org: a.slug, token, password: `tf-address-${run}-pw`, code: wrong }).expect(401);
      expect(await addressOf('sign_in_failed', person.id)).toEqual(expect.stringMatching(/127\.0\.0\.1|::1/));
    });

    it('drops a pending secret found past its time', async () => {
      const person = await staff(a);
      const started = await http().post('/auth/two-factor/enrol').set('Cookie', person.cookie).send({ password }).expect(200);
      const secret = fromBase32(started.body.secret);
      await bench.owner.db
        .update(userTwoFactor)
        .set({ pendingCreatedAt: new Date(Date.now() - (ENROL_MINUTES + 1) * 60_000) })
        .where(eq(userTwoFactor.userId, person.id));
      const late = await http().post('/auth/two-factor/confirm').set('Cookie', person.cookie).send({ code: code(secret) }).expect(409);
      expect(late.body.code).toBe('no_enrolment');
      const [row] = await bench.owner.db.select().from(userTwoFactor).where(eq(userTwoFactor.userId, person.id));
      expect(row).toMatchObject({ pendingSecretEncrypted: null, pendingCreatedAt: null, pendingAttempts: 0, enabledAt: null });
    });
  });

  describe('reset by another administrator', () => {
    const reason = { en: 'Lost phone, identity checked in person' };

    it('needs a session and users.manage', async () => {
      const person = await staff(a);
      await http().post(`/users/${person.id}/two-factor/reset`).send({ reason }).expect(401);
      const plain = await staff(a);
      await http().post(`/users/${person.id}/two-factor/reset`).set('Cookie', plain.cookie).send({ reason }).expect(403);
    });

    it('answers 404 for someone of another hospital, or no one', async () => {
      await freshStep();
      const person = await staff(a);
      await enrol(person);
      await http().post(`/users/${person.id}/two-factor/reset`).set('Cookie', b.cookie).send({ reason }).expect(404);
      await http().post('/users/not-an-id/two-factor/reset').set('Cookie', a.cookie).send({ reason }).expect(404);
      const [row] = await bench.owner.db.select({ enabledAt: userTwoFactor.enabledAt }).from(userTwoFactor).where(eq(userTwoFactor.userId, person.id));
      expect(row.enabledAt).not.toBeNull();
    });

    it('refuses bad input, a reason in a language the client does not use, and someone not enrolled', async () => {
      const person = await staff(a);
      await http().post(`/users/${person.id}/two-factor/reset`).set('Cookie', a.cookie).send({}).expect(400);
      await http().post(`/users/${person.id}/two-factor/reset`).set('Cookie', a.cookie).send({ reason: 'text' }).expect(400);
      await http().post(`/users/${person.id}/two-factor/reset`).set('Cookie', a.cookie).send({ reason, extra: 1 }).expect(400);
      const mismatch = await http()
        .post(`/users/${person.id}/two-factor/reset`)
        .set('Cookie', a.cookie)
        .send({ reason: { fr: 'Téléphone perdu' } })
        .expect(400);
      expect(mismatch.body.code).toBe('language_mismatch');
      const notOn = await http().post(`/users/${person.id}/two-factor/reset`).set('Cookie', a.cookie).send({ reason }).expect(409);
      expect(notOn.body.code).toBe('two_factor_not_enabled');
    });

    it('is never by the person themselves', async () => {
      await freshStep();
      const manager = await staff(a, 'tf_manager');
      await enrol(manager);
      const own = await http().post(`/users/${manager.id}/two-factor/reset`).set('Cookie', manager.cookie).send({ reason }).expect(403);
      expect(own.body.code).toBe('own_two_factor');
    });

    it('turns it off, voids the codes, ends the sessions, and records who and why', async () => {
      await freshStep();
      const person = await staff(a);
      const { recoveryCodes } = await enrol(person);
      const manager = await staff(a, 'tf_manager');
      await http().post(`/users/${person.id}/two-factor/reset`).set('Cookie', manager.cookie).send({ reason }).expect(204);
      await http().get('/auth/me').set('Cookie', person.cookie).expect(401);
      const [row] = await bench.owner.db.select().from(userTwoFactor).where(eq(userTwoFactor.userId, person.id));
      expect(row).toMatchObject({ secretEncrypted: null, enabledAt: null, resetBy: manager.id, resetReason: reason });
      const entry = await lastAudit(a.id, 'two_factor_reset', person.id);
      expect(entry).toEqual({ actorId: manager.id, changes: { reasonGiven: true } });
      expect(JSON.stringify(entry)).not.toContain('phone');
      // Optional for them: the password alone again, and the old codes are gone.
      const res = await passwordStep(a, person).expect(200);
      expect(bench.cookieOf(res)).toContain('=');
      const codes = await bench.owner.db
        .select({ voidedAt: twoFactorRecoveryCodes.voidedAt })
        .from(twoFactorRecoveryCodes)
        .where(eq(twoFactorRecoveryCodes.userId, person.id));
      expect(codes.every((c) => c.voidedAt !== null)).toBe(true);
      expect(recoveryCodes).toHaveLength(10);
    });

    it('tells the person, in the app and by an email they cannot switch off', async () => {
      await freshStep();
      const person = await staff(a);
      await enrol(person);
      const manager = await staff(a, 'tf_manager');
      await http().post(`/users/${person.id}/two-factor/reset`).set('Cookie', manager.cookie).send({ reason }).expect(204);
      const told = await bench.owner.db
        .select({ kind: notifications.kind })
        .from(notifications)
        .where(and(eq(notifications.tenantId, a.id), eq(notifications.userId, person.id)));
      expect(told.map((n) => n.kind as string)).toEqual(['two_factor_reset']);
      expect(COMPULSORY_FOR_EVERYONE).toContain('two_factor_reset');
      await bench.app.get(EmailWorker, { strict: false }).run(new Date(), [a.id]);
      const mails = await bench.owner.db
        .select({ subject: emailOutbox.subject, text: emailOutbox.textBody })
        .from(emailOutbox)
        .where(and(eq(emailOutbox.tenantId, a.id), eq(emailOutbox.toAddress, person.email)));
      const mail = mails.find((m) => m.subject === 'Your two-factor sign-in was reset');
      expect(mail).toBeDefined();
      // Nothing of the reason, nor who reset it.
      expect(mail!.text).not.toContain('phone');
      // Not told when a reset is refused: only the one that happened.
      await http().post(`/users/${person.id}/two-factor/reset`).set('Cookie', manager.cookie).send({ reason }).expect(409);
      const after = await bench.owner.db
        .select({ kind: notifications.kind })
        .from(notifications)
        .where(and(eq(notifications.tenantId, a.id), eq(notifications.userId, person.id)));
      expect(after).toHaveLength(1);
    });
  });
});
