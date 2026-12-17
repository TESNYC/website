# Android release

Signed release AAB for Google Play is built by the android-release job in .github/workflows/guide-app-build.yml (versionCode 11, versionName 1.1, com.tesacademy.nycguideprep).

Dec 17, 2026: first android-release run (50077735860) failed at Fetch game bundle while the identical step in the debug job succeeded and the Firebase bundle URL returned 200 — transient fetch failure. This file retriggers the workflow.
