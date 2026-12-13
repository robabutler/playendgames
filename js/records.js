/* playendgames+ – js/records.js (from v5.1)
   Your records at the position on the result screen, against your earlier tries TODAY (from v5.2;
   v5.1 compared with all time): "Best 92%" under Accuracy and "Fastest 0:42" under Time, or
   "New best!!" / "New fastest!!" when this game beats them; and from v5.2 a new fewest moves marks
   the line under Moves in the accent: "4 · par 2!!" (or "New fewest!!" when there's no par).
   One of the app's script files (modules): what it uses from the others is listed below.

   - "Today" is the day the tries count for, as js/cloud.js saves them (today's position keeps the
     day it was opened on). Any opponent strength.
   - Fetched when a game starts (like par, js/par.js), so the try being played isn't counted in
     its own record: signed in, for a position with a code only (today's, a favourite, one you
     set up). Signed out, or a position with no code: nothing is shown.
   - Best accuracy: the highest of each try's Accuracy (saved in its game record, results.games,
     from v4.16) and results.best_accuracy / first_accuracy. Any result counts.
   - Fastest: the quickest win (results.fastest_win_secs), in whole seconds of your own thinking
     time, as the Time figure shows. Fewest: the fewest White moves in a win (results.fewest_moves).
     Only a win can be a new fastest or fewest.
   - With no earlier try today, Best shows this game's accuracy and Fastest this win's time (not
     "new"). A tie isn't new. */

import { $ } from "./dom.js";
import { G } from "./state.js";
import { rest, signedIn } from "./account.js";
import { gameResult, moveList } from "./screen.js";
import { TODAY } from "./positions.js";
import { dayKey } from "./storage.js";

// When a game starts: G.rec = {acc, fast} (numbers or null), or null if there's nothing to show
export async function fetchRecords(){
  G.rec = null;
  if (PE_TEST || !G.fen0 || !signedIn()) return;
  const fen = G.fen0, ver = G.ver, id = G.idOf ? G.idOf(fen) : null;
  if (!id) return;
  const day = dayFor(id);
  const ask = cols => rest("results?select=" + cols + "&position_id=eq." + encodeURIComponent(id) + "&day=eq." + day);
  let rows;
  try {
    try { rows = await ask("best_accuracy,first_accuracy,fastest_win_secs,fewest_moves,games"); }
    catch (e) { if (e.status !== 400) throw e; rows = await ask("best_accuracy,first_accuracy"); }
  } catch (e) { return; }
  if (G.fen0 !== fen || G.ver < ver) return;   // another game started meanwhile
  let acc = null, fast = null, fewest = null;
  const more = v => { const n = Number(v); if (v !== null && v !== undefined && v !== "" && isFinite(n)) acc = acc === null ? n : Math.max(acc, n); };
  for (const r of rows || []) {
    more(r.best_accuracy); more(r.first_accuracy);
    for (const g of Array.isArray(r.games) ? r.games : []) {
      const m = g && /\[Accuracy "([\d.]+)"\]/.exec(g.pgn || "");
      if (m) more(m[1]);
    }
    if (r.fastest_win_secs !== null && r.fastest_win_secs !== undefined)
      fast = fast === null ? r.fastest_win_secs : Math.min(fast, r.fastest_win_secs);
    if (r.fewest_moves !== null && r.fewest_moves !== undefined)
      fewest = fewest === null ? r.fewest_moves : Math.min(fewest, r.fewest_moves);
  }
  // Tries finished on this page may not have reached the database yet (a try is saved once its
  // analysis is done, up to 20 s later), so they're added in here as well
  const mine = seen[day + "/" + id];
  if (mine) {
    if (mine.fewest !== null) fewest = fewest === null ? mine.fewest : Math.min(fewest, mine.fewest);
    if (mine.acc !== null) acc = acc === null ? mine.acc : Math.max(acc, mine.acc);
    if (mine.fast !== null) fast = fast === null ? mine.fast : Math.min(fast, mine.fast);
  }
  G.rec = {acc, fast, fewest};
  showRecords();
  moveList();   // the line under Moves (new fewest)   // the result screen may already be showing
}

