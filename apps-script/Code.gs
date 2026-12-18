/**
 * Command Tower — sync endpoint (Google Apps Script web app)
 *
 * Master Hours For Staff stays the source of truth. This endpoint is the
 * only bridge between the Tower web page and the sheet:
 *   GET  ?action=shifts&tab=2026&token=<Firebase ID token>  -> [shift, ...]
 *   GET  ?action=rates&token=<Firebase ID token>           -> [staff, ...]
 *   POST {action:"saveShift", token, tab, shift}           -> saved row, read back
 *   POST {action:"markPaid", token, tab, last, first}      -> {marked, paidDate}
 *   POST {action:"cancelShift", token, tab, shiftId}       -> {ok, cancelled} (admin; deletes the row; refuses a Paid row)
 *   POST {action:"submitExpense", token, tab, shiftId, date, amount,
 *         reason, note, fileName, fileMime, fileData(base64)} -> {status,...}
 *        Staff (approved, own shifts only): receipt file goes to Drive
 *        TESSA FILES/Receipts/<year>/<Month>/<YYYY-MM-DD> (one shared
 *        folder per date; splits into one subfolder per event only when
 *        a second event's receipt lands on the same date), filed by the
 *        SHIFT's date, named YYYY-MM-DD_Last-First_Event_$Amt;
 *        the submission is logged in the "Expense Submissions" tab.
 *        EXPENSE_AUTO_POST=false: status starts "Pending" and the amount
 *        reaches the shift's Expenses cell only when Bismark approves.
 *   POST {action:"approveExpense"|"rejectExpense", token, row} (admin)
 *        Approve does three things together: posts the amount to the
 *        shift's Expenses cell, marks the shift's row YELLOW (owed — even
 *        if the shift itself was already paid), so Who We Owe picks it up.
  *   POST {action:"staffAlert", token, text} -> {ok:true}
 *        Staff emergency alert (v0.46.0): any approved staffer; the
 *        endpoint emails Bismark immediately (fixed recipient, name
 *        from the Staff Logins record, text capped at 1000 chars).
 *   GET  ?action=mycal&token=...         -> {ok:true, feedUrl}
 *        Staff (V25): the caller's personal calendar subscribe
 *        link; generates their Calendar Token (Staff Logins col K)
 *        on first ask.
 *   GET  ?action=calfeed&k=<token>       -> text/calendar (PUBLIC)
 *        The token IS the credential (calendar apps cannot carry a
 *        Firebase token); the feed holds ONLY that staffer's shifts.
 *   GET  ?action=myexpenses&token=...    -> the caller's submissions
 *   GET  ?action=pendingExpenses&token=  -> Pending submissions (admin)
 *        Sets today's Paid date and clears the yellow highlight on every
 *        owed row for that person (the one write that changes row color,
 *        and only at Bismark's tap in the Tower after paying at the bank).
 *
 * Security: every call must carry a Firebase ID token from project
 * command-tower-72fbf, verified via Firebase Auth accounts:lookup.
 * Signups are NOT automatic: full (admin) data requires an admin account
 * (Bismark, or Role=admin + Status=approved in the "Staff Logins" tab);
 * a staffer's own rows require their approved row in that tab. Deploy as:
 *   Execute as: Me  |  Access: Anyone   (the token check is the lock;
 *   "Anyone" just lets the web page reach the endpoint without a Google
 *   sign-in redirect.)
 *
 * OWED RULE: a shift is owed when its row background is pale yellow
 * (#fff2cc, rgb 1 / 0.95 / 0.8). Paid date alone does not decide it.
 * SCHEDULED RULE: a newly saved shift that is neither owed nor paid
 * paints pale green (#d9ead3) — green = scheduled. Approving hours or
 * an expense repaints it yellow (owed); markPaid clears it (paid).
 *
 * Writes touch ONLY the input columns (A-K, M, N, Q, R). Formula columns
 * L (Total), O (Daily Total), P (Event Total) are never overwritten on
 * existing rows; on a brand-new row, L and O formulas are copied from the
 * previous row with the row number adjusted. Row color is otherwise never
 * changed by saveShift; markPaid is the single exception (see above).
 */

var SHEET_ID = "1Fbr7E1tPAG6LGBaztDwziTcZ_g9CFtbwAlnQdvI9AKo";
var FIREBASE_PROJECT = "command-tower-72fbf";
var FIREBASE_API_KEY = "AIzaSyDkQXokcJGmqQgs6i9gW6aHvPmIBsUZwv8";
var ADMIN_EMAILS = ["bismark@traveleventstaffing.com"];
var OWNER_EMAIL_ = "bismark@traveleventstaffing.com";
var VERIFY_DEBUG = "";
var YELLOW = "#fff2cc";
var GREEN = "#d9ead3";
var EXPENSE_AUTO_POST = false; // true = staff submissions post to the shift's Expenses cell immediately
var MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function verify_(token) {
  VERIFY_DEBUG = "";
  if (!token) { VERIFY_DEBUG = "no token sent"; return null; }
  // V13 SPEED: verifying costs a network round trip on EVERY request.
  // Cache token -> email for 10 minutes, keyed by a HASH of the token
  // (the token itself is never stored). Firebase tokens live 1 hour;
  // worst case a revoked token works a few extra minutes.
  var vCache = CacheService.getScriptCache();
  var vKey = "vfy_" + Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, token)).replace(/[^a-zA-Z0-9]/g, "").slice(0, 40);
  var vHit = vCache.get(vKey);
  if (vHit) return vHit;
  // Verify via Firebase Auth's accounts:lookup (POST, JSON body). Two earlier
  // attempts failed in production 2026-11-29: GET tokeninfo put the long ID
  // token in the URL ("Limit Exceeded: URLFetch URL Length"), and POST
  // tokeninfo rejected the token ("unauthorized"). accounts:lookup validates
  // the token for THIS project (the API key is project-scoped) and returns
  // the signed-in user's email; the ADMIN_EMAILS check below is the lock.
  var res = UrlFetchApp.fetch("https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=" + FIREBASE_API_KEY, {
      method: "post", contentType: "application/json",
    payload: JSON.stringify({ idToken: token }),   muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) { VERIFY_DEBUG = "lookup HTTP " + res.getResponseCode() + ": " + res.getContentText().slice(0, 180); return null; }
  var users = JSON.parse(res.getContentText()).users || [];
  if (!users.length) { VERIFY_DEBUG = "lookup returned no user"; return null; }
  var email = String(users[0].email || "").toLowerCase();
  if (!email) { VERIFY_DEBUG = "token has no email"; return null; }
  try { vCache.put(vKey, email, 600); } catch (e) { /* cache is best-effort */ }
  return email;
}

function isAdmin_(email) {
  // Bismark is always admin. Anyone else is admin only if he designated
  // them Role=admin AND Status=approved in the Staff Logins tab.
  if (ADMIN_EMAILS.indexOf(email) >= 0) return true;
  var rec = staffRecordFor_(email);
  return !!(rec && String(rec.role).toLowerCase() === "admin" && String(rec.status).toLowerCase() === "approved");
}

var SHEET_TZ_CACHE = null;
function sheetTz_() {
  // Times and dates must render exactly as they appear in Master Hours.
  // The script's own timezone runs 3 hours ahead of the spreadsheet's,
  // which shifted every displayed shift time +3h (8:30 AM showed as
  // 11:30 AM) until this fix — always format in the sheet's timezone.
  if (!SHEET_TZ_CACHE) SHEET_TZ_CACHE = SpreadsheetApp.openById(SHEET_ID).getSpreadsheetTimeZone();
  return SHEET_TZ_CACHE;
}
function fmtTime_(v) {
  if (Object.prototype.toString.call(v) === "[object Date]" && !isNaN(v)) {
    return Utilities.formatDate(v, sheetTz_(), "h:mm a");
  }
  return String(v == null ? "" : v);
}
function fmtReport_(v, tz) { if (Object.prototype.toString.call(v) === "[object Date]" && !isNaN(v)) { try { return Utilities.formatDate(v, tz || Session.getScriptTimeZone(), "h:mm a"); } catch (e) { return Utilities.formatDate(v, Session.getScriptTimeZone(), "h:mm a"); } } return String(v == null ? "" : v); }
function autoApprovePunch_(logSh, row, tab, shiftId, hrs) { try { var today = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "yyyy-MM-dd"); logSh.getRange(row, 13).setValue(hrs); logSh.getRange(row, 14).setValue("Approved " + today); SpreadsheetApp.flush(); var totalH = readClockLog_().filter(function (x) { return x.shiftId === shiftId && String(x.status).indexOf("Approved") === 0; }).reduce(function (a, x) { return a + num_(x.hours); }, 0); var ssA = SpreadsheetApp.openById(SHEET_ID); var shA = ssA.getSheetByName(tab); var rA = shA ? findShiftRowById_(shA, shiftId) : 0; if (rA) { shA.getRange(rA, 10).setValue(totalH); shA.getRange(rA, 1, 1, 18).setBackground(YELLOW); SpreadsheetApp.flush(); } bustShiftsCache_(tab); return true; } catch (e) { return false; } }
function fmtDate_(v) {
  if (Object.prototype.toString.call(v) === "[object Date]" && !isNaN(v)) {
    return Utilities.formatDate(v, sheetTz_(), "yyyy-MM-dd");
  }
  return String(v == null ? "" : v);
}
/* Dec 15 2026 (Bismark): document dates one format MM/DD/YYYY,
 * chronological oldest first (same date: alphabetical by type). */
function docDate_(v) {
  if (Object.prototype.toString.call(v) === "[object Date]" && !isNaN(v))
    return Utilities.formatDate(v, sheetTz_(), "MM/dd/yyyy");
  var s = String(v == null ? "" : v).trim(), m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  function p2(n) { return (n < 10 ? "0" : "") + n; }
  if (m) return p2(+m[2]) + "/" + p2(+m[3]) + "/" + m[1];
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return p2(+m[1]) + "/" + p2(+m[2]) + "/" + m[3];
  return s;
}
function docDateKey_(v) {
  var m = String(v || "").match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  return m ? (+m[3]) * 10000 + (+m[1]) * 100 + (+m[2]) : 0;
}
function sortDocsChrono_(rows) {
  return rows.slice().sort(function (a, b) {
    return docDateKey_(a.timestamp) - docDateKey_(b.timestamp) ||
      String(a.docType || "").localeCompare(String(b.docType || ""));
  });
}
function monthName_(v) {
  if (Object.prototype.toString.call(v) === "[object Date]" && !isNaN(v)) return MONTHS[v.getMonth()];
  var s = String(v == null ? "" : v).trim();
  var n = parseInt(s, 10);
  if (!isNaN(n) && String(n) === s && n >= 1 && n <= 12) return MONTHS[n - 1];
  return s;
}
function num_(v) { var n = Number(v); return isNaN(n) ? 0 : n; }
/* Dec 12 2026 (Bismark): a trailing space in a Master Hours name
 * ("Berry ") hid Jared Berry's only shift from his portal — exact
 * name matching is too brittle for hand-typed sheet data. Every
 * person match now trims and collapses whitespace. */
function normName_(v) { return String(v == null ? "" : v).trim().replace(/\s+/g, " ").toLowerCase(); }
function samePerson_(lastA, firstA, lastB, firstB) {
  return normName_(lastA) === normName_(lastB) && normName_(firstA) === normName_(firstB);
}

function rowToShift_(row, bg) {
  return {
    last: String(row[0] || "").trim(), first: String(row[1] || "").trim(),
    month: monthName_(row[2]), day: num_(row[3]), year: num_(row[4]),
    event: String(row[5] || ""), start: fmtTime_(row[6]), end: fmtTime_(row[7]),
    job: String(row[8] || ""), hours: num_(row[9]), rate: num_(row[10]),
    total: num_(row[11]), expenses: num_(row[12]), balanceToMin: num_(row[13]),
    dailyTotal: num_(row[14]), paidDate: fmtDate_(row[16]),
    shiftId: String(row[17] || ""), owed: String(bg || "").toLowerCase() === YELLOW,
    scheduled: String(bg || "").toLowerCase() === GREEN,
    paid: String(bg || "").toLowerCase() !== YELLOW && String(bg || "").toLowerCase() !== GREEN,
    city: "",
    tz: String(row[18] || ""), siteAddress: String(row[19] || ""),
    siteLat: num_(row[20]), siteLng: num_(row[21]), siteRadius: num_(row[22]), client: String(row[23] || ""), report: fmtReport_(row[24], row[18])
  };
}

/* Earnings — Year to Date (Bismark, Dec 14 2026, revised same day):
 * PAID shifts only. A shift counts once it is paid (row neither
 * yellow/owed nor green/scheduled); owed-but-unpaid shifts do NOT
 * count until Bismark pays them, and future scheduled shifts never
 * count. Shift pay only (Total column; expenses excluded). Computed
 * HERE in the endpoint data so the number is right even before a
 * cached portal page refreshes; the portal render applies the same
 * rule as fallback. */
function earningsYtd_(shifts) {
  var todayStr = Utilities.formatDate(new Date(), sheetTz_(), "yyyy-MM-dd");
  var year = Number(todayStr.slice(0, 4));
  var sum = 0;
  (shifts || []).forEach(function (s) {
    if (!s.paid || Number(s.year) !== year) return;
    var mi = MONTHS.indexOf(s.month);
    if (mi < 0) return;
    var dStr = s.year + "-" + ("0" + (mi + 1)).slice(-2) + "-" + ("0" + Number(s.day)).slice(-2);
    if (dStr > todayStr) return;
    sum += num_(s.total) || (num_(s.hours) * num_(s.rate) + num_(s.balanceToMin));
  });
  return Math.round(sum * 100) / 100;
}

function readShifts_(tabName) {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sh = ss.getSheetByName(tabName);
  if (!sh) throw new Error("Tab not found: " + tabName);
  var lastRow = sh.getLastRow();
  if (lastRow < 2) return [];
  var range = sh.getRange(2, 1, lastRow - 1, 25);
  var values = range.getValues();
  var bgs = range.getBackgrounds();
  var out = [];
  for (var i = 0; i < values.length; i++) {
    var r = values[i];
    if (!r[0] && !r[1] && !r[5]) continue; // skip blank rows
    if (String(r[8] || "").trim().toLowerCase() === "totals") continue; // per-person Totals rows are not shifts
    if (!monthName_(r[2])) continue; // rows with no month are subtotal/spacer rows, not shifts
    out.push(rowToShift_(r, bgs[i][0]));
  }
  return out;
}

/* ---------- V13 SPEED: cached shift reads ----------
 * readShifts_ pulls 500+ rows x 23 columns PLUS every cell background
 * (needed for the yellow/green rules) on every single request — that
 * is the bulk of the load time Bismark feels. Cache the built array
 * per tab for 60 seconds, chunked across CacheService's 100 KB
 * per-value limit. Every action that writes shift rows busts the
 * cache (saveShift, markPaid, reviewClock approve, approveExpense),
 * so the numbers Bismark sees after a change are never stale. A
 * direct edit in the sheet itself can lag by at most the 60 s TTL. */
var SHIFTS_CACHE_TTL = 60;
function readShiftsCached_(tabName) {
  var cache = CacheService.getScriptCache();
  var meta = cache.get("shiftsmeta_" + tabName);
  if (meta) {
    var n = parseInt(meta, 10), keys = [], got, joined = "", ok = true;
    for (var i = 0; i < n; i++) keys.push("shifts_" + tabName + "_" + i);
    got = cache.getAll(keys);
    for (var j = 0; j < n; j++) {
      var part = got[keys[j]];
      if (part == null) { ok = false; break; }
      joined += part;
    }
    if (ok) { try { return JSON.parse(joined); } catch (e) { /* fall through to a fresh read */ } }
  }
  var fresh = readShifts_(tabName);
  try {
    var s = JSON.stringify(fresh), put = {}, chunks = 0;
    for (var k = 0; k < s.length; k += 90000) { put["shifts_" + tabName + "_" + chunks] = s.slice(k, k + 90000); chunks++; }
    if (chunks) { cache.putAll(put, SHIFTS_CACHE_TTL); cache.put("shiftsmeta_" + tabName, String(chunks), SHIFTS_CACHE_TTL); }
  } catch (e) { /* cache is an optimization — never fail a read over it */ }
  return fresh;
}
function bustShiftsCache_(tabName) {
  try {
    var cache = CacheService.getScriptCache();
    var tabs = tabName ? [String(tabName)] : ["2025", "2026"];
    tabs.forEach(function (t) {
      var meta = cache.get("shiftsmeta_" + t);
      var n = meta ? parseInt(meta, 10) : 0;
      var keys = ["shiftsmeta_" + t];
      for (var i = 0; i < n + 3; i++) keys.push("shifts_" + t + "_" + i);
      cache.removeAll(keys);
    });
  } catch (e) { /* ignore */ }
}

function staffRecordByName_(last, first) {
  // V46 (Dec 4 2026): resolve a staffer's Staff Logins record by name —
  // the admin clock-in path. Only an APPROVED record counts: without
  // one the staffer has no working portal to see the punch in.
  // Returns {email, last, first, role, status} or null.
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sh = ss.getSheetByName("Staff Logins");
  if (!sh) return null;
  var vals = sh.getDataRange().getValues();
  for (var i = 1; i < vals.length; i++) {
    if (samePerson_(vals[i][1], vals[i][2], last, first)) {
      if (String(vals[i][4] || "").toLowerCase() !== "approved") return null;
      return { email: String(vals[i][0] || ""), last: String(vals[i][1] || ""), first: String(vals[i][2] || ""), role: String(vals[i][3] || "staff"), status: String(vals[i][4] || "") };
    }
  }
  return null;
}

function staffRecordFor_(email) {
  // Signups are NOT automatic: Bismark approves every account in the
  // "Staff Logins" tab of Master Hours (Email | Last | First | Role | Status)
  // and designates Role = admin or staff. No row (or Status not "approved")
  // means no access. The tab is created (headers only) on first check-in.
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sh = ss.getSheetByName("Staff Logins");
  if (!sh) {
    sh = ss.insertSheet("Staff Logins");
    sh.getRange(1, 1, 1, 5).setValues([["Email", "Last", "First", "Role", "Status"]]);
    return null;
  }
  var vals = sh.getDataRange().getValues();
  for (var i = 1; i < vals.length; i++) {
    if (String(vals[i][0] || "").trim().toLowerCase() === String(email || "").trim().toLowerCase()) {
      return { last: String(vals[i][1] || "").trim(), first: String(vals[i][2] || "").trim(), role: String(vals[i][3] || "staff"), status: String(vals[i][4] || ""), mustReset: String(vals[i][5] || ""), zone: String(vals[i][7] || ""), core: String(vals[i][11] || "") };
    }
  }
  return null;
}

function setMustReset_(email, val) {
  // Column F of Staff Logins: "Yes" = signed in with a temporary password,
  // must set their own before the portal shows anything. Set by the Tower's
  // account creator (admin) and cleared by the staffer after their reset.
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sh = ss.getSheetByName("Staff Logins");
  if (!sh) return false;
  if (!sh.getRange(1, 6).getValue()) sh.getRange(1, 6).setValue("Must Reset");
  var vals = sh.getDataRange().getValues();
  for (var i = 1; i < vals.length; i++) {
    if (String(vals[i][0] || "").toLowerCase() === String(email).toLowerCase()) {
      sh.getRange(i + 1, 6).setValue(val);
      SpreadsheetApp.flush();
      return true;
    }
  }
  return false;
}

function clearTempPw_(email) {
  // Column G of Staff Logins holds the temporary password Bismark issued.
  // When the staffer completes their first-login password change, the
  // stored temp password is wiped — an empty cell is his confirmation
  // that the staffer has logged in and set their own password.
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sh = ss.getSheetByName("Staff Logins");
  if (!sh) return false;
  var vals = sh.getDataRange().getValues();
  for (var i = 1; i < vals.length; i++) {
    if (String(vals[i][0] || "").toLowerCase() === String(email).toLowerCase()) {
      sh.getRange(i + 1, 7).setValue("");
      SpreadsheetApp.flush();
      return true;
    }
  }
  return false;
}


/* ---------- Time clock: staff clock in/out, Bismark approves ---------- */

function clockLog_() {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sh = ss.getSheetByName("Time Clock");
  if (!sh) {
    sh = ss.insertSheet("Time Clock");
    sh.getRange(1, 1, 1, 17).setValues([["Timestamp", "Email", "Last", "First", "Date", "Event", "Shift ID", "Tab", "Clock In", "Clock Out", "In Location", "Out Location", "Hours", "Status", "In Fence", "Out Fence", "Site"]]);
  } else if (!sh.getRange(1, 15).getValue()) {
    sh.getRange(1, 15, 1, 3).setValues([["In Fence", "Out Fence", "Site"]]);
  }
  return sh;
}

function readClockLog_() {
  var sh = clockLog_();
  var vals = sh.getDataRange().getValues();
  var out = [];
  for (var i = 1; i < vals.length; i++) {
    var r = vals[i];
    if (!r[1] && !r[6]) continue;
    out.push({ row: i + 1, email: String(r[1] || ""), last: String(r[2] || ""), first: String(r[3] || ""),
      date: String(r[4] || ""), event: String(r[5] || ""), shiftId: String(r[6] || ""), tab: String(r[7] || "2026"),
      clockIn: String(r[8] || ""), clockOut: String(r[9] || ""), inLoc: String(r[10] || ""), outLoc: String(r[11] || ""),
      hours: num_(r[12]), status: String(r[13] || ""),
      inFence: String(r[14] || ""), outFence: String(r[15] || ""), site: String(r[16] || "") });
  }
  return out;
}

function locStr_(body) {
  var lat = Number(body.lat), lng = Number(body.lng);
  if (!isFinite(lat) || !isFinite(lng) || (lat === 0 && lng === 0)) return "";
  var acc = Number(body.acc);
  return lat.toFixed(5) + "," + lng.toFixed(5) + (isFinite(acc) && acc > 0 ? " (±" + Math.round(acc) + "m)" : "");
}

function distM_(lat1, lng1, lat2, lng2) {
  var R = 6371000, p = Math.PI / 180;
  var a = Math.sin((lat2 - lat1) * p / 2) * Math.sin((lat2 - lat1) * p / 2) +
          Math.cos(lat1 * p) * Math.cos(lat2 * p) * Math.sin((lng2 - lng1) * p / 2) * Math.sin((lng2 - lng1) * p / 2);
  return 2 * R * Math.asin(Math.sqrt(a));
}

function fenceStr_(body, shiftRow) {
  // Geofence check: the punch location vs the shift's job site (Master
  // Hours cols T-W: address, lat, lng, radius m). FLAG ONLY — the punch
  // is always recorded; Bismark sees On site / AWAY at review.
  var lat = Number(body.lat), lng = Number(body.lng);
  if (!isFinite(lat) || !isFinite(lng) || (lat === 0 && lng === 0)) return "No GPS";
  var sLat = num_(shiftRow[20]), sLng = num_(shiftRow[21]);
  if (!sLat && !sLng) return "No site set";
  var rad = num_(shiftRow[22]); if (!(rad > 0)) rad = 500;
  var d = distM_(lat, lng, sLat, sLng);
  return (d <= rad ? "On site" : "AWAY") + " (" + Math.round(d) + " m)";
}

/* ---------- Staff expenses & receipts ---------- */

function expenseLog_() {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sh = ss.getSheetByName("Expense Submissions");
  if (!sh) {
    sh = ss.insertSheet("Expense Submissions");
    sh.getRange(1, 1, 1, 13).setValues([["Timestamp", "Email", "Last", "First", "Date", "Event", "Shift ID", "Tab", "Amount", "Reason", "Note", "Receipt", "Status"]]);
  }
  return sh;
}

function readExpenseLog_() {
  var sh = expenseLog_();
  var vals = sh.getDataRange().getValues();
  var out = [];
  for (var i = 1; i < vals.length; i++) {
    var r = vals[i];
    if (!r[1] && !r[6]) continue;
    out.push({ row: i + 1, timestamp: fmtDate_(r[0]), email: String(r[1] || ""), last: String(r[2] || ""), first: String(r[3] || ""),
      date: String(r[4] || ""), event: String(r[5] || ""), shiftId: String(r[6] || ""), tab: String(r[7] || "2026"),
      amount: num_(r[8]), reason: String(r[9] || ""), note: String(r[10] || ""), receipt: String(r[11] || ""), status: String(r[12] || "") });
  }
  return out;
}

