import { z } from 'zod';
import type { AiCaller, AiService } from '../ai/ai.service.js';
import { asData, DATA_RULES } from '../ai/prompt.js';
import { incidentHarmLevel, incidentType } from '../database/schema.js';

/**
 * What the AI reads in a WhatsApp report (docs/specs/whatsapp-reporting.md,
 * "Reading a report"). A suggestion for the reviewer, never an incident:
 * every field comes with how sure the model is and the words it rests on,
 * a category or a place only from the client's own lists, and the harm
 * level never filled in, only suggested. Nothing is submitted by it.
 */
const field = <T extends z.ZodType>(value: T) =>
  z.object({
    value: value.nullable(),
    confidence: z.number().min(0).max(1),
    evidence: z.string().max(300),
  });

export const extractionSchema = z.object({
  language: z.string().max(20),
  summaryEnglish: z.string().max(2000),
  type: field(z.enum(incidentType.enumValues)),
  categoryCode: field(z.string().max(60)),
  orgUnitId: field(z.string().max(60)),
  occurredAt: field(z.string().max(40)),
  description: field(z.string().max(5000)),
  immediateAction: field(z.string().max(2000)),
  harmLevelSuggestion: field(z.enum(incidentHarmLevel.enumValues)),
  // Whether it seems to hold a patient's name, file number or another
  // identifier, which staff are asked not to send.
  mayIdentifyPatient: z.boolean(),
});

export type Extraction = z.infer<typeof extractionSchema>;

/** Below this, a field is shown to the reviewer as one to check. */
export const LOW_CONFIDENCE = 0.7;

export type ExtractionLists = {
  categories: { code: string; name: string }[];
  units: { id: string; name: string }[];
  timeZone: string;
};

const SYSTEM = [
  'You read an incident report that a hospital employee sent on WhatsApp, as text messages and voice-note transcripts, possibly in a dialect of Arabic, in French or in English, possibly mixed.',
  'Fill in the fields of an incident report from it, for a person who will check every field before anything is saved.',
  'For every field give: value (null if the report does not say), confidence from 0 to 1, and evidence: the words of the report it rests on, quoted briefly in the original language.',
  'type: incident (something happened), near_miss (it nearly happened and was caught) or hazard (a condition that could cause harm).',
  'categoryCode: one code from the category list given, or null if none fits. orgUnitId: one id from the unit list given, or null if none fits. Never invent a code or an id.',
  'occurredAt: when it happened, as an ISO 8601 date and time with the offset of the hospital time zone given, or null if the report does not say.',
  'description: what happened, in the language of the report, faithful to it, without adding anything. immediateAction: what was done straight away, or null.',
  'harmLevelSuggestion: none, mild, moderate, severe or death, only as a suggestion; a person decides it.',
  'summaryEnglish: a short English translation of what happened. language: the language or dialect of the report, such as "ar-SA", "ar-EG", "fr" or "en".',
  'mayIdentifyPatient: true if the report seems to contain a patient name, file or record number, or other identifier.',
  DATA_RULES,
].join('\n');

/**
 * Asks the AI to read the report. The refusal of the AI service (not
 * offered, switched off, allowance used, unavailable) is returned as is:
 * the report then waits for review with nothing filled in.
 */
export async function extract(
  ai: AiService,
  caller: AiCaller,
  report: string,
  lists: ExtractionLists,
  now: Date,
): Promise<{ ok: true; data: Extraction; requestId: string } | { ok: false; code: string }> {
  const context = [
    `Hospital time zone: ${lists.timeZone}. Received at: ${now.toISOString()}.`,
    `Categories (code: name):\n${lists.categories.map((c) => `${c.code}: ${c.name}`).join('\n')}`,
    `Units (id: name):\n${lists.units.map((u) => `${u.id}: ${u.name}`).join('\n')}`,
  ].join('\n\n');
  const result = await ai.run(caller, 'insights', {
    system: SYSTEM,
    messages: [{ role: 'user', content: `${context}\n\n${asData('WhatsApp report', report)}` }],
    maxTokens: 2000,
    output: extractionSchema,
    people: [],
    timeoutMs: 60_000,
  });
  if (!result.ok) return { ok: false, code: result.code };
  if (!result.data) return { ok: false, code: 'ai_unavailable' };
  return { ok: true, data: keepToLists(result.data, lists), requestId: result.requestId };
}

/**
 * A category or unit the model named that is not on the lists is dropped,
 * as is a time that is not one: the reviewer then picks it, as for one the
 * report does not give.
 */
export function keepToLists(data: Extraction, lists: ExtractionLists): Extraction {
  const none = (f: { evidence: string }) => ({ value: null, confidence: 0, evidence: f.evidence });
  const time = data.occurredAt.value;
  return {
    ...data,
    categoryCode: data.categoryCode.value && lists.categories.some((c) => c.code === data.categoryCode.value) ? data.categoryCode : none(data.categoryCode),
    orgUnitId: data.orgUnitId.value && lists.units.some((u) => u.id === data.orgUnitId.value) ? data.orgUnitId : none(data.orgUnitId),
    occurredAt: time && !Number.isNaN(Date.parse(time)) ? data.occurredAt : none(data.occurredAt),
  };
}
