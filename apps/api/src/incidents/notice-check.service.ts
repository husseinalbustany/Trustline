import { Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { and, asc, eq, inArray, isNull, lt, ne, or } from 'drizzle-orm';
import type { Database } from '../database/client.js';
import { databaseFailure } from '../database/database-error.filter.js';
import { DATABASE } from '../database/database.constants.js';
import { incidentNotices, incidents, tenants } from '../database/schema.js';
import { TenantDb } from '../database/tenant-db.service.js';
import { EntitlementsService } from '../subscriptions/entitlements.service.js';
import { Notifier } from './notifier.js';

export const NOTICE_CHECK_EVERY_MS = 15 * 60 * 1000;
const BATCH = 200;

const kindOf = (error: unknown) => {
  if (!(error instanceof Error)) return 'unknown error';
  const code = databaseFailure(error)?.code;
  return code ? `${error.name} (${code})` : error.name;
};

/**
 * Overdue external notifications (docs/specs/incident-notifications.md,
 * decision 6): an entry still pending past its due time tells the
 * incident's assignee and those who triage for the whole organization,
 * once per entry and due time (`reminded_due_at`), by email at once
 * (channels.ts). Started by `main.ts`; tests call `run()`.
 */
@Injectable()
export class NoticeCheck implements OnModuleDestroy {
  private readonly logger = new Logger(NoticeCheck.name);
  private timer?: NodeJS.Timeout;
  private current?: Promise<unknown>;
  private stopped = true;

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly tenantDb: TenantDb,
    private readonly entitlements: EntitlementsService,
    private readonly notifier: Notifier,
  ) {}

  start(everyMs = NOTICE_CHECK_EVERY_MS) {
    if (!this.stopped) return;
    this.stopped = false;
    const next = (delay: number) => {
      this.timer = setTimeout(() => {
        this.current = this.run(new Date())
          .catch((error: unknown) => this.logger.error(`Notice check failed: ${kindOf(error)}`))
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

  async run(now = new Date(), only?: string[]) {
    const clients = await this.db.transaction((tx) =>
      tx
        .select({ id: tenants.id })
        .from(tenants)
        .where(and(eq(tenants.status, 'active'), only ? inArray(tenants.id, only) : undefined))
        .orderBy(asc(tenants.id)),
    );
    let notified = 0;
    let failed = 0;
    for (const client of clients) {
      if (this.stopped && this.current !== undefined) break;
      try {
        notified += await this.checkClient(client.id, now);
      } catch (error) {
        failed += 1;
        this.logger.error(`Notice check failed for client ${client.id}: ${kindOf(error)}`);
      }
    }
    if (notified + failed > 0) this.logger.log(`Notice check: ${notified} notifications written, ${failed} of ${clients.length} clients failed`);
    return { clients: clients.length, notified, failed };
  }

  private checkClient(tenantId: string, now: Date) {
    return this.tenantDb.withTenant(tenantId, async (tx) => {
      if (!(await this.entitlements.mayUse(tx, tenantId, 'incidents'))) return 0;
      const due = await tx
        .select({
          id: incidentNotices.id,
          dueAt: incidentNotices.dueAt,
          incident: {
            id: incidents.id,
            reference: incidents.reference,
            orgUnitId: incidents.orgUnitId,
            ownerUnitId: incidents.ownerUnitId,
            assignedTo: incidents.assignedTo,
            reportedBy: incidents.reportedBy,
            harmLevel: incidents.harmLevel,
            isSentinel: incidents.isSentinel,
          },
        })
        .from(incidentNotices)
        .innerJoin(incidents, eq(incidents.id, incidentNotices.incidentId))
        .where(
          and(
            eq(incidentNotices.status, 'pending'),
            lt(incidentNotices.dueAt, now),
            or(isNull(incidentNotices.remindedDueAt), ne(incidentNotices.remindedDueAt, incidentNotices.dueAt)),
          ),
        )
        .orderBy(asc(incidentNotices.dueAt))
        .limit(BATCH)
        .for('update', { of: incidentNotices, skipLocked: true });
      let notified = 0;
      for (const n of due) {
        await tx.update(incidentNotices).set({ remindedDueAt: n.dueAt }).where(eq(incidentNotices.id, n.id));
        notified += await this.notifier.send(tx, tenantId, {
          incident: n.incident,
          actorId: null,
          drafts: (who) => [{ kind: 'incident_notice_overdue', to: [n.incident.assignedTo, ...who.mayTriageEverywhere()], internal: true }],
        });
      }
      return notified;
    });
  }
}
