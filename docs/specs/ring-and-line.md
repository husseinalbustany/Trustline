# The ring and the line

Status: first screen, record pages, risk map, my training and the quiz built
on `feature/ring-and-line`. Not merged, not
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

- It opens on what Trustline is and what it does (`features.tsx`), in the
  owner's order of 26 December 2026: a headline and two sentences, then the
  features by name, each with one sentence and a way in, then the ring.
  Which features: the menu's own rule (`visibleSections`), so only what the
  client has and the reader may open is named, in the two sentences too. The
  words are `dashboard.about`; the infosec profile has its own.
- Phone: the features hang on one line that runs down to the ring, six of
  them and "Show all"; tablets have two columns; from 64rem all of them stand
  in rows across the page (four columns, six from 80rem). A client without
  the incidents module has the same opening above its figures.
- Beside the ring, two sentences say what an arc is and what a decision is
  (`dashboard.now.ring`, `decision`). Nobody has to guess.
- The ring and the lines open the dashboard's work where the client has the incidents module; the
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

## The head of a record (`now/light-head.tsx`, `ui/record-header.tsx`)

Every page with a record's head opens in the light, with the same parts as
before (ui-refresh 5.5): reference and title, pills, facts, actions; on a
phone the actions stay in the bar at the foot. Beside them, a ring where the
record has something to close:

| Record | The ring | In its middle |
|---|---|---|
| Report | its five stages, those behind it lit | time left for the live deadline, or the stage |
| Investigation | open, in review, approved | days to its due date |
| Risk | today's score out of 25, faint up to the inherent one, a mark at the target | the score and its band |
| Document | the time from its last review to the next | time to its review |
| Action, course asked for | the time from the day it was given to the day it is due | days left |
| Training session | planned, signing, held | the stage |
| My training | one arc for each course asked for | how many are still to do |

- Red: late, or an extreme risk. Amber: it waits for the reader, or a risk
  above tolerance, high or due for review. Calm otherwise. In a head only the
  ring turns amber; the field behind stays in the look's own colour.
- A record with nothing to close has no ring, only a quiet light in the
  corner, held dark enough for a long title to cross it.
- The tokens inside the light take their dark values in either theme
  (`color-scheme: dark`), so pills and buttons need no second set. Its
  buttons are white and glass.
- `lib/record-ring.ts` makes the arcs, `now/use-ring.tsx` gives them their
  words (`ui.ring`).

## On the pages

- **What happened** (`now/story.tsx`): a report's, an investigation's, a
  risk's and an action's events are stops on one line, longer where more time
  went by, which it says ("3 days later"). A report ends in its next deadline.
- **5 Whys**: each answer stands one step deeper than the one before; the
  last one, the candidate for a root cause, is filled.
- **Ratings**: inherent, current and target on one line from worst to best
  (`RiskWay`). The list and the matrix under it are as before.
- **Risk map**: the matrix fills the width it has, in the light; cells with
  risks are lit and link to the register as before. The printed register
  keeps the plain one.
- **Document**: the text is on paper; what changed in the version is shown
  before the text to whoever is asked to acknowledge it; a small ring in the
  corner follows how far a long text has been read. It is for the eye only
  and is recorded nowhere.
- **Quiz**: one question at a time, in the light. Every question stays in
  the form, so answers are kept and sent as before. Enter goes to the next
  question; only the last one sends.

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

- Print: the light and its ring are not printed; a head prints as a plain
  heading.
- Lists, forms and settings stay on paper, with their plain page header: the
  light is for the one thing in front of the reader.
