/* playendgames+ – js/train-core.js (from v5.5)
   The small part of the training-position code that the game's own files use (strength, the Tip
   button, the Recommended-tile flag). Kept apart from js/training.js so these files don't load the
   account code early (the files load each other in a circle). See js/training.js. */

import { $ } from "./dom.js";
import { G } from "./state.js";
import { tipHtml } from "./tipfmt.js";   // richer tips: bold, a board with arrows and squares (v6.1)

// The first training position, and the tile for signed-out players
export const LADDER = {id: "T7671630", fen: "4k3/8/8/8/8/K7/2R5/3R4 w - - 0 1", title: "Ladder mate",
                       level: "beginner", made: null, stage: undefined, theme: "Basic mates"};

export const key = fen => String(fen || "").split(" ").slice(0, 4).join(" ");
export const known = new Map([[key(LADDER.fen), LADDER.id]]);   // training positions met here: layout → code

export const isTrainingId = id => /^T\d{7}$/.test(id || "");
// Is the game on the board a training position?
export const isTraining = () => !!(G.fen0 && G.idOf && isTrainingId(G.idOf(G.fen0)));
// The opponent's strength for this game: master (2200) for training positions, else Settings
export const strength = () => isTraining() ? "2200" : $("#lvl").value;

// A position started from the Recommended tile (js/controls.js): its try is saved as played from the tile
export function playingFromTile(fen){ G.fromRec = key(fen); }
export const fromTile = () => !!G.fromRec && G.fromRec === key(G.fen0);

// The Show tip button: only before the first move, and only when the position has a tip.
// From v5.10 tapping it opens the tip in a card near the bottom of the screen (js/training.js);
// the button stays until the first move, so the tip can be opened again
export function updateTip(){
  const bar = $("#tipbar");
  if (!bar) return;
  const before = G.chess && G.chess.history().length === 0 && !G.endShown && !G.watch;
  bar.hidden = !(G.tip && before);
  $("#tip-t").innerHTML = tipHtml(G.tip || "");   // v6.1: drawn by js/tipfmt.js (plain tips look as before)
  if (bar.hidden) $("#tipcard").hidden = true;   // never left open into a game
}
