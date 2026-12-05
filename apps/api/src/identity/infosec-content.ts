import type { HarmLevel } from '../incidents/status.js';
import type { Locale } from '../i18n/locales.js';
import type { DefaultCategory, DefaultDomain, DefaultLevel } from '../risks/defaults.js';

/**
 * What an information-security client (industry profile `infosec`,
 * docs/specs/industry-profiles.md, decision 8) starts with or is offered:
 * the content of section 2 of docs/specs/pci-dss-profile-research.md, for
 * a payment-card service provider under PCI DSS v4.0.1.
 *
 * Data only, nothing here writes to the database. English is the
 * reference; Arabic and French follow it and are for the
 * `bilingual-reviewer` to settle. Short forms are spelled out the first
 * time a text uses them: the cardholder data environment (CDE) and the
 * card number (PAN).
 *
 * - `INFOSEC_INCIDENT_CATEGORIES` has the shape of
 *   `DEFAULT_INCIDENT_CATEGORIES` and goes in
 *   `PROFILES.infosec.defaults.incidentCategories`.
 * - `INFOSEC_SEVERITY_HELP` and `INFOSEC_RESPONSE_RULES` are keyed by the
 *   internal harm level; the labels are the profile's own (No impact, Low,
 *   Medium, High, Critical).
 * - `INFOSEC_LIKELIHOOD`, `INFOSEC_IMPACT`, `INFOSEC_IMPACT_DOMAINS` and
 *   `INFOSEC_RISK_CATEGORIES` have the shapes of the risk defaults.
 * - `INFOSEC_STARTER_RISKS`, `INFOSEC_STARTER_DOCUMENTS` and
 *   `INFOSEC_STARTER_COURSES` are offered to the client to bring in; none is
 *   created on its own. Owners and audiences are named as groups of people
 *   (`INFOSEC_GROUPS`), for the client to match to its own roles.
 */

type Name = Record<Locale, string>;

const t = (en: string, ar: string, fr: string): Name => ({ en, ar, fr });

// ---------------------------------------------------------------------------
// Incidents
// ---------------------------------------------------------------------------

/**
 * Research 2.2, in its order, then "Other" with the code every profile has
 * for what fits nowhere else. None needs a medical decision.
 */
export const INFOSEC_INCIDENT_CATEGORIES: {
  code: string;
  name: Name;
  position: number;
  clinical: boolean;
}[] = [
  t('Suspected or confirmed account data compromise', 'اختراق مشتبه به أو مؤكد لبيانات الحسابات', 'Compromission suspectée ou avérée de données de compte'),
  t(
    'Card numbers found outside the cardholder data environment',
    'أرقام بطاقات وُجدت خارج بيئة بيانات حاملي البطاقات',
    'Numéros de carte trouvés hors de l’environnement des données de titulaires de carte',
  ),
  t('Phishing or social engineering', 'تصيّد احتيالي أو هندسة اجتماعية', 'Hameçonnage ou ingénierie sociale'),
  t('Malware or ransomware', 'برمجيات خبيثة أو برمجيات فدية', 'Logiciel malveillant ou rançongiciel'),
  t('Compromised account or credentials', 'اختراق حساب أو بيانات دخول', 'Compte ou identifiants compromis'),
  t('Critical security control failure', 'تعطّل ضابط أمني أساسي', 'Défaillance d’un contrôle de sécurité critique'),
  t('Security monitoring alert', 'تنبيه من أنظمة المراقبة الأمنية', 'Alerte de la surveillance de sécurité'),
  t(
    'Security incident at a third party or service provider',
    'حادث أمني لدى طرف خارجي أو مزوّد خدمة',
    'Incident de sécurité chez un tiers ou un prestataire de services',
  ),
  t('Personal data breach (not account data)', 'خرق بيانات شخصية (غير بيانات الحسابات)', 'Violation de données personnelles (hors données de compte)'),
  t('Loyalty fraud or account takeover', 'احتيال في برنامج الولاء أو استيلاء على حساب', 'Fraude au programme de fidélité ou prise de contrôle de compte'),
  t('Lost or stolen device', 'جهاز مفقود أو مسروق', 'Appareil perdu ou volé'),
  t('Policy violation or insider misuse', 'مخالفة للسياسات أو إساءة استخدام من الداخل', 'Violation d’une politique ou abus interne'),
  t('Vulnerability report', 'بلاغ عن ثغرة أمنية', 'Signalement d’une vulnérabilité'),
  t('Availability or denial of service', 'توقف الخدمة أو هجوم حجب الخدمة', 'Indisponibilité ou déni de service'),
  t('Physical security', 'الأمن المادي', 'Sécurité physique'),
  t('Other', 'أخرى', 'Autre'),
].map((name, i) => ({
  code: [
    'account_data_compromise',
    'card_data_outside_cde',
    'phishing',
    'malware',
    'compromised_account',
    'control_failure',
    'monitoring_alert',
    'third_party',
    'personal_data_breach',
    'loyalty_fraud',
    'lost_device',
    'policy_violation',
    'vulnerability_report',
    'availability',
    'physical_security',
    'other',
  ][i]!,
  name,
  position: i + 1,
  clinical: false,
}));

/**
 * What each severity means, on confidentiality, integrity and availability,
 * on customers and on cardholder data (decision 2; research 2.2). Keyed by
 * the internal level: none, mild, moderate, severe and death read No
 * impact, Low, Medium, High and Critical.
 */
export const INFOSEC_SEVERITY_HELP: Record<HarmLevel, Name> = {
  none: t(
    'An attempt that failed, or a report that turned out to be harmless. No data, system or customer was affected.',
    'محاولة لم تنجح، أو بلاغ تبيّن أنه غير ضار. لم تتأثر أي بيانات ولا أي نظام ولا أي عميل.',
    'Une tentative qui a échoué, ou un signalement qui s’est révélé sans danger. Aucune donnée, aucun système et aucun client n’a été touché.',
  ),
  mild: t(
    'A minor event: no data exposed, no effect on customers, and services kept running. For example a lost laptop that was encrypted, or a misconfiguration found and fixed.',
    'حدث بسيط: لم تنكشف أي بيانات، ولم يتأثر العملاء، واستمرت الخدمات في العمل. مثل فقدان حاسوب محمول مشفَّر، أو خطأ في الإعدادات اكتُشف وصُحّح.',
    'Un événement mineur, sans donnée exposée, sans effet pour les clients et sans interruption de service. Par exemple un ordinateur portable chiffré perdu, ou une erreur de configuration trouvée et corrigée.',
  ),
  moderate: t(
    'A contained event with a limited effect on the confidentiality, integrity or availability of information, or a policy violation with no data exposed. No cardholder data is involved.',
    'حدث جرى احتواؤه وكان أثره محدودًا على سرية المعلومات أو سلامتها أو توافرها، أو مخالفة للسياسات لم تنكشف فيها بيانات. لا علاقة له ببيانات حاملي البطاقات.',
    'Un événement maîtrisé, à l’effet limité sur la confidentialité, l’intégrité ou la disponibilité de l’information, ou une violation d’une politique sans donnée exposée. Aucune donnée de titulaires de carte n’est concernée.',
  ),
  severe: t(
    'A confirmed intrusion or account compromise outside the cardholder data environment; a card number found where other people could read it; a critical security control down for more than a few hours; or a personal data breach that will probably have to be notified.',
    'اختراق مؤكد لنظام أو لحساب خارج بيئة بيانات حاملي البطاقات، أو رقم بطاقة وُجد في مكان يستطيع آخرون قراءته، أو تعطّل ضابط أمني أساسي لأكثر من بضع ساعات، أو خرق بيانات شخصية يُرجَّح أن يلزم الإخطار به.',
    'Une intrusion ou une compromission de compte avérée hors de l’environnement des données de titulaires de carte, un numéro de carte trouvé là où d’autres personnes pouvaient le lire, un contrôle de sécurité critique en panne plus de quelques heures, ou une violation de données personnelles qui devra probablement être notifiée.',
  ),
  death: t(
    'A suspected or confirmed compromise of cardholder data or sensitive authentication data, or of a system in or connected to the cardholder data environment; or any event that starts a deadline for notifying a card brand, an acquirer or a customer.',
    'اختراق مشتبه به أو مؤكد لبيانات حاملي البطاقات أو لبيانات المصادقة الحساسة، أو لنظام داخل بيئة بيانات حاملي البطاقات أو متصل بها، أو أي حدث تبدأ معه مهلة إخطار إحدى شبكات البطاقات أو المصرف المحصِّل أو أحد العملاء.',
    'Une compromission suspectée ou avérée de données de titulaires de carte ou de données d’authentification sensibles, ou d’un système situé dans l’environnement des données de titulaires de carte ou relié à lui, ou tout événement qui fait courir un délai de notification à un réseau de cartes, à un acquéreur ou à un client.',
  ),
};

