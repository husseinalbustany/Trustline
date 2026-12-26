# UI refresh and dark mode: the plan

Status: a plan. Nothing here is built. It follows an audit of the web app as
it stands (code, plus 27 screenshots at 1280 and 390 pixels wide in English,
Arabic and French) and a review of current practice. Sources are at the end.

It builds on `design-guidelines-and-branding.md`. Where the two differ, this
document says so, and the guidelines should be updated in step 1.

The work changes how screens look and are arranged. It changes no workflow,
no permission, no stored data (except one small setting, step 1b) and no
wording that has been through language review.

## 1. What the audit found

What is already good, and must be kept: colours are tokens almost everywhere
(three literal colours in the whole app), layout uses logical properties
throughout, every status has a word beside its colour, lists reflow on a
phone, and the print layouts are careful.

The real weaknesses:

| # | Area | What is wrong today |
|---|---|---|
| A1 | Sidebar | One flat list of up to 28 links. "Governance" alone holds 20: three modules and all their sub-pages, with settings pages as peers of registers. On a 900-pixel-high screen "Reports" and "Administration" are below the fold. Three items share one icon (folder-cog), two share another (calendar-clock). |
| A2 | Top bar | No search. The two other languages take the best position on every page. The user's name is a link to "email preferences". Sign-out is a bare icon. On a phone the bar holds six things in 390 pixels. |
| A3 | Where am I | No breadcrumbs. "Back to …" is a link at the very bottom of pages up to 4,600 pixels long. The heat map puts it top-end instead. |
| A4 | Dashboard | Fifteen tiles of equal size and weight, ordered by module. A tile showing 0 or "–" looks the same as one showing a real problem. "My tasks", the one actionable part, is at the bottom. Help text of one to three lines makes rows uneven. |
| A5 | Page depth | Page and panels are both white, separated only by a 1.29:1 border. Nothing reads as "raised" or "set back". The guidelines already specify a grey canvas with lighter panels; the code never did it. |
| A6 | Lists | Every register is a stack of four-line rows, even at 1280 wide, so two risks cannot be compared by owner or review date without reading each row. Sorting is a separate select. Export and print sit above the list in one module, below it in another, below the pagination in a third. |
| A7 | Row actions | Consequential actions ("Strike out", "Withdraw", "End the requirement") are 12-pixel text links with no confirmation pattern in common. |
| A8 | Filters | "More filters" opens in the page and pushes the list away. On a phone the audit trail's filters fill the whole first screen before one entry shows. |
| A9 | Detail pages | The risk page shows eight buttons of near-equal weight wrapping onto two rows, six pills in its header, then 2,200 pixels of panels. A "Correct" link sits under every field. |
| A10 | Forms | One long column with no sections. A text in three languages is three stacked boxes: the course page with its form open is 2,100 pixels on a phone, and one form in the risk module is 4,900. Save is at the bottom, out of view. Nothing marks what is optional. An edit form opens inside the page as a grey panel and pushes the content down. |
| A11 | Input borders | Field borders use `line` (1.29:1 on white). A control's edge needs 3:1 (WCAG 1.4.11). |
| A12 | Empty, loading, error | All three are the same centred grey sentence (`EmptyState`, used 324 times). A failed load looks like an empty list. Loading is the word "Loading…". Until the session is read the shell draws nothing, so every full load starts as a blank page. |
| A13 | Feedback | No toast. A result is either an inline bar that stays ("Entered from paper.", in the accent colour, looking like a selected item) or the page silently changing. |
| A14 | Pills | "Done / valid / active" uses the accent teal, the same colour as links, buttons and the selected menu item, so status and brand are one colour. Grey pills are used for things that are not states ("Policy", "Preventive", "Governing body"), so a row carries three or four pills of equal weight. Every pill has the same dot: tone is carried by colour and word only. |
| A15 | Signing | The signature prompt opens inline wherever its button was. The fingerprint appears twice. A wrong password is one small red line under the field. Ten screens use it, each placing it differently. |
| A16 | Type | Panel titles are 14-pixel medium, the same size as body text. 12-pixel text is used 413 times, including for dates and owners people need to read, and it is too small for Arabic. The guidelines name Inter and IBM Plex Sans Arabic; the code uses system fonts. |
| A17 | Dark mode | It exists but only follows the system: no user choice. Native controls (date picker, scrollbars) stay light because `color-scheme` is not set. The chart line is drawn in the text colour. Risk bands and "done" reuse status colours. |
| A18 | Consistency | Three styles of tab (underline in Users, chips in Risks, chips plus checkboxes in Incidents). Module settings are in the sidebar for three modules and behind a header link for Reports. "Report an incident" appears twice on the incidents page. |

## 2. Principles

Each is tied to a finding above.

1. **The next thing to do is the loudest thing on the screen.** One primary
   action per page; work waiting for the reader comes before figures.
   (A4, A9)
2. **Tables for comparing, cards for reading.** On a wide screen a register
   is a table with sortable columns. On a phone the same data is a card.
   (A6)
3. **Colour means one thing.** Teal is "you can act here" or "you are here".
   Status has its own colours, risk bands their own, AI its own. None
   borrows another's. (A14, A17)
4. **Never colour alone, and never shape alone.** Every state has a word, an
   icon of a fixed shape, and a colour. It must survive greyscale, colour
   blindness, dark mode and a photocopy. (A14)
5. **Depth has three levels, and they mean something.** Set back (the frame:
   sidebar, table header), flat (the page and its panels), raised (what
   floats: menus, toasts, dialogs). (A5)
6. **Stay in place.** Filters, edits, confirmations and signatures open over
   the page, not inside it. The page under them does not move. (A8, A10, A15)
7. **Say what happened.** Every action ends in one of three visible results:
   a toast (done), an inline message (needs fixing), a banner (a lasting
   fact about this record). An empty list, a loading list and a failed list
   never look alike. (A12, A13)

The six principles in the design guidelines stay. These seven sharpen them.

## 3. Token system

### 3.1 How it works

Three layers. Components use only the third.

1. **Values:** the hex colours below. Never used in a component.
2. **Semantic tokens:** CSS variables on `:root`, each holding a light and a
   dark value: `--panel`, `--muted`, `--good`.
3. **Tailwind utilities:** `@theme inline` maps each variable to a utility:
   `bg-panel`, `text-muted`, `border-line-strong`.

Each token is declared once with `light-dark()`:

```css
:root {
  color-scheme: light dark;            /* follow the system by default */
  /* Older browsers: light values only. */
  --canvas: #f5f7f9;
  --panel: #ffffff;
  /* … */
}
@supports (color: light-dark(#000, #fff)) {
  :root {
    --canvas: light-dark(#f5f7f9, #0e1318);
    --panel:  light-dark(#ffffff, #161d24);
    /* … */
  }
}
:root[data-theme="light"] { color-scheme: light; }
:root[data-theme="dark"]  { color-scheme: dark; }

@theme inline {
  --color-canvas: var(--canvas);
  --color-panel: var(--panel);
  /* … one line per token … */
}
```

