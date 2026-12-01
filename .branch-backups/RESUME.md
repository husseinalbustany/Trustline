# Where to resume (written 1 December 2026, 22:00 Beirut)

Everything is merged into `claude/wonderful-mendel-bb1urc`. Last full API run:
1587 of 1587 (commit 41369c6); web lint, typecheck and build pass after the
last web merge (6a52b87). Migrations run to 0115; tests use `<db>_test`.

## First jobs
1. Actions screens left from quality review 6 (API is on main, contract in
   `contracts/actions-api-contract.md`): the reason under each timeline
   entry, the follow-up action choice on "not effective", `earlier` cycles of
   a reopened action, the `effectiveness=` filter, `GET /actions/mine/counts`,
   hiding "Move the due date" once an owner has used it, the three
   `action_check_*` notifications.
2. Committees: a link from the committee page into the tracker filtered by
   committee; "planned meeting" pill tone blue.
3. Investigations: drive in the browser the weak-only acknowledgement, the
   stated reasons, the `no_assignee` reasons, the sentinel-events panel with
   rows, the not-tracked notice. `reports.measures.investigations.*` help
   texts from language review 17 (M2, L4).
4. Reviews due: language review of the quality-review-6 wording (committees,
   investigations, actions); security review of quality-review-6 API changes
   (actions follow-through 0115, committees 0113, investigations 0114) and of
   `GET /people`; a quality re-check of Actions, Committees, Investigations.
5. UI: sidebar counts, type-scale move, screen-reader pass, 400% zoom.
6. Showcase screenshots: reseed with a neutral hospital name and Arabic risk
   text; replace the remaining old-look slides and gallery sections.
7. A pilot set-up guide (committee members and chairs, matrix, job roles,
   imports, approval routes, who approves an RCA in a small hospital).

## Waiting on the owner
- Approval for the portal's written-request screen (blocked by a safety check).
- Sidebar placement: Committees under Reports, Actions under Incidents.
- A separate minute-taker on committee meetings, or "prepared by" as built.
- Mail service, AI keys, plan prices, the lawyer's review.
