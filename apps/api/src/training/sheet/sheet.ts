import { createHash } from 'node:crypto';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Transaction } from '../../database/client.js';
import { TenantDb } from '../../database/tenant-db.service.js';
import { escapeHtml } from '../../exports/html.js';
import { wordDay } from '../../i18n/dates.js';
import { directionOf, pickText, SUPPORTED_LOCALES, type Locale, type Localized } from '../../i18n/locales.js';
import { dayOf, momentIn } from '../../i18n/time-zones.js';
import type { AuthContext } from '../../identity/auth.service.js';
import { ProvisioningService } from '../../identity/provisioning.service.js';
import { csv, csvFileName } from '../../policies/csv.js';
import { PdfRenderer } from '../../policies/pdf/renderer.js';
import { readsPeopleOf } from '../visibility.js';

/** What an attendance sheet says, in one language (quality review 5, T5). Same keys in every language (sheet.spec.ts). */
export type SheetWording = {
  title: string;
  session: string;
  course: string;
  when: string;
  place: string;
  trainers: string;
  signedOff: string;
  /** `{name}`, `{time}`. */
  signedOffBy: string;
  listHash: string;
  attendees: string;
  struckTitle: string;
  headings: { person: string; employeeNumber: string; state: string; how: string; time: string; reference: string; reason: string; struckBy: string };
  states: { invited: string; attended: string; absent: string; excused: string; not_yet: string };
  hows: { own_device: string; shared_device: string; qr: string; paper: string };
  none: string;
  printedOn: string;
  pageOf: string;
};

const en: SheetWording = {
  title: 'Attendance sheet',
  session: 'Session',
  course: 'Course',
  when: 'When',
  place: 'Place',
  trainers: 'Trainers',
  signedOff: 'Trainer’s sign-off',
  signedOffBy: 'Signed off by {name} on {time}',
  listHash: 'List fingerprint (SHA-256)',
  attendees: 'The list',
  struckTitle: 'Struck entries',
  headings: { person: 'Person', employeeNumber: 'Employee number', state: 'Outcome', how: 'How', time: 'Time', reference: 'Signature reference', reason: 'Reason', struckBy: 'Struck by' },
  states: { invited: 'Did not sign', attended: 'Attended', absent: 'Absent', excused: 'Excused', not_yet: 'Not yet competent' },
  hows: { own_device: 'Signed on their own device', shared_device: 'Signed on the shared device', qr: 'Signed with the session code', paper: 'Recorded from paper (sheet {sheet})' },
  none: 'None.',
  printedOn: 'Printed on {date}.',
  pageOf: 'Page {page} of {pages}',
};

const ar: SheetWording = {
  title: 'كشف الحضور',
  session: 'الجلسة',
  course: 'الدورة',
  when: 'الموعد',
  place: 'المكان',
  trainers: 'المدرّبون',
  signedOff: 'اعتماد المدرّب',
  signedOffBy: 'اعتمده {name} في {time}',
  listHash: 'بصمة الكشف (SHA-256)',
  attendees: 'الكشف',
  struckTitle: 'الإدخالات المشطوبة',
  headings: { person: 'الشخص', employeeNumber: 'الرقم الوظيفي', state: 'النتيجة', how: 'الطريقة', time: 'الوقت', reference: 'مرجع التوقيع', reason: 'السبب', struckBy: 'شطبه' },
  states: { invited: 'لم يوقّع', attended: 'حضر', absent: 'غائب', excused: 'معذور', not_yet: 'لم يبلغ الكفاءة بعد' },
  hows: { own_device: 'وقّع على جهازه', shared_device: 'وقّع على الجهاز المشترك', qr: 'وقّع برمز الجلسة', paper: 'سُجّل من الورق (الورقة {sheet})' },
  none: 'لا يوجد.',
  printedOn: 'طُبع في {date}.',
  pageOf: 'الصفحة {page} من {pages}',
};

const fr: SheetWording = {
  title: 'Feuille d’émargement',
  session: 'Session',
  course: 'Formation',
  when: 'Date',
  place: 'Lieu',
  trainers: 'Formateurs',
  signedOff: 'Validation du formateur',
  signedOffBy: 'Validée par {name} le {time}',
  listHash: 'Empreinte de la liste (SHA-256)',
  attendees: 'La liste',
  struckTitle: 'Entrées barrées',
  headings: { person: 'Personne', employeeNumber: 'Matricule', state: 'Résultat', how: 'Mode', time: 'Heure', reference: 'Référence de la signature', reason: 'Motif', struckBy: 'Barrée par' },
  states: { invited: 'N’a pas signé', attended: 'Présent', absent: 'Absent', excused: 'Excusé', not_yet: 'Pas encore compétent' },
  hows: { own_device: 'Signé sur son appareil', shared_device: 'Signé sur l’appareil partagé', qr: 'Signé avec le code de la session', paper: 'Enregistré depuis la feuille papier ({sheet})' },
  none: 'Aucune.',
  printedOn: 'Imprimée le {date}.',
  pageOf: 'Page {page} sur {pages}',
};

