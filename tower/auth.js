/* Command Tower — Firebase Auth gate
 * Uses the Firebase compat SDK (loaded in index.html). Exposes:
 *   TowerAuth.user        — current Firebase user or null
 *   TowerAuth.ready       — Promise resolving on first auth state
 *   TowerAuth.getIdToken()— fresh ID token for the sync endpoint, or ""
 * Calls window.towerOnAuth() whenever sign-in state changes so the page
 * can (re)load data. The sync endpoint verifies the ID token server-side
 * and only serves admins, so payroll data is never public.
 *
 * Sign-in UX: ONE primary action — "Sign in with Google" (popup first,
 * redirect as fallback). Email/password lives in a collapsed section for
 * admin accounts that have one; empty fields never reach Firebase, so
 * users see a plain-language hint instead of a raw Firebase error. */
(function () {
  const area = document.getElementById("authArea");
  let resolveReady;
  const ready = new Promise(r => { resolveReady = r; });
  let first = true;

  window.TowerAuth = {
    user: null,
    ready,
    async getIdToken() {
      if (!this.user) return "";
      try { return await this.user.getIdToken(); } catch (e) { return ""; }
    },
    signOut() {
      /* A DELIBERATE sign-out (the Sign out buttons are this method's
       * only callers) wipes the on-device data cache (sync.js
       * TessaCache): payroll data must not survive sign-out on a
       * shared device. The app lock and the cold-open gate sign the
       * session out by calling firebase.auth().signOut() directly —
       * never through here — so the cache survives a lock, behind
       * the same Face ID / password re-entry as the Keychain
       * credentials; it is only ever read after auth confirms the
       * same user, and a different user's sign-in purges it. */
      try { if (window.TessaCache) window.TessaCache.wipe(); } catch (e) { /* ignore */ }
      return firebase.auth().signOut();
    }
  };

  function friendly(e) {
    const c = (e && e.code) || "";
    if (c.includes("invalid-email")) return "That email doesn't look right — check it and try again.";
    if (c.includes("user-not-found") || c.includes("wrong-password") || c.includes("invalid-credential")) return "No match for that email and password. If you normally use Google, tap the Google button instead.";
    if (c.includes("popup-closed") || c.includes("cancelled-popup")) return "The Google window closed before finishing — tap the Google button and complete the sign-in.";
    if (c.includes("unauthorized-domain")) return "This web address isn't on the Firebase approved list yet.";
    if (c.includes("operation-not-supported")) return "This browser blocks that sign-in style — try opening this page in Safari or Chrome.";
    if (c.includes("email-already-in-use")) return "That email already has an account — use Sign in instead.";
    if (c.includes("operation-not-allowed")) return "That sign-in option isn't switched on yet — use your email and password, or Google.";
    if (c.includes("account-exists-with-different-credential")) return "That email already has an account with a different sign-in method — sign in the way you originally did (email/password or Google).";
    if (c.includes("weak-password")) return "That password is too short — use at least 6 characters.";
    if (c.includes("provider-already-linked")) return "A password is already set on this account — you can sign in with your email and password.";
    if (c.includes("credential-already-in-use")) return "That email and password are already linked to an account.";
    if (c.includes("requires-recent-login")) return "For security, sign out and back in, then try setting your password again right away.";
    return (e && e.message) || String(e);
  }

  function hasPasswordProvider(u) {
    return (u.providerData || []).some(p => p.providerId === "password");
  }

  /* ---- Masked password entry + rules (Bismark, Dec 4 2026) ----
   * His screenshot showed the Face ID enrollment prompt displaying a
   * typed password IN PLAIN TEXT (a browser prompt()). Rules from
   * that: (1) no password is ever typed into a plain-text field or a
   * browser prompt() again — every password field is type=password
   * with an eye toggle; (2) SETTING or CHANGING a password (Set a
   * password, Change password, first-login forced reset) requires two
   * fields and a live checklist — 8+ characters, a number, a special
   * character, a capital letter, both fields matching — and submit
   * stays blocked until every rule passes, with any failing rule
   * named in plain words. The helpers are global (window.tes*) so
   * portal/portal.js's forced-reset form uses the exact same code:
   * one behavior on desktop and in the app. */

  // Wrap a password input with an eye button that toggles visibility.
  // opts.textToggle (the login card only, Dec 4 2026): the toggle reads
  // "Show" / "Hide" as a text link inside the pill field, like the
  // reference login card Bismark sent — everywhere else keeps the eye.
  window.tesMaskWithEye = function (input, opts) {
    if (!input || input.__tesEye) return input;
    input.__tesEye = true;
    // Dec 15 2026 (second report): iOS Password AutoFill ignores
    // autocomplete="off" on type=password and Face-ID-prompts on tap.
    // A text field masked with -webkit-text-security is invisible to
    // the credential manager — no autofill, no face prompt, ever.
    const secureMask = !!(window.CSS && CSS.supports && CSS.supports("-webkit-text-security", "disc"));
    if (secureMask) { input.type = "text"; input.style.webkitTextSecurity = "disc"; }
    const textToggle = !!(opts && opts.textToggle);
    const wrap = document.createElement("span");
    wrap.style.cssText = "position:relative;display:block";
    input.parentNode.insertBefore(wrap, input);
    wrap.appendChild(input);
    input.style.width = "100%";
    input.style.paddingRight = textToggle ? "64px" : "42px";
    const eye = document.createElement("button");
    eye.type = "button";
    eye.textContent = textToggle ? "Show" : "👁";
    eye.setAttribute("aria-label", "Show or hide password");
    eye.title = "Show / hide password";
    eye.style.cssText = textToggle
      ? "position:absolute;right:12px;top:50%;transform:translateY(-50%);background:none;border:none;cursor:pointer;font-size:.95rem;font-weight:600;padding:6px 2px;color:#a26f20;text-decoration:underline"
      : "position:absolute;right:4px;top:50%;transform:translateY(-50%);background:none;border:none;cursor:pointer;font-size:1.05rem;padding:6px;color:inherit";
    eye.onclick = () => {
      const show = secureMask ? input.style.webkitTextSecurity === "disc" : input.type === "password";
      if (secureMask) input.style.webkitTextSecurity = show ? "none" : "disc";
      else input.type = show ? "text" : "password";
      if (textToggle) eye.textContent = show ? "Hide" : "Show";
      else eye.style.opacity = show ? "0.45" : "1";
      input.focus();
    };
    wrap.appendChild(eye);
    return input;
  };

  const PW_RULES = [
    { key: "len", label: "At least 8 characters", test: pw => pw.length >= 8 },
    { key: "num", label: "At least 1 number", test: pw => /\d/.test(pw) },
    { key: "special", label: "At least 1 special character (e.g. ! @ # $)", test: pw => /[^A-Za-z0-9]/.test(pw) },
    { key: "capital", label: "At least 1 capital letter", test: pw => /[A-Z]/.test(pw) },
    { key: "match", label: "Both fields match", test: (pw, pw2) => pw.length > 0 && pw === pw2 }
  ];
  window.tesPasswordCheck = function (pw, pw2) {
    const results = {};
    const failing = [];
    PW_RULES.forEach(r => {
      results[r.key] = !!r.test(pw || "", pw2 || "");
      if (!results[r.key]) failing.push(r.label);
    });
    return { ok: failing.length === 0, results, failing };
  };
  // Live checklist + submit gating for a new-password + confirm pair.
  // opts: { pw, confirm, submit, container } — container gets the
  // checklist; submit is disabled until every rule passes.
  // Display-only mode (opts.displayOnly, no confirm field): renders
  // just the four password rules — no "Both fields match" row — and
  // NEVER gates the submit button. Used by the Face ID enrollment
  // dialog (portal/app-login.js), which asks for an EXISTING password:
  // the checklist is shown live so the rules are visible, but an
  // existing password that predates the rules must not be blocked —
  // there, correctness (reauthentication) is what gates.
  window.tesAttachPasswordRules = function (opts) {
    const pw = opts.pw, cf = opts.confirm, btn = opts.submit, box = opts.container;
    if (!pw || !box) return null;
    if (!cf && !opts.displayOnly) return null;
    box.innerHTML = "";
    const rules = cf ? PW_RULES : PW_RULES.filter(r => r.key !== "match");
    const rows = {};
    rules.forEach(r => {
      const d = document.createElement("div");
      d.style.cssText = "font-size:.85rem;color:var(--mut)";
      d.textContent = "✗ " + r.label;
      box.appendChild(d);
      rows[r.key] = d;
    });
    const update = () => {
      const chk = window.tesPasswordCheck(pw.value, cf ? cf.value : pw.value);
      rules.forEach(r => {
        rows[r.key].textContent = (chk.results[r.key] ? "✓ " : "✗ ") + r.label;
        rows[r.key].style.color = chk.results[r.key] ? "#7bc47f" : "var(--mut)";
      });
      if (btn && !opts.displayOnly) {
        btn.disabled = !chk.ok;
        btn.style.opacity = chk.ok ? "1" : "0.5";
      }
      return chk;
    };
    pw.addEventListener("input", update);
    if (cf) cf.addEventListener("input", update);
    update();
    return update;
  };

  // Admin routing (Dec 3 2026 fix): ONE login door — an admin who signs
  // in at the staff portal goes straight to the Command Tower (his
  // homepage); staff stay on the portal. This check lives HERE, in the
  // auth layer itself, and runs on EVERY auth-state change — fresh
  // sign-in by any method (Google, email/password, native credential)
  // and restored sessions alike. It used to live only in portal.js's
  // towerOnAuth/init, which made the route depend on that file being
  // loaded, current, and reached — and on render() above not throwing
  // first (the callback calls render() before towerOnAuth, so any
  // render error silently killed the route and left the admin sitting
  // on the staff view; email/password sign-in in the app and on
  // desktop hit exactly that). portal.js keeps its own check as a
  // second layer. Only the portal page sets window.PORTAL_LOGIN, so
  // this can never fire on a Tower page and loop.
  const ADMIN_EMAILS = ["bismark@traveleventstaffing.com"];
  let adminRouteDone = false;

  // App front-door rule (Bismark, Dec 4 2026): "The app should not have
  // nothing to do with looking like the command tower." Inside the app
  // (Capacitor only), a Tower page must NEVER present the Tower's own
  // login form — if the app arrives at a Tower page signed out (sign-out
  // tap, expired session, whatever the cause), it bounces back to the
  // app's front door, the portal login screen (big centered seal, Apple
  // / Face ID buttons). Desktop behavior is untouched by this rule:
  // a signed-out Tower page there renders the (now unified) Tower
  // login form as before. The portal page itself
  // sets window.PORTAL_LOGIN, so this can never fire there and loop.
  let appBouncedToPortal = false;
  function inNativeApp() {
    return !!(window.Capacitor && typeof window.Capacitor.isNativePlatform === "function" && window.Capacitor.isNativePlatform());
  }
  function bounceAppTowerSignedOut(u) {
    if (u || appBouncedToPortal || window.PORTAL_LOGIN) return;
    if (!inNativeApp()) return;
    appBouncedToPortal = true;
    window.__tessaBouncedToPortal = true; // observable for tests/diagnostics
    location.replace("../portal/");
  }
  function routeAdminFromPortal(u) {
    if (!u || adminRouteDone || !window.PORTAL_LOGIN) return;
    if (ADMIN_EMAILS.indexOf((u.email || "").toLowerCase()) < 0) return;
    adminRouteDone = true;
    // Flag the imminent navigation synchronously, in the same tick as
    // the auth event: portal/app-login.js's Face ID enrollment watcher
    // checks this before touching the native biometric plugin or
    // presenting any dialog, so nothing races this page teardown
    // (that race is the prime suspect for the build-42 crash right
    // after admin sign-in — see app-login.js watchEnrollment).
    window.__tessaNavigatingToTower = true;
    location.replace("../tower/");
  }

  // Resilient insertion (Dec 3 2026, second attempt): the first version
  // only rendered the button inside render()'s innerHTML when providerData
  // had no 'password' provider — so if the account DOES have a password
  // provider (or the header is rebuilt / a stale cached page runs), the
  // button silently never appears and there is no way to (re)set a typed
  // password from the UI. Now: the button is ALWAYS present for a signed-in
  // user ("Set a password" when none is linked, "Change password" when one
  // is), and a MutationObserver re-inserts it if anything rebuilds the
  // auth area without it.
  let authAreaWatched = false;
  function ensureSetPassButton() {
    const u = window.TowerAuth.user;
    if (!u || !area) return;
    if (document.getElementById("authSetPass")) return;
    const out = document.getElementById("authOut");
    if (!out) return; // signed-in header not rendered yet; render() will add it
    const b = document.createElement("button");
    b.className = "small ghost";
    b.id = "authSetPass";
    b.textContent = hasPasswordProvider(u) ? "Change password" : "Set a password";
    b.onclick = () => toggleSetPassPanel(u);
    out.parentNode.insertBefore(b, out);
    out.parentNode.insertBefore(document.createTextNode(" "), out);
  }
  function watchAuthArea() {
    if (authAreaWatched || !area || typeof MutationObserver !== "function") return;
    authAreaWatched = true;
    const obs = new MutationObserver(() => { ensureSetPassButton(); });
    obs.observe(area, { childList: true });
  }

  // Panel for the "Set a password" button (signed-in users).
  // Rendered as a sibling under the header auth area so it survives the
  // auth-area re-renders. Links an email/password credential to the SAME
  // account via linkWithCredential — the account, role and approvals are
  // untouched; it just gains a second way to sign in.
  function toggleSetPassPanel(u) {
    const old = document.getElementById("setPassPanel");
    if (old) { old.remove(); if (window.tesPrivacyCover) window.tesPrivacyCover.hide(); return; }
    const panel = document.createElement("div");
    panel.id = "setPassPanel";
    panel.style.cssText = "display:grid;gap:8px;width:100%;max-width:340px;margin-top:10px";
    panel.innerHTML =
      '<div style="font-size:.9rem;color:var(--mut)">' + (hasPasswordProvider(u) ? 'Change the password for ' : 'Set a password for ') + '<b>' + u.email + '</b> so you can sign in by typing it — for example in the mobile app.</div>' +
      '<input id="spNew" type="text" style="-webkit-text-security:disc" placeholder="New password" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false">' +
      '<input id="spConfirm" type="text" style="-webkit-text-security:disc" placeholder="Type it again" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false">' +
      '<div id="spRules" style="display:grid;gap:2px"></div>' +
      '<div style="display:flex;gap:6px">' +
        '<button id="spGo" style="flex:1;padding:10px">Set password</button>' +
        '<button id="spCancel" class="ghost" style="flex:1;padding:10px">Cancel</button>' +
      '</div>' +
      '<div id="spMsg" style="min-height:1em;font-size:.9rem"></div>';
    // Privacy cover (Bismark, Dec 4 2026): "People shouldn't see
    // anything while trying to do Face ID, change password, etc." The
    // panel mounts ON the opaque cover (portal/app-login.js's
    // tesPrivacyCover, loaded before this file on every page that uses
    // it) — the signed-in header with his email, payroll, everything
    // sits behind black while the panel is up. The cover lifts when
    // the panel closes (Cancel, or toggling the header button, whose
    // re-render after a successful change also closes it). Fallback:
    // no cover module → the panel keeps its old in-page slot.
    if (window.tesPrivacyCover) {
      window.tesPrivacyCover.show();
      panel.style.cssText = "display:grid;gap:10px;width:100%;max-width:360px;background:#131313;border:1px solid #7a5f24;border-radius:14px;padding:18px";
      window.tesPrivacyCover.stage().appendChild(panel);
    } else {
      area.parentNode.insertBefore(panel, area.nextSibling);
    }
    const msg = document.getElementById("spMsg");
    // Masked entry + eye toggles, and the live rules checklist gating
    // the submit button (Dec 4 2026). Cancel just closes the panel —
    // it never signs the user out.
    window.tesMaskWithEye(document.getElementById("spNew"));
    window.tesMaskWithEye(document.getElementById("spConfirm"));
    const spCheck = window.tesAttachPasswordRules({
      pw: document.getElementById("spNew"),
      confirm: document.getElementById("spConfirm"),
      submit: document.getElementById("spGo"),
      container: document.getElementById("spRules")
    });
    document.getElementById("spCancel").onclick = () => { panel.remove(); if (window.tesPrivacyCover) window.tesPrivacyCover.hide(); };
    document.getElementById("spGo").onclick = async () => {
      const pw = document.getElementById("spNew").value;
      const pw2 = document.getElementById("spConfirm").value;
      msg.style.color = "#e06c5c";
      const chk = spCheck ? spCheck() : window.tesPasswordCheck(pw, pw2);
      if (!chk.ok) { msg.textContent = "Still needed: " + chk.failing.join("; ") + "."; return; }
      msg.style.color = "var(--mut)";
      msg.textContent = "Setting your password…";
      const reauthGoogle = async () => {
        const hasGoogle = (u.providerData || []).some(p => p.providerId === "google.com");
        if (!hasGoogle) return false;
        await u.reauthenticateWithPopup(new firebase.auth.GoogleAuthProvider());
        return true;
      };
      const applyPassword = async () => {
        if (hasPasswordProvider(u)) { await u.updatePassword(pw); return "updated"; }
        try {
          await u.linkWithCredential(firebase.auth.EmailAuthProvider.credential(u.email, pw));
          return "linked";
        } catch (e) {
          // providerData can be stale: if a password provider actually
          // exists, linking refuses — fall back to updating it instead.
          if (((e && e.code) || "").includes("provider-already-linked")) { await u.updatePassword(pw); return "updated"; }
          throw e;
        }
      };
      try {
        let how;
        try { how = await applyPassword(); }
        catch (e) {
          // Stale session: re-authenticate with Google (the provider this
          // account was created with — desktop popup flow) and retry once.
          if (!((e && e.code) || "").includes("requires-recent-login")) throw e;
          if (!(await reauthGoogle())) throw e;
          how = await applyPassword();
        }
        // Must Reset bookkeeping (Bismark, Dec 4 2026): a COMPLETED
        // password change clears the requirement through the same
        // mechanism no matter which door it came through — not only
        // the portal's forced first-login panel. Without this call, a
        // Must Reset staffer who changed their password here (the
        // header button is live while the portal page is still
        // loading) kept the flag and was asked to set a password again
        // on every later sign-in, forever. The endpoint scopes the
        // clear to the caller's own email (token) and no-ops for
        // accounts with no Staff Logins record, so this is safe for
        // admins and Google-only accounts too. Best-effort: if the
        // call itself fails, the forced panel is the backstop — it
        // re-presents on the next sign-in and retries the clear when
        // the change is completed there.
        try { if (window.TowerSync && typeof TowerSync.passwordResetDone === "function") await TowerSync.passwordResetDone(); } catch (e) { /* backstop: forced panel retries */ }
        try { await u.reload(); } catch (e) { /* provider list refreshes on next sign-in regardless */ }
        msg.style.color = "#7bc47f";
        msg.textContent = (how === "updated" ? "Password updated" : "Password set") + " — you can now sign in with your email and password in the app.";
        document.getElementById("spNew").value = "";
        document.getElementById("spConfirm").value = "";
        render(); // refresh the header (button label now reflects the password provider)
      } catch (e) {
        msg.style.color = "#e06c5c";
        msg.textContent = friendly(e);
      }
    };
  }

  function render() {
    if (!area) return;
    const u = window.TowerAuth.user;
    // Gate: the whole dashboard stays hidden until an admin is signed in.
    // Pages load with <body class="locked"> (fail closed); signing in unlocks.
    document.body.classList.toggle("locked", !u);
    if (u) {
      // Set-a-password (Dec 3 2026): accounts created through Google have
      // NO password credential, so email/password sign-in (the only typed
      // sign-in that works inside the mobile app) can never match, and a
      // password reset is a no-op for them. If this signed-in user has no
      // 'password' provider, offer to LINK one to the same account. Shown
      // on every page that loads this file (staff portal + Tower, where
      // the admin lands after the portal routes him). Users who already
      // have a password never see it.
      const hasPass = hasPasswordProvider(u);
      area.innerHTML = (window.PORTAL_LOGIN
          ? '<span class="auth-shifts">MY SHIFTS</span> '
          : '') +
        '<button class="small ghost" id="authSetPass">' + (hasPass ? 'Change password' : 'Set a password') + '</button> ' +
        '<button class="small ghost" id="authOut">Sign out</button>';
      document.getElementById("authOut").onclick = () => window.TowerAuth.signOut();
      const spBtn = document.getElementById("authSetPass");
      if (spBtn) spBtn.onclick = () => toggleSetPassPanel(u);
      watchAuthArea();
      return;
    }
    const allowUp = !!window.TOWER_ALLOW_SIGNUP;
    // ONE login design everywhere (Bismark, Dec 4 2026): "The login
    // for the app is the login I want on desktop and mobile." The
    // "Sign in with Apple" button therefore appears on EVERY login
    // screen this file renders — portal and Tower, desktop and mobile —
    // with the same behavior everywhere (in a browser: Firebase popup
    // with redirect fallback; in the app: the native plugin via
    // portal/app-login.js, never a web flow). The Face ID unlock button
    // stays where it already lives: the portal login in the app
    // (app-login.js renders it only there, and only in the app).
    const isPortal = !!window.PORTAL_LOGIN;
    if (!isPortal && inNativeApp()) {
      // In the app, the Tower login form is never presented — not even
      // for one frame before the bounce (bounceAppTowerSignedOut fires
      // on the first signed-out auth event). Show a plain note instead.
      area.innerHTML = '<div style="color:var(--mut);font-size:.9rem">Opening the TES OnSite login…</div>';
      return;
    }
    // Face ID glyph for the email pill (Dec 4 2026, from Bismark's
    // reference login card): it appears only when the Unlock button
    // below the form exists (native app + enrolled credentials) and
    // tapping it taps that button — wired up after the form renders.
    const FACE_GLYPH = '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8V5.5A2.5 2.5 0 0 1 5.5 3H8"/><path d="M16 3h2.5A2.5 2.5 0 0 1 21 5.5V8"/><path d="M21 16v2.5a2.5 2.5 0 0 1-2.5 2.5H16"/><path d="M8 21H5.5A2.5 2.5 0 0 1 3 18.5V16"/><path d="M8.5 10v1.8"/><path d="M15.5 10v1.8"/><path d="M12 8.8v4.4l-1.4 1.4"/><path d="M9.2 17.4c.9.8 4.7.8 5.6 0"/></svg>';
    area.innerHTML =
      '<div style="display:grid;gap:10px;width:100%;max-width:340px">' +
        '<span style="position:relative;display:block">' +
          '<input id="authEmail" type="text" inputmode="email" name="tes-user-field" placeholder="Email (your username)" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false">' +
          '<button type="button" id="authFaceGlyph" aria-label="Unlock with Face ID" title="Unlock with Face ID" style="display:none;position:absolute;right:6px;top:50%;transform:translateY(-50%);background:none;border:none;cursor:pointer;padding:5px;color:#a26f20;line-height:0">' + FACE_GLYPH + '</button>' +
        '</span>' +
        '<input id="authPass" type="text" name="tes-pass-field" style="-webkit-text-security:disc" placeholder="Password" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false">' +
        '<label class="tes-save-user"><input type="checkbox" id="authSaveUser"> Save username</label>' +
        '<div style="display:flex;gap:6px">' +
          '<button id="authIn" style="flex:1;padding:12px">Sign in</button>' +
          (allowUp ? '<button class="ghost" id="authUp" style="flex:1;padding:12px">Sign up</button>' : '') +
        '</div>' +
        '<button id="authGoogle" class="ghost" style="padding:12px">Sign in with Google</button>' +
        '<button id="authApple" style="padding:12px;background:#fff;color:#000;border:1px solid #fff">&#63743; Sign in with Apple</button>' +
        (isPortal ? '<div id="authBio"></div>' : '') +
        '<div id="authErr" style="color:#e06c5c;min-height:1em"></div>' +
        '<div style="display:flex;gap:16px;font-size:.85rem;justify-content:center">' +
          '<a href="#" id="authForgotPass" style="color:var(--mut)">Forgot password?</a>' +
          '<a href="#" id="authForgotUser" style="color:var(--mut)">Forgot username?</a>' +
        '</div>' +
        '<div id="authHint" style="color:var(--mut);font-size:.85rem"></div>' +
      '</div>';
    const err = document.getElementById("authErr");
    const hint = document.getElementById("authHint");
    document.getElementById("authGoogle").onclick = async () => {
      err.textContent = "";
      // Inside the app, the web popup/redirect flows CANNOT complete:
      // window.open and cross-host WebView navigations are ejected to the
      // external browser (no server.allowNavigation for the Firebase auth
      // domain / Google), so the OAuth round-trip never returns to the
      // app. In the app: native plugin sign-in (portal/app-login.js) or a
      // plain explanation — never the web flow. (Diagnosed Dec 3 2026
      // from Bismark's iPhone: Google tap landed him in Chrome.)
      const inAppNow = !!(window.Capacitor && typeof window.Capacitor.isNativePlatform === "function" && window.Capacitor.isNativePlatform());
      if (inAppNow) {
        if (window.TessaSocialLogin && await window.TessaSocialLogin.tryNativeGoogle(err)) return;
        err.textContent = "Google sign-in inside the app isn't switched on yet — it can't run in your phone's browser. For now, sign in with your email and password above.";
        return;
      }
      const provider = new firebase.auth.GoogleAuthProvider();
      try {
        await firebase.auth().signInWithPopup(provider);
      } catch (e) {
        // Popup blocked/unsupported (common in in-app browsers): fall back to redirect.
        const c = (e && e.code) || "";
        if (c.includes("popup-blocked") || c.includes("operation-not-supported") || c.includes("cancelled-popup") || c.includes("popup-closed")) {
          err.textContent = "Opening Google sign-in…";
          try { await firebase.auth().signInWithRedirect(provider); return; } catch (e2) { err.textContent = friendly(e2); return; }
        }
        err.textContent = friendly(e);
      }
    };
    // Sign in with Apple — real Firebase OAuth (apple.com provider),
    // on every login screen (unified login, Dec 4 2026 — see the note
    // at the top of render()).
    // In a browser: popup first, redirect fallback (same pattern as
    // Google). Inside the Capacitor app the web flows are never used
    // (they get ejected to the external browser — see the Google
    // handler); the app branch below uses the native plugin instead.
    // NOTE: the browser flow only completes
    // once the Apple provider is enabled in the Firebase console with
    // an Apple Services ID + key (Apple-side setup) — until then
    // Firebase answers operation-not-allowed and friendly() says so.
    document.getElementById("authApple").onclick = async () => {
        err.textContent = "";
        const provider = new firebase.auth.OAuthProvider("apple.com");
        provider.addScope("email");
        provider.addScope("name");
        const inApp = !!(window.Capacitor && typeof window.Capacitor.isNativePlatform === "function" && window.Capacitor.isNativePlatform());
        if (inApp) {
          // Same rule as Google: no web redirect inside the app (it gets
          // ejected to the external browser and never returns). Native
          // Apple sign-in via the social-login plugin, or a plain note.
          if (window.TessaSocialLogin && await window.TessaSocialLogin.tryNativeApple(err)) return;
          err.textContent = "Apple sign-in inside the app isn't switched on yet. For now, sign in with your email and password above.";
          return;
        }
        try {
          await firebase.auth().signInWithPopup(provider);
        } catch (e) {
          const c = (e && e.code) || "";
          if (c.includes("popup-blocked") || c.includes("operation-not-supported") || c.includes("cancelled-popup") || c.includes("popup-closed")) {
            err.textContent = "Opening Apple sign-in…";
            try { await firebase.auth().signInWithRedirect(provider); return; } catch (e2) { err.textContent = friendly(e2); return; }
          }
          err.textContent = friendly(e);
        }
      };
    if (isPortal) {
      // Face ID unlock button (portal/app-login.js) — renders only when
      // this device has enrolled credentials in the native app.
      if (window.TessaAppLogin && typeof window.TessaAppLogin.mountUnlockButton === "function") {
        window.TessaAppLogin.mountUnlockButton(document.getElementById("authBio"), err);
      }
    }
    // "Save username" (Dec 4 2026): remembers ONLY the email on this
    // device — never the password — and only once a sign-in succeeds.
    const persistSavedUsername = (email) => {
      try {
        const box = document.getElementById("authSaveUser");
        if (box && box.checked) localStorage.setItem("tesSavedUsername", email);
        else if (box) localStorage.removeItem("tesSavedUsername");
      } catch (e) { /* storage unavailable — nothing persists */ }
    };
    const doSignIn = async () => {
      const email = document.getElementById("authEmail").value.trim();
      const pass = document.getElementById("authPass").value;
      if (!email || !pass) { err.textContent = "Enter your email and password first — or just use the Google button above."; return; }
      err.textContent = "";
      // Stash for the biometric enrollment watcher (portal/app-login.js);
      // it only acts after a SUCCESSFUL sign-in inside the native app.
      window.__tessaPendingCreds = { email, pass };
      try {
        await firebase.auth().signInWithEmailAndPassword(email, pass);
        persistSavedUsername(email);
      }
      catch (e) { window.__tessaPendingCreds = null; err.textContent = friendly(e); }
    };
    document.getElementById("authIn").onclick = doSignIn;
    // Enter must work like tapping Sign in (the box is not a <form>, so
    // the browser gives Enter no default action without this).
    const emailEl = document.getElementById("authEmail");
    const passEl = document.getElementById("authPass");
    window.tesMaskWithEye(passEl, { textToggle: true }); // login card: "Show"/"Hide" text toggle in the pill (Dec 4 2026)
    emailEl.addEventListener("keydown", ev => {
      if (ev.key !== "Enter") return;
      ev.preventDefault();
      if (!passEl.value) { passEl.focus(); return; }
      doSignIn();
    });
    passEl.addEventListener("keydown", ev => {
      if (ev.key !== "Enter") return;
      ev.preventDefault();
      doSignIn();
    });
    // Frosted-card extras (Dec 4 2026): prefill a saved username (email
    // only) and tick the box; unchecking the box forgets it at once.
    const saveBox = document.getElementById("authSaveUser");
    try {
      const savedName = localStorage.getItem("tesSavedUsername");
      if (savedName && !emailEl.value) {
        emailEl.value = savedName;
        if (saveBox) saveBox.checked = true;
      }
    } catch (e) { /* storage unavailable — no prefill */ }
    if (saveBox) saveBox.addEventListener("change", () => {
      if (!saveBox.checked) { try { localStorage.removeItem("tesSavedUsername"); } catch (e) {} }
    });
    // Face ID glyph in the email pill: mirror the Unlock button in
    // #authBio (app-login.js mounts it only in the app, only when this
    // device has enrolled credentials). The glyph taps that button.
    const glyph = document.getElementById("authFaceGlyph");
    const bioBox = document.getElementById("authBio");
    if (glyph && bioBox) {
      const syncGlyph = () => {
        const bioBtn = bioBox.querySelector("button");
        glyph.style.display = bioBtn ? "block" : "none";
        if (bioBtn) emailEl.style.paddingRight = "52px";
      };
      glyph.onclick = () => { const b = bioBox.querySelector("button"); if (b) b.click(); };
      if (typeof MutationObserver === "function") new MutationObserver(syncGlyph).observe(bioBox, { childList: true });
      syncGlyph();
    }
    const upBtn = document.getElementById("authUp");
    if (upBtn) upBtn.onclick = async () => {
      const email = document.getElementById("authEmail").value.trim();
      const pass = document.getElementById("authPass").value;
      if (!email || !pass) { err.textContent = "Enter an email and a password (6+ characters) to create your account."; return; }
      err.textContent = "";
      window.__tessaPendingCreds = { email, pass };
      try {
        await firebase.auth().createUserWithEmailAndPassword(email, pass);
        persistSavedUsername(email);
      }
      catch (e) { window.__tessaPendingCreds = null; err.textContent = friendly(e); }
    };
    document.getElementById("authForgotPass").onclick = async (ev) => {
      ev.preventDefault();
      const email = document.getElementById("authEmail").value.trim();
      if (!email) { err.textContent = "Type your email above first, then tap Forgot password — a reset link gets emailed to you."; return; }
      err.textContent = "";
      try {
        await firebase.auth().sendPasswordResetEmail(email);
        hint.textContent = "If that email has a password account, a reset email is on its way. Accounts that sign in with Google don't have a password to reset.";
      } catch (e) { err.textContent = friendly(e); }
    };
    document.getElementById("authForgotUser").onclick = (ev) => {
      ev.preventDefault();
      hint.textContent = "Your username is the email address you signed up with. If you can't remember which email you used, ask Bismark to look it up for you.";
    };
  }

  try {
    firebase.initializeApp(FIREBASE_CONFIG);
    // Surface any error from a redirect sign-in round-trip.
    firebase.auth().getRedirectResult().catch(e => {
      const el = document.getElementById("authErr");
      if (el) el.textContent = friendly(e);
    });
    firebase.auth().onAuthStateChanged(u => {
      // App lock gate (portal/app-login.js — TES OnSite app ONLY, and
      // only ever armed on the PORTAL page): on a cold open at the
      // portal, a restored session is intercepted and signed out
      // before anything signed-in renders, routes, or loads — the
      // first thing seen in the app is the login/lock screen, and only
      // a deliberate sign-in from it lifts the gate (noteDeliberate
      // below). The gate module also loads on Tower pages (for Face ID
      // enrollment) but NEVER arms there — intercept() returns false —
      // so a session arriving from the portal can never be signed out
      // by it (Dec 4 2026 logout bug). In browsers the module is inert,
      // so desktop behavior is unchanged.
      if (window.TessaAppGate && window.TessaAppGate.intercept(u)) {
        if (first) { first = false; resolveReady(null); }
        return;
      }
      // App entry routing (portal/app-login.js — TES OnSite app ONLY,
      // Tower pages only): a cold launch whose WebView was restored
      // onto a Tower (sub-)page carries a restored session that never
      // passed the portal door — Bismark relaunched the app and
      // landed signed-in on Money Trackers instead of his homepage
      // (Dec 4 2026). entryCheck detects that entry (no in-session
      // proof) and bounces to the portal door BEFORE anything here
      // renders, routes, or loads — the body stays locked and
      // towerOnAuth never runs for the restored session. After the
      // deliberate sign-in at the door, routeAdminFromPortal below
      // lands an admin on tower/index.html; staff stay on the portal
      // home. In-session navigation carries proof and is untouched,
      // and in browsers entryCheck is inert (no forced redirects on
      // desktop).
      if (window.TessaAppGate && window.TessaAppGate.entryCheck(u)) {
        if (first) { first = false; resolveReady(null); }
        return;
      }
      window.TowerAuth.user = u;
      // A render error must never block routing or the ready promise —
      // isolate it (it previously could, silently).
      try { render(); } catch (e) { console.error("auth render", e); }
      if (u && window.TessaAppGate) window.TessaAppGate.noteDeliberate();
      if (first) { first = false; resolveReady(u); }
      // App front-door rule: a signed-out Tower page in the app bounces
      // to the portal login instead of showing the Tower login form.
      bounceAppTowerSignedOut(u);
      routeAdminFromPortal(u);
      if (typeof window.towerOnAuth === "function") {
        try { window.towerOnAuth(u); } catch (e) { console.error("towerOnAuth", e); }
      }
    });
  } catch (e) {
    if (area) area.innerHTML = '<span class="badge">Auth unavailable: ' + e.message + '</span>';
    resolveReady(null);
  }
  render();
})();
