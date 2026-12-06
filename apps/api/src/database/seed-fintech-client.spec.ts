import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { assertOutsideRepository, DEFAULT_CLIENT, readClientFile, STORY_KEYS } from './seed-fintech-client.js';

const example = JSON.parse(readFileSync(join(import.meta.dirname, 'fintech-client.example.json'), 'utf8'));
const dir = mkdtempSync(join(tmpdir(), 'fintech-client-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

let n = 0;
/** Writes a variant of the example file and reads it back. */
const read = (change: (file: typeof example) => void) => {
  const file = structuredClone(example);
  change(file);
  const path = join(dir, `${(n += 1)}.client.json`);
  writeFileSync(path, JSON.stringify(file));
  return () => readClientFile(path);
};

describe('the fintech seed\'s people file', () => {
  it('reads the example: English only, every story key played once, roles by code or name', () => {
    const client = read(() => {})();
    expect(client.company).toEqual({ en: example.company.en });
    expect(client.fromFile).toBe(true);
    expect(client.people.flatMap((p) => p.plays).sort()).toEqual([...STORY_KEYS].sort());
    expect(client.people.filter((p) => p.roles.includes('administrator') || p.plays.includes('admin'))).toHaveLength(3);
  });

  it('keeps the built-in client as it was: ten invented people, one part each, all with passwords', () => {
    expect(DEFAULT_CLIENT.slug).toBe('fintech-demo');
    expect(DEFAULT_CLIENT.people.map((p) => p.plays)).toEqual(STORY_KEYS.map((k) => [k]));
    expect(DEFAULT_CLIENT.people.every((p) => p.signIn === 'password' && p.roles.length === 0)).toBe(true);
  });

  it('names each faulty field and never repeats a value', () => {
    const load = read((f) => {
      f.company = { en: 'Name', ar: 'SECRET-COMPANY' };
      f.languages = ['en', 'fr'];
      f.unexpected = 'SECRET-VALUE';
      f.people[1].roles = ['SECRET-ROLE'];
    });
    expect(load).toThrow(/company: Unrecognized key/);
    expect(load).toThrow(/languages: only \["en"\]/);
    expect(load).toThrow(/people\[1\]\.roles\[0\]: is not a built-in role/);
    expect(load).toThrow(/Unrecognized key: "unexpected"/);
    expect(load).not.toThrow(/SECRET-(COMPANY|VALUE|ROLE)/);
  });

  it('refuses a story key played twice or by nobody, a duplicate person, an address elsewhere and a demo slug', () => {
    const load = read((f) => {
      f.slug = 'showcase';
      f.people[2].plays.push('samir');
      f.people[4].plays = ['jonas'];
      f.people[5].key = f.people[0].key;
      f.people[3].email = 'someone@elsewhere.example';
    });
    expect(load).toThrow(/slug: is one of the built-in demonstration clients/);
    expect(load).toThrow(/people\[2\]\.plays\[1\]: "samir" is also played by people\[1\]/);
    expect(load).toThrow(/people: nobody plays "priya"/);
    expect(load).toThrow(/people\[5\]\.key: is also the key of people\[0\]/);
    expect(load).toThrow(/people\[3\]\.email: is not at the client's domain/);
    expect(load).not.toThrow(/elsewhere\.example/);
  });

  it('refuses a file that is not JSON without quoting it', () => {
    const path = join(dir, 'broken.client.json');
    writeFileSync(path, '{ "slug": "SECRET-TEXT", ');
    expect(() => readClientFile(path)).toThrow(/is not valid JSON\.$/);
    expect(() => readClientFile(path)).not.toThrow(/SECRET-TEXT/);
  });

  it('refuses a file inside the repository unless git ignores it', () => {
    // A folder inside the repository that git does not ignore, made for this test.
    const inside = join(import.meta.dirname, `.seed-client-spec-${process.pid}`);
    mkdirSync(inside, { recursive: true });
    try {
      const plain = join(inside, 'people.json');
      writeFileSync(plain, JSON.stringify(example));
      expect(() => readClientFile(plain)).toThrow(/inside the repository/);
      expect(() => assertOutsideRepository(join(inside, 'passwords.txt'), 'passwords file')).toThrow(/passwords file .* inside the repository/);
      // Named as git ignores them: allowed.
      const ignored = join(inside, 'people.client.json');
      writeFileSync(ignored, JSON.stringify(example));
      expect(readClientFile(ignored).slug).toBe(example.slug);
      expect(() => assertOutsideRepository(join(inside, 'x-client-passwords.txt'), 'passwords file')).not.toThrow();
      // Outside the repository: allowed.
      expect(() => assertOutsideRepository(join(dir, 'passwords.txt'), 'passwords file')).not.toThrow();
    } finally {
      rmSync(inside, { recursive: true, force: true });
    }
  });
});
