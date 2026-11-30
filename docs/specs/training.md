# Training and awareness: specification

Status: proposed. Nothing is built. Read `CLAUDE.md`, `README.md`,
`docs/business-requirements.md` and `modules-and-subscriptions.md` first.
This spec also has to fit `policies-and-procedures.md`, `actions.md`,
`risk-management.md`, `identity-signing-pin.md`, `audit-trail.md`,
`reports-and-measures.md`, `data-export.md`, `email.md`, `document-pdf.md`
and `ai-insights.md`. If something here is impossible or wrong, say so in
your report rather than quietly doing something else.

This is the `training` module. Everything in it switches on and off with
that module (`modules-and-subscriptions.md`, "What 'off' means"). Training
alone is a complete product: a client may have this module and no other.

Trustline's clients are any organization, not only hospitals. Write every
rule and every sentence so that it reads correctly for a factory, a
logistics company or a school as well as a hospital. Say "staff", "unit",
"site" and "the people we serve". Do not say "nurse", "patient", "ward" or
"hospital", except in examples.

Each choice made here where the business has not decided is marked
**Recommended**. What the business must decide is listed at the end.

## What was asked

The business document (`docs/business-requirements.md`) says:

- **Module table:** "Training & awareness: prove every employee was trained
  on what matters, with their signature. Courses and awareness campaigns,
  classroom and online sessions, attendance with e-signature, quizzes,
  certificates with expiry and renewal, training matrix by role, compliance
  dashboards."
- **Its own section:**
  - a **catalogue** of mandatory and optional courses, each with an owner,
    an audience, a duration and a renewal period;
  - **delivery types:** classroom sessions, online courses (video, slides,
    documents), on-the-job sessions, and short awareness campaigns
    (posters, safety messages, micro-learning);
  - a **training matrix:** required training by role, department and
    facility, assigned automatically when someone joins or changes role
    (from single sign-on or HR data);
  - **attendance and sign-off:** attendees sign that they received and
    understood the training, by e-signature, on a tablet at the session, or
    by scanning a session QR code; trainers sign that the session took
    place;
  - **assessment:** quizzes with pass marks, retakes, and AI-generated
    questions that the trainer approves;
  - **certificates and expiry:** certificates made by the system in the
    organization's languages; reminders before expiry; escalation to
    managers for overdue staff;
  - **links:** a new or changed policy can trigger training or an awareness
    campaign; an RCA or corrective action can assign targeted training;
    incident trends suggest where training is needed. "The system still
    warns that training alone is a weak corrective action";
  - **compliance reporting:** % trained per department, overdue and
    expiring training, attendance records per employee, exportable as
    evidence for JCI and CBAHI surveys;
  - **integrations:** import or export records with an existing LMS or HR
    system; standard e-learning content in a later phase.
- **Plans:** training is in Professional; the illustrative "Learning" plan
  is core and training. **Roadmap:** Phase 2, "training & awareness with
  signed attendance and certificates"; Phase 4, "standard e-learning content
  and LMS synchronization".

The presentation (`docs/presentations/Trustline-Platform-Overview.pdf`)
adds:

- **"Training is assigned by role and proven with a signature":** the
  catalogue, the matrix "assigned when someone joins or changes role",
  classroom and online, signed attendance "on a tablet or by scanning the
  session's QR code", "pass marks and retakes; certificates in the
  organization's languages, with expiry and reminders", and "share trained
  per department, overdue and expiring training, a record per employee".
- **"From a new requirement to a signed training record":** five steps.
  1. **Trigger:** a new procedure, a lesson from an incident, or a renewal
     date.
  2. **Assign:** by role and department, from the training matrix.
  3. **Deliver:** a classroom session, an online course or a short
     awareness message.
  4. **Sign:** attendee and trainer sign; a quiz checks understanding.
  5. **Certify:** a certificate with an expiry date, and a reminder before
     it lapses.

  And: "Training alone is a weak corrective action, and the system says so
  when it is the only action chosen."
- **"The modules feed each other":** an incident, a risk, a revised
  procedure, then "staff there are trained and sign for it", and the whole
  chain is one record for the auditor.

This spec covers:

1. the course catalogue;
2. the training matrix by job role, unit and site, and the assignments it
   makes;
3. delivery: sessions (classroom and on the job), online courses, and
   awareness campaigns;
4. signed attendance, on the attendee's own device, on a shared tablet, or
   by QR code, and the trainer's sign-off;
5. quizzes with pass marks and retakes;
6. training records, certificates in the organization's languages, expiry,
   renewal and reminders;
7. compliance per unit, per course and per person;
8. links to policies, actions, risks and incidents;
9. permissions, audit, tenant isolation, languages, notifications and
   email, measures, export coverage, the order of build and the decisions
   needed.

## What exists today

The module has a name and a placeholder. Nothing else is built.

- **The module key.** `training` is in `MODULES`
  (`apps/api/src/subscriptions/modules.ts`) with `built: false` and
  `requiresAnyOf: []`. `modules-and-subscriptions.md` says: "Training and
  awareness: catalog, matrix, sessions, attendance, quizzes, certificates.
  Core; links to policies when both are on." The seed has an illustrative
  "Learning" plan with `modules: ['training']`.
- **The menu.** `apps/web/src/config/navigation.ts` has a `training` item
  under "governance", with `phase: 2`, `module: "training"` and no
  permissions. Its page shows `ModulePage`.
- **People** (`users` in `apps/api/src/database/schema.ts`):
  - one unit each (`org_unit_id`), an `employee_number`, and a free-text
    `job_title`;
  - status `invited`, `active` or `disabled`, never deleted;
  - kind `staff` or `external_reviewer`.
- **Roles are permission roles, not jobs.** `roles` and
  `role_assignments` say what a person may do in Trustline (Reporter,
  Department manager), not what they do at work (nurse, porter, forklift
  driver, teacher). There is no list of job roles. **The training matrix
  needs one** (decision 1).
- **The structure:** `org_units` of type `facility`, `department` and
  `unit`, each with a parent. A grant or an audience on a unit covers
  everything beneath it. A **site** in this spec is a unit of type
  `facility`.
- **Audiences.** `document_audiences` says whom a document applies to: a
  unit (null: the whole organization), optionally narrowed to people who
  hold a (permission) role. Acknowledgements are asked of everyone in the
  audience when a version is published, and of people who join it later,
  by the policies check.
- **Acknowledgement** (`document_acknowledgements`) is "I have read and
  understood" a version of a document, signed with the password or
  signing PIN. It stays the policies module's. Training does not replace
  it (see "Links to other modules").
- **Signatures** (`apps/api/src/approvals/signatures.ts`):
  - `canonicalJson()` and `contentHash()` hash exactly what was signed;
  - `SignatureService.sign()` follows `AuthService.confirmPassword()`,
    which takes the password, or the signing PIN of people with no password
    (`identity-signing-pin.md`), with its lockouts and the
    `password_confirmation_failed` entry;
  - `signatures_subject_type` allows `document_version`, `document`,
    `risk_acceptance` and `risk`; `signatures_method` allows `password`.
  - `confirmPassword()` confirms **the signed-in person**. Nothing yet lets
    one person sign on another person's device.
- **The actions engine** (`apps/api/src/actions/`, `actions.md`):
  - sources `risk` and `assessment` (`ActionSourceType`), each registering
    its rules (`ActionSourceRules`);
  - each action has a strength (`stronger`, `intermediate`, `weaker`) and,
    optionally, its place in the hierarchy of controls;
  - the source's screen is told when every open action is weaker
    (`allWeaker`);
  - incidents have no actions yet (`actions.md`, "Later").
- **Risk controls** (`risk_controls`) have a kind, a hierarchy, an
  effectiveness and an optional link to a document. `risk-management.md`
  says: "A control of kind 'training' will link to a course, and show the
  share of the audience trained" (later).
- **Files.** There is no file storage for client content. `ExportStorage`
  (`apps/api/src/exports/storage.ts`) holds export archives only. So an
  online course cannot carry an uploaded video or slide file yet.
- **PDF.** The server-made PDF (`document-pdf.md`) prints HTML with a
  headless browser in an isolated process, in one language or two side by
  side, Arabic shaped correctly; `policies/pdf/qr.ts` draws QR codes. A
  certificate can use both.
- **References:** `nextReference()` gives gap-free yearly numbers, such as
  `TRS-2026-00012`, for any prefix of two to six capital letters.
- **Background checks** (`PolicyCheck`, `RiskCheck`, `ActionCheck`,
  `MeasureSnapshotCheck`): every 15 minutes, one client at a time, short
  transactions, each reminder claimed once, safe with several processes.
- **Measures** (`apps/api/src/reports/measures.ts`): `MeasureDefinition`
  has a `module` of `incidents`, `policies` or `risks`, and a `unitBasis`
  that includes `person` (used by `policies.acknowledged`, which already
  works out "a person active then" at a past month end).
- **Audit:** `AuditModule` is `core`, `incidents`, `policies` or `risks`.
- **Email** (`apps/api/src/email/kinds.ts`): `IMMEDIATE`, `WEEKLY`,
  `SAFETY_WHILE_SUSPENDED` and the `COMPULSORY_*` lists; emails carry
  references and counts only (`email.md`, section 2).
- **Dashboard tiles** (`dashboardTiles` in `navigation.ts`) have no
  training tile.
- **Export coverage** (`apps/api/src/exports/coverage.ts`): every table
  with `tenant_id` must be listed; `coverage.spec.ts` fails otherwise.
- **AI** (`ai-insights.md`) already lists "training records, as counts per
  department and course" as an input for "training needs".

## Words used here

