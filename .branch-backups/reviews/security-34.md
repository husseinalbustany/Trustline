# Decisions: all recommendations taken (2 Dec)

## Security review 34: industry profiles stage 1, cardholder-data guard, production packaging

I read the scoped files at HEAD 371ffa8 and ran `test/industry-profiles.e2e-spec.ts` and `src/security/card-numbers.spec.ts` (10/10 pass). I ran two scratch probes in /tmp/claude-0/-home-user-Trustline/27e57dce-c135-50c8-8f6c-7e38b18410e5/scratchpad/: `cn.mjs` copies the guard's regex and Luhn logic exactly, and `ex.cjs` is a plain Express 5.3.0 routing check. I changed no repository files. I did not read `/home/user/Trustline/.env` (permission refused), and I did not need it.

### High

**H1. On Azure, the public web app (and the API) can read the database owner's credentials from Key Vault. A compromise of either one reaches the database as owner.**
- **Where:** `/home/user/Trustline/deploy/azure/main.bicep`
  - :94-97 creates one user-assigned identity.
  - :284 (api) and :347 (web) both use it.
  - :239-247 grants it **Key Vault Secrets User on the whole vault**.
- **What the vault holds:** `/home/user/Trustline/deploy/azure/bootstrap.sh:71-75` writes `postgres-admin-password` and `database-url-owner` into that same vault.
- **Network path:** both apps sit in the `apps` subnet with `vnetRouteAllEnabled` (:275-276). No NSG stops that subnet reaching PostgreSQL on 5432.
- **Scenario:** an SSRF or RCE in Next.js (web), or in the API's unsandboxed Chromium (M4), calls the App Service identity endpoint. With the resulting token it reads `database-url-owner` and connects as owner. That gives every row, ignores RLS, and allows audit rows to be rewritten.
- **The docs say the opposite:** README "Settings" states "The owner URL is never given to the running API".
- **Fix:**
  - Give each app its own identity. Web gets AcrPull only and no vault role.
  - Scope the API's Key Vault Secrets User role to each of its secrets (role assignments on `vaults/secrets/<name>`).
  - Keep the owner URL and admin password in a separate vault that only deployers and the job identity can read.
  - Put web and API in separate subnets, with an NSG on the postgres subnet allowing 5432 only from the API and jobs subnets.

### Medium

**M1. Card numbers in common formats get past the guard.**
- **Where:** `/home/user/Trustline/apps/api/src/security/card-numbers.ts:11` (`/\d(?:[ -]?\d)*/g`) and :35-40.
- **Missed (probe results):**
  - `4111  1111 1111 1111` (double space)
  - `4111.1111.1111.1111`, `4111/…`, `4111_…`, `4111–…` (en dash)
  - non-breaking space between groups (common when pasting from documents or email)
  - zero-width space between digits
  - Arabic-Indic or fullwidth digits
  - a number with digits next to it: `4111111111111111 123` (card number then CVV), `4111 1111 1111 1111 12/28` (expiry), `ref 7 4111 1111 1111 1111`. These form one run longer than 19 digits, so the run is rejected as a whole.
- **Why it matters:** these are accidental entries, not deliberate evasion. A refused user who retypes with different spacing gets through.
- **Fix:**
  - First normalise with NFKC, map any Unicode decimal digit (`\p{Nd}`) to 0-9, and remove invisible format characters (`\p{Cf}`).
  - Accept 1-2 separators from `[\s .\-_/–—]` between digits.
  - For runs longer than 19 digits, also test every 13-19 digit window that starts and ends on a group boundary.

**M2. Most places where text is written are not covered, and one route writes an incident comment around the guard.**
- **Where:** `/home/user/Trustline/apps/api/src/security/card-number-guard.interceptor.ts:13,16` matches only `/incidents`, `/actions`, `/public/reporting/:slug` and `/public/follow-up/:slug/comments`.
- **Not covered:**
  - Investigations: timeline, notes, whys, causes, the RCA report, titles (`investigations/*.controller.ts`). This is where a card-compromise investigation would be written up.
  - Actions under `/investigations/actions/*` and `/risks/actions/*`, including corrections.
  - Risks and risk assessments.
  - Committee minutes and agenda items.
  - Policy document imports and drafting.
  - AI assistant messages. These are stored verbatim at `assistant/assistant.service.ts:307`; only the copy sent to the model is redacted.