function shiftDateStr_(monthV, dayV, yearV) {
  var mi = MONTHS.indexOf(monthName_(monthV)) + 1;
  var y = num_(yearV), d = num_(dayV);
  if (!mi || !y || !d) return "";
  function p2(n) { return (n < 10 ? "0" : "") + n; }
  return y + "-" + p2(mi) + "-" + p2(d);
}
function receiptDestFolder_(eDate, eEvent) {
  // The date folder stays FLAT while only one event has receipts for that
  // date. The moment a second event's receipt arrives for the same date,
  // the date splits into one subfolder per event — earlier receipts are
  // moved into their event's folder — so two events on one day never mix,
  // and a lone event never gets a subfolder it doesn't need.
  var dateFolder = receiptsFolder_(eDate);
  var safeEvent = String(eEvent || "").replace(/[\\/:*?"<>|]/g, "").trim() || "Event";
  var subs = dateFolder.getFolders(), hasSubs = false;
  while (subs.hasNext()) { hasSubs = true; var sf = subs.next(); if (sf.getName() === safeEvent) return sf; }
  if (hasSubs) return dateFolder.createFolder(safeEvent);
  var log = expenseLog_().getDataRange().getValues();
  var priorEvents = {};
  for (var i = 1; i < log.length; i++) {
    if (String(log[i][4]) === String(eDate) && String(log[i][11] || "")) priorEvents[String(log[i][5] || "")] = true;
  }
  var prior = Object.keys(priorEvents);
  if (!prior.length || (prior.length === 1 && priorEvents[eEvent])) return dateFolder;
  if (prior.length === 1) {
    var firstSafe = prior[0].replace(/[\\/:*?"<>|]/g, "").trim() || "Event";
    var firstFolder = dateFolder.createFolder(firstSafe);
    for (var j = 1; j < log.length; j++) {
      if (String(log[j][4]) === String(eDate) && String(log[j][5] || "") === prior[0]) {
        var mm = String(log[j][11] || "").match(/\/d\/([A-Za-z0-9_-]+)/);
        if (mm) { try { DriveApp.getFileById(mm[1]).moveTo(firstFolder); } catch (e) {} }
      }
    }
  }
  return dateFolder.createFolder(safeEvent);
}
function receiptsFolder_(eDate) {
  // TESSA FILES > Receipts > <Year> > <Month> > <YYYY-MM-DD> — ONE shared
  // folder per date: everyone who uploads for the same date lands together.
  var MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  var parts = String(eDate).split("-");
  var monthLabel = MONTHS[parseInt(parts[1], 10) - 1] || "Unknown";
  function child_(parent, name) {
    var it = parent.getFoldersByName(name);
    return it.hasNext() ? it.next() : parent.createFolder(name);
  }
  var root = null;
  try { root = DriveApp.getFolderById("19pkxz8Cev32NQFRi_0B8A91eEJNzj_Wp"); } catch (e) { root = null; }
  if (!root) {
    var rootIt = DriveApp.getFoldersByName("TESSA FILES");
    root = rootIt.hasNext() ? rootIt.next() : DriveApp.createFolder("TESSA FILES");
  }
  return child_(child_(child_(child_(root, "Receipts"), parts[0]), monthLabel), String(eDate));
}

function invoicesFolder_(eDate) {
  // TESSA FILES > Staff Invoices > <Year> > <Month> > <YYYY-MM-DD> — the SAME
  // folder rule as expense receipts (Dec 7 2026, Bismark): one shared
  // folder per shift date; every invoice for that date lands together.
  var MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  var parts = String(eDate).split("-");
  var monthLabel = MONTHS[parseInt(parts[1], 10) - 1] || "Unknown";
  function child_(parent, name) {
    var it = parent.getFoldersByName(name);
    return it.hasNext() ? it.next() : parent.createFolder(name);
  }
  var root = null;
  try { root = DriveApp.getFolderById("19pkxz8Cev32NQFRi_0B8A91eEJNzj_Wp"); } catch (e) { root = null; }
  if (!root) {
    var rootIt = DriveApp.getFoldersByName("TESSA FILES");
    root = rootIt.hasNext() ? rootIt.next() : DriveApp.createFolder("TESSA FILES");
  }
  return child_(child_(child_(child_(root, "Staff Invoices"), parts[0]), monthLabel), String(eDate));
}

/* ---------- Staff documents (onboarding files) ----------
 * Staff upload their own onboarding paperwork (W-9, photo ID, guide
 * license, certifications) from the portal's Documents section.
 * APPROVAL-FIRST (Dec 1 2026): an upload lands in Drive under
 * TESSA FILES > Staff Documents > "_Pending" > "Last, First" and is
 * logged with Status "Pending". Only when Bismark approves it in the
 * Tower (reviewDocument) does the file move into the person's
 * onboarding folder, TESSA FILES > Onboarding > <their city> >
 * "Last, First" (V28 — Bismark's rule: approved paperwork lives
 * under Onboarding, sorted by the staffer's city/zone). REJECTED
 * files are DELETED from Drive (V28 — Bismark: a rejected document
 * was sent in error and should not stay in Drive); the log row
 * keeps Status "Rejected" and the staffer sees "Needs redo".
 * Files are named YYYY-MM-DD_Last-First_DocType.ext (the UPLOAD
 * date — these are not tied to a shift, unlike receipts). The log
 * tab carries Status (col I) and the Drive FileId (col J) so the
 * approval can move the file. Rows logged before V20 have no
 * status — they were filed directly under the old flow and read
 * back as "Approved".
 * V23 (Dec 1 2026): documents also arrive by EMAIL — staff reply
 * to the packet email with the files attached and
 * checkDocumentReplies_ (below) files them into this same pending
 * flow. The portal no longer takes uploads. */

var DOC_TYPES = ["W-9", "Direct Deposit Form", "Liability Waiver", "Code of Conduct", "Tour Guide License", "Photo ID", "Guide License", "Certification", "Insurance", "Signed Agreement", "1099", "Invoice", "Other"];

function docLog_() {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sh = ss.getSheetByName("Staff Documents");
  if (!sh) {
    sh = ss.insertSheet("Staff Documents");
    sh.getRange(1, 1, 1, 10).setValues([["Timestamp", "Email", "Last", "First", "Doc Type", "File Name", "Drive URL", "Note", "Status", "FileId"]]);
  } else if (!sh.getRange(1, 9).getValue()) {
    sh.getRange(1, 9, 1, 2).setValues([["Status", "FileId"]]);
  }
  return sh;
}

function staffInvoiceLog_() {
  // Numbering + dedupe ledger for generated staff invoices (Dec 10 2026,
  // Bismark): their own series TES INV 001, 002, ... — client invoices
  // keep the separate INV sequence and are never touched here.
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sh = ss.getSheetByName("Staff Invoice Log");
  if (!sh) {
    sh = ss.insertSheet("Staff Invoice Log");
    sh.getRange(1, 1, 1, 9).setValues([["Number", "Date", "Staffer", "Email", "Shifts", "Hours", "Amount", "File name", "Drive URL"]]);
  }
  return sh;
}

function escHtml_(v) {
  return String(v == null ? "" : v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function readDocLog_() {
  var sh = docLog_();
  var vals = sh.getDataRange().getValues();
  var out = [];
  for (var i = 1; i < vals.length; i++) {
    var r = vals[i];
    if (!r[1] && !r[5]) continue;
    out.push({ row: i + 1, timestamp: docDate_(r[0]), email: String(r[1] || ""), last: String(r[2] || ""), first: String(r[3] || ""),
      docType: String(r[4] || ""), fileName: String(r[5] || ""), url: String(r[6] || ""), note: String(r[7] || ""),
      status: String(r[8] || ""), fileId: String(r[9] || "") });
  }
  return out;
}

function tessaRoot_() {
  var root = null, idErr = null;
  try { root = DriveApp.getFolderById("19pkxz8Cev32NQFRi_0B8A91eEJNzj_Wp"); } catch (e) { root = null; idErr = e; }
  if (!root) {
    try {
      var rootIt = DriveApp.getFoldersByName("TESSA FILES");
      root = rootIt.hasNext() ? rootIt.next() : DriveApp.createFolder("TESSA FILES");
    } catch (e2) {
      throw new Error("TESSA FILES folder not reachable. By ID: " + (idErr ? idErr.message : "ok") + " | By name: " + e2.message);
    }
  }
  return root;
}

/* Editor diagnostic: run in the Apps Script editor to check (and
 * authorize) this script's Drive access. Results in the Execution log. */
function testDriveAccess() {
  try {
    var f = DriveApp.getFolderById("19pkxz8Cev32NQFRi_0B8A91eEJNzj_Wp");
    Logger.log("getFolderById OK: " + f.getName());
  } catch (e) {
    Logger.log("getFolderById FAILED: " + e.message);
  }
    try {
    var it = DriveApp.getFoldersByName("TESSA FILES");
    Logger.log("getFoldersByName: hasNext=" + it.hasNext());
  } catch (e2) {
    Logger.log("getFoldersByName FAILED: " + e2.message);
  }
}

/* Editor diagnostic: run in the Apps Script editor to check (and
 * authorize) this script's Gmail access — the packet-returns intake
 * below reads staff replies. Results in the Execution log. */
function testGmailAccess() {
  try {
    var threads = GmailApp.search("newer_than:7d", 0, 1);
    Logger.log("GmailApp.search OK: " + threads.length + " thread(s) returned");
  } catch (e) {
    Logger.log("GmailApp.search FAILED: " + e.message);
  }
}

function docPersonName_(last, first) {
  return (String(last || "").trim() + ", " + String(first || "").trim()).replace(/[\\/:*?"<>|]/g, "").trim() || "Unknown";
}

function staffDocsFolder_(last, first) {
  function child_(parent, name) {
    var it = parent.getFoldersByName(name);
    return it.hasNext() ? it.next() : parent.createFolder(name);
  }
  return child_(child_(tessaRoot_(), "Staff Documents"), docPersonName_(last, first));
}

function staffDocsPendingFolder_(last, first) {
  // The approval-first holding area: uploads wait here until Bismark
  // approves them in the Tower; approval moves the file into the
  // person's staffDocsFolder_ above.
  function child_(parent, name) {
    var it = parent.getFoldersByName(name);
    return it.hasNext() ? it.next() : parent.createFolder(name);
  }
  return child_(child_(child_(tessaRoot_(), "Staff Documents"), "_Pending"), docPersonName_(last, first));
}

function approvedDocsFolder_(last, first, email) {
  // V28: approved onboarding paperwork files under TESSA FILES >
  // Onboarding > <city> > "Last, First" — the city is the staffer's
  // first Zone tag from Staff Logins (set at onboarding); staff with
  // no zone on file land in "Unassigned" so nothing is ever lost.
  function child_(parent, name) {
    var it = parent.getFoldersByName(name);
    return it.hasNext() ? it.next() : parent.createFolder(name);
  }
  var city = "";
  var rec = email ? staffRecordFor_(String(email).toLowerCase()) : null;
  if (rec && rec.zone) city = String(rec.zone).split(",")[0].trim();
  if (!city) city = "Unassigned";
  return child_(child_(child_(tessaRoot_(), "Onboarding"), city), docPersonName_(last, first));
}

function backfillOnboardingDocs_() {
  var roster = roster1099_();
  var byFolderName = {};
  roster.forEach(function (r) { byFolderName[docPersonName_(r.last, r.first).toLowerCase()] = r; });
  var filedIds = {};
  readDocLog_().forEach(function (r) { if (r.fileId) filedIds[r.fileId] = true; });
  var log = docLog_(), added = 0, skippedFolders = 0;

  function sweepPersonFolder_(folder) {
    var rec = byFolderName[folder.getName().trim().toLowerCase()];
    if (!rec) { skippedFolders++; return; }
    var files = folder.getFiles();
    while (files.hasNext()) {
      var f = files.next();
      if (filedIds[f.getId()]) continue;
      filedIds[f.getId()] = true;
      log.appendRow([f.getDateCreated ? f.getDateCreated() : new Date(), rec.email, rec.last, rec.first,
      guessDocType_(f.getName()), f.getName(), f.getUrl(), "On file - added from your Drive paperwork folder", "Approved", f.getId()]);
      added++;
    }

  }
  var onbIt = tessaRoot_().getFoldersByName("Onboarding");
  if (onbIt.hasNext()) {
    var cities = onbIt.next().getFolders();

    while (cities.hasNext()) {
      var people = cities.next().getFolders();
      while (people.hasNext()) sweepPersonFolder_(people.next());

    }

  }
  var sdIt = tessaRoot_().getFoldersByName("Staff Documents");
  if (sdIt.hasNext()) {
    var folks = sdIt.next().getFolders();
    while (folks.hasNext()) {
      var pf = folks.next();
      if (pf.getName() === "_Pending") continue;
      sweepPersonFolder_(pf);

    }

  }
  if (added) SpreadsheetApp.flush();
  Logger.log("backfillOnboardingDocs_: added " + added + ", unmatched folders " + skippedFolders);
  return { added: added, unmatchedFolders: skippedFolders };

}
function backfillOnboardingDocsNow() { return backfillOnboardingDocs_(); }

/* ---------- Onboarding packets ----------
 * A packet = the checklist of documents Bismark asks one staffer
 * for (sendPacket, from the Tower). Packets live in their own tab;
 * each item's live status is resolved from the Staff Documents log
 * (the newest upload of that type for that staffer): Approved /
 * Pending / Rejected, or "Requested" when nothing has come in. */

function packetsSheet_() {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sh = ss.getSheetByName("Packets");
  if (!sh) {
    sh = ss.insertSheet("Packets");
    sh.getRange(1, 1, 1, 6).setValues([["Timestamp", "Email", "Last", "First", "Items", "Status"]]);
  }
  return sh;
}

function readPackets_() {
  var vals = packetsSheet_().getDataRange().getValues();
  var docs = readDocLog_();
  var out = [];
  for (var i = 1; i < vals.length; i++) {
    var r = vals[i];
    if (!r[1] && !r[2]) continue;
    var email = String(r[1] || "");
    var items = String(r[4] || "").split(",").map(function (x) { return x.trim(); }).filter(Boolean).map(function (item) {
      var st = "Requested";
      for (var j = docs.length - 1; j >= 0; j--) {
        if (docs[j].email.toLowerCase() === email.toLowerCase() && docs[j].docType === item) {
          st = docs[j].status || "Approved"; // pre-V20 uploads were filed directly
          break;
        }
      }
      return { item: item, status: st };
    });
    out.push({ row: i + 1, email: email, last: String(r[2] || ""), first: String(r[3] || ""), status: String(r[5] || "Open"), items: items });
  }
  return out;
}

/* ---------- Automatic onboarding (Dec 1 2026) ----------
 * When Bismark adds a row to the Staff Logins tab, the new staffer
 * onboards themselves: a time-driven trigger (every 5 minutes, see
 * createOnboardingTrigger) finds rows with an email and an empty
 * "Onboarded" stamp (Staff Logins col J) and, for each: generates a
 * temp password if none is on file, flags Must Reset, creates the
 * Firebase account, opens the standard packet (Bismark's four forms:
 * W-9, Direct Deposit Form, Liability Waiver, Code of Conduct), and
 * emails the staffer their sign-in + the forms as attachments.
 * Column J is stamped ONLY when every step succeeded — a failure
 * leaves it empty so the next run retries that row.
 * NOTE for go-live: all pre-existing staff must have col J stamped
 * BEFORE the trigger is installed, or they would all be emailed. */

var DEFAULT_PACKET_ITEMS = ["W-9", "Direct Deposit Form", "Liability Waiver", "Code of Conduct"];
/* The packet masters: Bismark's own blank forms, filed in Drive
 * (TESSA FILES > Onboarding Packet). The packet email attaches the
 * master for every item in the packet that has one. */
 var PACKET_MASTERS = [
    { item: "W-9", id: "19RSxroUEW8Im93mJxusVcNd7I40pDK8f" },
    { item: "Direct Deposit Form", id: "1tcFidtiTptTe0xRqVAM3ugXCryDDtdaR" },
    { item: "Liability Waiver", id: "1mWuK32RXihob9el1LupIzVcWSGhIQ_Nr" },
    { item: "Code of Conduct", id: "1uc4hDPxhJDyImNIgcocvr7AUqJb2cEB2" }
 ];
 /* The four standard items carry Bismark's exact instruction suffixes
 in the email checklist; any other item in a packet renders plain. */
 var PACKET_ITEM_LINES = {
  "W-9": "W-9 — complete and sign",
  "Direct Deposit Form": "Direct Deposit Form — complete",
  "Liability Waiver": "Liability Waiver — read and sign",
  "Code of Conduct": "Code of Conduct — read and sign"
 }
 /* The packet email (wording approved by Bismark verbatim, Dec 1
   * 2026; V23 changed ONLY the two return instructions to
 * reply-by-email — Bismark's Dec 1 decision that documents come
 * back as email attachments, not portal uploads. v0.53.0: body
 * restored to Bismark's exact approved text after test 3 caught
 * drift — the full return instructions (subject-line note +
 * parenthetical), the new "name each file" line after the doc
 * list, the license line's "of it as well" wording, and NO
 * sign-off after the closing paragraph). tempPw null = the
 * the Tower's packetMail variant: the person already has their
 * login, so the "Sign in with" block is replaced by a pointer to
 * the credentials Bismark gave them — everything after the
 * sign-in block is identical in both variants. */
   function packetEmail_(first, email, tempPw, items) {
  items = (items && items.length) ? items : DEFAULT_PACKET_ITEMS;
  var lines = [];
  DEFAULT_PACKET_ITEMS.forEach(function (x) { if (items.indexOf(x) >= 0) lines.push("- " + PACKET_ITEM_LINES[x]); });
  items.forEach(function (x) { if (!PACKET_ITEM_LINES[x]) lines.push("- " + x); });
  var signin = tempPw
    ? "Sign in with:\n" +
      "Email: " + email + "\n" +
      "Temporary password: " + tempPw + "\n" +
      "You'll be asked to set your own password the first time you sign in.\n\n"
  : "Sign in to your staff portal with the email and password Bismark gave you.\n\n";
  var body = (first ? "Hi " + first + "," : "Hello,") + "\n\n" +
  "Welcome to Travel Event Staffing — we're glad to have you on the team.\n\n" +
  "Your staff portal is where your schedule, hours, and pay live:\n" +
  "https://tesnyc.github.io/website/portal/\n\n" +
  signin +
  "Attached is your onboarding packet. Please complete these documents and reply to this email with each one attached, along with your full name in the subject line if it's not already there. (You can reply to this email — just attach a copy to your reply.)\n" +
  lines.join("\n") + "\n\n" +
"Please name each file with your name and what it is — for example: John Smith — W-9.\n\n" +
  "If your role requires a tour guide license or another professional license, please attach a copy of it as well. A driver's license is not required.\n\n" +
  "Each document is reviewed by us, and once approved it's filed to your staff record automatically. If an item needs another look, we'll let you know by email — just reply again with the corrected document.";
  return { subject: "Welcome to Travel Event Staffing — your onboarding packet", body: body };
 }

 /* Attach Bismark's blank forms to the packet email, then send it. */
 function sendPacketEmail_(email, first, tempPw, items) {
  var mail = packetEmail_(first, email, tempPw, items);
  items = (items && items.length) ? items : DEFAULT_PACKET_ITEMS;
  var blobs = [];
  PACKET_MASTERS.forEach(function (m) {
    if (items.indexOf(m.item) >= 0) blobs.push(DriveApp.getFileById(m.id).getBlob());
  });
  if (blobs.length) {
    tesMutedMail_({ to: email, subject: mail.subject, body: mail.body, attachments: blobs, name: "Travel Event Staffing"});
 } else {
        tesMutedMail_(email, mail.subject, mail.body);
 }
}

function genTempPassword_() {
  // 10 chars from an unambiguous alphabet (no 0/O/1/l/I lookalikes).
  var chars = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789";
  var pw = "";
  for (var i = 0; i < 10; i++) pw += chars.charAt(Math.floor(Math.random() * chars.length));
  return pw;
}

/* Onboard ONE Staff Logins row (sh = the Staff Logins sheet,
 * rowIndex = 1-based sheet row). The full routine: temp password
 * (col G) + Must Reset (col F) if blank, the Firebase account, the
 * standard packet row, the welcome email WITH the temp password,
 * and — only when every step succeeded — the col J stamp. Returns
 * true on full success; on any failure it logs, leaves col J blank
 * (so the 5-minute checker retries the row), and returns false.
 * Called by the checker below and by the Tower's one-button
 * onboardStaff action (v0.51.0). */
/* The specific failure of the most recent onboardStaffRow_ call in
 * this execution ("" when it succeeded or failed generically). The
 * onboardStaff dispatch reads it to surface the v0.52.1
 * "account-exists" outcome distinctly; the checker ignores it. */
var ONBOARD_ROW_ERROR_ = "";

function onboardStaffRow_(sh, rowIndex) {
  ONBOARD_ROW_ERROR_ = "";
  var r = sh.getRange(rowIndex, 1, 1, 12).getValues()[0];
  var email = String(r[0] || "").trim();
  if (!email) return false;
  if (String(r[9] || "").trim()) return false; // already onboarded
  try {
    var last = String(r[1] || ""), first = String(r[2] || "");
    // 1. Temp password (col G) + Must Reset (col F), if not set.
    var tempPw = String(r[6] || "").trim();
    if (!tempPw) {
      tempPw = genTempPassword_();
      sh.getRange(rowIndex, 7).setValue(tempPw);
    }
    if (!String(r[5] || "").trim()) sh.getRange(rowIndex, 6).setValue("Yes");
    SpreadsheetApp.flush();
    // 2. Firebase account (FIREBASE_API_KEY is the project's web
    // API key — the same one tower/firebase-config.js carries).
    // EMAIL_EXISTS means an account is already there — proceed ONLY
    // if its password IS this row's temp password (a retry of our
    // own onboarding). Any other password means a stale or foreign
    // account (e.g. an old self-signup): the temp password we are
    // about to email would not work, so stop here — before any
    // packet row or email — with a distinct error (v0.52.1).
    var res = UrlFetchApp.fetch("https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=" + FIREBASE_API_KEY, {
        method: "post", contentType: "application/json",
        payload: JSON.stringify({ email: email, password: tempPw, returnSecureToken: false }),
        muteHttpExceptions: true });
    if (res.getResponseCode() !== 200) {
      var errMsg = "HTTP " + res.getResponseCode();
      try { errMsg = JSON.parse(res.getContentText()).error.message || errMsg; } catch (e) {}
      if (errMsg === "EMAIL_EXISTS") {
      var siRes = UrlFetchApp.fetch("https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=" + FIREBASE_API_KEY, {
        method: "post", contentType: "application/json",
        payload: JSON.stringify({ email: email, password: tempPw, returnSecureToken: false }),
        muteHttpExceptions: true });
      if (siRes.getResponseCode() !== 200) throw new Error("ACCOUNT_EXISTS_OTHER_PASSWORD");
  } else {
      throw new Error("Firebase signUp failed: " + errMsg);
  }
    }
    // 3. The standard packet — unless an Open packet for this email
    // already exists (a retry after a partial run must not stack a
    // second packet row for the same person).
    var pk = packetsSheet_();
    var pkVals = pk.getDataRange().getValues();
    var pkExists = false;
    for (var j = 1; j < pkVals.length; j++) {
      if (String(pkVals[j][1] || "").trim().toLowerCase() === email.toLowerCase() &&
        String(pkVals[j][5] || "").trim() === "Open") { pkExists = true; break; }
    }
    if (!pkExists) pk.appendRow([new Date(), email, last, first, DEFAULT_PACKET_ITEMS.join(", "), "Open"]);
    SpreadsheetApp.flush();
    // 4. The welcome email — sign-in + the packet forms attached.
    sendPacketEmail_(email, first, tempPw, DEFAULT_PACKET_ITEMS);
    // 5. Stamp Onboarded (col J) — only after everything above ran.
    sh.getRange(rowIndex, 10).setValue(Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "yyyy-MM-dd HH:mm"));
    SpreadsheetApp.flush();
    return true;
  } catch (err) {
    ONBOARD_ROW_ERROR_ = (err && err.message) || "";
  Logger.log("onboardStaffRow_ row " + rowIndex + " (" + email + "): " + (err && err.message || err));
    return false;
  }
}

function checkNewStaffOnboarding_() {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sh = ss.getSheetByName("Staff Logins");
  if (!sh) return;
  if (!sh.getRange(1, 10).getValue()) sh.getRange(1, 10).setValue("Onboarded");
  var vals = sh.getDataRange().getValues();
  for (var i = 1; i < vals.length; i++) {
    var email = String(vals[i][0] || "").trim();
    if (!email) continue;
    if (String(vals[i][9] || "").trim()) continue; // already onboarded
    onboardStaffRow_(sh, i + 1);
  }

  // Keep the Coordination sheet's Greeter/Driver dropdowns in step
  // with the roster (V22). Isolated: a dropdown failure must never
  // break onboarding.
  try { refreshCoordDropdowns_(); } catch (e) { Logger.log("refreshCoordDropdowns_: " + (e && e.message || e)); }
  // Packet returns by email (V23): file staff replies to the packet
  // email into the same _Pending approval queue. Isolated for the
  // same reason — an intake failure must never break onboarding.
  try { checkDocumentReplies_(); } catch (e) { Logger.log("checkDocumentReplies_: " + (e && e.message || e)); }
  // Client POB texts (V24): drain the "Client Texts" outbox via
  // Twilio on this same ride. Isolated for the same reason — an
  // SMS failure must never break onboarding.
  try { sendQueuedClientTexts_(); } catch (e) { Logger.log("sendQueuedClientTexts_: " + (e && e.message || e)); }
}


/* Run ONCE from the Apps Script editor to install the 5-minute
 * onboarding trigger (safe to re-run — it replaces its own). */
function createOnboardingTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === "checkNewStaffOnboarding_") ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger("checkNewStaffOnboarding_").timeBased().everyMinutes(5).create();
}
/* ---------- Packet returns by email (V23, Dec 1 2026) ----------
 * Staff do NOT upload documents in the portal (Bismark's call: some
 * staff are older; replying to an email is simpler). The packet
 * email now tells them to reply with each completed document
 * attached, and this checker — riding the same 5-minute trigger as
 * the onboarding checker — files those replies into the SAME
 * approval-first flow as a portal upload: the file waits in
 * TESSA FILES > Staff Documents > "_Pending" > "Last, First" and a
 * Staff Documents log row lands with Status "Pending", so Bismark
 * approves/rejects in the Tower exactly as before.
 * Only replies from a Staff Logins address are processed (v0.51.0:
 * or, failing that, an address on a Packets row — see
 * packetRecordFor_) — anything else is left untouched. The
 * document type is guessed from the filename; a guess of "Other"
 * is flagged "type to confirm" and Bismark confirms/corrects it
 * in the Tower at approval (reviewDocument writes the confirmed
 * type back).
 *
 * v0.53.0 REWRITE (test 3, Dec 1 2026): two verified failures —
 * (a) a staffer's second reply in the same thread was silently
 * skipped when it came from an address that isn't the roster
 * address (matching was per-message, sender-only); (b) the same
 * attachment got filed TWICE because dedupe relied on the
 * thread-level "TessaFiled" label + search exclusion, which
 * raced between runs. Now: the staffer is identified ONCE per
 * thread — by any message's sender, or failing that by the
 * thread-starter packet message's recipient — and dedupe is a
 * per-MESSAGE ledger, the "Intake Seen" tab (Message ID | Filed
 * At, rows pruned past 60 days). The search no longer excludes
 * labeled threads; the label is still applied at the end for
 * tidiness but never gates anything. */
function guessDocType_(fileName) {
  var fn = String(fileName || "").toLowerCase();
  if (fn.indexOf("w-9") >= 0 || fn.indexOf("w9") >= 0) return "W-9";
  if (fn.indexOf("deposit") >= 0) return "Direct Deposit Form";
  if (fn.indexOf("waiver") >= 0 || fn.indexOf("liability") >= 0) return "Liability Waiver";
  if (fn.indexOf("conduct") >= 0) return "Code of Conduct";
  if (fn.indexOf("license") >= 0 || fn.indexOf("licence") >= 0) return "Tour Guide License";
  if (fn.indexOf("photo") >= 0 || fn.indexOf("id") >= 0) return "Photo ID";
  return "Other";
}
/* Fallback for the intake (v0.51.0): a packet recipient with NO
 * Staff Logins row — possible for Tower sends made before the
 * one-button rebuild, which recorded the packet without adding the
 * person to the roster, so their emailed documents matched nobody
 * and never reached the approval queue. The Packets row carries the
 * name the packet was sent under — enough to file the returns into
 * the same pending flow. (New Tower sends always create the Staff
 * Logins row first, via onboardStaff.) */
function packetRecordFor_(email) {
  var vals = packetsSheet_().getDataRange().getValues();
  for (var i = 1; i < vals.length; i++) {
    if (String(vals[i][1] || "").trim().toLowerCase() === String(email).toLowerCase()) {
      return { last: String(vals[i][2] || ""), first: String(vals[i][3] || "") };
    }
  }
  return null;
}

/* Pull the bare email address out of a From/To header value. */
function gmailAddr_(header) {
var m = String(header || "").match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/);
return m ? m[0].toLowerCase() : "";
}

/* "Intake Seen" tab in Master Hours (v0.53.0): the email-reply
 * intake's dedupe ledger — one row per Gmail message whose
 * attachments were filed. Created on first use, like the other
 * tabs. Per-message (not per-thread) so a second reply in the
 * same thread files its new documents without re-filing the
 * first reply's. */
function intakeSeenSheet_() {
var ss = SpreadsheetApp.openById(SHEET_ID);
var sh = ss.getSheetByName("Intake Seen");
if (!sh) {
sh = ss.insertSheet("Intake Seen");
sh.getRange(1, 1, 1, 2).setValues([["Message ID", "Filed At"]]);
}
return sh;
}

function checkDocumentReplies_() {
  var label = GmailApp.getUserLabelByName("TessaFiled") || GmailApp.createLabel("TessaFiled");
  var DOC_EXTS = [".pdf", ".jpg", ".jpeg", ".png", ".heic", ".doc", ".docx"];
  // NEVER Session.getEffectiveUser() here: in the time-driven
  // trigger context that call throws (the project has no
  // userinfo.email scope), which killed the intake before it
  // started on every run — BUG-007, found Dec 1 2026 in test 5
  // (execution logs: "checkDocumentReplies_: You do not have
  // permission to call Session.getEffectiveUser"). The packet
  // sender is always the owner's own address, so it is a constant.
  var owner = OWNER_EMAIL_;

// Load the dedupe ledger; prune rows older than 60 days (the
// search window) while we're here.
var seenSh = intakeSeenSheet_();
var seenVals = seenSh.getDataRange().getValues();
var seen = {};
var keepRows = [];
var cutoff = new Date().getTime() - 60 * 24 * 60 * 60 * 1000;
for (var s = 1; s < seenVals.length; s++) {
var seenId = String(seenVals[s][0] || "");
if (!seenId) continue;
var filedAt = seenVals[s][1] instanceof Date ? seenVals[s][1].getTime() : new Date(seenVals[s][1]).getTime();
if (filedAt && filedAt < cutoff) continue; // stale — pruned
seen[seenId] = true;
keepRows.push([seenId, seenVals[s][1]]);
}
if (keepRows.length !== seenVals.length - 1) {
seenSh.clearContents();
seenSh.getRange(1, 1, 1, 2).setValues([["Message ID", "Filed At"]]);
if (keepRows.length) seenSh.getRange(2, 1, keepRows.length, 2).setValues(keepRows);
}

// No -label: exclusion: the ledger, not the label, dedupes.
var threads = GmailApp.search('subject:"Welcome to Travel Event Staffing" has:attachment newer_than:60d', 0, 20);
  for (var t = 0; t < threads.length; t++) {
    var thread = threads[t];
    var messages = thread.getMessages();
    
// Identify the staffer ONCE for the whole thread: (1) any
// message whose sender is on the roster / a Packets row, or
// (2) the thread-starter packet message's recipient (To).
// A reply from a personal address still files, because the
// packet itself names who the thread belongs to.
var rec = null, recEmail = "";
for (var i = 0; i < messages.length && !rec; i++) {
var snd = gmailAddr_(messages[i].getFrom());
if (!snd) continue;
var rSnd = staffRecordFor_(snd);
if (!rSnd) rSnd = packetRecordFor_(snd); // packet sent, but no Staff Logins row (pre-v0.51.0)
if (rSnd) { rec = rSnd; recEmail = snd; }
}
for (var j = 0; j < messages.length && !rec; j++) {
if (gmailAddr_(messages[j].getFrom()) !== owner) continue; // packet sends come from the account owner
var to = gmailAddr_(messages[j].getTo());
if (!to) continue;
var rTo = staffRecordFor_(to);
if (!rTo) rTo = packetRecordFor_(to);
if (rTo) { rec = rTo; recEmail = to; }
}
if (!rec) continue; // no staffer identified — leave the thread untouched

var filedInThread = false;
var filedTypes = [];
    for (var m = 0; m < messages.length; m++) {
      var msg = messages[m];
var msgId = msg.getId();
if (seen[msgId]) continue; // already filed — never twice
// Skip the thread-starter packet sends: an owner-sent
// message whose subject is not a reply carries the BLANK
// masters, not a staffer's documents.
if (gmailAddr_(msg.getFrom()) === owner && String(msg.getSubject() || "").indexOf("Re:") !== 0) continue;
      var atts = msg.getAttachments();
      var filedHere = 0;
      for (var a = 0; a < atts.length; a++) {
        var att = atts[a];
        var fn = String(att.getName() || "");
        var lower = fn.toLowerCase();
        var okExt = false;
        for (var x = 0; x < DOC_EXTS.length; x++) { if (lower.slice(-DOC_EXTS[x].length) === DOC_EXTS[x]) { okExt = true; break; } }
        if (!okExt) continue;
        var dType = guessDocType_(fn);
        // Skip tiny inline images (signature logos etc.) — small
        // image/* attachments whose filename matches no document.
        var cType = String(att.getContentType() || "").toLowerCase();
        if (cType.indexOf("image/") === 0 && att.getSize() < 10240 && dType === "Other") continue;
        var ext = lower.slice(lower.lastIndexOf(".") + 1);
        var docName = fmtDate_(new Date()) + "_" + rec.last + "-" + rec.first + "_" +
          dType.replace(/[\/:*?"<>|]/g, "").replace(/\s+/g, "-") + "." + ext;
        var blob = att.copyBlob();
        blob.setName(docName);
        var filed = staffDocsPendingFolder_(rec.last, rec.first).createFile(blob);
        var note = (dType === "Other") ? "Via email reply — type to confirm" : "Via email reply";
        docLog_().appendRow([new Date(), recEmail, rec.last, rec.first, dType, docName, filed.getUrl(), note, "Pending", filed.getId()]);
        if (filedTypes.indexOf(dType) < 0) filedTypes.push(dType);
        filedHere++;
      }
      if (filedHere) {
seenSh.appendRow([msgId, new Date()]);
seen[msgId] = true;
msg.markRead();
filedInThread = true;
}
    }
    if (filedInThread) thread.addLabel(label); // tidiness only — never a gate
    // "Documents received" acknowledgment (Bismark, Dec 1 2026):
    // the moment a staffer's documents file into the approval
    // queue, they get ONE email listing what arrived. Sent only
    // when something new was actually filed in this run.
    if (filedInThread && filedTypes.length && recEmail) {
      try {
        var ackList = filedTypes.map(function (x) { return "• " + x; }).join("\n");
        tesMutedMail_({ to: recEmail, subject: "Documents received — Travel Event Staffing", body:
        "Hi " + (rec.first || "there") + ",\n\n" +
        "Thank you — we've received your documents:\n\n" + ackList + "\n\n" +
        "We'll review them shortly. If anything needs another look, we'll post a note in your staff portal — no need to reply to this email.\n\n" +
        "— Travel Event Staffing", name: "Travel Event Staffing" });
      } catch (e) { Logger.log("doc ack email: " + (e && e.message || e)); }
    }
  }
  SpreadsheetApp.flush();
}

/* Run ONCE from the Apps Script editor to put the document intake
 * on its own 1-minute timer (v0.55.0, Bismark Dec 1 2026: the
 *  * 5-minute ride was too slow — documents should reach the Tower
 *  * in well under a minute from the staffer's email). The 5-minute
 *  * onboarding ride keeps its own intake call as a backstop; the
 *  * Intake Seen ledger makes double-runs harmless. */
 function runIntakeNow_() {
  try { checkDocumentReplies_(); } catch (e) { Logger.log("checkDocumentReplies_: " + (e && e.message || e)); }
 }
 function createIntakeTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === "runIntakeNow_") ScriptApp.deleteTrigger(t);
  })
  ScriptApp.newTrigger("runIntakeNow_").timeBased().everyMinutes(1).create();
 }
 
/* ---------- Money trackers: Vendor Pay + Invoices Due ----------
 * Two tabs in Master Hours, created on first use. Vendor Pay = what
 * we owe outside vendors. Invoices Due = what clients owe us, seeded
 * from the daily invoice check (the check stays the source for new
 * invoices; this tab is the Tower's working copy). */

function vendorSheet_() {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sh = ss.getSheetByName("Vendor Pay");
  if (!sh) {
    sh = ss.insertSheet("Vendor Pay");
    sh.getRange(1, 1, 1, 7).setValues([["Vendor", "Event", "Amount", "Due Date", "Paid Date", "Note", "Client"]]);
  }
  return sh;
}

function readVendors_() {
  var vals = vendorSheet_().getDataRange().getValues();
  var out = [];
  for (var i = 1; i < vals.length; i++) {
    var r = vals[i];
    if (!r[0] && !r[2]) continue;
    out.push({ row: i + 1, vendor: String(r[0] || ""), event: String(r[1] || ""), amount: num_(r[2]),
      dueDate: fmtDate_(r[3]), paidDate: fmtDate_(r[4]), note: String(r[5] || ""), client: String(r[6] || "") });
  }
  return out;
}

function invoiceSheet_() {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sh = ss.getSheetByName("Invoices Due");
  if (!sh) {
    sh = ss.insertSheet("Invoices Due");
    sh.getRange(1, 1, 1, 6).setValues([["Invoice", "Client", "Sent", "Amount", "Status", "Note"]]);
  }
  return sh;
}

function readInvoicesDue_() {
  var vals = invoiceSheet_().getDataRange().getValues();
  var out = [];
  for (var i = 1; i < vals.length; i++) {
    var r = vals[i];
    if (!r[0] && !r[3]) continue;
    out.push({ row: i + 1, invoice: String(r[0] || ""), client: String(r[1] || ""), sent: fmtDate_(r[2]),
      amount: num_(r[3]), status: String(r[4] || "Open"), note: String(r[5] || "") });
  }
  // Undo window (Bismark, Dec 18 2026): only the 2 most recently
  // marked paid invoices carry undoable=true — the cap lives HERE in
  // the endpoint payload so every page (and every cached copy that
  // still renders the full list) is bounded by the same data.
  var undoKeys = invUndoKeys_(out);
  out.forEach(function (r) {
    r.undoable = String(r.status).toLowerCase() === "paid" &&
      undoKeys.indexOf(clientInvoiceNumKey_(r.invoice)) >= 0;
  });
  return out;
}

/* ---------- Paid-invoice undo window (Dec 18 2026) ----------
 * Bismark: "once invoice is processed as approved, it knocks out the
 * oldest invoice to undo — we should only have two pending invoices
 * to undo if needed." Marking a third invoice paid pushes the oldest
 * off the undo list: it stays Paid in the tracker and in Xero, it
 * just can no longer be undone from the Tower / Trackers UI.
 * Order (newest first) lives in Tower Settings "invPaidOrder",
 * stamped by markInvoicePaid, cleared by unmarkInvoicePaid. Paid
 * rows missing from the list (marked before this rule) seed from
 * their Xero payment date, newest first. */
var INV_UNDO_CAP = 2;
function invPaidOrder_() {
  try {
    var arr = JSON.parse(readSetting_("invPaidOrder") || "[]");
    return Array.isArray(arr) ? arr.map(function (x) { return String(x); }) : [];
  } catch (e) { return []; }
}
function invPaidOrderSave_(arr) {
  try { writeSetting_("invPaidOrder", JSON.stringify(arr.slice(0, 12))); } catch (e) {}
}
function invPaidTouch_(invoice) {
  var k = clientInvoiceNumKey_(invoice);
  if (!k) return;
  var arr = invPaidOrder_().filter(function (x) { return clientInvoiceNumKey_(x) !== k; });
  arr.unshift(String(invoice));
  invPaidOrderSave_(arr);
}
function invPaidForget_(invoice) {
  var k = clientInvoiceNumKey_(invoice);
  if (!k) return;
  invPaidOrderSave_(invPaidOrder_().filter(function (x) { return clientInvoiceNumKey_(x) !== k; }));
}
function invUndoKeys_(rows) {
  var paidByKey = {};
  rows.forEach(function (r) {
    if (String(r.status).toLowerCase() === "paid") {
      var k = clientInvoiceNumKey_(r.invoice);
      if (k) paidByKey[k] = true;
    }
  });
  var keys = invPaidOrder_().map(function (x) { return clientInvoiceNumKey_(x); })
    .filter(function (k, i, a) { return k && paidByKey[k] && a.indexOf(k) === i; });
  var missing = Object.keys(paidByKey).filter(function (k) { return keys.indexOf(k) < 0; });
  if (missing.length) {
    var paidAt = {};
    try {
      xeroReadOutbox_().forEach(function (o) {
        if (o.kind !== "CLIENT_INV_PAY") return;
        var p = xeroOutboxPayload_(o.detail);
        if (!p || !p.invoice) return;
        var k = clientInvoiceNumKey_(p.invoice);
        if (!k) return;
        var t = Date.parse(p.paidDate || "") || (o.timestamp ? new Date(o.timestamp).getTime() : 0) || 0;
        if (!paidAt[k] || t > paidAt[k]) paidAt[k] = t;
      });
    } catch (e) { /* Xero module unavailable — number order still seeds */ }
    missing.sort(function (a, b) {
      return (paidAt[b] || 0) - (paidAt[a] || 0) || (parseInt(b, 10) || 0) - (parseInt(a, 10) || 0);
    });
    keys = keys.concat(missing);
  }
  return keys.slice(0, INV_UNDO_CAP);
}

/* ---------- Tower settings (key/value) ----------
 * Small per-account settings that belong to the Tower itself — today
 * just the panel order Bismark arranges with drag-to-rearrange. Kept
 * in a "Tower Settings" tab so the layout follows his account, not
 * one device's browser. */

function settingsSheet_() {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sh = ss.getSheetByName("Tower Settings");
  if (!sh) {
    sh = ss.insertSheet("Tower Settings");
    sh.getRange(1, 1, 1, 2).setValues([["Key", "Value"]]);
  }
  return sh;
}

function readSetting_(key) {
  var vals = settingsSheet_().getDataRange().getValues();
  for (var i = 1; i < vals.length; i++) if (String(vals[i][0]) === key) return String(vals[i][1] || "");
  return "";
}

function writeSetting_(key, value) {
  var sh = settingsSheet_();
  var vals = sh.getDataRange().getValues();
  for (var i = 1; i < vals.length; i++) {
    if (String(vals[i][0]) === key) { sh.getRange(i + 1, 2).setValue(value); SpreadsheetApp.flush(); return; }
  }
  sh.appendRow([key, value]);
  SpreadsheetApp.flush();
}

/* ---------- Coordination list + POB scrub + trip cards ----------
 * The Coordination sheet is the coordinator's working list for
 * arrivals events (Event / Date/Time / Name / Flight / Driver /
 * Greeter / Status / Notified). CORRECTED DESIGN (Bismark, Dec 1
 * 2026): there is no separate board — the sheet IS the list. A
 * public page (tower/board.html) renders the sheet's unfinished
 * trips live via the boardView_() action below; when a greeter
 * posts Name/Time/POB in the event chat, the pobBot Cloud Function
 * calls botScrub, which stamps that row's Status column
 * "POB <time>" — the trip drops off the live page and is accounted
 * for on the sheet without deleting the record.
 * TRIP CARDS (V22, Dec 1 2026): the primary flow is now the portal.
 * A sheet row assigned to a greeter/driver shows in their portal
 * as a trip card (mytrips); they work it with buttons — Accept /
 * Decline, Arrived, Landed, With client, POB, No-show, Cancelled —
 * and each tap stamps the Status column via tripStatus. On POB a
 * client TEXT is queued in the "Client Texts" outbox tab
 * (queueClientText_ below; the client has NO page and gets NO
 * email — Bismark's correction; the V24 sender drains the
 * outbox via Twilio). The Tower's Airport
 * Pickups panel sends each greeter their list (tripNotifyList +
 * markTripsNotified, col H "Notified"). The Greeter/Driver columns
 * carry dropdowns of the exact staff names (refreshCoordDropdowns_)
 * so a name can never be typed wrong. Airport greets only — events
 * don't use any of this. */

var COORD_SHEET_ID = "1-8CtcMGxoRaNhF8PDgx3AK57Kyqt5l05a68aQJgVeUc";
var COORD_TAB = "New York City";
var BOT_KEY = PropertiesService.getScriptProperties().getProperty("BOT_KEY") || ""; // rotated Dec 14 2026; value in Script Properties only, never in repo

function coordSheet_() {
  var ss = SpreadsheetApp.openById(COORD_SHEET_ID);
  return ss.getSheetByName(COORD_TAB) || ss.getSheets()[0];
}

function readCoordRows_() {
  // Every Coordination row WITH its sheet row number — the trip
  // actions (mytrips, tripStatus, markTripsNotified) address rows
  // by number, unlike the name-matching scrub.
  var vals = coordSheet_().getDataRange().getValues();
  var rows = [];
  for (var i = 1; i < vals.length; i++) {
    var r = vals[i];
    if (!String(r[2] || "").trim()) continue;
    rows.push({
      row: i + 1,
      event: String(r[0] || ""), when: String(r[1] || ""),
      name: String(r[2] || ""), flight: String(r[3] || ""),
      driver: String(r[4] || ""), greeter: String(r[5] || ""),
      status: String(r[6] || ""), notified: String(r[7] || "")
    });
  }
  return rows;
}
function readCoordination_() {
  return { rows: readCoordRows_().map(function (r) {
    return { event: r.event, when: r.when, name: r.name, flight: r.flight,
      driver: r.driver, greeter: r.greeter, status: r.status };
  }) };
}
function coordHeaders_(sh) {
  // Cols G/H carry the flow's bookkeeping; headers are set on first
  // write, the same way coordScrub_ has always set "Status".
  if (String(sh.getRange(1, 7).getValue() || "") !== "Status") sh.getRange(1, 7).setValue("Status");
  if (String(sh.getRange(1, 8).getValue() || "") !== "Notified") sh.getRange(1, 8).setValue("Notified");
}
var TRIP_TERMINAL = ["pob", "no-show", "cancelled", "declined"];

function boardView_() {
  // The live Coordination page's data: trips still in play. A row
  // leaves this view when it reaches a terminal status (POB /
  // No-show / Cancelled / Declined); in-progress rows stay and
  // carry their status text so the page can chip it.
  return { rows: readCoordination_().rows.filter(function (r) {
    var st = String(r.status || "").trim().toLowerCase();
    if (!st) return true;
    for (var i = 0; i < TRIP_TERMINAL.length; i++) if (st.indexOf(TRIP_TERMINAL[i]) === 0) return false;
    return true;
  }) };
}

function coordScrub_(event, name, pobTime) {
  var sh = coordSheet_();
  var vals = sh.getDataRange().getValues();
  if (String(vals[0][6] || "") !== "Status") sh.getRange(1, 7).setValue("Status");
  var wantEvent = String(event || "").trim().toLowerCase();
  var wantName = String(name || "").trim().toLowerCase();
  for (var i = 1; i < vals.length; i++) {
    var r = vals[i];
    if (String(r[0] || "").trim().toLowerCase() === wantEvent &&
        String(r[2] || "").trim().toLowerCase() === wantName &&
        !String(r[6] || "").trim()) {
      sh.getRange(i + 1, 7).setValue("POB " + String(pobTime || ""));
      SpreadsheetApp.flush();
      // A chat-reported POB queues the client text exactly like a
      // trip-card POB does (V22) — one flow, one outbox row.
      var queued = queueClientText_(String(r[0] || ""), String(r[2] || ""), String(r[3] || ""), String(pobTime || ""), String(r[4] || ""));
      return { ok: true, row: i + 1, clientText: queued };
    }
  }
  return { error: "no unmatched coordination row for " + name };
}
/* ---------- Client POB text — outbox + Twilio sender (V24) ----------
 * The client has NO page and gets NO email (Bismark, Dec 1 2026) —
 * on POB they get a TEXT message. Every confirmed POB appends ONE
 * row to the "Client Texts" outbox tab in the COORDINATION
 * spreadsheet (Timestamp | Event | Passenger | Flight | POB Time |
 * Client Phone | Status | Driver), Status "Pending", and the V24
 * sender below (sendQueuedClientTexts_) drains the tab via
 * Twilio. Rows with no phone on file stay Pending — they remain
 * Bismark's to-text list, so no POB is ever lost. The client's
 * phone lives in a "Client Contacts" tab in the same spreadsheet
 * (Event | Client Name | Client Phone), one row per event, matched
 * exactly (case-insensitive); no phone on file = the outbox row
 * still lands, with a blank phone. Returns "queued" when a phone
 * was on file, "no-contact" otherwise. */
function clientContactsSheet_() {
  var ss = SpreadsheetApp.openById(COORD_SHEET_ID);
  var sh = ss.getSheetByName("Client Contacts");
  if (!sh) {
    sh = ss.insertSheet("Client Contacts");
    sh.getRange(1, 1, 1, 3).setValues([["Event", "Client Name", "Client Phone"]]);
  }
  return sh;
}
function clientTextsSheet_() {
  var ss = SpreadsheetApp.openById(COORD_SHEET_ID);
  var sh = ss.getSheetByName("Client Texts");
  if (!sh) {
    sh = ss.insertSheet("Client Texts");
    sh.getRange(1, 1, 1, 8).setValues([["Timestamp", "Event", "Passenger", "Flight", "POB Time", "Client Phone", "Status", "Driver"]]);
  // Tabs created before V24 have no Driver header in col H — set it
  // when missing (existing rows simply have no driver value).
  if (!String(sh.getRange(1, 8).getValue() || "").trim()) sh.getRange(1, 8).setValue("Driver");
  }
  return sh;
}
function botFlight_(body) {
  var sh = coordSheet_();
  var row = parseInt(body.row, 10);
  if (!row || row < 2) return { error: "bad row" };
  var vals = sh.getRange(row, 1, 1, 8).getValues()[0];
  var flight = String(vals[3] || "").trim();
  var greeter = String(vals[5] || "").trim();
  if (!flight || flight.toLowerCase() !== String(body.flight || "").trim().toLowerCase())
    return { error: "row flight mismatch" };
  if (!greeter || greeter.toLowerCase() !== String(body.greeter || "").trim().toLowerCase())
    return { error: "row greeter mismatch" };
  var out = { ok: true, row: row };
  if (body.status) {
    var cur = String(vals[6] || "").trim();
    if (body.status === "Landed" && (cur === "" || cur === "Landed")) {
      sh.getRange(row, 7).setValue("Landed");
      out.stamped = "Landed";
    } else {
      out.stamped = false;
      out.currentStatus = cur;
    }
  }
  if (body.greeterSubject && body.greeterBody) {
    var em = staffEmailByName_(greeter);
    if (em) {
      tesMutedMail_({ to: em, subject: String(body.greeterSubject).slice(0, 200), body: String(body.greeterBody).slice(0, 4000), name: "Travel Event Staffing" });
      out.greeterMailed = true;
    } else {
      out.greeterMailed = false;
    }
  }
  if (body.bossSms) { sendBossSms_(String(body.bossSms)); out.bossSms = true; }
  try {
    var ss = sh.getParent();
    var log = ss.getSheetByName("Flight Log");
    if (!log) { log = ss.insertSheet("Flight Log"); log.appendRow(["When", "Flight", "Row", "Note", "Client message (HELD)"]); }
    log.appendRow([new Date(), flight, row, String(body.log || body.status || ""), String(body.clientMsg || "")]);
  } catch (e) { Logger.log("botFlight_ log: " + (e && e.message || e)); }
  SpreadsheetApp.flush();
  return out;
}

function staffEmailByName_(fullName) {
  var parts = String(fullName || "").trim().toLowerCase().split(/\s+/);
  if (parts.length < 2) return "";
  var first = parts[0], last = parts.slice(1).join(" ");
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sh = ss.getSheetByName("Staff Logins");
  if (!sh) return "";
  var vals = sh.getDataRange().getValues();
  for (var i = 1; i < vals.length; i++) {
    if (String(vals[i][1] || "").trim().toLowerCase() === last &&
        String(vals[i][2] || "").trim().toLowerCase() === first)
      return String(vals[i][0] || "").trim();
  }
  return "";
}

function queueClientText_(event, passenger, flight, pobTime, driver) {
  try {
    var vals = clientContactsSheet_().getDataRange().getValues();
    var want = String(event || "").trim().toLowerCase();
    var phone = "";
    for (var i = 1; i < vals.length; i++) {
      if (String(vals[i][0] || "").trim().toLowerCase() === want) { phone = String(vals[i][2] || "").trim(); break; }
    }
    clientTextsSheet_().appendRow([new Date(), String(event || ""), String(passenger || ""), String(flight || ""), String(pobTime || ""), phone, "Pending", String(driver || "")]);
    SpreadsheetApp.flush();
    return phone ? "queued" : "no-contact";
  } catch (e) {
    // A queue failure must never fail the POB stamp itself.
    return "no-contact";
  }
}
/* ---------- Twilio sender (V24, Dec 1 2026) ----------
 * Drains the "Client Texts" outbox: every row still "Pending"
 * WITH a client phone is texted once via Twilio's Messages API
 * (Messaging Service MG333cf2e0…, the approved LOW VOLUME
 * campaign), from the number on that service. The Messaging
 * Service SID below is a public identifier; the Account SID and
 * the Auth Token live ONLY in Script Properties
 * (TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN, pasted by Bismark in
 * the editor) — the token especially is never in this file and
 * never logged. A row that sends becomes "Sent yyyy-MM-dd HH:mm"; a row
 * that fails becomes "Failed: <reason>" and is NOT retried —
 * Bismark reviews failures himself. Pending rows with no phone
 * are skipped untouched (his manual to-text list). Runs on the
 * 1-minute trigger from createSmsTrigger() and also rides the
 * 5-minute onboarding checker; a script lock keeps the two from
 * ever double-texting a client. */
var TWILIO_MESSAGING_SERVICE_SID = "MG333cf2e0c16fb63feaa7a7970ffa115d";

function twilioAccountSid_() {
  return String(PropertiesService.getScriptProperties().getProperty("TWILIO_ACCOUNT_SID") || "").trim();
}

function twilioAuthToken_() {
  return String(PropertiesService.getScriptProperties().getProperty("TWILIO_AUTH_TOKEN") || "").trim();
}

function normalizePhoneE164_(raw) {
  var d = String(raw || "").replace(/\D/g, "");
  if (d.length === 10) return "+1" + d;
  if (d.length === 11 && d.charAt(0) === "1") return "+" + d;
  return "";
}

/* Boss SMS (V30 — Bismark's T6 requirement): texts Bismark's mobile
 * directly via Twilio, so offer acceptances and staff emergency alerts
 * reach him even with the Tower closed. The number lives in the
 * BOSS_SMS_NUMBER Script Property — never in this file (public repo).
 * Best-effort: a failed text never fails the action that triggered it. */
function sendBossSms_(text) {
  try {
    var num = PropertiesService.getScriptProperties().getProperty("BOSS_SMS_NUMBER");
    if (!num) { Logger.log("sendBossSms_: BOSS_SMS_NUMBER not set — skipped."); return; }
    var sid = twilioAccountSid_(), tok = twilioAuthToken_();
    if (!sid || !tok) { Logger.log("sendBossSms_: Twilio creds missing — skipped."); return; }
    var to = normalizePhoneE164_(num);
    if (!to) { Logger.log("sendBossSms_: bad BOSS_SMS_NUMBER — skipped."); return; }
    UrlFetchApp.fetch("https://api.twilio.com/2010-04-01/Accounts/" + sid + "/Messages.json", {
      method: "post",
      headers: { Authorization: "Basic " + Utilities.base64Encode(sid + ":" + tok) },
      payload: { MessagingServiceSid: TWILIO_MESSAGING_SERVICE_SID, To: to, Body: String(text).slice(0, 900) },
      muteHttpExceptions: true
    });
  } catch (e) { Logger.log("sendBossSms_: " + (e && e.message || e)); }
}

/* Boss approval alerts (Dec 14, 2026 — Bismark: "I want everything
 * to be alerted"): a staffer clock-out or expense landing Pending
 * had NO alert — Tower/board counts only. Now each such submission
 * texts Bismark's mobile via the 551 number (sendBossSms_ above;
 * push banners ride the Tower's alertBoss poll of the same pending
 * queues, since the sendPush function only accepts the admin's own
 * ID token, which Apps Script cannot mint). One alert per
 * submission: the submission id is claimed in Script Properties
 * under the script lock before sending, so a retried/duplicated
 * call can never text twice. Best-effort — never fails the
 * submission. Bismark-entered clock-outs auto-approve and never
 * reach this; boss-submitted expenses are excluded at the call
 * site (he entered them himself). No email (TEST MODE), no staff
 * alerts. */
function bossApprovalAlert_(kind, submissionId, text) {
  try {
    var key = "bossAlert_" + kind + "_" + String(submissionId || "").replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 120);
    var lock = LockService.getScriptLock();
    lock.waitLock(10000);
    try {
      var props = PropertiesService.getScriptProperties();
      if (props.getProperty(key)) return; // already alerted for this submission
      props.setProperty(key, new Date().toISOString());
    } finally { lock.releaseLock(); }
    sendBossSms_(text);
  } catch (e) { Logger.log("bossApprovalAlert_: " + (e && e.message || e)); }
}

function sendQueuedClientTexts_() {
  var token = twilioAuthToken_();
  if (!token) {
    Logger.log("sendQueuedClientTexts_: TWILIO_AUTH_TOKEN is not set in Script Properties — nothing sent.");
    return { ok: false, reason: "no token" };
  }
  var sid = twilioAccountSid_();
  if (!sid) {
    Logger.log("sendQueuedClientTexts_: TWILIO_ACCOUNT_SID is not set in Script Properties — nothing sent.");
    return { ok: false, reason: "no account sid" };
  }
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(0)) {
    Logger.log("sendQueuedClientTexts_: another drain is already running — skipping.");
    return { ok: false, reason: "locked" };
  }
  try {
    var sh = clientTextsSheet_();
    var vals = sh.getDataRange().getValues();
    var sent = 0, failed = 0;
    for (var i = 1; i < vals.length; i++) {
      var r = vals[i];
      if (String(r[6] || "").trim() !== "Pending") continue;
      var rawPhone = String(r[5] || "").trim();
      if (!rawPhone) continue; // no-contact row — stays on the to-text list
      var passenger = String(r[2] || ""), flight = String(r[3] || ""), pobTime = String(r[4] || "");
      var driver = r.length > 7 ? String(r[7] || "").trim() : "";
      var to = normalizePhoneE164_(rawPhone);
      if (!to) {
        sh.getRange(i + 1, 7).setValue("Failed: bad phone number");
        SpreadsheetApp.flush();
        failed++;
        continue;
      }
      var bodyText = "Travel Event Staffing — POB: " + passenger + " (" + flight + ") picked up at " + pobTime + ".";
      if (driver) bodyText += " Driver: " + driver + ".";
      try {
        var res = UrlFetchApp.fetch("https://api.twilio.com/2010-04-01/Accounts/" + sid + "/Messages.json", {
          method: "post",
          headers: { Authorization: "Basic " + Utilities.base64Encode(sid + ":" + token) },
          payload: { MessagingServiceSid: TWILIO_MESSAGING_SERVICE_SID, To: to, Body: bodyText },
          muteHttpExceptions: true
        });
        var code = res.getResponseCode();
        if (code === 200 || code === 201) {
          sh.getRange(i + 1, 7).setValue("Sent " + Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "yyyy-MM-dd HH:mm"));
          sent++;
        } else {
          var msg = "HTTP " + code;
          try { var j = JSON.parse(res.getContentText()); if (j && j.message) msg = String(j.message); } catch (e2) {}
          sh.getRange(i + 1, 7).setValue("Failed: " + msg.substring(0, 80));
          failed++;
        }
      } catch (e3) {
        sh.getRange(i + 1, 7).setValue("Failed: " + String(e3 && e3.message || e3).substring(0, 80));
        failed++;
      }
      SpreadsheetApp.flush();
    }
    Logger.log("sendQueuedClientTexts_: sent " + sent + ", failed " + failed + ".");
    return { ok: true, sent: sent, failed: failed };
  } finally {
    lock.releaseLock();
  }
}

