/* playendgames+ – js/favourites.js
   Favourites (from v3.6): the heart on the game screen's top row (and the result screen's,
   from v3.7), and the favourites in My endgames (called Choose endgame before v3.8).
   One of the app's script files (modules): what it uses from the others is listed below.

   How it works
   - The heart shows for today's position (when it came from the database), your favourites,
     and positions you set up yourself. It is hidden for the built-in fallback position.
   - Favouriting a position you set up calls favourite_position in the database: if anyone has
     already favourited the same position it reuses its U code (e.g. U4829173), otherwise it
     makes one credited to you. Positions match on pieces, side to move, castling and en
     passant; the move counters are ignored. A set-up position never reuses a daily (D) code,
     so favouriting can't reveal an upcoming daily position.
   - Tap it to add the position to your favourites (filled heart); tap again to take it off.
     Signed out, it opens Settings so you can sign in. The message under it (from v3.8):
     "A favourite, enjoy!" after a win, "One to master, enjoy!" otherwise, and
     "Removed from favourites" when taken off.
   - From v3.8 each favourite knows whether you set it up (is_mine in the database). Your own
     show "Set up by you" in My endgames, with a pencil to change the title (renameFavourite).
   - Favourites are kept in the database (table favourites) and, for a quick start, in this
     browser as "pe-favs". Free players can have up to app_settings.free_favourites_limit
     (10 to begin with); the database checks this, so the page only passes on its message.
     Pro players have no limit.
   - A favourited position stays yours to play after its day has passed (the database lets
     you see the positions you've favourited). Tries at a favourite that isn't today's
     position aren't saved to the account.
   - From v6.5 a favourite that's taken off is kept (favourites.removed_at) rather than deleted:
     archive() lists them, with the dates they were added and removed, for Show archive in My
     endgames (Pro and admin). Favouriting one again brings the same row back (set_favourite in
     the database), keeping its added date; it counts towards the Free limit again.
   - From v8.5 a position can be saved without being a favourite (Save on Set up a position:
     savePosition(), save_position in the database). It gets its code and a row that was never a
     current favourite: removed_at the same moment as created_at, which is how "saved" is told from
     "removed". Saved positions are in the archive and don't count towards the Free limit. */

import { $ } from "./dom.js";
import { TODAY } from "./positions.js";
import { G } from "./state.js";
import { rest, signedIn } from "./account.js";
import { heartSays } from "./endgame.js";   // v9.8
import { sharedNow } from "./shared.js";
import { returnFocus } from "./focus.js";

const STORE = "pe-favs", ARCH = "pe-favs-arch";
let favs = readLocal();   // [{id, fen, title, mine, level, made, stage, best}], newest first (mine: you set it up;
                          // level: positions.difficulty, null until rated; made: positions.created_at;
                          // stage: 0 New … 4 Mastered, see stageOf, undefined if not known;
                          // best: your best +score there on any day or strength, null if never played (v4.21);
                          // tries, wins: games played and won there (v5.15))
let arch = readLocal(ARCH);   // removed favourites and saved positions, newest first: [{id, fen, title, mine, level, made, added, removed, saved}] (v6.5; saved v8.5)
let busy = false;

/* v10.4: only a position you've played can be made a favourite: any saved game there, won, drawn or lost, or left after a
   move. played: the codes you've played, from my_progress() (kept in this browser as "pe-played"; null until known, and
   then the hearts work as before). here: played since the page loaded, before the account has it (js/cloud.js saveTry). */
const PLAYED = "pe-played";
let played = null; const here = new Set();
try { const a = JSON.parse(localStorage.getItem(PLAYED) || "null"); if (Array.isArray(a)) played = new Set(a); } catch (e) {}
export const hasPlayed = (id, fen) => !played || played.has(id) || here.has(key(fen));
export const PLAY_FIRST = "Finish a game here first, then you can add it.";
function markPlayed(){ if (G.fen0) here.add(key(G.fen0)); updateHeart(); }

function readLocal(k){
  try { const a = JSON.parse(localStorage.getItem(k || STORE) || "[]"); return Array.isArray(a) ? a : []; } catch (e) { return []; }
}
function writeLocal(){ try { localStorage.setItem(STORE, JSON.stringify(favs)); localStorage.setItem(ARCH, JSON.stringify(arch)); } catch (e) {} }

