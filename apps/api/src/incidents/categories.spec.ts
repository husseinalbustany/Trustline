import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_INCIDENT_CATEGORIES } from './categories.js';

/**
 * The migration that gives every existing client the defaults (quality
 * review 8, decision 7) writes them out by hand: the same codes, names,
 * order and medical flag as a new client gets. Found in `pending/` until
 * it is numbered, then by its name.
 */
describe('the default incident categories in the migration', () => {
  it('are exactly DEFAULT_INCIDENT_CATEGORIES', () => {
    const dir = resolve(import.meta.dirname, '../../drizzle');
    const pending = resolve(dir, 'pending');
    const files = [
      ...readdirSync(dir).map((f) => resolve(dir, f)),
      ...(readdirSync(dir).includes('pending') ? readdirSync(pending).map((f) => resolve(pending, f)) : []),
    ].filter((f) => f.endsWith('incident_categories_managed.sql'));
    expect(files).toHaveLength(1);
    const sql = readFileSync(files[0], 'utf8');
    const rows = [...sql.matchAll(/\('([a-z_]+)', '(\{[^']+\})', (\d+), (true|false)\)/g)].map(([, code, name, position, clinical]) => ({
      code,
      name: JSON.parse(name) as unknown,
      position: Number(position),
      clinical: clinical === 'true',
    }));
    expect(rows).toEqual(DEFAULT_INCIDENT_CATEGORIES);
  });
});