The screens use plain words. ISO 9001 and ISO 45001 speak of
**competence** (being able to do the work) and **awareness** (knowing the
policy, one's part in it, and what happens if one does not follow it);
training is one way to give competence, and its record is the evidence.

- **Course:** something people are trained on, in the catalogue: "Fire
  safety", "Hand hygiene", "Manual handling", "Data privacy". It has an
  owner, a delivery type, a duration, a renewal period, and its content.
- **Course version:** the content of a course as it was taught at one time.
  A training record names the version.
- **Delivery type:**
  - **classroom:** taught to a group at a time and place, in a session;
  - **on the job:** shown at the place of work, to one person or a few,
    by a trainer who watches them do it, in a session;
  - **online:** done alone, on screen, at any time;
  - **blended:** online content, then a session.
- **Session:** one occasion a classroom or on-the-job course is taught,
  with its trainers, its day and time, its place and its attendees.
- **Trainer:** a person who teaches a session and signs that it took
  place. Any member of staff the session names.
- **Attendee:** a person on a session's list.
- **Awareness campaign:** a short message, or a few, sent to an audience
  for a period: a poster's text, a safety message, a "did you know". It
  is not a course, makes no certificate, and counts as awareness, not as
  training.
- **Job role:** what a person does at work, from the client's own list:
  "Registered nurse", "Porter", "Pharmacist", "Forklift driver",
  "Teacher". Not a permission role.
- **Requirement:** one line of the training matrix: a course is required
  (or recommended) for the people of a job role, in a unit or a site, or
  for everyone.
- **Training matrix:** all the requirements, shown as courses against job
  roles and units.
- **Assignment:** a course asked of one person, with a due day, because of
  a requirement, an action, a renewal, a revised procedure, or a manager.
- **Training record:** the proof that a person completed a course version:
  how, when, with whom, their signature and the trainer's, the quiz result,
  and when it expires. Never changed or deleted.
- **Certificate:** a printable page made from one training record.
- **Expiry:** the day a training record stops counting, from the course's
  renewal period. A course with no renewal period never expires.
- **Compliant:** a person holds a training record, not expired, for every
  mandatory course their requirements ask of them.

## Out of scope for this release (do not build)

- **Uploaded files** (video, slides, PDFs, scanned paper sheets): there is
  no file storage. An online course is written in Trustline, links to
  controlled documents, and links to video held elsewhere (see "Online
  courses"). **Recommended:** files when file storage exists (decision 9).
- **Standard e-learning packages** (SCORM, xAPI) and synchronising with an
  LMS: Phase 4 in the business document.
- **Automatic accounts and job roles from single sign-on or HR data:**
  single sign-on is not built. This spec gives each person their job roles
  by hand or by CSV, in a shape that a directory can fill later
  (decision 2).
- **People with no account** (students, agency staff, contractors) as
  attendees. **Recommended:** later (decision 11).
- **Booking and waiting lists** for sessions, rooms and costs.
- **Continuing education credits** and professional licences.
- **Competency frameworks** beyond the on-the-job sign-off.
- **A public page** to check a certificate from outside the client
  (decision 15).
- **Offline signing** on a tablet with no network.
- **AI-written questions** and training needs from incident trends, until
  step 10 (see "AI, later").

## How it works

### The course catalogue

- **Each course has:**
  - a **code** the client chooses, unique in the client (`FIRE-01`), used
    in emails and lists;
  - a **name** and a **description**, per language;
  - a **delivery type**: classroom, on the job, online, or blended;
  - an **owner** (an active member of staff) and an **owning unit** (null:
    the whole organization), the one that keeps it: "Infection prevention"
    keeps "Hand hygiene";
  - a **duration** in minutes, as planned;
  - a **renewal period** in months, or none: "Basic life support, every 24
    months";
  - the **languages it is offered in**, among the client's;
  - whether a **quiz** is part of it, and its pass mark;
  - whether the attendee's **signature** is asked (always, for classroom,
    on the job and online: see decision 6);
  - the **documents** it teaches (policies module): "Hand hygiene policy
    HR-POL-004";
  - whether it is **active**. A course is switched off, never deleted; its
    records stay.
- **Course versions.** The content, the quiz and the pass mark belong to a
  version.
  - A version is a **draft**, then **published**, then **retired** when the
    next one is published. One published at a time.
  - Publishing a version records whether **earlier records still count**:
    - **"Minor change":** they still count, until they expire;
    - **"Retraining needed":** everyone who holds a record of an earlier
      version is assigned the course again, due within the course's
      `retrain_within_days` (30 by default). Their old records stay, marked
      "earlier version".
  - The name and the content as published are kept with the version and
    hashed, so a certificate printed years later says what was taught then.
  - **Recommended:** a version is published by a manager of the course,
    with no approval route (decision 7). Publishing is audited, and the
    hash is in the entry.
- **Who sees the catalogue:** every member of staff reads the published
  courses, since they are not confidential and staff need to see what is
  asked of them. Drafts, and the course's figures, are read by its
  managers only.
- **Starting catalogue.** **Recommended:** none. Each organization's
  courses are its own; the setup checklist asks the client to add its
  first. A short example list for the demo hospitals is in the seed only
  (decision 17).

### Job roles

- **The client's list of job roles** (core, `organization.manage`): a code,
  a name per language, active or not. Switched off, never deleted.
- **Each person has one or more job roles**, set:
  - on the person's page, by `users.manage`;
  - in the CSV of people (`organization` area), by a column of job role
    codes;
  - later, from single sign-on or HR data (decision 2).
- **Recommended:** job roles are core, in `apps/api/src/organization/`, not
  the training module's (decision 1). A document's audience and a risk
  assessment's "who could be harmed" can use them later, and a client
  without training loses nothing by having them.
- Each change of a person's job roles is kept with its day (who, from,
  to), so that "assigned when someone changes role" works and a past
  month's figures can be worked out.

### The training matrix

- **A requirement** says:
  - the **course**;
  - **whom**: a unit (null: the whole organization; a unit covers
    everything beneath it, so a site covers all its departments) and,
    optionally, a job role (null: everyone in that unit);
  - **mandatory** or **recommended**. Only mandatory requirements count in
    compliance;
  - **due within** how many days of someone coming under it (30 by
    default): a new joiner, a mover, or everyone when the requirement is
    new.
- **Examples:**
  - "Fire safety, everyone, mandatory, within 30 days";
  - "Basic life support, job role Registered nurse, site North, mandatory,
    within 14 days";
  - "Forklift safety, job role Warehouse operator, unit Dispatch,
    mandatory".
- **The matrix screen** shows courses against job roles for a chosen unit,
  each cell saying mandatory, recommended or nothing, and the share of the
  people in it who are compliant.
- **Who keeps it:** `training.manage` over the requirement's unit; a
  requirement for the whole organization needs a grant for the whole
  organization.
- **Changing or removing a requirement** never deletes a record. A
  requirement is switched off, with a reason.

### Assignments

An assignment is a course asked of one person, with a due day on the
client's calendar.

- **Why it was made** (`reason`):
  - `requirement`: the person came under a mandatory or recommended
    requirement;
  - `renewal`: their record is expiring;
  - `retraining`: a new version needs it;
  - `action`: an action names the course (see "Links to other modules");
  - `document_revised`: a course owner asked for retraining after a
    procedure was revised;
  - `manager`: a manager asked it of the person, with a reason.
- **One open assignment per person and course.** A second reason for the
  same course gives the open one the earlier due day and records both
  reasons.
- **Its life:**
  - `open`, then `completed` by a training record of the course;
  - or `withdrawn`, with why: the person no longer comes under the
    requirement, left the organization, or a manager withdrew it with a
    reason. A withdrawn assignment is kept.
- **The first due day is kept** (`original_due_on`), as for actions. A
  manager may move a due day with a reason; the figures read the day in
  force, and the history keeps both.
- **Who comes under a requirement, kept up to date by the training check**
  (see "The training check"), not in the request that changed things:
  - a new requirement, or a wider one: everyone it now covers;
  - a person who becomes active, moves unit, or gains a job role;
  - a person who is disabled, moves out, or loses the job role: their open
    assignments from that requirement are withdrawn.

  **Recommended:** within 15 minutes, by the check, so that a requirement
  for 3,000 people never makes a request wait (decision 4). The screen
  says "being assigned" until it is done, and the requirement shows how
  many people it covers.
- **A record that already counts** closes the new assignment at once: a
  person who moves to a unit that requires "Fire safety", and holds a
  valid record of it, has nothing to do.

### Sessions (classroom and on the job)

- **Each session has:**
  - a reference (`TRS-2026-00012`);
  - the course and the version taught (the one published when the session
    is planned; a later version does not change a session already
    planned);
  - one or more trainers, members of staff;
  - a start and an end, on the client's calendar;
  - a place (text, per language), and the language it is taught in;
  - the organizing unit, which decides who manages it;
  - a capacity, or none;
  - whether people not on the list may sign in (walk-ins), off by default;
  - a status: `planned`, `signing` (attendance open), `held` (the trainer
    signed), or `cancelled` (with a reason).
- **The list of attendees.** A manager adds people: by hand, or "everyone
  with an open assignment of this course in this unit". Each attendee is
  `invited`, then `attended`, `absent` or `excused`. Being on the list
  does not complete anything.
- **On-the-job sessions** are the same, usually for one or a few people.
  The trainer signs that they watched each attendee do the task to the
  standard; an attendee not yet to the standard is marked `not_yet`, and
  the assignment stays open.

### Signed attendance

An attendee signs that they attended and understood. What they sign is
shown to them before they sign:

> I attended *Fire safety* (FIRE-01, version 3) on 4 March 2027, taught by
> *trainer's name*, and I understood it.

The signature is the attendee's own: their password, or their signing PIN
if they have no password (`identity-signing-pin.md`). It is never the
trainer's password, and nobody signs for anyone.

There are three ways to sign, all ending in the same attendance record and
signature.

1. **On the attendee's own device, from the session page.** The attendee,
   signed in, opens the session (from their assignment or from the
   digest), and signs while the session is `signing`.
2. **On a shared tablet held by the trainer** (`shared_device`):
   - the trainer, signed in, opens "Signing" for the session on the
     tablet. The screen shows only the names on the list;
   - the attendee taps their name, reads the statement, and types their
     own password or PIN;
   - the API confirms that person's password or PIN, with that person's
     lockouts, writes their signature, and keeps no session for them;
   - the screen clears after each signature and keeps nothing of the last
     person;
   - a walk-in is found by exact employee number or email, never by a
     search that lists people;
   - the record notes the device was the trainer's (`device_user_id`).
3. **By scanning the session's QR code** (`qr`):
   - while the session is `signing`, the trainer's screen shows a QR code
     that **changes every 30 seconds**;
   - it holds a link to the session with a short code made from a secret
     of the session and the time;
   - the attendee scans it with their phone, signs in to Trustline as
     usual if they are not, reads the statement and signs with their
     password or PIN;
   - a code is good for its 30 seconds and the next, so a photo sent to
     someone elsewhere stops working within a minute;
   - a wrong, old or unknown code is answered as an unknown session (404).

**Rules for all three:**

- signing is open only while the session is `signing`: from 30 minutes
  before its start to 2 hours after its end, or until the trainer signs,
  whichever comes first. **Recommended** (decision 5);
- only people on the list, and walk-ins if the session allows them;
- only active staff of the client: an external reviewer never signs;
- a person signs a session once (409 `already_signed`);
- every wrong password or PIN is audited as `password_confirmation_failed`
  with purpose `training_attendance`, under the person who tried, and
  counts towards their lockout;
- on a shared tablet, **at most 10 wrong passwords or PINs in 10 minutes
  for one session**, after which signing on that device stops for 10
  minutes (429 `too_many_attempts`), so that the list of names cannot be
  used to guess passwords;
- the attendee's signature hashes the statement's fields: the session, the
  course and version, the day, the trainers, the person, and how they
  signed.

