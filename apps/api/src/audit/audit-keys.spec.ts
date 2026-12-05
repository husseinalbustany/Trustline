import { createPublicKey, generateKeyPairSync, type KeyObject } from 'node:crypto';
import { AuditKeys, keyIdOf, PREVIOUS_KEYS_VARIABLE, RETIRED_KEYS_VARIABLE, SIGNING_KEY_VARIABLE } from './audit-keys.js';
import type { RedactionSigned } from './chain.js';

/**
 * Rotating Trustline's audit key breaks no redaction (security review 39,
 * open point 1): a key replaced or retired still checks the rows it signed,
 * from its public key, and signs nothing new.
 */
describe('the audit keys, for the redaction register', () => {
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
    marker: '[card data removed, INC-TEST]',
    originalBodyHash: 'a'.repeat(64),
    redactedBodyHash: 'b'.repeat(64),
    orderedBy: 'Head of quality',
    reason: 'Card data in a note',
    operator: 'operator@example.test',
    redactedAt: new Date('2026-12-05T10:00:00.000Z'),
  };
  const saved = { ...process.env };
  const keysWith = (env: { signing: string; previous?: string; retired?: string }) => {
    process.env[SIGNING_KEY_VARIABLE] = env.signing;
    process.env[PREVIOUS_KEYS_VARIABLE] = env.previous ?? '';
    process.env[RETIRED_KEYS_VARIABLE] = env.retired ?? '';
    return new AuditKeys();
  };
  afterEach(() => {
    for (const v of [SIGNING_KEY_VARIABLE, PREVIOUS_KEYS_VARIABLE, RETIRED_KEYS_VARIABLE]) {
      if (saved[v] === undefined) delete process.env[v];
      else process.env[v] = saved[v];
    }
  });

  it('checks a row signed before the key was replaced, and signs new rows with the new key only', () => {
    const signed = { ...row, ...keysWith({ signing: pem(first.privateKey, 'private') }).signRedaction(row) };
    expect(signed.keyId).toBe(firstId);
    const now = keysWith({ signing: pem(second.privateKey, 'private'), previous: pem(first.publicKey, 'public') });
    expect(now.checkRedaction(signed)).toBe('valid');
    expect(now.signRedaction(row).keyId).toBe(keyIdOf(createPublicKey(second.privateKey)));
    // Changed afterwards: refused, whichever key.
    expect(now.checkRedaction({ ...signed, reason: 'Something else' })).toBe('invalid');
  });

  it('checks a row signed by a key since retired, while its public key is kept', () => {
    const signed = { ...row, ...keysWith({ signing: pem(first.privateKey, 'private') }).signRedaction(row) };
    const now = keysWith({ signing: pem(second.privateKey, 'private'), previous: pem(first.publicKey, 'public'), retired: firstId });
    expect(now.checkRedaction(signed)).toBe('valid');
    // A forged signature under the retired key's id is still refused.
    expect(now.checkRedaction({ ...signed, signature: Buffer.alloc(64, 7).toString('base64') })).toBe('invalid');
  });

  it('refuses a key it cannot check with: unknown, or retired with its public key dropped', () => {
    const signed = { ...row, ...keysWith({ signing: pem(first.privateKey, 'private') }).signRedaction(row) };
    expect(keysWith({ signing: pem(second.privateKey, 'private') }).checkRedaction(signed)).toBe('unknown');
    expect(keysWith({ signing: pem(second.privateKey, 'private'), retired: firstId }).checkRedaction(signed)).toBe('retired');
  });

  it('signs nothing new with a retired key', () => {
    const retired = keysWith({ signing: pem(first.privateKey, 'private'), retired: firstId });
    expect(retired.signRedaction(row)).toEqual({ keyId: null, signature: null });
    // Its old rows still hold.
    const signed = { ...row, ...keysWith({ signing: pem(first.privateKey, 'private') }).signRedaction(row) };
    expect(retired.checkRedaction(signed)).toBe('valid');
  });
});
