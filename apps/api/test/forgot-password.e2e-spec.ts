import '../src/env.js';
import { randomBytes } from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import { auditLog, emailOutbox, notifications, userTokens } from '../src/database/schema.js';
import { EmailWorker } from '../src/email/email-worker.service.js';
import { AuthService, FORGOT_PASSWORD_PER_ADDRESS_PER_HOUR, FORGOT_PASSWORD_PER_HOSPITAL_PER_HOUR, FORGOT_PASSWORD_PER_IP_PER_HOUR } from '../src/identity/auth.service.js';
import { dayOf, shiftDay } from '../src/i18n/time-zones.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/** "Forgot password" (A2): a link by email, telling nobody whether the address exists. */
describe('forgot password', () => {
  const run = randomBytes(4).toString('hex');
  let bench: TestBench;
  let h: Hospital;
  let nurse: Staff;
  let auth: AuthService;
  const http = () => bench.http();
  // The work is done after the answer (security review 40, M2): wait for it.
  const forgot = (body: Record<string, unknown>) => http().post('/auth/password/forgot').send(body);
  const settled = () => auth.forgotSettled();
  const mails = (to: string) =>
    bench.owner.db
      .select({ subject: emailOutbox.subject, text: emailOutbox.textBody })
      .from(emailOutbox)
      .where(and(eq(emailOutbox.tenantId, h.id), eq(emailOutbox.toAddress, to)))
      .orderBy(desc(emailOutbox.createdAt));
  const links = (userId: string) =>
    bench.owner.db
      .select({ purpose: userTokens.purpose, usedAt: userTokens.usedAt, createdAt: userTokens.createdAt, expiresAt: userTokens.expiresAt })
      .from(userTokens)
      .where(and(eq(userTokens.userId, userId), eq(userTokens.purpose, 'password_reset_self')));
  const audits = (action: string, userId: string) =>
    bench.owner.db
      .select({ actorId: auditLog.actorId, changes: auditLog.changes, ipAddress: auditLog.ipAddress })
      .from(auditLog)
      .where(and(eq(auditLog.tenantId, h.id), eq(auditLog.action, action), eq(auditLog.entityId, userId)));
  const tokenIn = (text: string) => /\/en\/invite#org=[^&\s]+&token=([A-Za-z0-9_-]+)/.exec(text)?.[1];

  beforeAll(async () => {
    bench = await testBench('forgot', run);
    auth = bench.app.get(AuthService, { strict: false });
    h = await bench.createHospital('main');
    nurse = await bench.createStaff(h, 'nurse', { role: 'reporter', orgUnitId: null });
  }, 120_000);

  beforeEach(() => auth.forgotByAddress.clear());
  afterAll(() => bench?.close());

  it('refuses invalid input (400)', async () => {
    await forgot({ org: h.slug }).expect(400);
    await forgot({ org: h.slug, email: nurse.email, extra: true }).expect(400);
    await forgot({ org: h.slug, email: 'x'.repeat(400) }).expect(400);
  });

  it('answers the same whether or not the organization and the address exist, and emails only an account that may have a link', async () => {
    const known = await forgot({ org: h.slug, email: nurse.email.toUpperCase() }).expect(202);
    const unknownAddress = await forgot({ org: h.slug, email: `nobody-${run}@test.invalid` }).expect(202);
    const unknownOrg = await forgot({ org: `no-such-${run}`, email: nurse.email }).expect(202);
    for (const r of [known, unknownAddress, unknownOrg]) expect(r.body).toEqual({ ok: true });
    expect(Object.keys(known.headers).sort()).toEqual(Object.keys(unknownAddress.headers).sort());

    // Sent after the answer.
    await expect.poll(async () => (await mails(nurse.email)).length, { timeout: 5_000 }).toBe(1);
    const [mail] = await mails(nurse.email);
    expect(mail.subject).toBe('Reset your Trustline password');
    expect(mail.text).toContain('within 30 minutes');
    const token = tokenIn(mail.text)!;
    expect(token).toBeDefined();
    // Single-use, valid 30 minutes.
    const [link] = await links(nurse.id);
    expect(link.expiresAt.getTime() - link.createdAt.getTime()).toBeGreaterThan(29 * 60_000);
    expect(link.expiresAt.getTime() - link.createdAt.getTime()).toBeLessThanOrEqual(30 * 60_000 + 1_000);
    // The set-password page is told it is a new password.
    expect((await http().post('/auth/invite/check').send({ org: h.slug, token }).expect(200)).body).toMatchObject({ purpose: 'password_reset', email: nurse.email });

    // Completing it ends the person's other sessions; the new password signs in, the link does not serve twice.
    await http().get('/auth/me').set('Cookie', nurse.cookie).expect(200);
    const fresh = `forgot-new-${run}-ok`;
    await http().post('/auth/invite/accept').send({ org: h.slug, token, password: fresh }).expect(204);
    await http().get('/auth/me').set('Cookie', nurse.cookie).expect(401);
    // Told, in the app and by an email they cannot switch off (security review 40, S2).
    const told = await bench.owner.db.select({ kind: notifications.kind }).from(notifications).where(and(eq(notifications.tenantId, h.id), eq(notifications.userId, nurse.id)));
    expect(told.map((n) => n.kind as string)).toContain('password_changed');
    await bench.app.get(EmailWorker, { strict: false }).run(new Date(), [h.id]);
    expect((await mails(nurse.email)).map((m) => m.subject)).toContain('Your Trustline password was changed');
    await http().post('/auth/invite/accept').send({ org: h.slug, token, password: `again-${run}-ok` }).expect(404);
    const res = await http().post('/auth/login').send({ org: h.slug, email: nurse.email, password: fresh }).expect(200);
    nurse = { ...nurse, cookie: bench.cookieOf(res) };

    // Audited: asked for (by nobody signed in, with the address it came from), then the password set.
    const [asked] = await audits('password_reset_requested', nurse.id);
    expect(asked).toMatchObject({ actorId: null, changes: { sent: true } });
    expect(asked.ipAddress).not.toBeNull();
    expect((await audits('password_set', nurse.id)).map((a) => a.changes)).toContainEqual({ purpose: 'password_reset_self' });
  });

  it(`sends one address at most ${FORGOT_PASSWORD_PER_ADDRESS_PER_HOUR} links an hour, still answering the same, and each new link voids the one before`, async () => {
    const person = await bench.createStaff(h, 'often', { role: 'reporter', orgUnitId: null });
    for (let i = 0; i < FORGOT_PASSWORD_PER_ADDRESS_PER_HOUR + 2; i += 1) {
      expect((await forgot({ org: h.slug, email: person.email }).expect(202)).body).toEqual({ ok: true });
      await settled();
    }
    const made = await links(person.id);
    expect(made).toHaveLength(FORGOT_PASSWORD_PER_ADDRESS_PER_HOUR);
    expect(made.filter((l) => l.usedAt === null)).toHaveLength(1);
    const asked = await audits('password_reset_requested', person.id);
    expect(asked.filter((a) => (a.changes as { sent: boolean }).sent)).toHaveLength(FORGOT_PASSWORD_PER_ADDRESS_PER_HOUR);
    // The refusals: audited once an hour per account, not once each (security review 40, S1).
    expect(asked.filter((a) => !(a.changes as { sent: boolean }).sent).map((a) => a.changes)).toEqual([{ sent: false, reason: 'account_limit' }]);
    await expect.poll(async () => (await mails(person.email)).length, { timeout: 5_000 }).toBe(FORGOT_PASSWORD_PER_ADDRESS_PER_HOUR);
  });

  it('sends nothing to an external reviewer or a disabled account', async () => {
    const today = dayOf(new Date(), 'UTC');
    const granted = (
      await http()
        .post('/users/external')
        .set('Cookie', h.cookie)
        .send({
          name: { en: 'A. Surveyor' },
          email: `surveyor-${run}@test.invalid`,
          organization: 'Accreditation body',
          purpose: 'Survey',
          from: today,
          until: shiftDay(today, 4),
          roleId: h.roles.external_reviewer,
        })
        .expect(201)
    ).body as { reviewer: { id: string; email: string }; invite: { token: string } };
    await http().post('/auth/invite/accept').send({ org: h.slug, token: granted.invite.token, password: `surveyor-${run}-ok` }).expect(204);
    const leaver = await bench.createStaff(h, 'leaver', { role: 'reporter', orgUnitId: null });
    await http().patch(`/users/${leaver.id}`).set('Cookie', h.cookie).send({ status: 'disabled' }).expect(200);

    for (const who of [granted.reviewer, leaver]) {
      expect((await forgot({ org: h.slug, email: who.email }).expect(202)).body).toEqual({ ok: true });
      await settled();
      expect(await links(who.id)).toEqual([]);
      expect(await audits('password_reset_requested', who.id)).toEqual([]);
    }
    // Nothing goes out later either.
    await new Promise((done) => setTimeout(done, 300));
    expect(await mails(granted.reviewer.email)).toEqual([]);
    expect(await mails(leaver.email)).toEqual([]);
  });

  it('security review 40, C1: a link the person asks for leaves one an administrator sent usable', async () => {
    const person = await bench.createStaff(h, 'adminlink', { role: 'reporter', orgUnitId: null });
    // A new-password link an administrator made for them.
    const adminToken = ((await http().post(`/users/${person.id}/invite`).set('Cookie', h.cookie).expect(201)).body as { token: string }).token;
    expect(adminToken).toBeDefined();
    await forgot({ org: h.slug, email: person.email }).expect(202);
    await settled();
    await expect.poll(async () => (await mails(person.email)).length, { timeout: 5_000 }).toBe(1);
    // Both usable: the administrator's is not voided by the person's request.
    await http().post('/auth/invite/check').send({ org: h.slug, token: adminToken }).expect(200);
    const selfToken = tokenIn((await mails(person.email))[0].text)!;
    await http().post('/auth/invite/check').send({ org: h.slug, token: selfToken }).expect(200);
    // A second request voids the person's first link, still not the administrator's.
    await forgot({ org: h.slug, email: person.email }).expect(202);
    await settled();
    await http().post('/auth/invite/check').send({ org: h.slug, token: selfToken }).expect(404);
    await http().post('/auth/invite/check').send({ org: h.slug, token: adminToken }).expect(200);
  });

  it('security review 40, S1: a link whose email was not sent does not count against the person; a client is sent at most its hourly ceiling', async () => {
    const other = await bench.createHospital('ceiling');
    const person = await bench.createStaff(other, 'person', { role: 'reporter', orgUnitId: null });
    const filler = await bench.createStaff(other, 'filler', { role: 'reporter', orgUnitId: null });
    // Three links whose email could not be sent: voided as they were made.
    const now = new Date();
    await bench.owner.db.insert(userTokens).values(
      [1, 2, 3].map((i) => ({ tenantId: other.id, userId: person.id, purpose: 'password_reset_self', tokenHash: `unsent-${run}-${i}`, createdAt: now, expiresAt: now, usedAt: now })),
    );
    await forgot({ org: other.slug, email: person.email }).expect(202);
    await settled();
    expect((await bench.owner.db.select({ id: userTokens.id }).from(userTokens).where(and(eq(userTokens.userId, person.id), eq(userTokens.purpose, 'password_reset_self')))).length).toBe(4);
    // The client's ceiling reached by others' links: nothing more is sent, the answer is the same, and it is audited once.
    await bench.owner.db.insert(userTokens).values(
      Array.from({ length: FORGOT_PASSWORD_PER_HOSPITAL_PER_HOUR }, (_, i) => ({
        tenantId: other.id,
        userId: filler.id,
        purpose: 'password_reset_self',
        tokenHash: `filler-${run}-${i}`,
        expiresAt: new Date(Date.now() + 30 * 60_000),
        usedAt: now,
      })),
    );
    const second = await bench.createStaff(other, 'second', { role: 'reporter', orgUnitId: null });
    for (let i = 0; i < 2; i += 1) {
      expect((await forgot({ org: other.slug, email: second.email }).expect(202)).body).toEqual({ ok: true });
      await settled();
    }
    expect(await links(second.id)).toEqual([]);
    const refused = await bench.owner.db
      .select({ changes: auditLog.changes })
      .from(auditLog)
      .where(and(eq(auditLog.tenantId, other.id), eq(auditLog.action, 'password_reset_requested'), eq(auditLog.entityId, second.id)));
    expect(refused.map((r) => r.changes)).toEqual([{ sent: false, reason: 'organization_limit' }]);
  });

  it(`refuses one network address past ${FORGOT_PASSWORD_PER_IP_PER_HOUR} requests an hour (429), whatever it asks for`, async () => {
    for (let i = 0; i < FORGOT_PASSWORD_PER_IP_PER_HOUR; i += 1) {
      await forgot({ org: h.slug, email: `nobody-${i}-${run}@test.invalid` }).expect(202);
    }
    const refused = await forgot({ org: h.slug, email: nurse.email }).expect(429);
    expect(refused.body).toMatchObject({ code: 'too_many_requests' });
    expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
  });
});
