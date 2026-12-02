# Incident categories, kept by each client (Ziad, 2 December 2026; quality review 8, decision 7)

Branch `ziad/incident-categories`. Every client has its own list of incident
categories. It starts with the ten defaults (same codes as before:
`medication`, `fall`, `infection`, `equipment`, `identification`,
`clinical_care`, `laboratory`, `facility`, `security`, `other`) and the client
can add, rename, reorder, switch off and switch on again. A category is never
deleted, and its `code` never changes.

All routes are under `/api/v1`. Names are per language (`{ en, ar, fr }`),
one value per language the client uses; show them with `pick()`.

## Keeping the list: `/settings/incident-categories`

**Who:** `settings.manage` for the whole organization, like the hospital's
other incident settings (public reporting, response times). Holding it for
one department gives 403 `missing_permission`. No session gives 401. The
routes need the incidents module.

### `GET /settings/incident-categories`

The whole list, including switched-off categories, in display order.

```json
{ "items": [ { "id": "uuid", "code": "fall", "name": { "en": "Fall", "ar": "السقوط" },
               "position": 2, "active": true, "clinical": true, "revision": 1, "incidents": 14 } ] }
```

- `incidents` is how many incidents are filed under the category. Use it to
  say "used by 14 incidents" and to explain that switching off keeps them.
- `clinical` is read-only here. It is still set in the AI settings
  ("categories that need a medical decision").

### `POST /settings/incident-categories`

Body: `{ "code": "pressure_injury", "name": { "en": "...", "ar": "..." } }`.
No other keys are accepted.

- **`code`:** lowercase letters, digits and `_`, starting with a letter,
  2 to 40 characters. Shown as "Code (cannot be changed later)".
- **`name`:** `localizedText(100)`. It can only use the client's languages.
- **Answer:** 201 with the new item. It goes at the end of the list and is in
  use. `clinical` starts as `true`, because when in doubt an incident is
  treated as needing a medical decision; the client can untick it in the AI
  settings.
- **Errors:**
  - 400 with no `code`: invalid body;
  - 400 `unsupported_language` (`field: "name"`): a language the client doesn't use;
  - 409 `code_taken` (`field: "code"`);
  - 409 `name_taken` (`field: "name"`): another category, switched off or not, already has this name in one of its languages. The comparison ignores case and extra spaces.
  - 409 `too_many_categories` (`limit: 200`): a client keeps at most 200 categories, switched-off ones included (security review 31, L4). Suggested wording: "You already have {limit} categories, the most allowed. Rename or switch on one you have instead."

### `PATCH /settings/incident-categories/:id`

Body: `{ "name"?: {...}, "active"?: boolean, "revision": n }`. At least one of
`name` or `active` must be sent. The code cannot be sent.

- **Answer:** 200 with the item.
- **Errors:**
  - 404: the category is another client's, or the id is not a uuid;
  - 409 `stale_category`: someone changed it since you loaded it; reload;
  - 409 `name_taken`;
  - 400 `unsupported_language`;
  - 400 `last_category`: the last category in use cannot be switched off, because a report needs one.
- **Switching off:** suggested wording is "Switched off: no longer offered
  for new reports. Incidents already filed under it keep it, and it stays in
  reports and filters." A switched-off category can be switched on again.

### `PUT /settings/incident-categories/order`

Body: `{ "ids": [uuid, ...] }`. This is the whole list in its new order,
every category of the client exactly once, switched-off ones included.

- **Answer:** 200 with `{ items }`, the same shape as `GET`.
- **Errors:**
  - 400: a duplicate id or an invalid body;
  - 409 `list_changed`: the ids are not exactly the current list (one was added meanwhile, or one isn't this client's); reload.
- **In the interface:** up and down buttons (or drag with a keyboard
  alternative) and then a save, or a save after each move. Both work.

### Audit

All three changes are audited, with wording in en, ar and fr:

- `incident_category_created`: `{ code, name, position }`;
- `incident_category_updated`: only what changed, `{ name }` and/or `{ active }`;
- `incident_categories_reordered`: `{ order: [codes in the new order] }`.

## Reading the list (unchanged, plus one option)

### `GET /incident-categories`

Unchanged: the categories in use, in display order, for the report form and
for triage. Anyone signed in can read it. The public form's list (the public
report route) is also only the categories in use, in the client's order.

### `GET /incident-categories?includeInactive=true`

New. Returns the same bare array as without the option, `[{ id, code, name, active }]`,
with all categories in display order, switched-off ones included.

- **Use it for:** the category filter on the incident list, and reports.
  Switched-off categories stay filterable. Label them "(switched off)".
- **Who:** `incidents.view` or `settings.manage` (403 otherwise).
  `includeInactive` must be `true` or `false` (400 otherwise).

## What reads the client's list (no change needed in the web app)

- **Report form and triage:** categories in use only. A switched-off category
  sent anyway gets 400 `unknown_category`. At triage an incident keeps its
  category even if that category is now switched off.
- **Incident detail, list, CSV, PDF, measures, packs, AI and reports:** they
  read the category from the client's table by id, under its current name.
  Codes never change, so anything that looks a category up by code still
  finds it.

## Screen notes for Maya

- **Placement:** Settings, then Incidents, then "Incident categories". Show
  it to people with `settings.manage` for the whole organization.
- **Table:** order, name (in the reader's language, with other languages
  editable in the form), code, used by N incidents, status (in use or
  switched off), and actions (rename, switch off/on, move up/down).
- **Form:** add and rename forms take one name per client language, like the
  job roles form. The code is only on the add form.
- **Errors to show by code:** `code_taken`, `name_taken`, `too_many_categories`, `stale_category`,
  `last_category`, `list_changed`, `unsupported_language`.
