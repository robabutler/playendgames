/* playendgames+ – js/positions.js
   The positions: today's endgame and the boards in Choose endgame.
   One of the app's script files, loaded in order by index.html (see the list there).

   This is the file the database replaces in v3: today's position and the Choose endgame
   list will then come from the positions table instead of being written here.
   Every position is White to move, and the computer always plays Black. */

/* Today's endgame: shown on the start screen and played from "Today's endgame".
   id   – short code used in the share text, the tries count and (later) links like /p/D1
   name – description under the buttons on the start screen
   fen  – the starting position */
export const TODAY = {
  id: "D1",
  name: "Knight+2 pawns vs Bishop",
  fen: "8/p5k1/1b6/8/6P1/4PNK1/5P2/8 w - - 0 1"
};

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
