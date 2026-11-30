import { sql, type SQL } from 'drizzle-orm';
import type { Transaction } from '../database/client.js';
import { shiftDay } from '../i18n/time-zones.js';
import { subtreesOf, tenthPercent, type MeasureValue, type UnitScope } from './measures.js';

/** The measure from the figures, with its supporting counts. */
export function trainingMeasures(f: TrainingFigures): Record<'training.compliance', MeasureValue> {
  return {
    'training.compliance': {
      value: tenthPercent(f.compliant, f.counted),
      numerator: f.compliant,
      denominator: f.counted,
      details: { overdue: f.overdue, expired: f.expired, expiring: f.expiring },
      provisional: false,
    },
  };
}

/**
 * Training compliance (docs/specs/training.md, "Compliance" and "Measures
 * and reports"; quality review 5, T4), defined once for the measure, its
 * snapshots, the dashboard, the committee pack and the compliance lists.
 *
 * Judged per person and course, on a day (`on`: the month's last day, or
 * today) as the records stood at a moment (`at`), from the insert-only
 * history: assignments, their events, records and voids.
 *
 * - **Asked:** a person active at `at` who had an assignment of the course
 *   made by a **mandatory** requirement in force at `at`, not withdrawn by
 *   then (completed ones count: they are how a person comes to hold it).
 * - **Compliant:** they held a record of it that counted on `on`: completed
 *   by then, not voided by `at`, not expired on `on`, and of no version
 *   before one published with "retraining needed" by `at`.
 * - **Expired:** not compliant, though they had held a record of it: lapsed
 *   mandatory training is non-compliant at once (decision Q2), whatever
 *   the due day of the course asked again.
 * - **Overdue:** not compliant, never held one, and an assignment open at
 *   `at` was past its due day (as it stood then) on `on`.
 * - **Not yet due:** neither; left out of the figure, as a new joiner
 *   within their days is (the spec's recommendation, as for
 *   acknowledgements).
 * - **Expiring:** compliant, with the record that counts ending within 60
 *   days of `on`.
 *
 * The share is compliant / (compliant + expired + overdue). A person counts
 * under their unit (and the units above it).
 */
export type TrainingState = 'compliant' | 'expiring' | 'expired' | 'overdue' | 'not_yet_due';

export const EXPIRING_DAYS = 60;

export type TrainingFigures = {
  /** Compliant, expired and overdue: the people and courses the figure is over. */
  counted: number;
  compliant: number;
  expired: number;
  overdue: number;
  /** Of the compliant, ending within 60 days. */
  expiring: number;
};

const emptyTraining = (): TrainingFigures => ({ counted: 0, compliant: 0, expired: 0, overdue: 0, expiring: 0 });

/** A record (aliased `r`) that counted on `on`, as things stood at `at`. */
const countsAt = (on: string, at: Date) => sql`(
  r.completed_on <= ${on}::date and r.created_at < ${at.toISOString()}::timestamptz
  and not exists (select from training_record_voids x where x.record_id = r.id and x.voided_at < ${at.toISOString()}::timestamptz)
  and (r.expires_on is null or r.expires_on >= ${on}::date)
  and not exists (
    select from training_course_versions later, training_course_versions own
    where own.id = r.version_id and later.course_id = r.course_id and later.version > own.version
      and later.retraining_needed and later.published_at < ${at.toISOString()}::timestamptz))`;

/**
 * One row per person and course asked, with its state on `on`: the pairs
 * and their judgement, as a query to select from (`judged`), with the
 * person's unit. `where`: a condition on the person (`u`) and the course
 * (`c`), such as a reader's reach.
 */
