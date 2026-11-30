import { z } from 'zod';
import { localizedText } from '../i18n/locales.js';
import { text } from '../i18n/text.js';

/**
 * What the routes of quizzes take (docs/specs/training.md, "Quizzes"):
 * strict objects, checked text. That each text is complete in the
 * course's languages is the service's to check.
 */

const option = z.strictObject({
  key: z.string().regex(/^[a-z0-9]{1,8}$/),
  label: localizedText(500),
  correct: z.boolean(),
});

const question = z.strictObject({
  kind: z.enum(['single', 'multiple', 'true_false']),
  prompt: localizedText(1000),
  options: z.array(option).min(2).max(8),
  explanation: localizedText(1000).nullable().optional(),
});

export const quizSchema = z.strictObject({
  passMark: z.number().int().min(1).max(100).default(80),
  questionsPerAttempt: z.number().int().min(1).max(100).nullable().default(null),
  maxAttempts: z.number().int().min(1).max(10).default(3),
  waitMinutes: z.number().int().min(0).max(10_080).default(0),
  timeLimitMinutes: z.number().int().min(1).max(240).nullable().default(null),
  questions: z.array(question).min(1).max(100),
  revision: z.number().int().min(1),
});
export type QuizInput = z.infer<typeof quizSchema>;

export const submitSchema = z.strictObject({
  // For each question asked, the keys chosen.
  answers: z.record(z.uuid(), z.array(z.string().regex(/^[a-z0-9]{1,8}$/)).max(8)),
});

export const grantSchema = z.strictObject({
  userId: z.uuid(),
  extra: z.number().int().min(1).max(10),
  reason: text(1, 2000),
});
