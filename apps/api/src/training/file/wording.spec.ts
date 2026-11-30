import { SHEET_WORDING } from '../sheet/sheet.js';
import { FILE_WORDING } from './render.js';

const paths = (o: unknown, prefix = ''): string[] =>
  o && typeof o === 'object'
    ? Object.entries(o as Record<string, unknown>).flatMap(([k, v]) => paths(v, `${prefix}${k}.`))
    : [prefix.slice(0, -1)];
const at = (o: unknown, path: string) => path.split('.').reduce((v: unknown, k) => (v as Record<string, unknown>)[k], o) as string;
const placeholders = (t: string) => (t.match(/\{[a-zA-Z]+\}/g) ?? []).sort().join(',');

describe('the training file’s and the attendance sheet’s wording', () => {
  for (const [name, wording] of [['file', FILE_WORDING], ['sheet', SHEET_WORDING]] as const) {
    it(`${name}: the same keys and placeholders in every language, and paper never "signed"`, () => {
      const en = paths(wording.en).sort();
      for (const locale of ['ar', 'fr'] as const) {
        expect(paths(wording[locale]).sort()).toEqual(en);
        for (const path of en) expect(`${locale} ${path}: ${placeholders(at(wording[locale], path))}`).toBe(`${locale} ${path}: ${placeholders(at(wording.en, path))}`);
      }
      const paper = name === 'file' ? FILE_WORDING.en.attendance.paper : SHEET_WORDING.en.hows.paper;
      expect(paper).toBe('Recorded from paper (sheet {sheet})');
    });
  }
});
