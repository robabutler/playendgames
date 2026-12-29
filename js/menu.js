/* playendgames+ – js/menu.js (from v9.0)
   The Account screen: the menu the account button on the start screen opens (#account in index.html),
   and its pages: Profile, Settings, How to play, The +Method (words), About, Privacy, Credits and licences.
   In place of the Settings and About screens and the About link on the start screen.
   - The address says what's showing: #account is the menu, #account/settings a page. Opening one is a new
     history entry carrying {ac: n}, n steps deep, so the phone's Back goes back a step: the page, the
     menu, then where it was opened from. The arrows and Escape do the same.
   - Home on the menu goes back past all of them; opened from the result screen, on to the start screen
     (onAccountHome, js/controls.js).
   - How to play opens by itself on a first visit without any of this (js/controls.js openHowto).
   - Board colours (boards, js/boards.js) is opened from Settings, so back from it is Settings.
   - Sign-in, the card and the profile are js/account.js's; it hears "pe-account-open" each time.
   One of the app's script files (modules): what it uses from the others is listed below. */

import { $ } from "./dom.js";
import { returnFocus } from "./focus.js";
import { kwBoard } from "./keywords.js";

const PAGES = {profile: "#pr-x", settings: "#set-x", boards: "#bd-x", howto: "#howto-x", words: "#kw-x", about: "#about-x", privacy: "#pv-x", credits: "#cr-x"};
const HOME = $("#howto-x").innerHTML, BACK = $("#set-x").innerHTML;
let at = null;        // what's showing: null nothing, "" the menu, or a page
let from = null;      // the button that opened it
let home = false, homeHook = null, allowed = () => true;
export function onAccountHome(f){ homeHook = f; }
export function profileAllowed(f){ allowed = f; }   // js/account.js: signed in
export const accountPage = () => at;
/* v10.7: leaving Profile saves it first (js/account.js). The guard answers true when there's nothing to wait for;
   otherwise it says no, and calls leaveProfile() once it's saved. */
let guard = () => true, pass = false, swiped = false;   // swiped: left with the phone's own Back, not the arrow
export function onLeaveProfile(f){ guard = f; }
export function leaveProfile(){
  if (at !== "profile") return;
  pass = true;
  if (swiped) { swiped = false; history.back(); } else backAccount();
}

const depth = () => (history.state && +history.state.ac) || 0;
const address = p => location.pathname + location.search + (p === null ? "" : "#account" + (p ? "/" + p : ""));
function wanted(){
  const m = /^#account(?:\/([a-z]+))?$/.exec(location.hash);
  if (!m) return null;
  return m[1] && PAGES[m[1]] && (m[1] !== "profile" || allowed()) ? m[1] : "";
}
function push(p){ try { history.pushState({ac: depth() + 1}, "", address(p)); } catch (e) { location.hash = address(p).split("#")[1] || ""; } }
// The arrow at How to play's top right, and no "Got it": it was opened from the menu
export function howtoFrom(menu){
  const x = $("#howto-x");
  x.innerHTML = menu ? BACK : HOME; x.title = menu ? "Back" : "Home"; x.setAttribute("aria-label", menu ? "Back to Account" : "Home");
  $("#howto .row").hidden = menu;
}
function paint(){
  const to = wanted(), was = at;
  if (to === was) return;
  if (was === "profile") {
    if (!pass && !(swiped = true, guard())) {   // the phone's Back, with something to save: stay on Profile until it is
      push("profile"); return;
    }
    pass = swiped = false;
  }
  at = to;
  document.dispatchEvent(new CustomEvent("pe-account-page", {detail: to}));   // v10.5
  $("#account").classList.toggle("show", to !== null);
  if (was) $("#" + was).classList.remove("show");
  if (to) {
    if (to === "howto") howtoFrom(true);
    const el = $("#" + to);
    el.classList.add("show"); el.scrollTop = 0;
    if (to === "settings" && was === "boards") returnFocus($("#board-row")); else $(PAGES[to]).focus({preventScroll: true});
  } else if (to === "") {
    if (was) returnFocus($(`#account [data-ac="${was}"]`));   // the row it was opened from
    else { $("#account").scrollTop = 0; $("#ac-x").focus({preventScroll: true}); }
  } else {
    const go = home; home = false;
    if (go && homeHook) homeHook();
    if (from && from.isConnected) returnFocus(from);
  }
  if (to !== null && was === null) document.dispatchEvent(new Event("pe-account-open"));
}
// Open the menu, or one of its pages with the menu under it
export function openAccount(page){
  if (at === null) { from = document.activeElement; push(""); paint(); }
  if (page && PAGES[page] && at !== page) { push(page); paint(); }
}
// One step back: a page to the menu, the menu to where it was opened from
export function backAccount(){
  if (at === null) return;
  if (at === "profile" && !pass) { swiped = false; if (!guard()) return; pass = true; }
  const up = at === "boards" ? "settings" : at ? "" : null;
  if (depth() > (at === "boards" ? 2 : at ? 1 : 0)) { history.back(); return; }
  try { history.replaceState(null, "", address(up)); } catch (e) {}   // the page was opened at this address
  paint();
}
function goHome(){
  home = true;
  const n = depth();
  if (n > 0) { history.go(-n); return; }
  try { history.replaceState(null, "", address(null)); } catch (e) {}
  paint();
}
// Escape (js/controls.js asks): true if it went back a step
export function escAccount(){ if (at === null) return false; backAccount(); return true; }

export function initMenu(){
  $("#words .kw-slot").innerHTML = kwBoard("l");
  $("#ab-ver").textContent = $("#ac-ver").textContent = APP_VERSION;
  $("#account").addEventListener("click", e => { const b = e.target.closest("[data-ac]"); if (b) openAccount(b.dataset.ac); });
  $("#ac-x").addEventListener("click", goHome);
  Object.entries(PAGES).forEach(([p, x]) => $(x).addEventListener("click", () => { if (at === p) backAccount(); }));
  addEventListener("popstate", paint);
  paint();   // the page was opened or reloaded at #account
}
