# AI insights and suggestions: preparation

Status: the first release (decisions 1 to 5) is built in the API, behind
the gate of `ai-providers-and-allowances.md` ("Limits of name removal"):
it is offered to no client until Trustline's staff clear it (see "Built:
the first release"). The screens are not built. It adds a second job for the
AI assistant beside drafting documents (`ai-policy-drafting.md`): reading what
is already in the system and offering suggestions to the people who review,
investigate and decide. Limits on use and how it is sold are in
`modules-and-subscriptions.md`.

Trustline's clients are any organization, not only hospitals.

## What was asked

The AI should use the incidents and the other information in the system to
help automatically: suggest actions and solutions, and possibly the root
cause, so that administrators, reviewers and investigators have more insight.

## The principle

**The assistant suggests; a named person decides.** Every suggestion is shown
as a suggestion, with the records it is based on, and does nothing until
someone accepts it. It never triages, assigns, closes, signs off, changes a
score or writes to a record on its own. Accepting, changing or dismissing a
suggestion is recorded with who did it.

## What it suggests, and to whom

### On one incident

| Moment | Suggestion | For |
|---|---|---|
| A report arrives | A category and a severity to consider, with the words in the report that point to it; whether it looks like a duplicate of an open report | Whoever triages |
| At triage | The department that usually handles this kind of event; similar past incidents and how they ended | Whoever triages |
| While handling | Questions worth asking the reporter; missing facts (when, where, what was done) | The handler |
| At closure | A draft closure summary from the timeline, in plain words the reporter can read | The handler, to edit |

### In an investigation

| Suggestion | Detail |
|---|---|
| **Contributing factors to consider** | From the client's own factor list, each with the evidence in the record that points to it |
| **Possible root causes** | Offered as hypotheses to test, each with what would confirm it and what would rule it out. Never one answer |
| **Questions for the "five whys"** | The next question to ask, not the answer |
| **Similar investigations** | What they found and which actions worked |
| **A draft of the report** | From the findings the team has entered; the team writes the conclusions |

### Actions and solutions

- **Actions to consider**, drawn from what the client did after similar
  events and from the procedure that applies, each marked by strength:
  a change to the system or equipment is stronger than a reminder or
  training alone. The assistant says so when only weak actions are chosen.
- **Whether an action worked**: after a corrective action is completed, did
  events of that kind fall? Shown as figures with their period, for the
  person who checks effectiveness.

### Across many records (for the quality office and leadership)

- **Clusters and trends**: several reports that look like the same problem
  (one place, one piece of equipment, one step in a process), or a kind of
  event that is rising. Shown with the records behind it.
- **Links to propose**: an incident that looks related to a risk in the
  register; a risk whose incidents are increasing; a procedure that several
  incidents suggest is unclear or not followed; a training need.
- **A periodic digest**: what changed since the last one, in a page, for a
  committee meeting.

## What it may read

Only the client's own data, and only what the person asking may see:

| Source | Used for |
|---|---|
| Incidents: type, category, place, time, severity, description, timeline | Everything above |
| Investigations and their findings | Factors, causes, similar cases |
| Actions and whether they were effective | Actions to consider |
| Policies and procedures | Which document applies; where a gap is |
| Risks and their scores | Links to propose |
| Training records, as counts per department and course | Training needs |
| The client profile | Sector, structure, terms |

Rules on reading:

- **Permissions hold.** A suggestion is built only from records the user
  could open themselves. A department manager gets no insight drawn from
  another department's incidents.
- **Who reported is never an input.** The reporter's identity, and whether a
  report was anonymous, are not given to the assistant, so no suggestion can
  reveal or depend on it.
- **People are not the subject.** The assistant is not asked about, and does
  not name, an individual as a cause. It reasons about tasks, equipment,
  environment, process and organization. A suggestion that would single out a
  person is not shown. This matters for trust: staff stop reporting if the
  system appears to find someone to blame.
- **Personal details are removed** from text before it leaves Trustline,
  unless the client runs the model itself.
- **Nothing crosses clients.** No client's records inform another client's
  suggestions, and none are used to train a model.

## How a suggestion appears

- In place, beside the thing it concerns, in a panel marked as AI
  suggestions; never mixed into the record.
- Each one has: what is suggested, **why** (the records and passages it rests
  on, as links), and how sure the assistant is in plain words (several
  similar cases, or a single weak signal).
