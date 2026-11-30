import { createHash } from 'node:crypto';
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
import { jobRoles, userJobRoles, users } from '../database/schema.js';
import { TenantDb } from '../database/tenant-db.service.js';
import type { AuthContext } from '../identity/auth.service.js';
import { ProvisioningService } from '../identity/provisioning.service.js';
import { fitsLanguages, sameText, type Localized } from '../i18n/locales.js';
import { CSV_IMPORT_ROWS, readCsv } from '../policies/csv.js';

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

  /**
   * Checks a CSV of who holds which job role (quality review 5, T9), one
   * row per person and job role (`employee_number`, `job_role` by its
   * code), writing nothing: each row with the person and the job role
   * found, whether it is held already, and its problems. The import needs
   * the `listHash` this answers, so a file is always checked first.
   */
  checkImport(auth: AuthContext, csvText: string) {
    return this.tenantDb.withTenant(auth.tenant.id, (tx) => this.importRows(tx, csvText));
  }

  /**
   * Gives the people in the CSV its job roles, all or none, added to those
   * they hold (none is taken away): through `setFor`, so audited per
   * person. 400 `import_has_problems` with the rows while any row has one;
   * 409 `list_changed` when it is not what was checked.
   */
  importHolders(auth: AuthContext, input: { csv: string; listHash: string }) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const result = await this.importRows(tx, input.csv);
      if (result.problems > 0) throw new BadRequestException({ code: 'import_has_problems', rows: result.rows.filter((r) => r.problems.length > 0) });
      if (result.listHash !== input.listHash) throw new ConflictException({ code: 'list_changed' });
      const byPerson = new Map<string, string[]>();
      for (const r of result.rows) if (!r.held) byPerson.set(r.person!.id, [...(byPerson.get(r.person!.id) ?? []), r.jobRole!.id]);
      let added = 0;
      for (const [userId, ids] of byPerson) {
        const held = (await this.heldBy(tx, userId)).map((j) => j.id);
        await this.setFor(tx, auth, userId, [...held, ...ids]);
        added += new Set(ids).size;
      }
      return { listHash: result.listHash, rows: result.total, people: byPerson.size, added };
    });
  }

  private async importRows(tx: Transaction, csvText: string) {
    const table = readCsv(csvText);
    const want = ['employee_number', 'job_role'];
    if (!table) throw new BadRequestException({ code: 'not_csv' });
    if (table.headings.length !== 2 || want.some((h) => !table.headings.includes(h))) {
      throw new BadRequestException({ code: 'csv_headings', expected: want });
    }
    if (table.rows.length === 0) throw new BadRequestException({ code: 'csv_empty' });
    if (table.rows.length > CSV_IMPORT_ROWS) throw new BadRequestException({ code: 'csv_too_long', limit: CSV_IMPORT_ROWS });
    const [n, j] = want.map((h) => table.headings.indexOf(h));
    const parsed = table.rows.map(({ line, cells }) => ({ line, employeeNumber: cells[n] ?? '', jobRole: cells[j] ?? '' }));
    const numbers = [...new Set(parsed.map((r) => r.employeeNumber).filter(Boolean))];
    const codes = [...new Set(parsed.map((r) => r.jobRole).filter(Boolean))];
    const people = numbers.length
      ? await tx
          .select({ id: users.id, name: users.name, employeeNumber: users.employeeNumber })
          .from(users)
          .where(and(inArray(users.employeeNumber, numbers), eq(users.status, 'active'), eq(users.kind, 'staff')))
      : [];
    const roles = codes.length ? await tx.select(jobRoleFields).from(jobRoles).where(inArray(jobRoles.code, codes)) : [];
    const holding = people.length
      ? await tx
          .select({ userId: userJobRoles.userId, jobRoleId: userJobRoles.jobRoleId })
          .from(userJobRoles)
          .where(and(inArray(userJobRoles.userId, people.map((p) => p.id)), isNull(userJobRoles.untilAt)))
      : [];
    const seen = new Set<string>();
    const rows = parsed.map((r) => {
      const problems: string[] = [];
      const found = people.filter((p) => p.employeeNumber === r.employeeNumber);
      if (found.length !== 1) problems.push(found.length > 1 ? 'ambiguous_person' : 'unknown_person');
      const role = roles.find((x) => x.code === r.jobRole);
      if (!role) problems.push('unknown_job_role');
      else if (!role.active) problems.push('job_role_switched_off');
      const person = found.length === 1 ? found[0] : null;
      if (person && role) {
        const key = `${person.id} ${role.id}`;
        if (seen.has(key)) problems.push('duplicate_row');
        seen.add(key);
      }
      return {
        line: r.line,
        employeeNumber: r.employeeNumber,
        jobRoleCode: r.jobRole,
        person: person ? { id: person.id, name: person.name } : null,
        jobRole: role ? { id: role.id, code: role.code, name: role.name } : null,
        held: !!person && !!role && holding.some((h) => h.userId === person.id && h.jobRoleId === role.id),
        problems,
      };
    });
    return {
      rows,
      total: rows.length,
      problems: rows.filter((r) => r.problems.length > 0).length,
      listHash: createHash('sha256').update(JSON.stringify(rows.map((r) => [r.person?.id ?? null, r.jobRole?.id ?? null]))).digest('hex'),
    };
  }
}