Why `light-dark()` and not two blocks: each token is written once, so light
and dark cannot drift apart; `color-scheme` also themes native controls
(A17); and any part of a screen can be forced light by setting
`color-scheme: only light` on it, with no second set of variables. That is
how paper previews and QR codes stay white (section 4). The tokens must not
be registered with `@property`, or they would resolve at the root and the
last point would stop working. Browser floor: Chrome and Edge 123, Safari
17.5, Firefox 120. An older browser gets the light theme, through the plain
values above.

For the rare class that must differ by theme and cannot be a token:

```css
@custom-variant dark (&:where([data-theme="dark"], [data-theme="dark"] *));
```

The theme script (section 4) always writes the resolved theme to
`data-theme`, so this variant also works in "system" mode.

### 3.2 Colour tokens

Ratios are WCAG contrast ratios, computed, not estimated. "On" names the
background the ratio was measured against.

**Surfaces**

| Token | Use | Light | Dark |
|---|---|---|---|
| `canvas` | The page behind everything | `#F5F7F9` | `#0E1318` |
| `panel` | Panels, cards, table body, inputs, top bar | `#FFFFFF` | `#161D24` |
| `sunken` | Sidebar, table header, wells, progress tracks, read-only fields | `#ECF0F3` | `#0A0E12` |
| `raised` | Menus, popovers, toasts, dialogs, command palette | `#FFFFFF` | `#1E2730` |
| `hover` | Hover and pressed background of rows and quiet buttons | `#E4E9ED` | `#26313B` |
| `scrim` | Behind a dialog or drawer | `rgb(16 24 32 / 0.45)` | `rgb(0 0 0 / 0.6)` |

In dark mode higher means lighter: sunken, canvas, panel, raised. No pure
black and no pure white text.

**Text and lines**

| Token | Use | Light | Dark | Lowest ratio |
|---|---|---|---|---|
| `foreground` | Text | `#16202A` | `#E6ECF0` | 13.5 light, 11.1 dark (on `hover`) |
| `muted` | Secondary text, labels of facts | `#52606C` | `#A5B1BC` | 5.3 light, 6.1 dark (on `hover`) |
| `subtle` | Placeholders, disabled text only | `#5F6C78` | `#8D99A5` | 4.7 light on `sunken`, 5.2 dark on `raised` |
| `line` | Dividers, panel edges (decoration) | `#D3DBE1` | `#2B3640` | 1.4, by design |
| `line-strong` | The edge of anything you can type in or tick | `#7B8894` | `#6E7C89` | 3.2 light on `sunken`, 3.5 dark on `raised` |

`muted` passes 4.5:1 on every surface, so it is safe anywhere. `subtle` is
not used for anything a person must read, and never on `hover`.

**Accent (brand and interaction)**

| Token | Use | Light | Dark | Ratio |
|---|---|---|---|---|
| `accent` | Primary button fill, focus ring, selected marker | `#0F6B6B` | `#5CC9C4` | 6.3 / 8.6 on `panel` |
| `accent-hover` | Primary button, hovered | `#0B5656` | `#7BD6D2` | |
| `accent-fg` | Text on `accent` | `#FFFFFF` | `#06201F` | 6.3 / 8.6 |
| `accent-text` | Links, selected item's text | `#0C5F5F` | `#6FD3CE` | 6.1 / 7.5 on `hover` |
| `accent-soft` | Selected item's background | `#DCEFED` | `#14302F` | text on it 6.3 / 8.0 |
| `focus` | Focus outline | same as `accent` | same as `accent` | 5.2 / 6.7 at worst (on `hover`) |

When client branding is built, a client's colour replaces these six and
nothing else.

**Status.** Each has a text colour (`good`) and a tint (`good-soft`). The
text colour is used on its own tint or on any surface (lowest ratio on any
surface: 5.7 light, 5.5 dark).

| Tone | Means | Icon (fixed) | Light text / tint | Dark text / tint | Ratio on tint |
|---|---|---|---|---|---|
| `neutral` | Not started, draft, closed, no judgement | circle | `#47545F` / `#E6EBEF` | `#B5C0CA` / `#232D37` | 6.5 / 7.6 |
| `info` | Under way, waiting on someone | circle-dot | `#1D5A9E` / `#E1ECF9` | `#8DBDF2` / `#152A44` | 5.8 / 7.4 |
| `good` | Done, valid, target met | check | `#0B6650` / `#D5F0E6` | `#5DD3B0` / `#0F2F27` | 5.8 / 7.8 |
| `warn` | Needs seeing to, due soon | circle-alert | `#7A4A00` / `#FBEED3` | `#F0B75E` / `#33260F` | 6.5 / 8.2 |
| `danger` | Overdue, target not met, above tolerance | triangle-alert | `#A3221B` / `#FBDAD5` | `#F59088` / `#421C19` | 5.7 / 6.5 |
| `critical` | Must not be missed: death, sentinel event, extreme | octagon-alert, solid fill | `#FFFFFF` on `#A3221B` | `#2A0B09` on `#F2877F` | 7.5 / 7.4 |
| `ai` | AI content only (unchanged) | spark | `#5B4BC4` / `#EFEDFB` | `#A99CF2` / `#221D3D` | 5.6 / 6.7 |

Colour blindness, checked by simulating deuteranopia (the most common
form): the green is a bluish green and the red an orange-red, which helps,
but the pale tints of `good` and `danger` still end up close, and so do the
dark text colours of `warn` and `danger` in the light theme. This is why
the icon shape is fixed per tone and is not optional: check, circle-alert,
triangle and octagon are told apart with no colour at all. `critical` is
also the only solid fill, so it differs in lightness from everything else.

**Risk bands.** Their own tokens, not status colours, so "High" on a risk is
not the same red as "Overdue". Lightness changes at every step, so the order
survives greyscale and colour blindness. In dark mode the worst band is the
brightest.

| Token | Band | Light fill / text | L* | Dark fill / text | L* | Text ratio |
|---|---|---|---|---|---|---|
| `band-1` | Low | `#E3F1E6` / `#1F4D2C` | 94 | `#1C2A22` / `#A9D3B5` | 16 | 8.3 / 9.0 |
| `band-2` | Medium | `#F4DE83` / `#4A3900` | 89 | `#4F4310` / `#F3E3A0` | 29 | 8.3 / 7.6 |
| `band-3` | High | `#EFA35E` / `#431F00` | 73 | `#8F4E15` / `#FFF1E2` | 40 | 7.0 / 5.8 |
| `band-4` | Extreme | `#A3221B` / `#FFFFFF` | 36 | `#F2877F` / `#2A0B09` | 68 | 7.5 / 7.4 |

