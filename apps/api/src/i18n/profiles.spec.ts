import { detailLines } from '../audit/details.js';
import { AUDIT_OVERRIDES, AUDIT_WORDING, auditWording } from '../audit/wording/index.js';
import { confirmPage, donePage, invalidPage } from '../email/pages.js';
import { renderMail, type MailEnvelope } from '../email/render.js';
import { EXPORT_OVERRIDES, EXPORT_WORDING, exportWording } from '../exports/wording/index.js';
import { emailWording, WORDING, WORDING_OVERRIDES } from '../email/wording/index.js';
import { INCIDENT_RECORD_OVERRIDES, INCIDENT_RECORD_WORDING, incidentRecordHtml, incidentRecordWording, type PrintedIncident } from '../incidents/record-pdf.js';
import type { ReportContent } from '../investigations/report-content.js';
import { REPORT_OVERRIDES, REPORT_WORDING, reportPdfHtml, reportWording } from '../investigations/report-pdf.js';
import { reportsWording } from '../reports/wording/index.js';
import { SUPPORTED_LOCALES, type Locale } from './locales.js';
import { DEFAULT_PROFILE, overrideProblems, profileOf, type IndustryProfile } from './profiles.js';

/**
 * Industry profiles (docs/specs/industry-profiles.md, decision 9): the
 * API's own wording (emails, the audit trail, the incident and
 * investigation PDFs; the packs' and the reports' in their own specs)
 * says the information security terms to an infosec client, and is the
 * same as ever to a healthcare one.
 */
