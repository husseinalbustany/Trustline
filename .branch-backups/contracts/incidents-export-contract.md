# Incidents: printed and exported (Ziad, 2 December 2026; quality review 8, should-fix 1)

## `GET /api/v1/incidents/:id/pdf?locale=`

One incident as a PDF, A4, in one of the client's languages (the client's default if none is given). Use the reader's own language.

- **Who:** whoever may read the incident. The rule is the same as `GET /incidents/:id`, so anyone else gets 404, another client's incident included, and no session gets 401.
- **Errors:**
  - a language the client doesn't use: 400 `language_mismatch`;
  - any other key: 400;
  - 503 `pdf_*` as for the other PDFs.
- **Answer:** `application/pdf`, with `Content-Disposition: attachment; filename="<INC-reference>-<locale>.pdf"`, `Cache-Control: no-store` and `X-Content-SHA256`.
- **Content:** what the page shows this reader, with the same redactions:
  - an anonymous report reads "Anonymous", and a reader who isn't told who reported reads "Not shown";
  - a reporter gets no internal comments or internal timeline entries, no deadlines and no assignee;
  - the investigation, actions and linked risks appear only for those who see the incident in full;
  - linked risks are only those the reader can read, and appear only with the risks module.
- **Layout:**
  - a header: reference, type, category, where it happened, handled by, occurred, reported, harm, sentinel, status, reported by, assigned to, triage and closure due, closed;
  - the description, immediate action, closure summary or reason it was not taken forward;
  - the timeline, comments, actions, investigation and linked risks;
  - a footer with the hospital name, "Printed by {name} on {date}", and page x of y.
- **Audit:** `incident_printed` with `{ locale, pages, sha256 }`, plus `byReporter: true` when the reader sees the incident only as its reporter. That entry is then masked like the report itself: anyone not told who reported sees "the reporter" as the actor (security review 31, H1).

## `GET /api/v1/incidents/export.csv`

The incident list as filtered, as a CSV.

- **Filters:** the same as `GET /incidents` (`status`, `type`, `harmLevel`, `sentinel`, `categoryId`, `channel`, `orgUnitId`, `from`, `to`, `reference`, `open`, `serious`, `overdue`, `assignedToMe`, `mine`, `sort`), plus `locale`. There is no `page` or `pageSize`: sending them gets 400.
- **Who:** the same as the list. Every signed-in user gets the rows the list gives them, so a reporter gets their own reports. `channel` needs `incidents.see_reporter` (403 otherwise).
- **Limit:** at most 10,000 rows. A file is never cut short. If the filters match more, the answer is **422** with `{ "code": "too_many_rows", "limit": 10000 }` and no file (security review 31, L2). The web app needs a message for it, for example "This list has more than {limit} incidents. Narrow the filters (dates, status or unit) and export again." All rows are read in one transaction.
- **Answer:** `text/csv; charset=utf-8` with a byte-order mark, CRLF line endings and cells neutralised against formulas (`csvCell`). `Content-Disposition: attachment; filename="incidents-<YYYY-MM-DD>.csv"`, `Cache-Control: no-store`.
- **Columns:**
  - reference, type, category, where it happened, handled by;
  - occurred, reported (hospital time);
  - harm level, sentinel event, status;
  - triage due, closure due, overdue: empty where the reader isn't told;
  - the description's start, cut as the list cuts it.
- **Audit:** `incidents_exported` with `{ filters: [names only], locale, rows }`. Never the filters' values. `sentinel` is listed whenever it is sent, `false` included. `open`, `serious`, `overdue`, `assignedToMe` and `mine` are listed only when `true` (security review 31, L1).

## Web

- A "Print" button on the incident page: `/api/v1/incidents/{id}/pdf?locale={reader's locale}`.
- An "Export CSV" button on the incident list: `/api/v1/incidents/export.csv?{the list's current filters, without page and pageSize}&locale={reader's locale}`.
- The audit labels ("Incident printed to PDF", "Incident list exported", in en, ar and fr) are already in the API.
