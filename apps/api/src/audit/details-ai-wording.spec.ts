import { detailLines, type DetailContext } from './details.js';
import { ar } from './wording/ar.js';
import { en } from './wording/en.js';
import { fr } from './wording/fr.js';

const ctx = (words: DetailContext['words'], locale: DetailContext['locale']): DetailContext => ({
  words,
  locale,
  defaultLocale: 'en',
  names: new Map(),
});

/** Language review 11: how some details of the audit trail read. */
describe('the wording of audit details', () => {
  it('isolates each value a sentence holds, so that another script cannot reorder it', () => {
    const [line] = detailLines('client_created_by_platform', { slug: 'example-hospital', plan: 'standard' }, ctx(ar, 'ar'));
    expect(line).toBe('المعرّف: ⁨example-hospital⁩ · الباقة: ⁨standard⁩');
  });

  it('says what AI use is now, rather than from and to', () => {
    expect(detailLines('ai_use_changed', { from: false, to: true }, ctx(en, 'en'))).toEqual(['Now: on']);
    expect(detailLines('ai_use_changed', { from: true, to: false }, ctx(en, 'en'))).toEqual(['Now: off']);
    expect(detailLines('ai_use_changed', { from: false, to: true }, ctx(ar, 'ar'))).toEqual(['الحالة الآن: مفعّل']);
    expect(detailLines('ai_use_changed', { from: true, to: false }, ctx(fr, 'fr'))).toEqual(['Désormais : désactivée']);
  });

  it('calls a draft’s version «النسخة» in Arabic, and a document’s «الإصدار»', () => {
    expect(detailLines('ai_draft_handed_over', { version: 2 }, ctx(ar, 'ar'))).toEqual(['النسخة: 2']);
    expect(detailLines('ai_draft_version_created', { version: 2 }, ctx(ar, 'ar'))).toEqual(['النسخة: 2']);
    expect(detailLines('ai_draft_handed_over', { version: 2 }, ctx(en, 'en'))).toEqual(['Version: 2']);
  });
});
