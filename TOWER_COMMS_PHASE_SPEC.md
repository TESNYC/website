# Tower Comms Phase — Relay Email + Twilio Numbers + WhatsApp (Spec, Dec 17, 2026)

## Problem
Today Bismark gives out staff's personal numbers (guides, greeters, dispatchers) so
clients can reach them day-of. That exposes personal numbers, lets clients and staff
build side relationships (poaching risk), and leaves no TES record of what was said.

## Domain (Bismark, Dec 17, 2026)
Staff comms run on **@TES-DMC.com** — short, client-clean, DMC-positioned —
separate from traveleventstaffing.com (his/office mail stays there).
Checked Dec 17, 2026: TES-DMC.com is NOT registered (registry has no record) —
needs purchase (~$10–13/yr, Cloudflare Registrar at cost) before any of this
can be built on it. Purchase is a spend — Bismark's go required.
Bismark confirmed "Tes-DMC" Dec 17, 7:14 PM. tesdmc.com (no hyphen) is also
unregistered (checked Dec 17 evening); recommended buy BOTH at Cloudflare
($11.17/yr each), @tes-dmc.com primary, tesdmc.com as catch-all for mistyped
client mail so it can never land with a stranger / impersonator. Purchase
decision still his — nothing bought. pay.TES-DMC.com: he has a GoDaddy
pay.traveleventstaffing.com link and asked about an equivalent; Stripe
Payment Link + Cloudflare redirect was proposed, but Dec 17 7:16 PM he said
he does not know what he wants to do yet — PAY LINK PARKED, emails/relays
first. Do not disconnect traveleventstaffing.com anything; office Google
mail stays there (the expired GoDaddy Microsoft 365 add-on is NOT needed).

## Principle
Staff and clients never see each other's real contact info. All communication —
email, calls, texts, WhatsApp — passes through TES-owned relays, logged in the
Tower, assignable and revocable by Bismark only. Sending/notifying ONLY — never
money, never approvals (locked-down Tessa rule).

## Model: temporary per-assignment relays (not permanent per-person numbers)
- The Tower holds a **pool** of TES-owned Twilio numbers (~$1.15/mo each).
- When Bismark assigns a staffer to a shift/program, the Tower binds a pool number
  to that assignment: client ↔ pool number ↔ staffer's real phone.
- Client calls/texts/WhatsApps the pool number; it bridges to the staffer. Staffer
  replies from the same thread. Neither side ever sees a real personal number.
- When the program ends, the binding expires and the number returns to the pool for
  the next assignment. Same number can serve a different staffer next week.
- Dispatch/Bismark can see every thread live and step in — critical for greeter
  airport pickups (POB flow stays as-is; this adds the comms layer).

## Pool sizing / cost
- Pool sized to **concurrent** assignments, not headcount. ~15–20 numbers covers
  overlapping programs (UFC-scale weekends are the peak case to size against).
- Holding cost: 20 numbers ≈ $23/mo. Usage (calls/texts/WhatsApp) is per-message/
  per-minute on top, at Twilio rates — ads/Twilio budget line already exists.
- No free "pause" at Twilio: a number is kept ($1.15/mo) or released (gone).
  The pool model makes this moot — numbers stay in the pool year-round.

## Email relays
- Relay address per staffer who needs one (firstname.lastname@tes-dmc.com):
  inbound lands in Tower + forwards to staffer; replies exit through Tower as the
  TES address. Full thread logged. No Google seats for staff.
- Real Google mailboxes stay limited to Bismark / Liz / office leads.

## WhatsApp
- Twilio WhatsApp Business on TES numbers. International clients message
  the TES number on WhatsApp; staffer answers in the Tower thread. No personal
  WhatsApp exposure on either side.
- REALITY CHECK (Twilio docs, checked Dec 17, 2026): every WhatsApp number is
  a separately registered "sender" — Meta business verification, display-name
  review per number, OTP verification per number, all in one WhatsApp Business
  Account. Registering all ~25 pool numbers as WhatsApp senders is possible
  but heavy, and each carries its own quality rating / messaging limits.
  Outside the 24-hour window after a client's last message, only pre-approved
  template messages can be sent (free-form fails) — so first contact / late
  replies need approved templates (e.g. "Your TES guide for {program}...").
- RECOMMENDED SHAPE: WhatsApp ON for dedicated role numbers (peer/country
  managers, dispatch) + a small set of pool numbers for international
  programs; SMS/voice on the rest of the pool. Same board either way — the
  thread remembers the channel. Decision for Bismark (see Open decisions).

## Unified message board (Bismark's requirement, Dec 17, 2026)
ONE board inside the Tower/portal is the only interface staff ever touch:
- Email, text, and WhatsApp all arrive INTO the same thread on the board.
- Staff reply on the board; the system sends the reply back out on the SAME
  channel the client used — email in → email out, text in → text out,
  WhatsApp in → WhatsApp out. Staff never choose or see the plumbing.
