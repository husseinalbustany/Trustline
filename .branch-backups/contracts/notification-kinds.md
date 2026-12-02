# Notification kinds: how each reaches its people

Made from `apps/api/src/email/channels.ts` (a `Record` over every kind: a new kind does not compile
until its channel is decided); `channels.spec.ts` holds it to `email/kinds.ts`. Regenerate with
`pnpm --filter api exec tsx scripts/notification-kinds-doc.ts`.

- **Email at once** (`IMMEDIATE`): under the person’s immediate switch, some not to be switched off.
- **Weekly email** (`WEEKLY`): under the digest switch.
- **In-app, and in the morning digest:** the notification stays in the app; what it is about is listed
  in the person’s morning digest (references and counts), under the digest switch.
- **In-app only:** deliberately, for the reason given.
- Every email is held for a module the client lacks; while suspended, only safety work is sent
  (`SAFETY_WHILE_SUSPENDED`).

99 kinds: 24 at once, 6 weekly, 22 through the morning digest, 47 in-app only.

| Kind | Module | Channel | Who receives it | Why not emailed |
|---|---|---|---|---|
| `incident_reported` | incidents | email at once if serious | those who triage where it happened |  |
| `incident_assigned` | incidents | email at once | the person it is assigned to |  |
| `incident_handed_over` | incidents | email at once if serious | those newly covering it in the department it is handed to |  |
| `comment_added` | incidents | in-app only | those handling the incident, and its reporter for comments to them | conversation on a record; seen when it is opened |
| `status_changed` | incidents | in-app only | its reporter | progress for the reporter; never urgent |
| `sign_off_requested` | incidents | email at once | those who may give the closure its second signature |  |
| `sign_off_decided` | incidents | in-app only | who asked for the sign-off | the outcome of their own request; seen on the incident |
| `due_soon` | incidents | in-app, and in the morning digest | whoever the incident is assigned to | listed as incidents assigned to them |
| `overdue` | incidents | in-app, and in the morning digest | whoever the incident is assigned to | listed as incidents assigned to them, overdue marked |
| `sentinel_flagged` | incidents | email at once | those who may sign off its closure, triage everywhere, or view incidents for the whole organization |  |
| `public_form_paused` | incidents | in-app only | administrators | a setting change of the public form, seen in its settings |
| `document_step_assigned` | policies | email at once | the step’s assignees |  |
| `document_returned` | policies | in-app only | the version’s writer | docs/specs/email.md: in-app only; the draft to change is in their list |
| `document_approved` | policies | in-app only | the version’s writer | docs/specs/email.md: in-app only |
| `document_published` | policies | in-app only | the document’s owner | docs/specs/email.md: in-app only; acknowledgement asked is in the digest |
| `acknowledgement_assigned` | policies | in-app, and in the morning digest | its readers asked to acknowledge | listed as documents to acknowledge |
| `acknowledgement_due` | policies | in-app, and in the morning digest | whoever has not acknowledged | listed as documents to acknowledge |
| `acknowledgement_overdue` | policies | in-app, and in the morning digest | whoever has not acknowledged | listed as documents to acknowledge, overdue marked |
| `review_due` | policies | in-app, and in the morning digest | the document’s owner | listed as periodic reviews due |
| `review_overdue` | policies | in-app, and in the morning digest | the owner, and those who manage documents | listed as periodic reviews due |
| `document_step_overdue` | policies | in-app, and in the morning digest | the step’s assignees, and those who manage documents | listed as approval steps overdue |
| `document_publish_failed` | policies | in-app only | who scheduled the publishing | docs/specs/email.md: in-app only |
| `acknowledgements_overdue_digest` | policies | weekly email | those who manage documents |  |
| `document_owner_assigned` | policies | in-app only | the new owner | reviews due reach them through the digest |
| `email_turned_off` | core | in-app only | the person | about their own email, which they just turned off |
| `import_confirmation_due` | policies | in-app only | the importer | listed on their import screens |
| `review_approval_requested` | policies | email at once | the approving authority |  |
| `review_returned` | policies | in-app only | who asked for the "no change" review | the outcome of their own request |
| `signing_pin_changed` | core | email at once | the person |  |
| `signing_pin_locked` | core | email at once | the person |  |
| `review_approval_turned_off` | policies | in-app only | administrators | a settings change |
| `audit_chain_broken` | core | in-app only | those who may see the audit trail | also in Trustline’s log and the status screen at once |
| `policies_import_granted` | policies | in-app only | the person granted it, and administrators | a settings change |
| `external_access_changed` | core | in-app only | administrators | a settings change, audited |
| `audit_chain_head` | core | email at once | administrators |  |
| `data_export_changed` | core | email at once | holders of data.export |  |
| `ai_provider_changed` | ai_assistant | in-app only | administrators | a settings change |
| `ai_allowance_warning` | ai_assistant | in-app only | administrators | shown on the AI settings until it changes |
| `ai_allowance_reached` | ai_assistant | in-app only | administrators | shown on the AI settings until it changes |
| `contract_ending` | core | email at once | administrators and holders of data.export |  |
| `data_export_granted` | core | in-app only | the person granted it | the request itself is emailed (data_export_changed) |
| `risk_owner_assigned` | risks | in-app only | the new owner | reviews due reach them through the digest |
| `risk_review_due` | risks | in-app, and in the morning digest | the owner | listed as risks to review |
| `risk_review_overdue` | risks | in-app, and in the morning digest | the owner | listed as risks to review, overdue marked |
| `risk_above_tolerance` | risks | in-app only | the owner and those who manage the risk | docs/specs/risk-management.md: in-app |
| `risk_escalated` | risks | email at once if Extreme | the committee’s members and the owner |  |
| `risk_de_escalated` | risks | in-app only | the owner and the committee’s members | docs/specs/risk-management.md: in-app only |
| `risks_overdue_digest` | risks | weekly email | those who manage risks |  |
| `report_pack_to_sign` | core | email at once | the chair it is sent to |  |
| `report_pack_drafted` | core | in-app only | those who prepare the organization’s packs | a reminder follows by email after 7 days (report_pack_unsent) |
| `report_pack_unsent` | core | weekly email | those who prepare the pack |  |
| `action_assigned` | core | in-app, and in the morning digest | the action’s owner | listed as actions due when within 7 days (every source) |
| `action_due_soon` | core | in-app, and in the morning digest | the action’s owner | listed as actions due |
| `action_overdue` | core | in-app, and in the morning digest | the action’s owner and the source’s owner | listed as actions due, overdue marked |
| `action_escalated` | core | in-app only | the source’s managers | counted in the weekly email of overdue actions (actions_overdue_digest) |
| `action_completed` | core | in-app only | whoever checks it, and the source’s owner | the check then reaches them through the digest when due |
| `action_check_due_soon` | core | in-app, and in the morning digest | whoever checks it | listed as effectiveness checks to make |
| `action_check_overdue` | core | in-app, and in the morning digest | whoever checks it | listed as effectiveness checks to make, overdue marked |
| `action_check_escalated` | core | in-app, and in the morning digest | the source’s managers | listed as effectiveness checks to make |
| `action_not_effective` | core | email at once | the source’s managers |  |
| `risk_step_assigned` | risks | email at once | the step’s assignees |  |
| `risk_step_overdue` | risks | in-app, and in the morning digest | the step’s assignees | listed as risk steps to decide |
| `risk_acceptance_decided` | risks | in-app only | the requester and the owner | docs/specs/risk-management.md: in-app only |
| `risk_acceptance_ending` | risks | in-app only | the owner | the review it leads to is in the digest |
| `risk_acceptance_lapsed` | risks | in-app only | the owner and those who manage the risk | the risk then shows as above tolerance |
| `risk_closed` | risks | in-app only | the owner, and the committee if escalated | docs/specs/risk-management.md: in-app only |
| `risk_proposed` | risks | in-app, and in the morning digest | those who manage risks over it | listed as risks proposed for the register |
| `risk_incident_linked` | risks | in-app only | the owner | docs/specs/risk-management.md: in-app only |
| `risk_control_document_retired` | risks | in-app only | the owner | seen on the risk |
| `ai_specialist_named` | ai_assistant | in-app only | the person named | a settings change |
| `training_assigned` | training | in-app, and in the morning digest | the person | listed as courses due when within 7 days |
| `training_due_soon` | training | in-app, and in the morning digest | the person | listed as courses due |
| `training_overdue` | training | in-app, and in the morning digest | the person | listed as courses due, overdue marked |
| `training_session_invited` | training | in-app only | the person | docs/specs/training.md asks for a digest section of sessions: not built yet |
| `training_session_changed` | training | email at once | attendees and trainers |  |
| `training_attempts_used` | training | in-app only | the course’s managers | docs/specs/training.md asks for a digest section: not built yet |
| `risk_proposal_waiting` | risks | in-app, and in the morning digest | those who manage risks over it | listed as risks proposed for the register |
| `training_session_tomorrow` | training | in-app only | attendees and trainers | docs/specs/training.md asks for a digest section of sessions: not built yet |
| `training_session_not_signed_off` | training | in-app only | the trainers and the course’s managers | docs/specs/training.md asks for a digest section: not built yet |
| `training_expiring` | training | in-app only | the person | its renewal is listed as a course due once open; docs/specs/training.md asks for a section of its own: not built yet |
| `training_expired` | training | in-app only | the person and their managers | counted in the managers’ weekly email; docs/specs/training.md asks for a digest line: not built yet |
| `training_overdue_digest` | training | weekly email | those who manage training over the people |  |
| `committee_meeting_scheduled` | core | email at once | the committee’s members and chairs |  |
| `committee_meeting_tomorrow` | core | email at once | the committee’s members and chairs |  |
| `committee_minutes_to_sign` | core | email at once | the chair it is sent to |  |
| `committee_minutes_signed` | core | email at once | the attendees who were present |  |
| `committee_minutes_not_sent` | core | in-app only | whoever planned the meeting, else those who keep committees | docs/specs/committees.md names no email; the committee page shows it |
| `committee_minutes_signature_due` | core | in-app only | the chair | the minutes to sign were emailed when sent |
| `committee_minutes_returned` | core | in-app only | whoever sent the minutes | docs/specs/committees.md names no email |
| `committee_not_met` | core | in-app only | those who keep committees, and its chairs | docs/specs/committees.md names no email |
| `actions_overdue_digest` | core | weekly email | those who manage actions over the units |  |
| `investigation_team_added` | investigations | in-app only | the people added to the team | docs/specs/investigations.md names no email |
| `investigation_due_soon` | investigations | in-app only | its team | docs/specs/investigations.md names no email; managers get the weekly count |
| `investigation_overdue` | investigations | in-app only | its team | docs/specs/investigations.md names no email; managers get the weekly count |
| `investigation_step_assigned` | investigations | email at once | the step’s assignees |  |
| `investigation_decided` | investigations | in-app only | its team | docs/specs/investigations.md names no email |
| `investigations_overdue_digest` | investigations | weekly email | those who manage investigations |  |
| `sentinel_without_investigation` | investigations | email at once | those who manage investigations over it |  |
| `sentinel_untracked_past_deadline` | investigations | email at once | those who manage investigations over it |  |

## Gaps against the specs

- **Training (docs/specs/training.md, "Email"):** the morning digest has courses due only. The spec also
  asks for training expiring, sessions in the next 7 days (`training_session_invited`,
  `training_session_tomorrow`), and for managers sessions to sign off, people out of attempts and revised
  procedures. Those kinds are in-app only until the sections are built.
- **Fixed in this change:** `committee_meeting_scheduled`, `committee_meeting_tomorrow` and
  `committee_minutes_signed` were raised and queued but never emailed, though docs/specs/committees.md
  (item 9) says "in-app and by email": now emailed at once, in en, ar and fr, and sent while suspended
  (committees are core).
