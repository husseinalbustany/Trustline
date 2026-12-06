import { createHash, randomBytes } from 'node:crypto';
import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { and, count, desc, eq, inArray, isNull, ne, notInArray, sql } from 'drizzle-orm';
import type { Transaction } from '../database/client.js';
import {
  approvalRoutes,
  approvalRouteSteps,
  auditLog,
  documentCategories,
  documentTypes,
  incidentCategories,
  incidentResponseRules,
  investigationSettings,
  notifications,
  risks,
  riskAssessmentForms,
  riskBands,
  riskCategories,
  riskCommittees,
  riskImpactDomains,
  riskMatrices,
  riskMatrixCells,
  riskMatrixLevels,
  roleAssignments,
  roles,
  sessions,
  tenants,
  users,
  userTokens,
} from '../database/schema.js';
import type { AuditAction, AuditEntityType } from '../audit/actions.js';
import type { Localized } from '../i18n/locales.js';
import { profileOfTenant, profileValues, type IndustryProfile } from './industry-profiles.js';
import {
  DEFAULT_RESPONSE_RULES,
  HARM_LEVELS,
} from '../incidents/response-rules.js';
import {
  DEFAULT_DOCUMENT_CATEGORIES,
  DEFAULT_DOCUMENT_TYPES,
  DEFAULT_ROUTE_NAMES,
  DEFAULT_ROUTE_STEPS,
  FALLBACK_APPROVER,
} from '../policies/defaults.js';
import {
  DEFAULT_APPETITE,
  DEFAULT_AREA_HAZARDS,
  DEFAULT_ASSESSMENT_FORMS,
  DEFAULT_BANDS,
  DEFAULT_COMMITTEES,
  DEFAULT_IMPACT_LEVELS,
  DEFAULT_LIKELIHOOD_LEVELS,
  DEFAULT_RISK_ROUTES,
  DEFAULT_TOLERANCE,
  defaultBandOf,
} from '../risks/defaults.js';
import { DEFAULT_INVESTIGATION_ROUTE } from '../investigations/defaults.js';
import { EntitlementsService } from '../subscriptions/entitlements.service.js';
import { SYSTEM_ROLES } from './permissions.js';

export const INVITE_HOURS = 72;

export const hashToken = (token: string) =>
  createHash('sha256').update(token).digest('hex');

export type RoleGrant = { roleId: string; orgUnitId: string | null };

export type NewUser = {
  // Given by the caller only when it must name the account before it
  // exists (the admin portal's record of a client's first administrator).
  id?: string;
  name: Localized;
  email: string;
  orgUnitId?: string | null;
  employeeNumber?: string | null;
  jobTitle?: string | null;
  phone?: string | null;
};

/**
 * Creates the records a hospital account is made of. Every method takes a
 * transaction already scoped to the tenant by TenantDb.withTenant().
 */
@Injectable()
export class ProvisioningService {
  constructor(private readonly entitlements: EntitlementsService) {}

  /**
   * The client's named users, as its `users` limit counts them: everyone
   * invited or active. A disabled account cannot sign in and holds no
   * place, so disabling someone who left frees theirs; enabling them again
   * takes one (see `makeRoomForUser`).
   */
  async countNamedUsers(tx: Transaction) {
    const [{ named }] = await tx
      .select({ named: count() })
      .from(users)
      // An external reviewer is not a named user (decision 2).
      .where(and(ne(users.status, 'disabled'), eq(users.kind, 'staff')));
    return named;
  }

  /**
   * Refuses with 409 `limit_reached` when the client has as many named
   * users as its subscription allows. In the transaction that adds one,
   * before adding it: two at once take turns, so they cannot both take the
   * last place.
   */
  makeRoomForUser(tx: Transaction, tenantId: string) {
    return this.entitlements.makeRoom(tx, tenantId, 'users', (t) =>
      this.countNamedUsers(t),
    );
  }

  /**
   * What each of these roles allows, by role id, or null if one of them does
   * not exist in this hospital.
   */
  async permissionsByRole(tx: Transaction, roleIds: string[]) {
    const ids = [...new Set(roleIds)];
    if (ids.length === 0) return new Map<string, string[]>();
    const found = await tx
      .select({ id: roles.id, permissions: roles.permissions })
      .from(roles)
      .where(inArray(roles.id, ids));
    if (found.length !== ids.length) return null;
    return new Map(found.map((r) => [r.id, r.permissions]));
  }

  /**
   * What a user's current roles allow, one entry per grant, each with the
   * place it was granted for (null: the whole organization).
   */
  grantsOfUser(tx: Transaction, userId: string) {
    return tx
      .select({
        permissions: roles.permissions,
        orgUnitId: roleAssignments.orgUnitId,
      })
      .from(roleAssignments)
      .innerJoin(roles, eq(roles.id, roleAssignments.roleId))
      .where(eq(roleAssignments.userId, userId));
  }

