import type { Locale } from '../i18n/locales.js';
import type { IndustryProfile } from '../i18n/profiles.js';
import type { DataExportChange, ImmediateKind } from './kinds.js';
import type { EmailSwitch } from './unsubscribe-token.js';
import { emailWording, fill, type Wording } from './wording/index.js';

/** One reference in a digest, with the link to it. */
export type DigestItem = { label: string; href: string; overdue?: boolean };

export type DigestSectionKey =
  | 'acknowledge'
  | 'approve'
  | 'stepsOverdue'
  | 'reviews'
  | 'incidents'
  | 'riskReviews'
  | 'actionsDue'
  | 'riskProposals'
  | 'riskSteps'
  | 'trainingDue'
  | 'trainingExpiring'
  | 'trainingSessions'
  | 'trainingToSignOff'
  | 'trainingOutOfAttempts'
  | 'trainingRevised'
  | 'checksDue'
  | 'providers';

export type DigestSection = {
  key: DigestSectionKey;
  count: number;
  /** For incidents and actions: how many of them are overdue. */
  overdueCount?: number;
  /** The first few, in the order the screen shows them. */
  items: DigestItem[];
};

/**
 * What an email is about: short values only, the same an in-app
 * notification carries (a reference, a number, a version, a count). There
 * is no field here for a description, a comment, a title or a name, so none
 * can reach an email.
 */
export type MailContent =
  | {
      category: 'immediate';
      kind: ImmediateKind;
      /** An incident's reference. */
      reference?: string;
      /** What was done to a signing PIN: set, changed, reset. */
      action?: 'set' | 'changed' | 'reset';
      /** A document's number, version and step. */
      number?: string;
      version?: number;
      step?: 'review' | 'approve';
      /** What happened to a full data export (data_export_changed). */
      change?: DataExportChange;
      /** The audit chain's head (audit_chain_head): its number, seal and day. */
      count?: number;
      hash?: string;
      /** A training course's code, and what happened to its session. */
      code?: string;
      sessionChange?: 'changed' | 'cancelled';
      /** A risk's band, by its code: worded from `bands`. */
      band?: 'low' | 'medium' | 'high' | 'extreme';
      day?: string;
      href: string;
    }
  | {
      /**
       * A test of a client's mail service, sent by Trustline's staff to an
       * address they type (docs/specs/email.md, "Per-client mail delivery").
       * About nothing: no link, no record.
       */
      category: 'connection_test';
    }
  | {
      /** An external reviewer's one-time sign-in code. Nothing else. */
      category: 'sign_in_code';
      code: string;
      minutes: number;
    }
  | {
      /**
       * A link to set a new password, sent to the person rather than handed
       * to the administrator who asked for it (security review 22, M3).
       */
      category: 'password_reset';
      href: string;
      hours: number;
    }
  | {
      /**
       * A first sign-in link, sent to a person added by a staff import
       * when the administrator asked for invitations to be sent.
       */
      category: 'invitation';
      href: string;
      hours: number;
    }
  | {
      /** A link to set a new password the person asked for themselves ("forgot password"). */
      category: 'password_reset_self';
      href: string;
      minutes: number;
    }
  | {
      category: 'weekly_digest';
      topic: 'training';
      /** People's training overdue or expired past the escalation days. */
      trainingOverdue: number;
      href: string;
    }
  | {
      category: 'weekly_digest';
      topic: 'investigations';
      /** Investigations past their due day in the reach of the manager. */
      investigationsOverdue: number;
      /** Sentinel events past their deadline with no investigation, in the same reach. */
      sentinelUntracked: number;
      href: string;
    }
  | {
      category: 'weekly_digest';
      topic: 'packs';
      /** The pack's number, and how many days since it was drafted. */
      number: string;
      days: number;
      href: string;
    }
  | {
      category: 'weekly_digest';
      topic: 'actions';
      /** Actions of the manager's units overdue past the escalation days. */
      actionsOverdue: number;
      /** The client's escalation days. */
      days: number;
      href: string;
    }
  | {
      category: 'weekly_digest';
      topic: 'risks';
      /** Reviews and actions overdue in the reach of the manager. */
      reviewsOverdue: number;
      actionsOverdue: number;
      /** Acceptance and closure steps overdue: for whole-organization managers. */
      stepsOverdue: number;
      href: string;
    }
  | {
      category: 'weekly_digest';
      topic?: 'acknowledgements';
      overdue: number;
      people: number;
      /** Approval steps overdue on documents they manage (quality review 3, S2). */
      stepsOverdue: number;
      href: string;
    }
  | {
      category: 'daily_digest';
      day: string;
      sections: DigestSection[];
      href: string;
    };

