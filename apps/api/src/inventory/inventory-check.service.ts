import { Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { and, asc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import type { Database, Transaction } from '../database/client.js';
import { databaseFailure } from '../database/database-error.filter.js';
import { DATABASE } from '../database/database.constants.js';
import { inventoryCrypto, inventoryCryptoReminders, notifications, tenants, users } from '../database/schema.js';
import { TenantDb } from '../database/tenant-db.service.js';
import { MailQueue } from '../email/mail-queue.service.js';
import { AccessService } from '../identity/access.service.js';
import { dayOf, shiftDay } from '../i18n/time-zones.js';
import { EntitlementsService } from '../subscriptions/entitlements.service.js';
import { ENDING_WITHIN_DAYS } from './inventory.service.js';

export const INVENTORY_CHECK_EVERY_MS = 60 * 60 * 1000;
const BATCH = 200;

type Kind = 'expiring' | 'expired';
const NOTIFICATION: Record<Kind, 'inventory_crypto_expiring' | 'inventory_crypto_expired'> = {
  expiring: 'inventory_crypto_expiring',
  expired: 'inventory_crypto_expired',
};

const kindOf = (error: unknown) => {
  if (!(error instanceof Error)) return 'unknown error';
  const code = databaseFailure(error)?.code;
  return code ? `${error.name} (${code})` : error.name;
};

/**
 * The PCI inventory's reminders (docs/specs/pci-inventory.md, decision 3),
 * for keys and certificates in use, each once per item and end date
 * (`inventory_crypto_reminders`; a new end date gives new reminders):
 *
 * - `expiring`: the end date within 30 days;
 * - `expired`: from the end date.
 *
 * To the owner and those who keep the inventory, in Trustline and by
 * email (quality review 10, item 5; channels.ts). Only for clients with the module. Started by `main.ts`; tests
 * call `run()` with a moment and their own clients.
 */
@Injectable()
export class InventoryCheck implements OnModuleDestroy {
  private readonly logger = new Logger(InventoryCheck.name);
  private timer?: NodeJS.Timeout;
  private current?: Promise<unknown>;
  private stopped = true;

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly tenantDb: TenantDb,
    private readonly entitlements: EntitlementsService,
    private readonly access: AccessService,
    private readonly mail: MailQueue,
  ) {}

  start(everyMs = INVENTORY_CHECK_EVERY_MS) {
    if (!this.stopped) return;
    this.stopped = false;
    const next = (delay: number) => {
      this.timer = setTimeout(() => {
        this.current = this.run(new Date())
          .catch((error: unknown) => this.logger.error(`Inventory check failed: ${kindOf(error)}`))
          .finally(() => {
            this.current = undefined;
            if (!this.stopped) next(everyMs);
          });
      }, delay);
    };
    next(Math.min(everyMs, 1_000));
  }

  async stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    this.timer = undefined;
    await this.current;
  }

  async onModuleDestroy() {
    await this.stop();
  }

  /** One pass over every active client as of `now`; `only` narrows it, for tests. */
  async run(now = new Date(), only?: string[]) {
    const clients = await this.db.transaction((tx) =>
      tx
        .select({ id: tenants.id, timeZone: tenants.timeZone })
        .from(tenants)
        .where(and(eq(tenants.status, 'active'), only ? inArray(tenants.id, only) : undefined))
        .orderBy(asc(tenants.id)),
    );
    let notified = 0;
    let failed = 0;
    for (const client of clients) {
      if (this.stopped && this.current !== undefined) break;
      try {
        notified += await this.checkClient(client, now);
      } catch (error) {
        failed += 1;
        this.logger.error(`Inventory check failed for client ${client.id}: ${kindOf(error)}`);
      }
    }
    if (notified + failed > 0) this.logger.log(`Inventory check: ${notified} notifications written, ${failed} of ${clients.length} clients failed`);
    return { clients: clients.length, notified, failed };
  }

  private checkClient(client: { id: string; timeZone: string }, now: Date) {
    return this.tenantDb.withTenant(client.id, async (tx) => {
      if (!(await this.entitlements.mayUse(tx, client.id, 'inventory'))) return 0;
      const today = dayOf(now, client.timeZone);
      const soon = shiftDay(today, ENDING_WITHIN_DAYS);
      const when: Record<Kind, ReturnType<typeof sql>> = {
        expired: sql`${inventoryCrypto.endsOn} <= ${today}::date`,
        expiring: sql`${inventoryCrypto.endsOn} > ${today}::date and ${inventoryCrypto.endsOn} <= ${soon}::date`,
      };
      let keepers: string[] | null = null;
      let notified = 0;
      for (const kind of Object.keys(when) as Kind[]) {
        const rows = await tx
          .select({ id: inventoryCrypto.id, reference: inventoryCrypto.reference, kind: inventoryCrypto.kind, ownerId: inventoryCrypto.ownerId, endsOn: inventoryCrypto.endsOn })
          .from(inventoryCrypto)
          .where(
            and(
              eq(inventoryCrypto.active, true),
              isNotNull(inventoryCrypto.endsOn),
              when[kind],
              sql`not exists (select from ${inventoryCryptoReminders} r where r.crypto_id = ${inventoryCrypto.id} and r.kind = ${kind} and r.about = ${inventoryCrypto.endsOn})`,
            ),
          )
          .orderBy(asc(inventoryCrypto.endsOn), asc(inventoryCrypto.reference))
          .limit(BATCH);
        for (const k of rows) {
          const endsOn = k.endsOn as string;
          const [claimed] = await tx
            .insert(inventoryCryptoReminders)
            .values({ tenantId: client.id, kind, cryptoId: k.id, about: endsOn })
            .onConflictDoNothing()
            .returning({ cryptoId: inventoryCryptoReminders.cryptoId });
          if (!claimed) continue;
          keepers ??= [...(await this.access.holders(tx, ['inventory.manage'], [null])).of('inventory.manage', [null])];
          notified += await this.tell(tx, client.id, [k.ownerId, ...keepers], NOTIFICATION[kind], {
            cryptoId: k.id,
            reference: k.reference,
            cryptoKind: k.kind,
            endsOn,
          });
        }
      }
      return notified;
    });
  }

  /** In Trustline, and by email as its kind says (channels.ts); to the active staff among these. */
  private async tell(
    tx: Transaction,
    tenantId: string,
    to: string[],
    kind: (typeof NOTIFICATION)[Kind],
    data: { cryptoId: string; reference: string; cryptoKind: string; endsOn: string },
  ) {
    const wanted = [...new Set(to)];
    if (wanted.length === 0) return 0;
    const active = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(inArray(users.id, wanted), eq(users.status, 'active'), eq(users.kind, 'staff')));
    const rows = active.map((u) => ({ id: randomUUID(), tenantId, userId: u.id, kind, data: { ...data, serious: false } }));
    if (rows.length === 0) return 0;
    await tx.insert(notifications).values(rows);
    await this.mail.enqueue(tx, tenantId, rows);
    return rows.length;
  }
}
