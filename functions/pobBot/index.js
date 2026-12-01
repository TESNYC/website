// pobBot — watches event chat posts for the POB trigger.
// A greeter posts "Name/Time/POB" (e.g. "John Smith/5:56pm/POB") in an
// event chat. If that chat's event has a live board, the bot matches
// the passenger on the board's trip list, marks the trip completed
// (the client's board clears it in real time), and posts a
// confirmation back into the chat as Tessa. No match -> a flag doc
// on the board (the Tower shows it) plus a note in the chat. Clients
// never get email or text; the clearing is the notification.
const { onDocumentCreated } = require("firebase-functions/v2/firestore");
const admin = require("firebase-admin");
admin.initializeApp();
const db = admin.firestore();

const BOT_EMAIL = "tessa@traveleventstaffing.com"; // display identity; Admin SDK writes bypass auth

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

    const boardsSnap = await db.collection("boards").where("chatId", "==", chatId).limit(1).get();
    if (boardsSnap.empty) return; // no live board for this event — nothing to clear
    const boardRef = boardsSnap.docs[0].ref;

    const tripsSnap = await boardRef.collection("trips").get();
    let match = null;
    tripsSnap.forEach((d) => {
      const t = d.data();
      if (!match && t.status !== "completed" &&
          String(t.name || "").trim().toLowerCase() === name.toLowerCase()) match = d;
    });

    const chatRef = db.collection("chats").doc(chatId);
    const say = async (msg) => {
      await chatRef.collection("posts").add({
        fromEmail: BOT_EMAIL, fromName: "Tessa", text: msg,
        createdAt: admin.firestore.FieldValue.serverTimestamp()
      });
      await chatRef.update({ updatedAt: admin.firestore.FieldValue.serverTimestamp() });
    };

    if (match) {
      await match.ref.update({
        status: "completed", pobTime: pobTime,
        pobAt: admin.firestore.FieldValue.serverTimestamp(),
        pobBy: post.fromName || ""
      });
      await say("✓ " + match.data().name + " — POB " + pobTime + " — cleared off the board");
    } else {
      await boardRef.collection("flags").add({
        text: text, fromName: post.fromName || "", fromEmail: post.fromEmail || "",
        reason: "no pending trip with that name on this board",
        createdAt: admin.firestore.FieldValue.serverTimestamp()
      });
      await say("⚠ Tessa: I couldn't find “" + name + "” on the list for this event — check the name and post again. Nothing was cleared.");
    }
  }
);
