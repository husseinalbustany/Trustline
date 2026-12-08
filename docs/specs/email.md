# Email

Notifications are also sent by email (decision 4 of "Decided by the
business after the quality review" in `policies-and-procedures.md`). This
spec says what is sent, when, to whom and how. In-app notifications stay as
they are (`incident-safeguards-and-deadlines.md`, section 5, and
`policies-and-procedures.md`). Email is one more way of telling people about
the same events. It never tells anyone about something they would not be
notified of in the app.

The API builds all of this. The web app has the screens: each person's
email preferences (`/<lang>/notifications/preferences`), and the
organization's switch in its administration settings.

## 1. What is sent

Three kinds of email. Each one is about notifications that already exist.
Email adds no new events.

### Immediately: what cannot wait

When one of these notifications is written, an email for it is queued in
the same transaction. It is sent within about a minute.

| Notification | Only when | To | Why it cannot wait |
|---|---|---|---|
| `incident_reported` | the incident is serious (severe harm, death or sentinel) | those who may triage it (the in-app recipients) | The triage deadline for serious harm starts at 24 hours, and a death or sentinel event may have to be reported outside the organization. Someone has to act today, not tomorrow morning. |
| `incident_handed_over` | the incident is serious | those the handover brings to it (the in-app recipients) | For the new department this is the same as a new serious report. They were not told when it was reported. |
| `sentinel_flagged` | always (a sentinel event is serious by definition) | those who may sign it off and those who triage for the whole organization | Same reason as a serious report. The incident has just become serious. |
| `incident_assigned` | always | the person assigned | The incident's closing deadline is now that person's. They cannot work on it until they know about it. |
| `sign_off_requested` | always | those who may sign it off | A sentinel event or death cannot be closed until someone else signs. The closing deadline keeps running while it waits. |
| `document_step_assigned` | always | the assignees of the step | An approval route waits on each step in turn, and every step has a due date. Nobody else can decide it, and the steps after it cannot start. |
| `review_approval_requested` | always | those who sign the "no change" review (business decision 6) | As an approval step: the document's next review date waits on their signature. |

The other kinds are not sent immediately. Either they are not someone's
urgent work, or they come too often to be emails:

- `comment_added` and `status_changed` come often and ask nothing of the
  reader. In-app only.
- `sign_off_decided` tells the requester the outcome. No deadline turns on
  it. In-app only.
- `due_soon` and `overdue` go into the morning digest as "overdue" (see
  below). The deadline check could send them in bursts.
- `public_form_paused` asks nothing anyone can act on: the hourly limit is
  fixed. In-app only.
- `document_returned`, `document_approved`, `document_published` and
  `document_publish_failed` are in-app only. What they lead to (a draft to
  rework, a document to acknowledge) appears in the morning digest when it
  is someone's to do.
- `acknowledgement_*`, `review_*` and `document_step_overdue` are covered
  by the digest.

### The daily digest: what waits for the person

Once a day, at 07:00 in the organization's time zone (`tenants.time_zone`),
each active person gets one email listing what waits for them. Nobody is
sent an empty digest. If the API was not running at 07:00, the digest goes
out at the first run after that on the same day, and never on a later day:
one still unsent when the organization's day ends (tried again past
midnight) is dropped as `expired`, since the next morning has its own.

| Section | What | Module |
|---|---|---|
| Documents to acknowledge | published versions they are asked to acknowledge and have not, overdue ones marked | policies |
| Documents to review or approve | approval steps that are theirs to decide, overdue ones marked | policies |
| Approval steps overdue | for those who manage documents: the pending steps past their due time on versions of the documents they manage (quality review 3, S2) | policies |
| Periodic reviews due | documents they own whose review is within 60 days or past; and, for those who manage documents, reviews that are past | policies |
| Incidents assigned to them | open incidents assigned to them, overdue ones marked, with how many are overdue | incidents |

Each section gives a count and up to 10 references (incident references,
document numbers), each linked to the item. These lists are the same ones
the person sees on the screens ("Awaiting me", "Reviews", the library
filtered to "awaiting my acknowledgement", incidents "assigned to me"). They
are worked out when the digest is sent, with the same visibility rules.

### Weekly: overdue acknowledgements and approval steps, to managers

When the policies daily check writes the weekly
`acknowledgements_overdue_digest` (the first run of each ISO week), an email
with the same counts is queued for each manager it goes to. It links to the
overdue acknowledgements screen.

Since quality review 3 (S2) it also counts the approval steps overdue on the
documents each manager manages (`data.stepsOverdue`), and goes to the
managers who have only those: the managers who are told of each overdue
step in the app, through a grant for the document's unit, one above it, or
the whole organization. The subject names what is overdue (language
review 8, A3): "Overdue acknowledgements this week", "Approval steps
overdue this week", or, with both, "Overdue acknowledgements and approval
steps this week". With acknowledgements overdue it links to the late
acknowledgements screen, and adds a line for the steps; with steps only it
links to the list of overdue steps, `/<lang>/policies/steps/overdue`
(language review 8, M6; `GET /policies/steps/overdue`). Counts only, as
before. Approval steps are not emailed while the subscription is
suspended, in the weekly email as in the digest: the count is left out.

## 2. What an email says

The same rules as the in-app notifications:

- **References and counts only:** an incident's reference, a document's
  number and version, which step (review or approval), a count. Never a
  description, a comment, a document's title or text, a patient's or
  customer's name, the name of whoever reported or acted, a harm level
  beyond "serious", or any other free text. The renderer is given those
  values and nothing else. It cannot add anything else, because nothing
  else reaches it.
- **A link to the item in Trustline**, built from `WEB_BASE_URL` and the
  recipient's language (`/<lang>/incidents/<id>`, `/<lang>/policies/<id>`,
  `/<lang>/policies/<id>/versions/<versionId>`, `/<lang>/policies/overdue`,
  `/<lang>/policies/steps/overdue`).
  Opening it requires signing in, and the screen applies its own access
  check.
- **In the recipient's language:** their preferred language
  (`users.preferred_locale`, set through the preferences route) if the
  organization works in it, otherwise the organization's default. English,
  Arabic or French. Arabic is right to left (`dir="rtl"` on the HTML).
  References are isolated from the surrounding text so they do not reorder.
- **Plain text and simple HTML:** both in every email (multipart). The HTML
  has no images, no external resources, no scripts, no tracking pixels, and
  no link to anywhere except Trustline itself.
- **Neutral for any organization:** "your organization", never "hospital".
  The organization's own name is shown in the footer.
