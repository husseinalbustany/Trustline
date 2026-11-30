import { escapeHtml } from '../../exports/html.js';
import { wordDay } from '../../i18n/dates.js';
import { directionOf, pickText, type Locale, type Localized } from '../../i18n/locales.js';
import { dayOf, momentIn } from '../../i18n/time-zones.js';
import type { Cell } from '../../policies/csv.js';
import type { TrainingFile } from './file.service.js';

/** What a training file says, in one language (training.md; quality review 5, T2). Same keys in every language (file.spec.ts). */
export type FileWording = {
  title: string;
  person: string;
  employeeNumber: string;
  unit: string;
  jobRoles: string;
  asOf: string;
  none: string;
  sections: { assignments: string; records: string; quizzes: string; attendance: string };
  headings: { section: string; date: string; code: string; course: string; outcome: string; details: string; reference: string };
  states: { due: string; overdue: string; completed: string; withdrawn: string };
  dueOn: string;
  record: { valid: string; expired: string; voided: string; until: string; noExpiry: string; version: string };
  hows: { online: string; session: string; external: string; imported: string };
  quiz: { passed: string; notPassed: string; notSubmitted: string; attempt: string };
  attendance: { own_device: string; shared_device: string; qr: string; paper: string; struck: string };
  printedOn: string;
  pageOf: string;
};

const en: FileWording = {
  title: 'Training file',
  person: 'Person',
  employeeNumber: 'Employee number',
  unit: 'Unit',
  jobRoles: 'Job roles',
  asOf: 'As at {time}',
  none: 'None.',
  sections: { assignments: 'Training asked of them', records: 'Training records', quizzes: 'Quiz results', attendance: 'Sessions attended' },
  headings: { section: 'Section', date: 'Date', code: 'Course code', course: 'Course', outcome: 'Outcome', details: 'Details', reference: 'Reference' },
  states: { due: 'Due', overdue: 'Overdue', completed: 'Completed', withdrawn: 'Withdrawn' },
  dueOn: 'Due on {date}',
  record: { valid: 'Valid', expired: 'Expired', voided: 'Voided', until: 'Valid until {date}', noExpiry: 'Does not expire', version: 'Version {version}' },
  hows: { online: 'Online course', session: 'Training session', external: 'Training done elsewhere', imported: 'Record imported into Trustline' },
  quiz: { passed: 'Passed, {score}%', notPassed: 'Not passed, {score}%', notSubmitted: 'Not submitted', attempt: 'Attempt {attempt}' },
  attendance: {
    own_device: 'Signed on their own device',
    shared_device: 'Signed on the shared device',
    qr: 'Signed with the session code',
    paper: 'Recorded from paper (sheet {sheet})',
    struck: 'Struck: {reason}',
  },
  printedOn: 'Printed on {date}.',
  pageOf: 'Page {page} of {pages}',
};

const ar: FileWording = {
  title: 'الملف التدريبي',
  person: 'الشخص',
  employeeNumber: 'الرقم الوظيفي',
  unit: 'الوحدة',
  jobRoles: 'المسميات الوظيفية',
  asOf: 'حتى {time}',
  none: 'لا يوجد.',
  sections: { assignments: 'التدريب المطلوب منه', records: 'سجلات التدريب', quizzes: 'نتائج الاختبارات', attendance: 'الجلسات التي حضرها' },
  headings: { section: 'القسم', date: 'التاريخ', code: 'رمز الدورة', course: 'الدورة', outcome: 'النتيجة', details: 'التفاصيل', reference: 'المرجع' },
  states: { due: 'مستحق', overdue: 'متأخر', completed: 'مُتمّ', withdrawn: 'مسحوب' },
  dueOn: 'مستحق في {date}',
  record: { valid: 'ساري', expired: 'منتهي الصلاحية', voided: 'مُلغى', until: 'صالح حتى {date}', noExpiry: 'لا تنتهي صلاحيته', version: 'الإصدار {version}' },
  hows: { online: 'دورة إلكترونية', session: 'جلسة تدريبية', external: 'تدريب خارج المنشأة', imported: 'سجل مستورد إلى Trustline' },
  quiz: { passed: 'ناجح، {score}%', notPassed: 'غير ناجح، {score}%', notSubmitted: 'لم يُسلَّم', attempt: 'المحاولة {attempt}' },
  attendance: {
    own_device: 'وقّع على جهازه',
    shared_device: 'وقّع على الجهاز المشترك',
    qr: 'وقّع برمز الجلسة',
    paper: 'سُجّل من الورق (الورقة {sheet})',
    struck: 'شُطب: {reason}',
  },
  printedOn: 'طُبع في {date}.',
  pageOf: 'الصفحة {page} من {pages}',
};

