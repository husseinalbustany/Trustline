import { createPublicKey, generateKeyPairSync, type KeyObject } from 'node:crypto';
import { AuditKeys, keyIdOf } from './audit-keys.js';
import type { RedactionSigned } from './chain.js';
import { madeByCutOff, RedactionKeys, redactionKeysBootProblem } from './redaction-keys.js';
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
    const api = new RedactionKeys({ AUDIT_REDACTION_PUBLIC_KEYS: pem(first.publicKey, 'public'), AUDIT_REDACTION_RETIRED_KEY_IDS: `${firstId}@2026-12-08T10:00:00Z` });
    expect(api.problems).toEqual([]);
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
      AUDIT_REDACTION_RETIRED_KEY_IDS: `${firstId}@2026-12-08T12:00:00+02:00,${secondId}`,
    });
    expect(api.published).toEqual([
      { keyId: firstId, algorithm: 'Ed25519', publicKey: first.publicKey.export({ type: 'spki', format: 'der' }).toString('base64'), retired: true, retiredAt: '2026-12-08T10:00:00.000Z' },
      { keyId: secondId, algorithm: 'Ed25519', publicKey: null, retired: true, retiredAt: null },
    ]);
    // An id retired without its public key checks nothing: it needs no cut-off.
    expect(api.problems).toEqual([]);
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

  describe('a retired key’s cut-off (security review 43, S4)', () => {
    const publicKeys = { AUDIT_REDACTION_PUBLIC_KEYS: pem(first.publicKey, 'public') };

    it('is read as <key id>@<moment with its zone>, the earlier one when listed twice', () => {
      const keys = new RedactionKeys({ ...publicKeys, AUDIT_REDACTION_RETIRED_KEY_IDS: ` ${firstId}@2026-12-08T10:00:00Z , ${firstId}@2026-12-01T08:30+02:00 ` });
      expect(keys.problems).toEqual([]);
      expect(keys.retired.has(firstId)).toBe(true);
      expect(keys.cutOffs.get(firstId)).toEqual(new Date('2026-12-01T06:30:00Z'));
    });

    it('is required of a retired key that still checks rows: without one, or with one that cannot be read, the API does not start in production', () => {
      const bare = new RedactionKeys({ ...publicKeys, AUDIT_REDACTION_RETIRED_KEY_IDS: firstId });
      expect(bare.retired.has(firstId)).toBe(true);
      expect(bare.cutOffs.size).toBe(0);
      expect(bare.problems).toEqual([expect.stringMatching(/has no cut-off/)]);
      expect(redactionKeysBootProblem(bare, { NODE_ENV: 'production' })).toMatch(/has no cut-off/);
      expect(redactionKeysBootProblem(bare, { NODE_ENV: 'test' })).toBeNull();
      // A bare date (whose zone would be a guess), words, two moments, an impossible day.
      for (const bad of ['2026-12-08', 'yesterday', '2026-12-08T10:00:00', '2026-12-08T10:00:00Z@2026-12-09T10:00:00Z', '2026-13-45T10:00:00Z', '']) {
        const keys = new RedactionKeys({ ...publicKeys, AUDIT_REDACTION_RETIRED_KEY_IDS: `${firstId}@${bad}` });
        expect(keys.retired.has(firstId)).toBe(true);
        expect(keys.cutOffs.size).toBe(0);
        expect(keys.problems).toEqual([expect.stringMatching(/cut-off of .* is not a moment/)]);
        expect(redactionKeysBootProblem(keys, { NODE_ENV: 'production' })).toMatch(/is not a moment/);
      }
      // The retired key signs nothing, cut-off or not, come or not.
      const job = new RedactionKeys({ AUDIT_REDACTION_KEY: pem(first.privateKey, 'private'), AUDIT_REDACTION_RETIRED_KEY_IDS: `${firstId}@2999-01-01T00:00:00Z` });
      expect(job.sign(row)).toBeNull();
    });

    it('holds a row only when a trusted checkpoint signed by the cut-off covers its entry in the trail', () => {
      const cutOff = new Date('2026-12-08T10:00:00Z');
      const after = new Date('2026-12-09T02:00:00Z');
      const checkpoints = [
        { seq: 40, at: new Date('2026-12-07T02:00:00Z') },
        { seq: 55, at: new Date('2026-12-08T02:00:00Z') },
        { seq: 70, at: new Date('2026-12-09T02:00:00Z') },
      ];
      // Said at 50: under the checkpoint at 55, signed before the cut-off.
      expect(madeByCutOff(cutOff, 50, checkpoints, after)).toBe(true);
      expect(madeByCutOff(cutOff, 55, checkpoints, after)).toBe(true);
      // Said at 56: only the checkpoint at 70 covers it, signed after the cut-off.
      expect(madeByCutOff(cutOff, 56, checkpoints, after)).toBe(false);
      // No checkpoint at all, or none that covers it.
      expect(madeByCutOff(cutOff, 1, [], after)).toBe(false);
      expect(madeByCutOff(cutOff, 71, checkpoints, after)).toBe(false);
      // A checkpoint signed at the very moment counts; the cut-off not yet come, every row holds.
      expect(madeByCutOff(new Date('2026-12-09T02:00:00Z'), 56, checkpoints, after)).toBe(true);
      expect(madeByCutOff(cutOff, 56, checkpoints, new Date('2026-12-08T09:59:59Z'))).toBe(true);
    });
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
