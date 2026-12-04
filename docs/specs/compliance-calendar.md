# Compliance calendar: recurring control checks with an independent review

Status: built in the API, stage 1, 4 December 2026 (Hadi), for the PCI gap
"Compliance calendar" (docs/deployments/pci-company.md, item 4). Research:
docs/specs/pci-dss-profile-research.md (12.4.2, 12.4.2.1, 12.5.2.1,
12.10.2, 12.3.1).

## Why

PCI DSS asks for activities that recur on a fixed cycle and must be shown to
have happened, with the evidence:
- 12.4.2 and 12.4.2.1: every 3 months, reviews that staff perform their
  tasks per policy. They are done by someone other than the person
  responsible for the task, and signed off.
- 12.5.2.1: scope confirmed every 6 months (service providers).
- 12.10.2: the incident-response plan tested every 12 months.
- 12.3.1: each targeted risk analysis reviewed every 12 months.

Today this can only be shown by hand, through committee minutes, and
independence is not enforced. The research lists it as a gap: "no recurring
control check object with a schedule and a rule that the reviewer is not the
performer".

## Decisions

1. **A control check** is a recurring activity. It has:
   - a reference (`CHK-2026-00001`);
   - a title and a description, per language;
   - the PCI DSS requirements it evidences, as references such as `12.4.2`;
   - a frequency in months (1 to 60);
   - a **performer** and a **reviewer**, both active staff;
   - the day the next occurrence is due.
2. **Independence is enforced:**
   - The reviewer is never the performer: refused when a check is made or
     changed (400 `reviewer_is_performer`), and refused by the database.
   - The reviewer is responsible for PCI DSS compliance (12.4.2.1): they
     hold `compliance.manage` for the whole organization, checked when the
     reviewer is named or changed (400 `reviewer_not_compliance_manager`;
     quality review 10), and again when they sign (403
     `reviewer_not_compliance_manager`; security review 38, item 5). A
     review waiting for a reviewer who no longer holds it goes to those who
     do, who may name another. The picker for them is `GET
     /people?for=compliance_reviewer`.
   - Whoever recorded an occurrence's result never signs its review (403
     `same_person`), even if they are also named reviewer after a change of
     people.
3. **An occurrence** is one due cycle: due on a day, then:
   - **performed:** the result (`done`, `done_with_issues`, `not_done`), a
     note, and a reference to where the evidence is kept. Attachments are
     a separate gap (item 1).
   - **reviewed and signed** by the check's reviewer, who re-types their
     password, as for documents. An optional review note is kept. The
     signature covers the evidence files kept on the occurrence (id and
     SHA-256): the reviewer sends the ids they saw (`attachmentIds`), and
     409 `occurrence_changed` answers a list that differs; a file added or
     removed during a signing waits for it (security review 38, item 1).

   Until it is signed, the performer may record the result again.
4. **Signed is final:**
   - A signed occurrence is never changed or deleted; a database trigger
     refuses it.
   - The signature's hash covers what was signed: the result, note and
     evidence reference, who performed it and when, and the due day.
5. **The next occurrence** is created when one is signed. It is due a
   frequency's months after the signed one's due day, not after the day it
   was signed, so a late review does not shift the calendar.
6. **Reminders,** in Trustline and by email at once (quality review 10,
   item 7):
   - `control_check_due`: to the performer, 14 days before the due day;
   - `control_check_overdue`: to the performer and those who manage
     compliance, the day after the due day, if not yet performed;
   - `control_check_review_due`: to the reviewer, once the occurrence has
     been performed;
   - `control_check_review_overdue`: to the reviewer and those who manage
     compliance, once a performed occurrence has waited 7 days
     (`REVIEW_OVERDUE_DAYS`) for its signature. A quarter of 12.4.2 left
     unsigned is a finding; a week leaves time to sign within the quarter.

   Each is sent once per occurrence and kind.
7. **Ending a check** (`active` false, with a reason) stops new
   occurrences. An open occurrence stays and can still be completed. A
   check is never deleted.
8. **Module and permissions:**
   - A new module, `compliance`. It is not part of the infosec profile:
     any client can use it, a hospital included (Joint Commission and CBAHI
     tracers recur too). The plan `everything` gets it.
   - `compliance.view` reads the calendar; `compliance.manage` keeps it.
     Both are for the whole organization.
   - The performer and reviewer of a check read it, and act on its
     occurrences, without these permissions.
   - Built-in roles: Administrator and Quality officer (Information
     security officer) get view and manage; External reviewer gets view.
9. **Starter checks** (`GET /compliance/starters`): the research's
   recurring activities, offered to an infosec client to bring in with
   people of its choice. They are never created at provisioning, because
   a check needs a performer and a reviewer. A healthcare client gets an
   empty list.
10. **Text:** every text uses the shared schemas, so the card-number guard
    applies for an infosec client (industry profiles, decision 10;
    security review 34).
11. **Audited** in the change's transaction:
    - `control_check_created`, `control_check_updated`,
      `control_check_ended`;
    - `control_check_performed`, `control_check_signed`.

## Starter checks (infosec)

| Code | Title | Requirements | Every |
|---|---|---|---|
| `operational_review` | Quarterly review that security tasks are performed per policy (logs, network controls, configuration standards, alerts, change management) | 12.4.2, 12.4.2.1 | 3 months |
| `scope_confirmation` | PCI DSS scope confirmation (data flows, locations of account data, CDE and connected systems, segmentation) | 12.5.2, 12.5.2.1 | 6 months |
| `ir_plan_test` | Incident-response plan test (tabletop exercise covering every element of 12.10.1) | 12.10.2 | 12 months |
| `ir_plan_review` | Incident-response plan review and update | 12.10.2 | 12 months |
| `tra_review` | Targeted risk analyses reviewed | 12.3.1 | 12 months |
| `crypto_review` | Cryptographic cipher suites and protocols inventory reviewed | 12.3.3 | 12 months |
| `technology_review` | Hardware and software technologies reviewed (end of life) | 12.3.4 | 12 months |
| `policy_review` | Information security policy reviewed | 12.1.2 | 12 months |
| `vulnerability_scans` | Internal and external vulnerability scans confirmed (ASV passing scan) | 11.3.1, 11.3.2 | 3 months |
| `access_review` | User accounts and access privileges reviewed | 7.2.4 | 6 months |
| `segmentation_test` | Segmentation controls tested | 11.4.5, 11.4.6 | 6 months |
| `penetration_tests` | Internal and external penetration tests | 11.4.1 to 11.4.4 | 12 months |
| `awareness_review` | Security awareness programme reviewed | 12.6.2 | 12 months |
| `charter_review` | PCI DSS compliance charter reviewed | 12.4.1 | 12 months |
| `ir_team_training` | Incident response team trained | 12.10.4, 12.10.4.1 | 12 months (set it to the targeted risk analysis) |

The last five come from quality review 10 (gap 13). A frequency under one
month (11.6.1 weekly, payment-page checks) cannot be expressed: the
calendar counts in months.

## Later

- Email for the three reminders.
- Attachments (gap 1).
- Linking a check to the policy or risk it rests on.
- A per-requirement evidence view (gap 6).
