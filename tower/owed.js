/* Who We Owe — every yellow (owed) row in Master Hours, grouped by person. */
const money = n => "$" + (Number(n) || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const isOwed = s => (typeof s.owed === "boolean") ? s.owed : !s.paidDate;
let loaded = false;
let lastGroups_ = {};
let owedTotals_ = { grand: 0, people: 0, shifts: 0 };
const owedQuiet_ = fn => (window.TessaBusy && TessaBusy.quiet) ? TessaBusy.quiet(fn) : fn();
function owedPaintTotals_() {
  document.getElementById("owedTotal").textContent = money(owedTotals_.grand);
  document.getElementById("owedPeople").textContent = owedTotals_.people;
  document.getElementById("owedShifts").textContent = owedTotals_.shifts;
}

function loadOwed(quiet) {
  return quiet ? owedQuiet_(loadOwedInner_) : loadOwedInner_();
}
async function loadOwedInner_() {
  const notice = document.getElementById("owedNotice");
  if (!loaded) {
    notice.textContent = "Loading your payroll from Master Hours… (first load can take ~15 seconds while Google's script wakes up)";
    document.getElementById("owedTotal").textContent = "Loading…";
  }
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
    lastGroups_ = byPerson;
    const grand = owed.reduce((a, s) => a + shiftDaily(s), 0);
    owedTotals_ = { grand, people: people.length, shifts: owed.length };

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
      return `<div class="panel owed-person" data-name="${k.replace(/"/g, "&quot;")}"><h2>${k} — <span style="color:var(--red)">${money(p.total)}</span> <span style="color:var(--mut);font-size:.85rem">(${p.shifts.length} shift${p.shifts.length === 1 ? "" : "s"})</span></h2>
        <div style="display:flex;gap:10px;flex-wrap:wrap;margin:10px 0 14px">
          <a class="btn" href="https://www.wellsfargo.com/biz/" target="_blank" rel="noopener" style="text-decoration:none">Pay ${money(p.total)} at Wells Fargo →</a>
          <button class="ghost markpaid" data-last="${p.last.replace(/"/g, "&quot;")}" data-first="${p.first.replace(/"/g, "&quot;")}" data-name="${k.replace(/"/g, "&quot;")}">Mark paid</button>
          <button class="ghost owed-seeshifts" aria-expanded="false">See shifts ▸</button>
        </div>
        <div class="owed-shifts" style="overflow-x:auto;display:none"><table>
        <thead><tr><th>Date</th><th>Event</th><th>Job</th><th class="hide-m">Time</th><th>Hours</th><th>Rate</th><th>Pay</th><th>Expenses</th><th>Owed</th></tr></thead>
        <tbody>${rows}</tbody></table></div></div>`;
    }).join("");
  } catch (e) {
    notice.textContent = "Could not load owed list: " + e.message;
  }
}

/* Payment notification (Bismark, Dec 3): when someone is marked paid,
 * they hear about it — email until they have the app, then the app
 * (portal inbox + push). TessaMsg already routes it that way. The
 * message carries the total, the event for each shift, and a thank-you. */
async function notifyPaid_(name, first, last, grp, paidDate) {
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
  const grp = lastGroups_[btn.dataset.name];
  /* Optimistic (Dec 16): person + totals clear on confirm; endpoint,
   * Xero, notification and reconciling reload run quiet behind it. */
  const section = btn.closest(".owed-person");
  if (section) section.remove();
  if (grp) {
    owedTotals_.grand -= grp.total;
    owedTotals_.shifts = Math.max(0, owedTotals_.shifts - grp.shifts.length);
    owedTotals_.people = Math.max(0, owedTotals_.people - 1);
    delete lastGroups_[btn.dataset.name];
  }
  owedPaintTotals_();
  notice.textContent = "✓ " + btn.dataset.name + " marked paid — updating…";
  owedQuiet_(async () => {
    try {
      const res = await TowerSync.markPaid(btn.dataset.last, btn.dataset.first);
      if (res.marked && grp) {
        let note = "";
        try { note = await notifyPaid_(res.name || btn.dataset.name, btn.dataset.first, btn.dataset.last, grp, res.paidDate); }
        catch (e) { note = "the payment notification could not be sent (" + e.message + ")"; }
        notice.textContent = "✓ " + res.name + " marked paid — " + res.marked + " shift" + (res.marked === 1 ? "" : "s") + ", paid date " + res.paidDate + ", highlight cleared in Master Hours. Notification: " + note + ".";
      } else {
        notice.textContent = res.marked
          ? "✓ " + res.name + " marked paid — " + res.marked + " shift" + (res.marked === 1 ? "" : "s") + ", paid date " + res.paidDate + ", highlight cleared in Master Hours."
          : "No yellow rows found for " + res.name + " — nothing was changed.";
      }
    } catch (e) {
      notice.textContent = "Could not mark paid: " + e.message + " — " + btn.dataset.name + " is back on the list below.";
    }
    loadOwed(true);
  });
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

/* Shift table collapsed by default (Dec 16, Bismark). */
document.addEventListener("click", ev => {
  const btn = ev.target.closest(".owed-seeshifts");
  if (!btn) return;
  const box = btn.closest(".panel").querySelector(".owed-shifts");
  if (!box) return;
  const open = box.style.display !== "none";
  box.style.display = open ? "none" : "";
  btn.textContent = open ? "See shifts ▸" : "Hide shifts ▾";
  btn.setAttribute("aria-expanded", String(!open));
});
