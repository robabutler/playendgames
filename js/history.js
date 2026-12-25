/* playendgames+ – js/history.js (from v8.9)
   Daily endgames: the past daily endgames, opened from the link on the result screen (in place of
   "Watch a solution"). #dhist in index.html, laid out as the Endgames report with My course's styles.
   One of the app's script files (modules): what it uses from the others is listed below.
   - v9.0: also a report in My progress (js/reports.js sends "pe-daily"): the same parts (#dh-body, the filter
     button and pop-up) move into #daily-r and #rp-dslot while it shows there, and back when it goes.
   - Anyone can open it. The list is the database's past_dailies(): today's (v9.1) and the days before it,
     confirmed ones only (never a coming one), and signed in, your tries there and how your last game ended.
   - Mon … Sun across the top: every day at first, newest first; a day shows only that weekday's, and
     tapping it again shows them all. The filters icon has the category. 10 at a time.
   - + opens the board, Play and your own games there (js/reports.js gamesAt); a game opens its review.
   - Today's (v9.1): anyone can Play it, exactly as from the start screen (clock, streak and daily wins).
   - Play: Pro and admins on all of them; Free players, signed in, on the ones they've played; otherwise
     it has a padlock and a tap says why. (Only the button is locked: a shared link opens for anyone.) */

import { returnFocus } from "./focus.js";
import { $ } from "./dom.js";
import { signedIn, proOrAdmin } from "./account.js";
import { TODAY } from "./positions.js";
import { loadToday } from "./today.js";
import { startMeta } from "./controls.js";
import { call, knowId, boardHtml, PLUS, MINUS } from "./courses.js";
import { openGameFrom, stepToGame } from "./rpnav.js";
import { settled } from "./cloud.js";
import { levelName } from "./level.js";
import { loadFailed } from "./version.js";

const esc = t => String(t == null ? "" : t).replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"})[c]);
const STEP = 10, GAMES = 5;
const LOCK = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>';
const TRI = '<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>';
const RES = {win: ["Won", '<svg aria-hidden="true"><use href="#i-win"/></svg>'], draw: ["Drawn", '<span class="half" aria-hidden="true">½</span>'], loss: ["Lost", '<svg aria-hidden="true"><use href="#i-loss"/></svg>']};
const S = {rows: null, failed: false, day: null, cat: "", n: STEP, open: null, all: false, say: "", from: null};
const games = new Map();   // position code → {list, line} once fetched
let play = null;
export function onHistoryPlay(f){ play = f; }

const weekday = r => new Date(r.day + "T12:00:00").getDay();   // 0 Sunday … 6 Saturday
// v9.1: today's endgame, as the start screen has it. Left open past midnight, the list can be a day ahead of the
// start screen: then load() fetches the new day's first, so yesterday's is an earlier day in both
const isToday = r => TODAY.saved && r.id === TODAY.id;
const canPlay = r => isToday(r) || signedIn() && (proOrAdmin() || r.tries > 0);
const shown = () => (S.rows || []).filter(r => (S.day === null || weekday(r) === S.day) && (!S.cat || r.category === S.cat));

