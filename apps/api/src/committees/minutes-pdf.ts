import { escapeHtml } from '../exports/html.js';
import { wordDay } from '../i18n/dates.js';
import { directionOf, pickText, type Locale, type Localized } from '../i18n/locales.js';
import { momentIn } from '../i18n/time-zones.js';

export type MinutesWording = {
  title: string;
  committee: string;
  reference: string;
  day: string;
  place: string;
  pack: string;
  packOf: string;
  present: string;
  apologies: string;
  nobody: string;
  mattersArising: string;
  noMatters: string;
  items: string;
  discussion: string;
  decision: string;
  noted: string;
  actions: string;
  action: string;
  owner: string;
  due: string;
  status: string;
  overdue: string;
  statuses: { open: string; in_progress: string; completed: string; verified: string; cancelled: string };
  signedBy: string;
  fingerprint: string;
  printedOn: string;
  pageOf: string;
};

export const MINUTES_WORDING: Record<Locale, MinutesWording> = {
  en: {
    title: 'Minutes',
    committee: 'Committee',
    reference: 'Reference',
    day: 'Meeting',
    place: 'Place',
    pack: 'Pack presented',
    packOf: 'Committee pack {number}, {month}',
    present: 'Present',
    apologies: 'Apologies',
    nobody: 'None',
    mattersArising: 'Matters arising',
    noMatters: 'No open action from earlier meetings.',
    items: 'Items',
    discussion: 'Discussion',
    decision: 'Decision',
    noted: 'Noted; no decision.',
    actions: 'Actions arising',
    action: 'Action',
    owner: 'Owner',
    due: 'Due',
    status: 'Status',
    overdue: 'Overdue',
    statuses: { open: 'Open', in_progress: 'In progress', completed: 'Completed', verified: 'Verified', cancelled: 'Cancelled' },
    signedBy: 'Signed by {name}, chair, on {time}.',
    fingerprint: 'Fingerprint (SHA-256)',
    printedOn: 'Printed on {date}',
    pageOf: 'Page {page} of {pages}',
  },
  ar: {
    title: 'محضر الاجتماع',
    committee: 'اللجنة',
    reference: 'المرجع',
    day: 'الاجتماع',
    place: 'المكان',
    pack: 'الحزمة المعروضة',
    packOf: 'حزمة اللجنة {number}، {month}',
    present: 'الحاضرون',
    apologies: 'المعتذرون',
    nobody: 'لا أحد',
    mattersArising: 'المسائل الناشئة',
    noMatters: 'لا توجد إجراءات مفتوحة من الاجتماعات السابقة.',
    items: 'البنود',
    discussion: 'المناقشة',
    decision: 'القرار',
    noted: 'أُحيط به علمًا؛ دون قرار.',
    actions: 'الإجراءات الناشئة',
    action: 'الإجراء',
    owner: 'المسؤول',
    due: 'تاريخ الاستحقاق',
    status: 'الحالة',
    overdue: 'متأخر',
    statuses: { open: 'مفتوح', in_progress: 'قيد التنفيذ', completed: 'منجز', verified: 'تم التحقق منه', cancelled: 'ملغى' },
    signedBy: 'وقّعه {name}، رئيس اللجنة، في {time}.',
    fingerprint: 'البصمة (SHA-256)',
    printedOn: 'طُبع في {date}',
    pageOf: 'الصفحة {page} من {pages}',
  },
  fr: {
    title: 'Procès-verbal',
    committee: 'Comité',
    reference: 'Référence',
    day: 'Réunion',
    place: 'Lieu',
    pack: 'Dossier présenté',
    packOf: 'Dossier du comité {number}, {month}',
    present: 'Présents',
    apologies: 'Excusés',
    nobody: 'Aucun',
    mattersArising: 'Suivi des actions',
    noMatters: 'Aucune action ouverte des réunions précédentes.',
    items: 'Points',
    discussion: 'Discussion',
    decision: 'Décision',
    noted: 'Pris acte ; pas de décision.',
    actions: 'Actions décidées',
    action: 'Action',
    owner: 'Responsable',
    due: 'Échéance',
    status: 'Statut',
    overdue: 'En retard',
    statuses: { open: 'Ouverte', in_progress: 'En cours', completed: 'Terminée', verified: 'Vérifiée', cancelled: 'Annulée' },
    signedBy: 'Signé par {name}, président, le {time}.',
    fingerprint: 'Empreinte (SHA-256)',
    printedOn: 'Imprimé le {date}',
    pageOf: 'Page {page} sur {pages}',
  },
};

