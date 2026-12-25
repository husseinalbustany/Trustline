import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { and, asc, count, desc, eq, gt, inArray, or, sql, type SQL } from 'drizzle-orm';
import { contentHash, SignatureService } from '../approvals/signatures.js';
import type { Transaction } from '../database/client.js';
import { pgErrorCode } from '../database/errors.js';
import {
  orgUnits,
  trainingAssignmentEvents,
  trainingAssignments,
  trainingAttendance,
  trainingAttendanceStrikes,
  trainingCourses,
  trainingCourseVersions,
  trainingNotes,
  trainingOnlineParts,
  trainingQuizAttempts,
  trainingQuizzes,
  trainingRecords,
  trainingSessionPeople,
  trainingSessions,
  trainingSessionTrainers,
  trainingSigningFailures,
  users,
} from '../database/schema.js';
import { TenantDb } from '../database/tenant-db.service.js';
import { AuthService, type AuthContext } from '../identity/auth.service.js';
import { ProvisioningService } from '../identity/provisioning.service.js';
import { nextReference } from '../incidents/reference.js';
import { addMonths, dayOf } from '../i18n/time-zones.js';
import { fitsLanguages, type Localized } from '../i18n/locales.js';
import { MailQueue } from '../email/mail-queue.service.js';
import { tellSession } from './records.js';
import { recordContent } from './records.service.js';
import { managesUnit, readsPeopleOf, unitWithin } from './visibility.js';

/** Signing opens this long before a session starts, and closes this long after it ends. */
export const SIGNING_OPENS_BEFORE_MS = 30 * 60_000;
export const SIGNING_CLOSES_AFTER_MS = 2 * 60 * 60_000;
/** A QR code is good for its window and the next. */
export const QR_WINDOW_MS = 30_000;
/** On a shared device: at most this many wrong passwords in this time per session. */
export const SHARED_DEVICE_FAILURES = 10;
export const SHARED_DEVICE_WINDOW_MS = 10 * 60_000;
/** And at most this many for one person in that time (security review 26, item 1). */
export const SHARED_DEVICE_PERSON_FAILURES = 3;

const SESSION_DELIVERIES = ['classroom', 'on_the_job', 'blended'] as const;

const sessionFields = {
  id: trainingSessions.id,
  reference: trainingSessions.reference,
  courseId: trainingSessions.courseId,
  versionId: trainingSessions.versionId,
  orgUnitId: trainingSessions.orgUnitId,
  startsAt: trainingSessions.startsAt,
  endsAt: trainingSessions.endsAt,
  place: trainingSessions.place,
  locale: trainingSessions.locale,
  capacity: trainingSessions.capacity,
  walkIns: trainingSessions.walkIns,
  status: trainingSessions.status,
  signingOpenedAt: trainingSessions.signingOpenedAt,
  signingClosedAt: trainingSessions.signingClosedAt,
  signedOffAt: trainingSessions.signedOffAt,
  signedOffBy: trainingSessions.signedOffBy,
  signatureId: trainingSessions.signatureId,
  listHash: trainingSessions.listHash,
  cancelledAt: trainingSessions.cancelledAt,
  createdBy: trainingSessions.createdBy,
  createdAt: trainingSessions.createdAt,
  revision: trainingSessions.revision,
};
type SessionRow = { [K in keyof typeof sessionFields]: (typeof sessionFields)[K]['_']['data'] };

export type SessionCreateInput = {
  courseId: string;
  orgUnitId: string | null;
  startsAt: Date;
  endsAt: Date;
  place: Localized;
  locale: string;
  trainerIds: string[];
  capacity: number | null;
  walkIns: boolean;
};

/** The code a session's QR shows in one window of time. */
export function checkInCode(secret: string, sessionId: string, window: number) {
  return createHmac('sha256', secret).update(`${sessionId}:${window}`).digest('hex').slice(0, 16);
}

/** What an attendee signs (docs/specs/training.md, "Signed attendance"). */
export function attendanceContent(a: {
  sessionId: string;
  reference: string;
  courseId: string;
  code: string;
  versionId: string;
  version: number;
  day: string;
  trainerIds: string[];
  userId: string;
  how: string;
}) {
  return { ...a, trainerIds: [...a.trainerIds].sort(), statement: 'attended_and_understood' };
}

/**
 * Training sessions (docs/specs/training.md, "Sessions" and "Signed
 * attendance"): planned by `training.manage` over the organizing unit, for
 * a classroom, on-the-job or blended course, with trainers, a time, a
 * place, a capacity and a list. Attendance is signed by the attendee
 * themselves, with their own password or signing PIN: on their own
 * device, on the trainer's shared device, or by the session's QR code,
 * which changes every 30 seconds. The trainer strikes a wrong signature,
 * enters someone from the paper sheet, marks the others, and signs that
 * the session took place; the list is then fixed and the training records
 * are made.
 *
 * Who sees a session: managers of its unit, its trainers, and the people
 * on its list (the list only for managers and trainers); anyone else 404.
 */