const seen = {};   // records from tries finished on this page, by "day/code": {acc, fast, fewest}
// The day tries at a position count for (as js/cloud.js): today's position keeps the day it was opened on
const dayFor = id => id === TODAY.id && TODAY.saved ? TODAY.day : dayKey(new Date());
// White's moves in the game as it stands (taken-back moves don't count)
const myMoves = () => G.chess ? G.chess.history({verbose: true}).filter(m => m.color === "w").length : 0;
// A new fewest moves: this game is a win in fewer moves than any earlier win today (for js/screen.js)
export const newFewest = () => !!(G.endShown && !G.watch && G.rec && G.rec.fewest !== null
  && gameResult() === "win" && myMoves() < G.rec.fewest);
const mmss = s => Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
// This game's time in whole seconds, as the Time figure shows it and js/cloud.js saves it for a win
// (v5.3: whole seconds gone, not rounded, so a 39.6 s win is 0:39 in both places)
const mySecs = () => G.t0 === null ? 0 : Math.max(0, Math.floor(((G.tEnd === null ? Date.now() : G.tEnd) - G.t0) / 1000));

/* The two lines, on the result screen only. a: this game's accuracy (or null while analysing).
   Called by updateAcc (js/screen.js) whenever the accuracy changes, and when the records arrive. */
export function showRecords(a){
  const ar = $("#acc-r"), tr = $("#clk-r");
  const off = el => { if (el) { el.hidden = true; el.classList.remove("new"); } };
  if (!G.endShown || G.watch || !G.rec) { off(ar); off(tr); return; }
  if (a === undefined) a = G.lastAcc;
  const set = (el, text, isNew) => { el.textContent = text; el.classList.toggle("new", isNew); el.hidden = false; };
  // Keep this game's figures for the next try at the position (see fetchRecords)
  const id = G.idOf ? G.idOf(G.fen0) : null;
  if (id) {
    const key = dayFor(id) + "/" + id;
    const k = seen[key] || (seen[key] = {acc: null, fast: null, fewest: null});
    if (a !== null && a !== undefined) k.acc = k.acc === null ? a : Math.max(k.acc, a);
    if (gameResult() === "win") {
      k.fast = k.fast === null ? mySecs() : Math.min(k.fast, mySecs());
      k.fewest = k.fewest === null ? myMoves() : Math.min(k.fewest, myMoves());
    }
  }
  // v5.10: the lines show on the result screen only, not on the game screen in the moment before it
  // opens, which made the stats box taller and moved the board (js/startup.js calls this again when it opens)
  if (!$("#end").classList.contains("show")) { off(ar); off(tr); return; }
  // Best accuracy
  if (ar) {
    const now = a === null || a === undefined ? null : Math.round(a), prev = G.rec.acc === null ? null : Math.round(G.rec.acc);
    if (now !== null && prev !== null && now > prev) set(ar, "New best!!", true);
    else if (prev !== null) set(ar, "Best " + prev + "%", false);
    else if (now !== null) set(ar, "Best " + now + "%", false);
    else off(ar);
  }
  // Fastest win
  if (tr) {
    const win = gameResult() === "win", now = win ? mySecs() : null, prev = G.rec.fast;
    if (now !== null && prev !== null && now < prev) set(tr, "New fastest!!", true);
    else if (prev !== null) set(tr, "Fastest " + mmss(prev), false);
    else if (now !== null) set(tr, "Fastest " + mmss(now), false);
    else off(tr);
  }
}

// Set-up: fetch the records whenever a game starts (called by js/app.js)
export function initRecords(){
  const before = G.onLoad;
  G.onLoad = () => { if (before) before(); fetchRecords(); };
  fetchRecords();
}