- The client experiences a completely normal email thread / text thread /
  WhatsApp chat on their end. Only the TES side is unified.
- Each thread is bound to its assignment + relay/role number + relay email,
  so channel, client, staffer, and program are one record.

## Calls on the board (gap closed Dec 17, 2026)
Text/email/WhatsApp reply from the board. Calls must not bypass it:
- Inbound call to a relay/role number rings the staffer THROUGH the system
  (Twilio Voice bridging to their phone, masked both ways, or in-app via
  TES ONSITE Voice SDK later). Caller ID shows the TES number only.
- Missed call / voicemail lands ON the board thread (recording + transcript),
  never in a personal voicemail box.
- Outbound: staffer taps Call on the thread; system bridges them to the
  client showing the TES number. No dialing from a personal phone.
- Call log (who/when/how long, recording where consent law allows) is part
  of the thread record Bismark can audit. Florida is two-party consent for
  recording — announce or log metadata only; decide before enabling record.

## Email mechanics (so relays actually deliver)
- Inbound: MX for tes-dmc.com points at an inbound-parse service
  (Mailgun/Postmark/SendGrid class) that posts each message into the Tower
  thread; attachments stored with the thread.
- Outbound from the board: sent as firstname.lastname@tes-dmc.com with
  SPF + DKIM + DMARC set up on tes-dmc.com (and tesdmc.com catch-all
  forwarding into the same threads). Without these, client mail systems
  will junk-folder TES replies.
- Threading: preserve Message-ID / In-Reply-To so the client's email chain
  stays one chain; subject + signature carry TES branding, never personal
  contact details.
- Relay vs real mailbox choice (relays ~$0 / Zoho Lite ~$600/yr for 50 /
  relays now + manager mailboxes later) was presented Dec 17 — Bismark has
  NOT picked yet. Address stays the same whichever backend wins.

## Identity without exposure (Bismark, Dec 17, 2026)
- Board shows LABELS, never raw contacts: each thread header shows who it is
  by name + company + program ("Lisa M. — Akorn — Port Canaveral program"),
  pulled from the Tower's own records. Staff recognize everyone; nobody can
  see or copy an email address or phone number anywhere in the UI.
- Outbound: the client's email/text arrives from the TES relay address /
  TES number, signed with the staffer's first name + role + TES
  ("— Alex, Tour Guide, Travel Event Staffing"). The client knows exactly
  who they're talking to as a person; they just never get a direct channel.
- Calls: inbound call shows on the board as "Lisa M. (Akorn) calling —
  Port Canaveral program" before staff answer; answering bridges through
  the TES number, so the client sees the TES number on caller ID and the
  staffer's own number is never in the call path. Outbound = tap-to-call
  from the thread, same masking.

## Tower UI
- New **Relays** section: pool numbers + relay emails, current binding (staffer,
  program, client), live thread timeline per assignment, assign/unassign in two
  taps. Unassign = instant cutoff.
- Assignment flow hooks into existing shift creation: pick staffer → Tower offers
  "bind relay number for this program" (default ON for client-facing roles:
  guide, greeter, dispatcher, lead).

## Build order (after app launch sequence)
1. Pool purchase + binding engine (calls/texts first).
2. Thread logging + Relays section UI.
3. Email relays for leads/guides.
4. WhatsApp activation on pool numbers.
5. Test with one program end-to-end (test mode rules apply), then roll out.

## Tiering (added Dec 17, 2026 — Bismark's country/peer manager direction)
- **Tier 1 — Country managers / peer managers (e.g., an A&K peer manager per area):**
  PERSISTENT per-area role numbers + relay identity ("A&K Boston Peer Manager"
  number stays the same even when the person rotates). These are the numbers
  clients save. Small count (one per area/program family), kept year-round.
- **Tier 2 — Guides, greeters, dispatchers:** temporary per-assignment pool
  bindings as above. Bismark CONFIRMED Dec 17: peer-manager dedicated role
  numbers are the right call (one job, person rotates, number permanent).
  Greeters: multiple programs run at once, so each concurrent greeter
  assignment draws its OWN pool number simultaneously — pool must be sized
  to peak concurrent greeters (UFC-scale weekends), not total staff.
- **What the guest sees (relay):** a normal US number on caller ID / texts —
  never the staffer's real number or name. CNAM can read "Travel Event
  Staffing" where carriers support it; WhatsApp shows the TES business
  profile (name + logo). Guest replies land in the same thread; staffer's
  real number stays hidden on both sides. New hires (the trust concern) never touch a client with a
  personal number or personal email — ever.
