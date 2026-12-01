import { reachesOf } from '../actions/access.service.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { ActionsService, type ActionCaller, type ActionRow } from '../actions/actions.service.js';
import type { CreateActionInput } from '../actions/input.js';
import { and, asc, eq, inArray, max, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Transaction } from '../database/client.js';
import { orgUnits, riskAssessmentForms, riskAssessmentRows, riskAssessments, risks } from '../database/schema.js';
import { TenantDb } from '../database/tenant-db.service.js';
import type { AuthContext } from '../identity/auth.service.js';
import { ProvisioningService } from '../identity/provisioning.service.js';
import { addMonths } from '../i18n/time-zones.js';
import { localizedText, optionalLocalizedText } from '../i18n/locales.js';
import { nextReference } from '../incidents/reference.js';
import { assertLanguages, copyValues, matrixInUse, notYours, todayOf, writeRatings, type Rated } from './common.js';
import { rankOf, rate } from './matrix.js';
import { riskSettingsOf } from './settings.service.js';
import { RiskNotifier } from './risk-notifier.js';
import { reaches, riskViewerOf, visible, type RiskViewer } from './visibility.js';

/** The statuses of an action whose owner reads it, as for a risk's. */
const READING_ACTION = ['open', 'in_progress', 'completed'];

const level = z.number().int().min(1).max(6);
const hierarchy = z.enum(['elimination', 'substitution', 'engineering', 'administrative', 'protective_equipment']);

export const assessmentCreateSchema = z.strictObject({
  formId: z.uuid(),
  orgUnitId: z.uuid(),
  subject: localizedText(300),
  assessorId: z.uuid().optional(),
  // The approved assessment this one is to replace.
  supersedesId: z.uuid().optional(),
});
export const assessmentRowSchema = z.strictObject({
  revision: z.number().int().min(1),
  hazard: localizedText(300).optional(),
  task: optionalLocalizedText(1000).optional(),
  whoHarmed: optionalLocalizedText(1000).optional(),
  existingControls: optionalLocalizedText(2000).optional(),
  answer: z.enum(['not_present', 'controlled', 'risk']).nullable().optional(),
  rating: z.strictObject({ likelihood: level, impact: level }).nullable().optional(),
  furtherControls: z.array(z.strictObject({ hierarchy, description: localizedText(1000) })).max(20).optional(),
  expected: z.strictObject({ likelihood: level, impact: level }).nullable().optional(),
  ownerId: z.uuid().nullable().optional(),
});
export const rowRaiseSchema = z.strictObject({
  revision: z.number().int().min(1),
  title: localizedText(300),
  categoryId: z.uuid(),
  ownerId: z.uuid(),
});
export const rowLinkSchema = z.strictObject({ revision: z.number().int().min(1), riskId: z.uuid() });
export const assessmentRevisionSchema = z.strictObject({ revision: z.number().int().min(1) });
/** A form, adjusted in the risk settings: its wording, hazards, review period, or switched off. */
export const assessmentFormUpdateSchema = z.strictObject({
  revision: z.number().int().min(1),
  name: localizedText(200).optional(),
  description: optionalLocalizedText(1000).optional(),
  hazards: z
    .array(z.strictObject({ key: z.string().regex(/^[a-z][a-z0-9_]{1,39}$/), label: localizedText(300) }))
    .max(60)
    .optional(),
  reviewMonths: z.number().int().min(1).max(60).optional(),
  active: z.boolean().optional(),
});
export type AssessmentRowInput = z.infer<typeof assessmentRowSchema>;

