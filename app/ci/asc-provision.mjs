// Option C: ASC-API-driven manual signing for CI (no registered devices needed).
// Creates (or reuses from the Actions cache) an Apple Distribution certificate,
// installs it into a build keychain, and creates a fresh App Store provisioning
// profile for the app. Uses only Node built-ins + openssl/security CLIs.
import { execFileSync } from "node:child_process";
import { createSign, createPrivateKey } from "node:crypto";
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const KEY_ID = process.env.ASC_API_KEY_ID;
const ISSUER = process.env.ASC_ISSUER_ID;
const KEY_PATH = process.env.ASC_KEY_PATH || "AuthKey.p8";
const BUNDLE_ID = "com.traveleventstaffing.tessa";
const PROFILE_NAME = "Tessa CI App Store";
// Drop 2 (iOS widget): the extension is its own bundle ID and needs its
// own App Store profile alongside the app's.
const TARGETS = [
  { bundleId: BUNDLE_ID, profileName: PROFILE_NAME, createName: "TES ONSITE" },
  { bundleId: "com.traveleventstaffing.tessa.widget", profileName: "Tessa CI Widget App Store", createName: "TES ONSITE Widget" },
];
const DIR = new URL("./signing/", import.meta.url).pathname;
mkdirSync(DIR, { recursive: true });

function sh(cmd, args, opts = {}) {
  return execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...opts });
}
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
async function api(method, path, payload) {
  const res = await fetch("https://api.appstoreconnect.apple.com" + path, {
    method,
    headers: { Authorization: "Bearer " + jwt(), "Content-Type": "application/json" },
    body: payload ? JSON.stringify(payload) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new Error("ASC " + method + " " + path + " -> " + res.status + ": " + text.slice(0, 400));
  return text ? JSON.parse(text) : {};
}

// 1) Certificate: reuse the cached one while Apple still lists it as valid.
let meta = null;
const metaPath = join(DIR, "meta.json");
if (existsSync(metaPath) && existsSync(join(DIR, "dist.key")) && existsSync(join(DIR, "dist.cer"))) {
  try { meta = JSON.parse(readFileSync(metaPath, "utf8")); } catch { meta = null; }
}
const certs = await api("GET", "/v1/certificates?filter[certificateType]=DISTRIBUTION&limit=50");
let active = null;
if (meta) {
  active = (certs.data || []).find(c => c.attributes.serialNumber === meta.serialNumber);
  if (active) console.log("Reusing distribution certificate serial " + meta.serialNumber);
  else console.log("Cached cert " + meta.serialNumber + " not in Apple list: " + (certs.data || []).map(c => c.attributes.serialNumber).join(", "));
}
if (!active) {
  if ((certs.data || []).length >= 2) {
    const oldest = [...certs.data].sort((a, b) => String(a.attributes.expirationDate).localeCompare(String(b.attributes.expirationDate)))[0];
    console.log("Certificate cap reached; revoking oldest serial " + oldest.attributes.serialNumber);
    await api("DELETE", "/v1/certificates/" + oldest.id);
  }
  sh("openssl", ["req", "-new", "-newkey", "rsa:2048", "-nodes", "-keyout", join(DIR, "dist.key"), "-out", join(DIR, "request.csr"), "-subj", "/CN=Tessa CI Distribution/O=Travel Event Staffing LLP/C=US"]);
  const csr = readFileSync(join(DIR, "request.csr"), "utf8");
  const created = await api("POST", "/v1/certificates", { data: { type: "certificates", attributes: { certificateType: "DISTRIBUTION", csrContent: csr } } });
  const der = Buffer.from(created.data.attributes.certificateContent, "base64");
  writeFileSync(join(DIR, "dist.cer"), der);
  meta = { id: created.data.id, serialNumber: created.data.attributes.serialNumber, expirationDate: created.data.attributes.expirationDate };
  writeFileSync(metaPath, JSON.stringify(meta));
  active = created.data;
  console.log("Created distribution certificate serial " + meta.serialNumber);
}

// 2) Profiles: always recreate so they embed the active certificate.
// One per target (app + widget extension); a missing bundle ID is
// created so CI is self-sufficient on a fresh ASC account state.
const profDir = join(homedir(), "Library", "MobileDevice", "Provisioning Profiles");
mkdirSync(profDir, { recursive: true });
for (const t of TARGETS) {
  const found = await api("GET", "/v1/bundleIds?filter[identifier]=" + encodeURIComponent(t.bundleId) + "&limit=5");
  let bundleRes = (found.data || [])[0];
  if (!bundleRes) {
    const created = await api("POST", "/v1/bundleIds", {
      data: { type: "bundleIds", attributes: { identifier: t.bundleId, name: t.createName, platform: "IOS" } },
    });
    bundleRes = created.data;
    console.log("Created bundle ID " + t.bundleId);
  }
  const profiles = await api("GET", "/v1/profiles?filter[name]=" + encodeURIComponent(t.profileName) + "&limit=10");
  for (const p of profiles.data || []) {
    console.log("Deleting stale profile " + p.id);
    await api("DELETE", "/v1/profiles/" + p.id);
  }
  const prof = await api("POST", "/v1/profiles", {
    data: {
      type: "profiles",
      attributes: { name: t.profileName, profileType: "IOS_APP_STORE" },
      relationships: {
        bundleId: { data: { type: "bundleIds", id: bundleRes.id } },
        certificates: { data: [{ type: "certificates", id: active.id }] },
      },
    },
  });
  writeFileSync(join(profDir, prof.data.attributes.uuid + ".mobileprovision"), Buffer.from(prof.data.attributes.profileContent, "base64"));
  console.log("Installed profile " + t.profileName + " (" + prof.data.attributes.uuid + ")");
}

// 3) Keychain: build.keychain-db with the cert + private key.
const KC = "build.keychain-db";
const PW = "tessa-ci-build";
try { sh("security", ["delete-keychain", KC]); } catch {}
sh("security", ["create-keychain", "-p", PW, KC]);
sh("security", ["set-keychain-settings", "-lut", "21600", KC]);
sh("security", ["unlock-keychain", "-p", PW, KC]);
const list = sh("security", ["list-keychains", "-d", "user"]);
if (!list.includes(KC)) sh("security", ["list-keychains", "-d", "user", "-s", KC, "login.keychain-db"]);
sh("openssl", ["x509", "-inform", "DER", "-in", join(DIR, "dist.cer"), "-out", join(DIR, "dist.pem")]);
try {
  sh("openssl", ["pkcs12", "-export", "-legacy", "-inkey", join(DIR, "dist.key"), "-in", join(DIR, "dist.pem"), "-out", join(DIR, "dist.p12"), "-passout", "pass:" + PW]);
} catch (e) {
  sh("openssl", ["pkcs12", "-export", "-certpbe", "PBE-SHA1-3DES", "-keypbe", "PBE-SHA1-3DES", "-macalg", "sha1", "-inkey", join(DIR, "dist.key"), "-in", join(DIR, "dist.pem"), "-out", join(DIR, "dist.p12"), "-passout", "pass:" + PW]);
}
sh("security", ["import", join(DIR, "dist.p12"), "-k", KC, "-P", PW, "-T", "/usr/bin/codesign"]);
sh("security", ["set-key-partition-list", "-S", "apple-tool:,apple:", "-s", "-k", PW, KC]);
console.log("Keychain ready with distribution identity.");
