"use client";

import { ArrowRight, Mic } from "lucide-react";
import Link from "next/link";
import { useMemo, type CSSProperties, type ReactNode } from "react";
import { can, useSession } from "@/components/shell/session";
import type { Locale } from "@/i18n/config";
import type { Dictionary } from "@/i18n/dictionaries";
import { dateTimeFormat, durationFormat, fill, numberFormat, pluralFormat } from "@/lib/format";
import type { OrgUnit, Session } from "@/lib/identity";
import { pick, type Localized } from "@/lib/localized";
import { todayIn } from "@/lib/policies";
import { useReads } from "@/lib/reads";
import { useMinute } from "@/lib/use-minute";
import { rowsOf } from "@/lib/wall";
import { mattersOf } from "./matters";
import { datedOf, FEATURES, featuresOf, hasCalendar, lateOf, latePath, pathsOf, reportsUnit, startOf, type Dated, type Feature, type WallReads } from "./wall-data";
import { panelOf, type Panel, type WallText } from "./wall-panels";

/** Beside "how things stand": three, and the panels have the rest. */
const NEXT = 3;

type Row = { key: string; when: string; title: string; from: string; href: string; button: string; tone?: "late" | "mine" };

/** A moment's day on the client's calendar, as the API writes one. */
function dayFormatIn(timeZone: string) {
  const days = dateTimeFormat("en-CA", timeZone, { year: "numeric", month: "2-digit", day: "2-digit" });
  return (moment: Date) => {
    const parts = Object.fromEntries(days.formatToParts(moment).map((p) => [p.type, p.value]));
    return `${parts.year}-${parts.month}-${parts.day}`;
  };
}

/** When a dated thing is due, in as few words as say it: "Tomorrow", "Monday", "13 Jan"; how late, once it is. */
function whenFormat(lang: string, today: string, now: Date, t: WallText) {
  const relative = new Intl.RelativeTimeFormat(new Intl.Locale(lang, { numberingSystem: "latn" }).toString(), { numeric: "auto" });
  const weekday = dateTimeFormat(lang, "UTC", { weekday: "long" });
  const short = dateTimeFormat(lang, "UTC", { day: "numeric", month: "short" });
  const lasting = durationFormat(lang);
  return ({ days, state, at }: Dated) => {
    if (state === "late") {
      const hours = at ? Math.max(1, Math.floor((now.getTime() - at.getTime()) / 3_600_000)) : 24 * -days;
      return fill(t.lateBy, { time: hours < 48 && at ? lasting(hours, "hour") : lasting(Math.max(1, Math.floor(hours / 24)), "day") });
    }
    if (days < 2) return relative.format(days, "day");
    return (days < 7 ? weekday : short).format(new Date(Date.parse(`${today}T00:00:00Z`) + days * 86_400_000));
  };
}

/** The first steps of an organization with nothing recorded, for those who may take them. */
function stepsFor(session: Session, lang: string, t: WallText): Row[] {
  const everywhere = (p: string) => session.scope?.[p] === "all";
  const ready = session.tenant.industryProfile === "infosec" && (["policies.manage", "risks.manage", "training.manage"] as const).some(everywhere);
  const steps: [keyof WallText["steps"], string, boolean][] = [
    ["link", "/admin/settings", session.tenant.publicReporting && can(session, "settings.manage")],
    ["report", "/incidents/new", !(session.tenant.publicReporting && can(session, "settings.manage")) && session.tenant.modules.includes("incidents") && can(session, "incidents.report")],
    ["starter", "/admin/starter", ready],
    ["document", "/policies/new", !ready && session.tenant.modules.includes("policies") && can(session, "policies.manage")],
    ["people", "/admin/users/new", can(session, "users.manage")],
  ];
  return steps
    .filter(([, , may]) => may)
    .map(([key, path], k) => ({ key, when: fill(t.step, { count: numberFormat(lang).format(k + 1) }), title: t.steps[key].title, from: t.steps[key].text, href: `/${lang}${path}`, button: t.go }));
}

/**
 * The first screen (docs/specs/live-wall.md): what Trustline is, how things
 * stand now, then every feature this person may open as a live panel with
 * its own figure, drawing and next date. On a quiet day it shows what comes
 * next; with nothing recorded yet, how to begin.
 */
