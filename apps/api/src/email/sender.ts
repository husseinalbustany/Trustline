import type { Socket } from 'node:net';
import { createTransport } from 'nodemailer';
import { TenantDb } from '../database/tenant-db.service.js';
import { emailOutbox } from '../database/schema.js';
import type { MailMode, SmtpSettings } from './config.js';

/** One email, ready to go: rendered, addressed, with its headers. */
export type OutgoingMail = {
  tenantId: string;
  /** The queue row it is sent for. */
  queueId: string;
  to: string;
  subject: string;
  text: string;
  html: string;
  /** The same on every attempt of this message. */
  messageId: string;
  headers: Record<string, string>;
  /** Files carried as they are (a deletion certificate and its signature). Never read from disk. */
  attachments?: { filename: string; content: Buffer; contentType: string }[];
  /**
   * The sender, when not the sender's own: a client's own address, sent
   * through its own connection (docs/specs/email.md, "Per-client mail
   * delivery").
   */
  from?: { address: string; name: string };
  /** Where answers go, when not to the sender. */
  replyTo?: string;
};

/**
 * Where email goes. One interface, chosen by configuration
 * (docs/specs/email.md, section 5): SMTP, or the outbox when no mail service
 * is configured. Another mail service (an HTTP API) is another
 * implementation of this.
 *
 * `send` resolves once the message is handed over (or kept), and throws a
 * `MailFailure` saying whether to try again otherwise.
 */
export interface MailSender {
  readonly mode: MailMode;
  send(mail: OutgoingMail): Promise<void>;
  /** Connects and logs in, sending nothing; a `MailFailure` otherwise. SMTP only. */
  verify?(): Promise<void>;
  close(): Promise<void>;
}

export const MAIL_SENDER = Symbol('MAIL_SENDER');
export const MAIL_CONFIG = Symbol('MAIL_CONFIG');

/**
 * What a failure pauses, for a while, every message through the same mail
 * service would meet (docs/specs/email.md, "Per-client mail delivery",
 * "Sending"):
 *
 * - `login`: the login refused, or a login required: the whole connection
 *   (its route), so that a wrong password is not tried again and again;
 * - `sender`: a refusal at RCPT TO about the sender's standing (5.7.x):
 *   that sender through that connection only, so that the other clients
 *   that share the connection go on;
 * - `unreachable`: the server could not be reached or stopped answering:
 *   the whole connection, for a shorter while, so that its queue does not
 *   wait out a timeout for every message.
 */
export type MailPauseReason = 'login' | 'sender' | 'unreachable';

/**
 * A message not handed over. `retry`: nothing says it was refused for good
 * (no answer, a temporary refusal, or a refusal of the server or of the
 * sender rather than of this message); `permanent`: the server refused this
 * message or its recipient and would again. `code` is the error's code or
 * the server's reply code, never its text, which can hold an address.
 * `pause`: what the failure pauses (MailPauseReason), or null.
 * `stopsSending`: the server refused the login, or refused this sender, so
 * that every other message would be refused the same way: the message goes
 * back with no attempt counted (EmailWorker). Not for `unreachable`, whose
 * message may have reached the server: its attempt counts.
 */
export class MailFailure extends Error {
  readonly stopsSending: boolean;

  constructor(
    readonly outcome: 'retry' | 'permanent',
    readonly code: string,
    readonly pause: MailPauseReason | null = null,
  ) {
    super(`Mail not sent (${code})`);
    this.name = 'MailFailure';
    this.stopsSending = pause === 'login' || pause === 'sender';
  }
}

const CODE = /^[A-Za-z0-9_]{1,40}$/;

// The login refused, or no login offered: the configuration, not the message.
const LOGIN_REFUSED = new Set(['EAUTH', 'ENOAUTH']);

/**
 * The server not reached, or gone silent (security review of the email
 * worker, finding 3): nodemailer's own codes for the connection, a timeout
 * and DNS, the system's codes a client connection's socket (mail-hosts.ts)
 * hands back as they are, and a host whose address may not be reached.
 */
