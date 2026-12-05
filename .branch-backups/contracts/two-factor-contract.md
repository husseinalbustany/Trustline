# Two-factor sign-in (TOTP): API contract, for the screens

Branch `hadi/two-factor` (Hadi, 5 Dec). Spec: `docs/specs/two-factor.md`.
Everything is under `/api/v1`. Every error the screens word has a `code`;
the wording keys are under `auth.twoFactor.errors.*` in en, ar and fr.

## Who

- **Required** for staff holding any of these, anywhere (whole organization
  or one unit): `users.manage`, `roles.manage`, `settings.manage`,
  `compliance.manage`, `audit.view`.
- **Optional** for other staff.
- **External reviewers** are not concerned: they already get a one-time
  code by email at each sign-in (`code: 'one_time_code_sent'`), unchanged.
- Codes are TOTP (RFC 6238): 30 s, 6 digits, SHA-1, any authenticator app.
  A code is accepted one step early or late. A code already used is
  refused.
- Each person gets 10 recovery codes, `xxxx-xxxx-xxxx`, each usable once.

## Sign-in becomes two steps

### `POST /auth/login` (unchanged body: `{ org, email, password, client }`)

The answer is one of four:
- **No second step:** `{ ok: true }` (web, cookie set) or `{ token }` (mobile).
- **A second step is needed:** `200 { code: 'two_factor_required', challenge }`.
  Ask for the 6-digit code, or offer "use a recovery code".
- **Enrolment is needed:** the person must set it up first:
  `200 { code: 'two_factor_enrolment_required', challenge }`. Go to
  enrolment (below).
- **External reviewer:** `200 { code: 'one_time_code_sent', challenge }`, as today.

The challenge lasts **10 minutes** and allows **5 wrong codes**. After
that it is used up: start again from the password. No session exists until
the second step succeeds.

### `POST /auth/login/two-factor`

