import { DEMONSTRATION_MARK, DEMONSTRATION_NOTICE, demonstrationNotice, withDemonstrationNotice } from './demonstration.js';
import { SUPPORTED_LOCALES } from './locales.js';

describe('demonstration notice', () => {
  it('is said in every language', () => {
    for (const locale of SUPPORTED_LOCALES) {
      expect(DEMONSTRATION_NOTICE[locale].trim().length).toBeGreaterThan(20);
      expect(DEMONSTRATION_MARK[locale].trim().length).toBeGreaterThan(0);
    }
    // A language Trustline does not have: English.
    expect(demonstrationNotice('de')).toBe(DEMONSTRATION_NOTICE.en);
    expect(demonstrationNotice(null)).toBe(DEMONSTRATION_NOTICE.en);
  });

  it('is put first in the page body, in the page language and direction', () => {
    const page = '<!doctype html><html lang="ar" dir="rtl"><head><style>p{}</style></head><body class="x"><h1>T</h1></body></html>';
    const out = withDemonstrationNotice(page);
    const at = out.indexOf('<body class="x">') + '<body class="x">'.length;
    expect(out.slice(at)).toMatch(/^<div role="note" lang="ar" dir="rtl" data-demonstration="notice"/);
    expect(out).toContain(DEMONSTRATION_NOTICE.ar);
    expect(out).toContain(DEMONSTRATION_MARK.ar);
    expect(out.indexOf('data-demonstration="notice"')).toBeLessThan(out.indexOf('<h1>'));
    // Arabic letters stay joined: no spacing between them (language review 25, S14).
    expect(out).toContain('letter-spacing:0;');
    expect(withDemonstrationNotice(page.replace('lang="ar" dir="rtl"', 'lang="en"'))).toContain('letter-spacing:0.05em;');
    // Everything else as it was.
    expect(out.replace(/<div role="note"[\s\S]*?<\/div><div aria-hidden[\s\S]*?<\/span><\/div>/, '')).toBe(page);
  });

  it('escapes its words, holds no script, and leaves a page without a body alone', () => {
    const out = withDemonstrationNotice('<html lang="fr"><body></body></html>');
    // Nothing that runs.
    expect(out).not.toMatch(/<script|\son\w+=/i);
    expect(out).toContain(DEMONSTRATION_NOTICE.fr);
    expect(withDemonstrationNotice('plain text')).toBe('plain text');
    // No lang: English.
    expect(withDemonstrationNotice('<html><body></body></html>')).toContain(DEMONSTRATION_NOTICE.en);
  });
});
