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
   a proposed risk as proposed, an ended check as ended. Nothing is
   filtered out for being unfinished: the assessor should see that too.
7. **An external reviewer's reading of the view is recorded** like every
   other record they open (`external_reviewer_viewed`,
   docs/specs/audit-trail.md), and the audit trail names the screen
   "PCI DSS evidence". Nobody else's reading is recorded.
7. **Appendix requirements** (A1 to A3) are not shown in this version.

## API

`GET /pci-evidence` → `{ available, hidden, requirements }`.

- `available`: false for a client of another profile (then the rest is
  empty).
- `hidden`: the kinds left out for this reader, of `document`, `check`,
  `course`, `risk`, `provider`.
- `requirements`: twelve of `{ number, items: [{ ref, records }] }`; the
  first item of each is the requirement itself. A record is `{ kind, id,
  reference, title, status }`, with `nextDueOn` for a check and
  `responsibility` for a provider.

403 `missing_permission` without `reports.view` or `audit.view` for the
whole organization.

## Later

- Incident notifications (PCI gap 2) and evidence attachments (gap 1), once
  built, under the requirements they answer.
- Requirement tags on incidents, investigations and actions.
- A print or export of the view for the assessor's file.
- The appendix requirements.
