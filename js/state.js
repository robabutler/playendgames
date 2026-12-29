/* playendgames+ – js/state.js
   Shared state and helpers, loading a position.
   One of the app's script files (modules): what it uses from the others is listed below. */

import { $ } from "./dom.js";
import { render } from "./screen.js";
import { clockLimit } from "./clock.js";
import { engineMove } from "./moves.js";
import { readAttempts } from "./storage.js";

/* =====================================================================
   1. SHARED STATE AND HELPERS
   ===================================================================== */


/* G holds everything about the game in progress:
   chess   – the chess.js game          sel    – selected square (e.g. "e2")
   human   – side you play: always "w" (White)
   busy    – engine is thinking
   last    – [from, to] of last move    hint   – [from, to] of the hint
   best    – White's best move in the position before White's last move
             ({from, to, san, same}), shown when "Show White's best move" is on
   st, sn  – side to move and move number at the start (for the move list)
   t0, tEnd – game clock start and stop times
   fen0    – starting FEN (for playing it again)  undos, hints, peeks – how many are left (peek: Watch playing, v6.19)
   ver     – bumped on every reload/undo so late background work is ignored
   rating  – rating of your last move    rated  – all your ratings this game
   evs     – evaluation after each ply   scored – best vs played score per move (for accuracy)
   fens    – FEN after each ply (0 = start)  an, anP – engine analysis by position (results, requests)
   playAs  – the course position this game is, kept for Play again (v8.9.1, js/train-core.js)
   held    – Black's reply held back while the Oops box shows its arrow (v6.11, js/moves.js) */
export const G = {chess:null, sel:null, human:"w", busy:false, last:null, best:null, st:"w", sn:1, t0:null, tEnd:null,
           fens:[], an:{}, anP:{}};   // fens: position after each ply; an / anP: analysis results / requests by position

// Why the last position couldn't be loaded ("" if it loaded), kept in G.err
export function setErr(t){ G.err = t || ""; }

/* Card-flip between screens: the page turns edge-on (FLIP_MS), the screens are
   swapped, then the new screen turns back to face you (FLIP_MS).
   Skipped when the device asks for reduced motion, on screens wider than FLIP_MAX_W
   (iPads and laptops), or while a flip is already running. */
export const FLIP_MS = 320;   // each half of the flip
export const FLIP_MAX_W = 600;   // The flip only plays on screens up to this wide (phones)
export function flip(swap){
  const b = document.body;
  const still = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  // Phone-sized screens only; on an iPad or laptop the screens just change
  const phone = window.matchMedia && matchMedia("(max-width: " + FLIP_MAX_W + "px)").matches;
  if (still || !phone || G.flipping || !b.animate) { swap(); return; }
  G.flipping = true;
  window.scrollTo(0, 0);
  // While it turns, the page's screens (position: fixed) are laid out inside the turning page, so
  // pin the page to exactly the height you can see (v4.12). With 100vh, iPhone Safari used its
  // height with the toolbars hidden, and the screen jumped up a little as the turn finished.
  const h = window.innerHeight + "px";
  b.style.height = b.style.minHeight = h; b.style.overflow = "hidden"; b.style.transformOrigin = "50% " + window.innerHeight / 2 + "px";
  document.documentElement.classList.add("flipping");
  const ran = [];   // v8.9: both turns, cancelled by hand: Chrome drops the first from getAnimations() once the second
                    // replaces it, and until it's cancelled the screens stay the page's height, not the window's
  const turn = (a, z, ease) => (ran[ran.length] = b.animate([{transform: "perspective(1400px) rotateY(" + a + "deg)"},
                                          {transform: "perspective(1400px) rotateY(" + z + "deg)"}],
                                         {duration: FLIP_MS, easing: ease, fill: "forwards"})).finished;
  turn(0, -90, "ease-in")
    .then(() => { swap(); return new Promise(r => requestAnimationFrame(() => r())); })   // let the new screen draw
    .then(() => turn(90, 0, "ease-out"))
    .catch(() => {})
    .then(() => {
      ran.forEach(a => a.cancel()); b.getAnimations().forEach(a => a.cancel());
      b.style.height = b.style.minHeight = b.style.overflow = b.style.transformOrigin = "";
      document.documentElement.classList.remove("flipping"); G.flipping = false;
    });
}
export const over = () => G.chess.game_over();
export const legal = sq => G.chess.moves({square:sq, verbose:true});

