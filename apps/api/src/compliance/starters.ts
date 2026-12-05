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
    title: t('Incident response plan test', 'اختبار خطة الاستجابة للحوادث', 'Test du plan de réponse aux incidents'),
    description: t(
      'A tabletop exercise covering every element of the incident response plan (12.10.1): roles, communication, containment, recovery, notification of card brands and acquirers.',
      'تمرين مكتبي يغطي كل عناصر خطة الاستجابة للحوادث (12.10.1): الأدوار، والتواصل، والاحتواء، والتعافي، وإخطار شبكات البطاقات والمصارف المحصِّلة.',
      'Un exercice sur table couvrant chaque élément du plan de réponse aux incidents (12.10.1) : rôles, communication, confinement, rétablissement, notification aux réseaux de cartes et aux acquéreurs.',
    ),
    requirements: ['12.10.2'],
    frequencyMonths: 12,
  },
  {
    code: 'ir_plan_review',
    title: t('Incident response plan review and update', 'مراجعة خطة الاستجابة للحوادث وتحديثها', 'Revue et mise à jour du plan de réponse aux incidents'),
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
  // Quality review 10, gap 13.
  {
    code: 'segmentation_test',
    title: t('Segmentation controls tested', 'اختبار ضوابط تجزئة الشبكة', 'Test des contrôles de segmentation'),
    description: t(
      'Penetration-test the segmentation controls that keep out-of-scope networks apart from the cardholder data environment (CDE), and confirm they are operational and effective. Every 6 months for a service provider, and after any change to the segmentation controls or methods.',
      'إجراء اختبار اختراق لضوابط التجزئة التي تفصل الشبكات خارج النطاق عن بيئة بيانات حاملي البطاقات، والتأكد من أنها تعمل وفعّالة. كل 6 أشهر لمقدّم الخدمة، وبعد أي تغيير في ضوابط التجزئة أو أساليبها.',
      'Tester par intrusion les contrôles de segmentation qui séparent les réseaux hors périmètre de l’environnement des données de titulaires de carte (CDE), et confirmer qu’ils sont opérationnels et efficaces. Tous les 6 mois pour un prestataire de services, et après toute modification des contrôles ou méthodes de segmentation.',
    ),
    requirements: ['11.4.5', '11.4.6'],
    frequencyMonths: 6,
  },
  {
    code: 'penetration_tests',
    title: t('Internal and external penetration tests performed', 'اختبارات الاختراق الداخلية والخارجية', 'Tests d’intrusion internes et externes'),
    description: t(
      'Run the internal and external penetration tests to the defined methodology, by a qualified tester independent of what is tested; correct the exploitable vulnerabilities and security weaknesses found, and retest. Also after any significant change.',
      'إجراء اختبارات الاختراق الداخلية والخارجية وفق المنهجية المعتمدة، على يد مختبِر مؤهَّل مستقل عمّا يُختبَر؛ ومعالجة الثغرات القابلة للاستغلال ومواطن الضعف المكتشفة، وإعادة الاختبار. وكذلك بعد أي تغيير جوهري.',
      'Réaliser les tests d’intrusion internes et externes selon la méthodologie définie, par un testeur qualifié indépendant de ce qui est testé ; corriger les vulnérabilités exploitables et les faiblesses trouvées, puis retester. Également après tout changement important.',
    ),
    requirements: ['11.4.1', '11.4.2', '11.4.3', '11.4.4'],
    frequencyMonths: 12,
  },
  {
    code: 'awareness_review',
    title: t('Security awareness programme reviewed', 'مراجعة برنامج التوعية الأمنية', 'Revue du programme de sensibilisation à la sécurité'),
    description: t(
      'Review the security awareness programme and update it for new threats and vulnerabilities that could affect the cardholder data environment (CDE), including phishing and social engineering.',
      'مراجعة برنامج التوعية الأمنية وتحديثه لمواجهة التهديدات والثغرات الجديدة التي قد تؤثر في بيئة بيانات حاملي البطاقات، بما فيها التصيّد والهندسة الاجتماعية.',
      'Revoir le programme de sensibilisation à la sécurité et le mettre à jour face aux nouvelles menaces et vulnérabilités pouvant toucher l’environnement des données de titulaires de carte (CDE), hameçonnage et ingénierie sociale compris.',
    ),
    requirements: ['12.6.2'],
    frequencyMonths: 12,
  },
  {
    code: 'charter_review',
    title: t('PCI DSS compliance charter reviewed', 'مراجعة ميثاق الامتثال لمعيار PCI DSS', 'Revue de la charte de conformité PCI DSS'),
    description: t(
      'Executive management confirms the charter of the PCI DSS compliance programme: who is responsible for protecting account data, and how compliance is reported to executive management.',
      'تؤكّد الإدارة التنفيذية ميثاق برنامج الامتثال لمعيار PCI DSS: المسؤول عن حماية بيانات الحسابات، وكيفية رفع تقارير الامتثال إلى الإدارة التنفيذية.',
      'La direction confirme la charte du programme de conformité PCI DSS : qui est responsable de la protection des données de compte, et comment la conformité lui est rapportée.',
    ),
    requirements: ['12.4.1'],
    frequencyMonths: 12,
  },
  {
    code: 'ir_team_training',
    title: t('Incident response team trained', 'تدريب فريق الاستجابة للحوادث', 'Formation de l’équipe de réponse aux incidents'),
    description: t(
      'Train the people responsible for responding to suspected and confirmed security incidents in their duties, at the frequency set by the targeted risk analysis (12 months by default here: change it to what the analysis sets).',
      'تدريب المسؤولين عن الاستجابة لحوادث الأمن المشتبه بها والمؤكدة على مهامهم، بالتكرار الذي يحدده تحليل المخاطر الموجَّه (12 شهرًا افتراضيًا هنا، ويُغيَّر إلى ما يحدده التحليل).',
      'Former les personnes chargées de répondre aux incidents de sécurité suspectés et avérés à leurs missions, à la fréquence fixée par l’analyse de risques ciblée (12 mois par défaut ici : à remplacer par celle de l’analyse).',
    ),
    requirements: ['12.10.4', '12.10.4.1'],
    frequencyMonths: 12,
  },
];
