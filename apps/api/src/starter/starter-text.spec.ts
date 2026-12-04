import { INFOSEC_STARTER_CHECKS } from '../compliance/starters.js';
import { INFOSEC_STARTER_COURSES, INFOSEC_STARTER_DOCUMENTS, INFOSEC_STARTER_RISKS } from '../identity/infosec-content.js';
import { holdsCardNumber } from '../security/card-numbers.js';
import { holdsSecretMaterial } from '../security/secret-material.js';

/**
 * The starter content an information-security client loads is written into
 * its records as if typed there, so it must pass what typed text must:
 * no card number (security review 36, I2), and nothing that looks like key
 * material either.
 */
describe('starter content', () => {
  const all = { risks: INFOSEC_STARTER_RISKS, documents: INFOSEC_STARTER_DOCUMENTS, courses: INFOSEC_STARTER_COURSES, checks: INFOSEC_STARTER_CHECKS };

  it.each(Object.entries(all))('holds no card number in its %s', (_, items) => {
    expect(items.length).toBeGreaterThan(0);
    for (const item of items) expect(holdsCardNumber(item)).toBe(false);
  });

  it.each(Object.entries(all))('holds nothing like key material in its %s', (_, items) => {
    for (const item of items) expect(holdsSecretMaterial(item)).toBe(false);
  });
});

describe('what looks like key material', () => {
  it.each([
    ['PEM armour', '-----BEGIN CERTIFICATE-----'],
    ['a long base64 run', 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA'],
    ['32 hex digits', 'uses 00112233445566778899aabbccddeeff here'],
    ['an OpenSSH key', 'ssh-rsa AAAAB3Nza'],
    ['an ECDSA OpenSSH key', 'ecdsa-sha2-nistp256 AAAAE2Vj'],
    ['a per-language value', { en: 'fine', fr: '-----BEGIN RSA PRIVATE KEY-----' }],
  ])('is found in %s', (_, value) => expect(holdsSecretMaterial(value)).toBe(true));

  it.each([
    ['an algorithm', 'RSA-2048'],
    ['a cipher suite', 'TLS_ECDHE_RSA_WITH_AES_256_GCM_SHA384'],
    ['an OpenSSL cipher name', 'ECDHE-RSA-AES256-GCM-SHA384'],
    ['a grouped fingerprint', '3A:7F:1C:9B:22:E4:0D:5A:88:61:F2:3C:AB:90:4E:17'],
    ['a sentence', 'Renewed every year by the network team before the payment season starts.'],
    ['a URL', 'https://vault.example.test/ui/vault/secrets/payments/show/gateway'],
    ['nothing', null],
  ])('is not found in %s', (_, value) => expect(holdsSecretMaterial(value)).toBe(false));
});
