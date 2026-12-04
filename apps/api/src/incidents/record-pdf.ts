import { escapeHtml } from '../exports/html.js';
import { wordDay } from '../i18n/dates.js';
import { directionOf, pickText, type Locale, type Localized } from '../i18n/locales.js';
import { INFOSEC_TERMS } from '../i18n/infosec-terms.js';
import { profiled, type IndustryProfile, type ProfileOverrides } from '../i18n/profiles.js';
import { momentIn } from '../i18n/time-zones.js';
import { reportsWording } from '../reports/wording/index.js';
import { TRACKER_WORDS } from '../tracker/wording.js';

/** The words of an incident's record and of the incident list's CSV (quality review 8, should-fix 1). */
export type IncidentRecordWording = {
  title: string;
  reference: string;
  type: string;
  category: string;
  place: string;
  handledBy: string;
  occurred: string;
  reported: string;
  harm: string;
  sentinel: string;
  status: string;
  reporter: string;
  anonymous: string;
  notShown: string;
  assignedTo: string;
  triageDue: string;
  closeDue: string;
  closed: string;
  description: string;
  immediateAction: string;
  closureSummary: string;
  rejectionReason: string;
  timeline: string;
  when: string;
  by: string;
  event: string;
  theReporter: string;
  staff: string;
  internal: string;
  comments: string;
  noComments: string;
  actions: string;
  noActions: string;
  investigation: string;
  noInvestigation: string;
  risks: string;
  noRisks: string;
  owner: string;
  dueOn: string;
  band: string;
  yes: string;
  no: string;
  overdue: string;
  excerpt: string;
  statusChanged: string;
  statuses: Record<'new' | 'triaged' | 'in_progress' | 'awaiting_sign_off' | 'closed' | 'rejected' | 'duplicate', string>;
  events: Record<'reported' | 'triaged' | 'assigned' | 'status_changed' | 'commented' | 'reopened' | 'closed' | 'rejected' | 'sign_off_requested' | 'signed_off' | 'sent_back' | 'marked_duplicate' | 'duplicate_undone' | 'duplicate_joined' | 'duplicate_separated', string>;
  duplicateOf: string;
  alsoReportedAs: string;
  joinedBy: string;
  joinedAt: string;
  reason: string;
  investigationStatuses: Record<'open' | 'in_review' | 'approved' | 'cancelled', string>;
  printedBy: string;
  pageOf: string;
  /** External notifications (docs/specs/incident-notifications.md): `sent` has {time}, {method}. */
  notices: string;
  noNotices: string;
  recipient: string;
  due: string;
  noticeSent: string;
  noticeTheirs: string;
  noticePending: string;
  noticeNotRequired: string;
  recipientTypes: Record<'card_brand' | 'acquirer' | 'customer_bank' | 'regulator' | 'data_protection_authority' | 'other', string>;
  methods: Record<'email' | 'portal' | 'phone' | 'letter' | 'other', string>;
};

