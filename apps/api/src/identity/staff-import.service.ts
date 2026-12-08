import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Transaction } from '../database/client.js';
import { pgErrorCode } from '../database/errors.js';
import { jobRoles, orgUnits, roles, users } from '../database/schema.js';
import { TenantDb } from '../database/tenant-db.service.js';
import { localizedText, type Localized } from '../i18n/locales.js';
import { line } from '../i18n/text.js';
import { JobRolesService } from '../organization/job-roles.service.js';
import { CSV_IMPORT_ROWS, readCsv } from '../policies/csv.js';
import { EntitlementsService } from '../subscriptions/entitlements.service.js';
import type { AuthContext } from './auth.service.js';
import type { Permission } from './permissions.js';
import { ProvisioningService, type RoleGrant } from './provisioning.service.js';
import { EMAILED_BY_IMPORT, ResetLinks } from './reset-links.service.js';
import { mayGrant } from './scope.js';

/** The headings of a staff list; `job_role` may be left out. */
export const STAFF_HEADINGS = ['name', 'email', 'employee_number', 'unit_code', 'roles'] as const;
const OPTIONAL_HEADINGS = ['job_role'] as const;
/** In the `roles` cell: role codes apart, each with `@unit_code` or `@all` for where it applies. */
const ROLE_SEPARATOR = /[|;]/;
const WHOLE_ORGANIZATION = 'all';
/**
 * Invitations emailed by one import, one by one within the request
 * (security review 30, L3): a larger file is imported with
 * `sendInvites: false`, or in parts.
 */
export const MAX_INVITATIONS = 100;
/** Given only under External reviewer access, never as a staff member's role. */
const NOT_IMPORTED_ROLES = ['external_reviewer'];

const nameSchema = line(1, 200);
const emailSchema = z.email().max(320);
const employeeNumberSchema = line(1, 50);

export type StaffImportProblem =
  | 'name_required'
  | 'name_invalid'
  | 'email_invalid'
  | 'email_taken'
  | 'email_repeated'
  | 'employee_number_required'
  | 'employee_number_invalid'
  | 'employee_number_taken'
  | 'employee_number_repeated'
  | 'unknown_unit'
  | 'unit_switched_off'
  | 'roles_required'
  | 'unknown_role'
  | 'role_not_allowed'
  | 'unknown_role_place'
  | 'role_place_switched_off'
  | 'cannot_grant_higher_access'
  | 'unknown_job_role'
  | 'job_role_switched_off';

type Row = {
  line: number;
  name: string;
  email: string;
  employeeNumber: string;
  unit: { id: string; code: string; name: Localized } | null;
  roles: { code: string; id: string | null; name: Localized | null; place: { code: string; id: string } | null; written: string }[];
  jobRole: { id: string; code: string; name: Localized } | null;
  jobRoleCode: string | null;
  problems: StaffImportProblem[];
};

/**
 * Adds staff from a CSV (the pilot set-up's staff list): checked first,
 * writing nothing, then imported, all or none. Each person becomes an
 * invited user of their unit with the roles given, and the job role if
 * one is named; nobody already in Trustline is changed. Duplicates, by
 * email or employee number, in the file or against the hospital's users of
 * any kind and status, are reported and never written over. Within the
 * plan's named-user limit. Audited per person, in the import's
 * transaction. Invitations are emailed after it commits, if asked.
 */
