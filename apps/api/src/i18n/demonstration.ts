import { directionOf, SUPPORTED_LOCALES, type Locale } from './locales.js';

/**
 * What every page, PDF and export of a demonstration client says
 * (docs/specs/demonstration-clients.md): its records are invented, and are
 * not real compliance evidence. The web app's dictionaries hold the same
 * sentence (`shell.demonstration`).
 */
export const DEMONSTRATION_NOTICE: Record<Locale, string> = {
  en: 'Demonstration data: the records here are invented for a demonstration and are not real compliance evidence.',
  ar: 'بيانات للعرض التوضيحي: السجلات هنا وهمية أُعِدّت لغرض العرض التوضيحي، وليست دليلًا فعليًا على الامتثال.',
  fr: 'Données de démonstration : les enregistrements présentés ici sont inventés pour une démonstration et ne constituent pas de véritables preuves de conformité.',
};

/** The word laid faintly across every page of a demonstration client's PDF. */
export const DEMONSTRATION_MARK: Record<Locale, string> = {
  en: 'DEMONSTRATION',
  ar: 'عرض توضيحي',
  fr: 'DÉMONSTRATION',
};

const localeOf = (locale: string | null | undefined): Locale =>
  (SUPPORTED_LOCALES as readonly string[]).includes(locale ?? '') ? (locale as Locale) : 'en';

export const demonstrationNotice = (locale: string | null | undefined) => DEMONSTRATION_NOTICE[localeOf(locale)];

const escape = (value: string) =>
  value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');

/**
 * The notice as a block for the top of a page Trustline writes, in the
 * page's language and direction: styled inline, so that it needs nothing
 * from the page's own style, and holding no script.
 */
export function demonstrationNoticeHtml(locale: string | null | undefined): string {
  const l = localeOf(locale);
  return (
    `<div role="note" lang="${l}" dir="${directionOf(l)}" data-demonstration="notice" ` +
    `style="border:2px solid #b45309;background:#fff7ed;color:#7c2d12;padding:6px 10px;margin:0 0 12px;font-weight:700;font-size:10pt;line-height:1.4;text-align:start;break-inside:avoid">` +
    `${escape(DEMONSTRATION_NOTICE[l])}</div>`
  );
}

/**
 * A page made into a demonstration client's: the notice at the top of its
 * first page, and, for print, the mark laid faintly across every page
 * (a fixed element is printed on each page). The language is the page's
 * own (`<html lang>`). The page is returned unchanged if it has no body.
 */
export function withDemonstrationNotice(html: string): string {
  const body = /<body\b[^>]*>/i.exec(html);
  if (!body) return html;
  const lang = /<html\b[^>]*\blang="([^"]*)"/i.exec(html)?.[1];
  const l = localeOf(lang);
  const mark =
    `<div aria-hidden="true" data-demonstration="mark" lang="${l}" dir="${directionOf(l)}" ` +
    `style="position:fixed;inset:0;display:flex;align-items:center;justify-content:center;pointer-events:none;z-index:0">` +
    `<span style="transform:rotate(-35deg);font-size:52pt;font-weight:700;letter-spacing:${directionOf(l) === 'rtl' ? '0' : '0.05em'};color:rgba(180,83,9,0.10);white-space:nowrap">` +
    `${escape(DEMONSTRATION_MARK[l])}</span></div>`;
  const at = body.index + body[0].length;
  return html.slice(0, at) + demonstrationNoticeHtml(l) + mark + html.slice(at);
}