- Three choices: **use it** (it becomes a draft the person edits and saves
  under their own name), **dismiss it** (with an optional reason), or
  **ignore it**.
- **Root-cause and factor suggestions are hidden until the investigator asks
  for them**, and the investigation asks the team to record its own first
  view before showing them. A suggestion seen too early steers people toward
  it.
- When there is too little to go on, it says so and suggests nothing.

## When it runs

"Automatically" is kept modest, for cost and for noise:

- **On request** from a button, for anything expensive (causes, clusters, a
  draft report).
- **Once, quietly, when a report arrives**: the triage suggestions only,
  because they are cheap and timely. A client can turn this off.
- **On a schedule** for the digest and for trends, weekly or monthly as the
  client sets.
- It never sends a notification of its own for a single incident; it adds to
  what people already look at.

Each run uses credits from the client's AI allowance. Scheduled and
on-arrival runs stop first when the allowance is nearly used, so that
on-request help remains.

## Safeguards

- **Shown as a suggestion, always**, with its basis. No suggestion without
  evidence the user can open.
- **Recorded.** What was suggested, to whom, from which records and which
  model, and what the person did with it, are kept. An accepted suggestion is
  marked in the record's history as having started from the assistant.
- **No decision by default.** Leaving a suggestion untouched changes
  nothing: there is no "accept all", and nothing is accepted by a timer.
- **Checked for quality.** The share of suggestions used and dismissed, per
  kind, is visible to the client and to Trustline. A kind that is mostly
  dismissed is switched off or improved. Dismissal reasons are the feedback.
- **Each client chooses**, per kind of suggestion, what is on; all are off
  until switched on.
- **Honest about limits.** Trends from a handful of records are labelled as
  such. The assistant does not give legal, clinical or engineering advice,
  and says so where a suggestion touches those.
- **Languages.** Suggestions are given in the user's language; quality in
  Arabic needs checking with native reviewers before a client relies on it.
- **Data residency** follows the client's region, as for drafting.

## What has to exist first

Suggestions are only as good as the records under them.

| Suggestion | Needs |
|---|---|
| Triage help, duplicates, closure summary | Incidents (built) |
| Similar incidents | Incidents, with enough history at that client |
| Factors, causes, report draft | The investigations module (not built) |
| Actions to consider, effectiveness | The actions module (not built) |
| Links to risks, procedures, training | Those modules (not built) |
| Clusters and trends | A few hundred incidents at one client to be meaningful |

So the first step that can be built soon is small: triage suggestions,
duplicate detection and the closure summary on incidents. The rest follows
the modules.

A new client has no history. Until it has, suggestions come from its
procedures and profile only, and trend features stay off; this should be
said plainly at onboarding and in sales.

## Data to add (outline, not a schema)

- `ai_suggestions`: what was suggested, kind, the record it concerns, the
  records it was based on, model, when, for whom.
- `ai_suggestion_outcomes`: used, changed, dismissed, with who and why.
- `ai_settings`: per client, which kinds are on and when they run.
- A search index over the client's own records, kept inside the client's
  data region and under the same separation between clients, for finding
  similar cases.
- Use is metered through `ai_usage` (see `modules-and-subscriptions.md`).

## Decisions taken

1. **First suggestions:** the three on incidents: triage help, duplicate
   detection, and the draft closure summary.
2. **Root cause:** offered as hypotheses to test, each with what would
   confirm it and what would rule it out; never a single answer.
3. **Running on its own:** each client opts in. The scheduled digest and
   trend check can run daily, weekly or monthly, as the client sets.
4. **Learning stays inside the client.** Suggestions draw on that client's
   own data only. Nothing is learnt from, or shared with, another client.