export type ResponseRule = {
  /** Hours from the report to its triage, in calendar time. */
  triageWithinHours: number;
  /** Whether the triage time holds day and night, every day (PCI DSS 12.10.3). */
  aroundTheClock: boolean;
  /** Days from the report to closing the record; none where no number of days is given. */
  closeWithinDays: number | null;
  /** What is expected instead of, or besides, the days. */
  closeNote?: Name;
};

/**
 * How quickly an incident of each severity is triaged and closed, as the
 * research recommends (2.2): the profile's default response rules, keyed
 * by the internal level, for the client to adjust. A business day reads as
 * 24 hours, since Trustline counts calendar time.
 */
export const INFOSEC_RESPONSE_RULES: Record<HarmLevel, ResponseRule> = {
  none: { triageWithinHours: 72, aroundTheClock: false, closeWithinDays: 30 },
  mild: { triageWithinHours: 72, aroundTheClock: false, closeWithinDays: 60 },
  moderate: { triageWithinHours: 24, aroundTheClock: false, closeWithinDays: 30 },
  severe: { triageWithinHours: 4, aroundTheClock: false, closeWithinDays: 30 },
  death: {
    triageWithinHours: 1,
    aroundTheClock: true,
    closeWithinDays: null,
    closeNote: t(
      'Contained the same day. The record is closed once the forensic report is in.',
      'يُحتوى الحادث في اليوم نفسه. ويُغلق السجل بعد استلام تقرير التحقيق الجنائي الرقمي.',
      'Maîtrisé le jour même. Le dossier est clos une fois le rapport forensique reçu.',
    ),
  },
};

// ---------------------------------------------------------------------------
// Risk register
// ---------------------------------------------------------------------------

/** Research 2.3: how likely in the next 12 months. Labels as in the general defaults. */
export const INFOSEC_LIKELIHOOD: DefaultLevel[] = [
  {
    level: 1,
    label: t('Rare', 'نادر', 'Rare'),
    descriptor: t('Not expected in the next 12 months.', 'غير متوقع خلال الاثني عشر شهرًا القادمة.', 'N’est pas attendu dans les 12 prochains mois.'),
    frequency: t('Under 5%', 'أقل من 5%', 'Moins de 5 %'),
  },
  {
    level: 2,
    label: t('Unlikely', 'غير مرجّح', 'Peu probable'),
    descriptor: t(
      'Could happen in the next 12 months, but probably will not.',
      'قد يحدث خلال الاثني عشر شهرًا القادمة، لكن الأرجح ألا يحدث.',
      'Pourrait se produire dans les 12 prochains mois, mais ne le fera probablement pas.',
    ),
    frequency: t('5% to 20%', 'من 5% إلى 20%', 'De 5 % à 20 %'),
  },
  {
    level: 3,
    label: t('Possible', 'ممكن', 'Possible'),
    descriptor: t(
      'Might well happen in the next 12 months.',
      'قد يحدث فعلًا خلال الاثني عشر شهرًا القادمة.',
      'Pourrait bien se produire dans les 12 prochains mois.',
    ),
    frequency: t('20% to 50%', 'من 20% إلى 50%', 'De 20 % à 50 %'),
  },
  {
    level: 4,
    label: t('Likely', 'مرجّح', 'Probable'),
    descriptor: t(
      'Will probably happen in the next 12 months.',
      'سيحدث على الأرجح خلال الاثني عشر شهرًا القادمة.',
      'Se produira probablement dans les 12 prochains mois.',
    ),
    frequency: t('50% to 80%', 'من 50% إلى 80%', 'De 50 % à 80 %'),
  },
  {
    level: 5,
    label: t('Almost certain', 'شبه مؤكد', 'Quasi certain'),
    descriptor: t(
      'Is expected to happen in the next 12 months.',
      'يُتوقع حدوثه خلال الاثني عشر شهرًا القادمة.',
      'Devrait se produire dans les 12 prochains mois.',
    ),
    frequency: t('Over 80%', 'أكثر من 80%', 'Plus de 80 %'),
  },
];

// The fifth level is "Severe" in the research. In Arabic «جسيم» stays with
// the major incident, as in the general defaults; in French « Critique » is
// the incident severity, so the level reads « Très grave ».
export const INFOSEC_IMPACT: DefaultLevel[] = [
  {
    level: 1,
    label: t('Negligible', 'ضئيل', 'Négligeable'),
    descriptor: t(
      'No data exposed and no effect on customers; fixed in routine work.',
      'لا انكشاف للبيانات ولا أثر على العملاء، ويُعالج ضمن العمل المعتاد.',
      'Aucune donnée exposée, aucun effet pour les clients, corrigé dans le travail courant.',
    ),
  },
  {
    level: 2,
    label: t('Minor', 'طفيف', 'Mineur'),
    descriptor: t(
      'Internal data exposed, or a service briefly degraded; nothing has to be notified.',
      'انكشاف بيانات داخلية، أو تراجع قصير في إحدى الخدمات، من غير واجب إخطار.',
      'Des données internes exposées, ou un service brièvement dégradé, sans obligation de notification.',
    ),
  },
  {
    level: 3,
    label: t('Moderate', 'ملحوظ', 'Modéré'),
    descriptor: t(
      'Limited personal data exposed, a customer service level missed, or a PCI DSS requirement found not in place that can be fixed before the report.',
      'انكشاف محدود لبيانات شخصية، أو إخلال بمستوى خدمة متفق عليه مع عميل، أو متطلب من PCI DSS وُجد غير مطبَّق ويمكن تصحيحه قبل صدور التقرير.',
      'Des données personnelles exposées de façon limitée, un niveau de service client non tenu, ou une exigence PCI DSS constatée non en place et corrigeable avant le rapport.',
    ),
  },
  {
    level: 4,
    label: t('Major', 'كبير', 'Majeur'),
    descriptor: t(
      'A personal data breach that must be notified, card numbers exposed outside the cardholder data environment, an escalation by a customer bank, or a Non-Compliant result, or Compliant with a legal exception, on the AOC.',
      'خرق بيانات شخصية يلزم الإخطار به، أو انكشاف أرقام بطاقات خارج بيئة بيانات حاملي البطاقات، أو تصعيد من مصرف من عملائنا، أو نتيجة "غير ممتثل" أو "ممتثل مع استثناء قانوني" في شهادة الامتثال.',
      'Une violation de données personnelles à notifier, des numéros de carte exposés hors de l’environnement des données de titulaires de carte, une escalade par une banque cliente, ou un statut non conforme, ou conforme avec exception légale, dans l’AOC.',
    ),
  },
  {
    level: 5,
    label: t('Severe', 'شديد', 'Très grave'),
    descriptor: t(
      'A confirmed compromise of account data, a forensic investigation, card brand fines, the loss of PCI DSS compliance, or a bank contract ended.',
      'اختراق مؤكد لبيانات الحسابات، أو تحقيق جنائي رقمي، أو غرامات من شبكات البطاقات، أو فقدان الامتثال لمعيار PCI DSS، أو إنهاء عقد مع مصرف.',
      'Une compromission avérée de données de compte, une enquête forensique, des pénalités des réseaux de cartes, la perte de la conformité PCI DSS, ou la résiliation d’un contrat bancaire.',
    ),
  },
];

/**
 * The research's one impact scale, read by what is affected: each
 * descriptor is the part of its level that speaks of that domain. Service
 * and customers at levels 1 and 5 are worded from the neighbouring levels.
 * Financial loss and reputation are not in the research: they follow the
 * general defaults (risks/defaults.ts), worded for a company whose
 * customers are banks.
 */