export function LiveWall({
  lang,
  title,
  about,
  t,
  clock,
  measureNames,
  kinds,
  loading,
}: {
  lang: Locale;
  title: string;
  about: Dictionary["dashboard"]["about"];
  t: WallText;
  clock: Dictionary["dashboard"]["clock"];
  measureNames: Dictionary["reports"]["measures"];
  kinds: Dictionary["calendar"]["kinds"];
  loading: string;
}) {
  const session = useSession();
  const now = useMinute();
  const zone = session.tenant.timeZone;
  const today = now ? todayIn(zone) : null;
  const features = useMemo(() => featuresOf(session), [session]);
  const shown = useMemo(() => new Set(features.map((f) => f.key)), [features]);
  // Someone who reads the reports of some units only is shown one of them, named.
  const { units } = useReads<{ units: OrgUnit[] }>({ units: Array.isArray(session.scope?.["reports.view"]) ? "/org-units" : null });
  const unit = reportsUnit(session, units);
  const paths = pathsOf(session, shown, today, lang, unit?.id ?? null);
  const got = useReads<WallReads>(paths);

  const numbers = numberFormat(lang);
  const plural = pluralFormat(lang);
  const said = (forms: Parameters<typeof plural>[0], n: number) => fill(plural(forms, n), { count: numbers.format(n) });
  const inLang = (text: Localized | null | undefined) => pick(text, lang, session.tenant.defaultLocale);

  const matters = now && got.openReports ? mattersOf(got.openReports.items, session, now) : [];
  const dated = today ? datedOf(session, got, matters, shown, today, lang, dayFormatIn(zone)) : [];
  const standing = lateOf(session, got, dated, paths);
  const when = now && today ? whenFormat(lang, today, now, t) : () => "";

  const panels = features.map(({ key, item }) => ({
    key,
    item,
    panel: today
      ? panelOf(key, { got, dated, late: standing.late[key], lang, today, session, t, clock, measureNames, inLang, unit: unit && inLang(unit.name) })
      : ({ state: "loading", art: null } satisfies Panel),
  }));
  // What only follows from the rest, and the assistant, do not make an organization a used one.
  const counted = panels.filter((p) => !(["assistant", "reports", "investigations"] as Feature[]).includes(p.key));
  // Only someone who sees the whole organization can tell that it is empty.
  const seesAll = ["incidents.view", "policies.manage", "risks.manage", "settings.manage", "users.manage"].some((p) => session.scope?.[p] === "all");
  const steps = seesAll && counted.length > 0 && counted.every((p) => p.panel.state === "none") ? stepsFor(session, lang, t) : [];

  // Late first, the oldest of all at the top; then what waits for the reader; then what comes next.
  const nameOf = (f: Feature) => about.features[f].name;
  const rowOf = (d: Dated): Row => ({
    key: d.id,
    when: when(d),
    title: d.title,
    // Which date it is says more than the feature: a review, or an expiry.
    from: d.kind ? kinds[d.kind] : nameOf(d.feature),
    href: d.href,
    button: d.ask === "triage" ? t.decide : d.ask === "sign" ? t.sign : t.open,
    tone: d.state === "late" ? "late" : d.state === "mine" ? "mine" : undefined,
  });
  // Late things that no date in the calendar's two months shows: older ones first of all, people's training after the dated ones.
  const undated = features.flatMap(({ key }): Row[] =>
    standing.late[key] > 0 && key !== "incidents" && (got.before || !hasCalendar(session)) && !dated.some((d) => d.feature === key && d.state === "late")
      ? [{ key: `late:${key}`, when: t.lateNow, title: fill(t.countOf, { name: nameOf(key), count: numbers.format(standing.late[key]) }), from: t.seeList, href: latePath(key, lang), button: t.open, tone: "late" }]
      : [],
  );
  const approvals = got.waiting?.approvals;
  const toApprove = ([
    ["policies", approvals?.documents, "/policies/awaiting"],
    ["risks", approvals?.risks, "/risks/mine"],
    ["investigations", approvals?.investigations, "/investigations"],
    ["committees", approvals?.committeeMinutes, "/committees"],
    ["reports", approvals?.reportPacks, "/reports"],
  ] as const).flatMap(([key, n, path]): Row[] =>
    n && shown.has(key) ? [{ key: `approve:${key}`, when: t.waitsNow, title: fill(t.toApprove, { count: numbers.format(n) }), from: nameOf(key), href: `/${lang}${path}`, button: t.open, tone: "mine" }] : [],
  );
  const mine = dated.filter((d) => d.state === "mine");
  const waits = mine.length + (approvals?.total ?? 0);
  const coming = dated.filter((d) => d.state === "coming");
  const week = [...mine, ...coming].filter((d) => d.days <= 7).length;
  const rows = steps.length > 0 ? steps : [...undated.filter((r) => r.key !== "late:training"), ...dated.filter((d) => d.state === "late").map(rowOf), ...undated.filter((r) => r.key === "late:training"), ...mine.filter((d) => d.ask).map(rowOf), ...toApprove, ...mine.filter((d) => !d.ask).map(rowOf), ...coming.map(rowOf)].slice(0, NEXT);

  // Someone who only reports is sent no deadline of their reports, and a reviewer from outside no dates: neither is told that nothing is late.
  const judges = hasCalendar(session) && (!shown.has("incidents") || can(session, "incidents.view") || can(session, "incidents.triage"));
  const heading: ReactNode =
    steps.length > 0 ? (
      t.ready
    ) : standing.total > 0 ? (
      <>
        <em>{said(t.late, standing.total)}</em> {waits > 0 && said(t.waits, waits)}
      </>
    ) : !today || !standing.known ? (
      loading
    ) : standing.failed ? (
      t.loadError
    ) : !judges ? (
      waits > 0 ? said(t.waits, waits) : t.waitsNone
    ) : (
      <>
        {t.lateNone} {waits > 0 && said(t.waits, waits)}
      </>
    );
  const under = steps.length > 0 ? t.readyHelp : standing.total > 0 ? t.oldest : !today || !standing.known || standing.failed || !hasCalendar(session) ? null : week > 0 ? said(t.week, week) : t.weekNone;

  const has = (key: Feature) => shown.has(key);
  const what = !has("incidents") ? about.other : has("investigations") && has("policies") && has("training") ? about.whole : about.reporting;
  const wide = rowsOf(features.map((f) => FEATURES[f.key].wide), 12);
  const laptop = rowsOf(features.map((f) => FEATURES[f.key].laptop), 12);
  const tablet = rowsOf(features.map((f) => FEATURES[f.key].tablet), 2);

  return (
    <section aria-label={title} data-look={session.tenant.look ?? "calm"} data-mood={standing.total > 0 ? "late" : "calm"} className="live-wall print:hidden">
      <div aria-hidden className="wall-sky">
        <u />
        <u />
        <u />
      </div>
      <div className="wall-open">
        <div>
          <h1>{about.title}</h1>
          <p>{what}</p>
        </div>
        <div className="wall-now">
          <div>
            <h2 aria-live="polite">{heading}</h2>
            {under && <p>{under}</p>}
          </div>
          {rows.length > 0 ? (
            <ul>
              {rows.map((r, k) => (
                <li key={r.key}>
                  <Link href={r.href}>
                    <span data-tone={r.tone} className="wall-when">
                      {r.when}
                    </span>
                    <span className="wall-what">
                      <b>
                        <bdi>{r.title}</bdi>
                      </b>
                      <small>{r.from}</small>
                    </span>
                    <span data-main={k === 0 || undefined} className="wall-go">
                      {r.button}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            standing.known &&
            has("incidents") &&
            can(session, "incidents.report") && (
              <p>
                <Link href={`/${lang}/incidents/new`} data-main className="wall-go">
                  <Mic aria-hidden />
                  {t.report}
                </Link>
              </p>
            )
          )}
        </div>
      </div>
      <ul aria-label={about.list} className="wall-panels">
        {panels.map(({ key, item: { href, icon: Icon }, panel }, k) => {
          const next = dated.find((d) => d.feature === key && (d.state === "coming" || d.state === "mine"));
          const start = startOf(key, session);
          return (
            <li
              key={key}
              data-state={panel.state}
              data-late={(panel.state === "live" && panel.late) || undefined}
              style={
                {
                  "--w": wide[k].share,
                  "--wn": wide[k].beside,
                  "--l": laptop[k].share,
                  "--ln": laptop[k].beside,
                  "--t": tablet[k].share,
                  "--tn": tablet[k].beside,
                } as CSSProperties
              }
            >
              <h3>
                <Icon aria-hidden />
                <Link href={`/${lang}${href}`}>{nameOf(key)}</Link>
              </h3>
              <p className="wall-text">{about.features[key].text}</p>
              {panel.state === "live" ? (
                <div className={panel.split ? "wall-split" : undefined}>
                  <div>
                    {panel.figure !== undefined && (
                      <p className="wall-figure">
                        <b>{panel.figure}</b>
                        <span>
                          {panel.bits.map((bit, j) => (
                            <span key={bit.text}>
                              {j > 0 && <i aria-hidden> · </i>}
                              {bit.late ? <em>{bit.text}</em> : bit.text}
                            </span>
                          ))}
                        </span>
                      </p>
                    )}
                    {panel.split && <Lines next={next && { title: next.title, when: when(next) }} label={t.next} lines={panel.lines} />}
                    {key === "assistant" && (
                      <p className="wall-start">
                        {t.start.assistant}
                        <ArrowRight aria-hidden />
                      </p>
                    )}
                  </div>
                  {panel.art}
                  {!panel.split && <Lines next={next && { title: next.title, when: when(next) }} label={t.next} lines={panel.lines} />}
                </div>
              ) : (
                <>
                  {panel.state === "none" && start ? (
                    <Link href={`/${lang}${start.path}`} className="wall-start">
                      {start.ready ? t.startReady[key as keyof WallText["startReady"]] : t.start[key]}
                      <ArrowRight aria-hidden />
                    </Link>
                  ) : (
                    <p className="wall-text">{panel.state === "loading" ? loading : panel.state === "failed" ? t.panelError : key === "investigations" || key === "reports" ? t.start[key] : t.nothing}</p>
                  )}
                  <div className="wall-ghost">{panel.art}</div>
                </>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Under a panel's figure: its next date, the day first so that a long title cannot cut it off, then what else it says. */
function Lines({ next, label, lines = [] }: { next?: { title: string; when: string }; label: string; lines?: ReactNode[] }) {
  return (
    <>
      {next && (
        <p className="wall-next">
          {label} {next.when} ·{" "}
          <b>
            <bdi>{next.title}</bdi>
          </b>
        </p>
      )}
      {lines.map((line, k) => (
        <p key={k} className="wall-next">
          {line}
        </p>
      ))}
    </>
  );
}
