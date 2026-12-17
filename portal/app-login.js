/* Tessa app — biometric unlock (Face ID / fingerprint) for the portal login.
 *
 * Pattern (Bismark, Dec 3 2026): the staffer signs in ONCE — with email +
 * password, or with Google/Apple (in which case the account password is
 * asked for and verified once, see watchEnrollment). On the phone we then
 * offer to enable Face ID: the credentials
 * are stored in the device Keychain/Keystore through the native
 * NativeBiometric plugin (@capgo/capacitor-native-biometric), protected by
 * the device's biometric lock — they never touch localStorage or the web
 * layer's storage. On later opens, "Unlock with Face ID" on the login
 * screen asks the phone to verify the user, reads the credentials back
 * out of the Keychain, and signs in with them.
 *
 * NO AUTOMATIC UNLOCK (Bismark, Dec 15 2026): he turned Face ID
 * OFF for TES OnSite in iOS Settings and the app still prompted
 * his face at login. Login NEVER starts a biometric scan by
 * itself — cold open and timeout lock land on the plain login
 * screen, manual password entry only. The "Unlock with Face ID"
 * button remains a deliberate tap for anyone who keeps Face ID
 * on; nothing scans without that tap.
 *
 * This file only does anything inside the native app (Capacitor). In a
 * regular browser it stays completely inert. It also only activates after
 * the native plugin ships in a TestFlight / Play build — on the current
 * build 37 there is no plugin, every check below fails soft and the login
 * screen simply shows no Face ID button.
 *
 * Enrollment flag: a plain localStorage marker records THAT this device
 * enrolled (never the credentials themselves — those live only in the
 * Keychain). Signing out does not wipe the enrollment; the next person to
 * sign in with a password on this phone replaces the stored credentials
 * only after their own successful sign-in + opt-in.
 */
/* TES OnSite — PRIVACY COVER for sensitive flows (Bismark, Dec 4 2026).
 *
 * His screenshot: the "Enable Face ID on this phone?" offer floated
 * over his fully visible Tower — signed-in email, payroll card, shift
 * data all readable behind it. His words: "People shouldn't see
 * anything while trying to do Face ID, change password, etc."
 *
 * So every sensitive flow now happens on this cover: a full-viewport,
 * fully OPAQUE black screen (the TES seal centered on it) that sits
 * above EVERYTHING on the page — header, signed-in email badge,
 * payroll numbers, names, shifts — while a sensitive dialog or panel
 * is presented on top of it. The flows covered: the Face ID enable
 * offer, the Face ID enrollment password dialog, the Face ID scan
 * itself (the cover stays underneath the native system scan UI, so a
 * cancelled scan lands back on black, not on data), Change password,
 * Set a password (tower/auth.js), and the first-login forced reset
 * (portal/portal.js). Universal: portal AND Tower pages, app AND
 * desktop — this module is deliberately NOT app-gated.
 *
 * Mechanics: reference-counted show()/hide() so nested holds (the
 * enrollment flow holds the cover from the offer through the scan,
 * while each dialog inside it takes its own hold) stack safely; the
 * cover element leaves the DOM only when the last hold releases, and
 * the page underneath is then exactly as it was. Dialogs/panels mount
 * into stage() — a centered column under the seal — so they paint on
 * the cover by construction, never beside or behind it.
 * Consumers must pair every show() with a hide(). */
(function () {
  var count = 0;
  var el = null;
  var stageEl = null;
  function ensure() {
    if (el) return el;
    el = document.createElement("div");
    el.id = "tesPrivacyCover";
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-modal", "true");
    el.setAttribute("aria-label", "Private verification");
    el.style.cssText = "position:fixed;inset:0;width:100%;height:100%;background:#000;background-color:#000;opacity:1;z-index:9000;display:flex;overflow:auto";
    stageEl = document.createElement("div");
    stageEl.style.cssText = "margin:auto;width:100%;max-width:430px;padding:24px 20px;display:flex;flex-direction:column;align-items:center;gap:16px";
    var seal = document.createElement("img");
    seal.src = "../assets/tes-logo.svg";
    seal.alt = "Travel Event Staffing";
    seal.style.cssText = "width:96px;height:96px";
    stageEl.appendChild(seal);
    el.appendChild(stageEl);
    return el;
  }
  function show() {
    count++;
    if (count === 1) { ensure(); document.body.appendChild(el); }
  }
  function hide() {
    if (count > 0) count--;
    if (count === 0 && el && el.parentNode) el.parentNode.removeChild(el);
  }
  /* The centered column dialogs/panels mount into. Call show() first —
   * stage() alone does not raise the cover. */
  function stage() { ensure(); return stageEl; }
  window.tesPrivacyCover = {
    show: show,
    hide: hide,
    stage: stage,
    isUp: function () { return count > 0; }
  };
})();

/* TES OnSite app — LOCK GATE (Bismark, Dec 3 2026, build-42 correction).
 *
 * What he saw on build 42: tap the app → it walked straight in on the
 * restored Firebase session, portal content on screen, and the Face ID
 * enrollment pop-up appeared over it. His rule: the FIRST thing on a
 * cold open is the LOGIN screen — no content behind it, no enrollment
 * offer on a silent restored session.
 *
 * Route chosen: lock gate with the session kept underneath (this
 * module), NOT clearing the session/Keychain at launch. On a cold open
 * the gate intercepts the first auth event if it carries a restored
 * user and signs that session out BEFORE tower/auth.js renders,
 * routes, or loads anything for it (auth.js asks intercept() first) —
 * so the page settles on its normal signed-out login form: "Unlock
 * with Face ID" (when enrolled), email + password, Google, Apple. Any
 * sign-in that follows is by definition deliberate (the restored
 * session is gone), and auth.js reports it via noteDeliberate(),
 * which lifts the gate for the rest of this app session
 * (sessionStorage flag, read by the enrollment watcher on later
 * pages). The gate itself arms ONLY on this portal page — see the
 * PORTAL ONLY note at the activation site below (Dec 4 2026).
 * Signing out clears the flag, so the next open locks too.
 *
 * Why not the alternatives: keeping the session and merely covering
 * the screen with an overlay still renders/loads signed-in content
 * behind the lock and leaves admin routing + data fetches racing it;
 * wiping stored credentials at launch would kill Face ID unlock, which
 * depends on the Keychain entry surviving. Signing the restored
 * session out is safe because Face ID unlock re-signs-in from the
 * Keychain in one tap, and it makes "deliberate" unambiguous.
 *
 * APP ONLY: every path keys off Capacitor's native-platform check;
 * in a regular browser this module is inert and tower/auth.js's gate
 * calls all return false, so desktop behavior (including its
 * persistent session) is exactly as before. The .app-gate class on
 * <html> (set here and by the inline head script in index.html) keeps
 * #pageMain display:none !important (portal.css) while the gate is up,
 * so not even one frame of content can paint behind the login screen.
 */