/* Run ONCE from the Apps Script editor to install the 1-minute
 * SMS drain trigger (safe to re-run — it replaces its own). */
function createSmsTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === "sendQueuedClientTexts_") ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger("sendQueuedClientTexts_").timeBased().everyMinutes(1).create();
}

/* Deploy-day check, run from the editor: confirms the Auth Token
 * is in Script Properties and reads the Twilio account balance.
 * Sends NOTHING — safe to run any time. */
function testTwilioConfig() {
  var token = twilioAuthToken_();
  if (!token) {
    Logger.log("testTwilioConfig: TWILIO_AUTH_TOKEN is NOT set in Script Properties.");
    return { ok: false, reason: "no token" };
  }
  Logger.log("testTwilioConfig: TWILIO_AUTH_TOKEN is set.");
  var sid = twilioAccountSid_();
  if (!sid) {
    Logger.log("testTwilioConfig: TWILIO_ACCOUNT_SID is NOT set in Script Properties.");
    return { ok: false, reason: "no account sid" };
  }
  Logger.log("testTwilioConfig: TWILIO_ACCOUNT_SID is set.");
  var res = UrlFetchApp.fetch("https://api.twilio.com/2010-04-01/Accounts/" + sid + "/Balance.json", {
    method: "get",
    headers: { Authorization: "Basic " + Utilities.base64Encode(sid + ":" + token) },
    muteHttpExceptions: true
  });
  var code = res.getResponseCode();
  if (code !== 200) {
    Logger.log("testTwilioConfig: balance check failed — HTTP " + code + ": " + res.getContentText());
    return { ok: false, reason: "HTTP " + code };
  }
  var bal = JSON.parse(res.getContentText());
  Logger.log("testTwilioConfig: account balance is " + bal.balance + " " + bal.currency + ".");
  return { ok: true, balance: bal.balance, currency: bal.currency };
}

/* ---------- Coordination name dropdowns ----------
 * The Greeter/Driver columns become pick-lists of the exact staff
 * names ("First Last" from Staff Logins) so a name can never be
 * typed wrong and trip cards always reach the right person.
 * Greeter is strict (staff only); Driver allows a typed outside
 * name (Rudy's drivers aren't in the system). Refreshed by the
 * onboarding checker whenever it runs, so new staff join the list. */
function refreshCoordDropdowns_() {
  var shL = SpreadsheetApp.openById(SHEET_ID).getSheetByName("Staff Logins");
  if (!shL) return;
  var vals = shL.getDataRange().getValues();
  var names = [];
  for (var i = 1; i < vals.length; i++) {
    var nm = (String(vals[i][2] || "").trim() + " " + String(vals[i][1] || "").trim()).trim();
    if (nm) names.push(nm);
  }
  if (!names.length) return;
  var sh = coordSheet_();
  var drv = SpreadsheetApp.newDataValidation().requireValueInList(names, true).setAllowInvalid(true).build();
  var grt = SpreadsheetApp.newDataValidation().requireValueInList(names, true).setAllowInvalid(false).build();
  sh.getRange(2, 5, 999, 1).setDataValidation(drv);
  sh.getRange(2, 6, 999, 1).setDataValidation(grt);
}

function findShiftRowById_(sh, shiftId) {
  var lastRow = sh.getLastRow();
  if (lastRow < 2) return 0;
  var ids = sh.getRange(2, 18, lastRow - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) if (String(ids[i][0]) === String(shiftId)) return i + 2;
  return 0;
}

function addToShiftExpenses_(tab, shiftId, amount) {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sh = ss.getSheetByName(tab);
  if (!sh) throw new Error("Tab not found: " + tab);
  var row = findShiftRowById_(sh, shiftId);
  if (!row) throw new Error("Shift not found: " + shiftId);
  var cell = sh.getRange(row, 13); // Expenses (input column M)
  var now = num_(cell.getValue()) + amount;
  cell.setValue(now);
  SpreadsheetApp.flush();
  return now;
}

/* ---------- Personal calendar feeds (V25, Dec 1 2026) ----------
 * A staffer subscribes ONCE to a personal calendar link and every
 * shift of theirs appears in their phone's calendar (Apple /
 * Google) automatically, updating as the schedule changes. The
 * feed URL carries a per-staffer token (Staff Logins col K,
 * "Calendar Token") — calendar apps cannot send a Firebase token,
 * so the token IS the credential, the same design as the public
 * board action. The feed only ever contains the matched staffer's
 * own shifts (exact Last+First match on the 2026 tab), from 30
 * days ago through 12 months ahead. Staff-facing text carries no
 * timezone labels: times ride on the shift's own zone (col S) as
 * an ICS TZID, so the staffer's calendar renders the job's local
 * time. Shifts with TBD/blank times become all-day events. */
function genCalToken_() {
  // 24 chars from the same unambiguous alphabet as the temp
  // passwords (no 0/O/1/l/I lookalikes) — long enough to be
  // unguessable as a feed credential.
  var chars = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789";
  var tok = "";
  for (var i = 0; i < 24; i++) tok += chars.charAt(Math.floor(Math.random() * chars.length));
  return tok;
}

function calLoginsSheet_() {
  // Staff Logins with the col K header ensured (set only when empty).
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sh = ss.getSheetByName("Staff Logins");
  if (!sh) return null;
  if (!sh.getRange(1, 11).getValue()) sh.getRange(1, 11).setValue("Calendar Token");
  return sh;
}

function calTokenFor_(email) {
  // The caller's calendar token, generated + stored on first ask.
  // Returns {token, last, first} or null when the email has no row.
  var sh = calLoginsSheet_();
  if (!sh) return null;
  var vals = sh.getDataRange().getValues();
  for (var i = 1; i < vals.length; i++) {
    if (String(vals[i][0] || "").toLowerCase() === String(email).toLowerCase()) {
      var tok = String(vals[i][10] || "").trim();
      if (!tok) {
        tok = genCalToken_();
        sh.getRange(i + 1, 11).setValue(tok);
        SpreadsheetApp.flush();
      }
      return { token: tok, last: String(vals[i][1] || ""), first: String(vals[i][2] || "") };
    }
  }
  return null;
}

