/* Money Trackers — standalone view of the Vendor Pay + Invoices Due
 * tabs in Master Hours. Mostly read-only; the one action here is Undo
 * on a paid invoice (Bismark, Dec 3 — a mistaken mark-paid goes back). */
const money = n => "$" + (Number(n) || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
let trkLoaded = false;

async function loadTrackers() {
  const notice = document.getElementById("trkNotice");
  try {
    const [vendors, invoices, shiftData] = await Promise.all([TowerSync.loadVendorPay(), TowerSync.loadInvoicesDue(), TowerSync.loadShifts()]);
    trkLoaded = true;

    const venOpen = vendors.filter(r => !r.paidDate);
    const venTotal = venOpen.reduce((a, r) => a + (Number(r.amount) || 0), 0);
    document.getElementById("trkVenTotal").textContent = money(venTotal);
    document.getElementById("trkVenSub").textContent = venOpen.length + " unpaid vendor row" + (venOpen.length === 1 ? "" : "s");
    document.getElementById("trkVenBody").innerHTML = vendors.length ? vendors.map(r =>
      `<tr${r.paidDate ? "" : ' style="background:rgba(247,213,123,.08)"'}><td><strong>${r.vendor}</strong></td><td>${r.event || ""}${r.client ? `<div style="color:#b8b8b8;font-size:.82rem">${r.client}</div>` : ""}</td>` +
      `<td>${money(r.amount)}</td><td>${r.dueDate || "—"}</td><td>${r.paidDate || "—"}</td><td>${r.note || ""}</td></tr>`).join("")
      : '<tr><td colspan="6" style="color:#b8b8b8">No vendor payments tracked yet.</td></tr>';

    // Open = still owed to us. Paid rows stay on the sheet and list
    // underneath with an Undo button.
    const invOpen = invoices.filter(r => String(r.status).toLowerCase() !== "paid");
    const invPaid = invoices.filter(r => String(r.status).toLowerCase() === "paid");
    const invTotal = invOpen.reduce((a, r) => a + (Number(r.amount) || 0), 0);
    document.getElementById("trkInvTotal").textContent = money(invTotal);
    document.getElementById("trkInvSub").textContent = invOpen.length + " open invoice" + (invOpen.length === 1 ? "" : "s");
    document.getElementById("trkInvBody").innerHTML = invOpen.length ? invOpen.map(r =>
      `<tr><td><strong>${r.client}</strong></td><td>${r.invoice}</td><td>${money(r.amount)}</td></tr>`).join("")
      : '<tr><td colspan="3" style="color:#b8b8b8">Nothing pending — all caught up.</td></tr>';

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
    document.getElementById("trkStaffTotal").textContent = money(staffTotal);
    document.getElementById("trkStaffSub").textContent = owedShifts.length + " unpaid shift" + (owedShifts.length === 1 ? "" : "s") + " · " + people.length + " people";
    document.getElementById("trkStaffBody").innerHTML = people.length ? people.map(p =>
      `<tr><td><strong>${p.name}</strong></td><td>${p.shifts}</td><td>${money(p.total)}</td></tr>`).join("")
      : '<tr><td colspan="3" style="color:#b8b8b8">Nobody is owed right now.</td></tr>';

    document.getElementById("trkNet").textContent = money(invTotal - venTotal - staffTotal);
    notice.textContent = "Live from Master Hours — Vendor Pay, staff payroll owed, and Invoices Due. Add vendors and mark items paid from the Command Tower; undo a mistaken mark-paid right here.";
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
