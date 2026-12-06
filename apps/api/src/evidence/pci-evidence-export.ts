import { ACTION_PDF_WORDING } from '../actions/action-pdf.js';
import { escapeHtml } from '../exports/html.js';
import { wordDay } from '../i18n/dates.js';
import { directionOf, pickText, type Locale, type Localized } from '../i18n/locales.js';
import { csv, type Cell } from '../policies/csv.js';
import type { EvidenceKind, EvidenceRecord } from './pci-evidence.service.js';
import { EVIDENCE_WORDING } from './wording.js';

/**
 * The PCI DSS evidence view as a file (docs/specs/pci-evidence-view.md,
 * decision 11): the same requirements and the same records the reader is
 * shown on the page, never more, as a CSV for a working paper and as a PDF
 * for the file. Both open with whose records they are, the day, who took
 * the file out, and the sentence the page opens with: this lists records,
 * it does not say a requirement is met.
 */
export type ExportedEvidence = {
  hidden: readonly EvidenceKind[];
  truncated: boolean;
  requirements: { number: string; items: { ref: string; records: EvidenceRecord[] }[] }[];
};

export type EvidenceFileOptions = {
  locale: Locale;
  defaultLocale: string;
  organization: Localized;
  /** The client's day, `2026-12-05`. */
  today: string;
  reader: Localized;
};

const fill = (t: string, v: Record<string, string | number>) => t.replace(/\{([a-zA-Z]+)\}/g, (all, k: string) => (k in v ? String(v[k]) : all));
const LRI = '⁦';
const PDI = '⁩';

/** A record's state in words, as the page says it. */
export function stateOf(r: EvidenceRecord, locale: Locale, day: (d: string) => string = (d) => d): string {
  const w = EVIDENCE_WORDING[locale];
  if (r.kind === 'incident') {
    const n = r.notices ?? { sent: 0, pending: 0, overdue: 0, notRequired: 0 };
    const parts = [(w.incidentStatus as Record<string, string>)[r.status] ?? r.status];
    if (r.major) parts.unshift(w.incident.major);
    if (n.sent + n.pending + n.notRequired > 0) parts.push(fill(w.incident.notices, n));
    if (n.overdue > 0) parts.push(fill(w.incident.overdue, { n: n.overdue }));
    return parts.join(w.separator);
  }
  if (r.kind === 'provider' && r.responsibility) {
    return fill(w.responsible, { who: (w.responsibility as Record<string, string>)[r.responsibility] ?? r.responsibility });
  }
  const words = ((w.status as Record<string, Record<string, string>>)[r.kind] ?? {}) as Record<string, string>;
  const parts = [words[r.status] ?? r.status];
  if (r.kind === 'check' && r.lastPerformed?.performedOn) {
    // The day it was performed, and, recorded later, the day it was recorded (compliance calendar, decision 12).
    const p = r.lastPerformed;
    parts.push(fill(w.lastPerformed, { date: day(p.performedOn!) }));
    if (p.recordedLate && p.recordedOn) parts.push(fill(w.recordedLate, { date: day(p.recordedOn) }));
    if (!p.signed) parts.push(w.awaitingReview);
  }
  if (r.kind === 'check' && r.nextDueOn && r.status === 'active') parts.push(fill(w.nextDue, { date: day(r.nextDueOn) }));
  return parts.join(w.separator);
}

/** The lines every file opens with: label and value, or one sentence. */
function opening(view: ExportedEvidence, o: EvidenceFileOptions, day: string): string[][] {
  const w = EVIDENCE_WORDING[o.locale];
  const pick = (t: Localized) => pickText(t, o.locale, o.defaultLocale);
  const lines = [[w.organization, pick(o.organization)], [w.date, day], [w.reader, pick(o.reader)], [w.note], [w.scope]];
  if (view.hidden.length > 0) lines.push([fill(w.hidden, { kinds: view.hidden.map((k) => w.kinds[k]).join(w.listSeparator) })]);
  if (view.truncated) lines.push([w.truncated]);
  return lines;
}

/** The CSV: the opening lines, a blank line, then one line per record; a part with no record has a line saying so. */
export function evidenceCsv(view: ExportedEvidence, o: EvidenceFileOptions): string {
  const w = EVIDENCE_WORDING[o.locale];
  const pick = (t: Localized) => pickText(t, o.locale, o.defaultLocale);
  const titles = w.requirements as Record<string, string>;
  const rows: Cell[][] = [...opening(view, o, o.today), [], [w.headings.requirement, w.headings.part, w.headings.kind, w.headings.reference, w.headings.title, w.headings.state]];
  for (const requirement of view.requirements) {
    for (const item of requirement.items) {
      if (item.records.length === 0) rows.push([titles[requirement.number] ?? requirement.number, item.ref, null, null, null, w.nothing]);
      for (const r of item.records) rows.push([titles[requirement.number] ?? requirement.number, item.ref, w.kind[r.kind], r.reference, pick(r.title), stateOf(r, o.locale)]);
    }
  }
  return csv([w.title], rows);
}