- **Dates and terms as in the app** (language review 7): the digest's day
  is written as the web app writes a day in that language (medium style,
  Latin digits: "Nov 28, 2026", « 28 nov. 2026 », 28/11/2026), the day
  being the organization's own. The terms are the app's: in Arabic «حادث»,
  «خطير», «حدث جسيم», «كُلِّف», «الإقرار بالاطلاع», «اعتماد الإغلاق»; in
  French « vérification », « révision périodique », « prise de
  connaissance », « e-mail », with U+00A0 before « : » and U+202F before
  « ? ».
- **The wording** is in `apps/api/src/email/wording/<lang>.ts`, one file per
  language with identical keys and placeholders. `wording.spec.ts` checks
  this.
- **Headers:** `List-Unsubscribe` with `List-Unsubscribe-Post:
  List-Unsubscribe=One-Click` (RFC 8058), `Auto-Submitted: auto-generated`
  so out-of-office replies are not sent back, and a `Message-ID` that stays
  the same on every attempt of one message.

## 3. Who gets email, and how to stop it

An email is sent only if all of these hold when it is sent, not only when it
was queued:

1. **The organization has email switched on.** Its administrator
   (`settings.manage` for the whole organization) can switch email off for
   everyone. On by default. While it is off nothing is sent (queued emails
   are dropped as `organization_off`) and no digest is prepared.
2. **The person is active and has an email address.** Invited or disabled
   accounts get nothing. In SMTP mode, neither do addresses under a reserved
   domain that cannot receive mail (`.invalid`, `.test`, `.example`,
   `.localhost`). The outbox keeps those, since it sends nothing.
3. **The person has not switched that kind off.** Each person has two
   switches, both on by default: `immediate` (the immediate emails) and
   `digest` (the daily digest and the weekly one). Some immediate emails
   are sent whatever the person's switch says (business decision 4): the
   serious-incident and sentinel alerts (`incident_reported` and
   `incident_handed_over` when serious, `sentinel_flagged`) to those who
   triage, and approval steps to those assigned them (`document_step_assigned`,
   and `review_approval_requested`, a "no change" review awaiting the
   Approving authority), and to everyone, the security notices about their
   own signing PIN (`signing_pin_changed` when it is set, changed or reset,
   and `signing_pin_locked`, security review 11; sent while the
   subscription is suspended too). The organization's switch still stops
   everything.
   `GET /me/notification-preferences` answers `alwaysOn: [{ emails, reason }]`
   (`serious_incident_alerts` / `triages`, `approval_steps` /
   `decides_approval_steps`). An unsubscribe link switches the immediate
   emails off but not these, and its pages say so, in the same words for
   everyone.
4. **The module is on** (section 4).

**Unsubscribe link.** Every email has one, for its own kind (immediate or
digest). It is a signed, expiring token (HMAC-SHA256 with
`EMAIL_LINK_SECRET`, valid 90 days) naming the organization, the person, the
switch, the language of the email it came in (so that its page is in that
language), when it was issued and the expiry. Nothing else is in it. A link
issued before the person last switched that kind back on no longer works
for it (security review 8, L2): an old email cannot switch off again what
the person chose to have. When a link switches something off, the person
is told in Trustline (in-app notification `email_turned_off`, `data.switch`),
so that a link used by someone else does not pass unseen. Opening the link shows a page
with one button, because a link that acted on a plain GET would be clicked
by the link scanners many mail systems run. A mail client's own unsubscribe
button posts to the same address and works in one click (RFC 8058). The page
says only that the emails of that kind are off and that they can be turned
back on in Trustline. It shows no name, address, organization or anything
else. It is the same whatever the state of the account. An invalid, altered
or expired token gets a page saying the link is not valid, nothing more.

## 4. Modules and subscription

- **A module that is off** is never emailed about, as in the app: an
  immediate email whose notification belongs to a module the client does not
  have (`NOTIFICATION_MODULE`) is dropped as `module_off`, and the digest has
  no section of a module that is off. A cancelled subscription has no module,
  so nothing is sent.
- **A suspended subscription** still gets the safety emails: everything
  about incidents (immediate and in the digest) and documents to acknowledge
  (in the digest and the weekly digest). Approval steps and reviews are not
  emailed while suspended: they cannot be decided until the subscription is
  active again.
- **A client Trustline has suspended** (`tenants.status`) gets nothing and
  has no digest made. The worker still visits it, only to drop as `expired`
  what was queued more than 24 hours before, and to delete what is finished
  after 30 days like anyone's (section 7). Made active again within the
  day, it sends what is still queued.

## 5. How it is sent

### The sender

One interface (`MailSender`), and the configuration chooses which one is
used:

- **SMTP** when `SMTP_HOST` is set. Any mail service that offers SMTP can be
  plugged in.
- **Outbox** when it is not: each email is stored in `email_outbox`, fully
  rendered, and not sent. The API logs once at start, and in every run that
  handled email, that mail is not configured. Mail kept in the outbox is
  never sent later, even after SMTP is configured.

Settings, all from the environment, documented in `.env.example` with no
real values:

| Variable | Meaning |
|---|---|
| `SMTP_HOST` | The SMTP server. Unset: outbox mode. |
| `SMTP_PORT` | Default 587 (465 with `SMTP_TLS=implicit`). |
| `SMTP_TLS` | `starttls` (default: the server must offer STARTTLS or nothing is sent), `implicit` (TLS from the first byte, usually 465), `none` (only for a server on this machine, `localhost` or `127.x`). Certificates are always verified, and TLS is at least 1.2. |
| `SMTP_USER`, `SMTP_PASSWORD` | Credentials, both or neither. Never logged. |
| `MAIL_FROM_ADDRESS`, `MAIL_FROM_NAME` | The sender. The name defaults to "Trustline". |
| `WEB_BASE_URL` | The web address the links lead to, such as `https://trustline.example.com`. |
| `EMAIL_LINK_SECRET` | The key that signs unsubscribe links, 32 characters or more. |
| `MAIL_TRANSPORT` | `outbox` forces outbox mode whatever else is set. The tests use it. |

In SMTP mode, `MAIL_FROM_ADDRESS`, `WEB_BASE_URL` (https, unless it is on
this machine) and `EMAIL_LINK_SECRET` are required. If any of them is
missing or invalid, the API still starts, but in outbox mode. It logs an
error naming each variable at fault, never its value. Email never stops the
API from serving. In outbox mode `WEB_BASE_URL` defaults to
`http://localhost:3000`, and a missing secret is replaced by a random one
for the life of the process (the log says so).

