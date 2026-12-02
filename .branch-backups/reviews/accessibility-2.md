# Decisions: all recommendations taken (2 Dec)

## Accessibility pass (beyond axe): Trustline web app, branch claude/wonderful-mendel-bb1urc

### Setup
- I made my own database copy `trustline_a11y`, migrated it and seeded it with `SHOWCASE_PASSWORD`. The API ran on 3050 (`node dist/main`, after `pnpm --filter api build`) and the web app on 3051 (`next start`, built with `API_URL=http://localhost:3050`).
- My own test data, all fictional: meeting CMT-2026-00004 with suffix `wulslb`, sent to the chair for signature; incident INC-2026-00005; ACT-2026-00010 and 00008 completed.
- Afterwards both of my servers were stopped and the database dropped. One process was left alone: `node dist/main.js` (pid 4397, API_PORT 3041) belongs to another worktree, not to me.
- No source code was changed. The builds rewrote `apps/web/.next` and `apps/api/dist` in the main checkout; both are gitignored build output.
- Scripts are in `/tmp/claude-0/-home-user-Trustline/27e57dce-c135-50c8-8f6c-7e38b18410e5/scratchpad/a11y/scripts/` and screenshots in `/tmp/claude-0/-home-user-Trustline/27e57dce-c135-50c8-8f6c-7e38b18410e5/scratchpad/a11y/`.

### Overall
- **Keyboard flows:** all five passed end to end by keyboard: sign-in, report an incident, open and complete an action, sign minutes (wrong password, then the right one), and the user menu and theme switch.
- **400% zoom (320×256):** no page scrolls in two directions, on all six pages in English and Arabic.
- **Reduced motion:** respected.
- **Main problem:** at 400% zoom, and on phones, the fixed top and bottom bars hide the focused control and most of the page.

### Blocks a user

**1. Focused controls are hidden under the fixed bars, and at 400% zoom almost no content is left on screen (WCAG 2.4.11; spec 3.4 is not implemented).**
- **Cause:** spec 3.4 says the page sets `scroll-padding` equal to the sticky bars. Nothing in `apps/web/src/app/globals.css` (or anywhere else) sets it. Computed `scroll-padding` is `auto`.
- **How much space is left at 320×256:**
  - Record pages stack three bars: header 56 px (`app-shell.tsx:367`), the record action bar 97 px (`components/ui/record-header.tsx:130`) and the bottom bar 57 px. That is 210 of 256 px, which leaves about 46 px of content.
  - Screenshots: `z-meeting-viewport.png` and `z-inv-focus.png` in the folder above.
- **Focus stops fully hidden while tabbing at 320×256:**

| Page | English | Arabic |
| --- | --- | --- |
| Investigation | 39 of 47 | 39 of 47 |
| Meeting | 29 of 38 | 12 of 38 |
| Actions list | 22 of 47 | 22 of 47 |
| Dashboard | 7 of 47 | 11 of 47 |
| Report form | 1 of 38 ("Report anonymously"), plus 3 partly hidden | not run |

- **Other sizes:**
  - Phone at 390×844: 2 of 47 on the actions list and 5 of 47 on the investigation.
  - Desktop 1280×900 with Shift+Tab on the investigation: 7 of 42, hidden under the header and the sticky "Parts of the investigation" bar.
  - Example: the "Timeline" tab of the sticky parts bar (`investigations/investigation-page.tsx:193`) sits entirely behind the record action bar.
- **To reproduce:** open a 320×256 viewport, go to `/en/investigations/<id>` and press Tab about 8 times.
- **Fix:**
  - Set `html { scroll-padding-top: 3.5rem; scroll-padding-bottom: calc(3.5rem + env(safe-area-inset-bottom)) }` below `lg`, plus the action bar's height while that bar is shown (for example, a `data-bar` attribute on `<html>` set by `useExtras().bar`).
  - On the desktop investigation page, add the sticky parts bar's height to `scroll-padding-top`.
  - For short viewports, add `@media (max-height: 30rem)`: make the record action bar and the bottom bar `static` (not fixed) and the header non-sticky. That is the standard reflow escape for 400% zoom.

### Should fix

**2. The phone/zoom navigation drawer is not a modal and does not take focus** (`components/shell/sidebar.tsx:152-158`; opened from `app-shell.tsx:369` and `mobile-nav.tsx`).
- **What happens:**
  - Below `lg`, which includes every 400% zoom view, "Open menu" or "Menu" shows the `<aside>` over a scrim. Focus stays on the button.
  - The next Tab goes to the header's search button, then into page content hidden behind the scrim. The drawer is only reachable by Shift+Tab, because it comes earlier in the DOM.
  - There is no `role="dialog"`, name or `aria-modal`, and the page behind is not made `inert`.
  - Escape closes the drawer but does not return focus. In my test focus was left on "Overdue actions" in the hidden page.
