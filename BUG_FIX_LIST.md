# Bug / Fix List — Tessa (LOCAL ONLY, not pushed)

Bugs Bismark flags from his own testing. Muse fixes, verifies on the
served page, and marks them FIXED here with the version.

## Fixed

### BUG-001 — Time Clock review shows punches in the viewer's time zone, not the shift's
- Found: Dec 1, 2026, 8:02 PM (Bismark, screenshot of the Tower on his phone)
- Panel: Command Tower → "⏰ Time Clock — To Review"
- What he sees: Paul's Dec 1 punch reads IN 11:30 AM / OUT 7:30 PM — Eastern,
  Bismark's zone. Paul's shift is Pacific (355 Parkside Dr, San Fernando).
- What it must show: the SHIFT's time zone (Master Hours col S) — IN 8:30 AM /
  OUT 4:30 PM Pacific with the zone abbreviation (PST/CST/etc.).
- **Display-rule correction (Bismark, Dec 1, 8:04 PM): NO Eastern equivalent
  in parentheses — not here, not anywhere in the Tower.** Boss views show
  shift-local time + the zone abbreviation only. This replaces the earlier
  "local (Eastern in parentheses)" style everywhere it appears (Time Clock
  review, TZHelp boss ranges in the Tower, Who We Owe). Staff never see
  zones at all (unchanged).
- Status: **FIXED in v0.50.1** (commit 45c3a19c, Dec 1, 2026, served-verified).
  Paul now reads IN 8:30 AM PST / OUT 4:30 PM PST. The Eastern parenthetical
  was also stripped from TZHelp boss ranges Tower-wide (incl. Who We Owe).

### BUG-002 — Time Clock review date cell dumps the raw GMT string
- Found: Dec 1, 2026, 8:02 PM (same screenshot)
- What he sees: "Tue Dec 01 2026 03:00:00 GMT-0500 (Eastern Standard Time)"
- What it must show: a clean date only — "Tue, Dec 1, 2026". No GMT, no zone
  string in the date cell.
- Status: **FIXED in v0.50.1** (commit 45c3a19c, Dec 1, 2026, served-verified).
  Date now renders "Tue, Dec 1, 2026". The same clean-date fix was applied to
  the two expense lists in tower.js, which printed the same raw string.

## BUG-003 — Paul's Dec 1 row: missing Total formulas + no yellow on clock approval
- **Reported:** Dec 1, 2026, 8:37 PM by Bismark (screenshot): row 533 Total (L) and Daily Total (O) blank; row still green after he approved the clock punch.
- **Root cause (math):** the row was missing its L/O formulas (=K*J, =L+M) — rows entered outside the Tower form's save path don't get formula replication. Lisa's rows had theirs; Paul's didn't.
- **Fix applied Dec 1, 8:37 PM (direct sheet writes, verified by read-back):** L533 =K533*J533 → $240.00; O533 =L533+M533 → $240.00; row A533:R533 painted owed yellow #fff2cc.
- **Yellow on approval:** the endpoint's reviewClock DOES contain the paint step (setBackground(YELLOW) after posting hours); whether it fired on this approval couldn't be confirmed after the manual paint. Next clock approval is the live check — if it doesn't flip, trace reviewClock live.
- **Status:** FIXED for Paul's row; monitor next approval.

## BUG-004 — FIXED Dec 1, 9:09 PM (v0.52.1 + endpoint V26): stale Firebase account (created Apr 21, 2025) deleted from the console; onboardStaffRow_ now verifies EMAIL_EXISTS via signInWithPassword and fails with "account-exists" before sending anything; Tower shows the plain-language message. Test 2 records erased; ready for test 3.

BUG-004 — Onboarding emailed a password that was never the account's (test 2, Dec 1, 8:46 PM)
- **Reported:** Bismark ran test 2 (Juan pepe / bismark.navas28@gmail.com) and could not sign in with the emailed temp password — "No match for that email and password."
- **Diagnosis (verified Dec 1, 8:52 PM):** the new flow DID run (Staff Logins row 59 created, packet logged 8:44 PM, Onboarded stamped). But signing in via the Identity Toolkit with the sheet's own temp password returned INVALID_LOGIN_CREDENTIALS. Root cause: a Firebase account for bismark.navas28@gmail.com ALREADY EXISTED with a different (older) password; onboardStaffRow_ tolerates EMAIL_EXISTS and still emailed the brand-new temp password, which was never that account's password.
- **Fix (v0.52.1, building Dec 1):** on EMAIL_EXISTS, the endpoint now verifies by signing in with the sheet password — match: proceed; no match: stop with error "account-exists", NO packet row, NO email, NO stamp; the Tower shows a plain explanation. Also in v0.52.1: the "🔒 Staff only…" authGate boxes removed from tower/index.html, owed.html, trackers.html, preview.html (Bismark: nobody should see them — they name the Tower).
- **Cleanup (done Dec 1, 8:49 PM, verified):** test-2 Staff Logins row + Packets row deleted (Packets header-only again). The stale Firebase account is being deleted in the console so test 3 starts truly clean. Endpoint V26 deploy follows the code fix.
- **Status:** FIX IN FLIGHT.