- **Email cost answer:** relay addresses cost ~nothing and cover most staff.
  For the handful who need a REAL mailbox, Zoho Mail Lite is ~$1/user/mo
  (~$12/yr) vs Google Workspace ~$7/user/mo (~$84/yr): 50 real Google seats
  ≈ $4,200/yr; 50 Zoho Lite ≈ $600/yr; relays ≈ $0. Recommended mix:
  Google for Bismark/Liz/office, Zoho Lite or relays for managers, relays
  for everyone else.

## Face-to-face leak (Bismark, Dec 17)
Root case: last year a client got a guide's personal number; they now talk
directly about upcoming programs and scheduling conflicts — TES cut out.
Relays fix the digital side (access turns OFF when not on an assignment;
neither side can obtain the other's real number from the thread). Face-to-face
exchange can't be physically prevented; it is managed by:
1. Onboarding agreement clause: staff do not exchange personal contact info
   with clients; all client contact goes through TES channels. Violation =
   removal from client-facing roles.
2. Client-facing agreements: all scheduling/communication through TES office —
   framed as reliability (TES covers if the guide is sick; a side thread
   means no backup).
3. Make the official channel the easy channel: role/relay number answers
   fast, dispatch monitors; redirect line for staff: "Message the TES number —
   dispatch sees it instantly and I'm not always on this phone."
4. Scheduling contradictions get routed back: any program talk on a personal
   thread is invisible to the Tower — policy says it doesn't count until it's
   in the Tower.

## All-staff solution (Bismark ordered the full version, Dec 17, 2026)
Every staffer — not just client-facing roles — is inside the system from day one:

1. **Identity at onboarding:** creating a staffer in the Tower auto-creates their
   relay email (firstname.lastname@tes-dmc.com) alongside the portal
   account and packet email. No separate setup, no personal email on file as
   the contact of record.
2. **Email for all:** relay by default (send/receive as TES, logged, ~$0).
   Optional upgrade path per person to a real mailbox (Zoho Lite ~$12/yr)
   without changing their address — the address is permanent, the backend
   can graduate.
3. **Numbers for all:** nobody gets a permanent number; EVERY client-facing
   assignment (guide, greeter, dispatcher, lead, peer manager) binds a pool
   or role number for its duration. Non-client-facing shifts need no binding.
4. **One inbox:** staffer sees all their TES threads (email/text/WhatsApp) in
   the portal — they never need their personal email or WhatsApp for TES work.
5. **Offboarding = one switch:** deactivate the staffer and every relay,
   binding, and thread stays with TES; access ends instantly, history kept.
6. **Costs at full scale (55 staff):** relays ~$0; pool of 25 numbers ~$29/mo;
   role numbers (peer/country managers, ~8) included in pool count; Twilio
   usage per message/minute on top. Total fixed ≈ $29/mo + usage, vs ~$4,200/yr
   for Google seats for everyone.

## Dec 18, 2026 — NARROWED: launch-critical, Phase 1 builds this weekend
Bismark moved relays INTO the app launch (critical, not after). Build this
weekend; tested as part of Scenario C.

Phase 1 (this weekend — the narrow slice):
- ONE new Twilio pool number (Bismark approved one more number Dec 18) added
  to the existing 551 main line. Pool starts at 1; sizing up later.
- Tower **Relays board**: thread list + bind/unbind for that number
  (staffer + program + client label), live thread view, Bismark can step in.
- SMS only for Phase 1: client texts pool number → thread on board → staffer
  replies on board/portal → text goes back out from pool number. Real numbers
  never shown (labels only).
- Relay EMAILS are Phase 2: they wait on buying tes-dmc.com (~$11.17/yr, or
  $22.34 for both spellings at Cloudflare) — purchase go still Bismark's.
- WhatsApp, voice bridging, role numbers, pool scale-up: Phase 3+, unchanged
  from the model below.
- Endpoint work for bindings/threads rides the SAME clasp re-auth deploy
  already pending (doc dates + guide col O) — one deploy carries all three.

## Open decisions for Bismark
- Buy tes-dmc.com only, or both tes-dmc.com + tesdmc.com ($22.34/yr total
  at Cloudflare)? Nothing purchased yet — build cannot start on the domain
  until he owns it.
- Email backend: relays for all (~$0) / Zoho mailboxes for all (~$600/yr) /
  relays now, mailboxes for managers later.
- WhatsApp scope: role/dispatch numbers only (recommended) vs every pool
  number as a registered sender.
- Pool size (recommend start 15; size to peak concurrent greeters).
- Which roles get relay email vs number-only.
- Whether clients get the pool number in the existing POB/client texts.
- Call recording: metadata-only log vs announced recording (FL two-party).
- pay.TES-DMC.com: parked by Bismark Dec 17 — do not build until he reopens.
- Build timing: after app launch sequence (standing order).
