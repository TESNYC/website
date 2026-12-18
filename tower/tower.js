/* Command Tower — one-page logic (build 311: Live box removed; app COMMAND TOWER banner) */
/* No double-tap zoom (Bismark, Dec 14 2026): belt-and-braces JS
 * guard. dblclick/gesturestart preventDefault stops zoom gestures
 * WITHOUT eating taps — click events still fire normally, so the
 * POB double-tap confirm (two clicks) keeps working. No touchend
 * preventDefault: that would swallow the second tap's click. */
document.addEventListener("dblclick", function (e) { e.preventDefault(); }, { passive: false });
document.addEventListener("gesturestart", function (e) { e.preventDefault(); }, { passive: false });
/* Live box removed everywhere (Bismark, Dec 14 2026): "In the
 * website it's fine just take out live box" + app only gets a
 * COMMAND TOWER banner in its place. Native check is the same
 * Capacitor isNativePlatform() the portal/Tower already use. */
function inNativeApp_(){
  return !!(window.Capacitor && typeof window.Capacitor.isNativePlatform === "function" && window.Capacitor.isNativePlatform());
}
function paintAppCommandBanner_(){
  const b = document.getElementById("appCommandBanner");
  if (b) b.hidden = !inNativeApp_();
}
paintAppCommandBanner_();
document.addEventListener("DOMContentLoaded", paintAppCommandBanner_);
window.addEventListener("load", paintAppCommandBanner_);
let SHIFTS = [];
/* Retired clients (Bismark, Dec 15 2026): Details NYC shut down —
 * never offer it in client pickers again, even though historical
 * shifts/invoices keep the name untouched. */
const RETIRED_CLIENTS_ = new Set(["details nyc"]);
function activeClients_(names){
  return [...new Set((names || []).filter(Boolean))].filter(c => !RETIRED_CLIENTS_.has(String(c).trim().toLowerCase())).sort();
}
const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
const money = n => "$" + (Number(n)||0).toLocaleString("en-US",{minimumFractionDigits:2, maximumFractionDigits:2});
const sameDay = (a,b) => a.getFullYear()===b.getFullYear() && a.getMonth()===b.getMonth() && a.getDate()===b.getDate();

let crewMode = "5day";
function setCrewMode(m){ crewMode = m; render(); }
function crewRow(s, isOwed){
  return `<tr class="${isOwed(s)?"unpaid":""}"><td><strong>${s.first} ${s.last}</strong></td><td>${s.event}${s.client ? `<div style="color:#b8b8b8;font-size:.82rem">${esc(s.client)}</div>` : ""}</td><td>${s.job}</td>
   <td>${TZHelp.range(s, true)}${s.report ? `<div style="color:#b8b8b8;font-size:.82rem">Report ${esc(cleanReport_(s.report))}</div>` : ""}</td><td class="hide-m">${s.city||""}</td><td>${s.hours}</td>
   <td class="owed">${money(shiftDaily(s))}</td>
   <td>${ShiftStatus(s) === "Owed" ? 'Owed (yellow)' : ShiftStatus(s) === "Scheduled" ? '<span class="sched-tag">Scheduled</span>' : '<span class="paid-tag">Paid '+ (s.paidDate||"") +'</span>'}</td>
   <td style="white-space:nowrap">${ciCell_(s)}<button class="small ghost" onclick='editShift("${s.shiftId}")'>Edit</button></td></tr>`;
}
function localISO_(d){ return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); }
function selectedDay(){ const v = document.getElementById("dayPick").value; return v ? new Date(v+"T12:00:00") : new Date(); }
function setDay(offset){ const d = new Date(); d.setDate(d.getDate()+offset);
  document.getElementById("dayPick").value = localISO_(d); render(); }

let dataLoaded = false, loadFailed = false, loadPromise_ = null;
/* Initial-load black screen (Dec 4, 2026): the FIRST load of a
 * signed-in session runs behind window.TessaBoot — Bismark never
 * watches half-loaded cards ("Loading…", dashes) again. The screen
 * lifts the moment that load's render() paints the real numbers;
 * a failed first load keeps the screen up with its error + Retry.
 * Later reloads (after an approve, etc.) are mid-session work and
 * use the small busy pill as before. Sign-out re-arms it, so the
 * next sign-in boots behind black again. */
let bootPending = true;
/* In-flight guard (Dec 4, 2026): init() and towerOnAuth can both ask
 * for the first load in the same moment; they now share ONE request
 * instead of firing two at the endpoint. */
function loadData(){
  if (loadPromise_) return loadPromise_;
  loadPromise_ = loadData_().finally(() => { loadPromise_ = null; });
  return loadPromise_;
}
function cacheTimeStr_(ms){ return new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }); }
async function loadData_(){
  const boot = bootPending && window.TessaBoot;
  if (boot) window.TessaBoot.show();
  /* Speed fix (Dec 4, 2026): paint the on-device cache first when it
   * belongs to the signed-in user — the boot screen lifts onto
   * COMPLETE cached cards (never partial), and the network load
   * below becomes a background refresh that swaps in fresh numbers
   * when it lands. The notice says "as of <time>" until it does, so
   * the freshness on screen is always honest. A different user's
   * leftover cache is purged on sight and never painted. */
  const myEmail = ((window.TowerAuth && window.TowerAuth.user && window.TowerAuth.user.email) || "").toLowerCase();
  let cachePaintAt = 0;
  if (!dataLoaded && window.TessaCache) {
    const c = window.TessaCache.get("towerShifts");
    if (c && myEmail && c.email !== myEmail) window.TessaCache.drop("towerShifts");
    else if (c && myEmail && Array.isArray(c.data) && c.data.length) {
      SHIFTS = c.data; dataLoaded = true; cachePaintAt = c.at;
      render();
      const n0 = document.getElementById("authNotice");
      if (n0) { n0.hidden = true; n0.textContent = ""; }
      if (boot) { bootPending = false; window.TessaBoot.hide(); }
    }
  }
  const owedEl = document.getElementById("statOwed");
  if (owedEl && !dataLoaded) { owedEl.textContent = "Loading…"; document.getElementById("statOwedSub").textContent = "Reading Master Hours…"; }
  try { SHIFTS = await TowerSync.loadShifts(); dataLoaded = true; loadFailed = false;
    if (window.TessaCache && myEmail) window.TessaCache.set("towerShifts", myEmail, SHIFTS);
    const n = document.getElementById("authNotice");
    if (n) { n.hidden = true; n.textContent = ""; }
    /* Paint the cards the moment the shifts land (Dec 4, 2026). The
     * client-name list below is only form autocomplete — it used to
     * sit between the data arriving and render(), so anything slow
     * or stuck in it left loaded data invisible behind "Loading…". */
    render();
    /* The cards are fully painted — lift the black screen in the
     * same step, so what Bismark sees is the finished Tower. */
    if (boot) { bootPending = false; window.TessaBoot.hide(); }
    const clEl = document.getElementById("clientNames");
    if (clEl) {
      let fromList = [];
      try { fromList = await TowerSync.getClients(); } catch (e) {}
      clientListCache_ = activeClients_([...fromList, ...SHIFTS.map(s => s.client)]);
      clEl.innerHTML = clientListCache_.map(c => `<option value="${esc(c)}">`).join("");
    }
  }
  catch(e){
    if (cachePaintAt) {
      /* The refresh failed but the cached cards are on screen: keep
       * them (loadFailed stays false, so render() keeps the real
       * numbers) and say plainly, with the data's age, in the notice.
       * No boot error screen — there is good data to look at. */
      const n = document.getElementById("authNotice");
      if (n) { n.hidden = false; n.textContent = "Couldn't refresh just now (" + e.message + ") — showing your shifts and payroll as of " + cacheTimeStr_(cachePaintAt) + "."; }
    } else {
    SHIFTS = []; loadFailed = true;
    const n = document.getElementById("authNotice");
    if (n) {
      n.hidden = false;
      n.textContent = "Couldn't load your shifts and payroll just now (" + e.message + ").";
      const rb = document.createElement("button");
      rb.type = "button";
      rb.className = "small";
      rb.textContent = "Retry";
      rb.style.marginLeft = "10px";
      rb.addEventListener("click", () => { loadFailed = false; loadData(); });
      n.appendChild(rb);
    }
    render();
    /* A failed FIRST load never reveals the dead cards: the error
     * and its Retry live on the black screen itself. (The notice
     * above still gets the same message, behind the screen, so the
     * state is consistent if the screen is ever lifted manually.) */
    if (boot) window.TessaBoot.error("Couldn't load your shifts and payroll just now (" + e.message + ").", () => { loadFailed = false; loadData(); });
    }
  }
  // The clock panel may have painted before the shifts arrived; repaint
  // it now so each punch picks up its shift's time zone.
  if (clkLoaded) loadClocks();
}
/* Called by auth.js whenever sign-in state changes. */
/* Boss notifications button (Dec 14, 2026 — Bismark: "I want
 * everything to be alerted"): the Tower never had a way to turn
 * on push for Bismark's own device, so alertBoss banners had
 * nowhere to land unless he had enabled push from the portal.
 * Same gold button + honest states as portal build 261. */
let bossNativeWired_ = false, bossNativeOn_ = false;
function bossNotifyBtn_(user){
  const area = document.getElementById("authArea");
  if (!area) return;
  let btn = document.getElementById("bossNotifyBtn");
  if (!user) { if (btn) btn.remove(); return; }
  if (!btn) {
    btn = document.createElement("button");
    btn.id = "bossNotifyBtn";
    btn.type = "button";
    btn.style.cssText = "display:none;background:linear-gradient(135deg,#f7d57b,#c9962e);color:#1a1206;border:none;border-radius:10px;padding:8px 14px;font-weight:700;cursor:pointer";
    area.appendChild(btn);
  }
  /* In the TES ONSITE app there is no Web Push: register the native
   * APNs/FCM token to Bismark's own devices doc so alertBoss banners
   * land on his phone. Same flow as the portal (build 261). */
  const C = window.Capacitor;
  const native = !!(C && typeof C.isNativePlatform === "function" && C.isNativePlatform());
  const PN = native && C.Plugins && C.Plugins.PushNotifications;
  const paint = async () => {
    let on = bossNativeOn_;
    if (!on) { try { on = !!(window.TessaMsg && TessaMsg.currentPush && await TessaMsg.currentPush()); } catch (e) {} }
    /* Bismark, Dec 14 2026: once notifications are on the button
     * disappears — turning them off is done in phone Settings. */
    if (on) { btn.remove(); return; }
    btn.style.display = "";
    btn.textContent = "🔔 Turn on notifications";
    btn.disabled = false;
    btn.style.opacity = "1";
  };
  const registerNative = async () => {
    if (!PN) return false;
    if (!bossNativeWired_) {
      bossNativeWired_ = true;
      PN.addListener("registration", async (t) => {
        bossNativeOn_ = true;
        try { await TessaMsg.saveNativePush(user.email, t && t.value, C.getPlatform ? C.getPlatform() : ""); } catch (e) {}
        paint();
      });
      PN.addListener("registrationError", (e) => { console.warn("boss native push", e); paint(); });
    }
    await PN.register();
    return true;
  };
  if (PN) {
    // Already allowed on this phone: refresh the token on his record
    // every Tower open, no tap needed.
    PN.checkPermissions().then(async (perm) => {
      if (perm && perm.receive === "granted") { bossNativeOn_ = true; registerNative().catch(() => {}); }
      paint();
    }).catch(() => paint());
  }
  btn.onclick = async () => {
    try {
      if (PN) {
        const perm = await PN.requestPermissions();
        if (!perm || perm.receive !== "granted") {
          btn.textContent = "🔔 Blocked — allow in phone Settings → TES ONSITE → Notifications";
          return;
        }
        bossNativeOn_ = true;
        await registerNative();
      } else {
        if ("Notification" in window && Notification.permission === "default") await Notification.requestPermission();
        if ("Notification" in window && Notification.permission === "denied") {
          btn.textContent = "🔔 Blocked — allow in browser/phone Settings";
          return;
        }
        await TessaMsg.enablePush(user.email);
      }
    } catch (e) { console.warn("boss push enable", e); }
    paint();
  };
  paint();
}
window.towerOnAuth = function(user){
  // Staff who somehow land here are bounced to their own page — the Tower
  // is the admin's homepage only.
  if (user && (user.email || "").toLowerCase() !== "bismark@traveleventstaffing.com") { location.replace("../portal/"); return; }
  bossNotifyBtn_(user);
  applyCleanView_();
  if (SYNC.mode === "live" && user && !dataLoaded) loadData();
  const lc = document.getElementById("layoutCtrls");
  if (lc) lc.style.display = user ? "flex" : "none";
  /* Speed fix (Dec 4, 2026): the panel loads used to fire in the
   * same breath as the shifts load — a dozen Apps Script calls
   * bursting at once, all competing with the ONE call the boot
   * screen waits on (browsers cap connections per host, and Apps
   * Script executions contend). They now start when the shifts load
   * settles — paint or failure — and each panel keeps its own
   * loading state until its data lands, exactly as it did when the
   * burst made it wait anyway. If the data is already in (or the
   * load already failed), the panels start immediately. */
  const startPanels_ = () => {
    if (SYNC.mode === "live" && user && !expLoaded) { expLoaded = true; loadExpenses(); }
    if (SYNC.mode === "live" && user && !docLoaded) { docLoaded = true; loadPackets(); }
    if (SYNC.mode === "live" && user && !venLoaded) { venLoaded = true; loadVendors(); }
    if (SYNC.mode === "live" && user && !invLoaded) { invLoaded = true; loadInvoicesDue(); }
    if (SYNC.mode === "live" && user && !layoutLoaded) { layoutLoaded = true; syncLayoutFromServer_(); }
    if (SYNC.mode === "live" && user && !clkLoaded) { clkLoaded = true; loadClocks(); }
    if (SYNC.mode === "live" && user && !ciLoaded) { ciLoaded = true; initAdminClockIn(); }
    if (SYNC.mode === "live" && user && !msgLoaded) { msgLoaded = true; initMessaging(); }
    if (SYNC.mode === "live" && user && !chatLoaded) { chatLoaded = true; initChats(); }
    if (SYNC.mode === "live" && user && !puLoaded) { puLoaded = true; loadPickups(); }
    if (SYNC.mode === "live" && user && !tbLoaded) { tbLoaded = true; loadTripsBoard(); }
    if (SYNC.mode === "live" && user && !offersLoaded) { offersLoaded = true; initOffers(); }
    if (SYNC.mode === "live" && user && !cancelsLoaded) { cancelsLoaded = true; initCancels(); }
    if (SYNC.mode === "live" && user && !bossCalLoaded) { bossCalLoaded = true; setupBossCal_(); }
    if (SYNC.mode === "live" && user) startApprovalAlertPoll_();
  };
  if (SYNC.mode === "live" && user) {
    if (dataLoaded || loadFailed || !loadPromise_) startPanels_();
    else loadPromise_.then(startPanels_, startPanels_);
  }
  if (SYNC.mode === "live" && !user) {
    /* Signed out: no black screen over the login form, and the next
     * sign-in's first load boots behind black again. */
    bootPending = true;
    if (window.TessaBoot) window.TessaBoot.hide();
    dataLoaded = false; SHIFTS = []; render();
    const n = document.getElementById("authNotice");
    if (n) { n.hidden = true; n.textContent = ""; }
  }
};

async function init(){
  paintAppCommandBanner_();
  const notice = document.getElementById("authNotice");
  if (notice) {
    notice.hidden = SYNC.mode === "live";
    notice.textContent = SYNC.mode === "live" ? ""
      : "Preview build — DEMO mode with sample rows only. The live sync endpoint is being connected; do not use this page for real payroll until the badge says LIVE.";
  }
  document.getElementById("dayPick").value = localISO_(new Date());
  document.getElementById("dayPick").addEventListener("change", render);
  document.getElementById("shiftForm").addEventListener("submit", onSave);
  document.getElementById("cancelShiftBtn").addEventListener("click", onCancelShift);
  loadWeather(); // independent of the shift data — start it now, not after
  if (SYNC.mode === "live") {
    if (window.TowerAuth) await window.TowerAuth.ready;
    if (window.TowerAuth && window.TowerAuth.user) await loadData();
    else {
      render();
      document.getElementById("statOwed").textContent = "🔒";
      document.getElementById("statOwedSub").textContent = "Sign in above to load payroll";
    }
  } else {
    await loadData();
  }
}

/* Money Tracker stat card (Bismark, Dec 9): the first bubble is the
 * single money button — its value is EVERYTHING we owe: staff payroll
 * (yellow rows) + unpaid vendor rows, because technically we owe both.
 * The sub-line shows the split. The boss widget snapshot below keeps
 * its own staff-only wording. */
/* Owed totals — the Money Tracker's one money number (Bismark, Dec 9):
   staff payroll owed + vendor pay owed. The stat card and the home-screen
   widget snapshot both read THIS, so they can never disagree. */
function owedTotals_(){
  const isOwedS = s => (typeof s.owed === "boolean") ? s.owed : !s.paidDate;
  const unpaid = SHIFTS.filter(isOwedS);
  const staffOwed = unpaid.reduce((a, s) => a + shiftDaily(s), 0);
  const venOwed = (typeof venRows_ !== "undefined" ? venRows_ : []).filter(r => !r.paidDate).reduce((a, r) => a + (Number(r.amount) || 0), 0);
  return { staffOwed: staffOwed, venOwed: venOwed, total: staffOwed + venOwed, staffCount: unpaid.length };
}

function updateOwedCard_(){
  const valEl = document.getElementById("statOwed"), subEl = document.getElementById("statOwedSub");
  if (!valEl || !subEl) return;
  const t = owedTotals_();
  valEl.textContent = money(t.total);
  subEl.textContent = "Staff " + money(t.staffOwed) + " · Vendors " + money(t.venOwed);
}

/* Boss home-screen widget snapshot. Written from render() and again from
   loadVendors() — vendor rows land after the first render, and the widget
   must carry the same combined Money Tracker total as the stat card
   (Dec 9 fix: the widget showed staff-only while the card showed
   staff + vendors). The shift count stays the staff shift count. */
function writeBossSnapshot_(){
  if (!window.TessaSnapshot) return;
  const day = selectedDay();
  const todays = SHIFTS.filter(s => sameDay(shiftDate(s), day));
  const tNames = [...new Set(todays.map(s => ((s.first || "") + " " + (s.last || "")).trim()).filter(Boolean))];
  const t = owedTotals_();
  window.TessaSnapshot.write({
    role: "boss", title: "IN THE TOWER",
    line1: tNames.length + " working · " + day.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }),
    line2: tNames.slice(0, 3).join(", ") + (tNames.length > 3 ? " +" + (tNames.length - 3) + " more" : ""),
    line3: "We owe " + money(t.total) + " · " + t.staffCount + " shift" + (t.staffCount === 1 ? "" : "s")
  });
}

function render(){
  const day = selectedDay();
  const todays = SHIFTS.filter(s => sameDay(shiftDate(s), day));
  /* Owed = yellow-highlighted row in Master Hours. Live rows carry `owed`;
     fall back to "no paid date" only for rows that don't carry the flag. */
  const isOwed = s => (typeof s.owed === "boolean") ? s.owed : !s.paidDate;
  const unpaid = SHIFTS.filter(isOwed);
  const owed = unpaid.reduce((a,s) => a + shiftDaily(s), 0);
  updateOwedCard_();
  document.getElementById("statCrew").textContent = new Set(todays.map(s => s.first+" "+s.last)).size + " staff";
  document.getElementById("statCrewSub").textContent = day.toLocaleDateString("en-US",{weekday:"long", month:"long", day:"numeric"});
  const m = SHIFTS.filter(s => shiftDate(s).getMonth()===day.getMonth() && shiftDate(s).getFullYear()===day.getFullYear());
  document.getElementById("statMonth").textContent = m.length;
  document.getElementById("statMonthSub").textContent = MONTHS[day.getMonth()] + " " + day.getFullYear();
  document.getElementById("statHours").textContent = todays.reduce((a,s)=>a+(Number(s.hours)||0),0);
  writeBossSnapshot_();
  if (SYNC.mode === "live" && loadFailed) {
    document.getElementById("statOwed").textContent = "—";
    document.getElementById("statOwedSub").textContent = "Couldn't load — tap Retry above to try again";
    document.getElementById("statCrew").textContent = "—";
    document.getElementById("statMonth").textContent = "—";
    document.getElementById("statHours").textContent = "—";
  }

  updateShiftMiniInfos_();
  const body = document.getElementById("crewBody");
  const bDay = document.getElementById("crewModeDay"), b5 = document.getElementById("crewMode5");
  if (bDay && b5) { bDay.className = "small" + (crewMode === "day" ? "" : " ghost"); b5.className = "small" + (crewMode === "5day" ? "" : " ghost"); }
  if (crewMode === "5day") {
    const now = new Date();
    let html = "";
    for (let i = 0; i < 5; i++) {
      const d = new Date(day); d.setDate(d.getDate() + i);
      const rows = SHIFTS.filter(s => sameDay(shiftDate(s), d));
      const nStaff = new Set(rows.map(s => s.first + " " + s.last)).size;
      const tag = sameDay(d, now) ? "Today · " : (i === 1 && sameDay(day, now) ? "Tomorrow · " : "");
      html += `<tr class="day-head"><td colspan="9">${tag}${d.toLocaleDateString("en-US",{weekday:"long", month:"long", day:"numeric"})}<span class="day-sub">${rows.length ? rows.length + " shift" + (rows.length===1?"":"s") + " · " + nStaff + " staff" : "No shifts"}</span></td></tr>`;
      html += rows.map(s => crewRow(s, isOwed)).join("");
    }
    body.innerHTML = html;
  } else {
    body.innerHTML = todays.length ? todays.map(s => crewRow(s, isOwed)).join("")
      : '<tr><td colspan="9" style="color:#b8b8b8">No shifts on this date.</td></tr>';
  }

  const people = [...new Set(SHIFTS.map(s => s.first + " " + s.last))].sort();
  const sig = people.join("|");
  if (VA_SIG !== sig) { VA_SIG = sig; VA_PEOPLE = people; renderVaDrop(); }

  const byPerson = {};
  SHIFTS.forEach(s => { const k = s.first+" "+s.last; byPerson[k] = byPerson[k] || {n:0,h:0,paid:0,owed:0};
    byPerson[k].n++; byPerson[k].h += Number(s.hours)||0;
    if (isOwed(s)) byPerson[k].owed += shiftDaily(s); else if (ShiftStatus(s) === "Paid") byPerson[k].paid += shiftDaily(s); });
  maybeAutoView();
  if (!saLoaded) { saLoaded = true; loadStaffAccounts(); }
  document.getElementById("payBody").innerHTML = Object.keys(byPerson).sort().map(k => { const p = byPerson[k];
    return `<tr><td><strong>${k}</strong></td><td>${p.n}</td><td>${p.h}</td><td>${money(p.paid)}</td><td style="color:${p.owed?'#e06c5c':'#7fc97f'};font-weight:bold">${money(p.owed)}</td></tr>`; }).join("");
  repack_();
}

function editShift(id){
  const s = SHIFTS.find(x => x.shiftId === id); if (!s) return;
  const f = document.getElementById("shiftForm");
  f.last.value = s.last; f.first.value = s.first; f.event.value = s.event; f.job.value = s.job; f.client.value = s.client || ""; f.report.value = s.report ? to24(cleanReport_(s.report)) : "";
  f.city.value = s.city||""; f.start.value = s.start; f.end.value = s.end; f.hours.value = s.hours;
  f.rate.value = s.rate; f.expenses.value = s.expenses||0; f.balanceToMin.value = s.balanceToMin||0;
  f.shiftId.value = s.shiftId;
  f.owedFlag.checked = !!s.owed;
  f.tz.value = s.tz || "America/New_York"; f.siteAddress.value = s.siteAddress || "";
  f.siteRadius.value = s.siteRadius || ""; f.siteLat.value = s.siteLat || ""; f.siteLng.value = s.siteLng || "";
  f.dataset.siteAddr = s.siteAddress || "";
  f.date.value = shiftDate(s).toISOString().slice(0,10);
  const cb = document.getElementById("cancelShiftBtn");
  if (cb) { cb.style.display = ""; cb.dataset.armed = ""; cb.textContent = "Cancel this shift"; }
  /* In the phone app the form lives in the #shiftModal pop-up (see
   * setupShiftModal_); everywhere else the panel pop-up / scroll. */
  const spf = document.getElementById("p-shiftform");
  if (window.__openShiftModal) window.__openShiftModal();
  else if (spf) openPanelModal(spf);
}
function resetForm(){ document.getElementById("shiftForm").reset(); document.getElementById("shiftForm").shiftId.value=""; const cb = document.getElementById("cancelShiftBtn"); if (cb) { cb.style.display = "none"; cb.dataset.armed = ""; cb.textContent = "Cancel this shift"; } }

function distKm_(aLat, aLng, bLat, bLng){
  const R = 6371, t = Math.PI / 180;
  const dLat = (bLat - aLat) * t, dLng = (bLng - aLng) * t;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * t) * Math.cos(bLat * t) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/* Geocoding is restricted to the city on the shift (Bismark's rule,
 * Nov 30 2026): the city is appended to the search when the typed
 * address doesn't already name it, results are US-only, and a match
 * that lands more than 60 km from that city's center is REJECTED —
 * the shift then saves with no location pin and the boss sees a
 * warning, instead of a silent wrong pin. (The failure this kills:
 * "Pier 88" with city New York geocoded to the Philippines, and even
 * US-only it could have picked a same-named pier in another state.) */
async function geocodeSite(addr, city){
  try {
    const cityName = String(city || "").split(",")[0].trim();
    let q = String(addr || "");
    if (cityName && !q.toLowerCase().includes(cityName.toLowerCase())) q += ", " + cityName;
    const base = "https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=us&q=";
    const r = await fetch(base + encodeURIComponent(q));
    const j = await r.json();
    if (!j || !j.length) return { lat: 0, lng: 0 };
    const hit = { lat: Number(j[0].lat), lng: Number(j[0].lon) };
    if (cityName) {
      const rc = await fetch(base + encodeURIComponent(cityName));
      const jc = await rc.json();
      if (jc && jc.length) {
        const dKm = distKm_(hit.lat, hit.lng, Number(jc[0].lat), Number(jc[0].lon));
        if (dKm > 60) return { lat: 0, lng: 0, rejected: true, found: j[0].display_name, city: cityName };
      }
    }
    return hit;
  } catch (e) { return { lat: 0, lng: 0 }; }
}

async function onSave(e){
  e.preventDefault();
  const f = e.target;
  // One tap, one shift: the save takes a few seconds, and a second tap
  // used to mint a fresh shift ID and write a duplicate row (Ryan's
  // Dec 5 Europa 2 shift, Nov 30 2026). The button stays disabled
  // until the save finishes.
  const btn = f.querySelector('button[type="submit"]');
  if (btn.disabled) return;
  const msg = document.getElementById("saveMsg");
  // Plain-words check first (Dec 4): the browser's built-in required
  // blocking used to swallow Save taps silently when a field above
  // the fold was empty. Every tap now either saves or says exactly
  // what is missing, and the message scrolls into view.
  const missing = [];
  if (!f.last.value.trim()) missing.push("Last name");
  if (!f.first.value.trim()) missing.push("First name");
  if (!f.date.value) missing.push("Date");
  if (!f.event.value.trim()) missing.push("Event");
  if (!f.job.value.trim()) missing.push("Job");
  if (!f.rate.value) missing.push("Pay rate");
  if (missing.length) {
    msg.textContent = "Not saved \u2014 still needed: " + missing.join(", ") + ".";
    msg.scrollIntoView({ behavior: "smooth", block: "center" });
    return;
  }
  const d = new Date(f.date.value + "T12:00:00");
  btn.disabled = true; btn.textContent = "Saving\u2026";
  try { await saveShiftFromForm(f, d); }
  catch (err) { msg.textContent = "Save failed: " + err.message; }
  finally {
    btn.disabled = false; btn.textContent = "Save Shift";
    if (msg.textContent) msg.scrollIntoView({ behavior: "smooth", block: "center" });
  }
}

async function saveShiftFromForm(f, d){
  const oldShift = f.shiftId.value ? (SHIFTS.find(s => s.shiftId === f.shiftId.value) || null) : null;
  const shift = { shiftId: f.shiftId.value || ("TES-" + Date.now()), last: f.last.value.trim(), first: f.first.value.trim(),
    month: MONTHS[d.getMonth()], day: d.getDate(), year: d.getFullYear(), event: f.event.value.trim(), client: f.client.value.trim(), report: f.report.value ? fmtTime(f.report.value) : "", job: f.job.value.trim(),
    city: f.city.value.trim(), start: fmtTime(f.start.value), end: fmtTime(f.end.value),
    hours: Number(f.hours.value), rate: Number(f.rate.value), expenses: Number(f.expenses.value)||0,
    balanceToMin: Number(f.balanceToMin.value)||0, paidDate: oldShift ? (oldShift.paidDate || "") : "",
    owed: f.owedFlag.checked,
    tz: f.tz.value, siteAddress: f.siteAddress.value.trim(), siteRadius: Number(f.siteRadius.value)||500,
    siteLat: Number(f.siteLat.value)||0, siteLng: Number(f.siteLng.value)||0 };
  // Paid date field removed (Bismark, Dec 4): paying happens only
  // through Mark paid; edits carry the existing paid date through
  // untouched, so an edit can never silently un-pay a shift.
  let geoNote = "";
  if (shift.siteAddress && (!shift.siteLat || f.dataset.siteAddr !== shift.siteAddress)) {
    const g = await geocodeSite(shift.siteAddress, shift.city);
    shift.siteLat = g.lat; shift.siteLng = g.lng;
    if (g.rejected) geoNote = " ⚠ Address saved, but no location pin: the match found (" + g.found + ") is not in " + g.city + ". Edit the shift and add the city/zip to the address to place the pin.";
  }
  try {
    const saved = await TowerSync.saveShift(shift);
    const i = SHIFTS.findIndex(s => s.shiftId === saved.shiftId);
    if (i >= 0) SHIFTS[i] = saved; else SHIFTS.push(saved);
    document.getElementById("saveMsg").textContent = "Saved " + saved.first + " " + saved.last + " — " + saved.event + " — " + money(shiftDaily(saved)) + (SYNC.mode==="live" ? " (verified in Master Hours)" : " (demo only — not in the real sheet yet)") + geoNote;
    await notifyShiftChange(oldShift, saved);
    resetForm(); render();
  } catch(err){ document.getElementById("saveMsg").textContent = "Save failed: " + err.message; }
}

