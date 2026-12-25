/**
 * What a full data export holds (docs/specs/data-export.md, "Every module's
 * records"): every table with `tenant_id` is here, either exported (its
 * file, and each column left out with the reason) or excluded with the
 * reason. `coverage.spec.ts` fails for a table that is in neither, for a
 * table here that does not exist, and for a column whose name looks like
 * a secret (`SECRET_LIKE`) that is neither left out nor kept with a reason.
 * So a new module's tables, and a new secret column, cannot be forgotten.
 *
 * **Adding a table** (a new module, a branch merging): one line,
 * `my_table: exported('area/my_table')`, or `excluded('why')`; `omit` /
 * `keep` for any column the test names; and its columns exported in
 * `coverage-columns.ts`. A column not listed there is left out of the
 * archive and fails the test until it is decided (security review 19, L2). A table read by people in
 * a spreadsheet may also get a CSV file in `CSV_FILES`, with its headings
 * in `wording/<lang>.ts` under `csv`.
 */

/** A column whose name says it may hold a secret or a secret's fingerprint. */
export const SECRET_LIKE = /hash|secret|token|salt|password|pin|key|code/;

export type Exported = {
  kind: 'export';
  /** The file in the archive, without its extension: `<folder>/<name>`. */
  file: string;
  /** Columns left out of the file, each with the reason. */
  omit: Record<string, string>;
  /** Columns whose name looks like a secret, kept, each with the reason. */
  keep: Record<string, string>;
};
export type Excluded = { kind: 'exclude'; reason: string };
export type Coverage = Exported | Excluded;

const exported = (
  file: string,
  how: { omit?: Record<string, string>; keep?: Record<string, string> } = {},
): Exported => ({ kind: 'export', file, omit: how.omit ?? {}, keep: how.keep ?? {} });
const excluded = (reason: string): Excluded => ({ kind: 'exclude', reason });

const SECRET = 'A secret, or the fingerprint of one: of no use outside Trustline, and never to leave it.';
const LOCKS = 'Counters and locks of sign-in and signing, which never leave Trustline.';
const CHAIN = 'The audit chain’s links and seals, to check it.';
const SIGNED = 'The fingerprint of what was signed, to check the signature against the text.';
const CODES = 'An identifying code chosen by the organization, not a secret.';
const TRUSTLINE_AI = 'Which of Trustline’s own provider connections served it: Trustline’s, which the client is not shown (security review 19, L2).';
const RISK_BAND = 'The code of a band of the risk matrix (low, medium, high, extreme), not a secret.';

