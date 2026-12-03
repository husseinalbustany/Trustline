import { Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { Database, Transaction } from '../database/client.js';
import { databaseFailure } from '../database/database-error.filter.js';
import { DATABASE } from '../database/database.constants.js';
import { notifications, providerReminders, providers, tenants, users } from '../database/schema.js';
import { TenantDb } from '../database/tenant-db.service.js';
import { MailQueue } from '../email/mail-queue.service.js';
import { AccessService } from '../identity/access.service.js';
import { dayOf, shiftDay } from '../i18n/time-zones.js';
import { EntitlementsService } from '../subscriptions/entitlements.service.js';
import { DUE_WITHIN_DAYS } from './providers.service.js';

export const PROVIDER_CHECK_EVERY_MS = 60 * 60 * 1000;
const BATCH = 200;

type Kind = 'aoc_expiring' | 'aoc_expired' | 'review_due' | 'review_overdue';
const NOTIFICATION: Record<Kind, 'provider_aoc_expiring' | 'provider_aoc_expired' | 'provider_review_due' | 'provider_review_overdue'> = {
  aoc_expiring: 'provider_aoc_expiring',
  aoc_expired: 'provider_aoc_expired',
  review_due: 'provider_review_due',
  review_overdue: 'provider_review_overdue',
};

const kindOf = (error: unknown) => {
  if (!(error instanceof Error)) return 'unknown error';
  const code = databaseFailure(error)?.code;
  return code ? `${error.name} (${code})` : error.name;
};

/**
 * The providers' reminders (docs/specs/third-party-providers.md, decision
 * 6): an AOC expiring within 30 days, and expired (on its day); a yearly
 * review due within 30 days, and overdue (the day after). To the
 * provider's owner and those who manage providers for the whole
 * organization, each once per provider and date (`provider_reminders`), so
 * a new AOC or a review gives new reminders. Ended providers get none.
 * Only for clients with the module. Started by `main.ts`; tests call
 * `run()` with a moment and their own clients.
 */
@Injectable()
export class ProviderCheck implements OnModuleDestroy {
  private readonly logger = new Logger(ProviderCheck.name);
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

  start(everyMs = PROVIDER_CHECK_EVERY_MS) {
    if (!this.stopped) return;
    this.stopped = false;
    const next = (delay: number) => {
      this.timer = setTimeout(() => {
        this.current = this.run(new Date())
          .catch((error: unknown) => this.logger.error(`Provider check failed: ${kindOf(error)}`))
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
        this.logger.error(`Provider check failed for client ${client.id}: ${kindOf(error)}`);
      }
    }
    if (notified + failed > 0) this.logger.log(`Provider check: ${notified} notifications written, ${failed} of ${clients.length} clients failed`);
    return { clients: clients.length, notified, failed };
  }

  private checkClient(client: { id: string; timeZone: string }, now: Date) {
    return this.tenantDb.withTenant(client.id, async (tx) => {
      if (!(await this.entitlements.mayUse(tx, client.id, 'providers'))) return 0;
      const today = dayOf(now, client.timeZone);
      const soon = shiftDay(today, DUE_WITHIN_DAYS);
      const due: Record<Kind, ReturnType<typeof sql>> = {
        aoc_expired: sql`${providers.aocExpiresOn} <= ${today}::date`,
        aoc_expiring: sql`${providers.aocExpiresOn} > ${today}::date and ${providers.aocExpiresOn} <= ${soon}::date`,
        review_overdue: sql`${providers.nextReviewOn} < ${today}::date`,
        review_due: sql`${providers.nextReviewOn} >= ${today}::date and ${providers.nextReviewOn} <= ${soon}::date`,
      };
      let keepers: string[] | null = null;
      let notified = 0;
      for (const kind of Object.keys(due) as Kind[]) {
        const about = kind.startsWith('aoc') ? providers.aocExpiresOn : providers.nextReviewOn;
        const rows = await tx
          .select({ id: providers.id, reference: providers.reference, ownerId: providers.ownerId, about })
          .from(providers)
          .where(
            and(
              sql`${providers.status} <> 'ended'`,
              due[kind],
              sql`not exists (select from ${providerReminders} r where r.provider_id = ${providers.id} and r.kind = ${kind} and r.about = ${about})`,
            ),
          )
          .orderBy(asc(providers.reference))
          .limit(BATCH);
        for (const p of rows) {
          const day = p.about as string;
          const [claimed] = await tx
            .insert(providerReminders)
            .values({ tenantId: client.id, kind, providerId: p.id, about: day })
            .onConflictDoNothing()
            .returning({ providerId: providerReminders.providerId });
          if (!claimed) continue;
          keepers ??= [...(await this.access.holders(tx, ['providers.manage'], [null])).of('providers.manage', [null])];
          notified += await this.tell(tx, client.id, [p.ownerId, ...keepers], NOTIFICATION[kind], { providerId: p.id, reference: p.reference, day });
        }
      }
      return notified;
    });
  }

  /** In-app, and by email as its kind says (channels.ts); to the active staff among these. */
  private async tell(tx: Transaction, tenantId: string, to: string[], kind: (typeof NOTIFICATION)[Kind], data: { providerId: string; reference: string; day: string }) {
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
