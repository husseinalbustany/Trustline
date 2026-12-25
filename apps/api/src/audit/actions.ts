/**
 * Every action the client's audit trail (`audit_log`) records, in one
 * registry (docs/specs/audit-trail.md, "Wording of actions"). `audit()`
 * takes only an action listed here, checked at compile time; the entries
 * written in raw SQL and by migrations are held to it by
 * `actions.spec.ts`, which fails for any action written anywhere and not
 * listed. Each is worded in `wording/<lang>.ts`, and the web app's
 * dictionaries hold the same keys under `audit.actions`.
 *
 * For each action:
 * - `area`: the viewer's filter it falls under;
 * - `entity`: what `entity_type` it is about (null: about nothing else);
 * - `details`: the keys its `changes` may hold, for the viewer to word;
 * - `maskActor`: its actor may be the reporter of an incident, whom only
 *   holders of `incidents.see_reporter` may see (spec, "Masking");
 * - `by`: who writes it: the application's code, the admin portal
 *   (Trustline's staff, through the platform role), a migration, or the
 *   database itself.
 *
 * Trustline's own log (`platform_audit_log`) is not this registry's: it
 * gets its own chain in a later step (spec, "Order of build", 7).
 */

export const AUDIT_AREAS = [
  'sign_in',
  'accounts',
  'organization',
  'incidents',
  'documents',
  'risks',
  'actions',
  'exports',
  'trustline',
  'audit',
  'reports',
  'training',
  'investigations',
  'providers',
  'compliance',
  'inventory',
] as const;
export type AuditArea = (typeof AUDIT_AREAS)[number];

export type AuditEntityType =
  | 'user'
  | 'role'
  | 'tenant'
  | 'org_unit'
  | 'incident'
  | 'document'
  | 'document_type'
  | 'document_category'
  | 'approval_route'
  | 'subscription'
  | 'ai_draft'
  | 'risk'
  | 'risk_matrix'
  | 'risk_category'
  | 'incident_category'
  | 'risk_committee'
  | 'action'
  | 'risk_assessment'
  | 'risk_assessment_form'
  | 'report_pack'
  | 'job_role'
  | 'training_course'
  | 'training_requirement'
  | 'training_assignment'
  | 'training_record'
  | 'training_session'
  | 'committee_meeting'
  | 'investigation'
  | 'provider'
  | 'control_check'
  | 'inventory_component'
  | 'inventory_crypto'
  | 'whatsapp_report';

/**
 * The module an entry belongs to: one of a module the client does not have
 * is not shown in the viewer, as the module's routes answer as if they did
 * not exist. It stays in the chain, and in the chain file as a seal only.
 */
export type AuditModule = 'core' | 'incidents' | 'policies' | 'risks' | 'training' | 'investigations' | 'providers' | 'compliance' | 'inventory';

type ActionInfo = {
  area: AuditArea;
  module?: AuditModule;
  /**
   * Keys only entries written before held, which no code writes any more and
   * nothing shows (Trustline staff's email, before step 7 named them): the
   * sealed entries keep them, the viewer and the CSV leave them out.
   */
  legacy?: readonly string[];
  entity: AuditEntityType | null;
  details: readonly string[];
  maskActor?: true;
  by: 'code' | 'platform' | 'migration' | 'database';
};

const code = (
  area: AuditArea,
  entity: AuditEntityType | null,
  details: readonly string[],
  extra: Partial<ActionInfo> = {},
): ActionInfo => ({ area, entity, details, by: 'code', ...extra });

/** Written by a migration: says which, and what it changed. */
const migration = (
  area: AuditArea,
  entity: AuditEntityType | null,
  details: readonly string[],
): ActionInfo => ({ area, entity, details: ['migration', ...details], by: 'migration' });

