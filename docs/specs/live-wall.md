# The live wall

The first screen. Status: built on `feature/live-wall`. Not merged, not
deployed. Chosen by the owner on 26 December 2026 from two previews, after
the ring on this screen did not please on a 2560-pixel monitor with nothing
open: a huge ring saying "All clear", an empty half, and a light that his
graphics card cut into blocks.

## What it shows

1. **What Trustline is**: the headline and two sentences of
   `dashboard.about`, naming only what the reader may open.
2. **How things stand**: how many are late and how many wait for the reader,
   with the next three things. Late ones first, the oldest at the top; then
   what waits for the reader; then what comes next. So a quiet day shows
   what is coming, not an empty box.
3. **Every feature as an open panel**, in the owner's order: its name, one
   sentence, a figure, a drawing and its next date. The whole panel opens the
   feature.

The figures, dates and tasks of the dashboard follow it, as before.

## Where each part comes from

No server change: each panel asks what its own page asks (`wall-data.ts`).

| Panel | Figure | Drawing |
|---|---|---|
| Incidents | open reports | reports of the last twelve months; without `reports.view`, sorted and unsorted |
| Documents | share of acknowledgements given (due ones; before any is due, all asked) | fifty strokes; for staff, their dates |
| Training | share of required training done | the four lowest units; for staff, their dates |
| Investigations | open and in review | dates |
| Actions | open | in hand, due soon, late, waiting for a check |
| Risks | high and extreme | the risk map |
| Committees | the day of the next meeting | dates |
| Reports | with two past months or more, one measure against its target; before that, how many measures are on target | its trend; or the measures, those off target first |
| Compliance checks | share done on time in twelve months | dates |
| Outside providers | on the register | dates |
| Card data systems | on the list | dates |
| Assistant | none | none |

- Dates, "Next" and the late rows come from `GET /calendar?scope=all`, two
  months back and two ahead, and from the open reports' deadlines.
- **Late** is counted by each feature itself, however long ago; the calendar
  adds the kinds no other count holds (`lateOf`). "Nothing is late" is said
  only when every one of those answers is in, and never to someone who only
  reports or to a reviewer from outside, who are sent no deadlines. Training
  counts everyone's within reach for who follows it. The provider count reads
  the first page of the register (20) beside the calendar's two months.
- Someone who reads the reports of some units only sees one of them, the
  Reports page's own first choice, named in the panel.
- Document review dates are for those who look after documents, or own one.
- Panels follow the menu's rule (`visibleSections`); reads a person may not
  make are not asked for, and the API refuses them anyway. Someone who only
  reports is told nothing of lateness of reports. Compliance checks are shown
  as their list shows them: all to who reads them all, to others their own.
- **Nothing yet**: a panel with no records stands unlit, with a way to begin
  for who may. When the whole organization is empty, "how things stand" gives
  the first steps instead (`stepsFor`).

## How it is laid out

- By the width it has, not the window's (container queries), since the menu
  beside it may be open, slim or on top: one column; two from 38rem; rows of
  twelve parts from 62rem; the wide rows from 100rem.
- `rowsOf` (`lib/wall.ts`) shares the panels out so that any set of them
  fills its rows to the edge.
- Dark in every theme, in the three looks' own colours (`wall.css`).

## The light

Plain CSS gradients that drift slowly, and stand still for someone who asked
for less motion. No graphics program, so no graphics card can tear it. The
light behind the heads of records (`light.ts`) is still one; its corners are
numbered in whole numbers, so that two neighbours always agree on the corner
they share, however a card rounds.
