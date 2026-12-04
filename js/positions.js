/* playendgames+ – js/positions.js
   The positions: today's endgame and the boards in Choose endgame.
   One of the app's script files, loaded in order by index.html (see the list there).

   Today's endgame (from v3.5) comes from the database: the row in the positions table whose
   daily_date is today (UK time). The database only lets the site see today's position, so
   future days can't be looked at in advance. Every position is White to move, and the
   computer always plays Black.

   js/today.js fetches it before the rest of the app starts. If there is no position for
   today, or the database can't be reached within a few seconds, a built-in position is
   played instead (see js/today.js). Tries at it aren't saved to the account
   (TODAY.saved is false), because the database only accepts results for its own positions. */

import { today } from "./today.js";

// Today's position: filled in by js/today.js before the rest of the app starts
export const TODAY = today;

/* Choose endgame: one small board per entry, in this order, after the "Set up a position" card.
   Add a line here to add a board. */
export const EXAMPLES = [
  {name: "King and pawn endgame",    fen: "8/8/8/4k3/8/8/4P3/4K3 w - - 0 1"},
  {name: "Lucena position",          fen: "1K1k4/1P6/8/8/8/8/r7/2R5 w - - 0 1"},
  {name: "Back-rank mate in one",    fen: "6k1/5ppp/8/8/8/8/8/R3K3 w - - 0 1"},
  {name: "Knight vs bishop endgame", fen: "8/p5k1/1b6/8/6P1/4PNK1/5P2/8 w - - 0 1"},
  {name: "Ladder mate",              fen: "8/5k2/8/8/8/K7/3R4/2R5 w - - 0 1"}
];

// Older names used across the code for today's position
export const POSITION_ID = TODAY.id;
export const POSITION_NAME = TODAY.name;
