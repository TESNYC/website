// Tessa — sendPush (Cloud Function, 2nd gen, HTTPS)
// The one server piece push needs: only a server can encrypt and
// deliver a push payload. The Tower calls this right after writing a
// message's inbox docs, with the Firebase ID token of the signed-in
// admin; the function verifies the caller is Bismark, looks up each
// recipient's saved device in Firestore `devices/{email}`, and fires
// the banner on every channel that device has registered:
//   - Web Push subscription  -> web-push (VAPID_PRIVATE env var)
//   - Android native token   -> FCM via firebase-admin (the function's
//                               own service account; no extra key)
//   - iOS native token       -> APNs direct HTTP/2. The Capacitor
//                               PushNotifications plugin returns the
//                               raw APNs device token (the app carries
//                               no FirebaseMessaging SDK), so FCM cannot
//                               address it; APNs token auth needs an
//                               APNs Auth Key (.p8) from Apple Developer
//                               > Keys, supplied ONLY as runtime env:
//                               APNS_KEY_ID, APNS_TEAM_ID,
//                               APNS_PRIVATE_KEY (PEM, \n-escaped ok).
//                               Until those are set, iOS native sends
//                               count as nativeSkipped — never faked.
// Dead subscriptions/tokens (404/410, Unregistered, BadDeviceToken)
// are cleaned up so routing stays honest. Optional body.eventId
// makes a call idempotent: the same eventId never banners twice.
const { onRequest } = require("firebase-functions/v2/https");
const admin = require("firebase-admin");
const webpush = require("web-push");
const crypto = require("crypto");
const http2 = require("http2");

admin.initializeApp();

const VAPID_PUBLIC = "BJMRR9R39EYkS049jLGCsx4IBueOF7eYACskLYQL0HJe5fUE-h02CrUDkHM6diPTPkDEjusIDyPOhdTRmOO-kyI";
webpush.setVapidDetails("mailto:bismark@traveleventstaffing.com", VAPID_PUBLIC, process.env.VAPID_PRIVATE || "");

const ADMIN_EMAILS = ["bismark@traveleventstaffing.com"];
const APNS_TOPIC = "com.traveleventstaffing.tessa";

