import type { Localized } from "./localized";

export const incidentTypes = ["incident", "near_miss", "hazard"] as const;
export type IncidentType = (typeof incidentTypes)[number];

export const harmLevels = [
  "none",
  "mild",
  "moderate",
  "severe",
  "death",
] as const;
export type HarmLevel = (typeof harmLevels)[number];

/** The statuses this app has wording for. */
export const incidentStatuses = [
  "new",
  "triaged",
  "in_progress",
  "awaiting_sign_off",
  "closed",
  "rejected",
  // A report of an event already reported: joined to the incident kept (incident-duplicates contract).
  "duplicate",
] as const;
export type KnownStatus = (typeof incidentStatuses)[number];
/**
 * A status as the API sends it. It may be one added to the API after this
 * app was built, so nothing here may assume it is one of the known ones:
 * word it with `wordFor`, colour it with `statusToneOf`.
 */
export type IncidentStatus = KnownStatus | (string & {});

/** `due`: the nearest live deadline first, what is overdue at the top. */
export const sortOrders = ["newest", "oldest", "harm", "due"] as const;
export type SortOrder = (typeof sortOrders)[number];

export type CommentVisibility = "everyone" | "internal";

type Named = { id: string; name: Localized };

export type IncidentCategory = {
  id: string;
  code: string;
  name: Localized;
  /** With `?includeInactive=true`: false for a switched-off category. */
  active?: boolean;
};

export type IncidentSummary = {
  open: number;
  awaitingTriage: number;
  closedLast30Days: number;
  /** Open incidents assigned to the caller. */
  assignedToMe: number;
  /** Open incidents that are severe, a death, or a sentinel event. */
  serious: number;
  /**
   * The median time from opening the report form to sending it, over the
   * last 30 days. Null when no report in that time carries a start time.
   */
  medianSecondsToReport: number | null;
  /**
   * Open incidents past their deadline, among those the caller sees in
   * full: what the list gives for `overdue=true`.
   */
  overdue: number;
  /**
   * Of the incidents reported in the last 30 days that have been triaged,
   * the share triaged before their deadline, as a whole percentage. Null
   * when none has been triaged.
   */
  triagedOnTime: number | null;
  /**
   * The days "the last 30 days" are on the hospital's calendar, as the
   * list's `from` and `to` take them.
   */
  last30Days: { from: string; to: string };
};

/**
 * The two deadlines of an incident. All null for someone who sees it only
 * as its reporter, and possibly, for a few minutes, on an incident stored
 * by a release that did not know of deadlines.
 */
export type Deadlines = {
  triageDueAt: string | null;
  closeDueAt: string | null;
  /** Which deadline has passed while it still counted, if one has. */
  overdue: "triage" | "closure" | null;
};

export type IncidentListItem = {
  id: string;
  reference: string;
  type: IncidentType;
  category: Named;
  orgUnit: Named;
  ownerUnit: Named | null;
  occurredAt: string;
  reportedAt: string;
  harmLevel: HarmLevel;
  isSentinel: boolean;
  status: IncidentStatus;
  assignedToMe: boolean;
  descriptionExcerpt: string;
  /**
   * `reporter` when the caller sees it only as its reporter: its status is
   * then said in the reporter's plain words.
   */
  access: "full" | "reporter";
  /** How it arrived. Null unless the caller is told who reported it. */
  channel: "app" | "public" | "whatsapp" | null;
  /** In the list: the reference of the incident kept, for a duplicate. */
  duplicateOf?: string | null;
} & Deadlines;

export type IncidentList = { items: IncidentListItem[]; total: number };

type Note = { note: string | null } | null;

/**
 * What a change of status is, whatever status it leads to. The API names it
 * on every move it offers; buttons, notes and timeline wording follow it.
 */
export const moveKinds = [
  "start",
  "close",
  "reject",
  "reopen",
  "request_sign_off",
  "sign_off",
  "send_back",
  "withdraw",
] as const;
export type MoveKind = (typeof moveKinds)[number] | (string & {});

/**
 * In which capacity something was done; one of the two is always true. It
 * is what the screen says when no person is named. `byReporter`: as the
 * reporter, whose name this reader may not see (or who gave none).
 * `byStaff`: as a member of the hospital's staff, who is not named to a
 * reader who came with a follow-up code.
 *
 * "The reporter" is said on `byReporter` alone, never worked out from who
 * the person is: a handler who also reported the incident writes under
 * their own name.
 */
