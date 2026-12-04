import type { ActionSourceType } from './sources.js';
import { Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { Database, Transaction } from '../database/client.js';
import { databaseFailure } from '../database/database-error.filter.js';
import { DATABASE } from '../database/database.constants.js';
import { randomUUID } from 'node:crypto';
import { actionDigests, actionReminders, actions, notifications, tenants } from '../database/schema.js';
import { MailQueue } from '../email/mail-queue.service.js';
import { AccessService } from '../identity/access.service.js';
import { actionSettingsOf } from './settings.service.js';
import { TenantDb } from '../database/tenant-db.service.js';
import { dayOf, isoWeekOf, shiftDay } from '../i18n/time-zones.js';
import { EntitlementsService } from '../subscriptions/entitlements.service.js';
import { ActionNotifier, type ActionNotice } from './action-notifier.js';
import { ActionsService, sourceIdOf } from './actions.service.js';

/** Every fifteen minutes, as the other checks: a day starts at a different moment for each client. */
export const ACTION_CHECK_EVERY_MS = 15 * 60_000;
/** Actions handled in one transaction. */
const BATCH = 100;
export const ACTION_CHECK_STATEMENT_TIMEOUT_MS = 30_000;
/** The defaults of the days before the due day for "due soon", and overdue to escalate: the client's settings decide. */
export const DUE_SOON_DAYS = 7;
export const ESCALATE_AFTER_DAYS = 14;

const ERROR_CODE = /^(?:[0-9A-Z]{5}|E[A-Z_]{2,30})$/;
/** The kind of a failure, never its message. */
const kindOf = (error: unknown) => {
  if (!(error instanceof Error)) return 'unknown error';
  const name = error.name === 'Error' ? error.constructor.name : error.name;
  const own = (error as { code?: unknown }).code;
  const code = databaseFailure(error)?.code ?? (typeof own === 'string' && ERROR_CODE.test(own) ? own : null);
  return code ? `${name} (${code})` : name;
};

export type ActionCheckResult = { listed: boolean; clients: number; failed: number; notified: number };

type Reminder = 'due_soon' | 'overdue' | 'escalated' | 'check_due_soon' | 'check_overdue' | 'check_escalated';

/** The reminders of an open action, then of a completed one's effectiveness check. */
const REMINDERS: Reminder[] = ['overdue', 'escalated', 'due_soon', 'check_overdue', 'check_escalated', 'check_due_soon'];

/**
 * The reminders of the shared actions engine (docs/specs/actions.md), so
 * that every source's actions get them with no check of its own:
 *
 * - `action_due_soon`: 7 days before the due day, to the action's owner;
 * - `action_overdue`: the day after it, to the action's owner and the
 *   source's owner;
 * - `action_escalated`: 14 days overdue, to the managers of the source;
 * - for a completed action's effectiveness check, by its check day
 *   (quality review 6, A1): `action_check_due_soon` and
 *   `action_check_overdue` to whoever checks it (the source's owner, else
 *   its managers), `action_check_escalated` to the source's managers.
 *
 * The days are the client's settings (actions.md, "Settings").
 *
 * Each is claimed once per action and due day in `action_reminders`, in the
 * transaction that writes its notifications, with the action's row locked
 * (rows another process holds are passed over and found claimed later):
 * once with any number of API processes, and again for a new due day.
 * Every client one at a time, in short transactions under
 * `TenantDb.withTenant`, no statement over 30 seconds; a source whose
 * module the client does not have is left alone, and so is a client
 * suspended by Trustline or cancelled. A subscription suspended by the
 * client's billing goes on being reminded. Started by `main.ts`; tests call
 * `run()`.
 */
@Injectable()
export class ActionCheck implements OnModuleDestroy {
  private readonly logger = new Logger(ActionCheck.name);
  private timer?: NodeJS.Timeout;
  private current?: Promise<unknown>;
  private stopped = true;
  statementTimeoutMs = ACTION_CHECK_STATEMENT_TIMEOUT_MS;

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly tenantDb: TenantDb,
    private readonly entitlements: EntitlementsService,
    private readonly engine: ActionsService,
    private readonly notifier: ActionNotifier,
    private readonly access: AccessService,
    private readonly mail: MailQueue,
  ) {}

  start(everyMs = ACTION_CHECK_EVERY_MS) {
    if (!this.stopped) return;
    this.stopped = false;
    const next = (delay: number) => {
      this.timer = setTimeout(() => {
        this.current = this.run(new Date())
          .catch((error: unknown) => this.logger.error(`Action check failed: ${kindOf(error)}`))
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
  async run(now = new Date(), only?: string[]): Promise<ActionCheckResult> {
    const result: ActionCheckResult = { listed: false, clients: 0, failed: 0, notified: 0 };
    let clients: { id: string; timeZone: string }[];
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
      this.logger.error(`Action check failed before any client was checked: ${kindOf(error)}`);
      return result;
    }
    result.listed = true;
    result.clients = clients.length;
    for (const client of clients) {
      if (this.stopping) break;
      try {
        result.notified += await this.checkClient(client, now);
      } catch (error) {
        result.failed += 1;
        if (this.stopping) break;
        this.logger.error(`Action check failed for client ${client.id}: ${kindOf(error)}`);
      }
    }
    if (result.notified + result.failed > 0) {
      const summary = `Action check: ${result.notified} notifications written, ${result.failed} of ${result.clients} clients failed`;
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

  async checkClient(client: { id: string; timeZone: string }, now: Date) {
    const today = dayOf(now, client.timeZone);
    // The client's days (actions.md, "Settings").
    const settings = await this.inClient(client.id, (tx) => actionSettingsOf(tx));
    let notified = 0;
    for (const [type, rules] of this.engine.registered()) {
      const inUse = await this.inClient(client.id, (tx) => this.entitlements.mayUse(tx, client.id, rules.module));
      if (!inUse) continue;
      for (const reminder of REMINDERS) {
        for (let claimed = BATCH; claimed >= BATCH; ) {
          if (this.stopping) return notified;
          const done = await this.remind(client.id, type, reminder, today, settings);
          claimed = done.claimed;
          notified += done.notified;
        }
      }
    }
    if (this.stopping) return notified;
    notified += await this.digest(client.id, today, settings.escalateAfterDays);
    return notified;
  }

  /**
   * Once a week (ISO week, from its first run), to each active person who
   * holds `actions.manage` over a unit: how many actions of their units, of
   * any source, are overdue past the escalation days. Claimed once per
   * person and week in `action_digests`. About no one action: never a
   * title or a name.
   */
  private digest(tenantId: string, today: string, days: number) {
    const week = isoWeekOf(today);
    return this.inClient(tenantId, async (tx) => {
      const { rows } = await tx.execute<{ unit: string | null; n: number }>(sql`
        select ${actions.orgUnitId} as unit, count(*)::int as n from ${actions}
        where ${actions.status} in ('open', 'in_progress') and ${actions.dueOn} < ${shiftDay(today, -days)}::date
        group by 1`);
      if (rows.length === 0) return 0;
      const holders = await this.access.holders(tx, ['actions.manage'], rows.map((r) => r.unit));
      const counts = new Map<string, number>();
      for (const r of rows) for (const userId of holders.of('actions.manage', [r.unit])) counts.set(userId, (counts.get(userId) ?? 0) + r.n);
      const told: (typeof notifications.$inferInsert & { id: string })[] = [];
      for (const [userId, count] of counts) {
        const [claimed] = await tx.insert(actionDigests).values({ tenantId, userId, week }).onConflictDoNothing().returning({ id: actionDigests.id });
        if (!claimed) continue;
        told.push({ id: randomUUID(), tenantId, userId, kind: 'actions_overdue_digest', data: { count, days, serious: false } });
      }
      if (told.length > 0) {
        await tx.insert(notifications).values(told);
        // Emailed as the weekly digest, as the risks' and training's
        // counts, unless the person switched digests off (email-worker).
        await this.mail.enqueue(
          tx,
          tenantId,
          told.map((n) => ({ id: n.id, userId: n.userId, kind: n.kind, data: n.data })),
        );
      }
      return told.length;
    });
  }

  /**
   * Claims up to BATCH actions of a source for one reminder, and tells their
   * people. An open action's by its due day; a completed one's
   * effectiveness check by its check day (quality review 6, A1): due soon
   * and overdue to whoever checks it (the source's owner, else its
   * managers), escalated to the source's managers.
   */
  private remind(tenantId: string, type: ActionSourceType, reminder: Reminder, today: string, days: { reminderDays: number; escalateAfterDays: number }) {
    const isCheck = reminder.startsWith('check_');
    const day = isCheck ? actions.checkDueOn : actions.dueOn;
    const when = reminder.replace('check_', '') as 'due_soon' | 'overdue' | 'escalated';
    const due =
      when === 'due_soon'
        ? sql`${day} between ${today}::date and ${shiftDay(today, days.reminderDays)}::date`
        : when === 'overdue'
          ? sql`${day} < ${today}::date`
          : sql`${day} < ${shiftDay(today, -days.escalateAfterDays)}::date`;
    const rules = this.engine.rulesOf(type);
    return this.inClient(tenantId, async (tx) => {
      const claimed = await tx
        .select({
          id: actions.id,
          reference: actions.reference,
          ownerId: actions.ownerId,
          completedBy: actions.completedBy,
          dueOn: actions.dueOn,
          checkDueOn: actions.checkDueOn,
          sourceType: actions.sourceType,
          riskId: actions.riskId,
          assessmentId: actions.assessmentId,
          incidentId: actions.incidentId,
          investigationId: actions.investigationId,
          committeeMeetingId: actions.committeeMeetingId,
          controlCheckOccurrenceId: actions.controlCheckOccurrenceId,
        })
        .from(actions)
        .where(
          and(
            eq(actions.sourceType, type),
            isCheck ? eq(actions.status, 'completed') : inArray(actions.status, ['open', 'in_progress']),
            due,
            sql`not exists (select from ${actionReminders} r
              where r.action_id = ${actions.id} and r.kind = ${reminder} and r.period = ${day}::text)`,
          ),
        )
        .orderBy(asc(day), asc(actions.id))
        .limit(BATCH)
        .for('update', { skipLocked: true });
      let notified = 0;
      for (const action of claimed) {
        const period = isCheck ? action.checkDueOn! : action.dueOn;
        const [added] = await tx
          .insert(actionReminders)
          .values({ tenantId, kind: reminder, actionId: action.id, period })
          .onConflictDoNothing()
          .returning({ actionId: actionReminders.actionId });
        if (!added) continue;
        const record = await rules.record(tx, sourceIdOf(action));
        if (!record) continue;
        let notice: ActionNotice;
        if (isCheck) {
          const managers = (await rules.managersOf(tx, record)).filter((id) => id !== action.ownerId && id !== action.completedBy);
          const to = when === 'escalated' ? managers : await this.engine.checkersOf(tx, type, record, action);
          const kind = when === 'due_soon' ? 'action_check_due_soon' : when === 'overdue' ? 'action_check_overdue' : 'action_check_escalated';
          notice = { kind, to, data: { checkDueOn: period } };
        } else {
          notice =
            when === 'due_soon'
              ? { kind: 'action_due_soon', to: [action.ownerId], data: { dueOn: action.dueOn } }
              : when === 'overdue'
                ? { kind: 'action_overdue', to: [action.ownerId, record.ownerId], data: { dueOn: action.dueOn } }
                : { kind: 'action_escalated', to: await rules.managersOf(tx, record), data: { dueOn: action.dueOn } };
        }
        notified += await this.notifier.send(tx, tenantId, action, record, null, [notice]);
      }
      return { claimed: claimed.length, notified };
    });
  }
}
