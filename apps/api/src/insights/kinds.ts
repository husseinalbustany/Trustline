/**
 * AI insights on incidents (docs/specs/ai-insights.md): what the first
 * release suggests, and how a suggestion's life goes.
 */

/**
 * The suggestions on one incident (decision 1): triage help (a category
 * and a harm level to consider), possible duplicates among the open
 * reports, the draft closure summary; and, on request only, possible
 * causes as hypotheses to test (decision 2).
 */
export const SUGGESTION_KINDS = ['triage', 'duplicates', 'closure_summary', 'cause_hypotheses'] as const;
export type SuggestionKind = (typeof SUGGESTION_KINDS)[number];

/** What may run on its own (decision 3): the triage suggestions only, cheap and timely. */
/**
 * The kinds whose "use" saves nothing on the incident (quality review 4,
 * A3): similar reports (incidents cannot be linked as duplicates yet) and
 * possible causes (there is no place for hypotheses yet). Their button is
 * "Noted"; a noted one is stored as used, shown as `noted`, and kept out of
 * the share used.
 */
export const NOTED_KINDS = ['duplicates', 'cause_hypotheses'] as const satisfies readonly SuggestionKind[];
export const isNoted = (kind: string) => (NOTED_KINDS as readonly string[]).includes(kind);

/** A kind's outcomes this month, as the settings show them: noted kinds used are noted, not used. */
export function outcomesOf(kind: string, of: (status: string) => number) {
  // `noted` as such from `ai_suggestion_outcomes()` (migration 0100), or a
  // noted kind's `used` as counted from the table.
  const used = of('used');
  const noted = of('noted') + (isNoted(kind) ? used : 0);
  return {
    shown: of('open') + used + of('noted') + of('dismissed'),
    used: isNoted(kind) ? 0 : used,
    noted,
    dismissed: of('dismissed'),
    empty: of('empty'),
  };
}

export const AUTOMATIC_KINDS = ['triage', 'duplicates'] as const satisfies readonly SuggestionKind[];

/**
 * When the triage suggestions run without being asked (decision 3, each
 * client opting in): never, once when a report arrives, or once a day over
 * the reports still waiting for triage.
 */
export const INSIGHT_RUNS = ['on_request', 'on_arrival', 'daily'] as const;
export type InsightRuns = (typeof INSIGHT_RUNS)[number];

/** What made a suggestion: a person asking, a report arriving, the daily run. */
export const SUGGESTION_TRIGGERS = ['request', 'arrival', 'daily'] as const;
export type SuggestionTrigger = (typeof SUGGESTION_TRIGGERS)[number];

/**
 * - `pending`: an automatic run has claimed it and is under way;
 * - `open`: shown, waiting for a person (who may also ignore it);
 * - `empty`: there was too little to go on, and it says so;
 * - `withheld`: it would have singled out a person, or had no evidence the
 *   viewer could open, and is never shown;
 * - `failed`: the assistant was unavailable or refused;
 * - `used`, `dismissed`: what a person did with it.
 */
export const SUGGESTION_STATUSES = ['pending', 'open', 'empty', 'withheld', 'failed', 'used', 'dismissed'] as const;
export type SuggestionStatus = (typeof SUGGESTION_STATUSES)[number];

/** How sure the assistant is, in plain words (the spec, "How a suggestion appears"). */
export const CONFIDENCES = ['several_cases', 'some_signal', 'weak_signal'] as const;
export type Confidence = (typeof CONFIDENCES)[number];

/**
 * What a possible cause is about (the spec, "People are not the subject"):
 * tasks, equipment, environment, process, organization, communication.
 * Never a person.
 */
export const FACTOR_KINDS = ['task', 'equipment', 'environment', 'process', 'organization', 'communication'] as const;
