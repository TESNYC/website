/* Command Tower — Google Sheets sync adapter
 *
 * Master Hours For Staff stays the source of truth for shifts & payroll.
 * The Tower NEVER keeps its own copy of payroll math:
 *   total       = hours * rate + balanceToMin        (sheet column L formula)
 *   daily total = total + expenses                   (sheet column O formula)
 *
 * Modes:
 *  - "demo": built-in sample rows + browser-local edits. Used until the live
 *    endpoint is connected. The header badge shows DEMO so it can never be
 *    mistaken for real payroll.
 *  - "live": talks to SYNC.endpoint — an Apps Script web app
 *    (apps-script/Code.gs in this repo) that reads/writes the sheet.
 *    Every call carries a Firebase ID token; the endpoint verifies it
 *    server-side and only serves admins. Contract: docs/SYNC-CONTRACT.md.
 *
 * Sheet columns (2026 tab, A..R):
 * Last, First, Month, Day, Year, Event, Start, End, Job, Hours, Pay Rate,
 * Total(formula), Expenses, Balance to Min, Daily Total(formula),
 * Event Total(formula), Paid date, Shift ID
 */
const SYNC = {
  mode: "live",            // LIVE since 2026-11-29 — endpoint deployed (Apps Script "TES Command Tower Sync" v1)
  endpoint: "https://script.google.com/macros/s/AKfycbwF6vA8NZbtkh2DX2OG77QMvk814-ayzmnmkvetkClBnZeRjFyYwCCpRNgYVfexO2igfQ/exec",
  sheetId: "1Fbr7E1tPAG6LGBaztDwziTcZ_g9CFtbwAlnQdvI9AKo", // Master Hours For Staff
  coordinationSheetId: "1-8CtcMGxoRaNhF8PDgx3AK57Kyqt5l05a68aQJgVeUc",
  yearTab: "2026"
};

/* ---------- Global "working" indicator (v0.52.0) ----------
 * Bismark's request (Dec 1, 2026): whenever any action is processing
 * on the back-end pages, show that Tessa is working — not stuck.
 * The site seal spins in a small pill at the CENTER of the screen
 * (v0.53.0 — Bismark: nobody looks at the top after tapping), like
 * the logo spin on the public homepage. Reference-counted: the pill
 * shows only while at least one operation is in flight, and only
 * after ~150 ms so fast calls never flicker. Element + styles are
 * injected from here so every page that loads sync.js gets it with
 * no HTML/CSS changes. window.TessaBusy = { show, hide, wrap }.
 *
 * Dec 4, 2026 (Bismark's screenshot): the seal rendered at 140px —
 * a billboard covering the Tower cards — with no visible label.
 * The medallion is now 72px with a "Working…" label beside it, and
 * the last-resort auto-hide cap is 45 s: every sync request now has
 * its own 30 s timeout (below), so a call always settles — and
 * dismisses this pill — before the cap is ever reached.
 *
 * Dec 4, 2026 (later, Bismark's second screenshot): the pill floated
 * OVER the privacy cover's Face ID dialog — two seals on one screen.
 * The pill's z-index is now 8000, BELOW the privacy cover (9000) and
 * the boot screen (8500, below): while either black screen is up the
 * pill is hidden beneath it. The pill remains what it was always
 * meant to be — the indicator for mid-session operations (saving a
 * shift, mark paid) once a page has loaded. */
