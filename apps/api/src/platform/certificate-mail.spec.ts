import { CERTIFICATE_MAIL_WORDING, certificateMail } from './certificate-mail.js';

describe('the deletion certificate mail', () => {
  it('has the same wording in every language', () => {
    const shape = (w: (typeof CERTIFICATE_MAIL_WORDING)['en']) => ({ keys: Object.keys(w).sort(), paragraphs: w.body.length });
    for (const locale of ['ar', 'fr'] as const) expect(shape(CERTIFICATE_MAIL_WORDING[locale])).toEqual(shape(CERTIFICATE_MAIL_WORDING.en));
    for (const w of Object.values(CERTIFICATE_MAIL_WORDING)) {
      const all = [w.subject, ...w.body].join(' ');
      for (const placeholder of ['{name}', '{identifier}', '{day}', '{keysUrl}', '{sha256}', '{file}']) expect(all).toContain(placeholder);
    }
  });

  it('carries the exact bytes, escapes what people wrote, and keeps the subject on one line', () => {
    const mail = certificateMail({
      locale: 'ar',
      tenantId: '00000000-0000-4000-8000-000000000001',
      identifier: 'demo\r\nBcc: x@test.invalid',
      deletedOn: '2026-11-28',
      contact: { name: '<b>Contact</b>', email: 'contact@test.invalid' },
      certificateText: '{"a":1}\n',
      signature: { algorithm: 'Ed25519', keyId: 'k', signature: 's' },
      sha256: 'abc',
      keysUrl: 'https://trustline.test/api/v1/audit/keys',
    });
    expect(mail.subject).not.toMatch(/[\r\n]/);
    expect(mail.html).toContain('&lt;b&gt;Contact&lt;/b&gt;');
    expect(mail.html).toContain('dir="rtl"');
    expect(mail.attachments[0].content.toString('utf8')).toBe('{"a":1}\n');
    // Every value is filled in, and set apart in right-to-left text.
    expect(mail.text).not.toMatch(/\{[a-zA-Z0-9]+\}/);
    expect(mail.text).toContain('\u2066abc\u2069');
    expect(mail.html).toContain('<span dir="ltr">https://trustline.test/api/v1/audit/keys</span>');
  });
});
