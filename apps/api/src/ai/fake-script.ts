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
  // Drafting and insights say "Write in …"; the assistant, the language to
  // answer in when it cannot tell the person's.
  const said = /(?:Write|answer) in (English|Arabic|French)\./.exec(request.system ?? '')?.[1];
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
  return insightsAnswer(properties, lang, message) ?? assistantAnswer(properties, lang, request);
}

// ---------------------------------------------------------------------------
// Insights on incidents and the chat assistant: sample answers too, so that
// their screens can be tried locally. Every text says it is a sample from
// the fake provider; the passages are taken from the records given, as the
// server checks.
// ---------------------------------------------------------------------------

const SAMPLE: Record<Lang, {
  reason: string;
  duplicate: string;
  summary: string;
  causes: { cause: string; confirmIf: string; ruleOutIf: string }[];
  answer: string;
  comment: string;
  option: { title: string; change: string; why: string };
}> = {
  en: {
    reason: 'Sample reason from the fake provider: the words of the report point to this.',
    duplicate: 'Sample reason from the fake provider: the same place and the same kind of event.',
    summary: 'Sample closure summary from the fake provider, not a real model. What was reported was looked into, and what was done is recorded in the incident.',
    causes: [
      { cause: 'Sample cause from the fake provider: a step of the process is not clear.', confirmIf: 'Sample: the procedure leaves the step out.', ruleOutIf: 'Sample: the procedure covers the step.' },
      { cause: 'Sample cause from the fake provider: the equipment was not checked.', confirmIf: 'Sample: no check is recorded.', ruleOutIf: 'Sample: a recent check is recorded.' },
    ],
    answer: 'Sample answer from the fake provider, not a real model: here is what the figures say.',
    comment: 'Sample comment proposed by the fake provider.',
    option: { title: 'Sample option: a short procedure', change: 'Says who does the step, and when.', why: 'Sample: the same event recurs.' },
  },
  ar: {
    reason: 'سبب تجريبي من المزوّد الوهمي: كلمات البلاغ تشير إلى ذلك.',
    duplicate: 'سبب تجريبي من المزوّد الوهمي: المكان نفسه ونوع الحدث نفسه.',
    summary: 'ملخص إغلاق تجريبي من المزوّد الوهمي، لا من نموذج حقيقي. جرى النظر فيما أُبلغ عنه، وما اتُّخذ مسجّل في الحادثة.',
    causes: [
      { cause: 'سبب تجريبي من المزوّد الوهمي: إحدى خطوات العمل غير واضحة.', confirmIf: 'تجريبي: الإجراء لا يذكر الخطوة.', ruleOutIf: 'تجريبي: الإجراء يغطي الخطوة.' },
      { cause: 'سبب تجريبي من المزوّد الوهمي: لم يُفحص الجهاز.', confirmIf: 'تجريبي: لا فحص مسجّل.', ruleOutIf: 'تجريبي: فحص حديث مسجّل.' },
    ],
    answer: 'إجابة تجريبية من المزوّد الوهمي، لا من نموذج حقيقي: هذا ما تقوله الأرقام.',
    comment: 'تعليق تجريبي اقترحه المزوّد الوهمي.',
    option: { title: 'خيار تجريبي: إجراء قصير', change: 'يحدد من يقوم بالخطوة ومتى.', why: 'تجريبي: يتكرر الحدث نفسه.' },
  },
  fr: {
    reason: 'Raison d’exemple du fournisseur fictif : les mots du signalement l’indiquent.',
    duplicate: 'Raison d’exemple du fournisseur fictif : le même lieu et le même type d’événement.',
    summary: 'Résumé de clôture d’exemple du fournisseur fictif, pas d’un vrai modèle. Le signalement a été examiné, et ce qui a été fait est consigné dans l’incident.',
    causes: [
      { cause: 'Cause d’exemple du fournisseur fictif : une étape du processus n’est pas claire.', confirmIf: 'Exemple : la procédure omet l’étape.', ruleOutIf: 'Exemple : la procédure couvre l’étape.' },
      { cause: 'Cause d’exemple du fournisseur fictif : l’équipement n’a pas été vérifié.', confirmIf: 'Exemple : aucune vérification n’est consignée.', ruleOutIf: 'Exemple : une vérification récente est consignée.' },
    ],
    answer: 'Réponse d’exemple du fournisseur fictif, pas d’un vrai modèle : voici ce que disent les chiffres.',
    comment: 'Commentaire d’exemple proposé par le fournisseur fictif.',
    option: { title: 'Option d’exemple : une procédure courte', change: 'Dit qui fait l’étape, et quand.', why: 'Exemple : le même événement se répète.' },
  },
};

/** The records of a label, as the request holds them. */
const records = (text: string, label: string) =>
  [...text.matchAll(new RegExp(`<record label="${label}">\\n([\\s\\S]*?)\\n</record>`, 'g'))].map((m) => m[1]);

/** A passage of a record's description that the server will find in it: its start. */
function passageOf(record: string | undefined): string[] {
  const description = /\nDescription:\n([\s\S]*?)(?:\nImmediate action taken:|$)/.exec(record ?? '')?.[1]?.trim() ?? '';
  const passage = description.slice(0, 60).trim();
  return passage.length >= 12 ? [passage] : [];
}

function insightsAnswer(properties: string[], lang: Lang, message: string): string | null {
  const s = SAMPLE[lang];
  const [incident] = records(message, 'incident');
  const passages = passageOf(incident);
  if (properties.includes('harmLevel') && properties.includes('category')) {
    // The incident's own category, as the sample's suggestion.
    const own = /\nCategory: [^\n]*\(([a-z0-9_]+)\)/.exec(incident ?? '')?.[1];
    const first = /^([a-z0-9_]+): /m.exec(records(message, 'categories')[0] ?? '')?.[1];
    return JSON.stringify({ category: own ?? first ?? null, harmLevel: 'mild', reason: s.reason, passages, confidence: 'weak_signal' });
  }
  if (properties.includes('matches')) {
    const [candidate] = records(message, 'open report');
    const reference = /^Reference: (\S+)/.exec(candidate ?? '')?.[1];
    return JSON.stringify({
      matches: reference ? [{ reference, reason: s.duplicate, passages: passageOf(candidate) }] : [],
      confidence: 'weak_signal',
    });
  }
  if (properties.includes('summary')) {
    return JSON.stringify({ summary: s.summary, passages, confidence: 'weak_signal' });
  }
  if (properties.includes('hypotheses')) {
    return JSON.stringify({
      hypotheses: s.causes.map((c, i) => ({ ...c, factor: i === 0 ? 'process' : 'equipment', passages })),
      confidence: 'weak_signal',
    });
  }
  return null;
}

function assistantAnswer(properties: string[], lang: Lang, request: ProviderRequest): string | null {
  if (!(properties.includes('answer') && properties.includes('action') && properties.includes('options'))) return null;
  const s = SAMPLE[lang];
  const last = request.messages.at(-1)?.content ?? '';
  const said = /The person writes:\n([\s\S]*)$/.exec(last)?.[1] ?? '';
  // A comment proposed on an incident the person named, as the server asks.
  const reference = /\bINC-\d{4}-\d{5}\b/i.exec(said)?.[0]?.toUpperCase();
  return JSON.stringify({
    answer: s.answer,
    sources: ['figure:open_by_status', ...(reference ? [reference] : [])],
    options: [{ kind: 'procedure', ...s.option, effort: 'medium', strength: 'strong' }],
    action: reference ? { kind: 'comment_incident', reference, text: s.comment, visibility: 'internal' } : null,
  });
}
