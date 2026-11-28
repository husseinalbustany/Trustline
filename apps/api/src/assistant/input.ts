import { z } from 'zod';
import { localeSchema } from '../i18n/locales.js';
import { text } from '../i18n/text.js';

export const assistantSettingsSchema = z.strictObject({
  answers: z.boolean(),
  actions: z.boolean(),
  retentionDays: z.number().int().min(7).max(365),
  revision: z.number().int().min(0),
});
export type AssistantSettingsInput = z.infer<typeof assistantSettingsSchema>;

export const startSchema = z.strictObject({
  message: text(1, 4_000),
  locale: localeSchema.optional(),
});

export const saySchema = z.strictObject({
  message: text(1, 4_000),
});
