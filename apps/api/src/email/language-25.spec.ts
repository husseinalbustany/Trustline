import { renderMail, type MailEnvelope } from './render.js';

const BASE = 'https://trustline.example';
const envelope = (locale: 'en' | 'ar' | 'fr' = 'en', organization = 'مستشفى المثال'): MailEnvelope => ({
  locale,
  organization,
  unsubscribe: { href: `${BASE}/api/v1/email/unsubscribe/v1.abc.def`, switch: 'immediate' },
  preferencesHref: `${BASE}/${locale}/notifications/preferences`,
});
const invitation = (locale: 'en' | 'ar' | 'fr', organization?: string) =>
  renderMail({ category: 'invitation', href: `${BASE}/${locale}/invite`, hours: 72 }, envelope(locale, organization));

/** Language review 25's email items: M4, S13, C7 and C9. */
describe('email wording, language review 25', () => {
  it('M4: calls a reset two-factor sign-in what the sign-in screens call it', () => {
    const reset = (locale: 'ar' | 'fr') =>
      renderMail({ category: 'immediate', kind: 'two_factor_reset', href: `${BASE}/${locale}/settings` }, envelope(locale));
    expect(reset('ar').subject).toBe('أُعيد تعيين تسجيل الدخول بخطوتين لحسابك');
    expect(reset('ar').text).toContain('تعيين تسجيل الدخول بخطوتين لحسابك في Trustline:');
    expect(reset('ar').text).not.toContain('التحقق بخطوتين');
    expect(reset('fr').subject).toBe('Votre connexion en deux étapes a été réinitialisée');
    expect(reset('fr').text).toContain('la connexion en deux étapes de votre compte Trustline\u00a0: ');
    expect(reset('fr').text).toContain('codes de récupération');
    expect(reset('fr').text).not.toMatch(/validation en deux étapes|codes de secours/);
  });

  it('S13: sets the organization’s name apart in its own direction in Arabic, in the body and the footer as in the header', () => {
    for (const organization of ['مستشفى المثال', 'Example Organization']) {
      const mail = invitation('ar', organization);
      const isolated = `\u2068${organization}\u2069`;
      // The body and the footer of the plain text, and the header too in HTML.
      expect(mail.text.split(isolated).length - 1).toBe(2);
      expect(mail.html.split(isolated).length - 1).toBe(3);
      // Never forced left to right.
      expect(mail.text).not.toContain(`\u2066${organization}`);
      expect(mail.html).not.toContain(`\u2066${organization}`);
    }
    // Left-to-right languages need no isolate.
    expect(invitation('en').text).not.toMatch(/[\u2066-\u2069]/);
    expect(invitation('fr').text).not.toMatch(/[\u2066-\u2069]/);
  });

  it('C7: puts a link of the plain text on a line of its own, after the colon of the language', () => {
    expect(invitation('ar').text).toContain(`تعيين كلمة المرور:\n${BASE}/ar/invite`);
    expect(invitation('en').text).toContain(`Set your password:\n${BASE}/en/invite`);
    expect(invitation('fr').text).toContain(`Définir votre mot de passe\u00a0:\n${BASE}/fr/invite`);
  });

  it('C9: says in the subject of an invitation what it is and what to do, in every language', () => {
    expect(invitation('en').subject).toBe('Invitation to Trustline: set your password');
    expect(invitation('fr').subject).toBe('Invitation à Trustline\u00a0: définissez votre mot de passe');
    expect(invitation('ar').subject).toBe('دعوة إلى Trustline: عيّن كلمة مرورك');
  });
});
