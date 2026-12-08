# Audit trail: viewer, tamper evidence, surveyor access

Status: steps 1 to 7 of "Order of build" built, except the web screens and
the chaining of `platform_audit_log` (see "Built" at the end); step 8 later. Read CLAUDE.md, README.md and
`modules-and-subscriptions.md` first.

The business document promises that "every action in the system is recorded
in a tamper-evident audit trail, which accreditation surveyors and auditors
can review", and lists "re-authentication, signature meaning, timestamp,
tamper-evident record" for electronic signatures (21 CFR Part 11 and EU
Annex 11 style). Quality review 3 found three gaps:

- clients cannot read their audit trail: the only route that reads it is
  `GET /policies/documents/:id/changes`, which covers document details only;
- there is no hash chain in the schema or the migrations;
- entries cannot be changed by the application, but an auditor cannot check
  that for themselves.

This spec closes those gaps. It covers a read-only viewer and its exports,
tamper evidence that anyone can verify, time-limited access for an external
surveyor, retention, performance, and the migration of the entries that
already exist.

Trustline's clients are any organization, not only hospitals. Each choice
made here where the business has not decided is marked **Recommended**. What
the business must decide is listed at the end.

## What exists today

- **`audit_log`** (`apps/api/src/database/schema.ts`) has these columns:
  - `id`, `tenant_id`, and `actor_id` (null for the system, for Trustline
    staff, and for anonymous reporters);
  - `action`, `entity_type`, `entity_id`, and `changes` (jsonb);
  - `ip_address`, and `occurred_at` (the database's `now()`, which is the
    start of the writing transaction).

  It has one index, on (tenant, entity type, entity id), and is under
  `tenantIsolation()`.
- **Who may write it:**
  - **The application role** may SELECT and INSERT, never UPDATE or DELETE
    (`drizzle/0005_identity_grants.sql`).
  - **The platform role** may insert only the tenant, action, entity and
    changes columns (`drizzle/0035_…`), only with no actor and no address,
    and only `subscription_changed` and `import_window_changed` (policy
    `audit_log_platform_insert`, `drizzle/0048_…`). It cannot read the log.
  - **Migrations** write entries as the owner role (for example
    `built_in_roles_changed_by_system` in 0025 and 0039,
    `policy_defaults_reworded_by_system` in 0043, and
    `approval_routes_changed_by_system` in 0045).
- **One way in from the code:** `ProvisioningService.audit()`
  (`apps/api/src/identity/provisioning.service.ts`), always in the caller's
  transaction. The platform's two entries go through
  `auditSubscriptionChange()` and `auditImportWindowChange()` in raw SQL, so
  the id and the time stay the database's.
- **Readers today:**
  - `trailOf()` serves a document's history of changes;
  - the incidents service reads the log once an hour, for
    `public_reporting_limit_reached`.
- **`platform_audit_log`** is Trustline's own log of its staff's actions
  (sign-in, clients, plans, subscriptions, import windows). It is written by
  `PlatformAuthService.audit()`, readable and insertable by the platform role
  only, and shown on the client's page in the admin portal. It has no tenant
  isolation, since it is not a client's data.

### What is recorded today

The actions written in code (`audit()` calls) and by migrations, by area:

| Area | Actions |
|---|---|
| Sign-in | `sign_in` (with the address and the client), `sign_in_failed` (with the address and whether it locked), `sign_out`, `password_set`, `password_confirmation_failed` (with the address, the purpose and whether it locked) |
| Accounts and roles | `user_created`, `user_updated` (which fields changed; old and new values only for the unit and the status), `user_roles_changed` (the new list only), `sign_in_link_created`, `role_created`, `role_updated` (permissions before and after), `role_deleted`, `administrator_created_by_platform` (naming the Trustline staff member), `built_in_roles_changed_by_system` |
| Organization and settings | `org_unit_created`, `org_unit_updated`, `org_unit_moved`, `public_reporting_changed`, `response_rules_changed`, `email_setting_changed`, `notification_preferences_changed` |
| Incidents | `incident_reported` (reference, type, whether anonymous, the public channel), `incident_triaged` (old and new values), `incident_status_changed` (from, to, kind, new deadline; this covers sign-off, sending back, reopening, closing and setting aside), `incident_commented`, `incident_deadlines_filled`, `public_reporting_limit_reached` |
| Documents | `document_created`, `document_updated` (old and new values, and the reason), `document_version_created`, `document_version_edited`, `document_submitted`, `document_step_approved`, `document_returned`, `document_recalled`, `document_version_withdrawn`, `document_publish_scheduled`, `document_published`, `document_retired`, `document_reviewed`, `document_review_requested`, `document_review_approved`, `document_review_returned`, `document_acknowledged`, `document_imported`, `document_import_signed`, the settings of types, categories, routes and the module, `document_type_changed_by_system`, `approval_routes_changed_by_system`, `policy_defaults_reworded_by_system` |
| Exports | `documents_exported`, `acknowledgements_exported`, `imports_exported`, `overdue_acknowledgements_exported`, `person_acknowledgements_exported` |
| Written by Trustline | `subscription_changed`, `import_window_changed` |

### What is not recorded today

1. **Reading.** Opening an incident or a document, seeing a reporter's name,
   or viewing a person's acknowledgement record leaves no entry. Only CSV
   exports are recorded; printing is not.
2. **Refusals.** A 403 for a missing permission, or a 404 for a record out of
   reach. Only failed sign-ins and failed password confirmations are
   recorded.
3. **Trustline's actions on the client, beyond the three it mirrors**
   (`subscription_changed`, `import_window_changed`,
   `administrator_created_by_platform`). `client_updated`, which covers
   suspending and reactivating the client and changing its time zone,
   languages or standard, is written only to `platform_audit_log`
   (`apps/api/src/platform/platform-tenants.controller.ts`), which the client
   cannot read.
4. **Some old values.** `user_roles_changed` keeps the new list but not the
   one before. `user_updated` deliberately keeps which fields changed, not
   the names or contact details themselves.
5. **Emails and notifications.** This is deliberate (`email.md`, section 7):
   the in-app notification is the record of who was told what, and the email
   queue is kept 30 days.
6. **Reminders sent by the daily checks.** These are kept in their own tables
   (`policy_reminders`, and the `*_due_soon_at` and `*_overdue_at` columns of
   incidents), not in the audit log.
7. **What operators do directly in the database** outside migrations, as the
   owner role. Trustline does not record it.

**Recommended:** close items 3 and 4 in this work.

- **Item 3:** mirror every platform action about a client into the client's
  own log (`client_settings_changed_by_platform`, with fields, old and new
  values, and the staff member's name, as
  `administrator_created_by_platform` already names them). This widens the
  platform role's insert policy to that one more action.
- **Item 4:** keep the list before in `user_roles_changed`.
- **Item 1:** recording reads starts with external reviewers only (below);
  more is decision 8.
- **Item 7:** recording operators' direct access is an infrastructure matter
  (decision 9).

## The viewer

`/<lang>/admin/audit`, under Administration, as "Audit trail" / «سجل
التدقيق» / « Journal d’audit ».

- **The list:** newest first, 50 entries a page. Each entry shows:
  - when, in the organization's time zone, with the offset;
  - who: the person's name now, "Trustline staff" with the staff member's
    name, "System", or the reporter's masking described below;
  - what: the action's wording;
  - the record: a link if the caller may open it, otherwise its reference or
    number only;
  - the details, worded per action ("Status: In progress → Closed");
  - the address, for sign-in entries;
  - the entry's number in the chain (#18,422) and its seal (see
    "Tamper evidence").
- **Filters:**
  - **Record:** by reference or number (`INC-2026-00042`, `PRC-SAF-014`), or
    by a person's account, or from a "History" link on the record itself;
  - **Person:** who acted;
  - **Action and area:** sign-in, accounts and roles, organization and
    settings, incidents, documents, exports, Trustline;
  - **Dates:** from and to, on the organization's calendar.

  The filters are in the address.
- **Read-only.** Nothing in the trail can be edited, hidden or annotated.
- **Exports:** "Download CSV" for the filtered view, and "Download chain file"
  (see below).
- **Modules.** Entries of a module the client does not have are not shown,
  just as the module's routes answer as if they did not exist. They stay in
  the chain, where only their seal appears, and in the full export, so the
  chain remains checkable.

