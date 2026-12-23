/* playendgames+ – js/tablebase.js
   The endgame tablebase (from v4.20): with 7 or fewer pieces on the board (kings included) the
   game asks the Lichess tablebase (tablebase.lichess.ovh) for the exact answer, with Stockfish
   as the fallback when it can't be reached.
   One of the app's script files (modules): what it uses from the others is listed below.

   What uses it
   - The opponent at Master and Grandmaster (TB_FROM_ELO and up), and Watch a solution: the
     tablebase's best move, so Black always puts up the best defence. Beginner and Intermediate stay
     Stockfish at their Elo (a weaker Black is meant).
   - The analysis behind the evaluation, the move ratings, accuracy, White's best move and the key
     moments (js/analysis.js): the exact result, the best move, and the moves to mate where the
     tablebase knows it. "Cursed" wins and "blessed" losses (won or lost on the board but drawn
     by the fifty-move rule) count as draws.
   - A position the tablebase doesn't answer (offline, slow, or no reply within TB_WAIT_MS) uses
     Stockfish alone, as before v4.20.

   Each position is asked once (TB_CACHE, by the first four parts of its FEN). Only the position is
   sent, nothing about the player (see the privacy policy). Lichess asks for reasonable use of
   its free service: one request per new position, never more than one at a time. */

import { Engine } from "./engine.js";

export const TB_URL = "https://tablebase.lichess.ovh/standard?fen=";
export const TB_MAX_PIECES = 7;   // kings included
export const TB_WAIT_MS = 2500;   // the longest wait for an answer before Stockfish is used instead
export const TB_SHOW_MATE = 10;   // longer tablebase mates show Stockfish's evaluation instead (Rob, 11 December 2026)
export const MASTER_ELO = 2800;   // Master: Stockfish's setting with 8 or more pieces, about 11 half-moves ahead (2200 until v8.8; Rob, 23 December 2026)
export const TB_FROM_ELO = 2200;  // the opponent uses the tablebase from Master (2200) up: Master and Grandmaster (Rob, 10 December 2026)

const TB_CACHE = {};
const key = fen => fen.split(" ").slice(0, 4).join(" ");
export const tbPieces = fen => fen.split(" ")[0].replace(/[^a-zA-Z]/g, "").length;
export const tbSize = fen => tbPieces(fen) <= TB_MAX_PIECES;

let queue = Promise.resolve();   // one request at a time
function ask(fen){
  const run = () => new Promise(resolve => {
    const ctl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const t = setTimeout(() => { if (ctl) ctl.abort(); resolve(null); }, TB_WAIT_MS);
    fetch(TB_URL + encodeURIComponent(fen.replace(/_/g, " ")), ctl ? {signal: ctl.signal} : {})
      .then(r => r.ok ? r.json() : null)
      .then(j => { clearTimeout(t); resolve(j && j.category ? j : null); })
      .catch(() => { clearTimeout(t); resolve(null); });
  });
  const p = queue.then(run, run);
  queue = p.catch(() => {});
  return p;
}

// The tablebase's answer for a position (a Promise of the Lichess reply, or null), asked once
export function tbProbe(fen){
  if (typeof fetch === "undefined" || !tbSize(fen)) return Promise.resolve(null);
  const k = key(fen);
  if (!(k in TB_CACHE)) TB_CACHE[k] = ask(fen).then(j => { if (!j) delete TB_CACHE[k]; return j; });   // a failed ask is tried again next time
  return TB_CACHE[k];
}

// The result for the side to move: "win", "draw" or "loss" ("maybe" wins and losses count as
// such; cursed wins and blessed losses are draws by the fifty-move rule), or null if unknown
export function tbResult(j){
  if (!j) return null;
  const c = j.category;
  if (c === "win" || c === "maybe-win") return "win";
  if (c === "loss" || c === "maybe-loss") return "loss";
  if (c === "draw" || c === "cursed-win" || c === "blessed-loss") return "draw";
  return null;
}
// Moves to mate from the side to move's view (positive: mates; negative: is mated), or null
export function tbMate(j){
  if (!j || typeof j.dtm !== "number" || !j.dtm) return null;
  const n = Math.ceil(Math.abs(j.dtm) / 2);
  return j.dtm > 0 ? n : -n;
}
// The best move (UCI, e.g. "h7h8q"), or null. Lichess lists the moves best first.
export const tbBest = j => j && j.moves && j.moves.length ? j.moves[0].uci : null;

/* Analysis with the tablebase's exact answer (from the side to move's view, as Stockfish's):
   sf is Stockfish's own analysis of the same position ({s, mate, best}).
   - draw: 0
   - win or loss with a known distance to mate: a forced mate, e.g. mate in 9
   - win or loss without one (7 pieces): Stockfish's score, but never short of a clear win
     (±10 pawns) or past a mate it hasn't found
   The best move is always the tablebase's. Stockfish's own figures are kept as sf ({s, mate}), for
   showing a long mate as Stockfish's evaluation (see shownEval). */
export function withTablebase(sf, j){
  const r = tbResult(j);
  if (!r) return sf;
  const best = tbBest(j) || (sf && sf.best) || null, own = sf ? {s: sf.s, mate: sf.mate} : null;
  if (r === "draw") return {s: 0, mate: null, best, tb: "draw", sf: own};
  const m = tbMate(j);
  if (m) return {s: m > 0 ? 100000 - m : -100000 - m, mate: m, best, tb: r, sf: own};
  const s0 = sf ? sf.s : 0;
  if (r === "win") return {s: Math.max(1000, s0), mate: sf && sf.mate > 0 ? sf.mate : null, best, tb: r, sf: own};
  return {s: Math.min(-1000, s0), mate: sf && sf.mate < 0 ? sf.mate : null, best, tb: r, sf: own};
}

/* What the evaluation shows for an analysis (v4.22): the same {s, mate} figures, except that a
   tablebase mate longer than TB_SHOW_MATE moves (e.g. mate in 27 from the start of a rook ending)
   shows Stockfish's own evaluation instead (e.g. +5.4), as most chess programs do. If Stockfish
   itself sees a mate there, the tablebase's exact count is shown. Everything else (the move
   ratings, Black's moves, par, the game record) still uses the exact tablebase figures. */
export function shownEval(a){
  if (!a || !a.tb || !a.mate || Math.abs(a.mate) <= TB_SHOW_MATE || !a.sf) return a;
  if (typeof a.sf.mate === "number" && a.sf.mate !== 0) return a;
  return {...a, s: a.sf.s, mate: null};
}

/* The opponent's move (a Promise of a UCI move, or null): at Master and Grandmaster (and Watch a
   solution) with 7 or fewer pieces, the tablebase's best move; otherwise, or if the tablebase
   doesn't answer, Stockfish's (Engine.play). */
export function enginePlay(fen, elo){
  if (!(elo >= TB_FROM_ELO) || !tbSize(fen)) return Engine.play(fen, elo);
  return tbProbe(fen).then(j => tbBest(j) || Engine.play(fen, elo));
}
