import { certificateHtml, type CertificatePage } from './certificate.js';

const page = (over: Partial<CertificatePage>): CertificatePage => ({
  locales: ['en'],
  defaultLocale: 'en',
  organization: { en: 'An organization' },
  person: { name: { en: 'A person' }, employeeNumber: null },
  course: { name: { en: 'Life support' }, code: 'BLS-01', version: 2 },
  how: 'session',
  external: { issuer: null, number: null },
  completedOn: '2026-11-01',
  expiresOn: '2028-11-01',
  expired: false,
  superseded: false,
  trainers: [{ en: 'First trainer' }, { en: 'Second trainer' }],
  certificateNumber: 'CRT-2026-00001',
  contentHash: 'a'.repeat(64),
  link: 'https://example.test/en/training/certificates/CRT-2026-00001',
  today: '2026-11-30',
  fontFaces: '',
  ...over,
});

describe('a training certificate', () => {
  it('names the trainers of a session (quality review 5, T15)', () => {
    // Each name isolated for the direction of the text around it.
    const html = certificateHtml(page({})).replace(/[\u2068\u2069]/g, '');
    expect(html).toContain('Taught by');
    expect(html).toContain('First trainer, Second trainer');
    // Not for training done otherwise.
    expect(certificateHtml(page({ how: 'online' }))).not.toContain('Taught by');
  });

  it('is marked superseded once a version needed retraining (T14), before expired', () => {
    const html = certificateHtml(page({ superseded: true, expired: true, expiresOn: '2026-11-02' }));
    expect(html).toContain('Superseded: retraining needed');
    expect(html).not.toContain('Expired on');
    expect(certificateHtml(page({}))).not.toContain('Superseded');
  });

  it('says both in Arabic and French', () => {
    const ar = certificateHtml(page({ locales: ['ar'], superseded: true, trainers: [{ ar: 'مدرّب' }] }));
    expect(ar).toContain('المدرّبون');
    expect(ar).toContain('لم تعد سارية');
    const fr = certificateHtml(page({ locales: ['fr'], superseded: true, trainers: [{ fr: 'Formatrice' }] }));
    expect(fr).toContain('Formateurs');
    expect(fr).toContain('Remplacée');
  });
});