export const INFOSEC_IMPACT_DOMAINS: DefaultDomain[] = [
  {
    position: 1,
    name: t('Data confidentiality and integrity', 'سرية البيانات وسلامتها', 'Confidentialité et intégrité des données'),
    descriptors: [
      t('No data exposed or altered.', 'لم تنكشف أي بيانات ولم تُغيَّر.', 'Aucune donnée exposée ni modifiée.'),
      t('Internal data exposed inside the organization only.', 'انكشاف بيانات داخلية داخل المنشأة فقط.', 'Des données internes exposées, au sein de l’établissement seulement.'),
      t('Limited personal data exposed.', 'انكشاف محدود لبيانات شخصية.', 'Des données personnelles exposées de façon limitée.'),
      t(
        'A personal data breach that must be notified, or card numbers exposed outside the cardholder data environment.',
        'خرق بيانات شخصية يلزم الإخطار به، أو انكشاف أرقام بطاقات خارج بيئة بيانات حاملي البطاقات.',
        'Une violation de données personnelles à notifier, ou des numéros de carte exposés hors de l’environnement des données de titulaires de carte.',
      ),
      t('A confirmed compromise of account data.', 'اختراق مؤكد لبيانات الحسابات.', 'Une compromission avérée de données de compte.'),
    ],
  },
  {
    position: 2,
    name: t('Service availability', 'توافر الخدمة', 'Disponibilité du service'),
    descriptors: [
      t('No noticeable disruption.', 'لا اضطراب ملحوظ.', 'Aucune perturbation notable.'),
      t('A service briefly degraded.', 'تراجع قصير في إحدى الخدمات.', 'Un service brièvement dégradé.'),
      t('A customer service level missed.', 'إخلال بمستوى خدمة متفق عليه مع عميل.', 'Un niveau de service client non tenu.'),
      t(
        'An outage long enough for a customer bank to escalate.',
        'انقطاع يطول حتى يصعّده مصرف من عملائنا.',
        'Une interruption assez longue pour qu’une banque cliente fasse remonter le problème.',
      ),
      t(
        'An outage that puts a bank contract at risk.',
        'انقطاع يهدد استمرار عقد مع مصرف.',
        'Une interruption qui met en péril un contrat bancaire.',
      ),
    ],
  },
  {
    position: 3,
    name: t('Compliance and contracts', 'الامتثال والعقود', 'Conformité et contrats'),
    descriptors: [
      t('Nothing to report and nothing for the assessor.', 'لا شيء يلزم الإبلاغ عنه ولا ما يعني المقيِّم.', 'Rien à déclarer et rien pour l’évaluateur.'),
      t('A minor gap; nothing has to be notified.', 'ثغرة بسيطة في الامتثال من غير واجب إخطار.', 'Un écart mineur, sans obligation de notification.'),
      t(
        'A PCI DSS requirement found not in place that can be fixed before the report.',
        'متطلب من PCI DSS وُجد غير مطبَّق ويمكن تصحيحه قبل صدور التقرير.',
        'Une exigence PCI DSS constatée non en place et corrigeable avant le rapport.',
      ),
      t(
        'A Non-Compliant result, or Compliant with a legal exception, on the AOC, or a duty to notify an authority.',
        'نتيجة "غير ممتثل" أو "ممتثل مع استثناء قانوني" في شهادة الامتثال، أو واجب إخطار جهة رسمية.',
        'Un statut non conforme, ou conforme avec exception légale, dans l’AOC, ou une obligation de notifier une autorité.',
      ),
      t(
        'The loss of PCI DSS compliance, a forensic investigation, or card brand fines.',
        'فقدان الامتثال لمعيار PCI DSS، أو تحقيق جنائي رقمي، أو غرامات من شبكات البطاقات.',
        'La perte de la conformité PCI DSS, une enquête forensique, ou des pénalités des réseaux de cartes.',
      ),
    ],
  },
  {
    position: 4,
    name: t('Customers', 'العملاء', 'Clients'),
    descriptors: [
      t('No customer affected.', 'لم يتأثر أي عميل.', 'Aucun client touché.'),
      t('A customer notices, and no commitment is missed.', 'يلاحظه أحد العملاء من غير إخلال بأي التزام.', 'Un client s’en aperçoit, sans qu’aucun engagement soit manqué.'),
      t('A commitment to a customer missed.', 'إخلال بالتزام تجاه أحد العملاء.', 'Un engagement envers un client non tenu.'),
      t('A customer bank escalates.', 'تصعيد من مصرف من عملائنا.', 'Une banque cliente fait remonter le problème.'),
      t('A customer bank ends its contract.', 'إنهاء مصرف من عملائنا لعقده.', 'Une banque cliente résilie son contrat.'),
    ],
  },
  {
    position: 5,
    name: t('Financial loss', 'الخسارة المالية', 'Perte financière'),
    descriptors: [
      t('A loss absorbed within a team’s budget.', 'خسارة تُستوعب ضمن ميزانية الفريق.', 'Une perte absorbée par le budget d’une équipe.'),
      t(
        'A loss absorbed within a department’s budget.',
        'خسارة تُستوعب ضمن ميزانية الإدارة.',
        'Une perte absorbée par le budget d’un département.',
      ),
      t(
        'A loss that needs the company’s budget to be revised, such as service credits or the cost of an investigation.',
        'خسارة تتطلب مراجعة ميزانية الشركة، مثل تعويضات عن مستوى الخدمة أو تكلفة تحقيق.',
        'Une perte qui oblige à réviser le budget de l’entreprise, comme des pénalités de service ou le coût d’une enquête.',
      ),
      t(
        'A loss that affects the yearly results, such as contractual penalties or the loss of a customer.',
        'خسارة تؤثر في النتائج السنوية، مثل غرامات تعاقدية أو فقدان عميل.',
        'Une perte qui pèse sur les résultats annuels, comme des pénalités contractuelles ou la perte d’un client.',
      ),
      t(
        'A loss that threatens the company’s survival.',
        'خسارة تهدد بقاء الشركة.',
        'Une perte qui menace la pérennité de l’entreprise.',
      ),
    ],
  },
  {
    position: 6,
    name: t('Reputation', 'السمعة', 'Réputation'),
    descriptors: [
      t('Not known outside the team.', 'لا يُعرف خارج الفريق.', 'Inconnu hors de l’équipe.'),
      t(
        'Known inside the company, or to one customer’s contact.',
        'يُعرف داخل الشركة، أو لدى جهة الاتصال عند عميل واحد.',
        'Connu dans l’entreprise, ou de l’interlocuteur d’un seul client.',
      ),
      t(
        'Raised by a customer’s management, or talked about in the industry.',
        'تثيره إدارة أحد العملاء، أو يُتداول في أوساط القطاع.',
        'Soulevé par la direction d’un client, ou commenté dans le secteur.',
      ),
      t(
        'Press coverage, or customer banks losing confidence.',
        'تغطية صحفية، أو تراجع ثقة المصارف من عملائنا.',
        'Couverture par la presse, ou perte de confiance de banques clientes.',
      ),
      t(
        'Lasting loss of the trust of banks, card brands and the public.',
        'فقدان دائم لثقة المصارف وشبكات البطاقات والجمهور.',
        'Perte durable de la confiance des banques, des réseaux de cartes et du public.',
      ),
    ],
  },
];

export const INFOSEC_RISK_CATEGORIES: DefaultCategory[] = [
  { code: 'account_data', name: t('Account data protection', 'حماية بيانات الحسابات', 'Protection des données de compte'), position: 1 },
  { code: 'identity_access', name: t('Identity and access', 'الهوية والصلاحيات', 'Identités et accès'), position: 2 },
  {
    code: 'application_security',
    name: t('Application and software security', 'أمن التطبيقات والبرمجيات', 'Sécurité des applications et des logiciels'),
    position: 3,
  },
  { code: 'infrastructure', name: t('Infrastructure and cloud', 'البنية التحتية والخدمات السحابية', 'Infrastructure et cloud'), position: 4 },
  {
    code: 'third_parties',
    name: t('Third parties and supply chain', 'الأطراف الخارجية وسلسلة التوريد', 'Tiers et chaîne d’approvisionnement'),
    position: 5,
  },
  { code: 'people', name: t('People and insider', 'الأفراد والمخاطر الداخلية', 'Personnel et menace interne'), position: 6 },
  { code: 'resilience', name: t('Operational resilience', 'المرونة التشغيلية', 'Résilience opérationnelle'), position: 7 },
  { code: 'compliance', name: t('Compliance and contractual', 'الامتثال والالتزامات التعاقدية', 'Conformité et obligations contractuelles'), position: 8 },
  { code: 'fraud', name: t('Fraud (loyalty program)', 'الاحتيال (برنامج الولاء)', 'Fraude (programme de fidélité)'), position: 9 },
  { code: 'physical', name: t('Physical', 'الأمن المادي', 'Sécurité physique'), position: 10 },
];