### Outside the request: the queue

- A notification of a kind that is emailed queues one row in `email_queue`,
  in the transaction that writes the notification. The queueing runs in a
  savepoint. If it fails, the failure is logged (the client and the kind of
  error) and the action goes on. **Nothing about email can make an action
  fail.**
- The **email worker** (`EmailWorker`) is started by `main.ts`, beside the
  deadline and policy checks. It runs every 30 seconds and goes through each
  client in transactions of its own under `TenantDb.withTenant`: it sends
  for active clients, and only expires and deletes for suspended ones.
  Tests do not start it; they call `run()` with a moment and their own
  clients.
- **Due by either clock.** A row is due when its next attempt is at or
  before the run's moment or the database's clock, the later: a row queued
  now is stamped by the database, and a process whose clock is a little
  behind would otherwise pass over it until the next run. A batch is tried
  in the order its emails fell due (security review of the API, M1: the
  database returns claimed rows in no order of its own).
- **Once, with any number of API processes.** A process claims a row by
  setting it to `sending` and adding one to `attempts`, for rows it has
  locked with `SKIP LOCKED`, for 15 minutes by the database's clock, which
  every process shares, as is the test of a lapsed claim (security review
  8): no process's own clock, fast or slow, can take over a claim early. Then it sends, outside any transaction, and
  records the outcome only while the row is still `sending` with that
  attempt number. A second process never sees a claimed row as free. Just
  before each send the claim is renewed for 15 minutes from then, on the
  same condition, so a batch sent one by one to a slow server cannot outlast
  its claim. A row another process has taken over is not sent. If a
  process dies mid-send, its claim lapses after 15 minutes and the row is
  tried again. The SMTP timeouts (10 seconds to connect and greet, 30
  seconds of silence) keep any send far shorter than that. Every
  attempt of a message has the same `Message-ID`, so in the one case
  Trustline cannot rule out (the connection lost after the server took the
  message and before it said so), mail systems see the retry as the same
  message.
- **Retries and backoff.** No answer, or a temporary refusal (4xx), is
  tried again after 1, 5, 30 and 120 minutes. After 5 attempts it is
  `failed`. Only a refusal of this message or its recipient is `failed` at
  once: a 5xx to the message (`EMESSAGE`), or one to RCPT TO (`EENVELOPE`)
  whose enhanced status (RFC 3463) is about the address, the mailbox or the
  mail system (5.1.x, 5.2.x, 5.3.x), or, with no enhanced status, 550 to
  553 (security review 9, finding 1). At RCPT TO, 530 and any 5.7.x
  (Postfix's "554 5.7.1 Relay access denied", Exchange's "550 5.7.54
  Unable to relay") are the sender's standing, the configuration's: tried
  again, as a refused login is, and sending stops.
  Everything else is tried again, whatever its reply code and nodemailer's
  own `permanent` (security review 8, M1): a refused or missing login
  (`EAUTH` 535, `ENOAUTH`, 530), TLS, the protocol, the connection, and a
  refusal of the sender at MAIL FROM (550, 553). These are the
  configuration's or the server's, and fixing them fixes every message. A
  refused login or relay stops sending: the email it happened to and every
  other one claimed go back to the queue as they were, with no attempt
  counted (security review 9, finding 2), so an outage of the login gives
  up nobody's email (the day-old expiry is the only limit); nothing is sent
  to any client for 5 minutes (`PAUSE_AFTER_REFUSAL_MS`), so a wrong
  password is not tried every 30 seconds; and the log says to check
  `SMTP_USER`, `SMTP_PASSWORD` and the relay's settings. What a refusal
  pauses, and a server that cannot be reached, are in "Per-client mail
  delivery", "Sending": the same for the deployment's service as for a
  client's own.
- **One client's queue takes at most a minute a run** (security review of
  the email worker, finding 3). **Chosen:** once a client's sending has
  taken `CLIENT_BUDGET_MS` (60 seconds) in a run, what it has left goes
  back to the queue as it was, with no attempt counted, for the next run,
  and the worker goes on to the next client. At least one email of each
  client is tried in every run. A slow mail server, or a long queue of
  digests, so holds up the other clients' email, safety alerts included,
  for no more than that. The run's log line counts the clients left for
  the next run.
- **Read for each email.** The organization's switch, the subscription and
  its modules are read as each email is prepared (security review 8, L1),
  so switching email off, a module off or a suspension counts from the next
  email, not the next run.
- **Each client's steps are apart** (security review 8, L4): its digests,
  then its queue, then its retention. A digest that cannot be queued holds
  back neither what cannot wait nor the deletion of what is past keeping;
  each failure is logged with the client. An email still
  unsent 24 hours after it was queued is dropped as `expired`. A digest
  that is a day old says nothing useful.
- **What is logged:** one line per run that handled email (sent, kept in
  the outbox, skipped, to retry, failed, and clients that failed). A failure
  names the client, the queue row and the error code (`ECONNECTION`, `451`),
  never an address, a subject, a message from the server or a credential.

## 6. Routes

| Route | Who | Body | Answers |
|---|---|---|---|
| `GET /me/notification-preferences` | anyone signed in, their own | none | `{ immediate, digest, language, organizationEnabled }` |
| `PATCH /me/notification-preferences` | the same | `{ immediate?, digest?, language? }`, at least one; `language` one of the organization's languages, or null for its default | 200 as GET; 400 for anything else, 400 `language_mismatch` for a language the organization does not use |
| `GET /settings/email` | `settings.manage` for the whole organization | none | `{ enabled, delivery: 'smtp' \| 'outbox' }` |
| `PUT /settings/email` | the same | `{ enabled }` | 200 as GET |
| `GET /settings/email/sent` | `email.log.view` for the whole organization | none; query `userId`, `address`, `kind`, `status`, `from`, `to`, `before`, `pageSize` | `{ items, next, retentionDays }`, newest first (section 8); 400 for a filter it does not know |
| `GET /settings/email/sent/kinds` | the same | none | `{ kinds: [{ kind, category }], statuses, routes, retentionDays }` |
| `GET /settings/email/sent/:id` | the same | none | one entry; 404 for one that is not the organization's |
| `GET /email/unsubscribe/:token` | no session | none | 200 a page with one button; 404 a page saying the link is not valid |
| `POST /email/unsubscribe/:token` | no session | empty, or `List-Unsubscribe=One-Click` (form) | 200 a page saying it is done; 404 as above; 400 for any other body |

