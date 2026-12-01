/* Command Tower — Google Sheets sync adapter
 *
 * Master Hours For Staff stays the source of truth for shifts & payroll.
 * The Tower NEVER keeps its own copy of payroll math:
 *   total       = hours * rate + balanceToMin        (sheet column L formula)
 *   daily total = total + expenses                   (sheet column O formula)
 *
 * Modes:
 *  - "demo": built-in sample rows + browser-local edits. Used until the live
 *    endpoint is connected. The header badge shows DEMO so it can never be
 *    mistaken for real payroll.
 *  - "live": talks to SYNC.endpoint — an Apps Script web app
 *    (apps-script/Code.gs in this repo) that reads/writes the sheet.
 *    Every call carries a Firebase ID token; the endpoint verifies it
 *    server-side and only serves admins. Contract: docs/SYNC-CONTRACT.md.
 *
 * Sheet columns (2026 tab, A..R):
 * Last, First, Month, Day, Year, Event, Start, End, Job, Hours, Pay Rate,
 * Total(formula), Expenses, Balance to Min, Daily Total(formula),
 * Event Total(formula), Paid date, Shift ID
 */
const SYNC = {
  mode: "live",            // LIVE since 2026-11-29 — endpoint deployed (Apps Script "TES Command Tower Sync" v1)
  endpoint: "https://script.google.com/macros/s/AKfycbwF6vA8NZbtkh2DX2OG77QMvk814-ayzmnmkvetkClBnZeRjFyYwCCpRNgYVfexO2igfQ/exec",
  sheetId: "1Fbr7E1tPAG6LGBaztDwziTcZ_g9CFtbwAlnQdvI9AKo", // Master Hours For Staff
  coordinationSheetId: "1-8CtcMGxoRaNhF8PDgx3AK57Kyqt5l05a68aQJgVeUc",
  yearTab: "2026"
};

/* OWED RULE (verified with Bismark 2026-11-29): in Master Hours, a shift is
   OWED when its whole row is highlighted pale yellow (sheet color
   rgb 1, 0.95, 0.8). The Paid date column alone does NOT decide it.
   In live mode the endpoint returns "owed": true/false per row from the
   row's background color. In demo mode the flag is set on the sample rows. */

/* Sample rows mirror the real sheet's shape so the layout can be reviewed.
   They are NOT real payroll. Real rows load in live mode. */
const SAMPLE_SHIFTS = [
  {shiftId:"DEMO-001",last:"Barra",first:"Joseph",month:"November",day:11,year:2026,event:"UFC 322",start:"10:00 AM",end:"10:00 PM",job:"Airport Greeter JFK",hours:12,rate:30,expenses:0,balanceToMin:0,paidDate:"",owed:true,city:"New York City"},
  {shiftId:"DEMO-002",last:"Barra",first:"Joseph",month:"November",day:12,year:2026,event:"UFC 322",start:"10:00 AM",end:"11:00 PM",job:"Airport Greeter JFK",hours:13,rate:30,expenses:0,balanceToMin:0,paidDate:"",owed:true,city:"New York City"},
  {shiftId:"DEMO-003",last:"Anvarov",first:"Shock",month:"October",day:8,year:2026,event:"Crystal Symphony",start:"8:00 AM",end:"5:00 PM",job:"Hospitality",hours:9,rate:60,expenses:50,balanceToMin:0,paidDate:"2026-10-20",owed:false,city:"Boston"}
];

function shiftTotal(s){ if (typeof s.total === "number" && s.total) return s.total; return (Number(s.hours)||0)*(Number(s.rate)||0)+(Number(s.balanceToMin)||0); }
function shiftDaily(s){ if (typeof s.dailyTotal === "number" && s.dailyTotal) return s.dailyTotal; return shiftTotal(s)+(Number(s.expenses)||0); }
function shiftDate(s){
  const m = ["January","February","March","April","May","June","July","August","September","October","November","December"].indexOf(s.month);
  return new Date(Number(s.year), m < 0 ? 0 : m, Number(s.day));
}

