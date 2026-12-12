/* playendgames+ – js/poscard.js
   The position card (from v3.19): tapping a favourite in My endgames grows its tile into a
   full-screen card instead of going straight to the game.
   One of the app's script files (modules): what it uses from the others is listed below.

   What the card shows, top to bottom
   - Close (✕) in the top-right corner, where every screen's corner button sits. It shrinks
     the card back into its tile. Escape does the same.
   - From v3.20 Close, the stats and the board sit exactly where the game screen's Home
     button, info panel and board are (lineUp), so starting the game doesn't move the board. The title
     was taken off to make room (screen readers still hear it as the card's name).
   - Your stats at this position: Total, from every try saved to your account (any day, any
     opponent strength; tries at favourites are saved from v3.14), and Today (from v3.20),
     the tries on the day they count for (today's date; a daily position's own day):
       Played        – tries, finished or left part-way
       Won           – wins
       Best +rating  – the best +rating of any try
       Fastest win   – the quickest win on the game clock (your own thinking time; the clock
                       stops while Black thinks). Saved from v3.19, so wins before then
                       have no time.
     Each shows "–" until there is something to show (or while offline).
   - The board, the same size as the game board.
   - Tapping one of White's pieces on the board (v4.14) starts the game with that piece
     picked up. From v4.19 "Tap a white piece to play" under the board says so.
   - Share (from v4.18, in place of Play): the phone's share sheet, or copied, with a short
     invitation and the position's link, e.g.
         Can you win this endgame? Give it a go 💪
         playendgames.com/?p=U1234567
     The same Share button and icon as the result screen (shareOut in js/controls.js).
     To play, tap one of White's pieces on the board (v4.14): the game starts with it picked
     up, the board stays where it is and the rest of the game screen fades in (no card flip).

   The animations
   - Opening: the card grows from the tile's outline to the whole screen while the tile's
     little board grows into the big one; the rest fades in. Closing runs it backwards.
   - Skipped when the device asks for reduced motion: the card just shows and hides.
   - Uses the browser's built-in animations (Web Animations); a browser without them just
     shows and hides the card. */

import { setOrigin } from "./origin.js";   // v5.8
import { playingFromTile } from "./train-core.js";
import { $ } from "./dom.js";
import { G, loadFen } from "./state.js";
import { favourites, setFavourite, isFavourite } from "./favourites.js";
import { rest, signedIn } from "./account.js";
import { miniBoard, shareOut, fillPick } from "./controls.js";
import { positionLink } from "./shared.js";
import { NL } from "./results.js";
import { TODAY } from "./positions.js";
import { dayKey } from "./storage.js";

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
function fill(sfx, st){
  $("#pd-played" + sfx).textContent = st ? String(st.tries) : "–";
  $("#pd-won" + sfx).textContent    = st ? String(st.wins) : "–";
  $("#pd-best" + sfx).textContent   = st && st.tries ? st.best.toFixed(0) : "–";
  $("#pd-fast" + sfx).textContent   = st && st.fast !== null ? mmss(st.fast) : "–";
}
const showStats = all => { fill("", all && all.total); fill("-t", all && all.today); };
// Add up rows of results
function sum(rows){
  const st = {tries: 0, wins: 0, best: 0, fast: null};
  for (const r of rows) {
    st.tries += r.tries || 0;
    st.wins += r.wins || 0;
    st.best = Math.max(st.best, Number(r.best_score) || 0);
    if (r.fastest_win_secs !== null && r.fastest_win_secs !== undefined)
      st.fast = st.fast === null ? r.fastest_win_secs : Math.min(st.fast, r.fastest_win_secs);
  }
  return st;
}
async function fetchStats(id){
  if (!signedIn()) return null;
  const ask = cols => rest("results?select=" + cols + "&position_id=eq." + encodeURIComponent(id));
  let rows;
  try { rows = await ask("day,tries,wins,best_score,fastest_win_secs"); }
  catch (e) { if (e.status !== 400) throw e; rows = await ask("day,tries,wins,best_score"); }   // database before v3.19
  rows = rows || [];
  // The day today's tries count for (as js/cloud.js saves them)
  const today = id === TODAY.id && TODAY.saved ? TODAY.day : dayKey(new Date());
  return {total: sum(rows), today: sum(rows.filter(r => r.day === today))};
}

/* ---------- lining up with the game screen (from v3.20) ---------- */
// The game screen sits under the start screen, laid out and ready, so its board, info panel
// and Home button can be measured. The card's Close, stats and board are put in the same
// places (as page positions: the game screen is shown from the top of the page).
function lineUp(){
  const pd = $("#pd");
  const b = $("#board").getBoundingClientRect(), info = $(".board-col .info"), home = $("#home");
  const ir = info && info.getBoundingClientRect(), hr = home && home.getBoundingClientRect();
  if (!b.width || !ir || !ir.width || !hr || !hr.width) { pd.classList.remove("aligned"); return; }
  const x = scrollX, y = scrollY, px = v => Math.round(v) + "px";
  const set = (k, v) => pd.style.setProperty(k, px(v));
  set("--pd-bx", b.left + x); set("--pd-by", b.top + y); set("--pd-bw", b.width);
  set("--pd-iy", ir.top + y); set("--pd-ih", ir.height);
  set("--pd-hx", hr.left + x); set("--pd-hy", hr.top + y);
  set("--pd-h", b.top + y + b.width + 46 + 48 + 24);   // down to below Share (under the tip from v4.19)
  pd.classList.add("aligned");
}
addEventListener("resize", () => { if (cardOpen() && !busy) lineUp(); });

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
  // A favourite, or (v4.21) the Recommended tile's Ladder mate, which isn't one
  const o = favourites().find(x => x.id === tile.dataset.id)
    || (tile.dataset.rec && tile.dataset.fen ? {id: tile.dataset.id, fen: tile.dataset.fen, title: tile.dataset.title || "Recommended"} : null);
  if (!o) return;
  cur = {id: o.id, fen: o.fen, tile, fav: {id: o.id, fen: o.fen, title: o.title, level: o.level, mine: o.mine}, changed: false};
  $("#pd-fav").hidden = !isFavourite(o.id);   // the Ladder mate (Recommended, v4.21) isn't a favourite
  showHeart(true);
  clearTimeout(tipTimer); $("#pd-tip").textContent = TIP;
  $("#pd").setAttribute("aria-label", o.title);
  $("#pd-board").innerHTML = miniBoard(o.fen);
  showStats(null);
  const id = o.id;
  fetchStats(id).then(st => { if (cur && cur.id === id) showStats(st); }).catch(() => {});

  const pd = $("#pd");
  pd.classList.add("show"); pd.scrollTop = 0;
  lineUp();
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
    const changed = cur && cur.changed;
    pd.classList.remove("show"); busy = false; cur = null;
    if (changed) { fillPick(); return; }   // a favourite removed (or put back) with the heart: redraw My endgames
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