function staffByCalToken_(k) {
  // Reverse lookup for the public feed: token -> the staffer.
  var key = String(k || "").trim();
  if (!key) return null;
  var sh = calLoginsSheet_();
  if (!sh) return null;
  var vals = sh.getDataRange().getValues();
  for (var i = 1; i < vals.length; i++) {
    if (String(vals[i][10] || "").trim() === key) {
      return { email: String(vals[i][0] || ""), last: String(vals[i][1] || ""), first: String(vals[i][2] || "") };
    }
  }
  return null;
}

function parseTimeMins_(str) {
  // "8:30 AM" -> minutes since midnight (null when unparseable).
  var m = String(str || "").trim().match(/^(\d{1,2})(?::(\d{2}))?\s*([AP]M)?$/i);
  if (!m) return null;
  var h = Number(m[1]) % 12;
  if (m[3] && m[3].toUpperCase() === "PM") h += 12;
  return h * 60 + Number(m[2] || 0);
}

function validTz_(tz) {
  if (!tz) return false;
  try { Utilities.formatDate(new Date(), String(tz), "yyyy"); return true; } catch (e) { return false; }
}

function icsEscape_(s) {
  return String(s == null ? "" : s).replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r\n|\r|\n/g, "\\n");
}

function icsFold_(line) {
  // RFC 5545 basics: content lines fold at 75 octets with CRLF + a
  // single space. Our text is near-ASCII; folding at 72 chars keeps
  // even accented names under the octet limit.
  var out = "", rest = String(line);
  while (rest.length > 75) { out += rest.slice(0, 72) + "\r\n "; rest = rest.slice(72); }
  return out + rest;
}

function icsP2_(n) { return (n < 10 ? "0" : "") + n; }

function icsDateStr_(y, mo, d) { return y + icsP2_(mo) + icsP2_(d); } // mo is 1-based

function icsTimeStr_(mins) { return icsP2_(Math.floor(mins / 60)) + icsP2_(mins % 60) + "00"; }

function buildIcs_(who, shifts) {
  var lines = ["BEGIN:VCALENDAR", "VERSION:2.0",
    "PRODID:-//Travel Event Staffing//Tessa Calendar//EN",
    "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
    "X-WR-CALNAME:" + icsEscape_("TES Shifts — " + (who.first + " " + who.last).trim())];
  var stamp = Utilities.formatDate(new Date(), "Etc/UTC", "yyyyMMdd'T'HHmmss'Z'");
  shifts.forEach(function (s) {
    var mi = MONTHS.indexOf(s.month);
    if (mi < 0) return;
    lines.push("BEGIN:VEVENT");
    lines.push("UID:" + (s.shiftId || ("tes-" + s.year + icsP2_(mi + 1) + icsP2_(s.day))) + "@traveleventstaffing.com");
    lines.push("DTSTAMP:" + stamp);
    lines.push("SUMMARY:" + icsEscape_((s.event || "") + " — " + (s.job || "") + (who.boss ? " — " + (s.first + " " + s.last).trim() : "")));
    var sm = parseTimeMins_(s.start), em = parseTimeMins_(s.end);
    if (sm != null && em != null) {
      var tz = validTz_(s.tz) ? String(s.tz) : "America/New_York";
      var endD = new Date(s.year, mi, s.day + (em <= sm ? 1 : 0)); // end at/before start = past midnight
      lines.push("DTSTART;TZID=" + tz + ":" + icsDateStr_(s.year, mi + 1, s.day) + "T" + icsTimeStr_(sm));
      lines.push("DTEND;TZID=" + tz + ":" + icsDateStr_(endD.getFullYear(), endD.getMonth() + 1, endD.getDate()) + "T" + icsTimeStr_(em));
    } else {
      // Times TBD: an all-day event on the shift's date.
      var nextD = new Date(s.year, mi, s.day + 1);
      lines.push("DTSTART;VALUE=DATE:" + icsDateStr_(s.year, mi + 1, s.day));
      lines.push("DTEND;VALUE=DATE:" + icsDateStr_(nextD.getFullYear(), nextD.getMonth() + 1, nextD.getDate()));
    }
    var addr = String(s.siteAddress || "").trim();
    if (addr) lines.push("LOCATION:" + icsEscape_(addr));
    var desc = ["Event: " + (s.event || ""), "Job: " + (s.job || "")];
    if (addr) desc.push("Address: " + addr);
    lines.push("DESCRIPTION:" + icsEscape_(desc.join("\n")));
    lines.push("END:VEVENT");
  });
  lines.push("END:VCALENDAR");
  return lines.map(icsFold_).join("\r\n") + "\r\n";
}

function calFeed_(k) {
  // V28: the boss feed (token minted by mycal for the admin, held in
  // Tower Settings) returns every staffer's shifts in the window,
  // each event titled with the staffer's name.
  var bossTok = "";
  try { bossTok = readSetting_("bossCalToken"); } catch (eB) { bossTok = ""; }
  if (k && bossTok && String(k) === String(bossTok)) {
    var allB = readShiftsCached_("2026");
    var tB = new Date(); tB.setHours(0, 0, 0, 0);
    var loB = new Date(tB.getTime() - 30 * 86400000);
    var hiB = new Date(tB.getTime()); hiB.setMonth(hiB.getMonth() + 12);
    allB = allB.filter(function (s) {
      var mi = MONTHS.indexOf(s.month);
      if (mi < 0) return false;
      var d = new Date(s.year, mi, s.day);
      return d >= loB && d <= hiB;
    });
    allB.sort(function (a, b) { return new Date(a.year, MONTHS.indexOf(a.month), a.day) - new Date(b.year, MONTHS.indexOf(b.month), b.day); });
    return ContentService.createTextOutput(buildIcs_({ first: "All", last: "Staff", boss: true }, allB)).setMimeType(ContentService.MimeType.TEXT);
  }
  var who = staffByCalToken_(k);
  if (!who) {
    return ContentService.createTextOutput("Calendar feed not found.").setMimeType(ContentService.MimeType.ICAL);
  }
  var mine = readShiftsCached_("2026").filter(function (s) {
    return samePerson_(s.last, s.first, who.last, who.first);
  });
  var today = new Date(); today.setHours(0, 0, 0, 0);
  var lo = new Date(today.getTime() - 30 * 86400000);
  var hi = new Date(today.getTime()); hi.setMonth(hi.getMonth() + 12);
  mine = mine.filter(function (s) {
    var mi = MONTHS.indexOf(s.month);
    if (mi < 0) return false;
    var d = new Date(s.year, mi, s.day);
    return d >= lo && d <= hi;
  });
  mine.sort(function (a, b) {
    return new Date(a.year, MONTHS.indexOf(a.month), a.day) - new Date(b.year, MONTHS.indexOf(b.month), b.day);
  });
  return ContentService.createTextOutput(buildIcs_(who, mine)).setMimeType(ContentService.MimeType.ICAL);
}

function doGet(e) {
  try {
    var p = (e && e.parameter) || {};
    // Xero OAuth callback (Xero sync module): Xero redirects the
    // browser here after Bismark allows access. One-time state
    // nonce checked inside; returns a plain confirmation page.
    if (p.code && p.state) return xeroAuthCallback_(p);
    // PUBLIC: the live Coordination page (tower/board.html) polls this
    // with no login — it returns ONLY the unstamped trips (passenger
    // names already shared with the client for the event), nothing else.
    if (p.action === "board") return json_(boardView_());
    // PUBLIC: a staffer's personal calendar feed (V25). Calendar
    // apps poll this with no login — the k token (Staff Logins
    // col K) IS the credential, and the feed holds ONLY that
    // staffer's own shifts.
    if (p.action === "calfeed") return calFeed_(p.k);
    var email = verify_(p.token);
    if (!email) return json_({ error: "unauthorized", detail: VERIFY_DEBUG });
    if (p.action === "myshifts") {
      // Staff Portal: signups are not automatic. A staffer gets ONLY their
      // own rows, and only after Bismark approves them in Staff Logins.
      if (ADMIN_EMAILS.indexOf(email) >= 0) return json_({ admin: true, approved: true, linked: true, shifts: [] });
      var rec = staffRecordFor_(email);
      if (!rec) return json_({ approved: false, linked: false, shifts: [] });
      if (String(rec.status).toLowerCase() !== "approved") return json_({ approved: false, linked: true, shifts: [] });
      if (String(rec.role).toLowerCase() === "admin") return json_({ admin: true, approved: true, linked: true, shifts: [] });
      var mine = readShiftsCached_(p.tab || "2026").filter(function (s) {
        return samePerson_(s.last, s.first, rec.last, rec.first);
      });
      return json_({ approved: true, linked: true, name: rec.first + " " + rec.last, mustReset: String(rec.mustReset || "").toLowerCase() === "yes", earningsYtd: earningsYtd_(mine), shifts: mine });
    }
    if (p.action === "myclock") {
      // A staffer's own clock sessions (any status), newest first.
      var mineClk = readClockLog_().filter(function (x) { return x.email.trim().toLowerCase() === email; });
      mineClk.reverse();
      return json_(mineClk.slice(0, 50));
    }
    if (p.action === "myexpenses") {
      // A staffer's own expense submissions (any status), newest first.
      var mineExp = readExpenseLog_().filter(function (x) { return x.email.trim().toLowerCase() === email; });
      mineExp.reverse();
      return json_(mineExp.slice(0, 50));
    }
    if (p.action === "mydocuments") {
      // A staffer's own documents, chronological oldest first.
      var mineDocs = sortDocsChrono_(readDocLog_().filter(function (x) { return x.email.trim().toLowerCase() === email; }));
      return json_(mineDocs.slice(-50));
    }
    if (p.action === "mydocfile") {
      // V48 (Dec 6 2026): the actual FILE behind one My Documents row,
      // served BY the endpoint. Drive files live in owner-only TESSA
      // FILES (a W-9 holds an SSN - never link-shared), so the old
      // Drive View link dead-ended at an access request. The caller is
      // token-verified and the row must be THEIR OWN (log email equals
      // caller email). Covers onboarding docs AND 1099s (same log).
      var dfRow = Number(p.row);
      if (!dfRow || dfRow < 2) return json_({ error: "bad-row" });
      var dfDoc = null;
      readDocLog_().forEach(function (x) { if (x.row === dfRow) dfDoc = x; });
      if (!dfDoc) return json_({ error: "not-found" });
      if (dfDoc.email.trim().toLowerCase() !== email) return json_({ error: "not-yours" });
      if (!dfDoc.fileId) return json_({ error: "no-file" });
      var dfFile = DriveApp.getFileById(dfDoc.fileId);
    var dfBlob = dfFile.getBlob();
    if (dfBlob.getBytes().length > 100000000) return json_({ error: "too-large" });
    return json_({ ok: true, fileName: dfFile.getName(), mime: dfBlob.getContentType() || "application/octet-stream",
    data: Utilities.base64Encode(dfBlob.getBytes()) });
  
    }
    if (p.action === "packetform") {
      // V48: a BLANK packet master served the same way (the masters
      // sit in owner-only Drive too). Item must be one of the four
      // PACKET_MASTERS; nothing else is reachable through this door.
      var pfMaster = null;
      PACKET_MASTERS.forEach(function (mm) { if (mm.item === String(p.item || "")) pfMaster = mm; });
      if (!pfMaster) return json_({ error: "unknown-form" });
      var pfFile = DriveApp.getFileById(pfMaster.id);
    var pfBlob = pfFile.getBlob();
    return json_({ ok: true, fileName: pfFile.getName(), mime: pfBlob.getContentType() || "application/octet-stream",
    data: Utilities.base64Encode(pfBlob.getBytes()) });
    }
      if (p.action === "mytrips") {
    // Trip cards (V22): the Coordination rows assigned to the
    // caller — Greeter (col F) or Driver (col E) exactly matching
    // their Staff Logins name ("First Last", case-insensitive).
    // Terminal rows come back too; the portal renders the state.
    var recT = staffRecordFor_(email);
    var bossT = isAdmin_(email);
    if (!recT && !bossT) return json_([]);
    if (recT && !bossT && String(recT.status).toLowerCase() !== "approved") return json_([]);
    var myNameT = recT ? (recT.first + " " + recT.last).trim().toLowerCase() : "";
    var tripsT = [];
    readCoordRows_().forEach(function (r) {
      var roleT = "";
      if (myNameT && r.greeter.trim().toLowerCase() === myNameT) roleT = "greeter";
      else if (myNameT && r.driver.trim().toLowerCase() === myNameT) roleT = "driver";
      else if (bossT && !myNameT) roleT = r.greeter ? "greeter" : "driver"; // admin with no staff row sees all
      if (!roleT) return;
      tripsT.push({ row: r.row, event: r.event, datetime: r.when, passenger: r.name,
        flight: r.flight, driver: r.driver, greeter: r.greeter, status: r.status, role: roleT });
    });
    return json_(tripsT);
  }
    if (p.action === "mycal") {
      // Personal calendar feed (V25): the caller's subscribe link.
      // Approved staff only (the same gate as myshifts); the token
      // is generated + stored in Staff Logins col K on first ask.
      if (ADMIN_EMAILS.indexOf(email) >= 0) {
    // V28: the boss feed — Bismark's own subscribe link carries a
    // Settings-held token and returns EVERY staffer's shifts, so
    // a job a staffer accepts lands on his calendar too.
    var bTok = readSetting_("bossCalToken");
    if (!bTok) {
      bTok = "boss-" + Utilities.getUuid().replace(/-/g, "").slice(0, 24);
      writeSetting_("bossCalToken", bTok);
    }
    return json_({ ok: true, boss: true, feedUrl: ScriptApp.getService().getUrl() + "?action=calfeed&k=" + encodeURIComponent(bTok) });
  }
      var recCal = staffRecordFor_(email);
      if (!recCal) return json_({ ok: false, linked: false });
      if (String(recCal.status).toLowerCase() !== "approved") return json_({ ok: false, linked: true, approved: false });
      var calTok = calTokenFor_(email);
      if (!calTok) return json_({ ok: false, linked: false });
      return json_({ ok: true, feedUrl: ScriptApp.getService().getUrl() + "?action=calfeed&k=" + encodeURIComponent(calTok.token) });
    }
    if (p.action === "mybio") {
      var myBio = bioFor_(email);
      if (!myBio) return json_({ ok: true, profile: null });
      return json_({ ok: true, profile: myBio });
    }
    if (p.action === "biophoto") return json_(bioPhotoData_(email, p.fileId));
    if (!isAdmin_(email)) return json_({ error: "unauthorized", detail: "not an admin account" });
    if (p.action === "bios") return json_(readBios_());
    if (p.action === "bioCard") {
      var cardB = bioFor_(String(p.email || ""));
      return json_(cardB ? { ok: true, profile: cardB } : { error: "not-found" });
    }
    if (p.action === "pendingExpenses") {
      return json_(readExpenseLog_().filter(function (x) { return x.status === "Pending"; }));
    }
    if (p.action === "pendingClocks") {
      return json_(readClockLog_().filter(function (x) { return x.status === "Pending"; }));
    }
    if (p.action === "openClocks") {
// V46: sessions still Open (clocked in, not yet out) — the
// Tower's "Clocked in right now" list. Admin-gated like
// pendingClocks (same section of doGet).
return json_(readClockLog_().filter(function (x) { return x.status === "Open"; }));
}
if (p.action === "staffView") {
      // Admin back door: exactly what a staffer's portal page shows them —
      // their shifts (with owed flags) and their expense submissions.
      var vLast = String(p.last || "").toLowerCase(), vFirst = String(p.first || "").toLowerCase();
      var vShifts = readShiftsCached_(p.tab || "2026").filter(function (s) {
        return s.last.toLowerCase() === vLast && s.first.toLowerCase() === vFirst;
      });
      var vExp = readExpenseLog_().filter(function (x) {
        return x.last.toLowerCase() === vLast && x.first.toLowerCase() === vFirst;
      });
      vExp.reverse();
      var vDocs = sortDocsChrono_(readDocLog_().filter(function (x) {
        return x.last.toLowerCase() === vLast && x.first.toLowerCase() === vFirst;
      }));
      return json_({ name: p.first + " " + p.last, earningsYtd: earningsYtd_(vShifts), shifts: vShifts, expenses: vExp.slice(0, 50), documents: vDocs.slice(-50) });
    }
    if (p.action === "staffDocuments") {
      var allDocs = readDocLog_();
      allDocs.reverse();
      // Bismark (Dec 7 2026): the Tower Approved list shows at most
      // the 5 most recent non-pending documents. Capped HERE, in the
      // data, so the list is short even from a cached copy of the
      // Tower page. Pending rows always pass through in full; the
      // full history stays in the Staff Documents log.
      var pendDocs = sortDocsChrono_(allDocs.filter(function (d) { return d.status === "Pending"; }));
      var doneDocs = sortDocsChrono_(allDocs.filter(function (d) { return d.status !== "Pending"; }).slice(0, 5));
      return json_(pendDocs.concat(doneDocs).slice(0, 200));
    }
    if (p.action === "vendorPay") return json_(readVendors_());
    if (p.action === "invoicesDue") return json_(readInvoicesDue_());
    if (p.action === "xeroStatus") {
      // Tower visibility (Dec 16): outbox health at a glance.
      var xo = xeroReadOutbox_();
      var counts = {};
      xo.forEach(function (r) { counts[r.status] = (counts[r.status] || 0) + 1; });
      var bad = xo.filter(function (r) { return r.status !== "DONE" && r.status !== "REMOVED"; })
        .map(function (r) { return { kind: r.kind, person: r.person, amount: r.amount, status: r.status }; });
      return json_({ configured: xeroConfigured_(), counts: counts, open: bad });
    }
    if (p.action === "packets") return json_(readPackets_());
    if (p.action === "coordination") return json_(readCoordination_());
    
      if (p.action === "tripNotifyList") {
    // Airport Pickups panel (V22): every Coordination row with a
    // greeter, flagged whether that greeter's list already went
    // out. "Notified" (col H) counts only while it names the
    // CURRENT greeter — reassign the row and it needs sending
    // again. Ensures the Status/Notified headers on first use.
    coordHeaders_(coordSheet_());
    return json_(readCoordRows_().filter(function (r) { return !!r.greeter.trim(); }).map(function (r) {
      return { row: r.row, event: r.event, datetime: r.when, passenger: r.name, flight: r.flight,
        driver: r.driver, greeter: r.greeter,
        notified: r.notified.trim().toLowerCase().indexOf(r.greeter.trim().toLowerCase()) === 0 };
    }));
  }
    if (p.action === "tripsBoard") {
      // F2 Trips board (Dec 2 2026): every Coordination row with
      // its live status, Flight Log timeline, landed time and
      // no-show-window flag — admin only (behind the gate above).
      return json_(tripsBoard_());
    }
  if (p.action === "layout") {
      var savedOrder = [];
      try { savedOrder = JSON.parse(readSetting_("panelOrder") || "[]"); } catch (e) { savedOrder = []; }
      var savedSizes = {};
      try { savedSizes = JSON.parse(readSetting_("panelSizes") || "{}"); } catch (e) { savedSizes = {}; }
      var savedPos = {};
      try { savedPos = JSON.parse(readSetting_("panelPos") || "{}"); } catch (e) { savedPos = {}; }
      return json_({ order: savedOrder, sizes: savedSizes, pos: savedPos });
    }
    if (p.action === "clients") {
        var ssC = SpreadsheetApp.openById(SHEET_ID);
      var shC = ssC.getSheetByName("Clients");
      var namesC = [];
      if (shC && shC.getLastRow() > 1) namesC = shC.getRange(2, 1, shC.getLastRow() - 1, 1).getValues().map(function (r) { return String(r[0] || "").trim(); }).filter(function (x) { return !!x; });
      return json_({ clients: namesC });
    }
    if (p.action === "staffLogins") {
      var ssL = SpreadsheetApp.openById(SHEET_ID);
      var shL = ssL.getSheetByName("Staff Logins");
      var outL = [];
      if (shL) {
        // Column L "Core" (v0.49.0): Bismark flags his core staff
    // "Yes" here; job offers go to them first when an offer is
    // core-first. Header set only when empty, same pattern as
    // the col K Calendar Token header. Nobody is flagged by
    // code — Bismark fills the column himself.
    if (!shL.getRange(1, 12).getValue()) shL.getRange(1, 12).setValue("Core");
    if (!shL.getRange(1, 15).getValue()) shL.getRange(1, 15).setValue("Licensed Guide");
    var vL = shL.getDataRange().getValues();
        for (var j = 1; j < vL.length; j++) {
          if (!vL[j][0] && !vL[j][1] && !vL[j][2]) continue;
          outL.push({ email: String(vL[j][0] || ""), last: String(vL[j][1] || ""), first: String(vL[j][2] || ""), role: String(vL[j][3] || "staff"), status: String(vL[j][4] || ""), mustReset: String(vL[j][5] || ""), zone: String(vL[j][7] || ""), core: String(vL[j][11] || "").trim().toLowerCase() === "yes", licensedGuide: String(vL[j][14] || "").trim().toLowerCase() === "yes" });
        }
      }
      return json_(outL);
    }
    if (p.action === "shifts") return json_(readShiftsCached_(p.tab || "2026"));
    if (p.action === "rates") {
      var ss = SpreadsheetApp.openById(SHEET_ID);
      var sh = ss.getSheetByName("Rates");
      var vals = sh.getDataRange().getValues();
      var staff = [];
      for (var i = 1; i < vals.length; i++) {
        if (!vals[i][0] && !vals[i][1]) continue;
        staff.push({ last: String(vals[i][0] || ""), first: String(vals[i][1] || ""), position: String(vals[i][2] || ""), rate: num_(vals[i][3]), bonus: num_(vals[i][4]), flatRate: num_(vals[i][5]) });
      }
      return json_(staff);
    }
    return json_({ error: "unknown action" });
  } catch (err) {
    return json_({ error: String(err && err.message || err) });
  }
}

/* ===== Website forms (v0.50.0) =====================================
 * The public site's two forms post here with NO Firebase token —
 * they authenticate with the shared FORM_KEY instead, like botScrub.
 * careerApply: a Careers page application. The resume file(s) are
 * filed into the TESSA FILES "resumes" folder and the application is
 * emailed to Bismark with the file(s) attached — the way the old
 * Webflow form delivered it: automatically, the moment someone
 * submits. contactSubmit: the site-wide "Tell Us About Your Next
 * Event" inquiry, emailed to Bismark on submit. Both forms carry a
 * honeypot field the page fills with a hidden "company_website"
 * input: a non-empty honeypot means a bot — answer {ok:true} and
 * write nothing, so the bot believes it succeeded. */
var FORM_KEY = "tes-form-9d2kx7q4";
var RESUMES_FOLDER_ID = "1Pm29XvM01iapNfGEyCl4TCaoYAoIpCzI";
var FORM_FILE_TYPES = ["pdf", "doc", "docx", "jpg", "jpeg", "png"];
var FORM_FILE_MAX = 5 * 1024 * 1024;