/** Who an email is to, as the wording needs it. */
export type MailEnvelope = {
  locale: Locale;
  /** The client's industry profile: healthcare's terms when left out. */
  profile?: IndustryProfile;
  /** The organization's name in the recipient's language. */
  organization: string;
  /** None for a sign-in code, which nobody can switch off or ask for. */
  unsubscribe: { href: string; switch: EmailSwitch } | null;
  preferencesHref: string | null;
};

export type RenderedMail = { subject: string; text: string; html: string };

/** The most references a digest section lists; the rest are counted. */
export const DIGEST_ITEMS = 10;

// Unicode isolates: a reference such as INC-2026-00042 keeps its order in
// right-to-left text.
const LRI = '\u2066';
const PDI = '\u2069';
// A first-strong isolate: a date written as the language writes it keeps
// that direction, set apart from the text around it.
const FSI = '\u2068';

/**
 * A calendar day ("2026-11-28") as the web app shows it in this language
 * (language review 7, E16): medium style, Latin digits. The day is already
 * the organization's (worked out on its clock when the digest was made), so
 * it is shown as it is, on no clock.
 */
export function formatDay(day: string, locale: Locale): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return day;
  const date = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return day;
  return new Intl.DateTimeFormat(
    new Intl.Locale(locale, { numberingSystem: 'latn' }).toString(),
    { dateStyle: 'medium', timeZone: 'UTC' },
  ).format(date);
}

/** Text for HTML, escaped for an element or an attribute. */
export const escapeHtml = (value: string) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');

/** One line: no control character or line break survives into a header. */
// eslint-disable-next-line no-control-regex
const oneLine = (value: string) => value.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').trim();

type Paragraph =
  | { kind: 'text'; text: string }
  /** A value to copy as it is: left to right, monospace, wrapped anywhere. */
  | { kind: 'code'; text: string }
  | { kind: 'link'; text: string; href: string }
  | { kind: 'list'; items: DigestItem[] };

/**
 * The email for this content, in the recipient's language: a subject, a
 * plain text body and a simple HTML body (no image, no external resource,
 * no script; the only links lead to Trustline).
 */
