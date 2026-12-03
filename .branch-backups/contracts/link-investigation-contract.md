# Link to an investigation, from the incident page: API contract

This lists the open investigations an incident could join, for a "Link to
an investigation" pop-up on the incident page. The API is on branch
`people-picker`. The link itself is unchanged:
`POST /api/v1/investigations/:id/incidents` with
`{ incidentId, revision }`. It keeps its rules: the sentinel deadline only
ever moves earlier, and the link is audited.

## `GET /api/v1/incidents/:id/investigation-candidates`

### Query

| Key | Meaning |
|---|---|
| `q` | A reference or part of a title (any language), any case. 1–100 characters. |
| `unitId` | Investigations of that unit and the units beneath it. |
| `page` | From 1. Default 1. 20 a page. |

Empty values count as not given.

### Who

The rules are the same as `POST /investigations/:id/incidents`:

| Case | Answer |
|---|---|
| No session | 401. |
| The client lacks the investigations module | Refused, as every investigations route is. |
| No `investigations.manage` anywhere | 403 `missing_permission`. |
| An incident the caller does not see in full, another hospital's, an unknown id, or an id that is not one | 404. |
| Any other key, or a bad value | 400. |

Listed are only **open** investigations the caller **manages**:
`investigations.manage` over the investigation's unit, or for the whole
organization when it has no unit. In-review, approved and cancelled
investigations are not listed.

### Answer 200

```ts
type InvestigationCandidates = {
  incident: { id: string; reference: string };
  // Already in an open or in-review investigation: it joins no other,
  // and items is empty. Its page already shows which one.
  alreadyInvestigated: boolean;
  items: {
    id: string;
    reference: string;              // INV-2026-00012
    title: Localized;
    unit: { id: string; name: Localized } | null; // null: the whole organization
    lead: { id: string; name: Localized };
    sentinel: boolean;
    dueOn: string;                  // yyyy-mm-dd
    sentinelDueOn: string | null;
    overdue: boolean;               // past the earlier of the two
    incidentCount: number;
    revision: number;               // send it with the link
  }[];
  total: number;
  page: number;
  pageSize: number;                 // 20
};
```

**Order:** sentinel events' investigations first, then the earliest
deadline (the due date, or the sentinel deadline if earlier), then the
reference.

### Linking

`POST /investigations/{item.id}/incidents` with
`{ incidentId, revision: item.revision }`. Its answers stay as they are:

| Answer | Meaning |
|---|---|
| 200 | The investigation's detail. |
| 409 `stale_investigation` | It changed since it was listed. Reload the list. |
| 409 `already_investigated` | Another link was made meanwhile. |
| 409 `not_open` | It has been submitted since. |
| 403 / 404 | As above. |

Linking a sentinel event brings the investigation's due date and sentinel
deadline forward if they are earlier, never later. It is audited
(`investigation_incident_linked`, with `dueOn` and `sentinelDueOn` from and
to).

### Unlink

**Unlink** stays on the investigation: `DELETE
/investigations/:id/incidents/:incidentId?revision=` (409 `last_incident`,
409 `sentinel_needs_investigation`). On the incident page, offer it when
the incident's `investigation.canOpen` is true and the caller manages
investigations. The service checks the rest.

## Tests

In `apps/api/test/people-picker.e2e-spec.ts`:
- 401, 403, 404 (another hospital, unknown id) and 400;
- sentinel first;
- search by reference, the unit filter;
- a department manager seeing only their department's investigations;
- cancelled ones not listed;
- linking with the listed revision;
- `alreadyInvestigated` afterwards.
