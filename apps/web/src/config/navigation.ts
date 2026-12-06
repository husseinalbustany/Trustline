import {
  CalendarCheck,
  CalendarDays,
  Handshake,
  Gauge,
  FileUp,
  Presentation,
  BookCheck,
  CalendarClock,
  Hourglass,
  Building2,
  ChartColumn,
  FileText,
  FolderCog,
  GraduationCap,
  LayoutDashboard,
  ListChecks,
  SearchCheck,
  Settings,
  ShieldAlert,
  TriangleAlert,
  Users,
  type LucideIcon,
  ScrollText,
  Archive,
  ListPlus,
  ClipboardList,
  ClipboardCheck,
  Landmark,
  Grid3x3,
  MessageSquare,
  BookOpen,
  Grid2x2Check,
  Server,
  MailCheck,
} from "lucide-react";
import type { Dictionary } from "@/i18n/dictionaries";
import type { ModuleKey as ModuleOrCore } from "./modules";

export type ModuleKey =
  | "incidents"
  | "investigations"
  | "actions"
  | "policies"
  | "risks"
  | "training"
  | "providers"
  | "compliance"
  | "inventory"
  | "reports"
  | "organization"
  | "users"
  | "audit"
  | "dataExport"
  | "starter"
  | "settings"
  | "sentEmail";

/** The pages of a module beside its main one. */
export type SubItemKey =
  | "policiesAwaiting"
  | "policiesOverdue"
  | "policiesStepsOverdue"
  | "policiesSettings"
  | "risksMine"
  | "risksHeatMap"
  | "risksAssessments"
  | "risksReviews"
  | "risksSettings"
  | "trainingCourses"
  | "trainingMatrix"
  | "trainingAssignments"
  | "trainingSettings"
  | "trainingSessions"
  | "trainingImports"
  | "trainingCompliance";

export type NavItemKey = "dashboard" | "calendar" | "assistant" | "committees" | ModuleKey | SubItemKey;

/** The areas not built yet, which show what they will cover. */
export type PlaceholderKey = Exclude<
  ModuleKey,
  "incidents" | "investigations" | "actions" | "policies" | "risks" | "training" | "providers" | "compliance" | "inventory" | "organization" | "users" | "audit" | "dataExport" | "starter" | "settings" | "sentEmail"
>;

/**
 * The sidebar's sections (docs/specs/ui-refresh.md, 5.1): one per module,
 * with its parts beneath it.
 */
export type NavGroupKey =
  | "home"
  | "incidents"
  | "documents"
  | "risks"
  | "training"
  | "reports"
  | "administration";

export type NavItem = {
  key: NavItemKey;
  /** Path after the locale segment, e.g. /en + /incidents. */
  href: string;
  /** Kept for the command palette; the sidebar shows its section's icon. */
  icon: LucideIcon;
  /** Delivery phase, shown as a badge when the module comes after the MVP. */
  phase?: 2;
  /** Shown only to users holding at least one of these permissions. */
  permissions?: string[];
  /**
   * The module it belongs to; core when left out. While the module is off
   * the item is not in the menu, and this page and every page under it
   * say that it is not part of the subscription.
   */
  module?: ModuleOrCore;
};