const UNREACHABLE = new Set([
  'ETIMEDOUT',
  'ECONNECTION',
  'ESOCKET',
  'EDNS',
  'ECONNREFUSED',
  'ECONNRESET',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EPIPE',
  'host_not_allowed',
]);

// The enhanced status code (RFC 3463) at the start of a reply: `5.1.1` of
// "550 5.1.1 User unknown". Read only for its class: the text is never kept.
const ENHANCED = /^\d{3}[ -]([245])\.(\d{1,3})\.\d{1,3}\b/;

/**
 * How an error from the SMTP client is taken (security reviews 8, M1, and
 * 9, finding 1). Permanent only when the server refused this message or
 * this recipient:
 *
 * - at RCPT TO (`EENVELOPE`), a 5xx whose enhanced status is about the
 *   address (5.1.x), the mailbox (5.2.x) or the mail system (5.3.x); with
 *   no enhanced status, 550, 551, 552 or 553;
 * - after DATA (`EMESSAGE`), any 5xx: the message itself was refused.
 *
 * A refusal at RCPT TO that is about the sender's standing (530, or any
 * 5.7.x: "Relay access denied", "Unable to relay", "Authentication
 * required") is the configuration's, as a refused login is: tried again,
 * and nothing more is sent for a while (`stopsSending`): through the
 * connection for 530 (a login required, as `EAUTH`), from that sender
 * through it for any other 5.7.x (`553 5.7.1` sender not owned by the
 * login, security review of the email worker, finding 4). Everything else
 * is tried again, whatever its reply code or nodemailer's own `permanent`:
 * a refused or missing login (`EAUTH` 535, `ENOAUTH`), TLS, the protocol,
 * the connection, and a refusal at MAIL FROM. A server not reached
 * (UNREACHABLE) pauses the connection too (`unreachable`), its attempt
 * counted.
 */
export function classifySmtpError(error: unknown): MailFailure {
  if (error instanceof MailFailure) return error;
  const e = (error ?? {}) as {
    code?: unknown;
    responseCode?: unknown;
    command?: unknown;
    response?: unknown;
  };
  const reply = typeof e.responseCode === 'number' ? e.responseCode : null;
  const own = typeof e.code === 'string' && CODE.test(e.code) ? e.code : null;
  const command = typeof e.command === 'string' ? e.command.toUpperCase() : '';
  const enhanced =
    typeof e.response === 'string' ? ENHANCED.exec(e.response.trim()) : null;
  const subject = enhanced && enhanced[1] === '5' ? Number(enhanced[2]) : null;
  const refused = reply !== null && reply >= 500 && reply < 600;
  const atRcpt = own === 'EENVELOPE' && command.startsWith('RCPT');

  const login = own !== null && LOGIN_REFUSED.has(own);
  const relayRefused = atRcpt && refused && (reply === 530 || subject === 7);
  const recipientRefused =
    atRcpt &&
    refused &&
    !relayRefused &&
    (subject !== null
      ? subject === 1 || subject === 2 || subject === 3
      : reply === 550 || reply === 551 || reply === 552 || reply === 553);
  const messageRefused = own === 'EMESSAGE' && refused;

  // The code that says most: a login refused by name, else the reply.
  const code = login ? own : reply !== null ? String(reply) : (own ?? 'unknown');
  const permanent = recipientRefused || messageRefused;
  const pause: MailPauseReason | null =
    login || (relayRefused && reply === 530)
      ? 'login'
      : relayRefused
        ? 'sender'
        : !permanent && own !== null && UNREACHABLE.has(own)
          ? 'unreachable'
          : null;
  return new MailFailure(permanent ? 'permanent' : 'retry', code, pause);
}

/** Through an SMTP server, over a small pool of connections. */
export class SmtpSender implements MailSender {
  readonly mode = 'smtp' as const;
  private readonly transport;

