# NYC Tour Guide License Prep — native builds

Build numbers are assigned in App Store Connect in upload order. The web
game bundle is not carried in this repo: each CI run downloads it from
Firebase Storage (`site-media/app-assets-guide/index.html`), so a build's
content is the bundle live at run time plus the native sources in this
folder.

## Unreleased - next build

- Bundle42 (7,866,476 bytes, md5
  1989796858d0d56b18a2e5df06cc7b24) uploaded to Firebase
  Dec 16, 2026 10:07 AM ET: multiple-choice duplicate-answer
  audit across all 480 questions (owner order Dec 16, 2026
  10:00 AM ET "Fix it for all the multiple choice answers") —
  repeated/near-duplicate options cleaned up, incl. the
  subway/Times Square 1904 question. Rides version 1.1.
- Version 1.1 (owner order Dec 16, 2026: all updates ASAP,
  distribute): MARKETING_VERSION 1.0 -> 1.1. Bundle40
  (7,864,867 bytes, md5 1e850180e1ddb2acbd07b7f8b4b6f39b)
  uploaded to Firebase Dec 16, 2026 9:35 AM ET: Ad-Free
  copy $2.99 -> $4.99 in all 8 languages (price switch
  effective Dec 17, 2026) + Dec 15 stale-fact sweep
  (SS101 Times Square lines corrected, OMNY/MetroCard,
  Verrazzano, Star Walk, Forbes, Dahesh, Hilton/Lyric,
  pickup/coach rules). Carries the 13-lesson Story Path
  below. First App Store update after 1.0 approval
  (Dec 16, 2026).
- Story Path 13 lessons, every answer in the videos (owner
  order Dec 15, 2026 10:09 AM ET "Build it all"): bundle39
  (7,849,209 bytes, md5 a8994dcfb5784626a0dc2e5d9fbe70a0)
  adds Lesson 12 Getting There + Lesson 13 The Guide's Craft
  (present-day practicum) after Lesson 11; sequential unlock
  continues, progress for 1-11 preserved. Era lessons re-cut
  as `lesson-<n>-final-v5.mp4` (L3 stays v4) with the
  answer-coverage audit gap lines recorded and spliced;
  new `lesson-12-final-v1.mp4` / `lesson-13-final-v1.mp4`;
  written stories = final narration. Coverage re-audit:
  480/480 core answers stated in narration (475/480 strict
  every-list-item, 5 partial sub-facts, 0 missing). Bank
  correction pending: SS101 Times Square lines answer is
  wrong as stated; L12 teaches the correct lines. Start
  Here copy 13 lessons, progress x/13, 8 languages.
  sponsors.json 13 TES Academy entries. All 12 videos +
  sponsors.json + bundle uploaded to Firebase Storage
  Dec 15, 2026 and size/served-verified; this push rides
  the next TestFlight build. Build 32 in App Review
  untouched; this build is the resubmission vehicle if
  Apple kicks back 32.
- Story Path "Start Here" section (owner order Dec 14, 2026
  8:19 PM ET): bundle37 (7,826,567 bytes, md5
  6cad91be5ed5236b58bd21d4fc0a400d; `integrate_bundle37.py` on
  bundle36) moves the Story Path card to the top of Home content
  (above greeting/progress/bonus and the road) as the new-user
  starting point: "Start Here" kicker, "New here? Learn the
  history of your future career", Start Lesson 1 button. Copy
  adapts with progress (continue where you left off, x of 11;
  all-watched state at 11/11), 8 languages. Unlock/pre-roll/
  sponsor logic unchanged. Staged only — not uploaded/pushed;
  rides the next build after parent upload. If Apple kicks back
  build 32, the latest lessons build is the resubmission vehicle.
- Story Path entry findability fix (owner report Dec 14, 2026
  8:17 PM ET, "No 11 lessons in build 36"): bundle35 anchored the
  Home Story Path card after the full level road, buried below the
  fold. bundle36 (7,818,525 bytes, md5
  4f590306d45df8f0194da64ae7c15513; `integrate_bundle36.py` on
  bundle35) moves the card above the road and adds a Story Path
  row to the Home menu. If Apple kicks back build 32, the lessons
  build with this fix is the resubmission vehicle.