/* =====================================================================
   2. LOADING A POSITION
   Checks the FEN, resets the game state, and lets the engine move first
   if it is the engine's turn.
   ===================================================================== */
export function loadFen(raw){
  if (typeof Chess === "undefined") { setErr("The rules library didn’t load. Check your connection and reload."); return; }

  // Tidy spaces and fill in missing move counters (a 4- or 5-part FEN is accepted)
  let f = raw.trim().replace(/\s+/g, " ");
  const n = f.split(" ").length;
  if (n === 4) f += " 0 1"; else if (n === 5) f += " 1";

  // Validate
  const c = new Chess();
  /* Running out of time ends the game too. chess.js only knows mates and draws,
     so game_over() also checks G.timeUp; rulesOver() is the board-only answer. */
  const rules = c.game_over;
  c.rulesOver = rules;
  c.game_over = () => !!G.timeUp || !!G.holdDone || rules();   // v10.8: holdDone, a draw held for the 15 moves (js/hold.js)
  const v = c.validate_fen(f);
  if (!v.valid) { setErr("That FEN isn’t valid: " + v.error); return; }
  const placement = f.split(" ")[0];
  const count = ch => placement.split(ch).length - 1;
  if (count("K") !== 1 || count("k") !== 1) { setErr("The position needs exactly one white king and one black king."); return; }
  if (!c.load(f)) { setErr("That position can’t be loaded. Check the side to move and castling fields."); return; }
  setErr("");

  // Reset the game state
  const p = f.split(" ");
  G.chess = c; G.sel = null; G.last = null; G.busy = false; G.pre = null; G.preSel = null;
  G.t0 = null; G.tEnd = null; G.fen0 = f;
  G.undos = 3;
  G.hints = 3; G.hintsUsed = 0; G.hintAt = null;   // v6.14: 3 hints a game, 5 off the +score each; hintAt: the ply the hint is for
  G.peeks = 3; G.peeksUsed = 0; G.peek = null;   // v6.19: Watch from here, 3 a game, 10 off the +score each (js/peek.js)
  G.ver = (G.ver || 0) + 1;
  G.timeUp = false;  // A fresh game has a full clock
  G.limit = clockLimit();   // This game's time limit (0 = no limit), fixed for the whole game
  G.endShown = false; G.rated = []; G.evs = []; G.scored = [];
  G.forceEnd = false; G.slipOff = null; G.paused = false; G.confirming = false; if ($("#rsc")) $("#rsc").hidden = true;   // Result screen not forced open; "Oh no" box not closed
  G.attempt = readAttempts() + 1;   // which try today at this position this game is (+score uses it)
  G.hold = false; G.holdDone = false;   // v10.8: js/hold.js
  G.held = null;   // v6.11: Black's reply held back while the Oops box shows (js/moves.js)
  G.log = []; G.tbN = 0;   // the game record, taken-back moves included (js/gamelog.js, v4.16)
  G.fens = [f];   // analysis (G.an) is kept: positions seen before are not analysed again
  G.st = p[1]; G.sn = parseInt(p[5], 10) || 1;

  G.human = "w";   // you always play White, the computer Black

  if (G.onLoad) G.onLoad();   // e.g. the favourites heart (js/favourites.js)
  render();
  if (!over() && c.turn() !== G.human) engineMove();   // Black to move first: the engine starts
}
