# Trustline information page

The public page at **https://trustline.clinova.me**: what Trustline is, its
features in plain words, a small try-it ring, and a request-a-demo form. One
self-contained `index.html` (inline styles, scripts and drawings, no library;
fonts from Google Fonts), in English, Arabic (right to left) and French. It
opens in the language chosen there before, or else the first of the three the
browser asks for, as the app does.

The page is read by scrolling, one thing to a screen:

1. **What Trustline is**, with "Take a tour".
2. **Incidents and accidents, documents, training**, each with an example.
3. **The five other parts**, one line each.
4. **Four of the app's screens**: the report form, one report, the risk map and
   the phone app, shown one at a time.
5. **Who does what on a normal day**, and who it is for.
6. **What a decision is**, then the ring, where a visitor settles three sample
   reports with plain buttons.
7. **How a hospital gets started**, and four common questions.
8. **Request a demo.**

The screens are drawn in HTML from the app's layout, colours and words, with
invented data, so they stay sharp and load with the page. When one of them
changes in the app, change it here. The phone app is marked as a test version:
take that away only once it is in the stores. How long setting up takes, what
it costs and who does it are left out until they are decided.

More detail opens in place, one item at a time, so the page stays short for
whoever only skims it. Each fact there is something Trustline does today:
check it against the code before changing it, and change it when the code does.

"Take a tour" follows one problem in nine steps, from the first report to
staff training. Leaving it (its button, Escape or the browser's Back) returns
to the same place on the page. `/#tour` opens it directly.

The points of light are WebGL (`Spark`), as is the slow light behind them
(`Light`). Without WebGL the words and the ring still stand on their own, and
with "reduce motion" on, nothing moves by itself. In
`Light`, the corners of the clouds are numbered in whole numbers only. The
usual `fract(sin(x) * 43758.5)` can round two ways on a graphics card, and the
light then breaks into hard-edged blocks.

All wording is in the scripts, one line per text with the three languages side
by side (`FORM`, `FEATS`, `SHOWN`, `W`, `MORE`, `DAY`, `WHO`,
`KNOW`, `N`, `G`, `START`). Change all three together. The heading
and first sentence are also in the HTML, for readers without scripts.

It is not part of the Next.js app. On the demo server Caddy serves it as the
home page (`/`) of the same address, and every other path still goes to the
app (`deploy/demo-server/platform/sites/trustline.caddy`), so sign-in links,
report links and QR codes are unchanged. Switching over is in
`docs/deployments/demo-server.md`, "The information page".

## The demo form

Settings are the `CONFIG` object at the top of the page's first script:

| Setting | What it does |
|---|---|
| `appUrl` | Where "Sign in" points (`/en/login`, `/ar/login` or `/fr/login`, after the language chosen). `https://trustline.clinova.me`, the same address. |
| `demoEmail` | `support@clinova.me`. The form opens the visitor's mail app with the request filled in, and the visitor sends it. The same words, the address and a copy button stay on the page for whoever has no mail app. Nothing is stored or sent by the page itself, and it says so under the button. |
| `formEndpoint` | A URL that takes a JSON `POST` of `{name, email, org}` and answers 2xx. Used before `demoEmail`. Its host must be added to `connect-src` in the site's Content-Security-Policy. |

The demo server needs no setting for this: its Content-Security-Policy already
allows `mailto:`. With both left empty the form says that demo requests are not
switched on, and sends nothing.

The ways to receive requests, in order of effort:

1. **An address in `demoEmail`** (in use). No server work. The visitor sends the
   mail from their own mail app, so a request they never send is lost.
2. **A form service** (any that accepts JSON) in `formEndpoint`, plus its host
   in the CSP. It holds the visitors' names and work emails: check where it
   stores them.
3. **An endpoint in Trustline's own API** (for example under
   `/api/v1/public`) that stores the request and emails the sales address,
   with the same rate limits and abuse checks as the public report form. Not
   built: it needs its own spec.

With an email address the page itself keeps nothing. How long the requests are
kept in that mailbox, and who reads them, is not said on the page: it is not
settled yet. Before option 2 or 3 takes real requests, add a privacy notice
(what is kept, why, for how long, who to ask to delete it).

## Content rules

- Every feature claim matches what the code does today. Planned or
  switched-off work (WhatsApp reporting, readiness score) is left out until it
  is available. The phone app is shown only as a test version.
- The hospital, its people and its reports are invented, and the page says so.
  No customer names, logos, testimonials, prices or certifications.
- The audit trail is "tamper-evident", never "cannot be altered".

## How heavy the 3D figure is

- The figure (`Spark`) never draws more than 2.2 million dots per picture. Larger screens get the same picture, stretched a little.
- It draws about 60 pictures a second on faster screens, and rests when it has faded out, is off screen, or the visitor asked for less motion.
- If a computer stays under 45 pictures a second for about two seconds, the figure drops one level of detail, three times at most; the last level draws 30 pictures a second. It never goes back up during a visit, so it cannot flicker.
- On very large windows the figure grows more slowly than the window.
- The figure's shapes are worked out while the page is idle, not in the middle of a scroll.
- With a mouse the page scrolls freely; with a finger it still lands on one step at a time.
- The steps fade on the graphics card, and the light behind them holds still while the page moves.
