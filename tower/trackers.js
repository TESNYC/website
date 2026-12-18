/* Money Trackers — standalone view of the Vendor Pay + Invoices Due
 * tabs in Master Hours. Actions here: Mark paid on a due client
 * invoice (Bismark, Dec 16 — "I should be able to mark paid invoices
 * in the app"; same endpoint action as the Tower panel, two-tap
 * confirm) and Undo on a paid invoice (Dec 3). This page is
 * Super Admin only — auth.js bounces anyone who is not Bismark. */
const money = n => "$" + (Number(n) || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
let trkLoaded = false;
let trkTotals_ = { ven: 0, inv: 0, staff: 0, invCount: 0, staffShifts: 0, staffPeople: 0 };
const trkQuiet_ = fn => (window.TessaBusy && TessaBusy.quiet) ? TessaBusy.quiet(fn) : fn();
function trkPaintTotals_() {
  document.getElementById("trkStaffTotal").textContent = money(trkTotals_.staff);
  document.getElementById("trkStaffSub").textContent = trkTotals_.staffShifts + " unpaid shift" + (trkTotals_.staffShifts === 1 ? "" : "s") + " · " + trkTotals_.staffPeople + " people";
  document.getElementById("trkInvTotal").textContent = money(trkTotals_.inv);
  document.getElementById("trkInvSub").textContent = trkTotals_.invCount + " open invoice" + (trkTotals_.invCount === 1 ? "" : "s");
  document.getElementById("trkNet").textContent = money(trkTotals_.inv - trkTotals_.ven - trkTotals_.staff);
}

function loadTrackers(quiet) {
  return quiet ? trkQuiet_(loadTrackersInner_) : loadTrackersInner_();
}
async function loadTrackersInner_() {
  const notice = document.getElementById("trkNotice");
  try {
    const [vendors, invoices, shiftData] = await Promise.all([TowerSync.loadVendorPay(), TowerSync.loadInvoicesDue(), TowerSync.loadShifts()]);
    trkLoaded = true;

    const venOpen = vendors.filter(r => !r.paidDate);
    const venTotal = venOpen.reduce((a, r) => a + (Number(r.amount) || 0), 0);
    trkTotals_.ven = venTotal;
    document.getElementById("trkVenTotal").textContent = money(venTotal);
    document.getElementById("trkVenSub").textContent = venOpen.length + " unpaid vendor row" + (venOpen.length === 1 ? "" : "s");
    document.getElementById("trkVenBody").innerHTML = vendors.length ? vendors.map(r =>
      `<tr${r.paidDate ? "" : ' style="background:rgba(247,213,123,.08)"'}><td><strong>${r.vendor}</strong></td><td>${r.event || ""}${r.client ? `<div style="color:#b8b8b8;font-size:.82rem">${r.client}</div>` : ""}</td>` +
      `<td>${money(r.amount)}</td><td>${r.dueDate || "—"}</td><td>${r.paidDate || "—"}</td><td>${r.note || ""}</td></tr>`).join("")
      : '<tr><td colspan="6" style="color:#b8b8b8">No vendor payments tracked yet.</td></tr>';

    // Open = still owed to us. Paid rows stay on the sheet and list
    // underneath with an Undo button.
    const invOpen = invoices.filter(r => String(r.status).toLowerCase() !== "paid");
    // Undo window (Bismark, Dec 18 2026): only the 2 most recently
    // marked paid stay undoable — a third mark-paid knocks the oldest
    // off (it stays Paid in the tracker + Xero). Endpoint stamps
    // undoable=true on exactly those two; an older payload falls
    // back to the newest invoice numbers so cached pages cap too.
    const invPaidAll = invoices.filter(r => String(r.status).toLowerCase() === "paid");
    const trkInvNum_ = r => parseInt(String(r.invoice).replace(/[^0-9]/g, ""), 10) || 0;
    const invPaid = invPaidAll.some(r => typeof r.undoable === "boolean")
      ? invPaidAll.filter(r => r.undoable)
      : invPaidAll.slice().sort((a, b) => trkInvNum_(b) - trkInvNum_(a)).slice(0, 2);
    const invTotal = invOpen.reduce((a, r) => a + (Number(r.amount) || 0), 0);
    trkTotals_.inv = invTotal; trkTotals_.invCount = invOpen.length;
    document.getElementById("trkInvTotal").textContent = money(invTotal);
    document.getElementById("trkInvSub").textContent = invOpen.length + " open invoice" + (invOpen.length === 1 ? "" : "s");
    document.getElementById("trkInvBody").innerHTML = invOpen.length ? invOpen.map(r =>
      `<tr><td><strong>${r.client}</strong></td><td>${r.invoice}</td><td>${money(r.amount)}</td>` +
      `<td><button class="ghost trk-inv-paid" data-row="${r.row}" data-amount="${Number(r.amount) || 0}" data-label="${r.invoice}">Mark paid</button></td></tr>`).join("")
      : '<tr><td colspan="4" style="color:#b8b8b8">Nothing pending — all caught up.</td></tr>';

    const paidWrap = document.getElementById("trkInvPaidWrap");
    if (paidWrap) {
      paidWrap.style.display = invPaid.length ? "" : "none";
      document.getElementById("trkInvPaidBody").innerHTML = invPaid.map(r =>
        `<tr style="opacity:.65"><td><strong>${r.client}</strong></td><td>${r.invoice}</td><td>${money(r.amount)}</td>` +
        `<td><button class="ghost trk-inv-undo" data-row="${r.row}">Undo</button></td></tr>`).join("");
    }

    // Staff payroll owed — the yellow (owed) rows in Master Hours,
    // grouped per person, biggest first. Same math as the Tower's
    // Who We Owe (Bismark: this was missing from the trackers).
    // The endpoint's shifts action returns the bare array (the Tower
    // handles both shapes; this card originally assumed the wrapped
    // {shifts:[...]} shape and so read zero shifts — fixed Dec 4).
    const allShifts = Array.isArray(shiftData) ? shiftData : ((shiftData && shiftData.shifts) || []);
    const owedShifts = allShifts.filter(s => (typeof s.owed === "boolean") ? s.owed : !s.paidDate);
    const byPerson = {};
    owedShifts.forEach(s => {
      const name = ((s.first || "") + " " + (s.last || "")).trim() || "(unknown)";
      (byPerson[name] = byPerson[name] || { name, shifts: 0, total: 0 });
      byPerson[name].shifts++;
      byPerson[name].total += shiftDaily(s);
    });
    const people = Object.values(byPerson).sort((a, b) => b.total - a.total);
    const staffTotal = people.reduce((a, p) => a + p.total, 0);
    trkTotals_.staff = staffTotal; trkTotals_.staffShifts = owedShifts.length; trkTotals_.staffPeople = people.length;
    document.getElementById("trkStaffTotal").textContent = money(staffTotal);
    document.getElementById("trkStaffSub").textContent = owedShifts.length + " unpaid shift" + (owedShifts.length === 1 ? "" : "s") + " · " + people.length + " people";
    document.getElementById("trkStaffBody").innerHTML = people.length ? people.map(p =>
      `<tr data-name="${p.name.replace(/"/g, "&quot;")}"><td><strong>${p.name}</strong></td><td>${p.shifts}</td><td>${money(p.total)}</td></tr>`).join("")
      : '<tr><td colspan="3" style="color:#b8b8b8">Nobody is owed right now.</td></tr>';

    // Who We Owe — pay staff section at the top of the page (Dec 9).
    renderTrkPay_(allShifts);

    document.getElementById("trkNet").textContent = money(invTotal - venTotal - staffTotal);
    notice.textContent = "Live from Master Hours — Vendor Pay, staff payroll owed, and Invoices Due. Mark client invoices paid right here; undo a mistaken mark-paid below.";
    // Xero outbox visibility (Dec 16): everything approved lands in
    // Xero; anything pending/failed says so right here.
    trkQuiet_(async () => {
      try {
        const xs = await TowerSync._get({ action: "xeroStatus" });
        if (xs && xs.configured) {
          const open = xs.open || [];
          notice.textContent += open.length
            ? " Xero: " + open.length + " item" + (open.length === 1 ? "" : "s") + " pending/failed (" + open.map(o => o.person + " " + money(o.amount) + " " + o.status).join("; ") + ") — retrying automatically every 5 minutes."
            : " Xero: everything approved is in Xero ✓";
        }
      } catch (e) { /* older endpoint — no line */ }
    });
  } catch (e) {
    notice.textContent = "Could not load the trackers: " + e.message;
  }
}

/* Undo a mark-paid from the Trackers page (single tap — putting an
 * invoice back is harmless; it just reopens what's due to us). */
document.addEventListener("click", async ev => {
  const btn = ev.target.closest(".trk-inv-undo");
  if (!btn) return;
  btn.disabled = true; btn.textContent = "Putting back…";
  try { await TowerSync.unmarkInvoicePaid(Number(btn.dataset.row)); loadTrackers(); }
  catch (e) { btn.disabled = false; btn.textContent = "Undo"; alert("Could not undo: " + e.message); }
});

/* Mark a client invoice paid from the Trackers page (Dec 16): two-tap
 * confirm, same pattern as staff Mark paid and the Tower panel. Uses
 * the existing markInvoicePaid endpoint action — Invoices Due sheet
 * status + the standing Tower→Xero payment sync. */
document.addEventListener("click", async ev => {
  const btn = ev.target.closest(".trk-inv-paid");
  if (!btn) return;
  if (!btn.dataset.armed) {
    btn.dataset.armed = "1";
    btn.textContent = "Tap again to confirm";
    setTimeout(() => { if (btn.isConnected) { delete btn.dataset.armed; btn.textContent = "Mark paid"; } }, 6000);
    return;
  }
  /* Optimistic (Dec 16): row + totals update the instant he confirms;
   * sheet/Xero sync runs quiet in the background, then a silent
   * refresh reconciles. Failure restores via that same refresh. */
  const rowEl = btn.closest("tr");
  const amt = Number(btn.dataset.amount) || 0;
  if (rowEl) rowEl.remove();
  trkTotals_.inv -= amt; trkTotals_.invCount = Math.max(0, trkTotals_.invCount - 1);
  trkPaintTotals_();
  const notice = document.getElementById("trkNotice");
  if (notice) notice.textContent = "✓ " + (btn.dataset.label || "Invoice") + " marked paid — updating…";
  trkQuiet_(async () => {
    try {
      await TowerSync.markInvoicePaid(Number(btn.dataset.row));
      if (notice) notice.textContent = "✓ " + (btn.dataset.label || "Invoice") + " marked paid.";
    } catch (e) {
      if (notice) notice.textContent = "Could not mark paid: " + e.message + " — list restored below.";
    }
    loadTrackers(true);
  });
});

/* Top stat cards navigate (Dec 16, Bismark): tapping Invoices Due /
 * Staff Payroll Owed / Vendor Pay Owed smooth-scrolls to that section
 * and briefly highlights it. */
function trkGoTo_(id, fallbackId) {
  const el = document.getElementById(id) || (fallbackId && document.getElementById(fallbackId));
  if (!el) return;
  el.scrollIntoView({ behavior: "smooth", block: "start" });
  const prev = el.style.boxShadow;
  el.style.transition = "box-shadow .3s";
  el.style.boxShadow = "0 0 0 2px var(--gold), 0 0 24px rgba(247,213,123,.45)";
  setTimeout(() => { el.style.boxShadow = prev; }, 1600);
}
document.addEventListener("click", ev => {
  const card = ev.target.closest(".trk-nav");
  if (card) trkGoTo_(card.dataset.target, card.dataset.fallback);
});
document.addEventListener("keydown", ev => {
  const card = ev.target.closest && ev.target.closest(".trk-nav");
  if (card && (ev.key === "Enter" || ev.key === " ")) { ev.preventDefault(); trkGoTo_(card.dataset.target, card.dataset.fallback); }
});

/* Called by auth.js whenever sign-in state changes. */
window.towerOnAuth = function (user) {
  if (user && (user.email || "").toLowerCase() !== "bismark@traveleventstaffing.com") { location.replace("../portal/"); return; }
  if (user && !trkLoaded) loadTrackers();
};

(async function init() {
  if (window.TowerAuth) await window.TowerAuth.ready;
  if (window.TowerAuth && !window.TowerAuth.user) {
    document.getElementById("trkNotice").textContent = "🔒 Sign in above with an admin account to see the money trackers.";
    return;
  }
  loadTrackers();
})();

/* ---------- Who We Owe — pay staff (ported from owed.js, Dec 9) ----------
 * Bismark: one money button — the Money Tracker shows ALL the details
 * AND pays staff exactly like the Who We Owe page: per-person sections
 * with shift lines, a "Pay $X at Wells Fargo" button (same app-first
 * cascade as owed.js v214) and a two-tap Mark paid per person, through
 * the same endpoint action (TowerSync.markPaid). */
const trkIsOwed_ = s => (typeof s.owed === "boolean") ? s.owed : !s.paidDate;
let trkPayGroups_ = {};

function renderTrkPay_(allShifts) {
  const list = document.getElementById("trkPayList");
  if (!list) return;
  const owed = allShifts.filter(trkIsOwed_);
  const byPerson = {};
  owed.forEach(s => {
    const k = s.first + " " + s.last;
    byPerson[k] = byPerson[k] || { shifts: [], total: 0, last: s.last, first: s.first };
    byPerson[k].shifts.push(s);
    byPerson[k].total += shiftDaily(s);
  });
  trkPayGroups_ = byPerson;
  const people = Object.keys(byPerson).sort((a, b) => byPerson[b].total - byPerson[a].total);
  if (!people.length) {
    list.innerHTML = '<p style="color:#b8b8b8">Nobody is owed right now — no yellow rows in Master Hours.</p>';
    return;
  }
  list.innerHTML = people.map(k => {
    const p = byPerson[k];
    const rows = p.shifts
      .sort((a, b) => shiftDate(a) - shiftDate(b))
      .map(s => `<tr><td>${shiftDate(s).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}</td>
        <td>${s.event}</td><td>${s.job}</td><td class="hide-m">${TZHelp.range(s, true)}</td>
        <td>${s.hours}</td><td>${money(s.rate)}</td><td>${money(shiftTotal(s))}</td>
        <td>${money(s.expenses || 0)}</td><td style="color:var(--red);font-weight:bold">${money(shiftDaily(s))}</td></tr>`).join("");
    return `<div class="trk-person" data-name="${k.replace(/"/g, "&quot;")}" style="border-top:1px solid var(--gold-deep);padding-top:12px;margin-top:12px"><h3 style="margin:0 0 4px">${k} — <span style="color:var(--red)">${money(p.total)}</span> <span style="color:var(--mut);font-size:.85rem">(${p.shifts.length} shift${p.shifts.length === 1 ? "" : "s"})</span></h3>
      <div style="display:flex;gap:10px;flex-wrap:wrap;margin:10px 0 14px">
        <a class="btn trk-wfpay" href="https://www.wellsfargo.com/biz/" target="_blank" rel="noopener" style="text-decoration:none">Pay ${money(p.total)} at Wells Fargo →</a>
        <button class="ghost trk-markpaid" data-last="${p.last.replace(/"/g, "&quot;")}" data-first="${p.first.replace(/"/g, "&quot;")}" data-name="${k.replace(/"/g, "&quot;")}">Mark paid</button>
        <button class="ghost trk-geninv" data-last="${p.last.replace(/"/g, "&quot;")}" data-first="${p.first.replace(/"/g, "&quot;")}" data-name="${k.replace(/"/g, "&quot;")}">Generate invoice</button>
        <button class="ghost trk-seeshifts" aria-expanded="false">See shifts ▸</button>
      </div>
      <div class="trk-shifts" style="overflow-x:auto;display:none"><table>
      <thead><tr><th>Date</th><th>Event</th><th>Job</th><th class="hide-m">Time</th><th>Hours</th><th>Rate</th><th>Pay</th><th>Expenses</th><th>Owed</th></tr></thead>
      <tbody>${rows}</tbody></table></div></div>`;
  }).join("");
}

/* Pay at Wells Fargo — app first, exactly as owed.js v214 (Bismark,
 * Dec 7-8): inside the TES ONSITE app a tap tries the bank's app first
 * and falls back to the web page when no app takes it:
 *  - Android: a package-pinned intent (com.wf.wellsfargomobile) with
 *    the web page as its own built-in browser fallback.
 *  - iOS: a cascade through the native AppLauncher plugin (build 61+):
 *    wellsfargo:// natively, then WF's claimed login ulink (their AASA
 *    lives on connect.secure.wellsfargo.com and claims
 *    /auth/login/ulink/* — www.wellsfargo.com serves no AASA), then
 *    window.open of the web page. Older shells without the plugin keep
 *    the legacy path: webview scheme attempt, then the web page if the
 *    page never loses focus in 1.6s.
 * Desktop (and any non-app browser) never enters this handler — the
 * plain new-tab link is untouched there. */
function wfCap_() {
  try {
    if (window.Capacitor) return window.Capacitor;
    if (window.parent && window.parent !== window && window.parent.Capacitor) return window.parent.Capacitor;
  } catch (e) { /* cross-frame access can throw; treat as not in app */ }
  return null;
}
function wfInApp_() {
  const C = wfCap_();
  return !!(C && typeof C.isNativePlatform === "function" && C.isNativePlatform());
}
function wfPlatform_() {
  const C = wfCap_();
  if (C && typeof C.getPlatform === "function") return C.getPlatform();
  return /android/i.test(navigator.userAgent) ? "android" : "ios";
}
const WF_ULINK_ = "https://connect.secure.wellsfargo.com/auth/login/ulink/";
function wfOpenInWfApp_(launcher, web) {
  const open = url => {
    try { return Promise.resolve(launcher.openUrl({ url })); }
    catch (e) { return Promise.reject(e); }
  };
  open("wellsfargo://")
    .then(r => ((r && r.completed) ? "app" : open(WF_ULINK_)))
    .catch(() => open(WF_ULINK_))
    .then(() => { /* the scheme opened the app, or the ulink opened the app / Safari */ })
    .catch(() => { window.open(web, "_blank"); });
}
document.addEventListener("click", ev => {
  const a = ev.target.closest(".trk-wfpay");
  if (!a || !wfInApp_()) return;
  const web = a.getAttribute("href");
  if (wfPlatform_() === "android") {
    ev.preventDefault();
    location.href = "intent://www.wellsfargo.com/biz/#Intent;scheme=https;package=com.wf.wellsfargomobile;S.browser_fallback_url=" + encodeURIComponent(web) + ";end";
    return;
  }
  try {
    const C = wfCap_();
    const launcher = C && C.Plugins && C.Plugins.AppLauncher;
    if (launcher && typeof launcher.openUrl === "function") {
      ev.preventDefault();
      wfOpenInWfApp_(launcher, web);
      return;
    }
  } catch (e) { /* plugin lookup failed — use the legacy path below */ }
  ev.preventDefault();
  let gone = false;
  const mark = () => { gone = true; };
  const onVis = () => { if (document.visibilityState === "hidden") mark(); };
  document.addEventListener("visibilitychange", onVis);
  window.addEventListener("pagehide", mark);
  window.addEventListener("blur", mark);
  const started = Date.now();
  setTimeout(() => {
    document.removeEventListener("visibilitychange", onVis);
    window.removeEventListener("pagehide", mark);
    window.removeEventListener("blur", mark);
    if (gone || document.visibilityState === "hidden") return;  // the app took it
    if (Date.now() - started > 4000) return;                    // we were backgrounded — the app took it
    window.open(web, "_blank");
  }, 1600);
  location.href = "wellsfargo://";
});

/* Payment notification — same as owed.js (Bismark, Dec 3): when someone
 * is marked paid, they hear about it — email until they have the app,
 * then the app (portal inbox + push). TessaMsg routes it that way. */
async function trkNotifyPaid_(name, first, last, grp, paidDate) {
  const data = await TowerSync.loadStaffLogins();
  const rows = (data && (data.logins || data.rows)) || data || [];
  const norm = x => String(x || "").trim().toLowerCase();
  const row = rows.find(r => norm(r.last) === norm(last) && norm(r.first) === norm(first));
  if (!row || !row.email) return "no email on file, so no notification went out";
  const lines = grp.shifts.slice().sort((a, b) => shiftDate(a) - shiftDate(b)).map(s =>
    "• " + shiftDate(s).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })
    + " — " + s.event + (s.job ? " · " + s.job : "") + " — " + money(shiftDaily(s))).join("\n");
  const body = "Hi " + first + " — good news, you've been paid.\n\n"
    + "Total sent: " + money(grp.total) + " for " + grp.shifts.length + " shift" + (grp.shifts.length === 1 ? "" : "s")
    + ", paid " + paidDate + " through Wells Fargo.\n\n" + lines
    + "\n\nYou can see these shifts in your staff portal under My Shifts — they now show as paid."
    + "\n\nThank you for your help — we appreciate you.";
  const r = await TessaMsg.send({ recipients: [{ email: row.email, name }], title: "You've been paid", body, kind: "pay", audienceLabel: name });
  if (r && r.pushed) return "they got it in the app";
  if (r && r.emailed) return "emailed to " + row.email;
  return "left in their portal inbox";
}

