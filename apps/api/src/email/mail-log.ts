import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { and, desc, eq, gte, lt, or, sql, type SQL } from 'drizzle-orm';
import type { Transaction } from '../database/client.js';
import { databaseFailure } from '../database/database-error.filter.js';
import { emailLog, users } from '../database/schema.js';
import { TenantDb } from '../database/tenant-db.service.js';
import { SUPPORTED_LOCALES } from '../i18n/locales.js';
import { shiftDay, startOfDay } from '../i18n/time-zones.js';
import type { AuthContext } from '../identity/auth.service.js';
import { IMMEDIATE_KINDS, WEEKLY, type EmailCategory } from './kinds.js';
import type { MailHeld, MailRoute } from './mail-routes.js';

/** How long entries are kept after they last changed: the queue's own (EmailWorker.RETENTION_DAYS). */
export const LOG_RETENTION_DAYS = 30;

/**
 * Where an email stands in the log: handed to a mail service (`sent`), kept
 * in the outbox and not sent (`kept`), not sent for a reason (`skipped`,
 * `expired`: queued more than a day before, or a digest past its day),
 * given up (`failed`), or waiting to be tried again (`retrying`).
 */
export const LOG_STATUSES = ['sent', 'kept', 'skipped', 'expired', 'failed', 'retrying'] as const;
export type LogStatus = (typeof LOG_STATUSES)[number];

/** What a request sends itself, outside the queue. */
export const REQUEST_KINDS = ['invitation', 'password_reset', 'password_reset_self', 'sign_in_code', 'connection_test'] as const;
export type RequestKind = (typeof REQUEST_KINDS)[number];

export type LogCategory = EmailCategory | 'request';

/** Every kind an entry can be of, with its category: what the screen filters on. */
export const LOG_KINDS: readonly { kind: string; category: LogCategory }[] = [
  ...IMMEDIATE_KINDS.map((kind) => ({ kind, category: 'immediate' as const })),
  { kind: 'daily_digest', category: 'daily_digest' },
  ...WEEKLY.map((kind) => ({ kind, category: 'weekly_digest' as const })),
  ...REQUEST_KINDS.map((kind) => ({ kind, category: 'request' as const })),
];

/** How an email went out, as the client is shown it: never which of Trustline's connections. */
export type LogRoute = {
  route: 'connection' | 'deployment' | 'outbox';
  connectionKind: 'smtp' | 'sendgrid' | null;
};
export const LOG_ROUTES = ['connection', 'deployment', 'outbox'] as const;

/**
 * The route of an email as the log says it: kept in the outbox (whatever
 * connection the client has, when nothing may be sent from here), its own
 * connection, by kind only, or the deployment's service. A client whose own
 * connection cannot send now is its connection's.
 */
export function routeOf(route: MailRoute | MailHeld): LogRoute {
  if ('held' in route) return { route: 'connection', connectionKind: route.connectionKind };
  if (route.sender.mode === 'outbox') return { route: 'outbox', connectionKind: null };
  if (route.connectionId && route.connectionKind) return { route: 'connection', connectionKind: route.connectionKind };
  return { route: 'deployment', connectionKind: null };
}

/** One email's entry, as it is recorded. */
export type LogEntry = {
  tenantId: string;
  /** The queue row, for what is queued and for a link or code a request sends; null for a test message. */
  queueId: string | null;
  /** Null only for a test message. */
  userId: string | null;
  category: LogCategory;
  kind: string;
  status: LogStatus;
  reason?: string | null;
  lastError?: string | null;
  attempts: number;
  nextAttemptAt?: Date | null;
  queuedAt: Date;
  sentAt?: Date | null;
  /**
   * What is kept of the email itself: the address and the subject as sent,
   * and its language. Never the body, a link or a code: nothing else of
   * the email is given here, so none can be stored.
   */
  to?: string | null;
  subject?: string | null;
  locale?: string | null;
  route?: LogRoute | null;
  /** When this was recorded. */
  at: Date;
};

const WORD = /^[a-z_]{1,40}$/;
const KIND = /^[a-z_]{1,60}$/;
const ERROR_CODE = /^[A-Za-z0-9_]{1,40}$/;
// eslint-disable-next-line no-control-regex
const oneLine = (value: string) => value.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').trim();
const clip = (value: string | null | undefined, max: number) => {
  if (!value) return null;
  const line = oneLine(value);
  return line.length === 0 ? null : line.slice(0, max);
};

