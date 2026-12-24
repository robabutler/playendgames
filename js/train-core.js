/* playendgames+ – js/train-core.js (from v5.5)
   The small part of the training-position code that the game's own files use (strength, the Tip
   button, the Recommended-tile flag). Kept apart from js/training.js so these files don't load the
   account code early (the files load each other in a circle). See js/training.js. */

import { $ } from "./dom.js";
import { G } from "./state.js";
import { clockEnds } from "./clock.js";   // v8.9
import { TODAY } from "./positions.js";   // v8.9.1
import { tipHtml, tipEmpty, tipStudy, tipHeading, BULB, BOOK } from "./tipfmt.js";   // richer tips: bold, a board with arrows and squares (v6.1)

// The first training position, and the tile for signed-out players
export const LADDER = {id: "T7671630", fen: "4k3/8/8/8/8/K7/2R5/3R4 w - - 0 1", title: "Ladder mate",
                       level: "beginner", made: null, stage: undefined, theme: "Basic mates"};

export const key = fen => String(fen || "").split(" ").slice(0, 4).join(" ");
export const known = new Map([[key(LADDER.fen), LADDER.id]]);   // training positions met here: layout → code

export const isTrainingId = id => /^T\d{7}$/.test(id || "");
// Is the game on the board a training position?
export const isTraining = () => !!(G.fen0 && G.idOf && isTrainingId(G.idOf(G.fen0)));
// v9.0: Black is Stockfish at full strength in every game (no setting). Games are still kept as "2200" (Master),
// as before: the player rating counts games at that strength, and results are kept by it
export const strength = () => "2200";

// A position started from the Recommended tile (js/controls.js): its try is saved as played from the tile
export function playingFromTile(fen){ G.fromRec = key(fen); }
export const fromTile = () => !!G.fromRec && G.fromRec === key(G.fen0);

/* v8.9.1: a position played from a course is the course's own copy, even when the same pieces are also a
   favourite or today's endgame (Rob, 23 December 2026). G.playAs = {k, id, title, course}, set by Play on a
   course and kept for Play again; every other way of starting a game clears it. js/favourites.js idOf()
   gives its code, so the tip or study, strength, heart, share link and saved result all follow it */
export function playingAs(p){ G.playAs = p && p.id && p.fen ? {k: key(p.fen), id: p.id, title: p.title || "", course: p.course || ""} : null; }
export const courseGame = () => G.playAs && G.playAs.k === key(G.fen0) ? G.playAs : null;
// The game is today's endgame itself, not a course's copy of the same pieces
export const isTodays = () => { const a = courseGame(); return !!G.fen0 && G.fen0 === TODAY.fen && !(a && a.id !== TODAY.id); };

/* ---------- tips (v6.2) ---------- */
// v7.2: every position's tip from the first try, daily positions included (v6.2–v7.1: dailies from the second try)
const codeNow = () => G.idOf && G.fen0 ? G.idOf(G.fen0) : null;
export const tipAllowed = () => true;
// Opening the tip costs 5 +score for this game and every later game at the position today.
// Kept in this browser for the day ("pe-tip-open": {day, ids}); signed in, also on the account
// (results.tip_opened, set by record_try and read back by js/cloud.js syncTries)
const TIPS = "pe-tip-open";
const localDay = () => { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };
function readTips(){ try { const t = JSON.parse(localStorage.getItem(TIPS) || "null"); if (t && t.day === localDay() && Array.isArray(t.ids)) return t; } catch (e) {} return {day: localDay(), ids: []}; }
export function markTipOpened(id = codeNow()){
  if (!id || PE_TEST) return;   // v6.4: nothing saved from admin's Play
  const t = readTips();
  if (!t.ids.includes(id)) { t.ids.push(id); try { localStorage.setItem(TIPS, JSON.stringify(t)); } catch (e) {} }
}
export function tipOpenedToday(id = codeNow()){ return !!id && readTips().ids.includes(id); }

// The Show tip button: only before the first move, and only when the position has a tip.
// From v5.10 tapping it opens the tip in a card near the bottom of the screen (js/training.js);
// the button stays until the first move, so the tip can be opened again
let drawn = null;   // v8.8: the tip as last drawn: only drawn again when it changes, so an open Show more stays open
export function updateTip(){
  // v6.20: the Tip button in the row under the board, greyed out (not hidden) when it can't be used
  const b = $("#tip-b");
  if (!b) return;
  const before = G.chess && G.chess.history().length === 0 && !G.endShown && !G.peek;
  // v8.9: a daily position's is always a Tip. With no code known, only a daily's tip is ever sent (position_tip)
  const id = codeNow(), daily = !!G.tip && !PE_TEST && (!id || id[0] === "D");
  const has = !!G.tip && !tipEmpty(G.tip), study = has && !daily && tipStudy(G.tip);   // v8.8: Study in place of Tip
  // v8.9: a study can also be opened part-way through a game, on your turn: the clock waits (js/clock.js)
  const mine = study && G.chess && !G.endShown && !G.peek && !G.busy && !G.held && !G.confirming && !G.paused && !G.chess.game_over() && G.chess.turn() === G.human;
  const ok = !!(has && (before || mine) && tipAllowed());   // v7.2: from the first try for every position
  b.disabled = !ok;
  b.setAttribute("aria-label", ok ? (study ? "Show study" : "Show tip") : (study ? "Study: not right now" : "Tip: none for this position right now"));
  const says = study ? "Study" : "Tip";
  if (b.dataset.is !== says) { b.dataset.is = says; b.innerHTML = (study ? BOOK : BULB) + "<span>" + says + "</span>"; }
  tipHeading(document.querySelector("#tipcard .tc-head"), study);
  const kind = !daily ? "" : G.limit && clockEnds() ? "clock" : "free";
  const now = [G.tip || "", kind, G.fen0, document.documentElement.dataset.board].join("\n");
  if (now !== drawn) { drawn = now; $("#tip-t").innerHTML = tipHtml(G.tip || "", G.fen0, 0, kind); }   // v6.1: drawn by js/tipfmt.js (plain tips look as before); G.fen0 for [board: current] (v6.2)
  if (!ok) $("#tipcard").hidden = true;   // never left open into a game
}