/* Mark paid: first tap arms the button, second tap confirms — no accidents. */
document.addEventListener("click", async ev => {
  const btn = ev.target.closest(".trk-markpaid");
  if (!btn) return;
  const msg = document.getElementById("trkPayMsg");
  if (!btn.dataset.armed) {
    btn.dataset.armed = "1";
    btn.textContent = "Tap again to confirm — mark " + btn.dataset.name + " paid";
    setTimeout(() => { if (btn.isConnected) { delete btn.dataset.armed; btn.textContent = "Mark paid"; } }, 6000);
    return;
  }
  const grp = trkPayGroups_[btn.dataset.name];
  /* Optimistic (Dec 16, Bismark: "I made a payment but it takes a
   * while to update"): person + totals clear the instant he confirms.
   * Endpoint (sheet + Xero), payment notification and the reconciling
   * reload all run quiet in the background — no seal spinner. On
   * failure the silent reload puts the person back and the message
   * says so. */
  const section = btn.closest(".trk-person");
  if (section) section.remove();
  const staffRow = document.querySelector('#trkStaffBody tr[data-name="' + CSS.escape(btn.dataset.name) + '"]');
  if (staffRow) staffRow.remove();
  if (grp) {
    trkTotals_.staff -= grp.total;
    trkTotals_.staffShifts = Math.max(0, trkTotals_.staffShifts - grp.shifts.length);
    trkTotals_.staffPeople = Math.max(0, trkTotals_.staffPeople - 1);
    delete trkPayGroups_[btn.dataset.name];
  }
  trkPaintTotals_();
  if (msg) msg.textContent = "✓ " + btn.dataset.name + " marked paid — updating…";
  trkQuiet_(async () => {
    try {
      const res = await TowerSync.markPaid(btn.dataset.last, btn.dataset.first);
      if (res.marked && grp) {
        let note = "";
        try { note = await trkNotifyPaid_(res.name || btn.dataset.name, btn.dataset.first, btn.dataset.last, grp, res.paidDate); }
        catch (e) { note = "the payment notification could not be sent (" + e.message + ")"; }
        if (msg) msg.textContent = "✓ " + res.name + " marked paid — " + res.marked + " shift" + (res.marked === 1 ? "" : "s") + ", paid date " + res.paidDate + ", highlight cleared in Master Hours. Notification: " + note + ".";
      } else if (msg) {
        msg.textContent = res.marked
          ? "✓ " + res.name + " marked paid — " + res.marked + " shift" + (res.marked === 1 ? "" : "s") + ", paid date " + res.paidDate + ", highlight cleared in Master Hours."
          : "No yellow rows found for " + res.name + " — nothing was changed.";
      }
    } catch (e) {
      if (msg) msg.textContent = "Could not mark paid: " + e.message + " — " + btn.dataset.name + " is back on the list below.";
    }
    loadTrackers(true);
  });
});

