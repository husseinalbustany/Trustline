import { escapeHtml } from '../exports/html.js';
import { wordDay } from '../i18n/dates.js';
import { directionOf, pickText, type Locale, type Localized } from '../i18n/locales.js';
import { INFOSEC_TERMS } from '../i18n/infosec-terms.js';
import { profiled, type IndustryProfile, type ProfileOverrides } from '../i18n/profiles.js';
import { momentIn } from '../i18n/time-zones.js';
import type { ReportContent } from './report-content.js';

export type ReportWording = {
  title: string;
  reference: string;
  investigation: string;
  unit: string;
  wholeOrganization: string;
  incidents: string;
  sentinel: string;
  yes: string;
  no: string;
  lead: string;
  team: string;
  opened: string;
  status: string;
  statuses: { in_review: string; approved: string };
  inReviewMark: string;
  summary: string;
  findings: string;
  conclusions: string;
  timeline: string;
  when: string;
  what: string;
  source: string;
  sources: { statement: string; record: string; observation: string };
  rootCauses: string;
  contributingFactors: string;
  none: string;
  category: string;
  categories: Record<'people' | 'tasks' | 'equipment' | 'environment' | 'organization' | 'communication' | 'person_served', string>;
  recommendations: string;
  recommendation: string;
  strength: string;
  strengths: { stronger: string; intermediate: string; weaker: string };
  hierarchy: string;
  hierarchies: { elimination: string; substitution: string; engineering: string; administrative: string; protective_equipment: string };
  action: string;
  weakOnly: string;
  decisions: string;
  step: string;
  decidedBy: string;
  decision: string;
  outcomes: { approved: string; returned: string; pending: string; waiting: string; skipped: string };
  kinds: { review: string; approve: string };
  submitted: string;
  /** Quality review 6, I3: the deadline evidence in the header. */
  sentinelSince: string;
  dueOn: string;
  originalDueOn: string;
  sentinelDueOn: string;
  sentinelDays: string;
  approvedOn: string;
  notYet: string;
  whys: string;
  problem: string;
  why: string;
  fishbone: string;
  causes: string;
  owner: string;
  due: string;
  classifications: { none: string; contributing: string; root: string };
  noRecommendationReason: string;
  noStrongActionReason: string;
  weakOnlyAcknowledged: string;
  fingerprint: string;
  /** A cause's heading, and one under no category (language review 17, M7). */
  cause: string;
  noCategory: string;
  /** Between the items of a list in a sentence (M9). */
  listSeparator: string;
  printedOn: string;
  pageOf: string;
};

const en: ReportWording = {
  title: 'Root cause analysis report',
  reference: 'Reference',
  investigation: 'Investigation',
  unit: 'Unit',
  wholeOrganization: 'Whole organization',
  incidents: 'Incidents',
  sentinel: 'Sentinel event',
  yes: 'Yes',
  no: 'No',
  lead: 'Lead',
  team: 'Team',
  opened: 'Opened',
  status: 'Status',
  statuses: { in_review: 'In review: not yet approved', approved: 'Approved' },
  inReviewMark: 'Not approved',
  summary: 'Summary',
  findings: 'Findings',
  conclusions: 'Conclusions',
  timeline: 'Timeline',
  when: 'When',
  what: 'What happened',
  source: 'Known from',
  sources: { statement: 'Statement', record: 'Record', observation: 'Observation' },
  rootCauses: 'Root causes',
  contributingFactors: 'Contributing factors',
  none: 'None',
  category: 'Category',
  categories: {
    people: 'People',
    tasks: 'Tasks and processes',
    equipment: 'Equipment and supplies',
    environment: 'Environment',
    organization: 'Organization and management',
    communication: 'Communication',
    person_served: 'The person served',
  },
  recommendations: 'Recommendations',
  recommendation: 'Recommendation',
  strength: 'Strength',
  strengths: { stronger: 'Stronger', intermediate: 'Intermediate', weaker: 'Weaker' },
  hierarchy: 'Hierarchy of controls',
  hierarchies: {
    elimination: 'Elimination',
    substitution: 'Substitution',
    engineering: 'Engineering controls',
    administrative: 'Administrative controls',
    protective_equipment: 'Personal protective equipment',
  },
  action: 'Action',
  weakOnly: 'Every recommendation is of the weaker kind: training and reminders alone rarely prevent a repeat.',
  decisions: 'Approval',
  step: 'Step',
  decidedBy: 'Decided by',
  decision: 'Decision',
  outcomes: { approved: 'Approved and signed', returned: 'Returned and signed', pending: 'Waiting for a decision', waiting: 'Not reached yet', skipped: 'Not reached' },
  kinds: { review: 'Review', approve: 'Approval' },
  submitted: 'Submitted on {time} (submission {number})',
  sentinelSince: "Sentinel event reported on",
  dueOn: "Due date",
  originalDueOn: "First due date",
  sentinelDueOn: "Sentinel deadline",
  sentinelDays: "Days allowed for a sentinel event (the setting applied)",
  approvedOn: "Approved on",
  notYet: "Not yet",
  whys: "5 Whys",
  problem: "Problem",
  why: "Why {number}",
  fishbone: "Causes by category (fishbone)",
  causes: "Causes addressed",
  owner: "Owner",
  due: "Due date",
  classifications: { none: 'Not classified', contributing: 'Contributing factor', root: 'Root cause' },
  noRecommendationReason: "Why a root cause has no recommendation",
  noStrongActionReason: "Why there is no stronger or intermediate action",
  weakOnlyAcknowledged: "The submitter acknowledged that every recommendation is of the weaker kind.",
  fingerprint: 'Fingerprint (SHA-256)',
  cause: 'Cause',
  noCategory: 'No category',
  listSeparator: ', ',
  printedOn: 'Printed on {date}',
  pageOf: 'Page {page} of {pages}',
};

