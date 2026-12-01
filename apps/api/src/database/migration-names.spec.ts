import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * A migration that records itself in the audit trail names its own file
 * (security review 27, L5). From 0104 on: the earlier ones that name another
 * migration do so on purpose (a backfill naming what it completes), and
 * entries already written keep what they say.
 */
describe('the migrations’ names in the audit trail', () => {
  const dir = join(import.meta.dirname, '../../drizzle');
  const files = readdirSync(dir).filter((f) => /^\d{4}_.*\.sql$/.test(f) && Number(f.slice(0, 4)) >= 104);

  it('are the files’ own', () => {
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const named = [...readFileSync(join(dir, file), 'utf8').matchAll(/'migration'\s*(?:,|=)\s*'([^']+)'/g)].map((m) => m[1]);
      for (const name of named) expect(`${file}: ${name}`).toBe(`${file}: ${file.replace(/\.sql$/, '')}`);
    }
  });
});
