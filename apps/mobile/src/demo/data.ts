import type { Localized } from '../api/types';

/**
 * The preview's hospital: every person, record and figure here is invented.
 * Days are counted from today, so that it is always current.
 */
export const L = (en: string, ar: string, fr: string): Localized => ({ en, ar, fr });
export const idOf = (kind: number, n: number) => `${String(kind).repeat(8).slice(0, 8)}-0000-4000-8000-${String(n).padStart(12, '0')}`;

const HOUR = 3_600_000;
export const now = Date.now();
export const ago = (hours: number) => new Date(now - hours * HOUR).toISOString();
export const ahead = (hours: number) => new Date(now + hours * HOUR).toISOString();
export const day = (n: number) => new Date(now + n * 24 * HOUR).toISOString().slice(0, 10);

export const people = {
  youssef: { id: idOf(1, 1), name: L('Youssef Darwish', 'يوسف درويش', 'Youssef Darwish') },
  sara: { id: idOf(1, 2), name: L('Sara Haddad', 'سارة حداد', 'Sara Haddad') },
  rami: { id: idOf(1, 3), name: L('Rami Aziz', 'رامي عزيز', 'Rami Aziz') },
  hana: { id: idOf(1, 4), name: L('Dr Hana Saab', 'د. هناء صعب', 'Dr Hana Saab') },
  nadia: { id: idOf(1, 5), name: L('Nadia Khoury', 'نادية خوري', 'Nadia Khoury') },
  tarek: { id: idOf(1, 6), name: L('Tarek Hamdan', 'طارق حمدان', 'Tarek Hamdan') },
  walid: { id: idOf(1, 7), name: L('Walid Fares', 'وليد فارس', 'Walid Fares') },
  layla: { id: idOf(1, 8), name: L('Layla Mansour', 'ليلى منصور', 'Layla Mansour') },
} as const;
export type Who = keyof typeof people;

export const units = {
  main: { id: idOf(2, 1), parentId: null, type: 'facility', code: 'MAIN', name: L('Main Hospital', 'المستشفى الرئيسي', 'Hôpital principal'), active: true },
  er: { id: idOf(2, 2), parentId: idOf(2, 1), type: 'department', code: 'ER', name: L('Emergency', 'الطوارئ', 'Urgences'), active: true },
  nursing: { id: idOf(2, 3), parentId: idOf(2, 1), type: 'department', code: 'NUR', name: L('Nursing', 'التمريض', 'Soins infirmiers'), active: true },
  icu: { id: idOf(2, 4), parentId: idOf(2, 3), type: 'unit', code: 'ICU', name: L('Intensive Care Unit', 'وحدة العناية المركزة', 'Unité de soins intensifs'), active: true },
  ward: { id: idOf(2, 5), parentId: idOf(2, 3), type: 'unit', code: 'MED', name: L('Medical Ward', 'جناح الباطنية', 'Service de médecine'), active: true },
  pharmacy: { id: idOf(2, 6), parentId: idOf(2, 1), type: 'department', code: 'PHA', name: L('Pharmacy', 'الصيدلية', 'Pharmacie'), active: true },
  quality: { id: idOf(2, 7), parentId: idOf(2, 1), type: 'department', code: 'QUA', name: L('Quality Management', 'إدارة الجودة', 'Gestion de la qualité'), active: true },
} as const;
export type UnitKey = keyof typeof units;

export const categories = {
  medication: L('Medication', 'الأدوية', 'Médicaments'),
  fall: L('Fall', 'السقوط', 'Chute'),
  infection: L('Infection', 'العدوى', 'Infection'),
  equipment: L('Equipment and medical devices', 'الأجهزة والمعدات الطبية', 'Équipements et dispositifs médicaux'),
  identification: L('Patient identification', 'تحديد هوية المريض', 'Identification du patient'),
  clinical_care: L('Clinical care', 'الرعاية السريرية', 'Soins et prise en charge clinique'),
  laboratory: L('Laboratory', 'المختبر', 'Laboratoire'),
  facility: L('Facility and environment', 'المرافق والبيئة', 'Locaux et environnement'),
  security: L('Security', 'الأمن', 'Sécurité des personnes et des biens'),
  other: L('Other', 'أخرى', 'Autre'),
};
export type CategoryKey = keyof typeof categories;
export const categoryId = (k: CategoryKey) => idOf(3, Object.keys(categories).indexOf(k) + 1);

export const permissions: Record<'youssef' | 'sara' | 'rami' | 'hana', string> = {
  youssef: 'incidents.report policies.view',
  sara: 'actions.manage incidents.report incidents.view policies.approve policies.view policies.view_all reports.view risks.manage risks.view training.manage training.view',
  rami: 'actions.manage incidents.report incidents.see_reporter incidents.sign_off incidents.triage incidents.view policies.approve policies.manage policies.view policies.view_all reports.manage reports.view risks.approve risks.manage risks.view training.manage training.view',
  hana: 'incidents.report incidents.view incidents.sign_off policies.approve policies.view policies.view_all reports.view risks.approve risks.view training.view',
};
export type Role = keyof typeof permissions;
export const roles: Role[] = ['youssef', 'sara', 'rami', 'hana'];
export const unitOf: Record<Role, UnitKey> = { youssef: 'ward', sara: 'nursing', rami: 'quality', hana: 'main' };

