# Security review 47: the fixes for reviews 45 and 46, meeting time, seed key, redaction cut-off

Scope: `git diff acbbef9 HEAD -- apps/api apps/web/src deploy` in `/home/user/Trustline`. Read-only, 12 minutes. Everything below comes from reading code and tests: I ran no test and no probe, so nothing was exploited live.

**Verdict:** the review 45 M1 fix is incomplete (M1 below). I found no way through the Caddy portal matcher and no production path to the sign-in limiter's `forget`. One should-fix in each of the emailed-link limit, the sign-in ceiling and the redaction cut-off.

Severity: M must, S should, C could.

## Must

### M1: a no-login mail connection made before today still sends, can still be given to any client, and cannot be switched off
Where:
- `/home/user/Trustline/apps/api/src/email/mail-routes.ts:189-191` and `:222-246`
- `/home/user/Trustline/apps/api/src/platform/platform-tenant-mail.controller.ts:110-119`
- `/home/user/Trustline/apps/api/src/platform/platform-mail.controller.ts:158-159`

Why:
- **Send path.** `login_required` lives only in `assertMailConnection`, called on create and PATCH. `resolve()` holds a connection for `connection_inactive`, `host_not_allowed` or a credential problem, and `credentialProblem` returns null when `credentialEnv === null`. A no-login row already in a production database sends as before.
- **Attach.** `PUT /platform/tenants/:id/mail` checks only `active`. One portal session can still attach any client to such a row, which is review 45 M1 unchanged for that row.
- **Deactivate.** PATCH runs `assertMailConnection(next)` on every change, so `{ "active": false }` on a no-login row answers 400 `login_required` in production. The portal cannot turn it off.
- **Test gap.** `/home/user/Trustline/apps/api/test/mail-connections.e2e-spec.ts:209-215` deactivates the row before switching to production, so this case is not tested.
- **Exposure.** Depends on a no-login row existing; the feature was live from 6 to 8 December and no migration touches such rows.

Fix:
- In `resolve()`, hold a connection with no credential in production (`held: 'login_required'`).
- Refuse it in the client-mail PUT (400).
- Let a PATCH that only sets `active: false` through.
- Run `select id, name, host from mail_connections where credential_env is null` on each production database now.
- Add an e2e case: a row made outside production, then attach, send and deactivate under production.

## Should

### S1: a staff import uses up the client's emailed-link allowance, and one administrator can use it up for everyone
Where:
- `/home/user/Trustline/apps/api/src/identity/reset-links.service.ts:103-121` (`emailedLinkWait`)
- `/home/user/Trustline/apps/api/src/identity/staff-import.service.ts:134`

Why:
- **Import rows are counted.** The limit counts every `sign_in_link_created` row with `byEmail: true` in the last hour. The staff import writes exactly that row per invited person. The comment at `reset-links.service.ts:99-101` says imports have a limit of their own, but the query does not exclude them.
- **Effect.** After an import of 30 or more people with invitations, every `POST /users/:id/invite` that would be emailed answers 429 for up to an hour. Where mail sends, that is all of them.
- **Lock-out by one person.** The client count is not per actor. One `users.manage` holder, even with reach over one unit, can email 3 links to each of 10 people and block every administrator's invitations and resets for the hour, repeatedly.
- **One colleague.** Three links to one person block any other administrator's link to them for an hour, and each voids the person's earlier links.
- **What survives.** Self-service forgot-password is separate, but gives no link to someone who must enrol first or has no password yet.

Fix:
- Mark import rows (`{ source: 'import' }`) and leave them out of the count.
- Add a count per acting administrator (for example 10 an hour) checked before the client's 30.
- Test: an import of 31, then a single reset is allowed.

### S2: thirty sign-ins per address in ten minutes locks out a hospital behind one address
Where: `/home/user/Trustline/apps/api/src/identity/sign-in-limits.ts:6-7` and `:42-46`.

Why:
- **No attacker needed.** Every request counts, right or wrong, and a hospital behind one NAT address shares one count. More than 30 staff signing in within ten minutes at shift change are refused.
- **Cheap to cause.** Anyone sharing that address (guest Wi-Fi, one infected PC, a carrier NAT) keeps the window full with one request every 20 seconds. Refused requests are not counted, so it costs nothing to hold.
- **Origin.** The number was review 46's own example. The effect on an incident-reporting system is what I am flagging.