export function renderMail(content: MailContent, envelope: MailEnvelope): RenderedMail {
  // In the client's profile's terms (docs/specs/industry-profiles.md, decision 9).
  const w = emailWording(envelope.locale, envelope.profile);
  const rtl = w.dir === 'rtl';
  // A value put into a sentence: isolated in right-to-left text, so that a
  // reference reads as it is written.
  const value = (v: string | number) => (rtl ? `${LRI}${v}${PDI}` : String(v));
  const say = (text: string, values: Record<string, string | number> = {}) =>
    fill(
      text,
      Object.fromEntries(Object.entries(values).map(([k, v]) => [k, value(v)])),
    );
  // The organization's name, which may be in either script: set apart in its
  // own direction, as the header does (language review 25, S13).
  const name = (v: string) => (rtl ? `${FSI}${v}${PDI}` : v);

  let subject: string;
  const body: Paragraph[] = [{ kind: 'text', text: w.greeting }];

  if (content.category === 'immediate') {
    const key =
      content.kind === 'document_step_assigned'
        ? content.step === 'approve'
          ? 'document_step_approve'
          : 'document_step_review'
        : content.kind === 'signing_pin_changed'
          ? (`signing_pin_${content.action ?? 'changed'}` as const)
          : content.kind === 'data_export_changed'
            ? (`data_export_${content.change ?? 'requested'}` as const)
            : content.kind === 'training_session_changed'
              ? (`training_session_${content.sessionChange ?? 'changed'}` as const)
              : content.kind;
    if (content.kind === 'audit_chain_head') {
      // The seal in a paragraph of its own, to be copied whole (language
      // review 10), and the day it was checked, as the digest shows days.
      const t = w.immediate.audit_chain_head;
      const day = formatDay(content.day ?? '', envelope.locale);
      subject = t.subject;
      body.push({
        kind: 'text',
        text: fill(t.body, { day: rtl ? `${FSI}${day}${PDI}` : day, count: value(content.count ?? '') }),
      });
      body.push({ kind: 'code', text: content.hash ?? '' });
      body.push({ kind: 'text', text: t.keep });
      body.push({ kind: 'link', text: w.open, href: content.href });
      return finish(subject, body, [
        { kind: 'text', text: fill(w.footer.member, { organization: name(oneLine(envelope.organization)) }) },
        // Not to be switched off: said, instead of a link that would not.
        { kind: 'text', text: w.footer.alwaysAuditSeal },
        ...(envelope.preferencesHref ? [{ kind: 'link' as const, text: w.footer.preferences, href: envelope.preferencesHref }] : []),
      ]);
    }
    const text = w.immediate[key as Exclude<typeof key, 'audit_chain_head'>];
    const values = {
      reference: content.reference ?? '',
      number: content.number ?? '',
      version: content.version ?? '',
      count: content.count ?? '',
      hash: content.hash ?? '',
      day: content.day ? formatDay(content.day, envelope.locale) : '',
      band: content.band ? w.bands[content.band] : '',
      code: content.code ?? '',
    };
    subject = say(text.subject, values);
    // A number of days in the language's plural form (language review 23,
    // item 9): only the number is isolated, the word reads in the sentence.
    const days =
      content.count === undefined
        ? ''
        : say(w.days[new Intl.PluralRules(envelope.locale).select(content.count)], { count: content.count });
    body.push({ kind: 'text', text: fill(say(text.body, values), { days }) });
    body.push({ kind: 'link', text: w.open, href: content.href });
  } else if (content.category === 'password_reset_self') {
    const t = w.passwordResetSelf;
    subject = t.subject;
    body.push({ kind: 'text', text: fill(t.body, { organization: name(oneLine(envelope.organization)) }) });
    body.push({ kind: 'link', text: t.open, href: content.href });
    body.push({ kind: 'text', text: say(t.expires, { count: content.minutes }) });
    return finish(subject, body, [
      { kind: 'text', text: fill(w.footer.member, { organization: name(oneLine(envelope.organization)) }) },
    ]);
  } else if (content.category === 'password_reset' || content.category === 'invitation') {
    const t = content.category === 'invitation' ? w.invitation : w.passwordReset;
    subject = t.subject;
    body.push({ kind: 'text', text: fill(t.body, { organization: name(oneLine(envelope.organization)) }) });
    body.push({ kind: 'link', text: t.open, href: content.href });
    body.push({ kind: 'text', text: say(t.expires, { count: content.hours }) });
    return finish(subject, body, [
      { kind: 'text', text: fill(w.footer.member, { organization: name(oneLine(envelope.organization)) }) },
    ]);
  } else if (content.category === 'connection_test') {
    subject = w.connectionTest.subject;
    body.push({ kind: 'text', text: fill(w.connectionTest.body, { organization: name(oneLine(envelope.organization)) }) });
    return finish(subject, body, [{ kind: 'text', text: w.connectionTest.footer }]);
  } else if (content.category === 'sign_in_code') {
    subject = w.signInCode.subject;
    body.push({ kind: 'text', text: say(w.signInCode.body, { code: content.code }) });
    body.push({ kind: 'text', text: say(w.signInCode.expires, { count: content.minutes }) });
    // Its own footer: an external reviewer is no member of the
    // organization, and a code is about no record (language review 10).
    return finish(subject, body, [
      { kind: 'text', text: fill(w.signInCode.footer, { organization: name(oneLine(envelope.organization)) }) },
    ]);
  } else if (content.category === 'weekly_digest' && content.topic === 'training') {
    subject = w.weeklyTraining.subject;
    body.push({ kind: 'text', text: w.weeklyTraining.body });
    body.push({ kind: 'text', text: say(w.weeklyTraining.overdue, { count: content.trainingOverdue }) });
    body.push({ kind: 'link', text: w.weeklyTraining.open, href: content.href });
  } else if (content.category === 'weekly_digest' && content.topic === 'investigations') {
    // One of three subjects, as the app's sentence (language review 19, M7):
    // investigations overdue, sentinel events with none, or both; each line
    // only when it has something to count.
    const overdue = content.investigationsOverdue > 0;
    const untracked = content.sentinelUntracked > 0;
    subject = overdue && untracked ? w.weeklyInvestigations.subjectBoth : untracked ? w.weeklyInvestigations.subjectUntracked : w.weeklyInvestigations.subject;
    body.push({ kind: 'text', text: w.weeklyInvestigations.body });
    if (overdue) body.push({ kind: 'text', text: say(w.weeklyInvestigations.overdue, { count: content.investigationsOverdue }) });
    if (content.sentinelUntracked > 0) body.push({ kind: 'text', text: say(w.weeklyInvestigations.untracked, { count: content.sentinelUntracked }) });
    body.push({ kind: 'link', text: w.weeklyInvestigations.open, href: content.href });
  } else if (content.category === 'weekly_digest' && content.topic === 'packs') {
    subject = say(w.weeklyPackUnsent.subject, { number: content.number });
    body.push({ kind: 'text', text: say(w.weeklyPackUnsent.body, { number: content.number }) });
    body.push({ kind: 'text', text: say(w.weeklyPackUnsent.days, { count: content.days }) });
    body.push({ kind: 'link', text: w.weeklyPackUnsent.open, href: content.href });
  } else if (content.category === 'weekly_digest' && content.topic === 'actions') {
    subject = w.weeklyActions.subject;
    body.push({ kind: 'text', text: w.weeklyActions.body });
    body.push({ kind: 'text', text: say(w.weeklyActions.overdue, { count: content.actionsOverdue }) });
    body.push({ kind: 'text', text: say(w.weeklyActions.days, { count: content.days }) });
    body.push({ kind: 'link', text: w.weeklyActions.open, href: content.href });
  } else if (content.category === 'weekly_digest' && content.topic === 'risks') {
    subject = w.weeklyRisks.subject;
    body.push({ kind: 'text', text: w.weeklyRisks.body });
    if (content.reviewsOverdue > 0) {
      body.push({ kind: 'text', text: say(w.weeklyRisks.reviewsOverdue, { count: content.reviewsOverdue }) });
    }
    if (content.actionsOverdue > 0) {
      body.push({ kind: 'text', text: say(w.weeklyRisks.actionsOverdue, { count: content.actionsOverdue }) });
    }
    if (content.stepsOverdue > 0) {
      body.push({ kind: 'text', text: say(w.weeklyRisks.stepsOverdue, { count: content.stepsOverdue }) });
    }
    body.push({ kind: 'link', text: w.weeklyRisks.open, href: content.href });
  } else if (content.category === 'weekly_digest') {
    // Acknowledgements first, as before; the approval steps as a line of
    // their own, or alone when no acknowledgement is overdue. The subject
    // names what is overdue (language review 8, A3).
    const acks = content.overdue > 0;
    const steps = content.stepsOverdue > 0;
    subject = acks
      ? steps
        ? w.weekly.bothSubject
        : w.weekly.subject
      : w.weekly.stepsSubject;
    body.push({ kind: 'text', text: acks ? w.weekly.body : w.weekly.stepsBody });
    if (acks) {
      body.push({ kind: 'text', text: say(w.weekly.overdue, { overdue: content.overdue }) });
      body.push({ kind: 'text', text: say(w.weekly.people, { people: content.people }) });
    }
    if (content.stepsOverdue > 0) {
      body.push({ kind: 'text', text: say(w.weekly.stepsOverdue, { count: content.stepsOverdue }) });
    }
    // To the late acknowledgements when there are any, else to the overdue
    // steps (language review 8, M6): `href` is chosen so by the worker.
    body.push({ kind: 'link', text: acks ? w.weekly.open : w.weekly.openSteps, href: content.href });
  } else {
    const day = formatDay(content.day, envelope.locale);
    subject = fill(w.daily.subject, { day: rtl ? `${FSI}${day}${PDI}` : day });
    body.push({ kind: 'text', text: w.daily.intro });
    for (const section of content.sections) {
      body.push({ kind: 'text', text: say(w.daily[section.key], { count: section.count }) });
      if (section.overdueCount) {
        body.push({
          kind: 'text',
          text: say(w.daily.incidentsOverdue, { count: section.overdueCount }),
        });
      }
      const shown = section.items.slice(0, DIGEST_ITEMS);
      body.push({ kind: 'list', items: shown });
      if (section.count > shown.length) {
        body.push({
          kind: 'text',
          text: say(w.daily.more, { count: section.count - shown.length }),
        });
      }
    }
    body.push({ kind: 'link', text: w.daily.open, href: content.href });
  }

  const footer: Paragraph[] = [
    { kind: 'text', text: fill(w.footer.member, { organization: name(oneLine(envelope.organization)) }) },
    { kind: 'text', text: w.footer.noDetails },
  ];
  if (envelope.preferencesHref) {
    footer.push({ kind: 'link', text: w.footer.preferences, href: envelope.preferencesHref });
  }
  if (envelope.unsubscribe) {
    footer.push({
      kind: 'link',
      text:
        envelope.unsubscribe.switch === 'immediate'
          ? w.footer.unsubscribeImmediate
          : w.footer.unsubscribeDigest,
      href: envelope.unsubscribe.href,
    });
  }

  return finish(subject, body, footer);

  function finish(title: string, main: Paragraph[], end: Paragraph[]): RenderedMail {
    const line = oneLine(title);
    return {
      subject: line,
      text: renderText(main, end, w),
      html: renderHtml(line, main, end, envelope.locale, w, oneLine(envelope.organization)),
    };
  }
}

