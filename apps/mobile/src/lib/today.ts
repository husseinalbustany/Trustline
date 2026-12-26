import type { ActionList, ApprovalItem, CalendarAnswer, DocumentList, IncidentList, Localized, Session, SessionInList, Assignment } from '../api/types';
import type { Tone } from '../theme';
import type { WordKey } from '../words';
import type { Target } from '../nav';
import type { Mood } from '../light';
import { daysBetween, dayOf } from './format';

export type Work = {
  key: string;
  what: WordKey;
  title: Localized | string;
  sub?: string;
  /** The day it is due; null for what has none. */
  due: string | null;
  /** The hour it is due, where the hour counts; and the moment it began. For its line on the time axis. */
  at?: string | null;
  born?: string | null;
  now?: boolean;
  late: boolean;
  tone: Tone;
  icon: 'read' | 'learn' | 'action' | 'check' | 'approve' | 'incident' | 'sign' | 'session' | 'calendar';
  go: Target;
};
export type TodayAnswers = {
  documents?: DocumentList;
  training?: { items: Assignment[] };
  sessions?: { items: SessionInList[] };
  actions?: ActionList;
  /** Actions done by others, waiting for a check of whether they worked. */
  checks?: ActionList;
  approvals?: { items: ApprovalItem[] };
  assigned?: IncidentList;
  toTriage?: IncidentList;
  toSignOff?: IncidentList;
};

/**
 * What waits for this person, from each area's own answer, as one list in
 * the order to do it: what is happening now, what is late (the latest
 * first), then by day. Nothing here decides who may do what: the server
 * already did.
 */
export function workOf(a: TodayAnswers, session: Session, now = new Date()): Work[] {
  const { timeZone } = session.tenant;
  const today = dayOf(now, timeZone);
  const day = (at: string | null | undefined) => (at ? (at.length > 10 ? dayOf(at, timeZone) : at) : null);
  const out: Work[] = [];
  const add = (w: Omit<Work, 'late'> & { late?: boolean }) => out.push({ ...w, late: w.late ?? (w.due !== null && w.due < today) });

  for (const s of a.sessions?.items ?? []) {
    if (s.status === 'cancelled' || s.status === 'held' || s.me?.attendance || day(s.endsAt)! < today || daysBetween(today, day(s.startsAt)!) > 14) continue;
    add({ key: `s${s.id}`, what: 'todoSession', title: s.course.name, due: day(s.startsAt), at: s.startsAt, now: s.status === 'signing', late: false, tone: 'info', icon: 'session', go: { name: 'Session', params: { id: s.id } } });
  }
  for (const d of a.documents?.items ?? [])
    if (d.myAcknowledgement)
      add({ key: `d${d.id}`, what: 'todoRead', title: d.title, sub: d.number, due: d.myAcknowledgement.dueOn, late: d.myAcknowledgement.overdue, tone: 'info', icon: 'read', go: { name: 'Document', params: { id: d.id } } });
  for (const x of a.training?.items ?? [])
    if (x.state !== 'completed' && x.state !== 'withdrawn')
      add({ key: `t${x.id}`, what: 'todoTraining', title: x.course.name, due: x.dueOn, born: x.assignedAt, late: x.state !== 'due', tone: 'info', icon: 'learn', go: { name: 'Course', params: { id: x.course.id } } });
  for (const x of a.actions?.items ?? [])
    if (x.ownerId === session.user.id && (x.status === 'open' || x.status === 'in_progress'))
      add({ key: `a${x.id}`, what: 'todoAction', title: x.title, sub: x.reference, due: x.dueOn, late: x.overdue, tone: 'warn', icon: 'action', go: { name: 'Action', params: { id: x.id } } });
  for (const x of a.checks?.items ?? [])
    if (x.ownerId !== session.user.id && x.awaitingCheck)
      add({ key: `c${x.id}`, what: 'todoCheck', title: x.title, sub: x.reference, due: x.checkDueOn ?? null, late: !!x.checkOverdue, tone: 'info', icon: 'check', go: { name: 'Action', params: { id: x.id } } });
  for (const x of a.approvals?.items ?? [])
    add({ key: `p${x.stepId}`, what: x.kind === 'approve' ? 'todoApprove' : 'todoReview', title: x.document.title, sub: x.document.number, due: day(x.dueAt), at: x.dueAt, late: x.overdue, tone: 'info', icon: 'approve', go: { name: 'Approval', params: { id: x.document.id, versionId: x.version.id, kind: x.kind } } });
  for (const [list, what, icon] of [
    [a.toSignOff, 'todoSignOff', 'sign'],
    [a.toTriage, 'todoTriage', 'incident'],
    [a.assigned, 'todoIncident', 'incident'],
  ] as const)
    for (const i of list?.items ?? []) {
      if (out.some((w) => w.key === `i${i.id}`)) continue;
      add({ key: `i${i.id}`, what, title: i.descriptionExcerpt, sub: i.reference, due: day(i.status === 'new' ? i.triageDueAt : i.closeDueAt), at: i.status === 'new' ? i.triageDueAt : i.closeDueAt, born: i.reportedAt, late: !!i.overdue, tone: i.isSentinel || i.harmLevel === 'severe' || i.harmLevel === 'death' ? 'critical' : 'warn', icon, go: { name: 'Incident', params: { id: i.id } } });
    }

  const rank = (w: Work) => (w.now ? 0 : w.late ? 1 : 2);
  return out.sort((x, y) => rank(x) - rank(y) || (x.due ?? '9').localeCompare(y.due ?? '9') || x.key.localeCompare(y.key));
}

/** How it stands: late; to do now or within the week; or in good time. */
export const moodOf = (w: Work, today: string): Mood => (w.late ? 'late' : w.now || (w.due !== null && daysBetween(today, w.due) <= 7) ? 'waiting' : 'calm');
/** The light's own: that of the most pressing thing in it. */
export const moodOfAll = (work: Work[], today: string): Mood => (['late', 'waiting'] as const).find((m) => work.some((w) => moodOf(w, today) === m)) ?? 'calm';

/** Whose figures to ask for: the whole organization, or, for someone who answers for some departments, one of those. */
export function figuresOf(session: Session, asked?: string | null) {
  const reach = session.scope['reports.view'];
  const mine = Array.isArray(reach) ? reach : null;
  const unit = asked && (!mine || mine.includes(asked)) ? asked : mine ? (session.user.orgUnitId && mine.includes(session.user.orgUnitId) ? session.user.orgUnitId : (mine[0] ?? null)) : null;
  const covers = (p: string) => session.scope[p] === 'all' || (unit !== null && Array.isArray(session.scope[p]) && (session.scope[p] as string[]).includes(unit));
  return { unit, units: mine, query: unit ? `&unitId=${unit}` : '', incidents: covers('incidents.view') || covers('incidents.triage') };
}

/** What the list of work already holds. */
const listed = ['policy_acknowledgement', 'action', 'training_due'];
/** The next dates that are not already on the list of work. */
export const comingUp = (calendar: CalendarAnswer | undefined, days: number) =>
  (calendar?.items ?? []).filter((i) => !listed.includes(i.kind) && i.state !== 'done' && i.date >= calendar!.today && daysBetween(calendar!.today, i.date) <= days);
