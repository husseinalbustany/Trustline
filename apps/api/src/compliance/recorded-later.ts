import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import type { Transaction } from '../database/client.js';
import { controlCheckOccurrences, moduleStarts } from '../database/schema.js';
import { dayOf, shiftDay } from '../i18n/time-zones.js';

/**
 * Checks recorded later (docs/specs/compliance-calendar.md, decision 12): a
 * check performed before the client used the calendar, with the record kept
 * elsewhere, is brought in with its true day and shown as recorded later.
 * It is for bringing in the past, as the import of documents approved
 * before Trustline is (policies/import-window.ts), never for backdating a
 * check that was late once the calendar was in use:
 *
 * - only an occurrence due before the day the compliance module was first
 *   switched on for the client (`module_starts`), performed before it too;
 * - only within the 90 days from that day, counting the first.
 *
 * With no recorded start, nothing can be recorded later (fails closed).
 */
export const RECORD_LATER_DAYS = 90;

export type RecordLaterWindow = {
  /** The day the compliance module was first switched on: the calendar's first day. */
  startedOn: string;
  /** The last day a check may be recorded later. */
  closesOn: string;
  /** The latest day a check recorded later may have been performed on. */
  latestPerformedOn: string;
  open: boolean;
};

export async function recordLaterWindowOf(tx: Transaction, tenant: { id: string; timeZone: string }, now = new Date()): Promise<RecordLaterWindow> {
  const today = dayOf(now, tenant.timeZone);
  const [start] = await tx
    .select({ startedOn: moduleStarts.startedOn })
    .from(moduleStarts)
    .where(and(eq(moduleStarts.tenantId, tenant.id), eq(moduleStarts.module, 'compliance')));
  const startedOn = start?.startedOn ?? today;
  const closesOn = shiftDay(startedOn, RECORD_LATER_DAYS - 1);
  return { startedOn, closesOn, latestPerformedOn: shiftDay(startedOn, -1), open: !!start && today <= closesOn };
}

/** The day an occurrence was performed: the day given for one recorded later, else the day it was recorded, on the client's calendar. */
export function performedDayOf(o: { performedOn: string | null; performedAt: Date | null }, timeZone: string): string | null {
  if (o.performedOn) return o.performedOn;
  return o.performedAt ? dayOf(o.performedAt, timeZone) : null;
}

type Performed = { dueOn: string; scheduledOn: string; result: string | null; performedOn: string | null; performedAt: Date | null; recordedLate: boolean };

/** What every view of a performed occurrence shows of when it was scheduled, done and recorded. */
export function performance(o: Performed, timeZone: string) {
  const performedOn = performedDayOf(o, timeZone);
  return {
    // The day it was first due; `dueOn` differs when its due day was moved.
    scheduledOn: o.scheduledOn,
    moved: o.dueOn !== o.scheduledOn,
    performedOn,
    recordedAt: o.performedAt,
    recordedOn: o.performedAt ? dayOf(o.performedAt, timeZone) : null,
    recordedLate: o.recordedLate,
    // By the day it was performed, recorded later or not, against the day it
    // was scheduled (decision 13). Null until performed, and for a result
    // "not done", which is never on time (security review, M2).
    onTime: performedOn === null || o.result === 'not_done' ? null : performedOn <= o.scheduledOn,
  };
}

/**
 * The latest performed occurrence of each of these checks (performed or
 * signed), for the PCI DSS evidence view. For another module's query, so
 * that the table stays this module's.
 */
export async function lastPerformances(tx: Transaction, checkIds: string[], timeZone: string) {
  const out = new Map<string, ReturnType<typeof performance> & { occurrenceId: string; dueOn: string; signed: boolean }>();
  if (checkIds.length === 0) return out;
  const rows = await tx
    .selectDistinctOn([controlCheckOccurrences.checkId], {
      checkId: controlCheckOccurrences.checkId,
      id: controlCheckOccurrences.id,
      dueOn: controlCheckOccurrences.dueOn,
      scheduledOn: controlCheckOccurrences.scheduledOn,
      result: controlCheckOccurrences.result,
      status: controlCheckOccurrences.status,
      performedOn: controlCheckOccurrences.performedOn,
      performedAt: controlCheckOccurrences.performedAt,
      recordedLate: controlCheckOccurrences.recordedLate,
    })
    .from(controlCheckOccurrences)
    .where(and(inArray(controlCheckOccurrences.checkId, checkIds), sql`${controlCheckOccurrences.status} <> 'open'`))
    .orderBy(controlCheckOccurrences.checkId, desc(controlCheckOccurrences.dueOn));
  for (const r of rows) out.set(r.checkId, { occurrenceId: r.id, dueOn: r.dueOn, signed: r.status === 'signed', ...performance(r, timeZone) });
  return out;
}