// The favourites to show (none when signed out)
export const favourites = () => signedIn() ? favs : [];
// Removed favourites (v6.5), newest removed first (none when signed out)
export const archive = () => signedIn() ? arch : [];

// The position without its move counters, as the database matches positions
const key = fen => String(fen || "").trim().split(/\s+/).slice(0, 4).join(" ");

// The database code of a position (by default the one being played), or null if it has
// none (yet): one of your favourites, or today's position
export function idOf(fen){
  fen = fen === undefined ? G.fen0 : fen;
  if (!fen) return null;
  const k = key(fen);
  if (G.playAs && G.playAs.k === k) return G.playAs.id;   // v8.9.1: played from a course: the course's own copy
  const f = favourites().find(x => key(x.fen) === k) || archive().find(x => x.mine && key(x.fen) === k);   // v8.5: or your own saved position
  if (f) return f.id;
  if (TODAY.saved && k === key(TODAY.fen)) return TODAY.id;
  return null;
}
export const currentId = () => idOf();
// Can the position being played be favourited?
function canFavourite(){
  if (!G.fen0) return false;
  if (currentId()) return true;
  const k = key(G.fen0);
  return k !== key(TODAY.fen);                            // not the built-in fallback position
}
const isFav = id => favourites().some(x => x.id === id);

/* v9.8: the hearts beside the boards on a course's page, Endgames, Daily endgames and My level (js/endgame.js draws
   them), filled or not as the list changes; "pe-favs" tells a game's review (js/reports.js) */
function paintHearts(){
  document.querySelectorAll("button.ci-fav").forEach(b => {
    const on = isFavourite(b.dataset.fav);
    b.classList.toggle("on", on); b.setAttribute("aria-label", heartSays(b.dataset.title, on));
  });
  document.dispatchEvent(new Event("pe-favs"));
}
let tapped = false, sayT = null;
async function tapHeart(b){
  if (tapped) return;
  tapped = true;
  const {fav: id, fen, title, level} = b.dataset, on = !isFavourite(id);
  let say = on ? "Added to My endgames" : "Removed from favourites";
  try { await setFavourite({id, fen, title, level: level || null}, on); }
  catch (e) { say = /favourites_limit/.test(e.message) ? e.details || "You’ve reached the most favourites for a Free account." : "Couldn’t update favourites. Check you’re online and try again."; }
  tapped = false;
  // the row may have been drawn again meanwhile
  const now = b.isConnected ? b : [...document.querySelectorAll("button.ci-fav")].find(x => x.dataset.fav === id && x.offsetParent), m = now && now.nextElementSibling;
  if (!m) return;
  document.querySelectorAll(".ci-h .favmsg").forEach(x => { x.hidden = true; });
  m.textContent = say; m.hidden = false;
  clearTimeout(sayT); sayT = setTimeout(() => { m.hidden = true; }, 3500);
}

// Show, hide and fill the heart for the position being played
export function updateHeart(){
  paintHearts();
  const b = $("#fav"); if (!b) return;
  const id = currentId();
  b.hidden = !canFavourite();
  const on = !!id && isFav(id);
  const off = !on && signedIn() && !hasPlayed(id, G.fen0), says = on ? "Remove from favourites" : "Add to favourites";   // v10.4: greyed out in a first game
  b.classList.toggle("on", on); b.classList.toggle("off", off);
  b.setAttribute("aria-pressed", on ? "true" : "false");
  b.setAttribute("aria-disabled", String(off));
  b.setAttribute("aria-label", off ? says + ", once you’ve finished a game here" : says);
  b.title = says;
}

/* Progress at a position (v4.6; rules from v6.17, Rob 18 December 2026), from your tries:
   0 New – not played · 1 Started – played once · 2 Learning – played more than once
   3 Winning – played 3 times or more and won at least once · 4 Mastered – played at least MASTERED_GAMES
   times and won MASTERED_RUN tries in a row (v7.0: 4 games), and stays Mastered after that (the database reports a mastered position with at least 3 wins in a row,
   position_progress.mastered_on) */
