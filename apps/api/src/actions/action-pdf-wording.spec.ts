import { ACTION_PDF_WORDING, actionPdfHtml, type PrintedAction } from './action-pdf.js';

const action = (over: Partial<PrintedAction> = {}): PrintedAction => ({
  reference: 'ACT-2026-00031',
  title: { en: 'Fit alarms', ar: 'تركيب أجهزة إنذار' },
  description: null,
  sourceType: 'standalone',
  source: null,
  ownerId: 'u1',
  orgUnitId: null,
  dueOn: '2026-12-20',
  originalDueOn: '2026-12-20',
  strength: 'stronger',
  hierarchy: null,
  status: 'completed',
  overdue: false,
  createdBy: 'u1',
  createdAt: '2026-12-01T10:00:00Z',
  completedAt: '2026-12-02T10:00:00Z',
  completedBy: 'u1',
  completionNote: 'Fitted on the ward.',
  evidenceReference: 'WO-17',
  checkRequired: false,
  checkDueOn: '2027-03-02',
  effectiveness: null,
  verifiedBy: null,
  verifiedAt: null,
  verificationNote: null,
  cancelReason: null,
  events: [{ kind: 'updated', actorId: 'u1', occurredAt: '2026-12-01T11:00:00Z', details: { title: {}, dueOn: {} }, note: { text: 'Moved.', corrected: true } }],
  earlier: [],
  people: { u1: { en: 'Mona', ar: 'منى' } },
  units: {},
  ...over,
});
const render = (locale: 'en' | 'ar' | 'fr') =>
  actionPdfHtml(action(), { locale, defaultLocale: 'en', organization: { en: 'Hospital' }, zone: 'UTC', today: '2026-12-02', printedBy: { en: 'Rami' }, fontFaces: '' });

/** Language review 19 (M8, M9 and the PDF's Low items) on the printed action. */
describe('the printed action’s wording, language review 19', () => {
  it('isolates what people typed, and joins lists as each language does', () => {
    const ar = render('ar');
    expect(ar).toContain('<p dir="auto">Fitted on the ward.</p>');
    expect(ar).toContain('<bdi>WO-17</bdi>');
    expect(ar).toContain('العنوان، موعد الاستحقاق');
    expect(render('en')).toContain('title, due date');
  });

  it('uses no gendered verb before a name in Arabic, and the reviewed words in French and English', () => {
    expect(ACTION_PDF_WORDING.ar.createdBy).toBe('جهة الإضافة');
    expect(ACTION_PDF_WORDING.ar.completedBy).toBe('جهة الإنجاز');
    expect(render('ar')).toContain('(صُحِّح)');
    const fr = render('fr');
    expect(fr).toContain('Champs modifiés :');
    expect(fr).toContain('Réalisée le');
    expect(fr).toContain('(correction apportée)');
    expect(render('en')).toContain('Not done yet.');
  });
});
