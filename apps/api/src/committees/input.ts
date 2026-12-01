import { z } from 'zod';
import { localeSchema, localizedText, optionalLocalizedText } from '../i18n/locales.js';
import { line } from '../i18n/text.js';

/**
 * What the committees' routes take (docs/specs/committees.md). Strict
 * objects: an unknown field is 400. Whether text fits the client's
 * languages is the service's to check.
 */
const revision = z.number().int().min(1);
const day = z.iso.date();

export const planSchema = z.strictObject({
  meetingOn: day,
  place: optionalLocalizedText(200).optional(),
  packId: z.uuid().nullable().optional(),
});
export const meetingUpdateSchema = z.strictObject({
  meetingOn: day.optional(),
  place: optionalLocalizedText(200).optional(),
  packId: z.uuid().nullable().optional(),
  revision,
});
export const attendeesSchema = z.strictObject({
  attendees: z.array(z.strictObject({ userId: z.uuid(), status: z.enum(['present', 'apologies']) })).max(200),
  revision,
});
export const itemCreateSchema = z.strictObject({
  title: localizedText(300),
  discussion: optionalLocalizedText(8000).optional(),
  decision: optionalLocalizedText(4000).optional(),
  revision,
});
export const itemUpdateSchema = z.strictObject({
  title: localizedText(300).optional(),
  discussion: optionalLocalizedText(8000).optional(),
  decision: optionalLocalizedText(4000).optional(),
  revision,
});
export const reorderSchema = z.strictObject({ itemIds: z.array(z.uuid()).min(1).max(200), revision });
const proposedAction = z.strictObject({
  title: localizedText(300),
  description: optionalLocalizedText(4000).optional().transform((v) => v ?? null),
  ownerId: z.uuid(),
  dueOn: day,
  orgUnitId: z.uuid().nullable().optional(),
  strength: z.enum(['stronger', 'intermediate', 'weaker']).optional(),
});
export const itemActionsSchema = z.strictObject({ actions: z.array(proposedAction).max(50), revision });
export const addActionSchema = proposedAction;
export const sendSchema = z.strictObject({ chairId: z.uuid(), revision });
export const returnSchema = z.strictObject({ revision });
export const signSchema = z.strictObject({ password: z.string().min(1).max(200), contentHash: z.string().regex(/^[0-9a-f]{64}$/) });
export const cancelSchema = z.strictObject({ reason: line(1, 1000), revision });
export const revisionQuery = z.strictObject({ revision: z.coerce.number().int().min(1) });
export const pdfQuery = z.preprocess(
  (q) => (q && typeof q === 'object' ? Object.fromEntries(Object.entries(q).filter(([, v]) => v !== '')) : q),
  z.strictObject({ locale: localeSchema.optional() }),
);