function gamesHtml(r){
  const g = games.get(r.id);
  if (!g || !g.list.length) return "";
  const list = S.all ? g.list : g.list.slice(0, GAMES);
  return `<p class="crs-glab">YOUR GAMES · ${g.list.length}</p><div class="crs-games">${list.map(g.line).join("")}`
    + (list.length < g.list.length ? `<button type="button" class="gl-all crs-gall">Show all ${g.list.length} games</button>` : "") + `</div>`;
}
function rowHtml(r){
  const open = S.open === r.id, res = RES[r.last_result], ok = canPlay(r), t = r.title || r.day;
  return `<div class="crs-r${open ? " open" : ""}"><div class="crs-row">`
    + (res ? `<span class="ic ${r.last_result}" role="img" aria-label="Last game: ${res[0].toLowerCase()}">${res[1]}</span>` : `<span class="ic none" role="img" aria-label="Not played"></span>`)
    + `<span class="crs-tt"><span class="dh-t">${esc(t)}</span>${r.level ? `<span class="lvl lvl-${esc(r.level)}">${esc(levelName(r.level))}</span>` : ""}</span>`
    + `<span class="crs-g">${r.tries || "–"}</span>`
    + `<button type="button" class="crs-more" data-row="${esc(r.id)}" aria-expanded="${open}" aria-label="${esc(t)}${open ? ": hide the board" : ": show the board"}">${open ? MINUS : PLUS}</button></div>`
    + (open ? `<div class="crs-drawer"><div class="crs-det">${boardHtml(r.fen, t)}<div class="dh-side">`
      + `<button type="button" class="crs-play${ok ? "" : " locked"}" data-play="${esc(r.id)}"${ok ? "" : ' aria-describedby="dh-say"'}>${ok ? TRI : LOCK}Play</button>`
      + `<p class="crs-note" id="dh-say" role="status">${esc(S.say)}</p></div></div>${gamesHtml(r)}</div>` : "") + `</div>`;
}
const catName = () => { const o = [...$("#dh-cat").options].find(x => x.value === S.cat); return o ? o.textContent : ""; };
function draw(){
  document.querySelectorAll("#dh-days button").forEach(b => b.setAttribute("aria-pressed", String(S.day === +b.dataset.d)));
  $("#dh-cat").value = S.cat;
  $("#dh-num").hidden = !S.cat; $("#dh-fb").setAttribute("aria-label", S.cat ? "Filters, 1 applied" : "Filters");
  $("#dh-clear").hidden = !S.cat; $("#dh-fl").hidden = !S.cat; $("#dh-fl-t").textContent = S.cat ? catName() : "";
  const tab = $("#dh-tab");
  if (!S.rows) { $("#dh-sub").textContent = ""; tab.innerHTML = `<p class="crs-note">${S.failed ? "Couldn’t load the daily endgames. Check you’re online and try again." : "Loading the daily endgames…"}</p>`; return; }
  const list = shown();
  $("#dh-sub").textContent = list.length + (list.length === 1 ? " endgame" : " endgames");
  if (!list.length) { tab.innerHTML = `<p class="crs-note">${S.rows.length ? "No daily endgames match." : "No daily endgames yet."}</p>`; return; }
  tab.innerHTML = `<div class="crs-hd"><span>ENDGAME</span><span>#</span><span></span></div>` + list.slice(0, S.n).map(rowHtml).join("")
    + (list.length > S.n ? `<button type="button" class="crs-all" id="dh-more">Show ${Math.min(STEP, list.length - S.n)} more</button>` : "");
}
const inReports = () => !!$("#daily-r").querySelector("#dh-body");   // v9.0
const isOpen = () => inReports() || $("#dhist").classList.contains("show");
function filt(on){ $("#dh-filt").hidden = !on; $("#dh-fb").setAttribute("aria-expanded", String(on)); }
function reset(){ S.n = STEP; S.open = null; S.all = false; S.say = ""; }