function itemText(item: DigestItem, w: Wording, rtl: boolean) {
  const label = rtl ? `${LRI}${item.label}${PDI}` : item.label;
  return `${label}${item.overdue ? ` (${w.overdue})` : ''}`;
}

function renderText(body: Paragraph[], footer: Paragraph[], w: Wording) {
  const rtl = w.dir === 'rtl';
  const block = (p: Paragraph) => {
    if (p.kind === 'text') return p.text;
    if (p.kind === 'code') return rtl ? `${LRI}${p.text}${PDI}` : p.text;
    // The link on a line of its own: after right-to-left words on the same
    // line, an address is reordered (language review 25, C7).
    if (p.kind === 'link') return `${p.text}${w.colon.trimEnd()}\n${p.href}`;
    return p.items.map((item) => `- ${itemText(item, w, rtl)}${w.colon}${item.href}`).join('\n');
  };
  return [
    ...body.map(block).filter((b) => b !== ''),
    '--',
    footer.map(block).join('\n'),
  ].join('\n\n') + '\n';
}

// The web app's colours (apps/web/src/app/globals.css): its accent, text
// and borders. Inline styles and tables only, which every mail client
// keeps; no image, web font or stylesheet.
const ACCENT = '#0f6b6b';
const TEXT = '#1f2933';
const MUTED = '#52606d';
const BORDER = '#d9e2ec';
const PAGE = '#eef2f5';
const FONT = 'Arial,Helvetica,sans-serif';
const LINK_STYLE = `color:${ACCENT};text-decoration:underline`;

