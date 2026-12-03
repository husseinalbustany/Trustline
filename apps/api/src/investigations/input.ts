import { BadRequestException, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import { actionHierarchy, actionStrength } from '../database/schema.js';
import { localeSchema, localizedText, optionalLocalizedText, type Localized } from '../i18n/locales.js';
import { optionalLine, text } from '../i18n/text.js';

/**
 * What the routes of investigations take (docs/specs/investigations.md):
 * strict objects, checked text. Whether text fits the client's languages is
 * the service's to check.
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
const flag = z.enum(['true', 'false']).transform((v) => v === 'true');
const blankAsUnset = (query: unknown) =>
  query && typeof query === 'object' ? Object.fromEntries(Object.entries(query).filter(([, v]) => v !== '')) : query;

export const openSchema = z.strictObject({
  incidentIds: z.array(z.uuid()).min(1).max(50),
  title: localizedText(200),
  leadId: z.uuid(),
  memberIds: z.array(z.uuid()).max(20).default([]),
});
export type OpenInput = z.infer<typeof openSchema>;

export const updateSchema = z
  .strictObject({
    title: localizedText(200).optional(),
    leadId: z.uuid().optional(),
    dueOn: z.iso.date().optional(),
    dueReason: text(1, 2000).optional(),
    revision,
  })
  .refine((v) => v.title !== undefined || v.leadId !== undefined || v.dueOn !== undefined)
  // A due day is moved with a reason, and a reason goes with a due day.
  .refine((v) => (v.dueOn === undefined) === (v.dueReason === undefined));
export type UpdateInput = z.infer<typeof updateSchema>;

export const membersSchema = z.strictObject({ memberIds: z.array(z.uuid()).max(20), revision });
export const linkSchema = z.strictObject({ incidentId: z.uuid(), revision });
export const revisionQuery = z.strictObject({ revision: z.coerce.number().int().min(1) });
export const cancelSchema = z.strictObject({ reason: text(1, 2000), revision });

export const settingsSchema = z
  .strictObject({
    // At most 90; each profile's own cap (45 for a hospital, quality review 7,
    // decision 2) is the service's to check (industry profiles, decision 3).
    sentinelDays: z.number().int().min(1).max(90).optional(),
    otherDays: z.number().int().min(1).max(365).optional(),
    untrackedAlertDays: z.number().int().min(1).max(90).optional(),
    revision,
  })
  .refine((v) => v.sentinelDays !== undefined || v.otherDays !== undefined || v.untrackedAlertDays !== undefined);

export const listQuery = z.preprocess(
  blankAsUnset,
  z.strictObject({
    status: z.enum(['open', 'in_review', 'approved', 'cancelled']).optional(),
    unitId: z.uuid().optional(),
    incidentId: z.uuid().optional(),
    mine: flag.optional(),
    overdue: flag.optional(),
    // Omar's screens: a sentinel event's investigations, a lead's, and one by its reference.
    sentinel: flag.optional(),
    leadId: z.uuid().optional(),
    reference: z.string().trim().min(1).max(40).optional(),
    page: z.coerce.number().int().min(1).max(10_000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
  }),
);

// The analysis (step 2).

/** A localized text over several lines, required. */
const paragraph = (max: number) =>
  optionalLocalizedText(max)
    .refine((v) => v !== null)
    .transform((v) => v as Localized);

/** When something happened: to the day, or to the minute (decision 9). */
const moment = z.discriminatedUnion('precision', [
  z.strictObject({ precision: z.literal('day'), on: z.iso.date() }),
  z.strictObject({ precision: z.literal('minute'), at: z.iso.datetime({ offset: true }) }),
]);
export type MomentInput = z.infer<typeof moment>;
const timelineSource = z.enum(['statement', 'record', 'observation']);

export const timelineSchema = z.strictObject({ moment, text: paragraph(2000), source: timelineSource });
export const timelineUpdateSchema = z
  .strictObject({ moment: moment.optional(), text: paragraph(2000).optional(), source: timelineSource.optional(), revision })
  .refine((v) => v.moment !== undefined || v.text !== undefined || v.source !== undefined);

/** A note is written in one language (decision 8). */
const noteText = paragraph(10_000).refine((v) => Object.keys(v).length === 1);
const evidenceReference = optionalLine(500);
export const noteSchema = z.strictObject({
  kind: z.enum(['interview', 'evidence', 'observation', 'meeting']),
  text: noteText,
  evidenceReference: evidenceReference.optional(),
});
/** A note is corrected with a reason: its text and its evidence reference only. */
export const noteUpdateSchema = z
  .strictObject({ text: noteText.optional(), evidenceReference: evidenceReference.optional(), reason: text(1, 2000), revision })
  .refine((v) => v.text !== undefined || v.evidenceReference !== undefined);

const why = paragraph(1000);
export const chainSchema = z.strictObject({ problem: paragraph(1000), whys: z.array(why).min(1).max(7) });
export const chainUpdateSchema = z
  .strictObject({ problem: paragraph(1000).optional(), whys: z.array(why).min(1).max(7).optional(), revision })
  .refine((v) => v.problem !== undefined || v.whys !== undefined);

export const categorySchema = z.strictObject({ name: localizedText(200) });
export const categoryUpdateSchema = z.strictObject({ name: localizedText(200), revision });

const classification = z.enum(['none', 'contributing', 'root']);
export const causeSchema = z.strictObject({
  text: paragraph(1000),
  categoryId: z.uuid().nullish(),
  chainId: z.uuid().nullish(),
  classification: classification.default('none'),
});
export const causeUpdateSchema = z
  .strictObject({
    text: paragraph(1000).optional(),
    categoryId: z.uuid().nullable().optional(),
    chainId: z.uuid().nullable().optional(),
    classification: classification.optional(),
    revision,
  })
  .refine((v) => v.text !== undefined || v.categoryId !== undefined || v.chainId !== undefined || v.classification !== undefined);

// Recommendations (step 3).

const strength = z.enum(actionStrength.enumValues);
const hierarchy = z.enum(actionHierarchy.enumValues);
const causeIds = z.array(z.uuid()).min(1).max(50);

export const recommendationSchema = z.strictObject({
  text: paragraph(2000),
  strength,
  hierarchy: hierarchy.nullish(),
  causeIds,
  proposedOwnerId: z.uuid().nullish(),
  proposedDueOn: z.iso.date().nullish(),
});
export type RecommendationInput = z.infer<typeof recommendationSchema>;

export const recommendationUpdateSchema = z
  .strictObject({
    text: paragraph(2000).optional(),
    strength: strength.optional(),
    hierarchy: hierarchy.nullable().optional(),
    causeIds: causeIds.optional(),
    proposedOwnerId: z.uuid().nullable().optional(),
    proposedDueOn: z.iso.date().nullable().optional(),
    revision,
  })
  .refine((v) => Object.keys(v).some((k) => k !== 'revision'));
export type RecommendationUpdate = z.infer<typeof recommendationUpdateSchema>;

/**
 * "Make an action" of a recommendation: the action's title, and what is not
 * taken from the recommendation (its owner, due day, strength and place in
 * the hierarchy, unless given). `revision` is the recommendation's.
 */
export const makeActionSchema = z.strictObject({
  title: localizedText(300),
  description: optionalLocalizedText(4000),
  ownerId: z.uuid().optional(),
  dueOn: z.iso.date().optional(),
  orgUnitId: z.uuid().nullable().optional(),
  strength: strength.optional(),
  hierarchy: hierarchy.nullable().optional(),
  revision,
});
export type MakeActionInput = z.infer<typeof makeActionSchema>;

// The report (step 4).

/** A section of the report: several lines, or null to clear it. */
const section = optionalLocalizedText(20_000);
export const reportDraftSchema = z
  .strictObject({
    summary: section.optional(),
    findings: section.optional(),
    conclusions: section.optional(),
    // Quality review 6, I2: why a root cause has no recommendation; why a
    // sentinel event's RCA has no stronger or intermediate action. Signed
    // with the report.
    noRecommendationReason: optionalLocalizedText(2000).optional(),
    noStrongActionReason: optionalLocalizedText(2000).optional(),
    revision,
  })
  .refine((v) => Object.keys(v).some((k) => k !== 'revision'));
/** `acknowledgeWeakOnly`: the submitter's acknowledgement that every recommendation is of the weaker kind (I2). */
export const submitSchema = z.strictObject({ revision, acknowledgeWeakOnly: z.literal(true).optional() });
const password = z.string().min(1).max(1024);
export const approveSchema = z.strictObject({ revision, password, comment: text(1, 2000).optional() });
export const returnSchema = z.strictObject({ revision, password, comment: text(1, 2000) });
export const pdfQuery = z.preprocess(blankAsUnset, z.strictObject({ locale: localeSchema.optional(), second: localeSchema.optional() }));
const routeStep = z
  .strictObject({
    kind: z.enum(['review', 'approve']),
    roleId: z.uuid().optional(),
    userId: z.uuid().optional(),
    dueInDays: z.number().int().min(1).max(365),
  })
  .refine((s) => !!s.roleId !== !!s.userId);
export const routeSchema = z.strictObject({
  name: localizedText(200).optional(),
  steps: z.array(routeStep).min(1).max(10),
  // The route's, when the client has one.
  revision: revision.optional(),
});