const ar: ReportWording = {
  title: 'تقرير تحليل السبب الجذري',
  reference: 'المرجع',
  investigation: 'التحقيق',
  unit: 'الوحدة',
  wholeOrganization: 'المنشأة كلها',
  incidents: 'الحوادث',
  sentinel: 'حدث جسيم',
  yes: 'نعم',
  no: 'لا',
  lead: 'قيادة التحقيق',
  team: 'الفريق',
  opened: 'تاريخ الفتح',
  status: 'الحالة',
  statuses: { in_review: 'قيد المراجعة: لم يُعتمد بعد', approved: 'معتمد' },
  inReviewMark: 'غير معتمد',
  summary: 'الملخص',
  findings: 'النتائج',
  conclusions: 'الاستنتاجات',
  timeline: 'التسلسل الزمني',
  when: 'الوقت',
  what: 'ما حدث',
  source: 'المصدر',
  sources: { statement: 'إفادة', record: 'سجل', observation: 'مشاهدة مباشرة' },
  rootCauses: 'الأسباب الجذرية',
  contributingFactors: 'العوامل المساهمة',
  none: 'لا يوجد',
  category: 'الفئة',
  categories: {
    people: 'الأفراد',
    tasks: 'المهام وسير العمل',
    equipment: 'المعدات والمستلزمات',
    environment: 'البيئة',
    organization: 'التنظيم والإدارة',
    communication: 'التواصل',
    person_served: 'متلقي الخدمة',
  },
  recommendations: 'التوصيات',
  recommendation: 'التوصية',
  strength: 'قوة التوصية',
  strengths: { stronger: 'أقوى', intermediate: 'متوسط', weaker: 'أضعف' },
  hierarchy: 'تسلسل الضوابط',
  hierarchies: {
    elimination: 'الإزالة',
    substitution: 'الاستبدال',
    engineering: 'الضوابط الهندسية',
    administrative: 'الضوابط الإدارية',
    protective_equipment: 'معدات الوقاية الشخصية',
  },
  action: 'الإجراء',
  weakOnly: 'كل التوصيات من الفئة الأضعف: نادرًا ما يمنع التدريب والتذكير وحدهما تكرار الحدث.',
  decisions: 'الاعتماد',
  step: 'الخطوة',
  decidedBy: 'جهة القرار',
  decision: 'القرار',
  outcomes: { approved: 'اعتُمد ووُقّع', returned: 'أُعيد ووُقّع', pending: 'بانتظار القرار', waiting: 'لم يحن دورها بعد', skipped: 'لم تصل إليها المراجعة' },
  kinds: { review: 'مراجعة', approve: 'اعتماد' },
  submitted: 'قُدّم في {time} (التقديم رقم {number})',
  sentinelSince: "تاريخ الإبلاغ عن الحدث الجسيم",
  dueOn: "موعد الاستحقاق",
  originalDueOn: "موعد الاستحقاق الأصلي",
  sentinelDueOn: "الموعد النهائي للحدث الجسيم",
  sentinelDays: "مهلة الحدث الجسيم المطبّقة (بالأيام)",
  approvedOn: "تاريخ الاعتماد",
  notYet: "لم يُعتمد بعد",
  whys: "أسئلة «لماذا» الخمسة",
  problem: "المشكلة",
  why: "لماذا {number}",
  fishbone: "الأسباب حسب الفئة (مخطط عظم السمكة)",
  causes: "الأسباب التي تعالجها",
  owner: "المسؤول",
  due: "موعد الاستحقاق",
  classifications: { none: 'غير مصنف', contributing: 'عامل مساهم', root: 'سبب جذري' },
  noRecommendationReason: "سبب عدم وجود توصية لسبب جذري",
  noStrongActionReason: "سبب عدم وجود إجراء أقوى أو متوسط",
  weakOnlyAcknowledged: "أقرّ مقدّم التقرير بأن كل التوصيات من النوع الأضعف.",
  fingerprint: 'البصمة الرقمية (SHA-256)',
  cause: 'السبب',
  noCategory: 'بلا فئة',
  listSeparator: '، ',
  printedOn: 'طُبع في {date}',
  pageOf: 'الصفحة {page} من {pages}',
};