export type SeedEvent = [kind: string, who: Who | null, hoursAgo: number, note?: Localized, to?: string];
export type SeedCase = {
  n: number;
  type: 'incident' | 'near_miss' | 'hazard';
  category: CategoryKey;
  unit: UnitKey;
  owner?: UnitKey;
  assigned?: Who;
  by: Who | null;
  harm: 'none' | 'mild' | 'moderate' | 'severe' | 'death';
  sentinel?: boolean;
  status: string;
  happened: number;
  reported: number;
  triageDue: number;
  closeDue: number;
  text: Localized;
  done?: Localized;
  summary?: Localized;
  photo?: boolean;
  events: SeedEvent[];
  comments?: [Who, number, 'everyone' | 'internal', Localized][];
};

/** Hours: `happened` and `reported` ago, `triageDue` and `closeDue` from now (below zero: passed). */
export const cases: SeedCase[] = [
  {
    n: 47, type: 'incident', category: 'medication', unit: 'icu', owner: 'nursing', assigned: 'nadia', by: 'tarek', harm: 'severe', sentinel: true, status: 'awaiting_sign_off', happened: 330, reported: 328, triageDue: -300, closeDue: 74,
    text: L('A tenfold dose of an anticoagulant was given after the infusion pump was set in the wrong unit. The patient bled and was treated in intensive care.', 'أُعطيت جرعة من مميّع للدم تفوق المطلوبة بعشرة أضعاف بعد ضبط مضخة التسريب على وحدة قياس خاطئة. حدث نزيف وعولج المريض في العناية المركزة.', 'Une dose d’anticoagulant dix fois trop élevée a été administrée après un réglage de la pompe dans la mauvaise unité. Le patient a saigné et a été traité en soins intensifs.'),
    done: L('Infusion stopped, antidote given, physician called to the bedside.', 'أُوقف التسريب وأُعطي الترياق واستُدعي الطبيب إلى جانب السرير.', 'Perfusion arrêtée, antidote administré, médecin appelé au chevet.'),
    summary: L('The pump allowed two units for the same medicine. The drug library now offers one unit only, and a second nurse checks every anticoagulant pump setting.', 'كانت المضخة تسمح بوحدتي قياس للدواء نفسه. أصبحت مكتبة الأدوية تعرض وحدة واحدة فقط، ويتحقق شخص ثانٍ من التمريض من كل ضبط لمميّعات الدم.', 'La pompe acceptait deux unités pour le même médicament. La bibliothèque n’en propose plus qu’une, et une seconde personne vérifie chaque réglage d’anticoagulant.'),
    photo: true,
    events: [['reported', 'tarek', 328], ['triaged', 'rami', 322, undefined, 'triaged'], ['assigned', 'rami', 322], ['status_changed', 'nadia', 300, undefined, 'in_progress'], ['sign_off_requested', 'nadia', 5, undefined, 'awaiting_sign_off']],
    comments: [['nadia', 210, 'internal', L('All pumps on the unit were checked. Two more had the same setting and were corrected.', 'فُحصت جميع المضخات في الوحدة. وُجد الضبط نفسه في مضختين أخريين وتم تصحيحه.', 'Toutes les pompes de l’unité ont été vérifiées. Deux autres avaient le même réglage et ont été corrigées.')]],
  },
  {
    n: 53, type: 'near_miss', category: 'identification', unit: 'er', by: 'layla', harm: 'none', status: 'new', happened: 52, reported: 51, triageDue: -3, closeDue: 600,
    text: L('Two patients with the same family name waited side by side, and the wrong wristband was printed. It was noticed before blood was taken.', 'انتظر مريضان يحملان اسم العائلة نفسه جنبًا إلى جنب، وطُبع سوار التعريف الخطأ. اكتُشف ذلك قبل سحب الدم.', 'Deux patients portant le même nom attendaient côte à côte et le mauvais bracelet a été imprimé. L’erreur a été vue avant la prise de sang.'),
    done: L('Wristband destroyed and printed again after asking for the full name and date of birth.', 'أُتلف السوار وأُعيدت طباعته بعد السؤال عن الاسم الكامل وتاريخ الميلاد.', 'Bracelet détruit puis réimprimé après vérification du nom complet et de la date de naissance.'),
    events: [['reported', 'layla', 51]],
  },
  {
    n: 55, type: 'hazard', category: 'equipment', unit: 'ward', by: 'youssef', harm: 'none', status: 'new', happened: 4, reported: 3, triageDue: 45, closeDue: 710,
    text: L('The call bell in bay 4 does not ring at the nurses’ station.', 'جرس النداء في الجناح الرابع لا يُسمع في محطة التمريض.', 'La sonnette d’appel du box 4 ne sonne pas au poste de soins.'),
    done: L('A hand bell was given to each patient in the bay.', 'أُعطي كل مريض في الجناح جرسًا يدويًا.', 'Une clochette a été remise à chaque patient du box.'),
    photo: true,
    events: [['reported', 'youssef', 3]],
  },
  {
    n: 49, type: 'incident', category: 'fall', unit: 'ward', owner: 'nursing', assigned: 'sara', by: 'youssef', harm: 'moderate', status: 'in_progress', happened: 200, reported: 199, triageDue: -160, closeDue: 30,
    text: L('A patient got out of bed alone at night to reach the bathroom and fell. The bed alarm was off. An X-ray showed a wrist fracture.', 'غادر مريض سريره وحده ليلًا للوصول إلى الحمّام فسقط. كان إنذار السرير مطفأً. أظهرت صورة الأشعة كسرًا في الرسغ.', 'Un patient s’est levé seul la nuit pour aller aux toilettes et a chuté. L’alarme du lit était éteinte. La radiographie montre une fracture du poignet.'),
    done: L('Patient helped back to bed, physician informed, alarm switched on.', 'أُعيد المريض إلى سريره وأُبلغ الطبيب وشُغّل الإنذار.', 'Patient réinstallé, médecin prévenu, alarme activée.'),
    events: [['reported', 'youssef', 199], ['triaged', 'rami', 180, undefined, 'triaged'], ['assigned', 'rami', 180], ['status_changed', 'sara', 150, undefined, 'in_progress']],
    comments: [['sara', 120, 'everyone', L('Thank you for reporting this. We are checking the alarms on every bed this week.', 'شكرًا على الإبلاغ. نفحص إنذارات جميع الأسرّة هذا الأسبوع.', 'Merci pour ce signalement. Nous vérifions les alarmes de tous les lits cette semaine.')]],
  },
  {
    n: 51, type: 'near_miss', category: 'medication', unit: 'pharmacy', owner: 'pharmacy', assigned: 'walid', by: 'walid', harm: 'none', status: 'triaged', happened: 98, reported: 96, triageDue: -40, closeDue: 500,
    text: L('The higher strength of the same medicine was found in the lower-strength bin during the ward cupboard check.', 'وُجد التركيز الأعلى من الدواء نفسه في درج التركيز الأقل أثناء فحص خزانة الجناح.', 'Le dosage le plus fort du même médicament a été trouvé dans le bac du dosage faible lors du contrôle de l’armoire.'),
    events: [['reported', 'walid', 96], ['triaged', 'rami', 80, undefined, 'triaged'], ['assigned', 'rami', 80]],
  },
  {
    n: 44, type: 'incident', category: 'clinical_care', unit: 'er', owner: 'er', assigned: 'layla', by: null, harm: 'moderate', status: 'in_progress', happened: 800, reported: 796, triageDue: -700, closeDue: -52,
    text: L('Antibiotics for a patient with suspected sepsis were given three hours after arrival instead of within the first hour.', 'أُعطيت المضادات الحيوية لمريض يُشتبه بإصابته بتعفّن الدم بعد ثلاث ساعات من وصوله بدلًا من الساعة الأولى.', 'Les antibiotiques d’un patient suspect de sepsis ont été administrés trois heures après son arrivée au lieu de la première heure.'),
    events: [['reported', null, 796], ['triaged', 'rami', 770, undefined, 'triaged'], ['assigned', 'rami', 770], ['status_changed', 'layla', 700, undefined, 'in_progress']],
  },
  {
    n: 52, type: 'incident', category: 'laboratory', unit: 'icu', owner: 'nursing', assigned: 'sara', by: 'tarek', harm: 'mild', status: 'triaged', happened: 76, reported: 75, triageDue: -20, closeDue: 380,
    text: L('A blood sample was sent without a label and had to be taken again.', 'أُرسلت عينة دم دون ملصق واضطر الفريق إلى سحبها مرة أخرى.', 'Un prélèvement sanguin a été envoyé sans étiquette et a dû être refait.'),
    events: [['reported', 'tarek', 75], ['triaged', 'rami', 50, undefined, 'triaged'], ['assigned', 'rami', 50]],
  },
  {
    n: 54, type: 'incident', category: 'security', unit: 'er', by: null, harm: 'mild', status: 'new', happened: 20, reported: 18, triageDue: 30, closeDue: 690,
    text: L('A visitor pushed a member of staff at the triage desk during a long wait.', 'دفع أحد الزوار موظفًا عند مكتب الفرز خلال انتظار طويل.', 'Un visiteur a bousculé un membre du personnel au bureau de tri pendant une longue attente.'),
    done: L('Security was called and the visitor left the area.', 'استُدعي الأمن وغادر الزائر المكان.', 'La sécurité a été appelée et le visiteur a quitté les lieux.'),
    events: [['reported', null, 18]],
  },
  {
    n: 41, type: 'incident', category: 'equipment', unit: 'ward', owner: 'nursing', assigned: 'sara', by: 'youssef', harm: 'mild', status: 'closed', happened: 1100, reported: 1099, triageDue: -1050, closeDue: -400,
    text: L('An infusion pump stopped without an alarm, and a dose was two hours late.', 'توقفت مضخة تسريب دون إنذار وتأخرت جرعة ساعتين.', 'Une pompe à perfusion s’est arrêtée sans alarme et une dose a eu deux heures de retard.'),
    summary: L('The battery was worn out. Pump batteries are now replaced every 18 months, and each pump carries the date.', 'كانت البطارية تالفة. تُستبدل بطاريات المضخات الآن كل 18 شهرًا ويُكتب التاريخ على كل مضخة.', 'La batterie était usée. Les batteries sont désormais remplacées tous les 18 mois et chaque pompe porte la date.'),
    events: [['reported', 'youssef', 1099], ['triaged', 'rami', 1080, undefined, 'triaged'], ['assigned', 'rami', 1080], ['status_changed', 'sara', 1000, undefined, 'in_progress'], ['closed', 'sara', 520, undefined, 'closed']],
  },
  {
    n: 38, type: 'hazard', category: 'facility', unit: 'main', owner: 'quality', assigned: 'rami', by: 'layla', harm: 'none', status: 'closed', happened: 1500, reported: 1499, triageDue: -1450, closeDue: -800,
    text: L('Water leaks onto the floor by the main lifts when it rains.', 'تتسرب المياه إلى الأرض قرب المصاعد الرئيسية عند هطول المطر.', 'De l’eau s’infiltre près des ascenseurs principaux quand il pleut.'),
    summary: L('The roof seal was repaired and checked after two days of rain.', 'أُصلح عزل السطح وفُحص بعد يومين من المطر.', 'Le joint du toit a été réparé et contrôlé après deux jours de pluie.'),
    events: [['reported', 'layla', 1499], ['triaged', 'rami', 1490, undefined, 'triaged'], ['closed', 'rami', 900, undefined, 'closed']],
  },
];

