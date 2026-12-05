# Forgot password (Karim, 5 December 2026; A2)

Branch `karim/forgot-password`. No migration. The route is under
`/api/v1/auth`, needs no session, and is core.

## Ask for a link

`POST /auth/password/forgot`, JSON `{ "org": "<organization identifier>", "email": "<address>" }`.

| Answer | When | Show |
|---|---|---|
| `202 { "ok": true }` | always: the organization or the address may or may not exist | "If an account with this address may reset its password, a link is on its way. It works once, within 30 minutes. Check your inbox." Never say whether the address exists. |
| `400` (no body) | a field missing, too long, an extra field | the form's usual "check what you typed" |
| `429 { "code": "too_many_requests" }`, header `Retry-After` (seconds) | more than 20 requests an hour from one network address | "Too many requests from this network. Try again later." |
| `503 { "code": "link_not_sent" }` | email cannot be sent at all on this server | "Password links cannot be sent right now. Ask your administrator." |

- The answer never tells whether the email will go out. Show the same
  confirmation for every 202, and keep the form's address on screen so
  the person can see what they typed.
- One account receives at most 3 links an hour. Further requests still
  answer 202 and send nothing.
- Each new link voids the one before.
- Nothing is sent to:
  - an external reviewer: they reset through whoever granted their access;
  - an account that is disabled, or invited but never activated;
  - an account with no password;
  - a client that signs in with single sign-on.
- Put a "Forgot your password?" link on the sign-in page. It opens a form
  with the organization identifier, prefilled from the sign-in form when
  given, and the email address.

## The link

The email links to the existing set-password page, as for invitations:
`/{locale}/invite#org=<slug>&token=<token>`. The token is in the fragment.

- `POST /auth/invite/check` `{ org, token }` now also answers
  `purpose: "invitation" | "password_reset"`. For `password_reset`, title
  the page "Set a new password", not "Welcome".
- The link is invalid (404) once used, once 30 minutes have passed, or once
  a newer link exists.
- `POST /auth/invite/accept` `{ org, token, password }` is unchanged: 204,
  then 404 if used again.
- Setting the password ends **every** session of the person. Afterwards,
  send them to the sign-in page with the address filled in and the
  message: "Your password has been changed. Sign in with your new password."
- It does not sign them in. Where two-factor sign-in is on (Hadi,
  `hadi/two-factor`), sign-in still asks for the code after a reset.

## Wording keys the web needs (en/ar/fr)

- The sign-in page link.
- The form's title, its two fields and its button.
- The 202 confirmation.
- The 429 and 503 messages.
- The "new password" title on the invite page.
- The after-reset message.

The audit label `password_reset_requested` is already in the dictionaries.