window.TessaBusy = window.TessaBusy || (() => {
  let count = 0, timer = null, el = null, capTimer = null, suppressed = 0;
  function logoUrl(){
    try {
      let src = (document.currentScript && document.currentScript.src) || "";
      if (!src || src.indexOf("sync.js") < 0) {
        const tags = document.getElementsByTagName("script");
        for (let i = 0; i < tags.length; i++) if (tags[i].src && tags[i].src.indexOf("sync.js") >= 0) { src = tags[i].src; break; }
      }
      if (src) return new URL("../assets/tes-logo.svg", src).href;
    } catch (e) { /* fall through to the relative path */ }
    return "../assets/tes-logo.svg";
  }
  function ensure(){
    if (el && document.body && document.body.contains(el)) return el;
    if (!document.getElementById("tessa-busy-style")) {
      const st = document.createElement("style");
      st.id = "tessa-busy-style";
      st.textContent =
        "#tessa-busy{position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);" +
        "z-index:8000;pointer-events:none;display:flex;align-items:center;gap:10px;" +
        "background:rgba(10,10,10,.93);border:1px solid #d6a03c;border-radius:999px;" +
        "padding:8px 20px 8px 8px;box-shadow:0 4px 18px rgba(0,0,0,.45);opacity:0;transition:opacity .18s ease}" +
        "#tessa-busy.tessa-busy-on{opacity:1;transform:translate(-50%,-50%)}" +
        "#tessa-busy .tessa-busy-seal{position:relative;width:72px;height:72px;flex:0 0 auto}" +
        "#tessa-busy .tessa-busy-seal img{width:72px;height:72px;display:block;border-radius:50%}" +
        "#tessa-busy .tessa-busy-seal::after{content:'';position:absolute;inset:-6px;border-radius:50%;border:3px solid rgba(214,160,60,.22);border-top-color:#f7d57b;animation:tessa-busy-spin 1.6s linear infinite}" +
        "#tessa-busy .tessa-busy-label{color:#f7d57b;font-size:15px;font-weight:600;letter-spacing:.02em;white-space:nowrap}" +
        "@keyframes tessa-busy-spin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}";
      (document.head || document.documentElement).appendChild(st);
    }
    el = document.getElementById("tessa-busy");
    if (!el) {
      el = document.createElement("div");
      el.id = "tessa-busy";
      el.setAttribute("role", "status");
      el.setAttribute("aria-label", "Working");
      const sealWrap = document.createElement("span");
      sealWrap.className = "tessa-busy-seal";
      const img = document.createElement("img");
      img.src = logoUrl();
      img.alt = "";
      sealWrap.appendChild(img);
      el.appendChild(sealWrap);
      const label = document.createElement("span");
      label.className = "tessa-busy-label";
      label.textContent = "Working…";
      el.appendChild(label);
    }
    if (document.body) document.body.appendChild(el);
    else document.addEventListener("DOMContentLoaded", () => { if (el && !el.isConnected) document.body.appendChild(el); });
    return el;
  }
  function show(){
    count++;
    if (count === 1 && !timer) {
      timer = setTimeout(() => { timer = null; if (count > 0) { ensure().classList.add("tessa-busy-on"); if (!capTimer) capTimer = setTimeout(() => { capTimer = null; count = 0; if (el) el.classList.remove("tessa-busy-on"); }, 45000); } }, 150);
    }
  }
  function hide(){
    count = Math.max(0, count - 1);
    if (count === 0) {
      if (timer) { clearTimeout(timer); timer = null; }
      if (capTimer) { clearTimeout(capTimer); capTimer = null; }
      if (el) el.classList.remove("tessa-busy-on");
    }
  }
  function wrap(p){
    if (suppressed > 0) return Promise.resolve(p);
    show();
    return Promise.resolve(p).then(
      v => { hide(); return v; },
      e => { hide(); throw e; }
    );
  }
  /* Quiet background work (Dec 16, Bismark: Mark paid "takes a while
   * to update"): optimistic UI already showed the result, so the
   * endpoint/sheet/Xero/notification sync runs with NO seal spinner. */
  async function quiet(fn){
    suppressed++;
    try { return await fn(); } finally { suppressed--; }
  }
  return { show, hide, wrap, quiet };
})();

/* ---------- Initial-load black screen (Dec 4, 2026) ----------
 * Bismark, after the busy-pill fix: the pill was right-sized, but he
 * still had to watch the Tower's cards sit half-loaded behind it —
 * "Loading…", dashes — and the pill could even float over the Face
 * ID privacy cover. His words: "I don't want to see this. It should
 * be black screen like the second picture."
 *
 * So a page's INITIAL data load now happens behind this screen: a
 * full-viewport, fully OPAQUE black screen in the privacy-cover
 * style — the TES seal (with the working ring), one "Working…"
 * label, nothing else. No cards, no dashes, no pill. When the load
 * completes, the screen lifts and the fully populated page appears
 * at once. If the load fails or times out, the error and a Retry
 * button appear ON this screen — dead cards are never revealed
 * behind an error.
 *
 * Z-order (the whole point): privacy cover 9000 (supreme) > this
 * boot screen 8500 > busy pill 8000 > page. While the cover is up,
 * neither the pill nor this screen can show above it; while this
 * screen is up, the pill works invisibly beneath it.
 * window.TessaBoot = { show, hide, error, isUp }. Consumers pair
 * show() with hide() on success, or error(msg, retryFn) on failure. */