/** The single source for the sidebar: order, sections, routes and icons. */
export const navigation: { key: NavGroupKey; icon: LucideIcon; items: NavItem[] }[] = [
  {
    key: "home",
    icon: LayoutDashboard,
    items: [
      { key: "dashboard", href: "/dashboard", icon: LayoutDashboard },
      // For every member of staff: the API shows each reader only what they may read.
      { key: "calendar", href: "/calendar", icon: CalendarDays },
      {
        key: "assistant",
        href: "/assistant",
        icon: MessageSquare,
        module: "ai_assistant",
        // Given to people by name: no built-in role holds it.
        permissions: ["assistant.use"],
      },
    ],
  },
  {
    key: "incidents",
    icon: TriangleAlert,
    items: [
      {
        key: "incidents",
        href: "/incidents",
        icon: TriangleAlert,
        module: "incidents",
      },
      {
        key: "investigations",
        href: "/investigations",
        icon: SearchCheck,
        // A team's members hold no permission of their own: the list
        // answers with what each reader may read.
        module: "investigations",
      },
      {
        key: "actions",
        href: "/actions",
        icon: ListChecks,
        // Core: an action's owner opens and works it whatever the client's
        // modules. The tracker's tabs, counts, export and "New action" come
        // with the actions module; the page shows "mine" without it.
      },
    ],
  },
  {
    key: "documents",
    icon: FileText,
    items: [
      {
        key: "policies",
        href: "/policies",
        icon: FileText,
        module: "policies",
        // Anyone who may use the module, as the API lets them in.
        permissions: [
          "policies.view",
          "policies.manage",
          "policies.approve",
          "policies.view_all",
        ],
      },
      {
        key: "policiesAwaiting",
        href: "/policies/awaiting",
        icon: BookCheck,
        module: "policies",
        permissions: [
          "policies.view",
          "policies.manage",
          "policies.approve",
          "policies.view_all",
        ],
      },
      {
        key: "policiesOverdue",
        href: "/policies/overdue",
        icon: CalendarClock,
        module: "policies",
        // Where the weekly digest leads: for those who see acknowledgement
        // figures.
        permissions: ["policies.manage", "policies.view_all"],
      },
      {
        key: "policiesStepsOverdue",
        href: "/policies/steps/overdue",
        icon: Hourglass,
        module: "policies",
        // Steps of the documents one manages: where the weekly summary
        // leads when it counts steps only.
        permissions: ["policies.manage"],
      },
    ],
  },
  {
    key: "risks",
    icon: ShieldAlert,
    items: [
      {
        key: "risks",
        href: "/risks",
        icon: ShieldAlert,
        // Owners may hold no permission: the register answers with what
        // each reader may read, an empty list included.
        module: "risks",
      },
      {
        key: "compliance",
        href: "/compliance",
        icon: CalendarCheck,
        module: "compliance",
        // Performers and reviewers hold no permission: the list answers with their own checks.
      },
      {
        key: "providers",
        href: "/providers",
        icon: Handshake,
        module: "providers",
        // Whole-organization rights only: the register says so to anyone else.
        permissions: ["providers.view", "providers.manage"],
      },
      {
        key: "inventory",
        href: "/inventory",
        icon: Server,
        module: "inventory",
        // Whole-organization rights only: the registers say so to anyone else.
        permissions: ["inventory.view", "inventory.manage"],
      },
      {
        key: "risksHeatMap",
        href: "/risks/heat-map",
        icon: Grid3x3,
        module: "risks",
      },
      {
        key: "risksMine",
        href: "/risks/mine",
        icon: ClipboardList,
        module: "risks",
      },
      {
        key: "risksReviews",
        href: "/risks/reviews",
        icon: CalendarClock,
        module: "risks",
        permissions: ["risks.manage"],
      },
      {
        key: "risksAssessments",
        href: "/risks/assessments",
        icon: ClipboardCheck,
        module: "risks",
        // Readers of a unit's risks and assessors; the list says what each may read.
      },
    ],
  },
  {
    key: "training",
    icon: GraduationCap,
    items: [
      {
        key: "training",
        href: "/training",
        icon: GraduationCap,
        module: "training",
      },
      {
        key: "trainingCourses",
        href: "/training/courses",
        icon: BookOpen,
        module: "training",
      },
      {
        key: "trainingSessions",
        href: "/training/sessions",
        icon: Presentation,
        module: "training",
        // Sessions the reader manages, teaches or is on; the list says which.
      },
      {
        key: "trainingCompliance",
        href: "/training/compliance",
        icon: Gauge,
        module: "training",
        permissions: ["training.view", "training.manage"],
      },
      {
        key: "trainingMatrix",
        href: "/training/matrix",
        icon: Grid2x2Check,
        module: "training",
        permissions: ["training.view", "training.manage"],
      },
      {
        key: "trainingAssignments",
        href: "/training/assignments",
        icon: ClipboardList,
        module: "training",
        permissions: ["training.view", "training.manage"],
      },
      {
        key: "trainingImports",
        href: "/training/imports",
        icon: FileUp,
        module: "training",
        // Each import is for whoever holds its permission for the whole organization; the page says so.
        permissions: ["users.manage", "training.manage"],
      },
    ],
  },
  {
    key: "reports",
    icon: ChartColumn,
    items: [
      { key: "reports", href: "/reports", icon: ChartColumn, permissions: ["reports.view"] },
      {
        key: "committees",
        href: "/committees",
        icon: Landmark,
        // Core, and for everyone: a committee's members hold no permission
        // of their own, and the list answers with what each reader may read.
      },
    ],
  },
  {
    key: "administration",
    icon: Settings,
    items: [
      {
        key: "organization",
        href: "/admin/organization",
        icon: Building2,
        permissions: ["organization.manage"],
      },
      {
        key: "users",
        href: "/admin/users",
        icon: Users,
        // Also marks /admin/roles as part of this item.
        permissions: ["users.manage", "roles.manage"],
      },
      {
        key: "audit",
        href: "/admin/audit",
        icon: ScrollText,
        // Only a grant for the whole organization opens it; the page says so.
        permissions: ["audit.view"],
      },
      {
        key: "dataExport",
        href: "/admin/data-export",
        icon: Archive,
        // Only a grant for the whole organization opens it; the page says so.
        permissions: ["data.export"],
      },
      {
        key: "starter",
        href: "/admin/starter",
        icon: ListPlus,
        // For whoever manages one of these for the whole organization; the page says so to anyone else.
        permissions: ["risks.manage", "policies.manage", "training.manage"],
      },
      {
        key: "settings",
        href: "/admin/settings",
        icon: Settings,
        // Someone who may triage reads the deadlines there, and no more.
        permissions: ["settings.manage", "incidents.triage"],
      },
      {
        key: "sentEmail",
        href: "/admin/settings/sent-email",
        icon: MailCheck,
        // Its own item, for whoever may read the log without changing any
        // setting. Only a grant for the whole organization opens it; the
        // page says so.
        permissions: ["email.log.view"],
      },
    ],
  },
];


