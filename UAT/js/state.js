/* playendgames+ – js/state.js (v2.3)
   Shared state and helpers, loading a position.
   One of the app's script files, loaded in order by index.html (see the list there). */

/* =====================================================================
   1. SHARED STATE AND HELPERS
   ===================================================================== */
const $ = s => document.querySelector(s);   // shorthand for finding an element


/* G holds everything about the game in progress:
   chess   – the chess.js game          sel    – selected square (e.g. "e2")
   human   – side you play ("w"/"b")    both   – true if you play both sides
   busy    – engine is thinking         flipped – board shown from Black's side
   last    – [from, to] of last move    hint   – [from, to] of the hint
   best    – White's best move in the position before White's last move
             ({from, to, san, same}), shown when "Show White's best move" is on
   st, sn  – side to move and move number at the start (for the move list)
   t0, tEnd – game clock start and stop times
   fen0    – starting FEN (for Restart)  undos, hints – how many are left
   ver     – bumped on every reload/undo so late background work is ignored
   rating  – rating of your last move    rated  – all your ratings this game
   evs     – evaluation after each ply   scored – best vs played score per move (for accuracy)
   fens    – FEN after each ply (0 = start)  an, anP – engine analysis by position (results, requests)
   watch   – v1.74: true while "Watch solution" is playing (the engine plays both sides) */
const G = {chess:null, sel:null, human:"w", both:false, busy:false, flipped:false, last:null, best:null, st:"w", sn:1, t0:null, tEnd:null,
           fens:[], an:{}, anP:{}};   // fens: position after each ply; an / anP: analysis results / requests by position

function setErr(t){ $("#err").textContent = t || ""; }

/* Card-flip between screens: the page turns edge-on (FLIP_MS), the screens are
   swapped, then the new screen turns back to face you (FLIP_MS).
   Skipped when the device asks for reduced motion, on screens wider than FLIP_MAX_W
   (iPads and laptops, v1.83), or while a flip is already running. */
const FLIP_MS = 320;   // each half of the flip
const FLIP_MAX_W = 600;   // v1.83: the flip only plays on screens up to this wide (phones)
function flip(swap){
  const b = document.body;
  const still = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  // v1.83: phone-sized screens only; on an iPad or laptop the screens just change
  const phone = window.matchMedia && matchMedia("(max-width: " + FLIP_MAX_W + "px)").matches;
  if (still || !phone || G.flipping || !b.animate) { swap(); return; }
  G.flipping = true;
  window.scrollTo(0, 0);
  document.documentElement.classList.add("flipping");
  const turn = (a, z, ease) => b.animate([{transform: "perspective(1400px) rotateY(" + a + "deg)"},
                                          {transform: "perspective(1400px) rotateY(" + z + "deg)"}],
                                         {duration: FLIP_MS, easing: ease, fill: "forwards"}).finished;
  turn(0, -90, "ease-in")
    .then(() => { swap(); return new Promise(r => requestAnimationFrame(() => r())); })   // let the new screen draw
    .then(() => turn(90, 0, "ease-out"))
    .catch(() => {})
    .then(() => { b.getAnimations().forEach(a => a.cancel()); document.documentElement.classList.remove("flipping"); G.flipping = false; });
}
const over = () => G.chess.game_over();
const legal = sq => G.chess.moves({square:sq, verbose:true});

/* =====================================================================
   2. LOADING A POSITION
   Checks the FEN, resets the game state, and lets the engine move first
   if it is the engine's turn.
   ===================================================================== */
function loadFen(raw){
  if (typeof Chess === "undefined") { setErr("The rules library didn’t load. Check your connection and reload."); return; }

  // Tidy spaces and fill in missing move counters (a 4- or 5-part FEN is accepted)
  let f = raw.trim().replace(/\s+/g, " ");
  const n = f.split(" ").length;
  if (n === 4) f += " 0 1"; else if (n === 5) f += " 1";

  // Validate
  const c = new Chess();
  /* v1.75: running out of time ends the game too. chess.js only knows mates and draws,
     so game_over() also checks G.timeUp; rulesOver() is the board-only answer. */
  const rules = c.game_over;
  c.rulesOver = rules;
  c.game_over = () => !!G.timeUp || rules();
  const v = c.validate_fen(f);
  if (!v.valid) { setErr("That FEN isn’t valid: " + v.error); return; }
  const placement = f.split(" ")[0];
  const count = ch => placement.split(ch).length - 1;
  if (count("K") !== 1 || count("k") !== 1) { setErr("The position needs exactly one white king and one black king."); return; }
  if (!c.load(f)) { setErr("That position can’t be loaded. Check the side to move and castling fields."); return; }
  setErr("");

  // Reset the game state
  const p = f.split(" ");
  G.chess = c; G.sel = null; G.last = null; G.busy = false; G.best = null; G.pre = null; G.preSel = null;
  G.t0 = null; G.tEnd = null; G.fen0 = f;
  G.undos = 3;
  G.ver = (G.ver || 0) + 1;
  G.watch = false;   // v1.74: any reload ends "Watch solution"
  G.timeUp = false;  // v1.75: a fresh game has a full clock
  G.limit = clockLimit();   // v1.76: this game's time limit (0 = No clock), fixed for the whole game
  G.endShown = false; G.rated = []; G.evs = []; G.scored = [];
  G.forceEnd = false; G.slipOff = null; G.paused = false; G.confirming = false; if ($("#rsc")) $("#rsc").hidden = true;   // v1.45: result screen not forced open; "Oh no" box not closed
  G.attempt = readAttempts() + 1;   // which try at today's position this game is
  G.fens = [f];   // analysis (G.an) is kept: positions seen before are not analysed again
  G.st = p[1]; G.sn = parseInt(p[5], 10) || 1;

  // Apply "You play" setting and turn the board to face you
  const s = $("#side").value;
  G.both = s === "both";
  G.human = G.both ? c.turn() : s;
  G.flipped = G.both ? c.turn() === "b" : s === "b";

  render();
  if (!G.both && !over() && c.turn() !== G.human) engineMove();
}
