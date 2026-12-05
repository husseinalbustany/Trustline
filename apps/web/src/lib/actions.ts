import type { Dictionary } from "@/i18n/dictionaries";
import { codeOf, statusOf } from "./api";
import type { Localized } from "./localized";

/**
 * The actions tracker (docs/specs/actions.md, "The actions module"): one
 * action of the shared engine, whatever record called for it.
 */
export type ActionsText = Dictionary["actions"];

export const actionSources = ["risk", "assessment", "incident", "investigation", "committee", "standalone", "control_check"] as const;
export type ActionSource = (typeof actionSources)[number];

export const actionStatuses = ["open", "in_progress", "completed", "verified", "cancelled"] as const;
export type ActionStatus = (typeof actionStatuses)[number];

export const actionStrengths = ["stronger", "intermediate", "weaker"] as const;
export type ActionStrength = (typeof actionStrengths)[number];

export const actionStates = ["overdue", "due_soon", "awaiting_check", "check_required", "check_overdue"] as const;
export type ActionState = (typeof actionStates)[number];

export const actionViews = ["mine", "unit", "all"] as const;
export type ActionView = (typeof actionViews)[number];

export const actionHierarchies = ["elimination", "substitution", "engineering", "administrative", "protective_equipment"] as const;
export type ActionHierarchy = (typeof actionHierarchies)[number];

export type ActionMove = "edit" | "complete" | "verify" | "cancel" | "reopen";

export type Names = { people: Record<string, Localized>; units: Record<string, Localized> };

export type ActionListItem = {
  id: string;
  reference: string;
  sourceType: ActionSource;
  /** `path`: the source's own page, when its type and id do not say it (a control check). */
  source: { type: ActionSource; id: string; reference: string; path?: string | null } | null;
  title: Localized;
  ownerId: string;
  orgUnitId: string | null;
  dueOn: string;
  originalDueOn: string;
  dueMoved: boolean;
  strength: ActionStrength;
  hierarchy: ActionHierarchy | null;
  status: ActionStatus;
  effectiveness: "effective" | "not_effective" | null;
  overdue: boolean;
  awaitingCheck: boolean;
  /** The effectiveness check is required of it (a sentinel event, a High or Extreme risk). */
  checkRequired?: boolean;
  /** The day its effectiveness check is due (completion plus the client's check days), and whether that has passed. */
  checkDueOn?: string | null;
  checkOverdue?: boolean;
  revision: number;
};

export type ActionList = Names & { items: ActionListItem[]; total: number; page: number; pageSize: number };

export type ActionCounts = {
  /** Open ones (open or in progress) per tab. */
  views: Record<ActionView, number>;
  /** Every action of each tab, as the list shows them. */
  totals?: Record<ActionView, number>;
  states: Record<ActionState, number>;
};

export type ActionEvent = {
  id: string;
  kind: string;
  actorId: string | null;
  occurredAt: string;
  details: Record<string, unknown> | null;
  /** The reason typed with a due-day move or a reopening, shown under its entry. */
  note?: { text: string; writtenBy: string | null; writtenAt: string; corrected: boolean } | null;
};

/** A reopened action's earlier cycle: what was done and checked before. */
export type ActionCycle = {
  status: ActionStatus;
  completedAt: string | null;
  completedBy: string | null;
  completionNote: string | null;
  evidenceReference: string | null;
  checkDueOn: string | null;
  effectiveness: "effective" | "not_effective" | null;
  verifiedBy: string | null;
  verifiedAt: string | null;
  verificationNote: string | null;
  cancelReason: string | null;
  reopenedAt: string | null;
  reopenedBy: string | null;
  /** Names the cycle for a correction; a correction gives it a new one. */
  versionId?: string;
  /** A part of it was corrected since. */
  corrected?: boolean;
};

/** The caller's own open actions, of every source (`GET /actions/mine/counts`). */
export type MyActionCounts = { open: number; overdue: number; dueSoon: number };

