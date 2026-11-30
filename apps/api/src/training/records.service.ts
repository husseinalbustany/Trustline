import { createHash, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { contentHash, SignatureService } from '../approvals/signatures.js';
import type { Transaction } from '../database/client.js';
import { pgErrorCode } from '../database/errors.js';
import {
  trainingAssignmentEvents,
  trainingAssignments,
  trainingCourses,
  trainingCourseVersions,
  trainingNotes,
  trainingOnlineParts,
  trainingRecords,
  trainingRecordVoids,
  users,
} from '../database/schema.js';
import { TenantDb } from '../database/tenant-db.service.js';
import { AuthService, type AuthContext } from '../identity/auth.service.js';
import { ProvisioningService } from '../identity/provisioning.service.js';
import { nextReference } from '../incidents/reference.js';
import { CSV_IMPORT_ROWS, readCsv } from '../policies/csv.js';
import { addMonths, dayOf } from '../i18n/time-zones.js';
import { quizStanding } from './quizzes.service.js';
import { recordsWaiting } from './sessions.service.js';
import { recordCounts } from './records.js';
import { managesCourse, managesUnit, readsPeopleOf } from './visibility.js';

/** Training done elsewhere is recorded back to this many years. */
const EXTERNAL_YEARS_BACK = 10;

const recordFields = {
  id: trainingRecords.id,
  userId: trainingRecords.userId,
  courseId: trainingRecords.courseId,
  versionId: trainingRecords.versionId,
  how: trainingRecords.how,
  completedOn: trainingRecords.completedOn,
  expiresOn: trainingRecords.expiresOn,
  certificateNumber: trainingRecords.certificateNumber,
  signatureId: trainingRecords.signatureId,
  recordedSignatureId: trainingRecords.recordedSignatureId,
  recordedBy: trainingRecords.recordedBy,
  externalIssuer: trainingRecords.externalIssuer,
  externalNumber: trainingRecords.externalNumber,
  contentHash: trainingRecords.contentHash,
  createdAt: trainingRecords.createdAt,
};

/** What a training record's signature covers (docs/specs/training.md, "Training records"). */
export function recordContent(r: {
  id: string;
  userId: string;
  courseId: string;
  code: string;
  versionId: string;
  version: number;
  versionHash: string;
  how: string;
  completedOn: string;
  expiresOn: string | null;
  certificateNumber: string;
  externalIssuer?: string | null;
  externalNumber?: string | null;
}) {
  return {
    recordId: r.id,
    userId: r.userId,
    courseId: r.courseId,
    code: r.code,
    versionId: r.versionId,
    version: r.version,
    versionHash: r.versionHash,
    how: r.how,
    completedOn: r.completedOn,
    expiresOn: r.expiresOn,
    certificateNumber: r.certificateNumber,
    externalIssuer: r.externalIssuer ?? null,
    externalNumber: r.externalNumber ?? null,
  };
}

/**
 * Training records (docs/specs/training.md, "Training records", step 4):
 * the proof that a person completed a course version. Made when a person
 * completes an online course and signs (password or signing PIN), or when
 * a manager records training done elsewhere and signs that they saw the
 * proof. Each completes the person's open assignment of the course.
 * Never changed or deleted: one made in error is voided, with a reason
 * and a signature, by a manager of the course who is not its person, and
 * the assignment it completed is open again.
 */
@Injectable()
export class TrainingRecordsService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly provisioning: ProvisioningService,
    private readonly auth: AuthService,
    private readonly signatures: SignatureService,
  ) {}

  /**
   * The caller completes an online (or blended) course asked of them, and
   * signs "I completed it and understood it". 409 `nothing_to_complete`
   * without an open assignment of it; 400 `not_online` for a course taught
   * in sessions.
   */
  async completeOnline(auth: AuthContext, courseId: string, password: string, ip: string | null) {
    await this.tenantDb.withTenant(auth.tenant.id, (tx) => this.onlineFor(tx, auth, courseId, false));
    await this.auth.confirmPassword(auth, password, 'training_completion', ip);
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const { course, version, assignment } = await this.onlineFor(tx, auth, courseId, true);
      if (course.delivery === 'blended') return this.onlinePart(tx, auth, course, version);
      const today = dayOf(new Date(), auth.tenant.timeZone);
      const record = await this.write(tx, auth, {
        userId: auth.user.id,
        course,
        version,
        how: 'online',
        completedOn: today,
        expiresOn: course.renewalMonths ? addMonths(today, course.renewalMonths) : null,
        meaning: 'training_completed',
      });
      await this.complete(tx, auth, assignment.id, record.id);
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'training_completed', 'training_record', record.id, {
        courseId: course.id,
        version: version.version,
        signatureId: record.signatureId,
        certificateNumber: record.certificateNumber,
        expiresOn: record.expiresOn,
      });
      return record;
    });
  }

  /**
   * The online part of a blended course (quality review 5, T8): signed,
   * and kept; it completes nothing by itself. The session's record, made
   * once both are done, is the training record and names it. If the
   * person attended a held session already, its record is made now.
   */
  private async onlinePart(
    tx: Transaction,
    auth: AuthContext,
    course: { id: string; code: string },
    version: { id: string; version: number; contentHash: string | null },
  ) {
    const partId = randomUUID();
    const signature = await this.signatures.sign(tx, auth.tenant.id, {
      userId: auth.user.id,
      meaning: 'training_completed',
      subjectType: 'training_online_part',
      subjectId: partId,
      content: { partId, userId: auth.user.id, courseId: course.id, code: course.code, versionId: version.id, version: version.version, versionHash: version.contentHash, part: 'online' },
    });
    const [part] = await tx
      .insert(trainingOnlineParts)
      .values({ id: partId, tenantId: auth.tenant.id, userId: auth.user.id, courseId: course.id, versionId: version.id, signatureId: signature.id })
      .onConflictDoNothing()
      .returning({ id: trainingOnlineParts.id, completedAt: trainingOnlineParts.completedAt });
    if (!part) throw new ConflictException({ code: 'already_completed' });
    const records = await recordsWaiting(tx, auth.tenant.id, auth.tenant.timeZone, auth.user.id, course.id, version.id);
    await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'training_online_part_completed', 'training_course', course.id, {
      version: version.version,
      signatureId: signature.id,
      records: records.length,
    });
    return { onlinePart: { id: part.id, completedAt: part.completedAt, signatureId: signature.id }, records };
  }

  private async onlineFor(tx: Transaction, auth: AuthContext, courseId: string, lock: boolean) {
    const [course] = await tx
      .select({ id: trainingCourses.id, code: trainingCourses.code, delivery: trainingCourses.delivery, renewalMonths: trainingCourses.renewalMonths, active: trainingCourses.active })
      .from(trainingCourses)
      .where(eq(trainingCourses.id, courseId));
    const version = course ? await this.published(tx, course.id) : null;
    if (!course || !course.active || !version) throw new NotFoundException();
    if (course.delivery !== 'online' && course.delivery !== 'blended') throw new BadRequestException({ code: 'not_online' });
    const query = tx
      .select({ id: trainingAssignments.id })
      .from(trainingAssignments)
      .where(and(eq(trainingAssignments.userId, auth.user.id), eq(trainingAssignments.courseId, courseId), eq(trainingAssignments.status, 'open')));
    const [assignment] = lock ? await query.for('update') : await query;
    if (!assignment) throw new ConflictException({ code: 'nothing_to_complete' });
    // With a quiz, passed first (docs/specs/training.md, "Online courses").
    if (!(await quizStanding(tx, auth.user.id, version.id)).passed) throw new ConflictException({ code: 'quiz_not_passed' });
    return { course, version, assignment };
  }

  /**
   * A manager (`training.manage` over the person's unit) records training
   * done elsewhere, signing that they saw the proof: the issuer, its
   * number, the day, and its expiry (else the course's renewal period).
   * Never for themselves (403 `same_person`).
   */
  async recordExternal(
    auth: AuthContext,
    input: { userId: string; courseId: string; completedOn: string; expiresOn?: string | null; issuer: string; number: string; password: string },
    ip: string | null,
  ) {
    const check = async (tx: Transaction) => {
      if (input.userId === auth.user.id) throw new ForbiddenException({ code: 'same_person' });
      const [person] = await tx
        .select({ id: users.id, orgUnitId: users.orgUnitId })
        .from(users)
        .where(and(eq(users.id, input.userId), eq(users.status, 'active'), eq(users.kind, 'staff')));
      if (!person || !managesUnit(auth, person.orgUnitId)) throw new BadRequestException({ code: 'unknown_person' });
      const [course] = await tx
        .select({ id: trainingCourses.id, code: trainingCourses.code, renewalMonths: trainingCourses.renewalMonths, active: trainingCourses.active })
        .from(trainingCourses)
        .where(eq(trainingCourses.id, input.courseId));
      if (!course) throw new BadRequestException({ code: 'unknown_course' });
      const version = await this.published(tx, course.id);
      if (!course.active || !version) throw new ConflictException({ code: 'course_not_published' });
      const today = dayOf(new Date(), auth.tenant.timeZone);
      if (input.completedOn > today) throw new BadRequestException({ code: 'completed_in_future' });
      // No earlier than ten years ago (security review 25, M3).
      if (input.completedOn < addMonths(today, -12 * EXTERNAL_YEARS_BACK)) throw new BadRequestException({ code: 'completed_too_early' });
      const longest = course.renewalMonths ? addMonths(input.completedOn, course.renewalMonths) : null;
      const expiresOn = input.expiresOn !== undefined ? input.expiresOn : longest;
      if (expiresOn !== null && expiresOn < input.completedOn) throw new BadRequestException({ code: 'expires_before_completed' });
      // A course that is renewed: an expiry, and no later than its period.
      if (longest !== null && (expiresOn === null || expiresOn > longest)) throw new BadRequestException({ code: 'expiry_beyond_renewal' });
      return { course, version, expiresOn };
    };
    await this.tenantDb.withTenant(auth.tenant.id, check);
    await this.auth.confirmPassword(auth, input.password, 'training_record', ip);
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const { course, version, expiresOn } = await check(tx);
      const record = await this.write(tx, auth, {
        userId: input.userId,
        course,
        version,
        how: 'external',
        completedOn: input.completedOn,
        expiresOn,
        meaning: 'training_recorded',
        externalIssuer: input.issuer,
        externalNumber: input.number,
      });
      const [open] = await tx
        .select({ id: trainingAssignments.id })
        .from(trainingAssignments)
        .where(and(eq(trainingAssignments.userId, input.userId), eq(trainingAssignments.courseId, course.id), eq(trainingAssignments.status, 'open')))
        .for('update');
      // Only a record that counts today completes what is asked.
      const counts = expiresOn === null || expiresOn >= dayOf(new Date(), auth.tenant.timeZone);
      if (open && counts) await this.complete(tx, auth, open.id, record.id);
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'training_recorded_external', 'training_record', record.id, {
        courseId: course.id,
        userId: input.userId,
        version: version.version,
        signatureId: record.recordedSignatureId,
        certificateNumber: record.certificateNumber,
        completedOn: input.completedOn,
        expiresOn,
      });
      return record;
    });
  }

  /**
   * Checks a CSV of past training records (quality review 5, T9; spec step
   * 8) as it would be imported, writing nothing: each row with the person
   * and the course found, and its problems. The import needs the
   * `listHash` this answers, so a file is always checked first.
   */
  async checkImport(auth: AuthContext, csvText: string) {
    const result = await this.tenantDb.withTenant(auth.tenant.id, (tx) => this.importRows(tx, auth, csvText));
    return {
      ...result,
      rows: result.rows.map(({ course, ...r }) => ({ ...r, course: course && { id: course.id, code: course.code, name: course.name, version: course.version } })),
    };
  }

  /**
   * Imports past training records from a CSV, all or none, under one
   * password re-entry: each record marked `imported`, signed by the
   * importer ("I saw the proof"), audited with its batch and the list's
   * fingerprint. 400 `import_has_problems` with the rows while any row has
   * a problem; 409 `list_changed` when the file, or what it finds, is not
   * what was checked. A record that counts today completes the person's
   * open assignment of the course.
   */
  async importPast(auth: AuthContext, input: { csv: string; listHash: string; password: string }, ip: string | null) {
    const checked = async (tx: Transaction) => {
      const result = await this.importRows(tx, auth, input.csv);
      if (result.problems > 0) throw new BadRequestException({ code: 'import_has_problems', rows: result.rows.filter((r) => r.problems.length > 0) });
      if (result.listHash !== input.listHash) throw new ConflictException({ code: 'list_changed' });
      return result;
    };
    await this.tenantDb.withTenant(auth.tenant.id, checked);
    await this.auth.confirmPassword(auth, input.password, 'training_record', ip);
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const { rows, listHash } = await checked(tx);
      const batchId = randomUUID();
      const today = dayOf(new Date(), auth.tenant.timeZone);
      const written: { line: number; id: string; userId: string; courseId: string; completedOn: string; counts: boolean; certificateNumber: string }[] = [];
      for (const [position, row] of rows.entries()) {
        const person = row.person!;
        const course = row.course!;
        const record = await this.write(tx, auth, {
          userId: person.id,
          course: { id: course.id, code: course.code },
          version: { id: course.versionId, version: course.version, contentHash: course.versionHash },
          how: 'imported',
          completedOn: row.completedOn,
          expiresOn: row.expiresOn,
          meaning: 'training_recorded',
          externalNumber: row.reference ?? undefined,
        });
        await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'training_record_imported', 'training_record', record.id, {
          batchId,
          listHash,
          position: position + 1,
          userId: person.id,
          courseId: course.id,
          version: course.version,
          signatureId: record.recordedSignatureId,
          certificateNumber: record.certificateNumber,
          completedOn: row.completedOn,
          expiresOn: row.expiresOn,
          ...(row.reference && { reference: row.reference }),
        });
        written.push({ line: row.line, id: record.id, userId: person.id, courseId: course.id, completedOn: row.completedOn, counts: row.expiresOn === null || row.expiresOn >= today, certificateNumber: record.certificateNumber });
      }
      // The latest record of each person and course that counts today
      // completes what is asked of them.
      const latest = new Map<string, (typeof written)[number]>();
      for (const w of written.filter((x) => x.counts)) {
        const key = `${w.userId} ${w.courseId}`;
        const kept = latest.get(key);
        if (!kept || w.completedOn > kept.completedOn) latest.set(key, w);
      }
      let completed = 0;
      for (const w of latest.values()) {
        const [open] = await tx
          .select({ id: trainingAssignments.id })
          .from(trainingAssignments)
          .where(and(eq(trainingAssignments.userId, w.userId), eq(trainingAssignments.courseId, w.courseId), eq(trainingAssignments.status, 'open')))
          .for('update');
        if (open) {
          await this.complete(tx, auth, open.id, w.id);
          completed++;
        }
      }
      return { batchId, listHash, imported: written.length, assignmentsCompleted: completed, records: written.map((w) => ({ line: w.line, id: w.id, certificateNumber: w.certificateNumber })) };
    });
  }

  /** The rows of an import of past records, each checked, and the list's fingerprint. */
  private async importRows(tx: Transaction, auth: AuthContext, csvText: string) {
    const table = readCsv(csvText);
    const want = ['employee_number', 'course_code', 'completed_on', 'expires_on', 'reference'];
    if (!table) throw new BadRequestException({ code: 'not_csv' });
    const at = want.map((h) => table.headings.indexOf(h));
    if (at.slice(0, 3).some((i) => i < 0) || table.headings.some((h) => !want.includes(h))) {
      throw new BadRequestException({ code: 'csv_headings', expected: want });
    }
    if (table.rows.length === 0) throw new BadRequestException({ code: 'csv_empty' });
    if (table.rows.length > CSV_IMPORT_ROWS) throw new BadRequestException({ code: 'csv_too_long', limit: CSV_IMPORT_ROWS });
    const cell = (cells: string[], k: number) => (at[k] >= 0 ? (cells[at[k]] ?? '') : '');
    const parsed = table.rows.map(({ line, cells }) => ({
      line,
      employeeNumber: cell(cells, 0),
      courseCode: cell(cells, 1),
      completedOn: cell(cells, 2),
      expiresOn: cell(cells, 3) || null,
      reference: cell(cells, 4) || null,
    }));
    const numbers = [...new Set(parsed.map((r) => r.employeeNumber).filter(Boolean))];
    const codes = [...new Set(parsed.map((r) => r.courseCode).filter(Boolean))];
    const people = numbers.length
      ? await tx
          .select({ id: users.id, name: users.name, employeeNumber: users.employeeNumber })
          .from(users)
          .where(and(inArray(users.employeeNumber, numbers), eq(users.status, 'active'), eq(users.kind, 'staff')))
      : [];
    const courses = codes.length
      ? await tx
          .select({
            id: trainingCourses.id,
            code: trainingCourses.code,
            active: trainingCourses.active,
            renewalMonths: trainingCourses.renewalMonths,
            versionId: trainingCourseVersions.id,
            version: trainingCourseVersions.version,
            versionHash: trainingCourseVersions.contentHash,
            name: trainingCourseVersions.name,
          })
          .from(trainingCourses)
          .leftJoin(trainingCourseVersions, and(eq(trainingCourseVersions.courseId, trainingCourses.id), eq(trainingCourseVersions.status, 'published')))
          .where(inArray(trainingCourses.code, codes))
      : [];
    const today = dayOf(new Date(), auth.tenant.timeZone);
    const earliest = addMonths(today, -12 * EXTERNAL_YEARS_BACK);
    const isDay = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d);
    const seen = new Set<string>();
    const rows = [];
    for (const r of parsed) {
      const problems: string[] = [];
      const found = people.filter((p) => p.employeeNumber === r.employeeNumber);
      if (found.length !== 1) problems.push(found.length > 1 ? 'ambiguous_person' : 'unknown_person');
      const course = courses.find((c) => c.code === r.courseCode);
      if (!course) problems.push('unknown_course');
      else if (!course.active || !course.versionId) problems.push('course_not_published');
      let expiresOn = r.expiresOn;
      if (!isDay(r.completedOn)) problems.push('bad_completed_on');
      else {
        if (r.completedOn > today) problems.push('completed_in_future');
        if (r.completedOn < earliest) problems.push('completed_too_early');
        const longest = course?.renewalMonths ? addMonths(r.completedOn, course.renewalMonths) : null;
        if (expiresOn !== null && !isDay(expiresOn)) problems.push('bad_expires_on');
        else {
          if (expiresOn === null) expiresOn = longest;
          if (expiresOn !== null && expiresOn < r.completedOn) problems.push('expires_before_completed');
          if (longest !== null && (expiresOn === null || expiresOn > longest)) problems.push('expiry_beyond_renewal');
        }
      }
      if (r.reference && r.reference.length > 100) problems.push('reference_too_long');
      const person = found.length === 1 ? found[0] : null;
      if (person && course && problems.length === 0) {
        const key = `${person.id} ${course.id} ${r.completedOn}`;
        if (seen.has(key)) problems.push('duplicate_row');
        seen.add(key);
        const { rows: held } = await tx.execute(sql`
          select from training_records r where r.user_id = ${person.id} and r.course_id = ${course.id} and r.completed_on = ${r.completedOn}::date
            and not exists (select from training_record_voids x where x.record_id = r.id) limit 1`);
        if (held.length > 0) problems.push('already_recorded');
      }
      rows.push({
        line: r.line,
        employeeNumber: r.employeeNumber,
        courseCode: r.courseCode,
        completedOn: r.completedOn,
        expiresOn,
        reference: r.reference,
        person: person ? { id: person.id, name: person.name } : null,
        course: course?.versionId ? { id: course.id, code: course.code, name: course.name!, versionId: course.versionId, version: course.version!, versionHash: course.versionHash } : null,
        problems,
      });
    }
    const listHash = createHash('sha256')
      .update(JSON.stringify(rows.map((r) => [r.person?.id ?? null, r.course?.id ?? null, r.course?.versionId ?? null, r.completedOn, r.expiresOn, r.reference])))
      .digest('hex');
    return {
      rows,
      total: rows.length,
      problems: rows.filter((r) => r.problems.length > 0).length,
      listHash,
    };
  }

  /**
   * Voids a record made in error, with a reason and the manager's
   * signature: a manager of its course, never its person (403
   * `same_person`); once (409 `already_voided`). The assignment it
   * completed is open again.
   */
  async void(auth: AuthContext, id: string, input: { reason: string; password: string }, ip: string | null) {
    await this.tenantDb.withTenant(auth.tenant.id, (tx) => this.voidable(tx, auth, id));
    await this.auth.confirmPassword(auth, input.password, 'training_record', ip);
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const record = await this.voidable(tx, auth, id);
      const [note] = await tx
        .insert(trainingNotes)
        .values({ tenantId: auth.tenant.id, kind: 'voided', text: input.reason, writtenBy: auth.user.id })
        .returning({ id: trainingNotes.id });
      const signature = await this.signatures.sign(tx, auth.tenant.id, {
        userId: auth.user.id,
        meaning: 'training_record_voided',
        subjectType: 'training_record',
        subjectId: id,
        content: { recordId: id, contentHash: record.contentHash, voided: true, noteId: note.id },
      });
      await tx
        .insert(trainingRecordVoids)
        .values({ tenantId: auth.tenant.id, recordId: id, noteId: note.id, voidedBy: auth.user.id, signatureId: signature.id })
        .catch((error: unknown) => {
          if (pgErrorCode(error) === '23505') throw new ConflictException({ code: 'already_voided' });
          throw error;
        });
      // Not when the course is asked again already: that one stands (L1).
      const [already] = await tx
        .select({ id: trainingAssignments.id })
        .from(trainingAssignments)
        .where(and(eq(trainingAssignments.userId, record.userId), eq(trainingAssignments.courseId, record.courseId), eq(trainingAssignments.status, 'open')));
      const [closed] = already
        ? []
        : await tx
        .update(trainingAssignments)
        .set({ status: 'open', completedAt: null, recordId: null, revision: sql`${trainingAssignments.revision} + 1` })
        .where(and(eq(trainingAssignments.recordId, id), eq(trainingAssignments.status, 'completed')))
        .returning({ id: trainingAssignments.id });
      if (closed) {
        await tx.insert(trainingAssignmentEvents).values({ tenantId: auth.tenant.id, assignmentId: closed.id, kind: 'reopened', noteId: note.id, actorId: auth.user.id });
      }
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'training_record_voided', 'training_record', id, {
        courseId: record.courseId,
        noteId: note.id,
        signatureId: signature.id,
        reopened: !!closed,
      });
      return this.one(tx, auth, id);
    });
  }

  private async voidable(tx: Transaction, auth: AuthContext, id: string) {
    const [record] = await tx
      .select({ ...recordFields, ownerId: trainingCourses.ownerId, ownerUnitId: trainingCourses.ownerUnitId, personUnitId: users.orgUnitId })
      .from(trainingRecords)
      .innerJoin(trainingCourses, eq(trainingCourses.id, trainingRecords.courseId))
      .innerJoin(users, eq(users.id, trainingRecords.userId))
      .where(eq(trainingRecords.id, id));
    if (!record || (record.userId !== auth.user.id && !readsPeopleOf(auth, record.personUnitId) && !managesCourse(auth, record))) {
      throw new NotFoundException();
    }
    if (record.userId !== auth.user.id && !readsPeopleOf(auth, record.personUnitId)) throw new NotFoundException();
    // A manager of the course, and of the person's unit (L2).
    if (!managesCourse(auth, record) || !managesUnit(auth, record.personUnitId)) {
      throw new ForbiddenException({ code: 'missing_permission', permission: 'training.manage' });
    }
    if (record.userId === auth.user.id) throw new ForbiddenException({ code: 'same_person' });
    // Not locked (a void is written once, never updated): two at once are
    // kept apart by its unique key.
    const [voided] = await tx.select({ id: trainingRecordVoids.id }).from(trainingRecordVoids).where(eq(trainingRecordVoids.recordId, id));
    if (voided) throw new ConflictException({ code: 'already_voided' });
    return record;
  }

  /** A record, for its person and the readers of their training. */
  get(auth: AuthContext, id: string) {
    return this.tenantDb.withTenant(auth.tenant.id, (tx) => this.one(tx, auth, id));
  }

  /** A person's records, newest first: for the person and the readers of their training. */
  async ofPerson(auth: AuthContext, userId: string) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const [person] = await tx.select({ id: users.id, orgUnitId: users.orgUnitId }).from(users).where(eq(users.id, userId));
      if (!person || (userId !== auth.user.id && !readsPeopleOf(auth, person.orgUnitId))) throw new NotFoundException();
      return { items: await this.rows(tx, auth, { userId }) };
    });
  }

  /** A record in the caller's transaction, as `get` reads it (404 to anyone else). */
  readIn(tx: Transaction, auth: AuthContext, id: string) {
    return this.one(tx, auth, id);
  }

  private async one(tx: Transaction, auth: AuthContext, id: string) {
    const [row] = await this.rows(tx, auth, { id });
    if (!row) throw new NotFoundException();
    const [person] = await tx.select({ orgUnitId: users.orgUnitId }).from(users).where(eq(users.id, row.userId));
    if (row.userId !== auth.user.id && !readsPeopleOf(auth, person?.orgUnitId ?? null)) throw new NotFoundException();
    return row;
  }

  private async rows(tx: Transaction, auth: AuthContext, by: { id?: string; userId?: string }) {
    const today = dayOf(new Date(), auth.tenant.timeZone);
    const r = alias(trainingRecords, 'r');
    return tx
      .select({
        id: r.id,
        userId: r.userId,
        courseId: r.courseId,
        versionId: r.versionId,
        how: r.how,
        completedOn: r.completedOn,
        expiresOn: r.expiresOn,
        certificateNumber: r.certificateNumber,
        signatureId: r.signatureId,
        recordedSignatureId: r.recordedSignatureId,
        recordedBy: r.recordedBy,
        externalIssuer: r.externalIssuer,
        externalNumber: r.externalNumber,
        contentHash: r.contentHash,
        createdAt: r.createdAt,
        course: { code: trainingCourses.code, name: trainingCourseVersions.name },
        version: trainingCourseVersions.version,
        voided: sql<boolean>`exists (select from training_record_voids x where x.record_id = r.id)`,
        counts: sql<boolean>`${recordCounts(today)}`,
        sessionId: r.sessionId,
        // Of a version before one published with "retraining needed"
        // (quality review 5, T14).
        superseded: sql<boolean>`exists (
          select from training_course_versions later, training_course_versions own
          where own.id = r.version_id and later.course_id = r.course_id
            and later.version > own.version and later.retraining_needed and later.published_at is not null)`,
      })
      .from(r)
      .innerJoin(trainingCourses, eq(trainingCourses.id, r.courseId))
      .innerJoin(trainingCourseVersions, eq(trainingCourseVersions.id, r.versionId))
      .where(and(by.id ? eq(r.id, by.id) : undefined, by.userId ? eq(r.userId, by.userId) : undefined))
      .orderBy(desc(r.completedOn), desc(r.createdAt));
  }

  private async published(tx: Transaction, courseId: string) {
    const [version] = await tx
      .select({ id: trainingCourseVersions.id, version: trainingCourseVersions.version, contentHash: trainingCourseVersions.contentHash })
      .from(trainingCourseVersions)
      .where(and(eq(trainingCourseVersions.courseId, courseId), eq(trainingCourseVersions.status, 'published')));
    return version ?? null;
  }

  /** Writes a record and its signature, in the caller's transaction. */
  private async write(
    tx: Transaction,
    auth: AuthContext,
    input: {
      userId: string;
      course: { id: string; code: string };
      version: { id: string; version: number; contentHash: string | null };
      how: 'online' | 'external' | 'imported';
      completedOn: string;
      expiresOn: string | null;
      meaning: 'training_completed' | 'training_recorded';
      externalIssuer?: string;
      externalNumber?: string;
    },
  ) {
    const id = randomUUID();
    const certificateNumber = await nextReference(tx, auth.tenant.id, 'CRT', Number(input.completedOn.slice(0, 4)));
    const content = recordContent({
      id,
      userId: input.userId,
      courseId: input.course.id,
      code: input.course.code,
      versionId: input.version.id,
      version: input.version.version,
      versionHash: input.version.contentHash!,
      how: input.how,
      completedOn: input.completedOn,
      expiresOn: input.expiresOn,
      certificateNumber,
      externalIssuer: input.externalIssuer,
      externalNumber: input.externalNumber,
    });
    const signature = await this.signatures.sign(tx, auth.tenant.id, {
      userId: auth.user.id,
      meaning: input.meaning,
      subjectType: 'training_record',
      subjectId: id,
      content,
    });
    const [record] = await tx
      .insert(trainingRecords)
      .values({
        id,
        tenantId: auth.tenant.id,
        userId: input.userId,
        courseId: input.course.id,
        versionId: input.version.id,
        how: input.how,
        completedOn: input.completedOn,
        expiresOn: input.expiresOn,
        certificateNumber,
        signatureId: input.how === 'online' ? signature.id : null,
        recordedSignatureId: input.how === 'online' ? null : signature.id,
        recordedBy: input.how === 'online' ? null : auth.user.id,
        externalIssuer: input.externalIssuer ?? null,
        externalNumber: input.externalNumber ?? null,
        contentHash: contentHash(content),
      })
      .returning(recordFields);
    return record;
  }

  private async complete(tx: Transaction, auth: AuthContext, assignmentId: string, recordId: string) {
    await tx
      .update(trainingAssignments)
      .set({ status: 'completed', completedAt: new Date(), recordId, revision: sql`${trainingAssignments.revision} + 1` })
      .where(eq(trainingAssignments.id, assignmentId));
    await tx.insert(trainingAssignmentEvents).values({ tenantId: auth.tenant.id, assignmentId, kind: 'completed', toValue: recordId, actorId: auth.user.id });
  }
}
