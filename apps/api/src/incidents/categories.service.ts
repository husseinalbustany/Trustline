import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { asc, count, eq, sql } from 'drizzle-orm';
import type { Transaction } from '../database/client.js';
import { pgErrorCode } from '../database/errors.js';
import { incidentCategories, incidents } from '../database/schema.js';
import { TenantDb } from '../database/tenant-db.service.js';
import type { AuthContext } from '../identity/auth.service.js';
import { ProvisioningService } from '../identity/provisioning.service.js';
import { fitsLanguages, sameText, type Localized } from '../i18n/locales.js';

/**
 * The most categories one client keeps, switched-off ones included (security
 * review 31, L4): 409 `too_many_categories` past it. Well under what a
 * reorder takes (500), and the public form lists those in use.
 */
export const INCIDENT_CATEGORIES_LIMIT = 200;

/** What the API returns for a category to those who keep the list. */
const categoryFields = {
  id: incidentCategories.id,
  code: incidentCategories.code,
  name: incidentCategories.name,
  position: incidentCategories.position,
  active: incidentCategories.active,
  clinical: incidentCategories.clinical,
  revision: incidentCategories.revision,
};

/** How a name is compared with the others': trimmed, case and spacing aside. */
const plain = (v: string | undefined) => (v ?? '').trim().replace(/\s+/g, ' ').toLocaleLowerCase();

/**
 * The client's incident categories (quality review 8, decision 7). Every
 * client starts with the ten of `DEFAULT_INCIDENT_CATEGORIES`, then keeps
 * its own list: adds, renames, reorders, switches off and on again. A
 * category is never deleted (the application role has no DELETE on the
 * table) and keeps its code (trigger `incident_categories_code_kept`), so
 * measures, packs, the AI and reports still find it; one switched off stays
 * on the incidents filed under it and in reports, and is only no longer
 * offered for a new report or a new choice at triage. Whether its incidents
 * need a medical decision (`clinical`) is set in the AI settings; a new
 * category starts as needing one, as anything uncertain is treated.
 * Every change is audited in its own transaction.
 */
