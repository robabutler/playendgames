/* playendgames+ – js/rpnav.js (from v6.9)
   Opens and closes My progress (#reports in index.html) on this page. Until v6.8 My progress was a
   page of its own (reports.html), so going there and back loaded a new page and the card turn
   came in two halves. Now it turns like the game's other screens (js/state.js flip).
   - The address says what's showing, so the phone's Back works as before:
       #my-games       the reports (the address is from when the first was My games)
       #lv=…           My level's pages, gone in v10.12: opens Endgames
       #g=<key>        one game
     Anything else (no #) is the start screen.
   - Each step into My progress is a new history entry carrying {rp: n}, n steps deep, so Home can go
     back past all of them at once (history.go(-n)) and the phone's Back after it doesn't reopen them.
   - js/reports.js draws My progress; it is only loaded the first time My progress opens. Each time it
     opens, it fetches your games again (you may have played since).
   - v10.3: opened from the start screen it starts fresh: Endgames, no filters. Coming back from a game or a
     review, or after a reload, it's as it was left (js/reports.js startFresh, "pe-rp").
   - reports.html still works for old links and Home Screen bookmarks: it sends you to ./#my-games.
   - v10.0: signed out, the button and the addresses show the pop-up instead (js/needacct.js).
   One of the app's script files (modules). */

import { returnFocus } from "./focus.js";
import { $ } from "./dom.js";
import { flip } from "./state.js";
import { needsAccount, askAccount, askAtAddress } from "./needacct.js";   // v10.0
import { newerLive, reloadIfSafe, loadFailed } from "./version.js";   // v8.7

export const isRp = h => /^#(my-games$|g=|lv=)/.test(h || "");
const el = () => $("#reports");
export const reportsOpen = () => !el().hidden;
const depth = () => (history.state && +history.state.rp) || 0;
let mod = null;
const load = () => mod || (mod = import("./reports.js"));
const wait = ms => new Promise(r => setTimeout(r, ms));

// Open My progress. turn: with the card turn; before: run as the screens swap (from a game: show the
// start screen underneath, so closing My progress lands there); key: open at the latest game at the
// same position as this game ("Play again" then the game's corner button)
// v10.3: fresh: from the start screen, so on Endgames with nothing filtered; otherwise as it was left
async function open({turn = true, before, key, top = 0, fresh = false} = {}){
  // v8.7: the first time, ask for the live version as the code loads: if this page is older it reloads
  // (from the start screen; the address already says #my-games, so it opens there)
  const ask = !mod && turn ? newerLive() : null;
  let m = null;
  try { m = await load(); } catch (e) { mod = null; }
  if (ask && await ask && reloadIfSafe()) return;
  if (!m) { loadFailed(); return; }   // couldn't load: stay put and say so
  if (fresh) { keptTop = 0; if (m.startFresh) m.startFresh(); }
  const ready = m.refresh();
  if (turn) await Promise.race([ready, wait(700)]);   // turn once the games are in, if they're quick
  const swap = () => {
    if (before) before();
    el().hidden = false; el().scrollTop = top;
    m.route(true);
  };
  turn ? flip(swap) : swap();
  await ready;
  if (key != null) {
    const to = m.latestAt(key);
    if (to) { try { history.pushState({rp: depth() + 1}, "", "#g=" + encodeURIComponent(to)); } catch (e) {} }
  }
  if (top && !el().hidden && key == null) el().scrollTop = top;   // v9.7: the list may only now be long enough
  if (!el().hidden) m.route(true);   // now the games are in (no turn: the screen was already showing)
}
function close(){
  flip(() => {
    if (mod) mod.then(m => m.leave()).catch(() => {});
    el().hidden = true;
    el().classList.remove("over");   // v7.1
    returnFocus($("#st-rep"));
  });
}

// v9.0: a game started from Daily endgames in the reports: they go (run inside the caller's card turn)
let keptTop = 0;   // v9.7: how far down it was, for coming back
export function hideReports(){
  keptTop = el().scrollTop;
  if (mod) mod.then(m => m.leave()).catch(() => {});
  el().hidden = true; el().classList.remove("over");
  try { history.replaceState(null, "", location.pathname + location.search); } catch (e) {}
}
// v9.0: a step inside the reports to one game's review (js/history.js); Back comes back to the list
export function stepToGame(key){
  try { history.pushState({rp: depth() + 1}, "", "#g=" + encodeURIComponent(key)); } catch (e) { return; }
  load().then(m => m.route());
}

// Home in My progress: back to the start screen, past every step taken in My progress
export function goHome(){
  const n = depth();
  if (n > 0 && isRp(location.hash)) { history.go(-n); return; }   // the hash change closes it
  try { history.replaceState(null, "", location.pathname + location.search); } catch (e) {}
  close();
}

// From a game started with "Play again" in My progress (js/controls.js goBack): back into My progress
export function showGames(key, before){
  try { history.pushState({rp: depth() + 1}, "", "#my-games"); } catch (e) {}
  const top = keptTop; keptTop = 0;
  return open({before, key: key || null, top});
}

// v7.1: a game's review from My course (over it); its back button returns there with the row still open
export function openGameFrom(key){
  try { history.pushState({rp: 1, from: "course"}, "", "#g=" + encodeURIComponent(key)); } catch (e) { return; }
  el().classList.add("over");
  return open();
}

export function initReportsNav(){
  // My progress on the start screen (the bar chart button until v8.9.1)
  $("#st-rep").addEventListener("click", e => {
    if (e.metaKey || e.ctrlKey || e.shiftKey) return;   // a new tab: the link as it is
    e.preventDefault();
    if (reportsOpen()) return;
    if (needsAccount()) { askAccount($("#st-rep")); return; }
    try { sessionStorage.removeItem("pe-rp"); } catch (x) {}   // v10.3: also if the page has to reload for a new version first
    try { history.pushState({rp: 1}, "", "#my-games"); } catch (x) {}
    open({fresh: true});
  });
  // Sign in (signed out in My progress): back to the start screen, then the account box
  $("#rp-out a").addEventListener("click", e => { e.preventDefault(); goHome(); setTimeout(() => $("#acct").click(), 700); });
  $("#rp-home").addEventListener("click", e => {
    if (e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault(); goHome();
  });
  // Back and forward (and a typed address)
  addEventListener("hashchange", () => {
    if (isRp(location.hash)) { if (reportsOpen()) load().then(m => m.route()); else if (needsAccount()) askAtAddress(); else open(); }
    else if (reportsOpen()) close();
    else if (location.hash === "#courses" && needsAccount()) askAtAddress();
  });
  // Opened at My progress (reports.html sends you here, or the page was reloaded there)
  if (isRp(location.hash)) { if (needsAccount()) askAtAddress(); else open({turn: false}); }
}
