"use client";

import { FileText, GraduationCap, ListChecks, SearchCheck, ShieldAlert, TriangleAlert, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { ArrowRight, Check, Circle, CircleCheck, Info } from "lucide-react";
import { ActionTasks } from "./action-tasks";
import { CalendarCard } from "./calendar-card";
import { RiskTasks } from "./risk-tasks";
import { IncidentPills } from "@/components/incidents/pills";
import type { IncidentsText } from "@/components/incidents/types";
import { can, useSession } from "@/components/shell/session";
import { hasModule } from "@/components/shell/subscription";
import {
  dashboardPanels,
  dashboardTiles,
  type DashboardGroup,
  type DashboardTileKey,
} from "@/config/navigation";
import { PageHeader } from "@/components/ui/page-header";
import { Skeleton } from "@/components/ui/states";
import { useUiWords } from "@/components/ui/words";
import { EmptyState, Panel } from "@/components/ui/panel";
import type { Locale } from "@/i18n/config";
import type { Dictionary } from "@/i18n/dictionaries";
import { api } from "@/lib/api";
import {
  clockOf,
  dateTimeFormat,
  fill,
  numberFormat,
  percentFormat,
} from "@/lib/format";
import { incidentsPath } from "@/lib/incident-filters";
import type { IncidentList, IncidentSummary } from "@/lib/incidents";
import { libraryPath, type PolicySummary } from "@/lib/policies";
import { registerPath, type RiskSummaryFigures } from "@/lib/risks";
import { isReviewer } from "@/lib/identity";
import { pick } from "@/lib/localized";

type Loaded = { summary: IncidentSummary; recent: IncidentList };

type Tile = {
  key: DashboardTileKey;
  /** What a live tile shows once loaded; null when there is nothing to show. */
  figure?: string | null;
  /** Live: its figure comes from the API. The others are not built yet. */
  live?: boolean;
  /** What the figure counts, when the label alone does not say. */
  help?: string;
  /** Where the incidents behind the figure are listed. */
  href?: string;
  /** Drawn so it cannot be missed. */
  alert?: boolean;
  /** Where the figure stands against the target the business set. */
  measure?: { met: boolean | null; text: string };
  /**
   * A share drawn as a bar under the figure, on wide screens, with the
   * target marked on it: for shares where more is better. Out of 100.
   */
  meter?: { value: number; target?: number; met?: boolean | null };
};

/** Each module's mark, beside its figures and its heading on wide screens. */
const GROUP_ICON: Record<DashboardGroup, LucideIcon> = {
  incidents: TriangleAlert,
  investigations: SearchCheck,
  actions: ListChecks,
  documents: FileText,
  risks: ShieldAlert,
  training: GraduationCap,
};

/**
 * Rows for `n` tiles, at most `most` to a row and as even as can be
 * (5 → 3 + 2, 7 → 4 + 3), so a grid never ends in a hole.
 */
function rowSizes(n: number, most: number): number[] {
  if (n <= 0) return [];
  const rows = Math.ceil(n / most);
  const size = Math.floor(n / rows);
  const extra = n % rows;
  return Array.from({ length: rows }, (_, r) => size + (r < extra ? 1 : 0));
}

/**
 * Each tile's share of a 60-column row (60 divides by 1 to 6): in a row of
 * three each takes 20, in a row of two 30. Fuller rows come first.
 */
function spansOf(n: number, most: number): number[] {
  return rowSizes(n, most).flatMap((size) => Array.from({ length: size }, () => 60 / size));
}

/**
 * Where each module's figures go on wide screens, on one 60-column grid for
 * the whole page. Modules are laid side by side in their order, as many to
 * a row as their tiles fit in `most` (four from 1024 pixels, six from
 * 1536), each as wide as its share of the row, so every tile in a row is
 * the same width. A module with more tiles than fit has rows of its own,
 * as even as can be. A short last row is not stretched past `most` × 2/3
 * tiles, so one figure never runs the width of the screen.
 */
function placeGroups(counts: number[], most: number): { span: number; tiles: number[] }[] {
  const out: { span: number; tiles: number[] }[] = [];
  const least = Math.ceil((most * 2) / 3);
  let row: number[] = [];
  const close = () => {
    const used = row.reduce((sum, n) => sum + counts[n], 0);
    const room = Math.max(used, least);
    for (const n of row) {
      out[n] = { span: (60 * counts[n]) / room, tiles: Array.from({ length: counts[n] }, () => 60 / counts[n]) };
    }
    row = [];
  };
  counts.forEach((count, n) => {
    if (count > most) {
      close();
      out[n] = { span: 60, tiles: spansOf(count, most) };
      return;
    }
    if (row.reduce((sum, m) => sum + counts[m], 0) + count > most) close();
    row.push(n);
  });
  close();
  return out;
}

/**
 * The tiles' grid: two to a row on phones and tablets, as always; from
 * 1024 pixels a 60-column grid that each tile spans its given share of
 * (`lg` from 1024 pixels, `wide` from 1536), so every row is full.
 */
function TileGrid({ tiles, lg, wide, render }: { tiles: Tile[]; lg: number[]; wide: number[]; render: (tile: Tile, span: CSSProperties) => ReactNode }) {
  return (
    <dl className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-[repeat(60,minmax(0,1fr))] lg:gap-4">
      {tiles.map((tile, n) =>
        render(tile, { "--span-lg": lg[n], "--span-wide": wide[n] } as CSSProperties),
      )}
    </dl>
  );
}

/**
 * The dashboard. Incident figures are live; the rest is not built yet.
 * Each tile and panel shows only while its module is on.
 */
export function DashboardView({
  lang,
  t,
  i,
  c,
}: {
  lang: Locale;
  t: Dictionary["dashboard"];
  i: IncidentsText;
  /** The calendar's words, for the "Next 14 days" card. */
  c: Dictionary["calendar"];
}) {
  const session = useSession();
  const ui = useUiWords();
  // One mark for "no figure", in every tile.
  const noFigure = ui?.noFigure ?? "";
  const [data, setData] = useState<Loaded | null>(null);
  const [problem, setProblem] = useState(false);
  const numbers = numberFormat(lang);
  const percent = percentFormat(lang);
  // On the hospital's clock, not this device's.
  const dates = dateTimeFormat(lang, session.tenant.timeZone);
  // A clock figure with its unit beside it: "1:36 min".
  const duration = (seconds: number) => {
    const { unit, time } = clockOf(seconds);
    return fill(t.clock[unit], { time });
  };

  const incidentsOn = hasModule(session, "incidents");
  const policiesOn = hasModule(session, "policies");
  const risksOn = hasModule(session, "risks");
  const [risks, setRisks] = useState<RiskSummaryFigures | null>(null);
  // Training compliance, for readers of training (quality review 5, T1).
  const trainingOn = hasModule(session, "training") && (can(session, "training.view") || can(session, "training.manage"));
  // Sentinel events without an approved investigation, and overdue ones, for
  // those who read investigations: the Investigations page's own lists.
  const investigationsOn =
    hasModule(session, "investigations") && (can(session, "investigations.view") || can(session, "investigations.manage"));
  const [investigations, setInvestigations] = useState<{ untracked: number; pastDeadline: number; overdue: number } | null>(null);
  const [investigationsDone, setInvestigationsDone] = useState(false);
  useEffect(() => {
    if (!investigationsOn) return;
    let current = true;
    Promise.all([
      api<{ items: { pastDeadline: boolean }[]; total: number }>("/investigations/sentinel-events"),
      api<{ total: number }>("/investigations?overdue=true&pageSize=1"),
    ]).then(
      ([sentinel, overdue]) => {
        if (!current) return;
        setInvestigations({ untracked: sentinel.total, pastDeadline: sentinel.items.filter((x) => x.pastDeadline).length, overdue: overdue.total });
        setInvestigationsDone(true);
      },
      () => current && setInvestigationsDone(true),
    );
    return () => {
      current = false;
    };
  }, [investigationsOn]);
  const [trainingDone, setTrainingDone] = useState(false);
  const [training, setTraining] = useState<{ value: number | null; target: number; met: boolean | null; expiring: number } | null>(null);
  useEffect(() => {
    if (!trainingOn) return;
    let current = true;
    api<{ measure: { value: number | null; target: number; met: boolean | null }; total: { expiring: number } }>("/training/compliance?by=unit").then(
      (next) => {
        if (!current) return;
        setTraining({ ...next.measure, expiring: next.total.expiring });
        setTrainingDone(true);
      },
      () => current && setTrainingDone(true),
    );
    return () => {
      current = false;
    };
  }, [trainingOn]);
  // How many risk tasks wait for the reader; null until known or when unknown.
  const [riskTasks, setRiskTasks] = useState<number | null>(null);
  const [actionTasks, setActionTasks] = useState<number | null>(null);
  const [risksProblem, setRisksProblem] = useState(false);

  // Overdue actions are counted over the actions on risks the reader sees.
  useEffect(() => {
    if (!risksOn) return;
    let current = true;
    api<RiskSummaryFigures>("/risks/summary")
      .then((next) => {
        if (!current) return;
        setRisks(next);
        setRisksProblem(false);
      })
      .catch(() => current && setRisksProblem(true));
    return () => {
      current = false;
    };
  }, [risksOn]);
  const [policies, setPolicies] = useState<PolicySummary | null>(null);
  const [policiesProblem, setPoliciesProblem] = useState(false);

  useEffect(() => {
    if (!policiesOn) return;
    let current = true;
    api<PolicySummary>("/policies/summary")
      .then((next) => {
        if (!current) return;
        setPolicies(next);
        setPoliciesProblem(false);
      })
      .catch(() => current && setPoliciesProblem(true));
    return () => {
      current = false;
    };
  }, [policiesOn]);

  useEffect(() => {
    // Nothing to ask for when the client has no incidents.
    if (!incidentsOn) return;
    let current = true;
    Promise.all([
      api<IncidentSummary>("/incidents/summary"),
      api<IncidentList>("/incidents?page=1&pageSize=5"),
    ])
      .then(([summary, recent]) => {
        if (!current) return;
        setData({ summary, recent });
        setProblem(false);
      })
      .catch(() => current && setProblem(true));
    return () => {
      current = false;
    };
  }, [incidentsOn]);

  const summary = data?.summary;
  const count = (n: number | undefined) =>
    n === undefined ? undefined : numbers.format(n);
  const median = summary?.medianSecondsToReport;
  const onTime = summary?.triagedOnTime;
  // "The last 30 days" as the API counted them: days on the hospital's
  // calendar. The list takes the same two days, so a figure and the list
  // behind it cover the same reports.
  const last30Days = summary?.last30Days
    ? incidentsPath(lang, summary.last30Days)
    : undefined;
  // How long reporting takes says something about the form, not about one
  // person's own reports: it is for the people who handle incidents.
  const handles =
    can(session, "incidents.triage") || can(session, "incidents.view");
  const looksAfterDocuments =
    can(session, "policies.manage") || can(session, "policies.view_all");
  // The API's shares come to one decimal place: "4.5%".
  const share = (value: number) =>
    new Intl.NumberFormat(
      new Intl.Locale(lang, { numberingSystem: "latn" }).toString(),
      { style: "percent", maximumFractionDigits: 1 },
    ).format(value / 100);

  const drawn: Tile[] = [
    // Each count links to the list of exactly the incidents it counts.
    {
      key: "openIncidents",
      live: true,
      figure: count(summary?.open),
      href: incidentsPath(lang, { open: true }),
    },
    {
      key: "awaitingTriage",
      live: true,
      figure: count(summary?.awaitingTriage),
      // The ones that have waited longest come first.
      href: incidentsPath(lang, { status: "new", sort: "oldest" }),
    },
    {
      key: "seriousOpen",
      live: true,
      figure: count(summary?.serious),
      help: t.seriousHelp,
      href: incidentsPath(lang, { open: true, serious: true, sort: "harm" }),
      alert: !!summary && summary.serious > 0,
    },
    // Deadlines and how reporting goes are for the people who handle
    // incidents: someone who only reports is sent no deadline at all.
    ...(handles
      ? [
          {
            key: "overdueIncidents" as const,
            live: true,
            figure: count(summary?.overdue),
            help: t.overdueHelp,
            // The most overdue first.
            href: incidentsPath(lang, { overdue: true, sort: "due" }),
            alert: !!summary && summary.overdue > 0,
          },
          {
            key: "triagedOnTime" as const,
            live: true,
            // Null when nothing reported in those days has been triaged.
            figure:
              onTime === undefined
                ? undefined
                : onTime === null
                  ? null
                  : percent(onTime),
            help: t.triagedOnTimeHelp,
            href: last30Days,
            meter: typeof onTime === "number" ? { value: onTime } : undefined,
          },
          {
            key: "timeToReport" as const,
            live: true,
            figure:
              median === undefined
                ? undefined
                : median === null
                  ? null
                  : duration(median),
            help: t.timeToReportHelp,
            href: last30Days,
          },
        ]
      : []),
    risksOn
      ? {
          key: "overdueActions" as const,
          live: true,
          figure: count(risks?.overdueActions.count),
          help: risks
            ? fill(t.overdueActionsHelp, {
                percent:
                  risks.overdueActions.percent === null ? noFigure : share(risks.overdueActions.percent),
                of: numbers.format(risks.overdueActions.of),
              })
            : undefined,
          href: `/${lang}/risks/mine`,
          alert:
            !!risks &&
            risks.overdueActions.percent !== null &&
            risks.overdueActions.percent >= risks.overdueActions.target,
          measure: risks
            ? {
                met:
                  risks.overdueActions.percent === null
                    ? null
                    : risks.overdueActions.percent < risks.overdueActions.target,
                text: fill(t.pastReviewTarget, { target: share(risks.overdueActions.target) }),
              }
            : undefined,
        }
      : { key: "overdueActions" as const },
    // Training, over the people the reader reads the training of.
    ...(trainingOn
      ? [
          {
            key: "trainingCompliance" as const,
            live: true,
            figure: training ? (training.value === null ? noFigure : share(training.value)) : undefined,
            help: t.trainingComplianceHelp,
            href: `/${lang}/training/compliance`,
            alert: training?.met === false,
            meter:
              training && training.value !== null
                ? { value: training.value, target: training.target, met: training.met }
                : undefined,
            measure: training
              ? { met: training.met, text: fill(t.trainingTarget, { target: share(training.target) }) }
              : undefined,
          },
          {
            key: "trainingExpiring" as const,
            live: true,
            figure: training ? count(training.expiring) : undefined,
            help: t.trainingExpiringHelp,
            href: `/${lang}/training/compliance`,
          },
        ]
      : []),
    ...(investigationsOn
      ? [
          {
            key: "sentinelUntracked" as const,
            live: true,
            figure: investigations ? count(investigations.untracked) : undefined,
            help: investigations ? fill(t.sentinelUntrackedHelp, { past: count(investigations.pastDeadline) ?? "" }) : undefined,
            href: `/${lang}/investigations`,
            alert: !!investigations && investigations.pastDeadline > 0,
          },
          {
            key: "overdueInvestigations" as const,
            live: true,
            figure: investigations ? count(investigations.overdue) : undefined,
            help: t.overdueInvestigationsHelp,
            href: `/${lang}/investigations?overdue=true`,
            alert: !!investigations && investigations.overdue > 0,
          },
        ]
      : []),
    // The risk figures, over the risks the reader reads.
    ...(risksOn
      ? (() => {
          const notAddressed = risks?.measures?.["risks.not_addressed"];
          const pastReview = risks?.measures?.["risks.past_review"];
          return [
            {
              key: "highAndExtremeRisks" as const,
              live: true,
              figure: count(risks?.highAndExtreme),
              help: risks?.proposalsHighOrExtreme
                ? fill(ui?.joined ?? "{first} {second}", {
                    first: t.highAndExtremeHelp,
                    second: fill(t.proposalsHighOrExtreme, { count: numbers.format(risks.proposalsHighOrExtreme) }),
                  })
                : t.highAndExtremeHelp,
              href: registerPath(lang, {}),
            },
            {
              key: "risksNotAddressed" as const,
              live: true,
              figure: notAddressed ? count(notAddressed.value ?? 0) : count(risks?.aboveToleranceNotAddressed),
              help: t.risksNotAddressedHelp,
              href: registerPath(lang, { notAddressed: true }),
              alert: !!notAddressed && notAddressed.met === false,
              measure: notAddressed
                ? {
                    met: notAddressed.met,
                    text: fill(t.atMostTarget, { target: numbers.format(notAddressed.target ?? 0) }),
                  }
                : undefined,
            },
            {
              key: "risksPastReview" as const,
              live: true,
              figure: pastReview ? (pastReview.value === null ? null : share(pastReview.value)) : count(risks?.reviewsOverdue),
              help: pastReview
                ? fill(t.risksPastReviewHelp, {
                    count: numbers.format(pastReview.numerator ?? 0),
                    of: numbers.format(pastReview.denominator ?? 0),
                  })
                : undefined,
              href: registerPath(lang, { review: "overdue", sort: "next_review" }),
              alert: !!pastReview && pastReview.met === false,
              measure: pastReview
                ? {
                    met: pastReview.met,
                    text: fill(t.pastReviewTarget, { target: share(pastReview.target ?? 0) }),
                  }
                : undefined,
            },
          ];
        })()
      : []),
    // Review dates are for those who look after documents; what awaits a
    // person is for everyone.
    ...(looksAfterDocuments
      ? [
          {
            key: "documentsPastReview" as const,
            live: true,
            figure: count(policies?.pastReview.count),
            help: policies
              ? fill(t.pastReviewHelp, {
                  percent: policies.pastReview.percent === null ? noFigure : share(policies.pastReview.percent),
                  of: numbers.format(policies.pastReview.of),
                })
              : undefined,
            href: libraryPath(lang, { review: "overdue", sort: "next_review" }),
            alert: !!policies && policies.pastReview.met === false,
            measure: policies
              ? {
                  met: policies.pastReview.met,
                  text: fill(t.pastReviewTarget, {
                    target: share(policies.pastReview.target),
                  }),
                }
              : undefined,
          },
          {
            key: "policiesDue" as const,
            live: true,
            figure: count(policies?.dueWithin30Days),
            help: t.policiesDueHelp,
            href: libraryPath(lang, { review: "due", sort: "next_review" }),
          },
        ]
      : []),
    ...(can(session, "policies.approve")
      ? [
          {
            key: "awaitingMyApproval" as const,
            live: true,
            figure: count(policies?.awaitingMyApproval),
            href: `/${lang}/policies/awaiting`,
          },
        ]
      : []),
    {
      key: "awaitingMyAcknowledgement",
      live: true,
      figure: count(policies?.awaitingMyAcknowledgement),
      href: libraryPath(lang, { awaitingMyAcknowledgement: true }),
    },
    // The share of people asked who have acknowledged, for those who may
    // see acknowledgement figures.
    ...(policies?.acknowledgement
      ? [
          {
            key: "acknowledgementCompletion" as const,
            live: true,
            figure:
              policies.acknowledgement.percent === null
                ? null
                : share(policies.acknowledgement.percent),
            // Over the acknowledgements already due; today's figure over
            // everyone asked comes second.
            help: fill(t.acknowledgementHelp, {
              acknowledged: numbers.format(policies.acknowledgement.acknowledged),
              targeted: numbers.format(policies.acknowledgement.targeted),
              live:
                policies.acknowledgement.live.percent === null
                  ? noFigure
                  : share(policies.acknowledgement.live.percent),
            }),
            href: `/${lang}/policies/overdue`,
            alert: policies.acknowledgement.met === false,
            meter:
              policies.acknowledgement.percent === null
                ? undefined
                : {
                    value: policies.acknowledgement.percent,
                    target: policies.acknowledgement.target,
                    met: policies.acknowledgement.met,
                  },
            measure: {
              met: policies.acknowledgement.met,
              text: fill(t.acknowledgementTarget, {
                target: share(policies.acknowledgement.target),
              }),
            },
          },
        ]
      : []),
  ];
  // In the order the configuration gives, for the modules the client has.
  const tiles = dashboardTiles
    .filter(({ module }) =>
      (Array.isArray(module) ? module : [module]).some((m) => hasModule(session, m)),
    )
    .flatMap(({ key }) => drawn.filter((tile) => tile.key === key));
  const showRecent = hasModule(session, dashboardPanels.recentIncidents);
  // The incidents assigned to the reader, and their risk work.
  // Actions are worked by their owners whatever the modules, so everyone
  // who works here has this panel; a reviewer from outside does not.
  const showTasks = !isReviewer(session);
  // Reports waiting for triage, for those who triage: theirs to do.
  const triager = incidentsOn && can(session, "incidents.triage");
  const triageWaiting = triager ? (summary?.awaitingTriage ?? 0) : 0;
  const nothingWaits =
    (!incidentsOn || summary?.assignedToMe === 0) &&
    triageWaiting === 0 &&
    (!risksOn || riskTasks === 0) &&
    actionTasks === 0;
  // While a live figure is on its way, or could not be fetched.
  const pending = problem ? t.loadError : i.loading;
  const policiesPending = policiesProblem ? t.policiesLoadError : i.loading;

  // Work waiting for this person, when there is any.
  // Reports awaiting triage wait for those who triage, not for everyone who reads the figure.
  const waiting = new Set<DashboardTileKey>([...(triager ? (["awaitingTriage"] as const) : []), "awaitingMyApproval", "awaitingMyAcknowledgement"]);
  const above = (figure: string | null | undefined) => !!figure && Number(figure.replace(/[^\d.]/g, "")) > 0;
  const attention = tiles.filter((x) => x.alert || (waiting.has(x.key) && above(x.figure)));
  const groupOrder: DashboardGroup[] = ["incidents", "investigations", "actions", "documents", "risks", "training"];
  const groups = groupOrder
    .map((key) => ({
      key,
      // A tile shown under "Needs your attention" is not shown again here.
      tiles: tiles.filter((x) => !attention.includes(x) && dashboardTiles.find((d) => d.key === x.key)?.group === key),
    }))
    .filter((g) => g.tiles.length > 0);
  const placedLg = placeGroups(groups.map((g) => g.tiles.length), 4);
  const placedWide = placeGroups(groups.map((g) => g.tiles.length), 6);

  const pendingText = (key: DashboardTileKey, live?: boolean) =>
    live
      ? dashboardTiles.find((x) => x.key === key)?.module === "investigations"
        ? investigationsDone && !investigations
          ? t.investigationsLoadError
          : i.loading
        : dashboardTiles.find((x) => x.key === key)?.module === "policies"
        ? policiesPending
        : key === "overdueActions" || dashboardTiles.find((x) => x.key === key)?.module === "risks"
          ? risksProblem
            ? t.risksLoadError
            : i.loading
          : pending
      : t.noData;

  /**
   * A tile (ui-refresh 5.2): label, figure, a target chip. The help sentence
   * waits behind an info button, so tiles are the same height. A zero or
   * "nothing to measure" is drawn quietly; the whole tile is a link.
   *
   * From 1024 pixels wide it also carries its module's mark, a larger
   * figure and, for a share, a bar with the target on it; it lifts under
   * the pointer. On phones and tablets it is drawn as it always was.
   */
  function TileCard({ tile, span }: { tile: Tile; span?: CSSProperties }) {
    const { key, figure, live, help, href, alert, measure, meter } = tile;
    const quiet = !alert && (!figure || figure === noFigure || !/[1-9]/.test(figure));
    const group = dashboardTiles.find((d) => d.key === key)?.group;
    const Mark = group ? GROUP_ICON[group] : null;
    const bar = meter ? Math.max(0, Math.min(100, meter.value)) : 0;
    return (
      <div
        style={span}
        className={`group relative flex min-h-32 flex-col rounded-panel border p-4 lg:[grid-column:span_var(--span-lg)/span_var(--span-lg)] lg:p-5 2xl:[grid-column:span_var(--span-wide)/span_var(--span-wide)] ${
          alert ? "border-danger/60 bg-danger-soft" : "border-line bg-panel"
        } ${
          href
            ? "hover:bg-hover focus-within:bg-hover lg:transition-[box-shadow,border-color,background-color] lg:duration-(--motion-base) lg:hover:shadow-e2 lg:focus-within:shadow-e2"
            : ""
        } ${href && !alert ? "lg:hover:border-accent/40 lg:hover:bg-panel lg:focus-within:bg-panel" : ""}`}
      >
        <dt className="flex items-center gap-2.5 pe-8 text-sm text-muted">
          {Mark && (
            <span
              aria-hidden
              className={`hidden size-8 shrink-0 items-center justify-center rounded-control lg:inline-flex ${
                alert ? "bg-danger/10 text-danger" : "bg-accent-soft text-accent-text"
              }`}
            >
              <Mark className="size-4" />
            </span>
          )}
          {href ? (
            // The whole tile is the link; its name is the label.
            <Link href={href} className="after:absolute after:inset-0 after:rounded-panel hover:underline">
              {t.tiles[key]}
            </Link>
          ) : (
            t.tiles[key]
          )}
        </dt>
        <dd
          className={`mt-2 flex flex-wrap items-center gap-2 text-display font-semibold tabular-nums lg:mt-3 lg:text-[2.25rem] lg:leading-[2.5rem] ltr:lg:tracking-tight ${
            alert ? "text-danger" : quiet ? "text-muted" : ""
          }`}
        >
          {alert && <TriangleAlert className="size-6" aria-hidden />}
          {figure ?? (
            <>
              <span aria-hidden>–</span>
              <span className="sr-only">{figure === undefined ? pendingText(key, live) : t.noData}</span>
            </>
          )}
        </dd>
        {meter && (
          // The figure above says the share in words; the bar is for the eye.
          <dd aria-hidden className="relative mt-3 h-1.5 rounded-full bg-sunken max-lg:hidden">
            <span
              className={`block h-full rounded-full ${meter.met === false ? "bg-danger" : "bg-accent"}`}
              style={{ width: `${bar}%` }}
            />
            {meter.target !== undefined && (
              <span
                className="absolute -top-1 h-3.5 w-0.5 -translate-x-1/2 rounded-full bg-chart-target rtl:translate-x-1/2"
                style={{ insetInlineStart: `${Math.max(0, Math.min(100, meter.target))}%` }}
              />
            )}
          </dd>
        )}
        {measure && (
          <dd className="mt-auto pt-2">
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-micro font-medium ${
                measure.met === false
                  ? "bg-danger-soft text-danger"
                  : measure.met
                    ? "bg-good-soft text-good"
                    : "bg-neutral-soft text-neutral"
              }`}
            >
              {measure.met === false ? (
                <TriangleAlert className="size-3" aria-hidden />
              ) : measure.met ? (
                <Check className="size-3" aria-hidden />
              ) : (
                <Circle className="size-3" aria-hidden />
              )}
              {measure.met === null ? t.measureNone : measure.met ? t.measureMet : t.measureMissed}
            </span>
            <span className="mt-1 block text-micro text-muted">{measure.text}</span>
          </dd>
        )}
        {help && <TileHelp label={t.aboutFigure} text={help} />}
        {href && (
          <ArrowRight
            className="absolute end-3 bottom-3 size-4 text-muted opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 rtl:-scale-x-100"
            aria-hidden
          />
        )}
      </div>
    );
  }

  // The page is drawn once its figures are in (or failed), not section by
  // section as each arrives: nothing then moves under the reader's eye.
  const settled =
    (!incidentsOn || !!data || problem) &&
    (!risksOn || !!risks || risksProblem) &&
    (!policiesOn || !!policies || policiesProblem) &&
    (!trainingOn || trainingDone) &&
    (!investigationsOn || investigationsDone);
  if (!settled) {
    return (
      <>
        <PageHeader title={t.title} description={t.description} />
        <div className="mt-6 -mx-4">
          <Skeleton label={i.loading} shape="tiles" rows={8} />
        </div>
      </>
    );
  }

  return (
    <>
      <PageHeader title={t.title} description={t.description} />

      {tiles.length === 0 && !showRecent && !showTasks && (
        <EmptyState>{t.nothing}</EmptyState>
      )}

      {/* 1. What needs the reader: tiles in alert, or counting work that
          waits for them. With none, one calm line. */}
      {tiles.length > 0 && (
        <section aria-label={t.attention} className="mt-6">
          <GroupHeading>{t.attention}</GroupHeading>
          {attention.length > 0 ? (
            // Up to four to a row from 1024 pixels, six from 1536: six
            // tiles are one row on a big screen, not four and then two.
            <TileGrid tiles={attention} lg={spansOf(attention.length, 4)} wide={spansOf(attention.length, 6)} render={(tile, span) => <TileCard key={tile.key} tile={tile} span={span} />} />
          ) : (
            <p className="mt-3 flex items-center gap-2 rounded-panel border border-line bg-panel px-4 py-3 text-sm text-good">
              <CircleCheck className="size-4" aria-hidden />
              {t.nothingNeedsYou}
            </p>
          )}
        </section>
      )}

      {/* 2. The reader's own dates in the next two weeks, from the
          calendar, their work, and recent incidents. On phones and tablets
          one under the other, with the spacing as before. From 1024 pixels
          two columns of the page's width: the dates with the work under
          them, and recent incidents beside them. Each box is as tall as
          what it holds, never stretched to its neighbour. */}
      <div className={`mt-8 grid lg:grid-cols-2 lg:items-start lg:gap-6 ${showTasks ? "gap-6" : "gap-8"}`}>
        <div className="flex flex-col gap-8 lg:gap-6">
          <CalendarCard lang={lang} t={t.calendarCard} kinds={c} />
          {/* What is waiting for this person: the open incidents assigned to
            them, and their risk reviews, actions and signatures. */}
          {showTasks && (
            <Panel title={t.myTasks}>
              {incidentsOn &&
                (problem ? (
                  <p className="px-4 py-3 text-sm text-muted">{t.loadError}</p>
                ) : !summary ? (
                  <p className="px-4 py-3 text-sm text-muted">{i.loading}</p>
                ) : summary.assignedToMe > 0 ? (
                  <div className="flex flex-col gap-3 p-4">
                    <p className="flex items-baseline gap-3">
                      <span className="text-display font-semibold tabular-nums">
                        {numbers.format(summary.assignedToMe)}
                      </span>
                      <span className="text-sm text-muted">{t.assignedToMe}</span>
                    </p>
                    <p className="text-sm">
                      <Link
                        href={incidentsPath(lang, {
                          open: true,
                          assignedToMe: true,
                        })}
                        className="text-accent-text hover:underline"
                      >
                        {t.viewTasks}
                      </Link>
                    </p>
                  </div>
                ) : null)}
              {triageWaiting > 0 && (
                <div className="flex flex-col gap-3 border-t border-line p-4 first:border-t-0">
                  <p className="flex items-baseline gap-3">
                    <span className="text-display font-semibold tabular-nums">{numbers.format(triageWaiting)}</span>
                    <span className="text-sm text-muted">{t.triageWaiting}</span>
                  </p>
                  <p className="text-sm">
                    <Link href={incidentsPath(lang, { status: "new", sort: "oldest" })} className="text-accent-text hover:underline">
                      {t.viewTriage}
                    </Link>
                  </p>
                </div>
              )}
              <ActionTasks lang={lang} t={t.actionTasks} onCount={setActionTasks} />
              {risksOn && <RiskTasks lang={lang} t={t.riskTasks} onCount={setRiskTasks} />}
              {nothingWaits && <EmptyState kind="clear">{t.noTasksAny}</EmptyState>}
            </Panel>
          )}
        </div>
        {showRecent && (
          <Panel title={t.recentIncidents}>
            {problem ? (
              <EmptyState>{t.loadError}</EmptyState>
            ) : !data ? (
              <EmptyState>{i.loading}</EmptyState>
            ) : data.recent.items.length === 0 ? (
              <EmptyState>{t.noIncidents}</EmptyState>
            ) : (
              <>
                <ul>
                  {data.recent.items.map((item) => (
                    <li
                      key={item.id}
                      className="border-b border-line px-4 py-3"
                    >
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                        <Link
                          href={`/${lang}/incidents/${item.id}`}
                          className="font-medium text-accent-text hover:underline"
                        >
                          <bdi dir="ltr">{item.reference}</bdi>
                        </Link>
                        <IncidentPills
                          t={i}
                          status={item.status}
                          harmLevel={item.harmLevel}
                          isSentinel={item.isSentinel}
                        />
                      </div>
                      <p className="mt-1 text-sm">
                        {i.type[item.type]}
                        <span className="text-muted"> · </span>
                        <bdi>
                          {pick(
                            item.orgUnit.name,
                            lang,
                            session.tenant.defaultLocale,
                          )}
                        </bdi>
                      </p>
                      <p className="mt-0.5 text-meta text-muted">
                        {fill(i.list.reported, {
                          date: dates.format(new Date(item.reportedAt)),
                        })}
                      </p>
                    </li>
                  ))}
                </ul>
                <p className="px-4 py-3 text-sm">
                  <Link
                    href={incidentsPath(lang)}
                    className="text-accent-text hover:underline"
                  >
                    {t.viewAll}
                  </Link>
                </p>
              </>
            )}
          </Panel>
        )}
      </div>

      {/* 3. The figures, under their module's heading. On phones and
          tablets one module under the other, as before. From 1024 pixels
          the modules share rows of one grid, in the same width as the rest
          of the page (placeGroups). */}
      {groups.length > 0 && (
        <div className="lg:mt-8 lg:grid lg:grid-cols-[repeat(60,minmax(0,1fr))] lg:gap-x-6 lg:gap-y-8 2xl:gap-x-8">
          {groups.map((g, n) => {
            const atLg = placedLg[n];
            const atWide = placedWide[n];
            return (
              <section
                key={g.key}
                aria-label={t.groups[g.key]}
                style={{ "--group-lg": atLg.span, "--group-wide": atWide.span } as CSSProperties}
                className="mt-8 lg:[grid-column:span_var(--group-lg)/span_var(--group-lg)] lg:mt-0 2xl:[grid-column:span_var(--group-wide)/span_var(--group-wide)]"
              >
                <GroupHeading group={g.key}>{t.groups[g.key]}</GroupHeading>
                <TileGrid tiles={g.tiles} lg={atLg.tiles} wide={atWide.tiles} render={(tile, span) => <TileCard key={tile.key} tile={tile} span={span} />} />
              </section>
            );
          })}
        </div>
      )}
    </>
  );
}

/** A module's heading over its figures; its mark beside it on wide screens. */
function GroupHeading({ group, children }: { group?: DashboardGroup; children: ReactNode }) {
  const Mark = group ? GROUP_ICON[group] : null;
  return (
    <h2 className="flex items-center gap-2 text-section font-semibold">
      {Mark && <Mark className="hidden size-5 text-accent-text lg:block" aria-hidden />}
      {children}
    </h2>
  );
}

/** The help sentence of a tile, behind an info button: the same words, opened on demand. */
function TileHelp({ label, text }: { label: string; text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      {/* In a <dd>: a term and its descriptions are all a list may hold. */}
      <dd className="contents">
        <button
          type="button"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          aria-label={label}
          title={label}
          className="absolute end-2 top-2 z-10 flex size-8 items-center justify-center rounded-control text-muted hover:bg-panel hover:text-foreground"
        >
          <Info className="size-4" aria-hidden />
        </button>
      </dd>
      {open && <dd className="relative z-10 mt-2 text-meta text-muted">{text}</dd>}
    </>
  );
}