const sections = [
  { key: 'purpose', name: L('Purpose', 'الغرض', 'Objet'), required: true },
  { key: 'when', name: L('When to do it', 'متى تُطبَّق', 'Quand l’appliquer'), required: true },
  { key: 'steps', name: L('What to do', 'الخطوات', 'Marche à suivre'), required: true },
  { key: 'responsibilities', name: L('Responsibilities', 'المسؤوليات', 'Responsabilités'), required: true },
];
export type SeedDocument = {
  n: number; number: string; title: Localized; type: Localized; version: number; effective: number; category: Localized;
  text: Record<string, Localized>; before?: Record<string, Localized>; change?: Localized;
  /** Who still has to acknowledge it, and in how many days. */
  ack?: Partial<Record<Role, number>>; approval?: Partial<Record<Role, 'review' | 'approve'>>;
};
const policy = L('Policy', 'سياسة', 'Politique');
const procedure = L('Procedure', 'إجراء', 'Procédure');
export const documentSections = sections;
export const documents: SeedDocument[] = [
  {
    n: 1, number: 'PRC-NUR-014', title: L('Preventing patient falls', 'الوقاية من سقوط المرضى', 'Prévention des chutes'), type: procedure, category: L('Patient care', 'رعاية المرضى', 'Soins aux patients'), version: 3, effective: -6, ack: { youssef: 4, sara: 4 },
    text: {
      purpose: L('Most falls happen at night, on the way to the bathroom. This procedure makes sure that each patient’s risk is known and that something is done about it.', 'تحدث معظم حالات السقوط ليلًا في الطريق إلى الحمّام. يضمن هذا الإجراء معرفة درجة الخطر لدى كل مريض واتخاذ ما يلزم.', 'La plupart des chutes surviennent la nuit, en allant aux toilettes. Cette procédure garantit que le risque de chaque patient est connu et traité.'),
      when: L('- On admission\n- After any change in condition or medicine\n- After a fall\n- At the start of each night shift', '- عند الدخول\n- بعد أي تغيّر في الحالة أو الدواء\n- بعد أي سقوط\n- في بداية كل مناوبة ليلية', '- À l’admission\n- Après tout changement d’état ou de traitement\n- Après une chute\n- Au début de chaque garde de nuit'),
      steps: L('1. Score the risk of falling and write it in the record.\n2. Place the bed at its lowest height, with the call bell within reach.\n3. Switch the bed alarm on for every patient at **high risk**, and test it.\n4. Offer help to the bathroom before the lights go down, and again at 2 AM.\n5. Report every fall in Trustline, even without injury.', '1. قيّم خطر السقوط وسجّله في الملف.\n2. اضبط السرير على أدنى ارتفاع وضع جرس النداء في متناول اليد.\n3. شغّل إنذار السرير لكل مريض **عالي الخطورة** واختبره.\n4. اعرض المساعدة للوصول إلى الحمّام قبل إطفاء الأنوار ومرة أخرى عند الساعة 2 ليلًا.\n5. أبلغ عن كل سقوط في Trustline حتى دون إصابة.', '1. Évaluer le risque de chute et l’inscrire au dossier.\n2. Mettre le lit au plus bas, la sonnette à portée de main.\n3. Activer l’alarme de lit pour chaque patient à **haut risque** et la tester.\n4. Proposer une aide pour aller aux toilettes avant l’extinction des lumières, puis à 2 h.\n5. Signaler chaque chute dans Trustline, même sans blessure.'),
      responsibilities: L('- **Every nurse** scores the risk and acts on it.\n- **The nurse in charge** checks the alarms at the start of the night.\n- **The director of nursing** reviews the falls each month.', '- **كل فرد في التمريض** يقيّم الخطر ويتخذ اللازم.\n- **مسؤول المناوبة** يتحقق من الإنذارات في بداية الليل.\n- **إدارة التمريض** تراجع حالات السقوط شهريًا.', '- **Chaque infirmier** évalue le risque et agit.\n- **Le responsable de garde** vérifie les alarmes au début de la nuit.\n- **La direction des soins** examine les chutes chaque mois.'),
    },
  },
  {
    n: 2, number: 'POL-SAF-002', title: L('Hand hygiene', 'نظافة اليدين', 'Hygiène des mains'), type: policy, category: L('Infection control', 'مكافحة العدوى', 'Prévention des infections'), version: 5, effective: -90, ack: { rami: 9, youssef: 11, hana: 12 },
    text: {
      purpose: L('Clean hands are the simplest way to stop an infection from passing between patients.', 'نظافة اليدين أبسط وسيلة لمنع انتقال العدوى بين المرضى.', 'Des mains propres sont le moyen le plus simple d’éviter la transmission d’une infection.'),
      when: L('- Before touching a patient\n- Before a clean procedure\n- After contact with body fluids\n- After touching a patient\n- After touching the patient’s surroundings', '- قبل لمس المريض\n- قبل أي إجراء نظيف\n- بعد التعرض لسوائل الجسم\n- بعد لمس المريض\n- بعد لمس محيط المريض', '- Avant de toucher un patient\n- Avant un geste propre\n- Après un contact avec des liquides biologiques\n- Après avoir touché un patient\n- Après avoir touché son environnement'),
      steps: L('1. Rub with alcohol gel for 20 to 30 seconds.\n2. Wash with soap for 40 to 60 seconds when hands are visibly dirty.\n3. Take off rings and watches before clinical work.', '1. افرك اليدين بالمعقّم الكحولي من 20 إلى 30 ثانية.\n2. اغسلهما بالصابون من 40 إلى 60 ثانية إذا كان الاتساخ ظاهرًا.\n3. انزع الخواتم والساعات قبل العمل السريري.', '1. Friction au gel hydroalcoolique pendant 20 à 30 secondes.\n2. Lavage au savon de 40 à 60 secondes si les mains sont visiblement sales.\n3. Retirer bagues et montres avant les soins.'),
      responsibilities: L('- **Everyone** who enters a patient area.\n- **Department heads** act on the monthly checks.', '- **كل من** يدخل مناطق المرضى.\n- **رؤساء الأقسام** يتابعون نتائج الفحص الشهري.', '- **Toute personne** entrant dans une zone de soins.\n- **Les chefs de service** agissent selon les contrôles mensuels.'),
    },
  },
  {
    n: 3, number: 'PRC-PHA-008', title: L('High-alert medicines: independent double check', 'الأدوية عالية الخطورة: التحقق المزدوج المستقل', 'Médicaments à haut risque : double contrôle indépendant'), type: procedure, category: L('Medication safety', 'سلامة الأدوية', 'Sécurité des médicaments'), version: 4, effective: -200, approval: { hana: 'approve', sara: 'review' },
    change: L('Adds the pump setting to the double check, after a serious incident in intensive care.', 'يضيف ضبط المضخة إلى التحقق المزدوج بعد حادث خطير في العناية المركزة.', 'Ajoute le réglage de la pompe au double contrôle, après un incident grave en soins intensifs.'),
    before: {
      steps: L('1. Two nurses check the medicine, the dose and the patient, each on their own.\n2. Both sign the record before the medicine is given.', '1. يتحقق شخصان من التمريض من الدواء والجرعة والمريض، كلٌّ على حدة.\n2. يوقّع كلاهما على السجل قبل إعطاء الدواء.', '1. Deux infirmiers vérifient séparément le médicament, la dose et le patient.\n2. Tous deux signent le dossier avant l’administration.'),
    },
    text: {
      purpose: L('Some medicines cause serious harm when a mistake is made. A second person, working alone, finds most of these mistakes.', 'قد تسبب بعض الأدوية ضررًا شديدًا عند حدوث خطأ. يكتشف شخص ثانٍ يعمل بشكل مستقل معظم هذه الأخطاء.', 'Certains médicaments causent un préjudice grave en cas d’erreur. Une seconde personne, travaillant seule, repère la plupart de ces erreurs.'),
      when: L('- Anticoagulants\n- Insulin\n- Concentrated electrolytes\n- Opioids by infusion', '- مميّعات الدم\n- الإنسولين\n- المحاليل الإلكتروليتية المركّزة\n- المسكّنات الأفيونية بالتسريب', '- Anticoagulants\n- Insuline\n- Électrolytes concentrés\n- Opioïdes en perfusion'),
      steps: L('1. Two nurses check the medicine, the dose and the patient, each on their own.\n2. The second nurse reads the pump aloud: medicine, unit and rate.\n3. Both sign the record before the medicine is given.', '1. يتحقق شخصان من التمريض من الدواء والجرعة والمريض، كلٌّ على حدة.\n2. يقرأ الشخص الثاني بيانات المضخة بصوت عالٍ: الدواء ووحدة القياس والسرعة.\n3. يوقّع كلاهما على السجل قبل إعطاء الدواء.', '1. Deux infirmiers vérifient séparément le médicament, la dose et le patient.\n2. Le second lit la pompe à voix haute : médicament, unité et débit.\n3. Tous deux signent le dossier avant l’administration.'),
      responsibilities: L('- **Both nurses** answer for the check.\n- **The pharmacy** keeps the list of high-alert medicines.', '- **كلا الشخصين** مسؤول عن التحقق.\n- **الصيدلية** تحدّث قائمة الأدوية عالية الخطورة.', '- **Les deux infirmiers** répondent du contrôle.\n- **La pharmacie** tient la liste des médicaments à haut risque.'),
    },
  },
  {
    n: 4, number: 'POL-GOV-001', title: L('Reporting incidents without blame', 'الإبلاغ عن الحوادث دون لوم', 'Signaler sans culpabiliser'), type: policy, category: L('Governance', 'الحوكمة', 'Gouvernance'), version: 2, effective: -320,
    text: {
      purpose: L('People report when they trust what happens next. This policy says what they can expect.', 'يبلّغ الناس عندما يثقون بما سيحدث بعد ذلك. توضح هذه السياسة ما يمكنهم توقعه.', 'On signale quand on a confiance dans la suite. Cette politique dit à quoi s’attendre.'),
      when: L('- Something went wrong\n- Something almost went wrong\n- Something could go wrong', '- حدث خطأ ما\n- كاد خطأ أن يحدث\n- قد يحدث خطأ', '- Un problème est survenu\n- Un problème a été évité de peu\n- Un problème pourrait survenir'),
      steps: L('1. Make the patient safe.\n2. Report the same day.\n3. Read what was done about it.', '1. أمّن سلامة المريض أولًا.\n2. أبلغ في اليوم نفسه.\n3. اطّلع على ما تم اتخاذه.', '1. Mettre le patient en sécurité.\n2. Signaler le jour même.\n3. Lire ce qui a été fait.'),
      responsibilities: L('- **Everyone** reports.\n- **The quality team** answers every report.', '- **الجميع** يبلّغ.\n- **فريق الجودة** يرد على كل بلاغ.', '- **Tout le monde** signale.\n- **L’équipe qualité** répond à chaque signalement.'),
    },
  },
];