type Unnamed = { byReporter: boolean; byStaff: boolean };

/** A changed value as an event records it: the new shape, or the older plain one. */
export type Was<T> = T | { from: T; to: T };

/** One entry on the timeline. What `details` holds depends on the kind. */
export type IncidentEvent = {
  id: string;
  occurredAt: string;
  /** Null when the reader is not shown who it was: see `Unnamed`. */
  actor: Named | null;
  fromStatus: IncidentStatus | null;
  toStatus: IncidentStatus | null;
} & Unnamed &
  (
    | { kind: "reported"; details: null }
    | {
        kind: "triaged";
        /**
         * Only what the triage changed, each as `{ from, to }`. Events stored
         * before that hold every field as a plain value.
         */
        details: {
          harmLevel?: Was<HarmLevel>;
          isSentinel?: Was<boolean>;
          ownerUnitId?: Was<string | null>;
          categoryId?: Was<string>;
        } | null;
      }
    | {
        kind: "assigned";
        details: { ownerUnitId: string; assignedTo: string | null };
      }
    | {
        kind: "closed" | "rejected" | "signed_off";
        details: Note;
      }
    | {
        /**
         * Reopening starts a new closing deadline. The one it replaced and
         * the new one are kept, for those handling it (absent in the
         * reporter's view, and in events stored before).
         */
        kind: "reopened";
        details: {
          note: string | null;
          triageDueAt?: { from: string | null; to: string | null };
          closeDueAt?: { from: string | null; to: string | null };
        } | null;
      }
    | {
        /**
         * A request for sign-off taken back carries `withdrawn`. The note it
         * was withdrawn with is not for the reporter: absent in their view.
         */
        kind: "status_changed";
        details: { note?: string | null; withdrawn?: boolean } | null;
      }
    | {
        /** Joined to the incident kept. A reporter is given its reference only, never the reason. */
        kind: "marked_duplicate";
        details: { note?: string | null; keptId?: string; keptReference?: string } | null;
      }
    | {
        /** Handled on its own again. A reporter sees the event, no details. */
        kind: "duplicate_undone";
        details: { note?: string | null } | null;
      }
    | {
        /** On the incident kept: a report joined to it, and whether it brought the need for a second signature. */
        kind: "duplicate_joined";
        details: { note?: string | null; duplicateId?: string; duplicateReference?: string; signOffCarriedOver?: boolean } | null;
      }
    | {
        /** On the incident kept: a joined report separated again. */
        kind: "duplicate_separated";
        details: { note?: string | null; duplicateId?: string; duplicateReference?: string } | null;
      }
    | {
        /** The note is the closure summary being proposed. */
        kind: "sign_off_requested";
        details: Note;
      }
    | {
        /** Its note is not for the reporter: null in the reporter's view. */
        kind: "sent_back";
        details: Note;
      }
    | {
        kind: "commented";
        /** `draftedWithAssistant`: the text began with the AI assistant (quality review 4, A1). */
        details: { commentId: string; visibility: CommentVisibility; draftedWithAssistant?: boolean };
      }
  );

export type IncidentComment = Unnamed & {
  id: string;
  /** Null when the reader is not shown who wrote it. */
  author: Named | null;
  body: string;
  visibility: CommentVisibility;
  createdAt: string;
  /** Drafted with the AI assistant, edited or not, before the person posted it. */
  draftedWithAssistant?: boolean;
};

/** An org unit as an incident names it: still named when switched off. */
type Unit = Named & { active: boolean };

/** A change of status the caller may make now, as the API offers it. */
export type StatusMove = {
  to: IncidentStatus;
  noteRequired: boolean;
  /**
   * The move is refused (400 `revision_required`) unless it says which
   * version of the incident it was decided on: a sign-off is of what the
   * signer was looking at.
   */
  revisionRequired: boolean;
  /** Sent back with the change: two moves can lead to the same status. */
  kind: MoveKind;
};

/** Why a report is offered as a possible duplicate (spec 7). */
export type DuplicateReason = "same_unit" | "same_category" | "within_48h" | "ai";