export const AUDIT_ACTIONS = {
  // Sign-in. The address is kept with these (`ip_address`), outside the
  // sealed body, which holds a commitment to it (spec, "Personal data").
  sign_in: code('sign_in', 'user', ['client', 'secondFactor']),
  sign_in_failed: code('sign_in', 'user', ['locked', 'reason']),
  sign_out: code('sign_in', 'user', ['client']),
  password_set: code('sign_in', 'user', ['purpose']),
  // "Forgot password" (A2): a link asked for, sent or not (`sent`: false when
  // the address had asked too often).
  password_reset_requested: code('sign_in', 'user', ['sent', 'reason']),
  password_confirmation_failed: code('sign_in', 'user', ['locked', 'purpose', 'pin', 'pinFailures', 'pinLocked', 'deviceUserId']),
  signing_pin_set: code('sign_in', 'user', ['action']),
  signing_pin_reset: code('sign_in', 'user', []),
  signing_pin_locked: code('sign_in', 'user', ['failures', 'deviceUserId']),
  two_factor_enrolled: code('sign_in', 'user', ['during']),
  two_factor_reset: code('sign_in', 'user', ['reasonGiven']),
  two_factor_recovery_code_used: code('sign_in', 'user', ['codesLeft']),
  two_factor_recovery_codes_renewed: code('sign_in', 'user', []),
  // Codes typed inside a session locked after too many wrong ones, and the
  // session they came from ended (security review 46, M1).
  two_factor_locked: code('sign_in', 'user', ['failures', 'purpose']),
  // A change of roles, or of a role, made the person owe two-factor before
  // they had set it up: their sessions ended (security review 46, S1).
  two_factor_required_sessions_ended: code('sign_in', 'user', []),

  // Accounts and roles.
  user_created: code('accounts', 'user', []),
  user_updated: code('accounts', 'user', ['changed', 'orgUnitId', 'status']),
  user_roles_changed: code('accounts', 'user', ['before', 'roles']),
  // A person's job roles, before and after (training, "Job roles").
  user_job_roles_changed: code('accounts', 'user', ['before', 'jobRoles']),
  // `byEmail`: sent to the person, not given to the administrator (security review 22, M3).
  // `source`: `import` when a staff import emailed it, which the limits of
  // emailed links leave out (security review 47, S1).
  sign_in_link_created: code('accounts', 'user', ['purpose', 'byEmail', 'source']),
  role_created: code('accounts', 'role', ['code', 'permissions']),
  role_updated: code('accounts', 'role', ['changed', 'before', 'after']),
  role_deleted: code('accounts', 'role', ['code']),
  // The showcase hospital's made-up records were all loaded (seed-showcase.ts): written last.
  showcase_seeded: code('trustline', 'tenant', []),
  // One starter risk, document or course brought in (docs/specs/starter-content.md): which, and the record it made.
  // The list of what is loaded already is read from these entries.
  starter_item_loaded: code('organization', 'tenant', ['kind', 'code', 'recordId', 'reference']),
  administrator_created_by_platform: code('accounts', 'user', ['platformAdminId', 'platformAdminName'], { by: 'platform', legacy: ['platformAdminEmail'] }),
  built_in_roles_changed_by_system: migration('accounts', 'tenant', ['roles', 'permissions', 'permissionsAdded', 'permissionsRemoved', 'rolesAdded', 'reworded']),
  // External reviewers (docs/specs/audit-trail.md, step 6).
  external_access_granted: code('accounts', 'user', ['organization', 'purpose', 'from', 'until', 'roleId']),
  external_access_extended: code('accounts', 'user', ['from', 'to', 'reason']),
  external_access_ended: code('accounts', 'user', ['by', 'until']),

  // Organization and settings.
  org_unit_created: code('organization', 'org_unit', ['type', 'parentId']),
  org_unit_updated: code('organization', 'org_unit', ['changed', 'active']),
  org_unit_moved: code('organization', 'org_unit', ['from', 'to']),
  // Job roles (docs/specs/training.md, "Job roles"): core.
  job_role_created: code('organization', 'job_role', ['code', 'name']),
  job_role_updated: code('organization', 'job_role', ['name', 'active']),
  public_reporting_changed: code('organization', 'tenant', ['from', 'to']),
  // The hospital's look for its screens (docs/specs/hospital-looks.md).
  hospital_look_changed: code('organization', 'tenant', ['from', 'to']),
  response_rules_changed: code('organization', 'tenant', ['none', 'mild', 'moderate', 'severe', 'death']),
  email_setting_changed: code('organization', 'tenant', ['enabled']),
  // The person's theme for the screens (UI refresh, step 1b).
  user_theme_changed: code('accounts', 'user', ['theme']),
  notification_preferences_changed: code('organization', 'user', ['immediate', 'digest', 'weekly', 'language', 'via']),
  // The organization's profile (docs/specs/ai-policy-drafting.md): which
  // of its parts changed.
  organization_profile_updated: code('organization', 'tenant', ['changed']),
  // The organization switched AI on or off (docs/specs/ai-providers-and-allowances.md).
  ai_use_changed: code('organization', 'tenant', ['from', 'to']),
  // The client's insights on incidents (docs/specs/ai-insights.md): which
  // kinds are on, when they run, which categories need a medical decision,
  // and the client's switch of the medical option. Each a change.
  ai_insight_settings_changed: code('organization', 'tenant', ['kinds', 'runs', 'clinicalCategories', 'medicalOption']),
  // The medical option's agreement, signed with a password or a signing
  // PIN: the version and the hash of the very text signed.
  ai_medical_agreement_signed: code('organization', 'tenant', ['agreementId', 'version', 'locale', 'textSha256', 'method']),
  // The chat assistant (docs/specs/ai-conversational-assistant.md): what the
  // client switched on, a person removing one of their own conversations
  // (never what it said), and those removed past the retention period.
  assistant_settings_changed: code('organization', 'tenant', ['answers', 'actions', 'retentionDays']),
  assistant_conversation_deleted: code('organization', null, []),
  assistant_conversations_removed_by_system: code('organization', 'tenant', ['conversations']),

  // Incidents.
  // An incident printed, and the incident list exported (quality review 8, should-fix 1): never the filters' text.
  // Printed by its reporter, as the reporter (`byReporter`): masked as the
  // report is, so the print does not name who reported (security review 31, H1).
  incident_printed: code('incidents', 'incident', ['locale', 'pages', 'sha256', 'byReporter'], { maskActor: true }),
  incidents_exported: code('incidents', 'tenant', ['filters', 'locale', 'rows']),
  // The client's incident categories (quality review 8, decision 7): added,
  // renamed or switched on or off, and the list reordered (the codes in
  // their new order). Never deleted.
  incident_category_created: code('incidents', 'incident_category', ['code', 'name', 'position']),
  incident_category_updated: code('incidents', 'incident_category', ['name', 'active']),
  incident_categories_reordered: code('incidents', 'tenant', ['order']),
  incident_reported: code('incidents', 'incident', ['reference', 'type', 'anonymous', 'channel'], { maskActor: true }),
  incident_triaged: code('incidents', 'incident', ['from', 'to', 'harmLevel', 'isSentinel', 'categoryId', 'ownerUnitId', 'assignedTo']),
  // Never the reporter's as reporter: no status move is (security review 14, H2).
  incident_status_changed: code('incidents', 'incident', ['from', 'to', 'kind', 'triageDueAt', 'closeDueAt']),
  // A report marked as a duplicate of the incident kept, and that undone,
  // each with its reason (docs/specs/incident-duplicates.md, 3).
  incident_marked_duplicate: code('incidents', 'incident', ['from', 'keptId', 'keptReference', 'reason']),
  // External notifications (docs/specs/incident-notifications.md, decision 8): never a note's text.
  incident_notices_suggested: code('incidents', 'incident', ['suspectedAt', 'notices']),
  incident_notice_clock_set: code('incidents', 'incident', ['from', 'to', 'moved']),
  incident_notice_added: code('incidents', 'incident', ['noticeId', 'recipientType', 'dueAt']),
  incident_notice_updated: code('incidents', 'incident', ['noticeId', 'changed', 'status', 'dueAt', 'sentAt', 'method']),
  incident_notice_defaults_set: code('organization', 'tenant', ['defaults']),
  incident_duplicate_undone: code('incidents', 'incident', ['to', 'keptId', 'keptReference', 'reason']),
  // Evidence file attachments (docs/specs/attachments.md), filed under the
  // record they are attached to (a risk review's: its risk): each carries
  // the file's SHA-256, never its content.
  attachment_added: code('organization', null, ['recordType', 'recordId', 'purpose', 'fileName', 'contentType', 'sizeBytes', 'sha256', 'byReporter'], { module: 'core', maskActor: true }),
  attachment_downloaded: code('organization', null, ['recordType', 'recordId', 'sha256'], { module: 'core' }),
  attachment_removed: code('organization', null, ['recordType', 'recordId', 'sha256', 'reason'], { module: 'core' }),
  attachment_scanned: code('organization', null, ['recordType', 'recordId', 'sha256', 'result'], { module: 'core' }),
  // On the incident kept (quality review 9, B1): a report joined to it and
  // separated again, each with its reason; and the need for a second
  // signature carried over to it from a joined report, naming that report.
  incident_duplicate_joined: code('incidents', 'incident', ['duplicateId', 'duplicateReference', 'reason']),
  incident_duplicate_separated: code('incidents', 'incident', ['duplicateId', 'duplicateReference', 'reason']),
  incident_sign_off_carried_over: code('incidents', 'incident', ['duplicateId', 'duplicateReference']),
  // WhatsApp reporting (docs/specs/whatsapp-reporting.md). A sender's
  // number is never written here, only its last four digits.
  whatsapp_report_confirmed: code('incidents', 'whatsapp_report', ['code', 'incidentId', 'reference', 'anonymous', 'changed']),
  whatsapp_report_rejected: code('incidents', 'whatsapp_report', ['code', 'reason']),
  whatsapp_voice_played: code('incidents', 'whatsapp_report', ['code', 'messageId']),
  whatsapp_number_linked: code('incidents', 'user', ['last4']),
  whatsapp_number_unlinked: code('incidents', 'user', ['last4']),
  whatsapp_settings_changed: code('incidents', 'tenant', ['anonymousAllowed']),
  whatsapp_channel_connected: code('incidents', 'tenant', ['displayNumber', 'active'], { by: 'platform' }),
  incident_commented: code('incidents', 'incident', ['commentId', 'visibility', 'byReporter', 'draftedWithAssistant'], { maskActor: true }),
  incident_deadlines_filled: code('incidents', 'incident', ['triageDueAt', 'closeDueAt']),
  public_reporting_limit_reached: code('incidents', 'tenant', ['limit', 'perMinutes']),

  // Documents.
  document_created: code('documents', 'document', ['number', 'typeId', 'categoryId', 'ownerId', 'ownerUnitId', 'confidentiality', 'audience', 'versionId', 'reacknowledgeMonths', 'source', 'aiDraftSessionId']),
  document_updated: code('documents', 'document', ['reason', 'categoryId', 'title', 'ownerId', 'ownerUnitId', 'confidentiality', 'keywords', 'references', 'reviewMonths', 'reacknowledgeMonths', 'authoritativeLocale', 'audience', 'authoritative', 'versionsInProgress', 'nextReviewOn', 'confirmationDueFrom']),
  document_version_created: code('documents', 'document', ['versionId', 'version', 'copiedFromVersionId', 'contributors']),
  document_version_edited: code('documents', 'document', ['versionId', 'version', 'sections', 'changeSummary', 'acknowledgementRequired', 'acknowledgeWithinDays', 'contentHash']),
  document_submitted: code('documents', 'document', ['versionId', 'version', 'status', 'runId', 'routeId', 'contentHash']),
  document_step_approved: code('documents', 'document', ['versionId', 'version', 'runId', 'position', 'kind', 'signatureId', 'contentHash', 'comment', 'status']),
  document_returned: code('documents', 'document', ['versionId', 'version', 'runId', 'position', 'kind', 'status', 'comment']),
  document_recalled: code('documents', 'document', ['versionId', 'version', 'runId', 'status']),
  document_version_withdrawn: code('documents', 'document', ['versionId', 'version', 'status', 'runId', 'reason']),
  document_publish_scheduled: code('documents', 'document', ['versionId', 'version', 'effectiveOn']),
  // The next round of acknowledgement opened by the daily check (docs/specs/reacknowledgement.md).
  document_reacknowledgement_opened: code('documents', 'document', ['versionId', 'version', 'acknowledgementRound', 'reacknowledgeMonths', 'acknowledgementsAsked', 'dueOn']),
  document_published: code('documents', 'document', ['versionId', 'version', 'effectiveOn', 'supersededVersionId', 'nextReviewOn', 'acknowledgementsAsked', 'byScheduledCheck']),
  // A version made into a PDF (docs/specs/document-pdf.md): one or two languages.
  document_pdf_made: code('documents', 'document', ['versionId', 'version', 'languages', 'locale', 'pages', 'sha256']),
  document_retired: code('documents', 'document', ['status', 'reason', 'withdrawnVersionId']),
  document_reviewed: code('documents', 'document', ['outcome', 'nextReviewOn', 'signatureId', 'contentHash', 'comment']),
  document_review_requested: code('documents', 'document', ['outcome', 'dueOn', 'approvers', 'signatureId', 'contentHash', 'comment']),
  document_review_approved: code('documents', 'document', ['outcome', 'requestedBy', 'nextReviewOn', 'signatureId', 'contentHash']),
  document_review_returned: code('documents', 'document', ['requestedBy', 'comment']),
  document_acknowledged: code('documents', 'document', ['versionId', 'version', 'signatureId', 'contentHash']),
  document_imported: code('documents', 'document', ['number', 'numberFrom', 'counter', 'typeId', 'categoryId', 'ownerId', 'ownerUnitId', 'confidentiality', 'audience', 'reviewMonths', 'versionId', 'original', 'sectionsNotWritten', 'acknowledgementRequired', 'acknowledgementsAsked', 'signatureId', 'contentHash', 'batchId', 'batchIndex', 'batchSize']),
  document_import_signed: code('documents', 'tenant', ['batchId', 'size', 'listHash', 'documents']),
  import_confirmed: code('documents', 'document', ['versionId', 'dueOn', 'signatureId', 'contentHash']),
  document_type_created: code('documents', 'document_type', ['code', 'name', 'numberPrefix', 'sections', 'defaultReviewMonths', 'noChangeNeedsApproval', 'position']),
  document_type_updated: code('documents', 'document_type', ['name', 'numberPrefix', 'sections', 'defaultReviewMonths', 'noChangeNeedsApproval', 'active', 'position']),
  document_category_created: code('documents', 'document_category', ['code', 'name', 'parentId', 'position']),
  document_category_updated: code('documents', 'document_category', ['name', 'parentId', 'active', 'position']),
  approval_route_created: code('documents', 'approval_route', ['documentTypeId', 'name', 'active', 'steps', 'startingRoute', 'fallback']),
  approval_route_updated: code('documents', 'approval_route', ['name', 'documentTypeId', 'active', 'steps']),
  document_settings_updated: code('documents', 'tenant', ['maxReviewMonths', 'authoritativeLocale', 'authoritative', 'versionsInProgress']),
  // The document design, for the organization or for one type: which parts changed.
  document_design_updated: code('documents', 'tenant', ['documentTypeId', 'version', 'changed']),
  // Drafting with the assistant (docs/specs/ai-policy-drafting.md). The
  // conversation's text is kept with the draft, never in the trail.
  ai_draft_started: code('documents', 'ai_draft', ['typeId', 'locale']),
  // Insights on an incident (docs/specs/ai-insights.md), in its history: a
  // suggestion made (its outcome: shown, too little to go on, withheld, or
  // the assistant unavailable), and what a person did with it. By nobody
  // for what ran on its own.
  incident_medical_decision_marked: code('incidents', 'incident', ['needsMedicalDecision']),
  ai_suggestion_made: code('incidents', 'incident', ['suggestionId', 'kind', 'trigger', 'outcome', 'medical', 'model', 'aiRequestId']),
  ai_suggestion_used: code('incidents', 'incident', ['suggestionId', 'kind', 'specialistId']),
  ai_suggestion_dismissed: code('incidents', 'incident', ['suggestionId', 'kind', 'hasReason']),
  // An everyday action confirmed by the person and done through the chat
  // assistant, under their name: done, or refused by the system's rules.
  assistant_comment_added: code('incidents', 'incident', ['actionId', 'visibility', 'outcome', 'reason', 'edited']),
  assistant_draft_started: code('documents', 'ai_draft', ['actionId', 'typeId', 'outcome', 'reason']),
  ai_draft_questions_asked: code('documents', 'ai_draft', ['round', 'questions', 'aiRequestId']),
  ai_draft_answered: code('documents', 'ai_draft', ['round', 'answered', 'notDecided']),
  ai_draft_version_created: code('documents', 'ai_draft', ['version', 'author', 'gaps', 'assumptions', 'sources', 'model', 'aiRequestId']),
  ai_draft_discarded: code('documents', 'ai_draft', ['versions']),
  ai_draft_handed_over: code('documents', 'document', ['sessionId', 'version', 'number']),
  ai_draft_ownership_taken: code('documents', 'document', ['sessionId']),
  // The daily check removed conversations not handed over: discarded, or
  // with no activity for 90 days. How many, never what they said.
  ai_drafts_removed_by_system: code('documents', 'tenant', ['discarded', 'abandoned']),
  document_type_changed_by_system: migration('documents', 'document_type', ['noChangeNeedsApproval']),
  approval_routes_changed_by_system: migration('documents', 'tenant', ['routes', 'step']),
  policy_defaults_reworded_by_system: migration('documents', 'tenant', ['types', 'categories']),
  import_confirmations_corrected_by_system: migration('documents', 'tenant', ['reason', 'imports', 'confirmationDueIn']),
  import_confirmations_backfilled_by_system: migration('documents', 'tenant', ['recordedBy', 'imports', 'confirmedByImport']),

  // Risks (docs/specs/risk-management.md, "Audit"). The register.
  risk_created: code('risks', 'risk', ['reference', 'source', 'status', 'orgUnitId', 'categoryId', 'ownerId', 'treatment', 'targetOn', 'ratings', 'nextReviewOn', 'incidentId', 'incidentReference', 'linkKind']),
  risk_updated: code('risks', 'risk', ['reasonGiven', 'noteId', 'title', 'cause', 'event', 'consequence', 'orgUnitId', 'categoryId', 'ownerId', 'references', 'keywords', 'treatment', 'targetOn']),
  risk_proposal_accepted: code('risks', 'risk', ['ownerId', 'ratings', 'nextReviewOn']),
  risk_proposal_rejected: code('risks', 'risk', ['reasonGiven']),
  risk_rated: code('risks', 'risk', ['kind', 'from', 'to', 'matrixId', 'nextReviewOn']),
  risk_control_added: code('risks', 'risk', ['controlId', 'kind', 'hierarchy', 'ownerId', 'effectiveness', 'assessedOn', 'documentId']),
  risk_control_updated: code('risks', 'risk', ['controlId', 'description', 'kind', 'hierarchy', 'ownerId', 'effectiveness', 'assessedOn', 'documentId', 'active', 'reasonGiven']),
  // Text written once, corrected by a manager (security review 15, M1):
  // which, never the text.
  risk_text_corrected: code('risks', 'risk', ['kind', 'ratingId', 'reviewId', 'controlId', 'noteId', 'field', 'linkId']),
  risk_reviewed: code('risks', 'risk', ['reviewId', 'outcome', 'late', 'dueOn', 'nextReviewOn', 'committeeId', 'current', 'target', 'controls', 'treatment', 'targetOn']),
  // Put before a committee, by hand (with a reason) or automatically by a
  // rating (`automatic`, with the band), and taken off its list.
  risk_escalated: code('risks', 'risk', ['committeeId', 'from', 'automatic', 'band', 'reasonGiven', 'noteId']),
  risk_de_escalated: code('risks', 'risk', ['committeeId', 'band', 'reasonGiven', 'noteId']),
  // Acceptance above tolerance and closure (step 6), signed through the
  // approval engine. Text people write (a rationale, a comment, a reason)
  // is never in these: only that it was given.
  risk_acceptance_requested: code('risks', 'risk', ['acceptanceId', 'runId', 'routeId', 'band', 'score', 'tolerance', 'untilOn', 'signatureRequired']),
  risk_acceptance_step_approved: code('risks', 'risk', ['acceptanceId', 'runId', 'position', 'kind', 'signatureId', 'contentHash', 'commentGiven']),
  risk_acceptance_returned: code('risks', 'risk', ['acceptanceId', 'runId', 'position', 'commentGiven']),
  risk_acceptance_withdrawn: code('risks', 'risk', ['acceptanceId', 'runId', 'noteId']),
  risk_accepted: code('risks', 'risk', ['acceptanceId', 'untilOn', 'band', 'score', 'signatureRequired', 'runId']),
  // Written by the system: its last day passed, its score rose, its category changed.
  risk_acceptance_lapsed: code('risks', 'risk', ['acceptanceId', 'reason', 'score']),
  risk_closure_requested: code('risks', 'risk', ['runId', 'routeId', 'basis', 'mergedIntoId', 'reasonGiven', 'committeeId']),
  risk_closure_step_approved: code('risks', 'risk', ['runId', 'position', 'kind', 'signatureId', 'contentHash', 'commentGiven']),
  risk_closure_returned: code('risks', 'risk', ['runId', 'position', 'commentGiven']),
  risk_closed: code('risks', 'risk', ['basis', 'mergedIntoId', 'reasonGiven', 'signedOff', 'runId']),
  risk_reopened: code('risks', 'risk', ['noteId', 'current', 'nextReviewOn']),
  // Links to incidents (step 7): never who reported one or how.
  risk_incident_linked: code('risks', 'risk', ['linkId', 'incidentId', 'incidentReference', 'kind', 'noteGiven']),
  risk_incident_unlinked: code('risks', 'risk', ['linkId', 'incidentId', 'reasonGiven']),
  // The module's settings.
  risk_settings_changed: code('risks', 'tenant', ['inherentRequired', 'frameworkDocumentId', 'assessmentThresholdBand', 'acceptanceMaxMonths']),
  risk_matrix_created: code('risks', 'risk_matrix', ['version', 'likelihoodLevels', 'impactLevels', 'copiedFromId']),
  // The wording of a matrix in use, or anything of a draft.
  risk_matrix_changed: code('risks', 'risk_matrix', ['version', 'status', 'levels', 'domains', 'bands', 'cells']),
  risk_matrix_discarded: code('risks', 'risk_matrix', ['version']),
  risk_matrix_put_in_use: code('risks', 'risk_matrix', ['version', 'previousMatrixId', 'risksRebanded', 'risksOutOfRange', 'risksTargetAboveCurrent', 'risksAwaitingAcceptance', 'riskIds']),
  risk_category_created: code('risks', 'risk_category', ['code', 'name', 'position', 'appetite', 'appetiteStatement', 'toleranceBand']),
  risk_category_updated: code('risks', 'risk_category', ['name', 'position', 'active', 'appetite', 'appetiteStatement', 'toleranceBand']),
  risk_committee_created: code('risks', 'risk_committee', ['code', 'name', 'position', 'memberRoleId', 'chairRoleId']),
  risk_committee_updated: code('risks', 'risk_committee', ['name', 'position', 'memberRoleId', 'chairRoleId', 'active']),
  // Risk assessments (step 10).
  risk_assessment_form_updated: code('risks', 'risk_assessment_form', ['code', 'changed', 'active', 'reviewMonths']),
  risk_assessment_created: code('risks', 'risk_assessment', ['reference', 'formId', 'kind', 'orgUnitId', 'assessorId', 'supersedesId']),
  risk_assessment_row_added: code('risks', 'risk_assessment', ['rowId', 'answer', 'band']),
  risk_assessment_row_updated: code('risks', 'risk_assessment', ['rowId', 'answer', 'band']),
  risk_assessment_row_raised: code('risks', 'risk_assessment', ['rowId', 'riskId']),
  risk_assessment_row_linked: code('risks', 'risk_assessment', ['rowId', 'riskId']),
  risk_assessment_completed: code('risks', 'risk_assessment', ['rows']),
  risk_assessment_approved: code('risks', 'risk_assessment', ['reviewDueOn', 'supersedesId']),
  risk_approval_route_created: code('risks', 'approval_route', ['subject', 'variant', 'name', 'steps']),
  risk_approval_route_updated: code('risks', 'approval_route', ['name', 'steps', 'active']),
  // The starting settings reworded for existing clients (language review 12).
  risk_defaults_reworded_by_system: migration('risks', 'tenant', ['parts']),
  risk_defaults_created_by_system: migration('risks', 'tenant', ['matrix', 'categories', 'committees', 'routes', 'forms']),

  // Training and awareness (docs/specs/training.md).
  training_settings_changed: code('training', 'tenant', ['defaultDueDays', 'renewBeforeDays', 'escalateAfterDays', 'complianceTarget']),
  training_course_created: code('training', 'training_course', ['code', 'delivery', 'ownerId', 'ownerUnitId', 'renewalMonths', 'locales', 'documentIds']),
  training_course_updated: code('training', 'training_course', ['changed', 'active', 'ownerUnitId', 'ownerId', 'renewalMonths']),
  // Its draft written (security review 25, L6): what changed, not the text.
  training_course_draft_saved: code('training', 'training_course', ['version', 'changed', 'locales']),
  // A compliance view exported to CSV (quality review 5, T1): what of, never who.
  training_compliance_exported: code('training', 'tenant', ['view', 'groupedBy', 'state', 'orgUnitId', 'courseId', 'jobRoleId', 'locale', 'rows']),
  // Signed by its publisher (decision 7): the hash of what was published.
  training_course_version_published: code('training', 'training_course', ['version', 'retrainingNeeded', 'contentHash', 'signatureId', 'askedAgain']),
  training_requirement_created: code('training', 'training_requirement', ['courseId', 'orgUnitId', 'jobRoleId', 'kind', 'dueDays']),
  training_requirement_updated: code('training', 'training_requirement', ['kind', 'dueDays']),
  training_requirement_ended: code('training', 'training_requirement', ['noteId']),
  // A course asked of a person by a manager; and, once a run per client,
  // what the training check assigned and withdrew from the matrix.
  training_assigned: code('training', 'training_assignment', ['courseId', 'userId', 'dueOn', 'reason', 'noteId']),
  training_assigned_by_system: code('training', 'tenant', ['assigned', 'reasonsAdded', 'withdrawn', 'reasonsDropped']),
  training_due_changed: code('training', 'training_assignment', ['from', 'to', 'noteId', 'originalDueOn']),
  training_assignment_withdrawn: code('training', 'training_assignment', ['why', 'noteId']),
  // Training records (step 4): completed online and signed by the person;
  // recorded by a manager from proof of training done elsewhere; voided.
  // Audited against the record itself (security review 25, L6).
  training_completed: code('training', 'training_record', ['courseId', 'version', 'signatureId', 'certificateNumber', 'expiresOn']),
  training_recorded_external: code('training', 'training_record', ['courseId', 'userId', 'version', 'signatureId', 'certificateNumber', 'completedOn', 'expiresOn']),
  training_record_voided: code('training', 'training_record', ['courseId', 'noteId', 'signatureId', 'reopened']),
  training_record_imported: code('training', 'training_record', ['batchId', 'listHash', 'position', 'userId', 'courseId', 'version', 'signatureId', 'certificateNumber', 'completedOn', 'expiresOn', 'reference']),
  // Sessions and signed attendance (docs/specs/training.md, "Sessions").
  training_session_created: code('training', 'training_session', ['reference', 'courseId', 'orgUnitId', 'startsAt', 'trainerIds', 'capacity']),
  training_session_updated: code('training', 'training_session', ['changed']),
  training_session_cancelled: code('training', 'training_session', ['noteId']),
  training_session_people_changed: code('training', 'training_session', ['added', 'removed']),
  training_session_signing_opened: code('training', 'training_session', []),
  // Written under the attendee, whose password or PIN signed it, with the
  // trainer's device when it was shared.
  training_attendance_signed: code('training', 'training_session', ['how', 'signatureId', 'deviceUserId']),
  training_attendance_struck: code('training', 'training_session', ['attendanceId', 'userId', 'noteId']),
  training_attendance_from_paper: code('training', 'training_session', ['userId', 'paperReference']),
  training_session_states_changed: code('training', 'training_session', ['states']),
  training_session_signed_off: code('training', 'training_session', ['signatureId', 'listHash', 'records', 'waitingForQuiz']),
  // Quizzes (docs/specs/training.md, "Quizzes"): written for a draft;
  // started and submitted by the person (never the answers); more attempts
  // given by a manager.
  training_quiz_changed: code('training', 'training_course', ['passMark', 'questionsPerAttempt', 'maxAttempts', 'waitMinutes', 'timeLimitMinutes', 'questions']),
  training_quiz_started: code('training', 'training_course', ['attemptId', 'number']),
  training_quiz_submitted: code('training', 'training_course', ['attemptId', 'number', 'score', 'passed', 'late']),
  // The online part of a blended course (quality review 5, T8): it completes nothing by itself.
  training_online_part_completed: code('training', 'training_course', ['version', 'signatureId', 'records']),
  training_attempts_granted: code('training', 'training_course', ['userId', 'extra', 'noteId']),
  // A record's certificate printed to PDF: which, in what languages, and its fingerprint.
  // A person's training file exported (quality review 5, T2).
  // A held session's attendance sheet exported (quality review 5, T5).
  training_attendance_exported: code('training', 'training_course', ['trainingSessionId', 'reference', 'format', 'locale', 'pages', 'sha256']),
  training_file_exported: code('training', 'user', ['format', 'locale', 'pages', 'sha256']),
  training_certificate_printed: code('training', 'training_course', ['recordId', 'certificateNumber', 'languages', 'pages', 'sha256']),

  // Investigations and root cause analysis (docs/specs/investigations.md).
  // Security review 28, M1: the memory of a sentinel flag released by a second person.
  incident_sentinel_released: code('incidents', 'incident', ['clearedBy', 'reasonGiven']),
  investigation_opened: code('investigations', 'investigation', ['reference', 'incidentIds', 'leadId', 'memberIds', 'orgUnitId', 'dueOn', 'sentinel']),
  investigation_updated: code('investigations', 'investigation', ['changed', 'leadId', 'dueOn', 'sentinelDueOn', 'reasonGiven', 'noteId', 'incidentId']),
  investigation_members_changed: code('investigations', 'investigation', ['before', 'memberIds']),
  investigation_incident_linked: code('investigations', 'investigation', ['incidentId', 'sentinel', 'dueOn', 'sentinelDueOn']),
  investigation_incident_unlinked: code('investigations', 'investigation', ['incidentId', 'sentinel', 'sentinelDueOn']),
  investigation_cancelled: code('investigations', 'investigation', ['reasonGiven']),
  investigation_settings_changed: code('investigations', 'tenant', ['sentinelDays', 'otherDays', 'untrackedAlertDays']),
  investigation_route_changed: code('investigations', 'approval_route', ['steps', 'name']),
  investigation_entry_added: code('investigations', 'investigation', ['entry', 'entryId', 'noteKind', 'whys', 'classification']),
  investigation_entry_changed: code('investigations', 'investigation', ['entry', 'entryId', 'changed', 'reasonGiven', 'whys', 'classification']),
  investigation_entry_removed: code('investigations', 'investigation', ['entry', 'entryId']),
  investigation_recommendation_added: code('investigations', 'investigation', ['recommendationId', 'strength', 'hierarchy', 'causeIds']),
  investigation_recommendation_changed: code('investigations', 'investigation', ['recommendationId', 'changed', 'strength', 'hierarchy', 'causeIds']),
  investigation_recommendation_removed: code('investigations', 'investigation', ['recommendationId']),
  investigation_action_made: code('investigations', 'investigation', ['recommendationId', 'actionId', 'reference', 'strength']),
  investigation_report_saved: code('investigations', 'investigation', ['changed']),
  investigation_report_submitted: code('investigations', 'investigation', ['runId', 'contentHash', 'rootCauses', 'recommendations']),
  investigation_step_decided: code('investigations', 'investigation', ['runId', 'step', 'decision', 'signatureId', 'contentHash']),
  investigation_approved: code('investigations', 'investigation', ['runId', 'contentHash']),
  investigation_returned: code('investigations', 'investigation', ['runId', 'step', 'reasonGiven']),
  investigation_report_printed: code('investigations', 'investigation', ['locale', 'languages', 'pages', 'sha256']),

  // The shared actions engine (docs/specs/actions.md).
  // The tracker's list exported to CSV (actions.md, "The actions module"): its filters, never the search text.
  actions_exported: code('actions', 'tenant', ['filters', 'locale', 'rows']),
  // The client's action settings changed (actions.md, "Settings"): what changed, from and to.
  action_settings_changed: code('actions', 'tenant', ['changes']),
  // Quality review 7: the check became required, its record serious since.
  action_check_required: code('actions', 'action', ['reference', 'sourceType', 'sourceId', 'reason']),
  // One action printed (quality review 6, A6).
  action_printed: code('actions', 'action', ['reference', 'locale', 'pages', 'sha256']),
  action_created: code('actions', 'action', ['reference', 'sourceType', 'sourceId', 'ownerId', 'orgUnitId', 'dueOn', 'strength', 'hierarchy', 'followUpOf', 'followUpOfReference']),
  action_updated: code('actions', 'action', ['title', 'description', 'ownerId', 'orgUnitId', 'strength', 'hierarchy', 'status']),
  action_due_changed: code('actions', 'action', ['from', 'to', 'reasonGiven', 'noteId', 'originalDueOn', 'byOwner']),
  action_completed: code('actions', 'action', ['from', 'onTime', 'dueOn', 'checkDueOn']),
  action_verified: code('actions', 'action', ['outcome', 'next', 'followUpId']),
  action_cancelled: code('actions', 'action', ['from', 'reasonGiven']),
  action_reopened: code('actions', 'action', ['from', 'reasonGiven', 'noteId']),
  // A note corrected by a manager of the source (security review 15, M1): which, never the text.
  action_text_corrected: code('actions', 'action', ['field', 'noteId', 'part', 'versionId', 'replaces']),

  // Exports: what was downloaded, in which language, how many rows.
  documents_exported: code('exports', 'tenant', ['filters', 'locale', 'rows']),
  // The risk register as a CSV file (risk management, step 8): the risks
  // module's, as the register is.
  risks_exported: code('exports', 'tenant', ['filters', 'locale', 'rows'], { module: 'risks' }),
  acknowledgements_exported: code('exports', 'document', ['versionId', 'version', 'acknowledgementRound', 'locale', 'rows']),
  imports_exported: code('exports', 'tenant', ['locale', 'rows']),
  overdue_acknowledgements_exported: code('exports', 'tenant', ['locale', 'rows']),
  // The PCI DSS evidence view taken out as a file (docs/specs/pci-evidence-view.md, decision 11).
  pci_evidence_exported: code('exports', 'tenant', ['format', 'locale', 'rows', 'pages', 'sha256'], { module: 'core' }),
  person_acknowledgements_exported: code('exports', 'user', ['locale', 'rows']),

  // Written by Trustline's staff, from the admin portal.
  // `platformAdminName` names the staff member (`platformAdminEmail` in
  // entries written before the audit trail's step 7).
  subscription_changed: code('trustline', 'subscription', ['plan', 'status', 'modules', 'limits', 'aiAllowances', 'planUpdated', 'platformAdminId', 'platformAdminName'], { by: 'platform', legacy: ['platformAdminEmail'] }),
  import_window_changed: code('trustline', 'tenant', ['closesOn', 'reason', 'platformAdminId', 'platformAdminName'], { by: 'platform', module: 'policies', legacy: ['platformAdminEmail'] }),
  // Mirrored from Trustline's own log (spec, item 3): the client was made,
  // and what of it was changed (suspended or made active again, its time
  // zone, its languages, its standard, whether its records are invented for
  // a demonstration), with the old and new values. `demonstration` is a
  // field of `changes`, listed here to be worded.
  client_created_by_platform: code('trustline', 'tenant', ['slug', 'plan', 'platformAdminId', 'platformAdminName'], { by: 'platform' }),
  client_settings_changed_by_platform: code('trustline', 'tenant', ['changes', 'platformAdminId', 'platformAdminName', 'demonstration'], { by: 'platform' }),
  // How Trustline offers the client AI: on or off, each feature's provider
  // (where it processes) and model, the allowances, the medical option.
  // Trustline's staff have the signed contract addendum on file.
  ai_medical_agreement_confirmed: code('trustline', 'tenant', ['agreementId', 'version', 'confirmationReference', 'platformAdminId', 'platformAdminName'], { by: 'platform' }),
  ai_settings_changed: code('trustline', 'tenant', ['offered', 'features', 'allowances', 'medicalOptionAllowed', 'platformAdminId', 'platformAdminName'], { by: 'platform' }),
  // How the client's email is sent (docs/specs/email.md, "Per-client mail
  // delivery"): through its own mail service or Trustline's, and its own
  // sender. Never the connection, which is Trustline's.
  mail_settings_changed: code('trustline', 'tenant', ['ownMailService', 'fromAddress', 'fromName', 'replyTo', 'platformAdminId', 'platformAdminName'], { by: 'platform' }),

  // The audit trail itself.
  // The first entry the chain seals itself (migration 0058): how many were
  // there before, sealed as they then stood.
  audit_chain_started: { area: 'audit', entity: 'tenant', details: ['migration', 'sealedBefore', 'sealedOn'], by: 'database' },
  audit_entries_exported: code('audit', 'tenant', ['filters', 'locale', 'rows']),
  audit_chain_exported: code('audit', 'tenant', ['fromSeq', 'toSeq', 'entries', 'withheld']),
  audit_checkpoints_exported: code('audit', 'tenant', ['from', 'to', 'checkpoints']),
  // A record an external reviewer opened: what was examined.
  external_reviewer_viewed: code('audit', null, ['route', 'recordType', 'recordId', 'params', 'query']),
  // Addresses of sign-ins older than two years cleared (decision 7).
  audit_addresses_cleared: code('audit', 'tenant', ['before', 'count']),
  // A field of an entry masked by Trustline's operator on the organization's
  // order (security review 39, M1): which entry and field, never the value.
  audit_entry_redacted: code('audit', 'tenant', ['redactionId', 'seq', 'fieldPath', 'orderedBy', 'reason']),

  // Reports and measures (docs/specs/reports-and-measures.md).
  // A month's figures taken: one entry per client, module and month.
  measures_snapshot_taken: code('reports', 'tenant', ['month', 'module', 'method', 'rows']),
  // A correction asked for: recomputed by Trustline, never typed in.
  measure_correction_requested: code('reports', 'tenant', ['month', 'measures', 'unitId', 'reason', 'values']),
  measures_recomputed_by_system: migration('reports', 'tenant', ['reason', 'months']),
  // The starting categories of a patient's care marked as needing a
  // medical decision (migration 0085).
  incident_categories_marked_clinical_by_system: migration('incidents', 'tenant', ['categories']),
  report_settings_changed: code('reports', 'tenant', ['targets', 'baseline']),
  measures_exported: code('reports', 'tenant', ['filters', 'locale', 'rows']),
  // The reports of a period by type, harm level, category, unit or channel.
  incident_figures_exported: code('reports', 'tenant', ['filters', 'locale', 'rows']),
  // Committee packs (step 8): drafted, refreshed, commented, sent to the
  // committee's chair with its content hashed, sent back, and issued by
  // the chair's signature; and each PDF made of one.
  report_pack_created: code('reports', 'report_pack', ['number', 'month', 'unitId', 'sections']),
  report_pack_refreshed: code('reports', 'report_pack', ['number', 'sections']),
  report_pack_commentary_changed: code('reports', 'report_pack', ['number', 'sections']),
  // Committees (docs/specs/committees.md): a meeting planned, its minutes
  // written, sent to the chair, signed or the meeting cancelled; printed.
  // Never the minutes' text, a place or a reason (security review 27, M2):
  // which fields changed, and that a reason was given; the text is on the
  // rows, which change until signed, while the trail never does.
  // The committees themselves, kept under their own routes (decision 2).
  committee_created: code('organization', 'risk_committee', ['code', 'name', 'position', 'memberRoleId', 'chairRoleId', 'frequency', 'quorum', 'minutesDueDays', 'signatureDueDays']),
  committee_updated: code('organization', 'risk_committee', ['name', 'position', 'memberRoleId', 'chairRoleId', 'active', 'frequency', 'quorum', 'minutesDueDays', 'signatureDueDays']),
  committee_meeting_planned: code('reports', 'committee_meeting', ['reference', 'committeeId', 'meetingOn', 'startsAtTime', 'packId']),
  committee_meeting_updated: code('reports', 'committee_meeting', ['meetingOn', 'startsAtTime', 'packId', 'changed']),
  committee_attendees_set: code('reports', 'committee_meeting', ['present', 'apologies', 'absent', 'inAttendance', 'outsiders']),
  committee_item_added: code('reports', 'committee_meeting', ['itemId', 'position']),
  committee_item_updated: code('reports', 'committee_meeting', ['itemId', 'changed']),
  committee_item_removed: code('reports', 'committee_meeting', ['itemId']),
  committee_items_reordered: code('reports', 'committee_meeting', ['itemIds']),
  committee_item_actions_set: code('reports', 'committee_meeting', ['itemId', 'actions']),
  committee_item_records_set: code('reports', 'committee_meeting', ['itemId', 'records', 'takenOffUnavailable']),

  // Third-party service providers (docs/specs/third-party-providers.md,
  // decision 7): which fields changed, never their text.
  provider_created: code('providers', 'provider', ['reference', 'status', 'accountData', 'ownerId', 'compliance']),
  provider_updated: code('providers', 'provider', ['changed', 'status', 'ownerId', 'compliance', 'aocExpiresOn', 'nextReviewOn']),
  provider_ended: code('providers', 'provider', ['endedOn']),
  provider_responsibilities_set: code('providers', 'provider', ['responsibilities']),
  provider_reviewed: code('providers', 'provider', ['reviewId', 'reviewedOn', 'outcome', 'aocExpiresOn', 'nextReviewOn']),
  // The compliance calendar (docs/specs/compliance-calendar.md).
  control_check_created: code('compliance', 'control_check', ['reference', 'frequencyMonths', 'performerId', 'reviewerId', 'nextDueOn', 'requirements', 'starterCode']),
  control_check_updated: code('compliance', 'control_check', ['changed', 'frequencyMonths', 'performerId', 'reviewerId', 'nextDueOn', 'requirements']),
  // No free text in these entries: that a reason or reference was given, that the algorithm changed (security review 36, M1).
  control_check_ended: code('compliance', 'control_check', ['reasonGiven']),
  // `performedOn`: the day it was performed; `recordedLate`: recorded later
  // than that, a check performed before the calendar was used (decision 12),
  // with a reason given (never the reason).
  control_check_performed: code('compliance', 'control_check', ['occurrenceId', 'dueOn', 'result', 'evidenceReferenceGiven', 'performedOn', 'recordedLate', 'reasonGiven']),
  control_check_signed: code('compliance', 'control_check', ['occurrenceId', 'dueOn', 'result', 'signatureId', 'evidenceFiles', 'nextDueOn', 'performedOn', 'recordedLate']),
  control_check_remediation_set: code('compliance', 'control_check', ['occurrenceId']),
  // The PCI inventory (docs/specs/pci-inventory.md).
  inventory_component_created: code('inventory', 'inventory_component', ['reference', 'kind', 'scope', 'ownerId']),
  inventory_component_updated: code('inventory', 'inventory_component', ['changed', 'kind', 'scope', 'ownerId']),
  inventory_component_retired: code('inventory', 'inventory_component', ['reasonGiven']),
  inventory_crypto_created: code('inventory', 'inventory_crypto', ['reference', 'kind', 'ownerId', 'componentId', 'endsOn']),
  inventory_crypto_updated: code('inventory', 'inventory_crypto', ['changed', 'ownerId', 'componentId', 'endsOn']),
  inventory_crypto_retired: code('inventory', 'inventory_crypto', ['reasonGiven']),
  committee_minutes_sent: code('reports', 'committee_meeting', ['reference', 'contentHash', 'chairId']),
  committee_minutes_returned: code('reports', 'committee_meeting', ['reference', 'reasonGiven']),
  committee_minutes_signed: code('reports', 'committee_meeting', ['reference', 'contentHash', 'signatureId', 'actionIds']),
  committee_meeting_cancelled: code('reports', 'committee_meeting', ['reference', 'reasonGiven']),
  committee_minutes_printed: code('reports', 'committee_meeting', ['reference', 'locale', 'pages', 'sha256']),
  report_pack_sent_for_signature: code('reports', 'report_pack', ['number', 'contentHash', 'chairId', 'committeeId', 'meetingOn']),
  report_pack_sent_back: code('reports', 'report_pack', ['number', 'reason']),
  report_pack_issued: code('reports', 'report_pack', ['number', 'contentHash', 'signatureId']),
  report_pack_pdf_made: code('reports', 'report_pack', ['number', 'locale', 'pages', 'sha256']),

  // Full data export (docs/specs/data-export.md). Of the whole client's
  // data, whatever modules it has now: core.
  data_export_requested: code('exports', 'tenant', ['exportId', 'reason', 'note', 'locale', 'includePdfs'], { module: 'core' }),
  data_export_approved: code('exports', 'tenant', ['exportId'], { module: 'core' }),
  data_export_refused: code('exports', 'tenant', ['exportId', 'reason'], { module: 'core' }),
  data_export_cancelled: code('exports', 'tenant', ['exportId'], { module: 'core' }),
  // By the export worker: not approved within 7 days.
  data_export_lapsed: code('exports', 'tenant', ['exportId'], { module: 'core' }),
  data_export_ready: code('exports', 'tenant', ['exportId', 'archiveSha256', 'sizeBytes', 'counts'], { module: 'core' }),
  data_export_failed: code('exports', 'tenant', ['exportId', 'kind', 'attempt', 'final'], { module: 'core' }),
  data_export_downloaded: code('exports', 'tenant', ['exportId', 'archiveSha256', 'download'], { module: 'core' }),
  // Its file deleted: past its last day, or downloaded the most times.
  data_export_expired: code('exports', 'tenant', ['exportId', 'by'], { module: 'core' }),
  // Trustline's second approval, for a client with one holder of
  // `data.export`, on its contract contact's written request (decision 3):
  // written by `data_export_second_approval()`, called by the portal.
  data_export_approved_by_trustline: code('exports', 'tenant', ['exportId', 'writtenRequest', 'platformAdminId', 'platformAdminName'], { module: 'core', by: 'platform' }),
  // The contract's end, its exit window and its retention, set by
  // Trustline's staff (docs/specs/data-export.md).
  contract_end_set: code('trustline', 'tenant', ['endsOn', 'exitUntil', 'retainUntil', 'contractContact', 'platformAdminId', 'platformAdminName'], { by: 'platform' }),
} as const satisfies Record<string, ActionInfo>;

