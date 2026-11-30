/**
 * Command Tower — sync endpoint (Google Apps Script web app)
 *
 * Master Hours For Staff stays the source of truth. This endpoint is the
 * only bridge between the Tower web page and the sheet:
 *   GET  ?action=shifts&tab=2026&token=<Firebase ID token>  -> [shift, ...]
 *   GET  ?action=rates&token=<Firebase ID token>           -> [staff, ...]
 *   POST {action:"saveShift", token, tab, shift}           -> saved row, read back
 *
 * Security: every call must carry a Firebase ID token from project
 * command-tower-72fbf, verified against Google's tokeninfo endpoint, and
 * the token's email must be on ADMIN_EMAILS. Deploy as:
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
 * previous row with the row number adjusted. Row color is never changed —
 * marking paid/owed stays a sheet-side action (highlight the row).
 */

var SHEET_ID = "1Fbr7E1tPAG6LGBaztDwziTcZ_g9CFtbwAlnQdvI9AKo";
var FIREBASE_PROJECT = "command-tower-72fbf";
var ADMIN_EMAILS = ["bismark@traveleventstaffing.com"];
var YELLOW = "#fff2cc";
var MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function verify_(token) {
  if (!token) return null;
  // POST, not GET: Firebase ID tokens are long, and a GET tokeninfo URL can
  // exceed Apps Script's URLFetch URL-length limit ("Limit Exceeded:
  // URLFetch URL Length" — hit in production 2026-11-29).
  var res = UrlFetchApp.fetch("https://oauth2.googleapis.com/tokeninfo", { method: "post", payload: { id_token: token }, muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) return null;
  var info = JSON.parse(res.getContentText());
  if (info.aud !== FIREBASE_PROJECT) return null;
  if (ADMIN_EMAILS.indexOf(String(info.email || "").toLowerCase()) < 0) return null;
  return info.email;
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

function doGet(e) {
  try {
    var p = (e && e.parameter) || {};
    if (!verify_(p.token)) return json_({ error: "unauthorized" });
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
    if (!verify_(body.token)) return json_({ error: "unauthorized" });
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
