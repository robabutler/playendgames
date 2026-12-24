/* playendgames+ – js/courses.js (from v6.16)
   Courses for players (Rob's v6.16 list, from the mock-up "My endgames: choose a course").
   One of the app's script files (modules): what it uses from the others is listed below.

   - Every player is on a course: the one they chose (profiles.training_course), or King and pawn
     beginner. The database decides (my_courses(): Live courses only, admins too from v6.17; and which is yours).
   - The Recommended tile in My endgames shows your course under the position: its name, a stage bar
     and "12 mastered of 60" (courseLine). Tapping it opens My course.
   - My course (#course): the course name, "Change course ›", a Your progress box (the stage bar and
     the count at each stage), then the course's positions in course order (my_course_positions(): by
     their unrounded difficulty, which stays private), as a report table: stage ring, title, games, % won,
     and + for more (theme, stage and Play). First 12, then "Show all".
   - Change course (#courses): one card per course you can choose; tapping one makes it yours
     (set_my_course()). Progress on each course is kept.
   - Stage bar: the five stages of the tile ring (js/favourites.js stageOf), darkest green first:
     Mastered, Winning, Learning, Started, New.
   - The result screen after a training game in your course: a course card (endCourseCard), with
     "[title] just mastered" when that game made it Mastered.
   - Signed out: no course line on the Recommended tile (it's always Ladder mate signed out) and no
     course card; courses and their progress are kept on the account. */

import { returnFocus } from "./focus.js";
import { $ } from "./dom.js";
import { G } from "./state.js";
import { rest, signedIn, proOrAdmin } from "./account.js";
import { SB_URL, SB_KEY } from "./today.js";
import { stageOf } from "./favourites.js";
import { progressRing, levelName } from "./level.js";
import { openGameFrom } from "./rpnav.js";   // v7.1: a game's review from an open row
import { isTrainingId, known, key } from "./train-core.js";
import { settled } from "./cloud.js";
import { PIMG } from "./pieces.js";
import { setSharing, STATUS } from "./pcourses.js";   // v8.0: player courses
import { loadFailed } from "./version.js";   // v8.7

