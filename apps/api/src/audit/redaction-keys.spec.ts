import { createPublicKey, generateKeyPairSync, type KeyObject } from 'node:crypto';
import { AuditKeys, keyIdOf } from './audit-keys.js';
import type { RedactionSigned } from './chain.js';
import { RedactionKeys, redactionKeysBootProblem } from './redaction-keys.js';
import { markerHolds, pathHolds } from './redaction-rules.js';

/**
 * The redaction register's own keys (security review 41, M1): apart from
 * the checkpoints'; rotating them breaks no redaction (a key replaced or
 * retired still checks the rows it signed) and a retired key signs nothing.
 */
describe('the redaction keys', () => {
  const pem = (k: KeyObject, kind: 'private' | 'public') =>
    k.export({ type: kind === 'private' ? 'pkcs8' : 'spki', format: 'pem' }).toString();
  const first = generateKeyPairSync('ed25519');
  const second = generateKeyPairSync('ed25519');
  const firstId = keyIdOf(createPublicKey(first.privateKey));
  const row: RedactionSigned = {
    tenantId: '00000000-0000-4000-8000-000000000001',
    seq: 12,
    entryId: '00000000-0000-4000-8000-000000000002',
    fieldPath: ['description', 'en'],
    marker: '[card data removed, INC-2026-00042]',
    originalBodyHash: 'a'.repeat(64),
    redactedBodyHash: 'b'.repeat(64),
    orderedBy: 'Head of quality',
    reason: 'Card data in a note',
    operator: 'operator@example.test',
    redactedAt: new Date('2026-12-05T10:00:00.000Z'),
  };
  const signedBy = (key: KeyObject) => ({ ...row, ...new RedactionKeys({ AUDIT_REDACTION_KEY: pem(key, 'private') }).sign(row)! });

  it('checks a row signed before the key was replaced, and signs new rows with the new key only', () => {
    const signed = signedBy(first.privateKey);
    expect(signed.keyId).toBe(firstId);
    // The API: public keys only.
    const api = new RedactionKeys({ AUDIT_REDACTION_PUBLIC_KEYS: `${pem(first.publicKey, 'public')},${pem(second.publicKey, 'public')}` });
    expect(api.signer).toBeNull();
    expect(api.sign(row)).toBeNull();
    expect(api.check(signed)).toBe('valid');
    const job = new RedactionKeys({ AUDIT_REDACTION_KEY: pem(second.privateKey, 'private'), AUDIT_REDACTION_PUBLIC_KEYS: pem(first.publicKey, 'public') });
    expect(job.sign(row)!.keyId).toBe(keyIdOf(createPublicKey(second.privateKey)));
    expect(job.check(signed)).toBe('valid');
    expect(api.check({ ...signed, reason: 'Something else' })).toBe('invalid');
  });

  it('a retired key still checks the rows it signed, and signs nothing new', () => {
    const signed = signedBy(first.privateKey);
    const api = new RedactionKeys({ AUDIT_REDACTION_PUBLIC_KEYS: pem(first.publicKey, 'public'), AUDIT_REDACTION_RETIRED_KEY_IDS: firstId });
    expect(api.check(signed)).toBe('valid');
    expect(api.check({ ...signed, signature: Buffer.alloc(64, 7).toString('base64') })).toBe('invalid');
    const retired = new RedactionKeys({ AUDIT_REDACTION_KEY: pem(first.privateKey, 'private'), AUDIT_REDACTION_RETIRED_KEY_IDS: firstId });
    expect(retired.sign(row)).toBeNull();
  });

  it('refuses a key not in its list, and never takes a checkpoint key for a redaction key', () => {
    const signed = signedBy(first.privateKey);
    expect(new RedactionKeys({ AUDIT_REDACTION_PUBLIC_KEYS: pem(second.publicKey, 'public') }).check(signed)).toBe('unknown');
    expect(new RedactionKeys({}).check({ ...signed, keyId: null, signature: null })).toBe('unsigned');
    // The checkpoints' key, even the same one, checks no row: the lists are apart.
    const saved = process.env.AUDIT_SIGNING_KEY;
    process.env.AUDIT_SIGNING_KEY = pem(first.privateKey, 'private');
    try {
      const checkpoints = new AuditKeys();
      expect(checkpoints.verifiers.has(firstId)).toBe(true);
      expect(new RedactionKeys({ AUDIT_SIGNING_KEY: pem(first.privateKey, 'private') }).check(signed)).toBe('unknown');
    } finally {
      process.env.AUDIT_SIGNING_KEY = saved;
    }
  });

  it('publishes each key with its id and whether it is retired, and a retired id without its key', () => {
    const secondId = keyIdOf(createPublicKey(second.privateKey));
    const api = new RedactionKeys({
      AUDIT_REDACTION_PUBLIC_KEYS: pem(first.publicKey, 'public'),
      AUDIT_REDACTION_RETIRED_KEY_IDS: `${firstId},${secondId}`,
    });
    expect(api.published).toEqual([
      { keyId: firstId, algorithm: 'Ed25519', publicKey: first.publicKey.export({ type: 'spki', format: 'der' }).toString('base64'), retired: true },
      { keyId: secondId, algorithm: 'Ed25519', publicKey: null, retired: true },
    ]);
    expect(new RedactionKeys({}).published).toEqual([]);
  });

  it('stops the API in production for a malformed list or the private key in its process (security review 43, S2)', () => {
    const good = new RedactionKeys({ AUDIT_REDACTION_PUBLIC_KEYS: pem(first.publicKey, 'public') });
    expect(redactionKeysBootProblem(good, { NODE_ENV: 'production' })).toBeNull();
    const malformed = new RedactionKeys({ AUDIT_REDACTION_PUBLIC_KEYS: 'not a key' });
    expect(malformed.problems).toHaveLength(1);
    expect(redactionKeysBootProblem(malformed, { NODE_ENV: 'production' })).toMatch(/not an Ed25519 public key/);
    expect(redactionKeysBootProblem(malformed, { NODE_ENV: 'development' })).toBeNull();
    expect(redactionKeysBootProblem(good, { NODE_ENV: 'production', AUDIT_REDACTION_KEY: pem(first.privateKey, 'private') })).toMatch(/must not be set for the API/);
    expect(redactionKeysBootProblem(good, { NODE_ENV: 'production', AUDIT_REDACTION_KEY_FILE: '/run/secrets/x' })).toMatch(/must not be set for the API/);
  });

  it('takes one marker and plain paths only', () => {
    expect(markerHolds('[card data removed]')).toBe(true);
    expect(markerHolds('[card data removed, INC-2026-00042]')).toBe(true);
    for (const bad of ['[card data removed, INC-2026-000420]', '[removed]', '[card data removed] and more', 'card data removed', '[card data removed, see 4111 1111 1111 1111]']) {
      expect(markerHolds(bad)).toBe(false);
    }
    expect(pathHolds(['description', 'en'])).toBe(true);
    for (const bad of [[], ['-1'], ['a b'], Array.from({ length: 11 }, () => 'k')]) expect(pathHolds(bad)).toBe(false);
  });
});