- Story Path lessons (owner order Dec 14, 2026 7:56 PM ET): 11 era
  video lessons integrated in bundle35 (7,817,882 bytes, md5
  26ab41fde10980608ed28bcf44b85a66; `integrate_bundle35.py` on
  bundle34). Second road from Home, sequential unlock on watched,
  in-app streaming player (Firebase Storage
  `site-media/story-path/lesson-<n>-final-v4.mp4`), written story
  under video (English-only), pre-roll interstitial per lesson
  (ad-free/welcome skip, preview sample ads), TES Academy house
  sponsor card open/close + road stop, sponsors remote-editable
  via `site-media/story-path/sponsors.json`. If Apple kicks back
  build 32, this lessons build is the resubmission vehicle.
- Ad-Free Monthly purchase flow (Dec 14, 2026): build 31 was
  rejected Dec 10 under Guideline 2.1(b) — the reviewer could not
  locate the subscription because the "Go ad-free" button only
  showed a coming-soon note. Local `TesStorePlugin` in
  AppDelegate.swift now exposes the real StoreKit 2 flow
  (product fetch with localized price, purchase, restore,
  current-entitlement check, transaction listener) for
  `adfree_monthly_299`; `TesBridgeViewController` registers it.
  The bundle wires every ad-free button to it, adds an
  always-visible Settings entry (Ad-Free Monthly — Subscribe +
  Restore Purchases, shown during the 2-day welcome period and
  when subscribed), replaces the coming-soon note with real
  subscription terms in all 8 languages, and sets the existing
  adFree entitlement flag on purchase/restore. Android shows a
  clear "coming to Google Play" message (Play Billing not wired;
  this submission is iOS).
- Ads visible on all previews (owner order Dec 14, 2026): in
  TestFlight/dev/web preview environments the 2-day welcome
  period no longer suppresses ads, so sample/test units render
  immediately (Home/Results banner + between-rounds
  interstitial). Production is unchanged (welcome period + live
  units); a subscription entitlement turns ads off everywhere.
  Bundle: 7,742,179 bytes, md5 5fd932bbf730b952dfd0949c1afbd4af
  (`integrate_bundle32.py` + `integrate_bundle33.py`).
- 22-star section unlock (owner order Dec 14, 2026 3:04 PM ET):
  the 4-day section pacing wait is removed in all environments.
  A section opens when the previous section has all 5 lessons
  complete, at least 22 of 30 stars, and its section-break ad
  watched (ad-free skips the ad). Tapping a locked section — or
  finishing the break ad still short — opens a requirements
  popup (lessons x/5, stars x/22, ad status + watch button),
  8 languages; all pacing copy replaced with the new rule.
  Existing/placed progress is never re-locked.
  Bundle: 7,747,656 bytes, md5 822c3e8dd3b2fcd72372b7f23e300dfa
  (`integrate_bundle34.py`). Rides the next build; build 32 in
  App Review is unaffected.
  Re-dispatch Dec 14, 2026 (~3:57 PM ET): no build appeared in
  App Store Connect ~50 min after the bundle34 push (runner
  capacity suspected, same day as TES ONSITE build 66 delay);
  this note re-triggers the workflow unchanged.
  Re-dispatch 2 Dec 14, 2026 (~7:05 PM ET): still no build in
  App Store Connect ~4 hours after the first bundle34 push and
  ~3 hours after re-dispatch 1. GitHub macOS arm64 jobs were
  being cancelled in queue without a runner all day Dec 14
  (capacity), so both runs are presumed dead in queue; this
  note re-triggers the workflow unchanged. Bundle in Firebase
  is unchanged (7,747,656 bytes, md5 above).
- App Store rating prompt (owner-approved Dec 10, 2026): local
  `TesReviewPlugin` in AppDelegate.swift exposes Apple's official
  StoreKit review prompt; `TesBridgeViewController`
  registers it (Main.storyboard updated). The staged bundle asks
  only after 3+ distinct levels are passed, on an actual pass,
  with a 5-day local cooldown.
- Platform-correct AdMob IDs (Dec 11, 2026): the original
  ~8767385379 app/units are iOS. A separate Android app
  ~5177165744 was created with banner /5597189337, interstitial
  /4419839035, and rewarded /2312550449; AndroidManifest and the
  bundle's live-unit selection now use the Android IDs on Android.
  Both AdMob apps are Requires review / limited serving until
  their store listings are linked after publication.

