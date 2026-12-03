import { parseSecretList } from './with-key-vault.js';

/** One-off jobs read their secrets from Key Vault themselves (security review 34, H1 and L6). */
describe('the Key Vault secret list of a job', () => {
  it('takes NAME=secret URL pairs', () => {
    expect(parseSecretList('DATABASE_URL=https://trustline-kva-acme.vault.azure.net/secrets/database-url-owner; APP_DATABASE_URL=https://trustline-kv-acme.vault.azure.net/secrets/database-url-app')).toEqual([
      { name: 'DATABASE_URL', url: 'https://trustline-kva-acme.vault.azure.net/secrets/database-url-owner' },
      { name: 'APP_DATABASE_URL', url: 'https://trustline-kv-acme.vault.azure.net/secrets/database-url-app' },
    ]);
    expect(parseSecretList('')).toEqual([]);
  });

  it('refuses anything that is not a vault secret of Azure', () => {
    for (const bad of ['DATABASE_URL=http://example.com/x', 'lower=https://a.vault.azure.net/secrets/x', 'X=https://evil.example/secrets/x', 'X=https://a.vault.azure.net/secrets/x/version/../y']) {
      expect(() => parseSecretList(bad)).toThrow();
    }
  });
});
