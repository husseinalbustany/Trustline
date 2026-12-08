import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { base32, otpauthUri } from '../security/totp.js';
import { seedSignIn } from './seed-sign-in.js';

/** Security review 46, C6: the setup links of the people a seed enrols. */
describe('where a seed puts the two-factor setup links', () => {
  const secret = Buffer.from('12345678901234567890');
  const uri = otpauthUri(secret, 'Trustline', 'admin@demo.invalid');
  // The API as the seed meets it for someone who must set two-factor up.
  const call = async (_method: string, path: string) => {
    if (path === '/auth/login') return { code: 'two_factor_enrolment_required', challenge: 'c' };
    if (path === '/auth/login/two-factor/enrol') return { secret: base32(secret), otpauthUri: uri };
    return { cookie: 'session=1' };
  };
  let dir: string;
  let printed: string[];
  const tty = process.stdout.isTTY;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'trustline-seed-spec-'));
    printed = [];
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => void printed.push(args.join(' ')));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.SEED_TWO_FACTOR_FILE;
    process.stdout.isTTY = tty;
    rmSync(dir, { recursive: true, force: true });
  });

  it('writes them to the named file, for its owner only, and prints none of them', async () => {
    const file = join(dir, 'two-factor.txt');
    process.env.SEED_TWO_FACTOR_FILE = file;
    const { login, printEnrolled } = seedSignIn(call as never, 'demo', 'not-a-real-password');
    await login('admin@demo.invalid');
    printEnrolled();
    expect(readFileSync(file, 'utf8')).toContain(`admin@demo.invalid: ${uri}`);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(printed.join('\n')).not.toMatch(/otpauth|secret=/);
    expect(printed.join('\n')).toContain(file);
    // A second client of the same run is added to it.
    printEnrolled();
    expect(readFileSync(file, 'utf8').split(uri).length - 1).toBe(2);
  });

  it('never prints them to a terminal: a file of the run own, named in what is printed', async () => {
    process.stdout.isTTY = true;
    const { login, printEnrolled } = seedSignIn(call as never, 'demo', 'not-a-real-password');
    await login('admin@demo.invalid');
    printEnrolled();
    expect(printed.join('\n')).not.toMatch(/otpauth|secret=/);
    const file = /are in (\S+) /.exec(printed.join('\n'))![1];
    try {
      expect(readFileSync(file, 'utf8')).toContain(uri);
      expect(statSync(file).mode & 0o777).toBe(0o600);
    } finally {
      rmSync(join(file, '..'), { recursive: true, force: true });
    }
  });

  it('says nothing when it enrolled nobody', () => {
    seedSignIn(call as never, 'demo', 'not-a-real-password').printEnrolled();
    expect(printed).toEqual([]);
  });
});
