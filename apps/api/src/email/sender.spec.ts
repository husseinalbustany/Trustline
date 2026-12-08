import { once } from 'node:events';
import { createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { mailConfig } from './config.js';
import { ALLOW_PRIVATE_HOSTS_ENV, hostAllowedByName, isPublicAddress, publicSocket } from './mail-hosts.js';
import type { TenantDb } from '../database/tenant-db.service.js';
import { DEFAULT_ROUTE, MailRoutes, PAUSE_AFTER_REFUSAL_MS, PAUSE_AFTER_UNREACHABLE_MS, type ClientMail } from './mail-routes.js';
import { classifySmtpError, MailFailure, OutboxSender, SmtpSender, type MailSender, type OutgoingMail } from './sender.js';

/**
 * An SMTP server of the test's own, on this machine, that answers RCPT TO
 * (and MAIL FROM, and a login when it offers one) as told and keeps what it
 * is sent. No mail leaves the machine.
 */
async function fakeSmtp(
  rcptReply = '250 OK',
  { mailReply = '250 OK', authReply }: { mailReply?: string; authReply?: string } = {},
) {
  const received: { envelope: string[]; data: string }[] = [];
  const server: Server = createServer((socket: Socket) => {
    let buffer = '';
    let inData = false;
    let envelope: string[] = [];
    let data = '';
    socket.write('220 localhost ESMTP test\r\n');
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      for (;;) {
        if (inData) {
          const end = buffer.indexOf('\r\n.\r\n');
          if (end < 0) return;
          data += buffer.slice(0, end);
          buffer = buffer.slice(end + 5);
          inData = false;
          received.push({ envelope, data });
          envelope = [];
          data = '';
          socket.write('250 queued\r\n');
          continue;
        }
        const end = buffer.indexOf('\r\n');
        if (end < 0) return;
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        const verb = line.slice(0, 4).toUpperCase();
        if (verb === 'EHLO' || verb === 'HELO') {
          socket.write(authReply ? '250-localhost\r\n250-AUTH PLAIN\r\n250 8BITMIME\r\n' : '250-localhost\r\n250 8BITMIME\r\n');
        } else if (verb === 'AUTH') socket.write(`${authReply ?? '503 no auth'}\r\n`);
        else if (verb === 'MAIL') {
          envelope.push(line);
          socket.write(`${mailReply}\r\n`);
        } else if (verb === 'RCPT') {
          envelope.push(line);
          socket.write(`${rcptReply}\r\n`);
        } else if (verb === 'DATA') {
          inData = true;
          socket.write('354 go ahead\r\n');
        } else if (verb === 'QUIT') {
          socket.end('221 bye\r\n');
          return;
        } else socket.write('250 OK\r\n');
      }
    });
    socket.on('error', () => undefined);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { server, port: (server.address() as AddressInfo).port, received };
}

const senderFor = (port: number, credentials: Record<string, string> = {}) =>
  new SmtpSender(
    mailConfig({
      ...credentials,
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: String(port),
      SMTP_TLS: 'none',
      MAIL_FROM_ADDRESS: 'no-reply@trustline.example',
      MAIL_FROM_NAME: 'Trustline',
      WEB_BASE_URL: 'http://localhost:3000',
      EMAIL_LINK_SECRET: 'a-secret-of-at-least-thirty-two-characters!',
    }),
  );

const mail: OutgoingMail = {
  tenantId: '00000000-0000-4000-8000-000000000001',
  queueId: '00000000-0000-4000-8000-000000000002',
  to: 'person@hospital.example',
  subject: 'أُسندت إليك الحادثة INC-2026-00042',
  text: 'نص الرسالة',
  html: '<p dir="rtl">نص الرسالة</p>',
  messageId: '<00000000-0000-4000-8000-000000000002@trustline.example>',
  headers: {
    'List-Unsubscribe': '<http://localhost:3000/api/v1/email/unsubscribe/v1.a.b>',
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    'Auto-Submitted': 'auto-generated',
  },
};

describe('the SMTP sender', () => {
  it('hands a message over with its headers, its Message-ID and both bodies', async () => {
    const smtp = await fakeSmtp();
    const sender = senderFor(smtp.port);
    try {
      await sender.send(mail);
      expect(smtp.received).toHaveLength(1);
      const [{ envelope, data }] = smtp.received;
      expect(envelope).toEqual([
        expect.stringContaining('<no-reply@trustline.example>'),
        expect.stringContaining('<person@hospital.example>'),
      ]);
      expect(data).toMatch(/^Message-ID: <00000000-0000-4000-8000-000000000002@trustline\.example>$/m);
      expect(data).toMatch(/^List-Unsubscribe-Post: List-Unsubscribe=One-Click$/m);
      expect(data).toMatch(/^Auto-Submitted: auto-generated$/m);
      expect(data).toMatch(/^From: Trustline <no-reply@trustline\.example>$/m);
      // The Arabic subject, encoded as headers must be.
      expect(data).toMatch(/^Subject: =\?UTF-8\?/m);
      expect(data).toContain('multipart/alternative');
      expect(data).toContain('text/plain');
      expect(data).toContain('text/html');
    } finally {
      await sender.close();
      smtp.server.close();
    }
  });

  it('says to try again when the server refuses for now, and not when it refuses for good', async () => {
    for (const [reply, outcome, code] of [
      ['451 try later', 'retry', '451'],
      ['550 no such mailbox', 'permanent', '550'],
    ] as const) {
      const smtp = await fakeSmtp(reply);
      const sender = senderFor(smtp.port);
      try {
        const error = await sender.send(mail).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(MailFailure);
        expect(error).toMatchObject({ outcome, code });
        // Nothing of the message, the address or the server's words.
        expect((error as Error).message).toBe(`Mail not sent (${code})`);
      } finally {
        await sender.close();
        smtp.server.close();
      }
    }
  });

  it('says to try again, and to stop sending, when the server refuses the login', async () => {
    const smtp = await fakeSmtp('250 OK', { authReply: '535 5.7.8 Authentication credentials invalid' });
    const sender = senderFor(smtp.port, { SMTP_USER: 'trustline', SMTP_PASSWORD: 'not-the-password' });
    try {
      const error = await sender.send(mail).catch((e: unknown) => e);
      expect(error).toMatchObject({ outcome: 'retry', code: 'EAUTH', stopsSending: true });
      expect(smtp.received).toEqual([]);
    } finally {
      await sender.close();
      smtp.server.close();
    }
  });

  it.each([
    ['Postfix', '554 5.7.1 <person@hospital.example>: Relay access denied', '554'],
    ['Exchange', '550 5.7.54 SMTP; Unable to relay recipient in non-accepted domain', '550'],
  ])('says to try again, and to stop sending, when %s refuses to relay', async (_server, reply, code) => {
    const smtp = await fakeSmtp(reply);
    const sender = senderFor(smtp.port);
    try {
      const error = await sender.send(mail).catch((e: unknown) => e);
      expect(error).toMatchObject({ outcome: 'retry', code, stopsSending: true });
    } finally {
      await sender.close();
      smtp.server.close();
    }
  });

  it('says to try again when the server refuses the sender, which is not this message’s doing', async () => {
    const smtp = await fakeSmtp('250 OK', { mailReply: '553 5.7.1 Sender address rejected' });
    const sender = senderFor(smtp.port);
    try {
      const error = await sender.send(mail).catch((e: unknown) => e);
      expect(error).toMatchObject({ outcome: 'retry', code: '553', stopsSending: false });
    } finally {
      await sender.close();
      smtp.server.close();
    }
  });

  it('says to try again when the server cannot be reached', async () => {
    const smtp = await fakeSmtp();
    const { port } = smtp;
    smtp.server.close();
    await once(smtp.server, 'close');
    const sender = senderFor(port);
    try {
      const error = await sender.send(mail).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(MailFailure);
      expect((error as MailFailure).outcome).toBe('retry');
      expect((error as MailFailure).code).toMatch(/^E[A-Z]+$/);
      // The connection waits a while; this message's attempt counts.
      expect(error).toMatchObject({ pause: 'unreachable', stopsSending: false });
    } finally {
      await sender.close();
    }
  });

  it('pauses only the sender when the server refuses it at RCPT TO for its login (finding 4)', async () => {
    const smtp = await fakeSmtp('553 5.7.1 <person@hospital.example>: Sender address rejected: not owned by user relay-user');
    const sender = senderFor(smtp.port);
    try {
      const error = await sender.send(mail).catch((e: unknown) => e);
      expect(error).toMatchObject({ outcome: 'retry', code: '553', pause: 'sender', stopsSending: true });
    } finally {
      await sender.close();
      smtp.server.close();
    }
  });
});

describe('the outbox', () => {
  it('pauses nothing when it cannot keep a message: its failure is the database’s', async () => {
    const lost = Object.assign(new Error('Connection terminated'), { code: 'ECONNRESET' });
    const outbox = new OutboxSender({ withTenant: () => Promise.reject(lost) } as unknown as TenantDb);
    const error = await outbox.send(mail).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(MailFailure);
    expect(error).toMatchObject({ outcome: 'retry', code: 'ECONNRESET', pause: null, stopsSending: false });
  });
});

describe('what a failure pauses (findings 3 and 4)', () => {
  it.each([
    // The login: the whole connection.
    [{ code: 'EAUTH', responseCode: 535, command: 'AUTH PLAIN' }, 'login'],
    [{ code: 'ENOAUTH' }, 'login'],
    [{ responseCode: 530, code: 'EENVELOPE', command: 'RCPT TO', response: '530 5.7.0 Authentication required' }, 'login'],
    // The sender's standing at RCPT TO: that sender only.
    [{ responseCode: 553, code: 'EENVELOPE', command: 'RCPT TO', response: '553 5.7.1 <x@y.example>: Sender address rejected: not owned by user' }, 'sender'],
    [{ responseCode: 554, code: 'EENVELOPE', command: 'RCPT TO', response: '554 5.7.1 <x@y.example>: Relay access denied' }, 'sender'],
    [{ responseCode: 550, code: 'EENVELOPE', command: 'RCPT TO', response: '550 5.7.54 SMTP; Unable to relay recipient in non-accepted domain' }, 'sender'],
    // The server not reached, or silent: the whole connection, for less.
    [{ code: 'ETIMEDOUT', command: 'CONN', timeoutType: 'CONNECT_TIMEOUT' }, 'unreachable'],
    [{ code: 'ETIMEDOUT', command: 'CONN', timeoutType: 'SOCKET_TIMEOUT' }, 'unreachable'],
    [{ code: 'ECONNECTION', command: 'CONN' }, 'unreachable'],
    [{ code: 'ECONNECTION', command: 'EHLO', responseCode: 421, response: '421 4.3.2 Service not available' }, 'unreachable'],
    [{ code: 'ESOCKET', command: 'CONN' }, 'unreachable'],
    [{ code: 'EDNS', command: 'CONN' }, 'unreachable'],
    // What a client connection's own socket (mail-hosts.ts) hands back.
    [{ code: 'ECONNREFUSED' }, 'unreachable'],
    [{ code: 'EHOSTUNREACH' }, 'unreachable'],
    [{ code: 'ENOTFOUND' }, 'unreachable'],
    [{ code: 'EAI_AGAIN' }, 'unreachable'],
    [{ code: 'host_not_allowed' }, 'unreachable'],
    // This message's, or the server's for now: nothing paused.
    [{ responseCode: 451, code: 'EMESSAGE', command: 'DATA' }, null],
    [{ responseCode: 421, code: 'EENVELOPE', command: 'RCPT TO' }, null],
    [{ responseCode: 550, code: 'EENVELOPE', command: 'RCPT TO', response: '550 5.1.1 User unknown' }, null],
    [{ responseCode: 553, code: 'EENVELOPE', command: 'MAIL FROM', response: '553 5.7.1 Sender address rejected' }, null],
    [{ code: 'ETLS', responseCode: 554 }, null],
    [{ code: 'EPROTOCOL', responseCode: 503 }, null],
    [new Error('boom'), null],
  ])('%j', (error, pause) => {
    const failure = classifySmtpError(error);
    expect(failure.pause).toBe(pause);
    // Only a refusal goes back uncounted; a server not reached may have
    // taken the message, and its attempt counts.
    expect(failure.stopsSending).toBe(pause === 'login' || pause === 'sender');
  });
});

describe('the pauses of the mail services (MailRoutes)', () => {
  const deployment: MailSender = { mode: 'smtp', send: () => Promise.resolve(), close: () => Promise.resolve() };
  const routes = () =>
    new MailRoutes(
      deployment,
      mailConfig({ WEB_BASE_URL: 'https://trustline.example', EMAIL_LINK_SECRET: 'a-secret-of-at-least-thirty-two-characters!', MAIL_FROM_ADDRESS: 'No-Reply@Trustline.example' }),
    );
  const own = (from: string, connection = 'c1') => ({
    key: `connection:${connection}`,
    sender: deployment,
    from: { address: from, name: 'Client' },
    connectionId: connection,
    connectionKind: 'smtp' as const,
  });
  const theDeployment = { key: DEFAULT_ROUTE, sender: deployment, connectionId: null, connectionKind: null };
  const at = Date.parse('2026-12-01T08:00:00Z');
  const [A, B, C] = ['client-a', 'client-b', 'client-c'];

  it('pause a client’s connection for its clients only, never the deployment’s', () => {
    const r = routes();
    const a = own('quality@client-a.example');
    const b = own('quality@client-b.example');
    for (const failure of [new MailFailure('retry', 'EAUTH', 'login'), new MailFailure('retry', 'ETIMEDOUT', 'unreachable')]) {
      r.pauses.clear();
      expect(r.pause(A, a, failure, at)).not.toBeNull();
      expect(r.pauseOf(A, a, at)).toMatchObject({ reason: failure.pause, code: failure.code });
      // The connection's other client waits too: its server is the same.
      expect(r.pauseOf(B, b, at)).not.toBeNull();
      expect(r.pauseOf(C, own('quality@client-c.example', 'c2'), at)).toBeNull();
      expect(r.pauseOf(B, theDeployment, at)).toBeNull();
      expect([...r.pauses.keys()]).toEqual(['connection:c1']);
    }
  });

  it('pause a refused sender for its own client only, so that the clients sharing its connection go on (finding 4)', () => {
    const r = routes();
    const a = own('Quality@Client-A.example');
    expect(r.pause(A, a, new MailFailure('retry', '553', 'sender'), at)).toMatchObject({ reason: 'sender', until: at + PAUSE_AFTER_REFUSAL_MS });
    expect(r.pauseOf(A, own('quality@client-a.example'), at)).toMatchObject({ code: '553' });
    expect(r.pauseOf(B, own('quality@client-b.example'), at)).toBeNull();
    expect(r.pauseOf(B, theDeployment, at)).toBeNull();
    expect([...r.pauses.keys()]).toEqual([`connection:c1|from:quality@client-a.example|client:${A}`]);
  });

  it('pause one client only for a refusal of the deployment’s sender, which every client shares (security review of the API, M1)', () => {
    const r = routes();
    r.pause(A, theDeployment, new MailFailure('retry', '553', 'sender'), at);
    expect(r.pauseOf(A, theDeployment, at)).toMatchObject({ reason: 'sender', code: '553' });
    // A 5.7.x at RCPT TO may be about one of A's recipients: B goes on.
    expect(r.pauseOf(B, theDeployment, at)).toBeNull();
    expect(r.pauseOf(B, own('quality@client-b.example'), at)).toBeNull();
    expect([...r.pauses.keys()]).toEqual([`default|from:no-reply@trustline.example|client:${A}`]);
    // A refused login is the service's, whoever's email met it.
    r.pause(A, theDeployment, new MailFailure('retry', 'EAUTH', 'login'), at);
    expect(r.pauseOf(B, theDeployment, at)).toMatchObject({ reason: 'login' });
  });

  it('last as long as their reason says, and are said once', () => {
    const r = routes();
    const a = own('quality@client-a.example');
    expect(r.pause(A, a, new MailFailure('retry', 'ETIMEDOUT', 'unreachable'), at)?.until).toBe(at + PAUSE_AFTER_UNREACHABLE_MS);
    expect(PAUSE_AFTER_UNREACHABLE_MS).toBeLessThan(PAUSE_AFTER_REFUSAL_MS);
    // A second failure while it runs makes no new pause; a refusal
    // replaces one for a server not reached, whose wait is shorter.
    expect(r.pause(A, a, new MailFailure('retry', 'ESOCKET', 'unreachable'), at + 1_000)).toBeNull();
    expect(r.pause(A, a, new MailFailure('retry', 'EAUTH', 'login'), at + 1_000)).toMatchObject({ reason: 'login', until: at + 1_000 + PAUSE_AFTER_REFUSAL_MS });
    expect(r.pauseOf(A, a, at + PAUSE_AFTER_REFUSAL_MS)).not.toBeNull();
    expect(r.pauseOf(A, a, at + 1_000 + PAUSE_AFTER_REFUSAL_MS)).toBeNull();
    // A failure that pauses nothing.
    expect(r.pause(A, a, new MailFailure('retry', '451'), at)).toBeNull();
  });
});

describe('a client’s own mail connection (docs/specs/email.md, “Per-client mail delivery”)', () => {
  const ENV = 'MAIL_CREDENTIAL_SPEC_CONNECTION';
  const deployment: MailSender = { mode: 'outbox', send: () => Promise.resolve(), close: () => Promise.resolve() };
  const routesFor = (env: Record<string, string> = {}) =>
    new MailRoutes(
      deployment,
      mailConfig({ WEB_BASE_URL: 'https://trustline.example', EMAIL_LINK_SECRET: 'a-secret-of-at-least-thirty-two-characters!', ...env }),
    );
  const client = (port: number, over: Partial<ClientMail['connection']> = {}): ClientMail => ({
    connection: {
      id: '00000000-0000-4000-8000-0000000000c1',
      name: 'Spec relay',
      kind: 'smtp',
      host: '127.0.0.1',
      port,
      tls: 'none',
      username: 'relay-user',
      credentialEnv: ENV,
      active: true,
      ...over,
    },
    fromAddress: 'quality@client.example',
    fromName: 'Client Quality',
    replyTo: 'answers@client.example',
  });
  // The fake server is on this machine: allowed here, as in development,
  // and the credential pinned to it.
  beforeEach(() => {
    process.env[ALLOW_PRIVATE_HOSTS_ENV] = 'true';
    process.env[`${ENV}_HOST`] = '127.0.0.1';
  });
  afterEach(() => {
    delete process.env[ENV];
    delete process.env[`${ENV}_HOST`];
    delete process.env[ALLOW_PRIVATE_HOSTS_ENV];
  });

  it('sends through the connection, logged in with the credential its variable holds, from the client’s own sender', async () => {
    const smtp = await fakeSmtp('250 OK', { authReply: '235 2.7.0 Authentication successful' });
    process.env[ENV] = 'spec-key';
    const routes = routesFor();
    try {
      const route = routes.resolve(client(smtp.port));
      if ('held' in route) throw new Error('held');
      expect(route.key).toBe('connection:00000000-0000-4000-8000-0000000000c1');
      expect(route.sender.mode).toBe('smtp');
      // One transport per connection, kept.
      expect((routes.resolve(client(smtp.port)) as { sender: MailSender }).sender).toBe(route.sender);
      await route.sender.send({ ...mail, from: route.from, replyTo: route.replyTo });
      const [{ envelope, data }] = smtp.received;
      expect(envelope[0]).toContain('<quality@client.example>');
      expect(data).toMatch(/^From: Client Quality <quality@client\.example>$/m);
      expect(data).toMatch(/^Reply-To: answers@client\.example$/m);
      await route.sender.verify?.();
      // Another credential: another transport.
      process.env[ENV] = 'another-key';
      expect((routes.resolve(client(smtp.port)) as { sender: MailSender }).sender).not.toBe(route.sender);
    } finally {
      await routes.onModuleDestroy();
      smtp.server.close();
    }
  });

  it('says why a check of the login fails, by its code only', async () => {
    const smtp = await fakeSmtp('250 OK', { authReply: '535 5.7.8 Authentication credentials invalid' });
    process.env[ENV] = 'wrong-key';
    const routes = routesFor();
    try {
      const route = routes.resolve(client(smtp.port));
      if ('held' in route) throw new Error('held');
      const error = await route.sender.verify?.().catch((e: unknown) => e);
      expect(error).toMatchObject({ outcome: 'retry', code: 'EAUTH', stopsSending: true });
    } finally {
      await routes.onModuleDestroy();
      smtp.server.close();
    }
  });

  it('holds a client whose connection’s credential is not set or that is deactivated, and makes no transport', () => {
    const routes = routesFor();
    let built = 0;
    routes.build = () => {
      built += 1;
      return deployment;
    };
    expect(routes.resolve(client(25))).toMatchObject({ held: 'credentials_missing', credentialEnv: ENV });
    process.env[ENV] = 'set';
    expect(routes.resolve(client(25, { active: false }))).toMatchObject({ held: 'connection_inactive' });
    expect(built).toBe(0);
    // A connection with no login needs no credential.
    expect(routes.resolve(client(25, { username: null, credentialEnv: null }))).toMatchObject({ key: expect.stringMatching(/^connection:/) });
    expect(built).toBe(1);
  });

  it('uses a credential only for the host it is pinned to on the server (security review, finding 2)', () => {
    const routes = routesFor();
    let built = 0;
    routes.build = () => {
      built += 1;
      return deployment;
    };
    process.env[ENV] = 'set';
    process.env[`${ENV}_HOST`] = 'smtp.other.example';
    expect(routes.resolve(client(25))).toMatchObject({ held: 'credential_host_mismatch', credentialEnv: ENV });
    // Never even in the settings a transport would be made with.
    expect(routes.smtpOf(client(25).connection).auth).toBeNull();
    // With no pin, a credential belongs to SendGrid's relay, and only to it.
    delete process.env[`${ENV}_HOST`];
    expect(routes.resolve(client(25))).toMatchObject({ held: 'credential_host_mismatch' });
    expect(routes.credentialProblem({ host: 'smtp.sendgrid.net', credentialEnv: ENV })).toBeNull();
    // Compared without case or a final dot.
    process.env[`${ENV}_HOST`] = 'SMTP.Mail.Example.';
    expect(routes.credentialProblem({ host: 'smtp.mail.example', credentialEnv: ENV })).toBeNull();
    expect(built).toBe(0);
  });

  it('holds a client whose connection is on the deployment’s own network, unless allowed outside production (finding 10)', () => {
    delete process.env[ALLOW_PRIVATE_HOSTS_ENV];
    process.env[ENV] = 'set';
    const routes = routesFor();
    routes.build = () => {
      throw new Error('no transport');
    };
    expect(routes.resolve(client(25))).toMatchObject({ held: 'host_not_allowed' });
  });

  it('connects only to public addresses, whatever a name resolves to', async () => {
    delete process.env[ALLOW_PRIVATE_HOSTS_ENV];
    const smtp = await fakeSmtp();
    let connections = 0;
    smtp.server.on('connection', () => {
      connections += 1;
    });
    const sender = new SmtpSender({
      smtp: { host: '127.0.0.1', port: smtp.port, tls: 'none', auth: null },
      from: { address: 'no-reply@trustline.example', name: 'Trustline' },
      getSocket: publicSocket(),
    });
    try {
      const error = await sender.verify?.().catch((e: unknown) => e);
      expect(classifySmtpError(error).code).toBe('host_not_allowed');
      expect(connections).toBe(0);
    } finally {
      await sender.close();
      smtp.server.close();
    }
    // A name is refused by its addresses, before any connection.
    const refused = await new Promise<Error | null>((resolve) => publicSocket()({ host: 'localhost', port: 25 }, (e) => resolve(e)));
    expect(refused).toMatchObject({ code: 'host_not_allowed' });
  });

  it('keeps a client’s email in the outbox, with its sender, where nothing may be sent or its links would not work', () => {
    process.env[ENV] = 'set';
    for (const routes of [routesFor({ MAIL_TRANSPORT: 'outbox' }), new MailRoutes(deployment, mailConfig({}))]) {
      expect(routes.resolve(client(25))).toEqual({
        key: 'default',
        sender: deployment,
        from: { address: 'quality@client.example', name: 'Client Quality' },
        replyTo: 'answers@client.example',
        connectionId: '00000000-0000-4000-8000-0000000000c1',
        connectionKind: 'smtp',
      });
    }
    // No settings: the deployment's, with its own sender.
    expect(routesFor().resolve(null)).toEqual({ key: 'default', sender: deployment, connectionId: null, connectionKind: null });
  });
});

describe('classifying a failure', () => {
  it.each([
    // This message or this recipient, refused for good.
    [{ responseCode: 550, code: 'EENVELOPE', command: 'RCPT TO' }, 'permanent', '550', false],
    [{ responseCode: 550, code: 'EENVELOPE', command: 'RCPT TO', response: '550 5.1.1 <x@y.example>: Recipient address rejected: User unknown in local recipient table' }, 'permanent', '550', false],
    [{ responseCode: 552, code: 'EENVELOPE', command: 'RCPT TO', response: '552 5.2.2 Mailbox full' }, 'permanent', '552', false],
    [{ responseCode: 550, code: 'EENVELOPE', command: 'RCPT TO', response: '550 5.1.10 RESOLVER.ADR.RecipientNotFound; Recipient not found by SMTP address lookup' }, 'permanent', '550', false],
    // Refused to relay for this sender (Postfix, Exchange), or a login
    // required, at RCPT TO: the configuration's (security review 9,
    // finding 1). Tried again, and the run stops.
    [{ responseCode: 554, code: 'EENVELOPE', command: 'RCPT TO', response: '554 5.7.1 <x@y.example>: Relay access denied' }, 'retry', '554', true],
    [{ responseCode: 550, code: 'EENVELOPE', command: 'RCPT TO', response: '550 5.7.54 SMTP; Unable to relay recipient in non-accepted domain' }, 'retry', '550', true],
    [{ responseCode: 530, code: 'EENVELOPE', command: 'RCPT TO', response: '530 5.7.0 Authentication required' }, 'retry', '530', true],
    [{ responseCode: 530, code: 'EENVELOPE', command: 'RCPT TO' }, 'retry', '530', true],
    // Other 5xx at RCPT TO with no sign that the address is at fault.
    [{ responseCode: 554, code: 'EENVELOPE', command: 'RCPT TO' }, 'retry', '554', false],
    [{ responseCode: 554, code: 'EENVELOPE', command: 'RCPT TO', response: '554 5.4.4 Unable to route' }, 'retry', '554', false],
    [{ responseCode: 554, code: 'EMESSAGE', command: 'DATA' }, 'permanent', '554', false],
    // For now.
    [{ responseCode: 421, code: 'EENVELOPE', command: 'RCPT TO' }, 'retry', '421', false],
    [{ responseCode: 451, code: 'EMESSAGE', command: 'DATA' }, 'retry', '451', false],
    // The configuration or the server, whatever the reply code and
    // nodemailer's own `permanent` say (security review 8, M1): the login
    // refused (nodemailer's own shape), no login, TLS, the protocol, the
    // connection, and the sender refused at MAIL FROM.
    [{ code: 'EAUTH', responseCode: 535, permanent: true, command: 'AUTH PLAIN' }, 'retry', 'EAUTH', true],
    [{ code: 'ENOAUTH', permanent: true }, 'retry', 'ENOAUTH', true],
    [{ code: 'EENVELOPE', responseCode: 530, permanent: true, command: 'MAIL FROM' }, 'retry', '530', false],
    [{ code: 'EENVELOPE', responseCode: 550, permanent: true, command: 'MAIL FROM' }, 'retry', '550', false],
    [{ code: 'EENVELOPE', responseCode: 553, permanent: true, command: 'MAIL FROM' }, 'retry', '553', false],
    [{ code: 'ETLS', responseCode: 554, permanent: true }, 'retry', '554', false],
    [{ code: 'EPROTOCOL', responseCode: 503 }, 'retry', '503', false],
    [{ code: 'ECONNECTION' }, 'retry', 'ECONNECTION', false],
    [{ permanent: true, responseCode: 552 }, 'retry', '552', false],
    [{ code: 'a code with spaces and an@address' }, 'retry', 'unknown', false],
    [new Error('boom'), 'retry', 'unknown', false],
    [null, 'retry', 'unknown', false],
  ])('%j', (error, outcome, code, stopsSending) => {
    expect(classifySmtpError(error)).toMatchObject({ outcome, code, stopsSending });
  });
});

describe('the hosts a client’s own connection may reach', () => {
  it('are on the public internet', () => {
    for (const address of ['192.0.2.10', '203.0.113.5', '10.1.2.3', '172.16.0.1', '192.168.0.1', '127.0.0.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', '::', 'fe80::1', 'fd00::1', '::ffff:10.0.0.1', '::ffff:127.0.0.1', 'not-an-address']) {
      expect(isPublicAddress(address), address).toBe(false);
    }
    for (const address of ['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111', '::ffff:8.8.8.8']) {
      expect(isPublicAddress(address), address).toBe(true);
    }
  });

  it('are not reached through an IPv6 address that carries or hides an IPv4 one (security review of the API, L6)', () => {
    for (const address of [
      // IPv4-compatible (::/96), whatever IPv4 address it carries.
      '::8.8.8.8',
      '::808:808',
      '::a00:1',
      // Local-use translation (64:ff9b:1::/48), and Teredo (2001::/32).
      '64:ff9b:1::a00:1',
      '64:ff9b:1:ffff::1',
      '2001:0:4136:e378:8000:63bf:3fff:fdd2',
      '2001::1',
      // 6to4 of a private, loopback or metadata address.
      '2002:a00:1::1',
      '2002:7f00:1::',
      '2002:c0a8:101::5',
      '2002:a9fe:a9fe::1',
      '2002:0a00:0001:0000:0000:0000:0000:0001',
      '2002:a00:1::10.0.0.1',
    ]) {
      expect(isPublicAddress(address), address).toBe(false);
    }
    // 6to4 of a public address is judged as that address; other 2001::/16
    // networks are not Teredo.
    for (const address of ['2002:808:808::1', '2002:0101:0101::', '2001:4860:4860::8888', '2001:db9::1']) {
      expect(isPublicAddress(address), address).toBe(true);
    }
  });

  it('are not addresses kept for relays, documentation, identifiers or a site’s own network (security review 45, C2)', () => {
    for (const address of [
      // 6to4 relay anycast (192.88.99.0/24), also written as IPv6.
      '192.88.99.1',
      '192.88.99.255',
      '::ffff:192.88.99.1',
      '2002:c058:6301::1',
      // Site-local (fec0::/10).
      'fec0::1',
      'feff:ffff::1',
      // ORCHIDv2 (2001:20::/28).
      '2001:20::1',
      '2001:2f:ffff::1',
      // Documentation (3fff::/20), segment routing (5f00::/16).
      '3fff::1',
      '3fff:fff:ffff::1',
      '5f00::1',
      '5f00:ffff::1',
    ]) {
      expect(isPublicAddress(address), address).toBe(false);
    }
    // Their neighbours are ordinary addresses.
    for (const address of ['192.88.98.1', '192.88.100.1', '2001:30::1', '3fff:1000::1', '5f01::1', '2a00:1450:4001::1']) {
      expect(isPublicAddress(address), address).toBe(true);
    }
  });

  it('are named with a dot, or by a public address, unless allowed outside production', () => {
    for (const host of ['postgres', 'localhost', 'mail.localhost', 'MAIL.LOCALHOST.', '127.0.0.1', '10.0.0.5', '169.254.169.254']) {
      expect(hostAllowedByName(host, {}), host).toBe(false);
    }
    for (const host of ['smtp.sendgrid.net', 'smtp.mail.example', '8.8.8.8']) {
      expect(hostAllowedByName(host, {}), host).toBe(true);
    }
    expect(hostAllowedByName('postgres', { [ALLOW_PRIVATE_HOSTS_ENV]: 'true', NODE_ENV: 'development' })).toBe(true);
    expect(hostAllowedByName('postgres', { [ALLOW_PRIVATE_HOSTS_ENV]: 'true', NODE_ENV: 'production' })).toBe(false);
  });
});