describe('API wording by industry profile', () => {
  it('reads the profile from the client, healthcare when it has none', () => {
    expect(profileOf({ defaultLocale: 'en' })).toBe('healthcare');
    expect(profileOf({ industryProfile: 'infosec' })).toBe('infosec');
    expect(profileOf({ industryProfile: 'banking' })).toBe(DEFAULT_PROFILE);
    expect(profileOf(null)).toBe('healthcare');
  });

  it('has the same override keys in every language, each one a key of the base wording', () => {
    expect(overrideProblems(WORDING, WORDING_OVERRIDES)).toEqual([]);
    expect(overrideProblems(AUDIT_WORDING, AUDIT_OVERRIDES)).toEqual([]);
    expect(overrideProblems(INCIDENT_RECORD_WORDING, INCIDENT_RECORD_OVERRIDES)).toEqual([]);
    expect(overrideProblems(REPORT_WORDING, REPORT_OVERRIDES)).toEqual([]);
    expect(overrideProblems(EXPORT_WORDING, EXPORT_OVERRIDES)).toEqual([]);
  });

  it('keeps the placeholders of what it overrides', () => {
    const holes = (t: string) => (t.match(/\{[a-z]+\}/gi) ?? []).sort().join(',');
    for (const locale of SUPPORTED_LOCALES) {
      const base = WORDING[locale];
      const mine = emailWording(locale, 'infosec');
      for (const kind of ['incident_reported', 'incident_handed_over', 'sentinel_flagged', 'sentinel_without_investigation', 'sentinel_untracked_past_deadline'] as const) {
        expect(holes(mine.immediate[kind].subject)).toBe(holes(base.immediate[kind].subject));
        expect(holes(mine.immediate[kind].body)).toBe(holes(base.immediate[kind].body));
      }
      expect(holes(mine.weeklyInvestigations.untracked)).toBe(holes(base.weeklyInvestigations.untracked));
    }
  });

  it('leaves every healthcare wording exactly as it was', () => {
    for (const locale of SUPPORTED_LOCALES) {
      expect(emailWording(locale, 'healthcare')).toEqual(WORDING[locale]);
      expect(auditWording(locale, 'healthcare')).toEqual(AUDIT_WORDING[locale]);
      expect(incidentRecordWording(locale, 'healthcare')).toEqual(INCIDENT_RECORD_WORDING[locale]);
      expect(reportWording(locale, 'healthcare')).toEqual(REPORT_WORDING[locale]);
      expect(exportWording(locale, 'healthcare')).toEqual(EXPORT_WORDING[locale]);
    }
  });

  describe('emails', () => {
    const envelope = (locale: Locale, profile?: IndustryProfile): MailEnvelope => ({
      locale,
      ...(profile && { profile }),
      organization: 'Example Organization',
      unsubscribe: null,
      preferencesHref: null,
    });
    const flagged = { category: 'immediate' as const, kind: 'sentinel_flagged' as const, reference: 'INC-2026-00042', href: 'https://trustline.example/en/incidents/x' };
    const weekly = { category: 'weekly_digest' as const, topic: 'investigations' as const, investigationsOverdue: 1, sentinelUntracked: 2, href: 'https://trustline.example/en/investigations' };

    it('says "sentinel event" to healthcare, as before, and "major incident" to infosec', () => {
      for (const profile of [undefined, 'healthcare'] as const) {
        const mail = renderMail(flagged, envelope('en', profile));
        expect(mail.subject).toBe('Incident INC-2026-00042 is now a sentinel event');
        expect(renderMail(weekly, envelope('en', profile)).text).toContain('Sentinel events past their deadline with no investigation: 2');
      }
      const mail = renderMail(flagged, envelope('en', 'infosec'));
      expect(mail.subject).toBe('Incident INC-2026-00042 is now a major incident');
      expect(mail.text).not.toMatch(/sentinel/i);
      expect(mail.html).not.toMatch(/sentinel/i);
      const digest = renderMail(weekly, envelope('en', 'infosec'));
      expect(digest.subject).toBe('Investigations overdue and major incidents with no investigation');
      expect(digest.text).toContain('Major incidents past their deadline with no investigation: 2');
      expect(renderMail(flagged, envelope('fr', 'infosec')).subject).toBe('L’incident INC-2026-00042 est désormais un incident majeur');
      expect(renderMail(flagged, envelope('ar', 'infosec')).text).toContain('حادث كبير');
      expect(renderMail(flagged, envelope('ar', 'infosec')).text).not.toContain('جسيم');
    });
  });

  describe('serious incidents, and the alerts always sent', () => {
    const envelope = (locale: Locale, profile?: IndustryProfile): MailEnvelope => ({ locale, ...(profile && { profile }), organization: 'Example', unsubscribe: null, preferencesHref: null });
    const serious = { category: 'immediate' as const, kind: 'incident_reported' as const, reference: 'INC-2026-00007', href: 'https://trustline.example/en/incidents/x' };

    it('alerts a serious incident to healthcare, a high or critical one to infosec', () => {
      expect(renderMail(serious, envelope('en')).subject).toBe('Serious incident reported: INC-2026-00007');
      expect(renderMail(serious, envelope('en', 'healthcare')).subject).toBe('Serious incident reported: INC-2026-00007');
      const mail = renderMail(serious, envelope('en', 'infosec'));
      expect(mail.subject).toBe('High or critical incident reported: INC-2026-00007');
      expect(mail.text).toContain('An incident of high or critical severity, INC-2026-00007, has been reported');
      expect(mail.text).not.toMatch(/serious/i);
      expect(renderMail({ ...serious, kind: 'incident_handed_over' }, envelope('fr', 'infosec')).subject).toBe('Incident de gravité élevée ou critique confié à votre service\u00a0: INC-2026-00007');
      expect(renderMail(serious, envelope('ar', 'infosec')).subject).toContain('بدرجة خطورة مرتفعة أو حرجة');
    });

    it('says on the unsubscribe pages which alerts stay on, in the profile’s terms', () => {
      for (const profile of [undefined, 'healthcare'] as const) {
        expect(confirmPage('en', 'immediate', profile)).toContain('Alerts of serious incidents and sentinel events');
        expect(donePage('en', 'immediate', profile)).toContain('Alerts of serious incidents and sentinel events');
      }
      for (const page of [confirmPage('en', 'immediate', 'infosec'), donePage('en', 'immediate', 'infosec')]) {
        expect(page).toContain('Alerts of high and critical incidents and of major incidents');
        expect(page).not.toMatch(/sentinel|serious/i);
      }
      expect(confirmPage('fr', 'immediate', 'infosec')).toContain('incidents majeurs');
      // Nothing of the organization on a page for a link that is not valid.
      expect(invalidPage('en')).not.toMatch(/sentinel|major/i);
    });
  });

  describe('a full data export', () => {
    it('heads the incident and investigation columns by profile; their values are the audit trail’s', () => {
      expect(exportWording('en').csv.incidents.harm_level).toBe('Harm level');
      expect(exportWording('en', 'infosec').csv.incidents.harm_level).toBe('Severity');
      expect(exportWording('en', 'infosec').csv.incidents.is_sentinel).toBe('Major incident');
      expect(exportWording('fr', 'infosec').csv.investigations.sentinel).toBe('Incident majeur');
      expect(exportWording('en', 'infosec').readme.title).toBe(EXPORT_WORDING.en.readme.title);
      expect(auditWording('en', 'infosec').details.values.death).toBe('Critical');
    });
  });

  describe('the audit trail', () => {
    it('names the severity and its levels, and a major incident, by profile', () => {
      const ctx = (profile: IndustryProfile, locale: Locale = 'en') => ({
        words: auditWording(locale, profile),
        locale,
        profile,
        defaultLocale: 'en',
        names: new Map<string, string>(),
      });
      const triaged = { harmLevel: { from: 'mild', to: 'death' }, isSentinel: { from: false, to: true } };
      const health = detailLines('incident_triaged', triaged, ctx('healthcare')).join('\n');
      expect(health).toContain('Harm level');
      expect(health).toContain('Death');
      expect(health).toContain('Sentinel event');
      const infosec = detailLines('incident_triaged', triaged, ctx('infosec')).join('\n');
      expect(infosec).toContain('Severity');
      expect(infosec).toContain('Low');
      expect(infosec).toContain('Critical');
      expect(infosec).toContain('Major incident');
      expect(infosec).not.toMatch(/harm|death|sentinel/i);
      expect(auditWording('en', 'infosec').actions.incident_sentinel_released).toBe('Major incident requirement released after the flag was taken off');
      expect(auditWording('fr', 'infosec').details.fields.harmLevel).toBe('Gravité');
      // What the profile does not change is the base's.
      expect(auditWording('en', 'infosec').actions.incident_reported).toBe(AUDIT_WORDING.en.actions.incident_reported);
    });

    it('names the measures by profile', () => {
      const line = (profile: IndustryProfile) =>
        detailLines('measure_correction_requested', { measures: ['investigations.sentinel_on_time'] }, { words: auditWording('en', profile), locale: 'en', profile, defaultLocale: 'en', names: new Map() }).join('\n');
      expect(line('healthcare')).toContain(reportsWording('en').measures['investigations.sentinel_on_time']);
      expect(line('infosec')).toContain('Major incidents investigated in time');
    });
  });

  describe('the incident record PDF', () => {
    const incident: PrintedIncident = {
      reference: 'INC-2026-0001',
      type: 'incident',
      category: { name: { en: 'Access' } },
      orgUnit: { name: { en: 'Operations' } },
      ownerUnit: null,
      occurredAt: '2026-11-01T08:00:00Z',
      reportedAt: '2026-11-01T09:00:00Z',
      harmLevel: 'death',
      isSentinel: true,
      status: 'in_progress',
      description: 'What happened.',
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
      events: [],
      comments: [],
    };
    const print = (locale: Locale, profile?: IndustryProfile) =>
      incidentRecordHtml(incident, { actions: [], people: {}, risks: null }, { locale, profile, defaultLocale: 'en', organization: { en: 'Example' }, zone: 'UTC', today: '2026-12-03', printedBy: { en: 'Pat Example' }, fontFaces: '' });

    it('prints the harm level and sentinel event to healthcare, the severity and major incident to infosec', () => {
      for (const profile of [undefined, 'healthcare'] as const) {
        const html = print('en', profile);
        expect(html).toContain('Harm level');
        expect(html).toContain('>Death<');
        expect(html).toContain('Sentinel event');
      }
      const html = print('en', 'infosec');
      expect(html).toContain('Severity');
      expect(html).toContain('>Critical<');
      expect(html).toContain('Major incident');
      expect(html).not.toMatch(/harm level|>death<|sentinel/i);
      expect(print('fr', 'infosec')).toContain('Incident majeur');
      expect(print('ar', 'infosec')).toContain('درجة الخطورة');
    });
  });

  describe('the investigation report PDF', () => {
    const content: ReportContent = {
      reference: 'INV-2026-00001',
      title: { en: 'Card data seen in a log' },
      orgUnitId: null,
      sentinel: true,
      openedOn: '2026-11-02',
      incidents: [{ id: 'i1', reference: 'INC-2026-00001' }],
      team: { lead: { id: 'u1', name: { en: 'Lee Example' } }, members: [] },
      summary: null,
      findings: null,
      conclusions: null,
      timeline: [],
      rootCauses: [],
      contributingFactors: [],
      recommendations: [],
      weakOnly: false,
      sentinelSince: '2026-11-01',
      sentinelDueOn: '2026-12-01',
      sentinelDays: 30,
    };
    const print = (profile?: IndustryProfile, locales: Locale[] = ['en']) =>
      reportPdfHtml({
        locales,
        profile,
        defaultLocale: 'en',
        organization: { en: 'Example' },
        zone: 'UTC',
        today: '2026-12-03',
        unitName: null,
        status: 'in_review',
        approvedAt: null,
        number: 1,
        submittedAt: new Date('2026-11-20T10:00:00Z'),
        contentHash: 'a'.repeat(64),
        content,
        decisions: [],
        fontFaces: '',
      });

    it('prints the sentinel deadline to healthcare, the major incident deadline to infosec', () => {
      for (const profile of [undefined, 'healthcare'] as const) {
        const html = print(profile);
        expect(html).toContain('Sentinel event');
        expect(html).toContain('Sentinel deadline');
      }
      const html = print('infosec');
      expect(html).toContain('Major incident');
      expect(html).toContain('Major incident deadline');
      expect(html).toContain('Days allowed for a major incident');
      expect(html).not.toMatch(/sentinel/i);
      // Two languages side by side: both in the profile's terms.
      const both = print('infosec', ['en', 'fr']);
      expect(both).toContain('Date limite (incident majeur)');
      expect(both).not.toMatch(/sentinel/i);
    });
  });

});
