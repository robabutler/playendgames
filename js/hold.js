/* playendgames+ – js/hold.js (from v10.8)
   Hold the draw: a game that starts with 7 pieces or fewer (kings included) in a position the tablebase says is a
   draw is played to draw it, not to win it.
   One of the app's script files (modules): what it uses from the others is listed below.

   - G.hold: this game is one (set once the tablebase answers; without an answer it's a normal game). Never a daily
     endgame: those are always won for White.
   - Held: still a draw after your HOLD_MOVES-th move (G.holdDone, set in js/moves.js once that move is analysed;
     game_over() in js/state.js is then true), or drawn sooner by the rules. Mating Black is a win as usual.
   - After Play on in a lost position there's no count, and reaching the last move doesn't hold it.
   - A held draw is saved as a win (stages, courses, Recommended), with no time or number of moves, and with
     [Goal "Hold"] in the PGN: record_try leaves the rating alone for these, and My progress shows them as Held.
   - +score: from 100 in place of the accuracy, and 0 for a loss (js/screen.js plusRating). */

import { $ } from "./dom.js";
import { returnFocus } from "./focus.js";
import { G, over } from "./state.js";
import { render } from "./screen.js";
import { resultFor } from "./analysis.js";
import { isTodays } from "./train-core.js";
import { tbProbe, tbResult, tbSize } from "./tablebase.js";

export const HOLD_MOVES = 15;

const whiteMoves = () => G.chess.history({verbose: true}).filter(m => m.color === G.human).length;
export const holdLeft = () => HOLD_MOVES - whiteMoves();
// Finished, and drawn: the aim is met
export const held = () => !!G.hold && !G.timeUp && G.chess.game_over() && !G.chess.in_checkmate();
// The latest result known is a loss (Black's replies don't change it, so an answer still to come doesn't matter)
function lost(){
  for (let i = G.fens.length - 1; i >= 0; i--) { const r = resultFor(i, G.human); if (r !== null) return r === 0; }
  return false;
}
// The count is on: moves to go, and not a lost position played on
export const holding = () => !!G.hold && !over() && holdLeft() > 0 && !lost();
// Your move that reached ply k is the last one needed, and it's still a draw (or better)
export const holdsNow = k => !!G.hold && holdLeft() <= 0 && resultFor(k, G.human) > 0;

/* v10.9: the message, in a box over the game (#hold-box), at the start of every one of these games. It waits until the
   board is on the screen with nothing over it (another screen, the card flip, a tip), and doesn't come after a move. */
const boxOpen = () => { const b = $("#hold-box"); return !!b && !b.hidden; };
let boxT = null, boxFrom = null;
function boardClear(){
  const r = $("#board").getBoundingClientRect(), y = Math.min((r.top + r.bottom) / 2, innerHeight - 1);
  const at = r.width && y > 0 ? document.elementFromPoint((r.left + r.right) / 2, y) : null;
  return !!at && !!at.closest("#board");
}
function shutBox(focus){
  clearInterval(boxT); boxT = null;
  if (!boxOpen()) return;
  $("#hold-box").hidden = true;
  if (focus) returnFocus(boxFrom);
}
function askBox(log){
  shutBox();
  const look = () => {
    if (G.log !== log || !G.hold || G.chess.history().length || G.chess.game_over()) { shutBox(); return; }
    if (G.flipping || G.peek || !boardClear()) return;   // not while the card turns: the box would turn with it
    clearInterval(boxT); boxT = null;
    boxFrom = document.activeElement;
    $("#hold-p").textContent = "Your aim is to last " + HOLD_MOVES + " moves or finish the game with a draw.";
    $("#hold-box").hidden = false;
    $("#hold-box .ed-dnote-in").focus({preventScroll: true});   // the box itself: read out whole
  };
  boxT = setInterval(look, 200); look();
}

async function findHold(){
  G.hold = false; shutBox();
  const fen = G.fen0, log = G.log;   // the log is new for every game
  if (!fen || !tbSize(fen) || fen.split(" ")[1] !== G.human || isTodays() || /^D/.test((G.idOf && G.idOf(fen)) || "")) return;
  const j = await tbProbe(fen);
  if (G.log !== log || G.endShown || tbResult(j) !== "draw") return;   // another game, or over already
  G.hold = true;
  render();
  if (!G.chess.history().length) askBox(log);
}
export function initHold(){
  const before = G.onLoad;
  G.onLoad = () => { if (before) before(); findHold(); };
  $("#hold-x").addEventListener("click", () => shutBox(true));
  $("#hold-box").addEventListener("click", e => { if (e.target.id === "hold-box") shutBox(true); });
  addEventListener("popstate", () => { if (boxOpen()) shutBox(); });   // the phone's Back leaves the game: the box goes too
  document.addEventListener("keydown", e => {   // before the other screens' own Escape; Tab stays inside the box
    if (!boxOpen()) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); shutBox(true); }
    else if (e.key === "Tab") { e.preventDefault(); $("#hold-x").focus(); }
  }, true);
  findHold();
}
