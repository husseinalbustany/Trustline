# Setting up a pilot hospital

A step-by-step guide for Trustline staff and the hospital's first
administrator. Every step names the screen as it appears in English. Do the
parts in this order: each one depends on what comes before it.

Throughout, "the hospital" means the client organization.

**Two clients per pilot hospital.** The pilot client holds the hospital's
real work from day one. Records cannot be deleted, and every report counts
in the hospital's figures and committee packs. So all practice happens in a
second, **practice client**, set up the same way (1.4). The pilot client
starts clean.

This guide covers setting the hospital up, not teaching its staff. For staff
training, hand out the user guides in `docs/training-guides/`, one for each
role:

- Staff member (Reporter);
- Department manager;
- Approving authority;
- Quality officer;
- Administrator.

Give each person the guide for the role they were given in 2.3. Also hand
out `docs/training-guides/supplements.md`. It covers what the role guides
leave out: running and approving an RCA, actions and their checks,
committee meetings and minutes, and a one-page guide for committee chairs.

**Demonstration data is not a pilot.** `pnpm db:seed` loads made-up
hospitals for demonstrations: three "Demo Hospital" clients and the
showcase, **Cedar Grove Demonstration Hospital**, with made-up people and
records. They are for showing Trustline only:

- never use one as a pilot client, and never rename one into a pilot;
- never copy its users or records into a pilot;
- never load the seed on a server that holds a real hospital.

A pilot hospital is always created empty from the portal (section 1).

---

## 1. Create the client (Trustline staff, admin portal)

You need a Trustline portal account (made on the server with
`pnpm platform:create-admin`). Sign in at `/platform/login`: **Sign in to the
admin portal**.

### 1.1 Check the plan

Go to **Plans**. A plan decides the modules, the limits (users, facilities,
monthly AI allowance) and the extras. For a pilot, use a plan that includes
everything the hospital will try:

- **Incidents**, **Policies and procedures**, **Risks**, **Training**,
  **Investigations** (it needs Incidents) and **Actions**.
  - Without **Actions**, each person still sees their own actions, but there
    is no single tracker across incidents, RCAs, risks and committees, no
    unit view, no CSV and no standalone improvement action. Include it.
- Core (sign-in, users and roles, the organization's structure,
  notifications, reports, committees, settings) is in every plan.

If no plan fits, choose **Add plan**. A plan is retired, never deleted.

### 1.2 Add the client

Go to **Clients** and choose **Add client**. Fill in:

- **Name**, in each of the client's languages.
- **Identifier**: lowercase letters, digits and hyphens. It is the
  organization name typed at sign-in and cannot be changed later.
- **Accreditation standard**, for example JCI or CBAHI.
- **Languages** and the **Default language**. Names must be written in the
  default language at least.
- **Time zone**. Every date, deadline and reminder follows it, so check
  **Time there now** before saving.
- **Sign-in method**: **Email and password** for a pilot, unless single
  sign-on is ready.
- **Data region**, if it has been decided.
- **Plan**.

Choose **Add client**. The client is created with:

- the built-in roles;
- the incident categories and response deadlines;
- the document types, categories and starting approval routes;
- the 5 × 5 risk matrix, risk categories, the **Risk committee** and the
  **Governing body**;
- the starting approval route for investigation reports.

### 1.3 The client's page

Open the client from **Clients**. Its panels:

- **Client administrator**: create the first administrator (name and
  email). Copy the link under **Send this link to the user** and send it to
  them yourself. It works once, expires in 72 hours and is not shown again.
  The administrator adds everyone else.
- **Subscription**:
  - **Status**: use **Trial**, with a **Trial ends on** date, or **Active**.
  - **Add-on modules**: modules on top of the plan, for this client only.
  - **Limits for this client**: raise or lower the plan's limits for this
    client only.
- **AI**: what AI is offered to this client.
  - For each feature (drafting, suggestions, chat assistant), choose a
    **Connection** and **Model**, or **Not offered**.
  - Set the **Monthly allowance** and, if wanted, a **Monthly spending
    limit for this client**.
  - Connections themselves are set once on the portal's **AI** page.
  - **Insights on incidents** stay off for every client until cleared there
    on a written legal acceptance.
  - The **Medical option** needs the client's signed addendum, confirmed
    here.
- **Import of existing documents**: the window in which the hospital may
  import documents approved before Trustline. It runs 90 days from the
  first day of Policies and procedures. Change its end here, with a reason,
  if the hospital needs longer.

The client switches AI on or off itself (step 2.6). Offering it here only
makes it available.

### 1.4 The practice client

Add a second client for the same hospital, for practice and for the go-live
checks (11.3):

- name it so nobody can mistake it, for example "<Hospital> – Practice";
- use the same plan, modules and settings;
- set it up with the same structure, roles, committees, routes and
  settings, from the same lists (sections 2 to 8).

In the staff import, send invitations only to the people who will practise.
Use made-up incidents and no patient details. Once the pilot is under way,
keep it for training new staff, or cancel it.

---

## 2. The organization (the hospital's administrator)

The administrator signs in with the organization identifier, their email
and the password they set from the link.

### 2.1 Structure

Go to **Administration › Organization**.

- Start with **Add facility**, then **Add department** inside it, then
  **Add unit** inside a department.
