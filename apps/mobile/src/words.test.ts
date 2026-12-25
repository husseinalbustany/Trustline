import { langs, times, translate, words, type WordKey } from './words';

const keys = Object.keys(words) as WordKey[];
const holes = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();

describe('the app’s words', () => {
  it('are there in all three languages, with the same values to fill in', () => {
    for (const key of keys) {
      const [en, ar, fr] = words[key];
      expect([key, en, ar, fr].every((text) => typeof text === 'string' && text.trim())).toBe(true);
      expect([key, holes(ar)]).toEqual([key, holes(en)]);
      expect([key, holes(fr)]).toEqual([key, holes(en)]);
    }
  });
  it('use Western digits in Arabic, as the web app does', () => {
    expect(keys.filter((k) => /[٠-٩۰-۹]/.test(words[k][1]))).toEqual([]);
  });
  it('are in Arabic where they are for Arabic', () => {
    const latinOnly = keys.filter((k) => !/[؀-ۿ]/.test(words[k][1].replace(/\{\w+\}/g, '')) && /[A-Za-z]{3}/.test(words[k][1].replace(/\{\w+\}/g, '')));
    expect(latinOnly).toEqual([]);
  });
  it('fill in what is given', () => {
    expect(translate('en')('question', { n: 2, of: 5 })).toBe('Question 2 of 5');
  });
  it('count time as each language does', () => {
    expect([1, 2, 3, 10, 11, 103].map((n) => times.ar.count(n, 'day'))).toEqual(['يوم', 'يومين', '3 أيام', '10 أيام', '11 يومًا', '103 أيام']);
    expect(langs.map((l) => times[l].count(2, 'hour'))).toEqual(['2 hours', 'ساعتين', '2 heures']);
  });
});
