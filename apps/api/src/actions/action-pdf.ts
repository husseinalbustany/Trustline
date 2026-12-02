import { escapeHtml } from '../exports/html.js';
import { wordDay } from '../i18n/dates.js';
import { directionOf, pickText, type Locale, type Localized } from '../i18n/locales.js';
import { momentIn } from '../i18n/time-zones.js';
import { TRACKER_WORDS } from '../tracker/wording.js';

/** What only the printed action says (quality review 6, A6); the rest is the tracker's words. */
export type ActionPdfWording = {
  title: string;
  description: string;
  createdBy: string;
  createdOn: string;
  hierarchy: string;
  details: string;
  history: string;
  noHistory: string;
  completion: string;
  completedBy: string;
  completedOn: string;
  listSeparator: string;
  check: string;
  checkNote: string;
  notDue: string;
  cancelled: string;
  cancelReason: string;
  earlier: string;
  cycle: string;
  reopenedOn: string;
  corrected: string;
  reasonGiven: string;
  fieldsChanged: string;
  events: Record<'created' | 'updated' | 'due_changed' | 'completed' | 'verified' | 'cancelled' | 'reopened' | 'text_corrected', string>;
  fields: Record<string, string>;
  hierarchies: Record<'elimination' | 'substitution' | 'engineering' | 'administrative' | 'protective_equipment', string>;
  printedBy: string;
  pageOf: string;
};