const TowerSync = {
  async _token(){
    if (window.TowerAuth) { await window.TowerAuth.ready; return await window.TowerAuth.getIdToken(); }
    return "";
  },
  async loadShifts(){
    if (SYNC.mode === "live") {
      const token = await this._token();
      if (!token) throw new Error("Sign in first — live payroll only loads for a signed-in admin.");
      const r = await fetch(SYNC.endpoint + "?action=shifts&tab=" + encodeURIComponent(SYNC.yearTab) + "&token=" + encodeURIComponent(token));
      if (!r.ok) throw new Error("Sync endpoint returned " + r.status);
      const data = await r.json();
      if (data && data.error) throw new Error("Sync endpoint: " + data.error + (data.detail ? " — " + data.detail : ""));
      return data;
    }
    const saved = localStorage.getItem("tes-tower-demo-shifts");
    return saved ? JSON.parse(saved) : JSON.parse(JSON.stringify(SAMPLE_SHIFTS));
  },
  async loadMyShifts(){
    // Staff Portal: the endpoint returns ONLY the signed-in staffer's rows
    // (their email must be linked in the sheet's "Staff Logins" tab).
    const token = await this._token();
    if (!token) throw new Error("Sign in first.");
    const r = await fetch(SYNC.endpoint + "?action=myshifts&tab=" + encodeURIComponent(SYNC.yearTab) + "&token=" + encodeURIComponent(token));
    if (!r.ok) throw new Error("Sync endpoint returned " + r.status);
    const data = await r.json();
    if (data && data.error) throw new Error("Sync endpoint: " + data.error + (data.detail ? " — " + data.detail : ""));
    return data; // {linked, admin?, name?, shifts:[...]}
  },
  async saveShift(shift){
    if (SYNC.mode === "live") {
      const token = await this._token();
      if (!token) throw new Error("Sign in first.");
      // text/plain keeps this a "simple request" (no CORS preflight) for Apps Script.
      const r = await fetch(SYNC.endpoint, {method:"POST", headers:{"Content-Type":"text/plain"},
        body: JSON.stringify({action:"saveShift", token, tab: SYNC.yearTab, shift})});
      if (!r.ok) throw new Error("Sync endpoint returned " + r.status);
      const data = await r.json();
      if (data && data.error) throw new Error("Sync endpoint: " + data.error + (data.detail ? " — " + data.detail : ""));
      return data; // endpoint returns the row read back from the sheet for verification
    }
    const all = await this.loadShifts();
    const i = all.findIndex(s => s.shiftId === shift.shiftId);
    if (i >= 0) all[i] = shift; else all.push(shift);
    localStorage.setItem("tes-tower-demo-shifts", JSON.stringify(all));
    return shift;
  },
  async markPaid(last, first){
    // One tap after paying at the bank: the endpoint sets today's Paid
    // date and clears the yellow highlight on every owed row for this
    // person, then reports how many rows it marked.
    const token = await this._token();
    if (!token) throw new Error("Sign in first.");
    const r = await fetch(SYNC.endpoint, {method:"POST", headers:{"Content-Type":"text/plain"},
      body: JSON.stringify({action:"markPaid", token, tab: SYNC.yearTab, last, first})});
    if (!r.ok) throw new Error("Sync endpoint returned " + r.status);
    const data = await r.json();
    if (data && data.error) throw new Error("Sync endpoint: " + data.error + (data.detail ? " — " + data.detail : ""));
    return data; // {marked, paidDate, name, remainingOwed}
  },
  async _post(body){
    const token = await this._token();
    if (!token) throw new Error("Sign in first.");
    const r = await fetch(SYNC.endpoint, {method:"POST", headers:{"Content-Type":"text/plain"},
      body: JSON.stringify(Object.assign({token, tab: SYNC.yearTab}, body))});
    if (!r.ok) throw new Error("Sync endpoint returned " + r.status);
    const data = await r.json();
    if (data && data.error) throw new Error("Sync endpoint: " + data.error + (data.detail ? " — " + data.detail : ""));
    return data;
  },
  async _get(params){
    const token = await this._token();
    if (!token) throw new Error("Sign in first.");
    const qs = Object.keys(params).map(k => k + "=" + encodeURIComponent(params[k])).join("&");
    const r = await fetch(SYNC.endpoint + "?" + qs + "&token=" + encodeURIComponent(token));
    if (!r.ok) throw new Error("Sync endpoint returned " + r.status);
    const data = await r.json();
    if (data && data.error) throw new Error("Sync endpoint: " + data.error + (data.detail ? " — " + data.detail : ""));
    return data;
  },
  async submitExpense(payload){
    // Staff: {shiftId, date, amount, reason, note, fileName, fileMime, fileData}
    return this._post(Object.assign({action:"submitExpense"}, payload));
  },
  async loadMyExpenses(){ return this._get({action:"myexpenses"}); },
  async submitDocument(payload){
    // Staff: {docType, note, fileName, fileMime, fileData} — onboarding files.
    return this._post(Object.assign({action:"submitDocument"}, payload));
  },
  async loadMyDocuments(){ return this._get({action:"mydocuments"}); },
  async loadStaffDocuments(){ return this._get({action:"staffDocuments"}); },
  async sendPacket(packet){
    // Admin: {email, last, first, items[]} — records an onboarding packet.
    return this._post(Object.assign({action:"sendPacket"}, packet));
  },
  async packetMail(email, first, items){
    // Admin: emails the packet with the blank forms attached. No temp
    // password in this variant — the person already has their login.
    return this._post({action:"packetMail", email, first, items});
  },
  async loadPackets(){ return this._get({action:"packets"}); },
  async reviewDocument(row, decision, docType){
    // docType (V23): the type Bismark confirmed in the approval
    // queue — sent on approve so the endpoint writes it to the log.
    const body = {action:"reviewDocument", row, decision};
    if (docType) body.docType = docType;
    return this._post(body);
  },
  async loadVendorPay(){ return this._get({action:"vendorPay"}); },
  async loadInvoicesDue(){ return this._get({action:"invoicesDue"}); },
  async saveVendor(payload){ return this._post(Object.assign({action:"saveVendor"}, payload)); },
  async markVendorPaid(row){ return this._post({action:"markVendorPaid", row}); },
  async markInvoicePaid(row){ return this._post({action:"markInvoicePaid", row}); },
  async loadLayout(){ return this._get({action:"layout"}); },
  async loadCoordination(){ return this._get({action:"coordination"}); },
  async coordScrub(event, name, pobTime){ return this._post({action:"coordScrub", event, name, pobTime}); },
  async loadMyTrips(){ return this._get({action:"mytrips"}); },
  async mycal(){
    // Staff (V25): my personal calendar subscribe link — the
    // endpoint generates + stores my Calendar Token on first ask
    // and hands back the public calfeed URL carrying it.
    return this._get({action:"mycal"});
  },
  async tripStatus(row, status, time){ return this._post({action:"tripStatus", row, status, time}); },
  async loadTripNotifyList(){ return this._get({action:"tripNotifyList"}); },
  async markTripsNotified(rows){ return this._post({action:"markTripsNotified", rows}); },
  async saveLayout(order){ return this._post({action:"saveLayout", order}); },
  async loadPendingExpenses(){ return this._get({action:"pendingExpenses"}); },
  async loadStaffView(last, first){ return this._get({action:"staffView", last, first}); },
  async loadStaffLogins(){ return this._get({action:"staffLogins"}); },
  async sendMail(to, subject, body){ return this._post({action:"sendMail", to, subject, body}); },
  async staffAlert(text){
    // Staff (v0.46.0): emergency alert — the endpoint emails Bismark
    // immediately. The recipient is fixed server-side; the caller
    // only supplies the note text.
    return this._post({action:"staffAlert", text});
  },
  async markTempPassword(email){ return this._post({action:"markTempPassword", email}); },
  async passwordResetDone(){ return this._post({action:"passwordResetDone"}); },
  async clockIn(payload){
    // Staff: {shiftId, time (ISO), lat, lng, acc} — location optional.
    return this._post(Object.assign({action:"clockIn"}, payload));
  },
  async clockOut(payload){
    return this._post(Object.assign({action:"clockOut"}, payload));
  },
  async loadMyClock(){ return this._get({action:"myclock"}); },
  async loadPendingClocks(){ return this._get({action:"pendingClocks"}); },
  async reviewClock(row, approve, hours){
    return this._post({action:"reviewClock", row, approve: !!approve, hours: Number(hours) || 0});
  },
  async reviewExpense(row, approve){
    return this._post({action: approve ? "approveExpense" : "rejectExpense", row});
  }
};

