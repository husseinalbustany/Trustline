# Security review 44: calendar API (507f949..214b9c3)

No must-fix items. Tenant isolation, the external reviewer guard, the range limit and all five refactors are sound. 11 of 12 kinds use the module's own rule unchanged.

## Should
- **S1.** `action` with scope=all ignores the actions subscription. The tracker answers 404 for any view but `mine` without the module.
  - Fix: mine-only for actions without the module.
  - Test: `withoutModules(['actions'])` with a risk reader.
- **S2.** Per-kind `.limit(1001)` runs without ORDER BY, so the cap can drop the earliest dates. Fix: order each query by its date.
- **S3.** Providers are limited before the date filter, which is done in JavaScript. Fix: put the date condition in SQL.
- **S4.** Missing tests:
  - risk_review;
  - training_due (another person's assignment never shows);
  - inventory_expiry for an owner without inventory.view;
  - actions without the module;
  - the 1000 cap and `truncated`.

## Could
- **C1.** Year 0000 probably gives a 500. Bound the year to 1900–2200.
- **C3.** Move readsInventory and readsRegister out of the controllers, next to each module's visibility helpers.
- **C4.** The locale is not checked against the tenant's locales (harmless).

## Decisions (lead)
1. Actions without the actions module: mine only, matching the tracker.
2. Committee meetings have no time: update the contract to match. A meeting time is a later schema change.
3. External reviewers keep getting 403.
