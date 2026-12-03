import { SUPPORTED_LOCALES } from '../../i18n/locales.js';
import { overrideProblems } from '../../i18n/profiles.js';
import { REPORTS_OVERRIDES, REPORTS_WORDING, reportsWording } from './index.js';

function texts(value: unknown, path = ''): Record<string, string> {
  if (typeof value === 'string') return { [path]: value };
  const out: Record<string, string> = {};
  for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
    Object.assign(out, texts(inner, path ? `${path}.${key}` : key));
  }
  return out;
}

describe('reports wording', () => {
  const english = Object.keys(texts(REPORTS_WORDING.en)).sort();
  it.each(SUPPORTED_LOCALES)('has exactly the keys of the English, each said: %s', (locale) => {
    const own = texts(REPORTS_WORDING[locale]);
    expect(Object.keys(own).sort()).toEqual(english);
    for (const [key, text] of Object.entries(own)) expect(`${key}: ${text.trim().length > 0}`).toBe(`${key}: true`);
  });
});

describe('reports wording by profile (docs/specs/industry-profiles.md, decision 9)', () => {
  it('has the same override keys in every language, each one a key of the base', () => {
    expect(overrideProblems(REPORTS_WORDING, REPORTS_OVERRIDES)).toEqual([]);
  });

  it('keeps healthcare as it is, and says the information security terms', () => {
    for (const locale of SUPPORTED_LOCALES) expect(reportsWording(locale, 'healthcare')).toEqual(REPORTS_WORDING[locale]);
    expect(reportsWording('en').harm.death).toBe('Death');
    const infosec = reportsWording('en', 'infosec');
    expect(infosec.harm).toEqual({ none: 'No impact', mild: 'Low', moderate: 'Medium', severe: 'High', death: 'Critical' });
    expect(infosec.measures['investigations.sentinel_on_time']).toBe('Major incidents investigated in time');
    expect(infosec.measures['incidents.reported']).toBe('Reports submitted');
    expect(reportsWording('fr', 'infosec').by.harm).toBe('Gravité');
    expect(reportsWording('ar', 'infosec').harm.death).toBe('حرجة');
  });
});
