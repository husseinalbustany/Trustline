import { hashPassword, passwordCost, verifyPassword } from './passwords.js';

describe('password hashing', () => {
  it('uses OWASP’s cost everywhere but the test suite, and always in production', () => {
    const full = 2 ** 17;
    expect(passwordCost({ NODE_ENV: 'production' })).toBe(full);
    expect(passwordCost({ NODE_ENV: 'production', VITEST: 'true' })).toBe(full);
    expect(passwordCost({ NODE_ENV: 'development' })).toBe(full);
    expect(passwordCost({ NODE_ENV: 'development', VITEST: 'true' })).toBe(full);
    expect(passwordCost({})).toBe(full);
    expect(passwordCost({ VITEST: 'true' })).toBe(full);
    expect(passwordCost({ NODE_ENV: 'test' })).toBe(full);
    expect(passwordCost({ NODE_ENV: 'test', VITEST: 'true' })).toBeLessThan(full);
    // And this suite runs with the cheaper one.
    expect(passwordCost()).toBe(2 ** 12);
  });

  it('checks a hash with the cost it was made with', async () => {
    const hash = await hashPassword('correct horse');
    expect(hash.split('$')[1]).toBe(String(passwordCost()));
    expect(await verifyPassword('correct horse', hash)).toBe(true);
    expect(await verifyPassword('wrong horse', hash)).toBe(false);
  });
});