Body: `{ org, challenge, code }`. `code` is the 6-digit code, or a recovery
code (`xxxx-xxxx-xxxx`; case, spaces and hyphens don't matter).

- `200`: signed in, as `/auth/login` answers (`{ ok: true }` or `{ token }`).
  When a recovery code was used: `{ ok: true, recoveryCodesLeft: n }` (or
  `{ token, recoveryCodesLeft }`). Tell the person when `n` is 3 or fewer.
- `401 { code: 'two_factor_failed' }`: a wrong code, a code already used,
  an expired or used-up challenge, or a locked account. All are answered the
  same way. A wrong code counts toward the same lock as a wrong password:
  5 failures lock the account for 15 minutes.
- `400`: malformed body.

### Enrolment while signing in (for those who must)

1. `POST /auth/login/two-factor/enrol`, body `{ org, challenge }`, returns
   `200 { secret, otpauthUri }`.
   - Show `otpauthUri` as a QR code, and `secret` (base32, grouped by 4)
     for typing in by hand.
   - **Shown once:** a new call makes a new secret and voids the previous
     one.
2. `POST /auth/login/two-factor/enrol/confirm`, body `{ org, challenge, code }`
   (the first code from the app), returns
   `200 { ok: true, recoveryCodes: string[10] }` (or
   `{ token, recoveryCodes }`).
   - The person is now signed in.
   - **Show the 10 codes once**, with "download" or "copy", and an "I have
     saved them" step before going on. They are never shown again.
   - A wrong code is `401 { code: 'two_factor_failed' }`, as above.

`401 { code: 'two_factor_failed' }` is also the answer for a challenge that
is not an enrolment one.

## Signed in: one's own two-factor

- `GET /auth/two-factor` returns
  `{ enabled: boolean, required: boolean, enrolledAt: string | null, recoveryCodesLeft: number }`.
- `POST /auth/two-factor/enrol`, body `{ password }`, returns
  `200 { secret, otpauthUri }`. Use it to turn it on when it is optional.
  - `401` for a wrong password, which counts toward the lock as before.
  - `409 { code: 'two_factor_enabled' }` if it is already on.
- `POST /auth/two-factor/confirm`, body `{ code }`, returns
  `200 { recoveryCodes: string[10] }`.
  - `400 { code: 'two_factor_wrong_code' }`.
  - `409 { code: 'no_enrolment' }` if no secret is waiting.
- `POST /auth/two-factor/recovery-codes`, body `{ password, code }`, returns
  `200 { recoveryCodes }`: new codes, and the old ones void.
  - `400 { code: 'two_factor_wrong_code' }`.
  - `409 { code: 'two_factor_not_enabled' }`.
- **There is no "turn off".** Nobody turns their own off: only another
  administrator resets it (below).

## Administrators: reset someone else's

`POST /users/:id/two-factor/reset`, body `{ reason: Localized }`, returns
`204`. It needs `users.manage` over the person, as the other user routes do.

- The person's authenticator and recovery codes are removed, and every
  session of theirs ends. At their next sign-in they enrol again (if
  required) or sign in with the password alone (if optional).
- `403 { code: 'own_two_factor' }`: never one's own, whatever one holds.
- `409 { code: 'two_factor_not_enabled' }`: they have none.
- `404`: not someone the caller manages, or another client's person.
- `400`: no reason, or text not in the client's languages
  (`language_mismatch`).

The user list and detail (`GET /users`, `GET /users/:id`) are unchanged in
this branch. To show "two-factor: on/off" there, ask me.

## Audit (no secret, code or reason text is ever recorded)

| Action | When |
|---|---|
| `two_factor_enrolled` | It is turned on. |
| `two_factor_reset` | Another administrator resets it. Records `reasonGiven: true`; the reason itself is kept with the person's two-factor record. |
| `two_factor_recovery_code_used` | A recovery code is used. Records how many are left. |
| `two_factor_recovery_codes_renewed` | New recovery codes are made. |
| `sign_in` | `secondFactor: 'totp'` or `'recovery_code'`. |
| `sign_in_failed` | `reason: 'wrong_two_factor_code'`. |

## Server configuration

`TWO_FACTOR_KEY`, at least 32 characters, from the environment or Key
Vault, encrypts the secrets at rest (AES-256-GCM). Without it, two-factor
is unavailable (`503 { code: 'two_factor_unavailable' }`), and those who
must use it cannot sign in. Configure it before deploying.

## Details settled while building (same day)

- The reset also answers `403 { code: 'cannot_manage_higher_access' }`
  when the person holds more than the caller may grant, as the other user
  routes do.
- `POST /auth/two-factor/recovery-codes`: `401 { code: 'wrong_password' }`
  for a wrong password, as enrolment does. The `code` must be from the
  authenticator app (6 digits); a recovery code cannot make new ones.
- `POST /auth/login/two-factor/enrol/confirm`: `code` must be 6 digits
  (`400` otherwise).
- The confirm in settings allows 5 wrong codes, then the waiting secret is
  voided (`409 no_enrolment` after that: start again). A shown secret also
  lapses after 15 minutes.
- Local work: with `TWO_FACTOR_ENFORCEMENT=off` (ignored in production),
  administrators are not made to enrol, so the existing screens keep
  working until yours land. People who turned it on still get the step.

## Added for the screens (coordinator, 5 Dec, 17:10 Beirut)

- `GET /users`, `GET /users/:id` (and the user returned by create and
  update) now carry `twoFactorEnabled: boolean`. Nothing else of it.
- Forgot password does not get around two-factor: setting a new password
  opens no session, and the next sign-in asks for the code as before
  (tested).
- `pnpm db:seed` works with enforcement on: the demo seeds sign their
  people in through the real flow, enrolling those who must, and print
  each enrolled account's `otpauth://` URI once at the end, as the run's
  password is printed, to add to an authenticator app.

## Security review 40 (same day)

- `POST /auth/password/forgot`: someone who must use two-factor and has
  not set it up gets no email (same `202 { ok: true }`). An administrator
  resets their password.
- `POST /auth/invite/check` now also returns `secondFactor: boolean`. When
  true (an emailed "forgot password" link, account with two-factor on),
  show a code field: 6 digits or a recovery code.
- `POST /auth/invite/accept` takes an optional `code`. With
  `secondFactor` true: `401 { code: 'two_factor_code_required' }` without
  it, `401 { code: 'two_factor_failed' }` when wrong (the link stays
  usable; wrong codes count toward the lock). Wording key
  `auth.twoFactor.errors.two_factor_code_required` added.
- A new password never changes two-factor, and ends any sign-in waiting
  for its code.
