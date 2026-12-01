import { ForbiddenException } from '@nestjs/common';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Transaction } from '../database/client.js';
import { committees, roleAssignments, users } from '../database/schema.js';
import type { AuthContext } from '../identity/auth.service.js';
import { covers } from '../identity/scope.js';
import type { Localized } from '../i18n/locales.js';

/** The source the actions engine files a committee's actions under (docs/specs/committees.md, decision 6). */
export const COMMITTEE_ACTION_SOURCE = 'committee' as const;

export type Committee = {
  id: string;
  code: string;
  name: Localized;
  active: boolean;
  memberRoleId: string | null;
  chairRoleId: string | null;
  revision: number;
};

/**
 * What a caller may do with a committee (docs/specs/committees.md, decision
 * 2): `committees.view` reads every one, `committees.manage` also prepares
 * every one's meetings; a member reads their own; its chair (a holder of its
 * chair role) reads, prepares and signs. Roles and permissions count for the
 * whole organization only, as committee membership always has.
 */
export type Standing = { reads: boolean; prepares: boolean; chairs: boolean; member: boolean; manages: boolean };

export const committeeFields = {
  id: committees.id,
  code: committees.code,
  name: committees.name,
  active: committees.active,
  memberRoleId: committees.memberRoleId,
  chairRoleId: committees.chairRoleId,
  revision: committees.revision,
};

export async function committeeById(tx: Transaction, id: string): Promise<Committee | null> {
  const [row] = await tx.select(committeeFields).from(committees).where(eq(committees.id, id));
  return row ?? null;
}

/** The roles a person holds for the whole organization. */
export async function rolesHeld(tx: Transaction, userId: string): Promise<Set<string>> {
  const rows = await tx
    .select({ roleId: roleAssignments.roleId })
    .from(roleAssignments)
    .where(and(eq(roleAssignments.userId, userId), isNull(roleAssignments.orgUnitId)));
  return new Set(rows.map((r) => r.roleId));
}

export function standingOf(auth: AuthContext, committee: Pick<Committee, 'memberRoleId' | 'chairRoleId'>, held: Set<string>): Standing {
  const manages = covers(auth, 'committees.manage', null);
  const views = covers(auth, 'committees.view', null);
  const chairs = !!committee.chairRoleId && held.has(committee.chairRoleId);
  const member = chairs || (!!committee.memberRoleId && held.has(committee.memberRoleId));
  return { reads: views || manages || member, prepares: manages || chairs, chairs, member, manages };
}

/** The active staff holding a committee's chair role and its member role, by name. */
export async function membersOf(tx: Transaction, committee: Pick<Committee, 'memberRoleId' | 'chairRoleId'>) {
  const roleIds = [committee.chairRoleId, committee.memberRoleId].filter((r): r is string => !!r);
  if (roleIds.length === 0) return { chairs: [], members: [] };
  const rows = await tx
    .selectDistinct({ id: users.id, name: users.name, roleId: roleAssignments.roleId })
    .from(roleAssignments)
    .innerJoin(users, eq(users.id, roleAssignments.userId))
    .where(and(inArray(roleAssignments.roleId, roleIds), isNull(roleAssignments.orgUnitId), eq(users.status, 'active'), eq(users.kind, 'staff')));
  const first = (n: Localized) => Object.values(n).find((v) => !!v) ?? '';
  const byName = (a: { name: Localized }, b: { name: Localized }) => first(a.name).localeCompare(first(b.name));
  const chairs = new Map<string, { id: string; name: Localized }>();
  const members = new Map<string, { id: string; name: Localized }>();
  for (const r of rows) {
    if (r.roleId === committee.chairRoleId) chairs.set(r.id, { id: r.id, name: r.name });
    else members.set(r.id, { id: r.id, name: r.name });
  }
  for (const id of chairs.keys()) members.delete(id);
  return { chairs: [...chairs.values()].sort(byName), members: [...members.values()].sort(byName) };
}

/** Whether a person may be named as a committee's chair: active staff holding its chair role. */
export async function mayChair(tx: Transaction, userId: string, chairRoleId: string | null) {
  if (!chairRoleId) return false;
  const { rows } = await tx.execute(sql`
    select from ${users} u where u.id = ${userId}::uuid and u.status = 'active' and u.kind = 'staff'
      and exists (select from ${roleAssignments} r where r.user_id = u.id and r.role_id = ${chairRoleId}::uuid and r.org_unit_id is null)`);
  return rows.length > 0;
}

/** Names by id, for the people a view mentions. */
export async function namesOf(tx: Transaction, ids: (string | null | undefined)[]) {
  const wanted = [...new Set(ids.filter((i): i is string => !!i))];
  if (wanted.length === 0) return new Map<string, Localized>();
  const rows = await tx.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, wanted));
  return new Map(rows.map((r) => [r.id, r.name]));
}

/**
 * Naming a committee's member or chair role (security review 27, M1): it
 * decides who reads, prepares and signs the committee's minutes, so it
 * needs `committees.manage` for the whole organization (403
 * `missing_permission`), whichever route changes it, and is never a role
 * the caller holds, anywhere (403 `cannot_change_self`): nobody makes
 * themselves a committee's member or chair. `roleIds` are the roles being
 * set (null: a role taken away).
 */
export async function assertMayNameRoles(tx: Transaction, auth: AuthContext, roleIds: (string | null)[]) {
  if (roleIds.length === 0) return;
  if (!covers(auth, 'committees.manage', null)) {
    throw new ForbiddenException({ code: 'missing_permission', permission: 'committees.manage' });
  }
  const named = roleIds.filter((r): r is string => !!r);
  if (named.length === 0) return;
  const [held] = await tx
    .select({ roleId: roleAssignments.roleId })
    .from(roleAssignments)
    .where(and(eq(roleAssignments.userId, auth.user.id), inArray(roleAssignments.roleId, named)))
    .limit(1);
  if (held) throw new ForbiddenException({ code: 'cannot_change_self' });
}

/** Whether a person holds the chair role of any active committee, for the whole organization. */
export async function chairsACommittee(tx: Transaction, userId: string) {
  const [row] = await tx
    .select({ id: committees.id })
    .from(committees)
    .innerJoin(roleAssignments, and(eq(roleAssignments.roleId, committees.chairRoleId), eq(roleAssignments.userId, userId), isNull(roleAssignments.orgUnitId)))
    .where(eq(committees.active, true))
    .limit(1);
  return !!row;
}
