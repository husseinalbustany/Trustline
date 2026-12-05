# Setting up the company's own client (information security, PCI DSS)

For whoever sets Trustline up for the company, and for its security
officer afterwards: a fintech under PCI DSS, working in English, with under
100 staff. Sections 1 to 4 are the setting up; sections 5 to 13 are what
the security officer loads and keeps; section 14 is the rule for all staff;
section 15 is a checklist before going live, section 16 is what stays
outside Trustline, and section 17 is a checklist for the first month. It follows
`docs/pilot-setup-guide.md`, which explains every screen in detail; this
guide says only what is different for the information-security profile and
what to choose. Where a step says "as in the pilot guide", the section
number is given.

The decisions behind it are in `docs/deployments/pci-company.md` (hosting)
and `docs/specs/industry-profiles.md` (the profile). The lists it loads come
from `docs/specs/pci-dss-profile-research.md`, section 2. That research is a
recommendation for the company's security and compliance leads to adapt, and
is not a substitute for the company's Qualified Security Assessor (QSA).

**The one rule everyone must know: no card numbers in Trustline.** Section
14 has the wording for staff.

## What you get from the profile, and what you still enter

Choosing the profile **Information security (PCI DSS)** when the client is
created gives it, without any further step:

- severities named **No impact, Low, Medium, High, Critical**, with their
  help texts;
- **Major incident** in place of the hospitals' sentinel event;
- the role **Information security officer** in place of Quality officer
  (the same permissions);
- 16 incident categories, from "Suspected or confirmed account data
  compromise" to "Other";
- deadlines for triage and closure by severity (section 4);
- the risk matrix with likelihood and impact worded for security, six
  impact domains and ten risk categories;
- 30 days for the investigation of a major incident (it can be set up to
  90);
- the warning **Never enter card numbers or other cardholder data** on the
  report and comment forms, and the check behind it.

Not loaded automatically, and chosen by you (sections 5 to 7):

- the starter **risks** (17), **documents** (25 and 8 playbooks) and
  **courses** (9). They are listed on **Administration › Starter content**,
  for whoever manages risks, documents or training for the whole
  organization. Tick the ones you want and add them: each is added once.
  - A risk arrives as a **proposal**, not rated, in your name: write why it
    could happen here and what it would lead to, name its owner, rate it,
    then take it onto the register.
  - A document arrives as a **draft** in your name, with its review period
    and a short outline: write the text, set who must read it, and send it
    for approval.
  - A course arrives as a **draft** in the catalogue: add its content,
    publish it, then require it in the training matrix.

Also there for you to fill in, and described below:

| What | Where | Section |
|---|---|---|
| The register of third-party providers | **Risks › Third-party providers** | 9 |
| Recurring control checks, each signed off by a second person | **Risks › Compliance calendar** | 8 |
| The log of who outside the company was told about an incident, and by when | On each incident, **External notifications** | 10 |
| Your records arranged by PCI DSS requirement, for the assessor | **Reports**, then **PCI DSS evidence** | 13 |

Built, but **without a screen yet** (sections 11 and 12): evidence file
attachments, and the inventory of in-scope systems, keys and certificates.
Until their screens arrive, keep files and the inventory where they are
kept today, and write in Trustline where that is.

## 1. Create the client (admin portal)

As in the pilot guide, section 1, with these choices on **Add client**:

| Field | Choose |
|---|---|
| **Industry profile** | **Information security (PCI DSS)**. It can be changed only until the client has its first incident, so check it before saving. |
| **Accreditation standard** | **PCI DSS v4.0.1** (or leave it empty; it is for information only). |
| **Languages** | English only, and English as the default. |
| **Time zone** | The company's. Every deadline follows it; check **Time there now**. |
| **Sign-in method** | **Email and password**, unless single sign-on is ready. |
| **Plan** | One with Incidents, Investigations, Actions, Policies and procedures, Risks, Training, **Third-party providers**, **Compliance calendar** and **Inventory**. Check the client's **Subscription** panel afterwards: a part that is not in the plan does not appear in the menu. |

Then create the first administrator on the client's page and send them the
one-time link yourself (it works once, for 72 hours).

The medical-decision AI option does not exist for this profile. The other
AI features are offered or not as for any client (pilot guide, 1.3); for a
company under PCI DSS, leave AI **Not offered** until the security officer
has decided on it.

A practice client is worth having here too (pilot guide, 1.4): the same
profile and settings, named so nobody can mistake it, for trying things and
for training new staff.

