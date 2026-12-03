import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { clientAiSchema } from '../ai/ai-input.js';
import {
  connectionColumns,
  microUsd,
  monthOf,
  readClientAi,
  usageOf,
  usd,
  whereOf,
  type ClientAi,
} from '../ai/client-ai.js';
import { AI_FEATURES, type AiFeature } from '../ai/features.js';
import type { Database, Transaction } from '../database/client.js';
import { PLATFORM_DATABASE } from '../database/database.constants.js';
import {
  aiAgreements,
  aiPlatformSettings,
  aiClientFeatures,
  aiClientSettings,
  aiProviderConnections,
  notifications,
  tenants,
  users,
} from '../database/schema.js';
import { line } from '../i18n/text.js';
import { MEDICAL_AGREEMENT } from '../insights/agreement.js';
import { outcomesOf, SUGGESTION_KINDS } from '../insights/kinds.js';
import { TenantDb } from '../database/tenant-db.service.js';
import { AccessService } from '../identity/access.service.js';
import { ProvisioningService } from '../identity/provisioning.service.js';
import { EntitlementsService } from '../subscriptions/entitlements.service.js';
import { ForModule } from '../subscriptions/module.decorator.js';
import {
  PlatformAuthGuard,
  type PlatformRequest,
} from './platform-auth.guard.js';
import { PlatformAuthService } from './platform-auth.service.js';

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const confirmSchema = z.strictObject({
  agreementId: z.uuid(),
  // Where Trustline keeps the signed addendum: a reference, never the file.
  confirmationReference: line(1, 300),
});

/** What is stored of a feature's choice, for the platform log. */
const choiceOf = (ai: ClientAi, feature: AiFeature) => {
  const choice = ai.features[feature];
  return choice ? { connectionId: choice.connection.id, model: choice.model, quickModel: choice.quickModel } : null;
};

/** What the client is told of a feature's choice: where it is processed, and the model. */
const seenChoiceOf = (ai: ClientAi, feature: AiFeature) => {
  const choice = ai.features[feature];
  return choice ? { ...whereOf(choice.connection), model: choice.model } : null;
};

/**
 * How a client is offered AI, for Trustline's staff (docs/specs/ai-
 * providers-and-allowances.md, "Per-client configuration"): AI offered or
 * not; for each feature the connection and model, or not offered; the
 * allowances where they differ from the plan's; whether the medical option
 * may be offered; and the client's own spending limit. With the month's
 * usage and cost.
 *
 * Every change is written to the platform audit log, and what the client
 * can see change (all but the spending limit) to the client's own, in the
 * same transaction. A change of the provider of any feature, or of whether
 * AI is offered, tells the client's administrators in the app.
 */
@Controller('platform/tenants/:id/ai')
@UseGuards(PlatformAuthGuard)
@ForModule('core')
export class PlatformTenantAiController {
  constructor(
    @Inject(PLATFORM_DATABASE) private readonly db: Database,
    private readonly auth: PlatformAuthService,
    private readonly tenantDb: TenantDb,
    private readonly provisioning: ProvisioningService,
    private readonly access: AccessService,
    private readonly entitlements: EntitlementsService,
  ) {}

  @Get()
  async get(@Param('id') id: string) {
    const tenant = await this.tenantOf(this.db, id);
    return this.view(this.db, tenant);
  }