## Build 29 - Dec 8, 2026

Native change (screenshot shield) + web bundle refresh. New bundle:
7,726,340 bytes, md5 644160d9559388ff95d8658628d078e0 (uploaded to
Firebase Storage site-media/app-assets-guide/index.html before this
run; served size/md5 verified at the gate). Fixes the owner's
Dec 8 phone-test findings on builds 27/30.

- Screenshot shield (native, AppDelegate.swift): build 27's
  secure-layer hosting could silently never engage — it hosted into
  an unverified first sublayer, claimed success without checking,
  tore down its retry loop after the first attempt, and never set
  the secure field's text, so the capture-excluded canvas may never
  have existed. The field now carries invisible text so the secure
  canvas engages, the host layer is located deliberately (canvas
  subview preferred), and a new chain verification walks the web
  view's superlayer chain — success is claimed only when the chain
  reaches the secure field's layer. The setup loop retries until
  verified (publishing OFF on exhaustion), and every foreground
  re-verifies and re-hosts if the chain broke. The native shell
  publishes the verified state as window.__TES_SHIELD__; the
  one-flag revert (tesSecureLayerEnabled) is unchanged.
- Shield diagnostics + capture burn (bundle): the Settings ads
  diagnostics line now ends with "Shield: ON/OFF" read from
  window.__TES_SHIELD__ (anything but true reads OFF — it fails
  safe, never overclaims). When a screenshot is detected mid-round,
  the captured question is burned — advanced past unscored, so the
  capture shows a question the player is no longer being asked —
  before the existing warning appears.
- No dates on a name: person/place options in generated questions
  render as bare names — year-bearing parentheticals and trailing
  date clauses are stripped at option-render time (the taught facts
  in flashcards and the Knowledge Base keep their full text), and
  dedup runs on the displayed form. A shape-consistency rule now
  requires every option in a set to agree on carrying a 4-digit
  year; the rule never relaxes — a short pool serves fewer options.
- Answers make sense (classifier/narrative fix): the leak was the
  classifier, not a fallback tier — a spelled-out number ("Five")
  read as phrase-class, and long narrative answers shared the phrase
  bucket with short noun phrases, so a 130-character "how did it
  end" answer could be served "Five" as a foil. Whole-answer number
  words are NUMBER class now; narrative answers (full-sentence
  event/outcome answers) form a subclass that only meets other
  narrative answers; hard classes (number/person/place/year/date)
  never cross, and the last any-class top-up tier is deleted.
- Era plausibility: person foils and True/False claims are now
  era-checked against a sourced era table — the claimed person must
  have been plausibly alive in the question's world (George
  Washington can no longer "cross" a bridge opened in 1883). No
  era-compatible claim -> the statement serves TRUE instead of an
  impossible one. Role pools (build 27) are era-filtered too.
- Rewarded Continue is a pop-up: failing a level now raises the
  continue offer as a modal over the results (ad and ad-free
  variants, continues-left count, exact shipped continue flow)
  instead of an inline row on the results page. Cap spent -> no
  pop-up; pass results unchanged.

## Build 28 - Dec 8, 2026

Web bundle refresh only; native sources are unchanged from build 27.
New bundle: 7,711,832 bytes, md5 4b968d1da02edd7d8821ad3e851f4b19
(upload to Firebase Storage site-media/app-assets-guide/index.html
happens with the ship run). The submission candidate: it implements
the owner's Dec 8 ruling that the ad-free free period is 2 days,
handled inside the app (Apple's introductory offers have no 2-day
preset; the App Store Connect subscription product carries NO
introductory offer). This supersedes build 27's "3 days free" copy.

- Welcome period: `firstOpen` is stamped at the first save (a
  pre-28 save stamps its first build-28 launch; the sync merge
  keeps the earliest firstOpen across devices, and it is never
  re-stamped). The app is ad-free while the subscription
  entitlement is active OR now < firstOpen + 48h. Every ad gate
  reads the new `adsOff()` check, and during the welcome period
  the ad bridge makes zero load/show calls (only SDK initialize +
  ATT run, as for subscribers); rewarded surfaces (Continue /
  Bonus / Streak Save) grant instantly, exactly as for a
  subscriber. Once the welcome ends, serving recovers in the same
  session (banner on Home/Results, interstitial preloads resume).
