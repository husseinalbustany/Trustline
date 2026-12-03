import { sql } from 'drizzle-orm';
import type { Transaction } from '../database/client.js';
import { dayOf } from '../i18n/time-zones.js';
import { tenthPercent, treeOf, type MeasureValue, type UnitScope } from './measures.js';

/**
 * The investigation measures (docs/specs/investigations.md, "Measures"),
 * defined once for the Reports page, the month-end snapshots and the
 * committee pack. Worked out from the timestamps the investigations keep
 * (opened, approved, cancelled), so a month taken late counts as things
 * stood at its end. The due day is the one an investigation has now (a
 * moved one keeps its reason: `investigation_due_changes`).
 *
 * - **Completed on time** (`investigations.on_time`): of the investigations
 *   approved in the month, and those whose due day fell in it (and had
 *   passed by `until`) without being approved by then, the share approved
 *   on or before their due day, on the client's calendar. Cancelled ones
 *   are left out. Counted under the investigation's unit.
 * - **Overdue** (`investigations.overdue`): at `until`, investigations
 *   opened, neither approved nor cancelled, and past their due day: none.
 * - **Sentinel events investigated in time** (`investigations.sentinel_on_time`):
 *   of the incidents flagged sentinel whose deadline (the flag's day plus
 *   the client's `sentinelDays`) fell in the month and had passed, the
 *   share covered by an investigation approved by that deadline. Counted
 *   where the incident happened.
 */
export type InvestigationFigures = {
  measured: number;
  onTime: number;
  approved: number;
  overdue: number;
  open: number;
  sentinelDue: number;
  sentinelOnTime: number;
};

const empty = (): InvestigationFigures => ({ measured: 0, onTime: 0, approved: 0, overdue: 0, open: 0, sentinelDue: 0, sentinelOnTime: 0 });

export function investigationMeasures(
  f: InvestigationFigures,
): Record<'investigations.on_time' | 'investigations.overdue' | 'investigations.sentinel_on_time', MeasureValue> {
  return {
    'investigations.on_time': {
      value: tenthPercent(f.onTime, f.measured),
      numerator: f.onTime,
      denominator: f.measured,
      details: { approved: f.approved, late: f.measured - f.onTime },
      provisional: false,
    },
    'investigations.overdue': {
      value: f.overdue,
      numerator: f.overdue,
      denominator: f.open,
      details: {},
      provisional: false,
    },
    'investigations.sentinel_on_time': {
      value: tenthPercent(f.sentinelOnTime, f.sentinelDue),
      numerator: f.sentinelOnTime,
      denominator: f.sentinelDue,
      details: {},
      provisional: false,
    },
  };
}

/**
 * The figures over [from, until), for the organization (`units: null`) or
 * each unit asked for with the units beneath it. `zone`: the client's;
 * `sentinelDays`: its setting.
 */
export async function investigationFigures(
  tx: Transaction,
  input: UnitScope & { from: Date; until: Date; zone: string; sentinelDays: number },
): Promise<Map<string, InvestigationFigures>> {
  const out = new Map<string, InvestigationFigures>();
  const keys = input.units === null ? [null] : input.units;
  for (const k of keys) out.set(k ?? '', empty());
  if (input.units !== null && input.units.length === 0) return out;
  const scope = input.units === null ? sql`` : treeOf(input);
  const unit = input.units === null ? sql`null::uuid` : sql`t.ancestor`;
  const from = sql`${input.from.toISOString()}::timestamptz`;
  const until = sql`${input.until.toISOString()}::timestamptz`;
  const fromDay = sql`${dayOf(input.from, input.zone)}::date`;
  const untilDay = sql`${dayOf(input.until, input.zone)}::date`;
  const local = (column: string) => sql`(${sql.raw(column)} at time zone ${input.zone})::date`;

  const invFrom = input.units === null ? sql`from investigations i` : sql`from investigations i join tree t on t.unit = i.org_unit_id`;
  const live = sql`(i.opened_at < ${until} and (i.cancelled_at is null or i.cancelled_at >= ${until}))`;
  const approvedIn = sql`(i.approved_at >= ${from} and i.approved_at < ${until})`;
  const notApproved = sql`(i.approved_at is null or i.approved_at >= ${until})`;
  const measured = sql`(${live} and (${approvedIn} or (${notApproved} and least(i.due_on, coalesce(i.sentinel_due_on, i.due_on)) >= ${fromDay} and least(i.due_on, coalesce(i.sentinel_due_on, i.due_on)) < ${untilDay})))`;
  const { rows } = await tx.execute<{ unit: string | null; measured: number; on_time: number; approved: number; overdue: number; open: number }>(sql`${scope}
    select ${unit} as unit,
      (count(*) filter (where ${measured}))::int as measured,
      (count(*) filter (where ${measured} and ${approvedIn} and ${local('i.approved_at')} <= least(i.due_on, coalesce(i.sentinel_due_on, i.due_on))))::int as on_time,
      (count(*) filter (where ${live} and ${approvedIn}))::int as approved,
      (count(*) filter (where ${live} and ${notApproved} and least(i.due_on, coalesce(i.sentinel_due_on, i.due_on)) < ${untilDay}))::int as overdue,
      (count(*) filter (where ${live} and ${notApproved}))::int as open
    ${invFrom}
    group by 1`);
  for (const r of rows) {
    Object.assign(out.get(r.unit ?? '')!, { measured: r.measured, onTime: r.on_time, approved: r.approved, overdue: r.overdue, open: r.open });
  }

  const incFrom = input.units === null ? sql`from incidents n` : sql`from incidents n join tree t on t.unit = n.org_unit_id`;
  const deadline = sql`((n.reported_at at time zone ${input.zone})::date + ${input.sentinelDays}::int)`;
  const { rows: sentinel } = await tx.execute<{ unit: string | null; due: number; on_time: number }>(sql`${scope}
    select ${unit} as unit,
      count(*)::int as due,
      (count(*) filter (where exists (
        select from investigation_incidents l join investigations v on v.id = l.investigation_id
        where l.incident_id = n.id and l.unlinked_at is null
          and v.approved_at < ${until} and (v.approved_at at time zone ${input.zone})::date <= ${deadline})))::int as on_time
    ${incFrom}
    where n.sentinel_flagged and n.status::text <> 'duplicate' and ${deadline} >= ${fromDay} and ${deadline} < ${untilDay}
    group by 1`);
  for (const r of sentinel) Object.assign(out.get(r.unit ?? '')!, { sentinelDue: r.due, sentinelOnTime: r.on_time });
  return out;
}
