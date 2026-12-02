import { z } from 'zod';
import {
  actionEffectiveness,
  actionHierarchy,
  actionStrength,
} from '../database/schema.js';
import { localizedText, optionalLocalizedText } from '../i18n/locales.js';
import { text } from '../i18n/text.js';

/**
 * What the shared actions engine takes, whichever module's route it comes
 * through (docs/specs/actions.md). Strict objects: an unknown field is 400.
 */

const revision = z.number().int().min(1);
const day = z.iso.date();

export const createActionSchema = z.strictObject({
  // The source's revision (for a risk, the risk's).
  revision,
  title: localizedText(300),
  description: optionalLocalizedText(4000),
  ownerId: z.uuid(),
  // None: the source's unit. Null: the whole organization.
  orgUnitId: z.uuid().nullable().optional(),
  dueOn: day,
  strength: z.enum(actionStrength.enumValues),
  hierarchy: z.enum(actionHierarchy.enumValues).nullable().default(null),
});
export type CreateActionInput = z.infer<typeof createActionSchema>;

export const updateActionSchema = z.strictObject({
  // The action's.
  revision,
  title: localizedText(300).optional(),
  description: optionalLocalizedText(4000).optional(),
  ownerId: z.uuid().optional(),
  orgUnitId: z.uuid().nullable().optional(),
  dueOn: day.optional(),
  strength: z.enum(actionStrength.enumValues).optional(),
  hierarchy: z.enum(actionHierarchy.enumValues).nullable().optional(),
  // Progress: open or in progress. Completing, verifying, cancelling and
  // reopening have routes of their own.
  status: z.enum(['open', 'in_progress']).optional(),
  // Required with a new due day.
  reason: text(1, 1000).optional(),
});
export type UpdateActionInput = z.infer<typeof updateActionSchema>;

export const completeActionSchema = z.strictObject({
  revision,
  // What was done: the evidence.
  note: text(1, 4000),
  // Where the evidence is kept (decision Q4): a file number, a document reference.
  evidenceReference: text(1, 300).optional(),
});
export type CompleteActionInput = z.infer<typeof completeActionSchema>;

/** A follow-up action made when a check finds an action not effective: of the same source. */
export const followUpSchema = z.strictObject({
  title: localizedText(300),
  description: optionalLocalizedText(4000),
  ownerId: z.uuid(),
  // None: the unit of the action checked.
  orgUnitId: z.uuid().nullable().optional(),
  dueOn: day,
  strength: z.enum(actionStrength.enumValues),
  hierarchy: z.enum(actionHierarchy.enumValues).nullable().default(null),
});

export const verifyActionSchema = z.strictObject({
  revision,
  outcome: z.enum(actionEffectiveness.enumValues),
  // Required when not effective (400 `note_required`): why it did not work.
  note: text(1, 4000).optional(),
  // Not effective only: reopen this action (the note is the reason), or
  // make a follow-up action of the same source, in the same call.
  next: z.enum(['reopen', 'follow_up', 'nothing']).optional(),
  followUp: followUpSchema.optional(),
});
export type VerifyActionInput = z.infer<typeof verifyActionSchema>;

export const reasonSchema = z.strictObject({ revision, reason: text(1, 1000) });

/**
 * The correction of an action's text (security reviews 15 and 17): its
 * notes, the evidence's reference, its title and description, a reason kept
 * as a note; and a part of an earlier cycle of a reopened action, by the
 * id `earlier` gives it (security review 29, M1). For a manager of its
 * source. The text replaced is kept, restricted.
 */
export const correctActionSchema = z.discriminatedUnion('field', [
  z.strictObject({ revision, field: z.enum(['completionNote', 'verificationNote', 'cancelReason']), text: text(1, 4000) }),
  z.strictObject({ revision, field: z.literal('evidenceReference'), text: text(1, 300) }),
  z.strictObject({ revision, field: z.literal('title'), text: localizedText(300) }),
  z.strictObject({ revision, field: z.literal('description'), text: optionalLocalizedText(4000).refine((v) => v !== null) }),
  z.strictObject({ revision, field: z.literal('note'), noteId: z.uuid(), text: text(1, 4000) }),
  z.strictObject({
    revision,
    field: z.literal('earlier'),
    versionId: z.uuid(),
    part: z.enum(['completionNote', 'verificationNote', 'cancelReason', 'evidenceReference']),
    text: text(1, 4000),
  }),
]);
export type CorrectActionInput = z.infer<typeof correctActionSchema>;
