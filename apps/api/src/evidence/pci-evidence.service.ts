import { createHash } from 'node:crypto';
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, sql } from 'drizzle-orm';
import { lastPerformances } from '../compliance/recorded-later.js';
import { INFOSEC_STARTER_CHECKS } from '../compliance/starters.js';
import type { Transaction } from '../database/client.js';
import { controlChecks, documents, incidentCategories, incidentNotices, incidents, providerResponsibilities, providers, risks, trainingCourses } from '../database/schema.js';
import { TenantDb } from '../database/tenant-db.service.js';
import type { AuthContext } from '../identity/auth.service.js';
import { INFOSEC_STARTER_COURSES, INFOSEC_STARTER_DOCUMENTS, INFOSEC_STARTER_RISKS } from '../identity/infosec-content.js';
import type { Permission } from '../identity/permissions.js';
import { ProvisioningService } from '../identity/provisioning.service.js';
import { covers } from '../identity/scope.js';
import { seenInFull } from '../incidents/visibility.js';
import { riskViewerOf, visible } from '../risks/visibility.js';
import { coursePublished, courseReadable } from '../training/visibility.js';
import type { Locale, Localized } from '../i18n/locales.js';
import { dayOf } from '../i18n/time-zones.js';
import { CSV_CONTENT_TYPE } from '../policies/csv.js';
import { PdfRenderer } from '../policies/pdf/renderer.js';
import type { ModuleCode } from '../subscriptions/modules.js';
import { evidenceCsv, evidencePdfHtml } from './pci-evidence-export.js';

export const EVIDENCE_KINDS = ['document', 'check', 'course', 'risk', 'provider', 'incident'] as const;

/** Where incidents are listed: the plan followed in the event of an incident (12.10.1, examined through past incidents). */
export const INCIDENT_REQUIREMENT = '12.10.1';
export type EvidenceKind = (typeof EVIDENCE_KINDS)[number];

/** The twelve principal requirements of PCI DSS v4.0.1. */
export const PRINCIPAL_REQUIREMENTS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'] as const;

/** A requirement number: 12, 12.10, 12.10.7, 12.5.2.1, A1.2 is not one. */
const NUMBER = /^(?:[1-9]|1[0-2])(?:\.\d{1,2}){0,4}$/;
/** A reference line that names one: "PCI DSS 12.10.7", "PCI DSS v4.0.1 3.2", "PCI DSS requirement 6.2.2". */
const LINE = /^PCI[\s-]*DSS(?:\s+v\d+(?:\.\d+)*)?(?:\s+req(?:uirement)?\.?)?\s+(\d{1,2}(?:\.\d{1,2}){0,4})$/i;

/** The requirement a reference line names, if it names one. */
export function requirementOf(line: string): string | null {
  const text = line.trim();
  const found = NUMBER.test(text) ? text : (LINE.exec(text)?.[1] ?? null);
  return found && NUMBER.test(found) ? found : null;
}

/** Requirement numbers in the standard's order: 2.1 before 2.10, 12.4 before 12.10. */
export function byNumber(a: string, b: string) {
  const x = a.split('.').map(Number);
  const y = b.split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? -1) - (y[i] ?? -1);
    if (d !== 0) return d;
  }
  return 0;
}

/**
 * Who reads each kind of record here: whoever reads all of that kind for
 * the whole organization, with its module on. The page never shows a
 * record its reader could not open (decision 3).
 */
const RULES: Record<EvidenceKind, { module: ModuleCode; permissions: Permission[] }> = {
  // Full sight of documents: every status, drafts too (policies/visibility.ts).
  document: { module: 'policies', permissions: ['policies.view_all', 'policies.manage'] },
  check: { module: 'compliance', permissions: ['compliance.view', 'compliance.manage'] },
  course: { module: 'training', permissions: ['training.view', 'training.manage'] },
  risk: { module: 'risks', permissions: ['risks.view', 'risks.manage'] },
  provider: { module: 'providers', permissions: ['providers.view', 'providers.manage'] },
  // Sight of every incident in full, never of who reported it (incidents/visibility.ts).
  incident: { module: 'incidents', permissions: ['incidents.view', 'incidents.triage'] },
};