/** A report that may be of the same event: `GET /incidents/:id/duplicates/candidates`. */
export type DuplicateCandidate = {
  id: string;
  reference: string;
  type: IncidentType;
  status: IncidentStatus;
  harmLevel: HarmLevel;
  isSentinel: boolean;
  category: Named;
  orgUnit: Named;
  occurredAt: string;
  reportedAt: string;
  descriptionExcerpt: string;
  why: DuplicateReason[];
  /** Null when this report may be marked a duplicate of it; else the API's code for why not. */
  blocked: string | null;
};

/**
 * The incident a duplicate was joined to. Its status is what the duplicate's
 * reporter follows, and `closureSummary` its closing words to reporters, once
 * closed. Someone who came with a follow-up code is given no id or number.
 */
export type DuplicateOf = { id?: string; reference?: string; status: IncidentStatus; closureSummary: string | null };

/** A report joined to the one kept (spec 1): on the kept incident, as this reader may see it. */
export type DuplicateReport = {
  id: string;
  reference: string;
  occurredAt: string;
  reportedAt: string;
  description: string;
  /** Whether this reader may know who reported it; `reporter` null then means anonymous. */
  reporterShown: boolean;
  reporter: Named | null;
  markedAt: string;
  markedBy: Named | null;
  reason: string | null;
  canUndo: boolean;
};

export type Incident = Omit<
  IncidentListItem,
  "descriptionExcerpt" | "assignedToMe" | "orgUnit" | "ownerUnit" | "duplicateOf"
> & {
  orgUnit: Unit;
  ownerUnit: Unit | null;
  description: string;
  immediateAction: string | null;
  /**
   * Whether this reader may know who reported it. When false, `reporter` is
   * null and says nothing: a named and an anonymous report look the same.
   */
  reporterShown: boolean;
  /** With `reporterShown`: null means it was reported anonymously. */
  reporter: Named | null;
  /** A sentinel event or a death: closing it takes a second person. */
  needsSignOff: boolean;
  /**
   * For those handling it, when it needs sign-off: how many active people,
   * other than whoever asked for the closure (or, before anyone has, the
   * reader), could give the second signature. 0 means nobody can.
   */
  signOff?: { others: number } | null;
  /** Who asked for it to be closed, while it awaits sign-off. */
  closureRequestedBy: Named | null;
  closureRequestedAt: string | null;
  /** Always null for someone who sees the incident only as its reporter. */
  assignedTo: Named | null;
  triagedAt: string | null;
  closedAt: string | null;
  /** While it awaits sign-off: the summary being proposed. */
  closureSummary: string | null;
  rejectionReason: string | null;
  /** A report marked as a duplicate: the incident it was joined to. */
  duplicateOf?: DuplicateOf | null;
  /** Whether the reader may mark this report as a duplicate now (the kept incident is checked when chosen). */
  canMarkDuplicate?: boolean;
  /** On a duplicate: whether the reader may undo the marking now. */
  canUndoDuplicate?: boolean;
  /** On the incident kept: the reports joined to it, as this reader may see them. */
  duplicates?: DuplicateReport[];
  /**
   * Raised by every triage and status change (not by a comment); sent back
   * so a decision made on a stale page is refused.
   */
  revision: number;
  /**
   * With the investigations module, for whoever sees it in full: the
   * investigation that covers it, whether one is required before it can
   * be closed, whether the reader may open one, and whether the sentinel
   * requirement, kept after the flag was taken off, waits for a release.
   */
  investigation?: { id: string; reference: string; status: string; canOpen: boolean } | null;
  investigationRequired?: boolean;
  canOpenInvestigation?: boolean;
  sentinelReleasable?: boolean;
  /** A sentinel event where the client has no investigations module: no RCA is tracked for it. */
  investigationNotTracked?: boolean;
  /** Names for the ids its events mention, including ones no longer listed. */
  people: Record<string, Localized>;
  units: Record<string, Localized>;
  categories: Record<string, Localized>;
  canTriage: boolean;
  /** The caller may triage it, and its status still allows that. */
  canRetriage: boolean;
  /** The status changes the caller may make now. The API holds the rules. */
  moves: StatusMove[];
  events: IncidentEvent[];
  comments: IncidentComment[];
};

export type AssignableUser = {
  id: string;
  name: Localized;
  orgUnitId: string | null;
};

/**
 * The wording for a code the API sent, or `other` when this app has none
 * for it yet: a raw code is never shown.
 */
