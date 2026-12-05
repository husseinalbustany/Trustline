import { CALENDAR_MOST, settle, type CalendarItem } from './calendar.service.js';

const item = (date: string, kind: CalendarItem['kind'], title: string): CalendarItem => ({ kind, id: `${date}-${kind}-${title}`, date, title, state: 'due', mine: false, path: '/' });

describe('calendar: one list of every kind', () => {
  it('sorts by date, then kind, then title', () => {
    const { items, truncated } = settle([item('2026-12-09', 'action', 'B'), item('2026-12-08', 'risk_review', 'A'), item('2026-12-09', 'action', 'A'), item('2026-12-09', 'control_check', 'Z')]);
    expect(items.map((i) => i.id)).toEqual(['2026-12-08-risk_review-A', '2026-12-09-action-A', '2026-12-09-action-B', '2026-12-09-control_check-Z']);
    expect(truncated).toBe(false);
  });

  it('keeps the earliest 1000 and says some were left out', () => {
    const days = Array.from({ length: CALENDAR_MOST + 1 }, (_, n) => new Date(Date.UTC(2026, 0, 1) + n * 3_600_000 * 24).toISOString().slice(0, 10));
    const exactly = settle(days.slice(0, CALENDAR_MOST).map((d) => item(d, 'action', 'x')));
    expect(exactly.items).toHaveLength(CALENDAR_MOST);
    expect(exactly.truncated).toBe(false);
    const over = settle([...days].reverse().map((d) => item(d, 'action', 'x')));
    expect(over.items).toHaveLength(CALENDAR_MOST);
    expect(over.truncated).toBe(true);
    expect(over.items[0].date).toBe(days[0]);
    expect(over.items.at(-1)!.date).toBe(days[CALENDAR_MOST - 1]);
  });
});