export type ActionDetail = Omit<ActionListItem, "source"> &
  Names & {
    source: { type: ActionSource; id: string; reference: string; path?: string | null; allWeaker: boolean } | null;
    description: Localized | null;
    completedAt: string | null;
    completedBy: string | null;
    completionNote: string | null;
    /** Where the evidence of what was done is kept. */
    evidenceReference?: string | null;
    verifiedBy: string | null;
    verifiedAt: string | null;
    verificationNote: string | null;
    cancelReason: string | null;
    createdBy: string | null;
    createdAt: string;
    /** `all` for a manager, `progress` for its owner (status and due day), or null. */
    editable: "all" | "progress" | null;
    moves: ActionMove[];
    events: ActionEvent[];
    /** Earlier cycles of a reopened action, oldest first. */
    earlier?: ActionCycle[];
  };

/** An action as an incident's answer lists it: the page's fields, without its names. */
export type IncidentActions = Names & {
  items: (ActionListItem & { description?: Localized | null; moves?: ActionMove[] })[];
  allWeaker: boolean;
  mayAdd: boolean;
};

/** The routes that serve an action: core, whatever the client's modules. */
export type ActionBase = "/actions";

/**
 * The page of an action. It is core: an action's owner and its source's
 * managers and readers open and work it with or without the actions module.
 */
export const actionPath = (lang: string, id: string) => `/${lang}/actions/${id}`;

/** The page of the record an action came from; null when it has none of its own here. */
export function sourcePath(lang: string, source: { type: ActionSource; id: string; path?: string | null } | null): string | null {
  switch (source?.type) {
    case "control_check":
      // An occurrence opens its check's page, as the API names it.
      return source.path ? `/${lang}${source.path}` : null;
    case "risk":
      return `/${lang}/risks/${source.id}`;
    case "assessment":
      return `/${lang}/risks/assessments/${source.id}`;
    case "incident":
      return `/${lang}/incidents/${source.id}`;
    case "investigation":
      return `/${lang}/investigations/${source.id}`;
    case "committee":
      return `/${lang}/committees/meetings/${source.id}`;
    default:
      return null;
  }
}

/**
 * The one state a row shows (ui-refresh 5.8): time run out is `danger`,
 * waiting on a person `info`, done `good`.
 */
type StateOf = Pick<ActionListItem, "status" | "overdue" | "awaitingCheck"> &
  Partial<Pick<ActionListItem, "effectiveness" | "checkOverdue">>;

/**
 * The one pill of an action's state, everywhere it is listed. A check that
 * found it not effective is said so, in red, never as a success (quality
 * review 7, B1); a check that is late is red too.
 */
export function stateOf(action: StateOf) {
  if (action.overdue) return { key: "overdue", tone: "danger" } as const;
  if (action.status === "verified" && action.effectiveness === "not_effective") return { key: "notEffective", tone: "danger" } as const;
  if (action.status === "completed" && action.checkOverdue) return { key: "checkOverdue", tone: "danger" } as const;
  if (action.awaitingCheck) return { key: "awaitingCheck", tone: "info" } as const;
  const tone = { open: "neutral", in_progress: "info", completed: "good", verified: "good", cancelled: "neutral" } as const;
  return { key: action.status, tone: tone[action.status] } as const;
}

/** The words of a state, as `stateOf` names it. */
export const stateWord = (t: ActionsText, key: ReturnType<typeof stateOf>["key"]) =>
  key === "overdue"
    ? t.overdue
    : key === "awaitingCheck"
      ? t.awaitingCheck
      : key === "notEffective"
        ? t.effectiveness.not_effective
        : key === "checkOverdue"
          ? t.checkOverdue
          : t.status[key];

/** The words for a refusal, from the screen's own list of them. */
export function explainWith(errors: Record<string, string>, err: unknown): string {
  const code = codeOf(err);
  if (code && Object.hasOwn(errors, code)) return errors[code];
  const status = statusOf(err);
  if (status === 401) return errors.signedOut;
  if (status === 404) return errors.notFound;
  if (status === 403) return errors.missing_permission;
  if (status === 429) return errors.tooMany;
  if (status === 400) return errors.invalid;
  return errors.generic;
}
