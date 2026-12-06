# Demonstration clients

Some clients exist only to show Trustline: the seeds build them from
invented records, and one is built from a file of real people's names, so
that real colleagues appear approving policies and signing checks that
never happened. Nobody who signs in to such a client, prints from it or
opens its export may take its records for real compliance evidence.

## The mark

- One flag on the client: `tenants.demonstration`, `false` for every client
  until said otherwise (migration 0150).
- **Who sets it:** Trustline's staff, from the client's page in the admin
  portal (a "Demonstration data" panel: mark, or take the mark off, each
  after a confirmation saying what everyone signing in will see); and a
  seed, through `ProvisioningService.markDemonstration`.
- **Never the client.** The application role may not write the column
  (it may update only `public_reporting` of `tenants`), so a client cannot
  take its own mark off, whatever its permissions.
- **Route:** `PUT /platform/tenants/:id/demonstration`, body
  `{ demonstration: boolean }` (strict; 400 otherwise), for a session of
  Trustline's staff only (401 otherwise, a hospital session included). 404
  for no such client, 409 `client_deleted` for a deleted one. Answers the
  client as the portal shows it. The form of the client's settings
  (`PATCH /platform/tenants/:id`) does not take it.
- **Audited,** in the same transaction as the change, and only when it
  changes:
  - Trustline's log: `client_demonstration_set`, `{ from, to }`, with the
    staff member. A full export mirrors it in `trustline_records`.
  - The client's own log: `client_settings_changed_by_platform`,
    `{ changes: { demonstration: { from, to } }, platformAdminId,
    platformAdminName }`, worded "Demonstration data: No → Yes".
- **For a seed:** `markDemonstration(tx, tenantId, { platformAdminId:
  null, platformAdminName: <the seed's mark> })`, in a transaction of the
  owner (the seed's) or of the platform role, after the client is made.
  It writes the client's log entry, not Trustline's (no member of staff did
  it, as with the seed's `client_created_by_platform`). Answers the change,
  or null when the client already was one.

## Where it is said

The same sentence everywhere, in the reader's language: "Demonstration
data: the records here are invented for a demonstration and are not real
compliance evidence."

- **Every signed-in page** of the client: a slim bar above the page's top
  bar, the full width of the content, on a phone too. It cannot be closed,
  and it prints. `GET /auth/me` carries `tenant.demonstration`.
- **Every PDF** the server makes for the client (documents, minutes,
  incident and action records, investigation reports, report packs,
  training certificates, files and sheets, PCI evidence): the sentence at
  the top of the first page, and "DEMONSTRATION" laid faintly across every
  page. The shared renderer adds them; it takes the client with every page
  it prints, so no PDF can leave them out by forgetting.
- **A full data export:** a paragraph at the top of every README (also
  saying that any real person's name in it did none of what the records
  say), the notice and the faint mark on every document page,
  `demonstration` in `organization/organization.jsonl`, and in the signed
  manifest's `organization`.
- **The admin portal:** a "Demonstration" pill on the client in the list of
  clients and on its page.

Not marked: the CSV files of exports and of the PCI evidence (a line in a
CSV would break the files people load into spreadsheets; the README of a
full export covers them), and emails.
