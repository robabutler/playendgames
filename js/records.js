/* playendgames+ – js/records.js (from v5.1)
   Your records at the position on the result screen: "Best 92%" under Accuracy and
   "Fastest 0:42" under Time, from every earlier try at this position (any day, any opponent
   strength), or "New best!!" / "New fastest!!" when this game beats them.
   One of the app's script files (modules): what it uses from the others is listed below.

   - Fetched when a game starts (like par, js/par.js), so the try being played isn't counted in
     its own record: signed in, for a position with a code only (today's, a favourite, one you
     set up). Signed out, or a position with no code: nothing is shown.
   - Best accuracy: the highest of each try's Accuracy (saved in its game record, results.games,
     from v4.16) and results.best_accuracy / first_accuracy (from v3.3, for older tries). Any
     result counts.
   - Fastest: the quickest win (results.fastest_win_secs, from v3.19), in whole seconds of your
     own thinking time, as the Time figure shows. Only a win can be a new fastest.
   - With no earlier try, Best shows this game's accuracy and Fastest this win's time. A tie
     isn't new. */

import { $ } from "./dom.js";
import { G } from "./state.js";
import { rest, signedIn } from "./account.js";
import { gameResult } from "./screen.js";

// When a game starts: G.rec = {acc, fast} (numbers or null), or null if there's nothing to show
export async function fetchRecords(){
  G.rec = null;
  if (PE_TEST || !G.fen0 || !signedIn()) return;
  const fen = G.fen0, ver = G.ver, id = G.idOf ? G.idOf(fen) : null;
  if (!id) return;
  const ask = cols => rest("results?select=" + cols + "&position_id=eq." + encodeURIComponent(id));
  let rows;
  try {
    try { rows = await ask("best_accuracy,first_accuracy,fastest_win_secs,games"); }
    catch (e) { if (e.status !== 400) throw e; rows = await ask("best_accuracy,first_accuracy"); }
  } catch (e) { return; }
  if (G.fen0 !== fen || G.ver < ver) return;   // another game started meanwhile
  let acc = null, fast = null;
  const more = v => { const n = Number(v); if (v !== null && v !== undefined && v !== "" && isFinite(n)) acc = acc === null ? n : Math.max(acc, n); };
  for (const r of rows || []) {
    more(r.best_accuracy); more(r.first_accuracy);
    for (const g of Array.isArray(r.games) ? r.games : []) {
      const m = g && /\[Accuracy "([\d.]+)"\]/.exec(g.pgn || "");
      if (m) more(m[1]);
    }
    if (r.fastest_win_secs !== null && r.fastest_win_secs !== undefined)
      fast = fast === null ? r.fastest_win_secs : Math.min(fast, r.fastest_win_secs);
  }
  // Tries finished on this page may not have reached the database yet (a try is saved once its
  // analysis is done, up to 20 s later), so they're added in here as well
  const mine = seen[id];
  if (mine) {
    if (mine.acc !== null) acc = acc === null ? mine.acc : Math.max(acc, mine.acc);
    if (mine.fast !== null) fast = fast === null ? mine.fast : Math.min(fast, mine.fast);
  }
  G.rec = {acc, fast};
  showRecords();   // the result screen may already be showing
}

const seen = {};   // records from tries finished on this page, by position code: {acc, fast}
const mmss = s => Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
// This game's time in whole seconds, as js/cloud.js saves it for a win
const mySecs = () => G.t0 === null ? 0 : Math.max(0, Math.round(((G.tEnd === null ? Date.now() : G.tEnd) - G.t0) / 1000));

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
    const k = seen[id] || (seen[id] = {acc: null, fast: null});
    if (a !== null && a !== undefined) k.acc = k.acc === null ? a : Math.max(k.acc, a);
    if (gameResult() === "win") k.fast = k.fast === null ? mySecs() : Math.min(k.fast, mySecs());
  }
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
