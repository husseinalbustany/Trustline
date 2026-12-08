import '../src/env.js';
import { randomBytes, randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { EmailWorker } from '../src/email/email-worker.service.js';
import { MailLog } from '../src/email/mail-log.js';
import { MailQueue } from '../src/email/mail-queue.service.js';
import { MailRoutes, PAUSE_AFTER_UNREACHABLE_MS } from '../src/email/mail-routes.js';
import { MailFailure, type MailSender, type OutgoingMail } from '../src/email/sender.js';
import { TenantDb } from '../src/database/tenant-db.service.js';
import { mailClientSettings } from '../src/database/schema.js';
import { MAIL_TEST_LIMIT } from '../src/platform/platform-mail.controller.js';
import { PlatformTenantMailController } from '../src/platform/platform-tenant-mail.controller.js';
import { RateLimiter } from '../src/security/rate-limiter.js';
import { testBench, type Hospital, type TestBench } from './support/hospital.js';

/**
 * Per-client mail delivery (docs/specs/email.md, "Per-client mail
 * delivery"): Trustline's mail connections, each client's choice of one and
 * its own sender, the test message, and the worker sending each client's
 * email through its own service, pausing only the clients of a service that
 * cannot send. Nothing here reaches a mail server: the API is in outbox
 * mode (vitest.config.ts), and a connection's sender is one of the test's
 * own.
 */
describe('per-client mail delivery', () => {
  const run = randomBytes(4).toString('hex');
  const credentialEnv = `MAIL_CREDENTIAL_TEST_${run.toUpperCase()}`;
  const sendgridEnv = `MAIL_CREDENTIAL_SG_${run.toUpperCase()}`;
  let bench: TestBench;
  const http = () => bench.http();
  let a: Hospital;
  let b: Hospital;
  let routes: MailRoutes;
  let worker: EmailWorker;
  let original: { forceOutbox: boolean; problems: string[]; build: MailRoutes['build'] };
  let relay: { id: string };
  let sendgrid: { id: string };

  const portal = (method: 'get' | 'post' | 'patch' | 'put', path: string) => http()[method](path).set('Cookie', bench.platform);
  const smtpBody = (extra: Record<string, unknown> = {}) => ({
    kind: 'smtp',
    name: `${bench.prefix} relay`,
    host: 'smtp.mail.example',
    username: 'relay-user',
    credentialEnv,
    ...extra,
  });
  const ownSender = (connectionId: string, extra: Record<string, unknown> = {}) => ({
    connectionId,
    fromAddress: 'quality@client-a.example',
    fromName: 'Client A Quality',
    replyTo: 'answers@client-a.example',
    ...extra,
  });
  const platformLog = async (action: string) =>
    (
      await bench.owner.db.execute<{ details: Record<string, unknown>; target_tenant_id: string | null }>(
        sql`select details, target_tenant_id from platform_audit_log where action = ${action} order by created_at desc`,
      )
    ).rows;
  const clientLog = async (h: Hospital, action: string) =>
    (
      await bench.owner.db.execute<{ actor_id: string | null; changes: Record<string, unknown> }>(
        sql`select actor_id, changes from audit_log where tenant_id = ${h.id} and action = ${action} order by occurred_at, id`,
      )
    ).rows;

  /** A sender of the test's own that keeps what it is asked to send, or fails as told. */
  const fake = (failure?: () => Error, mode: MailSender['mode'] = 'outbox') => {
    const asked: OutgoingMail[] = [];
    // `outbox` by default, so that the worker does not pass over the
    // reserved addresses of the tests' people.
    const sender: MailSender = {
      mode,
      send: (mail) => {
        asked.push(mail);
        return failure ? Promise.reject(failure()) : Promise.resolve();
      },
      verify: () => (failure ? Promise.reject(failure()) : Promise.resolve()),
      close: () => Promise.resolve(),
    };
    return { sender, asked };
  };

  /** Queues one immediate email to the client's administrator. */
  const queueOne = async (h: Hospital) => {
    const [n] = (
      await bench.owner.db.execute<{ id: string }>(
        sql`insert into notifications (tenant_id, user_id, kind, data) values (${h.id}, ${h.adminId}, 'password_changed', '{}'::jsonb) returning id`,
      )
    ).rows;
    await bench.app.get(TenantDb).withTenant(h.id, (tx) =>
      bench.app.get(MailQueue).enqueue(tx, h.id, [{ id: n.id, userId: h.adminId, kind: 'password_changed', data: {} }]),
    );
  };
  const queueOf = async (h: Hospital) =>
    (
      await bench.owner.db.execute<{ status: string; attempts: number; last_error: string | null }>(
        sql`select status, attempts, last_error from email_queue where tenant_id = ${h.id} order by created_at, id`,
      )
    ).rows;
  const clearQueues = () => bench.owner.db.execute(sql`delete from email_queue where tenant_id in (${a.id}, ${b.id})`);
  const work = () => worker.run(new Date(), [a.id, b.id]);

  beforeAll(async () => {
    bench = await testBench('mailc', run);
    a = await bench.createHospital('a');
    b = await bench.createHospital('b');
    routes = bench.app.get(MailRoutes);
    worker = bench.app.get(EmailWorker);
    worker.digestHour = 24;
    original = { forceOutbox: routes.forceOutbox, problems: routes.ownConnectionProblems, build: routes.build };
  }, 60_000);

  afterAll(async () => {
    delete process.env[credentialEnv];
    delete process.env[`${credentialEnv}_HOST`];
    delete process.env[sendgridEnv];
    if (routes) Object.assign(routes, { forceOutbox: original.forceOutbox, ownConnectionProblems: original.problems, build: original.build });
    worker?.pauses.clear();
    await bench?.close();
  });

  /** Lets client connections "send" through senders of the test's own. */
  const sending = (build: MailRoutes['build']) => {
    // The sender made before, of another test, is forgotten.
    if (relay) routes.drop(relay.id);
    routes.forceOutbox = false;
    routes.ownConnectionProblems = [];
    routes.build = build;
  };
  const backToOutbox = () => {
    if (relay) routes.drop(relay.id);
    Object.assign(routes, { forceOutbox: original.forceOutbox, ownConnectionProblems: original.problems, build: original.build });
    worker.pauses.clear();
  };

  describe('connections, in the admin portal', () => {
    it('are for Trustline staff only', async () => {
      const id = randomUUID();
      for (const [method, path] of [
        ['get', '/platform/mail/default'],
        ['get', '/platform/mail/connections'],
        ['post', '/platform/mail/connections'],
        ['get', `/platform/mail/connections/${id}`],
        ['patch', `/platform/mail/connections/${id}`],
        ['post', `/platform/mail/connections/${id}/verify`],
        ['get', `/platform/tenants/${id}/mail`],
        ['put', `/platform/tenants/${id}/mail`],
        ['post', `/platform/tenants/${id}/mail/test`],
      ] as const) {
        await http()[method](path).send({}).expect(401);
        // A client's own session, even its administrator's, is not Trustline's.
        await http()[method](path).set('Cookie', a.cookie).send({}).expect(401);
      }
    });

    it('refuse what is malformed, a credential typed in, and any variable but a mail credential’s', async () => {
      for (const body of [
        smtpBody({ password: 'never-accepted' }),
        smtpBody({ credentialEnv: 'SMTP_PASSWORD' }),
        smtpBody({ credentialEnv: 'DATABASE_URL' }),
        smtpBody({ credentialEnv: 'AI_CREDENTIAL_ANTHROPIC_DEMO' }),
        smtpBody({ credentialEnv: 'MAIL_CREDENTIAL_lower' }),
        smtpBody({ host: 'smtp.mail.example:25' }),
        smtpBody({ port: 70_000 }),
        // Only the ports mail is submitted on (security review 45, C1).
        smtpBody({ port: 0 }),
        smtpBody({ port: 22 }),
        smtpBody({ port: 5432 }),
        smtpBody({ port: 8025 }),
        smtpBody({ tls: 'ssl' }),
        smtpBody({ kind: 'ses' }),
        { kind: 'sendgrid', name: `${bench.prefix} sg`, credentialEnv: sendgridEnv, host: 'smtp.elsewhere.example' },
        { kind: 'sendgrid', name: `${bench.prefix} sg` },
        [],
      ]) {
        await portal('post', '/platform/mail/connections').send(body).expect(400);
      }
      expect((await portal('post', '/platform/mail/connections').send(smtpBody({ credentialEnv: null })).expect(400)).body.code).toBe('login_incomplete');
      expect((await portal('post', '/platform/mail/connections').send(smtpBody({ tls: 'none' })).expect(400)).body.code).toBe('tls_required');
      // The variable a credential is pinned by is not itself a credential.
      await portal('post', '/platform/mail/connections').send(smtpBody({ credentialEnv: `${credentialEnv}_HOST` })).expect(400);
    });

    it('refuse a connection with no login in production, where only a credential pins it to its host (security review 45, M1)', async () => {
      const noLogin = (extra: Record<string, unknown> = {}) => smtpBody({ name: `${bench.prefix} no login`, username: null, credentialEnv: null, ...extra });
      const before = await platformLog('mail_connection_created');
      const env = process.env.NODE_ENV;
      process.env.NODE_ENV = 'production';
      try {
        expect((await portal('post', '/platform/mail/connections').send(noLogin()).expect(400)).body).toMatchObject({ code: 'login_required' });
        // Left out is the same as null.
        const bare = { kind: 'smtp', name: `${bench.prefix} no login`, host: 'smtp.mail.example' };
        expect((await portal('post', '/platform/mail/connections').send(bare).expect(400)).body).toMatchObject({ code: 'login_required' });
        // Half a login is still said as that.
        expect((await portal('post', '/platform/mail/connections').send(noLogin({ username: 'someone' })).expect(400)).body.code).toBe('login_incomplete');
      } finally {
        process.env.NODE_ENV = env;
      }
      // Nothing made, nothing logged.
      expect(await platformLog('mail_connection_created')).toHaveLength(before.length);
      const listed = (await portal('get', '/platform/mail/connections').expect(200)).body as { name: string }[];
      expect(listed.map((c) => c.name)).not.toContain(`${bench.prefix} no login`);

      // Outside production a server that asks for no login is still allowed.
      const open = await portal('post', '/platform/mail/connections').send(noLogin()).expect(201);
      expect(open.body).toMatchObject({ username: null, credentialEnv: null, port: 587 });
      await portal('patch', `/platform/mail/connections/${open.body.id}`).send({ active: false }).expect(200);
      // In production, one without a login is not pointed elsewhere, renamed
      // or activated again.
      process.env.NODE_ENV = 'production';
      try {
        for (const body of [{ host: 'smtp.elsewhere.example' }, { active: true }, { name: `${bench.prefix} no login 2` }]) {
          expect((await portal('patch', `/platform/mail/connections/${open.body.id}`).send(body).expect(400)).body.code).toBe('login_required');
        }
      } finally {
        process.env.NODE_ENV = env;
      }
      expect((await portal('get', `/platform/mail/connections/${open.body.id}`).expect(200)).body).toMatchObject({ host: 'smtp.mail.example', active: false });
    });

    it('refuse a host of the deployment’s own network, or a name without a dot', async () => {
      for (const host of ['postgres', 'localhost', 'mail.localhost', '127.0.0.1', '10.0.0.5', '192.168.1.10', '169.254.169.254', '100.64.0.1']) {
        const refused = await portal('post', '/platform/mail/connections').send(smtpBody({ host })).expect(400);
        expect(refused.body.code, host).toBe('host_not_allowed');
      }
    });

    it('are created with the name of their credential’s variable, shown only as present or not', async () => {
      const created = await portal('post', '/platform/mail/connections').send(smtpBody()).expect(201);
      relay = created.body;
      expect(created.body).toMatchObject({
        kind: 'smtp',
        host: 'smtp.mail.example',
        port: 587,
        tls: 'starttls',
        username: 'relay-user',
        credentialEnv,
        active: true,
        credentialsPresent: false,
        clients: 0,
      });
      process.env[credentialEnv] = 'the-relay-password';
      // Pinned on the server to the host it belongs to.
      process.env[`${credentialEnv}_HOST`] = 'smtp.mail.example';
      const shown = await portal('get', `/platform/mail/connections/${relay.id}`).expect(200);
      expect(shown.body).toMatchObject({ credentialsPresent: true, credentialHostMatches: true, hostAllowed: true });
      expect(JSON.stringify(shown.body)).not.toContain('the-relay-password');
      // SendGrid: its relay, port, TLS and user name are fixed.
      const sg = await portal('post', '/platform/mail/connections')
        .send({ kind: 'sendgrid', name: `${bench.prefix} sendgrid`, credentialEnv: sendgridEnv })
        .expect(201);
      sendgrid = sg.body;
      expect(sg.body).toMatchObject({ host: 'smtp.sendgrid.net', port: 587, tls: 'starttls', username: 'apikey', credentialsPresent: false });
      expect((await portal('post', '/platform/mail/connections').send(smtpBody({ credentialEnv: `${credentialEnv}_OTHER` })).expect(409)).body.code).toBe('name_taken');
      const listed = (await portal('get', '/platform/mail/connections').expect(200)).body as { id: string }[];
      expect(listed.map((c) => c.id)).toEqual(expect.arrayContaining([relay.id, sendgrid.id]));
      expect((await platformLog('mail_connection_created'))[0].details).toMatchObject({ credentialEnv: sendgridEnv, kind: 'sendgrid' });
    });

    it('answer 404 for one that does not exist', async () => {
      await portal('get', `/platform/mail/connections/${randomUUID()}`).expect(404);
      await portal('get', '/platform/mail/connections/not-an-id').expect(404);
      await portal('patch', `/platform/mail/connections/${randomUUID()}`).send({ port: 25 }).expect(404);
      await portal('post', `/platform/mail/connections/${randomUUID()}/verify`).expect(404);
    });

    it('are edited and audited with what changed; SendGrid’s fixed values stay fixed', async () => {
      await portal('patch', `/platform/mail/connections/${relay.id}`).send({}).expect(400);
      const edited = await portal('patch', `/platform/mail/connections/${relay.id}`).send({ port: 2525 }).expect(200);
      expect(edited.body.port).toBe(2525);
      expect((await platformLog('mail_connection_updated'))[0].details).toEqual({
        connectionId: relay.id,
        changes: { port: { from: 587, to: 2525 } },
      });
      // No other port than mail's (security review 45, C1).
      for (const port of [6379, 80, 65_535]) await portal('patch', `/platform/mail/connections/${relay.id}`).send({ port }).expect(400);
      expect((await portal('get', `/platform/mail/connections/${relay.id}`).expect(200)).body.port).toBe(2525);
      // In production, one with a login does not lose it (security review 45, M1).
      const env = process.env.NODE_ENV;
      process.env.NODE_ENV = 'production';
      try {
        expect(
          (await portal('patch', `/platform/mail/connections/${relay.id}`).send({ username: null, credentialEnv: null }).expect(400)).body.code,
        ).toBe('login_required');
      } finally {
        process.env.NODE_ENV = env;
      }
      expect((await portal('get', `/platform/mail/connections/${relay.id}`).expect(200)).body).toMatchObject({ username: 'relay-user', credentialEnv });
      expect((await portal('patch', `/platform/mail/connections/${sendgrid.id}`).send({ host: 'smtp.mail.example' }).expect(400)).body.code).toBe('fixed_by_kind');
      await portal('patch', `/platform/mail/connections/${sendgrid.id}`).send({ kind: 'smtp' }).expect(400);
    });

    it('are checked by logging in, and while nothing may be sent, are not said to work', async () => {
      const kept = await portal('post', `/platform/mail/connections/${relay.id}/verify`).expect(200);
      expect(kept.body).toEqual({ works: null, code: null, credentialsPresent: true, delivery: 'outbox' });
      const refused = () => Object.assign(new Error('Invalid login: 535 bad'), { code: 'EAUTH', responseCode: 535 });
      sending(() => fake(refused).sender);
      try {
        const failed = await portal('post', `/platform/mail/connections/${relay.id}/verify`).expect(200);
        // The code, never the server's words.
        expect(failed.body).toEqual({ works: false, code: 'EAUTH', credentialsPresent: true, delivery: 'smtp' });
        const missing = await portal('post', `/platform/mail/connections/${sendgrid.id}/verify`).expect(200);
        expect(missing.body).toEqual({ works: false, code: 'credentials_missing', credentialsPresent: false, delivery: 'smtp' });
        sending(() => fake().sender);
        expect((await portal('post', `/platform/mail/connections/${relay.id}/verify`).expect(200)).body.works).toBe(true);
      } finally {
        backToOutbox();
      }
      expect((await platformLog('mail_connection_verified'))[0].details).toEqual({ connectionId: relay.id, works: true, code: null });
    });

    it('give each credential to one connection, and only to the host it is pinned to', async () => {
      // Another connection may not name a credential already used, even
      // pointed at the same host.
      const taken = await portal('post', '/platform/mail/connections')
        .send(smtpBody({ name: `${bench.prefix} other`, host: 'smtp.attacker.example', credentialEnv: sendgridEnv }))
        .expect(409);
      expect(taken.body.code).toBe('credential_in_use');
      expect((await portal('patch', `/platform/mail/connections/${relay.id}`).send({ credentialEnv: sendgridEnv }).expect(409)).body.code).toBe(
        'credential_in_use',
      );
      // And by the database, whatever reaches it (security review of the API, L5).
      const duplicate = await bench.owner.db
        .execute(
          sql`insert into mail_connections (name, kind, host, port, tls, username, credential_env)
              values (${`${bench.prefix} duplicate`}, 'smtp', 'smtp.other.example', 587, 'starttls', 'someone', ${sendgridEnv})`,
        )
        .catch((e: unknown) => e as { cause?: { code?: string; constraint?: string } });
      expect(duplicate).toMatchObject({ cause: { code: '23505', constraint: 'mail_connections_credential_env_key' } });
      const built: unknown[] = [];
      sending((smtp) => {
        built.push(smtp);
        return fake().sender;
      });
      try {
        // Pointed elsewhere, the relay's credential is not used: nothing is
        // even tried.
        await portal('patch', `/platform/mail/connections/${relay.id}`).send({ host: 'smtp.attacker.example' }).expect(200);
        const shown = await portal('get', `/platform/mail/connections/${relay.id}`).expect(200);
        expect(shown.body).toMatchObject({ credentialsPresent: true, credentialHostMatches: false });
        expect((await portal('post', `/platform/mail/connections/${relay.id}/verify`).expect(200)).body).toEqual({
          works: false,
          code: 'credential_host_mismatch',
          credentialsPresent: true,
          delivery: 'smtp',
        });
        expect(built).toEqual([]);
        // A SendGrid key needs no pin: SendGrid's relay is the host it belongs to.
        process.env[sendgridEnv] = 'sendgrid-key-of-the-test';
        expect((await portal('post', `/platform/mail/connections/${sendgrid.id}/verify`).expect(200)).body.works).toBe(true);
      } finally {
        delete process.env[sendgridEnv];
        await portal('patch', `/platform/mail/connections/${relay.id}`).send({ host: 'smtp.mail.example' }).expect(200);
        backToOutbox();
      }
      expect((await portal('get', `/platform/mail/connections/${relay.id}`).expect(200)).body.credentialHostMatches).toBe(true);
    });

    it('tell the deployment’s own mail service, and why clients’ own connections may not send here', async () => {
      const { body } = await portal('get', '/platform/mail/default').expect(200);
      expect(body).toMatchObject({ delivery: 'outbox', host: null, ownConnectionsSend: false });
      expect(body.ownConnectionProblems).toContain('MAIL_TRANSPORT is "outbox"');
    });
  });

  describe('a client’s mail settings, in the admin portal', () => {
    it('answer 404 for a client that does not exist, and refuse what is malformed', async () => {
      await portal('get', `/platform/tenants/${randomUUID()}/mail`).expect(404);
      await portal('put', `/platform/tenants/${randomUUID()}/mail`).send({ connectionId: null }).expect(404);
      for (const body of [
        {},
        { connectionId: relay.id },
        ownSender(relay.id, { fromAddress: 'not an address' }),
        ownSender(relay.id, { fromAddress: 'quality@client-a.example\r\nBcc: someone@else.example' }),
        ownSender(relay.id, { fromName: 'Quality <quality@elsewhere.example>' }),
        ownSender(relay.id, { fromName: '' }),
        ownSender(relay.id, { replyTo: 'nobody' }),
        ownSender(relay.id, { password: 'never-accepted' }),
        { connectionId: null, fromAddress: 'quality@client-a.example' },
      ]) {
        await portal('put', `/platform/tenants/${a.id}/mail`).send(body).expect(400);
      }
      expect((await portal('put', `/platform/tenants/${a.id}/mail`).send(ownSender(randomUUID())).expect(400)).body.code).toBe('unknown_connection');
    });

    it('start on the deployment’s service and sender', async () => {
      const { body } = await portal('get', `/platform/tenants/${a.id}/mail`).expect(200);
      expect(body).toMatchObject({ tenantId: a.id, connection: null, fromAddress: null, delivery: 'outbox', held: null });
    });

    it('are set, audited in both logs, and name no connection to the client', async () => {
      const set = await portal('put', `/platform/tenants/${a.id}/mail`).send(ownSender(relay.id)).expect(200);
      expect(set.body).toMatchObject({
        connection: { id: relay.id, kind: 'smtp', active: true, credentialsPresent: true },
        fromAddress: 'quality@client-a.example',
        fromName: 'Client A Quality',
        replyTo: 'answers@client-a.example',
        // Nothing is sent from the tests: kept in the outbox, with its sender.
        delivery: 'outbox',
        from: { address: 'quality@client-a.example', name: 'Client A Quality' },
      });
      const [entry] = await platformLog('mail_client_settings_updated');
      expect(entry.target_tenant_id).toBe(a.id);
      expect(entry.details).toMatchObject({ changes: { connectionId: { from: null, to: relay.id }, fromAddress: { from: null, to: 'quality@client-a.example' } } });
      const [own] = await clientLog(a, 'mail_settings_changed');
      expect(own.actor_id).toBeNull();
      expect(own.changes).toMatchObject({
        ownMailService: { from: false, to: true },
        fromAddress: { from: null, to: 'quality@client-a.example' },
        fromName: { from: null, to: 'Client A Quality' },
        replyTo: { from: null, to: 'answers@client-a.example' },
        platformAdminId: expect.any(String),
      });
      expect(JSON.stringify(own.changes)).not.toContain(relay.id);
      // Nothing changed: nothing written.
      await portal('put', `/platform/tenants/${a.id}/mail`).send(ownSender(relay.id)).expect(200);
      expect(await clientLog(a, 'mail_settings_changed')).toHaveLength(1);
      // The connection counts its client.
      expect((await portal('get', `/platform/mail/connections/${relay.id}`).expect(200)).body.clients).toBe(1);
    });

    it('are each client’s own, under row-level security', async () => {
      const tenantDb = bench.app.get(TenantDb);
      expect(await tenantDb.withTenant(b.id, (tx) => tx.select().from(mailClientSettings))).toEqual([]);
      const own = await tenantDb.withTenant(a.id, (tx) => tx.select().from(mailClientSettings));
      expect(own.map((r) => r.tenantId)).toEqual([a.id]);
    });

    it('keep a connection a client uses from being deactivated, and give none a deactivated one', async () => {
      const refused = await portal('patch', `/platform/mail/connections/${relay.id}`).send({ active: false }).expect(409);
      expect(refused.body).toEqual({ code: 'connection_in_use', tenantIds: [a.id] });
      await portal('patch', `/platform/mail/connections/${sendgrid.id}`).send({ active: false }).expect(200);
      expect((await portal('put', `/platform/tenants/${b.id}/mail`).send(ownSender(sendgrid.id)).expect(400)).body.code).toBe('connection_inactive');
      await portal('patch', `/platform/mail/connections/${sendgrid.id}`).send({ active: true }).expect(200);
    });
  });

  describe('sending each client’s email through its own service', () => {
    beforeEach(() => clearQueues());
    afterEach(() => backToOutbox());

    it('keeps a client’s email in the outbox with its own sender while nothing may be sent', async () => {
      await queueOne(a);
      expect(await work()).toMatchObject({ kept: 1 });
      const { rows } = await bench.owner.db.execute<{ headers: Record<string, string> }>(
        sql`select headers from email_outbox where tenant_id = ${a.id} order by created_at desc limit 1`,
      );
      expect(rows[0].headers).toMatchObject({
        From: '"Client A Quality" <quality@client-a.example>',
        'Reply-To': 'answers@client-a.example',
      });
      expect(rows[0].headers['Message-ID']).toMatch(/@client-a\.example>$/);
    });

    it('sends a client’s email through its connection, and another client’s through the deployment’s', async () => {
      const own = fake();
      sending(() => own.sender);
      await queueOne(a);
      await queueOne(b);
      expect(await work()).toMatchObject({ kept: 2, held: 0 });
      expect(own.asked).toHaveLength(1);
      expect(own.asked[0]).toMatchObject({
        tenantId: a.id,
        from: { address: 'quality@client-a.example', name: 'Client A Quality' },
        replyTo: 'answers@client-a.example',
      });
      // The other client's went to the deployment's outbox, with no sender of its own.
      const { rows } = await bench.owner.db.execute<{ headers: Record<string, string> }>(
        sql`select headers from email_outbox where tenant_id = ${b.id}`,
      );
      expect(rows).toHaveLength(1);
      expect(rows[0].headers.From).toBeUndefined();
    });

    it('pauses only the clients of a connection whose login is refused', async () => {
      const refused = fake(() => Object.assign(new Error('Invalid login'), { code: 'EAUTH', responseCode: 535, command: 'AUTH PLAIN' }));
      sending(() => refused.sender);
      await queueOne(a);
      await queueOne(b);
      expect(await work()).toMatchObject({ loginRefused: true, held: 1, kept: 1 });
      // Back as it was, no attempt counted; the other client's went.
      expect(await queueOf(a)).toEqual([{ status: 'pending', attempts: 0, last_error: 'EAUTH' }]);
      expect((await queueOf(b))[0].status).toBe('sent');
      expect(worker.pauses.get(`connection:${relay.id}`)?.until).toBeGreaterThan(Date.now());
      expect(worker.sendingPausedUntil).toBe(0);
      // Not tried again while paused.
      await queueOne(b);
      expect(await work()).toMatchObject({ held: 1, kept: 1 });
      expect(refused.asked).toHaveLength(1);
    });

    it('holds a client whose connection’s credential is not set, and nobody else', async () => {
      const own = fake();
      sending(() => own.sender);
      delete process.env[credentialEnv];
      try {
        await queueOne(a);
        await queueOne(b);
        expect(await work()).toMatchObject({ held: 1, kept: 1 });
        expect(own.asked).toEqual([]);
        expect(await queueOf(a)).toEqual([{ status: 'pending', attempts: 0, last_error: null }]);
        expect((await portal('get', `/platform/tenants/${a.id}/mail`).expect(200)).body).toMatchObject({
          delivery: 'held',
          held: 'credentials_missing',
          connection: { credentialsPresent: false },
        });
        // Set again: read in the next run, with no wait.
        process.env[credentialEnv] = 'the-relay-password';
        expect(await work()).toMatchObject({ held: 0, kept: 1 });
        expect(own.asked).toHaveLength(1);
      } finally {
        process.env[credentialEnv] = 'the-relay-password';
      }
    });

    it('holds, in production, a connection with no login that was already there: no client is given it, its client’s email is not sent, and it can be switched off (security review 47, M1)', async () => {
      const own = fake();
      sending(() => own.sender);
      const toB = () => own.asked.filter((m) => m.tenantId === b.id);
      const openPath = () => `/platform/mail/connections/${open.body.id}`;
      // Made outside production, where a server that asks for no login is
      // allowed, and given to a client there: as a row from before the rule.
      const open = await portal('post', '/platform/mail/connections')
        .send(smtpBody({ name: `${bench.prefix} open relay`, username: null, credentialEnv: null }))
        .expect(201);
      const sender = ownSender(open.body.id, { fromAddress: 'quality@client-b.example', fromName: 'Client B Quality', replyTo: null });
      await portal('put', `/platform/tenants/${b.id}/mail`).send(sender).expect(200);
      const env = process.env.NODE_ENV;
      try {
        // Outside production it sends.
        await queueOne(b);
        expect(await work()).toMatchObject({ kept: 1, held: 0 });
        expect(toB()).toHaveLength(1);

        process.env.NODE_ENV = 'production';
        // No client is given it, and the one on it is not saved on it again.
        const settingsOfA = (await portal('get', `/platform/tenants/${a.id}/mail`).expect(200)).body;
        const logged = (await platformLog('mail_client_settings_updated')).length;
        expect((await portal('put', `/platform/tenants/${a.id}/mail`).send(ownSender(open.body.id)).expect(400)).body).toEqual({ code: 'login_required' });
        expect((await portal('put', `/platform/tenants/${b.id}/mail`).send({ ...sender, fromName: 'Client B' }).expect(400)).body.code).toBe('login_required');
        expect((await portal('get', `/platform/tenants/${a.id}/mail`).expect(200)).body).toEqual(settingsOfA);
        expect(await platformLog('mail_client_settings_updated')).toHaveLength(logged);

        // The email of the client already on it waits: nothing is sent
        // through it, by the worker or as a test message.
        await queueOne(b);
        await queueOne(a);
        expect(await work()).toMatchObject({ held: 1, kept: 1 });
        expect(toB()).toHaveLength(1);
        expect((await queueOf(b)).map((r) => `${r.status} ${r.attempts}`).sort()).toEqual(['pending 0', 'sent 1']);
        expect((await portal('get', `/platform/tenants/${b.id}/mail`).expect(200)).body).toMatchObject({
          delivery: 'held',
          held: 'login_required',
          fromName: 'Client B Quality',
        });
        expect((await portal('post', `/platform/tenants/${b.id}/mail/test`).send({ to: 'someone@test.example' }).expect(409)).body.code).toBe('login_required');
        expect(toB()).toHaveLength(1);
        // A client with a login goes on.
        expect((await portal('get', `/platform/tenants/${a.id}/mail`).expect(200)).body).toMatchObject({ delivery: 'outbox', held: null });

        // Switched off, once its client is on another service: a change that
        // is only that is not asked for a login. Anything more still is.
        expect((await portal('patch', openPath()).send({ active: false }).expect(409)).body.code).toBe('connection_in_use');
        await portal('put', `/platform/tenants/${b.id}/mail`).send({ connectionId: null }).expect(200);
        expect((await portal('patch', openPath()).send({ active: false, name: `${bench.prefix} closed relay` }).expect(400)).body.code).toBe('login_required');
        expect((await portal('patch', openPath()).send({ active: false }).expect(200)).body).toMatchObject({ active: false, credentialEnv: null });
        expect((await platformLog('mail_connection_updated'))[0].details).toEqual({
          connectionId: open.body.id,
          changes: { active: { from: true, to: false } },
        });
        expect((await portal('patch', openPath()).send({ active: true }).expect(400)).body.code).toBe('login_required');
        // What waited goes out through the deployment's service.
        expect(await work()).toMatchObject({ held: 0, kept: 1 });
        expect(toB()).toHaveLength(1);
      } finally {
        process.env.NODE_ENV = env;
        routes.drop(open.body.id);
        await portal('put', `/platform/tenants/${b.id}/mail`).send({ connectionId: null }).expect(200);
      }
    });

    it('pauses a connection that cannot be reached for a while, its clients only, counting only the attempt made (finding 3)', async () => {
      // nodemailer's own shape of a server that drops the packets.
      const down = fake(() => Object.assign(new Error('Connection timeout'), { code: 'ETIMEDOUT', command: 'CONN' }));
      sending(() => down.sender);
      for (let i = 0; i < 3; i++) await queueOne(a);
      await queueOne(b);
      const now = new Date();
      const runAt = (at: Date) => worker.run(at, [a.id, b.id]);
      expect(await runAt(now)).toMatchObject({ unreachable: true, loginRefused: false, held: 1, retried: 1, givenUp: 0, kept: 1 });
      // One attempt made, and counted, with its backoff; the others went
      // back untried, with none counted.
      expect(down.asked).toHaveLength(1);
      const rows = await queueOf(a);
      expect(rows.map((r) => `${r.status} ${r.attempts} ${r.last_error}`).sort()).toEqual(['pending 0 null', 'pending 0 null', 'pending 1 ETIMEDOUT']);
      // In the sent-email log, the one tried waits to be tried again; the others are not listed yet.
      const logged = await bench.owner.db.execute<{ status: string; last_error: string | null }>(
        sql`select l.status, l.last_error from email_log l join email_queue q on q.id = l.queue_id where q.tenant_id = ${a.id}`,
      );
      expect(logged.rows).toEqual([{ status: 'retrying', last_error: 'ETIMEDOUT' }]);
      expect(worker.pauses.get(`connection:${relay.id}`)).toEqual({ reason: 'unreachable', code: 'ETIMEDOUT', until: now.getTime() + PAUSE_AFTER_UNREACHABLE_MS });
      // Never the deployment's: its clients go on.
      expect(worker.sendingPausedUntil).toBe(0);
      await queueOne(b);
      expect(await runAt(new Date(now.getTime() + 60_000))).toMatchObject({ unreachable: true, held: 1, kept: 1 });
      expect(down.asked).toHaveLength(1);
      // Reached again once the pause is over: everything goes.
      const up = fake();
      sending(() => up.sender);
      expect(await runAt(new Date(now.getTime() + PAUSE_AFTER_UNREACHABLE_MS + 1_000))).toMatchObject({ kept: 3, held: 0, unreachable: false });
      expect(up.asked).toHaveLength(3);
    });

    it('pauses only the refused sender of a connection two clients share, and both for a refused login (finding 4)', async () => {
      await portal('put', `/platform/tenants/${b.id}/mail`)
        .send(ownSender(relay.id, { fromAddress: 'quality@client-b.example', fromName: 'Client B Quality', replyTo: 'answers@client-b.example' }))
        .expect(200);
      let refuse: 'sender' | 'login' = 'sender';
      const asked: OutgoingMail[] = [];
      // The relay takes client B's sender, and not client A's: its login
      // may not send as that address (Postfix's sender login maps).
      const shared: MailSender = {
        mode: 'outbox',
        send: (mail) => {
          asked.push(mail);
          if (refuse === 'login') return Promise.reject(Object.assign(new Error('Invalid login'), { code: 'EAUTH', responseCode: 535, command: 'AUTH PLAIN' }));
          if (mail.from?.address !== 'quality@client-a.example') return Promise.resolve();
          return Promise.reject(
            Object.assign(new Error('Can\'t send mail - all recipients were rejected'), {
              code: 'EENVELOPE',
              responseCode: 553,
              command: 'RCPT TO',
              response: '553 5.7.1 <someone@test.invalid>: Sender address rejected: not owned by user relay-user',
            }),
          );
        },
        close: () => Promise.resolve(),
      };
      sending(() => shared);
      try {
        await queueOne(a);
        await queueOne(a);
        await queueOne(b);
        expect(await work()).toMatchObject({ loginRefused: true, held: 1, kept: 1, givenUp: 0 });
        // Client A's: one tried, both back as they were, no attempt counted.
        expect((await queueOf(a)).map((r) => `${r.status} ${r.attempts} ${r.last_error}`).sort()).toEqual(['pending 0 553', 'pending 0 null']);
        expect((await queueOf(b))[0].status).toBe('sent');
        expect([...worker.pauses.keys()]).toEqual([`connection:${relay.id}|from:quality@client-a.example|client:${a.id}`]);
        expect(worker.sendingPausedUntil).toBe(0);
        // Client B goes on through the same connection; A's sender waits.
        await queueOne(b);
        expect(await work()).toMatchObject({ loginRefused: true, held: 1, kept: 1 });
        expect(asked.filter((m) => m.tenantId === a.id)).toHaveLength(1);
        // A refused login is the connection's: both wait, after one try.
        worker.pauses.clear();
        refuse = 'login';
        asked.length = 0;
        await queueOne(b);
        expect(await work()).toMatchObject({ loginRefused: true, held: 2, kept: 0 });
        expect(asked).toHaveLength(1);
        expect([...worker.pauses.keys()]).toEqual([`connection:${relay.id}`]);
      } finally {
        await portal('put', `/platform/tenants/${b.id}/mail`).send({ connectionId: null }).expect(200);
      }
    });

    it('leaves the rest of a client’s queue for the next run once its time for this one is used, and goes on with the next client (finding 3)', async () => {
      const budget = worker.clientBudgetMs;
      // No time at all: one email a client a run, the least there is.
      worker.clientBudgetMs = 0;
      try {
        for (let i = 0; i < 3; i++) await queueOne(a);
        await queueOne(b);
        expect(await work()).toMatchObject({ kept: 2, deferred: 1 });
        // Left as they were: no attempt counted.
        expect((await queueOf(a)).map((r) => `${r.status} ${r.attempts}`).sort()).toEqual(['pending 0', 'pending 0', 'sent 1']);
        expect((await queueOf(b))[0].status).toBe('sent');
        expect(await work()).toMatchObject({ kept: 1, deferred: 1 });
        expect(await work()).toMatchObject({ kept: 1, deferred: 0 });
        expect((await queueOf(a)).every((r) => r.status === 'sent' && r.attempts === 1)).toBe(true);
      } finally {
        worker.clientBudgetMs = budget;
      }
    });

    it('tells the client’s administrators how its email is delivered', async () => {
      expect((await http().get('/settings/email').set('Cookie', a.cookie).expect(200)).body.delivery).toBe('outbox');
      sending(() => fake().sender);
      delete process.env[credentialEnv];
      try {
        // Its own service, held for now, is still a mail service, not the outbox.
        expect((await http().get('/settings/email').set('Cookie', a.cookie).expect(200)).body.delivery).toBe('smtp');
      } finally {
        process.env[credentialEnv] = 'the-relay-password';
      }
    });
  });

  describe('a test message', () => {
    afterEach(() => backToOutbox());
    const test = (h: Hospital | { id: string }, body: unknown) => portal('post', `/platform/tenants/${h.id}/mail/test`).send(body as object);

    it('is refused when malformed, and for a client that does not exist', async () => {
      for (const body of [{}, { to: 'nobody' }, { to: 'a@b.example', cc: 'c@d.example' }, { to: 'a@b.example\r\nBcc: x@y.example' }]) {
        await test(a, body).expect(400);
      }
      await test({ id: randomUUID() }, { to: 'someone@test.example' }).expect(404);
    });

    it('sends nothing while the client’s email is kept in the outbox, and says so', async () => {
      expect((await test(a, { to: 'someone@test.example' }).expect(200)).body).toEqual({ sent: null, code: null, delivery: 'outbox', via: 'connection' });
    });

    it('goes through the client’s own connection, from its sender, and is audited', async () => {
      const own = fake(undefined, 'smtp');
      sending(() => own.sender);
      expect((await test(a, { to: 'someone@test.example' }).expect(200)).body).toEqual({ sent: true, code: null, delivery: 'smtp', via: 'connection' });
      expect(own.asked).toHaveLength(1);
      expect(own.asked[0]).toMatchObject({ to: 'someone@test.example', from: { address: 'quality@client-a.example' }, subject: 'Trustline test message' });
      expect((await platformLog('mail_test_sent'))[0]).toMatchObject({
        target_tenant_id: a.id,
        details: { to: 'someone@test.example', connectionId: relay.id, sent: true, code: null },
      });
      // Refused: the code, never the server's words.
      sending(() => fake(() => new MailFailure('permanent', '550'), 'smtp').sender);
      expect((await test(a, { to: 'someone@test.example' }).expect(200)).body).toMatchObject({ sent: false, code: '550' });
    });

    it('is audited even when the client’s sent-email log cannot record it (security review of the API, L4)', async () => {
      const own = fake(undefined, 'smtp');
      sending(() => own.sender);
      const recording = vi.spyOn(bench.app.get(MailLog), 'recordFor').mockRejectedValueOnce(new Error('log down'));
      try {
        const before = (await platformLog('mail_test_sent')).length;
        expect((await test(a, { to: 'audited@test.example' }).expect(200)).body).toMatchObject({ sent: true });
        expect(recording).toHaveBeenCalledTimes(1);
        const entries = await platformLog('mail_test_sent');
        expect(entries).toHaveLength(before + 1);
        expect(entries[0]).toMatchObject({ target_tenant_id: a.id, details: { to: 'audited@test.example', sent: true } });
      } finally {
        recording.mockRestore();
      }
    });

    it('is refused while the client’s connection cannot send', async () => {
      sending(() => fake().sender);
      delete process.env[credentialEnv];
      try {
        expect((await test(a, { to: 'someone@test.example' }).expect(409)).body.code).toBe('credentials_missing');
      } finally {
        process.env[credentialEnv] = 'the-relay-password';
      }
    });

    it('is refused, and the client’s email held, while its credential belongs to another host or its host may not be reached', async () => {
      const built: unknown[] = [];
      sending((smtp) => {
        built.push(smtp);
        return fake(undefined, 'smtp').sender;
      });
      try {
        await portal('patch', `/platform/mail/connections/${relay.id}`).send({ host: 'smtp.attacker.example' }).expect(200);
        expect((await test(a, { to: 'someone@test.example' }).expect(409)).body.code).toBe('credential_host_mismatch');
        expect((await portal('get', `/platform/tenants/${a.id}/mail`).expect(200)).body).toMatchObject({ delivery: 'held', held: 'credential_host_mismatch' });
        // A host of the deployment's own network, as a row written before
        // the check might name: never reached.
        await bench.owner.db.execute(sql`update mail_connections set host = '10.0.0.5' where id = ${relay.id}`);
        expect((await test(a, { to: 'someone@test.example' }).expect(409)).body.code).toBe('host_not_allowed');
        expect((await portal('get', `/platform/tenants/${a.id}/mail`).expect(200)).body).toMatchObject({ delivery: 'held', held: 'host_not_allowed' });
        expect((await portal('post', `/platform/mail/connections/${relay.id}/verify`).expect(200)).body).toMatchObject({ works: false, code: 'host_not_allowed' });
        expect(built).toEqual([]);
      } finally {
        await bench.owner.db.execute(sql`update mail_connections set host = 'smtp.mail.example' where id = ${relay.id}`);
      }
    });

    it('is limited for each member of staff', async () => {
      const controller = bench.app.get(PlatformTenantMailController);
      controller.testLimit = new RateLimiter(MAIL_TEST_LIMIT, 10 * 60_000, 1_000);
      for (let i = 0; i < MAIL_TEST_LIMIT; i++) await test(b, { to: 'someone@test.example' }).expect(200);
      const limited = await test(b, { to: 'someone@test.example' }).expect(429);
      expect(limited.body.code).toBe('too_many_requests');
      expect(limited.headers['retry-after']).toBeDefined();
    });
  });

  describe('a sign-in link an administrator asks for (security review 45, S1)', () => {
    afterEach(() => backToOutbox());
    const add = async (h: Hospital, name: string) => {
      const email = `${name}-${run}@test.invalid`;
      const created = await http().post('/users').set('Cookie', h.cookie).send({ name: { en: `Person ${name}` }, email, roles: [] }).expect(201);
      return { id: created.body.user.id as string, email };
    };
    const ask = (h: Hospital, id: string, body: object = {}) => http().post(`/users/${id}/invite`).set('Cookie', h.cookie).send(body);

    it('is emailed and never returned where the client’s mail is sent, and handed over where it is not', async () => {
      const person = await add(a, 'linked');
      const other = await add(b, 'linked-b');
      // Kept in the outbox: nothing is sent, so the administrator is given it.
      expect((await ask(a, person.id).expect(201)).body).toMatchObject({ token: expect.any(String), org: a.slug });

      const own = fake(undefined, 'smtp');
      sending(() => own.sender);
      // Sent through the client's own service: to the person only.
      const emailed = await ask(a, person.id).expect(202);
      expect(emailed.body).toEqual({ byEmail: true, expiresAt: expect.any(String) });
      expect(own.asked).toHaveLength(1);
      expect(own.asked[0]).toMatchObject({ to: person.email, from: { address: 'quality@client-a.example' } });
      const token = /\/invite#org=[^&\s]+&token=([A-Za-z0-9_-]+)/.exec(own.asked[0].text)?.[1];
      expect(token).toBeDefined();
      await http().post('/auth/invite/check').send({ org: a.slug, token }).expect(200);
      // Whatever is asked: no way to be handed it instead.
      const again = await ask(a, person.id, { sendByEmail: false }).expect(202);
      expect(again.body).toEqual({ byEmail: true, expiresAt: expect.any(String) });
      expect(JSON.stringify(again.body)).not.toContain('token');
      expect(own.asked).toHaveLength(2);
      const entries = await clientLog(a, 'sign_in_link_created');
      expect(entries.slice(-3).map((e) => e.changes)).toEqual([
        { purpose: 'invitation' },
        { purpose: 'invitation', byEmail: true },
        { purpose: 'invitation', byEmail: true },
      ]);
      // Another client, whose email is still kept in the outbox, is handed its link.
      expect((await ask(b, other.id).expect(201)).body).toMatchObject({ token: expect.any(String), org: b.slug });
    });

    it('is handed over once the client’s mail service has refused, so that nobody is locked out', async () => {
      const person = await add(a, 'unsent');
      const refused = () => Object.assign(new Error('Invalid login: 535 bad'), { code: 'EAUTH', responseCode: 535 });
      const own = fake(refused, 'smtp');
      sending(() => own.sender);
      // Not sent: said so, the link voided, and the service paused.
      expect((await ask(a, person.id).expect(503)).body).toEqual({ code: 'link_not_sent' });
      expect(own.asked).toHaveLength(1);
      // Paused: its mail is not sent now, so the administrator is given the link.
      const handed = await ask(a, person.id).expect(201);
      expect(handed.body).toMatchObject({ token: expect.any(String) });
      expect(own.asked).toHaveLength(1);
      await http().post('/auth/invite/check').send({ org: a.slug, token: handed.body.token }).expect(200);
      // And while its credential is missing.
      worker.pauses.clear();
      delete process.env[credentialEnv];
      try {
        expect((await ask(a, person.id).expect(201)).body).toMatchObject({ token: expect.any(String) });
      } finally {
        process.env[credentialEnv] = 'the-relay-password';
      }
    });
  });

  describe('a deleted client (security review 45, C4)', () => {
    it('is given no mail settings and no test message; what it had can still be read', async () => {
      const gone = await bench.createHospital('gone');
      const settings = async () =>
        (await bench.owner.db.execute<{ n: number }>(sql`select count(*)::int as n from mail_client_settings where tenant_id = ${gone.id}`)).rows[0].n;
      await bench.owner.db.execute(sql`update tenants set status = 'deleted' where id = ${gone.id}`);
      try {
        const before = (await platformLog('mail_client_settings_updated')).length;
        const tests = (await platformLog('mail_test_sent')).length;
        expect((await portal('put', `/platform/tenants/${gone.id}/mail`).send(ownSender(relay.id)).expect(409)).body).toEqual({ code: 'client_deleted' });
        expect((await portal('put', `/platform/tenants/${gone.id}/mail`).send({ connectionId: null }).expect(409)).body).toEqual({ code: 'client_deleted' });
        expect(
          (await portal('post', `/platform/tenants/${gone.id}/mail/test`).send({ to: 'someone@test.example' }).expect(409)).body,
        ).toEqual({ code: 'client_deleted' });
        // What is malformed is still said first, and nothing was written.
        await portal('put', `/platform/tenants/${gone.id}/mail`).send({}).expect(400);
        expect(await settings()).toBe(0);
        expect(await platformLog('mail_client_settings_updated')).toHaveLength(before);
        expect(await platformLog('mail_test_sent')).toHaveLength(tests);
        expect(await clientLog(gone, 'mail_settings_changed')).toEqual([]);
        expect((await portal('get', `/platform/tenants/${gone.id}/mail`).expect(200)).body).toMatchObject({ tenantId: gone.id, connection: null });
      } finally {
        await bench.owner.db.execute(sql`update tenants set status = 'active' where id = ${gone.id}`);
      }
    });
  });

  describe('back to the deployment’s', () => {
    it('is audited in the client’s log', async () => {
      await portal('put', `/platform/tenants/${a.id}/mail`).send({ connectionId: null }).expect(200);
      const entries = await clientLog(a, 'mail_settings_changed');
      expect(entries.at(-1)?.changes).toMatchObject({ ownMailService: { from: true, to: false }, fromAddress: { from: 'quality@client-a.example', to: null } });
      expect((await portal('get', `/platform/tenants/${a.id}/mail`).expect(200)).body).toMatchObject({ connection: null, delivery: 'outbox' });
      // No client uses it now: it can be deactivated.
      await portal('patch', `/platform/mail/connections/${relay.id}`).send({ active: false }).expect(200);
    });
  });
});
