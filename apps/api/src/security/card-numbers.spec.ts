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

  it('security review 34, M1: finds them however typed or pasted', () => {
    const nbsp = ' ';
    const zwsp = '​';
    const arabic = (d: string) => d.replace(/\d/g, (x) => String.fromCharCode(0x0660 + Number(x)));
    const fullwidth = (d: string) => d.replace(/\d/g, (x) => String.fromCharCode(0xff10 + Number(x)));
    for (const text of [
      '4111  1111 1111 1111',
      '4111.1111.1111.1111',
      '4111/1111/1111/1111',
      '4111_1111_1111_1111',
      '4111–1111–1111–1111',
      `4111${nbsp}1111${nbsp}1111${nbsp}1111`,
      `4111${zwsp}111111111111`,
      arabic('4111111111111111'),
      fullwidth('4111 1111 1111 1111'),
      '4111111111111111 123',
      '4111 1111 1111 1111 12/28',
      'ref 7 4111 1111 1111 1111',
    ]) {
      expect(containsCardNumber(text), JSON.stringify(text)).toBe(true);
    }
    // Short numbers, references and dates are not taken for one.
    for (const text of ['Call 00 961 1 234 567', 'Order 1234 5678', 'INC-2026-00042']) {
      expect(containsCardNumber(text), text).toBe(false);
    }
  });

  it('security review 34, M3: never takes an identifier for one', () => {
    for (let i = 0; i < 20_000; i++) {
      const id = crypto.randomUUID();
      expect(containsCardNumber(id)).toBe(false);
      expect(holdsCardNumber({ orgUnitId: id, categoryId: id })).toBe(false);
    }
  });

  it('security review 34, L7: the AI redaction masks fullwidth digits and numbers run into letters', () => {
    const fullwidth = '４１１１ １１１１ １１１１ １１１１';
    for (const text of [`Card ${fullwidth} seen.`, 'Ref visa4111111111111111 in the log.']) {
      const r = new Redaction(new NameIndex([]));
      const sent = r.redact(text);
      expect(sent, text).toContain('[CARD_1]');
      expect(sent).not.toMatch(/4111|４１１１/);
      expect(r.restore(sent)).toBe(text);
    }
  });
});
