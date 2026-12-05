import type { NotificationData } from '../database/schema.js';
import type { NotificationKind } from '../incidents/notifier.js';
import type { EmailSwitch } from './unsubscribe-token.js';

export type EmailCategory = 'immediate' | 'daily_digest' | 'weekly_digest';

/** What happened to a full data export, as its notification says (`data.change`). */
export const DATA_EXPORT_CHANGES = ['requested', 'approved', 'refused', 'cancelled', 'lapsed', 'ready', 'downloaded', 'failed'] as const;
export type DataExportChange = (typeof DATA_EXPORT_CHANGES)[number];

/**
 * The notifications sent by email at once, and on what condition
 * (docs/specs/email.md, section 1, which says why each cannot wait):
 * `serious` only when the incident is serious as it stands when the
 * notification is written. Every other kind is in-app only, or reaches the
 * person through the daily digest.
 */
export const IMMEDIATE: Partial<Record<NotificationKind, 'always' | 'serious' | 'extreme'>> = {
  incident_reported: 'serious',
  incident_handed_over: 'serious',
  sentinel_flagged: 'always',
  incident_assigned: 'always',
  sign_off_requested: 'always',
  document_step_assigned: 'always',
  // A "no change" review awaiting the Approving authority's signature
  // (business decision 6): as an approval step assigned to them.
  review_approval_requested: 'always',
  // The person's own signing PIN set, changed, reset or locked (security
  // review 11): so that a change they did not make is seen.
  signing_pin_changed: 'always',
  signing_pin_locked: 'always',
  // Their password changed through a link (security review 40, S2): so that
  // a change they did not make is seen.
  password_changed: 'always',
  // An administrator reset their two-factor sign-in: a reset they did not ask for is seen.
  two_factor_reset: 'always',
  // The week's head of the audit chain, to the Administrators (decision 5
  // of the audit trail): a copy of it outside Trustline's hands.
  audit_chain_head: 'always',
  // A full data export asked for, approved, made or downloaded: something
  // an administrator must know the same day (docs/specs/data-export.md).
  data_export_changed: 'always',
  // The contract ends in 90, 30 or 7 days: its data can be exported first.
  contract_ending: 'always',
  // A risk put before a committee in the band Extreme (risk management,
  // "Notifications and email"): the committee and the owner, at once. The
  // person may switch it off (business decision 16).
  risk_escalated: 'extreme',
  // An acceptance or closure step that becomes someone's: an approval step,
  // as for documents.
  risk_step_assigned: 'always',
  // A committee pack waits for the chair's signature: as an approval step.
  report_pack_to_sign: 'always',
  // A committee's minutes wait for the chair's signature: as an approval
  // step (docs/specs/committees.md, decision 9).
  committee_minutes_to_sign: 'always',
  // A meeting planned or moved, the day before, and its minutes signed:
  // in-app and by email (docs/specs/committees.md, item 9).
  committee_meeting_scheduled: 'always',
  committee_meeting_tomorrow: 'always',
  committee_minutes_signed: 'always',
  // A training session moved or cancelled (docs/specs/training.md,
  // "Notifications and email"): to its list and trainers, at once, since a
  // person may come to a session that moved. The person may switch it off.
  training_session_changed: 'always',
  // A step of an investigation report's approval that becomes someone's
  // (docs/specs/investigations.md): an approval step, as for documents.
  investigation_step_assigned: 'always',
  // A sentinel event with no investigation some days after it was
  // reported, and again once its deadline has passed (quality review 6, I1;
  // quality review 7; language review 18): to those who manage
  // investigations over it, at once.
  sentinel_without_investigation: 'always',
  sentinel_untracked_past_deadline: 'always',
  // A check found an action not effective and nothing more is to be done
  // (quality review 7): to the source's managers, the same day.
  action_not_effective: 'always',
  // A provider's AOC expired, or its yearly review overdue (third-party
  // providers, decision 6): a finding at assessment, the same day.
  provider_aoc_expired: 'always',
  provider_review_overdue: 'always',
  // A card brand, acquirer, bank or authority not told in time
  // (incident-notifications.md): the same day.
  incident_notice_overdue: 'always',
  // The compliance calendar's reminders, and a performed check left
  // unsigned (quality review 10, item 7): a missed or unsigned quarter of
  // 12.4.2 is a finding. Each once per occurrence.
  control_check_due: 'always',
  control_check_overdue: 'always',
  control_check_review_due: 'always',
  control_check_review_overdue: 'always',
  // A key or certificate near or past its end date (quality review 10,
  // item 5): to its owner, who rarely signs in. Once per end date.
  inventory_crypto_expiring: 'always',
  inventory_crypto_expired: 'always',
};

export type ImmediateKind =
  | 'incident_reported'
  | 'incident_handed_over'
  | 'sentinel_flagged'
  | 'incident_assigned'
  | 'sign_off_requested'
  | 'document_step_assigned'
  | 'review_approval_requested'
  | 'signing_pin_changed'
  | 'signing_pin_locked'
  | 'password_changed'
  | 'two_factor_reset'
  | 'audit_chain_head'
  | 'data_export_changed'
  | 'contract_ending'
  | 'risk_escalated'
  | 'risk_step_assigned'
  | 'report_pack_to_sign'
  | 'committee_minutes_to_sign'
  | 'committee_meeting_scheduled'
  | 'committee_meeting_tomorrow'
  | 'committee_minutes_signed'
  | 'training_session_changed'
  | 'investigation_step_assigned'
  | 'sentinel_without_investigation'
  | 'sentinel_untracked_past_deadline'
  | 'action_not_effective'
  | 'provider_aoc_expired'
  | 'provider_review_overdue'
  | 'incident_notice_overdue'
  | 'control_check_due'
  | 'control_check_overdue'
  | 'control_check_review_due'
  | 'control_check_review_overdue'
  | 'inventory_crypto_expiring'
  | 'inventory_crypto_expired';