  /**
   * `config.from` is the sender of every message that names none of its
   * own: the deployment's, for the deployment's server. `config.getSocket`
   * makes the connection instead of nodemailer: for a client's own
   * connection, to a public address only (mail-hosts.ts).
   */
  constructor(
    private readonly config: {
      smtp: SmtpSettings | null;
      from: { address: string; name: string };
      getSocket?: (options: { host?: string; port?: number }, callback: (error: Error | null, socketOptions?: { connection: Socket }) => void) => void;
    },
  ) {
    const smtp = config.smtp!;
    this.transport = createTransport({
      ...(config.getSocket && { getSocket: config.getSocket }),
      pool: true,
      maxConnections: 2,
      host: smtp.host,
      port: smtp.port,
      secure: smtp.tls === 'implicit',
      requireTLS: smtp.tls === 'starttls',
      ignoreTLS: smtp.tls === 'none',
      ...(smtp.auth && { auth: { user: smtp.auth.user, pass: smtp.auth.pass } }),
      // Certificates are always checked; nothing older than TLS 1.2.
      tls: { minVersion: 'TLSv1.2', rejectUnauthorized: true },
      // Short enough that no send outlasts a claim (see EmailWorker).
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 30_000,
      // Nothing about a message or a credential goes to any log.
      logger: false,
      debug: false,
      // The message is built here, from text only: nodemailer reads no file
      // and fetches no address for it.
      disableFileAccess: true,
      disableUrlAccess: true,
    });
  }

  async send(mail: OutgoingMail) {
    try {
      const from = mail.from ?? this.config.from;
      await this.transport.sendMail({
        from: { name: from.name, address: from.address },
        ...(mail.replyTo && { replyTo: mail.replyTo }),
        to: mail.to,
        subject: mail.subject,
        text: mail.text,
        html: mail.html,
        messageId: mail.messageId,
        headers: mail.headers,
        ...(mail.attachments && {
          attachments: mail.attachments.map((a) => ({ filename: a.filename, content: a.content, contentType: a.contentType })),
        }),
        disableFileAccess: true,
        disableUrlAccess: true,
      });
    } catch (error) {
      throw classifySmtpError(error);
    }
  }

  /**
   * Connects and logs in, sending nothing: whether the server takes this
   * configuration. Throws a `MailFailure`, as `send` does, otherwise.
   */
  async verify() {
    try {
      await this.transport.verify();
    } catch (error) {
      throw classifySmtpError(error);
    }
  }

  close() {
    this.transport.close();
    return Promise.resolve();
  }
}

/**
 * Keeps each email in `email_outbox`, fully rendered, and sends nothing:
 * what the API does until a mail service is configured. Keeping one twice
 * keeps it once.
 */
export class OutboxSender implements MailSender {
  readonly mode = 'outbox' as const;

  constructor(private readonly tenantDb: TenantDb) {}

  async send(mail: OutgoingMail) {
    try {
      await this.keep(mail);
    } catch (error) {
      // The database's failure, never a mail service's: tried again, and
      // nothing is paused for it (a lost database connection's ECONNRESET
      // would otherwise read as a mail server not reached).
      throw new MailFailure('retry', classifySmtpError(error).code);
    }
  }

  private async keep(mail: OutgoingMail) {
    await this.tenantDb.withTenant(mail.tenantId, async (tx) => {
      await tx
        .insert(emailOutbox)
        .values({
          tenantId: mail.tenantId,
          queueId: mail.queueId,
          toAddress: mail.to,
          subject: mail.subject,
          textBody: mail.text,
          htmlBody: mail.html,
          headers: {
            'Message-ID': mail.messageId,
            // Who it would have come from, when not the deployment's sender.
            ...(mail.from && { From: `"${mail.from.name}" <${mail.from.address}>` }),
            ...(mail.replyTo && { 'Reply-To': mail.replyTo }),
            ...mail.headers,
          },
        })
        .onConflictDoNothing();
    });
  }

  close() {
    return Promise.resolve();
  }
}