const esc = t => String(t == null ? "" : t).replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"})[c]);
// In the bar's order, darkest first; i is the stage index of js/favourites.js stageOf (0 New … 4 Mastered)
const BAR = [[4, "Mastered"], [3, "Winning"], [2, "Learning"], [1, "Started"], [0, "New"]];
const SHOW_FIRST = 12;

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
  return call("my_courses").then(d => { if (d && Array.isArray(d.courses)) data = d; })
    .catch(() => {})   // offline, or a database from before v6.16: no course line
    .then(() => { if (then) then(); });
}
const isOwn = c => c.kind === "player" && !!c.mine;
export const ownCourses = () => data ? data.courses.some(c => c.mine) : null;   // v8.3: null: not known yet
export const currentCourse = () => data ? data.courses.find(c => c.id === data.current) || null : null;
// v6.20: the name of the course a training position is in, from the courses' rows loaded so far (the game
// screen's heading); null if not known. fromCurrent: the Recommended tile's position is in your course
export function courseNameOf(fen, fromCurrent){
  const k = key(fen);
  for (const [id, list] of rows) if (list.some(r => key(r.fen) === k)) { const c = data && data.courses.find(x => x.id === id); if (c) return c.name; }
  const cur = currentCourse();
  return fromCurrent && cur ? cur.name : null;
}
async function loadRows(id){
  try {
    const r = await call("my_course_positions", {p_course: id});
    if (Array.isArray(r)) {
      rows.set(id, r);
      // v6.17.1: tell the app these pieces are these training positions, so a game played from My course
      // (or the same pieces from anywhere) is saved against the course position, at master strength
      for (const x of r) known.set(key(x.fen), x.id);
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

/* The course line on the Recommended tile (inside the tile's button, so a role="button" span).
   v7.3: a button of its own: "MY TRAINING" ("MY COURSE" again from v8.2) over the course name (up to two lines), a round blue ›,
   and the stage bar; no "n mastered of N" line and no level pill */
export function courseLine(){
  const c = currentCourse();
  if (!c) return "";
  return `<span class="crs-l" role="button" tabindex="0" data-course="1" aria-label="My course: ${esc(c.name)}, ${c.stages[0] || 0} mastered of ${c.positions}. Open My course">`
    + `<span class="crs-h"><span class="crs-t"><span class="crs-k">MY COURSE</span><span class="crs-n">${esc(c.name)}</span></span>`
    + `<span class="crs-a" aria-hidden="true"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M9 5l7 7-7 7"/></svg></span></span>`
    + stageBar(c.stages, c.positions) + `</span>`;
}

/* ---------- My course ---------- */
let all = false, openRow = null, courseFrom = null;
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
    if (openRow === id && $("#course").classList.contains("show")) { const c = currentCourse(); drawCourse(c, rows.get(c.id)); }
  })).catch(() => {});
}
const PE_TEST_C = () => typeof PE_TEST !== "undefined" && PE_TEST;
export async function openCourse(){
  courseFrom = document.activeElement;
  all = false; openRow = null; allGames = false; rowGames.clear();
  const c = currentCourse();
  drawCourse(c, rows.get(c && c.id) || null);
  $("#course").classList.add("show"); $("#course").scrollTop = 0;
  $("#crs-x").focus({preventScroll: true});
  await refreshCourses();
  const d = currentCourse();
  drawCourse(d, d ? await loadRows(d.id) : []);
}
export function closeCourse(){
  $("#course").classList.remove("show");
  if (courseFrom && courseFrom.isConnected) returnFocus(courseFrom);
}
function drawCourse(c, list){
  $("#crs-name").textContent = c ? c.name : "My course";
  if (!c) {
    $("#crs-meta").textContent = "";
    $("#crs-prog").innerHTML = `<p class="crs-note">Couldn’t load your course. Check you’re online and try again.</p>`;
    $("#crs-tab").innerHTML = ""; return;
  }
  const games = list ? list.reduce((s, r) => s + (r.tries || 0), 0) : null;
  $("#crs-meta").textContent = [levelName(c.level), c.positions + (c.positions === 1 ? " position" : " positions"),
    games === null ? "" : games + (games === 1 ? " game" : " games")].filter(Boolean).join(" · ");
  const ds = $("#crs-desc"); ds.textContent = c.description || ""; ds.hidden = !c.description;   // v8.6: the course's description
  // v8.0: another player's course: who made it, and whether you share your progress with them. v8.3: nothing on your own
  const pl = $("#crs-pc");
  pl.hidden = c.kind !== "player" || !!c.mine;
  pl.innerHTML = pl.hidden ? "" : `<span>by ${esc(c.by || "a player")} · ${c.share ? "Sharing your progress" : "Not sharing your progress"}</span><button type="button" class="crs-chg" id="crs-shr" aria-pressed="${!!c.share}">${c.share ? "Stop sharing" : "Share"}</button>`;
  const st = list ? countRows(list) : c.stages, n = list ? list.length : c.positions;
  $("#crs-prog").innerHTML = `<div class="crs-ph"><span class="crs-lab">YOUR PROGRESS</span><span class="crs-mm">${masteredLine({stages: st, positions: n})}</span></div>`
    + stageBar(st, n, "big")
    + `<div class="crs-key">${BAR.map(([i, nm], j) => `<span><b>${st[j] || 0}</b><span><i class="cs${i}"></i>${nm}</span></span>`).join("")}</div>`
    + (signedIn() ? "" : `<p class="crs-note">Sign in to keep your progress on the course.</p>`);
  if (!list) { $("#crs-tab").innerHTML = `<p class="crs-note">Loading the positions…</p>`; return; }
  if (!list.length) { $("#crs-tab").innerHTML = `<p class="crs-note">No positions in this course yet.</p>`; return; }
  const show = all ? list : list.slice(0, SHOW_FIRST);
  $("#crs-tab").innerHTML = `<div class="crs-hd"><span>ENDGAME</span><span>#</span><span></span></div>`   // v7.0: no % won column
    + show.map(r => {
      const s = stageOf(r), open = openRow === r.id;
      return `<div class="crs-r${open ? " open" : ""}"><div class="crs-row">${progressRing(s)}<span class="crs-tt">${esc(r.title || r.id)}</span>`
        + `<span class="crs-g">${r.tries ? r.tries : "–"}</span>`
        + `<button type="button" class="crs-more" data-row="${esc(r.id)}" aria-expanded="${open}" aria-label="${esc(r.title || r.id)}${open ? ": hide the board" : ": show the board"}">${open ? MINUS : PLUS}</button></div>`
        // v6.18: the position's board (three quarters of the game board) and Play beside it; no text
        // v8.1: the open area (board, Play and your games) shaded as one block under its row
        + (open ? `<div class="crs-drawer"><div class="crs-det">${boardHtml(r.fen, r.title || r.id)}`
          + `<button type="button" class="crs-play" data-play="${esc(r.fen)}" data-pid="${esc(r.id)}"><svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>Play</button></div>` + gamesHtml(r.id) + `</div>` : "")
        + `</div>`;
    }).join("")
    + (list.length > SHOW_FIRST && !all ? `<button type="button" class="crs-all" id="crs-all">Show all ${list.length} positions</button>` : "");
}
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

