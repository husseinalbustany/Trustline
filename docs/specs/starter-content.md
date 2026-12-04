# Starter content

Status: built (4 December 2026). PCI gap 7 in
`docs/deployments/pci-company.md`.

An industry profile can offer a client a list of risks, documents and
courses to start from (`docs/specs/industry-profiles.md`, decision 8). For
the information-security profile they are the 17 risks, 25 documents with 8
playbooks, and 9 courses of `docs/specs/pci-dss-profile-research.md`,
section 2, kept in `apps/api/src/identity/infosec-content.ts`. Until now a
client had to type them in. This lets the client bring in the ones it wants.

Nothing is created on its own, at provisioning or later. The healthcare
profile offers nothing yet.

## Decisions

1. **One page, "Starter content"** (`/starter`), under Administration in
   the sidebar. It has a section per kind: risks, documents, courses.
2. **Who:** a section is shown to, and can be loaded by, whoever manages
   its module **for the whole organization**, with the module on:
   `risks.manage`, `policies.manage`, `training.manage`. A manager of one
   unit, a reader or an external reviewer gets none. Someone with no
   section at all does not see the page (403).
3. **Choosing:** each section lists every starter item with what it would
   make. The reader ticks some, or all that are not loaded, and loads them.
   An item already loaded shows the record it made, as a link, and cannot
   be ticked.
4. **A risk** is made as a **proposal** on the register, for the whole
   organization, in its starter category, **unrated**, owned by whoever
   loads it. Its title is the starter's, and so is "what could happen".
   "Why it could happen" and "what it would lead to" say that the risk
   owner is to write them: they are different in every company, and a
   proposal is completed before it is accepted. The PCI DSS requirements go
   in its references. The usual controls are not copied into the risk; they
   stay readable on the Starter content page.
5. **A document** is made as a **draft** of its starter type (policy or
   procedure), in the "Information management" category where the client
   has it (its first category otherwise), in the unit the reader chooses,
   owned by whoever loads it, with the starter's review period and the PCI
   DSS requirements as references. Its body is empty except for an outline
   in the Responsibilities section: the suggested owner, the suggested
   readers and the review period. The audience is not set: the starter
   names groups of people ("developers"), and only the client knows which
   of its units and roles those are.
6. **A course** is made as a **draft** in the catalogue: online, 30
   minutes, owned by whoever loads it, with the starter's name, description
   and renewal period. It is not published and nothing is assigned.
7. **In the client's languages only**, like any text a client keeps. The
   list on the page is shown in the reader's language.
8. **Each item once.** Loading writes an audit entry, `starter_item_loaded`
   (which item, the record it made), and the list of what is loaded is read
   from those entries: the audit trail is the memory, so nothing can forget
   or rewrite it, and no new table is needed. An item stays loaded even if
   its record is later rejected, withdrawn or retired; to have it again,
   make it by hand.
   - Loads for one client run one at a time, so two people choosing the
     same item make one record.
   - A course whose catalogue code the client already uses is skipped and
     not remembered, so it can be loaded once the code is free. Until then
     the list shows it as "Already in your catalogue", with the course that
     holds the code, and counts it as present, not offered (decided 4 Dec,
     after the PCI walkthrough).
9. **Audited twice:** each record is made by its own module's service, as
   if typed by the person loading it, so it has that module's own entry
   (`risk_created`, `document_created`, `training_course_created`), rules,
   numbering and notifications; then the `starter_item_loaded` entry.
10. **Not all or nothing.** Items are made one after another. If one fails,
    those before it stay, remembered, and the page says which were loaded.

## API

`GET /starter` → `{ available, risks, documents, courses }`. `available` is
whether the profile offers anything. Each section is `null` when the caller
may not load it, otherwise its items:

- risk: `key, title, category, controls, requirements, loaded`
- document: `key` (the starter's number, `1` to `25`, `18a` to `18h`),
  `kind` (`document` or `playbook`), `typeCode, title, owners, audience,
  reviewMonths, reviewAlso, requirements, loaded`
- course: `key, name, description, audience, due, renewalMonths,
  requirements, loaded, inCatalogue` (`inCatalogue`: `null`, or
  `{ id, reference }` of the course already holding its catalogue code
  when it was not loaded from here)

Texts come in every language; `loaded` is `null` or `{ id, reference }`.

`POST /starter/risks`, `/starter/documents`, `/starter/courses` with
`{ keys: [...] }` (1 to 60), and for documents `unitId` → 200
`{ loaded: [{ key, id, reference }], skipped: [{ key, reason }] }`, with
`reason` `already_loaded` or `code_taken`.

| Refusal | When |
|---|---|
| 403 `missing_permission` | not a whole-organization manager of that module, or the module is off |
| 409 `no_starter_content` | the client's profile offers nothing |
| 400 `unknown_item` | a key not on the list |
| 400 `unit_required`, `unknown_unit` | documents without a unit, or with one that is not the client's or is switched off |
| 409 `starter_category_missing`, `starter_type_missing` | the client switched off the risk category or document type the item needs |

## Not included

- Choosing an owner per item, or setting a document's audience, while
  loading: both are changed on the record afterwards.
- Starter content for the healthcare profile.
- Rating the risks: the research gives none, on purpose.