- **Fix:** render the drawer through the existing `Drawer`/native `<dialog>` with `showModal()` below `lg`, named by `labels.navigation`. Focus its Close button on open and return focus to the opener on close.

**3. Dialogs, drawers and sheets have no accessible name** (`components/ui/dialog.tsx:51-58`; same pattern in `ui/drawer.tsx` and `ui/filter-sheet.tsx`).
- **What happens:** the accessibility tree shows a bare `dialog` for Mark complete, the signing dialog, Filters and the confirm dialogs. Axe did not catch it because its `aria-dialog-name` rule only targets an explicit `role="dialog"`. The command palette is named correctly.
- **Fix:** add `const titleId = useId()`, put `<h2 id={titleId}>` on the title and `aria-labelledby={titleId}` on the `<dialog>`. ConfirmDialog can also use `aria-describedby` pointing at its body.

**4. The signing dialog's wrong-password error does not match spec 5.9 and is not tied to the field** (`components/signing/signature-prompt.tsx:162-181`).
- **What happens:**
  - Focus does return to the password field, and the `role="alert"` is announced.
  - But the alert sits below the field instead of above it.
  - The input has no `aria-invalid` and no `aria-describedby`, so re-focusing the field reads only "Your password, Typed again to sign…", not the error.
  - The same applies to the sign-in page's error (`auth/login-form.tsx`).
- **To reproduce:** sign as Hana on a meeting that is waiting for her signature, with a wrong password.
- **Fix:** move the alert above the `Field`, give it an id, and set `aria-invalid={!!error}` and `aria-describedby={errorId}` on the input.

**5. Form errors are generally not tied to fields** (`ui/field.tsx:40-62`; `incidents/report-fields.tsx:381-388`; `ConfirmDialog` at `ui/dialog.tsx:146`).
- **What happens:**
  - `Field` puts the help text and the error inside the `<label>`, so they become part of the field's *name*. For example, "What happened Use your own words. Do not type the names…" is read as the name. Help should be a *description*.
  - Only 2 controls in the whole app set `aria-invalid`: `policies/document-form.tsx:563` and `policies/version-editor.tsx:571`.
  - The report form relies on the browser's own `required` messages. Its API refusal is one alert above the button, not linked to any field.
  - `ErrorSummary` (`ui/form.tsx`) exists, but the report form and the dialogs do not use it.
- **Fix:**
  - Give `Field` a `useId()` for its help and error. Since `Field` wraps one child, clone the child with `aria-describedby` and `aria-invalid`. Ids made by `useId` are unique per page instance, so the "hidden mounted pages" worry about repeated ids does not apply.
  - Keep only the label text inside `<label>`.

**6. The command palette does not scroll the highlighted option into view** (`shell/command-palette.tsx:210-221`).
- **What happens:** after 12 presses of ArrowDown at 1280×900, "Course catalogue" was `aria-selected` but outside the list box's visible area (option top 684, list bottom 680). At zoom this happens after 2 or 3 presses.
- **Fix:** add `useEffect(() => document.getElementById(`${list}-${chosen}`)?.scrollIntoView({ block: "nearest" }), [chosen])`.

**7. The user menu announces a menu that is not there, and stays open when you tab away** (`shell/user-menu.tsx:96-107`).
- **What happens:**
  - The button has `aria-haspopup="true"` (which means "menu"), but the panel has no `role="menu"`. It is a disclosure of links and radios, and arrow keys do not move through it as a screen-reader user would expect.
  - After tabbing past "Sign out", the panel stays open (absolute, z-50) over the dashboard, where it can cover what has focus.
- **Fix:** remove `aria-haspopup`, keep `aria-expanded`, add `aria-controls`, and close the panel on `focusout` when the next focused element is outside the box.

**8. The investigation's "Parts of the investigation" buttons scroll the page but leave focus behind, and the current part is shown to no one** (`investigations/investigation-page.tsx:126, 193-198`).
- **What happens:**
  - `jump()` calls `scrollIntoView` and focus stays in the bar. The next Tab goes to the first section, not to the one chosen, and nothing is announced.
  - None of the buttons carries `aria-current`.
- **Fix:** make them `<a href="#part-x">` links, or move focus to the section heading after the scroll (`tabIndex=-1`).

### Minor

