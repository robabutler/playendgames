/* playendgames+ – js/gametitle.js
   The position's title in the game screen's top-left corner (v5.12), as the other screens'
   headings: today's position by its date ("Sun 13 Dec 2026"), a favourite or training position
   by its title, a shared one by the title it was shared with, and anything else (set up on the
   board, or a pasted FEN) as "Your position". One line, ending "…" if there isn't room (style.css). */
import { $ } from "./dom.js";
import { G } from "./state.js";
import { TODAY } from "./positions.js";
import { favourites } from "./favourites.js";
import { recNow } from "./training.js";
import { sharedNow } from "./shared.js";

const key = fen => String(fen || "").split(" ").slice(0, 2).join(" ");

export function gameTitle(){
  const k = key(G.fen0);
  if (!k) return "";
  if (TODAY.saved && k === key(TODAY.fen)) return TODAY.name || "Today’s endgame";
  const f = favourites().find(x => key(x.fen) === k);
  if (f && f.title) return f.title;
  const r = recNow();
  if (r && key(r.fen) === k && r.title) return r.title;
  const s = sharedNow();
  if (s && key(s.fen) === k && s.title) return s.title;
  if (k === key(TODAY.fen)) return TODAY.name || "Today’s endgame";   // the built-in position, offline
  return "Your position";
}

// Called with every redraw of the moves (js/screen.js), so it follows the position being played
export function showTitle(){
  const el = $("#gt .ht");
  if (!el) return;
  const t = gameTitle();
  if (el.textContent !== t) { el.textContent = t; $("#gt").title = t; }
}
