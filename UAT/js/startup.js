/* playendgames+ – js/startup.js
   Start-up: the start screen and the first position.
   One of the app's script files (modules): what it uses from the others is listed below. */

import { $ } from "./dom.js";
import { POSITION_NAME, TODAY } from "./positions.js";
import { flip, G, loadFen, over } from "./state.js";
import { click, play } from "./moves.js";
import { dayKey, recordAttempt } from "./storage.js";
import { openHowto, openPick, openSettings, startMeta } from "./controls.js";

/* =====================================================================
   11. START-UP
   ===================================================================== */
// Start screen: streak message, date and day number
(function startScreen(){
  const now = new Date(), t = dayKey(now), y = dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
  $("#st-date").textContent = POSITION_NAME;   // The position's description instead of the date
  $("#st-about").textContent = "About v" + APP_VERSION;   // version on the front page, e.g. "About v2.5" or "About v2.5 (UAT)"
  startMeta();
  const close = () => flip(() => $("#start").classList.add("gone"));
  // Account button: opens Settings (accounts themselves are still to come)
  $("#acct").addEventListener("click", openSettings);
  // Today’s endgame: always starts today's position fresh, even after a finished game
  // or a different position from Choose endgame. A game left part-way counts as a try.
  $("#st-play").addEventListener("click", () => {
    const daily = TODAY.fen;   // today's position, from js/positions.js
    if (G.chess && G.chess.history().length && !G.endShown && !over()) recordAttempt();
    $("#end").classList.remove("show");
    loadFen(daily);
    close();
  });
  $("#st-alt").addEventListener("click", openPick);   // boards to pick from
  $("#st-play").focus();
  // First visit in this browser: show How to play over the start screen
  let seen = true;
  try { seen = !!localStorage.getItem("pe-howto"); } catch (e) {}
  if (!seen) openHowto();
})();

// Move the info panel onto the result screen while it is open, and back afterwards
(function(){
  const end = $("#end"), info = $(".info"), home = info.parentNode, host = $("#endbox");
  new MutationObserver(() => {
    if (end.classList.contains("show")) { if (info.parentNode !== host) host.appendChild(info); }
    else if (info.parentNode !== home) home.insertBefore(info, $(".topbar").nextSibling);   // back under the Home bar
  }).observe(end, {attributes: true, attributeFilter: ["class"]});
})();

// Load the default position from the FEN box
loadFen(TODAY.fen);
