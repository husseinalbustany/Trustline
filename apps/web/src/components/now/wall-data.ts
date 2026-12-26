import { can, canIn } from "@/components/shell/session";
import { visibleSections } from "@/components/shell/sidebar";
import type { NavItem, NavItemKey } from "@/config/navigation";
import type { ActionCounts, MyActionCounts } from "@/lib/actions";
import { addDays, CALENDAR_KINDS, type CalendarAnswer, type CalendarKind } from "@/lib/calendar";
import type { CommitteeRow } from "@/lib/committees";
import type { Measures } from "@/lib/compliance";
import { isReviewer, type OrgUnit, type Session } from "@/lib/identity";
import { incidentsPath } from "@/lib/incident-filters";
import type { IncidentList, IncidentSummary } from "@/lib/incidents";
import type { Localized } from "@/lib/localized";
import { unitOptions } from "@/lib/org-units";
import { libraryPath, type PolicySummary } from "@/lib/policies";
import type { ProviderListItem } from "@/lib/providers";
import type { MeasureSeries } from "@/lib/reports";
import { registerPath, type HeatMap, type RiskSummaryFigures } from "@/lib/risks";
import type { AssignmentState } from "@/lib/training";
import type { Waiting } from "@/lib/waiting";
import { daysFrom, yearTo } from "@/lib/wall";
import type { Matter } from "./matters";

/**
 * What Trustline does, in the order it is told: what went wrong and what is
 * done about it, then the documents, the people and the risks, then the
 * rest. Each is the menu item that opens it. `wide` and `laptop` are its
 * parts of a row of twelve (lib/wall.ts), `tablet` its parts of two.
 */
export const FEATURES = {
  incidents: { wide: 5, laptop: 5, tablet: 2 },
  policies: { wide: 3, laptop: 3, tablet: 1 },
  training: { wide: 4, laptop: 4, tablet: 1 },
  investigations: { wide: 3, laptop: 3, tablet: 1 },
  actions: { wide: 4, laptop: 4, tablet: 1 },
  risks: { wide: 5, laptop: 5, tablet: 2 },
  committees: { wide: 2, laptop: 4, tablet: 1 },
  reports: { wide: 3, laptop: 4, tablet: 1 },
  compliance: { wide: 3, laptop: 4, tablet: 1 },
  providers: { wide: 2, laptop: 4, tablet: 1 },
  inventory: { wide: 2, laptop: 4, tablet: 1 },
  assistant: { wide: 2, laptop: 4, tablet: 1 },
} as const satisfies Partial<Record<NavItemKey, { wide: number; laptop: number; tablet: number }>>;
export type Feature = keyof typeof FEATURES;

/** The features this client has and this person may open: the menu's own rule. */
export function featuresOf(session: Session): { key: Feature; item: NavItem }[] {
  const open = visibleSections({ permissions: session.permissions, modules: session.tenant.modules }).flatMap((s) => s.items);
  return (Object.keys(FEATURES) as Feature[]).flatMap((key) => {
    const item = open.find((x) => x.key === key);
    // These two registers are read for the whole organization or not at all.
    const refused = (key === "providers" || key === "inventory") && !["view", "manage"].some((may) => session.scope?.[`${key}.${may}`] === "all");
    return item && !refused ? [{ key, item }] : [];
  });
}

/** The feature each kind of date belongs to. */
const OF_KIND: Record<CalendarKind, Feature> = {
  control_check: "compliance",
  policy_review: "policies",
  policy_acknowledgement: "policies",
  action: "actions",
  provider_review: "providers",
  provider_aoc: "providers",
  inventory_expiry: "inventory",
  committee_meeting: "committees",
  training_session: "training",
  training_due: "training",
  investigation_deadline: "investigations",
  risk_review: "risks",
};

type Total = { total: number };

