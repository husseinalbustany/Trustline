import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Database, Transaction } from '../database/client.js';
import { databaseFailure } from '../database/database-error.filter.js';
import { DATABASE } from '../database/database.constants.js';
import {
  investigationIncidents,
  investigationMembers,
  investigationReminders,
  investigationSentinelAlerts,
  investigations,
  investigationWeeklyDigests,
  tenants,
} from '../database/schema.js';
import { TenantDb } from '../database/tenant-db.service.js';
import { AccessService } from '../identity/access.service.js';
import { ClosureGuards, IncidentInvestigations } from '../incidents/closure-guards.js';
import type { AuthContext } from '../identity/auth.service.js';
import { deadlineOf, investigationSettingsOf, InvestigationsService } from './investigations.service.js';
import { managesUnit } from './visibility.js';
import { dayOf, isoWeekOf, shiftDay } from '../i18n/time-zones.js';
import { allows, EntitlementsService } from '../subscriptions/entitlements.service.js';
import { InvestigationNotifier } from './notifier.js';

/** Every fifteen minutes: a day starts at a different moment for each client. */
export const INVESTIGATION_CHECK_EVERY_MS = 15 * 60_000;
/** The team is reminded this many days before the due day (decision 7). */
export const INVESTIGATION_DUE_SOON_DAYS = 7;
/** Investigations reminded in one transaction. */
const BATCH = 100;
const ACTIVE = ['open', 'in_review'] as const;

const ERROR_CODE = /^(?:[0-9A-Z]{5}|E[A-Z_]{2,30})$/;
/** The kind of a failure, never its message. */
const kindOf = (error: unknown) => {
  if (!(error instanceof Error)) return 'unknown error';
  const name = error.name === 'Error' ? error.constructor.name : error.name;
  const own = (error as { code?: unknown }).code;
  const code = databaseFailure(error)?.code ?? (typeof own === 'string' && ERROR_CODE.test(own) ? own : null);
  return code ? `${name} (${code})` : name;
};

type Client = { id: string; timeZone: string };

/**
 * Sentinel events and deadlines (docs/specs/investigations.md, step 5,
 * decisions 6 and 7):
 *
 * - **the sentinel requirement:** registered with the incidents module, an
 *   incident flagged sentinel is not closed (outright, or by its second
 *   sign-off) until an investigation covering it is approved (409
 *   `investigation_required`), where the client has the module; asking
 *   for the sign-off stays open;
 * - **reminders,** every fifteen minutes: the team of an open or in-review
 *   investigation is told 7 days before its due day
 *   (`investigation_due_soon`) and once it has passed
 *   (`investigation_overdue`), each once per due day, claimed in
 *   `investigation_reminders` in the transaction that writes them;
 * - **the weekly count,** once a week: each holder of
 *   `investigations.manage` is told how many investigations in their reach
 *   are overdue (`investigations_overdue_digest`), when there are some.
 *
 * One client at a time, in short transactions; a client without the
 * module, suspended or cancelled is skipped. Started by `main.ts`; tests
 * call `run()`.
 */
