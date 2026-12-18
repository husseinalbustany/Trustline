# Hospital looks and hover help

Status: built on `feature/hospital-looks`, merged into `development`. Not
deployed.

Each hospital (client) chooses one of three looks for its screens, and
everyone in it sees that look. The three come from the design samples the
owner approved on 18 December 2026. Every page also gains hover help on its
main buttons: what the button does and, for a step in a workflow, where the
item goes next.

## The three looks

| Look | Code | Menu | Colour and face | Spacing |
|---|---|---|---|---|
| Calm clinical (the default) | `calm` | Dark side menu, sections opening in place | Trustline teal, Inter | As before |
| Bright and open | `bright` | White menu across the top; a section of several pages opens its list below it | Indigo, Plus Jakarta Sans, rounder corners | Roomier |
| Night shift | `night` | Slim column of icons with a short word; a section of several pages opens its list beside it | Darker surfaces, bright teal, Manrope | Tighter, wider pages |

- Below the desktop width (64rem) every look keeps the same phone layout:
  the drawer menu and the bottom bar.
- Arabic keeps IBM Plex Sans Arabic in every look, and every look mirrors
  right to left as before (logical properties only).
- A person's own choice of light, dark or system stays theirs. Under the
  night look, "system" means dark; someone who chose light keeps light.
- A look changes token values, the face and the radii (`app/globals.css`,
  `data-look` on `<html>`) and which menu the shell draws. No screen has
  colours of its own for it.

## Where it is kept, and who changes it

- `tenants.look`: `calm`, `bright` or `night`, default `calm` (migration
  `0155_hospital_look`). The application role may update this column, as it
  may `public_reporting`, and only on the hospital it acts for
  (`tenants_app_own_settings`).
- The session carries it (`tenant.look` in `GET /auth/me`).
- `PUT /settings/look` `{ look }` changes it. It needs `settings.manage` for
  the whole organization. The same value again writes nothing. Each change
  is audited as `hospital_look_changed` with `from` and `to`.
- The setting is on Settings, General tab, "Look of the screens", for
  administrators of the whole organization. After a change the session is
  read again, so the new look shows at once; for everyone else it shows the
  next time a page loads.
- The browser keeps the last look it was given (`trustline.look`), only so
  that the first paint is already in it. The session's value wins.

## Hover help

- `components/ui/hint.tsx`: shows after the pointer rests on a control, and
  when the control takes keyboard focus; goes on Escape, leaving, or
  scrolling. It is placed in the window so that a scrolling menu never cuts
  it off. Its text is also the control's description (`aria-describedby`), so
  screen readers hear it. It never shows on touch.
- Where it is now: every menu section and page (all three menus and the
  drawer), the top bar (search, report an incident, notifications, account),
  the incident page's workflow buttons (triage, start, close, reject, reopen,
  ask for sign-off, sign off, send back, withdraw), its PDF and audit trail
  buttons, and the look setting.
- Its words are in the dictionaries: `nav.hints`, `shell.barHints`,
  `incidents.actions.hints`, `admin.settings.look`, in English, Arabic and
  French.
- Other pages can take it by wrapping a button or link in `<Hint>`.
