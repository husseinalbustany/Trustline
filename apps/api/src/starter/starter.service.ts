import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Transaction } from '../database/client.js';
import { auditLog, documentCategories, documentTypes, orgUnits, riskCategories } from '../database/schema.js';
import { TenantDb } from '../database/tenant-db.service.js';
import type { AuthContext } from '../identity/auth.service.js';
import {
  INFOSEC_GROUPS,
  INFOSEC_RISK_CATEGORIES,
  INFOSEC_STARTER_COURSES,
  INFOSEC_STARTER_DOCUMENTS,
  INFOSEC_STARTER_RISKS,
  type StarterCourse,
  type StarterDocument,
  type StarterRisk,
} from '../identity/infosec-content.js';
import type { IndustryProfile } from '../identity/industry-profiles.js';
import type { Permission } from '../identity/permissions.js';
import { ProvisioningService } from '../identity/provisioning.service.js';
import { covers } from '../identity/scope.js';
import { SUPPORTED_LOCALES, type Locale, type Localized } from '../i18n/locales.js';
import { DocumentsService } from '../policies/documents.service.js';
import { createSchema as documentCreateSchema } from '../policies/input.js';
import { createSchema as riskCreateSchema } from '../risks/input.js';
import { RiskRegisterService } from '../risks/register.service.js';
import type { ModuleCode } from '../subscriptions/modules.js';
import { TrainingCatalogueService } from '../training/catalogue.service.js';
import { courseCreateSchema } from '../training/input.js';

export const STARTER_KINDS = ['risk', 'document', 'course'] as const;
export type StarterKind = (typeof STARTER_KINDS)[number];

type Name = Record<Locale, string>;

/** What a profile offers; none for a profile with no starter content yet. */
type StarterContent = { risks: StarterRisk[]; documents: StarterDocument[]; courses: StarterCourse[] };
const STARTER: Record<IndustryProfile, StarterContent | null> = {
  healthcare: null,
  infosec: { risks: INFOSEC_STARTER_RISKS, documents: INFOSEC_STARTER_DOCUMENTS, courses: INFOSEC_STARTER_COURSES },
};

/** Who may load each kind: its module's manager for the whole organization, with the module on. */
const RULES: Record<StarterKind, { module: ModuleCode; permission: Permission }> = {
  risk: { module: 'risks', permission: 'risks.manage' },
  document: { module: 'policies', permission: 'policies.manage' },
  course: { module: 'training', permission: 'training.manage' },
};

// A proposal says what could happen; why and with what result are the
// owner's to write for their own organization (decision 4).
const CAUSE: Name = {
  en: 'To be written by the risk owner: why this could happen here.',
  ar: 'يكتبه مالك الخطر: لماذا قد يحدث ذلك هنا.',
  fr: 'À rédiger par le propriétaire du risque, en précisant pourquoi cela pourrait se produire ici.',
};
const CONSEQUENCE: Name = {
  en: 'To be written by the risk owner: what it would lead to.',
  ar: 'يكتبه مالك الخطر: ما الذي قد يترتب عليه.',
  fr: 'À rédiger par le propriétaire du risque, en précisant ce qui en résulterait.',
};
// The outline of a loaded document (decision 5), in its Responsibilities section.
const OUTLINE: Record<'owner' | 'readers' | 'review', Name> = {
  owner: { en: 'Suggested owner', ar: 'المالك المقترح', fr: 'Propriétaire proposé' },
  readers: { en: 'Suggested readers', ar: 'القرّاء المقترحون', fr: 'Lecteurs proposés' },
  review: { en: 'Review every {n} months.', ar: 'تُراجَع كل {n} شهرًا.', fr: 'Révision tous les {n} mois.' },
};

type Loaded = { id: string; reference: string | null };
type Memory = Record<StarterKind, Map<string, Loaded>>;

/**
 * Starter content (docs/specs/starter-content.md): the risks, documents and
 * courses a client's industry profile offers, brought in by choice, each
 * once. Every item is made by its own module's service, as if typed by the
 * person loading it, so its rules, numbering and audit entries are that
 * module's own; a `starter_item_loaded` audit entry then remembers it, and
 * is how the list knows what is loaded already.
 */