export const ACTION_PDF_WORDING: Record<Locale, ActionPdfWording> = {
  en: {
    title: 'Action',
    description: 'Description',
    createdBy: 'Added by',
    createdOn: 'Added on',
    hierarchy: 'Hierarchy of controls',
    details: 'Details',
    history: 'History',
    noHistory: 'Nothing recorded.',
    completion: 'Completion',
    completedBy: 'Completed by',
    completedOn: 'Completed on',
    listSeparator: ', ',
    check: 'Effectiveness check',
    checkNote: 'What the check found',
    notDue: 'Not done yet.',
    cancelled: 'Cancellation',
    cancelReason: 'Why it was cancelled',
    earlier: 'Earlier cycles',
    cycle: 'Cycle {number}',
    reopenedOn: 'Reopened on',
    corrected: 'Corrected',
    reasonGiven: 'Reason',
    fieldsChanged: 'Changed: {fields}',
    events: {
      created: 'Added',
      updated: 'Changed',
      due_changed: 'Due date moved from {from} to {to}',
      completed: 'Completed',
      verified: 'Effectiveness checked',
      cancelled: 'Cancelled',
      reopened: 'Reopened',
      text_corrected: 'Text corrected',
    },
    fields: { title: 'title', description: 'description', ownerId: 'owner', orgUnitId: 'unit', dueOn: 'due date', strength: 'strength', hierarchy: 'hierarchy of controls', status: 'state', completionNote: 'what was done', verificationNote: 'what the check found', cancelReason: 'why it was cancelled', evidenceReference: 'where the evidence is kept', note: 'reason' },
    hierarchies: { elimination: 'Elimination', substitution: 'Substitution', engineering: 'Engineering controls', administrative: 'Administrative controls', protective_equipment: 'Personal protective equipment' },
    printedBy: 'Printed by {name} on {date}',
    pageOf: 'Page {page} of {pages}',
  },
  ar: {
    title: 'إجراء',
    description: 'الوصف',
    createdBy: 'جهة الإضافة',
    createdOn: 'تاريخ الإضافة',
    hierarchy: 'تسلسل الضوابط',
    details: 'التفاصيل',
    history: 'السجل',
    noHistory: 'لا شيء مسجّل.',
    completion: 'الإنجاز',
    completedBy: 'جهة الإنجاز',
    completedOn: 'تاريخ الإنجاز',
    listSeparator: '، ',
    check: 'التحقق من الفعالية',
    checkNote: 'نتيجة التحقق',
    notDue: 'لم يُجرَ بعد.',
    cancelled: 'الإلغاء',
    cancelReason: 'سبب الإلغاء',
    earlier: 'الدورات السابقة',
    cycle: 'الدورة {number}',
    reopenedOn: 'تاريخ إعادة الفتح',
    corrected: 'صُحِّح',
    reasonGiven: 'السبب',
    fieldsChanged: 'ما تغيّر: {fields}',
    events: {
      created: 'إضافة',
      updated: 'تعديل',
      due_changed: 'نقل موعد الاستحقاق من {from} إلى {to}',
      completed: 'إنجاز',
      verified: 'التحقق من الفعالية',
      cancelled: 'إلغاء',
      reopened: 'إعادة فتح',
      text_corrected: 'تصحيح نص',
    },
    fields: { title: 'العنوان', description: 'الوصف', ownerId: 'المسؤول', orgUnitId: 'الوحدة', dueOn: 'موعد الاستحقاق', strength: 'قوة الإجراء', hierarchy: 'تسلسل الضوابط', status: 'الحالة', completionNote: 'ما أُنجز', verificationNote: 'نتيجة التحقق', cancelReason: 'سبب الإلغاء', evidenceReference: 'مكان حفظ الدليل', note: 'السبب' },
    hierarchies: { elimination: 'الإزالة', substitution: 'الاستبدال', engineering: 'الضوابط الهندسية', administrative: 'الضوابط الإدارية', protective_equipment: 'معدات الوقاية الشخصية' },
    printedBy: 'طباعة: {name}، {date}',
    pageOf: 'الصفحة {page} من {pages}',
  },
  fr: {
    title: 'Action',
    description: 'Description',
    createdBy: 'Ajoutée par',
    createdOn: 'Ajoutée le',
    hierarchy: 'Hiérarchie des mesures',
    details: 'Détails',
    history: 'Historique',
    noHistory: 'Rien d’enregistré.',
    completion: 'Réalisation',
    completedBy: 'Réalisée par',
    completedOn: 'Réalisée le',
    listSeparator: ', ',
    check: 'Vérification de l’efficacité',
    checkNote: 'Constat de la vérification',
    notDue: 'Pas encore faite.',
    cancelled: 'Annulation',
    cancelReason: 'Motif de l’annulation',
    earlier: 'Cycles précédents',
    cycle: 'Cycle {number}',
    reopenedOn: 'Rouverte le',
    corrected: 'correction apportée',
    reasonGiven: 'Motif',
    fieldsChanged: 'Champs modifiés : {fields}',
    events: {
      created: 'Ajout',
      updated: 'Modification',
      due_changed: 'Déplacement de l’échéance du {from} au {to}',
      completed: 'Réalisation',
      verified: 'Vérification de l’efficacité',
      cancelled: 'Annulation',
      reopened: 'Réouverture',
      text_corrected: 'Correction d’un texte',
    },
    fields: { title: 'titre', description: 'description', ownerId: 'responsable', orgUnitId: 'unité', dueOn: 'échéance', strength: 'force', hierarchy: 'hiérarchie des mesures', status: 'état', completionNote: 'ce qui a été fait', verificationNote: 'constat de la vérification', cancelReason: 'motif de l’annulation', evidenceReference: 'lieu de conservation de la preuve', note: 'motif' },
    hierarchies: { elimination: 'Suppression', substitution: 'Substitution', engineering: 'Mesures techniques', administrative: 'Mesures organisationnelles', protective_equipment: 'Équipements de protection individuelle' },
    printedBy: 'Imprimé par {name} le {date}',
    pageOf: 'Page {page} sur {pages}',
  },
};

