import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { and, desc, eq, sql } from 'drizzle-orm';
import { monthOf, offerOf, readClientAi, type NotOfferedReason } from '../ai/client-ai.js';
import type { Transaction } from '../database/client.js';
import { aiAgreements, aiInsightSettings, aiSuggestions, users } from '../database/schema.js';
import { TenantDb } from '../database/tenant-db.service.js';
import { AuthService, type AuthContext } from '../identity/auth.service.js';
import { ProvisioningService } from '../identity/provisioning.service.js';
import type { Locale } from '../i18n/locales.js';
import { startOfDay } from '../i18n/time-zones.js';
import { IncidentAiSources } from '../incidents/ai-sources.service.js';
import { allows, EntitlementsService } from '../subscriptions/entitlements.service.js';
import { MEDICAL_AGREEMENT, sha256 } from './agreement.js';
import type { InsightSettingsInput, SignAgreementInput } from './input.js';
import { outcomesOf, SUGGESTION_KINDS, type InsightRuns, type SuggestionKind } from './kinds.js';

/** An open suggestion replaced by a newer one of its kind, on its incident. */
const replacedSql = (t: typeof aiSuggestions) => sql`exists (
  select from ai_suggestions n
  where n.incident_id = ${t.incidentId} and n.kind = ${t.kind} and n.created_at > ${t.createdAt}
    and n.status in ('open', 'empty', 'used', 'dismissed'))`;

/** Which kinds are on, by kind code. */
export type KindsOn = Record<SuggestionKind, boolean>;

/** Everything that decides whether, and on what, the assistant may suggest for a client. */
export type InsightState = {
  /** Offered by Trustline (gate included), with the client's AI switch on. */
  active: boolean;
  offered: boolean;
  reason: NotOfferedReason | null;
  kinds: KindsOn;
  runs: InsightRuns;
  runsSince: Date | null;
  dailyRunOn: string | null;
  revision: number;
  medical: MedicalState | null;
  /** Whether the client's industry profile has the medical option (industry profiles, decision 7). */
  medicalOptionExists: boolean;
};

/**
 * The medical option (docs/specs/ai-insights.md, decision 5). Null while
 * Trustline does not offer it to the client (not allowed by its staff, or
 * not in its plan): then the client is not shown the switch at all.
 */
export type MedicalState = {
  switchedOn: boolean;
  /** The latest agreement signed, of any version. */
  signed: {
    id: string;
    version: string;
    signedBy: string;
    signedAt: Date;
    method: string;
    confirmedAt: Date | null;
  } | null;
  /** On, signed in the version in force, and the addendum confirmed by Trustline. */
  effective: boolean;
};

const KIND_COLUMNS = {
  triage: 'triage',
  duplicates: 'duplicates',
  closure_summary: 'closureSummary',
  cause_hypotheses: 'causeHypotheses',
} as const satisfies Record<SuggestionKind, keyof typeof aiInsightSettings.$inferSelect>;

/**
 * A client's insights on incidents: what is on, when it runs, the
 * categories that need a medical decision, and the medical option with its
 * agreement. The rules, for the routes (insights.controller.ts) and the
 * suggestions.
 */
