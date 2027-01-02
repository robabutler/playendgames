/* playendgames+ – js/origin.js (from v5.8)
   Where the game being played was started from, so the corner button on the game screen and
   on the result screen goes back there instead of always to the start screen:
     - "home"  Today's endgame, a shared link, or the page just opened → the start screen (house)
     - "pick"  a tile in My endgames (the Recommended tile too) or Set up a position → My endgames
     - "games" "Play again" on a game in My progress → back to My progress, with the card for the
               latest game at the position open (from v6.9 on this page: js/rpnav.js showGames)
     - "courses" a board on the Courses page → back to it, at the same course and board (v9.1)
     - "course" ▶ on a course's screen → back to that screen, then to where it was opened from (v9.2)
     - "guide" Play this position on a guide (js/shared.js) → that guide's page, at the button tapped (v11.1)
     - "setup" Play on Set up a position opened from a course → back to it, the pieces still there (v9.1)
   The button keeps its size and place (other screens line up with it); only its icon, label
   and tooltip change. The going back itself is in js/controls.js (goBack).
   One of the app's script files (modules): it only uses js/dom.js and js/state.js. */

import { $ } from "./dom.js";
import { G } from "./state.js";

const svg = d => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const KINDS = {
  home:  {label: "Home", icon: svg('<path d="M3.5 11 12 4l8.5 7"/><path d="M6 9.5V20h4.5v-5.5h3V20H18V9.5"/>')},
  // four little boards: the tiles of My endgames
  pick:  {label: "Back to Courses", icon: svg('<rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5"/>')},
  // the bar chart of the My progress button on the start screen
  games: {label: "Back to My progress", icon: svg('<path d="M4 20h16"/><path d="M7 16v-5"/><path d="M12 16V6"/><path d="M17 16v-8"/>')},
  // v9.1: a course on the Courses page (a list), and Set up a position opened from one (a back arrow)
  courses: {label: "Back to All courses", icon: svg('<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4.5 6h.01M4.5 12h.01M4.5 18h.01"/>')},
  course: {label: "Back to the course", icon: svg('<path d="M15 5l-7 7 7 7"/>')},   // v9.2: ▶ on a course's screen
  guide: {label: "Back to the guide", icon: svg('<path d="M15 5l-7 7 7 7"/>')},   // v11.1
  setup: {label: "Back to Set up a position", icon: svg('<path d="M15 5l-7 7 7 7"/>')}
};

// Set where the game comes from; key is the game in My progress to go back to (for "games"), or the guide's address (for "guide")
export function setOrigin(kind, key){
  if (!KINDS[kind]) kind = "home";
  G.origin = kind;
  G.backKey = kind === "games" || kind === "guide" ? key || "" : null;   // v6.9: the game's key (was a page address, reports.html?g=…)
  const k = KINDS[kind];
  ["#home", "#end-home"].forEach(s => {
    const b = $(s); if (!b) return;
    if (b.dataset.origin === kind) return;
    b.dataset.origin = kind;
    b.innerHTML = k.icon;
    b.setAttribute("aria-label", k.label);
    b.title = k.label;
  });
}
export const origin = () => G.origin || "home";
