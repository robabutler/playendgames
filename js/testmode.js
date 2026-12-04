/* playendgames+ – js/testmode.js
   Test mode (from v3.10): the game page inside admin.html, for admins to try daily positions
   before their day, future ones included.
   One of the app's script files (modules): what it uses from the others is listed below.

   - Only runs when PE_TEST is true (index.html): the page is inside another page and its
     address ends ?test. On the normal site this file does nothing.
   - It talks to admin.html with messages, and only with admin.html on the same site:
       admin.html → here  {type: "pe-test-list"}        send the list of positions again
                          {type: "pe-test-load", fen}    play this position
       here → admin.html  {type: "pe-test-list", positions: [...]} or {type: "pe-test-list", error}
                          error: "signed-out", "not-admin" or "failed"
   - The list is today's position and every one after it, fetched with your sign-in. The
     database only shows future positions to admins (account type admin, from v3.10).
   - Nothing is saved in test mode: tries, streak and day's best (js/storage.js, js/cloud.js). */

import { G, loadFen } from "./state.js";
import { toBoard } from "./controls.js";
import { rest, signedIn } from "./account.js";
import { TODAY } from "./positions.js";

if (PE_TEST) {
  const post = m => parent.postMessage(m, location.origin);
  const localDay = () => { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };

  async function sendList(){
    if (!signedIn()) { post({type: "pe-test-list", error: "signed-out"}); return; }
    try {
      const me = await rest("profiles?select=account_type");
      if (!me || !me[0] || me[0].account_type !== "admin") { post({type: "pe-test-list", error: "not-admin"}); return; }
      const from = TODAY.day || localDay();
      const rows = await rest("positions?select=id,fen,title,difficulty,daily_date,set_by_name,source"
        + "&daily_date=gte." + from + "&order=daily_date.asc");
      post({type: "pe-test-list", positions: rows || [], today: from});
    } catch (e) {
      post({type: "pe-test-list", error: e && e.status === 401 ? "signed-out" : "failed"});
    }
  }

  addEventListener("message", e => {
    if (e.source !== parent || e.origin !== location.origin) return;   // only admin.html on this site
    const m = e.data || {};
    if (m.type === "pe-test-list") sendList();
    else if (m.type === "pe-test-load" && typeof m.fen === "string") {
      loadFen(m.fen);
      if (!G.err) toBoard();
    }
  });

  sendList();
}
