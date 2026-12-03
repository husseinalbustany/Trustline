import { sql } from 'drizzle-orm';
import type { Transaction } from '../database/client.js';
import { DEFAULT_INCIDENT_CATEGORIES } from '../incidents/categories.js';
import type { HarmLevel } from '../incidents/status.js';
import type { Localized } from '../i18n/locales.js';
import { STARTING_CATEGORIES, type StartingCategory } from '../investigations/categories.js';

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
export const INDUSTRY_PROFILES = ['healthcare', 'infosec'] as const;
export type IndustryProfile = (typeof INDUSTRY_PROFILES)[number];

/** Clients made before profiles existed are hospitals. */
export const DEFAULT_PROFILE: IndustryProfile = 'healthcare';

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
  /** Refuse text that looks like a full card number (decision 10). */
  cardNumberGuard: boolean;
  /** What a new client starts with (decision 8). */
  defaults: {
    incidentCategories: readonly DefaultCategory[];
    fishbone: readonly StartingCategory[];
  };
};

/**
 * Placeholders for the information-security content, until it is written
 * from docs/specs/pci-dss-profile-research.md (stage 2): only the
 * categories that are no hospital's own, none of them clinical, and the
 * fishbone without "person served".
 */
const INFOSEC_PLACEHOLDER_CATEGORIES = DEFAULT_INCIDENT_CATEGORIES.filter((c) => ['facility', 'security', 'other'].includes(c.code)).map((c, i) => ({
  ...c,
  clinical: false,
  position: i + 1,
}));

export const PROFILES: Record<IndustryProfile, ProfileValues> = {
  healthcare: {
    signOffLevels: ['death'],
    seriousLevels: ['severe', 'death'],
    // The Joint Commission's 45 days, and no more.
    investigationDays: { default: 45, cap: 45 },
    medicalOption: true,
    roleNames: {},
    cardNumberGuard: false,
    defaults: {
      incidentCategories: DEFAULT_INCIDENT_CATEGORIES,
      fishbone: STARTING_CATEGORIES,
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
    cardNumberGuard: true,
    defaults: {
      incidentCategories: INFOSEC_PLACEHOLDER_CATEGORIES,
      fishbone: STARTING_CATEGORIES.filter((c) => c !== 'person_served'),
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
