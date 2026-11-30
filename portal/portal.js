/* Staff Portal — a staffer sees ONLY their own shifts, hours, and owed pay.
 * The endpoint decides whose rows come back: the signed-in email must be
 * linked to a staff name in Master Hours' "Staff Logins" tab. Admin accounts
 * get no staff view here, and nothing on the website links to admin tools. */
const money = n => "$" + (Number(n) || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const isOwed = s => (typeof s.owed === "boolean") ? s.owed : !s.paidDate;
let loaded = false;

async function loadMine() {
  const notice = document.getElementById("portalNotice");
  notice.textContent = "Loading your shifts from Master Hours… (first load can take ~15 seconds while Google's script wakes up)";
  try {
    const data = await TowerSync.loadMyShifts();
    loaded = true;
    if (data.approved === false) {
      notice.textContent = "Your account is pending approval. Bismark reviews every signup and designates each account as admin or staff — once he approves you, your shifts, hours, and owed pay appear here automatically. No approval, no access.";
      document.getElementById("pBody").innerHTML = "<tr><td colspan='10'>Pending approval — check back after Bismark approves your account.</td></tr>";
      return;
    }
    if (data.admin) {
      notice.textContent = "This is an admin account. The staff page only shows personal shifts, and admin tools are not linked from this website.";
      document.getElementById("pBody").innerHTML = "<tr><td colspan='10'>Nothing to show here for an admin account.</td></tr>";
      return;
    }
    if (!data.linked) {
      notice.textContent = "Your login isn't linked to a staff name yet. Once Bismark adds your email in Master Hours (Staff Logins tab), your shifts, hours, and owed pay appear here automatically.";
      document.getElementById("pBody").innerHTML = "<tr><td colspan='10'>Not linked yet — see the note above.</td></tr>";
      return;
    }
    const shifts = (data.shifts || []).slice().sort((a, b) => shiftDate(b) - shiftDate(a));
    const owed = shifts.filter(isOwed);
    const owedSum = owed.reduce((a, s) => a + shiftDaily(s), 0);
    const now = new Date();
    const thisMonth = shifts.filter(s => shiftDate(s).getMonth() === now.getMonth() && shiftDate(s).getFullYear() === now.getFullYear());
    document.getElementById("pTitle").textContent = "My Shifts — " + (data.name || "");
    document.getElementById("pOwed").textContent = money(owedSum);
    document.getElementById("pHours").textContent = thisMonth.reduce((a, s) => a + (Number(s.hours) || 0), 0);
    document.getElementById("pHoursSub").textContent = now.toLocaleDateString("en-US", { month: "long", year: "numeric" });
    document.getElementById("pCount").textContent = shifts.length;
    notice.textContent = owed.length
      ? "Live from Master Hours For Staff — you have " + owed.length + " unpaid shift" + (owed.length === 1 ? "" : "s") + "."
      : "Live from Master Hours For Staff — you're all paid up.";
    document.getElementById("pBody").innerHTML = shifts.length ? shifts.map(s =>
      `<tr><td>${shiftDate(s).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}</td>` +
      `<td>${s.event}</td><td>${s.job}</td><td>${s.start} – ${s.end}</td><td>${s.hours}</td>` +
      `<td>${money(s.rate)}</td><td>${money(shiftTotal(s))}</td><td>${money(s.expenses || 0)}</td>` +
      `<td>${money(shiftDaily(s))}</td>` +
      `<td>${isOwed(s) ? '<span style="color:var(--red);font-weight:bold">Owed</span>' : '<span style="color:#7bc47f">Paid</span>'}</td></tr>`).join("")
      : "<tr><td colspan='10'>No shifts on file yet this year.</td></tr>";
  } catch (e) {
    notice.textContent = "Could not load your shifts: " + e.message;
  }
}

/* Called by auth.js whenever sign-in state changes. One login door, three
 * landings: Bismark (admin) is routed straight to his Command Tower;
 * each staffer lands here and sees only their own info. */
const ADMIN_EMAILS = ["bismark@traveleventstaffing.com"];
window.towerOnAuth = function (user) {
  if (user && ADMIN_EMAILS.indexOf((user.email || "").toLowerCase()) >= 0) { location.replace("../tower/"); return; }
  if (user && !loaded) loadMine();
};

(async function init() {
  if (window.TowerAuth) await window.TowerAuth.ready;
  const u = window.TowerAuth && window.TowerAuth.user;
  if (u && ADMIN_EMAILS.indexOf((u.email || "").toLowerCase()) >= 0) { location.replace("../tower/"); return; }
  if (u && !loaded) loadMine();
})();