**The trainer's sign-off.** When the session is over, a trainer:

- sees who signed, and how;
- may strike a signature of someone who was not there, with a reason. It
  stays in the record, struck, and does not count;
- marks the others on the list `absent` or `excused`;
- may add someone who attended and could not sign, **from the paper
  sheet** (`paper`), with the sheet's reference. **Recommended:** it
  counts as attendance, shown as "recorded by the trainer from paper",
  never as signed by the attendee (decision 10);
- signs, with their own password or PIN, that the session took place and
  the list is right. The signature hashes the list.

Then the session is `held` and its list fixed. For each attendee who
signed (or was recorded from paper), and passed the quiz if the course has
one, a training record is made. Someone who signed but has not passed the
quiz yet gets their record when they pass (see "Quizzes").

A manager may correct a held session's list only by voiding one record
with a reason (see "Training records").

### Online courses

- **The content of a version** is written in Trustline, in the same
  sections as a controlled document's content (headings, paragraphs,
  lists, tables), in each language the course is offered in, plus:
  - **links to controlled documents** (policies module on): the document's
    number and title, opening the version in force, for those who may read
    it;
  - **links to video or slides held elsewhere** (`https://` only), shown as
    links, opened in a new tab. **Recommended:** no embedding of other
    sites' players (decision 9).
- **Completing an online course:**
  1. the person opens each part (the screen marks them as read; this is a
     help, not proof);
  2. if the course has a quiz, they pass it;
  3. they sign the statement: "I completed *course* (code, version), and I
     understood it", with their password or PIN.

  The training record is made with the signature. **Recommended:** time
  spent on a page is not recorded and not claimed as proof (decision 8).
- **Blended courses:** the online part is completed first; the session's
  record is the training record and names both.

### Quizzes

- **A quiz belongs to a course version:**
  - its questions: single answer, several answers, or true or false; each
    with its text and options per language, and which options are right;
  - how many questions are drawn for each attempt (all, by default), in a
    shuffled order, with shuffled options;
  - the **pass mark**, in percent (80 by default);
  - how many **attempts** (3 by default) and how long to wait between them
    (none by default);
  - a time limit, or none.
- **An attempt:**
  - is started by the person (`POST …/attempts`), which fixes the
    questions and their order;
  - is answered and submitted once; scored by the API, never in the
    browser;
  - answers its score and whether it passed.
- **The right answers are never sent before an attempt is submitted.**
  **Recommended:** after a passed attempt, the person sees which of their
  answers were wrong and the right ones; after a failed one, only their
  score and which questions were wrong (decision 12).
- **After the last attempt** fails, the assignment stays open and the
  course's managers are told. A manager may give more attempts, with a
  reason (audited), or put the person on a session.
- **For a session course with a quiz,** the quiz is taken on the person's
  own device, during or after the session, while the assignment is open.
- Every attempt is kept: questions asked, answers given, score, times.

### Awareness campaigns

- **Each campaign has:**
  - a reference (`AWR-2027-00004`);
  - a title and one to five short messages, per language (a poster's
    text, a safety message, a question with its answer);
  - an audience: units and job roles, as a requirement's "whom";
  - a first and a last day;
  - what is asked of the reader:
    - **nothing** (a message to see);
    - **"I have read this"**, one tap;
    - **a signature**, for a message that must be proven, such as a safety
      alert after a serious incident;
  - optionally, the procedure it comes from (a document version) or the
    action it serves;
  - a status: `draft`, `running` (from its first day), `ended`.
- **Delivery:** in-app, on the person's "My training" page and the
  dashboard while it runs, and in their digest. **Recommended:** no
  immediate email (decision 14).
- **Figures:** reached, seen, confirmed, by unit.
- A campaign makes no training record and no certificate, and does not
  count in training compliance. Its figures are its own.

### Training records

- **A training record is made** when:
  - a held session's attendee signed (or was recorded from paper), and
    passed the quiz if there is one;
  - an online course is completed and signed;
  - a manager records **training done elsewhere** (an external course, a
    certificate from a recognised body): the issuer, its number, the day,
    the expiry, and the manager's signature that they saw the proof
    (`external`). **Recommended** (decision 13);
  - an import of past records (step 8), each marked `imported` with its
    batch, signed by the person who imported them, as document imports
    are.
- **Each record holds:** the person, the course and the version, how it
  was done, the session or the attempt, the day completed, the expiry day,
  the signatures (attendee, trainer, or the manager who recorded it), the
  certificate number, and the hash of what was signed.
- **Never changed or deleted.** A record made in error is **voided**, with
  a reason, by a manager of the course, never by the person it is about.
  The void is a record of its own; the voided record stays in the person's
  history, struck. Voiding reopens the assignment it closed.
- **Expiry** is the completion day plus the course's renewal period, as
  it was when the record was made.
- **Which records count** for a course: the latest, not voided, not
  expired, and not of a version before one that needed retraining.

### Certificates

- **A certificate is made from one training record,** on request, as a PDF
  by the server's renderer (`document-pdf.md`). Nothing is stored: the
  same record always gives the same certificate.
- **It says:**
  - the organization's name and logo (organization profile);
  - the person's name, and their employee number if they have one;
  - the course's name as published in that version, its code and version;
  - how it was done, the day completed, and the trainers for a session;
  - the expiry day, or "does not expire";
  - the certificate number (`CRT-2027-00031`) and a QR code to its page in
    Trustline, where a signed-in reader who may see it checks that it is
    genuine and still valid;
  - a short form of the record's hash.
- **Languages:** in the organization's languages, as the presentation
  says. **Recommended:** the client's default language and, if the person
  asks, a second of the client's languages side by side, as the document
  PDF does (decision 15). Arabic is laid out right to left.
- **Who may print it:** the person, and readers of their training.
- A voided record's certificate is refused (410 `voided`); an expired
  one prints with "Expired on …" across it.

### Expiry, renewal and reminders

- **Renewal:** 60 days before a record that counts expires (the course's
  `renew_before_days`), the training check assigns the course again
  (`renewal`), due on the expiry day, if the person is still required to
  hold it.
- **Reminders** (see "Notifications and email"):
  - to the person: assigned; due in 7 days; overdue; expiring in 60, 30
    and 7 days; expired;
  - to the person's managers: overdue for 14 days (escalation), weekly;
  - to the trainers and attendees: a session tomorrow; a session changed
    or cancelled;
  - to the course's managers: a session past its end and not signed off
    within 2 days.
- **The person's managers** are the people with `training.manage` over
  the person's unit. **Recommended:** no separate "line manager" field in
  this release (decision 3).

### Compliance

- **For a person and a course:** `compliant` (a record that counts),
  `expiring` (one that counts, expiring within 60 days), `due` (not yet,
  before the due day), `overdue` (not yet, past the due day), `expired`
  (it lapsed and the renewal is past due).
- **For a person:** compliant when compliant on every mandatory course
  asked of them.
- **For a unit:** the share of mandatory assignments of its people (and
  of the units beneath it) that are compliant, counted as the measure is
  (see "Measures and reports"); with the counts overdue and expiring, per
  course and per job role.
- **A site** is its facility's figure.
- **A person's training record page** (the "record per employee" the
  business asks for): every assignment, record, certificate, quiz result
  and campaign confirmation, newest first, with a CSV and a PDF, for a
  survey or an HR file.

## Links to other modules

Links show only where both modules are on. A link to a module that is off
is kept, and shown again when the module is back
(`modules-and-subscriptions.md`, "Links are optional").

- **Policies: a new or revised procedure can trigger training.**
  - A course lists the documents it teaches. A document's page shows "Taught
    in 2 courses" to those who may read them.
  - **When a linked document publishes a new version**, the course's owner
    and managers are told (`training_document_revised`). They decide, on
    the course:
    - **retrain:** publish a new course version with "retraining needed",
      or assign the current version again to everyone who holds it
      (`document_revised`), due within N days;
    - **or no change,** with a reason.

    Either way the decision is audited, and the course shows "procedure
    revised on …, decided on …" until it is decided.
  - **A new procedure with no course:** the publishing screen offers the
    quality team "Make an awareness campaign for this procedure", which
    opens a campaign drafted with the document's audience and a link to
    it.
  - **Recommended:** training never happens by itself when a document is
    revised, since most revisions change nothing that people do; a person
    decides each time, and the reminder stays until they do (decision 16).
  - **Acknowledgement stays the policies module's.** Reading and
    acknowledging a document is not training on it, and a training record
    is not an acknowledgement. A client may have both for the same
    document.
- **Actions (risks today, incidents once their actions are built): training
  as an action.**
  - An action may name a course and **whom it targets** (units, job roles,
    or named people). Creating it assigns the course to them (`action`),
    due on the action's due day; the action shows how many of them are
    trained.
  - **An action that names a course is `weaker`.** The API refuses
    another strength (400 `training_is_weaker`), since training alone
    changes no system or equipment (`actions.md`, "Strength").
  - **"Training alone is a weak corrective action":** the source's screen
    already says when every open action is weaker (`allWeaker`); it also
    says, in plainer words, when **every open action is training**
    (`onlyTraining`): "Training alone rarely stops this happening again.
    Consider a change to the work, the equipment or the checks."
  - The action's owner still completes it with a note; the trained share
    is shown, and does not complete it by itself.
- **Risks: training as a control.**
  - A control may name a course (`course_id`). The risk page shows the
    course's code and name, and the share of the people in the risk's unit
    required to hold it who do.
  - **Recommended:** a training control is `administrative` in the
    hierarchy of controls, and the risk page says so when every control of
    a High or Extreme risk is administrative or training (decision 18).
  - The control is flagged when its course is switched off, and when the
    share falls below the client's compliance target.
- **Incidents: a lesson from an incident.**
  - Through the actions engine once incidents have actions (an action that
    names a course, as above), and through awareness campaigns that name
    the incident by its reference only.
  - Neither ever shows an incident's description, who reported it, or
    whether it was anonymous, to the audience or to the trainer.
- **AI.** See "AI, later".

## How it works for each role