const fr: ReportWording = {
  title: 'Rapport d’analyse des causes profondes',
  reference: 'Référence',
  investigation: 'Enquête',
  unit: 'Unité',
  wholeOrganization: 'Tout l’établissement',
  incidents: 'Incidents',
  sentinel: 'Événement sentinelle',
  yes: 'Oui',
  no: 'Non',
  lead: 'Responsable de l’enquête',
  team: 'Équipe',
  opened: 'Ouverte le',
  status: 'Statut',
  statuses: { in_review: 'En cours d’approbation : pas encore approuvé', approved: 'Approuvé' },
  inReviewMark: 'Non approuvé',
  summary: 'Résumé',
  findings: 'Constats',
  conclusions: 'Conclusions',
  timeline: 'Chronologie',
  when: 'Quand',
  what: 'Ce qui s’est passé',
  source: 'Source',
  sources: { statement: 'Témoignage', record: 'Dossier ou relevé', observation: 'Observation' },
  rootCauses: 'Causes profondes',
  contributingFactors: 'Facteurs contributifs',
  none: 'Aucun',
  category: 'Catégorie',
  categories: {
    people: 'Personnes',
    tasks: 'Tâches et processus',
    equipment: 'Équipements et fournitures',
    environment: 'Environnement',
    organization: 'Organisation et management',
    communication: 'Communication',
    person_served: 'Personne prise en charge',
  },
  recommendations: 'Recommandations',
  recommendation: 'Recommandation',
  strength: 'Force',
  strengths: { stronger: 'Forte', intermediate: 'Intermédiaire', weaker: 'Faible' },
  hierarchy: 'Hiérarchie des mesures',
  hierarchies: {
    elimination: 'Suppression',
    substitution: 'Substitution',
    engineering: 'Mesures techniques',
    administrative: 'Mesures organisationnelles',
    protective_equipment: 'Équipements de protection individuelle',
  },
  action: 'Action',
  weakOnly: 'Toutes les recommandations sont de type faible : la formation et les rappels seuls empêchent rarement une récidive.',
  decisions: 'Approbation',
  step: 'Étape',
  decidedBy: 'Décidée par',
  decision: 'Décision',
  outcomes: { approved: 'Approuvée et signée', returned: 'Renvoyée et signée', pending: 'En attente de décision', waiting: 'Pas encore atteinte', skipped: 'Non atteinte' },
  kinds: { review: 'Vérification', approve: 'Approbation' },
  submitted: 'Soumis le {time} (soumission {number})',
  sentinelSince: "Événement sentinelle déclaré le",
  dueOn: "Échéance",
  originalDueOn: "Première échéance",
  sentinelDueOn: "Date limite (événement sentinelle)",
  sentinelDays: "Délai accordé pour un événement sentinelle (paramètre appliqué, en jours)",
  approvedOn: "Approuvé le",
  notYet: "Pas encore",
  whys: "Les 5 pourquoi",
  problem: "Problème",
  why: "Pourquoi {number}",
  fishbone: "Causes par catégorie (diagramme d’Ishikawa)",
  causes: "Causes traitées",
  owner: "Responsable",
  due: "Échéance",
  classifications: { none: 'Non classée', contributing: 'Facteur contributif', root: 'Cause profonde' },
  noRecommendationReason: "Pourquoi une cause profonde n’a pas de recommandation",
  noStrongActionReason: "Pourquoi il n’y a pas d’action forte ou intermédiaire",
  weakOnlyAcknowledged: "La personne qui a soumis le rapport a reconnu que toutes les recommandations sont de type faible.",
  fingerprint: 'Empreinte (SHA-256)',
  cause: 'Cause',
  noCategory: 'Sans catégorie',
  listSeparator: ', ',
  printedOn: 'Imprimé le {date}',
  pageOf: 'Page {page} sur {pages}',
};