- **Direct bypass of a covered surface:** `POST /ai/assistant/actions/:id/confirm` with `{"body":"…4111111111111111…"}` (`assistant/assistant.controller.ts:103-112`, then `assistant.service.ts:440`) creates an **incident comment** with the text the user edited, and the guard never sees it.
- **Fix:** check in the service layer for every free-text write, for example `assertNoCardNumber(auth, ...texts)` in the services. Or apply the interceptor to all signed-in writes when `profile.cardNumberGuard` is on, together with the M3 fix.

**M3. Random IDs trigger the guard: about 1 in 450 is refused as a card number.**
- **Where:** `card-number-guard.interceptor.ts:35` checks the raw body, so it also scans `orgUnitId`, `categoryId`, assignee IDs and so on.
- **Probe:** 1,000,000 random UUIDv4 values gave a 0.22% false-positive rate. Hex groups made only of digits, joined by hyphens, form a 13-19 digit Luhn-valid run.
- **Impact:** an org unit, category, user or incident whose ID matches makes every incident or action write that references it fail with `card_number_detected`, permanently. A client with about 200 IDs has roughly a 35% chance of at least one.
- **Fix:** run the check on the free-text fields after schema parsing. Failing that, skip strings shaped like UUIDs and require the match to be bounded by characters outside `[0-9A-Fa-f-]`.

**M4. `PDF_BROWSER_NO_SANDBOX=1`: the container offered as the boundary also holds the secrets.**
- **Where:** `/home/user/Trustline/apps/api/Dockerfile:65`; `/home/user/Trustline/apps/api/src/policies/pdf/renderer.ts:117`.
- **What is sound:** Chromium is spawned with a minimal environment, the page CSP is `default-src 'none'` so scripts cannot run, no user images are embedded, and there are network-off flags.
- **What a renderer compromise still reaches:** it runs as the same uid 10001 as Node, so it can read `/proc/<node pid>/environ`. That holds:
  - the app and platform database URLs
  - `AUDIT_SIGNING_KEY`, `EXPORT_SIGNING_KEY`, `EXPORT_STORAGE_KEY`
  - on App Service, `IDENTITY_ENDPOINT` and `IDENTITY_HEADER`, which leads into H1

  It can also write to the exports volume and make raw outbound connections: the compose `outbound` network is not restricted, and App Service egress is open.
- **Fix:** render in a sidecar container that holds no secrets, has `network_mode: none` and is read-only. Or keep the sandbox by using a seccomp profile that allows user namespaces (compose only). Also:
  - Pass `--blink-settings=scriptEnabled=false` as a second layer.
  - Rebuild the image monthly so Debian's Chromium security updates are picked up (PCI 6.3.3).

**M5. Logs are kept for less than PCI requires.**
- **Azure:** Log Analytics keeps 90 days (`main.bicep:90`). The README only advises raising it.
- **Compose:** the json-file driver keeps 20 MB × 5 per container, about 100 MB, with no shipping elsewhere (`/home/user/Trustline/deploy/docker-compose.production.yml:65-67`).
- **Database:** no pgaudit on Flexible Server, so administrator and owner activity is not logged.
- **PCI 10.5.1:** 12 months, with the last 3 immediately available.
- **Fix:** set `totalRetentionInDays: 365` (or archive). In compose, ship logs to syslog or a SIEM. Enable pgaudit and `log_connections` for the owner role.

