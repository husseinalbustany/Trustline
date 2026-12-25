import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  date,
  foreignKey,
  index,
  boolean,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgPolicy,
  pgRole,
  pgTable,
  primaryKey,
  text,
  time,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  AI_FEATURES,
  NO_AI_ALLOWANCES,
  type AiAllowances,
} from '../ai/features.js';
import { AI_PROVIDER_KINDS, INFERENCE_TYPES } from '../ai/provider.js';
import {
  ASSISTANT_ACTION_KINDS,
  ASSISTANT_ACTION_STATUSES,
  ASSISTANT_ROLES,
} from '../assistant/kinds.js';
import {
  INSIGHT_RUNS,
  SUGGESTION_KINDS,
  SUGGESTION_STATUSES,
  SUGGESTION_TRIGGERS,
} from '../insights/kinds.js';
import type { Localized } from '../i18n/locales.js';
import {
  SUBSCRIPTION_STATUSES,
  type Extras,
  type Limits,
} from '../subscriptions/modules.js';

// The role the API connects as. It owns nothing and cannot bypass row-level
// security. migrate.ts creates it before the migrations run.
export const appRole = pgRole('trustline_app').existing();

// The role the admin portal connects as. It manages the client records and
// reaches no hospital data.
export const platformRole = pgRole('trustline_platform').existing();

// The tenant the current transaction acts for, set by TenantDb.withTenant().
// Unset means no tenant, so every policy below matches no rows.
const currentTenant = sql`nullif(current_setting('app.tenant_id', true), '')::uuid`;

// The person the transaction acts for, set by TenantDb.withTenant() when it
// is asked to (`userId`). Unset means nobody, so a policy on it matches no
// rows.
const currentUser = sql`nullif(current_setting('app.user_id', true), '')::uuid`;

/**
 * Rows kept to one person within a client, whoever else of the client
 * asks, its administrators included (the chat assistant's conversations,
 * decision 4; security review 22, L2): restrictive, on top of the client's
 * isolation.
 */
const ownOnly = (name: string, using: ReturnType<typeof sql>) =>
  pgPolicy(name, { as: 'restrictive', for: 'all', to: appRole, using, withCheck: using });

const tenantIsolation = () =>
  pgPolicy('tenant_isolation', {
    as: 'permissive',
    for: 'all',
    to: appRole,
    using: sql`tenant_id = ${currentTenant}`,
    withCheck: sql`tenant_id = ${currentTenant}`,
  });

// Informational (docs/specs/industry-profiles.md, decision 5): optional,
// with the information-security standards beside the hospital ones.
export const accreditationStandard = pgEnum('accreditation_standard', [
  'JCI',
  'CBAHI',
  'PCI_DSS_4',
  'ISO_27001',
]);

// A client's industry profile (docs/specs/industry-profiles.md, decision 1):
// what its incidents are called, what counts as serious, its defaults.
export const industryProfile = pgEnum('industry_profile', ['healthcare', 'infosec']);

export const orgUnitType = pgEnum('org_unit_type', [
  'facility',
  'department',
  'unit',
]);

// `deleted`: the client's data deleted after its contract ended
// (docs/specs/data-export.md, "At the end of a contract"): its row stays
// as a stub, its identifier never reused, so Trustline's log keeps its
// reference.
export const tenantStatus = pgEnum('tenant_status', ['active', 'suspended', 'deleted']);

export const signInMethod = pgEnum('sign_in_method', [
  'password',
  'sso',
  'both',
]);

export const tenants = pgTable(
  'tenants',
  {
    id: uuid().primaryKey().defaultRandom(),
    slug: text().notNull().unique(),
    // The client's name in each of its languages.
    name: jsonb().$type<Localized>().notNull(),
    // The languages this client works in. Its text is written in these only.
    locales: text()
      .array()
      .notNull()
      .default(sql`'{en}'::text[]`),
    accreditationStandard: accreditationStandard(),
    // Set when the client is made; changed only while it has no incidents.
    industryProfile: industryProfile().notNull().default('healthcare'),
    defaultLocale: text().notNull().default('en'),
    // Where this tenant's data must be hosted. Null until the launch regions
    // are decided.
    dataRegion: text(),
    status: tenantStatus().notNull().default('active'),
    // When the client last went to or from suspended, by the database's
    // clock: every session and one-time link issued before it is void, so
    // reactivating a client brings none of them back. Null if it never did.
    accessResetAt: timestamp({ withTimezone: true }),
    signInMethod: signInMethod().notNull().default('password'),
    // Whether an incident can be reported without signing in, through the
    // hospital's link or QR code. Off until the hospital switches it on: it
    // is the one setting here that the hospital itself may change.
    publicReporting: boolean().notNull().default(false),
    // The hospital's own clock, as an IANA name ("Asia/Beirut"). Every day
    // the API works out for this hospital is a day there: the day a report
    // was made, "the last 30 days", a deadline counted in days. Set from the
    // admin portal, never by the hospital and never taken from a browser.
    timeZone: text().notNull().default('UTC'),
    // Whether the client's records are invented, for a demonstration
    // (docs/specs/demonstration-clients.md): every signed-in page, PDF and
    // full export then says they are not real compliance evidence. Set by
    // Trustline's staff from the admin portal, or by a seed; never by the
    // client, whose role may not write the column.
    demonstration: boolean().notNull().default(false),
    // How the hospital's screens look, for everyone in it
    // (docs/specs/hospital-looks.md): `calm` (the dark side menu and
    // Trustline's teal, the default), `bright` (a white menu across the top,
    // indigo, roomy) or `night` (dark, a slim icon menu, compact). Chosen by
    // the hospital's own administrators; a migration grants the application
    // this column alone besides public_reporting.
    look: text().notNull().default('calm'),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('tenants_look', sql`${t.look} in ('calm', 'bright', 'night')`),
    // What the API stores, kept by the database too, so that a script or a
    // mistake cannot leave a hospital on a clock nothing can read: `UTC`, or
    // a name of the form Area/Location (one more part at most), each part
    // starting with a capital letter or a digit as IANA writes them, and
    // nothing from the `Etc/` area, whose names are offsets. Which names
    // exist is for the API to check against the runtime: the database's own
    // list of zones is not the same one.
    check(
      'tenants_time_zone_shape',
      sql`${t.timeZone} = 'UTC' or (${t.timeZone} ~ '^[A-Z][A-Za-z_]*(/[A-Z0-9][A-Za-z0-9_+-]*){1,2}$' and ${t.timeZone} !~ '^Etc/')`,
    ),
    // The application reads every client record: it has to find one by its
    // identifier before anyone has signed in.
    pgPolicy('tenants_app_read', {
      as: 'permissive',
      for: 'select',
      to: appRole,
      using: sql`true`,
    }),
    // It may change only the record of the hospital it is acting for, and a
    // migration grants it only the column above. So one hospital can never
    // open another to the internet.
    pgPolicy('tenants_app_own_settings', {
      as: 'permissive',
      for: 'update',
      to: appRole,
      using: sql`id = ${currentTenant}`,
      withCheck: sql`id = ${currentTenant}`,
    }),
    pgPolicy('tenants_platform', {
      as: 'permissive',
      for: 'all',
      to: platformRole,
      using: sql`true`,
      withCheck: sql`true`,
    }),
  ],
);

// A hospital's structure: facilities, their departments, and the units in
// those. The application role cannot delete one.
export const orgUnits = pgTable(
  'org_units',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    parentId: uuid(),
    type: orgUnitType().notNull(),
    code: text().notNull(),
    name: jsonb().$type<Localized>().notNull(),
    // Switched off, never deleted: incidents, users and role grants keep
    // pointing at it. An inactive unit cannot be chosen for anything new.
    active: boolean().notNull().default(true),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('org_units_tenant_id_id_key').on(t.tenantId, t.id),
    unique('org_units_tenant_id_code_key').on(t.tenantId, t.code),
    // `ALL` is reserved: in a staff import, `role@all` means the whole
    // organization (security review 30, decision 6).
    check('org_units_code_not_all', sql`upper(${t.code}) <> 'ALL'`),
    // A parent must belong to the same tenant as its child.
    foreignKey({
      name: 'org_units_parent_fk',
      columns: [t.tenantId, t.parentId],
      foreignColumns: [t.tenantId, t.id],
    }),
    index('org_units_parent_idx').on(t.tenantId, t.parentId),
    tenantIsolation(),
  ],
);

export const userStatus = pgEnum('user_status', [
  'invited',
  'active',
  'disabled',
]);

// Who an account is for (docs/specs/audit-trail.md, "Time-limited access
// for an external surveyor"): the organization's own people, or a
// surveyor or auditor from outside, for a few days, read-only, signing in
// with a one-time code each time, and not counted as a named user.
export const userKind = pgEnum('user_kind', ['staff', 'external_reviewer']);

export const users = pgTable(
  'users',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    orgUnitId: uuid(),
    employeeNumber: text(),
    name: jsonb().$type<Localized>().notNull(),
    // Stored lowercase.
    email: text().notNull(),
    phone: text(),
    jobTitle: text(),
    preferredLocale: text(),
    // The person's theme for the screens (docs/specs/ui-refresh.md, step
    // 1b): `system`, `light` or `dark`; follows them to every device.
    theme: text().notNull().default('system'),
    status: userStatus().notNull().default('invited'),
    // Null until the user sets a password, and for single sign-on only users.
    passwordHash: text(),
    passwordChangedAt: timestamp({ withTimezone: true }),
    // A signing PIN, for a person with no password (who signs in only
    // through their organization's single sign-on): hashed as a password
    // is, and asked wherever a password signature is (business decision 9).
    // Never shown, and set only by the person.
    signingPinHash: text(),
    signingPinSetAt: timestamp({ withTimezone: true }),
    // Wrong signing PINs since the last right one, whatever the lock in
    // between (security review 11): at SIGNING_PIN_MAX_FAILURES, signing
    // with the PIN is locked (`signing_pin_locked_at`) until an
    // administrator resets it.
    signingPinFailures: integer().notNull().default(0),
    signingPinLockedAt: timestamp({ withTimezone: true }),
    ssoSubject: text(),
    failedAttempts: integer().notNull().default(0),
    lockedUntil: timestamp({ withTimezone: true }),
    lastSignInAt: timestamp({ withTimezone: true }),
    kind: userKind().notNull().default('staff'),
    // An external reviewer's access: its first and last days, on the
    // organization's calendar, where they come from and why, and whether
    // it was extended (once) or ended. Null for staff.
    accessFrom: date({ mode: 'string' }),
    accessUntil: date({ mode: 'string' }),
    accessOrganization: text(),
    accessPurpose: text(),
    accessExtendedAt: timestamp({ withTimezone: true }),
    accessExtensionReason: text(),
    accessEndedAt: timestamp({ withTimezone: true }),
    // For a change of the access: given with it, so that two at once do
    // not both apply.
    accessRevision: integer().notNull().default(0),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('users_tenant_id_id_key').on(t.tenantId, t.id),
    unique('users_tenant_id_email_key').on(t.tenantId, t.email),
    // One person per employee number (security review 30, M1): the
    // job-role and training-record imports match people by it.
    uniqueIndex('users_tenant_employee_number_key').on(t.tenantId, t.employeeNumber).where(sql`${t.employeeNumber} is not null`),
    foreignKey({
      name: 'users_org_unit_fk',
      columns: [t.tenantId, t.orgUnitId],
      foreignColumns: [orgUnits.tenantId, orgUnits.id],
    }),
    check(
      'users_external_access',
      sql`(${t.kind} = 'external_reviewer') = (${t.accessFrom} is not null and ${t.accessUntil} is not null)`,
    ),
    check('users_theme', sql`${t.theme} in ('system', 'light', 'dark')`),
    tenantIsolation(),
  ],
);

/**
 * The one-time code an external reviewer is sent at each sign-in, after
 * the right password: the code and the challenge that goes with it, both
 * hashed. Ten minutes, five tries, once.
 */
export const signInCodes = pgTable(
  'sign_in_codes',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    userId: uuid().notNull(),
    challengeHash: text().notNull().unique(),
    codeHash: text().notNull(),
    client: text().notNull().default('web'),
    attempts: integer().notNull().default(0),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    usedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'sign_in_codes_user_fk',
      columns: [t.tenantId, t.userId],
      foreignColumns: [users.tenantId, users.id],
    }).onDelete('cascade'),
    tenantIsolation(),
  ],
);

export const roles = pgTable(
  'roles',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    code: text().notNull(),
    name: jsonb().$type<Localized>().notNull(),
    description: jsonb().$type<Localized>(),
    // Built-in roles are created for every client and cannot be changed.
    isSystem: boolean().notNull().default(false),
    permissions: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('roles_tenant_id_id_key').on(t.tenantId, t.id),
    unique('roles_tenant_id_code_key').on(t.tenantId, t.code),
    tenantIsolation(),
  ],
);

export const roleAssignments = pgTable(
  'role_assignments',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    userId: uuid().notNull(),
    roleId: uuid().notNull(),
    // Where the role applies. Null means the whole organization.
    orgUnitId: uuid(),
    grantedBy: uuid(),
    grantedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'role_assignments_user_fk',
      columns: [t.tenantId, t.userId],
      foreignColumns: [users.tenantId, users.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'role_assignments_role_fk',
      columns: [t.tenantId, t.roleId],
      foreignColumns: [roles.tenantId, roles.id],
    }),
    foreignKey({
      name: 'role_assignments_org_unit_fk',
      columns: [t.tenantId, t.orgUnitId],
      foreignColumns: [orgUnits.tenantId, orgUnits.id],
    }),
    // One grant per user, role and place.
    unique('role_assignments_once_key')
      .on(t.tenantId, t.userId, t.roleId, t.orgUnitId)
      .nullsNotDistinct(),
    index('role_assignments_user_idx').on(t.tenantId, t.userId),
    tenantIsolation(),
  ],
);

export const sessions = pgTable(
  'sessions',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    userId: uuid().notNull(),
    // SHA-256 of the session token. The token itself is only with the client.
    tokenHash: text().notNull().unique(),
    client: text().notNull().default('web'),
    // How the person signed in for it: `password`, or `sso` once single
    // sign-on is built. Setting a signing PIN needs a sign-in this recent.
    method: text().notNull().default('password'),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    lastSeenAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'sessions_user_fk',
      columns: [t.tenantId, t.userId],
      foreignColumns: [users.tenantId, users.id],
    }).onDelete('cascade'),
    check('sessions_method', sql`${t.method} in ('password', 'sso')`),
    tenantIsolation(),
  ],
);

// One-time links: an invitation to set a first password, or a password reset.
export const userTokens = pgTable(
  'user_tokens',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    userId: uuid().notNull(),
    purpose: text().notNull(),
    tokenHash: text().notNull().unique(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    usedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'user_tokens_user_fk',
      columns: [t.tenantId, t.userId],
      foreignColumns: [users.tenantId, users.id],
    }).onDelete('cascade'),
    tenantIsolation(),
  ],
);

// What happened in a hospital's account, and who did it. The application role
// can add rows and read them, never change or delete them.
export const auditLog = pgTable(
  'audit_log',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    // Null for the system and for Trustline staff acting from the admin portal.
    actorId: uuid(),
    action: text().notNull(),
    entityType: text(),
    entityId: uuid(),
    changes: jsonb(),
    ipAddress: text(),
    // Random, set by the database with the address (migration 0058), and
    // kept beside it outside the sealed body: the body holds
    // SHA-256(salt + address) only, so that the address can later be
    // cleared without breaking the chain (docs/specs/audit-trail.md,
    // "Personal data in the trail").
    ipSalt: text(),
    occurredAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('audit_log_entity_idx').on(t.tenantId, t.entityType, t.entityId),
    // For the viewer (docs/specs/audit-trail.md, "Performance"): newest
    // first, by person, by action.
    index('audit_log_time_idx').on(t.tenantId, t.occurredAt.desc(), t.id.desc()),
    index('audit_log_actor_idx').on(t.tenantId, t.actorId, t.occurredAt),
    index('audit_log_action_idx').on(t.tenantId, t.action, t.occurredAt),
    // One word each, so that no two entries can make the same body
    // (security review 12, L4): the registry's actions and entity types.
    check('audit_log_action_word', sql`${t.action} ~ '^[a-z_]+$'`),
    check('audit_log_entity_type_word', sql`${t.entityType} is null or ${t.entityType} ~ '^[a-z_]+$'`),
    tenantIsolation(),
    // The admin portal adds an entry when it changes what a client may use
    // (`subscription_changed`), the window in which it may import its
    // existing documents (`import_window_changed`) or how the client is
    // offered AI (`ai_settings_changed`), in the same transaction as the
    // change. It can neither read this log
    // nor change it: it holds INSERT alone, on the tenant, action, entity
    // and changes only (migration 0035), so the id and the time are always
    // the database's own. And only that entry, as nobody of the client's:
    // it cannot write a backdated or forged entry of anything else.
    pgPolicy('audit_log_platform_insert', {
      as: 'permissive',
      for: 'insert',
      to: platformRole,
      withCheck: sql`actor_id IS NULL AND ip_address IS NULL AND action IN ('subscription_changed', 'import_window_changed', 'client_created_by_platform', 'client_settings_changed_by_platform', 'ai_settings_changed', 'contract_end_set')`,
    }),
  ],
);

// The audit trail's hash chain (docs/specs/audit-trail.md, "Tamper
// evidence"): one per client, written only by the database's sealing
// function as each transaction that audited commits (migration 0058), so
// that every writer is chained. The application reads it and never writes
// it.

/** Each audit entry's place in its client's chain, and its seal. */
export const auditChain = pgTable(
  'audit_chain',
  {
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    // From 1, with no gaps.
    seq: bigint({ mode: 'number' }).notNull(),
    // The entry (`audit_log.id`). No foreign key: a deleted entry leaves
    // its seal behind, which is how the daily check finds the deletion.
    entryId: uuid().notNull(),
    // The hash of the entry before (64 zeros for the first).
    prevHash: text().notNull(),
    // SHA-256 of the entry's body, its fixed text form.
    bodyHash: text().notNull(),
    // SHA-256("trustline-audit-v1\n" + seq + "\n" + prevHash + "\n" + bodyHash).
    hash: text().notNull(),
    // SHA-256(salt + address), when the entry had an address.
    ipCommitment: text(),
    sealedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    // Sealed by the migration that started the chain: shown as "recorded
    // before the trail was sealed". The chain proves it has not changed
    // since, not before.
    sealedLate: boolean().notNull().default(false),
  },
  (t) => [
    primaryKey({ name: 'audit_chain_pkey', columns: [t.tenantId, t.seq] }),
    unique('audit_chain_tenant_id_entry_id_key').on(t.tenantId, t.entryId),
    tenantIsolation(),
  ],
);

/** Each client's last sealed entry: the sealing function's lock. */
export const auditChainHeads = pgTable(
  'audit_chain_heads',
  {
    tenantId: uuid()
      .primaryKey()
      .references(() => tenants.id),
    seq: bigint({ mode: 'number' }).notNull(),
    hash: text().notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  () => [tenantIsolation()],
);

/**
 * A client's head as the daily check found it unbroken, signed with
 * Trustline's key (Ed25519). Unsigned (no key, no signature) when the API
 * has no key configured: kept, but trusted by no check.
 */
export const auditChainCheckpoints = pgTable(
  'audit_chain_checkpoints',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    seq: bigint({ mode: 'number' }).notNull(),
    hash: text().notNull(),
    // When it was signed: what was signed holds this time, to the
    // millisecond.
    at: timestamp({ withTimezone: true, precision: 3 }).notNull(),
    keyId: text(),
    signature: text(),
  },
  (t) => [
    index('audit_chain_checkpoints_tenant_seq_idx').on(t.tenantId, t.seq),
    unique('audit_chain_checkpoints_tenant_id_id_key').on(t.tenantId, t.id),
    check(
      'audit_chain_checkpoints_signed_whole',
      sql`(${t.keyId} is null) = (${t.signature} is null)`,
    ),
    // Never dated ahead (security review 12, M1).
    check('audit_chain_checkpoints_not_ahead', sql`${t.at} <= now() + interval '5 minutes'`),
    tenantIsolation(),
  ],
);

// The redaction register (security review 38, item 2; card-data-purge.md
// 5.3): each field of an audit entry masked by Trustline's operators, on
// a client's written order, with the hashes that let the chain check tell a
// recorded redaction from tampering. Written only by the operator job
// (`ops/redact-audit-entry.ts`, as the owner, in the transaction that masks
// the field); the application role only reads its client's rows, for the
// check. Never changed or deleted (a trigger refuses both, even the owner's).
export const auditRedactions = pgTable(
  'audit_redactions',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    // The entry, by its number in the client's chain and its id.
    seq: bigint({ mode: 'number' }).notNull(),
    entryId: uuid().notNull(),
    // Where in the entry's `changes` the value was masked, key by key.
    fieldPath: text().array().notNull(),
    // The entry's body hash before this masking (the seal's `body_hash`, or the
    // previous redaction's result) and after it.
    originalBodyHash: text().notNull(),
    redactedBodyHash: text().notNull(),
    // Who at the client ordered it, and why: the purge record's words.
    orderedBy: text().notNull(),
    reason: text().notNull(),
    redactedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    // What the value became, and who at Trustline ran the job (security
    // review 39, C2 and S3). Null only on rows written before that review.
    marker: text(),
    operator: text(),
    // Signed by the job with Trustline's audit key (security review 39, M1):
    // the check accepts only a row whose signature holds, so that a row the
    // owner role inserts cannot pass a change off as a redaction.
    keyId: text(),
    signature: text(),
  },
  (t) => [
    index('audit_redactions_tenant_seq_idx').on(t.tenantId, t.seq),
    check('audit_redactions_hashes', sql`${t.originalBodyHash} ~ '^[0-9a-f]{64}$' and ${t.redactedBodyHash} ~ '^[0-9a-f]{64}$'`),
    check('audit_redactions_signed_whole', sql`(${t.keyId} is null) = (${t.signature} is null)`),
    check('audit_redactions_path', sql`cardinality(${t.fieldPath}) between 1 and 10`),
    check('audit_redactions_words', sql`length(${t.orderedBy}) between 1 and 300 and length(${t.reason}) between 1 and 2000`),
    tenantIsolation(),
  ],
);

export const auditChainResult = pgEnum('audit_chain_result', ['passed', 'failed']);
export const auditChainBreak = pgEnum('audit_chain_break', [
  // An entry, or its seal, is not what was sealed.
  'content_changed',
  // A seal whose entry is gone: a deletion.
  'missing_entry',
  // An entry with no seal, older than ten minutes: written round the trigger.
  'missing_seal',
  // A number missing in the chain.
  'gap',
  // The chain no longer reaches, or no longer matches, a signed checkpoint:
  // its end was cut off, or rewritten.
  'head_rewound',
  // An entry dated more than ten minutes before the checkpoint before it:
  // added after the fact.
  'backdated',
  // A checkpoint whose signature does not verify under its key.
  'bad_checkpoint',
]);

/**
 * Each run of the check: what it covered and what it found. The admin
 * portal reads these rows (and nothing of the entries), through a policy of
 * its own.
 */
export const auditChainVerifications = pgTable(
  'audit_chain_verifications',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    runAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    fromSeq: bigint({ mode: 'number' }).notNull(),
    toSeq: bigint({ mode: 'number' }).notNull(),
    // From entry 1 (weekly), or from the last signed checkpoint (daily).
    full: boolean().notNull(),
    result: auditChainResult().notNull(),
    kind: auditChainBreak(),
    // The first entry found wrong, by its number, or by its id for an entry
    // with no seal.
    firstBadSeq: bigint({ mode: 'number' }),
    firstBadEntryId: uuid(),
    // The checkpoint signed on success, if any, of the same client.
    checkpointId: uuid(),
    // Whether the break is taken as found (security review 12, L2): a bad
    // checkpoint, which the application role could have written, only
    // when the next run finds it again; every other kind at once.
    confirmed: boolean().notNull().default(true),
    // How many entries it found masked as the redaction register records
    // (audit_redactions): read on past, not taken for a break.
    redacted: integer().notNull().default(0),
  },
  (t) => [
    index('audit_chain_verifications_tenant_run_idx').on(t.tenantId, t.runAt),
    foreignKey({
      name: 'audit_chain_verifications_checkpoint_fk',
      columns: [t.tenantId, t.checkpointId],
      foreignColumns: [auditChainCheckpoints.tenantId, auditChainCheckpoints.id],
    }),
    check(
      'audit_chain_verifications_failure_named',
      sql`(${t.result} = 'failed') = (${t.kind} is not null)`,
    ),
    tenantIsolation(),
    pgPolicy('audit_chain_verifications_platform_read', {
      as: 'permissive',
      for: 'select',
      to: platformRole,
      using: sql`true`,
    }),
  ],
);

export const incidentType = pgEnum('incident_type', [
  'incident',
  'near_miss',
  'hazard',
]);

export const incidentHarmLevel = pgEnum('incident_harm_level', [
  'none',
  'mild',
  'moderate',
  'severe',
  'death',
]);

export const incidentStatus = pgEnum('incident_status', [
  'new',
  'triaged',
  'in_progress',
  // A sentinel event or a death, whose closure waits for a second person.
  'awaiting_sign_off',
  'closed',
  'rejected',
  // A report of an event already reported: closed, linked to the incident
  // kept (`duplicate_of`). Never folded into it, never deleted
  // (docs/specs/incident-duplicates.md).
  'duplicate',
]);

export const incidentEventKind = pgEnum('incident_event_kind', [
  'reported',
  'triaged',
  'assigned',
  'status_changed',
  'commented',
  'reopened',
  'closed',
  'rejected',
  // Closure that needs a second person: asked for, given, or refused.
  'sign_off_requested',
  'signed_off',
  'sent_back',
  // Marked as a duplicate of another incident, and that undone.
  'marked_duplicate',
  'duplicate_undone',
  // On the incident kept: a report joined to it, or separated again
  // (quality review 9, B1).
  'duplicate_joined',
  'duplicate_separated',
]);

// How a report arrived: from a signed-in member of staff, through the
// hospital's public link, which is always anonymous, or on WhatsApp, where a
// reviewer checked it and confirmed it (docs/specs/whatsapp-reporting.md).
export const incidentChannel = pgEnum('incident_channel', ['app', 'public', 'whatsapp']);

export const incidentCommentVisibility = pgEnum('incident_comment_visibility', [
  'everyone',
  // Not shown to someone who sees the incident only because they reported it.
  'internal',
]);

// What kind of thing went wrong. Every client starts with the default list in
// incidents/categories.ts, then keeps its own: adds, renames, reorders and
// switches off (never deletes; the grants allow no DELETE).
export const incidentCategories = pgTable(
  'incident_categories',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    code: text().notNull(),
    name: jsonb().$type<Localized>().notNull(),
    position: integer().notNull().default(0),
    active: boolean().notNull().default(true),
    // Its incidents need a medical decision (docs/specs/ai-insights.md,
    // decision 5): the AI assistant makes no suggestion on them unless the
    // client has the medical option. Set by the client; the defaults of a
    // patient's care start set.
    clinical: boolean().notNull().default(false),
    revision: integer().notNull().default(1),
  },
  (t) => [
    unique('incident_categories_tenant_id_id_key').on(t.tenantId, t.id),
    unique('incident_categories_tenant_id_code_key').on(t.tenantId, t.code),
    // Never changes (trigger incident_categories_code_kept): measures, packs,
    // the AI and reports find a category by it.
    check('incident_categories_code_shape', sql`${t.code} ~ '^[a-z][a-z0-9_]{1,39}$'`),
    tenantIsolation(),
  ],
);

// A reported incident, near miss or hazard. Holds no patient identifier of
// any kind. The application role cannot delete one.
export const incidents = pgTable(
  'incidents',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    // INC-<year>-<5 digits>, numbered per tenant and year by nextReference().
    reference: text().notNull(),
    type: incidentType().notNull(),
    categoryId: uuid().notNull(),
    // Where it happened.
    orgUnitId: uuid().notNull(),
    occurredAt: timestamp({ withTimezone: true }).notNull(),
    // The reporter's own words, in whatever language they wrote.
    description: text().notNull(),
    immediateAction: text(),
    // Null when reported anonymously. Nothing else may record who it was.
    reportedBy: uuid(),
    channel: incidentChannel().notNull().default('app'),
    // SHA-256 of the follow-up code an anonymous reporter was shown once, so
    // they can come back to their report. The code itself is stored nowhere.
    // Null for a named report: its reporter signs in instead.
    followUpCodeHash: text(),
    reportedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    // When the reporter opened the form, as their device told it, to measure
    // how long reporting takes. Null when not sent or not believable. It is
    // a time only: it says nothing about who reported.
    reportStartedAt: timestamp({ withTimezone: true }),
    // The number the reporter's phone gave the report, so that one sent again
    // because the answer was lost is not stored twice. Kept for a named report
    // only: an anonymous one must carry nothing its sender's phone also has.
    submissionId: uuid(),
    // Set by the reporter, corrected at triage.
    harmLevel: incidentHarmLevel().notNull(),
    isSentinel: boolean().notNull().default(false),
    // Set once the incident has been a sentinel event or a death, when it is
    // reported or triaged, and never cleared: closing it then takes a second
    // person even if its harm level is lowered or the flag removed later.
    // A report through the public link is not set by the sender's own harm
    // level: only once a triager has graded it (`first_triaged_at`).
    signOffNeeded: boolean().notNull().default(false),
    // Set whenever the incident is flagged sentinel, and kept when the flag
    // is taken off (security review 28, M1): what the investigation rule
    // judges by (docs/specs/investigations.md, decision 6). Cleared only by
    // a release, a separate step by a second person (`sentinel_released_*`);
    // the database keeps it otherwise (trigger `incidents_keep_sentinel_flagged`).
    sentinelFlagged: boolean().notNull().default(false),
    // Who took the flag off at triage, last: never the one who releases.
    sentinelClearedBy: uuid(),
    sentinelReleasedAt: timestamp({ withTimezone: true }),
    sentinelReleasedBy: uuid(),
    sentinelReleaseReason: text(),
    status: incidentStatus().notNull().default('new'),
    // The department responsible, and the person in it. Both set at triage.
    ownerUnitId: uuid(),
    assignedTo: uuid(),
    triagedBy: uuid(),
    triagedAt: timestamp({ withTimezone: true }),
    closedBy: uuid(),
    closedAt: timestamp({ withTimezone: true }),
    closureSummary: text(),
    rejectionReason: text(),
    // A duplicate's incident kept, and who marked it when: set together
    // with the status `duplicate`, cleared by an undo. Never a chain
    // (trigger incidents_duplicate_kept_is_not_one).
    duplicateOf: uuid(),
    duplicateMarkedBy: uuid(),
    duplicateMarkedAt: timestamp({ withTimezone: true }),
    // Marked by whoever triages it (docs/specs/ai-insights.md, decision 5):
    // it needs a medical decision, whatever its category. The AI assistant
    // makes no suggestion on it unless the client has the medical option.
    needsMedicalDecision: boolean().notNull().default(false),
    // Who asked for a sentinel event or a death to be closed, and when. Set
    // while it awaits sign-off and kept once signed off; cleared when the
    // request is sent back or withdrawn, or the incident reopened. The person
    // who signs off must be someone else.
    closureRequestedBy: uuid(),
    closureRequestedAt: timestamp({ withTimezone: true }),
    // When it should have been triaged by, and closed by: the reported time
    // plus what the hospital's response rules allowed when the report was
    // made. Triage never moves the first. The second is counted again, still
    // from the reported time, when triage changes the harm level or the
    // sentinel flag. A later change to the rules moves neither. A reopening
    // gives new ones, counted from the reopening (the `*_due_from` columns):
    // a closing deadline always, a triage deadline when the report goes
    // back to `new`. Whether an incident is overdue is worked out from these
    // when it is read, never stored.
    // Nullable only so that a release still running during a deployment can
    // go on storing reports: the deadline check fills in any it left empty.
    triageDueAt: timestamp({ withTimezone: true }),
    closeDueAt: timestamp({ withTimezone: true }),
    // When the time to triage it started to run: the reopening, for a report
    // set aside before triage and reopened, which goes back to `new` with a
    // new triage deadline counted from then. Null means from the report.
    triageDueFrom: timestamp({ withTimezone: true }),
    // The triage deadline its first triage (or setting aside) was measured
    // against, kept here when a reopening replaces `triage_due_at`, so that
    // "triaged on time" goes on judging that first decision by the deadline
    // it was made under. Null while `triage_due_at` is still that deadline.
    firstTriageDueAt: timestamp({ withTimezone: true }),
    // When the time to close it started to run: the reopening, for an
    // incident that was reopened, which gives it a new deadline counted from
    // then. Null means from the report. The deadline it had before stays on
    // the timeline, in the `reopened` entry.
    closeDueFrom: timestamp({ withTimezone: true }),
    // When it first left `new` by triage, or by being set aside, which
    // decides about it as much. `triagedAt` moves with every later
    // correction, so it cannot say whether the first decision was on time.
    // For a report through the public link it also says that its harm level
    // is now one a member of staff gave, not the sender's own.
    firstTriagedAt: timestamp({ withTimezone: true }),
    // When each deadline notification was sent, so each is sent once. The
    // deadline check claims an incident by setting the column, in the same
    // transaction as it writes the notifications.
    triageDueSoonAt: timestamp({ withTimezone: true }),
    triageOverdueAt: timestamp({ withTimezone: true }),
    closeDueSoonAt: timestamp({ withTimezone: true }),
    closeOverdueAt: timestamp({ withTimezone: true }),
    // The closing deadline each of the two was sent for. Triage can move the
    // deadline, and a deadline is announced only if it is later than the
    // last one announced at that stage, so that changing the harm level back
    // and forth never repeats a notification. Cleared with the two above
    // when the incident is reopened. Null beside a time set by a release
    // that did not record it: read as sent for the deadline it has.
    closeDueSoonFor: timestamp({ withTimezone: true }),
    closeOverdueFor: timestamp({ withTimezone: true }),
    // Raised by every triage and every change of status, and by nothing
    // else. Someone saving a decision says which revision they were looking
    // at, so a decision made on an out-of-date screen is refused. A comment
    // does not raise it: it changes nothing a decision rests on.
    revision: integer().notNull().default(1),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('incidents_tenant_id_id_key').on(t.tenantId, t.id),
    unique('incidents_tenant_id_reference_key').on(t.tenantId, t.reference),
    // A report is found by its follow-up code alone, so within a hospital no
    // two reports may share one. (Reports without a code do not collide.)
    unique('incidents_follow_up_code_key').on(t.tenantId, t.followUpCodeHash),
    // A report its phone sent twice is one incident. Per person, so that nobody can take another's number.
    unique('incidents_submission_key').on(t.tenantId, t.reportedBy, t.submissionId),
    check('incidents_submission_named', sql`${t.submissionId} is null or ${t.reportedBy} is not null`),
    foreignKey({
      name: 'incidents_category_fk',
      columns: [t.tenantId, t.categoryId],
      foreignColumns: [incidentCategories.tenantId, incidentCategories.id],
    }),
    foreignKey({
      name: 'incidents_org_unit_fk',
      columns: [t.tenantId, t.orgUnitId],
      foreignColumns: [orgUnits.tenantId, orgUnits.id],
    }),
    foreignKey({
      name: 'incidents_owner_unit_fk',
      columns: [t.tenantId, t.ownerUnitId],
      foreignColumns: [orgUnits.tenantId, orgUnits.id],
    }),
    foreignKey({
      name: 'incidents_reported_by_fk',
      columns: [t.tenantId, t.reportedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'incidents_assigned_to_fk',
      columns: [t.tenantId, t.assignedTo],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({ name: 'incidents_sentinel_cleared_by_fk', columns: [t.tenantId, t.sentinelClearedBy], foreignColumns: [users.tenantId, users.id] }),
    foreignKey({ name: 'incidents_sentinel_released_by_fk', columns: [t.tenantId, t.sentinelReleasedBy], foreignColumns: [users.tenantId, users.id] }),
    check(
      'incidents_sentinel_release_said',
      sql`(${t.sentinelReleasedAt} is null) = (${t.sentinelReleasedBy} is null) and (${t.sentinelReleasedAt} is null) = (${t.sentinelReleaseReason} is null)`,
    ),
    foreignKey({
      name: 'incidents_duplicate_of_fk',
      columns: [t.tenantId, t.duplicateOf],
      foreignColumns: [t.tenantId, t.id],
    }),
    foreignKey({ name: 'incidents_duplicate_marked_by_fk', columns: [t.tenantId, t.duplicateMarkedBy], foreignColumns: [users.tenantId, users.id] }),
    check(
      'incidents_duplicate_link',
      sql`(${t.status}::text = 'duplicate') = (${t.duplicateOf} is not null) and (${t.duplicateOf} is null or ${t.duplicateOf} <> ${t.id}) and ((${t.duplicateOf} is null) = (${t.duplicateMarkedAt} is null)) and (${t.duplicateMarkedBy} is null or ${t.duplicateMarkedAt} is not null)`,
    ),
    index('incidents_duplicate_of_idx').on(t.tenantId, t.duplicateOf).where(sql`${t.duplicateOf} is not null`),
    foreignKey({
      name: 'incidents_triaged_by_fk',
      columns: [t.tenantId, t.triagedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'incidents_closed_by_fk',
      columns: [t.tenantId, t.closedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'incidents_closure_requested_by_fk',
      columns: [t.tenantId, t.closureRequestedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    // A report through the public link names nobody, and only a report that
    // names nobody has a follow-up code: the code can never lead to a person.
    check(
      'incidents_public_is_anonymous',
      sql`${t.channel} <> 'public' or ${t.reportedBy} is null`,
    ),
    check(
      'incidents_follow_up_code_is_anonymous',
      sql`${t.followUpCodeHash} is null or ${t.reportedBy} is null`,
    ),
    // The list is filtered by status and shown newest first.
    index('incidents_status_idx').on(t.tenantId, t.status, t.reportedAt),
    index('incidents_reported_by_idx').on(t.tenantId, t.reportedBy),
    index('incidents_org_unit_idx').on(t.tenantId, t.orgUnitId),
    index('incidents_owner_unit_idx').on(t.tenantId, t.ownerUnitId),
    // "Assigned to me", and the assignee's part of who may see an incident:
    // without it every list for a reporter or assignee reads the whole table.
    index('incidents_assigned_to_idx').on(t.tenantId, t.assignedTo),
    // What the deadline check looks for every five minutes, and the order of
    // the list "by deadline".
    // How many reports came through the public link in the last hour: asked
    // before every such report, for the ceiling per hospital.
    index('incidents_public_recent_idx')
      .on(t.tenantId, t.reportedAt)
      .where(sql`${t.channel} = 'public'`),
    index('incidents_triage_due_idx').on(t.tenantId, t.status, t.triageDueAt),
    index('incidents_close_due_idx').on(t.tenantId, t.status, t.closeDueAt),
    tenantIsolation(),
  ],
);

// The timeline of an incident. Like the audit log, the application role can
// add rows and read them, never change or delete them.
export const incidentEvents = pgTable(
  'incident_events',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    incidentId: uuid().notNull(),
    occurredAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    kind: incidentEventKind().notNull(),
    // Null for an anonymous report.
    actorId: uuid(),
    fromStatus: incidentStatus(),
    toStatus: incidentStatus(),
    details: jsonb(),
    // Hidden unless said otherwise, so a forgotten value never shows the
    // reporter something internal.
    visibleToReporter: boolean().notNull().default(false),
  },
  (t) => [
    foreignKey({
      name: 'incident_events_incident_fk',
      columns: [t.tenantId, t.incidentId],
      foreignColumns: [incidents.tenantId, incidents.id],
    }),
    foreignKey({
      name: 'incident_events_actor_fk',
      columns: [t.tenantId, t.actorId],
      foreignColumns: [users.tenantId, users.id],
    }),
    index('incident_events_incident_idx').on(
      t.tenantId,
      t.incidentId,
      t.occurredAt,
    ),
    tenantIsolation(),
  ],
);

// The application role can add and read comments, not change or delete them.
export const incidentComments = pgTable(
  'incident_comments',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    incidentId: uuid().notNull(),
    // Null for a comment written with a follow-up code: its author is the
    // anonymous reporter, and nothing may record who that is.
    authorId: uuid(),
    // Written as the reporter: with a follow-up code, or signed in by someone
    // who at that moment saw the incident only because they reported it.
    // Decided when the comment is written, never worked out afterwards from
    // who the author is. To a reader not told who reported, such a comment
    // is "by the reporter" and names nobody.
    byReporter: boolean().notNull().default(false),
    // Written as one of the people handling the incident: the author saw all
    // of it at that moment. Such a comment carries its author's name for
    // every reader, also when the author happens to be the reporter, so a
    // name on a comment says nothing about who reported. False on comments
    // stored before this was recorded, and on any written by a release that
    // does not record it: those keep being read the old, cautious way.
    asHandler: boolean().notNull().default(false),
    body: text().notNull(),
    // No default: whoever writes a comment must say who may read it.
    visibility: incidentCommentVisibility().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'incident_comments_incident_fk',
      columns: [t.tenantId, t.incidentId],
      foreignColumns: [incidents.tenantId, incidents.id],
    }),
    foreignKey({
      name: 'incident_comments_author_fk',
      columns: [t.tenantId, t.authorId],
      foreignColumns: [users.tenantId, users.id],
    }),
    index('incident_comments_incident_idx').on(
      t.tenantId,
      t.incidentId,
      t.createdAt,
    ),
    // Every comment is written by a user or by the anonymous reporter.
    check(
      'incident_comments_has_writer',
      sql`${t.authorId} is not null or ${t.byReporter}`,
    ),
    // Written as the reporter or as a handler, never as both.
    check(
      'incident_comments_one_capacity',
      sql`not (${t.byReporter} and ${t.asHandler})`,
    ),
    tenantIsolation(),
  ],
);

// How quickly a hospital means to triage and to close an incident, by harm
// level. One row per level; a sentinel event uses the `death` row. Every
// client starts with the values in incidents/response-rules.ts and is
// expected to change them. The application role cannot delete a row.
export const incidentResponseRules = pgTable(
  'incident_response_rules',
  {
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    harmLevel: incidentHarmLevel().notNull(),
    // Calendar time: hours on the clock, days on the hospital's calendar.
    triageWithinHours: integer().notNull(),
    closeWithinDays: integer().notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({
      name: 'incident_response_rules_pkey',
      columns: [t.tenantId, t.harmLevel],
    }),
    check(
      'incident_response_rules_triage_hours',
      sql`${t.triageWithinHours} between 1 and 720`,
    ),
    check(
      'incident_response_rules_close_days',
      sql`${t.closeWithinDays} between 1 and 365`,
    ),
    tenantIsolation(),
  ],
);

/** What a notification carries: short words, flags and counts only. */
// A value is plain, or a name in each of the client's languages, shown with
// `pick()` (`review_approval_turned_off`'s `typeName`).
export type NotificationData = Record<string, string | number | boolean | Localized>;

export const notificationKind = pgEnum('notification_kind', [
  'incident_reported',
  'incident_assigned',
  'incident_handed_over',
  'comment_added',
  'status_changed',
  'sign_off_requested',
  'sign_off_decided',
  'due_soon',
  'overdue',
  // An incident was made a sentinel event at triage.
  'sentinel_flagged',
  // The hospital's public form turned a report away because it had taken
  // its hour's worth. About the hospital, not about an incident.
  'public_form_paused',
  // Policies and procedures: about a controlled document (`document_id`).
  // A step of an approval run is now the recipient's to decide.
  'document_step_assigned',
  // A version was returned to draft by a reviewer or approver.
  'document_returned',
  // A version passed the last step of its route.
  'document_approved',
  // A version requiring acknowledgement was published to its audience.
  'document_published',
  // Someone who joined a document's audience after it was published is
  // asked to acknowledge it.
  'acknowledgement_assigned',
  // Half the time allowed to acknowledge has gone.
  'acknowledgement_due',
  // The time allowed to acknowledge has passed.
  'acknowledgement_overdue',
  // A document's periodic review is 60, 30 or 7 days away.
  'review_due',
  // A document's periodic review date has passed.
  'review_overdue',
  // A step of an approval run has passed its due time undecided: to the
  // document's managers, once per step.
  'document_step_overdue',
  // An approved version was not published on its scheduled day because its
  // signatures no longer stand behind what it holds: to the document's
  // managers, once per version.
  'document_publish_failed',
  // Once a week, to the managers of the units whose people have
  // acknowledgements overdue: how many. About no one document.
  'acknowledgements_overdue_digest',
  // An import made the recipient the owner of a document (quality review
  // 3, S1): its periodic review, and its re-issue, are theirs.
  'document_owner_assigned',
  // An email's unsubscribe link switched a kind of email off, so that the
  // person sees it in Trustline (security review 8, L2): `data.switch`.
  // About nothing else.
  'email_turned_off',
  // An imported document awaits its owner's confirmation: 7 days before it
  // is due, and once it is overdue (`data.overdue`). To the owner and the
  // importer.
  'import_confirmation_due',
  // A "no change" periodic review awaits the Approving authority's
  // signature: to those who may give it.
  'review_approval_requested',
  // The Approving authority returned a "no change" review: to its owner.
  'review_returned',
  // The person's signing PIN was set, changed or reset. About nothing else.
  'signing_pin_changed',
  // Signing with the person's PIN was locked after too many wrong PINs
  // (security review 11). About nothing else.
  'signing_pin_locked',
  // The person's password changed through a link (security review 40, S2).
  'password_changed',
  // An administrator reset the person's two-factor sign-in (docs/specs/two-factor.md).
  'two_factor_reset',
  // A document type no longer asks for the Approving authority's signature
  // of a "no change" review (security review 11): to the Approving
  // authorities and the Administrators. About the type, not a document.
  'review_approval_turned_off',
  // The daily check found the audit trail broken (docs/specs/audit-trail.md):
  // to the holders of `audit.view` and `settings.manage`, at once. About
  // the organization.
  'audit_chain_broken',
  // A check read, for the first time, a field of an entry masked by
  // Trustline's operator on the organization's order (security review 39,
  // M1): to the holders of `audit.view` and `settings.manage`. About the
  // organization.
  'audit_entry_redacted',
  // Someone was given `policies.import` (business decision on security
  // review 11): to the other Quality officers and Administrators.
  // `data.personId` names them. About no document.
  'policies_import_granted',
  // An external reviewer's access was granted, extended or ended
  // (`data.change`, `data.personId`): to the holders of `users.manage` for
  // the whole organization.
  'external_access_changed',
  // Once a week, to the Administrators: the number and hash of the head
  // of the audit chain, so that a copy of it is outside Trustline's hands
  // (decision 5). Emailed, and not to be switched off.
  'audit_chain_head',
  // A full data export was asked for, approved, refused, made, failed, or
  // downloaded (docs/specs/data-export.md, `data.change`, `data.exportId`):
  // to every holder of `data.export` or `settings.manage` for the whole
  // organization, in the app and by email at once. Names nobody.
  'data_export_changed',
  // AI (docs/specs/ai-providers-and-allowances.md), to the client's
  // administrators, about the organization. Trustline's staff changed which
  // provider serves an AI feature, or whether AI is offered at all
  // (`data.features`, comma-separated).
  'ai_provider_changed',
  // 80% of a feature's monthly allowance is used (`data.feature`, `used`,
  // `allowance`, `month`): once a month per feature.
  'ai_allowance_warning',
  // All of it is used: the feature pauses until `data.resetsOn`. Once a
  // month per feature.
  'ai_allowance_reached',
  // The contract ends in 90, 30 or 7 days (`data.endsOn`, `data.days`): to
  // the client's administrators and holders of `data.export`, in the app
  // and by email, so that its data can be exported first.
  'contract_ending',
  // Someone was given `data.export` for the whole organization
  // (`data.personId`): to the other Administrators, as for
  // `policies.import`.
  'data_export_granted',
  // Risk management (docs/specs/risk-management.md): about a risk
  // (`risk_id`). Someone was made its owner.
  'risk_owner_assigned',
  // Its next review is near (14 days, or a quarter of the interval if
  // shorter), or has passed.
  'risk_review_due',
  'risk_review_overdue',
  // A current rating put it above its tolerance with nothing addressing it.
  'risk_above_tolerance',
  // Put before a committee, by hand or automatically (`data.automatic`),
  // and taken off its list. Emailed at once when Extreme (`data.band`).
  'risk_escalated',
  'risk_de_escalated',
  // Once a week, to those who manage risks: how many reviews and actions
  // are overdue in their reach. About no one risk.
  'risks_overdue_digest',
  // Committee packs (docs/specs/reports-and-measures.md, step 8): one waits
  // for the recipient's signature as the committee's chair (emailed at
  // once); and a month's pack was drafted by Trustline after its snapshot,
  // for those who prepare packs of its scope (`data.packId`, `number`).
  'report_pack_to_sign',
  'report_pack_drafted',
  // A monthly pack still a draft 7 days after it was drafted, then weekly
  // while it stays one: to those who prepare it (quality review 8).
  'report_pack_unsent',
  // The shared actions engine (docs/specs/actions.md): about an action
  // (`action_id`). Of the module of its source.
  'action_assigned',
  'action_due_soon',
  'action_overdue',
  'action_escalated',
  'action_completed',
  // Its effectiveness check (actions.md, "The effectiveness check"): due
  // soon and overdue to whoever checks it (the source's owner, else its
  // managers); escalated to the source's managers.
  'action_check_due_soon',
  'action_check_overdue',
  'action_check_escalated',
  // A check found an action not effective and nothing more is to be done
  // (quality review 7): to the source's managers, emailed at once.
  'action_not_effective',
  // Approvals of risks (step 6): a step is now the recipient's to decide
  // (emailed at once, not to be switched off); one has passed its due
  // time; an acceptance decided, ending in 30 days, lapsed; a risk closed.
  'risk_step_assigned',
  'risk_step_overdue',
  'risk_acceptance_decided',
  'risk_acceptance_ending',
  'risk_acceptance_lapsed',
  'risk_closed',
  // Links (step 7): a risk raised from an incident, for the managers of its
  // unit; an incident linked to a risk, for its owner; a document that is a
  // control retired, for the risk's owner.
  'risk_proposed',
  'risk_incident_linked',
  'risk_control_document_retired',
  // Someone used an AI suggestion on an incident that needs a medical
  // decision, naming this person as the specialist who reviewed it
  // (`data.suggestionId`): told, so that nobody is named without knowing
  // (security review 21, L4).
  'ai_specialist_named',
  // Training and awareness (docs/specs/training.md): about an assignment
  // (`training_assignment_id`), to its person. A course was asked of them;
  // its due day is in 7 days; it has passed.
  'training_assigned',
  'training_due_soon',
  'training_overdue',
  // About a session (`training_session_id`): someone was put on its list;
  // its time or place changed, or it was cancelled (`data.change`). To the
  // people on the list and its trainers.
  'training_session_invited',
  'training_session_changed',
  // About an assignment: a person used their last quiz attempt without
  // passing. To the course's managers (`data.personId`).
  'training_attempts_used',
  // A proposed risk has waited 14 days to be taken onto the register or not
  // (quality review 4, R2): once, to the managers of its unit.
  'risk_proposal_waiting',
  // About a session: it is tomorrow (to its list and trainers); it ended
  // two days ago and is not signed off (to its trainers and the course's
  // managers).
  'training_session_tomorrow',
  'training_session_not_signed_off',
  // Expiry (quality review 5, T3): about the renewal assignment, to its
  // person, 60, 30 and 7 days before (`data.days`), and once it lapsed.
  'training_expiring',
  'training_expired',
  // Once a week, to those who manage training: how many of the people in
  // their reach are overdue or expired past the escalation days. About no
  // one assignment.
  'training_overdue_digest',
  // Committees (docs/specs/committees.md, decision 9): a meeting planned or
  // moved, and the day before it, to the members; minutes waiting for the
  // chair's signature; minutes signed, to those present. About no one
  // record of another table: the meeting is in `data`.
  'committee_meeting_scheduled',
  'committee_meeting_tomorrow',
  'committee_minutes_to_sign',
  'committee_minutes_signed',
  // Quality review 6, C1 and C5: minutes not sent N days after the meeting
  // (to who prepares them), not signed N days after sending (to the chair),
  // sent back (to who sent them, with no text); a committee that has not met
  // in its frequency (to those who keep committees).
  'committee_minutes_not_sent',
  'committee_minutes_signature_due',
  'committee_minutes_returned',
  'committee_not_met',
  // Once a week, to those who manage actions over a unit: how many actions
  // of their units are overdue past the escalation days (actions.md,
  // "Settings"). About no one action.
  'actions_overdue_digest',
  // Investigations (docs/specs/investigations.md, decision 7 and "Audit,
  // notifications, export"), about one investigation (`investigation_id`):
  // put on its team; its due day in 7 days, and passed (to its team); a
  // step of its report's approval now theirs (emailed at once, as approval
  // steps); its report approved or returned (to its team). And once a week,
  // to those who manage investigations, how many in their reach are
  // overdue: about no one investigation.
  'investigation_team_added',
  'investigation_due_soon',
  'investigation_overdue',
  'investigation_step_assigned',
  'investigation_decided',
  'investigations_overdue_digest',
  // A sentinel event with no investigation some days after it was
  // reported, to those who manage investigations over it (quality review
  // 6, I1): about the incident.
  'sentinel_without_investigation',
  // The same, once its deadline (the day it was reported plus the
  // sentinel days) has passed with still no investigation (quality review
  // 7, finding 2).
  'sentinel_untracked_past_deadline',
  // Third-party providers (docs/specs/third-party-providers.md, decision 6):
  // an AOC expiring in 30 days and expired, a yearly review due in 30 days
  // and overdue; to the provider's owner and those who manage providers.
  // About the provider, by `data` (`providerId`, `reference`, `day`).
  'provider_aoc_expiring',
  'provider_aoc_expired',
  'provider_review_due',
  'provider_review_overdue',
  // The compliance calendar (docs/specs/compliance-calendar.md): an
  // occurrence of a control check due soon or overdue, to its performer;
  // performed and waiting for the reviewer's signature, to the reviewer.
  'control_check_due',
  'control_check_overdue',
  'control_check_review_due',
  // Performed and still unsigned REVIEW_OVERDUE_DAYS later (quality review
  // 10, item 7): to the reviewer and those who manage compliance.
  'control_check_review_overdue',
  // An external notification an incident requires (card brand, acquirer,
  // bank, authority) past its due time and not sent (incident-notifications.md,
  // decision 6): about the incident, to its assignee and those who triage
  // for the whole organization.
  'incident_notice_overdue',
  // The PCI inventory (docs/specs/pci-inventory.md): a key or certificate
  // whose end date (expiry, crypto-period) comes within 30 days, or has come.
  'inventory_crypto_expiring',
  'inventory_crypto_expired',
]);

// Something a user is told about an incident they can see. Stored so that it
// can be shown in the app now and sent by email later. The application role
// can add and read rows and set `read_at`, nothing else: what was sent to
// whom cannot be rewritten.
export const notifications = pgTable(
  'notifications',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    // Who it is for. Never anyone who could not see the incident at the time.
    userId: uuid().notNull(),
    kind: notificationKind().notNull(),
    // Null only for a notification about the hospital itself rather than
    // one of its incidents (`public_form_paused`), and for one about a
    // controlled document, which names `document_id` instead.
    incidentId: uuid(),
    // The controlled document a notification of the policies module is
    // about. Whoever reads the list is told whether they can still open it.
    documentId: uuid(),
    // The risk or the action a notification of the risks module is about.
    riskId: uuid(),
    actionId: uuid(),
    // The training assignment a notification of the training module is
    // about.
    trainingAssignmentId: uuid(),
    // The training session a notification of the training module is about.
    trainingSessionId: uuid(),
    // The investigation a notification of the investigations module is about.
    investigationId: uuid(),
    // The incident's reference, whether it is serious and, for some kinds,
    // which deadline or which outcome. Never a name, a description or the
    // text of a comment: nothing a patient, a reporter or a member of staff
    // could be identified from.
    data: jsonb().$type<NotificationData>().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    readAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    foreignKey({
      name: 'notifications_user_fk',
      columns: [t.tenantId, t.userId],
      foreignColumns: [users.tenantId, users.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'notifications_incident_fk',
      columns: [t.tenantId, t.incidentId],
      foreignColumns: [incidents.tenantId, incidents.id],
    }),
    foreignKey({
      name: 'notifications_document_fk',
      columns: [t.tenantId, t.documentId],
      foreignColumns: [documents.tenantId, documents.id],
    }),
    foreignKey({
      name: 'notifications_risk_fk',
      columns: [t.tenantId, t.riskId],
      foreignColumns: [risks.tenantId, risks.id],
    }),
    foreignKey({
      name: 'notifications_action_fk',
      columns: [t.tenantId, t.actionId],
      foreignColumns: [actions.tenantId, actions.id],
    }),
    foreignKey({
      name: 'notifications_training_assignment_fk',
      columns: [t.tenantId, t.trainingAssignmentId],
      foreignColumns: [trainingAssignments.tenantId, trainingAssignments.id],
    }),
    foreignKey({
      name: 'notifications_training_session_fk',
      columns: [t.tenantId, t.trainingSessionId],
      foreignColumns: [trainingSessions.tenantId, trainingSessions.id],
    }),
    foreignKey({
      name: 'notifications_investigation_fk',
      columns: [t.tenantId, t.investigationId],
      foreignColumns: [investigations.tenantId, investigations.id],
    }),
    // A user's own, newest first; and the count of those not yet read.
    index('notifications_user_idx').on(t.tenantId, t.userId, t.createdAt),
    // For the composite keys that point here (email_queue): a notification
    // of the same tenant only. Built concurrently on a database that has
    // notifications already (migrate.ts), before the migration that needs it.
    uniqueIndex('notifications_tenant_id_id_key').on(t.tenantId, t.id),
    index('notifications_unread_idx')
      .on(t.tenantId, t.userId)
      .where(sql`${t.readAt} is null`),
    // Every notification is about an incident or a document, never both,
    // except the kinds that are about the hospital, or about many
    // documents at once. Compared as text so that the check does not need a
    // new kind to be committed before it is created.
    check(
      'notifications_about_one_thing',
      sql`num_nonnulls(${t.incidentId}, ${t.documentId}, ${t.riskId}, ${t.actionId}, ${t.trainingAssignmentId}, ${t.trainingSessionId}, ${t.investigationId}) <= 1 and (num_nonnulls(${t.incidentId}, ${t.documentId}, ${t.riskId}, ${t.actionId}, ${t.trainingAssignmentId}, ${t.trainingSessionId}, ${t.investigationId}) = 1 or ${t.kind}::text in ('public_form_paused', 'acknowledgements_overdue_digest', 'email_turned_off', 'signing_pin_changed', 'signing_pin_locked', 'review_approval_turned_off', 'audit_chain_broken', 'audit_entry_redacted', 'policies_import_granted', 'external_access_changed', 'audit_chain_head', 'data_export_changed', 'ai_provider_changed', 'ai_allowance_warning', 'ai_allowance_reached', 'contract_ending', 'data_export_granted', 'risks_overdue_digest', 'report_pack_to_sign', 'report_pack_drafted', 'report_pack_unsent', 'training_overdue_digest', 'committee_meeting_scheduled', 'committee_meeting_tomorrow', 'committee_minutes_to_sign', 'committee_minutes_signed', 'investigations_overdue_digest', 'actions_overdue_digest', 'committee_minutes_not_sent', 'committee_minutes_signature_due', 'committee_minutes_returned', 'committee_not_met', 'provider_aoc_expiring', 'provider_aoc_expired', 'provider_review_due', 'provider_review_overdue', 'control_check_due', 'control_check_overdue', 'control_check_review_due', 'inventory_crypto_expiring', 'inventory_crypto_expired', 'control_check_review_overdue', 'password_changed', 'two_factor_reset'))`,
    ),
    tenantIsolation(),
  ],
);

// The last number given out for each kind of reference, per tenant and year.
// Only nextReference() in incidents/reference.ts should write here.
export const referenceCounters = pgTable(
  'reference_counters',
  {
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    prefix: text().notNull(),
    year: integer().notNull(),
    lastNumber: integer().notNull().default(0),
  },
  (t) => [
    primaryKey({
      name: 'reference_counters_pkey',
      columns: [t.tenantId, t.prefix, t.year],
    }),
    tenantIsolation(),
  ],
);

// Policies and procedures (docs/specs/policies-and-procedures.md), and the
// approval engine documents go through. Every table is tenant data under
// row-level security, every reference to another row is a composite foreign
// key with the tenant, and nothing a client writes is ever deleted: a
// document is retired, a version withdrawn or superseded. The grants for the
// application role are in the migration that follows this one.

/** One section a type of document is written in. */
export type DocumentSection = {
  /** Lowercase, fixed: the key of the section's text in a version. */
  key: string;
  name: Localized;
  /** Must be written in the default language before review. */
  required: boolean;
};

/**
 * A version's text: per language, per section key, Markdown limited to
 * paragraphs, lists, bold and headings (see policies/content.ts).
 */
export type DocumentContent = Partial<Record<string, Record<string, string>>>;

export const documentStatus = pgEnum('document_status', [
  // Never published.
  'draft',
  // Has a published version.
  'active',
  'retired',
]);

export const documentConfidentiality = pgEnum('document_confidentiality', [
  // Anyone who may read documents.
  'all_staff',
  // Only its audience, and those who manage documents or see them all.
  'restricted',
]);

export const documentVersionStatus = pgEnum('document_version_status', [
  'draft',
  'in_review',
  'approved',
  'published',
  'superseded',
  'withdrawn',
]);

// Where a version's text came from: `written` in Trustline's editor,
// `imported` from a client's existing library as approved before Trustline
// (always version 1 of a document made by the import, with its
// `document_imports` row), `ai_drafted` (docs/specs/ai-policy-drafting.md)
// for later. A document carries it too: how it came into Trustline. Fixed
// once written (migration 0045). Not part of what an approval signs.
export const documentVersionSource = pgEnum('document_version_source', [
  'written',
  'imported',
  'ai_drafted',
]);

export const documentReviewOutcome = pgEnum('document_review_outcome', [
  'no_change',
  'revised',
  'retired',
]);

// Policy, procedure, work instruction: the three every client starts with
// (policies/defaults.ts), and any it adds. Switched off, never deleted.
export const documentTypes = pgTable(
  'document_types',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    // Lowercase, fixed once created.
    code: text().notNull(),
    name: jsonb().$type<Localized>().notNull(),
    // The start of each number: POL, PRC, WI. A change numbers documents
    // created from then on; a document keeps its number for life.
    numberPrefix: text().notNull(),
    // In order. A version takes the type's sections when it is created and
    // keeps them, so a later change here does not alter what was written.
    sections: jsonb().$type<DocumentSection[]>().notNull(),
    defaultReviewMonths: integer().notNull(),
    // Whether a periodic review confirmed as needing no change also needs
    // the Approving authority's signature before the next review date
    // moves (business decision 6). On for policies, by default.
    noChangeNeedsApproval: boolean().notNull().default(false),
    active: boolean().notNull().default(true),
    position: integer().notNull().default(0),
    // Raised by every change, for stale-save protection (409 `stale_type`).
    revision: integer().notNull().default(1),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('document_types_tenant_id_id_key').on(t.tenantId, t.id),
    unique('document_types_tenant_id_code_key').on(t.tenantId, t.code),
    check(
      'document_types_prefix_shape',
      sql`${t.numberPrefix} ~ '^[A-Z][A-Z0-9]{1,5}$'`,
    ),
    check(
      'document_types_review_months',
      sql`${t.defaultReviewMonths} between 1 and 120`,
    ),
    tenantIsolation(),
  ],
);

// What a document is about (governance, safety…), as a tree. The code is
// the middle of each number: PRC-SAF-014. Switched off, never deleted.
export const documentCategories = pgTable(
  'document_categories',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    // Capitals and digits, fixed once created: it is in every number.
    code: text().notNull(),
    name: jsonb().$type<Localized>().notNull(),
    parentId: uuid(),
    active: boolean().notNull().default(true),
    position: integer().notNull().default(0),
    // Raised by every change, for stale-save protection (409
    // `stale_category`).
    revision: integer().notNull().default(1),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('document_categories_tenant_id_id_key').on(t.tenantId, t.id),
    unique('document_categories_tenant_id_code_key').on(t.tenantId, t.code),
    foreignKey({
      name: 'document_categories_parent_fk',
      columns: [t.tenantId, t.parentId],
      foreignColumns: [t.tenantId, t.id],
    }),
    check(
      'document_categories_code_shape',
      sql`${t.code} ~ '^[A-Z][A-Z0-9]{1,5}$'`,
    ),
    tenantIsolation(),
  ],
);

// One controlled document, which keeps its number for life. The
// application role cannot delete one.
export const documents = pgTable(
  'documents',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    // <prefix>-<category code>-<at least 3 digits>, from reference_counters
    // when the document is created (policies/numbering.ts). Never reused.
    number: text().notNull(),
    typeId: uuid().notNull(),
    categoryId: uuid().notNull(),
    title: jsonb().$type<Localized>().notNull(),
    // The person accountable for it, and the unit that owns it. Managers
    // scoped to a unit manage the documents that unit and those below own.
    ownerId: uuid().notNull(),
    ownerUnitId: uuid().notNull(),
    confidentiality: documentConfidentiality().notNull().default('all_staff'),
    keywords: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    // Free text, e.g. "JCI IPSG.1", "ISO 45001 7.2".
    references: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    reviewMonths: integer().notNull(),
    // Days on the client's calendar.
    nextReviewOn: date({ mode: 'string' }),
    lastReviewedOn: date({ mode: 'string' }),
    // Staff are asked to acknowledge the published version again every so
    // many months (docs/specs/reacknowledgement.md); null: never again.
    reacknowledgeMonths: integer(),
    // Which round of acknowledgement the published version is in (1 from
    // its publication), and the client's day that round opened (null: the
    // day the version took effect). Both start again with each version.
    acknowledgementRound: integer().notNull().default(1),
    acknowledgementRoundOn: date({ mode: 'string' }),
    // The language whose text of this document stands (business decision
    // 5): one of the client's, or null for the organization's setting.
    authoritativeLocale: text(),
    status: documentStatus().notNull().default('draft'),
    // How it came into Trustline: `written`, or `imported` with its first
    // version (approved before Trustline). Stays so after it is re-issued.
    source: documentVersionSource().notNull().default('written'),
    // An AI draft (docs/specs/ai-policy-drafting.md): the conversation it
    // came from, and the person who took ownership of it. Until someone
    // does, it is marked "AI draft" and cannot be sent for review. Their
    // keys, of the same client only, are added by a migration, as this
    // table and drafting_sessions point at each other:
    // documents_ai_draft_session_fk and documents_ai_draft_owned_by_fk.
    aiDraftSessionId: uuid(),
    aiDraftOwnedBy: uuid(),
    aiDraftOwnedAt: timestamp({ withTimezone: true }),
    // Its foreign keys to document_versions are added by migrations, as the
    // two tables point at each other, which this file cannot type:
    // documents_published_version_fk (with the tenant, 0039) and
    // documents_published_version_own_fk (with the tenant and the document,
    // so that a document names only a version of its own: 0041).
    publishedVersionId: uuid(),
    retiredAt: timestamp({ withTimezone: true }),
    retiredBy: uuid(),
    retireReason: text(),
    createdBy: uuid().notNull(),
    // Which review reminder was sent last (1: 60 days, 2: 30, 3: 7,
    // 4: overdue) and for which review date, so each is sent once. Claimed
    // by the daily check in the transaction that writes the notifications.
    reviewNoticeRank: integer(),
    reviewNoticeFor: date({ mode: 'string' }),
    // Raised by every change a decision rests on. Someone saving says which
    // revision they read, so a change made on an out-of-date screen is
    // refused (409 `stale_document`).
    revision: integer().notNull().default(1),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('documents_tenant_id_id_key').on(t.tenantId, t.id),
    unique('documents_tenant_id_number_key').on(t.tenantId, t.number),
    check('documents_reacknowledge_months', sql`${t.reacknowledgeMonths} is null or ${t.reacknowledgeMonths} between 1 and 60`),
    // An imported number is kept as given, in its own capitals; two numbers
    // that differ only by them would be the same number to a reader.
    uniqueIndex('documents_number_any_case_key').on(
      t.tenantId,
      sql`upper(${t.number})`,
    ),
    foreignKey({
      name: 'documents_type_fk',
      columns: [t.tenantId, t.typeId],
      foreignColumns: [documentTypes.tenantId, documentTypes.id],
    }),
    foreignKey({
      name: 'documents_category_fk',
      columns: [t.tenantId, t.categoryId],
      foreignColumns: [documentCategories.tenantId, documentCategories.id],
    }),
    foreignKey({
      name: 'documents_owner_fk',
      columns: [t.tenantId, t.ownerId],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'documents_owner_unit_fk',
      columns: [t.tenantId, t.ownerUnitId],
      foreignColumns: [orgUnits.tenantId, orgUnits.id],
    }),
    foreignKey({
      name: 'documents_retired_by_fk',
      columns: [t.tenantId, t.retiredBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'documents_created_by_fk',
      columns: [t.tenantId, t.createdBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    check(
      'documents_review_months',
      sql`${t.reviewMonths} between 1 and 120`,
    ),
    // Active means published: the one published version is named.
    check(
      'documents_active_is_published',
      sql`${t.status} <> 'active' or ${t.publishedVersionId} is not null`,
    ),
    index('documents_status_idx').on(t.tenantId, t.status, t.nextReviewOn),
    index('documents_owner_unit_idx').on(t.tenantId, t.ownerUnitId),
    index('documents_owner_idx').on(t.tenantId, t.ownerId),
    check(
      'documents_authoritative_locale',
      sql`${t.authoritativeLocale} is null or ${t.authoritativeLocale} ~ '^[a-z]{2}$'`,
    ),
    tenantIsolation(),
  ],
);

// Whom a document applies to: one row per org unit (null: the whole
// organization; a unit covers its descendants), optionally narrowed to
// people holding a role (null: anyone). Replaced as a whole when edited.
export const documentAudiences = pgTable(
  'document_audiences',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    documentId: uuid().notNull(),
    orgUnitId: uuid(),
    roleId: uuid(),
  },
  (t) => [
    foreignKey({
      name: 'document_audiences_document_fk',
      columns: [t.tenantId, t.documentId],
      foreignColumns: [documents.tenantId, documents.id],
    }),
    foreignKey({
      name: 'document_audiences_org_unit_fk',
      columns: [t.tenantId, t.orgUnitId],
      foreignColumns: [orgUnits.tenantId, orgUnits.id],
    }),
    // A role the audience is narrowed to cannot be deleted from under it.
    foreignKey({
      name: 'document_audiences_role_fk',
      columns: [t.tenantId, t.roleId],
      foreignColumns: [roles.tenantId, roles.id],
    }),
    unique('document_audiences_once_key')
      .on(t.tenantId, t.documentId, t.orgUnitId, t.roleId)
      .nullsNotDistinct(),
    tenantIsolation(),
  ],
);

// One edition of a document's content. The application role cannot delete
// one. At most one is published and at most one is in progress (draft, in
// review or approved) per document, which the two indexes below keep.
export const documentVersions = pgTable(
  'document_versions',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    documentId: uuid().notNull(),
    version: integer().notNull(),
    status: documentVersionStatus().notNull().default('draft'),
    // The type's sections when the version was created, kept as they were.
    sections: jsonb().$type<DocumentSection[]>().notNull(),
    content: jsonb()
      .$type<DocumentContent>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    // Required from version 2, before review.
    changeSummary: jsonb().$type<Localized>(),
    preparedBy: uuid().notNull(),
    preparedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    // Everyone who created, edited or sent this version for review. None of
    // them may decide a step of its approval (403 `same_person`).
    contributors: uuid()
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    // The day it takes effect, on the client's calendar. Set when it is
    // published, or when publishing is scheduled for a later day.
    effectiveOn: date({ mode: 'string' }),
    // Who scheduled it for `effective_on`, while it waits for that day.
    scheduledBy: uuid(),
    approvedAt: timestamp({ withTimezone: true }),
    publishedAt: timestamp({ withTimezone: true }),
    // Null when the daily check published it on its scheduled day.
    publishedBy: uuid(),
    supersededAt: timestamp({ withTimezone: true }),
    withdrawnAt: timestamp({ withTimezone: true }),
    withdrawnBy: uuid(),
    acknowledgementRequired: boolean().notNull().default(false),
    acknowledgeWithinDays: integer().notNull().default(14),
    source: documentVersionSource().notNull().default('written'),
    // The language whose text stands, recorded when the version is sent for
    // review or imported (security review 7, finding 3): every version that
    // is no longer a draft is checked, flagged and shown against it, whatever
    // the client's setting becomes. A draft follows the setting; this is
    // written again each time it is sent. Null on a draft never sent.
    authoritativeLocale: text(),
    // Whether what is signed of the version includes `authoritative_locale`
    // (policies/signed-content.ts): true for every version sent or imported
    // since migration 0049. False for those it recorded the language of,
    // whose signatures were made over the earlier form and stay valid.
    signsAuthoritativeLocale: boolean().notNull().default(false),
    // As documents.revision, for the version's own changes and decisions
    // (409 `stale_version`).
    revision: integer().notNull().default(1),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('document_versions_tenant_id_id_key').on(t.tenantId, t.id),
    // For documents_published_version_own_fk: a document's published
    // version is one of its own.
    unique('document_versions_document_id_key').on(
      t.tenantId,
      t.documentId,
      t.id,
    ),
    unique('document_versions_number_key').on(
      t.tenantId,
      t.documentId,
      t.version,
    ),
    foreignKey({
      name: 'document_versions_document_fk',
      columns: [t.tenantId, t.documentId],
      foreignColumns: [documents.tenantId, documents.id],
    }),
    foreignKey({
      name: 'document_versions_prepared_by_fk',
      columns: [t.tenantId, t.preparedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'document_versions_scheduled_by_fk',
      columns: [t.tenantId, t.scheduledBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'document_versions_published_by_fk',
      columns: [t.tenantId, t.publishedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'document_versions_withdrawn_by_fk',
      columns: [t.tenantId, t.withdrawnBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    uniqueIndex('document_versions_one_published')
      .on(t.tenantId, t.documentId)
      .where(sql`${t.status} = 'published'`),
    uniqueIndex('document_versions_one_in_progress')
      .on(t.tenantId, t.documentId)
      .where(sql`${t.status} in ('draft', 'in_review', 'approved')`),
    check('document_versions_version', sql`${t.version} >= 1`),
    // An import makes a document with its first version; a later version
    // is written, through the route.
    check(
      'document_versions_imported_first',
      sql`${t.source} <> 'imported' or ${t.version} = 1`,
    ),
    check(
      'document_versions_acknowledge_days',
      sql`${t.acknowledgeWithinDays} between 1 and 365`,
    ),
    check(
      'document_versions_authoritative_locale',
      sql`${t.authoritativeLocale} is null or ${t.authoritativeLocale} ~ '^[a-z]{2}$'`,
    ),
    // What is signed can include only a language that is recorded.
    check(
      'document_versions_signed_locale_recorded',
      sql`not ${t.signsAuthoritativeLocale} or ${t.authoritativeLocale} is not null`,
    ),
    // What the daily check looks for: approved versions due to publish.
    index('document_versions_scheduled_idx')
      .on(t.tenantId, t.effectiveOn)
      .where(sql`${t.status} = 'approved' and ${t.effectiveOn} is not null`),
    tenantIsolation(),
  ],
);

export const approvalStepKind = pgEnum('approval_step_kind', [
  'review',
  'approve',
]);

export const approvalRunStatus = pgEnum('approval_run_status', [
  'in_progress',
  'approved',
  'returned',
  'cancelled',
]);

export const approvalRunStepStatus = pgEnum('approval_run_step_status', [
  // Not reached yet.
  'waiting',
  // The current step, to be decided.
  'pending',
  'approved',
  'returned',
  // Never reached: the run was returned or cancelled before it.
  'skipped',
]);

export const signatureMeaning = pgEnum('signature_meaning', [
  // The independent reviewer's sign-off of a control check's occurrence
  // (docs/specs/compliance-calendar.md, PCI DSS 12.4.2.1).
  'control_check_reviewed',
  // The same, of an occurrence recorded later (decision 12): performed on
  // one day, before the client used the calendar, recorded on another. The
  // statement names both days.
  'control_check_reviewed_recorded_later',
  'reviewed',
  'approved',
  'reviewed_no_change',
  'acknowledged',
  // The importer's statement that an imported version's text matches the
  // original approved before Trustline, with the details of that approval.
  'imported',
  // The owner's confirmation of an imported document (business decision 1).
  'import_confirmed',
  // The Approving authority's signature of a "no change" periodic review
  // (business decision 6).
  'reviewed_no_change_approved',
  // Risk management: a risk accepted above its tolerance, and the second
  // signature of a risk's closure (docs/specs/risk-management.md).
  'risk_accepted',
  'risk_closure_approved',
  // The committee chair's signature of a committee pack, which issues it
  // (docs/specs/reports-and-measures.md, "Committee packs").
  'pack_signed',
  // The chair's signature that the pack was presented to and reviewed by
  // its committee at its meeting (quality review 4, P1; migration 0099).
  'pack_reviewed_by_committee',
  // A committee chair's signature of a meeting's minutes, which freezes
  // them and creates the actions arising (docs/specs/committees.md).
  'committee_minutes_signed',
  // A decision on an investigation's report: approved, or returned to its
  // team (docs/specs/investigations.md, decision 14).
  'investigation_report_approved',
  'investigation_report_returned',
  // Training (docs/specs/training.md, decision 7): a course version
  // published by a manager of the course, signed.
  'training_version_published',
  // A person's statement that they completed a course and understood it
  // (online); a manager's that they saw proof of training done elsewhere.
  'training_completed',
  'training_recorded',
  // A manager's voiding of a training record made in error.
  'training_record_voided',
  // Sessions (docs/specs/training.md, "Signed attendance"): an attendee's
  // statement that they attended and understood; a trainer's that the
  // session took place and its list is right.
  'training_attended',
  'training_session_held',
]);

// The ordered steps something must pass before it is approved. Generic
// (approvals/): `subject` is `document` today, investigations later. Each
// client starts with one per document type (policies/defaults.ts).
export const approvalRoutes = pgTable(
  'approval_routes',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    name: jsonb().$type<Localized>().notNull(),
    subject: text().notNull(),
    // The route for documents of that type; null: for any type without one.
    documentTypeId: uuid(),
    // For a risk's acceptance, the band it is for (medium, high, extreme);
    // null for every other subject.
    variant: text(),
    active: boolean().notNull().default(true),
    revision: integer().notNull().default(1),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('approval_routes_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'approval_routes_document_type_fk',
      columns: [t.tenantId, t.documentTypeId],
      foreignColumns: [documentTypes.tenantId, documentTypes.id],
    }),
    check(
      'approval_routes_subject',
      sql`${t.subject} in ('document', 'risk_acceptance', 'risk_closure', 'investigation')`,
    ),
    // A document type only for documents; a band for an acceptance, and
    // only then.
    check(
      'approval_routes_subject_fields',
      sql`(${t.subject} = 'document' or ${t.documentTypeId} is null)
        and ((${t.subject} = 'risk_acceptance') = (${t.variant} is not null))
        and (${t.variant} is null or ${t.variant} in ('medium', 'high', 'extreme'))`,
    ),
    // One active route per subject, type and variant, so which applies is
    // never in doubt.
    uniqueIndex('approval_routes_one_active')
      .on(
        t.tenantId,
        t.subject,
        sql`coalesce(${t.documentTypeId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
        sql`coalesce(${t.variant}, '')`,
      )
      .where(sql`${t.active}`),
    tenantIsolation(),
  ],
);

// A step of a route. Its assignee is a named user or a role (anyone holding
// it over the subject's owning unit), never both. Replaced as a whole when
// the route is edited; a run copies its steps when it starts.
export const approvalRouteSteps = pgTable(
  'approval_route_steps',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    routeId: uuid().notNull(),
    position: integer().notNull(),
    kind: approvalStepKind().notNull(),
    assigneeUserId: uuid(),
    assigneeRoleId: uuid(),
    // How many people of a role must act. 1 in this release.
    required: integer().notNull().default(1),
    dueInDays: integer().notNull(),
  },
  (t) => [
    foreignKey({
      name: 'approval_route_steps_route_fk',
      columns: [t.tenantId, t.routeId],
      foreignColumns: [approvalRoutes.tenantId, approvalRoutes.id],
    }),
    foreignKey({
      name: 'approval_route_steps_user_fk',
      columns: [t.tenantId, t.assigneeUserId],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'approval_route_steps_role_fk',
      columns: [t.tenantId, t.assigneeRoleId],
      foreignColumns: [roles.tenantId, roles.id],
    }),
    unique('approval_route_steps_position_key').on(
      t.tenantId,
      t.routeId,
      t.position,
    ),
    check(
      'approval_route_steps_one_assignee',
      sql`(${t.assigneeUserId} is null) <> (${t.assigneeRoleId} is null)`,
    ),
    check('approval_route_steps_required', sql`${t.required} = 1`),
    check(
      'approval_route_steps_due_days',
      sql`${t.dueInDays} between 1 and 365`,
    ),
    tenantIsolation(),
  ],
);

// One pass of a subject through a route. At most one in progress per
// subject.
export const approvalRuns = pgTable(
  'approval_runs',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    routeId: uuid().notNull(),
    // `document_version` today.
    subjectType: text().notNull(),
    subjectId: uuid().notNull(),
    status: approvalRunStatus().notNull().default('in_progress'),
    currentPosition: integer(),
    startedBy: uuid().notNull(),
    startedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    unique('approval_runs_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'approval_runs_route_fk',
      columns: [t.tenantId, t.routeId],
      foreignColumns: [approvalRoutes.tenantId, approvalRoutes.id],
    }),
    foreignKey({
      name: 'approval_runs_started_by_fk',
      columns: [t.tenantId, t.startedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    check(
      'approval_runs_subject_type',
      sql`${t.subjectType} in ('document_version', 'risk_acceptance', 'risk', 'investigation_report')`,
    ),
    index('approval_runs_subject_idx').on(
      t.tenantId,
      t.subjectType,
      t.subjectId,
    ),
    uniqueIndex('approval_runs_one_in_progress')
      .on(t.tenantId, t.subjectType, t.subjectId)
      .where(sql`${t.status} = 'in_progress'`),
    tenantIsolation(),
  ],
);

// A step of a run, copied from the route when the run started so that a
// later change of the route does not alter a run in progress.
export const approvalRunSteps = pgTable(
  'approval_run_steps',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    runId: uuid().notNull(),
    position: integer().notNull(),
    kind: approvalStepKind().notNull(),
    assigneeUserId: uuid(),
    assigneeRoleId: uuid(),
    dueInDays: integer().notNull(),
    status: approvalRunStepStatus().notNull().default('waiting'),
    // Set when the step becomes the current one.
    activatedAt: timestamp({ withTimezone: true }),
    dueAt: timestamp({ withTimezone: true }),
    decidedBy: uuid(),
    decidedAt: timestamp({ withTimezone: true }),
    comment: text(),
    // The signature of an approval; none for a return.
    signatureId: uuid(),
  },
  (t) => [
    foreignKey({
      name: 'approval_run_steps_run_fk',
      columns: [t.tenantId, t.runId],
      foreignColumns: [approvalRuns.tenantId, approvalRuns.id],
    }),
    foreignKey({
      name: 'approval_run_steps_user_fk',
      columns: [t.tenantId, t.assigneeUserId],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'approval_run_steps_role_fk',
      columns: [t.tenantId, t.assigneeRoleId],
      foreignColumns: [roles.tenantId, roles.id],
    }),
    foreignKey({
      name: 'approval_run_steps_decided_by_fk',
      columns: [t.tenantId, t.decidedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'approval_run_steps_signature_fk',
      columns: [t.tenantId, t.signatureId],
      foreignColumns: [signatures.tenantId, signatures.id],
    }),
    unique('approval_run_steps_position_key').on(
      t.tenantId,
      t.runId,
      t.position,
    ),
    check(
      'approval_run_steps_one_assignee',
      sql`(${t.assigneeUserId} is null) <> (${t.assigneeRoleId} is null)`,
    ),
    // "My pending steps".
    index('approval_run_steps_pending_idx')
      .on(t.tenantId, t.status)
      .where(sql`${t.status} = 'pending'`),
    tenantIsolation(),
  ],
);

// An electronic signature: written only after the signer re-entered their
// password in the same request, with a hash of exactly what was signed. The
// application role may add and read them, never change or delete one.
export const signatures = pgTable(
  'signatures',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    userId: uuid().notNull(),
    signedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    meaning: signatureMeaning().notNull(),
    // `document_version` or `document`.
    subjectType: text().notNull(),
    subjectId: uuid().notNull(),
    // SHA-256, hex, of the canonical JSON of what was signed
    // (approvals/signatures.ts).
    contentHash: text().notNull(),
    method: text().notNull().default('password'),
  },
  (t) => [
    unique('signatures_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'signatures_user_fk',
      columns: [t.tenantId, t.userId],
      foreignColumns: [users.tenantId, users.id],
    }),
    check(
      'signatures_subject_type',
      sql`${t.subjectType} in ('document_version', 'document', 'risk_acceptance', 'risk', 'report_pack', 'training_course_version', 'training_record', 'training_attendance', 'training_session', 'training_online_part', 'committee_meeting', 'investigation_report', 'control_check_occurrence')`,
    ),
    check('signatures_method', sql`${t.method} in ('password')`),
    check('signatures_hash_shape', sql`${t.contentHash} ~ '^[0-9a-f]{64}$'`),
    index('signatures_subject_idx').on(t.tenantId, t.subjectType, t.subjectId),
    tenantIsolation(),
  ],
);

// A periodic review of a document. Written once, never changed.
export const documentReviews = pgTable(
  'document_reviews',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    documentId: uuid().notNull(),
    // The review date this answers.
    dueOn: date({ mode: 'string' }),
    outcome: documentReviewOutcome().notNull(),
    comment: text(),
    reviewedBy: uuid().notNull(),
    reviewedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    signatureId: uuid(),
    nextReviewOn: date({ mode: 'string' }),
    // Where the type asks for it (business decision 6): who approved a
    // "no change" review, and their signature.
    approvedBy: uuid(),
    approvalSignatureId: uuid(),
  },
  (t) => [
    foreignKey({
      name: 'document_reviews_document_fk',
      columns: [t.tenantId, t.documentId],
      foreignColumns: [documents.tenantId, documents.id],
    }),
    foreignKey({
      name: 'document_reviews_reviewed_by_fk',
      columns: [t.tenantId, t.reviewedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'document_reviews_signature_fk',
      columns: [t.tenantId, t.signatureId],
      foreignColumns: [signatures.tenantId, signatures.id],
    }),
    foreignKey({
      name: 'document_reviews_approved_by_fk',
      columns: [t.tenantId, t.approvedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'document_reviews_approval_signature_fk',
      columns: [t.tenantId, t.approvalSignatureId],
      foreignColumns: [signatures.tenantId, signatures.id],
    }),
    index('document_reviews_document_idx').on(t.tenantId, t.documentId),
    tenantIsolation(),
  ],
);

export const reviewApprovalStatus = pgEnum('review_approval_status', [
  'pending',
  'approved',
  'returned',
]);

// A "no change" periodic review awaiting the Approving authority's
// signature (business decision 6): the owner's confirmation, signed, and
// how the approver decided. The review is recorded in document_reviews,
// and the next review date moves, only once it is approved.
export const documentReviewApprovals = pgTable(
  'document_review_approvals',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    documentId: uuid().notNull(),
    // The review date this answers.
    dueOn: date({ mode: 'string' }),
    comment: text().notNull(),
    requestedBy: uuid().notNull(),
    requestedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    requestSignatureId: uuid().notNull(),
    status: reviewApprovalStatus().notNull().default('pending'),
    decidedBy: uuid(),
    decidedAt: timestamp({ withTimezone: true }),
    decisionComment: text(),
    decisionSignatureId: uuid(),
  },
  (t) => [
    foreignKey({
      name: 'document_review_approvals_document_fk',
      columns: [t.tenantId, t.documentId],
      foreignColumns: [documents.tenantId, documents.id],
    }),
    foreignKey({
      name: 'document_review_approvals_requested_by_fk',
      columns: [t.tenantId, t.requestedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'document_review_approvals_decided_by_fk',
      columns: [t.tenantId, t.decidedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'document_review_approvals_request_signature_fk',
      columns: [t.tenantId, t.requestSignatureId],
      foreignColumns: [signatures.tenantId, signatures.id],
    }),
    foreignKey({
      name: 'document_review_approvals_decision_signature_fk',
      columns: [t.tenantId, t.decisionSignatureId],
      foreignColumns: [signatures.tenantId, signatures.id],
    }),
    // One awaiting at a time per document.
    uniqueIndex('document_review_approvals_one_pending')
      .on(t.tenantId, t.documentId)
      .where(sql`${t.status} = 'pending'`),
    check(
      'document_review_approvals_decided',
      sql`(${t.status} = 'pending') = (${t.decidedBy} is null and ${t.decidedAt} is null)`,
    ),
    check(
      'document_review_approvals_approved_signed',
      sql`${t.status} <> 'approved' or ${t.decisionSignatureId} is not null`,
    ),
    tenantIsolation(),
  ],
);

// Who is asked to acknowledge a published version, and whether they have.
// One row per person and version: made when it is published, for everyone
// in its audience then, and by the daily check for those who join later.
export const documentAcknowledgements = pgTable(
  'document_acknowledgements',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    versionId: uuid().notNull(),
    userId: uuid().notNull(),
    assignedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    // A day on the client's calendar.
    dueOn: date({ mode: 'string' }).notNull(),
    acknowledgedAt: timestamp({ withTimezone: true }),
    signatureId: uuid(),
    // When the reminder at half the time was sent, and the one when overdue.
    remindedAt: timestamp({ withTimezone: true }),
    overdueRemindedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    foreignKey({
      name: 'document_acknowledgements_version_fk',
      columns: [t.tenantId, t.versionId],
      foreignColumns: [documentVersions.tenantId, documentVersions.id],
    }),
    foreignKey({
      name: 'document_acknowledgements_user_fk',
      columns: [t.tenantId, t.userId],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'document_acknowledgements_signature_fk',
      columns: [t.tenantId, t.signatureId],
      foreignColumns: [signatures.tenantId, signatures.id],
    }),
    unique('document_acknowledgements_once_key').on(
      t.tenantId,
      t.versionId,
      t.userId,
    ),
    check(
      'document_acknowledgements_signed',
      sql`(${t.acknowledgedAt} is null) = (${t.signatureId} is null)`,
    ),
    index('document_acknowledgements_user_idx')
      .on(t.tenantId, t.userId)
      .where(sql`${t.acknowledgedAt} is null`),
    tenantIsolation(),
  ],
);

// The rounds of acknowledgement that are over (docs/specs/reacknowledgement.md):
// every acknowledgement asked in an earlier round of a version, as it stood
// when the round closed, with its signature. Written only by the database's
// own `document_acknowledgements_close_round()`; the application reads it.
export const documentAcknowledgementRounds = pgTable(
  'document_acknowledgement_rounds',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    versionId: uuid().notNull(),
    userId: uuid().notNull(),
    round: integer().notNull(),
    assignedAt: timestamp({ withTimezone: true }).notNull(),
    dueOn: date({ mode: 'string' }).notNull(),
    acknowledgedAt: timestamp({ withTimezone: true }),
    signatureId: uuid(),
    closedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ name: 'document_acknowledgement_rounds_version_fk', columns: [t.tenantId, t.versionId], foreignColumns: [documentVersions.tenantId, documentVersions.id] }),
    foreignKey({ name: 'document_acknowledgement_rounds_user_fk', columns: [t.tenantId, t.userId], foreignColumns: [users.tenantId, users.id] }),
    foreignKey({ name: 'document_acknowledgement_rounds_signature_fk', columns: [t.tenantId, t.signatureId], foreignColumns: [signatures.tenantId, signatures.id] }),
    unique('document_acknowledgement_rounds_once_key').on(t.tenantId, t.versionId, t.userId, t.round),
    check('document_acknowledgement_rounds_round', sql`${t.round} >= 1`),
    check('document_acknowledgement_rounds_signed', sql`(${t.acknowledgedAt} is null) = (${t.signatureId} is null)`),
    index('document_acknowledgement_rounds_version_idx').on(t.tenantId, t.versionId, t.round),
    tenantIsolation(),
  ],
);

// The policies module's settings that belong to a whole client. No row
// means the defaults: a client has one only once it changed something.
export const documentSettings = pgTable(
  'document_settings',
  {
    tenantId: uuid()
      .primaryKey()
      .references(() => tenants.id),
    // The longest review period a document may have, in months. A change
    // of a document's period above it is refused; documents set longer
    // before it was lowered keep theirs until they are next changed.
    maxReviewMonths: integer().notNull().default(36),
    // The language whose text of a document stands, against which the
    // others are checked, flagged and shown (policies/languages.ts). Null:
    // the client's main language, whatever it is at the time.
    authoritativeLocale: text(),
    revision: integer().notNull().default(1),
    updatedBy: uuid(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'document_settings_updated_by_fk',
      columns: [t.tenantId, t.updatedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    check(
      'document_settings_max_review_months',
      sql`${t.maxReviewMonths} between 1 and 120`,
    ),
    check(
      'document_settings_authoritative_locale',
      sql`${t.authoritativeLocale} ~ '^[a-z]{2}$'`,
    ),
    tenantIsolation(),
  ],
);

// What a version held when it was sent for review, once per approval run:
// what its reviewers read (the database keeps a version in review from
// changing), so that a version returned and changed can be compared with
// what was returned. Written once, never changed.
export const documentReviewRounds = pgTable(
  'document_review_rounds',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    versionId: uuid().notNull(),
    runId: uuid().notNull(),
    sections: jsonb().$type<DocumentSection[]>().notNull(),
    content: jsonb().$type<DocumentContent>().notNull(),
    changeSummary: jsonb().$type<Localized>(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'document_review_rounds_version_fk',
      columns: [t.tenantId, t.versionId],
      foreignColumns: [documentVersions.tenantId, documentVersions.id],
    }),
    foreignKey({
      name: 'document_review_rounds_run_fk',
      columns: [t.tenantId, t.runId],
      foreignColumns: [approvalRuns.tenantId, approvalRuns.id],
    }),
    unique('document_review_rounds_run_key').on(t.tenantId, t.runId),
    index('document_review_rounds_version_idx').on(t.tenantId, t.versionId),
    tenantIsolation(),
  ],
);

// One import of a client's existing documents (docs/specs/policies-and-
// procedures.md, "Import"): one password re-entry by the importer covering
// the listed documents, each with its own signature. `list_hash` is the
// SHA-256 of the canonical list of what was signed, in order. Written once,
// never changed.
export const documentImportBatches = pgTable(
  'document_import_batches',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    importedBy: uuid().notNull(),
    importedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    size: integer().notNull(),
    listHash: text().notNull(),
  },
  (t) => [
    unique('document_import_batches_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'document_import_batches_imported_by_fk',
      columns: [t.tenantId, t.importedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    check('document_import_batches_size', sql`${t.size} between 1 and 100`),
    check(
      'document_import_batches_hash_shape',
      sql`${t.listHash} ~ '^[0-9a-f]{64}$'`,
    ),
    tenantIsolation(),
  ],
);

// What an imported document was before Trustline, as the paper says: the
// number as given (null when Trustline numbered it), its revision label,
// when and by whom it was approved, where the signed original is kept, the
// day it took effect, and its next review date; and which of its sections
// had no text when it was imported. With the importer's signature (meaning
// `imported`). One per imported document and version. Written once, never
// changed: what it says changes only through a new version.
export const documentImports = pgTable(
  'document_imports',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    batchId: uuid().notNull(),
    // Where it stood in the batch, from 0.
    batchIndex: integer().notNull(),
    documentId: uuid().notNull(),
    versionId: uuid().notNull(),
    numberAsGiven: text(),
    revisionLabel: text(),
    approvedOn: date({ mode: 'string' }).notNull(),
    // As written on the original: a transcription, not a translatable name.
    approvedBy: text().notNull(),
    originalKeptAt: jsonb().$type<Localized>().notNull(),
    effectiveOn: date({ mode: 'string' }).notNull(),
    nextReviewOn: date({ mode: 'string' }).notNull(),
    // When the original was last reviewed, as it says (quality review 3,
    // M2): the next review is counted from it, or from the approval.
    lastReviewedOn: date({ mode: 'string' }),
    // Where the text in Trustline differs from the original ("Table 2
    // written as a list"), per language (quality review 3, M3). Signed with
    // the import: the text matches the original except as noted here.
    differences: jsonb().$type<Localized>(),
    // The owner's confirmation of the import (business decision 1): due on
    // this day, given with a signature (`import_confirmed`); or given by the
    // import itself when the importer is the owner.
    confirmationDueOn: date({ mode: 'string' }),
    // Whom it is due from: the owner when imported, and each new owner
    // while it awaits (security review 11). Never the importer.
    confirmationDueFrom: uuid(),
    confirmedAt: timestamp({ withTimezone: true }),
    confirmedBy: uuid(),
    confirmationSignatureId: uuid(),
    confirmedByImport: boolean().notNull().default(false),
    // Sections with no text in the authoritative language when imported.
    sectionsNotWritten: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    signatureId: uuid().notNull(),
    importedBy: uuid().notNull(),
    importedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'document_imports_batch_fk',
      columns: [t.tenantId, t.batchId],
      foreignColumns: [documentImportBatches.tenantId, documentImportBatches.id],
    }),
    foreignKey({
      name: 'document_imports_document_fk',
      columns: [t.tenantId, t.documentId],
      foreignColumns: [documents.tenantId, documents.id],
    }),
    // The version is one of the document's own.
    foreignKey({
      name: 'document_imports_version_fk',
      columns: [t.tenantId, t.documentId, t.versionId],
      foreignColumns: [
        documentVersions.tenantId,
        documentVersions.documentId,
        documentVersions.id,
      ],
    }),
    foreignKey({
      name: 'document_imports_signature_fk',
      columns: [t.tenantId, t.signatureId],
      foreignColumns: [signatures.tenantId, signatures.id],
    }),
    foreignKey({
      name: 'document_imports_imported_by_fk',
      columns: [t.tenantId, t.importedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'document_imports_confirmation_due_from_fk',
      columns: [t.tenantId, t.confirmationDueFrom],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'document_imports_confirmed_by_fk',
      columns: [t.tenantId, t.confirmedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'document_imports_confirmation_signature_fk',
      columns: [t.tenantId, t.confirmationSignatureId],
      foreignColumns: [signatures.tenantId, signatures.id],
    }),
    // Confirmed with its own signature, or by the import itself.
    check(
      'document_imports_confirmation',
      sql`${t.confirmedAt} is null or (${t.confirmedBy} is not null and (${t.confirmedByImport} or ${t.confirmationSignatureId} is not null))`,
    ),
    unique('document_imports_document_key').on(t.tenantId, t.documentId),
    unique('document_imports_version_key').on(t.tenantId, t.versionId),
    unique('document_imports_batch_index_key').on(
      t.tenantId,
      t.batchId,
      t.batchIndex,
    ),
    check(
      'document_imports_dates',
      sql`${t.effectiveOn} >= ${t.approvedOn} and ${t.nextReviewOn} > ${t.approvedOn}`,
    ),
    check(
      'document_imports_last_reviewed',
      sql`${t.lastReviewedOn} is null or (${t.lastReviewedOn} >= ${t.approvedOn} and ${t.nextReviewOn} > ${t.lastReviewedOn})`,
    ),
    tenantIsolation(),
  ],
);

// What the daily check of the policies module has sent once and must not
// send again: an overdue approval step (`step_overdue`, the run step), a
// scheduled version left unpublished (`publish_failed`, the version), the
// weekly digest of overdue acknowledgements (`acknowledgement_digest`, the
// manager, for the week). Claimed by inserting the row in the transaction
// that writes the notifications: whoever inserts it first sends it.
export const policyReminders = pgTable(
  'policy_reminders',
  {
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    kind: text().notNull(),
    subjectId: uuid().notNull(),
    // For what recurs: the week (`2026-W48`). Empty for what is sent once.
    period: text().notNull().default(''),
    sentAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({
      name: 'policy_reminders_pkey',
      columns: [t.tenantId, t.kind, t.subjectId, t.period],
    }),
    check(
      'policy_reminders_kind',
      sql`${t.kind} in ('step_overdue', 'publish_failed', 'acknowledgement_digest', 'import_confirmation_due', 'import_confirmation_overdue')`,
    ),
    tenantIsolation(),
  ],
);

// Email (docs/specs/email.md): notifications sent by email as well, from a
// queue the background worker sends, through SMTP or into an outbox when no
// mail service is configured. Every table is tenant data under row-level
// security; the grants for the application role are in migration 0047.

// An organization's email setting. No row: email is on.
export const emailSettings = pgTable(
  'email_settings',
  {
    tenantId: uuid()
      .primaryKey()
      .references(() => tenants.id),
    // Switched off by the client's administrator: nothing is sent to anyone.
    enabled: boolean().notNull().default(true),
    // The day, on the organization's calendar, whose daily digests have been
    // queued: claimed by whichever process moves it first, so each day is
    // queued once.
    digestsQueuedOn: date({ mode: 'string' }),
    updatedBy: uuid(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'email_settings_updated_by_fk',
      columns: [t.tenantId, t.updatedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    tenantIsolation(),
  ],
);

// What a person wants by email. No row: both on.
export const emailPreferences = pgTable(
  'email_preferences',
  {
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    userId: uuid().notNull(),
    // The immediate emails (docs/specs/email.md, section 1).
    immediate: boolean().notNull().default(true),
    // The daily digest and the weekly one.
    digest: boolean().notNull().default(true),
    // When each was last switched back on: an unsubscribe link issued
    // before it no longer works for it (security review 8, L2).
    immediateOnSince: timestamp({ withTimezone: true }),
    digestOnSince: timestamp({ withTimezone: true }),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({
      name: 'email_preferences_pkey',
      columns: [t.tenantId, t.userId],
    }),
    foreignKey({
      name: 'email_preferences_user_fk',
      columns: [t.tenantId, t.userId],
      foreignColumns: [users.tenantId, users.id],
    }).onDelete('cascade'),
    tenantIsolation(),
  ],
);

export const emailCategory = pgEnum('email_category', [
  'immediate',
  'daily_digest',
  'weekly_digest',
  // An external reviewer's one-time sign-in code: sent at once, by the
  // request that asks for it, never by the worker.
  'sign_in_code',
]);

export const emailStatus = pgEnum('email_status', [
  'pending',
  'sending',
  'sent',
  'skipped',
  'failed',
]);

// One email to send. Holds what it is about and where it stands, never its
// content or the address: those are made when it is sent. Kept 30 days once
// finished.
export const emailQueue = pgTable(
  'email_queue',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    userId: uuid().notNull(),
    category: emailCategory().notNull(),
    // The notification it sends (immediate, weekly digest). Null for a
    // daily digest, which is made from what waits for the person that day.
    // Of the same tenant (email_queue_notification_fk).
    notificationId: uuid(),
    // For a daily digest: its day on the organization's calendar.
    period: date({ mode: 'string' }),
    status: emailStatus().notNull().default('pending'),
    // Attempts made, the one in progress included: what a process that
    // claimed the row must still find there to record how it ended.
    attempts: integer().notNull().default(0),
    nextAttemptAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    // Until when the process sending it holds its claim.
    claimedUntil: timestamp({ withTimezone: true }),
    sentAt: timestamp({ withTimezone: true }),
    // Why it was skipped or failed: a word, never a message.
    reason: text(),
    // The code of the last failure (`ECONNECTION`, `451`), never its text.
    lastError: text(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'email_queue_user_fk',
      columns: [t.tenantId, t.userId],
      foreignColumns: [users.tenantId, users.id],
    }).onDelete('cascade'),
    // Keys with the tenant, as every other here (security review 8, L3):
    // a foreign key is checked past row-level security, so one of the id
    // alone could name another tenant's row.
    foreignKey({
      name: 'email_queue_notification_fk',
      columns: [t.tenantId, t.notificationId],
      foreignColumns: [notifications.tenantId, notifications.id],
    }).onDelete('cascade'),
    uniqueIndex('email_queue_tenant_id_id_key').on(t.tenantId, t.id),
    // One email per notification, and one daily digest per person per day.
    uniqueIndex('email_queue_notification_key')
      .on(t.tenantId, t.notificationId)
      .where(sql`${t.notificationId} is not null`),
    uniqueIndex('email_queue_digest_key')
      .on(t.tenantId, t.userId, t.period)
      .where(sql`${t.category} = 'daily_digest'`),
    // What the worker looks for: what is due, and what is finished.
    index('email_queue_due_idx')
      .on(t.tenantId, t.nextAttemptAt)
      .where(sql`${t.status} in ('pending', 'sending')`),
    index('email_queue_finished_idx').on(t.tenantId, t.updatedAt),
    check(
      'email_queue_about_one_thing',
      sql`(${t.category} = 'daily_digest') = (${t.notificationId} is null and ${t.period} is not null)`,
    ),
    check(
      'email_queue_reason_shape',
      sql`${t.reason} is null or ${t.reason} ~ '^[a-z_]{1,40}$'`,
    ),
    check(
      'email_queue_error_shape',
      sql`${t.lastError} is null or ${t.lastError} ~ '^[A-Za-z0-9_]{1,40}$'`,
    ),
    tenantIsolation(),
  ],
);

// What would have been sent, when no mail service is configured: kept here
// and never sent. One per queue row. Kept 30 days.
export const emailOutbox = pgTable(
  'email_outbox',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    // Of the same tenant (email_outbox_queue_fk).
    queueId: uuid().notNull(),
    toAddress: text().notNull(),
    subject: text().notNull(),
    textBody: text().notNull(),
    htmlBody: text().notNull(),
    headers: jsonb().$type<Record<string, string>>().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'email_outbox_queue_fk',
      columns: [t.tenantId, t.queueId],
      foreignColumns: [emailQueue.tenantId, emailQueue.id],
    }).onDelete('cascade'),
    uniqueIndex('email_outbox_queue_key').on(t.tenantId, t.queueId),
    index('email_outbox_created_idx').on(t.tenantId, t.createdAt),
    tenantIsolation(),
  ],
);

// How a mail connection is set up (docs/specs/email.md, "Per-client mail
// delivery"): any SMTP server, or SendGrid's SMTP relay, whose host, port,
// TLS and user name are fixed.
export const mailConnectionKind = pgEnum('mail_connection_kind', ['smtp', 'sendgrid']);

// A mail service Trustline can send a client's email through, beside the
// deployment's own (SMTP_*): its server, and the name of the environment
// variable that holds its password or API key (never the credential).
// Deactivated, never deleted. Written by the admin portal; read by the
// application, which needs the server and the variable's name.
export const mailConnections = pgTable(
  'mail_connections',
  {
    id: uuid().primaryKey().defaultRandom(),
    // Trustline's own name for it. Not shown to clients.
    name: text().notNull().unique(),
    kind: mailConnectionKind().notNull(),
    host: text().notNull(),
    port: integer().notNull(),
    // `starttls`, `implicit` or `none` (only for a server on this machine),
    // as SMTP_TLS.
    tls: text().notNull(),
    // The login's user name; null with no login. Both or neither with the
    // credential's variable.
    username: text(),
    // MAIL_CREDENTIAL_<NAME>: only such a variable may be named, so that no
    // connection can be pointed at another secret of the deployment.
    credentialEnv: text(),
    active: boolean().notNull().default(true),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('mail_connections_name', sql`length(${t.name}) between 1 and 100`),
    check('mail_connections_host', sql`${t.host} ~ '^[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$'`),
    check('mail_connections_port', sql`${t.port} between 1 and 65535`),
    check('mail_connections_tls', sql`${t.tls} in ('starttls', 'implicit', 'none')`),
    check('mail_connections_username', sql`${t.username} is null or length(${t.username}) between 1 and 200`),
    check(
      'mail_connections_credential_env',
      sql`${t.credentialEnv} is null or ${t.credentialEnv} ~ '^MAIL_CREDENTIAL_[A-Z0-9_]{1,50}$'`,
    ),
    check('mail_connections_login', sql`(${t.username} is null) = (${t.credentialEnv} is null)`),
    check(
      'mail_connections_sendgrid',
      sql`${t.kind} <> 'sendgrid' or (${t.host} = 'smtp.sendgrid.net' and ${t.port} = 587 and ${t.tls} = 'starttls' and ${t.username} = 'apikey' and ${t.credentialEnv} is not null)`,
    ),
    // One credential, one connection (security review of the API, L5): so
    // that no connection sends as the account of another, whatever reaches
    // the database. The API checks it first, for its 409 `credential_in_use`.
    uniqueIndex('mail_connections_credential_env_key').on(t.credentialEnv).where(sql`${t.credentialEnv} is not null`),
  ],
);

// A client that sends its email through a mail connection of its own, with
// its own sender. No row: the deployment's mail service and sender. Written
// by the admin portal only; the application reads it to send.
export const mailClientSettings = pgTable(
  'mail_client_settings',
  {
    tenantId: uuid()
      .primaryKey()
      .references(() => tenants.id),
    connectionId: uuid()
      .notNull()
      .references(() => mailConnections.id),
    fromAddress: text().notNull(),
    fromName: text().notNull(),
    // Where answers go, if not to the sender.
    replyTo: text(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('mail_client_settings_connection_idx').on(t.connectionId),
    check('mail_client_settings_from_address', sql`length(${t.fromAddress}) between 3 and 254`),
    check('mail_client_settings_from_name', sql`length(${t.fromName}) between 1 and 100`),
    check('mail_client_settings_reply_to', sql`${t.replyTo} is null or length(${t.replyTo}) between 3 and 254`),
    tenantIsolation(),
    pgPolicy('mail_client_settings_platform', {
      as: 'permissive',
      for: 'all',
      to: platformRole,
      using: sql`true`,
      withCheck: sql`true`,
    }),
  ],
);

// The sent-email log (docs/specs/email.md, "The sent-email log"): one row
// per email Trustline sent, or tried to send, to the client's people, from
// the queue or by a request (invitations, password links, sign-in codes,
// a test of the client's mail service), with where it stands. Its
// recipient's address and its subject as sent; never its body, a link or a
// code. The client's administrators read it (`email.log.view`). Written by
// the worker and the requests that send, in the transaction that records
// the outcome; kept 30 days after it last changed, as the queue is. The
// grants are in migration 0148.
export const emailLog = pgTable(
  'email_log',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    // The queue row it was sent for: one entry per queued email, updated at
    // each attempt. Null for a test message, which is not queued. No key:
    // the queue row goes, by the same retention, on its own.
    queueId: uuid(),
    // The person it was for. Null only for a test message, to an address
    // Trustline's staff typed. No key: the entry outlives nothing it names,
    // and a person is never deleted but with the whole client.
    userId: uuid(),
    // `immediate`, `daily_digest`, `weekly_digest`, or `request` for what a
    // request sends itself.
    category: text().notNull(),
    // The notification's kind (`incident_assigned`), `daily_digest`, or what
    // the request sent (`invitation`, `password_reset`,
    // `password_reset_self`, `sign_in_code`, `connection_test`).
    kind: text().notNull(),
    // The address it went to, as it was then; null when skipped before an
    // address was read.
    toAddress: text(),
    // The subject as sent, in the recipient's language: fixed wording with
    // references, numbers and days only (render.ts). Null when it was not
    // made.
    subject: text(),
    locale: text(),
    // `sent`, `kept` (in the outbox), `skipped`, `expired`, `failed`, or
    // `retrying` (waiting to be tried again).
    status: text().notNull(),
    // Why it was skipped or failed: a word, as the queue's.
    reason: text(),
    // The code of the last failure (`ECONNECTION`, `451`), never its text.
    lastError: text(),
    attempts: integer().notNull().default(0),
    // When it is tried again, while `retrying` on a backoff.
    nextAttemptAt: timestamp({ withTimezone: true }),
    // How it went out: through the client's own connection (only its kind,
    // never which of Trustline's connections), the deployment's service, or
    // kept in the outbox. Null when it was not sent through anything.
    route: text(),
    connectionKind: text(),
    queuedAt: timestamp({ withTimezone: true }).notNull(),
    sentAt: timestamp({ withTimezone: true }),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // Nulls are distinct: any number of entries with no queue row.
    unique('email_log_queue_key').on(t.tenantId, t.queueId),
    // Newest first, by key; by person; and what is past keeping.
    index('email_log_queued_idx').on(t.tenantId, t.queuedAt, t.id),
    index('email_log_user_idx').on(t.tenantId, t.userId, t.queuedAt),
    index('email_log_updated_idx').on(t.tenantId, t.updatedAt),
    check(
      'email_log_category',
      sql`${t.category} in ('immediate', 'daily_digest', 'weekly_digest', 'request')`,
    ),
    check('email_log_kind', sql`${t.kind} ~ '^[a-z_]{1,60}$'`),
    check(
      'email_log_status',
      sql`${t.status} in ('sent', 'kept', 'skipped', 'expired', 'failed', 'retrying')`,
    ),
    check('email_log_reason', sql`${t.reason} is null or ${t.reason} ~ '^[a-z_]{1,40}$'`),
    check(
      'email_log_error',
      sql`${t.lastError} is null or ${t.lastError} ~ '^[A-Za-z0-9_]{1,40}$'`,
    ),
    check(
      'email_log_to_address',
      sql`${t.toAddress} is null or length(${t.toAddress}) between 1 and 320`,
    ),
    check(
      'email_log_subject',
      sql`${t.subject} is null or length(${t.subject}) between 1 and 300`,
    ),
    check('email_log_locale', sql`${t.locale} is null or ${t.locale} in ('en', 'ar', 'fr')`),
    check('email_log_attempts', sql`${t.attempts} >= 0`),
    check(
      'email_log_route',
      sql`${t.route} is null or ${t.route} in ('connection', 'deployment', 'outbox')`,
    ),
    check(
      'email_log_connection_kind',
      sql`(${t.connectionKind} is not null) = (${t.route} is not distinct from 'connection') and (${t.connectionKind} is null or ${t.connectionKind} in ('smtp', 'sendgrid'))`,
    ),
    // Everyone's email is for a person; a test message alone is not.
    check(
      'email_log_recipient',
      sql`(${t.userId} is null) = (${t.kind} = 'connection_test')`,
    ),
    tenantIsolation(),
  ],
);

// Platform tables: Trustline's own staff and what they do in the admin portal.
// They hold no hospital data. Only the trustline_platform role can reach them,
// and that role has no access to tenant data tables.

export const platformAdmins = pgTable('platform_admins', {
  id: uuid().primaryKey().defaultRandom(),
  email: text().notNull().unique(),
  name: text().notNull(),
  passwordHash: text().notNull(),
  failedAttempts: integer().notNull().default(0),
  lockedUntil: timestamp({ withTimezone: true }),
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
});

export const platformSessions = pgTable('platform_sessions', {
  id: uuid().primaryKey().defaultRandom(),
  // SHA-256 of the session token. The token itself is only in the cookie.
  tokenHash: text().notNull().unique(),
  adminId: uuid()
    .notNull()
    .references(() => platformAdmins.id, { onDelete: 'cascade' }),
  expiresAt: timestamp({ withTimezone: true }).notNull(),
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
});

export const platformAuditLog = pgTable(
  'platform_audit_log',
  {
    id: uuid().primaryKey().defaultRandom(),
    adminId: uuid().references(() => platformAdmins.id),
    action: text().notNull(),
    targetTenantId: uuid().references(() => tenants.id),
    details: jsonb(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('platform_audit_log_tenant_idx').on(t.targetTenantId)],
);

/** One price of a plan. Not shown to clients; nothing charges it yet. */
export type PlanPrice = {
  /** ISO 4217, e.g. "SAR". */
  currency: string;
  /** In the currency's smallest unit, so that no amount is a fraction. */
  amountMinor: number;
  term: 'monthly' | 'yearly';
  basis: 'flat' | 'per_user' | 'per_site';
};

// A plan Trustline offers: a named bundle of modules, limits and extras.
// Trustline's own data, not a client's: the admin portal writes it, and the
// application role may read only what entitlements are made of (see the
// grants migration), never prices. Retired, never deleted.
export const plans = pgTable('plans', {
  id: uuid().primaryKey().defaultRandom(),
  // Lowercase, fixed once created.
  code: text().notNull().unique(),
  // In every language the product has: any client may be shown it.
  name: jsonb().$type<Localized>().notNull(),
  description: jsonb().$type<Localized>(),
  // Codes from MODULES in subscriptions/modules.ts. Core is never listed.
  modules: text()
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  // Every key of LIMITS, null meaning no limit.
  limits: jsonb().$type<Limits>().notNull(),
  // Every key of EXTRAS.
  extras: jsonb().$type<Extras>().notNull(),
  prices: jsonb()
    .$type<PlanPrice[]>()
    .notNull()
    .default(sql`'[]'::jsonb`),
  // The monthly AI allowance per feature (ai/features.ts): drafts,
  // suggestions, assistant messages. Every feature said; null is no limit,
  // zero is not included. A client's own override is in ai_client_settings.
  aiAllowances: jsonb()
    .$type<AiAllowances>()
    .notNull()
    .default(sql.raw(`'${JSON.stringify(NO_AI_ALLOWANCES)}'::jsonb`)),
  // A retired plan keeps its clients and can be given to no other.
  active: boolean().notNull().default(true),
  // Order in the admin portal, smallest first.
  position: integer().notNull().default(0),
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
});

export const subscriptionStatus = pgEnum(
  'subscription_status',
  SUBSCRIPTION_STATUSES,
);

// What a client is entitled to: its plan, and what was agreed for it on top.
// One per client. Tenant data under row-level security, which the
// application reads (never the note) and only the admin portal writes.
export const subscriptions = pgTable(
  'subscriptions',
  {
    tenantId: uuid()
      .primaryKey()
      .references(() => tenants.id),
    planId: uuid()
      .notNull()
      .references(() => plans.id),
    status: subscriptionStatus().notNull().default('active'),
    // Days, not moments: what a contract says.
    startsOn: date({ mode: 'string' }).notNull(),
    renewsOn: date({ mode: 'string' }),
    trialEndsOn: date({ mode: 'string' }),
    // Modules on top of the plan's.
    addOnModules: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    // Limits that differ from the plan's: a key present replaces the plan's
    // value (null: no limit), a key absent leaves it.
    limitOverrides: jsonb()
      .$type<Partial<Limits>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    // Trustline's own note. The application role cannot read it.
    note: text(),
    // Every session and one-time link issued before this moment is void.
    // Set, by the database's clock, whenever the subscription is cancelled
    // and whenever it leaves cancelled, so that making it active again
    // brings back none of what was issued before it was cancelled, nor
    // anything issued by a request that was under way when it was.
    accessResetAt: timestamp({ withTimezone: true }),
    // The contract's end, its exit window and its retention
    // (docs/specs/data-export.md, "At the end of a contract"), set by
    // Trustline's staff. None changes a status by itself. The exit window
    // is set to 90 days when the subscription is cancelled, unless staff
    // set another; the data is kept until `retain_until` (the end of the
    // exit window unless set), then deleted. The application reads the
    // three.
    endsOn: date({ mode: 'string' }),
    exitUntil: date({ mode: 'string' }),
    retainUntil: date({ mode: 'string' }),
    // The client's contract contact, set by Trustline's staff: who receives
    // the deletion certificate (data-export.md, "After the exit window").
    // Both or neither. The application role cannot read them.
    contractContactName: text(),
    contractContactEmail: text(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('subscriptions_plan_idx').on(t.planId),
    check(
      'subscriptions_contract_contact',
      sql`(${t.contractContactName} is null) = (${t.contractContactEmail} is null) and (${t.contractContactEmail} is null or (length(${t.contractContactEmail}) between 3 and 254 and length(${t.contractContactName}) between 1 and 200))`,
    ),
    check('subscriptions_retain_after_exit', sql`${t.retainUntil} is null or ${t.exitUntil} is null or ${t.retainUntil} >= ${t.exitUntil}`),
    tenantIsolation(),
    pgPolicy('subscriptions_platform', {
      as: 'permissive',
      for: 'all',
      to: platformRole,
      using: sql`true`,
      withCheck: sql`true`,
    }),
  ],
);

/**
 * The day each module was first switched on for a client: when it first
 * became one of the modules its subscription gives, by whatever change
 * (its plan, an add-on, a plan given the module, the subscription leaving
 * cancelled). Written by the database itself (trigger
 * `record_module_starts`, migration 0049) and never changed: switched off
 * and on again, a module keeps its first day. The policies module reads it
 * for the import window (security review 7, finding 2).
 */
export const moduleStarts = pgTable(
  'module_starts',
  {
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    module: text().notNull(),
    // On the client's calendar.
    startedOn: date({ mode: 'string' }).notNull(),
    startedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'module_starts_pkey', columns: [t.tenantId, t.module] }),
    check('module_starts_module', sql`${t.module} ~ '^[a-z_]{1,40}$'`),
    tenantIsolation(),
    pgPolicy('module_starts_platform', {
      as: 'permissive',
      for: 'select',
      to: platformRole,
      using: sql`true`,
    }),
  ],
);

/**
 * When a client's window to import its existing documents closes, where
 * Trustline's staff have set it (reopened or closed it, with a reason). No
 * row: 90 days after the policies module was first switched on
 * (policies/import-window.ts). Written by the admin portal only.
 */
export const policyImportWindows = pgTable(
  'policy_import_windows',
  {
    tenantId: uuid()
      .primaryKey()
      .references(() => tenants.id),
    // The last day imports are accepted, on the client's calendar.
    closesOn: date({ mode: 'string' }).notNull(),
    reason: text().notNull(),
    setBy: uuid()
      .notNull()
      .references(() => platformAdmins.id),
    setAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check(
      'policy_import_windows_reason',
      sql`length(${t.reason}) between 1 and 500`,
    ),
    tenantIsolation(),
    pgPolicy('policy_import_windows_platform', {
      as: 'permissive',
      for: 'all',
      to: platformRole,
      using: sql`true`,
      withCheck: sql`true`,
    }),
  ],
);

// Reports and measures over time (docs/specs/reports-and-measures.md).

export const measureStatus = pgEnum('measure_status', ['provisional', 'final']);
export const measureMethod = pgEnum('measure_method', ['snapshot', 'reconstructed', 'corrected']);

/**
 * One measure's figure for one month, for the organization (`org_unit_id`
 * null) or one unit and everything beneath it. Never changed nor deleted
 * (SELECT and INSERT only, and a trigger: migration 0066): a correction, and
 * a provisional figure becoming final, are new revisions.
 */
export const measureSnapshots = pgTable(
  'measure_snapshots',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    // The first day of the month, on the client's calendar.
    month: date({ mode: 'string' }).notNull(),
    // Its code (reports/measures.ts).
    measure: text().notNull(),
    orgUnitId: uuid(),
    // Which unit a record counts for: where it happened, its owner, the
    // person's own unit.
    unitBasis: text().notNull(),
    // The unit's path, from the top, when the figure was taken.
    unitPath: uuid().array(),
    value: numeric({ mode: 'number' }),
    numerator: integer(),
    denominator: integer(),
    details: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    target: numeric({ mode: 'number' }),
    // `business` (the default in code), `client` (its own), `baseline`
    // (the client's figure from before Trustline), `first_months` (the
    // first three months in Trustline), or null.
    targetSource: text(),
    status: measureStatus().notNull(),
    method: measureMethod().notNull(),
    revision: integer().notNull(),
    // Why a correction was asked for, and by whom. Null for the check.
    reason: text(),
    requestedBy: uuid(),
    // The month's first moment on its clock when taken (null on rows taken
    // before migration 0070): a correction works the month out again on
    // the same boundaries (security review 16, M1).
    startsAt: timestamp({ withTimezone: true }),
    // The end of the month: the first moment of the next, on its clock.
    asAt: timestamp({ withTimezone: true }).notNull(),
    // Set by the database for the application (migration 0071).
    takenAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    definitionVersion: integer().notNull(),
  },
  (t) => [
    uniqueIndex('measure_snapshots_once').on(
      t.tenantId,
      t.month,
      t.measure,
      sql`coalesce(${t.orgUnitId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
      t.unitBasis,
      t.revision,
    ),
    index('measure_snapshots_series_idx').on(t.tenantId, t.measure, t.orgUnitId, t.month),
    foreignKey({
      name: 'measure_snapshots_unit_fk',
      columns: [t.tenantId, t.orgUnitId],
      foreignColumns: [orgUnits.tenantId, orgUnits.id],
    }),
    check('measure_snapshots_measure_code', sql`${t.measure} ~ '^[a-z_]+\\.[a-z_]+$'`),
    check('measure_snapshots_month_first', sql`extract(day from ${t.month}) = 1`),
    check('measure_snapshots_revision', sql`${t.revision} >= 1`),
    check(
      'measure_snapshots_correction_said',
      sql`(${t.method} = 'corrected') = (${t.reason} is not null)`,
    ),
    check(
      'measure_snapshots_correction_requested',
      sql`(${t.method} = 'corrected') = (${t.requestedBy} is not null)`,
    ),
    foreignKey({
      name: 'measure_snapshots_requested_by_fk',
      columns: [t.tenantId, t.requestedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    tenantIsolation(),
  ],
);

/**
 * A client's own targets and reporting baseline (decisions 1 and 2): one
 * row once it changed something. Targets by measure code; the baseline is
 * its monthly average of reports before Trustline, with where it comes
 * from.
 */
export const reportSettings = pgTable(
  'report_settings',
  {
    tenantId: uuid()
      .primaryKey()
      .references(() => tenants.id),
    targets: jsonb().$type<Record<string, number>>().notNull().default({}),
    baselineMonthlyAverage: numeric({ mode: 'number' }),
    baselineNote: jsonb().$type<Localized>(),
    revision: integer().notNull().default(1),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid(),
  },
  (t) => [
    foreignKey({
      name: 'report_settings_updated_by_fk',
      columns: [t.tenantId, t.updatedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    tenantIsolation(),
  ],
);

/** How sending a deletion certificate last went: sent, kept (no mail service; sent by hand), or failed (the error's code). */
export type CertificateDelivery = { status: 'sent' | 'kept' | 'failed'; at: string; attempts: number; code: string | null };

export const reportPackStatus = pgEnum('report_pack_status', [
  // Being prepared: its figures refreshed on demand, its commentary written.
  'draft',
  // Its content fixed and hashed, waiting for the committee chair's signature.
  'awaiting_signature',
  // Signed by the chair: frozen, and readable to everyone holding
  // `reports.view` over its scope.
  'issued',
]);

/**
 * A committee pack (docs/specs/reports-and-measures.md, "Committee packs"):
 * a report for one month and one scope (the organization, or a unit and
 * what lies beneath it), with commentary per section in the client's
 * languages. Its content is fixed and hashed when it goes to the
 * committee's chair, and issued by the chair's signature; issued, nothing of
 * it changes (a trigger, migration).
 */
export const reportPacks = pgTable(
  'report_packs',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    // `RPT-2026-00001`, from `reference_counters`.
    number: text().notNull(),
    kind: text().notNull().default('monthly_quality'),
    // The first day of the month it reports on.
    month: date({ mode: 'string' }).notNull(),
    orgUnitId: uuid(),
    status: reportPackStatus().notNull().default('draft'),
    // The figures, by section, as last refreshed; fixed when sent to the chair.
    content: jsonb().$type<Record<string, unknown>>().notNull(),
    // When the figures were taken.
    asAt: timestamp({ withTimezone: true }).notNull(),
    // Per section, in the client's languages.
    commentary: jsonb().$type<Record<string, Localized>>().notNull().default({}),
    // SHA-256 of the canonical JSON of what the chair signs, with
    // `content_salt`: a random secret of the pack's, set when it is sent and
    // never returned or printed, so that no reader can work a hidden cell
    // out by trying values against the fingerprint (security review 24, H1).
    contentHash: text(),
    contentSalt: text(),
    // Who drafted it; null for a draft Trustline made after the month's
    // snapshot, with every section the client's modules have.
    preparedBy: uuid(),
    submittedBy: uuid(),
    submittedAt: timestamp({ withTimezone: true }),
    // The committee it is presented to, and the day of the meeting (quality
    // review 4, P1): named when it is sent for signature. The chair holds
    // the committee's chair role.
    committeeId: uuid(),
    meetingOn: date({ mode: 'string' }),
    // The committee chair, named when it is sent for signature.
    chairId: uuid(),
    issuedAt: timestamp({ withTimezone: true }),
    signatureId: uuid(),
    revision: integer().notNull().default(1),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('report_packs_tenant_id_id_key').on(t.tenantId, t.id),
    uniqueIndex('report_packs_number_key').on(t.tenantId, t.number),
    index('report_packs_month_idx').on(t.tenantId, t.month),
    // One pack in preparation per month and scope (security review 24, L2).
    uniqueIndex('report_packs_one_in_preparation')
      .on(t.tenantId, t.month, sql`coalesce(${t.orgUnitId}, '00000000-0000-0000-0000-000000000000'::uuid)`)
      .where(sql`${t.status} <> 'issued'`),
    foreignKey({ name: 'report_packs_unit_fk', columns: [t.tenantId, t.orgUnitId], foreignColumns: [orgUnits.tenantId, orgUnits.id] }),
    foreignKey({ name: 'report_packs_prepared_by_fk', columns: [t.tenantId, t.preparedBy], foreignColumns: [users.tenantId, users.id] }),
    foreignKey({ name: 'report_packs_submitted_by_fk', columns: [t.tenantId, t.submittedBy], foreignColumns: [users.tenantId, users.id] }),
    foreignKey({ name: 'report_packs_chair_fk', columns: [t.tenantId, t.chairId], foreignColumns: [users.tenantId, users.id] }),
    foreignKey({ name: 'report_packs_committee_fk', columns: [t.tenantId, t.committeeId], foreignColumns: [committees.tenantId, committees.id] }),
    foreignKey({ name: 'report_packs_signature_fk', columns: [t.tenantId, t.signatureId], foreignColumns: [signatures.tenantId, signatures.id] }),
    check('report_packs_kind', sql`${t.kind} in ('monthly_quality')`),
    check('report_packs_month_first', sql`extract(day from ${t.month}) = 1`),
    check('report_packs_hash_shape', sql`${t.contentHash} is null or ${t.contentHash} ~ '^[0-9a-f]{64}$'`),
    // Sent for signature: hashed, with its chair, who is not the one who sent it.
    check(
      'report_packs_sent',
      sql`${t.status} = 'draft' or (${t.contentHash} is not null and ${t.chairId} is not null and ${t.submittedBy} is not null and ${t.submittedAt} is not null and ${t.chairId} <> ${t.submittedBy})`,
    ),
    check('report_packs_issued', sql`${t.status} <> 'issued' or (${t.issuedAt} is not null and ${t.signatureId} is not null)`),
    tenantIsolation(),
  ],
);

/** A contract contact's written request, as Trustline's staff record it. */
export type WrittenRequest = { receivedOn: string; from: string; reference: string; note: string | null };

export const dataExportReason = pgEnum('data_export_reason', ['contract_end', 'on_request']);
export const dataExportStatus = pgEnum('data_export_status', [
  // Asked for, waiting for a second holder of `data.export`.
  'requested',
  // Approved, waiting for the worker.
  'approved',
  'refused',
  // Not approved within 7 days.
  'lapsed',
  // Cancelled by the person who asked, before it was made.
  'cancelled',
  // Being made by the worker.
  'making',
  // Made, and downloadable until `expires_at` or the last download.
  'ready',
  // Could not be made after the retries.
  'failed',
  // Its file deleted: past `expires_at`, or downloaded the most times.
  'expired',
]);

/**
 * A full export of a client's data (docs/specs/data-export.md): asked for
 * by one holder of `data.export`, approved by another, made by the export
 * worker from one moment of the data, and kept, encrypted, until
 * downloaded at most 5 times within 7 days. The record stays when its file
 * is gone. At most one is asked for or in the making per client at a time
 * (`data_exports_one_open`).
 */
export const dataExports = pgTable(
  'data_exports',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    reason: dataExportReason().notNull(),
    note: text(),
    // The CSV files' language and the README's first one: one of the client's.
    locale: text().notNull(),
    // PDFs follow once the shared renderer exists (business decision): kept
    // as asked, and said in the archive.
    includePdfs: boolean().notNull().default(false),
    status: dataExportStatus().notNull().default('requested'),
    requestedBy: uuid().notNull(),
    requestedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    // Seven days after the request, unless approved before.
    lapsesAt: timestamp({ withTimezone: true }).notNull(),
    approvedBy: uuid(),
    approvedAt: timestamp({ withTimezone: true }),
    // Trustline's approval, for a client with one holder of `data.export`
    // (decision 3): which staff member recorded it, when, and the contract
    // contact's written request it was made on. It releases nothing to
    // Trustline. Written only by `data_export_second_approval()`.
    trustlineApprovedBy: uuid().references(() => platformAdmins.id),
    trustlineApprovedAt: timestamp({ withTimezone: true }),
    writtenRequest: jsonb().$type<WrittenRequest>(),
    refusedBy: uuid(),
    refusedAt: timestamp({ withTimezone: true }),
    refusedReason: text(),
    cancelledAt: timestamp({ withTimezone: true }),
    // The worker: its claim, the phase it is in, and its tries.
    claimedAt: timestamp({ withTimezone: true }),
    phase: text(),
    attempts: integer().notNull().default(0),
    // The kind of the last failure, never its message.
    errorKind: text(),
    // The moment of the data the archive holds.
    snapshotAt: timestamp({ withTimezone: true }),
    // Rows of each table in the archive.
    counts: jsonb().$type<Record<string, number>>(),
    sizeBytes: bigint({ mode: 'number' }),
    archiveSha256: text(),
    manifestSha256: text(),
    // Where the encrypted archive is kept, and its own key, wrapped by the
    // storage key (exports/storage.ts). Never shown.
    storageKey: text(),
    wrappedKey: text(),
    readyAt: timestamp({ withTimezone: true }),
    expiresAt: timestamp({ withTimezone: true }),
    expiredAt: timestamp({ withTimezone: true }),
    downloads: integer().notNull().default(0),
    lastDownloadedAt: timestamp({ withTimezone: true }),
    // Raised by every change, for stale-save protection (409 `stale_export`).
    revision: integer().notNull().default(1),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('data_exports_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'data_exports_requested_by_fk',
      columns: [t.tenantId, t.requestedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'data_exports_approved_by_fk',
      columns: [t.tenantId, t.approvedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'data_exports_refused_by_fk',
      columns: [t.tenantId, t.refusedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    // One asked for or in the making per client (409 `export_in_progress`).
    uniqueIndex('data_exports_one_open')
      .on(t.tenantId)
      .where(sql`${t.status} in ('requested', 'approved', 'making')`),
    index('data_exports_tenant_idx').on(t.tenantId, t.requestedAt),
    // The worker's queue, client by client.
    index('data_exports_status_idx').on(t.tenantId, t.status),
    check('data_exports_not_self_approved', sql`${t.approvedBy} is null or ${t.approvedBy} <> ${t.requestedBy}`),
    check('data_exports_not_self_refused', sql`${t.refusedBy} is null or ${t.refusedBy} <> ${t.requestedBy}`),
    check(
      'data_exports_one_approval',
      sql`(${t.trustlineApprovedBy} is null or ${t.approvedBy} is null) and ((${t.trustlineApprovedBy} is null) = (${t.writtenRequest} is null))`,
    ),
    // Trustline's staff see an export's status, never who asked (names are
    // the client's): the columns granted in a migration.
    pgPolicy('data_exports_platform_read', {
      as: 'permissive',
      for: 'select',
      to: platformRole,
      using: sql`true`,
    }),
    check('data_exports_downloads', sql`${t.downloads} between 0 and 5`),
    check('data_exports_note', sql`${t.note} is null or length(${t.note}) <= 1000`),
    tenantIsolation(),
  ],
);

// ---------------------------------------------------------------------------
// AI (docs/specs/ai-providers-and-allowances.md). The connections and the
// platform's own settings are Trustline's data; a client's settings, the
// features it is offered, its requests and its usage notices are tenant data
// under row-level security. No table here holds a credential or the text of
// a request: a connection names the environment variable its credential is
// in, and a request is recorded by its size, cost and outcome only.
// ---------------------------------------------------------------------------

export const aiProviderKind = pgEnum('ai_provider_kind', AI_PROVIDER_KINDS);
export const aiInferenceType = pgEnum('ai_inference_type', INFERENCE_TYPES);
export const aiFeature = pgEnum('ai_feature', AI_FEATURES);
export const aiRequestOutcome = pgEnum('ai_request_outcome', [
  // Admitted and sent; its cost is the most it can be until it ends.
  'pending',
  'succeeded',
  // The provider failed or timed out, twice if the first was worth a retry.
  'failed',
  // Not sent: the allowance or a spending limit was reached.
  'refused',
]);

/**
 * A model a connection offers, by the provider's own id for it (Bedrock's
 * differ from Anthropic's, and say where a request may go: `global.`,
 * `eu.`), with what it costs, in US dollars per million tokens, to estimate
 * each request's cost.
 */
export type AiModel = {
  id: string;
  label: string;
  inputUsdPerMTok: number;
  outputUsdPerMTok: number;
};

// A provider connection Trustline holds: which service, where it processes
// requests, the models it offers, and the name of the environment variable
// that holds its credential (never the credential). Deactivated, never
// deleted: the requests made through it keep pointing at it. Written by the
// admin portal; read by the application, which needs the variable's name.
export const aiProviderConnections = pgTable(
  'ai_provider_connections',
  {
    id: uuid().primaryKey().defaultRandom(),
    // Trustline's own name for it. Not shown to clients.
    name: text().notNull().unique(),
    kind: aiProviderKind().notNull(),
    // The provider's region code (`me-central-1`), or for the Anthropic API
    // the geography asked for (`us`), or `global`.
    region: text().notNull(),
    inferenceType: aiInferenceType().notNull(),
    models: jsonb()
      .$type<AiModel[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    // AI_CREDENTIAL_<NAME>: only such a variable may be named, so that no
    // connection can be pointed at another secret of the deployment.
    credentialEnv: text().notNull(),
    active: boolean().notNull().default(true),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check(
      'ai_provider_connections_credential_env',
      sql`${t.credentialEnv} ~ '^AI_CREDENTIAL_[A-Z0-9_]{1,50}$'`,
    ),
    check(
      'ai_provider_connections_name',
      sql`length(${t.name}) between 1 and 100`,
    ),
    check(
      'ai_provider_connections_region',
      sql`${t.region} ~ '^[a-z0-9-]{2,30}$'`,
    ),
  ],
);

// Trustline's own AI settings, one row: the spending limit over every
// client together, per calendar month in UTC. Null: no limit.
export const aiPlatformSettings = pgTable(
  'ai_platform_settings',
  {
    id: boolean().primaryKey().default(true),
    monthlySpendingLimitMicroUsd: bigint({ mode: 'number' }),
    updatedBy: uuid().references(() => platformAdmins.id),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    // Whether insights on incidents may be offered to any client
    // (docs/specs/ai-providers-and-allowances.md, "Limits of name removal"):
    // off until a recogniser of named entities is added, or the legal
    // review accepts the remaining risk in writing. On what basis, the
    // reference of the written acceptance, and who set it.
    insightsCleared: boolean().notNull().default(false),
    insightsClearedBasis: text(),
    insightsClearanceReference: text(),
    insightsClearedBy: uuid().references(() => platformAdmins.id),
    insightsClearedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    check('ai_platform_settings_one_row', sql`${t.id}`),
    check(
      'ai_platform_settings_insights_cleared',
      sql`not ${t.insightsCleared} or (${t.insightsClearedBasis} in ('legal_review', 'entity_recognition') and length(${t.insightsClearanceReference}) between 1 and 500 and ${t.insightsClearedBy} is not null and ${t.insightsClearedAt} is not null)`,
    ),
    check(
      'ai_platform_settings_spending_limit',
      sql`${t.monthlySpendingLimitMicroUsd} is null or ${t.monthlySpendingLimitMicroUsd} >= 0`,
    ),
  ],
);

// How a client is offered AI, set by Trustline's staff, and its own switch.
// No row: AI is not offered. The admin portal writes every column; the
// application reads them and writes the client's switch alone (its grants).
export const aiClientSettings = pgTable(
  'ai_client_settings',
  {
    tenantId: uuid()
      .primaryKey()
      .references(() => tenants.id),
    // Whether Trustline offers the client AI at all.
    offered: boolean().notNull().default(false),
    // Allowances that differ from the plan's: a feature present replaces
    // the plan's (null: no limit), a feature absent leaves it.
    allowanceOverrides: jsonb()
      .$type<Partial<AiAllowances>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    // Whether the medical option may be offered. It still needs the
    // client's signed agreement (ai_agreements, a later step).
    medicalOptionAllowed: boolean().notNull().default(false),
    // The most the client's requests may cost in one of its months. Null:
    // no limit of the client's own (the platform's still applies).
    monthlySpendingLimitMicroUsd: bigint({ mode: 'number' }),
    // The client's own switch: off until it switches AI on.
    clientEnabled: boolean().notNull().default(false),
    clientSwitchedBy: uuid(),
    clientSwitchedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'ai_client_settings_switched_by_fk',
      columns: [t.tenantId, t.clientSwitchedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    check(
      'ai_client_settings_spending_limit',
      sql`${t.monthlySpendingLimitMicroUsd} is null or ${t.monthlySpendingLimitMicroUsd} >= 0`,
    ),
    tenantIsolation(),
    pgPolicy('ai_client_settings_platform', {
      as: 'permissive',
      for: 'all',
      to: platformRole,
      using: sql`true`,
      withCheck: sql`true`,
    }),
  ],
);

// Which connection and model serve each feature offered to a client. No
// row for a feature: not offered. Written by the admin portal only.
export const aiClientFeatures = pgTable(
  'ai_client_features',
  {
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    feature: aiFeature().notNull(),
    connectionId: uuid()
      .notNull()
      .references(() => aiProviderConnections.id),
    // One of the connection's models.
    model: text().notNull(),
    // For quick answers, where the feature asks for one. Null: `model`.
    quickModel: text(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'ai_client_features_pkey', columns: [t.tenantId, t.feature] }),
    index('ai_client_features_connection_idx').on(t.connectionId),
    tenantIsolation(),
    pgPolicy('ai_client_features_platform', {
      as: 'permissive',
      for: 'all',
      to: platformRole,
      using: sql`true`,
      withCheck: sql`true`,
    }),
  ],
);

// Every AI request of a client: who, which feature, which connection and
// model, its size, its estimated cost and its outcome. Never its text. The
// application adds a row when it admits a request and finishes it when the
// provider answers; it can neither delete one nor change what it was. The
// admin portal reads them, for usage and cost.
export const aiRequests = pgTable(
  'ai_requests',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    feature: aiFeature().notNull(),
    connectionId: uuid()
      .notNull()
      .references(() => aiProviderConnections.id),
    model: text().notNull(),
    // Who asked. Null for what runs without a person (a scheduled check).
    userId: uuid(),
    // The client's month (its time zone) the request falls in: `YYYY-MM`.
    month: text().notNull(),
    // What it is counted under: the draft it belongs to (`unit_key`, the
    // draft's own id, never anything written in it), and whether this
    // request opened one counted unit of the allowance (a draft, a
    // suggestion, an assistant message).
    unitKey: uuid(),
    counted: boolean().notNull(),
    outcome: aiRequestOutcome().notNull(),
    // Why it failed (the kind of provider failure) or was refused
    // (`allowance_reached`, `spending_limit`). Never a provider's message.
    reason: text(),
    attempts: integer().notNull().default(0),
    inputTokens: integer().notNull().default(0),
    outputTokens: integer().notNull().default(0),
    // In millionths of a US dollar. While pending, the most it can cost.
    costMicroUsd: bigint({ mode: 'number' }).notNull().default(0),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    // For the composite keys that point here (drafting): a request of the same client only.
    unique('ai_requests_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'ai_requests_user_fk',
      columns: [t.tenantId, t.userId],
      foreignColumns: [users.tenantId, users.id],
    }),
    index('ai_requests_month_idx').on(t.tenantId, t.month, t.feature),
    index('ai_requests_unit_idx')
      .on(t.tenantId, t.unitKey, t.month)
      .where(sql`${t.unitKey} is not null`),
    index('ai_requests_created_idx').on(t.createdAt),
    check('ai_requests_month', sql`${t.month} ~ '^[0-9]{4}-[0-9]{2}$'`),
    check(
      'ai_requests_sizes',
      sql`${t.inputTokens} >= 0 and ${t.outputTokens} >= 0 and ${t.costMicroUsd} >= 0 and ${t.attempts} between 0 and 2`,
    ),
    tenantIsolation(),
    pgPolicy('ai_requests_platform_read', {
      as: 'permissive',
      for: 'select',
      to: platformRole,
      using: sql`true`,
    }),
  ],
);

export const aiUsageNoticeLevel = pgEnum('ai_usage_notice_level', [
  'warning',
  'reached',
]);

// That a client's administrators were told a feature's allowance is 80%
// used, or all used, in a month: so that each is said once a month.
export const aiUsageNotices = pgTable(
  'ai_usage_notices',
  {
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    month: text().notNull(),
    feature: aiFeature().notNull(),
    level: aiUsageNoticeLevel().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({
      name: 'ai_usage_notices_pkey',
      columns: [t.tenantId, t.month, t.feature, t.level],
    }),
    tenantIsolation(),
  ],
);

// ---------------------------------------------------------------------------
// AI drafting of policies and procedures (docs/specs/ai-policy-drafting.md).
// The client profile and the document design are the standing context of
// every draft, and useful without AI. A drafting session is the
// conversation behind one draft: the person's request, the assistant's
// questions and the answers, and every version of the draft. All tenant
// data under row-level security.
// ---------------------------------------------------------------------------

/**
 * The client's profile: facts about the organization, never about a
 * person. Every value a client writes is per language (`Localized`); the
 * shape is ProfileInput in drafting/profile-input.ts. Its structure is the
 * organization tree already in Trustline; its languages and numbering are
 * the client's settings and document types.
 */
export type OrganizationProfile = Record<string, unknown>;

export const organizationProfiles = pgTable(
  'organization_profiles',
  {
    tenantId: uuid()
      .primaryKey()
      .references(() => tenants.id),
    profile: jsonb().$type<OrganizationProfile>().notNull(),
    // Bumped by every change: a change made on an out-of-date screen is
    // refused.
    revision: integer().notNull().default(1),
    updatedBy: uuid().notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'organization_profiles_updated_by_fk',
      columns: [t.tenantId, t.updatedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    tenantIsolation(),
  ],
);

/**
 * A client's document design: the template rules, the writing rules and
 * guidance per section. One for the whole organization (no document type),
 * and optionally one per document type. Versioned: every change is a new
 * row and none is changed, so that a draft keeps the design it was written
 * in.
 */
export const documentDesigns = pgTable(
  'document_designs',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    // Null: the organization's design, for every type without its own.
    documentTypeId: uuid(),
    version: integer().notNull(),
    template: jsonb().$type<Record<string, unknown>>().notNull(),
    writing: jsonb().$type<Record<string, unknown>>().notNull(),
    sectionGuidance: jsonb().$type<Record<string, Localized>>().notNull(),
    createdBy: uuid().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('document_designs_tenant_id_id_key').on(t.tenantId, t.id),
    uniqueIndex('document_designs_version_key')
      .on(t.tenantId, sql`coalesce(${t.documentTypeId}, '00000000-0000-0000-0000-000000000000'::uuid)`, t.version),
    foreignKey({
      name: 'document_designs_type_fk',
      columns: [t.tenantId, t.documentTypeId],
      foreignColumns: [documentTypes.tenantId, documentTypes.id],
    }),
    foreignKey({
      name: 'document_designs_created_by_fk',
      columns: [t.tenantId, t.createdBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    check('document_designs_version', sql`${t.version} >= 1`),
    tenantIsolation(),
  ],
);

export const draftingStatus = pgEnum('drafting_status', [
  // The assistant has asked questions, or is about to.
  'asking',
  // It has what it needs: the draft can be written.
  'ready',
  // A draft exists; it can be revised, edited or handed over.
  'drafted',
  // It became a document of the policies module. Kept with it.
  'handed_over',
  // Given up by the person. Removed by the next daily check.
  'discarded',
]);

export const draftingMessageKind = pgEnum('drafting_message_kind', [
  'questions',
  'answers',
  'revision_request',
]);

export const draftingAuthor = pgEnum('drafting_author', ['assistant', 'person']);

/**
 * One drafting conversation: whose it is, for which type of document, in
 * which language, and what was asked in the person's own words. Kept with
 * the document once handed over; otherwise removed 90 days after its last
 * activity, or at the next daily check once discarded
 * (drafting/retention.ts).
 */
export const draftingSessions = pgTable(
  'drafting_sessions',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    createdBy: uuid().notNull(),
    documentTypeId: uuid().notNull(),
    locale: text().notNull(),
    request: text().notNull(),
    status: draftingStatus().notNull().default('asking'),
    // Rounds of questions asked so far.
    rounds: integer().notNull().default(0),
    // The design the draft is written in.
    designId: uuid(),
    documentId: uuid(),
    handedOverVersion: integer(),
    revision: integer().notNull().default(1),
    lastActivityAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('drafting_sessions_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'drafting_sessions_created_by_fk',
      columns: [t.tenantId, t.createdBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'drafting_sessions_type_fk',
      columns: [t.tenantId, t.documentTypeId],
      foreignColumns: [documentTypes.tenantId, documentTypes.id],
    }),
    foreignKey({
      name: 'drafting_sessions_design_fk',
      columns: [t.tenantId, t.designId],
      foreignColumns: [documentDesigns.tenantId, documentDesigns.id],
    }),
    foreignKey({
      name: 'drafting_sessions_document_fk',
      columns: [t.tenantId, t.documentId],
      foreignColumns: [documents.tenantId, documents.id],
    }),
    index('drafting_sessions_owner_idx').on(t.tenantId, t.createdBy, t.status),
    index('drafting_sessions_activity_idx').on(t.lastActivityAt),
    check('drafting_sessions_request', sql`length(${t.request}) between 1 and 4000`),
    check(
      'drafting_sessions_handed_over',
      sql`(${t.status} = 'handed_over') = (${t.documentId} is not null)`,
    ),
    tenantIsolation(),
    // A conversation behind a document is part of its history: never
    // removed, whatever the application asks.
    pgPolicy('drafting_sessions_keep_handed_over', {
      as: 'restrictive',
      for: 'delete',
      to: appRole,
      using: sql`${t.status} <> 'handed_over'`,
    }),
  ],
);

/** A turn of a conversation: questions asked, answers given, a change asked for. */
export const draftingMessages = pgTable(
  'drafting_messages',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    sessionId: uuid().notNull(),
    seq: integer().notNull(),
    kind: draftingMessageKind().notNull(),
    body: jsonb().$type<Record<string, unknown>>().notNull(),
    // The AI request that produced it (ai_requests), for an assistant's turn.
    aiRequestId: uuid(),
    // Who wrote it, for a person's turn.
    createdBy: uuid(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('drafting_messages_seq_key').on(t.tenantId, t.sessionId, t.seq),
    foreignKey({
      name: 'drafting_messages_session_fk',
      columns: [t.tenantId, t.sessionId],
      foreignColumns: [draftingSessions.tenantId, draftingSessions.id],
    }).onDelete('cascade'),
    // Of the same client only (security review 18, L2).
    foreignKey({
      name: 'drafting_messages_created_by_fk',
      columns: [t.tenantId, t.createdBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'drafting_messages_ai_request_fk',
      columns: [t.tenantId, t.aiRequestId],
      foreignColumns: [aiRequests.tenantId, aiRequests.id],
    }),
    tenantIsolation(),
  ],
);

/**
 * A version of the draft. Every request for a change, and every edit by
 * hand, is a new version: none is ever overwritten.
 */
export const draftingVersions = pgTable(
  'drafting_versions',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    sessionId: uuid().notNull(),
    number: integer().notNull(),
    author: draftingAuthor().notNull(),
    // As a document version's: per language, per section key.
    content: jsonb().$type<DocumentContent>().notNull(),
    // The title the assistant proposes, in the draft's language.
    title: jsonb().$type<Localized>().notNull(),
    // Marked in the text too; listed here for the screens.
    gaps: jsonb().$type<{ section: string; text: string }[]>().notNull(),
    assumptions: jsonb().$type<{ section: string; text: string }[]>().notNull(),
    // The existing documents it drew on.
    sources: jsonb().$type<{ documentId: string; number: string; title: Localized }[]>().notNull(),
    model: text(),
    aiRequestId: uuid(),
    createdBy: uuid().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('drafting_versions_number_key').on(t.tenantId, t.sessionId, t.number),
    foreignKey({
      name: 'drafting_versions_session_fk',
      columns: [t.tenantId, t.sessionId],
      foreignColumns: [draftingSessions.tenantId, draftingSessions.id],
    }).onDelete('cascade'),
    // Of the same client only (security review 18, L2).
    foreignKey({
      name: 'drafting_versions_created_by_fk',
      columns: [t.tenantId, t.createdBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'drafting_versions_ai_request_fk',
      columns: [t.tenantId, t.aiRequestId],
      foreignColumns: [aiRequests.tenantId, aiRequests.id],
    }),

    check('drafting_versions_number', sql`${t.number} >= 1`),
    tenantIsolation(),
  ],
);

export const clientDeletionStatus = pgEnum('client_deletion_status', ['requested', 'approved', 'done', 'cancelled']);

/**
 * Deleting a client's data after its contract's retention date
 * (docs/specs/data-export.md, "After the exit window"): asked for by one
 * member of Trustline's staff, approved by another, then carried out from
 * the command line (`platform:delete-client`, as the owner), which writes
 * the signed deletion certificate here. Trustline's own table, not the
 * client's: the platform role reads and writes it, the application never.
 */
export const clientDeletions = pgTable(
  'client_deletions',
  {
    id: uuid().primaryKey().defaultRandom(),
    targetTenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    status: clientDeletionStatus().notNull().default('requested'),
    requestedBy: uuid()
      .notNull()
      .references(() => platformAdmins.id),
    requestedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    reason: text().notNull(),
    // When no export was downloaded: the client's written instruction to
    // delete all the same.
    writtenInstruction: jsonb().$type<WrittenRequest>(),
    approvedBy: uuid().references(() => platformAdmins.id),
    approvedAt: timestamp({ withTimezone: true }),
    cancelledAt: timestamp({ withTimezone: true }),
    executedAt: timestamp({ withTimezone: true }),
    // The deletion certificate, its fingerprint, and Trustline's signature.
    // `certificate_text` is its exact bytes, which the fingerprint and the
    // signature are of (security review 20, M3); `certificate` is the same
    // as JSON, for reading.
    certificate: jsonb().$type<Record<string, unknown>>(),
    certificateText: text(),
    certificateSha256: text(),
    signature: jsonb().$type<{ algorithm: 'Ed25519'; keyId: string; signature: string }>(),
    // Where the certificate goes: the contract contact as it stood when the
    // client was deleted (its subscription goes with the rest), and how
    // sending it last went.
    certificateTo: jsonb().$type<{ name: string; email: string }>(),
    certificateDelivery: jsonb().$type<CertificateDelivery>(),
  },
  (t) => [
    uniqueIndex('client_deletions_one_open')
      .on(t.targetTenantId)
      .where(sql`${t.status} in ('requested', 'approved')`),
    check('client_deletions_two_people', sql`${t.approvedBy} is null or ${t.approvedBy} <> ${t.requestedBy}`),
    check('client_deletions_reason', sql`length(${t.reason}) between 1 and 1000`),
  ],
);


// Risk management (docs/specs/risk-management.md), steps 1 and 2: the
// organization's risk criteria (the matrix, its bands, impact domains,
// categories with appetite and tolerance, committees) and the register
// (risks, their ratings, controls and timeline). Every table is tenant data
// under row-level security, every pointer to another row is a composite
// foreign key with the tenant, and nothing a client writes is deleted: a
// category, a committee or a control is switched off, a matrix retired.
// The grants, and the rules the schema cannot say (what a matrix keeps
// fixed once it leaves draft, what only rises), are in the custom
// migration that follows the generated one.

/** The four bands, in rising order: Postgres compares enums so too. */
export const riskBand = pgEnum('risk_band', ['low', 'medium', 'high', 'extreme']);
export const riskAxis = pgEnum('risk_axis', ['likelihood', 'impact']);
export const riskMatrixStatus = pgEnum('risk_matrix_status', [
  'draft',
  'in_use',
  'retired',
]);
export const riskAppetite = pgEnum('risk_appetite', [
  'averse',
  'minimal',
  'cautious',
  'open',
  'eager',
]);
export const riskStatus = pgEnum('risk_status', [
  // Raised, waiting for a manager to take it onto the register.
  'proposed',
  'open',
  'closed',
  // A proposal not taken onto the register, with a reason.
  'rejected',
]);
export const riskSource = pgEnum('risk_source', [
  'manual',
  'incident',
  'assessment',
  'investigation',
  'ai_suggestion',
]);
// Why a risk leaves the register (quality review 4, R1).
export const riskCloseBasis = pgEnum('risk_close_basis', [
  // The hazard or the activity is gone.
  'no_longer_exists',
  // Merged into another risk on the register.
  'merged',
  // Treated: its current rating is within its category's tolerance.
  'treated',
]);
export const riskTreatment = pgEnum('risk_treatment', [
  'reduce',
  'avoid',
  'share',
  'accept',
]);
export const riskRatingKind = pgEnum('risk_rating_kind', [
  'inherent',
  'current',
  'target',
]);
export const riskControlKind = pgEnum('risk_control_kind', [
  'preventive',
  'detective',
  'mitigating',
]);
export const riskControlHierarchy = pgEnum('risk_control_hierarchy', [
  'elimination',
  'substitution',
  'engineering',
  'administrative',
  'protective_equipment',
]);
export const riskControlEffectiveness = pgEnum('risk_control_effectiveness', [
  'not_assessed',
  'effective',
  'partly_effective',
  'ineffective',
]);
export const riskEventKind = pgEnum('risk_event_kind', [
  'created',
  'updated',
  'rated',
  'control_added',
  'control_updated',
  'proposal_accepted',
  'proposal_rejected',
  // A new matrix version put in use moved the risk's ratings to another
  // band, or left them on the old version because they no longer fit it.
  'rebanded',
  'reviewed',
  // Put before a committee, by hand or automatically, and taken off it.
  'escalated',
  'de_escalated',
  // Text written once (a rationale, a comment, a reason) corrected by a
  // manager: says what and by whom, never the text.
  'text_corrected',
  // Approvals (step 6).
  'acceptance_requested',
  'acceptance_step_approved',
  'acceptance_returned',
  'acceptance_withdrawn',
  'accepted',
  'acceptance_lapsed',
  'closure_requested',
  'closure_step_approved',
  'closure_returned',
  'closed',
  'reopened',
  // Links (step 7).
  'incident_linked',
  'incident_unlinked',
]);

export const riskAcceptanceStatus = pgEnum('risk_acceptance_status', [
  'in_approval',
  'accepted',
  'returned',
  'withdrawn',
  'lapsed',
]);

export const riskIncidentLinkKind = pgEnum('risk_incident_link_kind', [
  // The incident led to the risk.
  'raised',
  // The incident is evidence for an existing risk.
  'supports',
]);

export const riskReviewOutcome = pgEnum('risk_review_outcome', [
  'no_change',
  're_rated',
  'treatment_changed',
  'closure_proposed',
]);

/** A descriptor per impact level of one domain: `{ "1": { en, ar } }`. */
export type RiskDomainDescriptors = Partial<Record<string, Localized>>;

// The groups that oversee risks above a unit, by role (business decision
// 11): the active holders of `member_role_id` granted for the whole
// organization are its members. Higher `position`, higher level.
export const committees = pgTable(
  'committees',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    // Lowercase, fixed once created.
    code: text().notNull(),
    name: jsonb().$type<Localized>().notNull(),
    position: integer().notNull().default(0),
    memberRoleId: uuid(),
    chairRoleId: uuid(),
    active: boolean().notNull().default(true),
    // Quality review 6: how often it meets (none: as needed), how many
    // members make a quorum (none: no quorum), and after how many days the
    // minutes not sent, then not signed, are reminded.
    frequency: text(),
    quorum: integer(),
    minutesDueDays: integer().notNull().default(14),
    signatureDueDays: integer().notNull().default(7),
    // Raised by every change (409 `stale_committee`).
    revision: integer().notNull().default(1),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('committees_tenant_id_id_key').on(t.tenantId, t.id),
    unique('committees_tenant_id_code_key').on(t.tenantId, t.code),
    foreignKey({
      name: 'committees_member_role_fk',
      columns: [t.tenantId, t.memberRoleId],
      foreignColumns: [roles.tenantId, roles.id],
    }),
    foreignKey({
      name: 'committees_chair_role_fk',
      columns: [t.tenantId, t.chairRoleId],
      foreignColumns: [roles.tenantId, roles.id],
    }),
    check('committees_code_shape', sql`${t.code} ~ '^[a-z][a-z0-9_]{1,39}$'`),
    check('committees_frequency', sql`${t.frequency} is null or ${t.frequency} in ('monthly', 'bimonthly', 'quarterly', 'half_yearly', 'yearly')`),
    check('committees_quorum', sql`${t.quorum} is null or ${t.quorum} between 1 and 200`),
    check('committees_due_days', sql`${t.minutesDueDays} between 1 and 90 and ${t.signatureDueDays} between 1 and 90`),
    tenantIsolation(),
  ],
);

// A committee's meeting (docs/specs/committees.md): its day, the pack
// presented, and its minutes; sent to a chair with its content fixed and
// hashed, then signed, after which nothing of it changes (a trigger refuses
// it). `matters_arising` is the list of the committee's open actions as it
// stood when the minutes were sent, part of what is signed.
export const committeeMeetings = pgTable(
  'committee_meetings',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    committeeId: uuid().notNull(),
    // `CMT-2026-00004`.
    reference: text().notNull(),
    meetingOn: date({ mode: 'string' }).notNull(),
    // When it starts on that day, on the client's clock (the tenant's time
    // zone, as a training session's time is shown); null: no time given.
    startsAtTime: time(),
    place: jsonb().$type<Localized>(),
    packId: uuid(),
    // planned, draft, awaiting_signature, signed, cancelled.
    status: text().notNull().default('planned'),
    chairId: uuid(),
    contentHash: text(),
    contentSalt: text(),
    mattersArising: jsonb().$type<Record<string, unknown>[]>(),
    sentAt: timestamp({ withTimezone: true }),
    sentBy: uuid(),
    signatureId: uuid(),
    signedAt: timestamp({ withTimezone: true }),
    cancelledAt: timestamp({ withTimezone: true }),
    cancelledBy: uuid(),
    cancelledReason: text(),
    // The quorum the committee asked when the minutes were sent (quality
    // review 6, C2), part of what is signed.
    quorumRequired: integer(),
    // The last sending back: why, when, by whom (C1). Never in the audit trail.
    returnedComment: text(),
    returnedAt: timestamp({ withTimezone: true }),
    returnedBy: uuid(),
    // What the chair signed, names as they were (C3): the minutes print
    // from it, whatever changes later.
    signedContent: jsonb().$type<Record<string, unknown>>(),
    // The names as they were when the minutes were sent, which the chair
    // signs (security review 29, L3): a rename meanwhile blocks nothing.
    sentNames: jsonb().$type<{ committee: Localized; people: Record<string, Localized> }>(),
    revision: integer().notNull().default(1),
    createdBy: uuid().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('committee_meetings_tenant_id_id_key').on(t.tenantId, t.id),
    unique('committee_meetings_reference_key').on(t.tenantId, t.reference),
    foreignKey({ name: 'committee_meetings_committee_fk', columns: [t.tenantId, t.committeeId], foreignColumns: [committees.tenantId, committees.id] }),
    foreignKey({ name: 'committee_meetings_pack_fk', columns: [t.tenantId, t.packId], foreignColumns: [reportPacks.tenantId, reportPacks.id] }),
    foreignKey({ name: 'committee_meetings_chair_fk', columns: [t.tenantId, t.chairId], foreignColumns: [users.tenantId, users.id] }),
    foreignKey({ name: 'committee_meetings_sent_by_fk', columns: [t.tenantId, t.sentBy], foreignColumns: [users.tenantId, users.id] }),
    foreignKey({ name: 'committee_meetings_cancelled_by_fk', columns: [t.tenantId, t.cancelledBy], foreignColumns: [users.tenantId, users.id] }),
    foreignKey({ name: 'committee_meetings_created_by_fk', columns: [t.tenantId, t.createdBy], foreignColumns: [users.tenantId, users.id] }),
    foreignKey({ name: 'committee_meetings_returned_by_fk', columns: [t.tenantId, t.returnedBy], foreignColumns: [users.tenantId, users.id] }),
    foreignKey({ name: 'committee_meetings_signature_fk', columns: [t.tenantId, t.signatureId], foreignColumns: [signatures.tenantId, signatures.id] }),
    index('committee_meetings_committee_idx').on(t.tenantId, t.committeeId, t.meetingOn),
    check('committee_meetings_status', sql`${t.status} in ('planned', 'draft', 'awaiting_signature', 'signed', 'cancelled')`),
    check('committee_meetings_hash_shape', sql`${t.contentHash} is null or ${t.contentHash} ~ '^[0-9a-f]{64}$'`),
    check(
      'committee_meetings_sent',
      sql`(${t.status} in ('awaiting_signature', 'signed')) = (${t.contentHash} is not null and ${t.chairId} is not null and ${t.sentAt} is not null)`,
    ),
    check('committee_meetings_signed', sql`(${t.status} = 'signed') = (${t.signatureId} is not null and ${t.signedAt} is not null)`),
    check('committee_meetings_cancelled', sql`(${t.status} = 'cancelled') = (${t.cancelledAt} is not null and ${t.cancelledReason} is not null)`),
    tenantIsolation(),
  ],
);

// The day-before reminder of a meeting, claimed once per meeting and day
// (a meeting moved to another day is reminded again). Written, never changed.
export const committeeMeetingReminders = pgTable(
  'committee_meeting_reminders',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    meetingId: uuid().notNull(),
    // tomorrow; minutes_not_sent, signature_due (quality review 6, C1).
    kind: text().notNull().default('tomorrow'),
    day: date({ mode: 'string' }).notNull(),
    sentAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('committee_meeting_reminders_once_key').on(t.tenantId, t.meetingId, t.kind, t.day),
    check('committee_meeting_reminders_kind', sql`${t.kind} in ('tomorrow', 'minutes_not_sent', 'signature_due')`),
    foreignKey({ name: 'committee_meeting_reminders_meeting_fk', columns: [t.tenantId, t.meetingId], foreignColumns: [committeeMeetings.tenantId, committeeMeetings.id] }),
    tenantIsolation(),
  ],
);

// A committee that has not met in its frequency, told once per day it fell
// due (quality review 6, C5). Written, never changed.
export const committeeReminders = pgTable(
  'committee_reminders',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    committeeId: uuid().notNull(),
    kind: text().notNull(),
    day: date({ mode: 'string' }).notNull(),
    sentAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('committee_reminders_once_key').on(t.tenantId, t.committeeId, t.kind, t.day),
    foreignKey({ name: 'committee_reminders_committee_fk', columns: [t.tenantId, t.committeeId], foreignColumns: [committees.tenantId, committees.id] }),
    check('committee_reminders_kind', sql`${t.kind} in ('not_met')`),
    tenantIsolation(),
  ],
);

// Who was "in attendance" without being a member (quality review 6, C2):
// a member of staff, or someone from outside by name.
export const committeeMeetingGuests = pgTable(
  'committee_meeting_guests',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    meetingId: uuid().notNull(),
    position: integer().notNull(),
    userId: uuid(),
    name: text(),
  },
  (t) => [
    foreignKey({ name: 'committee_meeting_guests_meeting_fk', columns: [t.tenantId, t.meetingId], foreignColumns: [committeeMeetings.tenantId, committeeMeetings.id] }),
    foreignKey({ name: 'committee_meeting_guests_user_fk', columns: [t.tenantId, t.userId], foreignColumns: [users.tenantId, users.id] }),
    check('committee_meeting_guests_who', sql`(${t.userId} is null) <> (${t.name} is null)`),
    check('committee_meeting_guests_name', sql`${t.name} is null or length(${t.name}) between 1 and 200`),
    tenantIsolation(),
  ],
);

// Who attended a meeting, from its committee's members: present, or sent
// apologies.
export const committeeMeetingAttendees = pgTable(
  'committee_meeting_attendees',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    meetingId: uuid().notNull(),
    userId: uuid().notNull(),
    status: text().notNull(),
  },
  (t) => [
    unique('committee_meeting_attendees_once_key').on(t.tenantId, t.meetingId, t.userId),
    foreignKey({ name: 'committee_meeting_attendees_meeting_fk', columns: [t.tenantId, t.meetingId], foreignColumns: [committeeMeetings.tenantId, committeeMeetings.id] }),
    foreignKey({ name: 'committee_meeting_attendees_user_fk', columns: [t.tenantId, t.userId], foreignColumns: [users.tenantId, users.id] }),
    check('committee_meeting_attendees_status', sql`${t.status} in ('present', 'apologies', 'absent')`),
    tenantIsolation(),
  ],
);

// The minutes of a meeting, item by item: what it was, the discussion and
// the decision (none: noted only), each per language.
export const committeeMinuteItems = pgTable(
  'committee_minute_items',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    meetingId: uuid().notNull(),
    position: integer().notNull(),
    title: jsonb().$type<Localized>().notNull(),
    discussion: jsonb().$type<Localized>(),
    decision: jsonb().$type<Localized>(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('committee_minute_items_tenant_id_id_key').on(t.tenantId, t.id),
    unique('committee_minute_items_meeting_id_key').on(t.tenantId, t.meetingId, t.id),
    foreignKey({ name: 'committee_minute_items_meeting_fk', columns: [t.tenantId, t.meetingId], foreignColumns: [committeeMeetings.tenantId, committeeMeetings.id] }),
    index('committee_minute_items_meeting_idx').on(t.tenantId, t.meetingId, t.position),
    tenantIsolation(),
  ],
);

// The actions a decision calls for, as the minutes propose them: created by
// the actions engine when the chair signs (`action_id`; its key to `actions`
// is in the migration only, as `actions` is defined further on: security
// review 27, L2).
export const committeeProposedActions = pgTable(
  'committee_proposed_actions',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    meetingId: uuid().notNull(),
    itemId: uuid().notNull(),
    position: integer().notNull(),
    title: jsonb().$type<Localized>().notNull(),
    description: jsonb().$type<Localized>(),
    ownerId: uuid().notNull(),
    dueOn: date({ mode: 'string' }).notNull(),
    orgUnitId: uuid(),
    strength: text().notNull().default('intermediate'),
    actionId: uuid(),
  },
  (t) => [
    unique('committee_proposed_actions_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({ name: 'committee_proposed_actions_item_fk', columns: [t.tenantId, t.meetingId, t.itemId], foreignColumns: [committeeMinuteItems.tenantId, committeeMinuteItems.meetingId, committeeMinuteItems.id] }),
    foreignKey({ name: 'committee_proposed_actions_owner_fk', columns: [t.tenantId, t.ownerId], foreignColumns: [users.tenantId, users.id] }),
    foreignKey({ name: 'committee_proposed_actions_unit_fk', columns: [t.tenantId, t.orgUnitId], foreignColumns: [orgUnits.tenantId, orgUnits.id] }),
    check('committee_proposed_actions_strength', sql`${t.strength} in ('stronger', 'intermediate', 'weaker')`),
    tenantIsolation(),
  ],
);

/**
 * The organization's committees, one list (quality review 4, P1): the risk
 * module escalates to them, and a committee pack is presented to one. Named
 * `risk_committees` until migration 0099; the risk module's code still
 * calls them so.
 */
export const riskCommittees = committees;

// The organization's risk criteria, versioned. One in use at a time, at
// most one draft. Its size is fixed when it is made; what decides a band
// (the cells, the bands' intervals, escalation and signature) is fixed
// once it leaves draft. Only its wording changes after that.
export const riskMatrices = pgTable(
  'risk_matrices',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    version: integer().notNull(),
    likelihoodLevels: integer().notNull(),
    impactLevels: integer().notNull(),
    status: riskMatrixStatus().notNull().default('draft'),
    putInUseAt: timestamp({ withTimezone: true }),
    // Null for the starting matrix, put in use by the system.
    putInUseBy: uuid(),
    retiredAt: timestamp({ withTimezone: true }),
    // Null for the starting matrix.
    createdBy: uuid(),
    // Raised by every change (409 `stale_matrix`).
    revision: integer().notNull().default(1),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('risk_matrices_tenant_id_id_key').on(t.tenantId, t.id),
    unique('risk_matrices_tenant_id_version_key').on(t.tenantId, t.version),
    uniqueIndex('risk_matrices_one_in_use')
      .on(t.tenantId)
      .where(sql`${t.status} = 'in_use'`),
    uniqueIndex('risk_matrices_one_draft')
      .on(t.tenantId)
      .where(sql`${t.status} = 'draft'`),
    foreignKey({
      name: 'risk_matrices_put_in_use_by_fk',
      columns: [t.tenantId, t.putInUseBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'risk_matrices_created_by_fk',
      columns: [t.tenantId, t.createdBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    check(
      'risk_matrices_size',
      sql`${t.likelihoodLevels} between 3 and 6 and ${t.impactLevels} between 3 and 6`,
    ),
    check('risk_matrices_version', sql`${t.version} >= 1`),
    check(
      'risk_matrices_in_use_when',
      sql`${t.status} <> 'in_use' or ${t.putInUseAt} is not null`,
    ),
    tenantIsolation(),
  ],
);

// One level of one axis: its label, what it means, and for likelihood how
// often.
export const riskMatrixLevels = pgTable(
  'risk_matrix_levels',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    matrixId: uuid().notNull(),
    axis: riskAxis().notNull(),
    level: integer().notNull(),
    label: jsonb().$type<Localized>().notNull(),
    descriptor: jsonb().$type<Localized>(),
    frequency: jsonb().$type<Localized>(),
  },
  (t) => [
    unique('risk_matrix_levels_once_key').on(
      t.tenantId,
      t.matrixId,
      t.axis,
      t.level,
    ),
    foreignKey({
      name: 'risk_matrix_levels_matrix_fk',
      columns: [t.tenantId, t.matrixId],
      foreignColumns: [riskMatrices.tenantId, riskMatrices.id],
    }),
    check('risk_matrix_levels_level', sql`${t.level} between 1 and 6`),
    check(
      'risk_matrix_levels_frequency_of_likelihood',
      sql`${t.axis} = 'likelihood' or ${t.frequency} is null`,
    ),
    tenantIsolation(),
  ],
);

// What each impact level means in one domain (safety, money…). The
// assessor reads the domains that apply and takes the highest level.
// Wording: added, changed and switched off at any time.
export const riskImpactDomains = pgTable(
  'risk_impact_domains',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    matrixId: uuid().notNull(),
    name: jsonb().$type<Localized>().notNull(),
    descriptors: jsonb().$type<RiskDomainDescriptors>().notNull(),
    position: integer().notNull().default(0),
    active: boolean().notNull().default(true),
  },
  (t) => [
    unique('risk_impact_domains_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'risk_impact_domains_matrix_fk',
      columns: [t.tenantId, t.matrixId],
      foreignColumns: [riskMatrices.tenantId, riskMatrices.id],
    }),
    tenantIsolation(),
  ],
);

// The four bands of a matrix, always all four (business decision 4). The
// colour follows the code and cannot be changed, so it is not a column.
export const riskBands = pgTable(
  'risk_bands',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    matrixId: uuid().notNull(),
    code: riskBand().notNull(),
    name: jsonb().$type<Localized>().notNull(),
    reviewIntervalDays: integer().notNull(),
    escalateToCommitteeId: uuid(),
    // Whether accepting a risk in this band above its tolerance needs a
    // signed approval: always for High and Extreme.
    acceptanceNeedsSignature: boolean().notNull().default(true),
  },
  (t) => [
    unique('risk_bands_code_key').on(t.tenantId, t.matrixId, t.code),
    foreignKey({
      name: 'risk_bands_matrix_fk',
      columns: [t.tenantId, t.matrixId],
      foreignColumns: [riskMatrices.tenantId, riskMatrices.id],
    }),
    foreignKey({
      name: 'risk_bands_committee_fk',
      columns: [t.tenantId, t.escalateToCommitteeId],
      foreignColumns: [riskCommittees.tenantId, riskCommittees.id],
    }),
    check(
      'risk_bands_review_interval',
      sql`${t.reviewIntervalDays} between 1 and 730`,
    ),
    check(
      'risk_bands_signature_when_serious',
      sql`${t.acceptanceNeedsSignature} or ${t.code} in ('low', 'medium')`,
    ),
    tenantIsolation(),
  ],
);

// The band of each cell of a matrix. Every cell has one.
export const riskMatrixCells = pgTable(
  'risk_matrix_cells',
  {
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    matrixId: uuid().notNull(),
    likelihood: integer().notNull(),
    impact: integer().notNull(),
    bandCode: riskBand().notNull(),
  },
  (t) => [
    primaryKey({
      name: 'risk_matrix_cells_pkey',
      columns: [t.tenantId, t.matrixId, t.likelihood, t.impact],
    }),
    // What a rating points at: the cell with the band it gave, which the
    // database keeps fixed once the matrix has left draft.
    unique('risk_matrix_cells_with_band_key').on(
      t.tenantId,
      t.matrixId,
      t.likelihood,
      t.impact,
      t.bandCode,
    ),
    foreignKey({
      name: 'risk_matrix_cells_matrix_fk',
      columns: [t.tenantId, t.matrixId],
      foreignColumns: [riskMatrices.tenantId, riskMatrices.id],
    }),
    foreignKey({
      name: 'risk_matrix_cells_band_fk',
      columns: [t.tenantId, t.matrixId, t.bandCode],
      foreignColumns: [riskBands.tenantId, riskBands.matrixId, riskBands.code],
    }),
    check(
      'risk_matrix_cells_levels',
      sql`${t.likelihood} between 1 and 6 and ${t.impact} between 1 and 6`,
    ),
    tenantIsolation(),
  ],
);

// The client's own kinds of risk, each with its appetite and tolerance.
export const riskCategories = pgTable(
  'risk_categories',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    // Lowercase, fixed once created.
    code: text().notNull(),
    name: jsonb().$type<Localized>().notNull(),
    position: integer().notNull().default(0),
    active: boolean().notNull().default(true),
    appetite: riskAppetite().notNull().default('cautious'),
    appetiteStatement: jsonb().$type<Localized>(),
    // The highest band of current rating accepted without a decision.
    toleranceBand: riskBand().notNull().default('medium'),
    // Raised by every change (409 `stale_category`).
    revision: integer().notNull().default(1),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('risk_categories_tenant_id_id_key').on(t.tenantId, t.id),
    unique('risk_categories_tenant_id_code_key').on(t.tenantId, t.code),
    check(
      'risk_categories_code_shape',
      sql`${t.code} ~ '^[a-z][a-z0-9_]{1,39}$'`,
    ),
    tenantIsolation(),
  ],
);

// The module's settings. No row: the starting values.
export const riskSettings = pgTable(
  'risk_settings',
  {
    tenantId: uuid()
      .primaryKey()
      .references(() => tenants.id),
    // Business decision 5: optional per client, required by default.
    inherentRequired: boolean().notNull().default(true),
    // The client's risk management policy or framework, in the policies
    // module's library.
    frameworkDocumentId: uuid(),
    // For assessments (step 10): rows at or above it must reach the
    // register.
    assessmentThresholdBand: riskBand().notNull().default('high'),
    // Business decision 8: an acceptance lasts 12 months at most.
    acceptanceMaxMonths: integer().notNull().default(12),
    // Raised by every change (409 `stale_settings`).
    revision: integer().notNull().default(1),
    updatedBy: uuid(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'risk_settings_framework_document_fk',
      columns: [t.tenantId, t.frameworkDocumentId],
      foreignColumns: [documents.tenantId, documents.id],
    }),
    foreignKey({
      name: 'risk_settings_updated_by_fk',
      columns: [t.tenantId, t.updatedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    check(
      'risk_settings_acceptance_months',
      sql`${t.acceptanceMaxMonths} between 1 and 12`,
    ),
    tenantIsolation(),
  ],
);

// One risk of the register: of a unit, or of the whole organization
// (`org_unit_id` null). Never deleted. It keeps a copy of its latest rating
// of each kind, for lists, each pointing at the matrix cell it stands on
// with the band that cell gives.
export const risks = pgTable(
  'risks',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    // RSK-2026-00012, from reference_counters. Never reused.
    reference: text().notNull(),
    orgUnitId: uuid(),
    categoryId: uuid().notNull(),
    title: jsonb().$type<Localized>().notNull(),
    cause: jsonb().$type<Localized>().notNull(),
    event: jsonb().$type<Localized>().notNull(),
    consequence: jsonb().$type<Localized>().notNull(),
    ownerId: uuid().notNull(),
    status: riskStatus().notNull(),
    source: riskSource().notNull().default('manual'),
    treatment: riskTreatment(),
    // Days on the client's calendar.
    targetOn: date({ mode: 'string' }),
    inherentLikelihood: integer(),
    inherentImpact: integer(),
    inherentScore: integer(),
    inherentBand: riskBand(),
    inherentMatrixId: uuid(),
    currentLikelihood: integer(),
    currentImpact: integer(),
    currentScore: integer(),
    currentBand: riskBand(),
    currentMatrixId: uuid(),
    targetLikelihood: integer(),
    targetImpact: integer(),
    targetScore: integer(),
    targetBand: riskBand(),
    targetMatrixId: uuid(),
    nextReviewOn: date({ mode: 'string' }),
    lastReviewedOn: date({ mode: 'string' }),
    escalatedToCommitteeId: uuid(),
    escalatedAt: timestamp({ withTimezone: true }),
    // Only ever raised (the migration's rules): the highest current band it
    // has had, and whether its closure takes a second signature for it.
    highestBand: riskBand(),
    closureSignOffNeeded: boolean().notNull().default(false),
    references: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    keywords: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    rejectedBy: uuid(),
    rejectedAt: timestamp({ withTimezone: true }),
    rejectReason: text(),
    // The acceptance above tolerance in force (step 6), if any.
    acceptanceId: uuid(),
    // Closure: asked for (with its reason and the risk it is merged into),
    // then, once signed where needed, closed.
    closeReason: text(),
    // Its basis, stated by whoever asks; null for closures made before it.
    closeBasis: riskCloseBasis(),
    mergedIntoId: uuid(),
    closureRequestedBy: uuid(),
    closureRequestedAt: timestamp({ withTimezone: true }),
    closedBy: uuid(),
    closedAt: timestamp({ withTimezone: true }),
    createdBy: uuid().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    // Raised by every change to the risk or to what belongs to it; a save
    // says which it read (409 `stale_risk`).
    revision: integer().notNull().default(1),
  },
  (t) => [
    unique('risks_tenant_id_id_key').on(t.tenantId, t.id),
    unique('risks_tenant_id_reference_key').on(t.tenantId, t.reference),
    foreignKey({
      name: 'risks_org_unit_fk',
      columns: [t.tenantId, t.orgUnitId],
      foreignColumns: [orgUnits.tenantId, orgUnits.id],
    }),
    foreignKey({
      name: 'risks_category_fk',
      columns: [t.tenantId, t.categoryId],
      foreignColumns: [riskCategories.tenantId, riskCategories.id],
    }),
    foreignKey({
      name: 'risks_owner_fk',
      columns: [t.tenantId, t.ownerId],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'risks_created_by_fk',
      columns: [t.tenantId, t.createdBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'risks_rejected_by_fk',
      columns: [t.tenantId, t.rejectedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'risks_committee_fk',
      columns: [t.tenantId, t.escalatedToCommitteeId],
      foreignColumns: [riskCommittees.tenantId, riskCommittees.id],
    }),
    foreignKey({
      name: 'risks_merged_into_fk',
      columns: [t.tenantId, t.mergedIntoId],
      foreignColumns: [t.tenantId, t.id],
    }),
    foreignKey({
      name: 'risks_closure_requested_by_fk',
      columns: [t.tenantId, t.closureRequestedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'risks_closed_by_fk',
      columns: [t.tenantId, t.closedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    check(
      'risks_closed_when',
      sql`${t.status} <> 'closed' or (${t.closedAt} is not null and ${t.closeReason} is not null)`,
    ),
    check('risks_not_merged_into_itself', sql`${t.mergedIntoId} is distinct from ${t.id}`),
    check('risks_close_basis_merged', sql`${t.closeBasis} is null or (${t.closeBasis} = 'merged') = (${t.mergedIntoId} is not null)`),
    foreignKey({
      name: 'risks_inherent_cell_fk',
      columns: [
        t.tenantId,
        t.inherentMatrixId,
        t.inherentLikelihood,
        t.inherentImpact,
        t.inherentBand,
      ],
      foreignColumns: [
        riskMatrixCells.tenantId,
        riskMatrixCells.matrixId,
        riskMatrixCells.likelihood,
        riskMatrixCells.impact,
        riskMatrixCells.bandCode,
      ],
    }),
    foreignKey({
      name: 'risks_current_cell_fk',
      columns: [
        t.tenantId,
        t.currentMatrixId,
        t.currentLikelihood,
        t.currentImpact,
        t.currentBand,
      ],
      foreignColumns: [
        riskMatrixCells.tenantId,
        riskMatrixCells.matrixId,
        riskMatrixCells.likelihood,
        riskMatrixCells.impact,
        riskMatrixCells.bandCode,
      ],
    }),
    foreignKey({
      name: 'risks_target_cell_fk',
      columns: [
        t.tenantId,
        t.targetMatrixId,
        t.targetLikelihood,
        t.targetImpact,
        t.targetBand,
      ],
      foreignColumns: [
        riskMatrixCells.tenantId,
        riskMatrixCells.matrixId,
        riskMatrixCells.likelihood,
        riskMatrixCells.impact,
        riskMatrixCells.bandCode,
      ],
    }),
    // Each copy whole or absent, and its score the product of its levels.
    check(
      'risks_ratings_whole',
      sql`num_nulls(${t.inherentLikelihood}, ${t.inherentImpact}, ${t.inherentScore}, ${t.inherentBand}, ${t.inherentMatrixId}) in (0, 5) and num_nulls(${t.currentLikelihood}, ${t.currentImpact}, ${t.currentScore}, ${t.currentBand}, ${t.currentMatrixId}) in (0, 5) and num_nulls(${t.targetLikelihood}, ${t.targetImpact}, ${t.targetScore}, ${t.targetBand}, ${t.targetMatrixId}) in (0, 5)`,
    ),
    check(
      'risks_scores',
      sql`(${t.inherentScore} is null or ${t.inherentScore} = ${t.inherentLikelihood} * ${t.inherentImpact}) and (${t.currentScore} is null or ${t.currentScore} = ${t.currentLikelihood} * ${t.currentImpact}) and (${t.targetScore} is null or ${t.targetScore} = ${t.targetLikelihood} * ${t.targetImpact})`,
    ),
    // On the register only with a current rating.
    check(
      'risks_open_is_rated',
      sql`${t.status} <> 'open' or ${t.currentScore} is not null`,
    ),
    check(
      'risks_rejected_with_reason',
      sql`${t.status} <> 'rejected' or (${t.rejectReason} is not null and ${t.rejectedAt} is not null)`,
    ),
    check(
      'risks_reference_shape',
      sql`${t.reference} ~ '^RSK-[0-9]{4}-[0-9]{5,}$'`,
    ),
    index('risks_status_idx').on(t.tenantId, t.status, t.currentScore),
    index('risks_org_unit_idx').on(t.tenantId, t.orgUnitId),
    index('risks_owner_idx').on(t.tenantId, t.ownerId),
    tenantIsolation(),
  ],
);

// Every rating ever made of a risk, never changed: the history, the trend
// and the month-end figures come from here.
export const riskRatings = pgTable(
  'risk_ratings',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    riskId: uuid().notNull(),
    kind: riskRatingKind().notNull(),
    likelihood: integer().notNull(),
    impact: integer().notNull(),
    score: integer().notNull(),
    bandCode: riskBand().notNull(),
    matrixId: uuid().notNull(),
    rationale: jsonb().$type<Localized>(),
    ratedBy: uuid().notNull(),
    ratedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    // The review it was made at, if any.
    reviewId: uuid(),
  },
  (t) => [
    // For an acceptance to name the rating it accepted (step 6).
    unique('risk_ratings_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'risk_ratings_review_fk',
      columns: [t.tenantId, t.reviewId],
      foreignColumns: [riskReviews.tenantId, riskReviews.id],
    }),
    foreignKey({
      name: 'risk_ratings_risk_fk',
      columns: [t.tenantId, t.riskId],
      foreignColumns: [risks.tenantId, risks.id],
    }),
    foreignKey({
      name: 'risk_ratings_cell_fk',
      columns: [t.tenantId, t.matrixId, t.likelihood, t.impact, t.bandCode],
      foreignColumns: [
        riskMatrixCells.tenantId,
        riskMatrixCells.matrixId,
        riskMatrixCells.likelihood,
        riskMatrixCells.impact,
        riskMatrixCells.bandCode,
      ],
    }),
    foreignKey({
      name: 'risk_ratings_rated_by_fk',
      columns: [t.tenantId, t.ratedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    check('risk_ratings_score', sql`${t.score} = ${t.likelihood} * ${t.impact}`),
    index('risk_ratings_risk_idx').on(t.tenantId, t.riskId, t.ratedAt),
    tenantIsolation(),
  ],
);

// A measure that keeps a risk down. Belongs to one risk; switched off with
// a reason, never deleted.
export const riskControls = pgTable(
  'risk_controls',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    riskId: uuid().notNull(),
    description: jsonb().$type<Localized>().notNull(),
    kind: riskControlKind().notNull(),
    hierarchy: riskControlHierarchy(),
    ownerId: uuid().notNull(),
    effectiveness: riskControlEffectiveness().notNull().default('not_assessed'),
    // The day it was last assessed, on the client's calendar.
    assessedOn: date({ mode: 'string' }),
    // A controlled document of the policies module.
    documentId: uuid(),
    active: boolean().notNull().default(true),
    inactiveReason: text(),
    createdBy: uuid().notNull(),
    // Raised by every change (409 `stale_control`).
    revision: integer().notNull().default(1),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('risk_controls_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'risk_controls_risk_fk',
      columns: [t.tenantId, t.riskId],
      foreignColumns: [risks.tenantId, risks.id],
    }),
    foreignKey({
      name: 'risk_controls_owner_fk',
      columns: [t.tenantId, t.ownerId],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'risk_controls_created_by_fk',
      columns: [t.tenantId, t.createdBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'risk_controls_document_fk',
      columns: [t.tenantId, t.documentId],
      foreignColumns: [documents.tenantId, documents.id],
    }),
    check(
      'risk_controls_assessed_when',
      sql`${t.effectiveness} = 'not_assessed' or ${t.assessedOn} is not null`,
    ),
    check(
      'risk_controls_off_with_reason',
      sql`${t.active} or ${t.inactiveReason} is not null`,
    ),
    index('risk_controls_risk_idx').on(t.tenantId, t.riskId),
    tenantIsolation(),
  ],
);

// The risk's timeline, written by the system, never changed.
export const riskEvents = pgTable(
  'risk_events',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    riskId: uuid().notNull(),
    // The moment it was written, not the transaction's start: entries
    // written together keep their order (an escalation after its rating).
    occurredAt: timestamp({ withTimezone: true })
      .notNull()
      .default(sql`clock_timestamp()`),
    kind: riskEventKind().notNull(),
    // Null for the system.
    actorId: uuid(),
    details: jsonb().$type<Record<string, unknown>>(),
  },
  (t) => [
    foreignKey({
      name: 'risk_events_risk_fk',
      columns: [t.tenantId, t.riskId],
      foreignColumns: [risks.tenantId, risks.id],
    }),
    foreignKey({
      name: 'risk_events_actor_fk',
      columns: [t.tenantId, t.actorId],
      foreignColumns: [users.tenantId, users.id],
    }),
    index('risk_events_risk_idx').on(t.tenantId, t.riskId, t.occurredAt),
    tenantIsolation(),
  ],
);

// A dated check that a risk's ratings, controls and treatment are still
// right (spec, "Reviews"). Kept for ever, never changed. Not a signature
// (decision 15): it names who and when.
export const riskReviews = pgTable(
  'risk_reviews',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    riskId: uuid().notNull(),
    // The next review day it answered, and the day it was made, on the
    // client's calendar.
    dueOn: date({ mode: 'string' }),
    reviewedOn: date({ mode: 'string' }).notNull(),
    reviewedBy: uuid().notNull(),
    // Set for a committee's review, made by one of its members.
    committeeId: uuid(),
    outcome: riskReviewOutcome().notNull(),
    comment: text().notNull(),
    nextReviewOn: date({ mode: 'string' }).notNull(),
    late: boolean().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('risk_reviews_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'risk_reviews_risk_fk',
      columns: [t.tenantId, t.riskId],
      foreignColumns: [risks.tenantId, risks.id],
    }),
    foreignKey({
      name: 'risk_reviews_reviewed_by_fk',
      columns: [t.tenantId, t.reviewedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'risk_reviews_committee_fk',
      columns: [t.tenantId, t.committeeId],
      foreignColumns: [riskCommittees.tenantId, riskCommittees.id],
    }),
    check('risk_reviews_comment', sql`length(${t.comment}) between 1 and 4000`),
    check('risk_reviews_next_after', sql`${t.nextReviewOn} > ${t.reviewedOn}`),
    index('risk_reviews_risk_idx').on(t.tenantId, t.riskId, t.reviewedOn),
    tenantIsolation(),
  ],
);

// What the risk check has sent, claimed once each, as policy_reminders:
// by kind, subject (a risk or a person) and period (the review day it is
// about, or the ISO week).
export const riskReminders = pgTable(
  'risk_reminders',
  {
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    kind: text().notNull(),
    subjectId: uuid().notNull(),
    period: text().notNull().default(''),
    sentAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({
      name: 'risk_reminders_pkey',
      columns: [t.tenantId, t.kind, t.subjectId, t.period],
    }),
    check(
      'risk_reminders_kind',
      sql`${t.kind} in ('review_due', 'review_overdue', 'weekly_digest', 'step_overdue', 'acceptance_ending', 'proposal_waiting')`,
    ),
    tenantIsolation(),
  ],
);

// The shared actions engine (docs/specs/actions.md): one table for every
// corrective and preventive action, whatever called for it. Each source has
// a column of its own, a composite key with the tenant, so that an action
// never points at another client's record. Nothing is deleted.

// Every source at once (migration 0105), so that no module alters the enum
// again: `standalone` is an improvement idea tied to no record.
export const actionSource = pgEnum('action_source', ['risk', 'assessment', 'incident', 'investigation', 'committee', 'standalone', 'control_check']);
export const actionStrength = pgEnum('action_strength', [
  'stronger',
  'intermediate',
  'weaker',
]);
export const actionHierarchy = pgEnum('action_hierarchy', [
  'elimination',
  'substitution',
  'engineering',
  'administrative',
  'protective_equipment',
]);
export const actionStatus = pgEnum('action_status', [
  'open',
  'in_progress',
  'completed',
  'verified',
  'cancelled',
]);
export const actionEffectiveness = pgEnum('action_effectiveness', [
  'effective',
  'not_effective',
]);
export const actionEventKind = pgEnum('action_event_kind', [
  'created',
  'updated',
  'due_changed',
  'completed',
  'verified',
  'cancelled',
  'reopened',
  // A note corrected by a manager: never the text.
  'text_corrected',
]);

export const actions = pgTable(
  'actions',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    // ACT-2026-00031, from reference_counters. Never reused.
    reference: text().notNull(),
    sourceType: actionSource().notNull(),
    riskId: uuid(),
    // An action from a row of a risk assessment (risk management, step 10).
    assessmentId: uuid(),
    assessmentRowId: uuid(),
    // An incident's action (actions.md, "Incidents").
    incidentId: uuid(),
    // An investigation's and a committee meeting's: their keys come with
    // their tables.
    investigationId: uuid(),
    committeeMeetingId: uuid(),
    // The minute item it arose from, as an assessment's action names its row.
    committeeItemId: uuid(),
    // A control check occurrence's remediation (PCI DSS 12.4.2.1): its key comes with the hand SQL.
    controlCheckOccurrenceId: uuid(),
    title: jsonb().$type<Localized>().notNull(),
    description: jsonb().$type<Localized>(),
    ownerId: uuid().notNull(),
    // The unit responsible; null: the whole organization.
    orgUnitId: uuid(),
    // Days on the client's calendar. The first due day never changes.
    dueOn: date({ mode: 'string' }).notNull(),
    originalDueOn: date({ mode: 'string' }).notNull(),
    strength: actionStrength().notNull(),
    hierarchy: actionHierarchy(),
    status: actionStatus().notNull().default('open'),
    completedAt: timestamp({ withTimezone: true }),
    completedBy: uuid(),
    completionNote: text(),
    effectiveness: actionEffectiveness(),
    verifiedBy: uuid(),
    verifiedAt: timestamp({ withTimezone: true }),
    verificationNote: text(),
    cancelReason: text(),
    createdBy: uuid().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    // Its effectiveness is to be checked (actions.md, "Settings"): set when
    // it is made, from the settings and its source (a sentinel incident, a
    // High or Extreme risk).
    checkRequired: boolean().notNull().default(false),
    // When its effectiveness check is due: set on completion, the client's
    // check days after it, on its calendar; cleared when reopened.
    checkDueOn: date({ mode: 'string' }),
    // Where the evidence of what was done is kept (decision Q4): a file
    // number, a document reference. Set on completion.
    evidenceReference: text(),
    revision: integer().notNull().default(1),
  },
  (t) => [
    unique('actions_tenant_id_id_key').on(t.tenantId, t.id),
    unique('actions_tenant_id_reference_key').on(t.tenantId, t.reference),
    foreignKey({
      name: 'actions_risk_fk',
      columns: [t.tenantId, t.riskId],
      foreignColumns: [risks.tenantId, risks.id],
    }),
    foreignKey({
      name: 'actions_incident_fk',
      columns: [t.tenantId, t.incidentId],
      foreignColumns: [incidents.tenantId, incidents.id],
    }),
    foreignKey({
      name: 'actions_owner_fk',
      columns: [t.tenantId, t.ownerId],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'actions_org_unit_fk',
      columns: [t.tenantId, t.orgUnitId],
      foreignColumns: [orgUnits.tenantId, orgUnits.id],
    }),
    foreignKey({
      name: 'actions_completed_by_fk',
      columns: [t.tenantId, t.completedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'actions_verified_by_fk',
      columns: [t.tenantId, t.verifiedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'actions_created_by_fk',
      columns: [t.tenantId, t.createdBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    // Exactly the column of its source.
    check(
      'actions_source_column',
      // As text: new values are added in the same migration. A standalone
      // action has none.
      sql`(${t.sourceType}::text = 'risk') = (${t.riskId} is not null)
        and (${t.sourceType}::text = 'assessment') = (${t.assessmentId} is not null)
        and (${t.assessmentRowId} is null or ${t.assessmentId} is not null)
        and (${t.sourceType}::text = 'incident') = (${t.incidentId} is not null)
        and (${t.sourceType}::text = 'investigation') = (${t.investigationId} is not null)
        and (${t.sourceType}::text = 'committee') = (${t.committeeMeetingId} is not null)
        and (${t.committeeItemId} is null or ${t.committeeMeetingId} is not null)
        and (${t.sourceType}::text = 'control_check') = (${t.controlCheckOccurrenceId} is not null)`,
    ),
    check(
      'actions_completed_with_note',
      sql`${t.status} not in ('completed', 'verified') or (${t.completedAt} is not null and ${t.completedBy} is not null and ${t.completionNote} is not null)`,
    ),
    check(
      'actions_verified_with_outcome',
      sql`${t.status} <> 'verified' or (${t.effectiveness} is not null and ${t.verifiedBy} is not null and ${t.verifiedAt} is not null)`,
    ),
    check('actions_cancelled_with_reason', sql`${t.status} <> 'cancelled' or ${t.cancelReason} is not null`),
    check('actions_reference_shape', sql`${t.reference} ~ '^ACT-[0-9]{4}-[0-9]{5,}$'`),
    check('actions_evidence_reference', sql`${t.evidenceReference} is null or length(${t.evidenceReference}) between 1 and 300`),
    index('actions_risk_idx').on(t.tenantId, t.riskId),
    index('actions_incident_idx').on(t.tenantId, t.incidentId),
    index('actions_investigation_idx').on(t.tenantId, t.investigationId),
    index('actions_committee_meeting_idx').on(t.tenantId, t.committeeMeetingId),
    index('actions_committee_item_idx').on(t.tenantId, t.committeeItemId),
    index('actions_unit_idx').on(t.tenantId, t.orgUnitId, t.status),
    index('actions_owner_idx').on(t.tenantId, t.ownerId, t.status),
    index('actions_due_idx').on(t.tenantId, t.status, t.dueOn),
    tenantIsolation(),
  ],
);

// The client's settings for actions (actions.md, "Settings"): one row, or
// none for the defaults. Changed with `actions.manage` for the whole
// organization, audited.
export const actionSettings = pgTable(
  'action_settings',
  {
    tenantId: uuid()
      .primaryKey()
      .references(() => tenants.id),
    // Days before the due day the owner is reminded.
    reminderDays: integer().notNull().default(7),
    // Days overdue after which the unit's managers count it in their week.
    escalateAfterDays: integer().notNull().default(14),
    // The effectiveness check is required of a sentinel incident's and a
    // High or Extreme risk's actions.
    checkRequiredWhenSerious: boolean().notNull().default(true),
    // Days after completion the effectiveness check is due (decision Q3).
    checkDueDays: integer().notNull().default(90),
    revision: integer().notNull().default(1),
    updatedBy: uuid(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ name: 'action_settings_updated_by_fk', columns: [t.tenantId, t.updatedBy], foreignColumns: [users.tenantId, users.id] }),
    check('action_settings_reminder_days', sql`${t.reminderDays} between 1 and 60`),
    check('action_settings_escalate_after_days', sql`${t.escalateAfterDays} between 1 and 90`),
    check('action_settings_check_due_days', sql`${t.checkDueDays} between 1 and 365`),
    tenantIsolation(),
  ],
);

// The weekly count of overdue actions, claimed once per manager and ISO
// week (`2026-W49`), so that any number of API processes tell each once.
export const actionDigests = pgTable(
  'action_digests',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    userId: uuid().notNull(),
    week: text().notNull(),
    sentAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('action_digests_once_key').on(t.tenantId, t.userId, t.week),
    foreignKey({ name: 'action_digests_user_fk', columns: [t.tenantId, t.userId], foreignColumns: [users.tenantId, users.id] }),
    tenantIsolation(),
  ],
);

// An action's timeline, written by the engine, never changed.
export const actionEvents = pgTable(
  'action_events',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    actionId: uuid().notNull(),
    // As `risk_events`: entries written together keep their order.
    occurredAt: timestamp({ withTimezone: true })
      .notNull()
      .default(sql`clock_timestamp()`),
    kind: actionEventKind().notNull(),
    actorId: uuid(),
    details: jsonb().$type<Record<string, unknown>>(),
  },
  (t) => [
    foreignKey({
      name: 'action_events_action_fk',
      columns: [t.tenantId, t.actionId],
      foreignColumns: [actions.tenantId, actions.id],
    }),
    foreignKey({
      name: 'action_events_actor_fk',
      columns: [t.tenantId, t.actorId],
      foreignColumns: [users.tenantId, users.id],
    }),
    index('action_events_action_idx').on(t.tenantId, t.actionId, t.occurredAt),
    tenantIsolation(),
  ],
);

// What the action check has sent, claimed once each: by kind, action and
// the due day it was about, so that a new due day gives new reminders.
export const actionReminders = pgTable(
  'action_reminders',
  {
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    kind: text().notNull(),
    actionId: uuid().notNull(),
    period: text().notNull().default(''),
    sentAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({
      name: 'action_reminders_pkey',
      columns: [t.tenantId, t.kind, t.actionId, t.period],
    }),
    foreignKey({
      name: 'action_reminders_action_fk',
      columns: [t.tenantId, t.actionId],
      foreignColumns: [actions.tenantId, actions.id],
    }),
    check('action_reminders_kind', sql`${t.kind} in ('due_soon', 'overdue', 'escalated', 'check_due_soon', 'check_overdue', 'check_escalated')`),
    tenantIsolation(),
  ],
);

// An acceptance of a risk above its tolerance (spec, "Acceptance above
// tolerance"): asked for with a rationale, conditions and a last day,
// signed through the approval engine where its band asks for it. What is
// signed is fixed by the database while it is in approval and after; a
// lapse or a withdrawal changes only its status.
export const riskAcceptances = pgTable(
  'risk_acceptances',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    riskId: uuid().notNull(),
    requestedBy: uuid().notNull(),
    requestedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    rationale: jsonb().$type<Localized>().notNull(),
    conditions: jsonb().$type<Localized>(),
    // The last day, on the client's calendar.
    untilOn: date({ mode: 'string' }).notNull(),
    // The current rating accepted, as it stood, and the tolerance it is above.
    ratingId: uuid().notNull(),
    score: integer().notNull(),
    bandCode: riskBand().notNull(),
    toleranceBand: riskBand().notNull(),
    categoryId: uuid().notNull(),
    status: riskAcceptanceStatus().notNull(),
    // None for a band whose acceptance needs no signature.
    approvalRunId: uuid(),
    decidedAt: timestamp({ withTimezone: true }),
    // last_day, score_risen, category_changed.
    lapsedReason: text(),
    lapsedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    unique('risk_acceptances_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'risk_acceptances_risk_fk',
      columns: [t.tenantId, t.riskId],
      foreignColumns: [risks.tenantId, risks.id],
    }),
    foreignKey({
      name: 'risk_acceptances_requested_by_fk',
      columns: [t.tenantId, t.requestedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'risk_acceptances_rating_fk',
      columns: [t.tenantId, t.ratingId],
      foreignColumns: [riskRatings.tenantId, riskRatings.id],
    }),
    foreignKey({
      name: 'risk_acceptances_category_fk',
      columns: [t.tenantId, t.categoryId],
      foreignColumns: [riskCategories.tenantId, riskCategories.id],
    }),
    foreignKey({
      name: 'risk_acceptances_run_fk',
      columns: [t.tenantId, t.approvalRunId],
      foreignColumns: [approvalRuns.tenantId, approvalRuns.id],
    }),
    // One in approval, and one in force, per risk at most.
    uniqueIndex('risk_acceptances_one_open')
      .on(t.tenantId, t.riskId)
      .where(sql`${t.status} in ('in_approval', 'accepted')`),
    check(
      'risk_acceptances_lapsed_why',
      sql`${t.status} <> 'lapsed' or (${t.lapsedReason} in ('last_day', 'score_risen', 'category_changed') and ${t.lapsedAt} is not null)`,
    ),
    tenantIsolation(),
  ],
);

// A link between a risk and an incident (spec, "Links to other modules"):
// the incident raised the risk, or supports it. Taken off with a reason,
// never deleted; at most one live link per pair.
export const riskIncidentLinks = pgTable(
  'risk_incident_links',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    riskId: uuid().notNull(),
    incidentId: uuid().notNull(),
    kind: riskIncidentLinkKind().notNull(),
    note: text(),
    linkedBy: uuid().notNull(),
    linkedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    removedBy: uuid(),
    removedAt: timestamp({ withTimezone: true }),
    removeReason: text(),
  },
  (t) => [
    unique('risk_incident_links_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'risk_incident_links_risk_fk',
      columns: [t.tenantId, t.riskId],
      foreignColumns: [risks.tenantId, risks.id],
    }),
    foreignKey({
      name: 'risk_incident_links_incident_fk',
      columns: [t.tenantId, t.incidentId],
      foreignColumns: [incidents.tenantId, incidents.id],
    }),
    foreignKey({
      name: 'risk_incident_links_linked_by_fk',
      columns: [t.tenantId, t.linkedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'risk_incident_links_removed_by_fk',
      columns: [t.tenantId, t.removedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    uniqueIndex('risk_incident_links_one_live')
      .on(t.tenantId, t.riskId, t.incidentId)
      .where(sql`${t.removedAt} is null`),
    check(
      'risk_incident_links_removed_with_reason',
      sql`${t.removedAt} is null or (${t.removedBy} is not null and ${t.removeReason} is not null)`,
    ),
    index('risk_incident_links_incident_idx').on(t.tenantId, t.incidentId),
    tenantIsolation(),
  ],
);

// The reasons people give (to change a risk's owner, unit or category, to
// escalate it or take it off a list, to reopen it or withdraw an
// acceptance), kept on the record where a manager can correct them
// (security review 17, L5): never in the audit trail or the timeline, which
// name the note by its id.
export const riskNoteKind = pgEnum('risk_note_kind', [
  'change_reason',
  'escalation_reason',
  'de_escalation_reason',
  'reopen_reason',
  'withdraw_reason',
]);

export const riskNotes = pgTable(
  'risk_notes',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    riskId: uuid().notNull(),
    kind: riskNoteKind().notNull(),
    text: text().notNull(),
    writtenBy: uuid().notNull(),
    writtenAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    correctedBy: uuid(),
    correctedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    unique('risk_notes_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'risk_notes_risk_fk',
      columns: [t.tenantId, t.riskId],
      foreignColumns: [risks.tenantId, risks.id],
    }),
    foreignKey({
      name: 'risk_notes_written_by_fk',
      columns: [t.tenantId, t.writtenBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'risk_notes_corrected_by_fk',
      columns: [t.tenantId, t.correctedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    check('risk_notes_text', sql`length(${t.text}) between 1 and 4000`),
    index('risk_notes_risk_idx').on(t.tenantId, t.riskId),
    tenantIsolation(),
  ],
);

// The same for an action: why its due day moved, why it was reopened.
export const actionNoteKind = pgEnum('action_note_kind', ['due_change_reason', 'reopen_reason']);

export const actionNotes = pgTable(
  'action_notes',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    actionId: uuid().notNull(),
    kind: actionNoteKind().notNull(),
    text: text().notNull(),
    writtenBy: uuid().notNull(),
    writtenAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    correctedBy: uuid(),
    correctedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    unique('action_notes_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'action_notes_action_fk',
      columns: [t.tenantId, t.actionId],
      foreignColumns: [actions.tenantId, actions.id],
    }),
    foreignKey({
      name: 'action_notes_written_by_fk',
      columns: [t.tenantId, t.writtenBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'action_notes_corrected_by_fk',
      columns: [t.tenantId, t.correctedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    check('action_notes_text', sql`length(${t.text}) between 1 and 4000`),
    index('action_notes_action_idx').on(t.tenantId, t.actionId),
    tenantIsolation(),
  ],
);

/**
 * Text an action no longer shows, never destroyed (decision Q8): what a
 * correction replaced (`corrected`), restricted to the full data export and
 * never served by a route; and what a reopening took off the current
 * cycle (`reopened`: the completion, the check and the cancellation, with
 * who and when in `context`), shown on the action as earlier. Insert-only.
 */
export const actionTextVersions = pgTable(
  'action_text_versions',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    actionId: uuid().notNull(),
    reason: text().notNull(),
    field: text().notNull(),
    // The note a corrected reason was kept as.
    noteId: uuid(),
    // The text as it was: a string, or per language for a title or description.
    text: jsonb().notNull(),
    // For `reopened`: the cycle it belonged to (who completed it and when,
    // the outcome of its check, who checked it and when, the evidence).
    context: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    supersededBy: uuid().notNull(),
    supersededAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    // A `reopened` row that a correction of an earlier cycle replaced
    // (security review 29, M1): only rows nothing replaces are shown.
    replaces: uuid(),
  },
  (t) => [
    unique('action_text_versions_tenant_id_id_key').on(t.tenantId, t.id),
    uniqueIndex('action_text_versions_replaces_key').on(t.tenantId, t.replaces).where(sql`${t.replaces} is not null`),
    foreignKey({
      name: 'action_text_versions_replaces_fk',
      columns: [t.tenantId, t.replaces],
      foreignColumns: [t.tenantId, t.id],
    }),
    foreignKey({
      name: 'action_text_versions_action_fk',
      columns: [t.tenantId, t.actionId],
      foreignColumns: [actions.tenantId, actions.id],
    }),
    foreignKey({
      name: 'action_text_versions_by_fk',
      columns: [t.tenantId, t.supersededBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    check('action_text_versions_reason', sql`${t.reason} in ('corrected', 'reopened')`),
    check(
      'action_text_versions_field',
      sql`${t.field} in ('title', 'description', 'completionNote', 'verificationNote', 'cancelReason', 'evidenceReference', 'note', 'cycle')`,
    ),
    index('action_text_versions_action_idx').on(t.tenantId, t.actionId),
    tenantIsolation(),
  ],
);

/**
 * Trustline's second approval of an export, for a client with one holder
 * of `data.export` (decision 3), in two hands (security review 20, M2): one
 * member of staff records the contract contact's written request, another
 * approves on it, through `data_export_second_approval()`. Trustline's own
 * table: the platform role writes it, the application never. It points at
 * the export by id only, so that deleting a client leaves no link into its
 * data.
 */
export const exportSecondApprovals = pgTable(
  'export_second_approvals',
  {
    id: uuid().primaryKey().defaultRandom(),
    targetTenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    exportId: uuid().notNull(),
    writtenRequest: jsonb().$type<WrittenRequest>().notNull(),
    recordedBy: uuid()
      .notNull()
      .references(() => platformAdmins.id),
    recordedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    approvedBy: uuid().references(() => platformAdmins.id),
    approvedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    uniqueIndex('export_second_approvals_once').on(t.exportId),
    check('export_second_approvals_two_people', sql`${t.approvedBy} is null or ${t.approvedBy} <> ${t.recordedBy}`),
  ],
);

// Risk assessments (risk management, step 10, "Assessments that feed the
// register"): one place or one activity looked at in detail, on a form the
// client adjusts. Each row rated at or above the client's threshold is
// raised to the register or linked to a risk before the assessment is
// completed; rows below it give actions. Kept for ever.
export const riskAssessmentKind = pgEnum('risk_assessment_kind', ['area', 'hira']);
export const riskAssessmentStatus = pgEnum('risk_assessment_status', ['draft', 'completed', 'approved', 'superseded']);
export const riskAssessmentAnswer = pgEnum('risk_assessment_answer', ['not_present', 'controlled', 'risk']);

/** A hazard an area assessment asks about, by its key. */
export type AssessmentHazard = { key: string; label: Localized };
/** A further control a HIRA row calls for, in the order of the hierarchy of controls. */
export type FurtherControl = {
  hierarchy: (typeof riskControlHierarchy.enumValues)[number];
  description: Localized;
};

export const riskAssessmentForms = pgTable(
  'risk_assessment_forms',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    code: text().notNull(),
    kind: riskAssessmentKind().notNull(),
    name: jsonb().$type<Localized>().notNull(),
    description: jsonb().$type<Localized>(),
    // An area assessment's list of hazards to consider; none for a HIRA.
    hazards: jsonb().$type<AssessmentHazard[]>().notNull().default(sql`'[]'::jsonb`),
    // Due for review this long after approval (yearly by default).
    reviewMonths: integer().notNull().default(12),
    active: boolean().notNull().default(true),
    revision: integer().notNull().default(1),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('risk_assessment_forms_tenant_id_id_key').on(t.tenantId, t.id),
    unique('risk_assessment_forms_tenant_id_code_key').on(t.tenantId, t.code),
    check('risk_assessment_forms_review_months', sql`${t.reviewMonths} between 1 and 60`),
    check('risk_assessment_forms_code', sql`${t.code} ~ '^[a-z][a-z0-9_]{1,39}$'`),
    tenantIsolation(),
  ],
);

export const riskAssessments = pgTable(
  'risk_assessments',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    // RAS-2026-00004.
    reference: text().notNull(),
    formId: uuid().notNull(),
    kind: riskAssessmentKind().notNull(),
    orgUnitId: uuid().notNull(),
    // The area or the activity looked at, in the client's languages.
    subject: jsonb().$type<Localized>().notNull(),
    assessorId: uuid().notNull(),
    status: riskAssessmentStatus().notNull().default('draft'),
    // The assessment this one replaces once approved.
    supersedesId: uuid(),
    completedBy: uuid(),
    completedAt: timestamp({ withTimezone: true }),
    approvedBy: uuid(),
    approvedAt: timestamp({ withTimezone: true }),
    reviewDueOn: date({ mode: 'string' }),
    supersededAt: timestamp({ withTimezone: true }),
    createdBy: uuid().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    revision: integer().notNull().default(1),
  },
  (t) => [
    unique('risk_assessments_tenant_id_id_key').on(t.tenantId, t.id),
    unique('risk_assessments_tenant_id_reference_key').on(t.tenantId, t.reference),
    foreignKey({ name: 'risk_assessments_form_fk', columns: [t.tenantId, t.formId], foreignColumns: [riskAssessmentForms.tenantId, riskAssessmentForms.id] }),
    foreignKey({ name: 'risk_assessments_org_unit_fk', columns: [t.tenantId, t.orgUnitId], foreignColumns: [orgUnits.tenantId, orgUnits.id] }),
    foreignKey({ name: 'risk_assessments_assessor_fk', columns: [t.tenantId, t.assessorId], foreignColumns: [users.tenantId, users.id] }),
    foreignKey({ name: 'risk_assessments_supersedes_fk', columns: [t.tenantId, t.supersedesId], foreignColumns: [t.tenantId, t.id] }),
    foreignKey({ name: 'risk_assessments_completed_by_fk', columns: [t.tenantId, t.completedBy], foreignColumns: [users.tenantId, users.id] }),
    foreignKey({ name: 'risk_assessments_approved_by_fk', columns: [t.tenantId, t.approvedBy], foreignColumns: [users.tenantId, users.id] }),
    foreignKey({ name: 'risk_assessments_created_by_fk', columns: [t.tenantId, t.createdBy], foreignColumns: [users.tenantId, users.id] }),
    check(
      'risk_assessments_life',
      sql`(${t.status} = 'draft' or (${t.completedBy} is not null and ${t.completedAt} is not null))
        and (${t.status} not in ('approved', 'superseded') or (${t.approvedBy} is not null and ${t.approvedAt} is not null and ${t.reviewDueOn} is not null))
        and ((${t.status} = 'superseded') = (${t.supersededAt} is not null))`,
    ),
    // Another person approves it than whoever assessed it.
    check('risk_assessments_two_people', sql`${t.approvedBy} is distinct from ${t.assessorId} or ${t.approvedBy} is null`),
    check('risk_assessments_not_superseding_itself', sql`${t.supersedesId} is distinct from ${t.id}`),
    index('risk_assessments_unit_idx').on(t.tenantId, t.orgUnitId),
    tenantIsolation(),
  ],
);

export const riskAssessmentRows = pgTable(
  'risk_assessment_rows',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    assessmentId: uuid().notNull(),
    position: integer().notNull(),
    // An area form's hazard, by its key; null for one the assessor added.
    hazardKey: text(),
    hazard: jsonb().$type<Localized>().notNull(),
    // A HIRA's task, who could be harmed and the existing controls.
    task: jsonb().$type<Localized>(),
    whoHarmed: jsonb().$type<Localized>(),
    existingControls: jsonb().$type<Localized>(),
    // An area form's answer: not present, controlled, or a risk (rated).
    answer: riskAssessmentAnswer(),
    likelihood: integer(),
    impact: integer(),
    score: integer(),
    band: riskBand(),
    matrixId: uuid(),
    furtherControls: jsonb().$type<FurtherControl[]>().notNull().default(sql`'[]'::jsonb`),
    // The rating expected once the further controls are in place.
    expectedLikelihood: integer(),
    expectedImpact: integer(),
    expectedScore: integer(),
    expectedBand: riskBand(),
    ownerId: uuid(),
    // Raised to the register (a proposed risk), or linked to a risk on it.
    riskId: uuid(),
    carried: text(),
    carriedBy: uuid(),
    carriedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    revision: integer().notNull().default(1),
  },
  (t) => [
    unique('risk_assessment_rows_tenant_id_id_key').on(t.tenantId, t.id),
    unique('risk_assessment_rows_position_key').on(t.tenantId, t.assessmentId, t.position),
    foreignKey({ name: 'risk_assessment_rows_assessment_fk', columns: [t.tenantId, t.assessmentId], foreignColumns: [riskAssessments.tenantId, riskAssessments.id] }),
    foreignKey({ name: 'risk_assessment_rows_matrix_fk', columns: [t.tenantId, t.matrixId], foreignColumns: [riskMatrices.tenantId, riskMatrices.id] }),
    foreignKey({ name: 'risk_assessment_rows_owner_fk', columns: [t.tenantId, t.ownerId], foreignColumns: [users.tenantId, users.id] }),
    foreignKey({ name: 'risk_assessment_rows_risk_fk', columns: [t.tenantId, t.riskId], foreignColumns: [risks.tenantId, risks.id] }),
    foreignKey({ name: 'risk_assessment_rows_carried_by_fk', columns: [t.tenantId, t.carriedBy], foreignColumns: [users.tenantId, users.id] }),
    check(
      'risk_assessment_rows_rating',
      sql`num_nonnulls(${t.likelihood}, ${t.impact}, ${t.score}, ${t.band}, ${t.matrixId}) in (0, 5)
        and num_nonnulls(${t.expectedLikelihood}, ${t.expectedImpact}, ${t.expectedScore}, ${t.expectedBand}) in (0, 4)
        and (${t.expectedScore} is null or ${t.score} is not null)`,
    ),
    check(
      'risk_assessment_rows_carried',
      sql`(${t.riskId} is null) = (${t.carried} is null) and (${t.carried} is null or (${t.carried} in ('raised', 'linked') and ${t.carriedBy} is not null and ${t.carriedAt} is not null))`,
    ),
    index('risk_assessment_rows_risk_idx').on(t.tenantId, t.riskId),
    tenantIsolation(),
  ],
);
// ---------------------------------------------------------------------------
// AI insights on incidents (docs/specs/ai-insights.md).
// ---------------------------------------------------------------------------

export const aiInsightRuns = pgEnum('ai_insight_runs', INSIGHT_RUNS);
export const aiSuggestionKind = pgEnum('ai_suggestion_kind', SUGGESTION_KINDS);
export const aiSuggestionTrigger = pgEnum('ai_suggestion_trigger', SUGGESTION_TRIGGERS);
export const aiSuggestionStatus = pgEnum('ai_suggestion_status', SUGGESTION_STATUSES);

// What a client has switched on of the insights, and when they run. No
// row: everything off. Every kind is off until the client switches it on.
export const aiInsightSettings = pgTable(
  'ai_insight_settings',
  {
    tenantId: uuid()
      .primaryKey()
      .references(() => tenants.id),
    triage: boolean().notNull().default(false),
    duplicates: boolean().notNull().default(false),
    closureSummary: boolean().notNull().default(false),
    causeHypotheses: boolean().notNull().default(false),
    runs: aiInsightRuns().notNull().default('on_request'),
    // When the triage suggestions last started to run on their own: a
    // report that arrived before is not taken up "on arrival".
    runsSince: timestamp({ withTimezone: true }),
    // The client's day the daily run last went over its reports.
    dailyRunOn: date(),
    // The client's switch "AI suggestions on clinical incidents"
    // (decision 5). It does nothing until the agreement is signed and
    // Trustline has confirmed the signed addendum is on file.
    medicalOption: boolean().notNull().default(false),
    medicalOptionBy: uuid(),
    medicalOptionAt: timestamp({ withTimezone: true }),
    // Raised by every change, so that a change made on an out-of-date
    // screen is refused.
    revision: integer().notNull().default(0),
    updatedBy: uuid(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'ai_insight_settings_medical_option_by_fk',
      columns: [t.tenantId, t.medicalOptionBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'ai_insight_settings_updated_by_fk',
      columns: [t.tenantId, t.updatedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    tenantIsolation(),
  ],
);

// The medical option's agreement as a person of the client signed it
// (docs/specs/ai-providers-and-allowances.md, decision 8): the version and
// the very text they were shown, with its hash, who signed, when, and how
// (their password, or their signing PIN). Trustline's staff then confirm
// that the signed contract addendum is on file. Never changed otherwise,
// never deleted.
export const aiAgreements = pgTable(
  'ai_agreements',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    kind: text().notNull().default('medical_option'),
    version: text().notNull(),
    locale: text().notNull(),
    text: text().notNull(),
    textSha256: text().notNull(),
    signedBy: uuid().notNull(),
    signedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    method: text().notNull(),
    confirmedBy: uuid().references(() => platformAdmins.id),
    confirmedAt: timestamp({ withTimezone: true }),
    // Where Trustline keeps the signed addendum: a reference, never the file.
    confirmationReference: text(),
  },
  (t) => [
    unique('ai_agreements_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'ai_agreements_signed_by_fk',
      columns: [t.tenantId, t.signedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    index('ai_agreements_tenant_idx').on(t.tenantId, t.kind, t.signedAt),
    check('ai_agreements_kind', sql`${t.kind} = 'medical_option'`),
    check('ai_agreements_method', sql`${t.method} in ('password', 'pin')`),
    check('ai_agreements_text', sql`length(${t.text}) between 1 and 20000 and ${t.textSha256} ~ '^[0-9a-f]{64}$'`),
    check(
      'ai_agreements_confirmed',
      sql`(${t.confirmedAt} is null) = (${t.confirmedBy} is null) and (${t.confirmedAt} is null) = (${t.confirmationReference} is null) and (${t.confirmationReference} is null or length(${t.confirmationReference}) between 1 and 300)`,
    ),
    tenantIsolation(),
    // Trustline's staff read whether it is signed and confirm the
    // addendum; their grants allow nothing else (migration).
    pgPolicy('ai_agreements_platform', {
      as: 'permissive',
      for: 'all',
      to: platformRole,
      using: sql`true`,
      withCheck: sql`true`,
    }),
  ],
);

// What the AI assistant suggested on an incident, and what a person did
// with it (docs/specs/ai-insights.md, "Safeguards": recorded). The content
// and its evidence are the assistant's, names put back: never changed
// once written. Kept with the incident.
export const aiSuggestions = pgTable(
  'ai_suggestions',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    incidentId: uuid().notNull(),
    kind: aiSuggestionKind().notNull(),
    trigger: aiSuggestionTrigger().notNull(),
    status: aiSuggestionStatus().notNull(),
    // The language it was written in.
    locale: text().notNull(),
    // Made under the medical option, on an incident that needs a medical
    // decision: it carries the second notice, and using it asks who the
    // specialist was who reviewed it.
    medical: boolean().notNull().default(false),
    // For possible causes: the team's own first view, recorded before
    // they are shown (the spec, "How a suggestion appears").
    ownView: text(),
    content: jsonb(),
    // What it rests on: passages of the incident, and other incidents.
    evidence: jsonb().$type<SuggestionEvidence[]>(),
    confidence: text(),
    aiRequestId: uuid(),
    model: text(),
    // Who asked. Null for what ran on its own.
    requestedBy: uuid(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    decidedBy: uuid(),
    decidedAt: timestamp({ withTimezone: true }),
    dismissReason: text(),
    // Using a medical suggestion: the specialist who reviewed it.
    specialistId: uuid(),
  },
  (t) => [
    foreignKey({
      name: 'ai_suggestions_incident_fk',
      columns: [t.tenantId, t.incidentId],
      foreignColumns: [incidents.tenantId, incidents.id],
    }),
    foreignKey({
      name: 'ai_suggestions_ai_request_fk',
      columns: [t.tenantId, t.aiRequestId],
      foreignColumns: [aiRequests.tenantId, aiRequests.id],
    }),
    foreignKey({
      name: 'ai_suggestions_requested_by_fk',
      columns: [t.tenantId, t.requestedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'ai_suggestions_decided_by_fk',
      columns: [t.tenantId, t.decidedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'ai_suggestions_specialist_fk',
      columns: [t.tenantId, t.specialistId],
      foreignColumns: [users.tenantId, users.id],
    }),
    index('ai_suggestions_incident_idx').on(t.tenantId, t.incidentId, t.createdAt),
    index('ai_suggestions_outcome_idx').on(t.tenantId, t.createdAt, t.kind),
    // What ran on its own ran once per incident and kind: the row is the
    // claim, taken before the assistant is asked.
    uniqueIndex('ai_suggestions_automatic_once')
      .on(t.tenantId, t.incidentId, t.kind)
      .where(sql`${t.trigger} <> 'request'`),
    check('ai_suggestions_own_view', sql`${t.ownView} is null or length(${t.ownView}) between 1 and 4000`),
    check('ai_suggestions_dismiss_reason', sql`${t.dismissReason} is null or length(${t.dismissReason}) between 1 and 500`),
    check(
      'ai_suggestions_decided',
      sql`(${t.status} in ('used', 'dismissed')) = (${t.decidedBy} is not null and ${t.decidedAt} is not null)`,
    ),
    check('ai_suggestions_requested', sql`(${t.trigger} = 'request') = (${t.requestedBy} is not null)`),
    tenantIsolation(),
  ],
);

// ---------------------------------------------------------------------------
// The chat assistant (docs/specs/ai-conversational-assistant.md).
// ---------------------------------------------------------------------------

export const assistantRole = pgEnum('assistant_role', ASSISTANT_ROLES);
export const assistantActionKind = pgEnum('assistant_action_kind', ASSISTANT_ACTION_KINDS);
export const assistantActionStatus = pgEnum('assistant_action_status', ASSISTANT_ACTION_STATUSES);

// What a client has switched on of the assistant: answering questions,
// and everyday actions apart (each client chooses); and how long a
// conversation is kept. No row: everything off.
export const assistantSettings = pgTable(
  'assistant_settings',
  {
    tenantId: uuid()
      .primaryKey()
      .references(() => tenants.id),
    answers: boolean().notNull().default(false),
    actions: boolean().notNull().default(false),
    // Days after its last message.
    retentionDays: integer().notNull().default(90),
    revision: integer().notNull().default(0),
    updatedBy: uuid(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'assistant_settings_updated_by_fk',
      columns: [t.tenantId, t.updatedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    check('assistant_settings_retention', sql`${t.retentionDays} between 7 and 365`),
    tenantIsolation(),
  ],
);

// A person's conversation with the assistant: theirs alone to read, an
// administrator's included (decision 4). Removed by its owner, or after the
// client's retention period.
export const assistantConversations = pgTable(
  'assistant_conversations',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    userId: uuid().notNull(),
    // The person's language when it started; each answer is in the
    // language they write in.
    locale: text().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    lastActivityAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('assistant_conversations_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'assistant_conversations_user_fk',
      columns: [t.tenantId, t.userId],
      foreignColumns: [users.tenantId, users.id],
    }),
    index('assistant_conversations_user_idx').on(t.tenantId, t.userId, t.lastActivityAt),
    tenantIsolation(),
    ownOnly('assistant_conversations_own', sql`${t.userId} = ${currentUser}`),
  ],
);

// What was said, in order: the person's words, and the assistant's answers
// with what they rest on (the sources shown, and what was looked up).
export const assistantMessages = pgTable(
  'assistant_messages',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    conversationId: uuid().notNull(),
    seq: integer().notNull(),
    role: assistantRole().notNull(),
    text: text().notNull(),
    sources: jsonb(),
    options: jsonb(),
    lookedUp: jsonb(),
    aiRequestId: uuid(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('assistant_messages_tenant_id_id_key').on(t.tenantId, t.id),
    unique('assistant_messages_seq_key').on(t.tenantId, t.conversationId, t.seq),
    foreignKey({
      name: 'assistant_messages_conversation_fk',
      columns: [t.tenantId, t.conversationId],
      foreignColumns: [assistantConversations.tenantId, assistantConversations.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'assistant_messages_ai_request_fk',
      columns: [t.tenantId, t.aiRequestId],
      foreignColumns: [aiRequests.tenantId, aiRequests.id],
    }),
    index('assistant_messages_created_idx').on(t.tenantId, t.createdAt),
    check('assistant_messages_text', sql`length(${t.text}) between 1 and 8000`),
    tenantIsolation(),
    ownOnly(
      'assistant_messages_own',
      sql`exists (select 1 from assistant_conversations c where c.tenant_id = ${t.tenantId} and c.id = ${t.conversationId} and c.user_id = ${currentUser})`,
    ),
  ],
);

// An action the assistant proposed: what the system will do, as the system
// renders it (`summary`), never the assistant's wording; and what came of
// it once the person confirmed. Done actions are in the audit trail too.
export const assistantActions = pgTable(
  'assistant_actions',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    conversationId: uuid().notNull(),
    messageId: uuid().notNull(),
    userId: uuid().notNull(),
    kind: assistantActionKind().notNull(),
    params: jsonb().notNull(),
    summary: jsonb().notNull(),
    status: assistantActionStatus().notNull(),
    result: jsonb(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    decidedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    foreignKey({
      name: 'assistant_actions_conversation_fk',
      columns: [t.tenantId, t.conversationId],
      foreignColumns: [assistantConversations.tenantId, assistantConversations.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'assistant_actions_message_fk',
      columns: [t.tenantId, t.messageId],
      foreignColumns: [assistantMessages.tenantId, assistantMessages.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'assistant_actions_user_fk',
      columns: [t.tenantId, t.userId],
      foreignColumns: [users.tenantId, users.id],
    }),
    index('assistant_actions_conversation_idx').on(t.tenantId, t.conversationId),
    check('assistant_actions_decided', sql`(${t.status}::text in ('proposed', 'confirming')) = (${t.decidedAt} is null)`),
    tenantIsolation(),
    ownOnly('assistant_actions_own', sql`${t.userId} = ${currentUser}`),
  ],
);

// How many messages a person sent the assistant in an hour (the hour
// only: security review 13, L6), for the hourly limit (security review 22,
// L1). Counted as they are sent, so that removing a conversation does not
// give its messages back; the hours past are removed by the check.
export const assistantUsage = pgTable(
  'assistant_usage',
  {
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    userId: uuid().notNull(),
    hour: timestamp({ withTimezone: true }).notNull(),
    messages: integer().notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.userId, t.hour] }),
    foreignKey({
      name: 'assistant_usage_user_fk',
      columns: [t.tenantId, t.userId],
      foreignColumns: [users.tenantId, users.id],
    }),
    check('assistant_usage_messages', sql`${t.messages} >= 0`),
    tenantIsolation(),
    ownOnly('assistant_usage_own', sql`${t.userId} = ${currentUser}`),
  ],
);

/** What a suggestion rests on: a passage of the incident, or another incident. */
export type SuggestionEvidence =
  | { kind: 'passage'; text: string }
  | { kind: 'incident'; incidentId: string; reference: string };

// ---------------------------------------------------------------------------
// Job roles (docs/specs/training.md, "Job roles", decision 1): what a person
// does at work ("Registered nurse", "Porter", "Forklift driver"), from the
// client's own list. Core: not the training module's, and not permission
// roles. Switched off, never deleted.
export const jobRoles = pgTable(
  'job_roles',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    // Lowercase, fixed once created.
    code: text().notNull(),
    name: jsonb().$type<Localized>().notNull(),
    active: boolean().notNull().default(true),
    // Raised by every change (409 `stale_job_role`).
    revision: integer().notNull().default(1),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('job_roles_tenant_id_id_key').on(t.tenantId, t.id),
    unique('job_roles_tenant_id_code_key').on(t.tenantId, t.code),
    check('job_roles_code_shape', sql`${t.code} ~ '^[a-z][a-z0-9_]{1,39}$'`),
    tenantIsolation(),
  ],
);

// Who holds which job role, and since when. A change ends the row held
// (`until_at`) and adds a new one; nothing is deleted, so that "assigned
// when someone changes role" works and a past month can be worked out.
export const userJobRoles = pgTable(
  'user_job_roles',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    userId: uuid().notNull(),
    jobRoleId: uuid().notNull(),
    fromAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    untilAt: timestamp({ withTimezone: true }),
    // Null: by the system (a directory, later).
    setBy: uuid(),
    endedBy: uuid(),
  },
  (t) => [
    foreignKey({
      name: 'user_job_roles_user_fk',
      columns: [t.tenantId, t.userId],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'user_job_roles_job_role_fk',
      columns: [t.tenantId, t.jobRoleId],
      foreignColumns: [jobRoles.tenantId, jobRoles.id],
    }),
    foreignKey({
      name: 'user_job_roles_set_by_fk',
      columns: [t.tenantId, t.setBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'user_job_roles_ended_by_fk',
      columns: [t.tenantId, t.endedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    // A person holds a job role once at a time.
    uniqueIndex('user_job_roles_held_key')
      .on(t.tenantId, t.userId, t.jobRoleId)
      .where(sql`${t.untilAt} is null`),
    index('user_job_roles_job_role_idx')
      .on(t.tenantId, t.jobRoleId)
      .where(sql`${t.untilAt} is null`),
    check('user_job_roles_period', sql`${t.untilAt} is null or ${t.untilAt} >= ${t.fromAt}`),
    tenantIsolation(),
  ],
);

// ---------------------------------------------------------------------------
// Training and awareness (docs/specs/training.md).

// The module's settings. No row: the starting values.
export const trainingSettings = pgTable(
  'training_settings',
  {
    tenantId: uuid()
      .primaryKey()
      .references(() => tenants.id),
    // A requirement's due days when it names none.
    defaultDueDays: integer().notNull().default(30),
    renewBeforeDays: integer().notNull().default(60),
    escalateAfterDays: integer().notNull().default(14),
    // The client's target for `training.compliance`, in percent.
    complianceTarget: integer().notNull().default(90),
    // Raised by every change (409 `stale_settings`).
    revision: integer().notNull().default(1),
    updatedBy: uuid(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'training_settings_updated_by_fk',
      columns: [t.tenantId, t.updatedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    check('training_settings_due_days', sql`${t.defaultDueDays} between 1 and 365`),
    check('training_settings_renew_days', sql`${t.renewBeforeDays} between 1 and 365`),
    check('training_settings_escalate_days', sql`${t.escalateAfterDays} between 1 and 365`),
    check('training_settings_target', sql`${t.complianceTarget} between 1 and 100`),
    tenantIsolation(),
  ],
);

export const trainingDelivery = pgEnum('training_delivery', ['classroom', 'on_the_job', 'online', 'blended']);

/** A section of an online course's content: a heading and its text, per language. */
export type TrainingSection = { heading: Localized | null; text: Localized };
/** A link to video or slides held elsewhere: `https://` only. */
export type TrainingLink = { url: string; label: Localized };

// A course of the catalogue. Switched off, never deleted: its records stay.
export const trainingCourses = pgTable(
  'training_courses',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    // Chosen by the client, upper case (`FIRE-01`); named in emails.
    code: text().notNull(),
    name: jsonb().$type<Localized>().notNull(),
    description: jsonb().$type<Localized>(),
    delivery: trainingDelivery().notNull(),
    ownerId: uuid().notNull(),
    // The unit that keeps it; null: the whole organization.
    ownerUnitId: uuid(),
    durationMinutes: integer().notNull(),
    // Null: it never expires.
    renewalMonths: integer(),
    renewBeforeDays: integer().notNull().default(60),
    retrainWithinDays: integer().notNull().default(30),
    // The client's languages it is offered in.
    locales: text().array().notNull(),
    references: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    active: boolean().notNull().default(true),
    // Raised by every change (409 `stale_course`), its draft's included.
    revision: integer().notNull().default(1),
    createdBy: uuid().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('training_courses_tenant_id_id_key').on(t.tenantId, t.id),
    unique('training_courses_tenant_id_code_key').on(t.tenantId, t.code),
    foreignKey({
      name: 'training_courses_owner_fk',
      columns: [t.tenantId, t.ownerId],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'training_courses_owner_unit_fk',
      columns: [t.tenantId, t.ownerUnitId],
      foreignColumns: [orgUnits.tenantId, orgUnits.id],
    }),
    foreignKey({
      name: 'training_courses_created_by_fk',
      columns: [t.tenantId, t.createdBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    check('training_courses_code_shape', sql`${t.code} ~ '^[A-Z0-9][A-Z0-9-]{1,19}$'`),
    check('training_courses_duration', sql`${t.durationMinutes} between 1 and 10000`),
    check('training_courses_renewal', sql`${t.renewalMonths} is null or ${t.renewalMonths} between 1 and 120`),
    check('training_courses_renew_before', sql`${t.renewBeforeDays} between 1 and 365`),
    check('training_courses_retrain_within', sql`${t.retrainWithinDays} between 1 and 365`),
    check('training_courses_locales', sql`cardinality(${t.locales}) >= 1`),
    tenantIsolation(),
  ],
);

export const trainingVersionStatus = pgEnum('training_version_status', ['draft', 'published', 'retired']);

// The content of a course as taught at one time. A draft, then published,
// then retired when the next one is. One draft and one published at a time.
// What was published, and its hash, never change.
export const trainingCourseVersions = pgTable(
  'training_course_versions',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    courseId: uuid().notNull(),
    version: integer().notNull(),
    status: trainingVersionStatus().notNull().default('draft'),
    // The course's name as published in it, for the certificate.
    name: jsonb().$type<Localized>().notNull(),
    content: jsonb()
      .$type<TrainingSection[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    links: jsonb()
      .$type<TrainingLink[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    changeSummary: jsonb().$type<Localized>(),
    // The languages it is offered in: set on the draft, complete in each
    // when published, then the course's (security review 25, M4).
    locales: text().array().notNull(),
    // Whether earlier versions' records stop counting.
    retrainingNeeded: boolean().notNull().default(false),
    // SHA-256, hex, of what was published; and its signature.
    contentHash: text(),
    signatureId: uuid(),
    publishedAt: timestamp({ withTimezone: true }),
    publishedBy: uuid(),
    retiredAt: timestamp({ withTimezone: true }),
    createdBy: uuid().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('training_course_versions_tenant_id_id_key').on(t.tenantId, t.id),
    unique('training_course_versions_number_key').on(t.tenantId, t.courseId, t.version),
    // For records: a version of the course it names (security review 25, L3).
    unique('training_course_versions_course_key').on(t.tenantId, t.courseId, t.id),
    foreignKey({
      name: 'training_course_versions_course_fk',
      columns: [t.tenantId, t.courseId],
      foreignColumns: [trainingCourses.tenantId, trainingCourses.id],
    }),
    foreignKey({
      name: 'training_course_versions_signature_fk',
      columns: [t.tenantId, t.signatureId],
      foreignColumns: [signatures.tenantId, signatures.id],
    }),
    foreignKey({
      name: 'training_course_versions_published_by_fk',
      columns: [t.tenantId, t.publishedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'training_course_versions_created_by_fk',
      columns: [t.tenantId, t.createdBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    uniqueIndex('training_course_versions_one_draft')
      .on(t.tenantId, t.courseId)
      .where(sql`${t.status} = 'draft'`),
    uniqueIndex('training_course_versions_one_published')
      .on(t.tenantId, t.courseId)
      .where(sql`${t.status} = 'published'`),
    check('training_course_versions_version', sql`${t.version} >= 1`),
    check('training_course_versions_locales', sql`cardinality(${t.locales}) >= 1`),
    check(
      'training_course_versions_published',
      sql`(${t.status} = 'draft') = (${t.publishedAt} is null) and (${t.publishedAt} is null) = (${t.contentHash} is null) and (${t.publishedAt} is null) = (${t.signatureId} is null) and (${t.publishedAt} is null) = (${t.publishedBy} is null)`,
    ),
    check('training_course_versions_hash_shape', sql`${t.contentHash} is null or ${t.contentHash} ~ '^[0-9a-f]{64}$'`),
    tenantIsolation(),
  ],
);

// The controlled documents a course teaches (policies module). Replaced as
// a whole when the course is edited.
export const trainingCourseDocuments = pgTable(
  'training_course_documents',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    courseId: uuid().notNull(),
    documentId: uuid().notNull(),
  },
  (t) => [
    foreignKey({
      name: 'training_course_documents_course_fk',
      columns: [t.tenantId, t.courseId],
      foreignColumns: [trainingCourses.tenantId, trainingCourses.id],
    }),
    foreignKey({
      name: 'training_course_documents_document_fk',
      columns: [t.tenantId, t.documentId],
      foreignColumns: [documents.tenantId, documents.id],
    }),
    unique('training_course_documents_once_key').on(t.tenantId, t.courseId, t.documentId),
    index('training_course_documents_document_idx').on(t.tenantId, t.documentId),
    tenantIsolation(),
  ],
);

// A reason given (a moved due day, a withdrawal, a requirement ended),
// named by id in the timeline and the trail, never copied there. Written
// once.
export const trainingNoteKind = pgEnum('training_note_kind', ['assigned', 'due_changed', 'withdrawn', 'requirement_ended', 'voided', 'session_cancelled', 'attendance_struck', 'attempts_granted']);
export const trainingNotes = pgTable(
  'training_notes',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    kind: trainingNoteKind().notNull(),
    text: text().notNull(),
    writtenBy: uuid().notNull(),
    writtenAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('training_notes_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'training_notes_written_by_fk',
      columns: [t.tenantId, t.writtenBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    check('training_notes_text', sql`length(${t.text}) between 1 and 2000`),
    tenantIsolation(),
  ],
);

export const trainingRequirementKind = pgEnum('training_requirement_kind', ['mandatory', 'recommended']);

// One line of the training matrix: a course required (or recommended) of
// the people of a unit (null: everyone; a unit covers everything beneath
// it), optionally of one job role. Ended, never deleted.
export const trainingRequirements = pgTable(
  'training_requirements',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    courseId: uuid().notNull(),
    orgUnitId: uuid(),
    jobRoleId: uuid(),
    kind: trainingRequirementKind().notNull(),
    dueDays: integer().notNull(),
    active: boolean().notNull().default(true),
    endedAt: timestamp({ withTimezone: true }),
    endedBy: uuid(),
    endedNoteId: uuid(),
    // Raised by every change (409 `stale_requirement`).
    revision: integer().notNull().default(1),
    createdBy: uuid().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('training_requirements_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'training_requirements_course_fk',
      columns: [t.tenantId, t.courseId],
      foreignColumns: [trainingCourses.tenantId, trainingCourses.id],
    }),
    foreignKey({
      name: 'training_requirements_org_unit_fk',
      columns: [t.tenantId, t.orgUnitId],
      foreignColumns: [orgUnits.tenantId, orgUnits.id],
    }),
    foreignKey({
      name: 'training_requirements_job_role_fk',
      columns: [t.tenantId, t.jobRoleId],
      foreignColumns: [jobRoles.tenantId, jobRoles.id],
    }),
    foreignKey({
      name: 'training_requirements_ended_by_fk',
      columns: [t.tenantId, t.endedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'training_requirements_ended_note_fk',
      columns: [t.tenantId, t.endedNoteId],
      foreignColumns: [trainingNotes.tenantId, trainingNotes.id],
    }),
    foreignKey({
      name: 'training_requirements_created_by_fk',
      columns: [t.tenantId, t.createdBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    // One active line per course, unit and job role (409 `requirement_exists`).
    uniqueIndex('training_requirements_once_key')
      .on(
        t.tenantId,
        t.courseId,
        sql`coalesce(${t.orgUnitId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
        sql`coalesce(${t.jobRoleId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
      )
      .where(sql`${t.active}`),
    index('training_requirements_course_idx').on(t.tenantId, t.courseId),
    check('training_requirements_due_days', sql`${t.dueDays} between 1 and 365`),
    check('training_requirements_ended', sql`${t.active} = (${t.endedAt} is null)`),
    tenantIsolation(),
  ],
);

export const trainingAssignmentStatus = pgEnum('training_assignment_status', ['open', 'completed', 'withdrawn']);

/** Why a course was asked of someone (docs/specs/training.md, "Assignments"). */
export const TRAINING_ASSIGNMENT_REASONS = ['requirement', 'renewal', 'retraining', 'action', 'document_revised', 'manager'] as const;
export type TrainingAssignmentReason = (typeof TRAINING_ASSIGNMENT_REASONS)[number];

// A course asked of one person, with a due day on the client's calendar.
// One open per person and course. Kept when completed or withdrawn.
export const trainingAssignments = pgTable(
  'training_assignments',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    userId: uuid().notNull(),
    courseId: uuid().notNull(),
    status: trainingAssignmentStatus().notNull().default('open'),
    reasons: text().array().notNull(),
    // The requirement it was first made for, if any.
    requirementId: uuid(),
    dueOn: date({ mode: 'string' }).notNull(),
    // The first due day it was given: never changes.
    originalDueOn: date({ mode: 'string' }).notNull(),
    assignedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    // Null: by the training check.
    assignedBy: uuid(),
    completedAt: timestamp({ withTimezone: true }),
    withdrawnAt: timestamp({ withTimezone: true }),
    withdrawnWhy: text(),
    // The training record that completed it (docs/specs/training.md, step 4).
    recordId: uuid(),
    revision: integer().notNull().default(1),
  },
  (t) => [
    unique('training_assignments_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'training_assignments_user_fk',
      columns: [t.tenantId, t.userId],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'training_assignments_course_fk',
      columns: [t.tenantId, t.courseId],
      foreignColumns: [trainingCourses.tenantId, trainingCourses.id],
    }),
    foreignKey({
      name: 'training_assignments_requirement_fk',
      columns: [t.tenantId, t.requirementId],
      foreignColumns: [trainingRequirements.tenantId, trainingRequirements.id],
    }),
    foreignKey({
      name: 'training_assignments_assigned_by_fk',
      columns: [t.tenantId, t.assignedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'training_assignments_record_fk',
      columns: [t.tenantId, t.recordId],
      foreignColumns: [trainingRecords.tenantId, trainingRecords.id],
    }),
    uniqueIndex('training_assignments_one_open')
      .on(t.tenantId, t.userId, t.courseId)
      .where(sql`${t.status} = 'open'`),
    index('training_assignments_course_idx').on(t.tenantId, t.courseId, t.status),
    index('training_assignments_due_idx')
      .on(t.tenantId, t.dueOn)
      .where(sql`${t.status} = 'open'`),
    check(
      'training_assignments_reasons',
      sql`cardinality(${t.reasons}) >= 1 and ${t.reasons} <@ array['requirement', 'renewal', 'retraining', 'action', 'document_revised', 'manager']::text[]`,
    ),
    check('training_assignments_completed', sql`(${t.status} = 'completed') = (${t.completedAt} is not null) and (${t.status} = 'completed') = (${t.recordId} is not null)`),
    check(
      'training_assignments_withdrawn',
      sql`(${t.status} = 'withdrawn') = (${t.withdrawnAt} is not null) and (${t.withdrawnAt} is null) = (${t.withdrawnWhy} is null) and (${t.withdrawnWhy} is null or ${t.withdrawnWhy} in ('left_requirement', 'left_organization', 'manager'))`,
    ),
    tenantIsolation(),
  ],
);

export const trainingAssignmentEventKind = pgEnum('training_assignment_event_kind', [
  'assigned',
  'reason_added',
  'due_changed',
  'completed',
  'withdrawn',
  'reopened',
]);

// An assignment's timeline: written once, never changed. The figures at a
// past month end are worked out from it.
export const trainingAssignmentEvents = pgTable(
  'training_assignment_events',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    assignmentId: uuid().notNull(),
    kind: trainingAssignmentEventKind().notNull(),
    fromValue: text(),
    toValue: text(),
    noteId: uuid(),
    // Null: the training check.
    actorId: uuid(),
    at: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'training_assignment_events_assignment_fk',
      columns: [t.tenantId, t.assignmentId],
      foreignColumns: [trainingAssignments.tenantId, trainingAssignments.id],
    }),
    foreignKey({
      name: 'training_assignment_events_note_fk',
      columns: [t.tenantId, t.noteId],
      foreignColumns: [trainingNotes.tenantId, trainingNotes.id],
    }),
    foreignKey({
      name: 'training_assignment_events_actor_fk',
      columns: [t.tenantId, t.actorId],
      foreignColumns: [users.tenantId, users.id],
    }),
    index('training_assignment_events_assignment_idx').on(t.tenantId, t.assignmentId, t.at),
    tenantIsolation(),
  ],
);

// Each reminder of the training check, claimed once: by kind, assignment
// and due day, so that a new due day gives new reminders.
export const trainingReminders = pgTable(
  'training_reminders',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    kind: text().notNull(),
    assignmentId: uuid().notNull(),
    dueOn: date({ mode: 'string' }).notNull(),
    sentAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'training_reminders_assignment_fk',
      columns: [t.tenantId, t.assignmentId],
      foreignColumns: [trainingAssignments.tenantId, trainingAssignments.id],
    }),
    unique('training_reminders_once_key').on(t.tenantId, t.kind, t.assignmentId, t.dueOn),
    check('training_reminders_kind', sql`${t.kind} in ('due_soon', 'overdue', 'expiring_60', 'expiring_30', 'expiring_7', 'expired')`),
    tenantIsolation(),
  ],
);

export const trainingRecordHow = pgEnum('training_record_how', ['online', 'session', 'external', 'imported']);

// The proof that a person completed a course version (docs/specs/training.md,
// "Training records", step 4): how, when, the signatures, and when it
// expires. Written once, never changed or deleted; one made in error is
// voided by a record of its own.
export const trainingRecords = pgTable(
  'training_records',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    userId: uuid().notNull(),
    courseId: uuid().notNull(),
    versionId: uuid().notNull(),
    how: trainingRecordHow().notNull(),
    // Days on the client's calendar. No expiry: it never expires.
    completedOn: date({ mode: 'string' }).notNull(),
    expiresOn: date({ mode: 'string' }),
    // `CRT-2027-00031`, never reused.
    certificateNumber: text().notNull(),
    // The person's signature (online); the manager's who recorded it
    // (external, imported).
    signatureId: uuid(),
    recordedSignatureId: uuid(),
    recordedBy: uuid(),
    externalIssuer: text(),
    externalNumber: text(),
    // The session it was attended at (how = session).
    sessionId: uuid(),
    // SHA-256, hex, of what was signed.
    contentHash: text().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('training_records_tenant_id_id_key').on(t.tenantId, t.id),
    unique('training_records_certificate_key').on(t.tenantId, t.certificateNumber),
    foreignKey({
      name: 'training_records_user_fk',
      columns: [t.tenantId, t.userId],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'training_records_course_fk',
      columns: [t.tenantId, t.courseId],
      foreignColumns: [trainingCourses.tenantId, trainingCourses.id],
    }),
    // A version of its own course (security review 25, L3).
    foreignKey({
      name: 'training_records_version_fk',
      columns: [t.tenantId, t.courseId, t.versionId],
      foreignColumns: [trainingCourseVersions.tenantId, trainingCourseVersions.courseId, trainingCourseVersions.id],
    }),
    foreignKey({
      name: 'training_records_signature_fk',
      columns: [t.tenantId, t.signatureId],
      foreignColumns: [signatures.tenantId, signatures.id],
    }),
    foreignKey({
      name: 'training_records_recorded_signature_fk',
      columns: [t.tenantId, t.recordedSignatureId],
      foreignColumns: [signatures.tenantId, signatures.id],
    }),
    foreignKey({
      name: 'training_records_recorded_by_fk',
      columns: [t.tenantId, t.recordedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'training_records_session_fk',
      columns: [t.tenantId, t.sessionId],
      foreignColumns: [trainingSessions.tenantId, trainingSessions.id],
    }),
    index('training_records_person_idx').on(t.tenantId, t.userId, t.courseId),
    check('training_records_hash_shape', sql`${t.contentHash} ~ '^[0-9a-f]{64}$'`),
    check('training_records_expiry', sql`${t.expiresOn} is null or ${t.expiresOn} >= ${t.completedOn}`),
    check(
      'training_records_signed',
      sql`(${t.how} <> 'online' or ${t.signatureId} is not null) and (${t.how} not in ('external', 'imported') or ${t.signatureId} is null) and (${t.how} = 'online') = (${t.recordedSignatureId} is null) and (${t.how} = 'online') = (${t.recordedBy} is null) and (${t.how} = 'external') = (${t.externalIssuer} is not null) and (${t.how} = 'session') = (${t.sessionId} is not null)`,
    ),
    tenantIsolation(),
  ],
);

// A training record made in error, voided: by a manager of the course,
// never by the person it is about, with a reason. Written once.
export const trainingRecordVoids = pgTable(
  'training_record_voids',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    recordId: uuid().notNull(),
    noteId: uuid().notNull(),
    voidedBy: uuid().notNull(),
    signatureId: uuid().notNull(),
    voidedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('training_record_voids_once_key').on(t.tenantId, t.recordId),
    foreignKey({
      name: 'training_record_voids_record_fk',
      columns: [t.tenantId, t.recordId],
      foreignColumns: [trainingRecords.tenantId, trainingRecords.id],
    }),
    foreignKey({
      name: 'training_record_voids_note_fk',
      columns: [t.tenantId, t.noteId],
      foreignColumns: [trainingNotes.tenantId, trainingNotes.id],
    }),
    foreignKey({
      name: 'training_record_voids_by_fk',
      columns: [t.tenantId, t.voidedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'training_record_voids_signature_fk',
      columns: [t.tenantId, t.signatureId],
      foreignColumns: [signatures.tenantId, signatures.id],
    }),
    tenantIsolation(),
  ],
);

export const trainingSessionStatus = pgEnum('training_session_status', ['planned', 'signing', 'held', 'cancelled']);

// One occasion a classroom, on-the-job or blended course is taught
// (docs/specs/training.md, "Sessions"), with its trainers, its time and
// place, and its list. The version taught is fixed when it is planned.
export const trainingSessions = pgTable(
  'training_sessions',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    // `TRS-2027-00012`, never reused.
    reference: text().notNull(),
    courseId: uuid().notNull(),
    versionId: uuid().notNull(),
    // The unit that organizes it, which decides who manages it; null: the
    // whole organization.
    orgUnitId: uuid(),
    startsAt: timestamp({ withTimezone: true }).notNull(),
    endsAt: timestamp({ withTimezone: true }).notNull(),
    place: jsonb().$type<Localized>().notNull(),
    locale: text().notNull(),
    capacity: integer(),
    walkIns: boolean().notNull().default(false),
    status: trainingSessionStatus().notNull().default('planned'),
    // What the QR codes are made from: never sent, never exported.
    checkInSecret: text().notNull(),
    signingOpenedAt: timestamp({ withTimezone: true }),
    // Signing closed by the training check, 2 hours after the end (quality
    // review 5, T13): nobody signs after, the trainer still signs off.
    signingClosedAt: timestamp({ withTimezone: true }),
    signedOffAt: timestamp({ withTimezone: true }),
    signedOffBy: uuid(),
    signatureId: uuid(),
    // SHA-256, hex, of the list the trainer signed.
    listHash: text(),
    cancelledAt: timestamp({ withTimezone: true }),
    cancelNoteId: uuid(),
    createdBy: uuid().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    // Raised by every change, its list's included (409 `stale_session`).
    revision: integer().notNull().default(1),
  },
  (t) => [
    unique('training_sessions_tenant_id_id_key').on(t.tenantId, t.id),
    unique('training_sessions_reference_key').on(t.tenantId, t.reference),
    foreignKey({
      name: 'training_sessions_version_fk',
      columns: [t.tenantId, t.courseId, t.versionId],
      foreignColumns: [trainingCourseVersions.tenantId, trainingCourseVersions.courseId, trainingCourseVersions.id],
    }),
    foreignKey({
      name: 'training_sessions_org_unit_fk',
      columns: [t.tenantId, t.orgUnitId],
      foreignColumns: [orgUnits.tenantId, orgUnits.id],
    }),
    foreignKey({
      name: 'training_sessions_signed_off_by_fk',
      columns: [t.tenantId, t.signedOffBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'training_sessions_signature_fk',
      columns: [t.tenantId, t.signatureId],
      foreignColumns: [signatures.tenantId, signatures.id],
    }),
    foreignKey({
      name: 'training_sessions_cancel_note_fk',
      columns: [t.tenantId, t.cancelNoteId],
      foreignColumns: [trainingNotes.tenantId, trainingNotes.id],
    }),
    foreignKey({
      name: 'training_sessions_created_by_fk',
      columns: [t.tenantId, t.createdBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    index('training_sessions_course_idx').on(t.tenantId, t.courseId, t.startsAt),
    check('training_sessions_times', sql`${t.endsAt} > ${t.startsAt}`),
    check('training_sessions_capacity', sql`${t.capacity} is null or ${t.capacity} between 1 and 1000`),
    check('training_sessions_locale', sql`${t.locale} ~ '^[a-z]{2}$'`),
    check(
      'training_sessions_held',
      sql`(${t.status} = 'held') = (${t.signedOffAt} is not null) and (${t.signedOffAt} is null) = (${t.signatureId} is null) and (${t.signedOffAt} is null) = (${t.listHash} is null) and (${t.signedOffAt} is null) = (${t.signedOffBy} is null)`,
    ),
    check('training_sessions_cancelled', sql`(${t.status} = 'cancelled') = (${t.cancelledAt} is not null and ${t.cancelNoteId} is not null)`),
    check('training_sessions_list_hash_shape', sql`${t.listHash} is null or ${t.listHash} ~ '^[0-9a-f]{64}$'`),
    tenantIsolation(),
  ],
);

// Who teaches a session. Replaced as a whole while it is planned.
export const trainingSessionTrainers = pgTable(
  'training_session_trainers',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    sessionId: uuid().notNull(),
    userId: uuid().notNull(),
  },
  (t) => [
    foreignKey({
      name: 'training_session_trainers_session_fk',
      columns: [t.tenantId, t.sessionId],
      foreignColumns: [trainingSessions.tenantId, trainingSessions.id],
    }),
    foreignKey({
      name: 'training_session_trainers_user_fk',
      columns: [t.tenantId, t.userId],
      foreignColumns: [users.tenantId, users.id],
    }),
    unique('training_session_trainers_once_key').on(t.tenantId, t.sessionId, t.userId),
    index('training_session_trainers_user_idx').on(t.tenantId, t.userId),
    tenantIsolation(),
  ],
);

export const trainingSessionPersonState = pgEnum('training_session_person_state', ['invited', 'attended', 'absent', 'excused', 'not_yet']);

// A session's list: who is asked to come, and, once it is held, how each
// stood. Being on it completes nothing.
export const trainingSessionPeople = pgTable(
  'training_session_people',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    sessionId: uuid().notNull(),
    userId: uuid().notNull(),
    state: trainingSessionPersonState().notNull().default('invited'),
    // Null: a walk-in.
    addedBy: uuid(),
    addedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'training_session_people_session_fk',
      columns: [t.tenantId, t.sessionId],
      foreignColumns: [trainingSessions.tenantId, trainingSessions.id],
    }),
    foreignKey({
      name: 'training_session_people_user_fk',
      columns: [t.tenantId, t.userId],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'training_session_people_added_by_fk',
      columns: [t.tenantId, t.addedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    unique('training_session_people_once_key').on(t.tenantId, t.sessionId, t.userId),
    index('training_session_people_user_idx').on(t.tenantId, t.userId),
    tenantIsolation(),
  ],
);

export const trainingAttendanceHow = pgEnum('training_attendance_how', ['own_device', 'shared_device', 'qr', 'paper']);

// A person's signed attendance at a session, or the trainer's entry from
// the paper sheet. Written once, never changed: a wrong one is struck.
export const trainingAttendance = pgTable(
  'training_attendance',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    sessionId: uuid().notNull(),
    userId: uuid().notNull(),
    how: trainingAttendanceHow().notNull(),
    // The attendee's own signature; null from paper.
    signatureId: uuid(),
    // On a shared device: whose device it was (the trainer's).
    deviceUserId: uuid(),
    // From paper: the sheet, and the trainer who entered it.
    paperReference: text(),
    recordedBy: uuid(),
    signedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('training_attendance_tenant_id_id_key').on(t.tenantId, t.id),
    unique('training_attendance_once_key').on(t.tenantId, t.sessionId, t.userId),
    foreignKey({
      name: 'training_attendance_session_fk',
      columns: [t.tenantId, t.sessionId],
      foreignColumns: [trainingSessions.tenantId, trainingSessions.id],
    }),
    foreignKey({
      name: 'training_attendance_user_fk',
      columns: [t.tenantId, t.userId],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'training_attendance_signature_fk',
      columns: [t.tenantId, t.signatureId],
      foreignColumns: [signatures.tenantId, signatures.id],
    }),
    foreignKey({
      name: 'training_attendance_device_user_fk',
      columns: [t.tenantId, t.deviceUserId],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'training_attendance_recorded_by_fk',
      columns: [t.tenantId, t.recordedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    check(
      'training_attendance_how_shape',
      sql`(${t.how} = 'paper') = (${t.signatureId} is null) and (${t.how} = 'paper') = (${t.paperReference} is not null and ${t.recordedBy} is not null) and (${t.how} = 'shared_device') = (${t.deviceUserId} is not null)`,
    ),
    tenantIsolation(),
  ],
);

// An attendance struck by a trainer before the sign-off, with a reason:
// it stays, and does not count. Written once.
export const trainingAttendanceStrikes = pgTable(
  'training_attendance_strikes',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    attendanceId: uuid().notNull(),
    noteId: uuid().notNull(),
    struckBy: uuid().notNull(),
    struckAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('training_attendance_strikes_once_key').on(t.tenantId, t.attendanceId),
    foreignKey({
      name: 'training_attendance_strikes_attendance_fk',
      columns: [t.tenantId, t.attendanceId],
      foreignColumns: [trainingAttendance.tenantId, trainingAttendance.id],
    }),
    foreignKey({
      name: 'training_attendance_strikes_note_fk',
      columns: [t.tenantId, t.noteId],
      foreignColumns: [trainingNotes.tenantId, trainingNotes.id],
    }),
    foreignKey({
      name: 'training_attendance_strikes_by_fk',
      columns: [t.tenantId, t.struckBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    tenantIsolation(),
  ],
);

// A wrong password or PIN typed on a trainer's shared device for a session:
// at most 10 in 10 minutes, then signing on it waits (429). Written once.
export const trainingSigningFailures = pgTable(
  'training_signing_failures',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    sessionId: uuid().notNull(),
    deviceUserId: uuid().notNull(),
    // Whose password or PIN was tried (security review 26, item 1): at most
    // 3 a person in 10 minutes. Written before the check, as provisional,
    // and taken away when it was right.
    attendeeId: uuid(),
    failedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'training_signing_failures_session_fk',
      columns: [t.tenantId, t.sessionId],
      foreignColumns: [trainingSessions.tenantId, trainingSessions.id],
    }),
    foreignKey({
      name: 'training_signing_failures_device_user_fk',
      columns: [t.tenantId, t.deviceUserId],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'training_signing_failures_attendee_fk',
      columns: [t.tenantId, t.attendeeId],
      foreignColumns: [users.tenantId, users.id],
    }),
    index('training_signing_failures_session_idx').on(t.tenantId, t.sessionId, t.failedAt),
    tenantIsolation(),
  ],
);

// A quiz of a course version (docs/specs/training.md, "Quizzes"): its pass
// mark, attempts and timing. Written while the version is a draft, fixed
// once it is published.
export const trainingQuizzes = pgTable(
  'training_quizzes',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    courseId: uuid().notNull(),
    versionId: uuid().notNull(),
    passMark: integer().notNull().default(80),
    // Null: every question, each attempt.
    questionsPerAttempt: integer(),
    maxAttempts: integer().notNull().default(3),
    waitMinutes: integer().notNull().default(0),
    timeLimitMinutes: integer(),
    updatedBy: uuid().notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('training_quizzes_tenant_id_id_key').on(t.tenantId, t.id),
    unique('training_quizzes_version_key').on(t.tenantId, t.versionId),
    foreignKey({
      name: 'training_quizzes_version_fk',
      columns: [t.tenantId, t.courseId, t.versionId],
      foreignColumns: [trainingCourseVersions.tenantId, trainingCourseVersions.courseId, trainingCourseVersions.id],
    }),
    foreignKey({
      name: 'training_quizzes_updated_by_fk',
      columns: [t.tenantId, t.updatedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    check('training_quizzes_pass_mark', sql`${t.passMark} between 1 and 100`),
    check('training_quizzes_per_attempt', sql`${t.questionsPerAttempt} is null or ${t.questionsPerAttempt} between 1 and 100`),
    check('training_quizzes_attempts', sql`${t.maxAttempts} between 1 and 10`),
    check('training_quizzes_wait', sql`${t.waitMinutes} between 0 and 10080`),
    check('training_quizzes_time_limit', sql`${t.timeLimitMinutes} is null or ${t.timeLimitMinutes} between 1 and 240`),
    tenantIsolation(),
  ],
);

export const trainingQuestionKind = pgEnum('training_question_kind', ['single', 'multiple', 'true_false']);

/** An option of a question: its key, its words per language, and whether it is right. */
export type TrainingOption = { key: string; label: Localized; correct: boolean };

// A question of a quiz. Replaced as a whole while its version is a draft.
export const trainingQuestions = pgTable(
  'training_questions',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    quizId: uuid().notNull(),
    position: integer().notNull(),
    kind: trainingQuestionKind().notNull(),
    prompt: jsonb().$type<Localized>().notNull(),
    options: jsonb().$type<TrainingOption[]>().notNull(),
    explanation: jsonb().$type<Localized>(),
  },
  (t) => [
    unique('training_questions_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'training_questions_quiz_fk',
      columns: [t.tenantId, t.quizId],
      foreignColumns: [trainingQuizzes.tenantId, trainingQuizzes.id],
    }),
    index('training_questions_quiz_idx').on(t.tenantId, t.quizId, t.position),
    tenantIsolation(),
  ],
);

/** What a person answered: for each question asked, the keys chosen. */
export type TrainingAnswers = Record<string, string[]>;

// One attempt at a quiz: the questions drawn and their order, fixed when it
// starts; the answers, the score and whether it passed, written once when
// it is submitted. Kept, whatever its result.
export const trainingQuizAttempts = pgTable(
  'training_quiz_attempts',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    userId: uuid().notNull(),
    quizId: uuid().notNull(),
    courseId: uuid().notNull(),
    number: integer().notNull(),
    questionIds: jsonb().$type<string[]>().notNull(),
    // For each question, its options' keys in the order shown.
    optionOrder: jsonb().$type<Record<string, string[]>>().notNull(),
    locale: text().notNull(),
    startedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    // Null: no time limit.
    deadlineAt: timestamp({ withTimezone: true }),
    submittedAt: timestamp({ withTimezone: true }),
    answers: jsonb().$type<TrainingAnswers>(),
    score: integer(),
    passed: boolean(),
  },
  (t) => [
    unique('training_quiz_attempts_tenant_id_id_key').on(t.tenantId, t.id),
    unique('training_quiz_attempts_number_key').on(t.tenantId, t.userId, t.quizId, t.number),
    foreignKey({
      name: 'training_quiz_attempts_user_fk',
      columns: [t.tenantId, t.userId],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'training_quiz_attempts_quiz_fk',
      columns: [t.tenantId, t.quizId],
      foreignColumns: [trainingQuizzes.tenantId, trainingQuizzes.id],
    }),
    foreignKey({
      name: 'training_quiz_attempts_course_fk',
      columns: [t.tenantId, t.courseId],
      foreignColumns: [trainingCourses.tenantId, trainingCourses.id],
    }),
    index('training_quiz_attempts_person_idx').on(t.tenantId, t.userId, t.courseId),
    check('training_quiz_attempts_number', sql`${t.number} >= 1`),
    check(
      'training_quiz_attempts_submitted',
      sql`(${t.submittedAt} is null) = (${t.score} is null) and (${t.submittedAt} is null) = (${t.passed} is null) and (${t.submittedAt} is null) = (${t.answers} is null)`,
    ),
    check('training_quiz_attempts_score', sql`${t.score} is null or ${t.score} between 0 and 100`),
    tenantIsolation(),
  ],
);

// More attempts given to a person on a course by a manager, with a reason.
// Written once.
export const trainingAttemptGrants = pgTable(
  'training_attempt_grants',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    userId: uuid().notNull(),
    quizId: uuid().notNull(),
    extra: integer().notNull(),
    noteId: uuid().notNull(),
    grantedBy: uuid().notNull(),
    grantedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'training_attempt_grants_user_fk',
      columns: [t.tenantId, t.userId],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'training_attempt_grants_quiz_fk',
      columns: [t.tenantId, t.quizId],
      foreignColumns: [trainingQuizzes.tenantId, trainingQuizzes.id],
    }),
    foreignKey({
      name: 'training_attempt_grants_note_fk',
      columns: [t.tenantId, t.noteId],
      foreignColumns: [trainingNotes.tenantId, trainingNotes.id],
    }),
    foreignKey({
      name: 'training_attempt_grants_by_fk',
      columns: [t.tenantId, t.grantedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    check('training_attempt_grants_extra', sql`${t.extra} between 1 and 10`),
    index('training_attempt_grants_person_idx').on(t.tenantId, t.userId, t.quizId),
    tenantIsolation(),
  ],
);

// Each reminder about a session, claimed once: by kind and the day it is
// about, so that a session moved to another day is reminded again.
export const trainingSessionReminders = pgTable(
  'training_session_reminders',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    sessionId: uuid().notNull(),
    kind: text().notNull(),
    day: date({ mode: 'string' }).notNull(),
    sentAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'training_session_reminders_session_fk',
      columns: [t.tenantId, t.sessionId],
      foreignColumns: [trainingSessions.tenantId, trainingSessions.id],
    }),
    unique('training_session_reminders_once_key').on(t.tenantId, t.kind, t.sessionId, t.day),
    check('training_session_reminders_kind', sql`${t.kind} in ('tomorrow', 'not_signed_off')`),
    tenantIsolation(),
  ],
);

// The online part of a blended course, completed and signed by the person
// (quality review 5, T8): it completes nothing by itself; the session's
// record names it. Written once.
export const trainingOnlineParts = pgTable(
  'training_online_parts',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    userId: uuid().notNull(),
    courseId: uuid().notNull(),
    versionId: uuid().notNull(),
    signatureId: uuid().notNull(),
    completedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('training_online_parts_once_key').on(t.tenantId, t.userId, t.versionId),
    foreignKey({
      name: 'training_online_parts_user_fk',
      columns: [t.tenantId, t.userId],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'training_online_parts_version_fk',
      columns: [t.tenantId, t.courseId, t.versionId],
      foreignColumns: [trainingCourseVersions.tenantId, trainingCourseVersions.courseId, trainingCourseVersions.id],
    }),
    foreignKey({
      name: 'training_online_parts_signature_fk',
      columns: [t.tenantId, t.signatureId],
      foreignColumns: [signatures.tenantId, signatures.id],
    }),
    tenantIsolation(),
  ],
);

// The weekly escalation of a client, claimed once per ISO week.
export const trainingWeeklyDigests = pgTable(
  'training_weekly_digests',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    // `2026-W48`.
    week: text().notNull(),
    sentAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('training_weekly_digests_once_key').on(t.tenantId, t.week),
    check('training_weekly_digests_week', sql`${t.week} ~ '^[0-9]{4}-W[0-9]{2}$'`),
    tenantIsolation(),
  ],
);

// ---------------------------------------------------------------------------
// Investigations and root cause analysis (docs/specs/investigations.md).

// The module's settings. No row: the starting values.
export const investigationSettings = pgTable(
  'investigation_settings',
  {
    tenantId: uuid()
      .primaryKey()
      .references(() => tenants.id),
    // A sentinel event's RCA within these days of the flag; any other
    // within these days of opening (decision 7). At most 45 (quality review
    // 7, decision 2): a longer one would make "sentinel RCA on time" mean
    // nothing.
    sentinelDays: integer().notNull().default(45),
    otherDays: integer().notNull().default(60),
    // Managers are told of a sentinel event with no investigation this many
    // days after it was reported (quality review 6, I1).
    untrackedAlertDays: integer().notNull().default(7),
    revision: integer().notNull().default(1),
    updatedBy: uuid(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'investigation_settings_updated_by_fk',
      columns: [t.tenantId, t.updatedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    // The profile's own cap is checked by the API: 45 for a hospital, 90 for
    // information security (industry profiles, decision 3).
    check('investigation_settings_days', sql`${t.sentinelDays} between 1 and 90 and ${t.otherDays} between 1 and 365`),
    check('investigation_settings_untracked_days', sql`${t.untrackedAlertDays} between 1 and 90`),
    tenantIsolation(),
  ],
);

export const investigationStatus = pgEnum('investigation_status', ['open', 'in_review', 'approved', 'cancelled']);

// One investigation: of a unit (the first incident's; null: the whole
// organization), with a lead, a due day, and later its analysis and
// report. Cancelled with a reason, never deleted.
export const investigations = pgTable(
  'investigations',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    // `INV-2026-00012`, never reused.
    reference: text().notNull(),
    title: jsonb().$type<Localized>().notNull(),
    orgUnitId: uuid(),
    leadId: uuid().notNull(),
    status: investigationStatus().notNull().default('open'),
    // Whether any incident it covers is a sentinel event.
    sentinel: boolean().notNull().default(false),
    // A day on the client's calendar; the first one is kept.
    dueOn: date({ mode: 'string' }).notNull(),
    originalDueOn: date({ mode: 'string' }).notNull(),
    openedBy: uuid().notNull(),
    openedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    cancelledAt: timestamp({ withTimezone: true }),
    cancelledBy: uuid(),
    cancelReason: text(),
    // The report's draft (step 4): written by the team and managers while
    // open; what is submitted is kept in `investigation_reports`.
    summary: jsonb().$type<Localized>(),
    findings: jsonb().$type<Localized>(),
    conclusions: jsonb().$type<Localized>(),
    // A sentinel event's deadline: the day it was reported plus the
    // sentinel days, the earliest of the events it covers (quality review 6,
    // I1, decision Q2). Never moved: lateness is judged against it whatever
    // the due day is moved to. Null when it covers none.
    sentinelDueOn: date({ mode: 'string' }),
    // The sentinel days in force when it first covered a sentinel event,
    // kept: a later change of the setting moves no open investigation's
    // deadline (security review 29, M2). A trigger refuses a later
    // `sentinel_due_on` while it stays a sentinel event's, and any change
    // of these days once set.
    sentinelDays: integer(),
    // Stated in the draft and signed with the report (quality review 6, I2,
    // decision Q5): why a root cause has no recommendation, and why a
    // sentinel event's has no stronger or intermediate action.
    noRecommendationReason: jsonb().$type<Localized>(),
    noStrongActionReason: jsonb().$type<Localized>(),
    approvedAt: timestamp({ withTimezone: true }),
    revision: integer().notNull().default(1),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('investigations_tenant_id_id_key').on(t.tenantId, t.id),
    unique('investigations_reference_key').on(t.tenantId, t.reference),
    foreignKey({
      name: 'investigations_org_unit_fk',
      columns: [t.tenantId, t.orgUnitId],
      foreignColumns: [orgUnits.tenantId, orgUnits.id],
    }),
    foreignKey({
      name: 'investigations_lead_fk',
      columns: [t.tenantId, t.leadId],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'investigations_opened_by_fk',
      columns: [t.tenantId, t.openedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'investigations_cancelled_by_fk',
      columns: [t.tenantId, t.cancelledBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    check('investigations_reference_shape', sql`${t.reference} ~ '^INV-[0-9]{4}-[0-9]{5,}$'`),
    check(
      'investigations_cancelled',
      sql`(${t.status} = 'cancelled') = (${t.cancelledAt} is not null and ${t.cancelledBy} is not null and ${t.cancelReason} is not null)`,
    ),
    check('investigations_cancel_reason', sql`${t.cancelReason} is null or length(${t.cancelReason}) between 1 and 2000`),
    check('investigations_sentinel_days', sql`${t.sentinelDays} is null or ${t.sentinelDays} between 1 and 365`),
    index('investigations_unit_idx').on(t.tenantId, t.orgUnitId, t.status),
    tenantIsolation(),
  ],
);

export const investigationMemberRole = pgEnum('investigation_member_role', ['lead', 'member']);

// Who is on an investigation's team, and was: a member taken off is kept,
// with when (decision 4). One lead at a time.
export const investigationMembers = pgTable(
  'investigation_members',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    investigationId: uuid().notNull(),
    userId: uuid().notNull(),
    role: investigationMemberRole().notNull(),
    addedBy: uuid().notNull(),
    addedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    removedAt: timestamp({ withTimezone: true }),
    removedBy: uuid(),
  },
  (t) => [
    foreignKey({
      name: 'investigation_members_investigation_fk',
      columns: [t.tenantId, t.investigationId],
      foreignColumns: [investigations.tenantId, investigations.id],
    }),
    foreignKey({
      name: 'investigation_members_user_fk',
      columns: [t.tenantId, t.userId],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'investigation_members_added_by_fk',
      columns: [t.tenantId, t.addedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'investigation_members_removed_by_fk',
      columns: [t.tenantId, t.removedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    uniqueIndex('investigation_members_current_key')
      .on(t.tenantId, t.investigationId, t.userId)
      .where(sql`${t.removedAt} is null`),
    uniqueIndex('investigation_members_one_lead')
      .on(t.tenantId, t.investigationId)
      .where(sql`${t.removedAt} is null and ${t.role} = 'lead'`),
    index('investigation_members_user_idx').on(t.tenantId, t.userId).where(sql`${t.removedAt} is null`),
    check('investigation_members_removed', sql`(${t.removedAt} is null) = (${t.removedBy} is null)`),
    tenantIsolation(),
  ],
);

// The incidents an investigation covers, and covered: one taken off is
// kept, with when. An incident is in at most one open investigation (the
// service keeps that, under the incident's lock).
export const investigationIncidents = pgTable(
  'investigation_incidents',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    investigationId: uuid().notNull(),
    incidentId: uuid().notNull(),
    linkedBy: uuid().notNull(),
    linkedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    unlinkedAt: timestamp({ withTimezone: true }),
    unlinkedBy: uuid(),
  },
  (t) => [
    foreignKey({
      name: 'investigation_incidents_investigation_fk',
      columns: [t.tenantId, t.investigationId],
      foreignColumns: [investigations.tenantId, investigations.id],
    }),
    foreignKey({
      name: 'investigation_incidents_incident_fk',
      columns: [t.tenantId, t.incidentId],
      foreignColumns: [incidents.tenantId, incidents.id],
    }),
    foreignKey({
      name: 'investigation_incidents_linked_by_fk',
      columns: [t.tenantId, t.linkedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'investigation_incidents_unlinked_by_fk',
      columns: [t.tenantId, t.unlinkedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    uniqueIndex('investigation_incidents_current_key')
      .on(t.tenantId, t.investigationId, t.incidentId)
      .where(sql`${t.unlinkedAt} is null`),
    index('investigation_incidents_incident_idx').on(t.tenantId, t.incidentId).where(sql`${t.unlinkedAt} is null`),
    check('investigation_incidents_unlinked', sql`(${t.unlinkedAt} is null) = (${t.unlinkedBy} is null)`),
    tenantIsolation(),
  ],
);

// The analysis of an investigation (docs/specs/investigations.md, step 2).
// Each entry is written while the investigation is open, by its team or a
// manager; taken off with when and by whom, never deleted.
const analysisColumns = {
  id: uuid().primaryKey().defaultRandom(),
  tenantId: uuid()
    .notNull()
    .references(() => tenants.id),
  investigationId: uuid().notNull(),
  writtenBy: uuid().notNull(),
  writtenAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  removedAt: timestamp({ withTimezone: true }),
  removedBy: uuid(),
  revision: integer().notNull().default(1),
};

export const investigationTimelineSource = pgEnum('investigation_timeline_source', ['statement', 'record', 'observation']);

// The timeline: what happened, when, and where that is known from.
export const investigationTimeline = pgTable(
  'investigation_timeline',
  {
    ...analysisColumns,
    at: timestamp({ withTimezone: true }).notNull(),
    // Known to the day, or to the minute.
    precision: text().notNull(),
    text: jsonb().$type<Localized>().notNull(),
    source: investigationTimelineSource().notNull(),
  },
  (t) => [
    unique('investigation_timeline_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'investigation_timeline_investigation_fk',
      columns: [t.tenantId, t.investigationId],
      foreignColumns: [investigations.tenantId, investigations.id],
    }),
    foreignKey({ name: 'investigation_timeline_written_by_fk', columns: [t.tenantId, t.writtenBy], foreignColumns: [users.tenantId, users.id] }),
    foreignKey({ name: 'investigation_timeline_removed_by_fk', columns: [t.tenantId, t.removedBy], foreignColumns: [users.tenantId, users.id] }),
    index('investigation_timeline_investigation_idx').on(t.tenantId, t.investigationId, t.at),
    check('investigation_timeline_precision', sql`${t.precision} in ('day', 'minute')`),
    check('investigation_timeline_removed', sql`(${t.removedAt} is null) = (${t.removedBy} is null)`),
    tenantIsolation(),
  ],
);

export const investigationNoteKind = pgEnum('investigation_note_kind', ['interview', 'evidence', 'observation', 'meeting']);

// Notes: interviews, evidence (by reference: no files), observations,
// meetings. For the team and the managers only (decision 8).
export const investigationNotes = pgTable(
  'investigation_notes',
  {
    ...analysisColumns,
    kind: investigationNoteKind().notNull(),
    text: jsonb().$type<Localized>().notNull(),
    // Where the evidence is kept, and by whom.
    evidenceReference: text(),
    // Corrected with a reason: the last correction's.
    correctedAt: timestamp({ withTimezone: true }),
    correctedBy: uuid(),
    correctionReason: text(),
  },
  (t) => [
    unique('investigation_notes_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'investigation_notes_investigation_fk',
      columns: [t.tenantId, t.investigationId],
      foreignColumns: [investigations.tenantId, investigations.id],
    }),
    foreignKey({ name: 'investigation_notes_written_by_fk', columns: [t.tenantId, t.writtenBy], foreignColumns: [users.tenantId, users.id] }),
    foreignKey({ name: 'investigation_notes_removed_by_fk', columns: [t.tenantId, t.removedBy], foreignColumns: [users.tenantId, users.id] }),
    foreignKey({ name: 'investigation_notes_corrected_by_fk', columns: [t.tenantId, t.correctedBy], foreignColumns: [users.tenantId, users.id] }),
    check('investigation_notes_corrected', sql`(${t.correctedAt} is null) = (${t.correctedBy} is null) and (${t.correctedAt} is null) = (${t.correctionReason} is null)`),
    check(
      'investigation_notes_one_language',
      sql`(${t.text} ? 'en')::int + (${t.text} ? 'ar')::int + (${t.text} ? 'fr')::int = 1 and ${t.text} - 'en' - 'ar' - 'fr' = '{}'::jsonb`,
    ),
    index('investigation_notes_investigation_idx').on(t.tenantId, t.investigationId),
    check('investigation_notes_reference', sql`${t.evidenceReference} is null or length(${t.evidenceReference}) between 1 and 500`),
    check('investigation_notes_removed', sql`(${t.removedAt} is null) = (${t.removedBy} is null)`),
    tenantIsolation(),
  ],
);

// A chain of 5 Whys: a problem and up to seven answers, in order.
export const investigationWhyChains = pgTable(
  'investigation_why_chains',
  {
    ...analysisColumns,
    problem: jsonb().$type<Localized>().notNull(),
    whys: jsonb().$type<Localized[]>().notNull(),
    position: integer().notNull(),
  },
  (t) => [
    unique('investigation_why_chains_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'investigation_why_chains_investigation_fk',
      columns: [t.tenantId, t.investigationId],
      foreignColumns: [investigations.tenantId, investigations.id],
    }),
    foreignKey({ name: 'investigation_why_chains_written_by_fk', columns: [t.tenantId, t.writtenBy], foreignColumns: [users.tenantId, users.id] }),
    foreignKey({ name: 'investigation_why_chains_removed_by_fk', columns: [t.tenantId, t.removedBy], foreignColumns: [users.tenantId, users.id] }),
    check('investigation_why_chains_count', sql`jsonb_array_length(${t.whys}) between 1 and 7`),
    check('investigation_why_chains_removed', sql`(${t.removedAt} is null) = (${t.removedBy} is null)`),
    tenantIsolation(),
  ],
);

// The fishbone's categories: the starting ones (by code), and the team's own.
export const investigationCategories = pgTable(
  'investigation_categories',
  {
    ...analysisColumns,
    // The starting category's code; null for the team's own.
    code: text(),
    // The team's own category's name; a starting one is worded by its code.
    name: jsonb().$type<Localized>(),
    position: integer().notNull(),
  },
  (t) => [
    unique('investigation_categories_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'investigation_categories_investigation_fk',
      columns: [t.tenantId, t.investigationId],
      foreignColumns: [investigations.tenantId, investigations.id],
    }),
    foreignKey({ name: 'investigation_categories_written_by_fk', columns: [t.tenantId, t.writtenBy], foreignColumns: [users.tenantId, users.id] }),
    foreignKey({ name: 'investigation_categories_removed_by_fk', columns: [t.tenantId, t.removedBy], foreignColumns: [users.tenantId, users.id] }),
    check('investigation_categories_named', sql`(${t.code} is null) <> (${t.name} is null)`),
    check(
      'investigation_categories_code',
      sql`${t.code} is null or ${t.code} in ('people', 'tasks', 'equipment', 'environment', 'organization', 'communication', 'person_served')`,
    ),
    uniqueIndex('investigation_categories_code_key').on(t.tenantId, t.investigationId, t.code).where(sql`${t.code} is not null and ${t.removedAt} is null`),
    check('investigation_categories_removed', sql`(${t.removedAt} is null) = (${t.removedBy} is null)`),
    tenantIsolation(),
  ],
);

export const investigationCauseClass = pgEnum('investigation_cause_class', ['none', 'contributing', 'root']);

// A cause: under a fishbone category, or from a chain of whys, or on its
// own; marked as a contributing factor or a root cause (decision 12).
export const investigationCauses = pgTable(
  'investigation_causes',
  {
    ...analysisColumns,
    categoryId: uuid(),
    chainId: uuid(),
    text: jsonb().$type<Localized>().notNull(),
    classification: investigationCauseClass().notNull().default('none'),
  },
  (t) => [
    unique('investigation_causes_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'investigation_causes_investigation_fk',
      columns: [t.tenantId, t.investigationId],
      foreignColumns: [investigations.tenantId, investigations.id],
    }),
    foreignKey({ name: 'investigation_causes_category_fk', columns: [t.tenantId, t.categoryId], foreignColumns: [investigationCategories.tenantId, investigationCategories.id] }),
    foreignKey({ name: 'investigation_causes_chain_fk', columns: [t.tenantId, t.chainId], foreignColumns: [investigationWhyChains.tenantId, investigationWhyChains.id] }),
    foreignKey({ name: 'investigation_causes_written_by_fk', columns: [t.tenantId, t.writtenBy], foreignColumns: [users.tenantId, users.id] }),
    foreignKey({ name: 'investigation_causes_removed_by_fk', columns: [t.tenantId, t.removedBy], foreignColumns: [users.tenantId, users.id] }),
    index('investigation_causes_investigation_idx').on(t.tenantId, t.investigationId),
    check('investigation_causes_removed', sql`(${t.removedAt} is null) = (${t.removedBy} is null)`),
    tenantIsolation(),
  ],
);

// Recommendations (docs/specs/investigations.md, step 3, decision 13): what
// the team proposes against its causes, with a strength, an optional place
// in the hierarchy of controls, a proposed owner and due day; made into an
// action of the shared engine by a manager (`action_id`, once).
export const investigationRecommendations = pgTable(
  'investigation_recommendations',
  {
    ...analysisColumns,
    text: jsonb().$type<Localized>().notNull(),
    strength: actionStrength().notNull(),
    hierarchy: actionHierarchy(),
    proposedOwnerId: uuid(),
    proposedDueOn: date({ mode: 'string' }),
    actionId: uuid(),
    position: integer().notNull(),
  },
  (t) => [
    unique('investigation_recommendations_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'investigation_recommendations_investigation_fk',
      columns: [t.tenantId, t.investigationId],
      foreignColumns: [investigations.tenantId, investigations.id],
    }),
    foreignKey({ name: 'investigation_recommendations_owner_fk', columns: [t.tenantId, t.proposedOwnerId], foreignColumns: [users.tenantId, users.id] }),
    foreignKey({ name: 'investigation_recommendations_action_fk', columns: [t.tenantId, t.actionId], foreignColumns: [actions.tenantId, actions.id] }),
    foreignKey({ name: 'investigation_recommendations_written_by_fk', columns: [t.tenantId, t.writtenBy], foreignColumns: [users.tenantId, users.id] }),
    foreignKey({ name: 'investigation_recommendations_removed_by_fk', columns: [t.tenantId, t.removedBy], foreignColumns: [users.tenantId, users.id] }),
    uniqueIndex('investigation_recommendations_action_key').on(t.tenantId, t.actionId),
    index('investigation_recommendations_investigation_idx').on(t.tenantId, t.investigationId),
    check('investigation_recommendations_removed', sql`(${t.removedAt} is null) = (${t.removedBy} is null)`),
    // A recommendation made into an action stays.
    check('investigation_recommendations_kept', sql`${t.actionId} is null or ${t.removedAt} is null`),
    tenantIsolation(),
  ],
);

// The causes a recommendation answers.
export const investigationRecommendationCauses = pgTable(
  'investigation_recommendation_causes',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    recommendationId: uuid().notNull(),
    causeId: uuid().notNull(),
  },
  (t) => [
    unique('investigation_recommendation_causes_key').on(t.tenantId, t.recommendationId, t.causeId),
    foreignKey({
      name: 'investigation_recommendation_causes_recommendation_fk',
      columns: [t.tenantId, t.recommendationId],
      foreignColumns: [investigationRecommendations.tenantId, investigationRecommendations.id],
    }),
    foreignKey({
      name: 'investigation_recommendation_causes_cause_fk',
      columns: [t.tenantId, t.causeId],
      foreignColumns: [investigationCauses.tenantId, investigationCauses.id],
    }),
    index('investigation_recommendation_causes_cause_idx').on(t.tenantId, t.causeId),
    tenantIsolation(),
  ],
);

export const investigationReportStatus = pgEnum('investigation_report_status', ['in_review', 'approved', 'returned']);

// A report as submitted (docs/specs/investigations.md, step 4, decision 14):
// its content fixed and hashed, taken through the approval route
// `investigation` (the run's subject). Returned, the team changes the
// draft and submits again: a new row. Never changed but for its outcome.
export const investigationReports = pgTable(
  'investigation_reports',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    investigationId: uuid().notNull(),
    // 1 for the first submission, then 2, ...
    number: integer().notNull(),
    content: jsonb().notNull(),
    // SHA-256, hex, of the canonical JSON of `content` (approvals/signatures.ts).
    contentHash: text().notNull(),
    submittedBy: uuid().notNull(),
    submittedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    runId: uuid().notNull(),
    // Everyone who prepared it, as at its submission (security review 28,
    // M2): its team past and present, whoever wrote, changed or took off
    // an entry of its analysis or a recommendation, saved its draft, or
    // submitted it. None of them decides a step of it.
    preparedBy: uuid().array().notNull(),
    status: investigationReportStatus().notNull().default('in_review'),
    decidedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    unique('investigation_reports_tenant_id_id_key').on(t.tenantId, t.id),
    unique('investigation_reports_number_key').on(t.tenantId, t.investigationId, t.number),
    foreignKey({
      name: 'investigation_reports_investigation_fk',
      columns: [t.tenantId, t.investigationId],
      foreignColumns: [investigations.tenantId, investigations.id],
    }),
    foreignKey({ name: 'investigation_reports_submitted_by_fk', columns: [t.tenantId, t.submittedBy], foreignColumns: [users.tenantId, users.id] }),
    foreignKey({ name: 'investigation_reports_run_fk', columns: [t.tenantId, t.runId], foreignColumns: [approvalRuns.tenantId, approvalRuns.id] }),
    check('investigation_reports_hash_shape', sql`${t.contentHash} ~ '^[0-9a-f]{64}$'`),
    check('investigation_reports_decided', sql`(${t.status} = 'in_review') = (${t.decidedAt} is null)`),
    // One report in review at a time.
    uniqueIndex('investigation_reports_one_in_review').on(t.tenantId, t.investigationId).where(sql`${t.status} = 'in_review'`),
    tenantIsolation(),
  ],
);

// A reason for moving an investigation's due day (security review 27, L1):
// kept, with who moved it from when to when; never changed.
export const investigationDueChanges = pgTable(
  'investigation_due_changes',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    investigationId: uuid().notNull(),
    fromOn: date({ mode: 'string' }).notNull(),
    toOn: date({ mode: 'string' }).notNull(),
    reason: text().notNull(),
    changedBy: uuid().notNull(),
    changedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('investigation_due_changes_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'investigation_due_changes_investigation_fk',
      columns: [t.tenantId, t.investigationId],
      foreignColumns: [investigations.tenantId, investigations.id],
    }),
    foreignKey({ name: 'investigation_due_changes_changed_by_fk', columns: [t.tenantId, t.changedBy], foreignColumns: [users.tenantId, users.id] }),
    check('investigation_due_changes_reason', sql`length(${t.reason}) between 1 and 2000`),
    index('investigation_due_changes_investigation_idx').on(t.tenantId, t.investigationId),
    tenantIsolation(),
  ],
);

// Deadline reminders sent (step 5, decision 7): each kind once per due day,
// claimed by its row in the transaction that writes its notifications.
export const investigationReminders = pgTable(
  'investigation_reminders',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    investigationId: uuid().notNull(),
    kind: text().notNull(),
    dueOn: date({ mode: 'string' }).notNull(),
    sentAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'investigation_reminders_investigation_fk',
      columns: [t.tenantId, t.investigationId],
      foreignColumns: [investigations.tenantId, investigations.id],
    }),
    unique('investigation_reminders_once_key').on(t.tenantId, t.kind, t.investigationId, t.dueOn),
    check('investigation_reminders_kind', sql`${t.kind} in ('due_soon', 'overdue')`),
    tenantIsolation(),
  ],
);

// The weekly count of overdue investigations sent to managers: once a week.
export const investigationWeeklyDigests = pgTable(
  'investigation_weekly_digests',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    // `2026-W48`.
    week: text().notNull(),
    sentAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('investigation_weekly_digests_once_key').on(t.tenantId, t.week),
    check('investigation_weekly_digests_week', sql`${t.week} ~ '^[0-9]{4}-W[0-9]{2}$'`),
    tenantIsolation(),
  ],
);

// A note's earlier text, kept when it is corrected (security review 28,
// L3): insert-only.
export const investigationNoteVersions = pgTable(
  'investigation_note_versions',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    noteId: uuid().notNull(),
    text: jsonb().$type<Localized>().notNull(),
    evidenceReference: text(),
    // The note's revision this text was.
    revision: integer().notNull(),
    replacedBy: uuid().notNull(),
    replacedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ name: 'investigation_note_versions_note_fk', columns: [t.tenantId, t.noteId], foreignColumns: [investigationNotes.tenantId, investigationNotes.id] }),
    foreignKey({ name: 'investigation_note_versions_replaced_by_fk', columns: [t.tenantId, t.replacedBy], foreignColumns: [users.tenantId, users.id] }),
    unique('investigation_note_versions_once_key').on(t.tenantId, t.noteId, t.revision),
    tenantIsolation(),
  ],
);

// A sentinel event with no investigation, told to the managers once
// (quality review 6, I1): claimed by its row in the transaction that writes
// the notifications.
export const investigationSentinelAlerts = pgTable(
  'investigation_sentinel_alerts',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    incidentId: uuid().notNull(),
    // `untracked`: some days after it was reported; `past_deadline`: once
    // its deadline passed (quality review 7). Each once per incident.
    stage: text().notNull().default('untracked'),
    sentAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ name: 'investigation_sentinel_alerts_incident_fk', columns: [t.tenantId, t.incidentId], foreignColumns: [incidents.tenantId, incidents.id] }),
    unique('investigation_sentinel_alerts_stage_key').on(t.tenantId, t.incidentId, t.stage),
    check('investigation_sentinel_alerts_stage', sql`${t.stage} in ('untracked', 'past_deadline')`),
    tenantIsolation(),
  ],
);

/**
 * The records a committee minute item discussed (quality review 8,
 * should-fix 2): an incident, an investigation or a risk, chosen by the
 * minutes' preparer among the records they may read, with its reference as
 * it was then. Part of the signed minutes once signed, and frozen with them
 * (`committee_minutes_open`). Shown back on each record as "discussed at"
 * to whoever reads both.
 */
export const committeeItemRecords = pgTable(
  'committee_item_records',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    meetingId: uuid().notNull(),
    itemId: uuid().notNull(),
    position: integer().notNull(),
    recordType: text().notNull(),
    incidentId: uuid(),
    investigationId: uuid(),
    riskId: uuid(),
    // The record's reference when it was named: what a reader who cannot
    // open the record is shown.
    reference: text().notNull(),
    addedBy: uuid().notNull(),
    addedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('committee_item_records_tenant_id_id_key').on(t.tenantId, t.id),
    unique('committee_item_records_once_key').on(t.tenantId, t.itemId, t.reference),
    foreignKey({ name: 'committee_item_records_item_fk', columns: [t.tenantId, t.meetingId, t.itemId], foreignColumns: [committeeMinuteItems.tenantId, committeeMinuteItems.meetingId, committeeMinuteItems.id] }),
    foreignKey({ name: 'committee_item_records_incident_fk', columns: [t.tenantId, t.incidentId], foreignColumns: [incidents.tenantId, incidents.id] }),
    foreignKey({ name: 'committee_item_records_investigation_fk', columns: [t.tenantId, t.investigationId], foreignColumns: [investigations.tenantId, investigations.id] }),
    foreignKey({ name: 'committee_item_records_risk_fk', columns: [t.tenantId, t.riskId], foreignColumns: [risks.tenantId, risks.id] }),
    foreignKey({ name: 'committee_item_records_added_by_fk', columns: [t.tenantId, t.addedBy], foreignColumns: [users.tenantId, users.id] }),
    check(
      'committee_item_records_one_record',
      sql`(${t.recordType} = 'incident' and ${t.incidentId} is not null and ${t.investigationId} is null and ${t.riskId} is null)
        or (${t.recordType} = 'investigation' and ${t.investigationId} is not null and ${t.incidentId} is null and ${t.riskId} is null)
        or (${t.recordType} = 'risk' and ${t.riskId} is not null and ${t.incidentId} is null and ${t.investigationId} is null)`,
    ),
    index('committee_item_records_incident_idx').on(t.tenantId, t.incidentId),
    index('committee_item_records_investigation_idx').on(t.tenantId, t.investigationId),
    index('committee_item_records_risk_idx').on(t.tenantId, t.riskId),
    tenantIsolation(),
  ],
);

// Third-party service providers (docs/specs/third-party-providers.md,
// PCI DSS 12.8): the register, each provider's responsibility matrix, and
// its yearly reviews, never changed once written. Module `providers`.
export const providers = pgTable(
  'providers',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    // TPP-2026-00001, from reference_counters. Never reused.
    reference: text().notNull(),
    name: jsonb().$type<Localized>().notNull(),
    services: jsonb().$type<Localized>().notNull(),
    // `handles` account data, or `could_affect` its security (12.8.1).
    accountData: text().notNull(),
    status: text().notNull(),
    ownerId: uuid().notNull(),
    dueDiligenceOn: date({ mode: 'string' }),
    dueDiligenceNote: jsonb().$type<Localized>(),
    // The written acknowledgement of responsibility (12.8.2).
    writtenAcknowledgement: boolean().notNull().default(false),
    agreementSignedOn: date({ mode: 'string' }),
    agreementReference: text(),
    // How its PCI DSS compliance is shown: an AOC, the client's own
    // assessment, or not at all (12.8.4).
    compliance: text().notNull().default('not_assessed'),
    aocDate: date({ mode: 'string' }),
    aocExpiresOn: date({ mode: 'string' }),
    nextReviewOn: date({ mode: 'string' }),
    endedOn: date({ mode: 'string' }),
    endedReason: jsonb().$type<Localized>(),
    revision: integer().notNull().default(1),
    createdBy: uuid().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('providers_tenant_id_id_key').on(t.tenantId, t.id),
    unique('providers_reference_key').on(t.tenantId, t.reference),
    foreignKey({ name: 'providers_owner_fk', columns: [t.tenantId, t.ownerId], foreignColumns: [users.tenantId, users.id] }),
    foreignKey({ name: 'providers_created_by_fk', columns: [t.tenantId, t.createdBy], foreignColumns: [users.tenantId, users.id] }),
    check('providers_account_data', sql`${t.accountData} in ('handles', 'could_affect')`),
    check('providers_status', sql`${t.status} in ('onboarding', 'active', 'ended')`),
    check('providers_compliance', sql`${t.compliance} in ('aoc', 'in_client_assessment', 'not_assessed')`),
    check('providers_ended', sql`(${t.status} = 'ended') = (${t.endedOn} is not null)`),
    check('providers_aoc', sql`${t.compliance} = 'aoc' or (${t.aocDate} is null and ${t.aocExpiresOn} is null)`),
    check('providers_aoc_dates', sql`${t.aocExpiresOn} is null or ${t.aocDate} is null or ${t.aocExpiresOn} > ${t.aocDate}`),
    index('providers_aoc_expires_idx').on(t.tenantId, t.aocExpiresOn),
    index('providers_next_review_idx').on(t.tenantId, t.nextReviewOn),
    tenantIsolation(),
  ],
);

export const providerResponsibilities = pgTable(
  'provider_responsibilities',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    providerId: uuid().notNull(),
    // A PCI DSS principal requirement, '1' to '12'.
    requirement: text().notNull(),
    responsibility: text().notNull(),
    note: jsonb().$type<Localized>(),
  },
  (t) => [
    unique('provider_responsibilities_once_key').on(t.tenantId, t.providerId, t.requirement),
    foreignKey({ name: 'provider_responsibilities_provider_fk', columns: [t.tenantId, t.providerId], foreignColumns: [providers.tenantId, providers.id] }),
    check('provider_responsibilities_requirement', sql`${t.requirement} in ('1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12')`),
    check('provider_responsibilities_responsibility', sql`${t.responsibility} in ('provider', 'client', 'shared', 'not_applicable')`),
    tenantIsolation(),
  ],
);

export const providerReviews = pgTable(
  'provider_reviews',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    providerId: uuid().notNull(),
    reviewedOn: date({ mode: 'string' }).notNull(),
    outcome: text().notNull(),
    aocDate: date({ mode: 'string' }),
    aocExpiresOn: date({ mode: 'string' }),
    note: jsonb().$type<Localized>(),
    reviewedBy: uuid().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('provider_reviews_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({ name: 'provider_reviews_provider_fk', columns: [t.tenantId, t.providerId], foreignColumns: [providers.tenantId, providers.id] }),
    foreignKey({ name: 'provider_reviews_reviewed_by_fk', columns: [t.tenantId, t.reviewedBy], foreignColumns: [users.tenantId, users.id] }),
    check('provider_reviews_outcome', sql`${t.outcome} in ('compliant', 'not_compliant', 'no_evidence')`),
    index('provider_reviews_provider_idx').on(t.tenantId, t.providerId),
    tenantIsolation(),
  ],
);

// Each reminder claimed once: its kind, the provider, and the date it is
// about (the AOC's expiry, the review day), so a new date reminds again.
export const providerReminders = pgTable(
  'provider_reminders',
  {
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    kind: text().notNull(),
    providerId: uuid().notNull(),
    about: date({ mode: 'string' }).notNull(),
    sentAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'provider_reminders_pkey', columns: [t.tenantId, t.kind, t.providerId, t.about] }),
    foreignKey({ name: 'provider_reminders_provider_fk', columns: [t.tenantId, t.providerId], foreignColumns: [providers.tenantId, providers.id] }),
    check('provider_reminders_kind', sql`${t.kind} in ('aoc_expiring', 'aoc_expired', 'review_due', 'review_overdue')`),
    tenantIsolation(),
  ],
);


// The compliance calendar (docs/specs/compliance-calendar.md): a recurring
// control check, with a performer and an independent reviewer who is never
// the performer; never deleted, ended with a reason.
export const controlChecks = pgTable(
  'control_checks',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    // `CHK-2026-00001`, never reused.
    reference: text().notNull(),
    title: jsonb().$type<Localized>().notNull(),
    description: jsonb().$type<Localized>(),
    // PCI DSS requirement references, such as `12.4.2`.
    requirements: text().array().notNull().default(sql`'{}'::text[]`),
    // The starter check it was brought in from, if any.
    starterCode: text(),
    frequencyMonths: integer().notNull(),
    performerId: uuid().notNull(),
    reviewerId: uuid().notNull(),
    nextDueOn: date({ mode: 'string' }),
    active: boolean().notNull().default(true),
    endedAt: timestamp({ withTimezone: true }),
    endedReason: jsonb().$type<Localized>(),
    revision: integer().notNull().default(1),
    createdBy: uuid().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('control_checks_tenant_id_id_key').on(t.tenantId, t.id),
    unique('control_checks_reference_key').on(t.tenantId, t.reference),
    foreignKey({ name: 'control_checks_performer_fk', columns: [t.tenantId, t.performerId], foreignColumns: [users.tenantId, users.id] }),
    foreignKey({ name: 'control_checks_reviewer_fk', columns: [t.tenantId, t.reviewerId], foreignColumns: [users.tenantId, users.id] }),
    foreignKey({ name: 'control_checks_created_by_fk', columns: [t.tenantId, t.createdBy], foreignColumns: [users.tenantId, users.id] }),
    check('control_checks_reference_shape', sql`${t.reference} ~ '^CHK-[0-9]{4}-[0-9]{5,}$'`),
    check('control_checks_frequency', sql`${t.frequencyMonths} between 1 and 60`),
    // Independence (PCI DSS 12.4.2): the reviewer is never the performer.
    check('control_checks_independent', sql`${t.reviewerId} <> ${t.performerId}`),
    check('control_checks_ended', sql`${t.active} = (${t.endedAt} is null)`),
    check('control_checks_requirements', sql`array_length(${t.requirements}, 1) is null or array_length(${t.requirements}, 1) <= 20`),
    index('control_checks_due_idx').on(t.tenantId, t.nextDueOn),
    tenantIsolation(),
  ],
);

// One due cycle of a control check: performed (result, note, evidence
// reference), then reviewed and signed by someone else. Once signed, never
// changed: a trigger refuses it.
export const controlCheckOccurrences = pgTable(
  'control_check_occurrences',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    checkId: uuid().notNull(),
    dueOn: date({ mode: 'string' }).notNull(),
    // The due day and the check's frequency when the occurrence was set,
    // never changed (trigger `control_check_occurrence_schedule`, migration
    // 0152): moving `dueOn` does not move them. A check is recorded later
    // only if scheduled before the calendar's first day, and on-time
    // performance is counted against this day (decisions 12 and 13;
    // security review of decision 12, H1, M1, L2).
    scheduledOn: date({ mode: 'string' }).notNull(),
    scheduledFrequencyMonths: integer().notNull(),
    status: text().notNull().default('open'),
    result: text(),
    note: jsonb().$type<Localized>(),
    evidenceReference: text(),
    performedBy: uuid(),
    // When the result was recorded in Trustline: never anything else, even
    // for a check recorded later.
    performedAt: timestamp({ withTimezone: true }),
    // A check recorded later (decision 12): performed before the client used
    // the calendar, on this day (the client's calendar), and recorded on
    // `performedAt`, with why and, in `evidenceReference`, where the
    // original record is kept. Null otherwise: performed when recorded.
    performedOn: date({ mode: 'string' }),
    recordedLate: boolean().notNull().default(false),
    recordedLateReason: jsonb().$type<Localized>(),
    reviewedBy: uuid(),
    reviewedAt: timestamp({ withTimezone: true }),
    reviewNote: jsonb().$type<Localized>(),
    // What is done about a result not done or done with issues (PCI DSS 12.4.2.1): required before signing one.
    remediationNote: jsonb().$type<Localized>(),
    signatureId: uuid(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('control_check_occurrences_tenant_id_id_key').on(t.tenantId, t.id),
    unique('control_check_occurrences_once_key').on(t.tenantId, t.checkId, t.dueOn),
    foreignKey({ name: 'control_check_occurrences_check_fk', columns: [t.tenantId, t.checkId], foreignColumns: [controlChecks.tenantId, controlChecks.id] }),
    foreignKey({ name: 'control_check_occurrences_performed_by_fk', columns: [t.tenantId, t.performedBy], foreignColumns: [users.tenantId, users.id] }),
    foreignKey({ name: 'control_check_occurrences_reviewed_by_fk', columns: [t.tenantId, t.reviewedBy], foreignColumns: [users.tenantId, users.id] }),
    // The signature is this client's own (security review 36, L2).
    foreignKey({ name: 'control_check_occurrences_signature_fk', columns: [t.tenantId, t.signatureId], foreignColumns: [signatures.tenantId, signatures.id] }),
    check('control_check_occurrences_status', sql`${t.status} in ('open', 'performed', 'signed')`),
    check('control_check_occurrences_result', sql`${t.result} is null or ${t.result} in ('done', 'done_with_issues', 'not_done')`),
    check(
      'control_check_occurrences_performed',
      sql`(${t.status} = 'open') = (${t.performedBy} is null) and (${t.performedBy} is null) = (${t.result} is null) and (${t.performedBy} is null) = (${t.performedAt} is null)`,
    ),
    check(
      'control_check_occurrences_signed',
      sql`(${t.status} = 'signed') = (${t.reviewedBy} is not null and ${t.reviewedAt} is not null and ${t.signatureId} is not null)`,
    ),
    // Independence, again where it is recorded (PCI DSS 12.4.2).
    check('control_check_occurrences_independent', sql`${t.reviewedBy} is null or ${t.reviewedBy} <> ${t.performedBy}`),
    check('control_check_occurrences_evidence', sql`${t.evidenceReference} is null or length(${t.evidenceReference}) between 1 and 500`),
    check('control_check_occurrences_scheduled_frequency', sql`${t.scheduledFrequencyMonths} between 1 and 60`),
    // Recorded later: the day performed, why, and where the original record
    // is kept, all three or none; and only once performed.
    check(
      'control_check_occurrences_recorded_late',
      sql`${t.recordedLate} = (${t.performedOn} is not null) and ${t.recordedLate} = (${t.recordedLateReason} is not null) and (not ${t.recordedLate} or (${t.evidenceReference} is not null and ${t.performedAt} is not null))`,
    ),
    index('control_check_occurrences_check_idx').on(t.tenantId, t.checkId, t.dueOn),
    tenantIsolation(),
  ],
);

// Each reminder of an occurrence, once per kind.
export const controlCheckReminders = pgTable(
  'control_check_reminders',
  {
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    kind: text().notNull(),
    occurrenceId: uuid().notNull(),
    sentAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'control_check_reminders_pkey', columns: [t.tenantId, t.kind, t.occurrenceId] }),
    foreignKey({
      name: 'control_check_reminders_occurrence_fk',
      columns: [t.tenantId, t.occurrenceId],
      foreignColumns: [controlCheckOccurrences.tenantId, controlCheckOccurrences.id],
    }),
    check('control_check_reminders_kind', sql`${t.kind} in ('due', 'overdue', 'review_due', 'review_overdue')`),
    tenantIsolation(),
  ],
);

// External notifications of an incident (docs/specs/incident-notifications.md,
// PCI DSS 12.10.1): its clock ("suspected at"), the notifications it
// requires (card brands, acquirer, banks, regulators), and each client's
// default entries.
export const incidentNoticeClocks = pgTable(
  'incident_notice_clocks',
  {
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    incidentId: uuid().notNull(),
    suspectedAt: timestamp({ withTimezone: true }).notNull(),
    setBy: uuid(),
    setAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'incident_notice_clocks_pkey', columns: [t.tenantId, t.incidentId] }),
    foreignKey({ name: 'incident_notice_clocks_incident_fk', columns: [t.tenantId, t.incidentId], foreignColumns: [incidents.tenantId, incidents.id] }),
    foreignKey({ name: 'incident_notice_clocks_set_by_fk', columns: [t.tenantId, t.setBy], foreignColumns: [users.tenantId, users.id] }),
    tenantIsolation(),
  ],
);

export const incidentNotices = pgTable(
  'incident_notices',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    incidentId: uuid().notNull(),
    recipientType: text().notNull(),
    name: text().notNull(),
    // Hours after the clock: the due time moves with it. Null for a due
    // time set as such.
    dueHours: integer(),
    dueAt: timestamp({ withTimezone: true }).notNull(),
    status: text().notNull().default('pending'),
    sentAt: timestamp({ withTimezone: true }),
    sentBy: uuid(),
    method: text(),
    theirReference: text(),
    notRequiredReason: text(),
    note: text(),
    // Started from the client's defaults, not added by hand.
    suggested: boolean().notNull().default(false),
    // The due time last reminded of, so each is reminded once.
    remindedDueAt: timestamp({ withTimezone: true }),
    revision: integer().notNull().default(1),
    createdBy: uuid(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('incident_notices_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({ name: 'incident_notices_incident_fk', columns: [t.tenantId, t.incidentId], foreignColumns: [incidents.tenantId, incidents.id] }),
    foreignKey({ name: 'incident_notices_sent_by_fk', columns: [t.tenantId, t.sentBy], foreignColumns: [users.tenantId, users.id] }),
    foreignKey({ name: 'incident_notices_created_by_fk', columns: [t.tenantId, t.createdBy], foreignColumns: [users.tenantId, users.id] }),
    check('incident_notices_recipient_type', sql`${t.recipientType} in ('card_brand', 'acquirer', 'customer_bank', 'regulator', 'data_protection_authority', 'other')`),
    check('incident_notices_status', sql`${t.status} in ('pending', 'sent', 'not_required')`),
    check('incident_notices_method', sql`${t.method} is null or ${t.method} in ('email', 'portal', 'phone', 'letter', 'other')`),
    check('incident_notices_sent', sql`(${t.status} = 'sent') = (${t.sentAt} is not null and ${t.method} is not null)`),
    check('incident_notices_not_required', sql`(${t.status} = 'not_required') = (${t.notRequiredReason} is not null)`),
    check('incident_notices_due_hours', sql`${t.dueHours} is null or ${t.dueHours} between 0 and 8760`),
    index('incident_notices_incident_idx').on(t.tenantId, t.incidentId),
    index('incident_notices_due_idx').on(t.tenantId, t.dueAt).where(sql`${t.status} = 'pending'`),
    tenantIsolation(),
  ],
);

export const incidentNoticeDefaults = pgTable(
  'incident_notice_defaults',
  {
    tenantId: uuid()
      .primaryKey()
      .references(() => tenants.id),
    // [{ recipientType, name, hours }], at most 20.
    defaults: jsonb().$type<{ recipientType: string; name: string; hours: number }[]>().notNull(),
    updatedBy: uuid(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ name: 'incident_notice_defaults_updated_by_fk', columns: [t.tenantId, t.updatedBy], foreignColumns: [users.tenantId, users.id] }),
    tenantIsolation(),
  ],
);


// The PCI inventory (docs/specs/pci-inventory.md): the system components in
// scope (PCI DSS 12.5.1), never deleted, retired with a reason.
export const inventoryComponents = pgTable(
  'inventory_components',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    // `SYS-2026-00001`, never reused.
    reference: text().notNull(),
    name: jsonb().$type<Localized>().notNull(),
    // Its function or use (12.5.1).
    purpose: jsonb().$type<Localized>(),
    kind: text().notNull(),
    scope: text().notNull(),
    location: text(),
    ownerId: uuid().notNull(),
    active: boolean().notNull().default(true),
    retiredAt: timestamp({ withTimezone: true }),
    retiredReason: jsonb().$type<Localized>(),
    revision: integer().notNull().default(1),
    createdBy: uuid().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('inventory_components_tenant_id_id_key').on(t.tenantId, t.id),
    unique('inventory_components_reference_key').on(t.tenantId, t.reference),
    foreignKey({ name: 'inventory_components_owner_fk', columns: [t.tenantId, t.ownerId], foreignColumns: [users.tenantId, users.id] }),
    foreignKey({ name: 'inventory_components_created_by_fk', columns: [t.tenantId, t.createdBy], foreignColumns: [users.tenantId, users.id] }),
    check('inventory_components_reference_shape', sql`${t.reference} ~ '^SYS-[0-9]{4}-[0-9]{5,}$'`),
    check(
      'inventory_components_kind',
      sql`${t.kind} in ('server', 'database', 'network_device', 'application', 'cloud_service', 'workstation', 'payment_terminal', 'other')`,
    ),
    check('inventory_components_scope', sql`${t.scope} in ('cde', 'connected', 'security_impacting', 'out_of_scope')`),
    check('inventory_components_location', sql`${t.location} is null or length(${t.location}) between 1 and 300`),
    check('inventory_components_retired', sql`${t.active} = (${t.retiredAt} is null)`),
    tenantIsolation(),
  ],
);

// The keys and certificates (PCI DSS 12.3.3, 4.2.1.1, 3.6, 3.7): what
// identifies each, never its material; with the end date that reminds.
export const inventoryCrypto = pgTable(
  'inventory_crypto',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    // `KEY-2026-00001`, never reused.
    reference: text().notNull(),
    name: jsonb().$type<Localized>().notNull(),
    purpose: jsonb().$type<Localized>(),
    kind: text().notNull(),
    algorithm: text().notNull(),
    issuer: text(),
    componentId: uuid(),
    ownerId: uuid().notNull(),
    // A certificate's expiry, or the end of a key's crypto-period.
    endsOn: date({ mode: 'string' }),
    active: boolean().notNull().default(true),
    retiredAt: timestamp({ withTimezone: true }),
    retiredReason: jsonb().$type<Localized>(),
    revision: integer().notNull().default(1),
    createdBy: uuid().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('inventory_crypto_tenant_id_id_key').on(t.tenantId, t.id),
    unique('inventory_crypto_reference_key').on(t.tenantId, t.reference),
    foreignKey({ name: 'inventory_crypto_owner_fk', columns: [t.tenantId, t.ownerId], foreignColumns: [users.tenantId, users.id] }),
    foreignKey({ name: 'inventory_crypto_created_by_fk', columns: [t.tenantId, t.createdBy], foreignColumns: [users.tenantId, users.id] }),
    foreignKey({ name: 'inventory_crypto_component_fk', columns: [t.tenantId, t.componentId], foreignColumns: [inventoryComponents.tenantId, inventoryComponents.id] }),
    check('inventory_crypto_reference_shape', sql`${t.reference} ~ '^KEY-[0-9]{4}-[0-9]{5,}$'`),
    check('inventory_crypto_kind', sql`${t.kind} in ('certificate', 'key')`),
    check('inventory_crypto_algorithm', sql`length(${t.algorithm}) between 1 and 200`),
    check('inventory_crypto_issuer', sql`${t.issuer} is null or length(${t.issuer}) between 1 and 300`),
    check('inventory_crypto_retired', sql`${t.active} = (${t.retiredAt} is null)`),
    index('inventory_crypto_ends_idx').on(t.tenantId, t.endsOn),
    tenantIsolation(),
  ],
);

// Each reminder of a key or certificate, once per kind and end date.
export const inventoryCryptoReminders = pgTable(
  'inventory_crypto_reminders',
  {
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    kind: text().notNull(),
    cryptoId: uuid().notNull(),
    about: date({ mode: 'string' }).notNull(),
    sentAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'inventory_crypto_reminders_pkey', columns: [t.tenantId, t.kind, t.cryptoId, t.about] }),
    foreignKey({ name: 'inventory_crypto_reminders_crypto_fk', columns: [t.tenantId, t.cryptoId], foreignColumns: [inventoryCrypto.tenantId, inventoryCrypto.id] }),
    check('inventory_crypto_reminders_kind', sql`${t.kind} in ('expiring', 'expired')`),
    tenantIsolation(),
  ],
);

// Evidence file attachments (docs/specs/attachments.md). A file is attached
// to one record of a module (`record_type`, `record_id`): never changed,
// never deleted. Removing one clears its bytes from storage and marks the
// row. The bytes live in the attachment store (local disk or Azure Blob),
// under `storage_key`, never in the database.
export const attachmentRecordType = pgEnum('attachment_record_type', [
  'incident',
  'action',
  'investigation',
  'document',
  'risk_review',
  // A third-party provider's yearly review (PCI DSS 12.8).
  'provider_review',
  // One occurrence of a control check: the evidence of what was performed.
  'control_check_occurrence',
]);

export const attachmentPurpose = pgEnum('attachment_purpose', [
  'evidence',
  // The proof given when an action is completed.
  'completion_evidence',
  // A controlled document's supporting files (never its own text).
  'supporting',
]);

export const attachmentScanStatus = pgEnum('attachment_scan_status', [
  'not_scanned',
  'pending',
  'clean',
  'infected',
  'scan_failed',
]);

export const attachments = pgTable(
  'attachments',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    recordType: attachmentRecordType().notNull(),
    recordId: uuid().notNull(),
    purpose: attachmentPurpose().notNull(),
    // For display and download only; never part of a storage path.
    fileName: text().notNull(),
    contentType: text().notNull(),
    sizeBytes: integer().notNull(),
    sha256: text().notNull(),
    storageKey: text().notNull(),
    scanStatus: attachmentScanStatus().notNull(),
    scanCheckedAt: timestamp({ withTimezone: true }),
    uploadedBy: uuid().notNull(),
    /** Added by an incident's reporter as such, with their report: who that is, is told only to those told the reporter. */
    byReporter: boolean().notNull().default(false),
    uploadedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    removedBy: uuid(),
    removedAt: timestamp({ withTimezone: true }),
    removeReason: text(),
  },
  (t) => [
    unique('attachments_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({ name: 'attachments_uploaded_by_fk', columns: [t.tenantId, t.uploadedBy], foreignColumns: [users.tenantId, users.id] }),
    foreignKey({ name: 'attachments_removed_by_fk', columns: [t.tenantId, t.removedBy], foreignColumns: [users.tenantId, users.id] }),
    check('attachments_file_name', sql`length(${t.fileName}) between 1 and 200`),
    check('attachments_size', sql`${t.sizeBytes} between 1 and 20971520`),
    check('attachments_sha256', sql`${t.sha256} ~ '^[0-9a-f]{64}$'`),
    check('attachments_removed', sql`(${t.removedAt} is null) = (${t.removedBy} is null) and (${t.removedAt} is null) = (${t.removeReason} is null)`),
    check('attachments_remove_reason', sql`${t.removeReason} is null or length(${t.removeReason}) between 1 and 2000`),
    index('attachments_record_idx').on(t.tenantId, t.recordType, t.recordId),
    tenantIsolation(),
  ],
);

// Two-factor sign-in (docs/specs/two-factor.md): each person's TOTP secret,
// encrypted at rest with TWO_FACTOR_KEY (AES-256-GCM), never readable in a
// copy of the database alone. One row per person, kept after a reset (with
// who reset it, when and why).
export const userTwoFactor = pgTable(
  'user_two_factor',
  {
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    userId: uuid().notNull(),
    // The secret in use; null until enrolled, and after a reset.
    secretEncrypted: text(),
    enabledAt: timestamp({ withTimezone: true }),
    // The highest 30-second step accepted: a code of that step or earlier
    // is never accepted again (no replay).
    lastUsedStep: bigint({ mode: 'number' }).notNull().default(0),
    // A secret shown and waiting for its first code; replaced by a new one.
    pendingSecretEncrypted: text(),
    pendingCreatedAt: timestamp({ withTimezone: true }),
    pendingAttempts: integer().notNull().default(0),
    // Wrong codes typed inside a session (new recovery codes), counted apart
    // from the account's wrong passwords, which a right password sets back
    // (security review 46, M1): the fifth locks that use until `lockedUntil`.
    failedAttempts: integer().notNull().default(0),
    lockedUntil: timestamp({ withTimezone: true }),
    resetAt: timestamp({ withTimezone: true }),
    resetBy: uuid(),
    resetReason: jsonb().$type<Localized>(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'user_two_factor_pkey', columns: [t.tenantId, t.userId] }),
    foreignKey({ name: 'user_two_factor_user_fk', columns: [t.tenantId, t.userId], foreignColumns: [users.tenantId, users.id] }).onDelete('cascade'),
    foreignKey({ name: 'user_two_factor_reset_by_fk', columns: [t.tenantId, t.resetBy], foreignColumns: [users.tenantId, users.id] }),
    check('user_two_factor_enabled', sql`(${t.enabledAt} is null) = (${t.secretEncrypted} is null)`),
    check('user_two_factor_pending', sql`(${t.pendingSecretEncrypted} is null) = (${t.pendingCreatedAt} is null)`),
    check('user_two_factor_never_self_reset', sql`${t.resetBy} is null or ${t.resetBy} <> ${t.userId}`),
    tenantIsolation(),
  ],
);

// The ten recovery codes, each hashed (HMAC with TWO_FACTOR_KEY), used once;
// voided when new ones are made or two-factor is reset.
export const twoFactorRecoveryCodes = pgTable(
  'two_factor_recovery_codes',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    userId: uuid().notNull(),
    codeHash: text().notNull(),
    usedAt: timestamp({ withTimezone: true }),
    voidedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ name: 'two_factor_recovery_codes_user_fk', columns: [t.tenantId, t.userId], foreignColumns: [users.tenantId, users.id] }).onDelete('cascade'),
    unique('two_factor_recovery_codes_hash_key').on(t.tenantId, t.codeHash),
    index('two_factor_recovery_codes_user_idx').on(t.tenantId, t.userId),
    tenantIsolation(),
  ],
);

// The pending sign-in between the password and the second factor: a
// challenge the client keeps (stored hashed), 10 minutes, 5 tries, once.
// `enrol`: the person must set up two-factor before a session is opened.
export const twoFactorChallenges = pgTable(
  'two_factor_challenges',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    userId: uuid().notNull(),
    challengeHash: text().notNull().unique(),
    purpose: text().notNull(),
    client: text().notNull().default('web'),
    attempts: integer().notNull().default(0),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    usedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ name: 'two_factor_challenges_user_fk', columns: [t.tenantId, t.userId], foreignColumns: [users.tenantId, users.id] }).onDelete('cascade'),
    check('two_factor_challenges_purpose', sql`${t.purpose} in ('verify', 'enrol')`),
    check('two_factor_challenges_client', sql`${t.client} in ('web', 'mobile')`),
    tenantIsolation(),
  ],
);

// WhatsApp and voice reporting (docs/specs/whatsapp-reporting.md).

// The client's WhatsApp number: the Meta phone number id that messages are
// sent to, the number as people dial it, and the variable that holds its
// access token (WHATSAPP_TOKEN_<NAME>), never the token. Written by
// Trustline's staff (`pnpm --filter api platform:connect-whatsapp`); the
// client's administrators switch anonymous reports on or off. No row, or
// `active` false: the client has no WhatsApp reporting.
export const whatsappChannels = pgTable(
  'whatsapp_channels',
  {
    tenantId: uuid()
      .primaryKey()
      .references(() => tenants.id),
    phoneNumberId: text().notNull().unique(),
    displayNumber: text().notNull(),
    tokenEnv: text().notNull(),
    active: boolean().notNull().default(true),
    anonymousAllowed: boolean().notNull().default(true),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('whatsapp_channels_phone_number_id', sql`${t.phoneNumberId} ~ '^[0-9]{5,30}$'`),
    check('whatsapp_channels_display_number', sql`${t.displayNumber} ~ '^\\+[1-9][0-9]{7,14}$'`),
    check('whatsapp_channels_token_env', sql`${t.tokenEnv} ~ '^WHATSAPP_TOKEN_[A-Z0-9_]{1,50}$'`),
    tenantIsolation(),
    // The application reads every client's number, as it reads every
    // client record: a message from Meta names the number it was sent to
    // before any client is known. Nothing here is secret (the token is in
    // the environment); changes stay the client's own.
    pgPolicy('whatsapp_channels_app_read', {
      as: 'permissive',
      for: 'select',
      to: appRole,
      using: sql`true`,
    }),
    pgPolicy('whatsapp_channels_platform', {
      as: 'permissive',
      for: 'all',
      to: platformRole,
      using: sql`true`,
      withCheck: sql`true`,
    }),
  ],
);

// A member of staff's WhatsApp number, linked by a code they sent from it.
// Kept as a keyed hash and its last four digits, never the number: the hash
// is what an incoming message's sender is matched against. One per person.
export const whatsappNumbers = pgTable(
  'whatsapp_numbers',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    userId: uuid().notNull(),
    numberHash: text().notNull(),
    last4: text().notNull(),
    linkedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('whatsapp_numbers_number_key').on(t.tenantId, t.numberHash),
    unique('whatsapp_numbers_user_key').on(t.tenantId, t.userId),
    foreignKey({ name: 'whatsapp_numbers_user_fk', columns: [t.tenantId, t.userId], foreignColumns: [users.tenantId, users.id] }),
    check('whatsapp_numbers_hash', sql`${t.numberHash} ~ '^[0-9a-f]{64}$'`),
    check('whatsapp_numbers_last4', sql`${t.last4} ~ '^[0-9]{4}$'`),
    tenantIsolation(),
  ],
);

// The code a person sends from WhatsApp to link their number: its hash,
// until it expires or is used. One at a time per person.
export const whatsappLinkCodes = pgTable(
  'whatsapp_link_codes',
  {
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    userId: uuid().notNull(),
    codeHash: text().notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.userId] }),
    unique('whatsapp_link_codes_code_key').on(t.tenantId, t.codeHash),
    foreignKey({ name: 'whatsapp_link_codes_user_fk', columns: [t.tenantId, t.userId], foreignColumns: [users.tenantId, users.id] }),
    check('whatsapp_link_codes_hash', sql`${t.codeHash} ~ '^[0-9a-f]{64}$'`),
    tenantIsolation(),
  ],
);

// A report taking shape on WhatsApp: the messages of one sender, until a
// reviewer confirms it as an incident or rejects it. Never an incident by
// itself. `replyTo` is the sender's number sealed with WHATSAPP_KEY, for
// the answers it is sent; reviewers are never shown it. Purged
// (`purgeAfter`) once decided: its messages, voice notes and number.
export const whatsappReportStatus = pgEnum('whatsapp_report_status', [
  // Messages still arriving; read once the sender has been quiet a minute.
  'collecting',
  'pending_review',
  'confirmed',
  'rejected',
]);

export const whatsappReports = pgTable(
  'whatsapp_reports',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    // WA-XXXXXX: random, so it tells nobody how many reports there are.
    code: text().notNull(),
    status: whatsappReportStatus().notNull().default('collecting'),
    senderHash: text().notNull(),
    // The linked member of staff who sent it; null when sent anonymously.
    reporterId: uuid(),
    anonymous: boolean().notNull(),
    replyTo: text(),
    // What the AI read in it (fields with confidence and evidence), or null
    // until read or when it could not be.
    extraction: jsonb().$type<Record<string, unknown>>(),
    extractionFailed: boolean().notNull().default(false),
    incidentId: uuid(),
    decidedBy: uuid(),
    decidedAt: timestamp({ withTimezone: true }),
    rejectReason: text(),
    lastMessageAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    purgeAfter: timestamp({ withTimezone: true }),
    purgedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    unique('whatsapp_reports_tenant_id_id_key').on(t.tenantId, t.id),
    unique('whatsapp_reports_code_key').on(t.tenantId, t.code),
    index('whatsapp_reports_status_idx').on(t.tenantId, t.status, t.lastMessageAt),
    foreignKey({ name: 'whatsapp_reports_reporter_fk', columns: [t.tenantId, t.reporterId], foreignColumns: [users.tenantId, users.id] }),
    foreignKey({ name: 'whatsapp_reports_decided_by_fk', columns: [t.tenantId, t.decidedBy], foreignColumns: [users.tenantId, users.id] }),
    foreignKey({ name: 'whatsapp_reports_incident_fk', columns: [t.tenantId, t.incidentId], foreignColumns: [incidents.tenantId, incidents.id] }),
    check('whatsapp_reports_code', sql`${t.code} ~ '^WA-[A-Z2-9]{6}$'`),
    check('whatsapp_reports_sender_hash', sql`${t.senderHash} ~ '^[0-9a-f]{64}$'`),
    check('whatsapp_reports_anonymous', sql`${t.anonymous} = (${t.reporterId} is null)`),
    check('whatsapp_reports_confirmed', sql`(${t.status} = 'confirmed') = (${t.incidentId} is not null)`),
    check('whatsapp_reports_reject_reason', sql`${t.rejectReason} is null or length(${t.rejectReason}) between 1 and 1000`),
    tenantIsolation(),
  ],
);

// A message received on the client's WhatsApp number, once, by Meta's id.
// Held (`state` held) when its sender is neither linked nor reporting
// anonymously, and deleted after 72 hours if they never link. A voice note
// is downloaded at once (Meta's link expires), stored encrypted with the
// attachments, and transcribed.
export const whatsappMessages = pgTable(
  'whatsapp_messages',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    waMessageId: text().notNull(),
    senderHash: text().notNull(),
    replyTo: text(),
    kind: text().notNull(),
    body: text(),
    mediaId: text(),
    mediaType: text(),
    storageKey: text(),
    transcript: text(),
    state: text().notNull().default('queued'),
    attempts: integer().notNull().default(0),
    // Null: due at once, whatever the clock; else not before this.
    nextAttemptAt: timestamp({ withTimezone: true }),
    sentAt: timestamp({ withTimezone: true }).notNull(),
    receivedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    reportId: uuid(),
  },
  (t) => [
    unique('whatsapp_messages_wa_id_key').on(t.tenantId, t.waMessageId),
    index('whatsapp_messages_state_idx').on(t.tenantId, t.state, t.nextAttemptAt),
    index('whatsapp_messages_report_idx').on(t.tenantId, t.reportId),
    foreignKey({ name: 'whatsapp_messages_report_fk', columns: [t.tenantId, t.reportId], foreignColumns: [whatsappReports.tenantId, whatsappReports.id] }),
    check('whatsapp_messages_wa_id', sql`length(${t.waMessageId}) between 1 and 200`),
    check('whatsapp_messages_sender_hash', sql`${t.senderHash} ~ '^[0-9a-f]{64}$'`),
    check('whatsapp_messages_kind', sql`${t.kind} in ('text', 'audio', 'other')`),
    check('whatsapp_messages_state', sql`${t.state} in ('queued', 'done', 'held', 'failed')`),
    check('whatsapp_messages_body', sql`${t.body} is null or length(${t.body}) <= 4096`),
    check('whatsapp_messages_transcript', sql`${t.transcript} is null or length(${t.transcript}) <= 20000`),
    tenantIsolation(),
  ],
);

// What Trustline sends on WhatsApp, queued in the transaction that decided
// it and sent by the worker; with what Meta said became of it.
export const whatsappOutbox = pgTable(
  'whatsapp_outbox',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    reportId: uuid(),
    // The number, sealed as `replyTo`; null once sent or given up.
    toSealed: text(),
    body: text().notNull(),
    state: text().notNull().default('queued'),
    attempts: integer().notNull().default(0),
    // Null: due at once, whatever the clock; else not before this.
    nextAttemptAt: timestamp({ withTimezone: true }),
    waMessageId: text(),
    delivery: text(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    sentAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    index('whatsapp_outbox_state_idx').on(t.tenantId, t.state, t.nextAttemptAt),
    index('whatsapp_outbox_wa_id_idx').on(t.tenantId, t.waMessageId),
    foreignKey({ name: 'whatsapp_outbox_report_fk', columns: [t.tenantId, t.reportId], foreignColumns: [whatsappReports.tenantId, whatsappReports.id] }),
    check('whatsapp_outbox_body', sql`length(${t.body}) between 1 and 4096`),
    check('whatsapp_outbox_state', sql`${t.state} in ('queued', 'sent', 'failed')`),
    check('whatsapp_outbox_delivery', sql`${t.delivery} is null or ${t.delivery} in ('sent', 'delivered', 'read', 'failed')`),
    tenantIsolation(),
  ],
);
