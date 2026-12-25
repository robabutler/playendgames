/* playendgames+ – js/storage.js
   Daily streak, and tries and the day's best for each position (saved in this browser).
   One of the app's script files (modules): what it uses from the others is listed below. */

import { TODAY } from "./positions.js";
import { G } from "./state.js";
import { signedIn } from "./account.js";

/* =====================================================================
   9. DAILY STREAK  (saved in this browser's localStorage as "pe-streak")
   ===================================================================== */
export function dayKey(d){ return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); }

// The streak to show (from v4.10): signed in, the account's (profiles.streak, fetched by
// js/cloud.js into G.acct), or the copy of it kept here for when it can't be fetched; signed out,
// this browser's own.
// v9.4: the two are kept apart. "pe-streak" is only days played signed out, so a new account can take
// over only those (js/cloud.js adoptStreak). "pe-acct-streak" is the account's, forgotten on signing
// out or deleting the account (js/account.js forget())
export function readStreak(){ return G.acct || (signedIn() && readKept("pe-acct-streak")) || readLocalStreak(); }
export function readLocalStreak(){ return readKept("pe-streak") || {n: 0, last: null}; }
function readKept(name){
  try { const r = JSON.parse(localStorage.getItem(name) || "null"); if (r && typeof r.n === "number" && r.last) return r; } catch (e) {}
  return null;
}
export const hasAcctCopy = () => !!readKept("pe-acct-streak");
export function keepAcctStreak(r){ if (r && r.last) { try { localStorage.setItem("pe-acct-streak", JSON.stringify(r)); } catch (e) {} } }
export function clearLocalStreak(){ try { localStorage.removeItem("pe-streak"); } catch (e) {} }

/* Tries and the day's best, for each position (from v3.14; before that, only today's).
   - A position is known by its code (today's D code, or a favourite's U or D code) or, with
     no code, by its FEN without the move counters ("fen:…"). Once a position gets a code (e.g.
     favourited part-way through the day), tries under both names are added together.
   - "pe-tries" {day, by: {position: n}}: games finished or left part-way today.
   - "pe-day-best" {day, by: {position: score}}: the best +score today.
   Both reset each day. Signed in, the database count is fetched when a game starts and the
   higher of the two is used (js/cloud.js), so the count matches across devices. */
const fenKey = f => String(f || "").trim().split(/\s+/).slice(0, 4).join(" ");
// The names a position is known by: [its code or its FEN key, its FEN key]
function names(fen, code){   // code (v8.9.1): the position's code, when it's known already
  fen = fen || G.fen0 || TODAY.fen;
  const fk = "fen:" + fenKey(fen);
  let id = code || (G.idOf ? G.idOf(fen) : null);   // favourites and today's position (js/favourites.js)
  if (!id && TODAY.saved && fenKey(fen) === fenKey(TODAY.fen)) id = TODAY.id;
  return id ? [id, fk] : [fk];
}
export const posKey = fen => names(fen)[0];
function readMap(name){
  let r = null;
  try { r = JSON.parse(localStorage.getItem(name) || "null"); } catch (e) {}
  return r && r.day === dayKey(new Date()) && r.by && typeof r.by === "object" ? r : {day: dayKey(new Date()), by: {}};
}
function writeMap(name, r){ try { localStorage.setItem(name, JSON.stringify(r)); } catch (e) {} }

// Tries today at a position (by default the one being played)
export function readAttempts(fen){
  const by = readMap("pe-tries").by;
  return names(fen).reduce((n, k) => n + (by[k] || 0), 0);
}
// One more try at the position being played; returns which try it was (1 for the first)
export function recordAttempt(){
  if (PE_TEST) return 1;   // admin.html's test mode: nothing saved (index.html)
  const r = readMap("pe-tries"), k = posKey();
  r.by[k] = (r.by[k] || 0) + 1;
  writeMap("pe-tries", r);
  return readAttempts();
}
// v6.14: wins today at a position ("pe-wins" {day, by}, beside "pe-tries"), for the status line
export function readWins(fen, code){
  const by = readMap("pe-wins").by;
  return names(fen, code).reduce((n, k) => n + (by[k] || 0), 0);
}
export function recordWin(){
  if (PE_TEST) return;
  const r = readMap("pe-wins"), k = posKey();
  r.by[k] = (r.by[k] || 0) + 1;
  writeMap("pe-wins", r);
}
// The account says there have been n wins today at this position (js/cloud.js): use it if it's more
export function winsAtLeast(fen, n){
  if (PE_TEST || !(n > readWins(fen))) return false;
  const r = readMap("pe-wins"), k = posKey(fen), other = readWins(fen) - (r.by[k] || 0);
  r.by[k] = n - other;
  writeMap("pe-wins", r);
  return true;
}
// The database says there have been n tries today at this position (js/cloud.js): use it
// if it's more than this browser knows about
export function triesAtLeast(fen, n){
  if (PE_TEST || !(n > readAttempts(fen))) return false;
  const r = readMap("pe-tries"), k = posKey(fen), other = readAttempts(fen) - (r.by[k] || 0);
  r.by[k] = n - other;
  writeMap("pe-tries", r);
  return true;
}
// The best +score today at the position being played (or null)
export function readDayBest(){
  const by = readMap("pe-day-best").by;
  const v = names().map(k => by[k]).filter(x => typeof x === "number");
  return v.length ? Math.max(...v) : null;
}
export function writeDayBest(score){
  if (PE_TEST) return;
  const r = readMap("pe-day-best");
  r.by[posKey()] = score;
  writeMap("pe-day-best", r);
}
export const ordinal = n => n + ((n % 100 >= 11 && n % 100 <= 13) ? "th" : ({1: "st", 2: "nd", 3: "rd"}[n % 10] || "th"));

// Called when a game finishes: +1 if you also played yesterday, otherwise start again at 1
// Signed in, the account's copy goes up the same way (the database does it too when the try is saved)
export function recordPlay(){
  if (PE_TEST) return;
  const now = new Date(), t = dayKey(now), y = dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
  const next = r => r.last === t ? r : {n: r.last === y ? r.n + 1 : 1, last: t};   // already counted today: as it was
  if (signedIn()) {   // v9.4: the account's only
    const a = next(readStreak());
    if (G.acct) G.acct = a;
    keepAcctStreak(a);
    return;
  }
  const r = readLocalStreak();
  if (r.last !== t) { try { localStorage.setItem("pe-streak", JSON.stringify(next(r))); } catch (e) {} }
}
