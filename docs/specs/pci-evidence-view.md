# PCI DSS evidence view

Status: built (4 December 2026), simplest version. PCI gap 6 in
`docs/deployments/pci-company.md`.

An assessor works requirement by requirement: "show me what you have for
12.10.7". The records are already in Trustline, each in its own module.
This page gathers them under the requirement they name, so that the
assessor, or whoever prepares for them, finds them in one place.

It is a way of finding records, not a statement of compliance: nothing here
says a requirement is met.

## Decisions

1. **One read-only page, "PCI DSS evidence"** (`/reports/pci-evidence`),
   under Reports in the sidebar, for clients on the information-security
   profile. Another profile is told it has no such view.
2. **Who:** whoever holds `reports.view` or `audit.view` **for the whole
   organization**. The external reviewer holds both, so the assessor has it
   for as long as their access lasts. Nothing can be changed from it.
3. **Never more than the reader could open.** Each kind of record is listed
   only for someone who reads all records of that kind for the whole
   organization, with its module on: documents (`policies.view_all` or
   `policies.manage`), compliance checks (`compliance.view` or `.manage`),
   courses (`training.view` or `.manage`), risks (`risks.view` or
   `.manage`), providers (`providers.view` or `.manage`). A kind the reader
   may not see is left out and the page says which kinds are missing, so
   that an empty requirement is not mistaken for no evidence.
   Holding a kind's permission is not always reading every record of it,
   so **within a kind the module's own rule decides** (security review 37),
   by the module's own code and not a copy of it: a risk is listed by
   `visible()` of `risks/visibility.ts` (a proposed or rejected risk only
   for its managers and whoever raised it), a course by `courseReadable()`
   of `training/visibility.ts` (one not published, or switched off, only
   for whoever manages it). Nobody is shown a title here that they would be
   refused in the module.
4. **The list:** the twelve principal requirements of PCI DSS v4.0.1, each
   with its numbered sub-requirements. A sub-requirement is listed when the
   profile's own starting content speaks of it (the starter risks,
   documents, courses and compliance checks, from
   `docs/specs/pci-dss-profile-research.md`) or when one of the client's
   records names it. So the page starts with about 110 numbers and
   "nothing yet" under each, and grows with what the client records. It is
   not the standard's full list of some 250 requirements, and no
   requirement text is reproduced: the standard is the PCI Security
   Standards Council's, and the assessor has it.
5. **What counts as naming a requirement** (this is the "tag": no new
   field):
   - a **document**, **course** or **risk** whose references hold a line
     such as `PCI DSS 12.10.7`, `PCI DSS v4.0.1 3.2` or `PCI DSS
     requirement 6.2.2`. Starter content arrives with these lines; anyone
     who edits the record can add or remove them in its References;
   - a **compliance check**, by its own requirements field;
   - a **provider**, by its responsibility matrix: each line appears under
     its principal requirement (1 to 12) with who is responsible.
   A record is listed under exactly the numbers it names, not under their
   parents: a document naming 12.10.7 is under 12.10.7, not also under
   12.10 and 12.
6. **Each record** shows its kind, its reference as a link to the record
   (a check opens its page in the compliance calendar), its title, and its
   state in its own module's words: a draft document is shown as a draft,
   a proposed risk as proposed (to those who may see it), an ended check as
   ended, a course with no published version as a draft and never as
   active. An unfinished record is left out only for a reader who could not
   open it (decision 3).
   **A check also shows its latest performance** (6 December 2026): the
   day it was performed and, for one recorded later
   (docs/specs/compliance-calendar.md, decision 12), the day it was
   recorded in Trustline, and whether its review is still awaited: "Last
   performed: Oct 5, 2026 · recorded later, on Dec 6, 2026 · waiting for
   its review". **Chosen:** shown whether signed or not, and never left
   out, so that an assessor sees at once what was brought in rather than
   recorded as it happened. The CSV writes the days as `2026-10-05`, as it
   writes the next due day; the PDF in words.
7. **An external reviewer's reading of the view is recorded** like every
   other record they open (`external_reviewer_viewed`,
   docs/specs/audit-trail.md), and the audit trail names the screen
   "PCI DSS evidence". Nobody else's reading is recorded.
8. **Appendix requirements** (A1 to A3) are not shown in this version.
9. **Incidents under 12.10.1** (quality review 10, gap 9). 12.10.1 is
   examined through past incidents: was the plan followed, and who outside
   was told. Listed there, with no tag needed:
   - every **major incident** (the sentinel flag);
   - every incident that has a **log of external notifications**
     (docs/specs/incident-notifications.md), with its entries counted:
     sent, waiting, of which overdue, and not required.

   Not listed: a report not taken forward, or one marked a duplicate.
   The kind is shown only to a reader who sees **every incident in full**
   (`incidents.view` or `incidents.triage` for the whole organization,
   module on), and the query is filtered by the incidents module's own
   `seenInFull()`. An incident has no title, and its description is not
   for a list: it is named by its **category**. Nothing says who reported
   it. Incidents by category under 12.10.7 (card data found where it should
   not be) wait for categories with a fixed meaning: a client may rename
   or replace its categories.
11. **The view as a file** (`GET /pci-evidence/export?format=csv|pdf`,
    with `locale`, one of the client's languages). An assessor builds a
    working-paper file, so the view can be taken out:
    - the file is made from the view itself, for the same reader, by the
      same rules: it holds what that reader is shown and nothing more, and
      says which kinds are left out and whether the list is cut short;
    - it opens with the client's name, the client's day, who took it out,
      and the page's own sentence: it lists records, it does not say that a
      requirement is met;
    - the CSV has one line per record (a part with none has a line saying
      so); the PDF, printed by the renderer documents use, has a table per
      requirement;
    - every export is audited (`pci_evidence_exported`: format, language,
      number of records, pages, the file's SHA-256), the external
      reviewer's included; the hash is also in the answer
      (`X-Content-SHA256`);
    - another profile gets 404 `not_available`; a language the client does
      not use, 400 `language_mismatch`.
10. **A very long list is said to be cut short.** At most 2,000 records of
   each kind are read; past that the answer carries `truncated` and the
   page says some are missing, so that a requirement is not taken to be
   empty when it is not.

## API

`GET /pci-evidence` → `{ available, hidden, requirements }`.

- `available`: false for a client of another profile (then the rest is
  empty).
- An incident record also has `major` and `notices: { sent, pending,
  overdue, notRequired }`; its `title` is its category's name.
- `hidden`: the kinds left out for this reader (`incident` among them), of `document`, `check`,
  `course`, `risk`, `provider`.
- `truncated`: true when a kind had more records than are read.
- `requirements`: twelve of `{ number, items: [{ ref, records }] }`; the
  first item of each is the requirement itself. A record is `{ kind, id,
  reference, title, status }` (a course's status is `active`, `draft` or
  `inactive`), with `nextDueOn` for a check and
  `responsibility` for a provider.
- A check also has `lastPerformed`: its latest occurrence performed or
  signed, `{ occurrenceId, dueOn, scheduledOn, moved, performedOn,
  recordedAt, recordedOn, recordedLate, onTime, signed }`, or null when
  none has been (`onTime` against the day scheduled, null for "not done").

403 `missing_permission` without `reports.view` or `audit.view` for the
whole organization.

## Later

- Evidence attachments (gap 1), once they have screens, under the
  requirements they answer.
- Incidents under 12.10.7 by category.
- Requirement tags on incidents, investigations and actions.
- The appendix requirements.
