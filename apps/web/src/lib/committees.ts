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

export type CommitteeRow = {
  id: string;
  code: string;
  name: Localized;
  active: boolean;
  role: "chair" | "member" | "reader";
  openActions: number;
  overdueActions: number;
  nextMeeting: { id: string; meetingOn: string } | null;
};

export const meetingStatuses = ["planned", "draft", "awaiting_signature", "signed", "cancelled"] as const;
export type MeetingStatus = (typeof meetingStatuses)[number];

export type MeetingRow = { id: string; reference: string; meetingOn: string; status: MeetingStatus };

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
  meeting: { id: string; reference: string; meetingOn: string };
  item: { id: string; title: Localized } | null;
  addedAfterSigning: boolean;
};

export type CommitteePage = {
  committee: { id: string; code: string; name: Localized; active: boolean; revision: number };
  members: { chairs: Named[]; members: Named[] };
  you: { reads: true; prepares: boolean; chairs: boolean };
  packs: { id: string; number: string; month: string; status: "issued"; meetingOn: string | null }[];
  /** Null without the risks module, or for a reader who does not read them. */
  escalatedRisks: { id: string; reference: string; title: Localized; band: unknown; escalatedAt: string | null; lastReviewedOn: string | null }[] | null;
  meetings: MeetingRow[];
  openActions: ActionArising[];
  mattersArising: ActionArising[];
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
};

export type Meeting = {
  id: string;
  reference: string;
  committee: { id: string; code: string; name: Localized };
  meetingOn: string;
  place: Localized | null;
  status: MeetingStatus;
  pack: { id: string; number: string; month: string; contentHash: string | null } | null;
  attendees: (Named & { status: "present" | "apologies" })[];
  items: MinuteItem[];
  mattersArising: ActionArising[];
  chair: Named | null;
  contentHash: string | null;
  sentAt: string | null;
  signedBy: Named | null;
  signedAt: string | null;
  signatureId: string | null;
  cancelled: { at: string; reason: string | null } | null;
  you: { prepares: boolean; signs: boolean; addsActions: boolean };
  /** A reader who is neither a member nor a preparer, before signing: no minutes. */
  headerOnly?: boolean;
  revision: number;
};

/** One state, one tone (ui-refresh 5.8): waiting on a person is `info`. */
export const meetingTone = {
  planned: "neutral",
  draft: "info",
  awaiting_signature: "info",
  signed: "good",
  cancelled: "neutral",
} as const satisfies Record<MeetingStatus, string>;

export const committeePath = (lang: string, id: string) => `/${lang}/committees/${id}`;
export const meetingPath = (lang: string, id: string) => `/${lang}/committees/meetings/${id}`;

/**
 * The meeting behind a reference such as `CMT-2026-00004`, among the
 * committees the person reads; null when there is none they may open.
 * The API has no lookup by reference, so their meetings are listed.
 */
export async function findMeeting(reference: string): Promise<string | null> {
  const wanted = reference.toUpperCase();
  const { items } = await api<{ items: CommitteeRow[] }>("/committees");
  const lists = await Promise.all(
    items.map((c) => api<{ items: MeetingRow[] }>(`/committees/${c.id}/meetings`).catch(() => ({ items: [] as MeetingRow[] }))),
  );
  return lists.flatMap((l) => l.items).find((m) => m.reference.toUpperCase() === wanted)?.id ?? null;
}
