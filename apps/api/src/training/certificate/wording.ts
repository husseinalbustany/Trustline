import type { Locale } from '../../i18n/locales.js';

/**
 * What a training certificate says, in one language (docs/specs/training.md,
 * "Certificates"). Every language has exactly these keys (wording.spec.ts).
 */
export type CertificateWording = {
  title: string;
  /** Above the person's name. */
  certifies: string;
  /** Between the person's name and the course's. */
  completed: string;
  employeeNumber: string;
  course: string;
  code: string;
  version: string;
  how: string;
  hows: { online: string; external: string; session: string; imported: string };
  /** Training done elsewhere: who issued it, and their number. */
  issuer: string;
  issuerNumber: string;
  completedOn: string;
  expiresOn: string;
  noExpiry: string;
  number: string;
  fingerprint: string;
  /** Under the QR code: `{link}`. */
  check: string;
  /** Across an expired certificate: `{date}`. */
  expired: string;
  /** Across one of a version that needed retraining since (T14). */
  superseded: string;
  /** Who taught a session (T15), and between two names. */
  trainers: string;
  listSeparator: string;
  /** At the foot: `{date}`. */
  printedOn: string;
  pageOf: string;
};

const en: CertificateWording = {
  title: 'Certificate of training',
  certifies: 'This certifies that',
  completed: 'has completed',
  employeeNumber: 'Employee number',
  course: 'Course',
  code: 'Code',
  version: 'Version',
  how: 'How it was done',
  hows: { online: 'Online course', external: 'Training done elsewhere', session: 'Training session', imported: 'Record imported into Trustline' },
  issuer: 'Issued by',
  issuerNumber: 'Their certificate number',
  completedOn: 'Completed on',
  expiresOn: 'Valid until',
  noExpiry: 'Does not expire',
  number: 'Certificate number',
  fingerprint: 'Fingerprint of the record',
  check: 'To check that it is genuine and still valid, scan the code or open {link} in Trustline.',
  expired: 'Expired on {date}',
  superseded: 'Superseded: retraining needed',
  trainers: 'Taught by',
  listSeparator: ', ',
  printedOn: 'Printed on {date}.',
  pageOf: 'Page {page} of {pages}',
};

const ar: CertificateWording = {
  title: 'شهادة تدريب',
  // Language review 15, M1: a noun, with no verb that would take the person's gender.
  certifies: 'يُشهد بإتمام',
  completed: 'الدورةَ التدريبية',
  employeeNumber: 'الرقم الوظيفي',
  course: 'الدورة',
  code: 'الرمز',
  version: 'الإصدار',
  how: 'طريقة الإتمام',
  hows: { online: 'دورة إلكترونية', external: 'تدريب خارج المنشأة', session: 'جلسة تدريبية', imported: 'سجل مستورد إلى Trustline' },
  issuer: 'الجهة المصدرة',
  issuerNumber: 'رقم شهادتها',
  completedOn: 'تاريخ الإتمام',
  expiresOn: 'صالحة حتى',
  noExpiry: 'لا تنتهي صلاحيتها',
  number: 'رقم الشهادة',
  fingerprint: 'بصمة السجل',
  check: 'للتحقق من صحتها ومن أنها ما زالت صالحة، امسح الرمز أو افتح {link} في Trustline.',
  expired: 'انتهت صلاحيتها في {date}',
  superseded: 'لم تعد سارية: يلزم إعادة التدريب',
  trainers: 'المدرّبون',
  listSeparator: '، ',
  printedOn: 'طُبعت في {date}.',
  pageOf: 'الصفحة {page} من {pages}',
};

const fr: CertificateWording = {
  title: 'Attestation de formation',
  certifies: 'Il est attesté que',
  completed: 'a suivi',
  employeeNumber: 'Matricule',
  course: 'Formation',
  code: 'Code',
  version: 'Version',
  how: 'Modalité',
  hows: { online: 'Formation en ligne', external: 'Formation suivie à l’extérieur', session: 'Session de formation', imported: 'Enregistrement importé dans Trustline' },
  issuer: 'Délivrée par',
  issuerNumber: 'Son numéro d’attestation',
  completedOn: 'Suivie le',
  expiresOn: 'Valable jusqu’au',
  noExpiry: 'Sans date d’expiration',
  number: 'Numéro d’attestation',
  fingerprint: 'Empreinte de l’enregistrement',
  check: 'Pour vérifier qu’elle est authentique et toujours valable, scannez le code ou ouvrez {link} dans Trustline.',
  expired: 'Expirée le {date}',
  superseded: 'Remplacée : nouvelle formation nécessaire',
  trainers: 'Formateurs',
  listSeparator: ', ',
  printedOn: 'Imprimée le {date}.',
  pageOf: 'Page {page} sur {pages}',
};

export const CERTIFICATE_WORDING: Record<Locale, CertificateWording> = { en, ar, fr };
