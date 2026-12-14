# Tessa — Travel Event Staffing native app (Phase 5)

A Capacitor shell around the **live staff portal**. The app does not carry its
own copy of the site: `capacitor.config.json` points `server.url` at
`https://tesnyc.github.io/website/portal/`, so staff always get the current
portal code (the same pages the PWA serves today), the portal's admin routing
sends Bismark to the Command Tower as usual, and a web release is instantly the
app release. `www/` holds only a branded "connecting…" fallback page shown if
the device is offline at launch.

- **App name:** Tessa
- **Bundle ID / applicationId:** `com.traveleventstaffing.tessa`
- **Capacitor:** 9.0.0 · plugins: `@capacitor/push-notifications` 9.0.2,
  `@capacitor/geolocation` 8.2.6 (native push + clock-in geofence)
- **Palette:** black background, gold `--gold #d6a03c` (from the site seal)

## What exists (Dec 1, 2026 scaffold)

- `capacitor.config.json` — appId, appName, server URL, cleartext off.
- `www/index.html` — offline fallback page with the seal.
- `ios/` and `android/` — native projects generated with `npx cap add`
  (iOS uses Swift Package Manager; `npx cap sync` verified clean locally,
  `npx cap doctor`: Android "looking great", iOS blocked only on Xcode not
  existing on this Linux VM — CI covers it, see below).
- Permissions set:
  - **iOS** `Info.plist`: `NSLocationWhenInUseUsageDescription` (+ Always
    variant) = "Tessa uses your location to verify clock-in at your job
    site." iOS has no Info.plist usage string for notifications — the
    permission prompt is runtime; the **Push Notifications capability**
    (entitlement) is added in Xcode once signing exists (enrollment step).
  - **Android** `AndroidManifest.xml`: `ACCESS_FINE_LOCATION`,
    `ACCESS_COARSE_LOCATION`, `POST_NOTIFICATIONS` (plus default INTERNET).
- `assets/` — icon/splash sources rendered from the site seal
  (`assets/logo-black.svg` at the repo root; the seal is a 1442×1442 JPEG
  inside that SVG, extracted and rasterized with Pillow):
  `icon.png` / `logo.png` 1024×1024, `splash.png` / `splash-dark.png`
  2732×2732 (black, seal centered). All native sizes were generated into both
  projects with `npx @capacitor/assets generate`. Regenerate any time with:
  `npm run assets`
- `.github/workflows/app-build.yml` — on any push touching `app/**`:
  Android **debug** build on Ubuntu (Gradle 9.8.2, JDK 21, uploads the APK as
  a workflow artifact) and an iOS **unsigned compile check** on macOS
  (`CODE_SIGNING_ALLOWED=NO`). No secrets required yet. **Status: the file
  is written locally but is NOT in the repo yet** — the GitHub integration
  used for this repo's pushes lacks the `workflows` permission and rejects
  any change under `.github/workflows/` (403 "Resource not accessible by
  integration"). It needs one push from a normal git client (or the
  integration granted the workflows permission) before CI can run.

### A note on binaries in this repo

This repo's push pipeline carries text files only, so the generated binary
artifacts are **not** in git: the `app/assets/*.png` sources, the icon/splash
PNG/WebP files generated inside `ios/`, `android/` and `www/icons/`, and
`android/gradle/wrapper/gradle-wrapper.jar`. They all regenerate from the
committed sources:

```sh
cd app
npm ci            # restores node_modules (and the assets tool)
npm run assets    # re-renders every icon/splash size from assets/
npx cap sync      # copies www + config into both native projects
```

CI does exactly this before building, and builds Android with a
setup-gradle-installed Gradle 9.8.2 instead of `./gradlew` for the same
reason. On a developer machine with a normal git client, committing the
generated PNGs and the wrapper jar later is fine and removes the regen step.

## Blocked on enrollment (nothing else is)

**Apple Developer Program** (Bismark is restarting enrollment; org
verification can take days):

1. Signing identity + provisioning profile for `com.traveleventstaffing.tessa`.
2. **APNs key** (.p8) for native push — upload it to Firebase (project
   `command-tower-72fbf`) so the existing `sendPush` pipeline can deliver via
   FCM/APNs; the web-push (VAPID) path keeps working for the PWA meanwhile.
3. **Push Notifications capability** on the App ID (adds the aps entitlement).
4. **TestFlight**: archive in Xcode (or a signed CI job with the cert +
   profile as secrets), upload to App Store Connect, invite staff testers.
5. Distribution decision already made: **unlisted / Custom App via Apple
   Business Manager** — staff get a private link, the app never appears in
   public search.

**Google Play** ($25 developer account, Bismark's):

1. Create the app listing for `com.traveleventstaffing.tessa`.
2. Signing: Play App Signing + an upload key; then CI can build a signed AAB
   (`gradle bundleRelease`) with the keystore held as CI secrets.
3. Internal testing track for the first staff rollout, then production.

## Exact next steps once enrollment is active

1. In App Store Connect: register the App ID, enable Push Notifications,
   create the APNs key; hand the key + Team ID to the build (Firebase console
   → Cloud Messaging → Apple app configuration).
2. Add signing cert + provisioning profile (repo secrets) and a signed
   TestFlight job to `app-build.yml`; do the same for Play (upload keystore
   secrets + a `bundleRelease` job).
3. On a Mac (or the CI archive): `npm run assets && npx cap sync`, archive,
   upload to TestFlight; Bismark approves the build, staff install via the
   TestFlight / Business Manager link.
4. First-run checks on a real phone: push opt-in prompt, a real push banner
   via `sendPush`, clock-in geofence flag at a job address, portal → Tower
   routing on the admin sign-in.
5. Only then: point staff at the app as the required channel for hours and
   expenses (per the Phase 2 decision), keeping the PWA as the fallback.

Build note (Dec 14, 2026): aps-environment entitlement added for native banners; this push triggers the TestFlight build carrying it.
