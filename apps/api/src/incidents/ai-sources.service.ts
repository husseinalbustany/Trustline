import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, desc, eq, gte, inArray, lt, ne, or, sql, type SQL } from 'drizzle-orm';
import type { Transaction } from '../database/client.js';
import {
  incidentCategories,
  incidentComments,
  incidentEvents,
  incidents,
  orgUnits,
  users,
} from '../database/schema.js';
import { TenantDb } from '../database/tenant-db.service.js';
import type { AuthContext } from '../identity/auth.service.js';
import { ProvisioningService } from '../identity/provisioning.service.js';
import { covers } from '../identity/scope.js';
import type { Localized } from '../i18n/locales.js';
import { DEADLINE_LIVE_IN, OPEN_STATUSES, type HarmLevel, type IncidentStatus } from './status.js';
import { seenInFull, visibleTo } from './visibility.js';

/**
 * An incident as the AI assistant may read it (docs/specs/ai-insights.md,
 * "What it may read"): what happened, where, when and how badly, in the
 * reporter's own words. Never who reported it, nor how it arrived, nor
 * anything that would tell whether it was anonymous: the assistant reads a
 * named report and an anonymous one alike.
 */
export type IncidentForAi = {
  id: string;
  reference: string;
  type: 'incident' | 'near_miss' | 'hazard';
  status: IncidentStatus;
  harmLevel: HarmLevel;
  categoryId: string;
  category: { code: string; name: Localized };
  orgUnitId: string;
  ownerUnitId: string | null;
  place: Localized;
  occurredAt: Date;
  reportedAt: Date;
  description: string;
  immediateAction: string | null;
  /** Marked so, or in a category marked clinical: either is enough (decision 5). */
  needsMedicalDecision: boolean;
  /**
   * The names of the people its record names (the `people` of
   * `AiService.run`): those who triaged, handled, closed or commented on
   * it. Its reporter is never looked up.
   */
  people: string[];
};

/** What happened to an incident, as the reporter may read it: no names, nothing internal. */
export type TimelineForAi = {
  events: { kind: string; fromStatus: IncidentStatus | null; toStatus: IncidentStatus | null; occurredAt: Date }[];
  comments: { body: string; createdAt: Date }[];
};

/** The most unit-and-category cells the assistant is given, per period. */
const MAX_CELLS = 60;

const clinical = sql<boolean>`(${incidents.needsMedicalDecision} or coalesce(${incidentCategories.clinical}, true))`;

const columns = {
  id: incidents.id,
  reference: incidents.reference,
  type: incidents.type,
  status: incidents.status,
  harmLevel: incidents.harmLevel,
  categoryId: incidents.categoryId,
  categoryCode: incidentCategories.code,
  categoryName: incidentCategories.name,
  orgUnitId: incidents.orgUnitId,
  ownerUnitId: incidents.ownerUnitId,
  place: orgUnits.name,
  occurredAt: incidents.occurredAt,
  reportedAt: incidents.reportedAt,
  description: incidents.description,
  immediateAction: incidents.immediateAction,
  needsMedicalDecision: clinical,
  assignedTo: incidents.assignedTo,
  triagedBy: incidents.triagedBy,
  closedBy: incidents.closedBy,
  closureRequestedBy: incidents.closureRequestedBy,
  triageDueAt: incidents.triageDueAt,
  closeDueAt: incidents.closeDueAt,
};

/**
 * What the AI assistant may read of the incidents (insights/), and the
 * marks that keep it off those that need a medical decision. Of the
 * incidents area, which alone reads its tables; every method runs in the
 * caller's transaction for one client.
 */
