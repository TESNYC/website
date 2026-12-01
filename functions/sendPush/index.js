// Tessa — sendPush (Cloud Function, 2nd gen, HTTPS)
// The one server piece Web Push needs: only a server can encrypt and
// deliver a push payload. The Tower calls this right after writing a
// message's inbox docs, with the Firebase ID token of the signed-in
// admin; the function verifies the caller is Bismark, looks up each
// recipient's saved subscription in Firestore `devices/{email}`, and
// fires the banner. Dead subscriptions (404/410) are cleaned up so
// the router stops treating that device as app-ready.
// VAPID_PRIVATE is a runtime environment variable (never in code).
const { onRequest } = require("firebase-functions/v2/https");
const admin = require("firebase-admin");
const webpush = require("web-push");

admin.initializeApp();

const VAPID_PUBLIC = "BJMRR9R39EYkS049jLGCsx4IBueOF7eYACskLYQL0HJe5fUE-h02CrUDkHM6diPTPkDEjusIDyPOhdTRmOO-kyI";
webpush.setVapidDetails("mailto:bismark@traveleventstaffing.com", VAPID_PUBLIC, process.env.VAPID_PRIVATE || "");

const ADMIN_EMAILS = ["bismark@traveleventstaffing.com"];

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

    const payload = JSON.stringify({ title: title, body: text, url: url });
    let sent = 0, gone = 0, failed = 0, noSub = 0;
    await Promise.all(emails.map(async (em) => {
      const ref = admin.firestore().collection("devices").doc(String(em).toLowerCase());
      const doc = await ref.get();
      const sub = doc.exists ? (doc.data() || {}).subscription : null;
      if (!sub) { noSub++; return; }
      try { await webpush.sendNotification(sub, payload); sent++; }
      catch (e) {
        if (e && (e.statusCode === 404 || e.statusCode === 410)) {
          gone++;
          await ref.set({ subscription: admin.firestore.FieldValue.delete(), updatedAt: new Date() }, { merge: true }).catch(() => {});
        } else { failed++; }
      }
    }));
    res.json({ ok: true, sent: sent, gone: gone, failed: failed, noSub: noSub });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: String((e && e.message) || e) });
  }
});