/* ---------- Expense review: staff submissions waiting on approval ---------- */
let expLoaded = false;
function setMiniInfo_(panelId, html){
  try {
    const panel = document.getElementById(panelId);
    if (!panel) return;
    let el = panel.querySelector(":scope > .mini-info");
    if (!el) {
      el = document.createElement("div");
      el.className = "mini-info";
      const h2 = panel.querySelector("h2");
      if (h2) h2.after(el); else panel.prepend(el);
    }
    el.innerHTML = html || "";
    el.style.display = html ? "" : "none";
  } catch (e) { /* a card info line must never break its panel */ }
}
function updateShiftMiniInfos_(){
  try {
    const now = new Date(); now.setHours(0,0,0,0);
    const upcoming = SHIFTS.filter(s => shiftDate(s) >= now).sort((a,b) => shiftDate(a) - shiftDate(b));
    if (upcoming.length) {
      const s = upcoming[0];
      setMiniInfo_("p-working", "Next: <strong>" + esc(s.first + " " + s.last) + "</strong> · " + esc(s.event || "") + " · " + shiftDate(s).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }) + (s.start ? " · " + esc(s.start) : ""));
    } else setMiniInfo_("p-working", "No upcoming shifts on the sheet");
    const owed = SHIFTS.filter(s => isOwed(s));
    const total = owed.reduce((a, s) => a + (Number(s.rate) || 0) * (Number(s.hours) || 0) + (Number(s.expenses) || 0), 0);
    const people = new Set(owed.map(s => s.first + " " + s.last)).size;
    setMiniInfo_("p-payroll", owed.length ? "We owe <strong>" + money(total) + "</strong> · " + owed.length + " shifts · " + people + " people" : "Nobody is owed right now");
  } catch (e) {}
}
/* Boss approval push alerts (Dec 14, 2026 — Bismark: "I want
 * everything to be alerted"): pending clock-outs/expenses had no
 * alert. The endpoint texts his mobile on each submission; this
 * is the push-banner leg via the existing alertBoss path (the
 * sendPush function only accepts the admin's ID token, so a
 * signed-in Tower session must make the call). New pending rows
 * banner once per device (localStorage dedupe by submission id);
 * the first-ever run only seeds, so old rows never banner. A
 * 60s poll catches submissions while the Tower sits open; it
 * updates counts only, never re-renders the tables, so in-progress
 * amount/hours edits and armed Approve buttons are untouched. */
let approvalAlertTimer_ = null;
function noteApprovalAlerts_(kind, rows, idFn, titleFn, bodyFn){
  try {
    const raw = localStorage.getItem("tesApprovalAlertsSeen");
    const first = raw === null;
    const set = new Set(first ? [] : (JSON.parse(raw) || []));
    (rows || []).forEach(r => {
      const id = kind + ":" + idFn(r);
      if (!set.has(id)) {
        set.add(id);
        if (!first && window.TessaMsg && TessaMsg.alertBoss)
          TessaMsg.alertBoss(titleFn(r), bodyFn(r)).catch(() => {});
      }
    });
    localStorage.setItem("tesApprovalAlertsSeen", JSON.stringify([...set].slice(-500)));
  } catch (e) { /* alerts must never break the panel */ }
}
function noteExpenseAlerts_(rows){
  noteApprovalAlerts_("expense", rows,
    r => r.row + "_" + (r.shiftId || "") + "_" + (r.timestamp || ""),
    r => "🧾 Expense to approve — " + ((r.first || "") + " " + (r.last || "")).trim(),
    r => "$" + (Number(r.amount) || 0).toFixed(2) + (r.reason ? " " + r.reason : "") +
         (r.event ? ", " + r.event : "") + ". Approve in the Tower.");
}
function noteClockAlerts_(rows){
  noteApprovalAlerts_("clock", rows,
    r => r.row + "_" + (r.shiftId || "") + "_" + (r.clockOut || ""),
    r => "🕐 Clock-out to approve — " + ((r.first || "") + " " + (r.last || "")).trim(),
    r => (Number(r.hours) || 0) + " hrs" + (r.event ? ", " + r.event : "") +
         ". Approve in the Tower.");
}
async function pollApprovalAlerts_(){
  try {
    const [exps, clks] = await Promise.all([
      TowerSync.loadPendingExpenses(), TowerSync.loadPendingClocks()]);
    noteExpenseAlerts_(exps); noteClockAlerts_(clks);
    const ec = document.getElementById("expCount");
    if (ec) ec.textContent = exps.length ? "(" + exps.length + " waiting)" : "";
    const cc = document.getElementById("clkCount");
    if (cc) cc.textContent = clks.length ? "(" + clks.length + " waiting)" : "";
  } catch (e) { /* next poll retries */ }
}
function startApprovalAlertPoll_(){
  if (approvalAlertTimer_) return;
  approvalAlertTimer_ = setInterval(pollApprovalAlerts_, 60000);
}
async function loadExpenses(){
  const body = document.getElementById("expBody");
  try {
    const rows = await TowerSync.loadPendingExpenses();
    noteExpenseAlerts_(rows);
    document.getElementById("expCount").textContent = rows.length ? "(" + rows.length + " waiting)" : "";
    setMiniInfo_("p-expenses", rows.length ? "<strong>" + rows.length + "</strong> waiting · <strong>" + money(rows.reduce((a, r) => a + (Number(r.amount) || 0), 0)) + "</strong> to approve" : "Nothing waiting");
    body.innerHTML = rows.length ? rows.map(r =>
      `<tr><td><strong>${r.first} ${r.last}</strong></td><td>${fmtClockDate(r)}</td><td>${r.event}</td>` +
      `<td><input type="number" class="exp-amt" data-row="${r.row}" value="${Number(r.amount) || 0}" step="0.01" min="0" style="width:104px" title="You can correct the amount before approving"></td><td><input type="text" class="exp-reason" data-row="${r.row}" value="${esc(r.reason || "")}" style="width:150px" title="You can correct the reason before approving"></td><td>${r.note || ""}</td>` +
      `<td>${r.receipt ? '<a href="' + r.receipt + '" target="_blank" rel="noopener" style="color:var(--gold)">View</a>' : "—"}</td>` +
      `<td style="white-space:nowrap"><button class="small exp-approve" data-row="${r.row}">Approve</button> ` +
      `<button class="small ghost exp-reject" data-row="${r.row}">Reject</button></td></tr>`).join("")
      : '<tr><td colspan="8" style="color:#b8b8b8">Nothing waiting — all caught up.</td></tr>';
  } catch(e) {
    body.innerHTML = '<tr><td colspan="8">Could not load expenses: ' + e.message + '</td></tr>';
  }
}
document.getElementById("expBody").addEventListener("click", async ev => {
  const btn = ev.target.closest(".exp-approve, .exp-reject");
  if (!btn) return;
  const approve = btn.classList.contains("exp-approve");
  if (!btn.dataset.armed) {
    btn.dataset.armed = "1";
    const orig = btn.textContent;
    btn.textContent = approve ? "Tap again to approve" : "Tap again to reject";
    setTimeout(() => { if (btn.isConnected) { delete btn.dataset.armed; btn.textContent = orig; } }, 6000);
    return;
  }
  btn.disabled = true; btn.textContent = approve ? "Approving…" : "Rejecting…";
  try {
    let edits;
    if (approve) {
      const tr = btn.closest("tr");
      const amtEl = tr && tr.querySelector(".exp-amt");
      const rsnEl = tr && tr.querySelector(".exp-reason");
      edits = { amount: amtEl ? Number(amtEl.value) : undefined, reason: rsnEl ? rsnEl.value : undefined };
    }
    const res = await TowerSync.reviewExpense(Number(btn.dataset.row), approve, edits);
    document.getElementById("expMsg").textContent = approve
      ? "✓ Approved" + (res.edited ? " at your final price " + money(res.finalAmount) : "") + " — posted to the shift's expenses (now " + money(res.expensesNow) + "). Totals updated."
      : "✓ Rejected — nothing was posted.";
    document.getElementById("expMsg").style.color = "#7fc97f";
    loadExpenses();
    if (approve) { dataLoaded = false; loadData(); }
  } catch(e) {
    document.getElementById("expMsg").textContent = "Could not " + (approve ? "approve" : "reject") + ": " + e.message;
    document.getElementById("expMsg").style.color = "#e06c5c";
    btn.disabled = false; delete btn.dataset.armed; btn.textContent = approve ? "Approve" : "Reject";
  }
});


/* ---------- Onboarding packets: approval-first documents ----------
 * One button onboards a NEW staffer (v0.51.0): name + email in, and
 * the endpoint's onboardStaff action does the rest in one step —
 * the Staff Logins row, the portal account + temp password, and ONE
 * welcome email carrying the portal link, their sign-in, and the 4
 * packet forms (the packet is fixed: W-9, Direct Deposit Form,
 * Liability Waiver, Code of Conduct). People already onboarded get
 * no second packet. The staffer returns each item by REPLYING to
 * that email with it attached (V23 — no portal uploads). The
 * endpoint's intake files replies into the Drive _Pending folder;
 * documents wait there until approved here — approval files them
 * under TESSA FILES > Onboarding > <their city> automatically,
 * and rejection DELETES the file from Drive (endpoint
 * reviewDocument, V28). */
let docLoaded = false;

/* The 11 document types, mirroring DOC_TYPES in Code.gs — the
 * approval queue's per-row select is built from this list. */
const DOC_TYPE_OPTIONS = ["W-9", "Direct Deposit Form", "Liability Waiver", "Code of Conduct", "Tour Guide License", "Photo ID", "Guide License", "Certification", "Insurance", "Signed Agreement", "Other"];

function docTypeSelect_(d){
  const opts = DOC_TYPE_OPTIONS.indexOf(d.docType) >= 0 ? DOC_TYPE_OPTIONS : [d.docType].concat(DOC_TYPE_OPTIONS);
  const confirm = String(d.note || "").indexOf("type to confirm") >= 0;
  return `<select class="doc-type-sel" data-row="${d.row}" title="Document type — confirm before approving"` +
    (confirm ? ' style="border:2px solid var(--gold)"' : "") + ">" +
    opts.map(t => `<option value="${esc(t)}"${t === d.docType ? " selected" : ""}>${esc(t)}</option>`).join("") + "</select>";
}


/* Dec 15 2026 (Bismark): all document dates one format MM/DD/YYYY,
 * chronological oldest first (same date: alphabetical by type).
 * Endpoint rows arrive mixed (02/01/2026 vs 2025-12-10) — normalize
 * at render so cached pages/endpoints can't show mixed formats. */
function docDateKeyT_(v){
  const s=String(v||"").trim(); let m=s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if(m) return (+m[1])*10000+(+m[2])*100+(+m[3]);
  m=s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if(m) return (+m[3])*10000+(+m[1])*100+(+m[2]);
  const d=new Date(s); return isNaN(d)?0:d.getFullYear()*10000+(d.getMonth()+1)*100+d.getDate();
}
function docDateFmtT_(v){
  const k=docDateKeyT_(v); if(!k) return String(v||"");
  const p=n=>String(n).padStart(2,"0");
  return p(Math.floor(k/100)%100)+"/"+p(k%100)+"/"+Math.floor(k/10000);
}
function sortDocsChronoT_(rows){
  return (rows||[]).slice().sort((a,b)=>docDateKeyT_(a.timestamp)-docDateKeyT_(b.timestamp)||String(a.docType||"").localeCompare(String(b.docType||"")));
}
function pktChip_(status){
  const colors = { Approved: "#7fc97f", Pending: "#f7d57b", Rejected: "#e06c5c", Requested: "#b8b8b8" };
  const c = colors[status] || "#b8b8b8";
  return `<span style="border:1px solid ${c};color:${c};border-radius:999px;padding:1px 8px;font-size:.78rem;white-space:nowrap">${esc(status)}</span>`;
}

async function loadPackets(){
  const listEl = document.getElementById("pktList");
  if (!listEl) return;
  try {
    const [packets, docs] = await Promise.all([TowerSync.loadPackets(), TowerSync.loadStaffDocuments()]);
    listEl.innerHTML = packets.length ? packets.map(p =>
      `<div style="border:1px solid #333;border-radius:10px;padding:10px;margin-bottom:8px">
        <strong>${esc(p.first)} ${esc(p.last)}</strong> <span style="color:#b8b8b8">${esc(p.email)}</span>
        <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:6px">${p.items.map(it => `<span>${esc(it.item)} ${pktChip_(it.status)}</span>`).join("")}</div>
      </div>`).join("")
      : '<p style="color:#b8b8b8">No packets in flight. Send the first one above.</p>';
    const pending = sortDocsChronoT_(docs.filter(d => d.status === "Pending"));
    const doneAll = docs.filter(d => d.status !== "Pending");
    // Bismark (Dec 7 2026): Approved documents shows only the 5 most
    // recent — older ones fall off the list. Records stay in the Staff
    // Documents log and in each staffer's own portal view.
    const done = sortDocsChronoT_(doneAll.slice().sort((x, y) => docDateKeyT_(y.timestamp) - docDateKeyT_(x.timestamp) || (y.row || 0) - (x.row || 0)).slice(0, 5));
    document.getElementById("docCount").textContent = pending.length ? "(" + pending.length + " waiting approval)" : "";
    const pktStatus = pending.length ? "<strong>" + pending.length + "</strong> document" + (pending.length === 1 ? "" : "s") + " waiting for your approval" : (packets.length ? packets.length + " packet" + (packets.length === 1 ? "" : "s") + " in flight · no documents waiting" : "No packets in flight");
    setMiniInfo_("p-documents", pktStatus + '<div class="mini-pkt"><div class="mi-row"><input id="pktMiniName" type="text" placeholder="Full name" autocomplete="off"><input id="pktMiniEmail" type="email" placeholder="Email" autocomplete="off"></div><div class="mi-row"><select id="pktMiniZone"><option value="">City — pick one</option><option>NYC</option><option>Boston</option><option>LA</option><option>SF</option><option>DC</option><option>Philadelphia</option><option>Orlando</option><option>Miami</option><option>Hartford</option><option>Port Canaveral</option></select><label style="flex:none;display:flex;gap:5px;align-items:center;color:#b8b8b8;font-size:.85rem"><input type="checkbox" id="pktMiniCore" style="width:auto"> Core staff</label></div><div class="mi-row"><button type="button" id="pktMiniSend">Send packet</button><span class="mini-pkt-status" style="flex:1"></span></div></div>');
    document.getElementById("docQueue").innerHTML = pending.length ? pending.map(d =>
      `<div class="controls" style="align-items:center">
        <span><strong>${esc(d.first)} ${esc(d.last)}</strong> — ${esc(d.docType)} <span style="color:#b8b8b8">${docDateFmtT_(d.timestamp)}</span>${d.note ? ' <span style="color:#b8b8b8">' + esc(d.note) + "</span>" : ""}</span>
        ${d.url ? '<a href="' + esc(d.url) + '" target="_blank" rel="noopener" style="color:var(--gold)">View</a>' : ""}
        ${docTypeSelect_(d)}
        <button class="small doc-review" type="button" data-row="${d.row}" data-decision="approve">Approve</button>
        <button class="small ghost doc-review" type="button" data-row="${d.row}" data-decision="reject">Reject</button>
      </div>`).join("")
      : '<p style="color:#b8b8b8">Nothing waiting — documents staff send will appear here for approval.</p>';
    document.getElementById("docList").innerHTML = done.length
      ? `<div style="overflow-x:auto"><table><thead><tr><th>Staff</th><th>Document</th><th>Uploaded</th><th>Status</th><th>File</th></tr></thead><tbody>` +
        done.map(d => `<tr><td><strong>${esc(d.first)} ${esc(d.last)}</strong></td><td>${esc(d.docType)}</td><td>${docDateFmtT_(d.timestamp)}</td><td>${esc(d.status || "Approved")}</td>` +
          `<td>${d.url ? '<a href="' + esc(d.url) + '" target="_blank" rel="noopener" style="color:var(--gold)">View</a>' : "—"}</td></tr>`).join("") +
        `</tbody></table></div>`
      : '<p style="color:#b8b8b8">No approved documents yet.</p>';
    // Staff Invoices panel (Dec 7 2026): invoices live in their OWN
    // section, not inside Onboarding Packets — newest 5, from the
    // same documents feed.
    const invDocs = sortDocsChronoT_(docs.filter(d => d.docType === "Invoice" && d.status !== "Pending")
      .slice().sort((x, y) => docDateKeyT_(y.timestamp) - docDateKeyT_(x.timestamp) || (y.row || 0) - (x.row || 0)).slice(0, 5));
    const invListEl = document.getElementById("invList");
    if (invListEl) invListEl.innerHTML = invDocs.length
      ? `<div style="overflow-x:auto"><table><thead><tr><th>Staff</th><th>Uploaded</th><th>File</th></tr></thead><tbody>` +
        invDocs.map(d => `<tr><td><strong>${esc(d.first)} ${esc(d.last)}</strong></td><td>${docDateFmtT_(d.timestamp)}</td>` +
          `<td>${d.url ? '<a href="' + esc(d.url) + '" target="_blank" rel="noopener" style="color:var(--gold)">View</a>' : "—"}</td></tr>`).join("") +
        `</tbody></table></div>`
      : '<p style="color:#b8b8b8">No invoices on file yet.</p>';
    const invCountEl = document.getElementById("invCount");
    if (invCountEl) invCountEl.textContent = invDocs.length ? "(" + invDocs.length + " recent)" : "";
    setMiniInfo_("p-staffinv", invDocs.length ? invDocs.length + " recent invoice" + (invDocs.length === 1 ? "" : "s") + " on file" : "No invoices on file yet");
  } catch(e) {
    listEl.innerHTML = '<p>Could not load packets: ' + esc(e.message) + '</p>';
  }
}

const pktSendBtn = document.getElementById("pktSend");
if (pktSendBtn) pktSendBtn.addEventListener("click", async () => {
  const msg = document.getElementById("pktMsg");
  const name = document.getElementById("pktNewName").value.trim();
  const email = document.getElementById("pktNewEmail").value.trim();
  const parts = name.split(/\s+/).filter(Boolean);
  const first = parts[0] || "";
  const last = parts.slice(1).join(" ");
  if (!name || !email) { msg.textContent = "Enter the new staffer's full name and email."; msg.style.color = "var(--red)"; return; }
  pktSendBtn.disabled = true; msg.textContent = "Onboarding…"; msg.style.color = "#b8b8b8";
  try {
    // ONE endpoint action does everything (v0.51.0): Staff Logins
    // row, portal account + temp password, and the welcome email
    // with the portal link, the sign-in, and the 4 forms attached.
    // v0.54.0: work location (Zone) + Core flag ride along from
    // the start — no second trip to the sheet to set them.
    const zone = document.getElementById("pktZone").value;
    const core = document.getElementById("pktCore").checked;
    await TowerSync.onboardStaff({ email, last, first, zone, core });
    // v0.57.0 (Bismark, T6): a new staffer's portal inbox must not be
    // empty — the packet email exists, and now a welcome message
    // waits in Messages too. Inbox-only (skipEmailLeg): the packet
    // email already covered email. Best-effort — onboarding has
    // succeeded by this point, so a messaging hiccup never fails
    // this panel.
    if (window.TessaMsg) {
      try {
        await TessaMsg.send({ recipients: [{ email, name }], kind: "welcome", audienceLabel: name,
          title: "Welcome to Travel Event Staffing",
          body: "Hi " + first + " — you're officially on the roster.\n\nEverything runs through this portal: your shifts, what you're owed, and messages from the office. Job offers land right here in Messages — when one comes in, tap Accept or Decline so we know right away.\n\nFirst step: your onboarding packet is waiting in your email. Sign in with the temporary password from that email, set your own password, then reply to the email with your completed forms attached.\n\nTurn on notifications at the top of this page so you never miss an offer." },
          { skipEmailLeg: true });
      } catch (e3) { console.warn("welcome inbox", e3); }
    }
  } catch(e) {
    // The endpoint answers {ok:false, error:...} for the two
    // non-success outcomes; _post surfaces them as thrown errors.
    const detail = String(e.message || "").replace(/^Sync endpoint: /, "");
    if (detail.indexOf("already-onboarded") >= 0) {
      msg.textContent = "Already onboarded — no packet sent.";
      msg.style.color = "#b8b8b8";
    } else if (detail.indexOf("account-exists") >= 0) {
      // v0.52.1: a login already exists for this email with a
      // different password — the endpoint sent nothing.
      msg.textContent = "That email already has a login with a different password — the packet was NOT sent. Use a different email, or ask Muse to clear the old login first.";
      msg.style.color = "var(--red)";
    } else {
      msg.textContent = "Could not onboard: " + detail;
      msg.style.color = "var(--red)";
    }
    pktSendBtn.disabled = false;
    return;
  }
  msg.textContent = `Onboarded ${name} — login created, welcome email sent with portal link, sign-in, and the 4 forms.`;
  msg.style.color = "#7fc97f";
  document.getElementById("pktNewName").value = ""; document.getElementById("pktNewEmail").value = "";
  document.getElementById("pktZone").value = ""; document.getElementById("pktCore").checked = false;
  loadPackets();
  pktSendBtn.disabled = false;
});

/* Mini-card quick actions (Bismark, Dec 3): the Onboarding box sends a
 * packet right from the card — name + email + Send, no pop-up — by
 * filling the real form and pressing its button, so every step (login,
 * welcome email, inbox welcome) is the exact same code path. The
 * Weather box's city picker drives the real city select, and its
 * "See 4 days" button opens the full panel. */
/* Clicking a date field opens the month calendar picker (Bismark,
 * Dec 3) — not just the little icon at the edge. Applies to every
 * date input on the page: shift date, paid date, due dates, day pick. */
document.addEventListener("click", e => {
  const inp = e.target.closest && e.target.closest('input[type="date"]');
  if (inp && inp.showPicker) { try { inp.showPicker(); } catch (err) {} }
});
/* Client search/type bar (Bismark, Dec 3): clicking a Client field
 * drops the full client list; typing filters it; tapping a name fills
 * the field. Replaces the native datalist, which never showed him the
 * list. One shared dropdown, positioned under the active field. */
let clientListCache_ = null;
async function clientList_(){
  if (clientListCache_) return clientListCache_;
  let fromList = [];
  try { fromList = await TowerSync.getClients(); } catch (e) {}
  const fromShifts = (typeof SHIFTS !== "undefined" ? SHIFTS : []).map(s => s.client).filter(Boolean);
  clientListCache_ = activeClients_([...fromList, ...fromShifts]);
  return clientListCache_;
}
/* The bubble must open INSTANTLY with a useful list, even before the
 * endpoint answers (Apps Script cold calls take seconds): seed names
 * + clients already on loaded shifts + the cached endpoint list. */
const CLIENT_SEED_ = ["Akorn", "Aerom\u00e9xico", "Big Wave Events", "Bschool Travel", "FIDE", "Incentiva, Inc.", "On Location", "Samsung", "UFC", "Ultimate Transportation", "Zuffa Boxing"];
function clientListSync_(){
  const fromShifts = (typeof SHIFTS !== "undefined" ? SHIFTS : []).map(s => s.client).filter(Boolean);
  return activeClients_([...(clientListCache_ || []), ...fromShifts, ...CLIENT_SEED_]);
}
let cpEl_ = null, cpInput_ = null;
function closeClientPick_(){ if (cpEl_) { cpEl_.remove(); cpEl_ = null; cpInput_ = null; } }
function positionClientPick_(input){
  if (!cpEl_) return;
  const r = input.getBoundingClientRect();
  cpEl_.style.left = r.left + "px"; cpEl_.style.top = (r.bottom + 4) + "px"; cpEl_.style.width = r.width + "px";
}
function renderClientPick_(input, names){
  if (!cpEl_) return;
  const q = input.value.trim().toLowerCase();
  const hits = names.filter(n => !q || n.toLowerCase().indexOf(q) >= 0).slice(0, 12);
  cpEl_.innerHTML = hits.length ? hits.map(n => `<button type="button" class="cp-item">${esc(n)}</button>`).join("") : '<div class="cp-none">No match — what you typed will be used as-is</div>';
  cpEl_.querySelectorAll(".cp-item").forEach(b => b.addEventListener("mousedown", ev => { ev.preventDefault(); input.value = b.textContent; closeClientPick_(); input.dispatchEvent(new Event("change", { bubbles: true })); }));
}
function openClientPick_(input){
  if (cpInput_ !== input || !cpEl_) { closeClientPick_(); cpInput_ = input; cpEl_ = document.createElement("div"); cpEl_.className = "client-pick"; document.body.appendChild(cpEl_); }
  renderClientPick_(input, clientListSync_()); positionClientPick_(input);
  if (!clientListCache_) clientList_().then(() => { if (cpEl_ && cpInput_ === input) { renderClientPick_(input, clientListSync_()); positionClientPick_(input); } }).catch(() => {});
}
function wireClientPick_(input){
  if (!input || input.dataset.cpWired) return;
  input.dataset.cpWired = "1";
  input.removeAttribute("list"); input.setAttribute("autocomplete", "off");
  input.addEventListener("focus", () => openClientPick_(input));
  input.addEventListener("click", () => openClientPick_(input));
  input.addEventListener("input", () => openClientPick_(input));
  input.addEventListener("blur", () => setTimeout(() => { if (cpInput_ === input) closeClientPick_(); }, 150));
}
document.addEventListener("click", e => { if (cpEl_ && cpInput_ && e.target !== cpInput_ && !cpEl_.contains(e.target)) closeClientPick_(); });
window.addEventListener("resize", closeClientPick_);
document.addEventListener("scroll", e => { if (cpEl_ && !(e.target && e.target.closest && e.target.closest(".client-pick"))) closeClientPick_(); }, true);
document.querySelectorAll('#shiftForm input[name="client"], #venForm input[name="client"]').forEach(wireClientPick_);
document.addEventListener("click", e => {
  const openBtn = e.target.closest && e.target.closest(".mini-open");
  if (openBtn) { const p = document.getElementById(openBtn.dataset.panel); if (p) openPanelModal(p); return; }
  if (e.target.closest && e.target.closest("#pktMiniSend")) {
    const nameEl = document.getElementById("pktMiniName"), emailEl = document.getElementById("pktMiniEmail");
    const status = document.querySelector(".mini-pkt-status");
    const name = nameEl ? nameEl.value.trim() : "", email = emailEl ? emailEl.value.trim() : "";
    if (!name || !email) { if (status) { status.textContent = "Type the name and email first."; status.style.color = "var(--red)"; } return; }
    document.getElementById("pktNewName").value = name;
    document.getElementById("pktNewEmail").value = email;
    const mz = document.getElementById("pktMiniZone"), mc = document.getElementById("pktMiniCore");
    if (mz) document.getElementById("pktZone").value = mz.value;
    if (mc) document.getElementById("pktCore").checked = mc.checked;
    if (status) { status.textContent = "Sending…"; status.style.color = "#b8b8b8"; }
    document.getElementById("pktSend").click();
    let n = 0;
    const iv = setInterval(() => {
      const src = document.getElementById("pktMsg"), dst = document.querySelector(".mini-pkt-status");
      if (src && dst && src.textContent && src.textContent !== "Onboarding…") {
        dst.textContent = src.textContent; dst.style.color = src.style.color || "#b8b8b8";
        if (src.textContent.indexOf("Onboarded") === 0) { const a = document.getElementById("pktMiniName"), b = document.getElementById("pktMiniEmail"); if (a) a.value = ""; if (b) b.value = ""; }
      }
      if (++n > 24) clearInterval(iv);
    }, 500);
  }
  if (e.target.closest && e.target.closest("#venMiniAdd")) {
    const nameEl = document.getElementById("venMiniName"), amtEl = document.getElementById("venMiniAmt"), evEl = document.getElementById("venMiniEvent");
    const status = document.querySelector(".mini-ven-status");
    const name = nameEl ? nameEl.value.trim() : "", amt = amtEl ? amtEl.value : "";
    if (!name || !(Number(amt) > 0)) { if (status) { status.textContent = "Type the vendor and the amount first."; status.style.color = "var(--red)"; } return; }
    const f = document.getElementById("venForm");
    const clEl = document.getElementById("venMiniClient");
    venSetEdit_(0);
    f.vendor.value = name; f.amount.value = amt; f.event.value = evEl ? evEl.value.trim() : ""; f.client.value = clEl ? clEl.value.trim() : ""; f.dueDate.value = ""; f.note.value = "";
    if (status) { status.textContent = "Saving…"; status.style.color = "#b8b8b8"; }
    f.requestSubmit();
    let n = 0;
    const iv = setInterval(() => {
      const src = document.getElementById("venMsg"), dst = document.querySelector(".mini-ven-status");
      if (src && dst && src.textContent && src.textContent !== "Saving…") {
        dst.textContent = src.textContent; dst.style.color = src.style.color || "#b8b8b8";
        if (src.textContent.indexOf("✓ Saved") === 0) { ["venMiniName", "venMiniAmt", "venMiniEvent", "venMiniClient"].forEach(id => { const el = document.getElementById(id); if (el) el.value = ""; }); }
      }
      if (++n > 24) clearInterval(iv);
    }, 500);
  }
});
document.addEventListener("change", e => {
  if (e.target && e.target.id === "wxCityMini") {
    const main = document.getElementById("wxCity");
    if (main) { main.value = e.target.value; loadWeather(); }
  }
});

/* Name pickers (Dec 7 2026 — Bismark's standing rule): EVERY name
 * window in the Tower is a type-search picker. Type part of a name,
 * tap the match — never free-type an exact name and hope. Mirrors the
 * Job Offers person picker. Free text still works where a genuinely
 * new name is allowed (packets, vendors). */
