import type { Wording } from './types.js';

export const en: Wording = {
  dir: 'ltr',
  greeting: 'Hello,',
  open: 'Open in Trustline',
  colon: ': ',
  overdue: 'overdue',
  days: {
    zero: '{count} days',
    one: '{count} day',
    two: '{count} days',
    few: '{count} days',
    many: '{count} days',
    other: '{count} days',
  },
  immediate: {
    incident_reported: {
      subject: 'Serious incident reported: {reference}',
      body: 'A serious incident, {reference}, has been reported in an area you triage.',
    },
    incident_handed_over: {
      subject: 'Serious incident handed to your department: {reference}',
      body: 'A serious incident, {reference}, has been handed to a department you handle.',
    },
    sentinel_flagged: {
      subject: 'Incident {reference} is now a sentinel event',
      body: 'Incident {reference} has been marked as a sentinel event. Closing it will need a second person’s sign-off.',
    },
    incident_assigned: {
      subject: 'Incident {reference} is assigned to you',
      body: 'Incident {reference} has been assigned to you.',
    },
    sign_off_requested: {
      subject: 'Sign-off requested: incident {reference}',
      body: 'Incident {reference} is waiting for a second person to sign off its closure. You can sign it off.',
    },
    document_step_review: {
      subject: 'Document {number} awaits your review',
      body: 'Document {number}, version {version}, awaits your review.',
    },
    document_step_approve: {
      subject: 'Document {number} awaits your approval',
      body: 'Document {number}, version {version}, awaits your approval.',
    },
    review_approval_requested: {
      subject: 'Document {number}: a review with no change awaits your signature',
      body: 'The owner of document {number} has confirmed at its periodic review that it needs no change. Its next review date moves once you sign.',
    },
    signing_pin_set: {
      subject: 'Your signing PIN was set',
      body: 'A signing PIN was set for your account in Trustline, and your other sessions were signed out. If it was not you, tell your administrator at once.',
    },
    signing_pin_changed: {
      subject: 'Your signing PIN was changed',
      body: 'The signing PIN of your account in Trustline was changed, and your other sessions were signed out. If it was not you, tell your administrator at once.',
    },
    signing_pin_reset: {
      subject: 'Your signing PIN was reset',
      body: 'An administrator reset the signing PIN of your account in Trustline, and you were signed out. Sign in again to set a new one.',
    },
    two_factor_reset: {
      subject: 'Your two-factor sign-in was reset',
      body: 'An administrator reset the two-factor sign-in of your Trustline account: your authenticator app and recovery codes no longer work, and every session you had was signed out. If you asked for it, set it up again at your next sign-in. If you did not, tell your administrator at once.',
    },
    password_changed: {
      subject: 'Your Trustline password was changed',
      body: 'The password of your Trustline account was just changed with a password link, and every session you had was signed out. If it was you, there is nothing to do. If it was not, tell your administrator at once: someone else may have used the link.',
    },
    signing_pin_locked: {
      subject: 'Signing with your PIN is locked',
      body: 'After too many wrong signing PINs, signing with your PIN in Trustline is locked, and the session they were entered in was signed out. Ask your administrator to reset your PIN; if it was not you, say so.',
    },
    data_export_requested: {
      subject: "A full export of your organization’s data was requested",
      body: "A full export of your organization’s data was requested. It needs a second person’s approval before it is made. Open Trustline to see who asked. If you do not expect it, refuse it there.",
    },
    data_export_approved: {
      subject: "A full export of your organization’s data was approved",
      body: "A full export of your organization’s data was approved and is being made. Open Trustline to see who approved it.",
    },
    data_export_refused: {
      subject: "A full export of your organization’s data was refused",
      body: "A request for a full export of your organization’s data was refused. Nothing was made. Open Trustline to see why.",
    },
    data_export_cancelled: {
      subject: "A full export of your organization’s data was cancelled",
      body: "A request for a full export of your organization’s data was cancelled by the person who asked. Nothing was made.",
    },
    data_export_lapsed: {
      subject: "A request for a full data export lapsed",
      body: "A request for a full export of your organization’s data was not approved within 7 days, and has lapsed. Nothing was made.",
    },
    data_export_ready: {
      subject: "A full export of your organization’s data is ready",
      body: "A full export of your organization’s data is ready. The person who asked and the approver can download it in Trustline, up to 5 times within 7 days.",
    },
    data_export_downloaded: {
      subject: "A full export of your organization’s data was downloaded",
      body: "A full export of your organization’s data was downloaded. Open Trustline to see who downloaded it.",
    },
    data_export_failed: {
      subject: "A full export of your organization’s data could not be made",
      body: "A full export of your organization’s data could not be made. Trustline tried more than once. You can ask for a new one.",
    },
    contract_ending: {
      subject: "Your organization’s contract ends on {day}",
      body: "Your organization’s contract with Trustline ends on {day}. You can export its data before then, from Administration, “Data export”.",
    },
    audit_chain_head: {
      subject: 'This week’s seal of your audit trail',
      body: 'Your organization’s audit trail was checked on {day} and is unbroken up to entry {count}. The seal of that entry is:',
      keep: 'Keep this email: if any entry up to that one were ever changed, removed or added afterwards, this seal would no longer match.',
    },
    risk_escalated: {
      subject: 'Extreme risk escalated: {reference}',
      body: 'Risk {reference}, in the band {band}, has been escalated to a committee. You receive this because you sit on it or own the risk. Open it in Trustline to see why.',
    },
    risk_step_assigned: {
      subject: 'Waiting for your decision: risk {reference}',
      body: 'A step of the acceptance or closure of risk {reference} is waiting for your decision.',
    },
    report_pack_to_sign: {
      subject: 'Waiting for your signature: committee pack {number}',
      body: 'Committee pack {number} has been sent to you, as the committee’s chair, to sign. Open it in Trustline to read it and sign it, or send it back.',
    },
    committee_meeting_scheduled: {
      subject: "Committee meeting {reference} on {day}",
      body: "Committee meeting {reference} is planned for {day}. You receive this because you sit on the committee. Open it in Trustline to see the agenda.",
    },
    committee_meeting_tomorrow: {
      subject: "Committee meeting {reference} is tomorrow",
      body: "Committee meeting {reference} takes place tomorrow, {day}. Open it in Trustline to see the agenda and the actions to follow up.",
    },
    committee_minutes_signed: {
      subject: "Minutes {reference} signed",
      body: "The minutes of committee meeting {reference} on {day} have been signed. You receive this because you attended. Open them in Trustline to read them and see the actions that follow from them.",
    },
    committee_minutes_to_sign: {
      subject: 'Waiting for your signature: minutes {reference}',
      body: 'The minutes of committee meeting {reference} on {day} have been sent to you, as the committee’s chair, to sign. Open them in Trustline to read them and sign them, or send them back.',
    },
    training_session_changed: {
      subject: 'Training session {reference} has changed',
      body: 'The time or place of training session {reference} ({code}) has changed. You receive this because you are on its list or teach it. Open it in Trustline to see when and where it is now.',
    },
    training_session_cancelled: {
      subject: 'Training session {reference} is cancelled',
      body: 'Training session {reference} ({code}) is cancelled. You receive this because you are on its list or teach it.',
    },
    investigation_step_assigned: {
      subject: "Waiting for your decision: investigation {reference}",
      body: "A step of the approval of the report of investigation {reference} is waiting for your decision. Open it in Trustline to read the report and approve it or return it, with your signature.",
    },
    sentinel_without_investigation: {
      subject: "Sentinel event {reference}: no investigation yet",
      body: "Sentinel event {reference} has no investigation yet. You receive this because you manage investigations for its unit.",
    },
    sentinel_untracked_past_deadline: {
      subject: "Sentinel event {reference}: deadline passed with no investigation",
      body: "The deadline for investigating sentinel event {reference} was {day}. It has passed and there is still no investigation. You receive this because you manage investigations for its unit.",
    },
    action_not_effective: {
      subject: "Action {reference} was not effective",
      body: "The effectiveness check of action {reference} found it not effective, and no further action was chosen. You receive this because you manage its source. Open it in Trustline to decide whether more is needed.",
    },
    provider_aoc_expired: {
      subject: 'Provider {reference}: its Attestation of Compliance has expired',
      body: 'The PCI DSS Attestation of Compliance of provider {reference} expired on {day}. Its compliance needs checking again (PCI DSS 12.8.4). You receive this because you look after providers.',
    },
    provider_review_overdue: {
      subject: 'Provider {reference}: yearly review overdue',
      body: 'The yearly review of provider {reference} was due on {day} and has not been recorded. You receive this because you look after providers.',
    },
    incident_notice_overdue: {
      subject: 'Incident {reference}: an external notification is overdue',
      body: 'An external notification that incident {reference} requires (a card brand, an acquirer, a customer bank or an authority) has passed its due time and is not recorded as sent. Open the incident in Trustline to record it.',
    },
    control_check_due: {
      subject: "Control check {reference} is due on {day}",
      body: "Control check {reference} is due on {day} and has not been performed yet. You receive this because you perform it. Open it in Trustline to record the result.",
    },
    control_check_overdue: {
      subject: "Control check {reference} is overdue",
      body: "Control check {reference} was due on {day} and has not been performed. A missed check is a finding at assessment. You receive this because you perform it or manage compliance.",
    },
    control_check_review_due: {
      subject: "Control check {reference}: waiting for your signature",
      body: "Control check {reference} has been performed and is waiting for your review and signature. Until it is signed it is not evidence. You receive this because you review it.",
    },
    control_check_review_overdue: {
      subject: "Control check {reference}: still not signed",
      body: "Control check {reference} was performed on {day} and has waited more than {days} for its reviewer's signature. Until it is signed it is not evidence. You receive this because you review it or manage compliance.",
    },
    inventory_crypto_expiring: {
      subject: "Key or certificate {reference} reaches its end date on {day}",
      body: "Key or certificate {reference} in the PCI inventory reaches its end date (expiry or crypto-period) on {day}. Renew or replace it before then, and record the new end date in Trustline. You receive this because you own it or keep the inventory.",
    },
    inventory_crypto_expired: {
      subject: "Key or certificate {reference} has reached its end date",
      body: "Key or certificate {reference} in the PCI inventory reached its end date (expiry or crypto-period) on {day} and is still recorded as in use. Replace or retire it, and record that in Trustline. You receive this because you own it or keep the inventory.",
    },
  },
  bands: { low: 'Low', medium: 'Medium', high: 'High', extreme: 'Extreme' },
  passwordResetSelf: {
    subject: "Reset your Trustline password",
    body: "Someone asked to reset the password of your Trustline account at {organization}. If it was you, set a new password with this link. If it was not, ignore this email: your password stays as it is.",
    open: "Set a new password",
    expires: "The link can be used once, within {count} minutes. Do not give it to anyone. Setting a new password signs you out everywhere you are signed in.",
  },
  invitation: {
    subject: "Invitation to Trustline: set your password",
    body: "{organization} has given you access to Trustline. Set your password with this link to sign in for the first time.",
    open: "Set your password",
    expires: "The link can be used once, within {count} hours. Do not give it to anyone. If you did not expect it, tell your organization.",
  },
  passwordReset: {
    subject: "Set a new password for Trustline",
    body: "An administrator of your organization asked for you to set a new password for Trustline. Your password stays as it is until you set a new one with this link.",
    open: "Set a new password",
    expires: "The link can be used once, within {count} hours. Do not give it to anyone. If you did not expect it, tell your organization, and sign in as usual: nothing has changed.",
  },
  signInCode: {
    subject: 'Your Trustline sign-in code',
    body: 'Your sign-in code is {code}.',
    expires: 'It can be used once, within {count} minutes. Do not give it to anyone. If you did not just try to sign in, someone else knows your password: tell the organization that gave you access.',
    footer: 'You receive this email because {organization} gave you access to Trustline as an external reviewer.',
  },
  connectionTest: {
    subject: 'Trustline test message',
    body: 'This is a test message from Trustline. Trustline’s team sent it to check that email from {organization} reaches this address. Nothing needs to be done.',
    footer: 'You receive this email because a member of Trustline’s team sent a test message to this address.',
  },
  weekly: {
    subject: 'Overdue acknowledgements this week',
    body: 'Some people in your teams have not acknowledged documents by their due date.',
    overdue: 'Acknowledgements overdue: {overdue}',
    people: 'People concerned: {people}',
    open: 'See who in Trustline',
    stepsSubject: 'Approval steps overdue this week',
    bothSubject: 'Overdue acknowledgements and approval steps this week',
    openSteps: 'See the overdue steps in Trustline',
    stepsBody: 'Some approval steps of the documents you manage have passed their due date.',
    stepsOverdue: 'Approval steps overdue: {count}',
  },
  weeklyInvestigations: {
    subject: "Investigations overdue",
    subjectUntracked: "Sentinel events with no investigation",
    subjectBoth: "Investigations overdue and sentinel events with no investigation",
    body: "This is the weekly count, in your reach, of investigations past their due date and of sentinel events past their deadline with no investigation.",
    overdue: "Investigations overdue: {count}",
    untracked: "Sentinel events past their deadline with no investigation: {count}",
    open: "See the overdue investigations",
  },
  weeklyPackUnsent: {
    subject: "Committee pack {number} is still a draft",
    body: "Committee pack {number} was drafted and has not been sent to its committee's chair yet. You receive this because you prepare committee packs.",
    days: "Days since it was drafted: {count}",
    open: "Open the pack",
  },
  weeklyActions: {
    subject: "Actions overdue",
    body: "This is the weekly count of actions in your units that are well past their due date.",
    overdue: "Actions overdue: {count}",
    days: "Counted when overdue by more than {count} days.",
    open: "See the overdue actions",
  },
  weeklyTraining: {
    subject: 'Training overdue this week',
    body: 'Some people in your teams have mandatory training overdue or expired.',
    overdue: 'Overdue or expired: {count}',
    open: 'See who in Trustline',
  },
  weeklyRisks: {
    subject: 'Risk reviews and actions overdue this week',
    body: 'Some risks you manage have reviews or actions past their due date.',
    reviewsOverdue: 'Risk reviews overdue: {count}',
    actionsOverdue: 'Actions overdue: {count}',
    stepsOverdue: 'Acceptance and closure steps overdue: {count}',
    open: 'See the reviews due in Trustline',
  },
  daily: {
    subject: 'What waits for you in Trustline: {day}',
    intro: 'This is what waits for you today.',
    acknowledge: 'Documents to acknowledge: {count}',
    approve: 'Documents to review or approve: {count}',
    stepsOverdue: 'Approval steps overdue in the documents you manage: {count}',
    reviews: 'Periodic reviews due: {count}',
    incidents: 'Incidents assigned to you: {count}',
    incidentsOverdue: 'Of these, overdue: {count}',
    riskReviews: 'Risks to review: {count}',
    actionsDue: 'Actions due: {count}',
    trainingDue: 'Courses due: {count}',
    trainingExpiring: 'Training expiring within 60 days: {count}',
    trainingSessions: 'Training sessions in the next 7 days: {count}',
    trainingToSignOff: 'Training sessions to sign off: {count}',
    trainingOutOfAttempts: 'Courses where someone has used every quiz attempt: {count}',
    trainingRevised: 'Courses with a linked document revised since their current version: {count}',
    checksDue: 'Effectiveness checks to make: {count}',
    providers: 'Providers whose AOC expires or whose yearly review is due within 30 days, or has passed: {count}',
    riskProposals: 'Risks proposed for the register: {count}',
    riskSteps: 'Risk steps to decide: {count}',
    more: 'And {count} more in Trustline.',
    open: 'Open Trustline',
  },
  footer: {
    alwaysAuditSeal: 'Administrators are always sent the weekly seal of the audit trail by email, whatever their email settings.',
    member: 'You receive this email as a member of {organization} in Trustline.',
    noDetails: 'Emails from Trustline carry no details of the incident or document: sign in to see them.',
    unsubscribeImmediate: 'Stop these immediate emails',
    unsubscribeDigest: 'Stop these summary emails',
    preferences: 'Change your email preferences',
  },
  page: {
    title: 'Trustline emails',
    confirmImmediate: 'Stop receiving the immediate emails from Trustline?',
    confirmDigest: 'Stop receiving the daily and weekly summary emails from Trustline?',
    button: 'Stop these emails',
    doneImmediate: 'You will no longer receive the immediate emails.',
    doneDigest: 'You will no longer receive the summary emails.',
    turnBackOn: 'You can turn them back on in Trustline, in your email preferences.',
    alwaysOn: 'Alerts of serious incidents and sentinel events, for those who triage them, and approval steps assigned to you are always sent: others rely on them.',
    invalid: 'This link is not valid or has expired. You can change your email preferences in Trustline.',
  },
};
