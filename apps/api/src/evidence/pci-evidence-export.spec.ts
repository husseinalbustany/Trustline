import { describe, expect, it } from 'vitest';
import { SUPPORTED_LOCALES } from '../i18n/locales.js';
import { evidenceCsv, evidencePdfHtml, stateOf, type ExportedEvidence } from './pci-evidence-export.js';
import { EVIDENCE_WORDING } from './wording.js';

const view: ExportedEvidence = {
  hidden: ['provider'],
  truncated: true,
  requirements: [
    {
      number: '12',
      items: [
        { ref: '12', records: [] },
        {
          ref: '12.10.1',
          records: [
            { kind: 'document', id: 'd', reference: 'POL-18', title: { en: '=cmd() <b>Plan</b>', ar: 'خطة الاستجابة' }, status: 'draft' },
            { kind: 'check', id: 'c', reference: 'CHK-2026-00001', title: { en: 'Plan test' }, status: 'active', nextDueOn: '2027-01-31' },
            { kind: 'incident', id: 'i', reference: 'INC-2026-00001', title: { en: 'Account data' }, status: 'in_progress', major: true, notices: { sent: 2, pending: 1, overdue: 1, notRequired: 0 } },
          ],
        },
      ],
    },
  ],
};
const options = { defaultLocale: 'en', organization: { en: 'Example <Co>', ar: 'شركة مثال' }, today: '2026-12-05', reader: { en: 'A. Reader' } };

describe('the exported PCI DSS evidence view', () => {
  it('has the same words in every language', () => {
    const keys = (o: unknown, at = ''): string[] => (o && typeof o === 'object' ? Object.entries(o).flatMap(([k, v]) => keys(v, `${at}.${k}`)) : [at]);
    for (const locale of SUPPORTED_LOCALES) expect(keys(EVIDENCE_WORDING[locale]).sort()).toEqual(keys(EVIDENCE_WORDING.en).sort());
  });

  it('says a record’s state as the page does', () => {
    const [document, check, incident] = view.requirements[0].items[1].records;
    expect(stateOf(document, 'en')).toBe('Draft, not published yet');
    expect(stateOf(check, 'en')).toBe('Active · Next due: 2027-01-31');
    expect(stateOf(incident, 'en')).toBe('Major incident · In progress · External notifications: sent 2, to send 1, not required 0 · Overdue: 1');
    expect(stateOf({ kind: 'provider', id: 'p', reference: 'TPP-1', title: {}, status: 'active', responsibility: 'shared' }, 'en')).toBe('Responsible: Shared');
  });

  it('writes a CSV that opens with whose it is, and runs nothing', () => {
    const file = evidenceCsv(view, { ...options, locale: 'en' });
    const lines = file.replace(/^﻿/, '').split('\r\n');
    expect(lines.slice(0, 4)).toEqual(['"PCI DSS evidence"', '"Organization","Example <Co>"', '"Date","2026-12-05"', '"Exported by","A. Reader"']);
    expect(file).toContain('Not shown: providers');
    expect(file).toContain(EVIDENCE_WORDING.en.truncated);
    // A title that would run as a formula is written as text.
    expect(file).toContain(`"'=cmd() <b>Plan</b>"`);
    expect(file).toContain('"12","","","","Nothing recorded yet"');
  });

  it('prints in the language asked for, mirrored for Arabic, with nothing of a title read as markup', () => {
    const ar = evidencePdfHtml(view, { ...options, locale: 'ar', fontFaces: '' });
    expect(ar).toContain('<html lang="ar" dir="rtl">');
    expect(ar).toContain('خطة الاستجابة');
    expect(ar).toContain('شركة مثال');
    expect(ar).toContain(EVIDENCE_WORDING.ar.note);
    expect(ar).toContain(EVIDENCE_WORDING.ar.incident.major);
    expect(ar).not.toMatch(/Nothing recorded|Draft, not|Exported by/);
    const en = evidencePdfHtml(view, { ...options, locale: 'en', fontFaces: '' });
    expect(en).toContain('dir="ltr"');
    expect(en).toContain('=cmd() &lt;b&gt;Plan&lt;/b&gt;');
    expect(en).not.toContain('<b>Plan</b>');
    expect(en).toContain('Example &lt;Co&gt;');
  });
});