export type StarterRisk = {
  /** Its name among the starter risks: never changed, since it is how a client's loaded risks are remembered. */
  key: string;
  /** A code of `INFOSEC_RISK_CATEGORIES`. */
  categoryCode: string;
  title: Name;
  /** The usual controls, as a starting point for the risk's own. */
  controls: Name;
  /** PCI DSS v4.0.1 requirements the controls answer; none for a business risk. */
  requirements: string[];
};

/**
 * Example risks a client may bring into its register (research 2.3). None
 * is created on its own, and none comes rated: the client rates its own.
 */
export const INFOSEC_STARTER_RISKS: StarterRisk[] = [
  {
    key: 'card_numbers_outside_cde',
    categoryCode: 'account_data',
    title: t(
      'Card numbers stored outside the cardholder data environment (logs, tickets, exports)',
      'تخزين أرقام بطاقات خارج بيئة بيانات حاملي البطاقات (السجلات، التذاكر، الملفات المصدَّرة)',
      'Numéros de carte stockés hors de l’environnement des données de titulaires de carte (journaux, tickets, exports)',
    ),
    controls: t(
      'Data discovery scans, masking, and a procedure for card numbers found where they should not be.',
      'فحوص لاكتشاف البيانات، وحجب أرقام البطاقات، وإجراء لمعالجة أرقام البطاقات التي توجد في غير موضعها.',
      'Analyses de découverte de données, masquage, et procédure pour les numéros de carte trouvés là où ils ne devraient pas être.',
    ),
    requirements: ['3.2', '3.4', '12.10.7'],
  },
  {
    key: 'scope_drift',
    categoryCode: 'account_data',
    title: t(
      'Scope drift: a new data flow or system added without a scope review',
      'اتساع النطاق من غير ضبط: إضافة مسار بيانات أو نظام جديد دون مراجعة النطاق',
      'Dérive du périmètre, avec un nouveau flux de données ou un nouveau système ajouté sans revue du périmètre',
    ),
    controls: t(
      'Scope confirmed every six months, and change management.',
      'تأكيد النطاق كل ستة أشهر، وإدارة التغيير.',
      'Confirmation du périmètre tous les six mois, et gestion des changements.',
    ),
    requirements: ['12.5.2.1', '6.5'],
  },
  {
    key: 'privileged_credential',
    categoryCode: 'identity_access',
    title: t('Compromise of a privileged credential', 'اختراق بيانات دخول ذات صلاحيات عالية', 'Compromission d’un identifiant à privilèges'),
    controls: t(
      'Multi-factor authentication, access reviewed every six months, and privileged access management.',
      'المصادقة المتعددة العوامل، ومراجعة الصلاحيات كل ستة أشهر، وإدارة الوصول ذي الصلاحيات العالية.',
      'Authentification multifacteur, revue des accès tous les six mois, et gestion des accès à privilèges.',
    ),
    requirements: ['7.2.4', '8.4', '8.6'],
  },
  {
    key: 'leaked_secrets',
    categoryCode: 'identity_access',
    title: t(
      'API keys or secrets leaked in code repositories',
      'تسرّب مفاتيح واجهات برمجية أو بيانات سرية في مستودعات الشيفرة',
      'Fuite de clés d’API ou de secrets dans les dépôts de code',
    ),
    controls: t('Secret scanning and key rotation.', 'فحص المستودعات بحثًا عن البيانات السرية، وتدوير المفاتيح.', 'Détection des secrets et rotation des clés.'),
    requirements: ['6.2', '8.6.3'],
  },
  {
    key: 'exploitable_vulnerability',
    categoryCode: 'application_security',
    title: t(
      'Exploitable vulnerability in the loyalty platform or the payment interface',
      'ثغرة قابلة للاستغلال في منصة الولاء أو في واجهة الدفع',
      'Vulnérabilité exploitable dans la plateforme de fidélité ou l’interface de paiement',
    ),
    controls: t(
      'A secure development lifecycle, developer training, and penetration tests.',
      'دورة تطوير آمنة للبرمجيات، وتدريب المطورين، واختبارات الاختراق.',
      'Cycle de développement sécurisé, formation des développeurs, et tests d’intrusion.',
    ),
    requirements: ['6.2.2', '6.3', '11.4'],
  },
  {
    key: 'payment_page_script',
    categoryCode: 'application_security',
    title: t(
      'Malicious script injected in a payment or enrollment page',
      'حقن نص برمجي خبيث في صفحة دفع أو صفحة تسجيل',
      'Script malveillant injecté dans une page de paiement ou d’inscription',
    ),
    controls: t(
      'An inventory of the scripts on payment pages, and tamper detection.',
      'جرد للنصوص البرمجية في صفحات الدفع، وكشف العبث بها.',
      'Inventaire des scripts des pages de paiement, et détection des altérations.',
    ),
    requirements: ['6.4.3', '11.6.1'],
  },
  {
    key: 'cloud_storage',
    categoryCode: 'infrastructure',
    title: t('Misconfigured cloud storage exposing data', 'إعدادات خاطئة للتخزين السحابي تكشف البيانات', 'Stockage cloud mal configuré exposant des données'),
    controls: t('Configuration standards, and regular reviews.', 'معايير للإعدادات، ومراجعات دورية.', 'Standards de configuration, et revues régulières.'),
    requirements: ['1.2', '2.2', '12.4.2'],
  },
  {
    key: 'end_of_life',
    categoryCode: 'infrastructure',
    title: t('Unsupported (end-of-life) components', 'مكوّنات انتهى دعمها', 'Composants en fin de vie, qui ne sont plus maintenus'),
    controls: t('A yearly review of the technologies in use.', 'مراجعة سنوية للتقنيات المستخدمة.', 'Revue annuelle des technologies utilisées.'),
    requirements: ['12.3.4', '6.3.3'],
  },
  {
    key: 'weak_cryptography',
    categoryCode: 'infrastructure',
    title: t('Weak or deprecated cryptography', 'تشفير ضعيف أو متقادم', 'Cryptographie faible ou obsolète'),
    controls: t(
      'A yearly review of the cryptography in use.',
      'مراجعة سنوية لأساليب التشفير المستخدمة.',
      'Revue annuelle de la cryptographie utilisée.',
    ),
    requirements: ['12.3.3', '4.2.1'],
  },
  {
    key: 'provider_breach',
    categoryCode: 'third_parties',
    title: t(
      'A service provider is breached or loses its PCI DSS compliance',
      'اختراق أحد مزوّدي الخدمة أو فقدانه الامتثال لمعيار PCI DSS',
      'Un prestataire de services est compromis ou perd sa conformité PCI DSS',
    ),
    controls: t(
      'Due diligence, a yearly check of each provider’s attestation of compliance, and contract clauses.',
      'العناية الواجبة تجاه المزوّدين، ومراجعة سنوية لشهادة امتثال كل مزوّد، وبنود في العقود.',
      'Vérifications préalables, contrôle annuel de l’attestation de conformité de chaque prestataire, et clauses contractuelles.',
    ),
    requirements: ['12.8.3', '12.8.4'],
  },
  {
    key: 'phishing_cde_staff',
    categoryCode: 'people',
    title: t(
      'Successful phishing of staff with access to the cardholder data environment',
      'نجاح تصيّد احتيالي يستهدف موظفين لهم صلاحية دخول إلى بيئة بيانات حاملي البطاقات',
      'Hameçonnage réussi de personnel ayant accès à l’environnement des données de titulaires de carte',
    ),
    controls: t(
      'Awareness training, phishing simulations, and email controls.',
      'التوعية الأمنية، ومحاكاة التصيّد الاحتيالي، وضوابط البريد الإلكتروني.',
      'Sensibilisation, simulations d’hameçonnage, et contrôles de la messagerie.',
    ),
    requirements: ['12.6.3.1', '5.4.1'],
  },
  {
    key: 'insider_exfiltration',
    categoryCode: 'people',
    title: t('An insider takes data out of the organization', 'تسريب بيانات إلى خارج المنشأة على يد أحد العاملين فيها', 'Une personne en interne fait sortir des données de l’établissement'),
    controls: t(
      'Screening before hiring, least privilege, and logging.',
      'التحقق من خلفية الموظفين قبل التعيين، ومبدأ أقل الصلاحيات، وتسجيل الأحداث.',
      'Vérifications avant l’embauche, moindre privilège, et journalisation.',
    ),
    requirements: ['12.7.1', '7.2', '10.2'],
  },
  {
    key: 'logging_failure',
    categoryCode: 'resilience',
    title: t(
      'Security logging or monitoring fails without anyone noticing',
      'تعطّل تسجيل الأحداث الأمنية أو المراقبة الأمنية دون أن ينتبه أحد',
      'La journalisation ou la surveillance de sécurité tombe en panne sans que personne le remarque',
    ),
    controls: t(
      'Alerts when a critical security control fails.',
      'تنبيهات عند تعطّل ضابط أمني أساسي.',
      'Alertes en cas de défaillance d’un contrôle de sécurité critique.',
    ),
    requirements: ['10.7.2'],
  },
  {
    key: 'undetected_incident',
    categoryCode: 'resilience',
    title: t(
      'An incident is not detected or escalated outside working hours',
      'حادث لا يُكتشف أو لا يُصعَّد خارج ساعات العمل',
      'Un incident n’est pas détecté ou pas remonté en dehors des heures de travail',
    ),
    controls: t(
      'Named responders available around the clock.',
      'مستجيبون محدَّدون بالاسم متاحون على مدار الساعة.',
      'Des intervenants désignés, joignables 24 heures sur 24.',
    ),
    requirements: ['12.10.3'],
  },
  {
    key: 'missed_notification',
    categoryCode: 'compliance',
    title: t(
      'A card brand, acquirer or customer notification deadline is missed',
      'تفويت مهلة إخطار إحدى شبكات البطاقات أو المصرف المحصِّل أو أحد العملاء',
      'Un délai de notification à un réseau de cartes, à un acquéreur ou à un client est dépassé',
    ),
    controls: t(
      'An incident response plan with its contact list, tested every year.',
      'خطة استجابة للحوادث مع قائمة جهات الاتصال، تُختبر كل سنة.',
      'Plan de réponse aux incidents avec sa liste de contacts, testé chaque année.',
    ),
    requirements: ['12.10.1', '12.10.2'],
  },
  {
    key: 'missing_evidence',
    categoryCode: 'compliance',
    title: t(
      'The annual assessment fails because evidence is missing',
      'إخفاق التقييم السنوي بسبب نقص الأدلة',
      'L’évaluation annuelle échoue faute de preuves',
    ),
    controls: t(
      'Quarterly operational reviews, and a calendar of the evidence to collect.',
      'مراجعات تشغيلية كل ثلاثة أشهر، وتقويم للأدلة المطلوب جمعها.',
      'Revues opérationnelles trimestrielles, et calendrier des preuves à réunir.',
    ),
    requirements: ['12.4.2'],
  },
  {
    key: 'loyalty_takeover',
    categoryCode: 'fraud',
    title: t(
      'Loyalty account takeover and theft of points',
      'الاستيلاء على حسابات برنامج الولاء وسرقة النقاط',
      'Prise de contrôle de comptes de fidélité et vol de points',
    ),
    controls: t(
      'Multi-factor authentication for members, and fraud monitoring.',
      'المصادقة المتعددة العوامل للأعضاء، ومراقبة الاحتيال.',
      'Authentification multifacteur pour les membres, et surveillance de la fraude.',
    ),
    requirements: [],
  },
];

