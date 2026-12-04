import { ForbiddenException, Injectable } from '@nestjs/common';
import { asc, sql } from 'drizzle-orm';
import { INFOSEC_STARTER_CHECKS } from '../compliance/starters.js';
import type { Transaction } from '../database/client.js';
import { controlChecks, documents, providerResponsibilities, providers, risks, trainingCourses } from '../database/schema.js';
import { TenantDb } from '../database/tenant-db.service.js';
import type { AuthContext } from '../identity/auth.service.js';
import { INFOSEC_STARTER_COURSES, INFOSEC_STARTER_DOCUMENTS, INFOSEC_STARTER_RISKS } from '../identity/infosec-content.js';
import type { Permission } from '../identity/permissions.js';
import { covers } from '../identity/scope.js';
import type { Localized } from '../i18n/locales.js';
import type { ModuleCode } from '../subscriptions/modules.js';

export const EVIDENCE_KINDS = ['document', 'check', 'course', 'risk', 'provider'] as const;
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
};

/** The numbers the profile's own starting content speaks of: shown even while nothing carries them. */
const KNOWN = [
  ...new Set(
    [...INFOSEC_STARTER_RISKS, ...INFOSEC_STARTER_DOCUMENTS, ...INFOSEC_STARTER_COURSES, ...INFOSEC_STARTER_CHECKS].flatMap((x) => x.requirements).filter((r) => NUMBER.test(r)),
  ),
];

type Record_ = {
  kind: EvidenceKind;
  id: string;
  reference: string;
  title: Localized;
  /** The record's own state, as its module names it. */
  status: string;
  /** A check: the day it is next due. A provider: who is responsible for the requirement. */
  nextDueOn?: string | null;
  responsibility?: string;
};

const MOST = 2000;

/**
 * The PCI DSS evidence view (docs/specs/pci-evidence-view.md): requirements
 * 1 to 12, their numbered sub-requirements, and under each the client's
 * records that name it. Read only; for an information-security client;
 * for whoever holds `audit.view` or `reports.view` for the whole
 * organization, the external reviewer among them.
 */
@Injectable()
export class PciEvidenceService {
  constructor(private readonly tenantDb: TenantDb) {}

  private reads(auth: AuthContext, kind: EvidenceKind) {
    const { module, permissions } = RULES[kind];
    return auth.tenant.modules.includes(module) && permissions.some((p) => covers(auth, p, null));
  }

  async view(auth: AuthContext) {
    if (!covers(auth, 'audit.view', null) && !covers(auth, 'reports.view', null)) {
      throw new ForbiddenException({ code: 'missing_permission', permission: 'reports.view' });
    }
    if (auth.tenant.industryProfile !== 'infosec') return { available: false, hidden: [], requirements: [] };
    const shown = EVIDENCE_KINDS.filter((k) => this.reads(auth, k));
    const hidden = EVIDENCE_KINDS.filter((k) => !shown.includes(k));
    const found = await this.tenantDb.withTenant(auth.tenant.id, (tx) => this.records(tx, shown), { accessMode: 'read only' });

    const byRef = new Map<string, Record_[]>();
    for (const number of [...PRINCIPAL_REQUIREMENTS, ...KNOWN]) byRef.set(number, []);
    for (const { requirement, record } of found) {
      if (!byRef.has(requirement)) byRef.set(requirement, []);
      const list = byRef.get(requirement)!;
      if (!list.some((r) => r.kind === record.kind && r.id === record.id)) list.push(record);
    }
    const order = (r: Record_) => EVIDENCE_KINDS.indexOf(r.kind);
    return {
      available: true,
      hidden,
      requirements: PRINCIPAL_REQUIREMENTS.map((number) => ({
        number,
        items: [...byRef.keys()]
          .filter((ref) => ref === number || ref.startsWith(`${number}.`))
          .sort(byNumber)
          .map((ref) => ({ ref, records: byRef.get(ref)!.sort((a, b) => order(a) - order(b) || a.reference.localeCompare(b.reference)) })),
      })),
    };
  }

  /** Every record of the kinds shown that names a requirement, with the requirement it names. */
  private async records(tx: Transaction, kinds: EvidenceKind[]) {
    const out: { requirement: string; record: Record_ }[] = [];
    const add = (lines: string[], record: Record_) => {
      for (const requirement of new Set(lines.map(requirementOf).filter((r): r is string => r !== null))) out.push({ requirement, record });
    };
    if (kinds.includes('document')) {
      const rows = await tx
        .select({ id: documents.id, reference: documents.number, title: documents.title, status: documents.status, lines: documents.references })
        .from(documents)
        .where(sql`cardinality(${documents.references}) > 0`)
        .orderBy(asc(documents.number))
        .limit(MOST);
      for (const { lines, ...r } of rows) add(lines, { kind: 'document', ...r });
    }
    if (kinds.includes('check')) {
      const rows = await tx
        .select({ id: controlChecks.id, reference: controlChecks.reference, title: controlChecks.title, active: controlChecks.active, nextDueOn: controlChecks.nextDueOn, lines: controlChecks.requirements })
        .from(controlChecks)
        .where(sql`cardinality(${controlChecks.requirements}) > 0`)
        .orderBy(asc(controlChecks.reference))
        .limit(MOST);
      for (const { lines, active, ...r } of rows) add(lines, { kind: 'check', ...r, status: active ? 'active' : 'ended' });
    }
    if (kinds.includes('course')) {
      const rows = await tx
        .select({ id: trainingCourses.id, reference: trainingCourses.code, title: trainingCourses.name, active: trainingCourses.active, lines: trainingCourses.references })
        .from(trainingCourses)
        .where(sql`cardinality(${trainingCourses.references}) > 0`)
        .orderBy(asc(trainingCourses.code))
        .limit(MOST);
      for (const { lines, active, ...r } of rows) add(lines, { kind: 'course', ...r, status: active ? 'active' : 'inactive' });
    }
    if (kinds.includes('risk')) {
      const rows = await tx
        .select({ id: risks.id, reference: risks.reference, title: risks.title, status: risks.status, lines: risks.references })
        .from(risks)
        .where(sql`cardinality(${risks.references}) > 0`)
        .orderBy(asc(risks.reference))
        .limit(MOST);
      for (const { lines, ...r } of rows) add(lines, { kind: 'risk', ...r });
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
        .limit(MOST);
      for (const { requirement, ...r } of rows) add([requirement], { kind: 'provider', ...r });
    }
    return out;
  }
}
