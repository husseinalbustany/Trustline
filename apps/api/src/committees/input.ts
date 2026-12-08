import { z } from 'zod';
import { localeSchema, localizedText, optionalLocalizedText } from '../i18n/locales.js';
import { line, text } from '../i18n/text.js';
import { RECORD_TYPES } from './item-records.js';

/**
 * What the committees' routes take (docs/specs/committees.md). Strict
 * objects: an unknown field is 400. Whether text fits the client's
 * languages is the service's to check.
 */
const revision = z.number().int().min(1);
const day = z.iso.date();
/** A time of day on the client's clock, `HH:mm` (24 hours); null: none. */
const timeOfDay = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

export const planSchema = z.strictObject({
  meetingOn: day,
  startsAtTime: timeOfDay.nullable().optional(),
  place: optionalLocalizedText(200).optional(),
  packId: z.uuid().nullable().optional(),
});
export const meetingUpdateSchema = z.strictObject({
  meetingOn: day.optional(),
  startsAtTime: timeOfDay.nullable().optional(),
  place: optionalLocalizedText(200).optional(),
  packId: z.uuid().nullable().optional(),
  revision,
});
export const attendeesSchema = z.strictObject({
  attendees: z.array(z.strictObject({ userId: z.uuid(), status: z.enum(['present', 'apologies', 'absent']) })).max(200),
  // Who else was there (quality review 6, C2): staff who are not members, or someone from outside by name.
  inAttendance: z.array(z.union([z.strictObject({ userId: z.uuid() }), z.strictObject({ name: line(1, 200) })])).max(100).optional(),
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
// Sending back says why (quality review 6, C1).
export const returnSchema = z.strictObject({ comment: text(1, 2000), revision });
export const signSchema = z.strictObject({ password: z.string().min(1).max(200), contentHash: z.string().regex(/^[0-9a-f]{64}$/) });
export const cancelSchema = z.strictObject({ reason: line(1, 1000), revision });
export const revisionQuery = z.strictObject({ revision: z.coerce.number().int().min(1) });
export const pdfQuery = z.preprocess(
  (q) => (q && typeof q === 'object' ? Object.fromEntries(Object.entries(q).filter(([, v]) => v !== '')) : q),
  z.strictObject({ locale: localeSchema.optional() }),
);

// Keeping the committees (docs/specs/committees.md, decision 2): what the
// risk settings take, under the committees' own routes.
const committeeCode = z.string().regex(/^[a-z][a-z0-9_]{1,39}$/);
// Quality review 6: how often it meets (null: as needed), its quorum (null:
// none), and the days before minutes not sent, then not signed, are reminded.
export const COMMITTEE_FREQUENCIES = ['monthly', 'bimonthly', 'quarterly', 'half_yearly', 'yearly'] as const;
const settings = {
  frequency: z.enum(COMMITTEE_FREQUENCIES).nullable().optional(),
  quorum: z.number().int().min(1).max(200).nullable().optional(),
  minutesDueDays: z.number().int().min(1).max(90).optional(),
  signatureDueDays: z.number().int().min(1).max(90).optional(),
};
export const committeeCreateSchema = z.strictObject({
  code: committeeCode,
  name: localizedText(200),
  position: z.number().int().min(0).max(1000).default(0),
  memberRoleId: z.uuid().nullable().default(null),
  chairRoleId: z.uuid().nullable().default(null),
  ...settings,
});
export const committeeUpdateSchema = z.strictObject({
  revision,
  name: localizedText(200).optional(),
  position: z.number().int().min(0).max(1000).optional(),
  memberRoleId: z.uuid().nullable().optional(),
  chairRoleId: z.uuid().nullable().optional(),
  active: z.boolean().optional(),
  ...settings,
});

export const byReferenceQuery = z.strictObject({ reference: z.string().trim().min(1).max(40) });

/** The records a minute item discussed (quality review 8, should-fix 2); at most ten, checked by the service. */
const recordRef = z.strictObject({ type: z.enum(RECORD_TYPES), id: z.uuid() });
export const itemRecordsSchema = z.strictObject({ records: z.array(recordRef).max(50), revision });
/** A record, to list the signed minutes that discussed it. */
export const discussedQuery = recordRef;
