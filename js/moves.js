/* playendgames+ – js/moves.js
   Playing moves, premoves and White's best move.
   One of the app's script files (modules): what it uses from the others is listed below. */

import { strength } from "./train-core.js";
import { $ } from "./dom.js";
import { G, legal, over } from "./state.js";
import { render } from "./screen.js";
import { Engine } from "./engine.js";
import { analyse, rateAt, OOPS } from "./analysis.js";
import { logMove, logUndo } from "./gamelog.js";
import { enginePlay } from "./tablebase.js";

/* =====================================================================
   5. PLAYING MOVES
   Tap a piece, then tap a destination. Pawns always promote to a queen.
   Every position reached is analysed in the background (section 7), and
   each move is rated once the positions before and after it are known.
   ===================================================================== */
export function click(sq){
  if (G.watch) return;   // No moves while the solution is playing
  if (over()) return;
  if (G.chess.turn() !== G.human) { premoveClick(sq); return; }   // engine's turn: set a premove
  if (G.busy) return;
  // If a piece is selected and this square is a legal destination, play the move
  if (G.sel) { const m = legal(G.sel).find(x => x.to === sq); if (m) { play(m); return; } }
  // Otherwise select (or deselect) a piece of the side to move
  const p = G.chess.get(sq);
  G.sel = (p && p.color === G.chess.turn() && G.sel !== sq) ? sq : null;
  render();
}

/* =====================================================================
   5b. PREMOVES
   While the engine is thinking you can pick one of your pieces and a square.
   The squares turn coral. When the engine has replied, the premove is played
   at once if it is legal in the new position; otherwise it is dropped.
   Tap the piece again, or an empty square, to cancel. One premove at a time.
   ===================================================================== */
export function premoveClick(sq){
  const p = G.chess.get(sq);
  if (G.preSel && sq !== G.preSel && preTargets(G.preSel).some(m => m.to === sq)) { G.pre = {from: G.preSel, to: sq}; G.preSel = null; }
  else if (p && p.color === G.human && G.preSel !== sq && !(G.pre && G.pre.from === sq)) { G.preSel = sq; G.pre = null; }
  else { G.preSel = null; G.pre = null; }   // cancel
  render();
}
// Squares a piece could reach if it were your turn now (checked properly when the premove is played)
export function preTargets(sq){
  const f = G.chess.fen().split(" ");
  f[1] = G.human; f[3] = "-";
  const c = new Chess();
  if (!c.load(f.join(" "))) return [];
  return c.moves({square: sq, verbose: true, legal: false});
}
// After the engine's reply: play the premove if it is legal now
export function runPremove(){
  const pm = G.pre; G.pre = null; G.preSel = null;
  if (!pm || over() || G.chess.turn() !== G.human) { render(); return; }
  const m = legal(pm.from).find(x => x.to === pm.to);
  if (m) play(m); else render();
}

// Play your move, then let the engine reply
export function play(m){
  const before = G.chess.fen(), ply = G.fens.length;
  const mv = G.chess.move({from:m.from, to:m.to, promotion:"q"});
  G.fens.push(G.chess.fen());
  logMove(mv, before, G.chess.fen());   // the game record (v4.16)
  G.last = [m.from, m.to]; G.sel = null; G.best = null; G.pre = null; G.preSel = null;
  // "Show White's best move": look up the best move in the position before this White move
  const wait = mv && mv.color === "w" && showBest() ? findBest(before, mv, ply) : null;
  if (wait) G.bestUsed = true;   // the best move is shown for this move: +score loses 10
  render();
  if (!over()) engineMove(wait, G.fens.length - 1);   // v6.11: Black waits until this move is rated
}

/* =====================================================================
   5a. SHOW WHITE'S BEST MOVE  (Options > Show White's best move)
   After each White move you make, the engine's best move in the position
   before it is highlighted instead of the move played (same shading). The
   engine waits BEST_MS after the highlight appears before it replies,
   so there is time to see it, and it stays shown after Black replies until
   White moves again. Off by default; "On" is saved in this browser as "pe-best".
   ===================================================================== */
export const BEST_MS = 1200;
export function showBest(){ return $("#bestmv").value === "on"; }

// Returns a Promise that settles once the best move has been shown for BEST_MS
export function findBest(fen, played, ply){
  const v = G.ver;
  return analyse(fen).then(a => {
    if (G.ver !== v || G.fens.length !== ply + 1 || !showBest()) return;   // game moved on, or setting turned off
    const m = a && a.best ? uciMove(new Chess(fen), a.best) : null;
    if (!m) return;
    G.best = {from: m.from, to: m.to, san: m.san, same: m.from === played.from && m.to === played.to, k: ply + 1};
    render();
    return new Promise(r => setTimeout(r, BEST_MS));
  });
}

