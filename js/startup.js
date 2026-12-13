/* playendgames+ – js/startup.js
   Start-up: the start screen and the first position.
   One of the app's script files (modules): what it uses from the others is listed below. */

import { setOrigin } from "./origin.js";   // v5.8
import { $ } from "./dom.js";
import { POSITION_LEVEL, POSITION_NAME, POSITION_SET_BY, POSITION_SOURCE, TODAY } from "./positions.js";
import { weekStrip } from "./level.js";
import { flip, G, loadFen, over } from "./state.js";
import { recordAttempt } from "./storage.js";
import { saveTry } from "./cloud.js";
import { openHowto, openPick, openSettings, startMeta } from "./controls.js";
import { moveList } from "./screen.js";
import { showRecords } from "./records.js";

/* =====================================================================
   11. START-UP
   ===================================================================== */
// Start screen: today's position, the version, tries and streak, and the buttons
(function startScreen(){
  // A position with a level shows the week strip under the day line (v4.3; from v4.4 without
  // the level badge, which only shows on the result screen). A position with no level
  // (e.g. the built-in one) shows its title instead.
  if (POSITION_LEVEL) weekStrip($("#st-week"), TODAY.day);
  else { $("#st-date").textContent = POSITION_NAME; $("#st-date").hidden = false; }
  // The next line: the position's source when it has one (from v3.9, e.g. "From a game
  // Kasparov won"), otherwise "Today’s endgame set up by Rob" when the database names who set it up (v3.8; wording v4.11)
  const by = POSITION_SOURCE || (POSITION_SET_BY ? "Today’s endgame set up by " + POSITION_SET_BY : "");
  if (by) { $("#st-by").textContent = by; $("#st-by").hidden = false; }
  $("#st-about").textContent = "About v" + APP_VERSION;   // version on the front page, e.g. "About v2.5" or "About v2.5 (UAT)"
  startMeta();
  // v5.12: from Home on a report page the start screen turns in, the second half of the card flip
  // that page began (index.html sets data-flipin before the page draws)
  if (document.documentElement.dataset.flipin) {
    const b = document.body, h = window.innerHeight;
    requestAnimationFrame(() => {
      if (!b.animate) { delete document.documentElement.dataset.flipin; return; }
      b.style.height = b.style.minHeight = h + "px"; b.style.overflow = "hidden"; b.style.transformOrigin = "50% " + h / 2 + "px";   // as js/state.js flip
      const a = b.animate([{transform: "perspective(1400px) rotateY(90deg)"}, {transform: "perspective(1400px) rotateY(0deg)"}],
                          {duration: 320, easing: "ease-out", fill: "forwards"});
      delete document.documentElement.dataset.flipin;
      a.finished.catch(() => {}).then(() => { a.cancel(); b.style.height = b.style.minHeight = b.style.overflow = b.style.transformOrigin = ""; });
    });
  }
  const close = () => flip(() => $("#start").classList.add("gone"));
  // Account button: opens Settings, with the Account box (sign in) at the top
  $("#acct").addEventListener("click", openSettings);
  // Today’s endgame: always starts today's position fresh, even after a finished game
  // or a different position from My endgames. A game left part-way counts as a try.
  $("#st-play").addEventListener("click", () => {
    const daily = TODAY.fen;   // today's position, from js/positions.js
    if (G.chess && G.chess.history().length && !G.endShown && !over()) { saveTry(true); recordAttempt(); }
    $("#end").classList.remove("show");
    setOrigin("home");   // v5.8
    loadFen(daily);
    close();
  });
  $("#st-alt").addEventListener("click", () => flip(openPick));   // boards to pick from; v5.11: the card turns over, as for Today's endgame
  $("#st-play").focus();
  // First visit in this browser: show How to play over the start screen
  let seen = true;
  try { seen = !!localStorage.getItem("pe-howto"); } catch (e) {}
  if (!seen) openHowto();
})();

// Move the info panel onto the result screen while it is open, and back afterwards.
// From v3.7 the favourites heart and its message move too, to just left of the result
// screen's Home button (the same heart, so it stays filled in and works the same way).
(function(){
  const end = $("#end"), info = $(".info"), home = info.parentNode, host = $("#endbox");
  const fav = $("#fav"), msg = $("#favmsg"), favHome = fav.parentNode, msgHome = msg.parentNode, favHost = $("#end-fav");
  new MutationObserver(() => {
    if (end.classList.contains("show")) {
      if (info.parentNode !== host) host.appendChild(info);
      if (fav.parentNode !== favHost) { favHost.appendChild(fav); favHost.appendChild(msg); }
    } else {
      if (info.parentNode !== home) home.insertBefore(info, $(".topbar").nextSibling);   // back under the Home bar
      if (fav.parentNode !== favHome) { favHome.insertBefore(fav, $("#home")); msgHome.appendChild(msg); }   // back next to Home
    }
    // v5.10: the move score and the lines under Moves, Accuracy and Time on the result screen only
    if (G.chess) { moveList(); showRecords(); }
  }).observe(end, {attributes: true, attributeFilter: ["class"]});
})();

// Load today's position (from js/positions.js)
loadFen(TODAY.fen);
