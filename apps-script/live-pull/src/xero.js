/* =====================================================================
 * XERO SYNC MODULE — Command Tower endpoint (Google Apps Script)
 * ---------------------------------------------------------------------
 * Status: CODE ONLY (Dec 7, 2026). Not deployed. Merge into Code.gs
 * following apps-script/XERO_INTEGRATION_CHECKLIST.md.
 *
 * Design: XERO_INTEGRATION_DESIGN.md, with Bismark's Dec 7 decisions
 * overriding the memo where they differ:
 *   1. Connection = FREE standard Xero OAuth2 web flow (NOT the $5/mo
 *      Custom Connection). One browser authorization; the endpoint's
 *      doGet captures the ?code= callback at the existing /exec URL.
 *      Xero ROTATES the refresh token on every refresh — this module
 *      always persists the newest token the moment it arrives.
 *   2. Sync trigger = MARK PAID only (staff markPaid + markVendorPaid).
 *      Nothing is created in Xero at approval time.
 *   3. Tracking = BOTH of Xero's two active tracking slots:
 *      "Event" and "Client", tagged on every bill line.
 *
 * Money safety: this module creates BOOKKEEPING records only (bills
 * and payments against them). The Xero API cannot move money; real
 * payment still happens only when Bismark pays at Wells Fargo. Every
 * Payment written here carries the paid date from the sheet — never
 * a date invented at sync time.
 *
 * Never-fail rule: the hooks (xeroOnMarkPaid_ / xeroOnVendorPaid_)
 * wrap everything in try/catch and only ENQUEUE an outbox row. The
 * mark-paid that called them has already succeeded in the sheet and
 * must never be blocked, slowed beyond the enqueue, or failed by
 * Xero. xeroDrain_() does the actual API work; if the XERO_*
 * properties are missing the whole module is a quiet no-op and the
 * endpoint behaves exactly as it did before this module existed.
 *
 * Idempotency (layered, per the design memo):
 *   - "Xero Outbox" tab in Master Hours is the permanent ledger: a
 *     SourceKey with Status DONE is never sent again.
 *   - The bill's Xero Reference = SourceKey, and the drain pre-searches
 *     Xero Invoices by that Reference before creating (adopts a bill
 *     a previous half-finished run already made).
 *   - Every create call sends an Idempotency-Key header.
 *   - The outbox row stores the Xero InvoiceID the moment the bill
 *     exists, so a retry resumes at the payment step, never re-bills.
 *
 * Staff invoice documents (Bismark, Dec 7): when a staffer is marked
 * paid, their own invoice document (Staff Documents log, Doc Type
 * "Invoice", Approved — e.g. Paul Roberts' PR120126) is attached to
 * the same ACCPAY bill, alongside the expense receipts. A Drive file
 * is attached ONCE, ever: attached file IDs are recorded in the
 * outbox payload (attachedInvoiceIds) and every later batch skips
 * any ID any outbox row has recorded. No invoice on file is normal —
 * the sync proceeds and the outbox Detail notes it.
 * ===================================================================== */

/* ---------- Script Properties (names only — values set per checklist) ----------
 * Human-set:    XERO_CLIENT_ID, XERO_CLIENT_SECRET,
 *               XERO_ACCOUNT_CODE (fallback account code for bill lines),
 *               XERO_ACCOUNT_CODE_EXPENSE (optional, expense lines only)
 * Module-owned: XERO_AUTH_STATE, XERO_REFRESH_TOKEN, XERO_TENANT_ID,
 *               XERO_ACCESS_TOKEN, XERO_ACCESS_EXP, XERO_BANK_ACCOUNT_ID
 * Deleting XERO_REFRESH_TOKEN (or all XERO_*) turns the sync OFF. */

var XERO_API_BASE_ = "https://api.xero.com/api.xro/2.0";
var XERO_TOKEN_URL_ = "https://identity.xero.com/connect/token";
var XERO_SCOPES_ = "offline_access accounting.invoices accounting.payments accounting.contacts accounting.settings accounting.attachments files"; // granular scopes (Xero 2026): accounting.transactions was retired; /Payments needs accounting.payments

// Pinned deployed web-app URL (V52 fix, Dec 7 2026): getService().getUrl()
// returns the /dev URL from the editor, which Xero rejects. If the web app is
// ever redeployed under a NEW deployment ID, update this constant AND the
// redirect URI registered in the Xero app.
var XERO_REDIRECT_URI_ = "https://script.google.com/macros/s/AKfycbwF6vA8NZbtkh2DX2OG77QMvk814-ayzmnmkvetkClBnZeRjFyYwCCpRNgYVfexO2igfQ/exec";
var XERO_TRACK_EVENT_ = "Event";
var XERO_TRACK_CLIENT_ = "Client";

function xeroProp_(key) {
  return String(PropertiesService.getScriptProperties().getProperty(key) || "").trim();
}
function xeroSetProp_(key, value) {
  PropertiesService.getScriptProperties().setProperty(key, String(value == null ? "" : value));
}
function xeroConfigured_() {
  // The sync is live only once the client credentials AND a refresh
  // token from the one-time browser authorization are all present.
  return !!(xeroProp_("XERO_CLIENT_ID") && xeroProp_("XERO_CLIENT_SECRET") && xeroProp_("XERO_REFRESH_TOKEN") && xeroProp_("XERO_TENANT_ID"));
}
function xeroMoney_(v) { return Math.round(num_(v) * 100) / 100; }

/* =====================================================================
 * OAUTH — one-time browser authorization (standard web flow, free)
 * ===================================================================== */

/* Run xeroAuthorize() ONCE from the Apps Script editor: it stores a
 * one-time state nonce and logs the authorize URL. Bismark opens the
 * URL, signs in to Xero, picks the TES organisation and allows access;
 * Xero redirects back to the /exec URL with ?code=&state=, which
 * doGet routes to xeroAuthCallback_ (see the marked snippet below). */
function xeroAuthorize() { return xeroMakeAuthLink_(); }

function xeroMakeAuthLink_() {
  var cid = xeroProp_("XERO_CLIENT_ID");
  if (!cid) { Logger.log("xeroAuthorize: XERO_CLIENT_ID is NOT set in Script Properties."); return { ok: false, reason: "no client id" }; }
  var state = Utilities.getUuid().replace(/-/g, "");
  xeroSetProp_("XERO_AUTH_STATE", state);
  var redirect = XERO_REDIRECT_URI_;
  var url = "https://login.xero.com/identity/connect/authorize?response_type=code"
    + "&client_id=" + encodeURIComponent(cid)
    + "&redirect_uri=" + encodeURIComponent(redirect)
    + "&scope=" + encodeURIComponent(XERO_SCOPES_)
    + "&state=" + encodeURIComponent(state);
  Logger.log("xeroAuthorize: open this URL in a browser and allow access:\n" + url);
  return { ok: true, url: url };
}

/* ---------------------------------------------------------------------
 * >>> doGet INSERT — Xero OAuth callback <<<
 * Insert this block into doGet in Code.gs at the anchor named in
 * XERO_INTEGRATION_CHECKLIST.md (immediately after the line
 *   var p = (e && e.parameter) || {};
 * and BEFORE the board/calfeed branches and the Firebase verify_ —
 * the OAuth callback carries no Firebase token, and no other flow
 * ever arrives with both a code and a state parameter).
 *
 *   // Xero OAuth callback (Xero sync module): Xero redirects the
 *   // browser here after Bismark allows access. One-time state
 *   // nonce checked inside; returns a plain confirmation page.
 *   if (p.code && p.state) return xeroAuthCallback_(p);
 * --------------------------------------------------------------------- */

function xeroAuthCallback_(p) {
  function page_(text) {
    return HtmlService.createHtmlOutput("<p style=\"font-family:sans-serif;font-size:16px\">" + text + "</p>");
  }
  try {
    var expected = xeroProp_("XERO_AUTH_STATE");
    if (!expected || String(p.state) !== expected) return page_("Xero connection FAILED — the security state did not match. Run xeroAuthorize in the endpoint editor and use the fresh link.");
    // One-time nonce: burn it whether the exchange works or not.
    xeroSetProp_("XERO_AUTH_STATE", "");
    var redirect = XERO_REDIRECT_URI_;
    var tokens = xeroTokenPost_({
      grant_type: "authorization_code",
      code: String(p.code),
      redirect_uri: redirect
    });
    // The callback proves WHO connected but not WHICH organisation —
    // ask Xero's connections endpoint for the tenant this token
    // reaches and store its id + name.
    var conns = xeroRawGet_("https://api.xero.com/connections", tokens.access_token);
    if (!conns || !conns.length || !conns[0].tenantId) return page_("Xero connection FAILED — Xero returned no organisation for this login.");
    xeroSetProp_("XERO_TENANT_ID", String(conns[0].tenantId));
    return page_("Connected to Xero: " + String(conns[0].tenantName || conns[0].tenantId) + ". The Tower will now mirror mark-paid records here. You can close this page.");
  } catch (err) {
    return page_("Xero connection FAILED — " + String(err && err.message || err) + ". Run xeroAuthorize in the endpoint editor and try the fresh link.");
  }
}

/* Token endpoint (authorization-code exchange AND refresh). Xero
 * rotates the refresh token on EVERY call: the response's
 * refresh_token replaces the stored one, and the old one is dead.
 * Persist FIRST, before anything else can fail. */
