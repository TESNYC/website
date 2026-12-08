/* Who We Owe — every yellow (owed) row in Master Hours, grouped by person. */
const money = n => "$" + (Number(n) || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const isOwed = s => (typeof s.owed === "boolean") ? s.owed : !s.paidDate;
let loaded = false;
let lastGroups_ = {};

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
    lastGroups_ = byPerson;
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
          <a class="btn wfpay" href="https://www.wellsfargo.com/biz/" target="_blank" rel="noopener" style="text-decoration:none">Pay ${money(p.total)} at Wells Fargo →</a>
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

/* Pay at Wells Fargo — app first (Bismark, Dec 7-8): inside the TES
 * ONSITE app, the plain target="_blank" link ejected straight to Chrome
 * without ever trying the Wells Fargo app. In-app only, a tap now tries
 * the bank's app first and falls back to the web page when no app takes it:
 *  - Android: a package-pinned intent (com.wf.wellsfargomobile — the Play
 *    Store package for Wells Fargo Mobile) with the web page as its own
 *    built-in browser fallback.
 *  - iOS: a cascade through the native AppLauncher plugin (build 61+).
 *    Its openUrl calls UIApplication.open NATIVELY and resolves
 *    {completed} — the real completion flag — so each step fires only
 *    when the previous one genuinely opened nothing:
 *      1. wellsfargo:// — the app's scheme, opened natively. (The Dec 7
 *         attempt navigated the webview to this scheme; WKWebView
 *         silently drops unknown schemes from page JS, so that test
 *         proved nothing. A native open is a different path.)
 *      2. WF's claimed login ulink (WF_ULINK_ below). An https open only
 *         hands off when the app claims the URL, and Wells Fargo serves
 *         NO AASA on www.wellsfargo.com (verified Dec 8: 404 for browser
 *         and Applebot user agents alike), so build 61's /biz/ open
 *         could never hand off. Their real AASA lives on
 *         connect.secure.wellsfargo.com and claims /auth/login/ulink/*
 *         for com.wf.mobilebanking.
 *      3. window.open of the web page.
 *    Older shells without the plugin keep the legacy path: webview
 *    scheme attempt, then the web page if the page never loses focus
 *    in 1.6s.
 * Desktop (and any non-app browser) never enters this handler — the plain
 * new-tab link is untouched there. */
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
/* The one Wells Fargo URL the app itself claims as a universal link
 * nearest a banking destination: the login ulink from WF's AASA on
 * connect.secure.wellsfargo.com (its appIDs include
 * 4E5S3W9PH8.com.wf.mobilebanking; read Dec 8, 2026). Trailing slash
 * included — the claimed pattern is /auth/login/ulink/*. */
const WF_ULINK_ = "https://connect.secure.wellsfargo.com/auth/login/ulink/";
/* iOS app-first cascade for current shells (see the section comment
 * above): scheme natively, then the claimed ulink, then the web page.
 * Settles silently once anything has opened. */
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
document.getElementById("owedList").addEventListener("click", ev => {
  const a = ev.target.closest(".wfpay");
  if (!a || !wfInApp_()) return;
  const web = a.getAttribute("href");
  if (wfPlatform_() === "android") {
    ev.preventDefault();
    location.href = "intent://www.wellsfargo.com/biz/#Intent;scheme=https;package=com.wf.wellsfargomobile;S.browser_fallback_url=" + encodeURIComponent(web) + ";end";
    return;
  }
  /* iOS, current shell: run the app-first cascade through the native
   * AppLauncher plugin — scheme natively, then WF's claimed login
   * ulink, then the web page (see wfOpenInWfApp_). */
  try {
    const C = wfCap_();
    const launcher = C && C.Plugins && C.Plugins.AppLauncher;
    if (launcher && typeof launcher.openUrl === "function") {
      ev.preventDefault();
      wfOpenInWfApp_(launcher, web);
      return;
    }
  } catch (e) { /* plugin lookup failed — use the legacy path below */ }
  /* iOS, older shell without the plugin: wellsfargo:// scheme attempt;
   * if the page never loses focus within 1.6s the app isn't there, so
   * the web page opens the old way. If the app did take it, the
   * elapsed-time guard stops the fallback from firing when Bismark
   * returns to Tessa afterwards. */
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
  btn.disabled = true;
  btn.textContent = "Marking paid…";
  const grp = lastGroups_[btn.dataset.name];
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