export const MASTERED_RUN = 3, MASTERED_GAMES = 4;
export const STAGES = ["New", "Started", "Learning", "Winning", "Mastered"];
export function stageOf(p){
  if (!p || !p.tries) return 0;
  if (p.wins_in_row >= MASTERED_RUN && p.tries >= MASTERED_GAMES) return 4;
  if (p.tries >= 3 && p.wins > 0) return 3;
  return p.tries > 1 ? 2 : 1;
}

// Get the list from the database (and keep a copy in this browser)
export async function refreshFavourites(){
  if (!signedIn()) { favs = []; arch = []; played = null; here.clear(); try { localStorage.removeItem(PLAYED); } catch (e) {} writeLocal(); updateHeart(); return; }
  try {
    const ask = (cols, rm) => rest("favourites?select=position_id,created_at" + (rm ? ",removed_at" : "") + ",positions(" + cols + ")&order=created_at.desc");
    let rows;
    try { rows = await ask("id,fen,title,is_mine,difficulty,created_at,endgame_category", true); }   // removed_at from v6.5 (the archive); endgame_category from v6.6 (the filters)
    catch (e) {
      if (e.status !== 400) throw e;
      try { rows = await ask("id,fen,title,is_mine,difficulty,created_at"); }   // difficulty and created_at for the tiles' level badges (v4.5)
      catch (e1) {
        if (e1.status !== 400) throw e1;
        try { rows = await ask("id,fen,title,is_mine"); }
        catch (e2) { if (e2.status !== 400) throw e2; rows = await ask("id,fen,title"); }   // database without is_mine yet
      }
    }
    rows = (rows || []).filter(r => r.positions);
    arch = rows.filter(r => r.removed_at).map(r => ({id: r.positions.id, fen: r.positions.fen,
      title: r.positions.title || "Favourite", mine: !!r.positions.is_mine, level: r.positions.difficulty || null,
      made: r.positions.created_at || null, added: r.created_at || null, removed: r.removed_at, cat: r.positions.endgame_category || null,
      saved: !!r.created_at && r.created_at === r.removed_at}))   // v8.5: saved, never a favourite
      .sort((a, b) => String(b.removed).localeCompare(String(a.removed)));
    rows = rows.filter(r => !r.removed_at);
    // Your progress at each position (v4.6): tries, wins and wins in a row, from my_progress().
    // If the database doesn't have it yet, the tiles just show no ring.
    let prog = null;
    try { prog = {}; ((await rest("rpc/my_progress", {method: "POST", body: {}})) || []).forEach(x => prog[x.position_id] = x); }
    catch (e) { prog = null; }
    if (prog) { played = new Set(Object.keys(prog).filter(id => prog[id].tries > 0)); try { localStorage.setItem(PLAYED, JSON.stringify([...played])); } catch (e) {} }
    // Your best +score at each position (v4.21), for the Recommended tile in My endgames
    const best = {};
    try {
      ((await rest("results?select=position_id,best_score")) || []).forEach(x => {
        if (typeof x.best_score === "number" && !(best[x.position_id] >= x.best_score)) best[x.position_id] = x.best_score;
      });
    } catch (e) {}
    favs = rows.map(r => ({id: r.positions.id, fen: r.positions.fen,
      title: r.positions.title || "Favourite", mine: !!r.positions.is_mine,
      level: r.positions.difficulty || null, made: r.positions.created_at || null, added: r.created_at || null, cat: r.positions.endgame_category || null,
      stage: prog ? stageOf(prog[r.positions.id]) : undefined,
      // games played and won there (v5.15, the tile's "Played 3 · won 67%"); undefined if not known
      tries: prog ? (prog[r.positions.id] || {}).tries || 0 : undefined, wins: prog ? (prog[r.positions.id] || {}).wins || 0 : undefined,
      best: r.positions.id in best ? best[r.positions.id] : null}));
    writeLocal();
  } catch (e) {}   // offline: keep the copy in this browser
  updateHeart();
}

// Has this game just been won? (You always play White, so: Black is checkmated)
const won = () => !!(G.chess && G.chess.in_checkmate() && G.chess.turn() === "b");

