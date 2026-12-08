import { twoFactorEnforcementWarning } from './two-factor.service.js';

describe('the warning at boot when two-factor is not required (security review 46, C7)', () => {
  it('is given when TWO_FACTOR_ENFORCEMENT is off outside production', () => {
    expect(twoFactorEnforcementWarning({ TWO_FACTOR_ENFORCEMENT: 'off' })).toContain('TWO_FACTOR_ENFORCEMENT is off');
    expect(twoFactorEnforcementWarning({ NODE_ENV: 'development', TWO_FACTOR_ENFORCEMENT: 'off' })).not.toBeNull();
  });

  it('is not given when it is required: by default, with any other value, and always in production', () => {
    expect(twoFactorEnforcementWarning({})).toBeNull();
    expect(twoFactorEnforcementWarning({ TWO_FACTOR_ENFORCEMENT: 'on' })).toBeNull();
    expect(twoFactorEnforcementWarning({ NODE_ENV: 'production', TWO_FACTOR_ENFORCEMENT: 'off' })).toBeNull();
  });
});
