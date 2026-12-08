# Security review 46: two-factor sign-in and password recovery as a whole

Scope: HEAD `acbbef9` on `claude/wonderful-mendel-bb1urc`. I read `apps/api/src/identity/` (auth, two-factor, reset links, users, session guard, notices), `apps/api/src/security/totp.ts`, migrations 0141, 0143 and 0144, the web forms under `apps/web/src/components/auth/` and `components/admin/two-factor-reset.tsx`, and `ce2ba0c`. Read-only; nothing was changed.

Specs run and passing: `test/two-factor.e2e-spec.ts` (23/23), `test/forgot-password.e2e-spec.ts`, `src/security/totp.spec.ts`, `src/database/tenant-isolation.spec.ts`.

Findings come from reading code and tests. I wrote no probe, so nothing below was exploited live. `security-40.md` is the forgot-password review; there is no earlier saved review of two-factor itself.

Severity: M must, S should, C could.

**Verdict:** I found no way to open a session without the second factor at sign-in. The gaps are around it: one unthrottled code check (M1), and sessions that outlive a change in what the person must have (S1, S2).

## Must

### M1: new recovery codes can be had by guessing the 6-digit code without limit

`/home/user/Trustline/apps/api/src/identity/auth.service.ts:734-750` (`renewRecoveryCodes`), route at `auth.controller.ts:366-373`.

- **What is wrong:** a wrong code returns `'wrong'` (400 `two_factor_wrong_code`) and nothing is counted: no `countFailure`, no challenge try, no limiter.
- **Why a shared counter would not help as written:** each call first runs `confirmPassword`, and a right password sets `failedAttempts: 0, lockedUntil: null` (`auth.service.ts:1006-1011`).
- **Who can use it:** someone holding a live session and the password but not the authenticator. That is what a relay-phishing page captures, and also any session opened before the person enrolled (S2).
- **What they gain:** ten fresh recovery codes, so sign-in at will after the 8-hour session ends. The owner's codes are voided and the owner is not told.
- **Cost:** three codes are valid at a time (`WINDOW = 1`), so about 333,000 tries on average. scrypt per try bounds the rate, but several parallel requests fit inside one session's life.
- **Test coverage:** none. `two-factor.e2e-spec.ts:316-340` tries a wrong password, never a wrong code.

Fix:
- Count wrong codes here on a counter the password check does not reset, for example `user_two_factor.failed_attempts` and `locked_until`: 5 wrong, 15 minutes.
- At the lock, end the session the guesses came from, as `signing_pin_locked` does (`auth.service.ts:1038-1050`).
- Send the person a notice they cannot switch off when codes are renewed (see S4).
- Add a test: six wrong codes, then the right one is refused.

## Should

### S1: a session never has to have passed the second factor

`session.guard.ts:78-84`, `auth.service.ts:799-827` (`resolve`), `schema.ts:426,438` (`sessions.method` is only `password` or `sso`).

- `twoFactorRequired` is asked only in `login` (`auth.service.ts:534`) and in `forgotPassword`. The session row does not record whether a second factor was given.
- `PUT /users/:id/roles` (`users.controller.ts:568-606`) and the role editor in `roles.controller.ts` neither end sessions nor mark them.
- So a person signed in with a password alone who is given `users.manage`, `roles.manage`, `settings.manage`, `audit.view` or the others uses it on the next request, for up to 8 hours. This answers the brief's question: no, the next request is not forced to enrol.
- The web does not ask either: `required` is only read on the preferences panel (`two-factor-settings.tsx`).
- The spec's "Known limits" names this only for the day the feature ships.

Fix:
- Add `second_factor` to `sessions` (`totp`, `recovery_code`, `email_code`, null), written by `openSession`.
- In `resolve` or the guard, when `twoFactorRequired(kind, permissions)` and the session has none, answer 403 `two_factor_enrolment_required` on everything except `/auth/me`, `/auth/logout` and `/auth/two-factor/*`.
- Let confirming enrolment in settings mark the current session.
- Simpler alternative: end the person's sessions when a role change makes two-factor newly required for them.

### S2: turning two-factor on leaves the person's other sessions alive

`auth.service.ts:718-731` (`confirmOwnEnrolment`). The spec's own helper keeps using the cookie from before enrolment (`two-factor.e2e-spec.ts:316-333`). Someone already holding a password-only session keeps it for up to 8 hours, and can use it for M1.

Fix: on `outcome === 'ok'`, revoke every session of the person except the current one, as `setSigningPin` does (`auth.service.ts:1153-1163`).