function xeroTokenPost_(fields) {
  var cid = xeroProp_("XERO_CLIENT_ID"), secret = xeroProp_("XERO_CLIENT_SECRET");
  if (!cid || !secret) throw new Error("XERO_CLIENT_ID / XERO_CLIENT_SECRET are not set in Script Properties.");
  var res = UrlFetchApp.fetch(XERO_TOKEN_URL_, {
    method: "post",
    contentType: "application/x-www-form-urlencoded",
    headers: { Authorization: "Basic " + Utilities.base64Encode(cid + ":" + secret) },
    payload: fields,
    muteHttpExceptions: true
  });
  var code = res.getResponseCode();
  var body = {};
  try { body = JSON.parse(res.getContentText()); } catch (e) { /* handled below */ }
  if (code !== 200 || !body.access_token) {
    throw new Error("Xero token request failed — HTTP " + code + ": " + res.getContentText().slice(0, 180));
  }
  if (body.refresh_token) xeroSetProp_("XERO_REFRESH_TOKEN", String(body.refresh_token));
  xeroSetProp_("XERO_ACCESS_TOKEN", String(body.access_token));
  xeroSetProp_("XERO_ACCESS_EXP", String(Date.now() + (Number(body.expires_in) || 1800) * 1000));
  return body;
}

/* A usable access token: the cached one while it has >60 s of life,
 * otherwise a refresh (which also rotates + persists the refresh
 * token). Throws on failure — callers in the drain catch and record. */
function xeroAccessToken_() {
  var tok = xeroProp_("XERO_ACCESS_TOKEN");
  var exp = Number(xeroProp_("XERO_ACCESS_EXP")) || 0;
  if (tok && exp - Date.now() > 60000) return tok;
  var rt = xeroProp_("XERO_REFRESH_TOKEN");
  if (!rt) throw new Error("Xero is not connected (no XERO_REFRESH_TOKEN). Run xeroAuthorize from the editor.");
  var body = xeroTokenPost_({ grant_type: "refresh_token", refresh_token: rt });
  return String(body.access_token);
}

function xeroRawGet_(url, accessToken) {
  var res = UrlFetchApp.fetch(url, {
    method: "get",
    headers: { Authorization: "Bearer " + accessToken, Accept: "application/json" },
    muteHttpExceptions: true
  });
  if (res.getResponseCode() !== 200) throw new Error("GET " + url + " failed — HTTP " + res.getResponseCode() + ": " + res.getContentText().slice(0, 180));
  return JSON.parse(res.getContentText());
}

/* =====================================================================
 * XERO API WRAPPER
 * ===================================================================== */

/* One Accounting-API call with the tenant header, one forced token
 * refresh on a 401, and bounded 429 back-off. Returns parsed JSON
 * ({} for an empty body). Throws an Error naming the HTTP status and
 * a body snippet — the drain records it on the outbox row. */
function xeroApi_(method, path, payload, idempotencyKey) {
  var attempt = 0;
  while (true) {
    attempt++;
    var headers = {
      Authorization: "Bearer " + xeroAccessToken_(),
      "xero-tenant-id": xeroProp_("XERO_TENANT_ID"),
      Accept: "application/json"
    };
    if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
    var opts = { method: method, headers: headers, muteHttpExceptions: true };
    if (payload != null) { opts.contentType = "application/json"; opts.payload = JSON.stringify(payload); }
    var res = UrlFetchApp.fetch(XERO_API_BASE_ + path, opts);
    var code = res.getResponseCode();
    if (code === 401 && attempt === 1) {
      // Cached token rejected (revoked / clock skew): force one
      // refresh by expiring the cache, then retry the call once.
      xeroSetProp_("XERO_ACCESS_EXP", "0");
      continue;
    }
    if (code === 429 && attempt <= 3) {
      var wait = Number(res.getHeaders()["Retry-After"]) || 2;
      Utilities.sleep(Math.min(wait, 30) * 1000);
      continue;
    }
    var text = res.getContentText();
    if (code >= 200 && code < 300) {
      if (!text) return {};
      try { return JSON.parse(text); } catch (e) { return {}; }
    }
    // Surface Xero's ValidationErrors messages first: the raw body
    // echoes the whole element and truncates before the reason.
    var vmsgs = [];
    try {
      var parsed = JSON.parse(text);
      (parsed.Elements || []).forEach(function (el) {
        (el.ValidationErrors || []).forEach(function (ve) { if (ve.Message) vmsgs.push(ve.Message); });
      });
    } catch (eParse) { /* fall through to raw snippet */ }
    throw new Error("Xero " + method.toUpperCase() + " " + path + " failed — HTTP " + code +
      (vmsgs.length ? ": " + vmsgs.join("; ") : "") + ": " + text.slice(0, 1500));
  }
}

function xeroWhereEq_(field, value) {
  // Xero `where` string equality, with the value's quotes escaped.
  return field + "==\"" + String(value == null ? "" : value).replace(/\\/g, "\\\\").replace(/"/g, "\\\"") + "\"";
}

/* =====================================================================
 * OUTBOX — the "Xero Outbox" tab in Master Hours (the dedupe ledger)
 * Columns: Timestamp | Kind | SourceKey | Person | Amount |
 *          XeroType | XeroID | Status | Detail
 * Detail carries the sync payload as "PAYLOAD {json}" at enqueue time
 * (the drain needs the bill lines again on a later retry, and the tab
 * has no payload column) — status notes are appended after " || ".
 * ===================================================================== */

function xeroOutboxSheet_() {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sh = ss.getSheetByName("Xero Outbox");
  if (!sh) {
    sh = ss.insertSheet("Xero Outbox");
    sh.getRange(1, 1, 1, 9).setValues([["Timestamp", "Kind", "SourceKey", "Person", "Amount", "XeroType", "XeroID", "Status", "Detail"]]);
  }
  return sh;
}

function xeroReadOutbox_() {
  var vals = xeroOutboxSheet_().getDataRange().getValues();
  var out = [];
  for (var i = 1; i < vals.length; i++) {
    var r = vals[i];
    if (!r[2]) continue;
    out.push({ row: i + 1, timestamp: r[0], kind: String(r[1] || ""), sourceKey: String(r[2] || ""),
      person: String(r[3] || ""), amount: num_(r[4]), xeroType: String(r[5] || ""), xeroId: String(r[6] || ""),
      status: String(r[7] || ""), detail: String(r[8] || "") });
  }
  return out;
}

function xeroOutboxPayload_(detail) {
  var d = String(detail || "");
  if (d.indexOf("PAYLOAD ") !== 0) return null;
  var end = d.indexOf(" || ");
  var json = end >= 0 ? d.slice(8, end) : d.slice(8);
  try { return JSON.parse(json); } catch (e) { return null; }
}

function xeroOutboxNote_(detail, note) {
  var d = String(detail || "");
  var end = d.indexOf(" || ");
  var head = end >= 0 ? d.slice(0, end) : d;
  var old = end >= 0 ? d.slice(end + 4) : "";
  // APPEND, never replace (Dec 7 2026): the first version overwrote an
  // attachment-failure note with the later success note, so a failed
  // invoice upload looked like a full success.
  var joined = old ? (old + "; " + note) : note;
  // Keep the TAIL: the newest note is the one that matters (a long
  // first error used to crowd out every later status note).
  return head + " || " + joined.slice(-600);
}

function xeroHash_(text) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(text));
  return bytes.map(function (b) { return ("0" + (b & 0xff).toString(16)).slice(-2); }).join("");
}

/* Enqueue (or refresh) the outbox row for a mark-paid. Returns the
 * row object, or null when the SourceKey is already DONE (nothing to
 * do — the dedupe ledger has spoken). A FAILED/PENDING row for the
 * same SourceKey is reused, never duplicated. A REMOVED row (its
 * Xero record was voided/undone — e.g. an invoice filed in error
 * Dec 9, then finished and re-filed Dec 11) is REVIVED: back to
 * PENDING with the stale XeroID cleared, so the re-filed record
 * queues fresh instead of being dedupe-blocked forever. REMOVED is
 * the only non-blocking status; DONE still blocks. */
function xeroEnqueue_(kind, sourceKey, person, amount, payload) {
  var sh = xeroOutboxSheet_();
  var rows = xeroReadOutbox_();
  for (var i = 0; i < rows.length; i++) {
    if (rows[i].sourceKey === sourceKey) {
      if (rows[i].status === "DONE") return null;
      sh.getRange(rows[i].row, 9).setValue("PAYLOAD " + JSON.stringify(payload));
      sh.getRange(rows[i].row, 5).setValue(xeroMoney_(amount));
      rows[i].detail = "PAYLOAD " + JSON.stringify(payload);
      if (rows[i].status === "REMOVED") {
        sh.getRange(rows[i].row, 4).setValue(person);
        sh.getRange(rows[i].row, 7).setValue("");
        sh.getRange(rows[i].row, 8).setValue("PENDING");
        rows[i].person = person;
        rows[i].xeroId = "";
        rows[i].status = "PENDING";
      }
      SpreadsheetApp.flush();
      return rows[i];
    }
  }
  sh.appendRow([new Date(), kind, sourceKey, person, xeroMoney_(amount), "ACCPAY", "", "PENDING", "PAYLOAD " + JSON.stringify(payload)]);
  SpreadsheetApp.flush();
  var all = xeroReadOutbox_();
  for (var j = 0; j < all.length; j++) if (all[j].sourceKey === sourceKey) return all[j];
  return null;
}

