/* playendgames+ – js/poscard.js
   The position card (from v3.19): tapping a favourite in My endgames grows its tile into a
   full-screen card instead of going straight to the game.
   One of the app's script files (modules): what it uses from the others is listed below.

   What the card shows, top to bottom
   - Close (✕) in the top-right corner, where every screen's corner button sits. It shrinks
     the card back into its tile. Escape does the same.
   - The position's title, and "Set up by you" for positions you set up.
   - Your stats at this position, from every try saved to your account (any day, any
     opponent strength; tries at favourites are saved from v3.14):
       Played        – tries, finished or left part-way
       Won           – wins
       Best +rating  – the best +rating of any try
       Fastest win   – the quickest win on the game clock (your own thinking time; the clock
                       stops while Black thinks). Saved from v3.19, so wins before then
                       have no time.
     Each shows "–" until there is something to show (or while offline).
   - The board, the same size as the game board.
   - Play: starts the position. The board slides from the card to its place on the game
     screen and the rest of the game screen fades in (no card flip).

   The animations
   - Opening: the card grows from the tile's outline to the whole screen while the tile's
     little board grows into the big one; the rest fades in. Closing runs it backwards.
   - Skipped when the device asks for reduced motion: the card just shows and hides.
   - Uses the browser's built-in animations (Web Animations); a browser without them just
     shows and hides the card. */

import { $ } from "./dom.js";
import { G, loadFen } from "./state.js";
import { favourites } from "./favourites.js";
import { rest, signedIn } from "./account.js";
import { miniBoard } from "./controls.js";

export const CARD_MS = 380;      // the card growing or shrinking
const PLAY_MS = 340;             // the board sliding to the game screen
const EASE = "cubic-bezier(.2,.8,.2,1)";

const still = () => !document.body.animate ||
  (window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches);
const esc = t => String(t).replace(/[&<>"]/g, ch => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"}[ch]));

let cur = null;      // {id, fen, tile} of the card showing
let busy = false;    // an animation is running

export const cardOpen = () => $("#pd").classList.contains("show");

/* ---------- stats ---------- */
const mmss = s => Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
function showStats(st){
  $("#pd-played").textContent = st ? String(st.tries) : "–";
  $("#pd-won").textContent    = st ? String(st.wins) : "–";
  $("#pd-best").textContent   = st && st.tries ? st.best.toFixed(0) : "–";
  $("#pd-fast").textContent   = st && st.fast !== null ? mmss(st.fast) : "–";
}
async function fetchStats(id){
  if (!signedIn()) return null;
  const ask = cols => rest("results?select=" + cols + "&position_id=eq." + encodeURIComponent(id));
  let rows;
  try { rows = await ask("tries,wins,best_score,fastest_win_secs"); }
  catch (e) { if (e.status !== 400) throw e; rows = await ask("tries,wins,best_score"); }   // database before v3.19
  const st = {tries: 0, wins: 0, best: 0, fast: null};
  for (const r of rows || []) {
    st.tries += r.tries || 0;
    st.wins += r.wins || 0;
    st.best = Math.max(st.best, Number(r.best_score) || 0);
    if (r.fastest_win_secs !== null && r.fastest_win_secs !== undefined)
      st.fast = st.fast === null ? r.fastest_win_secs : Math.min(st.fast, r.fastest_win_secs);
  }
  return st;
}

/* ---------- open and close ---------- */
// Where the card starts from (and shrinks back to): the tile's outline, as a clip-path
function clipTo(r){
  const w = innerWidth, h = innerHeight;
  return `inset(${r.top}px ${w - r.right}px ${h - r.bottom}px ${r.left}px round 12px)`;
}
// The move that puts the big board over the tile's little one
function boardFrom(small, big){
  const s = small.width / big.width;
  return `translate(${small.left - big.left}px, ${small.top - big.top}px) scale(${s})`;
}
const shown = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.bottom > 0 && r.top < innerHeight; };

