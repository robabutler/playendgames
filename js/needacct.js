/* playendgames+ – js/needacct.js (from v10.0)
   Signed out, My endgames, Courses and My progress need a free account: the pop-up #na over the page
   says so, with "Click here" (the Account menu, with the sign-in box) and Not now.
   - needsAccount(): true when signed out. Every rule about it goes through here: the two buttons on the
     start screen, the addresses #my-games and #courses, and where the corner button goes after a game.
   - Today's endgame and shared links (?p=, ?c=) stay open to everyone.
   - The pop-up is a history entry of its own ({na: 1}), so the phone's Back closes it.
   One of the app's script files (modules): what it uses from the others is listed below. */

import { $ } from "./dom.js";
import { signedIn } from "./account.js";
import { openAccount } from "./menu.js";
import { returnFocus } from "./focus.js";

export const needsAccount = () => !signedIn() && !PE_TEST;

const isOpen = () => !$("#na").hidden;
let from = null, next = null;
// Show the pop-up; el: the button tapped (the focus goes back to it)
export function askAccount(el){
  if (isOpen()) return;
  from = el || null; next = null;
  try { history.pushState({na: 1}, ""); } catch (e) {}
  $("#na").hidden = false;
  $("#na .ed-dnote-in").focus({preventScroll: true});   // the box itself: read out whole, and no ring round a button
}
// At an address that needs an account (a bookmark, or the phone's Back): the address goes, and the pop-up shows
export function askAtAddress(){
  try { history.replaceState(null, "", location.pathname + location.search); } catch (e) {}
  askAccount($("#st-play"));
}
function shut(){
  if (!isOpen()) return;
  $("#na").hidden = true;
  const then = next; next = null;
  returnFocus(from);
  if (then) then();
}
// Close it, taking its history entry away first, so Back afterwards doesn't stop at an empty step
function close(then){
  next = then || null;
  if (history.state && history.state.na) history.back();   // popstate shuts it
  else shut();
}

export function initNeedAccount(){
  addEventListener("popstate", () => { if (!(history.state && history.state.na)) shut(); });
  $("#na-go").addEventListener("click", () => close(() => openAccount()));
  $("#na-no").addEventListener("click", () => close());
  $("#na").addEventListener("click", e => { if (e.target.id === "na") close(); });
  // Before the other screens' own Escape (js/controls.js); Tab stays inside the box
  document.addEventListener("keydown", e => {
    if (!isOpen()) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); close(); return; }
    if (e.key !== "Tab") return;
    const go = $("#na-go"), no = $("#na-no"), at = document.activeElement;
    e.preventDefault();
    (at === go || at !== no && e.shiftKey ? no : go).focus();
  }, true);
}
