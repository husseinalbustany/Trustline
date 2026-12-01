# Accessibility pass: axe summary

Tool: axe-core 4.14.1 (the copy in the workspace store, injected with Playwright), default rule set (WCAG 2.0 to 2.2 A and AA, plus best practices).
Data: a throwaway client with throwaway records only.

## Coverage

- **22 pages × light and dark × English and Arabic, at 1280 wide (88 runs).**
  - Pages: dashboard; incident list; an incident; the report form; document library; a document; risk register; a risk; heat map; training catalogue; a session; Reports; a pack; Actions tracker; an action; a committee; a meeting; users; settings; notifications; sign-in; the portal.
- **With overlays open, in light and dark, en and ar:** the incident move drawer, the command palette (with no results), the filter sheet, and a confirmation dialog.
- **At 390 wide, in light and dark, en and ar:** dashboard, an incident, library, a risk, Actions.
- **Contrast cases axe could not decide** ("incomplete"), sampled on dashboard, incident, risk and library, in light and dark, en and ar: none.

## Before

- **Serious, `label-content-name-mismatch`, on all 80 signed-in runs:**
  - the top bar's search button: its accessible name left out the visible "Ctrl K";
  - the account button: "Your account: Mona Manager" did not start with the visible name.
- **Serious, `definition-list`, on the dashboard (4 runs):** the tiles' info button sat directly in a `<dl>`.
- **Found in the overlay and phone pass:**
  - **Serious, `label-content-name-mismatch`:** the phone bottom bar's Notifications link, whose visible text included the unread count.
  - **Critical, `aria-required-children`:** the command palette's list box, when nothing matched, held a paragraph and no options.

## Fixes

- **Search button:** the Ctrl K shortcut is drawn from a `data-keys` attribute with CSS `content`, not written as text. The keys are still announced through `aria-keyshortcuts`.
- **Account button:** it is named by what it shows, the person's name, followed by a visually hidden "Your account".
- **Tile info button:** it now sits inside a `<dd class="contents">`.
- **Bottom-bar unread count:** drawn from a `data-count` attribute. The link's name keeps the full "Notifications, unread: N".
- **Palette with no results:** "Nothing matches" is a status line outside the list, and the list box is hidden.

## After

**0 violations:**
- in all 88 page runs;
- in all 16 overlay runs;
- in all 20 runs at 390 wide.

## Keyboard-only walk (five flows, details in work/axe/keyboard.txt)

1. **Report an incident.**
   - The skip link is the first stop and jumps to the content.
   - Every field is reached in order and filled from the keyboard, and the report is sent (INC-2026-00002 and 00003 in the throwaway client).
   - Focus now moves to "Report sent". Before, it fell back to the page body.
2. **Triage in the drawer.**
   - Enter opens it, with focus on Close inside it.
   - Tab cycles Harm level, sentinel, Category, Handling department, Assigned to, then Save triage.
   - It is a native modal `<dialog>`: Tab never reaches the page behind. Once per cycle the browser offers its own controls; the walk saw this as "body".
   - Escape closes it, and focus returns to the Triage button.
3. **Sign a document step in the signing dialog.**
   - "Sign as reviewed" opens the dialog. The password is reached, typed, and sent with Enter.
   - The toast says "Your review is signed."
   - Focus now goes to the page heading. Before, the button that opened the dialog was gone and focus fell to the page body. This fix applies to every dialog and drawer.
4. **Command palette.**
   - Ctrl+K focuses the search field. Typing and Enter opens the page.
   - Arabic letter forms fold, so «الاجراءات» finds «الإجراءات».
   - Escape closes it.
5. **Filter sheet.**
   - Enter opens it with focus inside. A select is changed with the arrow keys, and "Show results" applies it.
   - The address carries the filter, and focus returns to "Filters (1)".

## Not covered

- No screen reader was used (only axe and the keyboard).
- No zoom or reflow test at 400%.
- No Windows high-contrast check.
- Pages not in the list above were not run: the training person file, imports, the report settings, and the investigations screens, which are Omar's.
