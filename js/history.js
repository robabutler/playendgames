/* playendgames+ – js/history.js (from v8.9)
   Daily endgames: the past daily endgames, a report in My progress (#daily-r in index.html, its filter button
   and pop-up in #rp-dslot; js/reports.js sends "pe-daily" when it shows or goes). Laid out with My course's styles.
   One of the app's script files (modules): what it uses from the others is listed below.
   - The list is the database's past_dailies(): today's (v9.1) and the days before it,
     confirmed ones only (never a coming one), and signed in, your tries there and how your last game ended.
   - Mon … Sun across the top: every day at first, newest first; a day shows only that weekday's, and
     tapping it again shows them all. The filters icon has the category. 10 at a time.
   - v9.7: ▶ plays it; the rest of the row (with a chevron; a + until then) opens the board, its details and your
     own games there (js/reports.js gamesAt); a game opens its review.
   - Today's (v9.1): anyone can Play it, exactly as from the start screen (clock, streak and daily wins).
   - Play: Pro and admins on all of them; Free players, signed in, on the ones they've played; otherwise
     it is a padlock and a tap says why, under the row. (Only the button is locked: a shared link opens for anyone.) */

import { returnFocus } from "./focus.js";
import { $ } from "./dom.js";
import { signedIn, proOrAdmin } from "./account.js";
import { TODAY } from "./positions.js";
import { loadToday } from "./today.js";
import { startMeta } from "./controls.js";
import { call, knowId, boardHtml } from "./courses.js";
import { SHOW_GAMES, GO, LOCK, rowHtml as row, infoHtml } from "./endgame.js";   // v9.7
import { stepToGame } from "./rpnav.js";
import { settled } from "./cloud.js";
import { loadFailed } from "./version.js";
import { progressRing } from "./level.js";
import { rest } from "./session.js";
import { isFavourite, stageOf } from "./favourites.js";   // v9.8: no heart on a locked one: a favourite can always be played

