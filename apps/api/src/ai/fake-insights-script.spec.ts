import { z } from 'zod';
import { assistantAnswer, systemText as assistantSystem } from '../assistant/prompts.js';
import {
  ANSWERS,
  categoriesText,
  foundPassages,
  incidentText,
  namesPerson,
  systemText as insightsSystem,
  timelineText,
} from '../insights/prompts.js';
import type { SuggestionKind } from '../insights/kinds.js';
import { sampleAnswer } from './fake-script.js';
import type { ProviderRequest } from './provider.js';

const incident = (reference: string, description: string) => ({
  id: reference,
  reference,
  type: 'incident' as const,
  status: 'new' as const,
  harmLevel: 'mild' as const,
  categoryId: 'c',
  category: { code: 'facility', name: { en: 'Facility' } },
  orgUnitId: 'u',
  ownerUnitId: null,
  place: { en: 'Ward 3' },
  occurredAt: new Date('2026-11-01T08:00:00Z'),
  reportedAt: new Date('2026-11-01T09:00:00Z'),
  description,
  immediateAction: null,
  needsMedicalDecision: false,
  people: [],
});
const subject = incident('INC-2026-00001', 'A wet floor near the lift on level 2 caused a slip.');
const other = incident('INC-2026-00002', 'Water on the floor near the lift again, and no sign.');

/** A request as the insights service builds it, and the answer checked as AiService.run does. */
function ask<T>(kind: SuggestionKind, locale: string, content: string, output: z.ZodType<T>) {
  const request: ProviderRequest = {
    model: 'fake',
    system: insightsSystem(kind, locale),
    messages: [{ role: 'user', content }],
    maxTokens: 1_000,
    output: { schema: z.toJSONSchema(output) as Record<string, unknown> },
  };
  return output.parse(JSON.parse(sampleAnswer(request)!));
}

const SAMPLE = { en: /fake provider/, ar: /المزوّد الوهمي/, fr: /fournisseur fictif/ };

describe('the fake provider’s sample answers for insights and the chat assistant', () => {
  for (const locale of ['en', 'ar', 'fr'] as const) {
    it(`answers each suggestion validly, in ${locale}, with passages the server finds`, () => {
      const records = [subject.description];
      const base = incidentText(subject, locale, 'en');

      const triage = ask('triage', locale, `${base}\n\n${categoriesText([{ code: 'facility', name: { en: 'Facility' } }], locale, 'en')}`, ANSWERS.triage);
      expect(triage).toMatchObject({ category: 'facility', harmLevel: 'mild' });
      expect(triage.reason).toMatch(SAMPLE[locale]);
      expect(foundPassages(triage.passages, records)).toHaveLength(1);

      const duplicates = ask('duplicates', locale, `${base}\n\n${incidentText(other, locale, 'en', 'open report', 1_500)}`, ANSWERS.duplicates);
      expect(duplicates.matches.map((m) => m.reference)).toEqual(['INC-2026-00002']);
      expect(foundPassages(duplicates.matches[0].passages, [other.description])).toHaveLength(1);

      const timeline = timelineText({ events: [], comments: [] });
      const closure = ask('closure_summary', locale, `${base}\n\n${timeline}`, ANSWERS.closure_summary);
      expect(closure.summary).toMatch(SAMPLE[locale]);
      expect(namesPerson(closure.summary)).toBe(false);

      const causes = ask('cause_hypotheses', locale, `${base}\n\n${timeline}`, ANSWERS.cause_hypotheses);
      // Never one alone, each with evidence.
      expect(causes.hypotheses.length).toBeGreaterThanOrEqual(2);
      for (const h of causes.hypotheses) expect(foundPassages(h.passages, records)).toHaveLength(1);
    });

    it(`answers the assistant in ${locale}, proposing a comment only on an incident the person named`, () => {
      const request = (said: string): ProviderRequest => ({
        model: 'fake',
        system: assistantSystem(locale, true),
        messages: [{ role: 'user', content: `<record label="figures">\nfigure:open_by_status: …\n</record>\n\nThe person writes:\n${said}` }],
        maxTokens: 1_500,
        output: { schema: z.toJSONSchema(assistantAnswer) as Record<string, unknown> },
      });
      const plain = assistantAnswer.parse(JSON.parse(sampleAnswer(request('What is open?'))!));
      expect(plain.answer).toMatch(SAMPLE[locale]);
      expect(plain.action).toBeNull();
      expect(plain.sources).toEqual(['figure:open_by_status']);
      const named = assistantAnswer.parse(JSON.parse(sampleAnswer(request('Add a note to inc-2026-00001 please'))!));
      expect(named.action).toMatchObject({ kind: 'comment_incident', reference: 'INC-2026-00001', visibility: 'internal' });
      expect((named.action as { text: string }).text).toMatch(SAMPLE[locale]);
    });
  }
});
