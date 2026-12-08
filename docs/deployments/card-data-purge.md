# Card data found in Trustline: the operator's runbook (PCI DSS 12.10.7)

**Status: draft, written from the code and the deployment files on 4
December 2026. It has not been run.** The SQL in it has not been executed
against a database. Rehearse it on a restored copy (step 3) before it is
ever used on the live one, and correct this file from what you find.

For whoever operates the company's Trustline on Azure (`deploy/azure`),
working with the company's security officer. It covers one situation: a
full card number (PAN), or other cardholder data, has got into Trustline,
which is meant to hold none (`pci-company-setup.md`, section 14).

Trustline refuses text that looks like a full card number, so this should
be rare. The ways it can still happen:

- inside a **PDF, image or Office file** attached as evidence, which
  cannot be read by the check;
- in text the check did not recognize (digits broken up by words, a number
  that fails the check digit but is real, a partial number with other data
  that identifies the card);
- in data loaded before the check existed or by a route that bypasses it.

## The rules while you do this

1. **Never write the number down.** Not in a ticket, a chat, an email, this
   file, a shell command or an SQL statement. The database's log records
   the owner role's statements; a number typed into SQL would be copied
   into Log Analytics for a year. Work by **record reference and row id**,
   and find numbers by **pattern**.
2. **No screenshots** of the record while the number is on screen.
3. **Two people.** The operator does the work; the security officer
   watches, decides, and signs the purge record (step 9). Nobody purges
   alone.
4. **Change only what holds the card data.** Mask the digits; leave the
   rest of the record as it is. Never delete a record, an audit entry or a
   row of the audit chain.
5. **This is an incident.** It is recorded in Trustline, in the category
   "Card data found outside the cardholder data environment", by its
   reference and location only.

## Who does what

| Who | Does |
|---|---|
| Whoever finds it | Tells the security officer at once, by phone or in person, saying **where** (the record's reference), never the number. Does not copy, forward or try to fix it. |
| Security officer | Opens the incident, decides how serious it is, decides who outside must be told (step 10), approves the purge and signs its record. |
| Operator | Contains, finds, removes, checks, handles backups and logs, writes the purge record. |
| A second security officer or the PCI compliance manager | Reviews the purge record afterwards. |

## Step 1. Record it and contain it (first hour)

1. The security officer reports the incident in Trustline: category "Card
   data found outside the cardholder data environment", the reference of
   the record where it was found, and nothing of the number. From here the
   incident's reference is the name of this purge (written `INC-…` below).
2. Find out, by asking and not by searching yet: which record, which field
   or file, who entered it and when, and how many numbers (one, or a file
   of thousands). **Whose cards and how many** decides step 10.
3. **If it is in an attached file** and the record is still open, the
   quickest containment is the application's own: remove the file from the
   record with a reason. The bytes are deleted from storage and the row is
   kept, marked removed. (There is no screen for attachments yet; until
   there is, this is `POST /api/v1/attachments/:id/remove` with a reason, by
   someone who may remove it. See `docs/specs/attachments.md`.) Then go to
   step 6 for the storage's own copies.
4. **If many people can see it** and it cannot be removed from the screens
   (text in a closed, signed or audited record), take the application
   offline until it is masked:
   `az webapp stop -g rg-trustline -n trustline-web-<suffix>`. An hour's
   outage is cheaper than a wider exposure. For a single number in a
   record a few handlers can see, leave it running and go on.
5. Note the time containment was done.

## Step 2. Know where a piece of text is copied to

A piece of text typed into one field does not stay in one row. Before
searching, know the places. All tables are in the `public` schema and
every row has `tenant_id`.

**The record itself, and its history**

| Record | Text lives in | Copies and history |
|---|---|---|
| Incident | `incidents` (`description`, `immediate_action`, `closure_summary`, `rejection_reason`, `sentinel_release_reason`), `incident_comments.body` | `incident_events.details`; `incident_notices` (`name`, `note`, `their_reference`, `not_required_reason`) |
| Action | `actions` (`title`, `description`, `completion_note`, `verification_note`, `cancel_reason`, `evidence_reference`), `action_notes.text` | `action_text_versions` (`text`, `context`, `reason`): every earlier wording; `action_events.details` |
| Investigation | `investigations` (`title`, `summary`, `findings`, `conclusions`), `investigation_notes`, `investigation_timeline`, `investigation_why_chains`, `investigation_causes`, `investigation_recommendations` | `investigation_note_versions`; `investigation_reports.content` (the signed report) |
| Document | `documents` (`title`, `keywords`, `references`), `document_versions` (`sections`, `content`, `change_summary`) | every earlier version; `document_review_rounds`; `document_reviews.comment`, `approval_run_steps.comment`; drafting: `drafting_sessions.request`, `drafting_messages.body`, `drafting_versions` |
| Risk | `risks` (`title`, `cause`, `event`, `consequence`), `risk_ratings.rationale`, `risk_controls.description`, `risk_notes.text`, `risk_reviews.comment`, `risk_acceptances` | `risk_events.details`; `risk_assessments`, `risk_assessment_rows` |
| Training | `training_courses`, `training_course_versions` (`content`, `links`), `training_questions`, `training_notes.text` | every earlier version; `training_quiz_attempts.answers` |
| Committee | `committee_minute_items`, `committee_proposed_actions`, `committee_meetings` (`matters_arising`, `signed_content`) | `signed_content` is the signed copy of the minutes |
| Provider, check, inventory | `providers`, `provider_responsibilities.note`, `provider_reviews.note`, `control_checks`, `control_check_occurrences` (`note`, `review_note`, `evidence_reference`), `inventory_components`, `inventory_crypto` | |
| Attached file | `attachments.file_name` (the name only); the bytes are in Blob storage | step 6 |

**Copies made by Trustline itself**

| Where | What |
|---|---|
| `audit_log.changes` | Some entries carry the old and new wording of what was changed. Step 5. |
| `email_outbox` (`subject`, `text_body`, `html_body`) | Emails Trustline sent that quoted the record. The emails themselves are in people's mailboxes (step 7). |
| `notifications.data` | In-app notices; normally references only. |
| `ai_suggestions`, `assistant_messages`, `assistant_actions`, `drafting_*` | Only if AI features are on. If they are, the text may also have been sent to the AI provider: tell the security officer. |
| `report_packs.content`, `measure_snapshots.details` | Signed report packs; normally figures only. |
| `data_exports` and the `exports` file share | A full data export made after the number was entered contains it. Step 6. |
| PDFs people downloaded | Record PDFs, report packs, exports saved on laptops. Step 7. |

**Outside the database:** Blob container `attachments`, Azure Files share
`exports`, the database's automated backups and any logical dumps (step
8), Log Analytics (step 7).

