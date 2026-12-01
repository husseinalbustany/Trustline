import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

// scrypt with the parameters OWASP recommends (N=2^17, r=8, p=1).
const N = 2 ** 17;
const R = 8;
const P = 1;
const KEY_LENGTH = 64;
/** The test suite's cost: 32 times cheaper, for passwords made by tests only. */
const TEST_N = 2 ** 12;

/**
 * The cost new hashes are made with: OWASP's, always, except while the API's
 * own test suite runs (Vitest, which sets VITEST, with NODE_ENV=test). A
 * process with NODE_ENV=production gets the full cost whatever else is set,
 * and so does any other: development, an unset NODE_ENV, a script. Hashes
 * are checked with the cost they were made with, as they always were.
 */
export function passwordCost(env: NodeJS.ProcessEnv = process.env): number {
  if (env.NODE_ENV === 'production') return N;
  return env.NODE_ENV === 'test' && env.VITEST === 'true' ? TEST_N : N;
}

function derive(password: string, salt: Buffer, n = passwordCost(), r = R, p = P) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(
      password.normalize('NFKC'),
      salt,
      KEY_LENGTH,
      { N: n, r, p, maxmem: 256 * 1024 * 1024 },
      (err, key) => (err ? reject(err) : resolve(key)),
    );
  });
}

/** Returns `scrypt$N$r$p$salt$hash`, with salt and hash in base64url. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const n = passwordCost();
  const key = await derive(password, salt, n);
  return [
    'scrypt',
    n,
    R,
    P,
    salt.toString('base64url'),
    key.toString('base64url'),
  ].join('$');
}

export async function verifyPassword(
  password: string,
  stored: string,
): Promise<boolean> {
  const [scheme, n, r, p, salt, hash] = stored.split('$');
  if (scheme !== 'scrypt' || !salt || !hash) return false;
  const expected = Buffer.from(hash, 'base64url');
  const actual = await derive(
    password,
    Buffer.from(salt, 'base64url'),
    Number(n),
    Number(r),
    Number(p),
  );
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