function formFileBlob_(b64, mime, fileName, personName) {
  // Validates one form-uploaded file; returns {blob, savedName} or
  // throws. Saved name: "YYYY-MM-DD_<Person>_<original base>.<ext>"
  // (script timezone), so the resumes folder sorts by day.
  var raw = String(fileName || "");
  var dot = raw.lastIndexOf(".");
  var ext = dot >= 0 ? raw.slice(dot + 1).toLowerCase() : "";
  if (FORM_FILE_TYPES.indexOf(ext) < 0) throw new Error("File type not allowed: " + (ext || "(none)") + " — PDF, Word, or an image only.");
  var bytes = Utilities.base64Decode(String(b64 || ""));
  if (!bytes.length) throw new Error("Empty file: " + raw);
  if (bytes.length > FORM_FILE_MAX) throw new Error("File too large (5 MB max): " + raw);
  var base = (dot >= 0 ? raw.slice(0, dot) : raw).replace(/[\\\/:*?"<>|]/g, " ").trim() || "file";
  var who = String(personName || "Applicant").replace(/[\\\/:*?"<>|]/g, " ").trim() || "Applicant";
  var saved = Utilities.formatDate(new Date(), sheetTz_(), "yyyy-MM-dd") + "_" + who + "_" + base + "." + ext;
  return { blob: Utilities.newBlob(bytes, mime || "application/octet-stream", saved), savedName: saved };
}

function careerApply_(body) {
  if (String(body.honeypot || "")) return { ok: true }; // bot trap: silent success, no writes
  var f = body.fields || {};
  function fv(k, cap) { return String(f[k] || "").slice(0, cap || 500).trim(); }
  var fullName = fv("fullName", 200);
  var email = fv("email", 200);
  if (!fullName) return { error: "name required" };
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { error: "valid email required" };
  var position = fv("position", 200);
  var folder = DriveApp.getFolderById(RESUMES_FOLDER_ID);
  var attachments = [];
  var savedNames = [];
  if (body.fileB64) {
    var one = formFileBlob_(body.fileB64, body.fileMime, body.fileName, fullName);
    folder.createFile(one.blob);
    attachments.push(one.blob);
    savedNames.push(one.savedName);
  }
  if (body.file2B64) {
    var two = formFileBlob_(body.file2B64, body.file2Mime, body.file2Name, fullName);
    folder.createFile(two.blob);
    attachments.push(two.blob);
    savedNames.push(two.savedName);
  }
  function line(label, val) { return label + ": " + (val || "—"); }
  var lines = [
    "New application from the Careers page of traveleventstaffing.com:",
    "",
    line("Full Name", fullName),
    line("Email", email),
    line("Phone", fv("phone", 200)),
    line("Position", position),
    line("Years of Experience", fv("years", 200)),
    line("City", fv("city", 200)),
    line("State", fv("state", 200)),
    line("ZIP", fv("zip", 50)),
    line("Willingness to Travel", fv("willingness", 200)),
    line("Travel Note", fv("travelNote", 2000)),
    line("Additional Information", fv("additional", 5000)),
    line("File(s) filed to TESSA FILES > resumes", savedNames.length ? savedNames.join(", ") : "none attached"),
    "",
    "Submitted: " + Utilities.formatDate(new Date(), sheetTz_(), "MMM d, yyyy 'at' h:mm a z")
  ];
  tesMutedMail_(ADMIN_EMAILS[0],
    "New Careers application — " + fullName + " (" + (position || "no position picked") + ")",
    lines.join("\n"),
    { attachments: attachments, name: "Travel Event Staffing" });
  return { ok: true };
}

function contactSubmit_(body) {
  if (String(body.honeypot || "")) return { ok: true }; // bot trap: silent success, no writes
  var f = body.fields || {};
  function fv(k, cap) { return String(f[k] || "").slice(0, cap || 500).trim(); }
  var clientName = fv("clientName", 200);
  var email = fv("email", 200);
  if (!clientName) return { error: "name required" };
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { error: "valid email required" };
  var services = [];
  if (Object.prototype.toString.call(f.services) === "[object Array]") {
    for (var i = 0; i < f.services.length; i++) services.push(String(f.services[i]).slice(0, 100));
  }
  function line(label, val) { return label + ": " + (val || "—"); }
  var lines = [
    "New inquiry from the website contact form (traveleventstaffing.com):",
    "",
    line("Client Name", clientName),
    line("Email", email),
    line("Phone", fv("phone", 200)),
    line("Event Date(s)", fv("eventDates", 200)),
    line("Event Location", fv("eventLocation", 200)),
    line("Services Needed", services.join(", ")),
    line("Additional Notes", fv("notes", 2000)),
    "",
    "Submitted: " + Utilities.formatDate(new Date(), sheetTz_(), "MMM d, yyyy 'at' h:mm a z")
  ];
  tesMutedMail_(ADMIN_EMAILS[0],
    "New inquiry from the website — " + clientName,
    lines.join("\n"),
    { name: "Travel Event Staffing" });
  return { ok: true };
}

/* ============================================================
 * INBOUND SMS FORWARDING (Dec 11, 2026 — Bismark's order after
 * Marlon's birthday-text reply went nowhere). Twilio posts
 * inbound texts to our number (+1 551 250-6668) as form-encoded
 * params. Apps Script doPost CANNOT read request headers, so
 * X-Twilio-Signature validation is impossible in this runtime;
 * the webhook URL instead carries a shared secret derived by
 * HMAC from the Twilio Auth Token (Script Properties only —
 * the secret itself is never in this file; rotating the token
 * rotates the secret and the webhook URL must be re-set).
 * A valid inbound: name matched from Staff Contacts by mobile,
 * forwarded to Bismark by SMS, logged to "SMS Inbox" in Master
 * Hours, empty TwiML back so Twilio never auto-replies.
 * Idempotent on MessageSid. No email (TEST MODE).
 * ============================================================ */
function twilioInboundSecret_() {
  var tok = twilioAuthToken_();
  if (!tok) return "";
  var sig = Utilities.computeHmacSignature(Utilities.MacAlgorithm.HMAC_SHA_256, "tes-twilio-inbound-v1", tok);
  return Utilities.base64EncodeWebSafe(sig).replace(/=+$/, "");
}

function smsInboxSheet_() {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sh = ss.getSheetByName("SMS Inbox");
  if (!sh) {
    sh = ss.insertSheet("SMS Inbox");
    sh.getRange(1, 1, 1, 6).setValues([["Timestamp", "From", "Name", "Body", "MessageSid", "Direction"]]);
  } else if (!String(sh.getRange(1, 6).getValue() || "").trim()) {
    sh.getRange(1, 6).setValue("Direction");
  }
  return sh;
}

function sendSmsTo_(to, text) {
  var sid = twilioAccountSid_(), tok = twilioAuthToken_();
  if (!sid || !tok) return { ok: false, reason: "Twilio creds missing" };
  var dest = normalizePhoneE164_(to);
  if (!dest) return { ok: false, reason: "bad number " + to };
  try {
    var res = UrlFetchApp.fetch("https://api.twilio.com/2010-04-01/Accounts/" + sid + "/Messages.json", {
      method: "post",
      headers: { Authorization: "Basic " + Utilities.base64Encode(sid + ":" + tok) },
      payload: { MessagingServiceSid: TWILIO_MESSAGING_SERVICE_SID, To: dest, Body: String(text).slice(0, 900) },
      muteHttpExceptions: true
    });
    var code = res.getResponseCode();
    if (code === 200 || code === 201) {
      var j = {};
      try { j = JSON.parse(res.getContentText()); } catch (e) {}
      return { ok: true, sid: j.sid || "" };
    }
    var msg = "HTTP " + code;
    try { var j2 = JSON.parse(res.getContentText()); if (j2 && j2.message) msg = String(j2.message); } catch (e2) {}
    return { ok: false, reason: msg };
  } catch (e3) {
    return { ok: false, reason: String(e3 && e3.message || e3) };
  }
}

/* Two-way (Dec 11, 2026 5:18 PM ET — "build so I can reply now"):
 * a text FROM Bismark's mobile is his reply. Plain text goes to
 * the most recent inbound sender (24h, never himself, never our
 * own Twilio number). "Name: ..." or "+1number: ..." routes to
 * that person, prefix stripped. Confirmation back by SMS. */
function bossSmsNumber_() {
  return normalizePhoneE164_(PropertiesService.getScriptProperties().getProperty("BOSS_SMS_NUMBER") || "");
}

function staffByFirstName_(first) {
  var matches = [];
  try {
    var sh = SpreadsheetApp.openById(SHEET_ID).getSheetByName("Staff Contacts");
    if (!sh) return matches;
    var vals = sh.getDataRange().getValues();
    for (var i = 1; i < vals.length; i++) {
      if (String(vals[i][1] || "").trim().toLowerCase() !== first.toLowerCase()) continue;
      var mobile = normalizePhoneE164_(String(vals[i][3] || "").trim());
      if (!mobile) continue;
      matches.push({ name: (String(vals[i][1]).trim() + " " + String(vals[i][0] || "").trim()).trim(), phone: mobile });
    }
  } catch (e) { Logger.log("staffByFirstName_: " + (e && e.message || e)); }
  return matches;
}

function mostRecentInboundSender_(sh) {
  var vals = sh.getDataRange().getValues();
  var boss = bossSmsNumber_();
  var cutoff = Date.now() - 24 * 60 * 60 * 1000;
  for (var i = vals.length - 1; i >= 1; i--) {
    var dir = String(vals[i][5] || "In").trim();
    if (dir && dir !== "In") continue;
    var from = normalizePhoneE164_(String(vals[i][1] || "")) || String(vals[i][1] || "").trim();
    if (!from || from === boss || from === "+15512506668") continue;
    var ts = vals[i][0] instanceof Date ? vals[i][0].getTime() : Date.parse(String(vals[i][0] || ""));
    if (!ts || ts < cutoff) continue;
    return { phone: from, name: String(vals[i][2] || "").trim() || staffNameForPhone_(from) || from };
  }
  return null;
}

function handleBossReply_(sh, text, sid) {
  var body = String(text || "").trim();
  var target = null, sendText = body;
  var m = body.match(/^([A-Za-z][A-Za-z' -]*|\+?\d[\d\s()-]{9,})\s*:\s*([\s\S]+)$/);
  if (m) {
    var prefix = m[1].trim();
    var asPhone = normalizePhoneE164_(prefix);
    if (asPhone) {
      target = { phone: asPhone, name: staffNameForPhone_(asPhone) || asPhone };
      sendText = m[2].trim();
    } else {
      var matches = staffByFirstName_(prefix);
      if (matches.length === 1) {
        target = matches[0];
        sendText = m[2].trim();
      } else if (matches.length > 1) {
        sh.appendRow([new Date(), bossSmsNumber_(), "", body, sid, "Out"]);
        SpreadsheetApp.flush();
        sendBossSms_("✗ More than one " + prefix + " on staff — text the number instead, like \"+12017538237: your message\".");
        return;
      }
      // No match: not an address prefix — fall through as a plain
      // reply with the full text intact.
    }
  }
  if (!target) target = mostRecentInboundSender_(sh);
  if (!target) {
    sh.appendRow([new Date(), bossSmsNumber_(), "", body, sid, "Out"]);
    SpreadsheetApp.flush();
    sendBossSms_("No recent texts to reply to. Start with a name + colon, e.g. \"Marlon: see you at 9\".");
    return;
  }
  sh.appendRow([new Date(), bossSmsNumber_(), target.name, sendText, sid, "Out"]);
  SpreadsheetApp.flush();
  var r = sendSmsTo_(target.phone, sendText);
  if (r.ok) sendBossSms_("✓ Sent to " + target.name);
  else sendBossSms_("✗ Couldn't send to " + target.name + " — " + r.reason);
}

function staffNameForPhone_(e164) {
  try {
    var sh = SpreadsheetApp.openById(SHEET_ID).getSheetByName("Staff Contacts");
    if (!sh) return "";
    var vals = sh.getDataRange().getValues();
    for (var i = 1; i < vals.length; i++) {
      var mobile = String(vals[i][3] || "").trim();
      if (!mobile) continue;
      if (normalizePhoneE164_(mobile) === e164) {
        return (String(vals[i][1] || "").trim() + " " + String(vals[i][0] || "").trim()).trim();
      }
    }
  } catch (e) { Logger.log("staffNameForPhone_: " + (e && e.message || e)); }
  return "";
}

function handleTwilioInbound_(e) {
  var twiml = function () {
    return ContentService.createTextOutput("<Response/>").setMimeType(ContentService.MimeType.XML);
  };
  try {
    var p = e.parameter || {};
    var secret = twilioInboundSecret_();
    if (!secret || String(p.k || "") !== secret) {
      Logger.log("handleTwilioInbound_: bad/missing secret — dropped.");
      return twiml();
    }
    var from = normalizePhoneE164_(String(p.From || "")) || String(p.From || "").trim();
    var text = String(p.Body || "");
    var sid = String(p.MessageSid || p.SmsSid || "").trim();
    var sh = smsInboxSheet_();
    if (sid) {
      var vals = sh.getDataRange().getValues();
      for (var i = 1; i < vals.length; i++) {
        if (String(vals[i][4] || "").trim() === sid) {
          Logger.log("handleTwilioInbound_: duplicate " + sid + " — skipped.");
          return twiml();
        }
      }
    }
    if (from && from === bossSmsNumber_()) {
      handleBossReply_(sh, text, sid);
      return twiml();
    }
    var name = staffNameForPhone_(from);
    sh.appendRow([new Date(), from, name, text, sid, "In"]);
    SpreadsheetApp.flush();
    var who = name || from;
    sendBossSms_("📩 " + who + " replied: " + text.slice(0, 800));
  } catch (err) {
    Logger.log("handleTwilioInbound_: " + (err && err.message || err));
  }
  return twiml();
}

function doPost(e) {
  try {
    // Twilio inbound SMS webhook: form-encoded, no JSON body.
    if (e && e.parameter && e.parameter.MessageSid && e.parameter.From &&
        (!e.postData || String(e.postData.type || "").indexOf("json") < 0)) {
      return handleTwilioInbound_(e);
    }
    var body = JSON.parse(e.postData.contents);
    // The POB chat bot (Cloud Function) carries no Firebase token — it
    // authenticates with the shared BOT_KEY instead, and can do exactly
    // one thing: stamp a Coordination row from a Name/Time/POB post.
    if (body.action === "botScrub") {
      if (String(body.key || "") !== BOT_KEY) return json_({ error: "unauthorized" });
      return json_(coordScrub_(body.event, body.name, body.pobTime));
    }
    // Flight watcher (F1, Dec 2, 2026): Muse's FlightAware watcher
    // carries no Firebase token either — same BOT_KEY — and can do
    // exactly three things to ONE Coordination row it names by number,
    // after a flight+greeter sanity check: stamp "Landed" (never over
    // a human status), email the greeter, and text Bismark. Client
    // flight messages are only LOGGED as held — the Twilio campaign is
    // registered for POB pickup texts, not flight alerts.
    if (body.action === "botFlight") {
      if (String(body.key || "") !== BOT_KEY) return json_({ error: "unauthorized" });
      return json_(botFlight_(body));
    }
    // The public website's forms (v0.50.0) carry no Firebase token
    // either — they authenticate with the shared FORM_KEY instead.
    // careerApply files the resume(s) into Drive and emails the
    // application; contactSubmit emails the inquiry. Both land in
    // Bismark's inbox automatically on submit.
    if (body.action === "careerApply") {
      if (String(body.key || "") !== FORM_KEY) return json_({ error: "unauthorized" });
      return json_(careerApply_(body));
    }
    if (body.action === "contactSubmit") {
      if (String(body.key || "") !== FORM_KEY) return json_({ error: "unauthorized" });
      return json_(contactSubmit_(body));
    }
    var email = verify_(body.token);
    if (!email) return json_({ error: "unauthorized", detail: VERIFY_DEBUG });
    if (body.action === "sendMail") {
      // Messaging (Phase 3, Step A): the email leg of "one message, two
      // deliveries". ADMIN ONLY — this sends as Bismark's account.
      // The Tower/portal client writes the Firestore inbox copy for
      // every recipient itself; this action exists only to email the
      // staff who have no app subscription. Capped per call so a
      // broadcast is deliberate; Workspace daily quota is ~1,500.
      if (ADMIN_EMAILS.indexOf(email) < 0) return json_({ error: "unauthorized", detail: "admin only" });
      var tos = body.to || [];
      if (typeof tos === "string") tos = [tos];
      tos = tos.filter(function (t) { return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(t)); });
      if (!tos.length) return json_({ error: "no recipients" });
      if (tos.length > 60) return json_({ error: "too many recipients for one call (" + tos.length + ")" });
      var subj = String(body.subject || "(no subject)").slice(0, 200);
      var text = String(body.body || "");
      if (!text) return json_({ error: "empty body" });
      tesMutedMail_({ to: tos.join(","), subject: subj, body: text, name: "Travel Event Staffing" });
      return json_({ sent: tos.length, to: tos });
    }
    if (body.action === "staffAlert") {
    // Staff emergency alert (v0.46.0): the portal's red "Emergency —
    // can't make my shift" button. Any APPROVED staffer may call it
    // (same gate as the time clock); the caller's name comes from
    // their Staff Logins record, never from the request body, and
    // the recipient is FIXED — Bismark's inbox — never taken from
    // the request. The message also lives in the staffer's office
    // DM thread (the portal posts it there itself); this action is
    // only the immediate email leg. Text is capped at 1000 chars.
    var recS = staffRecordFor_(email);
    var isBossS = ADMIN_EMAILS.indexOf(email) >= 0;
    if (!isBossS && (!recS || String(recS.status).toLowerCase() !== "approved")) {
      return json_({ error: "unauthorized", detail: "account not approved" });
    }
    var sText = String(body.text || "").slice(0, 1000).trim();
    if (!sText) return json_({ error: "empty text" });
    var sName = recS ? ((recS.first + " " + recS.last).trim() || email) : email;
    var sWhen = Utilities.formatDate(new Date(), sheetTz_(), "MMM d, yyyy 'at' h:mm a z");
    tesMutedMail_(ADMIN_EMAILS[0],
      "🚨 Staff emergency — " + sName,
      sName + " (" + email + ") sent an emergency alert from the staff portal:\n\n" +
      sText + "\n\nSent: " + sWhen +
      "\n\nThe full thread is in the Command Tower → Event Chats → Office Messages.");
      sendBossSms_("🚨 Staff emergency — " + sName + ": " + sText);
    return json_({ ok: true });
  }
  if (body.action === "submitExpense") {
      // Staff submit against their OWN shifts only; name comes from the
      // Staff Logins record, never from the request body.
      var isBoss = ADMIN_EMAILS.indexOf(email) >= 0;
      var recE = staffRecordFor_(email);
      if (!isBoss && (!recE || String(recE.status).toLowerCase() !== "approved")) {
        return json_({ error: "unauthorized", detail: "account not approved for expense submissions" });
      }
      var eLast = isBoss ? String(body.last || "") : recE.last;
      var eFirst = isBoss ? String(body.first || "") : recE.first;
      var eTab = body.tab || "2026";
      var ssE = SpreadsheetApp.openById(SHEET_ID);
      var shE = ssE.getSheetByName(eTab);
      if (!shE) throw new Error("Tab not found: " + eTab);
      var sRow = findShiftRowById_(shE, body.shiftId || "");
      if (!sRow) throw new Error("Shift not found: " + (body.shiftId || ""));
      var sVals = shE.getRange(sRow, 1, 1, 18).getValues()[0];
      if (!isBoss && (String(sVals[0]).toLowerCase() !== eLast.toLowerCase() || String(sVals[1]).toLowerCase() !== eFirst.toLowerCase())) {
        throw new Error("That shift belongs to someone else.");
      }
      var amount = num_(body.amount);
      if (!(amount > 0)) throw new Error("Amount must be more than 0.");
      if (!body.fileData) throw new Error("No receipt attached — an expense can't be submitted without a receipt, and nothing was recorded.");
      var eDate = shiftDateStr_(sVals[2], sVals[3], sVals[4]) || String(body.date || fmtDate_(new Date()));
      var eEvent = String(sVals[5] || "");
      var receiptUrl = "";
      if (body.fileData) {
        var ext = "bin";
        var fn = String(body.fileName || "");
        var dot = fn.lastIndexOf(".");
        if (dot > 0) ext = fn.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, "") || "bin";
        var safeEvent = eEvent.replace(/[\\/:*?"<>|]/g, "").replace(/\s+/g, "_");
        var fileName = eDate + "_" + eLast + "-" + eFirst + "_" + safeEvent + "_$" + amount.toFixed(2) + "." + ext;
        var blob = Utilities.newBlob(Utilities.base64Decode(body.fileData), body.fileMime || "application/octet-stream", fileName);
        var savedFile = receiptDestFolder_(eDate, eEvent).createFile(blob);
        receiptUrl = savedFile.getUrl();
      }
      var status = EXPENSE_AUTO_POST ? "Posted" : "Pending";
      var expLogSh = expenseLog_();
      expLogSh.appendRow([new Date(), email, eLast, eFirst, eDate, eEvent, String(body.shiftId || ""), eTab, amount, String(body.reason || ""), String(body.note || ""), receiptUrl, status]);
      SpreadsheetApp.flush();
      if (status === "Pending" && !isBoss) {
        bossApprovalAlert_("expense", expLogSh.getLastRow() + "_" + String(body.shiftId || ""),
          "🧾 Expense to approve — " + (eFirst + " " + eLast).trim() + ": $" + amount.toFixed(2) +
          (String(body.reason || "").trim() ? " " + String(body.reason).trim() : "") +
          (eEvent ? ", " + eEvent : "") + (eDate ? " (" + eDate + ")" : "") +
          ". Approve in the Tower.");
      }
      var expensesNow = null;
      if (EXPENSE_AUTO_POST) expensesNow = addToShiftExpenses_(eTab, String(body.shiftId || ""), amount);
      return json_({ ok: true, status: status, receipt: receiptUrl, expensesNow: expensesNow });
    }
    if (body.action === "addInvoice") {
      // Boss-only (Dec 7 2026, Bismark): HE adds a staffer's invoice
      // from the Tower. Filed with the expense-receipt folder rule —
      // TESSA FILES > Staff Invoices > <Year> > <Month> > <YYYY-MM-DD> — and
      // logged in Staff Documents as an Approved "Invoice" under the
      // STAFFER's email, so the Xero mark-paid sync attaches it to
      // that staffer's bill. No pending step: the boss uploaded it.
      if (ADMIN_EMAILS.indexOf(email) < 0) return json_({ error: "unauthorized" });
      var iLast = String(body.last || ""), iFirst = String(body.first || "");
      if (!iLast || !iFirst) throw new Error("addInvoice needs the staffer's last and first name.");
      var iRec = staffRecordByName_(iLast, iFirst);
      if (!iRec) throw new Error("No approved staff record for " + iFirst + " " + iLast + ".");
      if (!body.fileData) throw new Error("No file attached — nothing was saved.");
      var iDate = String(body.date || fmtDate_(new Date()));
      var iExt = "bin"; var iFn = String(body.fileName || ""); var iDot = iFn.lastIndexOf(".");
      if (iDot > 0) iExt = iFn.slice(iDot + 1).toLowerCase().replace(/[^a-z0-9]/g, "") || "bin";
      var invName = iDate + "_" + iRec.last + "-" + iRec.first + "_Invoice." + iExt;
      var iBlob = Utilities.newBlob(Utilities.base64Decode(body.fileData), body.fileMime || "application/octet-stream", invName);
      var iFile = invoicesFolder_(iDate).createFile(iBlob);
      docLog_().appendRow([new Date(), iRec.email, iRec.last, iRec.first, "Invoice", invName, iFile.getUrl(), "Invoice for " + iDate, "Approved", iFile.getId()]);
      SpreadsheetApp.flush();
      return json_({ ok: true, url: iFile.getUrl(), fileName: invName });
    }
    if (body.action === "genStaffInvoice") {
      // Boss-only (Dec 10 2026, Bismark): one-click staff invoice from
      // APPROVED times x rate. Expenses are EXCLUDED entirely — they
      // come out of his pocket and never appear on the invoice or in
      // its total. Amounts are recomputed here from Master Hours; the
      // request only names the staffer and which owed shifts to bundle
      // (shiftId when the row has one, else date+event+job — the same
      // owed/yellow rows markPaid acts on). Numbered in the staff
      // series TES INV 001, 002, ... (Staff Invoice Log tab); the
      // client INV sequence is separate and untouched. Generating the
      // same staffer + shift set twice returns the existing invoice
      // instead of minting a new number.
      if (ADMIN_EMAILS.indexOf(email) < 0) return json_({ error: "unauthorized" });
      var gLast = String(body.last || ""), gFirst = String(body.first || "");
      if (!gLast || !gFirst) throw new Error("genStaffInvoice needs the staffer's last and first name.");
      var gRec = staffRecordByName_(gLast, gFirst);
      if (!gRec) throw new Error("No approved staff record for " + gFirst + " " + gLast + ".");
      var gTab = body.tab || "2026";
      // Dedupe first: the same staffer + shift set returns the invoice
      // already generated — even if those shifts have since been paid.
      var wantedPre = Array.isArray(body.shifts) ? body.shifts.slice(0, 100) : [];
      if (wantedPre.length) {
        var preKeys = wantedPre.map(function (d) {
          d = d || {};
          return d.shiftId ? String(d.shiftId)
            : (String(d.date || "") + "|" + String(d.event || "") + "|" + String(d.job || "") + "|" + num_(d.hours));
        }).sort().join(", ");
        var preVals = staffInvoiceLog_().getDataRange().getValues();
        for (var pi = 1; pi < preVals.length; pi++) {
          if (String(preVals[pi][3] || "").toLowerCase() === gRec.email.toLowerCase()
            && String(preVals[pi][4] || "") === preKeys) {
            return json_({ ok: true, existing: true, number: String(preVals[pi][0] || ""),
              amount: num_(preVals[pi][6]), hours: num_(preVals[pi][5]),
              fileName: String(preVals[pi][7] || ""), viewUrl: String(preVals[pi][8] || "") });
          }
        }
      }
      var ssG = SpreadsheetApp.openById(SHEET_ID);
      var shG = ssG.getSheetByName(gTab);
      if (!shG) throw new Error("Tab not found: " + gTab);
      var owedRows = [];
      var lastRowG = shG.getLastRow();
      if (lastRowG >= 2) {
        var rngG = shG.getRange(2, 1, lastRowG - 1, 25);
        var valsG = rngG.getValues();
        var bgsG = rngG.getBackgrounds();
        for (var rG = 0; rG < valsG.length; rG++) {
          var vG = valsG[rG];
          if (String(vG[0] || "").toLowerCase() !== gRec.last.toLowerCase()) continue;
          if (String(vG[1] || "").toLowerCase() !== gRec.first.toLowerCase()) continue;
          if (String(bgsG[rG][0] || "").toLowerCase() !== YELLOW) continue;
          owedRows.push({
            shiftId: String(vG[17] || ""),
            date: shiftDateStr_(vG[2], vG[3], vG[4]),
            event: String(vG[5] || ""), job: String(vG[8] || ""),
            hours: num_(vG[9]), rate: num_(vG[10])
            // vG[12] is Expenses — deliberately never read here.
          });
        }
      }
      if (!owedRows.length) throw new Error("No owed shifts found for " + gRec.first + " " + gRec.last + " — nothing to invoice.");
      var wanted = Array.isArray(body.shifts) ? body.shifts.slice(0, 100) : [];
      var picked = [];
      if (!wanted.length) {
        picked = owedRows.slice();
      } else {
        var usedG = {};
        for (var w = 0; w < wanted.length; w++) {
          var wd = wanted[w] || {};
          var foundG = -1;
          for (var o = 0; o < owedRows.length; o++) {
            if (usedG[o]) continue;
            var orow = owedRows[o];
            if (wd.shiftId && orow.shiftId && String(wd.shiftId) === orow.shiftId) { foundG = o; break; }
            if (!wd.shiftId && String(wd.date || "") === orow.date
              && String(wd.event || "").toLowerCase() === orow.event.toLowerCase()
              && String(wd.job || "").toLowerCase() === orow.job.toLowerCase()) { foundG = o; break; }
          }
          if (foundG < 0) throw new Error("One of those shifts is no longer owed — refresh the Money Tracker and try again.");
          usedG[foundG] = true;
          picked.push(owedRows[foundG]);
        }
      }
      picked.sort(function (a, b) { return a.date < b.date ? -1 : (a.date > b.date ? 1 : 0); });
      var lines = picked.map(function (s) {
        return { shiftId: s.shiftId, date: s.date, event: s.event, job: s.job, hours: s.hours, rate: s.rate,
          pay: Math.round(s.hours * s.rate * 100) / 100 };
      });
      var totalAmt = Math.round(lines.reduce(function (a, l) { return a + l.pay; }, 0) * 100) / 100;
      var totalHrs = Math.round(lines.reduce(function (a, l) { return a + l.hours; }, 0) * 100) / 100;
      if (!(totalAmt > 0)) throw new Error("Those shifts add up to $0 in approved time — nothing to invoice.");
      var shiftKeys = lines.map(function (l) {
        return l.shiftId || (l.date + "|" + l.event + "|" + l.job + "|" + l.hours);
      }).sort();
      var lockG = LockService.getScriptLock();
      if (!lockG.tryLock(15000)) throw new Error("Another invoice is being generated — try again in a few seconds.");
      try {
        var logG = staffInvoiceLog_();
        var logVals = logG.getDataRange().getValues();
        var maxNum = 0;
        for (var li = 1; li < logVals.length; li++) {
          var lm = String(logVals[li][0] || "").match(/TES INV\s*(\d+)/i);
          if (lm) maxNum = Math.max(maxNum, parseInt(lm[1], 10));
          var sameSet = String(logVals[li][3] || "").toLowerCase() === gRec.email.toLowerCase()
            && String(logVals[li][4] || "") === shiftKeys.join(", ");
          if (sameSet) {
            return json_({ ok: true, existing: true, number: String(logVals[li][0] || ""),
              amount: num_(logVals[li][6]), hours: num_(logVals[li][5]),
              fileName: String(logVals[li][7] || ""), viewUrl: String(logVals[li][8] || "") });
          }
        }
        var numStr = String(maxNum + 1);
        while (numStr.length < 3) numStr = "0" + numStr;
        var invNumber = "TES INV " + numStr;
        var todayG = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "yyyy-MM-dd");
        var latestDate = lines[lines.length - 1].date || todayG;
        var fileNameG = latestDate + "_TES-INV-" + numStr + "_" + gRec.last + "-" + gRec.first + "_Invoice.pdf";
        var moneyG = function (n) { return "$" + n.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ","); };
        var rowsHtml = lines.map(function (l) {
          return "<tr><td>" + escHtml_(l.date) + "</td><td>" + escHtml_(l.event) + "</td><td>" + escHtml_(l.job)
            + "</td><td class='r'>" + l.hours + "</td><td class='r'>" + moneyG(l.rate)
            + "</td><td class='r'>" + moneyG(l.pay) + "</td></tr>";
        }).join("");
        var htmlG = "<html><head><meta charset='utf-8'><style>"
          + "body{font-family:Helvetica,Arial,sans-serif;color:#1a1a1a;margin:48px}"
          + "h1{font-size:22px;margin:0;color:#8a6d1f}h2{font-size:15px;margin:2px 0 24px;color:#555;font-weight:normal}"
          + ".meta{margin-bottom:24px;font-size:13px;line-height:1.7}"
          + "table{width:100%;border-collapse:collapse;font-size:13px}"
          + "th{text-align:left;border-bottom:2px solid #c9a227;padding:6px 8px}"
          + "td{border-bottom:1px solid #ddd;padding:6px 8px}.r{text-align:right}"
          + ".total{margin-top:16px;text-align:right;font-size:16px;font-weight:bold}"
          + ".foot{margin-top:36px;font-size:11px;color:#777}</style></head><body>"
          + "<table style='width:100%;border-collapse:collapse'><tr>"
          + "<td style='width:68px;vertical-align:middle;border:none;padding:0'>"
          + tesLogoImgTag_("width:56px;height:56px;border-radius:8px;display:block") + "</td>"
          + "<td style='vertical-align:middle;border:none;padding:0'>"
          + "<h1>Travel Event Staffing</h1><h2>Staff Invoice</h2></td></tr></table>"
          + "<div class='meta'><strong>Invoice:</strong> " + escHtml_(invNumber) + "<br>"
          + "<strong>Date:</strong> " + escHtml_(todayG) + "<br>"
          + "<strong>Pay to:</strong> " + escHtml_(gRec.first + " " + gRec.last) + "</div>"
          + "<table><thead><tr><th>Date</th><th>Event</th><th>Job</th><th class='r'>Hours</th><th class='r'>Rate</th><th class='r'>Pay</th></tr></thead>"
          + "<tbody>" + rowsHtml + "</tbody></table>"
          + "<div class='total'>Total due: " + moneyG(totalAmt) + "</div>"
          + "<div class='foot'>Generated from approved times in the Command Tower. Thank you — we appreciate you.</div>"
          + "</body></html>";
        var pdfBlob = Utilities.newBlob(htmlG, MimeType.HTML, fileNameG).getAs(MimeType.PDF);
        pdfBlob.setName(fileNameG);
        var invFile = invoicesFolder_(latestDate).createFile(pdfBlob);
        docLog_().appendRow([new Date(), gRec.email, gRec.last, gRec.first, "Invoice", fileNameG, invFile.getUrl(),
          invNumber + " — generated from approved times", "Approved", invFile.getId()]);
        logG.appendRow([invNumber, todayG, gRec.first + " " + gRec.last, gRec.email, shiftKeys.join(", "), totalHrs, totalAmt, fileNameG, invFile.getUrl()]);
        SpreadsheetApp.flush();
        // Approval-first Xero (Dec 16): the generated staff invoice is
        // an approved bill — it lands in Xero now, PDF attached.
        try { xeroOnStaffInvoice_({ number: invNumber, personName: gRec.first + " " + gRec.last, email: gRec.email,
          date: todayG, fileId: invFile.getId(), lines: lines }); } catch (eXS) { /* never break generation */ }
        return json_({ ok: true, existing: false, number: invNumber, amount: totalAmt, hours: totalHrs,
          fileName: fileNameG, viewUrl: invFile.getUrl() });
      } finally {
        lockG.releaseLock();
      }
    }
    if (body.action === "submitDocument") {
      // Onboarding documents: staff upload their OWN paperwork; the
      // name comes from the Staff Logins record, never the request.
      // Bismark (admin) may upload on someone's behalf with last/first.
      var isBossD = ADMIN_EMAILS.indexOf(email) >= 0;
      var recD = staffRecordFor_(email);
      if (!isBossD && (!recD || String(recD.status).toLowerCase() !== "approved")) {
        return json_({ error: "unauthorized", detail: "account not approved for document uploads" });
      }
      var dLast = isBossD ? String(body.last || "") : recD.last;
      var dFirst = isBossD ? String(body.first || "") : recD.first;
      if (!dLast || !dFirst) throw new Error("No staff name for this upload.");
      if (!body.fileData) throw new Error("No file attached — nothing was saved.");
      var dType = String(body.docType || "Other");
      if (DOC_TYPES.indexOf(dType) < 0) dType = "Other";
      var dExt = "bin";
      var dFn = String(body.fileName || "");
      var dDot = dFn.lastIndexOf(".");
      if (dDot > 0) dExt = dFn.slice(dDot + 1).toLowerCase().replace(/[^a-z0-9]/g, "") || "bin";
      var dDate = fmtDate_(new Date());
      var safeType = dType.replace(/[\\/:*?"<>|]/g, "").replace(/\s+/g, "-");
      var docName = dDate + "_" + dLast + "-" + dFirst + "_" + safeType + "." + dExt;
      var dBlob = Utilities.newBlob(Utilities.base64Decode(body.fileData), body.fileMime || "application/octet-stream", docName);
      // Approval-first: the file waits in _Pending until Bismark
      // approves it in the Tower (reviewDocument moves it).
      var dFile = staffDocsPendingFolder_(dLast, dFirst).createFile(dBlob);
      var dUrl = dFile.getUrl();
      docLog_().appendRow([new Date(), email, dLast, dFirst, dType, docName, dUrl, String(body.note || ""), "Pending", dFile.getId()]);
      SpreadsheetApp.flush();
      return json_({ ok: true, url: dUrl, fileName: docName, status: "Pending" });
    }
    if (body.action === "passwordResetDone") {
      // A staffer who just set their own password clears their own
      // temporary-password flag and wipes the stored temp password —
      // the empty Temp Password cell is Bismark's confirmation that
      // they logged in. Own email only — it comes from the token.
      setMustReset_(email, "No");
      clearTempPw_(email);
      return json_({ ok: true });
    }
    if (body.action === "clockIn" || body.action === "clockOut") {
      // Staff clock against their OWN shifts only; name comes from the
      // Staff Logins record, never from the request body. The phone's
      // location is stamped on each punch for Bismark's review (a flag,
      // never a block). Sessions land in the "Time Clock" tab: Open at
      // clock-in, Pending at clock-out, and nothing touches Master Hours
      // until Bismark approves — approval posts the hours and marks the
      // shift yellow (owed), so it flows into Who We Owe.
      // V46 (Dec 4 2026): an admin may clock a staffer in/out from the
// Tower — body.last/body.first then name the STAFFER, whose Staff
// Logins record supplies the name AND the email the punch is
// logged under. Logging under the staffer's own email is what
// lets their portal see the open punch and clock out against it,
// and the duplicate-open check below runs against the staffer's
// sessions, never the admin's. (Before V46 the admin path logged
// the punch under the ADMIN's email: invisible to the staffer,
// un-clock-out-able by them, and the duplicate check missed.)
var isBossC = ADMIN_EMAILS.indexOf(email) >= 0;
      var recC = staffRecordFor_(email);
      if (!isBossC && (!recC || String(recC.status).toLowerCase() !== "approved")) {
        return json_({ error: "unauthorized", detail: "account not approved for the time clock" });
      }
      var cEmail = email, cLast, cFirst;
if (isBossC && (String(body.last || "") || String(body.first || ""))) {
var recT = staffRecordByName_(String(body.last || ""), String(body.first || ""));
if (!recT || !recT.email) throw new Error("No approved staff login on file for " + (String(body.first || "") + " " + String(body.last || "")).trim() + " — they need one before you can clock them in.");
cEmail = recT.email; cLast = recT.last; cFirst = recT.first;
} else if (isBossC) {
cLast = String(body.last || ""); cFirst = String(body.first || "");
} else {
cLast = recC.last; cFirst = recC.first;
}
    var cTab = body.tab || "2026";
      var ssC = SpreadsheetApp.openById(SHEET_ID);
      var shC = ssC.getSheetByName(cTab);
      if (!shC) throw new Error("Tab not found: " + cTab);
      var cRow = findShiftRowById_(shC, body.shiftId || "");
      if (!cRow) throw new Error("Shift not found: " + (body.shiftId || ""));
      var cVals = shC.getRange(cRow, 1, 1, 23).getValues()[0];
      if (!isBossC && (String(cVals[0]).toLowerCase() !== cLast.toLowerCase() || String(cVals[1]).toLowerCase() !== cFirst.toLowerCase())) {
        throw new Error("That shift belongs to someone else.");
      }
      var logC = clockLog_();
      var sessions = readClockLog_().filter(function (x) { return x.shiftId === String(body.shiftId || "") && x.email.toLowerCase() === cEmail.toLowerCase(); });
      var openS = null;
      sessions.forEach(function (x) { if (x.status === "Open") openS = x; });
      if (body.action === "clockIn") {
        if (openS) throw new Error("You are already clocked in for this shift.");
        var inIso = String(body.time || new Date().toISOString());
        var fenceIn = fenceStr_(body, cVals);
        logC.appendRow([new Date(), cEmail, cLast, cFirst, fmtDate_(new Date(inIso)), String(cVals[5] || ""), String(body.shiftId || ""), cTab, inIso, "", locStr_(body), "", "", "Open", fenceIn, "", String(cVals[19] || "")]);
        SpreadsheetApp.flush();
        return json_({ ok: true, status: "Open", clockIn: inIso, fence: fenceIn, forEmail: cEmail, forName: (cFirst + " " + cLast).trim() });
      }
      // clockOut
      if (!openS) throw new Error("No open clock-in for this shift.");
      var outIso = String(body.time || new Date().toISOString());
      var hrsC = Math.round(((new Date(outIso).getTime() - new Date(openS.clockIn).getTime()) / 3600000) * 100) / 100;
      if (!(hrsC > 0)) hrsC = 0;
      logC.getRange(openS.row, 10).setValue(outIso);
      logC.getRange(openS.row, 12).setValue(locStr_(body));
      logC.getRange(openS.row, 13).setValue(hrsC);
      logC.getRange(openS.row, 14).setValue("Pending");
      var fenceOut = fenceStr_(body, cVals);
      logC.getRange(openS.row, 16).setValue(fenceOut);
      SpreadsheetApp.flush();
      var respO = { ok: true, status: "Pending", clockOut: outIso, hours: hrsC, fence: fenceOut, forEmail: cEmail }; if (isBossC && autoApprovePunch_(logC, openS.row, cTab, String(body.shiftId || ""), hrsC)) { respO.status = "Approved " + Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "yyyy-MM-dd"); respO.autoApproved = true; }
      if (!isBossC) {
        bossApprovalAlert_("clock", openS.row + "_" + String(body.shiftId || "") + "_" + outIso,
          "🕐 Clock-out to approve — " + (cFirst + " " + cLast).trim() + ": " + hrsC + " hrs" +
          (String(cVals[5] || "") ? ", " + String(cVals[5]) : "") +
          ". Approve in the Tower.");
      }
      return json_(respO);
    }
    
      if (body.action === "tripStatus") {
    // Trip cards (V22): a greeter/driver works their own pickup
    // from the portal. The caller must be the row's greeter or
    // driver (exact name match from their Staff Logins record) or
    // an admin. The tap stamps the Coordination sheet's Status
    // column "<Status> <time>"; a confirmed POB also queues the
    // client's text in the "Client Texts" outbox (drained by
    // the V24 Twilio sender).
    var TRIP_STATUSES = ["Accepted", "Declined", "Arrived", "Landed", "With client", "POB", "No-show", "Cancelled"];
    var isBossTr = ADMIN_EMAILS.indexOf(email) >= 0;
    var recTr = staffRecordFor_(email);
    if (!isBossTr && (!recTr || String(recTr.status).toLowerCase() !== "approved")) {
      return json_({ error: "unauthorized", detail: "account not approved for trip updates" });
    }
    var tStatus = String(body.status || "");
    if (TRIP_STATUSES.indexOf(tStatus) < 0) throw new Error("Unknown trip status: " + tStatus);
    var tRow = Number(body.row);
    if (!tRow || tRow < 2) throw new Error("Bad trip row.");
    var shTr = coordSheet_();
    var tVals = shTr.getRange(tRow, 1, 1, 6).getValues()[0];
    var tEvent = String(tVals[0] || ""), tName = String(tVals[2] || ""), tFlight = String(tVals[3] || "");
    var tDriver = String(tVals[4] || ""), tGreeter = String(tVals[5] || "");
    if (!isBossTr) {
      var myNameTr = (recTr.first + " " + recTr.last).trim().toLowerCase();
      if (tGreeter.trim().toLowerCase() !== myNameTr && tDriver.trim().toLowerCase() !== myNameTr) {
        throw new Error("That pickup isn't assigned to you.");
      }
    }
    var tTime = String(body.time || "").trim();
    var tWritten = tTime ? tStatus + " " + tTime : tStatus;
    if (String(shTr.getRange(1, 7).getValue() || "") !== "Status") shTr.getRange(1, 7).setValue("Status");
    shTr.getRange(tRow, 7).setValue(tWritten);
    SpreadsheetApp.flush();
    var outTr = { ok: true, written: tWritten };
    if (tStatus === "POB") outTr.clientText = queueClientText_(tEvent, tName, tFlight, tTime, tDriver);
    return json_(outTr);
  }
        if (body.action === "driverNotified") {
      // F2 close-out (Dec 2 2026): the greeter's tap after
      // Bismark's no-show trigger — stamps the trip closed with
      // the driver-notified time and logs the timeline entry.
      // Staff-side like tripStatus; the ownership + state checks
      // live in driverNotified_.
      return json_(driverNotified_(body, email));
    }
  if (body.action === "offerShift") {
      // V28 (BUG-006 — Bismark's rule): the moment a staffer ACCEPTS
      // a job offer, the shift exists. The portal calls this right
      // after recording the answer; the row lands in Master Hours
      // painted green (scheduled), so it shows in Who's Working, the
      // staffer's portal schedule, their calendar feed, and the boss
      // calendar feed at once — no waiting on a Tower Assign tap.
      // The deterministic Shift ID (offer + staffer) makes a repeat
      // call update the same row instead of duplicating it. The
      // staffer's name comes from their Staff Logins record, never
      // from the request body.
      var recO = staffRecordFor_(email);
      var isBossO = ADMIN_EMAILS.indexOf(email) >= 0;
      if (!isBossO && (!recO || String(recO.status).toLowerCase() !== "approved")) {
        return json_({ error: "unauthorized", detail: "account not approved" });
      }
      var oId = String(body.offerId || "").trim();
      if (!oId) throw new Error("offerShift needs the offer id");
      var dParts = String(body.dateISO || "").split("-");
      if (dParts.length !== 3) throw new Error("offerShift needs dateISO (yyyy-mm-dd)");
      var oYear = Number(dParts[0]), oMonth = MONTHS[Number(dParts[1]) - 1], oDay = Number(dParts[2]);
      if (!oMonth || !oDay || !oYear) throw new Error("offerShift: bad dateISO");
      var oStart = String(body.startText || "") === "TBD" ? "" : String(body.startText || "");
      var oEnd = String(body.endText || "") === "TBD" ? "" : String(body.endText || "");
      var oSm = parseTimeMins_(oStart), oEm = parseTimeMins_(oEnd);
      var oHours = 0;
      if (oSm != null && oEm != null) { var oDiff = oEm - oSm; if (oDiff <= 0) oDiff += 24 * 60; oHours = Math.round((oDiff / 60) * 100) / 100; }
      var oSlug = email.split("@")[0].replace(/[^a-z0-9]+/gi, "-");
      // V39 (per-person offer pay, Dec 2 2026): the portal sends the
      // accepting staffer's OWN figures from the Rates tab —
      // payRate (hourly) and payFlat (flat amount). A flat covers
      // the first 4 hours; the hourly rate applies past 4 (Lisa's
      // structure). The sheet stores the EFFECTIVE hourly rate so
      // Total = rate x hours lands on the right pay. Offers sent
      // before V39 carry a plain rate and keep working.
      var pRate = num_(body.payRate), pFlat = num_(body.payFlat);
      var oRate = num_(body.rate);
      if (pRate > 0 || pFlat > 0) {
        var oTotal = 0;
        if (pFlat > 0 && pRate > 0) oTotal = pFlat + pRate * Math.max(0, oHours - 4);
        else if (pFlat > 0) oTotal = pFlat;
        else oTotal = pRate * oHours;
        oRate = oHours > 0 ? Math.round((oTotal / oHours) * 10000) / 10000 : pRate;
      }
      var sO = { shiftId: "TES-OFFER-" + oId + "-" + oSlug,
        last: isBossO ? String(body.last || "") : recO.last, first: isBossO ? String(body.first || "") : recO.first,
        month: oMonth, day: oDay, year: oYear,
        event: String(body.event || ""), job: String(body.job || ""),
        start: oStart, end: oEnd, hours: oHours, rate: oRate,
        expenses: 0, balanceToMin: 0, paidDate: "", owed: false,
        tz: OFFER_TZ_[String(body.city || "")] || "America/New_York",
        siteAddress: String(body.address || ""), siteLat: 0, siteLng: 0, siteRadius: 500 };
      var savedO = saveShiftBody_(body.tab || "2026", sO);
      sendBossSms_((recO ? ((recO.first + " " + recO.last).trim() || email) : email) + " accepted the job: " + sO.event + " — " + oMonth + " " + oDay + ", " + oYear + (sO.job ? " (" + sO.job + ")" : "") + ". The shift is on the schedule.");
      return json_({ ok: true, shiftId: savedO.shiftId, row: savedO.row });
    }

    if (body.action === "saveBio") return json_(saveBio_(email, body));
    if (body.action === "bioDraft") return json_(bioDraft_(email, body));

    if (!isAdmin_(email)) return json_({ error: "unauthorized", detail: "not an admin account" });
    
    if (body.action === "reviewClock") {
      var logR = clockLog_();
      var rRow = Number(body.row);
      if (!rRow || rRow < 2) throw new Error("Bad clock row.");
      var rVals = logR.getRange(rRow, 1, 1, 14).getValues()[0];
      if (String(rVals[13] || "") !== "Pending") throw new Error("That session is already " + (rVals[13] || "processed") + ".");
      var todayR = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "yyyy-MM-dd");
      if (!body.approve) {
        logR.getRange(rRow, 14).setValue("Rejected " + todayR);
        SpreadsheetApp.flush();
        return json_({ ok: true, status: "Rejected " + todayR });
      }
      var useHrs = num_(body.hours);
      if (!(useHrs > 0)) useHrs = num_(rVals[12]);
      logR.getRange(rRow, 13).setValue(useHrs);
      logR.getRange(rRow, 14).setValue("Approved " + todayR);
      SpreadsheetApp.flush();
      // Post the shift's pay hours = total of ALL approved sessions for
      // the shift (a staffer may clock twice in one shift), and mark the
      // row yellow (owed) so it lands in Who We Owe.
      var shiftIdR = String(rVals[6] || ""), tabR = String(rVals[7] || "2026");
      var totalH = readClockLog_().filter(function (x) {
        return x.shiftId === shiftIdR && String(x.status).indexOf("Approved") === 0;
      }).reduce(function (a, x) { return a + num_(x.hours); }, 0);
      var ssR = SpreadsheetApp.openById(SHEET_ID);
      var shR = ssR.getSheetByName(tabR);
      var rowR = shR ? findShiftRowById_(shR, shiftIdR) : 0;
      if (rowR) {
        shR.getRange(rowR, 10).setValue(totalH);
        shR.getRange(rowR, 1, 1, 18).setBackground(YELLOW);
        SpreadsheetApp.flush();
      }
      bustShiftsCache_(tabR);
      return json_({ ok: true, status: "Approved " + todayR, hoursPosted: totalH });
    }
    if (body.action === "markTempPassword") {
      // Tower account creator: flag this login as on a temporary password.
      setMustReset_(String(body.email || ""), "Yes");
      return json_({ ok: true });
    }
    if (body.action === "approveExpense" || body.action === "rejectExpense") {
      var logSh = expenseLog_();
      var aRow = Number(body.row);
      if (!aRow || aRow < 2) throw new Error("Bad submission row.");
      var aVals = logSh.getRange(aRow, 1, 1, 13).getValues()[0];
      if (String(aVals[12] || "") !== "Pending") throw new Error("That submission is already " + (aVals[12] || "processed") + ".");
      var todayA = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "yyyy-MM-dd");
      if (body.action === "rejectExpense") {
        logSh.getRange(aRow, 13).setValue("Rejected " + todayA);
        SpreadsheetApp.flush();
        return json_({ ok: true, status: "Rejected " + todayA });
      }
      // Edit-then-approve (Bismark, Dec 3): the boss may correct the
      // amount or reason in the queue first — the FINAL values are
      // what get approved and posted.
      var finalAmt = num_(aVals[8]);
      var edited = false;
      if (body.amount !== undefined && body.amount !== null && String(body.amount) !== "") {
        var reqAmt = num_(body.amount);
        if (reqAmt !== finalAmt) { logSh.getRange(aRow, 9).setValue(reqAmt); finalAmt = reqAmt; edited = true; }
      }
      if (body.reason !== undefined && String(body.reason || "") !== String(aVals[9] || "")) {
        logSh.getRange(aRow, 10).setValue(String(body.reason || "")); edited = true;
      }
      var newExp = addToShiftExpenses_(String(aVals[7] || "2026"), String(aVals[6] || ""), finalAmt);
      // Approving an expense makes it owed: mark the shift's row yellow
      // (the owed rule), even if the shift itself was already paid, so
      // Who We Owe picks the amount up in that staffer's total.
      var shA = SpreadsheetApp.openById(SHEET_ID).getSheetByName(String(aVals[7] || "2026"));
      var rowA = shA ? findShiftRowById_(shA, String(aVals[6] || "")) : 0;
      if (rowA) shA.getRange(rowA, 1, 1, 18).setBackground(YELLOW);
      logSh.getRange(aRow, 13).setValue("Approved " + todayA + (edited ? " (edited at approval)" : ""));
      SpreadsheetApp.flush();
      // Approval-first Xero (Dec 16): approved expense = open bill
      // with its receipt, in Xero at approval.
      try { xeroOnExpenseApproved_({ row: aRow, email: String(aVals[1] || ""),
        personName: (String(aVals[3] || "") + " " + String(aVals[2] || "")).trim(),
        date: String(aVals[4] || todayA), event: String(aVals[5] || ""), shiftId: String(aVals[6] || ""),
        amount: finalAmt, reason: String(logSh.getRange(aRow, 10).getValue() || aVals[9] || ""),
        receiptUrl: String(aVals[11] || "") }); } catch (eXE) { /* never break the approval */ }
      bustShiftsCache_(String(aVals[7] || "2026"));
      return json_({ ok: true, status: "Approved " + todayA, expensesNow: newExp, finalAmount: finalAmt, edited: edited });
    }
    if (body.action === "saveVendor") {
      if (ADMIN_EMAILS.indexOf(email) < 0) return json_({ error: "unauthorized" });
      var vsh = vendorSheet_();
      var vRow = [String(body.vendor || ""), String(body.event || ""), num_(body.amount), String(body.dueDate || ""), String(body.paidDate || ""), String(body.note || ""), String(body.client || "")];
      if (!vRow[0]) throw new Error("Vendor name is required.");
      var vTarget = Number(body.row) || 0;
      if (vTarget >= 2) vsh.getRange(vTarget, 1, 1, 7).setValues([vRow]);
      else { vsh.appendRow(vRow); vTarget = vsh.getLastRow(); }
      SpreadsheetApp.flush();
      // Approval-first Xero (Dec 16): a vendor entry is an approved
      // bill — open in Xero now; mark-paid pays it.
      try {
        if (!vRow[4]) { xeroOnVendorBill_({ row: vTarget, vendor: vRow[0], event: vRow[1], amount: vRow[2], dueDate: vRow[3], note: vRow[5], client: vRow[6] }); xeroDrain_(); }
      } catch (eXV) { /* never break the save */ }
      return json_({ ok: true, row: vTarget });
    }
    if (body.action === "markVendorPaid") {
      if (ADMIN_EMAILS.indexOf(email) < 0) return json_({ error: "unauthorized" });
      var mRow = Number(body.row) || 0;
      if (mRow < 2) throw new Error("markVendorPaid needs a row");
      var todayV = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "yyyy-MM-dd");
      var vRowX = null;
      readVendors_().forEach(function (v) { if (v.row === mRow) vRowX = v; });
      vendorSheet_().getRange(mRow, 5).setValue(todayV);
      SpreadsheetApp.flush();
      // Xero sync (module): mirror this vendor payment. Never blocks.
      try {
        if (vRowX) {
          xeroOnVendorPaid_({ row: mRow, vendor: vRowX.vendor, event: vRowX.event, client: vRowX.client, amount: vRowX.amount, paidDate: todayV, note: vRowX.note });
          xeroDrain_();
        }
      } catch (eV) { /* Xero sync must never break mark-paid */ }
      return json_({ ok: true, paidDate: todayV });
    }
    if (body.action === "markInvoicePaid") {
      if (ADMIN_EMAILS.indexOf(email) < 0) return json_({ error: "unauthorized" });
      var iRow = Number(body.row) || 0;
      if (iRow < 2) throw new Error("markInvoicePaid needs a row");
      // Paid = Status "Paid" (Bismark, Dec 3 2026 — supersedes the
      // Dec 1 delete-the-row rule): the row stays on the tab so a
      // mistaken mark-paid can be UNDONE from the Tower / Trackers
      // page. Every list filters Status = Paid out of what's due.
      invoiceSheet_().getRange(iRow, 5).setValue("Paid");
      SpreadsheetApp.flush();
      // Undo window (Dec 18 2026): this mark-paid becomes the newest
      // undoable invoice; the oldest falls off the 2-slot list.
      try { invPaidTouch_(invoiceSheet_().getRange(iRow, 1).getValue()); } catch (eT) {}
      try {
        var iVals = invoiceSheet_().getRange(iRow, 1, 1, 6).getValues()[0];
        xeroOnClientInvoicePaid_({ invoice: String(iVals[0] || ""), client: String(iVals[1] || ""), amount: num_(iVals[3]),
          paidDate: Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "yyyy-MM-dd") });
      } catch (eI) { /* Xero sync must never break mark-paid */ }
      return json_({ ok: true, paid: true });
    }
    if (body.action === "unmarkInvoicePaid") {
      if (ADMIN_EMAILS.indexOf(email) < 0) return json_({ error: "unauthorized" });
      var uRow = Number(body.row) || 0;
      if (uRow < 2) throw new Error("unmarkInvoicePaid needs a row");
      // Undo a mark-paid: the invoice goes back to Open (due to us).
      invoiceSheet_().getRange(uRow, 5).setValue("Open");
      SpreadsheetApp.flush();
      try { invPaidForget_(invoiceSheet_().getRange(uRow, 1).getValue()); } catch (eF) {}
      try {
        var uVals = invoiceSheet_().getRange(uRow, 1, 1, 6).getValues()[0];
        xeroOnClientInvoiceUnpaid_({ invoice: String(uVals[0] || "") });
      } catch (eU) { /* Xero sync must never break an undo */ }
      return json_({ ok: true, paid: false });
    }
    if (body.action === "newClientInvoice") {
      if (ADMIN_EMAILS.indexOf(email) < 0) return json_({ error: "unauthorized" });
      return json_(newClientInvoice_(body));
    }
    if (body.action === "coordScrub") {
      if (ADMIN_EMAILS.indexOf(email) < 0) return json_({ error: "unauthorized" });
      return json_(coordScrub_(body.event, body.name, body.pobTime));
    }
      if (body.action === "markTripsNotified") {
    // Airport Pickups panel (V22): after the Tower sends a
    // greeter their pickup list, stamp col H "Notified" with who
    // it went to + when — "<Greeter> · <yyyy-MM-dd HH:mm>".
    if (ADMIN_EMAILS.indexOf(email) < 0) return json_({ error: "unauthorized" });
    var shN = coordSheet_();
    coordHeaders_(shN);
    var stampN = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "yyyy-MM-dd HH:mm");
    var rowsN = Array.isArray(body.rows) ? body.rows : [];
    var markedN = 0;
    rowsN.forEach(function (rn) {
      var n = Number(rn);
      if (!n || n < 2) return;
      var g = String(shN.getRange(n, 6).getValue() || "").trim();
      shN.getRange(n, 8).setValue((g ? g + " · " : "") + stampN);
      markedN++;
    });
    SpreadsheetApp.flush();
    return json_({ ok: true, marked: markedN });
  }
      if (body.action === "noShowTrigger") {
      // F2 Trips board (Dec 2 2026): Bismark's client-approved
      // no-show trigger. The system NEVER declares a no-show by
      // itself — this action is the only path, it sits behind the
      // admin gate above AND re-checks the admin list (the
      // markTripsNotified pattern), and noShowTrigger_ refuses
      // any trip that isn't Landed / Arrived.
      if (ADMIN_EMAILS.indexOf(email) < 0) return json_({ error: "unauthorized" });
      return json_(noShowTrigger_(body));
    }
  if (body.action === "sendPacket") {
      // Tower: Bismark sends an onboarding packet (a checklist) to one
      // staffer. The forms go out via packetMail (below) and a short
      // note via TessaMsg; this action records the packet so its
      // items can be tracked to Approved.
      var pkEmail = String(body.email || "").trim();
      var pkItems = Array.isArray(body.items) ? body.items.map(function (x) { return String(x).trim(); }).filter(Boolean) : [];
      if (!pkEmail) throw new Error("sendPacket needs an email");
      if (!pkItems.length) throw new Error("sendPacket needs at least one item");
      var pkSh = packetsSheet_();
      pkSh.appendRow([new Date(), pkEmail, String(body.last || ""), String(body.first || ""), pkItems.join(", "), "Open"]);
      SpreadsheetApp.flush();
      return json_({ ok: true, row: pkSh.getLastRow() });
    }
    if (body.action === "packetMail") {
      // Tower: the attachment email for a packet Bismark sends by
      // hand (sendPacket above records it). Unlike the automatic
      // onboarding email there is NO temp password here — the person
      // already has their login. ADMIN ONLY — sends as Bismark.
      if (ADMIN_EMAILS.indexOf(email) < 0) return json_({ error: "unauthorized", detail: "admin only" });
      var pmEmail = String(body.email || "").trim();
      var pmItems = Array.isArray(body.items) ? body.items.map(function (x) { return String(x).trim(); }).filter(Boolean) : [];
      if (!pmEmail) throw new Error("packetMail needs an email");
      if (!pmItems.length) throw new Error("packetMail needs at least one item");
      sendPacketEmail_(pmEmail, String(body.first || ""), null, pmItems);
      return json_({ ok: true });
    }
      if (body.action === "onboardStaff") {
    // Tower (v0.51.0): Bismark's ONE onboarding button for a NEW
    // person. The Tower sends only name + email; everything else
    // happens here, in one action: the Staff Logins row (appended
    // if the person isn't there yet), the portal account + temp
    // password, and ONE welcome email carrying the portal link,
    // their sign-in, and the 4 packet forms attached (the fixed
    // packet — no item picking). A person whose row is already
    // stamped Onboarded (col J) gets NO second packet: the action
    // returns "already-onboarded" and the Tower shows a neutral
    // note. A failure leaves col J blank, so the 5-minute checker
    // retries the row automatically.
    var obEmail = String(body.email || "").trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(obEmail)) return json_({ ok: false, error: "That email doesn't look right" });
    var obLast = String(body.last || "").trim(), obFirst = String(body.first || "").trim();
  var obZone = String(body.zone || "").trim();
    var ssOb = SpreadsheetApp.openById(SHEET_ID);
    var shOb = ssOb.getSheetByName("Staff Logins");
    if (!shOb) throw new Error("Staff Logins tab not found");
    if (!shOb.getRange(1, 10).getValue()) shOb.getRange(1, 10).setValue("Onboarded");
    var obVals = shOb.getDataRange().getValues();
    var obRow = 0, obStamped = false;
    for (var oi = 1; oi < obVals.length; oi++) {
      if (String(obVals[oi][0] || "").trim().toLowerCase() === obEmail.toLowerCase()) {
        obRow = oi + 1;
        obStamped = !!String(obVals[oi][9] || "").trim();
        break;
      }
    }
    if (obRow && obStamped) return json_({ ok: false, error: "already-onboarded" });
    if (!obRow) {
      // A Email | B Last | C First | D Role | E Status | F Must
      // Reset | G Temp Password | H Zone | I Phone | J Onboarded
      // | K Calendar Token | L Core — F starts "Yes"; G–L blank
      // (the routine fills G; K is minted by mycal, L is Bismark's).
      shOb.appendRow([obEmail, obLast, obFirst, "staff", "approved", "Yes", "", "", "", "", "", ""]);
      obRow = shOb.getLastRow();
      SpreadsheetApp.flush();
    }
    // V28: the Tower's onboarding form now carries the staffer's
  // work location (Zone, col H) and a Core flag (col L) from day
  // one — write them whenever the form provided them.
  if (obZone) shOb.getRange(obRow, 8).setValue(obZone);
  if (body.core === true) shOb.getRange(obRow, 12).setValue("Yes");
  else if (body.core === false) shOb.getRange(obRow, 12).setValue("");
  var obOk = onboardStaffRow_(shOb, obRow);
  // v0.52.1: a pre-existing login with a DIFFERENT password is
  // its own outcome — nothing was sent, and retrying will not
  // fix it, so the Tower must say so instead of "will retry".
  if (!obOk && ONBOARD_ROW_ERROR_ === "ACCOUNT_EXISTS_OTHER_PASSWORD") return json_({ ok: false, error: "account-exists" });
    return json_(obOk ? { ok: true } : { ok: false, error: "onboarding failed — will retry automatically" });
  }

  if (body.action === "reviewDocument") {
      // Approval-first documents: approve moves the file out of the
      // _Pending holding folder into the person's Onboarding folder
      // (TESSA FILES > Onboarding > <city> > name, V28); reject
      // DELETES the file from Drive (V28 — Bismark: a rejected
    // document was sent in error and should not stay in Drive)
    // and the staffer sees "Needs redo" in the portal.
      var dcLog = docLog_();
      var dcRow = Number(body.row);
      if (!dcRow || dcRow < 2) throw new Error("Bad document row.");
      var dcVals = dcLog.getRange(dcRow, 1, 1, 10).getValues()[0];
      if (String(dcVals[8] || "") !== "Pending") throw new Error("That document is already " + (dcVals[8] || "processed") + ".");
      var dcDecision = String(body.decision || "");
      if (dcDecision === "approve") {
        var dcFileId = String(dcVals[9] || "");
        if (!dcFileId) throw new Error("No Drive file id on that document row.");
      // V23: the Tower sends the doc type Bismark confirmed in the
      // approval queue (email-reply filings can arrive as "Other —
      // type to confirm"); write it to the log before approving.
      var dcType = String(body.docType || "");
      if (dcType && DOC_TYPES.indexOf(dcType) >= 0 && dcType !== String(dcVals[4] || "")) {
        dcLog.getRange(dcRow, 5).setValue(dcType);
      }
        DriveApp.getFileById(dcFileId).moveTo(approvedDocsFolder_(String(dcVals[2] || ""), String(dcVals[3] || ""), String(dcVals[1] || "")));
        dcLog.getRange(dcRow, 9).setValue("Approved");
        SpreadsheetApp.flush();
        return json_({ ok: true, status: "Approved" });
      }
      if (dcDecision === "reject") {
        // V28 (Bismark): a rejected document was sent in error —
      // delete the file from Drive; it does not stay in _Pending.
      var rjFileId = String(dcVals[9] || "");
      if (rjFileId) { try { DriveApp.getFileById(rjFileId).setTrashed(true); } catch (eRj) {} }
      dcLog.getRange(dcRow, 9).setValue("Rejected");
        SpreadsheetApp.flush();
        return json_({ ok: true, status: "Rejected" });
      }
      throw new Error("decision must be approve or reject");
    }
    if (body.action === "saveLayout") {
      if (ADMIN_EMAILS.indexOf(email) < 0) return json_({ error: "unauthorized" });
      var orderIn = Array.isArray(body.order) ? body.order.map(function (x) { return String(x); }).slice(0, 40) : [];
      writeSetting_("panelOrder", JSON.stringify(orderIn));
      // Panel sizes (Bismark resizes boxes himself, Dec 3 2026):
      // { panelId: { w: 1-4 columns, h: 1-3 rows } } in "panelSizes".
      if (body.sizes && typeof body.sizes === "object") {
        var sizesIn = {};
        Object.keys(body.sizes).slice(0, 40).forEach(function (k) {
          var s = body.sizes[k] || {};
          sizesIn[String(k)] = { w: Math.max(1, Math.min(4, Number(s.w) || 1)), h: Math.max(1, Math.min(6, Number(s.h) || 1)) };
        });
        writeSetting_("panelSizes", JSON.stringify(sizesIn));
      }
      // Panel positions (free-form layout, Dec 7 2026):
      // { panelId: { c: grid column, r: grid row } } in "panelPos".
      if (body.pos && typeof body.pos === "object") {
        var posIn = {};
        Object.keys(body.pos).slice(0, 40).forEach(function (k) {
          var pp = body.pos[k] || {};
          posIn[String(k)] = { c: Math.max(1, Math.min(8, Number(pp.c) || 1)), r: Math.max(1, Math.min(300, Number(pp.r) || 1)) };
        });
        writeSetting_("panelPos", JSON.stringify(posIn));
      }
      return json_({ ok: true, order: orderIn });
    }
    if (body.action === "markPaid") {
      var last = String(body.last || "").toLowerCase(), first = String(body.first || "").toLowerCase();
      if (!last || !first) throw new Error("markPaid needs last and first name");
      var tab2 = body.tab || "2026";
      var ssM = SpreadsheetApp.openById(SHEET_ID);
      var shM = ssM.getSheetByName(tab2);
      if (!shM) throw new Error("Tab not found: " + tab2);
      var today = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "yyyy-MM-dd");
      var marked = 0;
      var paidLinesX = [];
      var lastRowM = shM.getLastRow();
      if (lastRowM >= 2) {
        var rngM = shM.getRange(2, 1, lastRowM - 1, 25);
        var valsM = rngM.getValues();
        var bgsM = rngM.getBackgrounds();
        for (var rM = 0; rM < valsM.length; rM++) {
          if (String(valsM[rM][0] || "").toLowerCase() === last && String(valsM[rM][1] || "").toLowerCase() === first && String(bgsM[rM][0] || "").toLowerCase() === YELLOW) {
            shM.getRange(rM + 2, 17).setValue(today);
            shM.getRange(rM + 2, 1, 1, 18).setBackground(null);
            marked++;
            paidLinesX.push({ shiftId: String(valsM[rM][17] || ""), date: shiftDateStr_(valsM[rM][2], valsM[rM][3], valsM[rM][4]),
              event: String(valsM[rM][5] || ""), job: String(valsM[rM][8] || ""), client: String(valsM[rM][23] || ""),
              total: num_(valsM[rM][11]), expenses: num_(valsM[rM][12]) });
          }
        }
      }
      SpreadsheetApp.flush();
      bustShiftsCache_(tab2);
      // Xero sync (module): mirror this mark-paid into Xero. Never blocks.
      try {
        var recX = staffRecordByName_(body.last, body.first);
        var expByShiftX = {};
        readExpenseLog_().forEach(function (x) {
          if (String(x.status).indexOf("Approved") === 0 && x.shiftId) {
            (expByShiftX[x.shiftId] = expByShiftX[x.shiftId] || []).push(x);
          }
        });
        var linesX = [];
        paidLinesX.forEach(function (pl) {
          if (pl.total > 0) linesX.push({ shiftId: pl.shiftId, date: pl.date, event: pl.event, job: pl.job, client: pl.client, amount: pl.total, kind: "shift", receiptUrl: "" });
          var expSum = 0;
          (expByShiftX[pl.shiftId] || []).forEach(function (x) {
            expSum += x.amount;
            linesX.push({ shiftId: pl.shiftId, date: pl.date, event: pl.event, job: String(x.reason || "Expense"), client: pl.client, amount: x.amount, kind: "expense", receiptUrl: String(x.receipt || "") });
          });
          var restExp = Math.round((pl.expenses - expSum) * 100) / 100;
          if (restExp > 0) linesX.push({ shiftId: pl.shiftId, date: pl.date, event: pl.event, job: "Expenses", client: pl.client, amount: restExp, kind: "expense", receiptUrl: "" });
        });
        if (linesX.length) {
          xeroOnMarkPaid_({ email: recX ? recX.email : "", last: body.last, first: body.first, paidDate: today, lines: linesX });
          xeroDrain_();
        }
      } catch (eX) { /* Xero sync must never break mark-paid */ }
      var remaining = readShifts_(tab2).filter(function (x) { return x.owed && x.last.toLowerCase() === last && x.first.toLowerCase() === first; }).length;
      return json_({ marked: marked, paidDate: today, name: body.first + " " + body.last, remainingOwed: remaining });
    }
    if (body.action === "cancelShift") {
      // V33 (v0.62.0 — Bismark's rule): cancelling a shift in the Tower
      // erases it everywhere at once. This deletes the Master Hours
      // row; the portal, Who's Working, the calendar feeds and Who We
      // Owe all read that sheet, so the shift vanishes from every
      // panel, and the Tower notifies the staffer. ADMIN ONLY. A row
      // with a Paid date is a pay record and is refused — clear the
      // Paid date first if the row itself is the mistake.
      if (ADMIN_EMAILS.indexOf(email) < 0) return json_({ error: "unauthorized" });
      var tabX = body.tab || "2026";
      var ssX = SpreadsheetApp.openById(SHEET_ID);
      var shX = ssX.getSheetByName(tabX);
      if (!shX) throw new Error("Tab not found: " + tabX);
      var rowX = findShiftRowById_(shX, body.shiftId || "");
      if (!rowX) throw new Error("Shift not found: " + (body.shiftId || ""));
      var valsX = shX.getRange(rowX, 1, 1, 18).getValues()[0];
      if (String(valsX[16] || "").trim()) throw new Error("That shift has a Paid date — it is a pay record and cannot be cancelled.");
      var goneX = { last: String(valsX[0] || ""), first: String(valsX[1] || ""), event: String(valsX[5] || ""), job: String(valsX[8] || ""), shiftId: String(valsX[17] || "") };
      shX.deleteRow(rowX);
      SpreadsheetApp.flush();
      bustShiftsCache_(tabX);
      return json_({ ok: true, cancelled: goneX });
    }
    if (body.action === "reviewBio") {
      var rb = bioFor_(String(body.email || ""));
      if (!rb) return json_({ error: "not-found" });
      var rbStatus = String(body.decision || "") === "approve" ? "Approved" : "Rejected";
      staffBiosSheet_().getRange(rb.row, 9).setValue(rbStatus);
      staffBiosSheet_().getRange(rb.row, 10).setValue(new Date());
      SpreadsheetApp.flush();
      return json_({ ok: true, status: rbStatus });
    }
    if (body.action === "bioOnePager") return json_(bioOnePager_(String(body.email || "")));
    if (body.action !== "saveShift") return json_({ error: "unknown action" });
    return json_(saveShiftBody_(body.tab || "2026", body.shift || {}));
  } catch (err) {
    return json_({ error: String(err && err.message || err) });
  }
}