Under simulated deuteranopia every pair of bands stays clearly apart; the
closest pair is Medium and High, which is why High also gets a heavier edge
(section 5.8). The pale fills do not reach 3:1 against the panel, so bands 1
to 3 always carry a 1-pixel `line-strong` edge.

**Charts**

| Token | Use | Light | Dark | Ratio on `panel` |
|---|---|---|---|---|
| `chart-1` | The main series | `#0F6B6B` | `#5CC9C4` | 6.3 / 8.6 |
| `chart-2` | Second series | `#2B62B0` | `#8DBDF2` | 6.0 / 8.7 |
| `chart-3` | Third series | `#B4690E` | `#E0A23C` | 4.2 / 7.6 |
| `chart-4` | Fourth series, drawn dashed | same as `foreground` | same as `foreground` | 16.5 / 14.3 |
| `chart-grid` | Axes and grid | same as `line` | same as `line` | |
| `chart-target` | A target line, dashed | same as `muted` | same as `muted` | |

Never more than four series in one chart. Violet is not a chart colour: it
belongs to AI.

### 3.3 Type

Fonts: keep the system stack for now (no download, each platform's own
Arabic face). Moving to self-hosted Inter and IBM Plex Sans Arabic, as the
guidelines intend, is step 5: it is a visible change in three languages and
deserves its own review.

| Token | Size / line | Weight | Use |
|---|---|---|---|
| `text-display` | 30 / 36 | 600 | A figure on a dashboard tile. Tabular digits. |
| `text-title` | 24 / 32 | 600 | Page title. One per page. |
| `text-section` | 18 / 28 | 600 | A section of a page, a dialog's title. |
| `text-panel` | 16 / 24 | 600 | A panel's title. Today 14 medium: too weak (A16). |
| `text-body` | 14 / 20 | 400 | Everything else. 16 / 24 on public pages. |
| `text-label` | 14 / 20 | 500 | Field labels, table headers, buttons. |
| `text-meta` | 13 / 18 | 400 | Dates, owners, help text. Replaces most of today's 12. |
| `text-micro` | 12 / 16 | 500 | Inside pills, tags and count badges only. |

Rules:

- Arabic: `text-meta` and `text-micro` render one pixel larger and all line
  heights are 1.6, set once with `:lang(ar)`. No letter-spacing, no italic,
  no capitals (already true).
- On a touch device, inputs use 16-pixel text so the phone does not zoom in.
- Figures in tables and tiles use `tabular-nums`. Western digits in every
  language (already true).

### 3.4 Spacing, radius, elevation, motion

**Spacing:** the existing 4-pixel scale (4, 8, 12, 16, 24, 32, 48), which is
Tailwind's own. Fixed uses:

| Where | Value |
|---|---|
| Page gutter | 16 phone, 24 tablet, 32 desktop |
| Between panels | 16 phone, 24 desktop |
| Inside a panel | 16; 20 at desktop |
| Table row | 48 high (comfortable), 36 (compact) |
| Control height | 36 buttons and 40 inputs with a mouse; 44 for both on touch |
| Field to field | 20; label to control 6; section to section 32 |

**Radius**

| Token | Value | Use |
|---|---|---|
| `radius-sm` | 4 | Checkboxes, heat-map cells, tags |
| `radius-control` | 8 | Buttons, inputs, menu items |
| `radius-panel` | 12 | Panels, dialogs, toasts |
| `rounded-full` | | Pills, avatars, count badges |

The client-branding "corner style" will set these three tokens.

**Elevation**

| Token | Use | Light | Dark |
|---|---|---|---|
| `shadow-e0` | Panels: an edge, no shadow | `1px line` | `1px line` |
| `shadow-e1` | Sticky bars, a dragged or hovered card | `0 1px 2px rgb(16 24 32 / .06), 0 1px 1px rgb(16 24 32 / .04)` | none; a `line` edge |
| `shadow-e2` | Menus, popovers, toasts | `0 4px 12px rgb(16 24 32 / .10), 0 1px 3px rgb(16 24 32 / .08)` | `0 4px 12px rgb(0 0 0 / .5)` and the `raised` surface |
| `shadow-e3` | Dialogs, drawers, command palette | `0 16px 40px rgb(16 24 32 / .18), 0 2px 8px rgb(16 24 32 / .10)` | `0 16px 40px rgb(0 0 0 / .6)` and the `raised` surface |

In dark mode a shadow is nearly invisible, so height is shown by the lighter
`raised` surface and a `line` edge; the shadow only helps.

**Motion:** `--motion-fast: 120ms` (hover, press), `--motion-base: 180ms`
(menus, toasts, drawers), easing `cubic-bezier(.2, 0, 0, 1)`. Under
`prefers-reduced-motion: reduce` every transition and animation is cut to
nothing, skeletons do not pulse, and drawers appear without sliding.