/* ---------- APNs (iOS raw device tokens) ---------- */
let apnsJwtCache = { token: "", at: 0 };
function apnsConfigured() {
  return !!(process.env.APNS_KEY_ID && process.env.APNS_TEAM_ID && process.env.APNS_PRIVATE_KEY);
}
function b64url(buf) {
  return Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function apnsJwt() {
  const now = Math.floor(Date.now() / 1000);
  if (apnsJwtCache.token && now - apnsJwtCache.at < 50 * 60) return apnsJwtCache.token;
  const head = b64url(JSON.stringify({ alg: "ES256", kid: process.env.APNS_KEY_ID }));
  const body = b64url(JSON.stringify({ iss: process.env.APNS_TEAM_ID, iat: now }));
  const pem = String(process.env.APNS_PRIVATE_KEY).replace(/\\n/g, "\n");
  const signer = crypto.createSign("SHA256");
  signer.update(head + "." + body);
  const sig = signer.sign({ key: crypto.createPrivateKey(pem), dsaEncoding: "ieee-p1363" });
  apnsJwtCache = { token: head + "." + body + "." + b64url(sig), at: now };
  return apnsJwtCache.token;
}
// Resolves {status, reason}. Production first (TestFlight/App Store);
// a sandbox token answers BadDeviceToken there, so retry sandbox once
// before calling the token dead.
function apnsSendOnce(host, deviceToken, payload) {
  return new Promise((resolve) => {
    let client;
    try { client = http2.connect("https://" + host); }
    catch (e) { resolve({ status: 0, reason: String((e && e.message) || e) }); return; }
    const done = (r) => { try { client.close(); } catch (e) {} resolve(r); };
    client.on("error", (e) => done({ status: 0, reason: String((e && e.message) || e) }));
    const req = client.request({
      ":method": "POST",
      ":path": "/3/device/" + deviceToken,
      "authorization": "bearer " + apnsJwt(),
      "apns-topic": APNS_TOPIC,
      "apns-push-type": "alert",
      "apns-priority": "10",
      "content-type": "application/json"
    });
    let status = 0, data = "";
    req.on("response", (h) => { status = h[":status"] || 0; });
    req.on("data", (c) => { data += c; });
    req.on("end", () => {
      let reason = "";
      try { reason = JSON.parse(data || "{}").reason || ""; } catch (e) {}
      done({ status: status, reason: reason });
    });
    req.on("error", (e) => done({ status: 0, reason: String((e && e.message) || e) }));
    req.setTimeout(10000, () => { try { req.close(); } catch (e) {} done({ status: 0, reason: "timeout" }); });
    req.end(JSON.stringify(payload));
  });
}
async function apnsSend(deviceToken, title, text, url) {
  const payload = { aps: { alert: { title: title, body: text }, sound: "default" }, url: url };
  let r = await apnsSendOnce("api.push.apple.com", deviceToken, payload);
  if (r.reason === "BadDeviceToken") {
    const s = await apnsSendOnce("api.sandbox.push.apple.com", deviceToken, payload);
    if (s.status === 200 || s.status === 410) r = s;
  }
  return r;
}

/* ---------- FCM (Android native tokens) ---------- */
async function fcmSend(token, title, text, url) {
  await admin.messaging().send({
    token: token,
    notification: { title: title, body: text },
    data: { url: String(url || "portal/") },
    android: { priority: "high", notification: { sound: "default" } }
  });
}

exports.sendPush = onRequest({ region: "us-east1", cors: true }, async (req, res) => {
  try {
    if (req.method !== "POST") { res.status(405).json({ error: "POST only" }); return; }
    const auth = req.headers.authorization || "";
    const idToken = auth.indexOf("Bearer ") === 0 ? auth.slice(7) : "";
    if (!idToken) { res.status(401).json({ error: "no token" }); return; }
    const decoded = await admin.auth().verifyIdToken(idToken);
    const caller = (decoded.email || "").toLowerCase();
    if (ADMIN_EMAILS.indexOf(caller) < 0) { res.status(403).json({ error: "admin only" }); return; }

    const body = req.body || {};
    const title = String(body.title || "").slice(0, 120);
    const text = String(body.body || "").slice(0, 300);
    const url = String(body.url || "portal/");
    const emails = Array.isArray(body.emails) ? body.emails.slice(0, 100) : [];
    if (!title || !emails.length) { res.status(400).json({ error: "title + emails required" }); return; }

    // Idempotency: one eventId = one banner round, ever.
    const eventId = String(body.eventId || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 120);
    if (eventId) {
      try {
        await admin.firestore().collection("pushEvents").doc(eventId)
          .create({ at: new Date(), emails: emails.length, title: title });
      } catch (e) {
        if (e && (e.code === 6 || /already exists/i.test(String(e.message || "")))) {
          res.json({ ok: true, deduped: true, sent: 0, nativeSent: 0 });
          return;
        }
        throw e;
      }
    }

    const payload = JSON.stringify({ title: title, body: text, url: url });
    let sent = 0, gone = 0, failed = 0, noSub = 0;
    let nativeSent = 0, nativeGone = 0, nativeFailed = 0, nativeSkipped = 0;
    await Promise.all(emails.map(async (em) => {
      const ref = admin.firestore().collection("devices").doc(String(em).toLowerCase());
      const doc = await ref.get();
      const dev = doc.exists ? (doc.data() || {}) : {};
      const sub = dev.subscription || null;
      const nativeToken = String(dev.nativeToken || "");
      const platform = String(dev.nativePlatform || "").toLowerCase();
      if (!sub && !nativeToken) { noSub++; return; }

      if (sub) {
        try { await webpush.sendNotification(sub, payload); sent++; }
        catch (e) {
          if (e && (e.statusCode === 404 || e.statusCode === 410)) {
            gone++;
            await ref.set({ subscription: admin.firestore.FieldValue.delete(), updatedAt: new Date() }, { merge: true }).catch(() => {});
          } else { failed++; }
        }
      }

      if (nativeToken) {
        const isApns = platform === "ios" || (!platform && /^[0-9a-f]{64}$/i.test(nativeToken));
        try {
          if (isApns) {
            if (!apnsConfigured()) { nativeSkipped++; }
            else {
              const r = await apnsSend(nativeToken, title, text, url);
              if (r.status === 200) nativeSent++;
              else if (r.status === 410 || r.reason === "Unregistered" || r.reason === "BadDeviceToken") {
                nativeGone++;
                await ref.set({ nativeToken: admin.firestore.FieldValue.delete(), nativePlatform: admin.firestore.FieldValue.delete(), updatedAt: new Date() }, { merge: true }).catch(() => {});
              } else { nativeFailed++; console.error("apns", r.status, r.reason); }
            }
          } else {
            await fcmSend(nativeToken, title, text, url);
            nativeSent++;
          }
        } catch (e) {
          const code = String((e && e.code) || "");
          if (/registration-token-not-registered|invalid-registration-token|invalid-argument/i.test(code)) {
            nativeGone++;
            await ref.set({ nativeToken: admin.firestore.FieldValue.delete(), nativePlatform: admin.firestore.FieldValue.delete(), updatedAt: new Date() }, { merge: true }).catch(() => {});
          } else { nativeFailed++; console.error("fcm", code, e && e.message); }
        }
      }
    }));
    res.json({ ok: true, sent: sent, gone: gone, failed: failed, noSub: noSub,
               nativeSent: nativeSent, nativeGone: nativeGone,
               nativeFailed: nativeFailed, nativeSkipped: nativeSkipped });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: String((e && e.message) || e) });
  }
});
