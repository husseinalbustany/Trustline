import { api } from "./api";

/**
 * The calendar (docs: .branch-backups/contracts/calendar-contract.md):
 * every upcoming and overdue date the reader may see, across modules,
 * read-only. Days are written as the API writes them, "2026-12-05", on
 * the client's calendar; the arithmetic here is on whole days in UTC, so
 * no clock or summer time moves a day.
 */

export const CALENDAR_KINDS = [
  "control_check",
  "policy_review",
  "policy_acknowledgement",
  "action",
  "provider_review",
  "provider_aoc",
  "inventory_expiry",
  "committee_meeting",
  "training_session",
  "training_due",
  "investigation_deadline",
  "risk_review",
] as const;

export type CalendarKind = (typeof CALENDAR_KINDS)[number];

export const isCalendarKind = (value: string): value is CalendarKind =>
  (CALENDAR_KINDS as readonly string[]).includes(value);

export type CalendarItem = {
  kind: CalendarKind;
  /** The record's id, or the occurrence's. */
  id: string;
  /** YYYY-MM-DD, on the client's calendar. */
  date: string;
  /** HH:mm, for meetings and sessions. */
  time?: string;
  /** Already in the reader's language. */
  title: string;
  reference?: string;
  state: "due" | "overdue" | "done" | "scheduled";
  /** The reader has a role in it. */
  mine: boolean;
  /** The web path without the /{lang} prefix. */
  path: string;
};

export type CalendarAnswer = {
  from: string;
  to: string;
  today: string;
  items: CalendarItem[];
  /** More than 1000 items: the rest were cut. */
  truncated: boolean;
};

export type CalendarScope = "mine" | "all";
export type CalendarView = "month" | "week" | "list";

/** The API's longest range, in days counted from `from` to `to`. */
export const MAX_RANGE_DAYS = 62;

export function fetchCalendar(query: {
  from: string;
  to: string;
  scope: CalendarScope;
  types: CalendarKind[];
  locale: string;
}) {
  const q = new URLSearchParams({ from: query.from, to: query.to, scope: query.scope, locale: query.locale });
  // All kinds is the same as none named: the address stays short.
  if (query.types.length > 0 && query.types.length < CALENDAR_KINDS.length) q.set("types", query.types.join(","));
  return api<CalendarAnswer>(`/calendar?${q}`);
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export const isDay = (value: string | null | undefined): value is string =>
  !!value && DAY.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));

const toDate = (day: string) => new Date(`${day}T00:00:00Z`);
const toDay = (date: Date) => date.toISOString().slice(0, 10);

export const addDays = (day: string, n: number) => {
  const d = toDate(day);
  d.setUTCDate(d.getUTCDate() + n);
  return toDay(d);
};

export const addMonths = (day: string, n: number) => {
  const d = toDate(day);
  // The first of the month, so 31 January plus one is February.
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + n);
  return toDay(d);
};

export const startOfMonth = (day: string) => `${day.slice(0, 8)}01`;

export const endOfMonth = (day: string) => addDays(addMonths(startOfMonth(day), 1), -1);

/** 1 (Monday) to 7 (Sunday), as Intl numbers the days. */
export const weekdayOf = (day: string) => toDate(day).getUTCDay() || 7;

/**
 * The first day of the week in the reader's language, from Intl:
 * Saturday for Arabic, Sunday for English, Monday for French. Monday where
 * the browser cannot say.
 */
export function firstDayOfWeek(lang: string): number {
  try {
    const locale = new Intl.Locale(lang) as Intl.Locale & {
      getWeekInfo?: () => { firstDay: number };
      weekInfo?: { firstDay: number };
    };
    return locale.getWeekInfo?.().firstDay ?? locale.weekInfo?.firstDay ?? 1;
  } catch {
    return 1;
  }
}

export const startOfWeek = (day: string, firstDay: number) =>
  addDays(day, -((weekdayOf(day) - firstDay + 7) % 7));

/** The days shown, and asked for, by each view around `anchor`. */
export function rangeOf(view: CalendarView, anchor: string, firstDay: number): { from: string; to: string } {
  if (view === "week") {
    const from = startOfWeek(anchor, firstDay);
    return { from, to: addDays(from, 6) };
  }
  if (view === "month") {
    // Whole weeks around the month: at most 42 days.
    const from = startOfWeek(startOfMonth(anchor), firstDay);
    const last = endOfMonth(anchor);
    return { from, to: addDays(startOfWeek(last, firstDay), 6) };
  }
  // The list: 30 days from the anchor, and the 31 before it for what is
  // still overdue (61 days, inside the API's limit).
  return { from: addDays(anchor, -31), to: addDays(anchor, LIST_DAYS - 1) };
}

/** How far the list reaches from its first day, and how far it moves. */
export const LIST_DAYS = 30;

/** The anchor after a step back (-1) or forward (+1) in a view. */
export function step(view: CalendarView, anchor: string, by: -1 | 1) {
  if (view === "month") return addMonths(anchor, by);
  return addDays(anchor, by * (view === "week" ? 7 : LIST_DAYS));
}

/** The days from `from` to `to`, both included. */
export function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to && out.length < 100; d = addDays(d, 1)) out.push(d);
  return out;
}

/** The items of each day, in the API's order. */
export function byDay(items: CalendarItem[]) {
  const map = new Map<string, CalendarItem[]>();
  for (const item of items) {
    const list = map.get(item.date);
    if (list) list.push(item);
    else map.set(item.date, [item]);
  }
  return map;
}

/** Counts per kind, for the dashboard card. */
export function countByKind(items: CalendarItem[]) {
  const counts = new Map<CalendarKind, { total: number; overdue: number }>();
  for (const item of items) {
    const c = counts.get(item.kind) ?? { total: 0, overdue: 0 };
    c.total += 1;
    if (item.state === "overdue") c.overdue += 1;
    counts.set(item.kind, c);
  }
  return CALENDAR_KINDS.filter((k) => counts.has(k)).map((k) => ({ kind: k, ...counts.get(k)! }));
}