function namePick_(input, getRows, onPick) {
  if (!input || input.dataset.npWired) return;
  input.dataset.npWired = "1";
  const wrap = input.closest("label") || input.parentElement;
  if (!wrap) return;
  if (getComputedStyle(wrap).position === "static") wrap.style.position = "relative";
  const drop = document.createElement("div");
  drop.style.cssText = "display:none;position:absolute;left:0;right:0;top:100%;z-index:40;max-height:240px;overflow-y:auto;background:var(--card);border:1px solid var(--gold-deep);border-radius:10px;margin-top:4px;box-shadow:0 10px 30px rgba(0,0,0,.55)";
  wrap.appendChild(drop);
  const render = () => {
    const q = input.value.trim().toLowerCase();
    let rows = [];
    try { rows = getRows().filter(r => !q || r.label.toLowerCase().indexOf(q) >= 0).slice(0, 30); } catch (e) {}
    if (!rows.length) { drop.style.display = "none"; return; }
    drop._rows = rows;
    drop.innerHTML = rows.map((r, i) => '<div data-np="' + i + '" style="padding:10px 12px;cursor:pointer;border-bottom:1px solid var(--line)">' + esc(r.label) + (r.sub ? ' <span style="color:#b8b8b8;font-size:.85em">· ' + esc(r.sub) + "</span>" : "") + "</div>").join("");
    drop.style.display = "";
  };
  input.addEventListener("focus", render);
  input.addEventListener("input", render);
  input.addEventListener("blur", () => setTimeout(() => { drop.style.display = "none"; }, 150));
  drop.addEventListener("mousedown", e => {
    const el = e.target.closest ? e.target.closest("[data-np]") : null;
    if (!el) return;
    e.preventDefault();
    const row = (drop._rows || [])[+el.dataset.np];
    if (row) onPick(row);
    drop.style.display = "none";
  });
}
function staffPickRows_() {
  return staffPairs()
    .map(p => ({ label: p.first + " " + p.last, last: p.last, first: p.first }))
    .sort((a, b) => (a.last + "|" + a.first).localeCompare(b.last + "|" + b.first));
}
function vendorPickRows_() {
  const seen = {};
  (typeof venRows_ !== "undefined" ? venRows_ : []).forEach(r => { if (r.vendor) seen[r.vendor] = 1; });
  return Object.keys(seen).sort().map(v => ({ label: v }));
}
function wireNamePicks_() {
  const inv = document.getElementById("invName");
  if (inv) {
    inv.addEventListener("input", () => { delete inv.dataset.last; delete inv.dataset.first; });
    namePick_(inv, staffPickRows_, row => { inv.value = row.label; inv.dataset.last = row.last; inv.dataset.first = row.first; });
  }
  const sf = document.getElementById("shiftForm");
  if (sf) {
    const lEl = sf.querySelector('[name="last"]'), fEl = sf.querySelector('[name="first"]');
    const fill = row => { if (lEl) lEl.value = row.last; if (fEl) fEl.value = row.first; };
    if (lEl) namePick_(lEl, staffPickRows_, fill);
    if (fEl) namePick_(fEl, staffPickRows_, fill);
  }
  const pkt = document.getElementById("pktNewName");
  if (pkt) namePick_(pkt, staffPickRows_, row => { pkt.value = row.label; });
  const vf = document.getElementById("venForm");
  if (vf) { const vEl = vf.querySelector('[name="vendor"]'); if (vEl) namePick_(vEl, vendorPickRows_, row => { vEl.value = row.label; }); }
}
wireNamePicks_();
/* Mini forms are re-rendered on every load — wire their name windows
 * by delegation whenever one receives focus. */
document.addEventListener("focusin", e => {
  if (!e.target || !e.target.id) return;
  if (e.target.id === "pktMiniName") namePick_(e.target, staffPickRows_, row => { e.target.value = row.label; });
  if (e.target.id === "venMiniName") namePick_(e.target, vendorPickRows_, row => { e.target.value = row.label; });
});

/* Staff invoice upload (Dec 7 2026): Bismark adds a staffer's invoice
 * from the Tower; the endpoint files it under TESSA FILES > Invoices
 * with the expense-receipt folder rule and logs it as an Approved
 * Invoice, so the Xero mark-paid sync attaches it to the bill. */
const invBtn = document.getElementById("invUpload");
if (invBtn) invBtn.addEventListener("click", async () => {
  const nameEl = document.getElementById("invName");
  let last = ((nameEl && nameEl.dataset.last) || "").trim();
  let first = ((nameEl && nameEl.dataset.first) || "").trim();
  if (!last && !first && nameEl) {
    const typed = (nameEl.value || "").trim();
    if (typed.indexOf(",") >= 0) { const pp = typed.split(","); last = (pp[0] || "").trim(); first = (pp.slice(1).join(" ") || "").trim(); }
    else { const sp = typed.lastIndexOf(" "); if (sp > 0) { first = typed.slice(0, sp).trim(); last = typed.slice(sp + 1).trim(); } else last = typed; }
  }
  const date = document.getElementById("invDate").value || "";
  const fileEl = document.getElementById("invFile");
  const f = fileEl && fileEl.files ? fileEl.files[0] : null;
  const msg = document.getElementById("invMsg");
  const missing = [(!last && !first) && "staff name", !date && "shift date", !f && "the file"].filter(Boolean);
  if (missing.length) { msg.textContent = "Not uploaded — still needed: " + missing.join(", ") + "."; msg.style.color = "#e88"; return; }
  invBtn.disabled = true; msg.textContent = "Uploading…"; msg.style.color = "#b8b8b8";
  try {
    const dataUrl = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(f); });
    const b64 = String(dataUrl).split(",")[1] || "";
    const out = await TowerSync._post({ action: "addInvoice", last, first, date, fileName: f.name, fileMime: f.type || "application/octet-stream", fileData: b64 });
    if (out && out.ok) {
      msg.textContent = "✓ Filed — " + out.fileName; msg.style.color = "#9d9";
      fileEl.value = "";
      if (nameEl) { nameEl.value = ""; delete nameEl.dataset.last; delete nameEl.dataset.first; }
      if (typeof loadPackets === "function") loadPackets();
    } else {
      msg.textContent = "Upload failed — " + ((out && (out.detail || out.error)) || "unknown error"); msg.style.color = "#e88";
    }
  } catch (e) { msg.textContent = "Upload failed — " + e.message; msg.style.color = "#e88"; }
  invBtn.disabled = false;
});
const docQueueEl = document.getElementById("docQueue");
if (docQueueEl) docQueueEl.addEventListener("click", async ev => {
  const btn = ev.target.closest(".doc-review");
  if (!btn) return;
  if (!btn.dataset.armed) { btn.dataset.armed = "1"; btn.textContent = "Tap again to confirm"; return; }
  btn.disabled = true; btn.textContent = "Saving…";
  // On approve, the row's confirmed doc type goes with the call so
  // the endpoint writes it to the log (email-reply filings can
  // arrive as "Other — type to confirm").
  const sel = btn.dataset.decision === "approve"
    ? docQueueEl.querySelector('.doc-type-sel[data-row="' + btn.dataset.row + '"]') : null;
  try { await TowerSync.reviewDocument(Number(btn.dataset.row), btn.dataset.decision, sel ? sel.value : undefined); loadPackets(); }
  catch(e) { btn.disabled = false; delete btn.dataset.armed; btn.textContent = btn.dataset.decision === "approve" ? "Approve" : "Reject"; alert("Could not save: " + e.message); }
});

/* ---------- Money trackers: Vendor Pay + Invoices Due (test run) ---------- */
let venLoaded = false, invLoaded = false;
let venRows_ = [], venEditRow_ = 0;

async function loadVendors(){
  const body = document.getElementById("venBody");
  if (!body) return;
  try {
    const rows = await TowerSync.loadVendorPay();
    const open = rows.filter(r => !r.paidDate);
    const openTotal = open.reduce((a, r) => a + (Number(r.amount) || 0), 0);
    document.getElementById("venCount").textContent = rows.length
      ? "(" + open.length + " unpaid — " + money(openTotal) + " owed)" : "";
    setMiniInfo_("p-vendor", "Balance owed: <strong>" + money(openTotal) + "</strong>" + (open.length ? " · " + open.length + " unpaid" : " · all vendors paid")
      + open.slice(0, 3).map(r => '<div class="mi-line"><strong>' + esc(r.vendor) + "</strong>" + (r.event ? " · " + esc(r.event) : "") + " — " + money(r.amount) + (r.dueDate ? " · due " + esc(r.dueDate) : "") + "</div>").join("")
      + (open.length > 3 ? "<div>+" + (open.length - 3) + " more</div>" : "")
      + '<div class="mini-ven"><div class="mi-row"><input id="venMiniName" type="text" placeholder="Vendor" autocomplete="off"><input id="venMiniAmt" type="number" step="0.01" min="0" placeholder="Amount $"></div><div class="mi-row"><input id="venMiniEvent" type="text" placeholder="Event (optional)" autocomplete="off"><input id="venMiniClient" type="text" list="clientNames" placeholder="Client" autocomplete="off"></div><div class="mi-row"><button type="button" id="venMiniAdd">Add vendor payment</button><span class="mini-ven-status" style="flex:1"></span></div></div>');
    wireClientPick_(document.getElementById("venMiniClient"));
    venRows_ = rows;
    updateOwedCard_();
    writeBossSnapshot_();
    body.innerHTML = rows.length ? rows.map(r =>
      `<tr${r.paidDate ? "" : ' style="background:rgba(247,213,123,.08)"'}><td><strong>${r.vendor}</strong></td><td>${r.event || ""}${r.client ? `<div style="color:#b8b8b8;font-size:.82rem">${esc(r.client)}</div>` : ""}</td>` +
      `<td>${money(r.amount)}</td><td>${r.dueDate || "—"}</td><td>${r.paidDate || "—"}</td><td>${r.note || ""}</td>` +
      `<td style="white-space:nowrap"><button class="ghost ven-edit" data-row="${r.row}">Edit</button>${r.paidDate ? "" : ` <button class="ghost ven-paid" data-row="${r.row}">Mark paid</button> <button class="ghost ven-cancel" data-row="${r.row}" style="color:#e88">Cancel job</button>`}</td></tr>`).join("")
      : '<tr><td colspan="7" style="color:#b8b8b8">No vendor payments tracked yet — add the first one above.</td></tr>';
  } catch(e) {
    body.innerHTML = '<tr><td colspan="7">Could not load vendor pay: ' + e.message + '</td></tr>';
  }
}

/* Vendor Edit + Cancel-job (Bismark, Dec 6 2026 — the RnR Wirz job was
   cancelled and the fee is TBD: he needs to edit the amount himself, and
   a cancel flow that settles at full price or at a typed fee). Edit rides
   the existing saveVendor row-update; the paid date is carried through so
   editing a paid row never wipes it. */
function venSetEdit_(row, r){
  venEditRow_ = row || 0;
  const btn = document.getElementById("venSubmit");
  if (btn) btn.textContent = venEditRow_ ? "Save changes" : "Add Vendor Payment";
  let cx = document.getElementById("venCancelEdit");
  if (venEditRow_ && btn && !cx) {
    cx = document.createElement("button");
    cx.type = "button"; cx.id = "venCancelEdit"; cx.className = "ghost"; cx.textContent = "Cancel edit";
    cx.addEventListener("click", () => { const f = document.getElementById("venForm"); if (f) f.reset(); venSetEdit_(0); const m = document.getElementById("venMsg"); if (m) m.textContent = ""; });
    btn.parentElement.appendChild(cx);
  }
  if (cx) cx.style.display = venEditRow_ ? "" : "none";
  if (venEditRow_ && r) {
    const f = document.getElementById("venForm");
    if (f) { f.vendor.value = r.vendor || ""; f.event.value = r.event || ""; f.client.value = r.client || ""; f.amount.value = (r.amount != null ? r.amount : ""); f.dueDate.value = r.dueDate || ""; f.note.value = r.note || ""; }
    const m = document.getElementById("venMsg");
    if (m) { m.textContent = "Editing " + (r.vendor || "vendor") + " — change what's needed and Save changes."; m.style.color = "#b8b8b8"; }
  }
}

function venCancelDialog_(r){
  const old = document.getElementById("venCancelModal"); if (old) old.remove();
  const wrap = document.createElement("div");
  wrap.id = "venCancelModal";
  wrap.setAttribute("style", "position:fixed;inset:0;background:rgba(0,0,0,.72);z-index:7000;display:flex;align-items:center;justify-content:center;padding:18px 18px calc(90px + env(safe-area-inset-bottom,0px));box-sizing:border-box");
  const amt = money(r.amount);
  wrap.innerHTML = '<div style="background:#161616;border:1px solid #C9A227;border-radius:14px;max-width:420px;width:100%;padding:20px;color:#eee">'
    + '<div style="font-weight:700;font-size:1.05rem;margin-bottom:6px">Cancel this job?</div>'
    + '<div style="color:#b8b8b8;margin-bottom:14px">' + esc(r.vendor) + (r.event ? " · " + esc(r.event) : "") + " — booked at " + amt + ". The job was canceled. How are we settling?</div>"
    + '<button type="button" id="vcFull" style="display:block;width:100%;padding:12px;margin-bottom:12px;background:#C9A227;color:#111;border:none;border-radius:9px;font-weight:700;cursor:pointer">Pay in full — ' + amt + '</button>'
    + '<div style="color:#b8b8b8;margin-bottom:6px">Or the fee they\'ll take:</div>'
    + '<div style="display:flex;gap:8px"><input id="vcAmt" type="number" step="0.01" min="0" placeholder="Their fee $" style="flex:1;padding:10px;border-radius:9px;border:1px solid #444;background:#0d0d0d;color:#eee;font-size:16px"><button type="button" id="vcFee" style="padding:10px 14px;background:#222;color:#eee;border:1px solid #C9A227;border-radius:9px;font-weight:700;cursor:pointer">Settle</button></div>'
    + '<div id="vcMsg" style="min-height:1.2em;margin-top:10px;color:#b8b8b8"></div>'
    + '<button type="button" id="vcBack" class="ghost" style="margin-top:6px">Back — keep the row as-is</button></div>';
  document.body.appendChild(wrap);
  const close = () => wrap.remove();
  wrap.addEventListener("click", e => { if (e.target === wrap) close(); });
  document.getElementById("vcBack").addEventListener("click", close);
  const settle = async (finalAmt, label) => {
    const msg = document.getElementById("vcMsg");
    try {
      msg.textContent = "Saving…"; msg.style.color = "#b8b8b8";
      const note = (r.note ? r.note + " · " : "") + "Job cancelled — " + label;
      await TowerSync.saveVendor({ row: r.row, vendor: r.vendor, event: r.event || "", client: r.client || "", amount: finalAmt, dueDate: r.dueDate || "", paidDate: "", note });
      await TowerSync.markVendorPaid(r.row);
      msg.textContent = "✓ Settled — " + money(finalAmt) + " marked paid."; msg.style.color = "#7fc97f";
      loadVendors();
      setTimeout(close, 1000);
    } catch(e) { msg.textContent = "Could not save: " + e.message; msg.style.color = "var(--red)"; }
  };
  document.getElementById("vcFull").addEventListener("click", () => settle(Number(r.amount) || 0, "paid in full"));
  document.getElementById("vcFee").addEventListener("click", () => {
    const inp = document.getElementById("vcAmt"), msg = document.getElementById("vcMsg");
    const v = Number(inp.value);
    if (inp.value === "" || !(v >= 0)) { msg.textContent = "Type the fee they'll take first."; msg.style.color = "var(--red)"; return; }
    settle(v, "settled at " + money(v) + " (was " + amt + ")");
  });
}

const venFormEl = document.getElementById("venForm");
if (venFormEl) venFormEl.addEventListener("submit", async ev => {
  ev.preventDefault();
  const f = ev.target, msg = document.getElementById("venMsg"), btn = document.getElementById("venSubmit");
  btn.disabled = true; msg.textContent = "Saving…"; msg.style.color = "#b8b8b8";
  try {
    const payload = { vendor: f.vendor.value.trim(), event: f.event.value.trim(), client: f.client.value.trim(),
      amount: f.amount.value, dueDate: f.dueDate.value, note: f.note.value.trim() };
    if (venEditRow_) {
      payload.row = venEditRow_;
      const oldRow = venRows_.find(r => r.row === venEditRow_);
      if (oldRow) payload.paidDate = oldRow.paidDate || "";
    }
    await TowerSync.saveVendor(payload);
    msg.textContent = venEditRow_
      ? "✓ Saved changes — " + f.vendor.value.trim() + " is updated on the Vendor Pay list."
      : "✓ Saved — " + f.vendor.value.trim() + " is on the Vendor Pay list.";
    msg.style.color = "#7fc97f";
    f.reset();
    venSetEdit_(0);
    loadVendors();
  } catch(e) {
    msg.textContent = "Could not save: " + e.message;
    msg.style.color = "var(--red)";
  }
  btn.disabled = false;
});

const venBodyEl = document.getElementById("venBody");
if (venBodyEl) venBodyEl.addEventListener("click", async ev => {
  const ed = ev.target.closest(".ven-edit");
  if (ed) {
    const r = venRows_.find(x => x.row === Number(ed.dataset.row));
    if (r) {
      venSetEdit_(r.row, r);
      const opener = document.getElementById("venOpen");
      if (opener && document.getElementById("venModal")) opener.click();
      else { const f = document.getElementById("venForm"); if (f) f.scrollIntoView({ behavior: "smooth", block: "center" }); }
    }
    return;
  }
  const cx = ev.target.closest(".ven-cancel");
  if (cx) {
    const r = venRows_.find(x => x.row === Number(cx.dataset.row));
    if (r) venCancelDialog_(r);
    return;
  }
  const btn = ev.target.closest(".ven-paid");
  if (!btn) return;
  if (!btn.dataset.armed) { btn.dataset.armed = "1"; btn.textContent = "Tap again to confirm"; return; }
  btn.disabled = true; btn.textContent = "Marking…";
  try { await TowerSync.markVendorPaid(Number(btn.dataset.row)); loadVendors(); }
  catch(e) { btn.disabled = false; delete btn.dataset.armed; btn.textContent = "Mark paid"; alert("Could not mark paid: " + e.message); }
});

async function loadInvoicesDue(){
  const body = document.getElementById("invDueBody");
  if (!body) return;
  try {
    const rows = await TowerSync.loadInvoicesDue();
    // Open = still owed to us. Paid rows stay on the sheet (Status
    // "Paid") and list below with an Undo button (Bismark, Dec 3).
    const open = rows.filter(r => String(r.status).toLowerCase() !== "paid");
    // Undo window (Bismark, Dec 18 2026): only the 2 most recently
    // marked paid stay undoable — marking a third knocks the oldest
    // off this list (it stays Paid in the tracker + Xero). Endpoint
    // stamps undoable=true on exactly those two; an older payload
    // falls back to the newest invoice numbers so cached pages are
    // capped too.
    const paidAll = rows.filter(r => String(r.status).toLowerCase() === "paid");
    const invNum_ = r => parseInt(String(r.invoice).replace(/[^0-9]/g, ""), 10) || 0;
    const paid = paidAll.some(r => typeof r.undoable === "boolean")
      ? paidAll.filter(r => r.undoable)
      : paidAll.slice().sort((a, b) => invNum_(b) - invNum_(a)).slice(0, 2);
    const openTotal = open.reduce((a, r) => a + (Number(r.amount) || 0), 0);
    document.getElementById("invDueCount").textContent = open.length
      ? "(" + open.length + " due)" : "";
    setMiniInfo_("p-invoices", open.length ? "" : "All caught up");
    let html = open.length ? open.map(r =>
      `<tr><td><strong>${esc(r.client)}</strong></td><td>${esc(r.invoice)}</td><td>${money(r.amount)}</td>` +
      `<td><button class="ghost inv-paid" data-row="${r.row}">Mark paid</button></td></tr>`).join("")
      : '<tr><td colspan="4" style="color:#b8b8b8">Nothing pending — all caught up.</td></tr>';
    if (paid.length) {
      html += '<tr><td colspan="4" style="color:#b8b8b8;padding-top:12px">Paid — marked paid in error? Undo puts it back:</td></tr>' +
        paid.map(r =>
          `<tr style="opacity:.65"><td><strong>${esc(r.client)}</strong></td><td>${esc(r.invoice)}</td><td>${money(r.amount)}</td>` +
          `<td><button class="ghost inv-undo" data-row="${r.row}">Undo</button></td></tr>`).join("");
    }
    body.innerHTML = html;
  } catch(e) {
    body.innerHTML = '<tr><td colspan="4">Could not load invoices due: ' + esc(e.message) + '</td></tr>';
  }
}

/* New client invoice (Dec 10 2026, Bismark): starts a draft from his
 * own Sheets template — next INV number stamped, client/event/conf
 * prefilled, dropped loose in the Invoices root. We finish it in
 * Sheets and move it into the year folder; only then does it file. */
const newInvBtn = document.getElementById("newInvBtn");
if (newInvBtn) {
  const form = document.getElementById("newInvForm");
  const msg = document.getElementById("newInvMsg");
  wireClientPick_(document.getElementById("newInvClient"));
  newInvBtn.addEventListener("click", () => {
    form.style.display = form.style.display === "none" ? "" : "none";
    if (form.style.display !== "none") document.getElementById("newInvClient").focus();
  });
  form.addEventListener("submit", async ev => {
    ev.preventDefault();
    const client = document.getElementById("newInvClient").value.trim();
    const eventName = document.getElementById("newInvEvent").value.trim();
    const eventDates = document.getElementById("newInvDates").value.trim();
    const conf = document.getElementById("newInvConf").value.trim();
    if (!client || !eventName) {
      msg.textContent = "We need the client and the event name first.";
      msg.style.color = "var(--red)"; return;
    }
    const btn = document.getElementById("newInvCreate");
    btn.disabled = true; btn.textContent = "Creating…";
    msg.textContent = "";
    try {
      const r = await TowerSync.newClientInvoice({ client, eventName, eventDates, conf });
      msg.innerHTML = "✓ " + esc(r.number) + " draft created — " + esc(r.minimum) +
        '. <a href="' + esc(r.url) + '" target="_blank" rel="noopener">Open in Sheets</a>';
      msg.style.color = "#7fc97f";
      form.reset(); form.style.display = "none";
    } catch (e) {
      msg.textContent = "Could not create the draft: " + e.message;
      msg.style.color = "var(--red)";
    }
    btn.disabled = false; btn.textContent = "Create draft";
  });
}

const invDueBodyEl = document.getElementById("invDueBody");
if (invDueBodyEl) invDueBodyEl.addEventListener("click", async ev => {
  const undoBtn = ev.target.closest(".inv-undo");
  if (undoBtn) {
    undoBtn.disabled = true; undoBtn.textContent = "Putting back…";
    try { await TowerSync.unmarkInvoicePaid(Number(undoBtn.dataset.row)); loadInvoicesDue(); }
    catch(e) { undoBtn.disabled = false; undoBtn.textContent = "Undo"; alert("Could not undo: " + e.message); }
    return;
  }
  const btn = ev.target.closest(".inv-paid");
  if (!btn) return;
  if (!btn.dataset.armed) { btn.dataset.armed = "1"; btn.textContent = "Tap again to confirm"; return; }
  btn.disabled = true; btn.textContent = "Marking…";
  try { await TowerSync.markInvoicePaid(Number(btn.dataset.row)); loadInvoicesDue(); }
  catch(e) { btn.disabled = false; delete btn.dataset.armed; btn.textContent = "Mark paid"; alert("Could not mark paid: " + e.message); }
});

/* ---------- Layout: drag-to-rearrange panels ----------
 * Bismark arranges the Tower himself: Edit layout mode puts a drag
 * strip on every box; dropping saves the order to his account (the
 * Tower Settings tab, via the endpoint) with a localStorage cache so
 * this device applies it instantly on the next open. */
const LAYOUT_KEY = "tesTowerLayout";
let layoutEdit = false, layoutLoaded = false;

/* Panel sizes — Bismark resizes the boxes HIMSELF (Dec 3 2026: "I need
 * to resize on my own"). In Edit layout mode every card grows a PULL
 * TO RESIZE strip along its bottom; pulling sets its width in grid
 * columns (1-4) and its height in rows (1-3). Sizes persist in
 * localStorage AND in the Tower Settings tab via saveLayout, so they
 * follow his account like the panel order does. */
const SIZES_KEY = "tesTowerSizes";
/* BISMARK'S DEFAULT LAYOUT — set by him Dec 3, 2026 ("this to be the
 * default layout forever... if anyone changes and I say go back to
 * default it goes to this"). Captured verbatim from his saved Tower
 * Settings that night. Reset layout restores THIS — never the factory
 * arrangement. Do not edit these constants unless he re-arranges and
 * says to make the new one the default. */
const DEFAULT_LAYOUT_ORDER_ = ["p-stats","p-working","p-weather","p-vendor","p-offers","vaPanel","p-trips","p-shiftform","p-documents","p-staffinv","viewas","p-pickups","p-messages","p-clock","p-chats","p-relays","p-cancels","p-expenses","accounts","p-invoices","p-payroll"];
const DEFAULT_LAYOUT_SIZES_ = {"p-offers":{"w":1,"h":1},"p-shiftform":{"w":1,"h":1},"p-clock":{"w":2,"h":2},"p-weather":{"w":1,"h":2},"p-documents":{"w":1,"h":2},"p-staffinv":{"w":1,"h":2},"p-trips":{"w":2,"h":2},"p-messages":{"w":2,"h":1},"p-invoices":{"w":1,"h":1},"p-pickups":{"w":2,"h":2},"p-vendor":{"w":2,"h":1},"p-expenses":{"w":2,"h":2},"p-cancels":{"w":1,"h":1},"p-chats":{"w":2,"h":1},"p-relays":{"w":2,"h":1}};
const SIZE_W2_ = { "p-weather": 2, "p-shiftform": 2, "p-clock": 2, "p-offers": 2 };
let panelSizes = {};
try { panelSizes = JSON.parse(localStorage.getItem(SIZES_KEY) || "{}") || {}; } catch(e) { panelSizes = {}; }
if (!Object.keys(panelSizes).length) panelSizes = JSON.parse(JSON.stringify(DEFAULT_LAYOUT_SIZES_));
// Free-form positions (Bismark, Dec 7): ONLY boxes he has personally
// dragged get a pinned cell. Nothing is ever seeded or auto-placed, so
// the default flow below is untouched until he moves a box himself.
const POS_KEY = "tesTowerPos";
let panelPos = {};
try { panelPos = JSON.parse(localStorage.getItem(POS_KEY) || "{}") || {}; } catch(e) { panelPos = {}; }
function sizeFor_(id){
  const s = panelSizes[id];
  return {
    w: s && s.w ? Math.max(1, Math.min(4, s.w | 0)) : (SIZE_W2_[id] ? 2 : 1),
    h: s && s.h ? Math.max(1, Math.min(3, s.h | 0)) : 1
  };
}
function applyPanelSizes_(){
  document.querySelectorAll("#pageMain .panel.mini").forEach(panel => {
    const s = sizeFor_(panel.id);
    panel.style.gridColumn = "span " + s.w;
    panel.style.height = (186 + (s.h - 1) * 106) + "px";
  });
  repack_();
}
/* Tetris packing (Bismark, Dec 3): the grid runs on fine 53px row
 * units with dense flow (tower.css). Every unit claims the row span
 * its height needs, so a short box slides into the gap under another
 * short box beside a tall one instead of wasting the whole row band.
 * Mini heights are 186 + (h-1)*106 plus the 18px bottom margin, so
 * span 2h+2 always leaves the same 8px of air. */
function gridCols_(){
  const main = document.getElementById("pageMain");
  if (!main) return 1;
  return (getComputedStyle(main).gridTemplateColumns.split(" ").filter(Boolean).length) || 1;
}
function unitSpanW_(u, cols){
  if (u.id === "p-working" || u.id === "vaPanel" || u.classList.contains("stats")) return cols;
  if (u.classList.contains("panel") && u.classList.contains("mini")) return Math.max(1, Math.min(cols, sizeFor_(u.id).w || 1));
  return 1;
}
function applyPanelPos_(){
  const units = movableUnits_();
  if (window.innerWidth < 1024) { units.forEach(u => { u.style.gridColumnStart = ""; u.style.gridRowStart = ""; }); return; }
  const cols = gridCols_();
  const placed = [];
  units.forEach(u => {
    const p = panelPos[u.id];
    if (!p || !p.c) { u.style.gridColumnStart = ""; u.style.gridRowStart = ""; return; }
    const w = unitSpanW_(u, cols);
    const c = Math.max(1, Math.min(p.c, cols - w + 1));
    let r = Math.max(1, p.r || 1);
    const m = String(u.style.gridRowEnd || "").match(/span\s+(\d+)/);
    const span = m ? parseInt(m[1], 10) : 4;
    let clash = true;
    while (clash) {
      clash = false;
      for (const q of placed) {
        if (c < q.c + q.w && q.c < c + w && r < q.r + q.span && q.r < r + span) { r = q.r + q.span; clash = true; }
      }
    }
    u.style.gridColumnStart = String(c);
    u.style.gridRowStart = String(r);
    placed.push({ c, r, w, span });
  });
}
function repack_(){
  if (window.innerWidth < 1024) { movableUnits_().forEach(u => { u.style.gridColumnStart = ""; u.style.gridRowStart = ""; }); return; }
  movableUnits_().forEach(u => {
    if (u.classList.contains("panel") && u.classList.contains("mini")) {
      const s = sizeFor_(u.id);
      u.style.gridRowEnd = "span " + (2 * (s.h || 1) + 2);
    } else {
      u.style.gridRowEnd = "span " + Math.max(1, Math.ceil((u.offsetHeight + 18) / 53));
    }
  });
  applyPanelPos_();
}
let repackTimer_ = null;
window.addEventListener("resize", () => { clearTimeout(repackTimer_); repackTimer_ = setTimeout(applyPanelSizes_, 150); });
async function savePanelSizes_(){
  if (typeof closePanelModal === "function") closePanelModal();
  try { localStorage.setItem(SIZES_KEY, JSON.stringify(panelSizes)); } catch(e) {}
  try { localStorage.setItem(POS_KEY, JSON.stringify(panelPos)); } catch(e) {}
  try { await TowerSync.saveLayout(currentLayoutOrder_(), panelSizes, panelPos); } catch(e) {}
}
async function saveLayoutAll_(){
  try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(currentLayoutOrder_())); } catch(e) {}
  try { localStorage.setItem(SIZES_KEY, JSON.stringify(panelSizes)); } catch(e) {}
  try { localStorage.setItem(POS_KEY, JSON.stringify(panelPos)); } catch(e) {}
  try { await TowerSync.saveLayout(currentLayoutOrder_(), panelSizes, panelPos); } catch(e) {}
}