- Each has a **Name** and a **Code**: capital letters, digits or hyphens,
  for example `ICU` or `WARD-3`. The code cannot be changed later. `ALL`
  is reserved and cannot be used.
- Facilities count against the plan's limit. Departments and units do not.
- Nothing is deleted: **Switch off** removes a unit from new choices and
  keeps its history.
- Each unit has a **Reporting link and QR code** for reporting without
  signing in. It works only once **Reporting without sign-in** is switched
  on (step 2.5).

Users, role scopes, incidents, risks and documents all hang on this
structure. Get it roughly right before adding people. Units can be moved
later: **To move it, choose another one**.

### 2.2 Job roles

Go to **Administration › Settings**, tab **Job roles**, and choose **Add a
job role**: for example `nurse`, `physician`, `pharmacist`, `cleaner`.

- The code is lower-case and cannot change.
- Training requirements are set by unit and job role (step 7), so add job
  roles before the training matrix.

### 2.3 Users and their roles

Go to **Administration › Users and roles**.

Add the staff from the hospital's staff list with **Import staff** (below).
Use **Add user** for one person at a time, or later on.

**Add user:**

- Fill in **Name**, **Email**, **Department**, **Job title**, and
  **Employee number**.
  - Fill in the employee number for everyone. The job-role and
    training-record imports match people by it. No two people may share
    one.
- Add one or more **Roles**, each with **Where the role applies**: **Whole
  organization**, or a facility, department or unit (it covers what lies
  beneath).
- On saving, copy the one-time link and send it to the person. It works
  once, for 72 hours. **Create a new link** makes another one.

**Import staff** (on **Users and roles**). You need **Manage users** for the
whole organization.

1. Save the staff list as a CSV:
   - UTF-8, with cells separated by commas or semicolons;
   - at most 100 kB per file (about 400 people); split a longer list.

   **Download an example file** on the screen shows the layout. Replace its
   codes with the hospital's own.
2. The first line holds these headings, in lower case, in any order:

   | Heading | What goes in it |
   |---|---|
   | `name` | The person's name, in the hospital's main language. |
   | `email` | Their work email. It must be new to Trustline here. |
   | `employee_number` | Their employee number. Required, and unique: no two people may share one. |
   | `unit_code` | The code of the unit they belong to (2.1). |
   | `roles` | One or more role codes (see below). |
   | `job_role` | Optional: one job role code (2.2). |

3. Writing the roles:
   - `reporter` alone gives the role in the person's own unit;
   - `department_manager@ICU` gives it in that unit and every unit beneath
     it;
   - `quality_officer@all` gives it across the whole organization;
   - separate several roles with `|`, for example
     `reporter|department_manager@ICU`;
   - **External reviewer** access is never given by import: use its own
     tab.
4. **Check the file**. Nothing is written yet. Each row shows what it will
   give, or its problems: for example an email or employee number already
   in use, an unknown unit or role, or a role you may not give yourself.
   Correct the file and check it again until every row is ready. The screen
   also shows whether the file fits the plan's number of named users.
5. Tick **Email each person a link to set their password** if wanted.
   - Links can be emailed to at most 100 people per import. Above that,
     leave the box unticked, or split the file.
   - Without it, give each person a link later from their page.
6. **Import the file**. Every row is added, or none. Each person is added
   as invited, with their roles and job role, and recorded in the audit
   trail.
   - Anyone whose invitation could not be sent is listed under
     **Invitations not sent**. Open their page and choose **Create a new
     link**.

The built-in roles (they cannot be changed; **Add role** makes your own):

| Role | For | Notes |
|---|---|---|
| **Administrator** | IT or the quality lead running Trustline | Everything, including users, roles and settings. |
| **Quality officer** | The quality and patient-safety team | Triages incidents and signs off sentinel closures. Manages documents, risks, training, actions, investigations and committees. Reviews documents in the starting route, approves RCAs, signs risk closures. |
| **Department manager** | Heads of department, given over their department | Sees its incidents. Manages its actions, risks, training and investigations. Reads and approves its documents. |
| **Approving authority** | The medical director or CEO | Gives the final approval of documents and signs risk acceptances. **Cannot approve an RCA** (see step 5). |
| **Reporter** | Every member of staff | Reports incidents and reads documents. |
| **External reviewer** | Surveyors and auditors | Given for a limited time under **External reviewer access**, never as a normal user. |

Give **Reporter** to everyone, then add the roles people need on top.

**Leadership sees sentinel events.** The **Approving authority** role
holds no incident permission. Make a role, for example "Leadership", with
**View incidents**, and give it to the medical director and the CEO for
the **Whole organization**. They can then read every incident (never who
reported it). Everyone who holds **View incidents** for the whole
organization is told of each sentinel event, in Trustline and by email at
once. Unlike the triagers, they can switch that email off: ask them to keep
**Immediate emails** on (9).

**At least two people can sign off a closure.** Closing a death or a
sentinel event needs a second person, other than whoever asked for the
closure, holding **Sign off closures that need a second signature**. Among
the built-in roles, only the **Quality officer** has it. With a single
Quality officer, the first death stays in "Awaiting sign-off" for good.
Before go-live, make sure at least two people hold it for the whole
organization:

- a deputy Quality officer; or
- the RCA approver role of section 5, with **View incidents** and **Sign off
  closures that need a second signature** added.

