# Trustline information pages

Two public pages in the same design, each one self-contained (inline styles,
script and drawings; fonts from Google Fonts), English, with a light and dark
mode and a request-a-demo form:

- `index.html`, **https://trustline.clinova.me**: Trustline for healthcare
  (hospitals, clinics and healthcare providers).
- `business/index.html`, **https://trustline.clinova.me/business/**: Trustline
  for other regulated businesses (information security, PCI DSS, ISO 27001
  references).

A bar at the top of each page links to the other.

It is not part of the Next.js app. On the demo server Caddy serves it as the
home page (`/`) of the same address, and every other path still goes to the
app (`deploy/demo-server/platform/sites/trustline.caddy`), so sign-in links,
report links and QR codes are unchanged. Switching over is in
`docs/deployments/demo-server.md`, "The information page".

## Before it goes live

Settings are the `CONFIG` object at the top of each page's script (set the same values in both):

| Setting | What it does |
|---|---|
| `appUrl` | Where "Sign in" points (its `/en/login`). `https://trustline.clinova.me`, the same address. |
| `demoEmail` | A sales address. The form then opens the visitor's mail app with the request filled in. Nothing is stored or sent by the page itself. |
| `formEndpoint` | A URL that takes a JSON `POST` of `{name, email, org, role}` and answers 2xx. Used before `demoEmail`. Its host must be added to `connect-src` in the site's Content-Security-Policy. |

With both left empty the form says that demo requests are not switched on,
and sends nothing.

What a working form needs, in order of effort:

1. **A sales address in `demoEmail`.** No server work. The visitor sends the
   mail from their own mail app, so it can be lost if they have none set up.
2. **A form service** (any that accepts JSON) in `formEndpoint`, plus its host
   in the CSP. It holds the visitors' names and work emails: check where it
   stores them.
3. **An endpoint in Trustline's own API** (for example under
   `/api/v1/public`) that stores the request and emails the sales address,
   with the same rate limits and abuse checks as the public report form. Not
   built: it needs its own spec.

Whichever is used, the page collects names and work emails, so add a short
privacy notice (what is kept, why, for how long, who to ask to delete it)
before the form takes real requests.

## Content rules

- Every feature claim matches what the code does today. Planned work is
  under "In development" (WhatsApp and voice reporting, readiness score).
- Numbers on the drawn screens are examples and are labelled as such. No
  customer names, logos, testimonials or certifications.
- The audit trail is "tamper-evident", never "cannot be altered".
