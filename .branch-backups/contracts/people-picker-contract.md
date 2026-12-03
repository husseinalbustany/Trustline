# People picker: API contract, for the pop-up picker

The owner asked for a pop-up picker for large hospitals ("Saved for later"
in `RESUME.md`). The API is on branch `people-picker`. The type-ahead
pickers (`ui/person-select.tsx`) keep working unchanged: `search`,
`orgUnitId`, `items` and `more` are as before.

## `GET /api/v1/people`

### Query

| Key | Meaning |
|---|---|
| `for` | Required: `action`, `committee`, `investigation`, `investigation_signer`, `training`, `risk`, `policy`, `policy_approver` or `incident_assignee` (see "Who may pick whom"). |
| `q` | Searches names (any language, any part, any case). It also finds an employee number typed **whole** (any case), and only for a caller who already sees numbers: `users.manage`, or `training.view`/`.manage` over the person's unit (security review 32, M1). A part of a number finds no one. 1–100 characters. |
| `unitId` | That unit and every unit beneath it. |
| `role` | A role code (`reporter`, `department_manager`, or a hospital's own). Only people holding that role, wherever it applies. |
| `jobRoleId` | Only people currently holding that job role (quality review 9). |
| `locale` | The language to sort names by: one of the hospital's languages (400 `language_mismatch` otherwise). Default: the reader's own language, else the hospital's. Send the page's language. |
| `page` | From 1. Default 1. |
| `pageSize` | 1 to 50. Default 50. |
| `search` | (as before) Names only. |
| `orgUnitId` | (as before) That unit only, without the units beneath it. |

Empty values count as not given. Any other key, or a bad value, gives 400.

### Answer 200

```ts
type PeoplePage = {
  items: {
    id: string;
    name: Localized;
    unit: { id: string; name: Localized } | null;
    roles: { code: string; name: Localized }[];    // the roles held, each once, by code
    jobRole: { code: string; name: Localized } | null; // the first current job role, by code
    jobRoles: { code: string; name: Localized }[];  // all current job roles
  }[];
  total: number;       // all matching, across pages
  page: number;
  pageSize: number;
  more: boolean;       // as before: there are more after this page
};
```

- Only active staff are listed. Never external reviewers, disabled or
  invited accounts.
- Sorted by the name in the reader's language (`locale`). A name missing in
  it is sorted by the hospital's default language, then by any language it
  has. Ties are broken by id.
- Never an email, an employee number (it can be searched, but is not
  shown) or anything else about the person.

### Who may pick whom (`for=`)

Each purpose has the same reach as the route that takes the person. A
filter narrows it and never widens it.

| `for` | Used by | Who may ask (otherwise 403 `missing_permission`) | Who is listed |
|---|---|---|---|
| `action` | an action's owner, a reassignment, the owner of an incident or risk action | holders of `actions.manage`, `risks.manage`, `incidents.triage` or `investigations.manage` (those of the client's modules) | people of the units where they hold one of these, everyone with one for the whole organization (unchanged) |
| `committee` | meeting attendees and staff in attendance, owners of a committee's actions | holders of `committees.manage` for the whole organization, and chairs of an active committee | everyone (unchanged) |
| `investigation` (**new**) | an investigation's lead and team members, a recommendation's proposed owner | holders of `investigations.manage` anywhere, with the module | any active member of staff, as those routes take (`unknown_person` otherwise). |
| `investigation_signer` (**new**, 3 Dec) | a **One person** step of the investigation approval route (**Investigation settings**) | holders of `investigations.manage` for the whole organization, those who may save the route | only the people the route takes: holding `investigations.manage` (any grant) and reading every unit (`investigations.view` or `.manage` for the whole organization). Anyone else gets 400 `signer_not_organization_wide` or `user_cannot_approve` when the route is saved (security review 30, decision 5). |
| `training` (**new**) | a session's list and trainers, an assignment, a record | holders of `training.view` or `training.manage`, with the module | people of the units within that reach, everyone with it for the whole organization. This is the rule of `GET /training/people`, which stays. |
| `risk` (**new**, 3 Dec) | a risk's owner | holders of `risks.manage` anywhere, with the module | everyone (as `GET /risks/people`) |
| `policy` (**new**, 3 Dec) | a document's owner | holders of `policies.manage` anywhere, with the module | everyone (as `GET /policies/people`) |
| `policy_approver` (**new**, 3 Dec) | a person named in a document approval step | holders of `policies.manage` anywhere, with the module | those holding `policies.approve` somewhere (as `GET /policies/people?approvers=true`) |
| `incident_assignee` (**new**, 3 Dec) | **Assigned to** in the triage drawer | holders of `incidents.triage` anywhere, with the module | everyone (as `GET /incidents/assignable-users`) |

