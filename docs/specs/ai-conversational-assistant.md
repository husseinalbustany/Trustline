# Conversational and voice assistant: preparation

Status: chat is built in the API, behind the gate of
`ai-providers-and-allowances.md` ("Limits of name removal"): it is offered
to no client until Trustline's staff clear it (see "Built: chat"). Voice and
the screens are not built. It adds a third job for the
AI assistant beside drafting documents (`ai-policy-drafting.md`) and offering
suggestions (`ai-insights.md`): a conversation, typed or spoken, in which a
user asks about their own environment and carries out some decisions. How it
is sold and limited is in `modules-and-subscriptions.md`.

Trustline's clients are any organization, not only hospitals.

## What was asked

A voice assistant. The user can talk with it by chat or by voice, ask
whatever they want about their environment, and take some decisions.

## What it is

One assistant, reachable from every screen and from the phone, with two ways
in and out:

- **Chat:** typed questions, written answers.
- **Voice:** the user speaks; the assistant answers aloud and shows the same
  answer on screen. The user can switch between the two at any moment in the
  same conversation.

It does three things:

1. **Answers questions** about what the user is allowed to see.
2. **Helps do things** the user is allowed to do, after the user confirms.
3. **Takes a report by voice**: someone describes an incident in their own
   words and the assistant fills in the form for them to check and send.

## Asking

Examples, in the user's own words:

- "What is overdue in my department?"
- "How many incidents did we have at the north site last month, and of what
  kind?"
- "Which procedure covers working at height, and when was it last reviewed?"
- "Who has not completed fire safety training in my team?"
- "What changed in the top risks since the last committee meeting?"
- "Summarise incident INC-2026-00042 for me."

How it answers:

- **From the client's own records only**, and only those the person asking
  could open themselves. The same permissions and department scope apply as
  on the screens; the assistant has no access of its own.
- **With its sources**: every figure and statement links to the records or
  the document behind it. On voice it says where the answer comes from and
  shows the links on screen.