@Injectable()
export class TrainingSessionsService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly provisioning: ProvisioningService,
    private readonly auth: AuthService,
    private readonly signatures: SignatureService,
    private readonly mail: MailQueue,
  ) {}

  /** The people on a session's list and its trainers, and what names it in a notification. */
  private async audience(tx: Transaction, id: string) {
    const [named] = await tx
      .select({ id: trainingSessions.id, reference: trainingSessions.reference, code: trainingCourses.code })
      .from(trainingSessions)
      .innerJoin(trainingCourses, eq(trainingCourses.id, trainingSessions.courseId))
      .where(eq(trainingSessions.id, id));
    const people = (await tx.select({ userId: trainingSessionPeople.userId }).from(trainingSessionPeople).where(eq(trainingSessionPeople.sessionId, id))).map(
      (r) => r.userId,
    );
    return { named, to: [...people, ...(await this.trainerIds(tx, id))] };
  }

  // Planning.

  create(auth: AuthContext, input: SessionCreateInput) {
    if (!managesUnit(auth, input.orgUnitId)) throw new ForbiddenException({ code: 'missing_permission', permission: 'training.manage' });
    if (!(input.endsAt > input.startsAt)) throw new BadRequestException({ code: 'ends_before_start' });
    if (!fitsLanguages(input.place, auth.tenant)) throw new BadRequestException({ code: 'unsupported_language' });
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const [course] = await tx
        .select({ id: trainingCourses.id, code: trainingCourses.code, delivery: trainingCourses.delivery, active: trainingCourses.active, locales: trainingCourses.locales })
        .from(trainingCourses)
        .where(eq(trainingCourses.id, input.courseId));
      if (!course) throw new BadRequestException({ code: 'unknown_course' });
      const [version] = await tx
        .select({ id: trainingCourseVersions.id })
        .from(trainingCourseVersions)
        .where(and(eq(trainingCourseVersions.courseId, course.id), eq(trainingCourseVersions.status, 'published')));
      if (!course.active || !version) throw new ConflictException({ code: 'course_not_published' });
      if (!(SESSION_DELIVERIES as readonly string[]).includes(course.delivery)) throw new BadRequestException({ code: 'not_a_session_course' });
      if (!course.locales.includes(input.locale)) throw new BadRequestException({ code: 'unsupported_language' });
      if (input.orgUnitId) {
        const [unit] = await tx.select({ id: orgUnits.id }).from(orgUnits).where(and(eq(orgUnits.id, input.orgUnitId), eq(orgUnits.active, true)));
        if (!unit) throw new BadRequestException({ code: 'unknown_unit' });
      }
      await this.assertStaff(tx, input.trainerIds, 'unknown_trainer');
      const startsYear = Number(dayOf(input.startsAt, auth.tenant.timeZone).slice(0, 4));
      const reference = await nextReference(tx, auth.tenant.id, 'TRS', startsYear);
      const [made] = await tx
        .insert(trainingSessions)
        .values({
          tenantId: auth.tenant.id,
          reference,
          courseId: course.id,
          versionId: version.id,
          orgUnitId: input.orgUnitId,
          startsAt: input.startsAt,
          endsAt: input.endsAt,
          place: input.place,
          locale: input.locale,
          capacity: input.capacity,
          walkIns: input.walkIns,
          checkInSecret: randomBytes(32).toString('hex'),
          createdBy: auth.user.id,
        })
        .returning({ id: trainingSessions.id });
      await tx
        .insert(trainingSessionTrainers)
        .values([...new Set(input.trainerIds)].map((userId) => ({ tenantId: auth.tenant.id, sessionId: made.id, userId })));
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'training_session_created', 'training_session', made.id, {
        reference,
        courseId: course.id,
        orgUnitId: input.orgUnitId,
        startsAt: input.startsAt.toISOString(),
        trainerIds: [...new Set(input.trainerIds)].sort(),
        capacity: input.capacity,
      });
      return this.view(tx, auth, made.id);
    });
  }

  update(
    auth: AuthContext,
    id: string,
    input: { startsAt?: Date; endsAt?: Date; place?: Localized; capacity?: number | null; walkIns?: boolean; trainerIds?: string[]; revision: number },
  ) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const session = await this.managed(tx, auth, id);
      if (session.status !== 'planned') throw new ConflictException({ code: 'not_planned' });
      const startsAt = input.startsAt ?? session.startsAt;
      const endsAt = input.endsAt ?? session.endsAt;
      if (!(endsAt > startsAt)) throw new BadRequestException({ code: 'ends_before_start' });
      if (input.place && !fitsLanguages(input.place, auth.tenant)) throw new BadRequestException({ code: 'unsupported_language' });
      if (input.capacity !== undefined && input.capacity !== null && (await this.listSize(tx, id)) > input.capacity) {
        throw new ConflictException({ code: 'full' });
      }
      const changed: string[] = [];
      if (input.startsAt && +input.startsAt !== +session.startsAt) changed.push('startsAt');
      if (input.endsAt && +input.endsAt !== +session.endsAt) changed.push('endsAt');
      if (input.place) changed.push('place');
      if (input.capacity !== undefined && input.capacity !== session.capacity) changed.push('capacity');
      if (input.walkIns !== undefined && input.walkIns !== session.walkIns) changed.push('walkIns');
      if (input.trainerIds) {
        await this.assertStaff(tx, input.trainerIds, 'unknown_trainer');
        const onList = await tx
          .select({ userId: trainingSessionPeople.userId })
          .from(trainingSessionPeople)
          .where(and(eq(trainingSessionPeople.sessionId, id), inArray(trainingSessionPeople.userId, input.trainerIds)));
        if (onList.length > 0) throw new BadRequestException({ code: 'trainer_on_list' });
        await tx.delete(trainingSessionTrainers).where(eq(trainingSessionTrainers.sessionId, id));
        await tx
          .insert(trainingSessionTrainers)
          .values([...new Set(input.trainerIds)].map((userId) => ({ tenantId: auth.tenant.id, sessionId: id, userId })));
        changed.push('trainerIds');
      }
      await tx
        .update(trainingSessions)
        .set({
          startsAt,
          endsAt,
          ...(input.place && { place: input.place }),
          ...(input.capacity !== undefined && { capacity: input.capacity }),
          ...(input.walkIns !== undefined && { walkIns: input.walkIns }),
          revision: session.revision + 1,
          updatedAt: new Date(),
        })
        .where(eq(trainingSessions.id, id));
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'training_session_updated', 'training_session', id, { changed });
      if (changed.some((c) => c === 'startsAt' || c === 'endsAt' || c === 'place')) {
        const { named, to } = await this.audience(tx, id);
        await tellSession(tx, this.mail, auth.tenant.id, auth.user.id, 'training_session_changed', named, to, 'changed');
      }
      return this.view(tx, auth, id);
    });
  }

  cancel(auth: AuthContext, id: string, input: { reason: string; revision: number }) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const session = await this.managed(tx, auth, id);
      if (session.status !== 'planned' && session.status !== 'signing') throw new ConflictException({ code: 'already_held' });
      const noteId = await this.note(tx, auth, 'session_cancelled', input.reason);
      await tx
        .update(trainingSessions)
        .set({ status: 'cancelled', cancelledAt: new Date(), cancelNoteId: noteId, revision: session.revision + 1, updatedAt: new Date() })
        .where(eq(trainingSessions.id, id));
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'training_session_cancelled', 'training_session', id, { noteId });
      const { named, to } = await this.audience(tx, id);
      await tellSession(tx, this.mail, auth.tenant.id, auth.user.id, 'training_session_changed', named, to, 'cancelled');
      return this.view(tx, auth, id);
    });
  }

  /**
   * Adds people to the list, and takes off those who have not signed:
   * active staff within the caller's reach (400 `unknown_person`), never a
   * trainer of it (400 `trainer_on_list`), up to its capacity (409
   * `full`). `fromAssignments`: everyone with an open assignment of the
   * course in the session's unit and beneath it, within reach.
   */
  people(auth: AuthContext, id: string, input: { add: string[]; remove: string[]; fromAssignments: boolean; revision: number }) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const session = await this.managed(tx, auth, id);
      if (session.status !== 'planned' && session.status !== 'signing') throw new ConflictException({ code: 'already_held' });
      const wanted = new Set(input.add);
      if (input.fromAssignments) {
        const unitCondition: SQL = session.orgUnitId
          ? sql`${users.orgUnitId} in (with recursive tree as (select ${session.orgUnitId}::uuid as id union all select u.id from org_units u join tree on u.parent_id = tree.id) select id from tree)`
          : sql`true`;
        const rows = await tx
          .select({ id: users.id, orgUnitId: users.orgUnitId })
          .from(trainingAssignments)
          .innerJoin(users, eq(users.id, trainingAssignments.userId))
          .where(and(eq(trainingAssignments.courseId, session.courseId), eq(trainingAssignments.status, 'open'), eq(users.status, 'active'), unitCondition));
        for (const r of rows) if (managesUnit(auth, r.orgUnitId)) wanted.add(r.id);
      }
      const trainers = await this.trainerIds(tx, id);
      for (const t of trainers) {
        if (input.add.includes(t)) throw new BadRequestException({ code: 'trainer_on_list' });
        wanted.delete(t);
      }
      const held = new Set(
        (await tx.select({ userId: trainingSessionPeople.userId }).from(trainingSessionPeople).where(eq(trainingSessionPeople.sessionId, id))).map((r) => r.userId),
      );
      const adding = [...wanted].filter((u) => !held.has(u));
      if (adding.length > 0) {
        const people = await tx
          .select({ id: users.id, orgUnitId: users.orgUnitId })
          .from(users)
          .where(and(inArray(users.id, adding), eq(users.status, 'active'), eq(users.kind, 'staff')));
        if (people.length !== adding.length || !people.every((p) => managesUnit(auth, p.orgUnitId))) {
          throw new BadRequestException({ code: 'unknown_person' });
        }
      }
      const removing = input.remove.filter((u) => held.has(u));
      if (removing.length > 0) {
        const signed = await tx
          .select({ userId: trainingAttendance.userId })
          .from(trainingAttendance)
          .where(and(eq(trainingAttendance.sessionId, id), inArray(trainingAttendance.userId, removing)));
        if (signed.length > 0) throw new ConflictException({ code: 'already_signed' });
        await tx.delete(trainingSessionPeople).where(and(eq(trainingSessionPeople.sessionId, id), inArray(trainingSessionPeople.userId, removing)));
      }
      if (session.capacity !== null && held.size - removing.length + adding.length > session.capacity) throw new ConflictException({ code: 'full' });
      if (adding.length > 0) {
        await tx
          .insert(trainingSessionPeople)
          .values(adding.map((userId) => ({ tenantId: auth.tenant.id, sessionId: id, userId, addedBy: auth.user.id })));
      }
      if (adding.length + removing.length > 0) {
        await tx.update(trainingSessions).set({ revision: session.revision + 1, updatedAt: new Date() }).where(eq(trainingSessions.id, id));
        await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'training_session_people_changed', 'training_session', id, {
          added: adding.sort(),
          removed: removing.sort(),
        });
        if (adding.length > 0) {
          const { named } = await this.audience(tx, id);
          await tellSession(tx, this.mail, auth.tenant.id, auth.user.id, 'training_session_invited', named, adding);
        }
      }
      return this.view(tx, auth, id);
    });
  }

  // Signing.

  /** A trainer opens signing, from 30 minutes before the start to 2 hours after the end. */
  openSigning(auth: AuthContext, id: string, input: { revision: number }) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const session = await this.asTrainer(tx, auth, id, input.revision);
      if (session.status !== 'planned') throw new ConflictException({ code: session.status === 'signing' ? 'already_signing' : 'already_held' });
      this.assertSigningTime(session);
      await tx
        .update(trainingSessions)
        .set({ status: 'signing', signingOpenedAt: new Date(), revision: session.revision + 1, updatedAt: new Date() })
        .where(eq(trainingSessions.id, id));
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'training_session_signing_opened', 'training_session', id, null);
      return this.view(tx, auth, id);
    });
  }

  /** The QR code to show now, for a trainer while signing. Never the secret. */
  qr(auth: AuthContext, id: string) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const [session] = await tx
        .select({ ...sessionFields, secret: trainingSessions.checkInSecret })
        .from(trainingSessions)
        .where(eq(trainingSessions.id, id));
      if (!session || !(await this.sees(tx, auth, session))) throw new NotFoundException();
      if (!(await this.trainerIds(tx, id)).includes(auth.user.id)) throw new ForbiddenException({ code: 'not_a_trainer' });
      if (session.status !== 'signing') throw new ConflictException({ code: 'not_signing' });
      const now = Date.now();
      const window = Math.floor(now / QR_WINDOW_MS);
      return { sessionId: id, code: checkInCode(session.secret, id, window), validForMs: (window + 1) * QR_WINDOW_MS - now };
    });
  }

  /**
   * Signs attendance with the attendee's own password or signing PIN.
   * - On their own device: `userId` left out, or their own; `how` is
   *   `own_device`, or `qr` with a code.
   * - On a trainer's shared device: `userId` is the attendee's, and the
   *   caller a trainer of the session; at most 10 wrong passwords in 10
   *   minutes for the session (429 `too_many_attempts`).
   */
  async sign(auth: AuthContext, id: string, input: { userId?: string; password: string; code?: string }, ip: string | null) {
    const attendeeId = input.userId ?? auth.user.id;
    const shared = attendeeId !== auth.user.id;
    const how = shared ? ('shared_device' as const) : input.code ? ('qr' as const) : ('own_device' as const);
    const prepare = (tx: Transaction) => this.signable(tx, auth, id, attendeeId, shared, input.code);
    // On a shared device, under the session's lock, a failure is written
    // before the password is checked, and taken away if it was right: so
    // requests at once are all counted (security review 26, item 2).
    const provisional = await this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      await prepare(tx);
      if (!shared) return null;
      const [row] = await tx
        .insert(trainingSigningFailures)
        .values({ tenantId: auth.tenant.id, sessionId: id, deviceUserId: auth.user.id, attendeeId })
        .returning({ id: trainingSigningFailures.id });
      return row.id;
    });
    // The attendee's own credential, whoever holds the device; their own
    // lockouts, with the device's holder in the failure entries. A PIN
    // locked on a shared device ends the device's session, as the person
    // guessing is on it. On a shared device every refusal is the same 401,
    // so that it tells nothing of anyone's account (item 3).
    const attendee: AuthContext = { ...auth, user: { ...auth.user, id: attendeeId } };
    try {
      await this.auth.confirmPassword(attendee, input.password, 'training_attendance', ip, shared ? auth.user.id : null);
    } catch (error) {
      if (shared && error instanceof HttpException) throw new UnauthorizedException({ code: 'wrong_password' });
      throw error;
    }
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      if (provisional) await tx.delete(trainingSigningFailures).where(eq(trainingSigningFailures.id, provisional));
      const { session, course } = await prepare(tx);
      const trainerIds = await this.trainerIds(tx, id);
      const attendanceId = randomUUID();
      const content = attendanceContent({
        sessionId: id,
        reference: session.reference,
        courseId: course.id,
        code: course.code,
        versionId: session.versionId,
        version: course.version,
        day: dayOf(session.startsAt, auth.tenant.timeZone),
        trainerIds,
        userId: attendeeId,
        how,
      });
      const signature = await this.signatures.sign(tx, auth.tenant.id, {
        userId: attendeeId,
        meaning: 'training_attended',
        subjectType: 'training_attendance',
        subjectId: attendanceId,
        content,
      });
      await tx
        .insert(trainingAttendance)
        .values({ id: attendanceId, tenantId: auth.tenant.id, sessionId: id, userId: attendeeId, how, signatureId: signature.id, deviceUserId: shared ? auth.user.id : null })
        .catch((error: unknown) => {
          if (pgErrorCode(error) === '23505') throw new ConflictException({ code: 'already_signed' });
          throw error;
        });
      // A walk-in joins the list as they sign.
      await tx
        .insert(trainingSessionPeople)
        .values({ tenantId: auth.tenant.id, sessionId: id, userId: attendeeId, state: 'attended', addedBy: null })
        .onConflictDoUpdate({ target: [trainingSessionPeople.tenantId, trainingSessionPeople.sessionId, trainingSessionPeople.userId], set: { state: 'attended' } });
      await tx.update(trainingSessions).set({ revision: sql`${trainingSessions.revision} + 1` }).where(eq(trainingSessions.id, id));
      await this.provisioning.audit(tx, auth.tenant.id, attendeeId, 'training_attendance_signed', 'training_session', id, {
        how,
        signatureId: signature.id,
        ...(shared && { deviceUserId: auth.user.id }),
      });
      return { id: attendanceId, sessionId: id, userId: attendeeId, how, signatureId: signature.id, signedAt: signature.signedAt };
    });
  }

  /** Checks, before and after the password, that this person may sign this session now. */
  private async signable(tx: Transaction, auth: AuthContext, id: string, attendeeId: string, shared: boolean, code: string | undefined) {
    // Locked: signings of one session one after the other, so that the
    // shared device's counts below hold for requests at once.
    const [session] = await tx
      .select({ ...sessionFields, secret: trainingSessions.checkInSecret })
      .from(trainingSessions)
      .where(eq(trainingSessions.id, id))
      .for('update');
    // By QR, any wrong, old or unknown code is an unknown session.
    if (code !== undefined) {
      if (!session || !validCode(session.secret, id, code)) throw new NotFoundException();
    } else if (!session || !(await this.sees(tx, auth, session))) {
      throw new NotFoundException();
    }
    const trainerIds = await this.trainerIds(tx, id);
    if (shared) {
      if (!trainerIds.includes(auth.user.id)) throw new ForbiddenException({ code: 'not_a_trainer' });
      const since = new Date(Date.now() - SHARED_DEVICE_WINDOW_MS);
      const [{ failures, theirs }] = await tx
        .select({
          failures: count(),
          theirs: sql<number>`count(*) filter (where ${trainingSigningFailures.attendeeId} = ${attendeeId}::uuid)`.mapWith(Number),
        })
        .from(trainingSigningFailures)
        .where(and(eq(trainingSigningFailures.sessionId, id), gt(trainingSigningFailures.failedAt, since)));
      // For the session, and for each person: fewer than their own PIN's
      // limit, so that a tablet cannot lock anyone out (item 1).
      if (failures >= SHARED_DEVICE_FAILURES || theirs >= SHARED_DEVICE_PERSON_FAILURES) {
        throw new HttpException({ code: 'too_many_attempts' }, HttpStatus.TOO_MANY_REQUESTS);
      }
    }
    if (session.status !== 'signing') throw new ConflictException({ code: 'not_signing' });
    if (session.signingClosedAt) throw new ConflictException({ code: 'too_late' });
    this.assertSigningTime(session);
    if (trainerIds.includes(attendeeId)) throw new BadRequestException({ code: 'trainer_on_list' });
    const [person] = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, attendeeId), eq(users.status, 'active'), eq(users.kind, 'staff')));
    if (!person) throw new BadRequestException({ code: 'unknown_person' });
    const [onList] = await tx
      .select({ id: trainingSessionPeople.id })
      .from(trainingSessionPeople)
      .where(and(eq(trainingSessionPeople.sessionId, id), eq(trainingSessionPeople.userId, attendeeId)));
    if (!onList && !session.walkIns) throw new ForbiddenException({ code: 'not_on_list' });
    const [signed] = await tx
      .select({ id: trainingAttendance.id })
      .from(trainingAttendance)
      .where(and(eq(trainingAttendance.sessionId, id), eq(trainingAttendance.userId, attendeeId)));
    if (signed) throw new ConflictException({ code: 'already_signed' });
    const [course] = await tx
      .select({ id: trainingCourses.id, code: trainingCourses.code, version: trainingCourseVersions.version })
      .from(trainingCourses)
      .innerJoin(trainingCourseVersions, eq(trainingCourseVersions.id, session.versionId))
      .where(eq(trainingCourses.id, session.courseId));
    return { session, course };
  }

  /**
   * A walk-in found on a trainer's shared device, by their exact employee
   * number or email, never by a search that lists people (docs/specs/
   * training.md, "Signed attendance"): for a trainer of a session that is
   * signing and takes walk-ins. Their id and name only; anyone else, or no
   * one, is 404 alike.
   */
  findWalkIn(auth: AuthContext, id: string, find: string) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const [session] = await tx.select(sessionFields).from(trainingSessions).where(eq(trainingSessions.id, id));
      if (!session || !(await this.sees(tx, auth, session))) throw new NotFoundException();
      const trainerIds = await this.trainerIds(tx, id);
      if (!trainerIds.includes(auth.user.id)) throw new ForbiddenException({ code: 'not_a_trainer' });
      if (session.status !== 'signing') throw new ConflictException({ code: 'not_signing' });
      if (!session.walkIns) throw new ConflictException({ code: 'no_walk_ins' });
      const value = find.trim();
      const found = await tx
        .select({ id: users.id, name: users.name })
        .from(users)
        .where(
          and(
            eq(users.status, 'active'),
            eq(users.kind, 'staff'),
            or(eq(users.email, value.toLowerCase()), eq(users.employeeNumber, value)),
          ),
        )
        .limit(2);
      // One person exactly; two (an email of one, a number of another) is none.
      const [person] = found;
      if (found.length !== 1 || trainerIds.includes(person.id)) throw new NotFoundException();
      return person;
    });
  }

  /** A trainer strikes a signature of someone who was not there, with a reason, before the sign-off. */
  strike(auth: AuthContext, id: string, attendanceId: string, input: { reason: string; revision: number }) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const session = await this.asTrainer(tx, auth, id, input.revision);
      if (session.status !== 'signing') throw new ConflictException({ code: 'not_signing' });
      const [attendance] = await tx
        .select({ id: trainingAttendance.id, userId: trainingAttendance.userId })
        .from(trainingAttendance)
        .where(and(eq(trainingAttendance.id, attendanceId), eq(trainingAttendance.sessionId, id)));
      if (!attendance) throw new NotFoundException();
      const noteId = await this.note(tx, auth, 'attendance_struck', input.reason);
      await tx
        .insert(trainingAttendanceStrikes)
        .values({ tenantId: auth.tenant.id, attendanceId, noteId, struckBy: auth.user.id })
        .catch((error: unknown) => {
          if (pgErrorCode(error) === '23505') throw new ConflictException({ code: 'already_struck' });
          throw error;
        });
      await tx
        .update(trainingSessionPeople)
        .set({ state: 'absent' })
        .where(and(eq(trainingSessionPeople.sessionId, id), eq(trainingSessionPeople.userId, attendance.userId)));
      await tx.update(trainingSessions).set({ revision: session.revision + 1 }).where(eq(trainingSessions.id, id));
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'training_attendance_struck', 'training_session', id, {
        attendanceId,
        userId: attendance.userId,
        noteId,
      });
      return this.view(tx, auth, id);
    });
  }

  /** A trainer enters someone who attended and could not sign, from the paper sheet (decision 10). */
  paper(auth: AuthContext, id: string, input: { userId: string; paperReference: string; revision: number }) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const session = await this.asTrainer(tx, auth, id, input.revision);
      if (session.status !== 'signing') throw new ConflictException({ code: 'not_signing' });
      if ((await this.trainerIds(tx, id)).includes(input.userId)) throw new BadRequestException({ code: 'trainer_on_list' });
      const [onList] = await tx
        .select({ id: trainingSessionPeople.id })
        .from(trainingSessionPeople)
        .where(and(eq(trainingSessionPeople.sessionId, id), eq(trainingSessionPeople.userId, input.userId)));
      if (!onList) throw new BadRequestException({ code: 'not_on_list' });
      await tx
        .insert(trainingAttendance)
        .values({ tenantId: auth.tenant.id, sessionId: id, userId: input.userId, how: 'paper', paperReference: input.paperReference, recordedBy: auth.user.id })
        .catch((error: unknown) => {
          if (pgErrorCode(error) === '23505') throw new ConflictException({ code: 'already_signed' });
          throw error;
        });
      await tx
        .update(trainingSessionPeople)
        .set({ state: 'attended' })
        .where(and(eq(trainingSessionPeople.sessionId, id), eq(trainingSessionPeople.userId, input.userId)));
      await tx.update(trainingSessions).set({ revision: session.revision + 1 }).where(eq(trainingSessions.id, id));
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'training_attendance_from_paper', 'training_session', id, {
        userId: input.userId,
        paperReference: input.paperReference,
      });
      return this.view(tx, auth, id);
    });
  }

  /** A trainer marks those on the list who did not sign: absent, excused, or (on the job) not yet to the standard. */
  states(auth: AuthContext, id: string, input: { states: { userId: string; state: 'absent' | 'excused' | 'not_yet' }[]; revision: number }) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const session = await this.asTrainer(tx, auth, id, input.revision);
      if (session.status !== 'signing') throw new ConflictException({ code: 'not_signing' });
      for (const s of input.states) {
        const [signed] = await tx
          .select({ id: trainingAttendance.id })
          .from(trainingAttendance)
          .where(
            and(
              eq(trainingAttendance.sessionId, id),
              eq(trainingAttendance.userId, s.userId),
              sql`not exists (select from training_attendance_strikes x where x.attendance_id = ${trainingAttendance.id})`,
            ),
          );
        // Signed and not struck: attended, unless not yet to the standard.
        if (signed && s.state !== 'not_yet') throw new ConflictException({ code: 'already_signed' });
        const done = await tx
          .update(trainingSessionPeople)
          .set({ state: s.state })
          .where(and(eq(trainingSessionPeople.sessionId, id), eq(trainingSessionPeople.userId, s.userId)))
          .returning({ id: trainingSessionPeople.id });
        if (done.length === 0) throw new BadRequestException({ code: 'not_on_list' });
      }
      await tx.update(trainingSessions).set({ revision: session.revision + 1 }).where(eq(trainingSessions.id, id));
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'training_session_states_changed', 'training_session', id, {
        states: input.states,
      });
      return this.view(tx, auth, id);
    });
  }

  /**
   * A trainer signs that the session took place and its list is right
   * (password or signing PIN). The session is held and its list fixed; a
   * training record is made for each attendee who signed or was entered
   * from paper, not struck and not marked "not yet", and their open
   * assignment of the course is completed. 409 `nobody_attended`.
   */
  async signOff(auth: AuthContext, id: string, input: { password: string; revision: number }, ip: string | null) {
    await this.tenantDb.withTenant(auth.tenant.id, (tx) => this.offable(tx, auth, id, input.revision));
    await this.auth.confirmPassword(auth, input.password, 'training_sign_off', ip);
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const { session, attended } = await this.offable(tx, auth, id, input.revision);
      const trainerIds = await this.trainerIds(tx, id);
      const list = await this.listOf(tx, id);
      const listHash = contentHash({ sessionId: id, reference: session.reference, trainerIds: [...trainerIds].sort(), list });
      const signature = await this.signatures.sign(tx, auth.tenant.id, {
        userId: auth.user.id,
        meaning: 'training_session_held',
        subjectType: 'training_session',
        subjectId: id,
        content: { sessionId: id, reference: session.reference, listHash },
      });
      const now = new Date();
      await tx
        .update(trainingSessions)
        .set({ status: 'held', signedOffAt: now, signedOffBy: auth.user.id, signatureId: signature.id, listHash, revision: session.revision + 1, updatedAt: now })
        .where(eq(trainingSessions.id, id));
      // With a quiz, an attendee's record waits until they pass it; of a
      // blended course, until they did its online part (quality review 5,
      // T8). It is made then (`recordsWaiting`).
      const records: string[] = [];
      for (const a of attended) {
        if (!(await readyForRecord(tx, a.userId, session.versionId))) continue;
        records.push(
          await makeSessionRecord(tx, auth.tenant.id, auth.tenant.timeZone, {
            session: { id, courseId: session.courseId, versionId: session.versionId, startsAt: session.startsAt },
            userId: a.userId,
            attendanceSignatureId: a.signatureId,
            sessionSignatureId: signature.id,
            trainerId: auth.user.id,
            actorId: auth.user.id,
          }),
        );
      }
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'training_session_signed_off', 'training_session', id, {
        signatureId: signature.id,
        listHash,
        records: records.length,
        // Waiting for the quiz, or for the online part of a blended course.
        waitingForQuiz: attended.length - records.length,
      });
      return this.view(tx, auth, id);
    });
  }

  private async offable(tx: Transaction, auth: AuthContext, id: string, revision: number) {
    const session = await this.asTrainer(tx, auth, id, revision);
    if (session.status !== 'signing') throw new ConflictException({ code: 'not_signing' });
    const attended = await tx
      .select({ userId: trainingAttendance.userId, signatureId: trainingAttendance.signatureId })
      .from(trainingAttendance)
      .innerJoin(
        trainingSessionPeople,
        and(eq(trainingSessionPeople.sessionId, trainingAttendance.sessionId), eq(trainingSessionPeople.userId, trainingAttendance.userId)),
      )
      .where(
        and(
          eq(trainingAttendance.sessionId, id),
          eq(trainingSessionPeople.state, 'attended'),
          sql`not exists (select from training_attendance_strikes x where x.attendance_id = ${trainingAttendance.id})`,
        ),
      )
      .orderBy(asc(trainingAttendance.userId));
    if (attended.length === 0) throw new ConflictException({ code: 'nobody_attended' });
    return { session, attended };
  }

  // Reading.

  /**
   * The sessions the caller has a part in (a trainer, or on its list), as a
   * condition on `training_sessions`. For other modules (the calendar).
   */
  mineCondition(auth: AuthContext): SQL {
    return or(
      sql`exists (select from training_session_trainers t where t.session_id = ${trainingSessions.id} and t.user_id = ${auth.user.id}::uuid)`,
      sql`exists (select from training_session_people p where p.session_id = ${trainingSessions.id} and p.user_id = ${auth.user.id}::uuid)`,
    )!;
  }

  /**
   * The sessions the caller sees in the list, as a condition on
   * `training_sessions`: theirs, those they manage, and those of the units
   * whose training they read (T5). For other modules (the calendar).
   */
  readerCondition(auth: AuthContext): SQL {
    const read = sql`(${unitWithin(auth, ['training.view', 'training.manage'], trainingSessions.orgUnitId)})`;
    return or(this.mineCondition(auth), this.managedCondition(auth), read)!;
  }

  list(auth: AuthContext, query: { courseId?: string; orgUnitId?: string; status?: string; mine?: boolean; page: number; pageSize: number }) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const where = and(
        query.mine ? this.mineCondition(auth) : this.readerCondition(auth),
        query.courseId ? eq(trainingSessions.courseId, query.courseId) : undefined,
        query.orgUnitId ? eq(trainingSessions.orgUnitId, query.orgUnitId) : undefined,
        query.status ? eq(trainingSessions.status, query.status as SessionRow['status']) : undefined,
      );
      const [{ total }] = await tx.select({ total: count() }).from(trainingSessions).where(where);
      const items = await tx
        .select({ ...sessionFields, course: { code: trainingCourses.code, name: trainingCourses.name } })
        .from(trainingSessions)
        .innerJoin(trainingCourses, eq(trainingCourses.id, trainingSessions.courseId))
        .where(where)
        .orderBy(desc(trainingSessions.startsAt))
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize);
      const mine = await this.mineOf(tx, auth, items.map((s) => s.id));
      return { items: items.map((s) => ({ ...s, me: mine.get(s.id) ?? null })), total };
    });
  }

  /** The caller's own place on each of these sessions, and their signature once given; none for one they are not on. */
  private async mineOf(tx: Transaction, auth: AuthContext, ids: string[]) {
    if (!ids.length) return new Map<string, { state: string; attendance: { signedAt: Date } | null }>();
    const rows = await tx
      .select({ sessionId: trainingSessionPeople.sessionId, state: trainingSessionPeople.state, signedAt: trainingAttendance.signedAt })
      .from(trainingSessionPeople)
      .leftJoin(trainingAttendance, and(eq(trainingAttendance.sessionId, trainingSessionPeople.sessionId), eq(trainingAttendance.userId, trainingSessionPeople.userId)))
      .where(and(inArray(trainingSessionPeople.sessionId, ids), eq(trainingSessionPeople.userId, auth.user.id)));
    return new Map(rows.map((r) => [r.sessionId, { state: r.state, attendance: r.signedAt && { signedAt: r.signedAt } }]));
  }

  get(auth: AuthContext, id: string) {
    return this.tenantDb.withTenant(auth.tenant.id, (tx) => this.view(tx, auth, id));
  }

  private async view(tx: Transaction, auth: AuthContext, id: string) {
    const [session] = await tx.select(sessionFields).from(trainingSessions).where(eq(trainingSessions.id, id));
    // Readers of training over its unit read it too, list and all, and do
    // nothing on it (quality review 5, T5): the External reviewer included.
    const reads = !!session && readsPeopleOf(auth, session.orgUnitId);
    if (!session || !(reads || (await this.sees(tx, auth, session)))) throw new NotFoundException();
    const trainerIds = await this.trainerIds(tx, id);
    const isTrainer = trainerIds.includes(auth.user.id);
    const manages = managesUnit(auth, session.orgUnitId);
    const [course] = await tx
      .select({ id: trainingCourses.id, code: trainingCourses.code, name: trainingCourseVersions.name, version: trainingCourseVersions.version, delivery: trainingCourses.delivery })
      .from(trainingCourses)
      .innerJoin(trainingCourseVersions, eq(trainingCourseVersions.id, session.versionId))
      .where(eq(trainingCourses.id, session.courseId));
    const trainers = await tx.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, trainerIds.length ? trainerIds : [randomUUID()]));
    const list = manages || isTrainer || reads ? await this.listOf(tx, id) : null;
    const [mine] = await tx
      .select({ state: trainingSessionPeople.state })
      .from(trainingSessionPeople)
      .where(and(eq(trainingSessionPeople.sessionId, id), eq(trainingSessionPeople.userId, auth.user.id)));
    const [myAttendance] = await tx
      .select({ id: trainingAttendance.id, how: trainingAttendance.how, signedAt: trainingAttendance.signedAt })
      .from(trainingAttendance)
      .where(and(eq(trainingAttendance.sessionId, id), eq(trainingAttendance.userId, auth.user.id)));
    const moves: string[] = [];
    if (manages && session.status === 'planned') moves.push('edit');
    if (manages && (session.status === 'planned' || session.status === 'signing')) moves.push('people', 'cancel');
    if (isTrainer && session.status === 'planned') moves.push('open_signing');
    if (isTrainer && session.status === 'signing') moves.push('qr', 'sign_for_attendee', 'strike', 'paper', 'states', 'sign_off');
    // A reader only (not managing it, training on it or on its list) reads.
    const readerOnly = reads && !manages && !isTrainer && !mine;
    if (!readerOnly && !isTrainer && session.status === 'signing' && !myAttendance && (mine || session.walkIns)) moves.push('sign');
    return {
      ...session,
      course,
      trainers,
      manages,
      isTrainer,
      me: mine ? { state: mine.state, attendance: myAttendance ?? null } : null,
      list,
      moves,
    };
  }

  /** The list, as a trainer and a manager see it. */
  private async listOf(tx: Transaction, id: string) {
    return tx
      .select({
        userId: trainingSessionPeople.userId,
        name: users.name,
        state: trainingSessionPeople.state,
        attendanceId: trainingAttendance.id,
        how: trainingAttendance.how,
        signedAt: trainingAttendance.signedAt,
        struck: sql<boolean>`exists (select from training_attendance_strikes x where x.attendance_id = ${trainingAttendance.id})`,
        // For the trainer and the managers who see the list (T6): the paper
        // sheet an attendance was entered from, and why one was struck.
        paperReference: trainingAttendance.paperReference,
        strikeReason: sql<string | null>`(select n.text from training_attendance_strikes x join training_notes n on n.id = x.note_id where x.attendance_id = ${trainingAttendance.id})`,
      })
      .from(trainingSessionPeople)
      .innerJoin(users, eq(users.id, trainingSessionPeople.userId))
      .leftJoin(trainingAttendance, and(eq(trainingAttendance.sessionId, trainingSessionPeople.sessionId), eq(trainingAttendance.userId, trainingSessionPeople.userId)))
      .where(eq(trainingSessionPeople.sessionId, id))
      .orderBy(asc(users.email));
  }

  private managedCondition(auth: AuthContext): SQL {
    const reach = auth.scope['training.manage'];
    if (reach === 'all') return sql`true`;
    if (!reach || reach.length === 0) return sql`false`;
    return sql`${trainingSessions.orgUnitId} in (${sql.join(reach.map((u) => sql`${u}::uuid`), sql`, `)})`;
  }

  /** Managers of its unit, its trainers and the people on its list see a session. */
  private async sees(tx: Transaction, auth: AuthContext, session: { id: string; orgUnitId: string | null }) {
    if (managesUnit(auth, session.orgUnitId)) return true;
    if ((await this.trainerIds(tx, session.id)).includes(auth.user.id)) return true;
    const [onList] = await tx
      .select({ id: trainingSessionPeople.id })
      .from(trainingSessionPeople)
      .where(and(eq(trainingSessionPeople.sessionId, session.id), eq(trainingSessionPeople.userId, auth.user.id)));
    return !!onList;
  }

  private async managed(tx: Transaction, auth: AuthContext, id: string) {
    const [session] = await tx.select(sessionFields).from(trainingSessions).where(eq(trainingSessions.id, id)).for('update');
    if (!session || !(await this.sees(tx, auth, session))) throw new NotFoundException();
    if (!managesUnit(auth, session.orgUnitId)) throw new ForbiddenException({ code: 'missing_permission', permission: 'training.manage' });
    return session;
  }

  private async asTrainer(tx: Transaction, auth: AuthContext, id: string, revision: number) {
    const [session] = await tx.select(sessionFields).from(trainingSessions).where(eq(trainingSessions.id, id)).for('update');
    if (!session || !(await this.sees(tx, auth, session))) throw new NotFoundException();
    if (!(await this.trainerIds(tx, id)).includes(auth.user.id)) throw new ForbiddenException({ code: 'not_a_trainer' });
    if (session.revision !== revision) throw new ConflictException({ code: 'stale_session' });
    return session;
  }

  private assertSigningTime(session: { startsAt: Date; endsAt: Date }) {
    const now = Date.now();
    if (now < +session.startsAt - SIGNING_OPENS_BEFORE_MS) throw new ConflictException({ code: 'too_early' });
    if (now > +session.endsAt + SIGNING_CLOSES_AFTER_MS) throw new ConflictException({ code: 'too_late' });
  }

  private async trainerIds(tx: Transaction, sessionId: string) {
    return (await tx.select({ userId: trainingSessionTrainers.userId }).from(trainingSessionTrainers).where(eq(trainingSessionTrainers.sessionId, sessionId))).map(
      (r) => r.userId,
    );
  }

  private async listSize(tx: Transaction, sessionId: string) {
    const [{ n }] = await tx.select({ n: count() }).from(trainingSessionPeople).where(eq(trainingSessionPeople.sessionId, sessionId));
    return n;
  }

  private async assertStaff(tx: Transaction, ids: string[], code: string) {
    const wanted = [...new Set(ids)];
    const found = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(inArray(users.id, wanted), eq(users.status, 'active'), eq(users.kind, 'staff')));
    if (found.length !== wanted.length) throw new BadRequestException({ code });
  }

  private async note(tx: Transaction, auth: AuthContext, kind: 'session_cancelled' | 'attendance_struck', text: string) {
    const [note] = await tx.insert(trainingNotes).values({ tenantId: auth.tenant.id, kind, text, writtenBy: auth.user.id }).returning({ id: trainingNotes.id });
    return note.id;
  }
}

