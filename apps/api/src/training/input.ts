import { noCardNumber } from '../security/card-guard.js';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import { localeSchema } from '../i18n/locales.js';
import { trainingDelivery, trainingRequirementKind } from '../database/schema.js';
import { localizedText, optionalLocalizedText, SUPPORTED_LOCALES } from '../i18n/locales.js';
import { line, text } from '../i18n/text.js';

/**
 * What the routes of the training module take (docs/specs/training.md).
 * Every body is a strict object (an unknown field is refused with 400),
 * every text is checked for control characters, and nothing reaches a
 * query before it has passed here. Whether text fits the client's
 * languages, and the course's, is the services' to check.
 */

export function parse<T extends z.ZodType>(schema: T, value: unknown) {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new BadRequestException();
  return parsed.data as z.infer<T>;
}

/** An id in the address that is not one is a record that does not exist. */
export function parseId(id: string) {
  const parsed = z.uuid().safeParse(id);
  if (!parsed.success) throw new NotFoundException();
  return parsed.data;
}

const revision = z.number().int().min(1);
const day = z.iso.date();
const flag = z.enum(['true', 'false']).transform((v) => v === 'true');
const blankAsUnset = (query: unknown) =>
  query && typeof query === 'object'
    ? Object.fromEntries(Object.entries(query).filter(([, v]) => v !== ''))
    : query;
const page = z.coerce.number().int().min(1).max(10_000).default(1);
const pageSize = z.coerce.number().int().min(1).max(100).default(25);
const days = z.number().int().min(1).max(365);
const unitId = z.uuid().nullable();
const reason = text(1, 2000);

// The module's settings.
export const settingsSchema = z
  .strictObject({
    defaultDueDays: days.optional(),
    renewBeforeDays: days.optional(),
    escalateAfterDays: days.optional(),
    complianceTarget: z.number().int().min(1).max(100).optional(),
    revision,
  })
  .refine((v) => Object.keys(v).length > 1);

// The catalogue.
const courseFields = {
  name: localizedText(200),
  description: optionalLocalizedText(2000),
  delivery: z.enum(trainingDelivery.enumValues),
  ownerId: z.uuid(),
  ownerUnitId: unitId,
  durationMinutes: z.number().int().min(1).max(10_000),
  renewalMonths: z.number().int().min(1).max(120).nullable(),
  renewBeforeDays: days,
  retrainWithinDays: days,
  locales: z.array(z.enum(SUPPORTED_LOCALES)).min(1).max(SUPPORTED_LOCALES.length),
  references: z.array(line(1, 100)).max(20),
  documentIds: z.array(z.uuid()).max(20),
};

export const courseCreateSchema = z.strictObject({
  // Upper case; fixed once created.
  code: z.string().regex(/^[A-Z0-9][A-Z0-9-]{1,19}$/),
  ...courseFields,
  description: courseFields.description.default(null),
  renewalMonths: courseFields.renewalMonths.default(null),
  // Left out: the client's setting (quality review 5, T3).
  renewBeforeDays: courseFields.renewBeforeDays.optional(),
  retrainWithinDays: courseFields.retrainWithinDays.default(30),
  references: courseFields.references.default([]),
  documentIds: courseFields.documentIds.default([]),
});
export type CourseCreateInput = z.infer<typeof courseCreateSchema>;

export const courseUpdateSchema = z
  .strictObject({
    name: courseFields.name.optional(),
    description: courseFields.description.optional(),
    delivery: courseFields.delivery.optional(),
    ownerId: courseFields.ownerId.optional(),
    ownerUnitId: courseFields.ownerUnitId.optional(),
    durationMinutes: courseFields.durationMinutes.optional(),
    renewalMonths: courseFields.renewalMonths.optional(),
    renewBeforeDays: courseFields.renewBeforeDays.optional(),
    retrainWithinDays: courseFields.retrainWithinDays.optional(),
    locales: courseFields.locales.optional(),
    references: courseFields.references.optional(),
    documentIds: courseFields.documentIds.optional(),
    active: z.boolean().optional(),
    revision,
  })
  .refine((v) => Object.keys(v).length > 1);
export type CourseUpdateInput = z.infer<typeof courseUpdateSchema>;

