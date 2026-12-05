import { Injectable } from '@nestjs/common';
import { createPublicKey, sign, verify, type KeyObject } from 'node:crypto';
import { keyIdOf, readKey } from './audit-keys.js';
import { redactionMessage, type RedactionSigned } from './chain.js';

/**
 * The private key that signs rows of the redaction register (security
 * review 41, M1): its own key, never the checkpoints', read only by the
 * redaction job's own identity (`audit-redaction-key`). The API never has it.
 */
export const REDACTION_KEY_VARIABLE = 'AUDIT_REDACTION_KEY';
/** The public keys the API checks register rows with: never checkpoints. */
export const REDACTION_PUBLIC_KEYS_VARIABLE = 'AUDIT_REDACTION_PUBLIC_KEYS';
/** Redaction keys retired: they still check the rows they signed, and sign nothing new. */
export const REDACTION_RETIRED_KEYS_VARIABLE = 'AUDIT_REDACTION_RETIRED_KEY_IDS';

export type RedactionCheck = 'valid' | 'invalid' | 'unknown' | 'unsigned';

/**
 * A redaction key as published at `/audit/keys`, under `redactionKeys`,
 * apart from the checkpoints' keys. `publicKey` is null for a key id retired
 * without its public key: rows under it are refused.
 */
export type PublishedRedactionKey = { keyId: string; algorithm: 'Ed25519'; publicKey: string | null; retired: boolean };

/**
 * Trustline's keys for the redaction register (Ed25519), from the
 * environment, apart from the checkpoints' `AuditKeys`: a row is checked
 * only against `AUDIT_REDACTION_PUBLIC_KEYS` (and the job's own key), and a
 * checkpoint never against those.
 *
 * Rotating: the new key signs; the old public key stays in the list, so
 * its rows still hold. Retiring (`AUDIT_REDACTION_RETIRED_KEY_IDS`) stops a
 * key signing, never checking. A row under a key not in the list is refused.
 */
@Injectable()
export class RedactionKeys {
  readonly signer: { keyId: string; key: KeyObject } | null;
  readonly verifiers = new Map<string, KeyObject>();
  readonly retired = new Set<string>();
  readonly problems: string[] = [];

  constructor(env: NodeJS.ProcessEnv = process.env) {
    let signer: RedactionKeys['signer'] = null;
    const value = env[REDACTION_KEY_VARIABLE]?.trim();
    if (value) {
      try {
        const key = readKey(value, 'private');
        const publicKey = createPublicKey(key);
        signer = { keyId: keyIdOf(publicKey), key };
        this.verifiers.set(signer.keyId, publicKey);
      } catch {
        this.problems.push(`${REDACTION_KEY_VARIABLE} is not an Ed25519 private key`);
      }
    }
    for (const [i, item] of (env[REDACTION_PUBLIC_KEYS_VARIABLE] ?? '').split(',').entries()) {
      if (!item.trim()) continue;
      try {
        const publicKey = readKey(item, 'public');
        this.verifiers.set(keyIdOf(publicKey), publicKey);
      } catch {
        this.problems.push(`${REDACTION_PUBLIC_KEYS_VARIABLE}: key ${i + 1} is not an Ed25519 public key, and is left out`);
      }
    }
    for (const id of (env[REDACTION_RETIRED_KEYS_VARIABLE] ?? '').split(',')) {
      if (id.trim()) this.retired.add(id.trim());
    }
    this.signer = signer;
  }

  /** What anyone may read: each key that checks rows, and each retired id. */
  get published(): PublishedRedactionKey[] {
    const keys: PublishedRedactionKey[] = [...this.verifiers].map(([keyId, key]) => ({
      keyId,
      algorithm: 'Ed25519',
      publicKey: key.export({ type: 'spki', format: 'der' }).toString('base64'),
      retired: this.retired.has(keyId),
    }));
    for (const keyId of this.retired) {
      if (!this.verifiers.has(keyId)) keys.push({ keyId, algorithm: 'Ed25519', publicKey: null, retired: true });
    }
    return keys;
  }

  /** Signs a register row; null when there is no key, or it is retired. */
  sign(r: RedactionSigned) {
    if (!this.signer || this.retired.has(this.signer.keyId)) return null;
    return {
      keyId: this.signer.keyId,
      signature: sign(null, Buffer.from(redactionMessage(r), 'utf8'), this.signer.key).toString('base64'),
    };
  }

  /** Whether a row's signature holds, under a redaction key in the list (retired or not). */
  check(r: RedactionSigned & { keyId: string | null; signature: string | null }): RedactionCheck {
    if (!r.keyId || !r.signature) return 'unsigned';
    const key = this.verifiers.get(r.keyId);
    if (!key) return 'unknown';
    try {
      return verify(null, Buffer.from(redactionMessage(r), 'utf8'), key, Buffer.from(r.signature, 'base64')) ? 'valid' : 'invalid';
    } catch {
      return 'invalid';
    }
  }
}

/**
 * Why the API must not start with these keys (security review 43, S2): in
 * production, any problem with the lists (a malformed key would turn every
 * client's redaction into a break, silently), or the private key present in
 * the API's own process, where it never belongs. Null when it may start.
 */
export function redactionKeysBootProblem(keys: RedactionKeys, env: NodeJS.ProcessEnv = process.env): string | null {
  if (env.NODE_ENV !== 'production') return null;
  if (env[REDACTION_KEY_VARIABLE]?.trim() || env[`${REDACTION_KEY_VARIABLE}_FILE`]?.trim()) {
    return `${REDACTION_KEY_VARIABLE} must not be set for the API: it is the redaction job's alone`;
  }
  if (keys.problems.length > 0) return keys.problems.join('; ');
  return null;
}