function movableUnits_(){
  return Array.from(document.querySelectorAll("#pageMain > .panel, #pageMain > .stats"));
}
function rescuePanels_(){
  const main = document.getElementById("pageMain");
  if (!main) return;
  document.querySelectorAll(".panel").forEach(p => {
    if (p.id === "p-owed") return;
    if (p.parentElement && p.parentElement.id === "panelModalBody") return; // open in the pop-up — leave it
    if (p.parentElement !== main) main.appendChild(p);
  });
}
function applyLayoutOrder_(order){
  if (!order || !order.length) return;
  const main = document.getElementById("pageMain");
  if (!main) return;
  const units = movableUnits_();
  const byId = {};
  units.forEach(u => { if (u.id) byId[u.id] = u; });
  const placed = [];
  order.forEach(id => { if (byId[id]) { placed.push(byId[id]); delete byId[id]; } });
  // Units missing from the saved order (e.g. the boxes freed from the
  // old top-row block on Dec 3) keep their natural spots instead of
  // dropping to the end of the page.
  units.forEach(u => { if (placed.indexOf(u) < 0) placed.splice(Math.min(units.indexOf(u), placed.length), 0, u); });
  placed.forEach(u => main.appendChild(u));
  rescuePanels_();
}
function currentLayoutOrder_(){ return movableUnits_().map(u => u.id).filter(Boolean); }
async function saveLayoutOrder_(){
  if (typeof closePanelModal === "function") closePanelModal();
  const order = currentLayoutOrder_();
  try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(order)); } catch(e) {}
  const msg = document.getElementById("layoutMsg");
  try {
    await TowerSync.saveLayout(order, panelSizes, panelPos);
    if (msg) msg.textContent = "Layout saved — it follows your account on every device.";
  } catch(e) {
    if (msg) msg.textContent = "Saved on this device only (" + e.message + ").";
  }
}
async function syncLayoutFromServer_(){
  try {
    const res = await TowerSync.loadLayout();
    if (res && res.order && res.order.length) {
      applyLayoutOrder_(res.order);
      try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(res.order)); } catch(e) {}
    }
    if (res && res.sizes && typeof res.sizes === "object" && Object.keys(res.sizes).length) {
      panelSizes = res.sizes;
      try { localStorage.setItem(SIZES_KEY, JSON.stringify(panelSizes)); } catch(e) {}
      applyPanelSizes_();
    }
    if (res && typeof res === "object") {
      panelPos = (res.pos && typeof res.pos === "object") ? res.pos : {};
      try {
        if (Object.keys(panelPos).length) localStorage.setItem(POS_KEY, JSON.stringify(panelPos));
        else localStorage.removeItem(POS_KEY);
      } catch(e) {}
      repack_();
    }
  } catch(e) {}
}
function layoutDragStart_(ev){
  if (!layoutEdit) return;
  ev.preventDefault();
  const unit = ev.currentTarget.parentElement;
  const main = document.getElementById("pageMain");
  const startX = ev.clientX, startY = ev.clientY;
  let lastX = startX, lastY = startY;
  const rect = unit.getBoundingClientRect();
  const cs = getComputedStyle(unit);
  // The placeholder holds the box's EXACT footprint (a double-wide box
  // holds two columns) so the rest of the grid never scrambles mid-drag.
  const ph = document.createElement("div");
  ph.className = "layout-placeholder";
  ph.style.height = rect.height + "px";
  ph.style.gridColumn = cs.gridColumn;
  ph.style.gridRowEnd = unit.style.gridRowEnd || cs.gridRowEnd;
  ph.style.margin = "0";
  main.insertBefore(ph, unit);
  unit.classList.add("layout-dragging");
  unit.style.position = "fixed";
  unit.style.top = rect.top + "px";
  unit.style.left = rect.left + "px";
  unit.style.width = rect.width + "px";
  unit.style.height = rect.height + "px";
  unit.style.margin = "0";
  unit.style.zIndex = "70";
  unit.style.pointerEvents = "none";
  // Reading-order targeting: the box lands where you drop it — the
  // first sibling whose center is below the pointer, or in the same
  // row band, the first whose center is right of the pointer.
  function afterSib_(x, y){
    const sibs = Array.from(main.children).filter(el => el !== unit && el !== ph &&
      (el.classList.contains("panel") || el.classList.contains("stats")));
    for (const sib of sibs) {
      const r = sib.getBoundingClientRect();
      const cy = r.top + r.height / 2, cx = r.left + r.width / 2;
      if (y < cy - r.height * 0.25) return sib;
      if (Math.abs(y - cy) <= r.height * 0.75 && x < cx) return sib;
    }
    return null;
  }
  function onMove(e){
    lastX = e.clientX; lastY = e.clientY;
    unit.style.top = (rect.top + (e.clientY - startY)) + "px";
    unit.style.left = (rect.left + (e.clientX - startX)) + "px";
    const target = afterSib_(e.clientX, e.clientY);
    if (target) { if (target !== ph.nextSibling) main.insertBefore(ph, target); }
    else if (ph !== main.lastElementChild) main.appendChild(ph);
  }
  function onUp(){
    document.removeEventListener("pointermove", onMove);
    document.removeEventListener("pointerup", onUp);
    unit.classList.remove("layout-dragging");
    unit.style.position = ""; unit.style.top = ""; unit.style.left = "";
    unit.style.width = ""; unit.style.height = ""; unit.style.margin = ""; unit.style.zIndex = "";
    unit.style.pointerEvents = "";
    ph.remove();
    // Free-form drop: pin the box to the grid cell under the pointer.
    // Every other box keeps flowing exactly as it was.
    if (unit.id && window.innerWidth >= 1024) {
      const mainRect = main.getBoundingClientRect();
      const cols = gridCols_();
      const gap = parseFloat(getComputedStyle(main).columnGap) || 18;
      const colW = (mainRect.width - gap * (cols - 1)) / cols;
      const wU = unitSpanW_(unit, cols);
      let c = Math.floor((lastX - mainRect.left) / (colW + gap)) + 1;
      c = Math.max(1, Math.min(cols - wU + 1, c));
      if (wU >= cols) c = 1;
      const r = Math.max(1, Math.min(300, Math.round((lastY - mainRect.top) / 53) + 1));
      panelPos[unit.id] = { c, r };
    }
    repack_();
    saveLayoutAll_();
  }
  document.addEventListener("pointermove", onMove);
  document.addEventListener("pointerup", onUp);
}
function layoutResizeStart_(ev){
  if (!layoutEdit) return;
  ev.preventDefault();
  ev.stopPropagation();
  const panel = ev.currentTarget.parentElement;
  const main = document.getElementById("pageMain");
  const rect = panel.getBoundingClientRect();
  const cols = (getComputedStyle(main).gridTemplateColumns.split(" ").filter(Boolean).length) || 1;
  const gap = parseFloat(getComputedStyle(main).columnGap) || 18;
  const gridW = main.getBoundingClientRect().width;
  const colW = (gridW - gap * (cols - 1)) / cols;
  const id = panel.id;
  const cur = sizeFor_(id);
  function onMove(e){
    const wUnits = Math.max(1, Math.min(cols, Math.round((e.clientX - rect.left + gap) / (colW + gap))));
    const hUnits = Math.max(1, Math.min(6, Math.round((e.clientY - rect.top - 186) / 106) + 1));
    if (wUnits !== cur.w || hUnits !== cur.h) {
      cur.w = wUnits; cur.h = hUnits;
      panelSizes[id] = { w: wUnits, h: hUnits };
      applyPanelSizes_();
    }
  }
  function onUp(){
    document.removeEventListener("pointermove", onMove);
    document.removeEventListener("pointerup", onUp);
    savePanelSizes_();
  }
  document.addEventListener("pointermove", onMove);
  document.addEventListener("pointerup", onUp);
}
(function setupLayout(){
  movableUnits_().forEach(u => {
    const h = document.createElement("div");
    h.className = "layout-handle";
    h.textContent = "⠿ DRAG TO MOVE";
    u.insertBefore(h, u.firstChild);
    h.addEventListener("pointerdown", layoutDragStart_);
    if (u.classList.contains("panel") && u.id && u.id !== "p-working" && u.id !== "vaPanel") {
      const g = document.createElement("div");
      g.className = "layout-resize";
      g.title = "Pull to resize";
      u.appendChild(g);
      g.addEventListener("pointerdown", layoutResizeStart_);
    }
  });
  try { const savedOrder_ = JSON.parse(localStorage.getItem(LAYOUT_KEY) || "[]"); applyLayoutOrder_(savedOrder_.length ? savedOrder_ : DEFAULT_LAYOUT_ORDER_); } catch(e) { applyLayoutOrder_(DEFAULT_LAYOUT_ORDER_); }
  const editBtn = document.getElementById("layoutEditBtn");
  const resetBtn = document.getElementById("layoutResetBtn");
  if (editBtn) editBtn.addEventListener("click", () => {
    layoutEdit = !layoutEdit;
    document.body.classList.toggle("layout-edit", layoutEdit);
    editBtn.textContent = layoutEdit ? "✓ Done arranging" : "🧲 Edit layout";
    if (resetBtn) resetBtn.style.display = layoutEdit ? "" : "none";
    const msg = document.getElementById("layoutMsg");
    if (msg) msg.textContent = layoutEdit ? "Free-form: drag a box by its gold strip — it stays exactly where you drop it. Pull the gold corner to stretch it." : "";
  });
  if (resetBtn) resetBtn.addEventListener("click", async () => {
    if (!resetBtn.dataset.armed) { resetBtn.dataset.armed = "1"; resetBtn.textContent = "Tap again — back to your default"; return; }
    // Reset = BISMARK'S default layout (Dec 3, 2026), restored on this
    // device and on his account, so every device goes back to it.
    try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(DEFAULT_LAYOUT_ORDER_)); } catch(e) {}
    panelSizes = JSON.parse(JSON.stringify(DEFAULT_LAYOUT_SIZES_));
    try { localStorage.setItem(SIZES_KEY, JSON.stringify(panelSizes)); } catch(e) {}
    panelPos = {}; try { localStorage.removeItem(POS_KEY); } catch(e) {}
    try { await TowerSync.saveLayout(DEFAULT_LAYOUT_ORDER_, JSON.parse(JSON.stringify(DEFAULT_LAYOUT_SIZES_)), {}); } catch(e) {}
    location.reload();
  });
})();

/* ---------- Time clock review: staff punches waiting on approval ---------- */
let clkLoaded = false;
/* Punches are instants (ISO stamps). The boss sees them in the SHIFT's
 * own time zone — joined from the loaded shifts by shiftId — as local
 * time + zone abbreviation only ("8:30 AM PST"). Bismark, Dec 1 2026:
 * no Eastern equivalent in parentheses, and never the viewer's zone.
 * If the punch's shift isn't in the loaded set, fall back to Eastern. */
const PUNCH_FALLBACK_ZONE = "America/New_York";
function punchShift(r) {
  return (typeof SHIFTS !== "undefined" && r && r.shiftId)
    ? (SHIFTS.find(s => s.shiftId === r.shiftId) || null) : null;
}
function punchZone(r) {
  const s = punchShift(r);
  const z = (s && s.tz) || PUNCH_FALLBACK_ZONE;
  try { new Intl.DateTimeFormat("en-US", { timeZone: z }); return z; }
  catch (e) { return PUNCH_FALLBACK_ZONE; }
}
function fmtPunch(iso, zone) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (isNaN(d)) return "—";
  const z = zone || PUNCH_FALLBACK_ZONE;
  const t = new Intl.DateTimeFormat("en-US", { timeZone: z, hour: "numeric", minute: "2-digit" }).format(d);
  let ab = "";
  try {
    const p = new Intl.DateTimeFormat("en-US", { timeZone: z, timeZoneName: "short" })
      .formatToParts(d).find(x => x.type === "timeZoneName");
    ab = p ? p.value : "";
  } catch (e) {}
  return t + (ab ? " " + ab : "");
}
/* Time format helpers (restored Dec 4, BUG-019): fmtTime and to24 were
 * lost from the shared files in a refactor, which broke Save Shift
 * ("Can't find variable: fmtTime") whenever a Report time was typed.
 * They live in tower.js itself now so no other file's cleanup can
 * strand them again. fmtTime normalizes anything typed — "8:30 AM",
 * "10am", "14:30" — to the sheet's one format, "8:30 AM"; text it
 * cannot parse (e.g. "TBD") passes through untouched. to24 is the
 * reverse, for filling the form when editing. */
function fmtTime(v){
  const t = String(v || "").trim();
  if (!t) return "";
  const m = t.match(/^(\d{1,2})(?::(\d{2}))?\s*([AaPp])\.?[Mm]\.?$/);
  if (m) {
    let h = Number(m[1]); if (h === 0) h = 12;
    return h + ":" + (m[2] || "00") + " " + m[3].toUpperCase() + "M";
  }
  const m24 = t.match(/^(\d{1,2}):(\d{2})$/);
  if (m24) {
    let h = Number(m24[1]); const ap = h >= 12 ? "PM" : "AM"; h = h % 12; if (h === 0) h = 12;
    return h + ":" + m24[2] + " " + ap;
  }
  return t;
}
/* A Report cell the sheet stored as a time VALUE (not text) comes back
 * from the endpoint as a raw Date string ("Sat Dec 30 1899 13:00:00
 * GMT-0500 (Eastern Standard Time)") — pull the clean clock time out
 * of it for display and for the Edit form. (Endpoint V47 also fixes
 * this at the source; this keeps every screen clean regardless.) */
function cleanReport_(v){
  const t = String(v || "").trim();
  const m = t.match(/(\d{1,2}):(\d{2}):\d{2}/);
  if (m && (t.indexOf("GMT") >= 0 || /^\w{3} \w{3} /.test(t))) return fmtTime(m[1] + ":" + m[2]);
  return t;
}
function to24(v){
  const t = String(v || "").trim();
  if (!t) return "";
  const m = t.match(/^(\d{1,2})(?::(\d{2}))?\s*([AaPp])\.?[Mm]\.?$/);
  if (m) {
    let h = Number(m[1]) % 12; if (m[3].toUpperCase() === "P") h += 12;
    return String(h).padStart(2, "0") + ":" + (m[2] || "00");
  }
  const m24 = t.match(/^(\d{1,2}):(\d{2})$/);
  if (m24) return String(Number(m24[1])).padStart(2, "0") + ":" + m24[2];
  return t;
}
/* The endpoint sends log dates as raw Date strings ("Tue Dec 01 2026
 * 03:00:00 GMT-0500 (Eastern Standard Time)") — render a clean calendar
 * date only ("Tue, Dec 1, 2026"). Prefer the joined shift's own
 * year/month/day; an ISO day string is taken at face value; anything
 * else is parsed and read in Eastern. */
function fmtClockDate(r) {
  const opts = { weekday: "short", month: "short", day: "numeric", year: "numeric" };
  const s = punchShift(r);
  if (s && s.year && s.month && s.day) {
    const d = new Date(Number(s.year), MONTHS.indexOf(s.month), Number(s.day));
    if (!isNaN(d)) return d.toLocaleDateString("en-US", opts);
  }
  const raw = String((r && r.date) || "").trim();
  const isoDay = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoDay) {
    const d = new Date(Number(isoDay[1]), Number(isoDay[2]) - 1, Number(isoDay[3]));
    if (!isNaN(d)) return d.toLocaleDateString("en-US", opts);
  }
  const d = new Date(raw);
  if (isNaN(d)) return "—";
  return d.toLocaleDateString("en-US", Object.assign({ timeZone: PUNCH_FALLBACK_ZONE }, opts));
}
function locLink(loc) {
  if (!loc) return "—";
  const ll = String(loc).split(" ")[0];
  return '<a href="https://www.google.com/maps?q=' + ll + '" target="_blank" rel="noopener" style="color:var(--gold)">' + loc + '</a>';
}
function fenceBadge(f){
  const away = String(f).indexOf("AWAY") === 0, on = String(f).indexOf("On site") === 0;
  const color = away ? "var(--red)" : on ? "#7bc47f" : "#b8b8b8";
  return '<span style="color:' + color + '">' + (away ? "⚠ " : on ? "✓ " : "") + f + "</span>";
}
async function loadClocks(){
  const body = document.getElementById("clkBody");
  if (!body) return;
  try {
    const rows = await TowerSync.loadPendingClocks();
    noteClockAlerts_(rows);
    document.getElementById("clkCount").textContent = rows.length ? "(" + rows.length + " waiting)" : "";
    if (rows.length) {
      const names = [...new Set(rows.map(r => ((r.first || "") + " " + (r.last || "")).trim()).filter(Boolean))];
      const shown = names.slice(0, 4).join(", ");
      setMiniInfo_("p-clock", "Waiting on you: <strong>" + esc(shown) + "</strong>" + (names.length > 4 ? " +" + (names.length - 4) + " more" : "") + " · " + rows.length + " punch" + (rows.length === 1 ? "" : "es"));
    } else setMiniInfo_("p-clock", "All punches reviewed");
    body.innerHTML = rows.length ? rows.map(r => { const z = punchZone(r); return (
      `<tr><td><strong>${r.first} ${r.last}</strong></td><td>${fmtClockDate(r)}</td><td>${r.event}</td>` +
      `<td>${fmtPunch(r.clockIn, z)}</td><td>${fmtPunch(r.clockOut, z)}</td>` +
      `<td>In: ${locLink(r.inLoc)}${r.inFence ? "<br>" + fenceBadge(r.inFence) : ""}<br>Out: ${locLink(r.outLoc)}${r.outFence ? "<br>" + fenceBadge(r.outFence) : ""}</td>` +
      `<td><input type="number" step="0.25" min="0" value="${r.hours}" id="clkHrs-${r.row}" style="width:84px"></td>` +
      `<td style="white-space:nowrap"><button class="small clk-approve" data-row="${r.row}">Approve</button> ` +
      `<button class="small ghost clk-reject" data-row="${r.row}">Reject</button></td></tr>`); }).join("")
      : '<tr><td colspan="8" style="color:#b8b8b8">Nothing waiting — all caught up.</td></tr>';
    loadOpenClocks();
  } catch(e) {
    body.innerHTML = '<tr><td colspan="8">Could not load the time clock: ' + e.message + '</td></tr>';
  }
}
document.getElementById("clkBody").addEventListener("click", async ev => {
  const btn = ev.target.closest(".clk-approve, .clk-reject");
  if (!btn) return;
  const approve = btn.classList.contains("clk-approve");
  if (!btn.dataset.armed) {
    btn.dataset.armed = "1";
    const orig = btn.textContent;
    btn.textContent = approve ? "Tap again to approve" : "Tap again to reject";
    setTimeout(() => { if (btn.isConnected) { delete btn.dataset.armed; btn.textContent = orig; } }, 6000);
    return;
  }
  const row = Number(btn.dataset.row);
  const hrsEl = document.getElementById("clkHrs-" + row);
  const hours = hrsEl ? Number(hrsEl.value) : 0;
  btn.disabled = true; btn.textContent = approve ? "Approving…" : "Rejecting…";
  try {
    const res = await TowerSync.reviewClock(row, approve, hours);
    document.getElementById("clkMsg").textContent = approve
      ? "✓ Approved — " + res.hoursPosted + " total approved hrs now on that shift in Master Hours (marked owed). Totals updated."
      : "✓ Rejected — nothing was posted.";
    document.getElementById("clkMsg").style.color = "#7fc97f";
    loadClocks();
    if (approve) { dataLoaded = false; loadData(); }
  } catch(e) {
    document.getElementById("clkMsg").textContent = "Could not " + (approve ? "approve" : "reject") + ": " + e.message;
    document.getElementById("clkMsg").style.color = "#e06c5c";
    btn.disabled = false; delete btn.dataset.armed; btn.textContent = approve ? "Approve" : "Reject";
  }
});

/* ---------- Admin clock-in (endpoint V46, Dec 4 2026) ----------
 * Bismark clocks a staffer in from the Tower when they can't punch
 * in themselves (his ask: "How do I clock someone in from my side?"
 * — before this, the only path was asking Muse in chat). Same
 * bubble picker as View As / Job Offers (datalist does nothing on
 * iOS). Shifts come from the loaded SHIFTS; date + time pre-fill
 * from the shift's report time (fallback: start time) in the shift's
 * own zone and stay editable. Two-tap confirm, like Approve. The
 * endpoint logs the punch under the staffer's OWN email, so their
 * portal sees the open punch and can clock out against it; the
 * punch then waits in the review queue below exactly like a
 * staff-submitted one. */
let ciLoaded = false, CI_DIR = [], CI_PERSON = null, CI_OPEN = [];
function ciShiftOf_(){
  const sel = document.getElementById("ciShift");
  const id = sel ? sel.value : "";
  return SHIFTS.find(s => s.shiftId === id) || null;
}
function ciShiftsFor_(person){
  return SHIFTS.filter(s => s.shiftId
    && s.last.toLowerCase() === String(person.last).toLowerCase()
    && s.first.toLowerCase() === String(person.first).toLowerCase())
    .slice().sort((a, b) => shiftDate(a) - shiftDate(b));
}
function renderCiDrop(){
  const drop = document.getElementById("ciDrop");
  const inp = document.getElementById("ciName");
  if (!drop || !inp) return;
  const q = inp.value.trim().toLowerCase();
  const matches = CI_DIR.filter(r => r.name.toLowerCase().includes(q)).slice(0, 40);
  drop.innerHTML = matches.length ? matches.map(r =>
    `<div onmousedown="ciChoose('${r.email.replace(/'/g, "\\'")}')" style="padding:10px 12px;cursor:pointer;border-bottom:1px solid var(--line)">${esc(r.name)}${r.zone ? ` <span style="color:#b8b8b8;font-size:.85em">· ${esc(r.zone)}</span>` : ""}</div>`).join("")
    : '<div style="padding:10px 12px;color:#b8b8b8">No one matches that name.</div>';
}
function ciChoose(email){
  const rec = CI_DIR.find(r => r.email === email) || null;
  const inp = document.getElementById("ciName");
  if (inp) inp.value = rec ? rec.name : "";
  const drop = document.getElementById("ciDrop");
  if (drop) drop.style.display = "none";
  CI_PERSON = rec;
  ciFillShifts_();
}
function ciFillShifts_(){
  const sel = document.getElementById("ciShift");
  if (!sel) return;
  const btn = document.getElementById("ciBtn");
  if (btn) { delete btn.dataset.armed; btn.textContent = "Clock In"; }
  const msg = document.getElementById("ciMsg");
  if (msg) msg.textContent = "";
  if (!CI_PERSON) { sel.innerHTML = '<option value="">Pick a staffer first</option>'; return; }
  const mine = ciShiftsFor_(CI_PERSON);
  if (!mine.length) { sel.innerHTML = '<option value="">No shifts on file for ' + esc(CI_PERSON.name) + '</option>'; return; }
  sel.innerHTML = mine.map(s => {
    const d = shiftDate(s);
    const lbl = d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })
      + " — " + (s.event || "") + (s.job ? " · " + s.job : "")
      + (s.report ? " · report " + s.report : (s.start ? " · starts " + s.start : ""));
    return '<option value="' + esc(s.shiftId) + '">' + esc(lbl) + '</option>';
  }).join("");
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const pick = mine.find(s => shiftDate(s).getTime() === today.getTime())
    || mine.find(s => shiftDate(s) >= today) || mine[mine.length - 1];
  sel.value = pick.shiftId;
  ciFillFromShift_();
}
function ciFillFromShift_(){
  const s = ciShiftOf_();
  if (!s) return;
  const d = shiftDate(s);
  const p2 = n => String(n).padStart(2, "0");
  document.getElementById("ciDate").value = d.getFullYear() + "-" + p2(d.getMonth() + 1) + "-" + p2(d.getDate());
  const mins = offerMins_(s.report) != null ? offerMins_(s.report) : offerMins_(s.start);
  document.getElementById("ciTime").value = mins != null ? p2(Math.floor(mins / 60)) + ":" + p2(mins % 60) : "";
}
async function loadOpenClocks(){
  const wrap = document.getElementById("ciOpenWrap");
  const body = document.getElementById("clkOpenBody");
  if (!wrap || !body) return;
  try { CI_OPEN = await TowerSync.loadOpenClocks(); }
  catch (e) { CI_OPEN = []; wrap.style.display = "none"; return; }
  document.getElementById("ciOpenCount").textContent = CI_OPEN.length ? "(" + CI_OPEN.length + ")" : "";
  try { render(); } catch (e) {}
  wrap.style.display = CI_OPEN.length ? "" : "none";
  body.innerHTML = CI_OPEN.map(r => { const z = punchZone(r); return (
    `<tr><td><strong>${esc(r.first)} ${esc(r.last)}</strong></td><td>${fmtClockDate(r)}</td><td>${esc(r.event)}</td>` +
    `<td>${fmtPunch(r.clockIn, z)}</td>` +
    `<td>In: ${locLink(r.inLoc)}${r.inFence ? "<br>" + fenceBadge(r.inFence) : ""}</td></tr>`); }).join("");
}
/* Clock-in from the shift row (Bismark, Dec 4): a ⏱ Clock In button
 * sits next to every unpaid shift in Who's Working; tapping it opens a
 * small window with the time pre-filled from the report time (or the
 * start time, or now) for him to adjust, and one tap in the window
 * punches them in through the same V46 admin path. The old pick-a-
 * person form in the Time Clock panel is gone by his call. */
function ciCell_(s){
  if (s.paidDate) return "";
  const open = CI_OPEN.find(o => o.shiftId === s.shiftId);
  if (open) return '<span class="paid-tag" style="margin-right:6px">🟢 In ' + esc(fmtPunch(open.clockIn, punchZone(open))) + '</span><button class="small" style="margin-right:6px" onclick=\'clockOutPrompt("' + s.shiftId + '")\'>⏱ Clock Out</button>';
  return '<button class="small" style="margin-right:6px" onclick=\'clockInPrompt("' + s.shiftId + '")\'>⏱ Clock In</button>';
}
let CI_POP = null, ciPopDone_ = false;
function clockInPrompt(shiftId){
  const s = SHIFTS.find(x => x.shiftId === shiftId);
  if (!s) return;
  CI_POP = s; ciPopDone_ = false;
  document.getElementById("ciPopTitle").textContent = "⏱ Clock in " + s.first + " " + s.last;
  document.getElementById("ciPopSub").textContent = (s.event || "Shift") + " · " + shiftDate(s).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }) + (s.report ? " · report " + cleanReport_(s.report) : (s.start ? " · starts " + s.start : ""));
  const p2 = n => String(n).padStart(2, "0");
  const mins = offerMins_(cleanReport_(s.report)) != null ? offerMins_(cleanReport_(s.report)) : offerMins_(s.start);
  const now = new Date();
  document.getElementById("ciPopTime").value = mins != null ? p2(Math.floor(mins / 60)) + ":" + p2(mins % 60) : p2(now.getHours()) + ":" + p2(now.getMinutes());
  const msg = document.getElementById("ciPopMsg"); msg.textContent = "";
  const go = document.getElementById("ciPopGo"); go.disabled = false; go.textContent = "Clock In";
  document.getElementById("ciModal").style.display = "flex";
}
function closeCiPop_(){ document.getElementById("ciModal").style.display = "none"; CI_POP = null; }
async function ciPopSubmit(){
  if (ciPopDone_) { closeCiPop_(); return; }
  const s = CI_POP; if (!s) return;
  const msg = document.getElementById("ciPopMsg"), go = document.getElementById("ciPopGo");
  const say = (t, c) => { msg.textContent = t; msg.style.color = c || "#b8b8b8"; };
  const tv = document.getElementById("ciPopTime").value;
  if (!tv) { say("Set the clock-in time first.", "#e06c5c"); return; }
  const open = CI_OPEN.find(x => x.shiftId === s.shiftId);
  if (open) { say(s.first + " is already clocked in on this shift (in at " + fmtPunch(open.clockIn, punchZone(open)) + ") — they clock out first.", "#e06c5c"); return; }
  go.disabled = true; say("Clocking in…");
  try {
    const d = shiftDate(s), tp = tv.split(":").map(Number);
    const iso = TZHelp.instantISO(s.tz, d.getFullYear(), d.getMonth(), d.getDate(), tp[0] * 60 + tp[1]);
    const res = await TowerSync.adminClockIn({ last: s.last, first: s.first, shiftId: s.shiftId, tab: SYNC.yearTab, time: iso });
    if (res && !res.forEmail) {
      say("⚠ Recorded — but the back end did not confirm whose name it landed under. Check “Clocked in right now” in the Time Clock panel before relying on it.", "#e0a458");
    } else {
      say("✓ " + s.first + " " + s.last + " clocked in at " + fmtPunch(res.clockIn, punchZone({ shiftId: s.shiftId })) + " — they can clock out from their portal.", "#7fc97f");
    }
    ciPopDone_ = true; go.disabled = false; go.textContent = "Done";
    loadOpenClocks(); render();
  } catch (e) {
    say("Could not clock in: " + e.message, "#e06c5c");
    go.disabled = false;
  }
}
document.getElementById("ciPopGo").addEventListener("click", ciPopSubmit);
/* Clock-out from the shift row (Bismark, Dec 4, via the app chat): the
 * mirror of the clock-in button. While a punch is open the row shows
 * the 🟢 In tag plus a ⏱ Clock Out button; the pop-up pre-fills the
 * shift's scheduled END time (the same scheduled-time-first pattern
 * the clock-in pop-up uses with the report time), falling back to the
 * current time when the shift has no end. Confirming posts through
 * the V46 admin clockOut path — the punch lands under the staffer's
 * own name and flows to the Time Clock review queue as Pending. */
