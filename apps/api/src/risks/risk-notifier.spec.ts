import { isSerious } from './risk-notifier.js';

describe('a risk notification’s `serious`', () => {
  it('is set only in the matrix’s highest band', () => {
    expect(isSerious('extreme')).toBe(true);
    expect(isSerious('high')).toBe(false);
    expect(isSerious('medium')).toBe(false);
    expect(isSerious('low')).toBe(false);
    expect(isSerious(null)).toBe(false);
  });
});