/** A code of the current 30 seconds or the ones before, compared in constant time. */
function validCode(secret: string, sessionId: string, code: string) {
  if (!/^[0-9a-f]{16}$/.test(code)) return false;
  const window = Math.floor(Date.now() / QR_WINDOW_MS);
  const given = Buffer.from(code);
  return [window, window - 1].some((w) => timingSafeEqual(Buffer.from(checkInCode(secret, sessionId, w)), given));
}

/**
 * Whether an attendee's session record may be made now: the version's
 * quiz passed, if it has one; the online part done, for a blended course.
 */
export async function readyForRecord(tx: Transaction, userId: string, versionId: string) {
  const quizzed = await passedQuizOf(tx, versionId);
  if (quizzed && !quizzed.passed.has(userId)) return false;
  const [course] = await tx
    .select({ delivery: trainingCourses.delivery })
    .from(trainingCourseVersions)
    .innerJoin(trainingCourses, eq(trainingCourses.id, trainingCourseVersions.courseId))
    .where(eq(trainingCourseVersions.id, versionId));
  if (course?.delivery !== 'blended') return true;
  const [part] = await tx
    .select({ id: trainingOnlineParts.id })
    .from(trainingOnlineParts)
    .where(and(eq(trainingOnlineParts.userId, userId), eq(trainingOnlineParts.versionId, versionId)));
  return !!part;
}

