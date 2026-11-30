import { figureLines, figureValues, type Figures } from './prompts.js';

const base: Figures = {
  counts: { new: 1, triaged: 0, inProgress: 0, awaitingSignOff: 0, overdueTriage: 0, overdueClosure: 0, assignedToMe: 0 },
  reportedThisMonth: { incident: 1 },
  reportedLastMonth: {},
  lastMonthByCategory: {},
  categoryNames: { falls: { en: 'Falls', ar: 'السقوط' } },
  byUnitAndCategory: {
    thisMonth: [{ unitCode: 'WA', categoryCode: 'falls', count: 3 }],
    sixMonths: [{ unitCode: 'WA', categoryCode: 'falls', count: 11 }],
  },
  unitNames: { WA: { en: 'Ward A', ar: 'الجناح أ' } },
  risks: null,
};
const period = { thisMonthFrom: '2026-11-01', lastMonth: '2026-10', sixMonthsFrom: '2026-06' };

describe('the assistant’s figures (quality review 4, A4)', () => {
  it('counts by unit and category, named in the conversation’s language, for this month and six', () => {
    const en = figureLines(base, period, 'en', 'en');
    expect(en.by_unit_and_category_this_month).toContain('Ward A (WA) / Falls (falls) 3');
    expect(en.by_unit_and_category_six_months).toContain('from 2026-06 (six months)');
    expect(en.by_unit_and_category_six_months).toContain('Ward A (WA) / Falls (falls) 11');
    expect(figureLines(base, period, 'ar', 'en').by_unit_and_category_this_month).toContain('الجناح أ (WA) / السقوط (falls) 3');
    expect(figureValues(base, period).by_unit_and_category_this_month).toEqual({
      from: '2026-11-01',
      cells: [{ unit: { en: 'Ward A', ar: 'الجناح أ' }, category: { en: 'Falls', ar: 'السقوط' }, count: 3 }],
    });
  });

  it('gives the risk register only within reach, by reference, band and unit, never a title', () => {
    expect(figureLines(base, period, 'en', 'en')).not.toHaveProperty('risk_register');
    expect(figureValues(base, period).risk_register).toBeNull();
    const withRisks: Figures = {
      ...base,
      risks: {
        open: 4,
        byBand: { high: 1, extreme: 1, low: 2 },
        aboveToleranceNotAddressed: 1,
        reviewsOverdue: 2,
        beforeCommittees: 1,
        highest: [{ reference: 'RSK-2026-00003', band: 'extreme', score: 20, unitCode: 'WA', unitName: { en: 'Ward A' }, nextReviewOn: null }],
      },
    };
    const line = figureLines(withRisks, period, 'en', 'en').risk_register!;
    expect(line).toContain('Open risks on the register within your reach: 4');
    expect(line).toContain('past their review date: 2');
    expect(line).toContain('RSK-2026-00003 extreme 20 Ward A (WA)');
  });
});
