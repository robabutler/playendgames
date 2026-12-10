/* playendgames+ – js/par.js
   Par and the move score on the result screen (from v4.16 "moves compared with par", built in v4.21).
   One of the app's script files (modules): what it uses from the others is listed below.

   Par is the number of White moves to win along the rating script's line (position_ratings.white_moves,
   exact from the tablebase once 7 or fewer pieces are left). It is fetched when a game starts with the
   database function position_par (by the position's code, or by its pieces for a daily position played
   without one), signed in or not. A position not rated yet, or whose line never finished, has no par.

   The move score (Rob, 10 December 2026: start with 2 points per move and see how it works):
       100 − PAR_PENALTY × (your moves − par), never above 100 or below 0
   so par 14 and a win in 17 moves is 94%. Only for a win with a known par; otherwise the result
   screen shows the plain move count, as the game screen always does. Your moves are White's moves in
   the game as it finished (taken-back moves don't count). */

import { G } from "./state.js";
import { SB_URL, SB_KEY } from "./today.js";
import { session, signedIn } from "./account.js";
import { gameResult, moveList } from "./screen.js";

export const PAR_PENALTY = 2;   // points off for each move over par

// When a game starts: fetch the position's par (G.par: a number, or null while unknown or if none)
export async function fetchPar(){
  G.par = null;
  if (PE_TEST || !G.fen0 || typeof fetch === "undefined") return;
  const fen = G.fen0, ver = G.ver, id = G.idOf ? G.idOf(fen) : null;
  try {
    const headers = {apikey: SB_KEY, "Content-Type": "application/json"};
    if (signedIn()) { const s = await session(); if (s) headers.Authorization = "Bearer " + s.access_token; }
    const r = await fetch(SB_URL + "/rest/v1/rpc/position_par", {method: "POST", headers,
      body: JSON.stringify(id ? {p_id: id} : {p_fen: fen})});
    if (!r.ok) return;   // a database without position_par yet: no score
    const n = await r.json();
    if (G.fen0 !== fen || G.ver < ver) return;   // another game started meanwhile
    G.par = typeof n === "number" && n > 0 ? n : null;
    moveList();   // the result screen may already be showing
  } catch (e) {}
}

// White's moves in the game as it finished
const myMoves = () => G.chess ? G.chess.history({verbose: true}).filter(m => m.color === "w").length : 0;

// The move score (0–100) for this game, or null: a win with a known par only
export function moveScore(){
  if (!G.endShown || G.watch || !G.par || gameResult() !== "win") return null;
  return Math.max(0, Math.min(100, 100 - PAR_PENALTY * Math.max(0, myMoves() - G.par)));
}

// Set-up: fetch par whenever a game starts (called by js/app.js, after initCloud)
export function initPar(){
  const before = G.onLoad;
  G.onLoad = () => { if (before) before(); fetchPar(); };
  fetchPar();
}
