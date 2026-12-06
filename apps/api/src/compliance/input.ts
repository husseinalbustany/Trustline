import { z } from 'zod';
import { localizedText, optionalLocalizedText } from '../i18n/locales.js';
import { line } from '../i18n/text.js';

/**
 * What the compliance calendar's routes take
 * (docs/specs/compliance-calendar.md). Strict objects: an unknown field is
 * 400. Every text goes through the shared schemas, so the card-number
 * guard applies (industry profiles, decision 10). Whether text fits the
 * client's languages is the service's to check.
 */
const revision = z.number().int().min(1);
const day = z.iso.date();

export const RESULTS = ['done', 'done_with_issues', 'not_done'] as const;

/** A PCI DSS requirement, as `12.4.2` or `A3.2.1`. */
const requirement = z.string().regex(/^(?:A[1-3]\.)?\d{1,2}(?:\.\d{1,2}){0,4}$/);

const fields = {
  title: localizedText(200),
  description: optionalLocalizedText(4000),
  requirements: z
    .array(requirement)
    .max(20)
    .transform((list) => [...new Set(list)]),
  frequencyMonths: z.number().int().min(1).max(60),
  performerId: z.uuid(),
  reviewerId: z.uuid(),
};

export const createSchema = z.strictObject({
  ...fields,
  requirements: fields.requirements.default([]),
  // The first occurrence's due day.
  firstDueOn: day,
  starterCode: z
    .string()
    .regex(/^[a-z][a-z0-9_]{1,40}$/)
    .optional(),
});
export type CreateInput = z.infer<typeof createSchema>;

export const updateSchema = z
  .strictObject({
    revision,
    title: fields.title.optional(),
    description: fields.description.optional(),
    requirements: fields.requirements.optional(),
    frequencyMonths: fields.frequencyMonths.optional(),
    performerId: fields.performerId.optional(),
    reviewerId: fields.reviewerId.optional(),
    // The open occurrence's due day, while it has not been performed.
    nextDueOn: day.optional(),
  })
  .refine((v) => Object.keys(v).length > 1);
export type UpdateInput = z.infer<typeof updateSchema>;

export const endSchema = z.strictObject({ reason: localizedText(1000), revision });

export const performSchema = z
  .strictObject({
    result: z.enum(RESULTS),
    note: optionalLocalizedText(4000),
    // Where the evidence is kept (a ticket, a folder, a report's number): no files here.
    evidenceReference: line(1, 500).nullable().default(null),
    // Recorded later (decision 12): the day it was performed, on the
    // client's calendar, before the client used the calendar; with why it is
    // recorded only now, and where the original record is kept (the evidence
    // reference). Both are asked for by the service, with their own code.
    performedOn: day.optional(),
    lateReason: localizedText(1000).optional(),
  })
  // A reason is for a check recorded later only.
  .refine((v) => v.lateReason === undefined || v.performedOn !== undefined);
export type PerformInput = z.infer<typeof performSchema>;

/** The on-time figures of the calendar (decision 13): occurrences due between these days, both counted. */
export const measuresQuery = z.preprocess(
  (q) => (q && typeof q === 'object' ? Object.fromEntries(Object.entries(q).filter(([, v]) => v !== '')) : q),
  z.strictObject({ from: day.optional(), to: day.optional() }),
);

/** What is done about a result not done or done with issues (PCI DSS 12.4.2.1). */
export const remediationSchema = z.strictObject({ note: localizedText(4000) });

export const signSchema = z.strictObject({
  password: z.string().min(1).max(1024),
  // When the result the reviewer read was recorded, as the check gave it:
  // the signature binds to that version (security review 36, L1).
  performedAt: z.iso.datetime({ offset: true }),
  // The evidence files the reviewer saw on it, by id, none if none: the
  // signature covers them (security review 38, item 1).
  attachmentIds: z.array(z.uuid()).max(200),
  reviewNote: optionalLocalizedText(4000),
});

export const listQuery = z.preprocess(
  (q) => (q && typeof q === 'object' ? Object.fromEntries(Object.entries(q).filter(([, v]) => v !== '')) : q),
  z.strictObject({
    status: z.enum(['active', 'ended']).optional(),
    // Due within 30 days, or past.
    state: z.enum(['due', 'overdue', 'awaiting_review']).optional(),
    // Only the checks the caller performs or reviews.
    mine: z.enum(['true', 'false']).transform((v) => v === 'true').optional(),
    q: line(1, 100).optional(),
    page: z.coerce.number().int().min(1).max(10_000).default(1),
  }),
);
