import { z } from 'zod';
import { localeSchema } from '../i18n/locales.js';
import { text } from '../i18n/text.js';
import { INSIGHT_RUNS, SUGGESTION_KINDS } from './kinds.js';

export const insightSettingsSchema = z.strictObject({
  kinds: z.strictObject({
    triage: z.boolean(),
    duplicates: z.boolean(),
    closureSummary: z.boolean(),
    causeHypotheses: z.boolean(),
  }),
  runs: z.enum(INSIGHT_RUNS),
  // Exactly the categories whose incidents need a medical decision.
  clinicalCategoryIds: z.array(z.uuid()).max(200),
  medicalOption: z.boolean(),
  revision: z.number().int().min(0),
});
export type InsightSettingsInput = z.infer<typeof insightSettingsSchema>;

export const agreementQuerySchema = z.strictObject({ locale: localeSchema.optional() });

export const signAgreementSchema = z.strictObject({
  version: z.string().min(1).max(60),
  locale: localeSchema,
  // The hash of the text shown, so that what is signed is what was read.
  textSha256: z.string().regex(/^[0-9a-f]{64}$/),
  password: z.string().min(1).max(200),
});
export type SignAgreementInput = z.infer<typeof signAgreementSchema>;

export const askSchema = z.strictObject({
  kind: z.enum(SUGGESTION_KINDS),
  // Possible causes are shown only once the team has recorded its own
  // first view (the spec, "How a suggestion appears"): required for them,
  // refused for anything else.
  ownView: text(1, 4_000).optional(),
  // The reader's language (the screen's), for the notices and what the
  // assistant writes: one of the client's (400 `language_mismatch`).
  locale: localeSchema.optional(),
});

export const listQuerySchema = z.strictObject({
  // Possible causes stay hidden until asked to be shown.
  causes: z.enum(['hidden', 'shown']).optional(),
  // The reader's language (the screen's), for the notices and what the
  // assistant writes: one of the client's (400 `language_mismatch`).
  locale: localeSchema.optional(),
});

export const useSchema = z.strictObject({
  // For a suggestion on an incident that needs a medical decision: the
  // specialist who reviewed it (decision 5).
  specialistId: z.uuid().optional(),
  // The reader's language (the screen's), for the notices and what the
  // assistant writes: one of the client's (400 `language_mismatch`).
  locale: localeSchema.optional(),
});

export const dismissSchema = z.strictObject({
  reason: text(1, 500).optional(),
  // The reader's language (the screen's), for the notices and what the
  // assistant writes: one of the client's (400 `language_mismatch`).
  locale: localeSchema.optional(),
});
