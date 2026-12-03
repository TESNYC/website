# Staff SMS plan (Bismark, Dec 1, 2026, 11:23 PM) — for go-live

Sender: the TES Twilio number +1 (551) 250-6668 (same number as client POB texts).

## 1. Go-live introduction text (one-time, to all staff)
Purpose in Bismark's words: introduce the number, tell them to SAVE it, and
direct any questions to Bismark himself.
Draft (per-staffer first name merged):
"Hi {First}, this is Travel Event Staffing. Please save this number — it's
our text line for pickup updates and quick alerts. Any questions, reach out
to Bismark directly. Thank you!"

## 2. Holiday mass texts
One blast to all staff per holiday (Tower-composed, Bismark sends).
Draft shape: "Happy {Holiday} from Travel Event Staffing — thank you for
everything you do for our clients. Enjoy the day! — Bismark & the TES team"

## 3. Birthday texts (personal, automatic)
On a staffer's birthday, an individual text:
"Happy birthday, {First}! 🎂 From all of us at Travel Event Staffing —
hope you have a great day. — Bismark"

## Prerequisites (flagged to Bismark Dec 1)
- Staff mobile numbers: Bismark will fill them himself: "Staff Contacts" tab created in Master Hours (Dec 1, 11:28 PM) — roster pre-filled (Last/First/Email), blank Mobile Number + Birthday (MM/DD) columns. (Staff Logins col I also exists and is empty.)
  Nothing can be texted until numbers are collected (packet ask + portal
  "my info" field are the collection paths).
- Twilio campaign scope: the approved LOW_VOLUME campaign covers client
  pickup texts. Staff holiday/birthday blasts are a different message type —
  verify with Twilio whether the campaign must be broadened BEFORE sending;
  full cost picture to Bismark first (no hidden fees rule).
- Birthdays need a source: add Birthday (month/day) to Staff Logins; collect
  alongside phone numbers.
- Build shape when green-lit: a "Staff Texts" outbox tab drained by the same
  1-minute sender pattern as Client Texts; Tower panel to compose blasts
  (all / zone / one person); a daily birthday check in the endpoint that
  queues that day's birthday texts automatically (Bismark approves the
  template once, not each text).

## Birthday text — APPROVED by Bismark (Dec 2, 2026, 9:16 PM), verbatim:
"Happy Birthday, {First}!

🎉 🎁🎂🎊Wishing you a Happy Birthday and an even better year ahead. We're grateful to have you on the Travel Event Staffing team.

Biz & Liz"
- Trigger: daily 9 AM ET check of Staff Contacts — Birthday (MM/DD) = today AND Mobile filled → one SMS from +1 (551) 250-6668. Built as endpoint V38 (queueBirthdayTexts_ + "Staff Texts" outbox + 1-minute drain sendQueuedStaffTexts_).
- STANDING RULE (Bismark, Dec 2, 2026): birthday texts ride the SAME Twilio campaign/messaging service as the client POB texts — no separate campaign.
- STANDING RULE (Bismark, Dec 2, 2026): birthday texts go out as SMS texts EVEN IF the staffer has the app — forever. This is an explicit exception to the F3 push-only direction; no app/push branch in the birthday path.
- Data state at approval: 0 of 88 contacts have a mobile or birthday — the automation sends nothing until a contact has both.
- Open check: Twilio campaign registration wording covers client pickup texts; whether the registered use case must be updated to name staff birthday texts is a Twilio console step (console is blocked to Muse's browser) — flagged to Bismark Dec 2, 2026.