export const INCIDENT_RECORD_WORDING: Record<Locale, IncidentRecordWording> = {
  en: {
    title: 'Incident record',
    reference: 'Reference',
    type: 'Type',
    category: 'Category',
    place: 'Where it happened',
    handledBy: 'Handled by',
    occurred: 'Occurred',
    reported: 'Reported',
    harm: 'Harm level',
    sentinel: 'Sentinel event',
    status: 'Status',
    reporter: 'Reported by',
    anonymous: 'Anonymous',
    notShown: 'Not shown',
    assignedTo: 'Assigned to',
    triageDue: 'Triage due',
    closeDue: 'Closure due',
    closed: 'Closed',
    description: 'What happened',
    immediateAction: 'Immediate action',
    closureSummary: 'Closure summary',
    rejectionReason: 'Why it was not taken forward',
    timeline: 'Timeline',
    when: 'When',
    by: 'By',
    event: 'Step',
    theReporter: 'The reporter',
    staff: 'A member of staff',
    internal: 'Internal',
    comments: 'Comments',
    noComments: 'No comments.',
    actions: 'Actions',
    noActions: 'No actions.',
    investigation: 'Investigation',
    noInvestigation: 'No investigation.',
    risks: 'Linked risks',
    noRisks: 'No linked risk you can read.',
    owner: 'Owner',
    dueOn: 'Due date',
    band: 'Current rating',
    yes: 'Yes',
    no: 'No',
    overdue: 'Overdue',
    excerpt: 'Description (first words)',
    statusChanged: 'Status changed from “{from}” to “{to}”',
    statuses: { new: 'New', triaged: 'Triaged', in_progress: 'In progress', awaiting_sign_off: 'Awaiting sign-off', closed: 'Closed', rejected: 'Not taken forward', duplicate: 'Duplicate' },
    events: {
      reported: 'Reported',
      triaged: 'Triaged',
      assigned: 'Assigned',
      status_changed: 'Status changed',
      commented: 'Comment added',
      reopened: 'Reopened',
      closed: 'Closed',
      rejected: 'Not taken forward',
      sign_off_requested: 'Sign-off requested for closure',
      signed_off: 'Signed off and closed',
      sent_back: 'Sent back for more work',
      marked_duplicate: 'Marked as a duplicate',
      duplicate_undone: 'Duplicate marking undone',
      duplicate_joined: 'Report {reference} joined as a duplicate',
      duplicate_separated: 'Report {reference} separated again',
    },
    duplicateOf: 'Duplicate of',
    alsoReportedAs: 'Also reported as',
    joinedBy: 'Joined by',
    joinedAt: 'Joined on',
    reason: 'Reason',
    investigationStatuses: { open: 'Open', in_review: 'In review', approved: 'Approved', cancelled: 'Cancelled' },
    printedBy: 'Printed by {name} on {date}',
    pageOf: 'Page {page} of {pages}',
    notices: 'External notifications',
    noNotices: 'No external notification recorded.',
    recipient: 'Recipient',
    due: 'Due',
    noticeSent: 'Sent {time} by {method}',
    noticeTheirs: 'their reference {reference}',
    noticePending: 'Not sent yet',
    noticeNotRequired: 'Not required',
    recipientTypes: { card_brand: 'Card brand', acquirer: 'Acquirer', customer_bank: 'Customer bank', regulator: 'Regulator', data_protection_authority: 'Data protection authority', other: 'Other' },
    methods: { email: 'email', portal: 'portal', phone: 'phone', letter: 'letter', other: 'other means' },
  },
  ar: {
    title: 'سجل الحادث',
    reference: 'المرجع',
    type: 'النوع',
    category: 'الفئة',
    place: 'مكان الوقوع',
    handledBy: 'الجهة المتابِعة',
    occurred: 'تاريخ الوقوع',
    reported: 'تاريخ الإبلاغ',
    harm: 'مستوى الضرر',
    sentinel: 'حدث جسيم',
    status: 'الحالة',
    reporter: 'المبلِّغ',
    anonymous: 'دون ذكر الاسم',
    notShown: 'غير معروض',
    assignedTo: 'المكلَّف بالمتابعة',
    triageDue: 'موعد الفرز',
    closeDue: 'موعد الإغلاق',
    closed: 'تاريخ الإغلاق',
    description: 'ما حدث',
    immediateAction: 'الإجراء الفوري',
    closureSummary: 'ملخص الإغلاق',
    rejectionReason: 'سبب الاستبعاد',
    timeline: 'التسلسل الزمني',
    when: 'الوقت',
    by: 'بواسطة',
    event: 'الخطوة',
    theReporter: 'المبلِّغ',
    staff: 'أحد الموظفين',
    internal: 'داخلي',
    comments: 'التعليقات',
    noComments: 'لا تعليقات.',
    actions: 'الإجراءات',
    noActions: 'لا إجراءات.',
    investigation: 'التحقيق',
    noInvestigation: 'لا تحقيق.',
    risks: 'المخاطر المرتبطة',
    noRisks: 'لا مخاطر مرتبطة يمكنك الاطلاع عليها.',
    owner: 'المسؤول',
    dueOn: 'موعد الاستحقاق',
    band: 'التصنيف الحالي',
    yes: 'نعم',
    no: 'لا',
    overdue: 'متأخر',
    excerpt: 'الوصف (مقتطف)',
    statusChanged: 'تغيير الحالة من «{from}» إلى «{to}»',
    statuses: { new: 'جديد', triaged: 'تم الفرز', in_progress: 'قيد المعالجة', awaiting_sign_off: 'بانتظار اعتماد الإغلاق', closed: 'مغلق', rejected: 'مُستبعَد', duplicate: 'بلاغ مكرر' },
    events: {
      reported: 'الإبلاغ',
      triaged: 'الفرز',
      assigned: 'التكليف',
      status_changed: 'تغيير الحالة',
      commented: 'إضافة تعليق',
      reopened: 'إعادة الفتح',
      closed: 'الإغلاق',
      rejected: 'الاستبعاد',
      sign_off_requested: 'طلب اعتماد الإغلاق',
      signed_off: 'اعتماد الإغلاق',
      sent_back: 'إعادة الحادث لاستكمال المعالجة',
      marked_duplicate: 'الوسم كبلاغ مكرر',
      duplicate_undone: 'التراجع عن وسم التكرار',
      duplicate_joined: 'ضمّ البلاغ {reference} بوصفه مكررًا',
      duplicate_separated: 'فصل البلاغ {reference} مجددًا',
    },
    duplicateOf: 'بلاغ مكرر عن',
    alsoReportedAs: 'أُبلغ عنه أيضًا في',
    joinedBy: 'جهة الضم',
    joinedAt: 'تاريخ الضم',
    reason: 'السبب',
    investigationStatuses: { open: 'مفتوح', in_review: 'قيد المراجعة', approved: 'معتمد', cancelled: 'ملغى' },
    printedBy: 'طباعة: {name}، {date}',
    pageOf: 'الصفحة {page} من {pages}',
    notices: 'الإخطارات الخارجية',
    noNotices: 'لم يُسجَّل أي إخطار خارجي.',
    recipient: 'الجهة',
    due: 'الموعد',
    noticeSent: 'أُرسل {time} عبر {method}',
    noticeTheirs: 'مرجع الجهة {reference}',
    noticePending: 'لم يُرسل بعد',
    noticeNotRequired: 'غير مطلوب',
    recipientTypes: { card_brand: 'شبكة البطاقات', acquirer: 'المصرف المحصِّل', customer_bank: 'مصرف عميل', regulator: 'جهة رقابية', data_protection_authority: 'سلطة حماية البيانات', other: 'جهة أخرى' },
    methods: { email: 'البريد الإلكتروني', portal: 'البوابة', phone: 'الهاتف', letter: 'خطاب', other: 'وسيلة أخرى' },
  },
  fr: {
    title: 'Fiche d’incident',
    reference: 'Référence',
    type: 'Type',
    category: 'Catégorie',
    place: 'Lieu de l’événement',
    handledBy: 'Suivi par',
    occurred: 'Survenu le',
    reported: 'Déclaré le',
    harm: 'Niveau de préjudice',
    sentinel: 'Événement sentinelle',
    status: 'Statut',
    reporter: 'Déclarant',
    anonymous: 'Anonyme',
    notShown: 'Non affiché',
    assignedTo: 'Attribué à',
    triageDue: 'Échéance du tri',
    closeDue: 'Échéance de clôture',
    closed: 'Clôturé le',
    description: 'Ce qui s’est passé',
    immediateAction: 'Mesure immédiate',
    closureSummary: 'Synthèse de clôture',
    rejectionReason: 'Motif du classement sans suite',
    timeline: 'Chronologie',
    when: 'Date',
    by: 'Par',
    event: 'Étape',
    theReporter: 'Le déclarant',
    staff: 'Un membre du personnel',
    internal: 'Interne',
    comments: 'Commentaires',
    noComments: 'Aucun commentaire.',
    actions: 'Actions',
    noActions: 'Aucune action.',
    investigation: 'Enquête',
    noInvestigation: 'Aucune enquête.',
    risks: 'Risques liés',
    noRisks: 'Aucun risque lié que vous pouvez consulter.',
    owner: 'Responsable',
    dueOn: 'Échéance',
    band: 'Cotation actuelle',
    yes: 'Oui',
    no: 'Non',
    overdue: 'En retard',
    excerpt: 'Description (extrait)',
    statusChanged: 'Statut passé de « {from} » à « {to} »',
    statuses: { new: 'Nouveau', triaged: 'Trié', in_progress: 'En cours', awaiting_sign_off: 'En attente de validation', closed: 'Clôturé', rejected: 'Classé sans suite', duplicate: 'Doublon' },
    events: {
      reported: 'Déclaration',
      triaged: 'Tri',
      assigned: 'Attribution',
      status_changed: 'Changement de statut',
      commented: 'Commentaire ajouté',
      reopened: 'Réouverture',
      closed: 'Clôture',
      rejected: 'Classement sans suite',
      sign_off_requested: 'Demande de validation de la clôture',
      signed_off: 'Validation de la clôture',
      sent_back: 'Renvoi pour complément',
      marked_duplicate: 'Marquage comme doublon',
      duplicate_undone: 'Annulation du marquage comme doublon',
      duplicate_joined: 'Déclaration {reference} rattachée comme doublon',
      duplicate_separated: 'Déclaration {reference} détachée',
    },
    duplicateOf: 'Doublon de',
    alsoReportedAs: 'Également signalé sous',
    joinedBy: 'Rattachée par',
    joinedAt: 'Rattachée le',
    reason: 'Motif',
    investigationStatuses: { open: 'Ouverte', in_review: 'En relecture', approved: 'Approuvée', cancelled: 'Annulée' },
    printedBy: 'Imprimé par {name} le {date}',
    pageOf: 'Page {page} sur {pages}',
    notices: 'Notifications externes',
    noNotices: 'Aucune notification externe enregistrée.',
    recipient: 'Destinataire',
    due: 'Échéance',
    noticeSent: 'Envoyée le {time} par {method}',
    noticeTheirs: 'leur référence {reference}',
    noticePending: 'Pas encore envoyée',
    noticeNotRequired: 'Non requise',
    recipientTypes: { card_brand: 'Réseau de cartes', acquirer: 'Acquéreur', customer_bank: 'Banque cliente', regulator: 'Régulateur', data_protection_authority: 'Autorité de protection des données', other: 'Autre' },
    methods: { email: 'e-mail', portal: 'portail', phone: 'téléphone', letter: 'courrier', other: 'autre moyen' },
  },
};

