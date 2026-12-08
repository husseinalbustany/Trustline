import { Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import {
  and,
  asc,
  eq,
  inArray,
  lt,
  lte,
  ne,
  or,
  sql,
} from 'drizzle-orm';
import type { Database, Transaction } from '../database/client.js';
import { databaseFailure } from '../database/database-error.filter.js';
import { DATABASE } from '../database/database.constants.js';
import {
  actions,
  emailLog,
  emailOutbox,
  emailPreferences,
  emailQueue,
  emailSettings,
  notifications,
  tenants,
  type NotificationData,
} from '../database/schema.js';
import { TenantDb } from '../database/tenant-db.service.js';
import { pickText, type Localized, type Locale } from '../i18n/locales.js';
import { profileOf } from '../i18n/profiles.js';
import { momentIn } from '../i18n/time-zones.js';
import { ProvisioningService } from '../identity/provisioning.service.js';
import {
  moduleOfNotification,
  type NotificationKind,
} from '../incidents/notifier.js';
import {
  allows, exitWindowOf,
  EntitlementsService,
} from '../subscriptions/entitlements.service.js';
import { BackgroundContext } from './background-context.js';
import { describeMail, type MailConfig } from './config.js';
import { DigestService } from './digest.service.js';
import { EmailPreferencesService } from './email-preferences.service.js';
import {
  COMPULSORY_FOR_ASSIGNEES,
  COMPULSORY_FOR_EVERYONE,
  OPEN_IN_EXIT_WINDOW,
  ALWAYS_SENT,
  DATA_EXPORT_CHANGES,
  COMPULSORY_FOR_TRIAGERS,
  IMMEDIATE,
  SAFETY_WHILE_SUSPENDED,
  switchOf,
  type EmailCategory,
  type ImmediateKind,
} from './kinds.js';
import { LOG_RETENTION_DAYS, MailLog, routeOf, type LogEntry } from './mail-log.js';
import {
  DEFAULT_ROUTE,
  MailRoutes,
  PAUSE_AFTER_REFUSAL_MS,
  PAUSE_AFTER_UNREACHABLE_MS,
  type MailHeld,
  type MailPause,
  type MailRoute,
} from './mail-routes.js';
import { renderMail, type MailContent } from './render.js';
import {
  classifySmtpError,
  MAIL_CONFIG,
  MAIL_SENDER,
  type MailSender,
  type OutgoingMail,
} from './sender.js';
import { signUnsubscribe } from './unsubscribe-token.js';
import { localeFor } from './wording/index.js';

/** How often the worker looks for email to send. */
export const EMAIL_EVERY_MS = 30_000;
/** Emails claimed at once. */
const BATCH = 25;
/**
 * How long a claim holds. Far longer than a send can take (the SMTP
 * timeouts in sender.ts bound one to well under two minutes), so that a
 * claim lapses only when the process that held it has gone.
 */
export const CLAIM_MS = 15 * 60_000;
/**
 * The database's clock, for claims (security review 8): every process
 * reads the same one, so that no process's own clock running fast or slow
 * makes it take over a claim that has not lapsed. `clock_timestamp()`, not
 * `now()`, which stays at the start of a transaction.
 */
const DB_NOW = sql`clock_timestamp()`;
/** When a claim made now lapses, by the database's clock. */
const CLAIM_UNTIL = sql`clock_timestamp() + ${sql.raw(`interval '${CLAIM_MS} milliseconds'`)}`;
/** The waits before each attempt after the first, in minutes. */
export const BACKOFF_MINUTES = [1, 5, 30, 120];
/**
 * The pauses of a mail service (mail-routes.ts), kept by MailRoutes so
 * that what a request sends waits on them too. A client's own connection
 * whose credential is not set or that is deactivated is said in the log
 * once in PAUSE_AFTER_REFUSAL_MS.
 */
export { PAUSE_AFTER_REFUSAL_MS, PAUSE_AFTER_UNREACHABLE_MS };
/**
 * The time one client's queue may take in one run (security review of the
 * email worker, finding 3): what is left of it waits for the next run, so
 * that a slow mail server, or a long queue, holds up every later client's
 * email, safety alerts included, for no more than this. At least one email
 * of the client is tried in every run.
 */
export const CLIENT_BUDGET_MS = 60_000;
/** Attempts before an email is given up. */
export const MAX_ATTEMPTS = BACKOFF_MINUTES.length + 1;
/** An email not sent within this long of being queued is dropped. */
export const EXPIRES_AFTER_MS = 24 * 3_600_000;
/** How long finished queue rows, outbox copies and the sent-email log are kept. */
export const RETENTION_DAYS = LOG_RETENTION_DAYS;
/** The hour of the day, on the organization's clock, of the daily digest. */
export const DIGEST_HOUR = 7;
/** How long one statement may take: see CHECK_STATEMENT_TIMEOUT_MS. */
const STATEMENT_TIMEOUT_MS = 30_000;

const ERROR_CODE = /^(?:[0-9A-Z]{5}|E[A-Z_]{2,30})$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ADDRESS = /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/;
// RFC 2606 and 6761: names that are never anyone's mailbox.
const RESERVED_DOMAIN = /\.(?:invalid|test|example|localhost)$/i;

/**
 * The kind of a failure and its code, never its message (which can hold
 * data): the database's SQLSTATE, a system or library code (`ECONNRESET`,
 * `EAUTH`), found on the error or what caused it, and the table and
 * constraint for a database error. `no code` when there is none, so that a
 * log line always says which it was.
 */
export const kindOf = (error: unknown) => {
  if (!(error instanceof Error)) return 'unknown error (no code)';
  const name = error.name === 'Error' ? error.constructor.name : error.name;
  const database = databaseFailure(error);
  let own: string | null = null;
  for (let e: unknown = error, depth = 0; e && depth < 5 && !own; depth++) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === 'string' && ERROR_CODE.test(code)) own = code;
    e = (e as { cause?: unknown }).cause;
  }
  const code = database?.code ?? own;
  const where = [database?.table, database?.constraint].filter(Boolean).join(', ');
  return `${name} (${code ?? 'no code'}${where ? `; ${where}` : ''})`;
};

/** Whether the daily digest is due: from DIGEST_HOUR on, on the client's clock. */
export function digestDay(now: Date, timeZone: string, hour = DIGEST_HOUR) {
  const wall = momentIn(now, timeZone);
  return Number(wall.slice(11, 13)) >= hour ? wall.slice(0, 10) : null;
}

/**
 * What the log says of a client whose own connection cannot be used
 * (MailHeld): why, and what to do. Names the connection, the client and
 * the credential's variable, never a credential or a host.
 */