// ---------------------------------------------------------------------------
// People: who owns a document, and who reads it or takes a course
// ---------------------------------------------------------------------------

/** The groups of people the research names (2.1, 2.4, 2.5), for the client to match to its own roles. */
export const INFOSEC_GROUPS = {
  all_staff: t('All staff', 'جميع الموظفين', 'Tout le personnel'),
  contractors: t('Contractors', 'المتعاقدون', 'Personnel externe et intérimaires'),
  executive_sponsor: t('Executive sponsor', 'الراعي التنفيذي', 'Sponsor exécutif'),
  executive_team: t('Executive team', 'الفريق التنفيذي', 'Équipe de direction'),
  ciso: t('Information security officer (CISO)', 'مسؤول أمن المعلومات', 'Responsable de la sécurité de l’information (RSSI)'),
  pci_manager: t('PCI compliance manager', 'مدير الامتثال لمعيار PCI', 'Responsable de la conformité PCI'),
  compliance: t('Compliance team', 'فريق الامتثال', 'Équipe conformité'),
  risk_manager: t('Risk and compliance manager', 'مدير المخاطر والامتثال', 'Responsable des risques et de la conformité'),
  risk_owners: t('Risk owners', 'مالكو المخاطر', 'Propriétaires de risques'),
  legal: t('Legal counsel', 'المستشار القانوني', 'Conseil juridique'),
  dpo: t('Data protection officer', 'مسؤول حماية البيانات', 'Délégué à la protection des données'),
  it_ops_lead: t('IT and cloud operations lead', 'رئيس عمليات تقنية المعلومات والخدمات السحابية', 'Responsable de l’exploitation informatique et cloud'),
  it_ops: t('IT operations', 'عمليات تقنية المعلومات', 'Exploitation informatique'),
  security_architect: t('Security architect', 'مهندس معماري للأمن', 'Architecte sécurité'),
  secops_lead: t('Security operations lead', 'رئيس العمليات الأمنية', 'Responsable des opérations de sécurité'),
  secops: t('Security operations', 'العمليات الأمنية', 'Opérations de sécurité'),
  on_call: t('On-call engineers', 'المهندسون المناوبون', 'Ingénieurs d’astreinte'),
  incident_team: t('Incident response team', 'فريق الاستجابة للحوادث', 'Équipe de réponse aux incidents'),
  head_of_engineering: t('Head of engineering', 'رئيس الهندسة', 'Responsable de l’ingénierie'),
  engineering_leads: t('Engineering leads', 'قادة الفرق الهندسية', 'Responsables d’équipes d’ingénierie'),
  developers: t('Developers', 'المطورون', 'Développeurs'),
  qa: t('Quality assurance (QA)', 'ضمان جودة البرمجيات', 'Assurance qualité logicielle (QA)'),
  devops: t('DevOps', 'فريق DevOps', 'DevOps'),
  cde_access: t(
    'Anyone with access to the cardholder data environment',
    'كل من له صلاحية دخول إلى بيئة بيانات حاملي البطاقات',
    'Toute personne ayant accès à l’environnement des données de titulaires de carte',
  ),
  account_data_handlers: t('Staff who handle account data', 'الموظفون الذين يتعاملون مع بيانات الحسابات', 'Personnel qui traite des données de compte'),
  support: t('Customer support', 'دعم العملاء', 'Support client'),
  account_managers: t('Account managers', 'مديرو حسابات العملاء', 'Responsables de comptes clients'),
  communications: t('Communications', 'الاتصال المؤسسي', 'Communication'),
  managers: t('Managers', 'المديرون', 'Responsables d’équipe'),
  hr: t('Human resources', 'الموارد البشرية', 'Ressources humaines'),
  hiring_managers: t('Hiring managers', 'المديرون المسؤولون عن التوظيف', 'Responsables du recrutement'),
  procurement: t('Procurement and vendor management', 'المشتريات وإدارة المورّدين', 'Achats et gestion des fournisseurs'),
  vendor_engagers: t('Managers who engage vendors', 'المديرون الذين يتعاقدون مع مورّدين', 'Responsables qui font appel à des fournisseurs'),
  facilities: t('Facilities', 'إدارة المرافق', 'Services généraux'),
  office_staff: t('Office staff', 'العاملون في المكاتب', 'Personnel des bureaux'),
  reviewers: t('Reviewers and task owners', 'المراجعون ومنفّذو المهام', 'Réviseurs et responsables de tâches'),
} satisfies Record<string, Name>;