/** The module each area belongs to, unless its action says otherwise. */
const AREA_MODULE: Record<AuditArea, AuditModule> = {
  sign_in: 'core',
  accounts: 'core',
  organization: 'core',
  incidents: 'incidents',
  documents: 'policies',
  // Risk management; and the shared actions engine, whose every action is a
  // risk's so far (docs/specs/actions.md, decision 3).
  risks: 'risks',
  actions: 'risks',
  exports: 'policies',
  trustline: 'core',
  audit: 'core',
  reports: 'core',
  training: 'training',
  investigations: 'investigations',
  providers: 'providers',
  compliance: 'compliance',
  inventory: 'inventory',
};

/** The module an action's entries belong to. */
export const moduleOfAction = (action: AuditAction): AuditModule => {
  const info: ActionInfo = AUDIT_ACTIONS[action];
  return info.module ?? AREA_MODULE[info.area];
};

export type AuditAction = keyof typeof AUDIT_ACTIONS;

/** Every key an entry's details may hold, worded in every language. */
export type AuditDetailKey = (typeof AUDIT_ACTIONS)[AuditAction]['details'][number];

/** The keys an action's stored entries may hold: its details, and its legacy keys. */
export const storedKeysOf = (action: AuditAction): readonly string[] => {
  const info: ActionInfo = AUDIT_ACTIONS[action];
  return [...info.details, ...(info.legacy ?? [])];
};

export const isAuditAction = (action: string): action is AuditAction =>
  Object.hasOwn(AUDIT_ACTIONS, action);

/** Who acted, when it was not one of the client's people. */
export const AUDIT_ACTORS = ['system', 'trustline_staff', 'reporter', 'anonymous'] as const;
export type AuditActor = (typeof AUDIT_ACTORS)[number];
