# The mobile app

Trustline on a phone, for Android and iOS, from one code base:
`apps/mobile` (Expo SDK 58, React Native 0.88). It is a client of the same
API as the web app and adds no rule of its own: what a person may see or do
is decided by the server, for every request.

## What it is for

The phone is where staff are when something happens, and where managers are
between meetings. So the app holds what is done standing up, by role, and
leaves configuration, investigations and long writing to the web.

| Tab | Who | What |
|---|---|---|
| Today | everyone | What waits for this person, in the order to do it: now, late, then by day. Their own reports and where each stands. For managers, figures at a glance. The next 14 days. |
| Incidents | everyone | The list and one incident, followed from report to close on one line. Those who handle incidents triage, comment, move, close and sign off here. |
| Report | `incidents.report` | Four steps, on every tab, by typing or by voice, with photos. Anonymous reporting with its follow-up code. |
| Library | everyone | Documents to read and acknowledge, and approvals with the change from the version in force. Training: online courses with their quiz, and class sessions signed by scanning the trainer's code. |
| Figures | `reports.view` | Reports per month, targets, breakdowns, training compliance, the risk map and the risks behind it. Someone who answers for some departments sees one of those at a time. |
| Calendar | those without `reports.view` | Their dates. |

Actions, risks, notifications and the account open from these.

## Look

The same three hospital looks as the web (hospital-looks.md), light and
dark. The colours are the web's own, value for value: `tokens.test.ts` reads
`globals.css` and fails when the two differ, and checks that text keeps a
contrast of 4.5 to 1. Two colours are the app's: the dark field at the top
of every screen (`deck`) and the line that runs through the product from it
(`thread`).

### The light, the ring and the lines

The same design as the web's (ring-and-line.md): one thing at a time stands
in the light, everything at once stands on paper, and an arc on the ring is
a line on the time axis.

- **The first screen** says what Trustline is, then what it does: a tile for
  each part this person may open, in plain words, with how many things wait
  in it (`lib/features.ts`, `ui/what.tsx`). The words are the web's first
  screen's (`dashboard.about`). Then the ring, then the lines.
- **The ring** (`ui/board.tsx`) holds what waits for this person from every
  part, not only reports: at most 24, the first in the order to do them
  facing the card that opens it. Its arcs are red when late, amber when due
  within a week, the look's own colour when in good time; the light behind
  takes the colour of the most pressing.
- **Scrolling unrolls it**: each arc travels to its line and straightens.
  The way of every piece is worked out once (`lib/ring.ts`, `journey`) and
  moved by the phone's own thread with the finger, so it does not wait for
  the app. It measures the page when it is laid out, never while it moves.
- **A record's head** is in the light where it has something to close: a
  report's stages and the time left, an action's and a course's time, a
  document's time to its acknowledgement or its review, a risk's score as it
  was, is and should be, a session's stages, a quiz's questions, and one arc
  for each course in My training. In a head only the ring turns amber.
- **What happened** to a report is one line, longer where more time passed.
  The risk map stands in the light, its cells lit where risks are.
- The light is the phone's own gradients, moving slowly, still where the
  phone asks for less motion and on a screen that is not in front; then the
  ring does not unroll either, and the lines are simply there. No new
  package. Its colours are in `light.ts`; `tokens.test.ts` holds words on it
  to 4.5 to 1. The ring says nothing the words beside it do not say.

**Each person's own theme.** Someone who has chosen nothing sees the look their
hospital chose. In My account they can take any of the three for themselves.
The choice is kept on the phone by person, so on a shared phone each keeps
their own, and it changes nothing for anyone else or on the web. Taking the
hospital's own look removes the choice: they follow the hospital again. The
server knows nothing of it; to follow a person to another phone it would
need a column beside `theme` and a line in `PUT /me/theme`.

Text comes in three sizes, on top of the phone's own setting. Arabic mirrors
the layout. Motion is short, and off where the phone asks for less.

## Words

`src/words.ts` holds every word in the three languages, side by side.
`words.test.ts` checks that none is missing and that each has the same
values to fill in. The permission questions iOS asks are in `locales/`.

## Signing in

`POST /auth/login` with `client: "mobile"` answers with a bearer token in
place of a cookie. Two-factor codes and emailed codes work as on the web;
setting up two-factor is done on the web. The session lasts as long as the
server says (8 hours), and an administrator can end it from the web.
Signatures ask for the password or the signing PIN each time, as on the web.

## On a lost phone

- The token is in the phone's keychain, readable only while the phone is
  unlocked, and never backed up or moved to another phone.
- No record is written to the phone. What the server answered is held in
  memory and gone when the app closes.
- Two things are written, encrypted (AES-256-GCM, the key in the keychain):
  reports waiting to be sent, and the lists the report form needs (the
  hospital's departments and categories, and who is signed in).
- The app asks for the face, fingerprint or phone code when it opens and
  after a minute away, where the phone has one. The lock covers everything,
  open sheets included.
- Records are hidden from the app switcher and, on Android, from
  screenshots.
- Photos are made again as JPEGs of at most 1600 px, which removes where
  and on what phone they were taken. They are not saved to the gallery,
  and the copies the picker makes are deleted. Evidence is shown from
  memory, never from the phone's image cache.
- Speech is turned into text on the phone itself. Where the phone cannot,
  the microphone button says so: nothing said is sent to a speech service.

## Without a connection

A report can be written with no signal. It waits, encrypted, under the
account that wrote it, and is sent once when the connection is back
(`submissionId`, incident-reporting.md), after the server has said that the
same person is signed in. One the server refuses is given
back to its writer to correct. A session that ends keeps it; signing out
deletes that person's, after a warning, and never a colleague's. An anonymous report is never kept: its
follow-up code is shown once, so it is sent only while the person looks.
Everything else needs the connection and says so.

## The preview

`pnpm --filter mobile preview` exports the app for a browser on an invented
hospital held in memory (`src/demo/`), for showing the design. The app that
is built for phones does not contain it.

## Which server

`EXPO_PUBLIC_API_URL`, set when the app is built. A build for people stops
without it (`metro.config.js`), and the preview cannot be built for a
phone. In development the app speaks to the API on the same computer.

## Building for Android on a PC

Needs Node 22, pnpm, JDK 17 and the Android SDK (Android Studio brings the
last two). On Windows keep the clone's path short, like `D:\tl`: native
builds fail on paths over 260 characters. To keep downloads off C:, set
`GRADLE_USER_HOME`, `ANDROID_HOME` and pnpm's store to folders on D:.

```
pnpm install
cd apps/mobile
npx expo prebuild --platform android
cd android
set EXPO_PUBLIC_API_URL=https://<the server>/api/v1
gradlew assembleRelease
```

The file is `android/app/build/outputs/apk/release/app-release.apk`.
`android/` and `ios/` are made from `app.json` and are not committed. That
build is signed with Android's debug key: right for trying it on a phone,
not for a store. A store build needs an upload key, kept outside the
repository.

## Not there yet

- Push notifications: they need a Firebase project (Android) and an Apple
  developer account (iOS), and a table of devices on the server.
- iOS builds: they need a Mac or a build service, and the Apple account.
- `me.clinova.trustline` is the app's identity on both systems. It can be
  changed until the app is first put in a store, and never after.
