# The chat assistant: the API's contract for the web app

Spec: `docs/specs/ai-conversational-assistant.md`, "Built: chat". Every route is under `/api/v1`, of the AI module (`ai_assistant`), signed in. Errors are `{ code, … }`. Show every text the assistant writes as plain text, never as HTML or Markdown.

The assistant is offered to no client until Trustline's staff clear it, with insights. Until then every message is refused 409 `ai_not_offered` with `reason: "not_cleared"`, and `GET /ai/settings` shows `assistant` as not offered.

## 1. Settings: Settings, AI, "Chat assistant"

`GET /ai/assistant/settings` and `PUT /ai/assistant/settings`: `settings.manage` for the whole organization.

```json
{ "offered": true, "reason": null, "answers": false, "actions": false, "retentionDays": 90, "revision": 0 }
```

- PUT body (all fields): `{ answers, actions, retentionDays (7 to 365), revision }`. Answers the same shape.
- Errors: 400; 400 `actions_need_answers`; 409 `revision_mismatch` (+ `revision`).
- Say plainly beside the switches:
  - Only people given "Use the chat assistant" (`assistant.use`) can use it. No built-in role has it.
  - Nobody reads anyone else's conversations, administrators included.

## 2. The assistant panel

Show it only to people whose session lists `assistant.use`. Every route below needs it: 403 `missing_permission` (+ `permission`) otherwise.

| Route | Body | Answer |
|---|---|---|
| `GET /ai/assistant/conversations` | | `[{ id, locale, createdAt, lastActivityAt, first }]`: the person's own, newest first. `first` is the start of their first message. |
| `POST /ai/assistant/conversations` | `{ message (1 to 4,000), locale? }` | 201, a Conversation |
| `GET /ai/assistant/conversations/:id` | | a Conversation; 404 if it is not the person's own |
| `POST /ai/assistant/conversations/:id/messages` | `{ message }` | 200, the Conversation |
| `DELETE /ai/assistant/conversations/:id` | | 204, also while the subscription is suspended (as cancel) |
| `POST /ai/assistant/actions/:id/confirm` | `{ visibility? }` | 200, an Action (status `done` or `refused`) |
| `POST /ai/assistant/actions/:id/cancel` | `{}` | 200, an Action |

A Conversation:

```json
{
  "id": "…", "locale": "en", "createdAt": "…", "lastActivityAt": "…",
  "notice": "Answered by the AI assistant from the records linked below. …",
  "optionsNotice": "This is a suggestion from the AI assistant, …",
  "messages": [{
    "id": "…", "seq": 1, "role": "user | assistant", "text": "…", "createdAt": "…",
    "sources": [
      { "kind": "incident", "incidentId": "…", "reference": "INC-…" }
      | { "kind": "document", "documentId": "…", "number": "…" }
      | { "kind": "figure", "key": "open_by_status", "text": "Open incidents you see in full, by status: …" }
    ],
    "options": [{ "kind": "policy | procedure | work_instruction | training | risk | corrective_action | report", "title", "change", "why", "effort": "low | medium | high", "strength": "strong | weak" }],
    "action": null | Action
  }]
}
```

An Action:

```json
{ "id": "…", "kind": "comment_incident | start_draft | other", "status": "proposed | done | refused | cancelled | expired",
  "summary": …, "result": null | { "commentId" } | { "draftId" } | { "code", "status"? }, "createdAt": "…", "decidedAt": null }
```

- **Notices.** Show `notice` under every assistant message. Show `optionsNotice` with any options.
- **Sources.** Each one is a link: to the incident, to the document, or the figure's text with what it counts.
- **Proposals.** Show a proposed action as the system's summary, never the assistant's words:
  - `comment_incident`: the summary is `{ incident: { id, reference }, comment }`. Show "Add this comment to INC-…", with a choice of who may read it: **internal only** (preselected) or everyone, the reporter included. Send it as `visibility` on confirm.
  - Several clicks on Confirm do it once. The others get 409 `action_decided`.
  - `start_draft`: the summary is `{ documentType: { id, code, name }, request }`. Show "Start drafting a <type> with the drafting assistant: <request>".
  - Each has two buttons, **Confirm** and **Cancel**. Never confirm automatically. A proposal expires after 15 minutes (409 `action_expired`).
- **Refused at once** (`status: "refused"` on arrival). Show the reason from `result.code`:
  - `not_through_assistant`: "This is done on its own screen, not through the assistant". Offer a link to the screen. `summary.what` says what was asked.
  - `not_found`: "No record you can open has that reference".
  - `missing_permission`: "You don't have the right to do this".
  - `document_type_missing`: "Your organization has no such document type".
  - `actions_off`: "Your organization has not switched on actions through the assistant".
  - `not_asked`: "The assistant may act only on a record you named yourself: write its reference".
  - `already_refused`: "This was refused already in this conversation".
  - `module_off`: "Your organization does not have this module".
  - On confirm, also `ai_not_offered` and `ai_switched_off` (the assistant was withdrawn meanwhile).
- **After Confirm.**
  - `done` with `draftId`: open the drafting conversation, `/ai/drafts/:draftId`.
  - `done` with `commentId`: link to the incident.
  - `refused` with `result.code` (for example `actions_off` or `internal_not_allowed`): say it plainly, and do not retry. The refusal is final.
- **Errors** of `POST` (start and send):
  - 400;
  - 400 `language_mismatch`;
  - 404 (another person's conversation);
  - 409 `assistant_off`;
  - 429 `assistant_rate_limited` (+ `limit`, 30 a clock hour, whatever was deleted);
  - the foundation's codes: 409 `ai_not_offered` (+ `reason`), `ai_switched_off`, `ai_allowance_reached` (+ `allowance`, `resetsOn`), `ai_spending_limit`; 403 `subscription_suspended`; 400 `ai_request_too_large`; 503 `ai_unavailable`.

  Nothing is kept when a message is refused: keep the person's text in the box.
- **Language.** The person may type in any Arabic dialect, or mix Arabic with English or French. The answer comes in the language they wrote in. The text direction follows each message's own text.

## 3. Wording keys (en, ar, fr in each dictionary)

- `admin.permissions["assistant.use"]` and `admin.permissionHints["assistant.use"]`: added.
- `assistant.*`:
  - the panel title "Chat assistant", the placeholder, send, new conversation, delete conversation (with a confirmation);
  - `confirm`, `cancel`, `proposal.comment_incident`, `proposal.start_draft`;
  - `refused.<code>` for each code above;
  - `status.*`;
  - `options.kinds.*`, `options.effort.*`, `options.strength.*`;
  - the error codes.

  The notices come from the API.
- `settings.assistant.*`: answers, actions, retention days, and the explanation above.
- The audit actions: `assistant_settings_changed`, `assistant_conversation_deleted`, `assistant_conversations_removed_by_system`, `assistant_comment_added`, `assistant_draft_started`. Their wording is in the API's `audit/wording/*.ts`.
- The notification kind `ai_specialist_named` (insights, security review 21): "You were named as the specialist who reviewed an AI suggestion on INC-…".

## 4. After security review 22

- An administrator's "send a sign-in link" (`POST /users/:id/invite`) for a holder of `assistant.use` who already has a password returns **202 `{ byEmail: true, expiresAt }`**, with no link. Show: "A link to set a new password was emailed to them. It works once, within 72 hours". On 503 `link_not_sent`, show: "The email could not be sent. Try again later, or ask Trustline". Everyone else gets the link as before (201 `{ token, expiresAt, org }`).
- A proposal past its 15 minutes reads `expired` at once.
