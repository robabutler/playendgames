/* playendgames+ – js/version.js (from v8.7)
   An old page and new code. A phone can keep a page open for days while a new version goes live; a file
   the page then fetches for the first time (js/reports.js) is the new version's. So:
   - version.json on the site says the live version. The page asks for it when it comes back into view
     (at most every 10 minutes) and as My games' code is first loaded (js/rpnav.js).
   - If it's newer than this page, the page reloads itself, only at a safe moment: on the start screen or
     My endgames with nothing being typed (safe()). Otherwise it waits for one. Only once for each version
     ("pe-reloaded"), so a page that comes back old can't go round and round.
   - loadFailed(): a file fetched on first use didn't load: a line saying so, with Reload.
   The version bump changes version.json too; the checks fail if it doesn't match APP_VERSION.
   One of the app's script files (modules): uses js/dom.js and js/cloud.js. */

import { $ } from "./dom.js";
import { settled } from "./cloud.js";

const EVERY = 10 * 60 * 1000, WAIT = 1200, TICK = 500;
const MINE = String(APP_VERSION).split(" ")[0];
let asked = Date.now(), newer = null, timer = null, going = false;

// Is version a after version b? ("8.10" is after "8.9")
export function isAfter(a, b){
  const x = String(a).split(".").map(Number), y = String(b).split(".").map(Number);
  if (!x.length || x.some(isNaN)) return false;
  for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d > 0; }
  return false;
}
const had = v => { try { return sessionStorage.getItem("pe-reloaded") === v; } catch (e) { return true; } };   // no storage: never by itself

// Ask the site for the live version; true if it's newer than this page (false if it can't say within 1.2 seconds)
export function newerLive(){
  if (PE_TEST) return Promise.resolve(false);
  asked = Date.now();
  const ask = fetch("version.json?t=" + asked, {cache: "no-store"}).then(r => r.ok ? r.json() : null).then(d => {
    const v = d && String(d.version || "");
    if (!v || !isAfter(v, MINE) || had(v)) return false;
    newer = v;
    if (!timer) timer = setInterval(reloadIfSafe, TICK);   // waits for the next safe moment
    return true;
  }).catch(() => false);
  return Promise.race([ask, new Promise(r => setTimeout(() => r(false), WAIT))]);
}
// What's on top of the screen: the start screen or My endgames, and nothing being typed or chosen
function safe(){
  const a = document.activeElement;
  if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return "";
  const el = document.elementFromPoint(innerWidth / 2, innerHeight / 2), top = el && el.closest("#start,#pick");
  return top ? top.id : "";
}
// Reload now if a newer version is live and this is a safe moment; true if it is reloading
export function reloadIfSafe(){
  if (going) return true;
  const at = newer && safe();
  if (!at) return false;
  try {
    sessionStorage.setItem("pe-reloaded", newer);
    if (at === "pick") sessionStorage.setItem("pe-reopen", "pick");   // comes back to My endgames
  } catch (e) { return false; }
  going = true; clearInterval(timer);
  settled().then(reload);   // a try still being saved is saved first
  return true;
}
function reload(){
  // without a shared link's ?p=, which would open that game again; #my-games stays, and opens it
  try { history.replaceState(history.state, "", location.pathname + location.hash); } catch (e) {}
  location.reload();
}
// A file fetched on first use didn't load
export function loadFailed(){
  let b = $("#pe-upd");
  if (!b) { b = document.createElement("div"); b.id = "pe-upd"; b.setAttribute("role", "status"); document.body.appendChild(b); }
  const off = navigator.onLine === false;
  b.innerHTML = `<span>${off ? "Couldn’t load this. Check you’re online and try again." : "playendgames+ has been updated: reload to carry on"}</span>`
    + (off ? `<button type="button" data-x="1">OK</button>` : `<button type="button">Reload</button>`);
  b.querySelector("button").addEventListener("click", e => { if (e.target.dataset.x) b.hidden = true; else location.reload(); });
  b.hidden = false;
}

export function initVersion(){
  const back = () => { if (!document.hidden && Date.now() - asked >= EVERY) newerLive(); };
  document.addEventListener("visibilitychange", back);
  addEventListener("pageshow", e => { if (e.persisted) back(); });
  let re = null;
  try { re = sessionStorage.getItem("pe-reopen"); sessionStorage.removeItem("pe-reopen"); } catch (e) {}
  if (re === "pick" && safe() === "start") $("#st-alt").click();
}