function fresh(){ S.day = null; S.cat = ""; reset(); }
// v9.3: nothing opens this screen now (the result screen's link went); the list is in My progress
export function openHistory(){
  mount(false); fresh();
  S.from = document.activeElement;
  $("#dhist").classList.add("show"); $("#dhist").scrollTop = 0;
  $("#dh-x").focus({preventScroll: true});
  load();
}
// v9.0: into the reports (on), or back to its own screen
function mount(on){
  if (on === inReports()) return;
  filt(false);
  const body = $("#dh-body"), fb = $("#dh-fb"), pop = $("#dh-filt");
  if (on) { $("#daily-r").append(body); $("#rp-dslot").append(fb, pop); }
  else { $("#dhist .card").append(body); $("#dh-x").after(fb, pop); }
}
let keep = false;   // a game was started from the reports: come back to the same tab, filter and open row
function onDaily(on){
  if (on && $("#reports").classList.contains("over")) return;   // a game's review from the result screen's list
  if (on === inReports()) return;
  mount(on);
  if (!on) return;
  if (!keep) fresh();
  keep = false;
  load();
}
async function load(){
  S.failed = false; games.clear();
  draw(); filt(false);
  await settled();   // the game just finished may still be on its way to your account
  try { const d = await call("past_dailies"); if (!Array.isArray(d)) throw new Error("No list"); 
    if (d[0] && (!TODAY.day || d[0].day > TODAY.day)) { await loadToday(); startMeta(); }
    S.rows = d; S.failed = false; }
  catch (e) { S.failed = true; }
  if (!isOpen()) return;
  draw();
  const r = S.open && S.rows && S.rows.find(x => x.id === S.open);
  if (r && r.tries > 0 && signedIn()) loadGames(r.id);   // the row left open
}
export function closeHistory(){
  filt(false); $("#dhist").classList.remove("show");
  if (S.from && S.from.isConnected) returnFocus(S.from);
}
// Escape (js/controls.js asks): the filters first, then the screen; true if it closed one
export function escHistory(){
  if (inReports()) { if ($("#dh-filt").hidden || $("#reports").hidden) return false; filt(false); returnFocus($("#dh-fb")); return true; }
  if (!isOpen() || !$("#reports").hidden) return false;
  if (!$("#dh-filt").hidden) { filt(false); returnFocus($("#dh-fb")); } else closeHistory();
  return true;
}
function loadGames(id){
  import("./reports.js").catch(e => { loadFailed(); throw e; }).then(m => m.gamesAt(id).then(list => {
    games.set(id, {list, line: m.gameLineHtml});
    if (S.open === id && isOpen()) draw();
  })).catch(() => {});
}
function setCat(v){ S.cat = v; reset(); draw(); }

export function initHistory(){
  $("#dh-x").addEventListener("click", closeHistory);
  document.addEventListener("pe-daily", e => onDaily(!!e.detail));   // v9.0
  $("#dh-days").addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b) return;
    S.day = S.day === +b.dataset.d ? null : +b.dataset.d; reset(); draw();
  });
  $("#dh-fb").addEventListener("click", () => filt($("#dh-filt").hidden));
  $("#dh-cat").addEventListener("change", e => setCat(e.target.value));
  $("#dh-clear").addEventListener("click", () => { setCat(""); filt(false); returnFocus($("#dh-fb")); });
  $("#dh-fl-x").addEventListener("click", () => { setCat(""); returnFocus($("#dh-fb")); });
  document.addEventListener("click", e => { if (!$("#dh-filt").hidden && !e.target.closest("#dh-filt,#dh-fb")) filt(false); }, true);
  $("#dh-tab").addEventListener("click", e => {
    if (e.target.closest("#dh-more")) { S.n += STEP; draw(); return; }
    const m = e.target.closest("[data-row]");
    if (m) {
      const id = m.dataset.row; S.open = S.open === id ? null : id; S.all = false; S.say = ""; draw();
      const nb = $(`#dh-tab [data-row="${CSS.escape(id)}"]`); if (nb) returnFocus(nb);
      const r = S.rows.find(x => x.id === S.open); if (r && r.tries > 0 && signedIn()) loadGames(r.id);
      return;
    }
    const gl = e.target.closest(".row.gl"); if (gl) { (inReports() ? stepToGame : openGameFrom)(gl.dataset.key); return; }
    if (e.target.closest(".crs-gall")) { S.all = true; draw(); return; }
    const p = e.target.closest("[data-play]"); if (!p) return;
    const r = S.rows.find(x => x.id === p.dataset.play); if (!r) return;
    if (!canPlay(r)) {
      S.say = signedIn() ? "Playing earlier daily endgames is part of Pro." : "Sign in to replay daily endgames you’ve played. Playing the others is part of Pro.";
      $("#dh-say").textContent = S.say; return;
    }
    const rep = inReports();
    if (rep) keep = true; else $("#dhist").classList.remove("show");
    if (!isToday(r)) knowId(r.fen, r.id);   // so the game is saved against this daily endgame
    if (play) play(isToday(r) ? TODAY.fen : r.fen, rep);
  });
}
