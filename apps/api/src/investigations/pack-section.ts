import { sql, type SQL } from 'drizzle-orm';
import type { Transaction } from '../database/client.js';
import { startOfDay } from '../i18n/time-zones.js';
import { nextMonth } from '../reports/snapshots.service.js';

type Reach = 'all' | string[];

/** A unit column within a reach: null (the whole organization) only with a reach over all of it. */
const inReach = (reach: Reach, column: SQL) =>
  reach === 'all'
    ? sql`true`
    : reach.length === 0
      ? sql`false`
      : sql`${column} = any(array[${sql.join(reach.map((id) => sql`${id}`), sql`, `)}]::uuid[])`;

/** The unit and everything beneath it. */
const below = (unitId: string, column: SQL) => sql`${column} in (
  with recursive t (id) as (select ${unitId}::uuid union select o.id from org_units o join t on o.parent_id = t.id)
  select id from t)`;

/**
 * The committee pack's "Investigations" section
 * (docs/specs/investigations.md, "Later": the pack section), a plain
 * function the packs service calls, as the committee's actions are:
 *
 * - the investigations opened in the month, approved in it (and whether by
 *   their due day), and overdue at its end (open or in review, past the
 *   due day), by reference;
 * - the sentinel events flagged by the month's end without an approved
 *   investigation covering them then: the incident's reference, its
 *   deadline (flag plus `sentinelDays`), and the investigation under way, if
 *   any.
 *
 * Counts and references only: never a title, a text or a name. Within the
 * preparer's reach (`reach`: `investigations.view` or `.manage`; for the
 * sentinel events, `incidentReach` too: `incidents.view` or `.triage`); the
 * scope is the organization (`unitId` null) or a unit and what lies beneath
 * it. As the records stand when it is drafted; the month's events by their
 * moment on the client's calendar.
 */
export async function investigationsPackSection(
  tx: Transaction,
  input: { month: string; zone: string; unitId: string | null; reach: Reach; incidentReach: Reach; sentinelDays: number },
) {
  const from = startOfDay(input.month, input.zone);
  const until = startOfDay(nextMonth(input.month), input.zone);
  const untilDay = nextMonth(input.month);
  const inv = sql`${inReach(input.reach, sql`i.org_unit_id`)} ${input.unitId ? sql`and ${below(input.unitId, sql`i.org_unit_id`)}` : sql``}`;
  const { rows } = await tx.execute<{ reference: string; opened: boolean; approved: boolean; on_time: boolean; overdue: boolean; due_on: string; sentinel: boolean }>(sql`
    select i.reference,
      (i.opened_at >= ${from} and i.opened_at < ${until}) as opened,
      (i.approved_at >= ${from} and i.approved_at < ${until}) as approved,
      coalesce((i.approved_at at time zone ${input.zone})::date <= least(i.due_on, coalesce(i.sentinel_due_on, i.due_on)), false) as on_time,
      (i.opened_at < ${until} and (i.cancelled_at is null or i.cancelled_at >= ${until})
        and (i.approved_at is null or i.approved_at >= ${until}) and least(i.due_on, coalesce(i.sentinel_due_on, i.due_on)) < ${untilDay}::date) as overdue,
      least(i.due_on, coalesce(i.sentinel_due_on, i.due_on))::text as due_on, i.sentinel
    from investigations i
    where ${inv} and i.opened_at < ${until}
    order by i.reference`);
  const opened = rows.filter((r) => r.opened).map((r) => ({ reference: r.reference, sentinel: r.sentinel }));
  const approved = rows.filter((r) => r.approved).map((r) => ({ reference: r.reference, onTime: r.on_time }));
  const overdue = rows.filter((r) => r.overdue).map((r) => ({ reference: r.reference, dueOn: r.due_on, sentinel: r.sentinel }));

  const inc = sql`${inReach(input.reach, sql`n.org_unit_id`)} and ${inReach(input.incidentReach, sql`n.org_unit_id`)} ${input.unitId ? sql`and ${below(input.unitId, sql`n.org_unit_id`)}` : sql``}`;
  const flagged = sql`n.reported_at`;
  const { rows: sentinel } = await tx.execute<{ reference: string; deadline: string; investigation: string | null }>(sql`
    select n.reference,
      ((${flagged} at time zone ${input.zone})::date + ${input.sentinelDays}::int)::text as deadline,
      -- The investigation under way at the month's end, if any.
      (select v.reference from investigation_incidents l join investigations v on v.id = l.investigation_id
        where l.incident_id = n.id and l.unlinked_at is null and v.opened_at < ${until}
          and (v.cancelled_at is null or v.cancelled_at >= ${until}) order by v.opened_at desc limit 1) as investigation
    from incidents n
    where n.sentinel_flagged and ${flagged} < ${until} and n.status::text not in ('rejected', 'duplicate') and ${inc}
      and not exists (
        select from investigation_incidents l join investigations v on v.id = l.investigation_id
        where l.incident_id = n.id and l.unlinked_at is null and v.approved_at < ${until})
    order by 2, n.reference`);
  return {
    opened: { count: opened.length, list: opened },
    approved: { count: approved.length, onTime: approved.filter((a) => a.onTime).length, list: approved },
    overdue: { count: overdue.length, list: overdue },
    sentinelWithoutApproved: {
      count: sentinel.length,
      list: sentinel.map((s) => ({
        reference: s.reference,
        deadline: s.deadline,
        pastDeadline: s.deadline < untilDay,
        investigation: s.investigation ? { reference: s.investigation } : null,
      })),
    },
  };
}
