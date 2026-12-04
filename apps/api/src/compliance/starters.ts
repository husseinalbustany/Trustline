import type { Locale } from '../i18n/locales.js';

type Name = Record<Locale, string>;
const t = (en: string, ar: string, fr: string): Name => ({ en, ar, fr });

export type StarterCheck = {
  code: string;
  title: Name;
  description: Name;
  /** PCI DSS v4.0.1 requirements it evidences. */
  requirements: string[];
  frequencyMonths: number;
};

/**
 * The recurring activities PCI DSS asks a service provider to show
 * (docs/specs/pci-dss-profile-research.md; docs/specs/compliance-calendar.md,
 * "Starter checks"), offered to an information-security client to bring in
 * with people of its choice; never created on their own (a check needs a
 * performer and a reviewer).
 */
export const INFOSEC_STARTER_CHECKS: StarterCheck[] = [
  {
    code: 'operational_review',
    title: t(
      'Quarterly review that security tasks are performed per policy',
      'مراجعة ربع سنوية لتنفيذ مهام الأمن وفق السياسات',
      'Revue trimestrielle de l’exécution des tâches de sécurité selon les politiques',
    ),
    description: t(
      'Confirm that daily log reviews, network security control configuration reviews, configuration standards for new systems, responses to security alerts and change management were performed as the procedures require. Record any task not performed and the action taken.',
      'التأكد من تنفيذ المراجعة اليومية للسجلات، ومراجعة إعدادات ضوابط أمن الشبكات، وتطبيق معايير الإعداد على الأنظمة الجديدة، والاستجابة لتنبيهات الأمن، وإدارة التغيير، كما تقتضي الإجراءات. وتسجيل أي مهمة لم تُنفَّذ والإجراء المتخذ.',
      'Confirmer que la revue quotidienne des journaux, la revue de configuration des contrôles de sécurité réseau, l’application des standards de configuration aux nouveaux systèmes, la réponse aux alertes de sécurité et la gestion des changements ont été réalisées comme le prévoient les procédures. Consigner toute tâche non réalisée et l’action menée.',
    ),
    requirements: ['12.4.2', '12.4.2.1'],
    frequencyMonths: 3,
  },
  {
    code: 'scope_confirmation',
    title: t('PCI DSS scope confirmation', 'تأكيد نطاق PCI DSS', 'Confirmation du périmètre PCI DSS'),
    description: t(
      'Confirm the data flows, every location of account data, the cardholder data environment and connected systems, segmentation and third-party connections.',
      'تأكيد تدفقات البيانات، وكل مواقع بيانات الحساب، وبيئة بيانات حاملي البطاقات والأنظمة المتصلة بها، والتجزئة، والاتصالات بالأطراف الثالثة.',
      'Confirmer les flux de données, tous les emplacements des données de compte, l’environnement des données de titulaires de cartes et les systèmes connectés, la segmentation et les connexions avec des tiers.',
    ),
    requirements: ['12.5.2', '12.5.2.1'],
    frequencyMonths: 6,
  },
  {
    code: 'ir_plan_test',
    title: t('Incident-response plan test', 'اختبار خطة الاستجابة للحوادث', 'Test du plan de réponse aux incidents'),
    description: t(
      'A tabletop exercise covering every element of the incident-response plan (12.10.1): roles, communication, containment, recovery, notification of card brands and acquirers.',
      'تمرين مكتبي يغطي كل عناصر خطة الاستجابة للحوادث (12.10.1): الأدوار، والتواصل، والاحتواء، والتعافي، وإخطار شبكات البطاقات والمصارف المستحوذة.',
      'Un exercice sur table couvrant chaque élément du plan de réponse aux incidents (12.10.1) : rôles, communication, confinement, rétablissement, notification aux réseaux de cartes et aux acquéreurs.',
    ),
    requirements: ['12.10.2'],
    frequencyMonths: 12,
  },
  {
    code: 'ir_plan_review',
    title: t('Incident-response plan review and update', 'مراجعة خطة الاستجابة للحوادث وتحديثها', 'Revue et mise à jour du plan de réponse aux incidents'),
    description: t(
      'Review the plan and bring it up to date, including the lessons of incidents and of the last test.',
      'مراجعة الخطة وتحديثها، بما في ذلك الدروس المستفادة من الحوادث ومن آخر اختبار.',
      'Revoir le plan et le mettre à jour, y compris les enseignements des incidents et du dernier test.',
    ),
    requirements: ['12.10.2'],
    frequencyMonths: 12,
  },
  {
    code: 'tra_review',
    title: t('Targeted risk analyses reviewed', 'مراجعة تحليلات المخاطر الموجَّهة', 'Revue des analyses de risques ciblées'),
    description: t(
      'Review each targeted risk analysis and confirm the frequencies it sets are still right.',
      'مراجعة كل تحليل مخاطر موجَّه والتأكد من أن التكرارات التي يحددها لا تزال مناسبة.',
      'Revoir chaque analyse de risques ciblée et confirmer que les fréquences qu’elle fixe restent adaptées.',
    ),
    requirements: ['12.3.1'],
    frequencyMonths: 12,
  },
  {
    code: 'crypto_review',
    title: t('Cryptography inventory reviewed', 'مراجعة جرد التشفير', 'Revue de l’inventaire cryptographique'),
    description: t(
      'Review the cipher suites and protocols in use and plan for any that are becoming weak.',
      'مراجعة مجموعات التشفير والبروتوكولات المستخدمة، والتخطيط لما بدأ يضعف منها.',
      'Revoir les suites de chiffrement et les protocoles utilisés et planifier le remplacement de ceux qui s’affaiblissent.',
    ),
    requirements: ['12.3.3'],
    frequencyMonths: 12,
  },
  {
    code: 'technology_review',
    title: t('Hardware and software technologies reviewed', 'مراجعة تقنيات العتاد والبرمجيات', 'Revue des technologies matérielles et logicielles'),
    description: t(
      'Confirm that the technologies in use are still supported, and plan for those reaching end of life.',
      'التأكد من أن التقنيات المستخدمة لا تزال مدعومة، والتخطيط لما يقترب من نهاية عمره.',
      'Confirmer que les technologies utilisées sont toujours prises en charge et planifier le remplacement de celles en fin de vie.',
    ),
    requirements: ['12.3.4'],
    frequencyMonths: 12,
  },
  {
    code: 'policy_review',
    title: t('Information security policy reviewed', 'مراجعة سياسة أمن المعلومات', 'Revue de la politique de sécurité de l’information'),
    description: t(
      'Review the information security policy and update it when the business or the threats change.',
      'مراجعة سياسة أمن المعلومات وتحديثها عند تغيّر العمل أو التهديدات.',
      'Revoir la politique de sécurité de l’information et la mettre à jour lorsque l’activité ou les menaces changent.',
    ),
    requirements: ['12.1.2'],
    frequencyMonths: 12,
  },
  {
    code: 'vulnerability_scans',
    title: t('Vulnerability scans confirmed', 'تأكيد عمليات فحص الثغرات', 'Confirmation des analyses de vulnérabilités'),
    description: t(
      'Confirm the internal scans and the passing external scan by an Approved Scanning Vendor, and that high-risk and critical findings were resolved and rescanned.',
      'تأكيد عمليات الفحص الداخلية والفحص الخارجي الناجح من مورّد فحص معتمد، وأن الثغرات عالية الخطورة والحرجة عولجت وأعيد فحصها.',
      'Confirmer les analyses internes et l’analyse externe réussie d’un ASV, et que les failles à risque élevé et critiques ont été corrigées et réanalysées.',
    ),
    requirements: ['11.3.1', '11.3.2'],
    frequencyMonths: 3,
  },
  {
    code: 'access_review',
    title: t('User accounts and access privileges reviewed', 'مراجعة حسابات المستخدمين وصلاحيات الوصول', 'Revue des comptes utilisateurs et des droits d’accès'),
    description: t(
      'Review every user account and its access privileges, and remove what is no longer needed.',
      'مراجعة كل حساب مستخدم وصلاحيات وصوله، وإزالة ما لم يعد لازمًا.',
      'Revoir chaque compte utilisateur et ses droits d’accès, et retirer ce qui n’est plus nécessaire.',
    ),
    requirements: ['7.2.4'],
    frequencyMonths: 6,
  },
];