// Start the position (a tap on one of White's pieces), and slide the board from the card to the
// game screen if it isn't already lined up (Play before v4.18)
function play(){
  if (busy || !cur) return;
  const from = $("#pd-board").getBoundingClientRect();
  G.fromRec = null;
  setOrigin("pick");   // v5.8: the corner button goes back to My endgames
  if (cur.tile && cur.tile.dataset.rec) playingFromTile(cur.fen);   // v5.5: its try is saved as played from the tile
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
  const anims = [];
  // Lined up (v3.20), the board is already in place; otherwise it slides there
  if (Math.abs(from.left - to.left) > 1 || Math.abs(from.top - to.top) > 1 || Math.abs(from.width - to.width) > 1)
    anims.push(board.animate([{transform: boardFrom(from, to), transformOrigin: "0 0"},
                              {transform: "none", transformOrigin: "0 0"}], {duration: PLAY_MS, easing: EASE}));
  for (const el of col.children) {
    if (el.contains(board) || el.hidden) continue;
    anims.push(el.animate([{opacity: 0}, {opacity: 0, offset: .4}, {opacity: 1}], {duration: PLAY_MS, easing: "ease-out"}));
  }
  Promise.all(anims.map(a => a.finished)).catch(() => {}).then(() => { busy = false; });
}

// Set-up (runs once, when this file loads)
// Tapping one of White's pieces on the card's board starts the game with that piece picked
// up (v4.14), so you can play straight away without Play first. The card's board sits exactly
// over the game board, so the next tap (where to move it) lands on the real board.
const SQ_FILES = "abcdefgh";
function pieceAt(fen, sq){
  const rows = fen.split(" ")[0].split("/"), r = rows[8 - +sq[1]];
  let f = 0;
  for (const ch of r) { if (/\d/.test(ch)) f += +ch; else { if (SQ_FILES[f] === sq[0]) return ch; f++; } }
  return null;
}
$("#pd-board").addEventListener("click", e => {
  if (busy || !cur) return;
  const cells = Array.from($("#pd-board").querySelectorAll(".mb > i")), i = cells.indexOf(e.target.closest(".mb > i"));
  if (i < 0) return;
  const sq = SQ_FILES[i % 8] + (8 - Math.floor(i / 8)), p = pieceAt(cur.fen, sq);
  if (!p || p !== p.toUpperCase()) return;   // only White's own pieces
  play();
  const b = $(`#board .sq[data-sq="${sq}"]`);
  if (b && !G.err) b.click();
});
$("#pd-x").addEventListener("click", closeCard);

/* ---------- the heart (v4.27) ----------
   Top right beside Close, as on the game screen: filled for a favourite. Tapping it removes the
   position from your favourites (the tile goes when the card closes); tapping again puts it back.
   A short note shows in place of "Tap a white piece to play" for a few seconds. */
const TIP = "Tap a white piece to play";
let tipTimer = null;
function showHeart(on){
  const b = $("#pd-fav"), label = on ? "Remove from favourites" : "Add to favourites";
  b.classList.toggle("on", on);
  b.setAttribute("aria-pressed", on ? "true" : "false");
  b.setAttribute("aria-label", label); b.title = label;
}
function tipNote(text){
  const t = $("#pd-tip");
  t.textContent = text;
  clearTimeout(tipTimer); tipTimer = setTimeout(() => { t.textContent = TIP; }, 3000);
}
let hearting = false;
$("#pd-fav").addEventListener("click", async () => {
  if (!cur || hearting) return;
  const c = cur, on = !isFavourite(c.id);
  hearting = true; showHeart(on);
  try {
    await setFavourite(c.fav, on);
    c.changed = true;
    if (cur === c) tipNote(on ? "Back in your favourites" : "Removed from favourites");
  } catch (e) {
    if (cur === c) {
      showHeart(!on);
      tipNote(/favourites_limit/.test(e.message) ? (e.details || "You’ve reached the most favourites for a Free account.")
        : e.status === 401 ? "Sign in to keep favourites" : "Couldn’t update favourites. Check you’re online.");
    }
  } finally {
    hearting = false;
  }
});
// Share (v4.18): a short invitation and the position's link
export const cardShareText = () => cur ? "Can you win this endgame? Give it a go 💪" + NL + positionLink(cur.id, cur.fen) : "";
$("#pd-share").addEventListener("click", () => { if (cur) shareOut(cardShareText(), $("#pd-share")); });