/* ---------- Change course ---------- */
let busy = false;
export function openCourses(){
  drawCourses();
  $("#courses").classList.add("show"); $("#courses").scrollTop = 0;
  $("#crss-x").focus({preventScroll: true});
}
async function closeCourses(){
  $("#courses").classList.remove("show");
  returnFocus($("#crs-chg"));
  if ($("#course").classList.contains("show")) {   // the course may have changed: My course shows the new one
    all = false; openRow = null;
    const c = currentCourse(); drawCourse(c, rows.get(c && c.id) || null);
    if (c) drawCourse(c, await loadRows(c.id));
  }
}
function drawCourses(msg){
  const list = data ? data.courses : [];
  $("#crss-msg").textContent = msg || (signedIn() ? "" : "Sign in to choose a course. Your progress is kept on your account.");
  const card = c => {
    const on = data.current === c.id, doing = on ? `<span class="cc-doing">Doing</span>` : "";   // v8.3: on your own, under the Private / Shared pill
    return `<button type="button" class="crs-card${on ? " on" : ""}" data-pick="${esc(c.id)}" aria-pressed="${on}"${signedIn() ? "" : " disabled"}>`
      + `<span class="cc-top"><span class="cc-n">${esc(c.name)}</span>${isOwn(c) ? `<span class="pc-st ${esc(c.status)}">${STATUS(c.status)}</span>` : doing}</span>`
      + `<span class="cc-sub">${c.kind === "player" && !c.mine && c.by ? `<span>by ${esc(c.by)}</span>` : ""}`
      + `${c.level ? `<span class="lvl lvl-${esc(c.level)}">${esc(levelName(c.level))}</span>` : ""}<span>${c.positions} position${c.positions === 1 ? "" : "s"}</span>${isOwn(c) ? doing : ""}</span>`
      + (c.description ? `<span class="cc-d">${esc(c.description)}</span>` : "")
      + stageBar(c.stages, c.positions)
      + `<span class="cc-key">${BAR.map(([i, nm], j) => c.stages[j] ? `<span><i class="cs${i}"></i>${nm} <b>${c.stages[j]}</b></span>` : "").join("")}</span>`
      + `</button>`;
  };
  // v8.3: your own first, then courses other players shared with you (only when there are any), then playendgames+
  const off = list.filter(c => c.kind !== "player"), shared = list.filter(c => c.kind === "player" && !c.mine), own = list.filter(isOwn);
  const head = t => `<p class="crs-sec">${t}</p>`;
  $("#crss-list").innerHTML = (own.length ? head("MY COURSES") + own.map(card).join("") : "")
    + (shared.length ? head("SHARED WITH ME") + shared.map(card).join("")
      + (proOrAdmin() ? "" : `<p class="crs-note">Free: one shared course at a time. Pro keeps every shared course you do here, to switch between.</p>`) : "")
    + head("playendgames+ COURSES") + (off.map(card).join("") || `<p class="crs-note">No courses yet.</p>`);
}
async function pick(id){
  if (busy || !signedIn() || !data || data.current === id) return;
  busy = true;
  const was = data.current;
  data.current = id; drawCourses();
  try { await rest("rpc/set_my_course", {method: "POST", body: {p_course: id}}); }
  catch (e) { data.current = was; drawCourses("Couldn’t change the course. Check you’re online and try again."); busy = false; return; }
  busy = false;
  if (onChange) onChange();   // the Recommended tile follows the new course
}
let onChange = null;
export function onCourseChange(f){ onChange = f; }

