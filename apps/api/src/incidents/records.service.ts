import { createHash } from 'node:crypto';
import { BadRequestException, Injectable, UnprocessableEntityException } from '@nestjs/common';
import { TenantDb } from '../database/tenant-db.service.js';
import type { AuthContext } from '../identity/auth.service.js';
import { ProvisioningService } from '../identity/provisioning.service.js';
import { pickText, type Locale, type Localized } from '../i18n/locales.js';
import { profileOf } from '../i18n/profiles.js';
import { dayOf, momentIn } from '../i18n/time-zones.js';
import { csv, csvFileName } from '../policies/csv.js';
import { PdfRenderer } from '../policies/pdf/renderer.js';
import { reportsWording } from '../reports/wording/index.js';
import { IncidentActionsService } from './incident-actions.service.js';
import { IncidentsService, type ListInput } from './incidents.service.js';
import { IncidentNotices } from './notices.service.js';
import { LinkedIncidents } from './linked-incidents.js';
import { incidentRecordHtml, incidentRecordWording, type PrintedIncident, type PrintedIncidentAction } from './record-pdf.js';

/** The most rows one CSV of the incident list holds: past it, 422 `too_many_rows`; narrow the filters. */
export const INCIDENTS_CSV_LIMIT = 10_000;

/**
 * An incident printed, and the incident list exported (quality review 8,
 * should-fix 1). Each reads through the incidents' own routes' rules: the
 * record is what `GET /incidents/:id` gives this reader, with its
 * redactions; the list is what `GET /incidents` gives them, with its
 * filters. Both audited, never with the text of a filter.
 */
@Injectable()
export class IncidentRecords {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly provisioning: ProvisioningService,
    private readonly incidents: IncidentsService,
    private readonly actions: IncidentActionsService,
    private readonly linked: LinkedIncidents,
    private readonly renderer: PdfRenderer,
    private readonly notices: IncidentNotices,
  ) {}

  /** The most rows one CSV holds; a test lowers it. */
  limit = INCIDENTS_CSV_LIMIT;

  private localeOf(auth: AuthContext, asked?: string) {
    const locale = (asked ?? auth.tenant.defaultLocale) as Locale;
    if (!auth.tenant.locales.includes(locale)) throw new BadRequestException({ code: 'language_mismatch', field: 'locale' });
    return locale;
  }

  /** `GET /incidents/:id/pdf`: 404 to whoever may not read it, as the detail. Audited (`incident_printed`). */
  async pdf(auth: AuthContext, id: string, input: { locale?: string }, ip: string | null) {
    const locale = this.localeOf(auth, input.locale);
    const incident = (await this.incidents.get(auth, id)) as unknown as PrintedIncident;
    // Its actions and linked risks, for those who see it in full (as its page shows them).
    const full = incident.access === 'full';
    const actions = full ? await this.actions.list(auth, id) : null;
    const risks = full ? await this.linked.risksOf(auth, id).catch(() => null) : null;
    // Its external notifications (incident-notifications.md), for those who see it in full.
    const notices = full ? (await this.notices.get(auth, id)).items : null;
    const today = dayOf(new Date(), auth.tenant.timeZone);
    const body = await this.renderer.render(
      incidentRecordHtml(
        incident,
        {
          actions: (actions?.items ?? []) as unknown as PrintedIncidentAction[],
          people: (actions as { people?: Record<string, Localized> } | null)?.people ?? {},
          risks,
          notices,
        },
        {
          locale,
          profile: profileOf(auth.tenant),
          defaultLocale: auth.tenant.defaultLocale,
          organization: auth.tenant.name as Localized,
          zone: auth.tenant.timeZone,
          today,
          printedBy: auth.user.name,
          fontFaces: this.renderer.fontFaces,
        },
      ),
      auth.tenant,
    );
    const sha256 = createHash('sha256').update(body).digest('hex');
    // Printed by whoever sees it only as its reporter: that says who
    // reported, so the entry is masked as the report is (security review
    // 31, H1). One who handles it prints it by name, as on the timeline.
    const byReporter = incident.access === 'reporter';
    const pages = (body.toString('latin1').match(/\/Type\s*\/Page[^s]/g) ?? []).length;
    await this.tenantDb.withTenant(auth.tenant.id, (tx) =>
      this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'incident_printed', 'incident', id, { locale, pages, sha256, ...(byReporter && { byReporter }) }, ip),
    );
    return { body, sha256, fileName: `${incident.reference ?? 'incident'}-${locale}.pdf` };
  }

  /**
   * `GET /incidents/export.csv`: the incident list as filtered, as the list
   * gives it to this reader (the same rows, the same redactions), through
   * `csvCell`. More than INCIDENTS_CSV_LIMIT rows: 422 `too_many_rows`. Audited
   * (`incidents_exported`) with the filters' names, never their values.
   */
  async csv(auth: AuthContext, input: Omit<ListInput, 'page' | 'pageSize'> & { locale?: string }, filterNames: string[], ip: string | null) {
    const { locale: asked, ...filters } = input;
    const locale = this.localeOf(auth, asked);
    const w = incidentRecordWording(locale, profileOf(auth.tenant));
    const r = reportsWording(locale, profileOf(auth.tenant));
    const pick = (v: Localized | null | undefined) => (v ? pickText(v, locale, auth.tenant.defaultLocale) : '');
    const moment = (v: Date | string | null | undefined) => (v ? momentIn(new Date(v), auth.tenant.timeZone) : '');
    // One read, in one transaction, so a report filed meanwhile cannot
    // shift a page; one row past the limit, to know it was passed. A file
    // is never cut short: past the limit it is refused, and the reader
    // narrows the filters (security review 31, L2).
    const { items } = await this.incidents.list(auth, { ...filters, page: 1, pageSize: this.limit + 1 } as ListInput);
    if (items.length > this.limit) throw new UnprocessableEntityException({ code: 'too_many_rows', limit: this.limit });
    const rows = items.map((i) => [
      i.reference,
      r.types[i.type as keyof typeof r.types] ?? i.type,
      pick(i.category.name),
      pick(i.orgUnit.name),
      i.ownerUnit?.id ? pick(i.ownerUnit.name) : '',
      moment(i.occurredAt),
      moment(i.reportedAt),
      r.harm[i.harmLevel as keyof typeof r.harm] ?? i.harmLevel,
      i.isSentinel ? w.yes : w.no,
      w.statuses[i.status as keyof typeof w.statuses] ?? i.status,
      moment(i.triageDueAt),
      moment(i.closeDueAt),
      i.overdue ? w.yes : '',
      i.descriptionExcerpt,
      i.duplicateOf ?? '',
    ]);
    const body = csv(
      [w.reference, w.type, w.category, w.place, w.handledBy, w.occurred, w.reported, w.harm, w.sentinel, w.status, w.triageDue, w.closeDue, w.overdue, w.excerpt, w.duplicateOf],
      rows,
    );
    await this.tenantDb.withTenant(auth.tenant.id, (tx) =>
      this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'incidents_exported', 'tenant', auth.tenant.id, { filters: filterNames.sort(), locale, rows: rows.length }, ip),
    );
    return { body, fileName: csvFileName('incidents', dayOf(new Date(), auth.tenant.timeZone)) };
  }
}
