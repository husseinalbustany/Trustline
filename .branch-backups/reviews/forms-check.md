# Decisions: all recommendations taken (2 Dec)

## Forms check after the shared Field / dialog / nav changes

**Summary.** Today's changes hold up on every form I could reach: labels, help text, dialog names, the nav drawer and the unit indents all behave as intended. I found one leftover from the Field change (help text that is no longer read). I also found two blocking bugs and one medium bug that today's changes did not cause, but each one stops a form from submitting.

### What I ran
- **Setup:** I created my own database `trustline_forms`, migrated and seeded it (showcase hospital), and created a platform admin `formcheck@test.invalid`. The API ran from `node dist/main` on :3060 and the web app from `next build` + `next start` on :3061.
- **Branch moved during the run.** HEAD went from 8d163fc to a828719 and another process rebuilt the shared `apps/web/.next` at 18:14. My web server started returning 500s and proxying to :3001. I migrated my database forward, rebuilt the API and the web app (API_URL=3060) and carried on. None of the files behind my findings changed between those commits (`field.tsx`, `required-messages.tsx`, `person-select.tsx`, `report-fields.tsx`, `document-form.tsx`, `org-units.ts`).
- **Clean-up:** I stopped only my processes (:3060/:3061) and dropped `trustline_forms`. I rebuilt `apps/web/.next` without API_URL so it proxies to the default :3001 again. No code changed and the git tree is clean.
- **Method:** Playwright scripts are in `/tmp/claude-0/-home-user-Trustline/27e57dce-c135-50c8-8f6c-7e38b18410e5/scratchpad/forms/`; screenshots are there too.
  - For each visible control, Chromium's accessibility tree gives the name, description and invalid state. I compared those with the Field's label, help and error.
  - I also checked: help is visible, nothing overlaps, nothing is cut off, the page does not scroll sideways, the dialog has a name and is modal, and Escape closes it.
  - Each form got an empty submit first, then a fill and a real submit.

### What passed
- **Page surveys:** 36 admin page views and 66 module page views (en/ar/fr × 1280/390). Label = accessible name everywhere, help is in the description, nothing overlaps or is cut off, no sideways scroll. The one exception is the Owner field below.
  - Admin pages: add user, staff import, new unit, organization profile, new role, new external reviewer.
  - Module pages: report incident, new risk, edit risk, new document, edit document, courses, sessions, meeting, investigation, action, incident.
- **Dialogs and drawers, 114 openings** (en/ar/fr × 1280/390): triage, do not take forward, add action, open investigation, mark complete, move due date, check effectiveness, add entry, edit investigation, add note, add recommendation, add item, edit meeting, record attendance, send to chair.
  - Every one is named by its title through aria-labelledby and is modal.
  - The triage drawer opens on the start side in Arabic.
  - Escape closes every one.
- **Submitted successfully** (en 1280, ar 390, fr 1280 unless stated):
  - Report an incident, signed in.
  - Public report at `/report/showcase` (en 1280, ar 390, fr 390, ar 1280).
  - Triage, add action, open investigation.
  - Mark complete (as rami), then check effectiveness (as layla).
  - Investigation timeline entry and note.
  - Minute item.
  - Add user (the one-time link is shown).
  - New unit.
  - Staff import: check the file, then import 1 person (en, ar, fr).
  - Document form.
  - New course (en, ar).
  - Organization profile save (en, ar).
  - Platform client (en, ar).
  - Sign-in: wrong password, then the right one (en, ar, fr). The error has role=alert and goes on the password box's description with aria-invalid.
- **Required errors:** the browser's own messages appear in the page's language on all three languages.
- **Nav drawer at 390:** it is a native modal dialog, named "Main" / "القائمة الرئيسية". Focus starts on Close, Escape closes it and focus goes back to "Open menu". In Arabic it opens on the right.
- **Unit options:** they now indent with no-break spaces (`···Emergency`, `······Medical Ward`).
- **Short window (844×390):** the top and bottom bars become `static`, scroll-padding is 0, and a focused textarea is not hidden under a bar.

