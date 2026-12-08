# Staff import: API contract, for the screen

This adds a hospital's staff from a CSV, in place of entering each person
with **Add user**. It works like the job-role and training-record imports:

1. Upload the file.
2. Check it. Each row comes back with its problems, and nothing is written.
3. Import the file that was checked, all rows or none.

It is built in the API on branch `staff-import`, changed after security
review 30 on branch `staff-import-security-30`. There is no screen yet.

## Who

- You must be signed in (401 otherwise).
- You need `users.manage` for the **whole organization** (403
  `missing_permission` otherwise). This is the same rule as the job-role
  import.
- It is a core route: every plan has it.
- While the subscription is suspended it is refused, as adding a user is.
- Everything is scoped to the caller's hospital. Another hospital's units,
  roles and job roles are simply unknown (`unknown_unit` and so on).

## The file

- UTF-8 CSV. Cells are separated by commas, or by semicolons if the
  heading line uses them (as French and Arabic spreadsheets do).
- A byte-order mark is fine. Each request takes at most 500 rows and
  about **100 kB** (security review 30, L2):
  - The request body is limited to 100 kB, and an Arabic letter takes two
    bytes. A larger file is refused with **413** and no body code, before
    any check.
  - The `csv` string is at most 100,000 characters (400 otherwise).
  - Split a long list into several files.
- The headings are lower case and may come in any order:

| Heading | Required | Meaning |
|---|---|---|
| `name` | yes | The person's name. It is stored in the hospital's main language. |
| `email` | yes | Their work email, stored in lower case. |
| `employee_number` | yes | The later imports (job roles, training records) match people by it. |
| `unit_code` | yes | The code of the unit they belong to. |
| `roles` | yes | One or more role codes, separated by `\|` or `;` (see below). |
| `job_role` | no | One job role code. The column can be left out, or a cell left empty. |

Any other heading, a missing one, or the same heading twice gives 400
`csv_headings` with `expected` and `optional`.

**The `roles` cell:**
- Each entry is a role code, for example `reporter`, `quality_officer`,
  `department_manager`, or the code of a role the hospital made.
- By default a role applies to the person's own unit.
- `code@UNIT_CODE` applies it to another unit, and everything beneath it.
- `code@all` applies it to the whole organization. `all` is matched in
  any case, and no unit may be coded `ALL` (security review 30, decision 6).
  Creating one gives 400 `code_reserved`.
- Example: `reporter|department_manager@ICU|quality_officer@all`.
- Inside a semicolon-separated file, quote the cell or use `|`.

## `POST /api/v1/staff-imports/check`

Body: `{ csv: string }`. Nothing is written. Response 200:

```ts
type StaffImportCheck = {
  rows: {
    line: number;                    // the line in the file (the headings are line 1)
    name: string;
    email: string;                   // lower-cased
    employeeNumber: string;
    unit: { id: string; code: string; name: Localized } | null;
    roles: {
      code: string;
      id: string | null;             // null: unknown role
      name: Localized | null;
      place: { code: string; id: string } | null; // null: the whole organization (or an unknown place, see problems)
      written: string;               // the entry as written in the cell
    }[];
    jobRole: { id: string; code: string; name: Localized } | null;
    jobRoleCode: string | null;      // as written
    problems: StaffImportProblem[];  // [] when the row can be imported
  }[];
  total: number;
  problems: number;                  // how many rows have at least one problem
  limit: { max: number | null; used: number; adding: number; fits: boolean }; // named users; max null: no limit
  maxInvitations: number;            // 100: above this many rows, import with sendInvites: false
  listHash: string;                  // give it back to import
};
```

Other answers: 400 `not_csv` (an unclosed quote), `csv_headings`,
`csv_empty`, `csv_too_long` (with `limit`), or 400 with no code for a bad
body.

### Row problems (`StaffImportProblem`)

| Code | Meaning |
|---|---|
| `name_required` / `name_invalid` | Empty, longer than 200 characters, or containing control characters. |
| `email_invalid` | Not an email address. |
| `email_taken` | Someone in the hospital already has this email, whatever their status (disabled and external reviewers included). That person is never changed. |
| `email_repeated` | The same email appears twice in the file. |
| `employee_number_required` / `employee_number_invalid` | Empty, or longer than 50 characters or not one line. |
| `employee_number_taken` | Someone in the hospital already has this number. The database now enforces one person per number (security review 30, M1). |
| `employee_number_repeated` | The same number appears twice in the file. |
| `unknown_unit` / `unit_switched_off` | `unit_code` matches no unit, or a unit no longer in use. |
| `roles_required` | The `roles` cell is empty. |
| `unknown_role` | No role has this code. |
| `role_not_allowed` | `external_reviewer`: that access is given under **External reviewer access**, never by import. |
| `unknown_role_place` / `role_place_switched_off` | The `@UNIT_CODE` is unknown, or the unit is no longer in use. |
| `cannot_grant_higher_access` | The role allows something the importer could not grant in that place by hand. This is the same rule as **Add user**. |
| `unknown_job_role` / `job_role_switched_off` | The job role code is unknown, or switched off. |

