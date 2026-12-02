import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, count, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import type { Transaction } from '../database/client.js';
import { pgErrorCode } from '../database/errors.js';
import {
  orgUnits,
  trainingAssignmentEvents,
  trainingAssignments,
  trainingCourses,
  trainingNotes,
  trainingRequirements,
  users,
} from '../database/schema.js';
import { TenantDb } from '../database/tenant-db.service.js';
import { MailQueue } from '../email/mail-queue.service.js';
import type { AuthContext } from '../identity/auth.service.js';
import { ProvisioningService } from '../identity/provisioning.service.js';
import { covers } from '../identity/scope.js';
import { dayOf, shiftDay } from '../i18n/time-zones.js';
import { JobRolesService } from '../organization/job-roles.service.js';
import { TrainingCatalogueService, trainingSettingsOf } from './catalogue.service.js';
import { NOT_SIGNED_OFF_AFTER_DAYS } from './session-check.js';
import { tellTraining, type TrainingNotice } from './records.js';
import { managesUnit, readsAnyTraining, readsPeopleOf, unitAndBeneath, unitWithin } from './visibility.js';

/** The digest names training due within this many days, as the reminder does. */
const TRAINING_DIGEST_DAYS = 7;
/** A due day is at most a year away (security review 25, H2). */
export const MAX_DUE_DAYS = 365;

const requirementFields = {
  id: trainingRequirements.id,
  courseId: trainingRequirements.courseId,
  orgUnitId: trainingRequirements.orgUnitId,
  jobRoleId: trainingRequirements.jobRoleId,
  kind: trainingRequirements.kind,
  dueDays: trainingRequirements.dueDays,
  active: trainingRequirements.active,
  endedAt: trainingRequirements.endedAt,
  revision: trainingRequirements.revision,
  createdAt: trainingRequirements.createdAt,
};

const assignmentFields = {
  id: trainingAssignments.id,
  userId: trainingAssignments.userId,
  courseId: trainingAssignments.courseId,
  status: trainingAssignments.status,
  reasons: trainingAssignments.reasons,
  requirementId: trainingAssignments.requirementId,
  dueOn: trainingAssignments.dueOn,
  originalDueOn: trainingAssignments.originalDueOn,
  assignedAt: trainingAssignments.assignedAt,
  assignedBy: trainingAssignments.assignedBy,
  completedAt: trainingAssignments.completedAt,
  withdrawnAt: trainingAssignments.withdrawnAt,
  withdrawnWhy: trainingAssignments.withdrawnWhy,
  revision: trainingAssignments.revision,
};

/** Where an assignment stands on a day: `due` before its due day, `overdue` after. */
export const stateOf = (a: { status: string; dueOn: string; reasons?: string[] }, today: string) =>
  a.status === 'open'
    ? a.dueOn < today
      ? // A renewal past its due day (the expiry day): lapsed, non-compliant at once (quality review 5, T3).
        a.reasons?.includes('renewal')
        ? 'expired'
        : 'overdue'
      : 'due'
    : a.status;

/**
 * The training matrix and the assignments it makes
 * (docs/specs/training.md, "The training matrix" and "Assignments", step
 * 3). A requirement asks a course of the people of a unit (null: everyone)
 * and, optionally, of one job role; who comes under it is kept up to date
 * by the training check, not here. A manager may also ask a course of
 * named people, move a due day and withdraw an assignment, each with a
 * reason kept as a note.
 */