export const COVERAGE: Record<string, Coverage> = {
  // Investigations and root cause analysis (docs/specs/investigations.md).
  investigation_settings: exported('investigations/settings'),
  investigations: exported('investigations/investigations'),
  investigation_members: exported('investigations/members'),
  investigation_incidents: exported('investigations/incidents'),
  investigation_timeline: exported('investigations/timeline'),
  investigation_notes: exported('investigations/notes'),
  investigation_why_chains: exported('investigations/why-chains'),
  investigation_categories: exported('investigations/categories', { keep: { code: 'Which starting category of the fishbone it is, not a secret.' } }),
  investigation_causes: exported('investigations/causes'),
  investigation_recommendations: exported('investigations/recommendations'),
  investigation_recommendation_causes: exported('investigations/recommendation-causes'),
  investigation_reports: exported('investigations/reports', { keep: { content_hash: SIGNED } }),
  investigation_due_changes: exported('investigations/due-changes'),
  investigation_reminders: exported('investigations/reminders'),
  investigation_weekly_digests: exported('investigations/weekly-digests'),
  investigation_note_versions: exported('investigations/note-versions'),
  investigation_sentinel_alerts: exported('investigations/sentinel-alerts'),
  // Structure, people, settings.
  org_units: exported('structure/org_units', { keep: { code: CODES } }),
  users: exported('people/users', {
    omit: {
      password_hash: SECRET,
      signing_pin_hash: SECRET,
      failed_attempts: LOCKS,
      locked_until: LOCKS,
      signing_pin_failures: LOCKS,
      signing_pin_locked_at: LOCKS,
    },
    keep: {
      password_changed_at: 'When a password was last chosen, not the password.',
      signing_pin_set_at: 'When a signing PIN was set, not the PIN.',
    },
  }),
  roles: exported('people/roles', { keep: { code: CODES } }),
  role_assignments: exported('people/role_assignments'),
  email_preferences: exported('people/email_preferences'),
  email_settings: exported('organization/email_settings'),
  // The sent-email log (docs/specs/email.md, "The sent-email log"): to
  // whom each email of the last 30 days went, its subject and how it went.
  // Never a body, a link or a code: the table has none.
  email_log: exported('notifications/email_log', {
    omit: { queue_id: 'The queue row the email was sent from: the queue is not exported (email_queue), so it names nothing in the archive.' },
  }),
  // The client's own sender (docs/specs/email.md, "Per-client mail delivery").
  mail_client_settings: exported('organization/mail_settings', {
    omit: { connection_id: 'Which of Trustline’s own mail connections sends the client’s email: Trustline’s, which the client is not shown.' },
  }),
  module_starts: exported('organization/module_starts'),
  reference_counters: exported('organization/reference_counters'),
  subscriptions: exported('organization/subscription', {
    omit: {
      note: 'Trustline’s own note about the client, which the application cannot read.',
      contract_contact_name: 'Trustline’s record of whom the contract names, which the application cannot read; the client knows its own contact.',
      contract_contact_email: 'Trustline’s record of whom the contract names, which the application cannot read; the client knows its own contact.',
    },
  }),
  data_exports: exported('organization/data_exports', {
    omit: {
      storage_key: 'Where Trustline keeps an archive: of no use outside it.',
      wrapped_key: SECRET,
    },
    keep: {
      archive_sha256: 'The fingerprint of each archive made, to check it.',
      manifest_sha256: 'The fingerprint of each archive’s manifest, to check it.',
    },
  }),

  // Incidents.
  incidents: exported('incidents/incidents', {
    omit: {
      follow_up_code_hash: 'The secret an anonymous reporter follows their report with.',
      submission_id: 'The number a device gave its report, to send it once: says nothing about the incident.',
    },
  }),
  incident_events: exported('incidents/events'),
  incident_comments: exported('incidents/comments'),
  incident_categories: exported('incidents/categories', { keep: { code: CODES } }),
  incident_response_rules: exported('incidents/response_rules'),

  // Documents.
  documents: exported('documents/documents', { keep: { keywords: 'Words the organization files a document under.' } }),
  document_versions: exported('documents/versions'),
  document_types: exported('documents/types', { keep: { code: CODES } }),
  document_categories: exported('documents/categories', { keep: { code: CODES } }),
  document_audiences: exported('documents/audiences'),
  document_acknowledgements: exported('documents/acknowledgements'),
  document_acknowledgement_rounds: exported('documents/acknowledgement_rounds'),
  document_reviews: exported('documents/reviews'),
  document_review_rounds: exported('documents/review_rounds'),
  document_review_approvals: exported('documents/review_approvals'),
  document_imports: exported('documents/imports'),
  document_import_batches: exported('documents/import_batches', {
    keep: { list_hash: 'The fingerprint of the list imported, as signed.' },
  }),
  document_settings: exported('documents/settings'),
  policy_import_windows: exported('documents/import_windows'),
  policy_reminders: exported('documents/reminders'),
  approval_routes: exported('documents/approval_routes'),
  approval_route_steps: exported('documents/approval_route_steps'),
  approval_runs: exported('documents/approval_runs'),
  approval_run_steps: exported('documents/approval_run_steps'),
  signatures: exported('documents/signatures', { keep: { content_hash: SIGNED } }),

  // Risk management (docs/specs/risk-management.md) and the shared actions
  // engine (docs/specs/actions.md).
  risk_settings: exported('risks/settings'),
  risk_matrices: exported('risks/matrices'),
  risk_matrix_levels: exported('risks/matrix_levels'),
  risk_impact_domains: exported('risks/impact_domains'),
  risk_bands: exported('risks/bands', { keep: { code: RISK_BAND } }),
  risk_matrix_cells: exported('risks/matrix_cells', { keep: { band_code: RISK_BAND } }),
  risk_categories: exported('risks/categories', { keep: { code: CODES } }),
  // The organization's committees, the risk module's and the packs' (0099).
  committees: exported('organization/committees', { keep: { code: CODES } }),
  risks: exported('risks/risks', { keep: { keywords: 'Words the organization files a risk under.' } }),
  risk_ratings: exported('risks/ratings', { keep: { band_code: RISK_BAND } }),
  risk_controls: exported('risks/controls'),
  risk_reviews: exported('risks/reviews'),
  risk_events: exported('risks/events'),
  risk_notes: exported('risks/notes'),
  risk_reminders: exported('risks/reminders'),
  risk_acceptances: exported('risks/acceptances', { keep: { band_code: RISK_BAND } }),
  risk_incident_links: exported('risks/incident_links'),
  risk_assessment_forms: exported('risks/assessment_forms', { keep: { code: CODES } }),
  risk_assessments: exported('risks/assessments'),
  risk_assessment_rows: exported('risks/assessment_rows', { keep: { hazard_key: 'The key of a hazard of the form the row answers, not a secret.' } }),
  // Job roles (core) and training and awareness (docs/specs/training.md).
  job_roles: exported('structure/job_roles', { keep: { code: CODES } }),
  user_job_roles: exported('people/user_job_roles'),
  training_settings: exported('training/settings'),
  training_courses: exported('training/courses', { keep: { code: CODES } }),
  training_course_versions: exported('training/course_versions', { keep: { content_hash: SIGNED } }),
  training_course_documents: exported('training/course_documents'),
  training_notes: exported('training/notes'),
  training_requirements: exported('training/requirements'),
  training_assignments: exported('training/assignments'),
  training_assignment_events: exported('training/assignment_events'),
  training_reminders: exported('training/reminders'),
  training_records: exported('training/records', { keep: { content_hash: SIGNED } }),
  training_record_voids: exported('training/record_voids'),
  training_sessions: exported('training/training_sessions', {
    omit: { check_in_secret: SECRET },
    keep: { list_hash: SIGNED },
  }),
  training_session_trainers: exported('training/session_trainers'),
  training_session_people: exported('training/session_people'),
  training_attendance: exported('training/attendance'),
  training_attendance_strikes: exported('training/attendance_strikes'),
  training_signing_failures: exported('training/signing_failures'),
  training_session_reminders: exported('training/session_reminders'),
  training_online_parts: exported('training/online_parts'),
  training_weekly_digests: exported('training/weekly_digests'),
  training_quizzes: exported('training/quizzes'),
  training_questions: exported('training/questions'),
  training_quiz_attempts: exported('training/quiz_attempts'),
  training_attempt_grants: exported('training/attempt_grants'),
  actions: exported('actions/actions'),
  action_events: exported('actions/events'),
  action_notes: exported('actions/notes'),
  action_reminders: exported('actions/reminders'),
  action_settings: exported('actions/settings'),
  action_digests: exported('actions/digests'),
  // Corrected and earlier text, kept (decision Q8): in the full export only.
  action_text_versions: exported('actions/text_versions'),

  // Notifications and reports.
  notifications: exported('notifications/notifications'),
  measure_snapshots: exported('reports/measure_snapshots'),
  report_settings: exported('reports/settings'),
  // Committee packs, as issued or in preparation, with their commentary and hash.
  report_packs: exported('reports/packs', {
    keep: {
      content_hash: 'The SHA-256 of what the committee chair signed, to check the pack against: not a secret.',
      content_salt: 'The pack’s salt, hidden from readers in Trustline: with the full figures in this archive, it lets the organization recompute the fingerprint the chair signed.',
    },
  }),

  // Committees (docs/specs/committees.md): meetings, minutes, actions proposed.
  committee_meetings: exported('committees/meetings', {
    keep: {
      content_hash: 'The SHA-256 of the minutes the committee chair signed, to check them against: not a secret.',
      content_salt: 'The minutes’ salt: with the minutes in this archive, it lets the organization recompute the fingerprint the chair signed.',
    },
  }),
  committee_meeting_attendees: exported('committees/meeting_attendees'),
  committee_minute_items: exported('committees/minute_items'),
  committee_proposed_actions: exported('committees/proposed_actions'),
  committee_item_records: exported('committees/item_records'),

  // Evidence file attachments (docs/specs/attachments.md): their list here,
  // their files under attachments/ in the archive.
  attachments: exported('attachments/attachments', { omit: { storage_key: 'Where this deployment keeps the bytes: of no use outside it; the file itself is in the archive.' } }),
  // Third-party service providers (docs/specs/third-party-providers.md, decision 8).
  providers: exported('providers/providers'),
  provider_responsibilities: exported('providers/responsibilities'),
  provider_reviews: exported('providers/reviews'),

  // External notifications of incidents (docs/specs/incident-notifications.md, decision 8).
  incident_notice_clocks: exported('incidents/notice_clocks'),
  incident_notices: exported('incidents/notices'),
  incident_notice_defaults: exported('settings/incident_notice_defaults'),
  provider_reminders: excluded('When each provider reminder was sent, to send it once: the notifications themselves are exported.'),

  // The compliance calendar (docs/specs/compliance-calendar.md).
  control_checks: exported('compliance/checks', { keep: { starter_code: 'Which starter check it was brought in from, not a secret.' } }),
  control_check_occurrences: exported('compliance/occurrences'),
  // The PCI inventory (docs/specs/pci-inventory.md): what identifies keys and certificates, never their material.
  inventory_components: exported('inventory/components'),
  inventory_crypto: exported('inventory/keys-and-certificates'),
  control_check_reminders: excluded('When each control check reminder was sent, to send it once: the notifications themselves are exported.'),
  inventory_crypto_reminders: excluded('When each key or certificate reminder was sent, to send it once: the notifications themselves are exported.'),
  committee_meeting_reminders: exported('committees/meeting_reminders'),
  committee_reminders: exported('committees/committee_reminders'),
  committee_meeting_guests: exported('committees/meeting_guests'),

  // AI (docs/specs/ai-providers-and-allowances.md, ai-policy-drafting.md).
  // A request is recorded without its text, so its record goes whole.
  ai_client_settings: exported('ai/settings', {
    omit: {
      monthly_spending_limit_micro_usd: 'Trustline’s own limit on what it spends on the client’s AI, which the client is not shown.',
    },
  }),
  ai_client_features: exported('ai/features', {
    omit: { connection_id: TRUSTLINE_AI },
  }),
  ai_requests: exported('ai/requests', {
    omit: {
      connection_id: TRUSTLINE_AI,
      cost_micro_usd: 'What a request cost Trustline: Trustline’s control of its own costs, which the client is not shown (security review 19, L2).',
    },
    keep: {
      input_tokens: 'How much was sent, counted in the provider’s units: not a secret.',
      output_tokens: 'How much was answered, counted in the provider’s units: not a secret.',
      unit_key: 'The id of the draft a request belongs to: not a secret.',
    },
  }),
  ai_usage_notices: exported('ai/usage_notices'),
  organization_profiles: exported('organization/profile'),
  document_designs: exported('documents/designs'),
  drafting_sessions: exported('ai/drafting_sessions'),
  drafting_messages: exported('ai/drafting_messages'),
  drafting_versions: exported('ai/drafting_versions'),
  // Insights on incidents (docs/specs/ai-insights.md): what the client
  // switched on, the medical option's agreement as signed, and every
  // suggestion with what was done with it.
  ai_insight_settings: exported('ai/insight_settings'),
  ai_agreements: exported('ai/agreements'),
  ai_suggestions: exported('ai/suggestions'),
  // The chat assistant (docs/specs/ai-conversational-assistant.md): what the
  // client switched on. A person's conversations are theirs alone
  // (decision 4): the organization's export, which its administrators
  // download, holds none of them, nor what the assistant proposed in them
  // (security review 22, M2). What was done through it is in the audit
  // trail.
  assistant_settings: exported('ai/assistant_settings'),
  // WhatsApp reporting (docs/specs/whatsapp-reporting.md, "Privacy"). A
  // confirmed report is exported as its incident; what WhatsApp delivered is
  // held for review only, and deleted 90 days after the decision.
  whatsapp_channels: excluded('Which WhatsApp number Trustline connected for the client, and the variable its access token is in: Trustline’s set-up, shown on the settings page.'),
  whatsapp_numbers: excluded('Staff WhatsApp numbers, kept only as a keyed fingerprint and the last four digits, to know who sent a report: of no use outside Trustline.'),
  whatsapp_link_codes: excluded(SECRET),
  whatsapp_reports: excluded('WhatsApp reports waiting for review or decided: a confirmed one is exported as its incident, and its messages are deleted 90 days after the decision.'),
  whatsapp_messages: excluded('The messages and voice notes as WhatsApp delivered them, held for review only and deleted 90 days after the report is decided.'),
  whatsapp_outbox: excluded('Replies waiting to be sent on WhatsApp, to send each once: what was decided is in the audit trail.'),
  assistant_actions: excluded('What the chat assistant proposed in a person’s own conversation, done or not: part of the conversation, which nobody else reads (decision 4). What was done through it is in the audit trail.'),
  assistant_conversations: excluded('A person’s own conversations with the chat assistant, which nobody else at the organization reads, its administrators included (decision 4).'),
  assistant_usage: excluded('How many messages a person sent the chat assistant in an hour, for its hourly limit: part of their own use, which nobody else reads (decision 4), removed after two hours.'),
  assistant_messages: excluded('The messages of a person’s own conversations with the chat assistant, which nobody else at the organization reads (decision 4).'),

  // The audit trail.
  audit_log: exported('audit/audit_log', {
    keep: { ip_salt: 'With the address, checks it against the commitment the chain holds.' },
  }),
  audit_chain: exported('audit/audit_chain', {
    keep: { prev_hash: CHAIN, body_hash: CHAIN, hash: CHAIN, ip_commitment: CHAIN },
  }),
  audit_chain_checkpoints: exported('audit/audit_chain_checkpoints', {
    keep: { hash: CHAIN, key_id: 'Which of Trustline’s published keys signed the checkpoint.' },
  }),
  audit_chain_verifications: exported('audit/audit_chain_verifications'),
  audit_redactions: exported('audit/audit_redactions', {
    keep: {
      key_id: 'Which of Trustline’s published keys signed the redaction.',
      original_body_hash: CHAIN,
      redacted_body_hash: CHAIN,
    },
  }),

  // Excluded.
  audit_chain_heads: excluded('The chain’s last link, rebuilt from audit/audit_chain.'),
  sessions: excluded('Sign-in sessions: hashes of secrets, of no use outside Trustline.'),
  user_tokens: excluded('Invitation and password links: hashes of secrets, of no use outside Trustline.'),
  sign_in_codes: excluded('One-time sign-in codes of external reviewers: hashes of secrets, of no use outside Trustline.'),
  user_two_factor: excluded('Two-factor sign-in secrets, encrypted with a key of the deployment: of no use outside Trustline, and never handed out.'),
  two_factor_recovery_codes: excluded('Two-factor recovery codes: hashes of secrets, of no use outside Trustline.'),
  two_factor_challenges: excluded('Pending two-factor sign-ins: hashes of secrets, kept ten minutes.'),
  email_queue: excluded('Emails waiting or sent, with delivery errors, kept for support only (email.md, section 7). What each person was told is in notifications/.'),
  email_outbox: excluded('Copies of emails and addresses, kept 30 days for support only (email.md, section 7).'),
};

