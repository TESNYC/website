/* ============================================================
 * Tower Relays — Phase 1 (Dec 18, 2026, Bismark's narrowed spec
 * in TOWER_COMMS_PHASE_SPEC.md).
 *
 * ONE Twilio pool number (approved, purchase pending) + the 551
 * main line stays as-is. This board is where the pool number gets
 * bound to a staffer + program + client label, where client texts
 * to that number land as threads, and where the staffer (and
 * Bismark, stepping in) replies from the board. Labels only —
 * no raw phone number is ever rendered anywhere in this UI.
 *
 * DATA LAYER — LOCAL ADAPTER (front-end only, this phase):
 * The endpoint has NO relay actions yet, and the clasp re-auth
 * deploy that will carry them is still pending. So bindings and
 * threads live in RelayStore below, persisted to localStorage on
 * this device only (key "tesRelays.v1"). Every store method is
 * shaped exactly like the endpoint call it will become: when the
 * endpoint lands, replace RelayStore's internals with TowerSync
 * calls — the UI code does not change.
 *
 * Existing endpoint pieces this will reuse when wired:
 *  - SMS Inbox tab + handleTwilioInbound_ (inbound logging exists
 *    for the 551 main line; the pool number needs its own route).
 *  - Staff Texts outbox + sendQueuedStaffTexts_ (1-minute drain;
 *    relay replies queue the same way, From = the pool number).
 *
 * ENDPOINT ACTIONS STILL NEEDED (ride the pending clasp deploy):
 *  1. GET  relayState — pool numbers, active bindings, threads
 *     (labels + message bodies only; the endpoint must never send
 *     a staffer's or client's raw number to this page).
 *  2. POST relayBind   { poolId, staffEmail, staffName, program,
 *     clientLabel } — creates the binding; one active binding per
 *     pool number in Phase 1.
 *  3. POST relayUnbind { bindingId } — instant cutoff; thread
 *     history stays with TES, replies from that thread stop.
 *  4. POST relayReply  { threadId, asRole: "staff"|"boss", body }
 *     — queues the outbound SMS From the pool number (Staff Texts
 *     outbox pattern) and appends the message to the thread.
 *  5. Inbound route: Twilio webhook for the pool number →
 *     handleTwilioInbound_ variant that keys the message to the
 *     active binding's thread (unbound/unknown sender → Bismark
 *     alert, same as the 551 line today).
 * ============================================================ */