## BUG-005 — Document-reply intake: second reply skipped + duplicate filing (found in Test 3, Dec 1, 2026)
Verified against live Gmail + sheets. Reply #1 (9:33 PM, at-a-glance.pdf, from the roster Gmail) filed 9:36 PM and was rejected by Bismark in the Tower — rejection correctly sends NO notification (by design; he follows up directly). Replies #2/#3 (9:36/9:37 PM, the four real forms, correctly named "Bismark Navas W-9.pdf" etc.) NEVER filed. Two causes:
(a) Sender-only matching: replies #2/#3 came from bismark@traveleventstaffing.com, not the roster address bismark.navas28@gmail.com → staffRecordFor_/packetRecordFor_ missed → silently skipped.
(b) No per-message dedupe: the same at-a-glance.pdf was filed TWICE (Staff Documents rows at 9:36 and 9:41 PM) — the thread-level TessaFiled label + search exclusion raced.
Fix (v0.53.0, in build): "Intake Seen" message-ID registry (60-day prune); search drops the label gate; staffer identified thread-wide (any sender match OR the packet starter's To); thread-starter packet sends skipped (they carry the blank masters); every other message in the thread files under that staffer.
Test 3 scrub (Dec 1, ~9:50 PM): Staff Logins test row, Packets row, both Staff Documents rows deleted; both filed PDFs + the "Pepe, Juan" Drive folder trashed; Firebase test account (created Dec 1) deleted + verified; packet email thread deletion ordered (Gmail API lacks trash scope — done via Gmail web).

## BUG-008 — Portal "Turn on notifications" button not visible (reported Dec 1, 11:18 PM, test 5)
- Bismark, signed in as Juan Pepe in the portal: "there was no turn on notifications."
- Code read (portal.js renderPushBox): the 🔔 button renders ONLY when the browser has PushManager, permission is not denied, and NO push subscription exists yet on that browser. Subscriptions are per-browser, not per-account: on Bismark's own laptop his existing subscription makes the box show "✓ Notifications are on for this device" (or the denied-note); on an iPhone browser tab PushManager does not exist at all (Apple) — the box shows the "Add to Home Screen" instruction instead of a button.
- Status: FIXED in v0.56.0 (commit f9e4adb9, Dec 1, 11:20 PM; verified on the served portal.js?v=224). Root causes addressed: (1) renderPushBox states were faint gray text — on an iPhone browser tab the install note was easy to miss entirely; every state is now a bordered gold card with plain steps, and the box moved to the TOP of the portal (out of the Messages panel). (2) messaging.js currentPush/enablePush waited on navigator.serviceWorker.ready, which can hang forever if registration failed, leaving the box blank — now a bounded 4s race with getRegistration/register fallbacks. Still to confirm in T6: the 🔔 button tap-through on an installed phone app. Native-app (Capacitor) push registration remains part of the app build (needs Apple Developer/APNs).

## BUG-007 — Document-reply intake silently dead in trigger runs (found Dec 1, test 5)
- Symptom: a staffer's reply to the packet email (correct thread, 4 PDFs) never filed; Staff Documents stayed empty; no "Intake Seen" tab existed.
- Root cause: checkDocumentReplies_ opened with Session.getEffectiveUser(), which throws in time-driven trigger runs (project lacks the userinfo.email OAuth scope); the caller's try/catch swallowed it, so runs showed "Completed" at 0% errors while the intake died on its first line. Proven from the Apps Script execution log (10:40:59 / 10:45:59 / 10:50:59 PM runs).
- Fix (v0.55.0, commit 815a94d9): owner is the OWNER_EMAIL_ constant; Session.getEffectiveUser is never called in trigger-run code. Same build: "Documents received" acknowledgment email to the staffer, and a dedicated 1-minute intake trigger (runIntakeNow_ / createIntakeTrigger).
- Status: FIXED + VERIFIED — endpoint Version 29 deployed Dec 1, 11:26 PM; the 1-minute trigger fired runIntakeNow_ at 11:24:26 PM and 11:25:26 PM, both Completed with no error; the "Intake Seen" tab now exists (created by the fixed intake) and Staff Documents/Drive verified clean after the test-5 scrub.

## T6 findings (Dec 1, 11:33–11:41 PM) — BUG-009…013, fixes in v0.57.0 / endpoint V30
- BUG-009: Forced password reset never appears. ROOT CAUSE FOUND (Dec 2, 12:08 AM, during the V30 deploy's drift check): the LIVE staffRecordFor_ returned mustReset as a BOOLEAN (`String(vals[i][5] || "") === "Yes"`) while myshifts tests `String(rec.mustReset || "").toLowerCase() === "yes"` — "true" never equals "yes", so the reset could never fire. (Proven earlier by a REST sign-in as the test staffer: myshifts returned mustReset:false with col F = "Yes".) FIXED in endpoint V31: staffRecordFor_ returns the raw string, matching the repo file. Lesson: diff-only deploys let the live file drift from the repo — verify live function bodies for any path that misbehaves.
- BUG-010: Offer accept wrote NO Master Hours row. ROOT CAUSE PROVEN (Dec 1, 11:47 PM): replaying Juan's exact accept call returned {"error":"unauthorized","detail":"not an admin account"} — V28 placed offerShift AFTER doPost's admin gate, so no staffer accept could ever write. FIXED in endpoint V30 (action moved to the staff section; server-side acceptance SMS added; portal now surfaces failures in amber instead of hiding them). The Tower-side backstop is unnecessary once the endpoint accepts staff calls — dropped.
  T7 UPDATE (Dec 2, 12:19 AM): accept STILL wrote no row under V30/V31, and the portal warning carried NO reason. Forensics: the live offerShift block was read verbatim from the editor — perfect, correctly placed before the gate. T7's response doc was written 12:19:38 with NO shiftId; the endpoint log shows NO doPost at/after the tap (the 12:19:25 doPost was passwordResetDone) — the call never left the portal page in the Gmail webview session. ENDPOINT PROVEN GOOD (Dec 2, 12:35 AM): a REST replay as T8's Otto Tester returned {"ok":true,"shiftId":"TES-OFFER-OTTO-T8-DIAG-bismark-navas28","row":536} and the row landed in Master Hours. Failure isolated to the portal tap path. HARDENED in v0.58.0: payload from a render-time map (no live MY_OFFERS lookup), visible reason on every failure path, shiftError recorded on the response doc, one automatic retry.
- BUG-014: Offer shifts computed 0 hours when the offer's times had no colon ("10am"/"3pm" — the Tower composer stores the boss's raw text). parseTimeMins_ required H:MM. Proven on T8's diagnostic row 536 (10:00 AM – 3:00 PM written, Hours 0). FIXED in endpoint V32: minutes optional in parseTimeMins_.
- BUG-011: No welcome message in a new staffer's portal inbox (packet email exists; inbox was empty). Fix: Tower packet send also posts a welcome inbox message.
- BUG-012: Job Offers person picker — datalist does nothing on iOS and options show emails. Fix: custom name-only filter picker (no emails anywhere).
- BUG-013: Notifications card needs to be a CLICK (Bismark: "we are now building for an app"). Fix: capture beforeinstallprompt → real Install button (Android/Chrome); iOS keeps steps (Apple allows no programmatic install) until the native app, where registration is one tap.
- New requirements from T6: (a) Twilio TEXT to Bismark's mobile on offer acceptance, WITH the staffer's name; (b) red Emergency button also sends Bismark a TEXT (email already works). Boss number via Script Property BOSS_SMS_NUMBER (never in the public repo).

## BUG-010 — FINAL ROOT CAUSE (Dec 2, 2026, proven by T8's recorded shiftError)
The T8 tap ran portal v0.58.0, whose instrumentation recorded shiftError
"the schedule service didn't load" on the response doc (tap 9:38:26 AM;
the only endpoint call that minute was the 9:38:11 AM password reset).
Reading sync.js showed the true cause: TowerSync is declared
`const TowerSync = {...}` — a lexical global that is NOT a window
property. Every guard written `window.TowerSync && ...` is therefore
false in every browser, forever, while bare `TowerSync.x` calls work
(which is why shifts, clock, expenses, reset and alerts all worked and
only the guarded paths died). The reload/caching/webview theories were
wrong; the guard was the bug since v0.51. Fixed in v0.59.0 by testing
`typeof TowerSync === "undefined"` instead of `window.TowerSync`.

## BUG-015 — same window.TowerSync landmine in two more places (Dec 2, 2026)
Found by grepping for the BUG-010 pattern after the root cause landed:
(1) tower/messaging.js — the email leg for staff WITHOUT the app was
guarded by `window.TowerSync && TowerSync.sendMail`, so it never ran:
app-less staff were silently never emailed from the composer path.
(2) tower/tower.js setupBossCal_ — the boss calendar connect panel
returned early on every load (dead feature, never noticed).
Both fixed in v0.59.0 with the same typeof guard.

## BUG-016 — Portal showed the previous staffer's page after an account switch (Dec 2, 2026)
Bismark signed in as Lisa Evreinoff Linker in a tab where Paul Roberts'
portal page had already loaded: the header updated to Lisa's email,
but the body kept Paul's shifts, owed total, and name heading. Root
cause: portal.js `towerOnAuth` only called `loadMine()` when
`!loaded`, so an account switch after a successful load never
re-fetched — while auth.js re-rendered the header with the new user.
The endpoint was verified innocent: verify_ does a real
accounts:lookup and myshifts filters by the token's own Staff Logins
record. Fix (v0.62.1): portal.js tracks `loadedFor` (the email whose
data is on screen); when a different staffer signs in, the page
reloads itself, so nobody ever sees another staffer's page.