Fix:
- Two counts per address: a tight one on failed attempts only (30 per 10 minutes), and a loose one on all requests (about 300) to bound the password hashing.
- Or key the tight count on address plus organization.

### S3: a retired redaction key can still replace a row it signed before its cut-off
Where:
- `/home/user/Trustline/apps/api/src/audit/chain-check.service.ts:618-657`
- `/home/user/Trustline/apps/api/src/platform/redact-audit-entry.ts:204`
- the same rule in `/home/user/Trustline/apps/api/scripts/verify-audit-chain.mjs`

Why:
- **What the anchor pins.** The cut-off is anchored through the trail's `audit_entry_redacted` entry. That entry holds `redactionId`, `seq`, `fieldPath`, `orderedBy` and `reason`. Both checks compare only `seq` and `fieldPath`.
- **What it does not pin.** The row's `redacted_body_hash`, `original_body_hash`, `marker`, `operator` and signature are bound to nothing sealed. The row id is not in the signed message either.
- **The attack.** Someone with a retired key and database write access can overwrite a properly anchored row under the same id, with a new signature and a new `redacted_body_hash`. The old entry and its checkpoint still vouch for it.
- **What they gain.** Any entry already redacted under that key can have its whole body rewritten, as long as the masked field keeps a valid marker. `ordered_by` and `reason` can be rewritten too.
- **What holds.** A new row under a new id is refused, because its entry would sit after every checkpoint signed by the cut-off.
- **Caveat.** I did not read the body check at lines 540-600 in full, nor check for a trigger on `audit_redactions`.