export const IMMEDIATE_KINDS = Object.keys(IMMEDIATE) as ImmediateKind[];

/** The notifications sent by email as the weekly digest. */
export const WEEKLY: NotificationKind[] = ['acknowledgements_overdue_digest', 'risks_overdue_digest', 'training_overdue_digest', 'investigations_overdue_digest', 'actions_overdue_digest', 'report_pack_unsent'];

/** Which email a notification is sent as, if any. */
export function categoryOf(
  kind: NotificationKind,
  data: NotificationData,
): EmailCategory | null {
  const rule = IMMEDIATE[kind];
  if (rule === 'always') return 'immediate';
  if (rule === 'serious') return data.serious === true ? 'immediate' : null;
  if (rule === 'extreme') return data.band === 'extreme' ? 'immediate' : null;
  if (WEEKLY.includes(kind)) return 'weekly_digest';
  return null;
}

/** The person's switch that governs an email of this category. */
export const switchOf = (category: EmailCategory): EmailSwitch =>
  category === 'immediate' ? 'immediate' : 'digest';

/**
 * What is still emailed while the subscription is suspended: safety work,
 * meaning everything about incidents and documents to acknowledge. Approval
 * steps and reviews wait: they cannot be decided until it is active again.
 */
export const SAFETY_WHILE_SUSPENDED: NotificationKind[] = [
  'incident_reported',
  'incident_handed_over',
  'sentinel_flagged',
  'incident_assigned',
  'sign_off_requested',
  'acknowledgements_overdue_digest',
  // About the person's own signing PIN: never held back.
  'signing_pin_changed',
  'signing_pin_locked',
  'password_changed',
  'two_factor_reset',
  // Evidence of the audit trail: never held back.
  'audit_chain_head',
  // Exporting stays open while suspended (data export, decision 6).
  'data_export_changed',
  'contract_ending',
  // An extreme risk put before a committee is safety work.
  'risk_escalated',
  // Signing a session already planned stays open while suspended
  // (training, decision 21): its people are told when it moves.
  'training_session_changed',
  // A sentinel event with no investigation is safety work.
  'sentinel_without_investigation',
  'sentinel_untracked_past_deadline',
  // Committees go on meeting while suspended (they are core).
  'committee_meeting_scheduled',
  'committee_meeting_tomorrow',
  'committee_minutes_signed',
  // An action found not to work, with nothing more to be done: safety work.
  'action_not_effective',
  // A provider handling account data without a valid attestation, or
  // unreviewed: security work, whatever the subscription.
  'provider_aoc_expired',
  'provider_review_overdue',
  // A compromise's outside deadlines: incident work.
  'incident_notice_overdue',
  // The compliance calendar and the inventory's keys and certificates
  // (quality review 10, items 5 and 7): security work, as providers, since
  // a missed quarter or an expired certificate is a finding whatever the
  // subscription.
  'control_check_due',
  'control_check_overdue',
  'control_check_review_due',
  'control_check_review_overdue',
  'inventory_crypto_expiring',
  'inventory_crypto_expired',
];

/**
 * What is still emailed during a cancelled client's exit window, when only
 * its holders of `data.export` may sign in: the exports themselves.
 */
export const OPEN_IN_EXIT_WINDOW: NotificationKind[] = ['data_export_changed'];

/**
 * Sent even when the organization switched its emails off (security review
 * 19, L8): a full export of its data, and its contract's last days to make
 * one.
 */
export const ALWAYS_SENT: NotificationKind[] = ['data_export_changed', 'contract_ending'];

/**
 * The immediate emails some people may not switch off (business decision
 * 4): the people others rely on. Serious-incident and sentinel alerts to
 * those who triage, and approval steps (a "no change" review included) to
 * those assigned them. The organization's switch still stops everything.
 */
export const COMPULSORY_FOR_TRIAGERS: NotificationKind[] = [
  'incident_reported',
  'incident_handed_over',
  'sentinel_flagged',
];
export const COMPULSORY_FOR_ASSIGNEES: NotificationKind[] = [
  'document_step_assigned',
  'review_approval_requested',
  'risk_step_assigned',
  'report_pack_to_sign',
  'committee_minutes_to_sign',
  'investigation_step_assigned',
];
/**
 * Security notices about the person's own signing PIN, for everyone; and
 * the week's head of the audit chain, which goes to Administrators only and
 * which they may not switch off (decided with the audit trail).
 */
export const COMPULSORY_FOR_EVERYONE: NotificationKind[] = [
  'signing_pin_changed',
  'signing_pin_locked',
  'password_changed',
  'two_factor_reset',
  'audit_chain_head',
  // To those who may export or manage the settings only: a full export of
  // everything is not to be missed.
  'data_export_changed',
  'contract_ending',
];

/** What the preferences answer says is always on, and why. */
export type AlwaysOn = {
  emails: 'serious_incident_alerts' | 'approval_steps';
  reason: 'triages' | 'decides_approval_steps';
};

