import { escapeHtml } from '../exports/html.js';
import { wordDay } from '../i18n/dates.js';
import { directionOf, pickText, type Locale, type Localized } from '../i18n/locales.js';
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
  fingerprint: string;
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
  hierarchy: 'Level of control',
  hierarchies: {
    elimination: 'Elimination',
    substitution: 'Substitution',
    engineering: 'Engineering controls',
    administrative: 'Administrative controls',
    protective_equipment: 'Protective equipment',
  },
  action: 'Action',
  weakOnly: 'Every recommendation is weaker: training and reminders alone rarely prevent a repeat.',
  decisions: 'Approval',
  step: 'Step',
  decidedBy: 'Decided by',
  decision: 'Decision',
  outcomes: { approved: 'Approved and signed', returned: 'Returned and signed', pending: 'Waiting for a decision', waiting: 'Not reached yet', skipped: 'Not reached' },
  kinds: { review: 'Review', approve: 'Approval' },
  submitted: 'Submitted on {time} (submission {number})',
  fingerprint: 'Fingerprint (SHA-256)',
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
  lead: 'قائد التحقيق',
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
  sources: { statement: 'إفادة', record: 'سجل', observation: 'ملاحظة ميدانية' },
  rootCauses: 'الأسباب الجذرية',
  contributingFactors: 'العوامل المساهمة',
  none: 'لا يوجد',
  category: 'الفئة',
  categories: {
    people: 'الأفراد',
    tasks: 'المهام والإجراءات',
    equipment: 'المعدات والمستلزمات',
    environment: 'البيئة',
    organization: 'التنظيم والإدارة',
    communication: 'التواصل',
    person_served: 'متلقي الخدمة',
  },
  recommendations: 'التوصيات',
  recommendation: 'التوصية',
  strength: 'القوة',
  strengths: { stronger: 'أقوى', intermediate: 'متوسطة', weaker: 'أضعف' },
  hierarchy: 'مستوى الضبط',
  hierarchies: {
    elimination: 'الإزالة',
    substitution: 'الاستبدال',
    engineering: 'الضوابط الهندسية',
    administrative: 'الضوابط الإدارية',
    protective_equipment: 'معدات الوقاية',
  },
  action: 'الإجراء',
  weakOnly: 'كل التوصيات من الفئة الأضعف: نادرًا ما يمنع التدريب والتذكير وحدهما تكرار الحدث.',
  decisions: 'الاعتماد',
  step: 'الخطوة',
  decidedBy: 'صاحب القرار',
  decision: 'القرار',
  outcomes: { approved: 'اعتُمد ووُقّع', returned: 'أُعيد ووُقّع', pending: 'بانتظار القرار', waiting: 'لم يُبلغ بعد', skipped: 'لم يُبلغ' },
  kinds: { review: 'مراجعة', approve: 'اعتماد' },
  submitted: 'قُدّم في {time} (التقديم رقم {number})',
  fingerprint: 'البصمة (SHA-256)',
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
  lead: 'Responsable',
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
  sources: { statement: 'Déclaration', record: 'Dossier', observation: 'Observation' },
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
    person_served: 'La personne prise en charge',
  },
  recommendations: 'Recommandations',
  recommendation: 'Recommandation',
  strength: 'Force',
  strengths: { stronger: 'Plus forte', intermediate: 'Intermédiaire', weaker: 'Plus faible' },
  hierarchy: 'Niveau de maîtrise',
  hierarchies: {
    elimination: 'Élimination',
    substitution: 'Substitution',
    engineering: 'Mesures techniques',
    administrative: 'Mesures administratives',
    protective_equipment: 'Équipements de protection',
  },
  action: 'Action',
  weakOnly: 'Toutes les recommandations sont plus faibles : la formation et les rappels seuls empêchent rarement une récidive.',
  decisions: 'Approbation',
  step: 'Étape',
  decidedBy: 'Décidée par',
  decision: 'Décision',
  outcomes: { approved: 'Approuvée et signée', returned: 'Renvoyée et signée', pending: 'En attente de décision', waiting: 'Pas encore atteinte', skipped: 'Non atteinte' },
  kinds: { review: 'Revue', approve: 'Approbation' },
  submitted: 'Soumis le {time} (soumission {number})',
  fingerprint: 'Empreinte (SHA-256)',
  printedOn: 'Imprimé le {date}',
  pageOf: 'Page {page} sur {pages}',
};

