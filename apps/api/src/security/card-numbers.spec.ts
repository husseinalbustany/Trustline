import { containsCardNumber, holdsCardNumber, isCardNumber, luhnValid } from './card-numbers.js';
import { NameIndex, Redaction } from '../ai/redaction.js';

describe('card numbers (industry profiles, decision 10)', () => {
  it('finds a Luhn-valid 13 to 19 digit run, with spaces or dashes, and nothing else', () => {
    expect(luhnValid('4111111111111111')).toBe(true);
    expect(luhnValid('4111111111111112')).toBe(false);
    for (const text of ['card 4111 1111 1111 1111', '4111-1111-1111-1111.', 'x4111111111111111y', 'amex 3782 822463 10005', '5500 0000 0000 0004']) {
      expect(containsCardNumber(text), text).toBe(true);
    }
    for (const text of ['4111 1111 1111 1112', 'phone 0501234567', 'INC-2026-00042', '0000 0000 0000 0000', '41111111111111111111111', '2026-12-03']) {
      expect(containsCardNumber(text), text).toBe(false);
    }
    expect(isCardNumber('4111111111111')).toBe(false);
  });

  it('looks in every text of a body, however nested', () => {
    expect(holdsCardNumber({ title: { en: 'Fine', ar: 'x 4111111111111111' } })).toBe(true);
    expect(holdsCardNumber({ items: [{ note: 'ok' }, { note: 'no' }] })).toBe(false);
  });

  it('is never slow', () => {
    const started = Date.now();
    containsCardNumber('1 '.repeat(50_000));
    expect(Date.now() - started).toBeLessThan(500);
  });

  it('is replaced by a CARD placeholder before AI, and put back after', () => {
    const r = new Redaction(new NameIndex([]));
    const sent = r.redact('The card 4111 1111 1111 1111 was in the log.');
    expect(sent).not.toContain('4111');
    expect(sent).toContain('[CARD_1]');
    expect(r.restore(sent)).toContain('4111 1111 1111 1111');
  });
});
