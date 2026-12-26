import type { Session } from '../api/types';
import type { Target } from '../nav';
import type { WordKey } from '../words';
import type { Work } from './today';

export type FeatureKey = 'incidents' | 'documents' | 'training' | 'actions' | 'risks' | 'figures' | 'dates';
export type Feature = { key: FeatureKey; title: WordKey; text: WordKey; go: Target };

/** What Trustline does for this person: each part they may open, in the order the front page names them. */
export function featuresOf({ can, has }: { can: (...p: string[]) => boolean; has: (m: string) => boolean }): Feature[] {
  const quality = can('incidents.triage', 'incidents.view');
  const all: (Feature | false)[] = [
    has('incidents') && { key: 'incidents', title: 'ft_incidents', text: 'fx_incidents', go: { name: 'Cases', params: { filter: quality ? 'open' : 'mine' } } },
    has('policies') && { key: 'documents', title: 'ft_documents', text: 'fx_documents', go: { name: 'Library', params: { tab: 'documents' } } },
    has('training') && { key: 'training', title: 'ft_training', text: 'fx_training', go: { name: 'Library', params: { tab: 'training' } } },
    { key: 'actions', title: 'ft_actions', text: 'fx_actions', go: { name: 'Actions', params: undefined } },
    has('risks') && can('risks.view') && { key: 'risks', title: 'ft_risks', text: 'fx_risks', go: { name: 'Risks', params: undefined } },
    can('reports.view') && { key: 'figures', title: 'figures', text: 'fx_figures', go: { name: 'Figures', params: undefined } },
    !can('reports.view') && { key: 'dates', title: 'ft_dates', text: 'fx_dates', go: { name: 'Dates', params: undefined } },
  ];
  return all.filter((f): f is Feature => !!f);
}

/** What Trustline is, said of the parts the client has. */
export const aboutOf = (has: (m: string) => boolean): WordKey => (!has('incidents') ? 'whatOther' : has('policies') && has('training') ? 'whatWhole' : 'whatReporting');

const partOf: Partial<Record<Work['go']['name'], FeatureKey>> = { Incident: 'incidents', Document: 'documents', Approval: 'documents', Course: 'training', Session: 'training', Action: 'actions', Risk: 'risks' };
/** How many things wait for this person in each part. */
export function waitingIn(work: Work[]): Partial<Record<FeatureKey, number>> {
  const out: Partial<Record<FeatureKey, number>> = {};
  for (const w of work) {
    const key = partOf[w.go.name];
    if (key) out[key] = (out[key] ?? 0) + 1;
  }
  return out;
}

/** Parts that have their screens on a computer only. */
export const moreOnComputer = (session: Session) => session.permissions.some((p) => p === 'investigations.view' || p === 'investigations.manage' || p === 'committees.view' || p === 'committees.manage');
