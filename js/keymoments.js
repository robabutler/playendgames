/* playendgames+ – js/keymoments.js
   Key moments on the result screen (from v4.16), in the Show more part under the move ratings.
   One of the app's script files (modules): what it uses from the others is listed below.

   Up to MAX_MOMENTS of your moves from the game record (G.log, js/gamelog.js), each with a board of
   the position after the move and, under it (from v4.17), the move and its rating, a short title and a reason.
   Picked in this order, then shown in the order they were played:
     1. every move you took back (marked "Taken back"; shown just before the move that replaced it)
     2. every move rated Inaccuracy, Mistake or Blunder
     3. the last move of the game
     4. the move after which there was a forced mate for you (if there was one)
     5. your first move
     6. the move that gained most (at least WON_CP), e.g. winning a piece after a slip by Black
   The reasons are worked out by code from the board and the engine's analysis (no AI): missed
   mate, allowing mate, a slower mate, leaving a piece to be taken, the king standing in its own
   rook's way, giving Black's king more room, and the endings (checkmate, stalemate, draws). When
   none fits it says what the engine preferred and what the move cost.
   Filled in when the result screen opens and again as the analysis comes in (onAnalysis). */

import { $ } from "./dom.js";
import { G } from "./state.js";
import { NAMES } from "./pieces.js";
import { miniBoard } from "./controls.js";
import { analyse, anOf, fenKey, rateMove } from "./analysis.js";
import { uciMove } from "./moves.js";
import { shownEval } from "./tablebase.js";

export const MAX_MOMENTS = 5;
export const WON_CP = 150;   // a gain of 1.5 pawns or more counts as a key moment
const BAD = {inacc: 1, mist: 1, blun: 1};
const NAG = {inacc: "?!", mist: "?", blun: "??"};
const PILL = {best: "Best", exc: "Excellent", good: "Good", inacc: "Inaccuracy", mist: "Mistake", blun: "Blunder"};

/* ---------- small helpers ---------- */
const sideOf = fen => fen.split(" ")[1];
const moveNo = e => parseInt(e.before.split(" ")[5], 10) || 1;
const label = e => moveNo(e) + (e.color === "w" ? ". " : "... ") + e.san;
const pieceName = t => NAMES[t] || "piece";
const esc = t => String(t).replace(/[&<>"]/g, ch => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"}[ch]));
// White's view of the evaluation of a position, in centipawns (mates as ±100000), or null
function whiteCp(fen){
  const a = anOf(fen);
  if (!a) return null;
  return sideOf(fen) === "w" ? a.s : -a.s;
}
// Forced mate for White in n moves (a number), or 0
function whiteMate(fen){
  const a = anOf(fen);
  if (!a || typeof a.mate !== "number" || !a.mate) return 0;
  const m = sideOf(fen) === "w" ? a.mate : -a.mate;
  return m > 0 ? m : 0;
}
function blackMate(fen){
  const a = anOf(fen);
  if (!a || typeof a.mate !== "number" || !a.mate) return 0;
  const m = sideOf(fen) === "w" ? a.mate : -a.mate;
  return m < 0 ? -m : 0;
}
// The engine's best move in a position, as a chess.js move (with its SAN), or null
function bestIn(fen){
  const a = anOf(fen);
  return a && a.best ? uciMove(new Chess(fen), a.best) : null;
}
// Squares Black's king can move to (Black to move in fen)
function kingSquares(fen){
  const c = new Chess(fen);
  if (c.turn() !== "b") { const f = fen.split(" "); f[1] = "b"; f[3] = "-"; if (!c.load(f.join(" "))) return []; }
  return c.moves({verbose: true}).filter(m => m.piece === "k").map(m => m.to);
}
// The position after playing a move (from, to) in fen
function playIn(fen, m){
  const c = new Chess(fen);
  return c.move({from: m.from, to: m.to, promotion: m.promotion || "q"}) ? c.fen() : null;
}
const evalWords = fen => {
  const c = new Chess(fen);
  if (c.in_checkmate()) return "Checkmate";
  if (c.game_over()) return "Draw";
  const shown = shownEval(anOf(fen));   // long tablebase mates show Stockfish's figure, as on the board (v4.22)
  if (shown && !shown.mate && anOf(fen) && anOf(fen).mate) {
    const s = sideOf(fen) === "w" ? shown.s : -shown.s;
    return (s >= 0 ? "+" : "−") + (Math.abs(s) / 100).toFixed(1);
  }
  const wm = whiteMate(fen), bm = blackMate(fen);
  if (wm) return "Mate in " + wm;
  if (bm) return "Black mates in " + bm;
  const cp = whiteCp(fen);
  if (cp === null) return "";
  return (cp >= 0 ? "+" : "−") + (Math.abs(cp) / 100).toFixed(1);
};
const clockWords = e => {
  const over = G.limit ? Math.round(e.ms / 1000 - G.limit) : 0;   // v8.9: past the clock: "+0:12"
  if (over > 0) return "+" + Math.floor(over / 60) + ":" + String(over % 60).padStart(2, "0");
  const s = Math.max(0, Math.round((G.limit ? G.limit * 1000 - e.ms : e.ms) / 1000));
  return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0") + (G.limit ? " left" : " used");
};