| Who | What they do |
|---|---|
| **Any member of staff** | Sees "My training": what is asked of them and by when, their records and certificates, campaigns running for them. Completes online courses and quizzes, signs attendance. Reads the published catalogue. |
| **Trainer** (named on a session) | Sees their sessions and their lists. Opens signing, shows the QR code or holds the tablet, strikes a wrong signature, adds paper attendance, marks absences, signs the session off. Sees the quiz results of their session's attendees for that course. Nothing else by being a trainer. |
| **Course owner** | Keeps the course and its versions with the course's managers; is told when a linked procedure is revised, and when someone runs out of attempts. |
| **Unit or department manager** (`training.manage` over the unit) | Keeps the matrix for their unit, plans sessions, adds people, moves due days, withdraws assignments, records training done elsewhere, voids a record made in error. Sees the compliance of their people. |
| **Training or quality lead** (`training.manage` for the whole organization) | All of the above for every unit; keeps the catalogue, the settings and the requirements for the whole organization; runs awareness campaigns for everyone. |
| **Reader of training** (`training.view`) | Sees the training records and compliance of the people of the units it covers. |
| **Administrator** | Holds everything. Keeps the list of job roles and gives people their job roles. |
| **External reviewer** | **Recommended:** reads compliance, records and attendance lists, as evidence for a survey, through `training.view` in `READ_ONLY_PERMISSIONS`; never quiz answers (decision 19). |
| **Trustline staff** | Nothing in the client's training. They put the module on a plan or a subscription. |

## Standards

Trustline helps clients comply. It does not certify them.

- **ISO 9001:2015:**
  - **7.2 Competence:** determine the competence needed, ensure people are
    competent through training, act to acquire it and evaluate the
    effectiveness of what was done, and keep documented information as
    evidence. Here: the matrix, assignments, quizzes and on-the-job
    sign-off, and the training records;
  - **7.3 Awareness:** people are aware of the policy, their contribution
    and the consequences of not conforming. Here: awareness campaigns and
    courses linked to documents.
- **ISO 45001:2018:** **7.2 Competence** (including the ability to
  identify hazards) and **7.3 Awareness**; training is an administrative
  control in the hierarchy of controls (**8.1.2**), weaker than
  elimination or engineering.
- **Hospital accreditation (JCI-style and CBAHI-style expectations).**
  Surveyors commonly ask for:
  - orientation of new staff, and training for each job before working
    alone: requirements by job role with a due day for new joiners;
  - ongoing in-service education, and training whose validity lapses (life
    support, fire safety, infection control): renewal periods, expiry and
    reminders;
  - each member of staff's training file: the person's record page and
    its export;
  - attendance records for sessions: signed lists, the trainer's
    sign-off, and the attendance sheet export;
  - training after an incident or a change of procedure: the links above.

  Trustline ships no standard numbers; the client names its own
  references on a course (`references`), as on documents and risks.

## Screens

All wording lives in `apps/web/src/i18n/dictionaries/` under `training.*`,
with the same keys in every file. Client text is shown with `pick()`.
Layout uses logical properties only. Lists are rows, not tables, as the
design guidelines ask, except the matrix, which is a grid with a list form
for small screens.

- **Sidebar** (group "governance"), the `training` item without
  `phase: 2` once step 2 ships:
  - My training (everyone);
  - Catalogue (everyone; drafts for managers);
  - Sessions (managers and trainers);
  - Matrix (`training.manage`);
  - Compliance (`training.view` or `training.manage`);
  - Campaigns (`training.manage`);
  - Training settings (`training.manage` for the whole organization).
- **My training:** due and overdue first, then expiring, then done; each
  row the course, the due day, why, and the way to do it (open the online
  course, the next sessions, or "ask your manager").
- **A course:** what it is, its versions, the documents it teaches, the
  next sessions; for managers, its figures and its requirements.
- **A session:** the details, the list; for the trainer, "Open signing",
  "Show QR code", "Signing on this device", and "Sign off".
- **Signing on a shared device** is its own full-screen view: names, then
  the statement, then the password or PIN, then a clear screen. It shows
  no other menu, and leaving it needs the trainer's own password.
- **Check-in by QR** (`/<lang>/training/check-in/<session>`) works on a
  phone.
- **Matrix:** a unit chooser, courses against job roles, each cell with its
  requirement and the share compliant.
- **Compliance:** by unit (with the units beneath it), by course and by
  job role; a list of people overdue and expiring; each person's record
  page; CSV of each.
- **Dashboard tiles:** "My training due" (everyone), "Training compliance"
  and "Training expiring in 60 days" (readers of training).

## Data outline (not a schema)

Every table below is tenant data:

- it has `tenant_id` and the `tenantIsolation()` policy;
- it has composite foreign keys on (`tenant_id`, id), as the other tables
  do;
- it gets its grants for `trustline_app` in a migration;
- it is read and written only inside `TenantDb.withTenant()`;
- `tenant-isolation.spec.ts` covers it.

Insert-only tables get SELECT and INSERT only. Text a client writes is a
`Localized` column.

**Core (`organization` area):**

- `job_roles`: `code`, `name` (Localized), `active`, `revision`.
- `user_job_roles`: `user_id`, `job_role_id`, `from_at`, `until_at`
  (null while held), `set_by`. A change ends the old row and adds a new
  one; nothing is deleted.

**Settings:**

- `training_settings`: one row per client that changed something:
  `default_due_days` (30), `renew_before_days` (60),
  `escalate_after_days` (14), `compliance_target` (90), `revision`.

**Catalogue:**

- `training_courses`: `code`, `name`, `description`, `delivery`
  (classroom, on_the_job, online, blended), `owner_id`, `owner_unit_id`,
  `duration_minutes`, `renewal_months`, `renew_before_days`,
  `retrain_within_days`, `locales` (text array), `references`, `active`,
  `revision`.
- `training_course_versions`: `course_id`, `version`, `status` (draft,
  published, retired), `name` (Localized, as published), `content`
  (sections, Localized), `links` (https links, Localized labels),
  `has_quiz`, `pass_mark`, `questions_per_attempt`, `max_attempts`,
  `wait_minutes`, `time_limit_minutes`, `retraining_needed`,
  `change_summary`, `content_hash`, `published_at`, `published_by`. At
  most one published and one draft per course.
- `training_course_documents`: `course_id`, `document_id`.
- `training_questions`: `version_id`, `position`, `kind` (single,
  multiple, true_false), `prompt` (Localized), `options` (key, label
  Localized, correct), `explanation` (Localized), `source` (written, or
  `ai_suggested` later), `approved_by`.

**The matrix and assignments:**

- `training_requirements`: `course_id`, `org_unit_id` (null: everyone),
  `job_role_id` (null: anyone), `kind` (mandatory, recommended),
  `due_days`, `active`, `ended_reason`, `revision`. Unique while active
  on (course, unit, job role).
- `training_assignments`: `user_id`, `course_id`, `status` (open,
  completed, withdrawn), `reasons` (text array), `requirement_id`,
  `action_id`, `due_on`, `original_due_on`, `assigned_at`, `assigned_by`
  (null: the system), `record_id`, `completed_at`, `withdrawn_at`,
  `withdrawn_why`, `revision`. One open per person and course.
- `training_assignment_events` (insert-only): `assignment_id`, `kind`
  (assigned, reason_added, due_changed, completed, withdrawn, reopened),
  `from`, `to`, `note_id`, `actor_id`, `at`. The figures at a past month
  end are worked out from these.
- `training_notes`: the reasons given (a moved due day, a withdrawal, a
  void, a struck signature), named by id in events and the trail, never
  copied there, as `action_notes`.

**Sessions and attendance:**

- `training_sessions`: `reference`, `course_id`, `version_id`,
  `org_unit_id`, `starts_at`, `ends_at`, `place` (Localized), `locale`,
  `capacity`, `walk_ins`, `status` (planned, signing, held, cancelled),
  `check_in_secret` (never sent, never exported), `signed_off_at`,
  `signed_off_by`, `signature_id`, `list_hash`, `cancel_reason`,
  `revision`.
- `training_session_trainers`: `session_id`, `user_id`.
- `training_session_people`: `session_id`, `user_id`, `assignment_id`,
  `state` (invited, attended, absent, excused, not_yet), `added_by`.
- `training_attendance` (insert-only): `session_id`, `user_id`, `how`
  (own_device, shared_device, qr, paper), `signature_id` (null for
  paper), `device_user_id`, `paper_reference`, `recorded_by`,
  `signed_at`.
- `training_attendance_strikes` (insert-only): `attendance_id`,
  `note_id`, `by`, `at`.

**Quizzes:**

- `training_quiz_attempts`: `user_id`, `version_id`, `assignment_id`,
  `number`, `question_ids` (in order), `option_order`, `started_at`,
  `submitted_at`, `answers`, `score`, `passed`, `locale`. Answers and
  score are written once, at submission.
- `training_attempt_grants` (insert-only): more attempts given, with
  `note_id`.

**Records:**

