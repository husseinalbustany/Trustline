import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, count, desc, eq, ilike, inArray, max, or, sql, type SQL } from 'drizzle-orm';
import { contentHash, SignatureService } from '../approvals/signatures.js';
import type { Transaction } from '../database/client.js';
import { pgErrorCode } from '../database/errors.js';
import {
  orgUnits,
  trainingCourseDocuments,
  trainingCourses,
  trainingCourseVersions,
  trainingRequirements,
  trainingSettings,
  users,
  type TrainingLink,
  type TrainingSection,
} from '../database/schema.js';
import { TenantDb } from '../database/tenant-db.service.js';
import { AuthService, type AuthContext } from '../identity/auth.service.js';
import { ProvisioningService } from '../identity/provisioning.service.js';
import { covers } from '../identity/scope.js';
import { fitsLanguages, sameText, type Localized } from '../i18n/locales.js';
import { LinkedDocuments } from '../policies/linked-documents.js';
import { MailQueue } from '../email/mail-queue.service.js';
import { dayOf } from '../i18n/time-zones.js';
import { retrainAfter, tellTraining } from './records.js';
import type { CourseCreateInput, CourseUpdateInput, DraftInput } from './input.js';
import { courseReadable, managesCourse } from './visibility.js';

/** The starting values of a client with no `training_settings` row. */
export const DEFAULT_TRAINING_SETTINGS = {
  defaultDueDays: 30,
  renewBeforeDays: 60,
  escalateAfterDays: 14,
  complianceTarget: 90,
  revision: 1,
};

/** The client's settings of the module, in the caller's transaction. */
export async function trainingSettingsOf(tx: Transaction, lock = false) {
  const query = tx
    .select({
      defaultDueDays: trainingSettings.defaultDueDays,
      renewBeforeDays: trainingSettings.renewBeforeDays,
      escalateAfterDays: trainingSettings.escalateAfterDays,
      complianceTarget: trainingSettings.complianceTarget,
      revision: trainingSettings.revision,
    })
    .from(trainingSettings);
  const [row] = lock ? await query.for('update') : await query;
  return row ?? { ...DEFAULT_TRAINING_SETTINGS };
}

const courseFields = {
  id: trainingCourses.id,
  code: trainingCourses.code,
  name: trainingCourses.name,
  description: trainingCourses.description,
  delivery: trainingCourses.delivery,
  ownerId: trainingCourses.ownerId,
  ownerUnitId: trainingCourses.ownerUnitId,
  durationMinutes: trainingCourses.durationMinutes,
  renewalMonths: trainingCourses.renewalMonths,
  renewBeforeDays: trainingCourses.renewBeforeDays,
  retrainWithinDays: trainingCourses.retrainWithinDays,
  locales: trainingCourses.locales,
  references: trainingCourses.references,
  active: trainingCourses.active,
  revision: trainingCourses.revision,
  createdAt: trainingCourses.createdAt,
  updatedAt: trainingCourses.updatedAt,
};
type CourseRow = { [K in keyof typeof courseFields]: (typeof courseFields)[K]['_']['data'] };

const versionFields = {
  id: trainingCourseVersions.id,
  version: trainingCourseVersions.version,
  status: trainingCourseVersions.status,
  name: trainingCourseVersions.name,
  content: trainingCourseVersions.content,
  links: trainingCourseVersions.links,
  changeSummary: trainingCourseVersions.changeSummary,
  locales: trainingCourseVersions.locales,
  retrainingNeeded: trainingCourseVersions.retrainingNeeded,
  contentHash: trainingCourseVersions.contentHash,
  signatureId: trainingCourseVersions.signatureId,
  publishedAt: trainingCourseVersions.publishedAt,
  publishedBy: trainingCourseVersions.publishedBy,
  createdBy: trainingCourseVersions.createdBy,
  updatedAt: trainingCourseVersions.updatedAt,
};

/** What a published version's signature and hash cover. */
export function versionContent(course: { id: string; code: string }, v: {
  version: number;
  name: Localized;
  content: TrainingSection[];
  links: TrainingLink[];
  changeSummary: Localized | null;
  locales: string[];
  retrainingNeeded: boolean;
}) {
  return {
    courseId: course.id,
    code: course.code,
    version: v.version,
    name: v.name,
    content: v.content,
    links: v.links,
    changeSummary: v.changeSummary,
    // The languages it was published in, signed with it (M4).
    locales: v.locales,
    retrainingNeeded: v.retrainingNeeded,
  };
}

