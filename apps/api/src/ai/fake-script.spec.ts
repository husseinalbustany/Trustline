import { z } from 'zod';
import type { DocumentSection } from '../database/schema.js';
import { defaultDesign } from '../drafting/design-input.js';
import type { ProfileInput } from '../drafting/profile-input.js';
import {
  conversationText,
  DRAFT_TASK,
  draftAnswer,
  draftText,
  gapCount,
  gapMark,
  marksOf,
  QUESTIONS_TASK,
  questionsAnswer,
  REVISION_TASK,
  showMarks,
  sourcesText,
  systemText,
  type DraftingContext,
} from '../drafting/prompts.js';
import { echo, fakeAi, fakeAnswers, FakeAiProvider } from './fake-provider.js';
import { sampleAnswer } from './fake-script.js';
import type { ProviderRequest } from './provider.js';

const languages = { locales: ['en', 'ar', 'fr'], defaultLocale: 'en' };
const profile: ProfileInput = {
  identity: {
    legalName: { en: 'Example General Hospital' },
    tradingName: null,
    sector: 'healthcare',
    organizationType: null,
    ownership: null,
    staffCount: null,
    siteCount: null,
    measures: [],
  },
  services: { provided: [], notProvided: [] },
  committees: [],
  titles: [],
  standards: [],
  glossary: [],
  abbreviations: [],
  houseRules: { documentOwners: null, retention: null, other: null },
  relatedSystems: [],
} as unknown as ProfileInput;
const sections: DocumentSection[] = [
  { key: 'purpose', name: { en: 'Purpose' }, required: true },
  { key: 'scope', name: { en: 'Scope' }, required: true },
  { key: 'steps', name: { en: 'Steps' }, required: false },
];
const contextIn = (locale: string): DraftingContext => ({
  locale,
  defaultLocale: 'en',
  typeName: 'Procedure',
  sections,
  profile,
  design: { id: null, source: 'defaults', version: 0, type: null, ...defaultDesign(profile, languages) },
  structure: '- Example General Hospital',
});

/** A request as the drafting service builds it, and the answer checked as `AiService.run` does. */
function ask<T>(locale: string, task: string, content: string, output: z.ZodType<T>) {
  const request: ProviderRequest = {
    model: 'fake',
    system: systemText(contextIn(locale), task),
    messages: [{ role: 'user', content }],
    maxTokens: 4_000,
    output: { schema: z.toJSONSchema(output) as Record<string, unknown> },
  };
  const text = sampleAnswer(request);
  expect(text).not.toBeNull();
  return output.parse(JSON.parse(text!));
}

const SAMPLE = { en: /Sample/, ar: /تجريبي/, fr: /exemple/ };
const source = { documentId: '00000000-0000-4000-8000-000000000001', number: 'POL-007', title: 'Fire safety', text: 'Keep exits clear.' };

describe('the fake provider’s sample answers for development', () => {
  for (const locale of ['en', 'ar', 'fr'] as const) {
    it(`answers each drafting step validly, in ${locale}, and says it is sample text`, () => {
      const request = 'A procedure for the monthly inspection of fire extinguishers.';

      // One round of questions, each with its reason; then ready.
      const first = ask(locale, QUESTIONS_TASK, conversationText(request, []), questionsAnswer);
      expect(first.ready).toBe(false);
      expect(first.questions.length).toBeGreaterThanOrEqual(2);
      expect(first.questions.length).toBeLessThanOrEqual(3);
      for (const q of first.questions) {
        expect(q.text).toMatch(SAMPLE[locale]);
        expect(q.reason).toMatch(SAMPLE[locale]);
      }
      const qa = first.questions.map((q) => ({ round: 1, ...q, answer: 'Monthly.', answered: true }));
      expect(ask(locale, QUESTIONS_TASK, conversationText(request, qa), questionsAnswer)).toEqual({ questions: [], ready: true });

      // A short draft of the type's sections, in order: one assumption, and
      // the one document it was given as its source.
      const draft = ask(locale, DRAFT_TASK, `${conversationText(request, qa)}\n\n${sourcesText([source])}`, draftAnswer);
      expect(draft.title).toMatch(SAMPLE[locale]);
      expect(draft.sections.map((s) => s.key)).toEqual(['purpose', 'scope', 'steps']);
      for (const s of draft.sections) expect(s.text).toMatch(SAMPLE[locale]);
      expect(draft.sources).toEqual(['POL-007']);
      const content = Object.fromEntries(draft.sections.map((s) => [s.key, showMarks(s.text, locale)]));
      expect(marksOf({ [locale]: content }).assumptions).toHaveLength(1);
      expect(marksOf({ [locale]: content }).gaps).toEqual([]);
      // No source when none was given.
      expect(ask(locale, DRAFT_TASK, `${conversationText(request, qa)}\n\n${sourcesText([])}`, draftAnswer).sources).toEqual([]);

      // A revision keeps the text, gaps included.
      const withGap = { ...content, scope: `${content.scope} ${gapMark(locale, 'which sites')}` };
      const revised = ask(locale, REVISION_TASK, `${draftText(sections, withGap, locale, 'en')}\n\nChange: shorter.`, draftAnswer);
      const after = Object.fromEntries(revised.sections.map((s) => [s.key, s.text]));
      expect(Object.keys(after)).toEqual(['purpose', 'scope', 'steps']);
      expect(gapCount(after.scope)).toBe(1);
      expect(after.scope).toBe(withGap.scope);
      expect(after.purpose).toMatch(SAMPLE[locale]);
    });
  }

  it('leaves any other request to the echo', () => {
    const request: ProviderRequest = { model: 'fake', messages: [{ role: 'user', content: 'Hello' }], maxTokens: 10 };
    expect(sampleAnswer(request)).toBeNull();
    expect(sampleAnswer({ ...request, output: { schema: z.toJSONSchema(z.object({ answer: z.string() })) as Record<string, unknown> } })).toBeNull();
  });

  it('is the default outside tests and outside production only; tests keep their own scripting', async () => {
    fakeAi.reset();
    expect(fakeAnswers({ NODE_ENV: 'development' })).toBe('sample');
    expect(fakeAnswers({})).toBe('sample');
    expect(fakeAnswers({ NODE_ENV: 'production' })).toBe('echo');
    expect(fakeAnswers({ NODE_ENV: 'test' })).toBe('echo');
    expect(fakeAnswers({ NODE_ENV: 'development', VITEST: 'true' })).toBe('echo');
    // Under test, unscripted, the fake says the request back.
    const request: ProviderRequest = {
      model: 'fake',
      system: systemText(contextIn('en'), QUESTIONS_TASK),
      messages: [{ role: 'user', content: 'Hello' }],
      maxTokens: 10,
      output: { schema: z.toJSONSchema(questionsAnswer) as Record<string, unknown> },
    };
    const call = { timeoutMs: 1_000, signal: new AbortController().signal };
    expect((await new FakeAiProvider().complete(request, call)).text).toBe(echo(request));
    fakeAi.respondWith(() => 'scripted');
    expect(fakeAnswers({ NODE_ENV: 'development' })).toBe('scripted');
    expect((await new FakeAiProvider().complete(request, call)).text).toBe('scripted');
    fakeAi.reset();
  });
});
