import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, count, eq, inArray, sql, type SQL } from 'drizzle-orm';
import type { Transaction } from '../database/client.js';
import { inventoryComponents, inventoryCrypto, users } from '../database/schema.js';
import { TenantDb } from '../database/tenant-db.service.js';
import type { AuthContext } from '../identity/auth.service.js';
import { ProvisioningService } from '../identity/provisioning.service.js';
import { fitsLanguages, type Localized } from '../i18n/locales.js';
import { dayOf, shiftDay } from '../i18n/time-zones.js';
import { nextReference } from '../incidents/reference.js';
import type { ComponentCreateInput, ComponentUpdateInput, CryptoCreateInput, CryptoUpdateInput } from './input.js';

type Component = typeof inventoryComponents.$inferSelect;
type Crypto = typeof inventoryCrypto.$inferSelect;
type Names = Map<string, { id: string; name: Localized }>;

const PAGE = 20;
/** How far ahead an end date counts as coming up, on the list and for the reminder (decision 3). */
export const ENDING_WITHIN_DAYS = 30;

const escapeLike = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/**
 * The PCI inventory (docs/specs/pci-inventory.md): the system components in
 * scope (12.5.1), and the keys and certificates (12.3.3, 4.2.1.1, 3.6,
 * 3.7), never deleted, retired with a reason. Read with `inventory.view`,
 * kept with `inventory.manage`, both for the whole organization (checked by
 * the controller). Another client's item is 404. Every change is audited in
 * its transaction. No key material is ever taken or returned (decision 5).
 */