export function openCard(tile){
  if (busy || cardOpen()) return;
  const o = favourites().find(x => x.id === tile.dataset.id);
  if (!o) return;
  cur = {id: o.id, fen: o.fen, tile};
  $("#pd-t").textContent = o.title;
  $("#pd-by").hidden = !o.mine;
  $("#pd-board").innerHTML = miniBoard(o.fen);
  showStats(null);
  const id = o.id;
  fetchStats(id).then(st => { if (cur && cur.id === id) showStats(st); }).catch(() => {});

  const pd = $("#pd");
  pd.classList.add("show"); pd.scrollTop = 0;
  G.cardFrom = tile;
  if (!still()) {
    busy = true;
    const tb = tile.querySelector(".mb").getBoundingClientRect(), board = $("#pd-board");
    const anims = [
      pd.animate([{clipPath: clipTo(tile.getBoundingClientRect()), backgroundColor: getComputedStyle(tile).backgroundColor},
                  {clipPath: "inset(0px 0px 0px 0px round 0px)", backgroundColor: getComputedStyle(pd).backgroundColor}],
                 {duration: CARD_MS, easing: EASE}),
      board.animate([{transform: boardFrom(tb, board.getBoundingClientRect())}, {transform: "none"}],
                    {duration: CARD_MS, easing: EASE}),
      ...Array.from(pd.querySelectorAll(".pd-fade"), el =>
        el.animate([{opacity: 0}, {opacity: 0, offset: .35}, {opacity: 1}], {duration: CARD_MS, easing: "ease-out"}))
    ];
    Promise.all(anims.map(a => a.finished)).catch(() => {}).then(() => { busy = false; });
  }
  $("#pd-x").focus({preventScroll: true});
}

export function closeCard(){
  if (busy || !cardOpen()) return;
  const pd = $("#pd"), tile = cur && cur.tile;
  const done = () => {
    pd.classList.remove("show"); busy = false; cur = null;
    if (tile && tile.isConnected) tile.focus({preventScroll: true});
  };
  if (still() || !tile || !tile.isConnected || !shown(tile)) { done(); return; }
  busy = true;
  const tb = tile.querySelector(".mb").getBoundingClientRect(), board = $("#pd-board");
  const opt = {duration: CARD_MS, easing: EASE, fill: "forwards"};
  const anims = [
    pd.animate([{clipPath: "inset(0px 0px 0px 0px round 0px)", backgroundColor: getComputedStyle(pd).backgroundColor},
                {clipPath: clipTo(tile.getBoundingClientRect()), backgroundColor: getComputedStyle(tile).backgroundColor}], opt),
    board.animate([{transform: "none"}, {transform: boardFrom(tb, board.getBoundingClientRect())}], opt),
    ...Array.from(pd.querySelectorAll(".pd-fade"), el =>
      el.animate([{opacity: 1}, {opacity: 0, offset: .5}, {opacity: 0}], opt))
  ];
  Promise.all(anims.map(a => a.finished)).catch(() => {}).then(() => {
    done();
    anims.forEach(a => a.cancel());
  });
}

// Play: start the position, and slide the board from the card to the game screen
function play(){
  if (busy || !cur) return;
  const from = $("#pd-board").getBoundingClientRect();
  loadFen(cur.fen);
  if (G.err) return;
  ["#pd", "#pick", "#edit", "#settings"].forEach(s => $(s).classList.remove("show"));
  $("#start").classList.add("gone");
  cur = null;
  window.scrollTo(0, 0);
  if (still()) return;
  const board = $("#board"), col = board.closest(".board-col");
  const to = board.getBoundingClientRect();
  if (!to.width) return;
  busy = true;
  const anims = [board.animate([{transform: boardFrom(from, to), transformOrigin: "0 0"},
                                {transform: "none", transformOrigin: "0 0"}], {duration: PLAY_MS, easing: EASE})];
  for (const el of col.children) {
    if (el.contains(board) || el.hidden) continue;
    anims.push(el.animate([{opacity: 0}, {opacity: 0, offset: .4}, {opacity: 1}], {duration: PLAY_MS, easing: "ease-out"}));
  }
  Promise.all(anims.map(a => a.finished)).catch(() => {}).then(() => { busy = false; });
}

// Set-up (runs once, when this file loads)
$("#pd-x").addEventListener("click", closeCard);
$("#pd-play").addEventListener("click", play);