**Focus:** a 2-pixel `focus` outline, offset 2 pixels, on every interactive
element (today's rule, kept). On an `accent` or `critical` fill, add a
2-pixel `panel`-coloured gap so the ring is not lost. The page sets
`scroll-padding` top and bottom equal to the sticky bars, so a focused
control is never hidden under one (WCAG 2.4.11).

### 3.5 Moving from the old names

Old utilities keep working, so step 1 does not have to touch 150 files.

| Old | Becomes | Note |
|---|---|---|
| `background` | alias of `panel` | The `body` alone changes to `canvas`. |
| `surface` | alias of `sunken` | The old name meant "set back", not "panel". |
| `foreground`, `muted`, `line`, `accent*`, `warn*`, `danger*`, `ai*` | same names, new values | |
| (new) | `canvas`, `raised`, `hover`, `subtle`, `line-strong`, `accent-text`, `good*`, `info*`, `neutral*`, `critical*`, `band-1…4`, `chart-*`, `focus`, `scrim` | |

Each module pass (step 4) replaces `bg-background` and `bg-surface` with the
new names. The aliases are deleted when the last module is done.

## 4. Dark mode behaviour

**The choice.** System (the default), Light, or Dark. A three-way control in
the user menu, and in "My preferences".

**Where it is kept.**

- In the browser: `localStorage`, key `trustline.theme`. This is what makes
  a page load without a flash, and it covers the sign-in and public pages.
- On the account (step 1b): `users.theme`, sent with `/auth/me`. On sign-in
  the account's value wins and is copied to the browser, so the choice
  follows the person to another device and a shared ward computer shows each
  person their own. Changing it is a change to an account: it is audited.

**No flash on load.** A small inline script in `<head>` of
`app/[lang]/layout.tsx` runs before the first paint. It reads the stored
choice, works out light or dark (asking the system when the choice is
"system"), and sets `data-theme` and `data-theme-choice` on `<html>`, which
carries `suppressHydrationWarning`. This is the method in the Next.js guide
`preventing-flash-before-hydration.md`; with `cacheComponents` on, the theme
must not be read with `cookies()` in the layout. The same script listens for
the system changing while the page is open. With scripts blocked, nothing is
set and CSS follows the system by itself. The shell already draws nothing
until the session is read, so applying the account's value at that moment
shows no flash either. If a content security policy is added later, this
script needs a nonce.

Also set `<meta name="color-scheme" content="light dark">` and a
`theme-color` for each scheme, so a phone's browser bars match.

Switching is instant: transitions are switched off for the one frame of the
change, so the page does not fade colour by colour.

**Print and PDF: always light.**

- `@media print { :root, :root[data-theme] { color-scheme: only light; } }`
  and the existing print overrides (black text, darker lines) stay as they
  are.
- An on-screen preview of paper (`policies/print-view.tsx`,
  `risks/print-view.tsx`, the session sheet, the certificate) is wrapped in
  a `.paper` element with `color-scheme: only light`, so it looks on screen
  as it will on paper, in either theme.
- PDFs made by the API (`apps/api/src/exports`, document PDFs, committee
  packs, certificates) have their own styles and are not touched.
- Emails are not touched.

**Charts.** Lines and bars use `chart-1…4`, never `foreground`. Grid and
axes use `chart-grid`; the target line is dashed `chart-target`. A point
that met its target is a filled `good` circle; one that missed is a hollow
`danger` diamond: shape and colour. Bar tracks use `sunken`. For anything
graded, the larger value is darker in light mode and lighter in dark mode.
The figures table beside each chart stays.

**Heat map and risk bands.** Cells use `band-1…4`. Each cell keeps its
count; High keeps a 2-pixel edge and Extreme its icon, so the grid reads
with no colour. The I, C and T markers on a risk's own matrix are small
`panel`-coloured chips with a `foreground` edge, readable on every band in
both themes. The printed heat map keeps today's heavy-edge treatment.

**Images, logos, codes.**

- The "T" mark is drawn in CSS from tokens: nothing to do.
- A client's logo (branding, later) has a light and a dark file, as the
  guidelines already say. Until a dark file exists, the logo sits on a
  `#FFFFFF` plate with 8 pixels of padding.
- QR codes are always black on white, on a white plate with a quiet zone, in
  both themes (already true on the session page; make it one component).
- Photos and uploaded images are never inverted or dimmed. They get a
  1-pixel `line` edge so a white image does not glare without a boundary.
- Document text shown for reading in the app follows the theme. Document
  text shown as paper does not.

**Forced colours** (Windows high contrast): pills, tags, band cells and the
selected menu item get a 1-pixel edge under `@media (forced-colors: active)`,
because backgrounds are removed there.

**What dark mode is not.** It is not a second design. No component may hold
a `dark:` colour of its own; if one seems needed, a token is missing.

## 5. Changes, by area

### 5.1 Shell and navigation

| | Before | After | Why |
|---|---|---|---|
| Sidebar structure | Five headings, up to 28 links, flat (A1) | Six collapsible sections: **Home** (Dashboard, Chat assistant), **Incidents** (Incidents, Investigations, Actions), **Documents** (Documents, Awaiting me, Late acknowledgements, Overdue approval steps), **Risks** (Risk register, Heat map, My risks and actions, Reviews due, Risk assessments), **Training** (My training, Course catalogue, Training sessions, Compliance, Matrix, Assignments, Imports), **Reports**, **Administration**. Only the section holding the current page is open. | The list fits one screen. A module is one thing with parts, which is how staff name it. |
| Module settings | "Document settings", "Risk settings", "Training settings" in the sidebar; "Report settings" as a header link (A18) | All four are a "Settings" button in the header of the module's main page, and are also listed in Administration, Settings. | Three fewer links; one rule for all modules. Settings are used rarely and by few. |
| Section header | Small grey heading, not interactive | The name with the module's icon. Pressing it opens the section and goes to its first page (one click to reach a module, as today). A chevron button beside it opens or closes without leaving the page (`aria-expanded`). | Fast for the mouse, honest for the keyboard and screen reader. |
| Sub-items | Each has an icon; several repeat (A1) | No icons; indented under a guide line at the inline start. | Icons that repeat tell nobody anything. |
| Current location | Tinted background | Tinted background, a 3-pixel `accent` bar on the inline start edge, medium weight, `aria-current="page"`; its section's name in `foreground` semibold. | Visible without relying on a faint tint; visible in forced colours. |
| Open and closed sections | None | Remembered in `localStorage`. The current page's section is always open. | The sidebar stays how the person left it. |
| Counts | None | "Awaiting me" and "My risks and actions" show a count badge when above zero (a later step; uses the summaries the dashboard already reads). | The sidebar says where work waits. |
| Breadcrumbs | None; "Back to …" at the bottom (A3) | Above the page title on every page below a module's first level: "Risks › Risk register › RSK-2026-00001". On a phone it shortens to one back link, "‹ Risk register". The bottom link goes. Chevrons mirror in Arabic; references stay left to right. | The way back is where the eye starts, and it says where you are. |
| Search and command palette | None (A2) | A "Search or jump to…" field in the top bar; Ctrl+K or ⌘K opens it from anywhere. Stage 1, no API: go to any page the person may see; run a page's main action ("Report an incident", "New risk"); open a record by its reference (typing `RSK-2026-00001` or `INC-…`, `POL-…`, `ACT-…`, `TRS-…`, `RPT-…`, `CRT-…` goes straight to it; the API still decides whether it may be read). Stage 2: search records by title, which needs a search endpoint with permission and tenant checks in the API. | Staff quote references to each other all day. One box replaces hunting through 28 links. |
| Top bar, desktop | Languages, Report, bell, name (a link to email preferences), sign-out icon | Search field, "Report an incident", bell, user menu. The user menu holds: name and role, Theme (System, Light, Dark), Language, My preferences, Sign out, each with words. | The bar keeps what is used every hour. A language is chosen once. Sign-out gets a label. |
| First paint | A blank page until the session is read (A12) | The frame (sidebar, bar) is drawn at once as a skeleton; content follows. | The page never looks broken while loading. |
| Mobile bar | Menu, name, two languages, +, bell, sign-out (A2) | Menu, page title, search, bell. | Four targets of 44 pixels instead of six squeezed. |
| Mobile navigation | A drawer only | A bottom bar with four places: Home, Report (the primary, centre), Notifications (with the count), Menu (opens the full drawer). The drawer holds the same sections as the sidebar, then theme, language, preferences and sign-out. On a page with a sticky action bar, the bottom bar gives way to it. | Reporting an incident is the phone's main job and is one thumb-press from anywhere. |
| "Report an incident" on the incidents page | Shown twice (A18) | The page-level copy is removed; the bar's stays. | One main action. |

The palette is a native `<dialog>` holding a combobox and listbox (WAI-ARIA
pattern): arrow keys move, Enter opens, Escape closes and returns focus.
The input is `dir="auto"`. The shortcut hint is hidden on touch devices.

### 5.2 Dashboard

| | Before | After | Why |
|---|---|---|---|
| Order | Tiles first, "My tasks" last (A4) | 1. **Needs your attention**, 2. **My work**, 3. figures by module. Since December 2026 the page opens on the ring and the lines of the open reports, in place of Recent incidents (`ring-and-line.md`). | The page answers "what must I do" before "how are we doing". |
| Needs your attention | Does not exist | A strip showing only tiles that are in alert or count something waiting for this person. With none, one calm line with a check icon. | Position and scarcity carry the message; a red tile among fourteen does not. |
| Figures | Fifteen equal tiles in module order with no headings | Grouped under headings (Incidents, Documents, Risks, Training), four across at desktop, two on a phone. | A director finds "risks" without reading fifteen labels. |
| A tile | Label, figure, one to three lines of help, target line | Label, figure (`text-display`), a target chip ("Target met" with a check, "Target not met" with a triangle). The help sentence moves behind an info button (a popover on desktop, an expanding line on a phone); same words. | Tiles are the same height and can be scanned. |
| Zero and "nothing to measure" | Same weight as a problem | The figure is drawn in `muted`. | The eye goes to what is not zero. |
| Tile as a link | The whole tile links, with no sign of it | The same, plus `hover` background and an arrow at the inline end on hover and focus. | It looks pressable. |
| Trend | None | A 12-month sparkline in a tile where Reports already holds the monthly series (a later step). | "0%" means more beside its last year. |
| Loading | Figures pop in tile by tile | Skeleton tiles of the final size. | No jumping layout. |

Labels and help sentences are reused word for word. New wording: the
section headings and the "nothing needs you" line.

### 5.3 Tables and lists

One shared component, `DataList`, replaces the hand-built lists. Each list
gives it columns and a card layout.

| | Before | After | Why |
|---|---|---|---|
| Layout at 1024 and wider | Four-line rows (A6) | A real `<table>`: reference, title, then the columns that matter (for risks: unit, owner, current rating, standing, next review, open actions). | Comparing across rows is what a register is for. |
| Layout below 1024 | The same rows | A card: line 1 reference and the one main status; line 2 title, at most two lines; line 3 the two or three key facts; line 4 a date and at most one more pill. | The card is designed for the phone instead of inherited. |
| Density | One | Comfortable (48) or compact (36), a toggle in the toolbar, remembered per person. | Quality officers scan hundreds of rows; occasional users want air. |
| Header | Scrolls away | Sticky under the top bar, `sunken` background. | Columns keep their names on a long list. |
| Sorting | A separate "Order" select | Sortable column headers with `aria-sort`; one sort icon on the sorted column only. The select stays on the card layout. | Sort where you look. |
| Toolbar | Tabs, tick-boxes, search, order, "More filters", in two or three rows | One row: result count, search, the two or three most-used filters as chips, "Filters", then at the inline end density and an "Export" menu (CSV, print). | One place for everything that acts on the whole list (A6). |
| More filters | Opens in the page and pushes the list (A8) | A sheet: from the inline end on desktop, full screen on a phone, with "Show results" and "Clear". Applied filters show as removable chips above the list. | The list stays put; what is filtering it is always visible. |
| Filters in the address | Already done | Kept. | A filtered list can be shared and comes back after Back. |
| Pagination | "Previous / Next", placed differently per module | Always under the list: "1–25 of 312", previous, next, rows per page (25, 50, 100). | One place; people know how much there is. |
| Row actions | Small text links (A7) | The row opens the record. Other actions sit in a "More" menu at the row's inline end (36-pixel target, 44 on touch). An action with consequences opens a confirmation (5.7). | Targets a thumb can hit; no action taken by a slip. |
| Pills in a row | Up to four (A14) | At most two; the rest become plain facts in columns. | The one state that matters stands out. |
| Empty, loading, error | The same grey sentence (A12) | See 5.6. | |

The guidelines say "lists are rows, not tables". Change that line to
"tables on wide screens, cards on narrow ones".

### 5.4 Forms

| | Before | After | Why |
|---|---|---|---|
| Width | Full width of the panel | Fields at most 640 pixels wide. Two columns only for short pairs that belong together (from and to). | Long lines of input are slow to read and fill. |
| Sections | None (A10) | Sections with a heading (`fieldset` and `legend`). On a long form at desktop, a sticky "On this page" list beside it. | A 4,900-pixel form becomes a few named parts. |
| A text in several languages | One box per language, stacked (A10) | One field with a tab per language. The tab of the reader's language is open; each tab shows whether it is filled. A "Show all languages" switch stacks them for someone translating. All boxes stay in the form, so what is sent does not change. | A third of the height. Still one column per language in storage, still validated with `fitsLanguages`. |
| Required and optional | Unmarked | Optional fields say "(optional)" after the label. No asterisks. | Most fields are required; marking the few is clearer. |
| Field edge | `line`, 1.29:1 (A11) | `line-strong`, 3:1 or more. | A control must be findable (WCAG 1.4.11). |
| Help | 12-pixel grey | `text-meta`, between label and control when it must be read first, under the control otherwise. | Readable, and read at the right moment. |
| Errors | A red sentence near the button | Under the field, with an icon, linked by `aria-describedby`. After a failed save, a summary at the top lists each problem as a link to its field and takes focus. A problem in a hidden language tab opens that tab. | The person is told what, where and how to fix it. |
| Save | At the bottom, out of view | A sticky bar at the bottom of the form: the primary button, Cancel, and "Unsaved changes" when true. | Always reachable, especially on a phone. |
| Editing part of a record | A grey form opens inside the page | A drawer from the inline end (full screen on a phone) for short edits; a page of its own for long ones. | The record stays visible and still (principle 6). |
| Controls | Native select and date | Kept native. One chevron, placed at the inline end. Tick-boxes and radios as full-width rows of 44 pixels. | Native controls are accessible, mirror correctly and work on every phone. |

Text people typed is never lost on an error, and a control keeps `dir="auto"`
or `dir="ltr"` as it has today.

### 5.5 Detail pages

One shared layout for an incident, a risk, a document version, a training
session and a committee pack.

| | Before | After | Why |
|---|---|---|---|
| Header | Reference and title, then up to six pills on two lines (A9) | Breadcrumb; reference and title; one status pill and, where it applies, one severity or band pill; then a row of four key facts as label and value (for a risk: owner, unit, next review, open actions). | State at a glance; facts as facts. |
| Header on scroll | Scrolls away | A slim sticky version: reference, title, the status pill, the primary action. | On a 2,200-pixel page you always know what you are looking at. |
| The light (26 December 2026) | Plain, on the canvas | In the light, beside a ring: [ring-and-line.md](ring-and-line.md). | The one thing in front of the reader stands out from what is said about it. |
| Actions | Up to eight buttons of similar weight in a wrapping row (A9) | One primary (the next step for this record in its present state), at most two secondary, the rest in "More actions". Rare or final ones ("Ask for closure") live in the menu. Sticky under the header on desktop; a sticky bottom bar on a phone. | The same actions as today, under the same rules; only their order and weight change. |
| Body | One long column of panels plus a side column | Sections, with a sticky row of links to them under the header ("The risk, Ratings, Controls, Treatment and actions, Reviews, History") that marks the one in view. On a phone each section collapses, with a count in its heading; the first is open. | Not tabs: a committee reader goes top to bottom, Ctrl+F must find everything, and print must show it all. |
| Side column | History and linked records at the inline end | Kept at desktop; after the main sections on a phone. | |
| "Correct" under every field | A text link under each value | A pencil button at the field's inline end, shown on hover and focus, always shown on touch. Its accessible name is the present wording. | The page reads as a record, not as a list of links. |
| Empty sub-sections | "None this month." under each of eight headings | The heading and the sentence on one line, in `muted`. | A quiet month takes one screen instead of three. |
| Fingerprints | A grey strip across the page | In "About this version", shortened to first and last eight characters, with "Show all" and "Copy". | It is evidence, not a headline. |

### 5.6 Empty, loading and error states

| | Before | After | Why |
|---|---|---|---|
| Nothing exists yet | A grey sentence | An icon, the sentence, and the action that creates the first one, if the person may. | The first screen of a new client is mostly empty lists; they should say what to do. |
| Filters match nothing | The same grey sentence | "No matches" with a "Clear filters" button. | The fix is one press away. |
| Nothing to do (good news) | The same grey sentence | A check icon and the sentence, in `good`. | "Nothing is waiting for you" is a result, not a gap. |
| Loading | The word "Loading…" (A12) | A skeleton in the shape of what is coming (rows, tiles, a record), shown only after 300 ms, with `aria-busy` and the present word for screen readers. No pulse under reduced motion. | Nothing flashes for fast loads; nothing jumps when data lands. |
| A button working | The label changes | A spinner and the present "…ing" label; the button keeps its width and cannot be pressed twice. | |
| A load failed | The grey sentence again | An error panel: `danger` icon, what could not be loaded, a "Try again" button. Anything already on screen stays. | A failure must not look like "no records". |
| Session could not be read | One red line on a blank page | A full-page state with the product mark, the sentence, "Try again" and "Sign in". | |

`EmptyState` gains a `kind` (`first`, `filtered`, `clear`). `ErrorState` and
`Skeleton` are new. The 324 existing uses keep working and are moved over
module by module.

### 5.7 Toasts and confirmations

Three kinds of message, each with one job:

| Kind | For | Behaviour |
|---|---|---|
| **Toast** | An action succeeded and you stay on the page ("Report sent") | Bottom, inline end (full width above the bottom bar on a phone). `raised` surface, a `good` check. `role="status"`. Stays 6 seconds or longer for long text, pauses on hover and focus, has a close button. At most three at once. |
| **Inline message** | Something needs fixing here | Beside what it is about. Stays until fixed. `role="alert"`. Never a toast. |
| **Banner** | A lasting fact about this page or record ("Entered from paper", the reviewer notice, the subscription notice) | At the top of the content, in `info`, `warn` or `danger` with its icon. Not dismissed unless the fact goes away. |

Before: the first and third were the same accent-coloured inline bar, and
many actions gave no message at all (A13). Why: people need to know an
action worked without the page moving, and a lasting fact must not look like
a passing one. A toast never carries the only way to do something, and an
error is never a toast, because a toast can be missed.

**Confirmations.** Before: each screen handles its own, often with none
(A7). After: one `ConfirmDialog` for any action that cannot be undone or
that others will see (Withdraw, Strike out, End the requirement, Cancel the
session, Retire).

- The title is the action, as a verb: "Withdraw this assignment".
- The body gives the facts: what, whose, and what happens next. No "Are you
  sure?".
- Buttons: the same verb (in `danger` style when it removes or ends
  something) and "Cancel". Focus starts on Cancel. Escape cancels.
- An action that needs a reason has its reason field in the dialog.

### 5.8 Status pills

| | Before | After | Why |
|---|---|---|---|
| Tones | `ok` (accent teal), `warn`, `danger`, `alert`, `neutral` (A14) | `neutral`, `info`, `good`, `warn`, `danger`, `critical` (section 3.2). `ok` becomes `good`; `alert` becomes `critical`. | "Done" is no longer the colour of a link. "Under way" gets its own tone instead of sharing grey or amber. |
| Icon | The same dot for every tone | A fixed shape per tone. A pill may pass a more specific icon (a calendar for "Review due") only within the same tone. | Told apart with no colour. |
| What is a pill | States and also kinds ("Policy", "Preventive", "Governing body") | A pill is a state. A kind is a **tag**: an outline, `radius-sm`, `muted` text, no icon. Or plain text. | Three grey pills beside one amber one hide the amber one. |
| One state, one tone | Decided in each component | One table per module in `lib/` maps each state to a tone, and every screen reads it. Proposed rule: waiting on a person is `info`; time running out is `warn`; time run out or a target missed is `danger`. | "Proposed", "In review", "Signing open" and "Due" are all amber today, though only the last is about time. |
| Sizes | One | Small (20 high) in rows, medium (24) in headers. | |
| Risk band | Status tones: grey, amber, pale red, solid red | `band-1…4`, with word and score as now ("High · 12"). High has a 2-pixel edge; Extreme keeps its icon. | A band is a measurement, not a status. |

The tone table changes what colours mean, so it needs the quality reviewer's
agreement before step 2 builds it. No wording changes.

### 5.9 Signing dialogs

| | Before | After | Why |
|---|---|---|---|
| Where | Inline, in a grey panel, wherever the button was; the page moves (A15) | One `SigningDialog` over the page: a native modal `<dialog>`, 480 wide, a bottom sheet on a phone. | Signing is a formal act. It looks the same on all ten screens that ask for it. |
| What it shows | Intro, optional comment, password, buttons | Always in this order: 1. the act as the title ("Sign and issue this pack"); 2. "Signing as" and the person's name; 3. what is signed: reference, version, short fingerprint; 4. what the signature means (today's intro sentence); 5. the comment or tick-box, if any; 6. password or PIN; 7. the verb button and Cancel. | The signer sees who, what and what it means before typing. |
| PIN | Looks like the password field | One wide numeric field, left to right, large digits. The "set a PIN" notice and the locked state replace the field, as now. | Different secrets should not look alike. |
| A wrong password | A small red line under the field | A `danger` message above the field, `role="alert"`, the field marked invalid and focused again. Present wording. | It cannot be missed, and the next keystroke retries. |
| Working | The button's label changes | The same, and the dialog cannot be closed until the answer comes. | No half-signed doubt. |
| Success | The panel disappears | The dialog closes, a toast confirms, the header's status changes. | |