/**
 * Each module's settings: a "Settings" button on the module's main page,
 * and listed under Administration, Settings, rather than in the sidebar.
 */
export const moduleSettings: NavItem[] = [
      {
        key: "policiesSettings",
        href: "/policies/settings",
        icon: FolderCog,
        module: "policies",
        // The settings belong to the whole organization; the page says so
        // to a manager of one unit.
        permissions: ["policies.manage"],
      },
      {
        key: "risksSettings",
        href: "/risks/settings",
        icon: FolderCog,
        module: "risks",
        // The settings belong to the whole organization; the page says so
        // to a manager of one unit, who reads them.
        permissions: ["risks.manage"],
      },
      {
        key: "trainingSettings",
        href: "/training/settings",
        icon: FolderCog,
        module: "training",
        // The settings belong to the whole organization; the page says so
        // to a manager of one unit, who reads them.
        permissions: ["training.manage"],
      },
];

export const navItems = [...navigation.flatMap((group) => group.items), ...moduleSettings];

/**
 * The module a page belongs to, from the menu item it sits under: `path` is
 * the address after the language, such as `/incidents/new`. Core for every
 * page that no module's item covers.
 */
export function moduleOfPath(path: string): ModuleOrCore {
  const item = navItems.find(
    (i) => i.module && (path === i.href || path.startsWith(`${i.href}/`)),
  );
  return item?.module ?? "core";
}

export type DashboardTileKey = keyof Dictionary["dashboard"]["tiles"];

/** The headings the dashboard's figures are grouped under. */
export type DashboardGroup = "incidents" | "investigations" | "actions" | "documents" | "risks" | "training";

/** The dashboard's figures, in order, each with the module it counts in. */
export const dashboardTiles: {
  key: DashboardTileKey;
  /** The module it counts in; any one of several. */
  module: ModuleOrCore | ModuleOrCore[];
  /** The heading it is shown under (ui-refresh 5.2). */
  group: DashboardGroup;
}[] = [
  { key: "openIncidents", module: "incidents", group: "incidents" },
  { key: "awaitingTriage", module: "incidents", group: "incidents" },
  { key: "seriousOpen", module: "incidents", group: "incidents" },
  { key: "overdueIncidents", module: "incidents", group: "incidents" },
  { key: "triagedOnTime", module: "incidents", group: "incidents" },
  { key: "timeToReport", module: "incidents", group: "incidents" },
  // Sentinel events and root cause analyses (quality review 8).
  { key: "sentinelUntracked", module: "investigations", group: "investigations" },
  { key: "overdueInvestigations", module: "investigations", group: "investigations" },
  // Actions on risks count too (risk management, decision 1).
  { key: "overdueActions", module: ["actions", "risks"], group: "actions" },
  { key: "highAndExtremeRisks", module: "risks", group: "risks" },
  { key: "risksNotAddressed", module: "risks", group: "risks" },
  { key: "risksPastReview", module: "risks", group: "risks" },
  { key: "trainingCompliance", module: "training", group: "training" },
  { key: "trainingExpiring", module: "training", group: "training" },
  { key: "documentsPastReview", module: "policies", group: "documents" },
  { key: "policiesDue", module: "policies", group: "documents" },
  { key: "awaitingMyApproval", module: "policies", group: "documents" },
  { key: "awaitingMyAcknowledgement", module: "policies", group: "documents" },
  { key: "acknowledgementCompletion", module: "policies", group: "documents" },
];

/** The dashboard's panels under the figures. */
export const dashboardPanels = {
  recentIncidents: "incidents",
  // The incidents assigned to the reader; risk work joins it with the risks module.
  myTasks: "incidents",
} as const satisfies Record<string, ModuleOrCore>;
