/* playendgames+ – js/analysis.js
   Analysis, move ratings and the Oops box.
   One of the app's script files (modules): what it uses from the others is listed below. */

import { $ } from "./dom.js";
import { G, over } from "./state.js";
import { paintMine, updateAcc, updateEval, updateRow, updateStatus, updateTally } from "./screen.js";
import { uciMove } from "./moves.js";
import { Engine } from "./engine.js";
import { updateMoments } from "./keymoments.js";
import { tbSize, tbProbe, withTablebase } from "./tablebase.js";

/* =====================================================================
   7. ANALYSIS AND MOVE RATING
   Each position is analysed once and remembered (G.an, keyed by FEN), so
   replays and undos are instant. A move's rating compares the best score
   in the position before it with the score after it, both from the mover's
   side. Centipawns lost:  ≤5 Best · ≤30 Excellent · ≤70 Good ·
                           ≤150 Inaccuracy · ≤320 Mistake · more = Blunder
   ===================================================================== */
export const fenKey = f => f.split(" ").slice(0, 4).join(" ");   // ignore the move counters
export const clampCp = x => Math.max(-1500, Math.min(1500, x));   // cap mate scores so they compare sensibly

// Analysis of a position (a Promise, started once per position). From v4.20, with 7 or fewer
// pieces the tablebase's exact answer is added to Stockfish's (js/tablebase.js)
export function analyse(fen){
  const k = fenKey(fen);
  if (!G.anP[k]) {
    const run = tbSize(fen) ? Promise.all([Engine.analyse(fen), tbProbe(fen)]).then(([sf, j]) => withTablebase(sf, j)) : Engine.analyse(fen);
    G.anP[k] = run.then(a => { G.an[k] = a; onAnalysis(); return a; });
  }
  return G.anP[k];
}

// Known analysis of ply i of this game (0 = start position), or null if still running
export function anAt(i){
  const L = G.fens.length - 1;
  if (i === L && G.chess.rulesOver()) return {s: G.chess.in_checkmate() ? -100000 : 0, best: null};   // RulesOver, so a loss on time still rates the last move   // final position
  return G.an[fenKey(G.fens[i])] || null;
}

// Ask for every position of this game that hasn't been analysed yet
export function requestAnalysis(){
  const L = G.fens.length - 1;
  for (let i = L; i >= 0; i--) if (!(i === L && G.chess.rulesOver())) analyse(G.fens[i]);
}

// A result came in: recompute ratings, accuracy and the evaluation
export function onAnalysis(){ if (!G.chess) return; recompute(); updateTally(); updateAcc(); updateEval(); if (G.best) updateStatus(); updateRow(); updateSlip(); updateMoments(); paintMine(); }   // key moments: v4.16; your move's colour: v6.12

/* =====================================================================
   7a. OOPS BOX  
   When one of your moves is rated Inaccuracy, Mistake or Blunder, the box
   covers the info panel at the top and the clock is paused while it shows.
   From v6.11 Black doesn't reply first: its move is held (G.held, js/moves.js)
   and drawn as an arrow on the board, so you see what your move allows. The
   box shows straight away if the game ended on your move.
     Line 1: "Oops… that’s an inaccuracy / a mistake / a blunder"
     Line 2: from the evaluation after your move (the same as after Black's
             best reply), from your side:
             over +1.5 still winning · under −1.0 lost · otherwise a likely draw
   Takeback (with the count left) takes your move back (Black hasn't moved);
   Restart (start over) replaces it when no takebacks are left. Play on
   closes the box and Black plays the held move.
   ===================================================================== */
export const OOPS = {inacc: "an inaccuracy", mist: "a mistake", blun: "a blunder"};
export const STILL_WIN_CP = 150;   // over +1.5 after your move: still winning
export const LOST_CP = -100;       // under −1.0 after your move: lost

// Ply reached by your most recent move (0 if you haven't moved yet)
export function myLastPly(){
  for (let k = G.fens.length - 1; k >= 1; k--) {
    if (G.fens[k - 1].split(" ")[1] === G.human) return k;
  }
  return 0;
}

/* What the box should say for your latest move, or null if it shouldn't show
   (good move, still analysing, Black hasn't replied yet, or closed with Play on) */
export function oops(){
  if (G.timeUp) return null;   // No takeback offer once time is up
  const k = myLastPly(), L = G.fens.length - 1;
  if (!k || G.slipOff === k) return null;
  const r = rateAt(k);
  if (!r || !OOPS[r.cls]) return null;
  if (k === L && !over() && !(G.held && G.held.k === k)) return null;   // Black still deciding its reply (v6.11)
  const a = anAt(L);
  if (!a) return null;                              // reply still being analysed
  const me = G.fens[k - 1].split(" ")[1];           // the side that made the move
  const sc = G.fens[L].split(" ")[1] === me ? a.s : -a.s;
  return {what: OOPS[r.cls],
          line: sc > STILL_WIN_CP ? "You are still in a winning position"
              : sc < LOST_CP ? "Your game is now lost" : "Your game is a likely draw"};
}

// Hold back the result screen while the box is up (until Play on is tapped)
export function holdEnd(){ return !G.forceEnd && !!oops(); }