What does not change: everything `SignaturePrompt` does with the secret. It
is never held in state, never in the address, cleared on every answer and
whenever the page is hidden, and the PIN rules and lockouts are as they are.
Only the container and layout change. The security reviewer checks this
step.

## 6. Build order

Every step ships on its own and leaves the app whole. Every step ends with
`pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`, and screenshots at
1280 and 390 in English, Arabic and French, in light and in dark.

### Step 1a. Tokens and the theme

The whole app changes tone at once; no layout moves.

- `apps/web/src/app/globals.css`: the tokens of section 3, the aliases,
  `color-scheme`, print, reduced motion, forced colours, focus, `.paper`.
- `apps/web/src/app/[lang]/layout.tsx`: the theme script, the meta tags.
- New `apps/web/src/components/shell/theme.tsx`: the script's text, a
  `useTheme` hook, the three-way control (placed in
  `notifications/preferences.tsx` until 1c gives it the user menu).
- `apps/web/src/components/ui/pill.tsx`: the six tones and their icons
  (old names kept as aliases for now).
- `apps/web/src/lib/risks.ts` (`bandTone`, `bandCell`),
  `components/risks/heat-map.tsx`, `rating.tsx`: band tokens.
- `components/reports/trend-chart.tsx`, `incident-breakdowns.tsx`,
  `ui/usage-meter.tsx`: chart tokens.
