import { createHash } from 'node:crypto';
import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import type { Database, Transaction } from '../database/client.js';
import { mailClientSettings, mailConnections } from '../database/schema.js';
import type { MailConfig, SmtpSettings, SmtpTls } from './config.js';
import { hostAllowedByName, publicSocket } from './mail-hosts.js';
import { MAIL_CONFIG, MAIL_SENDER, SmtpSender, type MailFailure, type MailPauseReason, type MailSender } from './sender.js';

/**
 * How long sending waits, in every client that uses that mail service,
 * after it refused the login or to relay (security review 9, finding 2):
 * long enough not to send a wrong password every 30 seconds, which can lock
 * the account at the mail service, and short enough for a corrected
 * configuration to be found soon.
 */
export const PAUSE_AFTER_REFUSAL_MS = 5 * 60_000;
/**
 * How long sending waits through a mail service that could not be reached
 * (security review of the email worker, finding 3): long enough that a
 * server that drops packets costs one connect timeout, not one per queued
 * email, and short enough that a blip delays nothing much. Four runs of
 * the worker.
 */
export const PAUSE_AFTER_UNREACHABLE_MS = 2 * 60_000;

/** A pause of a mail service, or of one sender through it: until when, why, and the code that started it. */
export type MailPause = { until: number; reason: MailPauseReason; code: string };

/**
 * Only variables of this form may hold a mail connection's credential
 * (docs/specs/email.md, "Per-client mail delivery"), so that no connection
 * can be pointed at another secret of the deployment.
 */
export const MAIL_CREDENTIAL_ENV = /^MAIL_CREDENTIAL_[A-Z0-9_]{1,50}$/;

/**
 * A variable a connection may name for its credential: of the form above,
 * and not the host a credential is pinned to (`…_HOST`).
 */
export const isCredentialName = (name: string) => MAIL_CREDENTIAL_ENV.test(name) && !name.endsWith('_HOST');

/** What a SendGrid connection always is: its SMTP relay, logged in as `apikey` with an API key. */
export const SENDGRID = { host: 'smtp.sendgrid.net', port: 587, tls: 'starttls', username: 'apikey' } as const;

/** The route of the deployment's own mail service, by which its pause is known. */
export const DEFAULT_ROUTE = 'default';

/** A connection's columns: never more than these leave the database. */
export const mailConnectionColumns = {
  id: mailConnections.id,
  name: mailConnections.name,
  kind: mailConnections.kind,
  host: mailConnections.host,
  port: mailConnections.port,
  tls: mailConnections.tls,
  username: mailConnections.username,
  credentialEnv: mailConnections.credentialEnv,
  active: mailConnections.active,
};

export type MailConnectionRow = {
  id: string;
  name: string;
  kind: 'smtp' | 'sendgrid';
  host: string;
  port: number;
  tls: string;
  username: string | null;
  credentialEnv: string | null;
  active: boolean;
};

/** A client's own mail settings, with its connection. */
export type ClientMail = {
  connection: MailConnectionRow;
  fromAddress: string;
  fromName: string;
  replyTo: string | null;
};

/** How one client's email goes out now. */
export type MailRoute = {
  /** `default`, or `connection:<id>`: what a refused login pauses. */
  key: string;
  sender: MailSender;
  /** The client's own sender; none: the sender's own (the deployment's). */
  from?: { address: string; name: string };
  replyTo?: string;
  /** The client's connection, if it has one, even when kept in the outbox. */
  connectionId: string | null;
  /** Its kind, for the sent-email log, which never names the connection itself. */
  connectionKind: MailConnectionRow['kind'] | null;
};

/**
 * A client whose own connection cannot send: its credential's variable is
 * not set or belongs to another host, its host is not one on the internet,
 * it has no login in production (`loginRequired`), or Trustline deactivated
 * it. Its email waits, as for a refused login; nobody else's does.
 */
export type MailHeld = {
  held: CredentialProblem | 'connection_inactive' | 'host_not_allowed' | 'login_required';
  key: string;
  connectionId: string;
  connectionKind: MailConnectionRow['kind'];
  credentialEnv: string | null;
};

const routeKey = (connectionId: string) => `connection:${connectionId}`;

/**
 * Why a connection's credential may not be used: its variable is not set,
 * or the credential belongs to another host (security review of mail
 * connections, finding 2).
 */
export type CredentialProblem = 'credentials_missing' | 'credential_host_mismatch';

/**
 * Whether a connection lacks the login production requires (security
 * review 45, M1): only a credential pins a connection to the host it
 * belongs to. Asked where a connection is made or edited (mail-input.ts),
 * and of a row that was there before the rule, or was written outside
 * production, where it is given to a client and where it would send
 * (security review 47, M1).
 */
export const loginRequired = (connection: { credentialEnv: string | null }, env: NodeJS.ProcessEnv = process.env) =>
  connection.credentialEnv === null && env.NODE_ENV === 'production';