@Injectable()
export class InvestigationCheck implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(InvestigationCheck.name);
  private timer?: NodeJS.Timeout;
  private current?: Promise<unknown>;
  private stopped = true;

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly tenantDb: TenantDb,
    private readonly entitlements: EntitlementsService,
    private readonly access: AccessService,
    private readonly notifier: InvestigationNotifier,
    private readonly guards: ClosureGuards,
    private readonly lookup: IncidentInvestigations,
    private readonly reads: InvestigationsService,
  ) {}

  onModuleInit() {
    this.guards.register((tx, tenantId, incident) => this.sentinelRefusal(tx, tenantId, incident));
    this.lookup.register((tx, auth, incident) => this.investigationOf(tx, auth, incident));
    this.lookup.registerFlagged((tx, auth, incidentId) => this.reads.incidentFlagged(tx, auth, incidentId));
  }

  /**
   * What an incident's page says of its investigation (decisions 5 and 6),
   * for a reader who sees all of it: the latest investigation covering it
   * not cancelled (its reference and status, and whether the reader may
   * open it), whether one is required (a sentinel event with none approved,
   * as the closing rule judges it), and whether the reader may open one
   * from it now (managing investigations over its unit, none under way).
   * Null where the client has no investigations module.
   */
  private async investigationOf(tx: Transaction, auth: AuthContext, incident: { id: string; isSentinel: boolean; orgUnitId: string }) {
    if (!(await this.entitlements.mayUse(tx, auth.tenant.id, 'investigations'))) return null;
    const [covering] = await tx
      .select({
        id: investigations.id,
        reference: investigations.reference,
        status: investigations.status,
        dueOn: investigations.dueOn,
        sentinelDueOn: investigations.sentinelDueOn,
      })
      .from(investigationIncidents)
      .innerJoin(investigations, eq(investigations.id, investigationIncidents.investigationId))
      .where(and(eq(investigationIncidents.incidentId, incident.id), isNull(investigationIncidents.unlinkedAt), sql`${investigations.status} <> 'cancelled'`))
      .orderBy(sql`${investigations.openedAt} desc`)
      .limit(1);
    const underWay = covering && (covering.status === 'open' || covering.status === 'in_review');
    // None from a duplicate: its event's work goes to the incident kept (quality review 9, finding 3).
    const duplicate = await this.reads.incidentIsDuplicate(tx, incident.id);
    const canOpen = covering ? await this.reads.readsInvestigation(tx, auth, covering.id) : false;
    return {
      // Its due day and sentinel deadline beside it (quality review 7,
      // finding 5), to those who read the investigation; null otherwise.
      investigation: covering
        ? {
            id: covering.id,
            reference: covering.reference,
            status: covering.status,
            canOpen,
            dueOn: canOpen ? covering.dueOn : null,
            sentinelDueOn: canOpen ? covering.sentinelDueOn : null,
            overdue: canOpen && underWay ? deadlineOf(covering) < dayOf(new Date(), auth.tenant.timeZone) : false,
          }
        : null,
      required: (await this.sentinelRefusal(tx, auth.tenant.id, incident)) !== null,
      canStart: !underWay && !duplicate && managesUnit(auth, incident.orgUnitId),
    };
  }

  /**
   * A sentinel event closes only once an investigation covering it is
   * approved (decision 6), where the client has the module: without it,
   * nothing here can be done, and the incident's own second sign-off holds.
   */
  private async sentinelRefusal(tx: Transaction, tenantId: string, incident: { id: string; isSentinel: boolean }) {
    if (!incident.isSentinel) return null;
    // While suspended, incident work goes on to its sign-off (business
    // decision 16), and a report cannot be decided: the requirement waits.
    const entitlements = await this.entitlements.of(tx, tenantId);
    if (!allows(entitlements, 'investigations') || entitlements?.status === 'suspended') return null;
    const [approved] = await tx
      .select({ id: investigations.id })
      .from(investigationIncidents)
      .innerJoin(investigations, eq(investigations.id, investigationIncidents.investigationId))
      .where(and(eq(investigationIncidents.incidentId, incident.id), isNull(investigationIncidents.unlinkedAt), eq(investigations.status, 'approved')))
      .limit(1);
    return approved ? null : 'investigation_required';
  }

  start(everyMs = INVESTIGATION_CHECK_EVERY_MS) {
    if (!this.stopped) return;
    this.stopped = false;
    const next = (delay: number) => {
      this.timer = setTimeout(() => {
        this.current = this.run(new Date())
          .catch((error: unknown) => this.logger.error(`Investigation check failed: ${kindOf(error)}`))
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
    const result = { clients: 0, failed: 0, notified: 0 };
    const clients: Client[] = await this.db
      .select({ id: tenants.id, timeZone: tenants.timeZone })
      .from(tenants)
      .where(and(eq(tenants.status, 'active'), only ? inArray(tenants.id, only) : undefined))
      .orderBy(asc(tenants.id));
    result.clients = clients.length;
    for (const client of clients) {
      if (this.stopped && this.current !== undefined) break;
      try {
        result.notified += await this.checkClient(client, now);
      } catch (error) {
        result.failed += 1;
        this.logger.error(`Investigation check failed for client ${client.id}: ${kindOf(error)}`);
      }
    }
    return result;
  }

  async checkClient(client: Client, now: Date) {
    const inUse = await this.tenantDb.withTenant(client.id, (tx) => this.entitlements.mayUse(tx, client.id, 'investigations'));
    if (!inUse) return 0;
    const today = dayOf(now, client.timeZone);
    let notified = 0;
    for (const kind of ['due_soon', 'overdue'] as const) {
      for (let claimed = BATCH; claimed >= BATCH; ) {
        claimed = await this.tenantDb.withTenant(client.id, (tx) => this.remind(tx, client.id, today, kind));
        notified += claimed;
      }
    }
    notified += await this.tenantDb.withTenant(client.id, (tx) => this.weekly(tx, client.id, client.timeZone, today));
    notified += await this.tenantDb.withTenant(client.id, (tx) => this.untracked(tx, client.id, client.timeZone, today));
    return notified;
  }

  /**
   * Claims up to BATCH reminders of one kind, and tells each one's team.
   * Returns how many were claimed.
   */
  private async remind(tx: Transaction, tenantId: string, today: string, kind: 'due_soon' | 'overdue') {
    // Against the deadline: the due day, or a sentinel event's if earlier,
    // whatever the due day was moved to (quality review 6, I1).
    const deadline = sql<string>`least(${investigations.dueOn}, coalesce(${investigations.sentinelDueOn}, ${investigations.dueOn}))`;
    const due =
      kind === 'due_soon'
        ? sql`(${deadline} >= ${today}::date and ${deadline} <= ${shiftDay(today, INVESTIGATION_DUE_SOON_DAYS)}::date)`
        : sql`${deadline} < ${today}::date`;
    const rows = await tx
      .select({
        id: investigations.id,
        reference: investigations.reference,
        sentinel: investigations.sentinel,
        orgUnitId: investigations.orgUnitId,
        dueOn: sql<string>`${deadline}::text`,
        sentinelDueOn: investigations.sentinelDueOn,
      })
      .from(investigations)
      .where(
        and(
          inArray(investigations.status, [...ACTIVE]),
          due,
          sql`not exists (select from investigation_reminders r where r.investigation_id = ${investigations.id} and r.kind = ${kind} and r.due_on = ${deadline})`,
        ),
      )
      .orderBy(asc(deadline), asc(investigations.id))
      .limit(BATCH);
    for (const inv of rows) {
      const [claim] = await tx
        .insert(investigationReminders)
        .values({ tenantId, investigationId: inv.id, kind, dueOn: inv.dueOn })
        .onConflictDoNothing()
        .returning({ id: investigationReminders.id });
      if (!claim) continue;
      const team = await tx
        .select({ userId: investigationMembers.userId })
        .from(investigationMembers)
        .where(and(eq(investigationMembers.investigationId, inv.id), isNull(investigationMembers.removedAt)));
      // A sentinel event's RCA overdue: its managers are told at once
      // too, not in the week's count only (quality review 6, I1).
      const managers =
        kind === 'overdue' && inv.sentinel
          ? [...(await this.access.holders(tx, ['investigations.manage'], [inv.orgUnitId])).of('investigations.manage', [inv.orgUnitId])]
          : [];
      await this.notifier.send(
        tx,
        tenantId,
        inv,
        null,
        kind === 'due_soon' ? 'investigation_due_soon' : 'investigation_overdue',
        [...team.map((t) => t.userId), ...managers],
        { dueOn: inv.dueOn, ...(inv.sentinelDueOn && { sentinelDueOn: inv.sentinelDueOn }) },
      );
    }
    return rows.length;
  }

  /**
   * The sentinel events with no investigation (none, or only cancelled
   * ones), each told once to those who manage investigations over it, about
   * the incident, its reference only: the client's `untrackedAlertDays`
   * after they were reported (quality review 6, I1), and again once their
   * deadline, the day reported plus the sentinel days, has passed (quality
   * review 7, finding 2). One whose deadline passed before the first alert
   * gets the second only.
   */
  private async untracked(tx: Transaction, tenantId: string, zone: string, today: string) {
    const { untrackedAlertDays, sentinelDays } = await investigationSettingsOf(tx);
    let told = 0;
    for (const stage of ['past_deadline', 'untracked'] as const) {
      const due =
        stage === 'past_deadline'
          ? sql`(n.reported_at at time zone ${zone})::date + ${sentinelDays}::int < ${today}::date`
          : sql`(n.reported_at at time zone ${zone})::date + ${untrackedAlertDays}::int <= ${today}::date`;
      const { rows } = await tx.execute<{ id: string; reference: string; org_unit_id: string; deadline: string }>(sql`
        select n.id, n.reference, n.org_unit_id, ((n.reported_at at time zone ${zone})::date + ${sentinelDays}::int)::text as deadline
        from incidents n
        where n.sentinel_flagged and n.status::text not in ('rejected', 'duplicate') and ${due}
          and not exists (
            select from investigation_incidents l join investigations v on v.id = l.investigation_id
            where l.incident_id = n.id and l.unlinked_at is null and v.status <> 'cancelled')
          and not exists (select from investigation_sentinel_alerts a where a.incident_id = n.id and a.stage = ${stage})
        order by n.reported_at limit ${BATCH}`);
      for (const n of rows) {
        const stages = stage === 'past_deadline' ? (['past_deadline', 'untracked'] as const) : (['untracked'] as const);
        const claimed = await tx
          .insert(investigationSentinelAlerts)
          .values(stages.map((s) => ({ tenantId, incidentId: n.id, stage: s })))
          .onConflictDoNothing()
          .returning({ stage: investigationSentinelAlerts.stage });
        if (!claimed.some((c) => c.stage === stage)) continue;
        const holders = [...(await this.access.holders(tx, ['investigations.manage'], [n.org_unit_id])).of('investigations.manage', [n.org_unit_id])];
        told +=
          stage === 'past_deadline'
            ? await this.notifier.untrackedPastDeadline(tx, tenantId, { id: n.id, reference: n.reference }, holders, n.deadline)
            : await this.notifier.untracked(tx, tenantId, { id: n.id, reference: n.reference }, holders, untrackedAlertDays);
      }
    }
    return told;
  }

  /**
   * The week's count of overdue investigations, and of sentinel events
   * past their deadline with no investigation (quality review 7, finding
   * 2), to each manager whose reach has some. Once a week.
   */
  private async weekly(tx: Transaction, tenantId: string, zone: string, today: string) {
    const week = isoWeekOf(today);
    const [sent] = await tx.select({ id: investigationWeeklyDigests.id }).from(investigationWeeklyDigests).where(eq(investigationWeeklyDigests.week, week));
    if (sent) return 0;
    const overdue = await tx
      .select({ orgUnitId: investigations.orgUnitId })
      .from(investigations)
      .where(
        and(
          inArray(investigations.status, [...ACTIVE]),
          sql`least(${investigations.dueOn}, coalesce(${investigations.sentinelDueOn}, ${investigations.dueOn})) < ${today}::date`,
        ),
      );
    const { sentinelDays } = await investigationSettingsOf(tx);
    const { rows: untracked } = await tx.execute<{ org_unit_id: string }>(sql`
      select n.org_unit_id from incidents n
      where n.sentinel_flagged and n.status::text not in ('rejected', 'duplicate')
        and (n.reported_at at time zone ${zone})::date + ${sentinelDays}::int < ${today}::date
        and not exists (
          select from investigation_incidents l join investigations v on v.id = l.investigation_id
          where l.incident_id = n.id and l.unlinked_at is null and v.status <> 'cancelled')`);
    // Claimed only when there is something to say: a week with none yet
    // is looked at again on the next run.
    if (overdue.length === 0 && untracked.length === 0) return 0;
    const [claim] = await tx.insert(investigationWeeklyDigests).values({ tenantId, week }).onConflictDoNothing().returning({ id: investigationWeeklyDigests.id });
    if (!claim) return 0;
    const holders = await this.access.holders(tx, ['investigations.manage'], [...overdue.map((o) => o.orgUnitId), ...untracked.map((u) => u.org_unit_id)]);
    const counts = new Map<string, { overdue: number; untracked: number }>();
    const count = (userId: string, key: 'overdue' | 'untracked') => {
      const c = counts.get(userId) ?? { overdue: 0, untracked: 0 };
      c[key] += 1;
      counts.set(userId, c);
    };
    for (const o of overdue) for (const userId of holders.of('investigations.manage', [o.orgUnitId])) count(userId, 'overdue');
    for (const u of untracked) for (const userId of holders.of('investigations.manage', [u.org_unit_id])) count(userId, 'untracked');
    return this.notifier.digest(
      tx,
      tenantId,
      [...counts.entries()].map(([userId, c]) => ({ userId, ...c })),
    );
  }
}
