/* Money Trackers — standalone view of the Vendor Pay + Invoices Due
 * tabs in Master Hours. Read-only: editing lives in the Tower panels. */
const money = n => "$" + (Number(n) || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
let trkLoaded = false;

async function loadTrackers() {
  const notice = document.getElementById("trkNotice");
  try {
    const [vendors, invoices] = await Promise.all([TowerSync.loadVendorPay(), TowerSync.loadInvoicesDue()]);
    trkLoaded = true;

    const venOpen = vendors.filter(r => !r.paidDate);
    const venTotal = venOpen.reduce((a, r) => a + (Number(r.amount) || 0), 0);
    document.getElementById("trkVenTotal").textContent = money(venTotal);
    document.getElementById("trkVenSub").textContent = venOpen.length + " unpaid vendor row" + (venOpen.length === 1 ? "" : "s");
    document.getElementById("trkVenBody").innerHTML = vendors.length ? vendors.map(r =>
      `<tr${r.paidDate ? "" : ' style="background:rgba(247,213,123,.08)"'}><td><strong>${r.vendor}</strong></td><td>${r.event || ""}</td>` +
      `<td>${money(r.amount)}</td><td>${r.dueDate || "—"}</td><td>${r.paidDate || "—"}</td><td>${r.note || ""}</td></tr>`).join("")
      : '<tr><td colspan="6" style="color:#b8b8b8">No vendor payments tracked yet.</td></tr>';

    // Pending only — paid invoices are deleted off the sheet in the
    // Tower, so anything left here is still owed to us.
    const invOpen = invoices.filter(r => String(r.status).toLowerCase() !== "paid");
    const invTotal = invOpen.reduce((a, r) => a + (Number(r.amount) || 0), 0);
    document.getElementById("trkInvTotal").textContent = money(invTotal);
    document.getElementById("trkInvSub").textContent = invOpen.length + " open invoice" + (invOpen.length === 1 ? "" : "s");
    document.getElementById("trkInvBody").innerHTML = invOpen.length ? invOpen.map(r =>
      `<tr><td><strong>${r.client}</strong></td><td>${r.invoice}</td><td>${money(r.amount)}</td></tr>`).join("")
      : '<tr><td colspan="3" style="color:#b8b8b8">Nothing pending — all caught up.</td></tr>';

    document.getElementById("trkNet").textContent = money(invTotal - venTotal);
    notice.textContent = "Live from Master Hours — the Vendor Pay and Invoices Due tabs. This page is the read-only view; add vendors and mark items paid from the Command Tower.";
  } catch (e) {
    notice.textContent = "Could not load the trackers: " + e.message;
  }
}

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