const assessmentColumns = {
  id: riskAssessments.id,
  reference: riskAssessments.reference,
  formId: riskAssessments.formId,
  kind: riskAssessments.kind,
  orgUnitId: riskAssessments.orgUnitId,
  subject: riskAssessments.subject,
  assessorId: riskAssessments.assessorId,
  status: riskAssessments.status,
  supersedesId: riskAssessments.supersedesId,
  completedBy: riskAssessments.completedBy,
  completedAt: riskAssessments.completedAt,
  approvedBy: riskAssessments.approvedBy,
  approvedAt: riskAssessments.approvedAt,
  reviewDueOn: riskAssessments.reviewDueOn,
  supersededAt: riskAssessments.supersededAt,
  createdBy: riskAssessments.createdBy,
  createdAt: riskAssessments.createdAt,
  revision: riskAssessments.revision,
};
const rowColumns = {
  id: riskAssessmentRows.id,
  position: riskAssessmentRows.position,
  hazardKey: riskAssessmentRows.hazardKey,
  hazard: riskAssessmentRows.hazard,
  task: riskAssessmentRows.task,
  whoHarmed: riskAssessmentRows.whoHarmed,
  existingControls: riskAssessmentRows.existingControls,
  answer: riskAssessmentRows.answer,
  likelihood: riskAssessmentRows.likelihood,
  impact: riskAssessmentRows.impact,
  score: riskAssessmentRows.score,
  band: riskAssessmentRows.band,
  matrixId: riskAssessmentRows.matrixId,
  furtherControls: riskAssessmentRows.furtherControls,
  expectedLikelihood: riskAssessmentRows.expectedLikelihood,
  expectedImpact: riskAssessmentRows.expectedImpact,
  expectedScore: riskAssessmentRows.expectedScore,
  expectedBand: riskAssessmentRows.expectedBand,
  ownerId: riskAssessmentRows.ownerId,
  riskId: riskAssessmentRows.riskId,
  carried: riskAssessmentRows.carried,
  revision: riskAssessmentRows.revision,
};

/**
 * Risk assessments (step 10 of docs/specs/risk-management.md, "Assessments
 * that feed the register"): an area assessment or a HIRA of one unit, its
 * rows rated on the matrix in use, each row at or above the client's
 * threshold raised to the register (a proposed risk) or linked to a risk
 * before the assessment is completed (409 `rows_not_carried`); approved by
 * a manager of the unit other than the assessor (403 `same_person`), due
 * for review a form's months later, superseded by the next one approved.
 * Read by those who read risks of the unit and by its assessor; 404 for
 * anyone else, as for another client's. Every change is audited.
 */
