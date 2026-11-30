import { randomInt } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, desc, eq, isNotNull, sql, sum } from 'drizzle-orm';
import type { Transaction } from '../database/client.js';
import { pgErrorCode } from '../database/errors.js';
import {
  trainingAssignments,
  trainingAttemptGrants,
  trainingAttendance,
  trainingCourses,
  trainingCourseVersions,
  trainingNotes,
  trainingQuestions,
  trainingQuizAttempts,
  trainingQuizzes,
  trainingRecords,
  trainingSessionPeople,
  trainingSessions,
  users,
  type TrainingAnswers,
  type TrainingOption,
} from '../database/schema.js';
import { TenantDb } from '../database/tenant-db.service.js';
import type { AuthContext } from '../identity/auth.service.js';
import { ProvisioningService } from '../identity/provisioning.service.js';
import type { Localized } from '../i18n/locales.js';
import type { QuizInput } from './quizzes-input.js';
import { MailQueue } from '../email/mail-queue.service.js';
import { AccessService } from '../identity/access.service.js';
import { notifications } from '../database/schema.js';
import { randomUUID } from 'node:crypto';
import { makeSessionRecord } from './sessions.service.js';
import { managesCourse, managesUnit, readsPeopleOf } from './visibility.js';

type Question = { id: string; position: number; kind: 'single' | 'multiple' | 'true_false'; prompt: Localized; options: TrainingOption[]; explanation: Localized | null };

/** Fisher–Yates, with the system's secure random numbers. */
function shuffled<T>(list: T[]): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** A question is right when exactly its right options are chosen. */
const isRight = (q: Question, chosen: string[] | undefined) => {
  const right = q.options.filter((o) => o.correct).map((o) => o.key).sort();
  const given = [...new Set(chosen ?? [])].sort();
  return right.length === given.length && right.every((k, i) => k === given[i]);
};

/**
 * Quizzes (docs/specs/training.md, "Quizzes"): a course version's
 * questions, pass mark, attempts and timing, written by the course's
 * managers while the version is a draft. A person with the course asked of
 * them starts an attempt, which fixes the questions drawn and their order,
 * and submits it once; the API scores it, never the browser, and the right
 * answers are never sent before. A pass lets an online course be completed
 * (records.service.ts), and makes the record of a session attended whose
 * record waited for it. After the last attempt, a manager may give more,
 * with a reason.
 */