- `training_records` (insert-only): `user_id`, `course_id`, `version_id`,
  `how` (session, online, external, imported), `session_id`,
  `attempt_id`, `completed_on`, `expires_on`, `certificate_number`,
  `signature_id` (the person's), `trainer_signature_id`,
  `recorded_signature_id` (the manager's, for external and imported),
  `external_issuer`, `external_number`, `import_batch_id`,
  `content_hash`.
- `training_record_voids` (insert-only): `record_id`, `note_id`, `by`,
  `at`.
- `training_import_batches`: as `document_import_batches`.

**Campaigns:**

- `training_campaigns`: `reference`, `title` (Localized), `messages`
  (Localized, up to five), `starts_on`, `ends_on`, `asks` (nothing, read,
  signature), `document_version_id`, `action_id`, `status`, `revision`.
- `training_campaign_audiences`: `campaign_id`, `org_unit_id`,
  `job_role_id`.
- `training_campaign_receipts`: `campaign_id`, `user_id`, `delivered_at`,
  `seen_at`, `confirmed_at`, `signature_id`.

**Reminders:**

- `training_reminders`: each reminder claimed once, by kind, subject and
  day, as `risk_reminders`.

**Changes to existing tables:**

- `actions`: `course_id`, and `action_training_targets` (`action_id`,
  `org_unit_id`, `job_role_id`, `user_id`).
- `risk_controls`: `course_id`.
- `signatures`: `signatures_subject_type` gains `training_attendance`,
  `training_session`, `training_record` (online, external, imported) and
  `training_campaign_receipt`.
- `notifications`: `training_assignment_id`, `training_session_id`,
  `training_course_id` and `training_campaign_id`, one at a time under
  `notifications_about_one_thing`.

## API outline (under `/api/v1/training`, `@ForModule('training')`)

Follow the conventions of the other modules:

- strict Zod bodies (400 for anything else);
- lists answer `{ items, total }`;
- a detail carries `revision`, `moves` and maps of `people`, `units` and
  `jobRoles` named as they are now;
- 404 for anything the caller may not see, or of another client;
- 409 `stale_course`, `stale_session`, `stale_assignment`,
  `stale_requirement`, `stale_campaign` or `stale_settings` on a revision
  that does not match;
- every write is audited in its transaction;
- every signature takes `password` (the password or the signing PIN).

| Route | Who | Body / query | Answers |
|---|---|---|---|
| `GET /me` | anyone signed in | | my assignments, records, sessions, campaigns, attempts left |
| `GET /courses` | anyone signed in (drafts: managers) | `q`, `delivery`, `ownerUnitId`, `active`, `page`, `pageSize` | `{ items, total }` |
| `POST /courses` | `training.manage` over `ownerUnitId` | `code, name, description?, delivery, ownerId, ownerUnitId, durationMinutes, renewalMonths?, locales, references?, documentIds?` | 201 the course with a draft version (400 `code_taken`) |
| `GET /courses/:id` | anyone signed in; figures for managers | | the course |
| `PATCH /courses/:id` | a manager of the course | fields, `revision` | the course |
| `PUT /courses/:id/versions/draft` | a manager | `content, links, quiz settings, questions, changeSummary, revision` | the draft (400 `missing_language`) |
| `POST /courses/:id/versions/draft/publish` | a manager | `retrainingNeeded, password, revision` | the course, and how many people are asked again |
| `GET /courses/:id/document-revisions` | a manager | | linked documents revised and not decided |
| `POST /courses/:id/document-revisions/:versionId` | a manager | `decision: retrain \| no_change, dueDays?, reason?, revision` | the course |
| `GET /requirements`, `GET /matrix` | `training.view` or `training.manage` | `unitId`, `courseId`, `jobRoleId` | the requirements; the grid with shares |
| `POST /requirements` | `training.manage` over `orgUnitId` | `courseId, orgUnitId, jobRoleId?, kind, dueDays?` | 201 the requirement, `covers` (409 `requirement_exists`) |
| `PATCH /requirements/:id`, `POST /requirements/:id/end` | the same | fields or `reason`, `revision` | the requirement |
| `GET /assignments` | a reader of the people | `unitId`, `courseId`, `jobRoleId`, `state`, `userId`, `page`, `pageSize` | `{ items, total }` |
| `POST /assignments` | `training.manage` over each person's unit | `courseId, userIds, dueOn, reason` | 201 how many asked |
| `POST /assignments/:id/due` | the same | `dueOn, reason, revision` | the assignment |
| `POST /assignments/:id/withdraw` | the same | `reason, revision` | the assignment |
| `POST /assignments/:id/attempts/grant` | a manager of the course | `extra, reason, revision` | the assignment |
| `GET /sessions` | managers of the unit, trainers, people on the list | `courseId`, `unitId`, `from`, `to`, `mine`, `status` | `{ items, total }` |
| `POST /sessions` | `training.manage` over `orgUnitId` | `courseId, orgUnitId, startsAt, endsAt, place, locale, trainerIds, capacity?, walkIns?` | 201 the session (400 `not_a_session_course`) |
| `GET /sessions/:id` | the same | | the session, its list for managers and trainers |
| `PATCH /sessions/:id`, `POST /sessions/:id/cancel` | a manager | fields or `reason`, `revision` | the session (409 `already_held`) |
| `PUT /sessions/:id/people` | a manager | `add?: userIds, fromAssignments?: true, remove?: userIds, revision` | the list (409 `full`) |
| `POST /sessions/:id/signing/open` | a trainer | `revision` | the session (409 `too_early`, `already_held`) |
| `GET /sessions/:id/qr` | a trainer, while signing | | `{ code, validFor }`, never the secret |
| `POST /sessions/:id/attendance` | the attendee on their own device; or a trainer's device with `userId` | `userId?, password, qrCode?` | 201 the attendance (401 `wrong_password`, 409 `already_signed`, `not_signing`, 429 `too_many_attempts`) |
| `POST /check-in` | the attendee, signed in | `sessionId, code, password` | 201 the attendance (404 for any wrong code) |
| `POST /sessions/:id/attendance/:attendanceId/strike` | a trainer, before sign-off | `reason, revision` | the list |
| `POST /sessions/:id/paper` | a trainer, before sign-off | `userId, paperReference, revision` | the list |
| `PUT /sessions/:id/states` | a trainer | `{ userId, state }[]`, `revision` | the list |
| `POST /sessions/:id/sign-off` | a trainer | `password, revision` | the session `held`, records made (409 `nobody_attended`) |
| `GET /courses/:id/online` | a person with an open assignment, or a manager | | the version's content in the person's language |
| `POST /courses/:id/attempts` | the person, with attempts left | | the attempt: questions and options, no answers (409 `no_attempts_left`, `wait`) |
| `POST /attempts/:id/submit` | its person, once | `answers` | score, passed, what to show (409 `already_submitted`, `time_up`) |
| `POST /courses/:id/complete` | the person (online) | `password` | 201 the record (409 `quiz_not_passed`, `nothing_to_complete`) |
| `POST /records/external` | `training.manage` over the person's unit | `userId, courseId, completedOn, expiresOn?, issuer, number, password` | 201 the record |
| `POST /records/:id/void` | a manager of the course, not the record's person | `reason, password` | the void (403 `same_person`) |
| `GET /records/:id/certificate` | the person, readers of their training | `locale?, second?` | PDF (410 `voided`, 503 `pdf_unavailable`) |
| `GET /certificates/:number` | the same | | `{ valid, expired, course, person, completedOn, expiresOn }` |
| `GET /people/:userId` | the person, readers of their training | | their record page |
| `GET /people/:userId/export` | the same | `locale?`, `format=csv\|pdf` | the file |
| `GET /compliance` | `training.view` or `training.manage` | `unitId`, `courseId`, `jobRoleId`, `by=unit\|course\|job_role` | figures |
| `GET /compliance/people` | the same | `state=overdue\|expiring\|expired`, filters, `page`, `pageSize` | `{ items, total }` |
| `GET /compliance/export`, `GET /sessions/:id/attendance/export` | the same; a session's managers | `locale?` | CSV; the attendance sheet as PDF |
| `GET /campaigns`, `POST /campaigns`, `PATCH /campaigns/:id`, `POST /campaigns/:id/start`, `POST /campaigns/:id/end` | `training.manage` over every unit of its audience | fields, `revision` | the campaign |
| `POST /campaigns/:id/confirm` | a person in its audience, while it runs | `password?` (when it asks a signature) | the receipt |
| `GET /settings`, `PATCH /settings` | `training.manage` for the whole organization | fields, `revision` | the settings |
| `POST /records/imports/check`, `POST /records/imports` | `training.manage` for the whole organization | `{ csv }`; then `{ csv, listHash, password }` | the rows and their problems; then the batch, all or none (quality review 5, T9) |

Job roles (core, under `/api/v1/organization`): `GET /job-roles`,
`POST /job-roles`, `PATCH /job-roles/:id` (`organization.manage`),
`POST /job-roles/imports/check` and `POST /job-roles/imports` (a CSV of
who holds which job role, `users.manage` for the whole organization;
quality review 5, T9), and
`PUT /users/:id/job-roles` (`users.manage` over the person's unit,
`{ jobRoleIds, revision }`).

## Permissions

New, all of the `training` module in `PERMISSION_MODULE`
(`apps/api/src/identity/permissions.ts`), and in both web dictionaries:

- **`training.view`** (scoped): read the training of the people of the
  units it covers: assignments, records, quiz scores, certificates,
  compliance, attendance lists. For the whole organization, also the
  figures of the whole organization.
- **`training.manage`** (scoped): for the units it covers, keep the
  matrix, courses owned there, sessions organized there, assignments and
  records of people there, campaigns whose audience is within them. For
  the whole organization, also the settings, the requirements for
  everyone, and importing past records. It includes reading what it
  manages.

Access that comes from a person's place, not from a permission:

- **the person** reads and does their own training, without any
  permission, as long as the client has the module;
- **a trainer** works on their sessions, and sees the quiz results of
  their attendees for that course;
- **a course's owner** manages that course, as its managers do.

Each ends when the place does.

**Built-in roles** (`SYSTEM_ROLES`):

| Role | Training permissions |
|---|---|
| Administrator | both, as it takes every permission but `policies.import` |
| Quality officer | `training.view`, `training.manage` |
| Department manager | `training.view`, `training.manage` (over their unit, as granted) |
| Approving authority | none |
| Reporter | none (their own training needs none) |
| External reviewer | `training.view` (decision 19) |

- Existing clients get these by migration, with one
  `built_in_roles_changed_by_system` entry per client, and the descriptions
  reworded in three languages.
- **Recommended:** no built-in "Training coordinator" role. A client with
  an education department makes its own from these two permissions
  (decision 20).

**The rules:**

- all of this is written once, in `apps/api/src/training/visibility.ts`,
  and used by every list, count, export, notification and digest;
- every route checks with `requirePermission(req, ...)` and the scope rules;
  the menu hiding an item is not the protection;
- a person, record, session or course outside the caller's reach is 404,
  never 403;
- quiz answers are read by the person, their trainers for that course,
  and managers of the course; `training.view` alone sees the score, not
  the answers;
- nobody voids their own record, strikes their own attendance, or records
  training done elsewhere for themselves (403 `same_person`);
- a trainer may be an attendee of another session, never of their own;
- moving an assignment, withdrawing it or recording training done
  elsewhere needs `training.manage` over the person's unit.

## Audit

Every change is written through `ProvisioningService.audit()` in the same
transaction.

Register each action in `AUDIT_ACTIONS` (`apps/api/src/audit/actions.ts`):

- a new area `training`, and `AuditModule` gains `training`;
- entity types `training_course`, `training_requirement`,
  `training_assignment`, `training_session`, `training_record`,
  `training_campaign`, and `job_role` (core);
- wording in `apps/api/src/audit/wording/{en,ar,fr}.ts` and under
  `audit.actions` in the dictionaries; `actions.spec.ts` holds them.

The actions:

- **Job roles (core):** `job_role_created`, `job_role_updated`,
  `user_job_roles_changed` (from, to).
- **Catalogue:** `training_course_created`, `training_course_updated`,
  `training_course_version_published` (version, retraining needed, hash,
  how many asked again), `training_document_revision_decided`.
- **Matrix:** `training_requirement_created`, `…_updated`, `…_ended`.
- **Assignments:** `training_assigned` (by a manager or an action; the
  check's assignments are counted in one entry per run and client,
  `training_assigned_by_system`), `training_due_changed`,
  `training_assignment_withdrawn`, `training_attempts_granted`.
- **Sessions:** `training_session_created`, `…_updated`, `…_cancelled`,
  `…_people_changed`, `…_signing_opened`, `training_attendance_signed`
  (how, the device's user for a shared device),
  `training_attendance_struck`, `training_attendance_from_paper`,
  `training_session_signed_off` (signature id, list hash, records made).
- **Quizzes:** `training_quiz_submitted` (score, passed, attempt number).
  Never the answers.
- **Records:** `training_completed` (online, signature id),
  `training_recorded_external`, `training_record_voided`,
  `training_records_imported`, `training_certificate_printed`.
- **Campaigns:** `training_campaign_created`, `…_updated`, `…_started`,
  `…_ended`, `training_campaign_confirmed` (only when it asks a signature;
  taps are counted, not audited one by one).
- **Exports:** `training_compliance_exported`, `training_person_exported`,
  `training_attendance_exported`.
- **Settings:** `training_settings_changed`.
- **Migrations:** `built_in_roles_changed_by_system`.

Notes:

- A failed password or PIN, on any device, is audited as
  `password_confirmation_failed` with purpose `training_attendance`,
  `training_completion`, `training_sign_off` or `training_record`, under
  the person whose password was tried.
- Nothing in these entries names a reporter of an incident.
- No training entry needs `maskActor`.

## Tenant isolation

- Every table above has `tenant_id`, the `tenantIsolation()` policy and
  grants in a migration. `tenant-isolation.spec.ts` fails otherwise.
- **Composite keys** (`tenant_id`, id) on every link make the database
  refuse a pointer to another client's record, even past row-level
  security: an assignment to a person, a course or a requirement; a
  session to a course version, a unit and a trainer; a record to a
  signature; a course to a document; an action or a control to a course.
- **The QR code and the shared tablet** work inside one client:
  - the session named by a check-in decides the client, and the person
    signing must be active staff of that same client, signed in to it;
  - a code is checked against that session's secret only, so a code of
    one client's session never opens another's.
- **The background checks** work one client at a time, in short
  transactions under `TenantDb.withTenant()`.
- **No figure is ever worked out across clients.**
- **An end-to-end test** makes two clients and checks that no route,
  matrix, export, certificate, check-in or notification of one names
  anything of the other, and that signing a session of one with a person
  of the other is refused as an unknown session.

## Subscription and modules

- **Off:**
  - every route of the module answers 404 like an unknown route;
  - the menu items, tiles, notification kinds, digest sections and the
    check's work are absent;
  - links from documents, actions and risk controls are hidden; an action
    that names a course keeps it and shows it again when the module is
    back.

  Nothing is deleted. Job roles are core and stay.
- **Every controller** declares `@ForModule('training')`;
  `modules-and-subscriptions.e2e-spec.ts` walks them.
- **`built: true`** in both `modules.ts` files once step 2 ships.
- **Suspended.** **Recommended** (decision 21): read-only, except what
  staff need to stay safe at work and changes nothing anyone else relies
  on, marked `@OpenWhileSuspended()`:
  - signing attendance and a trainer's sign-off of a session already
    planned;
  - completing an online course and its quiz;
  - confirming a campaign.

  New courses, requirements, sessions and campaigns wait.
- **The training check keeps running** for a suspended subscription, so
  reminders and expiry go on; only a client Trustline suspended, or a
  cancelled one, is skipped.
- **Plans** are data. The business document puts training in Professional
  and above; of the illustrative plans, Learning and Complete have it.

## Languages (en, ar, fr)

- **Interface text:** in the dictionaries, under `training.*` and
  `audit.actions`, with identical keys.
- **Text the API makes:** CSV headings and values, and the certificate's
  and attendance sheet's fixed words, in
  `apps/api/src/training/export-wording.ts`; email wording in
  `apps/api/src/email/wording/<lang>.ts`; each checked by a test that the
  files have the same keys.
- **Text the client writes is stored per language in one column**
  (`{ en, ar, fr }`): job role names, course names and descriptions, the
  content, questions and options, places, campaign titles and messages.
  Names are validated with `localizedText`, descriptions with
  `optionalLocalizedText`, and both with `fitsLanguages`.
  - **Recommended** (decision 22): a course is offered in some of the
    client's languages (`locales`), and **its name, content and quiz are
    required in every language it is offered in** (400
    `missing_language`), since a person must understand what they sign
    they understood. A person is offered the course in their language if
    it has it, else in the client's default;
  - the quiz attempt keeps its language, and the score does not depend on
    it.
- **Terms, for the `bilingual-reviewer` to settle:**

  | English | Arabic | French |
  |---|---|---|
  | Training and awareness | التدريب والتوعية | Formation et sensibilisation |
  | Course | دورة تدريبية | Formation |
  | Course catalogue | دليل الدورات التدريبية | Catalogue des formations |
  | Training matrix | مصفوفة التدريب | Matrice des formations |
  | Requirement | متطلب تدريبي | Exigence de formation |
  | Mandatory / Recommended | إلزامي / موصى به | Obligatoire / Recommandée |
  | Job role | الفئة الوظيفية | Fonction |
  | Session | جلسة تدريبية | Session |
  | On-the-job training | التدريب أثناء العمل | Formation au poste de travail |
  | Online course | دورة إلكترونية | Formation en ligne |
  | Awareness campaign | حملة توعوية | Campagne de sensibilisation |
  | Trainer | المدرّب | Formateur |
  | Attendee | المتدرّب | Participant |
  | Signed attendance | توقيع الحضور | Émargement |
  | Quiz | اختبار قصير | Quiz |
  | Pass mark | درجة النجاح | Seuil de réussite |
  | Training record | سجل التدريب | Attestation de suivi |
  | Certificate | شهادة | Attestation de formation |
  | Expires on | تنتهي صلاحيتها في | Expire le |
  | Compliance | نسبة الالتزام | Taux de conformité |

  - French « attestation » rather than « certificat », which in France
    suggests a diploma; « émargement » is the usual word for signing a
    session's list.
- **Dates and numbers:** days on the client's calendar, Latin digits,
  tabular figures; the matrix mirrors in Arabic.
- **Neutral for any organization:** "staff", "unit", "site", "job role".

## Notifications and email

New notification kinds, all of module `training` in `NOTIFICATION_MODULE`.
Each names one assignment, session, course or campaign.

What a notification carries:

- `data` holds the course's code, the session's reference, a day, a count;
- never a quiz answer, a score, a reason, or anyone's name.

Nobody is notified of their own action.

| Kind | When | To | Email |
|---|---|---|---|
| `training_assigned` | a course is asked of someone | that person | digest |
| `training_due_soon` | 7 days before the due day | the person | digest |
| `training_overdue` | the day after the due day | the person | digest |
| `training_escalated` | 14 days overdue (`escalate_after_days`) | the person's managers | weekly managers' email |
| `training_expiring` | 60, 30 and 7 days before expiry | the person | digest |
| `training_expired` | on the expiry day, if still required | the person and their managers | digest |
| `training_session_invited` | added to a session's list | that person | digest, with the day, time and place reference |
| `training_session_tomorrow` | the day before | attendees and trainers | digest |
| `training_session_changed` | its time or place changed, or it was cancelled | attendees and trainers | **at once** |
| `training_session_not_signed_off` | 2 days after its end, not signed off | the trainers and the course's managers | digest |
| `training_attempts_used` | the last attempt failed | the course's managers | digest |
| `training_document_revised` | a linked document published a new version | the course's owner and managers | digest |
| `training_campaign_running` | a campaign starts for them | its audience | in-app only (decision 14) |

**Email** (`apps/api/src/email/kinds.ts` and `digest.service.ts`):

- **At once:** `training_session_changed`, in `IMMEDIATE` as `always`,
  since a person may come to a session that moved.
- **Morning digest, new sections:**
  - training due and overdue (mine), with counts;
  - training expiring (mine);
  - sessions I attend or teach in the next 7 days;
  - for managers: sessions to sign off, people out of attempts, revised
    procedures to decide.
- **Weekly email to managers** (`training_overdue_digest`, from the first
  run of each ISO week, as `acknowledgements_overdue_digest`): the counts
  of overdue, expired and escalated training in their reach. It links to
  the compliance list.
- **What emails say:** references, codes, days and counts only, in the
  person's language, as `email.md` section 2 requires. **Recommended:** a
  course is named by its code in email, not its name (decision 23).
- **While suspended:** nothing of training is added to
  `SAFETY_WHILE_SUSPENDED`; reminders wait.

## The training check

A new background check, `TrainingCheck`
(`apps/api/src/training/training-check.service.ts`), started by `main.ts`
beside the others, built as `RiskCheck` is: every 15 minutes, safe with any
number of API processes, batches of 100, no statement over 30 seconds, a
failing client named in the log with the kind of failure only,
`run(now, only)` for tests, skipping clients without the module, suspended
by Trustline or cancelled.

It does:

- **who comes under a requirement:** new and widened requirements, people
  who became active, moved unit, or gained or lost a job role, people
  disabled; assigning and withdrawing, with their events;
- **renewal:** assignments for records that expire within
  `renew_before_days`;
- **retraining:** assignments after a version that needs it;
- **reminders:** due soon, overdue, escalated, expiring, expired, sessions
  tomorrow and not signed off;
- **signing windows:** opening at 30 minutes before a session, closing 2
  hours after its end;
- **campaigns:** starting and ending on their days;
- the weekly managers' email.

## Measures and reports

Definitions go in `apps/api/src/reports/measures.ts`, so that the
dashboard, the Reports page, the snapshots and the committee pack mean the
same numbers. `MeasureDefinition.module` gains `training`.

- **`training.compliance`** (new; target for the business to confirm,
  decision 24):
  - at the end of the month, of the mandatory assignments of people
    active then whose due day had passed (or that were completed), the
    share whose person held a record that counted;
  - **Recommended:** due days not yet reached are left out, in the
    targeted and the trained alike, as the policies module decided for
    acknowledgements (C6), so that a new joiner within their 30 days does
    not lower the figure;
  - **Recommended target:** 90% or more, as for acknowledgements;
  - unit basis: `person` (the person's unit then).
- **Supporting figures** (no target):
  - overdue and expired, per unit and per course;
  - expiring within 60 days;
  - sessions held, attendees, share signed by the attendee (not from
    paper);
  - first-attempt pass rate per course;
  - campaigns' reach and confirmation.
- **Snapshots:** assignments' events, attendance and records are
  insert-only, so the state at any month end is worked out from them, and
  the backfill needs no guessing. The start month is the module's
  `module_starts` day.
- **Reports page:** a "Training" section: compliance over months by unit,
  the overdue and expiring counts, with the target; CSV as for every view.
- **Committee pack:** a "Training" section: compliance by unit against
  the target, the courses with the most overdue, and sessions held. No
  person is named in the pack.
- **Who sees the figures:** within the reach of `reports.view` and of
  `training.view` or `training.manage`, as `reports-and-measures.md`,
  "Who sees what", sets for the other modules.

## Data export

The full export (`data-export.md`) covers every new table, in
`apps/api/src/exports/coverage.ts` and `coverage-columns.ts`:

- **exported**, under `training/`: settings, courses and versions (with
  their content and questions), course documents, requirements,
  assignments and their events, notes, sessions, trainers and people,
  attendance and strikes, attempts and grants, records and voids, import
  batches, campaigns, audiences and receipts, reminders; and
  `organization/job_roles`, `people/user_job_roles`;
- **left out, with the reason:** `training_sessions.check_in_secret`
  (`SECRET`: it only makes the QR codes, and must never leave Trustline);
- **kept, with the reason:** `training_courses.code` and
  `job_roles.code` (`CODES`), `training_records.content_hash` and
  `training_sessions.list_hash` (`SIGNED`), `training_records.certificate_number`
  (a number printed on the certificate, not a secret);
- **CSV files** (`CSV_FILES`): records, assignments and attendance, with
  headings in the export wording;
- **signatures** of attendance, sign-off, completion and records are in
  `signatures.jsonl`; the README says how to recompute their hash from the
  fields listed under "Signed attendance".

## AI, later

Nothing here is built before step 10. The data is shaped so that
`ai-insights.md` can use it, with the `ai_assistant` add-on:

- **Questions written by AI** from a course version's content, in its
  languages, marked `ai_suggested`; each is published only once a trainer
  or manager approves it (`approved_by`), and the quiz never has an
  unapproved question.
- **Training needs** from incident trends ("Links to propose"), from
  counts per unit and course only: "falls rising in unit X; 40% of its
  staff overdue on Falls prevention". A suggestion, which a person turns
  into an action or a campaign.
- **Rules that carry over:** suggestions are built from what the person
  may read; who reported an incident is never an input; a quiz score of a
  named person is never an input.

## Order of build

Each step can be built, reviewed and tested on its own. All four checks
(`pnpm lint`, `typecheck`, `test`, `build`) pass at every step. Tests
cover, for every route: no session (401), missing permission (403),
another client's record (404), invalid input (400), and the working case.

1. **Job roles and permissions** (core and settings).
   - `job_roles`, `user_job_roles`, the routes, the CSV of people;
   - `training.view`, `training.manage`, the built-in roles and the
     migration for existing clients; `training_settings`.

   Tests: tenant isolation; history of job roles kept; module off is 404.
   Reviews: `security-reviewer`, `bilingual-reviewer`.
2. **The catalogue.**
   - Courses, versions, linked documents, publishing with the hash;
   - `training/visibility.ts`, the audit entries and wording;
   - `built: true`; the menu without `phase: 2`.

   Tests: drafts read by managers only; missing languages refused; one
   published version.
3. **The matrix, assignments and the training check.**
   - Requirements, assignments and their events; "My training";
   - `TrainingCheck` (who comes under what, withdrawal, due soon,
     overdue), the digest sections.

   Tests: a joiner, a mover and a leaver; a record that already counts;
   once with several processes; the client's calendar.
4. **Sessions and signed attendance.**
   - Sessions, lists, trainers; signing on one's own device, on a shared
     device and by QR; the trainer's sign-off, strikes and paper;
     training records from a held session;
   - the widened `signatures_subject_type`; confirming another person's
     password or PIN on a trainer's device.

   Tests: wrong and old QR codes; a code of another client's session; the
   attempt limit on a shared device; lockouts of the signer; nobody signs
   twice; the hash recomputed.
   Review: `security-reviewer` (this step above all).
5. **Online courses and quizzes.**
   - Content, links, completion with signature; quizzes, attempts,
     grants.

   Tests: no answer reaches the browser before submission; scoring on the
   server; attempts and waits; time limits.
   Review: `security-reviewer`.
6. **Records, certificates and expiry.**
   - External records, voids, the certificate PDF and its page, renewal,
     expiring and expired reminders, escalation and the weekly managers'
     email; the person's record page and its export.

   Tests: expiry on the client's calendar; a void reopens the assignment;
   a voided certificate refused; retraining after a version.
   Reviews: `bilingual-reviewer` (certificate in three languages, right to
   left).
7. **Awareness campaigns.**

   Tests: audience by unit and job role; signature only when asked.
8. **Links.**
   - Courses and documents (the revised-procedure decision, the campaign
     offered on publishing);
   - actions that name a course (`training_is_weaker`, `onlyTraining`);
   - risk controls with a course;
   - importing past records.

   Tests: modules off hide links; no incident detail reaches a campaign or
   a trainer.
   Reviews: `security-reviewer`, `bilingual-reviewer`.
9. **Compliance and measures.**
   - Compliance views and CSV, `training.compliance` with its snapshots
     and backfill, the Reports section, the committee pack section, the
     dashboard tiles, the attendance sheet PDF.

   Reviews: as `reports-and-measures.md` sets.
10. **AI** (with the `ai_assistant` add-on): questions suggested for
    approval; training needs.
11. **Later:** uploaded files, standard e-learning packages, LMS and HR
    synchronisation, job roles from single sign-on, people with no
    account, a public certificate check.

At the end, `quality-reviewer` checks the module against
`docs/business-requirements.md`, this spec, and the questions a surveyor
asks: show me this nurse's training file; who was trained on the revised
falls procedure, and when; show me the signed attendance of last month's
fire training; who is overdue on life support in the emergency
department, and what are you doing about it.

## Decisions needed

1. **Job roles as a core list,** separate from permission roles, each
   person holding one or more (recommended). The alternative is to build
   the matrix on permission roles or on the free-text job title, which
   would not say "Registered nurse".
2. **Where job roles come from** in this release: by hand and by CSV
   (recommended), with single sign-on and HR data later.
3. **The person's managers** are those with `training.manage` over their
   unit (recommended), with no "line manager" field yet.
4. **Assigning by the training check,** within 15 minutes of a change
   (recommended), rather than in the request.
5. **The signing window:** from 30 minutes before a session to 2 hours
   after its end, or the trainer's sign-off (recommended).
6. **The attendee's signature** asked for every classroom, on-the-job and
   online record (recommended), with no "unsigned" course.
7. **Publishing a course version** by its managers, signed, with no
   approval route (recommended). Or an approval route, as for documents.
8. **Online completion:** parts opened, quiz passed and a signature
   (recommended); time on page not recorded.
9. **Online content** written in Trustline, with links to controlled
   documents and to video held elsewhere, and no embedded players
   (recommended), until file storage exists. When should file storage be
   built?
10. **Paper attendance** recorded by the trainer counts as attendance,
    shown as such (recommended).
11. **People with no account** (students, agency staff, contractors):
    later (recommended), or recorded by the trainer now.
12. **What a person sees after a quiz:** the right answers once passed;
    only the score and the questions wrong after a failure (recommended).
    The pass mark default (80%) and attempts (3).
13. **Training done elsewhere** recorded by a manager with their
    signature (recommended).
14. **Campaigns** in-app and in the digest, with no immediate email
    (recommended).
15. **Certificates** in the default language and, on request, side by
    side with a second of the client's languages (recommended); checked
    inside Trustline only, with a public check later.
16. **A revised procedure** asks a person to decide about retraining,
    never retrains by itself (recommended).
17. **No starting catalogue** for clients (recommended); examples in the
    demo seed only. Or a starter set of common courses.
18. **Training controls** are administrative in the hierarchy, and a High
    or Extreme risk with only administrative controls is flagged
    (recommended).
19. **External reviewers** read training records and attendance, not quiz
    answers (recommended), through `training.view` in
    `READ_ONLY_PERMISSIONS`.
20. **No built-in "Training coordinator" role** (recommended).
21. **What stays open while suspended:** signing attendance, sign-off,
    online completion and campaign confirmation (recommended).
22. **Languages:** a course's name, content and quiz required in every
    language it is offered in (recommended).
23. **Email names a course by its code** (recommended), as email names a
    document by its number. Or the course's name, since catalogue names
    are not about any person.
24. **Target for `training.compliance`:** 90% or more (recommended), with
    due days not yet reached left out.
25. **Plans:** training in Professional and above, and in Learning, as the
    business document and the illustrative plans say.

## Decided by the business (29 November 2026)

The business asked for work to continue without stopping for questions:
every recommendation above is taken as decided. Any of them can be revisited
before the pilot.

## Built: steps 1 to 3, API

The API side of "Order of build" steps 1 (job roles and permissions), 2
(the catalogue) and 3 (the matrix, assignments and the training check).
`built: true` is set in `apps/api/src/subscriptions/modules.ts`; the
screens, the menu without `phase: 2` and the web's `built: true` come next,
from the web contract.

- **Migrations:** 0090 (generated: the tables, enums and the widened
  checks of notifications and signatures) and 0091 (custom:
  `0091_training_grants_rules_and_existing_clients`, the grants, the two
  triggers, and the built-in roles of existing clients, audited once each;
  `risks-migration.e2e-spec.ts` applies its section 4 after 0075).
- **Job roles (core, `apps/api/src/organization/`):** `job_roles` and
  `user_job_roles` (each holding from and until, nothing deleted).
  `GET /job-roles` (anyone signed in; `includeInactive` with
  `organization.manage` for the whole organization), `POST /job-roles`,
  `PATCH /job-roles/:id` (`organization.manage` for the whole
  organization; 409 `code_taken`, `stale_job_role`); `GET` and
  `PUT /users/:id/job-roles` (`users.manage`, the PUT within its reach over
  the person's unit; 400 `unknown_job_role`; 409 `external_reviewer`).
  Audited as `job_role_created`, `job_role_updated`,
  `user_job_roles_changed` (before and after).
- **Permissions:** `training.view` and `training.manage` (module
  `training`), on the Administrator, the Quality officer and the Department
  manager, and `training.view` on the External reviewer and in
  `READ_ONLY_PERMISSIONS`; the three descriptions reworded in three
  languages; existing clients by the held migration, audited once each.
- **Settings:** `GET /training/settings` (anyone), `PATCH` (a manager for
  the whole organization; 409 `stale_settings`).
- **The catalogue:** `GET /training/courses` and `/:id` (an active,
  published course for everyone; drafts, unpublished and switched-off
  courses for their managers: `training.manage` over the owning unit, and
  the owner; 404 otherwise), `POST` (400 `unsupported_language`,
  `missing_language`, `unknown_owner`, `unknown_unit`, `unknown_document`;
  409 `code_taken`), `PATCH /:id` (moving it needs `training.manage` over
  both units; the owner is named by a manager), `PUT /:id/versions/draft`
  (the draft there is, or a new one from the published version; 409
  `stale_course`), `POST /:id/versions/draft/publish` (password or signing
  PIN; complete in every language of the course, 400 `missing_language`;
  an online or blended course needs content, 400 `no_content`; the version
  before is retired; the signature, `training_version_published` on
  `training_course_version`, hashes `versionContent()`). A published
  version never changes, and its status goes one way (a trigger).
- **The matrix:** `GET /training/requirements` (any reader of training),
  `POST` (`training.manage` over its unit; 409 `course_not_published`,
  `requirement_exists`; 400 `unknown_course`, `unknown_unit`,
  `unknown_job_role`; answers how many it covers now and `pending`),
  `PATCH /:id`, `POST /:id/end` (a reason, kept as a note).
- **Assignments:** `GET /training/me`, `GET /training/assignments`
  (readers of the people's units), `GET /:id` (its person and readers),
  `POST` (named people within `training.manage`, a reason; 400
  `unknown_person` for anyone unknown, out of reach or of another client;
  one held open keeps the earlier due day and gains the reason),
  `POST /:id/due` and `/:id/withdraw` (a reason; the first due day is kept;
  409 `not_open`). A trigger keeps an assignment's person, course and first
  due day, and a completed or withdrawn one as it is.
- **The training check** (`TrainingCheck`, started by `main.ts`): assigns
  from the matrix, adds the matrix's reason to one held for another,
  withdraws (`left_requirement`, `left_organization`), and reminds 7 days
  before and the day after the due day (`training_due_soon`,
  `training_overdue`, claimed in `training_reminders`); one audit entry per
  run and client (`training_assigned_by_system`, counts), under a
  transaction lock per client.
- **Notifications** carry `trainingAssignmentId` and `data: { code,
  dueOn }`; the morning digest has a `trainingDue` section (due within 7
  days or overdue, by code).
- **Export coverage:** every new table, `job_roles` under `structure/`,
  `user_job_roles` under `people/`, the rest under `training/`.

### Not done, for the merge

- `GET /training/matrix` (the grid with shares) waits for compliance
  (step 9); requirements are listed meanwhile.
- The CSV of people has no job role column: there is no CSV of people yet.
- Retraining after a version asks nobody again until training records
  exist (steps 4 and 5): `askedAgain` is 0.
- `coverage.spec.ts` names `report_packs`, a table from the report packs
  checkpoint on main, not of this branch.

## Built: step 4 (training records) and retraining, API

- **Migration 0093** (`training_records`), written by hand from the schema
  and not in the journal yet, to be generated at the merge: the
  `training_records` and `training_record_voids` tables (insert-only), the
  assignment's `record_id`, three signature meanings
  (`training_completed`, `training_recorded`, `training_record_voided`),
  the note kind `voided`, and the assignment trigger allowing a completed
  assignment back to open only when its record is voided.
- **Routes:** `POST /training/courses/:id/complete` (the person, an open
  assignment of an online or blended course; password or signing PIN; 409
  `nothing_to_complete`, 400 `not_online`); `POST /training/records/external`
  (`training.manage` over the person's unit, signed; 403 `same_person`,
  400 `unknown_person`, `completed_in_future`, `expires_before_completed`;
  completes the open assignment only when the record counts today);
  `GET /training/records/:id`, `GET /training/people/:userId/records` (the
  person and readers of their training; each with `voided` and `counts`);
  `POST /training/records/:id/void` (a manager of the course who is not the
  person, a reason and a signature; 409 `already_voided`; the assignment it
  completed is open again).
- **What counts** (`records.ts`, `recordCounts`): not voided, not expired,
  not of a version before one published with retraining needed. The
  training check no longer asks someone who holds a record that counts.
- **Retraining:** publishing a version with "retraining needed" asks the
  course again (`retraining`, due within `retrainWithinDays`) of every
  active member of staff whose latest record is of an earlier version;
  `askedAgain` in the audit entry says how many.
- **Each record** has a certificate number (`CRT-YYYY-NNNNN`) and the hash
  of what was signed (`recordContent`), which names the version's own hash.
- **Not done:** sessions and signed attendance, quizzes, certificates as
  PDF, renewal before expiry and its reminders (steps 4 to 6 of the order
  of build, as the spec splits them).

## Security review 25, as folded in

- **H1:** `active`, `renewalMonths` and `retrainWithinDays` change only with
  `training.manage` over the owning unit, never by the owner alone; a
  course is not switched off while a requirement on it is out of the
  caller's reach (409 `requirements_out_of_reach`).
- **H2:** nobody moves or withdraws their own assignment (403
  `same_person`); a due day is at most 365 days away (400 `due_too_far`),
  for managers' assignments too.
- **M1:** publishing with retraining needs `training.manage` for the whole
  organization when a holder is out of the caller's reach (403
  `retraining_out_of_reach`).
- **M2:** nobody changes their own job roles (409 `cannot_change_self`).
- **M3:** training done elsewhere on a renewed course has an expiry no later
  than its renewal period (400 `expiry_beyond_renewal`), and is not dated
  more than ten years back (400 `completed_too_early`).
- **M4:** a course's languages are fixed once a version is published (409
  `locales_fixed`; widening them waits for languages per version), always
  include the client's default language, and the change summary must be
  complete in them to publish.
- **L1:** voiding a record when the course is asked again already leaves
  that assignment as it is. **L2:** voiding needs `training.manage` over
  the person's unit as well as managing the course (404 out of reach).
- **L3 to L5 (0094, by hand):** a record names a version of its own course;
  an assignment is completed only by a record of its person and course; a
  job role held is ended once; a published version keeps its author and
  what it published, and is retired once.
- **M4, as decided:** a course's languages are set per version (0100): the
  draft holds them (`PUT .../versions/draft`, `locales`), the client's own
  among them; publishing needs the name, content, links and change summary
  complete in each, and makes them the course's; a published version keeps
  them, and its signed content names them.
- **L6:** a draft written is audited (`training_course_draft_saved`, what
  changed, never the text); the check counts the matrix reasons it drops
  (`reasonsDropped`); completion, outside training and voiding are audited
  against the `training_record`.
- **L7:** a requirement's `openAssignments` is given only to those who read
  the people of its unit (null otherwise); job roles are read and set only
  within the reach of `users.manage` over the person's unit (404 outside).
- **L8:** training records and assignments are CSV files of the export.
  Attendance follows with sessions.
- **L9:** the check's lock is one 64-bit key per client.

## Built: sessions, quizzes and certificate data, API

- **Migrations, written by hand and not in the journal, to be generated at
  the merge:** 0097 (sessions, trainers, people, attendance, strikes,
  failures on a shared device; the session trigger; records gain
  `session_id`), 0098 (quizzes, questions, attempts, grants; triggers that
  keep a published quiz and submit an attempt once), 0099 (notifications
  of sessions and quizzes, `notifications.training_session_id`).
- **Sessions** (`sessions.service.ts`, `sessions.controller.ts`): planned
  by `training.manage` over the organizing unit for a classroom,
  on-the-job or blended course; trainers, time, place, capacity,
  walk-ins; the list by hand or from open assignments within reach.
  Attendance signed with the attendee's own password or PIN on their own
  device, on a trainer's shared device (10 wrong in 10 minutes per session,
  then 429), or by a QR code made from the session's secret, changing
  every 30 seconds (a wrong or old code is an unknown session). The
  trainer strikes, enters from paper, marks absent, excused or not yet,
  and signs off: the list is hashed and signed, the records are made (how
  `session`) and open assignments completed.
- **Quizzes** (`quizzes.service.ts`): written for the draft by the course's
  managers, complete in every language of the course; fixed once published.
  Attempts drawn and shuffled, never sent with their answers, scored by the
  API, submitted once; right answers shown after a pass only (decision 12);
  more attempts from a manager of the course and of the person, never for
  oneself. Online completion needs a pass; a session attendee's record
  waits for it and is made when they pass.
- **Certificates:** `GET /training/records/:id/certificate-data` gives
  what a certificate says, for Ziad's PDF (410 `voided`);
  `GET /training/certificates/:number` checks one.
- **People:** `GET /training/people` lists active staff within the caller's
  training reach (id, name, unit), for screens that choose people.
- **Notifications:** `training_session_invited`, `training_session_changed`,
  `training_attempts_used`, in the app and the digest.
- **Since:** the session-changed email at once (`training_session_changed`,
  switchable, sent while suspended); the reminders "session tomorrow" and
  "not signed off" by the training check (`session-check.ts`, claimed in
  `training_session_reminders`); walk-ins found by exact employee number or
  email on a trainer's tablet (`GET /training/sessions/:id/walk-in`).
  Migration 0102, written by hand.
- **Security review 26, the sessions' items:** on a shared tablet, at most
  3 wrong tries a person in 10 minutes (and 10 a session), counted under
  the session's lock with a failure written before the check; every
  refusal there one 401 `wrong_password`; the failure entries name the
  tablet's holder (`deviceUserId`); triggers fix a held or cancelled
  session's list and attendance (deleting refused to the application
  only); signing, check-in, the walk-in lookup, sign-off, quiz attempts and
  online completion stay open while suspended (decision 21).
- **Not done:** AI-suggested questions.


## Quality review 5, as folded in (Karim's part)

- **T4, `training.compliance`** (`reports/training-measures.ts`): judged per
  person and mandatory course on a day, from the history as it stood at a
  moment (assignments and their events, records, voids). Asked: an
  assignment made by a mandatory requirement in force then and not
  withdrawn, or a person a mandatory requirement covers (by their unit and
  job roles now) who held a record already. States: `compliant`,
  `expiring` (compliant, ending within 60 days), `expired` (held a record,
  none counts now: non-compliant at once, decision Q2), `overdue` (never
  held one, past the due day as set then), `not_yet_due` (left out). The
  share is compliant over compliant, expired and overdue. Taken monthly
  (module `training`), live on the Reports API, and used by the committee
  pack's training section.
- **T1:** `GET /training/compliance?by=unit|course|job_role` (a unit with
  the units beneath it), `GET /training/compliance/people?state=`, a CSV of
  each (`/export`, `/people/export`, audited as
  `training_compliance_exported`); the assignments' unit filter includes
  the units beneath it.
- **T5:** readers of training over a session's unit list it and read it
  with its list; they do nothing on it.

## Quality review 5, as folded in (API: T3, T6, T8, T13, T14, T15)

- **T3, expiry:** the training check asks a course again (`renewal`) of a
  person still required to hold it whose latest record expires within the
  course's `renewBeforeDays` or has expired, due on the expiry day; an
  open renewal past it is `expired` (its own state, non-compliant at once,
  decision Q2). The person is told 60, 30 and 7 days before (each in its
  own stretch) and once it lapsed. Once a week, those who manage training
  over a person's unit are told how many are overdue or expired past
  `escalateAfterDays` (in the app and by email, decision Q7). A new
  course's `renewBeforeDays` comes from the settings. `complianceTarget`
  belongs to the compliance figures (T1).
- **T8, blended (decision Q5):** the online part is signed and kept, and
  completes nothing by itself; the session's record is made once the
  attendee did both (and passed the quiz, if any), and names the online
  part's signature.
- **T13:** the check closes signing two hours after a session's end.
- **T14 and T15:** "superseded" on the certificate check, the data and the
  PDF; a session's certificate names its trainers.
- **T6 (API part):** a session's list carries `paperReference` and
  `strikeReason`.
- Migration 0102, written by hand.

