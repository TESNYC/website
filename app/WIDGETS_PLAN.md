# TES ONSITE home-screen widgets — plan (Bismark's ask, Dec 4, 2026)

Bismark: "I want little widgets with the app" + "Build both."

Two faces, one widget each platform, data from one snapshot:
- **Boss face** — "IN THE TOWER": how many are working on the shown
  day + first names, and "We owe $X · N shifts".
- **Staff face** — "MY NEXT SHIFT": next shift's day/time/event, and
  "Owed to me: $X · N shifts" (or "All paid up ✓").

## How it works
The portal and Tower web pages already compute everything. After
each data load they call `TessaSnapshot.write({role, title, line1,
line2, line3})` (bridge in tower/sync.js). The native **TessaWidget**
plugin (app/plugins/tessa-widget) stores the JSON where the widget
reads it (Android: SharedPreferences "tessa_widget"; iOS: App Group
defaults) and asks the OS to refresh the placed widgets. Tap a
widget → opens the app. Snapshot refreshes whenever the app runs;
Android also re-reads every 30 min.

## Drop 1 — DONE in code Dec 4 (this commit)
- Web bridge + both snapshot writers (sync.js v=247, portal.js
  v=242, tower.js v=281).
- TessaWidget plugin (Swift + Kotlin), discovered by cap sync on
  both platforms (verified locally).
- **Android widget complete**: TessaWidgetProvider + black/gold
  RemoteViews layout + widget info + manifest receiver.

## Drop 2 — iOS widget extension (BUILT Dec 5, 2026)
- WidgetKit extension target (bundle id
  com.traveleventstaffing.tessa.widget) added to the iOS project:
  SwiftUI view mirroring the Android layout (black #111111, gold
  border, same text colors/sizes), systemSmall + systemMedium,
  timeline re-read every 30 min + reload on every snapshot write.
- **Transport change vs. the original plan:** App Groups turned out
  to be impossible from CI — the App Store Connect API can enable
  the APP_GROUPS capability but cannot attach a specific group to an
  App ID (assignment is Developer-Portal-only; profiles came back
  with an empty application-groups array). The snapshot therefore
  travels through a **shared keychain access group**
  (JXS987CYG7.com.traveleventstaffing.tessa.shared): both App Store
  profiles already carry the team keychain wildcard, so manual CI
  signing covers it with no portal step. The app's entitlements list
  its own default keychain group first, so existing keychain users
  (Face ID enrollment) keep their default group untouched.
- asc-provision.mjs: creates the widget App ID if missing and
  installs a "Tessa CI Widget App Store" profile next to the app's;
  the workflow's ExportOptions maps both bundle ids.
