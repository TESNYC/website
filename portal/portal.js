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
    if (data.mustReset) { showForcedReset(); return; }
    const shifts = (data.shifts || []).slice().sort((a, b) => shiftDate(b) - shiftDate(a));
    setupExpenses(shifts);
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

/* ---------- Expenses: submit against my own shifts + my submissions ---------- */
function setupExpenses(shifts) {
  const panel = document.getElementById("expensePanel");
  if (!panel || !shifts.length) return;
  panel.style.display = "";
  document.getElementById("myExpPanel").style.display = "";
  const sel = document.getElementById("exShift");
  sel.innerHTML = shifts.map(s =>
    `<option value="${s.shiftId}">${shiftDate(s).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })} — ${s.event} — ${s.job}</option>`).join("");
  const setDate = () => {
    const s = shifts.find(x => x.shiftId === sel.value);
    if (s) document.getElementById("exDate").value = shiftDate(s).toISOString().slice(0, 10);
  };
  sel.addEventListener("change", setDate);
  setDate();
  loadMyExpenses();
}

async function loadMyExpenses() {
  const body = document.getElementById("exBody");
  if (!body) return;
  try {
    const rows = await TowerSync.loadMyExpenses();
    body.innerHTML = rows.length ? rows.map(r =>
      `<tr><td>${r.date}</td><td>${r.event}</td><td>${money(r.amount)}</td><td>${r.reason}</td>` +
      `<td>${r.status === "Pending" ? '<span style="color:var(--gold)">Pending approval</span>' : r.status}</td>` +
      `<td>${r.receipt ? '<a href="' + r.receipt + '" target="_blank" rel="noopener" style="color:var(--gold)">View</a>' : "—"}</td></tr>`).join("")
      : "<tr><td colspan='6'>No expenses submitted yet.</td></tr>";
  } catch (e) {
    body.innerHTML = "<tr><td colspan='6'>Could not load: " + e.message + "</td></tr>";
  }
}

function fileToPayload(file) {
  return new Promise((resolve, reject) => {
    if (!file) return resolve({});
    const done = (dataUrl, name, mime) => resolve({ fileData: String(dataUrl).split(",")[1] || "", fileName: name, fileMime: mime });
    if (file.type.indexOf("image/") === 0 && file.size > 2500000) {
      // Downscale big phone photos so the upload stays fast and reliable.
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
        const c = document.createElement("canvas");
        c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(img.src);
        done(c.toDataURL("image/jpeg", 0.82), file.name.replace(/\.[^.]+$/, "") + ".jpg", "image/jpeg");
      };
      img.onerror = reject;
      img.src = URL.createObjectURL(file);
    } else {
      const r = new FileReader();
      r.onload = () => done(r.result, file.name, file.type || "");
      r.onerror = reject;
      r.readAsDataURL(file);
    }
  });
}

document.getElementById("expenseForm").addEventListener("submit", async ev => {
  ev.preventDefault();
  const f = ev.target, msg = document.getElementById("exMsg"), btn = document.getElementById("exSubmit");
  const amount = Number(f.amount.value);
  if (!f.shiftId.value) { msg.textContent = "Pick the shift this expense belongs to."; return; }
  if (!(amount > 0)) { msg.textContent = "Enter an amount above $0."; return; }
  btn.disabled = true; msg.textContent = "Sending…";
  try {
    const file = document.getElementById("exFile").files[0];
    const payload = await fileToPayload(file);
    const res = await TowerSync.submitExpense(Object.assign({
      shiftId: f.shiftId.value, date: f.date.value, amount,
      reason: f.reason.value, note: f.note.value.trim()
    }, payload));
    msg.textContent = res.status === "Posted"
      ? "✓ Posted — " + money(amount) + " added to that shift's expenses."
      : "✓ Submitted — " + money(amount) + " is waiting on Bismark's approval. Once approved it's added to that shift's expenses.";
    msg.style.color = "#7fc97f";
    f.amount.value = ""; f.note.value = ""; document.getElementById("exFile").value = "";
    loadMyExpenses();
    if (res.status === "Posted") loadMine();
  } catch (e) {
    msg.textContent = "Could not submit: " + e.message;
    msg.style.color = "var(--red)";
  }
  btn.disabled = false;
});

/* ---------- Forced first-login password reset ----------
 * Accounts Bismark creates carry a temporary password and a "Must Reset"
 * flag in Staff Logins. Until the staffer sets their own password, the
 * portal shows ONLY this panel — no shifts, no expenses, nothing. */
function showForcedReset() {
  const main = document.getElementById("pageMain");
  [...main.children].forEach(el => {
    if (el.id !== "portalNotice" && el.id !== "resetPanel") el.style.display = "none";
  });
  document.getElementById("resetPanel").style.display = "";
  document.getElementById("portalNotice").textContent = "Welcome — set your own password to continue.";
}

document.getElementById("resetForm").addEventListener("submit", async ev => {
  ev.preventDefault();
  const pw = document.getElementById("rsNew").value;
  const pw2 = document.getElementById("rsConfirm").value;
  const msg = document.getElementById("rsMsg");
  const btn = document.getElementById("rsSubmit");
  if (pw.length < 8) { msg.textContent = "Use at least 8 characters."; msg.style.color = "var(--red)"; return; }
  if (pw !== pw2) { msg.textContent = "Those passwords don't match."; msg.style.color = "var(--red)"; return; }
  btn.disabled = true;
  try {
    await firebase.auth().currentUser.updatePassword(pw);
    await TowerSync.passwordResetDone();
    msg.textContent = "✓ Password set — loading your page…";
    msg.style.color = "#7fc97f";
    location.reload();
  } catch (e) {
    msg.textContent = "Could not set your password: " + e.message + " If it asks for a recent login, sign out and back in with the temporary password, then try again.";
    msg.style.color = "var(--red)";
    btn.disabled = false;
  }
});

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
