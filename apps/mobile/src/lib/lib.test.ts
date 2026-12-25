import { addMonths, agoText, dayOf, dayText, initials, pick, timeText } from './format';
import { comingUp, figuresOf, workOf } from './today';
import { deadlineOf, stagesOf } from './incident';
import { translate } from '../words';
import type { Session } from '../api/types';

const now = new Date('2026-12-25T22:30:00Z');
const session = { user: { id: 'me', orgUnitId: 'ward' }, tenant: { timeZone: 'Asia/Beirut' }, scope: {} } as unknown as Session;

describe('dates and names', () => {
  it('are on the hospital’s clock, not the phone’s', () => {
    expect(dayOf(now, 'Asia/Beirut')).toBe('2026-12-26');
    expect(dayOf(now, 'Europe/Paris')).toBe('2026-12-25');
    expect(timeText(now, 'ar', 'Asia/Beirut')).toBe('00:30');
  });
  it('say how long ago, and until when, in each language', () => {
    const at = (minutes: number) => new Date(now.getTime() + minutes * 60_000);
    expect([0, -1, -120, -1440, -4320, 2880].map((m) => agoText(at(m), 'en', now))).toEqual(['just now', '1 minute ago', '2 hours ago', 'yesterday', '3 days ago', 'in 2 days']);
    expect(agoText(at(-120), 'ar', now)).toBe('قبل ساعتين');
    expect(agoText(at(2880), 'fr', now)).toBe('dans 2 jours');
  });
  it('do without what phones’ engine lacks', () => {
    const { RelativeTimeFormat } = Intl;
    Object.assign(Intl, { RelativeTimeFormat: undefined });
    try {
      expect(agoText('2026-12-25T20:30:00Z', 'en', now)).toBe('2 hours ago');
    } finally {
      Object.assign(Intl, { RelativeTimeFormat });
    }
  });
  it('go over the end of a year', () => {
    expect([addMonths('2026-12', 1), addMonths('2027-01', -1), addMonths('2026-12', -12)]).toEqual(['2027-01', '2026-12', '2025-12']);
    expect(dayText('2028-01-04', 'en', '2026-12-25')).toContain('2028');
  });
  it('fall back to a language the text has', () => {
    expect(pick({ fr: 'Chute' } as never, 'ar')).toBe('Chute');
    expect(initials('Dr Hana Saab')).toBe('H S');
  });
});

describe('the day’s work', () => {
  it('puts what happens now first, then what is late, then the rest by day, and leaves out what is done', () => {
    const work = workOf(
      {
        actions: { items: [
          { id: 'a', ownerId: 'me', status: 'open', title: 'Later', reference: 'ACT-1', dueOn: '2027-01-05', overdue: false },
          { id: 'b', ownerId: 'me', status: 'in_progress', title: 'Late', reference: 'ACT-2', dueOn: '2026-12-01', overdue: true },
          { id: 'c', ownerId: 'someone', status: 'open', title: 'Not mine', reference: 'ACT-3', dueOn: '2026-12-01', overdue: true },
          { id: 'd', ownerId: 'me', status: 'completed', title: 'Done', reference: 'ACT-4', dueOn: '2026-12-01', overdue: false },
        ] } as never,
        sessions: { items: [
          { id: 's', course: { name: 'Fire' }, status: 'signing', startsAt: '2026-12-25T22:00:00Z', endsAt: '2026-12-25T23:00:00Z', me: null },
          { id: 'x', course: { name: 'Signed' }, status: 'signing', startsAt: '2026-12-25T22:00:00Z', endsAt: '2026-12-25T23:00:00Z', me: { state: 'enrolled', attendance: { signedAt: '2026-12-25T22:10:00Z' } } },
        ] } as never,
      },
      session,
      now,
    );
    expect(work.map((w) => w.title)).toEqual(['Fire', 'Late', 'Later']);
    expect(work.map((w) => w.late)).toEqual([false, true, false]);
  });
  it('takes the calendar’s next days only', () => {
    expect(comingUp(undefined, 14)).toEqual([]);
  });
});

describe('whose figures', () => {
  const as = (scope: Record<string, unknown>) => ({ ...session, scope }) as unknown as Session;
  it('are the whole organization’s for who answers for it', () => {
    expect(figuresOf(as({ 'reports.view': 'all', 'incidents.view': 'all' }))).toMatchObject({ unit: null, query: '', incidents: true });
  });
  it('are one department’s for who answers for some, never one outside them', () => {
    const mine = as({ 'reports.view': ['icu', 'ward'], 'incidents.view': ['icu'] });
    expect(figuresOf(mine)).toMatchObject({ unit: 'ward', query: '&unitId=ward', incidents: false });
    expect(figuresOf(mine, 'icu')).toMatchObject({ unit: 'icu', incidents: true });
    expect(figuresOf(mine, 'pharmacy').unit).toBe('ward');
  });
});

describe('an incident’s line from report to close', () => {
  const t = translate('en');
  it('stands where the case stands', () => {
    const { stages, at } = stagesOf({ status: 'new', access: 'full' } as never, t);
    expect(stages.length).toBeGreaterThanOrEqual(4);
    expect(at).toBe(0);
  });
  it('counts to triage first, then to the close', () => {
    const i = { status: 'new', triageDueAt: '2026-12-25T10:00:00Z', closeDueAt: '2027-01-25T10:00:00Z', overdue: 'triage' } as never;
    expect(deadlineOf(i, now)).toMatchObject({ kind: 'triage', late: true });
    expect(deadlineOf({ ...(i as object), status: 'triaged', overdue: null } as never, now)).toMatchObject({ kind: 'closure', late: false });
  });
});
