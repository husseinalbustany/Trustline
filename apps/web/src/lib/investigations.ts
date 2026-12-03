import type { Dictionary } from "@/i18n/dictionaries";
import type { ActionHierarchy, ActionStatus, ActionStrength } from "./actions";
import { api } from "./api";
import type { Localized } from "./localized";

/**
 * Investigations and root cause analysis (docs/specs/investigations.md).
 * What the reader may do comes with each answer (`moves`, `canWrite`,
 * `canEdit`, `canDecide`): the screens offer that and nothing else.
 */
export type InvestigationsText = Dictionary["investigations"];

export type Named = { id: string; name: Localized | null };

export const investigationStatuses = ["open", "in_review", "approved", "cancelled"] as const;
export type InvestigationStatus = (typeof investigationStatuses)[number];

/** One state, one tone (ui-refresh 5.8): waiting on a person is `info`. */
export const investigationTone = { open: "info", in_review: "info", approved: "good", cancelled: "neutral" } as const;

export type InvestigationSummary = {
  id: string;
  reference: string;
  title: Localized;
  orgUnitId: string | null;
  status: InvestigationStatus;
  sentinel: boolean;
  dueOn: string;
  overdue: boolean;
  leadId: string | null;
  incidentCount: number;
  openedAt: string;
  revision: number;
  /** The sentinel deadline, from the day the event was reported: it never moves. */
  sentinelDueOn?: string | null;
  /** With each row of the list: the names, so they show without a people picker. */
  lead?: Named | null;
  unit?: { id: string; name: Localized } | null;
};

export type InvestigationList = { today: string; items: InvestigationSummary[]; total: number };

export type InvestigationMove = "edit" | "members" | "link" | "cancel" | "analyse" | "submit" | "decide";

export type Investigation = InvestigationSummary & {
  lead: Named | null;
  members: Named[];
  incidents: { id: string; reference: string; canOpen: boolean }[];
  openedBy: string | null;
  originalDueOn: string;
  cancelledAt: string | null;
  cancelReason?: string | null;
  /** Each move of the due date, with its reason, oldest first: for the team and managers only. */
  dueChanges?: { fromOn: string; toOn: string; reason: string; changedBy: { id: string; name: Localized } | null; changedAt: string }[];
  /** The sentinel days its deadline was set with. */
  sentinelDays?: number | null;
  manages: boolean;
  onTeam: boolean;
  moves: InvestigationMove[];
};

export const timelineSources = ["statement", "record", "observation"] as const;
export const noteKinds = ["interview", "evidence", "observation", "meeting"] as const;
export const causeClasses = ["none", "contributing", "root"] as const;
export type CauseClass = (typeof causeClasses)[number];
export type CategoryCode = keyof InvestigationsText["fishbone"]["categories"];

export type TimelineEntry = {
  id: string;
  at: string | null;
  on: string | null;
  precision: "day" | "minute";
  text: Localized;
  source: (typeof timelineSources)[number];
  writtenBy: Named | null;
  writtenAt: string;
  revision: number;
};
export type Note = {
  id: string;
  kind: (typeof noteKinds)[number];
  text: Localized;
  evidenceReference: string | null;
  writtenBy: Named | null;
  writtenAt: string;
  correctedAt: string | null;
  correctedBy: Named | null;
  correctionReason: string | null;
  revision: number;
};
export type Chain = { id: string; problem: Localized; whys: Localized[]; position: number; revision: number };
export type Category = { id: string; code: CategoryCode | null; name: Localized | null; position: number; revision: number };
export type Cause = { id: string; text: Localized; categoryId: string | null; chainId: string | null; classification: CauseClass; revision: number };

export type Analysis = {
  revision: number;
  canWrite: boolean;
  timeline: TimelineEntry[];
  /** Null for a reader who is neither on the team nor a manager. */
  notes: Note[] | null;
  chains: Chain[];
  categories: Category[];
  causes: Cause[];
  rootCauses: number;
  contributingFactors: number;
};

export type Recommendation = {
  id: string;
  text: Localized;
  strength: ActionStrength;
  hierarchy: ActionHierarchy | null;
  proposedOwnerId: string | null;
  proposedOwner: Named | null;
  proposedDueOn: string | null;
  actionId: string | null;
  position: number;
  revision: number;
  causeIds: string[];
};
export type Recommendations = {
  revision: number;
  items: Recommendation[];
  actions: {
    id: string;
    reference: string;
    title: Localized;
    ownerId: string;
    dueOn: string;
    status: ActionStatus;
    overdue: boolean;
    strength: ActionStrength;
    /** The check's outcome, so a failed one is never shown as done (quality review 7, B1). */
    effectiveness?: "effective" | "not_effective" | null;
    checkOverdue?: boolean;
    owner?: { name: Localized } | null;
  }[];
  summary: { open: number; overdue: number; allWeaker: boolean };
  weakOnly: boolean;
  canWrite: boolean;
  canMakeActions: boolean;
};

