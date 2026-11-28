import { createHash } from 'node:crypto';
import type { Locale } from '../i18n/locales.js';

/**
 * The medical option's agreement (docs/specs/ai-providers-and-allowances.md,
 * decision 8; docs/specs/ai-insights.md, decision 5).
 *
 * DRAFT FOR LEGAL REVIEW. Trustline drafted this plain-language text; a
 * lawyer reviews it before any client may sign it for real ("Before the
 * first client uses AI"). The text says so itself, so that nobody signs it
 * taking it for final. A change of a word is a new version: the option
 * pauses until the new version is signed and confirmed.
 */
/**
 * While `draft` is true, the option is not shown, nor signed, nor
 * confirmed (security review 21, M3). Making it final changes the version
 * as well: a draft's version says so (`agreement.spec.ts`).
 */
export const MEDICAL_AGREEMENT: { version: string; draft: boolean; text: Record<Locale, string> } = {
  version: '2026-11-draft-1',
  /** Not yet reviewed by a lawyer. */
  draft: true,
  text: {
    en: [
      'DRAFT FOR LEGAL REVIEW: this is not the final wording of the agreement.',
      '',
      'Agreement on AI suggestions on incidents that need a medical decision',
      '',
      '1. Our organization asks Trustline to let its AI assistant make suggestions on incidents that need a medical decision.',
      '2. Every such suggestion is a draft. It is not medical advice, and it is not a decision.',
      '3. Every such suggestion must be reviewed by a specialist in the field before anyone uses it. Using it records who that specialist was.',
      '4. The final approval of anything that follows from a suggestion is given and signed by a named person of our organization. The assistant is never that person.',
      '5. Our organization remains responsible for its decisions, whatever the assistant suggested.',
      '6. We can switch the option off at any time, with immediate effect. Trustline can suspend it.',
      '7. If the text of this agreement changes, the option pauses until the new version is accepted.',
    ].join('\n'),
    ar: [
      'مسودة للمراجعة القانونية: هذه ليست الصيغة النهائية للاتفاقية.',
      '',
      'اتفاقية بشأن اقتراحات الذكاء الاصطناعي على الحوادث التي تحتاج إلى قرار طبي',
      '',
      '1. تطلب منشأتنا من Trustline أن يتيح لمساعده الذكي تقديم اقتراحات على الحوادث التي تحتاج إلى قرار طبي.',
      '2. كل اقتراح من هذا النوع مسودة، وليس استشارة طبية ولا قرارًا.',
      '3. يجب أن يراجع كل اقتراح من هذا النوع مختصٌّ في المجال قبل أن يستخدمه أحد، ويُسجَّل عند استخدامه من هو هذا المختص.',
      '4. يمنح الاعتماد النهائي لكل ما يترتب على الاقتراح شخصٌ مسمّى من منشأتنا ويوقّعه، ولا يكون المساعد الذكي هذا الشخص أبدًا.',
      '5. تظل منشأتنا مسؤولة عن قراراتها، أيًّا كان ما اقترحه المساعد الذكي.',
      '6. يمكننا إيقاف هذا الخيار في أي وقت، ويسري الإيقاف فورًا. ويمكن لـ Trustline تعليقه.',
      '7. إذا تغيّر نص هذه الاتفاقية، يتوقف الخيار إلى أن تُقبل الصيغة الجديدة.',
    ].join('\n'),
    fr: [
      'PROJET SOUMIS À L’EXAMEN JURIDIQUE : ce n’est pas le texte définitif de l’accord.',
      '',
      'Accord sur les suggestions de l’IA pour les incidents nécessitant une décision médicale',
      '',
      '1. Notre établissement demande à Trustline de permettre à son assistant d’IA de faire des suggestions sur les incidents qui nécessitent une décision médicale.',
      '2. Chacune de ces suggestions est un brouillon. Ce n’est ni un avis médical ni une décision.',
      '3. Chacune de ces suggestions doit être revue par un spécialiste du domaine avant d’être utilisée. Son utilisation enregistre le nom de ce spécialiste.',
      '4. L’approbation finale de tout ce qui découle d’une suggestion est donnée et signée par une personne nommée de notre établissement. L’assistant n’est jamais cette personne.',
      '5. Notre établissement reste responsable de ses décisions, quoi que l’assistant ait suggéré.',
      '6. Nous pouvons désactiver l’option à tout moment, avec effet immédiat. Trustline peut la suspendre.',
      '7. Si le texte de cet accord change, l’option est suspendue jusqu’à l’acceptation de la nouvelle version.',
    ].join('\n'),
  },
};

export const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');
