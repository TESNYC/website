# Hands-On Test List — everything built that Bismark has NOT yet tested himself

Created Dec 1, 2026 at Bismark's direction: today was a day of coding and he
has not sat at the laptop and tested the build (pop-ups, dragging panels,
the portal on a phone, the forms). Muse checks items off as he reports
results in the dev chat. The hourly board carries the unchecked items.

## Command Tower (laptop) — https://tesnyc.github.io/website/tower/

- [x] ~~**Approve Paul's clock punch** — Time Clock — To Review (live item: Dec 1, 8:30–4:30, 8 hrs, Pending) — DONE Dec 1, 8:34 PM, verified: punch Approved, 8 hrs posted, $240 owed~~
- [x] ~~Drag panels into your own order (Edit layout), reload the page, confirm the order sticks; try Reset layout (two-tap)~~ — confirmed by Bismark Dec 3 (drag + resize both work after the grid fix)
- [x] ~~Double-size boxes (Dec 3): Job Weather, Create/Edit Shift, Time Clock, Job Offers sit twice as wide as the other boxes~~ — confirmed by Bismark Dec 3
- [x] ~~**Working indicator (v0.52.0)** — tap anything that loads or saves: the seal spins in a "Working…" pill at the top until it lands — DONE Dec 2, Bismark confirmed: spinning wheel with "Working" displayed~~
- [x] ~~**Pop-up windows close (v0.63.5)** — click a card to open its panel in a pop-up, then close it (X, Done, Esc, click outside) — DONE Dec 3, Bismark confirmed at his laptop: "the pop up windows close" (X centering polished same day, css v=179)~~
- [ ] Create/Edit Shift form: City dropdown, time-zone picker, job address (pin lands in the right city), "Already worked — we owe them" checkbox, leave times blank (TBD)
- [x] ~~Who's Working: Next 5 Days view vs Single Day toggle — DONE Dec 2, Bismark confirmed: 5 day and one day forecast is there~~

- [x] ~~**Cancel Shift (v0.62.0)** — Tower Edit form, red two-tap Cancel: staffer notified, row erased from Master Hours, gone from staffer's portal and Tower panels — DONE Dec 2, 1:05 PM: Bismark cancelled Lisa's Fri Dec 5 Fluegge shift himself; verified from the back end — row TES-1796165901017 gone (sheet ends at row 534, Dec 4 Briese intact), zero Fluegge rows remain~~
- [x] ~~Who We Owe pop-up (tap the Payroll Owed card — opens in the Tower, no separate page): per-person sections, "Pay at Wells Fargo" button, Mark paid (two-tap) — confirmed Dec 3: pop-up works, pay link goes to the bank, Mark paid two-tap works~~
- [x] ~~View As: pick a staffer — pop-up preview on the laptop, inline on the phone — DONE Dec 3, Bismark confirmed: "The view as pop up works"~~
- [x] ~~Job Weather panel loads your city's forecast — DONE Dec 1, Bismark confirmed: weather was updated (National Weather Service source)~~
- [ ] Messages: send to one person / one zone / one event's crew; open a sent message and check seen-by
- [ ] Shift-change alert: edit a shift's time or address, confirm the staffer's inbox shows the Was / Now message
- [ ] Event Chats: create a chat from the picker, post in it (Enter sends); Office Messages: open a DM and reply
- [ ] Job Offers: flag core staff first (Staff Logins col L = Yes), then create an offer, watch the counts, Blast to everyone else, Assign, Close
- [ ] Job Offers — per-person pay (v0.66.0): no Rate field on the offer; blast a position (e.g. Tour Guide) to two staff with different Rates-tab figures and confirm each offer shows THEIR pay and each accepted shift posts at their rate
- [ ] Airport Pickups: "Send pickup lists" (Scenario B is staged and ready)
- [x] ~~Onboarding Packets: send a packet from the Tower; the approval queue + doc-type picker — DONE Dec 3, Bismark confirmed and marked off~~
- [ ] Vendor Pay: add a vendor, Mark paid (two-tap). Invoices Due: Mark paid clears the row
- [x] ~~Money Trackers page — DONE Dec 3, Bismark confirmed it works. Same day: he marked the wrong invoice paid (Bschool INV231 instead of the A&K invoices) — Muse restored INV231 to the due list and marked INV229 paid; mark-paid is now undoable (endpoint V40)~~

## Staff Portal — the Juan Pepe setup run (Bismark's step-by-step, set Dec 1, 11:26 PM) — https://tesnyc.github.io/website/portal/