function xeroOutboxUpdate_(row, status, xeroId, note) {
  var sh = xeroOutboxSheet_();
  if (status) sh.getRange(row, 8).setValue(status);
  if (xeroId != null) sh.getRange(row, 7).setValue(String(xeroId));
  if (note != null) {
    var cur = String(sh.getRange(row, 9).getValue() || "");
    sh.getRange(row, 9).setValue(xeroOutboxNote_(cur, note));
  }
  SpreadsheetApp.flush();
}

/* Rewrite an outbox row's stored payload in place, preserving its
 * note. The drain uses this to record attached invoice file IDs the
 * moment each upload lands — the payload lives in the Detail head,
 * so the record survives every later status/note update. */
function xeroOutboxSetPayload_(row, payload) {
  var sh = xeroOutboxSheet_();
  var cur = String(sh.getRange(row, 9).getValue() || "");
  var idx = cur.indexOf(" || ");
  var note = idx >= 0 ? cur.slice(idx + 4) : "";
  sh.getRange(row, 9).setValue("PAYLOAD " + JSON.stringify(payload) + (note ? " || " + note : ""));
  SpreadsheetApp.flush();
}

/* The staffer's invoice documents: Staff Documents log rows for
 * their email with Doc Type "Invoice" and an Approved status (only
 * approved paperwork reaches the books — a Rejected row's file is
 * deleted at rejection anyway). Returns [{fileId, fileName}]. */
function xeroInvoiceDocsFor_(email) {
  var em = String(email || "").toLowerCase();
  if (!em) return [];
  var out = [];
  readDocLog_().forEach(function (d) {
    if (String(d.email || "").toLowerCase() !== em) return;
    if (String(d.docType || "").trim().toLowerCase() !== "invoice") return;
    if (String(d.status || "").indexOf("Approved") !== 0) return;
    if (!d.fileId) return;
    out.push({ fileId: String(d.fileId), fileName: String(d.fileName || "") });
  });
  return out;
}

/* Every Drive file ID any outbox row has recorded as attached to a
 * Xero bill — the never-attach-twice ledger for invoice documents. */
function xeroAttachedInvoiceIds_() {
  var set = {};
  xeroReadOutbox_().forEach(function (r) {
    var p = xeroOutboxPayload_(r.detail);
    if (p && Array.isArray(p.attachedInvoiceIds)) p.attachedInvoiceIds.forEach(function (id) { set[String(id)] = true; });
  });
  return set;
}

/* =====================================================================
 * HOOKS — called by the markPaid / markVendorPaid handlers (2–3 lines
 * each; exact call sites in XERO_INTEGRATION_CHECKLIST.md). Both only
 * enqueue + kick the drain, both swallow every error, and both no-op
 * quietly when Xero is not connected.
 * ===================================================================== */

/* Staff mark-paid. payload: {email, last, first, paidDate,
 * lines: [{shiftId, date, event, job, client, amount, kind,
 *          receiptUrl}]} — kind is "shift" (amount = the shift's
 * Total) or "expense" (amount = one approved expense, receiptUrl =
 * its Expense Submissions Receipt link, job carries the reason).
 * The hook also gathers the staffer's not-yet-attached invoice
 * documents (Staff Documents, Doc Type "Invoice") into the outbox
 * payload — the drain attaches them to the same bill. */
function xeroOnMarkPaid_(payload) {
  try {
    if (!xeroConfigured_() || !payload) return;
    var lines = Array.isArray(payload.lines) ? payload.lines : [];
    if (!lines.length) return;
    var total = 0;
    lines.forEach(function (ln) { total += xeroMoney_(ln.amount); });
    var keyParts = lines.map(function (ln) { return String(ln.shiftId || "") + ":" + String(ln.kind || "") + ":" + xeroMoney_(ln.amount); }).sort().join(",");
    var sourceKey = "STAFF|" + String(payload.email || "").toLowerCase() + "|" + String(payload.paidDate || "") + "|" + xeroHash_(keyParts).slice(0, 16);
    var person = ((String(payload.first || "") + " " + String(payload.last || "")).trim()) || String(payload.email || "");
    // Approval-first: lines already billed (staff invoice / approved
    // expense) are paid against that bill, never re-billed here.
    var openBills = xeroOpenBills_(["STAFF_BILL", "EXPENSE_BILL"], function (bp) {
      return String(bp.email || "").toLowerCase() === String(payload.email || "").toLowerCase();
    });
    var payBills = [], covered = {};
    openBills.forEach(function (b) {
      var bp = xeroOutboxPayload_(b.detail);
      var hits = (bp.lines || []).filter(function (bl) {
        return lines.some(function (ln) { return String(ln.shiftId || "") === String(bl.shiftId || "") && String(ln.kind || "") === String(bl.kind || ""); });
      });
      if (!hits.length) return;
      payBills.push({ xeroId: String(b.xeroId), sourceKey: b.sourceKey });
      hits.forEach(function (bl) { covered[String(bl.shiftId || "") + "|" + String(bl.kind || "")] = true; });
    });
    if (payBills.length) {
      lines = lines.filter(function (ln) { return !covered[String(ln.shiftId || "") + "|" + String(ln.kind || "")]; });
      total = 0; lines.forEach(function (ln) { total += xeroMoney_(ln.amount); });
    }
    if (!(total > 0) && !payBills.length) return;
    var invDocs = xeroInvoiceDocsFor_(String(payload.email || ""));
    var alreadyAtt = xeroAttachedInvoiceIds_();
    var invCandidates = invDocs.filter(function (d) { return !alreadyAtt[d.fileId]; }).map(function (d) { return d.fileId; });
    xeroEnqueue_("STAFF_PAY", sourceKey, person, total, {
      personName: person, email: String(payload.email || ""), paidDate: String(payload.paidDate || ""), lines: lines, payBills: payBills,
      hasInvoiceDocs: invDocs.length > 0, invoiceFileIds: invCandidates, attachedInvoiceIds: []
    });
  } catch (e) { /* the hook must NEVER fail the mark-paid */ }
}

/* Vendor mark-paid. payload: {row, vendor, event, client, amount,
 * paidDate, note} — the Vendor Pay row, read BEFORE its Paid Date
 * was stamped (the checklist patch shows where). */
function xeroOnVendorPaid_(payload) {
  try {
    if (!xeroConfigured_() || !payload) return;
    var amount = xeroMoney_(payload.amount);
    if (!(amount > 0)) return;
    var sourceKey = "VENDOR|row" + Number(payload.row) + "|" + String(payload.paidDate || "");
    var openVendor = xeroOpenBills_(["VENDOR_BILL"], function (bp) { return Number(bp.vendorRow) === Number(payload.row); });
    xeroEnqueue_("VENDOR_PAY", sourceKey, String(payload.vendor || ""), amount, {
      personName: String(payload.vendor || ""), email: "", paidDate: String(payload.paidDate || ""),
      payBills: openVendor.map(function (b) { return { xeroId: String(b.xeroId), sourceKey: b.sourceKey }; }),
      lines: openVendor.length ? [] : [{ shiftId: "vendor-row-" + Number(payload.row), date: String(payload.paidDate || ""),
        event: String(payload.event || ""), job: String(payload.note || ""), client: String(payload.client || ""),
        amount: amount, kind: "vendor", receiptUrl: "" }]
    });
  } catch (e) { /* the hook must NEVER fail the mark-paid */ }
}

/* =====================================================================
 * CONTACTS / TRACKING / BANK — find-or-create building blocks
 * ===================================================================== */

function xeroFindContact_(name, email) {
  var res = xeroApi_("get", "/Contacts?where=" + encodeURIComponent(xeroWhereEq_("Name", name)));
  var list = res.Contacts || [];
  for (var i = 0; i < list.length; i++) {
    if (String(list[i].Name || "").toLowerCase() === String(name).toLowerCase() && list[i].ContactID) return String(list[i].ContactID);
  }
  var body = { Name: String(name), ContactStatus: "ACTIVE" };
  if (email) body.EmailAddress = String(email);
  var made = xeroApi_("post", "/Contacts", body, "tes-contact-" + xeroHash_(String(name).toLowerCase()).slice(0, 24));
  var c = (made.Contacts || [])[0];
  if (!c || !c.ContactID) throw new Error("Xero contact create returned no ContactID for " + name);
  return String(c.ContactID);
}

/* Ensure the "Event" and "Client" tracking categories exist (they
 * take BOTH of Xero's two active slots — Bismark's Dec 7 decision),
 * with an option for every value in `wanted` ({Event: [...],
 * Client: [...]}). Returns {Event: {name→option}, ...} as a lookup
 * marker object, or null when two OTHER active categories already
 * hold the slots — the caller flags the outbox row NEEDS_TRACKING
 * and a human sorts the categories in Xero; the module never
 * archives or renames someone else's categories. */