  /** Ends every unused set-password link of a user. */
  async voidInvites(tx: Transaction, userId: string, purpose?: string) {
    await tx
      .update(userTokens)
      .set({ usedAt: new Date() })
      .where(and(eq(userTokens.userId, userId), isNull(userTokens.usedAt), purpose ? eq(userTokens.purpose, purpose) : undefined));
  }

  /**
   * Ends every session and one-time link of the client the transaction is
   * scoped to: for a client being suspended, or its subscription cancelled.
   */
  async endAllAccess(tx: Transaction) {
    const now = new Date();
    await tx
      .update(sessions)
      .set({ revokedAt: now })
      .where(isNull(sessions.revokedAt));
    await tx
      .update(userTokens)
      .set({ usedAt: now })
      .where(isNull(userTokens.usedAt));
  }

  /**
   * Creates the built-in roles, or brings them in line with the code. A
   * role the client made itself under the code of a built-in role added
   * later (`approving_authority`) stays the client's own, as migration 0045
   * leaves it: it is not taken over.
   */
  async ensureSystemRoles(tx: Transaction, tenantId: string, profile?: IndustryProfile) {
    // Named by the client's industry profile (docs/specs/industry-profiles.md,
    // decision 6): the same code and permissions.
    // And given the profile's own permissions besides the code's (security
    // review 35, decision 3: the provider register to an infosec client's
    // external reviewer only).
    const { roleNames: names, rolePermissions: extra } = profileValues(profile ?? (await profileOfTenant(tx, tenantId)));
    await tx
      .insert(roles)
      .values(
        SYSTEM_ROLES.map((r) => ({
          ...r,
          name: names[r.code] ?? r.name,
          permissions: [...r.permissions, ...(extra[r.code] ?? []).filter((p) => !r.permissions.includes(p))],
          tenantId,
          isSystem: true,
        })),
      )
      .onConflictDoUpdate({
        target: [roles.tenantId, roles.code],
        set: {
          name: sql`excluded.name`,
          description: sql`excluded.description`,
          permissions: sql`excluded.permissions`,
        },
        setWhere: sql`${roles.isSystem}`,
      });
  }

  /**
   * Adds the default incident categories a client does not have yet. Ones it
   * already has are left alone, so its own renaming, order and switched-off
   * categories survive. Safe to repeat.
   */
  async ensureIncidentCategories(tx: Transaction, tenantId: string, profile?: IndustryProfile) {
    // The client's industry profile's own set (industry profiles, decision 8).
    const { incidentCategories: starting } = profileValues(profile ?? (await profileOfTenant(tx, tenantId))).defaults;
    await tx
      .insert(incidentCategories)
      .values(starting.map((c) => ({ ...c, tenantId })))
      .onConflictDoNothing({
        target: [incidentCategories.tenantId, incidentCategories.code],
      });
  }

  /**
   * Adds the starting response rules (how soon to triage and to close, by
   * harm level) a client does not have yet. Ones it already has are left
   * alone: they are the hospital's own decision. Safe to repeat.
   */
  async ensureResponseRules(tx: Transaction, tenantId: string, profile?: IndustryProfile) {
    // The profile's own response times, where it has them (industry profiles, decision 8).
    const own = profileValues(profile ?? (await profileOfTenant(tx, tenantId))).defaults.responseRules ?? {};
    await tx
      .insert(incidentResponseRules)
      .values(
        HARM_LEVELS.map((harmLevel) => ({
          ...(own[harmLevel] ?? DEFAULT_RESPONSE_RULES[harmLevel]),
          harmLevel,
          tenantId,
        })),
      )
      .onConflictDoNothing({
        target: [
          incidentResponseRules.tenantId,
          incidentResponseRules.harmLevel,
        ],
      });
  }

