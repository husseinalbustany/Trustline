import { z } from 'zod';
import { asData, DATA_RULES } from '../ai/prompt.js';
import { pickText, type Localized } from '../i18n/locales.js';
import { hasControlCharacter, hasControlOrLineBreak } from '../i18n/text.js';
import type { IncidentForAi, TimelineForAi } from '../incidents/ai-sources.service.js';
import { CONFIDENCES, FACTOR_KINDS, type SuggestionKind } from './kinds.js';

/**
 * What the AI assistant is asked for each suggestion on an incident
 * (docs/specs/ai-insights.md), and the shape its answer must have.
 * Instructions are ours, in the system text; everything from a record goes
 * in through `asData()`, and is never an instruction.
 */

const LANGUAGE_NAMES: Record<string, string> = { en: 'English', ar: 'Arabic', fr: 'French' };
const HARM_LEVELS = ['none', 'mild', 'moderate', 'severe', 'death'] as const;

/** A line the model writes: no control character or line break. */
const line = (max: number) => z.string().min(1).max(max).refine((v) => !hasControlOrLineBreak(v));
/** A passage of a record, quoted word for word. */
const passages = (max: number) => z.array(z.string().min(1).max(300)).max(max);
const confidence = z.enum(CONFIDENCES);

export const triageAnswer = z.object({
  // A category code among those given, or null.
  category: z.string().max(60).nullable(),
  harmLevel: z.enum(HARM_LEVELS).nullable(),
  reason: line(500),
  passages: passages(5),
  confidence,
});

export const duplicatesAnswer = z.object({
  matches: z.array(z.object({ reference: z.string().max(40), reason: line(300), passages: passages(3) })).max(5),
  confidence,
});

export const closureAnswer = z.object({
  // Paragraphs of plain text; line breaks allowed, nothing else invisible.
  summary: z
    .string()
    .max(3000)
    .refine((v) => !hasControlCharacter(v)),
  passages: passages(5),
  confidence,
});

export const causesAnswer = z.object({
  hypotheses: z
    .array(
      z.object({
        cause: line(300),
        factor: z.enum(FACTOR_KINDS),
        confirmIf: line(300),
        ruleOutIf: line(300),
        passages: passages(3),
      }),
    )
    .max(5),
  confidence,
});

export const ANSWERS = {
  triage: triageAnswer,
  duplicates: duplicatesAnswer,
  closure_summary: closureAnswer,
  cause_hypotheses: causesAnswer,
} as const satisfies Record<SuggestionKind, z.ZodType>;

const ROLE = [
  'You help the people of an organization who review, triage and handle reported incidents in Trustline.',
  'You suggest; a named person decides. You never triage, assign, close or change a record, and nothing you write is acted on: you have no tools.',
  'People are not the subject: never name, blame or single out an individual as a cause. Reason about tasks, equipment, environment, process, organization and communication.',
  'Do not give legal, clinical or engineering advice; where a suggestion touches those, say that a qualified person must decide.',
  'Draw only on the records given. When there is too little to go on, suggest nothing and say so with an empty list or null values.',
  'Quote passages word for word from the records given, never paraphrased, so that each can be found in the record.',
  DATA_RULES,
].join(' ');

const TASKS: Record<SuggestionKind, string> = {
  triage: [
    'Suggest a category and a harm level the person triaging should consider for the incident below, with the passages of the report that point to them.',
    'In "category" give one code among the categories listed, or null. In "harmLevel" one of none, mild, moderate, severe, death, or null.',
    'In "reason" say in one sentence why. In "passages" quote the words of the report that point to it.',
    'In "confidence" say how sure you are: several_cases, some_signal or weak_signal.',
    'Answer with JSON only: {"category": "..."|null, "harmLevel": "..."|null, "reason": "...", "passages": ["..."], "confidence": "..."}.',
  ].join(' '),
  duplicates: [
    'Say which of the open reports listed, if any, look like the same event as the incident below: the same place, time and thing that went wrong.',
    'For each, give its reference exactly as listed, in one sentence why, and the passages of either report that show it. List none if none is likely.',
    'Never say or guess who wrote a report, or whether two were written by the same person.',
    'Answer with JSON only: {"matches": [{"reference": "...", "reason": "...", "passages": ["..."]}], "confidence": "..."}.',
  ].join(' '),
  closure_summary: [
    'Draft a closure summary of the incident below from its report and what happened to it, in plain words the person who reported it can read.',
    'Say what happened and what was done, without blaming anyone, without internal detail and without names. A person will edit it before it is used.',
    'In "passages" quote the words of the records you drew on.',
    'Answer with JSON only: {"summary": "...", "passages": ["..."], "confidence": "..."}.',
  ].join(' '),
  cause_hypotheses: [
    'Offer two to five possible causes of the incident below as hypotheses to test, never a single answer.',
    'For each, say what kind of factor it is (task, equipment, environment, process, organization or communication), what would confirm it, what would rule it out, and quote the passages of the record that point to it.',
    'The team has recorded its own first view; do not simply repeat it, and do not treat it as established.',
    'Answer with JSON only: {"hypotheses": [{"cause": "...", "factor": "...", "confirmIf": "...", "ruleOutIf": "...", "passages": ["..."]}], "confidence": "..."}.',
  ].join(' '),
};