@Injectable()
export class StarterService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly provisioning: ProvisioningService,
    private readonly risks: RiskRegisterService,
    private readonly documents: DocumentsService,
    private readonly courses: TrainingCatalogueService,
  ) {}

  private may(auth: AuthContext, kind: StarterKind) {
    const { module, permission } = RULES[kind];
    return auth.tenant.modules.includes(module) && covers(auth, permission, null);
  }

  private contentOf(auth: AuthContext) {
    return STARTER[auth.tenant.industryProfile] ?? null;
  }

  /** A text in the client's languages only, as every text a client keeps is. */
  private fit(auth: AuthContext, text: Name): Localized {
    return Object.fromEntries(SUPPORTED_LOCALES.filter((l) => auth.tenant.locales.includes(l)).map((l) => [l, text[l]]));
  }

  /** What was loaded, from the audit trail: the newest entry of each item. */
  private async memory(tx: Transaction, tenantId: string): Promise<Memory> {
    const rows = await tx
      .select({ changes: auditLog.changes })
      .from(auditLog)
      .where(and(eq(auditLog.tenantId, tenantId), eq(auditLog.action, 'starter_item_loaded')))
      .orderBy(auditLog.occurredAt);
    const memory: Memory = { risk: new Map(), document: new Map(), course: new Map() };
    for (const { changes } of rows) {
      const c = changes as { kind?: string; code?: string; recordId?: string; reference?: string | null } | null;
      if (!c?.code || !c.recordId || !(STARTER_KINDS as readonly string[]).includes(c.kind ?? '')) continue;
      memory[c.kind as StarterKind].set(c.code, { id: c.recordId, reference: c.reference ?? null });
    }
    return memory;
  }

  /**
   * What the caller may load: a section per kind they manage for the whole
   * organization with its module on, `null` otherwise; each item with what
   * it would make and, once loaded, the record it made. `available` is
   * whether the client's profile offers anything at all.
   */
  async list(auth: AuthContext) {
    const content = this.contentOf(auth);
    const allowed = Object.fromEntries(STARTER_KINDS.map((k) => [k, this.may(auth, k)])) as Record<StarterKind, boolean>;
    if (!STARTER_KINDS.some((k) => allowed[k])) throw new ForbiddenException({ code: 'missing_permission' });
    if (!content) return { available: false, risks: null, documents: null, courses: null };
    const { memory, catalogue } = await this.tenantDb.withTenant(auth.tenant.id, async (tx) => ({
      memory: await this.memory(tx, auth.tenant.id),
      // A course whose catalogue code is in use is there already, though not
      // loaded from here (made by hand, or loaded and its code reused).
      catalogue: allowed.course ? await this.courses.byCodes(tx, content.courses.map((c) => c.catalogueCode)) : new Map<string, Loaded>(),
    }));
    const group = (key: keyof typeof INFOSEC_GROUPS): Name => INFOSEC_GROUPS[key];
    const categoryName = (code: string) => INFOSEC_RISK_CATEGORIES.find((c) => c.code === code)?.name ?? null;
    return {
      available: true,
      risks: allowed.risk
        ? content.risks.map((r) => ({
            key: r.key,
            title: r.title,
            category: categoryName(r.categoryCode),
            controls: r.controls,
            requirements: r.requirements,
            loaded: memory.risk.get(r.key) ?? null,
          }))
        : null,
      documents: allowed.document
        ? content.documents.map((d) => ({
            key: d.number,
            kind: d.kind,
            typeCode: d.typeCode,
            title: d.title,
            owners: d.owners.map(group),
            audience: d.audience.map(group),
            reviewMonths: d.reviewMonths,
            reviewAlso: d.reviewAlso ?? null,
            requirements: d.requirements,
            loaded: memory.document.get(d.number) ?? null,
          }))
        : null,
      courses: allowed.course
        ? content.courses.map((c) => ({
            key: c.code,
            name: c.name,
            description: c.description,
            audience: c.audience.map(group),
            due: c.due,
            renewalMonths: c.renewalMonths,
            requirements: c.requirements,
            loaded: memory.course.get(c.code) ?? null,
            inCatalogue: memory.course.has(c.code) ? null : (catalogue.get(c.catalogueCode) ?? null),
          }))
        : null,
    };
  }

  /**
   * Loads the chosen items of one kind, each once. One load at a time per
   * client: a lock held for the whole call, so that two people choosing the
   * same item make one record; a load while another runs is 409
   * `load_in_progress`, at once. An item loaded before is skipped
   * (`already_loaded`), as is a course whose catalogue code the client
   * already uses (`code_taken`); an unknown key is 400 `unknown_item`.
   */
  async load(auth: AuthContext, kind: StarterKind, keys: string[], unitId: string | null) {
    if (!this.may(auth, kind)) throw new ForbiddenException({ code: 'missing_permission', permission: RULES[kind].permission });
    const content = this.contentOf(auth);
    if (!content) throw new ConflictException({ code: 'no_starter_content' });
    const wanted = [...new Set(keys)];
    const known = new Set(kind === 'risk' ? content.risks.map((r) => r.key) : kind === 'document' ? content.documents.map((d) => d.number) : content.courses.map((c) => c.code));
    if (wanted.some((k) => !known.has(k))) throw new BadRequestException({ code: 'unknown_item' });
    const tenantId = auth.tenant.id;
    return this.tenantDb.withTenant(tenantId, async (lock) => {
      // Refused at once while another load runs, never waited for: a waiting
      // load would hold a pooled connection the running one needs (security
      // review 36, L5).
      const [{ locked }] = (
        await lock.execute<{ locked: boolean }>(sql`select pg_try_advisory_xact_lock(hashtextextended(${`starter:${tenantId}`}, 0)) as locked`)
      ).rows;
      if (!locked) throw new ConflictException({ code: 'load_in_progress' });
      const memory = (await this.memory(lock, tenantId))[kind];
      if (kind === 'document') {
        // A document is always some unit's: the one chosen, which must be the client's own and in use.
        if (!unitId) throw new BadRequestException({ code: 'unit_required' });
        const [unit] = await lock.select({ id: orgUnits.id }).from(orgUnits).where(and(eq(orgUnits.id, unitId), eq(orgUnits.active, true)));
        if (!unit) throw new BadRequestException({ code: 'unknown_unit' });
      }
      const loaded: ({ key: string } & Loaded)[] = [];
      const skipped: { key: string; reason: 'already_loaded' | 'code_taken' }[] = [];
      for (const key of wanted) {
        if (memory.has(key)) {
          skipped.push({ key, reason: 'already_loaded' });
          continue;
        }
        let made: Loaded | null;
        if (kind === 'risk') made = await this.loadRisk(auth, lock, content.risks.find((r) => r.key === key)!);
        else if (kind === 'document') made = await this.loadDocument(auth, lock, content.documents.find((d) => d.number === key)!, unitId!);
        else made = await this.loadCourse(auth, content.courses.find((c) => c.code === key)!);
        if (!made) {
          skipped.push({ key, reason: 'code_taken' });
          continue;
        }
        // Remembered at once, in a transaction of its own: a later item
        // that fails does not make this one forgotten.
        await this.tenantDb.withTenant(tenantId, (tx) =>
          this.provisioning.audit(tx, tenantId, auth.user.id, 'starter_item_loaded', 'tenant', tenantId, { kind, code: key, recordId: made.id, reference: made.reference }),
        );
        loaded.push({ key, ...made });
      }
      return { loaded, skipped };
    });
  }

  /** A proposal on the register: unrated, owned by whoever loads it, for the whole organization. */
  private async loadRisk(auth: AuthContext, tx: Transaction, risk: StarterRisk): Promise<Loaded> {
    const [category] = await tx.select({ id: riskCategories.id }).from(riskCategories).where(and(eq(riskCategories.code, risk.categoryCode), eq(riskCategories.active, true)));
    if (!category) throw new ConflictException({ code: 'starter_category_missing', category: risk.categoryCode });
    const input = riskCreateSchema.parse({
      orgUnitId: null,
      categoryId: category.id,
      title: this.fit(auth, risk.title),
      cause: this.fit(auth, CAUSE),
      event: this.fit(auth, risk.title),
      consequence: this.fit(auth, CONSEQUENCE),
      ownerId: auth.user.id,
      references: risk.requirements.map((r) => `PCI DSS ${r}`),
    });
    const made = (await this.risks.create(auth, input)) as { id: string; reference: string };
    return { id: made.id, reference: made.reference };
  }

  /**
   * A draft document of the chosen unit, owned by whoever loads it, with
   * the starter's review period and requirement references, and an outline
   * in its Responsibilities section where its type has one.
   */
  private async loadDocument(auth: AuthContext, tx: Transaction, source: StarterDocument, unitId: string): Promise<Loaded> {
    const [type] = await tx
      .select({ id: documentTypes.id, sections: documentTypes.sections })
      .from(documentTypes)
      .where(and(eq(documentTypes.code, source.typeCode), eq(documentTypes.active, true)));
    if (!type) throw new ConflictException({ code: 'starter_type_missing', type: source.typeCode });
    const categories = await tx
      .select({ id: documentCategories.id, code: documentCategories.code })
      .from(documentCategories)
      .where(eq(documentCategories.active, true))
      .orderBy(documentCategories.position);
    const category = categories.find((c) => c.code === 'INF') ?? categories[0];
    if (!category) throw new ConflictException({ code: 'starter_category_missing', category: 'INF' });
    const input = documentCreateSchema.parse({
      typeId: type.id,
      categoryId: category.id,
      title: this.fit(auth, source.title),
      ownerId: auth.user.id,
      ownerUnitId: unitId,
      reviewMonths: source.reviewMonths,
      // The two every member of staff acknowledges, and again each year.
      ...(source.reacknowledgeMonths && { reacknowledgeMonths: source.reacknowledgeMonths, acknowledgementRequired: true }),
      references: source.requirements.map((r) => `PCI DSS ${r}`),
    });
    const doc = (await this.documents.create(auth, input)) as { id: string; number: string; inProgress: { id: string } | null };
    if (doc.inProgress && type.sections.some((s) => s.key === 'responsibilities')) {
      const version = (await this.documents.getVersion(auth, doc.id, doc.inProgress.id)) as { revision: number };
      const locales = SUPPORTED_LOCALES.filter((l) => auth.tenant.locales.includes(l));
      const outline = (l: Locale) =>
        [
          `${OUTLINE.owner[l]}: ${source.owners.map((g) => INFOSEC_GROUPS[g][l]).join(', ')}`,
          `${OUTLINE.readers[l]}: ${source.audience.map((g) => INFOSEC_GROUPS[g][l]).join(', ')}`,
          [OUTLINE.review[l].replace('{n}', String(source.reviewMonths)), source.reviewAlso?.[l]].filter(Boolean).join(' '),
        ].join('\n\n');
      await this.documents.editVersion(auth, doc.id, doc.inProgress.id, {
        revision: version.revision,
        content: Object.fromEntries(locales.map((l) => [l, { responsibilities: outline(l) }])),
      });
    }
    return { id: doc.id, reference: doc.number };
  }

  /** A draft course in the catalogue, online, owned by whoever loads it; none where its code is in use. */
  private async loadCourse(auth: AuthContext, source: StarterCourse): Promise<Loaded | null> {
    const input = courseCreateSchema.parse({
      code: source.catalogueCode,
      name: this.fit(auth, source.name),
      description: this.fit(auth, source.description),
      delivery: 'online',
      ownerId: auth.user.id,
      ownerUnitId: null,
      durationMinutes: 30,
      renewalMonths: source.renewalMonths,
      locales: SUPPORTED_LOCALES.filter((l) => auth.tenant.locales.includes(l)),
      references: source.requirements.map((r) => `PCI DSS ${r}`),
    });
    try {
      const made = (await this.courses.create(auth, input)) as { id: string; code?: string };
      return { id: made.id, reference: source.catalogueCode };
    } catch (error) {
      if (error instanceof HttpException && (error.getResponse() as { code?: string }).code === 'code_taken') return null;
      throw error;
    }
  }
}

export const loadSchema = z.strictObject({
  keys: z.array(z.string().min(1).max(60)).min(1).max(60),
  // For documents: the unit they belong to.
  unitId: z.uuid().optional(),
});