window.TessaBoot = window.TessaBoot || (() => {
  let el = null, msgEl = null, retryFn = null, up = false;
  function logoUrl(){
    try {
      let src = (document.currentScript && document.currentScript.src) || "";
      if (!src || src.indexOf("sync.js") < 0) {
        const tags = document.getElementsByTagName("script");
        for (let i = 0; i < tags.length; i++) if (tags[i].src && tags[i].src.indexOf("sync.js") >= 0) { src = tags[i].src; break; }
      }
      if (src) return new URL("../assets/tes-logo.svg", src).href;
    } catch (e) { /* fall through to the relative path */ }
    return "../assets/tes-logo.svg";
  }
  function ensure(){
    if (el && document.body && document.body.contains(el)) return el;
    if (!document.getElementById("tessa-boot-style")) {
      const st = document.createElement("style");
      st.id = "tessa-boot-style";
      st.textContent =
        "#tessa-boot{position:fixed;inset:0;background:#000;background-color:#000;z-index:8500;display:none;" +
        "flex-direction:column;align-items:center;justify-content:center;gap:20px;padding:24px}" +
        "#tessa-boot.tessa-boot-on{display:flex}" +
        "#tessa-boot .tessa-boot-seal{position:relative;width:96px;height:96px;flex:0 0 auto}" +
        "#tessa-boot .tessa-boot-seal img{width:96px;height:96px;display:block;border-radius:50%}" +
        "#tessa-boot .tessa-boot-seal::after{content:'';position:absolute;inset:-7px;border-radius:50%;border:3px solid rgba(214,160,60,.22);border-top-color:#f7d57b;animation:tessa-boot-spin 1.6s linear infinite}" +
        "#tessa-boot .tessa-boot-label{color:#f7d57b;font-size:17px;font-weight:600;letter-spacing:.02em}" +
        "#tessa-boot .tessa-boot-error{display:none;flex-direction:column;align-items:center;gap:16px;max-width:430px;text-align:center}" +
        "#tessa-boot.tessa-boot-failed .tessa-boot-error{display:flex}" +
        "#tessa-boot.tessa-boot-failed .tessa-boot-label{display:none}" +
        "#tessa-boot .tessa-boot-msg{color:#f0f0f0;font-size:15px;line-height:1.5}" +
        "#tessa-boot .tessa-boot-retry{background:#d6a03c;color:#000;border:0;border-radius:8px;padding:11px 32px;font-size:15px;font-weight:700;cursor:pointer}" +
        "@keyframes tessa-boot-spin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}";
      (document.head || document.documentElement).appendChild(st);
    }
    el = document.getElementById("tessa-boot");
    if (!el) {
      el = document.createElement("div");
      el.id = "tessa-boot";
      el.setAttribute("role", "status");
      el.setAttribute("aria-label", "Loading");
      const sealWrap = document.createElement("span");
      sealWrap.className = "tessa-boot-seal";
      const img = document.createElement("img");
      img.src = logoUrl();
      img.alt = "";
      sealWrap.appendChild(img);
      el.appendChild(sealWrap);
      const label = document.createElement("span");
      label.className = "tessa-boot-label";
      label.textContent = "Working…";
      el.appendChild(label);
      const err = document.createElement("div");
      err.className = "tessa-boot-error";
      msgEl = document.createElement("div");
      msgEl.className = "tessa-boot-msg";
      err.appendChild(msgEl);
      const rb = document.createElement("button");
      rb.type = "button";
      rb.className = "tessa-boot-retry";
      rb.textContent = "Retry";
      rb.addEventListener("click", () => { const f = retryFn; show(); if (f) f(); });
      err.appendChild(rb);
      el.appendChild(err);
    } else {
      msgEl = el.querySelector(".tessa-boot-msg");
    }
    if (document.body) document.body.appendChild(el);
    else document.addEventListener("DOMContentLoaded", () => { if (el && !el.isConnected) document.body.appendChild(el); });
    return el;
  }
  function show(){
    ensure();
    el.classList.remove("tessa-boot-failed");
    el.classList.add("tessa-boot-on");
    up = true;
  }
  function hide(){
    if (el) el.classList.remove("tessa-boot-on");
    up = false;
  }
  function error(msg, onRetry){
    ensure();
    if (msgEl) msgEl.textContent = msg;
    retryFn = onRetry || null;
    el.classList.add("tessa-boot-on");
    el.classList.add("tessa-boot-failed");
    up = true;
  }
  return { show, hide, error, isUp: () => up };
})();

/* ---------- On-device data cache (Dec 4, 2026 — the speed fix) ----------
 * Measured before building this (Dec 4, from the build VM): a bare
 * no-op request to the sync endpoint takes 2.5–3.3 s round trip and
 * the public board action 3.6–4.2 s — the Apps Script front door
 * (redirect + spin-up) dominates before any sheet work starts, and
 * the 2026 shifts payload is 369 rows / ~125 KB of JSON on top. A
 * cold network load therefore cannot reliably beat Bismark's
 * 5-second bar, so the everyday path no longer waits on it:
 *
 * After a successful load, the dataset is cached on the device
 * (localStorage, tagged with the owner's email + a timestamp). The
 * next sign-in FOR THE SAME USER paints the complete cached dataset
 * at once — never partial data — and refreshes in the background;
 * the pages label cached data with its "as of" time until the
 * refresh lands. A failed refresh keeps the cached data and says so.
 *
 * Privacy rules (the cache holds payroll, so they are strict):
 *  - It is only ever READ after Firebase auth has confirmed the
 *    signed-in user, and only when the entry's email matches that
 *    user. A different user's leftover entry is purged on sight.
 *  - A DELIBERATE sign-out (the Sign out button — TowerAuth.signOut
 *    in auth.js) wipes it: payroll must not survive sign-out on a
 *    shared device. The app lock / cold-open gate sign the session
 *    out WITHOUT going through that path, so the cache survives a
 *    lock — it sits behind the same Face ID / password re-entry as
 *    the Keychain credentials, is never rendered before a deliberate
 *    sign-in, and is purged the moment a different user signs in.
 *  - Every successful endpoint WRITE that can change shift data
 *    busts it (see the wrap at the bottom of this file), so a number
 *    Bismark just changed is never repainted from a stale cache.
 * window.TessaCache = { get, set, drop, wipe } */
