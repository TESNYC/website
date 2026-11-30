# Travel Event Staffing — Website + Command Tower

Public website for Travel Event Staffing (TES) and the private Command Tower
operations app. Built to replace the Webflow + Memberstack + Sling stack
with one codebase, hosted on Firebase (Blaze plan — pay-as-you-go, no
subscription; expected cost at TES scale is $0 within free quotas).

## Structure

- `index.html`, `services.html`, `about.html`, `contact.html` — public site
  (content cloned from the live Webflow site, with the Nov 2026 SEO/FAQ/
  schema fixes built in)
- `assets/styles.css` — public site styles (black/gold TES theme)
- `tower/` — Command Tower, ONE page:
  - payroll owed (unpaid shifts), who's working on a selected day,
    job weather (Open-Meteo, free, no API key), create/edit shifts
  - `tower/sync.js` — Google Sheets sync adapter (demo / live modes)
- `docs/SYNC-CONTRACT.md` — how the Tower reads/writes Master Hours For
  Staff (the sheet stays the source of truth for payroll; no data is
  re-entered)
- `firebase.json`, `firestore.rules` — Firebase Hosting + security rules
  (applied when the Firebase project is created)

## Roadmap

1. **Phase 1** — public site clone + Command Tower (this build, v0.1:
   demo data until Firebase + sync endpoint are connected)
2. **Phase 2** — Staff Portal first (login, my schedule, my hours, what's
   owed to me, job-info cards from the Coordination sheet), then auto-text
3. **Phase 3** — notifications
4. **Phase 4** — job offers from the Tower to available staff
5. **Phase 5** — installable app (PWA from this same codebase)

## Data sources (sync, never re-type)

- Master Hours For Staff (Google Sheet) — shifts, rates, payroll
- Coordination (Google Sheet) — event / flight / driver / greeter info
- Firebase — logins, documents (Blaze storage), availability, job claims