## 2. Units

Go to **Administration › Organization** (pilot guide, 2.1). For a company
of this size, one facility with a department per team is enough:

| Type | Name | Code (cannot change later) |
|---|---|---|
| Facility | The company | for example `HQ` |
| Department | Engineering | `HQ-ENG` |
| Department | Operations and IT | `HQ-OPS` |
| Department | Security and Compliance | `HQ-SEC` |
| Department | Customer Support | `HQ-SUP` |
| Department | People and Finance (HR, procurement, finance) | `HQ-PF` |
| Department | Commercial (account managers) | `HQ-COM` |

Use the company's real teams; these are examples. Go no deeper than
departments unless a team has its own manager who should see only its own
incidents and risks. Incidents, risks, documents and people all hang on
these, so settle them before importing staff.

## 3. Roles and people

### 3.1 The built-in roles, and who holds them

| Role | Give it to | Where |
|---|---|---|
| **Administrator** | Whoever runs Trustline day to day (one or two people in IT or compliance) | Whole organization |
| **Information security officer** | The CISO or security officer, and the PCI compliance manager | Whole organization |
| **Department manager** | Each head of department | Their own department |
| **Approving authority** | The executive sponsor (CEO or COO) | Whole organization |
| **Reporter** | Everyone | Their own unit |

What matters most:

- **Two people must hold Information security officer** for the whole
  organization. Closing a Critical incident or a major incident needs a
  second signature from someone other than whoever asked for the closure,
  and among the built-in roles only this one can give it. With one holder,
  the first major incident can never be closed.
- **Give Approving authority to someone before any document is sent for
  review.** The starting approval route for documents ends with it.
- **Give Reporter to everyone**, then add what each person needs on top.

### 3.2 Roles to create

Go to **Administration › Users and roles**, **Add role**. These are
suggestions; the permissions are named as on the screen.

| Role to create | For | Permissions |
|---|---|---|
| **Leadership** | The executive sponsor and the other executives | **View incidents**, **View reports and dashboards**. Given for the whole organization, it lets them read every incident (never who reported it) and tells them of each major incident at once. The built-in Approving authority cannot see incidents on its own. |
| **Security operations** | The on-call responders who triage alerts | **View incidents**, **Triage and assign incidents**, and the investigation permissions the security officer wants them to have. |
| **Risk and compliance** | The risk and compliance manager, if not the same person as the PCI compliance manager | **Manage risks**, **View reports and dashboards**. |
| **Training administrator** | HR, who assign courses to new starters | **View the training records and compliance of people**, **Manage training**. |
| **Internal reviewer** | Whoever does the quarterly PCI operational reviews, and must be independent of the work reviewed | Read-only: the **View** permissions for incidents, documents, risks, training and reports. |

The QSA is not a normal user. For the annual assessment, give them
**External reviewer access** (its own tab in **Users and roles**): read-only,
for a set number of days, and every page they open is recorded. Section 13
says what they can and cannot see.

### 3.3 Job roles

Go to **Administration › Settings**, tab **Job roles** (pilot guide, 2.2).
Training requirements are set by unit and job role, so add these first. A
short list is enough:

`developer`, `qa`, `devops`, `it_operations`, `security`, `support_agent`,
`account_manager`, `people_manager`, `hr`, `procurement`, `executive`.

### 3.4 Import the staff (about 100 people)

Use **Import staff** on **Users and roles**, exactly as in the pilot guide,
2.3. In short:

1. Save the staff list as a CSV (UTF-8, commas or semicolons). One file is
   enough: the limit is about 400 people.
2. First line, in lower case, in any order: `name`, `email`,
   `employee_number`, `unit_code`, `roles`, and optionally `job_role`.
3. Every person needs an **employee number**, and no two people may share
   one. If the company has none, make them up now (`E001`, `E002`, …) and
   keep the list: the job-role and training imports match people by it.
4. Roles are written by code: `reporter` for the person's own unit;
   `department_manager@HQ-ENG` for a department; `quality_officer@all` for
   the whole organization; several separated by `|`.
   - The security officer's role keeps the code `quality_officer`; only its
     name on screen is different.
   - Roles you created are written by the code you gave them.
5. **Check the file**. Nothing is written until every row is ready.
6. **Email each person a link to set their password** works for at most
   100 people per import. With more than 100 rows, split the file in two.
7. **Import the file**: every row is added, or none.

Example rows:

```
name,email,employee_number,unit_code,roles,job_role
Example Person,example.person@company.example,E014,HQ-ENG,reporter,developer
Example Manager,example.manager@company.example,E002,HQ-ENG,reporter|department_manager@HQ-ENG,people_manager
Example Officer,example.officer@company.example,E003,HQ-SEC,reporter|quality_officer@all,security
```

Mail must be configured on the server for the links to be sent
(**Administration › Settings**, **Email** says whether it is). Until then,
leave the box unticked and give each person their link from their page.

## 4. Settings to check

**Administration › Settings**, tab **General**:

- **Deadlines for triage and closure.** The profile starts with:

  | Severity | Time to triage | Time to close |
  |---|---|---|
  | No impact | 72 hours | 30 days |
  | Low | 72 hours | 60 days |
  | Medium | 24 hours | 30 days |
  | High | 4 hours | 30 days |
  | Critical | 1 hour | 30 days |

  Hours and days are calendar time: nights and weekends count. A major
  incident follows the Critical row. The 30 days for Critical is a
  placeholder: in practice the record is closed once the forensic report is
  in, so set the number the security officer agrees to.
- **Reporting without sign-in.** Leave it off unless contractors without an
  account must report. Staff who sign in can already report anonymously,
  which suits reports of policy violations.
- **Email.** On by default.

**Administration › Settings**, tab **External notifications:** the list of
who must be told when card data may have been compromised, and within how
many hours. Section 10 explains it; check it before the first incident.

**Investigation settings** (linked from **Administration › Settings**): the investigation of a major
incident is due 30 days from the report. Change it only if the company's
contracts with its bank customers say otherwise (up to 90).

**Administration › Settings**, tab **Incident categories:** the 16
categories can be renamed, reordered or switched off. Switch off the ones
that do not apply (for example "Loyalty fraud or account takeover" if the
company runs no loyalty programme) and leave the rest.

**Risks › Settings:** set who sits on the **Risk committee** and the
**Governing body** (pilot guide, section 3), and the appetite and tolerance
of each of the ten categories. Until the committees have a role, their
notices go to whoever manages risks for the whole organization.

## 5. Documents to load first

There are 25 starter documents and 8 incident-response playbooks. Do not
create all 33 at once: an empty draft with an owner and no text helps
nobody. Start with the ones every member of staff must read, and the ones
the assessor asks for first.

**First week** (write or import, approve, publish):

| # | Document | Owner | Who must acknowledge | Review |
|---|---|---|---|---|
| 1 | Information Security Policy | Security officer | All staff | 12 months |
| 4 | Acceptable Use of End-User Technologies | Security officer, with IT operations | All staff | 12 months |
| 18 | Security Incident Response Plan | Security officer | Incident response team, managers, on-call engineers | 12 months, and after each time it is used |
| 9 | Account Data Protection, Retention and Disposal Policy | Security officer | Staff who handle account data, developers, support | 12 months |
| 14 | Access Control and Identity Management Policy | Security officer, with IT operations | IT operations, managers, developers | 12 months |

**First month:** the PCI DSS Compliance Programme Charter (2), Roles and
Responsibilities (3), the Scope Management Procedure (6, reviewed every **6
months**), the playbooks 18a and 18b (suspected account data compromise;
card data found outside the cardholder data environment), and the
Third-Party Service Provider Management Procedure (20).

**Then** the rest of the list, owner by owner.

How:

- **Documents the company already has, approved:** use **Import register**
  and **Import documents** (pilot guide, section 6). The import window is
  90 days from the first day of the module; ask Trustline to extend it if
  needed.
- **Documents from the starter list:** tick them on **Administration ›
  Starter content** and add them. Each arrives as a draft in your name,
  with its number, its review period, its PCI DSS references and a short
  outline. Write the text, change the owner if it is not you, set
  **Acknowledgement required** and the audience for the ones staff must
  acknowledge, and send it for approval. A document already added is no
  longer offered, so nothing is added twice.
- **Documents not on the list:** **New document**, type **Policy** or
  **Procedure** (file standards, plans and playbooks as procedures),
  category **Information management** or the nearest one. To have it
  appear in the PCI DSS evidence view (section 13), add a line such as
  `PCI DSS 12.1.2` to its **References**.
- **Approval:** the starting route is review by the Information security
  officer, then approval by the Approving authority. The person who wrote a
  document should not be the one who reviews it: this is one more reason to
  have two security officers.

PCI DSS expects the security policy to be reviewed every 12 months and the
scope procedure every 6. Trustline's reminders follow the review period you
enter, so enter those numbers and not the document type's default.