window.TessaCache = window.TessaCache || (() => {
  const PREFIX = "tesCache.v1.";
  function get(name) {
    try {
      const raw = localStorage.getItem(PREFIX + name);
      if (!raw) return null;
      const e = JSON.parse(raw);
      if (!e || typeof e.at !== "number" || !e.email || !("data" in e)) return null;
      return e;
    } catch (err) { return null; }
  }
  function set(name, email, data) {
    try {
      localStorage.setItem(PREFIX + name, JSON.stringify({
        email: String(email || "").toLowerCase(), at: Date.now(), data
      }));
    } catch (err) { /* storage full or blocked — the cache is an optimization, never a failure */ }
  }
  function drop(name) { try { localStorage.removeItem(PREFIX + name); } catch (err) { /* ignore */ } }
  function wipe() { drop("towerShifts"); drop("myShifts"); }
  return { get, set, drop, wipe };
})();

/* OWED RULE (verified with Bismark 2026-11-29): in Master Hours, a shift is
   OWED when its whole row is highlighted pale yellow (sheet color
   rgb 1, 0.95, 0.8). The Paid date column alone does NOT decide it.
   In live mode the endpoint returns "owed": true/false per row from the
   row's background color. In demo mode the flag is set on the sample rows. */

/* Sample rows mirror the real sheet's shape so the layout can be reviewed.
   They are NOT real payroll. Real rows load in live mode. */
const SAMPLE_SHIFTS = [
  {shiftId:"DEMO-001",last:"Barra",first:"Joseph",month:"November",day:11,year:2026,event:"UFC 322",start:"10:00 AM",end:"10:00 PM",job:"Airport Greeter JFK",hours:12,rate:30,expenses:0,balanceToMin:0,paidDate:"",owed:true,city:"New York City"},
  {shiftId:"DEMO-002",last:"Barra",first:"Joseph",month:"November",day:12,year:2026,event:"UFC 322",start:"10:00 AM",end:"11:00 PM",job:"Airport Greeter JFK",hours:13,rate:30,expenses:0,balanceToMin:0,paidDate:"",owed:true,city:"New York City"},
  {shiftId:"DEMO-003",last:"Anvarov",first:"Shock",month:"October",day:8,year:2026,event:"Crystal Symphony",start:"8:00 AM",end:"5:00 PM",job:"Hospitality",hours:9,rate:60,expenses:50,balanceToMin:0,paidDate:"2026-10-20",owed:false,city:"Boston"}
];

function shiftTotal(s){ if (typeof s.total === "number" && s.total) return s.total; return (Number(s.hours)||0)*(Number(s.rate)||0)+(Number(s.balanceToMin)||0); }
function shiftDaily(s){ if (typeof s.dailyTotal === "number" && s.dailyTotal) return s.dailyTotal; return shiftTotal(s)+(Number(s.expenses)||0); }
function shiftDate(s){
  const m = ["January","February","March","April","May","June","July","August","September","October","November","December"].indexOf(s.month);
  return new Date(Number(s.year), m < 0 ? 0 : m, Number(s.day));
}

/* Every endpoint call carries a hard 30-second ceiling (Dec 4, 2026).
 * Before this, a stalled Apps Script request left the Tower sitting
 * on "Loading…" forever — the busy seal up, the cards never painted,
 * no error, no way out short of killing the app. Now a stall fails
 * like any other error: the busy seal dismisses and the caller shows
 * its plain error state (the Tower's load shows a Retry button). */
const SYNC_TIMEOUT_MS = 30000;
async function syncFetch_(url, opts){
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), SYNC_TIMEOUT_MS);
  try { return await fetch(url, Object.assign({}, opts || {}, { signal: ctrl.signal })); }
  catch (e) {
    if (e && e.name === "AbortError") throw new Error("the sync took too long (over 30 seconds) — check your connection and try again");
    throw e;
  } finally { clearTimeout(t); }
}

