/* playendgames+ – js/courses.js (from v6.16)
   Courses for players (Rob's v6.16 list, from the mock-up "My endgames: choose a course").
   One of the app's script files (modules): what it uses from the others is listed below.

   - Every player is on a course: the one they chose (profiles.training_course), or King and pawn
     beginner. The database decides (my_courses(): Live courses only, admins too from v6.17; and which is yours).
   - The Recommended tile in My endgames shows your course under the position: its name, a stage bar
     and "12 mastered of 60" (courseLine). Tapping it opens My course.
   - My course (#course): the course name and description, a Your progress box (the stage bar and
     the count at each stage), then the course's positions in course order (my_course_positions(): by
     their unrounded difficulty, which stays private), as a report table: stage ring, title, games, % won,
     and + for more (theme, stage and Play). First 12, then "Show all".
     v9.1: the same screen for any course, opened by its name on the Courses page (view), with Do this course.
   - v9.2: a heart on a course (setHeart(), heart_course()) in place of Do this course: any number of courses, each
     with a tile in My endgames (heartedCourses(); the tile is js/controls.js courseTile()), and Recommended picks
     from all of them (recCourse(): the one it came from). Progress on each course is kept.
   - Stage bar: the five stages of the tile ring (js/favourites.js stageOf), darkest green first:
     Mastered, Winning, Learning, Started, New.
   - The result screen after a training game in your course: a course card (endCourseCard), with
     "[title] just mastered" when that game made it Mastered.
   - Signed out: no course line on the Recommended tile (it's always Ladder mate signed out) and no
     course card; courses and their progress are kept on the account. */

import { returnFocus } from "./focus.js";
import { $ } from "./dom.js";
import { G } from "./state.js";
import { rest, signedIn } from "./account.js";
import { SB_URL, SB_KEY } from "./today.js";
import { stageOf } from "./favourites.js";
import { progressRing, levelName } from "./level.js";
import { openGameFrom } from "./rpnav.js";   // v7.1: a game's review from an open row
import { isTrainingId, known, key } from "./train-core.js";
import { settled } from "./cloud.js";
import { recNow, recDone, recToday, refreshRecommended } from "./training.js";   // v9.2: the course the recommended position came from
import { miniBoard } from "./controls.js";
import { PIMG } from "./pieces.js";
import { setSharing, heartTap, heartBtn } from "./pcourses.js";   // v8.0: player courses; v9.2: the heart
import { loadFailed } from "./version.js";   // v8.7

const esc = t => String(t == null ? "" : t).replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"})[c]);
// In the bar's order, darkest first; i is the stage index of js/favourites.js stageOf (0 New … 4 Mastered)
const BAR = [[4, "Mastered"], [3, "Winning"], [2, "Learning"], [1, "Started"], [0, "New"]];
const SHOW_FIRST = 12;

let guest = null;             // v9.1: signed out, the playendgames+ courses for the Courses page only
// v9.2: the last list is kept in this browser ("pe-courses"), so My endgames' course tiles are there at once
const KEEP = "pe-courses";
const kept = () => { try { const d = JSON.parse(localStorage.getItem(KEEP) || "null"); return d && Array.isArray(d.courses) ? d : null; } catch (e) { return null; } };
document.addEventListener("pe-signed-out", () => { data = null; rows.clear(); try { localStorage.removeItem(KEEP); } catch (e) {} });
let data = null;              // my_courses(): {current, courses: [{id, name, description, status, level, positions, stages}]}
const rows = new Map();       // course ID → my_course_positions() rows, in course order
let playHook = null;          // set by js/controls.js: start a game from a position
export function onPlay(f){ playHook = f; }
// v8.0 (js/pcourses.js): start a game; a position's code for its pieces (tries saved against it); the course changed
export const playFen = (fen, p) => { if (playHook) playHook(fen, p); };   // p (v8.9.1): {fen, id, title, course}
export const knowId = (fen, id) => { if (fen && id) known.set(key(fen), id); };
export const courseChanged = () => { if (onChange) onChange(); };