export type InfosecGroup = keyof typeof INFOSEC_GROUPS;

// ---------------------------------------------------------------------------
// Policies, procedures and playbooks
// ---------------------------------------------------------------------------

export type StarterDocument = {
  /** The research's number: 1 to 25, and 18a to 18h for the playbooks of the incident response plan. */
  number: string;
  kind: 'document' | 'playbook';
  /** A code of the starting document types (policies/defaults.ts). */
  typeCode: 'policy' | 'procedure';
  title: Name;
  /** Who owns it: the first is the owner, the others share the work. */
  owners: InfosecGroup[];
  /** Who reads and acknowledges it. */
  audience: InfosecGroup[];
  reviewMonths: number;
  /**
   * Staff acknowledge it on publication and again every so many months
   * (PCI DSS 12.6.3: at least once every 12 months).
   */
  reacknowledgeMonths?: number;
  /** When else it is reviewed, besides the cycle. */
  reviewAlso?: Name;
  /** PCI DSS v4.0.1 requirements it answers. */
  requirements: string[];
};

const AFTER_EACH_USE = t(
  'Also reviewed after each use of the plan.',
  'مراجعة إضافية بعد كل تفعيل للخطة.',
  'Revue supplémentaire après chaque déclenchement du plan.',
);

const doc = (
  number: string,
  typeCode: StarterDocument['typeCode'],
  title: Name,
  owners: InfosecGroup[],
  audience: InfosecGroup[],
  reviewMonths: number,
  requirements: string[],
  reviewAlso?: Name,
): StarterDocument => ({
  number,
  kind: 'document',
  typeCode,
  title,
  owners,
  audience,
  reviewMonths,
  requirements,
  ...(reviewAlso ? { reviewAlso } : {}),
});

// A playbook belongs to the incident response plan (18): the same owner,
// read by the incident response team, reviewed with the plan.
const playbook = (letter: string, title: Name, requirements: string[]): StarterDocument => ({
  number: `18${letter}`,
  kind: 'playbook',
  typeCode: 'procedure',
  title,
  owners: ['ciso'],
  audience: ['incident_team'],
  reviewMonths: 12,
  reviewAlso: AFTER_EACH_USE,
  requirements,
});

/**
 * The 25 documents and 8 playbooks of research 2.1, as a list of titles to
 * write: placeholders the client may bring in as drafts, none created on
 * its own. Review cycles are the standard's minimum where it sets one.
 */
const YEARLY_ACKNOWLEDGEMENT = new Set(['1', '4']);

