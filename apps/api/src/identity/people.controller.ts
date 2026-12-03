import { Controller, ForbiddenException, Get, Query, Req, UseGuards } from '@nestjs/common';
import { and, asc, count, eq, inArray, isNull, ne, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { chairsACommittee } from '../committees/access.js';
import type { Transaction } from '../database/client.js';
import { jobRoles, orgUnits, roleAssignments, roles, userJobRoles, users } from '../database/schema.js';
import { TenantDb } from '../database/tenant-db.service.js';
import { line } from '../i18n/text.js';
import { ForModule } from '../subscriptions/module.decorator.js';
import { parse } from '../training/input.js';
import { unitAndBeneath } from '../training/visibility.js';
import type { AuthContext } from './auth.service.js';
import { permissionInUse, type Permission } from './permissions.js';
import { covers, reachOf } from './scope.js';
import { SessionGuard, type AuthedRequest } from './session.guard.js';

/** At most this many people per page: a picker narrows by search and filters. */
const MAX_PAGE = 50;

/** Those who manage an action, whatever its source (the sources' `managersOf`). */
const ACTION_MANAGERS: Permission[] = ['actions.manage', 'risks.manage', 'incidents.triage', 'investigations.manage'];
const TRAINING_READERS: Permission[] = ['training.view', 'training.manage'];
/** Never offered as a filter, nor given to staff: its access has its own screen. */
const NOT_STAFF_ROLES = ['external_reviewer'];

const PURPOSES = ['committee', 'action', 'investigation', 'investigation_signer', 'training'] as const;
type Purpose = (typeof PURPOSES)[number];

const blankless = (q: unknown) => (q && typeof q === 'object' ? Object.fromEntries(Object.entries(q).filter(([, v]) => v !== '')) : q);

const query = z.preprocess(
  blankless,
  z.strictObject({
    for: z.enum(PURPOSES),
    // `q` searches names and employee numbers; `search` (names only) is kept for the type-ahead pickers.
    q: line(1, 100).optional(),
    search: line(1, 100).optional(),
    // `unitId`: that unit and every unit beneath it; `orgUnitId`: that unit only, as before.
    unitId: z.uuid().optional(),
    orgUnitId: z.uuid().optional(),
    role: z
      .string()
      .regex(/^[a-z][a-z0-9_]{1,49}$/)
      .optional(),
    page: z.coerce.number().int().min(1).max(10_000).default(1),
    pageSize: z.coerce.number().int().min(1).max(MAX_PAGE).default(MAX_PAGE),
  }),
);

const filtersQuery = z.preprocess(blankless, z.strictObject({ for: z.enum(PURPOSES) }));

/**
 * Who a step of the investigation route may name (`ReportService`'s
 * `assertSteps`): `investigations.manage` by any grant, and reading every
 * unit by a grant for the whole organization.
 */
const signsInvestigations = sql`exists (select from ${roleAssignments} ra join ${roles} r on r.id = ra.role_id
    where ra.user_id = ${users.id} and 'investigations.manage' = any(r.permissions))
  and exists (select from ${roleAssignments} ra join ${roles} r on r.id = ra.role_id
    where ra.user_id = ${users.id} and ra.org_unit_id is null
      and ('investigations.view' = any(r.permissions) or 'investigations.manage' = any(r.permissions)))`;

const escapeLike = (text: string) => `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/**
 * A people picker for whoever must choose a person: active staff by id,
 * name, unit, roles and job roles, never an email or an employee number.
 * Only within what the caller may choose for that purpose, the same reach
 * as the route that takes the person:
 *
 * - `for=committee` (meeting attendees, owners of a committee's actions, a
 *   chair): everyone, for holders of `committees.manage` for the whole
 *   organization and the chairs of an active committee;
 * - `for=action` (an action's owner, a reassignment): the people of the
 *   units where the caller manages actions of any source (`actions.manage`,
 *   `risks.manage`, `incidents.triage`, `investigations.manage`), everyone
 *   with one for the whole organization;
 * - `for=investigation` (an investigation's lead and team, a
 *   recommendation's proposed owner, a person named in the approval route):
 *   any active member of staff, as those routes take, for holders of
 *   `investigations.manage` anywhere;
 * - `for=investigation_signer` (a person named in a step of the
 *   investigation approval route): for those who set the route
 *   (`investigations.manage` for the whole organization), only the people
 *   the route takes: holding `investigations.manage` and reading every unit
 *   (`investigations.view` or `.manage` for the whole organization;
 *   security review 30, decision 5), as `PUT
 *   /investigations/settings/route` checks;
 * - `for=training` (a session's list and trainers, an assignment, a
 *   record): the people of the units within the caller's `training.view` or
 *   `training.manage`, as `GET /training/people`.
 *
 * Anyone else: 403. Sorted by name; paged, at most 50 a page.
 */
@Controller('people')
@UseGuards(SessionGuard)
@ForModule('core')
export class PeopleController {
  constructor(private readonly tenantDb: TenantDb) {}

  @Get()
  list(@Query() q: unknown, @Req() req: AuthedRequest) {
    const input = parse(query, q);
    const auth = req.auth;
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const reach = await this.reachFor(tx, auth, input.for);
      const where: (SQL | undefined)[] = [eq(users.status, 'active'), eq(users.kind, 'staff')];
      if (input.for === 'investigation_signer') where.push(signsInvestigations);
      if (reach !== 'all') where.push(reach.length ? inArray(users.orgUnitId, reach) : sql`false`);
      if (input.orgUnitId) where.push(eq(users.orgUnitId, input.orgUnitId));
      if (input.unitId) where.push(sql`${users.orgUnitId} in ${unitAndBeneath(input.unitId)}`);
      if (input.search) where.push(sql`exists (select from jsonb_each_text(${users.name}) n where n.value ilike ${escapeLike(input.search)})`);
      if (input.q) {
        const like = escapeLike(input.q);
        where.push(sql`(exists (select from jsonb_each_text(${users.name}) n where n.value ilike ${like}) or ${users.employeeNumber} ilike ${like})`);
      }
      if (input.role) {
        where.push(
          sql`exists (select from ${roleAssignments} ra join ${roles} r on r.id = ra.role_id where ra.user_id = ${users.id} and r.code = ${input.role})`,
        );
      }
      const condition = and(...where);
      const [{ total }] = await tx.select({ total: count() }).from(users).where(condition);
      const rows = await tx
        .select({ id: users.id, name: users.name, unitId: users.orgUnitId, unitName: orgUnits.name })
        .from(users)
        .leftJoin(orgUnits, eq(orgUnits.id, users.orgUnitId))
        .where(condition)
        .orderBy(asc(sql`${users.name}::text`), asc(users.id))
        .limit(input.pageSize)
        .offset((input.page - 1) * input.pageSize);
      const ids = rows.map((r) => r.id);
      const held = ids.length
        ? await tx
            .selectDistinct({ userId: roleAssignments.userId, code: roles.code, name: roles.name })
            .from(roleAssignments)
            .innerJoin(roles, eq(roles.id, roleAssignments.roleId))
            .where(inArray(roleAssignments.userId, ids))
            .orderBy(asc(roles.code))
        : [];
      const jobs = ids.length
        ? await tx
            .select({ userId: userJobRoles.userId, code: jobRoles.code, name: jobRoles.name })
            .from(userJobRoles)
            .innerJoin(jobRoles, eq(jobRoles.id, userJobRoles.jobRoleId))
            .where(and(inArray(userJobRoles.userId, ids), isNull(userJobRoles.untilAt)))
            .orderBy(asc(jobRoles.code))
        : [];
      return {
        items: rows.map((r) => {
          const mine = jobs.filter((j) => j.userId === r.id).map(({ code, name }) => ({ code, name }));
          return {
            id: r.id,
            name: r.name,
            unit: r.unitId ? { id: r.unitId, name: r.unitName } : null,
            roles: held.filter((h) => h.userId === r.id).map(({ code, name }) => ({ code, name })),
            jobRole: mine[0] ?? null,
            jobRoles: mine,
          };
        }),
        total,
        page: input.page,
        pageSize: input.pageSize,
        // For the type-ahead pickers, as before.
        more: input.page * input.pageSize < total,
      };
    });
  }

  /**
   * What the picker may filter by for this purpose: the units within the
   * caller's reach for it (all the units in use, for a reach of the whole
   * organization), and the roles. The same 403 as the list.
   */
  @Get('filters')
  filters(@Query() q: unknown, @Req() req: AuthedRequest) {
    const input = parse(filtersQuery, q);
    const auth = req.auth;
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const reach = await this.reachFor(tx, auth, input.for);
      const units =
        reach !== 'all' && reach.length === 0
          ? []
          : await tx
              .select({ id: orgUnits.id, code: orgUnits.code, type: orgUnits.type, name: orgUnits.name, parentId: orgUnits.parentId })
              .from(orgUnits)
              .where(and(eq(orgUnits.active, true), reach === 'all' ? undefined : inArray(orgUnits.id, reach)))
              .orderBy(asc(orgUnits.code));
      const roleList = await tx
        .select({ code: roles.code, name: roles.name })
        .from(roles)
        .where(and(...NOT_STAFF_ROLES.map((c) => ne(roles.code, c))))
        .orderBy(asc(roles.code));
      return { units, roles: roleList };
    });
  }

  /** Where the caller may choose people for this purpose, or 403. */
  private async reachFor(tx: Transaction, auth: AuthContext, purpose: Purpose): Promise<'all' | string[]> {
    if (purpose === 'investigation_signer') {
      if (!permissionInUse('investigations.manage', auth.tenant.modules) || !covers(auth, 'investigations.manage', null)) {
        throw new ForbiddenException({ code: 'missing_permission', permission: 'investigations.manage' });
      }
      return 'all';
    }
    if (purpose === 'committee') {
      if (!covers(auth, 'committees.manage', null) && !(await chairsACommittee(tx, auth.user.id))) {
        throw new ForbiddenException({ code: 'missing_permission', permission: 'committees.manage' });
      }
      return 'all';
    }
    if (purpose === 'investigation') {
      const holds = permissionInUse('investigations.manage', auth.tenant.modules) && reachOf(auth, ['investigations.manage']);
      if (!holds || (holds !== 'all' && holds.length === 0)) {
        throw new ForbiddenException({ code: 'missing_permission', permission: 'investigations.manage' });
      }
      // Any active member of staff, as the investigation's routes take (`assertStaff`).
      return 'all';
    }
    const permissions = purpose === 'training' ? TRAINING_READERS : ACTION_MANAGERS;
    const reach = reachOf(auth, permissions.filter((p) => permissionInUse(p, auth.tenant.modules)));
    if (reach !== 'all' && reach.length === 0) {
      throw new ForbiddenException({ code: 'missing_permission', permission: purpose === 'training' ? 'training.view' : 'actions.manage' });
    }
    return reach;
  }
}