/** A cursor: the time, to the microsecond, and the id of the last entry of a page. */
const cursorOf = (row: { atSort: string; id: string }) => Buffer.from(`${row.atSort}|${row.id}`, 'utf8').toString('base64url');
const CURSOR = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z)\|([0-9a-f-]{36})$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/**
 * A cursor as `list` takes it, or null (400): a real moment and a UUID,
 * checked here, so that a forged one never reaches the database as a value
 * it cannot read (security review of the API, L2).
 */
export const readLogCursor = (cursor: string) => {
  const m = CURSOR.exec(Buffer.from(cursor, 'base64url').toString('utf8'));
  if (!m || !UUID.test(m[2])) return null;
  // Date.parse takes 2026-02-30 as March 2nd: the moment must read back as written.
  const ms = Date.parse(m[1]);
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 19) !== m[1].slice(0, 19)) return null;
  return { at: m[1], id: m[2] };
};

export type LogFilters = {
  userId?: string;
  /** Part of the address, any case. */
  address?: string;
  kind?: string;
  status?: LogStatus;
  /** Days on the organization's calendar, both included, of when it was queued. */
  from?: string;
  to?: string;
};

/** The columns an entry is shown with: named, nothing else. */
const shownColumns = {
  id: emailLog.id,
  queuedAt: emailLog.queuedAt,
  sentAt: emailLog.sentAt,
  updatedAt: emailLog.updatedAt,
  attempts: emailLog.attempts,
  nextAttemptAt: emailLog.nextAttemptAt,
  userId: emailLog.userId,
  name: users.name,
  toAddress: emailLog.toAddress,
  category: emailLog.category,
  kind: emailLog.kind,
  subject: emailLog.subject,
  locale: emailLog.locale,
  status: emailLog.status,
  reason: emailLog.reason,
  lastError: emailLog.lastError,
  route: emailLog.route,
  connectionKind: emailLog.connectionKind,
  atSort: sql<string>`to_char(${emailLog.queuedAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
};

type ShownRow = {
  id: string;
  queuedAt: Date;
  sentAt: Date | null;
  updatedAt: Date;
  attempts: number;
  nextAttemptAt: Date | null;
  userId: string | null;
  name: unknown;
  toAddress: string | null;
  category: string;
  kind: string;
  subject: string | null;
  locale: string | null;
  status: string;
  reason: string | null;
  lastError: string | null;
  route: string | null;
  connectionKind: string | null;
  atSort: string;
};

const shown = (r: ShownRow) => ({
  id: r.id,
  queuedAt: r.queuedAt.toISOString(),
  sentAt: r.sentAt?.toISOString() ?? null,
  updatedAt: r.updatedAt.toISOString(),
  attempts: r.attempts,
  nextAttemptAt: r.status === 'retrying' ? (r.nextAttemptAt?.toISOString() ?? null) : null,
  recipient: { userId: r.userId, name: r.name ?? null, address: r.toAddress },
  category: r.category,
  kind: r.kind,
  subject: r.subject,
  locale: r.locale,
  status: r.status,
  reason: r.reason,
  error: r.lastError,
  route: r.route,
  connectionKind: r.connectionKind,
});

/** `%` and `_` as themselves in a LIKE pattern. */
const literal = (value: string) => value.replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * The sent-email log (docs/specs/email.md, "The sent-email log"): every
 * email Trustline sent or tried to send to the client's people, queued or
 * sent by a request, with its recipient's address, its subject as sent and
 * how it went, kept for LOG_RETENTION_DAYS. Never its body, a link or a
 * code: an entry is given only those.
 *
 * Recorded in the transaction that records the outcome (the queue row's,
 * for what is queued), in a savepoint: an entry that cannot be written is
 * logged and the email's outcome is still recorded, so that nothing about
 * the log can make an email be sent twice, or an action fail.
 */
@Injectable()
export class MailLog {
  private readonly logger = new Logger(MailLog.name);

  constructor(private readonly tenantDb: TenantDb) {}

  /**
   * Records an email's outcome: one entry per queue row, updated at each
   * attempt (the address, subject and last error of an earlier attempt are
   * kept when this one has none); or a new entry for a test message.
   */
  async record(tx: Transaction, entry: LogEntry) {
    const values = {
      tenantId: entry.tenantId,
      queueId: entry.queueId,
      userId: entry.userId,
      category: entry.category,
      kind: KIND.test(entry.kind) ? entry.kind : 'unknown',
      status: entry.status,
      reason: entry.reason && WORD.test(entry.reason) ? entry.reason : null,
      lastError: entry.lastError ? (ERROR_CODE.test(entry.lastError) ? entry.lastError : 'unknown') : null,
      attempts: Math.max(0, entry.attempts),
      nextAttemptAt: entry.nextAttemptAt ?? null,
      route: entry.route?.route ?? null,
      connectionKind: entry.route?.route === 'connection' ? entry.route.connectionKind : null,
      queuedAt: entry.queuedAt,
      sentAt: entry.sentAt ?? null,
      toAddress: clip(entry.to, 320),
      subject: clip(entry.subject, 300),
      locale: entry.locale && (SUPPORTED_LOCALES as readonly string[]).includes(entry.locale) ? entry.locale : null,
      updatedAt: entry.at,
    };
    try {
      await tx.transaction(async (savepoint) => {
        const insert = savepoint.insert(emailLog).values(values);
        if (entry.queueId === null) {
          await insert;
          return;
        }
        await insert.onConflictDoUpdate({
          target: [emailLog.tenantId, emailLog.queueId],
          set: {
            status: values.status,
            reason: values.reason,
            lastError: sql`coalesce(excluded.last_error, ${emailLog.lastError})`,
            attempts: values.attempts,
            nextAttemptAt: values.nextAttemptAt,
            route: values.route,
            connectionKind: values.connectionKind,
            sentAt: values.sentAt,
            toAddress: sql`coalesce(excluded.to_address, ${emailLog.toAddress})`,
            subject: sql`coalesce(excluded.subject, ${emailLog.subject})`,
            locale: sql`coalesce(excluded.locale, ${emailLog.locale})`,
            updatedAt: values.updatedAt,
          },
        });
      });
    } catch (error) {
      const code = databaseFailure(error)?.code;
      this.logger.error(
        `Sent-email log not recorded for client ${entry.tenantId}: ${error instanceof Error ? error.name : 'unknown error'}${code ? ` (${code})` : ''}`,
      );
    }
  }

  /** Records an entry in a transaction of its own, for the client. */
  recordFor(entry: LogEntry) {
    return this.tenantDb.withTenant(entry.tenantId, (tx) => this.record(tx, entry));
  }

  /**
   * A page of the log, newest first by when it was queued, by key:
   * `before` is the `next` of the page before. Only the client's own
   * entries: row-level security, in the client's transaction.
   */
  list(auth: AuthContext, input: LogFilters & { before?: { at: string; id: string }; pageSize: number }) {
    const zone = auth.tenant.timeZone;
    // Row-level security keeps the client to its own; said here as well.
    const where: SQL[] = [eq(emailLog.tenantId, auth.tenant.id)];
    if (input.userId) where.push(eq(emailLog.userId, input.userId));
    if (input.address) where.push(sql`${emailLog.toAddress} ilike ${`%${literal(input.address)}%`} escape '\\'`);
    if (input.kind) where.push(eq(emailLog.kind, input.kind));
    if (input.status) where.push(eq(emailLog.status, input.status));
    if (input.from) where.push(gte(emailLog.queuedAt, startOfDay(input.from, zone)));
    if (input.to) where.push(lt(emailLog.queuedAt, startOfDay(shiftDay(input.to, 1), zone)));
    if (input.before) {
      const at = sql`${input.before.at}::timestamptz`;
      where.push(or(lt(emailLog.queuedAt, at), and(eq(emailLog.queuedAt, at), lt(emailLog.id, input.before.id)))!);
    }
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const rows = (await tx
        .select(shownColumns)
        .from(emailLog)
        .leftJoin(users, and(eq(users.tenantId, emailLog.tenantId), eq(users.id, emailLog.userId)))
        .where(and(...where))
        .orderBy(desc(emailLog.queuedAt), desc(emailLog.id))
        .limit(input.pageSize + 1)) as ShownRow[];
      const page = rows.slice(0, input.pageSize);
      const more = rows.length > input.pageSize;
      return {
        items: page.map(shown),
        next: more ? cursorOf(page.at(-1)!) : null,
        retentionDays: LOG_RETENTION_DAYS,
      };
    });
  }

  /** One entry of the client's; 404 for any other, another client's included. */
  one(auth: AuthContext, id: string) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const [row] = (await tx
        .select(shownColumns)
        .from(emailLog)
        .leftJoin(users, and(eq(users.tenantId, emailLog.tenantId), eq(users.id, emailLog.userId)))
        .where(and(eq(emailLog.tenantId, auth.tenant.id), eq(emailLog.id, id)))) as ShownRow[];
      if (!row) throw new NotFoundException();
      return shown(row);
    });
  }
}
