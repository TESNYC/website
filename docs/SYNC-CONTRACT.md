# Command Tower ↔ Google Sheets Sync Contract

Master Hours For Staff is the source of truth for shifts and payroll.
Spreadsheet ID: `1Fbr7E1tPAG6LGBaztDwziTcZ_g9CFtbwAlnQdvI9AKo`
Coordination sheet ID: `1-8CtcMGxoRaNhF8PDgx3AK57Kyqt5l05a68aQJgVeUc`

## Master Hours columns (year tabs: 2025, 2026)

| Col | Field | Written by Tower? |
|-----|-------|-------------------|
| A | Last | yes |
| B | First | yes |
| C | Month (name) | yes |
| D | Day | yes |
| E | Year | yes |
| F | Event | yes |
| G | Start | yes |
| H | End | yes |
| I | Job | yes |
| J | Hours | yes |
| K | Pay Rate | yes |
| L | Total | NO — sheet formula: `=J*K` plus `+N` when Balance to Min is set |
| M | Expenses | yes |
| N | Balance to Min | yes |
| O | Daily Total | NO — sheet formula: `=L` plus `+M` when Expenses are set |
| P | Event Total | NO — sheet formula: sum of the event group's Daily Totals |
| Q | Paid date | yes |
| R | Shift ID | yes — stable key for edits |

Verified 2026-11-29 against the live sheet: formulas vary by row exactly as
above (e.g. row 2 `L: =J2*K2+N2`, `O: =L2`; row 3 `L: =K3*J3`, `O: =M3+L3`).
The sync endpoint must replicate this pattern on new rows and must NEVER
overwrite columns L, O, or P on existing rows.

## Endpoint contract (Firebase Cloud Function on Blaze, or Apps Script web app)

### GET `?action=shifts&tab=2026`
Returns a JSON array of shift objects:
```json
[{"shiftId":"...","last":"Barra","first":"Joseph","month":"November","day":11,
  "year":2026,"event":"UFC 322","start":"10:00 AM","end":"10:00 PM",
  "job":"Airport Greeter JFK","hours":12,"rate":30,"expenses":0,
  "balanceToMin":0,"paidDate":""}]
```
`city` is a Tower-only field (not a sheet column today); it is stored in
Firestore keyed by Shift ID until/unless a City column is added to the sheet.

### POST `{ "action": "saveShift", "tab": "2026", "shift": { ... } }`
- If `shiftId` matches an existing row's column R: update that row's input
  columns only (A–K, M, N, Q).
- Otherwise: append a new row, set the L and O formulas per the pattern
  above, and assign a Shift ID if one was not supplied.
- After writing, READ THE ROW BACK and return it as stored in the sheet.
  The Tower displays the returned values — a save is only "verified" when
  the read-back matches.

### Owed rule — YELLOW = OWED (verified 2026-11-29)
A shift is **owed** when its entire row is highlighted pale yellow in the
sheet (background rgb 1, 0.95, 0.8 — Google Sheets light yellow #FFF2CC
family). The endpoint must read each row's background color and return
`"owed": true/false`. The Paid date column does NOT decide owed status.
Single orange/pink cells on some rows are cell-level flags, not row status.

Snapshot at verification (2026 tab): 366 shift rows, 31 yellow rows,
owed = $6,375.00 pay + $308.75 expenses = **$6,683.75** on the Daily Total
basis. (For the Tower's headline number, sum Daily Total of yellow rows.)

### Conflict rule
For money, the sheet wins. If the sheet row changed since the Tower loaded
it, the endpoint returns the current sheet row and the Tower shows it
instead of overwriting.

## Coordination sheet
Tabs are events/cities (tab title = event name). Columns:
Date/Time | Name | Flight | Driver | Greeter — one row per guest/pickup.
The Staff Portal (Phase 2) renders these rows as job-info cards, filtered
to the logged-in staffer once Firebase Auth is connected.
