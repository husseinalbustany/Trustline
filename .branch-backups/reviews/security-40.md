# Security review 40: forgot password (A2)

Scope: API `88dd90c` (karim/forgot-password), web `24aae5e`
(maya/forgot-password), contract `.branch-backups/contracts/forgot-password-contract.md`.
I also read `hadi/two-factor` (6a213d5, not merged) for the 2FA interaction.
This was a read-only review. `test/forgot-password.e2e-spec.ts` passes (5/5).
I wrote a timing probe in the scratchpad. It is not committed. Results are below.
Severity: must / should / could.

## Findings

### M1 (must): the email address goes into URLs, and from there into the HTTP logs

The web puts the address in the query string in three places:

- `apps/web/src/components/auth/login-form.tsx:266-275`: the "Forgot your
  password?" link builds `/{lang}/forgot-password?org=..&email=..`.
- `apps/web/src/components/auth/forgot-form.tsx:67-73`: `loginHref(sent.org, sent.email)`
  builds `/{lang}/login?org=..&email=..`.
- `apps/web/src/components/auth/invite-form.tsx:80`: after a reset it goes to
  `/{lang}/login?org=..&email=..&reset=1`. This URL also records that this
  address has just reset its password.

Both pages read `?email=` back in (`forgot-form.tsx:39`, `login-form.tsx:74`).
The full request URL, query included, is logged:
`deploy/azure/main.bicep:678` enables `AppServiceHTTPLogs`, which records
the URI query and the Referer. Same-origin API calls from the login page also
carry `Referer: …/login?email=…` (the policy is `strict-origin-when-cross-origin`).
The address also stays in browser history and address-bar autocomplete on
shared ward workstations. That is the kind of leak the brief rules out.

Smallest fix: keep `org` in the query, since it is not personal. Carry the
address in `sessionStorage` under one key. The receiving page reads it once
and deletes it. Do not read `?email=` at all. Put `reset=1` in the
same one-shot storage, or use `?changed=1` without the address.

### M2 (must): response time shows whether the organization and the account exist

`auth.controller.ts:162-174` awaits `AuthService.forgotPassword`
(`auth.service.ts:250-272`) before it answers. Only the email is sent after
the answer. The amount of database work differs by case:

- unknown organization: one select;
- unknown address: one transaction with one `SELECT … FOR UPDATE`;
- eligible account: also a count, an audit insert, a void update, a token
  insert, an `email_queue` insert and a write commit.

I measured it in-process on the local stack, 30 requests per case, rate
limiter cleared between requests:

| case | min | median |
|---|---|---|
| unknown organization | 2.2 ms | 5.3 ms |
| unknown address | 3.9 ms | 11.3 ms |
| eligible account | 8.8 ms | 19.5 ms |

The gap is systematic. A handful of samples per address separates the
cases, even over a network. The 20/hour IP limit does not stop this: an
IPv6 /48 gives 256 allowances, and a botnet gives more. The row lock also
makes concurrent requests for a real account queue behind each other,
while requests for an unknown address do not. Commit message and contract
both claim "neither the reply nor its timing tells". No test checks timing.

Smallest fix: answer before any lookup. In the controller, do the rate
limit, the schema check and `assertCanSendLinks()`, then return 202. Run
`forgotPassword` and `dispatch` together after the response, inside a
`.catch`, using `setImmediate` or `res.on('close')`. A failure while
handling a real account then cannot turn into a 500 that only real
accounts get. Add a case to a file in `TIMING_FILES` that compares
unknown address against eligible account.

### M3 (must before `hadi/two-factor` merges): email alone takes over an admin who must use 2FA but has not enrolled

On `hadi/two-factor`, `login` sends anyone whose roles require 2FA but who
has not enrolled to `twoFactor: 'enrol'`. `startLoginEnrolment` and
`confirmLoginEnrolment` then let whoever holds the password enrol their own
authenticator and get a session. Combined with A2: control of the mailbox
gives a password reset, then enrolment of the attacker's TOTP, then an
administrator session. After that the real owner is locked out of 2FA too.

Smallest fix: in `forgotPassword`, send nothing (still 202, audited
`sent: false, reason`) when `twoFactorRequired(kind, permissions) && !enabled`.
That person needs an administrator. See Decisions.

The same branch has a second gap: `acceptInvite` does not void open
`two_factor_challenges`. A `verify` or `enrol` challenge issued against the
old password stays usable for `CHALLENGE_MINUTES` after the reset. Add
`update two_factor_challenges set used_at = now() where user_id = … and used_at is null`
next to the session revocation at `auth.service.ts:1074`.

### S1 (should): no per-hospital ceiling, unbounded audit rows, quota can be burned silently

`auth.service.ts:233, 261-267`.

- There is no ceiling per hospital. The public form has one
  (`PUBLIC_REPORTS_PER_HOSPITAL_PER_HOUR`). Someone with many addresses can
  make every staff member of a hospital get 3 emails an hour, if they know
  the email addresses.
- Every request for an eligible account writes a
  `password_reset_requested` audit row, including the `sent: false` ones.
  That is unbounded growth of the hospital's sealed audit log.
