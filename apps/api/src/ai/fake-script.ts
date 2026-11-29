import type { ProviderRequest } from './provider.js';

/**
 * The fake provider's sample answers for development: what it answers by
 * default outside tests and outside production, so that the screens can be
 * tried without a real model (tests script their own answers; in
 * production the fake is never meant to answer, and keeps its echo).
 *
 * It answers the drafting steps (docs/specs/ai-policy-drafting.md) with
 * valid data, in the language asked for:
 *
 * - one round of three questions, each with its reason; then "ready";
 * - a short draft of the type's sections, with one assumption and, when
 *   it was given one, one existing document drawn on;
 * - a revision that keeps the draft's text, its gaps included.
 *
 * Everything it writes says it is sample text from the fake provider, so
 * nobody takes it for a real model's.
 */

type Lang = 'en' | 'ar' | 'fr';

const WORDS: Record<
  Lang,
  {
    sample: string;
    title: string;
    questions: { text: string; reason: string }[];
    section: (key: string) => string;
    assumed: string;
    revised: string;
  }
> = {
  en: {
    sample: '[Sample text from the fake provider, not a real model]',
    title: 'Sample draft (fake provider)',
    questions: [
      { text: 'Sample question: who is responsible for each step?', reason: 'Sample reason: each step must say who does it.' },
      { text: 'Sample question: how often must this be done?', reason: 'Sample reason: the document must say when.' },
      { text: 'Sample question: what is recorded, and where?', reason: 'Sample reason: the records kept must be named.' },
    ],
    section: (key) => `This is a sample ${key} section written by the fake provider.`,
    assumed: 'this applies to every site',
    revised: 'Sample revision by the fake provider: the text is kept as it was.',
  },
  ar: {
    sample: '[نص تجريبي من المزوّد الوهمي، لا من نموذج حقيقي]',
    title: 'مسودة تجريبية (المزوّد الوهمي)',
    questions: [
      { text: 'سؤال تجريبي: من المسؤول عن كل خطوة؟', reason: 'سبب تجريبي: يجب أن تذكر كل خطوة من يقوم بها.' },
      { text: 'سؤال تجريبي: كم مرة يجب القيام بذلك؟', reason: 'سبب تجريبي: يجب أن تذكر الوثيقة التوقيت.' },
      { text: 'سؤال تجريبي: ما الذي يُسجَّل وأين؟', reason: 'سبب تجريبي: يجب تسمية السجلات المحفوظة.' },
    ],
    section: (key) => `هذا قسم تجريبي (${key}) كتبه المزوّد الوهمي.`,
    assumed: 'ينطبق هذا على جميع المواقع',
    revised: 'مراجعة تجريبية من المزوّد الوهمي: بقي النص كما كان.',
  },
  fr: {
    sample: '[Texte d’exemple du fournisseur fictif, pas d’un vrai modèle]',
    title: 'Brouillon d’exemple (fournisseur fictif)',
    questions: [
      { text: 'Question d’exemple\u00a0: qui est responsable de chaque étape\u00a0?', reason: 'Raison d’exemple\u00a0: chaque étape doit dire qui l’exécute.' },
      { text: 'Question d’exemple\u00a0: à quelle fréquence faut-il le faire\u00a0?', reason: 'Raison d’exemple\u00a0: le document doit dire quand.' },
      { text: 'Question d’exemple\u00a0: qu’est-ce qui est enregistré, et où\u00a0?', reason: 'Raison d’exemple\u00a0: les enregistrements doivent être nommés.' },
    ],
    section: (key) => `Ceci est une section d’exemple (${key}) rédigée par le fournisseur fictif.`,
    assumed: 'cela s’applique à tous les sites',
    revised: 'Révision d’exemple du fournisseur fictif\u00a0: le texte est conservé tel quel.',
  },
};

/** The language the request asks the answer in. */
function langOf(request: ProviderRequest): Lang {
  const said = /Write in (English|Arabic|French)\./.exec(request.system ?? '')?.[1];
  return said === 'Arabic' ? 'ar' : said === 'French' ? 'fr' : 'en';
}

const propertiesOf = (request: ProviderRequest) =>
  Object.keys(((request.output?.schema ?? {}) as { properties?: Record<string, unknown> }).properties ?? {});

/** The section keys the system text gives, in order. */
function sectionKeys(request: ProviderRequest): string[] {
  const line = /The section keys, in this order: ([^\n]*)\./.exec(request.system ?? '')?.[1] ?? '';
  return line
    .split(',')
    .map((k) => k.replace(/\(required\)/, '').trim())
    .filter((k) => /^[a-z][a-z0-9_]*$/.test(k));
}

/**
 * The sections of the draft being revised, as the request holds them: each
 * starts with a line `## key: name` for one of the type's keys (a heading
 * of the text itself is not one).
 */
function currentDraft(text: string, keys: string[]): { key: string; text: string }[] {
  const draft = /<record label="current draft">\n([\s\S]*?)\n<\/record>/.exec(text)?.[1];
  if (!draft) return [];
  const sections: { key: string; lines: string[] }[] = [];
  for (const line of draft.split('\n')) {
    const key = /^## ([a-z][a-z0-9_]*): /.exec(line)?.[1];
    if (key && keys.includes(key)) sections.push({ key, lines: [] });
    else sections.at(-1)?.lines.push(line);
  }
  return sections.map((s) => ({ key: s.key, text: s.lines.join('\n').trim() })).filter((s) => s.text);
}

/**
 * The sample answer to a request, or null when it is not a drafting step
 * (the fake then says the request back, as it always did).
 */
export function sampleAnswer(request: ProviderRequest): string | null {
  const properties = propertiesOf(request);
  const lang = langOf(request);
  const w = WORDS[lang];
  const message = request.messages.map((m) => m.content).join('\n');

  if (properties.includes('questions') && properties.includes('ready')) {
    // One round, then ready.
    const asked = /Question \(round \d+\)/.test(message);
    return JSON.stringify(asked ? { questions: [], ready: true } : { questions: w.questions, ready: false });
  }

  if (properties.includes('sections') && properties.includes('title')) {
    const keys = sectionKeys(request);
    const revising = currentDraft(message, keys);
    if (revising.length > 0) {
      // The text as it was, gaps and assumptions included.
      return JSON.stringify({
        title: w.title,
        sections: revising.map((s, i) => ({ key: s.key, text: i === 0 ? `${s.text}\n\n${w.revised}` : s.text })),
        sources: [],
      });
    }
    // At most one of the documents it was given, and only one it was given.
    const source =/<record label="existing document">\nNumber: ([^\n]+)/.exec(message)?.[1]?.trim();
    return JSON.stringify({
      title: w.title,
      sections: (keys.length > 0 ? keys : ['purpose']).map((key, i) => ({
        key,
        text: i === 0 ? `${w.sample}\n\n${w.section(key)} [[assumed: ${w.assumed}]]` : `${w.sample} ${w.section(key)}`,
      })),
      sources: source ? [source] : [],
    });
  }
  return null;
}
