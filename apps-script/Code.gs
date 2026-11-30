/**
 * Command Tower — sync endpoint (Google Apps Script web app)
 *
 * Master Hours For Staff stays the source of truth. This endpoint is the
 * only bridge between the Tower web page and the sheet:
 *   GET  ?action=shifts&tab=2026&token=<Firebase ID token>  -> [shift, ...]
 *   GET  ?action=rates&token=<Firebase ID token>           -> [staff, ...]
 *   POST {action:"saveShift", token, tab, shift}           -> saved row, read back
 *   POST {action:"markPaid", token, tab, last, first}      -> {marked, paidDate}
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
var VERIFY_DEBUG = "";
var YELLOW = "#fff2cc";
var MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function verify_(token) {
  VERIFY_DEBUG = "";
  if (!token) { VERIFY_DEBUG = "no token sent"; return null; }
  // Verify via Firebase Auth's accounts:lookup (POST, JSON body). Two earlier
  // attempts failed in production 2026-11-29: GET tokeninfo put the long ID
  // token in the URL ("Limit Exceeded: URLFetch URL Length"), and POST
  // tokeninfo rejected the token ("unauthorized"). accounts:lookup validates
  // the token for THIS project (the API key is project-scoped) and returns
  // the signed-in user's email; the ADMIN_EMAILS check below is the lock.
  var res = UrlFetchApp.fetch("https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=" + FIREBASE_API_KEY, {
    method: "post", contentType: "application/json",
    payload: JSON.stringify({ idToken: token }), muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) { VERIFY_DEBUG = "lookup HTTP " + res.getResponseCode() + ": " + res.getContentText().slice(0, 180); return null; }
  var users = JSON.parse(res.getContentText()).users || [];
  if (!users.length) { VERIFY_DEBUG = "lookup returned no user"; return null; }
  var email = String(users[0].email || "").toLowerCase();
  if (!email) { VERIFY_DEBUG = "token has no email"; return null; }
  return email;
}

function isAdmin_(email) {
  // Bismark is always admin. Anyone else is admin only if he designated
  // them Role=admin AND Status=approved in the Staff Logins tab.
  if (ADMIN_EMAILS.indexOf(email) >= 0) return true;
  var rec = staffRecordFor_(email);
  return !!(rec && String(rec.role).toLowerCase() === "admin" && String(rec.status).toLowerCase() === "approved");
}

function fmtTime_(v) {
  if (Object.prototype.toString.call(v) === "[object Date]" && !isNaN(v)) {
    return Utilities.formatDate(v, Session.getScriptTimeZone(), "h:mm a");
  }
  return String(v == null ? "" : v);
}
function fmtDate_(v) {
  if (Object.prototype.toString.call(v) === "[object Date]" && !isNaN(v)) {
    return Utilities.formatDate(v, Session.getScriptTimeZone(), "yyyy-MM-dd");
  }
  return String(v == null ? "" : v);
}
function monthName_(v) {
  if (Object.prototype.toString.call(v) === "[object Date]" && !isNaN(v)) return MONTHS[v.getMonth()];
  var s = String(v == null ? "" : v).trim();
  var n = parseInt(s, 10);
  if (!isNaN(n) && String(n) === s && n >= 1 && n <= 12) return MONTHS[n - 1];
  return s;
}
function num_(v) { var n = Number(v); return isNaN(n) ? 0 : n; }

function rowToShift_(row, bg) {
  return {
    last: String(row[0] || ""), first: String(row[1] || ""),
    month: monthName_(row[2]), day: num_(row[3]), year: num_(row[4]),
    event: String(row[5] || ""), start: fmtTime_(row[6]), end: fmtTime_(row[7]),
    job: String(row[8] || ""), hours: num_(row[9]), rate: num_(row[10]),
    total: num_(row[11]), expenses: num_(row[12]), balanceToMin: num_(row[13]),
    dailyTotal: num_(row[14]), paidDate: fmtDate_(row[16]),
    shiftId: String(row[17] || ""), owed: String(bg || "").toLowerCase() === YELLOW,
    city: ""
  };
}

function readShifts_(tabName) {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sh = ss.getSheetByName(tabName);
  if (!sh) throw new Error("Tab not found: " + tabName);
  var lastRow = sh.getLastRow();
  if (lastRow < 2) return [];
  var range = sh.getRange(2, 1, lastRow - 1, 18);
  var values = range.getValues();
  var bgs = range.getBackgrounds();
  var out = [];
  for (var i = 0; i < values.length; i++) {
    var r = values[i];
    if (!r[0] && !r[1] && !r[5]) continue; // skip blank rows
    out.push(rowToShift_(r, bgs[i][0]));
  }
  return out;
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
    if (String(vals[i][0] || "").toLowerCase() === email) {
      return { last: String(vals[i][1] || ""), first: String(vals[i][2] || ""), role: String(vals[i][3] || "staff"), status: String(vals[i][4] || "") };
    }
  }
  return null;
}

function doGet(e) {
  try {
    var p = (e && e.parameter) || {};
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
      var mine = readShifts_(p.tab || "2026").filter(function (s) {
        return s.last.toLowerCase() === rec.last.toLowerCase() && s.first.toLowerCase() === rec.first.toLowerCase();
      });
      return json_({ approved: true, linked: true, name: rec.first + " " + rec.last, shifts: mine });
    }
    if (!isAdmin_(email)) return json_({ error: "unauthorized", detail: "not an admin account" });
    if (p.action === "shifts") return json_(readShifts_(p.tab || "2026"));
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

function doPost(e) {
  try {
    var body = JSON.parse(e.postData.contents);
    var email = verify_(body.token);
    if (!email) return json_({ error: "unauthorized", detail: VERIFY_DEBUG });
    if (!isAdmin_(email)) return json_({ error: "unauthorized", detail: "not an admin account" });
    if (body.action === "markPaid") {
      var last = String(body.last || "").toLowerCase(), first = String(body.first || "").toLowerCase();
      if (!last || !first) throw new Error("markPaid needs last and first name");
      var tab2 = body.tab || "2026";
      var ssM = SpreadsheetApp.openById(SHEET_ID);
      var shM = ssM.getSheetByName(tab2);
      if (!shM) throw new Error("Tab not found: " + tab2);
      var today = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "yyyy-MM-dd");
      var marked = 0;
      var lastRowM = shM.getLastRow();
      if (lastRowM >= 2) {
        var rngM = shM.getRange(2, 1, lastRowM - 1, 18);
        var valsM = rngM.getValues();
        var bgsM = rngM.getBackgrounds();
        for (var rM = 0; rM < valsM.length; rM++) {
          if (String(valsM[rM][0] || "").toLowerCase() === last && String(valsM[rM][1] || "").toLowerCase() === first && String(bgsM[rM][0] || "").toLowerCase() === YELLOW) {
            shM.getRange(rM + 2, 17).setValue(today);
            shM.getRange(rM + 2, 1, 1, 18).setBackground(null);
            marked++;
          }
        }
      }
      SpreadsheetApp.flush();
      var remaining = readShifts_(tab2).filter(function (x) { return x.owed && x.last.toLowerCase() === last && x.first.toLowerCase() === first; }).length;
      return json_({ marked: marked, paidDate: today, name: body.first + " " + body.last, remainingOwed: remaining });
    }
    if (body.action !== "saveShift") return json_({ error: "unknown action" });
    var s = body.shift || {};
    var tabName = body.tab || "2026";
    var ss = SpreadsheetApp.openById(SHEET_ID);
    var sh = ss.getSheetByName(tabName);
    if (!sh) throw new Error("Tab not found: " + tabName);

    var inputs = {
      1: s.last || "", 2: s.first || "", 3: s.month || "", 4: s.day || "", 5: s.year || "",
      6: s.event || "", 7: s.start || "", 8: s.end || "", 9: s.job || "",
      10: num_(s.hours), 11: num_(s.rate), 13: num_(s.expenses), 14: num_(s.balanceToMin),
      17: s.paidDate || "", 18: s.shiftId || ""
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
    SpreadsheetApp.flush();

    var rowVals = sh.getRange(target, 1, 1, 18).getValues()[0];
    var rowBg = sh.getRange(target, 1).getBackground();
    var saved = rowToShift_(rowVals, rowBg);
    saved.row = target;
    return json_(saved);
  } catch (err) {
    return json_({ error: String(err && err.message || err) });
  }
}