const fr: FileWording = {
  title: 'Dossier de formation',
  person: 'Personne',
  employeeNumber: 'Matricule',
  unit: 'Unité',
  jobRoles: 'Fonctions',
  asOf: 'Au {time}',
  none: 'Aucun.',
  sections: { assignments: 'Formations demandées', records: 'Formations enregistrées', quizzes: 'Résultats des quiz', attendance: 'Sessions suivies' },
  headings: { section: 'Rubrique', date: 'Date', code: 'Code de la formation', course: 'Formation', outcome: 'Résultat', details: 'Détails', reference: 'Référence' },
  states: { due: 'À faire', overdue: 'En retard', completed: 'Terminée', withdrawn: 'Retirée' },
  dueOn: 'À faire avant le {date}',
  record: { valid: 'Valable', expired: 'Expirée', voided: 'Annulée', until: 'Valable jusqu’au {date}', noExpiry: 'Sans date d’expiration', version: 'Version {version}' },
  hows: { online: 'Formation en ligne', session: 'Session de formation', external: 'Formation suivie à l’extérieur', imported: 'Enregistrement importé dans Trustline' },
  quiz: { passed: 'Réussi, {score} %', notPassed: 'Non réussi, {score} %', notSubmitted: 'Non remis', attempt: 'Tentative {attempt}' },
  attendance: {
    own_device: 'Signé sur son appareil',
    shared_device: 'Signé sur l’appareil partagé',
    qr: 'Signé avec le code de la session',
    paper: 'Enregistré depuis la feuille papier ({sheet})',
    struck: 'Barré : {reason}',
  },
  printedOn: 'Imprimé le {date}.',
  pageOf: 'Page {page} sur {pages}',
};

export const FILE_WORDING: Record<Locale, FileWording> = { en, ar, fr };

const fill = (t: string, v: Record<string, string>) => t.replace(/\{([a-zA-Z]+)\}/g, (all, k: string) => v[k] ?? all);

/** The file's rows, in one language: one row per item, each section newest first. */
function rowsOf(file: TrainingFile, locale: Locale, defaultLocale: string, zone: string) {
  const w = FILE_WORDING[locale];
  const pick = (v: Localized) => pickText(v, locale, defaultLocale);
  const day = (d: string) => wordDay(d.length > 10 ? dayOf(new Date(d), zone) : d, locale);
  const out: { section: keyof FileWording['sections']; date: string; code: string; course: string; outcome: string; details: string; reference: string }[] = [];
  for (const a of file.assignments) {
    out.push({ section: 'assignments', date: day(a.assignedAt), code: a.course.code, course: pick(a.course.name), outcome: w.states[a.state as keyof FileWording['states']], details: fill(w.dueOn, { date: day(a.dueOn) }), reference: '' });
  }
  for (const r of file.records) {
    out.push({
      section: 'records',
      date: day(r.completedOn),
      code: r.course.code,
      course: pick(r.course.name),
      outcome: r.voided ? w.record.voided : r.expired ? w.record.expired : w.record.valid,
      details: [w.hows[r.how as keyof FileWording['hows']], fill(w.record.version, { version: String(r.version) }), r.expiresOn ? fill(w.record.until, { date: day(r.expiresOn) }) : w.record.noExpiry, r.externalIssuer ?? ''].filter(Boolean).join(' · '),
      reference: r.certificateNumber,
    });
  }
  for (const q of file.quizzes) {
    out.push({
      section: 'quizzes',
      date: day(q.submittedAt ?? q.startedAt),
      code: q.course.code,
      course: pick(q.course.name),
      outcome: q.submittedAt === null || q.score === null ? w.quiz.notSubmitted : fill(q.passed ? w.quiz.passed : w.quiz.notPassed, { score: String(q.score) }),
      details: fill(w.quiz.attempt, { attempt: String(q.attempt) }),
      reference: '',
    });
  }
  for (const t of file.attendance) {
    const how = t.how === 'paper' ? fill(w.attendance.paper, { sheet: t.paperReference ?? '' }) : w.attendance[t.how as Exclude<keyof FileWording['attendance'], 'paper' | 'struck'>];
    out.push({
      section: 'attendance',
      date: day(t.session.startsAt),
      code: t.course.code,
      course: pick(t.course.name),
      outcome: t.struck ? fill(w.attendance.struck, { reason: t.struck.reason ?? '' }) : how,
      details: t.struck ? how : momentIn(new Date(t.at), zone),
      reference: t.session.reference,
    });
  }
  return out;
}

