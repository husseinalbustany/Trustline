import { z } from 'zod';
import { localeSchema, optionalLocalizedText } from '../../i18n/locales.js';
import { text } from '../../i18n/text.js';
import { PACK_SECTIONS } from './content.js';

const blankAsUnset = (query: unknown) =>
  query && typeof query === 'object' ? Object.fromEntries(Object.entries(query).filter(([, v]) => v !== '')) : query;

const month = z.string().regex(/^2\d{3}-(0[1-9]|1[0-2])$/);
const revision = z.number().int().min(0);

export const createPackSchema = z.strictObject({
  kind: z.literal('monthly_quality'),
  month,
  unitId: z.uuid().optional(),
});

export const listPacksQuery = z.preprocess(
  blankAsUnset,
  z.strictObject({
    page: z.coerce.number().int().min(1).max(10_000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
  }),
);

/** Per section, in the client's languages; null clears it. Several paragraphs. */
export const commentarySchema = z.strictObject({
  commentary: z
    .strictObject(Object.fromEntries(PACK_SECTIONS.map((s) => [s, optionalLocalizedText(4000).optional()])) as Record<
      (typeof PACK_SECTIONS)[number],
      z.ZodOptional<ReturnType<typeof optionalLocalizedText>>
    >)
    .refine((v) => Object.keys(v).length > 0),
  revision,
});

export const revisionSchema = z.strictObject({ revision });
export const submitSchema = z.strictObject({
  // The committee it is presented to, and its meeting day (quality review 4, P1).
  committeeId: z.uuid(),
  meetingOn: z.iso.date(),
  // Needed when the committee's chair role has more than one holder.
  chairId: z.uuid().optional(),
  revision,
});
export const sendBackSchema = z.strictObject({ reason: text(1, 1000), revision });
export const signSchema = z.strictObject({
  password: z.string().min(1).max(1024),
  // The fingerprint the chair was shown: it must still be the pack's.
  contentHash: z.string().regex(/^[0-9a-f]{64}$/),
  // A month with no figures: signed only when the chair confirms it.
  noFiguresConfirmed: z.boolean().optional(),
});
export const pdfQuery = z.preprocess(blankAsUnset, z.strictObject({ locale: localeSchema.optional() }));

export const chairsQuery = z.preprocess(blankAsUnset, z.strictObject({ committeeId: z.uuid().optional() }));