/** Everything the wall reads, by name. Each is an endpoint the feature's own page reads. */
export type WallReads = {
  before: CalendarAnswer;
  ahead: CalendarAnswer;
  waiting: Waiting;
  openReports: IncidentList;
  everyReport: Total;
  reports: IncidentSummary;
  months: { rows: { key: string; count: number }[] };
  documents: PolicySummary;
  training: {
    measure: { value: number | null; target: number; met: boolean | null };
    total: { counted: number; overdue: number; expired: number };
    rows: { key: string; counted: number; share: number | null }[];
    names: Record<string, Localized>;
  };
  courses: { items: unknown[] };
  mine: { items: { state: AssignmentState }[] };
  investigations: Total;
  underWay: Total;
  inReview: Total;
  lateInvestigations: Total;
  actions: ActionCounts;
  myActions: MyActionCounts;
  risks: RiskSummaryFigures;
  riskMap: HeatMap;
  committees: { items: CommitteeRow[] };
  measures: MeasureSeries;
  checks: Total;
  lateChecks: Total;
  checksDone: Measures;
  providers: Total & { items: ProviderListItem[] };
  systems: Total;
  keys: Total;
  expired: Total;
};
export type Got = { [K in keyof WallReads]?: WallReads[K] | null };

/** Review dates are for those who look after documents. */
export const looksAfterDocuments = (session: Session) => can(session, "policies.manage") || can(session, "policies.view_all");
const managesTraining = (session: Session) => can(session, "training.view") || can(session, "training.manage");
/** A reviewer from outside has no calendar. */
export const hasCalendar = (session: Session) => !isReviewer(session);

/** Compliance checks are read for the whole organization, or not at all. */
const readsEveryCheck = (session: Session) => (["compliance.view", "compliance.manage"] as const).some((p) => session.scope?.[p] === "all");

/** How far back and ahead the calendar is asked: the API's longest range, twice. */
const REACH = 61;

/**
 * The address of each read, or null for what this reader may not ask or has
 * no panel for. The API checks every one again; this only saves refusals.
 */
export function pathsOf(session: Session, shown: Set<Feature>, today: string | null, lang: string, unit: string | null): { [K in keyof WallReads]: string | null } {
  const when = (ok: boolean, path: string) => (ok ? path : null);
  const everywhere = (permission: string) => session.scope?.[permission] === "all";
  const calendar = (from: string, to: string) => `/calendar?${new URLSearchParams({ from, to, scope: "all", locale: lang })}`;
  // Reports are read for the whole organization, or for one unit within reach.
  const measured = shown.has("reports") && !!today && (everywhere("reports.view") || !!unit);
  const months = today ? yearTo(today.slice(0, 7)) : [];
  const period = new URLSearchParams({ from: months[0] ?? "", to: months[11] ?? "", ...(unit ? { unitId: unit } : {}) });
  const countsReports = (["incidents.view", "incidents.triage"] as const).some((p) => (unit ? canIn(session, p, unit) : everywhere(p)));
  const trains = managesTraining(session);
  const dates = hasCalendar(session);
  const tracker = session.tenant.modules.includes("actions");
  return {
    before: today && dates ? calendar(addDays(today, -REACH - 1), addDays(today, -1)) : null,
    ahead: today && dates ? calendar(today, addDays(today, REACH)) : null,
    waiting: "/me/waiting",
    openReports: when(shown.has("incidents"), "/incidents?open=true&sort=due&page=1&pageSize=24"),
    everyReport: when(shown.has("incidents"), "/incidents?page=1&pageSize=1"),
    reports: when(shown.has("incidents"), "/incidents/summary"),
    months: when(shown.has("incidents") && measured && countsReports, `/reports/incidents?${period}&by=month`),
    documents: when(shown.has("policies"), "/policies/summary"),
    training: when(shown.has("training") && trains, "/training/compliance?by=unit"),
    courses: when(shown.has("training") && trains, "/training/courses"),
    mine: when(shown.has("training"), "/training/me"),
    investigations: when(shown.has("investigations"), "/investigations?pageSize=1"),
    underWay: when(shown.has("investigations"), "/investigations?status=open&pageSize=1"),
    inReview: when(shown.has("investigations"), "/investigations?status=in_review&pageSize=1"),
    lateInvestigations: when(shown.has("investigations"), "/investigations?overdue=true&pageSize=1"),
    actions: when(shown.has("actions") && tracker, "/actions/counts"),
    myActions: when(shown.has("actions") && !tracker, "/actions/mine/counts"),
    risks: when(shown.has("risks"), "/risks/summary"),
    riskMap: when(shown.has("risks"), "/risks/heat-map"),
    committees: when(shown.has("committees"), "/committees"),
    measures: when(measured, `/reports/measures?${period}`),
    checks: when(shown.has("compliance"), "/compliance/checks"),
    lateChecks: when(shown.has("compliance"), "/compliance/checks?state=overdue&status=active"),
    checksDone: when(shown.has("compliance") && readsEveryCheck(session), "/compliance/measures"),
    providers: when(shown.has("providers"), "/providers"),
    systems: when(shown.has("inventory"), "/inventory/components"),
    keys: when(shown.has("inventory"), "/inventory/crypto"),
    expired: when(shown.has("inventory"), "/inventory/crypto?state=expired"),
  };
}

