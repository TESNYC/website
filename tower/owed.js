/* Who We Owe — every yellow (owed) row in Master Hours, grouped by person. */
const money = n => "$" + (Number(n) || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const isOwed = s => (typeof s.owed === "boolean") ? s.owed : !s.paidDate;
let loaded = false;

async function loadOwed() {
  const notice = document.getElementById("owedNotice");
  notice.textContent = "Loading your payroll from Master Hours… (first load can take ~15 seconds while Google's script wakes up)";
  document.getElementById("owedTotal").textContent = "Loading…";
  try {
    const shifts = await TowerSync.loadShifts();
    loaded = true;
    const owed = shifts.filter(isOwed);
    const byPerson = {};
    owed.forEach(s => {
      const k = s.first + " " + s.last;
      byPerson[k] = byPerson[k] || { shifts: [], total: 0, last: s.last, first: s.first };
      byPerson[k].shifts.push(s);
      byPerson[k].total += shiftDaily(s);
    });
    const people = Object.keys(byPerson).sort((a, b) => byPerson[b].total - byPerson[a].total);
    const grand = owed.reduce((a, s) => a + shiftDaily(s), 0);

    document.getElementById("owedTotal").textContent = money(grand);
    document.getElementById("owedTotalSub").textContent = "from Master Hours — yellow rows";
    document.getElementById("owedPeople").textContent = people.length;
    document.getElementById("owedShifts").textContent = owed.length;
    notice.textContent = owed.length
      ? "Live from Master Hours For Staff. To mark someone paid, un-highlight their row in the sheet — this page follows the sheet."
      : "Nothing owed right now — no yellow rows in Master Hours.";
    if (owed.length) notice.textContent = "Live from Master Hours For Staff. Pay at Wells Fargo, then tap Mark paid — the sheet updates itself: paid date set, yellow highlight cleared.";

    document.getElementById("owedList").innerHTML = people.map(k => {
      const p = byPerson[k];
      const rows = p.shifts
        .sort((a, b) => shiftDate(a) - shiftDate(b))
        .map(s => `<tr><td>${shiftDate(s).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}</td>
          <td>${s.event}</td><td>${s.job}</td><td class="hide-m">${TZHelp.range(s, true)}</td>
          <td>${s.hours}</td><td>${money(s.rate)}</td><td>${money(shiftTotal(s))}</td>
          <td>${money(s.expenses || 0)}</td><td class="owed" style="color:var(--red);font-weight:bold">${money(shiftDaily(s))}</td></tr>`).join("");
      return `<div class="panel"><h2>${k} — <span style="color:var(--red)">${money(p.total)}</span> <span style="color:var(--mut);font-size:.85rem">(${p.shifts.length} shift${p.shifts.length === 1 ? "" : "s"})</span></h2>
        <div style="display:flex;gap:10px;flex-wrap:wrap;margin:10px 0 14px">
          <a class="btn" href="https://www.wellsfargo.com/biz/" target="_blank" rel="noopener" style="text-decoration:none">Pay ${money(p.total)} at Wells Fargo →</a>
          <button class="ghost markpaid" data-last="${p.last.replace(/"/g, "&quot;")}" data-first="${p.first.replace(/"/g, "&quot;")}" data-name="${k.replace(/"/g, "&quot;")}">Mark paid</button>
        </div>
        <div style="overflow-x:auto"><table>
        <thead><tr><th>Date</th><th>Event</th><th>Job</th><th class="hide-m">Time</th><th>Hours</th><th>Rate</th><th>Pay</th><th>Expenses</th><th>Owed</th></tr></thead>
        <tbody>${rows}</tbody></table></div></div>`;
    }).join("");
  } catch (e) {
    notice.textContent = "Could not load owed list: " + e.message;
  }
}

/* Mark paid: first tap arms the button, second tap confirms — no accidents. */
document.getElementById("owedList").addEventListener("click", async ev => {
  const btn = ev.target.closest(".markpaid");
  if (!btn) return;
  const notice = document.getElementById("owedNotice");
  if (!btn.dataset.armed) {
    btn.dataset.armed = "1";
    btn.textContent = "Tap again to confirm — mark " + btn.dataset.name + " paid";
    setTimeout(() => { if (btn.isConnected) { delete btn.dataset.armed; btn.textContent = "Mark paid"; } }, 6000);
    return;
  }
  btn.disabled = true;
  btn.textContent = "Marking paid…";
  try {
    const res = await TowerSync.markPaid(btn.dataset.last, btn.dataset.first);
    notice.textContent = res.marked
      ? "✓ " + res.name + " marked paid — " + res.marked + " shift" + (res.marked === 1 ? "" : "s") + ", paid date " + res.paidDate + ", highlight cleared in Master Hours."
      : "No yellow rows found for " + res.name + " — nothing was changed.";
    loadOwed();
  } catch (e) {
    notice.textContent = "Could not mark paid: " + e.message;
    btn.disabled = false;
    delete btn.dataset.armed;
    btn.textContent = "Mark paid";
  }
});

/* Called by auth.js whenever sign-in state changes. */
window.towerOnAuth = function (user) {
  if (user && (user.email || "").toLowerCase() !== "bismark@traveleventstaffing.com") { location.replace("../portal/"); return; }
  if (user && !loaded) loadOwed();
};

(async function init() {
  if (window.TowerAuth) await window.TowerAuth.ready;
  if (window.TowerAuth && !window.TowerAuth.user) {
    document.getElementById("owedNotice").textContent = "🔒 Sign in above with an admin account to see who we owe.";
    return;
  }
  loadOwed();
})();