export function systemText(kind: SuggestionKind, locale: string): string {
  return [ROLE, `Write in ${LANGUAGE_NAMES[locale] ?? locale}.`, TASKS[kind]].join('\n\n');
}

const clamp = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, max - 1)}…`);

/** An incident as data: what happened, never who reported it or how. */
export function incidentText(incident: IncidentForAi, locale: string, defaultLocale: string, label = 'incident', descriptionChars = 6_000) {
  const t = (x: Localized) => pickText(x, locale, defaultLocale);
  return asData(
    label,
    [
      `Reference: ${incident.reference}`,
      `Type: ${incident.type}`,
      `Category: ${t(incident.category.name)} (${incident.category.code})`,
      `Harm level as recorded: ${incident.harmLevel}`,
      `Place: ${t(incident.place)}`,
      `Occurred: ${incident.occurredAt.toISOString()}`,
      `Status: ${incident.status}`,
      'Description:',
      clamp(incident.description, descriptionChars),
      ...(incident.immediateAction ? ['Immediate action taken:', clamp(incident.immediateAction, 2_000)] : []),
    ].join('\n'),
  );
}

export function categoriesText(categories: { code: string; name: Localized }[], locale: string, defaultLocale: string) {
  return asData('categories', categories.map((c) => `${c.code}: ${pickText(c.name, locale, defaultLocale)}`).join('\n'));
}

export function timelineText(timeline: TimelineForAi) {
  const events = timeline.events.map((e) => `${e.occurredAt.toISOString()} ${e.kind}${e.toStatus ? ` (${e.fromStatus ?? '-'} to ${e.toStatus})` : ''}`);
  let budget = 8_000;
  const comments: string[] = [];
  for (const c of timeline.comments) {
    const piece = `${c.createdAt.toISOString()}: ${clamp(c.body, 1_500)}`;
    if (piece.length > budget) break;
    budget -= piece.length;
    comments.push(piece);
  }
  return [asData('timeline', events.join('\n') || 'Nothing recorded.'), asData('comments', comments.join('\n\n') || 'None.')].join('\n\n');
}

export const ownViewText = (ownView: string) => asData('team first view', clamp(ownView, 4_000));

// ---------------------------------------------------------------------------
// Checking what came back.
// ---------------------------------------------------------------------------

/** A passage shorter than this proves nothing (security review 21). */
export const MIN_PASSAGE = 12;

/** For finding a passage in a record: one form of every space, case and composition. */
const folded = (text: string) => text.normalize('NFC').replace(/\s+/gu, ' ').trim().toLowerCase();

/**
 * The passages that are really in the records, word for word (spaces and
 * case aside), each once: the evidence a person can open and check. A
 * passage of fewer than three characters proves nothing.
 */
export function foundPassages(quoted: string[], records: string[]): string[] {
  const haystack = records.map(folded);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const q of quoted) {
    const f = folded(q);
    if (f.length < MIN_PASSAGE || seen.has(f)) continue;
    if (haystack.some((h) => h.includes(f))) {
      seen.add(f);
      out.push(q.replace(/\s+/gu, ' ').trim());
    }
  }
  return out;
}

/** Whether the model's own words name a person: a placeholder of name removal in them. */
export const namesPerson = (...texts: unknown[]) =>
  // Any placeholder of name removal: a person, and their email, phone or
  // number too (security review 21, L3).
  texts.some((t) => typeof t === 'string' && /\b(?:PERSON|EMAIL|PHONE|ID|MRN)_\d+\b/.test(t));
