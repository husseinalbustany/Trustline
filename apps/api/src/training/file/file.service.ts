import { createHash } from 'node:crypto';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import type { Transaction } from '../../database/client.js';
import { users } from '../../database/schema.js';
import { TenantDb } from '../../database/tenant-db.service.js';
import { SUPPORTED_LOCALES, type Locale, type Localized } from '../../i18n/locales.js';
import { dayOf } from '../../i18n/time-zones.js';
import type { AuthContext } from '../../identity/auth.service.js';
import { ProvisioningService } from '../../identity/provisioning.service.js';
import { csv, csvFileName } from '../../policies/csv.js';
import { PdfRenderer } from '../../policies/pdf/renderer.js';
import { readsPeopleOf } from '../visibility.js';
import { fileCsvRows, filePdfHtml } from './render.js';

/**
 * A person's training file (quality review 5, T2): what was asked of them,
 * what they hold, their quiz results and the sessions they attended, each
 * newest first. For the person, and for anyone who reads their training
 * (`training.view` or `training.manage` over their unit), the External
 * reviewer included (decision 19). Anyone else: 404. Read on screen
 * without an entry; its CSV and PDF are audited (`training_file_exported`).
 */
@Injectable()
export class TrainingFiles {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly provisioning: ProvisioningService,
    private readonly renderer: PdfRenderer,
  ) {}

  get(auth: AuthContext, userId: string) {
    return this.tenantDb.withTenant(auth.tenant.id, (tx) => this.fileIn(tx, auth, userId));
  }

  /** The file as CSV or PDF, in one of the client's languages. Audited. */
  async export(auth: AuthContext, userId: string, input: { format: 'csv' | 'pdf'; locale?: Locale }, ip: string | null) {
    const locale = input.locale ?? (auth.tenant.defaultLocale as Locale);
    if (!auth.tenant.locales.includes(locale) || !(SUPPORTED_LOCALES as readonly string[]).includes(locale)) {
      throw new BadRequestException({ code: 'language_mismatch', field: 'locale' });
    }
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const file = await this.fileIn(tx, auth, userId);
      const today = dayOf(new Date(), auth.tenant.timeZone);
      let body: Buffer | string;
      let pages: number | null = null;
      if (input.format === 'csv') {
        const { headings, rows } = fileCsvRows(file, locale, auth.tenant.defaultLocale, auth.tenant.timeZone);
        body = csv(headings, rows);
      } else {
        const pdf = await this.renderer.render(
          filePdfHtml(file, { locale, defaultLocale: auth.tenant.defaultLocale, organization: auth.tenant.name as Localized, zone: auth.tenant.timeZone, today, fontFaces: this.renderer.fontFaces }),
          auth.tenant,
        );
        pages = (pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) ?? []).length;
        body = pdf;
      }
      const sha256 = createHash('sha256').update(body).digest('hex');
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'training_file_exported', 'user', userId, {
        format: input.format,
        locale,
        ...(pages !== null && { pages }),
        sha256,
      }, ip);
      const name = `training-file-${today}`;
      return {
        body,
        sha256,
        contentType: input.format === 'csv' ? 'text/csv; charset=utf-8' : 'application/pdf',
        fileName: input.format === 'csv' ? csvFileName('training-file', today) : `${name}.pdf`,
      };
    });
  }

  private async fileIn(tx: Transaction, auth: AuthContext, userId: string) {
    const [person] = await tx
      .select({ id: users.id, name: users.name, employeeNumber: users.employeeNumber, orgUnitId: users.orgUnitId, status: users.status })
      .from(users)
      .where(eq(users.id, userId));
    if (!person || (userId !== auth.user.id && !readsPeopleOf(auth, person.orgUnitId))) throw new NotFoundException();
    const today = dayOf(new Date(), auth.tenant.timeZone);
    const { rows: unit } = person.orgUnitId
      ? await tx.execute<{ name: Localized }>(sql`select name from org_units where id = ${person.orgUnitId}`)
      : { rows: [] as { name: Localized }[] };
    const { rows: roles } = await tx.execute<{ code: string; name: Localized }>(sql`
      select j.code, j.name from user_job_roles u join job_roles j on j.id = u.job_role_id
      where u.user_id = ${userId} and u.until_at is null order by j.code`);
    const { rows: assignments } = await tx.execute<{
      id: string; code: string; name: Localized; status: string; reasons: string[]; due_on: string; assigned_at: Date; completed_at: Date | null; withdrawn_at: Date | null;
    }>(sql`
      select a.id, c.code, c.name, a.status::text as status, a.reasons, a.due_on::text as due_on, a.assigned_at, a.completed_at, a.withdrawn_at
      from training_assignments a join training_courses c on c.id = a.course_id
      where a.user_id = ${userId} order by a.assigned_at desc, a.id`);
    const { rows: records } = await tx.execute<{
      id: string; code: string; name: Localized; version: number; how: string; completed_on: string; expires_on: string | null; certificate_number: string;
      external_issuer: string | null; voided: boolean; created_at: Date;
    }>(sql`
      select r.id, c.code, v.name, v.version, r.how::text as how, r.completed_on::text as completed_on, r.expires_on::text as expires_on,
        r.certificate_number, r.external_issuer, exists (select from training_record_voids x where x.record_id = r.id) as voided, r.created_at
      from training_records r join training_courses c on c.id = r.course_id join training_course_versions v on v.id = r.version_id
      where r.user_id = ${userId} order by r.completed_on desc, r.created_at desc`);
    const { rows: quizzes } = await tx.execute<{
      id: string; code: string; name: Localized; number: number; started_at: Date; submitted_at: Date | null; score: number | null; passed: boolean | null;
    }>(sql`
      select q.id, c.code, c.name, q.number, q.started_at, q.submitted_at, q.score, q.passed
      from training_quiz_attempts q join training_courses c on c.id = q.course_id
      where q.user_id = ${userId} order by q.started_at desc, q.id`);
    const { rows: attendance } = await tx.execute<{
      id: string; session_id: string; reference: string; code: string; name: Localized; starts_at: Date; how: string; signed_at: Date;
      paper_reference: string | null; signature_id: string | null; struck_at: Date | null; struck_reason: string | null;
    }>(sql`
      select t.id, s.id as session_id, s.reference, c.code, v.name, s.starts_at, t.how::text as how, t.signed_at, t.paper_reference, t.signature_id,
        k.struck_at, n.text as struck_reason
      from training_attendance t
      join training_sessions s on s.id = t.session_id
      join training_courses c on c.id = s.course_id
      join training_course_versions v on v.id = s.version_id
      left join training_attendance_strikes k on k.attendance_id = t.id
      left join training_notes n on n.id = k.note_id
      where t.user_id = ${userId} order by s.starts_at desc, t.signed_at desc`);
    const state = (a: (typeof assignments)[number]) =>
      a.status === 'completed' ? 'completed' : a.status === 'withdrawn' ? 'withdrawn' : a.due_on < today ? 'overdue' : 'due';
    return {
      person: { id: person.id, name: person.name, employeeNumber: person.employeeNumber, unitName: unit[0]?.name ?? null, active: person.status === 'active', jobRoles: roles },
      asOf: new Date().toISOString(),
      assignments: assignments.map((a) => ({
        id: a.id,
        course: { code: a.code, name: a.name },
        state: state(a),
        reasons: a.reasons,
        dueOn: a.due_on,
        assignedAt: new Date(a.assigned_at).toISOString(),
        completedAt: a.completed_at ? new Date(a.completed_at).toISOString() : null,
        withdrawnAt: a.withdrawn_at ? new Date(a.withdrawn_at).toISOString() : null,
      })),
      records: records.map((r) => ({
        id: r.id,
        course: { code: r.code, name: r.name },
        version: r.version,
        how: r.how,
        completedOn: r.completed_on,
        expiresOn: r.expires_on,
        expired: !!r.expires_on && r.expires_on < today,
        certificateNumber: r.certificate_number,
        externalIssuer: r.external_issuer,
        voided: r.voided,
      })),
      quizzes: quizzes.map((q) => ({
        id: q.id,
        course: { code: q.code, name: q.name },
        attempt: q.number,
        startedAt: new Date(q.started_at).toISOString(),
        submittedAt: q.submitted_at ? new Date(q.submitted_at).toISOString() : null,
        score: q.score,
        passed: q.passed,
      })),
      attendance: attendance.map((t) => ({
        id: t.id,
        session: { id: t.session_id, reference: t.reference, startsAt: new Date(t.starts_at).toISOString() },
        course: { code: t.code, name: t.name },
        // `paper`: recorded by the trainer from the paper sheet, never signed by the person (decision 10).
        how: t.how,
        at: new Date(t.signed_at).toISOString(),
        paperReference: t.paper_reference,
        signatureId: t.signature_id,
        struck: t.struck_at ? { at: new Date(t.struck_at).toISOString(), reason: t.struck_reason } : null,
      })),
    };
  }
}

export type TrainingFile = Awaited<ReturnType<TrainingFiles['get']>>;
