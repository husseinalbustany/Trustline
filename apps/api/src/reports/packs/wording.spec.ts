import { PACK_WORDING } from './wording.js';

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