const fill = (t: string, v: Record<string, string>) => t.replace(/\{([a-zA-Z]+)\}/g, (all, k: string) => v[k] ?? all);
const FONT = `"Trustline Document", "DejaVu Sans", "Noto Sans", "Noto Naskh Arabic", sans-serif`;
const cssString = (text: string) => `"${text.replace(/[\\"]/g, (c) => `\\${c}`).replace(/[\n\r\f]/g, ' ')}"`;
const LRI = '⁦';
const PDI = '⁩';

/** An action as its page reads it (`GET /actions/:id`), the fields the print uses. */
export type PrintedAction = {
  reference: string;
  title: Localized;
  description: Localized | null;
  sourceType: string;
  source: { reference: string } | null;
  ownerId: string;
  orgUnitId: string | null;
  dueOn: string;
  originalDueOn: string;
  strength: string;
  hierarchy: string | null;
  status: string;
  overdue: boolean;
  createdBy: string;
  createdAt: Date | string;
  completedAt: Date | string | null;
  completedBy: string | null;
  completionNote: string | null;
  evidenceReference: string | null;
  checkRequired: boolean;
  checkDueOn: string | null;
  effectiveness: string | null;
  verifiedBy: string | null;
  verifiedAt: Date | string | null;
  verificationNote: string | null;
  cancelReason: string | null;
  events: { kind: string; actorId: string | null; occurredAt: Date | string; details: unknown; note: { text: string; corrected: boolean } | null }[];
  earlier: {
    status: string;
    completedAt: string | null;
    completedBy: string | null;
    completionNote: string | null;
    evidenceReference: string | null;
    effectiveness: string | null;
    verifiedBy: string | null;
    verifiedAt: string | null;
    verificationNote: string | null;
    cancelReason: string | null;
    reopenedAt: Date | string | null;
    corrected: boolean;
  }[];
  people: Record<string, Localized>;
  units: Record<string, Localized>;
};

/**
 * One action printed (quality review 6, A6): A4 portrait, one language.
 * Its source, owner, unit, first and current due dates, strength, its
 * history with the reasons as they now read, its completion, evidence and
 * effectiveness check, and the earlier cycles of a reopened action, with
 * corrected text only: text a correction replaced is never printed.
 */