export type SeedCourse = {
  n: number; code: string; name: Localized; about: Localized; delivery: 'online' | 'classroom'; minutes: number;
  content: [Localized, Localized][];
  quiz?: { prompt: Localized; options: Localized[]; right: number[] }[];
  /** Days to the due day per role; `done`: completed that many days ago. */
  due: Partial<Record<Role, number | { done: number }>>;
};
export const courses: SeedCourse[] = [
  {
    n: 1, code: 'MED-SAFE', name: L('Safe use of infusion pumps', 'الاستخدام الآمن لمضخات التسريب', 'Utilisation sûre des pompes à perfusion'), about: L('Five minutes that prevent the most common pump mistakes.', 'خمس دقائق تمنع أكثر أخطاء المضخات شيوعًا.', 'Cinq minutes pour éviter les erreurs de pompe les plus courantes.'), delivery: 'online', minutes: 5, due: { youssef: 2, sara: { done: 3 } },
    content: [
      [L('Check the unit first', 'تحقق من وحدة القياس أولًا', 'Vérifier d’abord l’unité'), L('The same number means a very different dose in another unit. Read the unit on the prescription, then on the pump, before you look at the rate.', 'الرقم نفسه يعني جرعة مختلفة تمامًا بوحدة أخرى. اقرأ الوحدة في الوصفة ثم على المضخة قبل النظر إلى السرعة.', 'Le même chiffre donne une dose très différente dans une autre unité. Lisez l’unité sur la prescription, puis sur la pompe, avant le débit.')],
      [L('Never silence an alarm twice', 'لا تُسكت الإنذار مرتين', 'Ne jamais couper deux fois une alarme'), L('- First alarm: go to the patient, then to the pump.\n- Second alarm: change the pump and send the first one for checking.', '- الإنذار الأول: توجّه إلى المريض ثم إلى المضخة.\n- الإنذار الثاني: استبدل المضخة وأرسل الأولى للفحص.', '- Première alarme : voir le patient, puis la pompe.\n- Deuxième alarme : changer la pompe et envoyer la première au contrôle.')],
      [L('Hand over the pump, not only the patient', 'سلّم المضخة لا المريض فقط', 'Transmettre la pompe, pas seulement le patient'), L('At every handover, both nurses read the medicine, the unit, the rate and the time left.', 'عند كل تسليم، يقرأ الطرفان الدواء ووحدة القياس والسرعة والوقت المتبقي.', 'À chaque relève, les deux soignants lisent le médicament, l’unité, le débit et le temps restant.')],
    ],
    quiz: [
      { prompt: L('What do you read first on the pump?', 'ما أول ما تقرؤه على المضخة؟', 'Que lisez-vous en premier sur la pompe ?'), options: [L('The rate', 'السرعة', 'Le débit'), L('The unit', 'وحدة القياس', 'L’unité'), L('The time left', 'الوقت المتبقي', 'Le temps restant')], right: [1] },
      { prompt: L('The alarm sounds for the second time. What do you do?', 'انطلق الإنذار للمرة الثانية. ماذا تفعل؟', 'L’alarme sonne pour la deuxième fois. Que faites-vous ?'), options: [L('Silence it and carry on', 'أُسكته وأتابع', 'Je la coupe et je continue'), L('Change the pump', 'أستبدل المضخة', 'Je change la pompe'), L('Lower the rate', 'أخفّض السرعة', 'Je baisse le débit')], right: [1] },
      { prompt: L('What do you read together at handover?', 'ما الذي يُقرأ معًا عند التسليم؟', 'Que lit-on ensemble à la relève ?'), options: [L('The medicine', 'الدواء', 'Le médicament'), L('The unit and the rate', 'وحدة القياس والسرعة', 'L’unité et le débit'), L('The colour of the pump', 'لون المضخة', 'La couleur de la pompe')], right: [0, 1] },
    ],
  },
  {
    n: 2, code: 'FIRE-SAFE', name: L('Fire safety', 'السلامة من الحرائق', 'Sécurité incendie'), about: L('A yearly session with a real extinguisher.', 'جلسة سنوية مع مطفأة حقيقية.', 'Une séance annuelle avec un véritable extincteur.'), delivery: 'classroom', minutes: 45, due: { youssef: 6, sara: 20, rami: -2, hana: 15 },
    content: [[L('What you will practise', 'ما ستتدرب عليه', 'Ce que vous pratiquerez'), L('- Raising the alarm\n- Moving a patient on a sheet\n- Using an extinguisher', '- إطلاق الإنذار\n- نقل مريض على ملاءة\n- استخدام المطفأة', '- Donner l’alarme\n- Déplacer un patient sur un drap\n- Utiliser un extincteur')]],
  },
  {
    n: 3, code: 'HAND-HYG', name: L('Hand hygiene', 'نظافة اليدين', 'Hygiène des mains'), about: L('The five moments, and how to do each one well.', 'اللحظات الخمس وكيفية تطبيقها جيدًا.', 'Les cinq moments, et comment bien faire.'), delivery: 'online', minutes: 10, due: { youssef: { done: 40 }, sara: { done: 60 }, rami: { done: 25 } },
    content: [[L('The five moments', 'اللحظات الخمس', 'Les cinq moments'), L('Before touching a patient, before a clean procedure, after body fluids, after touching a patient, after touching what is around them.', 'قبل لمس المريض، وقبل أي إجراء نظيف، وبعد التعرض لسوائل الجسم، وبعد لمس المريض، وبعد لمس محيطه.', 'Avant de toucher un patient, avant un geste propre, après un contact avec des liquides biologiques, après avoir touché un patient, après avoir touché son environnement.')]],
  },
];