## Step 3. Work on a copy first

Unless the exposure is so wide that waiting is worse, rehearse on a copy:

1. Restore the server to a new one at the current time
   (`az postgres flexible-server restore`, as in `deploy/azure/README.md`,
   "Backups"). It is private like the original.
2. Run steps 4 and 5 there. Check the application against it if you can.
3. **Delete the restored server** when done: it holds the card data too.
   Note its name and the time it was deleted in the purge record.

How to reach the database: it accepts connections only from the `api` and
`jobs` subnets. Run `psql` from a container in the `jobs` subnet, as the
owner role, with the owner's URL read from the admin vault inside the
container (as `run-job.sh` does). Do not paste the URL into a command
line. There is no ready-made job for this yet (see "Proposals").

The owner role is not subject to row security, so **every statement must
name the client**: `where tenant_id = '<the client's id>'`.

## Step 4. Find every copy, by pattern

Search for what a card number looks like, not for the number. This
pattern matches 13 to 19 digits, allowing spaces or dashes between them:

```
[0-9]([ -]?[0-9]){12,18}
```

It also matches long reference numbers and phone numbers, so each hit is
looked at by the security officer, on the operator's screen, and judged.

This lists, for one client, every text and JSON column that has a match,
with the number of rows. It prints counts only, never the text:

```sql
-- Read only. Lists table, column and number of rows matching the pattern.
do $$
declare
  c record;
  n bigint;
  client constant uuid := '00000000-0000-0000-0000-000000000000'; -- the client's id
  pattern constant text := '[0-9]([ -]?[0-9]){12,18}';
begin
  for c in
    select col.table_name, col.column_name
    from information_schema.columns col
    join information_schema.columns t
      on t.table_schema = col.table_schema and t.table_name = col.table_name and t.column_name = 'tenant_id'
    where col.table_schema = 'public'
      and col.data_type in ('text', 'jsonb', 'ARRAY', 'character varying')
      and col.table_name not in ('audit_chain', 'audit_chain_heads', 'audit_chain_checkpoints')
  loop
    execute format('select count(*) from %I where tenant_id = $1 and %I::text ~ $2', c.table_name, c.column_name)
      into n using client, pattern;
    if n > 0 then
      raise notice '% . % : % row(s)', c.table_name, c.column_name, n;
    end if;
  end loop;
end $$;
```