**Ask staff to acknowledge the Information Security Policy again every
year.** PCI DSS 12.6.3 expects staff to acknowledge the policy at least once
every 12 months. On the document's form, under **More**, the field **Ask
staff to acknowledge again every (months)** does this without a new version:
with 12, everyone the policy applies to is asked again twelve months after
the version took effect, then every twelve months, with the usual reminders.
Each round is kept: the version's acknowledgement page lists the earlier
rounds, and a person's record shows what they did in each. The starter
Information Security Policy and Acceptable Use policy arrive with 12 already
set and acknowledgement required; check both when you publish them. The
setting only acts on a version published with **acknowledgement required**.

## 6. Risks to load first

Go to **Administration › Starter content** and tick the starter risks that
are true of the company. Each arrives in **Risks › Risk register** as a
**proposal** in your name, with its title, category, usual controls and
PCI DSS references, and no rating: the list never rates a risk for you.
Open each one, write the company's own cause and consequence, name its
owner, rate it, and take it onto the register. A proposal is taken onto
the register by a risk manager **other than the person who added it**, so
the second security officer accepts the ones the first one loaded.

A sensible first ten, one or two per category:

1. Card numbers stored outside the cardholder data environment (logs,
   tickets, exports)
2. Scope drift: a new data flow or system added without a scope review
3. Compromise of a privileged credential
4. API keys or secrets leaked in code repositories
5. Exploitable vulnerability in the platform or the payment interface
6. Misconfigured cloud storage exposing data
7. A service provider is breached or loses its PCI DSS compliance
8. Successful phishing of staff with access to the cardholder data
   environment
9. Security logging or monitoring fails without anyone noticing
10. A card-brand or customer notification deadline is missed

For each: an owner (a named person, not a team), the three ratings
(inherent, current, target), a treatment, and at least one action with an
owner and a due date where the current rating is above tolerance. The
dashboard counts risks above tolerance with no open action, so a register
entered without actions starts red; that is the point.

The targeted risk analyses PCI DSS asks for (one per requirement whose
frequency the company sets itself) are not a separate form yet. Until they
are, keep them as documents, and put their yearly review on the compliance
calendar (section 8, "Targeted risk analyses reviewed").

## 7. Courses to load first

Go to **Administration › Starter content**. Nine starter courses are
listed; begin with three. Each arrives in **Training › Course catalogue**
as a **draft**: add its content, publish it, and then make it required in
**Training › Training matrix** so that compliance figures mean something.
Until a course is published, only those who manage training see it.

| Course | Required of | Due | Renewal |
|---|---|---|---|
| Security awareness | Everyone (whole organization) | 30 days from joining | 12 months |
| PCI DSS for in-scope staff | Job roles with access to the cardholder data environment: `it_operations`, `developer`, `devops`, `security`, `support_agent` | Before access is given | 12 months |
| Secure coding and software security | `developer`, `qa`, `devops` | 30 days from joining the role | 12 months |

Then: Phishing and social engineering (everyone), Incident response roles
and tabletop exercise (as a classroom session with signed attendance, for
the response team), Account data handling for customer support, Manager
responsibilities, Vendor due diligence (24 months), and Privacy and
personal data breach.

- A requirement set in the matrix assigns the course to everyone it covers
  overnight, and to each new starter after they are added. Nothing needs
  assigning by hand.
- Import **who holds which job role** first (pilot guide, 2.4), or the
  requirements by job role reach nobody.
- Training already done this year can be imported with its dates
  (**Training › Training imports**), so that nobody repeats a course for
  the sake of the system.

## 8. The compliance calendar: checks that recur, signed by a second person

PCI DSS asks for certain things to be done on a fixed cycle and to be shown
to have been done: the quarterly review that security tasks are carried out
as the policies say, the scope confirmed every six months, the
incident-response plan tested every year. The assessor asks for the dates,
who did it, and who checked it. **Risks › Compliance calendar** keeps
exactly that.

A **control check** has a title, the PCI DSS requirements it is evidence
for, how often it recurs, the day it is next due, and two named people:

- the **performer**, who does the check and records the result;
- the **reviewer**, who looks at the result and signs it with their
  password.

Choose these two people with care, because PCI DSS asks for two different
things and Trustline can enforce only part of them:

- **12.4.2: the check is done by someone other than the people who do the
  task.** A quarterly review of whether logs are reviewed daily must not be
  performed by the person who reviews the logs. So the **performer** is
  someone independent of the team that owns the task: the internal
  reviewer of section 3.2, or a colleague from another team. **Trustline
  does not know who owns each task, so it cannot check this for you.** It
  is yours to get right, and the assessor will ask.