const TowerSync = {
  async _token(){
    if (window.TowerAuth) { await window.TowerAuth.ready; return await window.TowerAuth.getIdToken(); }
    return "";
  },
  async loadShifts(){
    if (SYNC.mode === "live") {
      const token = await this._token();
      if (!token) throw new Error("Sign in first — live payroll only loads for a signed-in admin.");
      const r = await syncFetch_(SYNC.endpoint + "?action=shifts&tab=" + encodeURIComponent(SYNC.yearTab) + "&token=" + encodeURIComponent(token));
      if (!r.ok) throw new Error("Sync endpoint returned " + r.status);
      const data = await r.json();
      if (data && data.error) throw new Error("Sync endpoint: " + data.error + (data.detail ? " — " + data.detail : ""));
      return data;
    }
    const saved = localStorage.getItem("tes-tower-demo-shifts");
    return saved ? JSON.parse(saved) : JSON.parse(JSON.stringify(SAMPLE_SHIFTS));
  },
  async loadMyShifts(){
    // Staff Portal: the endpoint returns ONLY the signed-in staffer's rows
    // (their email must be linked in the sheet's "Staff Logins" tab).
    const token = await this._token();
    if (!token) throw new Error("Sign in first.");
    const r = await syncFetch_(SYNC.endpoint + "?action=myshifts&tab=" + encodeURIComponent(SYNC.yearTab) + "&token=" + encodeURIComponent(token));
    if (!r.ok) throw new Error("Sync endpoint returned " + r.status);
    const data = await r.json();
    if (data && data.error) throw new Error("Sync endpoint: " + data.error + (data.detail ? " — " + data.detail : ""));
    return data; // {linked, admin?, name?, shifts:[...]}
  },
  async saveShift(shift){
    if (SYNC.mode === "live") {
      const token = await this._token();
      if (!token) throw new Error("Sign in first.");
      // text/plain keeps this a "simple request" (no CORS preflight) for Apps Script.
      const r = await syncFetch_(SYNC.endpoint, {method:"POST", headers:{"Content-Type":"text/plain"},
        body: JSON.stringify({action:"saveShift", token, tab: SYNC.yearTab, shift})});
      if (!r.ok) throw new Error("Sync endpoint returned " + r.status);
      const data = await r.json();
      if (data && data.error) throw new Error("Sync endpoint: " + data.error + (data.detail ? " — " + data.detail : ""));
      return data; // endpoint returns the row read back from the sheet for verification
    }
    const all = await this.loadShifts();
    const i = all.findIndex(s => s.shiftId === shift.shiftId);
    if (i >= 0) all[i] = shift; else all.push(shift);
    localStorage.setItem("tes-tower-demo-shifts", JSON.stringify(all));
    return shift;
  },
  async markPaid(last, first){
    // One tap after paying at the bank: the endpoint sets today's Paid
    // date and clears the yellow highlight on every owed row for this
    // person, then reports how many rows it marked.
    const token = await this._token();
    if (!token) throw new Error("Sign in first.");
    const r = await syncFetch_(SYNC.endpoint, {method:"POST", headers:{"Content-Type":"text/plain"},
      body: JSON.stringify({action:"markPaid", token, tab: SYNC.yearTab, last, first})});
    if (!r.ok) throw new Error("Sync endpoint returned " + r.status);
    const data = await r.json();
    if (data && data.error) throw new Error("Sync endpoint: " + data.error + (data.detail ? " — " + data.detail : ""));
    return data; // {marked, paidDate, name, remainingOwed}
  },
  async cancelShift(shiftId){
    // Cancel a shift (v0.62.0): the endpoint deletes the Master Hours
    // row outright, so the shift disappears from the staffer's portal,
    // Who's Working, the calendar feeds and Who We Owe at once. The
    // Tower notifies the staffer itself after the delete lands.
    // A row with a Paid date is a pay record — the endpoint refuses.
    const token = await this._token();
    if (!token) throw new Error("Sign in first.");
    const r = await syncFetch_(SYNC.endpoint, {method:"POST", headers:{"Content-Type":"text/plain"},
      body: JSON.stringify({action:"cancelShift", token, tab: SYNC.yearTab, shiftId})});
    if (!r.ok) throw new Error("Sync endpoint returned " + r.status);
    const data = await r.json();
    if (data && data.error) throw new Error("Sync endpoint: " + data.error + (data.detail ? " — " + data.detail : ""));
    return data; // {ok, cancelled:{last, first, event, shiftId}}
  },
  async _post(body){
    const token = await this._token();
    if (!token) throw new Error("Sign in first.");
    const r = await syncFetch_(SYNC.endpoint, {method:"POST", headers:{"Content-Type":"text/plain"},
      body: JSON.stringify(Object.assign({token, tab: SYNC.yearTab}, body))});
    if (!r.ok) throw new Error("Sync endpoint returned " + r.status);
    const data = await r.json();
    if (data && data.error) throw new Error("Sync endpoint: " + data.error + (data.detail ? " — " + data.detail : ""));
    return data;
  },
  async _get(params){
    const token = await this._token();
    if (!token) throw new Error("Sign in first.");
    const qs = Object.keys(params).map(k => k + "=" + encodeURIComponent(params[k])).join("&");
    const r = await syncFetch_(SYNC.endpoint + "?" + qs + "&token=" + encodeURIComponent(token));
    if (!r.ok) throw new Error("Sync endpoint returned " + r.status);
    const data = await r.json();
    if (data && data.error) throw new Error("Sync endpoint: " + data.error + (data.detail ? " — " + data.detail : ""));
    return data;
  },
  async submitExpense(payload){
    // Staff: {shiftId, date, amount, reason, note, fileName, fileMime, fileData}
    return this._post(Object.assign({action:"submitExpense"}, payload));
  },
  async loadMyExpenses(){ return this._get({action:"myexpenses"}); },
  async submitDocument(payload){
    // Staff: {docType, note, fileName, fileMime, fileData} — onboarding files.
    return this._post(Object.assign({action:"submitDocument"}, payload));
  },
  async loadMyDocuments(){ return this._get({action:"mydocuments"}); },
  async loadMyDocumentFile(row){ return this._get({action:"mydocfile", row: row}); },
  async loadPacketForm(item){ return this._get({action:"packetform", item: item}); },
  async loadMyBio(){ return this._get({action:"mybio"}); },
  async saveBio(payload){ return this._post(Object.assign({action:"saveBio"}, payload)); },
  async bioDraft(payload){ return this._post(Object.assign({action:"bioDraft"}, payload)); },
  async loadBioPhoto(fileId){ return this._get({action:"biophoto", fileId: fileId}); },
  async loadBios(){ return this._get({action:"bios"}); },
  async reviewBio(email, decision){ return this._post({action:"reviewBio", email: email, decision: decision}); },
  async bioOnePager(email){ return this._post({action:"bioOnePager", email: email}); },
  async loadStaffDocuments(){ return this._get({action:"staffDocuments"}); },
  async onboardStaff(person){
    // Admin (v0.51.0): {email, last, first} — ONE action onboards a
    // NEW staffer end to end: the endpoint adds the Staff Logins row
    // if missing, creates the portal account + temp password, and
    // sends the welcome email with the portal link, the sign-in, and
    // the 4 packet forms attached. Resolves {ok:true}; a person who
    // is already onboarded comes back as a thrown "already-onboarded"
    // error (via _post), and a partial failure as "onboarding failed
    // — will retry automatically" (the 5-minute checker retries).
    return this._post(Object.assign({action:"onboardStaff"}, person));
  },
  async offerShift(payload){
    // Staff (V28, BUG-006): accepting a job offer creates the shift.
    // {offerId, event, dateISO, startText, endText, job, city,
    // address, rate} — the endpoint takes my name from my Staff
    // Logins record and writes the Master Hours row (green) under a
    // deterministic Shift ID, so a repeat call updates, never dupes.
    return this._post(Object.assign({action:"offerShift"}, payload));
  },
  async getClients(){ try { const r = await this.call_("clients", {}, "GET"); return (r && r.clients) || []; } catch (e) { return []; } },
  async getRates(){
    // The Rates tab: [{last, first, position, rate, bonus, flatRate}]
    // — each staffer's pay by position; a blank position is their
    // default rate. Job offers resolve pay from here (v0.66.0).
    return this._get({action:"rates"});
  },
  async loadPackets(){ return this._get({action:"packets"}); },
  async reviewDocument(row, decision, docType){
    // docType (V23): the type Bismark confirmed in the approval
    // queue — sent on approve so the endpoint writes it to the log.
    const body = {action:"reviewDocument", row, decision};
    if (docType) body.docType = docType;
    return this._post(body);
  },
  async loadVendorPay(){ return this._get({action:"vendorPay"}); },
  async loadInvoicesDue(){ return this._get({action:"invoicesDue"}); },
  async saveVendor(payload){ return this._post(Object.assign({action:"saveVendor"}, payload)); },
  async markVendorPaid(row){ return this._post({action:"markVendorPaid", row}); },
  async newClientInvoice(payload){ return this._post(Object.assign({action:"newClientInvoice"}, payload)); },
  async markInvoicePaid(row){ return this._post({action:"markInvoicePaid", row}); },
  async unmarkInvoicePaid(row){ return this._post({action:"unmarkInvoicePaid", row}); },
  async loadLayout(){ return this._get({action:"layout"}); },
  async loadCoordination(){ return this._get({action:"coordination"}); },
  async coordScrub(event, name, pobTime){ return this._post({action:"coordScrub", event, name, pobTime}); },
  async loadMyTrips(){ return this._get({action:"mytrips"}); },
  async mycal(){
    // Staff (V25): my personal calendar subscribe link — the
    // endpoint generates + stores my Calendar Token on first ask
    // and hands back the public calfeed URL carrying it.
    return this._get({action:"mycal"});
  },
  async tripStatus(row, status, time){ return this._post({action:"tripStatus", row, status, time}); },
  async loadTripNotifyList(){ return this._get({action:"tripNotifyList"}); },
  async markTripsNotified(rows){ return this._post({action:"markTripsNotified", rows}); },
  async loadTripsBoard(){ return this._get({action:"tripsBoard"}); },
  async noShowTrigger(row, time){ return this._post({action:"noShowTrigger", row, time}); },
  async driverNotified(row, time){ return this._post({action:"driverNotified", row, time}); },
  async saveLayout(order, sizes, pos){ return this._post({action:"saveLayout", order, sizes, pos: pos || {}}); },
  async loadPendingExpenses(){ return this._get({action:"pendingExpenses"}); },
  async loadStaffView(last, first){ return this._get({action:"staffView", last, first}); },
  async loadStaffLogins(){ return this._get({action:"staffLogins"}); },
  async sendMail(to, subject, body){ return this._post({action:"sendMail", to, subject, body}); },
  async staffAlert(text){
    // Staff (v0.46.0): emergency alert — the endpoint emails Bismark
    // immediately. The recipient is fixed server-side; the caller
    // only supplies the note text.
    return this._post({action:"staffAlert", text});
  },

  async markTempPassword(email){ return this._post({action:"markTempPassword", email}); },
  async passwordResetDone(){ return this._post({action:"passwordResetDone"}); },
  async clockIn(payload){
    // Staff: {shiftId, time (ISO), lat, lng, acc} — location optional.
    return this._post(Object.assign({action:"clockIn"}, payload));
  },
  async adminClockIn(payload){
    // Admin (Tower, endpoint V46+): {last, first, shiftId, tab, time
    // (ISO)} — the endpoint resolves the staffer's Staff Logins record
    // and logs the punch under THE STAFFER's email, so their portal
    // sees the open punch and can clock out against it. The response
    // carries forEmail so the Tower can prove the punch landed on the
    // right person (absent on a pre-V46 endpoint).
    return this._post(Object.assign({action:"clockIn"}, payload));
  },
  async loadOpenClocks(){ return this._get({action:"openClocks"}); },
  async clockOut(payload){
    return this._post(Object.assign({action:"clockOut"}, payload));
  },
  async loadMyClock(){ return this._get({action:"myclock"}); },
  async loadPendingClocks(){ return this._get({action:"pendingClocks"}); },
  async reviewClock(row, approve, hours){
    return this._post({action:"reviewClock", row, approve: !!approve, hours: Number(hours) || 0});
  },
  async reviewExpense(row, approve, edits){
    const body = {action: approve ? "approveExpense" : "rejectExpense", row};
    if (approve && edits) {
      if (edits.amount !== undefined) body.amount = edits.amount;
      if (edits.reason !== undefined) body.reason = edits.reason;
    }
    return this._post(body);
  }
};