**A second pass, over the tables that have no `tenant_id`.** The search
above only reads tables whose rows belong to a client. A few tables do
not: Trustline's own log (`platform_audit_log.details`, which can hold
text about a client), `client_deletions`, `export_second_approvals`,
`tenants`, `ai_provider_connections` and the other platform tables. Search
them too, with no client filter. They hold every client's rows, so a hit
is looked at with extra care and only the row that concerns this client is
touched:

```sql
-- Read only. Tables without tenant_id: table, column and number of rows matching the pattern.
do $$
declare
  c record;
  n bigint;
  pattern constant text := '[0-9]([ -]?[0-9]){12,18}';
begin
  for c in
    select col.table_name, col.column_name
    from information_schema.columns col
    join information_schema.tables t
      on t.table_schema = col.table_schema and t.table_name = col.table_name and t.table_type = 'BASE TABLE'
    where col.table_schema = 'public'
      and col.data_type in ('text', 'jsonb', 'ARRAY', 'character varying')
      and not exists (
        select from information_schema.columns x
        where x.table_schema = col.table_schema and x.table_name = col.table_name and x.column_name = 'tenant_id')
  loop
    execute format('select count(*) from %I where %I::text ~ $1', c.table_name, c.column_name) into n using pattern;
    if n > 0 then
      raise notice '% . % : % row(s)', c.table_name, c.column_name, n;
    end if;
  end loop;
end $$;
```

`platform_audit_log` is Trustline's own trail and is insert-only for the
application. If the number is in it, treat it as the audit trail is
treated in 5.3: it is not masked until that can be recorded.

Then, for each table and column either search names, list the row ids (still not the
text), and look at each row once, on screen, with the security officer:

```sql
select id from incident_comments
where tenant_id = '<client id>' and body ~ '[0-9]([ -]?[0-9]){12,18}';
```

Write the confirmed rows into the purge record as **table, column, row
id**. Hashes, salts and ids will match the pattern in some columns
(`*_hash`, `storage_key`, `sha256`): those are not card data.

Also search by the **record**: every row of the tables in step 2 that
belongs to the affected incident, action, document and so on, including
its versions and its events, whether or not the pattern matched. A number
broken up by words will not match.

## Step 5. Mask it

**Mask, do not delete.** Replace the digits with a marker that says what
happened and where to look:

```
[card data removed, INC-2026-00042]
```

Do it in **one transaction**, with the API stopped
(`az webapp stop -g rg-trustline -n trustline-api-<suffix>`), so that
nothing is written halfway and no background job is running.

### 5.1 Ordinary rows

```sql
begin;

-- A text column:
update incident_comments
set body = regexp_replace(body, '[0-9]([ -]?[0-9]){12,18}', '[card data removed, INC-2026-00042]', 'g')
where tenant_id = '<client id>' and id = '<row id>';

-- A JSON column holding text per language ({"en": "...", "ar": "..."}): mask each language's value as text,
-- so that only the inside of a string is ever rewritten and the result is always valid JSON.
update risks
set cause = (
  select jsonb_object_agg(key, to_jsonb(regexp_replace(value #>> '{}', '[0-9]([ -]?[0-9]){12,18}', '[card data removed, INC-2026-00042]', 'g')))
  from jsonb_each(cause)
)
where tenant_id = '<client id>' and id = '<row id>'
  and jsonb_typeof(cause) = 'object'
  and not exists (select from jsonb_each(cause) where jsonb_typeof(value) <> 'string');

-- ... one statement per confirmed row, by id ...

-- Check before committing: the search of step 4 finds none of the confirmed rows.
commit;
```

Always by row id. Never run the replacement over a whole table: it would
also rewrite reference numbers that only look like card numbers.