@Injectable()
export class InsightSettingsService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly provisioning: ProvisioningService,
    private readonly entitlements: EntitlementsService,
    private readonly incidents: IncidentAiSources,
    private readonly auth: AuthService,
  ) {}

  /** What decides the client's suggestions, read afresh. */
  async state(tx: Transaction, tenantId: string): Promise<InsightState> {
    const entitled = await this.entitlements.of(tx, tenantId);
    const modules = entitled && allows(entitled, 'ai_assistant') ? entitled.modules : [];
    const client = await readClientAi(tx, tenantId);
    const offer = offerOf(client, modules, 'insights');
    const [row] = await tx.select().from(aiInsightSettings).where(eq(aiInsightSettings.tenantId, tenantId));
    const kinds = Object.fromEntries(SUGGESTION_KINDS.map((k) => [k, row ? row[KIND_COLUMNS[k]] : false])) as KindsOn;
    let medical: MedicalState | null = null;
    // Not shown at all before a lawyer has reviewed the agreement and
    // Trustline has cleared insights (security review 21, M3).
    if (client.settings?.medicalOptionAllowed && entitled?.extras.clinicalAiSuggestions && client.insightsCleared && !MEDICAL_AGREEMENT.draft) {
      const [signed] = await tx
        .select({
          id: aiAgreements.id,
          version: aiAgreements.version,
          signedBy: aiAgreements.signedBy,
          signedAt: aiAgreements.signedAt,
          method: aiAgreements.method,
          confirmedAt: aiAgreements.confirmedAt,
        })
        .from(aiAgreements)
        .orderBy(desc(aiAgreements.signedAt))
        .limit(1);
      const switchedOn = row?.medicalOption ?? false;
      medical = {
        switchedOn,
        signed: signed ?? null,
        effective: switchedOn && signed?.version === MEDICAL_AGREEMENT.version && signed.confirmedAt !== null,
      };
    }
    return {
      active: offer.offered && (client.settings?.clientEnabled ?? false),
      offered: offer.offered,
      reason: offer.offered ? null : offer.reason,
      kinds,
      runs: row?.runs ?? 'on_request',
      runsSince: row?.runsSince ?? null,
      dailyRunOn: row?.dailyRunOn ?? null,
      revision: row?.revision ?? 0,
      medical,
      medicalOptionExists: client.medicalOptionExists,
    };
  }

  /** `settings.manage` for the whole organization: everything, with this month's outcomes. */
  view(auth: AuthContext) {
    return this.tenantDb.withTenant(auth.tenant.id, (tx) => this.viewIn(tx, auth));
  }

  private async viewIn(tx: Transaction, auth: AuthContext) {
    const state = await this.state(tx, auth.tenant.id);
    const categories = await this.incidents.categories(tx);
    const month = monthOf(new Date(), auth.tenant.timeZone);
    const since = startOfDay(`${month}-01`, auth.tenant.timeZone);
    // An open suggestion replaced by a newer one of its kind was never
    // shown as the one to act on: not counted (quality review 4, A3).
    const outcomes = await tx
      .select({ kind: aiSuggestions.kind, status: aiSuggestions.status, count: sql<number>`count(*)::int` })
      .from(aiSuggestions)
      .where(
        and(
          sql`${aiSuggestions.createdAt} >= ${since.toISOString()}::timestamptz`,
          sql`not (${aiSuggestions.status} = 'open' and ${replacedSql(aiSuggestions)})`,
        ),
      )
      .groupBy(aiSuggestions.kind, aiSuggestions.status);
    const byKind = Object.fromEntries(
      SUGGESTION_KINDS.map((k) => {
        const of = (s: string) => outcomes.find((o) => o.kind === k && o.status === s)?.count ?? 0;
        return [k, outcomesOf(k, of)];
      }),
    );
    let medical = null;
    if (state.medical) {
      let signedBy = null;
      if (state.medical.signed) {
        [signedBy] = await tx.select({ id: users.id, name: users.name }).from(users).where(eq(users.id, state.medical.signed.signedBy));
      }
      medical = {
        switchedOn: state.medical.switchedOn,
        effective: state.medical.effective,
        agreement: {
          version: MEDICAL_AGREEMENT.version,
          draft: MEDICAL_AGREEMENT.draft,
          signed: state.medical.signed
            ? {
                id: state.medical.signed.id,
                version: state.medical.signed.version,
                current: state.medical.signed.version === MEDICAL_AGREEMENT.version,
                signedBy: signedBy ?? null,
                signedAt: state.medical.signed.signedAt,
                method: state.medical.signed.method,
                confirmedByTrustline: state.medical.signed.confirmedAt !== null,
                confirmedAt: state.medical.signed.confirmedAt,
              }
            : null,
        },
      };
    }
    return {
      offered: state.offered,
      reason: state.reason,
      active: state.active,
      kinds: {
        triage: state.kinds.triage,
        duplicates: state.kinds.duplicates,
        closureSummary: state.kinds.closure_summary,
        causeHypotheses: state.kinds.cause_hypotheses,
      },
      runs: state.runs,
      revision: state.revision,
      categories,
      // Not shown for a profile without it (industry profiles, decision 7).
      ...(state.medicalOptionExists && { medicalOption: medical }),
      outcomes: { month, byKind },
    };
  }

  /**
   * Changes what is on, when it runs, the clinical categories and the
   * client's switch of the medical option, all at once. 409
   * `revision_mismatch` on an out-of-date screen; 400 `unknown_category`;
   * 409 `medical_option_not_offered` to switch the option on while
   * Trustline does not offer it. Audited (`ai_insight_settings_changed`),
   * with what changed.
   */
  update(auth: AuthContext, input: InsightSettingsInput) {
    const tenantId = auth.tenant.id;
    return this.tenantDb.withTenant(tenantId, async (tx) => {
      await tx.insert(aiInsightSettings).values({ tenantId }).onConflictDoNothing();
      const [row] = await tx.select().from(aiInsightSettings).where(eq(aiInsightSettings.tenantId, tenantId)).for('update');
      if (row.revision !== input.revision) throw new ConflictException({ code: 'revision_mismatch', revision: row.revision });
      const state = await this.state(tx, tenantId);
      if (input.medicalOption && !row.medicalOption && !state.medical) {
        throw new ConflictException({ code: 'medical_option_not_offered' });
      }
      // Switched on again after a switch-off: only on an agreement signed
      // since (security review 21, L5).
      if (input.medicalOption && !row.medicalOption && row.medicalOptionAt) {
        const signedAt = state.medical?.signed?.signedAt;
        if (!signedAt || signedAt < row.medicalOptionAt) throw new ConflictException({ code: 'agreement_signature_required' });
      }
      const before = await this.incidents.categories(tx);
      const clinical = await this.incidents.setClinical(tx, input.clinicalCategoryIds);
      if (!clinical) throw new BadRequestException({ code: 'unknown_category' });

      const kindsBefore = SUGGESTION_KINDS.filter((k) => row[KIND_COLUMNS[k]]);
      const kindsAfter = SUGGESTION_KINDS.filter((k) => input.kinds[KIND_COLUMNS[k]]);
      const changes: Record<string, unknown> = {};
      if (kindsBefore.join() !== kindsAfter.join()) changes.kinds = { from: kindsBefore, to: kindsAfter };
      if (row.runs !== input.runs) changes.runs = { from: row.runs, to: input.runs };
      if (clinical.marked.length + clinical.unmarked.length > 0) {
        const after = await this.incidents.categories(tx);
        changes.clinicalCategories = {
          from: before.filter((c) => c.clinical).map((c) => c.name),
          to: after.filter((c) => c.clinical).map((c) => c.name),
        };
      }
      if (row.medicalOption !== input.medicalOption) changes.medicalOption = { from: row.medicalOption, to: input.medicalOption };
      if (Object.keys(changes).length > 0) {
        const now = new Date();
        await tx
          .update(aiInsightSettings)
          .set({
            triage: input.kinds.triage,
            duplicates: input.kinds.duplicates,
            closureSummary: input.kinds.closureSummary,
            causeHypotheses: input.kinds.causeHypotheses,
            runs: input.runs,
            // Started to run on their own: only reports from now on are
            // taken up on arrival.
            ...(row.runs === 'on_request' && input.runs !== 'on_request' && { runsSince: now }),
            ...(row.medicalOption !== input.medicalOption && {
              medicalOption: input.medicalOption,
              medicalOptionBy: auth.user.id,
              medicalOptionAt: now,
            }),
            revision: row.revision + 1,
            updatedBy: auth.user.id,
            updatedAt: now,
          })
          .where(eq(aiInsightSettings.tenantId, tenantId));
        await this.provisioning.audit(tx, tenantId, auth.user.id, 'ai_insight_settings_changed', 'tenant', tenantId, changes);
      }
      return this.viewIn(tx, auth);
    });
  }

  /**
   * The agreement in force, to read before signing, in a language of the
   * client's: `ai.medical_agreement` for the whole organization. 409
   * `medical_option_not_offered` while Trustline does not offer it.
   */
  agreement(auth: AuthContext, locale: Locale | undefined) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const state = await this.state(tx, auth.tenant.id);
      if (!state.medical) throw new ConflictException({ code: 'medical_option_not_offered' });
      const language = this.languageOf(auth, locale);
      const text = MEDICAL_AGREEMENT.text[language];
      return {
        version: MEDICAL_AGREEMENT.version,
        draft: MEDICAL_AGREEMENT.draft,
        locale: language,
        text,
        textSha256: sha256(text),
        signed: state.medical.signed
          ? {
              id: state.medical.signed.id,
              version: state.medical.signed.version,
              current: state.medical.signed.version === MEDICAL_AGREEMENT.version,
              signedAt: state.medical.signed.signedAt,
              confirmedByTrustline: state.medical.signed.confirmedAt !== null,
            }
          : null,
      };
    });
  }

  /**
   * Signs the agreement in force, as read (the version and the hash of
   * the text shown), with the person's password or signing PIN, checked
   * and counted as any signature. 409 `medical_option_not_offered`,
   * `agreement_version_changed` (the text shown is not the one in force),
   * `agreement_already_signed`; 400 `language_mismatch`; 401
   * `wrong_password`. Audited (`ai_medical_agreement_signed`), the text
   * itself kept.
   */
  async sign(auth: AuthContext, input: SignAgreementInput, ip: string | null) {
    const tenantId = auth.tenant.id;
    if (MEDICAL_AGREEMENT.draft) throw new ConflictException({ code: 'agreement_draft' });
    if (!auth.tenant.locales.includes(input.locale)) throw new BadRequestException({ code: 'language_mismatch' });
    const text = MEDICAL_AGREEMENT.text[input.locale];
    if (input.version !== MEDICAL_AGREEMENT.version || input.textSha256 !== sha256(text)) {
      throw new ConflictException({ code: 'agreement_version_changed', version: MEDICAL_AGREEMENT.version });
    }
    // Cheap refusals before the slow check of the password.
    const before = await this.tenantDb.withTenant(tenantId, (tx) => this.state(tx, tenantId));
    if (!before.medical) throw new ConflictException({ code: 'medical_option_not_offered' });
    if (this.signedStill(before, await this.switchedOffAt(tenantId))) throw new ConflictException({ code: 'agreement_already_signed' });
    const method = await this.auth.signingMethodOf(auth);
    await this.auth.confirmPassword(auth, input.password, 'ai_medical_agreement', ip);
    return this.tenantDb.withTenant(tenantId, async (tx) => {
      // One signature at a time per client.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`trustline.ai.agreement.${tenantId}`}, 0))`);
      const state = await this.state(tx, tenantId);
      if (!state.medical) throw new ConflictException({ code: 'medical_option_not_offered' });
      if (this.signedStill(state, await this.switchedOffAtIn(tx, tenantId))) throw new ConflictException({ code: 'agreement_already_signed' });
      const textSha256 = sha256(text);
      // Naming only the columns the application may write: Trustline's
      // confirmation is not one of them (security review 21, M2).
      const { rows } = await tx.execute<{ id: string; signed_at: Date }>(sql`
        insert into ${aiAgreements} (tenant_id, version, locale, text, text_sha256, signed_by, method)
        values (${tenantId}, ${MEDICAL_AGREEMENT.version}, ${input.locale}, ${text}, ${textSha256}, ${auth.user.id}, ${method === 'pin' ? 'pin' : 'password'})
        returning id, signed_at`);
      const signed = { id: rows[0].id, signedAt: new Date(rows[0].signed_at) };
      await this.provisioning.audit(
        tx,
        tenantId,
        auth.user.id,
        'ai_medical_agreement_signed',
        'tenant',
        tenantId,
        { agreementId: signed.id, version: MEDICAL_AGREEMENT.version, locale: input.locale, textSha256, method: method === 'pin' ? 'pin' : 'password' },
        ip,
      );
      return { id: signed.id, version: MEDICAL_AGREEMENT.version, signedAt: signed.signedAt, confirmedByTrustline: false };
    });
  }

  /**
   * Signed in the version in force, and since the option was last switched
   * off: signing again is then refused. After a switch-off the same version
   * is signed again, which switching it back on asks (security review 22,
   * L7).
   */
  private signedStill(state: InsightState, switchedOffAt: Date | null) {
    const signed = state.medical?.signed;
    if (!signed || signed.version !== MEDICAL_AGREEMENT.version) return false;
    return !switchedOffAt || signed.signedAt >= switchedOffAt;
  }

  /** When the client last switched the option off, if it is off. */
  private switchedOffAt(tenantId: string) {
    return this.tenantDb.withTenant(tenantId, (tx) => this.switchedOffAtIn(tx, tenantId));
  }

  private async switchedOffAtIn(tx: Transaction, tenantId: string) {
    const [row] = await tx
      .select({ on: aiInsightSettings.medicalOption, at: aiInsightSettings.medicalOptionAt })
      .from(aiInsightSettings)
      .where(eq(aiInsightSettings.tenantId, tenantId));
    return row && !row.on && row.at ? row.at : null;
  }

  private languageOf(auth: AuthContext, locale: Locale | undefined): Locale {
    if (locale && auth.tenant.locales.includes(locale)) return locale;
    return auth.tenant.defaultLocale as Locale;
  }

  /** The client's day, for the daily run. */
  static today(timeZone: string) {
    return new Date().toLocaleDateString('en-CA', { timeZone });
  }

  /** Records the daily run of a day as claimed; false when another process has. */
  async claimDay(tx: Transaction, tenantId: string, day: string) {
    const claimed = await tx
      .update(aiInsightSettings)
      .set({ dailyRunOn: day })
      .where(and(eq(aiInsightSettings.tenantId, tenantId), sql`${aiInsightSettings.dailyRunOn} is distinct from ${day}::date`))
      .returning({ tenantId: aiInsightSettings.tenantId });
    return claimed.length > 0;
  }
}
