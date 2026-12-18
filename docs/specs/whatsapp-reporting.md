# Reporting an incident on WhatsApp, by text or voice note

Status: built 18 December 2026 on `feature/whatsapp-incident-reporting`, from
the build plan's section 2A. Not deployed: it needs a Meta WhatsApp Business
account and number per hospital first ("Setting up a number" below). Read
CLAUDE.md, `incident-reporting.md`, `ai-providers-and-allowances.md`,
`audit-trail.md` and `attachments.md` first.

Staff on a ward often have a phone in hand and no time to sit at a computer.
This lets them report an incident to their hospital's WhatsApp number, in
writing or as a voice note, in Arabic (any dialect), French or English. The
AI reads what they sent into the fields of a report. **Nothing is filed on
the AI's word**: a person who may triage checks every field, fixes what is
wrong, and confirms it as an incident, or rejects it. The sender is told the
incident's number either way.

## How it works

1. Meta posts each message to one webhook, `POST /integrations/whatsapp/webhook`.
   The hospital is found by the number the message was sent to (Meta's
   `phone_number_id`), never by anything the sender wrote. The post is
   checked against Meta's signature and stored at once; Meta is answered in
   milliseconds. A message Meta sends twice is stored once (its `wamid`).
2. The worker (every 15 seconds, `WhatsAppWorker`):
   - fetches each voice note from Meta straight away (Meta's links expire),
     stores it in the attachments store (encrypted, `attachments.md`) and
     has it transcribed, when a transcription provider is set up;
   - routes the message: a link code links the number; a linked member of
     staff's message starts or joins their report (messages within 30
     minutes of each other are one report, even once it has been read, until
     it is decided: it is then read again); "anonymous" starts an anonymous
     report, where the hospital allows it; anything else from a number not
     linked is held for 72 hours and the sender is told how to link;
   - answers the sender at once with the report's code (`WA-XXXXXX`) and
     the privacy note;
   - once the sender has been quiet for a minute, asks the AI to read the
     whole report (`extraction.ts`): every field with its value, how sure the
     AI is, and the words it rests on. A category or unit not on the
     hospital's lists is dropped. The harm level is only ever a suggestion.
     If the AI is not offered, switched off or out of allowance, the report
     still waits for review, with nothing filled in;
   - sends queued answers, retrying for a while;
   - removes what is past its time ("Retention").
3. Reviewers (`incidents.triage` for the whole organization) see the
   WhatsApp inbox: each report with its messages, transcripts, a player for
   each voice note (every play audited), and the AI's fields, those it was
   unsure of marked. They confirm, with the fields as they have them, or
   reject with a reason.
4. Confirmed, it is an incident like any other, with channel `whatsapp`: its
   reporter is the linked member of staff, or nobody for an anonymous
   report, which gets a follow-up code as the public form's do. The audit
   entry says which of the AI's fields the reviewer changed.

## Linking a member of staff's number

From their profile, a member of staff asks for a link code (8 characters,
10 minutes, shown once, kept only as a keyed hash) and sends `LINK <code>`
(or `ربط`, `lier`) from the number they want linked. Each number links to
one person at a hospital, each person has one number. They can unlink it.
Nobody can link a number for someone else.

## Anonymous reports

A sender who is not linked, or does not want their name on the report, can
send "anonymous" (or "مجهول", "anonyme"). The report has no reporter. The
hospital can turn this off (`settings/whatsapp`, `settings.manage`).

The sender is told plainly that **WhatsApp itself (Meta) still sees their
number**, and that Trustline keeps it only to answer them and deletes it once
the report is decided. This is not the same as the public web form, where no
number exists at all.

## Privacy and security

- A sender's number is kept only as a keyed hash per hospital (to match a
  linked person), and, while an answer may be needed, sealed with
  AES-256-GCM bound to the hospital. Neither key is stored: both derive
  from `WHATSAPP_KEY`. The audit trail holds the last four digits at most.
- Every webhook post must carry Meta's signature over its exact bytes
  (`WHATSAPP_APP_SECRET`); one that does not is refused before it is read.
- Voice notes are fetched only from Meta's media hosts, at most 16 MB, and
  served back only as audio, never as a page.
- Text sent to the AI is marked as data, never instructions (`ai/prompt.ts`).
- All tables carry `tenant_id` under row-level security.
- Staff are told not to send patient names or file numbers; the AI flags a
  report that seems to hold one, for the reviewer.

## Retention

- A decided report's messages, transcripts, voice notes and sealed number
  are removed 90 days after the decision. The report's code, status and
  decision stay; the incident keeps what the reviewer confirmed.
- Messages held from a number not linked: 72 hours.
- Answers sent: 30 days. Link codes: when they expire.
- A full data export leaves the WhatsApp tables out, each with its reason
  (`exports/coverage.ts`): a confirmed report is exported as its incident,
  and what WhatsApp delivered is only held for review.

## Answers after 24 hours

WhatsApp lets a business answer freely only within 24 hours of the sender's
last message. Answers sent later (a decision taken after a day) need message
templates approved by Meta. The templates to register, in English, Arabic and
French: `incident_received`, `incident_status_update`, `incident_needs_info`,
`whatsapp_link_code`. Until they are approved, an answer refused for this
reason is left as failed, and the reviewer's decision stands.

## Setting up a number (Trustline staff, per hospital)

1. Meta Business verification for the business that owns the numbers, a
   WhatsApp Business Account, and a number with its display name approved.
2. A system user's permanent access token for that account, set on the API's
   server as `WHATSAPP_TOKEN_<NAME>` (or in a secrets file). Never stored in
   the database.
3. On the API's server: `WHATSAPP_KEY` (32 characters or more, random),
   `WHATSAPP_APP_SECRET` (the Meta app's secret), `WHATSAPP_VERIFY_TOKEN`
   (any random text). All three or none: the API does not start with some.
4. In the Meta app, the webhook address
   `https://<host>/api/integrations/whatsapp/webhook` with the verify token,
   subscribed to the `messages` field.
5. `pnpm --filter api platform:connect-whatsapp --client <slug> --number-id <phone number ID> --number <+E.164> --token WHATSAPP_TOKEN_<NAME>`
   (`--off` switches it off). Audited in the hospital's trail.
6. Optional, for voice notes: `TRANSCRIPTION_PROVIDER=openai-compatible`,
   `TRANSCRIPTION_URL` (https), `TRANSCRIPTION_MODEL`,
   `TRANSCRIPTION_CREDENTIAL`. Choose a provider whose data stays where the
   hospital's must (Saudi Arabia, the UAE), and have the hospital agree to it
   before switching it on. Without one, voice notes are kept for the
   reviewer to listen to, untranscribed.

## Not yet built

- A notification to reviewers when a WhatsApp report waits (a new
  notification kind); for now they see the inbox's count.
- Follow-up questions to the sender when a field is missing.
- Connecting a number from the admin portal (the CLI does it).
- Sending through approved templates after 24 hours.