/**
 * The HTML body: a card on a soft background, headed by the organization's
 * name, its main link as a button, and the footer under the card. Tables
 * and inline styles, so that it holds in every mail client; mirrored by
 * `dir` and `align` for a right-to-left language (mail clients do not all
 * know logical properties).
 */
function renderHtml(
  subject: string,
  body: Paragraph[],
  footer: Paragraph[],
  locale: Locale,
  w: Wording,
  organization: string,
) {
  const start = w.dir === 'rtl' ? 'right' : 'left';
  const block = (p: Paragraph, small = false) => {
    const style = small
      ? ` style="margin:0 0 8px;font-size:12px;line-height:1.5;color:${MUTED};text-align:${start}"`
      : ` style="margin:0 0 16px;text-align:${start}"`;
    if (p.kind === 'text') return `<p${style}>${escapeHtml(p.text)}</p>`;
    if (p.kind === 'code') {
      // Always left to right, so aligned left whatever the language.
      return `<p dir="ltr" style="margin:0 0 16px;padding:12px;background:${PAGE};border-radius:6px;font-family:monospace;font-size:14px;word-break:break-all;text-align:left">${escapeHtml(p.text)}</p>`;
    }
    if (p.kind === 'link') {
      if (small) return `<p${style}><a href="${escapeHtml(p.href)}" style="color:${MUTED};text-decoration:underline">${escapeHtml(p.text)}</a></p>`;
      // The main link: a button, as a table cell, which Outlook draws too
      // (it ignores padding on a link, so the cell has it as well). Placed
      // at the start by the cell around it, not floated.
      return [
        `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 24px"><tr><td align="${start}">`,
        `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate">`,
        `<tr><td bgcolor="${ACCENT}" style="background:${ACCENT};border-radius:6px;padding:12px 24px">`,
        `<a href="${escapeHtml(p.href)}" style="display:inline-block;font-family:${FONT};font-size:15px;font-weight:bold;line-height:1.2;color:#ffffff;text-decoration:none">${escapeHtml(p.text)}</a>`,
        '</td></tr></table>',
        '</td></tr></table>',
      ].join('');
    }
    if (p.items.length === 0) return '';
    // Indented by the margin, which Outlook keeps (it drops list padding).
    return `<ul style="margin:0 0 16px;margin-${start}:24px;padding:0">${p.items
      .map(
        (item) =>
          // Isolates as well as <bdi>, which Outlook does not know.
          `<li><a href="${escapeHtml(item.href)}" style="${LINK_STYLE}"><bdi dir="ltr">${LRI}${escapeHtml(item.label)}${PDI}</bdi></a>${item.overdue ? ` (${escapeHtml(w.overdue)})` : ''}</li>`,
      )
      .join('')}</ul>`;
  };
  return [
    '<!DOCTYPE html>',
    `<html lang="${locale}" dir="${w.dir}">`,
    '<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(subject)}</title></head>`,
    `<body dir="${w.dir}" style="margin:0;padding:0;background:${PAGE};color:${TEXT};font-family:${FONT};font-size:15px;line-height:1.6">`,
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${PAGE}" style="background:${PAGE}"><tr><td align="center" style="padding:32px 16px">`,
    // Outlook on Windows ignores max-width: a fixed width for it alone.
    '<!--[if mso]><table role="presentation" width="560" align="center" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->',
    // `lang` and `dir` here too: Gmail drops those of <html> and <body>.
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" lang="${locale}" dir="${w.dir}" style="max-width:560px;border-collapse:separate">`,
    // The header: whose email it is, on the accent's band.
    `<tr><td bgcolor="${ACCENT}" style="background:${ACCENT};border-radius:8px 8px 0 0;padding:20px 32px;text-align:${start}">`,
    // A Latin name in right-to-left text keeps its own punctuation in place.
    `<div style="font-family:${FONT};font-size:18px;font-weight:bold;line-height:1.3;color:#ffffff">${w.dir === 'rtl' ? `${FSI}${escapeHtml(organization)}${PDI}` : escapeHtml(organization)}</div>`,
    `<div style="font-family:${FONT};font-size:12px;line-height:1.4;color:#cfe7e4">Trustline</div>`,
    '</td></tr>',
    // The message.
    `<tr><td bgcolor="#ffffff" style="background:#ffffff;border:1px solid ${BORDER};border-top:none;border-radius:0 0 8px 8px;padding:32px;text-align:${start};font-family:${FONT};font-size:15px;line-height:1.6;color:${TEXT}">`,
    ...body.map((p) => block(p)),
    '</td></tr>',
    // The footer, under the card.
    `<tr><td style="padding:20px 32px 0;text-align:${start}">`,
    ...footer.map((p) => block(p, true)),
    '</td></tr>',
    '</table>',
    '<!--[if mso]></td></tr></table><![endif]-->',
    '</td></tr></table>',
    '</body></html>',
  ].join('\n');
}
