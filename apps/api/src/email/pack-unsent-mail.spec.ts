import { categoryOf, SAFETY_WHILE_SUSPENDED, switchOf } from './kinds.js';
import { renderMail, type MailEnvelope } from './render.js';

const BASE = 'https://trustline.example';
const envelope = (locale: 'en' | 'ar' | 'fr' = 'en'): MailEnvelope => ({
  locale,
  organization: 'Example Organization',
  unsubscribe: { href: `${BASE}/api/v1/email/unsubscribe/v1.abc.def`, switch: 'digest' },
  preferencesHref: `${BASE}/${locale}/notifications/preferences`,
});

/** A committee pack left a draft (quality review 8): the preparers' weekly email. */
describe('the email of a committee pack left a draft', () => {
  it('goes with the weekly emails, under the digest switch, and waits while suspended', () => {
    expect(categoryOf('report_pack_unsent', { number: 'RPT-2026-00001', serious: false })).toBe('weekly_digest');
    expect(switchOf('weekly_digest')).toBe('digest');
    expect(SAFETY_WHILE_SUSPENDED).not.toContain('report_pack_unsent');
  });

  it('names the pack by its number, says how long, and links to it, in each language', () => {
    for (const locale of ['en', 'ar', 'fr'] as const) {
      const href = `${BASE}/${locale}/reports/packs/x`;
      const mail = renderMail({ category: 'weekly_digest', topic: 'packs', number: 'RPT-2026-00004', days: 9, href }, envelope(locale));
      expect(mail.subject).toContain('RPT-2026-00004');
      expect(mail.text).toContain('9');
      expect(mail.html).toContain(`href="${href}"`);
    }
    const en = renderMail({ category: 'weekly_digest', topic: 'packs', number: 'RPT-2026-00004', days: 9, href: `${BASE}/en/reports/packs/x` }, envelope());
    expect(en.subject).toBe('Committee pack RPT-2026-00004 is still a draft');
    expect(en.text).toContain('Days since it was drafted: 9');
  });
});
