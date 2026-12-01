import { BadRequestException, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import { localizedText } from '../i18n/locales.js';
import { text } from '../i18n/text.js';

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
    sentinelDays: z.number().int().min(1).max(365).optional(),
    otherDays: z.number().int().min(1).max(365).optional(),
    revision,
  })
  .refine((v) => v.sentinelDays !== undefined || v.otherDays !== undefined);

export const listQuery = z.preprocess(
  blankAsUnset,
  z.strictObject({
    status: z.enum(['open', 'in_review', 'approved', 'cancelled']).optional(),
    unitId: z.uuid().optional(),
    incidentId: z.uuid().optional(),
    mine: flag.optional(),
    overdue: flag.optional(),
    page: z.coerce.number().int().min(1).max(10_000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
  }),
);