  /**
   * A client's defaults made its profile's (security review 34, decision
   * 6), for a client changing profile while it has no incident. Safe to
   * repeat: run again, it changes nothing more. Replaces:
   *
   * - the built-in roles' names;
   * - the incident categories: the new profile's, the others switched off
   *   (never deleted);
   * - the response times: the new profile's;
   * - the risk categories, while the client has no risk: the new
   *   profile's, the others switched off;
   * - the RCA days, brought within the new profile's cap.
   *
   * The risk matrix's levels and impact domains are left as they are (a
   * matrix in use is changed by a new version, in the risk settings).
   */
  async replaceProfileDefaults(tx: Transaction, tenantId: string, profile: IndustryProfile) {
    const values = profileValues(profile);
    await this.ensureSystemRoles(tx, tenantId, profile);
    const codes = values.defaults.incidentCategories.map((c) => c.code);
    // Switched off, never deleted, as a client's own are; the profile's switched on.
    await tx.update(incidentCategories).set({ active: false }).where(and(eq(incidentCategories.tenantId, tenantId), notInArray(incidentCategories.code, codes)));
    await this.ensureIncidentCategories(tx, tenantId, profile);
    await tx.update(incidentCategories).set({ active: true }).where(and(eq(incidentCategories.tenantId, tenantId), inArray(incidentCategories.code, codes)));
    const own = values.defaults.responseRules ?? {};
    for (const harmLevel of HARM_LEVELS) {
      const rule = own[harmLevel] ?? DEFAULT_RESPONSE_RULES[harmLevel];
      await tx
        .insert(incidentResponseRules)
        .values({ ...rule, harmLevel, tenantId })
        .onConflictDoUpdate({
          target: [incidentResponseRules.tenantId, incidentResponseRules.harmLevel],
          set: { triageWithinHours: rule.triageWithinHours, closeWithinDays: rule.closeWithinDays },
        });
    }
    const [anyRisk] = await tx.select({ id: risks.id }).from(risks).where(eq(risks.tenantId, tenantId)).limit(1);
    if (!anyRisk) {
      const riskCodes = values.defaults.risk.categories.map((c) => c.code);
      await tx.update(riskCategories).set({ active: false }).where(and(eq(riskCategories.tenantId, tenantId), notInArray(riskCategories.code, riskCodes)));
      await tx
        .insert(riskCategories)
        .values(values.defaults.risk.categories.map((c) => ({ ...c, tenantId, appetite: DEFAULT_APPETITE, toleranceBand: DEFAULT_TOLERANCE })))
        .onConflictDoNothing({ target: [riskCategories.tenantId, riskCategories.code] });
      await tx.update(riskCategories).set({ active: true }).where(and(eq(riskCategories.tenantId, tenantId), inArray(riskCategories.code, riskCodes)));
    }
    await tx
      .update(investigationSettings)
      .set({ sentinelDays: sql`least(${investigationSettings.sentinelDays}, ${values.investigationDays.cap})` })
      .where(eq(investigationSettings.tenantId, tenantId));
  }

  /**
   * Adds what the policies module starts with (policies/defaults.ts) where
   * the client does not have it yet: the three document types, the
   * categories, and, for each type that has no approval route at all, its
   * starting route. What the client has already, changed, switched off or
   * made itself is left alone. Safe to repeat. Needs the built-in roles,
   * which the route's steps name: call it after `ensureSystemRoles`.
   */
  async ensurePolicyDefaults(tx: Transaction, tenantId: string) {
    await tx
      .insert(documentTypes)
      .values(DEFAULT_DOCUMENT_TYPES.map((t) => ({ ...t, tenantId })))
      .onConflictDoNothing({
        target: [documentTypes.tenantId, documentTypes.code],
      });
    await tx
      .insert(documentCategories)
      .values(DEFAULT_DOCUMENT_CATEGORIES.map((c) => ({ ...c, tenantId })))
      .onConflictDoNothing({
        target: [documentCategories.tenantId, documentCategories.code],
      });
    const types = await tx
      .select({ id: documentTypes.id, code: documentTypes.code })
      .from(documentTypes)
      .where(
        and(
          // Named, not left to row-level security: the seed runs this as
          // the owner role, which sees every client.
          eq(documentTypes.tenantId, tenantId),
          inArray(
            documentTypes.code,
            DEFAULT_DOCUMENT_TYPES.map((t) => t.code),
          ),
          sql`not exists (select from ${approvalRoutes} r where r.tenant_id = ${tenantId} and r.document_type_id = ${documentTypes.id})`,
        ),
      );
    if (types.length === 0) return;
    const builtIn = await tx
      .select({ id: roles.id, code: roles.code })
      .from(roles)
      .where(
        and(
          eq(roles.tenantId, tenantId),
          eq(roles.isSystem, true),
          inArray(roles.code, [
            ...DEFAULT_ROUTE_STEPS.map((s) => s.roleCode),
            FALLBACK_APPROVER,
          ]),
        ),
      );
    const roleOf = new Map(builtIn.map((r) => [r.code, r.id]));
    // The steps whose built-in role the client has. A client whose own role
    // holds a step's code has no built-in one of that code (ensureSystemRoles
    // leaves its role alone). A route is never made without an approval step
    // (security review 7, finding 5): with no Approving authority, the
    // Administrator approves, as the starting route did before it, and the
    // audit entry says so. With neither, no route is made, and documents of
    // the type cannot be sent until the client makes one (409 `no_route`).
    let steps = DEFAULT_ROUTE_STEPS.filter((s) => roleOf.has(s.roleCode));
    let fallback: { missing: string[]; approvedBy: string } | null = null;
    if (!steps.some((s) => s.kind === 'approve')) {
      if (!roleOf.has(FALLBACK_APPROVER)) return;
      const approve = DEFAULT_ROUTE_STEPS.find((s) => s.kind === 'approve')!;
      fallback = {
        missing: DEFAULT_ROUTE_STEPS.filter((s) => !roleOf.has(s.roleCode)).map(
          (s) => s.roleCode,
        ),
        approvedBy: FALLBACK_APPROVER,
      };
      steps = [...steps, { ...approve, roleCode: FALLBACK_APPROVER }];
    }
    steps = steps.map((s, i) => ({ ...s, position: i + 1 }));
    for (const type of types) {
      const [route] = await tx
        .insert(approvalRoutes)
        .values({
          tenantId,
          name: DEFAULT_ROUTE_NAMES[type.code],
          subject: 'document',
          documentTypeId: type.id,
        })
        .returning({ id: approvalRoutes.id });
      await tx.insert(approvalRouteSteps).values(
        steps.map((s) => ({
          tenantId,
          routeId: route.id,
          position: s.position,
          kind: s.kind,
          assigneeRoleId: roleOf.get(s.roleCode)!,
          dueInDays: s.dueInDays,
        })),
      );
      if (fallback) {
        await this.audit(
          tx,
          tenantId,
          null,
          'approval_route_created',
          'approval_route',
          route.id,
          {
            documentTypeId: type.id,
            startingRoute: true,
            steps: steps.map((s) => ({
              position: s.position,
              kind: s.kind,
              roleCode: s.roleCode,
              dueInDays: s.dueInDays,
            })),
            fallback,
          },
        );
      }
    }
  }