/** One dated thing of a feature: a report's deadline, or a date from the calendar. */
export type Dated = {
  id: string;
  feature: Feature;
  /** A date from the calendar: which of its kinds. */
  kind?: CalendarKind;
  /** From today; before it is negative. */
  days: number;
  title: string;
  href: string;
  /** `mine`: it waits for the reader. */
  state: "late" | "mine" | "coming" | "done";
  /** A report's deadline is a moment, not a day. */
  at?: Date;
  /** What the reader is asked to do with a report. */
  ask?: Matter["ask"];
};

export function datedOf(session: Session, got: Got, matters: Matter[], shown: Set<Feature>, today: string, lang: string, dayIn: (moment: Date) => string): Dated[] {
  // Checks as their own list shows them: every one to who reads them all, to anyone else those they have a part in.
  const everyCheck = readsEveryCheck(session);
  const everyReview = looksAfterDocuments(session);
  const reports = matters.flatMap((m): Dated[] =>
    m.due
      ? [
          {
            id: m.id,
            feature: "incidents",
            days: daysFrom(today, dayIn(m.due.at)),
            title: m.item.descriptionExcerpt,
            href: `/${lang}/incidents/${m.id}`,
            state: m.due.late ? "late" : m.ask ? "mine" : "coming",
            at: m.due.at,
            ask: m.ask,
          },
        ]
      : [],
  );
  const dates = [...(got.before?.items ?? []), ...(got.ahead?.items ?? [])].flatMap((x): Dated[] => {
    const feature = OF_KIND[x.kind];
    if (!CALENDAR_KINDS.includes(x.kind) || !shown.has(feature)) return [];
    if (!x.mine && ((x.kind === "control_check" && !everyCheck) || (x.kind === "policy_review" && !everyReview))) return [];
    const days = daysFrom(today, x.date);
    // A day that has passed with nothing recorded, a class not held say, is over, not late: the calendar decides what is.
    const state = x.state === "overdue" ? "late" : x.state === "done" || days < 0 ? "done" : x.mine && x.kind === "policy_acknowledgement" ? "mine" : "coming";
    return [{ id: `${x.kind}:${x.id}:${x.date}`, feature, kind: x.kind, days, title: x.title, href: `/${lang}${x.path}`, state }];
  });
  return [...reports, ...dates].sort((a, b) => a.days - b.days || (a.at?.getTime() ?? 0) - (b.at?.getTime() ?? 0));
}

/** The reads the count of late things rests on: "Nothing is late" is said only once all of them are in. */
const LATE_FROM = ["before", "openReports", "reports", "documents", "training", "mine", "lateInvestigations", "actions", "myActions", "risks", "lateChecks", "expired", "providers"] as const;

/**
 * How many of each feature are late. Each feature counts its own, however
 * long ago; the calendar, which looks back two months, adds the kinds no
 * other count holds.
 */