/* v0.52.0: every TowerSync call runs under the busy indicator.
 * _post/_get are the central helpers nearly all methods use; the
 * four methods with their own fetch (loadShifts, loadMyShifts,
 * saveShift, markPaid) are wrapped directly. The counter in
 * TessaBusy keeps nested calls (a method calling _post) correct. */
["loadShifts", "loadMyShifts", "saveShift", "markPaid", "cancelShift", "_post", "_get"].forEach(name => {
  const orig = TowerSync[name];
  if (typeof orig !== "function") return;
  TowerSync[name] = function (...args) { return window.TessaBusy.wrap(orig.apply(this, args)); };
});

/* Cache busting on writes (Dec 4, 2026): any successful write that
 * can change shift data drops the on-device cache, so the next load
 * is a real network load and a just-changed number is never
 * repainted stale. The allowlist is the _post actions that provably
 * never touch a shift row (mail, alerts, password flags, layout,
 * documents, coordination/trip status, vendor/invoice tabs, clock
 * punches — punches change the clock log, not shift rows; the hours
 * land on a shift only via reviewClock, which is NOT allowlisted). */
const TES_CACHE_SAFE_POSTS_ = {
  sendMail: 1, staffAlert: 1, passwordResetDone: 1, markTempPassword: 1,
  saveLayout: 1, submitDocument: 1, reviewDocument: 1, coordScrub: 1,
  tripStatus: 1, driverNotified: 1, noShowTrigger: 1, markTripsNotified: 1,
  saveVendor: 1, markVendorPaid: 1, markInvoicePaid: 1, unmarkInvoicePaid: 1,
  clockIn: 1, clockOut: 1, onboardStaff: 1
};
function tesBustCache_() { if (window.TessaCache) window.TessaCache.wipe(); }
["saveShift", "markPaid", "cancelShift"].forEach(name => {
  const orig = TowerSync[name];
  if (typeof orig !== "function") return;
  TowerSync[name] = async function (...args) {
    const r = await orig.apply(this, args);
    tesBustCache_();
    return r;
  };
});
{
  const origPost = TowerSync._post;
  TowerSync._post = async function (body) {
    const r = await origPost.call(this, body);
    if (!body || !TES_CACHE_SAFE_POSTS_[body.action]) tesBustCache_();
    return r;
  };
}