@Injectable()
export class StaffImportService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly provisioning: ProvisioningService,
    private readonly jobRolesService: JobRolesService,
    private readonly entitlements: EntitlementsService,
    private readonly resetLinks: ResetLinks,
  ) {}

  /** The rows as they would be imported, each with its problems, and the limit: writes nothing. */
  check(auth: AuthContext, csvText: string) {
    return this.tenantDb.withTenant(auth.tenant.id, (tx) => this.rowsOf(tx, auth, csvText));
  }

  /**
   * Imports what `check` answered for this file (`listHash`): 400
   * `import_has_problems` with the rows while any row has one, 409
   * `list_changed` when the file or what it names changed since, 409
   * `limit_reached` when the people would go over the plan's limit. With
   * `sendInvites`, each person is emailed a first sign-in link once the
   * import is committed (refused at once, 503 `link_not_sent`, where mail
   * could only be kept in the outbox, in production); without it, none is
   * made, and each is given a link from their page when wanted.
   */
  async import(auth: AuthContext, input: { csv: string; listHash: string; sendInvites: boolean }) {
    const { tenant } = auth;
    if (input.sendInvites) await this.resetLinks.assertCanSendFor(tenant.id);
    const made = await this.guarded(() => this.tenantDb.withTenant(tenant.id, async (tx) => {
      const result = await this.rowsOf(tx, auth, input.csv);
      if (result.problems > 0) throw new BadRequestException({ code: 'import_has_problems', rows: result.rows.filter((r) => r.problems.length > 0) });
      if (result.listHash !== input.listHash) throw new ConflictException({ code: 'list_changed' });
      if (input.sendInvites && result.rows.length > MAX_INVITATIONS) {
        throw new BadRequestException({ code: 'too_many_invitations', limit: MAX_INVITATIONS });
      }
      // Room for all of them, before anyone is added.
      await this.entitlements.makeRoom(tx, tenant.id, 'users', (t) => this.provisioning.countNamedUsers(t), result.rows.length);
      const created: { line: number; id: string; email: string; employeeNumber: string }[] = [];
      const links: { userId: string; email: string; token: string; queueId: string }[] = [];
      for (const row of result.rows) {
        const grants: RoleGrant[] = row.roles.map((r) => ({ roleId: r.id!, orgUnitId: r.place?.id ?? null }));
        const user = await this.provisioning.createUser(
          tx,
          tenant.id,
          { name: { [tenant.defaultLocale]: row.name } as Localized, email: row.email, orgUnitId: row.unit!.id, employeeNumber: row.employeeNumber },
          [...new Map(grants.map((g) => [`${g.roleId}:${g.orgUnitId}`, g])).values()],
          auth.user.id,
        );
        if (row.jobRole) await this.jobRolesService.setFor(tx, auth, user.id, [row.jobRole.id]);
        if (input.sendInvites) {
          const invite = await this.provisioning.createInvite(tx, tenant.id, user.id, 'invitation');
          const queueId = await this.resetLinks.queue(tx, tenant.id, user.id);
          // Marked as the import's (security review 47, S1): not counted in
          // the limits of the links an administrator has emailed one by one.
          await this.provisioning.audit(tx, tenant.id, auth.user.id, 'sign_in_link_created', 'user', user.id, { purpose: 'invitation', byEmail: true, source: EMAILED_BY_IMPORT });
          links.push({ userId: user.id, email: user.email, token: invite.token, queueId });
        }
        created.push({ line: row.line, id: user.id, email: user.email, employeeNumber: row.employeeNumber });
      }
      return { listHash: result.listHash, created, links };
    }));
    // After the import is committed: one email each, a failure voiding
    // that person's link only.
    const notSent: string[] = [];
    for (const link of made.links) {
      // One failure, of any kind, is that person's only (security review 30, L3).
      let sent = false;
      try {
        sent = await this.resetLinks.sendInvitation(tenant, { id: link.userId, email: link.email, preferredLocale: null }, link);
      } catch {
        sent = false;
      }
      if (!sent) notSent.push(link.userId);
    }
    return {
      listHash: made.listHash,
      created: made.created,
      invitations: input.sendInvites ? { sent: made.links.length - notSent.length, notSent } : null,
    };
  }

  /**
   * Someone added with one of these emails or employee numbers since the
   * check, by another import or by hand (security review 30, M1 and L1):
   * 409 `list_changed`, nothing written, to be checked again.
   */
  private async guarded<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (e) {
      if (pgErrorCode(e) === '23505') throw new ConflictException({ code: 'list_changed' });
      throw e;
    }
  }

  private async rowsOf(tx: Transaction, auth: AuthContext, csvText: string) {
    const table = readCsv(csvText);
    if (!table) throw new BadRequestException({ code: 'not_csv' });
    const required: readonly string[] = STAFF_HEADINGS;
    const allowed = [...required, ...OPTIONAL_HEADINGS];
    if (required.some((h) => !table.headings.includes(h)) || table.headings.some((h) => !allowed.includes(h)) || new Set(table.headings).size !== table.headings.length) {
      throw new BadRequestException({ code: 'csv_headings', expected: required, optional: OPTIONAL_HEADINGS });
    }
    if (table.rows.length === 0) throw new BadRequestException({ code: 'csv_empty' });
    if (table.rows.length > CSV_IMPORT_ROWS) throw new BadRequestException({ code: 'csv_too_long', limit: CSV_IMPORT_ROWS });
    const at = (h: string) => table.headings.indexOf(h);
    const cell = (cells: string[], h: string) => (at(h) < 0 ? '' : (cells[at(h)] ?? ''));
    const parsed = table.rows.map(({ line: n, cells }) => ({
      line: n,
      name: cell(cells, 'name'),
      email: cell(cells, 'email').toLowerCase(),
      employeeNumber: cell(cells, 'employee_number'),
      unitCode: cell(cells, 'unit_code'),
      roles: cell(cells, 'roles')
        .split(ROLE_SEPARATOR)
        .map((r) => r.trim())
        .filter(Boolean),
      jobRole: cell(cells, 'job_role') || null,
    }));

    const emails = [...new Set(parsed.map((r) => r.email).filter(Boolean))];
    const numbers = [...new Set(parsed.map((r) => r.employeeNumber).filter(Boolean))];
    // Everyone of the hospital, whatever their kind or status: never written over.
    const takenEmails = new Set(
      emails.length ? (await tx.select({ email: users.email }).from(users).where(inArray(sql`lower(${users.email})`, emails))).map((u) => u.email.toLowerCase()) : [],
    );
    const takenNumbers = new Set(
      numbers.length
        ? (await tx.select({ n: users.employeeNumber }).from(users).where(inArray(users.employeeNumber, numbers))).map((u) => u.n!)
        : [],
    );
    const places = parsed.flatMap((r) => r.roles.map((x) => x.split('@')[1]?.trim()).filter((c): c is string => !!c && c.toLowerCase() !== WHOLE_ORGANIZATION));
    const unitCodes = [...new Set([...parsed.map((r) => r.unitCode), ...places].filter(Boolean))];
    const units = unitCodes.length
      ? await tx.select({ id: orgUnits.id, code: orgUnits.code, name: orgUnits.name, active: orgUnits.active }).from(orgUnits).where(inArray(orgUnits.code, unitCodes))
      : [];
    const roleCodes = [...new Set(parsed.flatMap((r) => r.roles.map((x) => x.split('@')[0].trim())))];
    const roleList = roleCodes.length
      ? await tx.select({ id: roles.id, code: roles.code, name: roles.name, permissions: roles.permissions }).from(roles).where(inArray(roles.code, roleCodes))
      : [];
    const jobCodes = [...new Set(parsed.map((r) => r.jobRole).filter((c): c is string => !!c))];
    const jobList = jobCodes.length
      ? await tx.select({ id: jobRoles.id, code: jobRoles.code, name: jobRoles.name, active: jobRoles.active }).from(jobRoles).where(inArray(jobRoles.code, jobCodes))
      : [];

    const count = (values: string[]) => values.reduce((m, v) => m.set(v, (m.get(v) ?? 0) + 1), new Map<string, number>());
    const emailCount = count(parsed.map((r) => r.email).filter(Boolean));
    const numberCount = count(parsed.map((r) => r.employeeNumber).filter(Boolean));

    const rows: Row[] = parsed.map((r) => {
      const problems: StaffImportProblem[] = [];
      if (!r.name) problems.push('name_required');
      else if (!nameSchema.safeParse(r.name).success || !localizedText(200).safeParse({ [auth.tenant.defaultLocale]: r.name }).success) problems.push('name_invalid');
      if (!emailSchema.safeParse(r.email).success) problems.push('email_invalid');
      else if (takenEmails.has(r.email)) problems.push('email_taken');
      else if ((emailCount.get(r.email) ?? 0) > 1) problems.push('email_repeated');
      if (!r.employeeNumber) problems.push('employee_number_required');
      else if (!employeeNumberSchema.safeParse(r.employeeNumber).success) problems.push('employee_number_invalid');
      else if (takenNumbers.has(r.employeeNumber)) problems.push('employee_number_taken');
      else if ((numberCount.get(r.employeeNumber) ?? 0) > 1) problems.push('employee_number_repeated');
      const home = units.find((u) => u.code === r.unitCode);
      if (!home) problems.push('unknown_unit');
      else if (!home.active) problems.push('unit_switched_off');
      if (r.roles.length === 0) problems.push('roles_required');
      const given = r.roles.map((written) => {
        const [code, placeCode] = written.split('@').map((x) => x.trim());
        const role = roleList.find((x) => x.code === code);
        if (!role) problems.push('unknown_role');
        else if (NOT_IMPORTED_ROLES.includes(role.code)) problems.push('role_not_allowed');
        // Where it applies: the person's own unit unless the cell says.
        let place: { code: string; id: string; active: boolean } | null | undefined;
        if (placeCode === undefined || placeCode === '') place = home ?? undefined;
        else if (placeCode.toLowerCase() === WHOLE_ORGANIZATION) place = null;
        else {
          place = units.find((u) => u.code === placeCode);
          if (!place) problems.push('unknown_role_place');
        }
        if (place && !place.active && place !== home) problems.push('role_place_switched_off');
        // Nothing the importer could not grant by hand (users.controller, `assertCanGrant`).
        if (role && place !== undefined && !role.permissions.every((p) => mayGrant(auth, p as Permission, place?.id ?? null))) {
          problems.push('cannot_grant_higher_access');
        }
        return { code, id: role?.id ?? null, name: role?.name ?? null, place: place ? { code: place.code, id: place.id } : null, written };
      });
      let jobRole: Row['jobRole'] = null;
      if (r.jobRole) {
        const found = jobList.find((j) => j.code === r.jobRole);
        if (!found) problems.push('unknown_job_role');
        else if (!found.active) problems.push('job_role_switched_off');
        else jobRole = { id: found.id, code: found.code, name: found.name };
      }
      return {
        line: r.line,
        name: r.name,
        email: r.email,
        employeeNumber: r.employeeNumber,
        unit: home ? { id: home.id, code: home.code, name: home.name } : null,
        roles: given,
        jobRole,
        jobRoleCode: r.jobRole,
        problems: [...new Set(problems)],
      };
    });
    const max = await this.entitlements.limitOf(tx, auth.tenant.id, 'users');
    const used = await this.provisioning.countNamedUsers(tx);
    return {
      rows,
      total: rows.length,
      problems: rows.filter((r) => r.problems.length > 0).length,
      // The plan's named users: null where there is no limit.
      limit: { max, used, adding: rows.length, fits: max === null || used + rows.length <= max },
      // Above this many rows, import with `sendInvites: false` (security review 30, L3).
      maxInvitations: MAX_INVITATIONS,
      listHash: createHash('sha256')
        .update(
          JSON.stringify(
            rows.map((r) => [r.name, r.email, r.employeeNumber, r.unit?.id ?? null, r.roles.map((x) => [x.id, x.place?.id ?? null]), r.jobRole?.id ?? null]),
          ),
        )
        .digest('hex'),
    };
  }
}