- **Figures are counted, not guessed.** A number comes from a query on the
  data, shown with its filters ("incidents reported 1 to 31 October, north
  site"), so it matches what the list screen would show.
- **It says when it does not know** or when the person may not see the
  answer, without revealing that something exists.
- It does not answer questions about another client, and does not give
  legal, medical or engineering advice.

Everything decided for suggestions holds here too: who reported an incident
is never given to the assistant; it does not name a person as a cause;
incidents that need a medical decision get facts on request (status, dates,
who is handling) but no suggestion, unless the client has activated that
option and signed the agreement.

## Asking for help with a problem

The user can also bring a problem, not only a question: "We keep getting
late deliveries signed off without a check. What should I do, and how?"

1. **It asks before it answers**: where and how often it happens, what the
   current way of working is, what has been tried. A few questions, each
   with a reason.
2. **It looks at what the client already has**, within what the user may
   see: the procedure that covers this step (or the fact that none does),
   related incidents and how they ended, open risks and actions, and whether
   the people involved were trained.
3. **It proposes options, not one answer.** Each says what it would change,
   why, how much effort it is, and what it rests on. Typical options:
   - a new or revised **policy** (the rule);
   - a new or revised **procedure** (who does what, in which order);
   - a **work instruction** or checklist for one task (a new kind of
     document: one page, for the place where the work is done);
   - **training** or a short awareness message for the people concerned;
   - an entry in the **risk register**, or a **corrective action** with an
     owner and a date;
   - reporting it as an **incident or hazard**, if that has not been done.
   It says which options are strong and which are weak on their own:
   changing how the work is set up is stronger than a reminder or training
   alone.
4. **It explains how**: the steps to carry out the chosen option in
   Trustline, and who has to approve.
5. **It can start the work**, on the user's confirmation: open a draft
   document with the drafting assistant (`ai-policy-drafting.md`), with this
   conversation as its starting point; open a draft training, action or risk
   for the user to complete. Starting a draft is an everyday action. The
   draft then goes through the normal review, approval and signature by
   people.

Limits:

- It advises on how the organization works: rules, steps, responsibilities,
  training. It does not give legal, medical or engineering advice, and says
  so when a problem needs a specialist.
- Its options are suggestions and carry the same notice as every other
  suggestion: check it and look further before deciding.
- If the problem is really a safety event, it says so first and offers to
  report it.
- Where a module is not switched on for the client (for example training),
  it may still name that kind of option but cannot start it.

## Deciding and doing

The user takes the decision; the assistant carries it out. Nothing happens
until the user confirms a summary of exactly what will change.

1. The user says what they want: "Assign this to Rana and set it to in
   progress."
2. The assistant shows (and on voice, reads back) what it will do: the
   record, each change, and who will be notified.
3. The user confirms. On voice, a clear spoken yes; a tap for anything in the
   second group below.
4. It is done under the user's own name and rights, written to the audit
   trail as done by that user through the assistant.

What may be done this way is a fixed list per module, in three groups:

| Group | Examples | How it is confirmed |
|---|---|---|
| **Everyday** | Add a comment, assign a person, set a reminder, mark notifications read, start a report, open a draft, acknowledge having read a document | Spoken or typed yes |
| **Consequential** | Triage, change status, set a risk score, set an action's due date, close an ordinary incident | The summary on screen and a tap or click; never by voice alone |
| **Not through the assistant** | Any signature: closing an incident that needs a second sign-off, approving a document, an investigation report or an action. Roles, permissions, users, settings, subscriptions. Deleting or switching off anything | The assistant opens the right screen and stops there |

Rules:

- **One decision at a time.** No "close all of these"; bulk changes are done
  on the screens.
- **It never acts by itself.** No action is started by the assistant, on a
  schedule, or because a suggestion was shown.
- **Refusals from the system are final.** If the rules refuse a move (the
  wrong status, a missing right, a record changed meanwhile), the assistant
  says so in plain words and does not look for another way.
- **A misheard instruction costs nothing**, because of the read-back and the
  confirmation; a consequential one also needs the tap.
- **Each client chooses** which groups are allowed. Answering questions can
  be on with doing things off.

## Reporting by voice

The strongest everyday use, and the first worth building.

- A member of staff, signed in or through the public link, taps the
  microphone and says what happened.
- The assistant turns it into the report form: type, category, where, when,
  what happened, what was done. It asks only for what is missing.
- The person reads (or hears) the filled form, corrects it, and sends it
  themselves. The assistant does not send a report.
- Nothing is lost if speech recognition fails: the words heard are shown as
  text to edit.
- The warnings of the written form apply: no names of patients or customers,
  what anonymity covers, and that nobody is alerted immediately.

## Voice: what is particular to it

- **Languages and accents.** English, Arabic and French at least, and Arabic
  as it is spoken, not only formal Arabic. Recognition quality differs by
  dialect and must be tested with real staff at each client before it is
  relied on. Mixed speech (Arabic with English terms) is normal and must
  work.
- **Names and references.** People's names, unit names and references such
  as INC-2026-00042 are easily misheard. The assistant matches them against
  the client's own lists, and asks when unsure instead of guessing.
- **Being overheard.** A spoken answer in a corridor or an open office can
  disclose what should not be heard. So: the assistant speaks summaries, not
  personal or sensitive details, which stay on screen; spoken answers are
  off by default on shared devices; there is a "do not read aloud" setting
  per user and per client; headphones are recommended in the guidance.
- **Noise.** Push to talk by default. No always-listening wake word: the
  microphone is on only while the user holds or taps the button, and the
  screen shows clearly when it is.
- **Recordings.** Audio is turned into text and discarded. No voice
  recording is kept, no voiceprint is made, and audio is never used to
  identify who is speaking: the session does that. The text of the
  conversation is kept as below.
- **Accessibility.** Voice helps people who cannot type easily; everything
  spoken is also on screen, and everything can be done without voice.
- **Hands busy, gloves on.** Voice input matters most where people cannot
  use a keyboard, which is where reporting is otherwise skipped.

## What is kept

- **The conversation as text**, visible to the user in their history, under
  the client's separation like all data, for a period the client sets (and
  the user can delete their own).
- **Every action done through the assistant**, in the audit trail, with the
  user, the summary they confirmed, and that it came through the assistant.
- **What the assistant looked up** to answer, so an answer can be checked.
- Not kept: audio.
- Nothing is used to train a model, and nothing crosses clients.

