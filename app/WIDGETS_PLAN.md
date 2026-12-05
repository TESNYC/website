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

## Drop 2 — iOS widget extension (next build session)
- Add a WidgetKit extension target (bundle id
  com.traveleventstaffing.tessa.widget) to the iOS project with a
  SwiftUI view mirroring the Android layout (black, gold border).
- App Groups capability (group.com.traveleventstaffing.tessa) on
  BOTH bundle ids; entitlement in the app + the extension.
- asc-provision.mjs: create the widget App ID + its App Store
  profile and include it in the archive/export.
Until Drop 2, the iOS plugin write is a safe no-op (no group
defaults exist yet), so nothing breaks on iPhone.