/** The languages a text is written in. */
const languagesOf = (text: Localized | null | undefined) => Object.keys(text ?? {});

/**
 * The course catalogue (docs/specs/training.md, "The course catalogue",
 * step 2): courses, their versions (a draft, then published and signed,
 * then retired), the documents they teach, and the module's settings.
 *
 * Every member of staff reads a course that is active and published, since
 * staff need to see what is asked of them; its drafts, and a course not
 * published yet or switched off, only its managers (`training.manage` over
 * its owning unit, and its owner). Anything else is 404.
 */
@Injectable()
export class TrainingCatalogueService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly provisioning: ProvisioningService,
    private readonly auth: AuthService,
    private readonly signatures: SignatureService,
    private readonly documents: LinkedDocuments,
    private readonly mail: MailQueue,
  ) {}

  // The settings.

  settings(auth: AuthContext) {
    return this.tenantDb.withTenant(auth.tenant.id, (tx) => trainingSettingsOf(tx));
  }

  updateSettings(
    auth: AuthContext,
    input: { defaultDueDays?: number; renewBeforeDays?: number; escalateAfterDays?: number; complianceTarget?: number; revision: number },
  ) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const before = await trainingSettingsOf(tx, true);
      if (before.revision !== input.revision) throw new ConflictException({ code: 'stale_settings' });
      const { revision: _revision, ...fields } = input;
      const changes: Record<string, { from: number; to: number }> = {};
      for (const [key, value] of Object.entries(fields) as [keyof typeof fields, number | undefined][]) {
        if (value !== undefined && value !== before[key]) changes[key] = { from: before[key], to: value };
      }
      if (Object.keys(changes).length === 0) return before;
      const next = { ...before, ...fields, revision: before.revision + 1 };
      await tx
        .insert(trainingSettings)
        .values({ tenantId: auth.tenant.id, ...next, updatedBy: auth.user.id })
        .onConflictDoUpdate({
          target: trainingSettings.tenantId,
          set: { ...fields, revision: next.revision, updatedBy: auth.user.id, updatedAt: new Date() },
        });
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'training_settings_changed', 'tenant', auth.tenant.id, changes);
      return next;
    });
  }

  // Courses.

  /**
   * The catalogue: the courses the caller reads, in code order. A manager
   * also sees the ones not published yet and those switched off.
   */
  list(auth: AuthContext, query: { q?: string; delivery?: string; ownerUnitId?: string; active?: boolean; page: number; pageSize: number }) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const where = and(
        this.readable(auth),
        query.q ? or(ilike(trainingCourses.code, `%${escapeLike(query.q)}%`), sql`${trainingCourses.name}::text ilike ${`%${escapeLike(query.q)}%`}`) : undefined,
        query.delivery ? eq(trainingCourses.delivery, query.delivery as CourseRow['delivery']) : undefined,
        query.ownerUnitId ? eq(trainingCourses.ownerUnitId, query.ownerUnitId) : undefined,
        query.active === undefined ? undefined : eq(trainingCourses.active, query.active),
      );
      const [{ total }] = await tx.select({ total: count() }).from(trainingCourses).where(where);
      const rows = await tx
        .select({
          ...courseFields,
          publishedVersion: sql<number | null>`(select v.version from ${trainingCourseVersions} v where v.course_id = "training_courses"."id" and v.status = 'published')`,
        })
        .from(trainingCourses)
        .where(where)
        .orderBy(asc(trainingCourses.code))
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize);
      return {
        items: rows.map((r) => ({ ...r, manages: managesCourse(auth, r) })),
        total,
      };
    });
  }

  /** The condition for a course the caller reads. */
  private readable(auth: AuthContext): SQL {
    return courseReadable(auth);
  }

  async create(auth: AuthContext, input: CourseCreateInput) {
    if (!covers(auth, 'training.manage', input.ownerUnitId)) {
      throw new ForbiddenException({ code: 'missing_permission', permission: 'training.manage' });
    }
    this.assertLanguages(auth, input.locales, input.name, input.description);
    return this.tenantDb
      .withTenant(auth.tenant.id, async (tx) => {
        await this.assertUnit(tx, input.ownerUnitId);
        await this.assertOwner(tx, input.ownerId);
        await this.assertDocuments(tx, auth, input.documentIds);
        const { documentIds, ...fields } = input;
        // When to ask for renewal: the client's setting unless the course says.
        const renewBeforeDays = fields.renewBeforeDays ?? (await trainingSettingsOf(tx)).renewBeforeDays;
        const [course] = await tx
          .insert(trainingCourses)
          .values({ tenantId: auth.tenant.id, ...fields, renewBeforeDays, createdBy: auth.user.id })
          .returning({ id: trainingCourses.id });
        await tx.insert(trainingCourseVersions).values({
          tenantId: auth.tenant.id,
          courseId: course.id,
          version: 1,
          name: input.name,
          locales: input.locales,
          createdBy: auth.user.id,
        });
        if (documentIds.length > 0) {
          await tx
            .insert(trainingCourseDocuments)
            .values([...new Set(documentIds)].map((documentId) => ({ tenantId: auth.tenant.id, courseId: course.id, documentId })));
        }
        await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'training_course_created', 'training_course', course.id, {
          code: input.code,
          delivery: input.delivery,
          ownerId: input.ownerId,
          ownerUnitId: input.ownerUnitId,
          renewalMonths: input.renewalMonths,
          locales: input.locales,
          documentIds: [...new Set(documentIds)],
        });
        return this.view(tx, auth, course.id);
      })
      .catch((error: unknown) => {
        if (pgErrorCode(error) === '23505') throw new ConflictException({ code: 'code_taken' });
        throw error;
      });
  }

  get(auth: AuthContext, id: string) {
    return this.tenantDb.withTenant(auth.tenant.id, (tx) => this.view(tx, auth, id));
  }

  async update(auth: AuthContext, id: string, input: CourseUpdateInput) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const course = await this.managed(tx, auth, id, true);
      if (course.revision !== input.revision) throw new ConflictException({ code: 'stale_course' });
      const { revision: _revision, documentIds, ...fields } = input;
      // What changes others' obligations is for `training.manage` over its
      // owning unit, never its owner alone (security review 25, H1).
      const obliging = (['active', 'renewalMonths', 'retrainWithinDays'] as const).filter(
        (k) => fields[k] !== undefined && fields[k] !== course[k],
      );
      if (obliging.length > 0 && !covers(auth, 'training.manage', course.ownerUnitId)) {
        throw new ForbiddenException({ code: 'missing_permission', permission: 'training.manage' });
      }
      // Switched off, it would withdraw what requirements of other units
      // ask: refused while one is out of the caller's reach.
      if (fields.active === false && course.active) {
        const lines = await tx
          .select({ orgUnitId: trainingRequirements.orgUnitId })
          .from(trainingRequirements)
          .where(and(eq(trainingRequirements.courseId, id), eq(trainingRequirements.active, true)));
        if (lines.some((r) => !covers(auth, 'training.manage', r.orgUnitId))) {
          throw new ConflictException({ code: 'requirements_out_of_reach' });
        }
      }
      // Its languages are set per version (M4): here only until one is
      // published, and then through the draft (PUT .../versions/draft).
      const relocated = fields.locales !== undefined && JSON.stringify([...fields.locales].sort()) !== JSON.stringify([...course.locales].sort());
      if (fields.locales !== undefined && relocated) {
        const [published] = await tx
          .select({ id: trainingCourseVersions.id })
          .from(trainingCourseVersions)
          .where(and(eq(trainingCourseVersions.courseId, id), sql`${trainingCourseVersions.status} <> 'draft'`));
        if (published) throw new ConflictException({ code: 'locales_fixed' });
        if (!(fields.locales as string[]).includes(auth.tenant.defaultLocale)) throw new BadRequestException({ code: 'missing_language' });
        const name = fields.name ?? course.name;
        if (!fields.locales.every((l) => !!(name as Record<string, string | undefined>)[l])) throw new BadRequestException({ code: 'missing_language' });
        // The first draft follows them.
        await tx
          .update(trainingCourseVersions)
          .set({ locales: fields.locales, updatedAt: new Date() })
          .where(and(eq(trainingCourseVersions.courseId, id), eq(trainingCourseVersions.status, 'draft')));
      }
      // Moving a course to another unit needs `training.manage` over both.
      if (fields.ownerUnitId !== undefined && fields.ownerUnitId !== course.ownerUnitId) {
        if (!covers(auth, 'training.manage', course.ownerUnitId) || !covers(auth, 'training.manage', fields.ownerUnitId)) {
          throw new ForbiddenException({ code: 'missing_permission', permission: 'training.manage' });
        }
        await this.assertUnit(tx, fields.ownerUnitId);
      }
      // Its owner is named by a manager, not by the owner.
      if (fields.ownerId !== undefined && fields.ownerId !== course.ownerId) {
        if (!covers(auth, 'training.manage', course.ownerUnitId)) {
          throw new ForbiddenException({ code: 'missing_permission', permission: 'training.manage' });
        }
        await this.assertOwner(tx, fields.ownerId);
      }
      this.assertLanguages(auth, fields.locales ?? course.locales, fields.name, fields.description);
      const changed: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(fields)) {
        const old = (course as Record<string, unknown>)[key];
        const same =
          value !== null && typeof value === 'object' && !Array.isArray(value) && old && typeof old === 'object'
            ? sameText(value as Localized, old as Localized)
            : JSON.stringify(value) === JSON.stringify(old);
        if (!same) changed[key] = value;
      }
      let documentsChanged = false;
      if (documentIds !== undefined) {
        const wanted = [...new Set(documentIds)].sort();
        const held = (await tx.select({ id: trainingCourseDocuments.documentId }).from(trainingCourseDocuments).where(eq(trainingCourseDocuments.courseId, id)))
          .map((r) => r.id)
          .sort();
        if (JSON.stringify(wanted) !== JSON.stringify(held)) {
          await this.assertDocuments(tx, auth, wanted.filter((d) => !held.includes(d)));
          await tx.delete(trainingCourseDocuments).where(eq(trainingCourseDocuments.courseId, id));
          if (wanted.length > 0) {
            await tx.insert(trainingCourseDocuments).values(wanted.map((documentId) => ({ tenantId: auth.tenant.id, courseId: id, documentId })));
          }
          documentsChanged = true;
        }
      }
      if (Object.keys(changed).length === 0 && !documentsChanged) return this.view(tx, auth, id);
      await tx
        .update(trainingCourses)
        .set({ ...(changed as Partial<typeof trainingCourses.$inferInsert>), revision: course.revision + 1, updatedAt: new Date() })
        .where(eq(trainingCourses.id, id));
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'training_course_updated', 'training_course', id, {
        changed: [...Object.keys(changed), ...(documentsChanged ? ['documentIds'] : [])].sort(),
        ...('active' in changed && { active: changed.active }),
        ...('ownerUnitId' in changed && { ownerUnitId: { from: course.ownerUnitId, to: changed.ownerUnitId } }),
        ...('ownerId' in changed && { ownerId: { from: course.ownerId, to: changed.ownerId } }),
        ...('renewalMonths' in changed && { renewalMonths: { from: course.renewalMonths, to: changed.renewalMonths } }),
      });
      return this.view(tx, auth, id);
    });
  }

  /**
   * Writes the course's draft: the one there is, or a new one from the
   * version published. Its languages are set here (security review 25,
   * M4): the client's own among them. Its texts may be in those languages
   * only; that each is complete in every one is checked when it is
   * published, and they become the course's then.
   */
  async putDraft(auth: AuthContext, id: string, input: DraftInput) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const course = await this.managed(tx, auth, id, true);
      if (course.revision !== input.revision) throw new ConflictException({ code: 'stale_course' });
      if (input.locales) this.assertLanguages(auth, input.locales);
      let [draft] = await tx
        .select(versionFields)
        .from(trainingCourseVersions)
        .where(and(eq(trainingCourseVersions.courseId, id), eq(trainingCourseVersions.status, 'draft')))
        .for('update');
      if (!draft) {
        const [published] = await tx
          .select(versionFields)
          .from(trainingCourseVersions)
          .where(and(eq(trainingCourseVersions.courseId, id), eq(trainingCourseVersions.status, 'published')));
        const [{ last }] = await tx.select({ last: max(trainingCourseVersions.version) }).from(trainingCourseVersions).where(eq(trainingCourseVersions.courseId, id));
        [draft] = await tx
          .insert(trainingCourseVersions)
          .values({
            tenantId: auth.tenant.id,
            courseId: id,
            version: (last ?? 0) + 1,
            name: published?.name ?? course.name,
            content: published?.content ?? [],
            links: published?.links ?? [],
            locales: published?.locales ?? course.locales,
            createdBy: auth.user.id,
          })
          .returning(versionFields);
      }
      const locales = input.locales ?? draft.locales;
      const texts = [
        input.name,
        input.changeSummary,
        ...(input.content ?? []).flatMap((s) => [s.heading, s.text]),
        ...(input.links ?? []).map((l) => l.label),
      ];
      for (const text of texts) {
        if (languagesOf(text).some((l) => !locales.includes(l))) {
          throw new BadRequestException({ code: 'unsupported_language' });
        }
      }
      await tx
        .update(trainingCourseVersions)
        .set({
          ...(input.name !== undefined && { name: input.name }),
          ...(input.content !== undefined && { content: input.content as TrainingSection[] }),
          ...(input.links !== undefined && { links: input.links }),
          ...(input.changeSummary !== undefined && { changeSummary: input.changeSummary }),
          ...(input.locales !== undefined && { locales: input.locales }),
          updatedAt: new Date(),
        })
        .where(eq(trainingCourseVersions.id, draft.id));
      await tx.update(trainingCourses).set({ revision: course.revision + 1, updatedAt: new Date() }).where(eq(trainingCourses.id, id));
      // What was written, not its text (security review 25, L6).
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'training_course_draft_saved', 'training_course', id, {
        version: draft.version,
        changed: (['name', 'content', 'links', 'changeSummary', 'locales'] as const).filter((k) => input[k] !== undefined),
        ...(input.locales !== undefined && { locales: input.locales }),
      });
      return this.view(tx, auth, id);
    });
  }

  /**
   * Publishes the draft, signed with the publisher's password or signing
   * PIN (decision 7): its name, content and links must be complete in every
   * language the course is offered in (400 `missing_language`, decision
   * 22), and an online course must have content (400 `no_content`). The
   * version published before is retired. What was published is hashed, and
   * the signature covers that hash.
   */
  async publish(auth: AuthContext, id: string, input: { retrainingNeeded: boolean; password: string; revision: number }, ip: string | null) {
    await this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const course = await this.managed(tx, auth, id, false);
      if (course.revision !== input.revision) throw new ConflictException({ code: 'stale_course' });
    });
    await this.auth.confirmPassword(auth, input.password, 'training_publish', ip);
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const course = await this.managed(tx, auth, id, true);
      if (course.revision !== input.revision) throw new ConflictException({ code: 'stale_course' });
      const [draft] = await tx
        .select(versionFields)
        .from(trainingCourseVersions)
        .where(and(eq(trainingCourseVersions.courseId, id), eq(trainingCourseVersions.status, 'draft')))
        .for('update');
      if (!draft) throw new ConflictException({ code: 'no_draft' });
      // Complete in the draft's own languages, the client's among them (M4).
      if (!draft.locales.includes(auth.tenant.defaultLocale)) throw new BadRequestException({ code: 'missing_language' });
      const complete = (text: Localized | null) => !!text && draft.locales.every((l) => !!(text as Record<string, string | undefined>)[l]);
      const texts: (Localized | null)[] = [
        draft.name,
        ...draft.content.flatMap((s) => (s.heading ? [s.heading, s.text] : [s.text])),
        ...draft.links.map((l) => l.label),
        ...(draft.changeSummary ? [draft.changeSummary] : []),
      ];
      if (!texts.every(complete)) throw new BadRequestException({ code: 'missing_language' });
      if ((course.delivery === 'online' || course.delivery === 'blended') && draft.content.length === 0) {
        throw new BadRequestException({ code: 'no_content' });
      }
      const [previous] = await tx
        .select({ id: trainingCourseVersions.id, version: trainingCourseVersions.version })
        .from(trainingCourseVersions)
        .where(and(eq(trainingCourseVersions.courseId, id), eq(trainingCourseVersions.status, 'published')))
        .for('update');
      // The first version needs no retraining: there is nothing before it.
      const retrainingNeeded = !!previous && input.retrainingNeeded;
      // Retraining makes everyone's earlier record stop counting: holders
      // outside the publisher's reach need a grant for the whole
      // organization (security review 25, M1).
      if (retrainingNeeded && !covers(auth, 'training.manage', null)) {
        const { rows } = await tx.execute<{ unit: string | null }>(sql`
          select distinct u.org_unit_id as unit from training_records r join users u on u.id = r.user_id
          where r.course_id = ${id}::uuid and not exists (select from training_record_voids x where x.record_id = r.id)`);
        if (rows.some((r) => !covers(auth, 'training.manage', r.unit))) throw new ForbiddenException({ code: 'retraining_out_of_reach' });
      }
      const content = versionContent(course, { ...draft, retrainingNeeded });
      const hash = contentHash(content);
      const signature = await this.signatures.sign(tx, auth.tenant.id, {
        userId: auth.user.id,
        meaning: 'training_version_published',
        subjectType: 'training_course_version',
        subjectId: draft.id,
        content,
      });
      const now = new Date();
      if (previous) {
        await tx.update(trainingCourseVersions).set({ status: 'retired', retiredAt: now, updatedAt: now }).where(eq(trainingCourseVersions.id, previous.id));
      }
      await tx
        .update(trainingCourseVersions)
        .set({
          status: 'published',
          retrainingNeeded,
          contentHash: hash,
          signatureId: signature.id,
          publishedAt: now,
          publishedBy: auth.user.id,
          updatedAt: now,
        })
        .where(eq(trainingCourseVersions.id, draft.id));
      // Its languages are now the course's: those of the version people read.
      await tx.update(trainingCourses).set({ locales: draft.locales, revision: course.revision + 1, updatedAt: now }).where(eq(trainingCourses.id, id));
      const again = retrainingNeeded
        ? await retrainAfter(tx, auth.tenant.id, auth.user.id, course, draft.id, dayOf(now, auth.tenant.timeZone))
        : { asked: 0, notices: [] };
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'training_course_version_published', 'training_course', id, {
        version: draft.version,
        retrainingNeeded,
        contentHash: hash,
        signatureId: signature.id,
        // Those holding a record of an earlier version, asked again.
        askedAgain: again.asked,
      });
      await tellTraining(tx, this.mail, auth.tenant.id, auth.user.id, again.notices);
      return this.view(tx, auth, id);
    });
  }

  /**
   * A course as the caller may see it: for anyone, once active and
   * published, its published version; for its managers, also its draft,
   * its earlier versions and the documents it teaches.
   */
  async view(tx: Transaction, auth: AuthContext, id: string) {
    const [course] = await tx.select(courseFields).from(trainingCourses).where(and(eq(trainingCourses.id, id), this.readable(auth)));
    if (!course) throw new NotFoundException();
    const manages = managesCourse(auth, course);
    const versions = await tx
      .select(versionFields)
      .from(trainingCourseVersions)
      .where(and(eq(trainingCourseVersions.courseId, id), manages ? undefined : eq(trainingCourseVersions.status, 'published')))
      .orderBy(desc(trainingCourseVersions.version));
    const published = versions.find((v) => v.status === 'published') ?? null;
    const draft = manages ? (versions.find((v) => v.status === 'draft') ?? null) : null;
    const documentIds = (
      await tx.select({ id: trainingCourseDocuments.documentId }).from(trainingCourseDocuments).where(eq(trainingCourseDocuments.courseId, id))
    ).map((r) => r.id);
    const documents =
      auth.tenant.modules.includes('policies') && documentIds.length > 0
        ? Object.values(await this.documents.describe(tx, auth, documentIds))
        : [];
    const people = await this.namesOf(tx, [course.ownerId, ...versions.map((v) => v.publishedBy)]);
    const moves: string[] = [];
    if (manages) {
      moves.push('edit', 'edit_draft');
      if (draft) moves.push('publish');
    }
    return {
      ...course,
      manages,
      published,
      draft,
      versions: manages
        ? versions.map((v) => ({ id: v.id, version: v.version, status: v.status, publishedAt: v.publishedAt, publishedBy: v.publishedBy, retrainingNeeded: v.retrainingNeeded, contentHash: v.contentHash }))
        : [],
      documents,
      people,
      moves,
    };
  }

  /** The course, if the caller manages it; else 404 if they may not read it, 403 if they may. */
  private async managed(tx: Transaction, auth: AuthContext, id: string, lock: boolean) {
    const query = tx.select(courseFields).from(trainingCourses).where(and(eq(trainingCourses.id, id), this.readable(auth)));
    const [course] = lock ? await query.for('update') : await query;
    if (!course) throw new NotFoundException();
    if (!managesCourse(auth, course)) throw new ForbiddenException({ code: 'missing_permission', permission: 'training.manage' });
    return course;
  }

  /** For the matrix and assignments: a course of the client, as it is. */
  async course(tx: Transaction, id: string) {
    const [course] = await tx
      .select({
        ...courseFields,
        published: sql<boolean>`exists (select from ${trainingCourseVersions} v where v.course_id = "training_courses"."id" and v.status = 'published')`,
      })
      .from(trainingCourses)
      .where(eq(trainingCourses.id, id));
    return course ?? null;
  }

  /**
   * The client's courses that hold these catalogue codes, by code (starter
   * content: a course whose code is in use is there already, whoever made it).
   */
  async byCodes(tx: Transaction, codes: string[]): Promise<Map<string, { id: string; reference: string }>> {
    if (codes.length === 0) return new Map();
    const rows = await tx.select({ id: trainingCourses.id, code: trainingCourses.code }).from(trainingCourses).where(inArray(trainingCourses.code, codes));
    return new Map(rows.map((r) => [r.code, { id: r.id, reference: r.code }]));
  }

  private async namesOf(tx: Transaction, ids: (string | null)[]) {
    const wanted = [...new Set(ids.filter((i): i is string => !!i))];
    if (wanted.length === 0) return {};
    const rows = await tx.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, wanted));
    return Object.fromEntries(rows.map((r) => [r.id, { name: r.name }]));
  }

  /** The course's languages are the client's; its name is in each, its description in them only. */
  private assertLanguages(auth: AuthContext, locales: string[], name?: Localized, description?: Localized | null) {
    if (locales.some((l) => !auth.tenant.locales.includes(l))) throw new BadRequestException({ code: 'unsupported_language' });
    // The client's own language is always among them (M4).
    if (!locales.includes(auth.tenant.defaultLocale)) throw new BadRequestException({ code: 'missing_language' });
    if (name && (!fitsLanguages(name, auth.tenant) || !locales.every((l) => !!(name as Record<string, string | undefined>)[l]))) {
      throw new BadRequestException({ code: 'missing_language' });
    }
    if (description && languagesOf(description).some((l) => !locales.includes(l))) {
      throw new BadRequestException({ code: 'unsupported_language' });
    }
  }

  private async assertUnit(tx: Transaction, unitId: string | null) {
    if (!unitId) return;
    const [unit] = await tx.select({ id: orgUnits.id }).from(orgUnits).where(and(eq(orgUnits.id, unitId), eq(orgUnits.active, true)));
    if (!unit) throw new BadRequestException({ code: 'unknown_unit' });
  }

  /** An owner is an active member of staff. */
  private async assertOwner(tx: Transaction, userId: string) {
    const [owner] = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, userId), eq(users.status, 'active'), eq(users.kind, 'staff')));
    if (!owner) throw new BadRequestException({ code: 'unknown_owner' });
  }

  /** Documents in force that the caller reads, and only with the policies module. */
  private async assertDocuments(tx: Transaction, auth: AuthContext, ids: string[]) {
    if (ids.length === 0) return;
    if (!auth.tenant.modules.includes('policies')) throw new BadRequestException({ code: 'unknown_document' });
    for (const id of new Set(ids)) {
      if (!(await this.documents.linkable(tx, auth, id))) throw new BadRequestException({ code: 'unknown_document' });
    }
  }
}

/** A text for `ilike`, with its own wildcards taken literally. */
const escapeLike = (value: string) => value.replace(/[\\%_]/g, (c) => `\\${c}`);
