import { overrideProblems } from '../../i18n/profiles.js';
import { PACK_OVERRIDES, PACK_WORDING, packWording } from './wording.js';

/** The keys of a wording, nested, as paths. */
const paths = (o: unknown, prefix = ''): string[] =>
  o && typeof o === 'object'
    ? Object.entries(o as Record<string, unknown>).flatMap(([k, v]) => paths(v, `${prefix}${k}.`))
    : [prefix.slice(0, -1)];

describe('the committee pack’s wording', () => {
  it('has exactly the same keys in every language, and the same placeholders', () => {
    const en = paths(PACK_WORDING.en).sort();
    for (const locale of ['ar', 'fr'] as const) expect(paths(PACK_WORDING[locale]).sort()).toEqual(en);
    const placeholders = (t: string) => (t.match(/\{[a-zA-Z0-9]+\}/g) ?? []).sort();
    const at = (o: unknown, path: string) => path.split('.').reduce((v: unknown, k) => (v as Record<string, unknown>)[k], o) as string;
    for (const path of en) {
      for (const locale of ['ar', 'fr'] as const) {
        expect(`${locale} ${path}: ${placeholders(at(PACK_WORDING[locale], path)).join(',')}`).toBe(
          `${locale} ${path}: ${placeholders(at(PACK_WORDING.en, path)).join(',')}`,
        );
      }
    }
  });
});

describe('the committee pack’s wording by profile (docs/specs/industry-profiles.md, decision 9)', () => {
  it('has the same override keys in every language, each one a key of the base, with its placeholders', () => {
    expect(overrideProblems(PACK_WORDING, PACK_OVERRIDES)).toEqual([]);
    const placeholders = (t: string) => (t.match(/\{[a-zA-Z0-9]+\}/g) ?? []).sort().join(',');
    for (const locale of ['en', 'ar', 'fr'] as const) {
      expect(placeholders(packWording(locale, 'infosec').incidents.seriousCount)).toBe('{count}');
    }
  });

  it('keeps healthcare as it is, and says the information security terms', () => {
    for (const locale of ['en', 'ar', 'fr'] as const) expect(packWording(locale, 'healthcare')).toEqual(PACK_WORDING[locale]);
    expect(packWording('en', 'infosec').incidents.serious).toBe('High, critical and major incidents of the month');
    expect(packWording('en', 'infosec').investigations.sentinelEvent).toBe('Major incident');
    expect(packWording('en', 'infosec').incidents.reported).toBe(PACK_WORDING.en.incidents.reported);
    expect(packWording('fr', 'infosec').incidents.seriousCount).toContain('\u00a0: {count}');
  });
});