- Settings: a subtle localized line while the welcome period runs
  — "Welcome period: ad-free until <date/time>" (all 8
  languages); hidden for subscribers and after expiry. The
  build-27 ads diagnostics line is unchanged.
- Copy: the word "trial" is gone from the app. All 58 "3 days
  free" strings plus the two surviving "2-day free trial" notes
  are now 2-day welcome wording in all 8 languages (61 instances,
  e.g. "New here? Your first 2 days are ad-free. After that, go
  ad-free — $2.99/month. Cancel anytime."). Price and
  cancel-anytime facts kept.
- Re-dispatch (Dec 8, 2026): run #28's Android job completed, but
  its iOS job was never acquired by a macOS runner ("The job was
  not acquired by Runner of type hosted even after multiple
  attempts" — a GitHub runner-capacity cancellation; no code was
  compiled and nothing was uploaded). This commit re-triggers the
  workflow unchanged.
- Second re-dispatch (Dec 8, 2026): run #29's iOS job failed at
  the TestFlight upload/verify steps (exit code 1) during an
  App Store Connect API outage — direct ASC API queries in the
  same window intermittently returned HTTP 500 UNEXPECTED_ERROR,
  the same Apple-side failure as run #26, and no build was
  delivered. This commit re-triggers the workflow unchanged.

## Build 27 - Dec 8, 2026

Native changes + web bundle refresh. New bundle: 7,708,312 bytes,
md5 819cd9a8a4b6124fd199fa3c457af971 (upload to Firebase Storage
site-media/app-assets-guide/index.html happens with the ship run).
Fixes the three bugs the owner found testing the store build
(ASC build 25) on his phone Dec 7, 10:43-10:46 PM, plus the Dec 8
role-distractor workstream and the ad-free trial copy fix.

- Ads (Bug 1): the bundle's AdMob bridge was rebuilt against the
  installed plugin (@capacitor-community/admob 7.2.0). Build 26's
  bridge called prepareRewardedAd / showRewardedAd, which do not
  exist in plugin v7 (the real names are prepareRewardVideoAd /
  showRewardVideoAd), and listened for a rewarded-dismiss event
  name v7 never emits — every rewarded call threw and fell back to
  the placeholder sheets; the live units also no-fill while the
  AdMob app record is in review. The bridge now uses the exact v7
  API + event names, logs every load/show/fail as [TESAds], shows
  the last ad error in Settings, and picks units by receipt
  environment: TestFlight/dev run Google's official sample units
  (always fill, so serving is provable), App Store installs run the
  owner's units. Native shells inject window.__TES_ENV__ at launch
  (iOS: app-store receipt; Android: installer package).
- Screenshots (Bug 2): iOS now hosts the WKWebView's layer inside a
  secure-entry text field's capture-excluded layer (banking-app
  technique) — screenshots/recordings render the app black while
  the app displays normally. One flag (tesSecureLayerEnabled) can
  turn it off. The build-26 warning + capture blur stay as layer 2.
  Android FLAG_SECURE unchanged.
- True/False + distractors (Bug 3 + roles): "The Federalist Papers"
  was classified as a person, so a Boss TF round offered Marcus
  Garvey as its foil. Titled works/acts/plans and bare office
  titles are phrase-class now; the TF claim chain lost its
  any-class tail (no plausible same-class claim -> served TRUE).
  Person answers with a role (president / mayor / architect) now
  draw same-role foils in every generated mode and in TF claims.
- Copy: ad-free trial is "3 days free" in all 8 languages (58
  strings) — Apple's introductory offers have no 2-day preset; the
  App Store Connect product uses the 3-day preset to match.
- Re-dispatch (Dec 8, 2026): run #26 compiled, archived, and
  exported clean; its "Upload to TestFlight" step failed only
  because Apple's App Store Connect list-apps API returned HTTP 500
  six times (Apple-side outage; no ITMS error, nothing wrong with
  the .ipa). This commit re-triggers the workflow unchanged.

## Build 26 - Dec 7, 2026 (STORE BUILD)

