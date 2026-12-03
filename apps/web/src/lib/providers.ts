import type { Localized } from "./localized";

/**
 * The third-party service provider register (docs/specs/third-party-providers.md,
 * PCI DSS 12.8). Shapes from the spec's outline; adjusted to Karim's contract.
 */
export const providerStatuses = ["onboarding", "active", "ended"] as const;
export type ProviderStatus = (typeof providerStatuses)[number];

export const providerRelations = ["handles", "could_affect"] as const;
export type ProviderRelation = (typeof providerRelations)[number];

export const complianceKinds = ["aoc", "in_client_assessment", "not_assessed"] as const;
export type ComplianceKind = (typeof complianceKinds)[number];

/** PCI DSS principal requirements, 1 to 12. */
export const pciRequirements = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12"] as const;
export type PciRequirement = (typeof pciRequirements)[number];

export const responsibilities = ["provider", "client", "shared", "not_applicable"] as const;
export type Responsibility = (typeof responsibilities)[number];

export const reviewOutcomes = ["compliant", "not_compliant", "no_evidence"] as const;
export type ReviewOutcome = (typeof reviewOutcomes)[number];

type Named = { id: string; name: Localized };

export type ProviderListItem = {
  id: string;
  reference: string;
  name: Localized;
  relation: ProviderRelation;
  status: ProviderStatus;
  owner: Named | null;
  compliance: ComplianceKind;
  aocExpiresOn: string | null;
  /** Days until the AOC expires: negative once it has. Null without an AOC. */
  aocExpiresIn: number | null;
  nextReviewOn: string | null;
  reviewOverdue: boolean;
};

export type ResponsibilityLine = { requirement: PciRequirement; responsibility: Responsibility; note?: Localized | null };

export type ProviderReview = {
  id: string;
  reviewedOn: string;
  outcome: ReviewOutcome;
  aocDate: string | null;
  aocExpiresOn: string | null;
  note: string | null;
  recordedBy: Named | null;
  recordedAt: string;
};

export type Provider = ProviderListItem & {
  services: Localized | null;
  dueDiligenceOn: string | null;
  dueDiligenceNote: string | null;
  agreementAcknowledged: boolean;
  agreementSignedOn: string | null;
  agreementReference: string | null;
  aocDate: string | null;
  endedOn: string | null;
  endReason: string | null;
  responsibilities: ResponsibilityLine[];
  reviews: ProviderReview[];
  revision: number;
};

export const providersPath = (lang: string) => `/${lang}/providers`;
export const providerPath = (lang: string, id: string) => `/${lang}/providers/${id}`;

/** Days before an AOC lapses, or a review falls due, when it is called out. */
export const SOON_DAYS = 30;
