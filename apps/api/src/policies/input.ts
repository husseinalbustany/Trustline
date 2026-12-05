import { noCardNumber } from '../security/card-guard.js';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import {
  documentConfidentiality,
  documentStatus,
} from '../database/schema.js';
import {
  localeSchema,
  localizedText,
  optionalLocalizedText,
} from '../i18n/locales.js';
import { line, optionalText, text } from '../i18n/text.js';
import { normalizeNumber } from './numbering.js';

/**
 * What the routes of the policies module take. Every body is a strict
 * object (an unknown field is refused), every text is checked for control
 * characters, and nothing reaches a query before it has passed here.
 */

const flag = z.enum(['true', 'false']).transform((v) => v === 'true');

/** The revision of the record the caller was looking at. Required. */
const revision = z.number().int().min(1);

/** Re-entered for a signature. Never trimmed, logged or stored. */
const password = z.string().min(1).max(1024);

// An empty value in the address (`?status=`) means the filter is not set.
const blankAsUnset = (query: unknown) =>
  query && typeof query === 'object'
    ? Object.fromEntries(Object.entries(query).filter(([, v]) => v !== ''))
    : query;

const page = {
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
};

/** What the library is filtered and ordered by, on screen and exported. */
const libraryFilters = {
  // Number, title in any language, keywords, and the text of the
  // versions the caller may read.
  q: line(1, 200).optional(),
  typeId: z.uuid().optional(),
  // With the categories beneath it.
  categoryId: z.uuid().optional(),
  // With the units beneath it.
  ownerUnitId: z.uuid().optional(),
  status: z.enum(documentStatus.enumValues).optional(),
  // `due`: the next review is within 30 days; `overdue`: it has passed.
  review: z.enum(['due', 'overdue']).optional(),
  appliesToMe: flag.default(false),
  awaitingMyAcknowledgement: flag.default(false),
  // Where the version in force came from: `imported`, approved before
  // Trustline; `written`, through Trustline's route (quality review 3, S1).
  source: z.enum(['imported', 'written']).optional(),
  // In force as imported, with its review (its re-issue) within
  // REISSUE_DUE_DAYS or past: the re-issue workload to plan.
  reissueDue: flag.default(false),
  sort: z
    .enum(['number', 'title', 'next_review', 'recently_published'])
    .default('number'),
};

export const listSchema = z.preprocess(
  blankAsUnset,
  z.strictObject({ ...libraryFilters, ...page }),
);
export type ListInput = z.infer<typeof listSchema>;
export type LibraryFilters = Omit<ListInput, 'page' | 'pageSize'>;

/**
 * The language a file is written in: one of the client's, checked by the
 * service. None: the caller's own language, or else the client's default.
 */
const exportLocale = { locale: localeSchema.optional() };

/** The library as a file: its filters, every page. */
export const documentExportQuery = z.preprocess(
  blankAsUnset,
  z.strictObject({ ...libraryFilters, ...exportLocale }),
);

export const acknowledgementExportQuery = z.preprocess(
  blankAsUnset,
  z.strictObject(exportLocale),
);

const keyword = line(1, 60);
const reference = line(1, 120);

const audienceSchema = z.strictObject({
  // None: the whole organization. Each unit covers those beneath it.
  orgUnitIds: z.array(z.uuid()).max(50).default([]),
  // None: anyone in those units. Otherwise only people holding one of them.
  roleIds: z.array(z.uuid()).max(20).default([]),
});
export type AudienceInput = z.infer<typeof audienceSchema>;

const metadata = {
  title: localizedText(300),
  ownerId: z.uuid(),
  ownerUnitId: z.uuid(),
  audience: audienceSchema,
  confidentiality: z.enum(documentConfidentiality.enumValues),
  keywords: z.array(keyword).max(30),
  references: z.array(reference).max(30),
  reviewMonths: z.number().int().min(1).max(120),
};

// Asking staff to acknowledge the published version again every so many
// months (docs/specs/reacknowledgement.md): null is never again.
const reacknowledgeMonths = z.number().int().min(1).max(60).nullable();