/* Generate invoice (Dec 10 2026, Bismark): one click bundles this
 * person's currently-listed unpaid shifts into a staff invoice —
 * approved times x rate only, expenses excluded (they come out of
 * our pocket). Numbered TES INV 001, 002, ... by the endpoint, which
 * recomputes every amount from Master Hours and files the PDF into
 * Staff Invoices + Staff Documents, so Mark paid attaches it in Xero.
 * Two-tap confirm, same as Mark paid. Generating the same shift set
 * twice returns the existing invoice instead of a new number. */
document.addEventListener("click", async ev => {
  const btn = ev.target.closest(".trk-geninv");
  if (!btn) return;
  const msg = document.getElementById("trkPayMsg");
  const grp = trkPayGroups_[btn.dataset.name];
  const payOnly = grp ? grp.shifts.reduce((a, s) => a + shiftTotal(s), 0) : 0;
  if (!btn.dataset.armed) {
    btn.dataset.armed = "1";
    btn.textContent = "Tap again to generate — " + btn.dataset.name + ", " + money(payOnly) + " (approved time only)";
    setTimeout(() => { if (btn.isConnected) { delete btn.dataset.armed; btn.textContent = "Generate invoice"; } }, 6000);
    return;
  }
  btn.disabled = true;
  btn.textContent = "Generating…";
  try {
    const shifts = (grp ? grp.shifts : []).map(s => {
      const d = shiftDate(s);
      const iso = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
      return { shiftId: s.shiftId || "", date: iso, event: s.event || "", job: s.job || "", hours: Number(s.hours) || 0 };
    });
    const res = await TowerSync._post({ action: "genStaffInvoice", last: btn.dataset.last, first: btn.dataset.first, shifts });
    if (msg) {
      msg.innerHTML = "✓ " + (res.existing ? "Already generated: " : "Invoice generated: ")
        + "<strong>" + res.number + "</strong> — " + btn.dataset.name + ", " + money(res.amount)
        + " for " + res.hours + " approved hours. Filed in Staff Invoices and their documents. "
        + (res.viewUrl ? '<a href="' + res.viewUrl + '" target="_blank" rel="noopener">View invoice</a>' : "");
    }
    loadTrackers(true);
  } catch (e) {
    if (msg) msg.textContent = "Could not generate the invoice: " + e.message;
    btn.disabled = false;
    delete btn.dataset.armed;
    btn.textContent = "Generate invoice";
  }
});

/* Per-person shift table collapsed by default (Dec 16, Bismark):
 * name + total + count + buttons only; "See shifts" expands. */
document.addEventListener("click", ev => {
  const btn = ev.target.closest(".trk-seeshifts");
  if (!btn) return;
  const box = btn.closest("div").parentElement.querySelector(".trk-shifts");
  if (!box) return;
  const open = box.style.display !== "none";
  box.style.display = open ? "none" : "";
  btn.textContent = open ? "See shifts ▸" : "Hide shifts ▾";
  btn.setAttribute("aria-expanded", String(!open));
});
