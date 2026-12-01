# The theme on the account: API (UI refresh, step 1b; Ziad, 1 December 2026)

## `GET /api/v1/auth/me`

`user` now carries `theme`:
```
{ tenant, user: { id, name, email, orgUnitId, kind, access, theme: 'system' | 'light' | 'dark' }, signingMethod, permissions, scope, ... }
```
- Every account starts at `system`.
- On sign-in, the account's value wins: copy it to `localStorage['trustline.theme']`.

## `PUT /api/v1/me/theme`

The body is `{ theme: 'system' | 'light' | 'dark' }`, and the answer is 200 `{ theme }`.

- **Whose:** the signed-in person's own theme. There is no way to set anyone else's, and the body names nobody.
- **Errors:**
  - no session: 401;
  - any other value, or any other key: 400.
- **Audit:** `user_theme_changed` on the person, with `{ theme: { from, to } }`. Sending the value it already has changes nothing and writes no entry.
- **Subscription:** it stays open while the subscription is suspended, like the other personal preferences.

## Labels for the three dictionaries

The API's audit wording already has these, so the web needs them only if it shows the audit trail with its own words:

| | en | ar | fr |
| --- | --- | --- | --- |
| Action `user_theme_changed` | Theme changed | تغيير السمة | Thème modifié |
| Field `theme` | Theme | السمة | Thème |

## Migration

`apps/api/drizzle/pending/user_theme.sql`, for the coordinator to register. Until it is applied, the API answers 500 everywhere a session is read, because the user row is read with the new column.