@Injectable()
export class TrainingQuizzesService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly provisioning: ProvisioningService,
    private readonly access: AccessService,
    private readonly mail: MailQueue,
  ) {}

  /**
   * The last attempt failed: the course's managers (its owner and
   * `training.manage` over its owning unit) are told, about the person's
   * open assignment, naming the person (`data.personId`).
   */
  private async tellAttemptsUsed(tx: Transaction, auth: AuthContext, courseId: string) {
    const [course] = await tx
      .select({ code: trainingCourses.code, ownerId: trainingCourses.ownerId, ownerUnitId: trainingCourses.ownerUnitId })
      .from(trainingCourses)
      .where(eq(trainingCourses.id, courseId));
    const [open] = await tx
      .select({ id: trainingAssignments.id })
      .from(trainingAssignments)
      .where(and(eq(trainingAssignments.userId, auth.user.id), eq(trainingAssignments.courseId, courseId), eq(trainingAssignments.status, 'open')));
    if (!open) return;
    const holders = await this.access.holders(tx, ['training.manage'], [course.ownerUnitId]);
    const to = new Set([course.ownerId, ...holders.of('training.manage', [course.ownerUnitId])]);
    to.delete(auth.user.id);
    const rows = [...to].map((userId) => ({
      id: randomUUID(),
      tenantId: auth.tenant.id,
      userId,
      kind: 'training_attempts_used' as const,
      trainingAssignmentId: open.id,
      data: { code: course.code, personId: auth.user.id, serious: false },
    }));
    if (rows.length === 0) return;
    await tx.insert(notifications).values(rows);
    await this.mail.enqueue(tx, auth.tenant.id, rows);
  }

  /**
   * Writes the quiz of the course's draft, as a whole (409 `no_draft`):
   * every text complete in each of the course's languages (400
   * `missing_language`); each question with options of its kind and at
   * least one right (400 `invalid_question`).
   */
  put(auth: AuthContext, courseId: string, input: QuizInput) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const course = await this.course(tx, auth, courseId, true);
      if (course.revision !== input.revision) throw new ConflictException({ code: 'stale_course' });
      const [draft] = await tx
        .select({ id: trainingCourseVersions.id })
        .from(trainingCourseVersions)
        .where(and(eq(trainingCourseVersions.courseId, courseId), eq(trainingCourseVersions.status, 'draft')));
      if (!draft) throw new ConflictException({ code: 'no_draft' });
      const complete = (text: Localized | null | undefined) =>
        !!text && course.locales.every((l) => !!(text as Record<string, string | undefined>)[l]) && Object.keys(text).every((l) => course.locales.includes(l));
      for (const q of input.questions) {
        if (!complete(q.prompt) || !q.options.every((o) => complete(o.label)) || (q.explanation && !complete(q.explanation))) {
          throw new BadRequestException({ code: 'missing_language' });
        }
        const right = q.options.filter((o) => o.correct).length;
        const keys = new Set(q.options.map((o) => o.key));
        const shapeOk =
          keys.size === q.options.length &&
          right >= 1 &&
          (q.kind === 'multiple' || right === 1) &&
          (q.kind !== 'true_false' || q.options.length === 2);
        if (!shapeOk) throw new BadRequestException({ code: 'invalid_question' });
      }
      if (input.questionsPerAttempt !== null && input.questionsPerAttempt > input.questions.length) {
        throw new BadRequestException({ code: 'too_few_questions' });
      }
      const settings = {
        passMark: input.passMark,
        questionsPerAttempt: input.questionsPerAttempt,
        maxAttempts: input.maxAttempts,
        waitMinutes: input.waitMinutes,
        timeLimitMinutes: input.timeLimitMinutes,
      };
      const [quiz] = await tx
        .insert(trainingQuizzes)
        .values({ tenantId: auth.tenant.id, courseId, versionId: draft.id, ...settings, updatedBy: auth.user.id })
        .onConflictDoUpdate({ target: [trainingQuizzes.tenantId, trainingQuizzes.versionId], set: { ...settings, updatedBy: auth.user.id, updatedAt: new Date() } })
        .returning({ id: trainingQuizzes.id });
      await tx.delete(trainingQuestions).where(eq(trainingQuestions.quizId, quiz.id));
      if (input.questions.length > 0) {
        await tx.insert(trainingQuestions).values(
          input.questions.map((q, i) => ({
            tenantId: auth.tenant.id,
            quizId: quiz.id,
            position: i + 1,
            kind: q.kind,
            prompt: q.prompt,
            options: q.options,
            explanation: q.explanation ?? null,
          })),
        );
      }
      await tx.update(trainingCourses).set({ revision: course.revision + 1, updatedAt: new Date() }).where(eq(trainingCourses.id, courseId));
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'training_quiz_changed', 'training_course', courseId, {
        ...settings,
        questions: input.questions.length,
      });
      return this.view(tx, auth, courseId);
    });
  }

  /**
   * The course's quiz: for its managers, the draft's and the published
   * version's, questions and right answers included; for anyone who reads
   * the course, the published one's settings only, and their own attempts.
   */
  get(auth: AuthContext, courseId: string) {
    return this.tenantDb.withTenant(auth.tenant.id, (tx) => this.view(tx, auth, courseId));
  }

  private async view(tx: Transaction, auth: AuthContext, courseId: string) {
    const course = await this.course(tx, auth, courseId, false);
    const manages = managesCourse(auth, course);
    const quizOf = async (status: 'draft' | 'published') => {
      const [quiz] = await tx
        .select({
          id: trainingQuizzes.id,
          versionId: trainingQuizzes.versionId,
          version: trainingCourseVersions.version,
          passMark: trainingQuizzes.passMark,
          questionsPerAttempt: trainingQuizzes.questionsPerAttempt,
          maxAttempts: trainingQuizzes.maxAttempts,
          waitMinutes: trainingQuizzes.waitMinutes,
          timeLimitMinutes: trainingQuizzes.timeLimitMinutes,
        })
        .from(trainingQuizzes)
        .innerJoin(trainingCourseVersions, eq(trainingCourseVersions.id, trainingQuizzes.versionId))
        .where(and(eq(trainingQuizzes.courseId, courseId), eq(trainingCourseVersions.status, status)));
      if (!quiz) return null;
      const questions = await this.questions(tx, quiz.id);
      return { ...quiz, questionCount: questions.length, questions: manages ? questions : undefined };
    };
    const published = await quizOf('published');
    const mine = published ? await this.standing(tx, auth.user.id, published.id, published.maxAttempts) : null;
    return { courseId, manages, published, draft: manages ? await quizOf('draft') : null, mine };
  }

  /** A person's attempts at a quiz, and how many are left. */
  private async standing(tx: Transaction, userId: string, quizId: string, maxAttempts: number) {
    const attempts = await tx
      .select({
        id: trainingQuizAttempts.id,
        number: trainingQuizAttempts.number,
        startedAt: trainingQuizAttempts.startedAt,
        deadlineAt: trainingQuizAttempts.deadlineAt,
        submittedAt: trainingQuizAttempts.submittedAt,
        score: trainingQuizAttempts.score,
        passed: trainingQuizAttempts.passed,
      })
      .from(trainingQuizAttempts)
      .where(and(eq(trainingQuizAttempts.userId, userId), eq(trainingQuizAttempts.quizId, quizId)))
      .orderBy(asc(trainingQuizAttempts.number));
    const [{ extra }] = await tx
      .select({ extra: sum(trainingAttemptGrants.extra).mapWith(Number) })
      .from(trainingAttemptGrants)
      .where(and(eq(trainingAttemptGrants.userId, userId), eq(trainingAttemptGrants.quizId, quizId)));
    const allowed = maxAttempts + (extra ?? 0);
    return { attempts, allowed, left: Math.max(0, allowed - attempts.length), passed: attempts.some((a) => a.passed) };
  }

  /**
   * Starts an attempt at the published version's quiz, for a person with
   * the course open (an assignment, or a session attended whose record
   * waits): the questions drawn and their order are fixed now, and sent
   * without their right answers. An attempt still running is given back
   * rather than a new one. 409 `no_quiz`, `nothing_to_complete`,
   * `already_passed`, `no_attempts_left`, `wait` (with `until`).
   */
  start(auth: AuthContext, courseId: string) {
    return this.tenantDb
      .withTenant(auth.tenant.id, async (tx) => {
        const course = await this.course(tx, auth, courseId, false);
        const quiz = await this.publishedQuiz(tx, courseId);
        if (!quiz) throw new ConflictException({ code: 'no_quiz' });
        if (!(await this.hasItOpen(tx, auth.user.id, courseId, quiz.versionId))) throw new ConflictException({ code: 'nothing_to_complete' });
        const standing = await this.standing(tx, auth.user.id, quiz.id, quiz.maxAttempts);
        if (standing.passed) throw new ConflictException({ code: 'already_passed' });
        const running = standing.attempts.find((a) => !a.submittedAt && (!a.deadlineAt || a.deadlineAt > new Date()));
        if (running) return this.attemptView(tx, running.id, course.locales);
        if (standing.left === 0) throw new ConflictException({ code: 'no_attempts_left' });
        const last = standing.attempts.at(-1);
        if (last?.submittedAt && quiz.waitMinutes > 0) {
          const until = new Date(+last.submittedAt + quiz.waitMinutes * 60_000);
          if (until > new Date()) throw new ConflictException({ code: 'wait', until: until.toISOString() });
        }
        const questions = await this.questions(tx, quiz.id);
        if (questions.length === 0) throw new ConflictException({ code: 'no_quiz' });
        const drawn = shuffled(questions).slice(0, quiz.questionsPerAttempt ?? questions.length);
        // In the client's language when the course is offered in it; the screen shows the person's own.
        const locale = auth.tenant.defaultLocale;
        const now = new Date();
        const [attempt] = await tx
          .insert(trainingQuizAttempts)
          .values({
            tenantId: auth.tenant.id,
            userId: auth.user.id,
            quizId: quiz.id,
            courseId,
            number: standing.attempts.length + 1,
            questionIds: drawn.map((q) => q.id),
            optionOrder: Object.fromEntries(drawn.map((q) => [q.id, shuffled(q.options.map((o) => o.key))])),
            locale: course.locales.includes(locale) ? locale : course.locales[0],
            startedAt: now,
            deadlineAt: quiz.timeLimitMinutes ? new Date(+now + quiz.timeLimitMinutes * 60_000) : null,
          })
          .returning({ id: trainingQuizAttempts.id });
        await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'training_quiz_started', 'training_course', courseId, {
          attemptId: attempt.id,
          number: standing.attempts.length + 1,
        });
        return this.attemptView(tx, attempt.id, course.locales);
      })
      .catch((error: unknown) => {
        // Two starts at once: the second finds the first.
        if (pgErrorCode(error) === '23505') throw new ConflictException({ code: 'attempt_running' });
        throw error;
      });
  }

  /**
   * Submits an attempt, once, by its person (409 `already_submitted`;
   * after its time limit, kept as failed with `timeUp: true`). Answers its
   * score and whether it passed; which questions were wrong; and the right
   * answers only once passed (decision 12).
   */
  submit(auth: AuthContext, attemptId: string, input: { answers: TrainingAnswers }) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const [attempt] = await tx
        .select({
          id: trainingQuizAttempts.id,
          userId: trainingQuizAttempts.userId,
          quizId: trainingQuizAttempts.quizId,
          courseId: trainingQuizAttempts.courseId,
          number: trainingQuizAttempts.number,
          questionIds: trainingQuizAttempts.questionIds,
          deadlineAt: trainingQuizAttempts.deadlineAt,
          submittedAt: trainingQuizAttempts.submittedAt,
        })
        .from(trainingQuizAttempts)
        .where(eq(trainingQuizAttempts.id, attemptId))
        .for('update');
      if (!attempt || attempt.userId !== auth.user.id) throw new NotFoundException();
      if (attempt.submittedAt) throw new ConflictException({ code: 'already_submitted' });
      const late = !!attempt.deadlineAt && attempt.deadlineAt < new Date();
      const [quiz] = await tx.select({ passMark: trainingQuizzes.passMark, versionId: trainingQuizzes.versionId }).from(trainingQuizzes).where(eq(trainingQuizzes.id, attempt.quizId));
      const asked = new Set(attempt.questionIds);
      for (const key of Object.keys(input.answers)) if (!asked.has(key)) throw new BadRequestException({ code: 'not_asked' });
      const questions = (await this.questions(tx, attempt.quizId)).filter((q) => asked.has(q.id));
      const answers: TrainingAnswers = late ? {} : input.answers;
      const wrong = questions.filter((q) => !isRight(q, answers[q.id])).map((q) => q.id);
      const score = questions.length === 0 ? 0 : Math.round((100 * (questions.length - wrong.length)) / questions.length);
      const passed = !late && score >= quiz.passMark;
      await tx
        .update(trainingQuizAttempts)
        .set({ submittedAt: new Date(), answers, score, passed })
        .where(eq(trainingQuizAttempts.id, attemptId));
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'training_quiz_submitted', 'training_course', attempt.courseId, {
        attemptId,
        number: attempt.number,
        score,
        passed,
        late,
      });
      // A session attended whose record waited for the pass gets it now.
      const records = passed ? await this.recordsAfterPass(tx, auth, attempt.courseId, quiz.versionId) : [];
      if (!passed) {
        const [settings] = await tx.select({ maxAttempts: trainingQuizzes.maxAttempts }).from(trainingQuizzes).where(eq(trainingQuizzes.id, attempt.quizId));
        if ((await this.standing(tx, auth.user.id, attempt.quizId, settings.maxAttempts)).left === 0) await this.tellAttemptsUsed(tx, auth, attempt.courseId);
      }
      // After the time limit it is kept as it stood, unanswered, failed.
      return {
        timeUp: late,
        attemptId,
        score,
        passed,
        passMark: quiz.passMark,
        wrong,
        rightAnswers: passed ? Object.fromEntries(questions.map((q) => [q.id, q.options.filter((o) => o.correct).map((o) => o.key)])) : null,
        records,
      };
    });
  }

  /**
   * More attempts for a person, by a manager of the course and of the
   * person's unit, never for themselves (403 `same_person`), with a reason.
   */
  grant(auth: AuthContext, courseId: string, input: { userId: string; extra: number; reason: string }) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const course = await this.course(tx, auth, courseId, false);
      const [person] = await tx.select({ id: users.id, orgUnitId: users.orgUnitId }).from(users).where(eq(users.id, input.userId));
      if (!person || (!readsPeopleOf(auth, person.orgUnitId) && person.id !== auth.user.id)) throw new BadRequestException({ code: 'unknown_person' });
      if (!managesCourse(auth, course) || !managesUnit(auth, person.orgUnitId)) {
        throw new ForbiddenException({ code: 'missing_permission', permission: 'training.manage' });
      }
      if (input.userId === auth.user.id) throw new ForbiddenException({ code: 'same_person' });
      const quiz = await this.publishedQuiz(tx, courseId);
      if (!quiz) throw new ConflictException({ code: 'no_quiz' });
      const [note] = await tx
        .insert(trainingNotes)
        .values({ tenantId: auth.tenant.id, kind: 'attempts_granted', text: input.reason, writtenBy: auth.user.id })
        .returning({ id: trainingNotes.id });
      await tx.insert(trainingAttemptGrants).values({
        tenantId: auth.tenant.id,
        userId: input.userId,
        quizId: quiz.id,
        extra: input.extra,
        noteId: note.id,
        grantedBy: auth.user.id,
      });
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'training_attempts_granted', 'training_course', courseId, {
        userId: input.userId,
        extra: input.extra,
        noteId: note.id,
      });
      return this.standing(tx, input.userId, quiz.id, quiz.maxAttempts);
    });
  }

  /** An attempt as its person sees it while it runs: never the right answers. */
  private async attemptView(tx: Transaction, attemptId: string, locales: string[]) {
    const [attempt] = await tx
      .select({
        id: trainingQuizAttempts.id,
        quizId: trainingQuizAttempts.quizId,
        number: trainingQuizAttempts.number,
        questionIds: trainingQuizAttempts.questionIds,
        optionOrder: trainingQuizAttempts.optionOrder,
        locale: trainingQuizAttempts.locale,
        startedAt: trainingQuizAttempts.startedAt,
        deadlineAt: trainingQuizAttempts.deadlineAt,
      })
      .from(trainingQuizAttempts)
      .where(eq(trainingQuizAttempts.id, attemptId));
    const byId = new Map((await this.questions(tx, attempt.quizId)).map((q) => [q.id, q]));
    return {
      id: attempt.id,
      number: attempt.number,
      locale: locales.includes(attempt.locale) ? attempt.locale : locales[0],
      startedAt: attempt.startedAt,
      deadlineAt: attempt.deadlineAt,
      questions: attempt.questionIds.map((id) => {
        const q = byId.get(id)!;
        const labels = new Map(q.options.map((o) => [o.key, o.label]));
        return { id: q.id, kind: q.kind, prompt: q.prompt, options: attempt.optionOrder[id].map((key) => ({ key, label: labels.get(key)! })) };
      }),
    };
  }

  /**
   * After a pass: the records of the held sessions of that version the
   * person attended (signed or from paper, not struck, not "not yet") that
   * have none yet.
   */
  private async recordsAfterPass(tx: Transaction, auth: AuthContext, courseId: string, versionId: string) {
    const waiting = await tx
      .select({
        sessionId: trainingSessions.id,
        startsAt: trainingSessions.startsAt,
        signatureId: trainingSessions.signatureId,
        signedOffBy: trainingSessions.signedOffBy,
        attendanceSignatureId: trainingAttendance.signatureId,
      })
      .from(trainingAttendance)
      .innerJoin(trainingSessions, eq(trainingSessions.id, trainingAttendance.sessionId))
      .innerJoin(
        trainingSessionPeople,
        and(eq(trainingSessionPeople.sessionId, trainingAttendance.sessionId), eq(trainingSessionPeople.userId, trainingAttendance.userId)),
      )
      .where(
        and(
          eq(trainingAttendance.userId, auth.user.id),
          eq(trainingSessions.versionId, versionId),
          eq(trainingSessions.status, 'held'),
          eq(trainingSessionPeople.state, 'attended'),
          sql`not exists (select from training_attendance_strikes x where x.attendance_id = ${trainingAttendance.id})`,
          sql`not exists (select from training_records r where r.session_id = ${trainingSessions.id} and r.user_id = ${auth.user.id}::uuid)`,
        ),
      )
      .orderBy(desc(trainingSessions.startsAt))
      .limit(1);
    const made: string[] = [];
    for (const w of waiting) {
      made.push(
        await makeSessionRecord(tx, auth.tenant.id, auth.tenant.timeZone, {
          session: { id: w.sessionId, courseId, versionId, startsAt: w.startsAt },
          userId: auth.user.id,
          attendanceSignatureId: w.attendanceSignatureId,
          sessionSignatureId: w.signatureId!,
          trainerId: w.signedOffBy!,
          actorId: auth.user.id,
        }),
      );
    }
    return made;
  }

  /** The person has the course to do: an open assignment, or a held session of that version whose record waits. */
  private async hasItOpen(tx: Transaction, userId: string, courseId: string, versionId: string) {
    const [open] = await tx
      .select({ id: trainingAssignments.id })
      .from(trainingAssignments)
      .where(and(eq(trainingAssignments.userId, userId), eq(trainingAssignments.courseId, courseId), eq(trainingAssignments.status, 'open')));
    if (open) return true;
    const [waiting] = await tx
      .select({ id: trainingAttendance.id })
      .from(trainingAttendance)
      .innerJoin(trainingSessions, eq(trainingSessions.id, trainingAttendance.sessionId))
      .where(
        and(
          eq(trainingAttendance.userId, userId),
          eq(trainingSessions.versionId, versionId),
          sql`${trainingSessions.status} in ('signing', 'held')`,
          sql`not exists (select from ${trainingRecords} r where r.session_id = ${trainingSessions.id} and r.user_id = ${userId}::uuid)`,
        ),
      );
    return !!waiting;
  }

  private async publishedQuiz(tx: Transaction, courseId: string) {
    const [quiz] = await tx
      .select({
        id: trainingQuizzes.id,
        versionId: trainingQuizzes.versionId,
        passMark: trainingQuizzes.passMark,
        questionsPerAttempt: trainingQuizzes.questionsPerAttempt,
        maxAttempts: trainingQuizzes.maxAttempts,
        waitMinutes: trainingQuizzes.waitMinutes,
        timeLimitMinutes: trainingQuizzes.timeLimitMinutes,
      })
      .from(trainingQuizzes)
      .innerJoin(trainingCourseVersions, eq(trainingCourseVersions.id, trainingQuizzes.versionId))
      .where(and(eq(trainingQuizzes.courseId, courseId), eq(trainingCourseVersions.status, 'published')));
    return quiz ?? null;
  }

  private questions(tx: Transaction, quizId: string): Promise<Question[]> {
    return tx
      .select({
        id: trainingQuestions.id,
        position: trainingQuestions.position,
        kind: trainingQuestions.kind,
        prompt: trainingQuestions.prompt,
        options: trainingQuestions.options,
        explanation: trainingQuestions.explanation,
      })
      .from(trainingQuestions)
      .where(eq(trainingQuestions.quizId, quizId))
      .orderBy(asc(trainingQuestions.position));
  }

  /**
   * The course, if the caller reads it (active and published, or one they
   * manage); `manage`: only its managers (403 for a reader, 404 otherwise).
   */
  private async course(tx: Transaction, auth: AuthContext, id: string, manage: boolean) {
    const query = tx
      .select({
        id: trainingCourses.id,
        ownerId: trainingCourses.ownerId,
        ownerUnitId: trainingCourses.ownerUnitId,
        locales: trainingCourses.locales,
        active: trainingCourses.active,
        revision: trainingCourses.revision,
        published: sql<boolean>`exists (select from training_course_versions v where v.course_id = "training_courses"."id" and v.status = 'published')`,
      })
      .from(trainingCourses)
      .where(eq(trainingCourses.id, id));
    const [course] = manage ? await query.for('update') : await query;
    if (!course) throw new NotFoundException();
    const manages = managesCourse(auth, course);
    if (!manages && !(course.active && course.published)) throw new NotFoundException();
    if (manage && !manages) throw new ForbiddenException({ code: 'missing_permission', permission: 'training.manage' });
    return course;
  }
}

/** Whether the person passed the quiz of this version, if it has one: for online completion. */
export async function quizStanding(tx: Transaction, userId: string, versionId: string) {
  const [quiz] = await tx.select({ id: trainingQuizzes.id }).from(trainingQuizzes).where(eq(trainingQuizzes.versionId, versionId));
  if (!quiz) return { hasQuiz: false, passed: true };
  const [passed] = await tx
    .select({ id: trainingQuizAttempts.id })
    .from(trainingQuizAttempts)
    .where(and(eq(trainingQuizAttempts.quizId, quiz.id), eq(trainingQuizAttempts.userId, userId), eq(trainingQuizAttempts.passed, true), isNotNull(trainingQuizAttempts.submittedAt)));
  return { hasQuiz: true, passed: !!passed };
}
