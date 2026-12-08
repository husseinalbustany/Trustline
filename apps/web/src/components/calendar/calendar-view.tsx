"use client";

import { ChevronLeft, ChevronRight, RotateCcw, X } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { useSession } from "@/components/shell/session";
import { Drawer } from "@/components/ui/drawer";
import { PageHeader } from "@/components/ui/page-header";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { useUiWords } from "@/components/ui/words";
import {
  CALENDAR_KINDS,
  addDays,
  byDay,
  daysBetween,
  fetchCalendar,
  firstDayOfWeek,
  isCalendarKind,
  isDay,
  rangeOf,
  step,
  weekdayOf,
  type CalendarAnswer,
  type CalendarItem,
  type CalendarKind,
  type CalendarScope,
  type CalendarView as View,
} from "@/lib/calendar";
import { dateTimeFormat, fill, numberFormat, pluralFormat } from "@/lib/format";
import { todayIn } from "@/lib/policies";
import { ItemChip, ItemRow, KIND_LOOK, KindIcon, OverdueMark, type CalendarText } from "./parts";

const VIEWS: View[] = ["month", "week", "list"];
const ONLY = ["overdue", "week", "mine"] as const;
type Only = (typeof ONLY)[number];
/** The chips a month cell shows before "+N more". */
const CHIPS = 3;

/** Phones (under 640 px) open on the list. */
const PHONE = "(max-width: 639px)";
/**
 * Very wide screens (from 1728 px) show a chosen day beside the grid;
 * narrower ones open it over the page, so the grid keeps its width and the
 * chips stay readable.
 */
const WIDE = "(min-width: 1728px)";
const subscribeMedia = (done: () => void) => {
  const media = [window.matchMedia(PHONE), window.matchMedia(WIDE)];
  for (const m of media) m.addEventListener("change", done);
  return () => {
    for (const m of media) m.removeEventListener("change", done);
  };
};

/** The last view and filters, per person, on this device. URL parameters win. */
const PREFS = ["view", "scope", "types"] as const;
const prefsKey = (userId: string) => `trustline.calendar.${userId}`;
function readPrefs(userId: string): Record<string, string> {
  try {
    const saved = JSON.parse(localStorage.getItem(prefsKey(userId)) ?? "{}") as Record<string, unknown>;
    return Object.fromEntries(PREFS.flatMap((k) => (typeof saved[k] === "string" ? [[k, saved[k] as string]] : [])));
  } catch {
    return {};
  }
}
function writePrefs(userId: string, prefs: Record<string, string | null>) {
  try {
    localStorage.setItem(prefsKey(userId), JSON.stringify(prefs));
  } catch {
    // Private browsing or storage full: the address still holds them.
  }
}

/** Whether "Everything I can see" can show more than "Mine". */
const seesMoreThanOwn = (permissions: string[]) => permissions.some((p) => /\.(view|manage|read|view_all|triage|review)/.test(p));

