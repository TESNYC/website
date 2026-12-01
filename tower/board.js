/* Coordination — Live (redesign, Dec 1 2026).
 * The Coordination Google Sheet IS the list — there are no separate
 * board objects. This public page polls the sync endpoint's public
 * "board" action, which returns the trips still in play: a trip
 * disappears from here when it reaches a terminal status (POB /
 * No-show / Cancelled / Declined), and in-progress trips (Accepted,
 * Arrived, Landed, With client) show with a status chip. Statuses
 * land on the sheet from the portal trip cards (the primary flow)
 * or the chat bot's Name/Time/POB scrub. Internal live view — the
 * client has no page; they get a text. No login.
 * Optional ?e=<event> shows one event only (and titles the page). */
(function(){
  const qs = new URLSearchParams(location.search);
  const onlyEvent = (qs.get("e") || "").trim();
  const EXEC_URL = "https://script.google.com/macros/s/AKfycbwF6vA8NZbtkh2DX2OG77QMvk814-ayzmnmkvetkClBnZeRjFyYwCCpRNgYVfexO2igfQ/exec";
  const body = document.getElementById("boardBody");
  const errBox = document.getElementById("boardErr");
  function escB(s){ return String(s == null ? "" : s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }

  if (onlyEvent) {
    document.getElementById("boardTitle").textContent = onlyEvent.toUpperCase();
    document.title = onlyEvent + " — Coordination Live — Travel Event Staffing";
  }

  async function tick(){
    try {
      const r = await (await fetch(EXEC_URL + "?action=board")).json();
      if (!r || r.error) throw new Error((r && r.error) || "bad response");
      let rows = r.rows || [];
      if (onlyEvent) rows = rows.filter(x => String(x.event).trim().toLowerCase() === onlyEvent.toLowerCase());
      errBox.style.display = "none";
      document.getElementById("boardUpdated").textContent =
        "Updated " + new Date().toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", second: "2-digit" });
      if (!rows.length) {
        body.innerHTML = `<tr><td colspan="5" style="color:#7bc47f"><strong>All pickups completed ✓</strong></td></tr>`;
        return;
      }
      let html = "", lastEvent = null;
      rows.forEach(x => {
        if (!onlyEvent && x.event !== lastEvent) {
          lastEvent = x.event;
          html += `<tr><td colspan="5" style="color:var(--gold-light);font-weight:700;background:rgba(247,213,123,.06)">${escB(x.event)}</td></tr>`;
        }
        const chip = x.status ? ` <span style="border:1px solid var(--gold);color:var(--gold-light);border-radius:999px;padding:0 7px;font-size:.75rem;white-space:nowrap">${escB(x.status)}</span>` : "";
        html += `<tr><td><strong>${escB(x.name)}</strong>${chip}</td><td>${escB(x.when)}</td><td>${escB(x.flight)}</td><td>${escB(x.driver)}</td><td>${escB(x.greeter)}</td></tr>`;
      });
      body.innerHTML = html;
    } catch (e) {
      errBox.textContent = "Couldn't reach the list — retrying…";
      errBox.style.display = "";
    }
  }
  tick();
  setInterval(tick, 15000);
})();
