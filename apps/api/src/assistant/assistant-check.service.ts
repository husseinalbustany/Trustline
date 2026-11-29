import { Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { asc, inArray } from 'drizzle-orm';
import type { Database } from '../database/client.js';
import { DATABASE } from '../database/database.constants.js';
import { tenants } from '../database/schema.js';
import { kindOf } from '../exports/export-worker.service.js';
import { AssistantService } from './assistant.service.js';

export const ASSISTANT_CHECK_EVERY_MS = 60 * 60_000;

/**
 * Removes the chat assistant's conversations past each client's retention
 * period, every hour, for every client whose data is held, whatever its
 * status: client by client, one that fails named by the kind of failure
 * only. Started by `main.ts` only; tests call `run()`.
 */
@Injectable()
export class AssistantCheck implements OnModuleDestroy {
  private readonly logger = new Logger(AssistantCheck.name);
  private timer?: NodeJS.Timeout;
  private current?: Promise<unknown>;
  private stopped = true;

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly assistant: AssistantService,
  ) {}

  start(everyMs = ASSISTANT_CHECK_EVERY_MS) {
    if (!this.stopped) return;
    this.stopped = false;
    const next = (delay: number) => {
      this.timer = setTimeout(() => {
        this.current = this.run()
          .catch((error: unknown) => this.logger.error(`Assistant check failed: ${kindOf(error)}`))
          .finally(() => {
            this.current = undefined;
            if (!this.stopped) next(everyMs);
          });
      }, delay);
    };
    next(Math.min(everyMs, 10_000));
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

  async run(now = new Date(), only?: string[]) {
    const clients = await this.db
      .select({ id: tenants.id })
      .from(tenants)
      .where(only ? inArray(tenants.id, only) : undefined)
      .orderBy(asc(tenants.id));
    let removed = 0;
    for (const client of clients) {
      try {
        removed += await this.assistant.removeOld(client.id, now);
      } catch (error) {
        this.logger.error(`Removing old assistant conversations failed for client ${client.id}: ${kindOf(error)}`);
      }
    }
    return removed;
  }
}