/* ---------- Shift time zones ----------
 * A shift's Start/End in Master Hours are the EVENT's local time, and the
 * shift carries its own IANA zone (col S). Staff see plain local time —
 * no zone label, ever. Boss views (Tower, Who We Owe) show the
 * shift-local time WITH its zone abbreviation ("8:30 AM – 4:30 PM PST")
 * and nothing else: Bismark, Dec 1 2026 — never append an Eastern
 * equivalent in parentheses. */
window.TZHelp = (() => {
  const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
  function parseMins(str){
    const m = String(str || "").trim().match(/^(\d{1,2}):(\d{2})\s*([AP]M)?$/i);
    if (!m) return null;
    let h = Number(m[1]) % 12;
    if (m[3] && m[3].toUpperCase() === "PM") h += 12;
    return h * 60 + Number(m[2]);
  }
  function offsetMs(zone, utcDate){
    const parts = {};
    new Intl.DateTimeFormat("en-US", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" })
      .formatToParts(utcDate).forEach(p => parts[p.type] = p.value);
    return Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second) - utcDate.getTime();
  }
  function instantFor(s, mins, addDays){
    const y = Number(s.year), mo = MONTHS.indexOf(s.month) + 1, d = Number(s.day) + (addDays || 0);
    const naive = Date.UTC(y, mo - 1, d, Math.floor(mins / 60), mins % 60);
    return new Date(naive - offsetMs(s.tz, new Date(naive)));
  }
  function abbr(s, mins, addDays){
    try {
      const parts = new Intl.DateTimeFormat("en-US", { timeZone: s.tz, timeZoneName: "short" }).formatToParts(instantFor(s, mins, addDays));
      const p = parts.find(x => x.type === "timeZoneName");
      return p ? p.value : "";
    } catch (e) { return ""; }
  }
  /* ISO instant for a wall-clock time on a given calendar date in a
   * given IANA zone (admin clock-in: Bismark picks a date + time in
   * the SHIFT's zone; the endpoint stores instants). mo0 is 0-based. */
  function instantISO(zone, y, mo0, d, mins){
    const z = zone || "America/New_York";
    const naive = Date.UTC(y, mo0, d, Math.floor(mins / 60), mins % 60);
    return new Date(naive - offsetMs(z, new Date(naive))).toISOString();
  }
  function range(s, boss){
    // Staff never see time zones at all — just their local time, plain.
    // The zone abbreviation is a boss-view tool (Tower / Who We Owe
    // only), and it stands alone — no Eastern equivalent, ever.
    // A shift can be saved before its times are confirmed (Bismark,
    // Nov 30 2026): with both times blank it reads "Time TBD"
    // everywhere instead of a broken " – ".
    if (!s) return "";
    const st = String(s.start || "").trim(), en = String(s.end || "").trim();
    if (!st && !en) return "Time TBD";
    if (!boss) return st + " – " + en;
    if (!s.tz) return st + " – " + en;
    const sm = parseMins(st), em = parseMins(en);
    if (sm == null || em == null) return st + " – " + en;
    const label = abbr(s, sm, 0);
    return s.start + " – " + s.end + (label ? " " + label : "");
  }
  return { range, instantISO };
})();