export const SHEET_WORDING: Record<Locale, SheetWording> = { en, ar, fr };

const fill = (t: string, v: Record<string, string>) => t.replace(/\{([a-zA-Z]+)\}/g, (all, k: string) => v[k] ?? all);
const FONT = `"Trustline Document", "DejaVu Sans", "Noto Sans", "Noto Naskh Arabic", sans-serif`;
const cssString = (text: string) => `"${text.replace(/[\\"]/g, (c) => `\\${c}`).replace(/[\n\r\f]/g, ' ')}"`;

/**
 * A held session's attendance sheet as a PDF or CSV (quality review 5, T5):
 * each person on the list with how they signed, the time and the signature
 * reference, a paper row read as "Recorded from paper (sheet X)" and never
 * as signed (decision 10); the trainer's sign-off (who, when, the list's
 * fingerprint); and the struck entries with their reasons. For the
 * session's trainers and for readers of training over its unit (the
 * External reviewer included, decision Q6); anyone else 404; a session
 * not held, 409 `not_held`. Audited (`training_attendance_exported`).
 */
@Injectable()
export class AttendanceSheets {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly provisioning: ProvisioningService,
    private readonly renderer: PdfRenderer,
  ) {}

  private async sheetIn(tx: Transaction, auth: AuthContext, sessionId: string) {
    const { rows: found } = await tx.execute<{
      id: string; course_id: string; reference: string; org_unit_id: string | null; status: string; starts_at: Date; ends_at: Date; place: Localized;
      code: string; name: Localized; version: number; signed_off_at: Date | null; signed_off_by: string | null; signed_off_name: Localized | null;
      list_hash: string | null; signature_id: string | null; trainer: boolean;
    }>(sql`
      select s.id, s.course_id, s.reference, s.org_unit_id, s.status::text as status, s.starts_at, s.ends_at, s.place, c.code, v.name, v.version,
        s.signed_off_at, s.signed_off_by, u.name as signed_off_name, s.list_hash, s.signature_id,
        exists (select from training_session_trainers t where t.session_id = s.id and t.user_id = ${auth.user.id}) as trainer
      from training_sessions s
      join training_courses c on c.id = s.course_id
      join training_course_versions v on v.id = s.version_id
      left join users u on u.id = s.signed_off_by
      where s.id = ${sessionId}`);
    const s = found[0];
    if (!s || (!s.trainer && !readsPeopleOf(auth, s.org_unit_id))) throw new NotFoundException();
    if (s.status !== 'held') throw new ConflictException({ code: 'not_held' });
    const { rows: trainers } = await tx.execute<{ name: Localized }>(sql`
      select u.name from training_session_trainers t join users u on u.id = t.user_id where t.session_id = ${sessionId} order by u.id`);
    const { rows: list } = await tx.execute<{
      user_id: string; name: Localized; employee_number: string | null; state: string;
      how: string | null; signed_at: Date | null; signature_id: string | null; paper_reference: string | null;
    }>(sql`
      select p.user_id, u.name, u.employee_number, p.state::text as state,
        a.how::text as how, a.signed_at, a.signature_id, a.paper_reference
      from training_session_people p
      join users u on u.id = p.user_id
      left join lateral (
        select x.* from training_attendance x
        where x.session_id = p.session_id and x.user_id = p.user_id
          and not exists (select from training_attendance_strikes k where k.attendance_id = x.id)
        order by x.signed_at desc limit 1
      ) a on true
      where p.session_id = ${sessionId}
      order by u.employee_number nulls last, u.id`);
    const { rows: struck } = await tx.execute<{
      name: Localized; employee_number: string | null; how: string; signed_at: Date; signature_id: string | null; paper_reference: string | null;
      struck_at: Date; reason: string; struck_by: Localized | null;
    }>(sql`
      select u.name, u.employee_number, a.how::text as how, a.signed_at, a.signature_id, a.paper_reference, k.struck_at, n.text as reason, b.name as struck_by
      from training_attendance a
      join training_attendance_strikes k on k.attendance_id = a.id
      join training_notes n on n.id = k.note_id
      join users u on u.id = a.user_id
      left join users b on b.id = k.struck_by
      where a.session_id = ${sessionId}
      order by k.struck_at`);
    return {
      session: {
        id: s.id,
        reference: s.reference,
        course: { id: s.course_id, code: s.code, name: s.name, version: s.version },
        startsAt: new Date(s.starts_at).toISOString(),
        endsAt: new Date(s.ends_at).toISOString(),
        place: s.place,
        trainers: trainers.map((t) => t.name),
      },
      signOff: { by: s.signed_off_name, at: s.signed_off_at ? new Date(s.signed_off_at).toISOString() : null, listHash: s.list_hash, signatureId: s.signature_id },
      rows: list.map((p) => ({
        name: p.name,
        employeeNumber: p.employee_number,
        state: p.state,
        // `paper`: recorded by the trainer from the paper sheet, never signed by the person.
        how: p.how,
        at: p.signed_at ? new Date(p.signed_at).toISOString() : null,
        signatureId: p.signature_id,
        paperReference: p.paper_reference,
      })),
      struck: struck.map((k) => ({
        name: k.name,
        employeeNumber: k.employee_number,
        how: k.how,
        at: new Date(k.signed_at).toISOString(),
        signatureId: k.signature_id,
        paperReference: k.paper_reference,
        struckAt: new Date(k.struck_at).toISOString(),
        reason: k.reason,
        struckBy: k.struck_by,
      })),
    };
  }

  /** The sheet as data, for the screen. */
  get(auth: AuthContext, sessionId: string) {
    return this.tenantDb.withTenant(auth.tenant.id, (tx) => this.sheetIn(tx, auth, sessionId));
  }

  /** The sheet as CSV or PDF, in one of the client's languages. Audited. */
  export(auth: AuthContext, sessionId: string, input: { format: 'csv' | 'pdf'; locale?: Locale }, ip: string | null) {
    const locale = input.locale ?? (auth.tenant.defaultLocale as Locale);
    if (!auth.tenant.locales.includes(locale) || !(SUPPORTED_LOCALES as readonly string[]).includes(locale)) {
      throw new BadRequestException({ code: 'language_mismatch', field: 'locale' });
    }
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const sheet = await this.sheetIn(tx, auth, sessionId);
      const zone = auth.tenant.timeZone;
      const today = dayOf(new Date(), zone);
      const w = SHEET_WORDING[locale];
      const pick = (v: Localized | null) => (v ? pickText(v, locale, auth.tenant.defaultLocale) : '');
      const how = (h: string | null, sheetRef: string | null) =>
        !h ? '' : h === 'paper' ? fill(w.hows.paper, { sheet: sheetRef ?? '' }) : w.hows[h as Exclude<keyof SheetWording['hows'], 'paper'>];
      const time = (t: string | null) => (t ? momentIn(new Date(t), zone) : '');
      const h = w.headings;
      const listRows = sheet.rows.map((r) => [
        pick(r.name),
        r.employeeNumber ?? '',
        w.states[r.state as keyof SheetWording['states']] ?? r.state,
        how(r.how, r.paperReference),
        time(r.at),
        r.signatureId ?? '',
      ]);
      const struckRows = sheet.struck.map((k) => [pick(k.name), k.employeeNumber ?? '', how(k.how, k.paperReference), time(k.at), k.signatureId ?? '', k.reason, `${pick(k.struckBy)} · ${time(k.struckAt)}`]);
      let body: Buffer | string;
      let pages: number | null = null;
      if (input.format === 'csv') {
        // One file: the list, then the struck entries, each row saying which.
        body = csv(
          [w.session, h.person, h.employeeNumber, h.state, h.how, h.time, h.reference, h.reason, h.struckBy],
          [
            ...listRows.map((r) => [sheet.session.reference, ...r, '', '']),
            ...struckRows.map(([name, num, hw, tm, ref, reason, by]) => [sheet.session.reference, name, num, w.struckTitle, hw, tm, ref, reason, by]),
          ],
        );
      } else {
        const e = escapeHtml;
        const dir = directionOf(locale);
        const start = dir === 'rtl' ? 'right' : 'left';
        const end = dir === 'rtl' ? 'left' : 'right';
        const table = (heads: string[], rows: string[][]) =>
          rows.length === 0
            ? `<p>${e(w.none)}</p>`
            : `<table><thead><tr>${heads.map((x) => `<th scope="col">${e(x)}</th>`).join('')}</tr></thead><tbody>${rows
                .map((r) => `<tr>${r.map((x) => `<td>${e(x)}</td>`).join('')}</tr>`)
                .join('')}</tbody></table>`;
        const box = `font-family: ${FONT}; font-size: 8pt; color: #000; direction: ${dir};`;
        const pageOf = w.pageOf
          .split(/(\{page\}|\{pages\})/)
          .filter((p) => p !== '')
          .map((p) => (p === '{page}' ? 'counter(page)' : p === '{pages}' ? 'counter(pages)' : cssString(p)))
          .join(' ');
        const html = [
          '<!doctype html>',
          `<html lang="${locale}" dir="${dir}"><head><meta charset="utf-8">`,
          `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data:">`,
          `<title>${e(`${w.title} · ${sheet.session.reference}`)}</title><style>`,
          this.renderer.fontFaces,
          `@page { size: A4 landscape; margin: 16mm 12mm 18mm;
  @top-${start} { content: ${cssString(`${pickText(auth.tenant.name as Localized, locale, auth.tenant.defaultLocale)} · ${w.title} · ${sheet.session.reference}`)}; ${box} text-align: start; }
  @bottom-${start} { content: ${cssString(fill(w.printedOn, { date: wordDay(today, locale) }))}; ${box} text-align: start; vertical-align: top; }
  @bottom-${end} { content: ${pageOf}; ${box} text-align: ${end}; vertical-align: top; white-space: nowrap; } }`,
          `body { font-family: ${FONT}; font-size: 9pt; color: #000; margin: 0; } h1 { font-size: 15pt; margin: 0 0 3mm; } h2 { font-size: 11pt; margin: 5mm 0 2mm; }
table { border-collapse: collapse; width: 100%; } th, td { text-align: start; vertical-align: top; padding: 0.8mm 1.5mm; border-block-end: 0.2mm solid #999; }
thead th { border-block-end: 0.4mm solid #000; } tr { break-inside: avoid; } .who { width: auto; } .who th { white-space: nowrap; padding-inline-end: 4mm; }
.hash { font-family: "DejaVu Sans Mono", monospace; direction: ltr; unicode-bidi: isolate; overflow-wrap: anywhere; }`,
          '</style></head><body>',
          `<h1>${e(w.title)}</h1>`,
          `<table class="who">${[
            [w.session, sheet.session.reference],
            [w.course, `${sheet.session.course.code} · ${pick(sheet.session.course.name)} · v${sheet.session.course.version}`],
            [w.when, `${momentIn(new Date(sheet.session.startsAt), zone)} – ${momentIn(new Date(sheet.session.endsAt), zone)}`],
            [w.place, pick(sheet.session.place)],
            [w.trainers, sheet.session.trainers.map((t) => pick(t)).join(', ')],
            [w.signedOff, sheet.signOff.at ? fill(w.signedOffBy, { name: pick(sheet.signOff.by), time: time(sheet.signOff.at) }) : ''],
          ]
            .map(([k, v]) => `<tr><th scope="row">${e(k)}</th><td>${e(v)}</td></tr>`)
            .join('')}<tr><th scope="row">${e(w.listHash)}</th><td class="hash">${e(sheet.signOff.listHash ?? '')}</td></tr></table>`,
          `<h2>${e(w.attendees)}</h2>`,
          table([h.person, h.employeeNumber, h.state, h.how, h.time, h.reference], listRows),
          `<h2>${e(w.struckTitle)}</h2>`,
          table([h.person, h.employeeNumber, h.how, h.time, h.reference, h.reason, h.struckBy], struckRows),
          '</body></html>',
          '',
        ].join('\n');
        const pdf = await this.renderer.render(html, auth.tenant);
        pages = (pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) ?? []).length;
        body = pdf;
      }
      const sha256 = createHash('sha256').update(body).digest('hex');
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'training_attendance_exported', 'training_course', sheet.session.course.id, {
        trainingSessionId: sessionId,
        reference: sheet.session.reference,
        format: input.format,
        locale,
        ...(pages !== null && { pages }),
        sha256,
      }, ip);
      return {
        body,
        sha256,
        contentType: input.format === 'csv' ? 'text/csv; charset=utf-8' : 'application/pdf',
        fileName: input.format === 'csv' ? csvFileName(`attendance-${sheet.session.reference}`, today) : `attendance-${sheet.session.reference}-${today}.pdf`,
      };
    });
  }
}