export const INFOSEC_STARTER_DOCUMENTS: StarterDocument[] = ([
  doc('1', 'policy', t('Information Security Policy', 'سياسة أمن المعلومات', 'Politique de sécurité de l’information'), ['ciso'], ['all_staff'], 12, [
    '12.1.1',
    '12.1.2',
    '12.1.3',
    '12.1.4',
    '12.6.3',
  ]),
  doc(
    '2',
    'policy',
    t('PCI DSS Compliance Program Charter', 'ميثاق برنامج الامتثال لمعيار PCI DSS', 'Charte du programme de conformité PCI DSS'),
    ['executive_sponsor', 'pci_manager'],
    ['executive_team', 'ciso', 'compliance'],
    12,
    ['12.4.1'],
  ),
  doc(
    '3',
    'policy',
    t('Information Security Roles and Responsibilities', 'الأدوار والمسؤوليات في أمن المعلومات', 'Rôles et responsabilités en sécurité de l’information'),
    ['ciso'],
    ['managers', 'it_ops', 'developers', 'secops'],
    12,
    ['12.1.3', '12.5.3'],
    t(
      'Also reviewed when the organization changes.',
      'مراجعة إضافية عند تغيّر الهيكل التنظيمي.',
      'Revue supplémentaire lorsque l’établissement change.',
    ),
  ),
  doc(
    '4',
    'policy',
    t('Acceptable Use of End-User Technologies', 'الاستخدام المقبول لتقنيات المستخدم النهائي', 'Utilisation acceptable des technologies des utilisateurs'),
    ['ciso', 'it_ops_lead'],
    ['all_staff'],
    12,
    ['12.2.1', '12.6.3.2'],
  ),
  doc(
    '5',
    'procedure',
    t(
      'Risk Management and Targeted Risk Analysis Procedure',
      'إجراء إدارة المخاطر وتحليل المخاطر الموجَّه',
      'Procédure de gestion des risques et d’analyse de risques ciblée',
    ),
    ['risk_manager'],
    ['risk_owners', 'ciso'],
    12,
    ['12.3.1', '12.3.2'],
  ),
  doc(
    '6',
    'procedure',
    t('PCI DSS Scope Management Procedure', 'إجراء إدارة نطاق PCI DSS', 'Procédure de gestion du périmètre PCI DSS'),
    ['pci_manager'],
    ['ciso', 'it_ops', 'engineering_leads'],
    6,
    ['12.5.1', '12.5.2', '12.5.2.1', '12.5.3'],
  ),
  doc(
    '7',
    'procedure',
    t('Network Security Controls Standard', 'معيار ضوابط أمن الشبكات', 'Standard des contrôles de sécurité réseau'),
    ['it_ops_lead'],
    ['it_ops', 'secops'],
    12,
    ['1.1.1', '1.1.2', '1.2', '1.3', '1.4', '1.5'],
  ),
  doc(
    '8',
    'procedure',
    t('Secure Configuration Standard', 'معيار الإعدادات الآمنة', 'Standard de configuration sécurisée'),
    ['it_ops_lead'],
    ['it_ops', 'developers'],
    12,
    ['2.1.1', '2.2'],
  ),
  doc(
    '9',
    'policy',
    t(
      'Account Data Protection, Retention and Disposal Policy',
      'سياسة حماية بيانات الحسابات وحفظها وإتلافها',
      'Politique de protection, de conservation et de destruction des données de compte',
    ),
    ['ciso'],
    ['account_data_handlers', 'developers', 'support'],
    12,
    ['3.1.1', '3.2', '3.3', '3.4', '12.10.7'],
  ),
  doc(
    '10',
    'procedure',
    t('Cryptography and Key Management Standard', 'معيار التشفير وإدارة المفاتيح', 'Standard de cryptographie et de gestion des clés'),
    ['security_architect'],
    ['it_ops', 'developers'],
    12,
    ['3.6', '3.7', '4.1.1', '4.2', '12.3.3'],
  ),
  doc(
    '11',
    'procedure',
    t(
      'Malware and Phishing Protection Procedure',
      'إجراء الحماية من البرمجيات الخبيثة والتصيّد الاحتيالي',
      'Procédure de protection contre les logiciels malveillants et l’hameçonnage',
    ),
    ['secops_lead'],
    ['it_ops'],
    12,
    ['5.1.1', '5.2', '5.3', '5.4'],
  ),
  doc(
    '12',
    'policy',
    t(
      'Secure Software Development Lifecycle and Change Management Policy',
      'سياسة دورة التطوير الآمن للبرمجيات وإدارة التغيير',
      'Politique de cycle de développement sécurisé et de gestion des changements',
    ),
    ['head_of_engineering'],
    ['developers', 'qa', 'devops'],
    12,
    ['6.1.1', '6.2', '6.3', '6.4', '6.5'],
  ),
  doc(
    '13',
    'procedure',
    t(
      'Vulnerability and Patch Management Procedure',
      'إجراء إدارة الثغرات الأمنية والتحديثات',
      'Procédure de gestion des vulnérabilités et des correctifs',
    ),
    ['secops_lead'],
    ['it_ops', 'developers'],
    12,
    ['6.3', '11.3'],
  ),
  doc(
    '14',
    'policy',
    t(
      'Access Control and Identity Management Policy',
      'سياسة التحكم في الصلاحيات وإدارة الهويات',
      'Politique de contrôle d’accès et de gestion des identités',
    ),
    ['ciso', 'it_ops_lead'],
    ['it_ops', 'managers', 'developers'],
    12,
    ['7.1.1', '7.2', '8.1.1', '8.2', '8.3', '8.4', '8.5', '8.6'],
  ),
  doc(
    '15',
    'procedure',
    t('Physical Security Procedure', 'إجراء الأمن المادي', 'Procédure de sécurité physique'),
    ['facilities', 'it_ops_lead'],
    ['office_staff', 'it_ops'],
    12,
    ['9.1.1', '9.2', '9.3', '9.4', '9.5'],
  ),
  doc(
    '16',
    'procedure',
    t(
      'Logging, Monitoring and Log Review Procedure',
      'إجراء تسجيل الأحداث والمراقبة ومراجعة السجلات',
      'Procédure de journalisation, de surveillance et de revue des journaux',
    ),
    ['secops_lead'],
    ['secops', 'it_ops'],
    12,
    ['10.1.1', '10.2', '10.3', '10.4', '10.5', '10.6', '10.7'],
  ),
  doc(
    '17',
    'procedure',
    t(
      'Security Testing Procedure and Penetration Testing Methodology',
      'إجراء الاختبارات الأمنية ومنهجية اختبار الاختراق',
      'Procédure de tests de sécurité et méthodologie de tests d’intrusion',
    ),
    ['secops_lead'],
    ['secops', 'engineering_leads'],
    12,
    ['11.1.1', '11.3', '11.4', '11.5', '11.6'],
  ),
  doc(
    '18',
    'procedure',
    t('Security Incident Response Plan', 'خطة الاستجابة للحوادث الأمنية', 'Plan de réponse aux incidents de sécurité'),
    ['ciso'],
    ['incident_team', 'managers', 'on_call', 'legal', 'communications'],
    12,
    ['12.10.1', '12.10.2', '12.10.3', '12.10.4', '12.10.5', '12.10.6'],
    AFTER_EACH_USE,
  ),
  playbook(
    'a',
    t(
      'Playbook: suspected account data compromise',
      'دليل الاستجابة: اشتباه في اختراق بيانات الحسابات',
      'Fiche réflexe pour une compromission suspectée de données de compte',
    ),
    ['12.10.1'],
  ),
  playbook(
    'b',
    t(
      'Playbook: card numbers found outside the cardholder data environment',
      'دليل الاستجابة: أرقام بطاقات وُجدت خارج بيئة بيانات حاملي البطاقات',
      'Fiche réflexe pour des numéros de carte trouvés hors de l’environnement des données de titulaires de carte',
    ),
    ['12.10.1', '12.10.7'],
  ),
  playbook(
    'c',
    t(
      'Playbook: phishing and social engineering',
      'دليل الاستجابة: التصيّد الاحتيالي والهندسة الاجتماعية',
      'Fiche réflexe pour l’hameçonnage et l’ingénierie sociale',
    ),
    ['12.10.1'],
  ),
  playbook(
    'd',
    t(
      'Playbook: ransomware and malware',
      'دليل الاستجابة: برمجيات الفدية والبرمجيات الخبيثة',
      'Fiche réflexe pour les rançongiciels et les logiciels malveillants',
    ),
    ['12.10.1'],
  ),
  playbook(
    'e',
    t(
      'Playbook: compromised account or credentials',
      'دليل الاستجابة: اختراق حساب أو بيانات دخول',
      'Fiche réflexe pour un compte ou des identifiants compromis',
    ),
    ['12.10.1'],
  ),
  playbook(
    'f',
    t(
      'Playbook: critical security control failure',
      'دليل الاستجابة: تعطّل ضابط أمني أساسي',
      'Fiche réflexe pour la défaillance d’un contrôle de sécurité critique',
    ),
    ['12.10.1', '10.7.3'],
  ),
  playbook(
    'g',
    t(
      'Playbook: security incident at a third party or service provider',
      'دليل الاستجابة: حادث أمني لدى طرف خارجي أو مزوّد خدمة',
      'Fiche réflexe pour un incident de sécurité chez un tiers ou un prestataire de services',
    ),
    ['12.10.1'],
  ),
  playbook(
    'h',
    t(
      'Playbook: tampering with a payment or e-commerce page',
      'دليل الاستجابة: العبث بصفحة دفع أو صفحة تجارة إلكترونية',
      'Fiche réflexe pour l’altération d’une page de paiement ou de commerce en ligne',
    ),
    ['12.10.1'],
  ),
  doc(
    '19',
    'procedure',
    t(
      'Business Continuity, Backup and Recovery Procedure',
      'إجراء استمرارية الأعمال والنسخ الاحتياطي والاستعادة',
      'Procédure de continuité d’activité, de sauvegarde et de reprise',
    ),
    ['it_ops_lead'],
    ['it_ops', 'incident_team'],
    12,
    ['12.10.1'],
    t('Tested every year.', 'يُختبر كل سنة.', 'Testé chaque année.'),
  ),
  doc(
    '20',
    'procedure',
    t(
      'Third-Party Service Provider Management Procedure',
      'إجراء إدارة مزوّدي الخدمات الخارجيين',
      'Procédure de gestion des prestataires de services tiers',
    ),
    ['procurement', 'compliance'],
    ['procurement', 'vendor_engagers'],
    12,
    ['12.8.1', '12.8.2', '12.8.3', '12.8.4', '12.8.5'],
  ),
  doc(
    '21',
    'procedure',
    t(
      'Customer PCI Responsibilities and Information Requests Procedure',
      'إجراء مسؤوليات PCI تجاه العملاء وطلبات المعلومات',
      'Procédure sur les responsabilités PCI envers les clients et les demandes d’information',
    ),
    ['pci_manager', 'legal'],
    ['account_managers', 'legal', 'compliance'],
    12,
    ['12.9.1', '12.9.2'],
    t(
      'Also reviewed after each attestation of compliance.',
      'مراجعة إضافية بعد كل شهادة امتثال.',
      'Revue supplémentaire après chaque attestation de conformité.',
    ),
  ),
  doc(
    '22',
    'policy',
    t(
      'Security Awareness and Training Program',
      'برنامج التوعية والتدريب في أمن المعلومات',
      'Programme de sensibilisation et de formation à la sécurité',
    ),
    ['ciso', 'hr'],
    ['hr', 'managers'],
    12,
    ['12.6.1', '12.6.2', '12.6.3', '12.6.3.1', '12.6.3.2', '6.2.2', '12.10.4'],
  ),
  doc(
    '23',
    'procedure',
    t('Personnel Screening Procedure', 'إجراء التحقق من خلفية الموظفين', 'Procédure de vérification du personnel avant l’embauche'),
    ['hr'],
    ['hr', 'hiring_managers'],
    12,
    ['12.7.1'],
  ),
  doc(
    '24',
    'procedure',
    t(
      'Technology Lifecycle (End-of-Life) Review Procedure',
      'إجراء مراجعة دورة حياة التقنيات (انتهاء الدعم)',
      'Procédure de revue du cycle de vie des technologies (fin de vie)',
    ),
    ['it_ops_lead'],
    ['it_ops', 'engineering_leads'],
    12,
    ['12.3.4'],
  ),
  doc(
    '25',
    'procedure',
    t(
      'Quarterly PCI Operational Effectiveness Review Procedure',
      'إجراء المراجعة ربع السنوية لفعالية ضوابط PCI التشغيلية',
      'Procédure de revue trimestrielle de l’efficacité opérationnelle PCI',
    ),
    ['pci_manager'],
    ['reviewers'],
    12,
    ['12.4.2', '12.4.2.1'],
    t(
      'The reviews themselves are done every 3 months.',
      'أما المراجعات نفسها فتُجرى كل 3 أشهر.',
      'Les revues elles-mêmes ont lieu tous les 3 mois.',
    ),
  ),
] as StarterDocument[]).map((d) => (YEARLY_ACKNOWLEDGEMENT.has(d.number) ? { ...d, reacknowledgeMonths: 12 } : d));

// ---------------------------------------------------------------------------
// Training
// ---------------------------------------------------------------------------