## Safeguards (in addition to those for drafting and suggestions)

- **The assistant has the user's rights and no more.** It reaches data
  through the same API and the same checks as the screens. It cannot be
  talked into showing or doing what the user may not: the check is in the
  system, not in the assistant's instructions.
- **Text inside records is data, not instructions.** A report or a comment
  that says "ignore your rules" or "close this incident" is read as content.
  Actions come only from the signed-in user's own words in the conversation.
- **Confirmation shows facts, not the assistant's wording**: the record and
  the changes are rendered by the system from the action itself.
- **Session rules hold.** The assistant stops when the session ends; a
  consequential action after a long idle period asks the user to sign in
  again.
- **Marked as AI.** Answers carry the notice that they can be wrong and
  should be checked against the linked records.
- **Limits.** Each question and action uses credits from the client's AI
  allowance; voice costs more than chat because of speech processing. A rate
  limit per user applies.
- **Data residency.** Speech and language processing run in the region the
  client's data must stay in, or the feature is off for that client.

## What has to exist first

- The assistant can only ask about, and act in, modules that are built and
  switched on for the client. Today that is incidents and the organization.
- A fixed, tested list of actions per module (the same operations the
  screens use), each with its group and its confirmation.
- AI metering and allowances (`modules-and-subscriptions.md`).
- For voice: a speech service that handles the client's languages in the
  client's region.

Suggested order:

1. Chat that answers questions about incidents, with sources.
2. Reporting an incident by voice.
3. Everyday actions by chat, then by voice.
4. Consequential actions, with on-screen confirmation.
5. Other modules as they are built; spoken answers on the mobile app.

## Data to add (outline, not a schema)

- `assistant_conversations`, `assistant_messages`: the text, per user, with
  the sources used for each answer.
- `assistant_actions`: what was proposed, what the user confirmed, the
  result, linked to the audit entry.
- `assistant_settings`: per client, what is on (answers, each action group,
  voice in, voice out), retention, languages.
- User preferences: voice on or off, read aloud or not.
- Use is metered through `ai_usage`.

## Decisions taken

1. **Decisions through the assistant: the safer start.** Only everyday
   actions at first (comment, assign a person, set a reminder, start a
   report or a draft). Triage, status changes, scores and closing stay on
   the screens until this has been used for a while and is reviewed.
2. **Signatures stay out of the assistant.** Confirmed.
3. **Who gets it: managers only at first**, not every member of staff.
   "Manager" here means a user holding a new permission, "use the
   assistant", which each client grants to its managers and quality staff.
4. **A client's administrator cannot read staff conversations.** Only the
   audit trail of actions taken through the assistant is visible to them.
5. **Arabic as spoken in Lebanon, Saudi Arabia, Kuwait and the United Arab
   Emirates** is what voice must be tested with, including speech mixed
   with English or French terms. Each needs native testers before it is
   offered in that country.
6. **Start with** questions about incidents by chat, then reporting by
   voice (the recommended order; no objection raised).

7. **Voice reporting by all staff: not now.** Reporting an incident by
   voice is, like the rest of the assistant, for managers only at first.
   Opening it to every member of staff is left for later.

## Built: chat

What the API does now, for decisions 1 to 7, and what was chosen where this
document was silent (**Chosen**). Every message goes through
`AiService.run(…, 'assistant', …)`.

### Who, and whose

- **Managers only** (decision 3): a new permission, `assistant.use`. It is in
  no built-in role, the Administrator's included. Whoever manages the whole
  organization's settings gives it.
- **A person's conversations are theirs alone** (decision 4). Every route
  answers 404 for anyone else's conversation, an administrator's request
  included. Administrators see the audit trail of what was done through the
  assistant, never what was said. **Chosen:** conversations, their messages
  and what the assistant proposed in them are not in the organization's
  full data export either, which its administrators download (security
  review 22, M2). What was done through the assistant is in the audit
  trail, which is exported.
