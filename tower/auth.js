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
    area.innerHTML =
      '<div style="display:grid;gap:8px;width:100%">' +
        '<button id="authGoogle" style="font-size:1rem;padding:12px 18px">Sign in with Google</button>' +
        '<div id="authErr" style="color:#e06c5c;min-height:1em"></div>' +
        '<details><summary style="color:var(--mut);cursor:pointer;font-size:.85rem">' + (allowUp ? "Email &amp; password — sign in or sign up" : "Admin email &amp; password sign-in") + '</summary>' +
          '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px">' +
            '<input id="authEmail" type="email" placeholder="Email" autocomplete="username">' +
            '<input id="authPass" type="password" placeholder="Password" autocomplete="current-password">' +
            '<button class="small" id="authIn">Sign in</button>' +
            (allowUp ? '<button class="small ghost" id="authUp">Sign up</button>' : '') +
          '</div></details>' +
      '</div>';
    const err = document.getElementById("authErr");
    document.getElementById("authGoogle").onclick = async () => {
      err.textContent = "";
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
    document.getElementById("authIn").onclick = async () => {
      const email = document.getElementById("authEmail").value.trim();
      const pass = document.getElementById("authPass").value;
      if (!email || !pass) { err.textContent = "Enter your email and password first — or just use the Google button above."; return; }
      err.textContent = "";
      try { await firebase.auth().signInWithEmailAndPassword(email, pass); }
      catch (e) { err.textContent = friendly(e); }
    };
    const upBtn = document.getElementById("authUp");
    if (upBtn) upBtn.onclick = async () => {
      const email = document.getElementById("authEmail").value.trim();
      const pass = document.getElementById("authPass").value;
      if (!email || !pass) { err.textContent = "Enter an email and a password (6+ characters) to create your account."; return; }
      err.textContent = "";
      try { await firebase.auth().createUserWithEmailAndPassword(email, pass); }
      catch (e) { err.textContent = friendly(e); }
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
