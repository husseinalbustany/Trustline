import { and, count, inArray, ne, sql, type SQL } from 'drizzle-orm';
import type { Transaction } from '../database/client.js';
import { actions } from '../database/schema.js';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import type { AuthContext } from '../identity/auth.service.js';
import { covers, reachOf } from '../identity/scope.js';
import { MEASURE_DEFINITIONS, tenthPercent } from '../reports/measures.js';

/**
 * The business's measure "Overdue corrective actions: under 10% of open
 * actions", as `reports/measures.ts` defines it (`actions.overdue`): its
 * code, target and direction are read from there, so that the dashboard
 * tile and the reports mean the same number. The month-end snapshot and
 * the Reports API's series are the reports module's to take
 * (`taken: false` until they are built).
 */
export const ACTIONS_OVERDUE = MEASURE_DEFINITIONS['actions.overdue'];

/**
 * The actions of sources other than risks and assessments (an incident, an
 * investigation, a committee meeting, none) a reader counts in the measure.
 * With the actions module: those of a unit their `actions.manage` covers,
 * as the tracker reads them. Without it (quality review 7), the source's
 * own reach: an incident's where they view or triage incidents, an
 * investigation's where they read investigations, a committee's when they
 * read every committee. A condition on a unit (`unit`: the action's) and,
 * without the module, on its source type (`source`).
 */
export function otherActionsWithin(auth: AuthContext, unit: SQL | AnyPgColumn, source?: SQL | AnyPgColumn): SQL {
  const modules = auth.tenant.modules as string[];
  const within = (reach: 'all' | string[]) =>
    reach === 'all' ? sql`true` : reach.length === 0 ? sql`false` : sql`${unit} in (${sql.join(reach.map((id) => sql`${id}::uuid`), sql`, `)})`;
  if (modules.includes('actions')) return within(reachOf(auth, ['actions.manage']));
  if (!source) return sql`false`;
  const parts: SQL[] = [];
  if (modules.includes('incidents')) parts.push(sql`(${source}::text = 'incident' and ${within(reachOf(auth, ['incidents.view', 'incidents.triage']))})`);
  if (modules.includes('investigations')) parts.push(sql`(${source}::text = 'investigation' and ${within(reachOf(auth, ['investigations.view', 'investigations.manage']))})`);
  if (covers(auth, 'committees.view', null) || covers(auth, 'committees.manage', null)) parts.push(sql`${source}::text = 'committee'`);
  return parts.length === 0 ? sql`false` : sql`(${sql.join(parts, sql` or `)})`;
}

/** The same actions, as a condition on `actions`. */
export const otherSourceActions = (auth: AuthContext) =>
  sql`(${actions.sourceType} not in ('risk', 'assessment') and ${otherActionsWithin(auth, actions.orgUnitId, actions.sourceType)})`;

/**
 * Open actions (open or in progress) past their due day as of `today`, as
 * a share of open actions, to a tenth of a percent as the document
 * measures are, over those `within` picks (what the reader may see); and
 * beside it, how many of them have had their due day moved.
 */
export async function overdueActions(tx: Transaction, today: string, within: SQL) {
  const open = and(inArray(actions.status, ['open', 'in_progress']), within);
  const [row] = await tx
    .select({
      of: count(),
      overdue: sql<number>`count(*) filter (where ${actions.dueOn} < ${today})`.mapWith(Number),
      moved: sql<number>`count(*) filter (where ${ne(actions.dueOn, actions.originalDueOn)})`.mapWith(Number),
      // Against the first due days, which nobody moves (decision Q1).
      overdueFirst: sql<number>`count(*) filter (where ${actions.originalDueOn} < ${today})`.mapWith(Number),
    })
    .from(actions)
    .where(open);
  return {
    code: ACTIONS_OVERDUE.code,
    count: row.overdue,
    of: row.of,
    percent: tenthPercent(row.overdue, row.of),
    target: ACTIONS_OVERDUE.target,
    dueDaysMoved: row.moved,
    againstFirstDue: { count: row.overdueFirst, percent: tenthPercent(row.overdueFirst, row.of) },
  };
}
