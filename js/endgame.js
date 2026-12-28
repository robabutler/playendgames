/* playendgames+ – js/endgame.js (from v9.7)
   An endgame in a list, the same on a course's page (js/courses.js), Endgames and My level (js/reports.js) and
   Daily endgames (js/history.js). Styles: style.css .crs-row2, .crs-op, .crs-go, .crs-info.
   - The row: icon, title, number of games and a chevron (⌄ closed, ⌃ open) open and close it; the round ▶ at its
     end plays it straight away (a padlock when it can't be played).
   - Opened: the board with the details beside it (infoHtml()), then your games, the first SHOW_GAMES of them.
   It uses nothing from the app's other files: js/reports.js can be newer than the page it loads into (v8.7). */

export const SHOW_GAMES = 3;   // then "Show all n games" (5 until v9.6)
const esc = t => String(t == null ? "" : t).replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"})[c]);
const LEVELS = {beginner: "Beginner", intermediate: "Intermediate", master: "Master", grandmaster: "Grandmaster"};
const circle = d => `<span class="crs-pl" aria-hidden="true">${d}</span>`;
export const GO = circle('<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z"/></svg>');
export const LOCK = circle('<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>');
export const chevron = open => `<svg class="crs-cv" viewBox="0 0 14 14" aria-hidden="true"><path d="${open ? "M2 9.5l5-5 5 5" : "M2 4.5l5 5 5-5"}"/></svg>`;

/* A row and what's open under it. attr: the row button's own attribute(s), already escaped; icon: HTML; n: games, or 0
   for not played yet ("–"); play: the ▶ button's HTML; under: HTML below the row (the opened block, a message) */
export function rowHtml({attr, icon, title, n, open, play, under = ""}){
  return `<div class="crs-r${open ? " open" : ""}"><div class="crs-row crs-row2"><button type="button" class="crs-op" ${attr} aria-expanded="${!!open}" aria-label="${esc(rowSays(title, n, open))}">`
    + `${icon}<span class="crs-tt">${esc(title)}</span><span class="crs-g">${n || "–"}</span>${chevron(open)}</button>${play}</div>${under}</div>`;
}
export const rowSays = (title, n, open) => title + ", " + (n ? n + (n === 1 ? " game" : " games") : "not played yet") + ": " + (open ? "hide" : "show") + " the board" + (n ? " and your games" : "");

// The category, from the pieces on the board (pawns ignored): the same rule as private.fen_endgame_category
export function category(fen){
  const b = String(fen || "").split(" ")[0].toLowerCase(), has = c => b.includes(c), minor = has("b") || has("n");
  return has("q") ? "Queen" : has("r") ? (minor ? "Mixed" : "Rook") : minor ? "Minor" : "Pawn";
}
const mmss = s => Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
/* The details beside the board. won, n: games won of games played; rec: {best, fast} at the position (all time), or
   undefined while they're being fetched; known: false when signed out (your games aren't known, so no figures).
   fav (v9.8): {id, title, on}: the heart top right, for a position with a code; left out for none, and (v10.4) on one
   you haven't played, unless it's already a favourite. The tap, and
   keeping it in step with the other hearts, are js/favourites.js's */
const HEART = '<svg viewBox="0 0 24 24" width="22" height="22" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20.3s-7.8-4.6-7.8-10.3A4.4 4.4 0 0 1 12 7.4a4.4 4.4 0 0 1 7.8 2.6c0 5.7-7.8 10.3-7.8 10.3z"/></svg>';
export const heartSays = (title, on) => on ? `Remove ${title} from My endgames` : `Add ${title} to My endgames`;
export function infoHtml({level, fen, won, n, rec, known = true, fav}){
  const line = (k, v) => `<span class="ci-l"><span>${k}</span><b>${v}</b></span>`, wait = rec === undefined;
  const best = rec && rec.best > 0 ? Math.round(rec.best) : "–", fast = rec && rec.fast != null ? mmss(rec.fast) : "–";
  const heart = known && fav && (n || fav.on) && /^[DUT]\d{7}$/.test(fav.id || "")
    ? `<button type="button" class="ci-fav${fav.on ? " on" : ""}" data-fav="${esc(fav.id)}" data-fen="${esc(fen)}" data-title="${esc(fav.title)}" data-level="${LEVELS[level] ? level : ""}" aria-label="${esc(heartSays(fav.title, fav.on))}">${HEART}</button><p class="favmsg" role="status" aria-live="polite" hidden></p>` : "";
  return `<div class="crs-info"><div${heart ? ' class="ci-h"' : ""}>${LEVELS[level] ? `<span class="lvl lvl-${level}">${LEVELS[level]}</span>` : ""}<span class="ci-c">${esc(category(fen))}</span>${heart}</div>`
    + (!known ? "" : !n ? `<div class="ci-s"><span class="ci-n">Not played yet</span></div>`
      : `<div class="ci-s">${line("Won", won == null ? "…" : `${won} <i>of ${n}</i>`)}${line("Best +score", wait ? "…" : best)}${line("Fastest win", wait ? "…" : fast)}</div>`)
    + `</div>`;
}
// iPhones show a button being pressed (:active) only when the page listens for touches
document.addEventListener("touchstart", () => {}, {passive: true});
