import { sql, type SQL } from 'drizzle-orm';
import type { Transaction } from '../database/client.js';
import { actions, riskAssessments, riskCategories, risks } from '../database/schema.js';
import { treeOf, type UnitScope } from './measures.js';

/**
 * The risk measures (docs/specs/risk-management.md, "Measures and
 * reports"), worked out for the organization or each unit and what lies
 * beneath, as the other modules' are in `measures.ts`. The unit basis is the
 * risk's unit (an action counts under its risk's unit): a risk of the whole
 * organization counts in the organization's row only.
 *
 * `at` null: the records as they stand (the live figure, the dashboard, a
 * snapshot taken on time). A moment: as they stood then, from their
 * history, which is insert-only (ratings, reviews, timelines, acceptances,
 * actions' timelines):
 * - a risk's status: its last created, taken on, not taken, closed or
 *   reopened entry before it (none: it did not exist yet);
 * - its unit and category: its last change of either before it, else what
 *   the first change after it changed from, else what it has now;
 * - its current and target bands: its last rating of that kind, or a new
 *   version of the matrix that moved it, before it;
 * - its next review: the last one set before it (at creation, a review, a
 *   rating, taking it on, reopening, a new matrix version);
 * - its treatment: the last change before it, "accept" from an acceptance
 *   made after that; an acceptance in force: made before it, not lapsed;
 * - an action's status and due day: its last entries before it;
 * - the tolerance: its category's tolerance now (a change of tolerance is
 *   not rewritten into past months).
 */
export type RiskFigures = {
  open: number;
  pastReview: number;
  notAddressed: number;
  byBand: Record<string, number>;
  byCategory: Record<string, number>;
  /** The heat map of current ratings: `likelihood:impact` → count. */
  cells: Record<string, number>;
  actionsOpen: number;
  actionsOverdue: number;
  /** Open actions past their first due day, which nobody moves (decision Q1). */
  actionsOverdueFirst: number;
  /** Due days moved in the period. */
  dueDaysMoved: number;
  /** In the period: risks opened, closed and escalated; acceptances made and lapsed; actions completed, and by their due day. */
  opened: number;
  closed: number;
  escalated: number;
  acceptancesMade: number;
  acceptancesLapsed: number;
  actionsCompleted: number;
  actionsCompletedOnTime: number;
};

const empty = (): RiskFigures => ({
  open: 0,
  pastReview: 0,
  notAddressed: 0,
  byBand: {},
  byCategory: {},
  cells: {},
  actionsOpen: 0,
  actionsOverdue: 0,
  actionsOverdueFirst: 0,
  dueDaysMoved: 0,
  opened: 0,
  closed: 0,
  escalated: 0,
  acceptancesMade: 0,
  acceptancesLapsed: 0,
  actionsCompleted: 0,
  actionsCompletedOnTime: 0,
});

/** A change recorded in a risk's timeline before (`< at`) or from (`>= at`) a moment, of one detail. */
const lastChange = (field: string, at: Date) => sql`(select e.details -> ${field} from risk_events e
  where e.risk_id = ${risks.id} and e.kind = 'updated' and e.details ? ${field} and e.occurred_at < ${at}
  order by e.occurred_at desc, e.id desc limit 1)`;
const firstChangeAfter = (field: string, at: Date) => sql`(select e.details -> ${field} from risk_events e
  where e.risk_id = ${risks.id} and e.kind = 'updated' and e.details ? ${field} and e.occurred_at >= ${at}
  order by e.occurred_at asc, e.id asc limit 1)`;
/** A column as it stood at `at`, from its changes (a jsonb `{ from, to }`). */
const asItStood = (field: string, column: SQL, at: Date, type: string) => sql`(case
  when ${lastChange(field, at)} is not null then (${lastChange(field, at)} ->> 'to')::${sql.raw(type)}
  when ${firstChangeAfter(field, at)} is not null then (${firstChangeAfter(field, at)} ->> 'from')::${sql.raw(type)}
  else ${column} end)`;

/** A rating copy's band at `at`: its last rating, or a new matrix version moving it. */
const bandAt = (kind: 'current' | 'target', at: Date) => sql`(select x.band from (
    select rr.band_code::text as band, rr.rated_at as moment, rr.id::text as tie from risk_ratings rr
    where rr.risk_id = ${risks.id} and rr.kind = ${kind} and rr.rated_at < ${at}
    union all
    select e.details -> 'bands' -> ${kind} ->> 'to', e.occurred_at, e.id::text from risk_events e
    where e.risk_id = ${risks.id} and e.kind = 'rebanded' and e.details -> 'bands' ? ${kind} and e.occurred_at < ${at}
  ) x order by x.moment desc, x.tie desc limit 1)::risk_band`;