@Injectable()
export class IncidentCategoriesService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly provisioning: ProvisioningService,
  ) {}

  /** The whole list, switched-off ones too, in display order: for filters and reports. */
  everyCategory(auth: AuthContext) {
    return this.tenantDb.withTenant(auth.tenant.id, (tx) =>
      tx
        .select({ id: incidentCategories.id, code: incidentCategories.code, name: incidentCategories.name, active: incidentCategories.active })
        .from(incidentCategories)
        .orderBy(asc(incidentCategories.position), asc(incidentCategories.code)),
    );
  }

  /** The list as kept: with each one's revision and how many incidents are filed under it. */
  list(auth: AuthContext) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => ({ items: await this.rows(tx) }));
  }

  private async rows(tx: Transaction) {
    const used = tx
      .select({ categoryId: incidents.categoryId, incidents: count().as('incidents') })
      .from(incidents)
      .groupBy(incidents.categoryId)
      .as('used');
    return tx
      .select({ ...categoryFields, incidents: sql<number>`coalesce(${used.incidents}, 0)::int` })
      .from(incidentCategories)
      .leftJoin(used, eq(used.categoryId, incidentCategories.id))
      .orderBy(asc(incidentCategories.position), asc(incidentCategories.code));
  }

  /** 409 `name_taken` when another category already has this name in one of its languages. */
  private async assertNameFree(tx: Transaction, name: Localized, exceptId: string | null) {
    const others = await tx.select({ id: incidentCategories.id, name: incidentCategories.name }).from(incidentCategories);
    const taken = others.some(
      (o) => o.id !== exceptId && Object.entries(name).some(([locale, text]) => text && plain(text) === plain((o.name as Record<string, string>)[locale])),
    );
    if (taken) throw new ConflictException({ code: 'name_taken', field: 'name' });
  }

  /** Adds one at the end of the list, in use. 409 `code_taken` or `name_taken`. */
  create(auth: AuthContext, input: { code: string; name: Localized }, ip: string | null) {
    if (!fitsLanguages(input.name, auth.tenant)) throw new BadRequestException({ code: 'unsupported_language', field: 'name' });
    return this.tenantDb
      .withTenant(auth.tenant.id, async (tx) => {
        // One change to the list at a time, so two additions do not take the same place.
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext('incident_categories:' || ${auth.tenant.id}))`);
        const [{ all }] = await tx.select({ all: count() }).from(incidentCategories);
        if (all >= INCIDENT_CATEGORIES_LIMIT) throw new ConflictException({ code: 'too_many_categories', limit: INCIDENT_CATEGORIES_LIMIT });
        await this.assertNameFree(tx, input.name, null);
        const [{ last }] = await tx.select({ last: sql<number>`coalesce(max(${incidentCategories.position}), 0)::int` }).from(incidentCategories);
        const [created] = await tx
          .insert(incidentCategories)
          .values({ tenantId: auth.tenant.id, code: input.code, name: input.name, position: last + 1, active: true, clinical: true })
          .returning(categoryFields);
        await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'incident_category_created', 'incident_category', created.id, {
          code: created.code,
          name: created.name,
          position: created.position,
        }, ip);
        return { ...created, incidents: 0 };
      })
      .catch((error: unknown) => {
        if (pgErrorCode(error) === '23505') throw new ConflictException({ code: 'code_taken', field: 'code' });
        throw error;
      });
  }

  /**
   * Renames it, or switches it off or on, given its revision (409
   * `stale_category`). 404 for one that is not this client's. The last
   * category in use cannot be switched off (400 `last_category`): a report
   * needs one.
   */
  update(auth: AuthContext, id: string, input: { name?: Localized; active?: boolean; revision: number }, ip: string | null) {
    if (input.name && !fitsLanguages(input.name, auth.tenant)) throw new BadRequestException({ code: 'unsupported_language', field: 'name' });
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('incident_categories:' || ${auth.tenant.id}))`);
      const [existing] = await tx.select(categoryFields).from(incidentCategories).where(eq(incidentCategories.id, id)).for('update');
      if (!existing) throw new NotFoundException();
      if (existing.revision !== input.revision) throw new ConflictException({ code: 'stale_category' });
      const changes: { name?: Localized; active?: boolean } = {};
      if (input.name && !sameText(input.name, existing.name)) changes.name = input.name;
      if (input.active !== undefined && input.active !== existing.active) changes.active = input.active;
      if (changes.name) await this.assertNameFree(tx, changes.name, id);
      if (changes.active === false) {
        const [{ inUse }] = await tx.select({ inUse: count() }).from(incidentCategories).where(eq(incidentCategories.active, true));
        if (inUse <= 1) throw new BadRequestException({ code: 'last_category' });
      }
      if (Object.keys(changes).length > 0) {
        await tx
          .update(incidentCategories)
          .set({ ...changes, revision: existing.revision + 1 })
          .where(eq(incidentCategories.id, id));
        await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'incident_category_updated', 'incident_category', id, changes, ip);
      }
      return (await this.rows(tx)).find((r) => r.id === id)!;
    });
  }

  /**
   * Puts the whole list in this order: every category of the client, each
   * once, switched-off ones included. 409 `list_changed` when the ids are
   * not exactly the list as it is now (one was added meanwhile, or one is
   * not this client's). Audited with the codes in their new order.
   */
  reorder(auth: AuthContext, ids: string[], ip: string | null) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('incident_categories:' || ${auth.tenant.id}))`);
      const current = await tx.select(categoryFields).from(incidentCategories).for('update');
      const byId = new Map(current.map((c) => [c.id, c]));
      if (ids.length !== current.length || ids.some((id) => !byId.has(id))) throw new ConflictException({ code: 'list_changed' });
      let moved = 0;
      for (const [index, id] of ids.entries()) {
        const c = byId.get(id)!;
        if (c.position === index + 1) continue;
        moved += 1;
        await tx
          .update(incidentCategories)
          .set({ position: index + 1, revision: c.revision + 1 })
          .where(eq(incidentCategories.id, id));
      }
      if (moved > 0) {
        await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'incident_categories_reordered', 'tenant', auth.tenant.id, {
          order: ids.map((id) => byId.get(id)!.code),
        }, ip);
      }
      return { items: await this.rows(tx) };
    });
  }
}