/** The base wording: the healthcare profile's. */
export const REPORT_WORDING: Record<Locale, ReportWording> = { en, ar, fr };

/** The information security profile's overrides: only what changes (docs/specs/industry-profiles.md, decision 9). */
export const REPORT_OVERRIDES = {
  infosec: {
    en: {
      sentinel: INFOSEC_TERMS.en.major,
      sentinelSince: 'Major incident reported on',
      sentinelDueOn: 'Major incident deadline',
      sentinelDays: 'Days allowed for a major incident (the setting applied)',
    },
    ar: {
      sentinel: INFOSEC_TERMS.ar.major,
      sentinelSince: 'تاريخ الإبلاغ عن الحادث الكبير',
      sentinelDueOn: 'الموعد النهائي للحادث الكبير',
      sentinelDays: 'مهلة الحادث الكبير المطبّقة (بالأيام)',
    },
    fr: {
      sentinel: INFOSEC_TERMS.fr.major,
      sentinelSince: 'Incident majeur déclaré le',
      sentinelDueOn: 'Date limite (incident majeur)',
      sentinelDays: 'Délai accordé pour un incident majeur (paramètre appliqué, en jours)',
    },
  } satisfies ProfileOverrides<ReportWording>,
};

/** The report's wording for a language and a client's profile. */
export const reportWording = profiled(REPORT_WORDING, REPORT_OVERRIDES);

const FONT = `"Trustline Document", "DejaVu Sans", "Noto Sans", "Noto Naskh Arabic", sans-serif`;
const LRI = '⁦';
const FSI = '⁨';
const PDI = '⁩';
const cssString = (text: string) => `"${text.replace(/[\\"]/g, (c) => `\\${c}`).replace(/[\n\r\f]/g, ' ')}"`;
const fill = (t: string, v: Record<string, string>) => t.replace(/\{([a-zA-Z]+)\}/g, (all, k: string) => v[k] ?? all);
/** A code (a reference) set apart, left to right; words in their own direction. */
const code = (v: string) => `${LRI}${v}${PDI}`;
const words = (v: string) => `${FSI}${v}${PDI}`;

export type ReportDecision = {
  position: number;
  kind: 'review' | 'approve';
  status: 'approved' | 'returned' | 'pending' | 'waiting' | 'skipped';
  decidedBy: Localized | null;
  decidedAt: Date | null;
};

export type ReportPage = {
  /** The page's language, then a second side by side, if asked. */
  locales: Locale[];
  /** The client's industry profile: healthcare's terms when left out. */
  profile?: IndustryProfile;
  defaultLocale: string;
  organization: Localized;
  zone: string;
  today: string;
  unitName: Localized | null;
  status: 'in_review' | 'approved';
  /** When the report was approved, if it was. */
  approvedAt: Date | null;
  number: number;
  submittedAt: Date;
  contentHash: string;
  content: ReportContent;
  decisions: ReportDecision[];
  fontFaces: string;
};

/**
 * An investigation's report as submitted, as a page of HTML for the shared
 * renderer (docs/specs/investigations.md, decision 14): its fixed content
 * (summary, findings, conclusions, timeline, root causes, contributing
 * factors, recommendations), the decisions of its approval, and the
 * fingerprint of what was signed. In one language, or two side by side
 * section by section. One not yet approved carries "Not approved" across
 * it. Complete in itself: nothing is loaded from anywhere. No names but
 * the investigation team's and the signers': the report has no field for
 * the people involved (just culture, decision 8).
 */