/**
 * The records of held sessions of a version that a person attended
 * (signed or from paper, not struck, not "not yet"), that have none yet
 * and may have one now: after a quiz passed, or the online part of a
 * blended course done.
 */
export async function recordsWaiting(
  tx: Transaction,
  tenantId: string,
  timeZone: string,
  userId: string,
  courseId: string,
  versionId: string,
) {
  if (!(await readyForRecord(tx, userId, versionId))) return [];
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
        eq(trainingAttendance.userId, userId),
        eq(trainingSessions.versionId, versionId),
        eq(trainingSessions.status, 'held'),
        eq(trainingSessionPeople.state, 'attended'),
        sql`not exists (select from training_attendance_strikes x where x.attendance_id = ${trainingAttendance.id})`,
        sql`not exists (select from training_records r where r.session_id = ${trainingSessions.id} and r.user_id = ${userId}::uuid)`,
      ),
    )
    .orderBy(desc(trainingSessions.startsAt))
    .limit(1);
  const made: string[] = [];
  for (const w of waiting) {
    made.push(
      await makeSessionRecord(tx, tenantId, timeZone, {
        session: { id: w.sessionId, courseId, versionId, startsAt: w.startsAt },
        userId,
        attendanceSignatureId: w.attendanceSignatureId,
        sessionSignatureId: w.signatureId!,
        trainerId: w.signedOffBy!,
        actorId: userId,
      }),
    );
  }
  return made;
}