export function heldMessage(route: MailHeld, clientId: string) {
  const which = `the mail connection ${route.connectionId} of client ${clientId}`;
  switch (route.held) {
    case 'credentials_missing':
      return `Email: ${which} cannot send: ${route.credentialEnv ?? 'its credential variable'} is not set. Its email waits; set the variable and restart the API`;
    case 'credential_host_mismatch':
      return `Email: ${which} cannot send: the credential in ${route.credentialEnv ?? 'its credential variable'} belongs to another host (its _HOST line). Its email waits; correct the connection's host, or the credential's _HOST line and restart the API`;
    case 'host_not_allowed':
      return `Email: ${which} cannot send: its host is not one on the internet. Its email waits; correct the connection's host`;
    case 'login_required':
      return `Email: ${which} cannot send: it has no login, which a connection must have in production. Its email waits; give the connection a user name and a credential variable, or choose another connection for the client`;
    case 'connection_inactive':
      return `Email: ${which} is deactivated. Its email waits; choose another connection for the client`;
  }
}

/** What the log says of a mail service, or a sender, just paused (MailRoutes.pause): never an address or a server's words. */
export function pauseMessage(route: MailRoute, clientId: string, pause: MailPause) {
  const deployment = route.key === DEFAULT_ROUTE;
  const service = deployment ? 'the mail server' : `the mail connection ${route.connectionId} of client ${clientId}`;
  const ms = pause.reason === 'unreachable' ? PAUSE_AFTER_UNREACHABLE_MS : PAUSE_AFTER_REFUSAL_MS;
  const minutes = `${ms / 60_000} minutes`;
  switch (pause.reason) {
    case 'login':
      return deployment
        ? `Email: ${service} refused the login or to relay (${pause.code}): nothing is sent for ${minutes}; check SMTP_USER, SMTP_PASSWORD and the relay's settings`
        : `Email: ${service} refused the login or to relay (${pause.code}): nothing is sent through it for ${minutes}; check its user name, its credential's variable and the sender's settings at the mail service`;
    case 'sender':
      return deployment
        ? `Email: ${service} refused the sender of client ${clientId}'s email (${pause.code}): nothing of that client's is sent for ${minutes}, other clients go on; when every client's is refused, check that MAIL_FROM_ADDRESS may send through SMTP_USER at the relay`
        : `Email: ${service} refused the client's sender (${pause.code}): nothing of the client's is sent through it for ${minutes}, the connection's other clients go on; check that the sender's address may send through the connection's login at the mail service`;
    case 'unreachable':
      return deployment
        ? `Email: ${service} could not be reached (${pause.code}): nothing is sent for ${minutes}; check SMTP_HOST, SMTP_PORT and the network`
        : `Email: ${service} could not be reached (${pause.code}): nothing is sent through it for ${minutes}; check its host and port, and the mail service`;
  }
}

export type EmailRunResult = {
  listed: boolean;
  clients: number;
  failed: number;
  /** Handed to the SMTP server. */
  sent: number;
  /** Kept in the outbox instead. */
  kept: number;
  skipped: number;
  retried: number;
  givenUp: number;
  /** Daily digests queued. */
  queued: number;
  /**
   * A mail server refused the login (security review 8, M1), now or within
   * PAUSE_AFTER_REFUSAL_MS: nothing more was sent this run through it, and
   * what was claimed went back to the queue.
   */
  loginRefused: boolean;
  /**
   * A mail server could not be reached, now or within
   * PAUSE_AFTER_UNREACHABLE_MS: nothing more was sent through it this run,
   * and what was claimed and not tried went back to the queue.
   */
  unreachable: boolean;
  /**
   * Clients whose email waited this run because their own mail connection
   * cannot send: refused, not reached, its credential not set or not its
   * host's, its host not allowed, or deactivated.
   */
  held: number;
  /** Clients whose queue was left for the next run, its time for this one (CLIENT_BUDGET_MS) used. */
  deferred: number;
};

type Client = {
  id: string;
  status: 'active' | 'suspended' | 'deleted';
  timeZone: string;
  name: Localized;
  locales: string[];
  defaultLocale: string;
};

type Claimed = {
  id: string;
  userId: string;
  category: EmailCategory;
  notificationId: string | null;
  period: string | null;
  attempts: number;
  createdAt: Date;
  /** The code its last attempt failed with, before this one: whether a refusal is a repeat. */
  lastError: string | null;
  /** Its notification's kind, or `daily_digest`: what the sent-email log says it was. */
  kind: string;
};

/** Skipped, with the address it would have gone to when that was read; or the email. */
type Prepared = { skip: string; to?: string | null } | { mail: OutgoingMail };

/** How an attempt ended, as the queue row records it. */
type Outcome = {
  status: 'sent' | 'skipped' | 'failed' | 'pending';
  reason?: string;
  lastError?: string;
  nextAttemptAt?: Date;
};

/** What the sent-email log is told of an attempt: how it went out, and the email, if it was made. */
type Attempt = { route: MailRoute; mail?: OutgoingMail; to?: string | null };

/**
 * Sends the email queue (docs/specs/email.md, section 5), and queues each
 * day's digests. Started by `main.ts` only, beside the deadline and policy
 * checks and built the same way: one client at a time, in short
 * transactions of its own under `TenantDb.withTenant`; one client failing
 * does not stop the others, and none fails in silence.
 *
 * **Once, with any number of processes.** An email is claimed by setting it
 * to `sending` with one more attempt, for rows locked with SKIP LOCKED; it is
 * sent outside any transaction; and its outcome is recorded only where the
 * row is still `sending` at that attempt. A claim lapses after CLAIM_MS, so
 * that an email whose process died is sent by another.
 *
 * **Never breaks anything else:** email is queued in a savepoint
 * (MailQueue), sent here, outside any request.
 */
@Injectable()
export class EmailWorker implements OnModuleDestroy {
  private readonly logger = new Logger(EmailWorker.name);
  private timer?: NodeJS.Timeout;
  private current?: Promise<unknown>;
  private stopped = true;
  statementTimeoutMs = STATEMENT_TIMEOUT_MS;
  /**
   * The hour of the daily digest (DIGEST_HOUR). A field so that a test,
   * which runs at whatever hour it is, can say when the digest is due.
   */
  digestHour = DIGEST_HOUR;
  /**
   * The time one client's queue may take in one run (CLIENT_BUDGET_MS). A
   * field so that a test can make it short.
   */
  clientBudgetMs = CLIENT_BUDGET_MS;
  /** The clock the budget is measured by: the process's own, whatever moment a run is for. */
  clock = () => performance.now();
  /**
   * Until when a client's own connection that cannot be used (MailHeld) is
   * not said again in the log, by its route. Only the log's: whether it can
   * be used is read again in every run.
   */
  private readonly heldSaid = new Map<string, number>();

  /**
   * The pauses of the mail services (MailRoutes.pauses), by route, or by
   * route and sender: the worker's and the requests' alike.
   */
  get pauses(): Map<string, MailPause> {
    return this.routes.pauses;
  }