export type OnTimeFigures = {
  from: string;
  to: string;
  today: string;
  /** Occurrences scheduled between the two days. */
  due: number;
  /** Those with a result, or past their scheduled day and without one: what the share is of. */
  measured: number;
  /** With a result recorded: `onTime + late + notDone`. */
  performed: number;
  /** Done (with issues or not) on or before the scheduled day, by the day performed. */
  onTime: number;
  /** Done after the scheduled day. */
  late: number;
  /** Recorded with the result "not done": never on time. */
  notDone: number;
  /** Past their scheduled day and no result recorded. */
  notPerformed: number;
  /** No result, and not due yet: not counted. */
  notYetDue: number;
  signed: number;
  /** Whose due day was moved from the day scheduled: counted against the day scheduled, and shown apart. */
  moved: number;
  /** Of those with a result, those recorded later: counted by the day performed, and shown apart. */
  recordedLate: { total: number; onTime: number; late: number; notDone: number };
  /** `onTime` of `measured`, a whole percentage; null with nothing measured. */
  onTimePercent: number | null;
};

/**
 * On-time performance of the calendar (decision 13), over the occurrences
 * scheduled between `from` and `to`: on time when done on or before the
 * day it was scheduled, by the day performed. The day scheduled, never
 * moved, is the yardstick, so that moving a due day forward does not hide
 * lateness (security review, M1); moved ones are also counted apart. A
 * result "not done" is its own bucket, never on time (M2). A check recorded
 * later counts by the day it was performed, as any other, and is also
 * counted apart, so that a share made with records brought in is never
 * mistaken for one recorded as it happened. Every check, ended ones too.
 */
export async function onTimeFigures(tx: Transaction, timeZone: string, from: string, to: string, today: string): Promise<OnTimeFigures> {
  const { rows } = await tx.execute<Record<string, number>>(sql`
    with o as (
      select status, scheduled_on, due_on, recorded_late, status <> 'open' and result is distinct from 'not_done' as done,
        result = 'not_done' as not_done,
        coalesce(performed_on, (performed_at at time zone ${timeZone})::date) as performed_day
      from ${controlCheckOccurrences}
      where scheduled_on between ${from}::date and ${to}::date
    )
    select
      count(*)::int as due,
      (count(*) filter (where status <> 'open'))::int as performed,
      (count(*) filter (where done and performed_day <= scheduled_on))::int as on_time,
      (count(*) filter (where done and performed_day > scheduled_on))::int as late,
      (count(*) filter (where status <> 'open' and not_done))::int as not_done,
      (count(*) filter (where status = 'open' and scheduled_on < ${today}::date))::int as not_performed,
      (count(*) filter (where status = 'open' and scheduled_on >= ${today}::date))::int as not_yet_due,
      (count(*) filter (where status = 'signed'))::int as signed,
      (count(*) filter (where due_on <> scheduled_on))::int as moved,
      (count(*) filter (where recorded_late))::int as recorded_late,
      (count(*) filter (where recorded_late and done and performed_day <= scheduled_on))::int as recorded_late_on_time,
      (count(*) filter (where recorded_late and not_done))::int as recorded_late_not_done
    from o`);
  const r = rows[0];
  const measured = r.performed + r.not_performed;
  return {
    from,
    to,
    today,
    due: r.due,
    measured,
    performed: r.performed,
    onTime: r.on_time,
    late: r.late,
    notDone: r.not_done,
    notPerformed: r.not_performed,
    notYetDue: r.not_yet_due,
    signed: r.signed,
    moved: r.moved,
    recordedLate: {
      total: r.recorded_late,
      onTime: r.recorded_late_on_time,
      late: r.recorded_late - r.recorded_late_on_time - r.recorded_late_not_done,
      notDone: r.recorded_late_not_done,
    },
    onTimePercent: measured === 0 ? null : Math.round((100 * r.on_time) / measured),
  };
}
