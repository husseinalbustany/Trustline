# Duplicate incident reports (proposal, not built)

Status: approved 2 December 2026 and built 3 December 2026; see .branch-backups/contracts/incident-duplicates-contract.md and reviews security-33, quality-9 for later decisions.

## The problem

Several staff often report the same event (a fall seen by two nurses, a
medication error noticed on two shifts). Today a handler can only set the
second report aside as "Do not take forward", and a serious report cannot be
set aside at all. The two reports are not connected, figures count the event
twice, and the second reporter loses sight of what happened.

## What others do

- **Datix (NHS Wales, Datix Cymru guides):** no merge. Duplicates are given a
  "Rejected" status, and related records are connected through "Linked
  records". Staff are asked to search before reporting.
- **NHS England, LFPSE:** one report per event nationally; local duplicates are
  handled by the organization's own quality checks, not merged by the
  national system.
- **ServiceNow (IT and security incidents):** "Merge incident" keeps one
  record and folds the others in; security operations treat duplicates as
  child incidents rolled up to a parent, with a note written on both and the
  children closed when the parent closes. Un-merging is not well supported.

The common pattern for regulated records: **never delete or fold one record
into another; link the duplicate to the record kept, close it with a reason,
and count the event once.**

## Recommendation

1. **Link, don't fold.** "Mark as duplicate of INC-…" closes the duplicate
   with a new status, *Duplicate*, pointing to the incident kept. Both
   records stay whole and readable; nothing is copied or deleted. The kept
   incident shows "Also reported as INC-… (n)" with each report's own
   description, time and reporter (as each reader may see them).
2. **Who may do it:** anyone who can triage the kept incident and can see the
   duplicate (the same unit reach). A sentinel or death report can be the
   kept incident but **cannot be marked as a duplicate** unless the kept one
   is also sentinel/death (the severe one always wins).
3. **Undo:** allowed, by the same people, with a reason, until the kept
   incident is closed. Both the marking and the undo are audited with the
   reason.
4. **Reporters:** each reporter is told "Your report was joined to the
   report of the same event, INC-…". A named reporter keeps following their
   own report and sees the kept incident's status and feedback to reporters;
   an anonymous reporter keeps their follow-up code, which now shows the kept
   incident's status. Nobody's identity is revealed to the other reporter.
5. **What is already on the duplicate:** marking is refused while the
   duplicate has open actions, an investigation or a sentinel flag that the
   kept incident lacks; the handler first moves or closes them (or raises
   the kept incident's harm/sentinel to match). This keeps the rules simple
   and nothing gets lost.
6. **Figures:** measures, packs, the dashboard and the CSV count the event
   once (duplicates left out, with a "Duplicates" count beside "Reports
   submitted" so reporting culture still shows). Time-to-report uses the
   earliest report.
7. **Finding duplicates:** on triage, show "Possible duplicates" (same unit,
   same category, within 48 hours; the AI's existing duplicate hint when the
   client has AI). On the report form, no search for reporters: they should
   always report, and duplicates are the handler's job.

## Effort

About 3 to 4 hours of team time: the status, link and rules in the API with
tests and a security review; the triage screen, the "Also reported as"
panel and the reporter messages in three languages; figures and exports.

## Sources

- Datix Cymru incidents module user guide (NHS Wales Shared Services).
- NHS England, Learn from Patient Safety Events (LFPSE) service FAQs, and the
  PSIRF guide to responding proportionately.
- ServiceNow community "Merge incidents" and the Security Incident Response
  child-incident playbook.
