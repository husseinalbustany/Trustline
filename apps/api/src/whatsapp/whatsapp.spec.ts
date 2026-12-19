import { createHmac } from 'node:crypto';
import { codeHash, numberHash, openNumber, sealNumber, signedByMeta, verifyTokenMatches, whatsappBootProblem, whatsappConfigured } from './keys.js';
import { asksAnonymous, last4, linkCodeIn, newLinkCode, newReportCode, normalizeNumber } from './phone.js';
import { guessLanguage, replies } from './replies.js';
import { readWebhook } from './webhook-input.js';
import { keepToLists, type Extraction } from './extraction.js';
import { safeAudioType } from './whatsapp.service.js';

const TENANT = '00000000-0000-4000-8000-000000000001';
const OTHER = '00000000-0000-4000-8000-000000000002';

const sign = (body: Buffer, secret = process.env.WHATSAPP_APP_SECRET!) =>
  `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;

describe('WhatsApp keys (docs/specs/whatsapp-reporting.md, "Privacy")', () => {
  it('takes only a body Meta signed, byte for byte', () => {
    const body = Buffer.from('{"object":"whatsapp_business_account","entry":[]}');
    expect(signedByMeta(body, sign(body))).toBe(true);
    expect(signedByMeta(Buffer.from(`${body.toString()} `), sign(body))).toBe(false);
    expect(signedByMeta(body, sign(body, 'another secret'))).toBe(false);
    expect(signedByMeta(body, undefined)).toBe(false);
    expect(signedByMeta(body, 'sha256=nothex')).toBe(false);
    expect(signedByMeta(body, sign(body), { ...process.env, WHATSAPP_APP_SECRET: '' })).toBe(false);
  });

  it('checks the verify token', () => {
    expect(verifyTokenMatches(process.env.WHATSAPP_VERIFY_TOKEN)).toBe(true);
    expect(verifyTokenMatches('wrong')).toBe(false);
    expect(verifyTokenMatches(undefined)).toBe(false);
  });

  it('hashes a number differently at each client, and never keeps it plain', () => {
    const a = numberHash(TENANT, '+97150000000');
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).toBe(numberHash(TENANT, '+97150000000'));
    expect(a).not.toBe(numberHash(OTHER, '+97150000000'));
    expect(a).not.toContain('97150000000');
    expect(codeHash(TENANT, 'ABCDEFGH')).not.toBe(codeHash(OTHER, 'ABCDEFGH'));
  });

  it('seals a number for one client only', () => {
    const sealed = sealNumber(TENANT, '+97150000000');
    expect(sealed).toMatch(/^v1\./);
    expect(sealed).not.toContain('97150000000');
    expect(openNumber(TENANT, sealed)).toBe('+97150000000');
    expect(() => openNumber(OTHER, sealed)).toThrow();
  });

  it('is set up whole or not at all', () => {
    expect(whatsappConfigured()).toBe(true);
    expect(whatsappBootProblem({ NODE_ENV: 'production' })).toBeNull();
    expect(whatsappBootProblem({ WHATSAPP_KEY: 'x'.repeat(40) })).toMatch(/WHATSAPP_APP_SECRET/);
    expect(whatsappBootProblem({ WHATSAPP_KEY: 'short', WHATSAPP_APP_SECRET: 's', WHATSAPP_VERIFY_TOKEN: 't' })).toMatch(/32 characters/);
    expect(whatsappBootProblem({ NODE_ENV: 'production', WHATSAPP_API: 'fake' })).toMatch(/fake/);
  });
});

describe('WhatsApp numbers and codes', () => {
  it('reads Meta’s number as E.164', () => {
    expect(normalizeNumber('971500000000')).toBe('+971500000000');
    expect(normalizeNumber('+961 3 000 000')).toBe('+9613000000');
    expect(normalizeNumber('0501234567')).toBeNull();
    expect(normalizeNumber('abc')).toBeNull();
    expect(last4('+971500001234')).toBe('1234');
  });

  it('makes codes that cannot be misread', () => {
    for (let i = 0; i < 50; i++) {
      expect(newReportCode()).toMatch(/^WA-[A-HJ-NP-Z2-9]{6}$/);
      expect(newLinkCode()).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    }
  });

  it('reads a link code in English, Arabic and French', () => {
    expect(linkCodeIn('LINK abcd2345')).toBe('ABCD2345');
    expect(linkCodeIn('  ربط ABCD2345 ')).toBe('ABCD2345');
    expect(linkCodeIn('lier ABCD2345')).toBe('ABCD2345');
    expect(linkCodeIn('link ABCD2345 please')).toBeNull();
    expect(linkCodeIn('A patient fell, link ABCD2345')).toBeNull();
  });

  it('knows when a sender asks to report anonymously', () => {
    for (const t of ['anonymous', 'Anonymous.', 'anonyme', 'مجهول', 'بلاغ مجهول']) expect(asksAnonymous(t)).toBe(true);
    expect(asksAnonymous('the patient wished to stay anonymous')).toBe(false);
  });
});

describe('the webhook’s body', () => {
  const call = (value: unknown) => ({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value }] }] });

  it('reads text and voice notes, and what it does not use as other', () => {
    const read = readWebhook(
      call({
        metadata: { phone_number_id: '1234567890' },
        messages: [
          { from: '971500000000', id: 'wamid.1', timestamp: '1766044800', type: 'text', text: { body: 'A patient fell' } },
          { from: '971500000000', id: 'wamid.2', timestamp: '1766044801', type: 'audio', audio: { id: 'media-1', mime_type: 'audio/ogg; codecs=opus' } },
          { from: '971500000000', id: 'wamid.3', timestamp: '1766044802', type: 'image', image: { id: 'media-2' } },
          { nonsense: true },
        ],
        statuses: [{ id: 'wamid.out', status: 'delivered' }, { id: 'wamid.out2', status: 'deleted' }],
      }),
    );
    expect(read?.messages.map((m) => [m.waMessageId, m.kind, m.body, m.mediaId])).toEqual([
      ['wamid.1', 'text', 'A patient fell', null],
      ['wamid.2', 'audio', null, 'media-1'],
      ['wamid.3', 'other', null, null],
    ]);
    expect(read?.messages[0].phoneNumberId).toBe('1234567890');
    expect(read?.messages[0].sentAt.toISOString()).toBe('2025-12-18T08:00:00.000Z');
    expect(read?.statuses).toEqual([{ phoneNumberId: '1234567890', waMessageId: 'wamid.out', status: 'delivered' }]);
  });

  it('is not a call from Meta otherwise', () => {
    expect(readWebhook({ object: 'page', entry: [] })).toBeNull();
    expect(readWebhook(null)).toBeNull();
    expect(readWebhook(call({ no: 'metadata' }))).toEqual({ messages: [], statuses: [] });
  });
});

describe('answers to the sender', () => {
  it('answers in the sender’s language', () => {
    expect(guessLanguage('سقط مريض', 'en')).toBe('ar');
    expect(guessLanguage('Bonjour, un patient est tombé', 'en')).toBe('fr');
    expect(guessLanguage('A patient fell', 'ar')).toBe('ar');
    expect(guessLanguage(null, 'de')).toBe('en');
  });

  it('warns an anonymous sender that WhatsApp still sees their number', () => {
    expect(replies('en').receivedAnonymous('WA-ABCDEF')).toMatch(/WhatsApp itself still sees your number/);
    expect(replies('ar').receivedAnonymous('WA-ABCDEF')).toContain('WA-ABCDEF');
    expect(replies('en').notLinked(false)).not.toMatch(/anonymous/i);
  });
});

describe('what the AI read', () => {
  const field = <T>(value: T, confidence = 0.9) => ({ value, confidence, evidence: 'from the message' });
  const data: Extraction = {
    language: 'en',
    summaryEnglish: 'A fall',
    type: field('incident' as never),
    categoryCode: field('NOT-A-CODE'),
    orgUnitId: field('00000000-0000-4000-8000-00000000000a'),
    occurredAt: field('yesterday'),
    description: field('A patient fell'),
    immediateAction: field(null),
    harmLevelSuggestion: field('mild' as never),
    mayIdentifyPatient: false,
  } as Extraction;

  it('keeps only categories, units and times that exist', () => {
    const kept = keepToLists(data, {
      timeZone: 'Asia/Dubai',
      categories: [{ code: 'FALL', name: 'Fall' }],
      units: [{ id: '00000000-0000-4000-8000-00000000000a', name: 'Ward A' }],
    } as never);
    expect(kept.categoryCode.value).toBeNull();
    expect(kept.orgUnitId.value).toBe('00000000-0000-4000-8000-00000000000a');
    expect(kept.occurredAt.value).toBeNull();
    expect(kept.description.value).toBe('A patient fell');
  });

  it('serves a voice note only as audio', () => {
    expect(safeAudioType('audio/ogg; codecs=opus')).toBe('audio/ogg');
    expect(safeAudioType('text/html')).toBe('application/octet-stream');
    expect(safeAudioType(null)).toBe('application/octet-stream');
  });
});
