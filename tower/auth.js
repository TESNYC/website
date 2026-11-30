/* Command Tower — Firebase Auth gate
 * Uses the Firebase compat SDK (loaded in index.html). Exposes:
 *   TowerAuth.user        — current Firebase user or null
 *   TowerAuth.ready       — Promise resolving on first auth state
 *   TowerAuth.getIdToken()— fresh ID token for the sync endpoint, or ""
 * Calls window.towerOnAuth() whenever sign-in state changes so tower.js
 * can (re)load data. The sync endpoint verifies the ID token server-side
 * and only serves admins, so payroll data is never public. */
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

  function render() {
    if (!area) return;
    const u = window.TowerAuth.user;
    if (u) {
      area.innerHTML = '<span class="badge">Signed in: ' + u.email + '</span> ' +
        '<button class="small ghost" id="authOut">Sign out</button>';
      document.getElementById("authOut").onclick = () => window.TowerAuth.signOut();
    } else {
      area.innerHTML =
        '<input id="authEmail" type="email" placeholder="Email" autocomplete="username">' +
        '<input id="authPass" type="password" placeholder="Password" autocomplete="current-password">' +
        '<button class="small" id="authIn">Sign in</button>' +
        '<button class="small ghost" id="authGoogle">Sign in with Google</button>' +
        '<span id="authErr" style="color:#e06c5c"></span>';
      document.getElementById("authIn").onclick = async () => {
        const email = document.getElementById("authEmail").value.trim();
        const pass = document.getElementById("authPass").value;
        try { await firebase.auth().signInWithEmailAndPassword(email, pass); }
        catch (e) { document.getElementById("authErr").textContent = " " + e.message; }
      };
      document.getElementById("authGoogle").onclick = async () => {
        // Redirect flow: popup sign-in is unreliable in mobile browsers/webviews.
        try { await firebase.auth().signInWithRedirect(new firebase.auth.GoogleAuthProvider()); }
        catch (e) { document.getElementById("authErr").textContent = " " + e.message; }
      };
    }
  }

  try {
    firebase.initializeApp(FIREBASE_CONFIG);
    // Surface any error from a redirect sign-in round-trip.
    firebase.auth().getRedirectResult().catch(e => {
      if (area) area.insertAdjacentHTML("beforeend", '<span style="color:#e06c5c"> Sign-in error: ' + e.message + '</span>');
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