Native changes + web bundle refresh. New bundle: 7,699,301 bytes,
md5 ef918ad85599d0544184637c362d890a, uploaded to Firebase Storage
(site-media/app-assets-guide/index.html) before the run. (Final file
includes the follow-up pass that pasted the app's own Firebase project
config — project nyc-guide-prep — into the bundle's config slot.) This is the
launch-requirements build the owner ordered Dec 6 and re-demanded
Dec 7: real accounts + cross-device sync, real AdMob ads, screenshot
protection, the iPad layout pass, and the iOS 15 deployment target.

- Native (this folder): iOS deployment target 14.0 -> 15.0;
  AppDelegate screenshot protection (screenshot warning hook +
  capture/app-switcher blur); Android FLAG_SECURE on MainActivity;
  AdMob APPLICATION_ID meta-data added to AndroidManifest (iOS
  Info.plist already carried the App ID + ATT string).
- Bundle: Firebase Auth/Firestore sync layer (config slot filled with
  the app's own Firebase project, nyc-guide-prep; the layer activates
  once the project's auth providers are enabled), username -> synthetic-email auth, Apple/Google providers,
  merge-by-best conflict rule, in-app account deletion in Settings;
  AdMob plugin bridge using the created units (banner Home/Results
  only, interstitial at the existing cadence point, rewarded +
  section-break full-screen) with the in-page placeholders as
  fallback; iPad wide-screen layout pass; store honesty copy updated
  in all 8 languages.

## Build 25 — Dec 7, 2026

Web bundle refresh only; native sources, the app icon, the splash, and
the display name are unchanged from build 15. New bundle: 7,670,435
bytes, uploaded to Firebase Storage Dec 7, 2026
(site-media/app-assets-guide/index.html). This build carries the
build-24 fixes and the build-25 content together (build 24 was never
shipped natively). Changes (owner phone-test feedback on build 23):

- True/False Sprint pairings are plausible now: a false claim is drawn
  from the same topic and the same kind of answer as the real one —
  short, used at most once per round, and never equal to a shown
  answer — instead of any random long answer from anywhere in the
  bank. The round's true/false split is dealt (7 or 8 of 15 true),
  and Boss True/False items follow the same rules.
- "Correct answer: undefined" is fixed: True/False items now carry
  their real answer into the results, so Review your misses shows the
  claimed answer and the actual answer for every miss.
- Slimmer results screen: the score fraction appears once (the hero
  chip shows a percentage), the repeated verdict text is gone, the
  retry explanation is one short line, the Rewarded Continue block is
  compact, and on a level result Back to the map steps aside so the
  retry button takes the full row. Still one page, no scrolling.
- Rounds spread out and stay fresh: no single theme cluster (e.g. the
  Dutch-colonial questions) can fill more than 3 of a 15-question
  round, questions served recently in any mode are deprioritized in
  the others, and pools cycle early instead of dealing a concentrated
  tail of leftovers.
- Question bank grows 308 → 480: the owner-approved expansion adds
  172 study questions (SS145–SS316) from the Knowledge Base — new
  facts, differently-worded variants of existing facts, and gaps
  found in circulating study sets (each verified) — in all 8
  languages. Topic pools: History 69, Landmarks 80, Neighborhoods 41,
  Arts 43, Transit 83.
- 150 stars: the goal doubles from 75 to 150 — six stars per level
  instead of three, with the top bands at +15 points over the pass
  line and 98%+. Pass marks are unchanged; stars already earned carry
  over onto the new scale. Topic signs and progress now read of 30
  per topic, of 150 overall.

## Build 22 — Dec 7, 2026

Web bundle refresh only; native sources, the app icon, the splash, and
the display name are unchanged from build 15. New bundle: 7,432,092
bytes, uploaded to Firebase Storage Dec 7, 2026
(site-media/app-assets-guide/index.html). Changes (owner phone-test
feedback on build 21):

- Floating buttons return — on the LEFT: small round stat buttons
  (stars, streak flame with its day count, score, today's minutes)
  float at the left edge of the road while scrolling, Duolingo-style,
  and open My Progress. Fully on-screen with their values this time;
  the slim top stats bar stays as well.
- Type-matched question options: generated multiple-choice questions
  now draw their wrong options from the same kind of answer as the
  right one — a year gets only years, a person only people, a place
  only places, a number only numbers (with close near-misses where the
  bank runs short). No more year questions answered with people's
  names.
- Results screen cleanup: the "Projected onto the real exam" card and
  the standing ad-free upsell card are removed from the end-of-level
  results (the projection still lives in My Progress; the upsell again
  appears only when a full-screen ad is closed early, per the owner's
  standing rule).
- Tidbit pop-up: passing any level now pops the newly unlocked tidbit
  up in a window over the results — closing it leaves the same tidbit
  in its card on the results page, and the unlock is saved when served.
  The results page itself is redesigned to fit one screen with no
  scrolling.

(Re-dispatch: run #22's iOS job was cancelled waiting for a macOS
runner; this entry touch re-triggers the build.)

## Build 21 — Dec 7, 2026

Web bundle refresh only; native sources, the app icon, the splash, and
the display name are unchanged from build 15. New bundle: 7,415,054
bytes, uploaded to Firebase Storage Dec 7, 2026
(site-media/app-assets-guide/index.html). Changes (owner phone-test
feedback on builds 19/20):

- The road is rebuilt Duolingo-style over the city views: a winding
  path of circular icon nodes on the per-topic aerial photos instead
  of wide white cards — passed nodes green with their stars, the
  current node ringed with a START bubble, locked nodes gray with a
  lock. Tapping a node opens a compact popover with the level name,
  its stars, the pass rule, and Start/Practice.
- Sticky topic banners: each topic's banner (topic name + stars of
  15) stays pinned while its section scrolls.
- Slim stats bar: a thin always-visible bar carries the stars, the
  total score, and the streak flame WITH its day count. The build-19
  scroll side-rail is removed — on the owner's phone it clipped at
  the screen edge and its streak button rendered blank.
- Custom node icons generated with Krea (owner granted use of his
  Krea account for richer graphics).

## Build 20 — Dec 6, 2026

Web bundle refresh only; native sources, the app icon, the splash, and
the display name are unchanged from build 15. New bundle: 7,375,362
bytes, uploaded to Firebase Storage Dec 6, 2026
(site-media/app-assets-guide/index.html). Changes (owner phone-test
feedback on build 19):

- The extras move into a Menu: My Progress, My Tidbits, Knowledge
  Base, Question Bank, and Settings are reached from a single menu
  instead of being scattered down the Home screen.
- The Knowledge Base card leaves the bottom of Home — the Knowledge
  Base now opens from the Menu.

## Build 19 — Dec 6, 2026

Web bundle refresh only; native sources, the app icon, the splash, and
the display name are unchanged from build 15. New bundle: 7,370,206
bytes, uploaded to Firebase Storage Dec 6, 2026
(site-media/app-assets-guide/index.html). Changes (owner phone-test
feedback on build 18):

- My Progress screen: the intro cards (the exam-bar explainer and the
  "Start Here — Entry Test" card) move off Home into a dedicated My
  Progress screen — a signed-up player no longer scrolls past them on
  every open. The exam gates, the player's standing, and an Entry Test
  retake live on that screen instead.
- Scroll side-rail: the sticky road header now collapses into small
  side buttons while scrolling, so it stays visible without covering
  the road.
- Rapid Fire: speed rounds draw short-answer questions with short
  options only — no more full-sentence answers to read inside the
  10-second timer.
- Tidbits: a fun fact is now served on ANY pass — road or Practice —
  and shown prominently on the results screen. The collection gets a
  front door: a "My Tidbits" entry in Home's status area showing the
  live collected count, plus a link from My Progress.
- Knowledge Base split: two clearly separated sections — "Test
  Essential" (98 exam entries) and "Extra City Knowledge" (10 general
  extras), each with its own count; search covers both and labels
  which section a result came from.

## Build 18 — Dec 6, 2026

Web bundle refresh only; native sources, the app icon, the splash, and
the display name are unchanged from build 15. New bundle: 7,354,335
bytes, uploaded to Firebase Storage Dec 6, 2026
(site-media/app-assets-guide/index.html). This build carries everything
in build 17 (361 fun facts including the infrastructure pack, plus
on-device progress persistence) with one hotfix:

- Settings "Start over" reset hotfix: the build-17 bundle's reset path
  could wipe the player's saved progress instead of only clearing it on
  demand (the startup/reset regression flagged in pre-flight). The
  corrected bundle fixes the reset flow, and the fix is runtime-verified
  — progress saves and restores on launch, and Start over clears the
  saved state only when the player confirms it. (Build 17 itself stays
  unassigned in TestFlight; this build supersedes it.)

## Build 17 — Dec 6, 2026

Web bundle refresh only; native sources, the app icon, the splash, and
the display name are unchanged from build 15. New bundle: 7,354,313
bytes, uploaded to Firebase Storage Dec 6, 2026
(site-media/app-assets-guide/index.html). Changes (owner phone-test
feedback on build 16):

- Fun facts grow to 361: an infrastructure pack adds 41 new tidbits —
  how deep the city's water tunnels run, why the electric lines are
  buried, how Battery Park City was made, the frozen East River and
  the Brooklyn Bridge, the steam system, the abandoned City Hall
  station, and more in the same under-the-streets vein.
- Progress now persists on the device: stars, best scores, section
  timers, the streak, settings, and the unlocked tidbit collection
  are saved locally and restored on launch — closing the app or a
  crash no longer wipes a player's progress (the owner hit a full
  reset after completing Level 1 on build 16). Settings gains a
  reset option to clear the saved state. Cross-device sync still
  arrives with real accounts in the store version.