export type SeedAction = { n: number; title: Localized; about: Localized; owner: Who; unit: UnitKey; due: number; status: 'open' | 'in_progress' | 'completed' | 'verified'; strength: 'stronger' | 'intermediate' | 'weaker'; from: { type: 'incident' | 'risk'; n: number }; note?: Localized; checkBy?: Role; required?: boolean };
export const actions: SeedAction[] = [
  { n: 31, title: L('Test every bed alarm and tag the ones that fail', 'اختبار جميع إنذارات الأسرّة ووضع علامة على المعطّل منها', 'Tester chaque alarme de lit et étiqueter celles en panne'), about: L('All 48 beds of the medical ward, on both shifts.', 'جميع أسرّة جناح الباطنية وعددها 48، في المناوبتين.', 'Les 48 lits du service de médecine, sur les deux gardes.'), owner: 'sara', unit: 'ward', due: 1, status: 'in_progress', strength: 'intermediate', from: { type: 'incident', n: 49 } },
  { n: 29, title: L('Fit a night light on the way to each bathroom', 'تركيب إضاءة ليلية على طريق كل حمّام', 'Poser une veilleuse sur le trajet de chaque salle de bains'), about: L('Lights with a motion sensor, so that nobody has to look for a switch.', 'إضاءة بمستشعر حركة حتى لا يبحث أحد عن مفتاح.', 'Éclairage à détecteur de mouvement, pour ne pas chercher l’interrupteur.'), owner: 'sara', unit: 'ward', due: -4, status: 'open', strength: 'stronger', from: { type: 'risk', n: 1 } },
  { n: 33, title: L('Show new colleagues how to test a bed alarm', 'تعليم الزملاء الجدد كيفية اختبار إنذار السرير', 'Montrer aux nouveaux collègues comment tester une alarme de lit'), about: L('Ten minutes at the start of their first night shift.', 'عشر دقائق في بداية أول مناوبة ليلية لهم.', 'Dix minutes au début de leur première garde de nuit.'), owner: 'youssef', unit: 'ward', due: 5, status: 'open', strength: 'weaker', from: { type: 'incident', n: 49 } },
  { n: 26, title: L('Offer one unit only in the pump’s drug library', 'عرض وحدة قياس واحدة فقط في مكتبة أدوية المضخة', 'Ne proposer qu’une unité dans la bibliothèque de la pompe'), about: L('The change was loaded onto every pump in intensive care.', 'حُمّل التعديل على جميع مضخات العناية المركزة.', 'La modification a été chargée sur toutes les pompes des soins intensifs.'), owner: 'walid', unit: 'icu', due: -8, status: 'completed', strength: 'stronger', from: { type: 'incident', n: 47 }, note: L('Loaded on 22 pumps. Tried on 5 of them: the second unit can no longer be chosen.', 'حُمّل على 22 مضخة. جُرّب على 5 منها: لم يعد اختيار الوحدة الثانية ممكنًا.', 'Chargé sur 22 pompes. Essai sur 5 : la seconde unité ne peut plus être choisie.'), checkBy: 'rami', required: true },
  { n: 30, title: L('Store look-alike medicines on separate shelves', 'تخزين الأدوية المتشابهة على رفوف منفصلة', 'Ranger les médicaments semblables sur des étagères séparées'), about: L('Start with the anticoagulants.', 'البدء بمميّعات الدم.', 'Commencer par les anticoagulants.'), owner: 'walid', unit: 'pharmacy', due: 9, status: 'in_progress', strength: 'intermediate', from: { type: 'risk', n: 2 } },
];