**JSON that is not simply text per language** (`incident_events.details`,
`audit_log.changes`, `document_versions.sections` and `content`,
`drafting_*`, `assistant_*`, and any column the statement above leaves
untouched because a value is not a string): do **not** rewrite the
column's whole text and cast it back. If the digits are stored as a JSON
number and not inside a string, replacing them with the marker gives
invalid JSON, the cast fails, and the whole transaction is lost. Instead,
look at the row's structure (keys only:
`select jsonb_path_query_array(details, '$.keyvalue().key') …`), find the
key that holds the digits, and set that one value:

```sql
-- The path is the place of the value inside the JSON; to_jsonb(...) always writes a quoted string.
update incident_events
set details = jsonb_set(details, '{to,description}', to_jsonb('[card data removed, INC-2026-00042]'::text))
where tenant_id = '<client id>' and id = '<row id>';
```

Where the value is a long text and only the digits should go, mask inside
it: `to_jsonb(regexp_replace(details #>> '{to,description}', '<pattern>', '<marker>', 'g'))`.
After each such update, check `jsonb_typeof(details)` is unchanged.

If the pattern does not match the way the number was written, the
security officer dictates the replacement for that one row and the
operator replaces the **whole field** with the marker. The number is
still never typed.

### 5.2 Rows the database refuses to change

Many tables have a trigger that refuses a change once the record is
signed, closed or published: `document_versions`, `documents`,
`investigations`, `investigation_reports`, `committee_meetings`,
`report_packs`, `control_check_occurrences`, `training_course_versions`,
`training_quiz_attempts`, `risks`, `risk_assessments`, `risk_acceptances`,
`actions`, `attachments`, `incident_notices`, `approval_run_steps`,
`document_acknowledgements` and others. The update will fail with the
trigger's message. For those rows only:

```sql
begin;
alter table document_versions disable trigger user;   -- locks the table until commit
update document_versions set ... where tenant_id = '<client id>' and id = '<row id>';
alter table document_versions enable trigger user;
commit;
```

- Enable the triggers again **inside the same transaction**. If the
  transaction fails, the disabling is undone with it.
- Afterwards, confirm none is left disabled:
  `select tgrelid::regclass, tgname from pg_trigger where tgenabled = 'D' and not tgisinternal;`
  must return no rows.
- **What this breaks, and must be written in the purge record:** a signed
  record keeps a hash of what was signed (`signatures.content_hash`, and
  `content_hash` on minutes, report packs, investigation reports and
  course versions). After masking, the content no longer matches its
  hash. **Do not recompute the hash**: that would be forging what was
  signed. The signature stays, the mismatch stays, and the purge record
  explains it. List every signed record touched, by reference.

### 5.3 The audit trail

Look at `audit_log.changes` only if step 4 named it. Most entries hold
ids and field names, not wording.

**Mask an audit entry only with the `redact-audit-entry` job, never by
hand.** The job masks one field of one entry and records it in the
redaction register (`audit_redactions`), in one transaction; the chain
check then knows the entry was masked on purpose.

**How the trail is protected** (`docs/specs/audit-trail.md`, "Tamper
evidence"; `apps/api/src/audit/chain-check.service.ts`):

- Each entry has a row in `audit_chain` with `body_hash`, the hash of the
  entry's content, and `hash`, which links it to the entry before.
- **Every night** Trustline checks each client's chain **from the last
  signed checkpoint to the head**, and signs a new checkpoint.
- **Once a week** it checks the whole chain **from entry 1**, and stops at
  the first entry found wrong.

**What the register changes.** An entry whose content no longer matches
its `body_hash` is a break (`content_changed`), unless the register holds
a redaction of it that leads from the sealed `body_hash` to exactly the
content found now. Then the entry is counted as **redacted**, the check
**reads on past it**, and the nightly checkpoints go on being signed. Any
other change, to that entry after its redaction or to any other entry, is
still a break. The seal, the links and the checkpoints are never touched.

The register can be written only by the owner role, which only the
operator jobs use. The running API can read it (for the check) but cannot
write it. Triggers refuse changing or removing a row, but the owner can get
round them: what protects a row is that the job **signs** it with
the redaction register's own key (`audit-redaction-key`, read only by
the redaction job's identity, never the checkpoints' key). The check takes only rows whose
signature holds; any other row is itself reported as a break. Each row
keeps:

- the client and the entry's number in the chain;
- the path of the field that was masked, and the marker put there;
- the entry's body hash before and after (never the value, nor a hash of
  the value alone);
- who at the client ordered it, the reason, who at Trustline ran the job,
  and when.

The job also writes `audit_entry_redacted` in the client's own trail
(which entry, which field, who ordered it and why), and `audit_redaction`
in Trustline's own log, never the value. The first check that reads the
redaction tells the client's holders of `audit.view` and
`settings.manage`.

**The order:**

1. Contain it (restrict who holds `audit.view` to the security officers
   for the time being; an external reviewer's access is ended or not
   started).
2. Find each entry and the field that holds the number, on the copy
   (step 3). Give the entry by its number in the chain, not by its id:

   ```sql
   select c.seq, e.action, e.occurred_at
   from audit_log e join audit_chain c on c.entry_id = e.id
   where e.tenant_id = '<client id>' and e.changes::text ~ '<pattern of step 4>';
   ```

   The field is the path of keys into `changes`, joined by dots, for
   example `description.en` or `changed.description.from`. If a field
   holds the number among other text, the whole field is replaced:
   that is what the purge record says.
3. Check the client's chain first (Administration › Audit trail, or the
   last nightly result). If it is already broken, stop and treat that as
   its own incident: the job refuses an entry that is not as sealed, so
   tampering is never passed off as a redaction.
