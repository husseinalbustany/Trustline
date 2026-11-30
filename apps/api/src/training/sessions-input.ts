import { z } from 'zod';
import { localizedText, SUPPORTED_LOCALES } from '../i18n/locales.js';
import { line, text } from '../i18n/text.js';

/**
 * What the routes of training sessions take (docs/specs/training.md,
 * "Sessions" and "Signed attendance"): strict objects, checked text.
 */

const revision = z.number().int().min(1);
const moment = z.iso.datetime({ offset: true }).transform((v) => new Date(v));
const password = z.string().min(1).max(200);
const flag = z.enum(['true', 'false']).transform((v) => v === 'true');
const blankAsUnset = (query: unknown) =>
  query && typeof query === 'object' ? Object.fromEntries(Object.entries(query).filter(([, v]) => v !== '')) : query;

export const sessionCreateSchema = z.strictObject({
  courseId: z.uuid(),
  orgUnitId: z.uuid().nullable(),
  startsAt: moment,
  endsAt: moment,
  place: localizedText(200),
  locale: z.enum(SUPPORTED_LOCALES),
  trainerIds: z.array(z.uuid()).min(1).max(10),
  capacity: z.number().int().min(1).max(1000).nullable().default(null),
  walkIns: z.boolean().default(false),
});

export const sessionUpdateSchema = z
  .strictObject({
    startsAt: moment.optional(),
    endsAt: moment.optional(),
    place: localizedText(200).optional(),
    capacity: z.number().int().min(1).max(1000).nullable().optional(),
    walkIns: z.boolean().optional(),
    trainerIds: z.array(z.uuid()).min(1).max(10).optional(),
    revision,
  })
  .refine((v) => Object.keys(v).length > 1);

export const sessionReasonSchema = z.strictObject({ reason: text(1, 2000), revision });
export const sessionRevisionSchema = z.strictObject({ revision });

export const sessionPeopleSchema = z
  .strictObject({
    add: z.array(z.uuid()).max(200).default([]),
    remove: z.array(z.uuid()).max(200).default([]),
    fromAssignments: z.boolean().default(false),
    revision,
  })
  .refine((v) => v.add.length + v.remove.length > 0 || v.fromAssignments);

export const attendanceSchema = z.strictObject({ userId: z.uuid().optional(), password });
export const checkInSchema = z.strictObject({ sessionId: z.uuid(), code: z.string().min(1).max(64), password });
export const paperSchema = z.strictObject({ userId: z.uuid(), paperReference: line(1, 100), revision });
export const statesSchema = z.strictObject({
  states: z
    .array(z.strictObject({ userId: z.uuid(), state: z.enum(['absent', 'excused', 'not_yet']) }))
    .min(1)
    .max(200),
  revision,
});
export const walkInQuery = z.strictObject({ find: line(1, 320) });
export const signOffSchema = z.strictObject({ password, revision });

export const sessionListQuery = z.preprocess(
  blankAsUnset,
  z.strictObject({
    courseId: z.uuid().optional(),
    orgUnitId: z.uuid().optional(),
    status: z.enum(['planned', 'signing', 'held', 'cancelled']).optional(),
    mine: flag.optional(),
    page: z.coerce.number().int().min(1).max(10_000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
  }),
);

export const peopleListQuery = z.preprocess(
  blankAsUnset,
  z.strictObject({
    search: line(1, 100).optional(),
    orgUnitId: z.uuid().optional(),
    page: z.coerce.number().int().min(1).max(10_000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
  }),
);