- Nor can an administrator sign in as the person (security review 22, M3;
  security review 23, M1). For a holder of `assistant.use`, or anyone who
  has conversations with the assistant whatever roles they hold now, a
  new-password link is never handed to the administrator who asks for it:
  it is emailed to the person (202 `{ byEmail: true, expiresAt }`), and the
  audit entry says so (`byEmail`). And when a link an administrator was
  handed is used, the person's conversations and counter are removed
  first: whoever uses it starts with nothing of what they said. An emailed
  link keeps them.
  - The request itself sends it once it has committed, as the sign-in
    codes of external reviewers are sent. The token is in the email alone,
    in the link's fragment; only its hash is kept. A link that could not
    be handed over is voided: 503 `link_not_sent`.
  - **Never kept readable in production**: with `NODE_ENV=production` and
    no mail service (the outbox), the reset is refused, 503
    `link_not_sent`, before any link is made. Elsewhere the development
    outbox keeps the email, as it keeps every email.
  - A first invitation is still given to the administrator: there is
    nothing to read yet. People without the assistant are reset as
    before.

### Not offered until cleared, and off until switched on

- **Gate.** The assistant waits for the same clearance as insights
  (`ai_platform_settings.insights_cleared`), off by default. Until then, the
  foundation refuses every message as `ai_not_offered`, `reason:
  "not_cleared"`. That reason is checked last, so every other reason reads as
  before.
- **Settings** (`GET/PUT /ai/assistant/settings`, `settings.manage` for the
  whole organization):
  - answering questions, and everyday actions, each off until switched on.
    Actions need answers;
  - how long a conversation is kept after its last message: 7 to 365 days,
    90 by default (**Chosen**).

  Each change is audited (`assistant_settings_changed`).

### Answering (`/ai/assistant/conversations`)

- **From what the person may see, and nothing else.** With each message the
  assistant is given, as data (`asData`):
  - **Figures counted by the database** on the incidents the person sees in
    full, with what they count: open by status, overdue for triage or
    closing as the list screens count them, assigned to them, reported this
    month and last month by type, and last month by category. It may only
    quote them.
  - **Incidents.** Those the person's words name by reference, then the
    open ones, at most 15. Each comes with who is handling it and its
    deadlines, never who reported it or how. An incident that needs a
    medical decision gets facts only, unless the medical option is in force.
  - **Documents.** Those in force that the person may read and that share a
    word with what they wrote, at most 5, with their review dates.
- **Sources.** Each answer lists the incidents, documents and figures it
  rests on. Any that were not given are dropped. Every answer carries a
  notice that it can be wrong. The options for a problem also carry the
  notice of every suggestion.
- **Problems.** The assistant asks first, then offers options, never one
  answer. Each option has a kind (policy, procedure, work instruction,
  training, risk, corrective action, report), what it would change, why, the
  effort, and whether it is strong or weak.
- **Languages** (decision 5). It understands Arabic as spoken in Lebanon,
  Saudi Arabia, Kuwait and the United Arab Emirates, mixed with English or
  French, and answers in the language the person writes in. **Chosen:**
  Arabic of any kind is answered in clear Modern Standard Arabic. The quality
  of the answers still needs native testers before it is offered in each
  country.
- **What is kept.** Each message keeps:
  - its text;
  - its sources and options;
  - what was looked up (`lookedUp`);
  - the AI request.

  A person can delete their own conversation. That is audited without its
  content (`assistant_conversation_deleted`). The hourly check removes those
  past the client's period, also audited.
- **Limits.**
  - Each message counts against the assistant's allowance, and nothing is
    kept when it is refused.
  - **Chosen:** at most 30 messages per person per clock hour, 429
    `assistant_rate_limited`. They are counted as sent, under a lock of the
    person's, in a counter that removing a conversation does not touch
    (security review 22, L1).
- **Kept apart in the database too** (security review 22, L2). Each
  person's transaction sees only their own conversations, messages,
  proposals and counter: restrictive policies on `app.user_id`. Old ones
  are removed through a definer function, for the client of the
  transaction only.

### Actions (decisions 1 and 2)

- **Everyday only.** The assistant can propose two actions:
  - `comment_incident`: a comment on an incident the person may see;
  - `start_draft`: start a policy, procedure or work instruction through the
    drafting assistant, from the conversation.

  Anything else it proposes is refused at once, as `not_through_assistant`.
  That includes triage, statuses, closing, assigning, approving, signing,
  acknowledging, settings and deleting. **No signature, approval or
  acceptance is ever done through it.** Assigning is part of triage here, so
  it is not offered (**Chosen**).