const section = z.strictObject({
  heading: localizedText(200).nullable(),
  text: optionalLocalizedText(20_000).refine((v) => v !== null),
});
const link = z.strictObject({
  url: z
    .url({ protocol: /^https$/ })
    .max(2000),
  label: localizedText(200),
});

export const draftSchema = z
  .strictObject({
    name: localizedText(200).optional(),
    content: z.array(section).max(50).optional(),
    links: z.array(link).max(20).optional(),
    changeSummary: optionalLocalizedText(2000).optional(),
    // The languages this version is offered in (security review 25, M4).
    locales: courseFields.locales.optional(),
    revision,
  })
  .refine((v) => Object.keys(v).length > 1);
export type DraftInput = z.infer<typeof draftSchema>;

export const publishSchema = z.strictObject({
  retrainingNeeded: z.boolean(),
  password: z.string().min(1).max(200),
  revision,
});

export const courseListQuery = z.preprocess(
  blankAsUnset,
  z.strictObject({
    q: line(1, 100).optional(),
    delivery: z.enum(trainingDelivery.enumValues).optional(),
    ownerUnitId: z.uuid().optional(),
    active: flag.optional(),
    page,
    pageSize,
  }),
);

// The matrix.
export const requirementCreateSchema = z.strictObject({
  courseId: z.uuid(),
  orgUnitId: unitId,
  jobRoleId: z.uuid().nullable().default(null),
  kind: z.enum(trainingRequirementKind.enumValues),
  dueDays: days.optional(),
});

export const requirementUpdateSchema = z
  .strictObject({
    kind: z.enum(trainingRequirementKind.enumValues).optional(),
    dueDays: days.optional(),
    revision,
  })
  .refine((v) => Object.keys(v).length > 1);

export const requirementEndSchema = z.strictObject({ reason, revision });

export const requirementListQuery = z.preprocess(
  blankAsUnset,
  z.strictObject({
    courseId: z.uuid().optional(),
    orgUnitId: z.uuid().optional(),
    jobRoleId: z.uuid().optional(),
    includeEnded: flag.optional(),
  }),
);

// Assignments.
export const assignSchema = z.strictObject({
  courseId: z.uuid(),
  userIds: z.array(z.uuid()).min(1).max(200),
  dueOn: day,
  reason,
});

export const dueSchema = z.strictObject({ dueOn: day, reason, revision });
export const withdrawSchema = z.strictObject({ reason, revision });

export const assignmentListQuery = z.preprocess(
  blankAsUnset,
  z.strictObject({
    courseId: z.uuid().optional(),
    orgUnitId: z.uuid().optional(),
    jobRoleId: z.uuid().optional(),
    userId: z.uuid().optional(),
    state: z.enum(['open', 'due', 'overdue', 'expired', 'completed', 'withdrawn']).optional(),
    page,
    pageSize,
  }),
);

// Training records (step 4).
const password = z.string().min(1).max(200);
export const completeSchema = z.strictObject({ password });
export const externalRecordSchema = z.strictObject({
  userId: z.uuid(),
  courseId: z.uuid(),
  completedOn: day,
  expiresOn: day.nullable().optional(),
  issuer: line(1, 200),
  number: line(1, 100),
  password,
});
export const voidSchema = z.strictObject({ reason, password });

// Imports of past records (quality review 5, T9): the CSV as text (the
// body limit, 100 kB, keeps it to a few hundred rows), checked first; the
// import names the fingerprint the check answered.
// No card number in an imported file (security review 34).
const csvText = z.string().min(1).max(100_000).refine(noCardNumber);
export const importCheckSchema = z.strictObject({ csv: csvText });
export const importSchema = z.strictObject({ csv: csvText, listHash: z.string().regex(/^[0-9a-f]{64}$/), password });

/** A certificate's languages: the page's, and a second side by side. Blank counts as unset. */
export const certificateQuery = z.preprocess(
  (q) => (q && typeof q === 'object' ? Object.fromEntries(Object.entries(q).filter(([, v]) => v !== '')) : q),
  z.strictObject({ locale: localeSchema.optional(), second: localeSchema.optional() }),
);

/** A training file's export: CSV or PDF, in one of the client's languages. */
export const fileExportQuery = z.preprocess(
  (q) => (q && typeof q === 'object' ? Object.fromEntries(Object.entries(q).filter(([, v]) => v !== '')) : q),
  z.strictObject({ format: z.enum(['csv', 'pdf']), locale: localeSchema.optional() }),
);