function xeroEnsureTracking_(wanted) {
  var res = xeroApi_("get", "/TrackingCategories");
  var cats = (res.TrackingCategories || []).filter(function (c) { return String(c.Status || "ACTIVE") === "ACTIVE"; });
  var byName = {};
  cats.forEach(function (c) { byName[String(c.Name)] = c; });
  var names = [XERO_TRACK_EVENT_, XERO_TRACK_CLIENT_];
  for (var i = 0; i < names.length; i++) {
    var nm = names[i];
    if (!byName[nm]) {
      if (cats.length >= 2) return null; // both slots held by other categories — stop and flag
      var made = xeroApi_("post", "/TrackingCategories", { Name: nm, Options: [] });
      var nc = (made.TrackingCategories || [])[0];
      if (!nc) throw new Error("Xero tracking category create returned nothing for " + nm);
      byName[nm] = nc; cats.push(nc);
    }
  }
  // Options are created on use.
  names.forEach(function (nm) {
    var cat = byName[nm];
    var have = {};
    (cat.Options || []).forEach(function (o) { if (String(o.Status || "ACTIVE") === "ACTIVE") have[String(o.Name)] = true; });
    var add = (wanted[nm] || []).filter(function (v) { return v && !have[v]; })
      .filter(function (v, ix, a) { return a.indexOf(v) === ix; })
      .map(function (v) { return { Name: v }; });
    if (add.length) {
      xeroApi_("post", "/TrackingCategories/" + cat.TrackingCategoryID, { Options: add });
      add.forEach(function (o) { have[o.Name] = true; });
    }
    byName[nm].__have = have;
  });
  return byName;
}

function xeroTrackingFor_(cats, event, client) {
  var out = [];
  if (event && cats[XERO_TRACK_EVENT_] && cats[XERO_TRACK_EVENT_].__have[event]) out.push({ Name: XERO_TRACK_EVENT_, Option: event });
  if (client && cats[XERO_TRACK_CLIENT_] && cats[XERO_TRACK_CLIENT_].__have[client]) out.push({ Name: XERO_TRACK_CLIENT_, Option: client });
  return out;
}

/* The Xero bank account payments are recorded against: the first
 * ACTIVE account of Type BANK, found once and cached in the
 * XERO_BANK_ACCOUNT_ID property. Returns "" when the org has no bank
 * account in Xero — the drain then leaves the bill AUTHORISED and
 * flags the row NEEDS_BANK instead of inventing an account. */
function xeroBankAccountId_() {
  var cached = xeroProp_("XERO_BANK_ACCOUNT_ID");
  if (cached) return cached;
  var res = xeroApi_("get", "/Accounts?where=" + encodeURIComponent("Type==\"BANK\"") );
  var list = (res.Accounts || []).filter(function (a) { return String(a.Status || "ACTIVE") === "ACTIVE" && a.AccountID; });
  if (!list.length) return "";
  xeroSetProp_("XERO_BANK_ACCOUNT_ID", String(list[0].AccountID));
  return String(list[0].AccountID);
}

/* The Xero sales (revenue) account code for client invoices: the
 * XERO_ACCOUNT_CODE_SALES property when set; otherwise the org's own
 * chart is asked for its ACTIVE REVENUE accounts — a "Sales"-named one
 * wins, else the first — and the found code is cached in the property.
 * Returns "" when the org has no revenue account at all. */
function xeroSalesAccountCode_() {
  var set = xeroProp_("XERO_ACCOUNT_CODE_SALES");
  if (set) return set;
  var res = xeroApi_("get", "/Accounts?where=" + encodeURIComponent("Type==\"REVENUE\""));
  var list = (res.Accounts || []).filter(function (a) { return String(a.Status || "ACTIVE") === "ACTIVE" && a.Code; });
  if (!list.length) return "";
  var pick = null;
  for (var i = 0; i < list.length; i++) { if (/sales/i.test(String(list[i].Name || ""))) { pick = list[i]; break; } }
  if (!pick) pick = list[0];
  xeroSetProp_("XERO_ACCOUNT_CODE_SALES", String(pick.Code));
  return String(pick.Code);
}

function xeroAccountCode_(kind) {
  if (kind === "expense") {
    var exp = xeroProp_("XERO_ACCOUNT_CODE_EXPENSE");
    if (exp) return exp;
  }
  return xeroProp_("XERO_ACCOUNT_CODE");
}

/* =====================================================================
 * ATTACHMENTS — Drive receipt file → the Xero bill
 * ===================================================================== */

function xeroDriveFileId_(receiptUrl) {
  var s = String(receiptUrl || "");
  var m = s.match(/\/d\/([A-Za-z0-9_-]+)/) || s.match(/[?&]id=([A-Za-z0-9_-]+)/);
  if (m) return m[1];
  if (/^[A-Za-z0-9_-]{20,}$/.test(s)) return s; // a bare file id
  return "";
}

/* Attach one Drive file to a Xero invoice/bill. Returns "" on success
 * or a short failure note — an attachment problem must not sink the
 * bill or its payment record (and Xero attachments cannot be removed
 * via the API, so nothing here is ever retried blindly: the drain
 * notes the failure on the row for a human). */
function xeroAttachReceipt_(invoiceId, receiptUrl) {
  try {
    var fileId = xeroDriveFileId_(receiptUrl);
    if (!fileId) return "receipt link not understood: " + String(receiptUrl).slice(0, 60);
    var file = DriveApp.getFileById(fileId);
    var blob = file.getBlob();
    var path = "/Invoices/" + invoiceId + "/Attachments/" + encodeURIComponent(file.getName());
    var res = UrlFetchApp.fetch(XERO_API_BASE_ + path, {
      method: "post",
      headers: {
        Authorization: "Bearer " + xeroAccessToken_(),
        "xero-tenant-id": xeroProp_("XERO_TENANT_ID")
      },
      contentType: blob.getContentType() || "application/octet-stream",
      payload: blob.getBytes(),
      muteHttpExceptions: true
    });
    var code = res.getResponseCode();
    if (code >= 200 && code < 300) return "";
    return "attach HTTP " + code + " for " + file.getName();
  } catch (e) {
    return "attach failed: " + String(e && e.message || e).slice(0, 120);
  }
}

/* =====================================================================
 * THE DRAIN — processes PENDING / retryable outbox rows
 * ===================================================================== */

/* Public wrapper (no trailing underscore) so the editor's Run menu
 * and a time trigger can both call it. Safe to run any time: with no
 * XERO_* properties set it returns immediately. */
function xeroDrain() { xeroDrain_(); }

/* Run ONCE from the editor to install the 5-minute drain trigger
 * (safe to re-run — it replaces its own), following the
 * createSmsTrigger pattern. The hooks already drain inline at
 * mark-paid; this trigger exists to retry FAILED rows on its own. */
function createXeroTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === "xeroDrain_") ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger("xeroDrain_").timeBased().everyMinutes(5).create();
}

/* Self-heal (Dec 7 2026): a DONE bill whose staff invoice files never
 * landed in Xero (the upload runs after the bill is created and can
 * fail on its own) gets them attached by a later drain. The
 * never-attach-twice ledger is re-checked per file, and each success
 * is written back to the row payload immediately. */
function xeroSweepAttachments_() {
  var attached = xeroAttachedInvoiceIds_();
  var rows = xeroReadOutbox_();
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    if (r.kind !== "STAFF_PAY" || r.status !== "DONE" || !r.xeroId) continue;
    var payload = xeroOutboxPayload_(r.detail);
    if (!payload || !Array.isArray(payload.invoiceFileIds)) continue;
    payload.attachedInvoiceIds = payload.attachedInvoiceIds || [];
    var changed = false;
    for (var j = 0; j < payload.invoiceFileIds.length; j++) {
      var fid = String(payload.invoiceFileIds[j]);
      if (attached[fid]) continue;
      var note = xeroAttachReceipt_(r.xeroId, fid);
      if (note) { xeroOutboxUpdate_(r.row, null, null, "invoice attach retry: " + note); continue; }
      payload.attachedInvoiceIds.push(fid);
      attached[fid] = true;
      changed = true;
    }
    if (changed) {
      xeroOutboxSetPayload_(r.row, payload);
      xeroOutboxUpdate_(r.row, null, null, "staff invoice attached to the Xero bill");
    }
  }
}

function xeroDrain_() {
  if (!xeroConfigured_()) return; // sync off — the system works exactly as today
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return; // another drain is already running
  try {
    try { fileClientInvoices_(); } catch (eW) { /* the client-invoice watcher must never stop the drain */ }
    try { xeroBackfillApproved_(); } catch (eB) { /* approval backfill must never stop the drain */ }
    var rows = xeroReadOutbox_().filter(function (r) {
      return r.status === "PENDING" || r.status === "FAILED" || r.status === "NEEDS_BANK" || r.status === "NEEDS_ACCOUNT";
    });
    for (var i = 0; i < rows.length; i++) {
      try { xeroProcessRow_(rows[i]); }
      catch (e) { xeroOutboxUpdate_(rows[i].row, "FAILED", null, "drain: " + String(e && e.message || e).slice(0, 1200)); }
    }
    xeroSweepAttachments_();
  } finally {
    lock.releaseLock();
  }
}