**How this run works (Bismark's protocol):** he walks this section top to bottom as Juan Pepe, reports what works, and stops at the first thing he can't continue past. Every milestone he passes gets crossed off here (~~struck~~, stays visible) — no matter which staff portal/account he used to pass it. A stop = Muse fixes the blocker before he continues.

- [x] ~~Sign in — Enter key submits; the device stays signed in~~ ✓ T6 (Dec 1) — signed in as Juan on iPhone; the forced password reset did NOT appear (BUG-009, fixing)
- [x] ~~Forced password reset — set your own password on first sign-in~~ ✓ T7 (Dec 2, 12:13 AM) — reset screen appeared and completed (Staff Logins Must Reset flipped to "No"); BUG-009 fix (endpoint V31) verified in a real run
- [x] Install the web app: Add to Home Screen, open it from the icon — **part of Scenario A** (moved Dec 1, Bismark) — confirmed Dec 3, 10:02 PM (Bismark: installed, on home screen, taps open)
- [ ] Turn on notifications, then receive a real push banner — **part of Scenario A**, step 7 (moved from Scenario C step 0, Dec 1, Bismark)
- [ ] My Shifts: tap a job address (opens Maps directions); "Add to Calendar" on a shift; the Your Calendar subscribe link (iPhone / Google)
- [ ] Clock In / Out card on a real shift
- [ ] Submit an expense with a receipt photo (Scenario C)
- [x] ~~Messages inbox: unread badge; tapping a message opens it and marks it read~~ ✓ T6 (Dec 1) — the job-offer message was in Juan's Messages (screenshot)
- [x] ~~Message the Office: send a message; the red Emergency button (emails Bismark instantly)~~ ✓ T6 (Dec 1) — red-button email received; Bismark also wants a TEXT (adding in V30)
- [ ] Event Chats: open your event's chat and post
- [ ] My Pickups cards + status buttons, incl. double-tap POB (Scenario B)
- [x] ~~Job Offers: Accept / Decline a test offer~~ ✓ T6 (Dec 1) — Juan accepted Pollo loco, portal recorded it; the shift write + boss alert failed downstream (BUG-010, fixing)
- [x] ~~My Documents: the list and statuses (returns go by email reply now — no upload box)~~ ✓ T6 (Dec 1) — Juan's email reply filed all 4 forms in about a minute (1-minute intake; Bismark: "the load of the documents to command tower was faster") and he approved them in the Tower — ✓✓ passed AGAIN in T7 (Dec 2): 4 forms filed + approved

## Public website (clone — phone AND laptop)

- [ ] Homepage: full scroll, header, the videos play — https://tesnyc.github.io/website/
- [ ] Services (tabs switch), About, Events (cards + photo overlays), Gallery, Testimonials
- [ ] Careers: submit a test application with a file attached → it should land in your inbox AND the resumes folder — **part of Scenario A**: the website → onboarding front door, run to catch bugs along the path (Dec 1, Bismark)
- [ ] Contact form (the modal on any page): submit a test inquiry → lands in your inbox
- [ ] Footer: Privacy and Terms open the real pages; Contact opens the form
- [ ] Staff Login (in the More menu) → lands on the portal
- [ ] Coordination live board: https://tesnyc.github.io/website/tower/board.html (Scenario B uses it)

## App

- [x] ~~TestFlight build 37 uploaded + processed (VALID, "Ready to Test"); internal testing group set up with Bismark on it~~ ✓ Dec 3 — Option C manual-signing pipeline; spare API key revoked after
- [x] ~~Thursday launch decision~~ ✓ Dec 3 — Bismark: "we launched the apps today" (TestFlight build 37 live; Play internal track live since Dec 2)
- [ ] Install "TES - Travel Event Staffing" build 37 in TestFlight and try it — ahead of the Dec 7 staff beta
- [ ] Android: install Tessa from the Play internal-testing track on the Google phone and try it

## T10 — final Scenario A run (v0.60.0, Dec 2)
- [ ] New welcome message in the test staffer's Messages (new copy, no emoji title)
- [ ] Puerto Rico is gone: shift-form City, offer City, onboarding zone dropdowns
- [ ] Job offer email shows shift hours + total pay + the How-it-works block
- [ ] Emergency button asks WHICH shift (picker) before it sends; the alert names that shift
- [ ] Tower → Shift Cancels: the cancel lands there; Re-offer loads the composer; Dismiss closes it