Fix:
- Write `originalBodyHash` and `redactedBodyHash` (or the row's signature) into the `audit_entry_redacted` entry.
- Compare them, with `orderedBy` and `reason`, in both checks.
- For a retired key, refuse rows whose entry lacks them, or re-sign old rows with the current key at retirement.

## Could

- **C1. A mistyped retired key id does nothing, silently.** `/home/user/Trustline/apps/api/src/audit/redaction-keys.ts:91-112`. An id with a cut-off that matches no public key is taken as "retired without its key", and the real key goes on signing and checking. Report a problem when such an id has a cut-off, since that is almost certainly a typo.
- **C2. An impossible date may be accepted as a later cut-off.** The same parser checks only the shape. I believe Node reads `2026-02-30T10:00:00Z` as 2 March, which trusts more; I did not run it. Compare `toISOString()` with the input.
- **C3. The seed can add a second `TWO_FACTOR_KEY` line that overrides a real one.** `/home/user/Trustline/apps/api/src/database/seed-sign-in.ts:55-60`. This happens when the process has the variable set empty while `.env` holds a key: the regex matches only an empty assignment, so a new line is appended, and I believe the later line wins on the next load (not run). Refuse when the file already has a non-empty line.
- **C4. The seed leaves `.env` at its existing mode and writes it in place.** Same lines. The file is commonly 0644. `chmod` it to 0600 and write through a temporary file and rename.
- **C5. The seed's guard is `NODE_ENV` alone.** `seed-sign-in.ts:46`. A shell with `NODE_ENV` unset, a checkout `.env` and `DATABASE_URL` pointing at a real database would mint a key the running API does not have. The seed's administrators would then be refused at sign-in. Also refuse when the database already holds a `user_two_factor` row.
- **C6. The Caddy matcher names the three languages.** `/home/user/Trustline/deploy/demo-server/platform/sites/trustline.caddy:27-30`. A fourth locale would put the portal's screens on the internet. Its API stays closed, so no data. Add a check that the list equals `locales` in `/home/user/Trustline/apps/web/src/i18n/config.ts`.

## Decisions (lead, 8 December 2026)

1. M1 is being fixed the same evening on `karim/security-47-m1` (held at send time, refused on attach, deactivation allowed); see the resume notes for whether it was merged. On every production database run `select id, name, host from mail_connections where credential_env is null`.
2. S1 accepted for next session: import rows marked and left out of the count; a count per acting administrator (10 an hour) before the client's 30.
3. S2 accepted for next session, before any production use: a tight count on failed attempts only and a loose one on all requests; the 30 per 10 minutes on every request must not reach a hospital behind one address.
4. S3 accepted for next session: the two body hashes go into the `audit_entry_redacted` entry and both checks compare them with orderedBy and reason. The register stays not for production.
5. C1 to C6 next session.

## Sound

- **Caddy portal matcher.**
  - Caddy's `path` matcher is documented as case-insensitive and applied after decoding, cleaning and merging slashes. That covers case, `%2f`, `%2e%2e`, `//` and trailing dots.
  - `respond` is ordered before `reverse_proxy`.
  - An empty `PLATFORM_ALLOWED_IPS` leaves `0.0.0.0/32`, so nobody is allowed.
  - `remote_ip` is the connecting address, not a header.
- **Next.js side of the portal.**
  - `/home/user/Trustline/apps/web/src/proxy.ts` redirects a path with no locale; it does not rewrite. `/platform` becomes `/en/platform`, which is closed.
  - The only rewrite is `/api/:path*`.
  - All ten portal controllers are under `platform/...`, and the web calls only `/platform...` through `platformApi`.
  - There are no server actions (`use server` appears nowhere in `apps/web/src`), and no pages router, so no `/_next/data`.
  - RSC requests use the page's own path, so they are matched.
- **Port 8081.** Published as `127.0.0.1:8081:8081` only; Caddy has no other new port.
- **`forget` on the sign-in limiter.** Called only from the test setup and from `seedSignIn`, which runs in the seed's own process. No route or API module reaches it. The demo seed scripts run a separate container with `NODE_ENV=production`.
- **Limiter key.** `clientKey(req.ip)` under `trust proxy` hops (default 1). Both Caddy files overwrite `X-Forwarded-For` with `{remote_host}`. No header is read by the limiter, and it counts before the body is parsed on all six routes.
- **Recovery-code renewal (0154).**
  - The lock is read `FOR UPDATE` first, so parallel guesses are serialized.
  - A wrong or malformed code is counted on `user_two_factor`, which the password check does not reset.
  - The fifth locks for 15 minutes, ends the guessing session and is audited.
  - The refusal is thrown after commit, so the count stays.
  - The migration widens no grant.
- **Sessions on enrolment and role change.** Enrolling in settings revokes the person's other sessions inside `withTenant`. `setRoles` and the role editor compare who owes enrolment before and after, end sessions and challenges of the newly owing, and audit it.
- **Reset link by email only.** Where mail sends, every link is emailed and never returned. Otherwise it is emailed only for someone with two-factor on, owing it, or reset in the last 24 hours. The limit is checked before a link is made, under an advisory lock, and counted in the tenant's own audit rows.
- **Boot check and unreadable secret.** Production refuses to start without the key. A secret that cannot be opened is a refused code and a log line with no value.
- **Review 45 small fixes.** Ports limited to 25, 465, 587 and 2525. The added non-public ranges are present. `client_deleted` is answered on the PUT and the test send.
- **Meeting time.**
  - Strict `HH:mm` pattern, nullable.
  - A nullable `time` column on a table already under tenant isolation; no grant change.
  - In the export allowlist (`/home/user/Trustline/apps/api/src/exports/coverage-columns.ts:119`).
  - Included in the signed minutes content when set, so earlier signatures keep their hash.
- **Cut-off rule otherwise.**
  - Checkpoint time is inside the checkpoint's signed message.
  - Only checkpoints with a valid signature anchor.
  - A missing or unreadable cut-off stops a production start.
  - The script fails closed on an unreadable `retiredAt`.
- **Secrets.** None seen in the files I read.

## Could not check

- The Caddy matcher against a running Caddy 2.11.9: no curl run of case, encoding, dot and slash variants.
- Whether Docker on the demo host lets a same-network neighbour reach the container's 8081 directly (older engines did).
- Whether a meeting's time can be changed after the chair has signed, and the web screens.
- Other ways a person gains a two-factor permission without `setRoles` or the role editor (staff import re-run, job roles), and whether `owingEnrolment`'s SQL matches `twoFactorRequired` at sign-in.
- Enrolment at sign-in (`confirmLoginEnrolment`): whether it ends the person's other sessions. The diff changes only the settings path.
- A connection delete route, which would soften M1.
- The e2e suites, timing of refusals, and several API processes (the limiters are per process).
- The Azure and Compose redaction scripts, and the fintech seed files.