type R = [likelihood: number, impact: number];
export type SeedRisk = { n: number; title: Localized; cause: Localized; event: Localized; consequence: Localized; owner: Who; unit: UnitKey | null; inherent: R; current: R; target: R; review: number; standing: string; controls: Localized[] };
export const risks: SeedRisk[] = [
  { n: 1, title: L('Falls of older patients at night', 'سقوط المرضى المسنّين ليلًا', 'Chutes des patients âgés la nuit'), cause: L('Patients get up alone in the dark, and bed alarms are not always on.', 'ينهض المرضى وحدهم في الظلام، ولا تكون إنذارات الأسرّة مشغّلة دائمًا.', 'Des patients se lèvent seuls dans le noir et les alarmes de lit ne sont pas toujours activées.'), event: L('An older patient falls between the bed and the bathroom.', 'يسقط مريض مسنّ بين السرير والحمّام.', 'Un patient âgé chute entre le lit et la salle de bains.'), consequence: L('A fracture, a longer stay, and loss of independence.', 'كسر وإقامة أطول وفقدان الاستقلالية.', 'Une fracture, un séjour prolongé et une perte d’autonomie.'), owner: 'sara', unit: 'ward', inherent: [4, 4], current: [3, 4], target: [2, 3], review: 24, standing: 'above_treated', controls: [L('Risk of falling scored on admission', 'تقييم خطر السقوط عند الدخول', 'Risque de chute évalué à l’admission'), L('Bed alarms for patients at high risk', 'إنذارات الأسرّة للمرضى عالي الخطورة', 'Alarmes de lit pour les patients à haut risque')] },
  { n: 2, title: L('Look-alike medicines stored side by side', 'تخزين أدوية متشابهة الشكل جنبًا إلى جنب', 'Médicaments d’aspect semblable rangés côte à côte'), cause: L('Boxes of different strengths look the same.', 'تتشابه علب التركيزات المختلفة.', 'Les boîtes de dosages différents se ressemblent.'), event: L('The wrong strength is taken from the shelf.', 'يؤخذ التركيز الخطأ من الرف.', 'Le mauvais dosage est pris sur l’étagère.'), consequence: L('A patient receives too much or too little of a medicine.', 'يتلقى المريض جرعة زائدة أو ناقصة.', 'Un patient reçoit une dose trop forte ou trop faible.'), owner: 'walid', unit: 'pharmacy', inherent: [4, 5], current: [2, 5], target: [1, 5], review: 60, standing: 'above_treated', controls: [L('Independent double check of high-alert medicines', 'التحقق المزدوج المستقل للأدوية عالية الخطورة', 'Double contrôle indépendant des médicaments à haut risque')] },
  { n: 3, title: L('Backup generator not tested under load', 'عدم اختبار المولّد الاحتياطي تحت الحمل', 'Groupe électrogène de secours non testé en charge'), cause: L('The yearly test was postponed twice.', 'أُجّل الاختبار السنوي مرتين.', 'Le test annuel a été reporté deux fois.'), event: L('The generator does not start during a power cut.', 'لا يعمل المولّد عند انقطاع الكهرباء.', 'Le groupe ne démarre pas lors d’une coupure.'), consequence: L('Ventilators and theatres run on batteries only.', 'تعمل أجهزة التنفس وغرف العمليات على البطاريات فقط.', 'Respirateurs et blocs opératoires ne tiennent que sur batterie.'), owner: 'rami', unit: null, inherent: [3, 5], current: [3, 5], target: [1, 5], review: -6, standing: 'above_not_addressed', controls: [] },
  { n: 4, title: L('Too few isolation rooms in winter', 'نقص غرف العزل في الشتاء', 'Trop peu de chambres d’isolement en hiver'), cause: L('Four rooms serve the whole hospital.', 'أربع غرف تخدم المستشفى كله.', 'Quatre chambres desservent tout l’hôpital.'), event: L('A patient with an airborne infection waits in a shared bay.', 'ينتظر مريض مصاب بعدوى تنفسية في جناح مشترك.', 'Un patient contagieux attend dans une chambre partagée.'), consequence: L('Other patients and staff are infected.', 'إصابة مرضى آخرين وموظفين.', 'D’autres patients et des soignants sont infectés.'), owner: 'layla', unit: 'er', inherent: [4, 3], current: [3, 3], target: [2, 3], review: 90, standing: 'within', controls: [L('Portable air filters in the emergency department', 'مرشّحات هواء متنقلة في الطوارئ', 'Filtres à air mobiles aux urgences')] },
];

