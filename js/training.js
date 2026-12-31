/* playendgames+ – js/training.js (from v5.5)
   Training positions (T codes), the Recommended tile from spaced repetition, and tips.
   One of the app's script files (modules): what it uses from the others is listed below.

   - Training positions are classic endgame positions to learn in order (Rob's plan, 11 December
     2026). They aren't listed anywhere to find: a player meets them on the Recommended tile, or
     after adding one to their favourites, or from a shared link.
   - The Recommended tile in My endgames (signed in): my_recommended() in the database says which
     training position is due today (the practice schedule and its rules are private). Playing it
     moves its due day on, so when you come back to My endgames the next one is on the tile. When
     nothing is due, there is no tile (from v6.16 the tile stays, finished, with the course line; from
     v6.16 Recommended picks from the player's course, js/courses.js). Signed out, the tile is always the Ladder mate (LADDER), the
     first training position.
   - Every game is against Stockfish at full strength (v9.0); strength() is what games are kept as.
   - A try played straight from the tile is saved with p_from_rec (to see whether the tile is used).
   - Tips (any position, D, U or T): fetched when a game starts with position_tip(), signed in or
     not. When there is one, a "Tip" button sits under the board until the first move; the tip stays
     hidden until it's tapped. */

import { returnFocus } from "./focus.js";
import { dragToClose, slideIn, slideOut } from "./panel.js";   // v10.10, v10.12
import { $ } from "./dom.js";
import { G } from "./state.js";
import { SB_URL, SB_KEY } from "./today.js";
import { rest, session, signedIn } from "./account.js";
import { dayKey } from "./storage.js";
import { tipShow, tipMore } from "./tipfmt.js";   // v8.8
import { LADDER, key, known, updateTip, markTipOpened } from "./train-core.js";

export { LADDER, isTrainingId, isTraining, strength, playingFromTile, playingAs, fromTile, updateTip } from "./train-core.js";

/* ---------- the Recommended tile ---------- */
let rec = null, recLoaded = false, asking = null;
export const recNow = () => rec;
let recCount = null;   // v7.3: {played, due_left} today
/* v7.3: which of today's recommended positions the tile shows, e.g. "1 of 3 today": the next one
   after those played today, out of those played plus those still due, up to the daily cap of 3 */