/** The CSV of a file: headings and rows in one language. */
export function fileCsvRows(file: TrainingFile, locale: Locale, defaultLocale: string, zone: string): { headings: string[]; rows: Cell[][] } {
  const w = FILE_WORDING[locale];
  const h = w.headings;
  return {
    headings: [w.person, w.employeeNumber, h.section, h.date, h.code, h.course, h.outcome, h.details, h.reference],
    rows: rowsOf(file, locale, defaultLocale, zone).map((r) => [
      pickText(file.person.name, locale, defaultLocale),
      file.person.employeeNumber ?? '',
      w.sections[r.section],
      r.date,
      r.code,
      r.course,
      r.outcome,
      r.details,
      r.reference,
    ]),
  };
}

const FONT = `"Trustline Document", "DejaVu Sans", "Noto Sans", "Noto Naskh Arabic", sans-serif`;
const cssString = (text: string) => `"${text.replace(/[\\"]/g, (c) => `\\${c}`).replace(/[\n\r\f]/g, ' ')}"`;

/** The file as a page for the shared renderer: the person, then each section, its rows newest first. */
export function filePdfHtml(
  file: TrainingFile,
  o: { locale: Locale; defaultLocale: string; organization: Localized; zone: string; today: string; fontFaces: string },
) {
  const w = FILE_WORDING[o.locale];
  const e = escapeHtml;
  const dir = directionOf(o.locale);
  const start = dir === 'rtl' ? 'right' : 'left';
  const end = dir === 'rtl' ? 'left' : 'right';
  const pick = (v: Localized) => pickText(v, o.locale, o.defaultLocale);
  const rows = rowsOf(file, o.locale, o.defaultLocale, o.zone);
  const h = w.headings;
  const section = (s: keyof FileWording['sections']) => {
    const mine = rows.filter((r) => r.section === s);
    return `<h2>${e(w.sections[s])}</h2>${
      mine.length === 0
        ? `<p>${e(w.none)}</p>`
        : `<table><thead><tr>${[h.date, h.code, h.course, h.outcome, h.details, h.reference].map((x) => `<th scope="col">${e(x)}</th>`).join('')}</tr></thead><tbody>${mine
            .map((r) => `<tr>${[r.date, r.code, r.course, r.outcome, r.details, r.reference].map((x) => `<td>${e(x)}</td>`).join('')}</tr>`)
            .join('')}</tbody></table>`
    }`;
  };
  const box = `font-family: ${FONT}; font-size: 8pt; color: #000; direction: ${dir};`;
  const pageOf = w.pageOf
    .split(/(\{page\}|\{pages\})/)
    .filter((p) => p !== '')
    .map((p) => (p === '{page}' ? 'counter(page)' : p === '{pages}' ? 'counter(pages)' : cssString(p)))
    .join(' ');
  const name = pick(file.person.name);
  return [
    '<!doctype html>',
    `<html lang="${o.locale}" dir="${dir}">`,
    '<head><meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data:">`,
    `<title>${e(`${w.title} · ${name}`)}</title>`,
    '<style>',
    o.fontFaces,
    `@page { size: A4 landscape; margin: 16mm 12mm 18mm;
  @top-${start} { content: ${cssString(`${pick(o.organization)} · ${w.title} · ${name}`)}; ${box} text-align: start; }
  @bottom-${start} { content: ${cssString(fill(w.printedOn, { date: wordDay(o.today, o.locale) }))}; ${box} text-align: start; vertical-align: top; }
  @bottom-${end} { content: ${pageOf}; ${box} text-align: ${end}; vertical-align: top; white-space: nowrap; } }`,
    `body { font-family: ${FONT}; font-size: 9pt; color: #000; margin: 0; }
h1 { font-size: 15pt; margin: 0 0 3mm; } h2 { font-size: 11pt; margin: 5mm 0 2mm; break-after: avoid; }
table { border-collapse: collapse; width: 100%; } th, td { text-align: start; vertical-align: top; padding: 0.8mm 1.5mm; border-block-end: 0.2mm solid #999; }
thead th { border-block-end: 0.4mm solid #000; } tr { break-inside: avoid; } td:first-child, td:nth-child(2), td:last-child { white-space: nowrap; }
.who th { white-space: nowrap; padding-inline-end: 4mm; } .who { width: auto; margin-block-end: 3mm; }`,
    '</style></head><body>',
    `<h1>${e(w.title)}</h1>`,
    `<table class="who">${[
      [w.person, name],
      [w.employeeNumber, file.person.employeeNumber ?? ''],
      [w.unit, file.person.unitName ? pick(file.person.unitName) : ''],
      [w.jobRoles, file.person.jobRoles.map((j) => pick(j.name)).join(', ')],
      ['', fill(w.asOf, { time: momentIn(new Date(file.asOf), o.zone) })],
    ]
      .map(([k, v]) => `<tr><th scope="row">${e(k)}</th><td>${e(v)}</td></tr>`)
      .join('')}</table>`,
    section('assignments'),
    section('records'),
    section('quizzes'),
    section('attendance'),
    '</body></html>',
    '',
  ].join('\n');
}
