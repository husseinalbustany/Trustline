import { Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { and, asc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import type { Database, Transaction } from '../database/client.js';
import { databaseFailure } from '../database/database-error.filter.js';
import { DATABASE } from '../database/database.constants.js';
import { notifications, tenants, trainingWeeklyDigests } from '../database/schema.js';
import { TenantDb } from '../database/tenant-db.service.js';
import { ProvisioningService } from '../identity/provisioning.service.js';
import { dayOf, isoWeekOf, shiftDay } from '../i18n/time-zones.js';
import { EntitlementsService } from '../subscriptions/entitlements.service.js';
import { TrainingAssignmentsService } from './assignments.service.js';
import { holdsCountingRecord } from './records.js';
import { closeSigning, remindSessions } from './session-check.js';
import { trainingSettingsOf } from './catalogue.service.js';
import { randomUUID } from 'node:crypto';
import { inChunks } from '../incidents/notifier.js';

/** Expiry reminders: in each stretch before the expiry day, and once lapsed (days 0). */
const EXPIRY_STEPS = [
  { kind: 'expiring_60', days: 60, after: 30 },
  { kind: 'expiring_30', days: 30, after: 7 },
  { kind: 'expiring_7', days: 7, after: -1 },
  { kind: 'expired', days: 0, after: 0 },
] as const;
import { MailQueue } from '../email/mail-queue.service.js';
import { AccessService } from '../identity/access.service.js';

/** Sessions reminded in one transaction (session-check.ts). */
const SESSION_BATCH = 100;

/** Every fifteen minutes: a day starts at a different moment for each client. */
export const TRAINING_CHECK_EVERY_MS = 15 * 60_000;
export const TRAINING_CHECK_STATEMENT_TIMEOUT_MS = 30_000;
/** Reminders claimed in one transaction. */
const BATCH = 200;

/** The advisory lock key of one client's matrix run: 64 bits, of its own. */
export const trainingCheckLock = (tenantId: string) => sql`hashtextextended(${`trustline.training-check.${tenantId}`}, 0)`;
/** The person is reminded this many days before the due day. */
export const TRAINING_DUE_SOON_DAYS = 7;

const ERROR_CODE = /^(?:[0-9A-Z]{5}|E[A-Z_]{2,30})$/;
/** The kind of a failure, never its message. */
const kindOf = (error: unknown) => {
  if (!(error instanceof Error)) return 'unknown error';
  const name = error.name === 'Error' ? error.constructor.name : error.name;
  const own = (error as { code?: unknown }).code;
  const code = databaseFailure(error)?.code ?? (typeof own === 'string' && ERROR_CODE.test(own) ? own : null);
  return code ? `${name} (${code})` : name;
};

export type TrainingCheckResult = {
  listed: boolean;
  clients: number;
  failed: number;
  assigned: number;
  reasonsAdded: number;
  withdrawn: number;
  notified: number;
};

type Client = { id: string; timeZone: string };

/**
 * Who is wanted on which course, from the matrix as it stands: each active
 * member of staff under an active requirement (in its unit or beneath it,
 * holding its job role) of an active, published course, with the shortest
 * due days of the requirements that ask it and the first of them. A CTE
 * named `wanted`; `tree` holds each requirement's units.
 */
const wantedCte = sql`
  tree (requirement_id, unit_id) as (
    select r.id, r.org_unit_id from training_requirements r where r.active and r.org_unit_id is not null
    union
    select t.requirement_id, u.id from org_units u join tree t on u.parent_id = t.unit_id
  ),
  wanted as (
    select u.id as user_id, r.course_id, min(r.due_days) as due_days,
      (array_agg(r.id order by r.created_at, r.id))[1] as requirement_id
    from training_requirements r
    join training_courses c on c.id = r.course_id and c.active
      and exists (select from training_course_versions v where v.course_id = c.id and v.status = 'published')
    join users u on u.status = 'active' and u.kind = 'staff'
      and (r.org_unit_id is null or exists (select from tree t where t.requirement_id = r.id and t.unit_id = u.org_unit_id))
      and (r.job_role_id is null or exists (
        select from user_job_roles j where j.user_id = u.id and j.job_role_id = r.job_role_id and j.until_at is null))
    where r.active
    group by u.id, r.course_id
  )`;

/**
 * The training check (docs/specs/training.md, "The training check", step
 * 3), every 15 minutes:
 *
 * - **who comes under the matrix:** a course is asked (`requirement`) of
 *   each person a requirement now covers who has it neither open nor done,
 *   due that many days from today on the client's calendar; one who has it
 *   open for another reason gets this reason too, and the earlier due day;
 * - **who no longer does:** an open assignment held by the matrix alone is
 *   withdrawn (`left_requirement`) when no requirement covers the person
 *   any more, and any open assignment of a person no longer active
 *   (`left_organization`). Nothing is deleted;
 * - **reminders:** the person is told 7 days before the due day
 *   (`training_due_soon`) and the day after (`training_overdue`), each
 *   once per due day, claimed in `training_reminders`.
 *
 * What the matrix did in a run is audited once per client
 * (`training_assigned_by_system`), with counts. Once with any number of
 * API processes: the matrix of a client is worked out under a transaction
 * lock of its own (another process passes it over), and each reminder is
 * claimed by a unique row in the transaction that writes its notification.
 * One client at a time, in short transactions, no statement over 30
 * seconds; a client without the module, suspended by Trustline or
 * cancelled is skipped. Started by `main.ts`; tests call `run()`.
 */
@Injectable()
export class TrainingCheck implements OnModuleDestroy {
  private readonly logger = new Logger(TrainingCheck.name);
  private timer?: NodeJS.Timeout;
  private current?: Promise<unknown>;
  private stopped = true;
  statementTimeoutMs = TRAINING_CHECK_STATEMENT_TIMEOUT_MS;

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly tenantDb: TenantDb,
    private readonly entitlements: EntitlementsService,
    private readonly provisioning: ProvisioningService,
    private readonly assignments: TrainingAssignmentsService,
    private readonly mail: MailQueue,
    private readonly access: AccessService,
  ) {}

  start(everyMs = TRAINING_CHECK_EVERY_MS) {
    if (!this.stopped) return;
    this.stopped = false;
    const next = (delay: number) => {
      this.timer = setTimeout(() => {
        this.current = this.run(new Date())
          .catch((error: unknown) => this.logger.error(`Training check failed: ${kindOf(error)}`))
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

  private get stopping() {
    return this.stopped && this.current !== undefined;
  }

  /** One pass over every active client as of `now`; `only` narrows it, for tests. */
  async run(now = new Date(), only?: string[]): Promise<TrainingCheckResult> {
    const result: TrainingCheckResult = { listed: false, clients: 0, failed: 0, assigned: 0, reasonsAdded: 0, withdrawn: 0, notified: 0 };
    let clients: Client[];
    try {
      clients = await this.db.transaction(async (tx) => {
        await this.limitStatements(tx);
        return tx
          .select({ id: tenants.id, timeZone: tenants.timeZone })
          .from(tenants)
          .where(and(eq(tenants.status, 'active'), only ? inArray(tenants.id, only) : undefined))
          .orderBy(asc(tenants.id));
      });
    } catch (error) {
      this.logger.error(`Training check failed before any client was checked: ${kindOf(error)}`);
      return result;
    }
    result.listed = true;
    result.clients = clients.length;
    for (const client of clients) {
      if (this.stopping) break;
      try {
        const done = await this.checkClient(client, now);
        result.assigned += done.assigned;
        result.reasonsAdded += done.reasonsAdded;
        result.withdrawn += done.withdrawn;
        result.notified += done.notified;
      } catch (error) {
        result.failed += 1;
        if (this.stopping) break;
        this.logger.error(`Training check failed for client ${client.id}: ${kindOf(error)}`);
      }
    }
    if (result.assigned + result.withdrawn + result.notified + result.failed > 0) {
      const summary = `Training check: ${result.assigned} assigned, ${result.withdrawn} withdrawn, ${result.notified} notifications written, ${result.failed} of ${result.clients} clients failed`;
      if (result.failed > 0) this.logger.warn(summary);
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
    await tx.execute(sql`select set_config('statement_timeout', ${String(this.statementTimeoutMs)}, true)`);
  }

  async checkClient(client: Client, now: Date) {
    const done = { assigned: 0, reasonsAdded: 0, withdrawn: 0, notified: 0 };
    const inUse = await this.inClient(client.id, (tx) => this.entitlements.mayUse(tx, client.id, 'training'));
    if (!inUse) return done;
    const today = dayOf(now, client.timeZone);
    const matrix = await this.inClient(client.id, (tx) => this.reconcile(tx, client.id, today));
    Object.assign(done, matrix);
    for (const overdue of [false, true]) {
      for (let claimed = BATCH; claimed >= BATCH; ) {
        if (this.stopping) return done;
        const sent = await this.inClient(client.id, (tx) => this.remind(tx, client.id, today, overdue));
        claimed = sent;
        done.notified += sent;
      }
    }
    // Expiry: 60, 30 and 7 days before, and lapsed (T3).
    for (const step of EXPIRY_STEPS) {
      for (let claimed = BATCH; claimed >= BATCH; ) {
        if (this.stopping) return done;
        claimed = await this.inClient(client.id, (tx) => this.remindExpiry(tx, client.id, today, step));
        done.notified += claimed;
      }
    }
    // Signing closed 2 hours after a session's end (T13).
    await this.inClient(client.id, (tx) => closeSigning(tx, now));
    // The weekly escalation to those who manage training (T3).
    done.notified += await this.inClient(client.id, (tx) => this.escalate(tx, client.id, today));
    // Sessions: tomorrow, and not signed off (session-check.ts).
    for (const kind of ['tomorrow', 'not_signed_off'] as const) {
      for (let claimed = SESSION_BATCH; claimed >= SESSION_BATCH; ) {
        if (this.stopping) return done;
        claimed = await this.inClient(client.id, (tx) => remindSessions(tx, this.mail, this.access, client.id, client.timeZone, today, kind));
        done.notified += claimed;
      }
    }
    return done;
  }

  /** The matrix's assignments brought up to date, in one transaction. */
  private async reconcile(tx: Transaction, tenantId: string, today: string) {
    const done = { assigned: 0, reasonsAdded: 0, withdrawn: 0, notified: 0 };
    // One process at a time per client; another passes it over this run.
    // One 64-bit key per client, so that two clients do not share a lock
    // (security review 25, L9).
    const { rows: locked } = await tx.execute<{ ok: boolean }>(
      sql`select pg_try_advisory_xact_lock(${trainingCheckLock(tenantId)}) as ok`,
    );
    if (!locked[0]?.ok) return done;

    // Renewal (quality review 5, T3): a person still required to hold a
    // course whose latest record expires within the course's
    // `renew_before_days`, or has expired, is asked again, due on the
    // expiry day: lapsed is overdue at once, never "due" again.
    const { rows: renewed } = await tx.execute<{ id: string; user_id: string; due_on: string; code: string }>(sql`
      with recursive ${wantedCte},
      latest as (
        select distinct on (r.user_id, r.course_id) r.user_id, r.course_id, r.expires_on
        from training_records r
        where not exists (select from training_record_voids x where x.record_id = r.id)
        order by r.user_id, r.course_id, r.completed_on desc, r.created_at desc
      ),
      renewed as (
        insert into training_assignments (tenant_id, user_id, course_id, reasons, requirement_id, due_on, original_due_on)
        select ${tenantId}::uuid, w.user_id, w.course_id, array['renewal'], w.requirement_id, l.expires_on, l.expires_on
        from wanted w
        join latest l on l.user_id = w.user_id and l.course_id = w.course_id
        join training_courses c on c.id = w.course_id
        where l.expires_on is not null and l.expires_on <= ${today}::date + c.renew_before_days
          and not exists (
            select from training_assignments a
            where a.user_id = w.user_id and a.course_id = w.course_id and a.status = 'open')
        on conflict do nothing
        returning id, user_id, course_id, due_on
      ),
      events as (
        insert into training_assignment_events (tenant_id, assignment_id, kind, to_value)
        select ${tenantId}::uuid, m.id, 'assigned', m.due_on::text from renewed m
      )
      select m.id, m.user_id, m.due_on::text as due_on, c.code from renewed m join training_courses c on c.id = m.course_id`);

    const { rows: made } = await tx.execute<{ id: string; user_id: string; due_on: string; code: string }>(sql`
      with recursive ${wantedCte},
      made as (
        insert into training_assignments (tenant_id, user_id, course_id, reasons, requirement_id, due_on, original_due_on)
        select ${tenantId}::uuid, w.user_id, w.course_id, array['requirement'], w.requirement_id,
          ${today}::date + w.due_days, ${today}::date + w.due_days
        from wanted w
        where not exists (
          select from training_assignments a
          where a.user_id = w.user_id and a.course_id = w.course_id and a.status = 'open')
          and not ${holdsCountingRecord(sql`w.user_id`, sql`w.course_id`, today)}
        on conflict do nothing
        returning id, user_id, course_id, due_on
      ),
      events as (
        insert into training_assignment_events (tenant_id, assignment_id, kind, to_value)
        select ${tenantId}::uuid, m.id, 'assigned', m.due_on::text from made m
      )
      select m.id, m.user_id, m.due_on::text as due_on, c.code from made m join training_courses c on c.id = m.course_id`);
    done.assigned = made.length + renewed.length;

    const { rows: added } = await tx.execute<{ id: string }>(sql`
      with recursive ${wantedCte},
      added as (
        update training_assignments a
        set reasons = a.reasons || array['requirement'],
          due_on = least(a.due_on, ${today}::date + w.due_days),
          requirement_id = coalesce(a.requirement_id, w.requirement_id),
          revision = a.revision + 1
        from wanted w
        where a.user_id = w.user_id and a.course_id = w.course_id and a.status = 'open'
          and not ('requirement' = any (a.reasons))
          -- A renewal is the matrix's own already.
          and not ('renewal' = any (a.reasons))
        returning a.id, a.due_on
      ),
      events as (
        insert into training_assignment_events (tenant_id, assignment_id, kind, to_value)
        select ${tenantId}::uuid, d.id, 'reason_added', d.due_on::text from added d
      )
      select id from added`);
    done.reasonsAdded = added.length;

    const withdraw = async (why: 'left_organization' | 'left_requirement', where: SQL) => {
      const { rows } = await tx.execute<{ id: string }>(sql`
        with recursive ${wantedCte},
        gone as (
          update training_assignments a
          set status = 'withdrawn', withdrawn_at = now(), withdrawn_why = ${why}, revision = a.revision + 1
          where a.status = 'open' and ${where}
          returning a.id
        ),
        events as (
          insert into training_assignment_events (tenant_id, assignment_id, kind, to_value)
          select ${tenantId}::uuid, g.id, 'withdrawn', ${why} from gone g
        )
        select id from gone`);
      return rows.length;
    };
    done.withdrawn += await withdraw(
      'left_organization',
      sql`not exists (select from users u where u.id = a.user_id and u.status = 'active' and u.kind = 'staff')`,
    );
    done.withdrawn += await withdraw(
      'left_requirement',
      sql`a.reasons <@ array['requirement', 'renewal'] and not exists (select from wanted w where w.user_id = a.user_id and w.course_id = a.course_id)`,
    );
    // Held for another reason too: the matrix's reason alone is dropped,
    // and counted in the run's audit entry (security review 25, L6).
    const { rows: dropped } = await tx.execute<{ id: string }>(sql`
      with recursive ${wantedCte}
      update training_assignments a
      set reasons = array_remove(a.reasons, 'requirement'), requirement_id = null, revision = a.revision + 1
      where a.status = 'open' and 'requirement' = any (a.reasons) and cardinality(a.reasons) > 1
        and not exists (select from wanted w where w.user_id = a.user_id and w.course_id = a.course_id)
      returning a.id`);
    const reasonsDropped = dropped.length;

    if (done.assigned + done.reasonsAdded + done.withdrawn + reasonsDropped > 0) {
      await this.provisioning.audit(tx, tenantId, null, 'training_assigned_by_system', 'tenant', tenantId, {
        assigned: done.assigned,
        reasonsAdded: done.reasonsAdded,
        withdrawn: done.withdrawn,
        reasonsDropped,
      });
    }
    done.notified = await this.assignments.tell(
      tx,
      tenantId,
      null,
      [...made, ...renewed].map((m) => ({ kind: 'training_assigned', userId: m.user_id, assignmentId: m.id, code: m.code, dueOn: m.due_on })),
    );
    return done;
  }

  /**
   * One batch of expiry reminders, about renewal assignments, each claimed
   * once per due day (the expiry day): 60, 30 and 7 days before
   * (`training_expiring`, `data.days`), each only in its own stretch so a
   * renewal asked late is not told three times at once; and once lapsed
   * (`training_expired`).
   */
  private async remindExpiry(tx: Transaction, tenantId: string, today: string, step: (typeof EXPIRY_STEPS)[number]) {
    const when =
      step.days === 0
        ? sql`a.due_on < ${today}::date`
        : sql`a.due_on > ${shiftDay(today, step.after)}::date and a.due_on <= ${shiftDay(today, step.days)}::date`;
    const { rows } = await tx.execute<{ id: string; user_id: string; due_on: string; code: string }>(sql`
      with due as (
        select a.id from training_assignments a
        where a.status = 'open' and 'renewal' = any (a.reasons) and ${when}
          and not exists (select from training_reminders r where r.assignment_id = a.id and r.kind = ${step.kind} and r.due_on = a.due_on)
        order by a.due_on, a.id
        limit ${BATCH}
        for update of a skip locked
      ),
      claimed as (
        insert into training_reminders (tenant_id, kind, assignment_id, due_on)
        select ${tenantId}::uuid, ${step.kind}, a.id, a.due_on from training_assignments a join due on due.id = a.id
        on conflict do nothing
        returning assignment_id
      )
      select a.id, a.user_id, a.due_on::text as due_on, c.code
      from claimed k join training_assignments a on a.id = k.assignment_id join training_courses c on c.id = a.course_id`);
    const notices = rows.map((r) => ({
      id: randomUUID(),
      tenantId,
      userId: r.user_id,
      kind: step.days === 0 ? ('training_expired' as const) : ('training_expiring' as const),
      trainingAssignmentId: r.id,
      data: { code: r.code, dueOn: r.due_on, ...(step.days > 0 && { days: step.days }), serious: false },
    }));
    for (const chunk of inChunks(notices)) await tx.insert(notifications).values(chunk);
    await this.mail.enqueue(tx, tenantId, notices);
    return rows.length;
  }

  /**
   * From the first run of each ISO week on the client's calendar: each
   * holder of `training.manage` is told how many people in their reach
   * have training overdue or expired for `escalateAfterDays` or more
   * (`training_overdue_digest`), once a week, only when there are some.
   */
  private async escalate(tx: Transaction, tenantId: string, today: string) {
    const week = isoWeekOf(today);
    const [sent] = await tx.select({ id: trainingWeeklyDigests.id }).from(trainingWeeklyDigests).where(eq(trainingWeeklyDigests.week, week));
    if (sent) return 0;
    const settings = await trainingSettingsOf(tx);
    const { rows } = await tx.execute<{ org_unit_id: string | null; n: number }>(sql`
      select u.org_unit_id, count(*)::int as n
      from training_assignments a join users u on u.id = a.user_id
      where a.status = 'open' and u.status = 'active' and a.due_on <= ${shiftDay(today, -settings.escalateAfterDays)}::date
      group by u.org_unit_id`);
    // Claimed only when there is something to say: a week with none yet
    // is looked at again at the next run.
    if (rows.length === 0) return 0;
    const [claimed] = await tx
      .insert(trainingWeeklyDigests)
      .values({ tenantId, week })
      .onConflictDoNothing()
      .returning({ id: trainingWeeklyDigests.id });
    if (!claimed) return 0;
    const holders = await this.access.holders(tx, ['training.manage'], rows.map((r) => r.org_unit_id));
    const counts = new Map<string, number>();
    for (const r of rows) {
      for (const userId of holders.of('training.manage', [r.org_unit_id])) counts.set(userId, (counts.get(userId) ?? 0) + r.n);
    }
    const notices = [...counts].map(([userId, overdue]) => ({
      id: randomUUID(),
      tenantId,
      userId,
      kind: 'training_overdue_digest' as const,
      data: { overdue, days: settings.escalateAfterDays, week, serious: false },
    }));
    for (const chunk of inChunks(notices)) await tx.insert(notifications).values(chunk);
    await this.mail.enqueue(tx, tenantId, notices);
    return notices.length;
  }

  /** One batch of due-soon or overdue reminders, each claimed once per due day. */
  private async remind(tx: Transaction, tenantId: string, today: string, overdue: boolean) {
    const when = overdue
      ? sql`a.due_on < ${today}::date`
      : sql`a.due_on between ${today}::date and ${shiftDay(today, TRAINING_DUE_SOON_DAYS)}::date`;
    const kind = overdue ? 'overdue' : 'due_soon';
    const { rows } = await tx.execute<{ id: string; user_id: string; due_on: string; code: string }>(sql`
      with due as (
        select a.id from training_assignments a
        where a.status = 'open' and ${when} and not ('renewal' = any (a.reasons))
          and not exists (select from training_reminders r where r.assignment_id = a.id and r.kind = ${kind} and r.due_on = a.due_on)
        order by a.due_on, a.id
        limit ${BATCH}
        for update of a skip locked
      ),
      claimed as (
        insert into training_reminders (tenant_id, kind, assignment_id, due_on)
        select ${tenantId}::uuid, ${kind}, a.id, a.due_on from training_assignments a join due on due.id = a.id
        on conflict do nothing
        returning assignment_id
      )
      select a.id, a.user_id, a.due_on::text as due_on, c.code
      from claimed k join training_assignments a on a.id = k.assignment_id join training_courses c on c.id = a.course_id`);
    await this.assignments.tell(
      tx,
      tenantId,
      null,
      rows.map((r) => ({ kind: overdue ? 'training_overdue' : 'training_due_soon', userId: r.user_id, assignmentId: r.id, code: r.code, dueOn: r.due_on })),
    );
    return rows.length;
  }
}
