/* Tessa messaging — Phase 3 (Nov 30, 2026).
 * One message, two deliveries: every send writes a Firestore inbox
 * doc for each recipient (the app delivery — it also powers seen-by),
 * and recipients with no push subscription on file get the email leg
 * through the sync endpoint's admin sendMail action.
 * Staff see only their own inbox and their own event chats
 * (firestore.rules). Plain local times in staff-facing text — the
 * callers build message bodies with TZHelp.range(s, false). */
window.TessaMsg = (() => {
  let db = null;
  function init(){ if (!db) db = firebase.firestore(); return db; }
  function ts(){ return firebase.firestore.FieldValue.serverTimestamp(); }
  function when(doc){ const t = doc && doc.createdAt; return (t && t.toDate) ? t.toDate() : new Date(); }

  async function hasApp(email){
    try { const d = await init().collection("devices").doc(String(email).toLowerCase()).get(); const v=d.exists?d.data():{}; return !!(v.subscription || v.nativeToken); }
    catch (e) { return false; }
  }

  /* The push SEND leg: a small Cloud Function (functions/sendPush in
   * the repo) does the Web Push encryption Apps Script can't. Called
   * fire-and-forget with the sender's ID token; the function itself
   * verifies the caller is the admin before sending anything. */
  const PUSH_URL = "https://sendpush-114829483097.us-east1.run.app";
  async function callPush_(title, body, emails, url, eventId){
    try {
      const u = window.TowerAuth && window.TowerAuth.user;
      if (!u || !emails.length) return;
      const tok = await u.getIdToken();
      await fetch(PUSH_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": "Bearer " + tok },
        body: JSON.stringify({ title, body, emails, url: url || "portal/",
          eventId: eventId || ("ev" + Date.now().toString(36) + Math.random().toString(36).slice(2, 10)) })
      });
    } catch (e) { console.warn("push call", e); }
  }

  /* Boss alert (v0.54.0 — Bismark: "notifications should be
   * automatic once a staff accepts a job — not an email alert").
   * The Tower session (signed in as the admin) pushes to Bismark's
   * own saved devices, landing on the Tower. No Slack, no email. */
  const BOSS_EMAIL = "bismark@traveleventstaffing.com";
  async function alertBoss(title, body){
    return callPush_(title, body, [BOSS_EMAIL], "tower/");
  }

  /* send({recipients:[{email,name}], kind, title, body, event, shiftId,
   *       chatId, audienceLabel}, sendOpts?) → {sentId, inboxed, emailed}
   * sendOpts.skipEmailLeg: write the inbox docs (and push) but skip the
   * sendMail leg — for sends whose email already went another way
   * (the onboarding packet's attachment email, via the endpoint). */
  /* v0.52.0: sends run under the same spinning-seal "Working…"
   * indicator as TowerSync calls (window.TessaBusy from sync.js,
   * which every messaging page also loads). */
  async function send(opts, sendOpts){
    if (window.TessaBusy) return window.TessaBusy.wrap(sendImpl(opts, sendOpts));
    return sendImpl(opts, sendOpts);
  }
  async function sendImpl(opts, sendOpts){
    const recips = (opts.recipients || []).filter(r => r && r.email);
    if (!recips.length) throw new Error("no recipients with an email on file");
    const d = init();
    const sentRef = await d.collection("sent").add({
      title: opts.title || "", body: opts.body || "", kind: opts.kind || "broadcast",
      audienceLabel: opts.audienceLabel || "", recipients: recips.map(r => r.email),
      createdAt: ts()
    });
    const batch = d.batch();
    recips.forEach(r => {
      batch.set(d.collection("inbox").doc(), {
        toEmail: r.email, toName: r.name || "", kind: opts.kind || "broadcast",
        title: opts.title || "", body: (opts.bodyByEmail && opts.bodyByEmail[String(r.email).toLowerCase()]) || opts.body || "",
        event: opts.event || "", shiftId: opts.shiftId || "", chatId: opts.chatId || "",
        offerId: opts.offerId || "",
        sentId: sentRef.id, read: false, readAt: null, createdAt: ts()
      });
    });
    await batch.commit();
    const flags = await Promise.all(recips.map(r => hasApp(r.email)));
    // Push leg: staff WITH an app subscription get the banner too
    // (fire-and-forget — the inbox doc above is the record either way).
    const pushTos = recips.filter((r, i) => flags[i]).map(r => r.email);
    if (pushTos.length) {
      // Per-recipient bodies (job offers carry each staffer's own
      // pay): group by body so identical texts share one push call.
      if (opts.bodyByEmail) {
        const byBody = {};
        pushTos.forEach(em => { const b = opts.bodyByEmail[String(em).toLowerCase()] || opts.body || ""; (byBody[b] = byBody[b] || []).push(em); });
        Object.keys(byBody).forEach((b, gi) => callPush_(opts.title || "Travel Event Staffing", b, byBody[b], undefined, sentRef.id + "g" + gi));
      } else callPush_(opts.title || "Travel Event Staffing", opts.body || "", pushTos, undefined, sentRef.id);
    }
    // Email leg: only the staff with no app subscription — and only
    // when the caller hasn't already covered email another way.
    const emailTos = (sendOpts && sendOpts.skipEmailLeg) ? [] : recips.filter((r, i) => !flags[i]).map(r => r.email);
    let emailed = 0;
    if (emailTos.length && typeof TowerSync !== "undefined" && TowerSync.sendMail) {
      if (opts.bodyByEmail) {
        const groups = {};
        emailTos.forEach(em => { const b = (opts.bodyByEmail[String(em).toLowerCase()] || opts.body || "") + "\n\n— Travel Event Staffing"; (groups[b] = groups[b] || []).push(em); });
        for (const b of Object.keys(groups)) {
          const res = await TowerSync.sendMail(groups[b], opts.title || "Travel Event Staffing", b);
          emailed += (res && res.sent) || 0;
        }
      } else {
        const res = await TowerSync.sendMail(emailTos, opts.title || "Travel Event Staffing",
          (opts.body || "") + "\n\n— Travel Event Staffing");
        emailed = (res && res.sent) || 0;
      }
    }
    return { sentId: sentRef.id, inboxed: recips.length, emailed, pushed: pushTos.length };
  }

  function watchInbox(email, cb){
    return init().collection("inbox").where("toEmail", "==", email).limit(60)
      .onSnapshot(snap => {
        const rows = snap.docs.map(x => Object.assign({ id: x.id }, x.data()));
        rows.sort((a, b) => when(b) - when(a));
        cb(rows);
      }, err => console.warn("inbox watch", err));
  }

  async function markRead(id){
    await init().collection("inbox").doc(id).update({ read: true, readAt: ts() });
  }

  function watchSent(cb){
    return init().collection("sent").orderBy("createdAt", "desc").limit(30)
      .onSnapshot(snap => cb(snap.docs.map(x => Object.assign({ id: x.id }, x.data()))),
        err => console.warn("sent watch", err));
  }

  async function seenBy(sentId){
    const snap = await init().collection("inbox").where("sentId", "==", sentId).get();
    return snap.docs.map(x => { const v = x.data(); return { name: v.toName, email: v.toEmail, read: !!v.read }; });
  }

  /* ---------- Event group chats (Step B) ---------- */
  function chatIdFor(event, datesLabel){
    return (String(event) + "|" + String(datesLabel)).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  }
  async function ensureChat(c){
    const id = chatIdFor(c.event, c.datesLabel);
    await init().collection("chats").doc(id).set({
      event: c.event, datesLabel: c.datesLabel, members: c.members,
      memberNames: c.memberNames || {}, pinned: c.pinned || {}, updatedAt: ts()
    }, { merge: true });
    return id;
  }
  function watchMyChats(email, cb){
    return init().collection("chats").where("members", "array-contains", email)
      .onSnapshot(snap => cb(snap.docs.map(x => Object.assign({ id: x.id }, x.data()))),
        err => console.warn("chats watch", err));
  }
  function watchPosts(chatId, cb){
    return init().collection("chats").doc(chatId).collection("posts")
      .orderBy("createdAt", "asc").limit(200)
      .onSnapshot(snap => cb(snap.docs.map(x => Object.assign({ id: x.id }, x.data()))),
        err => console.warn("posts watch", err));
  }
  /* Latest posts across ALL chats (v0.64.0, T10): the boss's
   * incoming feed. No orderBy (keeps it index-free); callers sort
   * client-side. chatId is recovered from the document path. */
  function watchRecentPosts(cb){
    return init().collectionGroup("posts").limit(300)
      .onSnapshot(snap => cb(snap.docs.map(x => Object.assign(
        { id: x.id, chatId: (x.ref.parent && x.ref.parent.parent) ? x.ref.parent.parent.id : "" }, x.data()))),
        err => console.warn("recent posts watch", err));
  }
  async function post(chatId, fromEmail, fromName, text){
    const d = init();
    await d.collection("chats").doc(chatId).collection("posts").add({
      fromEmail, fromName, text, createdAt: ts()
    });
    await d.collection("chats").doc(chatId).update({ updatedAt: ts() });
  }

  /* ---------- Direct office thread (v0.46.0) ----------
   * One private thread per staffer with Bismark, on the same chats
   * machinery as the event chats: kind "dm", event "Office". The
   * existing firestore.rules already cover it — a signed-in user
   * may create a chat they are a member of and post in it, and the
   * admin reads everything. The chat doc is created lazily by
   * ensureDmChat (first send), so staff who never write never
   * appear in the Tower's Office Messages list. */
  const ADMIN_EMAIL = "bismark@traveleventstaffing.com";
  function dmChatIdFor(email){
    return "dm-" + String(email || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  }
  async function ensureDmChat(meEmail, meName){
    const email = String(meEmail || "").toLowerCase();
    const id = dmChatIdFor(email);
    const memberNames = {};
    memberNames[email] = meName || email;
    memberNames[ADMIN_EMAIL] = "Bismark Navas";
    await init().collection("chats").doc(id).set({
      kind: "dm", event: "Office", datesLabel: "",
      members: [email, ADMIN_EMAIL], memberNames, updatedAt: ts()
    }, { merge: true });
    return id;
  }

  /* ---------- Web push subscription (Step A.4) ----------
   * Staff opt in from the portal; the subscription lands in
   * devices/{email}, which is what hasApp() checks to route a
   * staffer to push instead of email. iOS only delivers web push
   * to home-screen-installed PWAs (16.4+) — the portal surfaces
   * that plainly. The private VAPID key is NOT in this repo; it
   * lives with the push sender when that leg is built. */
  /* ---------- Job offers (Step C, v0.48.0) ----------
   * Bismark posts an open job to targeted staff (jobOffers/{id});
   * each target answers Accept/Decline in the portal, one response
   * doc per staffer under jobOffers/{id}/responses/{email-lower}.
   * The rules (firestore.rules, v0.48.0 block) keep offers visible
   * only to their targets and responses writable only by their
   * owner — these helpers assume that rules version is PUBLISHED;
   * until it is, the legacy published rule still lets any signed-in
   * user read jobOffers (see the v0.48.0 release notes). */
  async function createOffer(data){
    const ref = await init().collection("jobOffers").add(Object.assign({}, data, { createdAt: ts() }));
    return ref.id;
  }
  function watchAllOffers(cb){
    return init().collection("jobOffers").limit(50)
      .onSnapshot(snap => {
        const rows = snap.docs.map(x => Object.assign({ id: x.id }, x.data()));
        rows.sort((a, b) => when(b) - when(a));
        cb(rows);
      }, err => console.warn("offers watch", err));
  }
  function watchOffersFor(email, cb){
    return init().collection("jobOffers").where("targets", "array-contains", email).limit(50)
      .onSnapshot(snap => {
        const rows = snap.docs.map(x => Object.assign({ id: x.id }, x.data()));
        rows.sort((a, b) => when(b) - when(a));
        cb(rows);
      }, err => console.warn("my offers watch", err));
  }
  function watchOfferResponses(offerId, cb){
    return init().collection("jobOffers").doc(offerId).collection("responses")
      .onSnapshot(snap => cb(snap.docs.map(x => Object.assign({ id: x.id }, x.data()))),
        err => console.warn("offer responses watch", err));
  }
  /* A staffer may read only their OWN response doc (the rules deny
   * a list read of the subcollection), so the portal listens to the
   * single doc instead of the collection. */
  function watchMyOfferResponse(offerId, email, cb){
    return init().collection("jobOffers").doc(offerId).collection("responses")
      .doc(String(email).toLowerCase())
      .onSnapshot(doc => cb(doc.exists ? Object.assign({ id: doc.id }, doc.data()) : null),
        err => console.warn("my offer response watch", err));
  }
  async function respondToOffer(offerId, me, response, extra){
    const email = String(me.email || "").toLowerCase();
    await init().collection("jobOffers").doc(offerId).collection("responses").doc(email)
      .set(Object.assign({ email: me.email, name: me.name || "", response, at: ts() }, extra || {}));
  }
  async function closeOffer(offerId){
    await init().collection("jobOffers").doc(offerId).update({ status: "closed" });
  }
  async function updateOffer(offerId, fields){
    await init().collection("jobOffers").doc(offerId).update(fields || {});
  }
  async function setOfferAssigned(offerId, assigned){
    await init().collection("jobOffers").doc(offerId).update({ assigned: assigned || [] });
  }
  /* Core-first blast (v0.49.0): the Tower computes the widened
   * audience, then this writes the merged targets/targetNames and
   * moves the offer to tier 2 in one update. The Tower sends the
   * offer inbox message to just the newly added people itself. */
  async function blastOffer(offerId, targets, targetNames, payByEmail){
    const upd = { targets: targets || [], targetNames: targetNames || {}, tier: 2 };
    if (payByEmail) upd.payByEmail = payByEmail;
    await init().collection("jobOffers").doc(offerId).update(upd);
  }

  const VAPID_PUBLIC = "BJMRR9R39EYkS049jLGCsx4IBueOF7eYACskLYQL0HJe5fUE-h02CrUDkHM6diPTPkDEjusIDyPOhdTRmOO-kyI";
  function urlB64ToUint8_(s){
    const pad = "=".repeat((4 - (s.length % 4)) % 4);
    const raw = atob((s + pad).replace(/-/g, "+").replace(/_/g, "/"));
    return Uint8Array.from([...raw].map(c => c.charCodeAt(0)));
  }
  function swReg_(){
    /* Bounded service-worker lookup: navigator.serviceWorker.ready can
     * wait forever when the registration failed, which used to leave the
     * portal's notifications box blank (BUG-008). Race it against a
     * 4-second timeout and fall back to any existing registration. */
    const ready = navigator.serviceWorker.ready.catch(() => null);
    const timed = new Promise(res => setTimeout(() => res(null), 4000));
    return Promise.race([ready, timed])
      .then(reg => reg || navigator.serviceWorker.getRegistration())
      .catch(() => null);
  }
  async function currentPush(){
    try {
      if (!("serviceWorker" in navigator) || !("PushManager" in window)) return null;
      const reg = await swReg_();
      if (!reg) return null;
      return await reg.pushManager.getSubscription();
    } catch (e) { return null; }
  }
  async function enablePush(email){
    let reg = await swReg_();
    if (!reg) reg = await navigator.serviceWorker.register(new URL("../sw.js", window.location.href).href);
    let sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToUint8_(VAPID_PUBLIC) });
    await init().collection("devices").doc(String(email).toLowerCase()).set({ subscription: sub.toJSON(), updatedAt: ts() }, { merge: true });
    return sub;
  }

  /* Native app device token (Dec 14, 2026): the Capacitor
   * PushNotifications plugin hands the portal an APNs/FCM token;
   * it lands on the same devices/{email} doc as the Web Push
   * subscription (merge — never clobbers it). */
  async function saveNativePush(email, token, platform){
    if (!token) return;
    await init().collection("devices").doc(String(email).toLowerCase())
      .set({ nativeToken: token, nativePlatform: platform || "", updatedAt: ts() }, { merge: true });
  }

  /* ---------- Shift cancels (v0.60.0) ----------
   * The portal's emergency button writes one record per reported
   * cancel, naming the exact shift the staffer picked. The Tower
   * watches the open ones and re-offers from them. Rules: staff
   * create their own only; admin reads and closes. */
  async function addCancel(data){
    await init().collection("cancels").add(Object.assign({}, data, { createdAt: ts() }));
  }
  function watchCancels(cb){
    return init().collection("cancels").orderBy("createdAt", "desc").limit(50)
      .onSnapshot(snap => cb(snap.docs.map(x => Object.assign({ id: x.id }, x.data()))),
        err => console.warn("cancels watch", err));
  }
  async function setCancelStatus(id, status){
    await init().collection("cancels").doc(id).update({ status, handledAt: ts() });
  }

  return { init, send, hasApp, watchInbox, markRead, watchSent, seenBy,
           chatIdFor, ensureChat, watchMyChats, watchPosts, watchRecentPosts, post, when,
           dmChatIdFor, ensureDmChat,
           createOffer, watchAllOffers, watchOffersFor, watchOfferResponses,
           watchMyOfferResponse, respondToOffer, closeOffer, updateOffer, setOfferAssigned, blastOffer,
           currentPush, enablePush, saveNativePush, alertBoss,
           addCancel, watchCancels, setCancelStatus };
})();
