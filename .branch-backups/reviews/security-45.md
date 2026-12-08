# Security review 45: 6 December work (mail per client, email log, demonstration clients, recorded-later checks, emailed sign-in link, demo server)

Range: git diff b87d433 acbbef9 -- apps/api apps/web/src deploy docs/deployments/demo-server.md. Read-only. Ran: catalogue queries as owner (153 migrations), unit specs tenant-isolation, sender, role-passwords, unchecked-links (90 pass), a probe of mail-hosts.ts. E2e suites not run.

## Must

### M1. One staff member can route a client's email to their own server and take over its accounts
Where: apps/api/src/email/mail-input.ts:40-41 (username and credentialEnv may both be null) and :107-120 (assertMailConnection asks only for a public host); apps/api/src/platform/platform-mail.controller.ts:120; apps/api/src/platform/platform-tenant-mail.controller.ts:93-163.
Why: host pinning (MAIL_CREDENTIAL_<NAME>_HOST) protects only connections with a credential. A connection with no login can name any public host, breaking the portal's invariant that it "cannot let itself in". With one portal session: create a no-login SMTP connection to an attacker's host, attach a client to it, then a public "forgot password" for any staff address hands the 30-minute link to that server. Gains: a new password for every account without two-factor, every digest and notification, external reviewers' emailed codes. Audited in both logs but nothing prevents it and nobody at the client is told. Read from code, not exercised.
Fix: refuse credentialEnv === null in production (400 login_required); notify the client's settings.manage holders on mail_settings_changed as ai_provider_changed does, by email through the route in force before the change; e2e test.

### M2. The demo server's staff portal is on the internet with a password only, and the same commits put real keys and people on that host
Where: deploy/demo-server/platform/sites/trustline.caddy:15; docs/deployments/demo-server.md:471-474; deploy/demo-server/trustline/seed-client.sh (a client "of your own" from a people file); add-mail-key.sh, add-ai-key.sh; demo-server.md:190-232.
Why: the doc says no real person data goes on the server; seed-client.sh does the opposite and the mail steps give that client a live sender. With M1, one guessed or phished portal password takes over that client's accounts and sends from its authenticated domain.
Fix: a Caddy matcher for /*/platform* and /api/v1/platform/* answering 404 unless remote_ip is allowed, or serve the portal only through the SSH tunnel; correct the doc.

## Should
S1. The administrator is still handed the link by default (apps/api/src/identity/users.controller.ts:56 sendByEmail defaults false, :621-712; apps/web/src/components/admin/user-form.tsx:535-554). A users.manage holder can still mint a 72-hour link for anyone they manage and sign in as them.
S2. No limit on emailed links an administrator can send (users.controller.ts:656-660). Fix: 3 per person and 30 per client an hour, 429.
S3. Any staff member can attach any client to any connection, including one bought with another client's key (platform-tenant-mail.controller.ts:109-130). Fix: optional owner tenant_id on mail_connections; refuse other clients with 400 connection_not_clients.
S4. The server's address, login and key path are committed (demo-server.md:14-15, 140, 149, 388; trustline.caddy:2).

## Could
C1. Ports 1-65535 allowed (mail-input.ts:16): allow 25, 465, 587, 2525 only.
C2. mail-hosts.ts:43-58 does not list fec0::/10, 192.88.99.0/24, 2001:20::/28, 3fff::/20, 5f00::/16.
C3. mail_connections is readable whole by trustline_app (0146:9), no RLS. Fix: RLS with a policy scoped through mail_client_settings; using (true) for trustline_platform.
C4. A deleted client can still be given mail settings (platform-tenant-mail.controller.ts:289-301 tenantOf does not check status). Fix: 409 client_deleted.
C5. The address filter of the sent-email log is in the query string, kept by Caddy's access log (email-log.controller.ts:24, apps/web/src/lib/sent-email.ts:68-85).
C6. deploy/demo-server/platform/bin/new-app-db.sh:83 sends the owner's password in plain text; a failing statement is logged. Fix: SCRAM verifier or SET log_min_error_statement = panic.
C7. The email log shows incident handling subjects to people without incidents.view; note it in the permission's description.

## Decisions (lead)
1. M1: a mail connection with no login is refused in production (400 `login_required`). The notice to the client's settings.manage holders needs a new notification kind (a migration): deferred to the next session, with S3 (owner client on a connection) and C3 (RLS on mail_connections).
2. M2: the staff portal is closed to the internet on the demo server by default (Caddy answers 404 to /{lang}/platform* and /api/v1/platform/* unless the request comes from an address in PLATFORM_ALLOWED_IPS; empty means nobody from outside, use the SSH tunnel). The demo server holds made-up data only: demo-server.md says so plainly, and seed-client.sh and the key scripts carry that warning at the top (a real pilot needs the portal closed, encrypted off-site backups and the owner's decision first).
3. S1: where the client's mail can send, the link is emailed and never returned; the link is shown to the administrator only when mail cannot send (first invitations and resets alike), so a client without mail is not locked out.
4. S2 accepted: 3 per person and 30 per client an hour, 429.
5. S4 left as is: the repository is private and the owner copies the commands from the document.
6. C1, C2, C4 accepted now. C5, C6, C7 next session.
7. Demonstration mark and the 90-day recorded-later window stay as built; the evidence file should state the count of recorded-later occurrences on its first page (next session).

## Sound
Tenant isolation: email_log and mail_client_settings have RLS with tenant_isolation; grants as the migrations say; every read/write inside withTenant; another client's entry returns 404. Credentials: never stored, returned or logged (variable name only); MAIL_CREDENTIAL_* only; each used only for its pinned host. SSRF for credentialed targets: host resolved once, every address must be public, socket connects to the checked address; TLS 1.2+ with certificate checks; private-host override ignored in production. Email log: no body, link, code or token column; reads need requireEverywhere('email.log.view') (on the two-factor list); 30-day purge. Templates: every value through escapeHtml; no client-written text in subjects; headers validated. Emailed sign-in link: 32 random bytes, hash only, single use, earlier links voided, 72 hours, token in the URL fragment, audit records purpose and byEmail only. Removing a client: CLI only, second staff approval, signed certificate. Recorded-later checks: scheduled_on immutable, whole-organization compliance.manage, reason and evidence reference, bounded 90-day window, signature binds both days and the reason, shown and counted apart. Role passwords: SCRAM verifier only. Demo scripts: keys read with read -s, Postgres unpublished, images pinned by digest, SSH key-only, xrdp on loopback. No secrets in the diff. Could not check: the live demo server, SendGrid-side behaviour, the e2e suites.