**M6. Behind App Service, every caller may share one rate-limit key (needs checking on a live deployment).**
- **Cause:** App Service's front end writes `X-Forwarded-For` as `ip:port`.
- **Effect in code:** `clientKey()` (`apps/api/src/security/rate-limiter.ts:24-28`) gets `isIP("1.2.3.4:5678") === 0` and returns `UNKNOWN_CLIENT`.
- **Scenario:** every caller lands in one bucket. One person can use up the public-reporting and sign-in limits for everyone, and the sign-in audit stores `ip:port`.
- **The README check cannot catch it:** the 61-request check (Azure README step 8) still shows 60 × 404 then 1 × 429 when everyone is in one bucket.
- **Fix:** strip `:port` and `[v6]:port` before `isIP`. Change the check to compare the IP recorded in the sign-in audit with the tester's real address.

### Low

**L1. `deploy/.env.production` is not git-ignored.** `git check-ignore deploy/.env.production` matches nothing; `/home/user/Trustline/.gitignore` lists only `.env` and `.env.local`. A `git add -A` would commit every production secret. Fix: add `.env.*`, `!.env.example`, `!deploy/.env.production.example`.

**L2. Changing the case of the path skips the guard.**
- Express 5 routing ignores case (Nest sets `caseSensitive: !!router?.caseSensitive`), but `SIGNED_IN` and `PUBLIC` in the interceptor do not.
- Proved on Express 5.3.0: `POST /api/v1/INCIDENTS/x/comments` and `/API/V1/Incidents/x/comments` reach the handler.
- So `/api/v1/Incidents/<id>/comments` posts a card number. It passes the web's `/api/:path*` rewrite because only the segment after `/api/` changes case.
- Fix: add the `i` flag. Better, mark guarded handlers with a decorator and read that in the interceptor, rather than matching URLs.

**L3. The public card check runs before the rate limit and before `refusedAlike`.** Unlimited unauthenticated database lookups by slug are possible, and a slug's profile can be read from the response (400 versus not). Fix: do the check in the controller after `limits.count`.

**L4. Profile change: a race in the lock, and incomplete re-provisioning.**
- **Race:** `platform-tenants.controller.ts:280-284` checks for incidents without serialising against incident inserts, so a public report arriving in the window slips past the lock.
- **What switching keeps:**
  - `ensureIncidentCategories` and `ensureResponseRules` use `onConflictDoNothing`. After a switch the client keeps every healthcare category, and keeps the **healthcare response times**, so the infosec ones are never applied.
  - Risk defaults and fishbone categories are not re-run.
  - `investigation_settings.sentinel_days` is not clamped. Going from infosec (90) back to healthcare leaves 90 against a cap of 45; the database CHECK allows up to 90.
- **No retry:** re-provisioning runs after commit. If it fails, PATCHing the same profile again does nothing.
- **Fix:**
  - Lock against inserts, either with an advisory lock or by having incident inserts take `FOR KEY SHARE` on the tenant row.
  - Replace or clamp profile defaults while there is still no data.
  - Make the re-provisioning step idempotent and re-runnable.

**L5. Compose secrets handling.**
- All secrets are environment variables, visible to `docker inspect` and `/proc`.
- `migrate` inherits every API secret through `<<: *api-env` (`docker-compose.production.yml:78-80`) when it needs only the database URLs.
- Caddy and postgres have no `cap_drop` or `no-new-privileges`.
- There is no egress allowlist on `outbound`.
- `backup.sh` and `restore.sh` source the whole env file with `set -a`, exporting every secret to child processes.
- Fix: use `*_FILE` Docker secrets, and give migrate only the database URLs.

**L6. Smaller Azure points.**
- The storage account key goes into the site config through `listKeys()` (`main.bicep:310`) rather than a vault reference.
- SCM and FTP basic publishing credentials are not disabled.
- The web app sends no HSTS or nosniff on Azure, because the Caddy headers do not exist there. There is no `frame-ancestors` anywhere (SameSite=strict cookies limit the impact).
- `bootstrap.sh` and `run-job.sh` put secrets and the admin password on the `az` command line, visible in `ps` on the operator's machine.

**L7. AI redaction (`apps/api/src/ai/redaction.ts`) misses some card numbers.**
- `fold()` (:88-92) maps only Arabic-Indic digits, so fullwidth digits reach the provider.
- `LONG_NUMBER` (:618) does not match a number glued to letters (`visa4111111111111111`).
- Otherwise any run of 7 or more digits becomes `[ID_n]` or `[CARD_n]`, which is sound.

