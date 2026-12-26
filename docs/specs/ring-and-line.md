# The ring and the line

Status: first screen built on `feature/ring-and-line`. Not merged, not
deployed. The owner chose this direction from design previews on 25 December
2026 ("Pulse" and "Horizon", joined).

## The rule of the design

- **One thing at a time stands in the light.** A ring on a dark, moving field
  of light, with the one matter to decide now.
- **Everything at once stands on paper.** One line per matter on one time
  axis: the day it began, now, the day it is due.
- The ring and the lines are the same things: an arc on the ring is a line
  on the axis. Each turns into the other.

## The first screen (`components/now`)

- It opens the dashboard where the client has the incidents module; the
  figures, dates and tasks follow it. It replaces "Recent incidents".
- It asks `GET /incidents?open=true&sort=due&pageSize=24`, so it shows only
  what the reader may see. Above 24 it says how many there are and links to
  the list.
- What waits for the reader (`matters.ts`): a new report for who may triage,
  one awaiting sign-off for who may sign off, one assigned to them. The API
  checks again when they act. Someone who sees a report only as its reporter
  is sent no deadline, and none is drawn.
- Phone: the light fills the screen between the bars, and scrolling unrolls
  each arc into its line. From 64rem: the light at the start, the lines
  beside it, the unrolling played once, and a thread from the chosen arc to
  its line.
- The light is red while something of the reader's is late, amber while
  something waits for them, calm otherwise, in the colours of the hospital's
  look. It never says anything the words beside it do not say.

## In the lists

- Reports list: under the status, how far the report has come, as five stops
  (`StageLine`). None for a report not taken forward or a duplicate.
- Risk register: under the score, the risk's line from its inherent rating
  through today's to its target (`RiskLine`), the scores read out.

## Kept to

- Words: `dashboard.now` in the three dictionaries. Layout mirrors.
- Contrast: the light is held dark enough for white text everywhere but on
  the ring itself (`light.ts`).
- Reduced motion: no unrolling, no turning, the light stands still.
- High contrast (forced colours): the light and the ring are not drawn; the
  count, the card and the lines' words say everything.
- Cost: the light is drawn at half size at most 30 times a second, only
  while it can be seen. A scroll on a phone moves only what was measured
  when the page was laid out. No new package.
- `lib/ring.ts` holds the geometry, tested in `ring.test.ts`
  (`pnpm --filter web test`).

## Next

The light and the ring on the other screens: a report's story and its
investigation, risks, documents and training.
