import { SUPPORTED_LOCALES } from '../i18n/locales.js';
import type { HarmLevel } from '../incidents/status.js';
import {
  INFOSEC_GROUPS,
  INFOSEC_IMPACT,
  INFOSEC_IMPACT_DOMAINS,
  INFOSEC_INCIDENT_CATEGORIES,
  INFOSEC_LIKELIHOOD,
  INFOSEC_RISK_CATEGORIES,
  INFOSEC_SEVERITY_HELP,
  INFOSEC_STARTER_COURSES,
  INFOSEC_STARTER_DOCUMENTS,
  INFOSEC_STARTER_RISKS,
} from './infosec-content.js';

type Text = Record<string, string>;

const HARM_LEVELS: HarmLevel[] = ['none', 'mild', 'moderate', 'severe', 'death'];

/** Every text of the content with the most it may hold where it will be stored. */
const texts: [string, Text, number][] = [
  ...INFOSEC_INCIDENT_CATEGORIES.map((c): [string, Text, number] => [`incident category ${c.code}`, c.name, 100]),
  ...HARM_LEVELS.map((level): [string, Text, number] => [`severity help ${level}`, INFOSEC_SEVERITY_HELP[level], 400]),
  ...[...INFOSEC_LIKELIHOOD, ...INFOSEC_IMPACT].flatMap((l): [string, Text, number][] => [
    [`level ${l.level} label`, l.label, 200],
    [`level ${l.level} descriptor`, l.descriptor, 1000],
    ...(l.frequency ? [[`level ${l.level} frequency`, l.frequency, 200] as [string, Text, number]] : []),
  ]),
  ...INFOSEC_IMPACT_DOMAINS.flatMap((d): [string, Text, number][] => [
    [`domain ${d.position}`, d.name, 200],
    ...d.descriptors.map((text, i): [string, Text, number] => [`domain ${d.position} level ${i + 1}`, text, 1000]),
  ]),
  ...INFOSEC_RISK_CATEGORIES.map((c): [string, Text, number] => [`risk category ${c.code}`, c.name, 200]),
  ...INFOSEC_STARTER_RISKS.flatMap((r): [string, Text, number][] => [
    [`risk "${r.title.en}"`, r.title, 300],
    [`controls of "${r.title.en}"`, r.controls, 1000],
  ]),
  ...Object.entries(INFOSEC_GROUPS).map(([key, name]): [string, Text, number] => [`group ${key}`, name, 200]),
  ...INFOSEC_STARTER_DOCUMENTS.flatMap((d): [string, Text, number][] => [
    [`document ${d.number}`, d.title, 300],
    ...(d.reviewAlso ? [[`document ${d.number} review`, d.reviewAlso, 300] as [string, Text, number]] : []),
  ]),
  ...INFOSEC_STARTER_COURSES.flatMap((c): [string, Text, number][] => [
    [`course ${c.code}`, c.name, 200],
    [`course ${c.code} description`, c.description, 2000],
  ]),
];

const distinct = (values: string[]) => new Set(values).size === values.length;

describe('the information-security starting content', () => {
  it('has what the research lists (docs/specs/pci-dss-profile-research.md, section 2)', () => {
    expect(INFOSEC_INCIDENT_CATEGORIES).toHaveLength(15);
    expect(Object.keys(INFOSEC_SEVERITY_HELP).sort()).toEqual([...HARM_LEVELS].sort());
    expect(INFOSEC_LIKELIHOOD.map((l) => l.level)).toEqual([1, 2, 3, 4, 5]);
    expect(INFOSEC_IMPACT.map((l) => l.level)).toEqual([1, 2, 3, 4, 5]);
    expect(INFOSEC_RISK_CATEGORIES).toHaveLength(10);
    expect(INFOSEC_STARTER_RISKS).toHaveLength(17);
    expect(INFOSEC_STARTER_DOCUMENTS.filter((d) => d.kind === 'document')).toHaveLength(25);
    expect(INFOSEC_STARTER_DOCUMENTS.filter((d) => d.kind === 'playbook')).toHaveLength(8);
    expect(INFOSEC_STARTER_COURSES).toHaveLength(9);
  });

  it('is written in every language, one line each, within what its column takes', () => {
    for (const [what, text, max] of texts) {
      expect(`${what}: ${Object.keys(text).sort().join(',')}`).toBe(`${what}: ${[...SUPPORTED_LOCALES].sort().join(',')}`);
      for (const locale of SUPPORTED_LOCALES) {
        const value = text[locale]!;
        expect(`${what} ${locale}: ${value.trim().length > 0 && value === value.trim() && !/[\r\n\t]/.test(value)}`).toBe(`${what} ${locale}: true`);
        expect(`${what} ${locale}: ${value.length <= max}`).toBe(`${what} ${locale}: true`);
      }
    }
  });

  it('has codes that are each used once, and positions in order', () => {
    expect(distinct(INFOSEC_INCIDENT_CATEGORIES.map((c) => c.code))).toBe(true);
    expect(INFOSEC_INCIDENT_CATEGORIES.map((c) => c.position)).toEqual(INFOSEC_INCIDENT_CATEGORIES.map((_, i) => i + 1));
    expect(INFOSEC_INCIDENT_CATEGORIES.some((c) => c.clinical)).toBe(false);
    expect(distinct(INFOSEC_RISK_CATEGORIES.map((c) => c.code))).toBe(true);
    expect(INFOSEC_RISK_CATEGORIES.map((c) => c.position)).toEqual(INFOSEC_RISK_CATEGORIES.map((_, i) => i + 1));
    expect(distinct(INFOSEC_STARTER_DOCUMENTS.map((d) => d.number))).toBe(true);
    expect(distinct(INFOSEC_STARTER_COURSES.map((c) => c.code))).toBe(true);
  });

  it('has a descriptor per impact level in every domain', () => {
    for (const domain of INFOSEC_IMPACT_DOMAINS) {
      expect(domain.descriptors).toHaveLength(INFOSEC_IMPACT.length);
    }
  });

  it('files every starter risk under a starting category, and every category has one but the physical', () => {
    const codes = INFOSEC_RISK_CATEGORIES.map((c) => c.code);
    for (const risk of INFOSEC_STARTER_RISKS) {
      expect(codes).toContain(risk.categoryCode);
    }
    const used = new Set(INFOSEC_STARTER_RISKS.map((r) => r.categoryCode));
    expect(codes.filter((code) => !used.has(code))).toEqual(['physical']);
  });

  it('gives every document an owner, readers and a review cycle the policies module takes', () => {
    for (const d of INFOSEC_STARTER_DOCUMENTS) {
      expect(d.owners.length).toBeGreaterThan(0);
      expect(d.audience.length).toBeGreaterThan(0);
      expect(d.reviewMonths).toBeGreaterThanOrEqual(1);
      expect(d.reviewMonths).toBeLessThanOrEqual(120);
    }
    for (const c of INFOSEC_STARTER_COURSES) {
      expect(c.audience.length).toBeGreaterThan(0);
      expect(c.renewalMonths).toBeGreaterThanOrEqual(1);
      expect(c.renewalMonths).toBeLessThanOrEqual(120);
    }
  });

  it('holds nothing that reads as a card number', () => {
    for (const [what, text] of texts) {
      for (const locale of SUPPORTED_LOCALES) {
        expect(`${what} ${locale}: ${/\d[\d -]{11,}\d/.test(text[locale]!)}`).toBe(`${what} ${locale}: false`);
      }
    }
  });
});