9. **Meeting item headings run the number into the title.** They are read as "Item 1A11y check item…" (Arabic: "البند 1A11y…"). The spacing is visual only (`me-2`). File: `committees/meeting-page.tsx:318-321`. Fix: add a text separator (`{label}: ` or a visually hidden space).
10. **"About these minutes" has `<dd>` with no `<dt>`.** There are three groups: prepared by, signed by, sent to. File: `committees/meeting-page.tsx:489-503`. Fix: add `<dt>` elements, or use a `<ul>`.
11. **Timeline row menus are named only by a date.** The button reads "Nov 18, 2026, 9:00 AM", which does not say what it does. File: `investigations/analysis.tsx:116`. Fix: `label={fill(w.moreFor, { when: when(e) })}`, for example "More actions: Nov 18…".
12. **Palette details** (`shell/command-palette.tsx`):
    - `aria-expanded` stays "true" when there are no results and the list box is hidden (line 249).
    - After choosing a page, focus returns to the original opener (for example, the account button) on the new page instead of its heading.
    - Fix: tie `aria-expanded` to `entries.length > 0`; after `go()`, call `focusBack(null)`.
13. **Focus is not moved on client-side navigation.** After "Report an incident" (header link) or a breadcrumb, focus stays on the link in the header. Next's route announcer reads the title, but keyboard users restart from the header. Optional: focus `#main h1` on pathname change.
14. **`focusBack()` could pick a hidden page's heading** (`ui/focus-back.ts:14`). It selects the first `#main h1` in the DOM, and hidden mounted pages keep their `<h1>`. In my test the visible page came first and it worked (ACT-2026-00008 via client navigation). Fix: pick the first `h1` with `offsetParent !== null`.
15. **Sign-in page:**
    - The theme toggle is the first Tab stop, before the heading and "Organization ID".
    - "Organization ID"'s help text is part of its name (same cause as 5).
    - File: `auth/login-form.tsx`.
16. **Unit dropdowns are verbose for screen readers.** Options use "— —" prefixes for nesting, which are read aloud as dashes. Seen in the report form, the Filters sheet and every unit select. Fix: indent with non-breaking spaces and keep the dash `aria-hidden` (not possible in `<option>`), or use `<optgroup>` per level.
17. **Theme radios share `name="theme"` in both copies.** The user-menu copy and the drawer copy form one native radio group. On desktop the arrow keys worked correctly in my test. Fix: use a `useId()` name per `ThemeControl` (`shell/theme.tsx:96`).

### What passed
- **Landmarks:** skip link, `complementary` with nav "Main", `banner`, `main`, "Where you are" breadcrumbs, and pagination nav are all present.
- **Headings:** exactly one h1 and no skipped levels on dashboard, actions list, action, report form, incidents list, investigation, meeting, risks and notifications.
- **Icon buttons:** all named. No unnamed buttons or links on those pages.
- **Count pills:** the sidebar's read as "2 waiting for you".
- **Native modal dialogs:**
  - Tab stays inside, and Escape closes.
  - Focus returns to the opener, or to the h1 when the opener is gone (after completing an action), or to the button that replaced the opener (after signing it was the PDF button).
  - ConfirmDialog starts on Cancel.
- **Toasts:** one persistent `role="status"` with `aria-live="polite"`. "Action marked complete." and "Minutes signed." were captured in it.
- **Palette:** combobox, listbox and groups, `aria-activedescendant`, "Nothing matches" as a status, Arabic folding (الاجراءات finds الإجراءات), and Escape returns focus.
- **Tables:** caption, `scope="col"`, sort buttons inside the headers, and `aria-sort` on the sorted column.
- **Status pills:** all carry text, and no colour-only pill was found. Tiles say "Target met" or "Target not met" in words.
- **Reduced motion:** the global rule (`globals.css:300`) zeroes transitions and animations. No JavaScript-driven motion exists, and the skeleton uses `motion-safe:`.
- **Arabic:** `lang="ar" dir="rtl"`, with all names, landmarks and the palette in Arabic.

### Not covered
- Real screen readers (NVDA, JAWS, VoiceOver). Everything above comes from Chromium's accessibility tree, not from speech output.
- Firefox and Safari.
- Forced-colours mode.
- The French locale.
- Triage drawer, document signing and the training screens (already in the axe pass's keyboard walk).
- The platform portal.
- The report form at 320 px in Arabic.
- The focus-obscured check in Arabic beyond the six zoom pages.

### Decisions
- I tested 400% zoom as a 320×256 viewport (1280×1024 at 400%). Phone (390×844) and desktop runs only confirmed that finding 1 is not zoom-only.
- I rated finding 1 as blocking because, at that size, about 46 px of content is visible and most focus stops are fully hidden. The page is not usable even though it never scrolls sideways.
- I rated the drawer (finding 2) "should fix" and not blocking, because Shift+Tab does reach it. It is still the top item in that group.
- My first desktop focus-obscured run counted the sticky sidebar as a bar and wrongly reported 42 of 42 hidden. I fixed the check (it now requires horizontal overlap) and report only the corrected figures.
- Data was created through the API as the seeded showcase users and lived only in `trustline_a11y`, which has been dropped.