  /**
   * Changes what is sent, leaving the rest. A feature set to null is no
   * longer offered. 400 `unknown_connection`, `connection_inactive` or
   * `unknown_model` (with the `feature`) for a choice that cannot serve.
   */
  @Patch()
  async update(@Param('id') id: string, @Body() body: unknown, @Req() req: PlatformRequest) {
    const parsed = clientAiSchema.safeParse(body);
    if (!parsed.success || Object.keys(parsed.data).length === 0) throw new BadRequestException();
    const input = parsed.data;
    const tenant = await this.tenantOf(this.db, id);
    const admin = req.platformAdmin;

    // The notice to the client's administrators is written as the
    // application, which alone may read who they are and write to them: its
    // transaction is opened around the platform's, so that neither commits
    // without the other being written.
    return this.tenantDb.withTenant(tenant.id, (appTx) =>
      this.db.transaction(async (tx) => {
        // One change at a time per client.
        await tx.insert(aiClientSettings).values({ tenantId: tenant.id }).onConflictDoNothing();
        await tx.select({ tenantId: aiClientSettings.tenantId }).from(aiClientSettings).where(eq(aiClientSettings.tenantId, tenant.id)).for('update');
        const before = await readClientAi(tx, tenant.id);
        // Not for a client whose profile has no medical option (industry profiles, decision 7).
        if (input.medicalOptionAllowed && !before.medicalOptionExists) throw new BadRequestException({ code: 'not_for_profile' });

        for (const feature of AI_FEATURES) {
          const choice = input.features?.[feature];
          if (!choice) continue;
          const [connection] = await tx.select(connectionColumns).from(aiProviderConnections).where(eq(aiProviderConnections.id, choice.connectionId));
          if (!connection) throw new BadRequestException({ code: 'unknown_connection', feature });
          if (!connection.active) throw new BadRequestException({ code: 'connection_inactive', feature });
          for (const model of [choice.model, choice.quickModel]) {
            if (model && !connection.models.some((m) => m.id === model)) {
              throw new BadRequestException({ code: 'unknown_model', feature, model });
            }
          }
        }

        await tx
          .update(aiClientSettings)
          .set({
            ...(input.offered !== undefined && { offered: input.offered }),
            ...(input.allowanceOverrides !== undefined && { allowanceOverrides: input.allowanceOverrides }),
            ...(input.medicalOptionAllowed !== undefined && { medicalOptionAllowed: input.medicalOptionAllowed }),
            ...(input.monthlySpendingLimitUsd !== undefined && {
              monthlySpendingLimitMicroUsd: microUsd(input.monthlySpendingLimitUsd),
            }),
            updatedAt: new Date(),
          })
          .where(eq(aiClientSettings.tenantId, tenant.id));
        const cleared = AI_FEATURES.filter((f) => input.features && Object.hasOwn(input.features, f) && input.features[f] === null);
        if (cleared.length > 0) {
          await tx.delete(aiClientFeatures).where(and(eq(aiClientFeatures.tenantId, tenant.id), inArray(aiClientFeatures.feature, cleared)));
        }
        for (const feature of AI_FEATURES) {
          const choice = input.features?.[feature];
          if (!choice) continue;
          const values = { connectionId: choice.connectionId, model: choice.model, quickModel: choice.quickModel, updatedAt: new Date() };
          await tx
            .insert(aiClientFeatures)
            .values({ tenantId: tenant.id, feature, ...values })
            .onConflictDoUpdate({ target: [aiClientFeatures.tenantId, aiClientFeatures.feature], set: values });
        }
        const after = await readClientAi(tx, tenant.id);

        // Trustline's log: every stored field that changed.
        const changes: Record<string, unknown> = {};
        const field = (key: string, from: unknown, to: unknown) => {
          if (!same(from, to)) changes[key] = { from, to };
        };
        field('offered', before.settings?.offered ?? false, after.settings?.offered ?? false);
        for (const feature of AI_FEATURES) field(`features.${feature}`, choiceOf(before, feature), choiceOf(after, feature));
        field('allowanceOverrides', before.settings?.allowanceOverrides ?? {}, after.settings?.allowanceOverrides ?? {});
        field('medicalOptionAllowed', before.settings?.medicalOptionAllowed ?? false, after.settings?.medicalOptionAllowed ?? false);
        field(
          'monthlySpendingLimitUsd',
          usd(before.settings?.monthlySpendingLimitMicroUsd ?? null),
          usd(after.settings?.monthlySpendingLimitMicroUsd ?? null),
        );
        if (Object.keys(changes).length === 0) return this.view(tx, tenant);
        await this.auth.audit(admin.id, 'ai_client_settings_updated', tenant.id, { changes }, tx);

        // The client's log: what it can see change. Not its spending limit,
        // which is Trustline's control of its own costs.
        const seen: Record<string, unknown> = {};
        const offered = { from: before.settings?.offered ?? false, to: after.settings?.offered ?? false };
        if (offered.from !== offered.to) seen.offered = offered;
        const features = Object.fromEntries(
          AI_FEATURES.filter((f) => !same(seenChoiceOf(before, f), seenChoiceOf(after, f))).map((f) => [
            f,
            { from: seenChoiceOf(before, f), to: seenChoiceOf(after, f) },
          ]),
        );
        if (Object.keys(features).length > 0) seen.features = features;
        const allowances = Object.fromEntries(
          AI_FEATURES.filter((f) => before.allowances[f] !== after.allowances[f]).map((f) => [
            f,
            { from: before.allowances[f], to: after.allowances[f] },
          ]),
        );
        if (Object.keys(allowances).length > 0) seen.allowances = allowances;
        if ((before.settings?.medicalOptionAllowed ?? false) !== (after.settings?.medicalOptionAllowed ?? false)) {
          seen.medicalOptionAllowed = { from: before.settings?.medicalOptionAllowed ?? false, to: after.settings?.medicalOptionAllowed ?? false };
        }
        if (Object.keys(seen).length > 0) {
          await this.provisioning.auditAiSettingsChange(tx, tenant.id, {
            ...seen,
            platformAdminId: admin.id,
            platformAdminName: admin.name,
          });
        }

        // A change of provider: a feature now served by another
        // connection, or by none, or by one where there was none; or AI
        // offered or withdrawn as a whole.
        const providerOf = (ai: ClientAi, f: AiFeature) => (ai.settings?.offered ? (ai.features[f]?.connection.id ?? null) : null);
        const moved = AI_FEATURES.filter((f) => providerOf(before, f) !== providerOf(after, f));
        if (moved.length > 0 && (await this.entitlements.mayUse(appTx, tenant.id, 'ai_assistant'))) {
          await this.tellAdministrators(appTx, tenant.id, moved);
        }
        return this.view(tx, tenant);
      }),
    );
  }

