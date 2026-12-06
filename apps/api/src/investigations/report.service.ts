import { createHash, randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { ActionsService } from '../actions/actions.service.js';
import { ApprovalEngine, type Run, type RunStep, type SubjectContext } from '../approvals/approval-engine.service.js';
import { contentHash, SignatureService } from '../approvals/signatures.js';
import type { Transaction } from '../database/client.js';
import { approvalRoutes, approvalRouteSteps, investigationReports, investigations, orgUnits, roleAssignments, roles, users } from '../database/schema.js';
import { TenantDb } from '../database/tenant-db.service.js';
import { AuthService, type AuthContext } from '../identity/auth.service.js';
import { reachOf } from '../identity/scope.js';
import { ProvisioningService } from '../identity/provisioning.service.js';
import { fitsLanguages, sameText, SUPPORTED_LOCALES, type Locale, type Localized } from '../i18n/locales.js';
import { profileOf } from '../i18n/profiles.js';
import { dayOf } from '../i18n/time-zones.js';
import { PdfRenderer } from '../policies/pdf/renderer.js';
import { AnalysisService } from './analysis.service.js';
import type { StartingCategory } from './categories.js';
import { InvestigationNotifier } from './notifier.js';
import { InvestigationsService } from './investigations.service.js';
import { RecommendationsService } from './recommendations.service.js';
import type { ReportContent } from './report-content.js';
import { reportPdfHtml, type ReportDecision } from './report-pdf.js';

/** What makes someone eligible for a step of the route: managing investigations over the unit (decision 2). */
const SIGNER = 'investigations.manage' as const;

type ReportRow = typeof investigationReports.$inferSelect;
type DraftInput = {
  summary?: Localized | null;
  findings?: Localized | null;
  conclusions?: Localized | null;
  noRecommendationReason?: Localized | null;
  noStrongActionReason?: Localized | null;
  revision: number;
};
type RouteStepInput = { kind: 'review' | 'approve'; roleId?: string; userId?: string; dueInDays: number };

/**
 * The report of an investigation (docs/specs/investigations.md, step 4,
 * decision 14). Its draft (summary, findings, conclusions) is written by the
 * team and the managers while the investigation is open. Submitted, its
 * whole content is fixed and hashed (`investigation_reports`) and goes
 * through the approval route `investigation`; nobody who prepared it (its
 * team, whoever submitted it) decides a step, and each decision is signed
 * with the password or signing PIN, over the content as submitted.
 * Returned, the investigation is open again; approved, it is closed. The
 * PDF is of the latest report in review or approved.
 */
@Injectable()
export class ReportService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly provisioning: ProvisioningService,
    private readonly auth: AuthService,
    private readonly investigations: InvestigationsService,
    private readonly analysis: AnalysisService,
    private readonly recommendations: RecommendationsService,
    private readonly actions: ActionsService,
    private readonly engine: ApprovalEngine,
    private readonly signatures: SignatureService,
    private readonly renderer: PdfRenderer,
    private readonly notifier: InvestigationNotifier,
  ) {}

  // Reading.

  get(auth: AuthContext, id: string) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const { row, onTeam, manages } = await this.investigations.readable(tx, auth, id);
      const [draft] = await tx
        .select({
          summary: investigations.summary,
          findings: investigations.findings,
          conclusions: investigations.conclusions,
          noRecommendationReason: investigations.noRecommendationReason,
          noStrongActionReason: investigations.noStrongActionReason,
          sentinel: investigations.sentinel,
          approvedAt: investigations.approvedAt,
        })
        .from(investigations)
        .where(eq(investigations.id, id));
      const reports = await this.reportsOf(tx, id);
      const runs = await this.engine.runs(tx, reports.map((r) => r.runId));
      const people = await this.names(tx, [...reports.map((r) => r.submittedBy), ...runs.flatMap((r) => r.steps.map((s) => s.decidedBy))]);
      const writes = (onTeam || manages) && row.status === 'open';
      const missing = writes ? await this.missing(tx, auth, id, draft) : [];
      const latest = reports[0] ?? null;
      const pending = latest?.status === 'in_review' ? await this.blockOf(tx, auth, row, latest, runs.find((r) => r.id === latest.runId)!) : null;
      return {
        revision: row.revision,
        status: row.status,
        // The working draft only to the team and managers; others read what was submitted (security review 28, L5).
        draft:
          onTeam || manages
            ? {
                summary: draft.summary,
                findings: draft.findings,
                conclusions: draft.conclusions,
                noRecommendationReason: draft.noRecommendationReason,
                noStrongActionReason: draft.noStrongActionReason,
              }
            : null,
        // What submitting will need acknowledged (I2).
        weakOnly: writes ? this.recommendations.weakOnlyOf(await this.recommendations.recommendationsOf(tx, id), await this.actions.listOf(tx, 'investigation', id)) : null,
        approvedAt: draft.approvedAt,
        canEdit: writes,
        canSubmit: writes && missing.length === 0,
        missing,
        canDecide: pending !== null && pending.block === null,
        decisionBlocked: pending?.block ?? null,
        current: latest && latest.status !== 'returned' ? { id: latest.id, number: latest.number, status: latest.status, contentHash: latest.contentHash, content: latest.content } : null,
        submissions: reports.map((r) => {
          const run = runs.find((x) => x.id === r.runId)!;
          return {
            id: r.id,
            number: r.number,
            status: r.status,
            contentHash: r.contentHash,
            submittedAt: r.submittedAt,
            submittedBy: people.get(r.submittedBy) ?? null,
            decidedAt: r.decidedAt,
            steps: run.steps.map((s) => ({
              position: s.position,
              kind: s.kind,
              status: s.status,
              assigneeRoleId: s.assigneeRoleId,
              assigneeUserId: s.assigneeUserId,
              dueAt: s.dueAt,
              decidedBy: s.decidedBy ? (people.get(s.decidedBy) ?? null) : null,
              decidedAt: s.decidedAt,
              comment: s.comment,
              signatureId: s.signatureId,
            })),
          };
        }),
      };
    });
  }

  private reportsOf(tx: Transaction, id: string) {
    return tx
      .select()
      .from(investigationReports)
      .where(eq(investigationReports.investigationId, id))
      .orderBy(desc(investigationReports.number));
  }

  /** What the draft still needs before it can be submitted (409 `report_incomplete` lists them). */
  private async missing(
    tx: Transaction,
    auth: AuthContext,
    id: string,
    draft: {
      summary: Localized | null;
      findings: Localized | null;
      conclusions: Localized | null;
      noRecommendationReason: Localized | null;
      noStrongActionReason: Localized | null;
      sentinel: boolean;
    },
  ) {
    const out: string[] = [];
    if (!draft.summary) out.push('summary');
    if (!draft.findings) out.push('findings');
    if (!draft.conclusions) out.push('conclusions');
    const analysis = await this.analysis.analysisOf(tx, auth, id, false);
    if (analysis.rootCauses === 0) out.push('root_cause');
    // Quality review 6, I2 (decision Q5): every root cause answered by a
    // recommendation, or a reason stated for none; a sentinel event's RCA
    // with at least one stronger or intermediate action made, or a reason
    // stated, which the approver signs with the report.
    const recs = await this.recommendations.recommendationsOf(tx, id);
    const answered = new Set(recs.flatMap((r) => r.causeIds));
    const unanswered = analysis.causes.filter((c) => c.classification === 'root' && !answered.has(c.id));
    if (unanswered.length > 0 && !draft.noRecommendationReason) out.push('recommendation_for_root_cause');
    if (draft.sentinel && !draft.noStrongActionReason) {
      const made = (await this.actions.listOf(tx, 'investigation', id)).filter((a) => a.status !== 'cancelled');
      if (!made.some((a) => a.strength === 'stronger' || a.strength === 'intermediate')) out.push('strong_action');
    }
    return out;
  }

  // The draft.

  saveDraft(auth: AuthContext, id: string, input: DraftInput) {
    for (const v of [input.summary, input.findings, input.conclusions, input.noRecommendationReason, input.noStrongActionReason]) {
      if (v && !fitsLanguages(v, auth.tenant)) throw new BadRequestException({ code: 'unsupported_language' });
    }
    return this.analysis.write({ auth, id }, async (tx) => {
      const [before] = await tx
        .select({
          summary: investigations.summary,
          findings: investigations.findings,
          conclusions: investigations.conclusions,
          noRecommendationReason: investigations.noRecommendationReason,
          noStrongActionReason: investigations.noStrongActionReason,
          revision: investigations.revision,
        })
        .from(investigations)
        .where(eq(investigations.id, id));
      if (before.revision !== input.revision) throw new ConflictException({ code: 'stale_investigation' });
      const set: Partial<typeof investigations.$inferInsert> = {};
      const changed: string[] = [];
      for (const field of ['summary', 'findings', 'conclusions', 'noRecommendationReason', 'noStrongActionReason'] as const) {
        const next = input[field];
        if (next !== undefined && !sameText(next, before[field])) {
          set[field] = next;
          changed.push(field);
        }
      }
      if (changed.length > 0) {
        await tx.update(investigations).set({ ...set, revision: before.revision + 1, updatedAt: new Date() }).where(eq(investigations.id, id));
        await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'investigation_report_saved', 'investigation', id, { changed });
      }
      return { revision: changed.length > 0 ? before.revision + 1 : before.revision, changed };
    });
  }

  // Submitting.

  /** The content as it stands: what a submission fixes and every signature is over. */
  private async contentOf(tx: Transaction, auth: AuthContext, id: string): Promise<ReportContent> {
    const detail = await this.investigations.view(tx, auth, id);
    const [row] = await tx
      .select({
        summary: investigations.summary,
        findings: investigations.findings,
        conclusions: investigations.conclusions,
        openedAt: investigations.openedAt,
        dueOn: investigations.dueOn,
        originalDueOn: investigations.originalDueOn,
        sentinelDueOn: investigations.sentinelDueOn,
        sentinelDays: investigations.sentinelDays,
        noRecommendationReason: investigations.noRecommendationReason,
        noStrongActionReason: investigations.noStrongActionReason,
      })
      .from(investigations)
      .where(eq(investigations.id, id));
    const analysis = await this.analysis.analysisOf(tx, auth, id, false);
    const linked = await this.investigations.sentinelSince(tx, auth, id);
    const recs = await this.recommendations.recommendationsOf(tx, id);
    const list = await this.actions.listOf(tx, 'investigation', id);
    const people = await this.names(tx, [...recs.map((r) => r.proposedOwnerId), ...list.map((a) => a.ownerId)]);
    const category = (categoryId: string | null) => {
      const c = categoryId ? analysis.categories.find((x) => x.id === categoryId) : null;
      return c ? { code: c.code as StartingCategory | null, name: c.name } : null;
    };
    const cause = (c: (typeof analysis.causes)[number]) => ({ id: c.id, text: c.text, category: category(c.categoryId) });
    return {
      reference: detail.reference,
      title: detail.title,
      orgUnitId: detail.orgUnitId,
      sentinel: detail.sentinel,
      openedOn: dayOf(row.openedAt, auth.tenant.timeZone),
      incidents: detail.incidents.map((i) => ({ id: i.id, reference: i.reference })),
      team: {
        lead: { id: detail.lead!.id, name: detail.lead!.name },
        members: detail.members.map((m) => ({ id: m.id, name: m.name })),
      },
      summary: row.summary,
      findings: row.findings,
      conclusions: row.conclusions,
      timeline: analysis.timeline.map((t) => ({ id: t.id, at: t.at.toISOString(), on: t.on, precision: t.precision as 'day' | 'minute', text: t.text, source: t.source })),
      rootCauses: analysis.causes.filter((c) => c.classification === 'root').map(cause),
      contributingFactors: analysis.causes.filter((c) => c.classification === 'contributing').map(cause),
      recommendations: recs.map((r) => {
        const action = r.actionId ? list.find((a) => a.id === r.actionId) : null;
        const person = (userId: string | null) => (userId && people.get(userId) ? { id: userId, name: people.get(userId)!.name } : null);
        return {
          id: r.id,
          text: r.text,
          strength: r.strength,
          hierarchy: r.hierarchy,
          causeIds: r.causeIds,
          proposedOwner: person(r.proposedOwnerId),
          proposedDueOn: r.proposedDueOn,
          action: action ? { id: action.id, reference: action.reference, owner: person(action.ownerId), dueOn: action.dueOn, strength: action.strength } : null,
        };
      }),
      weakOnly: this.recommendations.weakOnlyOf(recs, list),
      noRecommendationReason: row.noRecommendationReason,
      noStrongActionReason: row.noStrongActionReason,
      weakOnlyAcknowledged: false,
      sentinelSince: linked,
      dueOn: row.dueOn,
      originalDueOn: row.originalDueOn,
      sentinelDueOn: row.sentinelDueOn,
      sentinelDays: row.sentinelDays,
      chains: analysis.chains.map((c) => ({ problem: c.problem, whys: c.whys })),
      fishbone: analysis.categories
        .map((c) => ({
          category: { code: c.code as StartingCategory | null, name: c.name },
          causes: analysis.causes.filter((x) => x.categoryId === c.id).map((x) => ({ text: x.text, classification: x.classification })),
        }))
        .filter((c) => c.causes.length > 0),
    };
  }

  /**
   * Submits the report, for the team or a manager while open: summary,
   * findings and conclusions written and at least one root cause (409
   * `report_incomplete` with what is `missing`), a route (409 `no_route`)
   * whose steps people other than the team and the submitter can decide
   * (409 `no_assignee`).
   */
  submit(auth: AuthContext, id: string, input: { revision: number; acknowledgeWeakOnly?: true }) {
    return this.analysis.write({ auth, id }, async (tx) => {
      const [draft] = await tx
        .select({
          summary: investigations.summary,
          findings: investigations.findings,
          conclusions: investigations.conclusions,
          noRecommendationReason: investigations.noRecommendationReason,
          noStrongActionReason: investigations.noStrongActionReason,
          sentinel: investigations.sentinel,
          revision: investigations.revision,
          orgUnitId: investigations.orgUnitId,
        })
        .from(investigations)
        .where(eq(investigations.id, id));
      if (draft.revision !== input.revision) throw new ConflictException({ code: 'stale_investigation' });
      const missing = await this.missing(tx, auth, id, draft);
      if (missing.length > 0) throw new ConflictException({ code: 'report_incomplete', missing });
      const route = await this.engine.routeFor(tx, 'investigation', null, null);
      if (!route) throw new ConflictException({ code: 'no_route' });
      const content = await this.contentOf(tx, auth, id);
      // Every recommendation of the weaker kind: the submitter acknowledges
      // it, and the report says so (quality review 6, I2).
      if (content.weakOnly && !input.acknowledgeWeakOnly) throw new ConflictException({ code: 'weak_only_unacknowledged' });
      content.weakOnlyAcknowledged = content.weakOnly;
      const hash = contentHash(content);
      const excluded = await this.preparersOf(tx, id, content, auth.user.id);
      const now = new Date();
      const [{ count }] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(investigationReports)
        .where(eq(investigationReports.investigationId, id));
      // The run names the report by an id given here, and the report its run.
      const reportId = randomUUID();
      const { run, assignees } = await this.engine
        .start(tx, auth.tenant.id, {
          routeId: route.id,
          subjectType: 'investigation_report',
          subjectId: reportId,
          startedBy: auth.user.id,
          ctx: this.contextOf(draft.orgUnitId),
          excluded,
          now,
          timeZone: auth.tenant.timeZone,
        })
        .catch((e: unknown) => this.noAssigneeReason(tx, e, route.id, draft.orgUnitId, excluded));
      await tx.insert(investigationReports).values({
        id: reportId,
        tenantId: auth.tenant.id,
        investigationId: id,
        number: count + 1,
        content,
        contentHash: hash,
        submittedBy: auth.user.id,
        submittedAt: now,
        runId: run.id,
        preparedBy: excluded,
      });
      await tx.update(investigations).set({ status: 'in_review', revision: draft.revision + 1, updatedAt: now }).where(eq(investigations.id, id));
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'investigation_report_submitted', 'investigation', id, {
        runId: run.id,
        contentHash: hash,
        rootCauses: content.rootCauses.length,
        recommendations: content.recommendations.length,
      });
      await this.notifier.stepAssigned(tx, auth, { id, reference: content.reference, sentinel: content.sentinel }, run.steps[0], assignees);
      return this.answer(tx, auth, id);
    });
  }

  /**
   * Who prepared the report, and may decide no step of it (security review
   * 28, M2): its team as submitted and everyone ever on it; whoever wrote,
   * changed or took off an entry of its analysis or a recommendation, or
   * saved its draft (by their own columns, and by the audit entries of
   * those writes, in the same transactions); and whoever submits it. Kept
   * on the report (`prepared_by`).
   */
  private async preparersOf(tx: Transaction, id: string, content: Pick<ReportContent, 'team'>, submitter: string) {
    const { rows } = await tx.execute<{ id: string }>(sql`
      select user_id as id from investigation_members where investigation_id = ${id}::uuid
      union select written_by from investigation_timeline where investigation_id = ${id}::uuid
      union select removed_by from investigation_timeline where investigation_id = ${id}::uuid
      union select written_by from investigation_notes where investigation_id = ${id}::uuid
      union select removed_by from investigation_notes where investigation_id = ${id}::uuid
      union select corrected_by from investigation_notes where investigation_id = ${id}::uuid
      union select written_by from investigation_why_chains where investigation_id = ${id}::uuid
      union select removed_by from investigation_why_chains where investigation_id = ${id}::uuid
      -- The starting categories are written by whoever opened it: not a part of the analysis.
      union select written_by from investigation_categories where investigation_id = ${id}::uuid and code is null
      union select removed_by from investigation_categories where investigation_id = ${id}::uuid
      union select written_by from investigation_causes where investigation_id = ${id}::uuid
      union select removed_by from investigation_causes where investigation_id = ${id}::uuid
      union select written_by from investigation_recommendations where investigation_id = ${id}::uuid
      union select removed_by from investigation_recommendations where investigation_id = ${id}::uuid
      union select actor_id from audit_log
        where entity_type = 'investigation' and entity_id = ${id}::uuid
          and action in ('investigation_entry_added', 'investigation_entry_changed', 'investigation_entry_removed',
            'investigation_recommendation_added', 'investigation_recommendation_changed', 'investigation_recommendation_removed',
            'investigation_report_saved')`);
    return [
      ...new Set(
        [content.team.lead.id, ...content.team.members.map((m) => m.id), submitter, ...rows.map((r) => r.id)].filter((u): u is string => !!u),
      ),
    ].sort();
  }

  /**
   * Names why nobody can decide a step (quality review 6, I4): `prepared`
   * when its only eligible people prepared the report (in a small hospital,
   * the Quality officer who led it), `none_eligible` when nobody holds what
   * the step names, `not_enough_people` when each step cannot have its own
   * person. Anything else is thrown as it came.
   */
  private async noAssigneeReason(tx: Transaction, e: unknown, routeId: string, orgUnitId: string | null, excluded: string[]): Promise<never> {
    const body = e instanceof ConflictException ? (e.getResponse() as { code?: string; position?: number }) : null;
    if (body?.code !== 'no_assignee') throw e;
    const step = (await this.engine.stepsOf(tx, routeId)).find((s) => s.position === body.position);
    const eligible = step ? await this.engine.assignees(tx, step, this.contextOf(orgUnitId)) : [];
    const reason = eligible.length === 0 ? 'none_eligible' : eligible.every((u) => excluded.includes(u)) ? 'prepared' : 'not_enough_people';
    throw new ConflictException({ code: 'no_assignee', position: body.position, reason, eligible: eligible.length });
  }

  private contextOf(orgUnitId: string | null): SubjectContext {
    return { unitId: orgUnitId, permission: SIGNER };
  }

  /**
   * How many investigation reports' current step the caller may decide
   * now, in their transaction (the sidebar, `GET /me/waiting`): as
   * `blockOf` says, an assignee of the current step, who prepared none of
   * the report and decided no earlier step of its run; and only where they
   * can open the investigation, as `readable` says: on its team, or
   * `investigations.view` or `investigations.manage` over its unit
   * (security review 30, L4).
   */
  async stepsWaitingIn(tx: Transaction, auth: AuthContext) {
    const assignment = await this.engine.assignmentOf(tx, auth.user.id, SIGNER);
    const me = auth.user.id;
    const reach = reachOf(auth, ['investigations.view', 'investigations.manage']);
    const within =
      reach === 'all'
        ? sql`true`
        : reach.length === 0
          ? sql`false`
          : sql`i.org_unit_id in (${sql.join(reach.map((id) => sql`${id}::uuid`), sql`, `)})`;
    const { rows } = await tx.execute<{ n: number }>(sql`
      select count(*)::int as n
      from approval_run_steps s
      join approval_runs r on r.id = s.run_id
      join ${investigationReports} p on p.id = r.subject_id
      join ${investigations} i on i.id = p.investigation_id
      where r.subject_type = 'investigation_report' and r.status = 'in_progress' and s.status = 'pending'
        and p.status = 'in_review'
        and ${this.engine.assignedTo(assignment, sql`i.org_unit_id`, { assigneeUserId: sql`s.assignee_user_id`, assigneeRoleId: sql`s.assignee_role_id` })}
        and not (${me}::uuid = any(p.prepared_by))
        and not exists (select from approval_run_steps d where d.run_id = r.id and d.decided_by = ${me}::uuid)
        and (${within} or exists (select from investigation_members m
          where m.investigation_id = i.id and m.user_id = ${me}::uuid and m.removed_at is null))`);
    return Number(rows[0]?.n ?? 0);
  }

  // Deciding.

  /**
   * Why the caller may not decide the current step, or null: 403
   * `not_assignee`, 409 `not_current_step` (theirs comes later), 403
   * `same_person` (prepared it, or decided an earlier step).
   */
  private async blockOf(tx: Transaction, auth: AuthContext, row: { orgUnitId: string | null }, report: ReportRow, run: Run) {
    const step = this.engine.pendingStep(run);
    if (!step) return null;
    const assignment = await this.engine.assignmentOf(tx, auth.user.id, SIGNER);
    const mine = (s: RunStep) => this.engine.isAssignee(assignment, s, row.orgUnitId);
    let block: string | null = null;
    if (!mine(step)) block = run.steps.some((s) => s.status === 'waiting' && mine(s)) ? 'not_current_step' : 'not_assignee';
    else if (report.preparedBy.includes(auth.user.id)) block = 'same_person';
    else if (this.engine.decidersOf(run).includes(auth.user.id)) block = 'same_person';
    return { step, block };
  }

  /** The report in review and its run, locked, if the caller may decide its current step. */
  private async decision(tx: Transaction, auth: AuthContext, id: string, revision: number, lock: boolean) {
    const { row } = await this.investigations.readable(tx, auth, id, lock);
    if (row.revision !== revision) throw new ConflictException({ code: 'stale_investigation' });
    if (row.status !== 'in_review') throw new ConflictException({ code: 'not_in_review' });
    const [report] = await tx
      .select()
      .from(investigationReports)
      .where(and(eq(investigationReports.investigationId, id), eq(investigationReports.status, 'in_review')));
    if (!report) throw new ConflictException({ code: 'not_in_review' });
    const run = await this.engine.current(tx, 'investigation_report', report.id, { lock });
    if (!run) throw new ConflictException({ code: 'not_in_review' });
    const found = await this.blockOf(tx, auth, row, report, run);
    if (!found) throw new ConflictException({ code: 'not_in_review' });
    if (found.block === 'not_current_step') throw new ConflictException({ code: 'not_current_step' });
    if (found.block) throw new ForbiddenException({ code: found.block });
    return { row, report, run, step: found.step };
  }

  /**
   * Approves the current step with the signer's signature (meaning
   * `investigation_report_approved`, or `reviewed` for a review step), over
   * the report as submitted. After the last step, the investigation is
   * approved, and closed.
   */
  async approve(auth: AuthContext, id: string, input: { revision: number; password: string; comment?: string }, ip: string | null) {
    await this.tenantDb.withTenant(auth.tenant.id, (tx) => this.decision(tx, auth, id, input.revision, false));
    await this.auth.confirmPassword(auth, input.password, 'investigation_report', ip);
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const { row, report, run, step } = await this.decision(tx, auth, id, input.revision, true);
      const now = new Date();
      const signature = await this.signatures.sign(tx, auth.tenant.id, {
        userId: auth.user.id,
        meaning: step.kind === 'review' ? 'reviewed' : 'investigation_report_approved',
        subjectType: 'investigation_report',
        subjectId: report.id,
        content: report.content,
      });
      const outcome = await this.engine.decide(tx, run, {
        userId: auth.user.id,
        outcome: 'approved',
        comment: input.comment ?? null,
        signatureId: signature.id,
        ctx: this.contextOf(row.orgUnitId),
        excluded: report.preparedBy,
        now,
        timeZone: auth.tenant.timeZone,
      });
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'investigation_step_decided', 'investigation', id, {
        runId: run.id,
        step: step.position,
        decision: 'approved',
        signatureId: signature.id,
        contentHash: signature.contentHash,
      });
      if (outcome.status === 'approved') {
        await tx.update(investigationReports).set({ status: 'approved', decidedAt: now }).where(eq(investigationReports.id, report.id));
        await tx
          .update(investigations)
          .set({ status: 'approved', approvedAt: now, revision: row.revision + 1, updatedAt: now })
          .where(eq(investigations.id, id));
        await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'investigation_approved', 'investigation', id, { runId: run.id, contentHash: report.contentHash });
        await this.notifier.decided(tx, auth, row, 'approved', report.preparedBy);
      } else {
        await tx.update(investigations).set({ revision: row.revision + 1, updatedAt: now }).where(eq(investigations.id, id));
        if (outcome.next) await this.notifier.stepAssigned(tx, auth, row, outcome.next, outcome.nextAssignees);
      }
      return this.answer(tx, auth, id);
    });
  }

  /**
   * Returns the report to its team from the current step, with a comment,
   * signed (meaning `investigation_report_returned`): the investigation is
   * open again, its draft as it was, to be changed and submitted again.
   */
  async returnReport(auth: AuthContext, id: string, input: { revision: number; password: string; comment: string }, ip: string | null) {
    await this.tenantDb.withTenant(auth.tenant.id, (tx) => this.decision(tx, auth, id, input.revision, false));
    await this.auth.confirmPassword(auth, input.password, 'investigation_report', ip);
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const { row, report, run, step } = await this.decision(tx, auth, id, input.revision, true);
      const now = new Date();
      const signature = await this.signatures.sign(tx, auth.tenant.id, {
        userId: auth.user.id,
        meaning: 'investigation_report_returned',
        subjectType: 'investigation_report',
        subjectId: report.id,
        content: report.content,
      });
      await this.engine.decide(tx, run, {
        userId: auth.user.id,
        outcome: 'returned',
        comment: input.comment,
        signatureId: signature.id,
        ctx: this.contextOf(row.orgUnitId),
        excluded: report.preparedBy,
        now,
        timeZone: auth.tenant.timeZone,
      });
      await tx.update(investigationReports).set({ status: 'returned', decidedAt: now }).where(eq(investigationReports.id, report.id));
      await tx.update(investigations).set({ status: 'open', revision: row.revision + 1, updatedAt: now }).where(eq(investigations.id, id));
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'investigation_step_decided', 'investigation', id, {
        runId: run.id,
        step: step.position,
        decision: 'returned',
        signatureId: signature.id,
        contentHash: signature.contentHash,
      });
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'investigation_returned', 'investigation', id, { runId: run.id, step: step.position, reasonGiven: true });
      await this.notifier.decided(tx, auth, row, 'returned', report.preparedBy);
      return this.answer(tx, auth, id);
    });
  }

  private async answer(tx: Transaction, auth: AuthContext, id: string) {
    return this.investigations.view(tx, auth, id);
  }

  // The PDF.

  /** The page's language, then a second side by side: each one of the client's, not the same twice. */
  private languages(auth: AuthContext, asked: { locale?: Locale; second?: Locale }): Locale[] {
    const ours = (l: string): l is Locale => auth.tenant.locales.includes(l) && (SUPPORTED_LOCALES as readonly string[]).includes(l);
    const main = asked.locale ?? auth.tenant.defaultLocale;
    if (!ours(main)) throw new BadRequestException({ code: 'language_mismatch', field: 'locale' });
    if (asked.second === undefined) return [main];
    if (!ours(asked.second) || asked.second === main) throw new BadRequestException({ code: 'language_mismatch', field: 'second' });
    return [main, asked.second];
  }

  /** The latest report in review or approved, as a PDF, for the investigation's readers (409 `not_submitted`). Audited. */
  async pdf(auth: AuthContext, id: string, asked: { locale?: Locale; second?: Locale }, ip: string | null) {
    const locales = this.languages(auth, asked);
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      await this.investigations.readable(tx, auth, id);
      const [report] = await tx
        .select()
        .from(investigationReports)
        .where(and(eq(investigationReports.investigationId, id), inArray(investigationReports.status, ['in_review', 'approved'])))
        .orderBy(desc(investigationReports.number))
        .limit(1);
      if (!report) throw new ConflictException({ code: 'not_submitted' });
      const content = report.content as ReportContent;
      const [run] = await this.engine.runs(tx, [report.runId]);
      const people = await this.names(tx, run.steps.map((s) => s.decidedBy));
      const decisions: ReportDecision[] = run.steps.map((s) => ({
        position: s.position,
        kind: s.kind as 'review' | 'approve',
        status: s.status as ReportDecision['status'],
        decidedBy: s.decidedBy ? (people.get(s.decidedBy)?.name ?? null) : null,
        decidedAt: s.decidedAt,
      }));
      const [unit] = content.orgUnitId ? await tx.select({ name: orgUnits.name }).from(orgUnits).where(eq(orgUnits.id, content.orgUnitId)) : [];
      const html = reportPdfHtml({
        locales,
        profile: profileOf(auth.tenant),
        defaultLocale: auth.tenant.defaultLocale,
        organization: auth.tenant.name as Localized,
        zone: auth.tenant.timeZone,
        today: dayOf(new Date(), auth.tenant.timeZone),
        unitName: unit?.name ?? null,
        status: report.status as 'in_review' | 'approved',
        approvedAt: report.status === 'approved' ? report.decidedAt : null,
        number: report.number,
        submittedAt: report.submittedAt,
        contentHash: report.contentHash,
        content,
        decisions,
        fontFaces: this.renderer.fontFaces,
      });
      const pdf = await this.renderer.render(html, auth.tenant);
      const sha256 = createHash('sha256').update(pdf).digest('hex');
      const pages = (pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) ?? []).length;
      await this.provisioning.audit(
        tx,
        auth.tenant.id,
        auth.user.id,
        'investigation_report_printed',
        'investigation',
        id,
        { locale: locales[0], languages: locales, pages, sha256 },
        ip,
      );
      return { pdf, sha256, fileName: `${content.reference}-${locales.join('-')}.pdf` };
    });
  }

  // The route, in the investigations settings.

  /** The client's roles that hold `investigations.manage`, which a step of the route may name. */
  routeRoles(auth: AuthContext) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => ({
      items: await tx
        .select({ id: roles.id, name: roles.name })
        .from(roles)
        .where(sql`${SIGNER} = any(${roles.permissions})`)
        .orderBy(asc(roles.code)),
    }));
  }

  route(auth: AuthContext) {
    return this.tenantDb.withTenant(auth.tenant.id, (tx) => this.routeView(tx));
  }

  private async routeView(tx: Transaction) {
    const [route] = await tx
      .select({ id: approvalRoutes.id, name: approvalRoutes.name, active: approvalRoutes.active, revision: approvalRoutes.revision })
      .from(approvalRoutes)
      .where(eq(approvalRoutes.subject, 'investigation'))
      .orderBy(desc(approvalRoutes.active), asc(approvalRoutes.createdAt))
      .limit(1);
    if (!route) return null;
    const steps = await tx
      .select({
        position: approvalRouteSteps.position,
        kind: approvalRouteSteps.kind,
        roleId: approvalRouteSteps.assigneeRoleId,
        roleName: roles.name,
        userId: approvalRouteSteps.assigneeUserId,
        userName: users.name,
        dueInDays: approvalRouteSteps.dueInDays,
      })
      .from(approvalRouteSteps)
      .leftJoin(roles, eq(roles.id, approvalRouteSteps.assigneeRoleId))
      .leftJoin(users, eq(users.id, approvalRouteSteps.assigneeUserId))
      .where(eq(approvalRouteSteps.routeId, route.id))
      .orderBy(asc(approvalRouteSteps.position));
    return { ...route, steps };
  }

  /**
   * Sets the route's steps (and name), creating it if the client has none,
   * given its revision (409 `stale_route`). The last step approves (400
   * `last_step_must_approve`); a role must include `investigations.manage`
   * (400 `role_cannot_approve`), a person must hold it (400
   * `user_cannot_approve`), and no person is named twice. Runs in progress
   * keep the steps they copied.
   */
  setRoute(auth: AuthContext, input: { name?: Localized; steps: RouteStepInput[]; revision?: number }) {
    if (input.name && !fitsLanguages(input.name, auth.tenant)) throw new BadRequestException({ code: 'unsupported_language' });
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      await this.assertSteps(tx, input.steps);
      const [existing] = await tx
        .select({ id: approvalRoutes.id, name: approvalRoutes.name, revision: approvalRoutes.revision })
        .from(approvalRoutes)
        .where(and(eq(approvalRoutes.subject, 'investigation'), eq(approvalRoutes.active, true)))
        .for('update');
      let routeId: string;
      let before: unknown = null;
      if (existing) {
        if (existing.revision !== input.revision) throw new ConflictException({ code: 'stale_route' });
        before = (await this.routeView(tx))?.steps.map(({ roleName: _r, userName: _u, ...s }) => s) ?? null;
        await tx
          .update(approvalRoutes)
          .set({ ...(input.name && { name: input.name }), revision: existing.revision + 1, updatedAt: new Date() })
          .where(eq(approvalRoutes.id, existing.id));
        await tx.delete(approvalRouteSteps).where(eq(approvalRouteSteps.routeId, existing.id));
        routeId = existing.id;
      } else {
        const [made] = await tx
          .insert(approvalRoutes)
          .values({ tenantId: auth.tenant.id, name: input.name ?? { [auth.tenant.defaultLocale]: 'Investigation report' }, subject: 'investigation' })
          .returning({ id: approvalRoutes.id });
        routeId = made.id;
      }
      await tx.insert(approvalRouteSteps).values(
        input.steps.map((s, i) => ({
          tenantId: auth.tenant.id,
          routeId,
          position: i + 1,
          kind: s.kind,
          assigneeUserId: s.userId ?? null,
          assigneeRoleId: s.roleId ?? null,
          dueInDays: s.dueInDays,
        })),
      );
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'investigation_route_changed', 'approval_route', routeId, {
        steps: { from: before, to: input.steps },
        ...(input.name && { name: input.name }),
      });
      return this.routeView(tx);
    });
  }

  private async assertSteps(tx: Transaction, steps: RouteStepInput[]) {
    if (steps[steps.length - 1].kind !== 'approve') throw new BadRequestException({ code: 'last_step_must_approve' });
    const named = steps.map((s) => s.userId).filter((u): u is string => !!u);
    const twice = named.find((u, i) => named.indexOf(u) !== i);
    if (twice) throw new BadRequestException({ code: 'same_person_in_two_steps', userId: twice });
    const roleIds = [...new Set(steps.map((s) => s.roleId).filter((r): r is string => !!r))];
    if (roleIds.length > 0) {
      const found = await tx.select({ id: roles.id, permissions: roles.permissions }).from(roles).where(inArray(roles.id, roleIds)).for('share');
      for (const roleId of roleIds) {
        const role = found.find((r) => r.id === roleId);
        if (!role) throw new BadRequestException({ code: 'unknown_role' });
        if (!role.permissions.includes(SIGNER)) throw new BadRequestException({ code: 'role_cannot_approve', roleId });
      }
    }
    for (const userId of new Set(named)) {
      const [user] = await tx
        .select({ id: users.id })
        .from(users)
        .where(
          and(
            eq(users.id, userId),
            eq(users.status, 'active'),
            sql`exists (select from ${roleAssignments} ra join ${roles} r on r.id = ra.role_id
              where ra.user_id = ${users.id} and ${SIGNER} = any(r.permissions))`,
          ),
        );
      if (!user) throw new BadRequestException({ code: 'user_cannot_approve', userId });
      // The route is the whole organization's: a person named on it must be
      // able to open a report of any unit, or its run would stall at them
      // (security review 30, decision 5).
      const { rows: wide } = await tx.execute<{ ok: boolean }>(sql`
        select exists (select from ${roleAssignments} ra join ${roles} r on r.id = ra.role_id
          where ra.user_id = ${userId}::uuid and ra.org_unit_id is null
            and ('investigations.view' = any(r.permissions) or 'investigations.manage' = any(r.permissions))) as ok`);
      if (!wide[0]?.ok) throw new BadRequestException({ code: 'signer_not_organization_wide', userId });
    }
  }

  private async names(tx: Transaction, ids: (string | null)[]) {
    const wanted = [...new Set(ids.filter((i): i is string => !!i))];
    if (wanted.length === 0) return new Map<string, { id: string; name: Localized }>();
    const rows = await tx.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, wanted));
    return new Map(rows.map((r) => [r.id, r]));
  }
}
