import { Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { and, asc, count, eq, gte, inArray, ne } from 'drizzle-orm';
import { monthOf, readClientAi, usageOf } from '../ai/client-ai.js';
import { WARNING_SHARE } from '../ai/features.js';
import type { Database } from '../database/client.js';
import { DATABASE } from '../database/database.constants.js';
import { aiSuggestions, tenants } from '../database/schema.js';
import { TenantDb } from '../database/tenant-db.service.js';
import { kindOf } from '../exports/export-worker.service.js';
import { IncidentAiSources } from '../incidents/ai-sources.service.js';
import { AUTOMATIC_KINDS, type SuggestionTrigger } from './kinds.js';
import { InsightSettingsService } from './settings.service.js';
import { SuggestionsService } from './suggestions.service.js';

export const INSIGHTS_CHECK_EVERY_MS = 5 * 60_000;
/** Reports taken up in one pass per client, so that one client never holds up the rest. */
export const REPORTS_PER_PASS = 20;
/**
 * Automatic runs per client in an hour, whatever the channel the reports
 * came by, so that a flood through the public form cannot use up the
 * month's allowance (security review 21, L2).
 */
export const AUTOMATIC_PER_HOUR = 40;
/** How far back "on arrival" and the daily run look. */
const ARRIVAL_LOOKBACK_MS = 86_400_000;
const DAILY_LOOKBACK_MS = 2 * 86_400_000;

export type InsightsCheckResult = { clients: number; made: number; failed: number; skipped: number };

/**
 * The triage suggestions that run on their own (docs/specs/ai-insights.md,
 * decision 3), for each client that opted in:
 *
 * - **on arrival:** once, quietly, for each report that arrived since the
 *   client switched it on, still waiting for triage;
 * - **daily:** once a day, over the reports of the last two days still
 *   waiting for triage.
 *
 * Each report is taken up once per kind, whatever the process: its
 * suggestion's row is the claim. A report is read exactly as any other,
 * named or anonymous. None that needs a medical decision is read unless
 * the client has the medical option. Nothing is sent to anyone: the
 * suggestions wait in the incident's panel. These runs stop first when
 * the month's allowance is nearly used (80%), so that what people ask for
 * remains.
 *
 * Started by `main.ts` only; tests call `run()` with the clients they made.
 */
@Injectable()
export class InsightsCheck implements OnModuleDestroy {
  private readonly logger = new Logger(InsightsCheck.name);
  private timer?: NodeJS.Timeout;
  private current?: Promise<unknown>;
  private stopped = true;

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly tenantDb: TenantDb,
    private readonly settings: InsightSettingsService,
    private readonly suggestions: SuggestionsService,
    private readonly incidents: IncidentAiSources,
  ) {}

  start(everyMs = INSIGHTS_CHECK_EVERY_MS) {
    if (!this.stopped) return;
    this.stopped = false;
    const next = (delay: number) => {
      this.timer = setTimeout(() => {
        this.current = this.run()
          .catch((error: unknown) => this.logger.error(`Insights check failed: ${kindOf(error)}`))
          .finally(() => {
            this.current = undefined;
            if (!this.stopped) next(everyMs);
          });
      }, delay);
    };
    next(Math.min(everyMs, 5_000));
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

  /** One pass over every active client, or only these (for tests). */
  async run(now = new Date(), only?: string[]): Promise<InsightsCheckResult> {
    const result: InsightsCheckResult = { clients: 0, made: 0, failed: 0, skipped: 0 };
    const clients = await this.db
      .select({ id: tenants.id, timeZone: tenants.timeZone, defaultLocale: tenants.defaultLocale })
      .from(tenants)
      .where(and(eq(tenants.status, 'active'), only ? inArray(tenants.id, only) : undefined))
      .orderBy(asc(tenants.id));
    for (const client of clients) {
      if (this.stopped && this.current) break;
      try {
        const done = await this.checkClient(client, now);
        result.clients += 1;
        result.made += done.made;
        result.failed += done.failed;
        result.skipped += done.skipped;
      } catch (error) {
        this.logger.error(`Insights check failed for client ${client.id}: ${kindOf(error)}`);
      }
    }
    return result;
  }

  private async checkClient(client: { id: string; timeZone: string; defaultLocale: string }, now: Date) {
    const done = { made: 0, failed: 0, skipped: 0 };
    const plan = await this.tenantDb.withTenant(client.id, async (tx) => {
      const state = await this.settings.state(tx, client.id);
      if (!state.active || state.runs === 'on_request') return null;
      const kinds = AUTOMATIC_KINDS.filter((k) => state.kinds[k]);
      if (kinds.length === 0) return null;
      let trigger: Exclude<SuggestionTrigger, 'request'>;
      let since: Date;
      if (state.runs === 'on_arrival') {
        trigger = 'arrival';
        since = new Date(Math.max(state.runsSince?.getTime() ?? now.getTime(), now.getTime() - ARRIVAL_LOOKBACK_MS));
      } else {
        trigger = 'daily';
        const today = InsightSettingsService.today(client.timeZone);
        if (state.dailyRunOn === today || !(await this.settings.claimDay(tx, client.id, today))) return null;
        since = new Date(now.getTime() - DAILY_LOOKBACK_MS);
      }
      const reports = await this.incidents.waitingForTriage(tx, since, REPORTS_PER_PASS);
      return { trigger, kinds, reports: reports.map((r) => r.id) };
    });
    if (!plan) return done;
    for (const id of plan.reports) {
      for (const kind of plan.kinds) {
        if ((await this.nearlyUsedUp(client)) || (await this.hourFull(client.id, now))) return done;
        const outcome = await this.suggestions.runAutomatic(client, id, kind, plan.trigger);
        if (outcome === 'made') done.made += 1;
        else if (outcome === 'failed') done.failed += 1;
        else done.skipped += 1;
      }
    }
    return done;
  }

  /** The client's automatic runs of the last hour, at the cap. */
  private hourFull(tenantId: string, now: Date) {
    return this.tenantDb.withTenant(tenantId, async (tx) => {
      const [{ runs }] = await tx
        .select({ runs: count() })
        .from(aiSuggestions)
        .where(and(ne(aiSuggestions.trigger, 'request'), gte(aiSuggestions.createdAt, new Date(now.getTime() - 3_600_000))));
      return runs >= AUTOMATIC_PER_HOUR;
    });
  }

  /** At 80% of the month's allowance, what runs on its own stops. */
  private nearlyUsedUp(client: { id: string; timeZone: string }) {
    return this.tenantDb.withTenant(client.id, async (tx) => {
      const ai = await readClientAi(tx, client.id);
      const allowance = ai.allowances.insights;
      if (allowance === null) return false;
      const usage = await usageOf(tx, client.id, monthOf(new Date(), client.timeZone));
      return usage.byFeature.insights.used >= Math.floor(allowance * WARNING_SHARE);
    });
  }
}
