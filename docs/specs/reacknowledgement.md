# Acknowledging a document again every so many months

Status: built (5 December 2026). PCI DSS 12.6.3 expects staff to acknowledge
the security policy and the acceptable-use policy at least once every 12
months. Until now an acknowledgement was asked once per published version,
so a client had to publish a new version each year to ask again.

## Decisions

1. **A setting of the document, off unless set:** "ask staff to acknowledge
   again every (months)", 1 to 60, empty for never. It is on the document's
   form under "More", set by whoever manages the document, shown in its
   details and kept in its history of changes (`document_updated`). It is
   not asked on the import form; set it on the document afterwards.
2. **It only acts on a version that asks for acknowledgement.** The setting
   alone asks nobody: the published version must have "acknowledgement
   required", as before.
3. **When a round is due.** A version's first round opens the day it takes
   effect. The next opens when the months have run since the current round
   opened, by the client's calendar. Turning the setting on for a version
   published longer ago than that asks everyone again at the next daily
   check. A new version starts again at round 1.
4. **The daily check opens the round** (`PolicyCheck`, before the
   reminders): everyone in the document's audience today is asked again,
   with the version's own number of days to do it, and told as someone who
   joins the audience is told (`acknowledgement_assigned`). The reminder at
   half the time, the overdue reminder and the managers' overdue digest then
   work on the new round with no change. Audited as
   `document_reacknowledgement_opened`, by nobody, with the version, the
   round, the months, how many were asked and the due day.
5. **Each round is kept.** The round that ends is moved whole to
   `document_acknowledgement_rounds`: who was asked, when, the due day, when
   they acknowledged and the signature that proves it. The live table
   (`document_acknowledgements`) holds the current round only, which is why
   every existing figure, list, measure and reminder is "of the current
   round" without change.
6. **The database alone closes a round and opens the next** (security
   review 42). The application cannot delete an acknowledgement, write the
   rounds kept, or change the round a document is in or the day it opened
   (a trigger refuses it to every role but the owner). One function,
   `document_acknowledgements_close_round(version, day)`, run as the owner,
   does it all under the document's lock: only for the caller's own client,
   only on the published version of an active document that has the setting
   and asks for acknowledgement, only when the round has run its months by
   the day given, and never for a day later than the client's day by the
   database's own clock. It moves the acknowledgements in one statement
   and sets the document to the next round. Publishing another version
   starts the rounds again, by the same trigger.
   The round a version is in has one source: the document's own count for
   the published version; for a version no longer in force, the one after
   the last it closed.
7. **Where the rounds show.** The version's acknowledgement page says which
   round its figures are of and lists the earlier rounds (asked,
   acknowledged, share, from and to). A person's acknowledgement record and
   its CSV list what they did in every round; a round that ended without
   their acknowledgement is marked "not acknowledged in that round", not
   overdue. The full data export carries the rounds kept
   (`documents/acknowledgement_rounds`).
8. **Starter content (information security):** the Information Security
   Policy (1) and Acceptable Use (4) are created with 12 months and
   "acknowledgement required".

## Not built

- The version page's list of people and its CSV are of the current round,
  and say which (the CSV in a "Round of acknowledgement" column); a past
  round's people are in each person's record and in the full export. "Who
  had acknowledged the version in force on a given day" reads the current
  round only.
- No notice to the document's owner that a round opened; it is in the
  audit trail and on the acknowledgement page.
- The measure "acknowledgement completion" is of the current round, and its
  help says so: the share starts again when a round opens.
- A round's closing moment is the database's clock, and the day the next
  opened is the day the check ran for; they differ only if a check is run
  for a day already past.
