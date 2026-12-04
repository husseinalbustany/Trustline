# Control check remediation (quality review 10, gap 3; PCI DSS 12.4.2.1)

Branch `ziad/check-remediation`. API built and tested; web: wording keys only
(see "Web, still to do").

## Rule

An occurrence whose result is `not_done` or `done_with_issues` is signed only
when it has:

1. a remediation note, and
2. at least one action raised from it that is not cancelled.

Otherwise `POST /compliance/occurrences/:id/sign` answers
**409 `{ code: "remediation_required", missing: [...] }`**, with `missing`
holding `"note"`, `"action"` or both, in that order. The check runs before
the password is asked and again inside the signing transaction. A `done`
result is signed as before. The remediation note is part of the signed
content (`occurrence.remediationNote`).

## Who

- **Writes the note and raises actions:** the check's performer, or a
  compliance manager (`compliance.manage` for the whole organization).
  Only before the occurrence is signed.
- **Reads:** whoever reads the check (compliance readers and managers for
  the whole organization, its performer, its reviewer). Anyone else, and
  another client: 404.

## Routes

`GET /compliance/checks/:id`: each occurrence now also has
`remediationNote` (`{ en, ar, fr }` or null) and `needsRemediation`
(true when the result is `not_done` or `done_with_issues`).

`POST /compliance/occurrences/:id/remediation` with `{ note: { en, ar, fr } }`
(1 to 4000 characters, in the client's languages) → 200
`{ id, remediationNote }`. Audited `control_check_remediation_set` under the
check. Refusals: 401; 400 invalid body or `language_mismatch`; 403
`not_performer` (a reader who is neither performer nor manager); 404;
409 `occurrence_signed`.

`GET /compliance/occurrences/:id/actions` → 200, the same shape as
`GET /incidents/:id/actions` (`items`, `allWeaker`, `people`, `units`) plus
`mayAdd`.

`POST /compliance/occurrences/:id/actions` with the shared action body
(`createActionSchema`: `revision`, `title`, `description?`, `ownerId`,
`orgUnitId?`, `dueOn`, `strength`, `hierarchy?`) → 201, the action. The
occurrence has no revision of its own: send `revision: 1`; it is not
compared. Refusals: 401; 400; 403 `missing_permission`; 404; 409
`occurrence_signed`.

Actions raised this way have source type `control_check`
(`sources.control_check`: "Control check" / «فحص رقابي» / «Contrôle
périodique»); their source reference is the check's `CHK-…` reference.

## Wording keys (web dictionaries, en/ar/fr)

- `compliance.errors.remediation_required`
- `audit.actions.control_check_remediation_set`
- `actions.sources.control_check` (and the tracker's source filter)

## Web, still to do (check page)

On the current occurrence when `needsRemediation` and not signed:
a "Remediation" text field (saved with the route above) and the actions
list with "Raise an action" (the incident page's action dialog, posting to
`/compliance/occurrences/:id/actions`). Show `remediation_required` from
signing with the key above, naming what is missing.

## Not done yet

- Done since: the tracker's reach (`/actions`, `/actions/:id`) reads a
  `control_check` action for whoever reads its check (tested: the reviewer
  200, another hospital 404). Completing, verifying and cancelling go
  through the tracker's routes as for other sources (not separately tested).
- `sourcePath` has no page for an occurrence (returns null): the source
  reference shows without a link.

## Database

`apps/api/drizzle/pending/check-remediation.sql` (to be numbered): enum
value `action_source.control_check`, `control_check_occurrences.remediation_note`,
`actions.control_check_occurrence_id` with its key to the occurrence of the
same client, and `actions_source_column` with the new source.