/* ---------- Shift status ----------
 * Three states, matching Bismark's flow: a shift he creates is Scheduled
 * until the work is approved (row turns yellow = Owed), then Paid once he
 * marks it paid. Before this, anything not yellow defaulted to "Paid" —
 * including jobs that hadn't happened yet. */
window.ShiftStatus = (s) => {
  if (!s) return "Paid";
  if (s.paidDate) return "Paid";
  const owed = (typeof s.owed === "boolean") ? s.owed : !s.paidDate;
  if (owed) return "Owed";
  const M = ["January","February","March","April","May","June","July","August","September","October","November","December"];
  const d = new Date(Number(s.year), M.indexOf(s.month), Number(s.day));
  const n = new Date();
  const today = new Date(n.getFullYear(), n.getMonth(), n.getDate());
  return d >= today ? "Scheduled" : "Paid";
};

/* ---------- Home-screen widget snapshot (Dec 4, 2026) ----------
 * The portal (staff face) and the Tower (boss face) write a tiny
 * JSON snapshot after each data load; the native TessaWidget
 * plugin (app/plugins/tessa-widget) stores it where the Android /
 * iOS home-screen widgets read it. No-op on the plain web and
 * until the native widgets land. See app/WIDGETS_PLAN.md. */
window.TessaSnapshot = {
  write: function (obj) {
    try {
      if (!obj || typeof obj !== "object") return;
      obj.updatedAt = new Date().toISOString();
      var C = window.Capacitor;
      if (!C || !C.Plugins) return;
      var p = C.Plugins.TessaWidget;
      if (p && p.setSnapshot) p.setSnapshot({ json: JSON.stringify(obj) });
    } catch (e) { /* widgets are decoration; never break the page */ }
  }
};