/* Offer city → time zone, mirroring OFFER_CITY_TZ in tower.js. */
var OFFER_TZ_ = { "Los Angeles": "America/Los_Angeles", "San Francisco": "America/Los_Angeles", "Puerto Rico": "America/Puerto_Rico" };

/* The saveShift engine, extracted (V28) so the offerShift action
 * writes rows through exactly the same path as the Tower form:
 * same columns, same formula copying, same color rules. Returns the
 * saved shift object (rowToShift_ shape, plus .row). */
function saveShiftBody_(tabName, s) {
    var ss = SpreadsheetApp.openById(SHEET_ID);
    var sh = ss.getSheetByName(tabName);
    if (!sh) throw new Error("Tab not found: " + tabName);

    var inputs = {
      1: s.last || "", 2: s.first || "", 3: s.month || "", 4: s.day || "", 5: s.year || "",
      6: s.event || "", 7: s.start || "", 8: s.end || "", 9: s.job || "",
      10: num_(s.hours), 11: num_(s.rate), 13: num_(s.expenses), 14: num_(s.balanceToMin),
      17: s.paidDate || "", 18: s.shiftId || "",
      19: s.tz || "", 20: s.siteAddress || "", 21: num_(s.siteLat), 22: num_(s.siteLng), 23: num_(s.siteRadius), 24: s.client || "", 25: s.report || ""
    };

    // Find existing row by Shift ID (column R).
    var lastRow = sh.getLastRow();
    var target = 0;
    if (s.shiftId && lastRow >= 2) {
      var ids = sh.getRange(2, 18, lastRow - 1, 1).getValues();
      for (var i = 0; i < ids.length; i++) {
        if (String(ids[i][0]) === String(s.shiftId)) { target = i + 2; break; }
      }
    }
    var isNew = !target;
    if (isNew) target = lastRow + 1;

    for (var col in inputs) sh.getRange(target, Number(col)).setValue(inputs[col]);

    if (isNew && target > 2) {
      // Copy L (Total) and O (Daily Total) formulas from the row above,
      // adjusting row references to the new row. P is left to the sheet.
      [12, 15].forEach(function (c) {
        var f = sh.getRange(target - 1, c).getFormula();
        if (f) sh.getRange(target, c).setFormula(f.replace(/(\$?[A-Z]{1,3})(\d+)/g, "$1" + target));
      });
    }
    // Color rules (Bismark assigns shifts on the fly and adds them
    // retroactively): a paid date clears the highlight (paid); the
    // form's "we owe them" flag paints yellow (owed); a brand-new
    // shift with neither signal is scheduled and paints green. Edits
    // with neither signal leave the existing color untouched.
    if (s.paidDate) sh.getRange(target, 1, 1, 18).setBackground(null);
    else if (s.owed === true) sh.getRange(target, 1, 1, 18).setBackground(YELLOW);
    else if (isNew) sh.getRange(target, 1, 1, 18).setBackground(GREEN);
    SpreadsheetApp.flush();

    bustShiftsCache_(tabName);
    var rowVals = sh.getRange(target, 1, 1, 25).getValues()[0];
    var rowBg = sh.getRange(target, 1).getBackground();
    var saved = rowToShift_(rowVals, rowBg);
    saved.row = target;
    return saved;
  

}

