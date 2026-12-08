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
/**
 * Redaction keys retired, each with its cut-off (security review 43, S4):
 * `<key id>@<moment>`, comma-separated, the moment in ISO 8601 with its
 * zone (`ed25519-0123456789abcdef@2026-12-08T10:00:00Z`). A retired key
 * signs nothing new, and checks only the rows whose entry in the trail a
 * signed checkpoint made by then covers.
 */
export const REDACTION_RETIRED_KEYS_VARIABLE = 'AUDIT_REDACTION_RETIRED_KEY_IDS';
/** A cut-off: a date and a time with its zone, never a bare date (whose zone would be a guess). */
const CUT_OFF = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/;

export type RedactionCheck = 'valid' | 'invalid' | 'unknown' | 'unsigned';

/**
 * A redaction key as published at `/audit/keys`, under `redactionKeys`,
 * apart from the checkpoints' keys. `publicKey` is null for a key id retired
 * without its public key: rows under it are refused. `retiredAt` is a
 * retired key's cut-off (null for a key not retired, or retired without
 * one): what a verifier outside Trustline holds its rows to.
 */
export type PublishedRedactionKey = { keyId: string; algorithm: 'Ed25519'; publicKey: string | null; retired: boolean; retiredAt: string | null };

/**
 * Whether a row under a retired key was made by the key's cut-off (security
 * review 43, S4). The row's own time proves nothing: whoever holds the key
 * signs any time. What cannot be made afterwards is a checkpoint, signed
 * with the checkpoints' key: so the trail's entry of the redaction (at
 * `entrySeq`) must be covered by a trusted checkpoint signed by the
 * cut-off. `now` stands for the checkpoint the running check is about to
 * sign: before the cut-off has come, every row still holds.
 */
export const madeByCutOff = (cutOff: Date, entrySeq: number, checkpoints: readonly { seq: number; at: Date }[], now: Date) =>
  now.getTime() <= cutOff.getTime() || checkpoints.some((cp) => cp.seq >= entrySeq && cp.at.getTime() <= cutOff.getTime());

/**
 * Trustline's keys for the redaction register (Ed25519), from the
 * environment, apart from the checkpoints' `AuditKeys`: a row is checked
 * only against `AUDIT_REDACTION_PUBLIC_KEYS` (and the job's own key), and a
 * checkpoint never against those.
 *
 * Rotating: the new key signs; the old public key stays in the list, so
 * its rows still hold. Retiring (`AUDIT_REDACTION_RETIRED_KEY_IDS`) stops a
 * key signing, and, from its cut-off, checking any row not anchored before
 * it (`madeByCutOff`, applied by the chain check, which knows the
 * checkpoints). A row under a key not in the list is refused.
 */
@Injectable()
export class RedactionKeys {
  readonly signer: { keyId: string; key: KeyObject } | null;
  readonly verifiers = new Map<string, KeyObject>();
  readonly retired = new Set<string>();
  /** Each retired key's cut-off. A retired key with none still checks every row it signed. */
  readonly cutOffs = new Map<string, Date>();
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
    const unread = new Set<string>();
    for (const item of (env[REDACTION_RETIRED_KEYS_VARIABLE] ?? '').split(',')) {
      if (!item.trim()) continue;
      const [id, moment, ...more] = item.trim().split('@').map((part) => part.trim());
      this.retired.add(id);
      const at = moment !== undefined && more.length === 0 && CUT_OFF.test(moment) ? new Date(moment) : null;
      if (at && !Number.isNaN(at.getTime())) {
        // Listed twice: the earlier cut-off, which trusts less.
        const known = this.cutOffs.get(id);
        if (!known || at < known) this.cutOffs.set(id, at);
      } else if (moment !== undefined) {
        unread.add(id);
        this.problems.push(`${REDACTION_RETIRED_KEYS_VARIABLE}: the cut-off of ${id} is not a moment with its zone (2026-12-08T10:00:00Z)`);
      }
    }
    // Retired with its public key kept, and no cut-off: it would check rows
    // signed after it was retired, which is what retiring is to stop (S4).
    for (const id of this.retired) {
      if (this.verifiers.has(id) && !this.cutOffs.has(id) && !unread.has(id)) {
        this.problems.push(`${REDACTION_RETIRED_KEYS_VARIABLE}: ${id} has no cut-off, and still checks every row: write it as ${id}@<moment>`);
      }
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
      retiredAt: this.cutOffs.get(keyId)?.toISOString() ?? null,
    }));
    for (const keyId of this.retired) {
      if (!this.verifiers.has(keyId)) keys.push({ keyId, algorithm: 'Ed25519', publicKey: null, retired: true, retiredAt: this.cutOffs.get(keyId)?.toISOString() ?? null });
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

  /**
   * Whether a row's signature holds, under a redaction key in the list
   * (retired or not). For a retired key that is half the answer: the chain
   * check also holds the row to the key's cut-off (`cutOffs`, `madeByCutOff`).
   */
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
 * client's redaction into a break, silently; a retired key with no cut-off,
 * or one that cannot be read, would go on checking new rows: S4), or the
 * private key present in the API's own process, where it never belongs.
 * Null when it may start.
 */
export function redactionKeysBootProblem(keys: RedactionKeys, env: NodeJS.ProcessEnv = process.env): string | null {
  if (env.NODE_ENV !== 'production') return null;
  if (env[REDACTION_KEY_VARIABLE]?.trim() || env[`${REDACTION_KEY_VARIABLE}_FILE`]?.trim()) {
    return `${REDACTION_KEY_VARIABLE} must not be set for the API: it is the redaction job's alone`;
  }
  if (keys.problems.length > 0) return keys.problems.join('; ');
  return null;
}
