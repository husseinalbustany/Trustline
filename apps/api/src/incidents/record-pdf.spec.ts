import { incidentRecordHtml, INCIDENT_RECORD_WORDING, type PrintedIncident } from './record-pdf.js';

/** Language review 20: H2, M1, M4 and the status change's from/to. */
describe('the incident record PDF', () => {
  const incident: PrintedIncident = {
    reference: 'INC-2026-0001',
    type: 'incident',
    category: { name: { en: 'Falls' } },
    orgUnit: { name: { en: 'Ward A' } },
    ownerUnit: null,
    occurredAt: '2026-11-01T08:00:00Z',
    reportedAt: '2026-11-01T09:00:00Z',
    harmLevel: 'none',
    isSentinel: false,
    status: 'in_progress',
    description: 'First paragraph.\n\nSecond paragraph.',
    immediateAction: null,
    closureSummary: null,
    rejectionReason: null,
    closedAt: null,
    reporter: null,
    reporterShown: true,
    assignedTo: null,
    triageDueAt: null,
    closeDueAt: null,
    access: 'full',
    investigation: null,
    events: [
      { kind: 'reported', occurredAt: '2026-11-01T09:00:00Z', actor: null, byReporter: true },
      { kind: 'status_changed', occurredAt: '2026-11-02T09:00:00Z', actor: null, byReporter: false, fromStatus: 'triaged', toStatus: 'in_progress' },
      { kind: 'sign_off_requested', occurredAt: '2026-11-03T09:00:00Z', actor: null, byReporter: false },
    ],
    comments: [{ author: { id: 'u1', name: { en: 'Sam Example' } }, byReporter: false, body: 'A comment.', visibility: 'internal', createdAt: '2026-11-02T10:00:00Z' }],
  };
  const print = (locale: 'en' | 'ar' | 'fr') =>
    incidentRecordHtml(
      incident,
      { actions: [], people: {}, risks: null },
      { locale, defaultLocale: 'en', organization: { en: 'Demo Hospital' }, zone: 'UTC', today: '2026-12-03', printedBy: { en: 'Pat Example' }, fontFaces: '' },
    );

  it.each(['en', 'ar', 'fr'] as const)('heads the timeline with when, by and the step (%s)', (locale) => {
    const w = INCIDENT_RECORD_WORDING[locale];
    expect(print(locale)).toContain(`<th scope="col">${w.when}</th><th scope="col">${w.by}</th><th scope="col">${w.event}</th>`);
  });

  it('calls the Arabic step «الخطوة», not a corrective action', () => {
    expect(INCIDENT_RECORD_WORDING.ar.event).toBe('الخطوة');
  });

  it('prints a status change with its from and to, in the screen’s words', () => {
    expect(print('en')).toContain('Status changed from “Triaged” to “In progress”');
    expect(print('ar')).toContain('تغيير الحالة من «تم الفرز» إلى «قيد المعالجة»');
    expect(print('fr')).toContain('Statut passé de «\u00a0Trié\u00a0» à «\u00a0En cours\u00a0»');
  });

  it('uses the screen’s words for sign-off and a member of staff', () => {
    expect(print('en')).toContain('Sign-off requested for closure');
    expect(print('en')).toContain('A member of staff');
    expect(print('ar')).toContain('طلب اعتماد الإغلاق');
    expect(print('ar')).toContain('أحد الموظفين');
    expect(print('fr')).toContain('Demande de validation de la clôture');
    expect(print('fr')).toContain('Un membre du personnel');
  });

  it('gives typed text its own direction and isolates the name in a comment’s meta line', () => {
    const html = print('ar');
    expect(html).toContain('<p dir="auto">First paragraph.</p><p dir="auto">Second paragraph.</p>');
    expect(html).toContain('<p dir="auto">A comment.</p>');
    expect(html).toContain('⁨Sam Example⁩');
  });

  it.each(['en', 'ar', 'fr'] as const)('prints a duplicate’s incident kept, the reports joined to one, and the marking steps (%s)', (locale) => {
    const w = INCIDENT_RECORD_WORDING[locale];
    const html = (extra: Partial<PrintedIncident>) =>
      incidentRecordHtml(
        { ...incident, ...extra },
        { actions: [], people: {}, risks: null },
        { locale, defaultLocale: 'en', organization: { en: 'Demo Hospital' }, zone: 'UTC', today: '2026-12-03', printedBy: { en: 'Pat Example' }, fontFaces: '' },
      );
    const duplicate = html({
      status: 'duplicate',
      duplicateOf: { reference: 'INC-2026-00007', status: 'in_progress' },
      events: [{ kind: 'marked_duplicate', occurredAt: '2026-11-04T09:00:00Z', actor: null, byReporter: false }],
    });
    expect(duplicate).toContain(w.statuses.duplicate);
    expect(duplicate).toContain(w.duplicateOf);
    expect(duplicate).toContain('INC-2026-00007');
    expect(duplicate).toContain(w.statuses.in_progress);
    expect(duplicate).toContain(w.events.marked_duplicate);
    const kept = html({ duplicates: [{ reference: 'INC-2026-00008' }, { reference: 'INC-2026-00009' }] });
    expect(kept).toContain(w.alsoReportedAs);
    expect(kept).toMatch(/INC-2026-00008.*(, |، ).*INC-2026-00009/);
    // Nothing of either when there is none.
    expect(print(locale)).not.toContain(`<th scope="row">${w.duplicateOf}</th>`);
    expect(print(locale)).not.toContain(`<th scope="row">${w.alsoReportedAs}</th>`);
  });

  it.each(['en', 'ar', 'fr'] as const)('prints "Also reported as" as a table: time, reporter, who joined it and when, the reason only where the reporter is told (%s)', (locale) => {
    const w = INCIDENT_RECORD_WORDING[locale];
    const html = incidentRecordHtml(
      {
        ...incident,
        duplicates: [
          { reference: 'INC-2026-00011', reportedAt: '2026-11-02T08:00:00Z', reporterShown: true, reporter: { id: 'u2', name: { en: 'Lee Example' } }, markedAt: '2026-11-02T12:00:00Z', markedBy: { id: 'u1', name: { en: 'Sam Example' } }, reason: 'Same fall, second witness' },
          { reference: 'INC-2026-00012', reportedAt: '2026-11-02T09:00:00Z', reporterShown: false, reporter: null, markedAt: '2026-11-02T12:30:00Z', markedBy: { id: 'u1', name: { en: 'Sam Example' } }, reason: 'Named someone' },
        ],
        events: [{ kind: 'duplicate_joined', occurredAt: '2026-11-02T12:00:00Z', actor: null, byReporter: false, details: { duplicateReference: 'INC-2026-00011' } }],
      },
      { actions: [], people: {}, risks: null },
      { locale, defaultLocale: 'en', organization: { en: 'Demo Hospital' }, zone: 'UTC', today: '2026-12-03', printedBy: { en: 'Pat Example' }, fontFaces: '' },
    );
    expect(html).toContain(`<h2>${w.alsoReportedAs}</h2>`);
    for (const head of [w.joinedBy, w.joinedAt, w.reason]) expect(html).toContain(`<th scope="col">${head}</th>`);
    expect(html).toContain('Same fall, second witness');
    expect(html).toContain('Lee Example');
    expect(html).toContain(w.notShown);
    expect(html).not.toContain('Named someone');
    expect(html).toContain(w.events.duplicate_joined.replace('{reference}', '').trim().split(' ')[0]);
  });

  it.each(['en', 'ar', 'fr'] as const)('prints the external notifications, sent, pending and not required, without their notes (%s)', (locale) => {
    const w = INCIDENT_RECORD_WORDING[locale];
    const html = incidentRecordHtml(
      incident,
      {
        actions: [],
        people: {},
        risks: null,
        notices: [
          { recipientType: 'card_brand', name: 'Visa', dueAt: '2026-11-04T09:00:00Z', status: 'sent', sentAt: '2026-11-03T10:00:00Z', method: 'portal', theirReference: 'VGRI-1' },
          { recipientType: 'acquirer', name: 'Acquirer', dueAt: '2026-11-02T09:00:00Z', status: 'pending', sentAt: null, method: null, theirReference: null, overdue: true },
          { recipientType: 'data_protection_authority', name: 'DPA', dueAt: '2026-11-04T09:00:00Z', status: 'not_required', sentAt: null, method: null, theirReference: null },
        ],
      },
      { locale, defaultLocale: 'en', organization: { en: 'Example' }, zone: 'UTC', today: '2026-12-03', printedBy: { en: 'Pat Example' }, fontFaces: '' },
    );
    expect(html).toContain(w.notices);
    expect(html).toContain(`Visa (${w.recipientTypes.card_brand})`);
    expect(html).toContain(w.methods.portal);
    expect(html).toContain('VGRI-1');
    expect(html).toContain(w.noticePending);
    expect(html).toContain(w.overdue);
    expect(html).toContain(w.noticeNotRequired);
    // None: said so; not given (a reader not shown it): no section.
    expect(incidentRecordHtml(incident, { actions: [], people: {}, risks: null, notices: [] }, { locale, defaultLocale: 'en', organization: { en: 'Example' }, zone: 'UTC', today: '2026-12-03', printedBy: { en: 'Pat' }, fontFaces: '' })).toContain(w.noNotices);
    expect(print(locale)).not.toContain(w.notices);
  });
});
