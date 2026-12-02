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
