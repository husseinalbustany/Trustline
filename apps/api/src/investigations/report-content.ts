import type { Localized } from '../i18n/locales.js';
import type { StartingCategory } from './categories.js';

type Strength = 'stronger' | 'intermediate' | 'weaker';
type Hierarchy = 'elimination' | 'substitution' | 'engineering' | 'administrative' | 'protective_equipment';
type Cause = { id: string; text: Localized; category: { code: StartingCategory | null; name: Localized | null } | null };

/**
 * What an investigation's report says when it is submitted
 * (docs/specs/investigations.md, decision 14): fixed then, hashed, and the
 * subject of every signature on it. Ids, references, and the team's names;
 * never an incident's text, never its reporter, never a note.
 */
export type ReportContent = {
  reference: string;
  title: Localized;
  orgUnitId: string | null;
  sentinel: boolean;
  /** The client's day it was opened. */
  openedOn: string;
  incidents: { id: string; reference: string }[];
  team: { lead: { id: string; name: Localized }; members: { id: string; name: Localized }[] };
  summary: Localized | null;
  findings: Localized | null;
  conclusions: Localized | null;
  timeline: { id: string; at: string; on: string; precision: 'day' | 'minute'; text: Localized; source: 'statement' | 'record' | 'observation' }[];
  rootCauses: Cause[];
  contributingFactors: Cause[];
  recommendations: {
    id: string;
    text: Localized;
    strength: Strength;
    hierarchy: Hierarchy | null;
    causeIds: string[];
    /** Quality review 6, I3: who and when, proposed; and the action's, once made. */
    proposedOwner?: { id: string; name: Localized } | null;
    proposedDueOn?: string | null;
    action: { id: string; reference: string; owner?: { id: string; name: Localized } | null; dueOn?: string; strength?: Strength } | null;
  }[];
  weakOnly: boolean;
  /** Quality review 6, I2: the reasons stated, and the submitter's acknowledgement of "weak only". */
  noRecommendationReason?: Localized | null;
  noStrongActionReason?: Localized | null;
  weakOnlyAcknowledged?: boolean;
  /** Quality review 6, I3: the deadline evidence, as at submission. */
  sentinelSince?: string | null;
  dueOn?: string;
  originalDueOn?: string;
  sentinelDueOn?: string | null;
  /** Quality review 7, decision 2: the sentinel days the deadline was set with. */
  sentinelDays?: number | null;
  /** The 5 Whys and the fishbone, as lists. */
  chains?: { problem: Localized; whys: Localized[] }[];
  fishbone?: { category: { code: StartingCategory | null; name: Localized | null }; causes: { text: Localized; classification: 'none' | 'contributing' | 'root' }[] }[];
};
