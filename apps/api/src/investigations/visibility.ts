import { sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import type { AuthContext } from '../identity/auth.service.js';
import { covers, reachOf } from '../identity/scope.js';

/**
 * Who may see and do what in the investigations module
 * (docs/specs/investigations.md, decisions 2 and 4), written once:
 *
 * - an investigation is read by `investigations.view` or
 *   `investigations.manage` over its unit (one of the whole organization:
 *   a grant for the whole organization), and by its team;
 * - it is managed (team, incidents, cancelling, due day) by
 *   `investigations.manage` over its unit;
 * - its analysis is written, while it is open, by its team and managers.
 */

export const readsUnit = (auth: AuthContext, unitId: string | null) =>
  covers(auth, 'investigations.view', unitId) || covers(auth, 'investigations.manage', unitId);

export const managesUnit = (auth: AuthContext, unitId: string | null) => covers(auth, 'investigations.manage', unitId);

/** A condition on a unit column: within the reach of these permissions. */
export function unitWithin(auth: AuthContext, permissions: ('investigations.view' | 'investigations.manage')[], unit: AnyPgColumn): SQL {
  const reach = reachOf(auth, permissions);
  if (reach === 'all') return sql`true`;
  if (reach.length === 0) return sql`false`;
  return sql`${unit} in (${sql.join(reach.map((id) => sql`${id}::uuid`), sql`, `)})`;
}
