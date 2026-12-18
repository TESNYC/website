# Scenario Runs — dry-run scripts (LOCAL ONLY, not pushed)

Prepared Dec 1, 2026 at Bismark's request: run scenarios on (A) onboarding and
(B) client contact when POB is triggered, tied to the Coordination sheet.

---

## Scenario B — POB + client contact (Coordination sheet)

STAGED Dec 1, 2026 (already in the Coordination spreadsheet):
- Tab "New York City", rows 8–9:
  - TEST - POB Scenario | Dec 2, 2026 5:56 PM | Test Passenger One | AA100 | Test Driver | Paul Roberts
  - TEST - POB Scenario | Dec 2, 2026 6:05 PM | Test Passenger Two | UA200 | Test Driver | Paul Roberts
- Tab "Client Contacts": TEST - POB Scenario | TEST Client (our Twilio number) | +15512506668
  (the "client" is our own Twilio number — a text to it lands back on our own
  account, so the loop is closed and no real client is ever texted in a test.)

Run:
1. Tower → "✈️ Airport Pickups" → **Send pickup lists** (Bismark).
   Expect: Paul gets ONE notification listing both trips; sheet col H
   "Notified" stamps for Paul on both rows.
2. Portal as Paul → "🚗 My Pickups": two cards.
   Card 1: Accept → Arrived → Landed → With client.
   Expect after each tap: sheet col G Status updates ("Accepted", "Arrived
   <time>", ...); the live board (tower/board.html?e=TEST - POB Scenario)
   shows the trip with a gold status chip.
3. Card 1: **POB** — double-tap to confirm.
   Expect: Status "POB <time>"; the trip disappears from the live board; a
   row appears in the "Client Texts" tab (Status Pending) with passenger,
   flight, POB time, driver, and the client phone +15512506668.
4. Card 2: run the No-show path (Accept first, then No-show — double-tap).
   Expect: Status "No-show <time>"; board empty → "All pickups completed ✓".
5. Within ~1 minute of step 3's queue, the sender drains the Client Texts
   row → the text arrives on our own Twilio number (check Twilio console
   inbound / the sheet row flips to "Sent <time>"). This is the full
   POB → client-text proof. (Update Dec 1, 7:21 PM: the sender is LIVE
   and the text leg is already proven standalone — a queued test row
   flipped to "Sent 2026-12-01 19:21". This step now re-verifies it
   through the card path.)
6. Optional bot leg (needs an event chat whose name is the test event — a
   TEST shift in Master Hours for Paul on "TEST - POB Scenario" makes the
   event appear in the Tower chat picker): create the chat, re-stage a trip
   row as unstamped, post `Test Passenger Two/6:05pm/POB` in the chat.
   Expect: bot stamps the sheet and posts "✓ Test Passenger Two — POB
   6:05pm — cleared off the list" in the chat.

Cleanup: delete rows 8–9 and the Client Contacts test row; delete any
Client Texts test rows.

## Scenario A — Onboarding (end to end)

Test identity (so every email lands in Bismark's own inbox):
- New Staff Logins row: Email `bismark+onboardtest@traveleventstaffing.com`
  (Gmail +alias → delivers to Bismark; Firebase treats it as a new account),
  Last `Testperson`, First `Tessa`, Role `Staff`, Status `Approved`,
  Zone `NYC`, Onboarded (col J) LEFT BLANK — blank J is the trigger.
  (Adding this row IS the start of the scenario: within ~5 minutes the
  checker fires. Bismark adds the row, or says "add it" and Muse does.)

**Front door — from the website (added Dec 1, Bismark):** before the
packet, test how someone arrives. On the public site's Careers page,
submit a test application with a file attached. Expect: it lands in
Bismark's inbox AND the resumes folder in Drive. This is the
website → onboarding path, run specifically to catch bugs along it.

Expect, in order:
1. ≤5 min: col G gains a temp password, col F = Yes, col J stamps the time.
2. A Firebase account exists for the alias.
3. Inbox: "Welcome to Travel Event Staffing — your onboarding packet" with
   the 4 forms attached (W-9, Direct Deposit, Liability Waiver, Code of
   Conduct) and the sign-in block showing the temp password.
4. Portal sign-in as the test staffer → forced password change → portal
   opens with zero shifts, the welcome message in Messages, and the
   "reply to your onboarding email" note under My Documents.
5. Reply to the packet email with a dummy PDF attached (name it
   `W-9.pdf`). ≤5 min: the intake files it — Tower → Onboarding Packets →
   "Documents to approve" shows it (type W-9, note "Via email reply").
6. Approve it in the Tower. Expect: the file moves into the test staffer's
   folder under TESSA FILES > Staff Documents, the Staff Documents log row
   flips to Approved, and the Packets list shows the W-9 item Approved.
7. **Install + notifications (added Dec 1, Bismark — moved here from the
   standalone phone list):** on the phone, open the portal as the test
   staffer, Add to Home Screen, open it from the icon; tap "🔔 Turn on
   notifications for this device"; then send the test staffer any Tower
   message. Expect: the push banner arrives on the phone. This is the
   push-banner proof (formerly Scenario C, step 0).

Cleanup: delete the Staff Logins row; delete the test Firebase account
(Auth console); delete the test staffer's Staff Documents folder + log rows;
delete the Packets row.

---

## Scenario C — Expenses (end to end)
- Dec 14, 2026 (Bismark): INV 239 first draft (New client invoice button) is part of Scenario C.

Added Dec 1, 2026: Paul's real Dec 1 pilot shift had **no expenses**
(Bismark confirmed), so the expense leg of the pilot moves here as a
synthetic test against that same shift — Roberts / Paul, Dec 1, 2026,
"Event set up", Shift ID TES-1796066576750 (8 hrs, $240).

Run:
0. (Optional — the push-banner proof now lives in Scenario A, step 7;
   skip if A already proved banners.) On a phone, open the portal as Paul
   and tap "🔔 Turn on notifications for this device". Then send any Tower
   message to Paul. Expect: the push banner arrives on the phone.
1. Portal as Paul → My Shifts → the Dec 1 shift → submit an expense:
   amount **$12.50**, reason "Parking (TEST)", attach a dummy receipt
   (any photo or PDF). Expect: the portal confirms the submission, and
   NOTHING changes in Master Hours yet — expenses are approval-first.
2. Tower → "🧾 Expenses to Review": the submission is listed with its
   receipt link. The receipt file itself sits in TESSA FILES > Receipts >
   2026 > December > 2026-12-01, named for the shift date + Paul + event
   + amount.
3. Approve it in the Tower (Bismark). Expect, all at once: the shift's
   Expenses cell (Master Hours col M) becomes 12.50; the row turns
   YELLOW (owed); Who We Owe shows Paul owed $240 + $12.50 = **$252.50**;
   the Expense Submissions log row flips to Approved.
4. Reject leg: submit a second test expense ($1.00, reason "TEST
   reject") and Reject it in the Tower. Expect: nothing posts anywhere;
   the log row shows Rejected; Paul's portal shows the rejection.

## Scenario C, Relay leg — added Dec 18, 2026 (Bismark: relays are launch-critical, test inside Scenario C)
Uses the ONE new Twilio pool number + the test staffer from Scenario A (or Paul).
1. Tower → Relays board: bind the pool number to the test staffer + a TEST program + client label ("TEST Client").
2. From Bismark's cell (playing client), text the pool number. Expect: thread appears on the Relays board with the client label only — Bismark's real number never shown to the staffer side.
3. Portal as test staffer: thread is in their inbox with sender label only. Reply on the board. Expect: the reply arrives on Bismark's cell FROM the pool number, not the staffer's real number.
4. Unbind in the Tower. Expect: a further client text gets the closed/office response (or no route to the staffer) and the staffer's thread locks — access cut off off-assignment.
Pass = no real number visible on either side at any step, full thread logged.

Cleanup (restores Paul's record exactly): set the shift's Expenses cell
back to 0 (Who We Owe returns to $240 for Paul; the row stays yellow for
the unpaid $240 until mark-paid, as normal); delete both Expense
Submissions log rows; delete the test receipt file from Drive (and the
2026-12-01 date folder too if the test created it and it's now empty).
