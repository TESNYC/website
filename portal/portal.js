/* Staff Portal — a staffer sees ONLY their own shifts, hours, and owed pay.
 * The endpoint decides whose rows come back: the signed-in email must be
 * linked to a staff name in Master Hours' "Staff Logins" tab. Admin accounts
 * get no staff view here, and nothing on the website links to admin tools. */
/* No double-tap zoom (Bismark, Dec 14 2026): belt-and-braces JS
 * guard. dblclick/gesturestart preventDefault stops zoom gestures
 * WITHOUT eating taps — click events still fire normally, so the
 * POB double-tap confirm (two clicks) keeps working. No touchend
 * preventDefault: that would swallow the second tap's click. */
document.addEventListener("dblclick", function (e) { e.preventDefault(); }, { passive: false });
document.addEventListener("gesturestart", function (e) { e.preventDefault(); }, { passive: false });
const money = n => "$" + (Number(n) || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const isOwed = s => (typeof s.owed === "boolean") ? s.owed : !s.paidDate;
/* The job's full address under the event, so staff know where to go.
 * Tapping it opens directions in their maps app. Shown only when an
 * address was put on the shift; a shift without one shows as before. */
function addrLine(s){
  const a = (s.siteAddress || "").trim();
  if (!a) return "";
  return '<br><a href="https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(a) +
    '" target="_blank" rel="noopener" style="color:var(--gold);font-size:.85rem">📍 ' + a + '</a>';
}
let loaded = false;
let loadedFor = ""; // email whose data is on screen — an account switch must reload (BUG-016)
/* Sign-in pop-up sequence (Bismark, Dec 14 2026): notifications
 * FIRST, profile second, never stacked. The notifications pop-up
 * shows on each sign-in while notifications are not enabled on
 * this device; Not now / ✕ / backdrop / Escape all continue to the
 * profile pop-up if that is still owed. Already enabled = no
 * notifications pop-up at all. */
let notifPromptState_ = "pending"; // pending | ready | open | done | enabled
let notifPromptStarted_ = false;
let pushActionInFlight_ = false;
let authHadUser_ = false;
let signedOutSinceLoad_ = false;
let profileAutoPromptOwed_ = false;
let profileManualQueued_ = false;
let profileAutoPromptOpened_ = false;
let profileModalSeen_ = false;
/* New-shift pop-up (Bismark, Dec 14 2026): unread shift alerts
 * (assigned / changed / cancelled — kind "alert" inbox docs the
 * Tower writes on every shift save) POP UP for every staffer,
 * on sign-in and live while the portal is open. Sequence:
 * notifications first, then new-shift pop-up(s), then profile —
 * never stacked. Dismissing marks the message read, so it pops
 * once; it stays in Messages either way. */
let pendingShiftAlerts_ = [];
let shownShiftAlertIds_ = new Set();
let openShiftAlertId_ = "";

/* First load after sign-in runs behind the black TessaBoot screen
 * (Dec 4, 2026 — the same rule Bismark set for the Tower): no
 * half-loaded stats, dashes or "Loading…" rows flash at the staffer.
 * The screen lifts the moment the load settles; a failed first load
 * shows its error and a Retry on the black screen itself. Later
 * reloads (after posting an expense, etc.) skip the screen — the
 * small busy pill covers those. */
async function loadMine() {
  const boot = !loaded && window.TessaBoot;
  if (boot) window.TessaBoot.show();
  try { await loadMine_(); } catch (e) { /* loadMine_ reports its own errors; anything escaping still counts as a failed load below */ }
  if (boot) {
    if (loaded) window.TessaBoot.hide();
    else window.TessaBoot.error("Couldn't load your shifts just now. Check your connection and try again.", () => loadMine());
  }
}

/* Speed fix (Dec 4, 2026): the same on-device cache as the Tower
 * (sync.js TessaCache). Only a COMPLETE staff payload is cacheable —
 * linked, approved, not admin, no forced password reset pending —
 * so a cached paint can never shortcut the approval gate or the
 * forced-reset panel: those states always come from a live answer.
 * A different staffer's leftover entry is purged on sight. */
function cacheableMine_(d) {
  return !!(d && d.linked && d.approved !== false && !d.admin && !d.mustReset && Array.isArray(d.shifts));
}
function cacheTimeStrP_(ms) { return new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }); }
let mineCachePaintAt_ = 0;
async function loadMine_() {
  const notice = document.getElementById("portalNotice");
  const myEmail = ((window.TowerAuth && window.TowerAuth.user && window.TowerAuth.user.email) || "").toLowerCase();
  mineCachePaintAt_ = 0;
  if (!loaded && window.TessaCache) {
    const c = window.TessaCache.get("myShifts");
    if (c && myEmail && c.email !== myEmail) window.TessaCache.drop("myShifts");
    else if (c && myEmail && cacheableMine_(c.data)) {
      mineCachePaintAt_ = c.at;
      loaded = true;
      loadedFor = myEmail;
      renderMine_(c.data);
    }
  }
  try {
    const data = await TowerSync.loadMyShifts();
    loaded = true;
    loadedFor = myEmail;
    if (window.TessaCache && myEmail && cacheableMine_(data)) window.TessaCache.set("myShifts", myEmail, data);
    renderMine_(data);
  } catch (e) {
    if (!mineCachePaintAt_) { notice.textContent = "Could not load your shifts: " + e.message; notice.style.display = ""; }
  }
}

/* Identical home structure for every approved staffer (Dec 12
 * 2026): boxes exist in the HTML; only pending/admin/unlinked
 * states hide them. Counts (shifts/docs/pickups) change contents
 * and badges, never which boxes are on screen. */
function setHomeBoxes_(show) {
  ["pickupsTop","upcomingBox","completedBox","portalLaunchers","msgPanel","offerPanel","chatPanel","officePanel","calPanel","clockPanel"].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.style.display = show ? (id === "portalLaunchers" ? "flex" : "") : "none";
  });
}
/* Full first name at FULL double size, always (Bismark, Dec 14
 * 2026: "I want to see the full name" + "No shrinking"). Short
 * names: one line, "Hello {name}". Long names stack:
 *   Hello
 *   {name}
 * Decided by measured fit at full size; no ellipsis, no shrink. */
function fitHelloName_() {
  const el = document.getElementById("helloName");
  if (!el || el.hidden) return;
  el.style.fontSize = "";
  el.classList.remove("stacked");
  el.style.whiteSpace = "nowrap";
  const fits = el.scrollWidth <= el.clientWidth;
  el.style.whiteSpace = "";
  if (!fits) el.classList.add("stacked");
}
window.addEventListener("resize", fitHelloName_);
function renderMine_(data) {
  const notice = document.getElementById("portalNotice");
    /* Header greeting FIRST (Bismark, Dec 13 2026): Hello {first
     * name} in bio-card gold beside the seal; MY SHIFTS on the
     * right. Set before any setup call so a setup hiccup can
     * never leave the old header standing. */
    try {
      const helloGold = document.getElementById("helloGold");
      const helloName = document.getElementById("helloName");
      if (helloGold && helloName && data && data.name) {
        helloGold.textContent = String(data.name).trim().split(/\s+/)[0];
        helloName.hidden = false;
        helloName.style.display = "";
        fitHelloName_();
      }
    } catch (e) {}
    if (data.approved === false) {
      cancelNotificationPrompt_();
      setHomeBoxes_(false);
      notice.style.display = ""; notice.textContent = "Your account is pending approval. Bismark reviews every signup and designates each account as admin or staff — once he approves you, your shifts, hours, and owed pay appear here automatically. No approval, no access.";
      document.getElementById("pBody").innerHTML = "<tr><td colspan='10'>Pending approval — check back after Bismark approves your account.</td></tr>";
      return;
    }
    if (data.admin) {
      cancelNotificationPrompt_();
      setHomeBoxes_(false);
      notice.style.display = ""; notice.textContent = "This is an admin account. The staff page only shows personal shifts, and admin tools are not linked from this website.";
      document.getElementById("pBody").innerHTML = "<tr><td colspan='10'>Nothing to show here for an admin account.</td></tr>";
      return;
    }
    if (!data.linked) {
      cancelNotificationPrompt_();
      setHomeBoxes_(false);
      notice.style.display = ""; notice.textContent = "Your login isn't linked to a staff name yet. Once Bismark adds your email in Master Hours (Staff Logins tab), your shifts, hours, and owed pay appear here automatically.";
      document.getElementById("pBody").innerHTML = "<tr><td colspan='10'>Not linked yet — see the note above.</td></tr>";
      return;
    }
    if (data.mustReset) { cancelNotificationPrompt_(); showForcedReset(); return; }
    setHomeBoxes_(true);
    const shifts = (data.shifts || []).slice().sort((a, b) => shiftDate(b) - shiftDate(a));
    setupClock(shifts);
    setupExpenses(shifts);
    setupDocuments();
    initNotificationPrompt_(((window.TowerAuth && window.TowerAuth.user && window.TowerAuth.user.email) || loadedFor || ""));
    setupProfile();
    initInbox();
    initOffersP(data.name);
    const startToday = new Date(); startToday.setHours(0, 0, 0, 0);
    const upcoming = shifts.filter(s => shiftDate(s) >= startToday).sort((a, b) => shiftDate(a) - shiftDate(b));
    initOfficeP(data.name, upcoming);
    setupTrips(data.name);
    setupCalendar();
    const owed = shifts.filter(isOwed);
    const owedSum = owed.reduce((a, s) => a + shiftDaily(s), 0);
    const now = new Date();
    const thisMonth = shifts.filter(s => shiftDate(s).getMonth() === now.getMonth() && shiftDate(s).getFullYear() === now.getFullYear());
    document.getElementById("pTitle").textContent = "✅ Completed Shifts — " + (data.name || "");
    document.getElementById("pTitleUp").textContent = "🆕 Upcoming Shifts — " + (data.name || "");
    document.getElementById("pOwed").textContent = money(owedSum);
    /* Earnings — Year to Date (Bismark, Dec 14 2026, revised same
     * day): PAID shifts only — "YTD should not change unless I pay
     * the last shift." Owed-but-unpaid shifts do not count until
     * paid; future scheduled shifts never count. Shift pay only
     * (shiftTotal, expenses excluded). The endpoint computes it in
     * the data (earningsYtd); this render applies the same rule as
     * fallback for older payloads/caches. */
    const ytdSum = (typeof data.earningsYtd === "number") ? data.earningsYtd
      : shifts.filter(s => { const d = shiftDate(s);
          const paid = (typeof s.paid === "boolean") ? s.paid : ShiftStatus(s) === "Paid";
          return paid && d.getFullYear() === now.getFullYear() && d <= now; })
        .reduce((a, s) => a + shiftTotal(s), 0);
    document.getElementById("pYtd").textContent = money(ytdSum);
    document.getElementById("pYtdSub").textContent = String(now.getFullYear());
    document.getElementById("pHours").textContent = thisMonth.reduce((a, s) => a + (Number(s.hours) || 0), 0);
    document.getElementById("pHoursSub").textContent = now.toLocaleDateString("en-US", { month: "long", year: "numeric" });
    if (window.TessaSnapshot) {
      const nx = upcoming[0];
      window.TessaSnapshot.write({
        role: "staff", title: "MY NEXT SHIFT",
        line1: nx ? shiftDate(nx).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }) + " · " + (nx.start || "") + (nx.end ? "–" + nx.end : "") : "No upcoming shifts",
        line2: nx ? (nx.event || "") + (nx.siteAddress ? " — " + nx.siteAddress : "") : "",
        line3: owedSum > 0 ? "Owed to me: " + money(owedSum) + " · " + owed.length + " shift" + (owed.length === 1 ? "" : "s") : "All paid up ✓"
      });
    }
    document.getElementById("pCount").textContent = shifts.length;
    /* Status banner removed (Bismark, Dec 14 2026 — circled it in
     * red): no "Live from Master Hours…" bubble in either the
     * paid-up or owed state, for anyone. */
    notice.style.display = "none";
    /* Completed vs Upcoming pop-ups (Bismark, Dec 14 2026): home
     * carries only the two buttons; each list opens in its own
     * pop-up window. Upcoming = today or later, soonest first;
     * Completed = before today, most recent first. Identical
     * boxes for every staffer — counts ride the button badges. */
    const completed = shifts.filter(s => shiftDate(s) < startToday);
    document.getElementById("upcomingBadge").textContent = upcoming.length ? "(" + upcoming.length + ")" : "";
    document.getElementById("completedBadge").textContent = completed.length ? "(" + completed.length + ")" : "";
    const shiftRows_ = (list, emptyText) => list.length ? list.map((s, i) =>
      `<tr><td>${shiftDate(s).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}</td>` +
      `<td>${escP(s.event)}${addrLine(s)}${s.report ? `<br><span style="color:var(--gold-light);font-size:.85rem">Report: ${cleanReportP_(s.report)}</span>` : ""}<br><a href="#" class="add-cal" data-i="${i}" style="color:var(--gold);font-size:.85rem">📅 Add to Calendar</a></td><td>${escP(s.job)}</td><td>${TZHelp.range(s, false)}</td><td>${s.hours}</td>` +
      `<td>${money(s.rate)}</td><td>${money(shiftTotal(s))}</td><td>${money(s.expenses || 0)}</td>` +
      `<td>${money(shiftDaily(s))}</td>` +
      `<td>${ShiftStatus(s) === "Owed" ? '<span style="color:var(--red);font-weight:bold">Owed</span>' : ShiftStatus(s) === "Scheduled" ? '<span style="color:#b8b8b8">Scheduled</span>' : '<span style="color:#7bc47f">Paid</span>'}</td></tr>`).join("")
      : "<tr><td colspan='10'>" + emptyText + "</td></tr>";
    document.getElementById("pBodyUp").innerHTML = shiftRows_(upcoming, "No upcoming shifts.");
    document.getElementById("pBody").innerHTML = shiftRows_(completed, "No completed shifts yet this year.");
    [["#pBodyUp", upcoming], ["#pBody", completed]].forEach(([sel, list]) =>
      document.querySelectorAll(sel + " .add-cal").forEach(a => a.addEventListener("click", ev => {
        ev.preventDefault();
        const s = list[Number(a.dataset.i)];
        if (s) downloadShiftIcs(s);
      })));
}


/* ---------- Your Calendar: one-tap subscribe + per-shift .ics (V25, v0.53.0) ----------
 * The endpoint (mycal) hands back my personal calfeed URL — the
 * token on it is generated server-side and stored on my Staff
 * Logins row. Subscribing once puts every shift into my phone
 * calendar, kept current by the calendar app re-polling the feed.
 * v0.53.0 (Bismark, test 3): the copy-the-link instruction set is
 * gone — one "Add to my calendar" button opens Google Calendar's
 * add flow with the feed prefilled (tap, accept, done), and an
 * iPhone/Mac link hands the same feed to Apple Calendar via the
 * webcal:// scheme. The panel stays hidden until the endpoint
 * answers with a link (e.g. before the redeploy it simply never
 * appears). The per-shift "Add to Calendar" link in My Shifts is
 * untouched: a single-event .ics built right here from the shift
 * data already on the page — same time rules as the feed (the
 * shift's own zone as TZID, all-day when times are TBD) and no
 * timezone label in any visible text. */