- Both `/me` routes are core and stay open while the subscription is
  suspended (they are about the person, like marking notifications read). No
  permission opens them; each person reads and changes only their own.
- `PUT /settings/email` while suspended can switch email off, not on (403
  `subscription_suspended`).
- The unsubscribe pages are served with `Content-Security-Policy:
  default-src 'none'; style-src 'unsafe-inline'; form-action 'self';
  frame-ancestors 'none'`, `Referrer-Policy: no-referrer` (the token is in
  the address) and `Cache-Control: no-store`.

## 7. Data, audit and retention

Four tables, all tenant data under row-level security (`tenant_isolation`),
created by migration 0046 (generated, additive: new types and tables only),
with grants for `trustline_app` only in migration 0047 (custom SQL); and a
fifth, the sent-email log (`email_log`, section 8), created by migration
0147 (generated, additive) with its grants in 0148:

- `email_settings`: one row per organization that has changed something.
  No row means email is on. It also records the day its digests were last
  scheduled, so each day is scheduled once.
- `email_preferences`: one row per person who has changed a switch. No row
  means both are on.
- `email_queue`: one row per email to send. Its notification (cascade, by
  a key of the tenant and the notification: security review 8, L3), or
  for a digest its day. One per notification, one daily digest per person
  per day (unique indexes). It has its status, attempts, next attempt, the
  reason it was skipped or failed, and the error code. Never the content or
  the address: those are made when it is sent. What the client may see of
  them afterwards, the address and the subject, is in the sent-email log.
- `email_outbox`: what would have been sent, in outbox mode: address,
  subject, text, HTML and headers. One per queue row, by a key of the
  tenant and the row.

Migration 0050 (generated, with the indexes put before the keys that need
them by hand) makes both keys composite with the tenant, adds the unique
indexes they point to (`notifications (tenant_id, id)` and `email_queue
(tenant_id, id)`), the times each switch was last turned back on
(`email_preferences.immediate_on_since`, `digest_on_since`), and the
notification kind `email_turned_off`. A key is checked past row-level
security, so one of the id alone could have named another tenant's row.
The index on notifications, which may be large, is built concurrently by
`migrate.ts` before the migrations run (a migration runs in a transaction,
where that cannot be done); the migration makes it only if it is not
there. `migrate.ts` builds it only while 0050 is not applied, and a
migration run holds an advisory lock throughout, so two never build or
drop it together (security review 9, finding 4). 0050 itself still holds a
lock on `notifications` while its check is added again over every row, in
the one transaction the migrations run in. It is committed as it is: no
production database holds data yet, so the lock lasts no time today. A
later change of that kind to a table with data adds its check and key
`NOT VALID` and validates them after.

**Audit:** changing one's preferences (`notification_preferences_changed`,
with what changed and `via: 'settings' | 'unsubscribe_link'`), and switching
email for the organization (`email_setting_changed`). Not each email: the
in-app notification is already the record of who was told what, and the
sent-email log keeps each email's outcome, address and subject for the
retention period (section 8). Reading the log is not audited (section 8).

