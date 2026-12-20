import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * The secrets of WhatsApp reporting (docs/specs/whatsapp-reporting.md,
 * "Privacy"), all read from the environment, none stored:
 *
 * - WHATSAPP_KEY (32 characters or more): a sender's number is kept only as
 *   a keyed hash of it (to match it to a linked member of staff), and the
 *   number answers go to is sealed with a key derived from it.
 * - WHATSAPP_APP_SECRET: Meta signs every webhook call with the app's secret
 *   (X-Hub-Signature-256); a call it does not sign is refused.
 * - WHATSAPP_VERIFY_TOKEN: what Meta sends once, when the webhook is set up.
 */
export const KEY_VARIABLE = 'WHATSAPP_KEY';
export const APP_SECRET_VARIABLE = 'WHATSAPP_APP_SECRET';
export const VERIFY_TOKEN_VARIABLE = 'WHATSAPP_VERIFY_TOKEN';

function material(env: NodeJS.ProcessEnv = process.env) {
  const value = env[KEY_VARIABLE]?.trim() ?? '';
  if (value.length < 32) throw new Error(`${KEY_VARIABLE} must hold 32 characters or more`);
  return value;
}

const derive = (info: string) => Buffer.from(hkdfSync('sha256', material(), 'trustline.whatsapp', info, 32));

/** Whether WhatsApp reporting can work on this server: its three secrets are set. */
export function whatsappConfigured(env: NodeJS.ProcessEnv = process.env) {
  return (
    (env[KEY_VARIABLE]?.trim().length ?? 0) >= 32 &&
    !!env[APP_SECRET_VARIABLE]?.trim() &&
    !!env[VERIFY_TOKEN_VARIABLE]?.trim()
  );
}

/**
 * A number as its keyed hash, per client: the same number gives another
 * hash at another client, so no hash can be matched across clients.
 */
export function numberHash(tenantId: string, number: string) {
  return createHmac('sha256', derive('number-hash')).update(`${tenantId}:${number}`).digest('hex');
}

/** A link code as its keyed hash, per client. */
export function codeHash(tenantId: string, code: string) {
  return createHmac('sha256', derive('link-code')).update(`${tenantId}:${code}`).digest('hex');
}

/**
 * Seals a number for one client: the client's id is bound in, so a sealed
 * number copied to another client does not open there. `v1.` +
 * base64url(iv | tag | ciphertext).
 */
export function sealNumber(tenantId: string, number: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', derive('number-seal'), iv);
  cipher.setAAD(Buffer.from(tenantId));
  const body = Buffer.concat([cipher.update(number, 'utf8'), cipher.final()]);
  return `v1.${Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url')}`;
}

export function openNumber(tenantId: string, sealed: string) {
  if (!sealed.startsWith('v1.')) throw new Error('unknown sealed number format');
  const raw = Buffer.from(sealed.slice(3), 'base64url');
  const decipher = createDecipheriv('aes-256-gcm', derive('number-seal'), raw.subarray(0, 12));
  decipher.setAAD(Buffer.from(tenantId));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
}

/**
 * Whether Meta signed this body with the app's secret: `sha256=<hex>` of an
 * HMAC over the exact bytes received. Compared in constant time. False
 * without a secret, so that nothing is taken unsigned.
 */
export function signedByMeta(body: Buffer, header: string | undefined, env: NodeJS.ProcessEnv = process.env) {
  const secret = env[APP_SECRET_VARIABLE]?.trim();
  if (!secret || !header) return false;
  const match = /^sha256=([0-9a-f]{64})$/i.exec(header.trim());
  if (!match) return false;
  const expected = createHmac('sha256', secret).update(body).digest();
  const given = Buffer.from(match[1], 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** Whether a webhook verification carries the token set for it. Constant time. */
export function verifyTokenMatches(token: string | undefined, env: NodeJS.ProcessEnv = process.env) {
  const expected = env[VERIFY_TOKEN_VARIABLE]?.trim();
  if (!expected || !token) return false;
  const a = createHmac('sha256', 'verify').update(expected).digest();
  const b = createHmac('sha256', 'verify').update(token).digest();
  return timingSafeEqual(a, b);
}

/**
 * What stops the API from starting in production: WhatsApp half set up
 * (some of its secrets set, not all, or a key too short), or the fake Meta
 * client. With none of its secrets set, WhatsApp reporting is simply off.
 * Variables named, never a value.
 */
export function whatsappBootProblem(env: NodeJS.ProcessEnv = process.env): string | null {
  const set = [KEY_VARIABLE, APP_SECRET_VARIABLE, VERIFY_TOKEN_VARIABLE].filter((name) => !!env[name]?.trim());
  if (set.length > 0 && !whatsappConfigured(env)) {
    return `WhatsApp reporting needs ${KEY_VARIABLE} (32 characters or more), ${APP_SECRET_VARIABLE} and ${VERIFY_TOKEN_VARIABLE} all set, or none of them`;
  }
  if (env.NODE_ENV === 'production' && env.WHATSAPP_API?.trim() === 'fake') {
    return 'WHATSAPP_API must not be fake in production';
  }
  return null;
}
