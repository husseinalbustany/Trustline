import { sql } from 'drizzle-orm';
import type { Transaction } from '../database/client.js';
import { DEFAULT_INCIDENT_CATEGORIES } from '../incidents/categories.js';
import type { HarmLevel } from '../incidents/status.js';
import type { Localized } from '../i18n/locales.js';
import type { Permission } from './permissions.js';
import { STARTING_CATEGORIES, type StartingCategory } from '../investigations/categories.js';
import {
  DEFAULT_CATEGORIES,
  DEFAULT_DOMAINS,
  DEFAULT_IMPACT,
  DEFAULT_LIKELIHOOD,
  type DefaultCategory as RiskCategory,
  type DefaultDomain,
  type DefaultLevel,
} from '../risks/defaults.js';
import {
  INFOSEC_IMPACT,
  INFOSEC_IMPACT_DOMAINS,
  INFOSEC_INCIDENT_CATEGORIES,
  INFOSEC_LIKELIHOOD,
  INFOSEC_RESPONSE_RULES,
  INFOSEC_RISK_CATEGORIES,
} from './infosec-content.js';

/**
 * A client's industry profile (docs/specs/industry-profiles.md): what a
 * hospital and an information-security (PCI DSS) organization see
 * differently. Everything else is shared.
 *
 * Severity stays one internal scale of five values (decision 2). The
 * profiles only name them: for `infosec`, none/mild/moderate/severe/death
 * read "No impact / Low / Medium / High / Critical". So the levels below
 * are internal values, and both profiles' rules land on the same ones:
 * "death or sentinel" is "Critical or major incident".
 */
// One list of profiles, the wording's (i18n/profiles.ts). Clients made
// before profiles existed are hospitals (DEFAULT_PROFILE).
import { DEFAULT_PROFILE, INDUSTRY_PROFILES, type IndustryProfile } from '../i18n/profiles.js';
export { DEFAULT_PROFILE, INDUSTRY_PROFILES, type IndustryProfile };

/** The accreditation or certification a client names, if any (decision 5): informational. */
export const STANDARDS = ['JCI', 'CBAHI', 'PCI_DSS_4', 'ISO_27001'] as const;

type DefaultCategory = (typeof DEFAULT_INCIDENT_CATEGORIES)[number];

export type ProfileValues = {
  /** Levels whose incidents need a second signature to close, besides a sentinel event / major incident (decision 4). */
  signOffLevels: readonly HarmLevel[];
  /** Levels that count as serious: the dashboard, the packs, the alerts always emailed. */
  seriousLevels: readonly HarmLevel[];
  /** An RCA's deadline for a sentinel event / major incident: the default days, and the most a client may set (decision 3). */
  investigationDays: { default: number; cap: number };
  /** Whether the medical-decision AI option exists for the client at all (decision 7). */
  medicalOption: boolean;
  /** Built-in roles named otherwise, by code (decision 6): same code and permissions. */
  roleNames: Partial<Record<string, Localized>>;
  /**
   * Permissions a built-in role holds for this profile besides the code's
   * (SYSTEM_ROLES), by code. An information-security client's external
   * reviewer (a QSA) reads the provider register; a hospital's surveyor
   * does not (security review 35, decision 3).
   */
  rolePermissions: Partial<Record<string, readonly Permission[]>>;
  /** Refuse text that looks like a full card number (decision 10). */
  cardNumberGuard: boolean;
  /**
   * What a new client starts with (decision 8). Starter risks, documents
   * and courses (infosec-content.ts) are offered later, never created at
   * provisioning.
   */
  defaults: {
    incidentCategories: readonly DefaultCategory[];
    fishbone: readonly StartingCategory[];
    /** The risk matrix's levels, impact domains and risk categories (`ensureRiskDefaults`). */
    risk: {
      likelihood: readonly DefaultLevel[];
      impact: readonly DefaultLevel[];
      domains: readonly DefaultDomain[];
      categories: readonly RiskCategory[];
    };
    /**
     * How soon to triage and to close, by severity (`ensureResponseRules`).
     * Left out, the shared defaults of incidents/response-rules.ts.
     */
    responseRules?: Partial<Record<HarmLevel, { triageWithinHours: number; closeWithinDays: number }>>;
  };
};


export const PROFILES: Record<IndustryProfile, ProfileValues> = {
  healthcare: {
    signOffLevels: ['death'],
    seriousLevels: ['severe', 'death'],
    // The Joint Commission's 45 days, and no more.
    investigationDays: { default: 45, cap: 45 },
    medicalOption: true,
    roleNames: {},
    rolePermissions: {},
    cardNumberGuard: false,
    defaults: {
      incidentCategories: DEFAULT_INCIDENT_CATEGORIES,
      fishbone: STARTING_CATEGORIES,
      risk: { likelihood: DEFAULT_LIKELIHOOD, impact: DEFAULT_IMPACT, domains: DEFAULT_DOMAINS, categories: DEFAULT_CATEGORIES },
    },
  },
  infosec: {
    // Critical.
    signOffLevels: ['death'],
    // High and Critical.
    seriousLevels: ['severe', 'death'],
    investigationDays: { default: 30, cap: 90 },
    medicalOption: false,
    roleNames: {
      quality_officer: {
        en: 'Information security officer',
        ar: 'مسؤول أمن المعلومات',
        fr: 'Responsable de la sécurité de l’information',
      },
    },
    rolePermissions: { external_reviewer: ['providers.view', 'compliance.view', 'inventory.view'] },
    cardNumberGuard: true,
    defaults: {
      // From docs/specs/pci-dss-profile-research.md (identity/infosec-content.ts).
      incidentCategories: INFOSEC_INCIDENT_CATEGORIES,
      // Until the research gives its own: without "person served".
      fishbone: STARTING_CATEGORIES.filter((c) => c !== 'person_served'),
      risk: { likelihood: INFOSEC_LIKELIHOOD, impact: INFOSEC_IMPACT, domains: INFOSEC_IMPACT_DOMAINS, categories: INFOSEC_RISK_CATEGORIES },
      // The research's response times. Critical gives no closing days (closed
      // once the forensic report is in, `closeNote`): 30, for the client to change.
      responseRules: Object.fromEntries(
        Object.entries(INFOSEC_RESPONSE_RULES).map(([level, r]) => [level, { triageWithinHours: r.triageWithinHours, closeWithinDays: r.closeWithinDays ?? 30 }]),
      ),
    },
  },
};

export const profileValues = (profile: string | null | undefined): ProfileValues =>
  PROFILES[(INDUSTRY_PROFILES as readonly string[]).includes(profile ?? '') ? (profile as IndustryProfile) : DEFAULT_PROFILE];

/** The profile of the client whose transaction this is (`TenantDb.withTenant`). */
export async function profileOfTenant(tx: Transaction, tenantId?: string): Promise<IndustryProfile> {
  const { rows } = await tx.execute<{ profile: string }>(
    tenantId
      ? sql`select industry_profile::text as profile from tenants where id = ${tenantId}::uuid`
      : sql`select industry_profile::text as profile from tenants where id = nullif(current_setting('app.tenant_id', true), '')::uuid`,
  );
  const found = rows[0]?.profile;
  return (INDUSTRY_PROFILES as readonly string[]).includes(found ?? '') ? (found as IndustryProfile) : DEFAULT_PROFILE;
}