export const createSchema = z.strictObject({
  typeId: z.uuid(),
  categoryId: z.uuid(),
  ...metadata,
  audience: audienceSchema.default({ orgUnitIds: [], roleIds: [] }),
  confidentiality: metadata.confidentiality.default('all_staff'),
  keywords: metadata.keywords.default([]),
  references: metadata.references.default([]),
  // From the type unless given.
  reviewMonths: metadata.reviewMonths.optional(),
  reacknowledgeMonths: reacknowledgeMonths.default(null),
  acknowledgementRequired: z.boolean().default(false),
  acknowledgeWithinDays: z.number().int().min(1).max(365).default(14),
});
export type CreateInput = z.infer<typeof createSchema>;

export const updateSchema = z
  .strictObject({
    // A document keeps its type, and with it its number, for life.
    categoryId: z.uuid().optional(),
    // Why: required when the review period changes, kept in the
    // document's history of changes.
    reason: text(1, 1000).optional(),
    title: metadata.title.optional(),
    ownerId: metadata.ownerId.optional(),
    ownerUnitId: metadata.ownerUnitId.optional(),
    audience: audienceSchema.optional(),
    confidentiality: metadata.confidentiality.optional(),
    keywords: metadata.keywords.optional(),
    references: metadata.references.optional(),
    reviewMonths: metadata.reviewMonths.optional(),
    reacknowledgeMonths: reacknowledgeMonths.optional(),
    // The language whose text of this document stands (business decision
    // 5): one of the client's, or null for the organization's setting.
    authoritativeLocale: localeSchema.nullable().optional(),
    revision,
  })
  .refine((v) => Object.keys(v).length > 1);
export type UpdateInput = z.infer<typeof updateSchema>;

export const retireSchema = z.strictObject({
  reason: text(1, 1000),
  revision,
});

export const reviewSchema = z.strictObject({
  password,
  // Required: what was looked at, for whoever reads the review later.
  comment: text(1, 1000),
  revision,
});

/**
 * Sections to change, per language, per section key: text replaces what
 * was there, null or an empty text removes it. Checked against the
 * version's sections, the client's languages, and the markup rules in the
 * service.
 */
const contentPatch = z.record(
  z.string().max(10),
  z.record(z.string().max(40), z.string().max(40_000).refine(noCardNumber).nullable()),
);

export const editVersionSchema = z
  .strictObject({
    content: contentPatch.optional(),
    changeSummary: optionalLocalizedText(1000).optional(),
    acknowledgementRequired: z.boolean().optional(),
    acknowledgeWithinDays: z.number().int().min(1).max(365).optional(),
    revision,
  })
  .refine((v) => Object.keys(v).length > 1);
export type EditVersionInput = z.infer<typeof editVersionSchema>;

export const revisionOnly = z.strictObject({ revision });

export const approveSchema = z.strictObject({
  password,
  comment: optionalText(2000),
  revision,
});

export const returnSchema = z.strictObject({
  comment: text(1, 2000),
  revision,
});

export const publishSchema = z.strictObject({
  // A day on the client's calendar; today or none: now.
  effectiveOn: z.iso.date().optional(),
  revision,
});

export const withdrawSchema = z.strictObject({
  reason: text(1, 1000),
  revision,
});

export const acknowledgeSchema = z.strictObject({ password });

export const acknowledgementsQuery = z.preprocess(
  blankAsUnset,
  z.strictObject({
    state: z.enum(['pending', 'acknowledged', 'overdue']).optional(),
    // People no longer active too, marked: the evidence of what they had
    // acknowledged. The figures count active people only either way.
    includeLeft: flag.default(false),
    ...page,
    pageSize: z.coerce.number().int().min(1).max(500).default(100),
  }),
);

export const overdueQuery = z.preprocess(
  blankAsUnset,
  z.strictObject({
    ...page,
    pageSize: z.coerce.number().int().min(1).max(500).default(100),
  }),
);