let CO_POP = null, coPopDone_ = false;
function clockOutPrompt(shiftId){
  const s = SHIFTS.find(x => x.shiftId === shiftId);
  if (!s) return;
  const open = CI_OPEN.find(o => o.shiftId === shiftId);
  CO_POP = s; coPopDone_ = false;
  document.getElementById("coPopTitle").textContent = "⏱ Clock out " + s.first + " " + s.last;
  document.getElementById("coPopSub").textContent = (s.event || "Shift") + " · " + shiftDate(s).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }) + (open ? " · in at " + fmtPunch(open.clockIn, punchZone(open)) : "");
  const p2 = n => String(n).padStart(2, "0");
  const mins = offerMins_(s.end);
  const now = new Date();
  document.getElementById("coPopTime").value = mins != null ? p2(Math.floor(mins / 60)) + ":" + p2(mins % 60) : p2(now.getHours()) + ":" + p2(now.getMinutes());
  const msg = document.getElementById("coPopMsg"); msg.textContent = "";
  const go = document.getElementById("coPopGo"); go.disabled = false; go.textContent = "Clock Out";
  document.getElementById("coModal").style.display = "flex";
}
function closeCoPop_(){ document.getElementById("coModal").style.display = "none"; CO_POP = null; }
async function coPopSubmit(){
  if (coPopDone_) { closeCoPop_(); return; }
  const s = CO_POP; if (!s) return;
  const msg = document.getElementById("coPopMsg"), go = document.getElementById("coPopGo");
  const say = (t, c) => { msg.textContent = t; msg.style.color = c || "#b8b8b8"; };
  const tv = document.getElementById("coPopTime").value;
  if (!tv) { say("Set the clock-out time first.", "#e06c5c"); return; }
  go.disabled = true; say("Clocking out…");
  try {
    const d = shiftDate(s), tp = tv.split(":").map(Number);
    const iso = TZHelp.instantISO(s.tz, d.getFullYear(), d.getMonth(), d.getDate(), tp[0] * 60 + tp[1]);
    const res = await TowerSync.clockOut({ last: s.last, first: s.first, shiftId: s.shiftId, time: iso });
    if (res && res.autoApproved) {
      say("✓ " + s.first + " " + s.last + " clocked out at " + fmtPunch(res.clockOut || iso, punchZone({ shiftId: s.shiftId })) + (res.hours != null ? " — " + res.hours + " hrs" : "") + " posted straight to the shift. It's yellow in Who We Owe now — no approval step needed for punches you enter.", "#7fc97f");
    } else {
      say("✓ " + s.first + " " + s.last + " clocked out at " + fmtPunch(res.clockOut || iso, punchZone({ shiftId: s.shiftId })) + (res && res.hours != null ? " — " + res.hours + " hrs" : "") + ", now in the Time Clock list below for your approval.", "#7fc97f");
    }
    coPopDone_ = true; go.disabled = false; go.textContent = "Done";
    loadOpenClocks(); render();
  } catch (e) {
    say("Could not clock out: " + e.message, "#e06c5c");
    go.disabled = false;
  }
}
document.getElementById("coPopGo").addEventListener("click", coPopSubmit);
document.getElementById("coPopCancel").addEventListener("click", closeCoPop_);
document.getElementById("coModal").addEventListener("click", e => { if (e.target.id === "coModal") closeCoPop_(); });

document.getElementById("ciPopCancel").addEventListener("click", closeCiPop_);
document.getElementById("ciModal").addEventListener("click", e => { if (e.target.id === "ciModal") closeCiPop_(); });

async function ciSubmit(){
  const msg = document.getElementById("ciMsg");
  const btn = document.getElementById("ciBtn");
  const say = (t, c) => { msg.textContent = t; msg.style.color = c || "#b8b8b8"; };
  if (!CI_PERSON) { say("Pick the staffer first — tap the name box and choose them from the list.", "#e06c5c"); return; }
  const s = ciShiftOf_();
  if (!s) { say("Pick their shift first.", "#e06c5c"); return; }
  const dv = document.getElementById("ciDate").value, tv = document.getElementById("ciTime").value;
  if (!dv || !tv) { say("Set the date and the clock-in time.", "#e06c5c"); return; }
  const open = CI_OPEN.find(x => x.shiftId === s.shiftId);
  if (open) { say(CI_PERSON.first + " is already clocked in on that shift (in at " + fmtPunch(open.clockIn, punchZone(open)) + ") — they clock out first.", "#e06c5c"); return; }
  if (!btn.dataset.armed) {
    btn.dataset.armed = "1";
    btn.textContent = "Tap again to clock in";
    setTimeout(() => { if (btn.isConnected) { delete btn.dataset.armed; btn.textContent = "Clock In"; } }, 6000);
    say("Tap Clock In again to confirm: " + CI_PERSON.name + " · " + (s.event || "shift") + " · in at " + tv + ".", "#b8b8b8");
    return;
  }
  delete btn.dataset.armed;
  btn.textContent = "Clock In";
  btn.disabled = true;
  say("Clocking in…", "#b8b8b8");
  try {
    const dp = dv.split("-").map(Number), tp = tv.split(":").map(Number);
    const iso = TZHelp.instantISO(s.tz, dp[0], dp[1] - 1, dp[2], tp[0] * 60 + tp[1]);
    const res = await TowerSync.adminClockIn({ last: CI_PERSON.last, first: CI_PERSON.first, shiftId: s.shiftId, tab: SYNC.yearTab, time: iso });
    if (res && res.forEmail && res.forEmail.toLowerCase() !== CI_PERSON.email.toLowerCase()) {
      say("⚠ The punch was recorded under " + res.forEmail + " instead of " + CI_PERSON.name + " — flag it to Muse before relying on it.", "#e06c5c");
    } else if (res && !res.forEmail) {
      say("⚠ Recorded — but the endpoint update (V46) isn't live yet, so this punch may be sitting under your account instead of " + CI_PERSON.first + "'s, and their portal won't see it. Don't rely on it until the update lands.", "#e0a458");
    } else {
      say("✓ " + CI_PERSON.name + " clocked in at " + fmtPunch(res.clockIn, punchZone({ shiftId: s.shiftId })) + " — see “Clocked in right now” below; " + CI_PERSON.first + " can clock out from their portal.", "#7fc97f");
    }
    loadOpenClocks();
  } catch (e) {
    say("Could not clock in: " + e.message, "#e06c5c");
  }
  btn.disabled = false;
}
async function initAdminClockIn(){
  const inp = document.getElementById("ciName");
  const drop = document.getElementById("ciDrop");
  if (!inp || !drop) return;
  CI_DIR = await staffDirectory().catch(() => []);
  const showPicker = () => { renderCiDrop(); drop.style.display = ""; };
  inp.addEventListener("focus", showPicker);
  inp.addEventListener("input", () => { CI_PERSON = null; showPicker(); });
  inp.addEventListener("blur", () => { setTimeout(() => { drop.style.display = "none"; }, 150); });
  document.getElementById("ciShift").addEventListener("change", ciFillFromShift_);
  document.getElementById("ciBtn").addEventListener("click", ciSubmit);
  loadOpenClocks();
}

/* ---------- Staff Pages — View As (admin back door, read-only) ---------- */
/* ONE bubble that does both: click it and the name list drops down to
 * scroll; type in the same box and the list narrows; pick a name and
 * their page loads. */
let VA_PEOPLE = [], VA_SIG = "", VA_VALUE = "";
function renderVaDrop(){
  const drop = document.getElementById("vaDrop");
  if (!drop) return;
  const inp = document.getElementById("vaCombo");
  const q = (inp && inp.value || "").toLowerCase();
  const matches = VA_PEOPLE.filter(n => n.toLowerCase().includes(q));
  drop.innerHTML = matches.length ? matches.map(n =>
    `<div data-va-name="${esc(n)}" style="padding:10px 12px;cursor:pointer;border-bottom:1px solid var(--line);touch-action:manipulation">${n}</div>`).join("")
    : '<div style="padding:10px 12px;color:#b8b8b8">No one matches that name.</div>';
}
function vaChoose(name){
  VA_VALUE = name;
  const inp = document.getElementById("vaCombo");
  if (inp) inp.value = name;
  const drop = document.getElementById("vaDrop");
  if (drop) drop.style.display = "none";
  /* On a wide screen (the computer), open the staffer in their own
   * pop-up window so several staff can sit side by side for
   * comparison — one window per person; re-picking a name brings
   * their window forward instead of opening a duplicate. On the
   * phone the preview stays inline, exactly as before. If the
   * browser blocks the pop-up, fall back to the inline preview. */
  if (window.innerWidth >= 1100) {
    const w = window.open("preview.html?name=" + encodeURIComponent(name),
      "tes-preview-" + name.replace(/[^a-z0-9]+/gi, "-"),
      "width=940,height=840");
    if (w) { try { w.focus(); } catch (e) {} return; }
  }
  loadStaffView();
}
const vaComboEl = document.getElementById("vaCombo");
if (vaComboEl) {
  vaComboEl.addEventListener("focus", () => { renderVaDrop(); document.getElementById("vaDrop").style.display = ""; });
  vaComboEl.addEventListener("input", () => { VA_VALUE = ""; renderVaDrop(); document.getElementById("vaDrop").style.display = ""; });
  vaComboEl.addEventListener("blur", () => { setTimeout(() => { const d = document.getElementById("vaDrop"); if (d) d.style.display = "none"; }, 150); });
}
/* Pick handling (Dec 5, 2026): the rows used to rely on an inline
 * onmousedown alone. On the phone that event never arrives — with the
 * keyboard open, iOS spends the tap on dismissing the keyboard and
 * blurring the field, the list hides on the blur timer, and the pick is
 * silently lost (the Dec 4 16px fix cured the zoom, not this). The pick
 * is now taken at the earliest touch/pointer moment, with
 * preventDefault so the tap can't be spent on keyboard dismissal or
 * blur before it registers; mousedown stays as the desktop fallback,
 * and a same-name guard makes one tap = one pick however many of the
 * three events a browser delivers. */
const vaDropEl = document.getElementById("vaDrop");
if (vaDropEl) {
  let vaPickName_ = "", vaPickAt_ = 0;
  const vaPick_ = e => {
    const row = e.target && e.target.closest ? e.target.closest("[data-va-name]") : null;
    if (!row) return;
    const name = row.getAttribute("data-va-name");
    if (!name) return;
    if (e.cancelable) e.preventDefault();
    const now = Date.now();
    if (name === vaPickName_ && now - vaPickAt_ < 800) return;
    vaPickName_ = name; vaPickAt_ = now;
    vaChoose(name);
  };
  vaDropEl.addEventListener("pointerdown", vaPick_);
  vaDropEl.addEventListener("touchstart", vaPick_, { passive: false });
  vaDropEl.addEventListener("mousedown", vaPick_);
}

async function loadStaffView(){
  const out = document.getElementById("vaOut");
  const inp = document.getElementById("vaCombo");
  const typed = (inp && inp.value || "").trim();
  const name = VA_VALUE || (VA_PEOPLE.includes(typed) ? typed : "");
  if (!name) { out.innerHTML = '<p style="color:#b8b8b8">Pick a person to preview their page.</p>'; const vp0 = document.getElementById("vaPanel"); if (vp0) { vp0.style.display = "none"; if (modalPanel_ === vp0) closePanelModal(); } return; }
  const parts = name.split(" ");
  const first = parts[0], last = parts.slice(1).join(" ");
  out.innerHTML = '<p style="color:#b8b8b8">Loading ' + name + "'s page…</p>";
  const vp = document.getElementById("vaPanel"); if (vp) { vp.style.display = ""; openPanelModal(vp); }
  try {
    const data = await TowerSync.loadStaffView(last, first);
    const shifts = (data.shifts || []).slice().sort((a, b) => shiftDate(b) - shiftDate(a));
    const isOwed = s => (typeof s.owed === "boolean") ? s.owed : !s.paidDate;
    const owed = shifts.filter(isOwed);
    const owedSum = owed.reduce((a, s) => a + shiftDaily(s), 0);
    const now = new Date();
    const monthHrs = shifts.filter(s => shiftDate(s).getMonth() === now.getMonth() && shiftDate(s).getFullYear() === now.getFullYear())
      .reduce((a, s) => a + (Number(s.hours) || 0), 0);
    const expRows = (data.expenses || []).map(r =>
      `<tr><td>${fmtClockDate(r)}</td><td>${r.event}</td><td>${money(r.amount)}</td><td>${r.reason}</td><td>${r.status}</td>` +
      `<td>${r.receipt ? '<a href="' + r.receipt + '" target="_blank" rel="noopener" style="color:var(--gold)">View</a>' : "—"}</td></tr>`).join("");
    const docRows = sortDocsChronoT_(data.documents || []).map(r =>
      `<tr><td>${r.docType}</td><td>${docDateFmtT_(r.timestamp)}</td><td>${r.note || ""}</td>` +
      `<td>${r.url ? '<a href="' + r.url + '" target="_blank" rel="noopener" style="color:var(--gold)">View</a>' : "—"}</td></tr>`).join("");
    out.innerHTML =
      `<div class="stats" style="margin-top:6px">
        <div class="stat"><div class="label">Owed to ${name}</div><div class="value">${money(owedSum)}</div><div class="sub">${owed.length} unpaid shift${owed.length === 1 ? "" : "s"}</div></div>
        <div class="stat"><div class="label">Hours — This Month</div><div class="value">${monthHrs}</div><div class="sub">${MONTHS[now.getMonth()]} ${now.getFullYear()}</div></div>
        <div class="stat"><div class="label">Their Shifts</div><div class="value">${shifts.length}</div><div class="sub">this year</div></div>
      </div>
      <div style="overflow-x:auto"><table>
        <thead><tr><th>Date</th><th>Event</th><th>Job</th><th>Time</th><th>Hours</th><th>Rate</th><th>Pay</th><th>Expenses</th><th>Total</th><th>Status</th></tr></thead>
        <tbody>${shifts.length ? shifts.map(s =>
          `<tr><td>${shiftDate(s).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}</td>` +
          `<td>${s.event}</td><td>${s.job}</td><td>${TZHelp.range(s, true)}${s.report ? `<div style="color:#b8b8b8;font-size:.82rem">Report ${esc(cleanReport_(s.report))}</div>` : ""}</td><td>${s.hours}</td>` +
          `<td>${money(s.rate)}</td><td>${money(shiftTotal(s))}</td><td>${money(s.expenses || 0)}</td>` +
          `<td>${money(shiftDaily(s))}</td>` +
          `<td>${ShiftStatus(s) === "Owed" ? '<span style="color:var(--red);font-weight:bold">Owed</span>' : ShiftStatus(s) === "Scheduled" ? '<span style="color:#b8b8b8">Scheduled</span>' : '<span style="color:#7bc47f">Paid</span>'}</td></tr>`).join("")
        : '<tr><td colspan="10">No shifts on file this year.</td></tr>'}</tbody>
      </table></div>` +
      (expRows ? `<h3 style="margin:16px 0 8px">Their Expense Submissions</h3>
      <div style="overflow-x:auto"><table>
        <thead><tr><th>Date</th><th>Event</th><th>Amount</th><th>Reason</th><th>Status</th><th>Receipt</th></tr></thead>
        <tbody>${expRows}</tbody>
      </table></div>` : '<p style="color:#b8b8b8;margin-top:12px">No expense submissions from them yet.</p>') +
      (docRows ? `<h3 style="margin:16px 0 8px">Their Documents</h3>
      <div style="overflow-x:auto"><table>
        <thead><tr><th>Document</th><th>Uploaded</th><th>Note</th><th>File</th></tr></thead>
        <tbody>${docRows}</tbody>
      </table></div>` : "");
  } catch(e) {
    out.innerHTML = '<p style="color:#e06c5c">Could not load their page: ' + e.message + '</p>';
  }
}

/* Deep link: tower/?view=Paul Roberts opens that staffer's page directly —
 * Bismark's personal back-door link, one per person. */
let vaAutoDone = false, vaTries = 0;
function maybeAutoView(){
  if (vaAutoDone) return;
  const want = new URLSearchParams(location.search).get("view");
  if (!want) { vaAutoDone = true; return; }
  if (VA_PEOPLE.includes(want)) {
    vaAutoDone = true;
    VA_VALUE = want;
    const inp = document.getElementById("vaCombo");
    if (inp) inp.value = want;
    loadStaffView();
    const panel = document.getElementById("viewas");
    if (panel) setTimeout(() => openPanelModal(panel), 300);
  } else if (vaTries++ < 8) {
    setTimeout(maybeAutoView, 1000);
  }
}

/* ---------- Staff Logins summary ----------
 * Counts only — accepted, pending first login, awaiting email — from the
 * Staff Logins tab in Master Hours. Passwords and account creation live
 * in the back end (the sheet), never on the Tower (Bismark, Nov 30 2026). */
let saLoaded = false, LOGIN_ROWS = [];
async function loadStaffAccounts(){
  const out = document.getElementById("loginSummary");
  if (!out) return;
  try {
    LOGIN_ROWS = await TowerSync.loadStaffLogins();
    renderLoginSummary();
  } catch (e) {
    out.innerHTML = '<p style="color:#b8b8b8">Could not load login counts (' + e.message + ').</p>';
  }
}
function loginBuckets(){
  const b = { accepted: [], pending: [], awaiting: [] };
  LOGIN_ROWS.forEach(r => {
    const name = (r.first + " " + r.last).trim();
    if (!r.email) { b.awaiting.push(name); return; }
    if (String(r.mustReset).toLowerCase() === "yes" || String(r.status).toLowerCase() !== "approved") b.pending.push(name);
    else b.accepted.push(name);
  });
  return b;
}
function renderLoginSummary(){
  const out = document.getElementById("loginSummary");
  if (!out) return;
  const b = loginBuckets();
  out.innerHTML = '<button class="ghost" style="width:100%;text-align:left;padding:12px" onclick="toggleLoginDue()">' +
    '✅ <strong>' + b.accepted.length + '</strong> accepted &nbsp;·&nbsp; ⏳ <strong>' + b.pending.length + '</strong> pending first login &nbsp;·&nbsp; ✉️ <strong>' + b.awaiting.length + '</strong> awaiting email' +
    '<br><span style="color:#b8b8b8">Tap to see who\'s due</span></button>';
  setMiniInfo_("accounts", "<strong>" + b.accepted.length + "</strong> logged in · <strong>" + b.pending.length + "</strong> still to finish first login");
}
function toggleLoginDue(){
  const el = document.getElementById("loginDue");
  if (!el) return;
  if (el.style.display !== "none") { el.style.display = "none"; return; }
  const b = loginBuckets();
  el.innerHTML = b.pending.length
    ? '<p style="color:#b8b8b8;margin-bottom:6px">Due to finish their first login:</p>' +
      b.pending.slice().sort().map(n => '<div style="padding:6px 2px;border-bottom:1px solid var(--line)">' + n + '</div>').join("")
    : '<p style="color:#b8b8b8">Nobody is due — every login is finished.</p>';
  el.style.display = "";
}

/* Weather — Open-Meteo, free, no API key */
/* ---------- Job weather (National Weather Service) ----------
 * Open-Meteo's free forecast API started failing on us (throttled —
 * "service is overloaded"), so the forecast now comes from
 * api.weather.gov: points -> forecast -> periods. Built-in
 * coordinates for every city in the picker; the old Open-Meteo
 * geocoding survives only as a coordinate fallback for a city that
 * isn't in the table. */
const WX_COORDS = {
  "Orlando": [28.5383, -81.3792, "FL"],
  "New York City": [40.7128, -74.0060, "NY"],
  "Boston": [42.3601, -71.0589, "MA"],
  "Port Canaveral": [28.4104, -80.6188, "FL"],
  "Los Angeles": [34.0522, -118.2437, "CA"],
  "Las Vegas": [36.1699, -115.1398, "NV"],
  "Miami": [25.7617, -80.1918, "FL"]
};
async function wxPeriods_(lat, lng){
  const p = await (await fetch(`https://api.weather.gov/points/${lat},${lng}`)).json();
  const url = p && p.properties && p.properties.forecast;
  if (!url) throw new Error("no forecast url");
  const w = await (await fetch(url)).json();
  const periods = w && w.properties && w.properties.periods;
  if (!periods || !periods.length) throw new Error("no forecast periods");
  return periods;
}
function wxIcon_(forecast){
  const t = String(forecast || "").toLowerCase();
  if (t.indexOf("thunder") >= 0 || t.indexOf("t-storm") >= 0) return "⛈";
  if (t.indexOf("snow") >= 0 || t.indexOf("flurr") >= 0 || t.indexOf("blizzard") >= 0) return "❄️";
  if (t.indexOf("fog") >= 0 || t.indexOf("mist") >= 0 || t.indexOf("haze") >= 0) return "🌫";
  if (t.indexOf("rain") >= 0 || t.indexOf("shower") >= 0 || t.indexOf("drizzle") >= 0) return t.indexOf("slight") >= 0 || t.indexOf("chance") >= 0 ? "🌦" : "🌧";
  if (t.indexOf("partly") >= 0) return "🌥";
  if (t.indexOf("cloud") >= 0 || t.indexOf("overcast") >= 0) return "☁️";
  if (t.indexOf("sun") >= 0 || t.indexOf("clear") >= 0 || t.indexOf("fair") >= 0) return "☀️";
  return "🌡";
}
async function loadWeather(){
  const city = document.getElementById("wxCity").value, out = document.getElementById("wxOut");
  out.innerHTML = '<p style="color:#b8b8b8">Loading forecast for ' + city + '…</p>';
  try {
    let label = city, periods = null, lastErr = null;
    for (let attempt = 0; attempt < 2 && !periods; attempt++) {
      try {
        if (WX_COORDS[city]) {
          const [lat, lng, st] = WX_COORDS[city];
          label = city + ", " + st;
          periods = await wxPeriods_(lat, lng);
        } else {
          const g = await (await fetch("https://geocoding-api.open-meteo.com/v1/search?name=" + encodeURIComponent(city) + "&count=1&language=en&format=json")).json();
          if (!g.results || !g.results.length) throw new Error("city not found");
          label = g.results[0].name + ", " + (g.results[0].admin1 || "");
          periods = await wxPeriods_(g.results[0].latitude, g.results[0].longitude);
        }
      } catch (e) { lastErr = e; if (attempt === 0) await new Promise(r => setTimeout(r, 1500)); }
    }
    if (!periods) throw lastErr || new Error("weather failed");
    const cards = [];
    for (let i = 0; i < periods.length && cards.length < 4; i++) {
      const p = periods[i];
      if (!p.isDaytime) continue;
      const night = periods[i + 1] && !periods[i + 1].isDaytime ? periods[i + 1] : null;
      const rain = p.probabilityOfPrecipitation && p.probabilityOfPrecipitation.value != null ? p.probabilityOfPrecipitation.value : null;
      cards.push(`<div class="day"><div class="d">${cards.length === 0 ? "Today" : esc(p.name)}</div>
        <div style="font-size:1.7rem;line-height:1.15">${wxIcon_(p.shortForecast)}</div>
        <div class="t">${Math.round(p.temperature)}° / ${night ? Math.round(night.temperature) + "°" : "—"}</div>
        <div class="c">${esc(p.shortForecast || "")}<br>Rain: ${rain != null ? rain + "%" : "—"}</div></div>`);
    }
    out.innerHTML = cards.join("") + `<p style="color:#b8b8b8;align-self:center">${esc(label)}</p>`;
    const p0 = periods.find(p => p.isDaytime);
    if (p0) {
      const wxOpts = Array.from(document.getElementById("wxCity").options).map(o => '<option' + (o.value === city ? " selected" : "") + ">" + esc(o.text) + "</option>").join("");
      const wxDays = [];
      for (let i = 0; i < periods.length && wxDays.length < 4; i++) {
        if (!periods[i].isDaytime) continue;
        wxDays.push({ p: periods[i], night: periods[i + 1] && !periods[i + 1].isDaytime ? periods[i + 1] : null });
      }
      const rainOf = p => p.probabilityOfPrecipitation && p.probabilityOfPrecipitation.value != null ? p.probabilityOfPrecipitation.value : null;
      const t0 = wxDays[0];
      setMiniInfo_("p-weather", '<div class="mi-row" style="margin-top:0"><select id="wxCityMini" aria-label="Weather city">' + wxOpts + '</select></div>'
        + '<div style="margin-top:6px;display:flex;gap:10px;align-items:center"><span style="font-size:2.4rem;line-height:1">' + wxIcon_(t0.p.shortForecast) + '</span><div><div>' + esc(label) + ' · <strong style="font-size:1.15rem">' + Math.round(t0.p.temperature) + '°</strong></div><div>' + esc(t0.p.shortForecast || "") + '</div><div style="color:#8a8a8a;font-size:.8rem">Low ' + (t0.night ? Math.round(t0.night.temperature) + "°" : "—") + (rainOf(t0.p) != null ? " · Rain " + rainOf(t0.p) + "%" : "") + (t0.p.windSpeed ? " · Wind " + esc(t0.p.windSpeed) : "") + "</div></div></div>"
        + wxDays.slice(1).map(d => '<div class="mi-line" style="margin-top:5px">' + wxIcon_(d.p.shortForecast) + " <strong>" + esc(d.p.name) + "</strong> " + Math.round(d.p.temperature) + "° / " + (d.night ? Math.round(d.night.temperature) + "°" : "—") + (rainOf(d.p) != null ? " · 💧" + rainOf(d.p) + "%" : "") + " — " + esc(d.p.shortForecast || "") + "</div>").join("")
        + '<div class="mi-row"><button type="button" class="mini-open" data-panel="p-weather">Full forecast →</button></div>');
    }
  } catch(e){ out.innerHTML = '<p style="color:#e06c5c">Weather unavailable right now.</p>'; }
}
/* ---------- Messages (Phase 3, Step A — Nov 30, 2026) ----------
 * One message, two deliveries (tower/messaging.js does the routing):
 * a Firestore inbox doc for everyone + the email leg for staff with
 * no app subscription. Shift saves fire automatic alerts from here. */
let msgLoaded = false;
let DIRECTORY = null;
function esc(s){ return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }
async function staffDirectory(){
  if (DIRECTORY) return DIRECTORY;
  const rows = await TowerSync.loadStaffLogins();
  DIRECTORY = (rows || []).filter(r => r.email).map(r => ({ email: String(r.email).trim(), name: ((r.first || "") + " " + (r.last || "")).trim(), last: r.last || "", first: r.first || "", zone: r.zone || "", core: !!r.core, licensedGuide: !!r.licensedGuide }));
  return DIRECTORY;
}
function shiftSummaryLine(s){
  // Staff-facing: plain local times, never a time-zone label.
  const day = shiftDate(s).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
  return day + " · " + window.TZHelp.range(s, false) + " · " + (s.job || "") + (s.siteAddress ? "\n📍 " + s.siteAddress : "");
}
async function notifyShiftChange(oldS, newS){
  try {
    if (!window.TessaMsg || SYNC.mode !== "live") return;
    const dir = await staffDirectory();
    const normN_ = v => String(v || "").trim().replace(/\s+/g, " ").toLowerCase();
    const rec = dir.find(r => normN_(r.last) === normN_(newS.last) && normN_(r.first) === normN_(newS.first));
    const note = document.getElementById("saveMsg");
    if (!rec) { if (note) note.textContent += " (No email on file for " + newS.first + " " + newS.last + " — no alert sent.)"; return; }
    let title, body;
    if (!oldS) {
      title = "You've been scheduled — " + newS.event;
      body = "Hi " + newS.first + ", you've been scheduled:\n\n" + newS.event + "\n" + shiftSummaryLine(newS);
    } else {
      const changed = [];
      if (shiftDate(oldS).getTime() !== shiftDate(newS).getTime()) changed.push("date");
      if ((oldS.start || "") !== (newS.start || "") || (oldS.end || "") !== (newS.end || "")) changed.push("time");
      if ((oldS.siteAddress || "") !== (newS.siteAddress || "")) changed.push("address");
      if ((oldS.job || "") !== (newS.job || "")) changed.push("job");
      if ((oldS.event || "") !== (newS.event || "")) changed.push("event");
      if (!changed.length) return;
      title = "Your shift changed — " + newS.event;
      body = "Hi " + newS.first + ", your " + newS.event + " shift changed (" + changed.join(", ") + ").\n\nWas: " + shiftSummaryLine(oldS) + "\nNow: " + shiftSummaryLine(newS);
    }
    const res = await TessaMsg.send({ recipients: [rec], kind: "alert", title, body, event: newS.event, shiftId: newS.shiftId, audienceLabel: newS.first + " " + newS.last });
    if (note) note.textContent += " · Alert sent to " + rec.name + " (inbox" + (res.emailed ? " + email" : "") + ").";
  } catch (e) { console.warn("shift alert", e); const n = document.getElementById("saveMsg"); if (n) n.textContent += " ⚠ Shift alert to " + newS.first + " " + newS.last + " FAILED (" + e.message + ") — tell them directly."; }
}

/* ---------- Cancel a shift (v0.62.0) ----------
 * Bismark's rule: when a tour cancels, ONE action in the Tower ends
 * the shift everywhere — the endpoint deletes the Master Hours row
 * (portal, Who's Working, calendar feeds and Who We Owe all read
 * that sheet), and the staffer is notified here (portal inbox +
 * email/push if they have no app). Two-tap confirm, same as Mark
 * paid: the first tap arms the button and spells out exactly what
 * happens; the second tap does it. An OWED shift carries a loud
 * warning — cancelling erases that row — and the endpoint refuses
 * outright when the row has a Paid date (a pay record). */