  /** To the holders of `settings.manage` for the whole organization. */
  /**
   * Trustline's staff confirm that the client's signed contract addendum
   * for the medical option is on file (docs/specs/ai-insights.md, decision
   * 5): the second of the two steps, without which the option does
   * nothing. Once per agreement, for the version in force only (409
   * `agreement_version_changed`, `agreement_already_confirmed`). In the
   * platform log and the client's own, together.
   */
  @Post('medical-agreement/confirm')
  @HttpCode(200)
  async confirmAgreement(@Param('id') id: string, @Body() body: unknown, @Req() req: PlatformRequest) {
    const parsed = confirmSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException();
    const { agreementId, confirmationReference } = parsed.data;
    const tenant = await this.tenantOf(this.db, id);
    const admin = req.platformAdmin;
    return this.tenantDb.withTenant(tenant.id, (appTx) =>
      this.db.transaction(async (tx) => {
        const [agreement] = await tx
          .select({ id: aiAgreements.id, version: aiAgreements.version, confirmedAt: aiAgreements.confirmedAt })
          .from(aiAgreements)
          .where(and(eq(aiAgreements.id, agreementId), eq(aiAgreements.tenantId, tenant.id)))
          .for('update');
        if (!agreement) throw new NotFoundException();
        // Not before a lawyer has reviewed the text, nor while insights
        // are not cleared (security review 21, M3).
        if (MEDICAL_AGREEMENT.draft) throw new ConflictException({ code: 'agreement_draft' });
        const [gate] = await tx.select({ cleared: aiPlatformSettings.insightsCleared }).from(aiPlatformSettings);
        if (!gate?.cleared) throw new ConflictException({ code: 'insights_not_cleared' });
        if (agreement.confirmedAt) throw new ConflictException({ code: 'agreement_already_confirmed' });
        if (agreement.version !== MEDICAL_AGREEMENT.version) {
          throw new ConflictException({ code: 'agreement_version_changed', version: MEDICAL_AGREEMENT.version });
        }
        await tx
          .update(aiAgreements)
          .set({ confirmedBy: admin.id, confirmedAt: new Date(), confirmationReference })
          .where(and(eq(aiAgreements.id, agreementId), isNull(aiAgreements.confirmedAt)));
        const details = { agreementId, version: agreement.version, confirmationReference };
        await this.auth.audit(admin.id, 'ai_medical_agreement_confirmed', tenant.id, details, tx);
        await this.provisioning.audit(appTx, tenant.id, null, 'ai_medical_agreement_confirmed', 'tenant', tenant.id, {
          ...details,
          platformAdminId: admin.id,
          platformAdminName: admin.name,
        });
        return this.view(tx, tenant);
      }),
    );
  }

  private async tellAdministrators(appTx: Transaction, tenantId: string, features: AiFeature[]) {
    const holders = await this.access.holders(appTx, ['settings.manage'], []);
    const to = [...holders.everywhere('settings.manage')];
    if (to.length === 0) return;
    await appTx.insert(notifications).values(
      to.map((userId) => ({
        tenantId,
        userId,
        kind: 'ai_provider_changed' as const,
        data: { features: features.join(','), serious: false },
      })),
    );
  }

