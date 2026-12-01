// pobBot — watches event chat posts for the POB trigger.
// CORRECTED DESIGN (Dec 1 2026): the Coordination Google Sheet IS
// the list — there are no board objects. A greeter posts
// "Name/Time/POB" (e.g. "John Smith/5:56pm/POB") in an event chat.
// The bot asks the sync endpoint (botScrub, shared-secret key) to
// stamp that passenger's row on the Coordination sheet with the POB
// time; the client's live page renders only unstamped trips, so the
// ride clears off the list in real time. The bot then confirms in
// the chat as Tessa. No text or email to clients — the clearing is
// the notification. BOT_KEY must match BOT_KEY in the endpoint.
const { onDocumentCreated } = require("firebase-functions/v2/firestore");
const admin = require("firebase-admin");
admin.initializeApp();
const db = admin.firestore();

const BOT_EMAIL = "tessa@traveleventstaffing.com"; // display identity; Admin SDK writes bypass auth
const EXEC_URL = "https://script.google.com/macros/s/AKfycbwF6vA8NZbtkh2DX2OG77QMvk814-ayzmnmkvetkClBnZeRjFyYwCCpRNgYVfexO2igfQ/exec";

exports.pobBot = onDocumentCreated(
  { document: "chats/{chatId}/posts/{postId}", region: "us-east1" },
  async (event) => {
    const snap = event.data;
    if (!snap) return;
    const post = snap.data();
    if (!post || post.fromEmail === BOT_EMAIL) return;
    const text = String(post.text || "").trim();
    const m = text.match(/^(.+?)\s*\/\s*(.+?)\s*\/\s*POB\s*$/i);
    if (!m) return;
    const name = m[1].trim();
    const pobTime = m[2].trim();
    const chatId = event.params.chatId;

    const chatRef = db.collection("chats").doc(chatId);
    const say = async (msg) => {
      await chatRef.collection("posts").add({
        fromEmail: BOT_EMAIL, fromName: "Tessa", text: msg,
        createdAt: admin.firestore.FieldValue.serverTimestamp()
      });
      await chatRef.update({ updatedAt: admin.firestore.FieldValue.serverTimestamp() });
    };

    const chatSnap = await chatRef.get();
    const evName = chatSnap.exists ? String(chatSnap.data().event || "") : "";
    if (!evName) return; // a chat without an event has no coordination list

    let cleared = false;
    try {
      // fetch follows the Apps Script 302 by switching to GET — expected.
      const res = await fetch(EXEC_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "botScrub", key: process.env.BOT_KEY || "", event: evName, name: name, pobTime: pobTime })
      });
      const out = await res.json();
      cleared = !!(out && out.ok);
    } catch (e) {
      cleared = false;
    }

    if (cleared) {
      await say("✓ " + name + " — POB " + pobTime + " — cleared off the list");
    } else {
      await say("⚠ Tessa: I couldn't find " + name + " on the coordination list — nothing was cleared.");
    }
  }
);
