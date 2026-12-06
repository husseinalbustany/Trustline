import { createHash } from 'node:crypto';
import { BadRequestException, GoneException, Injectable } from '@nestjs/common';
import { asc, eq } from 'drizzle-orm';
import { trainingSessionTrainers, users } from '../../database/schema.js';
import { TenantDb } from '../../database/tenant-db.service.js';
import { SUPPORTED_LOCALES, type Locale, type Localized } from '../../i18n/locales.js';
import { dayOf } from '../../i18n/time-zones.js';
import type { AuthContext } from '../../identity/auth.service.js';
import { ProvisioningService } from '../../identity/provisioning.service.js';
import { PdfRenderer } from '../../policies/pdf/renderer.js';
import { TrainingRecordsService } from '../records.service.js';
import { certificateHtml } from './certificate.js';

/**
 * A training record's certificate as a PDF (docs/specs/training.md,
 * "Certificates"), made on request by the shared renderer and never
 * stored: the same record always gives the same certificate, but for the
 * day it is printed. For the person and the readers of their training
 * (as the record: 404 to anyone else); 410 `voided` for a voided record.
 * Audited (`training_certificate_printed`).
 */
@Injectable()
export class TrainingCertificates {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly provisioning: ProvisioningService,
    private readonly records: TrainingRecordsService,
    private readonly renderer: PdfRenderer,
  ) {}

  /** The page's language, then a second side by side: each one of the client's, not the same twice. */
  private languages(auth: AuthContext, asked: { locale?: Locale; second?: Locale }): Locale[] {
    const ours = (l: string): l is Locale => auth.tenant.locales.includes(l) && (SUPPORTED_LOCALES as readonly string[]).includes(l);
    const main = asked.locale ?? auth.tenant.defaultLocale;
    if (!ours(main)) throw new BadRequestException({ code: 'language_mismatch', field: 'locale' });
    if (asked.second === undefined) return [main];
    if (!ours(asked.second) || asked.second === main) throw new BadRequestException({ code: 'language_mismatch', field: 'second' });
    return [main, asked.second];
  }

  async make(auth: AuthContext, recordId: string, asked: { locale?: Locale; second?: Locale }, ip: string | null) {
    const locales = this.languages(auth, asked);
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      // As the record is read: its person and the readers of their training.
      const record = await this.records.readIn(tx, auth, recordId);
      if (record.voided) throw new GoneException({ code: 'voided' });
      const [person] = await tx
        .select({ name: users.name, employeeNumber: users.employeeNumber })
        .from(users)
        .where(eq(users.id, record.userId));
      const today = dayOf(new Date(), auth.tenant.timeZone);
      const site = (process.env.WEB_BASE_URL?.trim() || 'http://localhost:3000').replace(/\/+$/, '');
      const html = certificateHtml({
        locales,
        defaultLocale: auth.tenant.defaultLocale,
        organization: auth.tenant.name as Localized,
        person: { name: person?.name ?? {}, employeeNumber: person?.employeeNumber ?? null },
        course: { name: record.course.name as Localized, code: record.course.code, version: record.version },
        how: record.how,
        external: { issuer: record.externalIssuer, number: record.externalNumber },
        completedOn: record.completedOn,
        expiresOn: record.expiresOn,
        expired: !!record.expiresOn && record.expiresOn < today,
        superseded: record.superseded,
        trainers: record.sessionId
          ? (
              await tx
                .select({ name: users.name })
                .from(trainingSessionTrainers)
                .innerJoin(users, eq(users.id, trainingSessionTrainers.userId))
                .where(eq(trainingSessionTrainers.sessionId, record.sessionId))
                .orderBy(asc(users.email))
            ).map((t) => t.name)
          : [],
        certificateNumber: record.certificateNumber,
        contentHash: record.contentHash,
        link: `${site}/${locales[0]}/training/certificates/${encodeURIComponent(record.certificateNumber)}`,
        today,
        fontFaces: this.renderer.fontFaces,
      });
      const pdf = await this.renderer.render(html, auth.tenant);
      const sha256 = createHash('sha256').update(pdf).digest('hex');
      const pages = (pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) ?? []).length;
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'training_certificate_printed', 'training_course', record.courseId, {
        recordId: record.id,
        certificateNumber: record.certificateNumber,
        languages: locales,
        pages,
        sha256,
      }, ip);
      return { pdf, sha256, fileName: `${record.certificateNumber}-${locales.join('-')}.pdf` };
    });
  }
}