## Build 16 — Dec 6, 2026

Web bundle refresh only; native sources, the app icon, the splash, and
the display name are unchanged from build 15. New bundle: 7,202,991
bytes, uploaded to Firebase Storage Dec 6, 2026
(site-media/app-assets-guide/index.html). Changes (owner phone-test
feedback on build 15):

- 320 NYC fun facts ("tidbits") — small one-to-two-sentence facts shown
  on the results screen as the player progresses and passes, some of
  them directly helpful on the DCWP exam. Unlock-once collection: each
  fact is shown in rotation only until it has been seen once, then it
  leaves the rotation and is unlocked into the player's Fun Facts
  collection, where it stays viewable — the unlocked set persists, so a
  game reset or crash never takes collected facts away.
- "Next level" buttons added to the Match Pairs and Flashcards done
  screens, alongside "Play again" and "All games & topics".

## Build 15 — Dec 6, 2026

The owner's own artwork becomes the app logo, and the home-screen name
shortens. New bundle: 6,428,994 bytes, uploaded to Firebase Storage
Dec 6, 2026 (site-media/app-assets-guide/index.html). (Build 14,
pushed minutes earlier, is identical except its dark-mode splash
still carried the previous artwork — the two splash files had to ship
in separate pushes — and was left unassigned in TestFlight.)