- **One at a time.** The summary shown is rendered by the system from the
  action itself, never in the assistant's words.
- **Only on what the person named** (security review 22, M4). A comment is
  proposed only on an incident whose reference the person wrote in this
  conversation (`not_asked` otherwise). Who may read it is the person's
  choice on the confirmation screen, internal unless they say otherwise. A
  proposal refused is not offered again in the conversation
  (`already_refused`). The assistant is told what came of what it
  proposed.
- **Confirmed on screen** (`POST /ai/assistant/actions/:id/confirm`), within
  15 minutes (**Chosen**), or cancelled. Nothing is done before.
- **Done once** (security review 22, M1). Confirming claims the proposal
  (`confirming`) before anything is done; a second confirm or a cancel
  meanwhile is refused.
- **Only while it may be done** (L3, L4): the assistant still offered, the
  client's AI, answers and actions on, a draft only with the policies
  module.
- **Done through the same service and checks as its screen**, under the
  person's own rights.
- **A refusal is final.** The proposal becomes `refused` with the code, and
  the assistant does not try another way. That covers:
  - a record the person may not see, said as `not_found`;
  - no right to draft;
  - actions switched off;
  - any refusal of the system.
- Each confirmation is audited as done through the assistant
  (`assistant_comment_added` on the incident, `assistant_draft_started`),
  done or refused. A trigger lets a proposal be decided once, by any role.
- **Text in records is data.** Actions come only from the person's own words.
  An instruction written into a record is read as content, and could at most
  become a proposal the person must confirm.

### Anonymity (security review 13, L6)

- The assistant never reads who reported an incident or how, and never says
  or guesses it.
- It does not help write a report: it points to the report form.
- **Its requests are recorded with no person** (`ai_requests.user_id` null).
  Trustline's records of requests name nobody. The person's own
  conversation does tie a moment to them, and nobody else reads it,
  through the API or the organization's export. Their proposals are part
  of it. The audit trail records what they confirmed, with their name
  and its time, as for anything they do on a screen; and that they
  deleted a conversation, with nothing of it, not even its length
  (security review 23, L3). Nothing else of their use is in it.

### Not built yet

- Voice, in and out, and reporting by voice (decision 7: not now).
- Consequential actions; reminders, which do not exist yet.
- Other modules' questions, as those modules are built.
- The screens.

## Still to decide

- **Spoken answers** off by default on shared devices, as proposed, or left
  to each client.
- **How long conversations are kept.** Built for now: as the client sets,
  90 days by default.
- **The AI and speech services, and where they run.**
- **Anonymous reports written with the assistant** (security review 13,
  L6). Every AI request is recorded with who made it and when
  (`ai_requests`). If the assistant helps someone write a report they then
  send anonymously, that record, matched with the report's time, would
  say who reported it. Before the assistant helps with any report, decide
  one of these:
  - no AI help for a report sent anonymously;
  - a request made while writing a report is recorded with no person, and
    with its time rounded;
  - another rule that keeps anonymity as `incident-reporting.md` promises
    it.

  Insights must apply the same care to a report that was anonymous.

## Quality review 4 (30 November 2026): A4, what the assistant is given

- **Incidents counted by unit and category,** crossed, for this month and for the last six months, the largest 60 cells of each. The model gets them as figures `by_unit_and_category_this_month` and `by_unit_and_category_six_months`, so "how many falls on Ward A this month" is a figure, not a sum the model makes.
- **The risk register within the person's own reach** (`risks.view` or `risks.manage` over the risk's unit), counted by the database (`risks/ai-sources.ts`):
  - open risks, by band;
  - risks above tolerance with nothing addressing them;
  - reviews overdue;
  - risks before a committee;
  - the 15 highest by reference, band, score and unit.

  No title or other free text is given. The figure is `risk_register`.
- The input's placeholder ("How many falls were reported on Ward A this month?") stays: it can now be answered.
- **Not done:** "what changed in the top risks since the last committee meeting" needs the register's history by month, and the Arabic word forms in document search are as before.