### S3: one administrator can sign in as a peer through a reset plus a handed link

`users.controller.ts:765-793` (reset) and `users.controller.ts:652-678` (`POST /users/:id/invite` without `sendByEmail`).

- The same `users.manage` holder can reset a peer's two-factor and then take a `password_reset` link shown on screen.
- With both they set the password, enrol their own authenticator at sign-in, and act as that person, signatures included.
- Both steps are audited and the person gets two notices, but nothing prevents it.
- The handed link is already refused for chat-assistant users (review 22 M3). This is the same reasoning.

Fix: in `invite`, force `byEmail = true` for `password_reset` when the person has two-factor on, or their roles require it, or it was reset recently. The link then never reaches the administrator. Keep the handed link for first invitations only.

### S4: the person is not told of the events that show their second factor is under attack

`SecurityNotices` covers only `password_changed` and `two_factor_reset` (`security-notices.service.ts:8-13`). There is no notice for:

- **Enrolment** (`auth.service.ts:692, 722`). The spec's known limit, where whoever has an un-enrolled administrator's password enrols their own app, would be seen within minutes instead of at the owner's next sign-in.
- **A recovery code used** (`auth.service.ts:640, 1312`).
- **Recovery codes renewed** (`auth.service.ts:744`).
- **A lock caused by wrong second-factor codes** (`countFailure`, `auth.service.ts:596-610`). A wrong code after a right password means the password is known to someone else. The lock is 5 tries per 15 minutes for ever, about 480 guesses a day at 3 in a million each: roughly 4% a month for an unnoticed attacker.

Fix: four notice kinds, `always`, in the app and by email, through `SecurityNotices.tell` in the same transactions. Consider a lock that lengthens after repeated second-factor locks.

### S5: sign-in has no ceiling per network address or per client

`auth.controller.ts:92-182`. Only `password/forgot` has a `RateLimiter`. Review 3 noted this and it is still open.

- **Password spraying:** one address can try five passwords against every account of a hospital each 15 minutes.
- **Denial of service:** every `/auth/login` call runs scrypt at N=2^17 (`passwords.ts:4`, about 128 MB and a third of a second) on the 4-thread libuv pool, including for unknown organizations (`burnTime`). About 15 requests a second from anywhere holds up every sign-in and every password-confirmed signature.

Fix:
- A `RateLimiter` per `clientKey(req.ip)` on `login`, `login/two-factor`, `login/two-factor/enrol`, `enrol/confirm`, `login/code` and `invite/accept`. For example 30 per 10 minutes, answering 429 whatever the body.
- A ceiling per organization identifier, also answered 429 whether or not the organization exists.

### S6: `TWO_FACTOR_KEY` has no boot check and no rotation path

`security/totp.ts:24-56`, `main.ts:36-59`.

- **No boot check:** production refuses to start without the audit, export and storage keys, but not without `TWO_FACTOR_KEY`. The API starts and every administrator gets 503 at sign-in.
- **No rotation:** the format is `v1.` with one key and no key id. The docs say changing the key "voids every enrolment" (`deploy/azure/README.md:216`, `.env.example`). In the code it does not void anything:
  - `openSecret` throws on the GCM tag, so each enrolled person gets a 500 after a right password.
  - Recovery codes stop matching because their HMAC key changed.
  - Forgot-password asks for a code that cannot pass.
  - Reset needs another administrator, who is locked out the same way.
- A leaked key therefore cannot be replaced without locking every client's administrators out. The way back is hand-written SQL as the owner role.

Fix:
- Refuse to start in production when `twoFactorAvailable()` is false.
- Accept `TWO_FACTOR_PREVIOUS_KEYS`, put a key id in the sealed format (`v2.<kid>.`), open with any listed key and re-seal with the current one on the next successful code.
- Re-hash recovery codes on use, or void them and ask for renewal.
- Catch a failed open and answer `two_factor_failed`, not 500.
- Correct the README wording.

### S7: no audited way back when a client's only administrator loses the authenticator

`users.controller.ts:785` refuses self-reset, correctly. `src/platform/` has no two-factor route, and `POST /platform/tenants/:id/administrators` refuses once an administrator exists (`platform-tenants.controller.ts:448`). The same holds if all administrators are locked out. The only remedy is direct SQL, unaudited in the client's trail, as `seed-fintech.ts:476-497` does.