@Injectable()
export class TrainingAssignmentsService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly provisioning: ProvisioningService,
    private readonly catalogue: TrainingCatalogueService,
    private readonly jobRoles: JobRolesService,
    private readonly mail: MailQueue,
  ) {}

  // The matrix.

  /**
   * The requirements, for anyone who reads or manages training anywhere:
   * the matrix is the organization's rules, not anyone's record. With how
   * many open assignments each has made.
   */
  requirements(auth: AuthContext, query: { courseId?: string; orgUnitId?: string; jobRoleId?: string; includeEnded?: boolean }) {
    if (!readsAnyTraining(auth)) throw new ForbiddenException({ code: 'missing_permission', permission: 'training.view' });
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const items = await tx
        .select({
          ...requirementFields,
          course: { code: trainingCourses.code, name: trainingCourses.name },
          openAssignments: sql<number>`(select count(*)::int from ${trainingAssignments} a where a.requirement_id = "training_requirements"."id" and a.status = 'open')`,
        })
        .from(trainingRequirements)
        .innerJoin(trainingCourses, eq(trainingCourses.id, trainingRequirements.courseId))
        .where(
          and(
            query.includeEnded ? undefined : eq(trainingRequirements.active, true),
            query.courseId ? eq(trainingRequirements.courseId, query.courseId) : undefined,
            query.orgUnitId ? eq(trainingRequirements.orgUnitId, query.orgUnitId) : undefined,
            query.jobRoleId ? eq(trainingRequirements.jobRoleId, query.jobRoleId) : undefined,
          ),
        )
        .orderBy(asc(trainingCourses.code), asc(trainingRequirements.createdAt));
      // The count only where the caller reads the people it covers
      // (security review 25, L7): narrowed by unit and job role, it could
      // tell whether one person has training open.
      return {
        items: items.map((r) => ({
          ...r,
          openAssignments: readsPeopleOf(auth, r.orgUnitId) ? r.openAssignments : null,
          manages: managesUnit(auth, r.orgUnitId),
        })),
      };
    });
  }

  /**
   * A new line of the matrix, for `training.manage` over its unit: of an
   * active, published course (409 `course_not_published`), an active unit
   * and job role. The people it covers are assigned by the training check,
   * within 15 minutes (decision 4); the answer says how many it covers now.
   */
  createRequirement(
    auth: AuthContext,
    input: { courseId: string; orgUnitId: string | null; jobRoleId: string | null; kind: 'mandatory' | 'recommended'; dueDays?: number },
  ) {
    if (!managesUnit(auth, input.orgUnitId)) throw new ForbiddenException({ code: 'missing_permission', permission: 'training.manage' });
    return this.tenantDb
      .withTenant(auth.tenant.id, async (tx) => {
        const course = await this.catalogue.course(tx, input.courseId);
        if (!course) throw new BadRequestException({ code: 'unknown_course' });
        if (!course.active || !course.published) throw new ConflictException({ code: 'course_not_published' });
        if (input.orgUnitId) {
          const [unit] = await tx.select({ id: orgUnits.id }).from(orgUnits).where(and(eq(orgUnits.id, input.orgUnitId), eq(orgUnits.active, true)));
          if (!unit) throw new BadRequestException({ code: 'unknown_unit' });
        }
        if (input.jobRoleId && !(await this.jobRoles.usable(tx, input.jobRoleId))) {
          throw new BadRequestException({ code: 'unknown_job_role' });
        }
        const dueDays = input.dueDays ?? (await trainingSettingsOf(tx)).defaultDueDays;
        const [created] = await tx
          .insert(trainingRequirements)
          .values({
            tenantId: auth.tenant.id,
            courseId: input.courseId,
            orgUnitId: input.orgUnitId,
            jobRoleId: input.jobRoleId,
            kind: input.kind,
            dueDays,
            createdBy: auth.user.id,
          })
          .returning(requirementFields);
        await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'training_requirement_created', 'training_requirement', created.id, {
          courseId: input.courseId,
          orgUnitId: input.orgUnitId,
          jobRoleId: input.jobRoleId,
          kind: input.kind,
          dueDays,
        });
        const [{ covered }] = await tx
          .select({ covered: count() })
          .from(users)
          .where(and(eq(users.status, 'active'), eq(users.kind, 'staff'), coveredBy(created)));
        return { ...created, covers: covered, pending: true, manages: true };
      })
      .catch((error: unknown) => {
        if (pgErrorCode(error) === '23505') throw new ConflictException({ code: 'requirement_exists' });
        throw error;
      });
  }

  updateRequirement(auth: AuthContext, id: string, input: { kind?: 'mandatory' | 'recommended'; dueDays?: number; revision: number }) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const existing = await this.requirementManaged(tx, auth, id);
      if (!existing.active) throw new ConflictException({ code: 'requirement_ended' });
      if (existing.revision !== input.revision) throw new ConflictException({ code: 'stale_requirement' });
      const changes: Record<string, { from: unknown; to: unknown }> = {};
      if (input.kind !== undefined && input.kind !== existing.kind) changes.kind = { from: existing.kind, to: input.kind };
      if (input.dueDays !== undefined && input.dueDays !== existing.dueDays) changes.dueDays = { from: existing.dueDays, to: input.dueDays };
      if (Object.keys(changes).length === 0) return { ...existing, manages: true };
      const [updated] = await tx
        .update(trainingRequirements)
        .set({ kind: input.kind ?? existing.kind, dueDays: input.dueDays ?? existing.dueDays, revision: existing.revision + 1, updatedAt: new Date() })
        .where(eq(trainingRequirements.id, id))
        .returning(requirementFields);
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'training_requirement_updated', 'training_requirement', id, changes);
      return { ...updated, manages: true };
    });
  }

  /**
   * Ends a requirement, with a reason. Its open assignments are withdrawn
   * by the training check, unless another reason holds them; nothing is
   * deleted.
   */
  endRequirement(auth: AuthContext, id: string, input: { reason: string; revision: number }) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const existing = await this.requirementManaged(tx, auth, id);
      if (!existing.active) throw new ConflictException({ code: 'requirement_ended' });
      if (existing.revision !== input.revision) throw new ConflictException({ code: 'stale_requirement' });
      const noteId = await this.note(tx, auth, 'requirement_ended', input.reason);
      const [updated] = await tx
        .update(trainingRequirements)
        .set({ active: false, endedAt: new Date(), endedBy: auth.user.id, endedNoteId: noteId, revision: existing.revision + 1, updatedAt: new Date() })
        .where(eq(trainingRequirements.id, id))
        .returning(requirementFields);
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'training_requirement_ended', 'training_requirement', id, { noteId });
      return { ...updated, manages: true };
    });
  }

  private async requirementManaged(tx: Transaction, auth: AuthContext, id: string) {
    const [existing] = await tx.select(requirementFields).from(trainingRequirements).where(eq(trainingRequirements.id, id)).for('update');
    // Any reader of training sees the matrix; one who may not change this
    // line is told so.
    if (!existing || !readsAnyTraining(auth)) throw new NotFoundException();
    if (!managesUnit(auth, existing.orgUnitId)) throw new ForbiddenException({ code: 'missing_permission', permission: 'training.manage' });
    return existing;
  }

  // Assignments.

  /** "My training": what is asked of the caller, open first, then the rest, newest first. */
  me(auth: AuthContext) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const today = dayOf(new Date(), auth.tenant.timeZone);
      const rows = await this.listRows(tx, eq(trainingAssignments.userId, auth.user.id), 200, 0);
      return { today, items: rows.map((r) => ({ ...r, state: stateOf(r, today) })) };
    });
  }

  /**
   * For the morning digest: the caller's open assignments due within 7
   * days or past, soonest first, by course code.
   */
  async digestFor(auth: AuthContext) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const today = dayOf(new Date(), auth.tenant.timeZone);
      const rows = await tx
        .select({ id: trainingAssignments.id, code: trainingCourses.code, dueOn: trainingAssignments.dueOn })
        .from(trainingAssignments)
        .innerJoin(trainingCourses, eq(trainingCourses.id, trainingAssignments.courseId))
        .where(
          and(
            eq(trainingAssignments.userId, auth.user.id),
            eq(trainingAssignments.status, 'open'),
            sql`${trainingAssignments.dueOn} <= ${shiftDay(today, TRAINING_DIGEST_DAYS)}::date`,
          ),
        )
        .orderBy(asc(trainingAssignments.dueOn), asc(trainingCourses.code));
      return rows.map((r) => ({ ...r, overdue: r.dueOn < today }));
    });
  }

  /**
   * For the morning digest, beside the courses due (docs/specs/training.md,
   * "Email"), what else waits on the caller, by course code or session
   * reference only:
   *
   * - `expiring`: their own renewals due beyond the week the courses due
   *   cover and within 60 days (the first expiry reminder's);
   * - `sessions`: sessions they attend or teach starting within 7 days;
   * - for those who manage a course (its owner, or `training.manage` over
   *   its unit) or teach a session: `toSignOff`, sessions ended
   *   `NOT_SIGNED_OFF_AFTER_DAYS` days ago or more and not signed off;
   *   `outOfAttempts`, courses with someone on an open assignment who has
   *   used every quiz attempt without passing; `revised`, courses whose
   *   linked document published a version after the course's own.
   */
  async moreForDigest(auth: AuthContext) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const today = dayOf(new Date(), auth.tenant.timeZone);
      const zone = auth.tenant.timeZone;
      const me = auth.user.id;
      const manages = (course: SQL) => sql`(${course}.owner_id = ${me}::uuid or ${unitWithin(auth, ['training.manage'], sql`${course}.owner_unit_id`)})`;
      const { rows: expiring } = await tx.execute<{ code: string; due_on: string }>(sql`
        select c.code, a.due_on::text as due_on from training_assignments a join training_courses c on c.id = a.course_id
        where a.user_id = ${me}::uuid and a.status = 'open' and 'renewal' = any (a.reasons)
          and a.due_on > ${shiftDay(today, TRAINING_DIGEST_DAYS)}::date and a.due_on <= ${shiftDay(today, 60)}::date
        order by a.due_on, c.code`);
      const { rows: sessions } = await tx.execute<{ id: string; reference: string }>(sql`
        select s.id, s.reference from training_sessions s
        where s.status in ('planned', 'signing')
          and (s.starts_at at time zone ${zone})::date between ${today}::date and ${shiftDay(today, 7)}::date
          and (exists (select from training_session_people p where p.session_id = s.id and p.user_id = ${me}::uuid and p.state not in ('absent', 'excused'))
            or exists (select from training_session_trainers t where t.session_id = s.id and t.user_id = ${me}::uuid))
        order by s.starts_at, s.reference`);
      const { rows: toSignOff } = await tx.execute<{ id: string; reference: string }>(sql`
        select s.id, s.reference from training_sessions s join training_courses c on c.id = s.course_id
        where s.status in ('planned', 'signing')
          and (s.ends_at at time zone ${zone})::date <= ${shiftDay(today, -NOT_SIGNED_OFF_AFTER_DAYS)}::date
          and (exists (select from training_session_trainers t where t.session_id = s.id and t.user_id = ${me}::uuid) or ${manages(sql`c`)})
        order by s.ends_at, s.reference`);
      const { rows: outOfAttempts } = await tx.execute<{ id: string; code: string; people: number }>(sql`
        select c.id, c.code, count(distinct x.user_id)::int as people
        from (
          select a.user_id, a.quiz_id, a.course_id, count(*) as used, bool_or(coalesce(a.passed, false)) as passed
          from training_quiz_attempts a group by a.user_id, a.quiz_id, a.course_id
        ) x
        join training_quizzes q on q.id = x.quiz_id
        join training_courses c on c.id = x.course_id
        where not x.passed
          and x.used >= q.max_attempts + coalesce((select sum(g.extra) from training_attempt_grants g where g.user_id = x.user_id and g.quiz_id = x.quiz_id), 0)
          and exists (select from training_assignments o where o.user_id = x.user_id and o.course_id = x.course_id and o.status = 'open')
          and ${manages(sql`c`)}
        group by c.id, c.code
        order by c.code`);
      const { rows: revised } = await tx.execute<{ id: string; code: string }>(sql`
        select c.id, c.code from training_courses c
        join training_course_versions v on v.course_id = c.id and v.status = 'published'
        where ${manages(sql`c`)}
          and exists (
            select from training_course_documents l
            join documents d on d.id = l.document_id
            join document_versions dv on dv.id = d.published_version_id
            where l.course_id = c.id and dv.published_at > v.published_at)
        order by c.code`);
      return {
        expiring: expiring.map((r) => ({ code: r.code, dueOn: r.due_on })),
        sessions,
        toSignOff,
        outOfAttempts: outOfAttempts.map((r) => ({ id: r.id, code: r.code, people: Number(r.people) })),
        revised,
      };
    });
  }

  /**
   * The caller's own open courses, as counts, in their transaction (the
   * sidebar, `GET /me/waiting`): due within 7 days or past (as the digest),
   * and of those, past.
   */
  async waitingIn(tx: Transaction, auth: AuthContext) {
    const today = dayOf(new Date(), auth.tenant.timeZone);
    const [row] = await tx
      .select({
        due: sql<number>`(count(*) filter (where ${trainingAssignments.dueOn} <= ${shiftDay(today, TRAINING_DIGEST_DAYS)}::date))::int`,
        overdue: sql<number>`(count(*) filter (where ${trainingAssignments.dueOn} < ${today}::date))::int`,
      })
      .from(trainingAssignments)
      .where(and(eq(trainingAssignments.userId, auth.user.id), eq(trainingAssignments.status, 'open')));
    return { due: Number(row?.due ?? 0), overdue: Number(row?.overdue ?? 0) };
  }

  /**
   * The assignments of the people the caller reads (`training.view` or
   * `training.manage` over their unit), with filters.
   */
  list(
    auth: AuthContext,
    query: { courseId?: string; orgUnitId?: string; jobRoleId?: string; userId?: string; state?: string; page: number; pageSize: number },
  ) {
    if (!readsAnyTraining(auth)) throw new ForbiddenException({ code: 'missing_permission', permission: 'training.view' });
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const today = dayOf(new Date(), auth.tenant.timeZone);
      const where = and(
        this.peopleReadBy(auth),
        query.courseId ? eq(trainingAssignments.courseId, query.courseId) : undefined,
        query.userId ? eq(trainingAssignments.userId, query.userId) : undefined,
        // A unit with the units beneath it (quality review 5, T1).
        query.orgUnitId ? sql`${users.orgUnitId} in ${unitAndBeneath(query.orgUnitId)}` : undefined,
        query.jobRoleId ? this.jobRoles.heldNow(users.id, query.jobRoleId) : undefined,
        query.state === 'open' ? eq(trainingAssignments.status, 'open') : undefined,
        query.state === 'due' ? sql`(${trainingAssignments.status} = 'open' and ${trainingAssignments.dueOn} >= ${today}::date)` : undefined,
        query.state === 'overdue'
          ? sql`(${trainingAssignments.status} = 'open' and ${trainingAssignments.dueOn} < ${today}::date and not ('renewal' = any (${trainingAssignments.reasons})))`
          : undefined,
        query.state === 'expired'
          ? sql`(${trainingAssignments.status} = 'open' and ${trainingAssignments.dueOn} < ${today}::date and 'renewal' = any (${trainingAssignments.reasons}))`
          : undefined,
        query.state === 'completed' ? eq(trainingAssignments.status, 'completed') : undefined,
        query.state === 'withdrawn' ? eq(trainingAssignments.status, 'withdrawn') : undefined,
      );
      const [{ total }] = await tx
        .select({ total: count() })
        .from(trainingAssignments)
        .innerJoin(users, eq(users.id, trainingAssignments.userId))
        .where(where);
      const rows = await this.listRows(tx, where, query.pageSize, (query.page - 1) * query.pageSize);
      return { today, items: rows.map((r) => ({ ...r, state: stateOf(r, today) })), total };
    });
  }

  private listRows(tx: Transaction, where: SQL | undefined, limit: number, offset: number) {
    return tx
      .select({
        ...assignmentFields,
        person: { id: users.id, name: users.name, orgUnitId: users.orgUnitId },
        course: { id: trainingCourses.id, code: trainingCourses.code, name: trainingCourses.name, delivery: trainingCourses.delivery },
      })
      .from(trainingAssignments)
      .innerJoin(users, eq(users.id, trainingAssignments.userId))
      .innerJoin(trainingCourses, eq(trainingCourses.id, trainingAssignments.courseId))
      .where(where)
      .orderBy(sql`case when ${trainingAssignments.status} = 'open' then 0 else 1 end`, asc(trainingAssignments.dueOn), desc(trainingAssignments.assignedAt))
      .limit(limit)
      .offset(offset);
  }

  /** The condition for a person whose training the caller reads. */
  private peopleReadBy(auth: AuthContext): SQL {
    const everywhere = covers(auth, 'training.view', null) || covers(auth, 'training.manage', null);
    if (everywhere) return sql`true`;
    return sql`(${unitWithin(auth, ['training.view', 'training.manage'], users.orgUnitId)})`;
  }

  /**
   * Asks a course of named people, for `training.manage` over each one's
   * unit, with a reason kept as a note. One who has it open already keeps
   * it, with the earlier due day and this reason added. An unknown person,
   * one out of reach, or an external reviewer is answered alike (400
   * `unknown_person`), so that nobody learns who is where.
   */
  assign(auth: AuthContext, input: { courseId: string; userIds: string[]; dueOn: string; reason: string }) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const today = dayOf(new Date(), auth.tenant.timeZone);
      if (input.dueOn < today) throw new BadRequestException({ code: 'due_in_past' });
      if (input.dueOn > shiftDay(today, MAX_DUE_DAYS)) throw new BadRequestException({ code: 'due_too_far' });
      const course = await this.catalogue.course(tx, input.courseId);
      if (!course) throw new BadRequestException({ code: 'unknown_course' });
      if (!course.active || !course.published) throw new ConflictException({ code: 'course_not_published' });
      const wanted = [...new Set(input.userIds)];
      const people = await tx
        .select({ id: users.id, orgUnitId: users.orgUnitId })
        .from(users)
        .where(and(inArray(users.id, wanted), eq(users.status, 'active'), eq(users.kind, 'staff')));
      if (people.length !== wanted.length || !people.every((p) => managesUnit(auth, p.orgUnitId))) {
        throw new BadRequestException({ code: 'unknown_person' });
      }
      const noteId = await this.note(tx, auth, 'assigned', input.reason);
      const open = await tx
        .select(assignmentFields)
        .from(trainingAssignments)
        .where(and(eq(trainingAssignments.courseId, input.courseId), inArray(trainingAssignments.userId, wanted), eq(trainingAssignments.status, 'open')))
        .for('update');
      const told: { userId: string; id: string; dueOn: string }[] = [];
      for (const userId of wanted) {
        const held = open.find((a) => a.userId === userId);
        if (held) {
          const dueOn = held.dueOn < input.dueOn ? held.dueOn : input.dueOn;
          const reasons = held.reasons.includes('manager') ? held.reasons : [...held.reasons, 'manager'];
          await tx
            .update(trainingAssignments)
            .set({ reasons, dueOn, revision: held.revision + 1 })
            .where(eq(trainingAssignments.id, held.id));
          await tx.insert(trainingAssignmentEvents).values({
            tenantId: auth.tenant.id,
            assignmentId: held.id,
            kind: 'reason_added',
            fromValue: held.dueOn,
            toValue: dueOn,
            noteId,
            actorId: auth.user.id,
          });
          await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'training_assigned', 'training_assignment', held.id, {
            courseId: input.courseId,
            userId,
            dueOn,
            reason: 'manager',
            noteId,
          });
          continue;
        }
        const [made] = await tx
          .insert(trainingAssignments)
          .values({
            tenantId: auth.tenant.id,
            userId,
            courseId: input.courseId,
            reasons: ['manager'],
            dueOn: input.dueOn,
            originalDueOn: input.dueOn,
            assignedBy: auth.user.id,
          })
          .returning({ id: trainingAssignments.id });
        await tx.insert(trainingAssignmentEvents).values({
          tenantId: auth.tenant.id,
          assignmentId: made.id,
          kind: 'assigned',
          toValue: input.dueOn,
          noteId,
          actorId: auth.user.id,
        });
        await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'training_assigned', 'training_assignment', made.id, {
          courseId: input.courseId,
          userId,
          dueOn: input.dueOn,
          reason: 'manager',
          noteId,
        });
        told.push({ userId, id: made.id, dueOn: input.dueOn });
      }
      await this.tell(
        tx,
        auth.tenant.id,
        auth.user.id,
        told.map((t) => ({ kind: 'training_assigned', userId: t.userId, assignmentId: t.id, code: course.code, dueOn: t.dueOn })),
      );
      return { asked: wanted.length, made: told.length };
    });
  }

  /** Moves an open assignment's due day, with a reason; its first due day is kept. */
  changeDue(auth: AuthContext, id: string, input: { dueOn: string; reason: string; revision: number }) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const existing = await this.assignmentManaged(tx, auth, id);
      if (existing.dueOn === input.dueOn) return this.one(tx, auth, id);
      const today = dayOf(new Date(), auth.tenant.timeZone);
      if (input.dueOn < today) throw new BadRequestException({ code: 'due_in_past' });
      if (input.dueOn > shiftDay(today, MAX_DUE_DAYS)) throw new BadRequestException({ code: 'due_too_far' });
      const noteId = await this.note(tx, auth, 'due_changed', input.reason);
      await tx
        .update(trainingAssignments)
        .set({ dueOn: input.dueOn, revision: existing.revision + 1 })
        .where(eq(trainingAssignments.id, id));
      await tx.insert(trainingAssignmentEvents).values({
        tenantId: auth.tenant.id,
        assignmentId: id,
        kind: 'due_changed',
        fromValue: existing.dueOn,
        toValue: input.dueOn,
        noteId,
        actorId: auth.user.id,
      });
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'training_due_changed', 'training_assignment', id, {
        from: existing.dueOn,
        to: input.dueOn,
        noteId,
        originalDueOn: existing.originalDueOn,
      });
      return this.one(tx, auth, id);
    });
  }

  /** Withdraws an open assignment, with a reason. It is kept. */
  withdraw(auth: AuthContext, id: string, input: { reason: string; revision: number }) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      await this.assignmentManaged(tx, auth, id);
      const noteId = await this.note(tx, auth, 'withdrawn', input.reason);
      await tx
        .update(trainingAssignments)
        .set({ status: 'withdrawn', withdrawnAt: new Date(), withdrawnWhy: 'manager', revision: sql`${trainingAssignments.revision} + 1` })
        .where(eq(trainingAssignments.id, id));
      await tx.insert(trainingAssignmentEvents).values({
        tenantId: auth.tenant.id,
        assignmentId: id,
        kind: 'withdrawn',
        toValue: 'manager',
        noteId,
        actorId: auth.user.id,
      });
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'training_assignment_withdrawn', 'training_assignment', id, {
        why: 'manager',
        noteId,
      });
      return this.one(tx, auth, id);
    });
  }

  /** An assignment, for its person and the readers of their training; else 404. */
  get(auth: AuthContext, id: string) {
    return this.tenantDb.withTenant(auth.tenant.id, (tx) => this.one(tx, auth, id));
  }

  private async one(tx: Transaction, auth: AuthContext, id: string) {
    const [row] = await this.listRows(tx, eq(trainingAssignments.id, id), 1, 0);
    if (!row || (row.userId !== auth.user.id && !readsPeopleOf(auth, row.person.orgUnitId))) throw new NotFoundException();
    const today = dayOf(new Date(), auth.tenant.timeZone);
    const events = await tx
      .select({
        kind: trainingAssignmentEvents.kind,
        from: trainingAssignmentEvents.fromValue,
        to: trainingAssignmentEvents.toValue,
        actorId: trainingAssignmentEvents.actorId,
        at: trainingAssignmentEvents.at,
      })
      .from(trainingAssignmentEvents)
      .where(eq(trainingAssignmentEvents.assignmentId, id))
      .orderBy(asc(trainingAssignmentEvents.at));
    const moves = row.status === 'open' && managesUnit(auth, row.person.orgUnitId) ? ['change_due', 'withdraw'] : [];
    return { ...row, state: stateOf(row, today), events, moves };
  }

  /** An open assignment the caller manages (404 if they may not read it, 403 if they may). */
  private async assignmentManaged(tx: Transaction, auth: AuthContext, id: string) {
    const [existing] = await tx
      .select({ ...assignmentFields, orgUnitId: users.orgUnitId })
      .from(trainingAssignments)
      .innerJoin(users, eq(users.id, trainingAssignments.userId))
      .where(eq(trainingAssignments.id, id))
      .for('update', { of: trainingAssignments });
    if (!existing || (existing.userId !== auth.user.id && !readsPeopleOf(auth, existing.orgUnitId))) throw new NotFoundException();
    if (!managesUnit(auth, existing.orgUnitId)) throw new ForbiddenException({ code: 'missing_permission', permission: 'training.manage' });
    // Nobody eases what is asked of themselves (security review 25, H2).
    if (existing.userId === auth.user.id) throw new ForbiddenException({ code: 'same_person' });
    if (existing.status !== 'open') throw new ConflictException({ code: 'not_open' });
    return existing;
  }

  private async note(tx: Transaction, auth: AuthContext, kind: 'due_changed' | 'withdrawn' | 'requirement_ended' | 'assigned', text: string) {
    const [note] = await tx
      .insert(trainingNotes)
      .values({ tenantId: auth.tenant.id, kind, text, writtenBy: auth.user.id })
      .returning({ id: trainingNotes.id });
    return note.id;
  }

  /** The notifications of the module about assignments (records.ts). */
  tell(tx: Transaction, tenantId: string, actorId: string | null, notices: TrainingNotice[]) {
    return tellTraining(tx, this.mail, tenantId, actorId, notices);
  }

}

/**
 * The people a requirement covers, as a condition on `users`: in its unit
 * or beneath it (none: everyone), holding its job role (none: any).
 */
export function coveredBy(r: { orgUnitId: string | null; jobRoleId: string | null }): SQL {
  const inUnit = r.orgUnitId
    ? sql`${users.orgUnitId} in (
        with recursive tree as (
          select ${r.orgUnitId}::uuid as id
          union all
          select u.id from org_units u join tree on u.parent_id = tree.id
        ) select id from tree)`
    : sql`true`;
  const holds = r.jobRoleId
    ? sql`exists (select from user_job_roles j where j.user_id = ${users.id} and j.job_role_id = ${r.jobRoleId}::uuid and j.until_at is null)`
    : sql`true`;
  return sql`(${inUnit} and ${holds})`;
}
