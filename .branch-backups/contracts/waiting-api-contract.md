# What waits on me: API contract, for the sidebar

One cheap call for the sidebar's counts: what waits on the signed-in
person. Counts only, never a title, a reference or a name. Each count is
asked of the area that owns it, with that area's own visibility and
assignment rules, so a count never includes something the person could not
open or act on. Tenant-scoped (one transaction under the caller's client).

## `GET /api/v1/me/waiting`

- **Who:** anyone signed in (no permission: it is about the person, as
  `/auth/me` is). 401 without a session.
- **Modules:** a core route. A count of a module the client lacks is `null`
  (hide that badge); `0` means the module is on and nothing waits.
- **Suspended:** still answered (reads stay open). `approvals` are all `0`
  (nothing can be signed while suspended); `suspended: true`.
- **Cost:** about ten small count queries in one transaction. Fine to call
  on each page load; do not poll faster than every 60 seconds.

```ts
type Waiting = {
  actions: {
    open: number;          // my own actions, open or in progress, of every source whose module the client has
    overdue: number;       // of those, past their due date
    dueSoon: number;       // of those, due today to 7 days ahead
    checksDue: number;     // completed actions whose effectiveness check waits on me (I was reminded of it, not yet checked)
    checksOverdue: number; // of those, past their check due date
  };
  approvals: {
    total: number;                 // the sum of the counts below (nulls as 0)
    documents: number | null;      // document approval steps and "no change" reviews I may decide now (policies)
    risks: number | null;          // risk acceptance and closure steps I may sign now (risks)
    investigations: number | null; // investigation report steps I may decide now (investigations)
    committeeMinutes: number;      // committee minutes sent to me, as chair, to sign
    reportPacks: number;           // committee packs sent to me, as chair, to sign
  };
  acknowledgements: number | null;                          // documents waiting for my acknowledgement (policies)
  training: { due: number; overdue: number } | null;        // my courses due within 7 days or past; of those, past (training)
  investigations: { assigned: number; overdue: number } | null; // open or in-review investigations I am on the team of (lead or member); of those, past their due date (investigations)
  suspended: boolean;
};
```

Example:

```json
{
  "actions": { "open": 3, "overdue": 1, "dueSoon": 1, "checksDue": 0, "checksOverdue": 0 },
  "approvals": { "total": 1, "documents": 0, "risks": null, "investigations": null, "committeeMinutes": 1, "reportPacks": 0 },
  "acknowledgements": 2,
  "training": null,
  "investigations": null,
  "suspended": false
}
```

### Where each badge opens

| Count | Link |
|---|---|
| `actions.open` / `overdue` / `dueSoon` | `/actions?view=mine` (`&state=overdue`, `&state=due_soon`) |
| `actions.checksDue` | `/actions?state=awaiting_check` with the actions module; otherwise the notifications list |
| `approvals.documents` | `/policies/awaiting` (steps to decide, documents to acknowledge) |
| `approvals.risks` | `/risks/mine` (my risks and steps to sign) |
| `approvals.investigations` | `/investigations` |
| `approvals.committeeMinutes` | `/committees` |
| `approvals.reportPacks` | `/reports/packs` |
| `acknowledgements` | `/policies/awaiting` |
| `training` | `/training` (my training) |
| `investigations` | `/investigations?mine=true` |

## `GET /api/v1/actions/mine/counts` (unchanged)

`{ open, overdue, dueSoon }`: the same three numbers as `actions` above, for
the dashboard's "My tasks"; core, every client. The list is
`GET /actions?view=mine`.

## The morning digest

The daily email gains a section "Effectiveness checks to make: {count}"
(with "Of these, overdue: {count}"), listing the actions by reference with a
link to `/actions/:id`: the same checks as `actions.checksDue`. Held while
suspended.

## Security self-check (2 December 2026)

- **Tenant:** every count runs in one `TenantDb.withTenant` transaction on
  the session's client, under row-level security; raw SQL included (the
  investigation report steps). Tested: another client's Quality officer
  counts 0 of each step kind.
- **Units:** the approval counts use each area's assignment rule
  (`ApprovalEngine.assignedTo`, the role's reach over the subject's unit).
  Tested: a Quality officer and an Approving authority whose roles are
  granted for D2 only count none of D1's document, risk or investigation
  steps; nor does D2's department manager.
- **People:** a step is not counted for whoever prepared it or started it
  (the document's writer, the risk's owner, the report's team), as the
  areas refuse them the decision. Own actions, training and investigation
  membership are the caller's own rows.
- **Nothing but counts:** no id, reference, title or name is returned.
- **Read rule too (security review 30, decision 4):** every count also
  follows the read rule of the area that owns it, so a badge never counts
  what answers 404:
  - `actions.checksDue`: only actions the person can still open
    (`GET /actions/:id`'s rule);
  - `approvals.investigations`: only reports of investigations they read
    (`investigations.view` or `investigations.manage` over the unit, or on
    the team), L4;
  - `approvals.reportPacks`: only packs whose scope they still hold
    `reports.view` over, L5;
  - `approvals.committeeMinutes`: only committees whose chair or member
    role they still hold, or with `committees.view`/`manage`, L5.
  The earlier "known, accepted" note is withdrawn.
- **Named signers (decision 5):** a person named on the investigation
  report route must hold `investigations.view` or `investigations.manage`
  for the whole organization; otherwise `PUT` of the route answers 400
  `signer_not_organization_wide` (with `userId`), worded in the
  dictionaries (`investigations.errors.signer_not_organization_wide`).
- **Cost:** the "no change" reviews waiting on the person are one query,
  whatever their number (it was a query per review).