  /**
   * Adds what the risks module starts with (risks/defaults.ts) where the
   * client does not have it yet: the two committees and the categories by
   * code, and, for a client with no matrix at all, the 5×5 matrix with its
   * levels, impact domains, bands and cells, put in use by the system. What
   * the client has already, changed, switched off or made itself is left
   * alone. Safe to repeat. The rows are named by tenant, not left to
   * row-level security: the seed runs this as the owner role.
   */
  async ensureRiskDefaults(tx: Transaction, tenantId: string) {
    await this.ensureRiskMatrix(tx, tenantId);
    await this.ensureRiskRoutes(tx, tenantId);
    await this.ensureAssessmentForms(tx, tenantId);
  }

  /**
   * The starting acceptance and closure routes (risks/defaults.ts), each
   * where the client has no route of that subject and band, active or
   * not, and has every built-in role it names. Safe to repeat. Needs the
   * built-in roles: call it after `ensureSystemRoles`.
   */
  async ensureRiskRoutes(tx: Transaction, tenantId: string) {
    const builtIn = await tx
      .select({ id: roles.id, code: roles.code })
      .from(roles)
      .where(and(eq(roles.tenantId, tenantId), eq(roles.isSystem, true)));
    const roleOf = new Map(builtIn.map((r) => [r.code, r.id]));
    for (const route of DEFAULT_RISK_ROUTES) {
      if (!route.steps.every((s) => roleOf.has(s.roleCode))) continue;
      const [existing] = await tx
        .select({ id: approvalRoutes.id })
        .from(approvalRoutes)
        .where(
          and(
            eq(approvalRoutes.tenantId, tenantId),
            eq(approvalRoutes.subject, route.subject),
            route.variant === null ? isNull(approvalRoutes.variant) : eq(approvalRoutes.variant, route.variant),
          ),
        )
        .limit(1);
      if (existing) continue;
      const [made] = await tx
        .insert(approvalRoutes)
        .values({ tenantId, name: route.name, subject: route.subject, variant: route.variant })
        .returning({ id: approvalRoutes.id });
      await tx.insert(approvalRouteSteps).values(
        route.steps.map((s, i) => ({
          tenantId,
          routeId: made.id,
          position: i + 1,
          kind: s.kind,
          assigneeRoleId: roleOf.get(s.roleCode)!,
          dueInDays: s.dueInDays,
        })),
      );
    }
  }

  /**
   * The starting route of an investigation's report (investigations/
   * defaults.ts), where the client has no investigation route, active or
   * not, and has the built-in role it names. Safe to repeat; after
   * `ensureSystemRoles`.
   */
  async ensureInvestigationRoute(tx: Transaction, tenantId: string) {
    const [role] = await tx
      .select({ id: roles.id })
      .from(roles)
      .where(and(eq(roles.tenantId, tenantId), eq(roles.isSystem, true), eq(roles.code, DEFAULT_INVESTIGATION_ROUTE.steps[0].roleCode)));
    if (!role) return;
    const [existing] = await tx
      .select({ id: approvalRoutes.id })
      .from(approvalRoutes)
      .where(and(eq(approvalRoutes.tenantId, tenantId), eq(approvalRoutes.subject, 'investigation')))
      .limit(1);
    if (existing) return;
    const [made] = await tx
      .insert(approvalRoutes)
      .values({ tenantId, name: DEFAULT_INVESTIGATION_ROUTE.name, subject: 'investigation' })
      .returning({ id: approvalRoutes.id });
    await tx.insert(approvalRouteSteps).values(
      DEFAULT_INVESTIGATION_ROUTE.steps.map((s, i) => ({
        tenantId,
        routeId: made.id,
        position: i + 1,
        kind: s.kind,
        assigneeRoleId: role.id,
        dueInDays: s.dueInDays,
      })),
    );
  }