window.TowerRelays = (() => {
  const LS_KEY = "tesRelays.v1";
  const ENDPOINT_ACTIONS_NEEDED = ["relayState (GET)", "relayBind (POST)", "relayUnbind (POST)", "relayReply (POST)", "pool-number inbound webhook → thread routing"];

  function esc_(s){
    if (typeof esc === "function") return esc(s);
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function uid_(){ return "r" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  function nowIso_(){ return new Date().toISOString(); }

  /* ---------------- Local data adapter ----------------
   * State shape:
   * { pool: [{id, label, note}],
   *   bindings: [{id, poolId, staffName, staffEmail, program,
   *               clientLabel, boundAt, active}],
   *   threads: [{id, bindingId, messages: [{id, from, text, at}],
   *              bossSeenAt}] }
   * from: "client" | "staff" | "boss" (boss = Bismark stepped in)
   */
  const RelayStore = (() => {
    let state = null;
    const subs = [];
    function seed_(){
      const bId = uid_(), tId = uid_();
      return {
        pool: [{ id: "pool-1", label: "Pool #1", note: "(551) 410-0885 · relay pool number" }],
        bindings: [{ id: bId, poolId: "pool-1", staffName: "Sample staffer", staffEmail: "",
                     program: "Sample program", clientLabel: "Sample Client — Example Co",
                     boundAt: nowIso_(), active: true, sample: true }],
        threads: [{ id: tId, bindingId: bId, bossSeenAt: nowIso_(), messages: [
          { id: uid_(), from: "client", text: "Hi! We're landed and at the pickup area — where should we meet our greeter?", at: nowIso_() },
          { id: uid_(), from: "staff", text: "Welcome! I'll be at the rideshare pickup sign in 5 minutes with a Travel Event Staffing sign.", at: nowIso_() }
        ]}]
      };
    }
    function load_(){
      if (state) return state;
      try {
        const raw = localStorage.getItem(LS_KEY);
        state = raw ? JSON.parse(raw) : seed_();
        if (!state || !Array.isArray(state.pool)) state = seed_();
      } catch (e) { state = seed_(); }
      return state;
    }
    function save_(){
      try { localStorage.setItem(LS_KEY, JSON.stringify(state)); } catch (e) {}
      subs.slice().forEach(cb => { try { cb(state); } catch (e) {} });
    }
    function subscribe(cb){ subs.push(cb); return () => { const i = subs.indexOf(cb); if (i >= 0) subs.splice(i, 1); }; }

    function getState(){ return load_(); }
    function activeBindingForPool(poolId){ return load_().bindings.find(b => b.poolId === poolId && b.active) || null; }
    function bindingById(id){ return load_().bindings.find(b => b.id === id) || null; }
    function threadForBinding(bindingId){ return load_().threads.find(t => t.bindingId === bindingId) || null; }

    /* Mirrors POST relayBind. One active binding per pool number
     * in Phase 1 — binding while bound is refused, unbind first. */
    function bind(poolId, fields){
      const st = load_();
      if (activeBindingForPool(poolId)) return { ok: false, error: "That number is already bound — unbind it first." };
      const b = { id: uid_(), poolId, staffName: fields.staffName || "", staffEmail: fields.staffEmail || "",
                  program: fields.program || "", clientLabel: fields.clientLabel || "",
                  boundAt: nowIso_(), active: true };
      st.bindings.push(b);
      st.threads.push({ id: uid_(), bindingId: b.id, bossSeenAt: nowIso_(), messages: [] });
      save_();
      return { ok: true, binding: b };
    }
    /* Mirrors POST relayUnbind — instant cutoff. The thread and its
     * history stay; the binding just stops being live. */
    function unbind(bindingId){
      const st = load_();
      const b = bindingById(bindingId);
      if (!b) return { ok: false, error: "Binding not found." };
      b.active = false; b.unboundAt = nowIso_();
      save_();
      return { ok: true };
    }
    /* Mirrors POST relayReply. Refused on an unbound thread —
     * cutoff means cutoff, even from the board. */
    function postMessage(threadId, from, text){
      const st = load_();
      const t = st.threads.find(x => x.id === threadId);
      if (!t) return { ok: false, error: "Thread not found." };
      const b = bindingById(t.bindingId);
      if (!b || !b.active) return { ok: false, error: "This number is unbound — replies are off. Bind it again to resume the thread." };
      const m = { id: uid_(), from, text: String(text || ""), at: nowIso_() };
      t.messages.push(m);
      if (from === "boss" || from === "staff") t.bossSeenAt = nowIso_();
      save_();
      return { ok: true, message: m };
    }
    function markSeen(threadId){
      const t = load_().threads.find(x => x.id === threadId);
      if (t) { t.bossSeenAt = nowIso_(); save_(); }
    }
    return { getState, subscribe, activeBindingForPool, bindingById, threadForBinding, bind, unbind, postMessage, markSeen,
             ENDPOINT_ACTIONS_NEEDED };
  })();

  /* ---------------- Board UI ---------------- */
  let openThreadId = null;
  let replyAs = "staff"; // "staff" | "boss" (step in)

  function fmtWhen_(iso){
    const d = new Date(iso);
    if (isNaN(d)) return "";
    return d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  }
  function threadLabel_(b){
    if (!b) return "Thread";
    return (b.clientLabel || "Client") + " ↔ " + (b.staffName || "Staffer") + (b.program ? " — " + b.program : "");
  }
  function unread_(t){
    if (!t || !t.messages.length) return false;
    const seen = new Date(t.bossSeenAt || 0).getTime();
    const last = t.messages[t.messages.length - 1];
    return last.from === "client" && new Date(last.at).getTime() > seen;
  }

  function renderPool_(){
    const box = document.getElementById("relayPool");
    if (!box) return;
    const st = RelayStore.getState();
    box.innerHTML = st.pool.map(p => {
      const b = RelayStore.activeBindingForPool(p.id);
      return '<div class="relay-pool-card">' +
        '<div><strong style="color:var(--gold-light)">' + esc_(p.label) + '</strong> ' +
        '<span style="color:#b8b8b8;font-size:.85rem">TES pool number · ' + esc_(p.note || "") + '</span></div>' +
        (b
          ? '<div style="margin-top:6px">Bound to <strong>' + esc_(b.staffName) + '</strong> · ' + esc_(b.program || "") +
            '<br><span style="color:#b8b8b8">Client sees: ' + esc_(b.clientLabel || "") + ' · since ' + esc_(fmtWhen_(b.boundAt)) + '</span></div>' +
            '<div style="margin-top:8px"><button type="button" class="ghost small" data-relay-unbind="' + esc_(b.id) + '">Unbind — cut off now</button></div>'
          : '<div style="margin-top:6px;color:#b8b8b8">Free — bind it below when a program starts.</div>') +
        '</div>';
    }).join("");
    box.querySelectorAll("[data-relay-unbind]").forEach(btn => btn.addEventListener("click", () => {
      const res = RelayStore.unbind(btn.dataset.relayUnbind);
      setMsg_(res.ok ? "✓ Unbound — that staffer and client can no longer reach each other on this number." : res.error, !res.ok);
    }));
    const cnt = document.getElementById("relayCount");
    if (cnt) {
      const live = st.bindings.filter(b => b.active).length;
      cnt.textContent = live ? "· " + live + " bound" : "";
    }
  }

  function renderThreads_(){
    const box = document.getElementById("relayThreads");
    if (!box) return;
    const st = RelayStore.getState();
    const rows = st.threads.map(t => ({ t, b: RelayStore.bindingById(t.bindingId) }))
      .filter(r => r.b)
      .sort((a, b2) => {
        const la = a.t.messages.length ? new Date(a.t.messages[a.t.messages.length - 1].at).getTime() : 0;
        const lb = b2.t.messages.length ? new Date(b2.t.messages[b2.t.messages.length - 1].at).getTime() : 0;
        return lb - la;
      });
    if (!rows.length) { box.innerHTML = '<p style="color:#b8b8b8">No threads yet — bind the pool number and the first client text starts one.</p>'; return; }
    box.innerHTML = rows.map(({ t, b }) => {
      const last = t.messages[t.messages.length - 1];
      const who = last ? (last.from === "client" ? (b.clientLabel || "Client") : last.from === "boss" ? "You (stepped in)" : b.staffName) : "";
      return '<button type="button" class="relay-thread-row" data-relay-thread="' + esc_(t.id) + '">' +
        (unread_(t) ? "🟡 " : "") + "<strong>" + esc_(threadLabel_(b)) + "</strong>" +
        (b.active ? "" : ' <span style="color:#e06c5c">· unbound</span>') +
        (b.sample ? ' <span style="color:#b8b8b8">· sample</span>' : "") +
        (last ? '<div style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:#b8b8b8">' +
          esc_(who) + ": " + esc_(String(last.text || "").slice(0, 90)) +
          ' <span style="white-space:nowrap">' + esc_(fmtWhen_(last.at)) + "</span></div>" : '<div style="color:#b8b8b8">No messages yet</div>') +
        "</button>";
    }).join("");
    box.querySelectorAll("[data-relay-thread]").forEach(btn => btn.addEventListener("click", () => openThread_(btn.dataset.relayThread)));
  }

  function renderThreadView_(){
    const wrap = document.getElementById("relayThreadView");
    if (!wrap) return;
    const t = RelayStore.getState().threads.find(x => x.id === openThreadId);
    if (!t) { wrap.style.display = "none"; return; }
    const b = RelayStore.bindingById(t.bindingId);
    wrap.style.display = "";
    document.getElementById("relayThreadTitle").textContent = threadLabel_(b);
    document.getElementById("relayThreadSub").textContent = b && b.active
      ? "Live on " + "Pool #1" + " · bound " + fmtWhen_(b.boundAt) + " · real numbers never shown"
      : "Unbound — history kept with TES; replies are off until it's bound again.";
    const box = document.getElementById("relayMsgs");
    box.innerHTML = t.messages.length ? t.messages.map(m => {
      const cls = m.from === "client" ? "relay-msg from-client" : m.from === "boss" ? "relay-msg from-boss" : "relay-msg from-staff";
      const who = m.from === "client" ? (b ? b.clientLabel : "Client")
        : m.from === "boss" ? "You — stepped in"
        : (b ? b.staffName : "Staffer") + " (via board)";
      return '<div class="' + cls + '"><div class="relay-msg-who">' + esc_(who) + " · " + esc_(fmtWhen_(m.at)) + "</div>" + esc_(m.text) + "</div>";
    }).join("") : '<p style="color:#b8b8b8">No messages yet.</p>';
    box.scrollTop = box.scrollHeight;
    const sendBtn = document.getElementById("relaySend");
    if (sendBtn) sendBtn.disabled = !(b && b.active);
    document.querySelectorAll("[data-relay-as]").forEach(btn => {
      btn.classList.toggle("relay-as-on", btn.dataset.relayAs === replyAs);
    });
  }

  function openThread_(threadId){
    openThreadId = threadId;
    RelayStore.markSeen(threadId);
    renderThreads_();
    renderThreadView_();
    const view = document.getElementById("relayThreadView");
    if (view) view.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  function setMsg_(text, isErr){
    const el = document.getElementById("relayMsg");
    if (!el) return;
    el.textContent = text || "";
    el.style.color = isErr ? "#e06c5c" : "#7fc97f";
  }

  function renderAll_(){ renderPool_(); renderThreads_(); renderThreadView_(); }

  function init_(){
    const panel = document.getElementById("p-relays");
    if (!panel) return;
    /* Staffer window = type-search picker (standing rule, Dec 7):
     * reuse the Tower's namePick_ + roster rows; keep the picked
     * email on the input so the binding carries it. */
    const nameEl = document.getElementById("relayStaffName");
    if (nameEl && typeof namePick_ === "function") {
      const rowsFn = () => {
        const seen = {}, out = [];
        const rows = (typeof LOGIN_ROWS !== "undefined" && LOGIN_ROWS.length)
          ? LOGIN_ROWS.map(r => ({ label: ((r.first || "") + " " + (r.last || "")).trim(), email: r.email || "" }))
          : (typeof staffPickRows_ === "function" ? staffPickRows_().map(r => ({ label: r.label, email: "" })) : []);
        rows.forEach(r => { if (r.label && !seen[r.label]) { seen[r.label] = 1; out.push(r); } });
        return out.sort((a, b) => a.label.localeCompare(b.label));
      };
      nameEl.addEventListener("input", () => { delete nameEl.dataset.email; });
      namePick_(nameEl, rowsFn, row => { nameEl.value = row.label; nameEl.dataset.email = row.email || ""; });
    }
    const bindBtn = document.getElementById("relayBindBtn");
    if (bindBtn) bindBtn.addEventListener("click", () => {
      const staffName = (nameEl && nameEl.value || "").trim();
      const program = (document.getElementById("relayProgram").value || "").trim();
      const clientLabel = (document.getElementById("relayClient").value || "").trim();
      if (!staffName) { setMsg_("Pick the staffer first — type a name and tap the match.", true); return; }
      if (!program) { setMsg_("Add the program (e.g. Port Canaveral — Hapag-Lloyd).", true); return; }
      if (!clientLabel) { setMsg_("Add the client label the staffer will see (e.g. Lisa M. — Akorn).", true); return; }
      const res = RelayStore.bind("pool-1", { staffName, staffEmail: (nameEl && nameEl.dataset.email) || "", program, clientLabel });
      if (!res.ok) { setMsg_(res.error, true); return; }
      setMsg_("✓ Bound — " + staffName + " is live on Pool #1 for " + program + ".");
      document.getElementById("relayProgram").value = "";
      document.getElementById("relayClient").value = "";
      if (nameEl) { nameEl.value = ""; delete nameEl.dataset.email; }
      const t = RelayStore.threadForBinding(res.binding.id);
      if (t) openThread_(t.id);
    });
    document.querySelectorAll("[data-relay-as]").forEach(btn => btn.addEventListener("click", () => {
      replyAs = btn.dataset.relayAs === "boss" ? "boss" : "staff";
      renderThreadView_();
    }));
    const send = () => {
      const inp = document.getElementById("relayInput");
      const text = (inp.value || "").trim();
      if (!text || !openThreadId) return;
      const res = RelayStore.postMessage(openThreadId, replyAs, text);
      if (!res.ok) { setMsg_(res.error, true); return; }
      inp.value = "";
      setMsg_(replyAs === "boss" ? "✓ Sent as you — stepped into the thread." : "✓ Queued from the pool number — goes out as the staffer's reply.");
    };
    const sendBtn = document.getElementById("relaySend");
    if (sendBtn) sendBtn.addEventListener("click", send);
    const inp = document.getElementById("relayInput");
    if (inp) inp.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); send(); } });
    RelayStore.subscribe(renderAll_);
    renderAll_();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init_);
  else init_();

  return { store: RelayStore, ENDPOINT_ACTIONS_NEEDED };
})();
