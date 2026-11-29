import type { Locale } from '../i18n/locales.js';

/**
 * The fixed notices of AI suggestions (docs/specs/ai-insights.md, decision
 * 7 and decision 5), in one place: the API returns them with every
 * suggestion, in the reader's language, and anything exported or printed
 * that holds a suggestion repeats them from here. They cannot be switched
 * off. The English is the spec's; the Arabic and French are to be checked
 * by the language reviewers.
 */
export const SUGGESTION_NOTICE: Record<Locale, string> = {
  en: 'This is a suggestion from the AI assistant, based on the records listed below. It can be wrong or incomplete. Check it and investigate further before you decide.',
  ar: 'هذا اقتراح من المساعد الذكي، مبني على السجلات المذكورة أدناه. قد يكون خاطئًا أو ناقصًا. تحقّق منه وتقصَّ أكثر قبل أن تقرّر.',
  fr: 'Ceci est une suggestion de l’assistant d’IA, fondée sur les enregistrements listés ci-dessous. Elle peut être fausse ou incomplète. Vérifiez-la et approfondissez avant de décider.',
};

/** Beside the standard notice, on an incident that needs a medical decision (decision 5). */
export const MEDICAL_NOTICE: Record<Locale, string> = {
  en: 'This incident needs a medical decision. This is a draft only: it must be reviewed by a specialist before it is used.',
  ar: 'تحتاج هذه الحادثة إلى قرار طبي. هذه مسودة فقط، ويجب أن يراجعها مختص قبل استخدامها.',
  fr: 'Cet incident nécessite une décision médicale. Ceci n’est qu’un brouillon : il doit être revu par un spécialiste avant d’être utilisé.',
};