Fix: a platform route that resets one named person's two-factor with a reason, writes `two_factor_reset` with no client actor into the client's audit trail and the platform audit, tells the person, and ends their sessions. See Decision 3 for whether it needs two platform administrators.

### S8 (outside `identity/`, for a decision): platform administrators sign in with a password alone

`src/platform/platform-auth.service.ts:31-70`. This account creates clients and their first administrator and sets mail routes, which every emailed link travels through. It has the weakest sign-in in the system and no per-address limit. Reuse `TwoFactorService` for `platform_admins` and require it always.

## Could

- **C1. The reset reason cannot be read or proved.** It sits in `user_two_factor.reset_reason`; no route returns it, the next reset overwrites it (`two-factor.service.ts:285-287`), and the sealed audit entry holds only `reasonGiven: true` (`users.controller.ts:790`). Show it to holders of `audit.view` on the person's page and put a SHA-256 of it in the audit entry, or keep a reset history table.
- **C2. `acceptInvite` records no network address.** `countFailure(..., null)` at `auth.service.ts:1309`, and the `password_set` audit at `1357-1365`. Pass `req.ip` from `auth.controller.ts:269-275`.
- **C3. `two_factor_challenges` rows are never removed.** The app role has no DELETE and no job purges them. Have `issueChallenge` or the nightly job delete rows expired more than a day, through an owner-side function, or grant DELETE restricted to expired rows.
- **C4. A stale pending secret stays in the row.** It remains encrypted after its 15 minutes until overwritten (`two-factor.service.ts:189-190`). Null it when found stale.
- **C5. Timing at sign-in was not measured.**
  - A known account with a wrong password does one more transaction than an unknown address: a row lock, an update and an audit insert (`auth.service.ts:449-491`).
  - Review 40 M2 measured a gap of that size on forgot-password.
  - scrypt noise hides more of it here, but no test covers it.
  - Add a case to a file in `TIMING_FILES`, or pad refusals to a fixed step as the public form does.
- **C6. Demo seeds print each enrolled `otpauth://` URI to stdout** (`seed-sign-in.ts`, `printEnrolled`). These are invented people, but the demo server is on the internet and its seed output lands in terminal scrollback and any captured log. Write them to the 0600 passwords file instead.
- **C7. `TWO_FACTOR_ENFORCEMENT=off` is silent outside production.** A staging copy with real data and `NODE_ENV` unset has no enforcement and no Secure cookie flag. Log a warning at boot when enforcement is off.
- **C8. "Email a reset link" has no limit per person** (`users.controller.ts:621-700`). Each call voids every earlier link, including one the person asked for themselves. A small per-target limit would stop an administrator mail-bombing a colleague.

## Decisions (lead, 8 December 2026)

1. M1 fixed now: wrong codes at recovery-code renewal are counted on a counter the password check does not reset (5 wrong, 15 minutes), and the session is ended at the lock.
2. S1: for now a role change that newly requires two-factor ends that person's sessions. The per-session `second_factor` mark and the block are next session.
3. S2 fixed now: enrolling ends the person's other sessions.
4. S3 fixed now: a reset link for a person who has two-factor on, must use it, or was reset in the last 24 hours is emailed only, never shown.
5. S5 fixed now: a ceiling per network address on the sign-in routes (30 per 10 minutes, 429).
6. S6: the boot check and a clean `two_factor_failed` instead of a 500 are fixed now. Key rotation is next session.
7. S4 (four notices), S7 (platform reset of a sole administrator) and S8 (two-factor for platform administrators, always required) are the first jobs next session; S8 first because of review 45 M1 and M2.
8. C2, C4, C6, C7 fixed now. C1, C3, C5, C8 next session (C8 is covered by review 45 S2).
9. The forgot-password ceiling per hospital stands (review 40 S1). First-sign-in enrolment trusting the password is accepted only once the S4 enrolment notice exists.

### The reviewer's questions


1. **Does a role change that newly requires two-factor end the person's sessions, or block the session until they enrol?** (S1) I recommend the block, since it also covers sessions from before the feature shipped.
2. **May an administrator still be handed a reset link for a peer who must use two-factor?** (S3) I recommend email only.
3. **Who resets a sole administrator?** (S7) A platform route with a reason and both audit trails, or a documented, signed manual procedure. Should it need two platform administrators?
4. **Key rotation for `TWO_FACTOR_KEY`** (S6). Build the previous-keys list now, or record that a leaked key means every administrator re-enrols through item 3. The second option does not work today.
5. **Reset plus handed link stays possible for non-privileged staff** who chose two-factor. Accept, as review 22 did for passwords, or widen S3's fix to anyone with it on.
6. **The hospital ceiling on forgot-password** (30 an hour, silent) lets someone with about ten staff addresses and two networks deny self-service reset to a whole hospital. Review 40 S1 chose this. Confirm it stands, or alert the client's administrators when the ceiling is hit.
7. **First-sign-in enrolment trusts the password** (spec, "Known limits"). Accept it only with the S4 enrolment notice.
8. **Platform administrators' second factor** (S8): schedule it.

