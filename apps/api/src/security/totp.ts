import { ServiceUnavailableException } from '@nestjs/common';
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

/**
 * TOTP (RFC 6238 over RFC 4226): 30-second steps, 6 digits, HMAC-SHA-1,
 * which every authenticator app reads from an `otpauth://` URI. A code is
 * accepted one step early or late; never for a step at or before the last
 * one accepted (no replay). Secrets are 20 random bytes, kept encrypted
 * (AES-256-GCM) with a key derived from `TWO_FACTOR_KEY`; recovery codes are
 * kept as an HMAC with another key derived from it. Nothing here logs.
 */
export const STEP_SECONDS = 30;
export const DIGITS = 6;
/** Steps either side of now that are accepted (clock drift). */
export const WINDOW = 1;
export const RECOVERY_CODES = 10;

const KEY_VARIABLE = 'TWO_FACTOR_KEY';

/** 503 `two_factor_unavailable`: the server has no key, so no secret is made or read. */
export const unavailable = () => new ServiceUnavailableException({ code: 'two_factor_unavailable' });

/** The two keys derived from `TWO_FACTOR_KEY` (32 characters or more), or 503. */
function keys() {
  const material = process.env[KEY_VARIABLE]?.trim() ?? '';
  if (material.length < 32) throw unavailable();
  const derive = (info: string) => Buffer.from(hkdfSync('sha256', material, 'trustline.two-factor', info, 32));
  return { encryption: derive('secret-encryption'), recovery: derive('recovery-codes') };
}

/** Whether two-factor can be used on this server (its key is set). */
export const twoFactorAvailable = (env: NodeJS.ProcessEnv = process.env) => (env[KEY_VARIABLE]?.trim().length ?? 0) >= 32;

/**
 * Why the API must not start as it is set up, or null (security review 46,
 * S6): in production, without the key, it would start and answer 503 to
 * every administrator at sign-in. The variable's name, never a value.
 */
export const twoFactorBootProblem = (env: NodeJS.ProcessEnv = process.env) =>
  env.NODE_ENV === 'production' && !twoFactorAvailable(env) ? `${KEY_VARIABLE} must hold 32 characters or more in production` : null;

/**
 * Encrypts a secret for one person: the tenant and user ids are bound in
 * as associated data, so a secret copied onto another person's row does
 * not decrypt there. `v1.` + base64url(iv | tag | ciphertext).
 */
export function sealSecret(secret: Buffer, tenantId: string, userId: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keys().encryption, iv);
  cipher.setAAD(Buffer.from(`${tenantId}.${userId}`));
  const body = Buffer.concat([cipher.update(secret), cipher.final()]);
  return `v1.${Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url')}`;
}

export function openSecret(sealed: string, tenantId: string, userId: string) {
  if (!sealed.startsWith('v1.')) throw new Error('unknown secret format');
  const raw = Buffer.from(sealed.slice(3), 'base64url');
  const decipher = createDecipheriv('aes-256-gcm', keys().encryption, raw.subarray(0, 12));
  decipher.setAAD(Buffer.from(`${tenantId}.${userId}`));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]);
}

export const newSecret = () => randomBytes(20);

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** RFC 4648 base32, without padding: what authenticator apps take. */
export function base32(data: Buffer) {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of data) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

/** The reverse of `base32`, for a secret read back. */
export function fromBase32(text: string) {
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const char of text.toUpperCase().replace(/[\s=]/g, '')) {
    const index = BASE32.indexOf(char);
    if (index < 0) throw new Error('not base32');
    value = ((value << 5) | index) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** The code of one step (RFC 4226 dynamic truncation). */
export function codeAt(secret: Buffer, step: number) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', secret).update(counter).digest();
  const offset = mac[mac.length - 1] & 0x0f;
  const binary = (mac.readUInt32BE(offset) & 0x7fffffff) % 10 ** DIGITS;
  return String(binary).padStart(DIGITS, '0');
}

export const stepAt = (at: Date) => Math.floor(at.getTime() / 1000 / STEP_SECONDS);

/**
 * The step a code matches, within the window and after `lastUsedStep`; null
 * otherwise. Every candidate is compared, in constant time.
 */
export function matchStep(secret: Buffer, code: string, at: Date, lastUsedStep: number) {
  if (!/^\d{6}$/.test(code)) return null;
  const now = stepAt(at);
  let found: number | null = null;
  for (let step = now - WINDOW; step <= now + WINDOW; step++) {
    const same = timingSafeEqual(Buffer.from(codeAt(secret, step)), Buffer.from(code));
    if (same && step > lastUsedStep && found === null) found = step;
  }
  return found;
}

/** The URI an authenticator app reads, as a QR code or typed in. */
export function otpauthUri(secret: Buffer, issuer: string, account: string) {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(account)}`;
  const query = new URLSearchParams({ secret: base32(secret), issuer, algorithm: 'SHA1', digits: String(DIGITS), period: String(STEP_SECONDS) });
  return `otpauth://totp/${label}?${query.toString()}`;
}

/** Recovery codes: `xxxx-xxxx-xxxx`, letters and digits that cannot be misread (about 60 bits). */
const RECOVERY_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
export function newRecoveryCode() {
  const chars = Array.from({ length: 12 }, () => RECOVERY_ALPHABET[randomInt(RECOVERY_ALPHABET.length)]).join('');
  return `${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8)}`;
}

/** What a typed recovery code is compared as: case, spaces and hyphens do not matter. */
export const normalizeRecoveryCode = (code: string) => code.toLowerCase().replace(/[\s-]/g, '');

/** Whether text looks like a recovery code rather than a 6-digit code. */
export const looksLikeRecoveryCode = (code: string) => /^[a-z0-9]{12}$/.test(normalizeRecoveryCode(code));

export function recoveryCodeHash(tenantId: string, code: string) {
  return createHmac('sha256', keys().recovery).update(`${tenantId}.${normalizeRecoveryCode(code)}`).digest('hex');
}
