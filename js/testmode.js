/* playendgames+ – js/testmode.js
   Test mode (from v3.10): the game page inside admin.html, for admins to play a position (daily or
   training, future ones included) and watch its solution.
   One of the app's script files (modules): what it uses from the others is listed below.

   - Only runs when PE_TEST is true (index.html): the page is inside another page and its address
     ends ?test. On the normal site this file does nothing. Nothing is saved in test mode: tries,
     streak and day's best (js/storage.js, js/cloud.js).
   - From v6.1 admin.html is a page of its own (js/adminpage.js) with the list, the form and the
     pieces editor, and only opens the game over it for Play and Solution. So this file is small
     now, and the old admin code that ran inside the game (js/admin.js) has gone.
   - It talks to admin.html with messages, and only with admin.html on the same site:
       here → admin.html  {type: "pe-test-ready"}                  ready for a position
       admin.html → here  {type: "pe-test-load", fen, tip}         play this position from the start
                          {type: "pe-test-solution", fen, tip}     the engine plays both sides from
                                                                   the start at full strength, as
                                                                   "Watch a solution", to check White wins
       here → admin.html  {type: "pe-test-close"}                  the back arrow (v6.4)
   - From v6.4 it looks exactly as players see it, apart from a back arrow where Home is (on the game and
     result screens: back to admin.html) and the admin sand background (index.html adds html.pe-admin).
     The tip, as typed on the admin page, shows from the first try, before the first move. */

import { G, loadFen } from "./state.js";
import { toBoard } from "./controls.js";
import { watchSolution } from "./results.js";
import { setOrigin } from "./origin.js";
import { updateTip } from "./train-core.js";

if (PE_TEST) {
  const post = m => parent.postMessage(m, location.origin);
  addEventListener("message", e => {
    if (e.source !== parent || e.origin !== location.origin) return;   // only admin.html on this site
    const m = e.data || {};
    if ((m.type === "pe-test-load" || m.type === "pe-test-solution") && typeof m.fen === "string") {
      G.testTip = typeof m.tip === "string" && m.tip.trim() ? m.tip.trim() : null;
      loadFen(m.fen);
      if (G.err) { post({type: "pe-test-error", text: G.err}); return; }
      toBoard();
      setOrigin("admin");
      G.tip = G.testTip; updateTip();
      if (m.type === "pe-test-solution") watchSolution();   // starts again from G.fen0, which is now this position
    }
  });
  // The back arrow where Home is, on the game and result screens: back to admin.html (v6.4)
  document.addEventListener("click", e => {
    if (!e.target.closest("#home, #end-home")) return;
    e.preventDefault(); e.stopImmediatePropagation();
    post({type: "pe-test-close"});
  }, true);
  setOrigin("admin");
  post({type: "pe-test-ready"});
}