**Do this before anything waits on someone:** give **Approving authority**
to at least one person. The starting document routes end with it. Until
someone holds it, documents cannot be sent for review, and the role's page
says so.

### 2.4 Who holds which job role (import)

Once the users exist, go to **Training › Training imports**, section **Who
holds which job role**.

- The file is a CSV with the headings `employee_number, job_role`. Use the
  job role's code, one row per person and job role, at most 500 rows.
- **Check the file** first. Nothing is written until every row is right.
- Then import. Job roles are added to what people already hold; none is
  removed.

You need **Manage users** for the whole organization. One person's job
roles can also be changed on their page in **Users and roles**.

### 2.5 General settings

Go to **Administration › Settings**, tab **General**:

- **Reporting without sign-in**: switch it on if staff or visitors will
  report from the QR codes.
- **Deadlines for triage and closure**: hours to triage and days to close,
  by harm level. A sentinel event follows the row for a death.
- **Email**: on by default (see step 9).
- **Subscription**: read-only. What the plan includes and how much is used.

The **Organization profile** tab feeds AI drafting of documents. Fill it in
if drafting is offered.

### 2.6 AI

Go to **Administration › Settings**, tab **AI**.

- It shows what Trustline offers the hospital, who processes requests and
  where, and this month's use.
- Those who manage the settings switch each feature on or off here.
- The addendum for AI suggestions on incidents that need a medical decision
  is signed here. Only someone holding **Sign the addendum for AI
  suggestions…** for the whole organization can sign it. Nobody holds that
  permission until it is given.

---

### 2.7 Report settings: targets and the baseline

Go to **Reports › Settings** (**Report settings**). You need **Correct
report figures, and set targets and the baseline** for the whole
organization.

- **Targets**: enter the targets agreed with the hospital (11.1). Leave one
  empty to keep the default target.