**L8. The web app has nothing for the infosec profile.** There is no `apps/web/src/i18n/dictionaries/profiles/`, no "Never enter card numbers" warning, and no message for `card_number_detected` (spec decision 10). Users see a generic error and are likely to retype the number differently (M1).

### Checked and sound
- **Migration 0126:** creates no new table, widens no grants, every statement is safe to repeat; the header comment saying "unnumbered" is out of date.
- **Who can change a profile:** only `PlatformAuthGuard` routes set it, through a strict enum. The change is audited in both the platform log and the client's own log. No tenant-side route can change it.
- **Session profile:** read from the tenant row on every request, so it is never stale.
- **Medical option:** masked at read (`ai/client-ai.ts:127-131`) and refused with `not_for_profile` when set.
- **Guard response:** `{code}` only. The test asserts no echo, and I found no request-body logging.
- **Images:**
  - non-root, code owned by root, read-only, `cap_drop: ALL`, `no-new-privileges`, tini
  - base images pinned by digest, build CA kept out of the image
- **Backups:** encrypted with age to public keys only, streamed, `umask 077`, `--immutable` off-site copy, and `pg_dump` carries no role passwords.
- **Caddy:** replaces `X-Forwarded-For`, sends HSTS, and its default is TLS 1.2+.
- **Bicep:**
  - PostgreSQL: private access with public access disabled, `require_secure_transport=on`, TLS 1.2 minimum, `sslmode=verify-full`, and the code does not override TLS settings.
  - ACR admin user is off and image pulls use the managed identity.
  - The API denies by default except the apps subnet, and its SCM site is denied; the web app's SCM is set to deny by default too.
  - Both apps are HTTPS only, minimum TLS 1.2, FTP disabled.
- **Owner URL in compose:** only on `migrate`, never on `api`.

### Not checked
- **On a live Azure deployment:** whether `X-Forwarded-For` carries a port (M6), and whether the Azure Files mount works behind the storage firewall.
- **The case bypass (L2) through the full stack:** I proved it on Express alone, not through the whole Nest app and the Next.js rewrite together.
- **Images:** I did not build them or run Chromium inside them.
- **Full test suite:** not run.

### Decisions for the owner
1. **Guard scope:** every free-text write for infosec clients (recommended), or only the forms listed in the spec?
2. **Guard behaviour:** stricter matching (M1) means more false positives. Block outright, or warn and require an explicit "this is not a card number" override that is audited?
3. **Chromium:** a sidecar with no secrets and no network, a seccomp profile (compose only), or accept and record the risk for PCI?
4. **Identities and vaults:** split the identity and the vault (H1). Who may ever read the owner URL?
5. **Log retention:** 12 months, and where (Log Analytics archive or the company SIEM). Should pgaudit be required?
6. **Profile changes:** may a profile change after creation at all on a dedicated PCI installation? If yes, should defaults be replaced rather than added to?
7. **Compose secrets:** files or environment variables. Should outbound traffic be restricted to the SMTP and AI hosts?

## Decisions taken (3 Dec)
1. Guard scope: every free-text write for infosec clients, checked in the services after schema parsing (also fixes M3); the assistant's confirm path included.
2. Block outright, no override (PCI: no storage of account data); clear message.
3. Chromium: render in a separate container with no secrets, no identity and no network (sidecar on compose and on App Service).
4. Separate identities per app; the web app gets no vault access; the API reads only its own secrets; the owner URL and admin password live in a separate vault readable only by deployers and the job identity; NSG on the database subnet.
5. Logs: 12 months retention, 3 months immediately available; pgaudit for owner/admin activity.
6. Profile: may change only while the client has no incidents; a change replaces the defaults (categories, response rules, risk defaults, fishbone) and clamps settings; re-runnable.
7. Compose: Docker secrets as files; migrate gets only the database URLs; document an outbound allow-list (SMTP, AI).
L8 was already addressed by the web overrides merged after this review.
