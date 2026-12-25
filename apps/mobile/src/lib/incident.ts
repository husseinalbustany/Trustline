import type { Incident, IncidentListItem } from '../api/types';
import type { Tone } from '../theme';
import { wordFor, type T, type WordKey } from '../words';
import type { Stage } from '../ui/line';

type Any = Pick<IncidentListItem, 'status' | 'access'> & Partial<Pick<Incident, 'needsSignOff' | 'isSentinel' | 'harmLevel'>>;

/** Where an incident stands on its line, from report to close. A sign-off is a stage only where one is needed. */
export function stagesOf(i: Any, t: T): { stages: Stage[]; at: number; ended: boolean } {
  const signOff = i.status === 'awaiting_sign_off' || (i.needsSignOff ?? (!!i.isSentinel || i.harmLevel === 'death'));
  const keys: [string, WordKey][] = [
    ['new', 'stage_reported'],
    ['triaged', 'stage_triaged'],
    ['in_progress', 'stage_work'],
    ...(signOff ? ([['awaiting_sign_off', 'stage_signoff']] as [string, WordKey][]) : []),
    ['closed', 'stage_closed'],
  ];
  const stages = keys.map(([key, word]) => ({ key, label: t(word) }));
  const ended = ['closed', 'rejected', 'duplicate'].includes(i.status);
  const found = keys.findIndex(([key]) => key === i.status);
  return { stages, at: ended ? stages.length - 1 : Math.max(0, found), ended };
}

/** A reporter reads the status in plain words; those who handle it, in the working ones. */
export const statusWord = (i: Any, t: T) => wordFor(t, i.access === 'reporter' ? 'plain_' : 'status_', i.status, 'ev_other');

export const isSerious = (i: { harmLevel: string; isSentinel: boolean }) => i.isSentinel || i.harmLevel === 'severe' || i.harmLevel === 'death';
export const harmTone = (harm: string): Tone => (harm === 'severe' || harm === 'death' ? 'critical' : harm === 'moderate' ? 'danger' : 'neutral');

/** The deadline it is held to now: triage while new, closure while handled, none once ended. */
export function deadlineOf(i: Pick<IncidentListItem, 'status' | 'triageDueAt' | 'closeDueAt' | 'overdue'>, now = new Date()) {
  const kind = i.overdue ?? (i.status === 'new' ? 'triage' : ['triaged', 'in_progress', 'awaiting_sign_off'].includes(i.status) ? 'closure' : null);
  const due = kind === 'triage' ? i.triageDueAt : kind === 'closure' ? i.closeDueAt : null;
  if (!kind || !due) return null;
  return { kind, due, late: i.overdue === kind || new Date(due) < now };
}