- App icon: the owner's own Canva arrangement of the Rotten Apple
  artwork (his two-piece composition, exactly as he placed it) replaces
  the previous icon in `assets/icon.png.b64` — fitted mechanically,
  not altered.
- Native splash: `assets/splash.png.b64` and `splash-dark.png.b64`
  rebuilt from the owner's splash artwork on pure white (2732×2732,
  white background for the dark variant too).
- Home-screen display name is now "NYC Guide" (owner: the full name
  was getting cut off under the icon) — iOS `CFBundleDisplayName` and
  the Android app/activity labels. The App Store listing name and the
  bundle ID (`com.tesacademy.nycguideprep`) are unchanged.
- Web bundle changes: the in-app splash shows the owner's artwork;
  the Dutch History Pack grows the question bank to 308 and adds
  session question rotation (fresh questions dealt first in every
  mode, repeats only once a pool is exhausted).

## Build 13 — Dec 6, 2026

Web bundle refresh only; native sources and the app icon are unchanged
from build 12. New bundle: 6,373,566 bytes, uploaded to Firebase Storage
Dec 6, 2026, 8:05 PM ET. Changes (owner phone-test feedback on build 12):

- Ad-flow rework: rewarded and section-break ads open straight into the
  ad — no pre-ad explainer pop-up. The between-rounds interstitial now
  fires at the round-completion moment and never on the "back to the
  games" navigation.
- Tap-zoom lock: viewport `maximum-scale=1.0, user-scalable=no` plus
  `touch-action: manipulation` — rapid tapping can no longer zoom the
  web view in or out.
- Bonus Round timer: 15 seconds per question (was 12). Rapid Fire stays
  at 10 seconds.
