/* playendgames+ – js/peek.js (from v6.19)
   The Watch pill on the status line, after Hint: from the position on the board, the best line is
   played out for both sides (Stockfish at full strength, the Lichess tablebase from 7 pieces, as
   Watch solution) at Watch solution's pace, until mate, a draw or the end of the line, then the
   board goes back to where it was, with you to move.
   - The game itself is never touched: the line is played on a copy (G.peek.c) and only the board
     is drawn from it, so the moves, the record, the analysis and the PGN don't see it.
   - While it plays the clock pauses (js/clock.js), you can't move, Hint and Watch don't show, and a
     tap on the board or the status line stops it and goes straight back.
   - 3 a game (G.peeks left, G.peeksUsed), 10 off the +score each (plusRating), [Watches "n"] in the
     PGN; reset for each new game; a takeback doesn't give one back. Only on your turn (hintFree).
   One of the app's script files (modules). */

import { $ } from "./dom.js";
import { NAMES, PIMG } from "./pieces.js";
import { G } from "./state.js";
import { hintFree, render, updateStatus } from "./screen.js";
import { enginePlay } from "./tablebase.js";
import { uciMove } from "./moves.js";
import { WATCH_MS } from "./results.js";
import { slide } from "./slide.js";   // v8.4

export const PEEK_COST = 10;   // +score off for each watch
export const PEEKS = 3;        // watches a game
const END_PAUSE = 1400;        // the line's last position stays this long before the board goes back
const MAX_PLIES = 120;         // a line that never ends stops here

export const peekFree = () => hintFree() && G.peeks > 0;

export function usePeek(){
  if (!peekFree()) return;
  G.peeks--; G.peeksUsed = (G.peeksUsed || 0) + 1;
  G.sel = null;
  G.peek = {c: new Chess(G.chess.fen()), ver: G.ver, n: 0, last: null};
  render();          // the status line and the paused clock
  draw();
  step(G.peek);
}

export function stopPeek(){
  if (!G.peek) return;
  clearTimeout(G.peek.t);
  G.peek = null;
  render();          // the game's own position again
}

function step(pk){
  if (G.peek !== pk || G.ver !== pk.ver) return;
  const c = pk.c;
  if (c.game_over() || pk.n >= MAX_PLIES) { pk.done = true; updateStatus(); pk.t = setTimeout(() => { if (G.peek === pk) stopPeek(); }, END_PAUSE); return; }
  const fen = c.fen();
  Promise.all([enginePlay(fen, Infinity), new Promise(r => setTimeout(r, WATCH_MS))]).then(([uci]) => {
    if (G.peek !== pk || G.ver !== pk.ver) return;   // stopped, or a new game
    const m = uci ? uciMove(c, uci) : null;
    if (!m) { pk.n = MAX_PLIES; step(pk); return; }
    const mv = c.move({from: m.from, to: m.to, promotion: m.promotion});
    pk.last = [m.from, m.to]; pk.n++;
    draw();
    slide($("#board"), mv);
    step(pk);
  });
}

// The board from the copy: pieces and the last move played in the line
export function draw(){
  const pk = G.peek; if (!pk) return;
  const c = pk.c, files = "abcdefgh";
  let html = "";
  for (let ri = 0; ri < 8; ri++) for (let fi = 0; fi < 8; fi++) {
    const rank = 8 - ri, sq = files[fi] + rank, p = c.get(sq);
    const cls = ["sq", (fi + rank) % 2 === 1 ? "d" : "l"];
    if (p) cls.push(p.color, "t" + p.type);
    if (pk.last && pk.last.includes(sq)) cls.push("lastb");
    const label = sq + (p ? " " + (p.color === "w" ? "white " : "black ") + NAMES[p.type] : " empty");
    html += `<button type="button" class="${cls.join(" ")}" data-sq="${sq}" aria-label="${label}">`
      + (fi === 7 ? `<span class="co r">${rank}</span>` : "")
      + (ri === 7 ? `<span class="co f">${files[fi]}</span>` : "")
      + (p ? `<img class="pc" src="${PIMG[p.color + p.type]}" alt="" draggable="false">` : "")
      + `</button>`;
  }
  $("#board").innerHTML = html;
  $("#board").classList.add("peeking");
}
