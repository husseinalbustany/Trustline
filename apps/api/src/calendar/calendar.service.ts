import { Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, isNotNull, isNull, ne, sql, type AnyColumn } from 'drizzle-orm';
import { REVIEW_OVERDUE_DAYS } from '../compliance/compliance-check.service.js';
import { clock, committeeFields, rolesHeld, standingOf } from '../committees/access.js';
import { ComplianceService } from '../compliance/compliance.service.js';
import { ApprovalEngine } from '../approvals/approval-engine.service.js';
import { actions, committeeMeetings, committees, controlCheckOccurrences, controlChecks, investigations, trainingSessions, documentAcknowledgements, documents, documentVersions, inventoryCrypto, providers, risks, trainingAssignments, trainingCourses } from '../database/schema.js';
import { TenantDb } from '../database/tenant-db.service.js';
import type { AuthContext } from '../identity/auth.service.js';
import { pickText, type Locale, type Localized } from '../i18n/locales.js';
import { dayOf } from '../i18n/time-zones.js';
import { readsInventory } from '../inventory/visibility.js';
import { fullSight, viewerOf as documentViewerOf, visible as documentVisible } from '../policies/visibility.js';
import { readsRegister } from '../providers/visibility.js';
import { riskViewerOf, visible } from '../risks/visibility.js';
import type { ModuleKey } from '../subscriptions/modules.js';
import { InvestigationsService } from '../investigations/investigations.service.js';
import { TrainingSessionsService } from '../training/sessions.service.js';
import { ActionTrackerService } from '../tracker/tracker.service.js';

/** Every kind the calendar knows (calendar contract). */
export const CALENDAR_KINDS = [
  'control_check',
  'policy_review',
  'policy_acknowledgement',
  'action',
  'provider_review',
  'provider_aoc',
  'inventory_expiry',
  'committee_meeting',
  'training_session',
  'training_due',
  'investigation_deadline',
  'risk_review',
] as const;
export type CalendarKind = (typeof CALENDAR_KINDS)[number];

/**
 * The kinds built so far, each with the module it belongs to. The others are
 * accepted in `types` and answered with nothing, until their module's own
 * read rule can be reused here.
 */
const BUILT: Partial<Record<CalendarKind, ModuleKey>> = {
  control_check: 'compliance',
  policy_review: 'policies',
  policy_acknowledgement: 'policies',
  action: 'actions',
  provider_review: 'providers',
  provider_aoc: 'providers',
  inventory_expiry: 'inventory',
  committee_meeting: 'core',
  training_session: 'training',
  investigation_deadline: 'investigations',
  training_due: 'training',
  risk_review: 'risks',
};

export const CALENDAR_MOST = 1000;

export type CalendarItem = {
  kind: CalendarKind;
  id: string;
  date: string;
  time?: string;
  title: string;
  reference?: string;
  state: 'due' | 'overdue' | 'done' | 'scheduled';
  mine: boolean;
  path: string;
};

type Ask = { from: string; to: string; scope: 'mine' | 'all'; types: CalendarKind[] | null; locale: Locale };

/**
 * The calendar (calendar contract): every upcoming and overdue date the
 * caller may see, across modules, read-only. Each kind only for a client with
 * its module, and only through that module's own read rule, the same the
 * module's screens and the PCI evidence view use, never a weaker one; `mine`
 * narrows it further to what the caller has a part in. Not audited: a read.
 */