async function notifyShiftCancel(s){
  try {
    if (!window.TessaMsg || SYNC.mode !== "live") return;
    const dir = await staffDirectory();
    const normN_ = v => String(v || "").trim().replace(/\s+/g, " ").toLowerCase();
    const rec = dir.find(r => normN_(r.last) === normN_(s.last) && normN_(r.first) === normN_(s.first));
    const note = document.getElementById("saveMsg");
    if (!rec) { if (note) note.textContent += " (No email on file for " + s.first + " " + s.last + " — no notice sent.)"; return; }
    const title = "Your shift has been cancelled — " + s.event;
    const body = "Hi " + s.first + ", this shift has been cancelled — you no longer need to report for it:\n\n" + s.event + "\n" + shiftSummaryLine(s);
    const res = await TessaMsg.send({ recipients: [rec], kind: "alert", title, body, event: s.event, shiftId: s.shiftId, audienceLabel: s.first + " " + s.last });
    if (note) note.textContent += " · Cancellation sent to " + rec.name + " (inbox" + (res.emailed ? " + email" : "") + ").";
  } catch (e) { console.warn("shift cancel notice", e); const n = document.getElementById("saveMsg"); if (n) n.textContent += " ⚠ Cancellation notice to " + s.first + " " + s.last + " FAILED (" + e.message + ") — tell them directly."; }
}

async function onCancelShift(){
  const f = document.getElementById("shiftForm");
  const id = f.shiftId.value;
  const s = SHIFTS.find(x => x.shiftId === id);
  const btn = document.getElementById("cancelShiftBtn");
  const note = document.getElementById("saveMsg");
  if (!s || !btn) return;
  if (!btn.dataset.armed) {
    btn.dataset.armed = "1";
    btn.textContent = "Tap again to cancel — " + s.first + " " + s.last + " gets notified and the shift is erased";
    btn.style.background = "#e06c5c"; btn.style.color = "#fff";
    if (s.owed) note.textContent = "⚠ This shift is marked OWED (" + money(shiftDaily(s)) + "). Cancelling erases that row from Master Hours for good.";
    return;
  }
  btn.disabled = true; btn.textContent = "Cancelling…";
  try {
    await TowerSync.cancelShift(id);
    const i = SHIFTS.findIndex(x => x.shiftId === id);
    if (i >= 0) SHIFTS.splice(i, 1);
    note.textContent = "Cancelled: " + s.first + " " + s.last + " — " + s.event + " — erased from Master Hours.";
    await notifyShiftCancel(s);
    resetForm(); render();
  } catch (err) {
    note.textContent = "Cancel failed: " + err.message;
  } finally {
    btn.disabled = false; btn.style.background = ""; btn.style.color = "#e06c5c";
  }
}

async function initMessaging(){
  const aud = document.getElementById("msgAudience");
  if (!aud || !window.TessaMsg) return;
  const dir = await staffDirectory().catch(() => []);
  document.getElementById("msgPerson").innerHTML = dir.map(r => `<option value="${esc(r.email)}">${esc(r.name)}</option>`).join("");
  const events = [...new Set(SHIFTS.map(s => s.event).filter(Boolean))].sort();
  document.getElementById("msgEvent").innerHTML = events.map(ev => `<option>${esc(ev)}</option>`).join("");
  const zones = [...new Set(dir.flatMap(r => String(r.zone || "").split(",").map(z => z.trim()).filter(Boolean)))].sort();
  document.getElementById("msgZone").innerHTML = zones.length ? zones.map(z => `<option>${esc(z)}</option>`).join("") : '<option value="">(no zones set yet)</option>';
  aud.addEventListener("change", () => {
    document.getElementById("msgEventWrap").style.display = aud.value === "event" ? "" : "none";
    document.getElementById("msgZoneWrap").style.display = aud.value === "zone" ? "" : "none";
    document.getElementById("msgPersonWrap").style.display = aud.value === "person" ? "" : "none";
  });
  document.getElementById("msgSend").addEventListener("click", sendBroadcast);
  TessaMsg.watchSent(renderSentList);
}
async function sendBroadcast(){
  const status = document.getElementById("msgStatus");
  const title = document.getElementById("msgTitle").value.trim();
  const body = document.getElementById("msgBody").value.trim();
  if (!title || !body) { status.textContent = "Add a subject and a message first."; return; }
  const dir = await staffDirectory();
  const mode = document.getElementById("msgAudience").value;
  let recips = [], label = "";
  if (mode === "all") { recips = dir; label = "All staff"; }
  else if (mode === "zone") {
    const z = document.getElementById("msgZone").value;
    recips = z ? dir.filter(r => String(r.zone || "").split(",").map(x => x.trim().toLowerCase()).includes(z.toLowerCase())) : [];
    label = z + " zone";
  }
  else if (mode === "person") { const em = document.getElementById("msgPerson").value; recips = dir.filter(r => r.email === em); label = recips.length ? recips[0].name : ""; }
  else {
    const ev = document.getElementById("msgEvent").value;
    const keys = new Set(SHIFTS.filter(s => s.event === ev).map(s => (s.first + " " + s.last).toLowerCase()));
    recips = dir.filter(r => keys.has(r.name.toLowerCase())); label = ev + " crew";
  }
  if (!recips.length) { status.textContent = "No recipients found for that audience."; return; }
  const btn = document.getElementById("msgSend");
  btn.disabled = true; status.textContent = "Sending…";
  try {
    const res = await TessaMsg.send({ recipients: recips, kind: "broadcast", title, body, audienceLabel: label });
    status.textContent = "Sent to " + res.inboxed + " inboxes" + (res.emailed ? " + " + res.emailed + " emails" : "") + ".";
    document.getElementById("msgTitle").value = ""; document.getElementById("msgBody").value = "";
  } catch (e) { status.textContent = "Send failed: " + e.message; }
  btn.disabled = false;
}
/* Mini-card Messages line (Bismark, Dec 3): the box shows the latest
 * sent messages with their read status next to each — and a 🆕 on
 * anything sent in the last 24 hours. */
async function miniMessages_(rows){
  const top = (rows || []).slice(0, 5);
  if (!top.length) { setMiniInfo_("p-messages", "Nothing sent yet"); return; }
  const lines = [];
  for (const r of top) {
    let st = "";
    try {
      const seen = await TessaMsg.seenBy(r.id);
      if (!seen.length) st = " — no inbox copies";
      else {
        const read = seen.filter(x => x.read).length;
        st = " — read " + read + "/" + seen.length + (read < seen.length ? " · " + (seen.length - read) + " waiting" : " ✓");
      }
    } catch (e) {}
    const isNew = Date.now() - TessaMsg.when(r).getTime() < 24 * 3600 * 1000;
    const when = TessaMsg.when(r).toLocaleString("en-US", { month: "short", day: "numeric" });
    lines.push('<div class="mi-line">' + (isNew ? "🆕 " : "") + "<strong>" + esc(r.title || "(no subject)") + "</strong> → " + esc(r.audienceLabel || "") + " · " + when + st + "</div>");
  }
  setMiniInfo_("p-messages", lines.join(""));
}
function renderSentList(rows){
  const el = document.getElementById("sentList");
  if (!el) return;
  miniMessages_(rows);
  document.getElementById("msgCount").textContent = rows.length ? "(" + rows.length + " sent)" : "";
  el.innerHTML = rows.length ? rows.map(r =>
    `<div class="sent-row" data-id="${r.id}" style="border:1px solid var(--line);border-radius:8px;padding:8px 10px;cursor:pointer">
      <strong>${esc(r.title || "(no subject)")}</strong> <span style="color:#b8b8b8">→ ${esc(r.audienceLabel || "")} · ${(r.recipients || []).length} people · ${TessaMsg.when(r).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</span>
      <div class="seen" style="color:#b8b8b8;margin-top:4px"></div>
    </div>`).join("")
    : '<p style="color:#b8b8b8">Nothing sent yet.</p>';
  el.querySelectorAll(".sent-row").forEach(row => row.addEventListener("click", async () => {
    const box = row.querySelector(".seen");
    if (box.dataset.done) { box.textContent = ""; delete box.dataset.done; return; }
    box.textContent = "Checking…";
    try {
      const seen = await TessaMsg.seenBy(row.dataset.id);
      const read = seen.filter(x => x.read), unread = seen.filter(x => !x.read);
      box.textContent = "Read by " + read.length + "/" + seen.length + (unread.length ? " — waiting on: " + unread.map(x => x.name).join(", ") : " — everyone has seen it ✓");
    } catch (e) { box.textContent = "Could not load read state."; }
    box.dataset.done = "1";
  }));
}

/* ---------- Event chats (Phase 3, Step B) ----------
 * One chat per event, membership from the Master Hours roster;
 * the job address + dates are pinned at the top of the thread. */
let chatLoaded = false, chatUnsub = null, openChatId = null;
function eventGroups(){
  const byEvent = {};
  SHIFTS.forEach(s => { if (s.event) (byEvent[s.event] = byEvent[s.event] || []).push(s); });
  return Object.keys(byEvent).sort().map(ev => {
    const rows = byEvent[ev].slice().sort((a, b) => shiftDate(a) - shiftDate(b));
    const d0 = shiftDate(rows[0]), d1 = shiftDate(rows[rows.length - 1]);
    const datesLabel = d0.getTime() === d1.getTime()
      ? d0.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })
      : d0.toLocaleDateString("en-US", { month: "short", day: "numeric" }) + " – " + d1.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
    const crew = [...new Map(rows.map(s => [(s.first + " " + s.last).toLowerCase(), s])).values()];
    const addr = (rows.find(s => s.siteAddress) || {}).siteAddress || "";
    return { event: ev, datesLabel, crew, addr, first: rows[0], last: rows[rows.length - 1], rows };
  });
}
function pinnedHtml(p){
  if (!p) return "";
  const bits = [];
  if (p.address) bits.push('📍 <a href="https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(p.address) + '" target="_blank" rel="noopener" style="color:var(--gold)">' + esc(p.address) + "</a>");
  if (p.dates) bits.push("🗓 " + esc(p.dates));
  if (p.starts) bits.push("⏰ First shift: " + esc(p.starts));
  return bits.length ? '<div style="border:1px solid var(--gold);border-radius:8px;padding:8px 10px;margin-bottom:8px">' + bits.join("<br>") + "</div>" : "";
}
function postsHtml(posts, myEmail){
  return posts.length ? posts.map(p =>
    `<div style="border:1px solid var(--line);border-radius:8px;padding:8px 10px;${p.fromEmail === myEmail ? "border-left:4px solid var(--gold)" : ""}">
      <strong>${esc(p.fromName || p.fromEmail || "")}</strong> <span style="color:#b8b8b8">${TessaMsg.when(p).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</span>
      <div style="white-space:pre-wrap;margin-top:2px">${esc(p.text || "")}</div>
    </div>`).join("")
    : '<p style="color:#b8b8b8">No messages yet — say hello to the crew.</p>';
}
/* The panel starts EMPTY (Dec 1 2026): it lists only chats Bismark
 * has created, and the create picker offers upcoming events only —
 * nothing from Master Hours history is pre-loaded. */
let chatListUnsub = null, chatGroupsCache = [], chatByNameCache = {};
async function initChats(){
  const list = document.getElementById("chatList");
  if (!list || !window.TessaMsg) return;
  const me = (window.TowerAuth && TowerAuth.user && TowerAuth.user.email) || "bismark@traveleventstaffing.com";
  const dir = await staffDirectory().catch(() => []);
  const byName = {};
  dir.forEach(r => { byName[r.name.toLowerCase()] = r.email; });
  chatByNameCache = byName;
  if (chatListUnsub) chatListUnsub();
  chatListUnsub = TessaMsg.watchMyChats(me, chats => {
    window._myChatIds = chats.map(c => c.id);
    window._bossChats = {};
    chats.forEach(c => { window._bossChats[c.id] = c; });
    initIncomingFeed_(me);
    // Office DMs (kind "dm", v0.46.0) get their own list below —
    // the event list shows event chats only.
    const events = chats.filter(c => c.kind !== "dm");
    list.innerHTML = events.length ? events.map((c, i) =>
      `<button type="button" class="chat-open" data-i="${i}" style="text-align:left">${esc(c.event)} — ${esc(c.datesLabel || "")}</button>`).join("")
      : '<p style="color:#b8b8b8">No chats yet — create the first one when an event is coming up.</p>';
    list.querySelectorAll(".chat-open").forEach(btn => btn.addEventListener("click", () => openExistingChat(events[Number(btn.dataset.i)])));
    renderDmList_(chats.filter(c => c.kind === "dm"), me);
    fillChatPicker_();
  });
}
function fillChatPicker_(){
  const sel = document.getElementById("chatNewSel");
  if (!sel) return;
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const have = window._myChatIds || [];
  chatGroupsCache = eventGroups().filter(g =>
    shiftDate(g.last) >= today && !have.includes(TessaMsg.chatIdFor(g.event, g.datesLabel)));
  sel.innerHTML = chatGroupsCache.length
    ? chatGroupsCache.map((g, i) => `<option value="${i}">${esc(g.event)} — ${esc(g.datesLabel)} · ${g.crew.length} crew</option>`).join("")
    : `<option value="">No upcoming events</option>`;
  sel.disabled = !chatGroupsCache.length;
}
const chatNewBtnEl = document.getElementById("chatNewBtn");
if (chatNewBtnEl) chatNewBtnEl.addEventListener("click", async () => {
  const sel = document.getElementById("chatNewSel");
  const msg = document.getElementById("chatNewMsg");
  const g = chatGroupsCache[Number(sel.value)];
  if (!g) { msg.textContent = "No upcoming event to create a chat for."; return; }
  chatNewBtnEl.disabled = true; msg.textContent = "Creating…";
  try {
    await openEventChat(g, chatByNameCache);
    msg.textContent = "✓ Chat created for " + g.event + ".";
    initChats();
  } catch (e) { msg.textContent = "Couldn't create the chat (" + e.message + ")."; }
  chatNewBtnEl.disabled = false;
});
function openExistingChat(chat){
  const me = (window.TowerAuth && TowerAuth.user && TowerAuth.user.email) || "bismark@traveleventstaffing.com";
  openChatThread_(chat.id, chat.event + " — " + (chat.datesLabel || ""), chat.pinned, me);
}
/* Office Messages (v0.46.0): the staff DM threads, most recently
 * updated first, labeled with the staffer's name. Opening one
 * reuses the event-chat thread view — replies post as Bismark
 * with the gold edge, same as event chats. */
function dmWhen_(c){ const t = c && c.updatedAt; return (t && t.toDate) ? t.toDate() : new Date(0); }
function renderDmList_(dms, me){
  const el = document.getElementById("dmList");
  if (!el) return;
  const rows = dms.slice().sort((a, b) => dmWhen_(b) - dmWhen_(a));
  const nameOf = c => {
    const other = (c.members || []).find(e => e !== me) || "";
    return (c.memberNames && c.memberNames[other]) || other || "Staffer";
  };
  el.innerHTML = rows.length ? rows.map((c, i) =>
    `<button type="button" class="dm-open" data-i="${i}" style="text-align:left">📥 ${esc(nameOf(c))}</button>`).join("")
    : '<p style="color:#b8b8b8">No office messages yet — when a staffer writes from their portal, their thread appears here.</p>';
  el.querySelectorAll(".dm-open").forEach(btn => btn.addEventListener("click", () => {
    const c = rows[Number(btn.dataset.i)];
    openChatThread_(c.id, nameOf(c) + " — Office", null, me);
  }));
}
/* Incoming staff messages (v0.64.0, from T10): the Messages panel
 * shows the latest staff post from every chat and office DM, so a
 * staffer's message is never buried inside a chat Bismark has to
 * go hunting for. A gold dot marks posts newer than his last look;
 * tapping a row marks everything seen and opens that thread. */
let incomingStarted_ = false, feedPrimed_ = false;
const notifiedIds_ = new Set();
function initIncomingFeed_(me){
  if (incomingStarted_ || !window.TessaMsg || !TessaMsg.watchRecentPosts) return;
  incomingStarted_ = true;
  TessaMsg.watchRecentPosts(posts => {
    const box = document.getElementById("msgIncoming");
    if (!box) return;
    /* Pop-up push for genuinely new arrivals (v0.64.1 — Bismark:
     * a notification that pops up, NEVER a text message). The
     * first snapshot only primes the set, so history never bursts;
     * after that, any staff post from the last 3 minutes that we
     * have not notified fires ONE push banner to his devices via
     * the same alertBoss leg as job-acceptance alerts. */
    const nowMs = Date.now();
    if (notifiedIds_.size > 500) notifiedIds_.clear();
    posts.forEach(p => {
      if (!p.chatId || !p.fromEmail || p.fromEmail === me || notifiedIds_.has(p.id)) return;
      notifiedIds_.add(p.id);
      if (!feedPrimed_) return;
      if (nowMs - TessaMsg.when(p).getTime() > 3 * 60 * 1000) return;
      const c = (window._bossChats || {})[p.chatId] || {};
      const label = c.kind === "dm" ? "Office" : (c.event || "Chat");
      if (TessaMsg.alertBoss) TessaMsg.alertBoss("💬 " + (p.fromName || p.fromEmail) + " · " + label, String(p.text || "").slice(0, 120)).catch(() => {});
    });
    feedPrimed_ = true;
    const seen = Number(localStorage.getItem("tesBossMsgSeen") || 0);
    const latest = {};
    posts.forEach(p => {
      if (!p.chatId || !p.fromEmail || p.fromEmail === me) return;
      const t = TessaMsg.when(p).getTime();
      if (!latest[p.chatId] || t > latest[p.chatId].t) latest[p.chatId] = { p, t };
    });
    const rows = Object.keys(latest).map(k => latest[k]).sort((a, b) => b.t - a.t).slice(0, 8);
    if (!rows.length) { box.innerHTML = ""; return; }
    box.innerHTML = '<h3 style="color:var(--gold);margin:0 0 8px">📥 Incoming staff messages</h3>' + rows.map(({ p, t }) => {
      const c = (window._bossChats || {})[p.chatId] || {};
      const label = c.kind === "dm" ? "Office" : (c.event || "Chat");
      return `<button type="button" class="incoming-row" data-chat="${p.chatId}" style="display:block;width:100%;text-align:left;margin-bottom:6px">
        ${t > seen ? "🟡 " : ""}<strong>${esc(p.fromName || p.fromEmail)}</strong> · ${esc(label)}
        <span style="color:#b8b8b8">${new Date(t).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</span>
        <div style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(String(p.text || "").slice(0, 90))}</div>
      </button>`;
    }).join("");
    box.querySelectorAll(".incoming-row").forEach(btn => btn.addEventListener("click", () => {
      localStorage.setItem("tesBossMsgSeen", String(Date.now()));
      const c = (window._bossChats || {})[btn.dataset.chat];
      const panel = document.getElementById("p-chats");
      if (panel) openPanelModal(panel);
      if (!c) return;
      if (c.kind === "dm") {
        const other = (c.members || []).find(e => e !== me) || "";
        const nm = (c.memberNames && c.memberNames[other]) || other || "Staffer";
        openChatThread_(c.id, nm + " — Office", null, me);
      } else openExistingChat(c);
    }));
  });
}
function openChatThread_(chatId, title, pinned, me){
  openChatId = chatId;
  document.getElementById("chatTitle").textContent = title;
  document.getElementById("chatPinned").innerHTML = pinnedHtml(pinned);
  document.getElementById("chatThread").style.display = "";
  if (chatUnsub) chatUnsub();
  chatUnsub = TessaMsg.watchPosts(openChatId, posts => {
    const box = document.getElementById("chatPosts");
    box.innerHTML = postsHtml(posts, me);
    box.scrollTop = box.scrollHeight;
  });
  const send = async () => {
    const inp = document.getElementById("chatInput");
    const text = inp.value.trim();
    if (!text || !openChatId) return;
    inp.value = "";
    try { await TessaMsg.post(openChatId, me, "Bismark Navas", text); } catch (e) { inp.value = text; }
  };
  document.getElementById("chatSend").onclick = send;
  document.getElementById("chatInput").onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); send(); } };
}
async function openEventChat(g, byName){
  const me = (window.TowerAuth && TowerAuth.user && TowerAuth.user.email) || "bismark@traveleventstaffing.com";
  const members = [me], memberNames = { [me]: "Bismark Navas" };
  g.crew.forEach(s => {
    const em = byName[(s.first + " " + s.last).toLowerCase()];
    if (em && !members.includes(em)) { members.push(em); memberNames[em] = s.first + " " + s.last; }
  });
  const pinned = { address: g.addr, dates: g.datesLabel, starts: window.TZHelp.range(g.first, false) };
  openChatId = await TessaMsg.ensureChat({ event: g.event, datesLabel: g.datesLabel, members, memberNames, pinned });
  openChatThread_(openChatId, g.event + " — " + g.datesLabel, pinned, me);
}

/* ---------- Job Offers (Phase 3, Step C — v0.48.0) ----------
 * Bismark posts an open job to targeted staff; they Accept or
 * Decline in the portal (jobOffers/{id}/responses/{email}); the
 * answers land here live. v0.54.0 (Bismark's rule): acceptance
 * itself creates the shift — the portal calls the endpoint's
 * offerShift action, which writes the green Master Hours row under
 * a deterministic Shift ID; the response doc carries that ID and
 * this panel shows "On the schedule ✓". Assign remains as the
 * manual path for offers accepted before the automation (it uses
 * the same deterministic Shift ID, so it can never duplicate the
 * auto-created row) and fires the usual "You've been scheduled"
 * alert. The offer doc's `assigned` array tracks who has been
 * assigned so nobody gets the same shift twice.
 * v0.49.0 adds core-first rounds: with "Core staff first" on, a
 * group offer goes to the audience's core staff only (tier 1,
 * flagged in the Staff Logins sheet's Core column); "Blast to
 * everyone else" on the offer widens it to the full audience
 * (tier 2). The portal needs no change — its offers watcher keys
 * on `targets`, so non-core staff never see a tier-1 offer. */
let offersLoaded = false, cancelsLoaded = false, bossCalLoaded = false, OFFERS = [], OFFER_RESP = {}, OFFER_UNSUBS = {}, OFFER_OPEN = new Set(), OFFER_MSG = {};

/* Boss calendar (v0.54.0): Bismark's own "Connect calendar" — the
 * endpoint's mycal hands the admin a boss feed carrying EVERY
 * staffer's shifts, so an accepted job shows on his calendar too.
 * Same neutral pattern as the portal: one Connect button, then
 * Google and Apple side by side. */