// Change the title of a position you set up (My endgames' pencil). A blank title is made
// from the pieces by the database. Resolves with the saved title.
export async function renameFavourite(id, title, tip){
  const body = {title: title.trim() || null};
  if (tip !== undefined) body.tip = String(tip).trim().slice(0, 2000) || null;   // v5.5: a tip for your own position (up to 2000 from v8.9, as on admin.html)
  const rows = await rest("positions?id=eq." + encodeURIComponent(id) + "&select=id,title",
                          {method: "PATCH", body, prefer: "return=representation"});
  const p = Array.isArray(rows) ? rows[0] : rows;
  if (!p) { const e = new Error("not_yours"); e.status = 403; throw e; }   // no row changed: not your position
  const named = x => x.id === id ? Object.assign({}, x, {title: p.title || "Favourite"}) : x;
  favs = favs.map(named); arch = arch.map(named);   // v8.5: the archive too
  writeLocal();
  return p.title;
}

// A short message just under the top row, for a few seconds
let msgTimer = null;
function note(text){
  const m = $("#favmsg"); if (!m) return;
  m.textContent = text; m.hidden = false;
  clearTimeout(msgTimer); msgTimer = setTimeout(() => { m.hidden = true; }, 3500);
}

async function toggle(){
  if (!signedIn()) { $("#acct").click(); return; }   // opens the Account menu, with the sign-in box
  if (busy || !canFavourite()) return;
  const id = currentId(), was = !!id && isFav(id), fen = G.fen0;
  if (!was && !hasPlayed(id, fen)) { note(PLAY_FIRST); return; }   // v10.4
  busy = true;
  if (!was && (id ? isOwn(id) : !sharedNow())) await dailyNote();   // no code yet: a position you've just set up
  // Show the change straight away; put it back if the database says no
  const before = favs.slice(), archBefore = arch.slice();
  const b = $("#fav");
  if (was) { const o = favs.find(x => x.id === id); favs = favs.filter(x => x.id !== id); if (o) arch = [Object.assign({}, o, {removed: new Date().toISOString()})].concat(arch.filter(x => x.id !== id)); }
  else if (id && arch.some(x => x.id === id)) { favs = [arch.find(x => x.id === id)].concat(favs); arch = arch.filter(x => x.id !== id); }   // v8.5: your own saved position
  else if (id) favs = [{id, fen, title: id === TODAY.id ? TODAY.name : "Favourite", mine: false,
                        level: id === TODAY.id ? TODAY.difficulty : undefined}].concat(favs);
  else { b.classList.add("on"); b.setAttribute("aria-pressed", "true"); }   // set-up position: no code until the database replies
  if (id) updateHeart();
  try {
    if (was || id) { await setOn(id, !was); if (!was) refreshFavourites(); }   // fetches its level
    else {
      // A position set up by the player: the database finds or makes its U code
      const rows = await rest("rpc/favourite_position", {method: "POST", body: {p_fen: fen}});
      const p = Array.isArray(rows) ? rows[0] : rows;
      if (p && p.id) favs = [{id: p.id, fen: p.fen, title: p.title || "Favourite", mine: false}].concat(favs.filter(x => x.id !== p.id));
      updateHeart();
      refreshFavourites();   // fetches is_mine (a new position is credited to you)
    }
    writeLocal();
    note(was ? "Removed from favourites" : won() ? "A favourite, enjoy!" : "One to master, enjoy!");
  } catch (e) {
    favs = before; arch = archBefore; updateHeart();
    if (/favourites_limit/.test(e.message)) note(e.details || "You’ve reached the most favourites for a Free account.");
    else if (/invalid_fen/.test(e.message)) note(e.details || "That position can’t be saved.");
    else if (e.status === 409) { refreshFavourites(); }   // already a favourite on another device
    else note("Couldn’t update favourites. Check you’re online and try again.");
  } finally {
    busy = false;
  }
}

/* Add, bring back or take off a favourite by its code (v6.5: set_favourite keeps a removed one in the
   archive). Before the database has set_favourite (404), as before: add a row or delete it. */
async function setOn(id, on){
  try { await rest("rpc/set_favourite", {method: "POST", body: {p_id: id, p_on: on}}); }
  catch (e) {
    if (e.status !== 404) throw e;
    if (!on) await rest("favourites?position_id=eq." + encodeURIComponent(id), {method: "DELETE"});
    else try { await rest("favourites", {method: "POST", body: {position_id: id}}); } catch (e2) { if (e2.status !== 409) throw e2; }
  }
}

