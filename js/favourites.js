/* playendgames+ – js/favourites.js
   Favourites (from v3.6): the heart on the game screen's top row, and the favourites at the
   top of Choose endgame.
   One of the app's script files (modules): what it uses from the others is listed below.

   How it works
   - The heart shows for today's position (when it came from the database), your favourites,
     and positions you set up yourself. It is hidden for the example boards in Choose endgame
     (they are already there) and for the built-in fallback position.
   - Favouriting a position you set up calls favourite_position in the database: if anyone has
     already favourited the same position it reuses its U code (e.g. U4829173), otherwise it
     makes one credited to you. Positions match on pieces, side to move, castling and en
     passant; the move counters are ignored. A set-up position never reuses a daily (D) code,
     so favouriting can't reveal an upcoming daily position.
   - Tap it to add the position to your favourites (filled heart); tap again to take it off.
     Signed out, it opens Settings so you can sign in.
   - Favourites are kept in the database (table favourites) and, for a quick start, in this
     browser as "pe-favs". Free players can have up to app_settings.free_favourites_limit
     (10 to begin with); the database checks this, so the page only passes on its message.
     Pro players have no limit.
   - A favourited position stays yours to play after its day has passed (the database lets
     you see the positions you've favourited). Tries at a favourite that isn't today's
     position aren't saved to the account. */

import { $ } from "./dom.js";
import { EXAMPLES, TODAY } from "./positions.js";
import { G } from "./state.js";
import { rest, signedIn } from "./account.js";

const STORE = "pe-favs";
let favs = readLocal();   // [{id, fen, title}], newest first
let busy = false;

function readLocal(){
  try { const a = JSON.parse(localStorage.getItem(STORE) || "[]"); return Array.isArray(a) ? a : []; } catch (e) { return []; }
}
function writeLocal(){ try { localStorage.setItem(STORE, JSON.stringify(favs)); } catch (e) {} }

// The favourites to show (none when signed out)
export const favourites = () => signedIn() ? favs : [];

// The position without its move counters, as the database matches positions
const key = fen => String(fen || "").trim().split(/\s+/).slice(0, 4).join(" ");

// The database code of the position being played, or null if it has none (yet)
export function currentId(){
  if (!G.fen0) return null;
  const k = key(G.fen0);
  const f = favourites().find(x => key(x.fen) === k);
  if (f) return f.id;
  if (TODAY.saved && k === key(TODAY.fen)) return TODAY.id;
  return null;
}
// Can the position being played be favourited?
function canFavourite(){
  if (!G.fen0) return false;
  if (currentId()) return true;
  const k = key(G.fen0);
  if (k === key(TODAY.fen)) return false;                 // the built-in fallback position
  return !EXAMPLES.some(e => key(e.fen) === k);           // example boards are in Choose endgame already
}
const isFav = id => favourites().some(x => x.id === id);

// Show, hide and fill the heart for the position being played
export function updateHeart(){
  const b = $("#fav"); if (!b) return;
  const id = currentId();
  b.hidden = !canFavourite();
  const on = !!id && isFav(id);
  b.classList.toggle("on", on);
  b.setAttribute("aria-pressed", on ? "true" : "false");
  b.setAttribute("aria-label", on ? "Remove from favourites" : "Add to favourites");
  b.title = on ? "Remove from favourites" : "Add to favourites";
}

// Get the list from the database (and keep a copy in this browser)
export async function refreshFavourites(){
  if (!signedIn()) { favs = []; writeLocal(); updateHeart(); return; }
  try {
    const rows = await rest("favourites?select=position_id,created_at,positions(id,fen,title)&order=created_at.desc");
    favs = (rows || []).filter(r => r.positions).map(r => ({id: r.positions.id, fen: r.positions.fen, title: r.positions.title || "Favourite"}));
    writeLocal();
  } catch (e) {}   // offline: keep the copy in this browser
  updateHeart();
}

// A short message just under the top row, for a few seconds
let msgTimer = null;
function note(text){
  const m = $("#favmsg"); if (!m) return;
  m.textContent = text; m.hidden = false;
  clearTimeout(msgTimer); msgTimer = setTimeout(() => { m.hidden = true; }, 3500);
}

async function toggle(){
  if (!signedIn()) { $("#acct").click(); return; }   // opens Settings with the sign-in box
  if (busy || !canFavourite()) return;
  busy = true;
  const id = currentId(), was = !!id && isFav(id), fen = G.fen0;
  // Show the change straight away; put it back if the database says no
  const before = favs.slice();
  const b = $("#fav");
  if (was) favs = favs.filter(x => x.id !== id);
  else if (id) favs = [{id, fen, title: id === TODAY.id ? TODAY.name : "Favourite"}].concat(favs);
  else { b.classList.add("on"); b.setAttribute("aria-pressed", "true"); }   // set-up position: no code until the database replies
  if (id) updateHeart();
  try {
    if (was) await rest("favourites?position_id=eq." + encodeURIComponent(id), {method: "DELETE"});
    else if (id) await rest("favourites", {method: "POST", body: {position_id: id}});
    else {
      // A position set up by the player: the database finds or makes its U code
      const rows = await rest("rpc/favourite_position", {method: "POST", body: {p_fen: fen}});
      const p = Array.isArray(rows) ? rows[0] : rows;
      if (p && p.id) favs = [{id: p.id, fen: p.fen, title: p.title || "Favourite"}].concat(favs.filter(x => x.id !== p.id));
      updateHeart();
    }
    writeLocal();
    note(was ? "Removed from favourites" : "Added – find it in Choose endgame");
  } catch (e) {
    favs = before; updateHeart();
    if (/favourites_limit/.test(e.message)) note(e.details || "You’ve reached the most favourites for a Free account.");
    else if (/invalid_fen/.test(e.message)) note(e.details || "That position can’t be saved.");
    else if (e.status === 409) { refreshFavourites(); }   // already a favourite on another device
    else note("Couldn’t update favourites. Check you’re online and try again.");
  } finally {
    busy = false;
  }
}

// Set-up: called by js/app.js once every file has loaded (the files load each other in a
// circle, so nothing here may use G while they are still loading)
export function initFavourites(){
  $("#fav").addEventListener("click", toggle);
  G.onLoad = updateHeart;   // js/state.js calls this whenever a position is loaded
  updateHeart();
  refreshFavourites();
}