const esc = t => String(t == null ? "" : t).replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"})[c]);
const STEP = 10;
const RES = {win: ["Won", '<svg aria-hidden="true"><use href="#i-win"/></svg>'], draw: ["Drawn", '<span class="half" aria-hidden="true">½</span>'], loss: ["Lost", '<svg aria-hidden="true"><use href="#i-loss"/></svg>']};
const S = {rows: null, failed: false, day: null, cat: "", n: STEP, open: null, all: false, say: "", sayId: null};   // sayId: the row its padlock was tapped on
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
  const list = S.all ? g.list : g.list.slice(0, SHOW_GAMES);
  return `<p class="crs-glab">YOUR GAMES · ${g.list.length}</p><div class="crs-games">${list.map(g.line).join("")}`
    + (list.length < g.list.length ? `<button type="button" class="gl-all crs-gall">Show all ${g.list.length} games</button>` : "") + `</div>`;
}
function rowHtml(r){
  const open = S.open === r.id, res = RES[r.best], ok = canPlay(r), t = r.title || r.day, g = games.get(r.id), say = S.sayId === r.id ? S.say : "";
  // v9.7: ▶ (or a padlock) straight to the game, a chevron for the rest of the row, and the level beside the board (js/endgame.js)
  return row({attr: `data-row="${esc(r.id)}"`, title: t, n: r.tries, open,
    icon: r.stage === 4 ? progressRing(4) : res ? `<span class="ic ${r.best}" role="img" aria-label="Best result: ${res[0].toLowerCase()}">${res[1]}</span>` : `<span class="ic none" role="img" aria-label="Not played"></span>`,
    play: `<button type="button" class="crs-more crs-go${ok ? "" : " locked"}" data-play="${esc(r.id)}" aria-label="Play ${esc(t)}${ok ? "" : ": locked"}">${ok ? GO : LOCK}</button>`,
    under: (say ? `<p class="crs-note dh-say" role="status">${esc(say)}</p>` : "")
      + (open ? `<div class="crs-drawer"><div class="crs-det">${boardHtml(r.fen, t)}${infoHtml({level: r.level, fen: r.fen, won: g && g.rec ? g.rec.wins : null, n: r.tries, rec: g && g.rec, known: signedIn(),
        fav: ok ? {id: r.id, title: t, on: isFavourite(r.id)} : null})}</div>${gamesHtml(r)}</div>` : "")});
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
let on = false;   // showing in My progress
function filt(on){ $("#dh-filt").hidden = !on; $("#dh-fb").setAttribute("aria-expanded", String(on)); }
function reset(){ S.n = STEP; S.open = null; S.all = false; S.say = ""; }

// v10.3: the day and category stay while My progress is in use (and through a reload: "pe-rp-d"); opening it from the start
// screen clears them ("pe-rp-fresh", js/reports.js)
const KEPT = "pe-rp-d";
function store(){ try { if (S.day !== null || S.cat) sessionStorage.setItem(KEPT, JSON.stringify({day: S.day, cat: S.cat})); else sessionStorage.removeItem(KEPT); } catch (e) {} }
try { const k = JSON.parse(sessionStorage.getItem(KEPT) || "{}"); if (k.day >= 0 && k.day <= 6) S.day = k.day; if (typeof k.cat === "string") S.cat = k.cat; } catch (e) {}
function fresh(){ S.day = null; S.cat = ""; reset(); store(); }
function onDaily(now){
  if (now && $("#reports").classList.contains("over")) return;   // a game's review from the result screen's list
  if (now === on) return;
  filt(false);
  on = now; $("#rp-dslot").hidden = !on;
  if (!on) return;
  load();
}
async function load(){
  S.failed = false; games.clear();
  draw(); filt(false);
  await settled();   // the game just finished may still be on its way to your account
  try {
    // v10.4: your best result at each (past_dailies() has only the last one), and which are mastered; without them, the last result
    const mine = signedIn() ? Promise.all([rest("results?select=position_id,best_result"), rest("rpc/my_progress", {method: "POST", body: {}})]).catch(() => null) : null;
    const d = await call("past_dailies"), m = await mine; if (!Array.isArray(d)) throw new Error("No list");
    const best = {}, prog = {}, RANK = {loss: 1, draw: 2, win: 3};
    if (m) { (m[0] || []).forEach(x => { if (RANK[x.best_result] > (RANK[best[x.position_id]] || 0)) best[x.position_id] = x.best_result; }); (m[1] || []).forEach(x => { prog[x.position_id] = x; }); }
    d.forEach(x => { x.best = RANK[best[x.id]] > (RANK[x.last_result] || 0) ? best[x.id] : x.last_result; x.stage = stageOf(prog[x.id]); });
    if (d[0] && (!TODAY.day || d[0].day > TODAY.day)) { await loadToday(); startMeta(); }
    S.rows = d; S.failed = false; }
  catch (e) { S.failed = true; }
  if (!on) return;
  draw();
  const r = S.open && S.rows && S.rows.find(x => x.id === S.open);
  if (r && r.tries > 0 && signedIn()) loadGames(r.id);   // the row left open
}
// Escape (js/controls.js asks): the filters; true if it closed them
export function escHistory(){
  if (!on || $("#dh-filt").hidden || $("#reports").hidden) return false;
  filt(false); returnFocus($("#dh-fb"));
  return true;
}
function loadGames(id){
  import("./reports.js").catch(e => { loadFailed(); throw e; }).then(m => m.gamesAt(id).then(list => {
    games.set(id, {list, line: m.gameLineHtml, rec: m.recordAt(id)});
    if (S.open === id && on) draw();
  })).catch(() => {});
}
function setCat(v){ S.cat = v; reset(); store(); draw(); }

export function initHistory(){
  document.addEventListener("pe-daily", e => onDaily(!!e.detail));   // v9.0
  document.addEventListener("pe-rp-fresh", fresh);   // v10.3
  $("#dh-days").addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b) return;
    S.day = S.day === +b.dataset.d ? null : +b.dataset.d; reset(); store(); draw();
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
    const gl = e.target.closest(".row.gl"); if (gl) { stepToGame(gl.dataset.key); return; }
    if (e.target.closest(".crs-gall")) { S.all = true; draw(); return; }
    const p = e.target.closest("[data-play]"); if (!p) return;
    const r = S.rows.find(x => x.id === p.dataset.play); if (!r) return;
    if (!canPlay(r)) {
      S.say = signedIn() ? "Playing earlier daily endgames is part of Pro." : "Sign in to replay daily endgames you’ve played. Playing the others is part of Pro.";
      S.sayId = r.id; draw(); returnFocus($(`#dh-tab [data-play="${CSS.escape(r.id)}"]`)); return;
    }
    if (!isToday(r)) knowId(r.fen, r.id);   // so the game is saved against this daily endgame
    if (play) play(isToday(r) ? TODAY.fen : r.fen);
  });
}