const fill = (t: string, v: Record<string, string>) => t.replace(/\{([a-zA-Z]+)\}/g, (all, k: string) => v[k] ?? all);
const FONT = `"Trustline Document", "DejaVu Sans", "Noto Sans", "Noto Naskh Arabic", sans-serif`;
const cssString = (text: string) => `"${text.replace(/[\\"]/g, (c) => `\\${c}`).replace(/[\n\r\f]/g, ' ')}"`;
const LRI = '⁦';
const PDI = '⁩';

type ActionLine = { reference: string; title: Localized; owner: { name: Localized | null }; dueOn: string; status: string; overdue: boolean };

export type SignedMinutes = {
  reference: string;
  committee: { name: Localized };
  meetingOn: string;
  place: Localized | null;
  pack: { number: string; month: string } | null;
  attendees: { name: Localized | null; status: string }[];
  mattersArising: ActionLine[];
  items: { position: number; title: Localized; discussion: Localized | null; decision: Localized | null; actions: ActionLine[] }[];
  signedBy: { name: Localized | null } | null;
  signedAt: string | null;
  contentHash: string | null;
};

/** The signed minutes as a PDF page (docs/specs/committees.md, decision 10): A4 portrait, one language. */
export function minutesPdfHtml(m: SignedMinutes, o: { locale: Locale; defaultLocale: string; organization: Localized; zone: string; today: string; fontFaces: string }) {
  const w = MINUTES_WORDING[o.locale];
  const e = escapeHtml;
  const dir = directionOf(o.locale);
  const start = dir === 'rtl' ? 'right' : 'left';
  const end = dir === 'rtl' ? 'left' : 'right';
  const pick = (v: Localized | null | undefined) => (v ? pickText(v, o.locale, o.defaultLocale) : '');
  const ref = (v: string) => `${LRI}${v}${PDI}`;
  const paragraphs = (v: Localized | null) =>
    pick(v)
      .split(/\n{2,}/)
      .filter((p) => p.trim() !== '')
      .map((p) => `<p>${e(p).replace(/\n/g, '<br>')}</p>`)
      .join('');
  const actionTable = (rows: ActionLine[]) =>
    `<table><thead><tr>${[w.reference, w.action, w.owner, w.due, w.status].map((h) => `<th scope="col">${e(h)}</th>`).join('')}</tr></thead><tbody>${rows
      .map(
        (a) =>
          `<tr><td>${e(ref(a.reference))}</td><td>${e(pick(a.title))}</td><td>${e(pick(a.owner.name))}</td><td>${e(wordDay(a.dueOn, o.locale))}</td><td>${e(
            `${w.statuses[a.status as keyof MinutesWording['statuses']] ?? a.status}${a.overdue ? ` · ${w.overdue}` : ''}`,
          )}</td></tr>`,
      )
      .join('')}</tbody></table>`;
  const names = (status: string) =>
    m.attendees
      .filter((a) => a.status === status)
      .map((a) => pick(a.name))
      .join(', ') || w.nobody;
  const box = `font-family: ${FONT}; font-size: 8pt; color: #000; direction: ${dir};`;
  const pageOf = w.pageOf
    .split(/(\{page\}|\{pages\})/)
    .filter((p) => p !== '')
    .map((p) => (p === '{page}' ? 'counter(page)' : p === '{pages}' ? 'counter(pages)' : cssString(p)))
    .join(' ');
  const header = [
    [w.committee, pick(m.committee.name)],
    [w.reference, ref(m.reference)],
    [w.day, wordDay(m.meetingOn, o.locale)],
    ...(m.place ? [[w.place, pick(m.place)]] : []),
    [w.pack, m.pack ? fill(w.packOf, { number: ref(m.pack.number), month: m.pack.month }) : w.nobody],
    [w.present, names('present')],
    [w.apologies, names('apologies')],
  ];
  return [
    '<!doctype html>',
    `<html lang="${o.locale}" dir="${dir}"><head><meta charset="utf-8">`,
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data:">`,
    `<title>${e(`${w.title} · ${m.reference}`)}</title><style>`,
    o.fontFaces,
    `@page { size: A4; margin: 18mm 16mm 20mm;
  @top-${start} { content: ${cssString(`${pick(o.organization)} · ${w.title} · ${m.reference}`)}; ${box} text-align: start; }
  @bottom-${start} { content: ${cssString(fill(w.printedOn, { date: wordDay(o.today, o.locale) }))}; ${box} text-align: start; vertical-align: top; }
  @bottom-${end} { content: ${pageOf}; ${box} text-align: ${end}; vertical-align: top; white-space: nowrap; } }`,
    `body { font-family: ${FONT}; font-size: 10pt; color: #000; margin: 0; } h1 { font-size: 16pt; margin: 0 0 3mm; } h2 { font-size: 12pt; margin: 6mm 0 2mm; break-after: avoid; } h3 { font-size: 10.5pt; margin: 4mm 0 1mm; break-after: avoid; } h4 { font-size: 9.5pt; margin: 2mm 0 1mm; }
table { border-collapse: collapse; width: 100%; } th, td { text-align: start; vertical-align: top; padding: 0.8mm 1.5mm; border-block-end: 0.2mm solid #999; }
thead th { border-block-end: 0.4mm solid #000; } tr { break-inside: avoid; } .head th { white-space: nowrap; padding-inline-end: 4mm; width: 1%; }
.hash { font-family: "DejaVu Sans Mono", monospace; direction: ltr; unicode-bidi: isolate; overflow-wrap: anywhere; } .item { break-inside: avoid-page; }`,
    '</style></head><body>',
    `<h1>${e(w.title)}</h1>`,
    `<table class="head">${header.map(([k, v]) => `<tr><th scope="row">${e(k)}</th><td>${e(v)}</td></tr>`).join('')}</table>`,
    `<h2>${e(w.mattersArising)}</h2>`,
    m.mattersArising.length === 0 ? `<p>${e(w.noMatters)}</p>` : actionTable(m.mattersArising),
    `<h2>${e(w.items)}</h2>`,
    ...m.items.map(
      (i) =>
        `<div class="item"><h3>${e(`${i.position}. ${pick(i.title)}`)}</h3>${
          i.discussion ? `<h4>${e(w.discussion)}</h4>${paragraphs(i.discussion)}` : ''
        }<h4>${e(w.decision)}</h4>${i.decision ? paragraphs(i.decision) : `<p>${e(w.noted)}</p>`}${
          i.actions.length > 0 ? `<h4>${e(w.actions)}</h4>${actionTable(i.actions)}` : ''
        }</div>`,
    ),
    m.signedBy && m.signedAt ? `<p>${e(fill(w.signedBy, { name: pick(m.signedBy.name), time: momentIn(new Date(m.signedAt), o.zone) }))}</p>` : '',
    `<table class="head"><tr><th scope="row">${e(w.fingerprint)}</th><td class="hash">${e(m.contentHash ?? '')}</td></tr></table>`,
    '</body></html>',
    '',
  ].join('\n');
}