5. **Suggestions on incidents that need a medical decision are off unless
   the client activates them and signs an agreement.**
   - **Off by default.** Such an incident gets no AI suggestion of any kind:
     no triage help, no cause, no action, no closure summary. The panel says
     that the assistant is not used on this incident, so its absence is not
     taken for "nothing to suggest". These incidents are also left out of
     what the assistant reads when it looks for similar cases and trends.
   - **How an incident is known to need one:** each client marks which of
     its incident categories are clinical, and whoever triages can mark any
     single incident as needing a medical decision. Either is enough. A
     report in a clinical category is treated this way from the moment it
     arrives; when in doubt the incident is treated as needing one.
   - **Activating the option.** A client that wants suggestions on these
     incidents switches on "AI suggestions on clinical incidents" in its
     settings. The switch does nothing until an agreement is signed:
     - The agreement states that a suggestion is a draft and not medical
       advice, that every such suggestion must be reviewed by a specialist
       in the field, that the final approval is signed by a person, and that
       the client remains responsible for its decisions.
     - It is accepted in the product by a person the client has authorised
       to commit it (a new permission, held by nobody until granted), who
       re-enters their password. Trustline staff then confirm in the admin
       portal that the signed contract addendum is on file. Both steps are
       needed, and both are in the audit trail with name and time.
     - The version of the agreement accepted is kept. If its text changes,
       the option pauses until the new version is accepted.
     - The client can switch the option off at any time, with immediate
       effect; Trustline staff can suspend it.
     - It is a separate entitlement on the subscription, so a plan can
       include or exclude it.
   - **When it is on,** suggestions on these incidents carry a second notice
     beside the standard one: "This incident needs a medical decision. This
     is a draft only: it must be reviewed by a specialist before it is
     used." Using such a suggestion asks the person to confirm that a
     specialist has reviewed it, and records who.
   - **Not before a legal view.** Offering this option at all needs the
     legal check on medical-device rules in each country where it is sold;
     until that is done the switch is not shown to clients.
6. **A person signs the final approval, everywhere.** Whatever the assistant
   drafted or suggested, closing an incident, approving an investigation
   report, approving an action and approving a document are done and signed
   by a named person. The assistant can never be that signer.
7. **Always marked as a suggestion.** Every place a suggestion appears
   carries the same plain notice, in the user's language, that cannot be
   switched off or styled away:

   > This is a suggestion from the AI assistant, based on the records listed
   > below. It can be wrong or incomplete. Check it and investigate further
   > before you decide.

   The notice is repeated in anything exported or printed that contains a
   suggestion, and a text that began as a suggestion says so in its history
   after a person has taken it over.

## Built: the first release

What the API does now, for decisions 1 to 5, and what was chosen where this
document was silent (**Chosen**). Every request goes through
`AiService.run(…, 'insights', …)` (`ai-providers-and-allowances.md`).

### Not offered until cleared

- Trustline's staff clear insights for every client at once:
  `PUT /platform/ai/insights-clearance`. The clearance is
  `ai_platform_settings.insights_cleared`, and it is **off by default**.