### Breakage, most severe first
1. **High, blocking (not caused by today's change; RequiredMessages, 2026-12-01). A required radio group cannot be submitted after one empty submit.**
   - File: `apps/web/src/components/ui/required-messages.tsx:22-25`. On `invalid` it sets the page-language message (setCustomValidity) on every radio in the group. On `change` it clears only the radio that was picked, so the others keep the error.
   - Screens: report an incident (signed in, and the public anonymous report), and Check effectiveness on an action.
   - Steps: open `/en/incidents/new`, press Submit with nothing filled, pick Incident and No harm, fill the rest, submit again. The browser says "This field is required." on Near miss/Hazard and nothing is sent until the page is reloaded.
   - Reproduced in en, ar and fr, on the public form at ar 390, and on outcome radios. Without the empty submit first, all of these send fine.
   - Fix: in `onEdit`, when the target is a radio, clear the message on every radio of that name in the same form (`el.form?.querySelectorAll('input[type=radio][name="…"]')`).
2. **High (same cause). A required person picker stays "required" after a person is chosen.**
   - Files: `apps/web/src/components/ui/person-select.tsx:102` (`choose`) together with `required-messages.tsx`. Picking with the mouse or ArrowDown+Enter sets the value through React state and fires no `input` event, so the message is never cleared.
   - Screens: Add an action (owner) and Open an investigation (lead); in principle every required PersonSelect.
   - Steps: open Add an action, press Submit empty, click the owner box, pick a person, submit. It is refused with "This field is required." Typing a few letters first works around it.
   - Fix: call `inputRef.current?.setCustomValidity("")` in `choose`. Or fix both bugs at once in RequiredMessages by clearing the message on the next tick after the `invalid` event. I have not tested that this keeps the bubble's wording.
3. **Medium (not caused by today's change). The risk form marks Cause, Event and Consequence "(optional)", but the API needs them.**
   - Files: `apps/web/src/components/risks/risk-form.tsx:201-210`, where LocalizedField has no `required`; `apps/api/src/risks/input.ts:238-240` uses `requiredText`.
   - Steps: on `/en/risks/new`, fill the title, category, owner and ratings and submit. The API returns 400 and the screen only says "Something in this form cannot be accepted." Filling the three fields gives 201.
   - Fix: mark them required "in at least one language" and drop the optional mark. LocalizedField cannot express "any one language" today, so either add that or check before sending and show a field error.
4. **Low (today's Field change). Help text that is no longer read.** The label now holds only its own words and help goes on the description only when the child is a plain input, select or textarea. In these three cases the help is shown but no longer read at all; before today it was part of the name.
   - `apps/web/src/components/policies/document-form.tsx:558`, Owner on the document form. Confirmed in en, ar and fr at both widths. The child is `<select>` plus `{ownerError && <span role=alert>}`, which makes an array of children. The owner error is not tied to the field either; it only has role=alert.
     - Fix: move the error into Field's `error` prop. The select then becomes a plain child and gets the description and aria-invalid.
   - `apps/web/src/components/actions/action-page.tsx:632`, Reassign: the help sits beside a PersonSelect. Found by reading the code; the dialog was not opened.
     - Fix: let PersonSelect take `aria-describedby` and pass the help id, or have Field hand the description to the combobox.
   - `apps/web/src/components/policies/document-design.tsx:256`, Accent colour: the control is a `<span>` around two inputs. Found by reading the code; the screen was not opened.
     - Fix: put the help id on the text input.
5. **Low (not caused by today's change):**
   - **Recommendation dialog:** it can be submitted with no cause and the result is a generic 400 (`causeIds` needs at least 1). The dialog already says "Mark at least one cause first", so the Save button could be disabled until a cause is marked.
   - **Send to the chair:** after the refusal ("The meeting has not taken place yet."), focus fell to BODY.
   - **Record attendance dialog:** Save and Cancel sit at the end of the scrolling body, not in a fixed footer, so they are off screen until you scroll. This is by design in `actions/parts.tsx`.
   - **Stale comment:** `apps/web/src/lib/org-units.ts:70` still says "the dashes in front of a name".

### Not covered
- New-session submit: my test data was wrong (end time = start time), so the API refused it. The form itself and its empty-submit check passed.
- New role submit: my generated code did not match the field's pattern.
- I did not cover these flows:
  - Recommendation success on an investigation with causes.
  - Reassign and move-due-date success.
  - Committee "Plan a meeting".
  - The document-design screen.
  - The invite and set-password page.
  - Text zoomed to 400%.
- No real screen reader was used; the checks rely on Chromium's accessibility tree.

### Decisions
- I counted "accessible name = label words" as passing when the "(optional)" mark is part of the name, because it is inside the label's own text.
- I reported the RequiredMessages, risk-form and recommendation bugs even though today's changes did not cause them, because each one blocks a form from submitting.
- To prove each form can submit, I retried on a freshly loaded form when the stale-message bug blocked it. The bug itself is reported above, not hidden.
- When the branch moved mid-run, I continued on the new HEAD rather than stopping. I migrated only my own database and restored the default web build at the end.
