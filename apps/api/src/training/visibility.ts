import { sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import type { AuthContext } from '../identity/auth.service.js';
import { covers, reachOf } from '../identity/scope.js';

/**
 * Who may see and do what in the training module (docs/specs/training.md,
 * "Permissions"), written once and used by every route, list, count and
 * check:
 *
 * - a course is managed by `training.manage` over its owning unit (the
 *   whole organization's courses: a grant for the whole organization), and
 *   by its owner;
 * - a person's training is read by `training.view` or `training.manage`
 *   over their unit (a person with no unit: a grant for the whole
 *   organization), and by the person;
 * - assignments of a person are managed by `training.manage` over their
 *   unit; a requirement by `training.manage` over its unit.
 */

export const managesCourse = (auth: AuthContext, course: { ownerUnitId: string | null; ownerId: string }) =>
  course.ownerId === auth.user.id || covers(auth, 'training.manage', course.ownerUnitId);

export const managesUnit = (auth: AuthContext, unitId: string | null) => covers(auth, 'training.manage', unitId);

export const readsPeopleOf = (auth: AuthContext, unitId: string | null) =>
  covers(auth, 'training.view', unitId) || covers(auth, 'training.manage', unitId);

/** A unit and the units beneath it, as a subquery for `in`. */
export const unitAndBeneath = (unitId: string) => sql`(
  with recursive below (id) as (
    select o.id from org_units o where o.id = ${unitId}::uuid
    union
    select c.id from org_units c join below b on c.parent_id = b.id
  ) select id from below)`;

/** Whether the caller holds either permission anywhere. */
export const readsAnyTraining = (auth: AuthContext) =>
  auth.permissions.includes('training.view') || auth.permissions.includes('training.manage');

/**
 * A condition on a unit column: within the reach of these permissions.
 * Null units (the whole organization) only with a grant for the whole
 * organization.
 */
export function unitWithin(auth: AuthContext, permissions: ('training.view' | 'training.manage')[], unit: AnyPgColumn | SQL): SQL {
  const reach = reachOf(auth, permissions);
  if (reach === 'all') return sql`true`;
  if (reach.length === 0) return sql`false`;
  return sql`${unit} in (${sql.join(reach.map((id) => sql`${id}::uuid`), sql`, `)})`;
}
