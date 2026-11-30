import { CERTIFICATE_WORDING } from './wording.js';

const paths = (o: unknown, prefix = ''): string[] =>
  o && typeof o === 'object'
    ? Object.entries(o as Record<string, unknown>).flatMap(([k, v]) => paths(v, `${prefix}${k}.`))
    : [prefix.slice(0, -1)];
const at = (o: unknown, path: string) => path.split('.').reduce((v: unknown, k) => (v as Record<string, unknown>)[k], o) as string;
const placeholders = (t: string) => (t.match(/\{[a-zA-Z]+\}/g) ?? []).sort().join(',');

describe('the training certificate’s wording', () => {
  it('has the same keys and placeholders in every language', () => {
    const en = paths(CERTIFICATE_WORDING.en).sort();
    for (const locale of ['ar', 'fr'] as const) {
      expect(paths(CERTIFICATE_WORDING[locale]).sort()).toEqual(en);
      for (const path of en) {
        expect(`${locale} ${path}: ${placeholders(at(CERTIFICATE_WORDING[locale], path))}`).toBe(`${locale} ${path}: ${placeholders(at(CERTIFICATE_WORDING.en, path))}`);
      }
    }
  });
});