**Retention: 30 days.** Queue rows that are finished (sent, skipped,
failed), outbox rows and the sent-email log's entries are deleted 30 days
after they were last changed, by the worker, for every client, including one
Trustline has suspended. Thirty days covers the questions support gets ("did I get that
email last week?") and holds back a resend for as long as it matters. The
queue's notification and the day of a digest are never queued again. After
30 days, keeping email addresses, subjects and copies of messages is
personal data held for no purpose, and the lasting record (the notification
and the audit log) is kept elsewhere. A client's deletion
(`platform:delete-client`) deletes the log with every other table that has
`tenant_id`.

**Data export:** the queue and the outbox are left out (support only, and
copies of messages); the sent-email log is exported, as
`notifications/email_log.jsonl`, without its `queue_id`, which names a queue
row that is not exported.

## 8. The sent-email log

An organization's administrator can see every email Trustline sent, or
tried to send, to its people in the last 30 days, so that "did the alert
reach the ward manager on Tuesday?" is answered by the client itself, not
by a support request.

**What it covers.** Everything Trustline sends for the client: the queued
emails (immediate, the daily digest, the weekly emails) and what a request
sends itself, outside the queue: invitations and password links
(`invitation`, `password_reset`, `password_reset_self`), external
reviewers' sign-in codes (`sign_in_code`), and the test message Trustline's
staff send through the client's mail service (`connection_test`, "Per-client
mail delivery"). The audit trail's emails are among them: the weekly seal
(`audit_chain_head`, queued) and the sign-in code. Not the deletion
certificate, which goes out after the client's data is gone.
An email is listed from its first attempt (or once skipped or expired):
one still waiting for it, for the seconds before the worker's next run or
while the client's own mail service cannot send ("Per-client mail
delivery", "Sending"), is not listed yet.

**What an entry holds** (`email_log`, one per email, updated at each
attempt):

- when it was queued, when it was sent, the attempts, and, while it waits
  to be tried again, when;
- the recipient: the person (their id, and their name as the app has it)
  and the address it went to, as it was then; for a test message, only the
  address typed;
- its kind (the notification's, `daily_digest`, or what the request sent)
  and category (`immediate`, `daily_digest`, `weekly_digest`, `request`);
- the subject as sent, in the recipient's language, and that language;
- the status: `sent` (handed to a mail service), `kept` (in the outbox,
  not sent), `skipped` and `expired` with the reason ("Decided while
  building"), `failed` with the reason (`refused`, `gave_up`, `not_sent`)
  and the error's code, or `retrying` with the error's code;
- how it went out: `connection` (the client's own mail service) with its
  kind (`smtp`, `sendgrid`), `deployment` (Trustline's), or `outbox`. None
  for what was skipped before it went through anything.

**While a mail service is paused** ("Per-client mail delivery",
"Sending"): the queued email that met the refusal is `retrying` with its
code (`EAUTH`, `553`), its attempt not counted; the one that met a server
not reached is `retrying` with its code (`ETIMEDOUT`), its attempt
counted, or `failed`, `gave_up`, after its fifth; the email that went back
untried, because of the pause or because the client's time for the run
was used, is not listed until it is tried. What a request sends that meets
a pause is `failed`, `not_sent`, with the code that started the pause, as
any other link or code not sent.

**Chosen: the address and the subject are kept, and nothing else of the
email.** Until now the queue kept neither (section 7), because a copy of a
message is personal data that nobody needed. An administrator asked whether
an email reached someone needs both: the address shows a wrong or old one,
the subject which email it was. Never the body, a link (invitations,
password links, unsubscribe links) or a code (sign-in codes, the seal):
the log is given only the address and the subject, so it cannot store
them, and no subject carries a link or a code. Kept 30 days, as the queue.

**Chosen: the subject is stored as sent, not redacted.** A subject is fixed
wording with at most a record's reference or number (`INC-2026-00042`,
`POL-QM-003`, `RSK-2026-00012`, made by Trustline from the client's own
codes) and a day: section 2's rule, which the renderer cannot break, since
it is given nothing else. No patient's or customer's name, no description,
no title, no free text. `mail-log.spec.ts` fails if a subject in any
language or profile is given any other value; such a subject would then
have to be stored redacted. A subject does say what kind of event a record
is ("Serious incident reported", "is now a sentinel event", "Extreme risk
escalated"): the reference and its seriousness, as the audit trail shows
them to the same administrators.

**Chosen: the route by kind only.** Which of Trustline's connections sent
an email is never shown, as the client never sees the connection
("Per-client mail delivery", "Audit"): only that it went through the
client's own service, and whether by SMTP or SendGrid.

**Chosen: the test message is in the client's log.** It goes out with the
client's own sender, so the client sees it, with the address Trustline's
staff typed. One sent nowhere (where the client's email is kept in the
outbox, a test sends and keeps nothing) is not an email, and is not
logged.

**Who sees it.** **Chosen:** a permission of its own, `email.log.view`
(core), counted for the whole organization only (`requireEverywhere`): the
log is everyone's, so a grant for one unit opens nothing. The built-in
Administrator holds it; existing clients' Administrators were given it by
migration 0148, with an audit entry per client
(`built_in_roles_changed_by_system`, `permissionsAdded: ['email.log.view']`).
Its holders must use two-factor sign-in, as those of `audit.view` do
(docs/specs/two-factor.md; security review of the API, L1).
Not `settings.manage`: reading who was emailed what is not changing
settings, and a client may give one without the other (a help desk that
answers "did I get it?"). Not for external reviewers (they may hold only
reading permissions of records, and this names every person's address).
Each client sees its own entries only (row-level security; another's is
404).

**Chosen: reading it is not audited**, as the audit trail's viewer and the
list of who switched email off are not: it changes nothing, and its holders
are administrators who already see the people and their addresses. There is
no file export of the log; one would be audited, as the PCI evidence and
the audit trail's files are.

**Writing it.** In the transaction that records the outcome (the queue
row's, for queued email), in a savepoint: an entry that cannot be written
is logged with the client and the kind of failure, and the email's outcome
is still recorded, so that nothing about the log can make an email go
twice or an action fail. The worker writes `expired` entries for the
queued email of a client Trustline has suspended as it drops it.

**Routes** (section 6). `GET /settings/email/sent`: newest first by when
the email was queued; filtered by person (`userId`), part of the address
(`address`, any case), `kind`, `status`, and days on the organization's
calendar (`from`, `to`, both included); 50 a page by default, at most 100
(`pageSize`); by key: `before` is the `next` of the page before, null on the
last; a `before` that is not one the API gave (not a real moment and a
UUID) is 400 (security review of the API, L2).
`GET /settings/email/sent/kinds`: the kinds with their category, the
statuses and the routes, for the screen's filters.
`GET /settings/email/sent/:id`: one entry. 401 without a session, 403
`missing_permission` without the permission for the whole organization, 400
for a filter it does not know, 404 for an entry that is not the
organization's. Open while the subscription is suspended (a read).

## Decided while building

- **The preferred language can be set** by the person, with the switches,
  because nothing else set `users.preferred_locale` and an email "in the
  recipient's language" needs one. Only a language the organization works
  in.
- **Reserved domains get nothing when sending through SMTP** (`.invalid`,
  `.test`, `.example`, `.localhost`): the demo and test data use them, and a
  real mail server would only bounce them (`no_address`). The outbox keeps
  them, so that what would be sent can be read.
- **A serious handover is immediate** as well as a serious report: for the
  department it reaches, it is the first it hears of the incident.
- **Ambiguous sends are retried with the same Message-ID** rather than
  dropped. For a serious incident, an email lost is worse than one that
  arrives twice and is recognized as the same.

- **Queued in the request's transaction, decided at sending.** The queue
  row holds only what the email is about. The switches, the module, the
  subscription, the person's status and address, and the language are read
  when it is sent. The content is made then, from the notification's own
  short values (`reference`, `number`, `version`, `versionId`, `step`, and
  the weekly counts), which the worker checks before it uses them. A queue
  row ends as `sent`, `skipped` with a reason (`organization_off`,
  `inactive`, `no_address`, `opted_out`, `module_off`, `suspended`,
  `nothing_waiting`, `expired`, `gone`) or `failed` (`refused`, `gave_up`).
- **The daily digest links to the dashboard** (`/<lang>/dashboard`), and
  each reference to its item. The preferences link leads to
  `/<lang>/notifications/preferences`, the web app's email preferences
  screen (language review 7, M6).
- **Who sees whom in the digest** is decided by the screens' own services
  (`IncidentsService.list`, `LibraryService.list`, `myApprovals`,
  `reviewsDue`), called as the person through `BackgroundContext`
  (`email/background-context.ts`). This builds the person's access as a
  session would, with no session, and only for work in the background. It
  is a provider of EmailModule's own, exported to nothing (security review
  8), so no other module can build a context without a session. It asks
  `AuthService.backgroundContextIn`, which takes no token and no session
  time; lint (`.oxlintrc.json`) refuses that call, and the import of
  `BackgroundContext`, outside `identity/` and `email/` (security review 9,
  finding 6).
- **The unsubscribe link posts a form.** The API takes JSON bodies only,
  except a form posted to `/email/unsubscribe/:token` (`app.setup.ts`), which
  is what RFC 8058 has mail clients send. It needs no session and acts on the
  signed token alone, so a form posted from another site can do nothing the
  token's holder could not do.
- **Mail settings are read once,** when the application starts.
- **The digest hour is fixed** at 07:00 (`DIGEST_HOUR`). The worker keeps
  it as a field only so that a test can make the digest due at any hour.
- **Library:** SMTP through `nodemailer` (MIT-0, no dependencies), with its
  logger off and file and URL access disabled.

## Not built yet

Choosing the digest hour per organization.
The web app's screen for the sent-email log (section 8).
Delivery reports (bounces), and other transports beyond SMTP (an HTTP API of
a mail service can be added as another `MailSender`).

## The audit trail's emails (docs/specs/audit-trail.md)

- **`audit_chain_head`**, once a week, to the built-in Administrators: the
  number of the head of the organization's audit chain and its hash (decision
  5 of the audit trail allows a hash in an email). Sent at once. It cannot be
  switched off, and it is never held back while the subscription is
  suspended.
- **The sign-in code** of an external reviewer: six digits, valid ten
  minutes. It is sent by the sign-in request itself (category
  `sign_in_code`), never by the worker. It carries no link to preferences
  or to unsubscribe, and nothing else. In outbox mode it is kept in the
  outbox, as every other email is.

## Per-client mail delivery

A client can send its email through a mail service of its own, with its own
sender address on its own domain, instead of the deployment's (section 5).
The first use is a client that sends through SendGrid; every other client
keeps the deployment's service and sender. Built like the AI provider
connections (`ai-providers-and-allowances.md`, "Connections, in the portal"
and "Per-client settings, in the portal").

### Mail connections

`mail_connections` (Trustline's data, like `ai_provider_connections`; migration
0145, grants in 0146) holds a mail service Trustline can send through: its
name (Trustline's own, never shown to clients), its kind, its server, its
user name, the name of the variable that holds its credential, and whether
it is active.

- **Kinds.** `smtp`: any SMTP service, with its host, port (587 by
  default, 465 with implicit TLS; only 25, 465, 587 and 2525 are accepted,
  security review 45, C1), TLS as `SMTP_TLS` (`starttls`,
  `implicit`, or `none` only for a server on this machine) and a login,
  which is optional outside production only (see "Credentials"). `sendgrid`: SendGrid's SMTP relay, whose host
  (`smtp.sendgrid.net`), port (587), TLS (`starttls`) and user name
  (`apikey`) are fixed; only the variable of its API key is said.
  **Chosen:** SendGrid through SMTP rather than its HTTP API, so that it
  is the same sender as any other, with the same retry classification and
  pause; an HTTP sender can be added as another `MailSender` later.
- **Credentials.** The credential is never stored, never typed into a
  screen, never returned and never logged. A connection names an
  environment variable, `MAIL_CREDENTIAL_<NAME>` (capitals, digits, `_`),
  and **Chosen:** no other name is accepted (400), so that no connection
  can be pointed at another secret of the deployment. A user name needs a
  variable and a variable a user name (400 `login_incomplete`). **In
  production a connection must have a login** (400 `login_required`,
  security review 45, M1): only a credential pins a connection to the
  host it belongs to, so a connection without one could be pointed at
  any server on the internet, and a client's password links with it.
  Outside production a server that asks for no login is still accepted,
  for development and the tests. A connection with no login that is
  already there in production (written before the rule, or outside
  production) is held to it too (security review 47, M1): no client is
  given it (400 `login_required` from the client's settings), nothing is
  sent through it (its clients' email is held, `login_required`), and a
  change that is only `active: false` is accepted, so that it can be
  switched off. The API
  reads the variable when it makes the connection's transport, and shows
  only whether it is set (`credentialsPresent`).
  - In production the credentials come from one Docker secret,
    `secrets/mail_credentials`, given to the API as
    `MAIL_CREDENTIALS_FILE`: one `MAIL_CREDENTIAL_<NAME>=<value>` line per
    connection. **Chosen:** one file rather than a secret per connection,
    so that adding a connection never changes the compose file; any line
    that is not of that form stops the API at start, naming its line
    number only. `MAIL_CREDENTIAL_<NAME>_FILE` is also read, as for the
    other secrets. How to add one: `deploy/README.md`, "Clients' own mail
    connections".
  - **Each credential is pinned to its host on the server** (security
    review of mail connections, finding 2). `MAIL_CREDENTIAL_<NAME>_HOST`,
    an environment variable or a line of the same file, names the one host
    the credential belongs to. The API uses a credential for that host
    only: for a connection whose host is any other, it does not log in,
    send or test (`credential_host_mismatch`), and its clients' email is
    held. A credential with no `_HOST` belongs to `smtp.sendgrid.net`, so a
    SendGrid key needs nothing more and an SMTP credential without its line
    is never sent anywhere. Otherwise a member of staff could point a
    connection at a server of their own and name another client's
    variable, and the API would hand that server the key in its login.
    Hosts are compared without case or a final dot. A variable ending in
    `_HOST` cannot be named as a credential (400). The portal shows whether
    the credential belongs to the connection's host
    (`credentialHostMatches`, null with no credential or none set).
  - **One credential, one connection** (409 `credential_in_use`), so no
    connection sends as the account of another. Checked by the API, under a
    lock, for its answer, and by a partial unique index on
    `mail_connections.credential_env` (where it is set; migration 0149,
    security review of the API, L5), whatever reaches the database.
- **Hosts on the internet only** (security review, finding 10). A
  connection's host must be a name with a dot that does not end in
  `.localhost`, or a public address (400 `host_not_allowed`). When a client
  connection connects, the API looks the name up itself, refuses it unless
  every address is public, and connects to the address it checked, so that
  a name cannot answer differently to the check and to the connection.
  Refused: private, loopback, link-local, shared, documentation, multicast
  and reserved ranges, IPv4 and IPv6 (`email/mail-hosts.ts`), and the IPv6
  addresses that carry or hide an IPv4 one (security review of the API,
  L6): IPv4-compatible (`::/96`), local-use translation (`64:ff9b:1::/48`)
  and Teredo (`2001::/32`) always; a 6to4 address (`2002::/16`) as the IPv4
  address it carries, as an IPv4-mapped one (`::ffff:0:0/96`) is. Without this,
  verify would tell what answers on `postgres:5432` or a cloud's metadata
  address. `MAIL_CONNECTIONS_ALLOW_PRIVATE_HOSTS=true` lifts the refusal
  for development and the tests, which run a mail server on the same
  machine; it is ignored when `NODE_ENV=production`. The deployment's own
  SMTP (`SMTP_HOST`) is set by whoever runs the server and is not checked.
- Staff list, create, edit, deactivate (`active: false`) and verify a
  connection. Every change, and every check, is in the platform log
  (`mail_connection_created`, `mail_connection_updated` with what changed,
  `mail_connection_verified`). A connection's kind is fixed once created.
- **Chosen:** a connection a client uses cannot be deactivated (409
  `connection_in_use`, with the `tenantIds`): its email would stop. Unlike an
  AI connection, its server, port, TLS, user name and variable can be
  changed while clients use it: mending a wrong setting is why one is
  edited, and nothing the client was told depends on them. Its sender is
  the client's own setting.
- **Verify** connects and logs in, sending nothing. It answers whether it
  works and, when it does not, the failure's code (`EAUTH`, `ECONNECTION`,
  `535`), never the server's words. A connection that may not be used is
  not tried, and `works` is false with `host_not_allowed`,
  `credentials_missing` or `credential_host_mismatch`. Otherwise, while
  nothing may be sent from here (`MAIL_TRANSPORT=outbox`), no connection is
  made and `works` is null, as the AI test is with the fake provider. At
  most 10 checks in 10 minutes per member of staff.

### Per client

`mail_client_settings` (tenant data, written by the portal only, as
`ai_client_settings`): `tenant_id`, row-level security (`tenant_isolation`,
and a policy for the platform role), read by the application inside
`TenantDb.withTenant()`; the application may only read it. One row for a
client that sends through its own connection: the connection, the sender's
address and name, and optionally a reply-to address. No row: the
deployment's service and sender.

- Addresses are checked as `MAIL_FROM_ADDRESS` is (the plain form, one line,
  254 characters at most), the name as `MAIL_FROM_NAME` (one line, at most
  100 characters, no `<`, `>` or `"`).
- **Chosen:** a sender of the client's own only with a connection of its
  own. Sent through Trustline's service, an address on the client's domain
  would fail that domain's SPF and DMARC checks and be taken for a forgery.
- Only an active connection can be chosen (400 `connection_inactive`), and
  only one that exists (400 `unknown_connection`).
- **Audit.** Every change is in the platform log
  (`mail_client_settings_updated`, every field that changed), in the
  change's own transaction, and in the client's own log as
  `mail_settings_changed`. The client's log can only be written by the
  application role, so its entry is written in a transaction of its own.
  That transaction commits inside the platform's, just before it. If the
  platform's commit then fails, the client's log has an entry for a change
  that was not made. A change is never made without both entries. The
  client's entry records:
  whether it sends through its own service (`ownMailService`), and its
  sender's address, name and reply-to address. **Chosen:** never the
  connection, which is Trustline's, as the AI settings never name one. The
  full data export carries the client's settings without the connection,
  and Trustline's entries with the sender only.
- **A test message**, to an address the member of staff types, goes through
  the client's service with its sender, in its default language. It says
  only that it is a test from Trustline for the organization: no link, no
  record. It answers whether it was handed over, and the failure's code if
  not. Where the client's email is kept in the outbox nothing is sent
  (`sent: null`); while its connection cannot send, 409 with the reason
  (`credentials_missing`, `credential_host_mismatch`, `host_not_allowed`,
  `connection_inactive`), before anything is tried. At most 5 in 10
  minutes per member of staff; each is in the platform log
  (`mail_test_sent`, with the address, the connection and the outcome),
  written before anything else once it is sent or tried, so that no failure
  of the client's sent-email log can leave it unaudited (security review
  of the API, L4); and one sent or tried is in the client's sent-email log
  (section 8), by the connection's kind only.

### Sending

- The worker reads each client's settings as it sends its queue, and sends
  through the client's connection, with the client's sender and reply-to,
  or through the deployment's service. The Message-ID is of the sender's
  domain. Everything else is as in section 5: the links (`WEB_BASE_URL`),
  the unsubscribe signature, the retries and their classification, the
  claim, the expiry. Email the request sends itself (invitations,
  password links, external reviewers' sign-in codes) goes the same way.
- **One transport per connection**, made when first used and kept; made
  again when the connection's server, login or credential changes; closed
  when the API stops.
- **A connection that cannot send pauses only its clients.** A refused
  login or relay (`stopsSending`) pauses that connection for 5 minutes
  (`PAUSE_AFTER_REFUSAL_MS`). A credential whose variable is not set or
  that belongs to another host, a host that may not be reached, or a
  deactivated connection likewise holds its clients' email. Their email
  goes back to the queue with no attempt counted and waits, the day-old
  expiry the only limit, as in section 5. Other clients, and the
  deployment's service, go on. The log names the connection and the
  client, never the credential.
- **What a failure pauses** (security review of the email worker,
  findings 3 and 4), kept by `MailRoutes` for the process, by route
  (`default`, `connection:<id>`), or by route and sender:
  - **A refused login pauses the connection.** `EAUTH`, `ENOAUTH`, and
    530 at RCPT TO ("Authentication required"): every message through it
    would be refused the same way, whoever its sender. 5 minutes.
  - **Chosen: a refused sender pauses that sender, for that client only.**
    Any other 5.7.x at RCPT TO ("553 5.7.1 Sender address rejected: not
    owned by user", "Relay access denied", "Unable to relay") is keyed on
    the connection, the sender's address and the client (security review
    of the API, M1), so that the other clients sharing the connection, or
    the deployment's sender, go on. 5 minutes. A 5.7.x at RCPT TO can be
    about one recipient ("550 5.7.1 Recipient address rejected: Access
    denied"): without the client in the key, one client's recipient paused
    every client of the deployment's service. A refusal that is in fact
    the whole relay's costs each client one refused RCPT per 5 minutes,
    and never a login.
  - **Chosen: a refused email waits for the end of the pause, and a
    repeated refusal is its recipient's** (M1). The email that met a
    refused login or sender goes back with its next attempt at the end of
    the pause, behind the client's other email, which is tried first;
    before, it was first again each time the pause ended, and a refusal
    about its recipient held the client's email (and, without the client
    in the key, everyone's) until it expired a day later. The same 5.7.x
    code at RCPT TO met again by the same email is taken as its
    recipient's: its attempt counts, with its backoff, nothing is paused,
    and it is given up (`gave_up`) after `MAX_ATTEMPTS`. Not given up at
    once: a refusal that is in fact the sender's would lose one email per
    pause. A refused login is never counted, however often an email meets
    it (security review 9, finding 2): no recipient causes one.
  - **Chosen: a server that cannot be reached pauses the connection for 2
    minutes** (`PAUSE_AFTER_UNREACHABLE_MS`): no answer in time
    (`ETIMEDOUT`), the connection lost or refused (`ECONNECTION`,
    `ESOCKET`, `ECONNREFUSED`, `ECONNRESET`, `EHOSTUNREACH`,
    `ENETUNREACH`, `EPIPE`), DNS (`EDNS`, `ENOTFOUND`, `EAI_AGAIN`), and a
    name that resolves to an address that may not be reached
    (`host_not_allowed`). Without it, every queued email of a client whose
    host drops packets cost a 10-second connect timeout, and 200 digests
    held every later client for half an hour. **The email that met the
    failure counts its attempt** and is tried again after its backoff,
    with the same Message-ID: unlike a refused login, the server may have
    taken it before the connection was lost. The rest of the client's
    claimed email goes back with no attempt counted, as for a held route.
  - **Chosen: the deployment's service is paused by its own failures
    only.** A client's connection's key is never `default`, so nothing a
    client's connection does pauses anyone else's email. The deployment's
    own server pauses its own clients by the same rules.
  - A refusal replaces a running pause for a server not reached; nothing
    else lengthens a running pause, and each is logged once, naming the
    connection, the client and the code, never an address or the
    server's words.
- **A held connection is read again every run.** Its email waits as long
  as it is held, and goes in the first run after it is mended (a variable
  set, a host corrected), with no pause to wait out. The log says why it is
  held, at most once every 5 minutes: its credential's variable not set
  (`credentials_missing`), the credential pinned to another host
  (`credential_host_mismatch`), its host not one on the internet
  (`host_not_allowed`), or deactivated (`connection_inactive`).
- **Chosen: what a request sends waits on the same pauses** (security
  review of the email worker, finding 11). Invitations, password links and
  sign-in codes are not tried through a mail service, or from a sender,
  that is paused, so that a refused credential is not sent again at every
  request, which can lock the account at the mail service:
  - a request that would make a link or a code is refused at once, before
    it is made, as while the connection cannot send: 503 `link_not_sent`
    (a password link an administrator asks for, a staff import's
    invitations) or `code_not_sent` (an external reviewer's sign-in);
  - a link already made whose email meets a pause (one of a staff import's
    invitations, a "forgot password" link) is not tried: it is voided as
    any link not sent, and the sent-email log records it `failed`,
    `not_sent`, with the code that started the pause (`EAUTH`, `553`,
    `ETIMEDOUT`). "Forgot password" still answers 202, whatever happened;
  - a request's own send that is refused, or cannot reach the server,
    pauses the service, or the sender, for the worker and every other
    request, as the worker's does.
  - should reading the client's route fail, the email is not sent all the
    same: the link is voided and its queue row finished, `failed`,
    `not_sent` (security review of the API, L3).
  **Chosen:** the portal's check of a connection and its test message
  neither wait on a pause nor make one: they are how Trustline's staff see
  whether a fix works, and each has its own limit per member of staff.
- **Without the deployment's SMTP.** **Chosen:** a client with its own
  working connection sends even when `SMTP_HOST` is not set, provided
  `WEB_BASE_URL` (https, unless on this machine) and `EMAIL_LINK_SECRET`
  are set: its links and unsubscribe signatures need them. Without them,
  and whenever `MAIL_TRANSPORT=outbox`, its email is kept in the outbox, as
  everyone's is, with its sender in the copy's headers. The API says so
  when it starts.
- In production, a request that would send a link or a code is refused at
  once (503 `link_not_sent`, `code_not_sent`) where the client's email could
  only be kept in the outbox or its connection cannot send now.
  **Chosen:** "forgot password" is still refused for everyone where the
  deployment has no mail service, since its answer must be the same
  whatever organization and address are given; a client with its own
  connection but no deployment SMTP resets passwords through its
  administrators.
- **Chosen: how many links administrators may have emailed in an hour**
  (`POST /users/:id/invite`; security review 45, S2, and review 47, S1):
  at most 3 to one person, 10 by one administrator and 30 in the client,
  checked in that order. Past one of them: 429 `too_many_requests` with
  `Retry-After`, no link is made, and the last one emailed still works. A
  link handed to the administrator is not counted. Counted from the audit
  trail (`sign_in_link_created` with `byEmail`).
  - **The invitations of a staff import are not counted** in any of the
    three: they have their own limit (100 a file), and their audit entries
    say so (`source: 'import'`). An import of many people does not stop
    the administrators' links for an hour.
  - The 10 by one administrator is there so that one of them cannot use
    up the client's 30 for all the others.
- `GET /settings/email` answers `delivery: 'smtp'` for a client with its
  own connection, also while it is held, and `outbox` where its email is
  kept.

### Routes (admin portal)

| Route | Body | Answers |
|---|---|---|
| `GET /platform/mail/default` | none | the deployment's service, sender and problems; whether clients' own connections can send here |
| `GET /platform/mail/connections` | none | every connection, with `credentialsPresent`, `credentialHostMatches`, `hostAllowed` and `clients` |
| `POST /platform/mail/connections` | `{ kind: 'smtp', name, host, port?, tls?, username?, credentialEnv?, active? }` or `{ kind: 'sendgrid', name, credentialEnv, active? }` | 201; 400 (`fixed_by_kind`, `host_not_allowed`, `login_incomplete`, `login_required` in production, `tls_required`); 409 `name_taken`, `credential_in_use` |
| `GET /platform/mail/connections/:id` | none | the connection; 404 |
| `PATCH /platform/mail/connections/:id` | any of `name, host, port, tls, username, credentialEnv, active` | 200; 400 as above; 404; 409 `name_taken`, `connection_in_use`, `credential_in_use` |
| `POST /platform/mail/connections/:id/verify` | none | `{ works, code, credentialsPresent, delivery }` (`code` also `host_not_allowed`, `credentials_missing`, `credential_host_mismatch`); 404; 429 |
| `GET /platform/tenants/:id/mail` | none | the client's settings and how its email goes now; 404 |
| `PUT /platform/tenants/:id/mail` | `{ connectionId: null }` or `{ connectionId, fromAddress, fromName, replyTo? }` | 200 as GET; 400 (`unknown_connection`, `connection_inactive`, `login_required` in production); 404; 409 `client_deleted` |
| `POST /platform/tenants/:id/mail/test` | `{ to }` | `{ sent, code, delivery, via }`; 400; 404; 409 `client_deleted`, `credentials_missing`, `credential_host_mismatch`, `host_not_allowed`, `login_required`, `connection_inactive`; 429 |

### Not built yet

The admin portal's screens for these routes (the web app). Showing a
running pause of a connection in the portal (`GET /platform/tenants/:id/mail`
says `held` only), and lifting it when a check of the connection works:
until then a mended connection waits out its pause, at most 5 minutes, or
the API's restart. Pauses shared between API processes (each finds out
once). Delivery reports and bounces from a client's service. A connection per client that
names the client's own sending domain for DKIM signing by Trustline (the
service signs).