(function () {
  var KEY = "tessaAppUnlocked";
  function isApp() {
    var C = window.Capacitor;
    return !!(C && typeof C.isNativePlatform === "function" && C.isNativePlatform());
  }
  function unlockedStored() {
    try { return sessionStorage.getItem(KEY) === "1"; } catch (e) { return false; }
  }
  var active = false;      // gate is up: login/lock screen is showing
  var sawFirst = false;    // first auth event of this page load seen
  var deliberate = false;  // a deliberate sign-in lifted the gate
  /* AUTO FACE ID UNLOCK (Bismark, Dec 4 2026): "Once you have
   * established Face ID, it should be automatic to open with Face
   * ID, and then if not, go to this screen." A login-screen ARRIVAL
   * — a cold open, or the 3-minute timeout lock landing — arms ONE
   * automatic unlock attempt, which the biometric module consumes
   * (consumeAutoUnlock below) when the signed-out auth event lands:
   * the scan starts on its own, and only a failed or cancelled scan
   * leaves him on the full login screen (the manual "Unlock with
   * Face ID" button stays as the retry). A DELIBERATE sign-out is
   * NOT an arrival: it disarms, so the login screen he chose to land
   * on never ambushes him with a scan — the next cold open or lock
   * re-arms. See noteSignedOut for the distinction. */
  var SKIP_KEY = "tessaSkipAutoUnlock";
  var autoUnlockArmed = false;
  /* APP ENTRY ROUTING (Bismark, Dec 4 2026, 4:23 PM field report):
   * "When I launched open the app it brought me back to this page
   * not the homepage." He cold-launched the app and landed signed-in
   * on Money Trackers (tower/trackers.html) — the sub-page he had
   * left open — instead of the Tower homepage. Root cause: the lock
   * gate (the app's front door) arms ONLY on the portal page, and
   * Capacitor's server.url is only the WebView's INITIAL url — when
   * iOS restores the WebView at the page he left, a Tower sub-page
   * loads directly, the gate never arms (by design — see PORTAL
   * ONLY below), tower/auth.js accepts the restored Firebase session
   * in place (it even records it as a "deliberate" sign-in via
   * noteDeliberate), and the only homepage routing in the system
   * (routeAdminFromPortal) lives on the portal page. So a restored
   * sub-page session never passes the door and never goes home.
   *
   * Fix: Tower pages now run an ENTRY CHECK on their first signed-in
   * auth event (tower/auth.js calls TessaAppGate.entryCheck before
   * rendering or loading anything). A page load counts as IN-SESSION
   * — and is left completely alone — when any proof says he arrived
   * from inside the app this session:
   *   1. the sessionStorage unlocked flag (set at the door),
   *   2. a fresh DOOR HANDOFF stamp (localStorage timestamp written
   *      by noteDeliberate on every deliberate sign-in; the door's
   *      own portal→Tower routing lands within seconds of it, while
   *      a cold relaunch is separated from the last sign-in by the
   *      whole time the app was closed), or
   *   3. a document.referrer from one of our own portal/Tower pages
   *      (anchor-tap navigation inside the app).
   * With NO proof, the load is an ENTRY: the page bounces to the
   * portal door — body still locked, no data loaded — where the gate
   * intercepts the restored session, the login / automatic Face ID
   * runs, and the deliberate sign-in that follows routes an admin to
   * tower/index.html and leaves staff on the portal home. In-session
   * navigation is therefore never bounced, and the lock flow is
   * unchanged (lockNow already enters through the same door).
   * APP ONLY: entryCheck keys off the same Capacitor check as the
   * rest of this module — desktop browsers never redirect (a Tower
   * page opened directly on desktop is his to land on). */
  var HANDOFF_KEY = "tessaDoorHandoff";
  var HANDOFF_FRESH_MS = 60 * 1000;
  /* PERSISTENT LAST-ACTIVITY CLOCK (Bismark, Dec 16 2026, 7:05 PM
   * field report): he left the app on Money Trackers, was off the
   * phone for HOURS, and came back still signed in — the 3-minute
   * lock never fired. Root cause: both lock clocks were in-memory
   * only (hiddenAt + the idle setTimeout). iOS suspends/kills the
   * WKWebView process while backgrounded, timers never run, and on
   * restore the page RELOADS with hiddenAt=null and a brand-new
   * 3-minute idle timer — while the sessionStorage unlocked flag
   * and the Firebase session both survive the restore, so every
   * in-session proof still passed and nothing ever locked.
   * Fix by construction: last ACTIVITY is persisted in
   * localStorage (survives process death) and stamped on every
   * tap/key/scroll and on deliberate sign-in — never on page load,
   * navigation, or backgrounding, so neither a reload nor hiding
   * the app can forgive elapsed time. Every authenticated page
   * load, visibility return, pageshow, and focus compares
   * now-minus-stamp against the timeout BEFORE content unlocks
   * (body.locked / app-gate fail closed until auth.js acts, and
   * auth.js asks intercept()/entryCheck() first). A missing stamp
   * with a restored session counts as stale: pre-fix sessions lock
   * exactly once after this ships, then sign-in stamps fresh. */
  var LAST_ACTIVE_KEY = "tessaLastActiveAt";
  var APP_LOCK_TIMEOUT_MS = 3 * 60 * 1000; // THE knob: 3 minutes
  function lockTimeoutMs() {
    // Test-harness override only; production never sets this.
    var o = window.__TESSA_LOCK_TIMEOUT_MS;
    return (typeof o === "number" && o > 0) ? o : APP_LOCK_TIMEOUT_MS;
  }
  var lastStampWrite = 0;
  function stampActivity(force) {
    var now = Date.now();
    if (!force && now - lastStampWrite < 5000) return; // throttle writes
    lastStampWrite = now;
    try { localStorage.setItem(LAST_ACTIVE_KEY, String(now)); } catch (e) { /* ignore */ }
  }
  function activityStale() {
    var t = 0;
    try { t = Number(localStorage.getItem(LAST_ACTIVE_KEY) || 0); } catch (e) { t = 0; }
    if (!(t > 0)) return true; // no stamp: unknown age = stale (see above)
    return (Date.now() - t) >= lockTimeoutMs();
  }
  var entryBounced = false;
  function stampDoorHandoff() {
    try { localStorage.setItem(HANDOFF_KEY, String(Date.now())); } catch (e) { /* ignore */ }
  }
  function doorHandoffFresh() {
    try {
      var t = Number(localStorage.getItem(HANDOFF_KEY) || 0);
      return t > 0 && (Date.now() - t) < HANDOFF_FRESH_MS;
    } catch (e) { return false; }
  }
  function arrivedFromOurPages() {
    try {
      var r = document.referrer || "";
      if (!r) return false;
      var a = document.createElement("a");
      a.href = r;
      if (a.host !== location.host) return false;
      return /\/(portal|tower)\//.test(a.pathname || "");
    } catch (e) { return false; }
  }
  /* PORTAL ONLY (Dec 4 2026, logout-bug fix): the gate arms ONLY on the
   * portal page (window.PORTAL_LOGIN) — the app's front door, and the
   * only page a cold open can land on (capacitor server.url). It must
   * NEVER arm on a Tower page: this module's state resets on every page
   * load and its only cross-page memory is sessionStorage, which iOS
   * WKWebView does not guarantee across full-page navigations. When
   * app-login.js started loading on Tower pages (for Face ID
   * enrollment), a Tower page load that found the flag missing re-armed
   * the gate and intercept() signed out a perfectly valid session that
   * had just routed in from the portal — Bismark landed on the Tower
   * login form despite never signing out. On Tower pages the gate now
   * stays inert: no intercept, no sign-out. (A signed-out Tower page in
   * the app is handled by tower/auth.js bouncing to the portal login —
   * the app never shows the Tower's own login form.) */
  if (isApp() && window.PORTAL_LOGIN && (!unlockedStored() || activityStale())) {
    // Stale activity re-arms the gate even when the unlocked flag
    // survived an iOS WebView restore (Dec 16 2026): clear the flag
    // so intercept() signs the restored session out to the login.
    if (activityStale()) { try { sessionStorage.removeItem(KEY); } catch (e) { /* ignore */ } }
    active = true;
    document.documentElement.classList.add("app-gate");
    // A cold open is an auto-unlock arrival — UNLESS the previous
    // page in this app session was a deliberate sign-out that bounced
    // here (Tower page → portal): that sign-out left a one-shot
    // marker (see noteSignedOut), consumed here. (sessionStorage is
    // the same best-effort cross-page memory the unlocked flag above
    // already relies on; if it doesn't survive the bounce, the worst
    // case is one scan prompt after a Tower sign-out.)
    var skipAuto = false;
    try {
      skipAuto = sessionStorage.getItem(SKIP_KEY) === "1";
      if (skipAuto) sessionStorage.removeItem(SKIP_KEY);
    } catch (e) { /* ignore */ }
    autoUnlockArmed = false; // Dec 15 2026: never auto-scan (see header)
  }
  window.TessaAppGate = {
    /* Called by tower/auth.js on EVERY auth-state event, before it
     * acts on it. Returns true only when the very first event of a
     * cold open carries a restored user: the gate signs that session
     * out and auth.js skips the event entirely (no signed-in render,
     * no admin routing, no towerOnAuth data load). The follow-up null
     * event renders the login form. */
    intercept: function (u) {
      if (!window.PORTAL_LOGIN) return false; // Tower pages: never (see above)
      if (!active || sawFirst) return false;
      sawFirst = true;
      if (!u) return false;
      try {
        var p = firebase.auth().signOut();
        if (p && typeof p.catch === "function") p.catch(function () {});
      } catch (e) { /* the null event still renders the login form */ }
      return true;
    },
    /* Called by tower/auth.js after it acts on a signed-in event that
     * was NOT intercepted. Inside the app that can only be a deliberate
     * sign-in from the lock screen (password form, Face ID unlock, or
     * native Google/Apple) — or, on a Tower page, the live session
     * that arrived through the portal gate this app session (the app
     * cold-opens only on the portal; a Tower page is reachable solely
     * past it). The deliberate flag is recorded ALWAYS, and only the
     * gate-LIFTING side effects are conditional on the gate being
     * armed. Dec 4 2026 (dead "Enable Face ID" tap): this used to
     * early-return when the gate wasn't armed, so the flag could
     * never be (re)set — not after a kick-out + re-sign-in on the
     * portal (gate already lifted, noteSignedOut had cleared the
     * flag), and never on a Tower page (the gate never arms there,
     * and the sessionStorage proof does not always survive the
     * portal→Tower navigation in WKWebView). blocksEnrollment() then
     * stayed true for the rest of the page load and the enrollment
     * watcher silently suppressed the Face ID offer forever — the
     * button Bismark tapped did nothing, on every repeat attempt. */
    noteDeliberate: function () {
      deliberate = true;
      locking = false; // a fresh sign-in re-arms the timeout lock
      try { sessionStorage.setItem(KEY, "1"); } catch (e) { /* ignore */ }
      // Door handoff stamp (entry routing, see above): every
      // deliberate sign-in refreshes it, so the page the door routes
      // to — and any page he reaches in the seconds after — can
      // prove it is in-session rather than a cold WebView restore.
      stampDoorHandoff();
      stampActivity(true); // deliberate sign-in starts the lock clock
      autoUnlockArmed = false; // any pending arrival is over
      // A deliberate sign-in ends the "just signed out on purpose"
      // episode: clear its one-shot marker so it can never suppress
      // the auto-scan on a LATER lock or cold open.
      try { sessionStorage.removeItem(SKIP_KEY); } catch (e) { /* ignore */ }
      if (!active) return;
      active = false;
      document.documentElement.classList.remove("app-gate");
      resetIdleTimer(); // signing in is activity: fresh idle window
    },
    /* Face ID enrollment may be offered only after a deliberate
     * sign-in — never on a restored session. (watchEnrollment's
     * listener runs after auth.js's, so by the time it sees a
     * deliberate sign-in, noteDeliberate has already run.) */
    blocksEnrollment: function () {
      return isApp() && !deliberate && !unlockedStored();
    },
    /* Called on every signed-out auth event (and directly by the
     * enrollment kick-out). Two kinds of arrival at the login screen:
     *  - GATE-initiated (active: the cold-open intercept or the
     *    timeout lock signed the session out): an auto-unlock
     *    arrival. The attempt was armed by whoever raised the gate —
     *    the arm at page load, or lockNow() — and is deliberately
     *    NOT re-armed here: this handler can run more than once for
     *    a single arrival, and a consumed attempt must stay consumed
     *    (a cancelled auto-scan never re-prompts).
     *  - DELIBERATE (the gate had been lifted; the user tapped Sign
     *    out, or the enrollment verification kicked the session
     *    out): disarm, and leave the one-shot marker so that if this
     *    sign-out bounces the app to a fresh portal load (Tower page
     *    → portal), that load doesn't auto-scan either. */
    noteSignedOut: function () {
      deliberate = false;
      try { sessionStorage.removeItem(KEY); } catch (e) { /* ignore */ }
      if (!active) {
        autoUnlockArmed = false;
        try { sessionStorage.setItem(SKIP_KEY, "1"); } catch (e) { /* ignore */ }
      }
    },
    /* The biometric module asks once per signed-out auth event:
     * true exactly once per armed arrival, then disarmed — so a
     * failed or cancelled auto-scan never re-prompts in a loop; the
     * manual "Unlock with Face ID" button is the retry. */
    consumeAutoUnlock: function () {
      // Dec 15 2026: automatic Face ID is OFF for good — login
      // never prompts a face scan on arrival.
      autoUnlockArmed = false;
      return false;
    },
    /* App entry routing (see the APP ENTRY ROUTING note above).
     * Called by tower/auth.js on every auth event on Tower pages,
     * BEFORE it renders, routes, or loads data. Returns true exactly
     * once when this page load is an app ENTRY onto a Tower page
     * with a restored session and no in-session proof: the page
     * bounces to the portal door (auth.js then skips the event, the
     * body stays locked, and towerOnAuth never runs, so the sub-page
     * shows and loads nothing). The portal gate takes it from there:
     * intercept → login / automatic Face ID → deliberate sign-in →
     * admin routed home to tower/index.html, staff stay on the
     * portal home. Returns false — and changes nothing — for:
     * signed-out events (the existing signed-out app bounce in
     * auth.js handles those), the portal page itself (the door),
     * desktop browsers, and any load carrying in-session proof. */
    entryCheck: function (u) {
      if (!u || window.PORTAL_LOGIN || entryBounced) return false;
      if (!isApp()) return false;
      // Stale last-activity beats every in-session proof (Dec 16
      // 2026): a WebView restored hours later onto a Tower sub-page
      // still carries the unlocked flag, but the persisted activity
      // stamp is old, so this load is a lock arrival — bounce to
      // the portal door before anything renders or loads.
      if (!activityStale() && (unlockedStored() || doorHandoffFresh() || arrivedFromOurPages())) return false;
      try { sessionStorage.removeItem(KEY); } catch (e) { /* ignore */ }
      entryBounced = true;
      window.__tessaEntryBounce = true; // observable for tests/diagnostics
      // This bounce is a lock-style arrival at the door, not a
      // deliberate sign-out: clear any stale skip marker so the
      // automatic Face ID scan can run there.
      try { sessionStorage.removeItem(SKIP_KEY); } catch (e) { /* ignore */ }
      location.replace("../portal/");
      return true;
    }
  };

  /* 3-MINUTE TIMEOUT LOCK (Bismark, Dec 4 2026 — refines this
   * morning's lock-on-every-foregrounding): the first cut locked the
   * app on ANY return from the background, which punished quick
   * trips (check a text, come back, full login again). His refined
   * rule: the lock is a TIMEOUT, not a tripwire. Two clocks, one
   * constant (APP_LOCK_TIMEOUT_MS below — the single knob):
   *  - ABSENCE: the app is backgrounded (page hidden) for 3 minutes
   *    or more → it locks when he comes back. Under 3 minutes away →
   *    straight back in, no lock, no login screen.
   *  - IDLE: the app sits open in the foreground with no interaction
   *    (no tap, key, or scroll) for 3 minutes → it locks in place.
   * Interaction resets the idle clock, and so does a deliberate
   * sign-in (signing in is activity). While backgrounded the idle
   * clock is paused — the absence clock governs that stretch, and
   * returning starts a fresh idle window.
   *
   * Signal for background/foreground: @capacitor/app is NOT among
   * the plugins registered in build 43 (registered: AdMob,
   * Geolocation, PushNotifications, NativeBiometric, SocialLogin),
   * so there is no App plugin appStateChange/resume event to listen
   * to. The WebView-level signal is visibilitychange: the page goes
   * hidden when the app backgrounds and visible when it foregrounds.
   * (pageshow is deliberately NOT used: a persisted pageshow also
   * fires on in-session back/forward restores, and in-session
   * portal<->Tower navigation must never re-lock.)
   *
   * The lock itself is the existing one:
   *  - on the PORTAL page (the front door): re-arm the gate in place
   *    and sign the session out — auth.js renders the login form, the
   *    .app-gate class hides #pageMain until a deliberate sign-in
   *    lifts it via noteDeliberate(). No reload, no restart.
   *  - on a TOWER page: clear the unlocked flag and go to the portal;
   *    the portal's cold-open gate arms on arrival (flag gone) and
   *    intercepts/signs out the restored session there, landing on
   *    the app login — the Tower login form never appears.
   * Keychain/Face ID credentials are never touched, so "Unlock with
   * Face ID" works immediately after the lock. Signed-out locks are
   * a no-op (already at a login screen). Browsers: isApp() gates
   * everything, desktop is unaffected. */
  // APP_LOCK_TIMEOUT_MS / lockTimeoutMs() are defined with the
  // persistent activity clock above (the gate needs them at load).
  var hiddenAt = null;   // Date.now() when the page last went hidden
  var idleTimer = null;  // pending foreground-idle lock
  function currentUserOrNull() {
    try {
      if (!window.firebase || !firebase.auth || !firebase.apps || !firebase.apps.length) return null;
      return firebase.auth().currentUser;
    } catch (e) { return null; }
  }
  var locking = false;
  function lockNow() {
    if (!isApp() || locking) return;
    if (!currentUserOrNull()) return;
    locking = true;
    // Cover synchronously, before any navigation, so a return from
    // the background never paints signed-in content for a frame.
    if (!window.PORTAL_LOGIN && window.tesPrivacyCover) {
      try { window.tesPrivacyCover.show(); } catch (e) { /* ignore */ }
    }
    deliberate = false;
    try { sessionStorage.removeItem(KEY); } catch (e) { /* ignore */ }
    if (window.PORTAL_LOGIN) {
      active = true;
      sawFirst = true; // intercept() is for cold opens; we sign out directly here
      autoUnlockArmed = false; // Dec 15 2026: lock lands on plain login, no scan
      document.documentElement.classList.add("app-gate");
      try {
        var p = firebase.auth().signOut();
        if (p && typeof p.catch === "function") p.catch(function () {});
      } catch (e) { /* the login form still renders on the null event */ }
    } else {
      window.__tessaForegroundLock = true; // observable for tests/diagnostics
      // The portal load this lands on is a lock arrival: clear any
      // stale deliberate-sign-out marker so it can't suppress the
      // auto-scan there (the gate arms on that load with no marker).
      try { sessionStorage.removeItem(SKIP_KEY); } catch (e) { /* ignore */ }
      location.replace("../portal/");
    }
  }
  function resetIdleTimer() {
    if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
    if (!isApp()) return;
    idleTimer = setTimeout(function () { idleTimer = null; lockNow(); }, lockTimeoutMs());
  }
  // Any tap, key, or scroll counts as activity: it resets the idle
  // timer AND stamps the persistent activity clock. (Registered on
  // both document and window: events bubble through both, and a
  // double reset is harmless; stamping is throttled.)
  function onActivity() { stampActivity(false); resetIdleTimer(); }
  ["pointerdown", "keydown", "scroll", "touchstart"].forEach(function (evName) {
    document.addEventListener(evName, onActivity, { passive: true });
    window.addEventListener(evName, onActivity, { passive: true });
  });
  /* The by-construction stale check (Dec 16 2026): whatever iOS
   * did to timers/process while away, the persisted stamp tells
   * the truth on return. Runs on visibility return, pageshow
   * (bfcache/WebView restore), focus, and a 15s tick (foreground
   * idle even if the one-shot timer was throttled). Only locks a
   * session that exists — signed-out pages are already at login.
   * Deliberately NOT stamped here or on hide/pagehide: background
   * time must count against the clock, never reset it. */
  function checkStaleAndLock() {
    if (!isApp() || locking) return;
    if (!activityStale()) return;
    if (currentUserOrNull() || deliberate || unlockedStored()) lockNow();
  }
  document.addEventListener("visibilitychange", function () {
    if (document.hidden) {
      hiddenAt = Date.now();
      if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; } // absence clock takes over
      return;
    }
    var awayMs = hiddenAt === null ? 0 : Date.now() - hiddenAt;
    hiddenAt = null;
    if (awayMs >= lockTimeoutMs() || activityStale()) checkStaleAndLock();
    else resetIdleTimer(); // quick trip: fresh foreground idle window
  });
  window.addEventListener("pageshow", checkStaleAndLock);
  window.addEventListener("focus", checkStaleAndLock);
  setInterval(checkStaleAndLock, 15000);
  resetIdleTimer(); // the foreground idle clock runs from page load
})();

