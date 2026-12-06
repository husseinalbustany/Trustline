import { Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { Database, Transaction } from '../database/client.js';
import { databaseFailure } from '../database/database-error.filter.js';
import { DATABASE } from '../database/database.constants.js';
import { controlCheckOccurrences, controlCheckReminders, controlChecks, notifications, tenants, users } from '../database/schema.js';
import { TenantDb } from '../database/tenant-db.service.js';
import { MailQueue } from '../email/mail-queue.service.js';
import { AccessService } from '../identity/access.service.js';
import { dayOf, shiftDay } from '../i18n/time-zones.js';
import { EntitlementsService } from '../subscriptions/entitlements.service.js';
import { DUE_WITHIN_DAYS } from './compliance.service.js';
import { performedDayOf } from './recorded-later.js';

export const COMPLIANCE_CHECK_EVERY_MS = 60 * 60 * 1000;
const BATCH = 200;

/**
 * How long a performed check may wait for its reviewer's signature before
 * it is escalated (quality review 10, item 7): a week. A quarter of 12.4.2
 * left unsigned is a finding, and a week leaves time to sign well inside
 * the quarter.
 */
export const REVIEW_OVERDUE_DAYS = 7;

type Kind = 'due' | 'overdue' | 'review_due' | 'review_overdue';
const NOTIFICATION: Record<Kind, 'control_check_due' | 'control_check_overdue' | 'control_check_review_due' | 'control_check_review_overdue'> = {
  due: 'control_check_due',
  overdue: 'control_check_overdue',
  review_due: 'control_check_review_due',
  review_overdue: 'control_check_review_overdue',
};

const kindOf = (error: unknown) => {
  if (!(error instanceof Error)) return 'unknown error';
  const code = databaseFailure(error)?.code;
  return code ? `${error.name} (${code})` : error.name;
};

/**
 * The compliance calendar's reminders (docs/specs/compliance-calendar.md,
 * decision 6), each once per occurrence (`control_check_reminders`):
 *
 * - `due`: an occurrence not yet performed, due within 14 days, to the
 *   performer;
 * - `overdue`: not yet performed the day after its due day, to the
 *   performer and those who manage compliance;
 * - `review_due`: performed and waiting for the signature, to the reviewer;
 * - `review_overdue`: performed and still unsigned `REVIEW_OVERDUE_DAYS`
 *   days later, to the reviewer and those who manage compliance.
 *
 * In Trustline and by email (quality review 10, item 7; channels.ts).
 * Only for clients with the module. Started by
 * `main.ts`; tests call `run()` with a moment and their own clients.
 */
@Injectable()
export class ComplianceCheck implements OnModuleDestroy {
  private readonly logger = new Logger(ComplianceCheck.name);
  private timer?: NodeJS.Timeout;
  private current?: Promise<unknown>;
  private stopped = true;

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly tenantDb: TenantDb,
    private readonly entitlements: EntitlementsService,
    private readonly access: AccessService,
    private readonly mail: MailQueue,
  ) {}

  start(everyMs = COMPLIANCE_CHECK_EVERY_MS) {
    if (!this.stopped) return;
    this.stopped = false;
    const next = (delay: number) => {
      this.timer = setTimeout(() => {
        this.current = this.run(new Date())
          .catch((error: unknown) => this.logger.error(`Compliance check failed: ${kindOf(error)}`))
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

  /** One pass over every active client as of `now`; `only` narrows it, for tests. */
  async run(now = new Date(), only?: string[]) {
    const clients = await this.db.transaction((tx) =>
      tx
        .select({ id: tenants.id, timeZone: tenants.timeZone })
        .from(tenants)
        .where(and(eq(tenants.status, 'active'), only ? inArray(tenants.id, only) : undefined))
        .orderBy(asc(tenants.id)),
    );
    let notified = 0;
    let failed = 0;
    for (const client of clients) {
      if (this.stopped && this.current !== undefined) break;
      try {
        notified += await this.checkClient(client, now);
      } catch (error) {
        failed += 1;
        this.logger.error(`Compliance check failed for client ${client.id}: ${kindOf(error)}`);
      }
    }
    if (notified + failed > 0) this.logger.log(`Compliance check: ${notified} notifications written, ${failed} of ${clients.length} clients failed`);
    return { clients: clients.length, notified, failed };
  }

  private checkClient(client: { id: string; timeZone: string }, now: Date) {
    return this.tenantDb.withTenant(client.id, async (tx) => {
      if (!(await this.entitlements.mayUse(tx, client.id, 'compliance'))) return 0;
      const today = dayOf(now, client.timeZone);
      const soon = shiftDay(today, DUE_WITHIN_DAYS);
      const due: Record<Kind, ReturnType<typeof sql>> = {
        overdue: sql`${controlCheckOccurrences.status} = 'open' and ${controlCheckOccurrences.dueOn} < ${today}::date`,
        due: sql`${controlCheckOccurrences.status} = 'open' and ${controlCheckOccurrences.dueOn} between ${today}::date and ${soon}::date`,
        review_due: sql`${controlCheckOccurrences.status} = 'performed'`,
        review_overdue: sql`${controlCheckOccurrences.status} = 'performed' and ${controlCheckOccurrences.performedAt} <= ${new Date(now.getTime() - REVIEW_OVERDUE_DAYS * 86_400_000).toISOString()}::timestamptz`,
      };
      let keepers: string[] | null = null;
      let notified = 0;
      for (const kind of Object.keys(due) as Kind[]) {
        const rows = await tx
          .select({
            id: controlCheckOccurrences.id,
            dueOn: controlCheckOccurrences.dueOn,
            checkId: controlChecks.id,
            reference: controlChecks.reference,
            performerId: controlChecks.performerId,
            reviewerId: controlChecks.reviewerId,
            performedAt: controlCheckOccurrences.performedAt,
            performedOn: controlCheckOccurrences.performedOn,
          })
          .from(controlCheckOccurrences)
          .innerJoin(controlChecks, eq(controlChecks.id, controlCheckOccurrences.checkId))
          .where(
            and(
              due[kind],
              sql`not exists (select from ${controlCheckReminders} r where r.occurrence_id = ${controlCheckOccurrences.id} and r.kind = ${kind})`,
            ),
          )
          .orderBy(asc(controlCheckOccurrences.dueOn), asc(controlChecks.reference))
          .limit(BATCH);
        for (const o of rows) {
          const [claimed] = await tx
            .insert(controlCheckReminders)
            .values({ tenantId: client.id, kind, occurrenceId: o.id })
            .onConflictDoNothing()
            .returning({ occurrenceId: controlCheckReminders.occurrenceId });
          if (!claimed) continue;
          let to: string[];
          if (kind === 'due') to = [o.performerId];
          else {
            keepers ??= [...(await this.access.holders(tx, ['compliance.manage'], [null])).of('compliance.manage', [null])];
            // The reviewer only while they may sign: compliance.manage for
            // the whole organization (security review 38, item 5). A review
            // nobody named may sign goes to those who may name another.
            const reviewer = keepers.includes(o.reviewerId) ? [o.reviewerId] : [];
            if (kind === 'review_due') to = reviewer.length > 0 ? reviewer : keepers;
            else if (kind === 'review_overdue') to = [...reviewer, ...keepers];
            else to = [o.performerId, ...keepers];
          }
          // The day it was performed, as the email says it: for a check
          // recorded later (decision 12), the day given, though its wait for
          // the signature counts from when it was recorded.
          const late = kind === 'review_overdue' && o.performedAt ? { performedOn: performedDayOf(o, client.timeZone)!, days: REVIEW_OVERDUE_DAYS } : {};
          notified += await this.tell(tx, client.id, to, NOTIFICATION[kind], { checkId: o.checkId, occurrenceId: o.id, reference: o.reference, dueOn: o.dueOn, ...late });
        }
      }
      return notified;
    });
  }

  /** In Trustline, and by email as its kind says (channels.ts); to the active staff among these. */
  private async tell(
    tx: Transaction,
    tenantId: string,
    to: string[],
    kind: (typeof NOTIFICATION)[Kind],
    data: { checkId: string; occurrenceId: string; reference: string; dueOn: string; performedOn?: string; days?: number },
  ) {
    const wanted = [...new Set(to)];
    if (wanted.length === 0) return 0;
    const active = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(inArray(users.id, wanted), eq(users.status, 'active'), eq(users.kind, 'staff')));
    const rows = active.map((u) => ({ id: randomUUID(), tenantId, userId: u.id, kind, data: { ...data, serious: false } }));
    if (rows.length === 0) return 0;
    await tx.insert(notifications).values(rows);
    await this.mail.enqueue(tx, tenantId, rows);
    return rows.length;
  }
}