function xeroProcessRow_(row) {
  if (row.kind === "CLIENT_INV" || row.kind === "CLIENT_INV_PAY" || row.kind === "CLIENT_INV_UNPAY" || row.kind === "CLIENT_INV_DELETE") { xeroProcessClientRow_(row); return; }
  var payload = xeroOutboxPayload_(row.detail);
  if (!payload || !Array.isArray(payload.lines) || (!payload.lines.length && !(payload.payBills || []).length)) {
    xeroOutboxUpdate_(row.row, "FAILED", null, "outbox payload unreadable — needs a human");
    return;
  }
  // Approval-first: pay the open bill(s) this payment covers before
  // billing any residual lines, so nothing is ever billed twice.
  if ((payload.payBills || []).length) {
    var billNotes = xeroPayOpenBills_(row, payload);
    if (billNotes.length) xeroOutboxUpdate_(row.row, null, null, billNotes.join("; "));
    if (!payload.lines.length) {
      xeroOutboxUpdate_(row.row, "DONE", String(payload.payBills[0].xeroId || ""), "payment recorded in Xero against the approved bill");
      return;
    }
  }
  var paidDate = String(payload.paidDate || "");
  var total = 0;
  payload.lines.forEach(function (ln) { total += xeroMoney_(ln.amount); });
  total = xeroMoney_(total);

  // Account codes are Bismark/accountant-supplied (design decision 4,
  // still open). Without one, Xero rejects bill lines — flag the row
  // instead of guessing a code into the books.
  var needsCode = payload.lines.some(function (ln) { return !xeroAccountCode_(ln.kind); });
  if (needsCode) {
    xeroOutboxUpdate_(row.row, "NEEDS_ACCOUNT", null, "set XERO_ACCOUNT_CODE in Script Properties (see checklist)");
    return;
  }

  // Tracking: both slots, options created on use. Blocked only when
  // two OTHER active categories already hold Xero's two slots.
  var wanted = { Event: [], Client: [] };
  payload.lines.forEach(function (ln) {
    if (ln.event) wanted.Event.push(String(ln.event));
    if (ln.client) wanted.Client.push(String(ln.client));
  });
  var cats = xeroEnsureTracking_(wanted);
  if (!cats) {
    xeroOutboxUpdate_(row.row, "NEEDS_TRACKING", null, "Xero already has 2 other active tracking categories — a human must free a slot in Xero");
    return;
  }

  var contactId = xeroFindContact_(payload.personName, payload.email || "");

  // Bill: adopt the row's stored XeroID, else adopt by Reference
  // pre-search, else create. The XeroID is written back the moment
  // the bill exists so a later retry resumes at the payment step.
  var invoiceId = row.xeroId || "";
  if (!invoiceId) {
    var found = xeroApi_("get", "/Invoices?types=ACCPAY&where=" + encodeURIComponent(xeroWhereEq_("Reference", row.sourceKey)));
    var fl = (found.Invoices || []).filter(function (inv) { return String(inv.Reference || "") === row.sourceKey; });
    if (fl.length && fl[0].InvoiceID) invoiceId = String(fl[0].InvoiceID);
  }
  if (!invoiceId) {
    var lineItems = payload.lines.map(function (ln) {
      var desc;
      if (ln.kind === "expense") desc = (String(ln.job || "Expense") + " — expense · " + String(ln.event || "") + (ln.date ? " · " + ln.date : "")).trim();
      else if (ln.kind === "vendor") desc = ((String(ln.event || "") + (ln.job ? " — " + ln.job : "")).trim() || "Vendor payment");
      else desc = ((ln.date ? ln.date + " — " : "") + String(ln.event || "") + (ln.job ? " — " + ln.job : "")).trim();
      var item = {
        Description: desc.slice(0, 4000),
        Quantity: 1,
        UnitAmount: xeroMoney_(ln.amount),
        LineAmount: xeroMoney_(ln.amount),
        AccountCode: xeroAccountCode_(ln.kind)
      };
      var tr = xeroTrackingFor_(cats, String(ln.event || ""), String(ln.client || ""));
      if (tr.length) item.Tracking = tr;
      return item;
    });
    // LineAmountTypes "Inclusive": the amounts are the exact approved
    // totals from the sheet (receipts are tax-inclusive) — Xero must
    // not gross them up or shave cents (design memo §5).
    var madeBill = xeroApi_("post", "/Invoices", {
      Type: "ACCPAY",
      Contact: { ContactID: contactId },
      Date: paidDate,
      DueDate: paidDate,
      Reference: row.sourceKey,
      Status: "AUTHORISED",
      LineAmountTypes: "Inclusive",
      LineItems: lineItems
    }, "tes-bill-" + xeroHash_(row.sourceKey).slice(0, 24));
    var inv = (madeBill.Invoices || [])[0];
    if (!inv || !inv.InvoiceID) throw new Error("Xero bill create returned no InvoiceID");
    invoiceId = String(inv.InvoiceID);
    xeroOutboxUpdate_(row.row, "PENDING", invoiceId, "bill created in Xero");
    // Receipts attach AFTER the bill exists (max 10 per Xero record).
    var attachNotes = [];
    var attachCount = 0;
    payload.lines.forEach(function (ln) {
      if (!ln.receiptUrl || attachCount >= 10) return;
      attachCount++;
      var note = xeroAttachReceipt_(invoiceId, ln.receiptUrl);
      if (note) attachNotes.push(note);
    });
    if (attachNotes.length) xeroOutboxUpdate_(row.row, null, null, attachNotes.join("; ").slice(0, 200));
    // Staff INVOICE documents ride the same bill (see header): the
    // staffer's own invoice for this work, next to the receipts.
    // Candidates were gathered by the hook; the drain re-checks the
    // never-attach-twice ledger before each upload, and records
    // each success in the payload immediately (a crash between
    // uploads must not set up a duplicate on the retry).
    if (row.kind === "STAFF_PAY" || row.kind === "STAFF_BILL") {
      var invIds = Array.isArray(payload.invoiceFileIds) ? payload.invoiceFileIds : [];
      if (!payload.hasInvoiceDocs) {
        xeroOutboxUpdate_(row.row, null, null, "no invoice on file");
      } else if (!invIds.length) {
        xeroOutboxUpdate_(row.row, null, null, "staffer's invoice(s) already attached to an earlier bill");
      } else {
        var skipSet = xeroAttachedInvoiceIds_();
        (payload.attachedInvoiceIds || []).forEach(function (id) { skipSet[String(id)] = true; });
        var invNotes = [];
        for (var ii = 0; ii < invIds.length; ii++) {
          var fid = String(invIds[ii]);
          if (skipSet[fid]) continue;
          if (attachCount >= 10) { invNotes.push("an invoice file was held for the next batch (Xero's 10-attachment limit)"); continue; }
          attachCount++;
          var aNote2 = xeroAttachReceipt_(invoiceId, fid);
          if (aNote2) { invNotes.push(aNote2); continue; }
          payload.attachedInvoiceIds = payload.attachedInvoiceIds || [];
          payload.attachedInvoiceIds.push(fid);
          xeroOutboxSetPayload_(row.row, payload);
          skipSet[fid] = true;
        }
        if (invNotes.length) xeroOutboxUpdate_(row.row, null, null, invNotes.join("; ").slice(0, 200));
      }
    }
  }

  if (payload.billOnly) {
    xeroOutboxUpdate_(row.row, "DONE", invoiceId, "bill recorded in Xero — awaiting payment (approved, not yet paid)");
    return;
  }
  // Payment: skip if the bill already shows nothing due (a previous
  // run recorded the payment but died before updating the outbox).
  var check = xeroApi_("get", "/Invoices/" + invoiceId);
  var cur = (check.Invoices || [])[0];
  if (cur && num_(cur.AmountDue) <= 0) {
    xeroOutboxUpdate_(row.row, "DONE", invoiceId, "already fully paid in Xero");
    return;
  }
  var bankId = xeroBankAccountId_();
  if (!bankId) {
    // No bank account in Xero to pay from: the bill stands AUTHORISED
    // (the books show what was owed) and the row flags for a human —
    // exactly the NEEDS_BANK path in the design. Retried by the drain
    // once a bank account exists in Xero.
    xeroOutboxUpdate_(row.row, "NEEDS_BANK", invoiceId, "bill AUTHORISED in Xero; no Type=BANK account found — add the Wells Fargo account in Xero, then the drain finishes the payment");
    return;
  }
  var payAmt = cur && cur.AmountDue != null ? xeroMoney_(cur.AmountDue) : total;
  xeroApi_("put", "/Payments", {
    Invoice: { InvoiceID: invoiceId },
    Account: { AccountID: bankId },
    Date: paidDate,
    Amount: payAmt,
    Reference: row.sourceKey
  }, "tes-pay-" + xeroHash_(row.sourceKey).slice(0, 24));
  xeroOutboxUpdate_(row.row, "DONE", invoiceId, "bill + payment recorded in Xero (" + payAmt.toFixed(2) + " on " + paidDate + ")");
}

/* Deploy-day check, run from the editor (the testTwilioConfig
 * pattern): confirms the connection, names the organisation, the
 * bank account payments will use, and the tracking categories.
 * Creates NOTHING in Xero and sends NOTHING. */
