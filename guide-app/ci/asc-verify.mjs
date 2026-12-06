// Post-upload check: find the App Store Connect app for this bundle ID and
// report the newest build's processingState. Exits 0 when a build is VALID,
// 3 when the app record does not exist yet, 4 while still processing.
import { createSign, createPrivateKey } from "node:crypto";
import { readFileSync } from "node:fs";

const KEY_ID = process.env.ASC_API_KEY_ID;
const ISSUER = process.env.ASC_ISSUER_ID;
const KEY_PATH = process.env.ASC_KEY_PATH || "AuthKey.p8";
const BUNDLE_ID = "com.tesacademy.nycguideprep";
const EXPECTED_BUILD = process.env.EXPECTED_BUILD || "";

function b64url(buf) {
  return Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function jwt() {
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ alg: "ES256", kid: KEY_ID, typ: "JWT" }));
  const body = b64url(JSON.stringify({ iss: ISSUER, iat: now, exp: now + 1200, aud: "appstoreconnect-v1" }));
  const signer = createSign("SHA256");
  signer.update(head + "." + body);
  const sig = signer.sign({ key: createPrivateKey(readFileSync(KEY_PATH, "utf8")), dsaEncoding: "ieee-p1363" });
  return head + "." + body + "." + b64url(sig);
}
async function api(path) {
  const res = await fetch("https://api.appstoreconnect.apple.com" + path, {
    headers: { Authorization: "Bearer " + jwt() },
  });
  const text = await res.text();
  if (!res.ok) throw new Error("ASC GET " + path + " -> " + res.status + ": " + text.slice(0, 300));
  return JSON.parse(text);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const apps = await api("/v1/apps?filter[bundleId]=" + encodeURIComponent(BUNDLE_ID) + "&limit=5");
const app = (apps.data || [])[0];
if (!app) {
  console.log("NO_APP_RECORD: no App Store Connect app exists for " + BUNDLE_ID + " yet. Create it in App Store Connect (My Apps > + > New App), then re-run this workflow; the upload step will deliver the build.");
  process.exit(3);
}
console.log("App record: " + app.attributes.name + " (" + app.id + ")");

for (let attempt = 1; attempt <= 20; attempt++) {
  const builds = await api("/v1/builds?filter[app]=" + app.id + "&sort=-uploadedDate&limit=5&fields[builds]=version,processingState,uploadedDate");
  const list = builds.data || [];
  const match = EXPECTED_BUILD ? list.find((b) => b.attributes.version === EXPECTED_BUILD) : list[0];
  if (match) {
    console.log("Build " + match.attributes.version + " uploaded " + match.attributes.uploadedDate + " processingState=" + match.attributes.processingState + " id=" + match.id);
    if (match.attributes.processingState === "VALID") process.exit(0);
    if (match.attributes.processingState === "INVALID" || match.attributes.processingState === "FAILED") process.exit(5);
  } else {
    console.log("No matching build visible yet (attempt " + attempt + ").");
  }
  await sleep(60000);
}
console.log("Build still processing after polling window.");
process.exit(4);
