import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  Req,
  Res,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import type { Transaction } from '../database/client.js';
import {
  orgUnits,
  roleAssignments,
  roles,
  sessions,
  users,
} from '../database/schema.js';
import { TenantDb } from '../database/tenant-db.service.js';
import { pgConstraint, pgErrorCode } from '../database/errors.js';
import { fitsLanguages, localizedText, sameText } from '../i18n/locales.js';
import { optionalLine } from '../i18n/text.js';
import { tooManyRequests } from '../incidents/public-limits.js';
import { JobRolesService } from '../organization/job-roles.service.js';
import { OrgUnitsService } from '../organization/org-units.service.js';
import type { Permission } from './permissions.js';
import { ProvisioningService, type RoleGrant } from './provisioning.service.js';
import { covers, mayGrant } from './scope.js';
import { ResetLinks } from './reset-links.service.js';
import { SecurityNotices } from './security-notices.service.js';
import { TwoFactorService } from './two-factor.service.js';
import {
  requirePermission,
  SessionGuard,
  whileSuspended,
  type AuthedRequest,
} from './session.guard.js';
import {
  ForModule,
  OpenWhileSuspended,
} from '../subscriptions/module.decorator.js';

/**
 * What the administrator may ask of a new sign-in link: to have it emailed
 * to the person. Where the client's mail is sent it is emailed whatever
 * this says (security review 45, S1).
 */
const inviteOptionsSchema = z.strictObject({ sendByEmail: z.boolean().default(false) });

const profile = {
  name: localizedText(200),
  orgUnitId: z
    .uuid()
    .nullish()
    .transform((v) => v ?? null),
  // One line each, and no control characters: see text.ts.
  employeeNumber: optionalLine(50),
  jobTitle: optionalLine(200),
  phone: optionalLine(50),
};

const grantsSchema = z
  .array(
    z.strictObject({
      roleId: z.uuid(),
      orgUnitId: z
        .uuid()
        .nullish()
        .transform((v) => v ?? null),
    }),
  )
  .max(50)
  // The same role in the same place counts once.
  .transform((list) => [
    ...new Map(list.map((g) => [`${g.roleId}:${g.orgUnitId}`, g])).values(),
  ]);

const jobRolesSchema = z.strictObject({
  jobRoleIds: z.array(z.uuid()).max(20),
});

const createSchema = z.strictObject({
  ...profile,
  email: z.email().max(320),
  roles: grantsSchema,
});

const updateSchema = z
  .strictObject({ ...profile, status: z.enum(['active', 'disabled']) })
  .partial();

const rolesSchema = z.strictObject({ roles: grantsSchema });

// A user sits in one org unit and may hold roles for others.
const homeUnit = alias(orgUnits, 'home_unit');
const grantUnit = alias(orgUnits, 'grant_unit');

const publicUser = {
  id: users.id,
  name: users.name,
  email: users.email,
  orgUnitId: users.orgUnitId,
  // Named here, switched off or not, so a screen that lists only the units
  // in use can still show where someone is, and not move them by accident.
  // With its type, so the screen can say "department" or "unit" beside it.
  orgUnit: {
    id: homeUnit.id,
    type: homeUnit.type,
    name: homeUnit.name,
    active: homeUnit.active,
  },
  employeeNumber: users.employeeNumber,
  jobTitle: users.jobTitle,
  phone: users.phone,
  status: users.status,
  lockedUntil: users.lockedUntil,
  // The day only (UTC). The exact moment could be matched against the time
  // of an anonymous report to learn who made it.
  lastSignInAt: sql<
    string | null
  >`to_char(${users.lastSignInAt} at time zone 'UTC', 'YYYY-MM-DD')`,
  createdAt: users.createdAt,
};

/** The profile fields compared one to one when a user is edited. */
const PLAIN_FIELDS = [
  'orgUnitId',
  'employeeNumber',
  'jobTitle',
  'phone',
] as const;

// Why someone's two-factor was reset: kept on their record, per language.
const twoFactorResetSchema = z.strictObject({ reason: localizedText(1000) });