- **12.4.2.1: the result is signed off by the people responsible for the
  PCI DSS compliance programme.** So the **reviewer** is the PCI compliance
  manager or the security officer. Trustline requires it: the reviewer
  must be someone who keeps the compliance calendar for the whole
  organization (the Information security officer or the Administrator
  role), and anyone else is refused.

What Trustline does enforce in every case: the reviewer is never the
performer, and whoever recorded a result can never sign it, even if the
names on the check were changed in between. A signed result can never be
changed. That is why the calendar is worth more than a spreadsheet, but it
is not on its own the independence the standard asks for: the choice of
performer is.

To set it up: **New control check**, then **Start from a suggested check**.
The suggestions include:

| Check | Requirement | Every |
|---|---|---|
| Quarterly review that security tasks are performed per policy | 12.4.2, 12.4.2.1 | 3 months |
| PCI DSS scope confirmation | 12.5.2, 12.5.2.1 | 6 months |
| Incident-response plan test (tabletop exercise) | 12.10.2 | 12 months |
| Incident-response plan review and update | 12.10.2 | 12 months |
| Targeted risk analyses reviewed | 12.3.1 | 12 months |
| Cipher suites and protocols inventory reviewed | 12.3.3 | 12 months |
| Hardware and software technologies reviewed (end of life) | 12.3.4 | 12 months |
| Information security policy reviewed | 12.1.2 | 12 months |
| Internal and external vulnerability scans confirmed | 11.3.1, 11.3.2 | 3 months |
| User accounts and access privileges reviewed | 7.2.4 | 6 months |

**Split the quarterly review into five checks.** The first suggestion
covers five different tasks under one result, and an assessor wants a
result for each. Do not use it as it is. Add five checks, each every 3
months and each with the requirement `12.4.2` (add `12.4.2.1` as well),
each with a performer who does not do that task:

1. Daily log reviews are being done
2. Configuration reviews of network security controls are being done
3. Configuration standards are applied to new systems
4. Security alerts are being responded to
5. Change-management processes are being followed

**What the calendar cannot express:**

- **Anything more often than monthly.** The shortest frequency is one
  month. Weekly and daily activities (the weekly check for changes to
  payment pages, 11.6.1; daily log review, 10.4.1) stay in the tools that
  do them; the quarterly checks above are how you show they happen.
- **A check "upon significant change".** The scope must also be confirmed
  after a significant change (12.5.2), and the calendar runs on time only.
  Record such a review as the next occurrence's result if it is close, or
  note it in the scope document, until an extra occurrence can be added.
- **Files.** A result points to where the evidence is kept; it cannot hold
  the file yet (section 11).
- **A fix for what was not done.** 12.4.2.1 also asks for the remediation
  of any task found not being performed. Trustline does not yet insist on
  it: when a result is "not done" or "done with issues", write what will be
  done in the note and **create an action** (in **Actions**) with an owner
  and a due date, before the reviewer signs.

For each check, choose the performer, the reviewer and the first due day.
Then, each cycle:

1. The performer is reminded 14 days before the due day. They open the
   check and **Record the result**: done, done with issues, or not done;
   what was found; and **where the evidence is kept** (a ticket number or
   a folder, never the evidence itself, and never card numbers).
2. The reviewer is told, opens it, and chooses **Review and sign**.
3. Once signed it cannot be changed, and the next occurrence is set
   automatically. It is counted from the due day, not from the day of
   signing, so a late review does not move the calendar.

If a check is not performed by its due day, the performer and whoever
manages the calendar are told the next day. These reminders appear in
Trustline's notifications; they are not emailed yet.

The performer and the reviewer need no special role: they see their own
checks under **Compliance calendar**. Only whoever keeps the calendar (the
Administrator and the Information security officer) sees all of them. A
check that no longer applies is **ended** with a reason, never deleted.

## 9. The provider register

PCI DSS 12.8 asks for a list of every outside company that handles account
data for you or could affect its security: the hosting provider, the
payment processor, the managed security service, the call centre. For each
one the assessor asks four things, and **Risks › Third-party providers**
holds all four:

1. **A written agreement** in which the provider accepts its
   responsibility: whether there is one, the day it was signed, and the
   contract's reference.
2. **Due diligence** before you engaged them: the day it was completed and
   a note.
