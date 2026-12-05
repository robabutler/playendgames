/* playendgames+ – js/shared.js (from v3.17)
   Shared links: the share text links to the position played (playendgames.com/?p=D1234567),
   and opening that link goes straight to the board with that position, to play it yourself.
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
import { TODAY } from "./positions.js";
import { SB_URL, SB_KEY } from "./today.js";

let shared = null;   // the position opened from a link: {id, fen, title, …}
const key = fen => String(fen || "").trim().split(/\s+/).slice(0, 4).join(" ");

// The code of a position opened from a shared link, if this is it
export const sharedId = fen => shared && fen && key(fen) === key(shared.fen) ? shared.id : null;

// The link for the share text: this site (live or UAT) with the position's code, if it has one
export function shareLink(){
  const host = /(^|\.)playendgames\.com$/.test(location.hostname) ? location.host : "playendgames.com";
  const id = G.idOf ? G.idOf(G.fen0) : null;
  return id ? host + "/?p=" + id : host;
}

// A short note on the start screen, when a link doesn't work
function note(text){
  let el = $("#st-shared");
  if (!el) {
    el = document.createElement("div");
    el.id = "st-shared"; el.setAttribute("role", "status");
    el.style.cssText = "color:var(--muted);font-size:.9rem;margin-top:4px";
    $("#st-no").after(el);
  }
  el.textContent = text;
}

// Set-up: called by js/app.js after initFavourites (so a shared position has a code for tries)
export function initShared(){
  const before = G.idOf;
  G.idOf = fen => (before && before(fen)) || sharedId(fen);
  open();
}

async function open(){
  if (PE_TEST) return;   // not inside admin.html
  const params = new URLSearchParams(location.search), id = (params.get("p") || "").trim().toUpperCase();
  if (!params.has("p")) return;
  params.delete("p");
  try { history.replaceState(null, "", location.pathname + (params.toString() ? "?" + params : "") + location.hash); } catch (e) {}
  if (!/^[DU]\d{7}$/.test(id)) { note("That shared link isn’t complete. Here’s today’s endgame instead."); return; }

  if (TODAY.saved && id === TODAY.id) {   // today's position: play it as today's
    loadFen(TODAY.fen);
    if (!G.err) toBoard();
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
    if (!G.err) toBoard();
  } catch (e) {
    note("Couldn’t open the shared position. Check you’re online and try the link again.");
  }
}
