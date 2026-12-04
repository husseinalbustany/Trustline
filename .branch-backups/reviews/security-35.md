# Decisions: all recommendations taken (2 Dec)

## Security review 35: third-party service provider register (PCI DSS 12.8/12.9)

I read the spec, the contract, migration 0127, `apps/api/src/providers/*`, the `for=provider` purpose in `people.controller.ts`, the reminder check, digest and email paths, export coverage, the e2e test and the web screens. I checked the live database as owner: grants, RLS flags and policies. I ran `test/providers.e2e-spec.ts`, `src/exports/coverage.spec.ts` and `src/database/tenant-isolation.spec.ts`, and all 22 tests pass. I changed no files.

**Result:** I found no critical, high or medium problems. There are three low findings and two informational notes.

### Low

**L1. The owner picker accepts `providers.manage` held over a single unit, not only for the whole organization.**
- **Where:** `/home/user/Trustline/apps/api/src/identity/people.controller.ts:133`. `provider: 'providers.manage'` sits in `EVERYONE_FOR`, and `reachFor` (:316-321) checks `auth.permissions.includes(needs)`, which means "held anywhere".
- **Scenario:** an admin gives a custom role holding `providers.manage` to someone over one department. Nothing stops that grant: `unitViewer` in the test is set up the same way with `providers.view`. Every provider route refuses this person, because `requireEverywhere` asks for the whole organization. But `GET /api/v1/people?for=provider` returns 200 and lists every active staff member in the organization, with unit, roles and job roles. That is the whole staff list, for a grant the spec says counts for nothing (decision 2, "for the whole organization only"). The contract also says the picker "needs `providers.manage`", and the module treats that as whole-organization.
- **Fix:** take `provider` out of `EVERYONE_FOR` and handle it like `investigation_signer`: `if (!permissionInUse('providers.manage', …) || !covers(auth, 'providers.manage', null)) throw 403; return 'all';`. Add a test: a role with `providers.manage` over one unit gets 403 on `/people?for=provider`.

**L2. `providers.manage` without `providers.view` is handled differently by the API and the web app.**
- **Web:** `/home/user/Trustline/apps/web/src/components/providers/parts.tsx:12` lets someone with only `manage` see the register.
- **API:** `GET /providers` (`providers.controller.ts:23`) and `GET /providers/:id` (:30) accept only `view`.
- **The gap:** every write returns the full record (`providers.service.ts:253,288,299,320,358`). So someone with manage but not view gets a "no access" screen, yet can still read any provider they have the id of. Ids reach them through their reminders, because `ProviderCheck` sends them to holders of manage. A `PATCH` with only the correct `revision` (small numbers, easy to guess) changes nothing, writes no audit entry, and returns the whole record.
- **Impact:** no one gains access beyond what the spec intends, since a keeper of the register should be able to read it. The point is that the API's rule and its actual behaviour disagree.
- **Fix:** make the API's read check `covers(view) || covers(manage)` on both GET routes, matching the web app.

**L3. Test gaps for the claims this feature makes.** `test/providers.e2e-spec.ts` does not cover:
- **Card numbers:** that provider text is refused with `card_number_detected` for an infosec client. The guard is in place structurally, because every text field uses `localizedText`, `optionalLocalizedText` or `line`, all refined by `noCardNumber`, including `agreementReference` and `q`.
- **Former owner:** that a former owner gets 403 after `ownerId` changes. The code is correct (`providers.service.ts:153-156`).
- **Lost access:** that someone who loses whole-organization `providers.manage`, is disabled, or holds manage only over a unit gets no reminders.
- **Database grants:** that `trustline_app` cannot UPDATE or DELETE `provider_reviews` / `provider_reminders`, or DELETE `providers`. The grants are right today; nothing stops them being widened later without a test failing.

### Informational
- **I1. Stale migration header.** `/home/user/Trustline/apps/api/drizzle/0127_third_party_providers.sql:4-6` still says "Written by hand, unnumbered; to be numbered and registered". It is numbered and in the journal, and the audit entry already names `0127_third_party_providers`.
- **I2. Audit-trail search cannot find a provider by reference.** The search does not resolve `TPP-…` references and does not show them in the reference column (`/home/user/Trustline/apps/api/src/audit/trail.service.ts:193,233,265` cover committee meetings and others, not `provider`). This is not a security hole, but an assessor looking for a provider's history must filter by area.

