import { categoryOf } from './kinds.js';
import { renderMail, type MailEnvelope } from './render.js';

const BASE = 'https://trustline.example';
const envelope = (locale: 'en' | 'ar' | 'fr'): MailEnvelope => ({
  locale,
  organization: 'Example Organization',
  unsubscribe: { href: `${BASE}/api/v1/email/unsubscribe/v1.abc.def`, switch: 'immediate' },
  preferencesHref: `${BASE}/${locale}/notifications/preferences`,
});

/** A meeting planned, the day before, and its minutes signed: by email (docs/specs/committees.md, item 9). */
describe('committee meeting emails', () => {
  it('are sent at once, by the meeting’s reference and day, in each language', () => {
    for (const kind of ['committee_meeting_scheduled', 'committee_meeting_tomorrow', 'committee_minutes_signed'] as const) {
      expect(categoryOf(kind, { reference: 'CMT-2026-00003', serious: false })).toBe('immediate');
      for (const locale of ['en', 'ar', 'fr'] as const) {
        const href = `${BASE}/${locale}/committees/meetings/x`;
        const mail = renderMail({ category: 'immediate', kind, reference: 'CMT-2026-00003', day: '2026-12-09', href }, envelope(locale));
        expect(mail.subject + mail.text, `${kind} ${locale}`).toContain('CMT-2026-00003');
        expect(mail.html).toContain(`href="${href}"`);
      }
    }
  });
});