/** The numbers the profile's own starting content speaks of: shown even while nothing carries them. */
const KNOWN = [
  ...new Set(
    [...INFOSEC_STARTER_RISKS, ...INFOSEC_STARTER_DOCUMENTS, ...INFOSEC_STARTER_COURSES, ...INFOSEC_STARTER_CHECKS].flatMap((x) => x.requirements).filter((r) => NUMBER.test(r)),
  ),
];

export type EvidenceRecord = {
  kind: EvidenceKind;
  id: string;
  reference: string;
  title: Localized;
  /** The record's own state, as its module names it. */
  status: string;
  /** A check: the day it is next due. A provider: who is responsible for the requirement. */
  nextDueOn?: string | null;
  /**
   * A check: its latest occurrence performed, signed or waiting for its
   * review: the day it was performed, when it was recorded, and whether it
   * was recorded later (compliance calendar, decision 12). Null: none yet.
   */
  lastPerformed?: {
    occurrenceId: string;
    dueOn: string;
    scheduledOn: string;
    moved: boolean;
    performedOn: string | null;
    recordedAt: Date | null;
    recordedOn: string | null;
    recordedLate: boolean;
    onTime: boolean | null;
    signed: boolean;
  } | null;
  responsibility?: string;
  /** An incident: whether it is a major incident, and its log of external notifications, as counts. */
  major?: boolean;
  notices?: { sent: number; pending: number; overdue: number; notRequired: number };
};

/** The most records of one kind that are read. Past it the view says it is cut short. */
export const EVIDENCE_LIMITS = { most: 2000 };

/**
 * The PCI DSS evidence view (docs/specs/pci-evidence-view.md): requirements
 * 1 to 12, their numbered sub-requirements, and under each the client's
 * records that name it. Read only; for an information-security client;
 * for whoever holds `audit.view` or `reports.view` for the whole
 * organization, the external reviewer among them.
 */
