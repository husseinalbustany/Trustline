import type { NotificationKind } from '../incidents/notifier.js';

/**
 * How each notification reaches its people beyond the app
 * (.branch-backups/contracts/notification-kinds.md, made from this list):
 *
 * - `immediate`, `immediate_if_serious`, `immediate_if_extreme`: an email
 *   at once (`IMMEDIATE` in kinds.ts);
 * - `weekly`: an email of its own, with the weekly emails (`WEEKLY`);
 * - `daily_digest`: in-app, and what it is about is listed in the person's
 *   morning digest (digest.service.ts), not the notification itself;
 * - `in_app`: in the app only, deliberately (`why`).
 *
 * A `Record` over every kind: a new kind does not compile until its channel
 * is decided. channels.spec.ts holds it to kinds.ts.
 */
export type Channel = 'immediate' | 'immediate_if_serious' | 'immediate_if_extreme' | 'weekly' | 'daily_digest' | 'in_app';

export const CHANNELS: Record<NotificationKind, { channel: Channel; to: string; why?: string }> = {
  // Incidents.
  incident_reported: { channel: 'immediate_if_serious', to: 'those who triage where it happened' },
  incident_assigned: { channel: 'immediate', to: 'the person it is assigned to' },
  incident_handed_over: { channel: 'immediate_if_serious', to: 'those newly covering it in the department it is handed to' },
  comment_added: { channel: 'in_app', to: 'those handling the incident, and its reporter for comments to them', why: 'conversation on a record; seen when it is opened' },
  status_changed: { channel: 'in_app', to: 'its reporter', why: 'progress for the reporter; never urgent' },
  sign_off_requested: { channel: 'immediate', to: 'those who may give the closure its second signature' },
  sign_off_decided: { channel: 'in_app', to: 'who asked for the sign-off', why: 'the outcome of their own request; seen on the incident' },
  due_soon: { channel: 'daily_digest', to: 'whoever the incident is assigned to', why: 'listed as incidents assigned to them' },
  overdue: { channel: 'daily_digest', to: 'whoever the incident is assigned to', why: 'listed as incidents assigned to them, overdue marked' },
  sentinel_flagged: { channel: 'immediate', to: 'those who may sign off its closure, triage everywhere, or view incidents for the whole organization' },
  public_form_paused: { channel: 'in_app', to: 'administrators', why: 'a setting change of the public form, seen in its settings' },
  sentinel_without_investigation: { channel: 'immediate', to: 'those who manage investigations over it' },
  sentinel_untracked_past_deadline: { channel: 'immediate', to: 'those who manage investigations over it' },
  // Documents.
  document_step_assigned: { channel: 'immediate', to: 'the step’s assignees' },
  document_returned: { channel: 'in_app', to: 'the version’s writer', why: 'docs/specs/email.md: in-app only; the draft to change is in their list' },
  document_approved: { channel: 'in_app', to: 'the version’s writer', why: 'docs/specs/email.md: in-app only' },
  document_published: { channel: 'in_app', to: 'the document’s owner', why: 'docs/specs/email.md: in-app only; acknowledgement asked is in the digest' },
  acknowledgement_assigned: { channel: 'daily_digest', to: 'its readers asked to acknowledge', why: 'listed as documents to acknowledge' },
  acknowledgement_due: { channel: 'daily_digest', to: 'whoever has not acknowledged', why: 'listed as documents to acknowledge' },
  acknowledgement_overdue: { channel: 'daily_digest', to: 'whoever has not acknowledged', why: 'listed as documents to acknowledge, overdue marked' },
  review_due: { channel: 'daily_digest', to: 'the document’s owner', why: 'listed as periodic reviews due' },
  review_overdue: { channel: 'daily_digest', to: 'the owner, and those who manage documents', why: 'listed as periodic reviews due' },
  document_step_overdue: { channel: 'daily_digest', to: 'the step’s assignees, and those who manage documents', why: 'listed as approval steps overdue' },
  document_publish_failed: { channel: 'in_app', to: 'who scheduled the publishing', why: 'docs/specs/email.md: in-app only' },
  acknowledgements_overdue_digest: { channel: 'weekly', to: 'those who manage documents' },
  document_owner_assigned: { channel: 'in_app', to: 'the new owner', why: 'reviews due reach them through the digest' },
  import_confirmation_due: { channel: 'in_app', to: 'the importer', why: 'listed on their import screens' },
  review_approval_requested: { channel: 'immediate', to: 'the approving authority' },
  review_returned: { channel: 'in_app', to: 'who asked for the "no change" review', why: 'the outcome of their own request' },
  review_approval_turned_off: { channel: 'in_app', to: 'administrators', why: 'a settings change' },
  policies_import_granted: { channel: 'in_app', to: 'the person granted it, and administrators', why: 'a settings change' },
  // The person and the client.
  email_turned_off: { channel: 'in_app', to: 'the person', why: 'about their own email, which they just turned off' },
  signing_pin_changed: { channel: 'immediate', to: 'the person' },
  signing_pin_locked: { channel: 'immediate', to: 'the person' },
  password_changed: { channel: 'immediate', to: 'the person' },
  two_factor_reset: { channel: 'immediate', to: 'the person' },
  audit_chain_broken: { channel: 'in_app', to: 'those who may see the audit trail', why: 'also in Trustline’s log and the status screen at once' },
  audit_entry_redacted: { channel: 'in_app', to: 'those who may see the audit trail', why: 'also in the trail itself, as its own entry' },
  audit_chain_head: { channel: 'immediate', to: 'administrators' },
  external_access_changed: { channel: 'in_app', to: 'administrators', why: 'a settings change, audited' },
  data_export_changed: { channel: 'immediate', to: 'holders of data.export' },
  data_export_granted: { channel: 'in_app', to: 'the person granted it', why: 'the request itself is emailed (data_export_changed)' },
  contract_ending: { channel: 'immediate', to: 'administrators and holders of data.export' },
  ai_provider_changed: { channel: 'in_app', to: 'administrators', why: 'a settings change' },
  ai_allowance_warning: { channel: 'in_app', to: 'administrators', why: 'shown on the AI settings until it changes' },
  ai_allowance_reached: { channel: 'in_app', to: 'administrators', why: 'shown on the AI settings until it changes' },
  ai_specialist_named: { channel: 'in_app', to: 'the person named', why: 'a settings change' },
  // Risks.
  risk_owner_assigned: { channel: 'in_app', to: 'the new owner', why: 'reviews due reach them through the digest' },
  risk_review_due: { channel: 'daily_digest', to: 'the owner', why: 'listed as risks to review' },
  risk_review_overdue: { channel: 'daily_digest', to: 'the owner', why: 'listed as risks to review, overdue marked' },
  risk_above_tolerance: { channel: 'in_app', to: 'the owner and those who manage the risk', why: 'docs/specs/risk-management.md: in-app' },
  risk_escalated: { channel: 'immediate_if_extreme', to: 'the committee’s members and the owner' },
  risk_de_escalated: { channel: 'in_app', to: 'the owner and the committee’s members', why: 'docs/specs/risk-management.md: in-app only' },
  risks_overdue_digest: { channel: 'weekly', to: 'those who manage risks' },
  risk_step_assigned: { channel: 'immediate', to: 'the step’s assignees' },
  risk_step_overdue: { channel: 'daily_digest', to: 'the step’s assignees', why: 'listed as risk steps to decide' },
  risk_acceptance_decided: { channel: 'in_app', to: 'the requester and the owner', why: 'docs/specs/risk-management.md: in-app only' },
  risk_acceptance_ending: { channel: 'in_app', to: 'the owner', why: 'the review it leads to is in the digest' },
  risk_acceptance_lapsed: { channel: 'in_app', to: 'the owner and those who manage the risk', why: 'the risk then shows as above tolerance' },
  risk_closed: { channel: 'in_app', to: 'the owner, and the committee if escalated', why: 'docs/specs/risk-management.md: in-app only' },
  risk_proposed: { channel: 'daily_digest', to: 'those who manage risks over it', why: 'listed as risks proposed for the register' },
  risk_proposal_waiting: { channel: 'daily_digest', to: 'those who manage risks over it', why: 'listed as risks proposed for the register' },
  risk_incident_linked: { channel: 'in_app', to: 'the owner', why: 'docs/specs/risk-management.md: in-app only' },
  risk_control_document_retired: { channel: 'in_app', to: 'the owner', why: 'seen on the risk' },
  // Reports and committees.
  report_pack_to_sign: { channel: 'immediate', to: 'the chair it is sent to' },
  report_pack_drafted: { channel: 'in_app', to: 'those who prepare the organization’s packs', why: 'a reminder follows by email after 7 days (report_pack_unsent)' },
  report_pack_unsent: { channel: 'weekly', to: 'those who prepare the pack' },
  committee_meeting_scheduled: { channel: 'immediate', to: 'the committee’s members and chairs' },
  committee_meeting_tomorrow: { channel: 'immediate', to: 'the committee’s members and chairs' },
  committee_minutes_to_sign: { channel: 'immediate', to: 'the chair it is sent to' },
  committee_minutes_signed: { channel: 'immediate', to: 'the attendees who were present' },
  committee_minutes_not_sent: { channel: 'in_app', to: 'whoever planned the meeting, else those who keep committees', why: 'docs/specs/committees.md names no email; the committee page shows it' },
  committee_minutes_signature_due: { channel: 'in_app', to: 'the chair', why: 'the minutes to sign were emailed when sent' },
  committee_minutes_returned: { channel: 'in_app', to: 'whoever sent the minutes', why: 'docs/specs/committees.md names no email' },
  committee_not_met: { channel: 'in_app', to: 'those who keep committees, and its chairs', why: 'docs/specs/committees.md names no email' },
  // Actions.
  action_assigned: { channel: 'daily_digest', to: 'the action’s owner', why: 'listed as actions due when within 7 days (every source)' },
  action_due_soon: { channel: 'daily_digest', to: 'the action’s owner', why: 'listed as actions due' },
  action_overdue: { channel: 'daily_digest', to: 'the action’s owner and the source’s owner', why: 'listed as actions due, overdue marked' },
  action_escalated: { channel: 'in_app', to: 'the source’s managers', why: 'counted in the weekly email of overdue actions (actions_overdue_digest)' },
  action_completed: { channel: 'in_app', to: 'whoever checks it, and the source’s owner', why: 'the check then reaches them through the digest when due' },
  action_check_due_soon: { channel: 'daily_digest', to: 'whoever checks it', why: 'listed as effectiveness checks to make' },
  action_check_overdue: { channel: 'daily_digest', to: 'whoever checks it', why: 'listed as effectiveness checks to make, overdue marked' },
  action_check_escalated: { channel: 'daily_digest', to: 'the source’s managers', why: 'listed as effectiveness checks to make' },
  action_not_effective: { channel: 'immediate', to: 'the source’s managers' },
  // Third-party providers (docs/specs/third-party-providers.md, decision 6):
  // what is coming up in the digest; what has lapsed at once.
  provider_aoc_expiring: { channel: 'daily_digest', to: 'the provider’s owner and those who manage providers', why: 'listed as providers due within 30 days' },
  provider_aoc_expired: { channel: 'immediate', to: 'the provider’s owner and those who manage providers' },
  provider_review_due: { channel: 'daily_digest', to: 'the provider’s owner and those who manage providers', why: 'listed as providers due within 30 days' },
  provider_review_overdue: { channel: 'immediate', to: 'the provider’s owner and those who manage providers' },
  // The compliance calendar (docs/specs/compliance-calendar.md) and the PCI
  // inventory's keys and certificates (pci-inventory.md), by email at once
  // (quality review 10, items 5 and 7): each is sent once per occurrence or
  // end date, and those who keep them rarely sign in.
  control_check_due: { channel: 'immediate', to: 'the check’s performer' },
  control_check_overdue: { channel: 'immediate', to: 'the check’s performer and those who manage compliance' },
  control_check_review_due: { channel: 'immediate', to: 'the check’s reviewer' },
  control_check_review_overdue: { channel: 'immediate', to: 'the check’s reviewer and those who manage compliance' },
  inventory_crypto_expiring: { channel: 'immediate', to: 'the key’s or certificate’s owner and those who keep the inventory' },
  inventory_crypto_expired: { channel: 'immediate', to: 'the key’s or certificate’s owner and those who keep the inventory' },
  // External notifications (incident-notifications.md, decision 6): a deadline outside the organization, missed.
  incident_notice_overdue: { channel: 'immediate', to: 'the incident’s assignee and those who triage for the whole organization' },
  actions_overdue_digest: { channel: 'weekly', to: 'those who manage actions over the units' },
  // Training.
  training_assigned: { channel: 'daily_digest', to: 'the person', why: 'listed as courses due when within 7 days' },
  training_due_soon: { channel: 'daily_digest', to: 'the person', why: 'listed as courses due' },
  training_overdue: { channel: 'daily_digest', to: 'the person', why: 'listed as courses due, overdue marked' },
  training_session_invited: { channel: 'daily_digest', to: 'the person', why: 'listed as training sessions in the next 7 days' },
  training_session_changed: { channel: 'immediate', to: 'attendees and trainers' },
  training_attempts_used: { channel: 'daily_digest', to: 'the course’s managers', why: 'listed as courses where someone has used every quiz attempt' },
  training_session_tomorrow: { channel: 'daily_digest', to: 'attendees and trainers', why: 'listed as training sessions in the next 7 days' },
  training_session_not_signed_off: { channel: 'daily_digest', to: 'the trainers and the course’s managers', why: 'listed as training sessions to sign off' },
  training_expiring: { channel: 'daily_digest', to: 'the person', why: 'listed as training expiring within 60 days, then as a course due' },
  training_expired: { channel: 'daily_digest', to: 'the person and their managers', why: 'listed as a course due, overdue marked; counted in the managers’ weekly email' },
  training_overdue_digest: { channel: 'weekly', to: 'those who manage training over the people' },
  // Investigations.
  investigation_team_added: { channel: 'in_app', to: 'the people added to the team', why: 'docs/specs/investigations.md names no email' },
  investigation_due_soon: { channel: 'in_app', to: 'its team', why: 'docs/specs/investigations.md names no email; managers get the weekly count' },
  investigation_overdue: { channel: 'in_app', to: 'its team', why: 'docs/specs/investigations.md names no email; managers get the weekly count' },
  investigation_step_assigned: { channel: 'immediate', to: 'the step’s assignees' },
  investigation_decided: { channel: 'in_app', to: 'its team', why: 'docs/specs/investigations.md names no email' },
  investigations_overdue_digest: { channel: 'weekly', to: 'those who manage investigations' },
};