export function updateSlip(){
  const box = $("#slip");
  if (!box || !G.chess) return;
  const o = G.watch ? null : oops();   // Never while watching the solution
  box.hidden = !o;
  G.paused = !!o;   // the clock stands still while the box shows (see tick)
  if (!o) return;
  $("#slip-h").textContent = "Oops… that’s " + o.what;
  $("#slip-s").textContent = o.line;
  const tb = G.undos > 0;
  $("#slip-l").textContent = tb ? "Takeback (" + G.undos + " left)" : "Restart";
  $("#slip-i1").style.display = tb ? "" : "none";
  $("#slip-i2").style.display = tb ? "none" : "";
  $("#slip-b").setAttribute("aria-label", tb ? "Takeback (" + G.undos + " left)" : "Restart from the start position");
}

/* How much worse the move that reached ply k was than the best move, in pawns from the
   mover's side: the evaluation after the best move minus the evaluation after the move played.
   Shown as "−1.8"; forced mates are named instead ("missed mate in 3", "allows mate in 2"). */
export function lossText(k){
  const a = anAt(k - 1), b = anAt(k);
  if (!a || !b) return "";
  const best = a.s, played = -b.s, M = 90000;
  const mateIn = x => typeof x.mate === "number" && x.mate !== 0 ? " in " + Math.abs(x.mate) : "";
  if (best > M && played <= M) return "missed mate" + mateIn(a);
  if (played < -M && best >= -M) return "allows mate" + mateIn(b);
  if (best > M) return "slower mate";
  if (best < -M) return "mate either way";
  return "−" + (Math.max(0, best - played) / 100).toFixed(1);
}

/* True if the move that reached ply k is the engine's own top move in the position before it.
   That move always rates Best: the separate searches before and after a move can disagree
   slightly, which would otherwise mark the engine's own choice down. */
export function isTop(k){
  const a = anAt(k - 1);
  if (!a || !a.best) return false;
  const before = new Chess(G.fens[k - 1]), m = uciMove(before, a.best);
  if (!m) return false;
  before.move({from: m.from, to: m.to, promotion: m.promotion});
  return fenKey(before.fen()) === fenKey(G.fens[k]);
}

// Rating of the move that reached ply k ({cls, text}), or null while still analysing
export function rateAt(k){
  if (!G.fens[k]) return null;
  const a = anAt(k - 1), b = anAt(k);
  if (!a || !b) return null;
  const only = new Chess(G.fens[k - 1]).moves().length === 1;
  return rateLoss(isTop(k) ? 0 : Math.max(0, clampCp(a.s) - clampCp(-b.s)), only);
}

/* The same rating for any move given by the positions before and after it, taken-back moves
   included (v4.16, for the game record and the key moments). Returns null while either position
   is still being analysed, else {cls, text, loss (centipawns), a, b} with a and b the analyses
   before and after (from the side to move in each). A finished position needs no analysis. */
export function anOf(fen){
  const c = new Chess(fen);
  if (c.in_checkmate()) return {s: -100000, mate: 0, best: null};
  if (c.game_over()) return {s: 0, best: null};
  return G.an[fenKey(fen)] || null;
}
export function rateMove(before, after){
  const a = anOf(before), b = anOf(after);
  if (!a || !b) return null;
  const c = new Chess(before), only = c.moves().length === 1;
  let top = false;
  if (a.best) {
    const m = uciMove(c, a.best);
    if (m) { c.move({from: m.from, to: m.to, promotion: m.promotion}); top = fenKey(c.fen()) === fenKey(after); }
  }
  const loss = top ? 0 : Math.max(0, clampCp(a.s) - clampCp(-b.s));
  return {...rateLoss(loss, only), loss, a, b};
}

export function rateLoss(loss, only){
  if (only) return {cls: "best", text: "Only move"};
  if (loss <= 5) return {cls: "best", text: "Best"};
  if (loss <= 30) return {cls: "exc", text: "Excellent"};
  if (loss <= 70) return {cls: "good", text: "Good"};
  if (loss <= 150) return {cls: "inacc", text: "Inaccuracy"};
  if (loss <= 320) return {cls: "mist", text: "Mistake"};
  return {cls: "blun", text: "Blunder"};
}

// Rebuild ratings (G.rated, G.scored) and evaluations (G.evs) from the analysis so far
export function recompute(){
  const L = G.fens.length - 1, h = G.chess.history();
  G.rated = []; G.scored = []; G.evs = [];
  for (let i = 0; i <= L; i++) {
    const a = anAt(i), stm = G.fens[i].split(" ")[1];
    G.evs[i] = a ? Math.max(-1000, Math.min(1000, stm === "w" ? a.s : -a.s)) : undefined;   // White's view
  }
  for (let k = 1; k <= L; k++) {
    const a = anAt(k - 1), b = anAt(k);
    if (!a || !b) continue;
    const mover = G.fens[k - 1].split(" ")[1];
    const top = isTop(k), best = clampCp(a.s), played = top ? best : clampCp(-b.s);   // the engine's own move loses nothing
    const only = new Chess(G.fens[k - 1]).moves().length === 1;
    const r = rateLoss(Math.max(0, best - played), only);
    G.scored.push({ply: k, best, played});
    if (mover === G.human) {
      G.rated.push({cls: r.cls, ply: k});
    }
  }
}
