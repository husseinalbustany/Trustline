import { sql, type SQL } from 'drizzle-orm';
import type { Transaction } from '../../database/client.js';

/** How many of the overdue actions the section lists, oldest due first. */
export const OVERDUE_LISTED = 20;

const SOURCES = ['risk', 'assessment', 'incident', 'investigation', 'committee', 'standalone', 'control_check'] as const;

/**
 * The "Actions" section of a committee pack (docs/specs/actions.md, "The
 * measure"; reports-and-measures.md, "Committee packs"): every source's
 * actions of the pack's scope (by the action's own unit, and the units
 * beneath it), counts only, and the references of the overdue ones:
 *
 * - by source: open at the month's end (open or in progress), overdue then,
 *   completed in the month, checked in the month (effective, not effective),
 *   open ones that are weaker;
 * - the due days moved in the month, and the completed actions whose
 *   required effectiveness check is still to do;
 * - the overdue actions, oldest due first, by reference, its source's kind
 *   and its due day: never a title, a note or a name.
 *
 * As the records stand when it is drafted; the month's events by their
 * moment.
 */
export async function actionsPackSection(
  tx: Transaction,
  input: { from: Date; until: Date; untilDay: string; unitId: string | null; subtree: (unitId: string) => SQL },
) {
  const scope = input.unitId ? sql`a.org_unit_id in ${input.subtree(input.unitId)}` : sql`true`;
  const open = sql`a.status in ('open', 'in_progress')`;
  const { rows } = await tx.execute<{
    source: string;
    open: number;
    overdue: number;
    weaker: number;
    completed: number;
    effective: number;
    not_effective: number;
  }>(sql`
    select a.source_type::text as source,
      (count(*) filter (where ${open}))::int as open,
      (count(*) filter (where ${open} and a.due_on < ${input.untilDay}::date))::int as overdue,
      (count(*) filter (where ${open} and a.strength = 'weaker'))::int as weaker,
      (count(*) filter (where exists (select from action_events e where e.action_id = a.id and e.kind = 'completed'
        and e.occurred_at >= ${input.from} and e.occurred_at < ${input.until})))::int as completed,
      (count(*) filter (where a.effectiveness = 'effective' and a.verified_at >= ${input.from} and a.verified_at < ${input.until}))::int as effective,
      (count(*) filter (where a.effectiveness = 'not_effective' and a.verified_at >= ${input.from} and a.verified_at < ${input.until}))::int as not_effective
    from actions a where ${scope}
    group by 1`);
  const { rows: moved } = await tx.execute<{ n: number }>(sql`
    select count(*)::int as n from action_events e join actions a on a.id = e.action_id
    where e.kind = 'due_changed' and e.occurred_at >= ${input.from} and e.occurred_at < ${input.until} and ${scope}`);
  const { rows: checks } = await tx.execute<{ n: number }>(sql`
    select count(*)::int as n from actions a where a.status = 'completed' and a.check_required and ${scope}`);
  const { rows: overdue } = await tx.execute<{ reference: string; source: string; due_on: string }>(sql`
    select a.reference, a.source_type::text as source, a.due_on::text as due_on from actions a
    where ${open} and a.due_on < ${input.untilDay}::date and ${scope}
    order by a.due_on, a.reference limit ${OVERDUE_LISTED}`);
  const bySource = SOURCES.map((source) => {
    const r = rows.find((x) => x.source === source);
    return {
      source,
      open: r?.open ?? 0,
      overdue: r?.overdue ?? 0,
      weaker: r?.weaker ?? 0,
      completed: r?.completed ?? 0,
      verifiedEffective: r?.effective ?? 0,
      verifiedNotEffective: r?.not_effective ?? 0,
    };
  }).filter((s) => s.open + s.completed + s.verifiedEffective + s.verifiedNotEffective > 0);
  const total = bySource.reduce(
    (t, s) => ({
      open: t.open + s.open,
      overdue: t.overdue + s.overdue,
      weaker: t.weaker + s.weaker,
      completed: t.completed + s.completed,
      verifiedEffective: t.verifiedEffective + s.verifiedEffective,
      verifiedNotEffective: t.verifiedNotEffective + s.verifiedNotEffective,
    }),
    { open: 0, overdue: 0, weaker: 0, completed: 0, verifiedEffective: 0, verifiedNotEffective: 0 },
  );
  return {
    bySource,
    total: { ...total, overduePercent: total.open === 0 ? null : Math.round((1000 * total.overdue) / total.open) / 10 },
    dueDaysMoved: moved[0]?.n ?? 0,
    checksToDo: checks[0]?.n ?? 0,
    overdue: overdue.map((o) => ({ reference: o.reference, source: o.source, dueOn: o.due_on })),
    overdueMore: Math.max(0, total.overdue - overdue.length),
  };
}
