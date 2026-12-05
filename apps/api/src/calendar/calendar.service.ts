import { Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, isNotNull, ne, sql, type AnyColumn } from 'drizzle-orm';
import { REVIEW_OVERDUE_DAYS } from '../compliance/compliance-check.service.js';
import { ComplianceService } from '../compliance/compliance.service.js';
import { actions, controlCheckOccurrences, controlChecks, inventoryCrypto, providers, risks, trainingAssignments, trainingCourses } from '../database/schema.js';
import { TenantDb } from '../database/tenant-db.service.js';
import type { AuthContext } from '../identity/auth.service.js';
import { pickText, type Locale, type Localized } from '../i18n/locales.js';
import { dayOf } from '../i18n/time-zones.js';
import { readsInventory } from '../inventory/inventory.controller.js';
import { readsRegister } from '../providers/providers.controller.js';
import { riskViewerOf, visible } from '../risks/visibility.js';
import type { ModuleCode } from '../subscriptions/modules.js';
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
const BUILT: Partial<Record<CalendarKind, ModuleCode>> = {
  control_check: 'compliance',
  action: 'actions',
  provider_review: 'providers',
  provider_aoc: 'providers',
  inventory_expiry: 'inventory',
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
  ) {}

  /** Actions are a source of every module (the tracker decides by source); the others need their module. */
  private wants(auth: AuthContext, ask: Ask, kind: CalendarKind) {
    const module = BUILT[kind];
    if (!module) return false;
    if (ask.types && !ask.types.includes(kind)) return false;
    return kind === 'action' || (auth.tenant.modules as string[]).includes(module);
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
          .limit(limit);
        for (const r of open) {
          items.push({ kind: 'control_check', id: r.id, date: r.date, title: title(r.title), reference: r.reference, state: state(r.date), mine: r.performerId === me, path: `/compliance/checks/${r.checkId}` });
        }
        const toSign = await tx
          .select({ id: controlCheckOccurrences.id, checkId: controlChecks.id, reference: controlChecks.reference, title: controlChecks.title, date: reviewDue, reviewerId: controlChecks.reviewerId })
          .from(controlCheckOccurrences)
          .innerJoin(controlChecks, eq(controlChecks.id, controlCheckOccurrences.checkId))
          .where(and(reads, eq(controlCheckOccurrences.status, 'performed'), sql`${reviewDue} between ${ask.from}::text and ${ask.to}::text`, mineOnly ? eq(controlChecks.reviewerId, me) : undefined))
          .limit(limit);
        for (const r of toSign) {
          items.push({ kind: 'control_check', id: r.id, date: r.date, title: title(r.title), reference: r.reference, state: state(r.date), mine: r.reviewerId === me, path: `/compliance/checks/${r.checkId}` });
        }
      }

      if (this.wants(auth, ask, 'action')) {
        // The tracker's own rule: who reads an action, by its source's module.
        const rows = await tx
          .select({ id: actions.id, reference: actions.reference, title: actions.title, date: actions.dueOn, ownerId: actions.ownerId })
          .from(actions)
          .where(and(await this.tracker.reachOf(tx, auth), inArray(actions.status, ['open', 'in_progress']), within(actions.dueOn), mineOnly ? eq(actions.ownerId, me) : undefined))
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
          .limit(limit);
        for (const r of rows) {
          items.push({ kind: 'risk_review', id: r.id, date: r.date!, title: title(r.title), reference: r.reference, state: state(r.date!), mine: r.ownerId === me, path: `/risks/${r.id}` });
        }
      }

      const providerKinds = (['provider_review', 'provider_aoc'] as const).filter((k) => this.wants(auth, ask, k));
      if (providerKinds.length > 0) {
        // The register's readers, or a provider's owner (ProvidersService.get).
        const reads = readsRegister(auth) && !mineOnly ? undefined : eq(providers.ownerId, me);
        const rows = await tx
          .select({ id: providers.id, reference: providers.reference, title: providers.name, review: providers.nextReviewOn, aoc: providers.aocExpiresOn, ownerId: providers.ownerId })
          .from(providers)
          .where(and(reads, ne(providers.status, 'ended')))
          .orderBy(asc(providers.reference))
          .limit(limit);
        for (const r of rows) {
          for (const kind of providerKinds) {
            const date = kind === 'provider_review' ? r.review : r.aoc;
            if (!date || date < ask.from || date > ask.to) continue;
            items.push({ kind, id: r.id, date, title: title(r.title), reference: r.reference, state: state(date), mine: r.ownerId === me, path: `/providers/${r.id}` });
          }
        }
      }

      if (this.wants(auth, ask, 'inventory_expiry') && readsInventory(auth)) {
        const rows = await tx
          .select({ id: inventoryCrypto.id, reference: inventoryCrypto.reference, title: inventoryCrypto.name, date: inventoryCrypto.endsOn, ownerId: inventoryCrypto.ownerId })
          .from(inventoryCrypto)
          .where(and(eq(inventoryCrypto.active, true), isNotNull(inventoryCrypto.endsOn), within(inventoryCrypto.endsOn), mineOnly ? eq(inventoryCrypto.ownerId, me) : undefined))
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
          .limit(limit);
        for (const r of rows) {
          items.push({ kind: 'training_due', id: r.id, date: r.date, title: title(r.title), reference: r.reference, state: state(r.date), mine: true, path: `/training/courses/${r.courseId}` });
        }
      }

      items.sort((a, b) => (a.date === b.date ? (a.kind === b.kind ? a.title.localeCompare(b.title) : a.kind.localeCompare(b.kind)) : a.date < b.date ? -1 : 1));
      return { from: ask.from, to: ask.to, today, items: items.slice(0, CALENDAR_MOST), truncated: items.length > CALENDAR_MOST };
    });
  }
}

/** The longest range one request may ask for, in days (calendar contract). */
export const CALENDAR_MAX_DAYS = 62;
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
