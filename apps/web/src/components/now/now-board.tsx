"use client";

import { ArrowRight, ChevronDown, ChevronLeft, ChevronRight, CircleCheck, Clock, Mic, OctagonAlert, PenLine } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import type { IncidentsText } from "@/components/incidents/types";
import { can, useSession } from "@/components/shell/session";
import type { Locale } from "@/i18n/config";
import type { Dictionary } from "@/i18n/dictionaries";
import { api } from "@/lib/api";
import { dateTimeFormat, deadlineFormat, fill, numberFormat, pluralFormat } from "@/lib/format";
import { incidentsPath } from "@/lib/incident-filters";
import type { IncidentList } from "@/lib/incidents";
import { pick } from "@/lib/localized";
import { beyond, NOW_AT, placeOn, RANGES, type Line, type Range } from "@/lib/ring";
import { useMinute } from "@/lib/use-minute";
import { Features } from "./features";
import { Light, type Mood } from "./light";
import { mattersOf, type Matter } from "./matters";
import { RingPainter } from "./ring-painter";

/** More than this and a ring is no longer a ring: the full list has the rest. */
const SHOWN = 24;
const HOUR = 3_600_000;

/** A media query as the page sees it; false on the server. */
function useMedia(query: string) {
  return useSyncExternalStore(
    (changed) => {
      const media = window.matchMedia(query);
      media.addEventListener("change", changed);
      return () => media.removeEventListener("change", changed);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

/**
 * The first screen (docs/specs/ring-and-line.md). It opens on what Trustline
 * is and its features by name (Features); then every open report the
 * reader sees, as a ring in the light with the one to decide now, and as
 * lines on one time axis. On a phone the ring unrolls into the lines as the
 * page scrolls; from 1024 pixels they stand side by side, and a thread runs
 * from the chosen arc to its line.
 */
export function NowBoard({ lang, title, about, t, i }: { lang: Locale; title: string; about: Dictionary["dashboard"]["about"]; t: Dictionary["dashboard"]["now"]; i: IncidentsText }) {
  const session = useSession();
  const look = session.tenant.look ?? "calm";
  const minute = useMinute();
  const [list, setList] = useState<IncidentList | null>(null);
  const [failed, setFailed] = useState(false);
  const [range, setRange] = useState<Range>("day");
  const [chosen, setChosen] = useState<string | null>(null);
  const wide = useMedia("(min-width: 64rem)");
  const still = useMedia("(prefers-reduced-motion: reduce)");
  const mirrored = lang === "ar";

  useEffect(() => {
    let current = true;
    const read = () =>
      api<IncidentList>(`/incidents?open=true&sort=due&page=1&pageSize=${SHOWN}`).then(
        (next) => {
          if (!current) return;
          setList(next);
          setFailed(false);
        },
        () => current && setFailed(true),
      );
    void read();
    // Someone who comes back to the tab sees what others did meanwhile.
    const back = () => document.visibilityState === "visible" && void read();
    document.addEventListener("visibilitychange", back);
    return () => {
      current = false;
      document.removeEventListener("visibilitychange", back);
    };
  }, []);

  const matters = useMemo(() => (list && minute ? mattersOf(list.items, session, minute) : null), [list, session, minute]);
  const mine = useMemo(() => matters?.filter((m) => m.ask) ?? [], [matters]);
  const at = Math.max(0, mine.findIndex((m) => m.id === chosen));
  const card = mine[at] ?? null;
  const mood: Mood = mine.some((m) => m.tone === "late") ? "late" : mine.length > 0 ? "waiting" : "calm";

  const board = useRef<HTMLElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const dial = useRef<HTMLDivElement>(null);
  const paper = useRef<HTMLDivElement>(null);
  const light = useRef<Light | null>(null);
  const painter = useRef<RingPainter | null>(null);
  const played = useRef(false);
  /** How far down the board the lines start: read when the page is laid out, never while it scrolls. */
  const reach = useRef(1);
  /** How far down it the light starts, below the features. */
  const lead = useRef(0);

  useEffect(() => {
    if (canvas.current) light.current = Light.on(canvas.current);
    if (svg.current) painter.current = new RingPainter(svg.current);
    return () => {
      light.current?.stop();
      painter.current?.stop();
      light.current = null;
      painter.current = null;
    };
  }, []);

  const chosenId = card?.id ?? null;
  const measure = useCallback(() => {
    const root = board.current;
    const ring = dial.current;
    const field = canvas.current;
    if (!root || !ring || !field || !paper.current) return;
    const o = root.getBoundingClientRect();
    const d = ring.getBoundingClientRect();
    const c = field.getBoundingClientRect();
    const r = (Math.min(d.width, d.height, wide ? 1000 : 400) / 2) * 0.86;
    ring.style.setProperty("--ring", `${r}px`);
    const circle = { x: d.x + d.width / 2 - o.x, y: d.y + d.height / 2 - o.y, r };
    const lines = new Map<string, Line>();
    for (const track of root.querySelectorAll<HTMLElement>("[data-track]")) {
      const b = track.getBoundingClientRect();
      const along = (share: number) => (mirrored ? b.right - b.width * share : b.x + b.width * share) - o.x;
      lines.set(track.dataset.track ?? "", {
        from: along(Number(track.dataset.from) / 100),
        to: along(Number(track.dataset.to) / 100),
        y: b.y + b.height / 2 - o.y,
      });
    }
    lead.current = Math.max(0, (dial.current?.parentElement?.getBoundingClientRect().y ?? o.y) - o.y);
    root.style.setProperty("--about", `${lead.current}px`);
    reach.current = Math.max(1, paper.current.getBoundingClientRect().y - o.y);
    painter.current?.place(circle, lines, o.width, o.height);
    light.current?.place(d.x + d.width / 2 - c.x, d.y + d.height / 2 - c.y, r);
    // The thread, on wide screens, while its line can be seen.
    const row = wide && chosenId ? root.querySelector(`[data-row="${chosenId}"]`)?.getBoundingClientRect() : null;
    const p = paper.current.getBoundingClientRect();
    const y = row ? row.y + row.height / 2 : 0;
    painter.current?.join(row && y > 60 && y < window.innerHeight ? { x: (mirrored ? p.right : p.x) - o.x, y: y - o.y, tone: matters?.find((m) => m.id === chosenId)?.tone ?? "mine" } : null);
  }, [wide, mirrored, chosenId, matters]);

  // One place follows the scroll. On a phone it only moves what was measured before.
  useEffect(() => {
    let frame = 0;
    const roll = () => {
      frame = 0;
      const root = board.current;
      if (!root) return;
      const seen = root.getBoundingClientRect();
      if (wide) measure();
      else {
        const header = document.querySelector<HTMLElement>('[data-bar="header"]')?.offsetHeight ?? 0;
        const k = still ? 0 : Math.max(0, Math.min(1, (header - seen.y - lead.current) / Math.max(1, reach.current - lead.current)));
        painter.current?.roll(k);
        paper.current?.toggleAttribute("data-in", still || k > 0.93);
      }
      const light_ = canvas.current?.getBoundingClientRect();
      light.current?.run(!still && !document.hidden && !!light_ && light_.bottom > 0 && light_.y < window.innerHeight);
    };
    const ask = () => {
      frame ||= requestAnimationFrame(roll);
    };
    roll();
    window.addEventListener("scroll", ask, { passive: true });
    document.addEventListener("visibilitychange", ask);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", ask);
      document.removeEventListener("visibilitychange", ask);
    };
  }, [wide, still, measure]);

  useLayoutEffect(() => {
    const root = board.current;
    const field = canvas.current;
    if (!root || !field) return;
    const fit = () => {
      light.current?.size(field.clientWidth, field.clientHeight);
      measure();
    };
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(root);
    return () => watch.disconnect();
  }, [measure, range]);

  useEffect(() => light.current?.mood(mood, look), [mood, look]);

  useEffect(() => {
    const p = painter.current;
    if (!p || !matters) return;
    p.mirrored = mirrored;
    p.still = still;
    p.dark = getComputedStyle(document.documentElement).colorScheme === "dark" || (document.documentElement.dataset.theme !== "light" && window.matchMedia("(prefers-color-scheme: dark)").matches);
    // The arcs of what waits for the reader come first, so the chosen one has its neighbours beside it.
    p.show([...matters.filter((m) => m.ask), ...matters.filter((m) => !m.ask)], chosenId, wide ? 90 : 180);
    if (wide) {
      p.roll(0);
      const arrived = () => paper.current?.setAttribute("data-in", "");
      if (played.current) arrived();
      else p.unroll(arrived);
      played.current = true;
    }
  }, [matters, chosenId, wide, still, mirrored]);

  const numbers = numberFormat(lang);
  const plural = pluralFormat(lang);
  const zone = session.tenant.timeZone;
  const relative = deadlineFormat(lang);
  const inLang = (text: Parameters<typeof pick>[0]) => pick(text, lang, session.tenant.defaultLocale);
  const now = minute ?? null;
  const late = matters?.filter((m) => m.due?.late).length ?? 0;
  const soon = (now && matters?.filter((m) => m.due && !m.due.late && m.due.at.getTime() - now.getTime() <= 48 * HOUR).length) || 0;
  const said = (forms: Parameters<typeof plural>[0], count: number) => fill(plural(forms, count), { count: numbers.format(count) });
  const askWord = (m: Matter) => (m.ask === "triage" ? t.triage : m.ask === "sign" ? t.sign : m.ask === "handle" ? t.handle : i.status[m.item.status as keyof typeof i.status] ?? i.statusOther);
  const step = (by: number) => setChosen(mine[(at + by + mine.length) % mine.length].id);
  const canReport = can(session, "incidents.report");

  return (
    <section ref={board} aria-label={title} data-look={look} className="now-board print:hidden">
      <Features lang={lang} t={about} />
      <div className="now-light">
        <canvas ref={canvas} aria-hidden className="now-canvas" />
        <div className="relative flex items-center gap-3 px-5 pt-3 lg:px-8 lg:pt-6">
          <h2 className="min-w-0 flex-1 truncate font-medium lg:text-section">{t.heading}</h2>
          {now && <time className="tabular-nums opacity-85" dateTime={now.toISOString()}>{dateTimeFormat(lang, zone, { timeStyle: "short" }).format(now)}</time>}
        </div>
        {/* What the ring is, said beside it: nobody has to guess. */}
        {matters !== null && matters.length > 0 && (
          <p className="now-key">
            {t.ring} {mine.length > 0 && t.decision}
          </p>
        )}
        <div ref={dial} className="now-dial">
          {matters === null ? (
            <p className="text-sm">{failed ? t.loadError : i.loading}</p>
          ) : mine.length > 0 ? (
            <p className="flex flex-col items-center">
              <b className="now-count">{numbers.format(mine.length)}</b> <span>{plural(t.waits, mine.length)}</span>
            </p>
          ) : (
            <p className="flex max-w-60 flex-col items-center gap-1">
              <CircleCheck className="size-14 stroke-[1.25]" aria-hidden />
              <span className="text-title font-medium">{t.clear}</span>
              <span className="text-sm">{matters.length > 0 ? t.clearHelp : t.none}</span>
            </p>
          )}
        </div>
        <div className="relative px-4 pb-4 lg:px-8 lg:pb-8">
          {card && now ? (
            <article className="now-card" data-tone={card.tone}>
              <p className="now-state">
                {card.due?.late ? <OctagonAlert className="size-4.5" aria-hidden /> : card.ask === "sign" ? <PenLine className="size-4.5" aria-hidden /> : <Clock className="size-4.5" aria-hidden />}
                <span>{card.due ? fill(i.deadline[card.due.late ? "late" : "due"][card.due.kind], { when: relative(card.due.at, now) }) : askWord(card)}</span>
              </p>
              <h3 className="line-clamp-3 text-section font-medium break-words min-[100rem]:text-title">
                <bdi>{card.item.descriptionExcerpt}</bdi>
              </h3>
              <p className="text-sm opacity-85">
                <bdi>{inLang(card.item.orgUnit.name)}</bdi> · <bdi dir="ltr">{card.item.reference}</bdi>
              </p>
              <div className="mt-1 flex items-center gap-2">
                <Link href={`/${lang}/incidents/${card.id}`} className="now-big">
                  {card.ask === "triage" ? t.decide : card.ask === "sign" ? t.review : t.open}
                </Link>
                {mine.length > 1 && (
                  <>
                    <button type="button" onClick={() => step(-1)} aria-label={t.previous} className="now-round">
                      <ChevronLeft className="size-5 rtl:-scale-x-100" aria-hidden />
                    </button>
                    <button type="button" onClick={() => step(1)} aria-label={t.next} className="now-round">
                      <ChevronRight className="size-5 rtl:-scale-x-100" aria-hidden />
                    </button>
                  </>
                )}
              </div>
            </article>
          ) : (
            matters !== null && canReport && (
              <Link href={`/${lang}/incidents/new`} className="now-big">
                <Mic className="size-5" aria-hidden />
                {t.report}
              </Link>
            )
          )}
        </div>
      </div>

      <div ref={paper} className="now-paper">
        <div className="flex items-center gap-3 px-4 pt-5 pb-3 sm:px-6 lg:px-8 lg:pt-8">
          <h2 className="min-w-0 flex-1 text-section font-medium lg:text-display ltr:lg:tracking-tight" aria-live="polite">
            {matters === null ? (
              <span className="text-muted">{failed ? t.loadError : i.loading}</span>
            ) : (
              <>
                <span className={late > 0 ? "text-danger" : ""}>{late > 0 ? said(t.late, late) : t.lateNone}</span>{" "}
                <span className="lg:block">{soon > 0 ? said(t.soon, soon) : t.soonNone}</span>
              </>
            )}
          </h2>
          <button
            type="button"
            className="now-down"
            aria-label={t.toLines}
            onClick={() => {
              const header = document.querySelector<HTMLElement>('[data-bar="header"]')?.offsetHeight ?? 0;
              const top = (board.current?.getBoundingClientRect().y ?? 0) + window.scrollY - header;
              const ring = top + lead.current;
              const goal = top + reach.current;
              window.scrollTo({ top: window.scrollY > (ring + goal) / 2 ? ring : goal, behavior: still ? "auto" : "smooth" });
            }}
          >
            <ChevronDown className="size-5" aria-hidden />
          </button>
        </div>
        {matters !== null && matters.length > 0 && now && (
          <>
            <div className="px-4 pb-3 sm:px-6 lg:px-8">
              <div role="group" aria-label={t.range} className="inline-grid auto-cols-fr grid-flow-col rounded-control bg-sunken p-0.5 max-sm:grid">
                {(Object.keys(RANGES) as Range[]).map((k) => (
                  <button
                    key={k}
                    type="button"
                    aria-pressed={range === k}
                    onClick={() => setRange(k)}
                    className="min-h-11 rounded-control px-4 text-center text-sm font-medium text-muted aria-pressed:bg-panel aria-pressed:text-foreground aria-pressed:shadow-e1 lg:min-h-9"
                  >
                    {t.ranges[k]}
                  </button>
                ))}
              </div>
            </div>
            <div className="now-field">
              <div className="now-past" aria-hidden />
              <Marks lang={lang} zone={zone} now={now} range={range} />
              <div className="now-line" aria-hidden />
              <ul>
                {matters.map((m) => (
                  <li key={m.id} data-tone={m.tone}>
                    <Link href={`/${lang}/incidents/${m.id}`} data-row={m.id} data-chosen={m.id === chosenId || undefined} className="now-row">
                      <span className="now-what">
                        <span className="line-clamp-2 font-medium break-words">
                          <bdi>{m.item.descriptionExcerpt}</bdi>
                        </span>
                        <span className="text-meta text-muted">
                          <bdi>{inLang(m.item.orgUnit.name)}</bdi> · <bdi dir="ltr">{m.item.reference}</bdi>
                        </span>
                      </span>
                      <span className="now-due">
                        {m.due ? (
                          <>
                            <span className={m.due.late ? "text-danger" : ""}>{relative(m.due.at, now)}</span>
                            <span className="text-meta font-normal text-muted">{i.deadline.by[m.due.kind]}</span>
                          </>
                        ) : (
                          <span className="font-normal text-muted">{askWord(m)}</span>
                        )}
                      </span>
                      <Track matter={m} now={now} range={range} flag={askWord(m)} />
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
            <p className="px-4 py-4 text-sm sm:px-6 lg:px-8">
              <Link href={incidentsPath(lang, { open: true, sort: "due" })} className="inline-flex min-h-11 items-center gap-1.5 text-accent-text hover:underline lg:min-h-0">
                {list && list.total > matters.length ? fill(t.allOf, { shown: numbers.format(matters.length), total: numbers.format(list.total) }) : t.all}
                <ArrowRight className="size-4 rtl:-scale-x-100" aria-hidden />
              </Link>
            </p>
          </>
        )}
      </div>
      <svg ref={svg} aria-hidden className="now-wire" />
    </section>
  );
}

/** A report's line: from the day it was reported, through now, to its deadline. The words beside it say the same. */
function Track({ matter, now, range, flag }: { matter: Matter; now: Date; range: Range; flag: string }) {
  const from = Math.min(NOW_AT, placeOn(range, matter.born, now));
  const to = matter.due ? placeOn(range, matter.due.at, now) : NOW_AT;
  const off = !!matter.due && beyond(range, matter.due.at, now);
  return (
    <span aria-hidden className="now-track" data-track={matter.id} data-from={from} data-to={to} style={{ "--from": `${from}%`, "--to": `${to}%` } as CSSProperties}>
      <span className="now-was" />
      {matter.due && <span className={matter.due.late ? "now-over" : "now-will"} />}
      <span className="now-born" />
      {matter.due && (off ? <ChevronRight className="now-more size-5 rtl:-scale-x-100" /> : <span className="now-flag">{flag}</span>)}
    </span>
  );
}

/** The axis: a few days or hours either side of now, in the hospital's time. */
function Marks({ lang, zone, now, range }: { lang: Locale; zone: string; now: Date; range: Range }) {
  const { from, to, step } = RANGES[range];
  // The clock as the reader's language writes it, like every other time in the app.
  const clock = dateTimeFormat(lang, zone, { timeStyle: "short" });
  const hourOnly = dateTimeFormat(lang, zone, { hour: "numeric" });
  const clockHour = dateTimeFormat("en", zone, { hour: "2-digit", hourCycle: "h23" });
  const parts = Object.fromEntries(dateTimeFormat("en", zone, { hour: "2-digit", minute: "2-digit", hourCycle: "h23", weekday: "short" }).formatToParts(now).map((p) => [p.type, p.value]));
  // Back to the last midnight, and for the month to its Monday.
  let hours = -(Number(parts.hour) + Number(parts.minute) / 60);
  if (range === "month") hours -= 24 * Math.max(0, ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(parts.weekday));
  while (hours > from) hours -= step;
  const marks: { x: number; text: string }[] = [];
  for (let h = hours + step; h < to; h += step) {
    const x = ((h - from) / (to - from)) * 100;
    if (x < 5 || x > 95 || Math.abs(x - NOW_AT) < (range === "month" ? 17 : 13)) continue;
    const moment = new Date(now.getTime() + h * HOUR);
    // Midnight is named by its day, an hour off or not when the clocks change.
    const midnight = Number(clockHour.format(moment)) < 6;
    const text =
      range === "month"
        ? dateTimeFormat(lang, zone, { day: "numeric", month: "short" }).format(moment)
        : range === "week" || midnight
          ? dateTimeFormat(lang, zone, { weekday: "short" }).format(moment)
          : hourOnly.format(moment);
    marks.push({ x, text });
  }
  return (
    <div aria-hidden className="now-axis">
      <div>
        {marks.map((m) => (
          <i key={m.x} style={{ insetInlineStart: `${m.x}%` }}>
            {m.text}
          </i>
        ))}
        <b>{clock.format(now)}</b>
      </div>
    </div>
  );
}