### Masking: what the trail must not reveal

The trail must not undo a rule the screens keep.

- **Who reported an incident.** `incident_reported` carries the reporter as
  its actor for a named report, and `anonymous: true` otherwise. Comments
  written as the reporter have the reporter as actor.
  - **Recommended:** on these entries, the actor and the anonymous flag are
    shown only to those who hold `incidents.see_reporter` over the incident's
    unit or handling unit, the same rule as `reporterToldTo()`
    (`apps/api/src/incidents/visibility.ts`).
  - Everyone else sees "The reporter" / «المُبلِّغ» / « Le déclarant »,
    whether the report was named or not.
  - A person filter does not match entries whose actor is masked for the
    caller, so filtering by a colleague cannot list what they reported.
- **Anonymous reports and timing.** An anonymous report stores no reporter
  anywhere. But the trail shows sign-in entries beside it, with times. The
  incident's own reported time is already visible to its handlers, so the
  trail adds the sign-in side of that comparison, not the report side.
  **Recommended:** accept this, say so to clients, and have the
  `security-reviewer` assess it (decision 3).
- **Records the caller could not open.** The details can name a restricted
  document's title (`document_created`, `document_updated`).
  **Recommended:** `audit.view` is a deliberate, organization-wide
  permission for auditors, and it shows every entry's details. Links still
  open only what the caller may open.

### Wording of actions

- **One registry.** **Recommended:** a constant, `AUDIT_ACTIONS`
  (`apps/api/src/audit/actions.ts`), lists every action with:
  - its area and entity type;
  - the shape of its details;
  - whether its actor may need masking.

  `audit()` accepts only a registered action (checked at compile time), and
  a test fails for an action written by a migration but not registered.