export const REPORT_WORDING: Record<Locale, ReportWording> = { en, ar, fr };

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
  defaultLocale: string;
  organization: Localized;
  zone: string;
  today: string;
  unitName: Localized | null;
  status: 'in_review' | 'approved';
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
  const w = REPORT_WORDING[main];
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
      .map((p) => `<p>${e(p).replace(/\n/g, '<br>')}</p>`)
      .join('') || `<p>${e(REPORT_WORDING[l].none)}</p>`;
  const categoryOf = (cat: ReportContent['rootCauses'][number]['category'], l: Locale) =>
    cat ? (cat.code ? REPORT_WORDING[l].categories[cat.code] : pick(cat.name, l)) : '';
  const causes = (list: ReportContent['rootCauses'], l: Locale) => {
    const lw = REPORT_WORDING[l];
    if (list.length === 0) return `<p>${e(lw.none)}</p>`;
    return `<table><thead><tr><th scope="col">${e(lw.category)}</th><th scope="col">${e(lw.what)}</th></tr></thead><tbody>${list
      .map((x) => `<tr><td>${e(categoryOf(x.category, l))}</td><td>${e(words(pick(x.text, l)))}</td></tr>`)
      .join('')}</tbody></table>`;
  };

  /** One section, in each language, side by side. */
  const section = (heading: (lw: ReportWording) => string, body: (l: Locale) => string) =>
    `<table class="pair"><tr>${page.locales
      .map((l) => `<td lang="${l}" dir="${directionOf(l)}"><h2>${e(heading(REPORT_WORDING[l]))}</h2>${body(l)}</td>`)
      .join('')}</tr></table>`;

  const head = (l: Locale) => {
    const lw = REPORT_WORDING[l];
    const rows: [string, string][] = [
      [lw.reference, code(c.reference)],
      [lw.investigation, words(pick(c.title, l))],
      [lw.unit, page.unitName ? words(pick(page.unitName, l)) : lw.wholeOrganization],
      [lw.incidents, c.incidents.map((i) => code(i.reference)).join(', ')],
      [lw.sentinel, c.sentinel ? lw.yes : lw.no],
      [lw.lead, words(pick(c.team.lead.name, l))],
      [lw.team, c.team.members.map((m) => words(pick(m.name, l))).join(', ') || lw.none],
      [lw.opened, wordDay(c.openedOn, l)],
      [lw.status, lw.statuses[page.status]],
    ];
    return `<h1>${e(lw.title)}</h1><table class="head">${rows.map(([k, v]) => `<tr><th scope="row">${e(k)}</th><td>${e(v)}</td></tr>`).join('')}</table>`;
  };

  const timeline = (l: Locale) => {
    const lw = REPORT_WORDING[l];
    if (c.timeline.length === 0) return `<p>${e(lw.none)}</p>`;
    return `<table><thead><tr><th scope="col">${e(lw.when)}</th><th scope="col">${e(lw.what)}</th><th scope="col">${e(lw.source)}</th></tr></thead><tbody>${c.timeline
      .map(
        (t) =>
          `<tr><td class="when">${e(t.precision === 'day' ? wordDay(t.on, l) : code(momentIn(new Date(t.at), page.zone)))}</td><td>${e(words(pick(t.text, l)))}</td><td>${e(lw.sources[t.source])}</td></tr>`,
      )
      .join('')}</tbody></table>`;
  };

  const recommendations = (l: Locale) => {
    const lw = REPORT_WORDING[l];
    if (c.recommendations.length === 0) return `<p>${e(lw.none)}</p>`;
    return `<table><thead><tr>${[lw.recommendation, lw.strength, lw.hierarchy, lw.action].map((h) => `<th scope="col">${e(h)}</th>`).join('')}</tr></thead><tbody>${c.recommendations
      .map(
        (r) =>
          `<tr><td>${e(words(pick(r.text, l)))}</td><td>${e(lw.strengths[r.strength])}</td><td>${e(r.hierarchy ? lw.hierarchies[r.hierarchy] : '')}</td><td>${e(
            r.action ? code(r.action.reference) : '',
          )}</td></tr>`,
      )
      .join('')}</tbody></table>${c.weakOnly ? `<p class="warn">${e(lw.weakOnly)}</p>` : ''}`;
  };

  const decisions = (l: Locale) => {
    const lw = REPORT_WORDING[l];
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
.when { white-space: nowrap; } .warn { font-weight: 700; } td { overflow-wrap: anywhere; }
.hash { font-family: "DejaVu Sans Mono", monospace; direction: ltr; unicode-bidi: isolate; overflow-wrap: anywhere; }
.mark { position: fixed; inset: 0; display: flex; align-items: center; justify-content: center; pointer-events: none; }
.mark p { transform: rotate(-30deg); border: 2mm solid rgba(180, 0, 0, 0.3); color: rgba(180, 0, 0, 0.3); font-size: 32pt; font-weight: 700; padding: 4mm 8mm; }`,
    '</style></head><body>',
    page.status === 'in_review' ? `<div class="mark" aria-hidden="true"><p>${e(w.inReviewMark)}</p></div>` : '',
    `<table class="pair"><tr>${page.locales.map((l) => `<td lang="${l}" dir="${directionOf(l)}">${head(l)}</td>`).join('')}</tr></table>`,
    section((lw) => lw.summary, (l) => paragraphs(c.summary, l)),
    section((lw) => lw.findings, (l) => paragraphs(c.findings, l)),
    section((lw) => lw.timeline, timeline),
    section((lw) => lw.rootCauses, (l) => causes(c.rootCauses, l)),
    section((lw) => lw.contributingFactors, (l) => causes(c.contributingFactors, l)),
    section((lw) => lw.conclusions, (l) => paragraphs(c.conclusions, l)),
    section((lw) => lw.recommendations, recommendations),
    section((lw) => lw.decisions, decisions),
    `<table class="head"><tr><th scope="row">${e(w.fingerprint)}</th><td class="hash">${e(page.contentHash)}</td></tr></table>`,
    '</body></html>',
    '',
  ].join('\n');
}
