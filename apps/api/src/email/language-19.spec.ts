import { renderMail, type MailEnvelope } from './render.js';

const BASE = 'https://trustline.example';
const envelope = (locale: 'en' | 'ar' | 'fr' = 'en'): MailEnvelope => ({
  locale,
  organization: 'مستشفى المثال',
  unsubscribe: { href: `${BASE}/api/v1/email/unsubscribe/v1.abc.def`, switch: 'digest' },
  preferencesHref: `${BASE}/${locale}/notifications/preferences`,
});
const href = `${BASE}/en/investigations?overdue=true`;
const weekly = (investigationsOverdue: number, sentinelUntracked: number, locale: 'en' | 'ar' | 'fr' = 'en') =>
  renderMail({ category: 'weekly_digest', topic: 'investigations', investigationsOverdue, sentinelUntracked, href }, envelope(locale));

/** Language review 19's email items: H2, M3 and M7. */
describe('email wording, language review 19', () => {
  it('H2: invites in Arabic with a subject that says what it is, the verb agreeing with منشأة', () => {
    const mail = renderMail({ category: 'invitation', href: `${BASE}/ar/invite`, hours: 72 }, envelope('ar'));
    expect(mail.subject).toBe('دعوة إلى Trustline: عيّن كلمة مرورك');
    expect(mail.text).toContain('أضافتك منشأتك،');
    expect(mail.text).not.toContain('منحتك');
  });

  it('M3: says "not effective", as every screen does', () => {
    const mail = renderMail({ category: 'immediate', kind: 'action_not_effective', reference: 'ACT-2026-00007', href: `${BASE}/en/actions/x` }, envelope());
    expect(mail.subject).toBe('Action ACT-2026-00007 was not effective');
    expect(mail.text).toContain('found it not effective');
    expect(mail.text).not.toContain('did not work');
  });

  it('M7: names what it counts in its subject, and prints the overdue line only when there are some', () => {
    const overdue = weekly(3, 0);
    expect(overdue.subject).toBe('Investigations overdue');
    expect(overdue.text).toContain('Investigations overdue: 3');
    expect(overdue.text).not.toContain('Sentinel events past their deadline');
    const untracked = weekly(0, 2);
    expect(untracked.subject).toBe('Sentinel events with no investigation');
    expect(untracked.text).not.toContain('Investigations overdue: 0');
    expect(untracked.text).toContain('Sentinel events past their deadline with no investigation: 2');
    const both = weekly(3, 2);
    expect(both.subject).toBe('Investigations overdue and sentinel events with no investigation');
    expect(both.text).toContain('of sentinel events past their deadline with no investigation');
    for (const locale of ['ar', 'fr'] as const) {
      expect(new Set([weekly(3, 0, locale).subject, weekly(0, 2, locale).subject, weekly(3, 2, locale).subject]).size).toBe(3);
    }
  });
});