function testXeroConfig() {
  if (!xeroProp_("XERO_CLIENT_ID") || !xeroProp_("XERO_CLIENT_SECRET")) {
    Logger.log("testXeroConfig: XERO_CLIENT_ID / XERO_CLIENT_SECRET are NOT set in Script Properties.");
    return { ok: false, reason: "no client credentials" };
  }
  if (!xeroProp_("XERO_REFRESH_TOKEN")) {
    Logger.log("testXeroConfig: XERO_REFRESH_TOKEN is NOT set — run xeroAuthorize and open the logged URL first.");
    return { ok: false, reason: "not authorized yet" };
  }
  var conns = xeroRawGet_("https://api.xero.com/connections", xeroAccessToken_());
  var org = conns && conns[0] ? String(conns[0].tenantName || "") : "";
  Logger.log("testXeroConfig: connected to Xero organisation: " + org + " (tenant " + xeroProp_("XERO_TENANT_ID") + ")");
  var bank = xeroBankAccountId_();
  Logger.log(bank ? "testXeroConfig: bank account found (payments will record against it)." : "testXeroConfig: NO Type=BANK account in Xero — bills will be created but payments will flag NEEDS_BANK.");
  var cats = xeroApi_("get", "/TrackingCategories");
  var names = (cats.TrackingCategories || []).map(function (c) { return c.Name + " (" + c.Status + ")"; });
  Logger.log("testXeroConfig: tracking categories in Xero: " + (names.length ? names.join(", ") : "none yet — Event + Client are created on first sync"));
  return { ok: true, org: org, bankFound: !!bank, tracking: names };
}

/* =====================================================================
 * CLIENT INVOICES (ACCREC) — Dec 9 2026, Bismark's order. The mirror
 * image of the staff/vendor side: the folder watcher (Code.gs) queues
 * CLIENT_INV when a new invoice sheet lands in TESSA FILES > Invoices;
 * the Tower's markInvoicePaid / unmarkInvoicePaid queue CLIENT_INV_PAY
 * / CLIENT_INV_UNPAY. Sales lines post to XERO_ACCOUNT_CODE_SALES
 * (Script Property) or Xero's default Sales code 200.
 * ===================================================================== */
function xeroSetOutboxType_(rowObj, type) {
  if (rowObj && rowObj.row) xeroOutboxSheet_().getRange(rowObj.row, 6).setValue(type);
}

/* Returns the queued outbox row, or null when nothing was queued
 * (Xero unconfigured, already DONE, or an error) — the watcher uses
 * this to log honestly whether the invoice actually queued. */
function xeroOnClientInvoice_(payload) {
  try {
    if (!xeroConfigured_()) return null;
    var key = "CINV|" + String(payload.invoice || "").replace(/\s+/g, "");
    var queued = {
      invoice: String(payload.invoice || ""), client: String(payload.client || ""), event: String(payload.event || ""),
      amount: xeroMoney_(payload.amount), date: String(payload.date || ""), fileId: String(payload.fileId || ""), pdfAttached: false
    };
    // Optional Xero-only number (Dec 11 2026): when a VOIDED Xero
    // record permanently holds the plain number, Bismark approved
    // recording INV 236/237/238 in Xero as 236A/237A/238A while the
    // sheet/tracker keep the plain numbers. Absent = unchanged.
    if (payload.xeroNumber) queued.xeroNumber = String(payload.xeroNumber);
    var row = xeroEnqueue_("CLIENT_INV", key, String(payload.client || ""), xeroMoney_(payload.amount), queued);
    xeroSetOutboxType_(row, "ACCREC");
    return row;
  } catch (e) { /* the queue must never break filing */ return null; }
}

function xeroOnClientInvoicePaid_(payload) {
  try {
    if (!xeroConfigured_()) return;
    var paidDate = String(payload.paidDate || "");
    var key = "CINVPAY|" + String(payload.invoice || "").replace(/\s+/g, "") + "|" + paidDate;
    var row = xeroEnqueue_("CLIENT_INV_PAY", key, String(payload.client || ""), xeroMoney_(payload.amount), {
      invoice: String(payload.invoice || ""), client: String(payload.client || ""), amount: xeroMoney_(payload.amount), paidDate: paidDate
    });
    xeroSetOutboxType_(row, "ACCREC");
    xeroDrain_();
  } catch (e) { /* Xero sync must never break mark-paid */ }
}

function xeroOnClientInvoiceUnpaid_(payload) {
  try {
    if (!xeroConfigured_()) return;
    var today = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "yyyy-MM-dd");
    var key = "CINVUNPAY|" + String(payload.invoice || "").replace(/\s+/g, "") + "|" + today;
    var row = xeroEnqueue_("CLIENT_INV_UNPAY", key, "", 0, { invoice: String(payload.invoice || "") });
    xeroSetOutboxType_(row, "ACCREC");
    xeroDrain_();
  } catch (e) { /* Xero sync must never break an undo */ }
}

/* Attach a Google Sheet invoice to a Xero record as a PDF export.
 * Returns "" on success or a short failure note. */
function xeroAttachPdf_(invoiceId, fileId) {
  try {
    var file = DriveApp.getFileById(fileId);
    var blob;
    try { blob = file.getAs(MimeType.PDF); } catch (e1) { blob = file.getBlob(); }
    var name = (file.getName() || "invoice").replace(/[^\w.\- ]+/g, "").trim() + ".pdf";
    var res = UrlFetchApp.fetch(XERO_API_BASE_ + "/Invoices/" + invoiceId + "/Attachments/" + encodeURIComponent(name), {
      method: "post",
      headers: {
        Authorization: "Bearer " + xeroAccessToken_(),
        "xero-tenant-id": xeroProp_("XERO_TENANT_ID")
      },
      contentType: "application/pdf",
      payload: blob.getBytes(),
      muteHttpExceptions: true
    });
    var code = res.getResponseCode();
    if (code >= 200 && code < 300) return "";
    return "attach HTTP " + code;
  } catch (e) {
    return "attach failed: " + String(e && e.message || e).slice(0, 120);
  }
}

/* Decide what a CLIENT_INV row does about invoices Xero already
 * holds under the same InvoiceNumber. A live one is adopted as-is.
 * A VOIDED/DELETED one (e.g. voided in the Dec 9 filed-in-error
 * cleanup, then finished and re-filed Dec 11) still RESERVES the
 * number — Xero rejects creating a second invoice with it (HTTP 400
 * ValidationException echoing the voided record) — so it must be
 * revived, never duplicated and never renumbered. Pure function so
 * the decision is stub-testable outside Apps Script. */
function xeroClientInvPlan_(invoices, invKey) {
  var dead = null;
  var list = invoices || [];
  for (var i = 0; i < list.length; i++) {
    var inv = list[i];
    if (!inv || !inv.InvoiceID) continue;
    if (String(inv.InvoiceNumber || "").replace(/\s+/g, "") !== invKey) continue;
    var st = String(inv.Status || "").toUpperCase();
    if (st !== "VOIDED" && st !== "DELETED") return { action: "adopt", invoiceId: String(inv.InvoiceID), status: st };
    if (!dead) dead = { action: "revive", invoiceId: String(inv.InvoiceID), status: st };
  }
  return dead || { action: "create", invoiceId: "", status: "" };
}