export function actionPdfHtml(
  a: PrintedAction,
  o: { locale: Locale; defaultLocale: string; organization: Localized; zone: string; today: string; printedBy: Localized; fontFaces: string },
) {
  const w = ACTION_PDF_WORDING[o.locale];
  const t = TRACKER_WORDS[o.locale];
  const e = escapeHtml;
  const dir = directionOf(o.locale);
  const start = dir === 'rtl' ? 'right' : 'left';
  const end = dir === 'rtl' ? 'left' : 'right';
  const pick = (v: Localized | null | undefined) => (v ? pickText(v, o.locale, o.defaultLocale) : '');
  const person = (id: string | null | undefined) => (id ? pick(a.people[id]) : '');
  const ref = (v: string) => `${LRI}${v}${PDI}`;
  const day = (v: string | null | undefined) => (v ? wordDay(v, o.locale) : '');
  const moment = (v: Date | string | null | undefined) => (v ? momentIn(new Date(v), o.zone) : '');
  const paragraphs = (text: string | null) =>
    (text ?? '')
      .split(/\n{2,}/)
      .filter((p) => p.trim() !== '')
      .map((p) => `<p dir="auto">${e(p).replace(/\n/g, '<br>')}</p>`)
      .join('');
  // `typed`: text a person wrote (an evidence reference), isolated in its own direction (language review 19, M8).
  const rows = (pairs: ([string, string] | [string, string, 'typed'])[]) =>
    `<table class="head">${pairs
      .filter(([, v]) => v !== '')
      .map(([k, v, typed]) => `<tr><th scope="row">${e(k)}</th><td>${typed ? `<bdi>${e(v)}</bdi>` : e(v)}</td></tr>`)
      .join('')}</table>`;
  const status = (s: string) => t.statuses[s as keyof typeof t.statuses] ?? s;
  const effect = (s: string | null) => (s ? (t.effectivenesses[s as keyof typeof t.effectivenesses] ?? s) : '');

  const head = rows([
    [t.reference, ref(a.reference)],
    [t.source, `${t.sources[a.sourceType as keyof typeof t.sources] ?? a.sourceType}${a.source ? ` · ${ref(a.source.reference)}` : ''}`],
    [t.owner, person(a.ownerId)],
    [t.unit, a.orgUnitId ? pick(a.units[a.orgUnitId]) : t.wholeOrganization],
    [t.status, `${status(a.status)}${a.overdue ? ` · ${t.overdue}` : ''}`],
    [t.dueOn, day(a.dueOn)],
    [t.originalDueOn, day(a.originalDueOn)],
    [t.strength, t.strengths[a.strength as keyof typeof t.strengths] ?? a.strength],
    [w.hierarchy, a.hierarchy ? (w.hierarchies[a.hierarchy as keyof typeof w.hierarchies] ?? a.hierarchy) : ''],
    [w.createdBy, person(a.createdBy)],
    [w.createdOn, moment(a.createdAt)],
    [t.checkRequired, a.checkRequired ? t.yes : t.no],
  ]);

  const history = a.events.map((ev) => {
    const d = (ev.details ?? {}) as Record<string, unknown>;
    let what = w.events[ev.kind as keyof typeof w.events] ?? ev.kind;
    if (ev.kind === 'due_changed') {
      const from = (d.from ?? (d.dueOn as { from?: string } | undefined)?.from) as string | undefined;
      const to = (d.to ?? (d.dueOn as { to?: string } | undefined)?.to) as string | undefined;
      what = fill(what, { from: day(from), to: day(to) });
    } else if (ev.kind === 'updated' || ev.kind === 'text_corrected') {
      const fields = Object.keys(d).filter((k) => k in w.fields).map((k) => w.fields[k]);
      const named = typeof d.field === 'string' && d.field in w.fields ? [w.fields[d.field]] : [];
      const all = [...new Set([...fields, ...named])];
      if (all.length > 0) what = `${what}. ${fill(w.fieldsChanged, { fields: all.join(w.listSeparator) })}`;
    } else if (ev.kind === 'verified' && typeof d.outcome === 'string') {
      what = `${what}: ${effect(d.outcome)}`;
    }
    const note = ev.note ? `<div class="note"><strong>${e(w.reasonGiven)}${ev.note.corrected ? ` (${e(w.corrected)})` : ''}</strong>${paragraphs(ev.note.text)}</div>` : '';
    return `<tr><td class="when">${e(moment(ev.occurredAt))}</td><td>${e(person(ev.actorId))}</td><td>${e(what)}${note}</td></tr>`;
  });

  const completion =
    a.completedAt || a.completionNote
      ? `<h2>${e(w.completion)}</h2>${rows([
          [w.completedOn, moment(a.completedAt)],
          [w.completedBy, person(a.completedBy)],
          [t.evidenceReference, a.evidenceReference ?? '', 'typed'],
        ])}${a.completionNote ? `<h3>${e(t.completionNote)}</h3>${paragraphs(a.completionNote)}` : ''}`
      : '';
  const check =
    a.status === 'completed' || a.status === 'verified' || a.effectiveness
      ? `<h2>${e(w.check)}</h2>${
          a.effectiveness
            ? `${rows([
                [t.effectiveness, effect(a.effectiveness)],
                [t.checkedBy, person(a.verifiedBy)],
                [t.checkedOn, moment(a.verifiedAt)],
              ])}${a.verificationNote ? `<h3>${e(w.checkNote)}</h3>${paragraphs(a.verificationNote)}` : ''}`
            : `${rows([[t.checkDueOn, day(a.checkDueOn)]])}<p>${e(w.notDue)}</p>`
        }`
      : '';
  const cancelled = a.status === 'cancelled' && a.cancelReason ? `<h2>${e(w.cancelled)}</h2><h3>${e(w.cancelReason)}</h3>${paragraphs(a.cancelReason)}` : '';
  const earlier =
    a.earlier.length > 0
      ? `<h2>${e(w.earlier)}</h2>${a.earlier
          .map(
            (c, i) =>
              `<div class="cycle"><h3>${e(fill(w.cycle, { number: String(i + 1) }))}${c.corrected ? ` (${e(w.corrected)})` : ''}</h3>${rows([
                [t.status, status(c.status)],
                [w.completedOn, moment(c.completedAt)],
                [t.evidenceReference, c.evidenceReference ?? '', 'typed'],
                [t.effectiveness, effect(c.effectiveness)],
                [t.checkedBy, person(c.verifiedBy)],
                [w.reopenedOn, moment(c.reopenedAt)],
              ])}${c.completionNote ? `<h3>${e(t.completionNote)}</h3>${paragraphs(c.completionNote)}` : ''}${
                c.verificationNote ? `<h3>${e(w.checkNote)}</h3>${paragraphs(c.verificationNote)}` : ''
              }${c.cancelReason ? `<h3>${e(w.cancelReason)}</h3>${paragraphs(c.cancelReason)}` : ''}</div>`,
          )
          .join('')}`
      : '';

  const box = `font-family: ${FONT}; font-size: 8pt; color: #000; direction: ${dir};`;
  const pageOf = w.pageOf
    .split(/(\{page\}|\{pages\})/)
    .filter((p) => p !== '')
    .map((p) => (p === '{page}' ? 'counter(page)' : p === '{pages}' ? 'counter(pages)' : cssString(p)))
    .join(' ');
  return [
    '<!doctype html>',
    `<html lang="${o.locale}" dir="${dir}"><head><meta charset="utf-8">`,
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data:">`,
    `<title>${e(`${w.title} · ${a.reference}`)}</title><style>`,
    o.fontFaces,
    `@page { size: A4; margin: 18mm 16mm 20mm;
  @top-${start} { content: ${cssString(`${pick(o.organization)} · ${w.title} · ${a.reference}`)}; ${box} text-align: start; }
  @bottom-${start} { content: ${cssString(fill(w.printedBy, { name: pick(o.printedBy), date: wordDay(o.today, o.locale) }))}; ${box} text-align: start; vertical-align: top; }
  @bottom-${end} { content: ${pageOf}; ${box} text-align: ${end}; vertical-align: top; white-space: nowrap; } }`,
    `body { font-family: ${FONT}; font-size: 10pt; color: #000; margin: 0; } h1 { font-size: 15pt; margin: 0 0 1mm; } .ref { font-size: 10pt; margin: 0 0 3mm; } h2 { font-size: 12pt; margin: 6mm 0 2mm; break-after: avoid; } h3 { font-size: 10pt; margin: 3mm 0 1mm; break-after: avoid; }
table { border-collapse: collapse; width: 100%; } th, td { text-align: start; vertical-align: top; padding: 0.8mm 1.5mm; border-block-end: 0.2mm solid #999; }
.head th { white-space: nowrap; padding-inline-end: 4mm; width: 1%; } tr { break-inside: avoid; } .when { white-space: nowrap; width: 1%; } .note p { margin: 1mm 0; } .cycle { break-inside: avoid-page; }`,
    '</style></head><body>',
    `<p class="ref">${e(ref(a.reference))}</p>`,
    `<h1>${e(pick(a.title))}</h1>`,
    head,
    a.description ? `<h2>${e(w.description)}</h2>${paragraphs(pick(a.description))}` : '',
    completion,
    check,
    cancelled,
    `<h2>${e(w.history)}</h2>`,
    history.length > 0 ? `<table>${history.join('')}</table>` : `<p>${e(w.noHistory)}</p>`,
    earlier,
    '</body></html>',
    '',
  ].join('\n');
}