(function () {
  var SERVER = "tessa.traveleventstaffing.com";
  var FLAG = "tessaBioEnrolled";
  /* OPT-IN ONLY (Bismark, Dec 15 2026, second report): Face ID off in
   * iOS Settings still prompted. Remaining paths were ours: the silent
   * Keychain credential refresh after every password sign-in (a
   * biometric-protected Keychain write can scan), and any plugin call
   * made before the user ever approved Face ID in-app. By construction
   * now: NO native biometric plugin call of any kind — no isAvailable,
   * no verifyIdentity, no get/setCredentials — unless the user tapped
   * "Enable Face ID" in this app (tessaBioOptIn). Legacy enrolled
   * devices without that flag are treated as OFF: no unlock button, no
   * silent refresh, no offer. Declining the offer is permanent. */
  var OPTIN = "tessaBioOptIn";
  var DECLINED = "tessaBioDeclined";
  function bioOptIn() { try { return localStorage.getItem(OPTIN) === "1"; } catch (e) { return false; } }
  function bioDeclined() { try { return localStorage.getItem(DECLINED) === "1"; } catch (e) { return false; } }
  var enrollmentApproved = false; // set only by the Enable tap, this session

  function plugin() {
    if (!bioOptIn() && !enrollmentApproved) return null; // never touch the plugin unapproved
    var C = window.Capacitor;
    if (!C || typeof C.isNativePlatform !== "function" || !C.isNativePlatform()) return null;
    return (C.Plugins && C.Plugins.NativeBiometric) || null;
  }
  function nativeApp() {
    var C = window.Capacitor;
    return !!(C && typeof C.isNativePlatform === "function" && C.isNativePlatform());
  }
  function platform() {
    var C = window.Capacitor;
    return (C && typeof C.getPlatform === "function" && C.getPlatform()) || "";
  }
  function enrolled() {
    try { return localStorage.getItem(FLAG) === "1"; } catch (e) { return false; }
  }
  function setEnrolled(v) {
    try {
      if (v) localStorage.setItem(FLAG, "1"); else localStorage.removeItem(FLAG);
    } catch (e) { /* private mode etc. — enrollment just won't persist */ }
  }
  async function available(p) {
    try {
      var r = await p.isAvailable();
      return !!(r && r.isAvailable);
    } catch (e) { return false; }
  }

  /* One unlock attempt — the exact sequence the manual button has
   * always run: privacy cover up → native verifyIdentity scan → read
   * the Keychain credentials → sign in. Shared by the "Unlock with
   * Face ID" button and the AUTOMATIC attempt on a login-screen
   * arrival (maybeAutoUnlock below), so the two can never drift
   * apart. Re-entry guarded: a manual tap during an in-flight
   * attempt (e.g. the automatic one) is ignored instead of stacking
   * a second scan on top of it. */
  var unlockInFlight = false;
  var lastUnlockErrEl = null; // err element from the latest mountUnlockButton
  async function attemptUnlock(errEl) {
    if (unlockInFlight) return;
    var p = plugin();
    if (!p || !enrolled()) return;
    unlockInFlight = true;
    // Privacy cover (Dec 4 2026): the Face ID scan is a sensitive
    // flow — the opaque cover is up underneath the native scan UI
    // for its whole duration, and lifts when the flow ends. During
    // an AUTOMATIC attempt this is also what guarantees the
    // login-first rule: the scan runs over black, never over content.
    var cover = window.tesPrivacyCover;
    if (cover) cover.show();
    try {
      // EXPLICIT SCAN FIRST, on every platform (Dec 4 2026, his
      // 8:48 AM field report): this used to skip verifyIdentity on
      // iOS, relying on the Keychain read itself to present the
      // Face ID prompt — in practice he never saw the system scan
      // at all, just a pop-up and then nothing. The sequence is
      // now always: verifyIdentity (the real iOS/Android biometric
      // UI plays, with its success confirmation) → read the stored
      // credentials → sign in. If the scan is cancelled or fails,
      // no credentials are read and no sign-in is attempted.
      await p.verifyIdentity({
        reason: "Sign in to TES OnSite",
        title: "Biometric sign-in",
        subtitle: "TES OnSite — Travel Event Staffing",
        description: "Verify it's you to sign in"
      });
      var creds = await p.getCredentials({ server: SERVER });
      if (!creds || !creds.username || !creds.password) throw new Error("no-credentials");
      await firebase.auth().signInWithEmailAndPassword(creds.username, creds.password);
    } catch (e) {
      if (e && e.message === "no-credentials") setEnrolled(false);
      if (errEl) {
        errEl.textContent = (e && (e.code || "").indexOf("auth/") === 0)
          ? "Face ID sign-in didn't match your current password — sign in with your password once, and Face ID will update itself."
          : "Biometric sign-in was cancelled or didn't match — sign in with your password instead.";
      }
    } finally {
      if (cover) cover.hide();
      unlockInFlight = false;
    }
  }

  /* AUTOMATIC FACE ID ON ARRIVAL (Bismark, Dec 4 2026): "Once you
   * have established Face ID, it should be automatic to open with
   * Face ID, and then if not, go to this screen." Called by
   * watchEnrollment on every signed-out auth event — tower/auth.js's
   * listener is registered before this module's, so the login screen
   * (with the manual unlock button) is already rendered by the time
   * this runs; the attempt raises the privacy cover before the scan,
   * so what's visible during it is black + the system scan UI, and a
   * failed/cancelled scan simply leaves the login screen in place.
   * The GATE decides whether this arrival auto-scans at all
   * (consumeAutoUnlock: cold opens and timeout-lock landings yes, a
   * deliberate sign-out no) and answers true exactly once per
   * arrival, so there is never a prompt loop. Not enrolled, no
   * plugin, or biometrics unavailable: nothing happens — the login
   * screen is just there, exactly as before this feature. Platform-
   * neutral: the same plugin and the same code path serve iOS Face
   * ID and Android fingerprint/face unlock. */
  async function maybeAutoUnlock() {
    return; // Dec 15 2026: no automatic biometric prompt, ever.
    try {
      if (!window.TessaAppGate || !window.TessaAppGate.consumeAutoUnlock()) return;
      var p = plugin();
      if (!p || !enrolled()) return;
      if (!(await available(p))) return;
      await attemptUnlock(lastUnlockErrEl);
    } catch (e) { /* auto-scan is a convenience — the manual button still works */ }
  }

  /* Called by tower/auth.js after the login form renders (signed-out).
   * Adds the "Unlock with Face ID" button only when this device has
   * enrolled credentials and the native plugin is present. */
  async function mountUnlockButton(container, errEl) {
   try {
    var p = plugin();
    if (!p || !container || !enrolled()) return;
    if (!(await available(p))) return;
    // Re-check enrollment in case the flag survived a plugin-less build.
    lastUnlockErrEl = errEl;
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "ghost";
    btn.style.padding = "12px";
    btn.style.width = "100%";
    btn.textContent = platform() === "android" ? "Unlock with fingerprint / Face ID" : "Unlock with Face ID";
    btn.onclick = function () {
      if (errEl) errEl.textContent = "";
      attemptUnlock(errEl);
    };
    container.appendChild(btn);
   } catch (e) { /* plugin/DOM hiccup — the password form still works */ }
  }

  /* Existing-password ask for Face ID enrollment (Dec 4 2026): this
   * used to be a browser prompt() — which displays the typed password
   * IN PLAIN TEXT (Bismark's screenshot). Never again: an in-page
   * dialog with a MASKED field and an eye toggle. This asks for the
   * EXISTING password (verified against the account before anything
   * is stored), so: no confirmation field — masked + eye only. The
   * password RULES are shown under the field as a live checklist
   * (Dec 4 2026: "Also doesn't show the rules for the password") via
   * the shared helper in tower/auth.js (tesAttachPasswordRules,
   * display-only mode — identical rendering to the set/change
   * flows), but they do NOT gate Save: this is an existing password,
   * possibly older than the rules, and what gates here is the
   * password being CORRECT (reauthentication). The dialog itself
   * just resolves the typed value, or null on Cancel / empty submit.
   * What null MEANS is the caller's business — and for the enrollment
   * caller it means the verification was refused, which ends the
   * session (see enrollmentKickOut in watchEnrollment). `note` is an
   * optional plain-words line shown above the field (used for the
   * one retry after a wrong password). */
  function askExistingPassword(label, note) {
    return new Promise(function (resolve) {
      // Privacy cover (Dec 4 2026): the card mounts ON the opaque
      // cover — the old version floated over a translucent dim of the
      // live page, leaving payroll/names readable behind it. The
      // dialog takes its own cover hold; the enrollment flow holds
      // another across the whole verification, so the cover never
      // dips between the offer, this dialog, and the scan.
      var cover = window.tesPrivacyCover;
      if (cover) cover.show();
      var card = document.createElement("div");
      card.style.cssText = "background:#131313;border:1px solid #7a5f24;border-radius:14px;padding:18px;max-width:360px;width:100%;display:grid;gap:10px";
      var text = document.createElement("div");
      text.style.cssText = "font-size:.95rem;color:#f2f2f2";
      text.textContent = "Enter your TES OnSite account password once, so " + label + " can store it safely on this phone:";
      card.appendChild(text);
      if (note) {
        var noteEl = document.createElement("div");
        noteEl.style.cssText = "font-size:.9rem;color:#e8b64c";
        noteEl.textContent = note;
        card.appendChild(noteEl);
      }
      var wrap = document.createElement("span");
      wrap.style.cssText = "position:relative;display:block";
      var input = document.createElement("input");
      input.type = "text";
      input.style.webkitTextSecurity = "disc"; // masked, but iOS credential manager never sees a password field
      input.autocomplete = "off";
      input.setAttribute("autocapitalize", "none"); input.setAttribute("autocorrect", "off"); input.spellcheck = false;
      input.placeholder = "Your current password";
      input.style.cssText = "width:100%;padding:12px;padding-right:42px;font-size:16px";
      var eye = document.createElement("button");
      eye.type = "button";
      eye.textContent = "👁";
      eye.setAttribute("aria-label", "Show or hide password");
      eye.title = "Show / hide password";
      eye.style.cssText = "position:absolute;right:4px;top:50%;transform:translateY(-50%);background:none;border:none;cursor:pointer;font-size:1.05rem;padding:6px;color:#f2f2f2";
      eye.onclick = function () {
        var show = input.style.webkitTextSecurity === "disc";
        input.style.webkitTextSecurity = show ? "none" : "disc";
        eye.style.opacity = show ? "0.45" : "1";
        input.focus();
      };
      wrap.appendChild(input);
      wrap.appendChild(eye);
      var rulesBox = document.createElement("div");
      rulesBox.style.cssText = "display:grid;gap:2px";
      var row = document.createElement("div");
      row.style.cssText = "display:flex;gap:8px";
      var ok = document.createElement("button");
      ok.type = "button";
      ok.textContent = "Save";
      ok.style.cssText = "flex:1;padding:12px";
      var cancel = document.createElement("button");
      cancel.type = "button";
      cancel.className = "ghost";
      cancel.textContent = "Cancel";
      cancel.style.cssText = "flex:1;padding:12px";
      row.appendChild(ok);
      row.appendChild(cancel);
      card.appendChild(wrap);
      card.appendChild(rulesBox);
      card.appendChild(row);
      if (cover) cover.stage().appendChild(card);
      else {
        // Fallback only (the cover module lives in this same file):
        // a fully OPAQUE fixed shell — never a translucent dim.
        var shell = document.createElement("div");
        shell.style.cssText = "position:fixed;inset:0;background:#000;background-color:#000;z-index:9000;display:flex;align-items:center;justify-content:center;padding:20px";
        shell.appendChild(card);
        document.body.appendChild(shell);
        card.__tesShell = shell;
      }
      // Live rules checklist, display-only (see the header comment):
      // same helper + rendering as Set/Change password, but Save is
      // never disabled by it — reauthentication is the gate here.
      // auth.js loads after this file but long before any dialog can
      // open; if the helper is somehow absent the dialog still works.
      if (window.tesAttachPasswordRules) {
        window.tesAttachPasswordRules({ pw: input, container: rulesBox, displayOnly: true });
      }
      var done = function (v) {
        if (card.__tesShell) card.__tesShell.remove();
        card.remove();
        if (cover) cover.hide();
        resolve(v);
      };
      cancel.onclick = function () { done(null); };
      ok.onclick = function () { done(input.value || null); };
      input.addEventListener("keydown", function (ev) { if (ev.key === "Enter") { ev.preventDefault(); done(input.value || null); } });
      setTimeout(function () { try { input.focus(); } catch (e) { /* ignore */ } }, 50);
    });
  }

  /* Enrollment (widened Dec 3 2026, per Bismark's build-38 test): offered
   * after ANY successful sign-in inside the app — password, Google, or
   * Apple — not just password sign-ins. tower/auth.js stashes the just-used
   * credentials in window.__tessaPendingCreds during an email/password
   * sign-in; those are stored directly. After a Google/Apple sign-in there
   * are no pending credentials, so the user is asked for their account
   * password ONCE and it is verified against the same signed-in account
   * (reauthenticateWithCredential) before being stored — Face ID unlock
   * itself still signs in with email+password from the Keychain, so an
   * account with no password provider can't enroll (the alert says how to
   * set one). Already-enrolled devices silently refresh stored credentials
   * when a password sign-in supplies new ones. The offer is made at most
   * once per app session (sessionStorage) so it never nags. The password
   * ask itself is a verification gate, not an opt-out: cancelling it, or
   * failing it twice, signs the user out (Dec 4 2026 — enrollmentKickOut
   * below). Verification has TWO steps, both mandatory before anything
   * is stored: the password reauthenticates, then the native biometric
   * scan must actually complete (verifyIdentity — the real system Face
   * ID UI, per his 8:48 AM report that enrollment never showed it); a
   * cancelled/failed scan signs him out the same way. */
  function offeredThisSession() {
    try { return sessionStorage.getItem("tessaBioOffered") === "1"; } catch (e) { return false; }
  }
  function markOffered() {
    try { sessionStorage.setItem("tessaBioOffered", "1"); } catch (e) { /* ignore */ }
  }
  function clearOffered() {
    try { sessionStorage.removeItem("tessaBioOffered"); } catch (e) { /* ignore */ }
  }
  /* The "Enable Face ID?" offer (Dec 4 2026): this was a
   * window.confirm() floating over the fully visible signed-in page —
   * Bismark's screenshot showed his email, payroll card and shift
   * data readable behind it ("People shouldn't see anything while
   * trying to do Face ID, change password, etc."). It is now an
   * in-page dialog mounted on the opaque privacy cover, like the
   * enrollment password dialog. Resolves true (enable) / false (not
   * now). Declining the OFFER itself still never signs anyone out —
   * the kick-out rule starts only once he accepts and the
   * verification dialog opens (see enrollmentKickOut). Takes its own
   * cover hold; watchEnrollment holds another across the whole flow,
   * so the cover stays up through the dialog and the scan. */
  function askEnableBiometric(label) {
    return new Promise(function (resolve) {
      var cover = window.tesPrivacyCover;
      if (cover) cover.show();
      var card = document.createElement("div");
      card.style.cssText = "background:#131313;border:1px solid #7a5f24;border-radius:14px;padding:18px;max-width:360px;width:100%;display:grid;gap:10px";
      var text = document.createElement("div");
      text.style.cssText = "font-size:.95rem;color:#f2f2f2";
      text.textContent = "Enable " + label + " on this phone? Next time you can sign in to TES OnSite with " + label + " instead of typing your password.";
      card.appendChild(text);
      var row = document.createElement("div");
      row.style.cssText = "display:flex;gap:8px";
      var ok = document.createElement("button");
      ok.type = "button";
      ok.textContent = "Enable " + label;
      ok.style.cssText = "flex:1;padding:12px";
      var cancel = document.createElement("button");
      cancel.type = "button";
      cancel.className = "ghost";
      cancel.textContent = "Not now";
      cancel.style.cssText = "flex:1;padding:12px";
      row.appendChild(ok);
      row.appendChild(cancel);
      card.appendChild(row);
      if (cover) cover.stage().appendChild(card);
      else {
        var shell = document.createElement("div");
        shell.style.cssText = "position:fixed;inset:0;background:#000;background-color:#000;z-index:9000;display:flex;align-items:center;justify-content:center;padding:20px";
        shell.appendChild(card);
        document.body.appendChild(shell);
        card.__tesShell = shell;
      }
      var done = function (v) {
        if (card.__tesShell) card.__tesShell.remove();
        card.remove();
        if (cover) cover.hide();
        resolve(v);
      };
      ok.onclick = function () { done(true); };
      cancel.onclick = function () { done(false); };
    });
  }

  /* ENROLLMENT VERIFICATION KICK-OUT (Bismark, Dec 4 2026): he
   * cancelled the enrollment password dialog and the app left him
   * signed in at the Tower — "It still let me in. It should have
   * kicked me out." In his model that dialog is a VERIFICATION step,
   * not an optional extra: no verification, no entry. So in the
   * enrollment flow ONLY:
   *  - Cancel / empty submit / any dismissal of the password dialog
   *    ends the session (sign out → app login screen).
   *  - A wrong password (reauthentication fails) gets ONE retry
   *    inside the dialog; a second failure — or cancelling the
   *    retry — also ends the session, after a plain-words message.
   *  - The biometric scan that follows the password (verifyIdentity)
   *    is part of the same verification: cancelled or failed → the
   *    same sign-out, after a plain-words message.
   * Signing out is all it takes to land on the app login: on the
   * portal the null auth event renders the login form, and on a
   * Tower page tower/auth.js bounces a signed-out app page to the
   * portal login (the Tower's own login form never shows in the
   * app). The offered-flag is cleared so the next deliberate
   * sign-in offers the verification again — the escape hatch is
   * declining the "Enable Face ID?" offer itself, BEFORE the
   * verification dialog opens; once he says yes to enabling, the
   * password must verify or he's out.
   * SCOPE GUARD: this applies ONLY to this enrollment verification
   * dialog. Cancelling Change password / Set password / any other
   * dialog still never signs anyone out (his earlier ruling), and
   * desktop never reaches here (no plugin → no enrollment). */
  async function enrollmentKickOut() {
    clearOffered();
    try { if (window.TessaAppGate) window.TessaAppGate.noteSignedOut(); } catch (e) { /* ignore */ }
    try { await firebase.auth().signOut(); } catch (e) { /* the login form / portal bounce still follows */ }
  }
  /* SETTLE DELAY (Dec 3 2026, build-42 crash fix): Bismark reported the
   * app crashing right AFTER sign-in. The post-sign-in sequence on
   * build 42 was: auth.js's listener routes the admin portal→Tower
   * (location.replace, same tick as the auth event) while THIS watcher —
   * a second listener on the same event — immediately called the
   * native biometric plugin and presented window.confirm() into a
   * WebView whose page was mid-teardown. A native-bridge call / JS
   * dialog racing page navigation is the crash vector with evidence
   * behind it (it also explains the enrollment pop-up appearing over
   * content it should never have touched). The native plugins
   * themselves check out: NativeBiometric.isAvailable is plain
   * LAContext evaluation, and SocialLogin.initialize no-ops safely when
   * a client ID is absent. So enrollment is now LAZY: it waits for the
   * signed-in UI to fully settle, re-verifies the session and the
   * navigation state, and only then touches the plugin or any dialog.
   * If the page navigated (admin → Tower), this context is gone or
   * the flag below is set, and the offer simply happens on the Tower
   * page instead (app-login.js loads there too, and by then the UI
   * has settled). The whole callback is wrapped so no rejection from
   * it can escape into the bridge as an unhandled rejection. */
  var ENROLL_SETTLE_MS = 1500;
  function watchEnrollment() {
    if (!window.firebase || !firebase.auth) return;
    firebase.auth().onAuthStateChanged(async function (u) {
      try {
        var pending = window.__tessaPendingCreds;
        window.__tessaPendingCreds = null;
        if (!u) {
          if (window.TessaAppGate) window.TessaAppGate.noteSignedOut();
          // Auto Face ID (Dec 4 2026): this signed-out event is a
          // login-screen arrival — noteSignedOut (just above) has
          // recorded whether it auto-scans, and maybeAutoUnlock
          // consumes that decision exactly once.
          maybeAutoUnlock();
          return;
        }
        // Lock gate: never offer enrollment on a silent restored session —
        // only after a deliberate sign-in from the app's login screen.
        // Listener order vs tower/auth.js isn't guaranteed, and auth.js is
        // what notes a sign-in as deliberate — so when the gate appears to
        // block, give it a beat and re-check once before deciding.
        if (window.TessaAppGate && window.TessaAppGate.blocksEnrollment()) {
          await new Promise(function (r) { setTimeout(r, 50); });
          if (window.TessaAppGate.blocksEnrollment()) return;
        }
        // Settle: let routing/rendering finish before any plugin call.
        await new Promise(function (r) { setTimeout(r, ENROLL_SETTLE_MS); });
        // Bail if anything changed during the settle: the admin route
        // to the Tower fired (page is being torn down — no plugin, no
        // dialog), the session ended or switched, or the gate closed.
        if (window.__tessaNavigatingToTower) return;
        var cur = null;
        try { cur = firebase.auth().currentUser; } catch (e) { return; }
        if (!cur || cur.uid !== u.uid) return;
        if (window.TessaAppGate && window.TessaAppGate.blocksEnrollment()) return;
        if (!nativeApp()) return;
        if (bioDeclined()) return;
        /* NO SELF-LOADING FACE ID (Bismark, Dec 15 2026, third report:
         * "It's still self loading"). The enrollment OFFER itself was
         * auto-popping after sign-in for anyone not flagged enrolled —
         * a Face ID dialog loading itself. Removed: nothing biometric
         * loads, offers, or prompts on its own, ever. Only a device
         * that already approved Face ID in-app (tessaBioOptIn) keeps
         * the manual Unlock button; everyone else gets plain password
         * login, full stop. */
        if (!bioOptIn()) return;
        var label = platform() === "android" ? "fingerprint / face unlock" : "Face ID";
        if (enrolled()) {
          var p = plugin();
          if (!p) return;
          if (pending && pending.email && pending.pass) {
            await p.setCredentials({ username: pending.email, password: pending.pass, server: SERVER });
          }
          return;
        }
        if (offeredThisSession()) return;
        markOffered();
        // PRIVACY COVER (Dec 4 2026): held across the WHOLE
        // verification — the offer, the password dialog, and the
        // native scan — so at no point is the signed-in page (email,
        // payroll, shifts) visible behind any of it. Each dialog
        // takes its own nested hold as well; this umbrella hold is
        // what keeps the cover in place underneath the system scan
        // UI and in the gaps between steps. Released in the finally,
        // on every path: decline, kick-out, failure, success.
        window.tesPrivacyCover.show();
        try {
          if (!(await askEnableBiometric(label))) {
            try { localStorage.setItem(DECLINED, "1"); } catch (e) {}
            return; // declined — permanent, never a sign-out, never re-offered
          }
          enrollmentApproved = true; // the ONLY door to the plugin
          var p = plugin();
          if (!p || !(await available(p))) {
            enrollmentApproved = false;
            try { localStorage.setItem(DECLINED, "1"); } catch (e) {}
            window.alert(label + " is turned off for TES OnSite in your phone Settings, so it was not enabled. You stay signed in — just use your password.");
            return;
          }
          var email = u.email || (pending && pending.email);
          var pass = pending && pending.pass;
          if (!email) return;
          if (!pass) {
            pass = await askExistingPassword(label);
            // Cancel / empty / dismissed = verification refused → out
            // (see enrollmentKickOut). NOT a silent return anymore.
            if (!pass) { await enrollmentKickOut(); return; }
            var verified = false;
            for (var attempt = 1; attempt <= 2 && !verified; attempt++) {
              try {
                var cred = firebase.auth.EmailAuthProvider.credential(email, pass);
                await u.reauthenticateWithCredential(cred);
                verified = true;
              } catch (e) {
                if (attempt === 1) {
                  // ONE retry, inside the dialog, with the failure
                  // stated in plain words. Cancelling the retry is a
                  // refusal too → out.
                  pass = await askExistingPassword(label, "That password didn't match this account. One more try — if it doesn't verify, you'll be signed out.");
                  if (!pass) { await enrollmentKickOut(); return; }
                }
              }
            }
            if (!verified) {
              window.alert("That password didn't verify against this account, so " + label + " wasn't enabled — and you've been signed out. Sign back in to try again. If your account doesn't have a password yet, sign in, use the Set/Change password button first, then enable " + label + ".");
              await enrollmentKickOut();
              return;
            }
          }
          // ENROLLMENT SCAN (Dec 4 2026, his 8:48 AM field report):
          // the password verified, but no Face ID ever appeared — "the
          // screen recognition was just a pop up — nothing happened
          // like with other apps where it shows and sounds when you
          // use face recognition." Enrollment now PROVES the biometric
          // works before anything is stored: the native verifyIdentity
          // presents the real system scan (animation + success
          // confirmation), and only on success do the credentials go
          // into the Keychain. A cancelled/failed scan is verification
          // not completed — the same kick-out as cancelling the
          // password dialog (his 8:32 ruling). This sits on the shared
          // tail of BOTH first-time enrollment paths (password-dialog
          // verified above, and pending credentials from a password
          // sign-in); the already-enrolled silent refresh returned
          // earlier and never prompts a scan. The privacy cover stays
          // up underneath the scan (the umbrella hold above).
          try {
            await p.verifyIdentity({
              reason: "Enable " + label + " for TES OnSite",
              title: "Biometric sign-in",
              subtitle: "TES OnSite — Travel Event Staffing",
              description: "Verify it's you to enable " + label
            });
          } catch (e) {
            enrollmentApproved = false;
            try { localStorage.setItem(DECLINED, "1"); } catch (e2) {}
            window.alert(label + " wasn't completed, so it wasn't enabled. You stay signed in — just use your password.");
            return;
          }
          await p.setCredentials({ username: email, password: pass, server: SERVER });
          setEnrolled(true);
          try { localStorage.setItem(OPTIN, "1"); } catch (e) {}
        } finally {
          window.tesPrivacyCover.hide();
        }
      } catch (e) { /* declined or unavailable — sign-in still worked */ }
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", watchEnrollment);
  else watchEnrollment();

  window.TessaAppLogin = { mountUnlockButton: mountUnlockButton };
})();

/* Tessa app — NATIVE Google / Apple sign-in (staged Dec 3 2026).
 *
 * Why this exists: inside the Capacitor app, Firebase's web flows cannot
 * work. signInWithPopup opens the Firebase auth handler with window.open,
 * which iOS hands to the external browser; the signInWithRedirect fallback
 * navigates the WebView to firebaseapp.com / accounts.google.com, and
 * because capacitor.config.json has no server.allowNavigation for those
 * hosts, iOS ejects those navigations to the external browser too. Either
 * way the OAuth round-trip can never post back into the app's WebView, so
 * the user lands in Chrome/Safari (on whatever tab was open there — in
 * Bismark's case a stale, revoked TestFlight invitation page) and the app
 * never signs in. Google additionally blocks OAuth from embedded WebView
 * user agents outright. The durable fix is the native plugin
 * @capgo/capacitor-social-login: the OS presents its own Google/Apple
 * sign-in sheet, the plugin returns an ID token, and Firebase signs in
 * with that credential — no browser, no WebView navigation.
 *
 * CLIENT IDs: Google sign-in needs the Firebase project's OAuth client
 * IDs. GOOGLE_WEB_CLIENT_ID is filled (it is the public client identifier
 * from the project's own Google sign-in flow; also iOSServerClientId).
 * GOOGLE_IOS_CLIENT_ID was filled Dec 3 2026: the iOS app (TES OnSite,
 * bundle com.traveleventstaffing.tessa) was registered in the Firebase
 * project, and this is the CLIENT_ID from its GoogleService-Info.plist;
 * the plist's REVERSED_CLIENT_ID is registered in the iOS app's
 * Info.plist as the Google callback URL scheme, and the plist itself
 * ships in the app bundle. The plugin's iOS code only initializes
 * Google when an iOS client ID is present, so available() requires it
 * on iOS (Android needs only the web client ID). While a required ID
 * is empty (or the plugin is absent), available() returns false and
 * tower/auth.js shows a plain message in the app instead of ejecting
 * the user to a browser.
 */
/* Last-resort guard (app only): a rejected promise from a native
 * plugin bridge call must never surface as an unhandled rejection —
 * in a WebView that can take the page (and look like an app crash).
 * Every plugin call site below already try/catches; this catches
 * anything that slips through, logs it, and swallows it. */
(function () {
  var C = window.Capacitor;
  if (!C || typeof C.isNativePlatform !== "function" || !C.isNativePlatform()) return;
  window.addEventListener("unhandledrejection", function (ev) {
    var r = ev && ev.reason;
    var s = "";
    try { s = String((r && (r.message || r.code)) || r || ""); } catch (e) { s = ""; }
    if (/plugin|bridge|native|biometric|sociallogin/i.test(s) || (r && r.code)) {
      try { ev.preventDefault(); } catch (e) { /* ignore */ }
      if (window.console) console.warn("app-login: swallowed plugin rejection:", s);
    }
  });
})();

(function () {
  var GOOGLE_WEB_CLIENT_ID = "114829483097-seajmcct3nlc55j7nrsqo44ejvorlnnh.apps.googleusercontent.com";
  var GOOGLE_IOS_CLIENT_ID = "114829483097-1fojlqms146tk24djq5lngee4kvf0s2f.apps.googleusercontent.com"; // GoogleService-Info.plist CLIENT_ID (iOS app, registered Dec 3 2026)
  var initialized = false;

  function socialPlugin() {
    var C = window.Capacitor;
    if (!C || typeof C.isNativePlatform !== "function" || !C.isNativePlatform()) return null;
    return (C.Plugins && C.Plugins.SocialLogin) || null;
  }
  function available() {
    if (!socialPlugin()) return false;
    if (platform() === "ios") return !!GOOGLE_WEB_CLIENT_ID && !!GOOGLE_IOS_CLIENT_ID;
    return !!GOOGLE_WEB_CLIENT_ID;
  }
  function platform() {
    var C = window.Capacitor;
    return (C && typeof C.getPlatform === "function" && C.getPlatform()) || "";
  }
  async function init(p) {
    if (initialized) return;
    try {
      await p.initialize({
        google: {
          webClientId: GOOGLE_WEB_CLIENT_ID,
          iOSClientId: GOOGLE_IOS_CLIENT_ID || undefined,
          iOSServerClientId: GOOGLE_WEB_CLIENT_ID,
          mode: "online"
        },
        apple: {}
      });
    } catch (e) {
      // Degrade, never crash: callers (tryNativeGoogle/Apple) catch
      // this and show the in-app message instead.
      initialized = false;
      throw new Error("social-init-failed");
    }
    initialized = true;
  }
  function randomNonce() {
    var a = new Uint8Array(16);
    crypto.getRandomValues(a);
    return Array.from(a, function (b) { return ("0" + b.toString(16)).slice(-2); }).join("");
  }
  async function sha256hex(text) {
    try {
      var buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
      return Array.from(new Uint8Array(buf), function (b) { return ("0" + b.toString(16)).slice(-2); }).join("");
    } catch (e) { return null; }
  }

  /* Returns true when the native flow handled the tap (success OR a
   * user-visible failure), false when native sign-in is unavailable and
   * the caller should fall back. Throws nothing. */
  async function tryNativeGoogle(errEl) {
    var p = socialPlugin();
    if (!p || !available()) return false;
    try {
      await init(p);
      var res = await p.login({ provider: "google", options: {} });
      var idToken = res && res.result && res.result.idToken;
      if (!idToken) throw new Error("no-id-token");
      var cred = firebase.auth.GoogleAuthProvider.credential(idToken);
      await firebase.auth().signInWithCredential(cred);
      return true;
    } catch (e) {
      if (errEl) {
        // Only call it "cancelled" when there is no Firebase error to
        // report — a Firebase rejection (auth/…) is a real failure with
        // its own cause and must never be misreported as a cancellation.
        errEl.textContent = (e && e.code === "auth/operation-not-allowed")
          ? "Google sign-in isn't switched on for TES OnSite yet — sign in with your email and password above."
          : (e && typeof e.code === "string" && e.code.indexOf("auth/") === 0)
            ? "Google accepted your sign-in but TES OnSite couldn't finish it (" + e.code + ") — try again, or use your email and password."
            : "Google sign-in was cancelled or didn't complete — try again, or use your email and password.";
      }
      return true;
    }
  }

  async function tryNativeApple(errEl) {
    var p = socialPlugin();
    if (!p) return false;
    try {
      await init(p);
      var rawNonce = randomNonce();
      var hashed = await sha256hex(rawNonce);
      var res = await p.login({
        provider: "apple",
        options: { scopes: ["email", "name"], nonce: hashed || rawNonce }
      });
      var idToken = res && res.result && res.result.idToken;
      if (!idToken) throw new Error("no-id-token");
      var provider = new firebase.auth.OAuthProvider("apple.com");
      var cred = provider.credential({ idToken: idToken, rawNonce: rawNonce });
      await firebase.auth().signInWithCredential(cred);
      return true;
    } catch (e) {
      if (errEl) {
        // Same rule as Google: a Firebase rejection carries its own
        // cause in e.code — surface it, never dress it up as a cancel.
        errEl.textContent = (e && e.code === "auth/operation-not-allowed")
          ? "Apple sign-in isn't switched on for TES OnSite yet — sign in with your email and password above."
          : (e && e.code === "auth/account-exists-with-different-credential")
            ? "That Apple ID uses an email that already signs in a different way — use your email and password (or Google) above instead."
            : (e && typeof e.code === "string" && e.code.indexOf("auth/") === 0)
              ? "Apple accepted your sign-in but TES OnSite couldn't finish it (" + e.code + ") — try again, or use your email and password."
              : "Apple sign-in was cancelled or didn't complete — try again, or use your email and password.";
      }
      return true;
    }
  }

  window.TessaSocialLogin = {
    available: available,
    tryNativeGoogle: tryNativeGoogle,
    tryNativeApple: tryNativeApple
  };
})();
