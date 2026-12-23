/* playendgames+ – js/gametitle.js
   The position's title in the game screen's top-left corner (v5.12), as the other screens'
   headings: today's position by its date ("Sun 13 Dec 2026"), a favourite or training position
   by its title, a shared one by the title it was shared with, and anything else (set up on the
   board, or a pasted FEN) as "Your position". One line, ending "…" if there isn't room (style.css).
   From v5.13 a plain icon before it shows the kind: a calendar (daily), a target (training) or a pencil
   (your own; a person from v5.15, js/kinds.js); training titles no longer start "Training: " (database, 13 December 2026). */
import { $ } from "./dom.js";
import { G } from "./state.js";
import { TODAY } from "./positions.js";
import { favourites, archive } from "./favourites.js";
import { recNow } from "./training.js";
import { courseGame, fromTile } from "./train-core.js";
import { sharedNow } from "./shared.js";
import { kindOf, kindSvg } from "./kinds.js";
import { courseNameOf } from "./courses.js";   // v6.20

const key = fen => String(fen || "").split(" ").slice(0, 2).join(" ");

// The kind of position (v5.13), by its code's first letter: D daily, T training, anything else
// (U, set up by a player, or not saved yet) your own. Shown as a plain icon before the title, in the
// title's colour, so it reads as part of the heading rather than as a button. The icons are in
// js/kinds.js (from v5.15 a person, not a pencil, for your own)

// The course position being played (v8.9.1), unless it is today's endgame itself
const notToday = () => { const a = courseGame(); return a && a.id !== TODAY.id ? a : null; };
// {title, kind} of the position being played
// v6.20: also where it came from: today (today's position), rec (the Recommended tile), shared (a shared link)
export function gameInfo(){
  const k = key(G.fen0);
  if (!k) return {title: "", kind: "own"};
  // v8.9.1: played from a course: the course's name and the position's own title
  const a = notToday();
  if (a) return {title: a.title || a.id, kind: kindOf(a.id), course: a.course};
  if (TODAY.saved && k === key(TODAY.fen)) return {title: TODAY.name || "Today’s endgame", kind: "daily", today: true};
  // Started from the Recommended tile: the training position, even when a favourite has the same pieces
  const r0 = recNow();
  if (fromTile() && r0 && key(r0.fen) === k && r0.title) return {title: r0.title, kind: "training", rec: true};
  const f = favourites().find(x => key(x.fen) === k) || archive().find(x => x.mine && key(x.fen) === k);   // v8.5: or your own saved position
  if (f && f.title) return {title: f.title, kind: kindOf(f.id)};
  const r = recNow();
  if (r && key(r.fen) === k && r.title) return {title: r.title, kind: "training", rec: true};
  const s = sharedNow();
  if (s && key(s.fen) === k && s.title) return {title: s.title, kind: kindOf(s.id), shared: true};
  if (k === key(TODAY.fen)) return {title: TODAY.name || "Today’s endgame", kind: "daily", today: true};   // the built-in position, offline
  return {title: "Your position", kind: "own"};
}
// v6.20: the game screen's heading says what you're playing; the title goes on the line under it
function heading(i){
  if (i.course) return i.course;   // v8.9.1
  if (i.kind === "daily") return i.today ? "Today’s endgame" : "Daily endgame";
  if (i.kind === "training") return courseNameOf(G.fen0, i.rec) || "Training position";
  return i.shared ? "Shared position" : "My position";
}
export const gameTitle = () => gameInfo().title;

// Called with every redraw of the moves (js/screen.js), so it follows the position being played
// v6.4: a daily title from this year without its year ("Mon 14 Dec 2026" → "Mon 14 Dec"), so it fits a
// phone beside Restart and Home. Only on the game screen: elsewhere titles keep the full date.
function thisYear(t){
  const m = /^([A-Z][a-z]{2} \d{1,2} [A-Z][a-z]{2}) (\d{4})$/.exec(t || "");
  return m && +m[2] === new Date().getFullYear() ? m[1] : t;
}
export function showTitle(){
  const el = $("#gt .ht"), ic = $("#gt .gi"), sub = $("#gt .hs");
  if (!el) return;
  const info = gameInfo(), {title, kind} = info;
  // v6.13: under the board, above the status line, who set up today's position or where it came from
  // (the start screen's line). Only today's position carries these, so other positions show none
  const sb = $("#setby");
  if (sb) {
    const today = TODAY.saved && key(G.fen0) === key(TODAY.fen) && !notToday();
    const by = today ? (TODAY.source || (TODAY.setBy ? "Today’s endgame set up by " + TODAY.setBy : "")) : "";
    if (sb.textContent !== by) sb.textContent = by;
    sb.hidden = true;   // v6.20: on the line under the heading instead
  }
  // v6.20: heading, then the title (a daily: its date, then who set it up or its source)
  const today = TODAY.saved && key(G.fen0) === key(TODAY.fen) && !notToday();
  const by = today ? (TODAY.source || (TODAY.setBy ? "Set up by " + TODAY.setBy : "")) : "";
  const head = heading(info), shown = thisYear(title) + (by ? " · " + by : "");
  if (el.textContent !== head) el.textContent = head;
  if (sub && sub.textContent !== shown) sub.textContent = shown;
  $("#gt").title = head + " – " + title;
  if (ic && ic.dataset.kind !== kind) {
    ic.dataset.kind = kind;
    ic.innerHTML = kindSvg(kind);
  }
}