/* Is White's king standing on a line between one of White's rooks and a square the rook used
   to cover next to Black's king? Returns the freed squares Black's king can now use. */
function kingInRooksWay(e){
  if (e.piece !== "k") return [];
  const before = new Chess(e.before), after = new Chess(e.after);
  const k = e.to, freed = [];
  const now = kingSquares(e.after);
  // Squares next to Black's king that a rook attacked before the move and doesn't now
  for (const sq of now) {
    const rooks = [];
    for (const f of "abcdefgh") for (let r = 1; r <= 8; r++) {
      const p = after.get(f + r);
      if (p && p.color === "w" && (p.type === "r" || p.type === "q")) rooks.push(f + r);
    }
    for (const rk of rooks) {
      if (!onLine(rk, sq)) continue;
      if (between(rk, sq).includes(k) && !between(rk, sq).some(s => s !== k && after.get(s))) {
        // the king blocks it now; was the line clear before (the king somewhere else)?
        if (!between(rk, sq).some(s => before.get(s))) freed.push(sq);   // clear before (the king came from off the line)
      }
    }
  }
  return [...new Set(freed)];
}
const fx = s => "abcdefgh".indexOf(s[0]), ry = s => +s[1];
const onLine = (a, b) => fx(a) === fx(b) || ry(a) === ry(b);
function between(a, b){
  const out = [], dx = Math.sign(fx(b) - fx(a)), dy = Math.sign(ry(b) - ry(a));
  let x = fx(a) + dx, y = ry(a) + dy;
  while (x !== fx(b) || y !== ry(b)) { out.push("abcdefgh"[x] + y); x += dx; y += dy; }
  return out;
}

/* ---------- reasons ---------- */
// For a move that went wrong (rated Inaccuracy or worse, or taken back): {title, why}
/* For a move that went wrong (rated Inaccuracy or worse, or taken back):
   {title, why, alt, tip}: alt is the better move to name (better, a good move you played instead
   after a takeback, else the engine's choice) and tip what it did ("kept the box shut") */
function explainBad(e, r, better){
  const best = better || bestIn(e.before);
  const alt = best ? best.san : null;
  const wmBefore = whiteMate(e.before), wmAfter = whiteMate(e.after), bmAfter = blackMate(e.after);
  if (bmAfter) return {title: "Allowed mate", why: "This lets Black force mate in " + bmAfter + ".", alt, tip: "was safe"};
  // A piece left to be taken: Black's best reply captures something
  const reply = bestIn(e.after);
  if (reply && reply.captured) {
    return {title: "Left the " + pieceName(reply.captured) + " to be taken",
            why: "Black can now take your " + pieceName(reply.captured) + " on " + reply.to + " (" + reply.san + ").", alt, tip: "kept it safe"};
  }
  if (wmBefore && !wmAfter) return {title: "Missed mate", why: "There was a forced mate in " + wmBefore + " here.", alt, tip: wmBefore === 1 ? "was mate" : "starts it"};
  const freed = kingInRooksWay(e);
  if (freed.length) {
    return {title: "King in the rook’s way",
            why: "Your king stood on the same line as your own rook, so Black’s king can get out through " + freed.sort().join(" and ") + ".",
            alt, tip: "kept the box shut"};
  }
  // More room for Black's king than after the better move
  if (best) {
    const after = playIn(e.before, best);
    const nowSq = kingSquares(e.after).length, altSq = after ? kingSquares(after).length : nowSq;
    if (after && nowSq > altSq) {
      return {title: "Gave the king room",
              why: "After this Black’s king has " + nowSq + " squares to go to, against " + altSq + " after " + alt + ". Keep the box as small as you can.",
              alt: null, tip: ""};
    }
  }
  if (wmBefore && wmAfter > wmBefore) return {title: "Slower mate", why: "Still a win, but mate in " + wmAfter + " instead of " + wmBefore + ".", alt, tip: "was quicker"};
  const cost = r && r.loss ? (r.loss / 100).toFixed(1) : null;
  return {title: "Not the best",
          why: cost && r.loss < 1400 ? "This cost about " + cost + (cost === "1.0" ? " pawn." : " pawns.") : "There was a better move here.",
          alt, tip: better ? "was better" : "was the engine’s choice"};
}