- `components/ui/field.tsx`: `line-strong` on inputs.
- `components/training/session-page.tsx`, `certificate-check.tsx`,
  `policies/print-view.tsx`, `risks/print-view.tsx`,
  `training/session-sheet.tsx`: the `.paper` and QR plate.
- The three dictionaries: the theme control's words.
- `docs/specs/design-guidelines-and-branding.md`: the colour, type and list
  lines this plan replaces.

### Step 1b. The theme on the account

Small, but it touches the API and an account, so it is separate.

- API: a `theme` value on the user, a migration, `/auth/me` returns it, a
  route to change it, audited (`apps/api/src/identity/`).
- Web: `lib/identity.ts`, `shell/theme.tsx`, `shell/app-shell.tsx`.
- Reviewed by the security reviewer.

### Step 1c. The shell

- `apps/web/src/config/navigation.ts`: sections with children; settings
  pages leave the list.
- `components/shell/sidebar.tsx`: collapsible sections, current location.
- `components/shell/app-shell.tsx`: top bar, frame skeleton, bottom bar.
- New in `components/shell/`: `user-menu.tsx`, `breadcrumbs.tsx`,
  `command-palette.tsx`, `mobile-nav.tsx`.
- `components/shell/language-switcher.tsx`: moves into the user menu.
- `components/ui/page-header.tsx`: a breadcrumb slot, a "Settings" slot.
- Pages that lose their bottom "Back to …" link (each module's detail page).
- `components/platform/portal-frame.tsx`, `public/public-frame.tsx`,
  `auth/auth-card.tsx`: the same tokens and the theme control.
- The three dictionaries: section names, palette, user menu, bottom bar.

### Step 2. Shared components

Each is its own change, used first in one screen to prove it.

| Component | Files |
|---|---|
| Button: sizes, `quiet`, `danger`, busy state | `ui/button.tsx`, `ui/button-link.tsx` |
| Pill, Tag, tone tables | `ui/pill.tsx`, new `ui/tag.tsx`, `incidents/pills.tsx`, `policies/pills.tsx`, `platform/status-pill.tsx`, `risks/bits.tsx`, new tone maps in `lib/` |
| Field, error, optional, sections, error summary | `ui/field.tsx`, new `ui/form.tsx` |
| Language tabs | `ui/localized-field.tsx` |
| Panel, empty, error, skeleton | `ui/panel.tsx`, new `ui/states.tsx` |
| Banner (replaces `Notice` and the hand-made notes) | new `ui/banner.tsx`, `risks/bits.tsx`, `shell/app-shell.tsx`, `shell/subscription.tsx` |
| Toast | new `ui/toast.tsx`, provider in `shell/app-shell.tsx` |
| Dialog, confirm dialog, drawer, menu | new `ui/dialog.tsx`, `ui/drawer.tsx`, `ui/menu.tsx` |
| Signing dialog | `signing/signature-prompt.tsx`, `policies/password-prompt.tsx` |
| Tabs (one style) | new `ui/tabs.tsx`, `admin/admin-tabs.tsx`, `admin/settings-tabs.tsx` |
| DataList, toolbar, filter sheet, pagination | new `ui/data-list.tsx`, `ui/filter-sheet.tsx`, `ui/pagination.tsx` |
| Record header, action bar, section links | new `ui/record-header.tsx`, `ui/action-bar.tsx` |

### Step 3. Dashboard

`components/dashboard/dashboard-view.tsx`, `dashboard/risk-tasks.tsx`,
`config/navigation.ts` (`dashboardTiles`, `dashboardPanels` gain a group),
the three dictionaries.

### Step 4. Module passes

One module per change. Each moves its lists to `DataList`, its detail page
to the record layout, its forms to the form pattern, its states and
messages to the shared ones, and its old colour names to the new.

| Pass | Files |
|---|---|
| 4a Incidents | `components/incidents/*`, `components/public/*` |
| 4b Documents | `components/policies/*` (not `print-view.tsx`, `controlled-document.tsx`) |
| 4c Risks | `components/risks/*` (not `print-view.tsx`) |
| 4d Training | `components/training/*` (not `session-sheet.tsx`) |
| 4e Reports and committee packs | `components/reports/*` |
| 4f Administration | `components/admin/*`, `components/audit/*` |
| 4g AI surfaces | `components/ai/*`: layout only; the mark, the violet and the notices are fixed |
| 4h Notifications and preferences | `components/notifications/*` |
| 4i Admin portal and sign-in | `components/platform/*`, `components/auth/*` |

After 4i, delete the `background` and `surface` aliases and the old pill
tone names.

### Step 5. Later, each optional

- Self-hosted Inter and IBM Plex Sans Arabic.
- Record search in the palette (needs the API endpoint).
- Sidebar counts; dashboard sparklines.
- A narrow icon-only sidebar for small laptops.

### Reviews

- `bilingual-reviewer`: every step that adds words or moves a screen.
- `security-reviewer`: 1b, the signing dialog, the palette's open-by-reference.
- `quality-reviewer`: the pill tone table before step 2, and each module pass.

## 7. Rules that must hold

From `CLAUDE.md`. A change that breaks one is not done.

- **No text in components.** Every new word (theme names, section names,
  "Optional", "Try again", "Clear filters", "More actions", palette and
  toast wording) goes into `apps/web/src/i18n/dictionaries/en.json`,
  `ar.json` and `fr.json`, with identical keys, and through language review.
  That includes `aria-label`s and tooltips.
- **Logical properties only:** `ms-`, `me-`, `ps-`, `pe-`, `start-`, `end-`,
  `text-start`, `border-s`, `rounded-s`. Never left or right. New parts that
  are easy to get wrong: the sidebar's current-page bar (`border-s`), drawers
  and filter sheets (from `end`), toasts (`end`), the pencil button (`end`),
  table cells (`text-start`, numbers `text-end`).
- **Arabic mirrors.** Check each new part in Arabic at both widths.
  - Mirror: chevrons, back and forward arrows, the sign-out icon, breadcrumb
    separators, the section disclosure arrow, progress and bar fills.
  - Do not mirror: check marks, clocks, the search glass, the warning
    shapes, the spark, QR codes, digits.
  - References, emails, fingerprints and numbers stay left to right
    (`dir="ltr"` or `<bdi>`), and still start at the inline start.
  - Arrow keys in tabs and menus follow the reading direction.
  - French runs a fifth to a third longer than English: no fixed-width
    buttons, tabs or table headers; let them wrap or grow.
- **Focus is visible** on every interactive element, including the new
  chevron buttons, row menus, pencil buttons, tabs, palette rows and toast
  close buttons, and is never hidden under a sticky bar. A dialog returns
  focus to what opened it.
- **Reduced motion is respected** by every transition, skeleton, toast and
  drawer.
- **Targets:** at least 36 pixels with a mouse, 44 on touch (48 on public
  pages); never under 24 (WCAG 2.5.8).
- **Permissions are still checked in the API.** The palette and the sidebar
  hide what a person cannot do; that is a courtesy, not protection.
- **Text a client writes** is still stored per language in one column and
  shown with `pick()`. The language tabs change the form's look only.
- **No real patient data or hospital names** in any new example, placeholder
  or empty state.

## 8. What not to change

- **Workflows.** No step is added, removed or reordered. The actions on a
  record are the same actions under the same rules; only their placement and
  weight change. Signing still asks for the password or PIN every time.
- **Wording that has been language-reviewed.** Labels, help sentences,
  notices and confirmations are reused word for word, in all three
  languages. The fixed AI notices and marks are untouched. New words are
  added, never substituted.
- **Print layouts.** `policies/print-view.tsx`, `risks/print-view.tsx`,
  `training/session-sheet.tsx`, the unit QR poster, and every `print:` class
  already in place. Paper stays black on white in either theme.
- **Documents made by the API:** PDFs, CSV files, exports, emails.
- **What a client cannot brand:** status colours and their meanings, the AI
  mark and colour, safety and privacy wording.
- **Addresses.** No page moves. Filters stay in the address.
- **The API,** except the one theme value in step 1b and, later, a search
  endpoint.

## 9. Sources

Design systems and standards:

- W3C, What's new in WCAG 2.2: https://www.w3.org/WAI/standards-guidelines/wcag/new-in-22/
- W3C, WCAG 2.2 (1.4.3 contrast, 1.4.11 non-text contrast, 2.4.11 focus not obscured, 2.5.8 target size): https://www.w3.org/TR/WCAG22/
- W3C, ARIA Authoring Practices, combobox pattern: https://www.w3.org/WAI/ARIA/apg/patterns/combobox/
- W3C, ARIA Authoring Practices, disclosure navigation: https://www.w3.org/WAI/ARIA/apg/patterns/disclosure/examples/disclosure-navigation/
- IBM Carbon, data table: https://carbondesignsystem.com/components/data-table/usage/
- IBM Carbon, status indicator pattern: https://carbondesignsystem.com/patterns/status-indicator-pattern/
- IBM Carbon, data visualization colour palettes: https://carbondesignsystem.com/data-visualization/color-palettes/
- IBM Carbon, empty states pattern: https://carbondesignsystem.com/patterns/empty-states-pattern/
- Google Material Design, dark theme: https://m2.material.io/design/color/dark-theme.html
- Google Material Design, bidirectionality: https://m2.material.io/design/usability/bidirectionality.html
- Adobe Spectrum, bi-directionality: https://spectrum.adobe.com/page/bi-directionality/
- GitHub Primer, accessible notifications and messages (toasts): https://primer.style/accessibility/toasts/
- GOV.UK Design System, error summary: https://design-system.service.gov.uk/components/error-summary/
- GOV.UK Design System, recover from validation errors: https://design-system.service.gov.uk/patterns/validation/
- NHS digital service manual, error summary: https://service-manual.nhs.uk/design-system/components/error-summary
- MDN, `light-dark()`: https://developer.mozilla.org/en-US/docs/Web/CSS/color_value/light-dark
- Next.js, "How to prevent flash before hydration":
  `apps/web/node_modules/next/dist/docs/01-app/02-guides/preventing-flash-before-hydration.md`

Research:

- Nielsen Norman Group, Data tables: four major user tasks: https://www.nngroup.com/articles/data-tables/
- Nielsen Norman Group, Dashboards and preattentive processing: https://www.nngroup.com/articles/dashboards-preattentive/
- Nielsen Norman Group, Dark mode: how users think about it: https://www.nngroup.com/articles/dark-mode-users-issues/
- Nielsen Norman Group, Skeleton screens: https://www.nngroup.com/articles/skeleton-screens/
- Nielsen Norman Group, Empty states: https://www.nngroup.com/articles/empty-state-interface-design/

What was taken from them, in short: tables beat cards for comparing, and
edits belong in a side panel that leaves the table in view (NN/g, Carbon);
a status needs text plus at least two of icon, shape and colour (Carbon,
WCAG 1.4.1); dark surfaces are dark grey and get lighter as they rise, with
less saturated colours (Material); in dark charts the lightest is the
largest (Carbon); toasts are easy to miss and must never carry an error or
the only route to an action (Primer); errors are listed at the top and
again beside each field (GOV.UK, NHS); directional icons mirror, clocks and
checks do not (Material, Spectrum); users expect dark mode to follow the
system (NN/g).

Method notes: contrast ratios were computed with the WCAG formula for every
pair in section 3.2. Colour-blind separation was estimated by simulation,
not tested with people. The MDN and disclosure-navigation links are cited
from knowledge and were not re-read for this plan. No source specific to
hospital incident software was found worth citing; the healthcare view here
comes from the product's own specs and screens.

## Decided by the business (1 December 2026)

The business asked for work to continue without stopping for questions; the
plan's recommendations are taken as decided:

- Pill tones: "waiting on a person" is `info` (blue); amber is kept for time
  pressure.
- Browser floor: `light-dark()`; older browsers get the light theme.
- Lists are tables on wide screens and cards on narrow ones.
- Phones get the bottom bar (Home, Report, Notifications, Menu).
- The theme choice is kept in the browser first (step 1a); following the
  person's account (step 1b) comes after the shell.