const FONT = `"Trustline Document", "DejaVu Sans", "Noto Sans", "Noto Naskh Arabic", sans-serif`;
const cssString = (text: string) => `"${text.replace(/[\\"]/g, (c) => `\\${c}`).replace(/[\n\r\f]/g, ' ')}"`;

/** The page the renderer prints: a table per requirement. */
export function evidencePdfHtml(view: ExportedEvidence, o: EvidenceFileOptions & { fontFaces: string }): string {
  const w = EVIDENCE_WORDING[o.locale];
  const printed = ACTION_PDF_WORDING[o.locale];
  const e = escapeHtml;
  const dir = directionOf(o.locale);
  const start = dir === 'rtl' ? 'right' : 'left';
  const end = dir === 'rtl' ? 'left' : 'right';
  const pick = (t: Localized) => pickText(t, o.locale, o.defaultLocale);
  const day = (d: string) => wordDay(d, o.locale);
  const ref = (v: string) => `${LRI}${v}${PDI}`;
  const titles = w.requirements as Record<string, string>;
  const [organization, date, reader, ...sentences] = opening(view, o, day(o.today));
  const head = `<table class="head">${[organization, date, reader].map(([label, value]) => `<tr><th>${e(label)}</th><td dir="auto">${e(value)}</td></tr>`).join('')}</table>`;
  const sections = view.requirements.map((requirement) => {
    const lines = requirement.items.flatMap((item) =>
      item.records.length === 0
        ? [`<tr><td class="num">${e(ref(item.ref))}</td><td colspan="4" class="none">${e(w.nothing)}</td></tr>`]
        : item.records.map(
            (r) =>
              `<tr><td class="num">${e(ref(item.ref))}</td><td>${e(w.kind[r.kind])}</td><td class="num">${e(ref(r.reference))}</td><td dir="auto">${e(pick(r.title))}</td><td>${e(stateOf(r, o.locale, day))}</td></tr>`,
          ),
    );
    return `<h2>${e(titles[requirement.number] ?? requirement.number)}</h2><table class="list"><thead><tr><th>${e(w.headings.part)}</th><th>${e(w.headings.kind)}</th><th>${e(w.headings.reference)}</th><th>${e(w.headings.title)}</th><th>${e(w.headings.state)}</th></tr></thead><tbody>${lines.join('')}</tbody></table>`;
  });
  const box = `font-family: ${FONT}; font-size: 8pt; color: #000; direction: ${dir};`;
  const pageOf = printed.pageOf
    .split(/(\{page\}|\{pages\})/)
    .filter((p) => p !== '')
    .map((p) => (p === '{page}' ? 'counter(page)' : p === '{pages}' ? 'counter(pages)' : cssString(p)))
    .join(' ');
  return [
    '<!doctype html>',
    `<html lang="${o.locale}" dir="${dir}"><head><meta charset="utf-8">`,
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data:">`,
    `<title>${e(w.title)}</title><style>`,
    o.fontFaces,
    `@page { size: A4; margin: 18mm 14mm 20mm;
  @top-${start} { content: ${cssString(`${pick(o.organization)} · ${w.title}`)}; ${box} text-align: start; }
  @bottom-${start} { content: ${cssString(fill(printed.printedBy, { name: pick(o.reader), date: day(o.today) }))}; ${box} text-align: start; vertical-align: top; }
  @bottom-${end} { content: ${pageOf}; ${box} text-align: ${end}; vertical-align: top; white-space: nowrap; } }`,
    `body { font-family: ${FONT}; font-size: 9pt; color: #000; margin: 0; } h1 { font-size: 15pt; margin: 0 0 2mm; } h2 { font-size: 11pt; margin: 6mm 0 2mm; break-after: avoid; } p { margin: 1.5mm 0; }
table { border-collapse: collapse; width: 100%; } th, td { text-align: start; vertical-align: top; padding: 0.8mm 1.5mm; border-block-end: 0.2mm solid #999; }
.head { width: auto; margin: 2mm 0; } .head th { white-space: nowrap; padding-inline-end: 4mm; } .note { font-weight: 700; } tr { break-inside: avoid; } thead { display: table-header-group; }
.num { white-space: nowrap; width: 1%; } .none { color: #444; }`,
    '</style></head><body>',
    `<h1>${e(w.title)}</h1>`,
    head,
    ...sentences.map(([text], i) => `<p${i === 0 ? ' class="note"' : ''}>${e(text)}</p>`),
    ...sections,
    '</body></html>',
    '',
  ].join('\n');
}