/**
 * The quiz of a version, if it has one, with the people who passed it.
 */
export async function passedQuizOf(tx: Transaction, versionId: string) {
  const [quiz] = await tx.select({ id: trainingQuizzes.id }).from(trainingQuizzes).where(eq(trainingQuizzes.versionId, versionId));
  if (!quiz) return null;
  const rows = await tx
    .selectDistinct({ userId: trainingQuizAttempts.userId })
    .from(trainingQuizAttempts)
    .where(and(eq(trainingQuizAttempts.quizId, quiz.id), eq(trainingQuizAttempts.passed, true)));
  return { id: quiz.id, passed: new Set(rows.map((r) => r.userId)) };
}

/**
 * Makes the training record of one attendee of a held session (how
 * `session`): their attendance signature (none from paper) and the
 * trainer's sign-off, dated the session's day, expiring with the course's
 * renewal period; and completes their open assignment of the course.
 */
export async function makeSessionRecord(
  tx: Transaction,
  tenantId: string,
  timeZone: string,
  input: {
    session: { id: string; courseId: string; versionId: string; startsAt: Date };
    userId: string;
    attendanceSignatureId: string | null;
    sessionSignatureId: string;
    trainerId: string;
    actorId: string;
  },
) {
  const [course] = await tx
    .select({ id: trainingCourses.id, code: trainingCourses.code, renewalMonths: trainingCourses.renewalMonths, version: trainingCourseVersions.version, versionHash: trainingCourseVersions.contentHash })
    .from(trainingCourses)
    .innerJoin(trainingCourseVersions, eq(trainingCourseVersions.id, input.session.versionId))
    .where(eq(trainingCourses.id, input.session.courseId));
  const day = dayOf(input.session.startsAt, timeZone);
  const [onlinePart] = await tx
    .select({ signatureId: trainingOnlineParts.signatureId })
    .from(trainingOnlineParts)
    .where(and(eq(trainingOnlineParts.userId, input.userId), eq(trainingOnlineParts.versionId, input.session.versionId)));
  const recordId = randomUUID();
  const certificateNumber = await nextReference(tx, tenantId, 'CRT', Number(day.slice(0, 4)));
  const expiresOn = course.renewalMonths ? addMonths(day, course.renewalMonths) : null;
  const content = recordContent({
    id: recordId,
    userId: input.userId,
    courseId: course.id,
    code: course.code,
    versionId: input.session.versionId,
    version: course.version,
    versionHash: course.versionHash!,
    how: 'session',
    completedOn: day,
    expiresOn,
    certificateNumber,
  });
  await tx.insert(trainingRecords).values({
    id: recordId,
    tenantId,
    userId: input.userId,
    courseId: course.id,
    versionId: input.session.versionId,
    how: 'session',
    completedOn: day,
    expiresOn,
    certificateNumber,
    signatureId: input.attendanceSignatureId,
    recordedSignatureId: input.sessionSignatureId,
    recordedBy: input.trainerId,
    sessionId: input.session.id,
    contentHash: contentHash({
      ...content,
      sessionId: input.session.id,
      attendanceSignatureId: input.attendanceSignatureId,
      sessionSignatureId: input.sessionSignatureId,
      // A blended course's online part, by its signature (T8).
      ...(onlinePart && { onlinePartSignatureId: onlinePart.signatureId }),
    }),
  });
  const [open] = await tx
    .select({ id: trainingAssignments.id })
    .from(trainingAssignments)
    .where(and(eq(trainingAssignments.userId, input.userId), eq(trainingAssignments.courseId, course.id), eq(trainingAssignments.status, 'open')))
    .for('update');
  if (open) {
    await tx
      .update(trainingAssignments)
      .set({ status: 'completed', completedAt: new Date(), recordId, revision: sql`${trainingAssignments.revision} + 1` })
      .where(eq(trainingAssignments.id, open.id));
    await tx.insert(trainingAssignmentEvents).values({ tenantId, assignmentId: open.id, kind: 'completed', toValue: recordId, actorId: input.actorId });
  }
  return recordId;
}
