/* Command Tower — Google Sheets sync adapter
 *
 * Master Hours For Staff stays the source of truth for shifts & payroll.
 * The Tower NEVER keeps its own copy of payroll math:
 *   total       = hours * rate + balanceToMin        (sheet column L formula)
 *   daily total = total + expenses                   (sheet column O formula)
 *
 * Modes:
 *  - "demo": built-in sample rows + browser-local edits. Used until the live
 *    endpoint is connected. The header badge shows DEMO so it can never be
 *    mistaken for real payroll.
 *  - "live": talks to SYNC.endpoint — a small web endpoint (Firebase Cloud
 *    Function on Blaze, or an Apps Script web app) that reads/writes the
 *    sheet with the Sheets API. Contract: see docs/SYNC-CONTRACT.md.
 *
 * Sheet columns (2026 tab, A..R):
 * Last, First, Month, Day, Year, Event, Start, End, Job, Hours, Pay Rate,
 * Total(formula), Expenses, Balance to Min, Daily Total(formula),
 * Event Total(formula), Paid date, Shift ID
 */
const SYNC = {
  mode: "demo",            // switch to "live" when the endpoint is deployed
  endpoint: "",            // e.g. https://us-central1-<project>.cloudfunctions.net/sync
  sheetId: "1Fbr7E1tPAG6LGBaztDwziTcZ_g9CFtbwAlnQdvI9AKo", // Master Hours For Staff
  coordinationSheetId: "1-8CtcMGxoRaNhF8PDgx3AK57Kyqt5l05a68aQJgVeUc",
  yearTab: "2026"
};

/* OWED RULE (verified with Bismark 2026-11-29): in Master Hours, a shift is
   OWED when its whole row is highlighted pale yellow (sheet color
   rgb 1, 0.95, 0.8). The Paid date column alone does NOT decide it.
   In live mode the endpoint returns "owed": true/false per row from the
   row's background color. In demo mode the flag is set on the sample rows. */

/* Sample rows mirror the real sheet's shape so the layout can be reviewed.
   They are NOT real payroll. Real rows load in live mode. */
const SAMPLE_SHIFTS = [
  {shiftId:"DEMO-001",last:"Barra",first:"Joseph",month:"November",day:11,year:2026,event:"UFC 322",start:"10:00 AM",end:"10:00 PM",job:"Airport Greeter JFK",hours:12,rate:30,expenses:0,balanceToMin:0,paidDate:"",owed:true,city:"New York City"},
  {shiftId:"DEMO-002",last:"Barra",first:"Joseph",month:"November",day:12,year:2026,event:"UFC 322",start:"10:00 AM",end:"11:00 PM",job:"Airport Greeter JFK",hours:13,rate:30,expenses:0,balanceToMin:0,paidDate:"",owed:true,city:"New York City"},
  {shiftId:"DEMO-003",last:"Anvarov",first:"Shock",month:"October",day:8,year:2026,event:"Crystal Symphony",start:"8:00 AM",end:"5:00 PM",job:"Hospitality",hours:9,rate:60,expenses:50,balanceToMin:0,paidDate:"2026-10-20",owed:false,city:"Boston"}
];

function shiftTotal(s){ return (Number(s.hours)||0)*(Number(s.rate)||0)+(Number(s.balanceToMin)||0); }
function shiftDaily(s){ return shiftTotal(s)+(Number(s.expenses)||0); }
function shiftDate(s){
  const m = ["January","February","March","April","May","June","July","August","September","October","November","December"].indexOf(s.month);
  return new Date(Number(s.year), m < 0 ? 0 : m, Number(s.day));
}

const TowerSync = {
  async loadShifts(){
    if (SYNC.mode === "live") {
      const r = await fetch(SYNC.endpoint + "?action=shifts&tab=" + encodeURIComponent(SYNC.yearTab));
      if (!r.ok) throw new Error("Sync endpoint returned " + r.status);
      return await r.json();
    }
    const saved = localStorage.getItem("tes-tower-demo-shifts");
    return saved ? JSON.parse(saved) : JSON.parse(JSON.stringify(SAMPLE_SHIFTS));
  },
  async saveShift(shift){
    if (SYNC.mode === "live") {
      const r = await fetch(SYNC.endpoint, {method:"POST", headers:{"Content-Type":"application/json"},
        body: JSON.stringify({action:"saveShift", tab: SYNC.yearTab, shift})});
      if (!r.ok) throw new Error("Sync endpoint returned " + r.status);
      return await r.json(); // endpoint returns the row read back from the sheet for verification
    }
    const all = await this.loadShifts();
    const i = all.findIndex(s => s.shiftId === shift.shiftId);
    if (i >= 0) all[i] = shift; else all.push(shift);
    localStorage.setItem("tes-tower-demo-shifts", JSON.stringify(all));
    return shift;
  }
};