/** One row per risk, with what the measures need, as it stands or stood at `at`. */
function riskRows(at: Date | null, where?: SQL) {
  if (!at) {
    return sql`select ${risks.id} as id, ${risks.orgUnitId} as unit, ${risks.categoryId} as category,
        ${risks.status}::text as status, ${risks.currentBand} as current_band, ${risks.targetBand} as target_band,
        ${risks.currentLikelihood} as likelihood, ${risks.currentImpact} as impact,
        ${riskCategories.toleranceBand} as tolerance, ${risks.treatment}::text as treatment,
        (${risks.acceptanceId} is not null) as accepted, ${risks.nextReviewOn} as next_review,
        (select count(*) from ${actions} a where a.risk_id = ${risks.id} and a.status in ('open', 'in_progress'))::int as open_actions
      from ${risks} join ${riskCategories} on ${riskCategories.id} = ${risks.categoryId}
      ${where ? sql`where ${where}` : sql``}`;
  }
  const status = sql`(select case e.kind when 'created' then e.details ->> 'status' when 'proposal_accepted' then 'open'
      when 'proposal_rejected' then 'rejected' when 'closed' then 'closed' when 'reopened' then 'open' end
    from risk_events e where e.risk_id = ${risks.id}
      and e.kind in ('created', 'proposal_accepted', 'proposal_rejected', 'closed', 'reopened') and e.occurred_at < ${at}
    order by e.occurred_at desc, e.id desc limit 1)`;
  const category = asItStood('categoryId', sql`${risks.categoryId}`, at, 'uuid');
  const lastTreatment = sql`(select e.details -> 'treatment' from risk_events e
    where e.risk_id = ${risks.id} and e.kind in ('updated', 'reviewed') and e.details ? 'treatment' and e.occurred_at < ${at}
    order by e.occurred_at desc, e.id desc limit 1)`;
  const lastTreatmentAt = sql`(select e.occurred_at from risk_events e
    where e.risk_id = ${risks.id} and e.kind in ('updated', 'reviewed') and e.details ? 'treatment' and e.occurred_at < ${at}
    order by e.occurred_at desc, e.id desc limit 1)`;
  const acceptedAfter = sql`exists (select from risk_acceptances a where a.risk_id = ${risks.id}
    and a.status in ('accepted', 'lapsed') and a.decided_at < ${at}
    and a.decided_at > coalesce(${lastTreatmentAt}, '-infinity'::timestamptz))`;
  const created = sql`(select a.changes from audit_log a where a.entity_type = 'risk' and a.entity_id = ${risks.id} and a.action = 'risk_created' limit 1)`;
  const treatment = sql`(case when ${acceptedAfter} then 'accept'
    when ${lastTreatment} is not null then ${lastTreatment} ->> 'to'
    else coalesce(${created} ->> 'treatment', ${risks.treatment}::text) end)`;
  const nextReview = sql`coalesce((select (e.details ->> 'nextReviewOn')::date from risk_events e
    where e.risk_id = ${risks.id} and e.details ? 'nextReviewOn' and e.occurred_at < ${at}
    order by e.occurred_at desc, e.id desc limit 1), (${created} ->> 'nextReviewOn')::date)`;
  const current = sql`(select rr.likelihood || ':' || rr.impact from risk_ratings rr
    where rr.risk_id = ${risks.id} and rr.kind = 'current' and rr.rated_at < ${at}
    order by rr.rated_at desc, rr.id desc limit 1)`;
  const actionStatus = sql`(select case e.kind when 'created' then 'open' when 'updated' then e.details -> 'status' ->> 'to'
      when 'completed' then 'completed' when 'verified' then 'verified' when 'cancelled' then 'cancelled' when 'reopened' then 'open' end
    from action_events e where e.action_id = a.id and e.occurred_at < ${at}
      and (e.kind <> 'updated' or e.details ? 'status')
      and e.kind in ('created', 'updated', 'completed', 'verified', 'cancelled', 'reopened')
    order by e.occurred_at desc, e.id desc limit 1)`;
  return sql`select ${risks.id} as id, ${asItStood('orgUnitId', sql`${risks.orgUnitId}`, at, 'uuid')} as unit,
      ${category} as category, ${status} as status,
      ${bandAt('current', at)} as current_band, ${bandAt('target', at)} as target_band,
      split_part(${current}, ':', 1)::int as likelihood, split_part(${current}, ':', 2)::int as impact,
      (select c.tolerance_band from risk_categories c where c.id = ${category}) as tolerance,
      ${treatment} as treatment,
      exists (select from risk_acceptances a where a.risk_id = ${risks.id} and a.status in ('accepted', 'lapsed')
        and a.decided_at < ${at} and (a.lapsed_at is null or a.lapsed_at >= ${at})) as accepted,
      ${nextReview} as next_review,
      (select count(*) from ${actions} a where a.risk_id = ${risks.id}
        and ${actionStatus} in ('open', 'in_progress'))::int as open_actions
    from ${risks}
    ${where ? sql`where ${where}` : sql``}`;
}