function xeroProcessClientRow_(row) {
  var payload = xeroOutboxPayload_(row.detail);
  if (!payload) { xeroOutboxUpdate_(row.row, "FAILED", null, "outbox payload unreadable — needs a human"); return; }
  var invKey = String(payload.invoice || "").replace(/\s+/g, "");
  if (row.kind === "CLIENT_INV") {
    // payload.xeroNumber (optional): the InvoiceNumber used inside
    // Xero only, for create + adoption lookup. Reference stays
    // row.sourceKey (CINV|INV236 etc.) and the sheet/tracker keep
    // payload.invoice. Absent = payload.invoice, as before.
    var xeroNumber = String(payload.xeroNumber || payload.invoice || "");
    var xeroKey = xeroNumber.replace(/\s+/g, "");
    var mapNote = (xeroNumber && xeroNumber !== String(payload.invoice || ""))
      ? "recorded in Xero as " + xeroNumber + " (sheet/tracker keep " + payload.invoice + "; a voided Xero original permanently holds the plain number)"
      : "";
    var invoiceId = row.xeroId || "";
    var revivePlan = null;
    var reviveNote = "";
    if (!invoiceId) {
      // statuses= spelled out: Xero's default list can omit
      // VOIDED/DELETED records, and those are exactly the ones
      // holding the number hostage.
      var found = xeroApi_("get", "/Invoices?types=ACCREC&statuses=DRAFT,SUBMITTED,AUTHORISED,PAID,VOIDED,DELETED&where=" + encodeURIComponent(xeroWhereEq_("InvoiceNumber", xeroNumber)));
      var plan = xeroClientInvPlan_(found.Invoices || [], xeroKey);
      if (plan.action === "adopt") invoiceId = plan.invoiceId;
      else if (plan.action === "revive") revivePlan = plan;
    }
    if (!invoiceId) {
      var wanted = { Event: [], Client: [] };
      if (payload.event) wanted.Event.push(String(payload.event));
      if (payload.client) wanted.Client.push(String(payload.client));
      var cats = xeroEnsureTracking_(wanted);
      if (!cats) { xeroOutboxUpdate_(row.row, "NEEDS_TRACKING", null, "Xero already has 2 other active tracking categories — a human must free a slot in Xero"); return; }
      var contactId = xeroFindContact_(payload.client, "");
      var salesCode = xeroSalesAccountCode_();
      if (!salesCode) { xeroOutboxUpdate_(row.row, "FAILED", null, "no ACTIVE revenue account in Xero to post sales to — add one in Xero, then set this row back to PENDING"); return; }
      var item = {
        Description: (String(payload.event || "Services") + " — " + String(payload.invoice || "")).slice(0, 4000),
        Quantity: 1, UnitAmount: xeroMoney_(payload.amount), LineAmount: xeroMoney_(payload.amount), AccountCode: salesCode
      };
      var tr = xeroTrackingFor_(cats, String(payload.event || ""), String(payload.client || ""));
      if (tr.length) item.Tracking = tr;
      var cinvBody = {
        Type: "ACCREC", Contact: { ContactID: contactId }, InvoiceNumber: xeroNumber,
        Date: payload.date, DueDate: payload.date, Reference: row.sourceKey, Status: "AUTHORISED",
        LineAmountTypes: "Inclusive", LineItems: [item]
      };
      // The idempotency key hashes the BODY: an identical retry reuses
      // it safely, while a corrected body gets a fresh key (Xero
      // rejects a reused key carrying a different request).
      var cinvPost = function (body) {
        return xeroApi_("post", "/Invoices", body, "tes-cinv-" + xeroHash_(JSON.stringify(body)).slice(0, 24));
      };
      var cinvCreate = function () {
        var made = cinvPost(cinvBody);
        var inv = (made.Invoices || [])[0];
        if (!inv || !inv.InvoiceID) throw new Error("Xero sales invoice create returned no InvoiceID");
        return String(inv.InvoiceID);
      };
      var cinvErrText = function (e) {
        var t = String(e && e.message || e);
        var msgs = [];
        var re = /"Message":\s*"([^"]+)"/g, mm;
        while ((mm = re.exec(t)) && msgs.length < 4) msgs.push(mm[1]);
        return msgs.length ? msgs.join("; ") : t.slice(0, 220);
      };
      var cinvRevive = function (deadId, deadStatus) {
        var errs = [];
        try {
          cinvPost({ InvoiceID: deadId, Status: "DELETED" });
          var nid = cinvCreate();
          return { invoiceId: nid, note: "deleted the " + deadStatus + " Xero invoice (Status=DELETED), then created fresh under the same number" };
        } catch (eA) {
          errs.push("delete+create: " + cinvErrText(eA));
          try {
            var unvoidBody = { InvoiceID: deadId };
            Object.keys(cinvBody).forEach(function (k) { unvoidBody[k] = cinvBody[k]; });
            var unvoided = cinvPost(unvoidBody);
            var uinv = (unvoided.Invoices || [])[0];
            if (!uinv || String(uinv.Status || "").toUpperCase() !== "AUTHORISED") {
              throw new Error("un-void returned status " + String(uinv && uinv.Status || "none"));
            }
            return { invoiceId: deadId, note: "Xero refused to delete the " + deadStatus + " invoice, so it was revived in place (un-voided with corrected content)" };
          } catch (eB) {
            errs.push("un-void: " + cinvErrText(eB));
            try {
              cinvPost({ InvoiceID: deadId, InvoiceNumber: xeroNumber + "-VOID" });
              var nid2 = cinvCreate();
              return { invoiceId: nid2, note: "renamed the " + deadStatus + " Xero invoice to " + xeroNumber + "-VOID, then created fresh under the same number" };
            } catch (eC) {
              errs.push("rename+create: " + cinvErrText(eC));
              throw new Error("Xero will not release invoice number " + xeroNumber + " held by a " +
                deadStatus + " invoice (" + deadId + ") — needs a human in Xero. Attempts: " + errs.join(" | "));
            }
          }
        }
      };
      if (!revivePlan) {
        try {
          invoiceId = cinvCreate();
          xeroOutboxUpdate_(row.row, "PENDING", invoiceId, "sales invoice created in Xero");
        } catch (eCreate) {
          // The lookup can miss VOIDED/DELETED records; Xero's
          // validation error echoes the record holding the number.
          // Revive THAT record instead of failing forever.
          var mId = String(eCreate && eCreate.message || eCreate).match(/"InvoiceID":\s*"([0-9a-fA-F-]{36})"/);
          if (!mId) throw eCreate;
          var rev2 = cinvRevive(mId[1], "VOIDED");
          invoiceId = rev2.invoiceId;
          reviveNote = rev2.note + " (holder found via Xero validation error)";
          xeroOutboxUpdate_(row.row, "PENDING", invoiceId, reviveNote);
        }
      } else {
        // The number is held by a VOIDED/DELETED record. Bismark's
        // order (Dec 11): delete the voided invoice, then create
        // fresh under the same number (cinvRevive fallbacks).
        var rev = cinvRevive(revivePlan.invoiceId, revivePlan.status);
        invoiceId = rev.invoiceId;
        reviveNote = rev.note;
        xeroOutboxUpdate_(row.row, "PENDING", invoiceId, reviveNote);
      }
    }
    if (payload.fileId && !payload.pdfAttached) {
      var aNote = xeroAttachPdf_(invoiceId, payload.fileId);
      if (aNote) xeroOutboxUpdate_(row.row, null, null, "invoice PDF attach: " + aNote);
      else { payload.pdfAttached = true; xeroOutboxSetPayload_(row.row, payload); }
    }
    xeroOutboxUpdate_(row.row, "DONE", invoiceId, "sales invoice recorded in Xero (" + xeroMoney_(payload.amount).toFixed(2) + ")" + (mapNote ? " — " + mapNote : "") + (reviveNote ? " — " + reviveNote : ""));
    return;
  }
  if (row.kind === "CLIENT_INV_PAY") {
    var invRow = null;
    xeroReadOutbox_().forEach(function (r) { if (r.kind === "CLIENT_INV" && r.sourceKey === "CINV|" + invKey) invRow = r; });
    if (!invRow || !invRow.xeroId) {
      // Predates the sync (e.g. INV234): create the sales invoice from
      // the tracker first, then record the payment against it.
      var due = null;
      readInvoicesDue_().forEach(function (r) { if (String(r.invoice).replace(/\s+/g, "") === invKey) due = r; });
      if (!due) { xeroOutboxUpdate_(row.row, "FAILED", null, "no Invoices Due row for " + payload.invoice + " — cannot create it in Xero"); return; }
      var madeRow = xeroOnClientInvoice_({ invoice: due.invoice, client: due.client, event: due.note,
        amount: due.amount, date: due.sent || String(payload.paidDate || ""), fileId: xeroClientFileId_(due.invoice) });
      if (madeRow) xeroProcessClientRow_(madeRow);
      invRow = null;
      xeroReadOutbox_().forEach(function (r) { if (r.kind === "CLIENT_INV" && r.sourceKey === "CINV|" + invKey) invRow = r; });
      if (!invRow || !invRow.xeroId) { xeroOutboxUpdate_(row.row, "PENDING", null, "sales invoice queued first — payment retries next drain"); return; }
    }
    var chk = xeroApi_("get", "/Invoices/" + invRow.xeroId);
    var cur = (chk.Invoices || [])[0];
    if (cur && num_(cur.AmountDue) <= 0) { xeroOutboxUpdate_(row.row, "DONE", invRow.xeroId, "already fully paid in Xero"); return; }
    var bankId = xeroBankAccountId_();
    if (!bankId) { xeroOutboxUpdate_(row.row, "NEEDS_BANK", invRow.xeroId, "no Type=BANK account found in Xero"); return; }
    var payAmt = cur && cur.AmountDue != null ? xeroMoney_(cur.AmountDue) : xeroMoney_(payload.amount);
    var payRes = xeroApi_("put", "/Payments", {
      Invoice: { InvoiceID: invRow.xeroId }, Account: { AccountID: bankId },
      Date: String(payload.paidDate || ""), Amount: payAmt, Reference: row.sourceKey
    }, "tes-cpay-" + xeroHash_(row.sourceKey).slice(0, 24));
    var pay = (payRes.Payments || [])[0];
    if (pay && pay.PaymentID) { payload.paymentId = String(pay.PaymentID); xeroOutboxSetPayload_(row.row, payload); }
    xeroOutboxUpdate_(row.row, "DONE", invRow.xeroId, "payment recorded in Xero (" + payAmt.toFixed(2) + " on " + String(payload.paidDate || "") + ")");
    return;
  }
  if (row.kind === "CLIENT_INV_DELETE") {
    var delRow = null;
    xeroReadOutbox_().forEach(function (r) { if (r.kind === "CLIENT_INV" && r.sourceKey === "CINV|" + invKey) delRow = r; });
    if (!delRow || !delRow.xeroId) { xeroOutboxUpdate_(row.row, "DONE", null, "no Xero sales invoice on file for " + payload.invoice + " — nothing to delete"); return; }
    xeroApi_("post", "/Invoices", { InvoiceID: delRow.xeroId, Status: "VOIDED" }); // AUTHORISED invoices cannot be deleted in Xero — VOIDED is the removal path
    xeroOutboxUpdate_(delRow.row, "REMOVED", delRow.xeroId, "sales invoice VOIDED in Xero (filed in error — invoice was not finished)");
    xeroOutboxUpdate_(row.row, "DONE", delRow.xeroId, "sales invoice deleted in Xero");
    return;
  }
  if (row.kind === "CLIENT_INV_UNPAY") {
    var payRow = null;
    xeroReadOutbox_().forEach(function (r) { if (r.kind === "CLIENT_INV_PAY" && r.sourceKey.indexOf("CINVPAY|" + invKey) === 0) payRow = r; });
    var pp = payRow ? xeroOutboxPayload_(payRow.detail) : null;
    if (!pp || !pp.paymentId) { xeroOutboxUpdate_(row.row, "DONE", null, "no mirrored Xero payment to remove"); return; }
    xeroApi_("delete", "/Payments/" + pp.paymentId);
    xeroOutboxUpdate_(row.row, "DONE", null, "payment removed in Xero (mark-paid undone in the Tower)");
    return;
  }
}

