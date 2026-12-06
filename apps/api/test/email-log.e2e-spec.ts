import '../src/env.js';
import { randomBytes, randomUUID } from 'node:crypto';
import { and, desc, eq, sql } from 'drizzle-orm';
import { emailLog, emailOutbox, emailQueue } from '../src/database/schema.js';
import { TenantDb } from '../src/database/tenant-db.service.js';
import { EmailWorker } from '../src/email/email-worker.service.js';
import { MailQueue } from '../src/email/mail-queue.service.js';
import { MailRoutes } from '../src/email/mail-routes.js';
import { MailFailure, type MailSender, type OutgoingMail } from '../src/email/sender.js';
import { dayOf, shiftDay } from '../src/i18n/time-zones.js';
import { AuthService } from '../src/identity/auth.service.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * The sent-email log (docs/specs/email.md, "The sent-email log"): every
 * email Trustline sent or tried to send to a client's people, from the
 * queue or by a request, with its address, its subject as sent, where it
 * stands and how it went out; never its body, a link or a code. For the
 * holders of `email.log.view` for the whole organization, each client its
 * own only. Nothing here reaches a mail server: the API is in outbox mode
 * (vitest.config.ts), and a client connection's sender is the test's own.
 */
describe('the sent-email log', () => {
  const run = randomBytes(4).toString('hex');
  const password = `hospital-pass-${run}`;
  const sendgridEnv = `MAIL_CREDENTIAL_LOG_${run.toUpperCase()}`;
  let bench: TestBench;
  const http = () => bench.http();
  let a: Hospital;
  let b: Hospital;
  let reporter: Staff;
  let unitOnly: Staff;
  let mailee: Staff;
  let routes: MailRoutes;
  let worker: EmailWorker;
  let original: { forceOutbox: boolean; problems: string[]; build: MailRoutes['build'] };
  let zone: string;

  const list = (cookie: string, query: Record<string, string | number> = {}) =>
    http().get('/settings/email/sent').query(query).set('Cookie', cookie);
  const work = (at = new Date()) => worker.run(at, [a.id, b.id]);

  /** Queues one immediate email (a password changed) to this person of the client's. */
  const queueOne = async (h: Hospital, userId: string) => {
    const [n] = (
      await bench.owner.db.execute<{ id: string }>(
        sql`insert into notifications (tenant_id, user_id, kind, data) values (${h.id}, ${userId}, 'password_changed', '{}'::jsonb) returning id`,
      )
    ).rows;
    await bench.app.get(TenantDb).withTenant(h.id, (tx) =>
      bench.app.get(MailQueue).enqueue(tx, h.id, [{ id: n.id, userId, kind: 'password_changed', data: {} }]),
    );
    const [queued] = await bench.owner.db.select({ id: emailQueue.id }).from(emailQueue).where(eq(emailQueue.notificationId, n.id));
    return queued.id;
  };
  /** The entry of a queue row, as stored. */
  const stored = async (queueId: string) => {
    const [row] = await bench.owner.db.select().from(emailLog).where(eq(emailLog.queueId, queueId));
    return row;
  };
  /** What the outbox kept of the last email to an address: its body, with its links. */
  const outboxText = async (h: Hospital, to: string) => {
    const [mail] = await bench.owner.db
      .select({ text: emailOutbox.textBody, subject: emailOutbox.subject })
      .from(emailOutbox)
      .where(and(eq(emailOutbox.tenantId, h.id), eq(emailOutbox.toAddress, to)))
      .orderBy(desc(emailOutbox.createdAt))
      .limit(1);
    return mail;
  };
  /** A sender of the test's own, through SMTP as far as the worker knows. */
  const fake = (failure?: () => Error) => {
    const asked: OutgoingMail[] = [];
    const sender: MailSender = {
      mode: 'smtp',
      send: (mail) => {
        asked.push(mail);
        return failure ? Promise.reject(failure()) : Promise.resolve();
      },
      verify: () => Promise.resolve(),
      close: () => Promise.resolve(),
    };
    return { sender, asked };
  };

  beforeAll(async () => {
    bench = await testBench('maillog', run);
    a = await bench.createHospital('a');
    b = await bench.createHospital('b');
    reporter = await bench.createStaff(a, 'reporter', { role: 'reporter', orgUnitId: null });
    const ward = await bench.createUnit(a, 'department', `LOG-${run}`, null);
    await bench.createRole(a, 'log_reader', ['email.log.view']);
    unitOnly = await bench.createStaff(a, 'unitonly', { role: 'log_reader', orgUnitId: ward });
    mailee = await bench.createStaff(a, 'mailee', { role: 'reporter', orgUnitId: null });
    // An address a mail service would take (not a reserved domain), so
    // that the worker sends to it through a connection. Nothing is sent:
    // the sender is the test's own.
    mailee.email = `mailee-${run}@inbox.trustline-tests.dev`;
    await bench.owner.db.execute(sql`update users set email = ${mailee.email} where id = ${mailee.id}`);
    routes = bench.app.get(MailRoutes);
    worker = bench.app.get(EmailWorker);
    worker.digestHour = 24;
    original = { forceOutbox: routes.forceOutbox, problems: routes.ownConnectionProblems, build: routes.build };
    zone = (await http().get('/auth/me').set('Cookie', a.cookie).expect(200)).body.tenant.timeZone;
  }, 120_000);

  afterAll(async () => {
    delete process.env[sendgridEnv];
    if (routes) Object.assign(routes, { forceOutbox: original.forceOutbox, ownConnectionProblems: original.problems, build: original.build });
    worker?.pauses.clear();
    await bench?.close();
  });

  describe('who may read it', () => {
    it('is closed without a session, to whoever lacks the permission, and to a grant for one unit', async () => {
      const id = randomUUID();
      for (const path of ['/settings/email/sent', '/settings/email/sent/kinds', `/settings/email/sent/${id}`]) {
        await http().get(path).expect(401);
        expect((await http().get(path).set('Cookie', reporter.cookie).expect(403)).body).toMatchObject({ code: 'missing_permission', permission: 'email.log.view' });
        // The log is everyone's: a grant for one unit opens nothing.
        await http().get(path).set('Cookie', unitOnly.cookie).expect(403);
      }
    });

    it('is the built-in Administrator’s, for a new client', async () => {
      const roles = (await http().get('/roles').set('Cookie', a.cookie).expect(200)).body;
      const admin = roles.roles.find((r: { code: string }) => r.code === 'administrator');
      expect(admin.permissions).toContain('email.log.view');
      expect(roles.permissions).toContain('email.log.view');
      const kinds = (await http().get('/settings/email/sent/kinds').set('Cookie', a.cookie).expect(200)).body;
      expect(kinds.statuses).toEqual(['sent', 'kept', 'skipped', 'expired', 'failed', 'retrying']);
      expect(kinds.routes).toEqual(['connection', 'deployment', 'outbox']);
      expect(kinds.retentionDays).toBe(30);
      expect(kinds.kinds).toEqual(
        expect.arrayContaining([
          { kind: 'incident_reported', category: 'immediate' },
          { kind: 'daily_digest', category: 'daily_digest' },
          { kind: 'acknowledgements_overdue_digest', category: 'weekly_digest' },
          { kind: 'invitation', category: 'request' },
          { kind: 'sign_in_code', category: 'request' },
          { kind: 'connection_test', category: 'request' },
        ]),
      );
      await http().get('/settings/email/sent/kinds?extra=1').set('Cookie', a.cookie).expect(400);
    });
  });

  describe('what it records', () => {
    it('each queued email: its address and subject as sent, kept in the outbox here, never its body or links', async () => {
      const queueId = await queueOne(a, a.adminId);
      await work();
      const page = (await list(a.cookie, { kind: 'password_changed' }).expect(200)).body;
      const entry = page.items.find((i: { recipient: { userId: string } }) => i.recipient.userId === a.adminId);
      const adminEmail = (await bench.owner.db.execute<{ email: string }>(sql`select email from users where id = ${a.adminId}`)).rows[0].email;
      expect(entry).toMatchObject({
        category: 'immediate',
        kind: 'password_changed',
        status: 'kept',
        reason: null,
        error: null,
        attempts: 1,
        route: 'outbox',
        connectionKind: null,
        locale: 'en',
        subject: 'Your Trustline password was changed',
        recipient: { userId: a.adminId, address: adminEmail, name: { en: 'Admin a' } },
        sentAt: expect.any(String),
        queuedAt: expect.any(String),
      });
      // The copy in the outbox carries links (to open, to unsubscribe):
      // none of them is in the log.
      const copy = await outboxText(a, adminEmail);
      const links = copy.text.match(/https?:\/\/\S+/g) ?? [];
      expect(links.length).toBeGreaterThan(0);
      const row = JSON.stringify(await stored(queueId));
      for (const link of links) expect(row).not.toContain(link);
      expect(JSON.stringify(entry)).not.toContain('unsubscribe');
      // One entry per email, however often the worker runs.
      await work();
      expect((await bench.owner.db.select().from(emailLog).where(eq(emailLog.queueId, queueId))).length).toBe(1);
    });

    it('what a person asked for: a password link, by its subject, never the link', async () => {
      const auth = bench.app.get(AuthService, { strict: false });
      auth.forgotByAddress.clear();
      await http().post('/auth/password/forgot').send({ org: a.slug, email: reporter.email }).expect(202);
      await auth.forgotSettled();
      const [entry] = (await list(a.cookie, { kind: 'password_reset_self' }).expect(200)).body.items;
      const copy = await outboxText(a, reporter.email);
      const token = /token=([A-Za-z0-9_-]+)/.exec(copy.text)![1];
      expect(entry).toMatchObject({
        category: 'request',
        kind: 'password_reset_self',
        status: 'kept',
        route: 'outbox',
        subject: copy.subject,
        recipient: { userId: reporter.id, address: reporter.email },
        attempts: 1,
      });
      const row = (await bench.owner.db.execute(sql`select to_jsonb(l) as row from email_log l where l.id = ${entry.id}`)).rows[0];
      expect(JSON.stringify(row)).not.toContain(token);
      expect(JSON.stringify(entry)).not.toContain(token);
    });

    it('an external reviewer’s sign-in code, by its subject, never the code', async () => {
      const today = dayOf(new Date(), zone);
      const granted = (
        await http()
          .post('/users/external')
          .set('Cookie', a.cookie)
          .send({
            name: { en: 'A. Surveyor' },
            email: `surveyor-${run}@test.invalid`,
            organization: 'Accreditation body',
            purpose: 'Survey',
            from: today,
            until: shiftDay(today, 3),
            roleId: a.roles.external_reviewer,
          })
          .expect(201)
      ).body;
      await http().post('/auth/invite/accept').send({ org: a.slug, token: granted.invite.token, password }).expect(204);
      const first = (await http().post('/auth/login').send({ org: a.slug, email: granted.reviewer.email, password }).expect(200)).body;
      expect(first.code).toBe('one_time_code_sent');
      const copy = await outboxText(a, granted.reviewer.email);
      const code = /\b(\d{6})\b/.exec(copy.text)![1];
      const [entry] = (await list(a.cookie, { kind: 'sign_in_code' }).expect(200)).body.items;
      expect(entry).toMatchObject({
        category: 'request',
        status: 'kept',
        subject: 'Your Trustline sign-in code',
        recipient: { userId: granted.reviewer.id, address: granted.reviewer.email },
      });
      const row = (await bench.owner.db.execute(sql`select to_jsonb(l) as row from email_log l where l.id = ${entry.id}`)).rows[0];
      expect(JSON.stringify(row)).not.toContain(code);
    });

    describe('through the client’s own connection', () => {
      let connectionId: string;

      beforeAll(async () => {
        process.env[sendgridEnv] = 'test-api-key';
        connectionId = (
          await http()
            .post('/platform/mail/connections')
            .set('Cookie', bench.platform)
            .send({ kind: 'sendgrid', name: `${bench.prefix} sendgrid`, credentialEnv: sendgridEnv })
            .expect(201)
        ).body.id;
        await http()
          .put(`/platform/tenants/${a.id}/mail`)
          .set('Cookie', bench.platform)
          .send({ connectionId, fromAddress: `quality-${run}@client-a.example`, fromName: 'Client A Quality' })
          .expect(200);
        routes.forceOutbox = false;
        routes.ownConnectionProblems = [];
      });

      afterAll(async () => {
        routes.drop(connectionId);
        Object.assign(routes, { forceOutbox: original.forceOutbox, ownConnectionProblems: original.problems, build: original.build });
        worker.pauses.clear();
        await http().put(`/platform/tenants/${a.id}/mail`).set('Cookie', bench.platform).send({ connectionId: null }).expect(200);
      });

      const through = (sender: MailSender) => {
        routes.drop(connectionId);
        routes.build = () => sender;
      };

      it('says it went through the client’s own service by its kind, never which connection', async () => {
        const { sender, asked } = fake();
        through(sender);
        const to = `tester-${run}@client-a.example`;
        expect((await http().post(`/platform/tenants/${a.id}/mail/test`).set('Cookie', bench.platform).send({ to }).expect(200)).body).toMatchObject({ sent: true, via: 'connection' });
        expect(asked).toHaveLength(1);
        const [entry] = (await list(a.cookie, { kind: 'connection_test' }).expect(200)).body.items;
        expect(entry).toMatchObject({
          category: 'request',
          kind: 'connection_test',
          status: 'sent',
          route: 'connection',
          connectionKind: 'sendgrid',
          subject: asked[0].subject,
          recipient: { userId: null, name: null, address: to },
        });
        expect(JSON.stringify(entry)).not.toContain(connectionId);
        expect(JSON.stringify(entry)).not.toContain(bench.prefix);
      });

      it('what waits to be tried again, with the error’s code, then what was sent after another attempt', async () => {
        const queueId = await queueOne(a, mailee.id);
        const now = new Date();
        through(fake(() => new MailFailure('retry', '451')).sender);
        await work(now);
        const [waiting] = (await list(a.cookie, { userId: mailee.id }).expect(200)).body.items;
        expect(waiting).toMatchObject({
          status: 'retrying',
          error: '451',
          attempts: 1,
          nextAttemptAt: new Date(now.getTime() + 60_000).toISOString(),
          route: 'connection',
          connectionKind: 'sendgrid',
          subject: 'Your Trustline password was changed',
          recipient: { userId: mailee.id, address: mailee.email },
          sentAt: null,
        });
        const { sender, asked } = fake();
        through(sender);
        await work(new Date(now.getTime() + 2 * 60_000));
        expect(asked.map((m) => m.to)).toEqual([mailee.email]);
        const sent = (await list(a.cookie, { userId: mailee.id }).expect(200)).body.items[0];
        expect(sent).toMatchObject({ id: waiting.id, status: 'sent', attempts: 2, error: '451', nextAttemptAt: null, sentAt: expect.any(String) });
        expect((await stored(queueId)).status).toBe('sent');
      });

      it('what was refused, with its reason and code', async () => {
        const queueId = await queueOne(a, mailee.id);
        through(fake(() => new MailFailure('permanent', '550')).sender);
        await work();
        const entry = await http().get(`/settings/email/sent/${(await stored(queueId)).id}`).set('Cookie', a.cookie).expect(200);
        expect(entry.body).toMatchObject({ status: 'failed', reason: 'refused', error: '550', attempts: 1, route: 'connection', connectionKind: 'sendgrid' });
      });

      it('a password link that could not be sent, with the code of why', async () => {
        // The connection's credential is gone: its email cannot go.
        delete process.env[sendgridEnv];
        routes.drop(connectionId);
        const auth = bench.app.get(AuthService, { strict: false });
        auth.forgotByAddress.clear();
        await http().post('/auth/password/forgot').send({ org: a.slug, email: mailee.email }).expect(202);
        await auth.forgotSettled();
        const [entry] = (await list(a.cookie, { kind: 'password_reset_self', userId: mailee.id }).expect(200)).body.items;
        expect(entry).toMatchObject({ status: 'failed', reason: 'not_sent', error: 'credentials_missing', route: 'connection', connectionKind: 'sendgrid', sentAt: null });
        process.env[sendgridEnv] = 'test-api-key';
      });

      it('a link or a code not tried while the client’s mail service is paused, with the code of why (finding 11)', async () => {
        const refused = fake(() => Object.assign(new Error('Invalid login'), { code: 'EAUTH', responseCode: 535, command: 'AUTH PLAIN' }));
        through(refused.sender);
        const auth = bench.app.get(AuthService, { strict: false });
        const forgot = async () => {
          auth.forgotByAddress.clear();
          await http().post('/auth/password/forgot').send({ org: a.slug, email: mailee.email }).expect(202);
          await auth.forgotSettled();
          return (await list(a.cookie, { kind: 'password_reset_self', userId: mailee.id }).expect(200)).body.items[0];
        };
        try {
          // Refused by the mail service: tried once, and then by nobody for a while.
          const first = await forgot();
          expect(first).toMatchObject({ status: 'failed', reason: 'not_sent', error: 'EAUTH', route: 'connection', connectionKind: 'sendgrid' });
          expect(refused.asked).toHaveLength(1);
          expect(worker.pauses.get(`connection:${connectionId}`)).toMatchObject({ reason: 'login', code: 'EAUTH' });
          // The next request does not send the credential again: not sent,
          // with the code of why, as any other email not sent.
          const second = await forgot();
          expect(second.id).not.toBe(first.id);
          expect(second).toMatchObject({ status: 'failed', reason: 'not_sent', error: 'EAUTH', route: 'connection', connectionKind: 'sendgrid', attempts: 1, sentAt: null });
          expect(refused.asked).toHaveLength(1);
          // An external reviewer's code is not even made: 503, as when the
          // connection cannot send.
          const today = dayOf(new Date(), zone);
          const granted = (
            await http()
              .post('/users/external')
              .set('Cookie', a.cookie)
              .send({
                name: { en: 'B. Surveyor' },
                email: `surveyor-paused-${run}@test.invalid`,
                organization: 'Accreditation body',
                purpose: 'Survey',
                from: today,
                until: shiftDay(today, 3),
                roleId: a.roles.external_reviewer,
              })
              .expect(201)
          ).body;
          await http().post('/auth/invite/accept').send({ org: a.slug, token: granted.invite.token, password }).expect(204);
          const codes = (await list(a.cookie, { kind: 'sign_in_code' }).expect(200)).body.items.length;
          expect((await http().post('/auth/login').send({ org: a.slug, email: granted.reviewer.email, password }).expect(503)).body.code).toBe('code_not_sent');
          expect((await list(a.cookie, { kind: 'sign_in_code' }).expect(200)).body.items).toHaveLength(codes);
          expect(refused.asked).toHaveLength(1);
          // The worker waits on the same pause: the client's queue is not tried.
          const queueId = await queueOne(a, mailee.id);
          expect(await work()).toMatchObject({ loginRefused: true, held: 1 });
          expect(refused.asked).toHaveLength(1);
          expect(await stored(queueId)).toBeUndefined();
        } finally {
          worker.pauses.clear();
        }
      });
    });
  });

  describe('reading it', () => {
    it('filters by person, address, kind, status and days, newest first, a page at a time', async () => {
      const all = (await list(a.cookie).expect(200)).body;
      expect(all.items.length).toBeGreaterThanOrEqual(6);
      expect(all.retentionDays).toBe(30);
      const times = all.items.map((i: { queuedAt: string }) => i.queuedAt);
      expect([...times].sort((x: string, y: string) => y.localeCompare(x))).toEqual(times);

      const mine = (await list(a.cookie, { userId: mailee.id }).expect(200)).body.items;
      expect(mine.length).toBeGreaterThanOrEqual(3);
      expect(mine.every((i: { recipient: { userId: string } }) => i.recipient.userId === mailee.id)).toBe(true);
      const byAddress = (await list(a.cookie, { address: `MAILEE-${run}@INBOX` }).expect(200)).body.items;
      // The same entries, in the same order: newest first.
      expect(byAddress.map((i: { id: string }) => i.id)).toEqual(mine.map((i: { id: string }) => i.id));
      // `%` and `_` are themselves.
      expect((await list(a.cookie, { address: '%' }).expect(200)).body.items).toEqual([]);
      const failed = (await list(a.cookie, { status: 'failed' }).expect(200)).body.items;
      expect(failed.length).toBeGreaterThanOrEqual(2);
      expect(failed.every((i: { status: string }) => i.status === 'failed')).toBe(true);
      const today = dayOf(new Date(), zone);
      expect((await list(a.cookie, { from: today, to: today }).expect(200)).body.items.length).toBe(all.items.length);
      expect((await list(a.cookie, { from: shiftDay(today, 1) }).expect(200)).body.items).toEqual([]);
      expect((await list(a.cookie, { to: shiftDay(today, -1) }).expect(200)).body.items).toEqual([]);

      // A page at a time, by key, each entry once.
      const seen: string[] = [];
      let before: string | null = null;
      do {
        const page: { items: { id: string }[]; next: string | null } = (await list(a.cookie, { pageSize: 2, ...(before && { before }) }).expect(200)).body;
        expect(page.items.length).toBeLessThanOrEqual(2);
        seen.push(...page.items.map((i) => i.id));
        before = page.next;
      } while (before);
      expect(seen).toEqual(all.items.map((i: { id: string }) => i.id));
    });

    it('refuses filters it does not know, and pages that are too long', async () => {
      for (const query of <Record<string, string | number>[]>[
        { pageSize: 101 },
        { pageSize: 0 },
        { kind: 'no_such_kind' },
        { status: 'bounced' },
        { userId: 'not-a-uuid' },
        { from: '2026-02-30' },
        { from: '2026-03-02', to: '2026-03-01' },
        { before: 'not-a-cursor' },
        // Forged, of the right shape: an id that is no UUID, a day that does not exist (L2).
        { before: Buffer.from(`2026-12-01T08:00:00.123456Z|${'-'.repeat(36)}`).toString('base64url') },
        { before: Buffer.from(`2026-02-30T08:00:00.123456Z|${randomUUID()}`).toString('base64url') },
        { before: Buffer.from(`2026-12-01T99:00:00.123456Z|${randomUUID()}`).toString('base64url') },
        { address: 'x'.repeat(300) },
        { other: 'x' },
      ]) {
        await list(a.cookie, query).expect(400);
      }
    });

    it('shows a client its own entries only: another’s is not found', async () => {
      await queueOne(b, b.adminId);
      await work();
      const ours = (await list(a.cookie).expect(200)).body.items.map((i: { id: string }) => i.id);
      const theirs = (await list(b.cookie).expect(200)).body.items;
      expect(theirs.length).toBeGreaterThan(0);
      expect(theirs.every((i: { recipient: { userId: string } }) => i.recipient.userId === b.adminId)).toBe(true);
      expect(theirs.some((i: { id: string }) => ours.includes(i.id))).toBe(false);
      await http().get(`/settings/email/sent/${ours[0]}`).set('Cookie', b.cookie).expect(404);
      expect((await list(b.cookie, { userId: mailee.id }).expect(200)).body.items).toEqual([]);
      await http().get(`/settings/email/sent/${randomUUID()}`).set('Cookie', a.cookie).expect(404);
      await http().get('/settings/email/sent/not-an-id').set('Cookie', a.cookie).expect(404);
    });
  });

  it('is deleted 30 days after an entry last changed, by the worker', async () => {
    const queueId = await queueOne(a, a.adminId);
    await work();
    const kept = await stored(queueId);
    await bench.owner.db.execute(sql`update email_log set updated_at = now() - interval '31 days' where id = ${kept.id}`);
    await work();
    expect(await stored(queueId)).toBeUndefined();
    await http().get(`/settings/email/sent/${kept.id}`).set('Cookie', a.cookie).expect(404);
  });
});
