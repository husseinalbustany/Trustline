import { MINUTES_WORDING, minutesPdfHtml, type SignedMinutes } from './minutes-pdf.js';

const minutes = (over: Partial<SignedMinutes> = {}): SignedMinutes => ({
  reference: 'CMT-2026-00004',
  committee: { name: { en: 'Quality committee', ar: 'لجنة الجودة', fr: 'Comité qualité' } },
  meetingOn: '2026-12-01',
  place: null,
  pack: { number: 'RPT-2026-00011', month: '2026-11' },
  attendees: [
    { name: { en: 'Mona', ar: 'منى', fr: 'Mona' }, status: 'present' },
    { name: { en: 'Sami', ar: 'سامي', fr: 'Sami' }, status: 'present' },
  ],
  inAttendance: [],
  quorum: null,
  preparedBy: null,
  addedAfterSigning: 0,
  mattersArising: [{ reference: 'ACT-2026-00001', title: { en: 'Alarms' }, owner: { name: { en: 'Mona' } }, dueOn: '2026-12-20', status: 'verified', overdue: false }],
  items: [],
  signedBy: { name: { en: 'Sami', ar: 'سامي', fr: 'Sami' } },
  signedAt: '2026-12-01T10:00:00Z',
  contentHash: 'a'.repeat(64),
  ...over,
});
const render = (locale: 'en' | 'ar' | 'fr', m = minutes()) =>
  minutesPdfHtml(m, { locale, defaultLocale: 'en', organization: { en: 'Hospital' }, zone: 'UTC', today: '2026-12-01', fontFaces: '' });

describe('the minutes PDF’s wording (language review 16)', () => {
  it('has the same keys and placeholders in every language', () => {
    const keys = (o: object): string[] => Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' ? keys(v).map((x) => `${k}.${x}`) : [k])).sort();
    const holes = (o: object) => JSON.stringify(o).match(/\{[a-zA-Z]+\}/g)?.sort();
    for (const l of ['ar', 'fr'] as const) {
      expect(keys(MINUTES_WORDING[l])).toEqual(keys(MINUTES_WORDING.en));
      expect(holes(MINUTES_WORDING[l])).toEqual(holes(MINUTES_WORDING.en));
    }
  });

  it('words the pack’s month, a missing pack, the effectiveness check and lists of names as each language does', () => {
    expect(render('en')).toContain('November 2026');
    expect(render('en')).toContain('Effectiveness checked');
    expect(render('fr')).toContain('Efficacité vérifiée');
    expect(render('ar')).toContain('تُحقّق من فعاليته');
    expect(render('ar')).toContain('منى وسامي');
    expect(render('ar')).not.toContain('منى, سامي');
    expect(render('ar')).toContain('تقرير اللجنة');
    expect(render('ar')).not.toContain('الحزمة');
    expect(render('ar', minutes({ pack: null }))).toContain('لا يوجد');
    expect(render('ar')).toContain('التوقيع: سامي، رئاسة اللجنة');
    expect(render('fr')).toContain('présidence du comité');
  });

  it('prints the meeting’s time of day beside its day only when it has one, left to right', () => {
    expect(render('en')).not.toContain('09:30');
    for (const l of ['en', 'ar', 'fr'] as const) expect(render(l, minutes({ startsAtTime: '09:30' }))).toContain(' · ⁦09:30⁩');
  });

  it('names the records an item discussed by their references, in each language', () => {
    const m = minutes({ items: [{ position: 1, title: { en: 'Falls', ar: 'السقوط', fr: 'Chutes' }, discussion: null, decision: null, records: [{ reference: 'INC-2026-00007' }, { reference: 'RSK-2026-00003' }], actions: [] }] });
    expect(render('en', m)).toContain('Records discussed');
    expect(render('en', m)).toMatch(/INC-2026-00007.*RSK-2026-00003/);
    expect(render('fr', m)).toContain('Dossiers examinés');
    expect(render('ar', m)).toContain('السجلات التي نوقشت');
    expect(render('en')).not.toContain('Records discussed');
  });
});
