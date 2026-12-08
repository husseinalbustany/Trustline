# Two-factor sign-in

A second step at sign-in, with a code from an authenticator app (TOTP), for
the people whose access matters most. The API contract for the screens is
`.branch-backups/contracts/two-factor-contract.md`.

## Who

- **Required** for staff holding any of `users.manage`, `roles.manage`,
  `settings.manage`, `compliance.manage`, `audit.view` or `email.log.view`,
  anywhere (for the whole organization or one unit). These change who has
  access and how the client is set up, or read everything that was done
  or every person's address and what they were emailed (the sent-email
  log, docs/specs/email.md section 8; security review of the API, L1).
- **Optional** for other staff, who may turn it on from their settings.
- **External reviewers** are unchanged: they already get a one-time code by
  email at each sign-in (docs/specs/audit-trail.md, decision 2).
- Every session is opened by `AuthService.openSession`, and only after
  this step where it applies. Single sign-on, when it is built, must decide
  whether the client's identity provider's second factor stands in for it.

Outside production, `TWO_FACTOR_ENFORCEMENT=off` stops requiring it, for
local work and for the tests of everything else. It is ignored when
`NODE_ENV=production`. People who turned it on use it either way.

`pnpm db:seed` signs its demonstration people in through the real sign-in,
so its administrators are enrolled for real and their setup links printed
once. It checks for the key before it builds anything
(`ensureTwoFactorKey`, `apps/api/src/database/seed-sign-in.ts`): with
none set, outside production, it makes a random one and writes it to the
repository's `.env` (ignored by git), so that the API started next opens
what the seed sealed; in production, or with no `.env` to keep it in, it
stops with nothing changed.

## Codes

- TOTP (RFC 6238): HMAC-SHA-1, 30-second steps, 6 digits. Every common
  authenticator app reads the `otpauth://` URI, shown as a QR code.
- A code is accepted one step early or late (clock drift), never two.
- **No replay:** the step of each accepted code is kept, and a code of that
  step or an earlier one is refused, even within its 30 seconds.
- **Recovery codes:** 10 at enrolment, `xxxx-xxxx-xxxx`, letters and digits
  that cannot be misread. Each works once, in place of a code. Shown once.
  New ones (after the password and a code from the app) void the old ones.

## Sign-in

1. Password, as before, with the same lock: 5 failures, 15 minutes.
2. If the person has two-factor on, or must have it, no session is opened.
   The answer is a challenge (10 minutes, 5 wrong codes, once), and the
   failures are not counted back to none.
3. With the challenge, a code (or a recovery code) opens the session. A
   wrong code uses a try of the challenge and counts toward the same lock
   as a wrong password. Locked, even a right code is refused.
4. Someone who must have it and has not set it up gets an enrolment
   challenge instead: a secret is shown once, and its first code turns
   two-factor on and opens the session.

## Turning it off

Nobody turns off their own. Another administrator who may manage the
person (`users.manage` over them, and holding at least what they hold)
resets it, with a reason in the client's languages. The secret is removed,
the recovery codes voided, any pending sign-in ended, and every session of
theirs ends. They are told, in Trustline and by an email they cannot
switch off (`two_factor_reset` notice), without the reason or who reset it. The table refuses a reset recorded as by the person
themselves (`user_two_factor_never_self_reset`).

## At rest

- Each secret is encrypted with AES-256-GCM, under a key derived (HKDF) from
  `TWO_FACTOR_KEY`, a secret of the deployment (Key Vault in Azure), never
  in the database or a log. The client and person are bound in as
  associated data, so a secret copied onto another row does not decrypt.
- Recovery codes are kept as an HMAC under another key derived from it, per
  client. Challenges are kept as hashes.
- Without the key, nobody can enrol or finish a two-factor sign-in (503
  `two_factor_unavailable`), and in production the API does not start.
  Changing it does not void enrolments: it locks every enrolled person out,
  their codes and recovery codes refused (`two_factor_failed`), until the old
  value is put back. Rotating to a new key is not built yet (security review
  46, S6).
- None of the three tables is in a data export: secrets and their hashes,
  of no use outside Trustline.

## Audit

No secret, code or reason text is ever recorded.

| Action | Recorded |
|---|---|
| `two_factor_enrolled` | `during`: `sign_in` or `settings` |
| `two_factor_reset` | by whom; `reasonGiven: true` (the reason is on the person's two-factor record) |
| `two_factor_recovery_code_used` | `codesLeft` |
| `two_factor_recovery_codes_renewed` | |
| `sign_in` | `secondFactor`: `totp` or `recovery_code` |
| `sign_in_failed` | `reason: wrong_two_factor_code` |

## Around it

- **Forgot password** (A2, security review 40) never changes or removes
  two-factor, and opens no session: the next sign-in asks for the code.
  - Someone who must use two-factor and has not set it up gets no link
    (same 202, audited `sent: false, reason: two_factor_not_enrolled`): an
    administrator resets their password. Otherwise the mailbox alone would
    give a password and the enrolment of anyone's authenticator.
  - For an account with two-factor on, the emailed link also takes a code
    from the authenticator or a recovery code (`invite/check` says
    `secondFactor: true`). Missing: 401 `two_factor_code_required`. Wrong:
    401 `two_factor_failed`, counted toward the lock; the link stays usable.
  - Any new password (link of any kind) ends the sign-ins waiting for their
    second step.
- **Ceilings per network address** (security reviews 46, S5 and 47, S2;
  `src/identity/sign-in-limits.ts`). Each route that signs someone in or
  sets a password from a link (`/auth/login`, `/auth/login/code`,
  `/auth/login/two-factor`, its `enrol` and `enrol/confirm`,
  `/auth/invite/accept`) keeps two counts per address, each over 10
  minutes and each route apart from the others:
  - **30 refused requests**: a wrong password or code, an unknown
    organization or address, a challenge or link past its time, a body
    that cannot be read (any 4xx the route answers, the 429 excepted). A
    step that succeeds does not count, so a hospital whose staff share one
    address is not shut out at a change of shift.
  - **300 requests of any kind**, which bounds the password hashing one
    address can ask for.
  - Past either, the route answers 429 `too_many_requests` with
    `Retry-After` before the body is read: the same whatever was sent,
    the right password included. The 401 for a refused sign-in is the
    same for every cause, as before.
  - A refusal is counted when its answer has been sent. Requests sent at
    the same moment are therefore all checked before any is counted, and
    such a burst is held by the 300, not the 30; the lock per account
    (5 wrong attempts) does not depend on either.
  - In memory, per API process, and per address as the proxy setting
    gives it (README, "In front of the web app").
- **The user list** says who has it on (`twoFactorEnabled`), nothing more.
- **Demonstration seeds** sign their people in through the real flow, and
  enrol those who must, as a person would, over the API
  (`src/database/seed-sign-in.ts`). The secrets of the run are printed once
  at the end, as its password is. There is no way to skip the step.

## Known limits

- **First sign-in enrolment trusts the password.** Someone who has an
  un-enrolled administrator's password can enrol their own authenticator
  at that person's next required sign-in. The enrolment is audited, and
  the person cannot then sign in without asking for a reset, which shows
  it. Enrolling administrators promptly after this ships closes the gap.
- Sessions open when this ships continue until they end (8 hours at most).
