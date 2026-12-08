import { Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { and, asc, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import type { Database, Transaction } from '../database/client.js';
import { databaseFailure } from '../database/database-error.filter.js';
import { DATABASE } from '../database/database.constants.js';
import {
  auditChainCheckpoints,
  auditChainHeads,
  auditChainVerifications,
  notifications,
  tenants,
} from '../database/schema.js';
import { TenantDb } from '../database/tenant-db.service.js';
import { randomUUID } from 'node:crypto';
import { MailQueue } from '../email/mail-queue.service.js';
import { dayOf, isoWeekOf, momentIn, startOfDay } from '../i18n/time-zones.js';
import { AccessService } from '../identity/access.service.js';
import { ExternalAccessService } from '../identity/external-access.service.js';
import { ProvisioningService } from '../identity/provisioning.service.js';
import { AuditKeys } from './audit-keys.js';
import { madeByCutOff, RedactionKeys } from './redaction-keys.js';
import { markerHolds, pathHolds } from './redaction-rules.js';
import {
  bodyOf,
  GENESIS_HASH,
  ipCommitmentOf,
  linkHash,
  sha256,
} from './chain.js';

/** Every fifteen minutes; each client is checked once a day. */
export const AUDIT_CHECK_EVERY_MS = 15 * 60_000;
/** The hour of the day, on the client's clock, from which it is checked. */
export const AUDIT_CHECK_HOUR = 2;
/** Entries checked per statement. */
const BATCH = 10_000;
/** How long any one statement may take, as for the other checks. */
export const AUDIT_CHECK_STATEMENT_TIMEOUT_MS = 30_000;
/** The slack for an entry's time against the checkpoint before it. */
const SLACK_MS = 10 * 60_000;
/** How long addresses of sign-ins are kept (decision 7). */
export const ADDRESS_KEEP_YEARS = 2;

/**
 * The day of the week, on the client's calendar, of its full check: from
 * its id, which nothing in the database can change (security review 12,
 * M1). 0 is Sunday.
 */
export const fullCheckDayOf = (tenantId: string) =>
  Number.parseInt(tenantId.replaceAll('-', '').slice(0, 8), 16) % 7;
const weekdayOf = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();

export type ChainBreak =
  (typeof auditChainVerifications.kind.enumValues)[number];

export type ChainCheck = {
  tenantId: string;
  result: 'passed' | 'failed';
  full: boolean;
  fromSeq: number;
  toSeq: number;
  kind: ChainBreak | null;
  firstBadSeq: number | null;
  firstBadEntryId: string | null;
  /** Whether the checkpoint made on success is signed. */
  signed: boolean;
  /**
   * The entries found masked exactly as the redaction register records
   * (`audit_redactions`): reported, and read on past, not a break.
   */
  redactedSeqs: number[];
};

/** A redaction of one entry, as the register records it, in the order made. */
type Redaction = { entryId: string; fieldPath: string[]; marker: string; originalBodyHash: string; redactedBodyHash: string };

/** The value at a path of an entry's `changes` (its text, as stored), or undefined. */
const valueAt = (changes: string | null, path: string[]): unknown => {
  let at: unknown = changes === null ? null : JSON.parse(changes);
  for (const key of path) {
    if (at === null || typeof at !== 'object') return undefined;
    at = Array.isArray(at) ? (/^[0-9]+$/.test(key) ? at[Number(key)] : undefined) : (at as Record<string, unknown>)[key];
  }
  return at;
};

/**
 * Whether an entry whose body no longer matches its seal was masked as the
 * register says: its signed redactions lead, one after another, from the
 * sealed body hash to the one found now, each of this very entry, and each
 * masked field holds its marker (security reviews 38 and 39). The chain of
 * redactions is followed by its hashes, not by the rows' order: no two
 * rows may start from the same hash.
 */
export const redactedAsRecorded = (
  list: Redaction[] | undefined,
  sealedBodyHash: string,
  bodyHash: string,
  entry: { id: string; changes: string | null },
) => {
  if (!list || list.length === 0) return false;
  const next = new Map<string, Redaction>();
  for (const r of list) {
    if (r.entryId !== entry.id || next.has(r.originalBodyHash)) return false;
    next.set(r.originalBodyHash, r);
  }
  const markers = new Map<string, string>();
  let from = sealedBodyHash;
  for (let i = 0; i < list.length; i++) {
    const r = next.get(from);
    if (!r) return false;
    markers.set(JSON.stringify(r.fieldPath), r.marker);
    from = r.redactedBodyHash;
  }
  if (from !== bodyHash) return false;
  for (const [path, marker] of markers) if (valueAt(entry.changes, JSON.parse(path) as string[]) !== marker) return false;
  return true;
};

const ERROR_CODE = /^(?:[0-9A-Z]{5}|E[A-Z_]{2,30})$/;
/** The kind of a failure, never its message: see deadline-check.service.ts. */
const kindOf = (error: unknown) => {
  if (!(error instanceof Error)) return 'unknown error';
  const name = error.name === 'Error' ? error.constructor.name : error.name;
  const own = (error as { code?: unknown }).code;
  const code =
    databaseFailure(error)?.code ??
    (typeof own === 'string' && ERROR_CODE.test(own) ? own : null);
  return code ? `${name} (${code})` : name;
};

type Row = {
  seq: string;
  entry_id: string;
  prev_hash: string;
  body_hash: string;
  hash: string;
  ip_commitment: string | null;
  id: string | null;
  tenant_id: string | null;
  occurred_at: string | null;
  occurred_ms: string | null;
  actor_id: string | null;
  action: string | null;
  entity_type: string | null;
  entity_id: string | null;
  changes: string | null;
  ip_address: string | null;
  ip_salt: string | null;
};

class Broken extends Error {
  constructor(
    readonly kind: ChainBreak,
    readonly seq: number | null,
    readonly entryId: string | null = null,
  ) {
    super(kind);
  }
}

/**
 * The daily verification of each client's audit chain
 * (docs/specs/audit-trail.md, "The daily verification"), beside the other
 * checks and built the same way:
 *
 * - **When:** at the first run after 02:00 on the client's calendar, once a
 *   day; from the last signed checkpoint, and from entry 1 at least once a
 *   week. Every client, suspended or not: what was recorded is checked
 *   whatever the subscription.
 * - **What:** every seal from there to the head, rebuilt here from the
 *   entries (`chain.ts`), not by the database's functions; the links; the
 *   numbers; that every seal has its entry and every entry older than ten
 *   minutes its seal; that the head reaches, and matches, every signed
 *   checkpoint; and that no entry is dated more than ten minutes before the
 *   checkpoint before it.
 * - **On success:** a checkpoint of the head, signed with Trustline's key
 *   (`AuditKeys`), or unsigned without one.
 * - **On failure:** the result says the kind and the first entry found
 *   wrong; the server log names the client and the kind, nothing of any
 *   entry; Trustline's own log says it (`audit_chain_broken`); and the
 *   client's holders of `audit.view` and `settings.manage` are told at once
 *   in the app, the first time it is found.
 *
 * Each client in one transaction, under a lock of its own, so that two API
 * processes never check it at once; no statement over 30 seconds. Started
 * by `main.ts` only; tests call `verify()`.
 */
@Injectable()
export class AuditChainCheck implements OnModuleDestroy {
  private readonly logger = new Logger(AuditChainCheck.name);
  private timer?: NodeJS.Timeout;
  private current?: Promise<unknown>;
  private stopped = true;
  statementTimeoutMs = AUDIT_CHECK_STATEMENT_TIMEOUT_MS;
  /** Seals read per statement. A field, so that a test can make it small. */
  batch = BATCH;
  /**
   * Run after each batch of seals is checked: for a test only, to write
   * while a check is under way (security review 12, H2).
   */
  afterBatch?: () => Promise<void>;

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly tenantDb: TenantDb,
    private readonly keys: AuditKeys,
    private readonly redactionKeys: RedactionKeys,
    private readonly access: AccessService,
    private readonly mail: MailQueue,
    private readonly provisioning: ProvisioningService,
    private readonly externalAccess: ExternalAccessService,
  ) {}

  start(everyMs = AUDIT_CHECK_EVERY_MS, only?: string[]) {
    if (!this.stopped) return;
    this.stopped = false;
    // Said once: the name of what is missing, never a value.
    if (this.keys.problem) this.logger.warn(this.keys.problem);
    const next = (delay: number) => {
      this.timer = setTimeout(() => {
        this.current = this.run(new Date(), only)
          .catch((error: unknown) => {
            this.logger.error(`Audit chain check failed: ${kindOf(error)}`);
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

  /** One pass: every client due for its daily check, as of `now`. */
  async run(now = new Date(), only?: string[]) {
    const clients = await this.db.transaction(async (tx) => {
      await this.limitStatements(tx);
      return tx
        .select({ id: tenants.id, timeZone: tenants.timeZone })
        .from(tenants)
        .where(only ? inArray(tenants.id, only) : undefined)
        .orderBy(asc(tenants.id));
    });
    const done = { checked: 0, broken: 0, failed: 0 };
    for (const client of clients) {
      if (this.stopped && this.current !== undefined) break;
      // On every run, whatever the hour: external reviewers whose last day
      // has passed lose their access, and addresses past their time are
      // cleared. Each in a short transaction of its own.
      try {
        await this.externalAccess.endExpired(client.id, client.timeZone, now);
        await this.forgetAddresses(client.id, now);
      } catch (error) {
        done.failed += 1;
        this.logger.error(`Audit housekeeping failed for client ${client.id}: ${kindOf(error)}`);
      }
      if (Number(momentIn(now, client.timeZone).slice(11, 13)) < AUDIT_CHECK_HOUR) continue;
      try {
        const result = await this.verify(client.id, { now, scheduled: client.timeZone });
        if (!result) continue;
        done.checked += 1;
        if (result.result === 'failed') done.broken += 1;
      } catch (error) {
        done.failed += 1;
        this.logger.error(`Audit chain check failed for client ${client.id}: ${kindOf(error)}`);
      }
    }
    if (done.checked + done.failed > 0) {
      const summary = `Audit chain check: ${done.checked} clients checked, ${done.broken} broken, ${done.failed} failed${this.keys.signer ? '' : ', checkpoints unsigned'}`;
      if (done.broken + done.failed > 0) this.logger.warn(summary);
      else this.logger.log(summary);
    }
    return done;
  }

  private async limitStatements(tx: Transaction) {
    await tx.execute(
      sql`select set_config('statement_timeout', ${String(this.statementTimeoutMs)}, true)`,
    );
  }

  /**
   * Clears the addresses of sign-ins older than two years (decision 7),
   * with their salt and nothing else: the chain stays whole. Audited when
   * any was cleared.
   */
  private forgetAddresses(tenantId: string, now: Date) {
    return this.tenantDb.withTenant(tenantId, async (tx) => {
      await this.limitStatements(tx);
      // Two years before `now`, but never later than two years before the
      // database's own time, which the function holds to: a run given a
      // later moment than the database's clock (a clock ahead, a run
      // started in the future by a test), or a 29 February, which
      // JavaScript takes back to 1 March and PostgreSQL to 28 February,
      // would otherwise be refused (23514) and clear nothing.
      const { rows } = await tx.execute<{ cleared: number; before: string }>(sql`
        with cut as (
          select least(${now.toISOString()}::timestamptz, now()) - make_interval(years => ${ADDRESS_KEEP_YEARS}) as before
        )
        select audit_log_forget_addresses(cut.before) as cleared,
               to_char(cut.before at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as before
        from cut`);
      const cleared = Number(rows[0].cleared);
      if (cleared > 0) {
        await this.provisioning.audit(tx, tenantId, null, 'audit_addresses_cleared', 'tenant', tenantId, {
          before: rows[0].before,
          count: cleared,
        });
      }
      return cleared;
    });
  }

  /**
   * Checks one client's chain and records the result. `full` checks from
   * entry 1. `scheduled` (the client's time zone) makes it the daily run:
   * nothing is done if the client was checked today on its calendar; it
   * is full on the client's own day of the week (`fullCheckDayOf`); and
   * the week's first one emails the head to the Administrators. Answers
   * null when nothing was done (checked already, or being checked
   * elsewhere).
   *
   * In one transaction that sees one moment throughout (repeatable read,
   * security review 12, H2): an entry sealed while the check runs is left
   * for the next one, not taken for a break. It writes no audit entry, whose
   * seal would wait on the head.
   */
  verify(
    tenantId: string,
    options: { full?: boolean; now?: Date; scheduled?: string } = {},
  ): Promise<ChainCheck | null> {
    const now = options.now ?? new Date();
    return this.tenantDb.withTenant(
      tenantId,
      async (tx) => {
        await this.limitStatements(tx);
        const { rows: lock } = await tx.execute<{ locked: boolean }>(
          sql`select pg_try_advisory_xact_lock(hashtextextended(${`trustline.audit-chain.${tenantId}`}, 0)) as locked`,
        );
        if (!lock[0].locked) return null;
        const [previous] = await tx
          .select({
            runAt: auditChainVerifications.runAt,
            result: auditChainVerifications.result,
            kind: auditChainVerifications.kind,
            confirmed: auditChainVerifications.confirmed,
          })
          .from(auditChainVerifications)
          .orderBy(desc(auditChainVerifications.runAt))
          .limit(1);
        let full = options.full ?? false;
        const zone = options.scheduled;
        if (zone) {
          const today = dayOf(now, zone);
          // Checked today only by what a row cannot fake (security review
          // 14, M5): a break found today, or a checkpoint signed today.
          if (await this.checkedOn(tx, tenantId, today, zone)) return null;
          full ||= weekdayOf(today) === fullCheckDayOf(tenantId);
        }
        const check = await this.check(tx, tenantId, full, now);
        const checkpointId = await this.record(tx, tenantId, check, now, previous ?? null);
        if (zone && check.result === 'passed') await this.tellHead(tx, tenantId, check, now, zone, checkpointId);
        return check;
      },
      { isolationLevel: 'repeatable read' },
    );
  }

  /**
   * Once a week, the first check that passes emails the head's number and
   * hash to the client's Administrators (decision 5): a copy outside
   * Trustline's hands, not to be switched off.
   */
  /** A checkpoint that holds: signed under a known key, or, with no key configured, unsigned. */
  private holds(tenantId: string, cp: { seq: number; hash: string; at: Date; keyId: string | null; signature: string | null }) {
    const state = this.keys.check({ ...cp, tenantId });
    return state === 'valid' || (state === 'unsigned' && !this.keys.signer);
  }

  /** Whether the client was checked on this day: a break found, or a checkpoint signed. */
  private async checkedOn(tx: Transaction, tenantId: string, today: string, zone: string) {
    const since = startOfDay(today, zone);
    const runs = await tx
      .select({
        result: auditChainVerifications.result,
        seq: auditChainCheckpoints.seq,
        hash: auditChainCheckpoints.hash,
        at: auditChainCheckpoints.at,
        keyId: auditChainCheckpoints.keyId,
        signature: auditChainCheckpoints.signature,
      })
      .from(auditChainVerifications)
      .leftJoin(
        auditChainCheckpoints,
        and(
          eq(auditChainCheckpoints.tenantId, auditChainVerifications.tenantId),
          eq(auditChainCheckpoints.id, auditChainVerifications.checkpointId),
        ),
      )
      .where(gte(auditChainVerifications.runAt, since));
    return runs.some(
      (r) =>
        r.result === 'failed' ||
        (r.at !== null && dayOf(r.at, zone) === today && this.holds(tenantId, { seq: r.seq!, hash: r.hash!, at: r.at, keyId: r.keyId, signature: r.signature })),
    );
  }

  private async tellHead(tx: Transaction, tenantId: string, check: ChainCheck, now: Date, zone: string, checkpointId: string | null) {
    if (!('head' in check) || check.toSeq === 0) return;
    const head = (check as ChainCheck & { head: { seq: number; hash: string } }).head;
    // Once a week: the first checkpoint that holds signed this ISO week,
    // which an inserted row cannot fake (security review 14, M5).
    const week = isoWeekOf(dayOf(now, zone));
    const earlier = await tx
      .select()
      .from(auditChainCheckpoints)
      .where(gte(auditChainCheckpoints.at, new Date(now.getTime() - 8 * 86_400_000)));
    if (earlier.some((cp) => cp.id !== checkpointId && isoWeekOf(dayOf(cp.at, zone)) === week && this.holds(tenantId, cp))) return;
    const { rows } = await tx.execute<{ id: string }>(sql`
      select distinct u.id from users u
      join role_assignments ra on ra.user_id = u.id
      join roles r on r.id = ra.role_id
      where u.status = 'active' and r.is_system and r.code = 'administrator'`);
    if (rows.length === 0) return;
    const written = rows.map((u) => ({
      id: randomUUID(),
      tenantId,
      userId: u.id,
      kind: 'audit_chain_head' as const,
      incidentId: null,
      data: { seq: head.seq, hash: head.hash, checkedOn: dayOf(now, zone), serious: false },
    }));
    await tx.insert(notifications).values(written);
    await this.mail.enqueue(tx, tenantId, written);
  }

  /** The check itself, in the client's transaction. Records nothing. */
  private async check(tx: Transaction, tenantId: string, full: boolean, now: Date) {
    const [head] = await tx
      .select({ seq: auditChainHeads.seq, hash: auditChainHeads.hash })
      .from(auditChainHeads);
    const headSeq = head?.seq ?? 0;
    const headHash = head?.hash ?? GENESIS_HASH;
    const checkpoints = await tx
      .select()
      .from(auditChainCheckpoints)
      .orderBy(asc(auditChainCheckpoints.seq), asc(auditChainCheckpoints.at));
    let fromSeq = 1;
    const redactedSeqs: number[] = [];
    try {
      // The checkpoints this API can trust: signed under a key it knows.
      const trusted: { seq: number; hash: string; at: Date }[] = [];
      for (const cp of checkpoints) {
        const state = this.keys.check({ ...cp, tenantId });
        // A key not known and not retired is as bad as a wrong signature
        // (security review 12, M2): else one rewritten key id hides the
        // checkpoint that would show the chain was cut.
        if (state === 'invalid' || state === 'unknown') throw new Broken('bad_checkpoint', cp.seq);
        // With a key configured, every checkpoint is signed: one unsigned
        // had its key or signature cleared (security review 14, L1), unless
        // it is older than signing began (AUDIT_SIGNED_SINCE).
        if (state === 'unsigned' && this.keys.signer && !(this.keys.signedSince && cp.at < this.keys.signedSince)) {
          throw new Broken('bad_checkpoint', cp.seq);
        }
        if (state === 'valid') trusted.push({ seq: cp.seq, hash: cp.hash, at: cp.at });
      }
      const last = trusted.at(-1);
      if (last && headSeq < last.seq) throw new Broken('head_rewound', headSeq + 1);
      fromSeq = full || !last ? 1 : last.seq;
      full ||= fromSeq === 1;
      // The trusted checkpoints by number, and the latest one before each
      // entry, for the time check.
      const bySeq = new Map(trusted.map((cp) => [cp.seq, cp]));
      let before = 0;
      const latestBefore = (seq: number) => {
        while (before + 1 < trusted.length && trusted[before + 1].seq < seq) before++;
        return trusted[before] && trusted[before].seq < seq ? trusted[before] : undefined;
      };

      // The client's recorded redactions, by entry. Only a row whose
      // signature holds, under a redaction key (never a checkpoint's),
      // counts; any other is itself a break at its entry (security reviews
      // 39 and 41, M1). All of them: an entry of the trail read today may
      // name a redaction of an older entry.
      const { rows: registered } = await tx.execute<{
        id: string; seq: string; entry_id: string; field_path: string[]; marker: string | null; original_body_hash: string;
        redacted_body_hash: string; ordered_by: string; reason: string; operator: string | null; redacted_at: string;
        key_id: string | null; signature: string | null;
      }>(sql`
        select id::text as id, seq::text as seq, entry_id::text as entry_id, field_path, marker, original_body_hash, redacted_body_hash,
               ordered_by, reason, operator,
               to_char(redacted_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as redacted_at, key_id, signature
        from audit_redactions
        where tenant_id = ${tenantId}::uuid order by seq, id`);
      const redactions = new Map<number, Redaction[]>();
      const forged = new Set<number>();
      /** The valid rows, by id: what each `audit_entry_redacted` entry must name (S1). */
      const validRows = new Map<string, { seq: number; fieldPath: string; keyId: string }>();
      for (const r of registered) {
        const seq = Number(r.seq);
        const redactedAt = new Date(`${r.redacted_at.slice(0, 23)}Z`);
        const holds =
          r.marker !== null &&
          // Within the job's rules, the fixed marker included (security review 43, S1).
          markerHolds(r.marker) &&
          pathHolds(r.field_path) &&
          r.operator !== null &&
          // Signed to the millisecond: a row with more is not as signed.
          r.redacted_at.endsWith('000Z') &&
          this.redactionKeys.check({
            tenantId, seq, entryId: r.entry_id, fieldPath: r.field_path, marker: r.marker,
            originalBodyHash: r.original_body_hash, redactedBodyHash: r.redacted_body_hash,
            orderedBy: r.ordered_by, reason: r.reason, operator: r.operator, redactedAt,
            keyId: r.key_id, signature: r.signature,
          }) === 'valid';
        if (!holds) {
          if (seq >= fromSeq) forged.add(seq);
          continue;
        }
        validRows.set(r.id, { seq, fieldPath: r.field_path.join('.'), keyId: r.key_id! });
        if (seq < fromSeq) continue;
        const list = redactions.get(seq) ?? [];
        list.push({ entryId: r.entry_id, fieldPath: r.field_path, marker: r.marker!, originalBodyHash: r.original_body_hash, redactedBodyHash: r.redacted_body_hash });
        redactions.set(seq, list);
      }

      // The trail's own entries of a redaction, read on the way (S1).
      const told = new Map<string, { at: number; seq: unknown; fieldPath: unknown }[]>();
      /** The redactions of entries older than the window that an entry read today names: the id, and where. */
      const saidInWindow = new Map<string, number>();

      let expected = fromSeq;
      let prev: string | null = fromSeq === 1 ? GENESIS_HASH : null;
      for (let from = fromSeq; from <= headSeq; from += this.batch) {
        const { rows } = await tx.execute<Row>(sql`
          select c.seq::text as seq, c.entry_id, c.prev_hash, c.body_hash, c.hash, c.ip_commitment,
                 e.id, e.tenant_id::text as tenant_id,
                 to_char(e.occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as occurred_at,
                 (extract(epoch from e.occurred_at) * 1000)::bigint::text as occurred_ms,
                 e.actor_id::text as actor_id, e.action, e.entity_type, e.entity_id::text as entity_id,
                 e.changes::text as changes, e.ip_address, e.ip_salt
          from audit_chain c
          left join audit_log e on e.id = c.entry_id and e.tenant_id = c.tenant_id
          where c.seq between ${from} and ${Math.min(from + this.batch - 1, headSeq)}
          order by c.seq`);
        for (const row of rows) {
          const seq = Number(row.seq);
          if (seq !== expected) throw new Broken('gap', expected);
          if (row.id === null) throw new Broken('missing_entry', seq, row.entry_id);
          // A register row not signed by Trustline: written round the job.
          if (forged.has(seq)) throw new Broken('content_changed', seq, row.id);
          // Its address, while kept, is the one committed to.
          if (row.ip_address !== null && ipCommitmentOf(row.ip_salt, row.ip_address) !== row.ip_commitment) {
            throw new Broken('content_changed', seq, row.id);
          }
          const body = bodyOf(
            {
              id: row.id,
              tenantId: row.tenant_id!,
              occurredAt: row.occurred_at!,
              actorId: row.actor_id,
              action: row.action!,
              entityType: row.entity_type,
              entityId: row.entity_id,
              changes: row.changes,
            },
            seq,
            row.ip_commitment,
          );
          const bodyHash = sha256(body);
          // An entry with signed redactions is as the last one left it, never
          // back as sealed: a redaction undone is a change too (review 41, C1).
          if (bodyHash !== row.body_hash || redactions.has(seq)) {
            // Masked by Trustline's operators on the client's order, as the
            // register says: reported, and read on past (security review 38).
            if (!redactedAsRecorded(redactions.get(seq), row.body_hash, bodyHash, { id: row.id, changes: row.changes })) throw new Broken('content_changed', seq, row.id);
            redactedSeqs.push(seq);
          }
          if (prev !== null && row.prev_hash !== prev) throw new Broken('content_changed', seq, row.id);
          if (linkHash(seq, row.prev_hash, row.body_hash) !== row.hash) {
            throw new Broken('content_changed', seq, row.id);
          }
          const signed = bySeq.get(seq);
          if (signed && signed.hash !== row.hash) throw new Broken('head_rewound', seq, row.id);
          const cp = latestBefore(seq);
          if (cp && Number(row.occurred_ms) < cp.at.getTime() - SLACK_MS) {
            throw new Broken('backdated', seq, row.id);
          }
          if (row.action === 'audit_entry_redacted') {
            let said: { redactionId?: unknown; seq?: unknown; fieldPath?: unknown } = {};
            try {
              said = row.changes === null ? {} : (JSON.parse(row.changes) as typeof said);
            } catch {
              throw new Broken('content_changed', seq, row.id);
            }
            const id = typeof said.redactionId === 'string' ? said.redactionId : '';
            told.set(id, [...(told.get(id) ?? []), { at: seq, seq: said.seq, fieldPath: said.fieldPath }]);
          }
          prev = row.hash;
          expected = seq + 1;
        }
        if (rows.length === 0) break;
        await this.afterBatch?.();
      }
      if (expected !== headSeq + 1) throw new Broken('gap', expected);
      // Each signed redaction read has exactly one entry in the trail, later
      // than the entry it masked, saying the same; and each such entry names
      // a signed redaction (security review 41, S1).
      for (const [id, row] of validRows) {
        if (row.seq < fromSeq) continue;
        const entries = told.get(id) ?? [];
        if (entries.length !== 1 || entries[0].at <= row.seq || entries[0].seq !== row.seq || entries[0].fieldPath !== row.fieldPath) {
          throw new Broken('content_changed', row.seq);
        }
      }
      for (const [id, entries] of told) {
        const row = validRows.get(id);
        for (const e of entries) {
          if (!row || e.at <= row.seq || e.seq !== row.seq || e.fieldPath !== row.fieldPath) throw new Broken('content_changed', e.at);
        }
        // Said once only. A row older than the window is not counted
        // above, so its entries are counted here: two of them read today,
        // or one today and one before (security review 43, C1).
        if (entries.length > 1) throw new Broken('content_changed', entries[1].at);
        if (row && row.seq < fromSeq) saidInWindow.set(id, entries[0].at);
      }
      if (saidInWindow.size > 0) {
        const { rows: saidBefore } = await tx.execute<{ id: string }>(sql`
          select e.changes->>'redactionId' as id
          from audit_chain c
          join audit_log e on e.id = c.entry_id and e.tenant_id = c.tenant_id
          where c.seq < ${fromSeq} and e.action = 'audit_entry_redacted'
            and e.changes->>'redactionId' = any(${`{${[...saidInWindow.keys()].join(',')}}`}::text[])
          limit 1`);
        if (saidBefore.length > 0) throw new Broken('content_changed', saidInWindow.get(saidBefore[0].id) ?? null);
      }
      // A row under a retired key holds only if it was made by the key's
      // cut-off: its entry in the trail is under a trusted checkpoint signed
      // by then, which the redaction key cannot make (security review 43,
      // S4). The row's own time is signed by the very key, and proves nothing.
      for (const [id, entries] of told) {
        const row = validRows.get(id)!;
        const cutOff = this.redactionKeys.cutOffs.get(row.keyId);
        if (cutOff && !madeByCutOff(cutOff, entries[0].at, trusted, now)) throw new Broken('content_changed', row.seq);
      }
      if (headSeq > 0 && prev !== headHash) throw new Broken('content_changed', headSeq);
      // Seals past the head: written round the sealing function.
      const { rows: past } = await tx.execute<{ seq: string }>(
        sql`select min(seq)::text as seq from audit_chain where seq > ${headSeq}`,
      );
      if (past[0].seq !== null) throw new Broken('content_changed', Number(past[0].seq));
      // Entries with no seal: written round the trigger. Every one, every
      // day, whatever its time says (security review 12, M3): an entry and
      // its seal commit together, so this moment sees both or neither.
      const { rows: unsealed } = await tx.execute<{ id: string }>(sql`
        select e.id from audit_log e
        where not exists (select from audit_chain c where c.tenant_id = e.tenant_id and c.entry_id = e.id)
        order by e.occurred_at, e.id
        limit 1`);
      if (unsealed.length > 0) throw new Broken('missing_seal', null, unsealed[0].id);
    } catch (error) {
      if (!(error instanceof Broken)) throw error;
      return {
        tenantId,
        full,
        toSeq: headSeq,
        signed: false,
        fromSeq,
        result: 'failed' as const,
        kind: error.kind,
        firstBadSeq: error.seq,
        firstBadEntryId: error.entryId,
        redactedSeqs,
      };
    }
    return {
      tenantId,
      full,
      toSeq: headSeq,
      signed: false,
      fromSeq: Math.min(fromSeq, headSeq),
      result: 'passed' as const,
      kind: null,
      firstBadSeq: null,
      firstBadEntryId: null,
      redactedSeqs,
      head: { seq: headSeq, hash: headHash },
    };
  }

  /** The result, a checkpoint on success, and the notices of a break. */
  private async record(
    tx: Transaction,
    tenantId: string,
    check: Awaited<ReturnType<AuditChainCheck['check']>>,
    now: Date,
    previous: { result: 'passed' | 'failed'; kind: ChainBreak | null; confirmed: boolean } | null,
  ): Promise<string | null> {
    let checkpointId: string | null = null;
    if (check.result === 'passed' && 'head' in check && check.head.seq > 0) {
      // To the millisecond: what is signed is what is stored.
      const at = new Date(now.getTime());
      const signed = this.keys.sign({ tenantId, seq: check.head.seq, hash: check.head.hash, at });
      const [cp] = await tx
        .insert(auditChainCheckpoints)
        .values({ tenantId, seq: check.head.seq, hash: check.head.hash, at, ...signed })
        .returning({ id: auditChainCheckpoints.id });
      checkpointId = cp.id;
      check.signed = signed.signature !== null;
    }
    // A bad checkpoint (which the application role could have written) is
    // taken as found when the next run finds it again; every other break
    // at once (security review 12, L2).
    const confirmed =
      check.result === 'failed' &&
      (check.kind !== 'bad_checkpoint' || (previous?.result === 'failed' && previous.kind === 'bad_checkpoint'));
    const wasConfirmed = previous?.result === 'failed' && previous.confirmed;
    await tx.insert(auditChainVerifications).values({
      tenantId,
      fromSeq: check.fromSeq,
      toSeq: check.toSeq,
      full: check.full,
      result: check.result,
      kind: check.kind,
      firstBadSeq: check.firstBadSeq,
      firstBadEntryId: check.firstBadEntryId,
      checkpointId,
      confirmed: check.result === 'passed' || confirmed,
      redacted: check.redactedSeqs.length,
    });
    // A redaction the checks read for the first time (security review 39,
    // M1): told to those who may see the trail, once per redaction.
    if (check.redactedSeqs.length > 0) await this.tellRedactions(tx, tenantId, check.redactedSeqs);
    if (check.result === 'passed') {
      // The head, outside the database (security review 12, M2): the
      // client, the number and the hash, nothing of any entry.
      if ('head' in check) {
        this.logger.log(`Audit chain of client ${tenantId} passed: head ${check.head.seq} ${check.head.hash}`);
      }
      return checkpointId;
    }
    // The client and the kind, nothing of any entry.
    this.logger.error(`Audit chain of client ${tenantId} is broken: ${check.kind}${confirmed ? '' : ' (to be confirmed)'}`);
    if (!confirmed) return null;
    await tx.execute(
      sql`select audit_chain_report_break(${tenantId}::uuid, ${check.kind}::audit_chain_break, ${check.firstBadSeq}::bigint, ${check.firstBadEntryId}::uuid)`,
    );
    // Told once, when it is first found, not on every day it stays broken.
    if (wasConfirmed) return null;
    const holders = await this.access.holders(tx, ['audit.view', 'settings.manage'], []);
    const to = new Set([...holders.everywhere('audit.view'), ...holders.everywhere('settings.manage')]);
    if (to.size === 0) return null;
    await tx.insert(notifications).values(
      [...to].map((userId) => ({
        tenantId,
        userId,
        kind: 'audit_chain_broken' as const,
        data: {
          kind: check.kind!,
          ...(check.firstBadSeq !== null && { firstBadSeq: check.firstBadSeq }),
          serious: true,
        },
      })),
    );
    return null;
  }

  /** Tells the holders of `audit.view` and `settings.manage` of each redaction read for the first time. */
  private async tellRedactions(tx: Transaction, tenantId: string, seqs: number[]) {
    const { rows: fresh } = await tx.execute<{ id: string; seq: string; field_path: string[] }>(sql`
      select r.id::text as id, r.seq::text as seq, r.field_path from audit_redactions r
      where r.tenant_id = ${tenantId}::uuid and r.seq = any(${`{${seqs.join(',')}}`}::bigint[]) and r.signature is not null
        and not exists (select from notifications n where n.tenant_id = r.tenant_id and n.kind = 'audit_entry_redacted' and n.data->>'redactionId' = r.id::text)
      order by r.seq, r.id`);
    if (fresh.length === 0) return;
    const holders = await this.access.holders(tx, ['audit.view', 'settings.manage'], []);
    const to = new Set([...holders.everywhere('audit.view'), ...holders.everywhere('settings.manage')]);
    if (to.size === 0) return;
    await tx.insert(notifications).values(
      fresh.flatMap((r) =>
        [...to].map((userId) => ({
          tenantId,
          userId,
          kind: 'audit_entry_redacted' as const,
          data: { redactionId: r.id, seq: Number(r.seq), fieldPath: r.field_path.join('.'), serious: false },
        })),
      ),
    );
  }

}