export const wordFor = (
  words: Record<string, string>,
  code: string | null | undefined,
  other: string,
): string => (code != null && Object.hasOwn(words, code) ? words[code] : other);

/**
 * One tone per status (ui-refresh 5.8): an open incident is waiting on a
 * person, so `info`; an ended one carries no judgement, so `neutral`.
 * Time running out is told by the deadline beside it, not by the status.
 */
const statusTone: Record<KnownStatus, "info" | "neutral"> = {
  // Not red: a reporter's fresh report is waiting, not in trouble.
  new: "info",
  triaged: "info",
  in_progress: "info",
  awaiting_sign_off: "info",
  closed: "neutral",
  rejected: "neutral",
  duplicate: "neutral",
};

export const statusToneOf = (status: IncidentStatus) =>
  Object.hasOwn(statusTone, status)
    ? statusTone[status as KnownStatus]
    : "neutral";

/** Severe harm, a death or a sentinel event: marked so it cannot be missed. */
export const isSerious = (incident: {
  harmLevel: HarmLevel;
  isSentinel: boolean;
}) =>
  incident.isSentinel ||
  incident.harmLevel === "severe" ||
  incident.harmLevel === "death";

export const harmTone = {
  none: "neutral",
  mild: "neutral",
  moderate: "danger",
  severe: "critical",
  death: "critical",
} as const;

/**
 * The deadline an incident is being held to now, if any: the one for triage
 * while it is new, the one for closure while it is being handled, none once
 * it has ended. `late` when it has passed.
 *
 * The API decides what is overdue; this only picks which of the two dates
 * to put in words, and notices a deadline that passed after the page was
 * fetched.
 */
export function liveDeadline(
  incident: Partial<Deadlines> & { status: IncidentStatus },
  now: Date,
): { kind: "triage" | "closure"; due: Date; late: boolean } | null {
  const kind =
    incident.overdue ??
    (incident.status === "new"
      ? "triage"
      : ["triaged", "in_progress", "awaiting_sign_off"].includes(
            incident.status,
          )
        ? "closure"
        : null);
  if (!kind) return null;
  const iso = kind === "triage" ? incident.triageDueAt : incident.closeDueAt;
  const due = iso ? new Date(iso) : null;
  if (!due || Number.isNaN(due.getTime())) return null;
  return {
    kind,
    due,
    late: incident.overdue === kind || due.getTime() < now.getTime(),
  };
}

/**
 * What the API answers when a report is sent. Someone signed in gets the
 * incident and its reference. Someone who is not gets neither: references
 * run in one series, and one of them would tell a stranger how many
 * incidents the hospital has had.
 */
export type ReportSent = {
  id?: string;
  reference?: string;
  /** Only for an anonymous report, and only this once. */
  followUpCode?: string;
};

/**
 * What every reader of an incident gets, signed in or not: the report, its
 * timeline and its comments, without the number it is filed under.
 */
export type IncidentView = Omit<Incident, "id" | "reference">;

/**
 * An incident as someone holding its follow-up code reads it: the
 * reporter's view, without its number and with no person named.
 */
export type FollowUpView = IncidentView & {
  /** Whose report this is, and the languages its names are written in. */
  hospital: {
    name: Localized;
    locales: string[];
    defaultLocale: string;
    /**
     * The organization's clock, which every time on the page is shown on.
     * Absent from an API older than the page.
     */
    timeZone?: string;
    /** Chooses the page's words and the card notice; absent from an API before profiles. */
    industryProfile?: "healthcare" | "infosec";
  };
};

/** What the report form needs, for someone who has not signed in. */
export type PublicReporting = {
  name: Localized;
  /** Chooses the form's words; absent from an API before profiles (healthcare). */
  industryProfile?: "healthcare" | "infosec";
  locales: string[];
  defaultLocale: string;
  /**
   * The hospital's clock, which "when it happened" is typed on. Absent from
   * an API older than the form.
   */
  timeZone?: string;
  /**
   * Too many reports have reached the organization this hour: the form
   * takes none until the hour moves on. Absent from an API older than this
   * page, which says so only when a report is sent.
   */
  paused?: boolean;
  /** When paused, the seconds until it takes reports again, if known. */
  retryAfterSeconds?: number | null;
  orgUnits: {
    id: string;
    parentId: string | null;
    type: "facility" | "department" | "unit";
    name: Localized;
  }[];
  categories: IncidentCategory[];
};