3. **Their compliance, checked at least once a year:** whether they have
   an Attestation of Compliance (AOC), its date, and the day it lapses.
   An AOC has no expiry date printed on it: by the card brands' convention
   it is good for 12 months from its date, so Trustline proposes that day
   and you can change it. Each year,
   **Record a review** with its outcome (compliant, not compliant, or no
   evidence) and the new AOC's dates.
4. **The responsibility matrix:** for each of the twelve PCI DSS
   requirements, whether the provider meets it, you do, both do, or it
   does not apply.

**Add a provider** with its name, what it does for you, whether it
*handles* account data or *could affect* its security, and an **owner**: a
named member of staff who looks after the relationship. A provider still
being assessed is **onboarding**; make it **active** once due diligence is
done.

Reminders go to the owner and to whoever keeps the register: 30 days
before an AOC's 12 months run out and on the day they do, and 30 days before the yearly
review is due and the day after it was. A lapsed AOC is the most common
finding in this area, which is why the "expired" and "overdue" ones are
emailed at once.

Only the Administrator and the Information security officer keep the
register. A provider's owner can open their own provider.

## 10. External notifications on an incident

When card data may have been compromised, clocks start outside the
company: the acquirer, the card brands, the bank customers under their
contracts, and sometimes a data protection authority. The assessor asks
who was told, when, how, and with which reference. Each incident has an
**External notifications** panel for this.

How it works:

- **The clock.** Each incident has one **Suspected at** time: the moment
  there was enough evidence to suspect a compromise. It starts as the time
  the incident was reported; change it if the suspicion came earlier or
  later. Every deadline is counted from it.
- **Suggested entries.** When an incident first becomes **Critical** or is
  marked a **major incident**, the log starts with your default list.
  Until you set your own, it is:

  | Who | Within |
  |---|---|
  | Acquirer | 4 hours (it must be told immediately: an outer limit, not a target) |
  | Visa | 72 hours |
  | Mastercard | 24 hours |
  | American Express | 72 hours |
  | Data protection authority | 72 hours |

  The acquirer must be told **immediately**: 4 hours is the latest the
  log will wait before calling it overdue, not a target. In practice the
  acquirer is phoned as soon as the suspicion is formed.

  These are starting figures from our research, not legal advice. **Set
  your own list** in **Administration › Settings**, tab **External
  notifications**, from your acquirer agreement and the brands' current
  rules, and remove the brands you do not deal with.
- **Bank customers** are added on the incident itself (**Add a
  notification**), each with the deadline its contract gives.
- **For each entry**, either **Record as sent** (when, by email, portal,
  phone or letter, and the reference they gave you) or mark it **Not
  required** with the reason. A suggestion that does not apply is not
  deleted; it is marked not required, so the decision is on record.
- **Overdue.** An entry still waiting when its time has passed is emailed
  at once to whoever the incident is assigned to and to the security
  officers.

Whoever may triage the incident keeps the log; whoever handles the
incident can read it. The person who reported it does not see it. The log
is printed in the incident's PDF.

Write only who, when and the reference. The notification itself, and
anything with card data in it, stays in the channel it was sent through.

## 11. Evidence files

Trustline can now keep files against a record: the screenshot of an alert,
a provider's letter, a log extract, the signed minutes. **The screens for
this are not built yet**, so today nobody can attach a file from the web
app. This is how it will work, so that you can plan for it:

- Files go on incidents, actions (including the proof given when an action
  is completed), investigations, documents (supporting papers, not the
  document's own text), risk reviews and provider reviews.
- PDF, PNG, JPEG, Word, Excel, PowerPoint, and plain text, CSV or log
  files, up to 20 MB each and 20 per record. Anything else is refused.
- Whoever can see the record in full can see its files; nobody sees more
  through a file than they could before.
- A file is never changed. A wrong file can be removed, with a reason,
  only while its record is still open; after that it stays.
- **The card-number rule applies to files too.** A text, CSV or log file
  that contains what looks like a full card number is refused, and so is a
  file name that does. PDFs, images and Office files **cannot be checked**,
  so the rule is yours to keep: never attach a screenshot, export or
  report that shows card numbers.

Until the screens arrive, keep evidence where you keep it today and write
its location in Trustline: the **Where the evidence is kept** line of a
control check, the evidence reference of an action, the contract reference
of a provider.

## 12. The inventory of in-scope systems, keys and certificates

PCI DSS asks for a current list of the system components in scope (12.5.1)
and of the keys and certificates that protect account data (4.2.1.1,
12.3.3). Trustline now has both registers, **but no screen for them yet**:
they can be filled only through the API. Keep your current inventory until
the screen arrives; when it does, this is what you will enter:

- **System components:** a name, what it is for, its kind (server,
  database, network device, application, cloud service, workstation,
  payment terminal), where it is, an owner, and its **scope**: in the
  cardholder data environment, connected to it, security-impacting, or out
  of scope (kept, so that the reason is on record).
- **Keys and certificates:** a name and purpose, the algorithm and strength
  (for example `RSA-2048`), the issuer of a certificate, the system it
  serves, an owner, and an **end date**: the certificate's expiry, or the
  end of the key's crypto-period. The owner is reminded 30 days before
  that date and on it.
- **Never the key itself.** No key material, private key or certificate
  file is ever entered: only what identifies it.
- Nothing is deleted: a component, key or certificate is retired with a
  reason and stays as history.

Two suggested checks on the compliance calendar (section 8) cover the
yearly review of these lists.

## 13. The PCI DSS evidence view, and what the assessor sees

**Reports**, then **PCI DSS evidence** (the link is at the top of the
Reports page). It lists PCI DSS requirements 1 to 12 with their numbered
parts, and under each one your records that name it:

- a **document**, **course** or **risk** whose **References** hold a line
  such as `PCI DSS 12.10.7` (everything from the starter content already
  does);
- a **control check**, by the requirements entered on it;
- a **provider**, by each line of its responsibility matrix, with who is
  responsible.

Each record shows its reference (a link to it), its title and its state: a
draft is shown as a draft. The view is a way of finding your evidence. It
does **not** say a requirement is met; that is the assessor's judgement.
Use **Show only requirements with records** to see what you have, and
untick it to see the requirements with nothing under them yet.

Nothing can be changed from this page, and nobody is shown a record there
that they could not open elsewhere. If you do not read one kind of record
for the whole organization, the page says which kinds are left out.

### The assessor's account

Give the QSA **External reviewer access** (section 3.2) for the days of the
assessment. With it they can read, and only read:

| They see | They do not see |
|---|---|
| Every incident and investigation | **Who reported an incident**, ever |
| Every document, drafts included | Risks still **proposed** or rejected (only risks on the register, open or closed) |
| The risk register | Courses not yet **published** |
| Training records and the published courses | Settings, users' roles, anything they could change |
| The provider register and the compliance calendar | |
| Reports, the PCI DSS evidence view, and the audit trail | |

So before the assessment: take the proposed risks onto the register (or
reject them), and publish the courses, or the assessor will not find them
under their requirements.

Their access starts and ends on the days you set, and can be ended early.
They sign in with a code sent to their email as well as a password. **Every
page they open is recorded**: afterwards, **Administration › Audit trail**
shows what was examined, which is itself useful when the report arrives.

## 14. The card-number rule, for staff

Send this, or your own version of it, to everyone before they first sign
in. It is also the answer to "why did Trustline refuse my report?".

> **Never type a card number into Trustline.** Not in an incident report,
> a comment, an action, or anywhere else. The same goes for expiry dates,
> security codes and any other cardholder data.
>
> Trustline is where we record what happened and what we did about it. It
> is outside our cardholder data environment and must stay that way.
>
> - If you found a card number somewhere it should not be (an email, a
>   ticket, a log, a spreadsheet), **report where you found it, not the
>   number**: "a customer's full card number in ticket 4521", never the
>   digits.
> - If you need to point to a card, use the last four digits at most, or
>   better the customer or ticket reference.
> - Trustline checks what you type. If a report or comment contains what
>   looks like a full card number, it is **not saved** and you are asked to
>   remove it. Nothing is kept. Take the number out and send it again.
> - Do not name customers or colleagues in a report either. Describe the
>   situation, not the person.

For administrators: the check covers text typed anywhere in Trustline:
incident reports (including those sent without signing in), comments and
actions, documents and their drafts, risks, training content, the provider
register, the compliance calendar and the external notifications log, as
well as imported CSV files and file names. What it **cannot** read is the
inside of a PDF, an image or an Office file, so for those the rule itself,
not the check, is the protection. If a card number does get into Trustline,
treat it as an incident in the category "Card data found outside the
cardholder data environment" and tell whoever operates the Trustline
server: text in a signed or audited record cannot be edited away from the
screens. The operator follows `card-data-purge.md`.

## 15. Before the first real report

- [ ] The client's profile reads **Information security (PCI DSS)**.
- [ ] Two people hold **Information security officer** for the whole
      organization.
- [ ] Someone holds **Approving authority**.
- [ ] The executives hold a role with **View incidents** for the whole
      organization.
- [ ] Every member of staff is imported, with an employee number, and has
      their link.
- [ ] The deadlines table is agreed by the security officer.
- [ ] The Information Security Policy and the Acceptable Use policy are
      published and ask for acknowledgement.
- [ ] Security awareness is required of everyone in the training matrix.
- [ ] At least the first ten risks are on the register with owners.
- [ ] The **External notifications** list in Settings matches the
      company's acquirer agreement and card brands.
- [ ] Everyone has been sent the card-number rule.
- [ ] On the practice client: report a made-up Critical incident, mark it
      a major incident, open its investigation, and close it with a second
      signature. Then try to save a comment with a test card number and see
      it refused.

Day-to-day use is as in the pilot guide, section 12, reading "major
incident" for "sentinel event" and "Information security officer" for
"Quality officer".

## 16. What stays outside Trustline

Trustline records that things were done and who checked. These it does not
do, and the company must still do them and be able to show them:

- **The on-call rota and paging**, day and night (12.10.3).
- **Phishing simulations**, and the other ways awareness is kept up:
  posters, emails, briefings (12.6.3 asks for more than one method).
- **Screening before hire** (12.7.1), kept in HR.
- **Daily log review**, in the log-monitoring system (10.4.1).
- **Vulnerability scans and penetration tests.** The scanning vendor and
  the testers produce the reports; Trustline holds the check that says they
  were done and where the report is.
- **Customer contracts and your own responsibility matrix** for the banks
  you serve (12.9.1, 12.9.2).
- **Writing every policy and course.** The starter items arrive as outlines
  and empty drafts.
- **The targeted risk analyses themselves**, kept as documents until there
  is a form for them.
- **Evidence files and the systems inventory**, until their screens arrive
  (sections 11 and 12).
- **Getting the notification deadlines** from the acquirer agreement and
  from each bank contract (section 10).

Three things to settle with the QSA and write down:

- **That Trustline is out of scope.** It holds no card data (section 14).
  Confirm it with the QSA and record it in the scope document.
- **Whether Trustline's own hosting belongs on your list of providers**
  (12.8.1).
- **What to do if card data is ever found in Trustline** (12.10.7). Text in
  a signed or audited record cannot be removed from the screens; it needs
  whoever operates the server, following `card-data-purge.md` (a draft, still
  to be rehearsed).

And one thing only you can arrange: **two people holding Information
security officer**, or the first major incident cannot be closed
(section 3.1).

## 17. The first month

For the security officer. Nothing here needs anyone from Trustline.

**Week 1: people and rules**

- [ ] Everything in section 15 is ticked.
- [ ] The five "first week" documents (section 5) are loaded from Starter
      content, written, approved and published.
- [ ] Security awareness is published and required of everyone.

**Week 2: risks and providers**

- [ ] The first ten starter risks are loaded, rated, owned, and accepted
      onto the register by the second security officer.
- [ ] Each risk above tolerance has at least one action with an owner and
      a due date.
- [ ] Every third-party provider is on the register with an owner, its
      agreement, its AOC expiry day and its responsibility matrix.

**Week 3: the calendar**

- [ ] The suggested control checks that apply are on the compliance
      calendar, with the quarterly review as five separate checks. Each
      has a performer who does not do the task checked, the PCI compliance
      manager or security officer as reviewer, and a first due day that
      matches when it was last really done.
- [ ] One check has been performed and signed, so both people have seen
      how it works.
- [ ] The "first month" documents (section 5) are in draft with owners.

**Week 4: rehearse and look at it as the assessor will**

- [ ] On the practice client: a made-up Critical incident, its **External
      notifications** recorded as sent or not required, its investigation,
      and its closure with a second signature.
- [ ] The two other starter courses (PCI DSS for in-scope staff, Secure
      coding) are published and required of the right job roles.
- [ ] Open **Reports › PCI DSS evidence** with "only requirements with
      records" unticked. Note which requirements have nothing under them,
      and decide for each whether a document, a check or a provider's
      matrix should be there.
- [ ] Decide where evidence files and the systems inventory are kept until
      their screens arrive (sections 11 and 12), and write that place into
      the scope procedure.
- [ ] Check that the Information Security Policy and the Acceptable Use
      policy ask for acknowledgement again every 12 months (section 5).
- [ ] Go through section 16 with the QSA.