/** How a CSV cell is worded from its column. */
export type CsvAs =
  | 'text'
  | 'number'
  | 'bool'
  | 'code'
  | 'localized'
  | 'moment'
  | 'day'
  | 'month'
  | 'unit'
  | 'user'
  | 'incident'
  | 'document'
  | 'version'
  | 'incidentCategory'
  | 'documentType'
  | 'documentCategory'
  | 'measure'
  // A training course, by its code.
  | 'course'
  // A training code, or a list of them, worded as `values['training.<code>']`.
  | 'training'
  // An investigation, by its reference; an action, by its reference.
  | 'investigation'
  | 'action'
  // An investigation's code, worded as `values['investigation.<code>']`.
  | 'investigationCode';

export type CsvFile = { columns: { column: string; as: CsvAs }[] };

const cols = (spec: Record<string, CsvAs>): CsvFile => ({
  columns: Object.entries(spec).map(([column, as]) => ({ column, as })),
});

/**
 * The tables people open in a spreadsheet (spec, "Formats"), each as a CSV
 * file beside its JSON Lines file, in the language asked for. Its headings
 * are in `wording/<lang>.ts` under `csv.<table>`. The worded audit log is
 * made by the audit trail's own export.
 */
export const CSV_FILES: Record<string, CsvFile> = {
  users: cols({
    name: 'localized', email: 'text', phone: 'text', job_title: 'text', employee_number: 'text', org_unit_id: 'unit',
    status: 'code', kind: 'code', preferred_locale: 'text', created_at: 'moment', last_sign_in_at: 'moment',
  }),
  org_units: cols({ code: 'text', name: 'localized', type: 'code', parent_id: 'unit', active: 'bool', created_at: 'moment' }),
  incidents: cols({
    reference: 'text', type: 'code', category_id: 'incidentCategory', org_unit_id: 'unit', occurred_at: 'moment',
    reported_at: 'moment', harm_level: 'code', is_sentinel: 'bool', status: 'code', channel: 'code', reported_by: 'user',
    owner_unit_id: 'unit', assigned_to: 'user', triaged_at: 'moment', closed_at: 'moment', description: 'text',
    immediate_action: 'text', closure_summary: 'text',
  }),
  incident_events: cols({
    incident_id: 'incident', occurred_at: 'moment', kind: 'code', actor_id: 'user', from_status: 'code', to_status: 'code',
  }),
  documents: cols({
    number: 'text', title: 'localized', type_id: 'documentType', category_id: 'documentCategory', owner_id: 'user',
    owner_unit_id: 'unit', confidentiality: 'code', status: 'code', next_review_on: 'day', last_reviewed_on: 'day', retired_at: 'moment',
  }),
  document_acknowledgements: cols({
    version_id: 'version', user_id: 'user', assigned_at: 'moment', due_on: 'day', acknowledged_at: 'moment',
  }),
  document_acknowledgement_rounds: cols({
    version_id: 'version', user_id: 'user', round: 'number', assigned_at: 'moment', due_on: 'day', acknowledged_at: 'moment', closed_at: 'moment',
  }),
  document_reviews: cols({
    document_id: 'document', due_on: 'day', outcome: 'code', reviewed_by: 'user', reviewed_at: 'moment', next_review_on: 'day',
    comment: 'text',
  }),
  measure_snapshots: cols({
    month: 'month', measure: 'measure', org_unit_id: 'unit', value: 'number', numerator: 'number', denominator: 'number',
    target: 'number', status: 'code', method: 'code', revision: 'number',
  }),
  // Training (docs/specs/training.md, "Export"; security review 25, L8):
  // who completed what and how, and what was asked of whom.
  training_records: cols({
    user_id: 'user', course_id: 'course', how: 'training', completed_on: 'day', expires_on: 'day', certificate_number: 'text',
    recorded_by: 'user', external_issuer: 'text', external_number: 'text', created_at: 'moment',
  }),
  training_assignments: cols({
    user_id: 'user', course_id: 'course', status: 'training', reasons: 'training', due_on: 'day', original_due_on: 'day',
    assigned_at: 'moment', assigned_by: 'user', completed_at: 'moment', withdrawn_at: 'moment', withdrawn_why: 'training',
  }),
  // Investigations (docs/specs/investigations.md, "Export"): each
  // investigation with its report's draft, its causes and its
  // recommendations. Notes, the timeline and the 5 Whys are in the JSON
  // Lines files beside them.
  investigations: cols({
    reference: 'text', title: 'localized', org_unit_id: 'unit', lead_id: 'user', status: 'investigationCode', sentinel: 'bool',
    due_on: 'day', original_due_on: 'day', opened_by: 'user', opened_at: 'moment', cancelled_at: 'moment', cancel_reason: 'text',
    approved_at: 'moment', summary: 'localized', findings: 'localized', conclusions: 'localized',
  }),
  investigation_causes: cols({
    investigation_id: 'investigation', text: 'localized', classification: 'investigationCode', written_by: 'user',
    written_at: 'moment', removed_at: 'moment',
  }),
  investigation_recommendations: cols({
    investigation_id: 'investigation', text: 'localized', strength: 'investigationCode', hierarchy: 'investigationCode',
    proposed_owner_id: 'user', proposed_due_on: 'day', action_id: 'action', written_by: 'user', written_at: 'moment', removed_at: 'moment',
  }),
};

/** The most rows of one CSV file: spreadsheets open no more. */
export const CSV_PART_ROWS = 1_000_000;
