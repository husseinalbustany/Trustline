import { Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { Database } from '../database/client.js';
import { databaseFailure } from '../database/database-error.filter.js';
import { DATABASE } from '../database/database.constants.js';
import { tenants } from '../database/schema.js';
import { TenantDb } from '../database/tenant-db.service.js';
import { dayOf, shiftDay } from '../i18n/time-zones.js';
import { committeeById } from './access.js';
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
 * matters arising it has. Claimed once per meeting and day in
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
        for (let claimed = BATCH; claimed >= BATCH; ) {
          claimed = await this.remind(client.id, client.timeZone, dayOf(now, client.timeZone));
          result.reminded += claimed;
        }
      } catch (error) {
        result.failed += 1;
        this.logger.error(`Committee check failed for client ${client.id}: ${kindOf(error)}`);
      }
    }
    return result;
  }

  /** Claims up to BATCH meetings of tomorrow, and tells their committees' members. */
  private remind(tenantId: string, zone: string, today: string) {
    const tomorrow = shiftDay(today, 1);
    return this.tenantDb.withTenant(tenantId, async (tx) => {
      const { rows } = await tx.execute<{ id: string; committee_id: string; reference: string; meeting_on: string }>(sql`
        with due as (
          select m.id from committee_meetings m
          where m.status in ('planned', 'draft') and m.meeting_on = ${tomorrow}::date
            and not exists (select from committee_meeting_reminders r where r.meeting_id = m.id and r.day = m.meeting_on)
          order by m.id
          limit ${BATCH}
          for update of m skip locked
        ),
        claimed as (
          insert into committee_meeting_reminders (tenant_id, meeting_id, day)
          select ${tenantId}::uuid, d.id, ${tomorrow}::date from due d
          on conflict do nothing
          returning meeting_id
        )
        select m.id, m.committee_id, m.reference, m.meeting_on::text as meeting_on
        from claimed c join committee_meetings m on m.id = c.meeting_id`);
      for (const m of rows) {
        const committee = await committeeById(tx, m.committee_id);
        if (!committee || !committee.active) continue;
        const matters = await this.meetings.mattersArising(tx, zone, committee.id, m.meeting_on, m.id);
        await this.meetings.tellMembers(
          tx,
          null,
          committee,
          { id: m.id, reference: m.reference, meetingOn: m.meeting_on },
          'committee_meeting_tomorrow',
          { mattersArising: matters.length },
          tenantId,
        );
      }
      return rows.length;
    });
  }
}