export async function call(fn, body = {}){
  if (signedIn()) return rest("rpc/" + fn, {method: "POST", body});
  const r = await fetch(SB_URL + "/rest/v1/rpc/" + fn, {method: "POST", body: JSON.stringify(body),
    headers: {apikey: SB_KEY, Authorization: "Bearer " + SB_KEY, "Content-Type": "application/json"}});
  if (!r.ok) throw new Error("Error " + r.status);
  return r.json();
}
// The courses and which is yours (when My endgames opens, and after a game)
export function refreshCourses(then){
  // Signed out: no course line (Recommended is always Ladder mate, and a course needs an account), so no call
  if (!signedIn()) { data = null; if (then) then(); return Promise.resolve(); }
  return call("my_courses").then(d => { if (d && Array.isArray(d.courses)) { data = d; try { localStorage.setItem(KEEP, JSON.stringify(d)); } catch (e) {} } })
    .catch(() => {})   // offline, or a database from before v6.16: no course line
    .then(() => { if (then) then(); });
}
// v9.1: the Courses page's list: yours to choose from (signed in), or the playendgames+ ones signed out
export async function loadCourses(){
  if (signedIn()) { guest = null; await refreshCourses(); return data; }
  try { const d = await call("my_courses"); if (d && Array.isArray(d.courses)) guest = {current: null, courses: d.courses}; } catch (e) {}
  return guest;
}
export const courseList = () => (signedIn() ? data : guest);
export const cachedRows = id => rows.get(id) || null;
export const ownCourses = () => data ? data.courses.some(c => c.mine) : null;   // v8.3: null: not known yet
export const currentCourse = () => data ? data.courses.find(c => c.id === data.current) || null : null;
/* v9.2: hearts on courses. A hearted course has a tile in My endgames, and Recommended picks from all of them
   (with none, from King and pawn beginner). A database from before v9.2 sends no 'hearted': the course you're doing */
export const isHearted = id => { const c = data && data.courses.find(x => x.id === id); return !!c && ("hearted" in c ? !!c.hearted : data.current === id); };
export function heartedCourses(){
  if (!data && signedIn()) data = kept();
  return !data || !signedIn() ? [] : data.courses.filter(c => c.hearted).sort((a, b) => String(b.hearted_at || "~").localeCompare(String(a.hearted_at || "~")));
}
// The course the recommended position came from (none today, or not known: the one hearted last)
export function recCourse(){
  const r = recNow();
  return (r && r.course && data && data.courses.find(c => c.id === r.course)) || currentCourse();
}
// v6.20: the name of the course a training position is in, from the courses' rows loaded so far (the game
// screen's heading); null if not known. fromCurrent: the Recommended tile's position is in your course
export function courseNameOf(fen, fromCurrent){
  const k = key(fen);
  for (const [id, list] of rows) if (list.some(r => key(r.fen) === k)) { const c = data && data.courses.find(x => x.id === id); if (c) return c.name; }
  const cur = recCourse();
  return fromCurrent && cur ? cur.name : null;
}
export async function loadRows(id){
  try {
    const r = await call("my_course_positions", {p_course: id});
    if (Array.isArray(r)) {
      rows.set(id, r);
      // v6.17.1: tell the app these pieces are these training positions, so a game played from My course
      // (or the same pieces from anywhere) is saved against the course position, at master strength
      // v9.1: only for the course you're doing: the Courses page loads them all, and Play there says which it is
      if (data && data.current === id) for (const x of r) known.set(key(x.fen), x.id);
    }
  } catch (e) {}
  return rows.get(id) || [];
}
// stages as the bar counts them, from a course's rows: [mastered, winning, learning, started, new]
const countRows = list => BAR.map(([i]) => list.filter(r => stageOf(r) === i).length);

/* The stage bar: one segment per stage with any positions, its width its share of the course */
export function stageBar(stages, total, cls = ""){
  const n = total || 1;
  const say = BAR.map(([, nm], j) => nm + " " + (stages[j] || 0)).join(", ");
  const segs = BAR.map(([i], j) => stages[j] ? `<i class="cs${i}" style="width:${(100 * stages[j] / n).toFixed(2)}%"></i>` : "").join("");
  return `<span class="sbar ${cls}" role="img" aria-label="${esc(say)}">${segs}</span>`;
}
const masteredLine = c => `<b>${c.stages[0] || 0}</b> mastered of ${c.positions}`;
export const courseById = id => (courseList() || {courses: []}).courses.find(c => c.id === id) || null;