@Injectable()
export class RiskAssessmentsService implements OnModuleInit {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly provisioning: ProvisioningService,
    private readonly engine: ActionsService,
    private readonly notifier: RiskNotifier,
  ) {}

  /** The risks module's rules for actions whose source is an assessment. */
  onModuleInit() {
    this.engine.register('assessment', {
      module: 'risks',
      record: async (tx, id) => {
        const [a] = await tx
          .select({ id: riskAssessments.id, reference: riskAssessments.reference, orgUnitId: riskAssessments.orgUnitId, ownerId: riskAssessments.assessorId })
          .from(riskAssessments)
          .where(eq(riskAssessments.id, id));
        return a ? { ...a, serious: false } : null;
      },
      managersOf: (tx, record) => this.notifier.managersOf(tx, record.orgUnitId),
    });
  }

  /** What the actions engine needs to know of the caller, for this assessment. */
  callerFor(auth: AuthContext, viewer: RiskViewer, a: { orgUnitId: string; assessorId: string }): ActionCaller {
    return {
      tenant: auth.tenant,
      userId: auth.user.id,
      manages: reaches(viewer.manageReach, a.orgUnitId),
      ownsSource: a.assessorId === auth.user.id,
      suspended: auth.tenant.subscription.status === 'suspended',
      reaches: reachesOf(auth),
    };
  }

  /** An assessment as the actions engine names it. */
  recordOf(a: { id: string; reference: string; orgUnitId: string; assessorId: string }) {
    return { id: a.id, reference: a.reference, orgUnitId: a.orgUnitId, ownerId: a.assessorId, serious: false };
  }

  /**
   * The assessment of an action, for someone who reads the assessment, or
   * who owns the action while it is open, in progress or completed (as for
   * a risk's). 404 otherwise.
   */
  async actionContext(tx: Transaction, auth: AuthContext, viewer: RiskViewer, action: ActionRow) {
    const [a] = await tx
      .select(assessmentColumns)
      .from(riskAssessments)
      .where(and(eq(riskAssessments.id, action.assessmentId!), this.readable(viewer)));
    if (a) return { assessment: a, full: true };
    if (action.ownerId !== auth.user.id || !READING_ACTION.includes(action.status)) throw new NotFoundException();
    const [own] = await tx.select(assessmentColumns).from(riskAssessments).where(eq(riskAssessments.id, action.assessmentId!));
    return { assessment: own, full: false };
  }

  /**
   * An action from a row of an assessment not superseded, for its assessor
   * or a manager of its unit, given the assessment's revision: the row's
   * further controls made a task with an owner and a due day (risk
   * management, "Feeding the register"). 404 for a row not of it.
   */
  addAction(auth: AuthContext, id: string, rowId: string, input: CreateActionInput) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const viewer = await riskViewerOf(tx, auth);
      const a = await this.find(tx, viewer, id, true);
      const caller = this.callerFor(auth, viewer, a);
      if (!caller.manages && !caller.ownsSource) throw notYours();
      if (a.revision !== input.revision) throw new ConflictException({ code: 'stale_assessment' });
      if (a.status === 'superseded') throw new ConflictException({ code: 'assessment_superseded' });
      const [row] = await tx
        .select({ id: riskAssessmentRows.id })
        .from(riskAssessmentRows)
        .where(and(eq(riskAssessmentRows.id, rowId), eq(riskAssessmentRows.assessmentId, id)));
      if (!row) throw new NotFoundException();
      const { revision: _revision, ...fields } = input;
      const created = await this.engine.create(tx, caller, { type: 'assessment', record: this.recordOf(a), rowId }, fields);
      const assessmentRevision = await this.touch(tx, id);
      return { ...this.engine.view(created, caller), assessmentRevision };
    });
  }

  /** The assessments a reader reads, as SQL over `risk_assessments`. */
  readableBy(v: RiskViewer) {
    return this.readable(v);
  }

  private readable(v: RiskViewer) {
    return sql`(${riskAssessments.assessorId} = ${v.userId} or ${
      v.readReach === 'all'
        ? sql`true`
        : v.readReach.length
          ? sql`${riskAssessments.orgUnitId} in (${sql.join(v.readReach.map((u) => sql`${u}`), sql`, `)})`
          : sql`false`
    })`;
  }

  forms(auth: AuthContext) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => ({
      items: await tx
        .select({
          id: riskAssessmentForms.id,
          code: riskAssessmentForms.code,
          kind: riskAssessmentForms.kind,
          name: riskAssessmentForms.name,
          description: riskAssessmentForms.description,
          hazards: riskAssessmentForms.hazards,
          reviewMonths: riskAssessmentForms.reviewMonths,
          active: riskAssessmentForms.active,
          revision: riskAssessmentForms.revision,
        })
        .from(riskAssessmentForms)
        .orderBy(asc(riskAssessmentForms.code)),
    }));
  }

  /**
   * Adjusts a form, for a manager of risks for the whole organization,
   * given its revision (409 `stale_form`): assessments already made keep
   * their rows; hazards only on an area form (400 `hazards_not_taken`), each
   * key once (400 `duplicate_hazard`). Audited with what changed.
   */
  updateForm(auth: AuthContext, id: string, input: z.infer<typeof assessmentFormUpdateSchema>) {
    assertLanguages(auth, [input.name, ...(input.hazards ?? []).map((h) => h.label)], [input.description]);
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const [before] = await tx.select().from(riskAssessmentForms).where(eq(riskAssessmentForms.id, id)).for('update');
      if (!before) throw new NotFoundException();
      if (before.revision !== input.revision) throw new ConflictException({ code: 'stale_form' });
      if (input.hazards && before.kind !== 'area') throw new BadRequestException({ code: 'hazards_not_taken' });
      if (input.hazards && new Set(input.hazards.map((h) => h.key)).size !== input.hazards.length) {
        throw new BadRequestException({ code: 'duplicate_hazard' });
      }
      const { revision: _revision, ...fields } = input;
      const changed = Object.fromEntries(
        Object.entries(fields).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify((before as Record<string, unknown>)[k])),
      );
      if (Object.keys(changed).length) {
        await tx
          .update(riskAssessmentForms)
          .set({ ...changed, revision: sql`${riskAssessmentForms.revision} + 1`, updatedAt: new Date() })
          .where(eq(riskAssessmentForms.id, id));
        await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'risk_assessment_form_updated', 'risk_assessment_form', id, {
          code: before.code,
          changed: Object.keys(changed),
          ...(changed.active !== undefined && { active: changed.active }),
          ...(changed.reviewMonths !== undefined && { reviewMonths: { from: before.reviewMonths, to: changed.reviewMonths } }),
        });
      }
      const [after] = await tx.select().from(riskAssessmentForms).where(eq(riskAssessmentForms.id, id));
      return after;
    });
  }

  /** The assessments the caller reads, newest first. */
  list(auth: AuthContext) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const viewer = await riskViewerOf(tx, auth);
      return {
        items: await tx
          .select(assessmentColumns)
          .from(riskAssessments)
          .where(this.readable(viewer))
          .orderBy(sql`${riskAssessments.createdAt} desc`)
          .limit(500),
      };
    });
  }

  private async find(tx: Transaction, viewer: RiskViewer, id: string, lock = false) {
    const query = tx.select(assessmentColumns).from(riskAssessments).where(and(eq(riskAssessments.id, id), this.readable(viewer)));
    const [found] = lock ? await query.for('update') : await query;
    if (!found) throw new NotFoundException();
    return found;
  }

  private async view(tx: Transaction, viewer: RiskViewer, id: string, auth?: AuthContext) {
    const a = await this.find(tx, viewer, id);
    const actionRows = await this.engine.listOf(tx, 'assessment', id);
    const rows = await tx.select(rowColumns).from(riskAssessmentRows).where(eq(riskAssessmentRows.assessmentId, id)).orderBy(asc(riskAssessmentRows.position));
    // What a row was carried to, as the reader may be told of it.
    const ids = rows.map((r) => r.riskId).filter((x): x is string => !!x);
    const seen = ids.length
      ? await tx.select({ id: risks.id, reference: risks.reference, status: risks.status }).from(risks).where(and(inArray(risks.id, ids), visible(viewer)))
      : [];
    const named = new Map(seen.map((r) => [r.id, r]));
    const manager = reaches(viewer.manageReach, a.orgUnitId);
    return {
      ...a,
      rows: rows.map((r) => ({ ...r, risk: r.riskId ? (named.get(r.riskId) ?? { id: r.riskId, reference: null, status: null }) : null })),
      actions: auth ? actionRows.map((x) => ({ ...this.engine.view(x, this.callerFor(auth, viewer, a)), rowId: x.assessmentRowId })) : [],
      moves: [
        ...(a.status === 'draft' && (manager || a.assessorId === viewer.userId) ? (['edit', 'complete'] as const) : []),
        ...(a.status === 'completed' && manager && a.assessorId !== viewer.userId ? (['approve'] as const) : []),
      ],
    };
  }

  detail(auth: AuthContext, id: string) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => this.view(tx, await riskViewerOf(tx, auth), id, auth));
  }

  /**
   * A new draft, for a manager of risks of the unit, on an active form; an
   * area form's rows are its hazards. 400 `unknown_form`, `unknown_unit`,
   * `unknown_assessment` for what is not the client's or not in use.
   */
  create(auth: AuthContext, input: z.infer<typeof assessmentCreateSchema>) {
    assertLanguages(auth, [input.subject]);
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const viewer = await riskViewerOf(tx, auth);
      if (!reaches(viewer.manageReach, input.orgUnitId)) throw notYours();
      const [unit] = await tx.select({ id: orgUnits.id }).from(orgUnits).where(and(eq(orgUnits.id, input.orgUnitId), eq(orgUnits.active, true)));
      if (!unit) throw new BadRequestException({ code: 'unknown_unit' });
      const [form] = await tx.select().from(riskAssessmentForms).where(and(eq(riskAssessmentForms.id, input.formId), eq(riskAssessmentForms.active, true)));
      if (!form) throw new BadRequestException({ code: 'unknown_form' });
      if (input.supersedesId) {
        const [before] = await tx
          .select({ id: riskAssessments.id })
          .from(riskAssessments)
          .where(and(eq(riskAssessments.id, input.supersedesId), eq(riskAssessments.status, 'approved'), eq(riskAssessments.orgUnitId, input.orgUnitId)));
        if (!before) throw new BadRequestException({ code: 'unknown_assessment' });
      }
      const today = todayOf(auth);
      const reference = await nextReference(tx, auth.tenant.id, 'RAS', Number(today.slice(0, 4)));
      const [made] = await tx
        .insert(riskAssessments)
        .values({
          tenantId: auth.tenant.id,
          reference,
          formId: form.id,
          kind: form.kind,
          orgUnitId: input.orgUnitId,
          subject: input.subject,
          assessorId: input.assessorId ?? auth.user.id,
          supersedesId: input.supersedesId ?? null,
          createdBy: auth.user.id,
        })
        .returning({ id: riskAssessments.id });
      if (form.kind === 'area' && form.hazards.length) {
        await tx.insert(riskAssessmentRows).values(
          form.hazards.map((h, i) => ({ tenantId: auth.tenant.id, assessmentId: made.id, position: i + 1, hazardKey: h.key, hazard: h.label })),
        );
      }
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'risk_assessment_created', 'risk_assessment', made.id, {
        reference,
        formId: form.id,
        kind: form.kind,
        orgUnitId: input.orgUnitId,
        assessorId: input.assessorId ?? auth.user.id,
        supersedesId: input.supersedesId ?? null,
      });
      return this.view(tx, viewer, made.id);
    });
  }

  /** A draft, locked, for its assessor or a manager of the unit, at the revision read. */
  private async draft(tx: Transaction, auth: AuthContext, id: string, revision: number) {
    const viewer = await riskViewerOf(tx, auth);
    const a = await this.find(tx, viewer, id, true);
    if (a.assessorId !== auth.user.id && !reaches(viewer.manageReach, a.orgUnitId)) throw notYours();
    if (a.revision !== revision) throw new ConflictException({ code: 'stale_assessment' });
    if (a.status !== 'draft') throw new ConflictException({ code: 'not_draft' });
    return { viewer, a };
  }

  /** Raises an assessment's revision for a change to what belongs to it. */
  async touch(tx: Transaction, id: string) {
    const [{ revision }] = await tx
      .update(riskAssessments)
      .set({ revision: sql`${riskAssessments.revision} + 1`, updatedAt: new Date() })
      .where(eq(riskAssessments.id, id))
      .returning({ revision: riskAssessments.revision });
    return revision;
  }

  /** Adds a row (`rowId` null) or changes one, in a draft, given the assessment's revision. */
  writeRow(auth: AuthContext, id: string, rowId: string | null, input: AssessmentRowInput) {
    assertLanguages(auth, input.hazard ? [input.hazard] : [], [input.task, input.whoHarmed, input.existingControls, ...(input.furtherControls ?? []).map((c) => c.description)]);
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const { viewer, a } = await this.draft(tx, auth, id, input.revision);
      const matrix = await matrixInUse(tx);
      const rated = (r: { likelihood: number; impact: number } | null | undefined) => (r ? rate(matrix, r.likelihood, r.impact) : r);
      const rating = rated(input.rating);
      const expected = rated(input.expected);
      if (rating && expected && expected.score > rating.score) throw new BadRequestException({ code: 'expected_above_rating' });
      const values = {
        ...(input.hazard !== undefined && { hazard: input.hazard }),
        ...(input.task !== undefined && { task: input.task }),
        ...(input.whoHarmed !== undefined && { whoHarmed: input.whoHarmed }),
        ...(input.existingControls !== undefined && { existingControls: input.existingControls }),
        ...(input.answer !== undefined && { answer: input.answer }),
        ...(input.furtherControls !== undefined && { furtherControls: input.furtherControls }),
        ...(input.ownerId !== undefined && { ownerId: input.ownerId }),
        ...(rating !== undefined && {
          likelihood: rating?.likelihood ?? null,
          impact: rating?.impact ?? null,
          score: rating?.score ?? null,
          band: rating?.band ?? null,
          matrixId: rating ? matrix.id : null,
        }),
        ...(expected !== undefined && {
          expectedLikelihood: expected?.likelihood ?? null,
          expectedImpact: expected?.impact ?? null,
          expectedScore: expected?.score ?? null,
          expectedBand: expected?.band ?? null,
        }),
      };
      let row: string;
      if (rowId === null) {
        if (!input.hazard) throw new BadRequestException({ code: 'hazard_required' });
        const [{ last }] = await tx.select({ last: max(riskAssessmentRows.position) }).from(riskAssessmentRows).where(eq(riskAssessmentRows.assessmentId, id));
        const [made] = await tx
          .insert(riskAssessmentRows)
          .values({ tenantId: auth.tenant.id, assessmentId: id, position: (last ?? 0) + 1, hazard: input.hazard, ...values })
          .returning({ id: riskAssessmentRows.id });
        row = made.id;
      } else {
        const done = await tx
          .update(riskAssessmentRows)
          .set({ ...values, revision: sql`${riskAssessmentRows.revision} + 1`, updatedAt: new Date() })
          .where(and(eq(riskAssessmentRows.id, rowId), eq(riskAssessmentRows.assessmentId, id)))
          .returning({ id: riskAssessmentRows.id });
        if (!done.length) throw new NotFoundException();
        row = rowId;
      }
      await this.touch(tx, id);
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, rowId ? 'risk_assessment_row_updated' : 'risk_assessment_row_added', 'risk_assessment', id, {
        rowId: row,
        answer: input.answer ?? undefined,
        band: rating?.band ?? undefined,
      });
      return this.view(tx, viewer, a.id);
    });
  }

  private async rowOf(tx: Transaction, id: string, rowId: string) {
    const [row] = await tx.select(rowColumns).from(riskAssessmentRows).where(and(eq(riskAssessmentRows.id, rowId), eq(riskAssessmentRows.assessmentId, id))).for('update');
    if (!row) throw new NotFoundException();
    if (row.riskId) throw new ConflictException({ code: 'row_carried' });
    if (row.band === null) throw new ConflictException({ code: 'row_not_rated' });
    return row;
  }

  /**
   * Raises a rated row to the register, as a proposed risk of the
   * assessment's unit (source `assessment`), for a manager of the unit:
   * its cause and event are the row's hazard, its consequence who could be
   * harmed. The row names it from then on.
   */
  raise(auth: AuthContext, id: string, rowId: string, input: z.infer<typeof rowRaiseSchema>) {
    assertLanguages(auth, [input.title]);
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const { viewer, a } = await this.draft(tx, auth, id, input.revision);
      if (!reaches(viewer.manageReach, a.orgUnitId)) throw notYours();
      const row = await this.rowOf(tx, id, rowId);
      const reference = await nextReference(tx, auth.tenant.id, 'RSK', Number(todayOf(auth).slice(0, 4)));
      // The row's rating goes with it as its current rating (quality review
      // 4, R2): a proposal rated High or Extreme is counted and shown so,
      // until a manager rates it when taking it onto the register.
      const rated: Rated | null =
        row.likelihood !== null && row.impact !== null && row.score !== null && row.band !== null && row.matrixId !== null
          ? { likelihood: row.likelihood, impact: row.impact, score: row.score, band: row.band, matrixId: row.matrixId }
          : null;
      const [risk] = await tx
        .insert(risks)
        .values({
          tenantId: auth.tenant.id,
          reference,
          orgUnitId: a.orgUnitId,
          categoryId: input.categoryId,
          title: input.title,
          cause: row.hazard,
          event: row.hazard,
          consequence: row.whoHarmed ?? row.hazard,
          ownerId: input.ownerId,
          status: 'proposed',
          source: 'assessment',
          ...(rated && copyValues('current', rated)),
          createdBy: auth.user.id,
        })
        .returning({ id: risks.id });
      if (rated) await writeRatings(tx, auth, risk.id, { current: { ...rated, rationale: null } });
      const ratings = rated ? { current: { likelihood: rated.likelihood, impact: rated.impact, score: rated.score, band: rated.band } } : {};
      await tx.execute(sql`insert into risk_events (tenant_id, risk_id, kind, actor_id, details)
        values (${auth.tenant.id}, ${risk.id}, 'created', ${auth.user.id}, ${JSON.stringify({ status: 'proposed', source: 'assessment', ratings, nextReviewOn: null })}::jsonb)`);
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'risk_created', 'risk', risk.id, {
        reference,
        source: 'assessment',
        status: 'proposed',
        orgUnitId: a.orgUnitId,
        categoryId: input.categoryId,
        ownerId: input.ownerId,
      });
      return this.carry(tx, auth, viewer, a.id, row.id, risk.id, 'raised');
    });
  }

  /** Links a rated row to a risk on the register (open or proposed) the caller reads: 400 `unknown_risk` otherwise. */
  link(auth: AuthContext, id: string, rowId: string, input: z.infer<typeof rowLinkSchema>) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const { viewer, a } = await this.draft(tx, auth, id, input.revision);
      await this.rowOf(tx, id, rowId);
      const [risk] = await tx
        .select({ id: risks.id })
        .from(risks)
        .where(and(eq(risks.id, input.riskId), inArray(risks.status, ['open', 'proposed']), visible(viewer)));
      if (!risk) throw new BadRequestException({ code: 'unknown_risk' });
      return this.carry(tx, auth, viewer, a.id, rowId, risk.id, 'linked');
    });
  }

  private async carry(tx: Transaction, auth: AuthContext, viewer: RiskViewer, id: string, rowId: string, riskId: string, how: 'raised' | 'linked') {
    await tx
      .update(riskAssessmentRows)
      .set({ riskId, carried: how, carriedBy: auth.user.id, carriedAt: new Date(), revision: sql`${riskAssessmentRows.revision} + 1`, updatedAt: new Date() })
      .where(eq(riskAssessmentRows.id, rowId));
    await this.touch(tx, id);
    await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, how === 'raised' ? 'risk_assessment_row_raised' : 'risk_assessment_row_linked', 'risk_assessment', id, { rowId, riskId });
    return this.view(tx, viewer, id);
  }

  /**
   * Completed by its assessor or a manager: every row of an area form
   * answered, every row "a risk" (or of a HIRA) rated, and every row at or
   * above the threshold carried to the register (409 `rows_not_carried`,
   * with the rows).
   */
  complete(auth: AuthContext, id: string, revision: number) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const { viewer, a } = await this.draft(tx, auth, id, revision);
      const rows = await tx.select(rowColumns).from(riskAssessmentRows).where(eq(riskAssessmentRows.assessmentId, id));
      const unanswered = rows.filter((r) => (a.kind === 'area' && r.answer === null) || ((a.kind === 'hira' || r.answer === 'risk') && r.band === null));
      if (rows.length === 0 || unanswered.length) {
        throw new ConflictException({ code: 'rows_not_answered', rowIds: unanswered.map((r) => r.id) });
      }
      const { assessmentThresholdBand } = await riskSettingsOf(tx);
      const due = rows.filter((r) => r.band && rankOf(r.band) >= rankOf(assessmentThresholdBand) && !r.riskId);
      if (due.length) throw new ConflictException({ code: 'rows_not_carried', rowIds: due.map((r) => r.id) });
      await tx
        .update(riskAssessments)
        .set({ status: 'completed', completedBy: auth.user.id, completedAt: new Date(), revision: sql`${riskAssessments.revision} + 1`, updatedAt: new Date() })
        .where(eq(riskAssessments.id, id));
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'risk_assessment_completed', 'risk_assessment', id, { rows: rows.length });
      return this.view(tx, viewer, id);
    });
  }

  /**
   * Approved by a manager of the unit other than the assessor (403
   * `same_person`): due for review the form's months later; the one it
   * supersedes is superseded.
   */
  approve(auth: AuthContext, id: string, revision: number) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const viewer = await riskViewerOf(tx, auth);
      const a = await this.find(tx, viewer, id, true);
      if (!reaches(viewer.manageReach, a.orgUnitId)) throw notYours();
      if (a.revision !== revision) throw new ConflictException({ code: 'stale_assessment' });
      if (a.status !== 'completed') throw new ConflictException({ code: 'not_completed' });
      if (a.assessorId === auth.user.id) throw new ForbiddenException({ code: 'same_person' });
      const [form] = await tx.select({ months: riskAssessmentForms.reviewMonths }).from(riskAssessmentForms).where(eq(riskAssessmentForms.id, a.formId));
      const reviewDueOn = addMonths(todayOf(auth), form.months);
      const now = new Date();
      await tx
        .update(riskAssessments)
        .set({ status: 'approved', approvedBy: auth.user.id, approvedAt: now, reviewDueOn, revision: sql`${riskAssessments.revision} + 1`, updatedAt: now })
        .where(eq(riskAssessments.id, id));
      if (a.supersedesId) {
        await tx
          .update(riskAssessments)
          .set({ status: 'superseded', supersededAt: now, revision: sql`${riskAssessments.revision} + 1`, updatedAt: now })
          .where(and(eq(riskAssessments.id, a.supersedesId), eq(riskAssessments.status, 'approved')));
      }
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'risk_assessment_approved', 'risk_assessment', id, {
        reviewDueOn,
        supersedesId: a.supersedesId,
      });
      return this.view(tx, viewer, id);
    });
  }

  /** The assessments behind a risk, for its page: those the reader reads. */
  async behind(tx: Transaction, viewer: RiskViewer, riskId: string) {
    return tx
      .selectDistinct({ id: riskAssessments.id, reference: riskAssessments.reference, subject: riskAssessments.subject, status: riskAssessments.status })
      .from(riskAssessmentRows)
      .innerJoin(riskAssessments, eq(riskAssessments.id, riskAssessmentRows.assessmentId))
      .where(and(eq(riskAssessmentRows.riskId, riskId), this.readable(viewer)));
  }
}