  /** Until when the deployment's own mail service is paused, for all of its senders; 0 when it is not. */
  get sendingPausedUntil() {
    let until = 0;
    for (const [key, pause] of this.routes.pauses) {
      if (key === DEFAULT_ROUTE || key.startsWith(`${DEFAULT_ROUTE}|`)) until = Math.max(until, pause.until);
    }
    return until;
  }

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly tenantDb: TenantDb,
    /** Where email goes. A test may put another in its place. */
    @Inject(MAIL_SENDER) public sender: MailSender,
    @Inject(MAIL_CONFIG) private readonly config: MailConfig,
    private readonly preferences: EmailPreferencesService,
    private readonly provisioning: ProvisioningService,
    private readonly entitlements: EntitlementsService,
    private readonly background: BackgroundContext,
    private readonly digest: DigestService,
    private readonly routes: MailRoutes,
    private readonly log: MailLog,
  ) {}

  /** Says how mail is sent, once, then works every `everyMs`. */
  start(everyMs = EMAIL_EVERY_MS, only?: string[]) {
    if (!this.stopped) return;
    this.stopped = false;
    for (const { level, message } of describeMail(this.config)) {
      this.logger[level](message);
    }
    const next = (delay: number) => {
      this.timer = setTimeout(() => {
        this.current = this.run(new Date(), only)
          .catch((error: unknown) => {
            this.logger.error(`Email worker failed: ${kindOf(error)}`);
          })
          .finally(() => {
            this.current = undefined;
            if (!this.stopped) next(everyMs);
          });
      }, delay);
    };
    next(Math.min(everyMs, 1_000));
  }

  async stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    this.timer = undefined;
    await this.current;
  }

  async onModuleDestroy() {
    await this.stop();
  }

  get active() {
    return this.timer !== undefined || this.current !== undefined;
  }

  private get stopping() {
    return this.stopped && this.current !== undefined;
  }

  /**
   * One pass over every client, as of `now`. `only` narrows it to these
   * clients: for tests, which share the database with clients they did not
   * make. A client Trustline has suspended is sent nothing and has no
   * digest made: its emails expire a day after they were queued, and what is
   * finished is deleted after RETENTION_DAYS like anyone's, so that no
   * address or copy is kept longer while it is suspended.
   */
  async run(now = new Date(), only?: string[]): Promise<EmailRunResult> {
    const result: EmailRunResult = {
      listed: false,
      clients: 0,
      failed: 0,
      sent: 0,
      kept: 0,
      skipped: 0,
      retried: 0,
      givenUp: 0,
      queued: 0,
      loginRefused: false,
      unreachable: false,
      held: 0,
      deferred: 0,
    };
    let clients: Client[];
    try {
      clients = await this.db.transaction(async (tx) => {
        await this.limitStatements(tx);
        return tx
          .select({
            id: tenants.id,
            status: tenants.status,
            timeZone: tenants.timeZone,
            name: tenants.name,
            locales: tenants.locales,
            defaultLocale: tenants.defaultLocale,
            industryProfile: tenants.industryProfile,
          })
          .from(tenants)
          .where(only ? inArray(tenants.id, only) : undefined)
          .orderBy(asc(tenants.id));
      });
    } catch (error) {
      this.logger.error(
        `Email worker failed before any client was looked at: ${kindOf(error)}`,
      );
      return result;
    }
    result.listed = true;
    result.clients = clients.length;
    for (const client of clients) {
      if (this.stopping) break;
      try {
        if (client.status === 'active') {
          await this.workClient(client, now, result);
        } else {
          result.skipped += await this.expire(client.id, now);
          await this.purge(client.id, now);
        }
      } catch (error) {
        result.failed += 1;
        if (this.stopping) break;
        this.logger.error(
          `Email worker failed for client ${client.id}: ${kindOf(error)}`,
        );
      }
    }
    const handled =
      result.sent + result.kept + result.skipped + result.retried + result.givenUp;
    if (handled + result.failed > 0) {
      const outbox =
        this.sender.mode === 'outbox'
          ? ` (mail is not configured: kept in the outbox, not sent)`
          : '';
      const held = result.held > 0 ? `, ${result.held} clients held by their own mail connection` : '';
      const deferred = result.deferred > 0 ? `, ${result.deferred} clients left for the next run` : '';
      const summary = `Email: ${result.sent} sent, ${result.kept} kept in the outbox${outbox}, ${result.skipped} skipped, ${result.retried} to retry, ${result.givenUp} given up, ${result.failed} of ${result.clients} clients failed${held}${deferred}`;
      if (result.failed > 0 || result.givenUp > 0) this.logger.warn(summary);
      else this.logger.log(summary);
    }
    return result;
  }

  private inClient<T>(tenantId: string, fn: (tx: Transaction) => Promise<T>) {
    return this.tenantDb.withTenant(tenantId, async (tx) => {
      await this.limitStatements(tx);
      return fn(tx);
    });
  }

  private async limitStatements(tx: Transaction) {
    await tx.execute(
      sql`select set_config('statement_timeout', ${String(this.statementTimeoutMs)}, true)`,
    );
  }

  /**
   * One client: its digests, then its queue, then its purge, each a step of
   * its own (security review 8, L4), so that a digest that cannot be queued
   * neither holds back what cannot wait nor the deletion of what is past
   * keeping. A failure of any step is named in the log with the client.
   */
  private async workClient(client: Client, now: Date, result: EmailRunResult) {
    let failed = false;
    try {
      result.queued += await this.queueDigests(client, now);
    } catch (error) {
      failed = true;
      this.logger.error(
        `Email digests could not be queued for client ${client.id}: ${kindOf(error)}`,
      );
    }
    try {
      await this.sendQueue(client, now, result);
    } finally {
      try {
        await this.purge(client.id, now);
      } catch (error) {
        failed = true;
        this.logger.error(
          `Email retention could not be applied for client ${client.id}: ${kindOf(error)}`,
        );
      }
    }
    if (failed) result.failed += 1;
  }

  /**
   * Sends what is due, a batch at a time, through the client's mail
   * service: the deployment's, or its own connection (docs/specs/email.md,
   * "Per-client mail delivery"). Once that service has refused the login,
   * or could not be reached, nothing more is sent through it for a while,
   * for this client or any other that uses it: every message would meet
   * the same. Once it has refused a sender, nothing more from that sender.
   * The clients of other services, and of other senders, go on. What was
   * claimed and not tried goes back to the queue as it was, as does what is
   * left when the client's time for this run (`clientBudgetMs`) is used. A
   * client whose own connection cannot be used (MailHeld) has nothing
   * claimed: its email waits, as for a refused login.
   */
  private async sendQueue(client: Client, now: Date, result: EmailRunResult) {
    const route = await this.inClient(client.id, (tx) => this.routes.routeFor(tx, client.id, this.sender));
    if ('held' in route) {
      result.held += 1;
      if (now.getTime() >= (this.heldSaid.get(route.key) ?? 0)) {
        this.heldSaid.set(route.key, now.getTime() + PAUSE_AFTER_REFUSAL_MS);
        this.logger.error(heldMessage(route, client.id));
      }
      return;
    }
    const waited = await this.sendDue(client, route, now, result);
    // Whatever stopped it, now or in an earlier run: said once per client.
    const pause = this.routes.pauseOf(client.id, route, now.getTime());
    if (pause) {
      if (pause.reason === 'unreachable') result.unreachable = true;
      else result.loginRefused = true;
      if (route.key !== DEFAULT_ROUTE) result.held += 1;
    } else if (waited) {
      result.deferred += 1;
    }
  }

  /**
   * Sends what is due through a route that is not held, until none is
   * left, the route is paused, or the client's time for this run is used.
   * True when its time was used with email still claimed.
   */
  private async sendDue(client: Client, route: MailRoute, now: Date, result: EmailRunResult) {
    const started = this.clock();
    let tried = 0;
    for (;;) {
      if (this.stopping || this.routes.pauseOf(client.id, route, now.getTime())) return false;
      if (tried > 0 && this.clock() - started >= this.clientBudgetMs) return true;
      const claimed = await this.claim(client.id, now);
      for (const [i, row] of claimed.entries()) {
        const paused = !!this.routes.pauseOf(client.id, route, now.getTime());
        const spent = tried > 0 && this.clock() - started >= this.clientBudgetMs;
        if (paused || spent) {
          await this.release(client.id, claimed.slice(i));
          return !paused;
        }
        tried += 1;
        const outcome = await this.deliver(client, route, row, now);
        result[outcome] += 1;
      }
      if (claimed.length < BATCH) return false;
    }
  }

  /**
   * Puts claimed rows that were not tried back as they were: pending, with
   * the attempt they were claimed for not counted. Only rows still held by
   * this claim. One that was tried and refused (`lastError`) waits until
   * `nextAttemptAt`, the end of the pause, so that it is not the first
   * tried again (security review of the API, M1).
   */
  private async release(tenantId: string, rows: Claimed[], lastError?: string, attempt?: Attempt, nextAttemptAt?: Date) {
    await this.inClient(tenantId, async (tx) => {
      for (const row of rows) {
        const released = await tx
          .update(emailQueue)
          .set({
            status: 'pending',
            attempts: sql`${emailQueue.attempts} - 1`,
            claimedUntil: null,
            ...(lastError !== undefined && { lastError }),
            ...(nextAttemptAt && { nextAttemptAt }),
          })
          .where(
            and(
              eq(emailQueue.id, row.id),
              eq(emailQueue.status, 'sending'),
              eq(emailQueue.attempts, row.attempts),
            ),
          )
          .returning({ id: emailQueue.id });
        // The one that was tried waits, in the log, as one to be tried
        // again; the others were not tried, and are not said to be.
        if (released.length > 0 && attempt && lastError !== undefined) {
          await this.log.record(tx, this.entryOf(tenantId, { ...row, attempts: row.attempts - 1 }, { status: 'pending', lastError, nextAttemptAt }, new Date(), attempt));
        }
      }
    });
  }

  /**
   * Queues today's digest for every active person who has not switched it
   * off, once a day from DIGEST_HOUR on the client's clock. The day is
   * claimed on the client's settings row, so it is queued once whoever
   * runs. Returns how many were queued.
   */
  private queueDigests(client: Client, now: Date) {
    const day = digestDay(now, client.timeZone, this.digestHour);
    if (!day) return Promise.resolve(0);
    return this.inClient(client.id, async (tx) => {
      // Switched off for the organization: no digest is made.
      if (!(await this.preferences.organizationEnabled(tx))) return 0;
      const claimed = await tx
        .insert(emailSettings)
        .values({ tenantId: client.id, digestsQueuedOn: day })
        .onConflictDoUpdate({
          target: emailSettings.tenantId,
          set: { digestsQueuedOn: day },
          setWhere: sql`${emailSettings.digestsQueuedOn} is null or ${emailSettings.digestsQueuedOn} < ${day}::date`,
        })
        .returning({ tenantId: emailSettings.tenantId });
      if (claimed.length === 0) return 0;
      const off = new Set(
        (
          await tx
            .select({ userId: emailPreferences.userId })
            .from(emailPreferences)
            .where(eq(emailPreferences.digest, false))
        ).map((r) => r.userId),
      );
      const people = (await this.provisioning.activeUserIds(tx)).filter(
        (id) => !off.has(id),
      );
      for (let i = 0; i < people.length; i += 1000) {
        await tx
          .insert(emailQueue)
          .values(
            people.slice(i, i + 1000).map((userId) => ({
              tenantId: client.id,
              userId,
              category: 'daily_digest' as const,
              period: day,
              nextAttemptAt: now,
            })),
          )
          .onConflictDoNothing();
      }
      return people.length;
    });
  }

  /**
   * Claims up to BATCH emails that are due, or whose claim has lapsed. Rows
   * another process holds are passed over, not waited for.
   */
  private claim(tenantId: string, now: Date): Promise<Claimed[]> {
    return this.inClient(tenantId, async (tx) => {
      const due = await tx
        .select({ id: emailQueue.id })
        .from(emailQueue)
        .where(
          and(
            or(
              // Due by the run's moment or by the database's clock, the later
              // (security review of the API, test note): a row queued now is
              // stamped by the database (`next_attempt_at` defaults to its
              // `now()`), and a process whose clock is a little behind would
              // otherwise find it not yet due.
              and(eq(emailQueue.status, 'pending'), lte(emailQueue.nextAttemptAt, sql`greatest(${now.toISOString()}::timestamptz, clock_timestamp())`)),
              and(eq(emailQueue.status, 'sending'), lt(emailQueue.claimedUntil, DB_NOW)),
            ),
            // A sign-in code is sent by the request that asks for it, at
            // once, and never again: one left unsent is not the worker's.
            ne(emailQueue.category, 'sign_in_code'),
          ),
        )
        .orderBy(asc(emailQueue.nextAttemptAt), asc(emailQueue.id))
        .limit(BATCH)
        .for('update', { skipLocked: true });
      if (due.length === 0) return [];
      const claimed = await tx
        .update(emailQueue)
        .set({
          status: 'sending',
          attempts: sql`${emailQueue.attempts} + 1`,
          // By the database's clock, which every process shares, as is the
          // test of a lapsed claim: no process's own clock moves either.
          claimedUntil: CLAIM_UNTIL,
          updatedAt: now,
        })
        .where(
          inArray(
            emailQueue.id,
            due.map((d) => d.id),
          ),
        )
        .returning({
          id: emailQueue.id,
          userId: emailQueue.userId,
          category: emailQueue.category,
          notificationId: emailQueue.notificationId,
          period: emailQueue.period,
          attempts: emailQueue.attempts,
          createdAt: emailQueue.createdAt,
          // Not changed by the claim: the last attempt's.
          lastError: emailQueue.lastError,
        });
      // In the order they fell due: an UPDATE returns its rows in no order,
      // and the oldest due is tried first (a refused email, put back to
      // the end of its pause, after the client's others: review M1).
      const place = new Map(due.map((d, i) => [d.id, i]));
      claimed.sort((x, y) => place.get(x.id)! - place.get(y.id)!);
      // What each is, for the sent-email log: its notification's kind.
      const kindOf = await this.kindsOf(tx, claimed);
      return claimed.map((c) => ({ ...c, kind: kindOf(c) })) as Claimed[];
    });
  }

  /** Prepares and sends one claimed email, and records how it ended. */
  private async deliver(
    client: Client,
    route: MailRoute,
    row: Claimed,
    now: Date,
  ): Promise<'sent' | 'kept' | 'skipped' | 'retried' | 'givenUp'> {
    let mail: OutgoingMail | undefined;
    // Whether the mail service was asked: only its failure is the
    // service's, never one of the database's while the email was prepared.
    let handed = false;
    try {
      const prepared = await this.prepare(client, route, row, now);
      if ('skip' in prepared) {
        await this.finish(client.id, row, now, { status: 'skipped', reason: prepared.skip }, { route, to: prepared.to });
        return 'skipped';
      }
      mail = prepared.mail;
      // Still ours, for a whole claim from now: a batch sent one by one to a
      // slow server must not outlast its claim and be taken over midway.
      if (!(await this.renew(client.id, row))) return 'skipped';
      handed = true;
      await route.sender.send(mail);
    } catch (error) {
      const failure = classifySmtpError(error);
      // The same refusal of the sender at RCPT TO that this email met
      // before (security review of the API, M1): after the pause it made,
      // it is taken as its recipient's, not the sender's. Its attempt
      // counts, as any refusal for now, and nothing is paused again, so
      // that one recipient never holds its client's other email, nor
      // anyone else's, for more than one pause; it is given up after
      // MAX_ATTEMPTS.
      const repeat = handed && failure.pause === 'sender' && row.lastError === failure.code;
      if (handed && failure.pause && !repeat) {
        // Nothing more is sent through the service, or from the client's
        // sender, for a while: the rest of the client's claimed email goes
        // back as it was (sendDue), and, for a refused login or a server
        // not reached, so does every other client's of that service.
        const pause = this.routes.pause(client.id, route, failure, now.getTime());
        if (pause) this.logger.error(pauseMessage(route, client.id, pause));
      }
      if (handed && failure.stopsSending && !repeat) {
        // The configuration's, not this email's: it goes back with no
        // attempt counted (security review 9, finding 2), so that an outage
        // of the login gives up nobody's email; the day-old expiry is the
        // only limit. It waits for the end of the pause, behind the
        // client's other email, which is then tried before it.
        const until = this.routes.pauseOf(client.id, route, now.getTime())?.until ?? now.getTime() + PAUSE_AFTER_REFUSAL_MS;
        await this.release(client.id, [row], failure.code, { route, mail }, new Date(until));
        return 'retried';
      }
      // A server not reached: this email's attempt counts, as any other
      // that may have reached it (it is tried again with the same
      // Message-ID, after its backoff); only the others are not tried.
      return this.failed(client, row, now, failure.code, failure.outcome === 'permanent', { route, mail });
    }
    // Handed over. Should this fail to be recorded, the error goes up and
    // the client is named in the log; the claim lapses and the email is
    // tried again with the same Message-ID, never at once.
    await this.finish(client.id, row, now, { status: 'sent' }, { route, mail });
    return route.sender.mode === 'outbox' ? 'kept' : 'sent';
  }

  /** An attempt that failed: tried again later, or given up. */
  private async failed(
    client: Client,
    row: Claimed,
    now: Date,
    code: string,
    permanent: boolean,
    attempt: Attempt,
  ): Promise<'retried' | 'givenUp'> {
    if (permanent || row.attempts >= MAX_ATTEMPTS) {
      this.logger.warn(
        `Email ${row.id} of client ${client.id} not sent: ${permanent ? 'refused' : `given up after ${row.attempts} attempts`} (${code})`,
      );
      await this.finish(client.id, row, now, {
        status: 'failed',
        reason: permanent ? 'refused' : 'gave_up',
        lastError: code,
      }, attempt);
      return 'givenUp';
    }
    const wait = BACKOFF_MINUTES[Math.min(row.attempts, BACKOFF_MINUTES.length) - 1];
    await this.finish(client.id, row, now, {
      status: 'pending',
      lastError: code,
      nextAttemptAt: new Date(now.getTime() + wait * 60_000),
    }, attempt);
    return 'retried';
  }

  /**
   * What each queued email is, as the sent-email log says it: its
   * notification's kind, or `daily_digest`.
   */
  private async kindsOf(tx: Transaction, rows: { category: string; notificationId: string | null }[]) {
    const ids = rows.flatMap((r) => (r.notificationId ? [r.notificationId] : []));
    const kinds = new Map(
      ids.length === 0
        ? []
        : (
            await tx
              .select({ id: notifications.id, kind: notifications.kind })
              .from(notifications)
              .where(inArray(notifications.id, ids))
          ).map((n) => [n.id, n.kind as string]),
    );
    return (r: { category: string; notificationId: string | null }) =>
      r.category === 'daily_digest' ? 'daily_digest' : (kinds.get(r.notificationId ?? '') ?? r.category);
  }

  /**
   * Extends the claim on a row just before it is sent, if it is still this
   * attempt's. False if another process has taken it over: then it is not
   * sent here.
   */
  private async renew(tenantId: string, row: Claimed) {
    const renewed = await this.inClient(tenantId, (tx) =>
      tx
        .update(emailQueue)
        .set({ claimedUntil: CLAIM_UNTIL })
        .where(
          and(
            eq(emailQueue.id, row.id),
            eq(emailQueue.status, 'sending'),
            eq(emailQueue.attempts, row.attempts),
          ),
        )
        .returning({ id: emailQueue.id }),
    );
    return renewed.length > 0;
  }

  /**
   * Records how an attempt ended, only if the row is still this attempt's:
   * a process whose claim lapsed and was taken over records nothing. And,
   * in the same transaction, the sent-email log's entry for it.
   */
  private finish(
    tenantId: string,
    row: Claimed,
    now: Date,
    outcome: Outcome,
    attempt: Attempt,
  ) {
    return this.inClient(tenantId, async (tx) => {
      const finished = await tx
        .update(emailQueue)
        .set({
          status: outcome.status,
          reason: outcome.reason ?? null,
          ...(outcome.lastError !== undefined && { lastError: outcome.lastError }),
          ...(outcome.nextAttemptAt && { nextAttemptAt: outcome.nextAttemptAt }),
          ...(outcome.status === 'sent' && { sentAt: now }),
          claimedUntil: null,
          updatedAt: now,
        })
        .where(
          and(
            eq(emailQueue.id, row.id),
            eq(emailQueue.status, 'sending'),
            eq(emailQueue.attempts, row.attempts),
          ),
        )
        .returning({ id: emailQueue.id });
      if (finished.length > 0) await this.log.record(tx, this.entryOf(tenantId, row, outcome, now, attempt));
    });
  }

  /**
   * The sent-email log's entry for an attempt (docs/specs/email.md, "The
   * sent-email log"): its address and subject as sent, and how it went out;
   * nothing else of the email. What was skipped went through nothing.
   */
  private entryOf(tenantId: string, row: Claimed, outcome: Outcome, now: Date, attempt: Attempt): LogEntry {
    const status =
      outcome.status === 'sent'
        ? attempt.route.sender.mode === 'outbox'
          ? 'kept'
          : 'sent'
        : outcome.status === 'pending'
          ? 'retrying'
          : outcome.status === 'skipped'
            ? outcome.reason === 'expired'
              ? 'expired'
              : 'skipped'
            : 'failed';
    return {
      tenantId,
      queueId: row.id,
      userId: row.userId,
      category: row.category,
      kind: row.kind,
      status,
      reason: outcome.reason ?? null,
      lastError: outcome.lastError ?? null,
      attempts: row.attempts,
      nextAttemptAt: outcome.nextAttemptAt ?? null,
      queuedAt: row.createdAt,
      sentAt: outcome.status === 'sent' ? now : null,
      to: attempt.mail?.to ?? attempt.to ?? null,
      subject: attempt.mail?.subject ?? null,
      locale: attempt.mail?.headers['Content-Language'] ?? null,
      route: outcome.status === 'skipped' ? null : routeOf(attempt.route),
      at: now,
    };
  }

  /**
   * Whether the email is still to be sent, and if so the email itself.
   * Everything is decided now, not when it was queued: the organization's
   * switch, the person (active, with an address, their switch and their
   * language), the module and the subscription.
   */
  private async prepare(
    client: Client,
    route: MailRoute,
    row: Claimed,
    now: Date,
  ): Promise<Prepared> {
    if (row.createdAt.getTime() < now.getTime() - EXPIRES_AFTER_MS) {
      return { skip: 'expired' };
    }
    // The organization's switch and what its subscription gives, read for
    // each email as it is prepared (security review 8, L1): switching email
    // off, a module off or a suspension counts from the next email, not the
    // next run.
    const found = await this.inClient(client.id, async (tx) => {
      const enabled = await this.preferences.organizationEnabled(tx);
      const entitlements = await this.entitlements.of(tx, client.id);
      if (!enabled) return { enabled, entitlements };
      const [mailbox] = await this.provisioning.mailboxesOf(tx, [row.userId]);
      const switches = await this.preferences.switchesOf(tx, row.userId);
      const [notification] = row.notificationId
        ? await tx
            .select({
              kind: notifications.kind,
              data: notifications.data,
              incidentId: notifications.incidentId,
              documentId: notifications.documentId,
              riskId: notifications.riskId,
              trainingSessionId: notifications.trainingSessionId,
              actionSource: actions.sourceType,
              actionId: notifications.actionId,
              investigationId: notifications.investigationId,
            })
            .from(notifications)
            .leftJoin(actions, eq(actions.id, notifications.actionId))
            .where(eq(notifications.id, row.notificationId))
        : [];
      // Whether the person triages incidents: some emails are always on
      // for them (business decision 4).
      const { rows: triage } = await tx.execute<{ yes: boolean }>(sql`
        select exists (select from role_assignments ra join roles r on r.id = ra.role_id
          where ra.user_id = ${row.userId} and 'incidents.triage' = any(r.permissions)) as yes`);
      return { enabled, entitlements, mailbox, switches, notification, triages: !!triage[0]?.yes };
    });
    // The organization's switch stops everything but the notices of a full
    // data export and of the contract's end: an export of everything, or
    // the last days to make one, are never silent (security review 19, L8).
    const exportNotice =
      row.category === 'immediate' &&
      ALWAYS_SENT.includes(found.notification?.kind as NotificationKind);
    if (!found.enabled && !exportNotice) return { skip: 'organization_off' };
    const { entitlements, mailbox, switches, notification } = found;
    // The address it would have gone to, for the sent-email log.
    const to = mailbox?.email ?? null;
    if (!mailbox || mailbox.status !== 'active') return { skip: 'inactive', to };
    if (!this.deliverable(mailbox.email, route.sender)) return { skip: 'no_address', to };
    const which = switchOf(row.category);
    // Business decision 4: the emails others rely on are sent whatever the
    // person's own switch says.
    const kindOf_ = notification?.kind as NotificationKind | undefined;
    const compulsory =
      row.category === 'immediate' &&
      !!kindOf_ &&
      (COMPULSORY_FOR_ASSIGNEES.includes(kindOf_) ||
        COMPULSORY_FOR_EVERYONE.includes(kindOf_) ||
        (COMPULSORY_FOR_TRIAGERS.includes(kindOf_) && found.triages));
    if (!switches[which] && !compulsory) return { skip: 'opted_out', to };

    const locale = localeFor(mailbox.preferredLocale, client);
    const link = (path: string) => `${this.config.webBaseUrl}/${locale}${path}`;
    const suspended = entitlements?.status === 'suspended';

    let content: MailContent;
    if (row.category === 'daily_digest') {
      // Only on its own day, on the client's clock: a digest still unsent
      // (tried again past midnight) is not sent the next day, which has
      // its own.
      if (row.period !== momentIn(now, client.timeZone).slice(0, 10)) {
        return { skip: 'expired', to };
      }
      if (!entitlements || entitlements.status === 'cancelled') {
        return { skip: 'module_off', to };
      }
      const auth = await this.background.of(client.id, row.userId);
      if (!auth) return { skip: 'inactive', to };
      const sections = await this.digest.sectionsFor(auth, link, suspended);
      if (sections.length === 0) return { skip: 'nothing_waiting', to };
      content = {
        category: 'daily_digest',
        day: row.period ?? '',
        sections,
        href: link('/dashboard'),
      };
    } else {
      if (!notification) return { skip: 'gone', to };
      const kind = notification.kind as NotificationKind;
      // In a cancelled client's exit window, the exports' own emails go
      // on (docs/specs/data-export.md); nothing else does.
      const exitOpen = !!exitWindowOf(entitlements, momentIn(now, client.timeZone).slice(0, 10));
      if (!allows(entitlements, moduleOfNotification(kind, notification.actionSource)) && !(exitOpen && OPEN_IN_EXIT_WINDOW.includes(kind))) {
        return { skip: 'module_off', to };
      }
      if (suspended && !SAFETY_WHILE_SUSPENDED.includes(kind)) {
        return { skip: 'suspended', to };
      }
      const built = this.contentOf(kind, notification, link, allows(entitlements, 'actions'));
      if (!built) return { skip: 'gone', to };
      // While suspended, approval steps wait (they cannot be decided): the
      // weekly email says nothing of them, and goes only for what it has
      // left (quality review 3, S2).
      if (built.category === 'weekly_digest' && suspended) {
        // Risk reviews and actions wait too, as approval steps do.
        // Training's escalation waits too: managing training does while suspended.
        // Overdue actions wait too: only completing goes on while suspended.
        if (built.topic === 'risks' || built.topic === 'training' || built.topic === 'investigations' || built.topic === 'actions' || built.topic === 'packs' || built.overdue === 0) return { skip: 'suspended', to };
        built.stepsOverdue = 0;
      }
      content = built;
    }

    const token = signUnsubscribe(
      this.config.linkSecret,
      { tenantId: client.id, userId: row.userId, switch: which, locale },
      now,
    );
    const unsubscribe = `${this.config.webBaseUrl}/api/v1/email/unsubscribe/${token}`;
    const rendered = renderMail(content, {
      locale,
      profile: profileOf(client),
      organization: pickText(client.name, locale, client.defaultLocale),
      unsubscribe: { href: unsubscribe, switch: which },
      // The web app's email preferences screen (language review 7, M6).
      preferencesHref: link('/notifications/preferences'),
    });
    // The client's own sender's domain, when it has one: the Message-ID
    // is of the domain the message comes from.
    const domain = (route.from ?? this.config.from).address.split('@')[1] ?? 'localhost';
    return {
      mail: {
        tenantId: client.id,
        queueId: row.id,
        to: mailbox.email,
        ...rendered,
        ...(route.from && { from: route.from }),
        ...(route.replyTo && { replyTo: route.replyTo }),
        messageId: `<${row.id}@${domain}>`,
        headers: {
          'List-Unsubscribe': `<${unsubscribe}>`,
          'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
          // Not to be answered by an out-of-office reply.
          'Auto-Submitted': 'auto-generated',
          'X-Auto-Response-Suppress': 'All',
          'Content-Language': locale satisfies Locale,
        },
      },
    };
  }

  /**
   * What an email says of its notification: the values the notification
   * carries that an email may say, and the link to what it is about.
   * Nothing else of the notification is read.
   */
  private contentOf(
    kind: NotificationKind,
    notification: {
      data: NotificationData;
      incidentId: string | null;
      documentId: string | null;
      riskId?: string | null;
      trainingSessionId?: string | null;
      investigationId?: string | null;
      actionId?: string | null;
    },
    link: (path: string) => string,
    /** Whether the client has the actions module's tracker to link to. */
    tracker = false,
  ): MailContent | null {
    const { data } = notification;
    const short = (v: unknown) =>
      typeof v === 'string' && v.length > 0 && v.length <= 80 ? v : null;
    if (kind === 'acknowledgements_overdue_digest') {
      const overdue = Number(data.overdue) || 0;
      return {
        category: 'weekly_digest',
        overdue,
        people: Number(data.people) || 0,
        stepsOverdue: Number(data.stepsOverdue) || 0,
        // Where the late acknowledgements are listed; with none, the list of
        // the overdue approval steps (language review 8, M6).
        href: link(overdue > 0 ? '/policies/overdue' : '/policies/steps/overdue'),
      };
    }
    if (kind === 'training_overdue_digest') {
      return {
        category: 'weekly_digest',
        topic: 'training',
        trainingOverdue: Number(data.overdue) || 0,
        href: link('/training/compliance'),
      };
    }
    if (kind === 'investigations_overdue_digest') {
      return {
        category: 'weekly_digest',
        topic: 'investigations',
        investigationsOverdue: Number(data.overdue) || 0,
        sentinelUntracked: Number(data.untracked) || 0,
        // The overdue list; with none overdue, the Investigations page and
        // its list of sentinel events with no investigation.
        href: link(Number(data.overdue) > 0 ? '/investigations?overdue=true' : '/investigations'),
      };
    }
    if (kind === 'report_pack_unsent') {
      const number = short(data.number);
      const packId = typeof data.packId === 'string' && UUID.test(data.packId) ? data.packId : null;
      if (!number || !packId) return null;
      return { category: 'weekly_digest', topic: 'packs', number, days: Number(data.days) || 0, href: link(`/reports/packs/${packId}`) };
    }
    if (kind === 'actions_overdue_digest') {
      return {
        category: 'weekly_digest',
        topic: 'actions',
        actionsOverdue: Number(data.count) || 0,
        days: Number(data.days) || 0,
        // The tracker's overdue list; without the actions module, there is
        // no list of others' actions to open: the person's notifications.
        href: link(tracker ? '/actions?state=overdue' : '/notifications'),
      };
    }
    if (kind === 'risks_overdue_digest') {
      return {
        category: 'weekly_digest',
        topic: 'risks',
        reviewsOverdue: Number(data.reviewsOverdue) || 0,
        actionsOverdue: Number(data.actionsOverdue) || 0,
        stepsOverdue: Number(data.stepsOverdue) || 0,
        href: link('/risks/reviews'),
      };
    }
    if (!IMMEDIATE[kind]) return null;
    if (kind === 'risk_escalated' || kind === 'risk_step_assigned') {
      const reference = short(data.reference);
      if (!reference || !notification.riskId) return null;
      const bands = ['low', 'medium', 'high', 'extreme'] as const;
      const band = bands.find((b) => b === data.band);
      return {
        category: 'immediate',
        kind,
        reference,
        band,
        href: link(`/risks/${notification.riskId}`),
      };
    }
    if (kind === 'signing_pin_changed' || kind === 'signing_pin_locked') {
      const action =
        data.action === 'set' || data.action === 'changed' || data.action === 'reset'
          ? data.action
          : undefined;
      return {
        category: 'immediate',
        kind,
        action,
        href: link('/notifications'),
      };
    }
    if (kind === 'password_changed' || kind === 'two_factor_reset') {
      // About the person only: nothing to open but their notifications.
      return { category: 'immediate', kind, href: link('/notifications') };
    }
    if (kind === 'contract_ending') {
      const day = typeof data.endsOn === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(data.endsOn) ? data.endsOn : null;
      if (!day) return null;
      return { category: 'immediate', kind, day, href: link('/admin/data-export') };
    }
    if (kind === 'data_export_changed') {
      const change = DATA_EXPORT_CHANGES.find((c) => c === data.change);
      if (!change) return null;
      return { category: 'immediate', kind, change, href: link('/admin/data-export') };
    }
    if (kind === 'audit_chain_head') {
      const seq = Number(data.seq);
      const hash = typeof data.hash === 'string' && /^[0-9a-f]{64}$/.test(data.hash) ? data.hash : null;
      if (!Number.isSafeInteger(seq) || seq < 1 || !hash) return null;
      const day = typeof data.checkedOn === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(data.checkedOn) ? data.checkedOn : undefined;
      return { category: 'immediate', kind, count: seq, hash, day, href: link('/admin/audit') };
    }
    if (kind === 'training_session_changed') {
      const reference = short(data.reference);
      const code = short(data.code);
      const sessionChange = data.change === 'cancelled' ? ('cancelled' as const) : ('changed' as const);
      if (!reference || !code || !notification.trainingSessionId) return null;
      return { category: 'immediate', kind, reference, code, sessionChange, href: link(`/training/sessions/${notification.trainingSessionId}`) };
    }
    if (kind === 'committee_minutes_to_sign' || kind === 'committee_meeting_scheduled' || kind === 'committee_meeting_tomorrow' || kind === 'committee_minutes_signed') {
      const reference = short(data.reference);
      const meetingId = typeof data.meetingId === 'string' && UUID.test(data.meetingId) ? data.meetingId : null;
      const day = typeof data.meetingOn === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(data.meetingOn) ? data.meetingOn : undefined;
      if (!reference || !meetingId) return null;
      return { category: 'immediate', kind, reference, day, href: link(`/committees/meetings/${meetingId}`) };
    }
    if (kind === 'action_not_effective') {
      const reference = short(data.reference);
      if (!reference || !notification.actionId) return null;
      return { category: 'immediate', kind, reference, href: link(`/actions/${notification.actionId}`) };
    }
    if (kind === 'provider_aoc_expired' || kind === 'provider_review_overdue') {
      // A provider's AOC expired, or its review overdue: the provider's page.
      const reference = short(data.reference);
      const providerId = typeof data.providerId === 'string' && UUID.test(data.providerId) ? data.providerId : null;
      const day = typeof data.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(data.day) ? data.day : null;
      if (!reference || !providerId || !day) return null;
      return { category: 'immediate', kind, reference, day, href: link(`/providers/${providerId}`) };
    }
    if (kind === 'control_check_due' || kind === 'control_check_overdue' || kind === 'control_check_review_due' || kind === 'control_check_review_overdue') {
      // A control check's occurrence: the check's page.
      const reference = short(data.reference);
      const checkId = typeof data.checkId === 'string' && UUID.test(data.checkId) ? data.checkId : null;
      const on = kind === 'control_check_review_overdue' ? data.performedOn : data.dueOn;
      const day = typeof on === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(on) ? on : null;
      const count = typeof data.days === 'number' && Number.isInteger(data.days) && data.days > 0 ? data.days : undefined;
      if (!reference || !checkId || !day) return null;
      if (kind === 'control_check_review_overdue' && count === undefined) return null;
      return { category: 'immediate', kind, reference, day, count, href: link(`/compliance/checks/${checkId}`) };
    }
    if (kind === 'inventory_crypto_expiring' || kind === 'inventory_crypto_expired') {
      // A key or certificate: its own page in the inventory.
      const reference = short(data.reference);
      const day = typeof data.endsOn === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(data.endsOn) ? data.endsOn : null;
      const cryptoId = typeof data.cryptoId === 'string' && /^[0-9a-f-]{36}$/.test(data.cryptoId) ? data.cryptoId : null;
      if (!reference || !day) return null;
      return { category: 'immediate', kind, reference, day, href: link(cryptoId ? `/inventory/crypto/${cryptoId}` : '/notifications') };
    }
    if (kind === 'investigation_step_assigned') {
      const reference = short(data.reference);
      if (!reference || !notification.investigationId) return null;
      return { category: 'immediate', kind, reference, href: link(`/investigations/${notification.investigationId}`) };
    }
    if (kind === 'sentinel_without_investigation' || kind === 'sentinel_untracked_past_deadline') {
      // To those who manage investigations, who may not read the incident
      // in full: the Investigations page, which lists these events.
      const reference = short(data.reference);
      if (!reference || !notification.incidentId) return null;
      const day = typeof data.dueOn === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(data.dueOn) ? data.dueOn : undefined;
      if (kind === 'sentinel_untracked_past_deadline' && !day) return null;
      return { category: 'immediate', kind, reference, day, href: link('/investigations') };
    }
    if (kind === 'report_pack_to_sign') {
      const number = short(data.number);
      const packId = typeof data.packId === 'string' && UUID.test(data.packId) ? data.packId : null;
      if (!number || !packId) return null;
      return { category: 'immediate', kind, number, href: link(`/reports/packs/${packId}`) };
    }
    if (kind === 'review_approval_requested') {
      const number = short(data.number);
      if (!number || !notification.documentId) return null;
      return {
        category: 'immediate',
        kind,
        number,
        href: link(`/policies/${notification.documentId}`),
      };
    }
    if (kind === 'document_step_assigned') {
      const number = short(data.number);
      if (!number || !notification.documentId) return null;
      const versionId = typeof data.versionId === 'string' && UUID.test(data.versionId)
        ? data.versionId
        : null;
      return {
        category: 'immediate',
        kind,
        number,
        version: Number(data.version) || undefined,
        step: data.step === 'approve' ? 'approve' : 'review',
        href: link(
          versionId
            ? `/policies/${notification.documentId}/versions/${versionId}`
            : `/policies/${notification.documentId}`,
        ),
      };
    }
    const reference = short(data.reference);
    if (!reference || !notification.incidentId) return null;
    return {
      category: 'immediate',
      kind: kind as ImmediateKind,
      reference,
      href: link(`/incidents/${notification.incidentId}`),
    };
  }

  /**
   * An address that can be written to. In SMTP mode, not one of a domain
   * that is never anyone's (the demo and test data use them, and a server
   * would only bounce them); the outbox keeps those, since it sends nothing.
   */
  private deliverable(email: string, sender: MailSender) {
    if (!email || !ADDRESS.test(email)) return false;
    return sender.mode === 'outbox' || !RESERVED_DOMAIN.test(email);
  }

  /**
   * For a client Trustline has suspended, which is sent nothing: drops as
   * `expired` what was queued more than EXPIRES_AFTER_MS ago and is not
   * being sent by another process, as sending would. Until then, the
   * client made active again sends it. Returns how many were dropped.
   */
  private expire(tenantId: string, now: Date) {
    return this.inClient(tenantId, async (tx) => {
      const dropped = await tx
        .update(emailQueue)
        .set({ status: 'skipped', reason: 'expired', claimedUntil: null, updatedAt: now })
        .where(
          and(
            lt(emailQueue.createdAt, new Date(now.getTime() - EXPIRES_AFTER_MS)),
            or(
              eq(emailQueue.status, 'pending'),
              and(eq(emailQueue.status, 'sending'), lt(emailQueue.claimedUntil, DB_NOW)),
            ),
          ),
        )
        .returning({
          id: emailQueue.id,
          userId: emailQueue.userId,
          category: emailQueue.category,
          notificationId: emailQueue.notificationId,
          attempts: emailQueue.attempts,
          createdAt: emailQueue.createdAt,
        });
      // In the sent-email log, as expired. Not what a request sends itself,
      // which it records: one left unsent is no email of the worker's.
      const ours = dropped.filter((d) => d.category !== 'sign_in_code');
      const kindOf = await this.kindsOf(tx, ours);
      for (const d of ours) {
        await this.log.record(tx, {
          tenantId,
          queueId: d.id,
          userId: d.userId,
          category: d.category as EmailCategory,
          kind: kindOf(d),
          status: 'expired',
          reason: 'expired',
          attempts: d.attempts,
          queuedAt: d.createdAt,
          at: now,
        });
      }
      return dropped.length;
    });
  }

  /**
   * Deletes what is finished and older than RETENTION_DAYS, the copies the
   * outbox kept for as long, and the sent-email log's entries that have not
   * changed for as long. A thousand of each at a time.
   */
  private purge(tenantId: string, now: Date) {
    const before = new Date(now.getTime() - RETENTION_DAYS * 86_400_000);
    return this.inClient(tenantId, async (tx) => {
      const old = tx
        .select({ id: emailQueue.id })
        .from(emailQueue)
        .where(
          and(
            inArray(emailQueue.status, ['sent', 'skipped', 'failed']),
            lt(emailQueue.updatedAt, before),
          ),
        )
        .limit(1000);
      await tx.delete(emailQueue).where(inArray(emailQueue.id, old));
      const kept = tx
        .select({ id: emailOutbox.id })
        .from(emailOutbox)
        .where(lt(emailOutbox.createdAt, before))
        .limit(1000);
      await tx.delete(emailOutbox).where(inArray(emailOutbox.id, kept));
      const logged = tx
        .select({ id: emailLog.id })
        .from(emailLog)
        .where(lt(emailLog.updatedAt, before))
        .limit(1000);
      await tx.delete(emailLog).where(inArray(emailLog.id, logged));
    });
  }
}