@Injectable()
export class InventoryService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly provisioning: ProvisioningService,
  ) {}

  private assertText(auth: AuthContext, required: (Localized | undefined)[], optional: (Localized | null | undefined)[]) {
    if (required.some((t) => t !== undefined && !fitsLanguages(t, auth.tenant)) || optional.some((t) => t && !fitsLanguages(t, auth.tenant, { required: false }))) {
      throw new BadRequestException({ code: 'language_mismatch' });
    }
  }

  /** An owner is active staff of this client: never an external reviewer (400 `unknown_person`). */
  private async assertOwner(tx: Transaction, ownerId: string) {
    const [found] = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, ownerId), eq(users.status, 'active'), eq(users.kind, 'staff')));
    if (!found) throw new BadRequestException({ code: 'unknown_person' });
  }

  /** A component a key or certificate serves: this client's, in use (400 `unknown_component`, `component_retired`). */
  private async assertComponent(tx: Transaction, componentId: string) {
    const [found] = await tx.select({ active: inventoryComponents.active }).from(inventoryComponents).where(eq(inventoryComponents.id, componentId));
    if (!found) throw new BadRequestException({ code: 'unknown_component' });
    if (!found.active) throw new BadRequestException({ code: 'component_retired' });
  }

  private async names(tx: Transaction, ids: (string | null)[]): Promise<Names> {
    const wanted = [...new Set(ids.filter((i): i is string => !!i))];
    if (wanted.length === 0) return new Map();
    const rows = await tx.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, wanted));
    return new Map(rows.map((r) => [r.id, r]));
  }

  private person = (names: Names, id: string) => names.get(id) ?? { id, name: null };

  // System components.

  private componentSummary(r: Component, names: Names) {
    return {
      id: r.id,
      reference: r.reference,
      name: r.name,
      kind: r.kind,
      scope: r.scope,
      location: r.location,
      owner: this.person(names, r.ownerId),
      active: r.active,
      revision: r.revision,
    };
  }

  listComponents(auth: AuthContext, query: { status?: string; kind?: string; scope?: string; q?: string; page: number }) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const like = query.q ? escapeLike(query.q) : null;
      const where = and(
        query.status ? eq(inventoryComponents.active, query.status === 'active') : undefined,
        query.kind ? eq(inventoryComponents.kind, query.kind) : undefined,
        query.scope ? eq(inventoryComponents.scope, query.scope) : undefined,
        like
          ? sql`(${inventoryComponents.reference} ilike ${like} or ${inventoryComponents.location} ilike ${like} or exists (select from jsonb_each_text(${inventoryComponents.name}) t where t.value ilike ${like}))`
          : undefined,
      ) as SQL | undefined;
      const [{ total }] = await tx.select({ total: count() }).from(inventoryComponents).where(where);
      const rows = await tx
        .select()
        .from(inventoryComponents)
        .where(where)
        .orderBy(asc(inventoryComponents.reference))
        .limit(PAGE)
        .offset((query.page - 1) * PAGE);
      const names = await this.names(tx, rows.map((r) => r.ownerId));
      return { items: rows.map((r) => this.componentSummary(r, names)), total, page: query.page, pageSize: PAGE };
    });
  }

  getComponent(auth: AuthContext, id: string) {
    return this.tenantDb.withTenant(auth.tenant.id, (tx) => this.componentView(tx, auth, id));
  }

  private async component(tx: Transaction, id: string, lock = false) {
    const query = tx.select().from(inventoryComponents).where(eq(inventoryComponents.id, id));
    const [row] = lock ? await query.for('update') : await query;
    if (!row) throw new NotFoundException();
    return row;
  }

  private async componentView(tx: Transaction, auth: AuthContext, id: string) {
    const row = await this.component(tx, id);
    const today = dayOf(new Date(), auth.tenant.timeZone);
    const keys = await tx.select().from(inventoryCrypto).where(eq(inventoryCrypto.componentId, id)).orderBy(asc(inventoryCrypto.reference));
    const names = await this.names(tx, [row.ownerId, ...keys.map((k) => k.ownerId)]);
    return {
      ...this.componentSummary(row, names),
      purpose: row.purpose,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      retiredAt: row.retiredAt,
      retiredReason: row.retiredReason,
      keys: keys.map((k) => this.cryptoSummary(k, names, today, null)),
    };
  }

  createComponent(auth: AuthContext, input: ComponentCreateInput) {
    this.assertText(auth, [input.name], [input.purpose]);
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      await this.assertOwner(tx, input.ownerId);
      const today = dayOf(new Date(), auth.tenant.timeZone);
      const reference = await nextReference(tx, auth.tenant.id, 'SYS', Number(today.slice(0, 4)));
      const [made] = await tx
        .insert(inventoryComponents)
        .values({
          tenantId: auth.tenant.id,
          reference,
          name: input.name,
          purpose: input.purpose ?? null,
          kind: input.kind,
          scope: input.scope,
          location: input.location,
          ownerId: input.ownerId,
          createdBy: auth.user.id,
        })
        .returning({ id: inventoryComponents.id });
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'inventory_component_created', 'inventory_component', made.id, {
        reference,
        kind: input.kind,
        scope: input.scope,
        ownerId: input.ownerId,
      });
      return this.componentView(tx, auth, made.id);
    });
  }

  /** A component or key to change: at its revision (409 `stale_item`), in use (409 `item_retired`). */
  private changeable<T extends { revision: number; active: boolean }>(row: T, revision: number) {
    if (row.revision !== revision) throw new ConflictException({ code: 'stale_item' });
    if (!row.active) throw new ConflictException({ code: 'item_retired' });
    return row;
  }

  updateComponent(auth: AuthContext, id: string, input: ComponentUpdateInput) {
    this.assertText(auth, [input.name], [input.purpose]);
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const row = this.changeable(await this.component(tx, id, true), input.revision);
      if (input.ownerId !== undefined && input.ownerId !== row.ownerId) await this.assertOwner(tx, input.ownerId);
      const set: Partial<typeof inventoryComponents.$inferInsert> = {};
      const changed: string[] = [];
      for (const key of ['name', 'purpose', 'kind', 'scope', 'location', 'ownerId'] as const) {
        if (input[key] !== undefined && JSON.stringify(input[key]) !== JSON.stringify(row[key])) {
          (set as Record<string, unknown>)[key] = input[key];
          changed.push(key);
        }
      }
      if (changed.length === 0) return this.componentView(tx, auth, id);
      await tx.update(inventoryComponents).set({ ...set, revision: row.revision + 1, updatedAt: new Date() }).where(eq(inventoryComponents.id, id));
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'inventory_component_updated', 'inventory_component', id, {
        changed,
        ...(set.kind && { kind: { from: row.kind, to: set.kind } }),
        ...(set.scope && { scope: { from: row.scope, to: set.scope } }),
        ...(set.ownerId && { ownerId: { from: row.ownerId, to: set.ownerId } }),
      });
      return this.componentView(tx, auth, id);
    });
  }

  /** Retires a component (decision 2): kept as history; the keys that served it keep the link. */
  retireComponent(auth: AuthContext, id: string, input: { reason: Localized; revision: number }) {
    this.assertText(auth, [input.reason], []);
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const row = this.changeable(await this.component(tx, id, true), input.revision);
      const now = new Date();
      await tx
        .update(inventoryComponents)
        .set({ active: false, retiredAt: now, retiredReason: input.reason, revision: row.revision + 1, updatedAt: now })
        .where(eq(inventoryComponents.id, id));
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'inventory_component_retired', 'inventory_component', id, { reason: input.reason });
      return this.componentView(tx, auth, id);
    });
  }

  // Keys and certificates.

  /** `expired` from the end date, `expiring` within 30 days of it, while in use. */
  private stateOf(r: Crypto, today: string) {
    if (!r.active || !r.endsOn) return null;
    if (r.endsOn <= today) return 'expired' as const;
    if (r.endsOn <= shiftDay(today, ENDING_WITHIN_DAYS)) return 'expiring' as const;
    return null;
  }

  private cryptoSummary(r: Crypto, names: Names, today: string, component: { id: string; reference: string; name: Localized } | null) {
    return {
      id: r.id,
      reference: r.reference,
      name: r.name,
      kind: r.kind,
      algorithm: r.algorithm,
      issuer: r.issuer,
      componentId: r.componentId,
      ...(component !== null && { component }),
      owner: this.person(names, r.ownerId),
      endsOn: r.endsOn,
      state: this.stateOf(r, today),
      active: r.active,
      revision: r.revision,
    };
  }

  private async components(tx: Transaction, ids: (string | null)[]) {
    const wanted = [...new Set(ids.filter((i): i is string => !!i))];
    if (wanted.length === 0) return new Map<string, { id: string; reference: string; name: Localized }>();
    const rows = await tx
      .select({ id: inventoryComponents.id, reference: inventoryComponents.reference, name: inventoryComponents.name })
      .from(inventoryComponents)
      .where(inArray(inventoryComponents.id, wanted));
    return new Map(rows.map((r) => [r.id, r]));
  }

  listCrypto(auth: AuthContext, query: { status?: string; kind?: string; state?: string; componentId?: string; q?: string; page: number }) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const today = dayOf(new Date(), auth.tenant.timeZone);
      const like = query.q ? escapeLike(query.q) : null;
      const where = and(
        query.status ? eq(inventoryCrypto.active, query.status === 'active') : undefined,
        query.kind ? eq(inventoryCrypto.kind, query.kind) : undefined,
        query.componentId ? eq(inventoryCrypto.componentId, query.componentId) : undefined,
        query.state === 'expired' ? and(eq(inventoryCrypto.active, true), sql`${inventoryCrypto.endsOn} <= ${today}::date`) : undefined,
        query.state === 'expiring'
          ? and(eq(inventoryCrypto.active, true), sql`${inventoryCrypto.endsOn} > ${today}::date and ${inventoryCrypto.endsOn} <= ${shiftDay(today, ENDING_WITHIN_DAYS)}::date`)
          : undefined,
        like
          ? sql`(${inventoryCrypto.reference} ilike ${like} or ${inventoryCrypto.algorithm} ilike ${like} or ${inventoryCrypto.issuer} ilike ${like} or exists (select from jsonb_each_text(${inventoryCrypto.name}) t where t.value ilike ${like}))`
          : undefined,
      ) as SQL | undefined;
      const [{ total }] = await tx.select({ total: count() }).from(inventoryCrypto).where(where);
      const rows = await tx
        .select()
        .from(inventoryCrypto)
        .where(where)
        .orderBy(sql`${inventoryCrypto.endsOn} asc nulls last`, asc(inventoryCrypto.reference))
        .limit(PAGE)
        .offset((query.page - 1) * PAGE);
      const names = await this.names(tx, rows.map((r) => r.ownerId));
      const served = await this.components(tx, rows.map((r) => r.componentId));
      return {
        items: rows.map((r) => this.cryptoSummary(r, names, today, r.componentId ? (served.get(r.componentId) ?? null) : null)),
        total,
        page: query.page,
        pageSize: PAGE,
      };
    });
  }

  getCrypto(auth: AuthContext, id: string) {
    return this.tenantDb.withTenant(auth.tenant.id, (tx) => this.cryptoView(tx, auth, id));
  }

  private async crypto(tx: Transaction, id: string, lock = false) {
    const query = tx.select().from(inventoryCrypto).where(eq(inventoryCrypto.id, id));
    const [row] = lock ? await query.for('update') : await query;
    if (!row) throw new NotFoundException();
    return row;
  }

  private async cryptoView(tx: Transaction, auth: AuthContext, id: string) {
    const row = await this.crypto(tx, id);
    const today = dayOf(new Date(), auth.tenant.timeZone);
    const names = await this.names(tx, [row.ownerId]);
    const served = await this.components(tx, [row.componentId]);
    return {
      ...this.cryptoSummary(row, names, today, row.componentId ? (served.get(row.componentId) ?? null) : null),
      purpose: row.purpose,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      retiredAt: row.retiredAt,
      retiredReason: row.retiredReason,
    };
  }

  createCrypto(auth: AuthContext, input: CryptoCreateInput) {
    this.assertText(auth, [input.name], [input.purpose]);
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      await this.assertOwner(tx, input.ownerId);
      if (input.componentId) await this.assertComponent(tx, input.componentId);
      const today = dayOf(new Date(), auth.tenant.timeZone);
      const reference = await nextReference(tx, auth.tenant.id, 'KEY', Number(today.slice(0, 4)));
      const [made] = await tx
        .insert(inventoryCrypto)
        .values({
          tenantId: auth.tenant.id,
          reference,
          name: input.name,
          purpose: input.purpose ?? null,
          kind: input.kind,
          algorithm: input.algorithm,
          issuer: input.issuer,
          componentId: input.componentId,
          ownerId: input.ownerId,
          endsOn: input.endsOn,
          createdBy: auth.user.id,
        })
        .returning({ id: inventoryCrypto.id });
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'inventory_crypto_created', 'inventory_crypto', made.id, {
        reference,
        kind: input.kind,
        algorithm: input.algorithm,
        ownerId: input.ownerId,
        ...(input.componentId && { componentId: input.componentId }),
        ...(input.endsOn && { endsOn: input.endsOn }),
      });
      return this.cryptoView(tx, auth, made.id);
    });
  }

  updateCrypto(auth: AuthContext, id: string, input: CryptoUpdateInput) {
    this.assertText(auth, [input.name], [input.purpose]);
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const row = this.changeable(await this.crypto(tx, id, true), input.revision);
      if (input.ownerId !== undefined && input.ownerId !== row.ownerId) await this.assertOwner(tx, input.ownerId);
      if (input.componentId && input.componentId !== row.componentId) await this.assertComponent(tx, input.componentId);
      const set: Partial<typeof inventoryCrypto.$inferInsert> = {};
      const changed: string[] = [];
      for (const key of ['name', 'purpose', 'algorithm', 'issuer', 'componentId', 'ownerId', 'endsOn'] as const) {
        if (input[key] !== undefined && JSON.stringify(input[key]) !== JSON.stringify(row[key])) {
          (set as Record<string, unknown>)[key] = input[key];
          changed.push(key);
        }
      }
      if (changed.length === 0) return this.cryptoView(tx, auth, id);
      await tx.update(inventoryCrypto).set({ ...set, revision: row.revision + 1, updatedAt: new Date() }).where(eq(inventoryCrypto.id, id));
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'inventory_crypto_updated', 'inventory_crypto', id, {
        changed,
        ...(set.algorithm !== undefined && { algorithm: { from: row.algorithm, to: set.algorithm } }),
        ...(set.ownerId !== undefined && { ownerId: { from: row.ownerId, to: set.ownerId } }),
        ...(set.componentId !== undefined && { componentId: { from: row.componentId, to: set.componentId } }),
        ...(set.endsOn !== undefined && { endsOn: { from: row.endsOn, to: set.endsOn } }),
      });
      return this.cryptoView(tx, auth, id);
    });
  }

  /** Retires a key or certificate (replaced, revoked, destroyed; decision 2): no more reminders. */
  retireCrypto(auth: AuthContext, id: string, input: { reason: Localized; revision: number }) {
    this.assertText(auth, [input.reason], []);
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const row = this.changeable(await this.crypto(tx, id, true), input.revision);
      const now = new Date();
      await tx
        .update(inventoryCrypto)
        .set({ active: false, retiredAt: now, retiredReason: input.reason, revision: row.revision + 1, updatedAt: now })
        .where(eq(inventoryCrypto.id, id));
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'inventory_crypto_retired', 'inventory_crypto', id, { reason: input.reason });
      return this.cryptoView(tx, auth, id);
    });
  }
}
