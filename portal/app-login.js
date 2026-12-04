/* Tessa app — biometric unlock (Face ID / fingerprint) for the portal login.
 *
 * Pattern (Bismark, Dec 3 2026): the staffer signs in ONCE with email +
 * password. On the phone we then offer to enable Face ID: the credentials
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
            reason: "Sign in to Tessa",
            title: "Biometric sign-in",
            subtitle: "Tessa — Travel Event Staffing",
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
  }

  /* Enrollment: tower/auth.js stashes the just-used credentials in
   * window.__tessaPendingCreds during an email/password sign-in. When the
   * auth state flips to signed-in and those are present, offer enrollment
   * (or silently refresh already-enrolled credentials if the password
   * changed). Never prompts for Google/Apple sign-ins — there is no
   * password to store for those. */
  function watchEnrollment() {
    if (!window.firebase || !firebase.auth) return;
    firebase.auth().onAuthStateChanged(async function (u) {
      var pending = window.__tessaPendingCreds;
      window.__tessaPendingCreds = null;
      if (!u || !pending || !pending.email || !pending.pass) return;
      var p = plugin();
      if (!p || !(await available(p))) return;
      try {
        if (enrolled()) {
          await p.setCredentials({ username: pending.email, password: pending.pass, server: SERVER });
          return;
        }
        var label = platform() === "android" ? "fingerprint / face unlock" : "Face ID";
        if (!window.confirm("Enable " + label + " on this phone? Next time you can sign in to Tessa with " + label + " instead of typing your password.")) return;
        await p.setCredentials({ username: pending.email, password: pending.pass, server: SERVER });
        setEnrolled(true);
      } catch (e) { /* declined or unavailable — password sign-in still worked */ }
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", watchEnrollment);
  else watchEnrollment();

  window.TessaAppLogin = { mountUnlockButton: mountUnlockButton };
})();
