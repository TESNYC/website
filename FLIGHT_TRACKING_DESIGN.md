# Flight-Tracking Alerts — Build Design (approved by Bismark, Dec 2, 2026)

Spec source: Ideas brainstorm chat, Dec 2, 2026; Bismark sent it to the dev
chat at 12:20 PM ET. Extends the live POB / trip-card flow. Full spec also
recorded in ~/MEMORY.md ("Flight-tracking alerts — designed in the Ideas
chat Dec 2, 2026").

## Architecture decision (Dec 2, 2026)
- Flight data: **FlightAware via Muse's managed connector**
  (`/opt/hatch/bin/flightaware`, verified live Dec 2) — real status data,
  no scraping, no API key, no new subscription.
- The watcher therefore runs **on Muse's side as a scheduled job** (the
  same pattern as the Nov 2026 UFC live flight-alerts job), NOT inside
  Apps Script — Apps Script has no FlightAware key and getting one would
  break the no-subscriptions rule.
- Each run re-reads the Coordination sheet FRESH (roster changes during
  the day; never trust a cached greeter assignment).
- The watcher stamps Coordination Status and posts Tessa messages through
  the sync endpoint's bot path; greeter trip cards read that same status,
  so the portal updates itself.

## Rules (from the spec)
- **Attach:** a Coordination row with flight + date + greeter = tracked,
  active on the day of the flight only. Key = flight + date (numbers
  repeat daily). No greeter = no tracking.
- **Polling:** loose while hours out, tight inside ~2 hours of arrival.
- **Alerts → greeter + client + Bismark:**
  - Arrival delay / material ETA change — threshold **15 min default**,
    exposed as a setting (Bismark has not pinned a different number).
  - Gate / terminal change (arrival gate matters for pickups).
  - **Departure rule:** not departed + delayed > 1 hour → alert.
  - **Early rule:** landing 30+ min early → alert the greeter.
  - Cancellation / diversion → Bismark only, as a "check this" — never an
    automatic client message. (Cancellation counts only when FlightAware's
    flag and status text agree, per connector rules.)
- **Auto-updates (no tap):** touchdown → status **Landed** + no-show clock
  starts; gate arrival → **Arrived / At Gate**. Bismark's override stops
  alerts on a flight, EXCEPT landing always auto-updates status.
- **No-show clock:** starts at landing; **50 min domestic / 1:45
  international** (from the flight's origin) with no progress →
  "nearing no show window" alert. Stops ONLY on the greeter's
  **With Client** tap — Arrived does NOT stop it. The system NEVER
  declares a no-show; No-Show is always client-approved.
- **Trips board (Tower):** all trips + live status (Tracked / Landed /
  At Gate / With Client / POB / Pending decision); pending decisions
  stand out; end of day = zero open trips. Bismark pulls the **no-show
  trigger** there (after client approval) → greeter notified "No-show
  confirmed — notify your driver" → greeter taps **Driver Notified**
  (timestamped) → trip closes as Closed — No-Show with the full timeline
  (landed / alert / trigger / driver-notified).
- **Delivery routing:** app push + portal inbox once a staffer has the
  app + login + password changed (Must Reset cleared / temp password
  wiped = the proof) — from then on emails STOP, push-only. Email is
  only the bridge for staff who haven't finished setup; the Tower shows
  who is still on email (the nudge list).

## ⚠️ Twilio hold (spec)
Client flight alerts are a NEW message type; the Twilio campaign is
registered for POB pickup texts. **Do NOT send live client flight texts
until the registration scope is sorted with Bismark.** Build the client
message generation; hold the send. Bismark's possible second Twilio
number for his own alerts is UNDECIDED — not built.

## Build order
- **F1 — Watcher engine:** Coordination scan → FlightAware checks →
  delay/early/departure/gate alerts to greeter + Bismark; auto-stamp
  Landed / At Gate; no-show clock + "nearing no show window" alerts.
  Client messages generated, held (Twilio).
- **F2 — Trips board:** Tower board, no-show trigger, Driver Notified
  close-out with timeline.
- **F3 — Delivery sharpening:** push-only switch on Must Reset proof in
  the TessaMsg email leg + Tower "still on email" nudge list.

Sequenced behind the in-flight work (Cancel Shift verification, T10,
Scenario B/C) per Bismark's ordering; F1 starts next.
