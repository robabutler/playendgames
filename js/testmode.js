/* playendgames+ – js/testmode.js
   Test mode (from v3.10): the game page inside admin.html, for admins to try daily positions
   before their day, future ones included.
   One of the app's script files (modules): what it uses from the others is listed below.

   - Only runs when PE_TEST is true (index.html): the page is inside another page and its
     address ends ?test. On the normal site this file does nothing.
   - It talks to admin.html with messages, and only with admin.html on the same site:
       admin.html → here  {type: "pe-test-list"}                  send the list of positions again
                          {type: "pe-test-load", fen, position}    play this position (and show
                                                                   its fields under the board)
                          {type: "pe-test-new"}                    open Set up a position, to
                                                                   add a new daily position
                          {type: "pe-test-do", action}             a button at the top (v4.7):
                                                                   confirm, edit, save, play,
                                                                   solution or delete (js/admin.js)
       here → admin.html  {type: "pe-test-list", positions: [...]} or {type: "pe-test-list", error}
                          error: "signed-out", "not-admin" or "failed"
                          {type: "pe-test-saved", id}     a position was added or changed
                          {type: "pe-test-deleted", id}   a position was deleted (v4.7)
                          {type: "pe-test-state", …}      what's under the board, for the buttons
                          {type: "pe-test-say", text, bad} a message for the info line
   - The list is today's daily position, every one after it, and daily positions with no date
     yet (from v3.13), fetched with your sign-in. The database only shows these to admins
     (account type admin, from v3.10).
   - For admins it loads js/admin.js (from v3.13): every field of the position under the board,
     to change and save, and "New daily position" in Set up a position. Normal players never
     download that file.
   - Nothing is saved in test mode: tries, streak and day's best (js/storage.js, js/cloud.js). */

import { G, loadFen } from "./state.js";
import { toBoard, openEditor } from "./controls.js";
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
      const rows = await rest("positions?select=id,fen,title,difficulty,daily_date,start_eval,source,notes,set_by_name,"
        + "material,endgame_category,based_on,created_by,created_at,num,fen_key,is_daily,status,theme,tip"
        + "&or=(daily_date.gte." + from + ",and(daily_date.is.null,is_daily.is.true),id.like.T*)"   // T: training positions (v5.5)
        + "&order=daily_date.asc.nullslast,created_at.asc");
      post({type: "pe-test-list", positions: rows || [], today: from});
      admin().then(a => a.init({today: from, positions: rows || [], saved: id => post({type: "pe-test-saved", id})}));   // positions: for the date calendar (v3.21)
    } catch (e) {
      post({type: "pe-test-list", error: e && e.status === 401 ? "signed-out" : "failed"});
    }
  }

  // js/admin.js, loaded the first time it's needed (admins only)
  let adminFile = null;
  const admin = () => adminFile || (adminFile = import("./admin.js"));

  addEventListener("message", e => {
    if (e.source !== parent || e.origin !== location.origin) return;   // only admin.html on this site
    const m = e.data || {};
    if (m.type === "pe-test-list") sendList();
    else if (m.type === "pe-test-load" && typeof m.fen === "string") {
      loadFen(m.fen);
      if (!G.err) toBoard();
      if (m.position) admin().then(a => a.showPosition(m.position));
    }
    else if (m.type === "pe-test-do" && typeof m.action === "string") admin().then(a => a.act(m.action));   // v4.7
    else if (m.type === "pe-test-new") { if (adminFile) adminFile.then(a => a.stopEditing()); openEditor(); }   // not editing a position's pieces (v3.22)
  });

  sendList();
}