// A good move: what it did
function whatItDid(e){
  const c = new Chess(e.after);
  if (e.promotion) return "You promoted to a " + pieceName(e.promotion) + ".";
  if (e.captured) return "You won Black’s " + pieceName(e.captured) + ".";
  const sq = kingSquares(e.after).length;
  if (c.in_check()) return "Check, and Black’s king has " + (sq === 1 ? "only one square" : sq + " squares") + " to go to.";
  if (sq <= 3) return "Black’s king is down to " + (sq === 1 ? "one square" : sq + " squares") + ".";
  return "";
}

function explainEnd(e){
  const c = new Chess(e.after);
  if (c.in_checkmate()) {
    return c.turn() === "b"
      ? {title: "Checkmate", why: "Your " + pieceName(e.piece) + " gives check and Black’s king has nowhere to go."}
      : {title: "Checkmated", why: "Black’s last move was mate."};
  }
  if (G.hold) {   // v10.8: the draw was the aim
    if (c.in_stalemate()) return {title: "Draw held", why: "Stalemate: no legal move, and not in check. That’s the draw you were after."};
    if (c.insufficient_material()) return {title: "Draw held", why: "Not enough pieces were left for either side to mate."};
    if (G.holdDone) return {title: "Draw held", why: "Your last move of the count, and it’s still a draw."};
    if (G.chess.in_threefold_repetition()) return {title: "Draw held", why: "The same position came up three times, so it’s a draw."};
    if (G.chess.game_over() && !G.timeUp) return {title: "Draw held", why: "Fifty moves passed without a capture or a pawn move."};
  }
  if (c.in_stalemate()) return {title: "Stalemate", why: "Black had no legal move but wasn’t in check, so it’s a draw. Watch for this when Black’s king is short of squares: leave it one."};
  if (c.insufficient_material()) return {title: "Draw", why: "Not enough pieces were left for either side to mate."};
  if (c.in_threefold_repetition()) return {title: "Draw by repetition", why: "The same position came up three times. Look for a different plan when it starts to repeat."};
  if (G.timeUp) return {title: "Time ran out", why: "This was your last move before the clock reached 0:00."};
  if (c.game_over()) return {title: "Draw", why: "Fifty moves passed without a capture or a pawn move."};
  return null;
}

/* ---------- picking the moments ---------- */
export function keyMoments(){
  const log = G.log || [];
  const mine = e => e.color === G.human;
  const main = log.filter(e => !e.taken);
  const picks = new Map();   // entry → {prio, kind}
  const add = (e, prio, kind) => { if (e && mine(e) && !picks.has(e)) picks.set(e, {prio, kind}); };

  // 1. taken back: the first of your moves in each takeback
  const firsts = new Set();
  for (const e of log) if (e.taken && mine(e) && !firsts.has(e.taken)) { firsts.add(e.taken); add(e, 1, "taken"); }
  // 2. weak moves in the game as it finished
  for (const e of main) if (mine(e)) { const r = rateMove(e.before, e.after); if (r && BAD[r.cls]) add(e, 2, "bad"); }
  // 3. the last move (yours: the game's last move, or your last one if Black finished it)
  const lastMine = [...main].reverse().find(mine);
  add(lastMine, 3, "end");
  // 4. forced mate from here
  const mateFrom = main.find(e => mine(e) && whiteMate(e.after) && !whiteMate(e.before));
  add(mateFrom, 4, "mate");
  // 5. first move
  add(main.find(mine), 5, "first");
  // 6. biggest gain
  let big = null, gain = WON_CP;
  for (const e of main) if (mine(e)) {
    const a = whiteCp(e.before), b = whiteCp(e.after);
    if (a === null || b === null || Math.abs(a) > 90000 || Math.abs(b) > 90000) continue;
    if (b - a >= gain) { gain = b - a; big = e; }
  }
  add(big, 6, "gain");

  const chosen = [...picks.entries()].sort((x, y) => x[1].prio - y[1].prio).slice(0, MAX_MOMENTS);
  // In the order played (log order), a takeback just before the move that replaced it
  const order = e => log.indexOf(e);
  chosen.sort((x, y) => order(x[0]) - order(y[0]));
  return chosen.map(([e, p]) => describe(e, p.kind, main, e === lastMine));
}