### Checked and sound
- **RLS and grants:** all four tables have row-level security on and the `tenant_isolation` policy for `trustline_app`.
  - `trustline_app` holds exactly what the spec allows:
    - `providers`: SELECT, INSERT, UPDATE (never DELETE);
    - `provider_responsibilities`: SELECT, INSERT, DELETE;
    - `provider_reviews`: SELECT, INSERT;
    - `provider_reminders`: SELECT, INSERT.
  - No other role was granted anything, and no grant was widened.
- **Foreign keys:** all are composite with `tenant_id` (provider, owner, creator, reviewer). The test confirms an owner from another client is refused with 400 `unknown_owner`.
- **Tenant from session:** every query runs inside `withTenant(auth.tenant.id)`. The reminder check calls `withTenant(client.id)` once per client.
- **Permissions:**
  - Every write route calls `requireEverywhere(…'providers.manage')`, and the list needs `providers.view` for the whole organization.
  - The owner's read-only path checks ownership inside the tenant. Anyone else gets the same 403 whether the provider exists or not, so it reveals nothing.
  - Another client's provider is 404 on every route (tested).
  - External reviewers cannot write: `providers.view` is in `READ_ONLY_PERMISSIONS`.
- **Module gating:** `@ForModule('providers')` on the controller (404 when off, tested). The reminder check calls `entitlements.mayUse(…'providers')`, the digest section checks the module, and the notification kinds are mapped to `providers` in `notifier.ts:139-142`.
- **Input:** every body uses a strict zod object with enums for every coded field. `q` is escaped for LIKE and passed as a parameter, and no SQL is built by joining strings.
- **Audit:** every change writes its audit entry in the same transaction.
  - `provider_updated` records only the names of changed fields, plus from/to for status, owner, compliance and dates.
  - Ending records only `endedOn`, without the reason text. The matrix records only codes ("1: provider"), without notes. A review records the outcome and dates, without the note.
- **Reminders:**
  - Recipients are the owner plus holders of `providers.manage` granted for the whole organization (`access.holders(…, [null])`), worked out at send time.
  - `tell()` then keeps only active staff, so external reviewers and disabled users are excluded (tested for the reviewer).
  - Ended providers are skipped. Each reminder is claimed once per kind, provider and date, under RLS.
  - Emails carry only the reference, the day and a link, and the worker validates the UUID and date.
  - The digest list is rebuilt per reader each day: everything for whole-organization managers, otherwise only the reader's own providers.
- **Export:** `providers`, `provider_responsibilities` and `provider_reviews` are exported with every column listed. `provider_reminders` is excluded, with a reason. Client deletion finds tables by their `tenant_id` column, so it covers the new tables.
- **Migration roles:** only system roles (`is_system`) change. Each client is audited once (safe to rerun). Custom roles are untouched.
- **Web:** no `dangerouslySetInnerHTML`. Forms show only with whole-organization manage, and every refusal comes from the API.

### Could not check
- I did not run the screens in a browser. The resume notes say the owner picker is untested there.
- I did not run the full suite or the timing suite.
- I did not prove L1 with a live request. It follows directly from `auth.permissions` being the union of all grants (`auth.service.ts:282`).

### Decisions
1. **Owner picker (L1):** whole-organization `providers.manage` only (recommended, matching the spec), or held anywhere like the risk and policy pickers?
2. **Does manage imply view? (L2):** let `providers.manage` read the register in the API (recommended), or refuse roles that hold manage without view?
3. **External reviewers:** migration 0127 gives `providers.view` to every existing client's external reviewer role. Hospital clients are on `everything`, so their surveyors can read the provider register as soon as this merges. The spec intends this (decision 2), but do hospital clients need to be told, given that granting access to external reviewers normally sends an `external_access_changed` notice?
## Decisions taken (4 Dec)
1. Owner picker: whole-organization providers.manage only.
2. providers.manage implies reading the register in the API.
3. External reviewers of existing healthcare clients do not get providers.view silently: a new migration takes it off their built-in external reviewer role (audited); infosec clients' external reviewers keep it.
L3, I1, I2: fix (tests, header comment, audit search by TPP- reference).
