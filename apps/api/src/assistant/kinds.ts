/**
 * The chat assistant (docs/specs/ai-conversational-assistant.md): what it
 * may propose to do, and how a proposal's life goes.
 */

/**
 * Everyday actions only (decision 1), each done through the same service
 * and checks as its screen, once the person confirms on screen:
 *
 * - `comment_incident`: add a comment to an incident;
 * - `start_draft`: start drafting a policy, procedure or work instruction
 *   with the drafting assistant, from the conversation.
 *
 * `other` is anything else the person asked for (triage, a status,
 * closing, assigning, approving, signing, acknowledging, settings,
 * deleting): never done through the assistant, which says where it is
 * done and stops there.
 */
export const ASSISTANT_ACTION_KINDS = ['comment_incident', 'start_draft', 'other'] as const;
export type AssistantActionKind = (typeof ASSISTANT_ACTION_KINDS)[number];

/**
 * - `proposed`: waiting for the person to confirm or cancel;
 * - `confirming`: confirmed, and claimed by the one request that does it,
 *   so that it is done once (security review 22, M1);
 * - `done`: confirmed and done, under their name and rights;
 * - `refused`: not done, and final: refused by the system's own rules, not
 *   through the assistant at all, or switched off;
 * - `cancelled`, `expired`: the person did not go on with it.
 */
export const ASSISTANT_ACTION_STATUSES = ['proposed', 'done', 'refused', 'cancelled', 'expired', 'confirming'] as const;
export type AssistantActionStatus = (typeof ASSISTANT_ACTION_STATUSES)[number];

export const ASSISTANT_ROLES = ['user', 'assistant'] as const;

/** The kinds of document a problem's draft can be. */
export const DRAFT_TYPES = ['policy', 'procedure', 'work_instruction'] as const;

/** What an option to solve a problem is (the spec, "Asking for help with a problem"). */
export const OPTION_KINDS = ['policy', 'procedure', 'work_instruction', 'training', 'risk', 'corrective_action', 'report'] as const;
