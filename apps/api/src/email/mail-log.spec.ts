import { SUPPORTED_LOCALES } from '../i18n/locales.js';
import { INDUSTRY_PROFILES } from '../i18n/profiles.js';
import { LOG_KINDS, readLogCursor, routeOf } from './mail-log.js';
import type { MailRoute } from './mail-routes.js';
import { renderMail } from './render.js';
import type { MailSender } from './sender.js';
import { emailWording } from './wording/index.js';

/** Every subject of a wording, by its path of keys. */
function subjects(value: unknown, path = ''): Record<string, string> {
  if (typeof value === 'string') return /(^|\.)(subject\w*|\w*Subject)$/.test(path) ? { [path]: value } : {};
  const out: Record<string, string> = {};
  for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
    Object.assign(out, subjects(inner, path ? `${path}.${key}` : key));
  }
  return out;
}

/**
 * The sent-email log keeps each email's subject as sent (docs/specs/email.md,
 * "The sent-email log"), so a subject may say only what the log may: fixed
 * wording with a record's reference or number and a day. Never a code, a
 * seal, a count of people, or anything a person wrote. A subject given any
 * other value fails here, and must then be stored redacted.
 */
describe('the sent-email log', () => {
  const SUBJECT_VALUES = ['day', 'number', 'reference'];

  it.each(SUPPORTED_LOCALES.flatMap((locale) => INDUSTRY_PROFILES.map((profile) => [locale, profile] as const)))(
    'keeps subjects that carry a reference, a number or a day only: %s, %s',
    (locale, profile) => {
      const found = subjects(emailWording(locale, profile));
      expect(Object.keys(found).length).toBeGreaterThan(40);
      for (const [key, text] of Object.entries(found)) {
        const values = [...text.matchAll(/\{([^}]*)\}/g)].map((m) => m[1]);
        expect(`${key}: ${values.filter((v) => !SUBJECT_VALUES.includes(v)).join(',')}`).toBe(`${key}: `);
      }
    },
  );

  it('never has a link or a code in the subject of what carries one', () => {
    const envelope = { locale: 'en' as const, organization: 'Org', unsubscribe: null, preferencesHref: null };
    const href = 'https://trustline.example/en/invite#org=x&token=secret-token-value';
    for (const content of [
      { category: 'sign_in_code' as const, code: '123456', minutes: 10 },
      { category: 'password_reset' as const, href, hours: 72 },
      { category: 'invitation' as const, href, hours: 72 },
      { category: 'password_reset_self' as const, href, minutes: 30 },
    ]) {
      const { subject, text } = renderMail(content, envelope);
      expect(text).toMatch(/123456|secret-token-value/);
      expect(subject).not.toMatch(/123456|secret-token-value|https?:/);
    }
    const seal = renderMail(
      { category: 'immediate', kind: 'audit_chain_head', count: 7, hash: 'a'.repeat(64), day: '2026-12-01', href: 'https://trustline.example/en/admin/audit' },
      envelope,
    );
    expect(seal.subject).not.toContain('a'.repeat(64));
  });

  it('names every kind once, in a shape the table takes', () => {
    const kinds = LOG_KINDS.map((k) => k.kind);
    expect(new Set(kinds).size).toBe(kinds.length);
    for (const kind of kinds) expect(kind).toMatch(/^[a-z_]{1,60}$/);
    expect(kinds).toEqual(expect.arrayContaining(['incident_reported', 'daily_digest', 'acknowledgements_overdue_digest', 'invitation', 'sign_in_code', 'connection_test']));
  });

  it('says how an email went out by the connection’s kind only, never which connection', () => {
    const sender = (mode: MailSender['mode']): MailSender => ({ mode, send: () => Promise.resolve(), close: () => Promise.resolve() });
    const base: MailRoute = { key: 'default', sender: sender('smtp'), connectionId: null, connectionKind: null };
    expect(routeOf(base)).toEqual({ route: 'deployment', connectionKind: null });
    expect(routeOf({ ...base, sender: sender('outbox') })).toEqual({ route: 'outbox', connectionKind: null });
    const own = { ...base, key: 'connection:c1', connectionId: '00000000-0000-4000-8000-0000000000c1', connectionKind: 'sendgrid' as const };
    expect(routeOf(own)).toEqual({ route: 'connection', connectionKind: 'sendgrid' });
    // Kept in the outbox, whatever connection the client has.
    expect(routeOf({ ...own, key: 'default', sender: sender('outbox') })).toEqual({ route: 'outbox', connectionKind: null });
    expect(
      routeOf({ held: 'credentials_missing', key: 'connection:c1', connectionId: own.connectionId, connectionKind: 'smtp', credentialEnv: 'MAIL_CREDENTIAL_X' }),
    ).toEqual({ route: 'connection', connectionKind: 'smtp' });
  });
});

describe('a page cursor of the sent-email log (security review of the API, L2)', () => {
  const cursor = (text: string) => Buffer.from(text, 'utf8').toString('base64url');
  const id = '0b5e4c1a-7d2f-4e8b-9a1c-3f6d2e8b7a10';

  it('is read back as written', () => {
    expect(readLogCursor(cursor(`2026-12-01T08:00:00.123456Z|${id}`))).toEqual({ at: '2026-12-01T08:00:00.123456Z', id });
  });

  it('is refused when forged: an id that is not a UUID, or a moment that does not exist', () => {
    for (const forged of [
      `2026-12-01T08:00:00.123456Z|${'-'.repeat(36)}`,
      `2026-12-01T08:00:00.123456Z|${'a'.repeat(36)}`,
      `2026-13-01T08:00:00.123456Z|${id}`,
      `2026-02-30T08:00:00.123456Z|${id}`,
      `2026-12-01T25:00:00.123456Z|${id}`,
      `2026-12-01T08:61:00.123456Z|${id}`,
      `0000-00-00T00:00:00.000000Z|${id}`,
      'not a cursor',
    ]) {
      expect(readLogCursor(cursor(forged)), forged).toBeNull();
    }
  });
});