@Controller('users')
@UseGuards(SessionGuard)
@ForModule('core')
export class UsersController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly provisioning: ProvisioningService,
    private readonly orgUnits: OrgUnitsService,
    private readonly notices: SecurityNotices,
    private readonly jobRoles: JobRolesService,
    private readonly resetLinks: ResetLinks,
    private readonly twoFactor: TwoFactorService,
  ) {}

  /** The job roles a person holds now (docs/specs/training.md, "Job roles"). */
  @Get(':id/job-roles')
  jobRolesOf(@Param('id') id: string, @Req() req: AuthedRequest) {
    requirePermission(req, 'users.manage');
    const userId = this.parseId(id);
    return this.tenantDb.withTenant(req.auth.tenant.id, async (tx) => {
      // Only within the reach of `users.manage` over their unit; anyone
      // else's is answered as unknown (security review 25, L7).
      const [existing] = await tx.select({ id: users.id, orgUnitId: users.orgUnitId }).from(users).where(eq(users.id, userId));
      if (!existing || !covers(req.auth, 'users.manage', existing.orgUnitId)) throw new NotFoundException();
      return { items: await this.jobRoles.heldBy(tx, userId) };
    });
  }

  /**
   * Gives a member of staff exactly these job roles, which decide the
   * training asked of them. Within the reach of `users.manage` over their
   * unit; never to an external reviewer; never one's own (409
   * `cannot_change_self`, security review 25, M2): job roles decide the
   * training asked of a person.
   */
  @Put(':id/job-roles')
  setJobRoles(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    requirePermission(req, 'users.manage');
    const userId = this.parseId(id);
    const parsed = jobRolesSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException();
    if (userId === req.auth.user.id) throw new ConflictException({ code: 'cannot_change_self' });
    return this.tenantDb.withTenant(req.auth.tenant.id, async (tx) => {
      const [existing] = await tx
        .select({ id: users.id, orgUnitId: users.orgUnitId, kind: users.kind })
        .from(users)
        .where(eq(users.id, userId))
        .for('update');
      // Out of reach is unknown, 404 not 403 (security review 25, L7).
      if (!existing || !covers(req.auth, 'users.manage', existing.orgUnitId)) throw new NotFoundException();
      assertStaff(existing);
      await this.jobRoles.setFor(tx, req.auth, userId, parsed.data.jobRoleIds);
      return { items: await this.jobRoles.heldBy(tx, userId) };
    });
  }

  private async withRoles(tx: Transaction, userId?: string) {
    const list = await tx
      .select(publicUser)
      .from(users)
      .leftJoin(homeUnit, eq(homeUnit.id, users.orgUnitId))
      .where(userId ? eq(users.id, userId) : undefined)
      .orderBy(asc(users.email));
    const grants = await tx
      .select({
        userId: roleAssignments.userId,
        roleId: roleAssignments.roleId,
        orgUnitId: roleAssignments.orgUnitId,
        orgUnit: {
          id: grantUnit.id,
          type: grantUnit.type,
          name: grantUnit.name,
          active: grantUnit.active,
        },
        code: roles.code,
        name: roles.name,
      })
      .from(roleAssignments)
      .innerJoin(roles, eq(roles.id, roleAssignments.roleId))
      .leftJoin(grantUnit, eq(grantUnit.id, roleAssignments.orgUnitId))
      .where(userId ? eq(roleAssignments.userId, userId) : undefined)
      .orderBy(asc(roles.code), asc(grantUnit.code));
    // Whether each has two-factor sign-in on (docs/specs/two-factor.md); nothing of the secret.
    const enabled = await this.twoFactor.enabledAmong(tx, userId);
    return list.map((user) => ({
      ...user,
      twoFactorEnabled: enabled.has(user.id),
      roles: grants
        .filter((g) => g.userId === user.id)
        .map((g) => ({
          roleId: g.roleId,
          orgUnitId: g.orgUnitId,
          orgUnit: g.orgUnit,
          code: g.code,
          name: g.name,
        })),
    }));
  }

  /**
   * Refuses to place or manage someone outside the part of the organization
   * the actor manages users for. Someone with no org unit belongs to the
   * organization as a whole, so only a whole-organization manager acts on
   * them.
   */
  private assertInReach(req: AuthedRequest, orgUnitId: string | null) {
    if (!covers(req.auth, 'users.manage', orgUnitId)) {
      throw new ForbiddenException({ code: 'outside_scope' });
    }
  }

  /**
   * Refuses to hand out a role that allows more than the actor may do, or
   * allows it in more places: every permission of every role must be one the
   * actor holds for the place the role is granted for, and a role for the
   * whole organization only comes from someone who holds all of it for the
   * whole organization. Without this, anyone who manages one department's
   * users could make an administrator.
   */
  private async assertCanGrant(
    tx: Transaction,
    req: AuthedRequest,
    grants: RoleGrant[],
  ) {
    const byRole = await this.provisioning.permissionsByRole(
      tx,
      grants.map((g) => g.roleId),
    );
    if (byRole === null) throw new BadRequestException();
    const within = grants.every((grant) =>
      (byRole.get(grant.roleId) ?? []).every((p) =>
        mayGrant(req.auth, p as Permission, grant.orgUnitId),
      ),
    );
    if (!within) {
      throw new ForbiddenException({ code: 'cannot_grant_higher_access' });
    }
  }

  /**
   * Refuses to act on someone outside the actor's part of the organization,
   * or who may do more than the actor, or the same in more places: the actor
   * must hold each of their permissions at each place they hold it. Without
   * this, a reset link would let one department's user manager take over an
   * administrator.
   */
  private async assertCanManage(
    tx: Transaction,
    req: AuthedRequest,
    target: { id: string; orgUnitId: string | null },
  ) {
    this.assertInReach(req, target.orgUnitId);
    const theirs = await this.provisioning.grantsOfUser(tx, target.id);
    const within = theirs.every((grant) =>
      grant.permissions.every((p) =>
        mayGrant(req.auth, p as Permission, grant.orgUnitId),
      ),
    );
    if (!within) {
      throw new ForbiddenException({ code: 'cannot_manage_higher_access' });
    }
  }

  /**
   * Refuses a role granted for an org unit that is switched off. A grant the
   * user already holds there may stay, since this replaces the whole list.
   */
  private async assertGrantUnits(
    tx: Transaction,
    userId: string,
    grants: RoleGrant[],
  ) {
    const held = await this.heldGrants(tx, userId);
    const added = grants.filter(
      (g) =>
        !held.some((h) => h.roleId === g.roleId && h.orgUnitId === g.orgUnitId),
    );
    await this.orgUnits.assertActive(
      tx,
      added.map((g) => g.orgUnitId),
    );
  }

  /** The roles a user holds, and where. */
  private heldGrants(tx: Transaction, userId: string) {
    return tx
      .select({
        roleId: roleAssignments.roleId,
        orgUnitId: roleAssignments.orgUnitId,
      })
      .from(roleAssignments)
      .where(eq(roleAssignments.userId, userId));
  }

  /** Turns a database refusal into the right client error. */
  private async guarded<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (e) {
      const code = pgErrorCode(e);
      // Another person has this employee number (security review 30, M1).
      if (code === '23505' && pgConstraint(e) === 'users_tenant_employee_number_key')
        throw new ConflictException({ code: 'employee_number_taken' });
      if (code === '23505')
        throw new ConflictException({ code: 'email_taken' });
      // A role or department that does not exist in this organization.
      if (code === '23503') throw new BadRequestException();
      throw e;
    }
  }

  @Get()
  list(@Req() req: AuthedRequest) {
    requirePermission(req, 'users.manage');
    return this.tenantDb.withTenant(req.auth.tenant.id, (tx) =>
      this.withRoles(tx),
    );
  }

  @Post()
  create(@Body() body: unknown, @Req() req: AuthedRequest) {
    requirePermission(req, 'users.manage');
    const parsed = createSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException();
    const { roles: grants, ...input } = parsed.data;
    const { tenant, user: actor } = req.auth;
    if (!fitsLanguages(input.name, tenant)) {
      throw new BadRequestException({ code: 'language_mismatch' });
    }

    return this.guarded(() =>
      this.tenantDb.withTenant(tenant.id, async (tx) => {
        this.assertInReach(req, input.orgUnitId);
        await this.assertCanGrant(tx, req, grants);
        // Their own unit and the units their roles are for: all in use.
        await this.orgUnits.assertActive(tx, [
          input.orgUnitId,
          ...grants.map((g) => g.orgUnitId),
        ]);
        const user = await this.provisioning.createUser(
          tx,
          tenant.id,
          input,
          grants,
          actor.id,
        );
        const invite = await this.provisioning.createInvite(
          tx,
          tenant.id,
          user.id,
          'invitation',
        );
        const [created] = await this.withRoles(tx, user.id);
        return { user: created, invite: { ...invite, org: tenant.slug } };
      }),
    );
  }

  @Get(':id')
  async get(@Param('id') id: string, @Req() req: AuthedRequest) {
    requirePermission(req, 'users.manage');
    const userId = this.parseId(id);
    const [user] = await this.tenantDb.withTenant(req.auth.tenant.id, (tx) =>
      this.withRoles(tx, userId),
    );
    if (!user) throw new NotFoundException();
    return user;
  }

  /**
   * Open while the subscription is suspended for disabling someone, and
   * only that (`{ status: "disabled" }` and nothing else): a hospital can
   * always cut a leaver's access.
   */
  @Patch(':id')
  @OpenWhileSuspended()
  async update(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: AuthedRequest,
  ) {
    requirePermission(req, 'users.manage');
    const userId = this.parseId(id);
    const parsed = updateSchema.safeParse(body);
    if (!parsed.success || Object.keys(parsed.data).length === 0) {
      throw new BadRequestException();
    }
    await whileSuspended(req, () => {
      const sent = Object.keys(body as object);
      return sent.length === 1 && parsed.data.status === 'disabled';
    });
    const { status, ...fields } = parsed.data;
    const { tenant, user: actor } = req.auth;
    if (fields.name && !fitsLanguages(fields.name, tenant)) {
      throw new BadRequestException({ code: 'language_mismatch' });
    }
    if (status && userId === actor.id) {
      throw new ConflictException({ code: 'cannot_change_self' });
    }

    return await this.guarded(() =>
      this.tenantDb.withTenant(tenant.id, async (tx) => {
        // Locked, so what is recorded as changed is what did change.
        const [existing] = await tx
          .select()
          .from(users)
          .where(eq(users.id, userId))
          .for('update');
        if (!existing) throw new NotFoundException();
        await this.assertCanManage(tx, req, existing);
        assertStaff(existing);

        // Only what differs from what is stored is written and recorded.
        const changes: Partial<typeof fields> = {};
        if (fields.name && !sameText(fields.name, existing.name)) {
          changes.name = fields.name;
        }
        for (const key of PLAIN_FIELDS) {
          const value = fields[key];
          if (value !== undefined && value !== existing[key]) {
            changes[key] = value;
          }
        }
        // Re-enabling returns someone who never set a password to "invited".
        const wanted =
          status === 'active' && !existing.passwordHash ? 'invited' : status;
        const nextStatus =
          wanted && wanted !== existing.status ? wanted : undefined;
        const changed = [
          ...Object.keys(changes),
          ...(nextStatus ? ['status'] : []),
        ];
        if (changed.length === 0) {
          const [same] = await this.withRoles(tx, userId);
          return same;
        }

        // A disabled account holds no place under the `users` limit, so
        // enabling it again takes one.
        if (existing.status === 'disabled' && nextStatus) {
          await this.provisioning.makeRoomForUser(tx, tenant.id);
        }
        // Enabled again, they hold what their roles give once more: whoever
        // is given `policies.import` so is named to the others (security
        // review 12, L6).
        const importers =
          existing.status === 'disabled' && nextStatus
            ? await this.provisioning.watchedHolders(tx)
            : null;

        // Someone may stay in a unit that was switched off since, but
        // nobody is moved into one, nor out of the actor's reach.
        if (changes.orgUnitId !== undefined) {
          this.assertInReach(req, changes.orgUnitId);
          await this.orgUnits.assertActive(tx, [changes.orgUnitId]);
        }

        await tx
          .update(users)
          .set({
            ...changes,
            ...(nextStatus && { status: nextStatus }),
            updatedAt: new Date(),
          })
          .where(eq(users.id, userId));
        if (nextStatus === 'disabled') {
          await this.revokeSessions(tx, userId);
          // A link issued earlier must not work if they are enabled again.
          await this.provisioning.voidInvites(tx, userId);
        }
        if (importers) {
          await this.provisioning.tellOfWatchedGrants(tx, tenant.id, actor.id, importers);
        }

        // Which fields changed, and for a move or a change of status, from
        // what to what. Never the names or contact details themselves.
        await this.provisioning.audit(
          tx,
          tenant.id,
          actor.id,
          'user_updated',
          'user',
          userId,
          {
            changed,
            ...(changes.orgUnitId !== undefined && {
              orgUnitId: { from: existing.orgUnitId, to: changes.orgUnitId },
            }),
            ...(nextStatus && {
              status: { from: existing.status, to: nextStatus },
            }),
          },
        );
        const [updated] = await this.withRoles(tx, userId);
        return updated;
      }),
    );
  }

  /**
   * Open while the subscription is suspended for taking roles away, and
   * only that: the new list must be among the grants the user holds now.
   */
  @Put(':id/roles')
  @OpenWhileSuspended()
  setRoles(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: AuthedRequest,
  ) {
    requirePermission(req, 'users.manage');
    const userId = this.parseId(id);
    const parsed = rolesSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException();
    const { tenant, user: actor } = req.auth;
    // Nobody removes or raises their own access.
    if (userId === actor.id) {
      throw new ConflictException({ code: 'cannot_change_self' });
    }

    return this.guarded(() =>
      this.tenantDb.withTenant(tenant.id, async (tx) => {
        // Locked, so two changes at once are made one after the other, and
        // what is compared below is what the user holds now.
        const [existing] = await tx
          .select({ id: users.id, orgUnitId: users.orgUnitId, kind: users.kind })
          .from(users)
          .where(eq(users.id, userId))
          .for('update');
        if (!existing) throw new NotFoundException();
        await this.assertCanManage(tx, req, existing);
        assertStaff(existing);
        await whileSuspended(req, async () => {
          const held = await this.heldGrants(tx, userId);
          return parsed.data.roles.every((g) =>
            held.some(
              (h) => h.roleId === g.roleId && h.orgUnitId === g.orgUnitId,
            ),
          );
        });
        await this.assertCanGrant(tx, req, parsed.data.roles);
        await this.assertGrantUnits(tx, userId, parsed.data.roles);
        // The list before, kept with the new one (audit-trail.md, item 4).
        const before = await this.heldGrants(tx, userId);
        const owing = await this.twoFactor.owingEnrolment(tx, { userId });
        await this.provisioning.setRoles(
          tx,
          tenant.id,
          userId,
          parsed.data.roles,
          actor.id,
        );
        // Made to owe two-factor by this, and not set up: signed out, to set
        // it up at their next sign-in (security review 46, S1).
        for (const id of await this.twoFactor.endSessionsOfNewlyOwing(tx, owing, { userId })) {
          await this.provisioning.audit(tx, tenant.id, actor.id, 'two_factor_required_sessions_ended', 'user', id, null);
        }
        await this.provisioning.audit(
          tx,
          tenant.id,
          actor.id,
          'user_roles_changed',
          'user',
          userId,
          { before, roles: parsed.data.roles },
        );
        const [updated] = await this.withRoles(tx, userId);
        return updated;
      }),
    );
  }

  /**
   * A new one-time link to set a password, for a first sign-in or a reset.
   * Open while the subscription is suspended, so that staff can always get
   * in to report: it changes nothing but the link, and is audited.
   *
   * **Where the client's email is sent** (a mail service that can send
   * now, the deployment's or its own), the link is emailed to the person
   * and never shown to the administrator, whatever is asked (202
   * `{ byEmail: true }`; security review 45, S1): a link an administrator
   * holds would let them sign in as that person. **Where it is not** (no
   * mail service, or one that cannot send now), the administrator is given
   * the link to pass on, first invitations and resets alike, so that a
   * client without mail is not locked out; except where the person's chat
   * conversations require email (below).
   *
   * `{ sendByEmail: true }` asks for the email even where mail is only kept
   * in the outbox (development); it is refused at once, 503
   * `link_not_sent`, before any link is made, where it could not be sent.
   *
   * At most EMAILED_LINKS_PER_PERSON_PER_HOUR links are emailed to one
   * person in an hour, EMAILED_LINKS_PER_ADMINISTRATOR_PER_HOUR by one
   * administrator, and EMAILED_LINKS_PER_CLIENT_PER_HOUR in the client
   * (security review 45, S2; review 47, S1): past it, 429
   * `too_many_requests` with `Retry-After`, and no link is made. The
   * invitations of a staff import are not counted.
   */
  @Post(':id/invite')
  @OpenWhileSuspended()
  async invite(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest, @Res({ passthrough: true }) res: Response) {
    requirePermission(req, 'users.manage');
    const userId = this.parseId(id);
    const { tenant, user: actor } = req.auth;
    const options = inviteOptionsSchema.safeParse(body ?? {});
    if (!options.success) throw new BadRequestException();
    const asked = options.data.sendByEmail;

    const made = await this.tenantDb.withTenant(tenant.id, async (tx) => {
      const [existing] = await tx
        .select()
        .from(users)
        .where(eq(users.id, userId));
      if (!existing) throw new NotFoundException();
      await this.assertCanManage(tx, req, existing);
      assertStaff(existing);
      if (existing.status === 'disabled') {
        throw new ConflictException({ code: 'user_disabled' });
      }
      // A person who signs through single sign-on, with a signing PIN, is
      // given no password by a link an administrator holds (security review
      // 11): it would let whoever holds the link sign as them.
      if (existing.signingPinHash || existing.ssoSubject) {
        throw new ConflictException({ code: 'signs_with_pin' });
      }
      const purpose = existing.passwordHash ? 'password_reset' : 'invitation';
      // Someone who uses the chat assistant, whose conversations nobody else
      // reads (security review 22, M3), is sent their new-password link by
      // email: a link an administrator held would let them sign in as that
      // person and read them. A first invitation is still given: there is
      // nothing to read yet.
      let byEmail = false;
      if (asked) {
        // Refused before any link is made where it could not be sent.
        await this.resetLinks.assertCanSendFor(tenant.id, tx);
        byEmail = true;
      } else if (await this.resetLinks.sendsFor(tenant.id, tx)) {
        // The client's mail is sent: to the person, never to the
        // administrator (security review 45, S1).
        byEmail = true;
      } else if (purpose === 'password_reset') {
        const [holds] = await tx
          .select({ id: roles.id })
          .from(roleAssignments)
          .innerJoin(roles, eq(roles.id, roleAssignments.roleId))
          .where(and(eq(roleAssignments.userId, userId), sql`'assistant.use' = any(${roles.permissions})`))
          .limit(1);
        // On what exists, not only on the roles held now: taking the role
        // away, resetting, and giving it back would get round it otherwise
        // (security review 23, M1).
        const { rows } = await tx.execute<{ has: boolean }>(
          sql`select public.assistant_has_conversations(${tenant.id}::uuid, ${userId}::uuid) as has`,
        );
        // So too someone who has two-factor on, must use it, or had it
        // reset in the last day (security review 46, S3): a link handed to
        // an administrator who can also reset it would let them in as them.
        if (holds || rows[0].has || (await this.twoFactor.resetLinkByEmailOnly(tx, userId))) {
          // Refused before any link is made where it could only be kept
          // readable in the outbox, in production.
          await this.resetLinks.assertCanSendFor(tenant.id, tx);
          byEmail = true;
        }
      }
      if (byEmail) {
        // Before any link is made, so that the one they hold stays good.
        const wait = await this.resetLinks.emailedLinkWait(tx, tenant.id, userId, actor.id);
        if (wait > 0) throw tooManyRequests(res, wait);
      }
      const invite = await this.provisioning.createInvite(
        tx,
        tenant.id,
        userId,
        // An emailed link says so: using it keeps the person's conversations.
        byEmail && purpose === 'password_reset' ? 'password_reset_by_email' : purpose,
      );
      await this.provisioning.audit(
        tx,
        tenant.id,
        actor.id,
        'sign_in_link_created',
        'user',
        userId,
        { purpose, ...(byEmail && { byEmail: true }) },
      );
      if (!byEmail) return { invite: { ...invite, org: tenant.slug } };
      return { emailed: { purpose, token: invite.token, expiresAt: invite.expiresAt, queueId: await this.resetLinks.queue(tx, tenant.id, userId), user: existing } };
    });
    if ('invite' in made) return made.invite;
    // After the link is committed: sent to the person, never returned.
    const { purpose, token, expiresAt, queueId, user } = made.emailed;
    if (purpose === 'invitation') {
      // Worded as an invitation; voided when not handed over.
      if (!(await this.resetLinks.sendInvitation(tenant, user, { token, queueId }))) {
        throw new ServiceUnavailableException({ code: 'link_not_sent' });
      }
    } else {
      await this.resetLinks.send(tenant, user, { token, queueId });
    }
    res.status(202);
    return { byEmail: true, expiresAt };
  }

  /**
   * Resets a person's signing PIN (business decision 9), for whoever may
   * manage them: it is removed, and they set a new one after signing in
   * again. An administrator can never set or see one. Audited; the person
   * is told in Trustline. Open while the subscription is suspended, as the
   * sign-in link is.
   */
  @Delete(':id/signing-pin')
  @HttpCode(204)
  @OpenWhileSuspended()
  resetSigningPin(@Param('id') id: string, @Req() req: AuthedRequest) {
    requirePermission(req, 'users.manage');
    const userId = this.parseId(id);
    const { tenant, user: actor } = req.auth;
    return this.tenantDb.withTenant(tenant.id, async (tx) => {
      const [existing] = await tx
        .select({ id: users.id, orgUnitId: users.orgUnitId, signingPinHash: users.signingPinHash })
        .from(users)
        .where(eq(users.id, userId))
        .for('update');
      if (!existing) throw new NotFoundException();
      await this.assertCanManage(tx, req, existing);
      if (!existing.signingPinHash) {
        throw new ConflictException({ code: 'no_signing_pin' });
      }
      // Cleared, lock and count included: they set a new one after signing
      // in again, and every session of theirs ends (security review 11).
      await tx
        .update(users)
        .set({
          signingPinHash: null,
          signingPinSetAt: null,
          signingPinFailures: 0,
          signingPinLockedAt: null,
          updatedAt: new Date(),
        })
        .where(eq(users.id, userId));
      await this.revokeSessions(tx, userId);
      await this.provisioning.audit(tx, tenant.id, actor.id, 'signing_pin_reset', 'user', userId, null);
      await this.notices.tell(tx, tenant.id, userId, { kind: 'signing_pin_changed', action: 'reset' });
    });
  }

  /**
   * Resets someone's two-factor sign-in (docs/specs/two-factor.md), when
   * they have lost their authenticator and their recovery codes: by another
   * administrator who may manage them, never by the person themselves, with
   * a reason. Their recovery codes are voided and every session of theirs
   * ends; at their next sign-in they set it up again if their roles require
   * it. Audited, the reason kept on their record, not in the audit entry.
   */
  @Post(':id/two-factor/reset')
  @HttpCode(204)
  @OpenWhileSuspended()
  resetTwoFactor(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    requirePermission(req, 'users.manage');
    const userId = this.parseId(id);
    const parsed = twoFactorResetSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException();
    const { tenant, user: actor } = req.auth;
    if (!fitsLanguages(parsed.data.reason, tenant)) {
      throw new BadRequestException({ code: 'language_mismatch' });
    }
    return this.tenantDb.withTenant(tenant.id, async (tx) => {
      const [existing] = await tx
        .select({ id: users.id, orgUnitId: users.orgUnitId })
        .from(users)
        .where(eq(users.id, userId))
        .for('update');
      if (!existing) throw new NotFoundException();
      await this.assertCanManage(tx, req, existing);
      if (existing.id === actor.id) throw new ForbiddenException({ code: 'own_two_factor' });
      if (!(await this.twoFactor.reset(tx, userId, actor.id, parsed.data.reason))) {
        throw new ConflictException({ code: 'two_factor_not_enabled' });
      }
      await this.revokeSessions(tx, userId);
      await this.provisioning.audit(tx, tenant.id, actor.id, 'two_factor_reset', 'user', userId, { reasonGiven: true });
      // Told, in the app and by an email they cannot switch off: a reset they did not ask for is seen.
      await this.notices.tell(tx, tenant.id, userId, { kind: 'two_factor_reset' });
    });
  }

  private async revokeSessions(tx: Transaction, userId: string) {
    await tx
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));
  }

  private parseId(id: string) {
    const parsed = z.uuid().safeParse(id);
    if (!parsed.success) throw new NotFoundException();
    return parsed.data;
  }
}

/**
 * An external reviewer's account is changed only through its access
 * (`/users/external`): never given another role, enabled again or sent a
 * new link here. 409 `external_reviewer`.
 */
function assertStaff(user: { kind: string }) {
  if (user.kind === 'external_reviewer') {
    throw new ConflictException({ code: 'external_reviewer' });
  }
}
