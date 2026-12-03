# F2 — Trips Board + No-Show Close-Out: implementation & deploy plan

Status: **implemented locally, NOT deployed.** Nothing pushed, live Apps
Script untouched. Built Dec 2, 2026 per `FLIGHT_TRACKING_DESIGN.md`.
The system NEVER declares a no-show by itself — the only path is
Bismark's trigger on the board, after client approval.

## Machinery map (what already existed)

Endpoint (`apps-script/Code.gs`, line numbers at read time; the F2
dispatch inserts shift later lines by a few):

| Piece | Location |
|---|---|
| Coordination accessors `coordSheet_()` / `readCoordRows_()` (rows carry sheet row numbers) / `readCoordination_()` / `coordHeaders_()` | L1144 / L1149 / L1169 / L1176 |
| Public live-page read `boardView_()` + `TRIP_TERMINAL` (pob/no-show/cancelled/declined prefix test) | L1184–1195 |
| Chat-POB scrub `coordScrub_` → stamps `POB <time>`, queues client text | L1197 |
| **F1** `botFlight_` (BOT_KEY-gated): stamps `Landed` only into empty/own cells, greeter email leg, boss SMS leg, appends to **Flight Log** tab (When \| Flight \| Row \| Note \| Client message (HELD)) | L1256 |
| `staffEmailByName_` ("First Last" → Staff Logins email) | L1309 |
| `sendBossSms_` | L1382 |
| Admin gate, doGet: `if (!isAdmin_(email)) return …` — admin GET actions live after it (`tripNotifyList` L1851 is the sibling pattern) | L1818 |
| Staff read `mytrips` (caller's Coordination rows, terminal included) | L1775 |
| Staff write `tripStatus` (doPost): approved staffer must be the row's greeter/driver; stamps `"<Status> <time>"` in col G; POB also queues the client text. Vocabulary: Accepted, Declined, Arrived, Landed, With client, POB, No-show, Cancelled | L2243 |
| Admin gate, doPost | L2316 |
| `markTripsNotified` (admin, extra `ADMIN_EMAILS` re-check): stamps col H `"<Greeter> · <yyyy-MM-dd HH:mm>"` | L2416 |
| Auth primitives: `ADMIN_EMAILS` L67, `isAdmin_` L108, `staffRecordFor_` L227 | — |

Client side:

| Piece | Location |
|---|---|
| `TowerSync` (tower/sync.js, shared by Tower + portal): `_get`/`_post` carry the Firebase token under key `token`; trip helpers `loadMyTrips` / `tripStatus` / `loadTripNotifyList` / `markTripsNotified` | L270–279 |
| `TessaMsg.send` (tower/messaging.js): Firestore inbox doc + push for app staff, endpoint `sendMail` leg for the rest — THE greeter-notification machinery | L55–99 |
| Tower Airport Pickups panel: `loadPickups` / `sendPickupLists` group rows per greeter, `staffDirectory()` (tower.js L973) resolves name → {email, name}, one `TessaMsg.send` per greeter, then `markTripsNotified` | tower.js L1789–1847 |
| Portal trip cards (portal/portal.js): `tripStage()` prefix-matches the status; two-tap confirm for POB/No-show/Cancelled (3 s arm); terminal stages render as a closed line | L876–983 |
| Tower panel system: `.panel` divs in tower/index.html + `PANEL_SUMS_` summaries + load-on-auth flags in tower.js | index.html; tower.js L48–57, L1906+ |

F1 watcher state (`landedAt`, `intl`, no-show flags) lives on Muse's
side (cron state.json) — the endpoint cannot read it. The shared
surface is the **Flight Log tab**, which is why the board derives
landed time and the window flag from there.

## Design decisions

1. **Driver Notified timestamp home: the Status column text +
   Flight Log.** Every state in this flow already lives in col G as
   `"<Status> <time>"` ("POB 5:56 PM"), and the design doc asks for
   the full timeline (landed / alert / trigger / driver-notified) —
   the Flight Log tab is that audit. Col H was rejected: it is the
   pickup-list "Notified" stamp (`markTripsNotified`) with its own
   meaning ("this greeter's list went out"); overloading it would
   corrupt the Pickups panel's sent/unsent logic. No new column.
2. **Status vocabulary for the close-out:** trigger stamps
   `No-show confirmed <time>`; the greeter's tap stamps
   `No-show · Driver notified <time>`. Both prefix-match "no-show",
   so the public board (`boardView_`), the portal's terminal test,
   and the Tower board all treat them as no-show family, while the
   exact prefix `No-show confirmed` distinguishes "waiting on the
   greeter" from "closed". A greeter's own direct No-show tap
   (`No-show <time>`, already possible today) never matches
   `No-show confirmed`, so it never grows a Driver Notified button.
3. **Greeter notification = TessaMsg from the Tower** (inbox + push,
   email leg for no-app staff), sent by the board right after the
   endpoint stamps — the exact split `sendPickupLists` uses, because
   Apps Script cannot write the Firestore inbox. Title: "No-show
   confirmed — notify your driver". A greeter with no staff account
   is named in the board's status line, never silently skipped.
4. **Board read = one new admin GET action** (`tripsBoard`) rather
   than reusing `tripNotifyList` (wrong shape: no status/timeline)
   or `coordination` (no row numbers — the trigger addresses rows by
   number). It returns every Coordination row; the UI shows today's
   rows plus any older row still in a live state, pending decisions
   (Landed/Arrived) sorted first.
5. **Clock display is honest about its source:** landed time comes
   from the Flight Log's Landed entry (epoch ms + display text);
   minutes-since-landed is computed in the browser. The 50-min /
   1:45 window depends on domestic vs international, which only the
   watcher knows — the board flags "no-show window alert sent" when
   the watcher logged its window note, and never gates the trigger
   on a clock. The trigger is Bismark's call after client approval.
6. **Guards mirror the house rules:** `noShowTrigger_` refuses any
   trip whose status base isn't Landed/Arrived (a human progress or
   terminal status always wins — botFlight_'s rule);
   `driverNotified_` mirrors `tripStatus`'s gate and additionally
   requires the caller to be the row's **greeter** (not the driver —
   notifying the driver is the greeter's step) and the row to be in
   `No-show confirmed`.

## What was implemented (local only)

**apps-script/Code.gs** — delimited section at end of file
(L2865–3013): `flightLogSheet_()` L2886, `flightLogAppend_()` L2896,
`flightLogByRow_()` L2901, `tripStatusBase_()` L2932, `tripsBoard_()`
L2942, `noShowTrigger_()` L2958, `driverNotified_()` L2983. Plus
three 3–11-line dispatch branches (the codebase's if-chain style):
doGet `tripsBoard` at L1864 (behind the admin gate), doPost
`driverNotified` at L2282 (staff region, beside `tripStatus`), doPost
`noShowTrigger` at L2450 (admin region, with the `ADMIN_EMAILS`
re-check). Helpers reused, all pre-existing: `coordSheet_` L1144,
`readCoordRows_` L1149, `coordHeaders_` L1176, `staffRecordFor_`
L227, `ADMIN_EMAILS` L67, `json_`.

**tower/sync.js** — `loadTripsBoard()`, `noShowTrigger(row, time)`,
`driverNotified(row, time)` beside the other trip helpers.

**tower/index.html** — new `#p-trips` panel after `#p-pickups`
(heading 🛬 Trips Board, `#tripsList`, `#tbStatus`, `#tbRefresh`).
Stamps bumped: sync.js?v=232→**233**, tower.js?v=243→**244**.

**tower/tower.js** — Trips Board section after the Pickups block:
`loadTripsBoard` / `renderTripsBoard` / `pullNoShowTrigger`
(two-tap arm, endpoint stamp, then the TessaMsg notify via
`staffDirectory()`), load-on-auth flag `tbLoaded` beside `puLoaded`,
and a `PANEL_SUMS_` entry for `p-trips` (large card, the default).

**portal/portal.js** — in `renderTrips`, a terminal card whose
status starts with `No-show confirmed` renders a two-tap
**Driver Notified** button; `doTripStatus` routes it to
`TowerSync.driverNotified` and posts "Driver notified" to the event
chat like every other tap. Stamps bumped in portal/index.html:
sync.js?v=232→**233**, portal.js?v=231→**232**.

Sanity checks run: `node --check` passes on Code.gs (via a .js
copy), tower.js, sync.js, portal.js; `tripStatusBase_` unit-tested
in node (9/9 prefix cases, incl. both new stamps); the
awaiting-vs-closed prefix test verified both ways.

## Deploy steps (later — do not run from this plan alone)

1. **Endpoint (editor Find/Replace, compare-diff method):**
   - Insert the doGet branch anchored on `    if (p.action === "layout") {`
     (unique) — the `tripsBoard` branch goes immediately before it.
   - Insert the doPost `driverNotified` branch anchored on
     `    if (body.action === "offerShift") {` (unique) — branch before it.
   - Insert the doPost `noShowTrigger` branch anchored on
     `    if (body.action === "sendPacket") {` (unique) — branch before it.
   - Append the whole F2 section (from
     `/* ---------- F2 Trips board + no-show close-out (Dec 2 2026) ----------`
     to end of file) at the end of the live Code.gs.
   - Read the inserted blocks back verbatim (the live file has known
     drift — a duplicate unreachable coordScrub block the local copy
     lacks; none of the F2 anchors are near it). Save, deploy a new
     version (V37 if V36 is current), URL unchanged.
2. **GitHub push (text-only, via the paths-file route):**
   `apps-script/Code.gs` (kept in sync), `tower/sync.js`,
   `tower/index.html`, `tower/tower.js`, `portal/portal.js`,
   `portal/index.html`, plus this plan + a UI_BUILD_REPORT.md entry.
   Verify the served pages carry sync.js?v=233 / tower.js?v=244 /
   portal.js?v=232 before testing.

## Test procedure — Scenario B TEST rows (Coordination rows 8–9)

Staged rows: row 8 = TEST - POB Scenario / Test Passenger One /
AA100 / Test Driver / **Paul Roberts**; row 9 = same event /
Test Passenger Two / UA200 / Paul Roberts. The F1 watcher treats
TEST rows as dry-run (it will not stamp or message), so the test
drives the statuses by hand — which is exactly the F2 surface.

1. **Set up:** in the Coordination sheet, set row 8 Status to
   `Landed` (as if F1/a tap had stamped it). Reload the Tower →
   Trips Board shows Test Passenger One as a pending decision with
   the red "No-show — client approved" button. (Row 9, status
   blank, shows as a normal open trip with no button.)
2. **Trigger:** two-tap the button. Verify: sheet row 8 Status =
   `No-show confirmed <time>`; a Flight Log row appears
   ("No-show trigger pulled by Bismark (client-approved)…"); Paul
   gets the TessaMsg "No-show confirmed — notify your driver"
   (portal inbox + push, or email if no app); the board now shows
   the trip as ⏳ waiting on Paul, with the timeline (trigger entry)
   under the card. Guard check: the button is gone — a second
   trigger is impossible, and the endpoint would refuse the state.
3. **Close-out:** as Paul in the portal, his trip card shows the
   closed-style line WITH a **Driver Notified** button. Two-tap it.
   Verify: sheet Status = `No-show · Driver notified <time>`; a
   second Flight Log row appears ("Driver notified by Paul
   Roberts — trip closed (no-show)"); the portal card renders as a
   plain closed line (no button); the Tower board shows the trip
   closed with both timeline entries; the event chat (if Paul is in
   it) carries the "Driver notified" post.
4. **Negative checks:** calling the trigger on row 9 (blank status)
   must error "isn't in a no-show state"; a Driver Notified call by
   anyone who isn't Paul (or Bismark) must refuse.
5. **Scrub (delete-everything rule, inputs only):** clear Status on
   rows 8–9 back to blank; delete the two Flight Log rows the test
   added; delete the TessaMsg inbox/sent docs for the test message
   (Firestore `inbox` + `sent`); delete the test email if the email
   leg fired; the TEST rows themselves stay staged for Scenario B.

## Open questions

1. **Watcher log wording:** the board's "no-show window alert sent"
   flag matches Flight Log notes containing "no show window" /
   "nearing no show". If F1's watcher uses different wording when it
   fires that alert, the flag silently never shows (the trigger is
   unaffected). Worth aligning the watcher's log text at the next
   F1 touch — or having the watcher pass an explicit marker.
2. **Board scope:** the board renders today's rows + still-live
   older rows from the one "New York City" tab — the same
   single-tab scope every Coordination feature has today. A second
   city tab would need `coordSheet_` to grow a tab parameter; not
   built.
3. **No client message on a no-show** is generated or sent — the
   design has Bismark message the client himself, and client flight
   texts remain under the Twilio hold. Flagging in case he wants a
   HELD client no-show text in the Flight Log like F1's delay texts.