const fill = (t: string, v: Record<string, string>) => t.replace(/\{([a-zA-Z]+)\}/g, (all, k: string) => v[k] ?? all);
const FONT = `"Trustline Document", "DejaVu Sans", "Noto Sans", "Noto Naskh Arabic", sans-serif`;
const cssString = (text: string) => `"${text.replace(/[\\"]/g, (c) => `\\${c}`).replace(/[\n\r\f]/g, ' ')}"`;
const LRI = '⁦';
const PDI = '⁩';
const FSI = '⁨';

type Named = { id: string; name: Localized } | null;
/** The joined report's number in a join or separation step, if it is one. */
const referenceIn = (details: unknown) => {
  const value = (details as { duplicateReference?: unknown } | null)?.duplicateReference;
  return typeof value === 'string' ? value : '';
};
/** The incident as its detail gives it to this reader: redactions already made. */
/** The information security profile's overrides: only what changes (docs/specs/industry-profiles.md, decision 9). */
export const INCIDENT_RECORD_OVERRIDES = {
  infosec: {
    en: { harm: INFOSEC_TERMS.en.severity, sentinel: INFOSEC_TERMS.en.major },
    ar: { harm: INFOSEC_TERMS.ar.severity, sentinel: INFOSEC_TERMS.ar.major },
    fr: { harm: INFOSEC_TERMS.fr.severity, sentinel: INFOSEC_TERMS.fr.major },
  } satisfies ProfileOverrides<IncidentRecordWording>,
};