- **Wording files.** The web app's dictionaries hold, under `audit.actions`,
  a label for every action and a sentence per detail ("{field}: {from} →
  {to}"). The API holds the same words for the CSV
  (`apps/api/src/audit/wording/<lang>.ts`). A test checks that the registry,
  the three dictionaries and the three API wording files have the same keys.
- **Style.** **Recommended:** a label names what happened, not who did it,
  since "who" is its own column:
  - English: a noun with a past participle ("Incident reported");
  - Arabic: a verbal noun (masdar, «الإبلاغ عن حادث»);
  - French: a noun phrase (« Déclaration d’un incident »).

  This avoids the gender agreement that an Arabic or French verb would need
  for the actor.
- **Values in details** are worded as on the screens (statuses, harm levels,
  meanings of signatures), and client text is shown with `pick()`.
- **Wording,** as settled by language reviews 9 and 10. Every label is in
  `apps/api/src/audit/wording/<lang>.ts`; a sample:

| Action | English | Arabic | French |
|---|---|---|---|
| `sign_in` | Sign-in | تسجيل الدخول | Connexion |
| `sign_in_failed` | Failed sign-in | محاولة تسجيل دخول فاشلة | Échec de connexion |
| `sign_out` | Sign-out | تسجيل الخروج | Déconnexion |
| `password_set` | Password set | تعيين كلمة المرور | Définition du mot de passe |
| `password_confirmation_failed` | Password or PIN check failed | فشل التحقق من كلمة المرور أو رمز التوقيع | Échec de la vérification du mot de passe ou du code de signature |
| `user_created` | User added | إضافة مستخدم | Ajout d’un utilisateur |
| `user_roles_changed` | User's roles changed | تغيير أدوار مستخدم | Modification des rôles d’un utilisateur |
| `role_updated` | Role changed | تعديل دور | Modification d’un rôle |
| `org_unit_moved` | Department or unit moved | نقل قسم أو وحدة في الهيكل التنظيمي | Déplacement d’un service ou d’une unité |
| `incident_reported` | Incident reported | تقديم بلاغ | Déclaration d’un incident |
| `incident_triaged` | Incident triaged | فرز حادث | Tri d’un incident |
| `incident_status_changed` | Incident status changed | تغيير حالة حادث | Changement de statut d’un incident |
| `document_step_approved` | Approval step signed | توقيع خطوة في مسار الاعتماد | Signature d’une étape du circuit d’approbation |
| `document_published` | Version published | نشر إصدار | Publication d’une version |
| `document_acknowledged` | Document acknowledged | الإقرار بالاطلاع على وثيقة | Prise de connaissance d’un document |
| `documents_exported` | Document list exported | تصدير قائمة الوثائق | Exportation de la liste des documents |
| `subscription_changed` | Subscription changed | تعديل الاشتراك | Modification de l’abonnement |
| `public_reporting_limit_reached` | Reporting without sign-in paused (hourly limit reached) | إيقاف الإبلاغ دون تسجيل الدخول مؤقتًا (بلوغ الحد الأقصى في الساعة) | Suspension de la déclaration sans authentification (limite horaire atteinte) |
| `audit_chain_started` | Audit trail sealing started | بدء ختم سجل التدقيق | Début du scellement du journal d’audit |

Who acted, when it is not a person:

- "System" / «النظام» / « Système »;
- "Trustline staff" / «فريق Trustline» / « Équipe Trustline »;
- "The reporter" / «المبلّغ» / « Le déclarant »;
- and, for holders of `incidents.see_reporter` only, "Anonymous" / «دون ذكر الاسم» / « Anonyme ».

## Who may view

- **New permission:** `audit.view` (core). It opens the viewer and both
  exports.
  - **Recommended:** only a grant for the whole organization counts, as for
    creating roles. A unit-scoped trail would still name records and people
    outside the unit. The role editor says so.
  - Built-in: Administrator and Quality officer (decision 1). It is given to
    existing clients' roles by migration, with one audit entry per client.
- **While suspended:** reading the trail and downloading its files are reads,
  so they stay open. **Recommended:** granting external reviewer access also
  stays open while the subscription is suspended
  (`@OpenWhileSuspended()`): a survey can fall during a billing dispute.

### Time-limited access for an external surveyor

A surveyor or external auditor needs to read, for a few days, without
becoming a member of staff. **Recommended:**

- **Who grants it:** someone holding `users.manage` and `audit.view` for the
  whole organization creates it, under Administration, Users, "External
  reviewer access". They give:
  - the person's name and email;
  - the organization they come from (free text, for example "Accreditation
    body");
  - the purpose;
  - a first and a last day: at most 30 days, extendable once, with a reason;
  - a role.
- **What they may hold:**
  - A built-in "External reviewer" role holds `audit.view`,
    `policies.view_all`, `incidents.view` and `reports.view`, for the whole
    organization.
  - The client may give a narrower role instead.
  - An external reviewer may hold only reading permissions. A role with
    anything else is refused (400 `not_read_only`), and so is
    `incidents.see_reporter`: a just culture does not show reporters' names
    to outsiders (decision 2).
- **How they get in:** through a one-time link, as for an invitation, where
  they choose a password. The account is marked external, with
  `access_from` and `access_until`.
  - Sign-in outside those days is refused.
  - Sessions end at `access_until`, and the session guard checks this on
    every request.
  - The daily check disables the account when the period ends
    (`external_access_ended`).
- **Read-only by construction:** for such a session, the session guard
  refuses every route that is not a read (403 `read_only_access`), except
  signing out and setting the password. This holds even if a role with writes
  were given by mistake. Such a reviewer cannot sign, acknowledge or comment.
- **Their reading is recorded:** every record an external reviewer opens, and
  every file they download, writes an entry (`external_reviewer_viewed`,
  `…_exported`). The client can then show what was examined. The volume is
  small.
- **Everyone with authority is told:** every holder of `users.manage` for the
  whole organization is told in the app when access is granted, extended or
  ended. All of it is audited (`external_access_granted`,
  `external_access_extended`, `external_access_ended`).
- **Named users:** **Recommended:** an external reviewer does not count as a
  named user (decision 2).
- **A second factor** is not built in Trustline. **Recommended:** a one-time
  code by email at each sign-in for external reviewers, who are outside the
  client's own controls (decision 2).

## Tamper evidence

### What it protects against

- **The application** already cannot change or delete an entry.
- **The risk** is someone with the database owner's rights (an operator, or
  an intruder with those rights) editing, deleting or adding entries, and
  rewriting them so that nothing looks wrong.
- **The aim** is that any such change is found by Trustline's daily check
  and, independently, by the client or a surveyor, without trusting
  Trustline's servers.

### The chain

- **One chain per tenant.** Each entry gets:
  - a number in the chain (`seq`, from 1, with no gaps);
  - `prev_hash`, the hash of the entry before it (64 zeros for the first);
  - its own `hash`.
- **What is hashed:**
  - `body` is a fixed text form of the entry: its id, tenant, `seq`,
    `occurred_at` (UTC, with microseconds), actor, action, entity type and
    id, `changes`, and a commitment to the address (see "Personal data").
  - `body_hash` is `SHA-256(body)`.
  - `hash` is `SHA-256("trustline-audit-v1\n" + seq + "\n" + prev_hash + "\n" + body_hash)`.

  Hashing the body's own hash lets a chain file withhold an entry's body and
  still be checked link by link.
- **Where it is kept.** **Recommended:** in a separate, insert-only table,
  `audit_chain` (one row per entry: `seq`, `entry_id`, `prev_hash`,
  `body_hash`, `hash`, `ip_commitment`), with `audit_chain_heads` holding
  each tenant's last `seq` and `hash`.
  - `audit_log` stays as it is and insert-only.
  - Each entry still carries the previous entry's hash, through its chain
    row.
- **Sealed by the database, at commit.** **Recommended:** a deferred
  constraint trigger on `audit_log` (`DEFERRABLE INITIALLY DEFERRED`, a
  `SECURITY DEFINER` function owned by the owner role, with a fixed
  `search_path`). It runs as each writing transaction commits:
  1. it locks the tenant's head row;
  2. it builds the body and the hashes;
  3. it inserts the chain row and moves the head.
- **Why a database trigger:**
  - every writer is chained, with no way round it in code: the application,
    the platform role's raw inserts, and migrations;
  - the head lock is held only for the commit, not for the whole transaction.
    Holding it longer would make a long batch import hold up every sign-in of
    the client, and the application role gives up a lock wait after 5
    seconds (README, "What the database gives up on").
- **The chain's order is commit order.** `occurred_at` is the start of the
  writing transaction, so a long transaction's entry can carry an earlier
  time than the entry chained before it. The viewer orders by time; the
  chain orders by `seq`.
- **If sealing fails,** the transaction fails. An action that cannot be
  audited is not taken, which is what "audited in the same transaction"
  already means.

### Signed checkpoints

- **Every day,** the verification below signs the tenant's head: tenant,
  `seq`, `hash` and time, with Trustline's key (Ed25519, with a key id). The
  result is stored in `audit_chain_checkpoints`.
- **The keys:**
  - the private key is held outside the database (a key service or a secret
    of the deployment, never in a table);
  - the public keys, past ones included, are published at a fixed address on
    Trustline's site and inside every chain file;
  - when a key is replaced, the old public key stays published.
- **Why checkpoints are not enough on their own:** someone holding both the
  database and the key could still rewrite everything. So a checkpoint is
  worth most once a copy of it is outside Trustline's hands.
  **Recommended:**
  - the client's administrators can download the checkpoints at any time,
    and the viewer encourages a monthly download;
  - every chain file carries them;
  - external anchoring is decision 5: a weekly email of the head's number and
    hash to administrators, and/or a daily timestamp from an independent
    timestamping service (RFC 3161) over all clients' heads, with each
    client's proof of inclusion.

### The daily verification

- **When:** once a day for each client, at the first run of the background
  checks after 02:00 on its calendar. It is built like the other checks.
- **What it checks**, from the last good checkpoint to the head:
  - every chain row's `body_hash` and `hash`, rebuilt from `audit_log`;
  - the link to the row before;
  - that the `seq` numbers have no gaps;
  - that every `audit_log` row has its chain row: an entry older than 10
    minutes without one was inserted round the trigger;
  - that every chain row has its entry: a deletion;
  - that the head has not gone back below the last checkpoint: a truncation;
  - that no entry is dated before the checkpoint preceding it by more than
    10 minutes: added after the fact.
- **Weekly,** it checks the whole chain from entry 1.
- **On success:** it signs a new checkpoint and records the result in
  `audit_chain_verifications`.
- **On failure:**
  - it records the first entry found wrong and the kind of failure
    (`content_changed`, `missing_entry`, `missing_seal`, `gap`,
    `head_rewound`, `backdated`);
  - it writes an error to the server log, naming the client and the kind,
    never any content;
  - it writes an entry in `platform_audit_log` (`audit_chain_broken`), and
    the admin portal shows it;
  - **Recommended:** it tells the client's holders of `audit.view` and
    `settings.manage` at once, in the app (`audit_chain_broken`). The viewer
    shows a permanent notice with the first entry found wrong. A tamper
    check whose failures the client is not told of is worth nothing
    (decision 4).
- **What the platform role sees:** the result rows only (client, time,
  result, kind, first entry), through a policy of their own. It sees nothing
  of the entries.

### What a surveyor sees

At the top of the viewer:

> **Unbroken:** entries 1 to 18,422. Checked every day; last check today at
> 02:07, passed. Entries 1 to 1,204 were recorded before the trail was
> sealed, on 3 December 2026: the chain shows they have not changed since
> that day, not before it.

Each entry shows its number. "Download chain file" and "Download
checkpoints" sit beside the CSV.

### How anyone can check it themselves

- **The chain file**
  (`audit-chain-<organization>-<first>-<last>.jsonl`, JSON Lines):
  - a header line: format, version, tenant, organization identifier, first
    and last `seq`, made at, and the public keys;
  - one line per entry: `seq`, `entryId`, `prevHash`, `bodyHash`, `hash`,
    and `body`, the exact text that was hashed. The body is left out for
    entries the caller may not see in full (masked or of a module that is
    off);
  - the checkpoints that fall within the range.

  It is made for a range of numbers. The first line of a range links to the
  checkpoint at or before its start.
- **The format** is documented publicly (`docs/audit-chain-format.md`,
  published with the public keys).
- **The checks:**
  - a verification page on Trustline's site that runs only in the browser:
    the file is read on the reviewer's own machine and never sent anywhere,
    and the hashes and signatures are checked with the browser's own
    cryptography;
  - a script of under 100 lines, published openly, for those who do not want
    to trust any page of Trustline's;
  - the steps to check one entry by hand with `sha256sum`.
- **What a surveyor confirms:**
  1. every line's hash recomputes and links to the one before it;
  2. the last line matches a checkpoint whose signature is valid under the
     published key;
  3. a checkpoint the client kept from earlier (a download, or an email)
     still appears in the new file, with the same hash. Nothing before it has
     been rewritten since;
  4. the entries they reviewed in the CSV (by entry id) have the same content
     as their bodies in the chain file.

## Personal data in the trail

- **Addresses** (on sign-in entries) are personal data, and are useful for
  far less time than the trail must last.
  - **Recommended:** the body holds a commitment, `SHA-256(salt + address)`,
    not the address itself. The salt is random per entry and kept with the
    address, outside the hashed body.
  - After the period the business sets (decision 7), a database function the
    application may call clears the address and its salt, and nothing else.
    The chain stays intact.
  - While both are kept, the chain file includes them, so a reviewer can
    check the address against its commitment.
- **Contact details in new entries:**
  - **Recommended:** from now on, an entry's details hold no contact details.
    `user_created` today keeps the new user's email address
    (`provisioning.service.ts`, `createUser`); the id is enough, since the
    address is on the account.
  - The same applies to `client_administrator_created` in the platform log.
  - Entries written before stay as they are: they are sealed as they stand.
- **Erasure requests.** Audit entries are kept because the organization must
  be able to show what was done, by whom. This is evidence for accreditation
  and for electronic signatures. A request to erase a person is answered on
  their account (their name and contact details), not in the trail, which
  holds the account's id. The `legal` review named in the business document
  should confirm this for the PDPL and the GDPR.

## Retention

- **Decision 8** keeps acknowledgement records, those of people who have left
  included, at least six years after the document is retired. The audit
  entries are the evidence of those records and of every signature.
  - **Recommended:** nothing in the audit trail is deleted while the client
    is a client.
  - Addresses are the only exception: they are cleared after their own
    period, as above.
- **After the contract,** the trail and its chain go to the client in the
  full export (`data-export.md`). What Trustline keeps afterwards, and for
  how long, is decided there (decision 10).
- **If a very long-lived client ever needs old entries removed,** only a
  whole beginning of the chain is removed, up to a signed checkpoint. That
  checkpoint becomes the start ("entries before #N removed on <day> under the
  retention rule; their last hash was H"), so everything after it can still
  be checked. Not built now.

## Performance

- **Writing:** one extra row and one head-row lock per committing transaction
  that audited, held only during the commit. Target: under 2 ms added to a
  commit. Commits of one client that audit queue for each other only during
  that step.
- **Reading:**
  - new indexes on (tenant, occurred_at desc, id), (tenant, actor, occurred_at)
    and (tenant, action, occurred_at), beside the existing
    (tenant, entity type, entity id);
  - pages by key (before this time and id), not by offset;
  - totals capped at "more than 10,000", so that no count runs over millions
    of rows.
- **Volume:** sign-ins are most of it. 1,000 staff signing in daily make
  about 365,000 entries a year, and all other actions a large organization
  might add would bring the total to about a million a year. That is easily
  served by these indexes. Partitioning by year can come later, if ever.
- **Verification:**
  - the daily run checks one day of entries;
  - the weekly run checks the whole chain, in batches of 10,000 by `seq`,
    each statement within the checks' 30-second limit;
  - a million SHA-256 hashes take seconds.
- **Exports:**
  - the CSV is capped at 50,000 rows, like every other export;
  - the chain file is streamed by `seq`, with no cap.

## Migration of existing entries

- **One generated migration** adds `audit_chain`, `audit_chain_heads`,
  `audit_chain_checkpoints` and `audit_chain_verifications`, and the
  address's salt column.
- **One custom SQL migration**, in a single transaction, holding
  `LOCK TABLE audit_log IN SHARE ROW EXCLUSIVE MODE` so that no entry is
  written meanwhile:
  1. it creates the sealing function and the trigger;
  2. for each tenant, it seals the existing entries in the order of
     `occurred_at, id`;
  3. it then writes, through the trigger, an `audit_chain_started` entry
     (`{ sealedBefore: n, sealedOn }`);
  4. it adds the grants: SELECT on the chain tables for `trustline_app`, no
     writes, and the verification results for the platform role.

  No production database holds data yet (`email.md`, section 7), so the lock
  lasts no time today.
- **Honesty about the past:** entries sealed by the migration are shown as
  "recorded before the trail was sealed on <day>". The chain proves they have
  not changed since, not before.
- **Tests:**
  - **Tenant isolation:** the new tables are covered by
    `tenant-isolation.spec.ts`.
  - **The verification catches tampering.** Each of these, done as the owner
    role, is found:
    - an update to an entry;
    - a deletion;
    - an insert made with the triggers disabled
      (`session_replication_role = replica`);
    - a truncated tail, caught against a checkpoint;
    - a backdated entry.
  - **Test clean-up.** Tests must never delete audit entries of a client that
    is kept, or that client's chain breaks.
    - `test/cleanup.ts` deletes whole test clients only; the chain tables
      must be added to its list.
    - `src/database/deadlines.spec.ts` (around line 708) deletes demo
      clients' entries, but inside a transaction it rolls back, which is
      harmless. Any new test of that kind must do the same.

## Data outline (not a schema)

All are tenant tables under `tenantIsolation()`, read by the application
inside `TenantDb.withTenant()`, with grants in a migration.

- `audit_log`: as today, plus `ip_salt`.
- `audit_chain`: `tenant_id`, `seq`, `entry_id` (unique per tenant),
  `prev_hash`, `body_hash`, `hash`, `ip_commitment`, `sealed_at`, and
  `sealed_late` (true for entries sealed by the migration). Insert-only, and
  written only by the sealing function.
- `audit_chain_heads`: `tenant_id`, `seq`, `hash`. Written only by the
  sealing function.
- `audit_chain_checkpoints`: `tenant_id`, `seq`, `hash`, `at`, `key_id`,
  `signature`.
- `audit_chain_verifications`: `tenant_id`, `run_at`, `from_seq`, `to_seq`,
  `full` (boolean), `result`, `kind`, `first_bad_seq`.
- `users`: `kind` (`staff`, `external_reviewer`), `access_from`,
  `access_until`, and `access_purpose` and `access_organization` (plain
  text).

`platform_audit_log` gets a chain of its own, by the same mechanism, so that
what Trustline's staff did is tamper-evident too. **Recommended**, as the
same step.

## API outline (under `/api/v1/audit`, `@ForModule('core')`)

| Route | Who | Query / body | Answers |
|---|---|---|---|
| `GET /entries` | `audit.view` (whole organization) | `before?` (cursor), `pageSize` (50, at most 200), `from?`, `to?` (days), `actorId?`, `actions?`, `area?`, `entityType?` with `entityId?`, or `reference?` | `{ items: [{ id, seq, at, actor: { kind, id?, name? }, action, entity: { type, id, label, canOpen }, details, ip?, sealedLate }], more, totalCapped }` |
| `GET /status` | `audit.view` | | `{ head: { seq, at }, lastCheck: { at, result, kind?, firstBadSeq? }, sealedOn, sealedBefore }` |
| `GET /exports/entries` | `audit.view` | the same filters, `locale?` | CSV (`csv.ts` rules, worded) |
| `GET /exports/chain` | `audit.view` | `fromSeq?`, `toSeq?` | JSON Lines file |
| `GET /checkpoints` | `audit.view` | `from?`, `to?` | the signed checkpoints, as a JSON file |
| `GET /users/external` | `users.manage` (whole organization) | | external reviewers, with their access |
| `POST /users/external` | `users.manage` and `audit.view` (whole organization) | `{ name, email, organization, purpose, from, until, roleId }` | 201, with a one-time link |
| `PATCH /users/external/:id` | the same | `{ until, reason, revision }` (once) or `{ end: true }` | the access |

Further rules:

- Every route answers 401 without a session, 403 without the permission, and
  400 for anything but its strict input.
- Every export is audited (`audit_entries_exported`, `audit_chain_exported`,
  `audit_checkpoints_exported`, with the filters, as `documents_exported`
  keeps them).
- Reading the viewer is not audited, except by an external reviewer.

## Tenant isolation

- The chain is per tenant. The sealing function reads only the inserted row's
  tenant's head, so one client's chain never depends on another's.
- The viewer and the exports run inside `TenantDb.withTenant()`.
- A cross-client timestamp (decision 5) covers only the heads' hashes, and
  each client receives only its own proof of inclusion, never another
  client's head.

## Languages (en, ar, fr)

- **On screen:** action labels, detail sentences, filters, the status
  notice and the external access screens are in the web dictionaries, one
  file per language, with the same keys.
- **In files the API makes:** CSV headings and values are in
  `apps/api/src/audit/wording/<lang>.ts`.
- **Checked:** a test checks that the registry, the dictionaries and the
  wording files all match.
- **Times:** in the organization's time zone, written as the web app writes
  them, with Latin digits.
- **The chain file** is a machine format: English keys, never translated.
  The published format notes and the verification page are in all three
  languages.

## Order of build

1. **The action registry,** the wording in three languages, and a typed
   `audit()`. Stop storing email addresses in new entries, and keep the list
   before in `user_roles_changed`.
2. **The chain:** tables, the sealing trigger, the migration sealing existing
   entries, and the tampering tests.
3. **Verification and checkpoints:** the daily and weekly checks, the
   signing key and its publication, the notices to the client and to
   Trustline, and the status.
4. **The viewer:** `audit.view`, the entries API with masking, and the web
   page.
5. **Exports:** CSV and chain file, the checkpoints download, the published
   format, the in-browser verification page, and the script.
6. **External reviewer access:** accounts, the read-only guard, expiry, the
   record of what they read, and the notices.
7. **Mirroring Trustline's actions** into the client's log, and chaining
   `platform_audit_log`.
8. **Later:** external anchoring (decision 5), logging of operators' direct
   database access (decision 9), and more recorded reading (decision 8).

The reviews:

- `security-reviewer` after steps 2, 3, 4 and 6;
- `bilingual-reviewer` after steps 1, 4 and 5;
- `quality-reviewer` at the end, against an accreditation surveyor's and an
  ISO auditor's questions.

## Decisions needed

1. **Who holds `audit.view` by default:** Administrator and Quality officer
   (recommended), or the Administrator only.
2. **External reviewers:**
   - the longest access (30 days, recommended);
   - the permissions of the built-in role;
   - that they never see reporters' names (recommended);
   - whether they count as named users (recommended: no);
   - whether a one-time code by email is required at each sign-in
     (recommended).
3. **Anonymity and timing:** accept that the trail shows sign-in times beside
   the times of reports, which handlers already see (recommended, after the
   security review), or hide sign-in entries' exact times from some viewers.
4. **A broken chain is shown to the client at once** (recommended), or only
   after Trustline has looked into it.
5. **External anchoring:** a weekly email of the head's number and hash to
   administrators (this needs `email.md`'s rule on what an email may contain
   to allow a hash), a daily independent timestamp, both, or neither for now.
6. **Signing keys:** who holds Trustline's key, and, for dedicated and
   on-premises deployments, whether the client or the operator holds its
   own.
7. **How long addresses of sign-ins are kept** before they are cleared (for
   example two years), compared with the trail itself (kept for the
   contract).
8. **Recording more reading:** who opened a sentinel event, who was shown a
   reporter's name (recommended later; external reviewers now).
9. **Operators' direct database access:** to be logged at the
   infrastructure level (for example a database audit extension), outside
   this product.
10. **After the contract ends:** what Trustline keeps of the trail, and for
    how long (see `data-export.md`).
11. **Publishing the verifier** as open source under Trustline's name.

## Decided by the business (28 November 2026)

Every recommendation in this spec is accepted. In particular:

- **Who holds `audit.view` by default:** the Administrator and the Quality
  officer.
- **External reviewers:** at most 30 days, extendable once, with a one-time
  code at sign-in; they do not count as named users.
- **A break in the chain:** shown to the client at once.
- **Anchoring:** a weekly email of the latest hash to the administrators
  now; a timestamping service later.
- **Giving someone the Quality officer role** (raised by security review
  11): stays possible for an administrator alone, as it is audited; the
  other Quality officers and administrators are also told in the app when
  anyone is given `policies.import`.
- Every other decision in "Decisions needed" follows the recommendation
  written there.

## Built (28 November 2026): steps 1 to 3

What exists now, and where it differs from the design above.

### 1. The action registry and its wording

- **`apps/api/src/audit/actions.ts`** (`AUDIT_ACTIONS`): every action
  `audit_log` holds, 70 of them. For each it records:
  - the area and the entity type;
  - the keys its details may hold;
  - whether its actor may need masking: `incident_reported`,
    `incident_commented` and `incident_status_changed`;
  - who writes it: the code, the admin portal, a migration, or the
    database.

  They are every action the code and the migrations wrote before this
  work, the three `signing_pin_*` included (the table under "What is
  recorded today" leaves them out), plus `audit_chain_started`.
- **`audit()` takes an `AuditAction`**, checked at compile time.
- **`src/audit/actions.spec.ts` fails for an unregistered action** written:
  - by code in raw SQL (the admin portal's two);
  - by any migration (it reads the action column of every
    `INSERT INTO audit_log`, and fails for one it cannot read);
  - or found anywhere in the database.

  It also checks that the three wording files have the registry's keys.
- **Wording:** `src/audit/wording/{en,ar,fr}.ts`, with the labels for every
  action and the four actors. The web dictionaries do not have them yet
  (`audit.actions`, `audit.actors`): they come with the viewer (step 4).
  The check across the dictionaries is therefore not built yet.
  `bilingual-reviewer` should settle the wording, after step 1.
- **New entries:**
  - `user_created` keeps no email address. The platform log's
    `client_administrator_created` names the new account by its id, not
    its address.
  - `user_roles_changed` keeps the list before (`before`) beside the new one
    (`roles`).
  - `platformAdminEmail` in the admin portal's entries is left for step 7,
    which names Trustline's staff.

### 2. The chain

- **Tables** (migration 0057, generated): `audit_chain`, `audit_chain_heads`,
  `audit_chain_checkpoints`, `audit_chain_verifications`, and
  `audit_log.ip_salt`. They are tenant tables under `tenantIsolation()`.
  `audit_chain` has no foreign key to its entry, so that a deletion leaves
  its seal behind to be found.
- **Sealing** (migration 0058, custom):
  - a deferred constraint trigger, `audit_log_sealed`, runs the
    `SECURITY DEFINER` function `audit_chain_seal_entry()` (owner role, fixed
    `search_path`) as each writing transaction commits;
  - every writer is covered: the application, the platform role's raw
    inserts, and migrations;
  - nothing of a rolled-back transaction or savepoint is sealed;
  - the application role may read the chain and its heads, never write
    them, and cannot call the sealing function.
- **The body** is lines of `name: value`, from `trustline-audit-entry-v1`:
  - id, tenant, seq, `occurredAt` (UTC, microseconds), actor, action,
    entity type, entity id, `changes` (PostgreSQL's text of the JSON), and
    `ip` (the commitment);
  - an empty value for none;
  - `audit_chain_body()` in the database, and `bodyOf()` in
    `src/audit/chain.ts`, which the tests hold to the same bytes.

  `hash = SHA-256("trustline-audit-v1\n" + seq + "\n" + prev_hash + "\n" + body_hash)`.
- **Addresses:**
  - a `BEFORE INSERT` trigger gives every entry that has an address a random
    salt (256 bits);
  - the body holds `SHA-256(salt + address)` only;
  - the address and its salt stay in `audit_log`, outside the body, for the
    viewer;
  - clearing them after a period (decision 7) is not built: no period is
    set yet.
- **Existing entries:**
  - 0058 locks `audit_log`, creates the trigger, and seals each client's
    entries in `occurred_at, id` order, marked `sealed_late`;
  - it then writes `audit_chain_started` (`{ migration, sealedBefore,
    sealedOn }`), which the trigger seals after them;
  - a client created since has no such entry, and is sealed from its first
    entry.
- **Measured cost:** the seal adds about 0.6 to 0.7 ms to a transaction
  that writes one entry (1.5 to 2.0 ms against 0.9 to 1.3 ms, 500 commits
  each, on the development database).
  - With 8 writers of one client at once, commits queue on the head row:
    0.9 ms against 0.3 ms per commit, about 1,100 audited commits a second
    for one client.
  - Other clients do not wait.
  - This is within the 2 ms target.

### 3. Daily verification and signed checkpoints

- **`AuditChainCheck`** (`src/audit/chain-check.service.ts`) is started by
  `main.ts` and runs every 15 minutes:
  - each client is checked once a day, at the first run after 02:00 on its
    calendar, suspended or not;
  - the check is full (from entry 1) if no full check was made within the
    last week; otherwise it starts from the last checkpoint whose
    signature holds;
  - each client is checked in one transaction, under an advisory lock, in
    batches of 10,000 entries;
  - it rebuilds every hash itself, not with the database's functions.
- **The kinds of break:**
  - `content_changed`, `missing_entry`, `missing_seal`, `gap`,
    `head_rewound` and `backdated`, as designed;
  - and `bad_checkpoint`, for a checkpoint whose signature does not hold
    under its key.

  `head_rewound` also covers a chain that no longer matches a signed
  checkpoint at that checkpoint's number. `missing_seal` is looked for since
  the last checkpoint daily, and in all entries weekly.
- **Checkpoints:**
  - on success the head is signed with Ed25519, under a key id derived from
    the public key (`ed25519-` and 16 hex digits);
  - the message is `trustline-audit-checkpoint-v1\n<tenant>\n<seq>\n<hash>\n<at, ISO, ms>`.
- **The key:**
  - `AUDIT_SIGNING_KEY` holds the key (PKCS#8, PEM or base64 DER);
    `AUDIT_PREVIOUS_PUBLIC_KEYS` holds replaced ones. Both are documented in
    `.env.example` without a value.
  - The tests make a fresh key for each run (`vitest.config.ts`).
  - Without a key, the API runs and logs the variable's name, never a
    value. It records unsigned checkpoints, which no check trusts (each
    check is then full), and the status says `signing: "unsigned"`.
  - A checkpoint signed by a key this API does not know is passed over, not
    counted as a break.
- **Publication:** `GET /api/v1/audit/keys`, with no sign-in, lists the
  current and previous public keys. Publishing them on Trustline's site
  comes with the chain file (step 5).
- **A break:**
  - the result row names the kind and the first entry found wrong;
  - the server log names the client and the kind;
  - Trustline's log gets `audit_chain_broken`, through the definer function
    `audit_chain_report_break()`, which works for the transaction's own
    client only; the admin portal reads the result rows through its own
    policy;
  - the client's holders of `audit.view` or `settings.manage` for the whole
    organization are told in the app at once (`audit_chain_broken`,
    `data: { kind, firstBadSeq?, serious: true }`);
  - they are told once, when the break is first found, not every day it
    stays.
- **`GET /api/v1/audit/status`** (`audit.view` for the whole organization;
  401, 403, and 400 for any query) answers:
  `{ head: { seq, at }, lastCheck, broken, sealedOn, sealedBefore, signing }`.
  - `lastCheck` is `{ at, result, full, fromSeq, toSeq, kind, firstBadSeq,
    firstBadEntryId, signed }`.
  - `broken` is the first break ever found, kept on show.
  - `sealedOn` and `sealedBefore` come from `audit_chain_started`.

### Also built, from the decisions

- **`audit.view`** (core) is held by the built-in Administrator and Quality
  officer. Existing clients got it by migration 0059, with one
  `built_in_roles_changed_by_system` entry per client. The web dictionaries
  need its label (`admin.permissions.audit.view`).
- **Giving `policies.import`:** whoever is newly given it, by their roles
  (`PUT /users/:id/roles`, a new user) or by a role it is added to
  (`PATCH /roles/:id`), is named to the other holders of the built-in
  Quality officer and Administrator roles, in the app.
  - The kind is `policies_import_granted`, with `data: { personId,
    serious: false }`. Never to the one who made the change, nor to the
    person given it.
  - The notification list now gives `person: { id, name }` for a
    notification with `data.personId`.

### Tests

- `test/audit-chain.e2e-spec.ts`:
  - sealing by every writer, in commit order, with the body the same in the
    database and in the code;
  - rolled-back work left unsealed;
  - the grants;
  - the verification, the schedule, and the signature under the published
    key;
  - each kind of tampering, done as the owner role, found: an update, a
    deletion, an insert with `session_replication_role = replica`, a
    truncated tail against a checkpoint, a backdated entry, a changed
    checkpoint;
  - the notices, the status route, `audit.view`, the import notice, and the
    new entries' details.
- `test/cleanup.ts` deletes the chain tables of whole test clients only.
  `src/database/deadlines.spec.ts` deletes demo clients' entries only
  inside a transaction it rolls back.

### Changed by security review 12

- **H1 (definer functions):** every function that runs as the owner sets
  `search_path = pg_catalog, public, pg_temp`, and names its tables with
  their schema. `TEMPORARY` on the database is revoked from PUBLIC, so no
  role but the owner makes a temporary table (migration 0063).
- **H2 (snapshots):** the check runs in one REPEATABLE READ transaction
  (`TenantDb.withTenant(…, { isolationLevel })`). An entry sealed while it
  runs is left for the next check.
  - The check itself writes no audit entry. Its housekeeping (ending
    expired access, clearing addresses) runs in transactions of its own.
- **M1 (scheduling):**
  - The full check runs on the client's own weekday, derived from its id
    (`fullCheckDayOf`), and always when there is no trusted checkpoint.
  - A trigger sets `run_at` to the database's time.
  - Checkpoints may not be dated more than five minutes ahead.
- **M2 (truncation):**
  - Each pass that succeeds logs the client, the head's number and its hash
    to the server log.
  - A checkpoint under an unknown key id is a break (`bad_checkpoint`),
    unless the key id is listed in `AUDIT_RETIRED_KEY_IDS`.
  - The head is also emailed weekly (below).
  - What a checkpoint proves today: that the holder of the key saw that
    head at that time, and only while a copy of it survives somewhere. It
    cannot show that new entries forged at the head are false.
- **M3 (unsealed entries):**
  - The search for unsealed entries covers every entry, whatever its date.
  - For the application and platform roles, the database sets
    `occurred_at` to `now()`. Only migrations choose another time.
- **L1 (fields outside the hash):** "recorded before the trail was sealed"
  is `seq <= sealedBefore`, taken from the lowest sealed
  `audit_chain_started` entry. The head's time is its entry's time. Neither
  comes from a column outside the hash (`sealed_late`, `sealed_at`).
- **L2 (forged checkpoints):** a `bad_checkpoint` counts as a break
  (`confirmed`), and is told and shown, only when the next check finds it
  again. Every other kind counts at once.
- **L3 (cross-client keys):** a result's checkpoint is referenced by
  `(tenant_id, checkpoint_id)`.
- **L4 (ambiguous bodies):** `action` and `entity_type` must match
  `^[a-z_]+$`.
- **L5 (missing key):**
  - With `NODE_ENV=production`, the API does not start without a valid
    `AUDIT_SIGNING_KEY`.
  - The status says `signed` only when the signature holds under a known
    key.
- **L6 (re-enabled accounts):** enabling a disabled account again counts
  as giving `policies.import`, for the notice to the others.
- **L7 (platform role):** the platform role has the application role's
  timeouts.
- **Info (salt):** the salt is the SHA-256 of two random UUIDs, about 244
  random bits.

### Built for steps 4 to 7

- **The viewer:**
  - `GET /api/v1/audit/entries` (`src/audit/trail.service.ts`), with
    filters by record (type and id, or a reference or number), person,
    actions, area and days;
  - paging by key (`before` = time and id), and a total capped at 10,000;
  - the indexes `(tenant, occurred_at desc, id desc)`,
    `(tenant, actor, occurred_at)` and `(tenant, action, occurred_at)`
    (migration 0060);
  - masking as designed: by `reporterToldTo()`, in SQL, so that a person
    filter never matches a masked entry;
  - entries of a module the client does not have are not listed
    (`moduleOfAction`);
  - labels are the web's (`audit.actions.<key>`), and the API returns keys.
- **Exports:**
  - `GET /audit/exports/entries`: a CSV through `csv.ts`, worded from
    `src/audit/wording`, at most 50,000 rows;
  - `GET /audit/exports/chain`: the chain file, streamed;
  - `GET /audit/checkpoints`: the checkpoints file;
  - each is audited (`audit_entries_exported`, `audit_chain_exported`,
    `audit_checkpoints_exported`);
  - `apps/api/scripts/verify-audit-chain.mjs` checks a chain file.
- **External reviewers:**
  - `users.kind`, the access columns and `sign_in_codes` (migration 0060),
    and the built-in role `external_reviewer` (migration 0061, audited per
    client);
  - `GET`, `POST` and `PATCH` on `/users/external`
    (`src/identity/external-access.service.ts`);
  - a one-time code by email at each sign-in (`POST /auth/login` answers
    with a challenge, then `POST /auth/login/code`). The code is sent by
    the request itself and kept in the outbox in outbox mode
    (`SignInCodes`);
  - sessions only within their days, refused on every request outside
    them;
  - every write refused in `SessionGuard` (403 `read_only_access`), except
    signing out (`@OpenToReviewers()`);
  - every read recorded (`ReviewerReads`, `external_reviewer_viewed`);
  - not counted as named users;
  - ended by an administrator, or by the daily check once the last day has
    passed;
  - every step audited, and the holders of `users.manage` told
    (`external_access_changed`).
- **Mirroring:** `client_created_by_platform` and
  `client_settings_changed_by_platform` (with the fields, the old and new
  values, and the staff member's name) are written in the client's own
  log, through the platform role, whose insert policy now allows them.
  - Every mirrored entry now names Trustline's staff by `platformAdminName`
    and `platformAdminId`, never by email (`platformAdminEmail` stays in
    the entries written before).
  - Chaining `platform_audit_log` is **not built yet**.
- **The weekly head (decision 5):** the first check that passes each ISO
  week writes `audit_chain_head` (`data: { seq, hash, checkedOn }`) for
  the built-in Administrators. It is emailed at once, cannot be switched
  off (`COMPULSORY_FOR_EVERYONE`; only Administrators receive it), and is
  never held back while the subscription is suspended.
- **Addresses (decision 7, two years):**
  - every run of the check calls `audit_log_forget_addresses(now − 2
    years)`, a definer function that clears the address and salt of the
    caller's client only;
  - the function refuses any time younger than two years;
  - when anything was cleared, it is audited (`audit_addresses_cleared`);
  - the chain stays whole, since the body holds only the commitment.
- **Language review 9:** every label change is applied to
  `src/audit/wording`, with Arabic `incident_reported` «تقديم بلاغ» and the
  "by a Trustline update" suffix kept.
  - The registry's details now match what is written.
  - `src/audit/details.spec.ts` fails for an unregistered detail key in the
    code (read with the TypeScript parser), in a migration, or in the
    database.
  - `test/cleanup.ts` fails a test file whose clients hold an unregistered
    action or detail key.

### The chain file format

A JSON Lines file, UTF-8, one JSON object per line, English keys:

1. **The header:**
   `{ "type": "header", "format": "trustline-audit-chain", "version": 1,
   "tenant", "organization", "firstSeq", "lastSeq", "previousHash",
   "madeAt", "publicKeys": [{ "keyId", "algorithm": "Ed25519",
   "publicKey" (SPKI DER, base64), "current" }] }`.
   - `previousHash` is the hash of entry `firstSeq − 1` (64 zeros for entry
     1).
2. **One line per entry, by number:**
   `{ "type": "entry", "seq", "entryId", "prevHash", "bodyHash", "hash",
   "sealedLate", "body"?, "ip"?, "ipSalt"? }`.
   - `body` and `bodyHash` are the exact text that was hashed and its
     hash. Both are left out for an entry the caller may not see in full:
     masked, of a module that is off, or gone (security review 14, H1).
   - `ip` and `ipSalt` are given while the address is kept.
3. **One line per checkpoint** in the range, and the one at or before its
   start:
   `{ "type": "checkpoint", "tenant", "seq", "hash", "at", "keyId",
   "signature" }`.
4. **One line per row of the redaction register** ("The redaction
   register", below), after the entry it masks, only where that entry is
   given in full:
   `{ "type": "redaction", "id", "tenant", "seq", "entryId", "fieldPath":
   [keys], "marker", "originalBodyHash", "redactedBodyHash", "orderedBy",
   "reason", "operator", "redactedAt" (UTC, microseconds), "keyId",
   "signature" }`.
   - The masked entry's line gives `bodyHash` as sealed and `body` as it
     is now: they differ, and the redaction lines say how.
   - A reader that does not know this line fails such an entry at step 1,
     as before.

**The body** is eleven lines joined by `\n`, with no final newline. An
empty value stands for none:

```
trustline-audit-entry-v1
id: <uuid>
tenant: <uuid>
seq: <n>
occurredAt: <UTC, microseconds, e.g. 2026-11-28T07:15:08.420807Z>
actor: <uuid or empty>
action: <action>
entityType: <type or empty>
entityId: <uuid or empty>
changes: <PostgreSQL's text of the JSON, or empty>
ip: <SHA-256 hex of salt + address, or empty>
```

**How to check a file:**

1. `bodyHash = SHA-256(body)`, in hex, for every line with a body.
2. `hash = SHA-256("trustline-audit-v1\n" + seq + "\n" + prevHash + "\n" + bodyHash)`,
   and each line's `prevHash` is the hash of the line before it (the
   header's `previousHash` for the first).
3. The numbers run with no gap from `firstSeq` to `lastSeq`.
4. Where `ip` is given, `SHA-256(ipSalt + ip)` is the body's `ip` line.
5. Each checkpoint's `signature` (base64) verifies with Ed25519, under the
   key of its `keyId` from `/api/v1/audit/keys`, over
   `trustline-audit-checkpoint-v1\n<tenant>\n<seq>\n<hash>\n<at>`. A
   checkpoint inside the range names the same hash as the entry at its
   number.
6. A checkpoint kept from earlier (a download, the weekly email) still
   appears with the same hash. Nothing before it has been rewritten since.

To check one entry by hand: write its `body` to a file with no final
newline, then run `sha256sum` and compare the result with `bodyHash`.

7. **An entry with redaction lines** is held to them instead of step 1,
   as the full check holds it ("The redaction register"):
   - each line's `signature` verifies with Ed25519, under the key of its
     `keyId` from `redactionKeys` of `/api/v1/audit/keys` (never a
     checkpoint's key), over the twelve lines
     `trustline-audit-redaction-v1`, `tenant`, `seq`, `entryId`,
     `fieldPath` as JSON, `marker` as JSON, `originalBodyHash`,
     `redactedBodyHash`, `orderedBy`, `reason` and `operator` each as
     JSON, and `redactedAt` to the millisecond
     (`2026-12-05T10:00:00.000Z`), joined by `\n`;
   - the marker is `[card data removed]` or
     `[card data removed, INC-2026-00042]`, and the path 1 to 10 plain
     keys;
   - the lines lead, by their hashes, from the entry's `bodyHash` to
     `SHA-256(body)`, no two from the same hash, and each masked field of
     the body's `changes` holds its marker;
   - each line has exactly one entry later in the file whose action is
     `audit_entry_redacted` and whose `changes` name its `id`, `seq` and
     field. A file that stops before that entry fails: take one that runs
     on to it;
   - under a key published with `retiredAt`, that entry is at or before a
     signed checkpoint of the file made at or before `retiredAt`.

`node apps/api/scripts/verify-audit-chain.mjs <file> <keys.json>` does steps 1
to 5 and 7, on the reviewer's machine only, and names the entries it read
past as masked. The keys must come from Trustline's site, not from the
file: `keys.json` is the whole answer of `/api/v1/audit/keys`. For a
withheld line, step 1 and the recomputation in step 2 are skipped: the line
is checked by its links, and by a signed checkpoint at or after it; its
redaction lines are withheld with it.

### Changed by language review 10 and security review 14

- **Detail sentences** are worded by the API (`src/audit/details.ts`, and a
  `details` section in each wording file).
  - The field comes first. A change reads "{from} → {to}" in English and
    French, and «من … إلى …» in Arabic, with no arrow.
  - Ids are shown as names, references and numbers; codes as words.
  - Some actions read as one sentence (`templates`).
  - Routes are named as screens.
  - The viewer gives `detailLines`, in the language asked for (`locale`)
    or the client's own, and the CSV uses the same sentences.
  - The CSV's time column names the organization's time zone.
- **Arabic «مقيّم خارجي»** for "External reviewer": the labels, the role
  (migration 0064, audited per client), and the sign-in code email.
- **H1 (bodies of withheld entries):** a withheld line carries no `body`,
  no `bodyHash`, and no address. Its hash cannot be recomputed by the
  reader, but it is checked by its links, and by a signed checkpoint at or
  after it. Otherwise the few unknown values of a masked body (who reported
  it, and whether anonymously) could be found by trying them against its
  hash. **Planned, not built: body v2.**
  - Each entry is sealed with a random salt kept outside the body, as
    `ip_salt` is.
  - The salt is withheld with the body.
  - The body hash can then be given for every entry, since no guess can be
    checked against it.
- **H2 (which entries are masked):** exactly what was decided when the entry
  was written, as the incident screens decide it: the report, and the
  comments written as the reporter. Whatever else the reporter did, as one
  of the incident's handlers, appears under their name, as on the incident
  timeline.
- **M1 (channel):** a masked entry shows no `channel` either.
- **M2 (widened roles):** an external reviewer holds only reading
  permissions, whatever their role says (`accessOf`). A role a reviewer
  holds cannot be widened (409 `held_by_external_reviewer`).
- **M3 (sign-in codes):**
  - a wrong code counts toward the account's lock, as a wrong password
    does (5, then 15 minutes);
  - five codes an hour at most (`too_many_codes`).
- **M4 (the script):** `scripts/verify-audit-chain.mjs` requires the
  published keys, and refuses a file:
  - that no signed checkpoint covers (to its last entry, unless
    `--allow-unanchored-tail` is given);
  - whose entries do not number what its header claims;
  - with a body of another entry or another organization.
- **M5 (what counts as checked):** a day is checked only when a break was
  found, or a checkpoint that holds was signed that day. The weekly email
  goes with the week's first checkpoint that holds. Neither can be stood in
  for by a row the application writes.
- **L1 (cleared keys):** with a key configured, an unsigned checkpoint is a
  break, unless it is older than `AUDIT_SIGNED_SINCE`.
- **L2 (reviewers' reads):** an external reviewer's read is recorded before
  the answer, with the route's parameters and the query (a search by its
  length only).
- **L3 (chain downloads):** the chain file waits for the reader. Each
  client has one chain download at a time (429 `export_in_progress`).
- **L4 (test clean-up):** the clean-up's registry check reports its own
  failure.
- **L5 (codes in the outbox):** in production, no code is sent in outbox
  mode (503 `code_not_sent`).
- **Info items:**
  - staff email in old entries is never shown;
  - external reviewers see no sign-in address;
  - external reviewers are never in a document's audience: never asked to
    acknowledge, reminded or counted.
- **Single sign-on:** an external reviewer signs in with a password and a
  code. At a client that signs in through single sign-on only, reviewers
  cannot sign in until single sign-on is built, which must then decide how
  they do.

### The redaction register (security reviews 38 and 39)

When card data or similar must be removed from an entry
(`docs/deployments/card-data-purge.md`, 5.3), the operator runs the
`redact-audit-entry` job (`src/platform/redact-audit-entry.ts`,
`run-job.sh … redact-audit-entry`). In one transaction, under the chain
check's lock for the client, it:

- refuses an entry that is not as sealed, or as its last signed
  redaction left it;
- refuses a marker, "ordered by", reason or operator that holds a card
  number however typed (`src/security/card-numbers.ts`), and a marker with
  a run of six digits or more;
- replaces one field of `changes` with the marker;
- inserts a row in `audit_redactions`: the client, the entry's number and
  id, the field's path, the marker, the body hash before and after, who at
  the client ordered it, the reason, who at Trustline ran the job, and
  when. No hash of the removed value alone is kept (review 39, M2);
- signs that row with the register's own key (`AUDIT_REDACTION_KEY`,
  `RedactionKeys.sign`), every column but the id; without the key, or with
  a retired one, it refuses;
- writes `audit_entry_redacted` in the client's own trail (sealed as any
  entry: the entry's number, the field, who ordered it and why) and
  `audit_redaction` in `platform_audit_log`.

**Who can write it.** The app role can only read it, under the tenant
policy; the platform role cannot touch it. Triggers refuse update, delete
and truncate to everyone, but for the owner role they are a guard against
accidents only: the owner gets round them with
`session_replication_role = replica` or `disable trigger`, as a client's
deletion does. What holds against the owner is the signature (review 39,
C1).

**The check** accepts a body hash that differs from the seal only when:

- every register row for that entry is signed by a redaction key in
  `AUDIT_REDACTION_PUBLIC_KEYS` (a retired one within its cut-off, below) and the signature holds. A row that is unsigned, signed
  with an unknown key, or whose words were changed is itself a break,
  `content_changed`, at its entry;
- the rows are of that very entry (`entry_id`), and lead one from another,
  by their hashes, from the sealed `body_hash` to the hash found now (no
  two rows from the same hash);
- each masked field now holds its marker.

It then reports the entry in `redactedSeqs`, reads on, records how many in
`audit_chain_verifications.redacted`, and tells the holders of
`audit.view` and `settings.manage` the first time a check reads each
redaction (`audit_entry_redacted` notice). Any other difference is still
`content_changed`.

**The register's own key (review 41, M1).** Rows are signed with
`AUDIT_REDACTION_KEY`, never the checkpoints' key, held only by the
redaction job's identity (`<prefix>-redact-id`), which reads nothing else
but the owner's URL. The API checks rows with `AUDIT_REDACTION_PUBLIC_KEYS`
(`RedactionKeys`, `src/audit/redaction-keys.ts`), a list that never checks
a checkpoint. A key replaced stays in the list and still checks its rows;
a key listed in `AUDIT_REDACTION_RETIRED_KEY_IDS` signs nothing new, and
checks its rows up to its cut-off (below). A row under a key not in the
list is a break. The keys are published at `/audit/keys` under
`redactionKeys`, apart from `keys` (checkpoints) and `exportKeys`:
`{ keyId, algorithm, publicKey, retired, retiredAt }`, with `publicKey`
null for an id retired without its key, and `retiredAt` the cut-off (null
for a key not retired).

**A retired key's cut-off (review 43, S4).** A key is retired as
`<key id>@<moment>` in `AUDIT_REDACTION_RETIRED_KEY_IDS` (ISO 8601 with its
zone; comma-separated; the earlier moment if listed twice). A row under it
holds only if it was made by that moment, and the row's own `redacted_at`
is no proof: the key signs it. What the redaction key cannot make is a
checkpoint. So the row's `audit_entry_redacted` entry, at number N, must be
covered by a trusted checkpoint (signed, under a checkpoint key the API
knows) at a number of N or more, signed at or before the cut-off
(`madeByCutOff`, `src/audit/redaction-keys.ts`). Otherwise the check
reports `content_changed` at the masked entry, on the daily check as on
the full one.

- Until the cut-off has come, every row holds: the running check is about
  to sign the checkpoint that covers it.
- A redaction made after the client's last checkpoint before the cut-off
  is therefore a break, forged or not: they cannot be told apart. For a
  routine retirement the cut-off is set after the nightly checks that
  followed the key's last use; after a compromise those rows are compared
  with their purge records by hand. Nothing yet accepts such a row again
  (that needs a new kind of signed row, and a decision).
- A retired key whose public key is listed and which has no cut-off, or one
  that cannot be read, still checks every row; it is a problem said at
  start, and in production the API does not start
  (`redactionKeysBootProblem`).
- A checkpoint under a checkpoint key that was itself retired anchors
  nothing.

**The trail's own entry is required (review 41, S1).** Every signed row
read must have exactly one sealed `audit_entry_redacted` entry later in the
chain with the same redaction id, entry number and field, and every such
entry must name a signed row; otherwise the check reports
`content_changed`. An entry with signed rows must be as the last one left
it: a masked value put back is a break too (C1). The job checks every
earlier row of the entry before building on it, refuses a path key that
starts with `-`, and records the container group it ran in (C3).

**On the daily check (review 43, C1).** The daily check reads from the last
signed checkpoint, so a row of an older entry is not read against its
body that day; the entry of the trail that says it is. For such a row the
check counts those entries: more than one read that day, or one read that
day and another before the window, is `content_changed` at the later one.
The weekly full check counts them all, as before.

**What the hashes still reveal (review 39, decision 2).** A redacted
entry's `body_hash`, its `hash`, every later link and every signed
checkpoint are computed over the entry as it was. Whoever can read the
rest of the entry (the trail, the export, the chain file) knows every part
of the body but the masked value, so these hashes confirm a guessed value.
For a field that held only a card number, or whose other text is known
elsewhere (often the next entry, after the person removed it), guessing
the number is quick. They cannot be changed: re-sealing cannot be told
apart from tampering. The residual risk is accepted on the record, the
assessor is told for each masked entry (card-data-purge.md, 5.3), and the
next chain version (`trustline-audit-entry-v2`) commits to `changes` with
a random salt per entry, or per JSON leaf under a Merkle root, so that a
redaction destroys the salt and the hashes reveal nothing.

**The chain file and the published script apply the register** (8
December 2026): the file carries the rows of the entries it gives in full
("The chain file format", line 4), and
`apps/api/scripts/verify-audit-chain.mjs` holds a masked entry to them as
the full check does (step 7), cut-off included, and names the entries it
read past. Tested with a masked entry in `audit-chain.e2e-spec.ts`. Not
built: the in-browser verification page (below), which does not exist yet.

### Not built yet

- The web screens (the viewer, the status notice, the external reviewer
  screens, and the labels in the dictionaries): Maya, from
  `audit-api-contract.md`.
- Chaining `platform_audit_log` (spec step 7, second half).
- The in-browser verification page, and publishing the format and keys on
  Trustline's site.
- Step 8: a timestamping service, operators' database access, and more
  recorded reading.

The reviews due:

- `security-reviewer` after steps 4 and 6 (steps 2 and 3: review 12, fixed);
- `bilingual-reviewer` for the new labels (steps 4 to 7) and the two new
  emails (the weekly head, the sign-in code).
