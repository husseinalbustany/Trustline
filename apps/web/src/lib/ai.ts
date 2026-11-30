import type { Localized } from "./localized";

export const aiFeatures = ["drafting", "insights", "assistant"] as const;
export type AiFeature = (typeof aiFeatures)[number];

/** Who processes the requests of a feature, and where. */
export type AiProvider = {
  kind: "anthropic" | "bedrock" | (string & {});
  region: string;
  inferenceType: "in_region" | "regional" | "global" | (string & {});
};

export type AiFeatureState = {
  feature: AiFeature | (string & {});
  offered: boolean;
  active: boolean;
  provider: AiProvider | null;
  /** Only to whole-organization administrators: */
  reason?: string | null;
  model?: string | null;
  quickModel?: string | null;
  allowance?: number | null;
  used?: number;
  warning?: boolean;
  reached?: boolean;
};

export type AiSettings = {
  available: boolean;
  enabled: boolean;
  features: AiFeatureState[];
  month?: string;
  resetsOn?: string;
  medicalOptionAllowed?: boolean;
  switchedBy?: { id: string; name: Localized | null } | null;
  switchedAt?: string | null;
};

/** The AI refusals every feature may answer, with what they carry. */
export const aiRefusals = [
  "ai_not_offered",
  "ai_switched_off",
  "ai_allowance_reached",
  "ai_spending_limit",
  "ai_unavailable",
  "ai_request_too_large",
] as const;

/* ---------- Drafting ---------- */

export type DraftQuestion = { id: string; text: string; reason: string };

export type DraftTurn =
  | { seq: number; kind: "questions"; body: { round: number; questions: DraftQuestion[] } }
  | { seq: number; kind: "answers"; body: { round: number; answers: { questionId: string; answer: string | null }[] } }
  | { seq: number; kind: "revision_request"; body: { instruction: string; locale: string } }
  | { seq: number; kind: string; body: Record<string, unknown> };

export type DraftMark = { section: string; text: string };

export type DraftVersion = {
  number: number;
  author: "assistant" | "person" | (string & {});
  title: Localized;
  content: Record<string, Record<string, string | null>>;
  gaps: DraftMark[];
  assumptions: DraftMark[];
  sources: { documentId: string; number: string; title: Localized }[];
  model: string | null;
  createdAt: string;
};

export type Draft = {
  id: string;
  status: "asking" | "ready" | "drafted" | "handed_over" | (string & {});
  documentTypeId: string;
  locale: string;
  request: string;
  rounds: number;
  maxRounds: number;
  revision: number;
  designId: string | null;
  documentId: string | null;
  handedOverVersion: number | null;
  createdAt: string;
  lastActivityAt: string;
  openQuestions: DraftQuestion[];
  turns: DraftTurn[];
  versions: DraftVersion[];
};

export type DraftSummary = Pick<
  Draft,
  "id" | "status" | "documentTypeId" | "locale" | "request" | "createdAt" | "lastActivityAt"
> & { versions: number };

/** The marks the assistant leaves in its text, in each language. */
export const gapMark = /\[(To be decided|À décider|لم يُحدَّد بعد)\s?:[^\]]*\]/g;
export const assumptionMark = /\[(Assumed|Hypothèse|افتراض)\s?:[^\]]*\]/g;

// Insights on incidents (docs/specs/ai-insights.md).

export const suggestionKinds = ["triage", "duplicates", "closure_summary", "cause_hypotheses"] as const;
/**
 * The kinds whose "use" saves nothing on the incident: their button is
 * "Noted", and they are not counted as used (quality review 4, A3).
 */
export const notedKinds: readonly SuggestionKind[] = ["duplicates", "cause_hypotheses"];
/** The incident statuses from which a closure summary is offered. */
export const closureSummaryFrom = ["in_progress", "awaiting_sign_off", "closed"] as const;
export type SuggestionKind = (typeof suggestionKinds)[number];

export type Evidence =
  | { kind: "passage"; text: string }
  | { kind: "incident"; incidentId: string; reference: string };

export type Suggestion = {
  id: string;
  kind: SuggestionKind;
  status: "open" | "empty" | "used" | "noted" | "dismissed";
  trigger: "request" | "arrival" | "daily";
  createdAt: string;
  locale: string;
  medical: boolean;
  confidence: "several_cases" | "some_signal" | "weak_signal" | null;
  content:
    | null
    | { categoryId: string | null; categoryCode: string | null; categoryName: Record<string, string | undefined> | null; harmLevel: string | null; reason: string }
    | { matches: { incidentId: string; reference: string; reason: string; passages: string[] }[] }
    | { summary: string }
    | { hypotheses: { cause: string; factor: string; confirmIf: string; ruleOutIf: string; passages: string[] }[] };
  evidence: Evidence[];
  ownView: string | null;
  requestedBy: { id: string; name: Record<string, string | undefined> } | null;
  decidedBy: { id: string; name: Record<string, string | undefined> } | null;
  decidedAt: string | null;
  dismissReason: string | null;
  specialist: { id: string; name: Record<string, string | undefined> } | null;
  notice: string;
  medicalNotice: string | null;
};