When `limit.fits` is false, the import will be refused with 409
`limit_reached`. Show this before the button is pressed.

## `POST /api/v1/staff-imports`

Body: `{ csv: string, listHash: string, sendInvites: boolean }`. `csv` is
the same file that was checked, and `listHash` comes from the check.

**Response 201:**

```ts
type StaffImportDone = {
  listHash: string;
  created: { line: number; id: string; email: string; employeeNumber: string }[];
  // null when sendInvites was false
  invitations: { sent: number; notSent: string[] /* user ids */ } | null;
};
```

**What happens:**
- Every row is imported, or none:
  - each person becomes an **invited** staff user of their unit;
  - they get the roles listed, and the job role if one is given;
  - their name is stored in the hospital's main language.
- Nobody who already exists is changed.
- Audit entries, written in the same transaction as the change:
  - `user_created` for each person;
  - `user_job_roles_changed` for each job role given;
  - `sign_in_link_created` with
    `{ purpose: 'invitation', byEmail: true, source: 'import' }` for each
    invitation made. `source: 'import'` keeps them out of the limits on the
    links an administrator has emailed (security review 47, S1).
- Grants that would interest others (for example `policies.import`) are
  reported as they are for a user added by hand.
- **`sendInvites: true`** (at most **100 rows**; above that, 400
  `too_many_invitations` with `limit: 100`, and nothing is written. Import
  such a file with `sendInvites: false`, or in parts):
  - Once the import is committed, each person is emailed a first sign-in
    link: subject "You have been given access to Trustline" (in their
    language), valid once for 72 hours, leading to the same `/invite` page
    as other links.
  - If one email cannot be handed over, or anything else fails for that
    person, their link is voided and their id is listed in `notSent`. The
    others are still sent.
  - Where mail could only be kept in the outbox, in production, the import
    is refused at once with 503 `link_not_sent`, and nothing is written.
- **`sendInvites: false`:** no link is made. The administrator gives each
  person a link later from their page (**Create a new link**), as today.

**Refusals:**

| Status | Code | Meaning |
|---|---|---|
| 400 | `import_has_problems` | Some rows have problems. `rows` lists only those rows. |
| 400 | (none) | Bad body, or `not_csv`, `csv_headings`, `csv_empty`, `csv_too_long`. |
| 400 | `too_many_invitations` | `{ limit: 100 }`: more rows than invitations allowed with `sendInvites: true`. Nothing is written. |
| 409 | `list_changed` | The file, or what it names (a unit, a role, someone added since), changed after the check. This also covers someone added with one of its emails or employee numbers while the import ran, by another import or by hand (security review 30, M1 and L1). Check again. |
| 409 | `limit_reached` | `{ limit: 'users', max }`: the people would go over the plan's named-user limit. Nobody is added. |
| 503 | `link_not_sent` | See `sendInvites: true` above. |

## Suggested screen

Put it under **Administration › Users and roles**, as a button **Import
staff**:

1. The file and the headings expected, with a template to download.
2. **Check the file**. A table shows each row's line, name, email,
   employee number, unit, roles (with where each applies), job role, and
   its problems in words.
3. The limit line: "Named users: {used} of {max}; this file adds
   {adding}."
4. A checkbox **Email each person a link to set their password**
   (`sendInvites`).
5. **Import**, enabled only when there are no problems and the file fits.

Afterwards, show "{n} people added", and list anyone whose invitation was
not sent, with a link to their page.

The web dictionaries need wording for each problem code and refusal in
`en`, `ar` and `fr`. None of it is in the dictionaries yet.

## Changes from security review 30 (for the screens)

- **New code `too_many_invitations`** (400, `{ limit: 100 }`) on import,
  and `maxInvitations` in the check response. When the file has more rows
  than that, untick or disable the invitations box.
- **`list_changed`** can now also come from a race with another import or
  with Add user.
- **Add user and editing a user**: an employee number someone else already
  has gives 409 **`employee_number_taken`** (new for those screens; until
  now only `email_taken`).
- **New unit**: the code `ALL` gives 400 **`code_reserved`**.
- **File size**: about 100 kB. A larger file gives 413 with no code; say
  "The file is too large: split it."