**One difference from the older lists:** like every purpose, these list
active **staff** only. The older `GET /risks/people`, `/policies/people`
and `/incidents/assignable-users` also listed external reviewers, and the
triage route accepts one as assignee. The older routes are unchanged.

Committee **members and chairs** are holders of a role, not picked people,
so they need no picker.

The user list in **Users and roles** keeps `GET /users`, for
`users.manage`.

## `GET /api/v1/people/filters?for=…`

This returns what the picker can offer as filters for that purpose. It
gives the same 403 as the list.

```ts
type PeopleFilters = {
  units: { id: string; code: string; type: 'facility' | 'department' | 'unit'; name: Localized; parentId: string | null }[];
  roles: { code: string; name: Localized }[];
  jobRoles: { id: string; code: string; name: Localized }[]; // active job roles, by code (quality review 9)
};
```

- `units`: the active units within the caller's reach for that purpose.
  This is every active unit for a reach of the whole organization (always
  for `committee` and `investigation`). Sorted by code. Build the tree from
  `parentId`. A parent outside the reach is not listed, so show its
  children at the top.
- `roles`: every role of the hospital, the external reviewer's excepted,
  sorted by code.

## Suggested use

- Open the pop-up, then call `/people/filters?for=…` once.
- Call `/people?for=…&q=&unitId=&role=&page=&pageSize=20` as the
  filters change, debounced. Show "{total} people", and page with
  `page`.
- Multi-select keeps the chosen people as chips: id and name, from the
  items.
- A 403 means this person chooses nobody for that purpose. Hide the
  button.

## Tests

`apps/api/test/people-picker.e2e-spec.ts`:
- 401, 403 and 400;
- paging, the item shape, search by name and by employee number;
- the unit-and-beneath filter, the unit-alone filter, the role filter;
- each purpose's reach, which filters cannot widen;
- the filter lists;
- one hospital only.

`test/committees-screens.e2e-spec.ts` now expects the new item keys.

## Security review 32 (3 Dec)

- **Employee numbers:** `q` matches a number only whole, any case, and
  only where the caller already sees numbers:
  - `users.manage`: everyone's, as in the user list;
  - `training.view` or `.manage`: the people of the units within it, as in
    the training file.

  Anyone else finds people by name only. Label the search box "Name or
  employee number" only for those callers, or keep it and accept that a
  number finds no one for others.
- **Rate limit:** 120 requests a minute per person, `GET /people` and
  `GET /people/filters` together. Above it: **429** with `{ code:
  'too_many_requests' }` and `Retry-After` (seconds). Debounce typing (250
  ms), and on 429 show "Too many searches: wait a moment" and retry after
  `Retry-After`. The count is kept in each API process's memory.

## Quality review 9 (3 Dec)

- **Job role filter:** `jobRoleId` on the list. `/people/filters` returns
  `jobRoles` (the active ones) beside `roles`. Offer both filters: "Role"
  (system role) and "Job" (job role).
- **Sort:** by the name in the reader's language. Send `locale` with the
  page's language. Without it, the reader's own language, else the
  hospital's default.
- **Arabic search:** names are matched with the Arabic letter variants
  made one, on both sides:
  - أ, إ and آ as ا;
  - ة as ه;
  - ى as ي.

  So "احمد" finds "أحمد". Wildcards are still escaped, and employee numbers
  still match only whole, for those who see them (security review 32).
- **Tests:** in `apps/api/test/people-picker.e2e-spec.ts`, "quality review
  9".
