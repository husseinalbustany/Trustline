/**
 * Everything an email or an unsubscribe page says, in one language. Every
 * language has exactly these keys (the type holds them to it) and the same
 * placeholders in each text (wording.spec.ts). Counts are written as
 * "label: number", so that no language needs plural forms.
 *
 * Placeholders, in braces: {reference} an incident's reference, {number} a
 * document's number, {version} a version number, {organization} the
 * organization's own name, {count}, {overdue} and {people} counts, {days} a
 * number of days in its plural form (from `days`), {day} a
 * day, {hash} the seal of the audit chain's head (decision 5 of the audit
 * trail), {code} a one-time sign-in code. Nothing else is ever put into
 * these texts.
 */
export type Wording = {
  /** The direction the language is written in. */
  dir: 'ltr' | 'rtl';
  /** Opens every email. Names nobody. */
  greeting: string;
  /** The link to the item. */
  open: string;
  /**
   * Between a label and what follows it on a line of the plain text (a
   * link, a reference): ": ", or in French "\u00a0: " (regression 2, D5).
   */
  colon: string;
  /** Said after a reference whose deadline has passed. */
  overdue: string;
  /**
   * A number of days, in each plural form of the language (Intl.PluralRules
   * categories), for the one sentence that names a duration instead of a
   * "label: number" count: {count} the number. Put into a text as {days}
   * (language review 23, item 9).
   */
  days: { zero: string; one: string; two: string; few: string; many: string; other: string };
  immediate: {
    incident_reported: { subject: string; body: string };
    incident_handed_over: { subject: string; body: string };
    sentinel_flagged: { subject: string; body: string };
    incident_assigned: { subject: string; body: string };
    sign_off_requested: { subject: string; body: string };
    document_step_review: { subject: string; body: string };
    document_step_approve: { subject: string; body: string };
    review_approval_requested: { subject: string; body: string };
    signing_pin_set: { subject: string; body: string };
    signing_pin_changed: { subject: string; body: string };
    /** The person's password changed through a link (security review 40, S2). */
    password_changed: { subject: string; body: string };
    /** An administrator reset the person's two-factor sign-in. */
    two_factor_reset: { subject: string; body: string };
    signing_pin_reset: { subject: string; body: string };
    signing_pin_locked: { subject: string; body: string };
    /** A full data export (docs/specs/data-export.md): names nobody. */
    data_export_requested: { subject: string; body: string };
    data_export_approved: { subject: string; body: string };
    data_export_refused: { subject: string; body: string };
    data_export_cancelled: { subject: string; body: string };
    data_export_lapsed: { subject: string; body: string };
    data_export_ready: { subject: string; body: string };
    data_export_downloaded: { subject: string; body: string };
    data_export_failed: { subject: string; body: string };
    /** The contract ends on {day}: its data can be exported first. */
    contract_ending: { subject: string; body: string };
    /** The week's head of the audit chain: {count} its number, {hash} its seal. */
    audit_chain_head: { subject: string; body: string; keep: string };
    risk_escalated: { subject: string; body: string };
    risk_step_assigned: { subject: string; body: string };
    report_pack_to_sign: { subject: string; body: string };
    committee_minutes_to_sign: { subject: string; body: string };
    /** {reference} the meeting's, {day} its day. */
    committee_meeting_scheduled: { subject: string; body: string };
    committee_meeting_tomorrow: { subject: string; body: string };
    committee_minutes_signed: { subject: string; body: string };
    training_session_changed: { subject: string; body: string };
    training_session_cancelled: { subject: string; body: string };
    investigation_step_assigned: { subject: string; body: string };
    /** A sentinel event, {reference}, with no investigation yet. */
    sentinel_without_investigation: { subject: string; body: string };
    /** The same once its deadline, {day}, has passed. */
    sentinel_untracked_past_deadline: { subject: string; body: string };
    /** An action found not effective, nothing more to be done: {reference} the action's. */
    action_not_effective: { subject: string; body: string };
    provider_aoc_expired: { subject: string; body: string };
    provider_review_overdue: { subject: string; body: string };
    incident_notice_overdue: { subject: string; body: string };
    /** {reference} the check's, {day} its due day. */
    control_check_due: { subject: string; body: string };
    control_check_overdue: { subject: string; body: string };
    control_check_review_due: { subject: string; body: string };
    /** {reference} the check's, {day} the day it was performed, {days} the days allowed for the signature. */
    control_check_review_overdue: { subject: string; body: string };
    /** {reference} the key's or certificate's, {day} its end date. */
    inventory_crypto_expiring: { subject: string; body: string };
    inventory_crypto_expired: { subject: string; body: string };
  };
  /** The weekly email to those who manage risks. */
  weeklyTraining: { subject: string; body: string; overdue: string; open: string };
  /** The weekly email to those who manage investigations. */
  /** {count}: investigations overdue; then sentinel events past their deadline with no investigation. */
  weeklyInvestigations: { subject: string; subjectUntracked: string; subjectBoth: string; body: string; overdue: string; untracked: string; open: string };
  /** The weekly count of overdue actions: {count} how many, then {count} the escalation days. */
  weeklyActions: { subject: string; body: string; overdue: string; days: string; open: string };
  /** A committee pack still a draft: {number} its number, {count} the days since it was drafted. */
  weeklyPackUnsent: { subject: string; body: string; days: string; open: string };
  weeklyRisks: {
    subject: string;
    body: string;
    reviewsOverdue: string;
    actionsOverdue: string;
    stepsOverdue: string;
    open: string;
  };
  /** An external reviewer's one-time code: {code}, valid {count} minutes. */
  /** A risk's bands, as a risk email names one (language review 12). */
  bands: { low: string; medium: string; high: string; extreme: string };
  signInCode: { subject: string; body: string; expires: string; footer: string };
  /**
   * A test message Trustline's staff send through a client's mail service
   * (docs/specs/email.md, "Per-client mail delivery"): {organization}.
   */
  connectionTest: { subject: string; body: string; footer: string };
  /** A link to set a new password, asked for by an administrator; {count} hours. */
  passwordReset: { subject: string; body: string; open: string; expires: string };
  /** A new-password link the person asked for ("forgot password"): {organization}, {count} minutes. */
  passwordResetSelf: { subject: string; body: string; open: string; expires: string };
  /** A first sign-in link from a staff import: {organization} that added the person, {count} hours. */
  invitation: { subject: string; body: string; open: string; expires: string };
  weekly: {
    subject: string;
    body: string;
    overdue: string;
    people: string;
    open: string;
    /** With no acknowledgement overdue, only approval steps. */
    stepsSubject: string;
    /** With both acknowledgements and approval steps overdue (language review 8, A3). */
    bothSubject: string;
    /** The link to the overdue steps (language review 8, M6). */
    openSteps: string;
    stepsBody: string;
    stepsOverdue: string;
  };
  daily: {
    subject: string;
    intro: string;
    acknowledge: string;
    approve: string;
    stepsOverdue: string;
    reviews: string;
    incidents: string;
    incidentsOverdue: string;
    riskReviews: string;
    actionsDue: string;
    riskProposals: string;
    riskSteps: string;
    trainingDue: string;
    trainingExpiring: string;
    trainingSessions: string;
    trainingToSignOff: string;
    trainingOutOfAttempts: string;
    trainingRevised: string;
    /** Effectiveness checks of completed actions waiting on the person. */
    checksDue: string;
    /** Providers whose AOC or yearly review is due within 30 days, or past. */
    providers: string;
    more: string;
    open: string;
  };
  footer: {
    /** In the weekly seal's email, instead of a link to switch it off. */
    alwaysAuditSeal: string;
    member: string;
    noDetails: string;
    unsubscribeImmediate: string;
    unsubscribeDigest: string;
    preferences: string;
  };
  page: {
    title: string;
    confirmImmediate: string;
    confirmDigest: string;
    button: string;
    doneImmediate: string;
    doneDigest: string;
    turnBackOn: string;
    /** On the immediate emails' pages: what always goes (business decision 4). */
    alwaysOn: string;
    invalid: string;
  };
};