export function lateOf(session: Session, got: Got, dated: Dated[], paths: Record<keyof WallReads, string | null>) {
  const found = (f: Feature, only = "") => dated.filter((d) => d.feature === f && d.state === "late" && d.id.startsWith(only)).length;
  // The two registers call a thing past on its last day, the calendar from the day after: until then it is due today.
  const today = (f: Feature) => dated.filter((d) => d.feature === f && d.state === "coming" && d.days === 0).length;
  const asked = got.documents?.acknowledgement;
  const acknowledgements = found("policies", "policy_acknowledgement") || Number(!!asked && asked.targeted > asked.acknowledged);
  const past = got.providers?.items.reduce((n, p) => n + Number(p.standing.aoc === "past") + Number(p.standing.review === "past"), 0) ?? 0;
  const late: Record<Feature, number> = {
    incidents: Math.max(found("incidents"), got.reports?.overdue ?? 0),
    policies: Math.max(found("policies", "policy_review"), looksAfterDocuments(session) ? (got.documents?.pastReview.count ?? 0) : 0) + acknowledgements,
    // Everyone's within reach, for who follows it; anyone else's own.
    training: got.training ? got.training.total.overdue + got.training.total.expired : Math.max(found("training"), got.mine?.items.filter((x) => x.state === "overdue").length ?? 0),
    investigations: Math.max(found("investigations"), got.lateInvestigations?.total ?? 0),
    // With the checks of what was done that are past their day.
    actions: Math.max(found("actions"), got.actions?.states.overdue ?? got.myActions?.overdue ?? 0) + (got.actions?.states.check_overdue ?? got.waiting?.actions.checksOverdue ?? 0),
    risks: Math.max(found("risks"), got.risks?.reviewsOverdue ?? 0),
    committees: found("committees"),
    reports: 0,
    compliance: Math.max(found("compliance"), got.lateChecks?.total ?? 0),
    providers: Math.max(found("providers"), past - today("providers")),
    inventory: Math.max(found("inventory"), (got.expired?.total ?? 0) - today("inventory")),
    assistant: 0,
  };
  const reads = LATE_FROM.filter((k) => paths[k]);
  return {
    late,
    total: Object.values(late).reduce((a, b) => a + b, 0),
    known: reads.every((k) => got[k] !== undefined),
    failed: reads.some((k) => got[k] === null),
  };
}

/** The unit whose reports are shown to someone who reads some units only: the Reports page's own first choice. */
export function reportsUnit(session: Session, units: OrgUnit[] | null | undefined): OrgUnit | null {
  const reach = session.scope?.["reports.view"];
  if (!Array.isArray(reach)) return null;
  const first = unitOptions(units?.filter((u) => reach.includes(u.id)) ?? [], () => "")[0]?.id;
  return units?.find((u) => u.id === first) ?? null;
}

/** Where a feature is started, for who may: ready-made content where the client's profile has it. */
export function startOf(feature: Feature, session: Session): { path: string; ready: boolean } | null {
  const manages = (permission: string) => can(session, permission);
  const ready = (permission: string) => session.tenant.industryProfile === "infosec" && session.scope?.[permission] === "all";
  switch (feature) {
    case "incidents":
      return manages("incidents.report") ? { path: "/incidents/new", ready: false } : null;
    case "policies":
      return ready("policies.manage") ? { path: "/admin/starter", ready: true } : manages("policies.manage") ? { path: "/policies/new", ready: false } : null;
    case "training":
      return ready("training.manage") ? { path: "/admin/starter", ready: true } : manages("training.manage") ? { path: "/training/courses", ready: false } : null;
    case "risks":
      return ready("risks.manage") ? { path: "/admin/starter", ready: true } : manages("risks.manage") ? { path: "/risks/new", ready: false } : null;
    case "actions":
      return manages("actions.manage") ? { path: "/actions", ready: false } : null;
    case "committees":
      return manages("committees.manage") ? { path: "/committees", ready: false } : null;
    case "compliance":
      return manages("compliance.manage") ? { path: "/compliance", ready: false } : null;
    case "providers":
      return manages("providers.manage") ? { path: "/providers", ready: false } : null;
    case "inventory":
      return manages("inventory.manage") ? { path: "/inventory", ready: false } : null;
    default:
      return null;
  }
}

/** The page that lists a feature's late records. */
export function latePath(feature: Feature, lang: string): string {
  switch (feature) {
    case "incidents":
      return incidentsPath(lang, { overdue: true, sort: "due" });
    case "policies":
      return libraryPath(lang, { review: "overdue", sort: "next_review" });
    case "risks":
      return registerPath(lang, { review: "overdue", sort: "next_review" });
    case "investigations":
      return `/${lang}/investigations?overdue=true`;
    case "actions":
      return `/${lang}/actions`;
    case "inventory":
      return `/${lang}/inventory/crypto`;
    case "training":
      return `/${lang}/training/compliance`;
    default:
      return `/${lang}/${feature}`;
  }
}