async function setupBossCal_(){
  const wrap = document.getElementById("bossCalWrap");
  if (!wrap || typeof TowerSync === "undefined" || !TowerSync.mycal) return;
  try {
    const res = await TowerSync.mycal();
    if (!res || !res.ok || !res.boss || !res.feedUrl) return;
    const feed = String(res.feedUrl);
    document.getElementById("bossCalGoogle").href = "https://calendar.google.com/calendar/r?cid=" + encodeURIComponent(feed);
    document.getElementById("bossCalApple").href = feed.replace(/^https?:\/\//i, "webcal://");
    wrap.style.display = "";
    document.getElementById("bossCalConnect").addEventListener("click", () => {
      const ch = document.getElementById("bossCalChoices");
      if (ch) ch.style.display = ch.style.display === "none" ? "" : "none";
    });
  } catch (e) { /* endpoint not redeployed yet — block stays hidden */ }
}

/* Boss acceptance alert (v0.54.0): a NEW "accepted" response on a
 * watched offer fires a push to Bismark's own devices (via
 * TessaMsg.alertBoss — no email, no Slack) and pins a gold line at
 * the top of this panel. The first snapshot of each offer is the
 * baseline, so old answers never re-alert. */
function bossAlertAccept_(offer, resp){
  const who = resp.name || resp.email || "A staffer";
  const what = (offer.event || "") + " · " + (offer.dateLabel || offer.dateISO || "") + " · " + (offer.job || "");
  if (window.TessaMsg && TessaMsg.alertBoss) TessaMsg.alertBoss("Job offer — first in line: " + (offer.event || "TES"), who + " applied: " + what + " — approve from the queue").catch(() => {});
  const box = document.getElementById("bossAlerts");
  if (box) {
    box.style.display = "";
    const line = document.createElement("div");
    line.innerHTML = "🔔 <strong>" + esc(who) + "</strong> applied for <strong>" + esc(offer.event || "") + "</strong> · " + esc(offer.dateLabel || offer.dateISO || "") + " · " + esc(offer.job || "") + ' <span style="color:#7fc97f">— in the queue, approve in order</span>';
    box.prepend(line);
  }
}
/* Job Offers person picker (v0.57.0) — see initOffers. */
let OFF_DIR = [];
function renderOffPersonDrop(){
  const drop = document.getElementById("offPersonDrop");
  const inp = document.getElementById("offPerson");
  if (!drop || !inp) return;
  const q = inp.value.trim().toLowerCase();
  const matches = OFF_DIR.filter(r => r.name.toLowerCase().includes(q)).slice(0, 40);
  drop.innerHTML = matches.length ? matches.map(r =>
    `<div onmousedown="offPersonChoose('${r.email.replace(/'/g, "\\'")}','${r.name.replace(/'/g, "\\'")}')" style="padding:10px 12px;cursor:pointer;border-bottom:1px solid var(--line)">${esc(r.name)}${r.zone ? ` <span style="color:#b8b8b8;font-size:.85em">· ${esc(r.zone)}</span>` : ""}</div>`).join("")
    : '<div style="padding:10px 12px;color:#b8b8b8">No one matches that name.</div>';
}
function offPersonChoose(email, name){
  const inp = document.getElementById("offPerson");
  if (inp) { inp.value = name; inp.dataset.email = email; }
  const drop = document.getElementById("offPersonDrop");
  if (drop) drop.style.display = "none";
}
const OFFER_CITY_TZ = { "Los Angeles": "America/Los_Angeles", "San Francisco": "America/Los_Angeles" };
async function initOffers(){
  loadRates_();
  const panel = document.getElementById("p-offers");
  if (!panel || !window.TessaMsg) return;
  const dir = await staffDirectory().catch(() => []);
  // v0.57.0 (Bismark, T6): the person picker is a custom bubble —
  // the v0.54 datalist did nothing on iOS and its options showed
  // emails. Same pattern as the View As picker: tap to scroll
  // everyone, type to narrow, NAMES ONLY (zone as small gray text).
  // A pick stores the email in the input's dataset — read by
  // sendOffer, never displayed.
  OFF_DIR = dir;
  const pInp = document.getElementById("offPerson");
  const pDrop = document.getElementById("offPersonDrop");
  if (pInp && pDrop) {
    const showPicker = () => { renderOffPersonDrop(); pDrop.style.display = ""; };
    pInp.addEventListener("focus", showPicker);
    pInp.addEventListener("input", () => { pInp.dataset.email = ""; showPicker(); });
    pInp.addEventListener("blur", () => { setTimeout(() => { pDrop.style.display = "none"; }, 150); });
  }
  const zones = [...new Set(dir.flatMap(r => String(r.zone || "").split(",").map(z => z.trim()).filter(Boolean)))].sort();
  document.getElementById("offZone").innerHTML = zones.length ? zones.map(z => `<option>${esc(z)}</option>`).join("") : '<option value="">(no zones set yet)</option>';
  const aud = document.getElementById("offAudience");
  const syncOfferAudience_ = () => {
    document.getElementById("offZoneWrap").style.display = aud.value === "zone" ? "" : "none";
    document.getElementById("offPersonWrap").style.display = aud.value === "person" ? "" : "none";
    // "Core staff first" only makes sense for a group audience —
    // a one-person offer already names its only recipient.
    document.getElementById("offCoreWrap").style.display = aud.value === "person" ? "none" : "";
  };
  aud.addEventListener("change", syncOfferAudience_);
  syncOfferAudience_();
  document.getElementById("offSend").addEventListener("click", sendOffer);
  document.getElementById("offersList").addEventListener("click", onOfferListClick);
  TessaMsg.watchAllOffers(rows => {
    OFFERS = rows;
    OFFERS.forEach(o => {
      if (!OFFER_UNSUBS[o.id]) OFFER_UNSUBS[o.id] = TessaMsg.watchOfferResponses(o.id, resp => {
        const before = OFFER_RESP[o.id];
        OFFER_RESP[o.id] = resp;
        if (before) {
          const known = new Set(before.map(r => String(r.email || "").toLowerCase() + ":" + r.response));
          resp.forEach(r => {
            const key = String(r.email || "").toLowerCase() + ":" + r.response;
            if (!known.has(key) && r.response === "accepted") bossAlertAccept_(o, r);
          });
        }
        renderOffers();
      });
    });
    renderOffers();
  });
}
/* The staff-facing offer message text — built from the offer doc
 * fields so the initial send and a later core-first blast read
 * exactly the same. Plain local times, no time-zone labels. */
/* Offer time parse (v0.60.0): "10am", "10:00 AM", "3pm" — minutes
 * optional, the same tolerance the endpoint learned in BUG-014. */
function offerMins_(t){
  const m = String(t || "").trim().match(/^(\d{1,2})(?::(\d{2}))?\s*([aApP])[mM]$/);
  if (!m) return null;
  let h = Number(m[1]) % 12;
  if (m[3].toLowerCase() === "p") h += 12;
  return h * 60 + Number(m[2] || 0);
}
/* Per-person offer pay (v0.66.0 — Bismark: pay lives on the Rates
 * tab, never on the offer). Resolution for a staffer + position:
 * their Rates row for that position, else their default row (blank
 * Position), else no rate on file. A row's pay: an hourly Rate, or
 * a Flat Rate, or both — flat covers the first 4 hours and the
 * hourly rate applies past 4 (Lisa's structure). Name matching
 * tolerates Last/First order — the Rates tab has entries both ways. */
let RATES_CACHE = null;
async function loadRates_(){
  if (RATES_CACHE) return RATES_CACHE;
  try { RATES_CACHE = await TowerSync.getRates() || []; } catch (e) { RATES_CACHE = []; }
  const dl = document.getElementById("offPositions");
  if (dl && !dl.dataset.done) {
    dl.dataset.done = "1";
    [...new Set(RATES_CACHE.map(r => String(r.position || "").trim()).filter(Boolean))].sort()
      .forEach(p => { const o = document.createElement("option"); o.value = p; dl.appendChild(o); });
  }
  return RATES_CACHE;
}
function resolvePay_(rows, first, last, job){
  const key = s => String(s || "").trim().toLowerCase();
  const mine = (rows || []).filter(r => (key(r.first) + " " + key(r.last)) === (key(first) + " " + key(last)) || (key(r.last) + " " + key(r.first)) === (key(first) + " " + key(last)));
  if (!mine.length) return null;
  const j = key(job);
  const row = mine.find(r => key(r.position) && key(r.position) === j)
    || mine.find(r => key(r.position) && j && j.indexOf(key(r.position)) >= 0)
    || mine.find(r => !key(r.position));
  if (!row) return null;
  const rate = Number(row.rate) || 0, flat = Number(row.flatRate) || 0;
  if (!rate && !flat) return null;
  return { rate, flat };
}
function payTotal_(pay, hrs){
  if (!pay || hrs == null) return null;
  if (pay.flat && pay.rate) return Math.round((pay.flat + pay.rate * Math.max(0, hrs - 4)) * 100) / 100;
  if (pay.flat) return pay.flat;
  return Math.round(pay.rate * hrs * 100) / 100;
}
function payLine_(pay, hrs){
  const money = n => "$" + Number(n).toLocaleString("en-US", { maximumFractionDigits: 2 });
  if (!pay) return "Pay: your rate for this job will be confirmed by the office.";
  if (pay.flat && pay.rate) {
    let s = "Pay: " + money(pay.flat) + " flat for the first 4 hours, then $" + pay.rate + "/hr";
    const t = payTotal_(pay, hrs); if (t != null) s += " — " + money(t) + " for the shift";
    return s;
  }
  if (pay.flat) return "Pay: " + money(pay.flat) + " flat for the shift";
  let s = "Rate: $" + pay.rate + "/hr";
  const t = payTotal_(pay, hrs); if (t != null) s += " — " + money(t) + " for the shift";
  return s;
}
function offerMessageBody_(o, pay){
  const timeLine = (o.startText === "TBD" && o.endText === "TBD") ? "Time TBD" : o.startText + " – " + o.endText;
  const sm = offerMins_(o.startText), em = offerMins_(o.endText);
  let hrs = null;
  if (sm != null && em != null && em > sm) hrs = Math.round(((em - sm) / 60) * 100) / 100;
  let body = "You have a new job offer from Travel Event Staffing.\n\n" + o.event + "\n" + o.dateLabel + " · " + timeLine + (hrs ? " (" + hrs + (hrs === 1 ? " hour" : " hours") + ")" : "") + "\nJob: " + o.job + (o.city ? " · " + o.city : "");
  if (pay !== undefined) {
    body += "\n" + payLine_(pay, hrs);
  } else if (o.rate != null) {
    body += "\nRate: $" + o.rate + "/hr";
    if (hrs) body += " — $" + (Math.round(o.rate * hrs * 100) / 100).toLocaleString("en-US", { maximumFractionDigits: 2 }) + " for the shift";
  }
  if (o.address) body += "\n📍 " + o.address;
  if (o.notes) body += "\n" + o.notes;
  body += "\n\nHow it works:\n• Tap Accept in your portal to join the line — first come, first served.\n• Bismark approves from the queue in order; you\u2019ll get an alert when you\u2019re approved and the shift lands on your schedule.\n• If the position fills, you\u2019ll get a \u201cposition filled\u201d pop-up. Can\u2019t make it? Tap Decline.\n\nQuestions? Message the office right from your portal.";
  return body;
}
/* Licensed-guide flag (Dec 15, 2026): Staff Logins col O via the
 * endpoint; until that deploy lands, a Rates-tab "Tour Guide"
 * position row counts as licensed so the filter works today. */
async function licensedGuideEmails_(dir){
  const set = new Set((dir || []).filter(r => r.licensedGuide).map(r => String(r.email).toLowerCase()));
  const rows = await loadRates_();
  const key = x => String(x || "").trim().toLowerCase();
  (rows || []).filter(r => key(r.position).indexOf("guide") >= 0).forEach(r => {
    const a = key(r.first) + " " + key(r.last), b = key(r.last) + " " + key(r.first);
    (dir || []).forEach(d => { const n = key(d.first) + " " + key(d.last); if (n === a || n === b) set.add(String(d.email).toLowerCase()); });
  });
  return set;
}
function respTime_(r){ const t = r && r.at; if (!t) return 0; if (t.seconds) return t.seconds * 1000; const d = new Date(t); return isNaN(d) ? 0 : d.getTime(); }
function queueOf_(offerId){ return (OFFER_RESP[offerId] || []).filter(r => r.response === "accepted").slice().sort((a, b) => respTime_(a) - respTime_(b)); }
async function sendOffer(){
  const status = document.getElementById("offStatus");
  const event = document.getElementById("offEvent").value.trim();
  const dateISO = document.getElementById("offDate").value;
  const job = document.getElementById("offJob").value.trim();
  if (!event || !dateISO || !job) { status.textContent = "Add an event, a date, and a job first."; status.style.color = "#e06c5c"; return; }
  const dir = await staffDirectory();
  const mode = document.getElementById("offAudience").value;
  let audience = [], label = "", zoneVal = "";
  if (mode === "all") { audience = dir; label = "All staff"; }
  else if (mode === "zone") {
    zoneVal = document.getElementById("offZone").value;
    audience = zoneVal ? dir.filter(r => String(r.zone || "").split(",").map(x => x.trim().toLowerCase()).includes(zoneVal.toLowerCase())) : [];
    label = zoneVal + " zone";
  }
  else { const pEl = document.getElementById("offPerson"); const picked = (pEl.dataset.email || "").toLowerCase(); const typed = pEl.value.trim().toLowerCase(); audience = dir.filter(r => (picked && r.email.toLowerCase() === picked) || r.name.toLowerCase() === typed || r.email.toLowerCase() === typed); label = audience.length ? audience[0].name : ""; }
  if (!audience.length) { status.textContent = "No recipients found for that audience."; status.style.color = "#e06c5c"; return; }
  /* Position filter (Dec 15, 2026): licensed tour guides only —
   * combined with the area/zone above, so only licensed guides IN
   * the area get the alert. One-person offers are never filtered. */
  const positionFilter = mode !== "person" && document.getElementById("offPositionFilter") ? document.getElementById("offPositionFilter").value : "";
  if (positionFilter === "licensedGuide") {
    const lic = await licensedGuideEmails_(dir);
    audience = audience.filter(r => lic.has(String(r.email).toLowerCase()));
    label += " · licensed tour guides";
    if (!audience.length) { status.textContent = "No licensed tour guides in that area yet — flag them in Staff Logins (Licensed Guide column) or add a Tour Guide rate on the Rates tab."; status.style.color = "#e06c5c"; return; }
  }
  /* Core-first (v0.49.0): with the toggle on, a group offer goes
   * to the audience's core staff only (tier 1); Bismark can blast
   * it to everyone else later from the offers list. The flags come
   * from the Staff Logins sheet's Core column via the endpoint —
   * until that deploy lands nobody reads as core, so a core-first
   * send lands on this guard, by design. */
  const coreFirst = mode !== "person" && document.getElementById("offCoreFirst").checked;
  let recips = audience;
  if (coreFirst) {
    recips = audience.filter(r => r.core);
    if (!recips.length) {
      status.textContent = "No core staff in this group yet — mark them in the Staff Logins sheet (Core column), or turn off 'Core staff first'.";
      status.style.color = "#e06c5c";
      return;
    }
  }
  const city = document.getElementById("offCity").value;
  const startText = document.getElementById("offStart").value.trim() || "TBD";
  const endText = document.getElementById("offEnd").value.trim() || "TBD";
  const spots = Math.max(1, parseInt(document.getElementById("offSpots").value, 10) || 1);
  const address = document.getElementById("offAddress").value.trim();
  const notes = document.getElementById("offNotes").value.trim();
  const d = new Date(dateISO + "T12:00:00");
  const dateLabel = d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric" });
  const targetNames = {};
  recips.forEach(r => { targetNames[r.email] = r.name; });
  /* v0.66.0: pay is resolved per person from the Rates tab for
   * this job/position and stored on the offer as payByEmail — the
   * offer itself carries no rate. Anyone with no rate on file is
   * named in the status line so Bismark can fill the Rates tab. */
  const rateRows = await loadRates_();
  const payByEmail = {}, noRate = [];
  recips.forEach(r => {
    const p = resolvePay_(rateRows, r.first, r.last, job);
    if (p) payByEmail[String(r.email).toLowerCase()] = p; else noRate.push(r.name);
  });
  const data = { event, dateISO, dateLabel, startText, endText, job, city,
    zone: mode === "zone" ? zoneVal : city, rate: null, payByEmail, spots, address, notes,
    targets: recips.map(r => r.email), targetNames, audienceLabel: label,
    audienceMode: mode, audienceZone: mode === "zone" ? zoneVal : "",
    coreFirst, tier: coreFirst ? 1 : 2, positionFilter,
    status: "open", assigned: [], createdBy: "bismark@traveleventstaffing.com" };
  const btn = document.getElementById("offSend");
  btn.disabled = true; status.textContent = "Sending…"; status.style.color = "#b8b8b8";
  try {
    const offerId = await TessaMsg.createOffer(data);
    const bodyByEmail = {};
    recips.forEach(r => { bodyByEmail[String(r.email).toLowerCase()] = offerMessageBody_(data, payByEmail[String(r.email).toLowerCase()] || null); });
    const res = await TessaMsg.send({ recipients: recips, kind: "offer", title: "New job offer — " + event, body: offerMessageBody_(data), bodyByEmail, event, offerId, audienceLabel: label });
    status.textContent = "Offer sent to " + res.inboxed + " inboxes" + (res.emailed ? " + " + res.emailed + " emails" : "") + "."
      + (noRate.length ? " ⚠ No rate on file for " + noRate.join(", ") + " — their offer says pay will be confirmed by the office. Add their rate on the Rates tab." : "");
    status.style.color = noRate.length ? "#e8c05c" : "#7fc97f";
    ["offEvent", "offJob", "offStart", "offEnd", "offAddress", "offNotes"].forEach(id => { document.getElementById(id).value = ""; });
    document.getElementById("offSpots").value = "1";
  } catch (e) { status.textContent = "Offer failed: " + e.message; status.style.color = "#e06c5c"; }
  btn.disabled = false;
}
function renderOffers(){
  const el = document.getElementById("offersList");
  if (!el) return;
  const open = OFFERS.filter(o => o.status !== "closed").length;
  document.getElementById("offCount").textContent = OFFERS.length ? "(" + open + " open)" : "";
  const openOffers = OFFERS.filter(o => o.status !== "closed");
  if (!openOffers.length) setMiniInfo_("p-offers", "No offers out right now");
  else {
    const lines = openOffers.slice(0, 4).map(o => {
      const resp = OFFER_RESP[o.id] || [];
      const acc = resp.filter(r => r.response === "accepted").length;
      const waiting = Math.max(0, (o.targets || []).length - resp.length);
      return '<div class="mi-line"><strong>' + esc(o.event || "") + "</strong> · " + esc(o.job || "") + " · " + esc(o.dateLabel || o.dateISO || "") + " — 🧍 " + acc + " in line · … " + waiting + " waiting</div>";
    });
    if (openOffers.length > 4) lines.push("<div>+" + (openOffers.length - 4) + " more offers out</div>");
    setMiniInfo_("p-offers", lines.join(""));
  }
  el.innerHTML = OFFERS.length ? OFFERS.map(o => {
    const resp = OFFER_RESP[o.id] || [];
    const acc = queueOf_(o.id);
    const dec = resp.filter(r => r.response === "declined");
    const answered = new Set(resp.map(r => String(r.email || "").toLowerCase()));
    const waiting = (o.targets || []).filter(em => !answered.has(String(em).toLowerCase()));
    const assigned = new Set((o.assigned || []).map(e => String(e).toLowerCase()));
    const nameOf = em => (o.targetNames && o.targetNames[em]) || em;
    const tierBadge = o.coreFirst ? ((o.tier || 1) === 1 ? ' · <span style="color:var(--gold-light)">Core round</span>' : ' · <span style="color:var(--gold-light)">Blasted to all</span>') : "";
    let html = `<div style="border:1px solid var(--line);border-radius:8px;padding:8px 10px">
      <div class="offer-head" data-id="${o.id}" style="cursor:pointer">
        <strong>${esc(o.event || "")}</strong> <span style="color:#b8b8b8">${esc(o.dateLabel || o.dateISO || "")} · ${esc(o.job || "")}${o.city ? " · " + esc(o.city) : ""} → ${esc(o.audienceLabel || "")} · ${o.spots || 1} spot${(o.spots || 1) === 1 ? "" : "s"} · ${o.status === "closed" ? "closed" : "open"}${tierBadge}</span>
        <div style="color:#b8b8b8;margin-top:4px">🧍 ${acc.length} in line · ✓ ${(o.assigned || []).length}/${o.spots || 1} approved${o.status === "filled" ? ' · <span style="color:#e8c05c">Position filled</span>' : ""} · ✗ ${dec.length} declined · … ${waiting.length} waiting</div>
      </div>`;
    if (OFFER_OPEN.has(o.id)) {
      html += '<div style="margin-top:8px;display:grid;gap:6px">';
      if (acc.length) html += '<div style="color:var(--gold-light);font-weight:600">Queue — first come, first served</div>' + acc.map((r, qi) => {
        const em = String(r.email || "").toLowerCase();
        const when = respTime_(r) ? new Date(respTime_(r)).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "";
        return `<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><span style="color:var(--gold-light);font-weight:700">#${qi + 1}</span> <strong>${esc(r.name || nameOf(r.email))}</strong>${when ? `<span style="color:#b8b8b8;font-size:.85em">applied ${esc(when)}</span>` : ""}` +
          (assigned.has(em) || r.shiftId ? '<span style="color:#7fc97f">— Approved ✓ on the schedule</span>'
            : (o.status === "filled" ? '<span style="color:#e8c05c">— Position filled</span>'
            : `<button type="button" class="small offer-assign" data-offer="${o.id}" data-email="${esc(r.email)}">Approve</button>`)) + "</div>";
      }).join("");
      if (dec.length) html += dec.map(r => `<div><span style="color:#e06c5c">✗ Declined</span> <strong>${esc(r.name || nameOf(r.email))}</strong></div>`).join("");
      if (waiting.length) html += `<div style="color:#b8b8b8">Waiting on: ${waiting.map(nameOf).map(esc).join(", ")}</div>`;
      if (OFFER_MSG[o.id]) html += `<div style="color:${OFFER_MSG[o.id].indexOf("✓") === 0 ? "#7fc97f" : "#e06c5c"}">${esc(OFFER_MSG[o.id])}</div>`;
      if (o.status !== "closed") {
        html += "<div>";
        if (o.coreFirst && (o.tier || 1) === 1) html += `<button type="button" class="small offer-blast" data-offer="${o.id}">Blast to everyone else</button> `;
        html += `<button type="button" class="small ghost offer-close" data-offer="${o.id}">Close offer</button></div>`;
      }
      html += "</div>";
    }
    return html + "</div>";
  }).join("") : '<p style="color:#b8b8b8">No offers yet — post the first one above.</p>';
}
async function onOfferListClick(ev){
  const head = ev.target.closest(".offer-head");
  if (head) {
    const id = head.dataset.id;
    if (OFFER_OPEN.has(id)) OFFER_OPEN.delete(id); else OFFER_OPEN.add(id);
    renderOffers();
    return;
  }
  const assignBtn = ev.target.closest(".offer-assign");
  if (assignBtn) { assignFromOffer_(assignBtn); return; }
  const blastBtn = ev.target.closest(".offer-blast");
  if (blastBtn) {
    // Two-tap, same pattern as Close offer: first tap arms.
    if (!blastBtn.dataset.armed) {
      blastBtn.dataset.armed = "1";
      const orig = blastBtn.textContent;
      blastBtn.textContent = "Tap again to blast";
      setTimeout(() => { if (blastBtn.isConnected) { delete blastBtn.dataset.armed; blastBtn.textContent = orig; } }, 6000);
      return;
    }
    delete blastBtn.dataset.armed;
    blastOffer_(blastBtn);
    return;
  }
  const closeBtn = ev.target.closest(".offer-close");
  if (closeBtn) {
    // Two-tap, same as Mark paid / expense review: first tap arms.
    if (!closeBtn.dataset.armed) {
      closeBtn.dataset.armed = "1";
      const orig = closeBtn.textContent;
      closeBtn.textContent = "Tap again to close";
      setTimeout(() => { if (closeBtn.isConnected) { delete closeBtn.dataset.armed; closeBtn.textContent = orig; } }, 6000);
      return;
    }
    closeBtn.disabled = true;
    try { await TessaMsg.closeOffer(closeBtn.dataset.offer); }
    catch (e) { closeBtn.disabled = false; delete closeBtn.dataset.armed; closeBtn.textContent = "Close offer"; }
  }
}
/* Core-first blast (v0.49.0): widen a tier-1 offer to its full
 * audience. The audience is recomputed from the CURRENT directory
 * (zone membership and the roster may have changed since the core
 * round), anyone already targeted is skipped, the doc's targets
 * widen FIRST (so the new people's portals can show the offer),
 * and only the new people get the inbox message. */
async function blastOffer_(btn){
  const offer = OFFERS.find(o => o.id === btn.dataset.offer);
  if (!offer || !offer.coreFirst || (offer.tier || 1) !== 1) return;
  btn.disabled = true; btn.textContent = "Blasting…";
  try {
    const dir = await staffDirectory();
    let full = [];
    if (offer.audienceMode === "all") full = dir;
    else if (offer.audienceMode === "zone") {
      const z = String(offer.audienceZone || "").toLowerCase();
      full = z ? dir.filter(r => String(r.zone || "").split(",").map(x => x.trim().toLowerCase()).includes(z)) : [];
    }
    if (offer.positionFilter === "licensedGuide") {
      const lic = await licensedGuideEmails_(dir);
      full = full.filter(r => lic.has(String(r.email).toLowerCase()));
    }
    const have = new Set((offer.targets || []).map(e => String(e).toLowerCase()));
    const fresh = full.filter(r => !have.has(String(r.email).toLowerCase()));
    const targets = (offer.targets || []).slice();
    const targetNames = Object.assign({}, offer.targetNames || {});
    fresh.forEach(r => { targets.push(r.email); targetNames[r.email] = r.name; });
    const rateRowsB = await loadRates_();
    const payByEmailB = Object.assign({}, offer.payByEmail || {});
    fresh.forEach(r => { const p = resolvePay_(rateRowsB, r.first, r.last, offer.job); if (p) payByEmailB[String(r.email).toLowerCase()] = p; });
    await TessaMsg.blastOffer(offer.id, targets, targetNames, payByEmailB);
    if (fresh.length) {
      const bodyByEmail = {};
      fresh.forEach(r => { bodyByEmail[String(r.email).toLowerCase()] = offerMessageBody_(offer, payByEmailB[String(r.email).toLowerCase()] || null); });
      await TessaMsg.send({ recipients: fresh, kind: "offer", title: "New job offer — " + offer.event,
        body: offerMessageBody_(offer), bodyByEmail, event: offer.event, offerId: offer.id, audienceLabel: offer.audienceLabel });
    }
    OFFER_MSG[offer.id] = fresh.length
      ? "✓ Blasted to " + fresh.length + " more staff."
      : "✓ Blasted — everyone in this group already had the offer.";
  } catch (e) {
    OFFER_MSG[offer.id] = "Blast failed: " + e.message;
  }
  renderOffers();
}
function offerParseMins_(str){
  const m = String(str || "").trim().match(/^(\d{1,2}):(\d{2})\s*([AP]M)?$/i);
  if (!m) return null;
  let h = Number(m[1]) % 12;
  if (m[3] && m[3].toUpperCase() === "PM") h += 12;
  return h * 60 + Number(m[2]);
}
async function assignFromOffer_(btn){
  const offer = OFFERS.find(o => o.id === btn.dataset.offer);
  if (!offer) return;
  const email = btn.dataset.email;
  btn.disabled = true; btn.textContent = "Assigning…";
  try {
    const dir = await staffDirectory();
    const rec = dir.find(r => r.email.toLowerCase() === String(email).toLowerCase());
    const resp = (OFFER_RESP[offer.id] || []).find(r => String(r.email || "").toLowerCase() === String(email).toLowerCase());
    const first = rec ? rec.first : ((resp && resp.name) || (offer.targetNames || {})[email] || email).split(" ")[0];
    const last = rec ? rec.last : (((resp && resp.name) || (offer.targetNames || {})[email] || "").split(" ").slice(1).join(" "));
    const d = new Date(offer.dateISO + "T12:00:00");
    const start = offer.startText === "TBD" ? "" : (offer.startText || "");
    const end = offer.endText === "TBD" ? "" : (offer.endText || "");
    const sm = offerParseMins_(start), em = offerParseMins_(end);
    let hours = 0;
    if (sm != null && em != null) { let diff = em - sm; if (diff <= 0) diff += 24 * 60; hours = Math.round((diff / 60) * 100) / 100; }
    // v0.54.0: the SAME deterministic Shift ID the endpoint's
    // offerShift action uses, so Assign after an auto-created
    // shift updates that row instead of creating a duplicate.
    const payA = (offer.payByEmail || {})[String(email).toLowerCase()] || null;
    const totA = payTotal_(payA, hours);
    const effRate = payA ? (hours > 0 && totA != null ? Math.round((totA / hours) * 10000) / 10000 : (payA.rate || 0)) : (offer.rate || 0);
    const shift = { shiftId: "TES-OFFER-" + offer.id + "-" + String(email).toLowerCase().split("@")[0].replace(/[^a-z0-9]+/gi, "-"), last, first,
      month: MONTHS[d.getMonth()], day: d.getDate(), year: d.getFullYear(),
      event: offer.event || "", job: offer.job || "", city: offer.city || "",
      start, end, hours, rate: effRate, expenses: 0, balanceToMin: 0,
      paidDate: "", owed: false, tz: OFFER_CITY_TZ[offer.city] || "America/New_York",
      siteAddress: offer.address || "", siteRadius: 500, siteLat: 0, siteLng: 0 };
    if (shift.siteAddress) {
      const g = await geocodeSite(shift.siteAddress, shift.city);
      shift.siteLat = g.lat; shift.siteLng = g.lng;
    }
    const saved = await TowerSync.saveShift(shift);
    const i = SHIFTS.findIndex(s => s.shiftId === saved.shiftId);
    if (i >= 0) SHIFTS[i] = saved; else SHIFTS.push(saved);
    notifyShiftChange(null, saved);
    const assigned = (offer.assigned || []).slice();
    if (!assigned.map(e => String(e).toLowerCase()).includes(String(email).toLowerCase())) assigned.push(email);
    await TessaMsg.setOfferAssigned(offer.id, assigned);
    OFFER_MSG[offer.id] = "✓ Approved " + first + " " + last + " — shift created for " + money(shiftDaily(saved)) + ".";
    /* Spots full (Dec 15, 2026): flip to filled; everyone still in
     * line or unanswered gets the position-filled alert + pop-up. */
    if (assigned.length >= (offer.spots || 1) && offer.status !== "filled") {
      await TessaMsg.updateOffer(offer.id, { status: "filled" });
      const dirF = await staffDirectory();
      const rest = (offer.targets || []).filter(em => !assigned.map(e => String(e).toLowerCase()).includes(String(em).toLowerCase()))
        .map(em => dirF.find(r => String(r.email).toLowerCase() === String(em).toLowerCase()) || { email: em, name: (offer.targetNames || {})[em] || em });
      if (rest.length) await TessaMsg.send({ recipients: rest, kind: "alert", title: "Position filled — " + (offer.event || "TES"),
        body: "Position filled: " + (offer.event || "") + " · " + (offer.dateLabel || offer.dateISO || "") + " · " + (offer.job || "") + " filled first-come. Thanks for answering — the next offer will land in your portal.",
        event: offer.event, offerId: offer.id, audienceLabel: offer.audienceLabel }).catch(() => {});
      OFFER_MSG[offer.id] += " Position filled — everyone else alerted.";
    }
    render();
  } catch (e) {
    OFFER_MSG[offer.id] = "Assign failed: " + e.message;
    btn.disabled = false; btn.textContent = "Assign";
  }
  renderOffers();
}

/* ---------- Shift cancels (v0.60.0) ----------
 * Portal emergency reports land in Firestore `cancels`, each one
 * naming the exact shift the staffer picked. Open ones list in the
 * Shift Cancels panel; Re-offer loads the shift into the offer
 * composer (the audience stays Bismark's pick in the composer);
 * Dismiss closes the item once it's handled. */
let P_CANCELS = [];
function initCancels(){
  if (!window.TessaMsg || !TessaMsg.watchCancels) return;
  TessaMsg.watchCancels(list => { P_CANCELS = list; renderCancels(); });
}
function renderCancels(){
  const el = document.getElementById("cancelsList");
  if (!el) return;
  const open = P_CANCELS.filter(c => (c.status || "open") === "open");
  const cnt = document.getElementById("canCount");
  if (cnt) cnt.textContent = open.length ? "(" + open.length + " open)" : "";
  setMiniInfo_("p-cancels", open.length ? "<strong>" + open.length + "</strong> open · latest: " + esc(open[0].staffName || "") + " — " + esc(open[0].event || "") : "No open cancels");
  el.innerHTML = open.length ? open.map(c =>
    `<div style="border:1px solid var(--line);border-left:4px solid #e06c5c;border-radius:8px;padding:10px 12px">
      <strong>${esc(c.staffName || c.staffEmail || "")}</strong> can't make: <strong>${esc(c.event || "")}</strong> — ${esc(c.dateLabel || "")}, ${esc(c.startText || "")} – ${esc(c.endText || "")} · ${esc(c.job || "")}
      ${c.note ? `<div style="margin-top:2px">Note: ${esc(c.note)}</div>` : ""}
      <div style="color:#b8b8b8;font-size:.85rem;margin-top:2px">Reported ${TessaMsg.when(c).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</div>
      <div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap">
        <button type="button" data-reoffer="${c.id}">📣 Re-offer this shift</button>
        <button type="button" data-dismiss="${c.id}">Dismiss</button>
      </div>
    </div>`).join("")
    : '<p style="color:#b8b8b8">No open cancels.</p>';
  el.querySelectorAll("[data-reoffer]").forEach(b => b.onclick = () => reofferFromCancel_(b.dataset.reoffer));
  el.querySelectorAll("[data-dismiss]").forEach(b => b.onclick = async () => { try { await TessaMsg.setCancelStatus(b.dataset.dismiss, "dismissed"); } catch (e) { console.warn("dismiss cancel", e); } });
}
function reofferFromCancel_(id){
  const c = P_CANCELS.find(x => x.id === id);
  if (!c) return;
  const set = (elId, v) => { const n = document.getElementById(elId); if (n && v != null && v !== "") n.value = v; };
  set("offEvent", c.event); set("offDate", c.dateISO); set("offJob", c.job);
  set("offStart", c.startText); set("offEnd", c.endText);
  set("offAddress", c.address);
  const cityEl = document.getElementById("offCity");
  if (cityEl && c.city && Array.from(cityEl.options).some(o => o.value === c.city || o.text === c.city)) cityEl.value = c.city;
  const panel = document.getElementById("p-offers");
  if (document.body.classList.contains("boss-clean") && document.body.classList.contains("in-app")) { const m = document.getElementById("offModal"); if (m) m.style.display = "flex"; }
  else if (panel) openPanelModal(panel);
  const st = document.getElementById("offStatus");
  if (st) { st.textContent = "Re-offer loaded from " + (c.staffName || "a staffer") + "'s cancel — pick the audience and tap Create + Send Offer."; st.style.color = "#b8b8b8"; }
}

/* ---------- Airport Pickups — send the greeters their lists (V22) ----------
 * One tap: every Coordination row whose greeter hasn't been sent
 * their list yet goes out as ONE message per greeter (TessaMsg —
 * inbox + push, email for staff without the app), then the rows
 * are stamped Notified on the sheet. A greeter who isn't in the
 * directory (no account) is named in the status line, never
 * silently skipped. */
let puLoaded = false;
async function loadPickups(){
  const wait = document.getElementById("puWait");
  if (!wait) return;
  try {
    const rows = await TowerSync.loadTripNotifyList();
    const pending = rows.filter(r => !r.notified);
    const greeters = new Set(pending.map(r => r.greeter));
    document.getElementById("puCount").textContent = pending.length ? "(" + pending.length + " to send)" : "";
    setMiniInfo_("p-pickups", pending.length ? "<strong>" + pending.length + "</strong> pickup list" + (pending.length === 1 ? "" : "s") + " to send · " + greeters.size + " greeter" + (greeters.size === 1 ? "" : "s") : "All pickup lists sent");
    wait.textContent = pending.length
      ? pending.length + " trip" + (pending.length === 1 ? "" : "s") + " waiting to be sent to " + greeters.size + " greeter" + (greeters.size === 1 ? "" : "s") + "."
      : "Everyone's list is sent — no pickups waiting.";
  } catch (e) {
    wait.textContent = "Could not load pickups: " + e.message;
  }
}
async function sendPickupLists(){
  const status = document.getElementById("puStatus");
  const btn = document.getElementById("puSend");
  btn.disabled = true;
  status.textContent = "Sending…"; status.style.color = "#b8b8b8";
  try {
    const rows = await TowerSync.loadTripNotifyList();
    const pending = rows.filter(r => !r.notified);
    if (!pending.length) {
      status.textContent = "Everyone's list is sent.";
      status.style.color = "#7fc97f";
      btn.disabled = false;
      loadPickups();
      return;
    }
    const dir = await staffDirectory();
    const byGreeter = {};
    pending.forEach(r => { (byGreeter[r.greeter] = byGreeter[r.greeter] || []).push(r); });
    const sentRows = [], missing = [];
    let sentPeople = 0;
    for (const gName of Object.keys(byGreeter)) {
      const rec = dir.find(r => r.name.toLowerCase() === String(gName).toLowerCase());
      if (!rec) { missing.push(gName); continue; }
      const list = byGreeter[gName];
      const body = list.map(t => "• " + t.datetime + " — " + t.passenger + " · " + t.flight + " · Driver: " + (t.driver || "—")).join("\n");
      try {
        await TessaMsg.send({ recipients: [rec], kind: "pickups", title: "Your pickups — Travel Event Staffing", body, audienceLabel: rec.name });
        list.forEach(t => sentRows.push(t.row));
        sentPeople++;
      } catch (e) { missing.push(gName + " (send failed)"); }
    }
    if (sentRows.length) await TowerSync.markTripsNotified(sentRows);
    status.textContent = "Sent to " + sentPeople + " greeter" + (sentPeople === 1 ? "" : "s") + " (" + sentRows.length + " trips)" +
      (missing.length ? " · Not sent — no account found for: " + missing.join(", ") : "") + ".";
    status.style.color = missing.length ? "var(--red)" : "#7fc97f";
    loadPickups();
  } catch (e) {
    status.textContent = "Could not send: " + e.message;
    status.style.color = "var(--red)";
  }
  btn.disabled = false;
}
const puSendBtn = document.getElementById("puSend");
if (puSendBtn) puSendBtn.addEventListener("click", sendPickupLists);

/* ---------- Trips Board — live pickups + the no-show trigger (F2) ----------
 * Every Coordination row for today (plus any older row still in a
 * live state) with its status, landed time and Flight Log timeline.
 * The system NEVER declares a no-show: a landed trip with no
 * progress is a PENDING DECISION until Bismark — after the client
 * approves — pulls the trigger here (two-tap, the house pattern).
 * The endpoint stamps "No-show confirmed <time>" and logs the pull;
 * the greeter is then told through TessaMsg (the pickup-list send:
 * inbox + push, email if no app) to notify their driver, and the
 * trip closes when the greeter taps Driver Notified on their card. */
let tbLoaded = false;
const TB_TERMINAL = ["pob", "no-show", "cancelled", "declined"];
function tbMinsAgo_(epoch){
  if (!epoch) return "";
  const m = Math.max(0, Math.round((Date.now() - epoch) / 60000));
  return m < 1 ? "just now" : m < 60 ? m + " min ago" : Math.floor(m / 60) + "h " + (m % 60) + "m ago";
}
async function loadTripsBoard(){
  const el = document.getElementById("tripsList");
  if (!el) return;
  try {
    const data = await TowerSync.loadTripsBoard();
    renderTripsBoard(data);
  } catch (e) {
    el.innerHTML = '<p style="color:#b8b8b8">Could not load the trips board: ' + esc(e.message) + "</p>";
  }
}
function renderTripsBoard(data){
  const el = document.getElementById("tripsList");
  if (!el) return;
  const rows = (data.rows || []).filter(r => r.isToday || TB_TERMINAL.indexOf(r.base) < 0 || String(r.status || "").toLowerCase().indexOf("no-show confirmed") === 0);
  const pending = rows.filter(r => r.base === "landed" || r.base === "arrived");
  const cnt = document.getElementById("tbCount");
  if (cnt) cnt.textContent = pending.length ? "(" + pending.length + " pending decision" + (pending.length === 1 ? "" : "s") + ")" : "";
  if (!rows.length) { el.innerHTML = '<p style="color:#b8b8b8">No trips on the board.</p>'; return; }
  const order = r => String(r.status || "").toLowerCase().indexOf("no-show confirmed") === 0 ? 0
    : (r.base === "landed" || r.base === "arrived") ? 1
    : TB_TERMINAL.indexOf(r.base) >= 0 ? 3 : 2;
  rows.sort((a, b) => order(a) - order(b) || a.row - b.row);
  el.innerHTML = rows.map(r => {
    const st = String(r.status || "");
    const awaiting = st.toLowerCase().indexOf("no-show confirmed") === 0;
    const closed = TB_TERMINAL.indexOf(r.base) >= 0 && !awaiting;
    const canTrigger = r.base === "landed" || r.base === "arrived";
    const border = awaiting ? "#e0a75c" : canTrigger ? "#e06c5c" : closed ? "var(--line)" : "var(--line)";
    const landed = r.landedText ? '<div style="color:#b8b8b8;margin-top:2px">Landed ' + esc(r.landedText) + (r.landedEpoch ? " · " + esc(tbMinsAgo_(r.landedEpoch)) : "") + (r.noShowAlert ? ' · <span style="color:#e0a75c">no-show window alert sent</span>' : "") + "</div>" : "";
    const timeline = (r.timeline && r.timeline.length)
      ? '<div style="color:#8a8a8a;font-size:.82rem;margin-top:4px">' + r.timeline.map(t => esc(t.when) + " — " + esc(t.note)).join("<br>") + "</div>" : "";
    const action = awaiting
      ? '<div style="margin-top:6px;color:#e0a75c">⏳ Waiting on ' + esc(r.greeter || "the greeter") + " — driver notification.</div>"
      : canTrigger
        ? '<div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap"><button type="button" data-noshow="' + r.row + '">No-show — client approved</button></div>'
        : "";
    return '<div style="border:1px solid var(--line);border-left:4px solid ' + border + ';border-radius:8px;padding:10px 12px">' +
      '<div style="display:flex;gap:8px;align-items:center;justify-content:space-between;flex-wrap:wrap"><strong>' + esc(r.passenger) + '</strong><span style="color:#b8b8b8">' + esc(st || "—") + "</span></div>" +
      '<div style="color:#b8b8b8;margin-top:2px">' + esc(r.event) + (r.datetime ? " · " + esc(r.datetime) : "") + (r.flight ? " · Flight " + esc(r.flight) : "") + "</div>" +
      '<div style="color:#b8b8b8">Greeter: ' + esc(r.greeter || "—") + " · Driver: " + esc(r.driver || "—") + "</div>" +
      landed + action + timeline + "</div>";
  }).join("");
  el.querySelectorAll("[data-noshow]").forEach(b => b.addEventListener("click", () => pullNoShowTrigger(b)));
}
async function pullNoShowTrigger(btn){
  // Two-tap confirm (the house pattern): first tap arms, second fires.
  if (!btn.dataset.armed) {
    btn.dataset.armed = "1";
    const orig = btn.textContent;
    btn.textContent = "Tap again — client approved this no-show";
    setTimeout(() => { if (btn.isConnected) { delete btn.dataset.armed; btn.textContent = orig; } }, 3000);
    return;
  }
  const row = Number(btn.dataset.noshow);
  const status = document.getElementById("tbStatus");
  btn.disabled = true;
  if (status) { status.textContent = "Pulling the trigger…"; status.style.color = "#b8b8b8"; }
  try {
    const time = new Date().toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
    const res = await TowerSync.noShowTrigger(row, time);
    // Tell the greeter — the same TessaMsg send the pickup lists
    // use; a greeter with no account is named, never skipped quietly.
    let note = "";
    const dir = await staffDirectory();
    const rec = dir.find(x => x.name.toLowerCase() === String(res.greeter || "").toLowerCase());
    if (rec && window.TessaMsg) {
      await TessaMsg.send({ recipients: [rec], kind: "alert",
        title: "No-show confirmed — notify your driver",
        body: "The client has confirmed a no-show for " + res.passenger + " (" + res.flight + ", " + res.event + "). Please notify your driver (" + (res.driver || "—") + ") now, then tap Driver Notified on your trip card.",
        audienceLabel: rec.name });
      note = " " + res.greeter + " has been told to notify the driver.";
    } else {
      note = " No account found for " + (res.greeter || "the greeter") + " — tell them directly.";
    }
    if (status) { status.textContent = "✓ " + res.passenger + " — " + res.written + "." + note; status.style.color = "#7fc97f"; }
    loadTripsBoard();
  } catch (e) {
    if (status) { status.textContent = "Could not pull the trigger: " + e.message; status.style.color = "var(--red)"; }
    btn.disabled = false;
  }
}
const tbRefreshBtn = document.getElementById("tbRefresh");
if (tbRefreshBtn) tbRefreshBtn.addEventListener("click", loadTripsBoard);

init();

/* ---------- Shift form: name auto-fill ----------
 * Typing a staffer's last name fills their first name, and vice
 * versa. The roster is the union of the Staff Logins list and every
 * name already in the shifts, so it works whichever loads first and
 * never blocks typing a brand-new name. When several staff share a
 * name (the Carvajals, the Velezes), the other field's suggestions
 * narrow to that family instead of guessing. */
function staffPairs(){
  const seen = {}, out = [];
  const add = (last, first) => {
    last = String(last || "").trim(); first = String(first || "").trim();
    if (!last || !first) return;
    const k = last.toLowerCase() + "|" + first.toLowerCase();
    if (seen[k]) return; seen[k] = 1; out.push({ last, first });
  };
  (typeof LOGIN_ROWS !== "undefined" ? LOGIN_ROWS : []).forEach(r => add(r.last, r.first));
  (typeof SHIFTS !== "undefined" ? SHIFTS : []).forEach(s => add(s.last, s.first));
  return out;
}
function fillNameLists(){
  const pairs = staffPairs();
  const lastDl = document.getElementById("staffLastNames");
  const firstDl = document.getElementById("staffFirstNames");
  if (lastDl) lastDl.innerHTML = [...new Set(pairs.map(p => p.last))].sort().map(n => `<option value="${n}">`).join("");
  if (firstDl) firstDl.innerHTML = [...new Set(pairs.map(p => p.first))].sort().map(n => `<option value="${n}">`).join("");
}
(function wireNameAutofill(){
  const form = document.getElementById("shiftForm");
  if (!form) return;
  const lastEl = form.querySelector('[name="last"]');
  const firstEl = form.querySelector('[name="first"]');
  if (!lastEl || !firstEl) return;
  const syncFrom = (srcEl, dstEl, srcKey, dstKey, dlId) => {
    const v = srcEl.value.trim().toLowerCase();
    if (!v) { fillNameLists(); return; }
    const group = staffPairs().filter(p => p[srcKey].toLowerCase() === v);
    if (!group.length) return;
    const dl = document.getElementById(dlId);
    if (dl) dl.innerHTML = [...new Set(group.map(p => p[dstKey]))].map(n => `<option value="${n}">`).join("");
    const cur = dstEl.value.trim().toLowerCase();
    if (group.length === 1 && cur !== group[0][dstKey].toLowerCase()) dstEl.value = group[0][dstKey];
    else if (group.length > 1 && !group.some(p => p[dstKey].toLowerCase() === cur)) dstEl.value = "";
  };
  lastEl.addEventListener("input", () => syncFrom(lastEl, firstEl, "last", "first", "staffFirstNames"));
  firstEl.addEventListener("input", () => syncFrom(firstEl, lastEl, "first", "last", "staffLastNames"));
  lastEl.addEventListener("focus", fillNameLists);
  firstEl.addEventListener("focus", fillNameLists);
})();

/* ---------- Compact panels + pop-up window (v0.63.0, Bismark Dec 2) ----------
 * DESKTOP ONLY: panels rest as short cards (title + one line); a click
 * opens the full panel in a pop-up window where the work happens, and
 * closing returns it to its exact spot. Who's Working stays full-size —
 * it is the home view, not a tool. Mobile / app keep the classic panels:
 * openPanelModal falls back to scrolling there. */
const PANEL_SUMS_ = {
  "viewas": "See exactly what a staffer sees — shifts, owed, expenses.",
  "accounts": "Who has logged in, and who is still pending.",
  "p-documents": "Send a packet; approve the documents that come back.",
  "p-shiftform": "Create a new shift, or edit one from the schedule.",
  "p-clock": "Staff punches waiting for your approval.",
  "p-expenses": "Staff expenses waiting for your approval.",
  "p-vendor": "Vendors we pay.",
  "p-invoices": "Invoices clients owe us.",
  "p-messages": "Message all staff, a zone, an event crew, or one person.",
  "p-chats": "Event group chats and office messages.",
  "p-relays": "Client texts through the TES pool number — bind it, watch the thread, step in.",
  "p-offers": "Post a job and see who answers.",
  "p-cancels": "Staff who cancelled — re-offer the shift from here.",
  "p-trips": "Today's pickups, live status, and the no-show trigger.",
  "p-pickups": "Send pickup lists to the greeters.",
  "p-payroll": "Pay totals per person, straight from the sheet."
};
let modalPanel_ = null, modalHome_ = null;
function desktopPanels_(){ return !!(window.matchMedia && window.matchMedia("(min-width: 1024px)").matches); }
function openPanelModal(panel){
  if (!panel) return;
  if (!desktopPanels_()) { panel.scrollIntoView({ behavior: "smooth", block: "start" }); return; }
  if (modalPanel_ === panel) return;
  closePanelModal();
  modalHome_ = { parent: panel.parentNode, next: panel.nextSibling };
  modalPanel_ = panel;
  panel.classList.remove("mini");
  document.getElementById("panelModalBody").appendChild(panel);
  const h2 = panel.querySelector("h2");
  document.getElementById("panelModalTitle").textContent = h2 ? h2.textContent.trim() : "Panel";
  const m = document.getElementById("panelModal");
  m.style.display = "";
  m.scrollTop = 0;
  document.body.style.overflow = "hidden";
}
function closePanelModal(){
  if (!modalPanel_) return;
  const panel = modalPanel_;
  /* Hide FIRST (v0.63.3): whatever happens returning the panel to its
   * spot, the pop-up always closes — the boss is never trapped in it. */
  document.getElementById("panelModal").style.display = "none";
  document.body.style.overflow = "";
  modalPanel_ = null;
  try {
    if (modalHome_ && modalHome_.parent) modalHome_.parent.insertBefore(panel, modalHome_.next);
    else document.getElementById("pageMain").appendChild(panel);
  } catch (e) {
    try { document.getElementById("pageMain").appendChild(panel); } catch (e2) {}
  }
  modalHome_ = null;
  if (panel.id === "vaPanel") panel.style.display = "none";
  else if (panel.dataset.minied === "1") panel.classList.add("mini");
}
/* Money Tracker as a pop-up (Bismark, Dec 3; repointed Dec 9): the
 * Money Tracker stat card opens trackers.html inside the panel pop-up
 * instead of leaving the Tower — one button for all the money detail,
 * including paying staff. Phones keep the full page. The frame reloads
 * on every open so the numbers are always fresh. */
(function setupOwedPopup_(){
  const card = document.getElementById("statOwedCard");
  const host = document.getElementById("p-owed");
  if (!card || !host) return;
  card.addEventListener("click", e => {
    if (!desktopPanels_()) return;
    e.preventDefault();
    const frame = document.getElementById("owedFrame");
    if (frame) frame.src = "trackers.html?embed=1";
    openPanelModal(host);
  });
})();

(function setupPanelPopups_(){
  const modal = document.getElementById("panelModal");
  if (modal){
    document.getElementById("panelModalClose").addEventListener("click", closePanelModal);
    modal.addEventListener("click", e => {
      if (e.target === modal) { closePanelModal(); return; }
      if (e.target && e.target.closest && e.target.closest("#panelModalClose, #panelModalDone")) closePanelModal();
    });
    document.addEventListener("keydown", e => { if (e.key === "Escape") closePanelModal(); });
  }
  if (!desktopPanels_()) return;
  document.querySelectorAll("#pageMain .panel").forEach(panel => {
    if (panel.id === "p-working" || panel.id === "vaPanel") return;
    panel.dataset.minied = "1";
    panel.classList.add("mini");
    const sum = document.createElement("div");
    sum.className = "mini-sum";
    const h2 = panel.querySelector("h2");
    sum.textContent = PANEL_SUMS_[panel.id] || (h2 && /Weather/.test(h2.textContent) ? "Forecast for the selected city." : "Tap to open.");
    panel.appendChild(sum);
    panel.addEventListener("click", e => {
      if (document.body.classList.contains("layout-edit")) return;
      /* Controls inside the card's info area (weather city picker,
         onboarding quick-send) work in place — they don't open the pop-up. */
      if (e.target.closest && e.target.closest(".mini-info input, .mini-info select, .mini-info textarea, .mini-info button, .mini-info a")) return;
      openPanelModal(panel);
    });
  });
  applyPanelSizes_();
})();

/* ---------- Clean view for Bismark + app form pop-ups (Dec 4, 2026) ----------
 * The explanation text (.x-note) exists so a NEW person opening the
 * Tower learns what each box is for. Bismark doesn't need it: when
 * HE is signed in (boss-clean) the explanations hide on every
 * platform; any other login (the future training login) sees them.
 * Inside the native app (in-app), inputs render at 16px so iOS
 * never focus-zooms the page (the View As tap-zoom bug), and for
 * Bismark the Vendor Pay + Job Offers forms move into fields-only
 * pop-ups. Desktop keeps the inline forms. */
function applyCleanView_() {
  const inApp = !!(window.Capacitor && typeof window.Capacitor.isNativePlatform === "function" && window.Capacitor.isNativePlatform());
  if (inApp) document.body.classList.add("in-app");
  const email = ((window.TowerAuth && window.TowerAuth.user && window.TowerAuth.user.email) || "").toLowerCase();
  const isBoss = email === "bismark@traveleventstaffing.com";
  if (isBoss) document.body.classList.add("boss-clean");
  setupShiftModal_(inApp);
  if (window.__cleanViewDone || !(inApp && isBoss)) return;
  window.__cleanViewDone = true;
  const venForm = document.getElementById("venForm"), venMsg = document.getElementById("venMsg");
  const venModal = document.getElementById("venModal"), venBody = document.getElementById("venModalBody");
  if (venForm && venModal && venBody) {
    venBody.appendChild(venForm); if (venMsg) venBody.appendChild(venMsg);
    const open = document.getElementById("venOpen");
    if (open) { open.style.display = ""; open.addEventListener("click", () => { venModal.style.display = "flex"; }); }
    const close = () => { venModal.style.display = "none"; };
    const cancel = document.getElementById("venModalCancel"); if (cancel) cancel.addEventListener("click", close);
    venModal.addEventListener("click", e => { if (e.target === venModal) close(); });
    venForm.addEventListener("submit", () => {
      let n = 0; const iv = setInterval(() => {
        if (venMsg && venMsg.textContent.indexOf("\u2713 Saved") === 0) { clearInterval(iv); setTimeout(close, 700); }
        if (++n > 30) clearInterval(iv);
      }, 400);
    });
  }
  const offModal = document.getElementById("offModal"), offBody = document.getElementById("offModalBody");
  if (offModal && offBody) {
    document.querySelectorAll("#p-offers > .controls").forEach(el => offBody.appendChild(el));
    const open = document.getElementById("offOpen");
    if (open) { open.style.display = ""; open.addEventListener("click", () => { offModal.style.display = "flex"; }); }
    const close = () => { offModal.style.display = "none"; };
    const cancel = document.getElementById("offModalCancel"); if (cancel) cancel.addEventListener("click", close);
    offModal.addEventListener("click", e => { if (e.target === offModal) close(); });
    const send = document.getElementById("offSend"), status = document.getElementById("offStatus");
    if (send && status) send.addEventListener("click", () => {
      let n = 0; const iv = setInterval(() => {
        if (status.textContent.indexOf("Offer sent to ") === 0) { clearInterval(iv); setTimeout(close, 900); }
        if (++n > 40) clearInterval(iv);
      }, 400);
    });
  }
}

/* ---------- Create / Edit Shift pop-up in the app (Bismark, Dec 5) ----------
 * Same pattern as the Vendor Pay / Job Offers pop-ups above, but for
 * ANY app login (the giant form was the complaint, not the notes):
 * in the phone app the shift form moves into #shiftModal — fields
 * only, compact (tower.css) — opened by the panel's gold button for
 * a new shift and by editShift() for an existing one. A successful
 * save closes it once the result line has had a moment to read; a
 * save carrying a ⚠ (geocode warning) stays open so the warning is
 * actually seen. A successful shift-cancel closes it the same way.
 * Desktop — and the iPad app, which deliberately renders the desktop
 * layout — keep the inline form and the panel pop-up exactly as-is. */
function setupShiftModal_(inApp){
  if (!inApp || window.__shiftModalDone) return;
  if (typeof desktopPanels_ === "function" && desktopPanels_()) return; // iPad app = desktop layout
  const form = document.getElementById("shiftForm"), msg = document.getElementById("saveMsg");
  const modal = document.getElementById("shiftModal"), mBody = document.getElementById("shiftModalBody");
  if (!form || !modal || !mBody) return;
  window.__shiftModalDone = true;
  mBody.appendChild(form); if (msg) mBody.appendChild(msg);
  const openIt = () => { modal.style.display = "flex"; modal.scrollTop = 0; };
  window.__openShiftModal = openIt;
  const close = () => { modal.style.display = "none"; };
  const openBtn = document.getElementById("shiftOpen");
  if (openBtn) { openBtn.style.display = ""; openBtn.addEventListener("click", () => { resetForm(); openIt(); }); }
  const cancel = document.getElementById("shiftModalCancel"); if (cancel) cancel.addEventListener("click", close);
  modal.addEventListener("click", e => { if (e.target === modal) close(); });
  /* Watch the result line after a save/cancel attempt — but only act
   * on a message that CHANGES after the attempt (a stale "Saved …"
   * from the previous save must not close the pop-up mid-save). */
  const watchResult = () => {
    if (!msg) return;
    const before = msg.textContent || "";
    let n = 0; const iv = setInterval(() => {
      const t = msg.textContent || "";
      if (t !== before) {
        if (t.indexOf("Saved ") === 0 && t.indexOf("\u26A0") < 0) { clearInterval(iv); setTimeout(close, 1200); return; }
        if (t.indexOf("Cancelled: ") === 0) { clearInterval(iv); setTimeout(close, 1500); return; }
        if (t.indexOf("Save failed") === 0 || t.indexOf("Not saved") === 0 || t.indexOf("Cancel failed") === 0) { clearInterval(iv); return; }
      }
      if (++n > 40) clearInterval(iv);
    }, 400);
  };
  form.addEventListener("submit", watchResult);
  const csb = document.getElementById("cancelShiftBtn"); if (csb) csb.addEventListener("click", watchResult);
}
applyCleanView_();

/* ---------- Staff Bio Cards (Dec 10 2026) ----------
 * Small dropdown next to View As (Bismark's ask — not a full-screen
 * list): type-search a name, the card pops up. Pending cards are
 * flagged in the list. Approve / Reject here; approved cards get a
 * client one-pager PDF link Bismark sends himself. */
let BIOS_ = null;
async function loadBios_(force) {
  if (BIOS_ && !force) return BIOS_;
  try { BIOS_ = await TowerSync.loadBios(); } catch (e) { BIOS_ = []; }
  if (!Array.isArray(BIOS_)) BIOS_ = [];
  const pend = BIOS_.filter(b => b.status === "Pending").length;
  const badge = document.getElementById("bioPendBadge");
  if (badge) badge.textContent = pend ? "· " + pend + " pending approval" : "";
  return BIOS_;
}
function bioPickRows_() {
  return (BIOS_ || []).map(b => ({
    label: b.name,
    sub: b.status === "Pending" ? "⏳ Pending approval" : b.status,
    email: b.email
  })).sort((a, b) => {
    const pa = a.sub.indexOf("Pending") >= 0 ? 0 : 1, pb = b.sub.indexOf("Pending") >= 0 ? 0 : 1;
    return pa - pb || a.label.localeCompare(b.label);
  });
}
async function bioPhotoSrc_(fileId) {
  const r = await TowerSync.loadBioPhoto(fileId);
  if (!r || r.error || !r.data) throw new Error((r && r.error) || "photo load failed");
  return "data:" + (r.mime || "image/jpeg") + ";base64," + r.data;
}
function closeBioModal_() {
  const m = document.getElementById("bioModal");
  if (m) m.style.display = "none";
  document.body.style.overflow = "";
}
async function openBioCard_(email) {
  const bios = await loadBios_(true);
  const b = bios.filter(x => x.email === email)[0];
  const modal = document.getElementById("bioModal");
  const body = document.getElementById("bioModalBody");
  if (!modal || !body) return;
  document.getElementById("bioModalTitle").textContent = b ? "🪪 " + b.name : "🪪 Bio Card";
  if (!b) { body.innerHTML = "<p>No bio card for that staffer yet.</p>"; modal.style.display = ""; return; }
  const statusHtml = b.status === "Approved" ? '<span style="color:#8fd18f">✅ Approved — client-ready</span>'
    : b.status === "Pending" ? '<span style="color:var(--gold)">⏳ Pending your approval</span>'
    : b.status === "Rejected" ? '<span style="color:#e88">Rejected — waiting on their update</span>'
    : esc(b.status);
  const meta = [
    b.specialties ? "<b>Specialties:</b> " + esc(b.specialties) : "",
    b.languages ? "<b>Languages:</b> " + esc(b.languages) : "",
    b.years ? "<b>Experience:</b> " + esc(b.years) + (/^\d+$/.test(String(b.years).trim()) ? " years" : "") : ""
  ].filter(Boolean).join("<br>");
  body.innerHTML =
    '<div style="display:flex;gap:16px;flex-wrap:wrap">' +
      '<div>' + (b.headshotId
        ? '<img id="bioHeadImg" alt="" style="width:150px;height:180px;object-fit:cover;border-radius:10px;border:1px solid var(--line);display:block">'
        : '<div style="width:150px;height:180px;border-radius:10px;border:1px dashed var(--line);display:flex;align-items:center;justify-content:center;color:#b8b8b8;font-size:.85rem;text-align:center;padding:8px">No headshot</div>') +
      '</div>' +
      '<div style="flex:1;min-width:230px">' +
        '<div style="margin-bottom:8px">' + statusHtml + '</div>' +
        (meta ? '<div style="color:#d8d8d8;line-height:1.7;margin-bottom:10px">' + meta + '</div>' : "") +
        '<p style="line-height:1.65">' + esc(b.bio || "No bio written yet.") + '</p>' +
      '</div>' +
    '</div>' +
    (b.eventIds && b.eventIds.length ? '<div id="bioEventImgs" style="display:flex;gap:8px;flex-wrap:wrap;margin-top:14px"></div>' : "") +
    '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:16px">' +
      (b.status === "Pending"
        ? '<button type="button" id="bioApprove" style="background:var(--gold-deep);color:#111;border:none;border-radius:10px;padding:10px 18px;font-weight:700;cursor:pointer">✅ Approve card</button>' +
          '<button type="button" id="bioReject" style="background:none;color:#e88;border:1px solid #e88;border-radius:10px;padding:10px 18px;cursor:pointer">Reject</button>'
        : "") +
      (b.status === "Approved"
        ? '<button type="button" id="bioOnePager" style="background:var(--gold-deep);color:#111;border:none;border-radius:10px;padding:10px 18px;font-weight:700;cursor:pointer">📄 Client one-pager PDF</button>'
        : "") +
    '</div>' +
    '<p id="bioCardMsg" style="margin-top:10px"></p>';
  modal.style.display = "";
  modal.scrollTop = 0;
  document.body.style.overflow = "hidden";
  if (b.headshotId) bioPhotoSrc_(b.headshotId).then(u => { const i = document.getElementById("bioHeadImg"); if (i) i.src = u; }).catch(() => {});
  (b.eventIds || []).forEach(id => {
    const img = document.createElement("img");
    img.alt = "";
    img.style.cssText = "width:104px;height:104px;object-fit:cover;border-radius:8px;border:1px solid var(--line)";
    bioPhotoSrc_(id).then(u => { img.src = u; }).catch(() => {});
    const box = document.getElementById("bioEventImgs");
    if (box) box.appendChild(img);
  });
  const msg = document.getElementById("bioCardMsg");
  const ap = document.getElementById("bioApprove");
  if (ap) ap.addEventListener("click", async () => {
    ap.disabled = true; ap.textContent = "Approving…";
    try {
      const r = await TowerSync.reviewBio(b.email, "approve");
      if (!r || r.error) throw new Error((r && r.error) || "approve failed");
      await loadBios_(true);
      openBioCard_(b.email);
    } catch (e) { msg.textContent = "Not approved: " + (e.message || e); msg.style.color = "#e88"; ap.disabled = false; ap.textContent = "✅ Approve card"; }
  });
  const rj = document.getElementById("bioReject");
  if (rj) rj.addEventListener("click", async () => {
    if (rj.dataset.armed !== "1") { rj.dataset.armed = "1"; rj.textContent = "Tap again to reject"; return; }
    rj.disabled = true;
    try {
      const r = await TowerSync.reviewBio(b.email, "reject");
      if (!r || r.error) throw new Error((r && r.error) || "reject failed");
      await loadBios_(true);
      openBioCard_(b.email);
    } catch (e) { msg.textContent = "Not rejected: " + (e.message || e); msg.style.color = "#e88"; rj.disabled = false; }
  });
  const op = document.getElementById("bioOnePager");
  if (op) op.addEventListener("click", async () => {
    op.disabled = true; op.textContent = "Building PDF…";
    try {
      const r = await TowerSync.bioOnePager(b.email);
      if (!r || r.error) throw new Error((r && (r.detail || r.error)) || "one-pager failed");
      msg.innerHTML = 'One-pager ready: <a href="' + esc(r.url) + '" target="_blank" rel="noopener" style="color:var(--gold)">' + esc(r.fileName) + '</a> ' +
        '<button type="button" id="bioCopyLink" style="margin-left:6px;background:none;color:var(--gold);border:1px solid var(--line);border-radius:8px;padding:4px 10px;cursor:pointer">Copy link</button>';
      msg.style.color = "";
      const cp = document.getElementById("bioCopyLink");
      if (cp) cp.addEventListener("click", () => {
        if (navigator.clipboard) navigator.clipboard.writeText(r.url).then(() => { cp.textContent = "Copied ✓"; });
      });
    } catch (e) { msg.textContent = "No one-pager: " + (e.message || e); msg.style.color = "#e88"; }
    op.disabled = false; op.textContent = "📄 Client one-pager PDF";
  });
}
(function wireBioCards_() {
  const inp = document.getElementById("bioCombo");
  if (!inp) return;
  loadBios_(false);
  inp.addEventListener("focus", () => { loadBios_(true); });
  namePick_(inp, bioPickRows_, row => { inp.value = row.label; openBioCard_(row.email); });
  const close = document.getElementById("bioModalClose");
  if (close) close.addEventListener("click", closeBioModal_);
  const done = document.getElementById("bioModalDone");
  if (done) done.addEventListener("click", closeBioModal_);
  const modal = document.getElementById("bioModal");
  if (modal) modal.addEventListener("click", e => { if (e.target === modal) closeBioModal_(); });
})();

