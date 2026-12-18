/**
 * What Trustline answers on WhatsApp, in the sender's language: Arabic,
 * French or English. Plain text, no link: a link in a message that claims
 * to be from the hospital is what a phishing message looks like.
 */
export type ReplyLanguage = 'en' | 'ar' | 'fr';

type Replies = {
  received: (code: string) => string;
  receivedAnonymous: (code: string) => string;
  anonymousOff: () => string;
  notLinked: (anonymousAllowed: boolean) => string;
  linked: () => string;
  linkFailed: () => string;
  unsupported: () => string;
  confirmed: (code: string, reference: string) => string;
  confirmedAnonymous: (code: string, followUpCode: string) => string;
  rejected: (code: string, reason: string) => string;
};

const PRIVACY = {
  en: 'Please do not send patient names, file numbers or photos of faces.',
  ar: 'يرجى عدم إرسال أسماء المرضى أو أرقام ملفاتهم أو صور الوجوه.',
  fr: 'Merci de ne pas envoyer de noms de patients, de numéros de dossier ni de photos de visages.',
};

const ALL: Record<ReplyLanguage, Replies> = {
  en: {
    received: (code) => `Thank you. Your report ${code} was received and will be checked by the quality team. You can add more messages or voice notes in the next 30 minutes. ${PRIVACY.en}`,
    receivedAnonymous: (code) =>
      `Your anonymous report ${code} was received: your name will not be on it. WhatsApp itself still sees your number; Trustline keeps it only to answer you and deletes it once the report is decided. ${PRIVACY.en}`,
    anonymousOff: () => 'Anonymous reports on WhatsApp are not available at this hospital. Link your number from your profile in Trustline to report here.',
    notLinked: (anonymousAllowed) =>
      `This number is not linked to a Trustline account. To report, open your profile in Trustline, link your WhatsApp number, then send your report again.${anonymousAllowed ? ' Or reply "anonymous" to report without your name.' : ''}`,
    linked: () => 'Your number is now linked to your Trustline account. You can send incident reports here, as text or voice notes.',
    linkFailed: () => 'That code did not work. It may have expired: get a new one from your profile in Trustline.',
    unsupported: () => 'Only text messages and voice notes can be read here. Please describe the incident in words.',
    confirmed: (code, reference) => `Your report ${code} was recorded as incident ${reference}. Thank you for reporting.`,
    confirmedAnonymous: (code, followUpCode) =>
      `Your report ${code} was recorded. Your follow-up code is ${followUpCode}. Keep it: it is the only way to check on your report, and nobody else has it.`,
    rejected: (code, reason) => `Your report ${code} was not recorded as an incident. The reviewer's reason: ${reason}`,
  },
  ar: {
    received: (code) => `شكرًا لك. تم استلام بلاغك ${code} وسيقوم فريق الجودة بمراجعته. يمكنك إضافة رسائل أو ملاحظات صوتية خلال الثلاثين دقيقة القادمة. ${PRIVACY.ar}`,
    receivedAnonymous: (code) =>
      `تم استلام بلاغك المجهول ${code} ولن يظهر اسمك عليه. ما زال واتساب نفسه يرى رقمك، ويحتفظ به Trustline فقط للرد عليك ويحذفه بعد البت في البلاغ. ${PRIVACY.ar}`,
    anonymousOff: () => 'البلاغات المجهولة عبر واتساب غير متاحة في هذا المستشفى. اربط رقمك من ملفك الشخصي في Trustline لتتمكن من الإبلاغ هنا.',
    notLinked: (anonymousAllowed) =>
      `هذا الرقم غير مرتبط بحساب في Trustline. للإبلاغ، افتح ملفك الشخصي في Trustline واربط رقم واتساب، ثم أرسل بلاغك مرة أخرى.${anonymousAllowed ? ' أو أرسل كلمة "مجهول" للإبلاغ دون اسمك.' : ''}`,
    linked: () => 'تم ربط رقمك بحسابك في Trustline. يمكنك الآن إرسال البلاغات هنا كتابةً أو بملاحظات صوتية.',
    linkFailed: () => 'هذا الرمز غير صالح، وربما انتهت صلاحيته. احصل على رمز جديد من ملفك الشخصي في Trustline.',
    unsupported: () => 'لا يمكن قراءة سوى الرسائل النصية والملاحظات الصوتية هنا. يرجى وصف الحادثة بالكلمات.',
    confirmed: (code, reference) => `تم تسجيل بلاغك ${code} كحادثة برقم ${reference}. شكرًا لك على الإبلاغ.`,
    confirmedAnonymous: (code, followUpCode) => `تم تسجيل بلاغك ${code}. رمز المتابعة الخاص بك هو ${followUpCode}. احتفظ به، فهو الطريقة الوحيدة لمتابعة بلاغك ولا يملكه أحد غيرك.`,
    rejected: (code, reason) => `لم يُسجَّل بلاغك ${code} كحادثة. سبب المراجع: ${reason}`,
  },
  fr: {
    received: (code) => `Merci. Votre signalement ${code} a été reçu et sera examiné par l’équipe qualité. Vous pouvez ajouter des messages ou des notes vocales dans les 30 prochaines minutes. ${PRIVACY.fr}`,
    receivedAnonymous: (code) =>
      `Votre signalement anonyme ${code} a été reçu : votre nom n’y figurera pas. WhatsApp voit toujours votre numéro ; Trustline ne le garde que pour vous répondre et le supprime une fois le signalement traité. ${PRIVACY.fr}`,
    anonymousOff: () => 'Les signalements anonymes par WhatsApp ne sont pas proposés dans cet hôpital. Liez votre numéro depuis votre profil dans Trustline pour signaler ici.',
    notLinked: (anonymousAllowed) =>
      `Ce numéro n’est lié à aucun compte Trustline. Pour signaler, ouvrez votre profil dans Trustline, liez votre numéro WhatsApp, puis renvoyez votre signalement.${anonymousAllowed ? ' Ou répondez « anonyme » pour signaler sans votre nom.' : ''}`,
    linked: () => 'Votre numéro est maintenant lié à votre compte Trustline. Vous pouvez envoyer vos signalements ici, par écrit ou en note vocale.',
    linkFailed: () => 'Ce code n’a pas fonctionné. Il a peut-être expiré : demandez-en un nouveau depuis votre profil dans Trustline.',
    unsupported: () => 'Seuls les messages écrits et les notes vocales peuvent être lus ici. Merci de décrire l’incident avec des mots.',
    confirmed: (code, reference) => `Votre signalement ${code} a été enregistré comme incident ${reference}. Merci de l’avoir signalé.`,
    confirmedAnonymous: (code, followUpCode) =>
      `Votre signalement ${code} a été enregistré. Votre code de suivi est ${followUpCode}. Gardez-le : c’est le seul moyen de suivre votre signalement, et personne d’autre ne l’a.`,
    rejected: (code, reason) => `Votre signalement ${code} n’a pas été enregistré comme incident. Motif de la personne qui l’a examiné : ${reason}`,
  },
};

export const replies = (language: ReplyLanguage): Replies => ALL[language];

/** The language to answer a message in before anything has read it: Arabic script means Arabic. */
export function guessLanguage(text: string | null, fallback: string): ReplyLanguage {
  if (text && /[\u0600-\u06FF]/u.test(text)) return 'ar';
  if (text && /\b(anonyme|bonjour|merci|patient[e]? est|incident a)\b/iu.test(text)) return 'fr';
  return fallback === 'ar' || fallback === 'fr' ? fallback : 'en';
}