/* ---------- the result screen (after a training game in your course) ---------- */
let gen = 0;
export async function endCourseCard(){
  const box = $("#end-course"); if (!box) return;
  const me = ++gen;
  box.hidden = true; box.innerHTML = "";
  const id = G.idOf && G.fen0 ? G.idOf(G.fen0) : null;
  const cur0 = currentCourse();
  if (!signedIn() || !id || !(isTrainingId(id) || (cur0 && cur0.kind === "player"))) return;   // v8.0: player courses hold any position
  // its stage before this game, from any course's positions already fetched (unknown: no "just mastered")
  const before = [...rows.values()].flat().find(r => r.id === id) || null;
  await settled();
  await refreshCourses();
  const c = currentCourse();
  if (!c || me !== gen) return;
  const list = await loadRows(c.id);
  const r = list.find(x => x.id === id);
  if (!r || me !== gen) return;   // not in your course
  const st = countRows(list), now = stageOf(r);
  const just = now === 4 && !!before && stageOf(before) !== 4;
  box.innerHTML = `<span class="crs-n">${esc(c.name)}<span class="crs-a" aria-hidden="true">›</span></span>${stageBar(st, list.length, "big")}`
    + `<span class="crs-m">${masteredLine({stages: st, positions: list.length})}${just ? ` · ${esc(r.title)} just mastered` : ""}</span>`;
  box.setAttribute("aria-label", c.name + ": " + st[0] + " mastered of " + list.length + (just ? ", " + r.title + " just mastered" : "") + ". Open My course");
  box.hidden = false;
}

// Escape (js/controls.js asks first): closes Change course, then My course; true if it closed one
export function escCourses(){
  if ($("#courses").classList.contains("show")) { closeCourses(); return true; }
  if ($("#course").classList.contains("show")) { closeCourse(); return true; }
  return false;
}
export function initCourses(){
  $("#crs-x").addEventListener("click", closeCourse);
  $("#crs-chg").addEventListener("click", openCourses);
  $("#crs-tab").addEventListener("click", e => {
    const m = e.target.closest("[data-row]");
    if (m) {
      openRow = openRow === m.dataset.row ? null : m.dataset.row; allGames = false;
      const c = currentCourse(); drawCourse(c, rows.get(c.id));
      if (openRow) loadGames(openRow);   // v7.1: the games under the board
      return;
    }
    const gl = e.target.closest(".row.gl"); if (gl) { openGameFrom(gl.dataset.key); return; }   // v7.1: the game review
    if (e.target.closest(".crs-gall")) { allGames = true; const c = currentCourse(); drawCourse(c, rows.get(c.id)); return; }
    if (e.target.closest("#crs-all")) { all = true; const c = currentCourse(); drawCourse(c, rows.get(c.id)); return; }
    const p = e.target.closest("[data-play]");
    if (p && playHook) { $("#courses").classList.remove("show"); $("#course").classList.remove("show"); const c = currentCourse(), r = ((c && rows.get(c.id)) || []).find(x => x.id === p.dataset.pid);
      playHook(p.dataset.play, r ? {fen: r.fen, id: r.id, title: r.title, course: c.name} : null); }   // v8.9.1: this copy, by its code
  });
  $("#crss-x").addEventListener("click", closeCourses);
  $("#crss-list").addEventListener("click", e => {
    const b = e.target.closest("[data-pick]"); if (b) pick(b.dataset.pick);
  });
  // v8.0: My course's line for another player's course: share your progress with its maker
  $("#crs-pc").addEventListener("click", async e => {
    const c = currentCourse(); if (!c) return;
    if (e.target.closest("#crs-shr")) {
      const on = !c.share;
      if (on) { let n = ""; try { n = localStorage.getItem("pe-pname") || ""; } catch (x) {} if (!n) { $("#crs-pcm").textContent = "Set a public name first: tap your avatar on the start screen, then your name."; return; } }
      try { await setSharing(c.id, on); c.share = on; $("#crs-pcm").textContent = on ? "Sharing your progress with " + (c.by || "the maker") : "Your progress isn’t shared"; drawCourse(c, rows.get(c.id) || null); }
      catch (x) { $("#crs-pcm").textContent = "Couldn’t change that. Check you’re online and try again."; }
    }
  });
  $("#end-course").addEventListener("click", openCourse);
}