/* ---------- 1099 delivery (Dec 2 2026) ----------
 * Bismark drops each staffer's finished 1099 PDF into one Drive
 * folder — "1099 Drop — put finished 1099 PDFs here", inside
 * TESSA FILES — and this watcher files it for him. Delivery only:
 * the forms are prepared the usual way (his system/accountant);
 * nothing here files anything with the IRS.
 * A PDF whose name says 1099 and names exactly one roster member
 * (convention: "Last, First - 1099 - <year>.pdf"; the matcher also
 * accepts the name anywhere in the file name, in either order) is:
 *   1. MOVED into the staffer's approved-documents folder — the
 *      same home approved onboarding paperwork lands in
 *      (approvedDocsFolder_: TESSA FILES > Onboarding > <city> >
 *      "Last, First"). Moving it OUT of the drop folder is what
 *      makes re-runs harmless; a Staff Documents FileId check is
 *      the second lock, so a file can never be filed twice.
 *   2. LOGGED in Staff Documents with Doc Type "1099" and Status
 *      "Approved" — no approval queue: the form is Bismark's own
 *      finished work, and the staffer should just get it. The row
 *      is what the portal reads (mydocuments), so the 1099 shows
 *      in My Documents with its View/download link and in the
 *      Messages documents card.
 *   3. ANNOUNCED with one email per staffer per run, mirroring the
 *      documents-received ack in checkDocumentReplies_. (A true
 *      Firestore inbox row / push cannot be written from Apps
 *      Script — clients own the inbox writes — so the in-app
 *      surface is the portal's documents card + My Documents.)
 * Anything else — not a PDF, name doesn't say 1099, no roster
 * match, or TWO roster names in one file name (ambiguous) — is
 * LEFT in the drop folder untouched and written to the "1099 Log"
 * tab (once per file) so Bismark can rename it and let the next
 * run pick it up. His original file name is kept as-is: it comes
 * out of his tax prep and he cross-references by it. */

var DROP_1099_FOLDER_ID = "1fda5ZlSIbvhp6tplkVRX-EMo5JFtvPgd";
var DOC_TYPE_1099_ = "1099";

function drop1099LogSheet_() {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sh = ss.getSheetByName("1099 Log");
  if (!sh) {
    sh = ss.insertSheet("1099 Log");
    sh.getRange(1, 1, 1, 5).setValues([["Timestamp", "File Name", "FileId", "Outcome", "Detail"]]);
  }
  return sh;
}

function roster1099_() {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sh = ss.getSheetByName("Staff Logins");
  if (!sh) return [];
  var vals = sh.getDataRange().getValues();
  var out = [];
  for (var i = 1; i < vals.length; i++) {
    var email = String(vals[i][0] || "").trim().toLowerCase();
    var last = String(vals[i][1] || "").trim();
    var first = String(vals[i][2] || "").trim();
    if (email && last && first) out.push({ email: email, last: last, first: first });
  }
  return out;
}

function norm1099_(s) {
  return String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function match1099Staffer_(fileName, roster) {
  var squash = norm1099_(String(fileName || "").replace(/\.[^.]*$/, ""));
  var hits = [];
  for (var i = 0; i < roster.length; i++) {
    var r = roster[i];
    var lf = norm1099_(r.last + r.first), fl = norm1099_(r.first + r.last);
    if (lf.length >= 4 && (squash.indexOf(lf) >= 0 || squash.indexOf(fl) >= 0)) hits.push(r);
  }
  if (hits.length === 1) return { rec: hits[0] };
  if (hits.length > 1) return { ambiguous: hits.map(function (r) { return r.first + " " + r.last; }).join(", ") };
  return {};
}

function file1099Drop_() {
  var drop = DriveApp.getFolderById(DROP_1099_FOLDER_ID);
  var roster = roster1099_();
  var filedIds = {};
  readDocLog_().forEach(function (r) { if (r.fileId) filedIds[r.fileId] = true; });
  var logSh = drop1099LogSheet_();
  var logVals = logSh.getDataRange().getValues();
  var skipLogged = {};
  for (var li = 1; li < logVals.length; li++) {
    if (String(logVals[li][3] || "") !== "Filed" && String(logVals[li][2] || "")) skipLogged[String(logVals[li][2])] = true;
  }
  function logSkip_(file, outcome, detail) {
    if (skipLogged[file.getId()]) return;
    skipLogged[file.getId()] = true;
    logSh.appendRow([new Date(), file.getName(), file.getId(), outcome, detail]);
  }
  var notices = {};
  var filed = 0, skipped = 0;
  var files = drop.getFiles();
  while (files.hasNext()) {
    var file = files.next();
    var id = file.getId(), name = file.getName();
    if (filedIds[id]) { logSkip_(file, "Skipped", "Already filed — this Drive file is in Staff Documents"); skipped++; continue; }
    if (file.getMimeType() !== MimeType.PDF && !/\.pdf$/i.test(name)) { logSkip_(file, "Skipped", "Not a PDF"); skipped++; continue; }
    if (!/1099/.test(name)) { logSkip_(file, "Skipped", "File name does not say 1099"); skipped++; continue; }
    var m = match1099Staffer_(name, roster);
    if (!m.rec) {
      logSkip_(file, "Skipped", m.ambiguous ? ("Names more than one staffer: " + m.ambiguous) : "No roster name in the file name");
      skipped++; continue;
    }
    var rec = m.rec;
    var year = (name.match(/20\d{2}/) || [""])[0];
    file.moveTo(approvedDocsFolder_(rec.last, rec.first, rec.email));
    docLog_().appendRow([new Date(), rec.email, rec.last, rec.first, DOC_TYPE_1099_, name, file.getUrl(),
      year ? ("1099 for " + year + " — filed from the 1099 Drop folder") : "Filed from the 1099 Drop folder",
      "Approved", id]);
    logSh.appendRow([new Date(), name, id, "Filed", "To " + rec.first + " " + rec.last + (year ? " (" + year + ")" : "")]);
    filedIds[id] = true;
    if (!notices[rec.email]) notices[rec.email] = { rec: rec, years: [] };
    if (year && notices[rec.email].years.indexOf(year) < 0) notices[rec.email].years.push(year);
    filed++;
  }
  SpreadsheetApp.flush();
  Object.keys(notices).forEach(function (em) {
    var n = notices[em];
    try {
      tesMutedMail_({ to: em, subject: "Your 1099 is ready — Travel Event Staffing",
        body: "Hi " + (n.rec.first || "there") + ",\n\n" +
        "Your 1099" + (n.years.length ? " for " + n.years.join(", ") : "") + " is ready in your staff portal — open Documents (or Messages) and tap View to see or download it.\n\n" +
        "— Travel Event Staffing", name: "Travel Event Staffing" });
    } catch (e) { Logger.log("1099 notice email: " + (e && e.message || e)); }
  });
  Logger.log("file1099Drop_: filed " + filed + ", skipped " + skipped);
  return { filed: filed, skipped: skipped };
}

function run1099DropNow_() {
  try { file1099Drop_(); } catch (e) { Logger.log("file1099Drop_: " + (e && e.message || e)); }
  // V48: the onboarding backfill rides this 15-minute timer too.
  try { backfillOnboardingDocs_(); } catch (e2) { Logger.log("backfillOnboardingDocs_: " + (e2 && e2.message || e2)); }
}

function create1099Trigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === "run1099DropNow_") ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger("run1099DropNow_").timeBased().everyMinutes(15).create();
}

/* ---------- F2 Trips board + no-show close-out (Dec 2 2026) ----------
 * The Tower's Trips board (tower #p-trips) reads every Coordination
 * row through tripsBoard_ with its live status, its Flight Log
 * timeline, the landed time and the watcher's no-show-window flag.
 * The system NEVER declares a no-show by itself: the only path is
 * Bismark's trigger (noShowTrigger_, admin-only, after the client
 * approves), which stamps the row "No-show confirmed <time>" and
 * logs the pull. The Tower then tells the greeter through TessaMsg
 * (the same send the pickup lists use — Apps Script cannot write
 * the Firestore inbox, so the notify leg lives client-side, exactly
 * like sendPickupLists). The greeter's trip card grows a Driver
 * Notified button in that state; their tap (driverNotified_) stamps
 * "No-show · Driver notified <time>" and logs the close, so the
 * Flight Log tab carries the full timeline: landed / alert /
 * trigger / driver-notified. Every trip ends closed — POB or
 * no-show/driver-notified.
 * The Driver Notified TIMESTAMP lives in the Status column text
 * (the flow's state surface everywhere: "POB 5:56 PM") with the
 * Flight Log as the timestamped audit — col H stays the pickup-list
 * "Notified" stamp and is never overloaded. */

function flightLogSheet_() {
  var ss = SpreadsheetApp.openById(COORD_SHEET_ID);
  var log = ss.getSheetByName("Flight Log");
  if (!log) { log = ss.insertSheet("Flight Log"); log.appendRow(["When", "Flight", "Row", "Note", "Client message (HELD)"]); }
  return log;
}

function flightLogAppend_(flight, row, note) {
  try { flightLogSheet_().appendRow([new Date(), String(flight || ""), row, String(note || ""), ""]); }
  catch (e) { Logger.log("flightLogAppend_: " + (e && e.message || e)); }
}

function flightLogByRow_() {
  var out = {};
  var ss = SpreadsheetApp.openById(COORD_SHEET_ID);
  var log = ss.getSheetByName("Flight Log");
  if (!log) return out;
  var vals = log.getDataRange().getValues();
  var tz = Session.getScriptTimeZone();
  for (var i = 1; i < vals.length; i++) {
    var rn = Number(vals[i][2]);
    if (!rn) continue;
    var when = vals[i][0] instanceof Date ? vals[i][0] : null;
    var note = String(vals[i][3] || "");
    var e = out[rn] || (out[rn] = { landedAt: null, landedText: "", landedEpoch: 0, alerted: false, entries: [] });
    e.entries.push({ when: when ? Utilities.formatDate(when, tz, "MMM d, h:mm a") : String(vals[i][0] || ""), note: note });
    var low = note.toLowerCase();
    if (when && !e.landedAt && low.indexOf("landed") === 0) {
      e.landedAt = when;
      e.landedText = Utilities.formatDate(when, tz, "h:mm a");
      e.landedEpoch = when.getTime();
    }
    if (low.indexOf("no show window") >= 0 || low.indexOf("no-show window") >= 0 || low.indexOf("nearing no show") >= 0) e.alerted = true;
  }
  return out;
}

function tripStatusBase_(status) {
  var st = String(status || "").trim().toLowerCase();
  if (!st) return "";
  var bases = ["accepted", "declined", "arrived", "landed", "with client", "pob", "no-show", "cancelled"];
  for (var i = 0; i < bases.length; i++) if (st.indexOf(bases[i]) === 0) return bases[i];
  return "other";
}

function tripsBoard_() {
  var tz = Session.getScriptTimeZone();
  var todayStr = Utilities.formatDate(new Date(), tz, "MMM d, yyyy");
  var byRow = flightLogByRow_();
  var rows = readCoordRows_().map(function (r) {
    var tl = byRow[r.row] || { landedText: "", landedEpoch: 0, alerted: false, entries: [] };
    return { row: r.row, event: r.event, datetime: r.when, passenger: r.name,
      flight: r.flight, driver: r.driver, greeter: r.greeter, status: r.status,
      base: tripStatusBase_(r.status),
      isToday: String(r.when || "").indexOf(todayStr) === 0,
      landedText: tl.landedText, landedEpoch: tl.landedEpoch,
      noShowAlert: !!tl.alerted, timeline: tl.entries };
  });
  return { rows: rows, today: todayStr };
}

function noShowTrigger_(body) {
  var row = Number(body.row);
  if (!row || row < 2) throw new Error("Bad trip row.");
  var sh = coordSheet_();
  coordHeaders_(sh);
  var vals = sh.getRange(row, 1, 1, 7).getValues()[0];
  var cur = String(vals[6] || "").trim();
  var base = tripStatusBase_(cur);
  if (base !== "landed" && base !== "arrived")
    throw new Error("This trip isn't in a no-show state (status: " + (cur || "blank") + ").");
  var tTime = String(body.time || "").trim() ||
    Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "h:mm a");
  var written = "No-show confirmed " + tTime;
  sh.getRange(row, 7).setValue(written);
  SpreadsheetApp.flush();
  flightLogAppend_(String(vals[3] || ""), row,
    "No-show trigger pulled by Bismark (client-approved) — greeter to notify the driver");
  return { ok: true, written: written, event: String(vals[0] || ""),
    passenger: String(vals[2] || ""), flight: String(vals[3] || ""),
    driver: String(vals[4] || ""), greeter: String(vals[5] || "") };
}

function driverNotified_(body, email) {
  var isBoss = ADMIN_EMAILS.indexOf(email) >= 0;
  var rec = staffRecordFor_(email);
  if (!isBoss && (!rec || String(rec.status).toLowerCase() !== "approved"))
    return { error: "unauthorized", detail: "account not approved for trip updates" };
  var row = Number(body.row);
  if (!row || row < 2) throw new Error("Bad trip row.");
  var sh = coordSheet_();
  var vals = sh.getRange(row, 1, 1, 7).getValues()[0];
  var greeter = String(vals[5] || "");
  if (!isBoss) {
    var myName = (rec.first + " " + rec.last).trim().toLowerCase();
    if (greeter.trim().toLowerCase() !== myName) throw new Error("That pickup isn't assigned to you.");
  }
  var cur = String(vals[6] || "").trim();
  if (cur.toLowerCase().indexOf("no-show confirmed") !== 0)
    throw new Error("This trip isn't waiting on a driver notification.");
  var tTime = String(body.time || "").trim() ||
    Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "h:mm a");
  var written = "No-show · Driver notified " + tTime;
  sh.getRange(row, 7).setValue(written);
  SpreadsheetApp.flush();
  flightLogAppend_(String(vals[3] || ""), row,
    "Driver notified by " + (greeter || "the greeter") + " — trip closed (no-show)");
  return { ok: true, written: written };
}


/* ============================================================
 * BIRTHDAY TEXTS (V38, Dec 2, 2026). Wording approved verbatim
 * by Bismark on Dec 2, 2026, signed Biz & Liz. A daily 9 AM ET
 * check reads the "Staff Contacts" tab in Master Hours: anyone
 * whose Birthday (MM/DD) is today AND who has a mobile number
 * gets ONE text, queued in the "Staff Texts" outbox tab in the
 * COORDINATION spreadsheet and drained by a 1-minute sender
 * through the SAME Twilio Messaging Service as the client POB
 * texts (same campaign). Bismark's rule (Dec 2, 2026): birthday
 * texts go out as SMS texts even if the staffer has the app —
 * forever. There is deliberately no app/push branch here.
 * ============================================================ */
var BIRTHDAY_TEMPLATE_ = "Happy Birthday, {First}!\n\n🎉 🎁🎂🎊Wishing you a Happy Birthday and an even better year ahead. We're grateful to have you on the Travel Event Staffing team.\n\nBiz & Liz";

function staffTextsSheet_() {
  var ss = SpreadsheetApp.openById(COORD_SHEET_ID);
  var sh = ss.getSheetByName("Staff Texts");
  if (!sh) {
    sh = ss.insertSheet("Staff Texts");
    sh.getRange(1, 1, 1, 6).setValues([["Timestamp", "To Name", "Phone", "Kind", "Body", "Status"]]);
  }
  return sh;
}

function birthdayKey_(v) {
  if (!v) return "";
  if (v instanceof Date) return Utilities.formatDate(v, "America/New_York", "MM/dd");
  var m = String(v).trim().match(/(\d{1,2})\s*\/\s*(\d{1,2})/);
  if (!m) return "";
  return ("0" + parseInt(m[1], 10)).slice(-2) + "/" + ("0" + parseInt(m[2], 10)).slice(-2);
}

function queueBirthdayTexts_() {
  var tz = "America/New_York";
  var now = new Date();
  var todayKey = Utilities.formatDate(now, tz, "MM/dd");
  var todayStamp = Utilities.formatDate(now, tz, "yyyy-MM-dd");
  var sh = SpreadsheetApp.openById(SHEET_ID).getSheetByName("Staff Contacts");
  if (!sh) { Logger.log("queueBirthdayTexts_: no Staff Contacts tab."); return { ok: false, reason: "no tab" }; }
  var vals = sh.getDataRange().getValues();
  var out = staffTextsSheet_();
  var existing = out.getDataRange().getValues();
  var already = {};
  for (var j = 1; j < existing.length; j++) {
    if (String(existing[j][3] || "").trim() !== "Birthday") continue;
    var ts = existing[j][0];
    var tsKey = (ts instanceof Date) ? Utilities.formatDate(ts, tz, "yyyy-MM-dd") : String(ts).slice(0, 10);
    if (tsKey === todayStamp) already[String(existing[j][2] || "").trim()] = true;
  }
  var queued = 0;
  for (var i = 1; i < vals.length; i++) {
    var r = vals[i];
    var mobile = String(r[3] || "").trim();
    if (!mobile) continue;
    if (birthdayKey_(r[4]) !== todayKey) continue;
    var to = normalizePhoneE164_(mobile);
    if (!to || already[to]) continue;
    var first = String(r[1] || "").trim(), last = String(r[0] || "").trim();
    var body = BIRTHDAY_TEMPLATE_.replace("{First}", first || "there");
    out.appendRow([now, (first + " " + last).trim(), to, "Birthday", body, "Pending"]);
    already[to] = true;
    queued++;
  }
  Logger.log("queueBirthdayTexts_: queued " + queued + " birthday text(s) for " + todayKey + ".");
  return { ok: true, queued: queued };
}

function runBirthdaysNow_() { return queueBirthdayTexts_(); }

function sendQueuedStaffTexts_() {
  var token = twilioAuthToken_();
  if (!token) { Logger.log("sendQueuedStaffTexts_: TWILIO_AUTH_TOKEN is not set — nothing sent."); return { ok: false, reason: "no token" }; }
  var sid = twilioAccountSid_();
  if (!sid) { Logger.log("sendQueuedStaffTexts_: TWILIO_ACCOUNT_SID is not set — nothing sent."); return { ok: false, reason: "no account sid" }; }
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(0)) { Logger.log("sendQueuedStaffTexts_: another drain is running — skipping."); return { ok: false, reason: "locked" }; }
  try {
    var sh = staffTextsSheet_();
    var vals = sh.getDataRange().getValues();
    var sent = 0, failed = 0;
    for (var i = 1; i < vals.length; i++) {
      var r = vals[i];
      if (String(r[5] || "").trim() !== "Pending") continue;
      var to = String(r[2] || "").trim();
      var bodyText = String(r[4] || "");
      if (!to || !bodyText) continue;
      try {
        var res = UrlFetchApp.fetch("https://api.twilio.com/2010-04-01/Accounts/" + sid + "/Messages.json", {
          method: "post",
          headers: { Authorization: "Basic " + Utilities.base64Encode(sid + ":" + token) },
          payload: { MessagingServiceSid: TWILIO_MESSAGING_SERVICE_SID, To: to, Body: bodyText },
          muteHttpExceptions: true
        });
        var code = res.getResponseCode();
        if (code === 200 || code === 201) {
          sh.getRange(i + 1, 6).setValue("Sent " + Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "yyyy-MM-dd HH:mm"));
          sent++;
        } else {
          var msg = "HTTP " + code;
          try { var j = JSON.parse(res.getContentText()); if (j && j.message) msg = String(j.message); } catch (e2) {}
          sh.getRange(i + 1, 6).setValue("Failed: " + msg.substring(0, 80));
          failed++;
        }
      } catch (e3) {
        sh.getRange(i + 1, 6).setValue("Failed: " + String(e3 && e3.message || e3).substring(0, 80));
        failed++;
      }
      SpreadsheetApp.flush();
    }
    Logger.log("sendQueuedStaffTexts_: sent " + sent + ", failed " + failed + ".");
    return { ok: true, sent: sent, failed: failed };
  } finally {
    lock.releaseLock();
  }
}

/* Run ONCE from the Apps Script editor to install the birthday
 * triggers: the daily 9 AM ET check + the 1-minute Staff Texts
 * drain (safe to re-run — it replaces its own). */
function createBirthdayTriggers() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    var h = t.getHandlerFunction();
    if (h === "runBirthdaysNow_" || h === "sendQueuedStaffTexts_") ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger("runBirthdaysNow_").timeBased().atHour(9).nearMinute(0).everyDays(1).inTimezone("America/New_York").create();
  ScriptApp.newTrigger("sendQueuedStaffTexts_").timeBased().everyMinutes(1).create();
}

function tesMutedMail_(){ return null; }

/* =====================================================================
 * CLIENT INVOICE WATCHER (Dec 9 2026, Bismark's order): he builds each
 * client invoice as a Google Sheet named "INV <num> <label>" and keeps
 * it in TESSA FILES > Invoices — new ones loose in that folder, filed
 * ones in its year subfolders. This watcher (hooked into the 5-minute
 * xeroDrain_) files every NEW invoice into the Invoices Due tracker
 * (Status Open) and queues it for Xero as an ACCREC sales invoice
 * through the outbox. The "Client Invoice Log" tab is the
 * never-process-twice ledger. On the FIRST run, files already sitting
 * in the year subfolders are baselined (they predate the tracker or
 * are already tracked); loose files in the Invoices root are always
 * processed live. An invoice number already in the tracker is logged
 * and skipped — never double-added, never double-posted to Xero.
 * This watcher sends NO email.
 * ===================================================================== */
var TES_INVOICE_ROOT_ID_ = "1_pw7mvwUWjoGk7O0foHM3WO1kzYRPcje"; // TESSA FILES > Invoices

function clientInvoiceLogSheet_() {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sh = ss.getSheetByName("Client Invoice Log");
  if (!sh) {
    sh = ss.insertSheet("Client Invoice Log");
    sh.getRange(1, 1, 1, 8).setValues([["Timestamp", "FileId", "File Name", "Invoice", "Client", "Amount", "Status", "Detail"]]);
  }
  return sh;
}

function clientInvoiceNumKey_(s) { return String(s || "").replace(/[^0-9]/g, ""); }