export type InsightPanel = {
  used: boolean;
  reason: null | "not_offered" | "switched_off" | "medical_decision";
  kinds: Record<SuggestionKind, boolean>;
  medical: boolean;
  notice: string;
  medicalNotice: string | null;
  suggestions: Suggestion[];
  hiddenCauses: number;
};

export type InsightSettings = {
  offered: boolean;
  reason: string | null;
  active: boolean;
  kinds: { triage: boolean; duplicates: boolean; closureSummary: boolean; causeHypotheses: boolean };
  runs: "on_request" | "on_arrival" | "daily";
  revision: number;
  categories: { id: string; code: string; name: Record<string, string | undefined>; active: boolean; clinical: boolean }[];
  medicalOption: null | {
    switchedOn: boolean;
    effective: boolean;
    agreement: {
      version: string;
      draft: boolean;
      signed: null | {
        id: string;
        version: string;
        current: boolean;
        signedBy: { id: string; name: Record<string, string | undefined> };
        signedAt: string;
        method: "password" | "pin";
        confirmedByTrustline: boolean;
        confirmedAt: string | null;
      };
    };
  };
  outcomes: { month: string; byKind: Record<string, { shown: number; used: number; dismissed: number; empty: number }> };
};

// The chat assistant (docs/specs/ai-conversational-assistant.md).

export type AssistantSettings = {
  offered: boolean;
  reason: string | null;
  answers: boolean;
  actions: boolean;
  retentionDays: number;
  revision: number;
};

export type AssistantAction = {
  id: string;
  kind: "comment_incident" | "start_draft" | "other";
  status: "proposed" | "done" | "refused" | "cancelled" | "expired";
  summary:
    | { incident?: { id: string; reference: string }; comment?: string }
    | { documentType?: { id: string; code: string; name: Record<string, string | undefined> }; request?: string }
    | { what?: string }
    | null;
  result: null | { commentId: string } | { draftId: string } | { code: string; status?: number };
  createdAt: string;
  decidedAt: string | null;
};

/**
 * A figure the assistant answered from, as values the screen words from
 * assistant.figures.*. Answers kept from before carry no values.
 */
type ByType = { type: string; count: number }[];
export type FigureSource =
  | { kind: "figure"; key: "open_by_status"; values?: { new: number; triaged: number; inProgress: number; awaitingSignOff: number } }
  | { kind: "figure"; key: "overdue_triage" | "overdue_closure" | "assigned_to_me"; values?: { count: number } }
  | { kind: "figure"; key: "reported_this_month"; values?: { from: string; byType: ByType } }
  | { kind: "figure"; key: "reported_last_month"; values?: { month: string; byType: ByType } }
  | {
      kind: "figure";
      key: "last_month_by_category";
      values?: { month: string; byCategory: { code: string; name: Localized; count: number }[] };
    }
  // Counted by unit and category, and the risk register (quality review 4, A4).
  | {
      kind: "figure";
      key: "by_unit_and_category_this_month" | "by_unit_and_category_six_months";
      values?: { from: string; cells: { unit: Localized; category: Localized; count: number }[] };
    }
  | {
      kind: "figure";
      key: "risk_register";
      values?: {
        open: number;
        byBand: Record<string, number>;
        aboveToleranceNotAddressed: number;
        reviewsOverdue: number;
        beforeCommittees: number;
        highest: { reference: string; band: string; unit: Localized | null }[];
      } | null;
    };

export type AssistantMessage = {
  id: string;
  seq: number;
  role: "user" | "assistant";
  text: string;
  createdAt: string;
  sources: (
    | { kind: "incident"; incidentId: string; reference: string }
    | { kind: "document"; documentId: string; number: string }
    | FigureSource
  )[];
  options: { kind: string; title: string; change: string; why: string; effort: "low" | "medium" | "high"; strength: "strong" | "weak" }[];
  action: AssistantAction | null;
};

export type Conversation = {
  id: string;
  locale: string;
  createdAt: string;
  lastActivityAt: string;
  notice: string;
  optionsNotice: string;
  messages: AssistantMessage[];
};

export type ConversationHead = {
  id: string;
  locale: string;
  createdAt: string;
  lastActivityAt: string;
  first: string;
};
