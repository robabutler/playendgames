/* playendgames+ – js/positions.js
   The positions: today's endgame (the boards in My endgames come from the database, js/favourites.js).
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

/* From v3.8 there are no built-in boards in My endgames (previously Choose endgame): it shows
   Set up a position and the player's favourites, which come from the database. */

// Older names used across the code for today's position
export const POSITION_ID = TODAY.id;
export const POSITION_NAME = TODAY.name;
export const POSITION_SET_BY = TODAY.setBy;   // first name for "Set up by …", or null
export const POSITION_SOURCE = TODAY.source;  // e.g. "From a game Kasparov won", or null
export const POSITION_LEVEL = TODAY.difficulty;  // e.g. "grandmaster" (from v4.3), or null