@Injectable()
export class CalendarService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly compliance: ComplianceService,
    private readonly tracker: ActionTrackerService,
    private readonly approvals: ApprovalEngine,
    private readonly sessions: TrainingSessionsService,
    private readonly investigations: InvestigationsService,
  ) {}

  /** Actions are a source of every module (the tracker decides by source); the others need their module. */
  private wants(auth: AuthContext, ask: Ask, kind: CalendarKind) {
    const module = BUILT[kind];
    if (!module) return false;
    if (ask.types && !ask.types.includes(kind)) return false;
    return kind === 'action' || module === 'core' || (auth.tenant.modules as string[]).includes(module);
  }

  list(auth: AuthContext, ask: Ask) {
    const today = dayOf(new Date(), auth.tenant.timeZone);
    const title = (t: Localized | null) => pickText(t, ask.locale, auth.tenant.defaultLocale);
    const state = (date: string) => (date < today ? ('overdue' as const) : ('due' as const));
    const me = auth.user.id;
    const mineOnly = ask.scope === 'mine';
    const within = (column: AnyColumn) => sql`${column} between ${ask.from}::date and ${ask.to}::date`;
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const items: CalendarItem[] = [];
      const limit = CALENDAR_MOST + 1;

      if (this.wants(auth, ask, 'control_check')) {
        // Not yet performed: due on its day, the performer's. Performed and
        // waiting for the signature: due REVIEW_OVERDUE_DAYS after, the reviewer's.
        const reads = this.compliance.readsOccurrence(auth, controlCheckOccurrences.id);
        const reviewDue = sql<string>`((${controlCheckOccurrences.performedAt} at time zone ${auth.tenant.timeZone})::date + ${REVIEW_OVERDUE_DAYS}::int)::text`;
        const open = await tx
          .select({ id: controlCheckOccurrences.id, checkId: controlChecks.id, reference: controlChecks.reference, title: controlChecks.title, date: controlCheckOccurrences.dueOn, performerId: controlChecks.performerId })
          .from(controlCheckOccurrences)
          .innerJoin(controlChecks, eq(controlChecks.id, controlCheckOccurrences.checkId))
          .where(and(reads, eq(controlCheckOccurrences.status, 'open'), within(controlCheckOccurrences.dueOn), mineOnly ? eq(controlChecks.performerId, me) : undefined))
          .orderBy(asc(controlCheckOccurrences.dueOn))
          .limit(limit);
        for (const r of open) {
          items.push({ kind: 'control_check', id: r.id, date: r.date, title: title(r.title), reference: r.reference, state: state(r.date), mine: r.performerId === me, path: `/compliance/checks/${r.checkId}` });
        }
        const toSign = await tx
          .select({ id: controlCheckOccurrences.id, checkId: controlChecks.id, reference: controlChecks.reference, title: controlChecks.title, date: reviewDue, reviewerId: controlChecks.reviewerId })
          .from(controlCheckOccurrences)
          .innerJoin(controlChecks, eq(controlChecks.id, controlCheckOccurrences.checkId))
          .where(and(reads, eq(controlCheckOccurrences.status, 'performed'), sql`${reviewDue} between ${ask.from}::text and ${ask.to}::text`, mineOnly ? eq(controlChecks.reviewerId, me) : undefined))
          .orderBy(asc(reviewDue))
          .limit(limit);
        for (const r of toSign) {
          items.push({ kind: 'control_check', id: r.id, date: r.date, title: title(r.title), reference: r.reference, state: state(r.date), mine: r.reviewerId === me, path: `/compliance/checks/${r.checkId}` });
        }
      }

      const policyKinds = (['policy_review', 'policy_acknowledgement'] as const).filter((k) => this.wants(auth, ask, k));
      if (policyKinds.length > 0) {
        // The policies module's own rule (policies/visibility.ts).
        const viewer = await documentViewerOf(tx, auth, this.approvals);
        if (policyKinds.includes('policy_review')) {
          // An active document's next review: whoever sees the document; mine, its owner's.
          const rows = await tx
            .select({ id: documents.id, reference: documents.number, title: documents.title, date: documents.nextReviewOn, ownerId: documents.ownerId })
            .from(documents)
            .where(and(documentVisible(viewer, this.approvals), eq(documents.status, 'active'), isNotNull(documents.nextReviewOn), within(documents.nextReviewOn), mineOnly ? eq(documents.ownerId, me) : undefined))
            .orderBy(asc(documents.nextReviewOn))
            .limit(limit);
          for (const r of rows) {
            items.push({ kind: 'policy_review', id: r.id, date: r.date!, title: title(r.title), reference: r.reference, state: state(r.date!), mine: r.ownerId === me, path: `/policies/${r.id}` });
          }
        }
        if (policyKinds.includes('policy_acknowledgement')) {
          // Mine: the caller's own acknowledgement still to give, of a document they see.
          // All: also each round's due date, with the acknowledgement figures: full sight only.
          const own = await tx
            .select({ id: documents.id, reference: documents.number, title: documents.title, date: documentAcknowledgements.dueOn })
            .from(documentAcknowledgements)
            .innerJoin(documentVersions, eq(documentVersions.id, documentAcknowledgements.versionId))
            .innerJoin(documents, eq(documents.id, documentVersions.documentId))
            .where(and(eq(documentAcknowledgements.userId, me), isNull(documentAcknowledgements.acknowledgedAt), documentVisible(viewer, this.approvals), within(documentAcknowledgements.dueOn)))
            .orderBy(asc(documentAcknowledgements.dueOn))
            .limit(limit);
          const seen = new Map<string, CalendarItem>();
          for (const r of own) {
            const item: CalendarItem = { kind: 'policy_acknowledgement', id: r.id, date: r.date, title: title(r.title), reference: r.reference, state: state(r.date), mine: true, path: `/policies/${r.id}` };
            seen.set(`${r.id}:${r.date}`, item);
            items.push(item);
          }
          if (!mineOnly) {
            const rounds = await tx
              .selectDistinct({ id: documents.id, reference: documents.number, title: documents.title, date: documentAcknowledgements.dueOn })
              .from(documentAcknowledgements)
              .innerJoin(documentVersions, eq(documentVersions.id, documentAcknowledgements.versionId))
              .innerJoin(documents, eq(documents.id, documentVersions.documentId))
              .where(and(fullSight(viewer), isNull(documentAcknowledgements.acknowledgedAt), within(documentAcknowledgements.dueOn)))
              .orderBy(asc(documentAcknowledgements.dueOn))
              .limit(limit);
            for (const r of rounds) {
              // One item a round: to the figures, still the caller's own if they have yet to acknowledge.
              const mineToo = seen.get(`${r.id}:${r.date}`);
              if (mineToo) {
                mineToo.path = `/policies/${r.id}/acknowledgements`;
                continue;
              }
              items.push({ kind: 'policy_acknowledgement', id: r.id, date: r.date, title: title(r.title), reference: r.reference, state: state(r.date), mine: false, path: `/policies/${r.id}/acknowledgements` });
            }
          }
        }
      }

      if (this.wants(auth, ask, 'committee_meeting')) {
        // The committees module's own rule (committees/access.ts): each committee's standing.
        // A meeting has a day and, when one was given, a time of day on the client's clock.
        const held = await rolesHeld(tx, me);
        const standing = new Map((await tx.select(committeeFields).from(committees)).map((c) => [c.id, standingOf(auth, c, held)]));
        const readable = [...standing].filter(([, s]) => s.reads && (!mineOnly || s.member)).map(([id]) => id);
        if (readable.length > 0) {
          const rows = await tx
            .select({ id: committeeMeetings.id, committeeId: committeeMeetings.committeeId, reference: committeeMeetings.reference, title: committees.name, date: committeeMeetings.meetingOn, time: clock(committeeMeetings.startsAtTime), status: committeeMeetings.status })
            .from(committeeMeetings)
            .innerJoin(committees, eq(committees.id, committeeMeetings.committeeId))
            .where(and(inArray(committeeMeetings.committeeId, readable), ne(committeeMeetings.status, 'cancelled'), within(committeeMeetings.meetingOn)))
            .orderBy(asc(committeeMeetings.meetingOn))
            .limit(limit);
          for (const r of rows) {
            const done = r.status === 'awaiting_signature' || r.status === 'signed';
            items.push({ kind: 'committee_meeting', id: r.id, date: r.date, ...(r.time && { time: r.time }), title: title(r.title), reference: r.reference, state: done ? 'done' : 'scheduled', mine: standing.get(r.committeeId)!.member, path: `/committees/meetings/${r.id}` });
          }
        }
      }

      if (this.wants(auth, ask, 'training_session')) {
        // The training module's own rule (TrainingSessionsService): the list's.
        const zone = auth.tenant.timeZone;
        const day = sql<string>`((${trainingSessions.startsAt} at time zone ${zone})::date)::text`;
        const theirs = this.sessions.mineCondition(auth);
        const rows = await tx
          .select({
            id: trainingSessions.id,
            reference: trainingCourses.code,
            title: trainingCourses.name,
            date: day,
            time: sql<string>`to_char(${trainingSessions.startsAt} at time zone ${zone}, 'HH24:MI')`,
            status: trainingSessions.status,
            mine: sql<boolean>`coalesce(${theirs}, false)`,
          })
          .from(trainingSessions)
          .innerJoin(trainingCourses, eq(trainingCourses.id, trainingSessions.courseId))
          .where(and(mineOnly ? theirs : this.sessions.readerCondition(auth), ne(trainingSessions.status, 'cancelled'), sql`${day} between ${ask.from}::text and ${ask.to}::text`))
          .orderBy(asc(trainingSessions.startsAt))
          .limit(limit);
        for (const r of rows) {
          items.push({ kind: 'training_session', id: r.id, date: r.date, time: r.time, title: title(r.title), reference: r.reference, state: r.status === 'held' ? 'done' : 'scheduled', mine: r.mine, path: `/training/sessions/${r.id}` });
        }
      }

      if (this.wants(auth, ask, 'investigation_deadline')) {
        // The investigations module's own rule (InvestigationsService), and its own
        // deadline: the earlier of the due day and a sentinel event's.
        const due = sql<string>`(least(${investigations.dueOn}, coalesce(${investigations.sentinelDueOn}, ${investigations.dueOn})))::text`;
        const team = this.investigations.teamCondition(auth);
        const rows = await tx
          .select({ id: investigations.id, reference: investigations.reference, title: investigations.title, date: due, mine: sql<boolean>`coalesce(${team}, false)` })
          .from(investigations)
          .where(and(mineOnly ? team : this.investigations.readerCondition(auth), inArray(investigations.status, ['open', 'in_review']), sql`${due} between ${ask.from}::text and ${ask.to}::text`))
          .orderBy(asc(due))
          .limit(limit);
        for (const r of rows) {
          items.push({ kind: 'investigation_deadline', id: r.id, date: r.date, title: title(r.title), reference: r.reference, state: state(r.date), mine: r.mine, path: `/investigations/${r.id}` });
        }
      }

      if (this.wants(auth, ask, 'action')) {
        // The tracker's own rule: who reads an action, by its source's module;
        // without the actions module, only the caller's own (the tracker's "mine").
        const ownOnly = mineOnly || !(auth.tenant.modules as string[]).includes('actions');
        const rows = await tx
          .select({ id: actions.id, reference: actions.reference, title: actions.title, date: actions.dueOn, ownerId: actions.ownerId })
          .from(actions)
          .where(and(await this.tracker.reachOf(tx, auth), inArray(actions.status, ['open', 'in_progress']), within(actions.dueOn), ownOnly ? eq(actions.ownerId, me) : undefined))
          .orderBy(asc(actions.dueOn))
          .limit(limit);
        for (const r of rows) {
          items.push({ kind: 'action', id: r.id, date: r.date, title: title(r.title), reference: r.reference, state: state(r.date), mine: r.ownerId === me, path: `/actions/${r.id}` });
        }
      }

      if (this.wants(auth, ask, 'risk_review')) {
        const viewer = await riskViewerOf(tx, auth);
        const rows = await tx
          .select({ id: risks.id, reference: risks.reference, title: risks.title, date: risks.nextReviewOn, ownerId: risks.ownerId })
          .from(risks)
          .where(and(visible(viewer), eq(risks.status, 'open'), isNotNull(risks.nextReviewOn), within(risks.nextReviewOn), mineOnly ? eq(risks.ownerId, me) : undefined))
          .orderBy(asc(risks.nextReviewOn))
          .limit(limit);
        for (const r of rows) {
          items.push({ kind: 'risk_review', id: r.id, date: r.date!, title: title(r.title), reference: r.reference, state: state(r.date!), mine: r.ownerId === me, path: `/risks/${r.id}` });
        }
      }

      const providerKinds = (['provider_review', 'provider_aoc'] as const).filter((k) => this.wants(auth, ask, k));
      if (providerKinds.length > 0) {
        // The register's readers, or a provider's owner (ProvidersService.get).
        const reads = readsRegister(auth) && !mineOnly ? undefined : eq(providers.ownerId, me);
        for (const kind of providerKinds) {
          const column = kind === 'provider_review' ? providers.nextReviewOn : providers.aocExpiresOn;
          const rows = await tx
            .select({ id: providers.id, reference: providers.reference, title: providers.name, date: column, ownerId: providers.ownerId })
            .from(providers)
            .where(and(reads, ne(providers.status, 'ended'), isNotNull(column), within(column)))
            .orderBy(asc(column))
            .limit(limit);
          for (const r of rows) {
            items.push({ kind, id: r.id, date: r.date!, title: title(r.title), reference: r.reference, state: state(r.date!), mine: r.ownerId === me, path: `/providers/${r.id}` });
          }
        }
      }

      if (this.wants(auth, ask, 'inventory_expiry') && readsInventory(auth)) {
        const rows = await tx
          .select({ id: inventoryCrypto.id, reference: inventoryCrypto.reference, title: inventoryCrypto.name, date: inventoryCrypto.endsOn, ownerId: inventoryCrypto.ownerId })
          .from(inventoryCrypto)
          .where(and(eq(inventoryCrypto.active, true), isNotNull(inventoryCrypto.endsOn), within(inventoryCrypto.endsOn), mineOnly ? eq(inventoryCrypto.ownerId, me) : undefined))
          .orderBy(asc(inventoryCrypto.endsOn))
          .limit(limit);
        for (const r of rows) {
          items.push({ kind: 'inventory_expiry', id: r.id, date: r.date!, title: title(r.title), reference: r.reference, state: state(r.date!), mine: r.ownerId === me, path: `/inventory/crypto/${r.id}` });
        }
      }

      if (this.wants(auth, ask, 'training_due')) {
        // The caller's own assignments only, in either scope (contract).
        const rows = await tx
          .select({ id: trainingAssignments.id, courseId: trainingCourses.id, reference: trainingCourses.code, title: trainingCourses.name, date: trainingAssignments.dueOn })
          .from(trainingAssignments)
          .innerJoin(trainingCourses, eq(trainingCourses.id, trainingAssignments.courseId))
          .where(and(eq(trainingAssignments.userId, me), eq(trainingAssignments.status, 'open'), within(trainingAssignments.dueOn)))
          .orderBy(asc(trainingAssignments.dueOn))
          .limit(limit);
        for (const r of rows) {
          items.push({ kind: 'training_due', id: r.id, date: r.date, title: title(r.title), reference: r.reference, state: state(r.date), mine: true, path: `/training/courses/${r.courseId}` });
        }
      }

      return { from: ask.from, to: ask.to, today, ...settle(items) };
    });
  }
}

/** Every kind's items in one list: by date, then kind, then title; at most CALENDAR_MOST, and whether any were left out. */
export function settle(items: CalendarItem[]) {
  const sorted = [...items].sort((a, b) => (a.date === b.date ? (a.kind === b.kind ? a.title.localeCompare(b.title) : a.kind.localeCompare(b.kind)) : a.date < b.date ? -1 : 1));
  return { items: sorted.slice(0, CALENDAR_MOST), truncated: sorted.length > CALENDAR_MOST };
}

/** The longest range one request may ask for, in days (calendar contract). */
export const CALENDAR_MAX_DAYS = 62;
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