- It is cleared on the legal review's written acceptance (`basis:
  "legal_review"`), with that acceptance's reference. Clearing on a
  recogniser of named entities is refused until one is built (400
  `entity_recognition_not_built`). Each change goes in the platform log
  (`ai_insights_clearance_changed`).
- While it is off, the foundation refuses every insights request as
  `ai_not_offered` with `reason: "not_cleared"`, however the client is
  configured. The client's AI settings show insights as not offered.
- The assistant feature (step 5) is not built, and has no such gate yet.

### Settings (`GET/PUT /ai/insights/settings`)

- For `settings.manage` over the whole organization.
- **Every kind is off until the client switches it on.** The kinds are:
  - `triage`: a category and a harm level to consider;
  - `duplicates`: possible duplicates among the open reports;
  - `closure_summary`: a draft closure summary;
  - `cause_hypotheses`: possible causes as hypotheses.
- **When they run** (decision 3): `on_request` (the default), `on_arrival`,
  or `daily`. Only `triage` and `duplicates` ever run on their own; the
  others run only when someone asks.
- **Clinical categories:** each of the client's incident categories can be
  marked as needing a medical decision. Of the starting categories, those
  of a patient's care start marked, and so does equipment, which includes
  medical devices (**Chosen**: when in doubt, it needs one). These are
  medication, fall, infection, equipment, identification, clinical care and
  laboratory. Migration 0085 marks them for the clients that already exist,
  and tells each in its audit trail.
- The client's switch of the medical option is saved here too.
- Each change raises a revision; a change saved from an out-of-date screen
  is refused. Every change is audited (`ai_insight_settings_changed`).
- The page also shows how the month's suggestions fared, per kind: shown,
  used, dismissed, too little to go on.

### Suggestions on an incident (`/ai/insights/incidents/:id/suggestions`)

- **Chosen: who sees them** is whoever may triage the incident
  (`incidents.triage` covering its place or its department).
  - Someone who cannot see the incident gets 404.
  - Someone who sees it only as its reporter gets 403 `outside_scope`.
- **What the assistant reads.** The incidents area serves it
  (`incidents/ai-sources.service.ts`), so the insights never touch the
  incident tables.
  - It reads what happened, where, when, how badly, and the reporter's own
    words.
  - **It never reads who reported, how the report arrived, or anything
    that would tell whether it was anonymous.** A named report and an
    anonymous one are sent alike.
  - `people` holds the users the record names: whoever triaged, handled,
    closed or commented. The reporter is never looked up.
  - Every text of a record goes in through `asData()`.
- **Triage:** a category among the client's active ones, and a harm level.
- **Duplicates** are looked for among the client's open reports of the
  last 30 days, eight at most.
  - For a person, these are only the reports they see in full.
  - For what runs on its own, only those of the same place or department.
  - Never one that needs a medical decision, unless the medical option is
    in force.
  - A reference the assistant gives that was not among those sent is
    dropped.
- **Closure summary:** written from the moves of the timeline that the
  reporter is shown, and the comments everyone may read. No actor, nothing
  internal.
- **Possible causes** (decision 2):
  - They are asked for only with the team's own first view (`ownView`,
    400 `own_view_required`).
  - Each hypothesis has its factor (task, equipment, environment, process,
    organization, communication: never a person), what would confirm it,
    and what would rule it out.
  - **Never one alone:** fewer than two that hold up means "too little to
    go on".
  - They are hidden from the panel until asked to be shown
    (`?causes=shown`); until then only their number is said.
- **Evidence.** Every passage the assistant quotes must be found word for
  word (spaces and case aside) in the records sent; any other is dropped.
  - A suggestion with no evidence the person can open is not shown.
  - A duplicate the viewer cannot open is left out.
- **A person is never the subject.** A suggestion is withheld, and never
  shown, when the model's own words name a person, that is, hold a
  placeholder of name removal. This covers a triage reason, a duplicate's
  reason, a summary, or a cause; a withheld hypothesis is dropped and the
  others are kept.
- **Statuses:**
  - `open`;
  - `empty` ("too little to go on", shown as such);
  - `withheld` and `failed`, never shown;
  - `used` and `dismissed`.
- **Notices.** The panel and every suggestion carry the fixed notice of
  decision 7, in the reader's language. On an incident that needs a
  medical decision, under the medical option, they also carry the second
  notice of decision 5. Both come from one source (`insights/notices.ts`).
  The Arabic and French are to be checked by the language reviewers.
- **Use and dismiss:**
  - `POST /ai/insights/suggestions/:id/use` returns the suggestion's
    content as the person's draft, which they edit and save under their
    own name through the incident's own routes. Nothing of the incident
    changes.
  - `POST /ai/insights/suggestions/:id/dismiss` takes an optional reason.
  - Each is once only (409 `suggestion_decided`) and is audited on the
    incident (`ai_suggestion_used`, `ai_suggestion_dismissed`), so the
    incident's history shows that a text started from the assistant.
  - Leaving a suggestion alone changes nothing.
- **Recorded.** `ai_suggestions` keeps each suggestion:
  - its kind, what made it, its language;
  - its content and evidence, its confidence;
  - the AI request and the model;
  - who asked, and the team's view;
  - who used or dismissed it, why, and the specialist.

  Making one is audited on the incident (`ai_suggestion_made`, with its
  outcome). A trigger (`ai_suggestions_written_once`) lets the content be
  written once and the decision added once, by any role.

### Incidents that need a medical decision (decision 5)

- An incident needs one when its category is marked clinical, or when
  whoever triages it marks it: `POST /incidents/:id/medical-decision
  {needed}` (`incidents.triage` over it). Marking is audited
  (`incident_medical_decision_marked`).
- Without the medical option in force, there is no suggestion of any kind
  on such an incident.
  - Asking is refused with 409 `ai_medical_decision`, before anything is
    sent.
  - The panel says `used: false, reason: "medical_decision"`, so the
    absence is not taken for "nothing to suggest".
  - Existing suggestions are hidden, and cannot be used or dismissed.
  - Such incidents are left out of the duplicates the assistant reads.
- **The option is in force** only when every one of these holds:
  - Trustline's staff allow it for the client (`medicalOptionAllowed`,
    which also suspends it);
  - the plan includes it (the `clinicalAiSuggestions` extra);
  - the client has switched it on;
  - the agreement of the version in force is signed;
  - Trustline has confirmed the signed addendum.

  While Trustline does not offer it, the client is not shown the switch at
  all (`medicalOption: null`).
- Under the option, a suggestion is marked `medical`. Using it requires
  the specialist who reviewed it, an active user of the client (400
  `specialist_required`, `unknown_specialist`), who is recorded.

### The medical option's agreement

- **The text is a draft for legal review, and says so in its first line.**
  It is in `insights/agreement.ts`, in English, Arabic and French, with a
  version (`2026-11-draft-1`).
- It is read with `GET /ai/insights/medical-agreement` and signed with
  `POST` of the same path. Both need **`ai.medical_agreement`, a new
  permission held by nobody**, not even the Administrator. Whoever manages
  the whole organization's settings may give it to someone else.
- The signer sends the version and the hash of the text they were shown,
  and their password, or their signing PIN if they have no password. It is
  checked and counted as any signature.
  - The text actually signed is kept, with its hash and how it was signed
    (`ai_agreements`), and audited (`ai_medical_agreement_signed`).
  - A text that is no longer the one in force is refused (409
    `agreement_version_changed`).
- Trustline's staff then confirm that the signed addendum is on file:
  `POST /platform/tenants/:id/ai/medical-agreement/confirm`, with its
  reference.
  - It is once per agreement, for the version in force only.
  - It goes in the platform log and in the client's own log
    (`ai_medical_agreement_confirmed`).
  - A signed agreement never changes otherwise (trigger
    `ai_agreements_signed_once`).
- A change of the text is a new version: the option pauses until the new
  version is signed and confirmed.

### Runs on their own (`InsightsCheck`, every five minutes)

- **On arrival:** once for each report that arrived since the client
  switched it on, while it waits for triage.
- **Daily:** once a day per client, over the reports of the last two days
  that still wait for triage.
- They run by nobody. Each report gets each kind once, whatever the
  process: the suggestion's row is the claim, taken before the assistant
  is asked.
- They are never run on an incident that needs a medical decision without
  the option. They notify nobody.
- **They stop first when 80% of the month's allowance is used,** so that
  what people ask for remains.

### Trustline's view

`GET /platform/tenants/:id/ai` adds:

- `insightsCleared`;
- the agreement as last signed (version, hash, when, how, confirmation),
  never the signer's name;
- the month's outcomes per kind, as counts only.

The counts come from the definer function `ai_suggestion_outcomes()`. The
portal reaches no suggestion.

### Not built yet

- The screens.
- The other suggestions: those of investigations, actions, links, clusters
  and trends, and the digest. Their modules are not built.
- A search index for similar cases: duplicates are found among recent open
  reports by place and category.
- A suggestion used and then changed is recorded as `used` only. The
  incident's own routes do not yet say that a saved text began as a
  suggestion; the audit entry says it.
- A notice in exports and prints of a suggestion: suggestions are exported
  as data (`ai/suggestions`), not printed.

## Still to decide

- **Who sees suggestions:** everyone who handles a record, or the quality
  office first. Built for now: whoever may triage the incident.
- **The AI service and where it runs**, as for drafting.

## Quality review 4 (30 November 2026): A1 and A3

- **A1, a comment the assistant drafted:**
  - The person can edit it on the confirmation card before confirming (`body`, up to 2,000 characters, like any comment).
  - Edited or not, once posted it says "Drafted with the AI assistant", both on the comment (`draftedWithAssistant`) and on its timeline entry (`details.draftedWithAssistant`), as decision 7 requires.
  - The reporter sees the mark too when the comment is visible to them.
  - The audit entry `assistant_comment_added` records `edited`, and `incident_commented` records `draftedWithAssistant`.
- **A3, what counts as used:**
  - **Noted:** similar reports and possible causes save nothing on the incident, so their button is "Noted". They are shown as `noted` and kept out of the share used (`outcomes.byKind.<kind>.noted`). They are stored as `used`, so no migration was needed. Trustline's portal counts them the same way.
  - **Replaced:** a newer suggestion of the same kind replaces an older open one. The older one is no longer listed, and deciding it answers 409 `suggestion_replaced` with the newer one's id. It is left out of the client's outcome counts. Trustline's portal counts come from `ai_suggestion_outcomes()`, which doesn't know about replacement yet and needs a migration for it.
  - **Closure summary:** offered only once the incident is in progress or later; before that, 409 `ai_not_yet`.
