import { BadRequestException, Controller, ForbiddenException, Get, Injectable, Query, Req, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { and, asc, count, eq, inArray, isNull, ne, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { chairsACommittee } from '../committees/access.js';
import type { Transaction } from '../database/client.js';
import { jobRoles, orgUnits, roleAssignments, roles, userJobRoles, users } from '../database/schema.js';
import { TenantDb } from '../database/tenant-db.service.js';
import { line } from '../i18n/text.js';
import { localeSchema } from '../i18n/locales.js';
import { ForModule } from '../subscriptions/module.decorator.js';
import { parse } from '../training/input.js';
import { unitAndBeneath } from '../training/visibility.js';
import { tooManyRequests } from '../incidents/public-limits.js';
import { RateLimiter } from '../security/rate-limiter.js';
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

const PURPOSES = ['committee', 'action', 'investigation', 'investigation_signer', 'training', 'risk', 'policy', 'policy_approver', 'incident_assignee', 'provider', 'compliance', 'compliance_reviewer', 'inventory'] as const;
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
    // People currently holding this job role (quality review 9, decision 5).
    jobRoleId: z.uuid().optional(),
    // The language the reader sorts by: theirs, else the hospital's default (quality review 9, finding 7).
    locale: localeSchema.optional(),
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

/**
 * Searches by one person, a minute (security review 32, decision 3): far
 * above what a pop-up picker sends (a search a quarter of a second after
 * typing stops, a page, a filter), far below what a script would need.
 * Both routes of the picker count against it.
 */
export const PEOPLE_SEARCHES_PER_MINUTE = 120;

/** The picker's searches per person, in this process's memory (see RateLimiter). */
@Injectable()
export class PeopleSearchLimit {
  private readonly limiter = new RateLimiter(PEOPLE_SEARCHES_PER_MINUTE, 60_000);

  /** Counts this search, or refuses it with 429 `too_many_requests` and `Retry-After`. */
  count(auth: AuthContext, res: Response) {
    // A user's id is unique across clients, and within the limiter's key length.
    const wait = this.limiter.hit(auth.user.id);
    if (wait > 0) throw tooManyRequests(res, wait);
  }

  /** Forgets every count, as a restart would. For tests. */
  forget() {
    this.limiter.clear();
  }
}

/**
 * Where the caller already sees employee numbers (security review 32,
 * M1): everyone's, for `users.manage` (the user list); the people of the
 * units within `training.view` or `training.manage` (the training file).
 */
function seesNumbersOf(auth: AuthContext): SQL {
  if (auth.permissions.includes('users.manage')) return sql`true`;
  const reach = reachOf(auth, TRAINING_READERS.filter((p) => permissionInUse(p, auth.tenant.modules)));
  if (reach === 'all') return sql`true`;
  if (reach.length === 0) return sql`false`;
  return inArray(users.orgUnitId, reach);
}

/**
 * Arabic letters written several ways, made one for searching (quality
 * review 9): the alifs with hamza or madda as a bare alif, tā' marbūṭa as
 * hā', alif maqṣūra as yā'. Applied to both sides of a comparison.
 */
const ARABIC_VARIANTS = 'أإآةى';
const ARABIC_PLAIN = 'اااهي';
const plainArabic = (value: SQL) => sql`translate(${value}, ${ARABIC_VARIANTS}, ${ARABIC_PLAIN})`;
/** Whether any language of a name holds the pattern, Arabic letters made one on both sides. */
const nameMatches = (like: string) =>
  sql`exists (select from jsonb_each_text(${users.name}) n where ${plainArabic(sql`n.value`)} ilike ${plainArabic(sql`${like}`)})`;

/** Who an approval step of a document may name: `policies.approve` by any grant (`LibraryService.people`). */
const approvesPolicies = sql`exists (select from ${roleAssignments} ra join ${roles} r on r.id = ra.role_id
    where ra.user_id = ${users.id} and 'policies.approve' = any(r.permissions))`;

/**
 * Who may review a control check (quality review 10; 12.4.2.1): holds
 * `compliance.manage` by a grant for the whole organization, as
 * `ComplianceService` asks. A grant over one unit is no such thing.
 */
const managesCompliance = sql`exists (select from ${roleAssignments} ra join ${roles} r on r.id = ra.role_id
    where ra.user_id = ${users.id} and ra.org_unit_id is null and 'compliance.manage' = any(r.permissions))`;

/** The purposes open to any holder of one permission, anywhere, and listing everyone. */
const EVERYONE_FOR: Partial<Record<Purpose, Permission>> = {
  risk: 'risks.manage',
  policy: 'policies.manage',
  policy_approver: 'policies.manage',
  incident_assignee: 'incidents.triage',
};

/**
 * The purposes listing everyone, open to holders of one permission for the
 * whole organization only (a grant over one unit counts for nothing), as
 * the routes that take the person ask:
 *
 * - `provider`: a third-party provider's owner
 *   (docs/specs/third-party-providers.md; security review 35, L1);
 * - `compliance`: a control check's performer, and `compliance_reviewer`
 *   its reviewer, listing only those who may review
 *   (docs/specs/compliance-calendar.md);
 * - `inventory`: the owner of a system component, key or certificate
 *   (docs/specs/pci-inventory.md).
 */
const WHOLE_ORGANIZATION_FOR: Partial<Record<Purpose, Permission>> = {
  provider: 'providers.manage',
  compliance: 'compliance.manage',
  compliance_reviewer: 'compliance.manage',
  inventory: 'inventory.manage',
};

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
 *   `training.manage`, as `GET /training/people`;
 * - `for=risk` (a risk's owner): everyone, for holders of `risks.manage`
 *   anywhere, as `GET /risks/people`;
 * - `for=policy` (a document's owner) and `for=policy_approver` (a person
 *   named in an approval step: those holding `policies.approve`
 *   somewhere): everyone, for holders of `policies.manage` anywhere, as
 *   `GET /policies/people` and its `approvers=true`;
 * - `for=incident_assignee` (who an incident is assigned to at triage):
 *   everyone, for holders of `incidents.triage` anywhere, as `GET
 *   /incidents/assignable-users`;
 * - `for=provider` (a third-party provider's owner): everyone, for holders
 *   of `providers.manage` for the whole organization only, as every
 *   provider route asks (security review 35, L1);
 * - `for=compliance` (a control check's performer): everyone, and
 *   `for=compliance_reviewer` (its reviewer): those holding
 *   `compliance.manage` for the whole organization (quality review 10);
 *   both for holders of `compliance.manage` for the whole organization
 *   only, as the compliance calendar's routes ask;
 * - `for=inventory` (the owner of a system component, key or certificate):
 *   everyone, for holders of `inventory.manage` for the whole organization
 *   only, as the PCI inventory's routes ask.
 *
 * Every purpose lists active staff only, never an external reviewer (the
 * older lists of the last four did not leave them out).
 *
 * Anyone else: 403. Sorted by name; paged, at most 50 a page.
 */
@Controller('people')
@UseGuards(SessionGuard)
@ForModule('core')
export class PeopleController {

  constructor(
    private readonly tenantDb: TenantDb,
    private readonly searches: PeopleSearchLimit,
  ) {}

  @Get()
  list(@Query() q: unknown, @Req() req: AuthedRequest, @Res({ passthrough: true }) res: Response) {
    const input = parse(query, q);
    const auth = req.auth;
    this.searches.count(auth, res);
    if (input.locale && !auth.tenant.locales.includes(input.locale)) throw new BadRequestException({ code: 'language_mismatch', field: 'locale' });
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const reach = await this.reachFor(tx, auth, input.for);
      // Sorted by the name in the reader's language: the one asked for,
      // else their own, else the hospital's default; a name missing in
      // it, by the default's, then by any (quality review 9, finding 7).
      const [me] = input.locale ? [] : await tx.select({ locale: users.preferredLocale }).from(users).where(eq(users.id, auth.user.id));
      const reading = input.locale ?? (me?.locale && auth.tenant.locales.includes(me.locale) ? me.locale : auth.tenant.defaultLocale);
      const sortName = sql`coalesce(nullif(${users.name}->>${reading}, ''), nullif(${users.name}->>${auth.tenant.defaultLocale}, ''), (select min(v) from jsonb_each_text(${users.name}) x(k, v)))`;
      const where: (SQL | undefined)[] = [eq(users.status, 'active'), eq(users.kind, 'staff')];
      if (input.for === 'investigation_signer') where.push(signsInvestigations);
      if (input.for === 'policy_approver') where.push(approvesPolicies);
      if (input.for === 'compliance_reviewer') where.push(managesCompliance);
      if (reach !== 'all') where.push(reach.length ? inArray(users.orgUnitId, reach) : sql`false`);
      if (input.orgUnitId) where.push(eq(users.orgUnitId, input.orgUnitId));
      if (input.unitId) where.push(sql`${users.orgUnitId} in ${unitAndBeneath(input.unitId)}`);
      if (input.search) where.push(nameMatches(escapeLike(input.search)));
      if (input.q) {
        // A name by any part of it; an employee number only whole (any
        // case), and only where the caller already sees numbers (security
        // review 32, M1): a part of one finds no one.
        const like = escapeLike(input.q);
        where.push(
          sql`(${nameMatches(like)}
            or (lower(${users.employeeNumber}) = lower(${input.q}) and ${seesNumbersOf(auth)}))`,
        );
      }
      if (input.jobRoleId) {
        where.push(
          sql`exists (select from ${userJobRoles} uj where uj.user_id = ${users.id} and uj.job_role_id = ${input.jobRoleId}::uuid and uj.until_at is null)`,
        );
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
        .orderBy(asc(sql`lower(${sortName})`), asc(sql`${users.name}::text`), asc(users.id))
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
  filters(@Query() q: unknown, @Req() req: AuthedRequest, @Res({ passthrough: true }) res: Response) {
    const input = parse(filtersQuery, q);
    const auth = req.auth;
    this.searches.count(auth, res);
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
      // Job roles in use, to filter by (quality review 9, decision 5).
      const jobs = await tx
        .select({ id: jobRoles.id, code: jobRoles.code, name: jobRoles.name })
        .from(jobRoles)
        .where(eq(jobRoles.active, true))
        .orderBy(asc(jobRoles.code));
      return { units, roles: roleList, jobRoles: jobs };
    });
  }

  /** Where the caller may choose people for this purpose, or 403. */
  private async reachFor(tx: Transaction, auth: AuthContext, purpose: Purpose): Promise<'all' | string[]> {
    const needs = EVERYONE_FOR[purpose];
    if (needs) {
      if (!permissionInUse(needs, auth.tenant.modules) || !auth.permissions.includes(needs)) {
        throw new ForbiddenException({ code: 'missing_permission', permission: needs });
      }
      return 'all';
    }
    if (purpose === 'investigation_signer') {
      if (!permissionInUse('investigations.manage', auth.tenant.modules) || !covers(auth, 'investigations.manage', null)) {
        throw new ForbiddenException({ code: 'missing_permission', permission: 'investigations.manage' });
      }
      return 'all';
    }
    const wholeOrganization = WHOLE_ORGANIZATION_FOR[purpose];
    if (wholeOrganization) {
      if (!permissionInUse(wholeOrganization, auth.tenant.modules) || !covers(auth, wholeOrganization, null)) {
        throw new ForbiddenException({ code: 'missing_permission', permission: wholeOrganization });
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
