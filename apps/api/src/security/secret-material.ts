import { BadRequestException } from '@nestjs/common';

/**
 * What looks like key material rather than words about it (security review
 * 36, M2, decision 2): where Trustline only records what identifies a key
 * or certificate (docs/specs/pci-inventory.md, decision 5), a value holding
 * one of these is refused outright, for every client.
 *
 * - PEM armour (`-----BEGIN ...`), whatever it wraps;
 * - a run of 40 or more base64 characters without a space, mixing
 *   capitals, small letters and digits (a key, a certificate body or a
 *   token pasted on one line);
 * - a run of 32 or more hexadecimal digits (a raw AES-128 key or longer);
 * - an OpenSSH public or private key line (`ssh-rsa`, `ssh-ed25519`,
 *   `ecdsa-sha2-...`).
 *
 * Underscores and hyphens break a run, so cipher suite names
 * (`TLS_ECDHE_ECDSA_WITH_CHACHA20_POLY1305_SHA256`) and algorithm names pass;
 * so does a fingerprint written with colons or spaces. A thumbprint written
 * as one run of hex is refused: write it grouped.
 */
const PATTERNS = [/-----BEGIN[ A-Z0-9]*-----/i, /[0-9a-f]{32,}/i, /\b(?:ssh-rsa|ssh-ed25519|ecdsa-sha2-nistp\d+)\b/];

/**
 * A base64 run counts when it mixes capitals, small letters and digits, as
 * encoded key material does: a long lowercase path (`/ui/vault/secrets/...`)
 * is no key.
 */
const BASE64_RUN = /[A-Za-z0-9+/]{40,}/g;
const holdsBase64Run = (value: string) => (value.match(BASE64_RUN) ?? []).some((run) => /[A-Z]/.test(run) && /[a-z]/.test(run) && /\d/.test(run));

/** Whether a value, or any string within it (a per-language value), looks like key material. */
export function holdsSecretMaterial(value: unknown): boolean {
  if (typeof value === 'string') return PATTERNS.some((p) => p.test(value)) || holdsBase64Run(value);
  if (value && typeof value === 'object') return Object.values(value).some((v) => holdsSecretMaterial(v));
  return false;
}

/** The refusal: a code, never the text or the field. */
export const secretRefusal = () => new BadRequestException({ code: 'secret_detected' });

/** For a zod schema of free text: `.refine(noSecretMaterial)`, throwing the 400 itself, as `noCardNumber` does. */
export const noSecretMaterial = (value: unknown) => {
  if (holdsSecretMaterial(value)) throw secretRefusal();
  return true;
};