export function judgedPairs(input: { on: string; at: Date; where?: SQL }) {
  const at = sql`${input.at.toISOString()}::timestamptz`;
  const on = sql`${input.on}::date`;
  // The person active at `at`: their status then, from the trail.
  const personActive = sql`(u.created_at < ${at} and u.kind = 'staff' and coalesce(
      (select a.changes -> 'status' ->> 'to' from audit_log a
        where a.entity_type = 'user' and a.entity_id = u.id and a.action = 'user_updated'
          and a.changes ? 'status' and a.occurred_at < ${at} order by a.occurred_at desc limit 1),
      (select a.changes -> 'status' ->> 'from' from audit_log a
        where a.entity_type = 'user' and a.entity_id = u.id and a.action = 'user_updated'
          and a.changes ? 'status' and a.occurred_at >= ${at} order by a.occurred_at asc limit 1),
      u.status::text) = 'active')`;
  // An assignment's due day as it stood at `at`: the last event that set it.
  const dueAt = sql`coalesce((select e.to_value::date from training_assignment_events e
      where e.assignment_id = o.id and e.kind in ('assigned', 'reason_added', 'due_changed') and e.at < ${at}
        and e.to_value ~ '^\\d{4}-\\d{2}-\\d{2}$'
      order by e.at desc, e.id desc limit 1), o.original_due_on)`;
  // A mandatory requirement in force at `at`.
  const inForce = sql`q.kind = 'mandatory' and q.created_at < ${at} and (q.ended_at is null or q.ended_at >= ${at})`;
  return sql`
    req_units (requirement_id, unit_id) as (
      select q.id, q.org_unit_id from training_requirements q where ${inForce} and q.org_unit_id is not null
      union
      select t.requirement_id, o.id from org_units o join req_units t on o.parent_id = t.unit_id
    ),
    pairs as (
      -- Asked by a mandatory requirement and not withdrawn by then.
      select a.user_id, a.course_id
      from training_assignments a
      join training_requirements q on q.id = a.requirement_id and ${inForce}
      join users u on u.id = a.user_id
      join training_courses c on c.id = a.course_id
      where a.assigned_at < ${at} and (a.withdrawn_at is null or a.withdrawn_at >= ${at})
        and ${personActive}
        ${input.where ? sql`and ${input.where}` : sql``}
      union
      -- Or covered by one, never asked: those who held a record that
      -- counted already (the check asks no one who does). By their unit
      -- and job roles as they are now.
      select u.id, q.course_id
      from training_requirements q
      join training_courses c on c.id = q.course_id
      join users u on (q.org_unit_id is null or exists (select from req_units t where t.requirement_id = q.id and t.unit_id = u.org_unit_id))
        and (q.job_role_id is null or exists (
          select from user_job_roles j where j.user_id = u.id and j.job_role_id = q.job_role_id and j.until_at is null))
      where ${inForce} and ${personActive}
        and exists (select from training_records r where r.user_id = u.id and r.course_id = q.course_id and r.created_at < ${at})
        ${input.where ? sql`and ${input.where}` : sql``}
    ),
    judged as (
      select p.user_id, p.course_id, u.org_unit_id as unit,
        (select max(r.expires_on) from training_records r
          where r.user_id = p.user_id and r.course_id = p.course_id and ${countsAt(input.on, input.at)}) as counts_until,
        exists (select from training_records r
          where r.user_id = p.user_id and r.course_id = p.course_id and ${countsAt(input.on, input.at)}) as compliant,
        exists (select from training_records r
          where r.user_id = p.user_id and r.course_id = p.course_id and r.completed_on <= ${on} and r.created_at < ${at}
            and not exists (select from training_record_voids x where x.record_id = r.id and x.voided_at < ${at})) as trained,
        (select min(${dueAt}) from training_assignments o
          where o.user_id = p.user_id and o.course_id = p.course_id and o.assigned_at < ${at}
            and (o.completed_at is null or o.completed_at >= ${at}) and (o.withdrawn_at is null or o.withdrawn_at >= ${at})) as due_on
      from pairs p join users u on u.id = p.user_id
    ),
    states as (
      select j.*,
        case
          when j.compliant and j.counts_until is not null and j.counts_until <= ${shiftDay(input.on, EXPIRING_DAYS)}::date then 'expiring'
          when j.compliant then 'compliant'
          when j.trained then 'expired'
          when j.due_on is not null and j.due_on < ${on} then 'overdue'
          else 'not_yet_due'
        end as state
      from judged j
    )`;
}

/**
 * The figures, for the organization (`units: null`) or each unit asked for
 * with the units beneath it.
 */
export async function trainingFigures(
  tx: Transaction,
  input: UnitScope & { on: string; at: Date; where?: SQL },
): Promise<Map<string, TrainingFigures>> {
  const out = new Map<string, TrainingFigures>();
  const keys = input.units === null ? [null] : input.units;
  for (const k of keys) out.set(k ?? '', emptyTraining());
  if (input.units !== null && input.units.length === 0) return out;
  // `treeOf`'s subtrees, as one more CTE beside the recursive ones.
  const tree =
    input.units === null
      ? sql`with recursive`
      : input.structure
        ? sql`with recursive tree (ancestor, unit) as (
            select (e ->> 0)::uuid, (e ->> 1)::uuid
            from jsonb_array_elements(${JSON.stringify(subtreesOf(input.units, input.structure))}::jsonb) e),`
        : sql`with recursive tree (ancestor, unit) as (
            select u.id, u.id from org_units u where u.id = any(array[${sql.join(input.units.map((id) => sql`${id}`), sql`, `)}]::uuid[])
            union
            select t.ancestor, u.id from tree t join org_units u on u.parent_id = t.unit),`;
  const join = input.units === null ? sql`` : sql`join tree t on t.unit = s.unit`;
  const unit = input.units === null ? sql`null::uuid` : sql`t.ancestor`;
  const { rows } = await tx.execute<{ unit: string | null; compliant: number; expiring: number; expired: number; overdue: number }>(sql`
    ${tree} ${judgedPairs(input)}
    select ${unit} as unit,
      (count(*) filter (where s.state in ('compliant', 'expiring')))::int as compliant,
      (count(*) filter (where s.state = 'expiring'))::int as expiring,
      (count(*) filter (where s.state = 'expired'))::int as expired,
      (count(*) filter (where s.state = 'overdue'))::int as overdue
    from states s ${join}
    group by 1`);
  for (const r of rows) {
    out.set(r.unit ?? '', {
      counted: r.compliant + r.expired + r.overdue,
      compliant: r.compliant,
      expiring: r.expiring,
      expired: r.expired,
      overdue: r.overdue,
    });
  }
  return out;
}