export function CalendarView({ lang, t }: { lang: string; t: CalendarText }) {
  const session = useSession();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const phone = useSyncExternalStore(subscribeMedia, () => window.matchMedia(PHONE).matches, () => false);
  const wide = useSyncExternalStore(subscribeMedia, () => window.matchMedia(WIDE).matches, () => true);
  const plural = pluralFormat(lang);
  const numbers = numberFormat(lang);
  const firstDay = firstDayOfWeek(lang);
  const userId = session.user.id;
  const words = useUiWords();

  const [answer, setAnswer] = useState<{ key: string; data: CalendarAnswer } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [openDay, setOpenDay] = useState<string | null>(null);
  const [focusDay, setFocusDay] = useState<string | null>(null);
  const grid = useRef<HTMLDivElement>(null);

  const today = answer?.data.today ?? todayIn(session.tenant.timeZone);
  const viewParam = params.get("view");
  const view: View = VIEWS.includes(viewParam as View) ? (viewParam as View) : phone ? "list" : "month";
  const anchor = isDay(params.get("date")) ? params.get("date")! : today;
  const scope: CalendarScope = params.get("scope") === "all" ? "all" : "mine";
  const typesParam = params.get("types");
  const types = useMemo(
    () => (typesParam ? typesParam.split(",").filter(isCalendarKind) : [...CALENDAR_KINDS]),
    [typesParam],
  );
  const onlyParam = params.get("only");
  const only = ONLY.includes(onlyParam as Only) ? (onlyParam as Only) : null;
  const range = rangeOf(view, anchor, firstDay);
  const key = `${range.from}|${range.to}|${scope}|${types.join(",")}|${lang}|${retry}`;

  /** The address with these changes; an empty value removes it. */
  const go = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(changes)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    const q = next.toString();
    router.replace(q ? `${pathname}?${q}` : pathname, { scroll: false });
  };

  // Saved choices come back when the address names none.
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current) return;
    restored.current = true;
    if (PREFS.some((k) => params.has(k))) return;
    const saved = readPrefs(userId);
    if (Object.keys(saved).length === 0) return;
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(saved)) next.set(k, v);
    router.replace(`${pathname}?${next}`, { scroll: false });
  }, [params, pathname, router, userId]);
  useEffect(() => {
    if (!restored.current) return;
    writePrefs(userId, { view: viewParam, scope: params.get("scope"), types: typesParam });
  }, [userId, viewParam, params, typesParam]);

  useEffect(() => {
    let current = true;
    fetchCalendar({ from: range.from, to: range.to, scope, types, locale: lang }).then(
      (data) => {
        if (current) setAnswer({ key, data });
      },
      () => {
        if (current) setFailed(key);
      },
    );
    return () => {
      current = false;
    };
    // The key holds every input of the request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const loaded = answer?.key === key ? answer.data : null;
  const error = failed === key && !loaded;

  // The week that "Due this week" counts: today and the six days after.
  const weekEnd = addDays(today, 6);
  const isOnly = (item: CalendarItem, what: Only) =>
    what === "overdue"
      ? item.state === "overdue"
      : what === "mine"
        ? item.mine
        : item.date >= today && item.date <= weekEnd && item.state !== "done";
  const all = loaded?.items ?? [];
  const items = only ? all.filter((i) => isOnly(i, only)) : all;
  const days = byDay(items);
  const counts = Object.fromEntries(ONLY.map((w) => [w, all.filter((i) => isOnly(i, w)).length])) as Record<Only, number>;

  // Words for days and periods, on no clock (days are UTC midnights here).
  const utc = (options: Intl.DateTimeFormatOptions) => dateTimeFormat(lang, "UTC", options);
  const longDay = utc({ weekday: "long", day: "numeric", month: "long" });
  const monthTitle = utc({ month: "long", year: "numeric" });
  const shortDay = utc({ day: "numeric", month: "long" });
  const weekdayShort = utc({ weekday: "short" });
  const asDate = (day: string) => new Date(`${day}T00:00:00Z`);
  const period =
    view === "month"
      ? monthTitle.format(asDate(anchor))
      : view === "week"
        ? shortDay.formatRange(asDate(range.from), asDate(range.to))
        : shortDay.formatRange(asDate(anchor), asDate(addDays(anchor, 29)));

  const weekend = useMemo(() => {
    try {
      const l = new Intl.Locale(lang) as Intl.Locale & { getWeekInfo?: () => { weekend: number[] }; weekInfo?: { weekend: number[] } };
      return l.getWeekInfo?.().weekend ?? l.weekInfo?.weekend ?? [6, 7];
    } catch {
      return [6, 7];
    }
  }, [lang]);

  const listWords = new Intl.ListFormat(lang, { style: "short", type: "unit" });
  const dayLabel = (day: string) => {
    const list = days.get(day) ?? [];
    const late = list.filter((i) => i.state === "overdue").length;
    const parts = [longDay.format(asDate(day)), list.length ? fill(plural(t.itemsCount, list.length), { count: numbers.format(list.length) }) : t.noItems];
    if (late) parts.push(fill(plural(t.overdueCount, late), { count: numbers.format(late) }));
    return listWords.format(parts);
  };

  // Keyboard on the grid: arrows move the focused day (mirrored in Arabic),
  // Enter opens it, T goes to today, Page Up and Page Down change the month.
  const focused = focusDay && focusDay >= range.from && focusDay <= range.to ? focusDay : anchor >= range.from && anchor <= range.to ? anchor : range.from;
  const moveTo = (day: string) => {
    setFocusDay(day);
    // Beside the grid, an open day follows the keyboard.
    if (openDay && wide) setOpenDay(day);
    if (day < range.from || day > range.to || (view === "month" && day.slice(0, 7) !== anchor.slice(0, 7))) go({ date: day });
  };
  useEffect(() => {
    // Focus follows the moved day, only while the grid has it.
    if (!grid.current?.contains(document.activeElement)) return;
    grid.current.querySelector<HTMLElement>(`[data-day="${focused}"]`)?.focus();
  }, [focused, loaded]);
  const onGridKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const rtl = getComputedStyle(e.currentTarget).direction === "rtl";
    const moves: Record<string, number> = {
      ArrowLeft: rtl ? 1 : -1,
      ArrowRight: rtl ? -1 : 1,
      ArrowUp: -7,
      ArrowDown: 7,
    };
    if (e.key in moves) {
      e.preventDefault();
      moveTo(addDays(focused, moves[e.key]));
    } else if (e.key === "Enter" && (e.target as HTMLElement).dataset.day) {
      e.preventDefault();
      setOpenDay(focused);
    } else if (e.key === "t" || e.key === "T") {
      e.preventDefault();
      setFocusDay(today);
      go({ date: null });
    } else if (e.key === "PageUp" || e.key === "PageDown") {
      e.preventDefault();
      const next = step("month", anchor, e.key === "PageUp" ? -1 : 1);
      setFocusDay(next);
      go({ date: next });
    }
  };

  const toggleKind = (kind: CalendarKind) => {
    const next = types.includes(kind) ? types.filter((k) => k !== kind) : [...types, kind];
    const ordered = CALENDAR_KINDS.filter((k) => next.includes(k));
    // None left reads as all; all is written as nothing.
    go({ types: ordered.length === 0 || ordered.length === CALENDAR_KINDS.length ? null : ordered.join(",") });
  };
  const filtered = types.length < CALENDAR_KINDS.length || !!only;
  const resetFilters = () => go({ types: null, only: null });

  const segment = (on: boolean) =>
    `inline-flex h-10 items-center px-4 text-sm font-medium focus-visible:z-10 ${on ? "bg-accent text-accent-fg" : "bg-panel text-foreground hover:bg-hover"}`;

  const header = (
    <div className="flex flex-wrap items-center gap-2 print:hidden">
      <button
        type="button"
        onClick={() => {
          setFocusDay(today);
          go({ date: null });
        }}
        className="inline-flex h-10 items-center rounded-control bg-accent px-4 text-sm font-semibold text-accent-fg hover:bg-accent-hover"
      >
        {t.today}
      </button>
      <div className="flex min-w-0 items-center gap-2">
      <button type="button" onClick={() => go({ date: step(view, anchor, -1) })} aria-label={t.previous} title={t.previous} className="inline-flex size-10 items-center justify-center rounded-control border border-line-strong bg-panel hover:bg-hover">
        <ChevronLeft className="size-4 rtl:-scale-x-100" aria-hidden />
      </button>
      <h2 className="min-w-0 px-1 text-base font-semibold sm:min-w-44 sm:text-center sm:text-lg" aria-live="polite">
        {period}
      </h2>
      <button type="button" onClick={() => go({ date: step(view, anchor, 1) })} aria-label={t.next} title={t.next} className="inline-flex size-10 items-center justify-center rounded-control border border-line-strong bg-panel hover:bg-hover">
        <ChevronRight className="size-4 rtl:-scale-x-100" aria-hidden />
      </button>
      </div>
      <div role="group" aria-label={t.viewLabel} className="inline-flex overflow-hidden rounded-control border border-line-strong">
        {VIEWS.map((v) => (
          <button key={v} type="button" aria-pressed={v === view} onClick={() => go({ view: v })} className={`${segment(v === view)} border-line-strong not-first:border-s`}>
            {t.views[v]}
          </button>
        ))}
      </div>
    </div>
  );

  // The week "Due this week" counts, as its card says it.
  const weekWords = shortDay.formatRange(asDate(today), asDate(weekEnd));
  const cardHelp: Record<Only, string> = { overdue: t.summary.overdueHelp, week: weekWords, mine: t.summary.mineHelp };

  // The day the panel shows: the one chosen in the grid (a click, Enter or
  // "+N more"), while it is still on the page. Until then there is no panel.
  const chosen = view !== "list" && openDay && openDay >= range.from && openDay <= range.to ? openDay : null;
  const panelItems = chosen ? (days.get(chosen) ?? []) : [];
  const panelLate = panelItems.filter((i) => i.state === "overdue").length;
  const closeDay = () => {
    setOpenDay(null);
    // Focus goes back to the day it was opened from.
    grid.current?.querySelector<HTMLElement>(`[data-day="${focused}"]`)?.focus();
  };
  const dayPanel = (day: string, list: CalendarItem[]) =>
    list.length === 0 ? (
      <p className="text-sm text-muted">{t.dayEmpty}</p>
    ) : (
      <ul className="flex flex-col gap-2">
        {list.map((item) => (
          <ItemRow key={`${item.kind}:${item.id}:${item.date}`} item={item} lang={lang} t={t} />
        ))}
      </ul>
    );

  return (
    <div className="flex flex-col gap-5">
      <PageHeader title={t.title} description={t.description} actions={header} />

      {/* At a glance: each count filters the calendar. */}
      <section aria-label={t.summary.label} className="grid grid-cols-3 gap-2 sm:gap-4 print:hidden">
        {ONLY.map((w) => {
          const late = w === "overdue";
          return (
            <button
              key={w}
              type="button"
              aria-pressed={only === w}
              title={t.summary.showOnly}
              onClick={() => go({ only: only === w ? null : w })}
              className={`flex flex-col-reverse items-start justify-between gap-1 rounded-panel border px-3 py-3 text-start hover:bg-hover sm:flex-row sm:items-center sm:px-5 sm:py-4 ${
                late ? "border-danger/40 bg-danger-soft" : "border-line bg-panel"
              } ${only === w ? "ring-2 ring-accent" : ""}`}
            >
              <span className="flex min-w-0 flex-col">
                <span className="text-xs text-muted">{t.summary[w]}</span>
                <span className="hidden text-sm font-medium sm:block">{cardHelp[w]}</span>
              </span>
              <span className={`text-2xl font-semibold tabular-nums ${late && counts.overdue > 0 ? "text-danger" : ""}`}>{loaded ? numbers.format(counts[w]) : "–"}</span>
            </button>
          );
        })}
      </section>

      {/* The legend is the kind filter; then whose dates. */}
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div role="group" aria-label={t.kindsLabel} className="-mx-1 flex min-w-0 max-w-full items-center gap-2 overflow-x-auto px-1 pb-1 sm:flex-wrap sm:overflow-visible">
          {CALENDAR_KINDS.map((kind) => {
            const on = types.includes(kind);
            return (
              <button
                key={kind}
                type="button"
                aria-pressed={on}
                onClick={() => toggleKind(kind)}
                className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-medium whitespace-nowrap ${
                  on ? `${KIND_LOOK[kind].className} border-transparent` : "border-line bg-panel text-muted"
                }`}
              >
                <KindIcon kind={kind} />
                {t.kinds[kind]}
              </button>
            );
          })}
          {filtered && (
            <button type="button" onClick={resetFilters} className="inline-flex h-8 shrink-0 items-center gap-1.5 px-2 whitespace-nowrap text-xs font-medium text-accent-text hover:underline">
              <RotateCcw className="size-3.5" aria-hidden />
              {t.resetFilters}
            </button>
          )}
        </div>
        {seesMoreThanOwn(session.permissions) && (
          <div role="group" aria-label={t.scope.label} className="inline-flex shrink-0 overflow-hidden rounded-control border border-line-strong">
            {(["mine", "all"] as const).map((sc) => (
              <button key={sc} type="button" aria-pressed={sc === scope} onClick={() => go({ scope: sc === "mine" ? null : sc })} className={`${segment(sc === scope)} border-line-strong not-first:border-s`}>
                {t.scope[sc]}
              </button>
            ))}
          </div>
        )}
      </div>

      {only && (
        <p className="text-sm text-muted print:hidden">
          {fill(t.summary.showing, { what: t.summary[only] })}{" "}
          <button type="button" onClick={() => go({ only: null })} className="text-accent-text hover:underline">
            {t.summary.showAll}
          </button>
        </p>
      )}
      {loaded?.truncated && <p className="rounded-panel border border-warn bg-warn-soft px-4 py-2 text-sm">{t.truncated}</p>}

      {error ? (
        <ErrorState onRetry={() => setRetry((n) => n + 1)}>{t.loadError}</ErrorState>
      ) : view === "list" ? (
        listView()
      ) : (
        <div className={`grid items-start gap-4 print:block ${chosen && wide ? "min-[1728px]:grid-cols-[minmax(0,1fr)_22rem]" : ""}`}>
          <div className="flex min-w-0 flex-col gap-3">
            {/* The screen heading is not printed, so the sheet names its own period. */}
            <p className="hidden text-base font-semibold print:block">{period}</p>
            {gridView()}
            <p className="hidden text-xs text-muted sm:block print:hidden">{t.keyboardHelp}</p>
            {loaded && items.length === 0 && empty()}
          </div>
          {/* A chosen day, beside the grid on very wide screens only: until one is chosen the grid has the whole width. */}
          {chosen && wide && (
            <aside aria-label={longDay.format(asDate(chosen))} className="hidden rounded-panel border border-line bg-panel p-4 min-[1728px]:block print:hidden">
              <div className="flex items-start justify-between gap-2">
                <h3 className="text-base font-semibold">{longDay.format(asDate(chosen))}</h3>
                {words && (
                  <button
                    type="button"
                    onClick={closeDay}
                    aria-label={words.close}
                    title={words.close}
                    className="-me-2 -mt-1 flex size-9 shrink-0 items-center justify-center rounded-control text-muted hover:bg-hover hover:text-foreground"
                  >
                    <X className="size-4" aria-hidden />
                  </button>
                )}
              </div>
              <p className="mb-3 text-sm text-muted">
                {panelItems.length ? fill(plural(t.itemsCount, panelItems.length), { count: numbers.format(panelItems.length) }) : t.noItems}
                {panelLate > 0 && (
                  <>
                    {" · "}
                    {fill(plural(t.overdueCount, panelLate), { count: numbers.format(panelLate) })}
                  </>
                )}
              </p>
              {loaded ? dayPanel(chosen, panelItems) : null}
            </aside>
          )}
        </div>
      )}

      {/* On narrower screens the day opens over the page, from the inline end. */}
      <Drawer open={!!chosen && !wide} onClose={() => setOpenDay(null)} title={chosen ? longDay.format(asDate(chosen)) : ""}>
        {chosen && dayPanel(chosen, panelItems)}
      </Drawer>
    </div>
  );

  function empty() {
    return (
      <EmptyState kind={filtered ? "filtered" : "clear"} onClear={resetFilters}>
        {filtered ? t.emptyFiltered : t.empty}{" "}
        <button type="button" onClick={() => go({ date: step(view, anchor, 1) })} className="text-accent-text hover:underline">
          {t.emptyNext}
        </button>
      </EmptyState>
    );
  }

  function gridView() {
    const shown = daysBetween(range.from, range.to);
    const weeks: string[][] = [];
    for (let i = 0; i < shown.length; i += 7) weeks.push(shown.slice(i, i + 7));
    const month = anchor.slice(0, 7);
    return (
      <div
        ref={grid}
        role="grid"
        aria-label={fill(t.grid, { period })}
        aria-busy={!loaded}
        onKeyDown={onGridKey}
        className="calendar-grid overflow-hidden rounded-panel border border-line bg-panel"
      >
        <div role="row" className="grid grid-cols-7 border-b border-line bg-sunken">
          {weeks[0].map((day) => (
            <div key={day} role="columnheader" className="px-2 py-2 text-start text-xs font-medium text-muted">
              {weekdayShort.format(asDate(day))}
            </div>
          ))}
        </div>
        {weeks.map((week) => (
          <div key={week[0]} role="row" className="grid grid-cols-7 border-b border-line last:border-b-0">
            {week.map((day) => {
              const list = days.get(day) ?? [];
              const outside = view === "month" && day.slice(0, 7) !== month;
              const isToday = day === today;
              const max = view === "week" ? list.length : CHIPS;
              const rest = list.length - max;
              return (
                <div
                  key={day}
                  role="gridcell"
                  data-day={day}
                  tabIndex={day === focused ? 0 : -1}
                  aria-label={dayLabel(day)}
                  aria-selected={day === focused}
                  onClick={(e) => {
                    if ((e.target as HTMLElement).closest("a,button")) return;
                    setFocusDay(day);
                    setOpenDay(day);
                  }}
                  className={`calendar-cell flex min-w-0 cursor-pointer flex-col gap-1 border-line p-1.5 not-first:border-s focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus ${
                    view === "week" ? "min-h-64" : "h-36 overflow-hidden"
                  } ${weekend.includes(weekdayOf(day)) ? "bg-sunken/50" : ""} ${day === focused ? "outline-2 -outline-offset-2 outline-accent" : ""}`}
                >
                  <span
                    className={`inline-flex size-7 shrink-0 items-center justify-center self-start rounded-full text-sm tabular-nums ${
                      isToday ? "bg-accent font-semibold text-accent-fg" : outside ? "text-subtle" : "font-medium"
                    }`}
                  >
                    {numbers.format(Number(day.slice(8)))}
                  </span>
                  {!loaded ? (
                    <span className="h-4 w-3/4 rounded bg-sunken motion-safe:animate-pulse" aria-hidden />
                  ) : (
                    <>
                      {list.slice(0, max).map((item) => (
                        <ItemChip key={`${item.kind}:${item.id}`} item={item} lang={lang} t={t} />
                      ))}
                      {rest > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setFocusDay(day);
                            setOpenDay(day);
                          }}
                          className="self-start rounded px-1.5 text-xs font-medium text-accent-text hover:underline"
                        >
                          {fill(plural(t.more, rest), { count: numbers.format(rest) })}
                        </button>
                      )}
                    </>
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    );
  }

  function listView() {
    if (!loaded) {
      return (
        <div aria-busy="true" className="flex flex-col gap-3">
          <span className="sr-only">{t.loading}</span>
          {Array.from({ length: 5 }, (_, i) => (
            <div key={i} className="h-14 rounded-panel bg-sunken motion-safe:animate-pulse" aria-hidden />
          ))}
        </div>
      );
    }
    // Overdue first, whenever it fell due; then today and the days after.
    const overdue = items.filter((i) => i.state === "overdue");
    const ahead = items.filter((i) => i.state !== "overdue" && i.date >= anchor);
    const groups: { key: string; heading: string; items: CalendarItem[]; late?: boolean }[] = [];
    if (overdue.length) groups.push({ key: "overdue", heading: t.listOverdue, items: overdue, late: true });
    for (const [day, list] of byDay(ahead)) {
      groups.push({ key: day, heading: day === today ? `${t.listToday} · ${longDay.format(asDate(day))}` : longDay.format(asDate(day)), items: list });
    }
    if (groups.length === 0) return empty();
    return (
      <div className="flex flex-col gap-4">
        {groups.map((g) => (
          <section key={g.key} aria-label={g.heading} className="rounded-panel border border-line bg-panel">
            <h3
              className={`sticky top-14 z-10 rounded-t-panel border-b border-line bg-sunken px-4 py-2 text-sm font-semibold ${g.late ? "text-danger" : ""}`}
            >
              {g.late ? <OverdueMark t={t} /> : g.heading}
            </h3>
            <ul className="flex flex-col gap-1 p-1">
              {g.items.map((item) => (
                <ItemRow key={`${item.kind}:${item.id}:${item.date}`} item={item} lang={lang} t={t} withDate={g.late ? longDay.format(asDate(item.date)) : undefined} />
              ))}
            </ul>
          </section>
        ))}
      </div>
    );
  }
}
