import {
  base32,
  codeAt,
  fromBase32,
  looksLikeRecoveryCode,
  matchStep,
  newRecoveryCode,
  normalizeRecoveryCode,
  openSecret,
  otpauthUri,
  recoveryCodeHash,
  sealSecret,
  stepAt,
  twoFactorBootProblem,
} from './totp.js';

// RFC 6238, appendix B: the SHA-1 secret and times, last six digits.
const rfcSecret = Buffer.from('12345678901234567890');
const at = (seconds: number) => new Date(seconds * 1000);

describe('TOTP', () => {
  it('gives the RFC 6238 codes', () => {
    expect(codeAt(rfcSecret, stepAt(at(59)))).toBe('287082');
    expect(codeAt(rfcSecret, stepAt(at(1111111109)))).toBe('081804');
    expect(codeAt(rfcSecret, stepAt(at(1234567890)))).toBe('005924');
    expect(codeAt(rfcSecret, stepAt(at(2000000000)))).toBe('279037');
  });

  it('encodes base32 as RFC 4648 does', () => {
    expect(base32(Buffer.from('foobar'))).toBe('MZXW6YTBOI');
    expect(base32(rfcSecret)).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    expect(fromBase32('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ').equals(rfcSecret)).toBe(true);
    for (const n of [1, 5, 10, 20, 32]) {
      const bytes = Buffer.from(Array.from({ length: n }, (_, i) => (i * 37 + n) & 255));
      expect(fromBase32(base32(bytes)).equals(bytes)).toBe(true);
    }
  });

  it('accepts one step early or late, never two, and never a step already used', () => {
    const now = at(1234567890);
    const step = stepAt(now);
    expect(matchStep(rfcSecret, codeAt(rfcSecret, step), now, 0)).toBe(step);
    expect(matchStep(rfcSecret, codeAt(rfcSecret, step - 1), now, 0)).toBe(step - 1);
    expect(matchStep(rfcSecret, codeAt(rfcSecret, step + 1), now, 0)).toBe(step + 1);
    expect(matchStep(rfcSecret, codeAt(rfcSecret, step - 2), now, 0)).toBeNull();
    expect(matchStep(rfcSecret, codeAt(rfcSecret, step + 2), now, 0)).toBeNull();
    // Replay: the step accepted last, or one before it, is refused.
    expect(matchStep(rfcSecret, codeAt(rfcSecret, step), now, step)).toBeNull();
    expect(matchStep(rfcSecret, codeAt(rfcSecret, step - 1), now, step)).toBeNull();
    expect(matchStep(rfcSecret, codeAt(rfcSecret, step + 1), now, step)).toBe(step + 1);
    expect(matchStep(rfcSecret, '12345', now, 0)).toBeNull();
    expect(matchStep(rfcSecret, 'abcdef', now, 0)).toBeNull();
  });

  it('writes the URI authenticator apps read', () => {
    const uri = new URL(otpauthUri(rfcSecret, 'Trustline', 'someone@test.invalid'));
    expect(uri.protocol).toBe('otpauth:');
    expect(uri.searchParams.get('secret')).toBe(base32(rfcSecret));
    expect(uri.searchParams.get('digits')).toBe('6');
    expect(uri.searchParams.get('period')).toBe('30');
    expect(uri.searchParams.get('algorithm')).toBe('SHA1');
  });
});

describe('the two-factor key at boot (security review 46, S6)', () => {
  const key = 'k'.repeat(32);

  it('stops production from starting without a key of 32 characters, naming the variable and no value', () => {
    expect(twoFactorBootProblem({ NODE_ENV: 'production' })).toBe('TWO_FACTOR_KEY must hold 32 characters or more in production');
    expect(twoFactorBootProblem({ NODE_ENV: 'production', TWO_FACTOR_KEY: '   ' })).not.toBeNull();
    const short = twoFactorBootProblem({ NODE_ENV: 'production', TWO_FACTOR_KEY: 'too-short-to-be-a-key' });
    expect(short).not.toBeNull();
    expect(short).not.toContain('too-short-to-be-a-key');
  });

  it('lets production start with one, and anything else start without', () => {
    expect(twoFactorBootProblem({ NODE_ENV: 'production', TWO_FACTOR_KEY: key })).toBeNull();
    expect(twoFactorBootProblem({ NODE_ENV: 'development' })).toBeNull();
    expect(twoFactorBootProblem({})).toBeNull();
  });
});

describe('two-factor secrets at rest', () => {
  const tenant = '00000000-0000-4000-8000-000000000001';
  const user = '00000000-0000-4000-8000-000000000002';
  const other = '00000000-0000-4000-8000-000000000003';

  it('encrypts a secret so it opens only for its own person', () => {
    const sealed = sealSecret(rfcSecret, tenant, user);
    expect(sealed.startsWith('v1.')).toBe(true);
    expect(sealed).not.toContain(base32(rfcSecret));
    expect(sealSecret(rfcSecret, tenant, user)).not.toBe(sealed);
    expect(openSecret(sealed, tenant, user).equals(rfcSecret)).toBe(true);
    expect(() => openSecret(sealed, tenant, other)).toThrow();
  });

  it('refuses without a key of 32 characters or more', () => {
    const kept = process.env.TWO_FACTOR_KEY;
    process.env.TWO_FACTOR_KEY = 'short';
    try {
      expect(() => sealSecret(rfcSecret, tenant, user)).toThrow(expect.objectContaining({ status: 503 }));
    } finally {
      process.env.TWO_FACTOR_KEY = kept;
    }
  });

  it('hashes recovery codes whatever their case, spaces and hyphens, per client', () => {
    const code = newRecoveryCode();
    expect(code).toMatch(/^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/);
    expect(looksLikeRecoveryCode(code)).toBe(true);
    expect(looksLikeRecoveryCode('123456')).toBe(false);
    expect(normalizeRecoveryCode(` ${code.toUpperCase()} `)).toBe(code.replace(/-/g, ''));
    const hash = recoveryCodeHash(tenant, code);
    expect(recoveryCodeHash(tenant, code.toUpperCase().replace(/-/g, ' '))).toBe(hash);
    expect(recoveryCodeHash(other, code)).not.toBe(hash);
    expect(hash).not.toContain(code.replace(/-/g, ''));
  });
});
