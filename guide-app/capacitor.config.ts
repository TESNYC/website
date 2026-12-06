import type { CapacitorConfig } from '@capacitor/cli';

// NOTE: appId is DECIDED (owner, Dec 6, 2026): "com.tesacademy.nycguideprep".
// Family pattern for the future apps: com.tesacademy.nolaguideprep (New
// Orleans) and com.tesacademy.practicum. Still to be registered in App Store
// Connect / Google Play Console at first store build — the bundle ID cannot
// be changed after first submission.
// NOTE: appName is the FINAL store name (owner decision, Dec 6, 2026):
// "NYC Tour Guide License Prep" — chosen for store search. Subtitle:
// "Sightseeing Guide Exam". Changing appName is safe; changing appId is not.
const config: CapacitorConfig = {
  appId: 'com.tesacademy.nycguideprep',
  appName: 'NYC Tour Guide License Prep',
  webDir: 'www',
};

export default config;
