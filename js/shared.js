/* playendgames+ – js/shared.js (from v3.17)
   Shared links: the share text links to the position played (playendgames.com/?p=D1234567),
   and opening that link goes straight to the board with that position, to play it yourself.
   From v3.18 a position with no code (set up on the board, not favourited) is shared by its
   FEN instead: playendgames.com/?fen=6k1/5ppp/8/8/8/8/8/R3K3_w (spaces as "_", no move
   counters, castling and en passant only when there are any). Nothing is saved for these.
   A FEN link is checked like Set up a position (valid, one king each, White to move, Black
   not in check, not already over) before it's played.
   One of the app's script files (modules): what it uses from the others is listed below.

   - The position comes from the database function shared_position, which anyone can use,
     signed in or not: daily positions from today or earlier (past ones too, for everyone) and
     players' own positions (U codes). Future daily positions and ones with no date yet aren't
     given out.
   - Today's position opens as today's position. Any other is played like a position from My
     endgames: it isn't "today's endgame", and signed in, tries are saved against its code
     (js/cloud.js, through G.idOf).
   - "?p=…" is taken out of the address once read, so reloading or going Home doesn't open it
     again.
   - If the position can't be found (or the database can't be reached), the start screen
     says so. */

import { $ } from "./dom.js";
import { G, loadFen } from "./state.js";
import { toBoard } from "./controls.js";
import { setOrigin } from "./origin.js";   // v5.8
import { isSlug } from "./guideurl.js";   // v11.1
import { TODAY } from "./positions.js";
import { SB_URL, SB_KEY } from "./today.js";

let shared = null;   // the position opened from a link: {id, fen, title, …}
const key = fen => String(fen || "").trim().split(/\s+/).slice(0, 4).join(" ");

// The code of a position opened from a shared link, if this is it
export const setShared = p => { shared = p; };   // v9.7: a position played from the reports, as from its link
export const sharedNow = () => shared;   // v5.12: its title on the game screen (js/gametitle.js)
export const sharedId = fen => shared && fen && key(fen) === key(shared.fen) ? shared.id : null;

// The link for the share text: this site (live or UAT) with the position's code, or its FEN
// when it has no code (from v3.18)
export function shareLink(){ return positionLink(G.idOf ? G.idOf(G.fen0) : null, G.fen0); }
// The link to any position: its code if it has one, else its FEN (from v4.18, also for the
// position card's Share)
export function positionLink(id, fen){
  const host = /(^|\.)playendgames\.com$/.test(location.hostname) ? location.host : "playendgames.com";
  if (id) return host + "/?p=" + id;
  if (!fen || key(fen) === key(TODAY.fen)) return host;   // the built-in fallback position
  const [board, side, castle, ep] = key(fen).split(" ");
  const tail = castle !== "-" || ep !== "-" ? "_" + castle + "_" + ep : "";
  return host + "/?fen=" + board + "_" + side + tail;
}
// A FEN from a link, checked as Set up a position would, or null if it can't be played
function linkFen(raw){
  const parts = String(raw || "").trim().replace(/_/g, " ").split(/\s+/);
  while (parts.length < 4) parts.push("-");
  if (parts.length < 6) parts.splice(4, 2, "0", "1");
  const fen = parts.slice(0, 6).join(" ");
  if (typeof Chess === "undefined") return null;
  const c = new Chess();
  if (!c.load(fen) || c.turn() !== "w" || c.game_over()) return null;
  const board = parts[0], count = ch => board.split("").filter(x => x === ch).length;
  if (count("K") !== 1 || count("k") !== 1) return null;
  const other = new Chess();   // Black mustn't be in check with White to move
  if (other.load(fen.replace(" w ", " b ")) && other.in_check()) return null;
  return fen;
}

// A short note on the start screen, when a link doesn't work
function note(text){
  let el = $("#st-shared");
  if (!el) {
    el = document.createElement("div");
    el.id = "st-shared"; el.setAttribute("role", "status");
    el.style.cssText = "color:var(--muted);font-size:.9rem;margin-top:4px";
    $("#st-date").before(el);   // v9.0: under the buttons, as before
  }
  el.textContent = text;
}

// Set-up: called by js/app.js after initFavourites (so a shared position has a code for tries)
export function initShared(){
  const before = G.idOf;
  G.idOf = fen => (before && before(fen)) || sharedId(fen);
  open();
}

// v5.11: from Play again in My progress the game board opens straight away, without the start screen
// turning over to it (index.html keeps the page hidden until then: data-direct); v11.3: from a guide too
let direct = false;
const board = () => {
  if (!direct) { toBoard(); return; }
  $("#start").classList.add("gone");
  shown();
};
const shown = () => { const d = document.documentElement.dataset; if (d.direct !== "course") delete d.direct; };   // "course": js/pcourses.js
async function open(){
  try { await openLink(); } finally { shown(); }
}
async function openLink(){
  const params = new URLSearchParams(location.search), id = (params.get("p") || "").trim().toUpperCase();
  if (!params.has("p") && !params.has("fen")) return;
  direct = /^(games|guide)$/.test(params.get("from") || "");
  const rawFen = params.get("fen");
  // v5.8: "Play again" in My progress adds from=games and the game's key, to go back there
  if (params.get("from") === "games") setOrigin("games", params.get("g") || "");
  // v11.1: Play this position on a guide adds from=guide and the guide, and at=now for its second button
  if (params.get("from") === "guide" && isSlug(params.get("g"))) setOrigin("guide", params.get("g") + (params.get("at") === "now" ? "#now" : "#play"));
  ["p", "fen", "from", "g", "at"].forEach(k => params.delete(k));
  try { history.replaceState(null, "", location.pathname + (params.toString() ? "?" + params : "") + location.hash); } catch (e) {}
  if (rawFen !== null && !id) {   // a position shared by its FEN (from v3.18)
    const fen = linkFen(rawFen);
    if (!fen) { note("That shared position isn’t valid. Here’s today’s endgame instead."); return; }
    loadFen(fen);
    if (!G.err) board();
    return;
  }
  if (!/^[DUT]\d{7}$/.test(id)) { note("That shared link isn’t complete. Here’s today’s endgame instead."); return; }

  if (TODAY.saved && id === TODAY.id) {   // today's position: play it as today's
    loadFen(TODAY.fen);
    if (!G.err) board();
    return;
  }
  try {
    const r = await fetch(SB_URL + "/rest/v1/rpc/shared_position", {
      method: "POST", headers: {apikey: SB_KEY, "Content-Type": "application/json"},
      body: JSON.stringify({p_id: id})
    });
    const rows = r.ok ? await r.json() : [];
    const p = Array.isArray(rows) ? rows[0] : null;
    if (!p) { note("That shared position isn’t available. Here’s today’s endgame instead."); return; }
    shared = p;
    loadFen(p.fen);
    if (!G.err) board();
  } catch (e) {
    note("Couldn’t open the shared position. Check you’re online and try the link again.");
  }
}