export function reportPdfHtml(page: ReportPage): string {
  const [main] = page.locales;
  // In the client's profile's terms (docs/specs/industry-profiles.md, decision 9).
  const W = (l: Locale) => reportWording(l, page.profile);
  const w = W(main);
  const dir = directionOf(main);
  const start = dir === 'rtl' ? 'right' : 'left';
  const end = dir === 'rtl' ? 'left' : 'right';
  const e = escapeHtml;
  const c = page.content;
  const pick = (v: Localized | null | undefined, l: Locale) => (v ? pickText(v, l, page.defaultLocale) : '');
  const paragraphs = (v: Localized | null, l: Locale) =>
    pick(v, l)
      .split(/\n{2,}/)
      .filter((p) => p.trim() !== '')
      .map((p) => `<p dir="auto">${e(p).replace(/\n/g, '<br>')}</p>`)
      .join('') || `<p>${e(W(l).none)}</p>`;
  const categoryOf = (cat: ReportContent['rootCauses'][number]['category'], l: Locale) =>
    cat ? (cat.code ? W(l).categories[cat.code] : pick(cat.name, l)) : '';
  const causes = (list: ReportContent['rootCauses'], l: Locale) => {
    const lw = W(l);
    if (list.length === 0) return `<p>${e(lw.none)}</p>`;
    return `<table><thead><tr><th scope="col">${e(lw.category)}</th><th scope="col">${e(lw.cause)}</th></tr></thead><tbody>${list
      .map((x) => `<tr><td>${e(categoryOf(x.category, l) || lw.noCategory)}</td><td>${e(words(pick(x.text, l)))}</td></tr>`)
      .join('')}</tbody></table>`;
  };

  /** One section, in each language, side by side. */
  const section = (heading: (lw: ReportWording) => string, body: (l: Locale) => string) =>
    `<table class="pair"><tr>${page.locales
      .map((l) => `<td lang="${l}" dir="${directionOf(l)}"><h2>${e(heading(W(l)))}</h2>${body(l)}</td>`)
      .join('')}</tr></table>`;

  const head = (l: Locale) => {
    const lw = W(l);
    const rows: [string, string][] = [
      [lw.reference, code(c.reference)],
      [lw.investigation, words(pick(c.title, l))],
      [lw.unit, page.unitName ? words(pick(page.unitName, l)) : lw.wholeOrganization],
      [lw.incidents, c.incidents.map((i) => code(i.reference)).join(lw.listSeparator)],
      [lw.sentinel, c.sentinel ? lw.yes : lw.no],
      [lw.lead, words(pick(c.team.lead.name, l))],
      [lw.team, c.team.members.map((m) => words(pick(m.name, l))).join(lw.listSeparator) || lw.none],
      [lw.opened, wordDay(c.openedOn, l)],
      // The deadline evidence (quality review 6, I3).
      ...(c.sentinelSince ? [[lw.sentinelSince, wordDay(c.sentinelSince, l)] as [string, string]] : []),
      ...(c.dueOn ? [[lw.dueOn, wordDay(c.dueOn, l)] as [string, string]] : []),
      ...(c.originalDueOn ? [[lw.originalDueOn, wordDay(c.originalDueOn, l)] as [string, string]] : []),
      ...(c.sentinelDueOn ? [[lw.sentinelDueOn, wordDay(c.sentinelDueOn, l)] as [string, string]] : []),
      // The sentinel days it was set with (quality review 7, decision 2).
      ...(c.sentinelDays ? [[lw.sentinelDays, code(String(c.sentinelDays))] as [string, string]] : []),
      [lw.status, lw.statuses[page.status]],
      [lw.approvedOn, page.approvedAt ? code(momentIn(page.approvedAt, page.zone)) : lw.notYet],
    ];
    return `<h1>${e(lw.title)}</h1><table class="head">${rows.map(([k, v]) => `<tr><th scope="row">${e(k)}</th><td>${e(v)}</td></tr>`).join('')}</table>`;
  };

  const timeline = (l: Locale) => {
    const lw = W(l);
    if (c.timeline.length === 0) return `<p>${e(lw.none)}</p>`;
    return `<table><thead><tr><th scope="col">${e(lw.when)}</th><th scope="col">${e(lw.what)}</th><th scope="col">${e(lw.source)}</th></tr></thead><tbody>${c.timeline
      .map(
        (t) =>
          `<tr><td class="when">${e(t.precision === 'day' ? wordDay(t.on, l) : code(momentIn(new Date(t.at), page.zone)))}</td><td>${e(words(pick(t.text, l)))}</td><td>${e(lw.sources[t.source])}</td></tr>`,
      )
      .join('')}</tbody></table>`;
  };

  const chains = (l: Locale) => {
    const lw = W(l);
    const list = c.chains ?? [];
    if (list.length === 0) return `<p>${e(lw.none)}</p>`;
    return list
      .map(
        (ch) =>
          `<p class="label">${e(lw.problem)}</p><p>${e(words(pick(ch.problem, l)))}</p><ol>${ch.whys
            .map((w) => `<li>${e(words(pick(w, l)))}</li>`)
            .join('')}</ol>`,
      )
      .join('');
  };

  const fishbone = (l: Locale) => {
    const lw = W(l);
    const list = c.fishbone ?? [];
    if (list.length === 0) return `<p>${e(lw.none)}</p>`;
    return list
      .map(
        (f) =>
          `<p class="label">${e(f.category.code ? lw.categories[f.category.code] : pick(f.category.name, l))}</p><ul>${f.causes
            .map((x) => `<li>${e(words(pick(x.text, l)))} · ${e(lw.classifications[x.classification])}</li>`)
            .join('')}</ul>`,
      )
      .join('');
  };

  const recommendations = (l: Locale) => {
    const lw = W(l);
    if (c.recommendations.length === 0) return `<p>${e(lw.none)}</p>`;
    // Each with the causes it answers, its owner and due day: the action's
    // once made, else those proposed (quality review 6, I3).
    const causes = [...c.rootCauses, ...c.contributingFactors];
    const owner = (r: ReportContent['recommendations'][number]) => r.action?.owner?.name ?? r.proposedOwner?.name ?? null;
    const due = (r: ReportContent['recommendations'][number]) => r.action?.dueOn ?? r.proposedDueOn ?? null;
    return `<table><thead><tr>${[lw.recommendation, lw.causes, lw.strength, lw.hierarchy, lw.owner, lw.due, lw.action]
      .map((h) => `<th scope="col">${e(h)}</th>`)
      .join('')}</tr></thead><tbody>${c.recommendations
      .map(
        (r) =>
          `<tr><td>${e(words(pick(r.text, l)))}</td><td>${r.causeIds
            .map((id) => causes.find((x) => x.id === id))
            .filter((x) => !!x)
            .map((x) => e(words(pick(x.text, l))))
            .join('<br>')}</td><td>${e(lw.strengths[r.strength])}</td><td>${e(r.hierarchy ? lw.hierarchies[r.hierarchy] : '')}</td><td>${e(
            owner(r) ? words(pick(owner(r), l)) : '',
          )}</td><td>${e(due(r) ? wordDay(due(r)!, l) : '')}</td><td>${e(r.action ? code(r.action.reference) : '')}</td></tr>`,
      )
      .join('')}</tbody></table>${c.weakOnly ? `<p class="warn">${e(lw.weakOnly)}</p>` : ''}${
      c.weakOnlyAcknowledged ? `<p>${e(lw.weakOnlyAcknowledged)}</p>` : ''
    }${c.noRecommendationReason ? `<p class="label">${e(lw.noRecommendationReason)}</p>${paragraphs(c.noRecommendationReason, l)}` : ''}${
      c.noStrongActionReason ? `<p class="label">${e(lw.noStrongActionReason)}</p>${paragraphs(c.noStrongActionReason, l)}` : ''
    }`;
  };

  const decisions = (l: Locale) => {
    const lw = W(l);
    return `<p>${e(fill(lw.submitted, { time: code(momentIn(page.submittedAt, page.zone)), number: String(page.number) }))}</p><table><thead><tr>${[lw.step, lw.decision, lw.decidedBy, lw.when]
      .map((h) => `<th scope="col">${e(h)}</th>`)
      .join('')}</tr></thead><tbody>${page.decisions
      .map(
        (d) =>
          `<tr><td>${e(`${d.position}. ${lw.kinds[d.kind]}`)}</td><td>${e(lw.outcomes[d.status])}</td><td>${e(d.decidedBy ? words(pick(d.decidedBy, l)) : '')}</td><td>${e(
            d.decidedAt ? code(momentIn(d.decidedAt, page.zone)) : '',
          )}</td></tr>`,
      )
      .join('')}</tbody></table>`;
  };

  const pageOf = w.pageOf
    .split(/(\{page\}|\{pages\})/)
    .filter((p) => p !== '')
    .map((p) => (p === '{page}' ? 'counter(page)' : p === '{pages}' ? 'counter(pages)' : cssString(p)))
    .join(' ');
  const box = `font-family: ${FONT}; font-size: 8pt; color: #000; direction: ${dir};`;
  const two = page.locales.length > 1;

  return [
    '<!doctype html>',
    `<html lang="${main}" dir="${dir}"><head><meta charset="utf-8">`,
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data:">`,
    `<title>${e(`${w.title} · ${c.reference}`)}</title><style>`,
    page.fontFaces,
    `@page { size: A4${two ? ' landscape' : ''}; margin: 18mm 16mm 20mm;
  @top-${start} { content: ${cssString(`${pick(page.organization, main)} · ${w.title} · ${code(c.reference)}`)}; ${box} text-align: start; }
  @bottom-${start} { content: ${cssString(fill(w.printedOn, { date: wordDay(page.today, main) }))}; ${box} text-align: start; vertical-align: top; }
  @bottom-${end} { content: ${pageOf}; ${box} text-align: ${end}; vertical-align: top; white-space: nowrap; } }`,
    `body { font-family: ${FONT}; font-size: ${two ? 9 : 10}pt; color: #000; margin: 0; } h1 { font-size: 16pt; margin: 0 0 3mm; } h2 { font-size: 12pt; margin: 5mm 0 2mm; break-after: avoid; }
table { border-collapse: collapse; width: 100%; } th, td { text-align: start; vertical-align: top; padding: 0.8mm 1.5mm; border-block-end: 0.2mm solid #999; }
thead th { border-block-end: 0.4mm solid #000; } tr { break-inside: avoid; } .head th { white-space: nowrap; padding-inline-end: 4mm; width: 1%; }
table.pair { table-layout: fixed; } table.pair > tbody > tr > td { border: 0; padding: 0 3mm; width: ${100 / page.locales.length}%; } table.pair > tbody > tr { break-inside: auto; }
.when { white-space: nowrap; } .warn { font-weight: 700; } td { overflow-wrap: break-word; }
th { white-space: nowrap; overflow-wrap: normal; word-break: normal; hyphens: manual; } table.pair table { table-layout: auto; } .label { font-weight: 700; margin: 2mm 0 0; }
.hash { font-family: "DejaVu Sans Mono", monospace; direction: ltr; unicode-bidi: isolate; overflow-wrap: anywhere; }
.mark { position: fixed; inset: 0; display: flex; align-items: center; justify-content: center; pointer-events: none; }
.mark p { transform: rotate(-30deg); border: 2mm solid rgba(180, 0, 0, 0.3); color: rgba(180, 0, 0, 0.3); font-size: 32pt; font-weight: 700; padding: 4mm 8mm; }`,
    '</style></head><body>',
    page.status === 'in_review' ? `<div class="mark" aria-hidden="true"><p>${e(w.inReviewMark)}</p></div>` : '',
    `<table class="pair"><tr>${page.locales.map((l) => `<td lang="${l}" dir="${directionOf(l)}">${head(l)}</td>`).join('')}</tr></table>`,
    section((lw) => lw.summary, (l) => paragraphs(c.summary, l)),
    section((lw) => lw.findings, (l) => paragraphs(c.findings, l)),
    section((lw) => lw.timeline, timeline),
    section((lw) => lw.whys, chains),
    section((lw) => lw.fishbone, fishbone),
    section((lw) => lw.rootCauses, (l) => causes(c.rootCauses, l)),
    section((lw) => lw.contributingFactors, (l) => causes(c.contributingFactors, l)),
    section((lw) => lw.conclusions, (l) => paragraphs(c.conclusions, l)),
    section((lw) => lw.recommendations, recommendations),
    section((lw) => lw.decisions, decisions),
    section((lw) => lw.fingerprint, () => `<p class="hash">${e(page.contentHash)}</p>`),
    '</body></html>',
    '',
  ].join('\n');
}
