import type { Localized } from "./localized";

/** The compliance calendar (docs/specs/compliance-calendar.md; Hadi's contract, 4 Dec). */
type Named = { id: string; name: Localized };

export const checkResults = ["done", "done_with_issues", "not_done"] as const;
export type CheckResult = (typeof checkResults)[number];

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
  current: { status: "open" | "performed"; dueOn: string } | null;
};

export type Occurrence = {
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
  signature: { id: string; signedAt: string; contentHash: string } | null;
  mayPerform: boolean;
  maySign: boolean;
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
  /** Newest due day first. */
  occurrences: Occurrence[];
  you: { manages: boolean; performs: boolean; reviews: boolean };
};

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