  /** The starting assessment forms (risks/defaults.ts), by code, where missing. Safe to repeat. */
  async ensureAssessmentForms(tx: Transaction, tenantId: string) {
    await tx
      .insert(riskAssessmentForms)
      .values(
        DEFAULT_ASSESSMENT_FORMS.map((f) => ({
          tenantId,
          code: f.code,
          kind: f.kind,
          name: f.name,
          description: f.description,
          hazards: f.kind === 'area' ? DEFAULT_AREA_HAZARDS : [],
        })),
      )
      .onConflictDoNothing({ target: [riskAssessmentForms.tenantId, riskAssessmentForms.code] });
  }

  /** The committees, categories and the starting matrix: see ensureRiskDefaults. */
  private async ensureRiskMatrix(tx: Transaction, tenantId: string) {
    // The profile's levels, impact domains and categories (industry profiles, decision 8).
    const risk = profileValues(await profileOfTenant(tx, tenantId)).defaults.risk;
    await tx
      .insert(riskCommittees)
      .values(DEFAULT_COMMITTEES.map((c) => ({ ...c, tenantId })))
      .onConflictDoNothing({
        target: [riskCommittees.tenantId, riskCommittees.code],
      });
    await tx
      .insert(riskCategories)
      .values(
        risk.categories.map((c) => ({
          ...c,
          tenantId,
          appetite: DEFAULT_APPETITE,
          toleranceBand: DEFAULT_TOLERANCE,
        })),
      )
      .onConflictDoNothing({
        target: [riskCategories.tenantId, riskCategories.code],
      });
    const [existing] = await tx
      .select({ id: riskMatrices.id })
      .from(riskMatrices)
      .where(eq(riskMatrices.tenantId, tenantId))
      .limit(1);
    if (existing) return;
    // Made as a draft, filled, then put in use: the database lets a matrix
    // that has left draft keep its cells and bands, never take new ones.
    const [matrix] = await tx
      .insert(riskMatrices)
      .values({
        tenantId,
        version: 1,
        likelihoodLevels: DEFAULT_LIKELIHOOD_LEVELS,
        impactLevels: DEFAULT_IMPACT_LEVELS,
      })
      .onConflictDoNothing()
      .returning({ id: riskMatrices.id });
    // Another transaction made it first.
    if (!matrix) return;
    await tx.insert(riskMatrixLevels).values([
      ...risk.likelihood.map((l) => ({
        tenantId,
        matrixId: matrix.id,
        axis: 'likelihood' as const,
        level: l.level,
        label: l.label,
        descriptor: l.descriptor,
        frequency: l.frequency ?? null,
      })),
      ...risk.impact.map((l) => ({
        tenantId,
        matrixId: matrix.id,
        axis: 'impact' as const,
        level: l.level,
        label: l.label,
        descriptor: l.descriptor,
      })),
    ]);
    await tx.insert(riskImpactDomains).values(
      risk.domains.map((d) => ({
        tenantId,
        matrixId: matrix.id,
        name: d.name,
        position: d.position,
        descriptors: Object.fromEntries(
          d.descriptors.map((text, i) => [String(i + 1), text]),
        ),
      })),
    );
    const committees = await tx
      .select({ id: riskCommittees.id, code: riskCommittees.code })
      .from(riskCommittees)
      .where(
        and(
          eq(riskCommittees.tenantId, tenantId),
          inArray(
            riskCommittees.code,
            DEFAULT_COMMITTEES.map((c) => c.code),
          ),
        ),
      );
    const committeeOf = new Map(committees.map((c) => [c.code, c.id]));
    await tx.insert(riskBands).values(
      DEFAULT_BANDS.map((b) => ({
        tenantId,
        matrixId: matrix.id,
        code: b.code,
        name: b.name,
        reviewIntervalDays: b.reviewIntervalDays,
        escalateToCommitteeId: b.escalateTo
          ? (committeeOf.get(b.escalateTo) ?? null)
          : null,
        acceptanceNeedsSignature: b.acceptanceNeedsSignature,
      })),
    );
    const cells = [];
    for (let likelihood = 1; likelihood <= DEFAULT_LIKELIHOOD_LEVELS; likelihood++) {
      for (let impact = 1; impact <= DEFAULT_IMPACT_LEVELS; impact++) {
        cells.push({
          tenantId,
          matrixId: matrix.id,
          likelihood,
          impact,
          bandCode: defaultBandOf(likelihood, impact),
        });
      }
    }
    await tx.insert(riskMatrixCells).values(cells);
    await tx
      .update(riskMatrices)
      .set({ status: 'in_use', putInUseAt: new Date() })
      .where(eq(riskMatrices.id, matrix.id));
  }

