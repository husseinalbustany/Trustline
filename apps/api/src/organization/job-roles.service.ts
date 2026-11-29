import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import type { Transaction } from '../database/client.js';
import { pgErrorCode } from '../database/errors.js';
import { jobRoles, userJobRoles } from '../database/schema.js';
import { TenantDb } from '../database/tenant-db.service.js';
import type { AuthContext } from '../identity/auth.service.js';
import { ProvisioningService } from '../identity/provisioning.service.js';
import { fitsLanguages, sameText, type Localized } from '../i18n/locales.js';

/** What the API returns for a job role. */
const jobRoleFields = {
  id: jobRoles.id,
  code: jobRoles.code,
  name: jobRoles.name,
  active: jobRoles.active,
  revision: jobRoles.revision,
};

/**
 * The client's list of job roles (docs/specs/training.md, "Job roles",
 * decision 1): what people do at work, not what they may do in Trustline.
 * Core: kept with `organization.manage`, given to people with
 * `users.manage`. A job role is switched off, never deleted, and who held
 * it when is kept.
 */
@Injectable()
export class JobRolesService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly provisioning: ProvisioningService,
  ) {}

  /** The list in code order; switched-off ones only when asked for. */
  list(auth: AuthContext, includeInactive: boolean) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => ({
      items: await tx
        .select(jobRoleFields)
        .from(jobRoles)
        .where(includeInactive ? undefined : eq(jobRoles.active, true))
        .orderBy(asc(jobRoles.code)),
    }));
  }

  create(auth: AuthContext, input: { code: string; name: Localized }) {
    if (!fitsLanguages(input.name, auth.tenant)) {
      throw new BadRequestException({ code: 'unsupported_language' });
    }
    return this.tenantDb
      .withTenant(auth.tenant.id, async (tx) => {
        const [created] = await tx
          .insert(jobRoles)
          .values({ tenantId: auth.tenant.id, code: input.code, name: input.name })
          .returning(jobRoleFields);
        await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'job_role_created', 'job_role', created.id, {
          code: created.code,
          name: created.name,
        });
        return created;
      })
      .catch((error: unknown) => {
        if (pgErrorCode(error) === '23505') throw new ConflictException({ code: 'code_taken' });
        throw error;
      });
  }

  update(auth: AuthContext, id: string, input: { name?: Localized; active?: boolean; revision: number }) {
    if (input.name && !fitsLanguages(input.name, auth.tenant)) {
      throw new BadRequestException({ code: 'unsupported_language' });
    }
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const [existing] = await tx.select(jobRoleFields).from(jobRoles).where(eq(jobRoles.id, id)).for('update');
      if (!existing) throw new NotFoundException();
      if (existing.revision !== input.revision) throw new ConflictException({ code: 'stale_job_role' });
      const changes: { name?: Localized; active?: boolean } = {};
      if (input.name && !sameText(input.name, existing.name)) changes.name = input.name;
      if (input.active !== undefined && input.active !== existing.active) changes.active = input.active;
      if (Object.keys(changes).length === 0) return existing;
      const [updated] = await tx
        .update(jobRoles)
        .set({ ...changes, revision: existing.revision + 1, updatedAt: new Date() })
        .where(eq(jobRoles.id, id))
        .returning(jobRoleFields);
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'job_role_updated', 'job_role', id, changes);
      return updated;
    });
  }

  /** Whether a job role can be named for something new: it exists and is on. */
  async usable(tx: Transaction, id: string) {
    const [row] = await tx.select({ id: jobRoles.id }).from(jobRoles).where(and(eq(jobRoles.id, id), eq(jobRoles.active, true)));
    return !!row;
  }

  /** For other areas' queries: the person (a column of theirs) holds this job role now. */
  heldNow(userId: AnyPgColumn, jobRoleId: string): SQL {
    return sql`exists (select from ${userJobRoles} j where j.user_id = ${userId} and j.job_role_id = ${jobRoleId}::uuid and j.until_at is null)`;
  }

  /** The job roles a person holds now, in code order. `tx` is the client's. */
  async heldBy(tx: Transaction, userId: string) {
    return tx
      .select({ id: jobRoles.id, code: jobRoles.code, name: jobRoles.name, active: jobRoles.active, since: userJobRoles.fromAt })
      .from(userJobRoles)
      .innerJoin(jobRoles, eq(jobRoles.id, userJobRoles.jobRoleId))
      .where(and(eq(userJobRoles.userId, userId), isNull(userJobRoles.untilAt)))
      .orderBy(asc(jobRoles.code));
  }

  /**
   * Gives a person exactly these job roles, in the caller's transaction
   * (which has checked that the caller may manage that person): the ones
   * dropped are ended, the new ones start now, the ones kept are left as
   * they are. A job role switched off may be kept, never newly given (400
   * `unknown_job_role`). Audited with the list before and after.
   */
  async setFor(tx: Transaction, auth: AuthContext, userId: string, jobRoleIds: string[]) {
    const wanted = [...new Set(jobRoleIds)];
    const held = await tx
      .select({ id: userJobRoles.id, jobRoleId: userJobRoles.jobRoleId })
      .from(userJobRoles)
      .where(and(eq(userJobRoles.userId, userId), isNull(userJobRoles.untilAt)))
      .for('update');
    const heldIds = new Set(held.map((h) => h.jobRoleId));
    const added = wanted.filter((id) => !heldIds.has(id));
    const removed = held.filter((h) => !wanted.includes(h.jobRoleId));
    if (added.length > 0) {
      const usable = await tx
        .select({ id: jobRoles.id })
        .from(jobRoles)
        .where(and(inArray(jobRoles.id, added), eq(jobRoles.active, true)));
      if (usable.length !== added.length) throw new BadRequestException({ code: 'unknown_job_role' });
    }
    if (added.length === 0 && removed.length === 0) return false;
    const now = new Date();
    if (removed.length > 0) {
      await tx
        .update(userJobRoles)
        .set({ untilAt: now, endedBy: auth.user.id })
        .where(inArray(userJobRoles.id, removed.map((r) => r.id)));
    }
    if (added.length > 0) {
      await tx
        .insert(userJobRoles)
        .values(added.map((jobRoleId) => ({ tenantId: auth.tenant.id, userId, jobRoleId, fromAt: now, setBy: auth.user.id })));
    }
    await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'user_job_roles_changed', 'user', userId, {
      before: [...heldIds].sort(),
      jobRoles: wanted.sort(),
    });
    return true;
  }
}