// Undo: takes back your move (and the engine's reply). 3 per game.
export function undo(){
  if (G.busy || G.timeUp || G.undos <= 0 || !G.chess.history().length) return;   // No takeback once time is up
  G.undos--; G.ver++; G.forceEnd = false; G.slipOff = null;
  G.held = null;   // v6.11: a held reply goes with it (only your move is on the board to take back)
  const plies = G.chess.history().length;
  G.chess.undo();
  if (G.chess.turn() !== G.human && G.chess.history().length) G.chess.undo();
  logUndo(plies - G.chess.history().length);   // the game record keeps the taken-back moves (v4.16)
  G.fens.length = G.chess.history().length + 1;
  const h = G.chess.history({verbose:true}), l = h[h.length - 1];
  G.last = l ? [l.from, l.to] : null; G.sel = null; G.best = null; G.pre = null; G.preSel = null;
  render();
  if (!over() && G.chess.turn() !== G.human) engineMove();
}

// Engine plays its move (a short minimum pause so "Thinking…" shows).
// "wait" (optional) holds the reply back, e.g. while White's best move is on show.
// k (v6.11): the ply of the White move just played. Black's reply also waits until that move has
// been rated; if it's an inaccuracy, mistake or blunder, Black doesn't play: the reply is held
// (G.held) and shown as an arrow while the Oops box is up. Takeback takes back your move only;
// Play on plays the held reply (playHeld).
export function engineMove(wait, k){
  G.busy = true; render();
  const v = G.ver, fen = G.chess.fen();
  const rated = k ? Promise.all([analyse(G.fens[k - 1]), analyse(G.fens[k])]).catch(() => null) : null;
  // Master and Grandmaster with 7 or fewer pieces: the tablebase's best move (v4.20, js/tablebase.js)
  Promise.all([enginePlay(fen, opponentElo()), new Promise(r => setTimeout(r, 350)), wait, rated]).then(([uci]) => {
    if (G.ver !== v || G.chess.fen() !== fen) return;   // game was reset or undone meanwhile
    const m = uci ? uciMove(G.chess, uci) : null;
    const r = k && m ? rateAt(k) : null;
    if (r && OOPS[r.cls] && !G.timeUp) {   // a slip: Black waits, its move shown as an arrow (v6.11)
      G.held = {from: m.from, to: m.to, promotion: m.promotion, fen, k, v};
      G.busy = false; G.sel = null;
      render();
      return;
    }
    reply(m, fen, v);
  });
}
// Play on in the Oops box (v6.11): Black plays the reply it was holding
export function playHeld(){
  const h = G.held;
  G.held = null;
  if (!h || G.ver !== h.v || G.chess.fen() !== h.fen) { render(); return; }
  reply(h, h.fen, h.v);
}
// Black's move m (or none) on the board, then any waiting premove
function reply(m, fen, v){
  if (m) {
    const mv = G.chess.move({from:m.from, to:m.to, promotion:m.promotion});
    G.fens.push(G.chess.fen());
    logMove(mv, fen, G.chess.fen());   // the game record (v4.16)
    G.last = [m.from, m.to];
  }
  G.busy = false; G.sel = null;   // White's best move stays shown until White moves again
  // A piece picked for a premove but with no square yet: keep it picked as a normal selection,
  // so the next tap plays the move
  if (!G.pre && G.preSel) { const pc = G.chess.get(G.preSel); if (pc && pc.color === G.chess.turn()) G.sel = G.preSel; G.preSel = null; }
  render();
  if (G.pre) setTimeout(() => { if (G.ver === v) runPremove(); }, 60);   // play a waiting premove
}

// Opponent strength in Elo, from the Settings screen (Master 2200 is the default)
// "full" (Hard) means no limit: Stockfish plays at full strength
export function opponentElo(){ const v = strength();   // master for training positions (v5.5)
  return v === "full" ? Infinity : (+v || 2200); }

// Turn an engine move such as "e7e8q" into a chess.js move (with its SAN) for this position
export function uciMove(c, uci){
  const from = uci.slice(0, 2), to = uci.slice(2, 4), promo = uci[4];
  return c.moves({verbose:true}).find(x => x.from === from && x.to === to && (!x.promotion || x.promotion === (promo || "q"))) || null;
}