/** One row per action on a risk: its risk, whether open and overdue on `day`, as it stands or stood at `at`. */
function actionRows(at: Date | null, day: string) {
  if (!at) {
    return sql`select a.id, a.risk_id, a.assessment_id, a.org_unit_id, a.source_type, a.status in ('open', 'in_progress') as open,
        (a.status in ('open', 'in_progress') and a.due_on < ${day}::date) as overdue,
        (a.status in ('open', 'in_progress') and a.original_due_on < ${day}::date) as overdue_first
      from ${actions} a`;
  }
  const status = sql`(select case e.kind when 'created' then 'open' when 'updated' then e.details -> 'status' ->> 'to'
      when 'completed' then 'completed' when 'verified' then 'verified' when 'cancelled' then 'cancelled' when 'reopened' then 'open' end
    from action_events e where e.action_id = a.id and e.occurred_at < ${at}
      and (e.kind <> 'updated' or e.details ? 'status')
      and e.kind in ('created', 'updated', 'completed', 'verified', 'cancelled', 'reopened')
    order by e.occurred_at desc, e.id desc limit 1)`;
  const due = sql`coalesce(
    (select (e.details ->> 'to')::date from action_events e where e.action_id = a.id and e.kind = 'due_changed' and e.occurred_at < ${at}
      order by e.occurred_at desc, e.id desc limit 1),
    (select (e.details ->> 'from')::date from action_events e where e.action_id = a.id and e.kind = 'due_changed' and e.occurred_at >= ${at}
      order by e.occurred_at asc, e.id asc limit 1),
    a.due_on)`;
  return sql`select a.id, a.risk_id, a.assessment_id, a.org_unit_id, a.source_type, ${status} in ('open', 'in_progress') as open,
      (${status} in ('open', 'in_progress') and ${due} < ${day}::date) as overdue,
      (${status} in ('open', 'in_progress') and a.original_due_on < ${day}::date) as overdue_first
    from ${actions} a`;
}

/**
 * The risk measures' figures for the organization or each unit: open risks
 * and those past their review on `day` (exclusive: what stands before it),
 * those above tolerance and not addressed, the open actions on them and
 * those overdue on `day`; and, over the period [from, until), what
 * happened. `at`: as at that moment from history; null: as the records
 * stand. `where`: the risks counted (a caller's visibility, for the live
 * figures).
 */
