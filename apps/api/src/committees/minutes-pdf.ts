import { escapeHtml } from '../exports/html.js';
import { wordDay, wordMonth } from '../i18n/dates.js';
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
  noPack: string;
  present: string;
  apologies: string;
  absent: string;
  inAttendance: string;
  nobody: string;
  quorum: string;
  quorumMet: string;
  quorumNotMet: string;
  preparedBy: string;
  mattersArising: string;
  noMatters: string;
  items: string;
  discussion: string;
  /** The records the item discussed (quality review 8, should-fix 2): their references only. */
  recordsDiscussed: string;
  decision: string;
  noted: string;
  actions: string;
  addedAfterSigning: string;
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

// Language review 16 (H1-H3, M2-M4): the committee pack is «تقرير اللجنة»,
// the due date «موعد الاستحقاق», the signature a noun pattern, and the
// status words those of the screens.
export const MINUTES_WORDING: Record<Locale, MinutesWording> = {
  en: {
    title: 'Minutes',
    committee: 'Committee',
    reference: 'Reference',
    day: 'Date',
    place: 'Place',
    pack: 'Pack presented',
    packOf: 'Committee pack {number}, {month}',
    noPack: 'None',
    present: 'Present',
    apologies: 'Apologies',
    absent: 'Absent',
    inAttendance: 'In attendance',
    nobody: 'None',
    quorum: 'Quorum',
    quorumMet: 'Members present: {present}; quorum: {required}. Quorum met.',
    quorumNotMet: 'Members present: {present}; quorum: {required}. Quorum not met.',
    preparedBy: 'Prepared by',
    mattersArising: 'Matters arising',
    noMatters: 'No open action from earlier meetings.',
    items: 'Items',
    discussion: 'Discussion',
    recordsDiscussed: 'Records discussed',
    decision: 'Decision',
    noted: 'Noted; no decision.',
    actions: 'Actions arising',
    addedAfterSigning: 'Actions added after the minutes were signed, not part of them: {count}',
    action: 'Action',
    owner: 'Owner',
    due: 'Due date',
    status: 'Status',
    overdue: 'Overdue',
    statuses: { open: 'Open', in_progress: 'In progress', completed: 'Completed', verified: 'Effectiveness checked', cancelled: 'Cancelled' },
    signedBy: 'Signed by {name}, chair, on {time}.',
    fingerprint: 'Fingerprint (SHA-256)',
    printedOn: 'Printed on {date}',
    pageOf: 'Page {page} of {pages}',
  },
  ar: {
    title: 'محضر الاجتماع',
    committee: 'اللجنة',
    reference: 'المرجع',
    day: 'تاريخ الاجتماع',
    place: 'المكان',
    pack: 'تقرير اللجنة المعروض',
    packOf: 'تقرير اللجنة {number}، {month}',
    noPack: 'لا يوجد',
    present: 'الحضور',
    apologies: 'الاعتذار',
    absent: 'الغياب',
    inAttendance: 'الحاضرون من غير الأعضاء',
    nobody: 'لا أحد',
    quorum: 'النصاب',
    quorumMet: 'الأعضاء الحاضرون: {present}، والنصاب: {required}. النصاب مكتمل.',
    quorumNotMet: 'الأعضاء الحاضرون: {present}، والنصاب: {required}. النصاب غير مكتمل.',
    preparedBy: 'إعداد',
    mattersArising: 'متابعة الإجراءات السابقة',
    noMatters: 'لا توجد إجراءات مفتوحة من الاجتماعات السابقة.',
    items: 'البنود',
    discussion: 'المناقشة',
    recordsDiscussed: 'السجلات التي نوقشت',
    decision: 'القرار',
    noted: 'أُحيط به علمًا؛ دون قرار.',
    actions: 'الإجراءات المترتبة على القرار',
    addedAfterSigning: 'إجراءات أُضيفت بعد توقيع المحضر ولا تدخل فيه: {count}',
    action: 'الإجراء',
    owner: 'المسؤول',
    due: 'موعد الاستحقاق',
    status: 'الحالة',
    overdue: 'متأخر',
    statuses: { open: 'مفتوح', in_progress: 'قيد التنفيذ', completed: 'منجز', verified: 'تُحقّق من فعاليته', cancelled: 'ملغى' },
    signedBy: 'التوقيع: {name}، رئاسة اللجنة، {time}.',
    fingerprint: 'البصمة الرقمية (SHA-256)',
    printedOn: 'طُبع في {date}',
    pageOf: 'الصفحة {page} من {pages}',
  },
  fr: {
    title: 'Procès-verbal',
    committee: 'Comité',
    reference: 'Référence',
    day: 'Date',
    place: 'Lieu',
    pack: 'Dossier présenté',
    packOf: 'Dossier du comité {number}, {month}',
    noPack: 'Aucun',
    present: 'Présents',
    apologies: 'Excusés',
    absent: 'Absents',
    inAttendance: 'Assistent également',
    nobody: 'Aucun',
    quorum: 'Quorum',
    quorumMet: 'Membres présents : {present} ; quorum : {required}. Quorum atteint.',
    quorumNotMet: 'Membres présents : {present} ; quorum : {required}. Quorum non atteint.',
    preparedBy: 'Rédaction',
    mattersArising: 'Suivi des actions',
    noMatters: 'Aucune action ouverte des réunions précédentes.',
    items: 'Points',
    discussion: 'Discussion',
    recordsDiscussed: 'Dossiers examinés',
    decision: 'Décision',
    noted: 'Pris acte ; pas de décision.',
    actions: 'Actions décidées',
    addedAfterSigning: 'Actions ajoutées après la signature du procès-verbal, qui n’en font pas partie : {count}',
    action: 'Action',
    owner: 'Responsable',
    due: 'Échéance',
    status: 'Statut',
    overdue: 'En retard',
    statuses: { open: 'Ouverte', in_progress: 'En cours', completed: 'Terminée', verified: 'Efficacité vérifiée', cancelled: 'Annulée' },
    signedBy: 'Signé par {name}, présidence du comité, le {time}.',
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
  /** `HH:mm` on the client's clock, when the meeting was given a time. */
  startsAtTime?: string | null;
  place: Localized | null;
  pack: { number: string; month: string } | null;
  attendees: { name: Localized | null; status: string }[];
  inAttendance: { name: Localized | string | null }[];
  quorum: { required: number | null; present: number; met: boolean | null } | null;
  preparedBy: { name: Localized | null } | null;
  addedAfterSigning: number;
  mattersArising: ActionLine[];
  items: { position: number; title: Localized; discussion: Localized | null; decision: Localized | null; records?: { reference: string }[]; actions: ActionLine[] }[];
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
  // Joined as each language joins a list (language review 16, L10).
  const list = (items: string[]) => (items.length === 0 ? w.nobody : new Intl.ListFormat(o.locale, { type: 'unit' }).format(items));
  const names = (status: string) => list(m.attendees.filter((a) => a.status === status).map((a) => pick(a.name)));
  const guest = (g: { name: Localized | string | null }) => (typeof g.name === 'string' ? g.name : pick(g.name));
  const box = `font-family: ${FONT}; font-size: 8pt; color: #000; direction: ${dir};`;
  const pageOf = w.pageOf
    .split(/(\{page\}|\{pages\})/)
    .filter((p) => p !== '')
    .map((p) => (p === '{page}' ? 'counter(page)' : p === '{pages}' ? 'counter(pages)' : cssString(p)))
    .join(' ');
  const header = [
    [w.committee, pick(m.committee.name)],
    [w.reference, ref(m.reference)],
    [w.day, m.startsAtTime ? `${wordDay(m.meetingOn, o.locale)} · ${ref(m.startsAtTime)}` : wordDay(m.meetingOn, o.locale)],
    ...(m.place ? [[w.place, pick(m.place)]] : []),
    [w.pack, m.pack ? fill(w.packOf, { number: ref(m.pack.number), month: wordMonth(m.pack.month, o.locale) }) : w.noPack],
    [w.present, names('present')],
    [w.apologies, names('apologies')],
    ...(m.attendees.some((a) => a.status === 'absent') ? [[w.absent, names('absent')]] : []),
    ...(m.inAttendance.length > 0 ? [[w.inAttendance, list(m.inAttendance.map(guest))]] : []),
    ...(m.quorum && m.quorum.required !== null
      ? [[w.quorum, fill(m.quorum.met ? w.quorumMet : w.quorumNotMet, { present: String(m.quorum.present), required: String(m.quorum.required) })]]
      : []),
    ...(m.preparedBy ? [[w.preparedBy, pick(m.preparedBy.name)]] : []),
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
          i.records && i.records.length > 0 ? `<h4>${e(w.recordsDiscussed)}</h4><p>${e(list(i.records.map((r) => ref(r.reference))))}</p>` : ''
        }${
          i.discussion ? `<h4>${e(w.discussion)}</h4>${paragraphs(i.discussion)}` : ''
        }<h4>${e(w.decision)}</h4>${i.decision ? paragraphs(i.decision) : `<p>${e(w.noted)}</p>`}${
          i.actions.length > 0 ? `<h4>${e(w.actions)}</h4>${actionTable(i.actions)}` : ''
        }</div>`,
    ),
    m.addedAfterSigning > 0 ? `<p>${e(fill(w.addedAfterSigning, { count: String(m.addedAfterSigning) }))}</p>` : '',
    m.signedBy && m.signedAt ? `<p>${e(fill(w.signedBy, { name: pick(m.signedBy.name), time: momentIn(new Date(m.signedAt), o.zone) }))}</p>` : '',
    `<table class="head"><tr><th scope="row">${e(w.fingerprint)}</th><td class="hash">${e(m.contentHash ?? '')}</td></tr></table>`,
    '</body></html>',
    '',
  ].join('\n');
}