  private async view(db: Database | Transaction, tenant: { id: string; timeZone: string }) {
    const ai = await readClientAi(db, tenant.id);
    const month = monthOf(new Date(), tenant.timeZone);
    const usage = await usageOf(db, tenant.id, month);
    return {
      tenantId: tenant.id,
      offered: ai.settings?.offered ?? false,
      features: Object.fromEntries(
        AI_FEATURES.map((f) => {
          const choice = ai.features[f];
          return [
            f,
            choice
              ? {
                  connection: {
                    id: choice.connection.id,
                    name: choice.connection.name,
                    ...whereOf(choice.connection),
                    active: choice.connection.active,
                  },
                  model: choice.model,
                  quickModel: choice.quickModel,
                }
              : null,
          ];
        }),
      ),
      planAllowances: ai.planAllowances,
      allowanceOverrides: ai.settings?.allowanceOverrides ?? {},
      allowances: ai.allowances,
      // Not shown for a profile without it (industry profiles, decision 7).
      ...(ai.medicalOptionExists && { medicalOptionAllowed: ai.settings?.medicalOptionAllowed ?? false }),
      monthlySpendingLimitUsd: usd(ai.settings?.monthlySpendingLimitMicroUsd ?? null),
      clientEnabled: ai.settings?.clientEnabled ?? false,
      clientSwitchedAt: ai.settings?.clientSwitchedAt ?? null,
      month,
      usage: Object.fromEntries(
        AI_FEATURES.map((f) => [
          f,
          { used: usage.byFeature[f].used, requests: usage.byFeature[f].requests, costUsd: usd(usage.byFeature[f].costMicroUsd) },
        ]),
      ),
      costUsd: usd(usage.costMicroUsd),
      // Insights on incidents: whether Trustline may offer them to any
      // client, the medical option's agreement as last signed, and how the
      // month's suggestions fared, as counts (the spec, "Checked for
      // quality"): never what was suggested, nor on what.
      insightsCleared: ai.insightsCleared,
      medicalAgreement: await this.agreementOf(db, tenant.id),
      insightOutcomes: await this.outcomesOf(db, tenant.id),
    };
  }

  private async agreementOf(db: Database | Transaction, tenantId: string) {
    const [latest] = await db
      .select({
        id: aiAgreements.id,
        version: aiAgreements.version,
        locale: aiAgreements.locale,
        textSha256: aiAgreements.textSha256,
        signedAt: aiAgreements.signedAt,
        method: aiAgreements.method,
        confirmedAt: aiAgreements.confirmedAt,
        confirmationReference: aiAgreements.confirmationReference,
        signedBy: aiAgreements.signedBy,
      })
      .from(aiAgreements)
      .where(eq(aiAgreements.tenantId, tenantId))
      .orderBy(desc(aiAgreements.signedAt))
      .limit(1);
    if (!latest) return null;
    // Who signed it in the product, for staff to check against who signed
    // the addendum (security review 23, L4). Read as the application, which
    // alone reads the client's people.
    const [signer] = await this.tenantDb.withTenant(tenantId, (tx) =>
      tx.select({ name: users.name, email: users.email }).from(users).where(eq(users.id, latest.signedBy)),
    );
    const { signedBy: _signedBy, ...shown } = latest;
    return {
      ...shown,
      signer: signer ?? null,
      current: latest.version === MEDICAL_AGREEMENT.version,
      versionInForce: MEDICAL_AGREEMENT.version,
    };
  }

  private async outcomesOf(db: Database | Transaction, tenantId: string) {
    const { rows } = await db.execute<{ kind: string; status: string; count: number }>(
      // The client's own month, worked out by the function (security review 21, L6).
      sql`select kind, status, count from public.ai_suggestion_outcomes(${tenantId}::uuid)`,
    );
    return Object.fromEntries(
      SUGGESTION_KINDS.map((k) => {
        const of = (s: string) => rows.find((r) => r.kind === k && r.status === s)?.count ?? 0;
        return [k, outcomesOf(k, of)];
      }),
    );
  }

  private async tenantOf(db: Database | Transaction, id: string) {
    const parsed = z.uuid().safeParse(id);
    if (!parsed.success) throw new NotFoundException();
    const [tenant] = await db.select({ id: tenants.id, timeZone: tenants.timeZone }).from(tenants).where(eq(tenants.id, parsed.data));
    if (!tenant) throw new NotFoundException();
    return tenant;
  }
}