- **Reporting baseline**: the hospital's monthly average of incident reports
  before Trustline, and where it comes from (for example "paper register,
  2025"). Enter it before go-live. Without it, the target for reports
  submitted becomes the average of the first three full months.
- Changes apply to the months taken from then on. Earlier months keep
  theirs.

---

## 3. Risks: the matrix, categories and committees

Go to **Risks › Risk register**, then **Settings**, or **Administration ›
Settings › Settings of each module › Risk settings**. You need **Manage
risks** for the whole organization (the Quality officer has it).

- **Matrix**: the starting 5 × 5 matrix is in use, with the bands **Low**,
  **Medium**, **High** and **Extreme**.
  - Review intervals are 365, 180, 90 and 30 days.
  - **High** is escalated to the **Risk committee** and **Extreme** to the
    **Governing body**.
  - To change what decides a band, choose **Make a new version**, edit it,
    then **Put in use**. Wording can be changed in place.
- **Categories**: nine starting categories, each with a **Risk appetite**,
  a **Tolerance** and an **Appetite statement**. Agree the tolerances with
  the hospital before risks are entered.
- **Committees**: the same committees as under **Committees** (step 4).
- **Acceptance and closure routes**:
  - Accepting a **Medium** or **High** risk above tolerance is approved by
    the **Approving authority**.
  - **Extreme** is reviewed by the **Quality officer**, then approved by
    the **Approving authority**.
  - A closure needing a second signature is approved by the **Quality
    officer**. As for incidents, make sure two people can sign it: a
    second Quality officer, or set the step to a role two people hold.
    The role must have **Sign the acceptance or closure of risks when
    named in a step of a route**, as the **Approving authority** does.
  - The last step must approve, and nobody decides two steps.
- **Assessment forms**: the area assessment and the HIRA.

---

## 4. Committees: chair and members

Go to **Reports › Committees**. You need **Prepare the meetings and minutes
of every committee** for the whole organization (the Quality officer has
it).

A committee's members and chair are **holders of a role**, not a list of
names. Set it up like this:

1. In **Administration › Users and roles**, choose **Add role** and make two
   roles per committee, for example "Risk committee member" and "Risk
   committee chair". Give each to the right people, for the **Whole
   organization**: only a whole-organization grant counts.
   - Members need no permission to sit on the committee. To read the
     committee packs presented to it, give them **View reports and
     dashboards**.
   - The chair role needs **View reports and dashboards** for the whole
     organization. Without it, the chair is not offered when a monthly pack
     is sent for signature.
2. In **Committees**, open the committee (**Edit the committee**), or use
   **New committee**.
   - **Member role** and **Chair role**: the chair role's holders prepare
     the meetings and sign the minutes. You cannot name a role you hold
     yourself.
   - **How often it meets** and the **Quorum**.
   - **Days to send the minutes after the meeting** and **Days to sign
     the minutes once sent**: a reminder follows when either passes. If
     fewer members than the quorum were present, Trustline warns before
     the minutes are sent. They can still be sent and signed, and record
     "Quorum not met".

The **Risk committee** and **Governing body** exist from the start, with no
roles set. Until a member role is set, the risk committee's members are
those who manage risks for the whole organization.

---

## 5. Who approves an investigation (RCA) in a small hospital

Go to **Investigations › Settings** (**Investigation settings**). You need
**Open and run investigations** for the whole organization.

- **Deadlines**:
  - **Sentinel event: days from the report**: 45, counted from the day the
    event was reported. It can be set from 1 to 45, never above. An investigation keeps the days in
    force when it was opened, so a later change moves no open
    investigation's deadline. The report's PDF shows the days applied;
  - **Any other: days from opening**: 60 (1 to 365);
  - a sentinel event with no investigation: those who manage
    investigations for its unit are told 7 days after it was reported,
    and again by email when its deadline passes. Such events also count
    in their weekly email.
- **Approval route**: starts as one approval step by the **Quality
  officer** role.

**The rule that matters in a small hospital:** nobody who prepared a report
decides a step of it. Excluded are:

- everyone ever on the investigation's team, the lead included;
- anyone who wrote, changed or took off an entry of the analysis or a
  recommendation;
- anyone who saved the report's draft;
- whoever submits it.

A hospital with one Quality officer who leads or writes the RCA therefore
has nobody left to approve. Submitting then fails with "nobody left to
approve" (`no_assignee`, reason `prepared`).

Choose one of these before the first sentinel event:

1. **Give the Quality officer role to a second person** (a deputy) who
   stays out of the analysis. Nothing else changes.
2. **Name the medical director as the approver.** The **Approving
   authority** role cannot be named: a step's role must include **Open and
   run investigations**.
   - Make a role "RCA approver" with **View the investigations of their
     units** and **Open and run investigations**, and give it to the
     medical director for the **Whole organization**.
   - Add **View incidents** and **Sign off closures that need a second
     signature** to it. The same people can then also sign off the closure
     of a death or a sentinel event (2.3).
   - In the **Approval route**, set the step to **Holders of a role: RCA
     approver**.
   - That person can also open and run investigations. Ask them not to
     write in any RCA they will approve.

**Name a second approver as well.** A step given to a role goes to every
holder of it who did not prepare the report, and any one of them can decide
it. With a single approver, the RCA waits whenever that person is away, or
helped with the analysis. So give the approving role (the Quality officer
role in option 1, "RCA approver" in option 2) to at least two people, for
example the medical director and the director of nursing. Then:

- one can decide while the other is away;
- if one of them helped write an RCA, the other approves it.

Do not use **One person** for the step: it leaves no backup. If the route
has two steps, each step needs its own person, so a two-step route needs at
least two eligible people besides everyone who prepared the report.

A sentinel event cannot be closed until an investigation covering it is
approved. Settle this before the pilot, not on the day of the first event.

---

## 6. Documents: approval routes and imports

Go to **Documents**, then **Settings** (**Document settings**). You need
**Write and manage documents and their settings** for the whole
organization.

- **Types**: policy, procedure, work instruction and others, each with
  sections, a **Number prefix** and a **Review period in months**.
- **Categories**: their code becomes part of every document number, so
  choose codes carefully. They cannot be changed.
- **Approval routes**: each type starts with a route of two steps.
  1. **Review** by the **Quality officer**, within 7 days.
  2. **Approval** by the **Approving authority**, within 7 days.

  A role in a step counts when held over the document's responsible area
  (or the whole organization). Only roles that may approve documents are
  listed. The person who prepared a version never decides a step of it. One
  active route per type, plus one for **Any type without its own route**.

**Existing documents**: on **Documents**, the **Import documents** button
brings in documents approved before Trustline, as version 1, marked
**Approved before Trustline**.
- It needs **Import existing documents** (held by the Quality officer).
- The button shows only while the import window is open (step 1.3).
- For several at once, use **Import a batch from a file**; **How to lay out
  the file** shows the columns.

---

## 7. Training: requirements and imports

You need **Manage training** for the whole organization (the Quality
officer has it).

1. **Training settings** (**Administration › Settings › Settings of each
   module**):
   - **Days to complete a required course**: 30;
   - **Days before expiry to ask for renewal**: 60;
   - **Days overdue before managers are told**: 14;
   - **Compliance target (%)**: 90.
2. **Training › Course catalogue**: **New course**, with a code, then
   **Publish** it. Publishing is signed. Only published courses can be
   required or imported against.
3. **Training › Training matrix**: **Add a requirement**, choosing the
   **Unit**, **Job role**, course, **Kind** (**Mandatory** or
   **Recommended**) and **Within (days)**.
   - The people it covers are assigned the course within 15 minutes.
   - Add requirements after users, units and job roles are in, or they
     cover nobody.
4. **Training › Training imports**, **Past training records**: training
   done before Trustline.
   - The CSV headings are `employee_number, course_code, completed_on,
     expires_on (optional), reference (optional)`.
   - **Check the file**, then import with your signature. Records are
     marked imported.

---

## 8. Actions

Go to **Incidents › Actions**, then **Settings** (**Action settings**). You
need **Manage actions** for the whole organization.

- **Remind the owner, days before the due date**: 7.
  - Owners hear of their actions from every source (incidents, RCAs,
    risks, committees and standalone actions) in the **Morning summary**,
    under "Actions due": those due within 7 days and those overdue.
  - A newly assigned action is shown in Trustline only, not emailed. Ask
    owners who rarely sign in to keep the morning summary on.
- **Tell the managers, days after the due date**: 14. This also decides
  when an action counts in the weekly summary.
- **Require the effectiveness check for actions of a sentinel event or of a
  risk in the two highest bands**: on. It applies to actions made from then
  on, an investigation of a sentinel event included.
- **Days from completion to the effectiveness check**: 90.

When the check finds an action **not effective**, the person checking
chooses what comes next:

- **reopen** the action;
- add a **follow-up** action;
- or **nothing** more. This choice is only offered when the check was not
  required. The managers of the action's source are then told by email at
  once, so that it does not end unseen.

An action whose check was required (a sentinel event's, or a risk's in
the two highest bands) must be reopened or followed up. Tell the people
who check actions before the first checks fall due, 90 days after the
first completions.

---

## 9. Notifications and email

- **On the server (Trustline):** email is sent only once a mail service is
  configured (`SMTP_HOST`, `MAIL_FROM_ADDRESS` and the related settings).
  Until then, emails are kept in Trustline and never sent. **Settings ›
  Email** says so. What was kept before is not sent later.
- **For the hospital:** **Administration › Settings**, **Email**, is on by
  default. Switching it off stops every email at once. Notifications inside
  Trustline carry on either way.
- **For each person:** **Notifications › Email preferences**.
  - **Immediate emails** and the **Morning summary** (07:00 hospital time)
    can each be switched off, and the email language chosen. The morning
    summary lists the person's actions due within 7 days or overdue, of
    every source, and the effectiveness checks waiting on them.
  - Some emails cannot be switched off by the people others rely on:
    - serious-incident and sentinel alerts, for those who triage. Leaders
      who view incidents for the whole organization also get the sentinel
      alert at once, but can switch it off (2.3);
    - approval steps waiting for their decision, for those named in a step.
  - **Who has switched emails off** (in **Settings**) lists them.
- Emails carry references and counts only, never names or text.

---

## 10. First-week checklist

**Before day 1**
- [ ] Client created, the right plan, **Trial** status with an end date
  (1.2, 1.3).
- [ ] Administrator signed in. A second administrator added as a backup.
- [ ] Structure entered: facilities, departments and units with codes
  (2.1).
- [ ] Job roles added (2.2).
- [ ] Users imported from the staff list (**Import staff**), with
  employee numbers. **Reporter** for all. **Quality
  officer**, **Department manager** and **Approving authority** given
  (2.3).
- [ ] Job-role holders imported (2.4).
- [ ] Triage and closure deadlines agreed (2.5).
- [ ] Mail service configured on the server, and a test email received
  (9).

**Day 1 to 2**
- [ ] Risk categories' tolerances agreed. The matrix is left as it is
  unless the hospital has its own (3).
- [ ] Committee roles made and given. Committees' member and chair roles,
  frequency and quorum set (4).
- [ ] Investigation approvers settled for a small team, with a second
  approver as backup (5). Try it in the practice client: an RCA submitted
  by one person and approved by another.
- [ ] At least two people can sign off a death or sentinel closure, and two
  can sign a risk closure (2.3, 3).
- [ ] The medical director and the CEO hold **View incidents** for the
  whole organization (2.3).
- [ ] Committee chair roles hold **View reports and dashboards** (4).
- [ ] **Report settings**: targets and the reporting baseline entered
  (2.7).
- [ ] Document routes checked. Someone holds **Approving authority** (6).

**Day 3 to 5**
- [ ] Existing documents imported within the window (6).
- [ ] Courses published, matrix requirements added, past records imported
  (7).
- [ ] Action settings confirmed (8).
- [ ] **Reporting without sign-in** switched on if wanted, and QR codes
  printed for the pilot units (2.1, 2.5).
- [ ] In the practice client: an incident reported, triaged, an action
  made from it, and the action completed. A sentinel event closed only
  after its investigation is approved (11.3).

**Training the staff (alongside days 1 to 5)**
- [ ] Each person given the user guide for their role from
  `docs/training-guides/` (Reporter, Department manager, Approving
  authority, Quality officer, Administrator), and the supplements
  (`supplements.md`) to Quality officers, department managers and
  committee chairs.

**End of week 1**
- [ ] **Dashboard** and **Reports** checked with the quality lead.
- [ ] **Who has switched emails off** checked. Approvers and triagers are
  covered.
- [ ] Open questions written down for Trustline. AI left off until the
  hospital decides (1.3, 2.6).

---

## 11. Pilot-readiness checklist

Go through this with the hospital before the pilot is agreed, and again on
the day before go-live. The numbers in brackets point to the sections
above.

### 11.1 What the hospital provides

Ask for these at least a week before set-up starts. Ask for no patient
data: none is needed to set up.

- [ ] **The administrator**: the name and work email of the person who
  runs Trustline for the hospital, and of a backup (1.3, 2.3).
- [ ] **Languages**: which of English, Arabic and French staff use, and
  the hospital's main language. Also its time zone and accreditation
  standard (1.2).
- [ ] **The list of units**: facilities, departments and units, each with
  where it sits, its name in each language used, and a short code (for
  example `ICU`, `WARD-3`). Codes cannot be changed later, and `ALL` is
  reserved (2.1).
- [ ] **The staff list**, as a CSV in the **Import staff** layout (2.3),
  for the pilot units first. Give the hospital the example file from the
  screen.
  - Columns: `name`, `email`, `employee_number`, `unit_code`, `roles`,
    and optionally `job_role`.
  - Roles are written as role codes: `reporter`, `department_manager@ICU`,
    `quality_officer@all`, several joined with `|`.
  - Every person needs an employee number, and no two may share one: the
    later imports match people by it.
  - At most about 100 kB per file (about 400 people), and at most 100
    emailed invitations per import. Split a longer list.
- [ ] **Job roles**: the list (nurse, physician, pharmacist and so on),
  with a code for each (2.2). Also a CSV of who holds which, with the
  headings `employee_number, job_role` (2.4).
- [ ] **Risk matrix choices**: keep the starting 5 × 5 matrix, or the
  hospital's own; the tolerance and appetite of each risk category; who
  sits on the Risk committee and the Governing body (3, 4).
- [ ] **Committees**: for each, its chair and members by name, how often
  it meets, and its quorum (4).
- [ ] **Approvers**:
  - who gives the final approval of documents (**Approving authority**);
  - at least two people who can approve an RCA, who will not write the
    RCAs themselves (5, 6);
  - at least two people who can sign off the closure of a death or a
    sentinel event, and two who can sign a risk closure (2.3, 3);
  - the leaders (medical director, CEO) to be told of sentinel events
    (2.3).
- [ ] **Documents**: the policies to import that were approved before
  Trustline, with their approval dates (6).
- [ ] **Training**: the course list with codes, which job roles in which
  units must take which course, and past training records as a CSV with
  `employee_number, course_code, completed_on` (7).
- [ ] **Regulator reporting**: which sentinel events the hospital must
  report, to whom (the ministry, a patient-safety centre), within what
  time, and who reports them (section 14).
- [ ] **Decisions**: the triage and closure deadlines (2.5); whether staff
  may report without signing in (2.1, 2.5); whether AI is used (1.3, 2.6).
- [ ] **Targets and baseline**: the targets for each measure, and the
  monthly average of incident reports before Trustline, with its source
  (2.7).
- [ ] **What is not in the pilot** (section 13): accepted by the hospital
  in writing.

### 11.2 What Trustline sets up

- [ ] The client created on the plan agreed, in **Trial** with an end date
  (1.1 to 1.3). The plan includes **Actions**.
- [ ] The practice client created and set up the same way (1.4).
- [ ] Add-on modules and limits as agreed (1.3).
- [ ] AI **Not offered** unless the hospital has decided otherwise. The
  medical option only with the signed addendum (1.3).
- [ ] The document import window checked (1.3).
- [ ] The first administrator created, and the link sent to them directly
  (1.3).
- [ ] The mail service configured on the server, and a test email
  received at the hospital (9).
- [ ] With the administrator, steps 2 to 8 done from the hospital's lists,
  in both clients: structure, job roles, users, job-role import, settings,
  report targets and baseline, risks, committees, investigation approvers,
  document routes, training and actions.
- [ ] Staff given the user guides for their roles from
  `docs/training-guides/`.
- [ ] Nothing from the demonstration hospitals copied in (see the start of
  this guide).

### 11.3 Go-live checks

Do each of these in the **practice client** (1.4), with made-up details,
signed in as the people who will do it for real. Records cannot be deleted
and every report counts in the figures, so none of this is done in the
pilot client:

- [ ] **Sign-in**: every administrator, Quality officer, Approving
  authority, department manager and committee chair has signed in once.
- [ ] **Incidents**: a reporter reports one, from a pilot unit. The right
  person sees it, triages it and closes it. If reporting without sign-in
  is on, the QR code of a pilot unit works.
- [ ] **Serious incidents and sentinel events**: a severe incident reaches
  the triagers by email at once. A practice sentinel event cannot be
  closed until its investigation is approved.
- [ ] **Investigation**: a practice RCA of the practice sentinel event is
  opened, submitted by one person and approved by another, with a second
  approver available (5). The report's PDF opens and shows the sentinel
  deadline and the days applied.
- [ ] **Actions**: an action is made, completed and checked. "Not
  effective" on a required check is refused without a reopening or a
  follow-up (8).
- [ ] **Documents**: one document goes through its route to publication.
  The people asked to acknowledge it see it waiting (6).
- [ ] **Risks**: one risk entered, assessed and placed in the right band.
  A **High** one reaches the Risk committee (3).
- [ ] **Committees**: a meeting planned, minutes sent and signed by the
  chair (4). An item names a record under **Records discussed**, and that
  record shows **Discussed at committees** once signed (12).
- [ ] **Duplicate reports**: two reports of the same practice event; the
  second shows under **Possible duplicates**, is marked with **Mark as a
  duplicate…**, and its reporter sees it joined. Reports count the event
  once. Undo it once to see it come back. Then join it again and close the
  incident kept: its reporter is told and reads the closing words (12).
- [ ] **Link to an investigation**: a second incident linked from its own
  page to an investigation under way (12).
- [ ] **Committee pack**: a monthly pack prepared, sent to the chair, and
  signed and issued. Members can open it (4).
- [ ] **Closures**: a death or sentinel closure signed off by the second
  person of 2.3, while the first is away.
- [ ] **Leadership**: the medical director receives the sentinel notice,
  in Trustline and by email (2.3).
- [ ] **Action owners**: the owner of an incident action due within 7 days
  sees it under "Actions due" in the next morning summary (8).
- [ ] **Incident print and export**: an incident printed to PDF from its
  page, and the incident list exported as CSV with a filter applied
  (12).
- [ ] **Training**: a matrix requirement assigns a course to the right
  people. Imported past records appear on their records (7).
- [ ] **Email**: the morning summary arrives at 07:00 hospital time for
  someone with something waiting. **Who has switched emails off** shows
  that approvers and triagers are covered (9).
- [ ] **Languages**: each language used is checked on a few screens,
  Arabic included if used.
- [ ] **Clean start**: the pilot client holds no practice record. Its
  first report is a real one, on go-live day, and its baseline is entered
  (2.7).

---

## 12. Day to day

**Forgotten passwords.** Staff cannot reset their own password: the
sign-in page tells them to ask their administrator for a reset link.
- An administrator opens the person's page in **Users and roles** and
  chooses **Create a new link**, then gives the link to the person. It
  works once, for 72 hours.
- At night, with no administrator on hand, staff can still report through
  **reporting without sign-in** (the QR code or the public link, 2.1 and
  2.5), if it is switched on. Agree this with the hospital before go-live.

**Before a survey.** In **Users and roles**, tab **External reviewers**,
choose **Give access** for each surveyor or auditor, for the days of their
visit.
- They choose a password through a link, and confirm each sign-in with a
  code sent by email.
- They read the audit trail, documents, reports, the risk register,
  training records and incidents, never who reported an incident.
- They do not count as named users.
- Give access a few days before the visit, so that they can sign in once
  to try it.

**Choosing people.** Wherever a screen asks for a person, **Choose a
person** or **Choose people** opens a pop-up. This covers:
- an action's owner;
- an investigation's lead and team;
- meeting attendees, and a training session's list;
- a risk's or a document's owner, a person in a risk or document approval
  step, and a person in the RCA route;
- the triage drawer's **Assigned to**.

In the pop-up:
- filter by **Department** (it includes the units beneath it), **Role**
  (the Trustline role) and **Job** (the job role, for example nurse);
- search by **Name or employee number**;
- page through **People found**, and tick several at once where a screen
  takes several;
- the chosen people show as chips, each with a button to remove them;
- people a screen already has are marked **Already included**;
- in training, **Add everyone found** adds every person the filters found,
  for example a whole department to a session.

It offers only the people the screen may take. A step of the RCA approval
route, for example, offers only people who can read every unit (5).

**Outside surveyors are never assignees or owners.** An external reviewer
only reads. No picker offers them, and Trustline refuses one as an
incident's assignee or as the owner of a risk, a document or an action.

**Duplicate reports.** When several staff report the same event, keep
one incident and join the other reports to it. Nothing is deleted or
merged: each report stays as it was written.

- **Finding them:** when triaging, **Possible duplicates** lists other
  reports from the same unit and category within 48 hours. Check whether
  they describe the same event.
- **Marking:** on the report to join, **Mark as a duplicate…**:
  - choose **The incident to keep** from the list, or find it by its
    reference;
  - say **Why it is the same event** (kept with both reports and in the
    audit trail; the reporter does not see it; no names);
  - confirm with **Mark as a duplicate**.

  The report is then closed with the status **Duplicate**. It has no
  deadlines, and takes no new actions or comments by follow-up code.
- **Who:** marking needs **Triage and assign incidents** over both reports.
  Undoing (**Undo: separate … again**, or **Undo: handle this report on its
  own again** on the duplicate) needs it over either. Undoing is possible
  until the incident kept is closed, not after.
- **The more serious report is kept.** A report cannot be joined to one
  that is less severe on any of harm level, sentinel event, or the need for
  a second signature. Join the lesser to the severe one, or raise the other
  at triage first.
  - Joining a report that needed a second signature makes the incident kept
    need one too.
  - The incident kept cannot then be triaged below the reports joined to
    it.
- **A late report** can be joined to an incident already closed. Its
  reporter reads the closing words at once. It cannot be separated again
  afterwards.
- **Also refused:** a report with open actions or an investigation, and
  one that others are already joined to.
- **Investigations:** a duplicate opens no investigation and joins none.
  The event's investigation belongs to the incident kept: open or link it
  there.
- **The incident kept's own timeline** records each join ("Report …
  joined as a duplicate") and each separation ("Report … separated
  again"), for those handling it. Its PDF lists them under **Also reported
  as**.
- **Reporters:**
  - A named reporter is told in Trustline. They see their report "Joined to
    the report of the same event" with its reference, and follow where that
    report stands.
  - Someone following an anonymous report with its code sees that it was
    joined to another report of the same event, and where it stands, but no
    reference.
  - Nobody sees who else reported it.
- **Closing words:** when the incident kept is closed, the reporters of the
  joined reports also read its closing words. The closure screen reminds
  the handler ("Reporters of reports joined to this one will also read
  these closing words"), so write them for every reporter.
- **Reporters are told when the event closes or reopens:** each named
  reporter of a joined report gets a notice in Trustline ("The event you
  reported as … has been closed", or "… reopened"), as the kept incident's
  own reporter does.
- **The incident kept** lists them under **Also reported as**.
- **Figures** count each event once. **Reports** shows the duplicates apart
  ("Reports marked as duplicates: …"; "Duplicate reports, not counted:
  …"), and so do the committee packs.
  - For "Triaged on time", marking a report as a duplicate counts as its
    triage. Mark duplicates within the triage deadline, as you would triage
    them.
  - A report already late when marked stays late.

**Linking an incident to an investigation under way.** On the incident's
page, **Link to an investigation** lists the investigations under way that
you manage, sentinel events first. Search by **Reference or title**, or
filter by unit.
- An incident joins one investigation at most: one already in an
  investigation under way cannot be linked to another.
- Linking a sentinel event can bring the investigation's deadline forward,
  never push it back.
- **Remove from this investigation** takes it off again. It is refused for
  the last incident of an investigation, and for a sentinel event no other
  investigation covers.

**Records discussed at committees.** On a minute item, **Records
discussed** names the incidents, investigations and risks it was about,
up to 10, found by their reference.
- Once the minutes are signed, each of those records shows **Discussed at
  committees** on its own page, with the meeting and the item.
- A record you cannot open shows by its reference only, marked **You
  cannot open this record**. It stays on the item when you save: only
  someone who can open it can take it off.
- Name records instead of typing patients' or staff names in the minutes
  (4).

**Incident records and lists.** For a regulator, a legal hold, a surveyor
or a committee:

- **Print** on an incident's page gives it as a PDF, in the reader's
  language. It holds the header, the description, the timeline, comments,
  actions, the investigation and linked risks.
- Each reader gets what they may see: a reporter gets no internal comments,
  and nobody sees who reported unless allowed.
- **Export CSV** on the incident list gives the incidents as filtered (for
  example "this quarter's falls"), at most 10,000 rows, with reference,
  category, where, dates, harm, sentinel and status.
- Both are recorded in the audit trail.
- Neither holds patient identifiers, which Trustline does not record
  (13).

**The audit trail check.** **Administration › Audit trail**, panel **Is
the trail whole?**, shows the result of the daily check of the trail's
seals.
- Each week, administrators are emailed the trail's latest seal. Ask them
  to keep those emails.
- If the panel ever says the trail no longer matches its seals, contact
  Trustline at once.
- To see who did what on one record, search the audit trail by its
  reference: an incident, document, investigation (INV-), risk (RSK-),
  action (ACT-) or committee meeting (CMT-).

---

## 13. What is not in the pilot

Agree this list with the hospital before go-live, in writing. These are
not part of the pilot:

- **Regulator reporting**: nothing tracks notifying the ministry or a
  patient-safety centre of a sentinel event. The hospital does this as it
  does today, with Trustline's records as evidence (section 14).
- **Patient identifiers and people involved**: incidents hold no patient
  record number and do not say who was affected (patient, staff or
  visitor). Staff injuries cannot be counted apart from patient harm.
- **Medication details and the NCC MERP harm index**: harm uses
  Trustline's own harm levels.
- **File attachments**: no photos or files on incidents, actions or
  investigations. Evidence on an action is a note and a reference to
  where it is kept.
- **Single sign-on (SSO)** and a **"Report" button inside other hospital
  systems**: staff sign in with their email and password.
- **A second sign-in factor (MFA)** for staff. External reviewers do
  confirm each sign-in with an emailed code.
- **Editing incident categories**: the ten categories are fixed for the
  pilot, one list agreed with both pilot hospitals. Category management
  comes later.
- **Report builder and scheduled reports**: the reports are those under
  **Reports**, with CSV and the signed committee packs.
- **Safety alerts and "good catch" recognition**: planned for Phase 1,
  after the pilot starts.

---

## 14. Reporting a sentinel event to the regulator

During the pilot, the hospital reports to its regulator (the ministry of
health or a patient-safety centre) outside Trustline, on the regulator's
own form or portal, as it does today. Trustline supplies the evidence and
keeps a note that it was done.

**Before go-live,** agree with the hospital (11.1):
- which events it must report, and within what time;
- who reports them (usually the Quality officer);
- who stands in when that person is away.

**When a sentinel event is flagged:**

1. **Report it to the regulator** within the regulator's time, on its form.
   - Take the facts from the incident's page.
   - Patient details come from the hospital's own patient records:
     Trustline holds none (13).
2. **Attach the evidence** the regulator asks for:
   - **Print** on the incident's page: the incident as a PDF, with its
     timeline, actions and, once it exists, the investigation. Print it
     in the language the regulator reads.
   - Later, the signed RCA report: **Download the report (PDF)** on the
     investigation, once approved. Its first page shows the sentinel
     deadline and the days applied.
   - If the regulator asks who did what and when: in **Audit trail**,
     search by the incident's or the investigation's reference, then
     **Download CSV**. Printing and exporting are themselves recorded
     there.
3. **Record it in Trustline**: on the incident's page, under **Comments**,
   add a comment with **Who can read it** set to **Internal** (staff
   handling the incident only, not the reporter). For example:

   > Reported to the Ministry of Health on 3 December 2026 by the Quality
   > officer. Regulator's reference: MOH-2026-1234. Incident PDF and
   > timeline sent.

   - Add another internal comment for each later exchange: the
     regulator's questions, the RCA sent, the case closed by the
     regulator.
   - Comments cannot be changed or removed. Write no patient names or
     record numbers in them, only the regulator's reference.
4. **Before closing the incident**, check that the internal comments show
   it was reported and that the RCA was sent, if the regulator asked for
   it. The closure summary can say so in one line ("Reported to the
   regulator; RCA sent on …").

**What Trustline records meanwhile:**
- the incident, its sentinel flag and its deadlines;
- the investigation and its signed report;
- the internal comments noting the regulator's reference and each
  exchange;
- each print of the incident, each export, and every change, in the audit
  trail.

It does not track the regulator's own deadlines or remind anyone of them.
Put the regulator's due date in the internal comment, and in the
hospital's own diary.
