# NYC Tour Guide License Prep — native builds

Build numbers are assigned in App Store Connect in upload order. The web
game bundle is not carried in this repo: each CI run downloads it from
Firebase Storage (`site-media/app-assets-guide/index.html`), so a build's
content is the bundle live at run time plus the native sources in this
folder.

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
