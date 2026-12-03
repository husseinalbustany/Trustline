import { z } from 'zod';
import { localizedText, optionalLocalizedText } from '../i18n/locales.js';
import { line } from '../i18n/text.js';

/**
 * What the providers' routes take (docs/specs/third-party-providers.md).
 * Strict objects: an unknown field is 400. Whether text fits the client's
 * languages is the service's to check.
 */
const revision = z.number().int().min(1);
const day = z.iso.date();

export const ACCOUNT_DATA = ['handles', 'could_affect'] as const;
export const COMPLIANCE = ['aoc', 'in_client_assessment', 'not_assessed'] as const;
export const OUTCOMES = ['compliant', 'not_compliant', 'no_evidence'] as const;
export const RESPONSIBILITIES = ['provider', 'client', 'shared', 'not_applicable'] as const;
/** PCI DSS's twelve principal requirements. */
export const REQUIREMENTS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'] as const;
export const STATUSES = ['onboarding', 'active', 'ended'] as const;

const fields = {
  name: localizedText(200),
  services: localizedText(2000),
  accountData: z.enum(ACCOUNT_DATA),
  ownerId: z.uuid(),
  dueDiligenceOn: day.nullable(),
  dueDiligenceNote: optionalLocalizedText(2000),
  writtenAcknowledgement: z.boolean(),
  agreementSignedOn: day.nullable(),
  agreementReference: line(1, 200).nullable(),
  compliance: z.enum(COMPLIANCE),
  aocDate: day.nullable(),
  aocExpiresOn: day.nullable(),
  nextReviewOn: day.nullable(),
};

export const createSchema = z.strictObject({
  ...fields,
  status: z.enum(['onboarding', 'active']).default('onboarding'),
  dueDiligenceOn: fields.dueDiligenceOn.default(null),
  dueDiligenceNote: fields.dueDiligenceNote,
  writtenAcknowledgement: fields.writtenAcknowledgement.default(false),
  agreementSignedOn: fields.agreementSignedOn.default(null),
  agreementReference: fields.agreementReference.default(null),
  compliance: fields.compliance.default('not_assessed'),
  aocDate: fields.aocDate.default(null),
  aocExpiresOn: fields.aocExpiresOn.default(null),
  nextReviewOn: fields.nextReviewOn.default(null),
});
export type CreateInput = z.infer<typeof createSchema>;

export const updateSchema = z.strictObject({
  revision,
  status: z.enum(['onboarding', 'active']).optional(),
  name: fields.name.optional(),
  services: fields.services.optional(),
  accountData: fields.accountData.optional(),
  ownerId: fields.ownerId.optional(),
  dueDiligenceOn: fields.dueDiligenceOn.optional(),
  dueDiligenceNote: fields.dueDiligenceNote.optional(),
  writtenAcknowledgement: fields.writtenAcknowledgement.optional(),
  agreementSignedOn: fields.agreementSignedOn.optional(),
  agreementReference: fields.agreementReference.optional(),
  compliance: fields.compliance.optional(),
  aocDate: fields.aocDate.optional(),
  aocExpiresOn: fields.aocExpiresOn.optional(),
  nextReviewOn: fields.nextReviewOn.optional(),
});
export type UpdateInput = z.infer<typeof updateSchema>;

export const endSchema = z.strictObject({ endedOn: day, reason: localizedText(1000), revision });

export const responsibilitiesSchema = z.strictObject({
  lines: z
    .array(z.strictObject({ requirement: z.enum(REQUIREMENTS), responsibility: z.enum(RESPONSIBILITIES), note: optionalLocalizedText(500) }))
    .max(REQUIREMENTS.length),
  revision,
});

export const reviewSchema = z.strictObject({
  reviewedOn: day,
  outcome: z.enum(OUTCOMES),
  aocDate: day.nullable().default(null),
  aocExpiresOn: day.nullable().default(null),
  note: optionalLocalizedText(2000),
  revision,
});

export const listQuery = z.preprocess(
  (q) => (q && typeof q === 'object' ? Object.fromEntries(Object.entries(q).filter(([, v]) => v !== '')) : q),
  z.strictObject({
    status: z.enum(STATUSES).optional(),
    q: line(1, 100).optional(),
    page: z.coerce.number().int().min(1).max(10_000).default(1),
  }),
);