/** Reports in each of the last twelve months, the last one still running. */
export const monthly = [11, 9, 13, 12, 15, 14, 18, 16, 21, 19, 24, 17];
export const shares = {
  category: [['medication', 31], ['fall', 22], ['equipment', 16], ['identification', 11], ['clinical_care', 9], ['laboratory', 6], ['facility', 5]] as [CategoryKey, number][],
  unit: [['ward', 34], ['er', 27], ['icu', 19], ['pharmacy', 12], ['main', 8]] as [UnitKey, number][],
  harm: [['none', 52], ['mild', 28], ['moderate', 14], ['severe', 5], ['death', 1]] as [string, number][],
};
export const measures: { code: string; module: string; unit: 'percent' | 'count' | 'seconds'; direction: 'at_least' | 'below'; target: number; months: number[] }[] = [
  { code: 'incidents.triaged_on_time', module: 'incidents', unit: 'percent', direction: 'at_least', target: 90, months: [71, 74, 78, 76, 82, 85, 84, 88, 90, 91, 93, 94] },
  { code: 'actions.overdue', module: 'actions', unit: 'percent', direction: 'below', target: 10, months: [28, 26, 24, 25, 21, 19, 18, 17, 15, 16, 14, 13] },
  { code: 'policies.acknowledged', module: 'policies', unit: 'percent', direction: 'at_least', target: 90, months: [80, 82, 83, 87, 88, 90, 91, 90, 93, 94, 95, 96] },
  { code: 'training.compliance', module: 'training', unit: 'percent', direction: 'at_least', target: 90, months: [72, 75, 74, 78, 80, 79, 83, 84, 86, 85, 88, 87] },
  { code: 'incidents.time_to_report', module: 'incidents', unit: 'seconds', direction: 'below', target: 180, months: [268, 255, 240, 246, 221, 214, 205, 196, 188, 181, 172, 164] },
];
export const trainingByUnit: [UnitKey, number][] = [['icu', 96], ['pharmacy', 93], ['ward', 88], ['quality', 92], ['er', 74]];