/* Save a position set up in Set up a position without making it a favourite (v8.5): the database finds
   or makes its code. Resolves with {id, fen, title, mine}; mine is false when it's already a daily
   position or another player's (nothing is kept then). An error with status 404: the database doesn't
   have save_position yet. */
export async function savePosition(fen){
  if (!signedIn()) { const e = new Error("signed_out"); e.status = 401; throw e; }
  const rows = await rest("rpc/save_position", {method: "POST", body: {p_fen: fen}});
  const p = Array.isArray(rows) ? rows[0] : rows;
  if (!p || !p.id) throw new Error("no_position");
  if (!p.mine) return p;
  await refreshFavourites();
  if (!savedOf(p.fen)) {   // not in the list yet
    const now = new Date().toISOString();
    arch = [{id: p.id, fen: p.fen, title: p.title || "Favourite", mine: true, level: null, made: now, added: now, removed: now, saved: true}].concat(arch);
    writeLocal();
  }
  return p;
}
// A position kept on your account with these pieces, a favourite or in the archive (v8.5), or null
export const savedOf = fen => favouriteOf(fen) || archive().find(x => key(x.fen) === key(fen)) || null;
// Your current favourite with these pieces, or null (positions match without the move counters)
export const favouriteOf = fen => favourites().find(x => key(x.fen) === key(fen)) || null;

// Make a known position a favourite or not (v4.27, the heart on a favourite's card in My
// endgames). Shown straight away; put back if the database says no (the error is passed on).
export async function setFavourite(o, on){
  if (!signedIn()) { const e = new Error("signed_out"); e.status = 401; throw e; }
  if (on === isFav(o.id)) return;
  if (on && isOwn(o.id)) await dailyNote();
  const before = favs.slice(), archBefore = arch.slice();
  const was = favs.find(x => x.id === o.id);
  favs = on ? [Object.assign({title: "Favourite", mine: false}, o)].concat(favs) : favs.filter(x => x.id !== o.id);
  arch = on ? arch.filter(x => x.id !== o.id) : [Object.assign({}, was || o, {removed: new Date().toISOString()})].concat(arch.filter(x => x.id !== o.id));
  writeLocal(); updateHeart();
  try {
    await setOn(o.id, on);
    if (on) refreshFavourites();   // fetches its level
  } catch (e) {
    favs = before; arch = archBefore; writeLocal(); updateHeart();
    throw e;
  }
}
export const isFavourite = id => isFav(id);

/* The first time you make a position you set up a favourite, a one-off note that it may become a daily endgame (v6.5, on
   Set up a position's heart; v10.4: here, as you play it first). Resolves once it's been read. */
const NOTE_SEEN = "pe-ed-daily-note";
const isOwn = id => /^U/.test(id) && arch.some(x => x.id === id && x.mine && x.saved);   // saved, never a favourite: not for Undo
function dailyNote(){
  const box = $("#ed-note"), ok = $("#ed-note-ok"); let seen = "";
  try { seen = localStorage.getItem(NOTE_SEEN) || ""; if (!seen) localStorage.setItem(NOTE_SEEN, "1"); } catch (e) {}
  if (seen || !box) return Promise.resolve();
  const from = document.activeElement;
  box.hidden = false; ok.focus();
  return new Promise(done => {
    const shut = () => { box.hidden = true; box.onclick = null; document.removeEventListener("keydown", key1, true); returnFocus(from); done(); };
    const key1 = e => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); shut(); } else if (e.key === "Tab") { e.preventDefault(); ok.focus(); } };
    document.addEventListener("keydown", key1, true);
    box.onclick = e => { if (e.target === box || e.target.closest("#ed-note-ok")) shut(); };
  });
}

// Set-up: called by js/app.js once every file has loaded (the files load each other in a
// circle, so nothing here may use G while they are still loading)
export function initFavourites(){
  $("#fav").addEventListener("click", toggle);
  document.addEventListener("click", e => { const b = e.target.closest("button.ci-fav"); if (b) tapHeart(b); });   // v9.8
  G.onLoad = updateHeart;   // js/state.js calls this whenever a position is loaded
  G.onTry = markPlayed;     // a game here has been finished or left after a move (js/cloud.js, v10.4)
  G.idOf = idOf;            // tries are counted per position (js/storage.js, from v3.14)
  updateHeart();
  refreshFavourites();
}
