import { MEDICAL_AGREEMENT } from './agreement.js';

describe('the medical option’s agreement', () => {
  it('says it is a draft in its version and its text while it is one, so that making it final changes the version', () => {
    expect(MEDICAL_AGREEMENT.version.includes('draft')).toBe(MEDICAL_AGREEMENT.draft);
    if (MEDICAL_AGREEMENT.draft) expect(MEDICAL_AGREEMENT.text.en).toMatch(/^DRAFT FOR LEGAL REVIEW/);
  });
});
