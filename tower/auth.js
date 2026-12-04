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
    signOut() { return firebase.auth().signOut(); }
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
    return (e && e.message) || String(e);
  }

  function render() {
    if (!area) return;
    const u = window.TowerAuth.user;
    // Gate: the whole dashboard stays hidden until an admin is signed in.
    // Pages load with <body class="locked"> (fail closed); signing in unlocks.
    document.body.classList.toggle("locked", !u);
    if (u) {
      area.innerHTML = '<span class="badge">Signed in: ' + u.email + '</span> ' +
        '<button class="small ghost" id="authOut">Sign out</button>';
      document.getElementById("authOut").onclick = () => window.TowerAuth.signOut();
      return;
    }
    const allowUp = !!window.TOWER_ALLOW_SIGNUP;
    // Portal login extras (Bismark, Dec 3 2026): "Sign in with Apple" and
    // the Face ID unlock button belong to the staff portal / app login
    // screen only — the Tower's own gate keeps its existing buttons.
    const isPortal = !!window.PORTAL_LOGIN;
    area.innerHTML =
      '<div style="display:grid;gap:10px;width:100%;max-width:340px">' +
        '<input id="authEmail" type="email" placeholder="Email (your username)" autocomplete="username">' +
        '<input id="authPass" type="password" placeholder="Password" autocomplete="current-password">' +
        '<div style="display:flex;gap:6px">' +
          '<button id="authIn" style="flex:1;padding:12px">Sign in</button>' +
          (allowUp ? '<button class="ghost" id="authUp" style="flex:1;padding:12px">Sign up</button>' : '') +
        '</div>' +
        '<button id="authGoogle" class="ghost" style="padding:12px">Sign in with Google</button>' +
        (isPortal ? '<button id="authApple" style="padding:12px;background:#fff;color:#000;border:1px solid #fff">&#63743; Sign in with Apple</button>' : '') +
        (isPortal ? '<div id="authBio"></div>' : '') +
        '<div id="authErr" style="color:#e06c5c;min-height:1em"></div>' +
        '<div style="display:flex;gap:16px;font-size:.85rem' + (isPortal ? ';justify-content:center' : '') + '">' +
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
        err.textContent = "Google sign-in inside the app arrives with tonight's app update — it can't run in your phone's browser. Until then, sign in with your email and password above.";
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
    if (isPortal) {
      // Sign in with Apple — real Firebase OAuth (apple.com provider).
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
          err.textContent = "Apple sign-in inside the app arrives with tonight's app update. Until then, sign in with your email and password above.";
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
      // Face ID unlock button (portal/app-login.js) — renders only when
      // this device has enrolled credentials in the native app.
      if (window.TessaAppLogin && typeof window.TessaAppLogin.mountUnlockButton === "function") {
        window.TessaAppLogin.mountUnlockButton(document.getElementById("authBio"), err);
      }
    }
    const doSignIn = async () => {
      const email = document.getElementById("authEmail").value.trim();
      const pass = document.getElementById("authPass").value;
      if (!email || !pass) { err.textContent = "Enter your email and password first — or just use the Google button above."; return; }
      err.textContent = "";
      // Stash for the biometric enrollment watcher (portal/app-login.js);
      // it only acts after a SUCCESSFUL sign-in inside the native app.
      window.__tessaPendingCreds = { email, pass };
      try { await firebase.auth().signInWithEmailAndPassword(email, pass); }
      catch (e) { window.__tessaPendingCreds = null; err.textContent = friendly(e); }
    };
    document.getElementById("authIn").onclick = doSignIn;
    // Enter must work like tapping Sign in (the box is not a <form>, so
    // the browser gives Enter no default action without this).
    const emailEl = document.getElementById("authEmail");
    const passEl = document.getElementById("authPass");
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
    const upBtn = document.getElementById("authUp");
    if (upBtn) upBtn.onclick = async () => {
      const email = document.getElementById("authEmail").value.trim();
      const pass = document.getElementById("authPass").value;
      if (!email || !pass) { err.textContent = "Enter an email and a password (6+ characters) to create your account."; return; }
      err.textContent = "";
      window.__tessaPendingCreds = { email, pass };
      try { await firebase.auth().createUserWithEmailAndPassword(email, pass); }
      catch (e) { window.__tessaPendingCreds = null; err.textContent = friendly(e); }
    };
    document.getElementById("authForgotPass").onclick = async (ev) => {
      ev.preventDefault();
      const email = document.getElementById("authEmail").value.trim();
      if (!email) { err.textContent = "Type your email above first, then tap Forgot password — a reset link gets emailed to you."; return; }
      err.textContent = "";
      try {
        await firebase.auth().sendPasswordResetEmail(email);
        hint.textContent = "Password reset email sent to " + email + " — check your inbox and follow the link.";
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
      window.TowerAuth.user = u;
      render();
      if (first) { first = false; resolveReady(u); }
      if (typeof window.towerOnAuth === "function") window.towerOnAuth(u);
    });
  } catch (e) {
    if (area) area.innerHTML = '<span class="badge">Auth unavailable: ' + e.message + '</span>';
    resolveReady(null);
  }
  render();
})();
