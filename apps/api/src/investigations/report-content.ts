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
  recommendations: { id: string; text: Localized; strength: Strength; hierarchy: Hierarchy | null; causeIds: string[]; action: { id: string; reference: string } | null }[];
  weakOnly: boolean;
};