4. Run the job for each field, from the operator's machine. Do not put
   the value being removed anywhere in the command, only where it is:

   ```bash
   ./deploy/azure/run-job.sh rg-trustline trustline <suffix> <imageTag> \
     redact-audit-entry <client id> <seq> description.en \
     "[card data removed, INC-2026-00042]" \
     "<who at the client ordered it, and how>" "<reason, with the incident reference>"
   ```

   The values are written as they are, quotes and backslashes included;
   line breaks are refused. The marker is exactly `[card data removed]` or
   `[card data removed, INC-2026-00042]` (the incident's reference), nothing
   else; the chain check refuses any other (security review 43, S1). No
   value may hold a card number however typed. An entry that records a
   redaction (`audit_entry_redacted`) is never masked. The job
   records who at Trustline ran it (your Azure sign-in) and the container
   group it ran in, and runs as its own identity, which reads only the
   owner's URL and the redaction key. Azure's own record of the run (the
   Activity Log, and the vaults' reads of the two secrets) is kept in Log
   Analytics as long as purge records (`redactionEvidenceDays` in
   `deploy/azure/main.bicep`; `deploy/azure/README.md`, "Logs"). On a
   Docker Compose deployment the job is run with
   `deploy/scripts/redact-audit-entry.sh` instead (`deploy/README.md`, "The
   redaction register's key"), with the same values after the private key
   file. The job prints the register
   row's id and the body hash before and after. It refuses a field that is
   missing or already masked.
5. Confirm with the checks. There is no check on demand: the nightly
   check reads the entry only if it is newer than the last signed
   checkpoint, the weekly full check always does. As the owner, on the
   database:

   ```sql
   select run_at, full, result, kind, redacted from audit_chain_verifications
   where tenant_id = '<client id>' order by run_at desc limit 3;
   ```

   After the next full check (`full` true), the result is `passed` and
   `redacted` counts the masked entries it read. A `failed` result is a
   break: report it as tampering.
6. Write the register rows' ids in the purge record (step 9, point 7).

**What the chain's hashes still reveal (security review 39, decision
2).** The masked value is gone from the entry, but the entry's
`body_hash`, its `hash`, the later links and the signed checkpoints were
computed over the entry as it was. Whoever can read the rest of the entry
(the trail, the export, the chain file) can confirm a guessed card number
against them. If the field held only the number, or the rest of its text is
known elsewhere (often the next entry, after the person removed it), the
number can be found quickly. These hashes cannot be changed. So, for each
masked entry:

- record in the purge record whether the rest of the field is known
  elsewhere, and if so say that the chain's hashes of that entry can
  confirm a guessed card number;
- tell the assessor, who decides whether it is in scope (it is likely not
  "stored PAN" under 3.5.1.1, as it is not a hash protecting the number,
  but it is recoverable and they must see it);
- keep `audit.view` and exports limited, as step 1 says. Never claim the
  hashes reveal nothing.

The next chain version is to commit to each entry's content with a random
salt that a redaction destroys, which closes this.

**Never** touch `audit_chain`, `audit_chain_heads` or
`audit_chain_checkpoints`. Never mask an entry by `update` as the owner:
the check reports that as tampering, and since checks start after the
last checkpoint, it leaves entries no automatic check reads again.

**Not to be used in production yet** (security review 43, decision 5).
Section 5.3 stays off until every item under "Still blocks production"
below is done. State on 8 December 2026:

**Closed in code and scripts** (built and tested without Azure; the Azure
parts are not yet compiled or deployed, see the last blocking item):

- **S1, the marker template and the job's rules inside the check:**
  closed earlier (the fixed marker, the path rules, both applied to every
  signed row by the chain check).
- **S2, upgrade:** `deploy/azure/upgrade-redaction-key.sh` adds
  `audit-redaction-key` and `audit-redaction-public-key` to an existing
  app vault and changes nothing when run again
  (`deploy/azure/README.md`, "Upgrade"). The API already says every
  problem with its key lists at start, and does not start in production
  with one, or with the private key in its own process.
- **S3, log retention:** the template exports the subscription's Activity
  Log and both vaults' `AuditEvent` logs to Log Analytics and keeps them
  `redactionEvidenceDays` (`deploy/azure/README.md`, "Logs"). Log
  Analytics is not immutable storage: say so to the assessor.
- **S4, cut-off:** a retired redaction key is written
  `<key id>@<moment>`. It checks a row only if the row's own entry in the
  trail lies under a signed checkpoint made by that moment; a row it signs
  later is a break on the next check, daily or full. So retiring a key now
  answers its compromise (`deploy/azure/README.md`, "Identities and
  vaults": how to choose the moment, and what becomes a break).
- **C1, the daily window:** the daily check counts the trail's entries of
  a redaction of an entry older than its window.
- **The chain file and the published script** now carry and apply the
  register: a masked entry is read past and named, as by the full check.
- **A runner for Docker Compose:** `deploy/scripts/redact-audit-entry.sh`.

**Still blocks production:**

- **PIM / just-in-time access** for `<prefix>-redact-id` and for resource
  group Contributor (S1). This is set in the company's own Entra tenant,
  by its owner; nothing in this repository can do it.
- **Alerts** on any container group using that identity, and on each
  `SecretGet` of `audit-redaction-key` (S1). Also the company's tenant
  work. The two signals are now in the workspace (`AzureActivity`,
  `AZKVAuditLogs`), so the alert rules have something to read.
- **The retention figure:** set `redactionEvidenceDays` to how long the
  company keeps purge records. 2555 days (seven years) is a placeholder
  nobody has decided.
- **A decision** on redactions made between a client's last checkpoint and
  a compromised key's cut-off: they become breaks and nothing accepts them
  again (`docs/specs/audit-trail.md`, "A retired key's cut-off").
- **A first deployment of the Azure parts:** the new Bicep was written
  without a Bicep CLI and never compiled; `upgrade-redaction-key.sh` was
  run only against a stand-in for `az`; the Compose runner was not run
  against a deployment (`deploy/azure/README.md`, top).
- **A rehearsal of this whole runbook** on a restored copy, 5.3 included:
  a masked entry, the nightly and the full check after it, the chain file
  checked with the published script, a key retired with a cut-off. This
  file is still a draft that has not been run.

**What the register does not cover:**

- the chain file a client downloads now holds the register's rows of the
  entries it gives in full, and `apps/api/scripts/verify-audit-chain.mjs`
  reads past a masked entry as the full check does, naming it. Give the
  assessor the file, the script, and the whole answer of
  `/api/v1/audit/keys` (it holds the redaction keys under
  `redactionKeys`, each with its id, whether it is retired, and its
  cut-off). A file must run on to the trail's own entry of the redaction,
  or the script fails it. Checking one entry by hand with `sha256sum`
  still shows a masked entry as not matching its `bodyHash`: the
  redaction lines after it say why;
- on a Docker Compose deployment nothing outside the server records who
  ran the job: keep the server's own record of the session as long as
  purge records;
- Trustline's own log, `platform_audit_log`, is not chained. A number
  there is masked as an ordinary row (5.1) and listed in the purge record.

### 5.4 After masking

1. Run the search of step 4 again: no confirmed row is found.
2. Start the API, open each affected record in the application, and read
   it: the marker is there, the page works, in every language the client
   uses.
3. Note in the incident (by reference only) that the masking was done.

## Step 6. Files: Blob storage and the exports share

**An attached file** is stored as a blob named `<client id>/<attachment
id>` in the container `attachments`. If it could not be removed through
the application (the record is closed):

1. Delete the blob:
   `az storage blob delete --account-name <account> --container-name attachments --name <client id>/<attachment id> --auth-mode login`.
   Your own account needs a data role on the container for this; the
   operator's deployment rights do not include it. Grant it for the purge
   and remove it after, and write both in the purge record.
2. **The storage keeps deleted blobs for 7 days** (soft delete, set in
   `main.bicep`). The file is recoverable until then. Write the date it is
   truly gone in the purge record. Whether it can be purged sooner depends
   on the account's "permanent delete" setting: check Azure's current
   documentation before relying on it.
3. Mark the row as the application would, so that the screens say the file
   was removed and do not offer a broken download: set `removed_at`,
   `removed_by` (the security officer's user id) and `remove_reason`
   ("Card data, INC-…") on the `attachments` row, with its trigger
   disabled as in 5.2. If the file's **name** held the number, mask
   `file_name` too.
4. The malware scanner (Defender for Storage) saw the file but keeps no
   copy.

**Data exports.** List the client's exports made between the time the
number was entered and the time it was masked:

```sql
select id, requested_at, storage_key from data_exports
where tenant_id = '<client id>' and requested_at >= '<when it was entered>';
```

Each archive is a file on the `exports` share, encrypted with the export
storage key. Delete those files from the share and tell the security
officer who downloaded them (the audit trail records each download): the
copies on their computers hold the number too.

## Step 7. Copies outside the database

- **Emails.** If `email_outbox` held the number, the email reached
  mailboxes. Ask whoever administers the mail system to find and purge the
  message from every mailbox, by its subject and time, not by the number.
- **Downloaded PDFs and exports.** Ask each person who downloaded the
  record's PDF, a report pack or an export in the period to delete it and
  empty their recycle bin, and to confirm.
- **Logs.** Trustline's own logs are written not to hold field text (the
  card-number refusals log a count only). The database's log
  holds the owner role's statements: if this runbook was followed, no
  number is in them. If a number was typed into SQL by mistake, it is in
  Log Analytics for up to 365 days: use the workspace's purge request for
  that time range and write its request id in the purge record.
- **The restored copy** of step 3: deleted, with the time.
- **AI providers**, if AI features are on and the text was sent: the
  security officer raises it with the provider under the contract.

## Step 8. Backups

Backups taken between the moment the number was entered and the moment it
was masked contain it. They cannot be edited.

| Backup | What to do |
|---|---|
| **Flexible Server's automated backups** (35 days, with a copy in the paired region) | They cannot be altered or deleted one by one. They age out: **35 days after the masking, no automated backup holds the number.** Write that date in the purge record. |
| **Long-term (vaulted) backups**, if Azure Backup was added | List the recovery points in the period. Either delete them (and record that those days can no longer be restored), or keep them to their expiry and record the date. The security officer decides, in writing. |
| **Logical dumps** from `deploy/scripts/backup.sh` (`trustline-db-*.dump.age`, `trustline-files-*.tar.age`) | Encrypted with age to public keys; only the holders of the private key can read them. Delete the ones in the period, locally and off-site. If the off-site container is immutable, they cannot be deleted before its retention ends: record that date. |
| **Snapshots of the `exports` share**, if any | As for the long-term backups. |

Until the last of those dates:

- **Any restore from the period brings the number back.** Keep the exact
  statements of step 5 (they hold ids and the pattern, never the number)
  with the purge record. A restore to a point in the period is not put
  into service until they have been run again on it.
- Encryption does not make a backup "not card data". It limits who can
  read it: say so, and say who holds the keys, in the purge record.

## Step 9. The purge record

Write it the same day, as a document in Trustline (type Procedure,
restricted to the security officers), named by the incident's
reference. It contains no card data. It says:

1. The incident's reference; who found it, when; when it was entered and
   by which route (so the route can be closed).
2. How many numbers, of what kind (full number, with or without other
   data), and whose cards, in words.
3. Who could have seen it: the roles that can read that record, the
   people emailed, the people who downloaded it.
4. Every place it was found: table, column, row id; blobs; export files;
   emails.
5. What was done to each, when, by whom, and who watched.
6. Every signed record whose content no longer matches its signature's
   hash, by reference, with the sentence: "The content was changed on
   [date] by the operator to remove card data, under [incident]. The
   signature was not changed."
7. The audit trail: whether any entry held the number; if so, each entry
   masked under 5.3, by its number in the chain and field, with the
   redaction register row's id, who at the client ordered it, the first
   full chain check after it that passed with the entry counted as
   redacted, and whether the rest of the field is known elsewhere (the
   hashes then confirm a guessed number, 5.3) and when the assessor was
   told.
8. Backups: each kind, and the date after which none holds the number.
9. Who was told, and when (step 10).
10. What will stop it happening again.

Signed (approved in Trustline) by the operator and the security officer,
reviewed by the second security officer. Add an action on the incident
for each date in 8, due on that date, to confirm it.

The client's audit trail entries for the incident are the system's own
record that something happened. There is no audit entry today that says
"card data was purged": the purge record is that statement.

## Step 10. Who must be told

The security officer decides and does this; the operator supplies the
facts. In order:

1. **The security officer and the PCI compliance manager:** at once (step
   1).
2. **Whoever entered it,** to learn how, and so that it stops. Not as
   blame: a report that card data was found is exactly what staff are
   asked to make.
3. **The company's assessor (QSA):** Trustline is declared out of scope
   because it holds no card data. A full number in it, and in its backups
   for a time, is something they must hear from you and not find.
4. **The acquirer and the card brands:** only if this is, or may be, a
   compromise: the number was exposed to people or systems that should
   not have had it, beyond the staff who handle such incidents. Then the
   incident-response plan and the incident's **External notifications**
   log apply, with their deadlines, counted from when it was first
   suspected.
5. **The bank customer** whose cardholders they are, as its contract says.
6. **The data protection contact,** if the card data identifies people:
   whether an authority must be told is their judgement.
7. **Trustline (the supplier),** so that the route the number came in by
   can be closed in the product.

## Afterwards

- The incident is closed only when the purge record is signed and the
  actions for the backup dates exist.
- At the next quarterly operational review, confirm the dates in the
  purge record passed and nothing was restored from the period.
- If the number came in through a file, remind staff of the rule
  (`pci-company-setup.md`, section 14).

## Proposals: code that would make this safer

Listed for the team, most useful first.

1. **A redaction the audit chain understands. Done:** the redaction
   register and the `redact-audit-entry` job (5.3). Still to do: the
   client's chain file and the hand check with the published keys should
   honour the register too.
2. **A purge job run like the other operator jobs** (`run-job.sh … purge`):
   given a client, a record and a list of row ids from a file, it masks
   them in one transaction with the right triggers lifted and restored,
   prints what it changed, and refuses anything else. No hand-typed SQL as
   the owner.
3. **A registered audit action for a purge** (for example
   `card_data_purged`, with the incident's reference and the tables
   touched, never the text), written into the client's trail and
   Trustline's own log by that job, so that the trail itself says it
   happened.
4. **Signature checks that know about a purge:** wherever a signed
   record's hash is shown or verified, say "content changed by a recorded
   purge on [date]" and not simply "does not match".
5. **Removing a file from a closed record,** by a security officer with a
   reason and a second person, through the application: today only the
   operator can, in storage.
6. **A nightly search for card-number patterns** over free text, reporting
   table, column and count to the security officers: finds what the check
   at entry missed, before an assessor does.
7. **Reading the text of PDFs and Office files on upload** and applying
   the card-number check to it. Images would still pass.
8. **Keep wording out of `audit_log.changes`:** record that a field
   changed and which version holds the text, not the old and new text.
   Then the trail never needs masking.
9. **Storage:** decide the soft-delete period for the `attachments`
   container with this runbook in mind (7 days today), and whether
   permanent delete should be allowed for the operator's purge.
10. **A ready way to run `psql` as the owner from the `jobs` subnet,**
    with the URL read from the admin vault inside the container, logged,
    for the rare cases the job of proposal 2 does not cover.
11. **A rehearsal:** run this runbook once on the practice client with a
    test card number in an attached PDF and in a comment loaded round the
    check, and replace "has not been run" at the top with what was
    learned.