/** A document's history of changes, newest first, a page at a time. */
export const changesQuery = z.preprocess(
  blankAsUnset,
  z.strictObject({
    ...page,
    pageSize: z.coerce.number().int().min(1).max(200).default(50),
  }),
);

export const settingsSchema = z
  .strictObject({
    maxReviewMonths: z.number().int().min(1).max(120).optional(),
    // One of the client's languages (checked by the service); null: its
    // main language, whatever it is at the time.
    authoritativeLocale: localeSchema.nullable().optional(),
    revision,
  })
  .refine((v) => Object.keys(v).length > 1);

export const peopleQuery = z.preprocess(
  blankAsUnset,
  z.strictObject({
    q: line(1, 100).optional(),
    // Only those who may be named in an approval step.
    approvers: flag.default(false),
  }),
);

// Settings.

const sectionSchema = z.strictObject({
  key: z.string().regex(/^[a-z][a-z0-9_]{1,39}$/),
  name: localizedText(120),
  required: z.boolean(),
});

const sectionsSchema = z
  .array(sectionSchema)
  .min(1)
  .max(30)
  .refine((list) => new Set(list.map((s) => s.key)).size === list.length);

const prefix = z
  .string()
  .trim()
  .transform((v) => v.toUpperCase())
  .pipe(z.string().regex(/^[A-Z][A-Z0-9]{1,5}$/));

export const typeCreateSchema = z.strictObject({
  code: z.string().regex(/^[a-z][a-z0-9_]{1,39}$/),
  name: localizedText(120),
  numberPrefix: prefix,
  sections: sectionsSchema,
  defaultReviewMonths: z.number().int().min(1).max(120),
  // Business decision 6: a "no change" review also signed by the
  // Approving authority.
  noChangeNeedsApproval: z.boolean().default(false),
  position: z.number().int().min(0).max(10_000).default(0),
});

export const typeUpdateSchema = z
  .strictObject({
    name: localizedText(120).optional(),
    numberPrefix: prefix.optional(),
    sections: sectionsSchema.optional(),
    defaultReviewMonths: z.number().int().min(1).max(120).optional(),
    noChangeNeedsApproval: z.boolean().optional(),
    active: z.boolean().optional(),
    position: z.number().int().min(0).max(10_000).optional(),
    revision,
  })
  .refine((v) => Object.keys(v).length > 1);

export const categoryCreateSchema = z.strictObject({
  code: prefix,
  name: localizedText(120),
  parentId: z.uuid().nullable().default(null),
  position: z.number().int().min(0).max(10_000).default(0),
});

export const categoryUpdateSchema = z
  .strictObject({
    name: localizedText(120).optional(),
    parentId: z.uuid().nullable().optional(),
    active: z.boolean().optional(),
    position: z.number().int().min(0).max(10_000).optional(),
    revision,
  })
  .refine((v) => Object.keys(v).length > 1);

const stepSchema = z.strictObject({
  kind: z.enum(['review', 'approve']),
  // One of the two.
  userId: z.uuid().optional(),
  roleId: z.uuid().optional(),
  dueInDays: z.number().int().min(1).max(365),
});

const stepsSchema = z
  .array(stepSchema)
  .min(1)
  .max(10)
  .refine((steps) => steps.every((s) => !!s.userId !== !!s.roleId));

export const routeCreateSchema = z.strictObject({
  name: localizedText(200),
  // The type it is for; null: any type without a route of its own.
  documentTypeId: z.uuid().nullable(),
  active: z.boolean().default(true),
  steps: stepsSchema,
});

export const routeUpdateSchema = z
  .strictObject({
    name: localizedText(200).optional(),
    documentTypeId: z.uuid().nullable().optional(),
    active: z.boolean().optional(),
    steps: stepsSchema.optional(),
    revision,
  })
  .refine((v) => Object.keys(v).length > 1);

export type StepInput = z.infer<typeof stepSchema>;

// Importing documents approved before Trustline.