/* The course line on the Recommended tile (inside the tile's button, so a role="button" span).
   v7.3: a button of its own: "MY TRAINING" ("MY COURSE" again from v8.2) over the course name (up to two lines), a round blue ›,
   and the stage bar; no "n mastered of N" line and no level pill */
export function courseLine(){
  const c = recCourse();   // v9.2: the course this position came from
  if (!c) return "";
  return `<span class="crs-l" role="button" tabindex="0" data-course="1" aria-label="My course: ${esc(c.name)}, ${c.stages[0] || 0} mastered of ${c.positions}. Open My course">`
    + `<span class="crs-h"><span class="crs-t"><span class="crs-k">MY COURSE</span><span class="crs-n">${esc(c.name)}</span></span>`
    + `<span class="crs-a" aria-hidden="true"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M9 5l7 7-7 7"/></svg></span></span>`
    + stageBar(c.stages, c.positions) + `</span>`;
}

/* ---------- My course ---------- */
let all = false, openRow = null, courseFrom = null, scrolled = 0;
// The course showing (v9.2: always a given one): {id, c: its details if it isn't in the list, from: "courses" over
// the Courses page, else My endgames (its tile, the Recommended strip) or the result screen, keep: back from a game}
let view = null;
const shownCourse = () => !view ? recCourse() : courseById(view.id) || view.c || null;
// v7.1: your games at the open row's position (js/reports.js gamesAt), and whether all of them show
const rowGames = new Map(); let allGames = false;
const SHOW_GAMES = 5;
function gamesHtml(id){
  const g = rowGames.get(id);
  if (!g || !g.list.length) return "";
  const show = allGames ? g.list : g.list.slice(0, SHOW_GAMES);
  return `<p class="crs-glab">YOUR GAMES · ${g.list.length}</p><div class="crs-games">${show.map(g.line).join("")}`   // v8.1: the label
    + (g.list.length > SHOW_GAMES && !allGames ? `<button type="button" class="gl-all crs-gall">Show all ${g.list.length} games</button>` : "") + `</div>`;
}
function loadGames(id){
  if (!signedIn() || PE_TEST_C()) return;
  import("./reports.js").catch(e => { loadFailed(); throw e; }).then(m => m.gamesAt(id).then(list => {   // v8.7: says so if it can't load
    rowGames.set(id, {list, line: m.gameLineHtml});
    if (openRow === id && $("#course").classList.contains("show")) { const c = shownCourse(); drawCourse(c, rows.get(c.id)); }
  })).catch(() => {});
}
const PE_TEST_C = () => typeof PE_TEST !== "undefined" && PE_TEST;
export async function openCourse(v){
  if (!(v && v.id)) { const r = recCourse(); v = r ? {id: r.id} : null; }
  view = v;
  courseFrom = document.activeElement;
  rowGames.clear();
  if (!(v && v.keep)) { all = false; openRow = null; allGames = false; scrolled = 0; }   // v9.2: back from a game, as it was left
  const c = shownCourse(), me = view;
  $("#crs-pcm").textContent = "";
  drawCourse(c, rows.get(c && c.id) || null);
  $("#course").classList.toggle("over", !!view && view.from === "courses");   // above the Courses page
  $("#course").classList.add("show"); $("#course").scrollTop = scrolled;
  $("#crs-x").focus({preventScroll: true});
  if (openRow) loadGames(openRow);
  if (v && v.keep) await settled();   // the game just played is saved first
  await loadCourses();
  const d = shownCourse(), l = d ? await loadRows(d.id) : [];
  if (view === me && $("#course").classList.contains("show")) drawCourse(d, l);
}
export function closeCourse(){
  const v = view, b = v && !(courseFrom && courseFrom.isConnected) && $(v.from === "courses" ? `#pcs-list [data-name="${CSS.escape(v.id)}"]` : `#pick-grid [data-ctile="${CSS.escape(v.id)}"]`);
  $("#course").classList.remove("show"); view = null;
  if (b) { returnFocus(b); return; }
  if (courseFrom && courseFrom.isConnected) returnFocus(courseFrom);
}
function drawCourse(c, list){
  $("#crs-name").textContent = c ? c.name : "My course";
  $("#crs-heart").hidden = !c || !(isHearted(c.id) || (c.positions > 0 && c.status !== "hidden"));
  if (!c) {
    $("#crs-meta").textContent = "";
    $("#crs-prog").innerHTML = `<p class="crs-note">Couldn’t load your course. Check you’re online and try again.</p>`;
    $("#crs-tab").innerHTML = ""; return;
  }
  const games = list ? list.reduce((s, r) => s + (r.tries || 0), 0) : null;
  $("#crs-meta").textContent = [levelName(c.level), c.positions + (c.positions === 1 ? " position" : " positions"),
    games === null ? "" : games + (games === 1 ? " game" : " games")].filter(Boolean).join(" · ");
  const ds = $("#crs-desc"); ds.textContent = c.description || ""; ds.hidden = !c.description;   // v8.6: the course's description
  const now = signedIn() && isHearted(c.id);
  heartBtn($("#crs-heart"), now, c.name);   // v9.2: in place of Do this course
  // v8.0: another player's course: who made it, and whether you share your progress with them. v8.3: nothing on your own
  const pl = $("#crs-pc");
  pl.hidden = c.kind !== "player" || !!c.mine;
  pl.innerHTML = pl.hidden ? "" : !now ? `<span>by ${esc(c.by || "a player")}</span>` : `<span>by ${esc(c.by || "a player")} · ${c.share ? "Sharing your progress" : "Not sharing your progress"}</span><button type="button" class="crs-chg" id="crs-shr" aria-pressed="${!!c.share}">${c.share ? "Stop sharing" : "Share"}</button>`;
  const st = list ? countRows(list) : c.stages, n = list ? list.length : c.positions;
  $("#crs-prog").innerHTML = `<div class="crs-ph"><span class="crs-lab">YOUR PROGRESS</span><span class="crs-mm">${masteredLine({stages: st, positions: n})}</span></div>`
    + stageBar(st, n, "big")
    + `<div class="crs-key">${BAR.map(([i, nm], j) => `<span><b>${st[j] || 0}</b><span><i class="cs${i}"></i>${nm}</span></span>`).join("")}</div>`
    + (signedIn() ? "" : `<p class="crs-note">Sign in to keep your progress on the course.</p>`);
  if (!list) { $("#crs-tab").innerHTML = `<p class="crs-note">Loading the positions…</p>`; return; }
  if (!list.length) { $("#crs-tab").innerHTML = `<p class="crs-note">${c.status === "hidden" ? "This course has been hidden by playendgames+." : c.positions ? "Couldn’t load the positions. Check you’re online and try again." : "No positions in this course yet."}</p>`; return; }
  const show = all ? list : list.slice(0, SHOW_FIRST);
  $("#crs-tab").innerHTML = `<div class="crs-hd"><span>ENDGAME</span><span>#</span><span></span></div>`   // v7.0: no % won column
    + show.map(r => {
      const s = stageOf(r), open = openRow === r.id;
      return `<div class="crs-r${open ? " open" : ""}"><div class="crs-row crs-row2"><button type="button" class="crs-op" data-row="${esc(r.id)}" aria-expanded="${open}" aria-label="${esc(r.title || r.id)}, ${r.tries ? r.tries + (r.tries === 1 ? " game" : " games") : "not played yet"}: ${open ? "hide" : "show"} the board">${progressRing(s)}<span class="crs-tt">${esc(r.title || r.id)}</span>`
        + `<span class="crs-g">${r.tries ? r.tries : "–"}</span></button>`
        // v9.2: ▶ straight to the game (it was +); the rest of the row opens the board and your games there
        + `<button type="button" class="crs-more crs-go" data-play="${esc(r.fen)}" data-pid="${esc(r.id)}" aria-label="Play ${esc(r.title || r.id)}">${GO}</button></div>`
        // v6.18: the position's board (three quarters of the game board) and Play beside it; no text
        // v8.1: the open area (board, Play and your games) shaded as one block under its row
        + (open ? `<div class="crs-drawer"><div class="crs-det">${boardHtml(r.fen, r.title || r.id)}`
          + `<button type="button" class="crs-play" data-play="${esc(r.fen)}" data-pid="${esc(r.id)}"><svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>Play</button></div>` + gamesHtml(r.id) + `</div>` : "")
        + `</div>`;
    }).join("")
    + (list.length > SHOW_FIRST && !all ? `<button type="button" class="crs-all" id="crs-all">Show all ${list.length} positions</button>` : "");
}
const GO = `<span class="crs-pl" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z"/></svg></span>`;
export const PLUS = `<span class="crs-pl" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg></span>`;
export const MINUS = `<span class="crs-pl" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M5 12h14"/></svg></span>`;   // v6.18: while open
// v6.18: a position's board, as My endgames tiles draw theirs (light and dark squares, the piece images)
export function boardHtml(fen, title){
  let h = "", sq = 0;
  for (const ch of String(fen).split(" ")[0].replace(/\//g, "")) {
    const n = /\d/.test(ch) ? +ch : 1;
    for (let i = 0; i < n; i++, sq++) {
      const img = /\d/.test(ch) ? "" : `<img src="${PIMG[(ch === ch.toUpperCase() ? "w" : "b") + ch.toLowerCase()]}" alt="">`;
      h += `<i class="${(Math.floor(sq / 8) + sq) % 2 ? "d" : "l"}">${img}</i>`;
    }
  }
  return `<span class="crs-bd" role="img" aria-label="The position: ${esc(title)}">${h}</span>`;
}

/* ---------- a course's heart (v9.2, in place of Do this course; the taps are js/pcourses.js heartTap) ---------- */
let busy = false;
// Resolves with {} once it's done, {say} if it couldn't be, or {swap: {id, name}}: a Free player already has that
// shared course (one at a time), so ask, then call again with swap
export async function setHeart(id, on, swap){
  if (!signedIn()) return {say: "Sign in to add courses to My endgames: the account button on the start screen."};
  const c = data && data.courses.find(x => x.id === id);
  if (busy) return {busy: true};   // v9.5.1: not when it isn't in the list: another player's course is only in my_courses once it has been hearted
  busy = true;
  const was = c ? [c.hearted, c.hearted_at] : [], put = (h, at) => { if (!c) return; c.hearted = h; c.hearted_at = at; document.dispatchEvent(new Event("pe-course")); };
  put(on, on ? new Date().toISOString() : null);   // the hearts follow straight away
  let r = null;
  try { r = await rest("rpc/heart_course", {method: "POST", body: {p_course: id, p_on: on, p_swap: !!swap}}); } catch (e) {}
  busy = false;
  if (r && r.hearted === on) { if (!c) await refreshCourses(); if (onChange) onChange(); return {}; }   // My endgames and Recommended follow
  put(...was);
  return r && r.swap ? {swap: r.swap} : {say: "Couldn’t change that. Check you’re online and try again."};
}
let onChange = null;
export function onCourseChange(f){ onChange = f; }

/* ---------- the result screen (v9.3): the next recommended game, after every game ----------
   In place of the course card (the look: "playendgames+ next recommended game mock-up"). Signed in only. A tap plays
   it, as the Recommended tile does; once they're all played, a thank you. "Just mastered" is beside the reason */
let gen = 0, nextHook = null;
export function onNextGame(fn){ nextHook = fn; }   // js/controls.js: start it
export async function endCourseCard(){
  const box = $("#end-course"), jm = $("#endj"); if (!box) return;
  const me = ++gen;
  box.hidden = true; box.innerHTML = ""; jm.hidden = true;
  if (!signedIn()) return;
  const id = G.idOf && G.fen0 ? G.idOf(G.fen0) : null, at = G.courseAt, was = recNow();
  // its stage before this game: from any course's positions already fetched, or the Recommended tile (unknown: no "Just mastered")
  const before = [...rows.values()].flat().find(r => r.id === id) || (was && was.id === id ? was : null);
  await settled();   // saved first, so it isn't offered again
  await Promise.all([refreshRecommended(), refreshCourses()]);
  if (id && recNow() && recNow().id === id) await refreshRecommended();   // that answer was from before it was saved
  if (me !== gen) return;
  const r = recNow(), t = recToday();
  if (r && r.id !== id) {
    const c = recCourse(), count = t ? `${t.played} of ${t.total}` : "";
    box.innerHTML = `<button type="button" class="nx" id="end-next" aria-label="Play the next recommended game: ${esc(r.title)}${c ? ", from " + esc(c.name) : ""}${t ? ". " + count + " recommended games played today" : ""}">`
      + `<span class="nx-r">${miniBoard(r.fen)}<span class="nx-m">${c ? `<span class="nx-c">${esc(c.name)}</span>` : ""}<span class="nx-t">${esc(r.title)}</span>${c ? stageBar(c.stages || [], c.positions) + `<span class="nx-s">${(c.stages || [])[0] || 0} of ${c.positions} mastered</span>` : ""}</span>`
      + `<span class="nx-p" aria-hidden="true"><svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z"/></svg></span></span>`
      + (t ? `<span class="nx-n"><b>${count}</b> recommended games played today</span>` : "") + `</button>`;
    box.hidden = false;
  } else if (recDone() && t && t.played > 0) {
    box.innerHTML = `<div class="nx nx-d"><span class="nx-k" aria-hidden="true"><svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></span><p>Great work, you’ve played all today’s recommended games</p></div>`;
    box.hidden = false;
  }
  // Just mastered: a position in one of your courses (the one it was played from first)
  if (!id || !before || stageOf(before) === 4) return;
  const l = heartedCourses(), cur = currentCourse(), mine = (l.length ? [...l] : cur ? [cur] : []).sort((a, b) => (b.id === at) - (a.id === at));
  if (!isTrainingId(id) && !mine.some(c => c.kind === "player")) return;
  for (const c of mine) {
    const now = (await loadRows(c.id)).find(y => y.id === id);
    if (me !== gen) return;
    if (now) { jm.hidden = stageOf(now) !== 4; return; }
  }
}

// Escape (js/controls.js asks first): closes a course's page; true if it closed it
export function escCourses(){
  if ($("#course").classList.contains("show")) { closeCourse(); return true; }
  return false;
}
export function initCourses(){
  $("#crs-x").addEventListener("click", closeCourse);
  $("#crs-heart").addEventListener("click", () => { const c = shownCourse(); if (c) heartTap(c, t => { $("#crs-pcm").textContent = t; }); });   // v9.2
  $("#course").addEventListener("scroll", () => { if ($("#course").classList.contains("show")) scrolled = $("#course").scrollTop; });
  document.addEventListener("pe-course", () => { if ($("#course").classList.contains("show")) { const c = shownCourse(); drawCourse(c, rows.get(c && c.id) || null); } });
  $("#crs-tab").addEventListener("click", e => {
    const m = e.target.closest("[data-row]");
    if (m) {
      openRow = openRow === m.dataset.row ? null : m.dataset.row; allGames = false;
      const c = shownCourse(); drawCourse(c, rows.get(c.id));
      if (openRow) loadGames(openRow);   // v7.1: the games under the board
      return;
    }
    const gl = e.target.closest(".row.gl"); if (gl) { openGameFrom(gl.dataset.key); return; }   // v7.1: the game review
    if (e.target.closest(".crs-gall")) { allGames = true; const c = shownCourse(); drawCourse(c, rows.get(c.id)); return; }
    if (e.target.closest("#crs-all")) { all = true; const c = shownCourse(); drawCourse(c, rows.get(c.id)); return; }
    const p = e.target.closest("[data-play]");
    if (p && playHook) {
      const c = shownCourse(), list = (c && rows.get(c.id)) || [], r = list.find(x => x.id === p.dataset.pid);
      // v9.2: the corner button comes back to this screen, where it was, and from there to where it was opened from
      if (c) G.backCourse = {id: c.id, c, from: view && view.from, keep: true};
      playHook(p.dataset.play, r ? {fen: r.fen, id: r.id, title: r.title, course: c.name, courseId: c.id, from: "course"} : null);   // v8.9.1: this copy, by its code
    }
  });
  // v8.0: My course's line for another player's course: share your progress with its maker
  $("#crs-pc").addEventListener("click", async e => {
    const c = shownCourse(); if (!c) return;
    if (e.target.closest("#crs-shr")) {
      const on = !c.share;
      if (on) { let n = ""; try { n = localStorage.getItem("pe-pname") || ""; } catch (x) {} if (!n) { $("#crs-pcm").textContent = "Set a public name first: tap your avatar on the start screen, then your name."; return; } }
      try { await setSharing(c.id, on); c.share = on; $("#crs-pcm").textContent = on ? "Sharing your progress with " + (c.by || "the maker") : "Your progress isn’t shared"; drawCourse(c, rows.get(c.id) || null); }
      catch (x) { $("#crs-pcm").textContent = "Couldn’t change that. Check you’re online and try again."; }
    }
  });
  $("#end-course").addEventListener("click", e => { const r = recNow(); if (e.target.closest("#end-next") && r && nextHook) nextHook(r.fen); });   // v9.3
}
