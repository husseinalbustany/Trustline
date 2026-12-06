import type { Localized } from "./localized";

/** The compliance calendar (docs/specs/compliance-calendar.md; Hadi's contract, 4 Dec). */
type Named = { id: string; name: Localized };

export const checkResults = ["done", "done_with_issues", "not_done"] as const;
export type CheckResult = (typeof checkResults)[number];

/**
 * When an occurrence was performed and when it was recorded (decisions 12
 * and 13): the same day for one recorded as it happened; for one recorded
 * later, the day given and the day it was brought in. Null until performed.
 */
export type Performance = {
  performedOn: string | null;
  recordedAt: string | null;
  recordedOn: string | null;
  recordedLate: boolean;
  /** By the day performed; null until performed. */
  onTime: boolean | null;
};

export type CheckListItem = {
  id: string;
  reference: string;
  title: Localized;
  requirements: string[];
  starterCode: string | null;
  frequencyMonths: number;
  performer: Named;
  reviewer: Named;
  nextDueOn: string | null;
  overdue: boolean;
  active: boolean;
  revision: number;
  /** The occurrence not yet signed. */
  current: ({ id: string; checkId: string; status: "open" | "performed"; dueOn: string } & Performance) | null;
};

export type Occurrence = Performance & {
  id: string;
  dueOn: string;
  status: "open" | "performed" | "signed";
  overdue: boolean;
  result: CheckResult | null;
  note: Localized | null;
  evidenceReference: string | null;
  performedBy: Named | null;
  performedAt: string | null;
  reviewedBy: Named | null;
  reviewedAt: string | null;
  reviewNote: Localized | null;
  signature: { id: string; meaning: string; signedAt: string; contentHash: string } | null;
  mayPerform: boolean;
  /** May be recorded as performed before the calendar was used (decision 12). */
  mayRecordLater: boolean;
  maySign: boolean;
  /** Why a check recorded later is recorded only now. */
  lateReason: Localized | null;
  /** Written before a result not done or done with issues is signed (12.4.2.1). */
  remediationNote: Localized | null;
  /** The result was not done, or done with issues: a note and an action are needed before signing. */
  needsRemediation: boolean;
};

export type Check = CheckListItem & {
  description: Localized | null;
  createdAt: string;
  endedAt: string | null;
  endedReason: Localized | null;
  /** When a check performed before the calendar was used may be recorded later. */
  recordLater: { startedOn: string; closesOn: string; latestPerformedOn: string; open: boolean };
  /** Newest due day first. */
  occurrences: Occurrence[];
  you: { manages: boolean; performs: boolean; reviews: boolean };
};

/** On-time performance of the occurrences due between two days (decision 13). */
export type Measures = {
  from: string;
  to: string;
  today: string;
  due: number;
  measured: number;
  performed: number;
  onTime: number;
  late: number;
  notPerformed: number;
  notYetDue: number;
  signed: number;
  recordedLate: { total: number; onTime: number; late: number };
  onTimePercent: number | null;
};

/** The meaning a recorded-later occurrence is signed with. */
export const RECORDED_LATER_MEANING = "control_check_reviewed_recorded_later";

export type Starter = { code: string; title: Localized; description: Localized; requirements: string[]; frequencyMonths: number };

export const compliancePath = (lang: string) => `/${lang}/compliance`;
export const checkPath = (lang: string, id: string) => `/${lang}/compliance/checks/${id}`;

/** "12.4.2, A3.2.1" into its parts, as the API takes them. */
export const requirementsOf = (text: string) =>
  text
    .split(/[,،;\s]+/)
    .map((r) => r.trim())
    .filter(Boolean)
    .slice(0, 20);
