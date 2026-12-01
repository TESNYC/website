/* Live client board (POB automation) — public, read-only.
 * The board id in the link IS the key: anyone holding the link sees
 * the board; trips clear in real time as greeters post POB in the
 * event chat and the bot marks them completed. Optional soft PIN if
 * Bismark sets one in the Tower (a deterrent, not a lock). */
(function(){
  const qs = new URLSearchParams(location.search);
  const boardId = qs.get("b") || "";
  const errBox = document.getElementById("boardErr");
  function fail(msg){ errBox.textContent = msg; errBox.style.display = ""; document.getElementById("boardMain").style.display = "none"; }
  function escB(s){ return String(s == null ? "" : s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }

  if (!boardId) { fail("This board link is incomplete. Please use the full link you were sent."); return; }
  if (!firebase.apps.length) firebase.initializeApp(FIREBASE_CONFIG);
  const db = firebase.firestore();
  const boardRef = db.collection("boards").doc(boardId);

  let unlocked = false;
  boardRef.onSnapshot(snap => {
    if (!snap.exists) { fail("This board could not be found. The link may have changed — please ask for the current one."); return; }
    const b = snap.data();
    document.getElementById("boardTitle").textContent = (b.event || "Live Board").toUpperCase();
    document.getElementById("boardSub").textContent = b.datesLabel || "";
    document.title = (b.event || "Live Board") + " — Travel Event Staffing";
    if (b.pin && !unlocked) {
      if (sessionStorage.getItem("boardPin:" + boardId) === b.pin) { unlocked = true; }
      else {
        document.getElementById("pinGate").style.display = "";
        document.getElementById("boardMain").style.display = "none";
        document.getElementById("pinBtn").onclick = () => {
          const v = document.getElementById("pinInput").value.trim();
          if (v === b.pin) { unlocked = true; sessionStorage.setItem("boardPin:" + boardId, v); start(b); }
          else document.getElementById("pinMsg").textContent = "That PIN doesn't match.";
        };
        return;
      }
    }
    start(b);
  }, err => fail("This board could not be loaded. Please check your connection and refresh."));

  let started = false;
  function start(board){
    document.getElementById("pinGate").style.display = "none";
    document.getElementById("boardMain").style.display = "";
    if (started) { renderVisibility(board); return; }
    started = true;
    boardRef.collection("trips").onSnapshot(qs2 => {
      const trips = [];
      qs2.forEach(d => trips.push(Object.assign({ id: d.id }, d.data())));
      trips.sort((a, b) => (a.sort || 0) - (b.sort || 0));
      const pend = trips.filter(t => t.status !== "completed");
      const done = trips.filter(t => t.status === "completed")
        .sort((a, b) => ((b.pobAt && b.pobAt.seconds) || 0) - ((a.pobAt && a.pobAt.seconds) || 0));
      document.getElementById("pendCount").textContent = "— " + pend.length + " waiting";
      document.getElementById("pendBody").innerHTML = pend.length
        ? pend.map(t => `<tr><td><strong>${escB(t.name)}</strong></td><td>${escB(t.flight)}</td><td>${escB(t.when)}</td><td>${escB(t.driver)}</td><td>${escB(t.greeter)}</td></tr>`).join("")
        : `<tr><td colspan="5" style="color:#7bc47f"><strong>All pickups completed ✓</strong></td></tr>`;
      document.getElementById("doneCount").textContent = "— " + done.length + " completed";
      document.getElementById("doneBody").innerHTML = done.map(t =>
        `<tr><td><strong>${escB(t.name)}</strong></td><td>${escB(t.flight)}</td><td>${escB(t.pobTime || "")}</td><td>${escB(t.pobBy || t.greeter || "")}</td></tr>`).join("");
      renderVisibility(board, done.length);
    }, err => fail("The trip list could not be loaded. Please refresh."));
  }
  function renderVisibility(board, doneCount){
    const show = board.showCompleted !== false && (doneCount == null || doneCount > 0 || started);
    document.getElementById("donePanel").style.display = (board.showCompleted === false) ? "none" : "";
  }
})();