- The email is sent on `res.on('finish')`, which does not fire if the
  client drops the connection. The link is then created and counted, but no
  email goes out, and the `email_queue` row stays `sending`. Three dropped
  requests use up the victim's hourly allowance and no email ever reaches
  them.

Fix:
- Add an hourly ceiling per tenant, counted in the database or in memory,
  answered with 202 silently and not 429 (otherwise it says the organization
  exists).
- Audit at most one `sent: false` per account per hour.
- Use `'close'` rather than `'finish'`. This is solved anyway if M2 moves the
  work after the response.

### S2 (should): the person is not told their password was changed

`acceptInvite` (`auth.service.ts:1035-1095`) sends no security notice.
Signing-PIN changes already get one that cannot be switched off
(`SecurityNotices.tell`). Add `password_changed` (in-app plus email, cannot
be switched off) for every `password_set`, and say so on the reset screen.
If someone else used the link, for example through a shared or forwarded
mailbox, the owner learns about it.

### C1 (could): anyone who knows the address can void an administrator's link

`createInvite` calls `voidInvites`, which sets `used_at` on every unused
token of the user, whatever its purpose. A `forgot` request for an active
user therefore cancels a `password_reset_by_email` link that an
administrator has just sent. Either void only `password_reset_self` tokens
at this point, or accept the behaviour (newest link wins) and write it into
the contract.

### C2 (could): password policy is length only

`acceptSchema` checks `MIN_PASSWORD_LENGTH = 12` and nothing else. There is
no common or breached password list, and no check against reusing the
current password or using the email address. This is the same as
invitations and admin resets, so it is not a regression. If the policy is
tightened, do it in one shared function for all three paths.

## Checked and sound

- Status and body: 202 `{ok:true}` for unknown organization, unknown
  address and every ineligible account. The test also compares header keys.
  429 depends only on the network address, and 503 `link_not_sent` is
  global, so neither depends on the account. 400 depends only on the shape
  of the body. Strict schema (`z.strictObject`), identifier checks.
- Token: 32 random bytes (base64url). Only SHA-256 is stored
  (`hashToken`). It travels in the URL fragment, never the query. The
  logger prints only the tenant id.
- Expiry 30 minutes. Single use is enforced by a conditional `UPDATE … RETURNING`.
  A newer link voids older ones. Links are refused for disabled accounts
  and when issued before a client reset (`issuedBeforeReset`). Disabling a
  user voids links.
- On reset every session is revoked and the lock is cleared. The person is
  not signed in, so the second factor is still asked at sign-in.
- Tenant scoping: `findTenant` (an SSO client counts as not existing),
  then `withTenant`. The email lookup runs under RLS with
  `unique(tenant_id, email)`. `user_tokens` has `tenantIsolation()` and a
  composite FK `(tenant_id, user_id)`. No migration, no grant changes.
- Eligibility: staff only, `active`, with a password. External reviewers,
  invited and disabled accounts get nothing (tested).
- Per-account limit is counted in the database under the row lock, so it
  holds across processes. The per-IP limit keys on `clientKey(req.ip)` (IPv6 /56).
- Email link: `config.webBaseUrl`, never the Host header. Locale comes from
  user and tenant settings. After reset the web goes to a fixed path, so
  there is no open redirect.
- Audit: `password_reset_requested {sent}` with IP and no actor, then
  `password_set {purpose: password_reset_self}`. No personal data in `changes`.
- Web: 429, 503 and 400 are handled with their own wording. The
  confirmation is the same for every address.

## Could not check

- Timing over the real network, and through the App Service front end. I
  measured in-process only.
- Behaviour with several API processes. The in-memory IP limiter is known
  to be per process.
- `hadi/two-factor` in its final form. The findings refer to `6a213d5`.

## Decisions

1. **The reply stays uniform, including timing.** Do no lookups before the
   202 (M2). Any per-tenant ceiling answers silently.
2. **Self-reset never weakens or removes a second factor.** Resetting a
   password never touches TOTP or recovery codes. Only an administrator's
   `POST /users/:id/two-factor/reset` does that, and that is the way back
   for someone who lost both the password and the authenticator.
3. **Accounts with 2FA enabled:** reset by email is allowed and signs
   nobody in. The code is still asked at the next sign-in. Recommended
   next step: ask for a TOTP or recovery code on `invite/accept` for
   `password_reset_self` as well. Otherwise someone with only the mailbox
   can change the password and end the owner's sessions, even though they
   cannot get in.
4. **Accounts that must use 2FA and have not enrolled:** no self-service
   reset. Nothing is sent, the answer is the same, the audit records it,
   and an administrator handles it (M3). Enrolling at sign-in straight
   after an email reset is the takeover path.
5. **The assistant's memory is kept on self-reset.** Unlike an admin-handed
   link (review 23 M1), the link went to the person's own mailbox, which is
   the account's recovery anchor. This holds only once decisions 3 and 4
   are in place for privileged accounts.
6. **Email addresses never go into URLs** on the auth pages (M1). Only the
   organization identifier may.
