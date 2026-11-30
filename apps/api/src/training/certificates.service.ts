import { GoneException, Injectable, NotFoundException } from '@nestjs/common';
import { asc, eq, sql } from 'drizzle-orm';
import type { Transaction } from '../database/client.js';
import {
  trainingCourses,
  trainingCourseVersions,
  trainingRecords,
  trainingRecordVoids,
  trainingSessions,
  trainingSessionTrainers,
  users,
} from '../database/schema.js';
import { TenantDb } from '../database/tenant-db.service.js';
import type { AuthContext } from '../identity/auth.service.js';
import { dayOf } from '../i18n/time-zones.js';
import { readsPeopleOf } from './visibility.js';

/** How much of a record's hash a certificate prints. */
export const CERTIFICATE_HASH_CHARS = 16;

/**
 * What a certificate says (docs/specs/training.md, "Certificates"), from
 * one training record, for the server's PDF to lay out: nothing is stored,
 * and the same record always gives the same data. For the record's person
 * and the readers of their training (404 otherwise); a voided record has
 * no certificate (410 `voided`). The names are as they are now; the
 * course's name is the one published in the version completed.
 */
@Injectable()
export class TrainingCertificatesService {
  constructor(private readonly tenantDb: TenantDb) {}

  certificate(auth: AuthContext, recordId: string) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const row = await this.load(tx, auth, eq(trainingRecords.id, recordId));
      if (row.voided) throw new GoneException({ code: 'voided' });
      const today = dayOf(new Date(), auth.tenant.timeZone);
      const session = row.sessionId ? await this.sessionOf(tx, row.sessionId) : null;
      return {
        certificateNumber: row.certificateNumber,
        status: row.superseded
          ? ('superseded' as const)
          : row.expiresOn !== null && row.expiresOn < today
            ? ('expired' as const)
            : ('valid' as const),
        organization: { name: auth.tenant.name, locales: auth.tenant.locales, defaultLocale: auth.tenant.defaultLocale },
        person: { id: row.userId, name: row.personName, employeeNumber: row.employeeNumber },
        course: { id: row.courseId, code: row.code, name: row.courseName, version: row.version },
        how: row.how,
        completedOn: row.completedOn,
        expiresOn: row.expiresOn,
        session,
        external: row.how === 'external' ? { issuer: row.externalIssuer, number: row.externalNumber } : null,
        contentHash: row.contentHash,
        hashShort: row.contentHash.slice(0, CERTIFICATE_HASH_CHARS),
        // The page in Trustline its QR code opens, under `/<lang>`.
        verifyPath: `/training/certificates/${row.certificateNumber}`,
      };
    });
  }

  /**
   * A certificate checked by its number: whether it is genuine and still
   * valid, for the same readers. Unknown, or out of reach, alike (404).
   */
  verify(auth: AuthContext, number: string) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const row = await this.load(tx, auth, eq(trainingRecords.certificateNumber, number));
      const today = dayOf(new Date(), auth.tenant.timeZone);
      return {
        certificateNumber: row.certificateNumber,
        status: row.voided
          ? ('voided' as const)
          : row.superseded
            ? ('superseded' as const)
            : row.expiresOn !== null && row.expiresOn < today
              ? ('expired' as const)
              : ('valid' as const),
        person: { id: row.userId, name: row.personName },
        course: { code: row.code, name: row.courseName, version: row.version },
        completedOn: row.completedOn,
        expiresOn: row.expiresOn,
        recordId: row.id,
      };
    });
  }

  private async load(tx: Transaction, auth: AuthContext, where: ReturnType<typeof eq>) {
    const [row] = await tx
      .select({
        id: trainingRecords.id,
        userId: trainingRecords.userId,
        courseId: trainingRecords.courseId,
        how: trainingRecords.how,
        completedOn: trainingRecords.completedOn,
        expiresOn: trainingRecords.expiresOn,
        certificateNumber: trainingRecords.certificateNumber,
        externalIssuer: trainingRecords.externalIssuer,
        externalNumber: trainingRecords.externalNumber,
        sessionId: trainingRecords.sessionId,
        contentHash: trainingRecords.contentHash,
        code: trainingCourses.code,
        courseName: trainingCourseVersions.name,
        version: trainingCourseVersions.version,
        personName: users.name,
        employeeNumber: users.employeeNumber,
        personUnitId: users.orgUnitId,
        voided: sql<boolean>`exists (select from ${trainingRecordVoids} x where x.record_id = "training_records"."id")`,
        // Of a version before one published with "retraining needed" (T14).
        superseded: sql<boolean>`exists (
          select from training_course_versions later, training_course_versions own
          where own.id = "training_records"."version_id" and later.course_id = "training_records"."course_id"
            and later.version > own.version and later.retraining_needed and later.published_at is not null)`,
      })
      .from(trainingRecords)
      .innerJoin(trainingCourses, eq(trainingCourses.id, trainingRecords.courseId))
      .innerJoin(trainingCourseVersions, eq(trainingCourseVersions.id, trainingRecords.versionId))
      .innerJoin(users, eq(users.id, trainingRecords.userId))
      .where(where);
    if (!row || (row.userId !== auth.user.id && !readsPeopleOf(auth, row.personUnitId))) throw new NotFoundException();
    return row;
  }

  private async sessionOf(tx: Transaction, sessionId: string) {
    const [session] = await tx
      .select({ reference: trainingSessions.reference, startsAt: trainingSessions.startsAt, endsAt: trainingSessions.endsAt, place: trainingSessions.place })
      .from(trainingSessions)
      .where(eq(trainingSessions.id, sessionId));
    const trainers = await tx
      .select({ id: users.id, name: users.name })
      .from(trainingSessionTrainers)
      .innerJoin(users, eq(users.id, trainingSessionTrainers.userId))
      .where(eq(trainingSessionTrainers.sessionId, sessionId))
      .orderBy(asc(users.email));
    return session ? { ...session, trainers } : null;
  }
}