/**
 * Which mail service each client's email goes through (docs/specs/email.md,
 * "Per-client mail delivery"): the deployment's (MAIL_SENDER), or the
 * client's own connection, with its own sender. One SMTP transport per
 * connection, made when first used and kept, made again when the
 * connection's server, login or credential changes, and closed when the
 * application stops.
 *
 * The credential is read from the variable the connection names, when its
 * transport is made, and goes no further than the transport: never logged,
 * stored or returned.
 */
@Injectable()
export class MailRoutes implements OnModuleDestroy {
  /**
   * `MAIL_TRANSPORT=outbox`: every client's email is kept in the outbox,
   * whatever its connection. A field so that a test can route through a
   * sender of its own.
   */
  forceOutbox: boolean;
  /**
   * What stops any client's own connection from sending (MailConfig): then
   * its email is kept in the outbox, as the deployment's is. A field, as
   * above.
   */
  ownConnectionProblems: string[];
  /**
   * Makes a connection's sender, which connects to public addresses only
   * (mail-hosts.ts). A test may put another in its place.
   */
  build: (smtp: SmtpSettings) => MailSender = (smtp) => new SmtpSender({ smtp, from: this.config.from, getSocket: publicSocket() });

  private readonly made = new Map<string, { fingerprint: string; sender: MailSender }>();

  /**
   * Until when nothing is sent through a mail service, by its route
   * (`default`, or `connection:<id>`), or from one sender through it (the
   * route's key and the sender's address), after it refused or could not
   * be reached. For this process, shared by the worker and every request
   * that sends (security review of the email worker, finding 11); another
   * process finds out the same way, once.
   */
  readonly pauses = new Map<string, MailPause>();

  constructor(
    @Inject(MAIL_SENDER) private readonly deployment: MailSender,
    @Inject(MAIL_CONFIG) private readonly config: MailConfig,
  ) {
    this.forceOutbox = config.forcedOutbox;
    this.ownConnectionProblems = [...config.ownConnectionProblems];
  }

  /** Whether the variable a connection names is set, or it needs none. Never its value. */
  credentialPresent(credentialEnv: string | null) {
    if (credentialEnv === null) return true;
    return isCredentialName(credentialEnv) && !!process.env[credentialEnv]?.trim();
  }

  /**
   * The host a credential belongs to, set beside it on the server as
   * `<variable>_HOST` (security review of mail connections, finding 2): a
   * credential is sent to that host only, whatever a connection in the
   * portal says. One that names none belongs to SendGrid's relay, the one
   * host whose connections need no more.
   */
  credentialHost(credentialEnv: string) {
    return (process.env[`${credentialEnv}_HOST`]?.trim() || SENDGRID.host).toLowerCase().replace(/\.$/, '');
  }

  /** Why a connection's credential may not be used now, or null (none needed, or usable). */
  credentialProblem(connection: Pick<MailConnectionRow, 'host' | 'credentialEnv'>): CredentialProblem | null {
    if (connection.credentialEnv === null) return null;
    if (!this.credentialPresent(connection.credentialEnv)) return 'credentials_missing';
    if (this.credentialHost(connection.credentialEnv) !== connection.host.toLowerCase().replace(/\.$/, '')) {
      return 'credential_host_mismatch';
    }
    return null;
  }

  /** A client's own mail settings, in a transaction that may read them; null: the deployment's. */
  async clientMail(db: Database | Transaction, tenantId: string): Promise<ClientMail | null> {
    const [row] = await db
      .select({
        connection: mailConnectionColumns,
        fromAddress: mailClientSettings.fromAddress,
        fromName: mailClientSettings.fromName,
        replyTo: mailClientSettings.replyTo,
      })
      .from(mailClientSettings)
      .innerJoin(mailConnections, eq(mailConnections.id, mailClientSettings.connectionId))
      .where(eq(mailClientSettings.tenantId, tenantId));
    return row ?? null;
  }

  /**
   * How a client's email goes out now, read in the client's transaction.
   * `deployment` is the deployment's sender: the worker's own, which a test
   * may have put in place.
   */
  async routeFor(tx: Transaction, tenantId: string, deployment: MailSender = this.deployment) {
    return this.resolve(await this.clientMail(tx, tenantId), deployment);
  }