function describe(e, kind, main, isLast){
  const r = rateMove(e.before, e.after);
  const end = isLast ? explainEnd(lastOf(main)) : null;
  let title, why;
  if (kind === "taken") {
    const instead = main.find(m => fenKey(m.before) === fenKey(e.before) && m.san !== e.san);
    const ri = instead ? rateMove(instead.before, instead.after) : null;
    const good = ri && (ri.cls === "best" || ri.cls === "exc") ? instead : null;
    const x = explainBad(e, r, good);
    title = x.title;
    why = x.why + (good ? " Good call taking it back: " + (x.tip ? good.san + " " + x.tip + "." : "you played " + good.san + " instead.")
                        : (x.alt && x.tip ? " " + x.alt + " " + x.tip + "." : "")
                          + (instead ? " You took it back and played " + instead.san + " instead." : " You took it back."));
  } else if (kind === "bad" || r && BAD[r.cls]) {
    const x = explainBad(e, r);
    title = x.title;
    why = x.why + (x.alt && x.tip ? " " + x.alt + " " + x.tip + "." : "");
  } else if (end) {
    ({title, why} = end);
  } else if (kind === "mate") {
    title = "Forced mate from here"; why = "After this there was a forced mate in " + whiteMate(e.after) + ". " + whatItDid(e);
  } else if (kind === "first") {
    title = r && (r.cls === "best" || r.cls === "exc") ? "Strong start" : "First move";
    why = (whatItDid(e) || (r && r.cls === "best" ? "Rated Best: there was no better move." : "")).trim();
  } else {
    title = e.captured ? "Won the " + pieceName(e.captured) : "Big step forward";
    why = "Black’s last move was a slip and you made the most of it. " + whatItDid(e);
  }
  // Your last move was also a slip: say how the game ended too
  if (end && kind === "bad") why += " " + end.why;
  const marks = {[e.from]: "mv", [e.to]: "mv"};
  const c = new Chess(e.after);
  if (c.in_check()) for (const f of "abcdefgh") for (let rk = 1; rk <= 8; rk++) { const p = c.get(f + rk); if (p && p.type === "k" && p.color === c.turn()) marks[f + rk] = "chk"; }
  return {
    kind, label: label(e) + (r && BAD[r.cls] ? NAG[r.cls] : ""),
    pill: kind === "taken" ? "Taken back" : r ? (new Chess(e.before).moves().length === 1 ? "Only move" : PILL[r.cls]) : "",
    cls: kind === "taken" ? "taken" : r ? r.cls : "",
    title, why: why.trim(), fen: e.after, marks,
    meta: [evalWords(e.after), clockWords(e)].filter(Boolean).join(" · ")
  };
}
const lastOf = main => main[main.length - 1];

/* ---------- drawing ----------
   The boards are drawn by miniBoard() (js/controls.js), as on the My endgames tiles (v4.18; its own
   copy before). The move's squares are marked "mv", or "bad" for a slip or a takeback. */
const boardHtml = (fen, marks, bad) => {
  const m = {};
  for (const k in marks) m[k] = marks[k] === "mv" && bad ? "bad" : marks[k];
  return miniBoard(fen, m);
};

// Fill in the Key moments list (result screen only). Called when the result screen opens and
// whenever more analysis comes in; empty during a game.
export function updateMoments(){
  const box = $("#km");
  if (!box) return;
  if (!G.chess || !G.endShown || !(G.log || []).length) { box.hidden = true; box.innerHTML = ""; G.moments = []; return; }
  // Make sure every position of the record is analysed (a takeback can leave one unfinished)
  for (const e of G.log) { analyse(e.before); if (!new Chess(e.after).game_over()) analyse(e.after); }
  const ms = keyMoments();
  G.moments = ms;
  const html = ms.map(m => {
    const bad = m.cls === "taken" || BAD[m.cls];
    return `<li class="km-i${bad ? " km-bad" : ""}">`
      + `<span class="km-b" role="img" aria-label="${esc("Board after " + m.label)}">${boardHtml(m.fen, m.marks, bad)}</span>`
      + `<span class="km-t"><span class="km-h"><b class="km-mv${m.kind === "taken" ? " km-x" : ""}">${esc(m.label)}</b>`
      + (m.pill ? `<span class="km-p km-${esc(m.cls)}">${esc(m.pill)}</span>` : "") + `</span>`
      + `<span class="km-ti">${esc(m.title)}</span>`
      + (m.why ? `<span class="km-w">${esc(m.why)}</span>` : "")
      + (m.meta ? `<span class="km-m">${esc(m.meta)}</span>` : "")
      + `</span></li>`;
  }).join("");
  const key = html;
  if (box.dataset.k === key) return;   // nothing new
  box.dataset.k = key;
  box.innerHTML = ms.length ? `<h3 class="km-hd">Key moments</h3><ol class="km-l">${html}</ol>` : "";
  box.hidden = !ms.length;
}
