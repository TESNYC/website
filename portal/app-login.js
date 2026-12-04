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
  if (isApp() && !unlockedStored() && window.PORTAL_LOGIN) {
    active = true;
    document.documentElement.classList.add("app-gate");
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
     * native Google/Apple). Lifts the gate for this app session. */
    noteDeliberate: function () {
      if (!active) return;
      deliberate = true;
      active = false;
      try { sessionStorage.setItem(KEY, "1"); } catch (e) { /* ignore */ }
      document.documentElement.classList.remove("app-gate");
    },
    /* Face ID enrollment may be offered only after a deliberate
     * sign-in — never on a restored session. (watchEnrollment's
     * listener runs after auth.js's, so by the time it sees a
     * deliberate sign-in, noteDeliberate has already run.) */
    blocksEnrollment: function () {
      return isApp() && !deliberate && !unlockedStored();
    },
    /* Explicit sign-out: the next cold open must lock again. */
    noteSignedOut: function () {
      deliberate = false;
      try { sessionStorage.removeItem(KEY); } catch (e) { /* ignore */ }
    }
  };
})();

(function () {
  var SERVER = "tessa.traveleventstaffing.com";
  var FLAG = "tessaBioEnrolled";

  function plugin() {
    var C = window.Capacitor;
    if (!C || typeof C.isNativePlatform !== "function" || !C.isNativePlatform()) return null;
    return (C.Plugins && C.Plugins.NativeBiometric) || null;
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

  /* Called by tower/auth.js after the login form renders (signed-out).
   * Adds the "Unlock with Face ID" button only when this device has
   * enrolled credentials and the native plugin is present. */
  async function mountUnlockButton(container, errEl) {
   try {
    var p = plugin();
    if (!p || !container || !enrolled()) return;
    if (!(await available(p))) return;
    // Re-check enrollment in case the flag survived a plugin-less build.
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "ghost";
    btn.style.padding = "12px";
    btn.style.width = "100%";
    btn.textContent = platform() === "android" ? "Unlock with fingerprint / Face ID" : "Unlock with Face ID";
    btn.onclick = async function () {
      if (errEl) errEl.textContent = "";
      try {
        // On iOS, reading the Keychain item itself triggers the Face ID
        // prompt (the item is biometric-protected), so a separate
        // verifyIdentity call would double-prompt. Android needs the
        // explicit verify step first.
        if (platform() !== "ios") {
          await p.verifyIdentity({
            reason: "Sign in to TES OnSite",
            title: "Biometric sign-in",
            subtitle: "TES OnSite — Travel Event Staffing",
            description: "Verify it's you to sign in"
          });
        }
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
      }
    };
    container.appendChild(btn);
   } catch (e) { /* plugin/DOM hiccup — the password form still works */ }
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
   * once per app session (sessionStorage) so it never nags. */
  function offeredThisSession() {
    try { return sessionStorage.getItem("tessaBioOffered") === "1"; } catch (e) { return false; }
  }
  function markOffered() {
    try { sessionStorage.setItem("tessaBioOffered", "1"); } catch (e) { /* ignore */ }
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
        var p = plugin();
        if (!p || !(await available(p))) return;
        if (window.__tessaNavigatingToTower) return;
        var label = platform() === "android" ? "fingerprint / face unlock" : "Face ID";
        if (enrolled()) {
          if (pending && pending.email && pending.pass) {
            await p.setCredentials({ username: pending.email, password: pending.pass, server: SERVER });
          }
          return;
        }
        if (offeredThisSession()) return;
        markOffered();
        if (!window.confirm("Enable " + label + " on this phone? Next time you can sign in to TES OnSite with " + label + " instead of typing your password.")) return;
        var email = u.email || (pending && pending.email);
        var pass = pending && pending.pass;
        if (!email) return;
        if (!pass) {
          pass = window.prompt("Enter your TES OnSite account password once, so " + label + " can store it safely on this phone:");
          if (!pass) return;
          try {
            var cred = firebase.auth.EmailAuthProvider.credential(email, pass);
            await u.reauthenticateWithCredential(cred);
          } catch (e) {
            window.alert("That password didn't verify against this account, so " + label + " wasn't enabled. If your account doesn't have a password yet, use the Set/Change password button while signed in, then sign out and back in to enable " + label + ".");
            return;
          }
        }
        await p.setCredentials({ username: email, password: pass, server: SERVER });
        setEnrolled(true);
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