  resolve(client: ClientMail | null, deployment: MailSender = this.deployment): MailRoute | MailHeld {
    if (!client) return { key: DEFAULT_ROUTE, sender: deployment, connectionId: null, connectionKind: null };
    const { connection } = client;
    const own = {
      from: { address: client.fromAddress, name: client.fromName },
      ...(client.replyTo && { replyTo: client.replyTo }),
      connectionId: connection.id,
      connectionKind: connection.kind,
    };
    // Nothing is sent from here at all: kept in the outbox, as the
    // deployment's email is, with the client's sender on it.
    if (this.forceOutbox || this.ownConnectionProblems.length > 0) {
      return { key: DEFAULT_ROUTE, sender: deployment, ...own };
    }
    const key = routeKey(connection.id);
    if (!connection.active) {
      this.drop(connection.id);
      return { held: 'connection_inactive', key, connectionId: connection.id, connectionKind: connection.kind, credentialEnv: connection.credentialEnv };
    }
    // In production nothing goes through a connection with no login,
    // whenever its row was written (security review 47, M1).
    const problem = !hostAllowedByName(connection.host)
      ? 'host_not_allowed'
      : loginRequired(connection)
        ? 'login_required'
        : this.credentialProblem(connection);
    if (problem) {
      this.drop(connection.id);
      return { held: problem, key, connectionId: connection.id, connectionKind: connection.kind, credentialEnv: connection.credentialEnv };
    }
    return { key, sender: this.senderOf(connection), ...own };
  }

  /**
   * The SMTP settings of a connection, its credential read now from its
   * variable: never when the credential may not be used for its host.
   */
  smtpOf(connection: MailConnectionRow): SmtpSettings {
    const usable = !!connection.credentialEnv && this.credentialProblem(connection) === null;
    const pass = usable ? (process.env[connection.credentialEnv!]?.trim() ?? '') : '';
    return {
      host: connection.host,
      port: connection.port,
      tls: connection.tls as SmtpTls,
      auth: connection.username && pass ? { user: connection.username, pass } : null,
    };
  }

  /** The connection's sender: the one made before, unless its server, login or credential changed. */
  private senderOf(connection: MailConnectionRow) {
    const smtp = this.smtpOf(connection);
    // The credential only as a fingerprint, held in memory, to notice it changed.
    const fingerprint = JSON.stringify([
      smtp.host,
      smtp.port,
      smtp.tls,
      smtp.auth?.user ?? null,
      smtp.auth ? createHash('sha256').update(smtp.auth.pass).digest('hex') : null,
    ]);
    const made = this.made.get(connection.id);
    if (made?.fingerprint === fingerprint) return made.sender;
    if (made) void made.sender.close();
    const sender = this.build(smtp);
    this.made.set(connection.id, { fingerprint, sender });
    return sender;
  }

  /**
   * What a pause of a client's route is kept under: the route's own key
   * (a refused login, a server not reached: every client of the service
   * waits), or, for a refusal of its sender, the route's key, the sender's
   * address and the client (security review of the API, M1). A 5.7.x at
   * RCPT TO can be about one recipient, so one client's refusal pauses no
   * other client's email, even on the deployment's route, whose sender
   * they all share; a refusal that is the sender's own costs each client
   * one refused message per pause. A client's connection's key is never
   * the deployment's.
   */
  pauseKey(tenantId: string, route: MailRoute, reason: MailPauseReason) {
    if (reason !== 'sender') return route.key;
    return `${route.key}|from:${(route.from ?? this.config.from).address.toLowerCase()}|client:${tenantId}`;
  }

  /**
   * Pauses what a failure is about, for this client's email, from `at`.
   * The pause made, or null when the failure pauses nothing or one already
   * runs (a send that was under way when it began): what to log once. A
   * refusal still replaces a pause for a server not reached, whose wait is
   * shorter.
   */
  pause(tenantId: string, route: MailRoute, failure: Pick<MailFailure, 'pause' | 'code'>, at = Date.now()): MailPause | null {
    if (!failure.pause) return null;
    for (const [key, pause] of this.pauses) if (pause.until <= at) this.pauses.delete(key);
    const key = this.pauseKey(tenantId, route, failure.pause);
    const running = this.pauses.get(key);
    if (running && (running.reason !== 'unreachable' || failure.pause === 'unreachable')) return null;
    const pause: MailPause = {
      until: at + (failure.pause === 'unreachable' ? PAUSE_AFTER_UNREACHABLE_MS : PAUSE_AFTER_REFUSAL_MS),
      reason: failure.pause,
      code: failure.code,
    };
    this.pauses.set(key, pause);
    return pause;
  }

  /** The pause that holds this client's email through this route at `at`: of the route, or of its sender for the client; the longer. Null: it may send. */
  pauseOf(tenantId: string, route: MailRoute, at = Date.now()): MailPause | null {
    let found: MailPause | null = null;
    for (const key of [route.key, this.pauseKey(tenantId, route, 'sender')]) {
      const pause = this.pauses.get(key);
      if (pause && pause.until > at && (!found || pause.until > found.until)) found = pause;
    }
    return found;
  }

  /** Closes and forgets a connection's sender, if one was made. */
  drop(connectionId: string) {
    const made = this.made.get(connectionId);
    if (!made) return;
    this.made.delete(connectionId);
    void made.sender.close();
  }

  async onModuleDestroy() {
    const senders = [...this.made.values()].map((m) => m.sender);
    this.made.clear();
    await Promise.all(senders.map((s) => s.close()));
  }
}
