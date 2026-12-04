# Setting up the company's own client (information security, PCI DSS)

For whoever sets Trustline up for the company: a fintech under PCI DSS,
working in English, with under 100 staff. It follows
`docs/pilot-setup-guide.md`, which explains every screen in detail; this
guide says only what is different for the information-security profile and
what to choose. Where a step says "as in the pilot guide", the section
number is given.

The decisions behind it are in `docs/deployments/pci-company.md` (hosting)
and `docs/specs/industry-profiles.md` (the profile). The lists it loads come
from `docs/specs/pci-dss-profile-research.md`, section 2. That research is a
recommendation for the company's security and compliance leads to adapt, and
is not a substitute for the company's Qualified Security Assessor (QSA).

**The one rule everyone must know: no card numbers in Trustline.** Section 8
has the wording for staff.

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

Not in Trustline yet (the PCI gaps in `pci-company.md`): evidence file
attachments, the log of notifications to card brands and banks, the
service-provider register, the compliance calendar, and the inventory of
in-scope systems. Keep those where they are kept today.

## 1. Create the client (admin portal)

As in the pilot guide, section 1, with these choices on **Add client**:

| Field | Choose |
|---|---|
| **Industry profile** | **Information security (PCI DSS)**. It can be changed only until the client has its first incident, so check it before saving. |
| **Accreditation standard** | **PCI DSS v4.0** (or leave it empty; it is for information only). |
| **Languages** | English only, and English as the default. |
| **Time zone** | The company's. Every deadline follows it; check **Time there now**. |
| **Sign-in method** | **Email and password**, unless single sign-on is ready. |
| **Plan** | One with Incidents, Investigations, Actions, Policies and procedures, Risks and Training. |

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
for a set number of days, and every page they open is recorded.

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
- **New documents:** **New document**, type **Policy** or **Procedure**
  (file standards, plans and playbooks as procedures), category
  **Information management** or the nearest one, the owner and the review period from
  the list. Set **Acknowledgement required** and the audience for the ones
  staff must acknowledge.
- **Approval:** the starting route is review by the Information security
  officer, then approval by the Approving authority. The person who wrote a
  document should not be the one who reviews it: this is one more reason to
  have two security officers.

PCI DSS expects the security policy to be reviewed every 12 months and the
scope procedure every 6. Trustline's reminders follow the review period you
enter, so enter those numbers and not the document type's default.

## 6. Risks to load first

Go to **Risks › Risk register**, **New risk**. Enter the starter risks that
are true of the company, with the company's own cause, event and
consequence, and rate each one yourselves: the list gives titles and usual
controls, never ratings.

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
are, keep them as documents.

## 7. Courses to load first

Go to **Training › Course catalogue**, **New course**. Nine starter courses
are listed; begin with three, and make them required in **Training ›
Training matrix** so that compliance figures mean something:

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

## 8. The card-number rule, for staff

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

For administrators: the check covers incident reports, incident comments
and actions, including reports sent without signing in. It does not cover
document text, risk text or training content, so the rule itself, not the
check, is what protects those. If a card number does get into Trustline,
treat it as an incident in the category "Card data found outside the
cardholder data environment" and tell whoever operates the Trustline
server: text in a signed or audited record cannot be edited away from the
screens.

## 9. Before the first real report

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
- [ ] Everyone has been sent the card-number rule.
- [ ] On the practice client: report a made-up Critical incident, mark it
      a major incident, open its investigation, and close it with a second
      signature. Then try to save a comment with a test card number and see
      it refused.

Day-to-day use is as in the pilot guide, section 12, reading "major
incident" for "sentinel event" and "Information security officer" for
"Quality officer".
