/* playendgames+ – js/gametitle.js
   The position's title in the game screen's top-left corner (v5.12), as the other screens'
   headings: today's position by its date ("Sun 13 Dec 2026"), a favourite or training position
   by its title, a shared one by the title it was shared with, and anything else (set up on the
   board, or a pasted FEN) as "Your position". One line, ending "…" if there isn't room (style.css).
   From v5.13 a plain icon before it shows the kind: a calendar (daily), a target (training) or a pencil
   (your own); training titles no longer start "Training: " (database, 13 December 2026). */
import { $ } from "./dom.js";
import { G } from "./state.js";
import { TODAY } from "./positions.js";
import { favourites } from "./favourites.js";
import { recNow } from "./training.js";
import { fromTile } from "./train-core.js";
import { sharedNow } from "./shared.js";

const key = fen => String(fen || "").split(" ").slice(0, 2).join(" ");

// The kind of position (v5.13), by its code's first letter: D daily, T training, anything else
// (U, set up by a player, or not saved yet) your own. Shown as a plain icon before the title, in the
// title's colour, so it reads as part of the heading rather than as a button
const ICONS = {
  daily: ["Daily", '<rect x="4" y="5" width="16" height="16" rx="2"/><path d="M16 3v4M8 3v4M4 11h16"/><rect x="8" y="14" width="3" height="3" rx=".5"/>'],
  training: ["Training", '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>'],
  own: ["Set up by a player", '<path d="M4 20h4L18.5 9.5a2.8 2.8 0 0 0-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>']
};
const kindOf = id => /^D/.test(id || "") ? "daily" : /^T/.test(id || "") ? "training" : "own";

// {title, kind} of the position being played
export function gameInfo(){
  const k = key(G.fen0);
  if (!k) return {title: "", kind: "own"};
  if (TODAY.saved && k === key(TODAY.fen)) return {title: TODAY.name || "Today’s endgame", kind: "daily"};
  // Started from the Recommended tile: the training position, even when a favourite has the same pieces
  const r0 = recNow();
  if (fromTile() && r0 && key(r0.fen) === k && r0.title) return {title: r0.title, kind: "training"};
  const f = favourites().find(x => key(x.fen) === k);
  if (f && f.title) return {title: f.title, kind: kindOf(f.id)};
  const r = recNow();
  if (r && key(r.fen) === k && r.title) return {title: r.title, kind: "training"};
  const s = sharedNow();
  if (s && key(s.fen) === k && s.title) return {title: s.title, kind: kindOf(s.id)};
  if (k === key(TODAY.fen)) return {title: TODAY.name || "Today’s endgame", kind: "daily"};   // the built-in position, offline
  return {title: "Your position", kind: "own"};
}
export const gameTitle = () => gameInfo().title;

// Called with every redraw of the moves (js/screen.js), so it follows the position being played
export function showTitle(){
  const el = $("#gt .ht"), ic = $("#gt .gi");
  if (!el) return;
  const {title, kind} = gameInfo();
  if (el.textContent !== title) { el.textContent = title; $("#gt").title = title; }
  if (ic && ic.dataset.kind !== kind) {
    const [label, paths] = ICONS[kind];
    ic.dataset.kind = kind;
    ic.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" role="img" aria-label="${label}">${paths}</svg>`;
  }
}