export type ReportText = {
  summary: Localized | null;
  findings: Localized | null;
  conclusions: Localized | null;
  /** Why a root cause has no recommendation, and why a sentinel RCA has no stronger or intermediate action. */
  noRecommendationReason?: Localized | null;
  noStrongActionReason?: Localized | null;
};
export type ReportCause = { id: string; text: Localized; category: { code: CategoryCode | null; name: Localized | null } | null };
export type ReportContent = ReportText & {
  reference: string;
  title: Localized;
  timeline: Pick<TimelineEntry, "id" | "at" | "on" | "precision" | "text" | "source">[];
  rootCauses: ReportCause[];
  contributingFactors: ReportCause[];
  recommendations: { id: string; text: Localized; strength: ActionStrength; action: { id: string; reference: string } | null }[];
  weakOnly: boolean;
  /** Set on submitting: the submitter acknowledged that every recommendation is of the weaker kind. */
  weakOnlyAcknowledged?: boolean;
};
export type ReportStep = {
  position: number;
  kind: "review" | "approve";
  status: "waiting" | "pending" | "approved" | "returned" | "skipped";
  dueAt: string | null;
  decidedBy: Named | null;
  decidedAt: string | null;
  comment: string | null;
};
export type Report = {
  revision: number;
  status: InvestigationStatus;
  approvedAt: string | null;
  /** Null for a reader who is neither on the team nor a manager: they read `current`. */
  draft: ReportText | null;
  canEdit: boolean;
  canSubmit: boolean;
  missing: string[];
  /** Every recommendation and action is of the weaker kind: submitting then needs an acknowledgement. Null for readers. */
  weakOnly?: boolean | null;
  canDecide: boolean;
  decisionBlocked: "not_assignee" | "not_current_step" | "same_person" | null;
  current: { id: string; number: number; status: "in_review" | "approved"; contentHash: string; content: ReportContent } | null;
  submissions: {
    id: string;
    number: number;
    status: "in_review" | "approved" | "returned";
    contentHash: string;
    submittedAt: string;
    submittedBy: Named | null;
    decidedAt: string | null;
    steps: ReportStep[];
  }[];
};

export type InvestigationSettings = { sentinelDays: number; otherDays: number; untrackedAlertDays?: number; revision: number };

/** A sentinel event in the caller's reach with no approved investigation. */
export type UntrackedSentinel = {
  incident: { id: string; reference: string; canOpen: boolean };
  reportedOn: string;
  deadline: string;
  pastDeadline: boolean;
  investigation: { id: string; reference: string; status: InvestigationStatus } | null;
};
export type RouteStep = { position: number; kind: "review" | "approve"; roleId: string | null; roleName: Localized | null; userId: string | null; userName: Localized | null; dueInDays: number };
export type Route = { id: string; name: Localized | null; active: boolean; revision: number; steps: RouteStep[] } | null;

export const investigationPath = (lang: string, id: string) => `/${lang}/investigations/${id}`;

/** An open investigation the caller manages, which an incident could join (the link-investigation contract). */
export type LinkCandidate = {
  id: string;
  reference: string;
  title: Localized;
  unit: { id: string; name: Localized } | null;
  lead: Named;
  sentinel: boolean;
  dueOn: string;
  sentinelDueOn: string | null;
  overdue: boolean;
  incidentCount: number;
  /** Sent with the link, so a change made meanwhile is refused. */
  revision: number;
};
export type LinkCandidates = {
  incident: { id: string; reference: string };
  /** Already in an investigation under way: it joins no other, and nothing is listed. */
  alreadyInvestigated: boolean;
  items: LinkCandidate[];
  total: number;
  page: number;
  pageSize: number;
};
export const linkCandidatesPath = (incidentId: string, { q, unitId, page }: { q: string; unitId: string; page: number }) =>
  `/incidents/${incidentId}/investigation-candidates?${new URLSearchParams({ ...(q ? { q } : {}), ...(unitId ? { unitId } : {}), page: String(page) })}`;

/**
 * The investigation behind a reference such as `INV-2026-00012`, among
 * those the person reads; null when there is none they may open (the API
 * answers an empty list, never a refusal).
 */
export async function findInvestigation(reference: string): Promise<string | null> {
  const list = await api<InvestigationList>(`/investigations?reference=${encodeURIComponent(reference.toUpperCase())}`);
  return list.items[0]?.id ?? null;
}