## Sound

- **Session issuance.** `openSession` is the only writer of `sessions`. Its four callers are plain login (only when two-factor is neither on nor required), the email-code step, the TOTP step and enrolment confirm. `acceptInvite` and every link path sign nobody in.
- **Enforcement is in the API.** `login` returns a challenge and sets no cookie. A right password does not clear the failure count; the spec tests it.
- **Challenge.**
  - 32 random bytes, stored only as SHA-256.
  - Bound to tenant, person, purpose and client. A `verify` challenge is refused at the enrol routes and the reverse.
  - 10 minutes, 5 tries, single use, read under a row lock, one live per person.
  - Looked up under the tenant from `org` with RLS; the other-hospital case is tested.
  - Ended on a new password and on reset.
  - The web keeps it in component state only.
- **TOTP.** ±1 step, every candidate compared in constant time. A step at or below `lastUsedStep` is refused across sign-in, renewal and set-password, under a row lock.
- **Enrolment secret.** 20 random bytes, pending for 15 minutes with 5 tries, replaced by a new request.
- **Recovery codes.** About 59 bits, stored as a keyed HMAC per tenant, claimed by a conditional `UPDATE ... RETURNING`. Renewal takes only an authenticator code, never a recovery code. Voided on renewal and on reset.
- **Secrets at rest.** AES-256-GCM with a fresh IV, tenant and user ids as associated data, HKDF-separated keys. No route returns the secret after enrolment (tested). Not in exports. Audit entries carry no secret, code or reason text. The email log keeps address and subject, never the link. Nothing in `totp.ts` or the service logs.
- **Admin reset.**
  - Needs a session, `users.manage` and `assertCanManage` (reach, and no higher access than the actor).
  - 404 across hospitals.
  - Self-reset refused in code and by the check constraint `user_two_factor_never_self_reset`.
  - Strict body with a localized reason checked by `fitsLanguages`.
  - Sessions and challenges ended; audited; the person told by an `always` email. All tested.
- **Forgot password.**
  - 202 before any lookup, with a timing test.
  - Limits per account and per client counted in the database; per address in memory on a /56.
  - No link for an account that must enrol first (audited once an hour).
  - A self-requested link on a two-factor account needs a code, counted toward the lock, and the link survives a wrong one.
  - Token only as a hash, in the URL fragment, 30 minutes, single use.
  - A new password ends sessions and challenges and sends `password_changed`.
- **Uniform refusals at sign-in.** 401 with no code for unknown organization, unknown address, wrong password and a locked account with the right password. `two_factor_failed` for every second-step failure.
- **Cookies and CSRF.** HttpOnly, SameSite=Strict, Secure in production. Bodies are JSON only and there is no CORS grant, so a cross-site form cannot reach these routes.
- **Email addresses in URLs.** Only `org` and `changed=1` go in the query; the address goes through one-shot storage (review 40 M1 closed).
- **Migrations.**
  - 0143: RLS and `tenant_isolation` on all three tables, composite foreign keys `(tenant_id, user_id)`, SELECT/INSERT/UPDATE only for `trustline_app`, no DELETE, nothing for the platform role.
  - 0141 and 0144: add notice kinds and keep every earlier kind in the constraint. No grant widened.
- **`ce2ba0c`.** Strict options schema; refused before a link is made when mail cannot go; the token is never in the response; audited with `byEmail`. An administrator cannot change a person's address (`updateSchema` has no `email`), so the email cannot be redirected.
- **`TWO_FACTOR_ENFORCEMENT`** is ignored when `NODE_ENV=production`. The compose file and the Bicep template both set production and supply the key.

## Could not check

- Timing over a real network, and behaviour with several API processes (the in-memory limiters are per process).
- The screens in a browser. I read the components only.
- Whether `always` notices still go out when a client's email is switched off.
- Client removal (`890d8a0`) against the three new tables.
- The mobile client's handling of the challenge and recovery codes.