async function setupCalendar() {
  const panel = document.getElementById("calPanel");
  if (!panel) return;
  try {
    const res = await TowerSync.mycal();
    if (!res || !res.ok || !res.feedUrl) { calUnavailable_(); return; }
    panel.style.display = "";
    const feed = String(res.feedUrl);
    document.getElementById("calAdd").href =
      "https://calendar.google.com/calendar/r?cid=" + encodeURIComponent(feed);
    document.getElementById("calApple").href = feed.replace(/^https?:\/\//i, "webcal://");
    // v0.54.0 (Bismark): one neutral "Connect calendar" button —
    // no platform is the default; tapping it offers both calendars
    // side by side, equal weight.
    const cc = document.getElementById("calConnect");
    if (cc) cc.addEventListener("click", () => {
      const ch = document.getElementById("calChoices");
      if (ch) ch.style.display = ch.style.display === "none" ? "flex" : "none";
    });
  } catch (e) { calUnavailable_(); }
}
function calUnavailable_() {
  const cc = document.getElementById("calConnect");
  if (cc) { cc.disabled = true; cc.textContent = "Calendar link unavailable — try again later"; }
}

function icsEscP(s) {
  return String(s == null ? "" : s).replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r\n|\r|\n/g, "\\n");
}
function icsFoldP(line) {
  let out = "", rest = String(line);
  while (rest.length > 75) { out += rest.slice(0, 72) + "\r\n "; rest = rest.slice(72); }
  return out + rest;
}
function parseMinsP(str) {
  const m = String(str || "").trim().match(/^(\d{1,2}):(\d{2})\s*([AP]M)?$/i);
  if (!m) return null;
  let h = Number(m[1]) % 12;
  if (m[3] && m[3].toUpperCase() === "PM") h += 12;
  return h * 60 + Number(m[2]);
}
function validTzP(tz) {
  if (!tz) return false;
  try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return true; } catch (e) { return false; }
}
function downloadShiftIcs(s) {
  const p2 = n => String(n).padStart(2, "0");
  const d = shiftDate(s);
  const ymd = dt => dt.getFullYear() + p2(dt.getMonth() + 1) + p2(dt.getDate());
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
  const sm = parseMinsP(s.start), em = parseMinsP(s.end);
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0",
    "PRODID:-//Travel Event Staffing//Tessa Calendar//EN",
    "BEGIN:VEVENT",
    "UID:" + (s.shiftId || "shift") + "@traveleventstaffing.com",
    "DTSTAMP:" + stamp,
    "SUMMARY:" + icsEscP((s.event || "") + " — " + (s.job || ""))];
  if (sm != null && em != null) {
    const tz = validTzP(s.tz) ? s.tz : "America/New_York";
    const hm = mins => p2(Math.floor(mins / 60)) + p2(mins % 60) + "00";
    const endD = new Date(d.getTime());
    if (em <= sm) endD.setDate(endD.getDate() + 1); // end at/before start = past midnight
    lines.push("DTSTART;TZID=" + tz + ":" + ymd(d) + "T" + hm(sm));
    lines.push("DTEND;TZID=" + tz + ":" + ymd(endD) + "T" + hm(em));
  } else {
    const next = new Date(d.getTime());
    next.setDate(next.getDate() + 1);
    lines.push("DTSTART;VALUE=DATE:" + ymd(d));
    lines.push("DTEND;VALUE=DATE:" + ymd(next));
  }
  const addr = String(s.siteAddress || "").trim();
  if (addr) lines.push("LOCATION:" + icsEscP(addr));
  const desc = ["Event: " + (s.event || ""), "Job: " + (s.job || "")];
  if (addr) desc.push("Address: " + addr);
  lines.push("DESCRIPTION:" + icsEscP(desc.join("\n")));
  lines.push("END:VEVENT", "END:VCALENDAR");
  const blob = new Blob([lines.map(icsFoldP).join("\r\n") + "\r\n"], { type: "text/calendar" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = (String(s.event || "Shift").replace(/[\\/:*?"<>|]/g, "").trim() || "Shift") +
    "-" + d.getFullYear() + "-" + p2(d.getMonth() + 1) + "-" + p2(d.getDate()) + ".ics";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

/* ---------- Time clock: clock in/out against my own shifts ----------
 * Location is stamped on each punch (with the staffer's permission) for
 * Bismark's review — it never blocks a punch. Sessions: Open at clock-in,
 * Pending at clock-out, and approved hours are what becomes owed pay. */
let CLOCK_SESSIONS = [], CLOCK_SHIFTS = [];
function setupClock(shifts) {
  const panel = document.getElementById("clockPanel");
  if (!panel) return;
  panel.style.display = "";
  CLOCK_SHIFTS = shifts || [];
  loadMyClock();
}
function cleanReportP_(v){
  var t = String(v || "").trim();
  var m = t.match(/(\d{1,2}):(\d{2}):\d{2}/);
  if (m && (t.indexOf("GMT") >= 0 || /^\w{3} \w{3} /.test(t))) {
    var h = Number(m[1]); var ap = h >= 12 ? "PM" : "AM"; h = h % 12; if (h === 0) h = 12;
    return h + ":" + m[2] + " " + ap;
  }
  return t;
}
function fmtClockTime(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  return isNaN(d) ? iso : d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}
function getLoc() {
  return new Promise(resolve => {
    if (!navigator.geolocation) return resolve({});
    const to = setTimeout(() => resolve({}), 4000);
    navigator.geolocation.getCurrentPosition(
      p => { clearTimeout(to); resolve({ lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy }); },
      () => { clearTimeout(to); resolve({}); },
      { enableHighAccuracy: true, timeout: 3500, maximumAge: 60000 });
  });
}
async function loadMyClock() {
  try {
    CLOCK_SESSIONS = await TowerSync.loadMyClock();
  } catch (e) { CLOCK_SESSIONS = []; }
  renderClock();
}
function renderClock() {
  const list = document.getElementById("clockList");
  const body = document.getElementById("clockBody");
  if (!list) return;
  const now = new Date();
  const windowStart = new Date(now); windowStart.setDate(windowStart.getDate() - 1);
  const windowEnd = new Date(now); windowEnd.setDate(windowEnd.getDate() + 1);
  const near = CLOCK_SHIFTS.filter(s => { const d = shiftDate(s); return d >= windowStart && d <= windowEnd; })
    .sort((a, b) => shiftDate(a) - shiftDate(b));
  list.innerHTML = near.length ? near.map(s => {
    const mine = CLOCK_SESSIONS.filter(x => x.shiftId === s.shiftId);
    const open = mine.find(x => x.status === "Open");
    const done = mine.filter(x => x.status !== "Open");
    let state, btn;
    if (open) {
      state = '<span style="color:var(--gold);font-weight:bold">Clocked in at ' + fmtClockTime(open.clockIn) + '</span>';
      btn = '<button onclick="doClock(\'out\', \'' + s.shiftId + '\')">Clock Out</button>';
    } else {
      state = done.length ? done.map(x => x.status.indexOf("Approved") === 0
        ? '<span style="color:#7bc47f">✓ Approved — ' + x.hours + ' hrs</span>'
        : x.status === "Pending"
          ? '<span style="color:var(--gold)">Waiting on approval — ' + x.hours + ' hrs</span>'
          : '<span style="color:var(--red)">' + x.status + '</span>').join("<br>")
        : '<span style="color:#b8b8b8">Not clocked in</span>';
      btn = '<button onclick="doClock(\'in\', \'' + s.shiftId + '\')">Clock In</button>';
    }
    return '<div style="display:flex;gap:10px;align-items:center;justify-content:space-between;border:1px solid var(--line);border-radius:12px;padding:10px 12px;margin-bottom:8px;flex-wrap:wrap">' +
      '<div><strong>' + shiftDate(s).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }) + ' — ' + s.event + '</strong><br>' +
      '<span style="color:#b8b8b8">' + s.job + ' · scheduled ' + TZHelp.range(s, false) + '</span>' + (s.report ? '<br><span style="color:var(--gold-light)">Report at ' + cleanReportP_(s.report) + ' — your clock starts then</span>' : '') + addrLine(s) + '<br>' + state + '</div>' +
      '<div>' + btn + '</div></div>';
  }).join("") : '<p style="color:#b8b8b8">No shifts today or tomorrow — your clock buttons appear here when a shift is near.</p>';
  if (body) {
    body.innerHTML = CLOCK_SESSIONS.length ? CLOCK_SESSIONS.map(x =>
      '<tr><td>' + x.date + '</td><td>' + x.event + '</td><td>' + fmtClockTime(x.clockIn) + '</td><td>' + fmtClockTime(x.clockOut) + '</td>' +
      '<td>' + (x.hours || "—") + '</td><td>' + (x.status === "Open"
        ? '<span style="color:var(--gold);font-weight:bold">Clocked in</span>'
        : x.status === "Pending"
          ? '<span style="color:var(--gold)">Pending approval</span>'
          : x.status.indexOf("Approved") === 0
            ? '<span style="color:#7bc47f">' + x.status + '</span>'
            : '<span style="color:var(--red)">' + x.status + '</span>') + '</td></tr>').join("")
      : '<tr><td colspan="6">No clock sessions yet.</td></tr>';
  }
}
async function doClock(kind, shiftId) {
  const msg = document.getElementById("clockMsg");
  msg.textContent = kind === "in" ? "Clocking in…" : "Clocking out…";
  msg.style.color = "#b8b8b8";
  try {
    const loc = await getLoc();
    const payload = Object.assign({ shiftId, time: new Date().toISOString() }, loc);
    const res = kind === "in" ? await TowerSync.clockIn(payload) : await TowerSync.clockOut(payload);
    msg.textContent = kind === "in"
      ? "✓ Clocked in at " + fmtClockTime(res.clockIn) + "." + (res.fence ? " Location check: " + res.fence + "." : "")
      : "✓ Clocked out — " + res.hours + " hrs sent to Bismark for approval." + (res.fence ? " Location check: " + res.fence + "." : "");
    msg.style.color = "#7fc97f";
    loadMyClock();
  } catch (e) {
    msg.textContent = "Could not clock " + kind + ": " + e.message;
    msg.style.color = "var(--red)";
  }
}

/* ---------- Expenses: submit against my own shifts + my submissions ---------- */
function setupExpenses(shifts) {
  const panel = document.getElementById("expensePanel");
  if (!panel) return;
  panel.style.display = "";
  document.getElementById("myExpPanel").style.display = "";
  const sel = document.getElementById("exShift");
  if (!shifts.length) {
    sel.innerHTML = '<option value="">No shifts yet this year</option>';
    loadMyExpenses();
    return;
  }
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
      `<td>${r.receipt ? '<a class="docview" href="' + r.receipt + '" target="_blank" rel="noopener" style="color:var(--gold)">View</a>' : "—"}</td></tr>`).join("")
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
  const file = document.getElementById("exFile").files[0];
  if (!file) { msg.textContent = "Attach the receipt photo or PDF first — an expense can't be submitted without a receipt, and nothing was recorded."; msg.style.color = "var(--red)"; return; }
  btn.disabled = true; msg.textContent = "Sending…";
  try {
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

/* ---------- Documents: my onboarding files ----------
 * Shown even with no shifts yet — onboarding comes before the first
 * shift. There is NO upload here (V23): staff return documents by
 * replying to their onboarding email with the files attached, and
 * the endpoint's intake files them into the same approval-first
 * flow — they wait in a pending folder until Bismark approves them
 * in the Tower, when they move into TESSA FILES > Staff Documents >
 * my folder. The list below is my documents with their status. */
function setupDocuments() {
  const panel = document.getElementById("docsPanel");
  if (!panel) return;
  panel.style.display = "";
  panel.querySelectorAll("button.packet-form").forEach(btn => {
    if (btn.dataset.bound) return;
    btn.dataset.bound = "1";
    btn.addEventListener("click", () => viewPacketForm(btn));
  });
  loadMyDocuments();
}


/* Dec 15 2026 (Bismark): all document dates one format MM/DD/YYYY,
 * chronological oldest first (same date: alphabetical by type).
 * Endpoint rows arrive mixed (02/01/2026 vs 2025-12-10) — normalize
 * at render so cached pages/endpoints can't show mixed formats. */
function docDateKey_(v){
  const s=String(v||"").trim(); let m=s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if(m) return (+m[1])*10000+(+m[2])*100+(+m[3]);
  m=s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if(m) return (+m[3])*10000+(+m[1])*100+(+m[2]);
  const d=new Date(s); return isNaN(d)?0:d.getFullYear()*10000+(d.getMonth()+1)*100+d.getDate();
}
function docDateFmt_(v){
  const k=docDateKey_(v); if(!k) return String(v||"");
  const p=n=>String(n).padStart(2,"0");
  return p(Math.floor(k/100)%100)+"/"+p(k%100)+"/"+Math.floor(k/10000);
}
function sortDocsChrono_(rows){
  return (rows||[]).slice().sort((a,b)=>docDateKey_(a.timestamp)-docDateKey_(b.timestamp)||String(a.docType||"").localeCompare(String(b.docType||"")));
}
function docStatusHtml_(status) {
  // Approval-first: documents wait for Bismark's review in the Tower.
  // No status = filed before the approval flow existed = on file.
  if (status === "Pending") return '<span style="color:#f7d57b">⏳ Pending review</span>';
  if (status === "Rejected") return '<span style="color:#e06c5c">⚠ Needs redo — please reply again with the corrected file</span>';
  return '<span style="color:#7fc97f">✓ Approved</span>';
}

async function loadMyDocuments() {
  const body = document.getElementById("docBody");
  if (!body) return;
  try {
    const rows = sortDocsChrono_(await TowerSync.loadMyDocuments());
    body.innerHTML = rows.length ? rows.map(r =>
      `<tr><td>${escP(r.docType || "")}</td><td>${docDateFmt_(r.timestamp)}</td><td>${escP(r.note || "")}</td>` +
      `<td>${docStatusHtml_(r.status || "")}</td>` +
      `<td>${r.fileId ? '<button type="button" class="docview" data-docrow="' + r.row + '" style="background:none;border:none;color:var(--gold);cursor:pointer;font:inherit;padding:0">View</button>' : "—"}</td></tr>`).join("")
      : "<tr><td colspan='5'>No documents uploaded yet.</td></tr>";
    body.querySelectorAll("button.docview").forEach(btn => btn.addEventListener("click", () => viewMyDocument(btn)));
  } catch (e) {
    body.innerHTML = "<tr><td colspan='5'>Could not load: " + e.message + "</td></tr>";
  }
}

/* V48 (Dec 6 2026): View opens MY copy through the endpoint, not
 * Drive. The files sit in TESSA FILES (owner-only — a W-9 holds an
 * SSN), so the old Drive link dead-ended at an access request. The
 * endpoint checks the row is mine and streams the file back.
 *
 * Dec 11 2026 (Bismark: "View doc doesn't show"): the streamed file
 * used to be rebuilt as a Blob and opened in a NEW TAB. Inside the
 * iOS app that silently shows nothing — WKWebView has no new-tab
 * surface for window.open and won't render a blob: PDF/image as a
 * top-level page. The document now renders IN the portal, in the
 * docViewer pop-up: images as <img>, PDFs page-by-page on canvas
 * via pdf.js (vendored, lazy-loaded only when a PDF is opened).
 * Same door for the Blank forms buttons (packetform). */
async function viewMyDocument(btn) {
  const row = btn && btn.dataset ? btn.dataset.docrow : "";
  if (!row) return;
  const tr = btn.closest("tr");
  const title = tr && tr.cells[0] ? tr.cells[0].textContent.trim() : "Document";
  await openDocFile_(btn, title, () => TowerSync.loadMyDocumentFile(row));
}

async function viewPacketForm(btn) {
  const item = btn && btn.dataset ? btn.dataset.form : "";
  if (!item) return;
  await openDocFile_(btn, item + " (blank form)", () => TowerSync.loadPacketForm(item));
}

let docViewerUrl_ = "";
/* The file currently in the viewer, kept only while it is open so the
 * Download button can save the ORIGINAL bytes (Dec 11 2026, Bismark:
 * "They should be able to download docs if they want"). */
let docViewerFile_ = null;
function closeDocViewer_() {
  const body = document.getElementById("docViewerBody");
  if (body) body.innerHTML = "";
  if (docViewerUrl_) { URL.revokeObjectURL(docViewerUrl_); docViewerUrl_ = ""; }
  docViewerFile_ = null;
  const dl = document.getElementById("docDownloadBtn");
  if (dl) dl.style.display = "none";
  const msg = document.getElementById("docDownloadMsg");
  if (msg) { msg.style.display = "none"; msg.textContent = ""; }
  if (window.TessaAds) TessaAds.show();
}

function docDownloadName_(fileName, title, mime) {
  let name = String(fileName || "").split(/[\\/]/).pop().trim();
  if (!name) name = String(title || "Document").replace(/\s*\(blank form\)\s*$/i, "").trim() || "Document";
  name = name.replace(/[\\/:*?"<>|]/g, "-").replace(/^\.+/, "")
    .replace(/\s+/g, " ").replace(/\s+\./g, ".").trim();
  if (!/\.[A-Za-z0-9]{2,5}$/.test(name)) {
    const ext = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png",
      "image/webp": "webp", "image/gif": "gif", "image/heic": "heic" }[mime] || "bin";
    name += "." + ext;
  }
  return name;
}

/* Save the open document on the phone. In the apps, blob: links and
 * a[download] are dead ends (WKWebView/Android WebView have no download
 * surface), so the native route writes the original file with
 * @capacitor/filesystem and hands it to the OS share sheet with
 * @capacitor/share — iPhone offers "Save to Files", Android the
 * usual save/share targets. Older app builds without those plugins
 * fall back to the web share sheet, then to a plain blob download.
 *
 * Dec 11 2026 (Bismark's build-63 test): the saved 1099 opened BLANK
 * in iOS Preview. The source PDF is clean (plain PDFium, renders
 * everywhere), so the file iOS received was not the verified bytes —
 * the old code wrote to CACHE and shared immediately, unverified.
 * Now: write to DATA (persistent, not purgeable cache), then stat +
 * read the file back and compare against the source bytes; share
 * ONLY on an exact match, retry the write once, else say so. The
 * share sheet never receives an unverified file again. */
/* Write the document to app storage and prove the bytes on disk are
 * exactly the source bytes before anyone shares them. Dec 11 2026
 * (Bismark's re-test): v248's DATA-only write + base64 STRING compare
 * rejected Joseph's 1099 PDFs on the real iPhone ("Couldn't prepare
 * that download") while other files went through — a string compare
 * is the wrong tool when the plugin may hand base64 back padded,
 * unpadded, wrapped, or url-safe, and a single directory/name is a
 * single point of failure. Now:
 *  - the bytes written are re-encoded canonically from f.bytes, so
 *    whatever format the endpoint sent cannot poison the write;
 *  - verification compares DECODED BYTES (stat size + byte-for-byte
 *    read-back), immune to base64 spelling differences;
 *  - attempts fall back DATA -> CACHE (CACHE is proven to write and
 *    share on Bismark's phone) -> CACHE with a space-free file name;
 *  - every failure carries a short step code (W/S/R/H + attempt) in
 *    the message Bismark sees, so a screenshot names the dead step.
 * The share sheet still only ever receives verified bytes. */
function bytesToBase64_(bytes) {
  let bin = "";
  const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
  }
  return btoa(bin);
}
function base64ToBytes_(data) {
  let s = String(data || "").replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
/* Dec 12 2026 (Bismark's Android 1.2 test, error "(SH)"): write +
 * verify passed, Share.share() rejected. Root cause: on Android the
 * share plugin hands the file to other apps through the app's
 * FileProvider, and file_paths.xml only exposes cache-path +
 * external-path — DATA (internal files dir) is NOT shareable, so
 * getUriForFile throws. The old loop stopped at the first verified
 * write (DATA) and never retried after a share rejection. Now:
 *  - Android tries CACHE first (shareable), then CACHE space-free,
 *    then EXTERNAL (also under a configured root);
 *  - iOS order is unchanged (DATA -> CACHE -> CACHE space-free);
 *  - a share rejection retries the NEXT location instead of dying;
 *  - if every Android share attempt fails, the verified file is
 *    saved into the public Documents folder with a clear message,
 *    so the staffer ends up with the file either way. */
function docDownloadTries_(f, platform) {
  const safeName = f.name.replace(/\s+/g, "_");
  if (platform === "android") {
    return [
      { directory: "CACHE", path: f.name },
      { directory: "CACHE", path: safeName },
      { directory: "EXTERNAL", path: f.name }
    ];
  }
  return [
    { directory: "DATA", path: f.name },
    { directory: "CACHE", path: f.name },
    { directory: "CACHE", path: safeName }
  ];
}
async function writeVerifiedDocAt_(fs, f, t, code) {
  const want = f.bytes || new Uint8Array(0);
  const data = bytesToBase64_(want);
  let written;
  try {
    written = await fs.writeFile({ path: t.path, data: data, directory: t.directory, recursive: true });
  } catch (e) { e.dlCode = code("W"); throw e; }
  let st;
  try {
    st = await fs.stat({ path: t.path, directory: t.directory });
  } catch (e) { e.dlCode = code("S"); throw e; }
  if (!st || Number(st.size) !== want.length) {
    const e = new Error("size mismatch: wrote " + (st && st.size) + " of " + want.length);
    e.dlCode = code("S"); throw e;
  }
  let back;
  try {
    back = await fs.readFile({ path: t.path, directory: t.directory });
  } catch (e) { e.dlCode = code("R"); throw e; }
  let got;
  try {
    got = base64ToBytes_(back && back.data);
  } catch (e) { e.dlCode = code("R"); throw e; }
  if (got.length !== want.length) {
    const e = new Error("read-back length " + got.length + " of " + want.length);
    e.dlCode = code("H"); throw e;
  }
  for (let i = 0; i < want.length; i++) {
    if (got[i] !== want[i]) {
      const e = new Error("read-back byte mismatch at " + i);
      e.dlCode = code("H"); throw e;
    }
  }
  /* A uri with literal spaces would make the share plugin reject
   * it on iOS; absoluteString should already be encoded, but
   * never hand the share sheet a uri it can choke on. Android's
   * Uri.fromFile already percent-encodes, so this is a no-op there
   * and the plugin's Uri.parse().getPath() decodes it back. */
  return String(written.uri || "").replace(/ /g, "%20");
}
/* Dec 14 2026 (Bismark, Samsung): the Android share sheet has no
 * plain "save to phone" — Quick Share/Print/WhatsApp/Messages/Gmail
 * only. His words: "Why can't I just download the file and be able
 * to view it on the Samsung phone." So Android Download now saves
 * the verified file straight into the public Downloads folder (then
 * Documents) and says where it went; the share sheet is only the
 * fallback if the direct save is refused. iOS keeps the share sheet
 * (Save to Files) — verified working there. */
async function nativeSaveDocAndroid_(fs, f) {
  const tries = [
    { directory: "EXTERNAL_STORAGE", path: "Download/" + f.name, label: "Downloads" },
    { directory: "DOCUMENTS", path: f.name, label: "Documents" }
  ];
  let lastErr = null;
  for (let i = 0; i < tries.length; i++) {
    const t = tries[i];
    try {
      await writeVerifiedDocAt_(fs, f, t, (step) => step + "V" + (i + 1));
      return { shared: false, savedTo: t.label, name: f.name };
    } catch (e) {
      lastErr = e;
      console.error("[doc-download] direct save " + t.label + " '" + t.path +
        "' failed [" + (e.dlCode || "?") + "]: " + String(e && e.message || e));
    }
  }
  throw lastErr || new Error("direct save failed");
}
async function nativeShareDocFile_(fs, share, f, platform) {
  const tries = docDownloadTries_(f, platform);
  let lastErr = null;
  for (let attempt = 0; attempt < tries.length; attempt++) {
    const t = tries[attempt];
    const code = (step) => step + (attempt + 1);
    try {
      const uri = await writeVerifiedDocAt_(fs, f, t, code);
      try {
        await share.share({ title: f.name, dialogTitle: f.name, files: [uri] });
      } catch (e) {
        if (e && e.name !== "AbortError" && !/cancel/i.test(String(e.message || e))) e.dlCode = code("SH");
        throw e;
      }
      return { shared: true, directory: t.directory };
    } catch (e) {
      if (e && (e.name === "AbortError" || /cancel/i.test(String(e.message || e)))) throw e;
      lastErr = e;
      console.error("[doc-download] attempt " + (attempt + 1) + " " + t.directory +
        " '" + t.path + "' (" + (f.bytes ? f.bytes.length : 0) + " B) failed [" + (e.dlCode || "?") + "]: " +
        String(e && e.message || e));
    }
  }
  /* Android last resort: no share sheet, but the staffer still gets
   * the file — verified copy in the public Documents folder. */
  if (platform === "android") {
    try {
      await writeVerifiedDocAt_(fs, f, { directory: "DOCUMENTS", path: f.name }, (step) => step + "D");
      return { shared: false, savedTo: "Documents", name: f.name };
    } catch (e) {
      console.error("[doc-download] Documents fallback failed [" + (e.dlCode || "?") + "]: " +
        String(e && e.message || e));
    }
  }
  throw lastErr || new Error("download verification failed");
}
async function downloadDocFile_() {
  const f = docViewerFile_;
  const btn = document.getElementById("docDownloadBtn");
  const msg = document.getElementById("docDownloadMsg");
  if (!f || !btn) return;
  const say = (t) => { if (msg) { msg.textContent = t; msg.style.display = t ? "block" : "none"; } };
  btn.disabled = true; btn.textContent = "Preparing\u2026"; say("");
  try {
    /* Never hand anyone an empty file: if the bytes were detached
     * (pdf.js worker transfer) or lost, rebuild them from the
     * original base64 the endpoint sent. */
    if ((!f.bytes || !f.bytes.length) && f.data) {
      try { f.bytes = base64ToBytes_(f.data); }
      catch (e) { e.dlCode = "E0"; throw e; }
    }
    if (!f.bytes || !f.bytes.length) {
      const e = new Error("no bytes to download"); e.dlCode = "E0"; throw e;
    }
    const C = window.Capacitor;
    const native = !!(C && typeof C.isNativePlatform === "function" && C.isNativePlatform());
    const fs = native && C.Plugins && C.Plugins.Filesystem;
    const share = native && C.Plugins && C.Plugins.Share;
    let lastErr = null;
    const platform = (native && typeof C.getPlatform === "function") ? C.getPlatform() : "";
    if (fs && (share || platform === "android")) {
      try {
        let res = null;
        if (platform === "android") {
          /* Direct save first — no share sheet. Only if the phone
           * refuses the save do we fall back to sharing. */
          try { res = await nativeSaveDocAndroid_(fs, f); }
          catch (e) {
            lastErr = e;
            console.error("[doc-download] Android direct save failed [" +
              (e.dlCode || "?") + "] — falling back to share sheet");
            if (!share) throw e;
          }
        }
        if (!res) res = await nativeShareDocFile_(fs, share, f, platform);
        if (res && res.savedTo) {
          say("Saved to " + res.savedTo + ": " + res.name);
        }
        btn.disabled = false; btn.textContent = "\u2b07 Download"; return;
      } catch (e) {
        if (e && (e.name === "AbortError" || /cancel/i.test(String(e.message || e)))) throw e;
        lastErr = e;
        console.error("[doc-download] native route failed [" + (e.dlCode || "?") + "]: " +
          String(e && e.message || e) + " — trying web routes");
      }
    }
    if (navigator.canShare && typeof File === "function") {
      try {
        const file = new File([f.bytes], f.name, { type: f.mime || "application/octet-stream" });
        if (!navigator.canShare({ files: [file] })) {
          const e = new Error("share-unsupported"); e.dlCode = "WS"; throw e;
        }
        await navigator.share({ title: f.name, files: [file] });
        btn.disabled = false; btn.textContent = "\u2b07 Download"; return;
      } catch (e) {
        if (e && (e.name === "AbortError" || /cancel/i.test(String(e.message || e)))) throw e;
        if (!e.dlCode) e.dlCode = "WS";
        lastErr = lastErr || e;
        console.error("[doc-download] web share failed [" + e.dlCode + "]: " +
          String(e && e.message || e) + " — trying blob download");
      }
    }
    if (!native && docViewerUrl_) {
      const a = document.createElement("a");
      a.href = docViewerUrl_; a.download = f.name;
      document.body.appendChild(a); a.click(); a.remove();
      btn.disabled = false; btn.textContent = "\u2b07 Download"; return;
    }
    if (lastErr) throw lastErr;
    say("Downloading needs the newest app update \u2014 update TES ONSITE, then try again. (U)");
  } catch (e) {
    /* A dismissed share sheet is not an error worth shouting about. */
    if (!e || (e.name !== "AbortError" && !/cancel/i.test(String(e.message || e)))) {
      console.error("[doc-download] failed [" + (e && e.dlCode || "?") + "]: " +
        String(e && e.message || e));
      say("Couldn't prepare that download \u2014 try again." +
        " (" + (e && e.dlCode || "X") + ")");
    }
  }
  btn.disabled = false; btn.textContent = "\u2b07 Download";
}
document.addEventListener("click", function (e) {
  if (e.target && e.target.id === "docDownloadBtn") downloadDocFile_();
});

/* Render a fetched/generated file in the viewer pop-up and arm the
 * Download button with its exact bytes. Shared by My Documents,
 * blank forms, and pickup signage (generated on-device, below). */
async function presentDocFile_(title, res) {
  const body = document.getElementById("docViewerBody");
  const titleEl = document.getElementById("docViewerTitle");
  const dlBtn = document.getElementById("docDownloadBtn");
  if (titleEl) titleEl.textContent = title || "Document";
  const mime = String(res.mime || "").toLowerCase();
  const bin = atob(res.data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  if (docViewerUrl_) URL.revokeObjectURL(docViewerUrl_);
  docViewerUrl_ = URL.createObjectURL(new Blob([bytes], { type: mime || "application/octet-stream" }));
  docViewerFile_ = { data: res.data, bytes: bytes, mime: mime,
    name: docDownloadName_(res.fileName, title, mime) };
  if (dlBtn) dlBtn.style.display = "block";
  if (mime.indexOf("image/") === 0) {
    body.innerHTML = "";
    const img = document.createElement("img");
    img.alt = title || "Document";
    img.src = docViewerUrl_;
    body.appendChild(img);
  } else if (mime === "application/pdf") {
    /* pdf.js TRANSFERS the buffer it is given to its worker, which
     * detaches it — the original bytes must survive for Download
     * (Dec 12 2026: Jared's PDFs failed to download after View,
     * Joseph's JPGs worked; detached bytes = empty file). Copy. */
    await renderPdfInViewer_(body, bytes.slice(), docViewerUrl_);
  } else {
    body.innerHTML = '<p style="color:#b8b8b8">This file type cannot be previewed here — use the Download button above.</p>';
  }
}

async function openDocFile_(btn, title, fetchFn) {
  const modal = document.getElementById("docViewer");
  const body = document.getElementById("docViewerBody");
  const titleEl = document.getElementById("docViewerTitle");
  if (!modal || !body) return;
  const old = btn.textContent;
  btn.disabled = true; btn.textContent = "Opening…";
  if (titleEl) titleEl.textContent = title || "Document";
  body.innerHTML = '<div class="doc-spinner" role="status" aria-label="Opening"></div>';
  docViewerFile_ = null;
  const dlBtn = document.getElementById("docDownloadBtn");
  if (dlBtn) dlBtn.style.display = "none";
  const dlMsg = document.getElementById("docDownloadMsg");
  if (dlMsg) { dlMsg.style.display = "none"; dlMsg.textContent = ""; }
  openPortalModal_("docViewer");
  try {
    const res = await fetchFn();
    if (!res || !res.data) throw new Error("no file came back");
    await presentDocFile_(title, res);
  } catch (e) {
    body.innerHTML = '<p style="color:#e06c5c">Couldn\'t open that document — close this and try again.</p>';
    btn.textContent = "Couldn't open — try again";
    setTimeout(() => { btn.textContent = old; btn.disabled = false; }, 2500);
    return;
  }
  btn.textContent = old; btn.disabled = false;
}

/* pdf.js 3.11.174 (Mozilla, Apache-2.0), vendored in portal/vendor/
 * and lazy-loaded only when a PDF is opened — no CDN dependency.
 * Renders every page to a canvas at device resolution so a 1099 is
 * readable on a phone; falls back to an iframe if rendering fails. */
let pdfJsPromise_ = null;
function loadPdfJs_() {
  if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
  if (!pdfJsPromise_) {
    pdfJsPromise_ = new Promise((resolve, reject) => {
      const sc = document.createElement("script");
      sc.src = "vendor/pdf.min.js?v=1";
      sc.onload = () => {
        try {
          window.pdfjsLib.GlobalWorkerOptions.workerSrc =
            "vendor/pdf.worker.min.js?v=1";
          resolve(window.pdfjsLib);
        } catch (e) { reject(e); }
      };
      sc.onerror = () => { pdfJsPromise_ = null; reject(new Error("pdf viewer failed to load")); };
      document.head.appendChild(sc);
    });
  }
  return pdfJsPromise_;
}

async function renderPdfInViewer_(body, bytes, blobUrl) {
  try {
    const pdfjs = await loadPdfJs_();
    const pdf = await pdfjs.getDocument({ data: bytes }).promise;
    body.innerHTML = "";
    const width = Math.min(body.clientWidth || 560, 720);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: (width / base.width) * dpr });
      const canvas = document.createElement("canvas");
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      body.appendChild(canvas);
      await page.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
    }
  } catch (e) {
    body.innerHTML = "";
    const frame = document.createElement("iframe");
    frame.src = blobUrl;
    frame.title = "Document";
    body.appendChild(frame);
  }
}

/* Doc rule (Bismark, Dec 6 2026): no ads over documents. Tapping a
 * document/receipt View link hides the ad banner; it comes back when
 * the staffer returns to the portal. */
document.addEventListener("click", function (e) {
  var t = e.target;
  var a = t && t.closest ? t.closest(".docview") : null;
  if (a && window.TessaAds) TessaAds.hide();
});
document.addEventListener("visibilitychange", function () {
  if (!document.hidden && window.TessaAds) TessaAds.show();
});

/* ---------- Pop-up windows: Notifications / Expenses / My
 * Documents / My Profile / document viewer (Bismark, Dec 11 2026;
 * notifications-first sequence Dec 14 2026) ---------- */
function anyPortalModalOpen_(exceptId) {
  return Array.prototype.some.call(document.querySelectorAll(".portal-modal"), m =>
    m.id !== exceptId && m.style.display === "flex");
}
function hidePortalModal_(m) {
  if (!m) return;
  m.style.display = "none";
  if (!anyPortalModalOpen_()) document.body.classList.remove("portal-modal-open");
}
function maybeOpenNotificationPrompt_() {
  if (notifPromptState_ !== "ready" || anyPortalModalOpen_("notificationsModal")) return;
  notifPromptState_ = "open";
  openPortalModal_("notificationsModal");
  const btn = document.querySelector("#pushPromptBody [data-push-action]:not([disabled])");
  if (btn) { try { btn.focus({ preventScroll: true }); } catch (e) { btn.focus(); } }
}
function maybeOpenShiftAlert_() {
  if (notifPromptState_ !== "done" && notifPromptState_ !== "enabled") return;
  if (anyPortalModalOpen_("shiftAlertModal")) return;
  const next = pendingShiftAlerts_.find(r => !shownShiftAlertIds_.has(r.id));
  if (!next) return;
  shownShiftAlertIds_.add(next.id);
  openShiftAlertId_ = next.id;
  document.getElementById("shiftAlertTitle").textContent = "🆕 " + (next.title || "New shift");
  document.getElementById("shiftAlertBody").textContent = next.body || "";
  openPortalModal_("shiftAlertModal");
}
function maybeOpenProfilePrompt_() {
  if (!profileAutoPromptOwed_ && !profileManualQueued_) return;
  if (notifPromptState_ !== "done" && notifPromptState_ !== "enabled") return;
  if (pendingShiftAlerts_.some(r => !shownShiftAlertIds_.has(r.id))) return;
  const auto = profileAutoPromptOwed_;
  const manual = profileManualQueued_;
  const shouldMark = auto && !profileAutoPromptOpened_;
  if (auto && !manual && profileModalSeen_) {
    /* They already opened My Profile themselves this sign-in —
     * that was the profile step; never pop it a second time. */
    profileAutoPromptOwed_ = false;
    if (shouldMark) {
      profileAutoPromptOpened_ = true;
      if (window.TowerSync && TowerSync.markBioPromptShown) TowerSync.markBioPromptShown().catch(() => {});
    }
    return;
  }
  if (anyPortalModalOpen_("profileModal")) return;
  profileManualQueued_ = false;
  if (auto) {
    profileAutoPromptOwed_ = false;
    profileAutoPromptOpened_ = true;
  }
  openPortalModal_("profileModal");
  if (shouldMark && window.TowerSync && TowerSync.markBioPromptShown) {
    TowerSync.markBioPromptShown().catch(() => {});
  }
}
function finishNotificationPrompt_() {
  if (notifPromptState_ !== "done" && notifPromptState_ !== "enabled") {
    notifPromptState_ = "done";
  }
  hidePortalModal_(document.getElementById("notificationsModal"));
  maybeOpenShiftAlert_();
  maybeOpenProfilePrompt_();
}
function cancelNotificationPrompt_() {
  notifPromptState_ = "done";
  profileAutoPromptOwed_ = false;
  profileManualQueued_ = false;
  hidePortalModal_(document.getElementById("notificationsModal"));
  hidePortalModal_(document.getElementById("profileModal"));
}
function resetNotificationPrompt_() {
  notifPromptState_ = "pending";
  notifPromptStarted_ = false;
  profileManualQueued_ = false;
  pendingShiftAlerts_ = [];
  shownShiftAlertIds_ = new Set();
  openShiftAlertId_ = "";
  document.querySelectorAll(".portal-modal").forEach(m => { m.style.display = "none"; });
  document.body.classList.remove("portal-modal-open");
  if (typeof closeDocViewer_ === "function") closeDocViewer_();
}
function openPortalModal_(id) {
  const m = document.getElementById(id);
  if (!m) return;
  /* Profile never jumps the queue: while the notifications
   * pop-up is still pending/ready/open, a profile open (auto or
   * tapped) waits its turn. */
  if (id === "profileModal" && notifPromptState_ !== "done" && notifPromptState_ !== "enabled") {
    profileManualQueued_ = true;
    maybeOpenNotificationPrompt_();
    return;
  }
  if (id === "profileModal") profileModalSeen_ = true;
  m.style.display = "flex";
  document.body.classList.add("portal-modal-open");
  const sheet = m.querySelector(".portal-modal-sheet");
  if (sheet) sheet.scrollTop = 0;
}
function closePortalModal_(m) {
  if (!m) return;
  if (m.id === "notificationsModal" && pushActionInFlight_) return;
  const wasOpen = m.style.display === "flex";
  m.style.display = "none";
  if (m.id === "docViewer") closeDocViewer_();
  if (!anyPortalModalOpen_()) {
    document.body.classList.remove("portal-modal-open");
  }
  if (!wasOpen) return;
  if (m.id === "notificationsModal") finishNotificationPrompt_();
  else {
    if (m.id === "shiftAlertModal" && openShiftAlertId_) {
      const id = openShiftAlertId_;
      openShiftAlertId_ = "";
      pendingShiftAlerts_ = pendingShiftAlerts_.filter(r => r.id !== id);
      if (window.TessaMsg) TessaMsg.markRead(id).catch(() => {});
    }
    maybeOpenNotificationPrompt_();
    maybeOpenShiftAlert_();
    maybeOpenProfilePrompt_();
  }
}
document.addEventListener("click", function (e) {
  const t = e.target;
  if (!t || !t.closest) return;
  const opener = t.closest("[data-open-modal]");
  if (opener) { openPortalModal_(opener.dataset.openModal); return; }
  const closer = t.closest("[data-close-modal]");
  if (closer) { closePortalModal_(closer.closest(".portal-modal")); return; }
  if (t.classList && t.classList.contains("portal-modal")) closePortalModal_(t);
});
document.addEventListener("keydown", function (e) {
  if (e.key !== "Escape") return;
  document.querySelectorAll(".portal-modal").forEach(m => {
    if (m.style.display === "flex") closePortalModal_(m);
  });
});
window.addEventListener("pageshow", function () { if (window.TessaAds) TessaAds.show(); });

/* ---------- Forced first-login password reset ----------
 * Accounts Bismark creates carry a temporary password and a "Must Reset"
 * flag in Staff Logins. Until the staffer sets their own password, the
 * portal shows ONLY this panel — no shifts, no expenses, nothing. */
function showForcedReset() {
  const main = document.getElementById("pageMain");
  [...main.children].forEach(el => {
    if (el.id !== "portalNotice" && el.id !== "resetPanel") el.style.display = "none";
  });
  const panel = document.getElementById("resetPanel");
  panel.style.display = "";
  const pn = document.getElementById("portalNotice"); pn.textContent = "Welcome — set your own password to continue."; pn.style.display = "";
  /* Privacy cover (Bismark, Dec 4 2026): "People shouldn't see
   * anything while trying to do Face ID, change password, etc." The
   * reset panel mounts ON the opaque cover (tesPrivacyCover, defined
   * in portal/app-login.js and loaded before this file) — the header,
   * the signed-in email, everything else sits behind black until the
   * staffer has set their own password. Success reloads the page, so
   * the cover never needs lifting here. Fallback: no cover module →
   * the panel keeps its old in-page slot (siblings already hidden
   * above). */
  if (window.tesPrivacyCover) {
    window.tesPrivacyCover.show();
    panel.style.width = "100%";
    window.tesPrivacyCover.stage().appendChild(panel);
  }
}

/* Masked entry + eye toggles and the shared live rules checklist
 * (Dec 4 2026 — helpers live in tower/auth.js, loaded before this
 * file): same password rules as Set/Change password everywhere. */
const rsRulesBox = document.createElement("div");
rsRulesBox.id = "rsRules";
rsRulesBox.style.cssText = "display:grid;gap:2px";
document.getElementById("rsSubmit").closest("div").before(rsRulesBox);
if (window.tesMaskWithEye) {
  window.tesMaskWithEye(document.getElementById("rsNew"));
  window.tesMaskWithEye(document.getElementById("rsConfirm"));
}
const rsCheck = window.tesAttachPasswordRules ? window.tesAttachPasswordRules({
  pw: document.getElementById("rsNew"),
  confirm: document.getElementById("rsConfirm"),
  submit: document.getElementById("rsSubmit"),
  container: rsRulesBox
}) : null;

document.getElementById("resetForm").addEventListener("submit", async ev => {
  ev.preventDefault();
  const pw = document.getElementById("rsNew").value;
  const pw2 = document.getElementById("rsConfirm").value;
  const msg = document.getElementById("rsMsg");
  const btn = document.getElementById("rsSubmit");
  const chk = rsCheck ? rsCheck() : (window.tesPasswordCheck ? window.tesPasswordCheck(pw, pw2) : { ok: pw.length >= 8 && pw === pw2, failing: ["the password rules"] });
  if (!chk.ok) { msg.textContent = "Still needed: " + chk.failing.join("; ") + "."; msg.style.color = "var(--red)"; return; }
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
  if (!user) {
    if (authHadUser_) {
      signedOutSinceLoad_ = true;
      resetNotificationPrompt_();
    }
    return;
  }
  authHadUser_ = true;
  if (ADMIN_EMAILS.indexOf((user.email || "").toLowerCase()) >= 0) { location.replace("../tower/"); return; }
  // BUG-016: the page loaded one staffer's data, then a DIFFERENT
  // staffer signed in in the same tab — the header updated but the
  // body kept the first person's shifts. A switch always reloads so
  // nobody ever sees another staffer's page.
  if (loadedFor && (user.email || "").toLowerCase() !== loadedFor) { location.reload(); return; }
  if (loaded && signedOutSinceLoad_) {
    signedOutSinceLoad_ = false;
    initNotificationPrompt_(user.email);
  }
  if (!loaded) loadMine();
};

(async function init() {
  if (window.TowerAuth) await window.TowerAuth.ready;
  const u = window.TowerAuth && window.TowerAuth.user;
  if (u) authHadUser_ = true;
  if (u && ADMIN_EMAILS.indexOf((u.email || "").toLowerCase()) >= 0) { location.replace("../tower/"); return; }
  if (u && !loaded) loadMine();
})();

/* ---------- Messages inbox + push opt-in (Phase 3, Step A) ---------- */
function escP(s){ return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }
let inboxStarted = false;
function initInbox(){
  if (inboxStarted || !window.TessaMsg) return;
  const user = window.TowerAuth && window.TowerAuth.user;
  const email = user && user.email;
  if (!email) return;
  inboxStarted = true;
  const panel = document.getElementById("msgPanel");
  if (panel) panel.style.display = "";
  if (!notifPromptStarted_) renderPushBox(email);
  TessaMsg.watchInbox(email, renderInbox);
  initChatsP(email);
}
/* Documents-received card (v0.64.0, T10): the confirmation also
 * lives HERE in Messages, not only in email (which can land in
 * spam). Built from the same records as My Documents and re-added
 * whenever the inbox re-renders. */
let DOCS_CACHE_ = null;
async function addDocsCard_(){
  const el = document.getElementById("inboxList");
  if (!el || document.getElementById("docsCard")) return;
  if (!DOCS_CACHE_) { try { DOCS_CACHE_ = await TowerSync.loadMyDocuments(); } catch (e) { return; } }
  if (!DOCS_CACHE_ || !DOCS_CACHE_.length || document.getElementById("docsCard")) return;
  const rows = DOCS_CACHE_;
  const card = document.createElement("div");
  card.id = "docsCard";
  card.style.cssText = "border:1px solid var(--line);border-left:4px solid var(--gold);border-radius:8px;padding:10px 12px;margin-bottom:8px";
  card.innerHTML = "<strong>📄 Documents received — Travel Event Staffing</strong>" +
    '<div style="white-space:pre-wrap;margin-top:6px;color:#e8e8e8">' +
    rows.map(r => "• " + escP(r.docType || "") + " — " + (r.status === "Pending" ? "Pending review" : r.status === "Rejected" ? "Needs redo" : "Approved")).join("\n") +
    "\n\nWe received your documents — thank you. We'll review them shortly; if anything needs another look, we'll note it here.</div>";
  el.prepend(card);
}
let INBOX_ROWS = [];
function renderInbox(rows){
  INBOX_ROWS = rows;
  const el = document.getElementById("inboxList");
  if (!el) return;
  const unread = rows.filter(r => !r.read).length;
  document.getElementById("inboxBadge").textContent = unread ? "(" + unread + " new)" : "";
  el.innerHTML = rows.length ? rows.map(r =>
    `<div class="inbox-row" data-id="${r.id}" style="border:1px solid var(--line);border-left:4px solid ${r.read ? "var(--line)" : "var(--gold)"};border-radius:8px;padding:10px 12px;cursor:pointer">
      <strong>${escP(r.title || "")}</strong> <span style="color:#b8b8b8">${TessaMsg.when(r).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</span>
      <div class="inbox-body" style="display:none;white-space:pre-wrap;margin-top:6px;color:#e8e8e8">${escP(r.body || "")}</div>
    </div>`).join("")
    : '<p style="color:#b8b8b8">No messages yet — schedule updates and announcements from Bismark will land here.</p>';
  el.querySelectorAll(".inbox-row").forEach(row => row.addEventListener("click", () => {
    const body = row.querySelector(".inbox-body");
    const opening = body.style.display === "none";
    body.style.display = opening ? "" : "none";
    const m = rows.find(x => x.id === row.dataset.id);
    if (opening && m && !m.read) TessaMsg.markRead(m.id).catch(() => {});
  }));
  addDocsCard_();
  /* New-shift pop-up: every unread shift alert pops, oldest
   * first, for every staffer (Dec 14 2026). */
  pendingShiftAlerts_ = rows.filter(r => !r.read && r.kind === "alert")
    .slice().sort((a, b) => TessaMsg.when(a) - TessaMsg.when(b));
  maybeOpenShiftAlert_();
}
/* v0.57.0 (Bismark, T6): "make it a click" — where the browser
 * offers a real install prompt (Android / Chrome), capture it so
 * the card's button installs in ONE tap. iOS never fires this
 * (Apple's rule) — iPhone staff keep the Add-to-Home-Screen
 * steps until the native app, where install is the App Store. */
let TESSA_INSTALL_PROMPT = null;
window.addEventListener("beforeinstallprompt", e => {
  e.preventDefault();
  TESSA_INSTALL_PROMPT = e;
  const u = window.TowerAuth && window.TowerAuth.user;
  if (u) renderPushBox(u.email);
});

/* Dec 14, 2026 (Bismark: "there is no turn on notifications button
 * anywhere", then "move the turn on notifications for a pop up
 * window before they do their profile"): one shared notifications
 * state + action drives BOTH the home-screen gold button (always
 * visible with an honest state, for everyone) and the sign-in
 * pop-up that runs before the profile pop-up. Native app runs the
 * Capacitor PushNotifications flow and registers the device token;
 * browser runs Web Push; iPhone browser gets Add-to-Home-Screen
 * guidance; blocked explains Settings; already-on never pops up. */
let pushEmail_ = "";
let pushState_ = null;
let pushRefreshSeq_ = 0;
let pushActionError_ = "";
let nativePushWired_ = false;
let nativePushRegistered_ = false;
let nativePushRegistering_ = false;
let nativePushRegistrationFailed_ = false;
let nativePushWaiters_ = [];
let webPushRegistrationFailed_ = false;

function pushTimeout_(promise, ms) {
  return Promise.race([
    Promise.resolve(promise),
    new Promise((resolve, reject) => setTimeout(() => reject(new Error("timeout")), ms))
  ]);
}
function isNativeApp_() {
  try {
    const C = window.Capacitor;
    return !!(C && typeof C.isNativePlatform === "function" && C.isNativePlatform());
  } catch (e) { return false; }
}
function nativePushPlugin_() {
  try {
    if (!isNativeApp_()) return null;
    const C = window.Capacitor;
    return (C.Plugins && C.Plugins.PushNotifications) || null;
  } catch (e) { return null; }
}
function resolveNativePushWaiters_(ok) {
  const waiters = nativePushWaiters_;
  nativePushWaiters_ = [];
  waiters.forEach(w => { clearTimeout(w.timer); w.resolve(ok); });
}
function waitNativePushRegistration_() {
  if (nativePushRegistered_) return Promise.resolve(true);
  return new Promise(resolve => {
    const waiter = {
      resolve,
      timer: setTimeout(() => {
        nativePushWaiters_ = nativePushWaiters_.filter(w => w !== waiter);
        resolve(false);
      }, 8000)
    };
    nativePushWaiters_.push(waiter);
  });
}
function wireNativePush_(PN) {
  if (nativePushWired_) return;
  nativePushWired_ = true;
  PN.addListener("registration", async t => {
    nativePushRegistered_ = true;
    nativePushRegistering_ = false;
    nativePushRegistrationFailed_ = false;
    pushActionError_ = "";
    try {
      if (pushEmail_ && window.TessaMsg) {
        await TessaMsg.saveNativePush(pushEmail_, t && t.value,
          (window.Capacitor.getPlatform && window.Capacitor.getPlatform()) || "");
      }
    } catch (e) { /* token save is best-effort; permission state still reads honestly */ }
    resolveNativePushWaiters_(true);
    if (pushEmail_) refreshPushUi_(pushEmail_);
  });
  PN.addListener("registrationError", () => {
    nativePushRegistered_ = false;
    nativePushRegistering_ = false;
    nativePushRegistrationFailed_ = true;
    pushActionError_ = "Couldn’t turn on notifications here. Close and reopen the app, then tap Turn on notifications again. Messages still arrive in this inbox.";
    resolveNativePushWaiters_(false);
    if (pushEmail_) refreshPushUi_(pushEmail_);
  });
}
async function registerNativePush_(PN) {
  wireNativePush_(PN);
  if (nativePushRegistered_) return true;
  if (!nativePushRegistering_) {
    nativePushRegistering_ = true;
    try {
      await PN.register();
    } catch (e) {
      nativePushRegistering_ = false;
      nativePushRegistered_ = false;
      nativePushRegistrationFailed_ = true;
      pushActionError_ = "Couldn’t turn on notifications here. Close and reopen the app, then tap Turn on notifications again. Messages still arrive in this inbox.";
      resolveNativePushWaiters_(false);
      return false;
    }
  }
  const ok = await waitNativePushRegistration_();
  if (!ok && !nativePushRegistered_) {
    nativePushRegistering_ = false;
    nativePushRegistrationFailed_ = true;
    if (!pushActionError_) {
      pushActionError_ = "Couldn’t turn on notifications here. Close and reopen the app, then tap Turn on notifications again. Messages still arrive in this inbox.";
    }
  }
  return ok;
}
async function getPushState_() {
  if (isNativeApp_()) {
    const PN = nativePushPlugin_();
    if (!PN) return { kind: "native-unavailable", enabled: false };
    wireNativePush_(PN);
    let perm = null;
    try { perm = await pushTimeout_(PN.checkPermissions(), 5000); } catch (e) {}
    const state = perm && perm.receive;
    if (state === "granted") {
      if (nativePushRegistrationFailed_) return { kind: "native-error", enabled: false };
      registerNativePush_(PN).then(ok => {
        if (!ok && pushEmail_) refreshPushUi_(pushEmail_);
      }).catch(() => {});
      return { kind: "native-granted", enabled: true };
    }
    if (state === "denied") return { kind: "native-denied", enabled: false };
    return { kind: "native-prompt", enabled: false };
  }

  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const standalone = window.navigator.standalone === true ||
    window.matchMedia("(display-mode: standalone)").matches;
  if (!window.PushManager) {
    if (isIOS && !standalone) return { kind: "ios-install", enabled: false };
    return { kind: "unsupported", enabled: false, iosStandalone: isIOS && standalone };
  }
  if (window.Notification && Notification.permission === "denied") {
    return { kind: "web-denied", enabled: false };
  }
  let existing = null;
  if (window.TessaMsg && TessaMsg.currentPush) {
    try { existing = await pushTimeout_(TessaMsg.currentPush(), 6000); } catch (e) { existing = null; }
  }
  if (existing) {
    if (webPushRegistrationFailed_) return { kind: "web-error", enabled: false };
    return { kind: "web-enabled", enabled: true };
  }
  if (TESSA_INSTALL_PROMPT) return { kind: "install", enabled: false };
  return { kind: "web-prompt", enabled: false };
}
function pushGuidance_(state, variant) {
  if (pushActionError_) return pushActionError_;
  switch (state.kind) {
    case "native-granted":
    case "web-enabled":
      return "✓ Shift offers, pickup updates, and messages will pop up on this device.";
    case "native-denied":
      return "Notifications are off for this app. Open your phone <strong>Settings → TES ONSITE → Notifications</strong> and allow them, then come back and tap the button.";
    case "native-unavailable":
      return "Notifications aren’t available in this version of the app yet. Update <strong>TES ONSITE</strong>, then come back and tap the button. Messages still arrive in this inbox.";
    case "native-error":
    case "web-error":
      return "Couldn’t turn on notifications here. Tap the button to try again. Messages still arrive in this inbox.";
    case "ios-install":
      return "One quick setup first: tap <strong>Share</strong>, then <strong>“Add to Home Screen,”</strong> open <strong>Tessa</strong> from your home screen, and tap this button there. That’s how shift offers, pickup updates, and messages reach you the moment they’re sent.";
    case "unsupported":
      return state.iosStandalone
        ? "This version can’t receive notifications. Update iOS or use the <strong>TES ONSITE</strong> app, then tap the button. Messages still arrive in this inbox."
        : "This browser can’t receive notifications. Open Tessa in Chrome, or add it to your home screen — then tap this button. Messages still arrive in this inbox.";
    case "web-denied":
      return "Notifications are blocked for this site in your browser settings. Allow notifications for this site there, then come back and tap the button — shift offers, pickup updates, and messages will pop up as they’re sent.";
    case "install":
      return "";
    default:
      return variant === "modal"
        ? ""
        : "Get shift offers, pickup updates, and messages the moment they’re sent — no need to keep checking.";
  }
}
function pushActionFor_(state) {
  switch (state.kind) {
    case "native-prompt": return "native-request";
    case "native-error": return "native-register";
    case "web-prompt":
    case "web-error":
    case "install": return "web-enable";
    default: return "recheck";
  }
}
function renderPushContainer_(box, variant) {
  if (!box || !pushState_) return;
  if (variant === "home") box.style.display = "";
  const state = pushState_;
  const card = inner => '<div style="border:1px solid var(--gold);border-radius:10px;padding:12px 14px;background:rgba(247,213,123,.08)">' + inner + '</div>';
  const btnHtml = (label, disabled, action) =>
    '<button type="button" class="portal-launch" data-push-action="' + action + '"' +
    (disabled ? ' disabled style="opacity:.75"' : '') + '>' + label + '</button>';
  const sub = text => text ? '<div style="margin-top:8px;color:#e8e8e8">' + text + '</div>' : "";
  const busy = pushActionInFlight_;

  if (state.kind === "install") {
    box.innerHTML = card(
      '<button type="button" data-push-action="install" style="font-size:1rem;padding:10px 16px;width:100%' +
      (busy ? ';opacity:.75' : '') + '"' + (busy ? ' disabled' : '') +
      '>📲 Install the Tessa app</button>' +
      '<div style="margin-top:8px;color:#e8e8e8">One tap puts Tessa on your home screen like an app. Then turn on notifications here so shift offers, pickup updates, and messages reach you instantly.</div>'
    ) + '<div style="margin-top:10px">' +
      btnHtml("🔔 Turn on notifications", busy, "web-enable") + '</div>' +
      sub(pushActionError_);
  } else if (state.enabled) {
    /* Bismark, Dec 14 2026: once notifications are on the button
     * disappears — turning them off is done in phone Settings.
     * (The sign-in pop-up variant is unchanged; it only shows
     * until enabled and closes itself when they turn on.) */
    if (variant === "home") { box.innerHTML = ""; box.style.display = "none"; return; }
    box.innerHTML = btnHtml("🔔 Notifications on", true, "recheck") +
      sub(pushGuidance_(state, variant));
  } else {
    box.innerHTML = btnHtml("🔔 Turn on notifications", busy, pushActionFor_(state)) +
      sub(pushGuidance_(state, variant));
  }
  box.querySelectorAll("[data-push-action]").forEach(btn => {
    btn.addEventListener("click", () => handlePushAction_(btn.dataset.pushAction));
  });
}
function renderPushContainers_() {
  renderPushContainer_(document.getElementById("pushBox"), "home");
  renderPushContainer_(document.getElementById("pushPromptBody"), "modal");
  const later = document.getElementById("pushPromptLater");
  if (later) later.disabled = pushActionInFlight_;
}
async function refreshPushUi_(email) {
  if (email) pushEmail_ = email;
  if (!pushEmail_) return null;
  const seq = ++pushRefreshSeq_;
  const state = await getPushState_();
  if (seq !== pushRefreshSeq_) return state;
  pushState_ = state;
  renderPushContainers_();
  if (notifPromptStarted_) {
    if (state.enabled) {
      if (notifPromptState_ === "open") finishNotificationPrompt_();
      else if (notifPromptState_ === "pending" || notifPromptState_ === "ready") {
        notifPromptState_ = "enabled";
        maybeOpenShiftAlert_();
        maybeOpenProfilePrompt_();
      }
    } else if (notifPromptState_ === "pending" || notifPromptState_ === "ready" ||
               notifPromptState_ === "enabled") {
      /* "enabled" can fall back to ready only if registration is
       * later found broken — then the pop-up is owed after all. */
      notifPromptState_ = "ready";
      maybeOpenNotificationPrompt_();
    }
  }
  return state;
}
async function renderPushBox(email) {
  return refreshPushUi_(email);
}
function initNotificationPrompt_(email) {
  if (!email) return;
  pushEmail_ = email;
  if (notifPromptStarted_) {
    maybeOpenNotificationPrompt_();
    return;
  }
  notifPromptStarted_ = true;
  refreshPushUi_(email);
}
async function handlePushAction_(action) {
  if (pushActionInFlight_ || !pushEmail_) return;
  pushActionInFlight_ = true;
  pushActionError_ = "";
  renderPushContainers_();
  try {
    if (action === "install") {
      const prompt = TESSA_INSTALL_PROMPT;
      TESSA_INSTALL_PROMPT = null;
      if (prompt) {
        try { prompt.prompt(); await prompt.userChoice; } catch (e) {}
      }
    } else if (action === "native-request" || action === "native-register") {
      const PN = nativePushPlugin_();
      if (!PN) throw new Error("native push unavailable");
      wireNativePush_(PN);
      if (action === "native-request") {
        const result = await PN.requestPermissions();
        if (!result || result.receive !== "granted") {
          pushActionInFlight_ = false;
          await refreshPushUi_(pushEmail_);
          return;
        }
      }
      await registerNativePush_(PN);
    } else if (action === "web-enable") {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") {
        pushActionInFlight_ = false;
        await refreshPushUi_(pushEmail_);
        return;
      }
      try {
        await pushTimeout_(TessaMsg.enablePush(pushEmail_), 15000);
        webPushRegistrationFailed_ = false;
      } catch (e) {
        webPushRegistrationFailed_ = true;
        throw e;
      }
    }
    /* "recheck" actions (blocked / unsupported / guidance states)
     * simply re-read the real state below — if they fixed it in
     * Settings, this tap closes the pop-up and moves to profile. */
  } catch (e) {
    if (!pushActionError_) {
      pushActionError_ = isNativeApp_()
        ? "Couldn’t turn on notifications here. Close and reopen the app, then tap Turn on notifications again. Messages still arrive in this inbox."
        : "Couldn’t turn on notifications here. Try opening Tessa from your home-screen icon, then tap Turn on notifications. Messages still arrive in this inbox.";
    }
  }
  pushActionInFlight_ = false;
  await refreshPushUi_(pushEmail_);
}
const pushPromptLaterBtn_ = document.getElementById("pushPromptLater");
if (pushPromptLaterBtn_) {
  pushPromptLaterBtn_.addEventListener("click", () => {
    if (!pushActionInFlight_) {
      closePortalModal_(document.getElementById("notificationsModal"));
    }
  });
}
document.addEventListener("visibilitychange", function () {
  const modal = document.getElementById("notificationsModal");
  if (!document.hidden && modal && modal.style.display === "flex" &&
      !pushActionInFlight_ && pushEmail_) {
    refreshPushUi_(pushEmail_);
  }
});

/* ---------- Job offers (Phase 3, Step C — v0.48.0) ----------
 * Offers Bismark aimed at me (jobOffers where targets contains
 * my email). Open + unanswered offers get a full card with Accept /
 * Decline; once I answer, the card collapses to my answer and
 * stays listed. My answer is my own doc in the offer's responses
 * subcollection — the rules let me read/write only that doc, so
 * the portal listens to it directly (TessaMsg.watchMyOfferResponse)
 * rather than the collection. Answering also marks the matching
 * inbox message (same offerId) read, so the Messages badge clears. */
let offersStartedP = false, MY_OFFERS = [], MY_RESP = {}, MY_RESP_UNSUBS = {}, MY_NAME_P = "", MY_EMAIL_P = "";
/* Offer payloads captured at render time, keyed by offer id. The
 * Accept handler reads the payload from HERE — never from a live
 * MY_OFFERS lookup — so a watcher re-fire between render and tap
 * can never make the schedule call silently skip (BUG-010, T7). */
const OFFER_PAYLOAD = {};
function initOffersP(name){
  if (offersStartedP || !window.TessaMsg) return;
  const user = window.TowerAuth && window.TowerAuth.user;
  const email = user && user.email;
  if (!email) return;
  offersStartedP = true;
  MY_NAME_P = name || "";
  MY_EMAIL_P = String(email).toLowerCase();
  const panel = document.getElementById("offerPanel");
  if (panel) panel.style.display = "";
  TessaMsg.watchOffersFor(email, offers => {
    MY_OFFERS = offers;
    offers.forEach(o => {
      if (!MY_RESP_UNSUBS[o.id]) {
        MY_RESP_UNSUBS[o.id] = TessaMsg.watchMyOfferResponse(o.id, email, r => { MY_RESP[o.id] = r; renderOffersP(); });
      }
    });
    renderOffersP();
  });
}
/* My pay on an offer (v0.66.0): the offer carries payByEmail —
 * each staffer's own Rates-tab figures for the position, resolved
 * by the Tower when the offer was sent. Flat covers the first 4
 * hours; the hourly rate applies past 4. */
function myPayP_(o){
  const p = (o.payByEmail || {})[MY_EMAIL_P];
  if (p && (Number(p.rate) || Number(p.flat))) return { rate: Number(p.rate) || 0, flat: Number(p.flat) || 0 };
  return o.rate != null && o.rate !== "" ? { rate: Number(o.rate) || 0, flat: 0 } : null;
}
function offerPayTextP_(o){
  const pay = myPayP_(o);
  if (!pay) return "";
  const sm = parseMinsP(o.startText), em = parseMinsP(o.endText);
  let hrs = null;
  if (sm != null && em != null) { let d = em - sm; if (d <= 0) d += 24 * 60; hrs = Math.round((d / 60) * 100) / 100; }
  const money = n => "$" + Number(n).toLocaleString("en-US", { maximumFractionDigits: 2 });
  if (pay.flat && pay.rate) {
    const t = hrs != null ? Math.round((pay.flat + pay.rate * Math.max(0, hrs - 4)) * 100) / 100 : null;
    return " · " + money(pay.flat) + " flat (first 4 hrs) + $" + pay.rate + "/hr" + (t != null ? " · " + money(t) + " total" : "");
  }
  if (pay.flat) return " · " + money(pay.flat) + " flat";
  return " · $" + pay.rate + "/hr" + (hrs != null ? " · " + money(Math.round(pay.rate * hrs * 100) / 100) + " total" : "");
}
/* Position-filled pop-up (Dec 15, 2026): once per offer per device. */
function showFilledPopupP_(o){
  try {
    const k = "tesFilledSeen:" + o.id;
    if (localStorage.getItem(k)) return;
    localStorage.setItem(k, "1");
  } catch (e) {}
  if (document.getElementById("filledPopupP")) return;
  const wrap = document.createElement("div");
  wrap.id = "filledPopupP";
  wrap.setAttribute("style", "position:fixed;inset:0;background:rgba(0,0,0,.72);z-index:9000;display:flex;align-items:center;justify-content:center;padding:18px 18px calc(90px + env(safe-area-inset-bottom,0px));box-sizing:border-box");
  wrap.innerHTML = '<div style="background:var(--card,#161616);border:1px solid var(--gold-deep,#8a6d1f);border-radius:16px;padding:22px;max-width:420px;width:100%;text-align:center">'
    + '<div style="font-size:2rem">📣</div><h3 style="color:var(--gold-light,#f7d57b);margin:8px 0">Position filled</h3>'
    + '<p style="color:#e8e8e8;margin:0 0 6px"><strong>' + escP(o.event || "") + '</strong> · ' + escP(o.dateLabel || o.dateISO || "") + ' · ' + escP(o.job || "") + '</p>'
    + '<p style="color:#b8b8b8;margin:0 0 16px">This job filled first-come. Thanks for answering — the next offer will land here.</p>'
    + '<button type="button" id="filledPopupOk" style="min-width:140px">Got it</button></div>';
  document.body.appendChild(wrap);
  wrap.querySelector("#filledPopupOk").addEventListener("click", () => wrap.remove());
}
function renderOffersP(){
  const el = document.getElementById("offerList");
  if (!el) return;
  const openNew = MY_OFFERS.filter(o => o.status !== "closed" && !MY_RESP[o.id]);
  document.getElementById("offerBadge").textContent = openNew.length ? "(" + openNew.length + " new)" : "";
  const cards = [];
  MY_OFFERS.forEach(o => {
    const mine = MY_RESP[o.id];
    const approvedMe = (o.assigned || []).map(e => String(e).toLowerCase()).includes(MY_EMAIL_P) || !!(mine && mine.shiftId);
    if (o.status === "filled" && !approvedMe) {
      showFilledPopupP_(o);
      cards.push(`<div style="border:1px solid var(--line);border-radius:8px;padding:8px 10px;color:#b8b8b8">
        <span style="color:#e8c05c">Position filled</span> — <strong style="color:#e8e8e8">${escP(o.event || "")}</strong> · ${escP(o.dateLabel || o.dateISO || "")} · ${escP(o.job || "")}. Thanks for answering — we'll send the next one.</div>`);
      return;
    }
    if (mine) {
      const yes = mine.response === "accepted";
      const label = approvedMe ? '<span style="color:#7fc97f">Approved — you\'re on the schedule ✓</span>'
        : yes ? '<span style="color:#e8c05c">You\'re in line ✓</span> <span>First-come queue — Bismark approves in order. We\'ll alert you when you\'re approved.</span>'
        : '<span style="color:#e06c5c">You declined</span>';
      cards.push(`<div style="border:1px solid var(--line);border-radius:8px;padding:8px 10px;color:#b8b8b8">
        ${label} — <strong style="color:#e8e8e8">${escP(o.event || "")}</strong> · ${escP(o.dateLabel || o.dateISO || "")} · ${escP(o.job || "")}</div>`);
      return;
    }
    if (o.status === "closed") return;
    const pay0 = myPayP_(o);
    OFFER_PAYLOAD[o.id] = { event: o.event || "", dateISO: o.dateISO || "", startText: o.startText || "",
      endText: o.endText || "", job: o.job || "", city: o.city || "", address: o.address || "",
      rate: o.rate != null ? o.rate : "",
      payRate: pay0 ? pay0.rate : "", payFlat: pay0 ? pay0.flat : "" };
    const timeLine = (!o.startText || o.startText === "TBD") && (!o.endText || o.endText === "TBD") ? "Time TBD" : (o.startText || "TBD") + " – " + (o.endText || "TBD");
    cards.push(`<div style="border:1px solid var(--gold-deep);border-radius:12px;padding:10px 12px">
      <strong>${escP(o.event || "")}</strong>
      <div style="color:#b8b8b8;margin-top:2px">${escP(o.dateLabel || o.dateISO || "")} · ${timeLine}</div>
      <div style="color:#b8b8b8">${escP(o.job || "")}${o.city ? " · " + escP(o.city) : ""}${escP(offerPayTextP_(o))}</div>
      ${o.address ? `<div style="margin-top:2px"><a href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(o.address)}" target="_blank" rel="noopener" style="color:var(--gold)">📍 ${escP(o.address)}</a></div>` : ""}
      ${o.notes ? `<div style="color:#b8b8b8;margin-top:2px">${escP(o.notes)}</div>` : ""}
      <div style="display:flex;gap:8px;margin-top:8px">
        <button type="button" class="offer-respond" data-offer="${o.id}" data-response="accepted">Accept</button>
        <button type="button" class="ghost offer-respond" data-offer="${o.id}" data-response="declined">Decline</button>
      </div>
    </div>`);
  });
  el.innerHTML = cards.length ? cards.join("") : '<p style="color:#b8b8b8">No job offers right now — when Bismark posts an open job for you, it appears here.</p>';
  el.querySelectorAll(".offer-respond").forEach(btn => btn.addEventListener("click", () => respondOfferP(btn)));
}
async function respondOfferP(btn){
  const user = window.TowerAuth && window.TowerAuth.user;
  const email = user && user.email;
  if (!email) return;
  const offerId = btn.dataset.offer, response = btn.dataset.response;
  const msg = document.getElementById("offerMsg");
  const offer = MY_OFFERS.find(x => x.id === offerId);
  if (response === "accepted" && offer && offer.status === "filled") {
    try { localStorage.removeItem("tesFilledSeen:" + offerId); } catch (e) {}
    showFilledPopupP_(offer);
    renderOffersP();
    return;
  }
  btn.disabled = true;
  try {
    /* Dec 15, 2026 (Bismark): Accept = join the first-come queue.
     * No shift is created here — Bismark approves from the queue in
     * order, and approval creates the shift. The response timestamp
     * is the queue position. */
    await TessaMsg.respondToOffer(offerId, { email, name: MY_NAME_P || email }, response);
    const m = INBOX_ROWS.find(r => r.offerId === offerId && !r.read);
    if (m) TessaMsg.markRead(m.id).catch(() => {});
    if (msg) {
      if (response === "accepted") { msg.textContent = "✓ You're in line — first-come queue. Bismark approves in order and you'll get an alert when you're approved."; msg.style.color = "#7fc97f"; }
      else { msg.textContent = "✓ You declined — thanks for answering."; msg.style.color = "#7fc97f"; }
    }
  } catch (e) {
    if (msg) { msg.textContent = "Could not record your answer: " + e.message; msg.style.color = "var(--red)"; }
    btn.disabled = false;
  }
}

/* ---------- Event chats (Phase 3, Step B) ---------- */
let pChatUnsub = null, pOpenChatId = null, P_CHATS = [];
function initChatsP(email){
  const panel = document.getElementById("chatPanel");
  if (!panel || !window.TessaMsg) return;
  panel.style.display = "";
  TessaMsg.watchMyChats(email, chats => {
    P_CHATS = chats;
    // Office DM (v0.46.0): once my DM chat doc exists, its posts
    // watcher can start (the rules read membership off the doc).
    if (officeStarted && officeChatId && chats.some(c => c.id === officeChatId)) startOfficePosts_();
    const el = document.getElementById("myChatList");
    if (!el) return;
    // The office DM (kind "dm") has its own panel below — not an event chat.
    const events = chats.filter(c => c.kind !== "dm");
    el.innerHTML = events.length ? events.map(c =>
      `<button type="button" class="p-chat-open" data-id="${c.id}" style="text-align:left">${escP(c.event || "Event")} — ${escP(c.datesLabel || "")} · ${(c.members || []).length} people</button>`).join("")
      : '<p style="color:#b8b8b8">No event chats yet — when you are scheduled on an event, its crew chat appears here.</p>';
    el.querySelectorAll(".p-chat-open").forEach(btn => btn.addEventListener("click", () => {
      const c = chats.find(x => x.id === btn.dataset.id);
      if (c) openChatP(c, email);
    }));
  });
}
function pinnedHtmlP(p){
  if (!p) return "";
  const bits = [];
  if (p.address) bits.push('📍 <a href="https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(p.address) + '" target="_blank" rel="noopener" style="color:var(--gold)">' + escP(p.address) + "</a>");
  if (p.dates) bits.push("🗓 " + escP(p.dates));
  if (p.starts) bits.push("⏰ First shift: " + escP(p.starts));
  return bits.length ? '<div style="border:1px solid var(--gold);border-radius:8px;padding:8px 10px;margin-bottom:8px">' + bits.join("<br>") + "</div>" : "";
}
function openChatP(chat, email){
  pOpenChatId = chat.id;
  const myName = (chat.memberNames && chat.memberNames[email]) || email;
  document.getElementById("pChatTitle").textContent = (chat.event || "Event") + " — " + (chat.datesLabel || "");
  document.getElementById("pChatPinned").innerHTML = pinnedHtmlP(chat.pinned);
  document.getElementById("pChatThread").style.display = "";
  if (pChatUnsub) pChatUnsub();
  pChatUnsub = TessaMsg.watchPosts(chat.id, posts => {
    const box = document.getElementById("pChatPosts");
    box.innerHTML = posts.length ? posts.map(p =>
      `<div style="border:1px solid var(--line);border-radius:8px;padding:8px 10px;${p.fromEmail === email ? "border-left:4px solid var(--gold)" : ""}">
        <strong>${escP(p.fromName || p.fromEmail || "")}</strong> <span style="color:#b8b8b8">${TessaMsg.when(p).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</span>
        <div style="white-space:pre-wrap;margin-top:2px">${escP(p.text || "")}</div>
      </div>`).join("")
      : '<p style="color:#b8b8b8">No messages yet — say hello to your crew.</p>';
    box.scrollTop = box.scrollHeight;
  });
  const send = async () => {
    const inp = document.getElementById("pChatInput");
    const text = inp.value.trim();
    if (!text || !pOpenChatId) return;
    inp.value = "";
    try { await TessaMsg.post(pOpenChatId, email, myName, text); } catch (e) { inp.value = text; }
  };
  document.getElementById("pChatSend").onclick = send;
  document.getElementById("pChatInput").onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); send(); } };
}

/* ---------- Message the Office — direct thread + emergency (v0.46.0) ----------
 * One private thread per staffer with Bismark (Firestore chat
 * kind "dm"), on the same machinery as the event chats. The chat
 * doc is created lazily on the first send (TessaMsg.ensureDmChat).
 * The posts watcher starts only once the doc exists — the rules
 * check membership via the parent doc, so a read under a
 * not-yet-created chat is denied and would kill the listener;
 * startOfficePosts_ is therefore triggered from the chats watcher
 * (initChatsP) the moment the DM appears in my chats, or at once
 * if it already exists. Regular messages post to the thread only;
 * the red emergency button ALSO calls the endpoint's staffAlert
 * action so Bismark gets an email the moment it happens — and if
 * that email leg fails (e.g. the endpoint hasn't been redeployed
 * yet), the thread post still lands and the status line says so
 * honestly. */
let officeStarted = false, officeChatId = null, officeUnsub = null, officePostsStarted = false;
function startOfficePosts_(){
  if (officePostsStarted || !officeChatId) return;
  officePostsStarted = true;
  const user = window.TowerAuth && window.TowerAuth.user;
  const email = user && user.email;
  officeUnsub = TessaMsg.watchPosts(officeChatId, posts => {
    const box = document.getElementById("officePosts");
    if (!box) return;
    box.innerHTML = posts.length ? posts.map(p =>
      `<div style="border:1px solid var(--line);border-radius:8px;padding:8px 10px;${p.fromEmail === email ? "border-left:4px solid var(--gold)" : ""}">
        <strong>${escP(p.fromName || p.fromEmail || "")}</strong> <span style="color:#b8b8b8">${TessaMsg.when(p).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</span>
        <div style="white-space:pre-wrap;margin-top:2px">${escP(p.text || "")}</div>
      </div>`).join("")
      : '<p style="color:#b8b8b8">No messages yet — this is your private line to the office.</p>';
    box.scrollTop = box.scrollHeight;
  });
}
function initOfficeP(name, upcoming){
  if (officeStarted || !window.TessaMsg) return;
  /* v0.60.0 (Bismark, T9): the emergency button makes the staffer
   * pick WHICH upcoming shift they can't make — no more guessing
   * on the office side. The picked shift rides along in the alert
   * text and in a Firestore `cancels` record the Tower works from. */
  const emShifts = Array.isArray(upcoming) ? upcoming : [];
  const emSel = document.getElementById("officeEmShift");
  if (emSel) {
    emSel.innerHTML = emShifts.length
      ? emShifts.map((s, i) => `<option value="${i}">${escP(shiftDate(s).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }))} — ${escP(s.event || "")} · ${escP(s.start || "")} – ${escP(s.end || "")} · ${escP(s.job || "")}</option>`).join("")
      : '<option value="">No upcoming shifts on your schedule</option>';
  }
  const user = window.TowerAuth && window.TowerAuth.user;
  const email = user && user.email;
  if (!email) return;
  officeStarted = true;
  const panel = document.getElementById("officePanel");
  if (panel) panel.style.display = "";
  officeChatId = TessaMsg.dmChatIdFor(email);
  const myName = name || email;
  const box0 = document.getElementById("officePosts");
  if (box0) box0.innerHTML = '<p style="color:#b8b8b8">No messages yet — this is your private line to the office.</p>';
  if (P_CHATS.some(c => c.id === officeChatId)) startOfficePosts_();
  const status = (t, ok) => {
    const m = document.getElementById("officeMsg");
    if (m) { m.textContent = t; m.style.color = ok ? "#7fc97f" : "var(--red)"; }
  };
  const send = async () => {
    const inp = document.getElementById("officeInput");
    const text = inp.value.trim();
    if (!text) return;
    inp.value = "";
    try {
      await TessaMsg.ensureDmChat(email, myName);
      startOfficePosts_();
      await TessaMsg.post(officeChatId, email, myName, text);
    } catch (e) { inp.value = text; status("Could not send: " + e.message, false); }
  };
  document.getElementById("officeSend").onclick = send;
  document.getElementById("officeInput").onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); send(); } };
  document.getElementById("officeEmBtn").onclick = async () => {
    const noteEl = document.getElementById("officeEmNote");
    const note = noteEl.value.trim();
    const picked = emShifts.length ? emShifts[Number(emSel && emSel.value)] : null;
    if (emShifts.length && !picked) { status("Pick which shift you can't make first — so the office knows exactly which one to cover.", false); if (emSel) emSel.focus(); return; }
    if (!note) { status("Add a short note first — what happened — then tap Send Emergency again.", false); noteEl.focus(); return; }
    const dPicked = picked ? shiftDate(picked) : null;
    const shiftLine = picked ? (picked.event + " — " + dPicked.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric" }) + ", " + picked.start + " – " + picked.end + " (" + picked.job + ")") : "";
    const text = picked ? "🚨 EMERGENCY — can't make my shift: " + shiftLine + "\nNote: " + note
                        : "🚨 EMERGENCY — can't make my shift: " + note;
    const btn = document.getElementById("officeEmBtn");
    btn.disabled = true;
    try {
      await TessaMsg.ensureDmChat(email, myName);
      startOfficePosts_();
      await TessaMsg.post(officeChatId, email, myName, text);
      noteEl.value = "";
      if (picked && TessaMsg.addCancel) {
        try {
          await TessaMsg.addCancel({ staffEmail: email, staffName: myName,
            shiftId: picked.shiftId || "", event: picked.event || "",
            dateISO: dPicked.getFullYear() + "-" + String(dPicked.getMonth() + 1).padStart(2, "0") + "-" + String(dPicked.getDate()).padStart(2, "0"),
            dateLabel: dPicked.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric" }),
            startText: picked.start || "", endText: picked.end || "", job: picked.job || "",
            rate: Number(picked.rate) || null, address: picked.siteAddress || "", note, status: "open" });
        } catch (e2) { console.warn("cancel record", e2); }
      }
      try {
        await TowerSync.staffAlert(text);
        status("✓ Emergency sent — Bismark has it here, by email and by text.", true);
      } catch (e) {
        status("✓ Emergency posted here — the email alert didn't go through, but Bismark will see it in the Tower.", true);
      }
    } catch (e) { status("Could not send the emergency: " + e.message, false); }
    btn.disabled = false;
  };
}

/* ---------- Trip cards — airport pickups (V22) ----------
 * Airport greets only. My rows on the Coordination sheet (my name
 * in the Greeter or Driver column) arrive as cards; the buttons
 * walk the pickup through its states and every tap stamps the
 * sheet via the endpoint. POB / No-show / Cancelled take a second
 * confirming tap — the same two-tap pattern as Mark paid — so a
 * fat finger never tells the client anything. A confirmed POB
 * queues the client's text on the endpoint (SMS waits on Twilio;
 * until then the queue is Bismark's to-text list). */
let MY_TRIPS = [], MY_NAME = "", tripsStarted = false;
const TRIP_STAGES = ["Accepted", "Declined", "Arrived", "Landed", "With client", "POB", "No-show", "Cancelled"];
const TRIP_TERMINAL = ["POB", "No-show", "Cancelled", "Declined"];
const TRIP_CONFIRM = ["POB", "No-show", "Cancelled"];
function tripStage(t){
  const st = String(t.status || "").trim();
  if (!st) return "";
  for (const k of TRIP_STAGES) if (st.toLowerCase().indexOf(k.toLowerCase()) === 0) return k;
  return st;
}
function setupTrips(name){
  if (tripsStarted) return;
  tripsStarted = true;
  MY_NAME = name || "";
  loadMyTrips();
}
async function loadMyTrips(){
  const panel = document.getElementById("tripPanel");
  if (!panel) return;
  try {
    MY_TRIPS = await TowerSync.loadMyTrips();
  } catch (e) { MY_TRIPS = []; }
  if (!Array.isArray(MY_TRIPS)) MY_TRIPS = [];
  /* Upcoming first, finished pickups last (Dec 11 2026: Bismark
   * couldn't find the trips action at all — the panel used to hide
   * itself whenever the list was empty and sat buried under four
   * other panels. It now lives behind the 🚗 My Pickups launcher
   * at the top of staff home, always there, badge = open pickups;
   * an empty list says so instead of vanishing). */
  MY_TRIPS.sort((a, b) => {
    const ta = TRIP_TERMINAL.indexOf(tripStage(a)) >= 0 ? 1 : 0;
    const tb = TRIP_TERMINAL.indexOf(tripStage(b)) >= 0 ? 1 : 0;
    if (ta !== tb) return ta - tb;
    return (Date.parse(a.datetime) || 0) - (Date.parse(b.datetime) || 0);
  });
  const open = MY_TRIPS.filter(t => TRIP_TERMINAL.indexOf(tripStage(t)) < 0).length;
  const badge = document.getElementById("tripBadge");
  if (badge) badge.textContent = open ? "(" + open + ")" : "";
  renderTrips();
}
function fmtTripWhen_(s){
  const d = new Date(s);
  if (isNaN(d)) return String(s || "");
  return d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }) +
    " · " + d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}
function tripChip_(stage){
  if (!stage) return "";
  const color = stage === "POB" ? "#7bc47f" : TRIP_TERMINAL.indexOf(stage) >= 0 ? "#e06c5c" : "var(--gold-light)";
  return '<span style="border:1px solid ' + color + ';color:' + color + ';border-radius:999px;padding:1px 8px;font-size:.78rem;white-space:nowrap">' + escP(stage) + '</span>';
}
function tripButtons_(t, stage){
  // The one next step for the stage, plus the two exits once the
  // pickup is accepted. Confirm-needed buttons carry data-confirm.
  const btn = (status, label, confirm) =>
    '<button type="button" class="trip-btn" data-row="' + t.row + '" data-status="' + escP(status) + '"' +
    (confirm ? ' data-confirm="1"' : "") + '>' + label + '</button>';
  if (TRIP_TERMINAL.indexOf(stage) >= 0) return "";
  if (!stage) return '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">' + btn("Accepted", "Accept") + btn("Declined", "Decline") + '</div>';
  const next = { "Accepted": "Arrived", "Arrived": "Landed", "Landed": "With client", "With client": "POB" }[stage];
  if (!next) return "";
  return '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">' +
    btn(next, escP(next), TRIP_CONFIRM.indexOf(next) >= 0) +
    btn("No-show", "No-show", true) + btn("Cancelled", "Cancelled", true) + '</div>';
}
function renderTrips(){
  const el = document.getElementById("tripList");
  if (!el) return;
  el.innerHTML = MY_TRIPS.length ? MY_TRIPS.map(t => {
    const stage = tripStage(t);
    if (TRIP_TERMINAL.indexOf(stage) >= 0) {
      // F2: a boss-triggered no-show ("No-show confirmed …") is not
      // closed yet — it waits on this greeter's Driver Notified tap.
      const awaitingDn = String(t.status || "").toLowerCase().indexOf("no-show confirmed") === 0;
      return '<div style="border:1px solid var(--line);border-radius:12px;padding:8px 12px;color:#b8b8b8">' +
        (stage === "POB" ? "✓ " : "") + escP(t.status) + ' — <strong style="color:#e8e8e8">' + escP(t.passenger) + '</strong> · ' + escP(t.flight) + ' · ' + escP(t.event) +
        (awaitingDn ? '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px"><button type="button" class="trip-btn" data-row="' + t.row + '" data-status="DriverNotified" data-confirm="1">Driver Notified</button></div>' : "") + '</div>';
    }
    return '<div style="border:1px solid var(--line);border-radius:12px;padding:10px 12px">' +
      '<div style="display:flex;gap:8px;align-items:center;justify-content:space-between;flex-wrap:wrap"><strong>' + escP(t.passenger) + '</strong>' + tripChip_(stage) + '</div>' +
      '<div style="color:#b8b8b8;margin-top:2px">' + escP(t.event) + (t.datetime ? ' · ' + escP(fmtTripWhen_(t.datetime)) : '') + (t.flight ? ' · Flight ' + escP(t.flight) : '') + '</div>' +
      '<div style="color:#b8b8b8">Driver: ' + escP(t.driver || "—") + ' · Greeter: ' + escP(t.greeter || "—") + '</div>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">' +
      '<button type="button" class="trip-sign-btn" data-row="' + t.row + '" style="background:none;color:var(--gold);border:1px solid var(--gold);border-radius:8px;padding:8px 12px;cursor:pointer;font:inherit">🪧 Signage</button></div>' +
      tripButtons_(t, stage) + '</div>';
  }).join("") : '<p style="color:#b8b8b8">No pickups assigned to you right now. When Bismark assigns you an airport pickup, it shows up here with its signage.</p>';
  el.querySelectorAll(".trip-btn").forEach(b => b.addEventListener("click", () => doTripStatus(b)));
  el.querySelectorAll(".trip-sign-btn").forEach(b => b.addEventListener("click", () => {
    const t = MY_TRIPS.find(x => x.row === Number(b.dataset.row));
    if (t) openSignage_(t);
  }));
}
/* ---------- Pickup signage (Dec 11 2026, Bismark: "Where is the
 * action to see trips and download signage for the pick up") ----
 * The name sign a greeter holds at arrivals, generated on-device
 * as a clean landscape PDF: TES gold-on-black, passenger name as
 * large as fits, flight/date/event underneath. It opens in the
 * same viewer pop-up as documents, so the verified Download path
 * (write → stat → read-back → share sheet) saves/prints it.
 * Hand-built minimal PDF — no library, no endpoint round-trip. */
function signPdfText_(s){
  /* PDF literal string, WinAnsi: escape ()\, octal-escape latin-1,
   * transliterate anything beyond it (accents survive, emoji drop). */
  let out = "";
  for (const ch of String(s || "")) {
    const c = ch.codePointAt(0);
    if (ch === "(" || ch === ")" || ch === "\\") out += "\\" + ch;
    else if (c >= 32 && c < 127) out += ch;
    else if (c >= 160 && c <= 255) out += "\\" + c.toString(8).padStart(3, "0");
    else {
      const base = ch.normalize("NFD").replace(/[̀-ͯ]/g, "");
      if (base && base !== ch) out += signPdfText_(base);
    }
  }
  return out;
}
function signTextWidth_(s, size){
  /* Helvetica-Bold advance estimate, good enough to center + fit. */
  let w = 0;
  for (const ch of String(s || "")) {
    if (ch === " ") w += 0.28;
    else if ("ilj.,:;'|".indexOf(ch) >= 0) w += 0.30;
    else if ("mwMW".indexOf(ch) >= 0) w += 0.88;
    else if (ch >= "A" && ch <= "Z") w += 0.72;
    else if (ch >= "0" && ch <= "9") w += 0.56;
    else w += 0.56;
  }
  return w * size;
}
function buildSignagePdf_(t){
  const W = 792, H = 612; // landscape letter
  const gold = "0.839 0.627 0.235", lightGold = "0.969 0.835 0.482";
  const ops = [];
  ops.push("0 0 0 rg 0 0 " + W + " " + H + " re f");                    // black page
  ops.push(gold + " RG 6 w 24 24 " + (W - 48) + " " + (H - 48) + " re S"); // gold border
  ops.push(gold + " RG 1 w 38 38 " + (W - 76) + " " + (H - 76) + " re S"); // inner rule
  const center = (text, size, y, color) => {
    const x = Math.max(48, (W - signTextWidth_(text, size)) / 2);
    ops.push(color + " rg BT /F1 " + size + " Tf " + x.toFixed(1) + " " + y +
      " Td (" + signPdfText_(text) + ") Tj ET");
  };
  center("T R A V E L   E V E N T   S T A F F I N G", 27, H - 108, gold);
  const name = String(t.passenger || "Guest").trim() || "Guest";
  let nameSize = 118;
  while (nameSize > 30 && signTextWidth_(name, nameSize) > W - 110) nameSize -= 4;
  center(name, nameSize, 300, "1 1 1");
  ops.push(gold + " rg " + (W / 2 - 130) + " 262 260 3 re f");          // gold rule
  const sub = [t.flight ? "Flight " + t.flight : "", fmtTripWhen_(t.datetime)]
    .filter(Boolean).join("   ·   ");
  if (sub) center(sub, 30, 205, lightGold);
  if (t.event) center(String(t.event), 24, 158, "0.78 0.78 0.78");
  const content = ops.join("\n");
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 " + W + " " + H +
      "] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    "<< /Length " + content.length + " >>\nstream\n" + content + "\nendstream",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>"
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [];
  objs.forEach((body, i) => {
    offsets.push(pdf.length);
    pdf += (i + 1) + " 0 obj\n" + body + "\nendobj\n";
  });
  const xrefAt = pdf.length;
  pdf += "xref\n0 " + (objs.length + 1) + "\n0000000000 65535 f \n";
  offsets.forEach(o => { pdf += String(o).padStart(10, "0") + " 00000 n \n"; });
  pdf += "trailer\n<< /Size " + (objs.length + 1) + " /Root 1 0 R >>\nstartxref\n" + xrefAt + "\n%%EOF";
  return new TextEncoder().encode(pdf);
}
async function openSignage_(t){
  if (window.TessaAds) TessaAds.hide(); // no ads over signage, same as documents
  const bytes = buildSignagePdf_(t);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 8192)
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
  openPortalModal_("docViewer");
  await presentDocFile_("Pickup Sign — " + (t.passenger || "Guest"), {
    data: btoa(bin), mime: "application/pdf",
    fileName: "Pickup Sign - " + (t.passenger || "Guest") + ".pdf"
  });
}
async function doTripStatus(btn){
  const status = btn.dataset.status;
  // Two-tap confirm (Mark-paid pattern): first tap arms, second sends.
  if (btn.dataset.confirm && !btn.dataset.armed) {
    btn.dataset.armed = "1";
    const orig = btn.textContent;
    btn.textContent = "Tap again to confirm";
    setTimeout(() => { if (btn.isConnected) { delete btn.dataset.armed; btn.textContent = orig; } }, 3000);
    return;
  }
  const t = MY_TRIPS.find(x => x.row === Number(btn.dataset.row));
  if (!t) return;
  const msg = document.getElementById("tripMsg");
  btn.disabled = true;
  msg.textContent = "Updating…"; msg.style.color = "#b8b8b8";
  const time = new Date().toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  try {
    const res = status === "DriverNotified"
      ? await TowerSync.driverNotified(t.row, time)
      : await TowerSync.tripStatus(t.row, status, time);
    msg.textContent = "✓ " + t.passenger + " — " + res.written + ".";
    msg.style.color = "#7fc97f";
    // Announce it in the event chat when one exists and I'm in it —
    // the coordinator sees the status without anyone typing it.
    try {
      const user = window.TowerAuth && window.TowerAuth.user;
      const chat = P_CHATS.find(c => String(c.event || "").trim().toLowerCase() === String(t.event || "").trim().toLowerCase());
      if (chat && user && user.email && window.TessaMsg) {
        let text = "🚗 " + (MY_NAME || user.email) + " · " + t.passenger + " (" + t.flight + "): " + (status === "DriverNotified" ? "Driver notified" : status) + " " + time;
        if (status === "POB" && res.clientText === "queued") text += " · Client text queued";
        await TessaMsg.post(chat.id, user.email, MY_NAME || user.email, text);
      }
    } catch (e) { /* the sheet stamp already landed — chat is a bonus */ }
    await loadMyTrips();
  } catch (e) {
    msg.textContent = "Could not update: " + e.message;
    msg.style.color = "var(--red)";
    btn.disabled = false;
  }
}

/* ---------- My Profile — bio card (Dec 10 2026) ----------
 * Staff build their client bio card here: headshot + up to 4 event
 * photos + bio/specialties/languages/years. Saving sends the card
 * to Bismark for approval; nothing reaches a client until he
 * approves it in the Tower. Photos are served by the endpoint
 * (owner-only), never from shared Drive links. */
let PROF_ = null;        // saved profile from the endpoint
let PROF_KEEP_ = [];     // existing event photo IDs kept
let PROF_NEW_ = [];      // new event photo Files queued
let PROF_HEAD_FILE_ = null;
function profStatusHtml_(status) {
  if (status === "Approved") return '<span style="color:#8fd18f">✅ Approved — your card is ready to share with clients.</span>';
  if (status === "Pending") return '<span style="color:var(--gold)">⏳ Pending approval — Bismark reviews every card before it goes to a client.</span>';
  if (status === "Rejected") return '<span style="color:#e88">Needs changes — update your card and save again for another look.</span>';
  return '<span style="color:#b8b8b8">Not saved yet — build your card below and save it for approval.</span>';
}
async function profPhotoUrl_(fileId) {
  const r = await TowerSync.loadBioPhoto(fileId);
  if (!r || r.error || !r.data) throw new Error((r && r.error) || "photo load failed");
  return "data:" + (r.mime || "image/jpeg") + ";base64," + r.data;
}
function renderProfEvents_() {
  const box = document.getElementById("profEventImgs");
  if (!box) return;
  box.innerHTML = "";
  PROF_KEEP_.forEach(id => {
    const wrap = document.createElement("div");
    wrap.style.cssText = "position:relative";
    const img = document.createElement("img");
    img.alt = "";
    img.style.cssText = "width:96px;height:96px;object-fit:cover;border-radius:8px;border:1px solid var(--line);display:block";
    profPhotoUrl_(id).then(u => { img.src = u; }).catch(() => { img.alt = "photo"; });
    const x = document.createElement("button");
    x.type = "button"; x.textContent = "✕";
    x.title = "Remove this photo";
    x.style.cssText = "position:absolute;top:2px;right:2px;padding:2px 7px;border-radius:6px;background:rgba(0,0,0,.65);color:#fff;border:none;cursor:pointer";
    x.addEventListener("click", () => { PROF_KEEP_ = PROF_KEEP_.filter(k => k !== id); renderProfEvents_(); });
    wrap.appendChild(img); wrap.appendChild(x); box.appendChild(wrap);
  });
  PROF_NEW_.forEach((f, i) => {
    const wrap = document.createElement("div");
    wrap.style.cssText = "position:relative";
    const img = document.createElement("img");
    img.alt = "";
    img.src = URL.createObjectURL(f);
    img.style.cssText = "width:96px;height:96px;object-fit:cover;border-radius:8px;border:1px solid var(--gold-deep);display:block";
    const x = document.createElement("button");
    x.type = "button"; x.textContent = "✕";
    x.title = "Remove this photo";
    x.style.cssText = "position:absolute;top:2px;right:2px;padding:2px 7px;border-radius:6px;background:rgba(0,0,0,.65);color:#fff;border:none;cursor:pointer";
    x.addEventListener("click", () => { PROF_NEW_.splice(i, 1); renderProfEvents_(); });
    wrap.appendChild(img); wrap.appendChild(x); box.appendChild(wrap);
  });
  if (!PROF_KEEP_.length && !PROF_NEW_.length) {
    box.innerHTML = '<span style="color:#b8b8b8;font-size:.9rem">No event photos yet.</span>';
  }
}
async function setupProfile() {
  const panel = document.getElementById("profilePanel");
  if (!panel || panel.dataset.wired) return;
  panel.dataset.wired = "1";
  panel.style.display = "";
  const msg = document.getElementById("profMsg");
  let bioPromptShown = true; // unknown/offline = never pop on a guess
  try {
    const r = await TowerSync.loadMyBio();
    PROF_ = (r && r.profile) || null;
    bioPromptShown = !r || r.promptShown !== false;
  } catch (e) { PROF_ = null; }
  /* First-login bio pop-up (Bismark, Dec 11 2026): a staffer with no
   * bio card saved yet gets the form as a pop-up over the portal
   * home — ONCE, and since Dec 14 2026 only AFTER the notifications
   * pop-up has been enabled or dismissed (never stacked).
   * Completed or dismissed, the endpoint stamps Staff Logins col N
   * ("Bio Prompt Shown") when the pop-up actually opens and it
   * never pops again; the My Profile button stays the manual path.
   * Admin accounts never reach setupProfile (renderMine_ returns
   * first). */
  if (!PROF_ && !bioPromptShown) {
    profileAutoPromptOwed_ = true;
    maybeOpenProfilePrompt_();
  }
  document.getElementById("profStatus").innerHTML = profStatusHtml_(PROF_ ? PROF_.status : "");
  if (PROF_) {
    document.getElementById("profBio").value = PROF_.bio || "";
    document.getElementById("profSpec").value = PROF_.specialties || "";
    document.getElementById("profLang").value = PROF_.languages || "";
    document.getElementById("profYears").value = PROF_.years || "";
    PROF_KEEP_ = (PROF_.eventIds || []).slice();
    if (PROF_.headshotId) {
      profPhotoUrl_(PROF_.headshotId).then(u => {
        const img = document.getElementById("profHeadImg");
        img.src = u; img.style.display = "";
        document.getElementById("profHeadEmpty").style.display = "none";
      }).catch(() => {});
    }
  }
  renderProfEvents_();
  document.getElementById("profHeadFile").addEventListener("change", ev => {
    const f = ev.target.files && ev.target.files[0];
    if (!f) return;
    PROF_HEAD_FILE_ = f;
    const img = document.getElementById("profHeadImg");
    img.src = URL.createObjectURL(f); img.style.display = "";
    document.getElementById("profHeadEmpty").style.display = "none";
  });
  document.getElementById("profEventFiles").addEventListener("change", ev => {
    const files = Array.prototype.slice.call(ev.target.files || []);
    const room = 4 - PROF_KEEP_.length - PROF_NEW_.length;
    if (files.length > room) {
      msg.textContent = "Up to 4 event photos — only the first " + Math.max(room, 0) + " were added.";
      msg.style.color = "#e88";
    }
    PROF_NEW_ = PROF_NEW_.concat(files.slice(0, Math.max(room, 0)));
    ev.target.value = "";
    renderProfEvents_();
  });
  document.getElementById("profHelpBtn").addEventListener("click", () => {
    const h = document.getElementById("profHelp");
    h.style.display = h.style.display === "none" ? "" : "none";
    const y = document.getElementById("profYears").value, s = document.getElementById("profSpec").value, l = document.getElementById("profLang").value;
    if (y) document.getElementById("phYears").value = y;
    if (s) document.getElementById("phSpec").value = s;
    if (l) document.getElementById("phLang").value = l;
  });
  document.getElementById("profHelpForm").addEventListener("submit", async ev => {
    ev.preventDefault();
    const btn = document.getElementById("phGo");
    btn.disabled = true; btn.textContent = "Drafting…";
    try {
      const r = await TowerSync.bioDraft({
        years: document.getElementById("phYears").value.trim(),
        specialties: document.getElementById("phSpec").value.trim(),
        languages: document.getElementById("phLang").value.trim(),
        cities: document.getElementById("phCities").value.trim(),
        funFact: document.getElementById("phFun").value.trim()
      });
      if (!r || r.error) throw new Error((r && (r.detail || r.error)) || "draft failed");
      document.getElementById("profBio").value = r.bio;
      if (document.getElementById("phSpec").value.trim()) document.getElementById("profSpec").value = document.getElementById("phSpec").value.trim();
      if (document.getElementById("phLang").value.trim()) document.getElementById("profLang").value = document.getElementById("phLang").value.trim();
      if (document.getElementById("phYears").value.trim()) document.getElementById("profYears").value = document.getElementById("phYears").value.trim();
      msg.textContent = "Draft ready in the bio box — make it yours, then Save Profile.";
      msg.style.color = "var(--gold)";
      document.getElementById("profBio").focus();
    } catch (e) {
      msg.textContent = "Could not draft that: " + (e.message || e);
      msg.style.color = "#e88";
    }
    btn.disabled = false; btn.textContent = "Draft My Bio";
  });
  document.getElementById("profileForm").addEventListener("submit", async ev => {
    ev.preventDefault();
    const btn = document.getElementById("profSave");
    btn.disabled = true; btn.textContent = "Saving…";
    msg.textContent = "";
    try {
      const payload = {
        bio: document.getElementById("profBio").value.trim(),
        specialties: document.getElementById("profSpec").value.trim(),
        languages: document.getElementById("profLang").value.trim(),
        years: document.getElementById("profYears").value.trim(),
        keepEventIds: PROF_KEEP_.slice()
      };
      if (PROF_HEAD_FILE_) payload.headshot = await fileToPayload(PROF_HEAD_FILE_);
      if (PROF_NEW_.length) {
        payload.newEventPhotos = [];
        for (const f of PROF_NEW_) payload.newEventPhotos.push(await fileToPayload(f));
      }
      const r = await TowerSync.saveBio(payload);
      if (!r || r.error) throw new Error((r && (r.detail || r.error)) || "save failed");
      PROF_KEEP_ = (r.eventIds || []).slice();
      PROF_NEW_ = []; PROF_HEAD_FILE_ = null;
      document.getElementById("profHeadFile").value = "";
      document.getElementById("profStatus").innerHTML = profStatusHtml_(r.status);
      renderProfEvents_();
      msg.textContent = "Saved — your card is with Bismark for approval.";
      msg.style.color = "var(--gold)";
    } catch (e) {
      msg.textContent = "Not saved: " + (e.message || e);
      msg.style.color = "#e88";
    }
    btn.disabled = false; btn.textContent = "Save Profile";
  });
}

