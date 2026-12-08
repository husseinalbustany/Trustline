import type { Dictionary } from "@/i18n/dictionaries";
import type { ActionStatus, ActionStrength } from "./actions";
import { api } from "./api";
import type { Localized } from "./localized";

/**
 * Committees, their meetings, minutes and the actions arising
 * (docs/specs/committees.md). Who may do what comes with each answer
 * (`you`): the screens offer that and nothing else.
 */
export type CommitteesText = Dictionary["committees"];

export type Named = { id: string; name: Localized };

export const committeeFrequencies = ["monthly", "bimonthly", "quarterly", "half_yearly", "yearly"] as const;
export type CommitteeFrequency = (typeof committeeFrequencies)[number];

export type CommitteeRow = {
  id: string;
  code: string;
  name: Localized;
  active: boolean;
  role: "chair" | "member" | "reader";
  openActions: number;
  overdueActions: number;
  nextMeeting: { id: string; meetingOn: string; startsAtTime?: string | null } | null;
  /** It has not met within its frequency. */
  notMet?: boolean;
};

export const meetingStatuses = ["planned", "draft", "awaiting_signature", "signed", "cancelled"] as const;
export type MeetingStatus = (typeof meetingStatuses)[number];

/** `startsAtTime`: HH:mm on the client's clock, when the meeting was given a time of day. */
export type MeetingRow = { id: string; reference: string; meetingOn: string; startsAtTime?: string | null; status: MeetingStatus };

/** An action of the shared engine that a signed decision called for. */
export type ActionArising = {
  id: string;
  reference: string;
  title: Localized;
  owner: Named;
  dueOn: string;
  status: ActionStatus;
  overdue: boolean;
  completedAt: string | null;
  /** The check's outcome, once the API sends it, so a failed one shows red. */
  effectiveness?: "effective" | "not_effective" | null;
  meeting: { id: string; reference: string; meetingOn: string };
  item: { id: string; title: Localized } | null;
  addedAfterSigning: boolean;
};

export type CommitteePage = {
  committee: {
    id: string;
    code: string;
    name: Localized;
    active: boolean;
    revision: number;
    /** Its roles: only to whoever holds `committees.manage` for the whole organization. */
    memberRoleId?: string | null;
    quorum?: number | null;
    minutesDueDays?: number;
    signatureDueDays?: number;
    chairRoleId?: string | null;
  };
  members: { chairs: Named[]; members: Named[] };
  you: { reads: true; prepares: boolean; chairs: boolean };
  packs: { id: string; number: string; month: string; status: "issued"; meetingOn: string | null }[];
  /** Null without the risks module, or for a reader who does not read them. */
  escalatedRisks: { id: string; reference: string; title: Localized; band: unknown; escalatedAt: string | null; lastReviewedOn: string | null }[] | null;
  meetings: MeetingRow[];
  openActions: ActionArising[];
  mattersArising: ActionArising[];
  /** Every action it decided, whatever its status: newest meeting first. */
  allActions?: ActionArising[];
  /** How often it meets, and whether it has. */
  cadence?: { frequency: CommitteeFrequency | null; lastMetOn: string | null; dueBy: string | null; notMet: boolean };
};

export type ProposedAction = {
  id: string;
  title: Localized;
  description: Localized | null;
  owner: Named;
  dueOn: string;
  orgUnitId: string | null;
  strength: ActionStrength;
  /** The action it became, once the minutes were signed. */
  action: { id: string; reference: string } | null;
};

export type MinuteItem = {
  id: string;
  position: number;
  title: Localized;
  discussion: Localized | null;
  decision: Localized | null;
  proposedActions: ProposedAction[];
  actions: ActionArising[];
  /** The incidents, investigations and risks it discussed, in the order named; `id` null when the reader cannot open one. */
  records?: ItemRecord[];
};

export const recordTypes = ["incident", "investigation", "risk"] as const;
export type RecordType = (typeof recordTypes)[number];

/** A record an item named, by the reference it had when named. */
export type ItemRecord = {
  type: RecordType;
  id: string | null;
  reference: string;
  canOpen: boolean;
  /** Its module is off, and this preparer (whole organization) may take it off: it then comes with its id. */
  removable?: boolean;
};

/** The most records one item may name (the API's `too_many_records`). */
export const MAX_ITEM_RECORDS = 10;

/** Where a record was discussed: signed minutes of committees the reader reads, newest first. */
export type DiscussedAt = {
  committee: { id: string; code: string; name: Localized };
  meeting: { id: string; reference: string; meetingOn: string };
  item: { id: string; position: number; title: Localized };
};

export type Meeting = {
  id: string;
  reference: string;
  committee: { id: string; code: string; name: Localized };
  meetingOn: string;
  /** HH:mm on the client's clock; null: no time of day given. */
  startsAtTime?: string | null;
  place: Localized | null;
  status: MeetingStatus;
  pack: { id: string; number: string; month: string; contentHash: string | null } | null;
  attendees: (Named & { status: "present" | "apologies" | "absent" })[];
  /** Who attended without being a member: staff by id, or someone from outside by name. */
  inAttendance?: ({ userId: string; name: Localized | null } | { userId: null; name: string })[];
  /** The members present against the number the committee asks; `met` null when it asks none. */
  quorum?: { required: number | null; present: number; met: boolean | null } | null;
  items: MinuteItem[];
  mattersArising: ActionArising[];
  chair: Named | null;
  contentHash: string | null;
  sentAt: string | null;
  signedBy: Named | null;
  signedAt: string | null;
  signatureId: string | null;
  cancelled: { at: string; reason: string | null } | null;
  /** The last sending back, with its comment: to those who prepare or chair it. */
  returned?: { at: string; by: Named | null; comment: string | null } | null;
  you: { prepares: boolean; signs: boolean; addsActions: boolean; maySendBack: boolean; mayCancel: boolean };
  /** Whoever sent the minutes, and before that whoever planned the meeting. */
  preparedBy?: Named | null;
  /** A reader who is neither a member nor a preparer, before signing: no minutes. */
  headerOnly?: boolean;
  revision: number;
};

/** One state, one tone (ui-refresh 5.8): waiting on a person is `info`. */
export const meetingTone = {
  planned: "info",
  draft: "info",
  awaiting_signature: "info",
  signed: "good",
  cancelled: "neutral",
} as const satisfies Record<MeetingStatus, string>;

export const committeePath = (lang: string, id: string) => `/${lang}/committees/${id}`;
export const meetingPath = (lang: string, id: string) => `/${lang}/committees/meetings/${id}`;

/**
 * The meeting behind a reference such as `CMT-2026-00004`, among the
 * committees the person reads; null when there is none they may open
 * (the API answers an empty list, never a refusal).
 */
export async function findMeeting(reference: string): Promise<string | null> {
  const { items } = await api<{ items: MeetingRow[] }>(`/committees/meetings?reference=${encodeURIComponent(reference.toUpperCase())}`);
  return items[0]?.id ?? null;
}