export async function riskFigures(
  tx: Transaction,
  input: UnitScope & {
    day: string;
    at: Date | null;
    from: Date;
    until: Date;
    where?: SQL;
    /** The assessments whose actions count, with `where` (their reader's); all without it. */
    assessmentWhere?: SQL;
    /**
     * The actions of the other sources (an incident, an investigation, a
     * committee meeting, none) that count, with `where`, as a condition on
     * `a_unit` (the action's unit); all without it.
     */
    otherActionsWhere?: SQL;
  },
): Promise<Map<string, RiskFigures>> {
  const out = new Map<string, RiskFigures>();
  const keys = input.units === null ? [null] : input.units;
  for (const k of keys) out.set(k ?? '', empty());
  if (input.units !== null && input.units.length === 0) return out;
  const tree = input.units === null ? sql`with` : sql`${treeOf(input)},`;
  const join = input.units === null ? sql`` : sql`join tree t on t.unit = rk.unit`;
  // An action counts under its risk's unit, or its assessment's (step 10);
  // an action of any other source under its own (actions.md: the measure
  // counts every action).
  const actionJoin = sql`left join rk on rk.id = a_risk left join ${riskAssessments} on ${riskAssessments.id} = a_assessment
    ${input.units === null ? sql`` : sql`join tree t on t.unit = case a_source when 'risk' then rk.unit when 'assessment' then ${riskAssessments.orgUnitId} else a_unit end`}`;
  const actionCounted = sql`(rk.id is not null or (${riskAssessments.id} is not null${
    input.where ? (input.assessmentWhere ? sql` and ${input.assessmentWhere}` : sql` and false`) : sql``
  }) or (a_source not in ('risk', 'assessment')${
    input.where ? (input.otherActionsWhere ? sql` and ${input.otherActionsWhere}` : sql` and false`) : sql``
  }))`;
  const unit = input.units === null ? sql`null::uuid` : sql`t.ancestor`;
  const ctes = sql`${tree} rk as (${riskRows(input.at, input.where)})`;
  // And proposals rated High or Extreme, not yet decided on (quality
  // review 4, R2; definition version 2).
  const notAddressed = sql`((rk.status = 'open' and rk.current_band > rk.tolerance and not (rk.accepted
    or (rk.treatment = 'reduce' and rk.target_band <= rk.tolerance and rk.open_actions > 0)))
    or (rk.status = 'proposed' and rk.current_band in ('high', 'extreme')))`;
  const { rows } = await tx.execute<{ unit: string | null; open: number; past: number; not_addressed: number }>(sql`${ctes}
    select ${unit} as unit,
      (count(*) filter (where rk.status = 'open'))::int as open,
      (count(*) filter (where rk.status = 'open' and rk.next_review < ${input.day}::date))::int as past,
      (count(*) filter (where ${notAddressed}))::int as not_addressed
    from rk ${join} group by 1`);
  for (const r of rows) Object.assign(out.get(r.unit ?? '')!, { open: r.open, pastReview: r.past, notAddressed: r.not_addressed });
  for (const [dimension, column] of [
    ['byBand', sql`rk.current_band::text`],
    ['byCategory', sql`rk.category::text`],
    ['cells', sql`rk.likelihood || ':' || rk.impact`],
  ] as const) {
    const { rows: split } = await tx.execute<{ unit: string | null; value: string | null; n: number }>(sql`${ctes}
      select ${unit} as unit, ${column} as value, count(*)::int as n
      from rk ${join} where rk.status = 'open' group by 1, 2`);
    for (const r of split) if (r.value !== null) out.get(r.unit ?? '')![dimension][r.value] = r.n;
  }
  const { rows: acts } = await tx.execute<{ unit: string | null; open: number; overdue: number; overdue_first: number }>(sql`${ctes},
    ak as (${actionRows(input.at, input.day)})
    select ${unit} as unit, (count(*) filter (where ak.open))::int as open, (count(*) filter (where ak.overdue))::int as overdue,
      (count(*) filter (where ak.overdue_first))::int as overdue_first
    from (select ak.*, ak.risk_id as a_risk, ak.assessment_id as a_assessment, ak.org_unit_id as a_unit, ak.source_type::text as a_source from ak) ak ${actionJoin}
    where ${actionCounted} group by 1`);
  for (const r of acts) Object.assign(out.get(r.unit ?? '')!, { actionsOpen: r.open, actionsOverdue: r.overdue, actionsOverdueFirst: r.overdue_first });
  // What happened in the period, under the risk's unit at its end.
  const { rows: events } = await tx.execute<{ unit: string | null; opened: number; closed: number; escalated: number }>(sql`${ctes}
    select ${unit} as unit,
      (count(*) filter (where e.kind = 'proposal_accepted' or (e.kind = 'created' and e.details ->> 'status' = 'open') or e.kind = 'reopened'))::int as opened,
      (count(*) filter (where e.kind = 'closed'))::int as closed,
      (count(*) filter (where e.kind = 'escalated'))::int as escalated
    from risk_events e join rk on rk.id = e.risk_id ${join}
    where e.occurred_at >= ${input.from} and e.occurred_at < ${input.until}
    group by 1`);
  for (const r of events) Object.assign(out.get(r.unit ?? '')!, { opened: r.opened, closed: r.closed, escalated: r.escalated });
  const { rows: accepted } = await tx.execute<{ unit: string | null; made: number; lapsed: number }>(sql`${ctes}
    select ${unit} as unit,
      (count(*) filter (where a.status in ('accepted', 'lapsed') and a.decided_at >= ${input.from} and a.decided_at < ${input.until}))::int as made,
      (count(*) filter (where a.status = 'lapsed' and a.lapsed_at >= ${input.from} and a.lapsed_at < ${input.until}))::int as lapsed
    from risk_acceptances a join rk on rk.id = a.risk_id ${join}
    group by 1`);
  for (const r of accepted) Object.assign(out.get(r.unit ?? '')!, { acceptancesMade: r.made, acceptancesLapsed: r.lapsed });
  const { rows: done } = await tx.execute<{ unit: string | null; moved: number; completed: number; on_time: number }>(sql`${ctes}
    select ${unit} as unit,
      (count(*) filter (where e.kind = 'due_changed'))::int as moved,
      (count(*) filter (where e.kind = 'completed'))::int as completed,
      (count(*) filter (where e.kind = 'completed' and (e.details ->> 'onTime')::boolean))::int as on_time
    from action_events e join (select a.id, a.risk_id as a_risk, a.assessment_id as a_assessment, a.org_unit_id as a_unit, a.source_type::text as a_source from ${actions} a) a on a.id = e.action_id ${actionJoin}
    where e.occurred_at >= ${input.from} and e.occurred_at < ${input.until} and ${actionCounted}
    group by 1`);
  for (const r of done) {
    Object.assign(out.get(r.unit ?? '')!, { dueDaysMoved: r.moved, actionsCompleted: r.completed, actionsCompletedOnTime: r.on_time });
  }
  return out;
}
