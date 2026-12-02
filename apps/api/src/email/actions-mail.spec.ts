import { categoryOf, SAFETY_WHILE_SUSPENDED, switchOf } from './kinds.js';
import { renderMail, type MailEnvelope } from './render.js';

const BASE = 'https://trustline.example';
const envelope = (locale: 'en' | 'ar' | 'fr' = 'en'): MailEnvelope => ({
  locale,
  organization: 'Example Organization',
  unsubscribe: { href: `${BASE}/api/v1/email/unsubscribe/v1.abc.def`, switch: 'digest' },
  preferencesHref: `${BASE}/${locale}/notifications/preferences`,
});

/** The weekly count of overdue actions by email (docs/specs/actions.md, "Reminders"). */
describe('the actions’ weekly email', () => {
  it('is the weekly digest, under the person’s digest switch, and waits while suspended', () => {
    expect(categoryOf('actions_overdue_digest', { count: 3, days: 14, serious: false })).toBe('weekly_digest');
    expect(switchOf('weekly_digest')).toBe('digest');
    expect(SAFETY_WHILE_SUSPENDED).not.toContain('actions_overdue_digest');
  });

  it('tells the source’s managers at once that an action did not work, by its reference only, in each language', () => {
    expect(categoryOf('action_not_effective', { reference: 'ACT-2026-00007', serious: false })).toBe('immediate');
    for (const locale of ['en', 'ar', 'fr'] as const) {
      const href = `${BASE}/${locale}/actions/x`;
      const mail = renderMail({ category: 'immediate', kind: 'action_not_effective', reference: 'ACT-2026-00007', href }, envelope(locale));
      expect(mail.subject).toContain('ACT-2026-00007');
      expect(mail.text).toContain('ACT-2026-00007');
      expect(mail.html).toContain(`href="${href}"`);
    }
  });

  it('says how many and after how many days, and links to the overdue actions, in each language', () => {
    for (const locale of ['en', 'ar', 'fr'] as const) {
      const href = `${BASE}/${locale}/actions?state=overdue`;
      const mail = renderMail({ category: 'weekly_digest', topic: 'actions', actionsOverdue: 4, days: 14, href }, envelope(locale));
      expect(mail.subject.length).toBeGreaterThan(0);
      expect(mail.text).toContain('4');
      expect(mail.text).toContain('14');
      expect(mail.html).toContain(`href="${href.replace('&', '&amp;')}"`);
    }
    const en = renderMail(
      { category: 'weekly_digest', topic: 'actions', actionsOverdue: 4, days: 14, href: `${BASE}/en/actions?state=overdue` },
      envelope(),
    );
    expect(en.subject).toBe('Actions overdue');
    expect(en.text).toContain('Actions overdue: 4');
    expect(en.text).toContain('Counted once overdue by more than this many days: 14');
  });
});