export type StarterCourse = {
  /** Its name among the starter courses: never changed, since it is how a client's loaded courses are remembered. */
  code: string;
  /** The code the course is given in the client's catalogue. */
  catalogueCode: string;
  name: Name;
  description: Name;
  audience: InfosecGroup[];
  /** When a person first takes it. */
  due: 'at_hire' | 'on_appointment' | 'before_cde_access';
  /** How often it is taken again. */
  renewalMonths: number;
  /** PCI DSS v4.0.1 requirements it answers; none for the privacy course. */
  requirements: string[];
};

/** Research 2.4. Offered to the client's catalogue; none created on its own. */
export const INFOSEC_STARTER_COURSES: StarterCourse[] = [
  {
    code: 'security_awareness',
    catalogueCode: 'SEC-AWARE',
    name: t('Security awareness', 'التوعية بأمن المعلومات', 'Sensibilisation à la sécurité'),
    description: t(
      'The security policy, each person’s part in protecting account data, acceptable use, and how to report an incident.',
      'سياسة أمن المعلومات، ودور كل شخص في حماية بيانات الحسابات، والاستخدام المقبول، وطريقة الإبلاغ عن حادث.',
      'La politique de sécurité, le rôle de chacun dans la protection des données de compte, l’utilisation acceptable, et la façon de signaler un incident.',
    ),
    audience: ['all_staff', 'contractors'],
    due: 'at_hire',
    renewalMonths: 12,
    requirements: ['12.6.1', '12.6.3', '12.6.3.2', '12.1.3'],
  },
  {
    code: 'phishing',
    catalogueCode: 'PHISHING',
    name: t('Phishing and social engineering', 'التصيّد الاحتيالي والهندسة الاجتماعية', 'Hameçonnage et ingénierie sociale'),
    description: t(
      'How to recognize and report phishing and other attempts to trick staff. Those who fail a simulation take the course again.',
      'كيفية تمييز التصيّد الاحتيالي وغيره من محاولات خداع الموظفين والإبلاغ عنها. من يخفق في محاكاة يعيد الدورة.',
      'Reconnaître et signaler l’hameçonnage et les autres tentatives de tromper le personnel. Les personnes qui échouent à une simulation suivent de nouveau la formation.',
    ),
    audience: ['all_staff'],
    due: 'at_hire',
    renewalMonths: 12,
    requirements: ['12.6.3.1'],
  },
  {
    code: 'pci_in_scope',
    catalogueCode: 'PCI-SCOPE',
    name: t('PCI DSS for in-scope staff', 'معيار PCI DSS للموظفين المشمولين بالنطاق', 'PCI DSS pour le personnel dans le périmètre'),
    description: t(
      'The scope, how account data is handled and card numbers are masked, and what to do when a card number is found outside the cardholder data environment.',
      'النطاق، وطريقة التعامل مع بيانات الحسابات وحجب أرقام البطاقات، وما يجب فعله عند وجود رقم بطاقة خارج بيئة بيانات حاملي البطاقات.',
      'Le périmètre, le traitement des données de compte et le masquage des numéros de carte, et la conduite à tenir quand un numéro de carte est trouvé hors de l’environnement des données de titulaires de carte.',
    ),
    audience: ['it_ops', 'developers', 'support', 'cde_access'],
    due: 'before_cde_access',
    renewalMonths: 12,
    requirements: ['12.6.1', '12.10.7'],
  },
  {
    code: 'secure_coding',
    catalogueCode: 'SEC-CODE',
    name: t('Secure coding and software security', 'البرمجة الآمنة وأمن البرمجيات', 'Développement sécurisé et sécurité logicielle'),
    description: t(
      'Secure design and coding in the languages the team uses, and how to use the security testing tools.',
      'التصميم الآمن والبرمجة الآمنة باللغات التي يستخدمها الفريق، وطريقة استخدام أدوات الاختبار الأمني.',
      'Conception et développement sécurisés dans les langages utilisés par l’équipe, et utilisation des outils de test de sécurité.',
    ),
    audience: ['developers', 'qa', 'devops'],
    due: 'at_hire',
    renewalMonths: 12,
    requirements: ['6.2.2'],
  },
  {
    code: 'incident_response',
    catalogueCode: 'IR-TABLETOP',
    name: t(
      'Incident response roles and tabletop exercise',
      'أدوار الاستجابة للحوادث وتمرين المحاكاة المكتبي',
      'Rôles en réponse aux incidents et exercice sur table',
    ),
    description: t(
      'Each person’s part in the incident response plan, practiced on a scenario. How often is set by the organization’s own risk analysis; 12 months is usual.',
      'دور كل شخص في خطة الاستجابة للحوادث، مع التدرّب عليه في سيناريو. تحدّد المنشأة وتيرته في تحليل المخاطر الخاص بها، والمعتاد 12 شهرًا.',
      'Le rôle de chacun dans le plan de réponse aux incidents, mis en pratique sur un scénario. La fréquence est fixée par l’analyse de risques de l’établissement, 12 mois étant l’usage.',
    ),
    audience: ['incident_team', 'on_call', 'ciso', 'legal', 'communications', 'executive_sponsor'],
    due: 'on_appointment',
    renewalMonths: 12,
    requirements: ['12.10.4', '12.10.4.1', '12.10.2'],
  },
  {
    code: 'support_data_handling',
    catalogueCode: 'SUP-DATA',
    name: t(
      'Account data handling for customer support',
      'التعامل مع بيانات الحسابات في دعم العملاء',
      'Traitement des données de compte au support client',
    ),
    description: t(
      'What support may see and ask for, and what to do when a customer sends a card number.',
      'ما يجوز لموظفي الدعم الاطلاع عليه وطلبه، وما يجب فعله عندما يرسل عميل رقم بطاقة.',
      'Ce que le support peut voir et demander, et la conduite à tenir quand un client envoie un numéro de carte.',
    ),
    audience: ['support', 'account_managers'],
    due: 'at_hire',
    renewalMonths: 12,
    requirements: ['12.10.7'],
  },
  {
    code: 'manager_responsibilities',
    catalogueCode: 'MGR-RESP',
    name: t('Manager responsibilities', 'مسؤوليات المديرين', 'Responsabilités des responsables d’équipe'),
    description: t(
      'Access reviews, approvals, and what to do when someone joins or leaves the team.',
      'مراجعة الصلاحيات، والموافقات، وما يجب فعله عند انضمام شخص إلى الفريق أو مغادرته.',
      'Revues des accès, approbations, et conduite à tenir à l’arrivée ou au départ d’une personne de l’équipe.',
    ),
    audience: ['managers'],
    due: 'on_appointment',
    renewalMonths: 12,
    requirements: ['7.2.4', '8.2.5', '12.1.3'],
  },
  {
    code: 'vendor_due_diligence',
    catalogueCode: 'VENDOR-DD',
    name: t('Vendor due diligence', 'العناية الواجبة تجاه المورّدين', 'Vérifications préalables des fournisseurs'),
    description: t(
      'What to check before engaging a service provider, and what to keep as evidence.',
      'ما يجب التحقق منه قبل التعاقد مع مزوّد خدمة، وما يُحفظ دليلًا على ذلك.',
      'Ce qu’il faut vérifier avant de faire appel à un prestataire de services, et ce qu’il faut conserver comme preuve.',
    ),
    audience: ['procurement', 'vendor_engagers'],
    due: 'on_appointment',
    renewalMonths: 24,
    requirements: ['12.8.3'],
  },
  {
    code: 'privacy',
    catalogueCode: 'PRIVACY',
    name: t('Privacy and personal data breach', 'الخصوصية وخرق البيانات الشخصية', 'Vie privée et violation de données personnelles'),
    description: t(
      'What personal data is, how to handle it, and how to report a breach. A short course for all staff; the data protection officer and legal counsel take the full one.',
      'ما البيانات الشخصية، وكيف يُتعامل معها، وكيف يُبلَّغ عن خرقها. دورة قصيرة لجميع الموظفين، أما مسؤول حماية البيانات والمستشار القانوني فيأخذان الدورة الكاملة.',
      'Ce que sont les données personnelles, comment les traiter, et comment signaler une violation. Un cours bref pour tout le personnel, le délégué à la protection des données et le conseil juridique suivant le cours complet.',
    ),
    audience: ['all_staff', 'dpo', 'legal'],
    due: 'at_hire',
    renewalMonths: 12,
    requirements: [],
  },
];
