/* playendgames+ – js/tablebase.js
   The endgame tablebase (from v4.20): with 7 or fewer pieces on the board (kings included) the
   game asks the Lichess tablebase (tablebase.lichess.ovh) for the exact answer, with Stockfish
   as the fallback when it can't be reached.
   One of the app's script files (modules): what it uses from the others is listed below.

   What uses it
   - The opponent, and Watch: the
     tablebase's best move, so Black always puts up the best defence (v8.9.1: when it only knows the
     result, Stockfish picks the toughest of the moves that keep it, see tbKeep).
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

import { TB_URL, TB_MAX_PIECES, TB_WAIT_MS, tbKey as key, tbPieces, tbSize, tbProbe, tbResult, tbMate, tbBest, tbKeep } from "./tbask.js";   // v11.4
export { TB_URL, TB_MAX_PIECES, TB_WAIT_MS, tbPieces, tbSize, tbProbe, tbResult, tbMate, tbBest, tbKeep };

export const TB_SHOW_MATE = 10;   // longer tablebase mates show Stockfish's evaluation instead (Rob, 11 December 2026)
export const TB_FROM_ELO = 2200;  // the opponent uses the tablebase from this strength up; from v9.0 it is always full strength

/* Analysis with the tablebase's exact answer (from the side to move's view, as Stockfish's):
   sf is Stockfish's own analysis of the same position ({s, mate, best}).
   - draw: 0
   - win or loss with a known distance to mate: a forced mate, e.g. mate in 9
   - win or loss without one (7 pieces): Stockfish's score, but never short of a clear win
     (±10 pawns) or past a mate it hasn't found
   The best move is the tablebase's, or Stockfish's among those that keep the result (tbKeep, v8.9.1). Stockfish's own figures are kept as sf ({s, mate}), for
   showing a long mate as Stockfish's evaluation (see shownEval). */
export function withTablebase(sf, j){
  const r = tbResult(j);
  if (!r) return sf;
  const keep = tbKeep(j);   // v8.9.1: Stockfish's move, if it keeps the result
  const best = (keep && sf && keep.includes(sf.best) ? sf.best : tbBest(j)) || (sf && sf.best) || null, own = sf ? {s: sf.s, mate: sf.mate} : null;
  if (r === "draw") return {s: 0, mate: null, best, tb: "draw", sf: own};
  const m = tbMate(j);
  if (m) return {s: m > 0 ? 100000 - m : -100000 - m, mate: m, best, tb: r, sf: own};
  const s0 = sf ? sf.s : 0;
  if (r === "win") return {s: Math.max(1000, s0), mate: sf && sf.mate > 0 ? sf.mate : null, best, tb: r, sf: own};
  return {s: Math.min(-1000, s0), mate: sf && sf.mate < 0 ? sf.mate : null, best, tb: r, sf: own};
}

/* Stockfish's and the tablebase's answers together (a Promise). v8.9.1: if Stockfish's own move would
   throw a draw away, it looks again at only the moves that keep it. */
export function analyseBoth(fen){
  return Promise.all([Engine.analyse(fen), tbProbe(fen)]).then(([sf, j]) => {
    const keep = tbKeep(j);
    if (!keep || (sf && keep.includes(sf.best))) return withTablebase(sf, j);
    return Engine.analyse(fen, keep).then(s2 => withTablebase({...sf, best: s2 && s2.best}, j), () => withTablebase(sf, j));
  });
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

/* The opponent's move (a Promise of a UCI move, or null): with 7 or fewer pieces, the tablebase's best move, or (v8.9.1) full-strength Stockfish's
   pick of the moves that keep the best result (tbKeep); otherwise, or if the tablebase
   doesn't answer, Stockfish's (Engine.play). */
/* v10.8: seen, when the draw is to be held (js/hold.js): the positions of the game so far. Black then doesn't go back to
   one of them if another move also keeps the result. */
function fresh(fen, moves, seen){
  const had = new Set(seen.map(key));
  const left = moves.filter(u => { const c = new Chess(fen); c.move({from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4]}); return !had.has(key(c.fen())); });
  return left.length ? left : moves;
}
export function enginePlay(fen, elo, seen){
  if (!(elo >= TB_FROM_ELO) || !tbSize(fen)) return Engine.play(fen, elo);
  return tbProbe(fen).then(j => {
    const all = tbKeep(j), keep = all && seen && tbResult(j) === "draw" ? fresh(fen, all, seen) : all;
    if (keep) { const first = keep.includes(tbBest(j)) ? tbBest(j) : keep[0]; return Engine.play(fen, Infinity, keep).then(m => keep.includes(m) ? m : first, () => first); }
    return tbResult(j) && tbBest(j) || Engine.play(fen, elo);
  });
}