/* =====================================================================
 * APPROVAL-FIRST PIPELINE (Dec 16, 2026, Bismark: "Moving forward
 * everything should be in xero once approved.")
 * Approved items land in Xero at approval, not at payment:
 *  - client invoice in Invoices Due  -> ACCREC + PDF (watcher/backfill)
 *  - client mark-paid                -> payment (creates invoice first
 *                                       if it predates the sync)
 *  - staff invoice generated         -> ACCPAY bill + PDF (billOnly)
 *  - expense approved                -> ACCPAY bill + receipt (billOnly)
 *  - vendor entered                  -> ACCPAY bill (billOnly)
 *  - staff/vendor mark-paid          -> payment against the open bill(s)
 *                                       first; only uncovered lines get
 *                                       a new bill. Never duplicated:
 *                                       SourceKey ledger + Reference
 *                                       adoption + Idempotency-Key.
 * xeroBackfillApproved_() runs inside every drain: anything approved
 * that is missing from the outbox gets queued (self-healing).
 * ===================================================================== */

function xeroClientFileId_(invoice) {
  try {
    var key = String(invoice || "").replace(/[^0-9]/g, "");
    var vals = clientInvoiceLogSheet_().getDataRange().getValues();
    for (var i = 1; i < vals.length; i++) {
      if (String(vals[i][3] || "").replace(/[^0-9]/g, "") === key && vals[i][1]) return String(vals[i][1]);
    }
  } catch (e) { /* PDF is best-effort; the record still lands */ }
  return "";
}

function xeroBackfillApproved_() {
  if (!xeroConfigured_()) return;
  var today = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "yyyy-MM-dd");
  // Client invoices: every tracker row belongs in Xero; Paid rows also
  // get their payment (reviving a "not mirrored" row once the invoice
  // itself exists).
  try {
    readInvoicesDue_().forEach(function (r) {
      if (!r.invoice || !(r.amount > 0)) return;
      xeroOnClientInvoice_({ invoice: r.invoice, client: r.client, event: r.note, amount: r.amount,
        date: r.sent || today, fileId: xeroClientFileId_(r.invoice) });
      if (String(r.status).toLowerCase() === "paid") {
        var invKey = String(r.invoice).replace(/\s+/g, "");
        var payRow = null;
        xeroReadOutbox_().forEach(function (o) {
          if (o.kind === "CLIENT_INV_PAY" && o.sourceKey.indexOf("CINVPAY|" + invKey + "|") === 0) payRow = o;
        });
        if (payRow && payRow.status === "DONE" && String(payRow.detail).indexOf("payment not mirrored") >= 0) {
          xeroOutboxSheet_().getRange(payRow.row, 8).setValue("PENDING");
          SpreadsheetApp.flush();
        } else if (!payRow) {
          xeroOnClientInvoicePaid_({ invoice: r.invoice, client: r.client, amount: r.amount, paidDate: today });
        }
      }
    });
  } catch (e) { /* backfill must never stop the drain */ }
  // Vendors: unpaid = open bill; paid with no outbox row = bill+payment.
  try {
    readVendors_().forEach(function (v) {
      if (!v.vendor || !(v.amount > 0)) return;
      if (!v.paidDate) xeroOnVendorBill_({ row: v.row, vendor: v.vendor, event: v.event, client: v.client, amount: v.amount, dueDate: v.dueDate, note: v.note });
      else xeroOnVendorPaid_({ row: v.row, vendor: v.vendor, event: v.event, client: v.client, amount: v.amount, paidDate: v.paidDate, note: v.note });
    });
  } catch (e) { /* ditto */ }
}

/* Open (billOnly, DONE, not yet paid) bills for a person/vendor. */
function xeroOpenBills_(kinds, matchFn) {
  var paidBillIds = {};
  xeroReadOutbox_().forEach(function (r) {
    var p = xeroOutboxPayload_(r.detail);
    if (p && Array.isArray(p.payBills)) p.payBills.forEach(function (b) { paidBillIds[String(b.xeroId)] = true; });
  });
  return xeroReadOutbox_().filter(function (r) {
    if (kinds.indexOf(r.kind) < 0 || r.status !== "DONE" || !r.xeroId) return false;
    if (paidBillIds[String(r.xeroId)]) return false;
    var p = xeroOutboxPayload_(r.detail);
    return p && p.billOnly && matchFn(p, r);
  });
}

function xeroOnVendorBill_(payload) {
  try {
    if (!xeroConfigured_() || !payload) return;
    var amount = xeroMoney_(payload.amount);
    if (!(amount > 0)) return;
    var key = "VENDORBILL|row" + Number(payload.row) + "|" + xeroHash_(String(payload.vendor) + "|" + amount + "|" + String(payload.event || "")).slice(0, 12);
    xeroEnqueue_("VENDOR_BILL", key, String(payload.vendor || ""), amount, {
      personName: String(payload.vendor || ""), email: "", billOnly: true, vendorRow: Number(payload.row),
      paidDate: String(payload.dueDate || Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "yyyy-MM-dd")),
      lines: [{ shiftId: "vendor-row-" + Number(payload.row), date: String(payload.dueDate || ""),
        event: String(payload.event || ""), job: String(payload.note || ""), client: String(payload.client || ""),
        amount: amount, kind: "vendor", receiptUrl: "" }]
    });
  } catch (e) { /* never break the save */ }
}

function xeroOnStaffInvoice_(payload) {
  try {
    if (!xeroConfigured_() || !payload) return;
    var lines = (payload.lines || []).map(function (l) {
      return { shiftId: String(l.shiftId || ""), date: String(l.date || ""), event: String(l.event || ""),
        job: String(l.job || ""), client: "", amount: xeroMoney_(l.pay), kind: "shift", receiptUrl: "" };
    }).filter(function (l) { return l.amount > 0; });
    if (!lines.length) return;
    var total = lines.reduce(function (a, l) { return a + l.amount; }, 0);
    var key = "STAFFBILL|" + String(payload.number || "").replace(/\s+/g, "");
    xeroEnqueue_("STAFF_BILL", key, String(payload.personName || ""), total, {
      personName: String(payload.personName || ""), email: String(payload.email || ""), billOnly: true,
      paidDate: String(payload.date || Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "yyyy-MM-dd")),
      lines: lines, hasInvoiceDocs: !!payload.fileId,
      invoiceFileIds: payload.fileId ? [String(payload.fileId)] : [], attachedInvoiceIds: []
    });
    xeroDrain_();
  } catch (e) { /* never break invoice generation */ }
}

function xeroOnExpenseApproved_(payload) {
  try {
    if (!xeroConfigured_() || !payload) return;
    var amount = xeroMoney_(payload.amount);
    if (!(amount > 0)) return;
    var key = "EXPENSEBILL|row" + Number(payload.row) + "|" + xeroHash_(String(payload.shiftId || "") + "|" + amount).slice(0, 12);
    xeroEnqueue_("EXPENSE_BILL", key, String(payload.personName || ""), amount, {
      personName: String(payload.personName || ""), email: String(payload.email || ""), billOnly: true,
      paidDate: String(payload.date || Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "yyyy-MM-dd")),
      lines: [{ shiftId: String(payload.shiftId || ""), date: String(payload.date || ""), event: String(payload.event || ""),
        job: String(payload.reason || "Expense"), client: "", amount: amount, kind: "expense",
        receiptUrl: String(payload.receiptUrl || "") }]
    });
    xeroDrain_();
  } catch (e) { /* never break the approval */ }
}

/* Pay already-open bills (approval-first). Returns note text. */
function xeroPayOpenBills_(row, payload) {
  var notes = [];
  var bills = Array.isArray(payload.payBills) ? payload.payBills : [];
  for (var i = 0; i < bills.length; i++) {
    var billId = String(bills[i].xeroId || "");
    if (!billId) continue;
    var chk = xeroApi_("get", "/Invoices/" + billId);
    var cur = (chk.Invoices || [])[0];
    if (!cur || num_(cur.AmountDue) <= 0) { notes.push("open bill already paid in Xero"); continue; }
    var bankId = xeroBankAccountId_();
    if (!bankId) throw new Error("no Type=BANK account in Xero to pay the open bill from");
    var amt = xeroMoney_(cur.AmountDue);
    xeroApi_("put", "/Payments", {
      Invoice: { InvoiceID: billId }, Account: { AccountID: bankId },
      Date: String(payload.paidDate || ""), Amount: amt, Reference: row.sourceKey
    }, "tes-paybill-" + xeroHash_(row.sourceKey + "|" + billId).slice(0, 24));
    notes.push("open bill paid in Xero (" + amt.toFixed(2) + ")");
  }
  return notes;
}