  async createUser(
    tx: Transaction,
    tenantId: string,
    input: NewUser,
    grants: RoleGrant[],
    actorId: string | null,
  ) {
    await this.makeRoomForUser(tx, tenantId);
    const [user] = await tx
      .insert(users)
      .values({ ...input, email: input.email.trim().toLowerCase(), tenantId })
      .returning();
    await this.setRoles(tx, tenantId, user.id, grants, actorId);
    // The account's id is enough: no contact details in the trail
    // (docs/specs/audit-trail.md, "Personal data in the trail").
    await this.audit(tx, tenantId, actorId, 'user_created', 'user', user.id);
    return user;
  }

  /**
   * What email needs of people: their address, language and status, for
   * these ids. Named columns: never a hash.
   */
  mailboxesOf(tx: Transaction, userIds: string[]) {
    if (userIds.length === 0) return Promise.resolve([]);
    return tx
      .select({
        id: users.id,
        email: users.email,
        preferredLocale: users.preferredLocale,
        status: users.status,
      })
      .from(users)
      .where(inArray(users.id, userIds));
  }

  /** The ids of the client's active users, for the daily digest. */
  async activeUserIds(tx: Transaction) {
    const rows = await tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.status, 'active'));
    return rows.map((r) => r.id);
  }

  /**
   * Sets a person's own language (null: the organization's default) and
   * returns what it was before.
   */
  async setPreferredLocale(
    tx: Transaction,
    userId: string,
    locale: string | null,
  ) {
    const [before] = await tx
      .select({ preferredLocale: users.preferredLocale })
      .from(users)
      .where(eq(users.id, userId))
      .for('update');
    if (!before) return null;
    if (before.preferredLocale !== locale) {
      await tx
        .update(users)
        .set({ preferredLocale: locale, updatedAt: new Date() })
        .where(eq(users.id, userId));
    }
    return before.preferredLocale;
  }

  async setRoles(
    tx: Transaction,
    tenantId: string,
    userId: string,
    grants: RoleGrant[],
    actorId: string | null,
  ) {
    const watched = await this.watchedHolders(tx);
    await tx.delete(roleAssignments).where(eq(roleAssignments.userId, userId));
    if (grants.length > 0) {
      await tx.insert(roleAssignments).values(
        grants.map((g) => ({
          tenantId,
          userId,
          roleId: g.roleId,
          orgUnitId: g.orgUnitId,
          grantedBy: actorId,
        })),
      );
    }
    await this.tellOfWatchedGrants(tx, tenantId, actorId, watched);
  }

  /**
   * Who holds each watched grant now (security review 11; data export):
   * `policies.import` anywhere, and `data.export` for the whole
   * organization (the only grant of it that counts), of every account not
   * disabled (an invited one holds what it was given). As keys
   * `<permission> <userId>`. Asked before a change of roles or of a role,
   * for `tellOfWatchedGrants` after it.
   */
  async watchedHolders(tx: Transaction) {
    const rows = await tx
      .selectDistinct({
        id: users.id,
        imports: sql<boolean>`'policies.import' = any(${roles.permissions})`,
        exports: sql<boolean>`'data.export' = any(${roles.permissions}) and ${roleAssignments.orgUnitId} is null`,
      })
      .from(roleAssignments)
      .innerJoin(roles, eq(roles.id, roleAssignments.roleId))
      .innerJoin(users, eq(users.id, roleAssignments.userId))
      .where(
        and(
          ne(users.status, 'disabled'),
          sql`(${roles.permissions} && array['policies.import', 'data.export']::text[])`,
        ),
      );
    const out = new Set<string>();
    for (const r of rows) {
      if (r.imports) out.add(`policies.import ${r.id}`);
      if (r.exports) out.add(`data.export ${r.id}`);
    }
    return out;
  }

  /**
   * Whoever was given a watched grant by the change just made (they did not
   * hold it in `before`):
   *
   * - `policies.import`: the other Quality officers and Administrators are
   *   told in the app (the business's decision on security review 11,
   *   recorded in docs/specs/audit-trail.md), for a client with the
   *   policies module, whose notifications these are;
   * - `data.export`, for the whole organization: the other Administrators
   *   (docs/specs/data-export.md: an export holds everything, and giving it
   *   is seen by every administrator).
   *
   * Never the one who made the change, nor the person given it.
   */
  async tellOfWatchedGrants(
    tx: Transaction,
    tenantId: string,
    actorId: string | null,
    before: Set<string>,
  ) {
    const given = [...(await this.watchedHolders(tx))].filter((key) => !before.has(key));
    if (given.length === 0) return;
    const told = async (codes: string[]) =>
      tx
        .selectDistinct({ id: users.id })
        .from(roleAssignments)
        .innerJoin(roles, eq(roles.id, roleAssignments.roleId))
        .innerJoin(users, eq(users.id, roleAssignments.userId))
        .where(and(eq(users.status, 'active'), eq(roles.isSystem, true), inArray(roles.code, codes)));
    const rows: (typeof notifications.$inferInsert)[] = [];
    const importers = given.filter((k) => k.startsWith('policies.import ')).map((k) => k.split(' ')[1]);
    if (importers.length > 0 && (await this.entitlements.mayUse(tx, tenantId, 'policies'))) {
      const to = await told(['quality_officer', 'administrator']);
      for (const personId of importers) {
        for (const u of to) {
          if (u.id === personId || u.id === actorId) continue;
          rows.push({ tenantId, userId: u.id, kind: 'policies_import_granted', data: { personId, serious: false } });
        }
      }
    }
    const exporters = given.filter((k) => k.startsWith('data.export ')).map((k) => k.split(' ')[1]);
    if (exporters.length > 0) {
      const to = await told(['administrator']);
      for (const personId of exporters) {
        for (const u of to) {
          if (u.id === personId || u.id === actorId) continue;
          rows.push({ tenantId, userId: u.id, kind: 'data_export_granted', data: { personId, serious: false } });
        }
      }
    }
    for (let i = 0; i < rows.length; i += 1000) {
      await tx.insert(notifications).values(rows.slice(i, i + 1000));
    }
  }

  /**
   * Issues a one-time link token for setting a password, replacing any
   * earlier unused one. Only the hash is stored.
   */
  async createInvite(
    tx: Transaction,
    tenantId: string,
    userId: string,
    // `password_reset_by_email`: sent to the person themselves, not handed
    // to the administrator who asked (security review 22, M3).
    // `password_reset_self`: asked for by the person, "forgot password".
    purpose: 'invitation' | 'password_reset' | 'password_reset_by_email' | 'password_reset_self',
    // How long it can be used: INVITE_HOURS unless said.
    minutes = INVITE_HOURS * 60,
  ) {
    // A link the person asked for themselves voids only their earlier ones,
    // never one an administrator sent (security review 40, C1).
    await this.voidInvites(tx, userId, purpose === 'password_reset_self' ? purpose : undefined);
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + minutes * 60_000);
    await tx.insert(userTokens).values({
      tenantId,
      userId,
      purpose,
      tokenHash: hashToken(token),
      expiresAt,
    });
    return { token, expiresAt };
  }

  async audit(
    tx: Transaction,
    tenantId: string,
    actorId: string | null,
    // Only a registered action (audit/actions.ts), worded in every language.
    action: AuditAction,
    entityType: AuditEntityType | null = null,
    entityId: string | null = null,
    changes: Record<string, unknown> | null = null,
    ipAddress: string | null = null,
  ) {
    await tx.insert(auditLog).values({
      tenantId,
      actorId,
      action,
      entityType,
      entityId,
      changes,
      ipAddress,
    });
  }

  /**
   * The audit entries of one record, of these actions, newest first, one
   * page of them, with how many there are in all: for a history shown on
   * the record itself (a document's changes). In the caller's transaction,
   * so within its client.
   */
  async trailOf(
    tx: Transaction,
    entityType: string,
    entityId: string,
    actions: string[],
    paging: { page: number; pageSize: number },
  ) {
    const where = and(
      eq(auditLog.entityType, entityType),
      eq(auditLog.entityId, entityId),
      inArray(auditLog.action, actions),
    );
    const [{ total }] = await tx
      .select({ total: count() })
      .from(auditLog)
      .where(where);
    const items = await tx
      .select({
        id: auditLog.id,
        action: auditLog.action,
        actorId: auditLog.actorId,
        changes: auditLog.changes,
        occurredAt: auditLog.occurredAt,
      })
      .from(auditLog)
      .where(where)
      .orderBy(desc(auditLog.occurredAt), desc(auditLog.id))
      .limit(paging.pageSize)
      .offset((paging.page - 1) * paging.pageSize);
    return { items, total };
  }

  /**
   * The other entry the admin portal writes in a client's own audit log:
   * that Trustline's staff set the last day the client may import its
   * existing documents (`import_window_changed`), with the reason. As
   * `auditSubscriptionChange`, for a transaction of the platform role.
   */
  async auditImportWindowChange(
    tx: Transaction,
    tenantId: string,
    changes: Record<string, unknown>,
  ) {
    await tx.execute(sql`
      insert into ${auditLog} (tenant_id, action, entity_type, entity_id, changes)
      values (${tenantId}, 'import_window_changed', 'tenant', ${tenantId}, ${JSON.stringify(changes)}::jsonb)
    `);
  }

  /**
   * What Trustline's staff did to the client itself, written in the
   * client's own log too (docs/specs/audit-trail.md, item 3): the client
   * made, and its settings changed (suspended or made active again, its
   * time zone, its languages, its standard), with the staff member's name.
   * As `auditSubscriptionChange`, for a transaction of the platform role.
   */
  async auditClientCreated(tx: Transaction, tenantId: string, changes: Record<string, unknown>) {
    await tx.execute(sql`
      insert into ${auditLog} (tenant_id, action, entity_type, entity_id, changes)
      values (${tenantId}, 'client_created_by_platform', 'tenant', ${tenantId}, ${JSON.stringify(changes)}::jsonb)
    `);
  }

  /**
   * Marks a client's records as invented for a demonstration, or takes the
   * mark off (docs/specs/demonstration-clients.md): every signed-in page,
   * PDF and full export of a marked client then says its records are not
   * real compliance evidence. Written in the client's own log, as a change
   * of its settings by Trustline (`client_settings_changed_by_platform`,
   * `{ changes: { demonstration: { from, to } } }`), in the same
   * transaction.
   *
   * Only in a transaction of the platform role (the admin portal) or of the
   * owner (a seed): the application role may not write the column, so a
   * client can never take its own mark off. `by` names who did it: the
   * staff member, or `{ platformAdminId: null, platformAdminName: <the
   * seed's mark> }`. The change, or null if the client already was so (then
   * nothing is written). 404 for no such client, 409 `client_deleted` for
   * one deleted.
   */
  async setDemonstration(
    tx: Transaction,
    tenantId: string,
    demonstration: boolean,
    by: { platformAdminId: string | null; platformAdminName: string },
  ): Promise<{ from: boolean; to: boolean } | null> {
    const [before] = await tx
      .select({ demonstration: tenants.demonstration, status: tenants.status })
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .for('update');
    if (!before) throw new NotFoundException();
    if (before.status === 'deleted') throw new ConflictException({ code: 'client_deleted' });
    if (before.demonstration === demonstration) return null;
    await tx.update(tenants).set({ demonstration }).where(eq(tenants.id, tenantId));
    const change = { from: before.demonstration, to: demonstration };
    await this.auditClientSettingsChanged(tx, tenantId, {
      changes: { demonstration: change },
      platformAdminId: by.platformAdminId,
      platformAdminName: by.platformAdminName,
    });
    return change;
  }

  /** For a seed: `setDemonstration(tx, tenantId, true, by)`. */
  markDemonstration(
    tx: Transaction,
    tenantId: string,
    by: { platformAdminId: string | null; platformAdminName: string },
  ) {
    return this.setDemonstration(tx, tenantId, true, by);
  }

  /** The other half of `auditClientCreated`: what of the client was changed. */
  async auditClientSettingsChanged(tx: Transaction, tenantId: string, changes: Record<string, unknown>) {
    await tx.execute(sql`
      insert into ${auditLog} (tenant_id, action, entity_type, entity_id, changes)
      values (${tenantId}, 'client_settings_changed_by_platform', 'tenant', ${tenantId}, ${JSON.stringify(changes)}::jsonb)
    `);
  }

  /**
   * The entry the admin portal writes in a client's own audit log when it
   * changes how the client is offered AI (`ai_settings_changed`): whether
   * it is offered, each feature's provider and model, the allowances, and
   * whether the medical option may be offered. As
   * `auditSubscriptionChange`, for a transaction of the platform role.
   */
  async auditAiSettingsChange(
    tx: Transaction,
    tenantId: string,
    changes: Record<string, unknown>,
  ) {
    await tx.execute(sql`
      insert into ${auditLog} (tenant_id, action, entity_type, entity_id, changes)
      values (${tenantId}, 'ai_settings_changed', 'tenant', ${tenantId}, ${JSON.stringify(changes)}::jsonb)
    `);
  }

  /**
   * An entry the admin portal writes in a client's own audit log: what
   * it changed of the client's subscription (`subscription_changed`), by
   * nobody of the client's. Only for a transaction of the platform role,
   * which may set no other column (migration 0035): the id, the time, the
   * actor and the address are the database's defaults. Not through
   * `insert()`, which names every column of the table.
   */
  async auditSubscriptionChange(
    tx: Transaction,
    tenantId: string,
    changes: Record<string, unknown>,
  ) {
    await tx.execute(sql`
      insert into ${auditLog} (tenant_id, action, entity_type, entity_id, changes)
      values (${tenantId}, 'subscription_changed', 'subscription', ${tenantId}, ${JSON.stringify(changes)}::jsonb)
    `);
  }
}