@Injectable()
export class PciEvidenceService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly provisioning: ProvisioningService,
    private readonly renderer: PdfRenderer,
  ) {}

  /**
   * `GET /pci-evidence/export`: the view as a file, CSV or PDF, in one of
   * the client's languages. It is made from `view()` itself, so the file
   * holds what its reader is shown on the page and nothing else. Audited
   * for everyone (`pci_evidence_exported`): what leaves Trustline is
   * recorded, an external reviewer's copy included.
   */
  async export(auth: AuthContext, input: { format: 'csv' | 'pdf'; locale?: Locale }, ip: string | null) {
    const locale = input.locale ?? (auth.tenant.defaultLocale as Locale);
    if (!auth.tenant.locales.includes(locale)) throw new BadRequestException({ code: 'language_mismatch', field: 'locale' });
    const view = await this.view(auth);
    if (!view.available) throw new NotFoundException({ code: 'not_available' });
    const today = dayOf(new Date(), auth.tenant.timeZone);
    const options = { locale, defaultLocale: auth.tenant.defaultLocale, organization: auth.tenant.name as Localized, today, reader: auth.user.name as Localized };
    const body =
      input.format === 'csv' ? Buffer.from(evidenceCsv(view, options), 'utf8') : await this.renderer.render(evidencePdfHtml(view, { ...options, fontFaces: this.renderer.fontFaces }), auth.tenant);
    const sha256 = createHash('sha256').update(body).digest('hex');
    const rows = view.requirements.reduce((n, r) => n + r.items.reduce((m, i) => m + i.records.length, 0), 0);
    const pages = input.format === 'pdf' ? (body.toString('latin1').match(/\/Type\s*\/Page[^s]/g) ?? []).length : null;
    await this.tenantDb.withTenant(auth.tenant.id, (tx) =>
      this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'pci_evidence_exported', 'tenant', auth.tenant.id, { format: input.format, locale, rows, ...(pages === null ? {} : { pages }), sha256 }, ip),
    );
    return { body, sha256, contentType: input.format === 'csv' ? CSV_CONTENT_TYPE : 'application/pdf', fileName: `pci-dss-evidence-${today}-${locale}.${input.format}` };
  }

  private reads(auth: AuthContext, kind: EvidenceKind) {
    const { module, permissions } = RULES[kind];
    return auth.tenant.modules.includes(module) && permissions.some((p) => covers(auth, p, null));
  }

  async view(auth: AuthContext) {
    if (!covers(auth, 'audit.view', null) && !covers(auth, 'reports.view', null)) {
      throw new ForbiddenException({ code: 'missing_permission', permission: 'reports.view' });
    }
    if (auth.tenant.industryProfile !== 'infosec') return { available: false, hidden: [], truncated: false, requirements: [] };
    const shown = EVIDENCE_KINDS.filter((k) => this.reads(auth, k));
    const hidden = EVIDENCE_KINDS.filter((k) => !shown.includes(k));
    const { found, truncated } = await this.tenantDb.withTenant(auth.tenant.id, (tx) => this.records(tx, auth, shown), { accessMode: 'read only' });

    const byRef = new Map<string, EvidenceRecord[]>();
    for (const number of [...PRINCIPAL_REQUIREMENTS, ...KNOWN, INCIDENT_REQUIREMENT]) byRef.set(number, []);
    for (const { requirement, record } of found) {
      if (!byRef.has(requirement)) byRef.set(requirement, []);
      const list = byRef.get(requirement)!;
      if (!list.some((r) => r.kind === record.kind && r.id === record.id)) list.push(record);
    }
    const order = (r: EvidenceRecord) => EVIDENCE_KINDS.indexOf(r.kind);
    return {
      available: true,
      hidden,
      truncated,
      requirements: PRINCIPAL_REQUIREMENTS.map((number) => ({
        number,
        items: [...byRef.keys()]
          .filter((ref) => ref === number || ref.startsWith(`${number}.`))
          .sort(byNumber)
          .map((ref) => ({ ref, records: byRef.get(ref)!.sort((a, b) => order(a) - order(b) || a.reference.localeCompare(b.reference)) })),
      })),
    };
  }

  /**
   * Every record of the kinds shown that names a requirement, with the
   * requirement it names. Within a kind, only the records the reader could
   * open in its own module, by that module's own rule (security review 37):
   * a proposed or rejected risk is its managers' and its raiser's, a course
   * not yet published is its managers'.
   */
  private async records(tx: Transaction, auth: AuthContext, kinds: EvidenceKind[]) {
    const out: { requirement: string; record: EvidenceRecord }[] = [];
    const most = EVIDENCE_LIMITS.most;
    let truncated = false;
    /** One more than the most is asked for: its presence says the list is cut short. */
    const capped = <T>(rows: T[]) => {
      if (rows.length > most) truncated = true;
      return rows.slice(0, most);
    };
    const add = (lines: string[], record: EvidenceRecord) => {
      for (const requirement of new Set(lines.map(requirementOf).filter((r): r is string => r !== null))) out.push({ requirement, record });
    };
    if (kinds.includes('document')) {
      const rows = await tx
        .select({ id: documents.id, reference: documents.number, title: documents.title, status: documents.status, lines: documents.references })
        .from(documents)
        .where(sql`cardinality(${documents.references}) > 0`)
        .orderBy(asc(documents.number))
        .limit(most + 1);
      for (const { lines, ...r } of capped(rows)) add(lines, { kind: 'document', ...r });
    }
    if (kinds.includes('check')) {
      const rows = await tx
        .select({ id: controlChecks.id, reference: controlChecks.reference, title: controlChecks.title, active: controlChecks.active, nextDueOn: controlChecks.nextDueOn, lines: controlChecks.requirements })
        .from(controlChecks)
        .where(sql`cardinality(${controlChecks.requirements}) > 0`)
        .orderBy(asc(controlChecks.reference))
        .limit(most + 1);
      const kept = capped(rows);
      const last = await lastPerformances(tx, kept.map((r) => r.id), auth.tenant.timeZone);
      for (const { lines, active, ...r } of kept) add(lines, { kind: 'check', ...r, status: active ? 'active' : 'ended', lastPerformed: last.get(r.id) ?? null });
    }
    if (kinds.includes('course')) {
      const rows = await tx
        .select({
          id: trainingCourses.id,
          reference: trainingCourses.code,
          title: trainingCourses.name,
          active: trainingCourses.active,
          published: sql<boolean>`${coursePublished()}`,
          lines: trainingCourses.references,
        })
        .from(trainingCourses)
        .where(and(sql`cardinality(${trainingCourses.references}) > 0`, courseReadable(auth)))
        .orderBy(asc(trainingCourses.code))
        .limit(most + 1);
      // A course with no published version is a draft, never "active".
      for (const { lines, active, published, ...r } of capped(rows)) add(lines, { kind: 'course', ...r, status: !active ? 'inactive' : published ? 'active' : 'draft' });
    }
    if (kinds.includes('risk')) {
      const viewer = await riskViewerOf(tx, auth);
      const rows = await tx
        .select({ id: risks.id, reference: risks.reference, title: risks.title, status: risks.status, lines: risks.references })
        .from(risks)
        .where(and(sql`cardinality(${risks.references}) > 0`, visible(viewer)))
        .orderBy(asc(risks.reference))
        .limit(most + 1);
      for (const { lines, ...r } of capped(rows)) add(lines, { kind: 'risk', ...r });
    }
    if (kinds.includes('provider')) {
      // A provider's matrix says, requirement by requirement, who is responsible: each line is evidence for 12.8.5 and
      // tells the assessor where that requirement is met.
      const rows = await tx
        .select({
          id: providers.id,
          reference: providers.reference,
          title: providers.name,
          status: providers.status,
          requirement: providerResponsibilities.requirement,
          responsibility: providerResponsibilities.responsibility,
        })
        .from(providerResponsibilities)
        .innerJoin(providers, sql`${providers.id} = ${providerResponsibilities.providerId}`)
        .orderBy(asc(providers.reference))
        .limit(most + 1);
      for (const { requirement, ...r } of capped(rows)) add([requirement], { kind: 'provider', ...r });
    }
    if (kinds.includes('incident')) {
      // Past incidents show the plan was followed (12.10.1): the major ones, and any with a log of who outside was
      // told. Only those the reader sees in full, by the incidents module's own rule; the category stands for a
      // title, since an incident has none and its description is not for a list. Never who reported it.
      const notices = (where: string) =>
        sql<number>`(select count(*)::int from ${incidentNotices} n where n.incident_id = "incidents"."id" and ${sql.raw(where)})`;
      const rows = await tx
        .select({
          id: incidents.id,
          reference: incidents.reference,
          title: incidentCategories.name,
          status: incidents.status,
          major: incidents.isSentinel,
          sent: notices("n.status = 'sent'"),
          pending: notices("n.status = 'pending'"),
          overdue: notices("n.status = 'pending' and n.due_at < now()"),
          notRequired: notices("n.status = 'not_required'"),
        })
        .from(incidents)
        .innerJoin(incidentCategories, sql`${incidentCategories.id} = ${incidents.categoryId}`)
        .where(
          and(
            seenInFull(auth),
            sql`${incidents.status} not in ('rejected', 'duplicate')`,
            sql`(${incidents.isSentinel} or exists (select from ${incidentNotices} n where n.incident_id = "incidents"."id"))`,
          ),
        )
        .orderBy(asc(incidents.reference))
        .limit(most + 1);
      for (const { sent, pending, overdue, notRequired, ...r } of capped(rows)) {
        out.push({ requirement: INCIDENT_REQUIREMENT, record: { kind: 'incident', ...r, notices: { sent, pending, overdue, notRequired } } });
      }
    }
    return { found: out, truncated };
  }
}
