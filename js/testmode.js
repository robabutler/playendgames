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
       admin.html → here  {type: "pe-test-load", fen}              play this position from the start
                          {type: "pe-test-solution", fen}          the engine plays both sides from
                                                                   the start at full strength, as
                                                                   "Watch a solution", to check White wins */

import { G, loadFen } from "./state.js";
import { toBoard } from "./controls.js";
import { watchSolution } from "./results.js";

if (PE_TEST) {
  const post = m => parent.postMessage(m, location.origin);
  addEventListener("message", e => {
    if (e.source !== parent || e.origin !== location.origin) return;   // only admin.html on this site
    const m = e.data || {};
    if ((m.type === "pe-test-load" || m.type === "pe-test-solution") && typeof m.fen === "string") {
      loadFen(m.fen);
      if (G.err) { post({type: "pe-test-error", text: G.err}); return; }
      toBoard();
      if (m.type === "pe-test-solution") watchSolution();   // starts again from G.fen0, which is now this position
    }
  });
  post({type: "pe-test-ready"});
}