@Injectable()
export class IncidentAiSources {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly provisioning: ProvisioningService,
  ) {}

  /**
   * One incident for a person: null when they cannot see it at all (404),
   * and whether they may triage it, which every suggestion asks.
   */
  async forPerson(tx: Transaction, auth: AuthContext, id: string) {
    const [row] = await this.select(tx).where(and(eq(incidents.id, id), visibleTo(auth)));
    if (!row) return null;
    const mayTriage = covers(auth, 'incidents.triage', row.orgUnitId) || (row.ownerUnitId !== null && covers(auth, 'incidents.triage', row.ownerUnitId));
    return { incident: await this.shaped(tx, row), mayTriage };
  }

  /** One incident for what runs on its own. */
  async forCheck(tx: Transaction, id: string) {
    const [row] = await this.select(tx).where(eq(incidents.id, id));
    return row ? this.shaped(tx, row) : null;
  }

  /**
   * The open reports a duplicate might be among: of the last 30 days, not
   * this one, none that needs a medical decision unless `medical`; for a
   * person, only those they see in full, and for what runs on its own,
   * only those of the same place or the same department, as whoever
   * triages it sees. The same category first, then the same place, then
   * the newest.
   */
  async candidates(
    tx: Transaction,
    incident: Pick<IncidentForAi, 'id' | 'categoryId' | 'orgUnitId' | 'ownerUnitId'>,
    viewer: AuthContext | null,
    { medical, limit }: { medical: boolean; limit: number },
  ) {
    const units = [incident.orgUnitId, ...(incident.ownerUnitId ? [incident.ownerUnitId] : [])];
    const reach: SQL = viewer
      ? seenInFull(viewer)
      : or(inArray(incidents.orgUnitId, units), inArray(incidents.ownerUnitId, units))!;
    const rows = await this.select(tx)
      .where(
        and(
          ne(incidents.id, incident.id),
          inArray(incidents.status, OPEN_STATUSES),
          gte(incidents.reportedAt, new Date(Date.now() - 30 * 86_400_000)),
          reach,
          medical ? undefined : sql`not ${clinical}`,
        ),
      )
      .orderBy(
        desc(sql`${incidents.categoryId} = ${incident.categoryId}`),
        desc(sql`${incidents.orgUnitId} = ${incident.orgUnitId}`),
        desc(incidents.reportedAt),
      )
      .limit(limit);
    return Promise.all(rows.map((r) => this.shaped(tx, r, false)));
  }

  /** Which of these incidents the person sees in full: the evidence they may open. */
  async seenBy(tx: Transaction, auth: AuthContext, ids: string[]) {
    if (ids.length === 0) return new Set<string>();
    const rows = await tx
      .select({ id: incidents.id })
      .from(incidents)
      .where(and(inArray(incidents.id, ids), seenInFull(auth)));
    return new Set(rows.map((r) => r.id));
  }

  /**
   * What happened to it, as its reporter may read it: the moves of its
   * timeline that the reporter is shown, with no actor and no detail, and
   * the comments everyone may read, with no author.
   */
  async timeline(tx: Transaction, id: string): Promise<TimelineForAi> {
    const events = await tx
      .select({
        kind: incidentEvents.kind,
        fromStatus: incidentEvents.fromStatus,
        toStatus: incidentEvents.toStatus,
        occurredAt: incidentEvents.occurredAt,
      })
      .from(incidentEvents)
      .where(and(eq(incidentEvents.incidentId, id), eq(incidentEvents.visibleToReporter, true)))
      .orderBy(asc(incidentEvents.occurredAt))
      .limit(100);
    const comments = await tx
      .select({ body: incidentComments.body, createdAt: incidentComments.createdAt })
      .from(incidentComments)
      .where(and(eq(incidentComments.incidentId, id), eq(incidentComments.visibility, 'everyone')))
      .orderBy(asc(incidentComments.createdAt))
      .limit(50);
    return { events, comments };
  }

  /**
   * The reports still waiting for triage, reported since a moment: what
   * the triage suggestions may run on by themselves.
   */
  async waitingForTriage(tx: Transaction, since: Date, limit: number) {
    return tx
      .select({ id: incidents.id, needsMedicalDecision: clinical })
      .from(incidents)
      .leftJoin(incidentCategories, eq(incidentCategories.id, incidents.categoryId))
      .where(and(eq(incidents.status, 'new'), gte(incidents.reportedAt, since)))
      .orderBy(asc(incidents.reportedAt))
      .limit(limit);
  }

  /** The client's categories, and which need a medical decision. */
  categories(tx: Transaction) {
    return tx
      .select({ id: incidentCategories.id, code: incidentCategories.code, name: incidentCategories.name, active: incidentCategories.active, clinical: incidentCategories.clinical })
      .from(incidentCategories)
      .orderBy(asc(incidentCategories.position), asc(incidentCategories.code));
  }

  /**
   * Marks exactly these categories as needing a medical decision, and the
   * others not. 400 `unknown_category` for an id not the client's. Returns
   * the codes marked and unmarked, for the caller's audit entry.
   */
  async setClinical(tx: Transaction, ids: string[]) {
    const all = await this.categories(tx);
    const known = new Set(all.map((c) => c.id));
    if (ids.some((id) => !known.has(id))) return null;
    const wanted = new Set(ids);
    const marked = all.filter((c) => !c.clinical && wanted.has(c.id));
    const unmarked = all.filter((c) => c.clinical && !wanted.has(c.id));
    for (const [list, clinicalNow] of [[marked, true], [unmarked, false]] as const) {
      if (list.length === 0) continue;
      await tx
        .update(incidentCategories)
        .set({ clinical: clinicalNow })
        .where(inArray(incidentCategories.id, list.map((c) => c.id)));
    }
    return { marked: marked.map((c) => c.code), unmarked: unmarked.map((c) => c.code) };
  }

  /**
   * Whoever triages an incident marks it as needing a medical decision, or
   * not (decision 5). 404 for one they cannot see; 403 for one they see
   * and may not triage. Audited (`incident_medical_decision_marked`). Its
   * category may still make it need one: either is enough.
   */
  markMedicalDecision(auth: AuthContext, id: string, needed: boolean) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const [incident] = await tx
        .select({ id: incidents.id, orgUnitId: incidents.orgUnitId, ownerUnitId: incidents.ownerUnitId, needsMedicalDecision: incidents.needsMedicalDecision })
        .from(incidents)
        .where(and(eq(incidents.id, id), visibleTo(auth)))
        .for('update');
      if (!incident) throw new NotFoundException();
      const mayTriage =
        covers(auth, 'incidents.triage', incident.orgUnitId) ||
        (incident.ownerUnitId !== null && covers(auth, 'incidents.triage', incident.ownerUnitId));
      if (!mayTriage) throw new ForbiddenException({ code: 'outside_scope' });
      if (incident.needsMedicalDecision !== needed) {
        await tx.update(incidents).set({ needsMedicalDecision: needed, updatedAt: new Date() }).where(eq(incidents.id, id));
        await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'incident_medical_decision_marked', 'incident', id, {
          needsMedicalDecision: { from: incident.needsMedicalDecision, to: needed },
        });
      }
      const [category] = await tx
        .select({ clinical: incidentCategories.clinical })
        .from(incidents)
        .innerJoin(incidentCategories, eq(incidentCategories.id, incidents.categoryId))
        .where(eq(incidents.id, id));
      return { needsMedicalDecision: needed, clinicalCategory: category?.clinical ?? true };
    });
  }

  // -------------------------------------------------------------------------
  // For the chat assistant (assistant/): what a person may see, counted.
  // -------------------------------------------------------------------------

  /**
   * Figures on the incidents the person sees in full, counted by the
   * database as the list screens count them (overdue as there), each with
   * the filters it was counted with: the assistant quotes them, never
   * works them out.
   */
  async figuresFor(tx: Transaction, auth: AuthContext, now: Date, months: { thisMonth: Date; lastMonth: Date; sixMonths: Date }) {
    const seen = seenInFull(auth);
    const [counts] = await tx
      .select({
        new: sql<number>`(count(*) filter (where ${incidents.status} = 'new'))::int`,
        triaged: sql<number>`(count(*) filter (where ${incidents.status} = 'triaged'))::int`,
        inProgress: sql<number>`(count(*) filter (where ${incidents.status} = 'in_progress'))::int`,
        awaitingSignOff: sql<number>`(count(*) filter (where ${incidents.status} = 'awaiting_sign_off'))::int`,
        overdueTriage: sql<number>`(count(*) filter (where ${inArray(incidents.status, DEADLINE_LIVE_IN.triage)} and ${incidents.triageDueAt} < ${now.toISOString()}::timestamptz))::int`,
        overdueClosure: sql<number>`(count(*) filter (where ${inArray(incidents.status, DEADLINE_LIVE_IN.closure)} and ${incidents.closeDueAt} < ${now.toISOString()}::timestamptz))::int`,
        assignedToMe: sql<number>`(count(*) filter (where ${incidents.assignedTo} = ${auth.user.id} and ${inArray(incidents.status, OPEN_STATUSES)}))::int`,
      })
      .from(incidents)
      .where(seen);
    const byType = (from: Date, to: Date) =>
      tx
        .select({ type: incidents.type, count: sql<number>`count(*)::int` })
        .from(incidents)
        .where(and(seen, gte(incidents.reportedAt, from), lt(incidents.reportedAt, to)))
        .groupBy(incidents.type);
    const lastByCategory = await tx
      .select({ code: incidentCategories.code, name: incidentCategories.name, count: sql<number>`count(*)::int` })
      .from(incidents)
      .innerJoin(incidentCategories, eq(incidentCategories.id, incidents.categoryId))
      .where(and(seen, gte(incidents.reportedAt, months.lastMonth), lt(incidents.reportedAt, months.thisMonth)))
      .groupBy(incidentCategories.id, incidentCategories.code, incidentCategories.name);
    // Where they happened and in which category, crossed (quality review
    // 4, A4): "how many falls on Ward A this month" is a figure, not a sum
    // the model makes. The largest cells first, at most MAX_CELLS.
    const crossed = (from: Date) =>
      tx
        .select({
          unitCode: orgUnits.code,
          unitName: orgUnits.name,
          categoryCode: incidentCategories.code,
          count: sql<number>`count(*)::int`,
        })
        .from(incidents)
        .innerJoin(orgUnits, eq(orgUnits.id, incidents.orgUnitId))
        .innerJoin(incidentCategories, eq(incidentCategories.id, incidents.categoryId))
        .where(and(seen, gte(incidents.reportedAt, from), lt(incidents.reportedAt, now)))
        .groupBy(orgUnits.id, orgUnits.code, orgUnits.name, incidentCategories.id, incidentCategories.code)
        .orderBy(desc(sql`count(*)`), asc(orgUnits.code), asc(incidentCategories.code))
        .limit(MAX_CELLS);
    const thisMonthCrossed = await crossed(months.thisMonth);
    const sixMonthsCrossed = await crossed(months.sixMonths);
    const crossedCategories = await tx
      .select({ code: incidentCategories.code, name: incidentCategories.name })
      .from(incidentCategories)
      .where(inArray(incidentCategories.code, [...new Set([...thisMonthCrossed, ...sixMonthsCrossed].map((r) => r.categoryCode)), '']));
    const asRecord = (rows: { type?: string; code?: string; count: number }[]) =>
      Object.fromEntries(rows.map((r) => [r.type ?? r.code!, r.count]));
    return {
      counts,
      reportedThisMonth: asRecord(await byType(months.thisMonth, now)),
      reportedLastMonth: asRecord(await byType(months.lastMonth, months.thisMonth)),
      lastMonthByCategory: asRecord(lastByCategory),
      // The screen names each category in the reader's language.
      categoryNames: Object.fromEntries([...crossedCategories, ...lastByCategory].map((r) => [r.code, r.name])),
      byUnitAndCategory: {
        thisMonth: thisMonthCrossed.map(({ unitName: _n, ...r }) => r),
        sixMonths: sixMonthsCrossed.map(({ unitName: _n, ...r }) => r),
      },
      unitNames: Object.fromEntries([...thisMonthCrossed, ...sixMonthsCrossed].map((r) => [r.unitCode, r.unitName])),
    };
  }

  /**
   * The incidents the person sees in full that a question is about: those
   * it names by reference first, then the open ones, newest first; with
   * who is handling each and its deadlines. Never who reported it.
   */
  async seenFor(tx: Transaction, auth: AuthContext, references: string[], limit: number) {
    const named = references.length > 0 ? inArray(incidents.reference, references) : sql`false`;
    const rows = await this.select(tx)
      .where(and(seenInFull(auth), or(named, inArray(incidents.status, OPEN_STATUSES))))
      // A constant cannot be ordered by: the named first only when there are any.
      .orderBy(...(references.length > 0 ? [desc(named)] : []), desc(incidents.reportedAt))
      .limit(limit);
    const handlers = [...new Set(rows.map((r) => r.assignedTo).filter((x): x is string => !!x))];
    const names = new Map(
      handlers.length === 0 ? [] : (await tx.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, handlers))).map((u) => [u.id, u.name]),
    );
    return Promise.all(
      rows.map(async (r) => ({
        ...(await this.shaped(tx, r, false)),
        handler: r.assignedTo ? (names.get(r.assignedTo) ?? null) : null,
        triageDueAt: r.triageDueAt,
        closeDueAt: r.closeDueAt,
      })),
    );
  }

  /** An incident the person may see, by its reference: what an action names. */
  async byReference(tx: Transaction, auth: AuthContext, reference: string) {
    const [row] = await tx
      .select({ id: incidents.id, reference: incidents.reference })
      .from(incidents)
      .where(and(eq(incidents.reference, reference), visibleTo(auth)));
    return row ?? null;
  }

  private select(tx: Transaction) {
    return tx
      .select(columns)
      .from(incidents)
      .leftJoin(incidentCategories, eq(incidentCategories.id, incidents.categoryId))
      .leftJoin(orgUnits, eq(orgUnits.id, incidents.orgUnitId));
  }

  private async shaped(tx: Transaction, row: Awaited<ReturnType<IncidentAiSources['select']>>[number], withPeople = true): Promise<IncidentForAi> {
    let people: string[] = [];
    if (withPeople) {
      // Those who acted on it, never its reporter: neither the report, nor
      // anything a named reporter did on it (their comments' timeline
      // entries included), nor a comment written as the reporter. So
      // `people` is the same whether the report was named or anonymous
      // (security review 21). Every user's name is removed anyway.
      const reporter = sql`(select ${incidents.reportedBy} from ${incidents} where ${incidents.id} = ${row.id})`;
      const actors = await tx
        .selectDistinct({ id: incidentEvents.actorId })
        .from(incidentEvents)
        .where(and(eq(incidentEvents.incidentId, row.id), ne(incidentEvents.kind, 'reported'), sql`${incidentEvents.actorId} is distinct from ${reporter}`));
      const authors = await tx
        .selectDistinct({ id: incidentComments.authorId })
        .from(incidentComments)
        .where(
          and(eq(incidentComments.incidentId, row.id), eq(incidentComments.byReporter, false), sql`${incidentComments.authorId} is distinct from ${reporter}`),
        );
      const ids = [
        ...new Set(
          [row.assignedTo, row.triagedBy, row.closedBy, row.closureRequestedBy, ...actors.map((a) => a.id), ...authors.map((a) => a.id)].filter(
            (x): x is string => typeof x === 'string',
          ),
        ),
      ];
      if (ids.length > 0) {
        const named = await tx.select({ name: users.name }).from(users).where(inArray(users.id, ids));
        people = named.flatMap((u) => Object.values(u.name).filter((n): n is string => typeof n === 'string'));
      }
    }
    return {
      id: row.id,
      reference: row.reference,
      type: row.type,
      status: row.status,
      harmLevel: row.harmLevel,
      categoryId: row.categoryId,
      category: { code: row.categoryCode ?? 'other', name: row.categoryName ?? { en: 'Other' } },
      orgUnitId: row.orgUnitId,
      ownerUnitId: row.ownerUnitId,
      place: row.place ?? { en: '' },
      occurredAt: row.occurredAt,
      reportedAt: row.reportedAt,
      description: row.description,
      immediateAction: row.immediateAction,
      needsMedicalDecision: row.needsMedicalDecision,
      people,
    };
  }
}
