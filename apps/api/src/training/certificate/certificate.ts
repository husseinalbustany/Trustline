import { escapeHtml } from '../../exports/html.js';
import { wordDay } from '../../i18n/dates.js';
import { directionOf, pickText, type Locale, type Localized } from '../../i18n/locales.js';
import { qrSvg } from '../../policies/pdf/qr.js';
import { CERTIFICATE_WORDING } from './wording.js';

const FONT = `"Trustline Document", "DejaVu Sans", "Noto Sans", "Noto Naskh Arabic", sans-serif`;
const LRI = '⁦';
const FSI = '⁨';
const PDI = '⁩';

/** A CSS string: quotes, backslashes and line breaks escaped. */
const cssString = (text: string) => `"${text.replace(/[\\"]/g, (c) => `\\${c}`).replace(/[\n\r\f]/g, ' ')}"`;
/** A code (a number, a link) set apart, left to right. */
const code = (v: string) => `${LRI}${v}${PDI}`;
/** Words set apart in their own direction. */
const words = (v: string) => `${FSI}${v}${PDI}`;

/** What one certificate is made from: one training record, as it stands. */
export type CertificatePage = {
  /** The page's language, then a second one side by side, if asked. */
  locales: Locale[];
  defaultLocale: string;
  organization: Localized;
  person: { name: Localized; employeeNumber: string | null };
  course: { name: Localized; code: string; version: number };
  how: 'online' | 'external' | 'session' | 'imported';
  external: { issuer: string | null; number: string | null };
  completedOn: string;
  expiresOn: string | null;
  /** Expired today, on the client's calendar. */
  expired: boolean;
  /** Of a version before one that needed retraining: it no longer counts (T14). */
  superseded: boolean;
  /** For a session: who taught it (quality review 5, T15). */
  trainers: Localized[];
  certificateNumber: string;
  contentHash: string;
  /** The certificate's page in Trustline, for the QR code. */
  link: string;
  /** The client's day it is printed. */
  today: string;
  fontFaces: string;
};

/**
 * One training record's certificate as a page of HTML for the shared
 * renderer (docs/specs/training.md, "Certificates"): the person, the course
 * as published in that version, its code and version, how it was done, the
 * day completed and the expiry, the certificate number with a QR code to
 * its page in Trustline, and a short form of the record's fingerprint. In
 * one language, or two side by side. An expired one carries "Expired on …"
 * across it. Complete in itself: nothing is loaded from anywhere.
 */
