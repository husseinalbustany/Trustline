import { Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { and, asc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import type { Database, Transaction } from '../database/client.js';
import { MailQueue } from '../email/mail-queue.service.js';
import { AccessService } from '../identity/access.service.js';
import { databaseFailure } from '../database/database-error.filter.js';
import { DATABASE } from '../database/database.constants.js';
import { committeeReminders, committees, notifications, tenants, users } from '../database/schema.js';
import { TenantDb } from '../database/tenant-db.service.js';
import { dayOf, shiftDay } from '../i18n/time-zones.js';
import { cadenceOf, committeeById, committeeFields, membersOf, rolesHeld, type Committee } from './access.js';
import { CommitteeMeetings } from './meetings.service.js';

/** Every fifteen minutes, as the other checks: a day starts at a different moment for each client. */
export const COMMITTEE_CHECK_EVERY_MS = 15 * 60_000;
/** Meetings claimed in one transaction. */
const BATCH = 100;

const kindOf = (error: unknown) => {
  if (!(error instanceof Error)) return 'unknown error';
  const code = databaseFailure(error)?.code;
  return code ? `${error.name} (${code})` : error.name;
};

export type CommitteeCheckResult = { clients: number; failed: number; reminded: number };

/**
 * The day before a committee meeting (docs/specs/committees.md, decision
 * 9), its members are told (`committee_meeting_tomorrow`), with how many
 * matters arising it has; minutes not sent, or not signed, in time are
 * reminded, and a committee that has not met in its frequency is said
 * (quality review 6, C1 and C5). Claimed once per meeting and day in
 * `committee_meeting_reminders`, in the transaction that writes the
 * notifications, rows another process holds passed over: a meeting moved
 * to another day is reminded again. Every active client, one at a time,
 * under `TenantDb.withTenant`. Started by `main.ts`; tests call `run()`.
 */
@Injectable()
export class CommitteeCheck implements OnModuleDestroy {
  private readonly logger = new Logger(CommitteeCheck.name);
  private timer?: NodeJS.Timeout;
  private current?: Promise<unknown>;
  private stopped = true;

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly tenantDb: TenantDb,
    private readonly meetings: CommitteeMeetings,
    private readonly access: AccessService,
    private readonly mail: MailQueue,
  ) {}

  start(everyMs = COMMITTEE_CHECK_EVERY_MS) {
    if (!this.stopped) return;
    this.stopped = false;
    const next = (delay: number) => {
      this.timer = setTimeout(() => {
        this.current = this.run(new Date())
          .catch((error: unknown) => this.logger.error(`Committee check failed: ${kindOf(error)}`))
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
  async run(now = new Date(), only?: string[]): Promise<CommitteeCheckResult> {
    const result: CommitteeCheckResult = { clients: 0, failed: 0, reminded: 0 };
    const clients = await this.db
      .select({ id: tenants.id, timeZone: tenants.timeZone })
      .from(tenants)
      .where(and(eq(tenants.status, 'active'), only ? inArray(tenants.id, only) : undefined))
      .orderBy(asc(tenants.id));
    result.clients = clients.length;
    for (const client of clients) {
      if (this.stopped && this.current) break;
      try {
        const today = dayOf(now, client.timeZone);
        for (const kind of ['tomorrow', 'minutes_not_sent', 'signature_due'] as const) {
          for (let claimed = BATCH; claimed >= BATCH; ) {
            claimed = await this.remind(client.id, client.timeZone, today, kind);
            result.reminded += claimed;
          }
        }
        result.reminded += await this.notMet(client.id, client.timeZone, today);
      } catch (error) {
        result.failed += 1;
        this.logger.error(`Committee check failed for client ${client.id}: ${kindOf(error)}`);
      }
    }
    return result;
  }

  /**
   * Claims up to BATCH meetings for one reminder, and tells whom it concerns:
   *
   * - `tomorrow`: a meeting tomorrow, to its committee's members;
   * - `minutes_not_sent` (quality review 6, C1): minutes not sent the
   *   committee's `minutes_due_days` after the meeting, to who planned the
   *   meeting, or those who keep committees if they have left;
   * - `signature_due`: minutes not signed `signature_due_days` after they
   *   were sent, to the chair they were sent to.
   *
   * Each once per meeting and day (the meeting's, or the day it was sent: a
   * meeting moved, or sent again, is reminded again).
   */
  private remind(tenantId: string, zone: string, today: string, kind: 'tomorrow' | 'minutes_not_sent' | 'signature_due') {
    const sentDay = sql`(m.sent_at at time zone ${zone})::date`;
    const when =
      kind === 'tomorrow'
        ? sql`m.status in ('planned', 'draft') and m.meeting_on = ${shiftDay(today, 1)}::date`
        : kind === 'minutes_not_sent'
          ? sql`m.status in ('planned', 'draft') and m.meeting_on + c.minutes_due_days <= ${today}::date`
          : sql`m.status = 'awaiting_signature' and ${sentDay} + c.signature_due_days <= ${today}::date`;
    const day = kind === 'signature_due' ? sentDay : sql`m.meeting_on`;
    return this.tenantDb.withTenant(tenantId, async (tx) => {
      const { rows } = await tx.execute<{ id: string; committee_id: string; reference: string; meeting_on: string; created_by: string; chair_id: string | null }>(sql`
        with due as (
          select m.id, ${day} as day from committee_meetings m join committees c on c.id = m.committee_id
          where c.active and ${when}
            and not exists (select from committee_meeting_reminders r where r.meeting_id = m.id and r.kind = ${kind} and r.day = ${day})
          order by m.id
          limit ${BATCH}
          for update of m skip locked
        ),
        claimed as (
          insert into committee_meeting_reminders (tenant_id, meeting_id, kind, day)
          select ${tenantId}::uuid, d.id, ${kind}, d.day from due d
          on conflict do nothing
          returning meeting_id
        )
        select m.id, m.committee_id, m.reference, m.meeting_on::text as meeting_on, m.created_by, m.chair_id
        from claimed c join committee_meetings m on m.id = c.meeting_id`);
      for (const m of rows) {
        const committee = await committeeById(tx, m.committee_id);
        if (!committee) continue;
        const meeting = { id: m.id, reference: m.reference, meetingOn: m.meeting_on };
        if (kind === 'tomorrow') {
          const matters = await this.meetings.mattersArising(tx, zone, committee.id, m.meeting_on, m.id);
          await this.meetings.tellMembers(tx, null, committee, meeting, 'committee_meeting_tomorrow', { mattersArising: matters.length }, tenantId);
        } else if (kind === 'minutes_not_sent') {
          // Who planned it, while they still prepare the committee's minutes
          // (security review 29, L2); else those who keep committees.
          const preparer = (await this.activeOf(tx, [m.created_by]))[0];
          const to = preparer && (await this.stillPrepares(tx, preparer, committee)) ? [preparer] : await this.keepers(tx);
          await this.meetings.tell(tx, tenantId, to, 'committee_minutes_not_sent', committee, meeting, { days: committee.minutesDueDays });
        } else if (m.chair_id) {
          await this.meetings.tell(tx, tenantId, await this.activeOf(tx, [m.chair_id]), 'committee_minutes_signature_due', committee, meeting, { days: committee.signatureDueDays });
        }
      }
      return rows.length;
    });
  }

  /**
   * A committee that has not met in its frequency (quality review 6, C5):
   * those who keep committees and its chairs are told, once per day it fell
   * due (`committee_reminders`).
   */
  private notMet(tenantId: string, zone: string, today: string) {
    return this.tenantDb.withTenant(tenantId, async (tx) => {
      const all = await tx.select(committeeFields).from(committees).where(and(eq(committees.active, true), isNotNull(committees.frequency)));
      let told = 0;
      for (const c of all) {
        const cadence = await cadenceOf(tx, c, today, zone);
        if (!cadence.notMet || !cadence.dueBy) continue;
        const [claimed] = await tx
          .insert(committeeReminders)
          .values({ tenantId, committeeId: c.id, kind: 'not_met', day: cadence.dueBy })
          .onConflictDoNothing()
          .returning({ id: committeeReminders.id });
        if (!claimed) continue;
        const { chairs } = await membersOf(tx, c);
        const to = [...new Set([...(await this.keepers(tx)), ...chairs.map((x) => x.id)])];
        const rows = to.map((userId) => ({
          id: randomUUID(),
          tenantId,
          userId,
          kind: 'committee_not_met' as const,
          data: { committeeId: c.id, name: c.name, frequency: c.frequency!, lastMetOn: cadence.lastMetOn ?? '', dueBy: cadence.dueBy!, serious: false },
        }));
        if (rows.length > 0) {
          await tx.insert(notifications).values(rows);
          await this.mail.enqueue(tx, tenantId, rows);
        }
        told += 1;
      }
      return told;
    });
  }

  /** Those of these who are still active staff (security review 29, L2: staff, as said). */
  private async activeOf(tx: Transaction, ids: string[]) {
    const rows = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(inArray(users.id, ids), eq(users.status, 'active'), eq(users.kind, 'staff')));
    return rows.map((r) => r.id);
  }

  /** Whether a person still prepares a committee's minutes: one who keeps committees, or its chair. */
  private async stillPrepares(tx: Transaction, userId: string, committee: Pick<Committee, 'chairRoleId'>) {
    if ((await this.keepers(tx)).includes(userId)) return true;
    return !!committee.chairRoleId && (await rolesHeld(tx, userId)).has(committee.chairRoleId);
  }

  /** Those who keep committees: `committees.manage` for the whole organization. */
  private async keepers(tx: Transaction) {
    return [...(await this.access.holders(tx, ['committees.manage'], [null])).of('committees.manage', [null])];
  }
}