/** The record's wording for a language and a client's profile. */
export const incidentRecordWording = profiled(INCIDENT_RECORD_WORDING, INCIDENT_RECORD_OVERRIDES);

export type PrintedIncident = {
  /** A duplicate's incident kept (incident-duplicates.md), as this reader is told it. */
  duplicateOf?: { reference?: string; status: string } | null;
  /** The reports joined to it, for a reader who sees it in full. */
  duplicates?: {
    reference: string;
    reportedAt?: Date | string;
    reporter?: Named;
    reporterShown?: boolean;
    markedAt?: Date | string | null;
    markedBy?: Named;
    /** Null where this reader is not told that report's reporter. */
    reason?: string | null;
  }[];
  reference?: string;
  type: string;
  category: { name: Localized };
  orgUnit: { name: Localized };
  ownerUnit: { name: Localized } | null;
  occurredAt: Date | string;
  reportedAt: Date | string;
  harmLevel: string;
  isSentinel: boolean;
  status: string;
  description: string;
  immediateAction: string | null;
  closureSummary: string | null;
  rejectionReason: string | null;
  closedAt: Date | string | null;
  reporter: Named;
  reporterShown: boolean;
  assignedTo: Named;
  triageDueAt: Date | string | null;
  closeDueAt: Date | string | null;
  access: 'full' | 'reporter';
  investigation: { reference: string; status: string; canOpen: boolean; dueOn: string | null } | null;
  events: { kind: string; occurredAt: Date | string; actor: Named; byReporter: boolean; fromStatus?: string | null; toStatus?: string | null; details?: unknown }[];
  comments: { author: Named; byReporter: boolean; body: string; visibility: string; createdAt: Date | string }[];
};
export type PrintedIncidentAction = { reference: string; title: Localized; ownerId: string; dueOn: string; status: string; overdue: boolean };
/** An external notification as printed: who, when due, and what became of it (no note). */
export type PrintedNotice = { recipientType: string; name: string; dueAt: string; status: string; sentAt: string | null; method: string | null; theirReference: string | null; overdue?: boolean };
export type PrintedRisk = { reference: string; title: Localized; currentBand?: string | null };