function clientInvoiceClientName_(billToText, fileName) {
  var t = (String(billToText || "") + " " + String(fileName || "")).toLowerCase();
  if (/abercombie|abercrombie|akorn|#akb/.test(t)) return "Akorn";
  if (/b ?school/.test(t)) return "Bschool Travel";
  if (/ultimate/.test(t)) return "Ultimate Transportation";
  var m = String(billToText || "").match(/BILL TO:\s*([^\n]+)/i);
  if (m && m[1].trim()) return m[1].trim().replace(/^bill to:\s*/i, "").replace(/\s+/g, " ");
  return "";
}

/* Read the fields the watcher needs out of one of Bismark's invoice
 * sheets: the NO: number, the BILL TO block, the Event Name, and the
 * Total (falling back to Balance). Scans the first sheet's A1:J80. */
function parseClientInvoiceSheet_(fileId) {
  var out = { no: "", billTo: "", event: "", amount: 0 };
  var ss = SpreadsheetApp.openById(fileId);
  var sh = ss.getSheets()[0];
  var vals = sh.getRange(1, 1, 80, 10).getValues();
  function rightNum_(row, j) {
    for (var k = j + 1; k < row.length; k++) {
      var a = num_(String(row[k] == null ? "" : row[k]).replace(/[$,]/g, ""));
      if (a) return a;
    }
    return 0;
  }
  function rightText_(row, j) {
    for (var k = j + 1; k < row.length; k++) {
      if (String(row[k] || "").trim()) return String(row[k]).trim();
    }
    return "";
  }
  for (var i = 0; i < vals.length; i++) {
    for (var j = 0; j < vals[i].length; j++) {
      var cell = String(vals[i][j] || "").trim();
      if (!cell) continue;
      var low = cell.toLowerCase();
      if (low === "no:" || low === "no") { if (!out.no) out.no = rightText_(vals[i], j); }
      else if (low.indexOf("bill to:") >= 0 && cell.length > 8) { out.billTo = cell; }
      else if (low.indexOf("event name:") === 0) { if (!out.event) out.event = rightText_(vals[i], j); }
      else if (low === "total:" || low === "total") { var t1 = rightNum_(vals[i], j); if (t1) out.amount = t1; }
      else if (low === "balance") { if (!out.amount) { var t2 = rightNum_(vals[i], j); if (t2) out.amount = t2; } }
    }
  }
  return out;
}

function fileClientInvoices_() {
  var root = DriveApp.getFolderById(TES_INVOICE_ROOT_ID_);
  var log = clientInvoiceLogSheet_();
  var logVals = log.getDataRange().getValues();
  var logged = {};
  for (var i = 1; i < logVals.length; i++) if (logVals[i][1]) logged[String(logVals[i][1])] = true;
  var firstRun = logVals.length <= 1;
  var dueNums = {};
  readInvoicesDue_().forEach(function (r) { var k = clientInvoiceNumKey_(r.invoice); if (k) dueNums[k] = true; });
  var jobs = [];
  var subs = root.getFolders();
  while (subs.hasNext()) {
    var sub = subs.next();
    if (!/^\d{4}$/.test(sub.getName())) continue; // YEAR folders only (2026, 2025, ...) — Bismark's rule, Dec 9
    var fit = sub.getFiles();
    while (fit.hasNext()) { var f1 = fit.next(); if (/^inv/i.test(f1.getName()) && !logged[f1.getId()]) jobs.push({ file: f1, baseline: firstRun }); }
  }
  // Files sitting loose in the Invoices root are drafts Bismark has not
  // finished — NEVER filed. An invoice counts only once he moves it
  // into a year folder. (Dec 9 correction: the first version filed
  // loose files and put unfinished INV 236/237/238 in the tracker.)
  jobs.forEach(function (job) { processClientInvoiceFile_(job.file, job.baseline, log, dueNums); });
}

function processClientInvoiceFile_(file, baseline, log, dueNums) {
  var name = file.getName();
  var m = name.match(/inv\s*(\d+)/i);
  var invLabel = m ? ("INV " + m[1]) : name;
  function logRow_(client, amount, status, detail) {
    log.appendRow([new Date(), file.getId(), name, invLabel, client || "", amount || "", status, detail || ""]);
    SpreadsheetApp.flush();
  }
  if (baseline) { logRow_("", "", "Baseline", "already in the folder when the watcher started — not auto-filed"); return; }
  if (file.getMimeType() !== MimeType.GOOGLE_SHEETS) { logRow_("", "", "Needs review", "not a Google Sheet — file it by hand"); return; }
  var parsed = {};
  try { parsed = parseClientInvoiceSheet_(file.getId()); }
  catch (e) { logRow_("", "", "Needs review", "could not open the sheet: " + String(e && e.message || e).slice(0, 120)); return; }
  var client = clientInvoiceClientName_(parsed.billTo, name);
  if (!parsed.amount) { logRow_(client, "", "Needs review", "no Total found in the sheet — add it to the tracker by hand"); return; }
  var key = clientInvoiceNumKey_(invLabel);
  if (dueNums[key]) { logRow_(client, parsed.amount, "Already tracked", "invoice number already in Invoices Due — not added again, not sent to Xero"); return; }
  var sent = Utilities.formatDate(file.getDateCreated(), Session.getScriptTimeZone(), "yyyy-MM-dd");
  var note = parsed.event || name.replace(/inv\s*\d+/i, "").replace(/#\S+/g, "").trim();
  var detail = "";
  if (parsed.no && clientInvoiceNumKey_(parsed.no) !== key) detail = "heads up: the sheet's own NO: reads " + parsed.no + " — filed under the file name " + invLabel;
  invoiceSheet_().appendRow([invLabel, client, sent, parsed.amount, "Open", note]);
  SpreadsheetApp.flush();
  dueNums[key] = true;
  var queuedRow = null;
  try {
    queuedRow = xeroOnClientInvoice_({ invoice: invLabel, client: client, event: parsed.event || note, amount: parsed.amount, date: sent, fileId: file.getId() });
  } catch (eX) { /* the Xero queue must never break filing */ }
  // Log honestly: "queued" only when a PENDING outbox row exists.
  var queueNote = (queuedRow && queuedRow.status === "PENDING")
    ? "added to Invoices Due + queued for Xero"
    : "added to Invoices Due — Xero queue skipped (already recorded or Xero unavailable); check the Xero Outbox tab";
  logRow_(client, parsed.amount, "Filed", detail ? (detail + " · " + queueNote) : queueNote);
}

/* ===== New client invoice draft (Dec 10 2026, Bismark) ============
 * The Tower button copies one of Bismark's own template masters
 * (TESSA FILES > Invoices > Templates — a folder the watcher never
 * scans, since it only reads year-named folders), stamps the next
 * INV number, prefills client/event/conf, and drops the draft LOOSE
 * in the Invoices root. Loose = unfinished: Bismark edits it in
 * Sheets and moves it into the year folder himself, and only then
 * does the watcher file tracker + Xero. This action creates NO
 * tracker row, NO Xero record, and sends NO email. */
var TES_INVOICE_TEMPLATES_ID_ = "1fK72_R3EHjEMHHw5NGhqHwbE_mubafjk"; // Invoices > Templates
var TES_INVOICE_TEMPLATE_FLAT_ = "TEMPLATE — 8hr Flat (Bschool)";
var TES_INVOICE_TEMPLATE_HOURLY_ = "TEMPLATE — Hourly";

/* Per-client billing minimums (Bismark, Dec 10 2026): Akorn/A&K
 * 4-hr min, Bschool 8-hr flat, Ultimate (Rudy) 5-hr min, Big Wave
 * 5-hr min, everyone else 4-hr min unless pre-agreed. The minimum
 * picks the template master: Bschool's 8hr-flat table, or the
 * hourly table whose rate column is headed by the minimum. */
function clientInvoiceRule_(client) {
  var t = String(client || "").toLowerCase();
  if (/b ?school/.test(t)) return { minimum: "8-hr flat", template: TES_INVOICE_TEMPLATE_FLAT_, minHours: 8 };
  if (/ultimate|rudy/.test(t)) return { minimum: "5-hr min", template: TES_INVOICE_TEMPLATE_HOURLY_, minHours: 5 };
  if (/big ?wave/.test(t)) return { minimum: "5-hr min", template: TES_INVOICE_TEMPLATE_HOURLY_, minHours: 5 };
  return { minimum: "4-hr min", template: TES_INVOICE_TEMPLATE_HOURLY_, minHours: 4 };
}

/* Next client INV number: the highest number already used ANYWHERE
 * — Drive file names in the Invoices root (drafts) and year folders
 * (filed), the Invoices Due tracker, and the Client Invoice Log —
 * plus one, never below 239 (INV 238 was the last generated).
 * Numbers are never reused. Caller holds the script lock. */
function nextClientInvoiceNumber_() {
  var max = 238;
  function consider_(s) {
    var m = String(s || "").match(/inv\s*0*(\d+)/i);
    if (m) { var n = parseInt(m[1], 10); if (n > max) max = n; }
  }
  var root = DriveApp.getFolderById(TES_INVOICE_ROOT_ID_);
  var fit = root.getFiles();
  while (fit.hasNext()) consider_(fit.next().getName());
  var subs = root.getFolders();
  while (subs.hasNext()) {
    var sub = subs.next();
    if (!/^\d{4}$/.test(sub.getName())) continue;
    var sit = sub.getFiles();
    while (sit.hasNext()) consider_(sit.next().getName());
  }
  readInvoicesDue_().forEach(function (r) { consider_(r.invoice); });
  var logVals = clientInvoiceLogSheet_().getDataRange().getValues();
  for (var i = 1; i < logVals.length; i++) { consider_(logVals[i][3]); consider_(logVals[i][2]); }
  return max + 1;
}

function newClientInvoice_(body) {
  var client = String(body.client || "").trim();
  var eventName = String(body.eventName || "").trim();
  var eventDates = String(body.eventDates || "").trim();
  var conf = String(body.conf || "").trim();
  if (!client) throw new Error("Pick the client first.");
  if (!eventName) throw new Error("Give the event a name first.");
  var rule = clientInvoiceRule_(client);
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  var copy = null;
  try {
    var num = nextClientInvoiceNumber_();
    var label = "INV " + num;
    var tplFolder = DriveApp.getFolderById(TES_INVOICE_TEMPLATES_ID_);
    var tit = tplFolder.getFilesByName(rule.template);
    if (!tit.hasNext()) throw new Error("Template master not found: " + rule.template);
    var fileName = label + " " + client + " " + eventName;
    copy = tit.next().makeCopy(fileName, DriveApp.getFolderById(TES_INVOICE_ROOT_ID_));
    var sh = SpreadsheetApp.openById(copy.getId()).getSheets()[0];
    var vals = sh.getRange(1, 1, 40, 9).getValues();
    var headerRow = 0, totalRow = 0;
    for (var i = 0; i < vals.length; i++) {
      for (var j = 0; j < vals[i].length; j++) {
        var cell = String(vals[i][j] || "");
        var low = cell.trim().toLowerCase();
        if (!cell.trim()) continue;
        if (low === "no:" || low === "no") sh.getRange(i + 1, j + 2).setValue(label);
        else if (cell.indexOf("Billing Information") >= 0)
          sh.getRange(i + 1, j + 1).setValue(cell.replace(/\b32807\b/g, "32825"));
        else if (cell.indexOf("BILL TO:") >= 0) {
          var block = cell.replace(/(BILL TO:\s*)[^\n]*/i, "$1" + client);
          if (conf) block = block.replace(/(Conf #\s*)[^\n]*/i, "$1" + conf);
          sh.getRange(i + 1, j + 1).setValue(block);
        }
        else if (low.indexOf("event name:") === 0) sh.getRange(i + 1, j + 2).setValue(eventName);
        else if (low.indexOf("event dates:") === 0) sh.getRange(i + 1, j + 2).setValue(eventDates);
        if (j === 0 && low === "date" && String(vals[i][8] || "").trim().toLowerCase() === "total") headerRow = i + 1;
        if (j === 6 && (low === "total:" || low === "total")) totalRow = i + 1;
      }
    }
    if (headerRow && totalRow && totalRow > headerRow + 1) {
      // Clear any residual line data (masters ship clean; this keeps
      // a hand-edited master from leaking old lines into a draft).
      // Column I formulas stay — they blank themselves on empty rows.
      var blank = [];
      for (var r = headerRow + 1; r < totalRow; r++) blank.push(["", "", "", "", "", "", "", ""]);
      sh.getRange(headerRow + 1, 1, blank.length, 8).setValues(blank);
      sh.getRange(totalRow + 1, 8).setValue(""); // Paid / Taxes starts empty
      if (rule.template === TES_INVOICE_TEMPLATE_HOURLY_)
        sh.getRange(headerRow, 6).setValue(rule.minHours + " Hour Rate");
    }
    SpreadsheetApp.flush();
    return { ok: true, number: label, fileName: fileName, url: copy.getUrl(), minimum: rule.minimum };
  } catch (e) {
    // A failed stamp must not burn the number: trash the half-made
    // draft so the next attempt mints the same number again.
    if (copy) { try { copy.setTrashed(true); } catch (eT) {} }
    throw e;
  } finally {
    lock.releaseLock();
  }
}

/* ===== Staff Bio Cards (Dec 10 2026, Bismark) ======================
 * Staff build their own profile in the portal: headshot + up to 4
 * event photos, a bio (typed, or drafted for them from a few
 * pointers), specialties, languages, years. APPROVAL-FIRST, like
 * everything else: saving puts the card in Pending; only Bismark's
 * Approve in the Tower makes it client-sendable, and ANY edit after
 * approval drops it back to Pending. The client one-pager is a PDF
 * Bismark sends himself — nothing is emailed from here (TEST MODE).
 * Photos live unshared in TESSA FILES > Staff Photos > <name> and
 * are served through this endpoint only (owner or boss), the same
 * pattern as mydocfile. The bio drafter is a template composer in
 * this file — no external AI service, no new cost. */
var BIO_MAX_EVENT_PHOTOS_ = 4;
var BIO_PHOTO_MAX_BYTES_ = 8 * 1024 * 1024;
var BIO_PHOTO_TYPES_ = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif", "image/heic": "heic", "image/heif": "heif" };

function staffBiosSheet_() {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sh = ss.getSheetByName("Staff Bios");
  if (!sh) {
    sh = ss.insertSheet("Staff Bios");
    sh.getRange(1, 1, 1, 10).setValues([["Email", "Name", "Headshot file ID", "Event photo file IDs", "Bio", "Specialties", "Languages", "Years", "Status", "Updated"]]);
  }
  return sh;
}

function readBios_() {
  var vals = staffBiosSheet_().getDataRange().getValues();
  var out = [];
  for (var i = 1; i < vals.length; i++) {
    if (!vals[i][0]) continue;
    out.push({
      row: i + 1, email: String(vals[i][0] || "").toLowerCase(), name: String(vals[i][1] || ""),
      headshotId: String(vals[i][2] || ""),
      eventIds: String(vals[i][3] || "").split(",").map(function (s) { return s.trim(); }).filter(function (s) { return !!s; }),
      bio: String(vals[i][4] || ""), specialties: String(vals[i][5] || ""),
      languages: String(vals[i][6] || ""), years: String(vals[i][7] || ""),
      status: String(vals[i][8] || "Draft"),
      updated: vals[i][9] instanceof Date ? Utilities.formatDate(vals[i][9], sheetTz_(), "yyyy-MM-dd") : String(vals[i][9] || "")
    });
  }
  return out;
}

function bioFor_(email) {
  var e = String(email || "").toLowerCase(), found = null;
  readBios_().forEach(function (b) { if (b.email === e) found = b; });
  return found;
}

function bioFolder_(name) {
  function child_(parent, n) {
    var it = parent.getFoldersByName(n);
    return it.hasNext() ? it.next() : parent.createFolder(n);
  }
  var root = null;
  try { root = DriveApp.getFolderById("19pkxz8Cev32NQFRi_0B8A91eEJNzj_Wp"); } catch (e) { root = null; }
  if (!root) {
    var rootIt = DriveApp.getFoldersByName("TESSA FILES");
    root = rootIt.hasNext() ? rootIt.next() : DriveApp.createFolder("TESSA FILES");
  }
  return child_(child_(root, "Staff Photos"), String(name || "Staff").replace(/[\\/:*?"<>|]/g, "").trim() || "Staff");
}

function bioSavePhoto_(folder, file, label) {
  var mime = String((file && file.fileMime) || "").toLowerCase();
  var ext = BIO_PHOTO_TYPES_[mime];
  if (!ext) {
    var fn = String((file && file.fileName) || ""), dot = fn.lastIndexOf(".");
    var e2 = dot > 0 ? fn.slice(dot + 1).toLowerCase() : "";
    if (["jpg", "jpeg", "png", "webp", "gif", "heic", "heif"].indexOf(e2) >= 0) { ext = e2 === "jpeg" ? "jpg" : e2; mime = "image/" + (ext === "jpg" ? "jpeg" : ext); }
  }
  if (!ext) throw new Error("Photos must be JPG, PNG, WebP, GIF or HEIC images.");
  var bytes = Utilities.base64Decode(String(file.fileData || ""));
  if (!bytes.length) throw new Error("That photo came through empty — nothing was saved.");
  if (bytes.length > BIO_PHOTO_MAX_BYTES_) throw new Error("That photo is over 8 MB — pick a smaller one.");
  var blob = Utilities.newBlob(bytes, mime, label + "." + ext);
  return folder.createFile(blob).getId();
}

function bioTrash_(fileId) {
  if (!fileId) return;
  try { DriveApp.getFileById(fileId).setTrashed(true); } catch (e) { /* already gone */ }
}

/* Staffer saves their OWN profile. Name/email come from the Staff
 * Logins record, never from the request body. Every save lands in
 * Pending — approval never survives an edit. */
function saveBio_(email, body) {
  var rec = staffRecordFor_(email);
  if (!rec || String(rec.status).toLowerCase() !== "approved") return { error: "unauthorized", detail: "account not approved" };
  var name = (rec.first + " " + rec.last).trim();
  var existing = bioFor_(email);
  var folder = bioFolder_(name);
  var headshotId = existing ? existing.headshotId : "";
  if (body.removeHeadshot && headshotId) { bioTrash_(headshotId); headshotId = ""; }
  if (body.headshot && body.headshot.fileData) {
    var newHead = bioSavePhoto_(folder, body.headshot, name.replace(/\s+/g, "-") + "_headshot");
    if (headshotId && headshotId !== newHead) bioTrash_(headshotId);
    headshotId = newHead;
  }
  var keep = Array.isArray(body.keepEventIds) ? body.keepEventIds.map(String) : (existing ? existing.eventIds.slice() : []);
  var oldIds = existing ? existing.eventIds : [];
  keep = keep.filter(function (id) { return oldIds.indexOf(id) >= 0; });
  var incoming = Array.isArray(body.newEventPhotos) ? body.newEventPhotos.filter(function (f) { return f && f.fileData; }) : [];
  if (keep.length + incoming.length > BIO_MAX_EVENT_PHOTOS_) {
    throw new Error("Up to " + BIO_MAX_EVENT_PHOTOS_ + " event photos — remove one first. Nothing was saved.");
  }
  oldIds.forEach(function (id) { if (keep.indexOf(id) < 0) bioTrash_(id); });
  var eventIds = keep.slice();
  incoming.forEach(function (f, i) {
    eventIds.push(bioSavePhoto_(folder, f, name.replace(/\s+/g, "-") + "_event-" + (eventIds.length + 1)));
  });
  var rowVals = [email, name, headshotId, eventIds.join(","),
    String(body.bio || "").slice(0, 2000).trim(),
    String(body.specialties || "").slice(0, 300).trim(),
    String(body.languages || "").slice(0, 300).trim(),
    String(body.years || "").slice(0, 40).trim(),
    "Pending", new Date()];
  var sh = staffBiosSheet_();
  if (existing) sh.getRange(existing.row, 1, 1, 10).setValues([rowVals]);
  else sh.appendRow(rowVals);
  SpreadsheetApp.flush();
  return { ok: true, status: "Pending", headshotId: headshotId, eventIds: eventIds };
}

/* Bio drafter: a template composer, not an external AI service —
 * varied sentence structures chosen by a hash of the pointers, so
 * two staff with similar pointers still read differently. The
 * staffer edits the draft before saving; nothing is auto-saved. */
function bioDraft_(email, body) {
  var rec = staffRecordFor_(email);
  if (!rec || String(rec.status).toLowerCase() !== "approved") return { error: "unauthorized", detail: "account not approved" };
  var first = rec.first || "Our teammate";
  var years = String(body.years || "").trim();
  var spec = String(body.specialties || "").trim().replace(/\.$/, "");
  var langs = String(body.languages || "").trim().replace(/\.$/, "");
  var cities = String(body.cities || "").trim().replace(/\.$/, "");
  var fun = String(body.funFact || "").trim().replace(/\.$/, "");
  var seedStr = (email + years + spec + langs + cities + fun).toLowerCase();
  var h = 0;
  for (var i = 0; i < seedStr.length; i++) h = ((h << 5) - h + seedStr.charCodeAt(i)) | 0;
  function pick(arr) { return arr[Math.abs(h + arr.length * 7) % arr.length]; }
  var yrsNum = parseInt(years, 10);
  var yrsPhrase = years ? (isNaN(yrsNum) ? years : (yrsNum + (yrsNum === 1 ? " year" : " years"))) : "";
  var openers = [
    first + " brings" + (yrsPhrase ? " " + yrsPhrase + " of" : "") + " hands-on event experience to every assignment" + (cities ? ", with programs delivered across " + cities : "") + ".",
    "With" + (yrsPhrase ? " " + yrsPhrase + " in the field" : " a calm, can-do approach") + ", " + first + " is the kind of teammate clients ask for by name" + (cities ? " — from " + cities + " and beyond" : "") + ".",
    first + " is a Travel Event Staffing professional" + (yrsPhrase ? " with " + yrsPhrase + " of experience" : "") + (cities ? ", at home on programs in " + cities : "") + "."
  ];
  var middles = [];
  if (spec) middles.push(pick([
    "Specialties include " + spec + " — handled with the polish and pace live events demand.",
    "Known for " + spec + ", " + first + " keeps guests informed, on schedule, and smiling.",
    "From " + spec + ", every detail is covered before guests ever have to ask."
  ]));
  if (langs) middles.push(pick([
    first + " works comfortably in " + langs + ", so international guests always have a friendly point of contact.",
    "Fluent in " + langs + ", " + first + " makes every guest feel looked after in their own language."
  ]));
  var closers = [
    "Reliable, warm, and unflappable when plans change, " + first + " is ready to make your next program seamless.",
    "Clients count on " + first + " for a steady hand and a genuine welcome — exactly what we promise on every event.",
    "Put " + first + " on your program and consider your guests in expert hands."
  ];
  var parts = [pick(openers)].concat(middles);
  if (fun) parts.push("A little more about " + first + ": " + fun.charAt(0).toLowerCase() + fun.slice(1) + ".");
  parts.push(pick(closers));
  return { ok: true, bio: parts.join(" ") };
}

function bioPhotoData_(email, fileId) {
  var id = String(fileId || "");
  if (!id) return { error: "no-file" };
  var owner = null;
  readBios_().forEach(function (b) {
    if (b.headshotId === id || b.eventIds.indexOf(id) >= 0) owner = b;
  });
  if (!owner) return { error: "not-found" };
  if (!isAdmin_(email) && owner.email !== email) return { error: "not-yours" };
  var file = DriveApp.getFileById(id);
  var blob = file.getBlob();
  if (blob.getBytes().length > 15000000) return { error: "too-large" };
  return { ok: true, fileName: file.getName(), mime: blob.getContentType() || "image/jpeg",
    data: Utilities.base64Encode(blob.getBytes()) };
}

function bioEsc_(s) {
  return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/* Client one-pager: black page, photo top-center, metallic gold
 * name, white title/bio, new TES logo bottom-right (Bismark
 * Dec 11, 2026, matching his Danielle Bio reference). APPROVED
 * cards only. Filed in the staffer's Staff Photos folder;
 * Bismark sends it himself. */
function bioOnePager_(targetEmail) {
  var b = bioFor_(targetEmail);
  if (!b) return { error: "not-found", detail: "No bio card for that staffer yet." };
  if (b.status !== "Approved") return { error: "not-approved", detail: "This card is " + b.status + " — approve it before it goes to a client." };
  var fileName = b.name.replace(/\s+/g, "-") + "_Bio-Card.pdf";
  var pdfBlob = Utilities.newBlob(bioOnePagerHtml_(b), MimeType.HTML, fileName).getAs(MimeType.PDF);
  var file = bioFolder_(b.name).createFile(pdfBlob.setName(fileName));
  return { ok: true, url: file.getUrl(), fileName: fileName };
}

/* Staff name in true metallic gold gradient: inline SVG text
 * with a vertical linearGradient (near-white gold crown, bright
 * mid gold, deep gold waist, sharp bright shine band, deep gold
 * base — the Danielle reference grade, brightened Dec 11, 2026
 * after Bismark called the first grade "a lil dull"). Width
 * estimated from name length so long names fit. */
function bioNameSvg_(name) {
  var n = String(name || "");
  var w = Math.max(320, Math.ceil(n.length * 21.5) + 24);
  return "<div style=\"text-align:center;margin:24px 0 6px\">" +
    "<svg width=\"" + w + "\" height=\"48\" viewBox=\"0 0 " + w + " 48\" xmlns=\"http://www.w3.org/2000/svg\">" +
    "<defs><linearGradient id=\"tesGold\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\">" +
    "<stop offset=\"0\" stop-color=\"#fff8d6\"/>" +
    "<stop offset=\"0.18\" stop-color=\"#ffe98a\"/>" +
    "<stop offset=\"0.38\" stop-color=\"#f5c542\"/>" +
    "<stop offset=\"0.52\" stop-color=\"#8a5a12\"/>" +
    "<stop offset=\"0.58\" stop-color=\"#fff3c4\"/>" +
    "<stop offset=\"0.68\" stop-color=\"#e6b93d\"/>" +
    "<stop offset=\"1\" stop-color=\"#6e450a\"/>" +
    "</linearGradient></defs>" +
    "<text x=\"" + (w / 2) + "\" y=\"37\" text-anchor=\"middle\" " +
    "font-family=\"Helvetica,Arial,sans-serif\" font-size=\"34\" font-weight=\"bold\" " +
    "letter-spacing=\"1\" fill=\"url(#tesGold)\">" + bioEsc_(n) + "</text>" +
    "</svg></div>";
}

function bioOnePagerHtml_(b) {
  function imgTag_(fileId, style) {
    if (!fileId) return "";
    try {
      var blob = DriveApp.getFileById(fileId).getBlob();
      return "<img style=\"" + style + "\" src=\"data:" + (blob.getContentType() || "image/jpeg") + ";base64," + Utilities.base64Encode(blob.getBytes()) + "\">";
    } catch (e) { return ""; }
  }
  var meta = [];
  if (b.languages) meta.push("<b>Languages:</b> " + bioEsc_(b.languages));
  if (b.years) meta.push("<b>Experience:</b> " + bioEsc_(b.years) + (/^\d+$/.test(b.years.trim()) ? " years" : ""));
  var title = b.specialties ? bioEsc_(b.specialties) : "";
  var eventImgs = (b.eventIds || []).map(function (id) {
    return imgTag_(id, "width:23%;height:100px;object-fit:cover;border-radius:8px;margin:0 1%");
  }).join("");
  // Apps Script HTML->PDF drops body background and CSS
  // gradient-clip text (proven Dec 11, 2026): black comes from a
  // full-page image layer; the name is inline SVG text filled
  // with a metallic gold linearGradient (Bismark Dec 11: solid
  // gold was "acceptable but not the same gold gradient").
  return "<html><head><meta charset=\"utf-8\"><style>" +
    "body{font-family:Helvetica,Arial,sans-serif;margin:0;padding:0}" +
    ".bg{position:absolute;top:0;left:0;width:100%;height:100%}" +
    ".page{position:relative;padding:44px 52px 36px}" +
    ".photo{text-align:center}.photo img{width:230px;height:276px;object-fit:cover;border-radius:12px;border:2px solid #c9a227}" +
    "h1{text-align:center;font-size:34px;margin:24px 0 6px;letter-spacing:1px;color:#e6c65c}" +
    ".title{text-align:center;color:#ffffff;font-size:16px;font-weight:bold;margin:0 0 18px}" +
    ".rule{width:120px;height:2px;background:#c9a227;margin:0 auto 20px}" +
    ".bio{font-size:15px;line-height:1.75;text-align:center;color:#f2f2f2}" +
    ".meta{text-align:center;color:#d8d8d8;font-size:13px;line-height:1.8;margin-top:18px}" +
    ".events{text-align:center;margin-top:22px}" +
    ".logo{position:fixed;right:40px;bottom:36px}.logo img{width:64px;height:64px}" +
    "</style></head><body>" +
    imgTag_("15TyTQ7WQPfhNnRt34NS0Lti7Efw-qiKf", "position:absolute;top:0;left:0;width:100%;height:100%") +
    "<div class=\"page\">" +
    "<div class=\"photo\">" + imgTag_(b.headshotId, "") + "</div>" +
    bioNameSvg_(b.name) +
    (title ? "<div class=\"title\">" + title + "</div>" : "") +
    "<div class=\"rule\"></div>" +
    "<div class=\"bio\">" + bioEsc_(b.bio) + "</div>" +
    (meta.length ? "<div class=\"meta\">" + meta.join(" &nbsp;·&nbsp; ") + "</div>" : "") +
    (eventImgs ? "<div class=\"events\">" + eventImgs + "</div>" : "") +
    "<div class=\"logo\">" + tesLogoImgTag_("") + "</div>" +
    "</div></body></html>";
}

/* TES logo (Dec 11, 2026, Bismark: "the logo I want on the new
 * invoices and everything for INV 239 and up"). Brand asset in
 * TESSA FILES: "TES Logo (2027).png" (full) + small 256px copy for
 * PDF embeds. Returns "" if the file can't be read so a PDF never
 * fails over the logo. */
var TES_LOGO_FILE_ID = "1SDp7i4lvFv3Wu5P7eD37FbsH9MnVEKJM";
var TES_LOGO_SMALL_ID = "1_62gmeS5z1rIBu7o44YEZNz9ztUWbloq";
function tesLogoImgTag_(style) {
  try {
    var blob = DriveApp.getFileById(TES_LOGO_SMALL_ID).getBlob();
    return "<img style=\"" + style + "\" src=\"data:image/png;base64,"
      + Utilities.base64Encode(blob.getBytes()) + "\">";
  } catch (e) { return ""; }
}