/* ---------- Shift time zones ----------
 * A shift's Start/End in Master Hours are the EVENT's local time, and the
 * shift carries its own IANA zone (col S). Staff see their local time
 * labeled ("8:30 AM – 4:30 PM PST"); the Tower (boss view) also shows the
 * Eastern equivalent so Bismark never has to do the math. */
window.TZHelp = (() => {
  const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
  const ET = "America/New_York";
  function parseMins(str){
    const m = String(str || "").trim().match(/^(\d{1,2}):(\d{2})\s*([AP]M)?$/i);
    if (!m) return null;
    let h = Number(m[1]) % 12;
    if (m[3] && m[3].toUpperCase() === "PM") h += 12;
    return h * 60 + Number(m[2]);
  }
  function offsetMs(zone, utcDate){
    const parts = {};
    new Intl.DateTimeFormat("en-US", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" })
      .formatToParts(utcDate).forEach(p => parts[p.type] = p.value);
    return Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second) - utcDate.getTime();
  }
  function instantFor(s, mins, addDays){
    const y = Number(s.year), mo = MONTHS.indexOf(s.month) + 1, d = Number(s.day) + (addDays || 0);
    const naive = Date.UTC(y, mo - 1, d, Math.floor(mins / 60), mins % 60);
    return new Date(naive - offsetMs(s.tz, new Date(naive)));
  }
  function fmtIn(instant, zone){
    return new Intl.DateTimeFormat("en-US", { timeZone: zone, hour: "numeric", minute: "2-digit" }).format(instant);
  }
  function abbr(s, mins, addDays){
    try {
      const parts = new Intl.DateTimeFormat("en-US", { timeZone: s.tz, timeZoneName: "short" }).formatToParts(instantFor(s, mins, addDays));
      const p = parts.find(x => x.type === "timeZoneName");
      return p ? p.value : "";
    } catch (e) { return ""; }
  }
  function range(s, boss){
    // Staff never see time zones at all — just their local time, plain.
    // Zone labels and the ET conversion are Bismark's tools, Tower only.
    // A shift can be saved before its times are confirmed (Bismark,
    // Nov 30 2026): with both times blank it reads "Time TBD"
    // everywhere instead of a broken " – ".
    if (!s) return "";
    const st = String(s.start || "").trim(), en = String(s.end || "").trim();
    if (!st && !en) return "Time TBD";
    if (!boss) return st + " – " + en;
    if (!s.tz) return st + " – " + en;
    const sm = parseMins(st), em = parseMins(en);
    if (sm == null || em == null) return st + " – " + en;
    const endAdd = em <= sm ? 1 : 0;
    const label = abbr(s, sm, 0);
    let out = s.start + " – " + s.end + (label ? " " + label : "");
    if (boss && s.tz !== ET) {
      out += " (" + fmtIn(instantFor(s, sm, 0), ET) + " – " + fmtIn(instantFor(s, em, endAdd), ET) + " ET)";
    }
    return out;
  }
  return { range };
})();

/* ---------- Shift status ----------
 * Three states, matching Bismark's flow: a shift he creates is Scheduled
 * until the work is approved (row turns yellow = Owed), then Paid once he
 * marks it paid. Before this, anything not yellow defaulted to "Paid" —
 * including jobs that hadn't happened yet. */
window.ShiftStatus = (s) => {
  if (!s) return "Paid";
  if (s.paidDate) return "Paid";
  const owed = (typeof s.owed === "boolean") ? s.owed : !s.paidDate;
  if (owed) return "Owed";
  const M = ["January","February","March","April","May","June","July","August","September","October","November","December"];
  const d = new Date(Number(s.year), M.indexOf(s.month), Number(s.day));
  const n = new Date();
  const today = new Date(n.getFullYear(), n.getMonth(), n.getDate());
  return d >= today ? "Scheduled" : "Paid";
};