export function recCountText(){
  if (!signedIn() || !rec || !recCount) return "";
  const played = recCount.played | 0, n = Math.min(played + 1, 3);
  const total = Math.max(n, Math.min(3, played + (recCount.due_left | 0)));
  return n + " of " + total + " today";
}
// v9.3: how many of today's recommended games are played, out of how many, for the result screen; null if not known
export function recToday(){
  if (!recCount) return null;
  const played = recCount.played | 0;
  return {played, total: Math.max(rec ? played + 1 : played, Math.min(3, played + (recCount.due_left | 0)))};
}
export const recDone = () => signedIn() && recLoaded && !rec;   // v6.16: nothing more today (the tile stays, finished)   // the training position due (v5.12: its title on the game screen, js/gametitle.js)
// What the tile shows: {id, fen, title, level, stage, line}, or null for no tile
export function recommendedTile(stageOf){
  if (!signedIn()) return Object.assign({line: "A good place to start"}, LADDER);
  if (!rec) return recLoaded ? null : Object.assign({line: "A good place to start"}, LADDER);   // until the first answer
  const r = rec, days = Math.round((new Date(dayKey(new Date()) + "T12:00:00") - new Date(r.due_on + "T12:00:00")) / 864e5);
  return {id: r.id, fen: r.fen, title: r.title, level: r.difficulty, made: null, theme: r.theme,
          stage: stageOf ? stageOf({tries: r.tries, wins: r.wins, wins_in_row: r.wins_in_row}) : undefined,
          line: r.is_new ? "New: " + (r.theme || "training") : days > 0 ? "Due " + days + (days === 1 ? " day" : " days") + " ago"
                : typeof r.best === "number" ? "Due today · best +score " + Math.round(r.best) : "Due today"};
}
// Ask the database which training position is due (after each game and when My endgames opens)
export function refreshRecommended(then){
  if (!signedIn()) { rec = null; recLoaded = true; if (then) then(); return Promise.resolve(); }
  if (asking) return asking.then(() => { if (then) then(); });
  const day = dayKey(new Date());
  // v7.3: "1 of 3 today" – played today and still due today (my_recommended_count; none on an older database)
  const counting = rest("rpc/my_recommended_count", {method: "POST", body: {p_day: day}})
    .then(rows => { recCount = Array.isArray(rows) && rows[0] ? rows[0] : null; })
    .catch(() => { recCount = null; });
  asking = Promise.all([counting, rest("rpc/my_recommended", {method: "POST", body: {p_day: day}})]).then(([, rows]) => rows)
    .then(rows => {
      rec = Array.isArray(rows) && rows[0] ? rows[0] : null;
      if (rec) known.set(key(rec.fen), rec.id);
      recLoaded = true;
    })
    .catch(() => {})   // offline or an older database: keep what we had
    .then(() => { asking = null; if (then) then(); });
  return asking;
}
/* ---------- tips ---------- */
export async function fetchTip(){
  G.tip = null; updateTip();
  if (!G.fen0 || typeof fetch === "undefined") return;
  const fen = G.fen0, ver = G.ver, id = G.idOf ? G.idOf(fen) : null;
  try {
    const headers = {apikey: SB_KEY, "Content-Type": "application/json"};
    if (signedIn()) { const s = await session(); if (s) headers.Authorization = "Bearer " + s.access_token; }
    const r = await fetch(SB_URL + "/rest/v1/rpc/position_tip", {method: "POST", headers,
      body: JSON.stringify(id ? {p_id: id} : {p_fen: fen})});
    if (!r.ok) return;
    const t = await r.json();
    if (G.fen0 !== fen || G.ver < ver) return;   // another game started meanwhile
    G.tip = typeof t === "string" && t.trim() ? t.trim() : null;
    updateTip();
  } catch (e) {}
}
// Set-up (called by js/app.js once every file has loaded)
export function initTraining(){
  // Training positions met here have codes too (tries are saved against them)
  // v5.7: a game started from the Recommended tile is saved against the tile's training position,
  // even when the same pieces are also a daily or your own position in your favourites (the Ladder
  // mate is D1234567 too): before, those tries went to that code, so the schedule never moved on
  const before = G.idOf;
  G.idOf = fen => {
    const k = key(fen === undefined ? G.fen0 : fen);
    if (G.fromRec && G.fromRec === k && known.has(k)) return known.get(k);
    return (before && before(fen)) || known.get(k) || null;
  };
  const b = $("#tip-b"), card = $("#tipcard");
  if (b && card) {
    updateTip();   // v8.8: the button's and card's word and icon (Tip or Study) are drawn there
    // v5.10: the tip opens in a card near the bottom of the screen
    const box = card.querySelector(".tc-in"), close = () => { if (card.hidden) return; card.hidden = true; slideOut(card, box); returnFocus(b); };
    b.addEventListener("click", () => { if (b.disabled) return; markTipOpened(); tipShow($("#tip-t"), 0); card.hidden = false; slideIn(card, box); toTop(); card.focus({preventScroll: true}); requestAnimationFrame(toTop); });   // v6.2: 5 off the +score today
    // v8.7: always at the start of the tip. Once the card shows: a hidden element can't be scrolled, and the
    // browser puts back where it was; again on the next frame, once the boards are laid out
    const toTop = () => { $("#tip-t").scrollTop = 0; moreBelow(); };
    // v6.4: "More below" and the fade while there is more of the tip under the card's edge
    const moreBelow = () => { const t = $("#tip-t"), more = t.scrollHeight - t.clientHeight - t.scrollTop > 4; t.classList.toggle("more", more); $("#tip-more").hidden = !more; };
    $("#tip-t").addEventListener("scroll", moreBelow, {passive: true});
    addEventListener("resize", () => { if (!card.hidden) moreBelow(); });
    card.tabIndex = -1;
    // v8.8: Show more opens the next section and the card stays
    card.addEventListener("click", e => { const m = e.target.closest(".tf-more"); if (m) { tipMore(m); moreBelow(); return; } if (e.target === card) close(); });   // v10.10: the dark area only; a tap on the card itself does nothing
    $("#tip-x").addEventListener("click", close);
    dragToClose(card, box, close);
    addEventListener("popstate", close);
    document.addEventListener("keydown", e => { if (e.key === "Escape" && !card.hidden) { e.stopPropagation(); close(); } }, true);
  }
  const onLoad = G.onLoad;
  G.onLoad = () => { if (onLoad) onLoad(); fetchTip(); };
  fetchTip();
  refreshRecommended();
}