/** The most documents one batch imports, under one password re-entry. */
export const IMPORT_MAX_DOCUMENTS = 20;
/** The most characters of text one batch carries, every document together. */
export const IMPORT_MAX_CHARS = 600_000;

/**
 * A number as the original gives it: letters and digits of any script,
 * with spaces, `-`, `.`, `/`, `_` and brackets between them, at most 40
 * characters once normalised (`normalizeNumber`); the capitals are kept.
 * Letters of more than one script are refused by the service
 * (`invalid_number`, `reason: mixed_scripts`).
 */
const legacyNumber = z
  .string()
  .max(200)
  // As Trustline keeps it: NFKC, every digit as ASCII, spaces made one
  // (numbering.ts). Checked, numbered and stored so.
  .transform((v) => normalizeNumber(v))
  .pipe(
    z
      .string()
      .max(40)
      .regex(/^[\p{L}\p{N}](?:[\p{L}\p{N} ._/()-]*[\p{L}\p{N})])?$/u),
  );

/** One section's text, per language, per section key, for an import. */
const importContent = z.record(
  z.string().max(10),
  z.record(z.string().max(40), z.string().max(40_000).refine(noCardNumber)),
);

/**
 * One document to import: what a new document is made with, the details
 * of its approval before Trustline as the original gives them, its text,
 * and whether its readers are asked to acknowledge it. Checked further by
 * the service (dates, languages, sections, markup, numbers).
 */
export const importDocumentSchema = z.strictObject({
  typeId: z.uuid(),
  categoryId: z.uuid(),
  ...metadata,
  audience: audienceSchema.default({ orgUnitIds: [], roleIds: [] }),
  confidentiality: metadata.confidentiality.default('all_staff'),
  keywords: metadata.keywords.default([]),
  references: metadata.references.default([]),
  // How often it is reviewed once re-issued: from the type unless given.
  reviewMonths: metadata.reviewMonths.optional(),
  // As the original gives it; none: Trustline numbers it.
  number: legacyNumber.optional(),
  // The original's own edition: "Rev. 3", "Issue 2".
  revisionLabel: line(1, 40).optional(),
  // When and by whom the original was approved, as it says.
  approvedOn: z.iso.date(),
  approvedBy: line(1, 200),
  // Where the signed original is kept.
  originalKeptAt: localizedText(300),
  // The day it took effect: the approval day unless given.
  effectiveOn: z.iso.date().optional(),
  // When the original was last reviewed, as it says, if it was since its
  // approval: the next review is counted from it (quality review 3, M2).
  lastReviewedOn: z.iso.date().optional(),
  // Its next review, as the original or the register gives it.
  nextReviewOn: z.iso.date(),
  // Where the text here differs from the original, in plain words per
  // language ("Table 2 written as a list; the flowchart of appendix B is
  // not reproduced, see the original"): signed with it (quality review 3,
  // M3).
  differences: localizedText(2000).optional(),
  content: importContent,
  acknowledgementRequired: z.boolean().default(false),
  acknowledgeWithinDays: z.number().int().min(1).max(365).default(14),
});
export type ImportDocumentInput = z.infer<typeof importDocumentSchema>;

/** One document, imported on its own, signed with the password. */
export const importOneSchema = importDocumentSchema.extend({ password });

/**
 * A batch: the documents are checked one by one by the service, which says
 * which of them is refused and why.
 */
export const importBatchSchema = z.strictObject({
  password,
  documents: z.array(z.unknown()).min(1),
});

/** A batch checked before it is signed: the same, without the password. */
export const importCheckSchema = z.strictObject({
  documents: z.array(z.unknown()).min(1),
});

/** Parses a body or a query, or answers 400. */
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

/**
 * The owner's confirmation of an imported document, and the Approving
 * authority's signature of a "no change" review: a password signature
 * (or the signing PIN), on a fresh revision (business decisions 1 and 6).
 */
export const signedDecisionSchema = z.strictObject({ password, revision });

/** A "no change" review returned to its owner: why, on a fresh revision. */
export const returnReviewSchema = z.strictObject({
  comment: text(1, 2000),
  revision,
});