export function certificateHtml(page: CertificatePage): string {
  const [main] = page.locales;
  const w = CERTIFICATE_WORDING[main];
  const dir = directionOf(main);
  const start = dir === 'rtl' ? 'right' : 'left';
  const end = dir === 'rtl' ? 'left' : 'right';
  const e = escapeHtml;
  const pick = (v: Localized, l: Locale) => pickText(v, l, page.defaultLocale);
  const fill = (t: string, values: Record<string, string>) => t.replace(/\{([a-zA-Z]+)\}/g, (all, k: string) => values[k] ?? all);
  const short = page.contentHash.slice(0, 16);

  const block = (l: Locale) => {
    const lw = CERTIFICATE_WORDING[l];
    const rows: [string, string][] = [
      ...(page.person.employeeNumber ? [[lw.employeeNumber, code(page.person.employeeNumber)] as [string, string]] : []),
      [lw.code, code(page.course.code)],
      [lw.version, code(String(page.course.version))],
      [lw.how, lw.hows[page.how]],
      ...(page.how === 'external' && page.external.issuer ? [[lw.issuer, words(page.external.issuer)] as [string, string]] : []),
      ...(page.how === 'external' && page.external.number ? [[lw.issuerNumber, code(page.external.number)] as [string, string]] : []),
      ...(page.how === 'session' && page.trainers.length > 0
        ? [[lw.trainers, page.trainers.map((t) => words(pick(t, l))).join(lw.listSeparator)] as [string, string]]
        : []),
      [lw.completedOn, wordDay(page.completedOn, l)],
      [lw.expiresOn, page.expiresOn ? wordDay(page.expiresOn, l) : lw.noExpiry],
      [lw.number, code(page.certificateNumber)],
      [lw.fingerprint, code(short)],
    ];
    return `<section class="cert" lang="${l}" dir="${directionOf(l)}">
<p class="org">${e(pick(page.organization, l))}</p>
<h1>${e(lw.title)}</h1>
<p class="lead">${e(lw.certifies)}</p>
<p class="person">${e(words(pick(page.person.name, l)))}</p>
<p class="lead">${e(lw.completed)}</p>
<p class="course">${e(words(pick(page.course.name, l)))}</p>
<table>${rows.map(([k, v]) => `<tr><th scope="row">${e(k)}</th><td>${e(v)}</td></tr>`).join('')}</table>
<p class="check">${e(fill(lw.check, { link: code(page.certificateNumber) }))}</p>
</section>`;
  };

  const pageOf = w.pageOf
    .split(/(\{page\}|\{pages\})/)
    .filter((p) => p !== '')
    .map((p) => (p === '{page}' ? 'counter(page)' : p === '{pages}' ? 'counter(pages)' : cssString(p)))
    .join(' ');
  const box = `font-family: ${FONT}; font-size: 8pt; color: #000; direction: ${dir};`;
  const qr = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(qrSvg(page.link, 90))}`;
  const mark = page.superseded
    ? w.superseded
    : page.expired && page.expiresOn
      ? fill(w.expired, { date: wordDay(page.expiresOn, main) })
      : null;

  return [
    '<!doctype html>',
    `<html lang="${main}" dir="${dir}">`,
    '<head>',
    '<meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data:">`,
    `<title>${e(`${page.certificateNumber} · ${w.title}`)}</title>`,
    '<style>',
    page.fontFaces,
    `@page {
  size: A4${page.locales.length > 1 ? ' landscape' : ''};
  margin: ${page.locales.length > 1 ? '12mm 14mm 16mm' : '18mm 16mm 22mm'};
  @bottom-${start} { content: ${cssString(`${code(page.certificateNumber)} · ${fill(w.printedOn, { date: wordDay(page.today, main) })}`)}; ${box} text-align: start; vertical-align: top; }
  @bottom-${end} { content: ${pageOf}; ${box} text-align: ${end}; vertical-align: top; white-space: nowrap; }
}`,
    `body { font-family: ${FONT}; color: #000; margin: 0; }
.page { display: grid; grid-template-columns: repeat(${page.locales.length}, minmax(0, 1fr)); column-gap: 10mm; }
.cert { border: 0.6mm solid #000; padding: ${page.locales.length > 1 ? 5 : 8}mm; text-align: center; min-width: 0; overflow-wrap: anywhere; }
.org { font-size: 11pt; margin: 0 0 6mm; }
h1 { font-size: ${page.locales.length > 1 ? 16 : 22}pt; margin: 0 0 6mm; }
.lead { font-size: 10pt; margin: 2mm 0; }
.person { font-size: ${page.locales.length > 1 ? 14 : 18}pt; font-weight: 700; margin: 2mm 0 4mm; }
.course { font-size: ${page.locales.length > 1 ? 12 : 15}pt; font-weight: 700; margin: 2mm 0 6mm; }
table { margin: 0 auto; border-collapse: collapse; font-size: 9.5pt; }
th, td { text-align: start; padding-block: 1mm; padding-inline: 0 4mm; vertical-align: top; }
th { font-weight: 700; white-space: nowrap; }
.check { font-size: 8.5pt; margin: 6mm 0 0; }
.qr { display: block; width: ${page.locales.length > 1 ? 22 : 30}mm; height: ${page.locales.length > 1 ? 22 : 30}mm; margin: ${page.locales.length > 1 ? 4 : 8}mm auto 0; }
.mark { position: fixed; inset: 0; display: flex; align-items: center; justify-content: center; pointer-events: none; }
.mark p { transform: rotate(-30deg); border: 2mm solid rgba(180, 0, 0, 0.35); color: rgba(180, 0, 0, 0.35); font-size: 32pt; font-weight: 700; padding: 4mm 8mm; }`,
    '</style>',
    '</head>',
    '<body>',
    mark ? `<div class="mark" aria-hidden="true"><p>${e(mark)}</p></div>` : '',
    `<div class="page">${page.locales.map(block).join('')}</div>`,
    `<img class="qr" alt="" src="${qr}">`,
    '</body>',
    '</html>',
    '',
  ].join('\n');
}