/**
 * One incident printed (quality review 8, should-fix 1): what this reader
 * sees of it, as its page shows it, and no more: the detail's own
 * redactions (an anonymous reporter, internal comments and timeline entries
 * for a reporter, deadlines for those not handling it) are already made.
 * With its actions, its investigation and the risks linked to it that the
 * reader reads; A4 portrait, one language.
 */
export function incidentRecordHtml(
  i: PrintedIncident,
  extra: { actions: PrintedIncidentAction[]; people: Record<string, Localized>; risks: PrintedRisk[] | null; notices?: PrintedNotice[] | null },
  o: { locale: Locale; profile?: IndustryProfile; defaultLocale: string; organization: Localized; zone: string; today: string; printedBy: Localized; fontFaces: string },
) {
  // In the client's profile's terms (docs/specs/industry-profiles.md, decision 9).
  const w = incidentRecordWording(o.locale, o.profile);
  const r = reportsWording(o.locale, o.profile);
  const tw = TRACKER_WORDS[o.locale];
  const e = escapeHtml;
  const dir = directionOf(o.locale);
  const start = dir === 'rtl' ? 'right' : 'left';
  const end = dir === 'rtl' ? 'left' : 'right';
  const pick = (v: Localized | null | undefined) => (v ? pickText(v, o.locale, o.defaultLocale) : '');
  const ref = (v: string) => `${LRI}${v}${PDI}`;
  const moment = (v: Date | string | null | undefined) => (v ? momentIn(new Date(v), o.zone) : '');
  const paragraphs = (text: string | null) =>
    (text ?? '')
      .split(/\n{2,}/)
      .filter((p) => p.trim() !== '')
      .map((p) => `<p dir="auto">${e(p).replace(/\n/g, '<br>')}</p>`)
      .join('');
  const rows = (pairs: [string, string][]) =>
    `<table class="head">${pairs.filter(([, v]) => v !== '').map(([k, v]) => `<tr><th scope="row">${e(k)}</th><td>${e(v)}</td></tr>`).join('')}</table>`;
  const table = (heads: string[], body: string[][]) =>
    `<table><thead><tr>${heads.map((h) => `<th scope="col">${e(h)}</th>`).join('')}</tr></thead><tbody>${body.map((row) => `<tr>${row.map((c) => `<td>${e(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  const full = i.access === 'full';
  const who = (named: Named, byReporter: boolean) => (named ? pick(named.name) : byReporter ? w.theReporter : w.staff);
  const status = (v: string) => w.statuses[v as keyof typeof w.statuses] ?? v;
  const reporter = i.reporterShown ? (i.reporter ? pick(i.reporter.name) : w.anonymous) : w.notShown;

  const head = rows([
    [w.reference, i.reference ? ref(i.reference) : ''],
    [w.type, r.types[i.type as keyof typeof r.types] ?? i.type],
    [w.category, pick(i.category.name)],
    [w.place, pick(i.orgUnit.name)],
    [w.handledBy, i.ownerUnit ? pick(i.ownerUnit.name) : ''],
    [w.occurred, moment(i.occurredAt)],
    [w.reported, moment(i.reportedAt)],
    [w.harm, r.harm[i.harmLevel as keyof typeof r.harm] ?? i.harmLevel],
    [w.sentinel, i.isSentinel ? w.yes : w.no],
    [w.status, status(i.status)],
    [w.duplicateOf, i.duplicateOf ? `${i.duplicateOf.reference ? `${ref(i.duplicateOf.reference)} · ` : ''}${status(i.duplicateOf.status)}` : ''],
    [w.alsoReportedAs, (i.duplicates ?? []).map((d) => ref(d.reference)).join(o.locale === 'ar' ? '، ' : ', ')],
    [w.reporter, reporter],
    [w.assignedTo, full && i.assignedTo ? pick(i.assignedTo.name) : ''],
    [w.triageDue, full ? moment(i.triageDueAt) : ''],
    [w.closeDue, full ? moment(i.closeDueAt) : ''],
    [w.closed, moment(i.closedAt)],
  ]);
  // A status change says from what to what, as the timeline on screen does.
  const step = (ev: PrintedIncident['events'][number]) =>
    ev.kind === 'status_changed' && ev.fromStatus && ev.toStatus
      ? fill(w.statusChanged, { from: status(ev.fromStatus), to: status(ev.toStatus) })
      : (ev.kind === 'duplicate_joined' || ev.kind === 'duplicate_separated')
        ? fill(w.events[ev.kind], { reference: ref(referenceIn(ev.details)) })
        : (w.events[ev.kind as keyof typeof w.events] ?? ev.kind);
  const timeline = table(
    [w.when, w.by, w.event],
    i.events.map((ev) => [moment(ev.occurredAt), who(ev.actor, ev.byReporter), step(ev)]),
  );
  const comments =
    i.comments.length === 0
      ? `<p>${e(w.noComments)}</p>`
      : i.comments
          .map(
            (c) =>
              `<div class="comment"><p class="meta">${e(`${moment(c.createdAt)} · ${FSI}${who(c.author, c.byReporter)}${PDI}${c.visibility === 'internal' ? ` · ${w.internal}` : ''}`)}</p>${paragraphs(c.body)}</div>`,
          )
          .join('');
  const actions =
    extra.actions.length === 0
      ? `<p>${e(w.noActions)}</p>`
      : table(
          [w.reference, tw.title, w.owner, w.dueOn, w.status],
          extra.actions.map((a) => [
            ref(a.reference),
            pick(a.title),
            pick(extra.people[a.ownerId]),
            wordDay(a.dueOn, o.locale),
            `${tw.statuses[a.status as keyof typeof tw.statuses] ?? a.status}${a.overdue ? ` · ${w.overdue}` : ''}`,
          ]),
        );
  const investigation = i.investigation
    ? rows([
        [w.reference, ref(i.investigation.reference)],
        [w.status, w.investigationStatuses[i.investigation.status as keyof typeof w.investigationStatuses] ?? i.investigation.status],
        [w.dueOn, i.investigation.dueOn ? wordDay(i.investigation.dueOn, o.locale) : ''],
      ])
    : `<p>${e(w.noInvestigation)}</p>`;
  // External notifications (docs/specs/incident-notifications.md), for those who see it in full.
  const notices = !extra.notices
    ? ''
    : `<h2>${e(w.notices)}</h2>${
        extra.notices.length === 0
          ? `<p>${e(w.noNotices)}</p>`
          : table(
              [w.recipient, w.due, w.status],
              extra.notices.map((n) => [
                `${n.name} (${w.recipientTypes[n.recipientType as keyof typeof w.recipientTypes] ?? n.recipientType})`,
                moment(n.dueAt),
                n.status === 'sent'
                  ? [fill(w.noticeSent, { time: moment(n.sentAt), method: w.methods[n.method as keyof typeof w.methods] ?? n.method ?? '' }), n.theirReference ? fill(w.noticeTheirs, { reference: n.theirReference }) : ''].filter(Boolean).join(', ')
                  : n.status === 'not_required'
                    ? w.noticeNotRequired
                    : `${w.noticePending}${n.overdue ? ` · ${w.overdue}` : ''}`,
              ]),
            )
      }`;
  // "Also reported as" (quality review 9, finding 8): each joined report,
  // its time, its reporter and the reason as far as this reader is told.
  const joined = (i.duplicates ?? []).length === 0
    ? ''
    : `<h2>${e(w.alsoReportedAs)}</h2>${table(
        [w.reference, w.reported, w.reporter, w.joinedBy, w.joinedAt, w.reason],
        (i.duplicates ?? []).map((d) => [
          ref(d.reference),
          moment(d.reportedAt),
          d.reporterShown ? (d.reporter ? `${FSI}${pick(d.reporter.name)}${PDI}` : w.anonymous) : w.notShown,
          d.markedBy ? `${FSI}${pick(d.markedBy.name)}${PDI}` : '',
          moment(d.markedAt),
          d.reporterShown ? (d.reason ?? '') : '',
        ]),
      )}`;
  const risks =
    extra.risks === null
      ? ''
      : `<h2>${e(w.risks)}</h2>${
          extra.risks.length === 0 ? `<p>${e(w.noRisks)}</p>` : table([w.reference, tw.title], extra.risks.map((k) => [ref(k.reference), pick(k.title)]))
        }`;

  const box = `font-family: ${FONT}; font-size: 8pt; color: #000; direction: ${dir};`;
  const pageOf = w.pageOf
    .split(/(\{page\}|\{pages\})/)
    .filter((p) => p !== '')
    .map((p) => (p === '{page}' ? 'counter(page)' : p === '{pages}' ? 'counter(pages)' : cssString(p)))
    .join(' ');
  const label = i.reference ?? '';
  return [
    '<!doctype html>',
    `<html lang="${o.locale}" dir="${dir}"><head><meta charset="utf-8">`,
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data:">`,
    `<title>${e(`${w.title} · ${label}`)}</title><style>`,
    o.fontFaces,
    `@page { size: A4; margin: 18mm 16mm 20mm;
  @top-${start} { content: ${cssString(`${pick(o.organization)} · ${w.title} · ${label}`)}; ${box} text-align: start; }
  @bottom-${start} { content: ${cssString(fill(w.printedBy, { name: pick(o.printedBy), date: wordDay(o.today, o.locale) }))}; ${box} text-align: start; vertical-align: top; }
  @bottom-${end} { content: ${pageOf}; ${box} text-align: ${end}; vertical-align: top; white-space: nowrap; } }`,
    `body { font-family: ${FONT}; font-size: 10pt; color: #000; margin: 0; } h1 { font-size: 15pt; margin: 0 0 3mm; } h2 { font-size: 12pt; margin: 6mm 0 2mm; break-after: avoid; }
table { border-collapse: collapse; width: 100%; } th, td { text-align: start; vertical-align: top; padding: 0.8mm 1.5mm; border-block-end: 0.2mm solid #999; }
.head th { white-space: nowrap; padding-inline-end: 4mm; width: 1%; } tr { break-inside: avoid; } .comment { break-inside: avoid; border-block-end: 0.2mm solid #999; } .meta { font-size: 8.5pt; margin: 1mm 0; }`,
    '</style></head><body>',
    `<h1>${e(w.title)}</h1>`,
    head,
    `<h2>${e(w.description)}</h2>${paragraphs(i.description)}`,
    i.immediateAction ? `<h2>${e(w.immediateAction)}</h2>${paragraphs(i.immediateAction)}` : '',
    i.closureSummary ? `<h2>${e(w.closureSummary)}</h2>${paragraphs(i.closureSummary)}` : '',
    i.rejectionReason ? `<h2>${e(w.rejectionReason)}</h2>${paragraphs(i.rejectionReason)}` : '',
    `<h2>${e(w.timeline)}</h2>${timeline}`,
    `<h2>${e(w.comments)}</h2>${comments}`,
    `<h2>${e(w.actions)}</h2>${actions}`,
    joined,
    full ? `<h2>${e(w.investigation)}</h2>${investigation}` : '',
    notices,
    risks,
    '</body></html>',
    '',
  ].join('\n');
}
