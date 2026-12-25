/* playendgames+ – js/pcourses.js (from v8.0)
   Player courses (Rob's v8.0 list; design doc "playendgames – player courses design"; mock-up "Player courses").
   One of the app's script files (modules): what it uses from the others is listed below.

   - Add to course (#pcadd, a sheet): your courses with a tick where the position is in it, and New course.
     Opened from Set up a position (your own saved position), a favourite tile (your own, daily and training
     positions; never another player's) and the result screen. add_to_course() in the database.
   - Courses (#pcs; My courses until v9.0): every course you can do, see below; its share panel (#pcshare),
     Players page (#pcpl: those who chose to share their progress, course_players(), the rest counted) and
     Add a position (#pcn).
   - Course editor (#pce): name, description and "by" name; the positions in your order (up/down, ×, Sort by
     level, Add positions: #pcn); Share once there are 4 (playendgames.com/?c=C1234567), Stop sharing.
   - The shared course page (#pcp), from a ?c= link: anyone can play its positions; Do this course makes it
     your course (set_my_course(): Free one shared course at a time, Pro and admins a list), then asks
     whether to share your progress with its maker (#pcask: Share / Not now, neither picked; off unless Share).
   - Tips in player courses only show when Tip is tapped (as everywhere from v7.2). */

import { $ } from "./dom.js";
import { rest, signedIn, proOrAdmin, isAdmin } from "./account.js";
import { SB_URL, SB_KEY } from "./today.js";
import { favourites, archive, refreshFavourites, stageOf } from "./favourites.js";
import { progressRing, levelName, tileBadge } from "./level.js";
import { settled } from "./cloud.js";   // v9.1
import { returnFocus } from "./focus.js";
import { tipEmpty, tipStudy } from "./tipfmt.js";   // v8.8
import { stageBar, refreshCourses, currentCourse, knowId, playFen, courseChanged, openCourse, loadCourses, courseList, cachedRows, loadRows, doThis } from "./courses.js";
import { miniBoard, openPick, editOwnPosition, newForCourse, playedLine, ghostBoard, byLevel, SHARE as SHARE_ICON } from "./controls.js";

const esc = t => String(t == null ? "" : t).replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"})[c]);
const NAME_MAX = 30, DESC_MAX = 200, SHARE_MIN = 4;
const KIND = id => /^D/.test(id) ? "Daily" : /^T/.test(id) ? "Training" : "Your position · tap to edit";   // v8.1
export const STATUS = st => st === "shared" ? "Shared" : st === "hidden" ? "Hidden" : "Private";   // v8.1: Private, not Draft
const PENCIL = `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/></svg>`;
const LEVELS = ["beginner", "intermediate", "master", "grandmaster"];
const lvlRank = d => { const i = LEVELS.indexOf(d); return i < 0 ? 9 : i; };
const site = () => location.host || "playendgames.com";
export const courseLink = code => site() + "/?c=" + code;
// A position that may go in a course you make: any daily or training position, or your own position
export const courseable = o => !!o && !!o.id && (/^[DT]\d{7}$/.test(o.id) || (/^U\d{7}$/.test(o.id) && !!o.mine));
const PLUS = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>`;
const UP = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 15l6-6 6 6"/></svg>`;
const DOWN = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>`;
const CROSS = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>`;
const TICK = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>`;
// The course icon (a list with a plus) on favourite tiles and pills
export const COURSE_ICON = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M4 6h11M4 12h11M4 18h7"/><path d="M18 14v6M15 17h6"/></svg>`;
const rpc = (fn, body = {}) => rest("rpc/" + fn, {method: "POST", body});
async function anyone(fn, body){   // signed in or not (the shared page)
  if (signedIn()) return rpc(fn, body);
  const r = await fetch(SB_URL + "/rest/v1/rpc/" + fn, {method: "POST", body: JSON.stringify(body),
    headers: {apikey: SB_KEY, Authorization: "Bearer " + SB_KEY, "Content-Type": "application/json"}});
  if (!r.ok) throw new Error("Error " + r.status);
  return r.json();
}
const sayErr = (e, t) => /needs at least 4/.test(e.message) ? "A course needs at least 4 positions to share."
  : /public name/.test(e.message) ? "Set a public name first: tap your avatar on the start screen, then your name."
  : /1 to 30/.test(e.message) ? "A course name is 1 to 30 characters."
  : /hidden/.test(e.message) ? "This course has been hidden." : t;
const pname = () => { try { return localStorage.getItem("pe-pname") || ""; } catch (e) { return ""; } };
// The stage index of js/favourites.js stageOf (0 New … 4 Mastered) from the database's 0 Mastered … 4 New
const ring = dbStage => progressRing(4 - dbStage);
const stagesOf = (list, f) => [0, 1, 2, 3, 4].map(s => list.filter(x => f(x) === s).length);

let mine = null;   // my_player_courses()
document.addEventListener("pe-signed-out", () => { mine = null; });
async function loadMine(){
  try { const r = await rpc("my_player_courses"); if (Array.isArray(r)) mine = r; } catch (e) {}
  return mine || [];
}
function show(id){ const el = $(id); el.hidden = false; el.classList.add("show"); el.scrollTop = 0; }
function hide(id){ const el = $(id); el.classList.remove("show"); if (el.classList.contains("pc-sheet")) el.hidden = true; }
const isOpen = id => $(id).classList.contains("show");

/* ---------- Add to course (a sheet) ---------- */
let addPos = null, addFrom = null, addBusy = false;
export async function openAddToCourse(o){
  if (!courseable(o)) return;
  addPos = o; addFrom = document.activeElement;
  $("#pcadd-sub").textContent = [o.title || o.id, levelName(o.level)].filter(Boolean).join(" · ");
  $("#pcadd-name").value = ""; $("#pcadd-msg").textContent = "";
  if (!signedIn()) {
    $("#pcadd-list").innerHTML = `<p class="crs-note">Sign in to make courses: the account button on the start screen.</p>`;
    $("#pcadd-newbox").hidden = true;
  } else {
    $("#pcadd-newbox").hidden = false;
    drawAdd(mine);
    drawAdd(await loadMine());
  }
  show("#pcadd"); $("#pcadd-x").focus({preventScroll: true});
}
function drawAdd(list){
  if (!addPos || !signedIn()) return;
  if (!list) { $("#pcadd-list").innerHTML = `<p class="crs-note">Loading your courses…</p>`; return; }
  $("#pcadd-head").hidden = !list.length;
  $("#pcadd-list").innerHTML = list.map(c => {
    const on = (c.ids || []).includes(addPos.id);
    return `<label class="pc-tick${on ? " on" : ""}"><input type="checkbox" data-c="${esc(c.id)}"${on ? " checked" : ""}>`
      + `<span class="pc-tt"><b>${esc(c.name)}</b><span>${c.positions} position${c.positions === 1 ? "" : "s"} · ${STATUS(c.status)}${c.doing ? " · " + c.doing + " doing it" : ""}</span></span>`
      + (on ? `<span class="pc-added">Added</span>` : "") + `</label>`;
  }).join("");
}
async function tickAdd(input){
  if (addBusy) { input.checked = !input.checked; return; }
  addBusy = true;
  const id = input.dataset.c, on = input.checked;
  try {
    await rpc("add_to_course", {p_id: id, p_position: addPos.id, p_add: on});
    await loadMine(); drawAdd(mine);
    $("#pcadd-msg").textContent = on ? "Added" : "Taken out";
  } catch (e) { input.checked = !on; $("#pcadd-msg").textContent = sayErr(e, "Couldn’t change the course. Check you’re online and try again."); }
  addBusy = false;
}
async function createFromSheet(){
  const name = $("#pcadd-name").value.trim();
  if (!name) { $("#pcadd-msg").textContent = "Type a name for the course."; $("#pcadd-name").focus(); return; }
  if (addBusy) return; addBusy = true;
  try {
    const id = await rpc("save_player_course", {p_id: null, p_name: name});
    await rpc("add_to_course", {p_id: id, p_position: addPos.id, p_add: true});
    $("#pcadd-name").value = "";
    await loadMine(); drawAdd(mine);
    $("#pcadd-msg").textContent = "New course made, with this position in it";
  } catch (e) { $("#pcadd-msg").textContent = sayErr(e, "Couldn’t make the course. Check you’re online and try again."); }
  addBusy = false;
}
function closeAdd(){ hide("#pcadd"); if (addFrom && addFrom.isConnected) returnFocus(addFrom); if (isOpen("#pcs")) drawMine(); refreshCourses(courseChanged); }

/* ---------- Courses (v9.1; My courses until v9.0) ----------
   Every course you can do, in one list: MY COURSES (the ones you've made, and New course), SHARED WITH ME,
   playendgames+ COURSES (most games played first). A card (agreed look: "Player courses" canvas, 9b): the name
   (its progress page, js/courses.js openCourse) with a pencil on your own and Share; positions, level and pill;
   a row of boards that scrolls sideways (tap to play) with each one's name and your progress; the + board on
   your own; then the course's line and Do this course. S remembers the order, the scrolling and where you were,
   so going back from a game or another page changes nothing under your thumb. */
const S = {order: null, y: 0, left: {}, at: null, rows: new Map(), loading: false, failed: false};
let pcsFrom = null;
const LV = c => { const i = LEVELS.indexOf(c.level); return i < 0 ? 9 : i; };
const mastered = l => l.filter(r => stageOf(r) === 4).length;
const key4 = f => String(f || "").trim().split(/\s+/).slice(0, 4).join(" ");
// The cards, as one kind of thing: {id, name, own, group: "own" | "shared" | "official", rows (null: not loaded yet), …}
function allCards(){
  const d = courseList(), list = d ? d.courses : [], made = signedIn() ? mine || [] : [], own = new Set(made.map(c => c.id));
  const cards = made.map(c => Object.assign({}, c, {own: true, group: "own", kind: c.official ? "official" : "player", mine: true,
    rows: c.rows || (c.fens || []).map((f, i) => ({id: (c.ids || [])[i], fen: f, title: ""}))}));
  for (const c of list) if (!own.has(c.id) && !c.mine) cards.push(Object.assign({}, c, {own: false, group: c.kind === "player" ? "shared" : "official", rows: cachedRows(c.id)}));
  return cards;
}
const cardOf = id => allCards().find(c => c.id === id) || null;
const RANK = {own: 0, shared: 1, official: 2};
function ordered(){
  const cards = allCards();
  if (!S.order) {
    const at = new Map(cards.map((c, i) => [c.id, i]));
    S.order = [...cards].sort((a, b) => RANK[a.group] - RANK[b.group]
      || (a.group === "official" ? (b.games || 0) - (a.games || 0) || LV(a) - LV(b) || String(a.name).localeCompare(b.name) : 0) || at.get(a.id) - at.get(b.id)).map(c => c.id);
  }
  // a course made or shared since goes in its own section, first
  const pos = c => { const i = S.order.indexOf(c.id); return i < 0 ? -1 : i; };
  return cards.sort((a, b) => RANK[a.group] - RANK[b.group] || pos(a) - pos(b));
}
const editable = r => /^U/.test(r.id) ? "own" : /^T/.test(r.id) && isAdmin() ? "admin" : "";
const pen = (attr, label) => `<button type="button" class="pc-penb" ${attr} aria-label="Edit ${label}" title="Edit">${PENCIL}</button>`;
const FIRST = 5;   // boards drawn at once; the rest as you swipe to them (a course can have 60)
function boardItem(c, r, i){
  const t = r.title || "", e = editable(r), can = e && (e === "admin" || c.own);
  return `<div class="pc-sb" role="listitem" data-at="${i}"><div class="pc-nm"><span class="pc-nt"><i class="pc-num">${i + 1}</i>${t ? " " + esc(t) : ""}</span>`
    + (can ? pen(`data-pen="${i}"`, esc(t || r.id)) : "") + `</div>`
    + `<button type="button" class="pc-sbb" data-play="${i}" aria-label="Position ${i + 1}${t ? ": " + esc(t) : ""}, play">${i < FIRST ? miniBoard(r.fen) : ""}</button>`
    + (signedIn() ? playedLine({tries: r.tries || 0, wins: r.wins || 0, stage: stageOf(r)}) : "") + `</div>`;
}
const addItem = c => `<div class="pc-sb pc-new1" role="listitem"><div class="pc-nm"><span class="pc-nt">Add a position</span></div>`
  + `<button type="button" class="pc-sbb own-b" data-new="${esc(c.id)}" aria-label="Add a position to ${esc(c.name)}">${ghostBoard()}</button><span class="tm st"></span></div>`;
// Your own courses' line about the players doing it opens the Players page
const peopleLink = (c, t) => `<button type="button" class="pc-ppl" data-players="${esc(c.id)}" aria-label="${esc(t)}: players">${esc(t)} ›</button>`;
function lineOf(c){
  const n = c.positions || 0, m = c.rows && signedIn() ? mastered(c.rows) + " mastered of " + n : signedIn() && c.stages ? (c.stages[0] || 0) + " mastered of " + n : "";
  if (!c.own) return esc([c.group === "shared" && c.by ? "by " + c.by : "", m].filter(Boolean).join(" · "));
  if (c.status === "hidden") return "Hidden by playendgames+";
  if (c.official) return c.doing ? peopleLink(c, m + " · " + c.doing + " doing it") : esc(m);
  if (c.status === "shared") return peopleLink(c, `${c.doing || 0} doing it · ${c.sharing || 0} sharing progress`);
  return n >= SHARE_MIN ? "Ready to share" : `Add ${SHARE_MIN - n} more position${SHARE_MIN - n === 1 ? "" : "s"} to share`;
}
// A link to share: yours once it could be shared, and shared or playendgames+ ones made by players (not the admin page's courses)
const sharable = c => /^C\d{7}$/.test(c.id) && c.status !== "hidden" && (!c.own || c.official || c.status === "shared" || (c.positions || 0) >= SHARE_MIN);
function cardHtml(c){
  const n = c.positions || 0, d = courseList(), on = signedIn() && !!d && d.current === c.id;
  const pill = c.group === "shared" ? "" : `<span class="pc-st ${c.kind === "official" ? "shared" : esc(c.status)}">${c.kind === "official" ? "playendgames+" : STATUS(c.status)}</span>`;
  return `<section class="pc-card${on ? " on" : ""}" data-card="${esc(c.id)}" aria-label="${esc(c.name)}">`
    + `<div class="pc-ctop"><button type="button" class="pc-cn" data-name="${esc(c.id)}" aria-label="${esc(c.name)}: your progress">${esc(c.name)}</button>`
    + (c.own ? pen(`data-open="${esc(c.id)}"`, esc(c.name)) : "")
    + (sharable(c) ? `<button type="button" class="pc-shi" data-share="${esc(c.id)}" aria-label="Share ${esc(c.name)}" title="Share">${SHARE_ICON}</button>` : "") + `</div>`
    + `<div class="pc-cmeta"><span>${n} position${n === 1 ? "" : "s"}${c.level ? " · " + esc(levelName(c.level)) : ""}</span>${pill}</div>`
    + `<div class="pc-strip" role="list" data-strip="${esc(c.id)}" aria-label="${esc(c.name)}: positions">`
    + (c.rows ? c.rows.map((r, i) => boardItem(c, r, i)).join("") : n ? `<p class="crs-note">${S.loading ? "Loading the positions…" : "Couldn’t load the positions."}</p>` : `<p class="crs-note">No positions yet.</p>`)
    + (c.own ? addItem(c) : "") + `</div>`
    + `<div class="pc-cbot"><span class="pc-note">${lineOf(c)}</span>`
    + (on ? `<span class="pc-now">Doing</span>` : n && c.status !== "hidden" ? `<button type="button" class="pc-do" data-do="${esc(c.id)}" aria-label="Do this course: ${esc(c.name)}">Do this course</button>` : "") + `</div></section>`;
}
function fillStrip(st){
  const to = Math.ceil((st.scrollLeft + st.clientWidth) / 166) + 3, c = cardOf(st.dataset.strip);
  if (c && c.rows) st.querySelectorAll("[data-play]").forEach(b => { const i = +b.dataset.play; if (i <= to && !b.firstChild && c.rows[i]) b.innerHTML = miniBoard(c.rows[i].fen); });
}
function strips(){ $("#pcs-list").querySelectorAll(".pc-strip").forEach(st => { const x = S.left[st.dataset.strip] || 0; if (st.scrollLeft !== x) st.scrollLeft = x; fillStrip(st); }); }
function drawMine(){
  const box = $("#pcs-list"); if (!box) return;
  // the button, box or board with the focus keeps it through a redraw (by keyboard)
  const a = document.activeElement, had = a && box.contains(a) && a.matches("button") ? [a.closest("[data-card]"), [...a.attributes].find(x => x.name.startsWith("data-"))] : null;
  const cards = ordered(), of = g => cards.filter(c => c.group === g), head = t => `<h3 class="crs-sec">${t}</h3>`;
  const own = of("own"), shared = of("shared"), off = of("official");
  $("#pcs-mine").innerHTML = signedIn() && !mine ? head("MY COURSES") + `<p class="crs-note">${S.loading ? "Loading your courses…" : "Couldn’t load your courses. Check you’re online and try again."}</p>` : own.length ? head("MY COURSES") + own.map(cardHtml).join("") : "";
  $("#pcs-rest").innerHTML = (shared.length ? head("SHARED WITH ME") + shared.map(cardHtml).join("")
      + (proOrAdmin() ? "" : `<p class="crs-note">Free: one shared course at a time. Pro keeps every shared course you do here, to switch between.</p>`) : "")
    + (off.length ? head("playendgames+ COURSES") + off.map(cardHtml).join("") : !courseList() ? `<p class="crs-note">${S.loading ? "Loading the courses…" : "Couldn’t load the courses. Check you’re online and try again."}</p>` : "");
  strips();
  if (had && had[0] && had[1]) { const b = box.querySelector(`[data-card="${had[0].dataset.card}"] [${had[1].name}="${CSS.escape(had[1].value)}"]`); if (b) b.focus({preventScroll: true}); }
}
let loadNo = 0;
async function loadPage(fresh){   // fresh: the page has just been opened, so its order is worked out from what comes in
  const me = ++loadNo; S.loading = true;
  if (signedIn()) $("#pcs-msg").textContent = "";
  await Promise.all([signedIn() ? loadMine() : null, loadCourses()]);
  if (me !== loadNo) return;
  if (fresh) S.order = null;
  if (isOpen("#pcs")) drawMine();
  await Promise.all(allCards().filter(c => !c.own && c.positions).map(c => loadRows(c.id)));
  if (me !== loadNo) return;
  S.loading = false;
  if (isOpen("#pcs")) drawMine();
}
export async function openMyCourses(){
  pcsFrom = document.activeElement;
  Object.assign(S, {order: null, y: 0, left: {}, at: null});
  say(""); $("#pcs-msg").textContent = "";
  S.loading = true; drawMine();
  show("#pcs"); $("#pcs-x").focus({preventScroll: true});
  await loadPage(true);
}
let sayT = 0;
function say(t){ const el = $("#pcs-say"); el.textContent = t || ""; el.classList.toggle("show", !!t); clearTimeout(sayT); if (t) sayT = setTimeout(() => el.classList.remove("show"), 4000); }
// The course and board you were at, back in view (its row too): after a game, another page or the admin page
function toPlace(){
  const pg = $("#pcs"); pg.scrollTop = S.y; strips();
  if (!S.at) return;
  const card = pg.querySelector(`[data-card="${CSS.escape(S.at.id)}"]`); if (!card) return;
  const r = card.getBoundingClientRect();
  if (r.top < 0 || r.top > innerHeight - 160) pg.scrollTop += r.top - 80;
  const st = card.querySelector(".pc-strip"), b = S.at.i != null && st && st.querySelector(S.at.i === "end" ? ".pc-sb:nth-last-child(2)" : `[data-at="${S.at.i}"]`);
  if (b) { const x = b.offsetLeft - st.offsetLeft, w = b.offsetWidth; if (x < st.scrollLeft || x + w > st.scrollLeft + st.clientWidth) st.scrollLeft = Math.max(0, x - 12); S.left[st.dataset.strip] = st.scrollLeft; fillStrip(st); }
}
// Going to the game: every course screen closes inside the card's turn (js/controls.js toBoard)
export function hideCourses(){ ["#pcs", "#pce", "#pcp", "#pcn", "#pcpl", "#pcshare", "#pcbig"].forEach(hide); $("#course").classList.remove("show"); }
// … and the corner button comes back to it, at the same course and board, then with the new result
export function backToCourses(){
  show("#pcs"); drawMine(); toPlace();
  $("#pcs-x").focus({preventScroll: true});
  settled().then(() => loadPage());
}
function playAt(id, i){
  const c = cardOf(id), r = c && c.rows && c.rows[i]; if (!r) return;
  S.at = {id, i};
  playFen(r.fen, {fen: r.fen, id: r.id, title: r.title, course: c.name, from: "courses"});
}
// A course's progress page, from its name (js/courses.js)
function openProgress(id){
  const c = cardOf(id); if (!c) return;
  S.at = {id};
  openCourse({id, c: Object.assign({stages: stagesOf(c.rows || [], r => 4 - stageOf(r))}, c), back: i => { S.at = {id, i}; }});
}
// The pencil on a board: your own position in Set up a position; admins, a training one on the admin page
function editAt(id, i){
  const c = cardOf(id), r = c && c.rows && c.rows[i]; if (!r) return;
  S.at = {id, i};
  if (editable(r) === "admin") {
    try { sessionStorage.setItem("pe-courses-at", JSON.stringify({at: S.at, y: S.y, left: S.left})); } catch (e) {}
    try { history.replaceState(null, "", "#courses"); } catch (e) {}   // the browser's own Back comes here too
    location.href = "admin.html?from=courses#p=" + r.id;
    return;
  }
  editOwnPosition({id: r.id, fen: r.fen, title: r.title, over: true}, () => { drawMine(); toPlace(); loadMine().then(() => { if (isOpen("#pcs")) { drawMine(); toPlace(); } }); });
}
// Back from the admin page (#courses in the address): straight to Courses, where you were
function coursesFromAddress(){
  try { history.replaceState(null, "", location.pathname + location.search); } catch (e) {}
  let o = null; try { o = JSON.parse(sessionStorage.getItem("pe-courses-at") || "null"); sessionStorage.removeItem("pe-courses-at"); } catch (e) {}
  Object.assign(S, {order: null, y: 0, left: {}, at: null}, o || {}); S.loading = true;
  show("#pcs"); drawMine();
  loadPage(true).then(() => { if (isOpen("#pcs")) toPlace(); });
}
async function doFromCard(id){
  const c = cardOf(id), t = await doThis(id);
  say(t || (c ? "Your Recommended game now comes from " + c.name + "." : ""));
}
async function newCourse(){
  const name = $("#pcs-name").value.trim();
  if (!signedIn()) { $("#pcs-nmsg").textContent = "Sign in to make courses: the account button on the start screen."; return; }
  if (!name) { $("#pcs-nmsg").textContent = "Type a name for the course."; $("#pcs-name").focus(); return; }
  try {
    const id = await rpc("save_player_course", {p_id: null, p_name: name.slice(0, NAME_MAX)});
    $("#pcs-name").value = ""; $("#pcs-nmsg").textContent = "";
    S.at = {id};
    await loadMine(); refreshCourses(courseChanged); drawMine(); openEditor(id);
  } catch (e) { $("#pcs-nmsg").textContent = sayErr(e, "Couldn’t make the course. Check you’re online and try again."); }
}
function closeMine(){ hide("#pcs"); say(""); courseChanged(); if (pcsFrom && pcsFrom.isConnected) returnFocus(pcsFrom); }
// Something changed a course: the lists again, and the page if it's showing
async function reloadMine(){ await loadMine(); refreshCourses(courseChanged); if (isOpen("#pcs")) { drawMine(); toPlace(); } }

/* ---------- Share (v9.1): the icon on a card opens the course's share panel ---------- */
let shareId = null, shareFrom = null;
const sharing = () => cardOf(shareId);
function openShare(id){ shareId = id; shareFrom = document.activeElement; $("#pcsh-msg").textContent = ""; drawSharePanel(); show("#pcshare"); $("#pcsh-x").focus({preventScroll: true}); }
function drawSharePanel(){ const c = sharing(); if (!c) { closeShare(); return; } $("#pcsh-t").textContent = c.name; $("#pcsh-box").innerHTML = shareHtml(c, "pcsh"); }
function closeShare(){ hide("#pcshare"); shareId = null; if (shareFrom) { const a = shareFrom.dataset && shareFrom.dataset.share; returnFocus(shareFrom.isConnected ? shareFrom : a && $(`#pcs-list [data-share="${CSS.escape(a)}"]`) || $("#pcs-x")); } }
async function shareTap(e){
  const c = sharing(); if (!c) return;
  const out = {id: c.id, name: c.name, positions: c.rows || new Array(c.positions)};
  if (e.target.closest("#pcsh-sl")) { shareLinkOut(out); return; }
  const on = !!e.target.closest("#pcsh-go"); if (!on && !e.target.closest("#pcsh-stop")) return;
  if (!on && !confirm(STOP_ASK)) return;
  try {
    const st = await rpc("share_player_course", {p_id: c.id, p_share: on}), m = (mine || []).find(x => x.id === c.id);
    if (m) m.status = st || (on ? "shared" : "draft");
    drawMine(); drawSharePanel(); refreshCourses(courseChanged);
    if (on) shareLinkOut(out); else $("#pcsh-msg").textContent = "No longer shared";
  } catch (x) { $("#pcsh-msg").textContent = sayErr(x, "Couldn’t change sharing. Check you’re online and try again."); }
}
const STOP_ASK = "Stop sharing? The link stops working and players doing it go back to King and pawn.";
// The panel's words and buttons, here and in Edit course (pre: the ids' start)
function shareHtml(c, pre){
  const n = c.positions && c.positions.length !== undefined ? c.positions.length : c.positions || 0, link = `<button type="button" class="st-btn st-play" id="${pre}-sl">Share link</button>`;
  if (c.status === "hidden") return `<p class="crs-note">This course has been hidden by playendgames+, so its link doesn’t work. Email hello@playendgames.com if you think that’s a mistake.</p>`;
  if (c.official) return `<div class="pc-shh"><b>A playendgames+ course</b><span class="pc-st shared">playendgames+</span></div>`   // v8.1: everyone can choose it; it stays shared
    + `<p class="pc-link">Everyone can choose it in Courses. Its link still works: ${esc(courseLink(c.id))}</p>` + link;
  if (c.own === false) return `<div class="pc-shh"><b>${c.by ? "by " + esc(c.by) : "Shared by link"}</b></div><p class="pc-link">${esc(courseLink(c.id))}</p>` + link;
  if (c.status === "shared") return `<div class="pc-shh"><b>Shared by link</b><span class="pc-st shared">Shared</span></div>`
    + `<p class="pc-link">${esc(courseLink(c.id))} · only people with the link can see it</p>`
    + `<div class="pc-two">${link}<button type="button" class="st-btn st-alt" id="${pre}-stop">Stop sharing</button></div>`;
  return `<div class="pc-shh"><b>Share this course</b><span class="pc-st draft">Private</span></div>`
    + `<p class="crs-note">${n >= SHARE_MIN ? "Anyone with the link can see and play this course. Only you can change it." : `A course needs at least ${SHARE_MIN} positions to share: add ${SHARE_MIN - n} more.`}</p>`
    + `<button type="button" class="st-btn st-play" id="${pre}-go"${n >= SHARE_MIN ? "" : " disabled"}>Share course</button>`;
}

/* ---------- Players (v9.1: a page of its own, for the course's owner; in Edit course until v9.0) ---------- */
let players = null, openPlayer = null, plId = null, plFrom = null;
async function openPlayers(id){
  plId = id; plFrom = document.activeElement; players = null; openPlayer = null; S.at = {id};
  $("#pcpl-filter").value = ""; $("#pcpl-msg").textContent = "";
  drawPlayers(); show("#pcpl"); $("#pcpl-x").focus({preventScroll: true});
  let d = null; try { d = await rpc("course_players", {p_code: id}); } catch (e) { d = {players: [], others: 0, err: true}; }
  if (plId !== id) return;
  players = d; drawPlayers();
}
function closePlayers(){ hide("#pcpl"); plId = null; const b = plFrom && !plFrom.isConnected && S.at ? $(`#pcs-list [data-players="${CSS.escape(S.at.id)}"]`) : plFrom; if (b) returnFocus(b); }

/* ---------- Add a position (v9.1): set up a new one, or pick from your favourites and saved positions ----------
   Opened by the + board at the end of your own courses and by Add positions in Edit course. A tick is a position
   in the course (matched by its pieces: a playendgames+ course holds training copies); a tap puts it in, at the
   end, or takes it out, one after another in the order tapped. */
let pn = null, pnChain = Promise.resolve();
const pnIn = () => { const c = pn && cardOf(pn.id); return new Map(((c && c.rows) || []).map(r => [key4(r.fen), r])); };
async function openAdd(id, from){
  pn = {id, from, busy: new Map(), el: document.activeElement}; S.at = {id, i: "end"};
  $("#pcn-msg").textContent = "";
  if (!cardOf(id)) await loadMine();
  drawAddPage(); show("#pcn"); $("#pcn-x").focus({preventScroll: true});
  refreshFavourites().then(() => { if (isOpen("#pcn")) drawAddPage(); });
}
function drawAddPage(){
  const c = pn && cardOf(pn.id); if (!c) return;
  $("#pcn-for").textContent = "Add to " + c.name;
  const has = pnIn(), tile = o => {
    const k = key4(o.fen), on = pn.busy.has(k) ? pn.busy.get(k) : has.has(k), t = esc(o.title || o.id);
    return `<button type="button" class="pk pcn-t${on ? " on" : ""}" data-pick="${esc(o.id)}" aria-pressed="${on}" aria-label="${t}${on ? ", in the course" : ""}"><span class="pcn-b">${miniBoard(o.fen)}${on ? `<span class="pcn-k" aria-hidden="true">${TICK}</span>` : ""}</span>`
      + `<span class="nm">${t}</span><span class="pk-bot">${tileBadge(o.level, o.made || o.added)}</span></button>`;
  };
  const a = document.activeElement, had = a && a.dataset && a.dataset.pick;
  $("#pcn-grid").innerHTML = `<button type="button" class="pk own" id="pcn-new"><span class="own-b">${ghostBoard()}</span><span class="nm">Set up a position</span><span class="tm">Goes straight into this course</span></button>`
    + byLevel(favourites().filter(courseable)).map(tile).join("");
  const saved = archive().filter(o => /^U/.test(o.id) && courseable(o));
  $("#pcn-sv").hidden = !saved.length; $("#pcn-saved").innerHTML = saved.map(tile).join("");
  if (had) { const b = $("#pcn").querySelector(`[data-pick="${CSS.escape(had)}"]`); if (b) b.focus({preventScroll: true}); }
}
const ownPos = id => favourites().find(x => x.id === id) || archive().find(x => x.id === id);
function pickTap(id){
  const o = ownPos(id), me = pn; if (!o || !me) return;
  const k = key4(o.fen), on = !(me.busy.has(k) ? me.busy.get(k) : pnIn().has(k));
  me.busy.set(k, on); $("#pcn-msg").textContent = ""; drawAddPage();
  pnChain = pnChain.then(async () => {
    let bad = "";
    try { await putIn(me.id, o, on); } catch (e) { bad = sayErr(e, "Couldn’t change the course. Check you’re online and try again."); }
    if (me.busy.get(k) === on || bad) me.busy.delete(k);   // a later tap on it is still to come
    if (pn === me && isOpen("#pcn")) { drawAddPage(); $("#pcn-msg").textContent = bad || (on ? "Added " : "Took out ") + (o.title || o.id); }
    if (isOpen("#pcs")) drawMine();
  });
}
// Put a position in (at the end) or take it out; a playendgames+ course gets its training copy (the database
// makes or finds it: "Make it a playendgames+ course" again copies only what isn't a training position yet)
async function putIn(id, o, on){
  const c = cardOf(id), r = c && (c.rows || []).find(x => key4(x.fen) === key4(o.fen));
  if (on && r) return;
  if (!on && !r) return;
  await rpc("add_to_course", {p_id: id, p_position: on ? o.id : r.id, p_add: on});
  try { if (on && c && c.official && isAdmin() && !/^T/.test(o.id)) await rpc("admin_set_course_official", {p_id: id, p_on: true}); }
  finally { await loadMine(); refreshCourses(courseChanged); }
}
function closeAddPage(){
  const f = pn; hide("#pcn"); pn = null; if (!f) return;
  if (f.from === "editor") { pnChain.then(() => openEditor(f.id)); return; }
  drawMine(); toPlace(); if (f.el && f.el.isConnected) returnFocus(f.el); else { const b = $(`#pcs-list [data-new="${CSS.escape(f.id)}"]`); if (b) returnFocus(b); }
}
// Set up a position with this course already picked (js/controls.js newForCourse): Save puts it in, at the end
function setUpFor(){
  const me = pn, c = me && cardOf(me.id); if (!c) return;
  newForCourse({id: c.id, name: c.name,
    has: fen => { const x = cardOf(c.id); return !!x && (x.rows || []).some(r => key4(r.fen) === key4(fen)); },
    add: o => putIn(c.id, o, true),
    done: () => { S.at = {id: c.id, i: "end"}; closeAddPage(); },
    back: () => { drawAddPage(); returnFocus($("#pcn-new")); }});
}
// Back from playing a position being set up for a course: the pages under it as they were
export function underSetUp(){ show("#pcs"); drawMine(); toPlace(); if (pn) { drawAddPage(); show("#pcn"); } }

/* ---------- The course editor (yours) ---------- */
let ed = null, edFrom = null, edBusy = false;
export async function openEditor(id, at){
  edFrom = document.activeElement;
  ed = {id, loading: true};
  $("#pce-msg").textContent = "";
  drawEditor();
  show("#pce"); $("#pce-x").focus({preventScroll: true});
  try {
    const d = await rpc("player_course", {p_code: id});
    if (!d || !d.id) throw new Error("missing");
    ed = d;
    $("#pce-title").value = d.name || ""; $("#pce-desc").value = d.description || ""; $("#pce-by").value = d.by || "";
    drawEditor();
    if (at != null) { const r = $("#pce-list").children[at]; if (r) { r.scrollIntoView({block: "center"}); r.classList.add("pc-hl"); setTimeout(() => r.classList.remove("pc-hl"), 1600); } }   // v8.1
  } catch (e) { ed = null; $("#pce-msg").textContent = "Couldn’t load the course. Check you’re online and try again."; drawEditor(); }
}
function drawEditor(){
  const has = ed && !ed.loading;
  $("#pce-form").hidden = !has;
  if (!has) { $("#pce-list").innerHTML = ed && ed.loading ? `<p class="crs-note">Loading the course…</p>` : ""; $("#pce-share").innerHTML = ""; return; }
  const list = ed.positions || [];
  $("#pce-n").textContent = "Positions · " + list.length;
  $("#pce-sort").disabled = list.length < 2;
  // v8.2: 156px boards, the number on a small line above the title; v8.1: × at the top right, up and down below it; your own positions have a pencil and open
  // Set up a position (title and tip only), daily and training ones open full size
  $("#pce-list").innerHTML = list.map((p, i) => {
    const own = /^U/.test(p.id), t = esc(p.title || p.id);
    return `<div class="pc-row pc-erow">`
      + `<button type="button" class="pc-eb" data-big="${i}" aria-label="${own ? "Edit " + t + " in Set up a position" : "Show " + t + " full size"}">${miniBoard(p.fen)}${own ? `<span class="pc-pen">${PENCIL}</span>` : ""}</button>`
      + `<span class="pc-tt pc-wrap"><span class="pc-ii">${i + 1}</span><b>${t}</b><span>${KIND(p.id)}${p.difficulty ? " · " + esc(levelName(p.difficulty)) : ""}</span>`
      // v8.6: the tip's first line, or Blank (sent to the course's maker from v8.6's database change)
      + ("tip" in p ? `<span class="pc-tip"><i>${tipStudy(p.tip) && !tipEmpty(p.tip) && !/^D/.test(p.id) ? "Study" : "Tip"}</i><span class="${tipEmpty(p.tip) ? "pc-blank" : ""}">${tipEmpty(p.tip) ? "Blank" : esc(tipLine(p.tip))}</span></span>` : "") + `</span>`
      + `<span class="pc-col"><button type="button" class="pc-ic pc-x" data-rm="${i}" aria-label="Take ${t} out of the course">${CROSS}</button>`
      + `<span class="pc-ud"><button type="button" class="pc-ic" data-up="${i}" aria-label="Move ${t} up"${i ? "" : " disabled"}>${UP}</button>`
      + `<button type="button" class="pc-ic" data-down="${i}" aria-label="Move ${t} down"${i < list.length - 1 ? "" : " disabled"}>${DOWN}</button></span></span></div>`;
  }).join("")
    || `<p class="crs-note">No positions yet. Add some below, or from Add to course on a position.</p>`;
  drawShare();
  const off = $("#pce-off");   // v8.1: admins: make it a playendgames+ course, or one of yours again
  off.hidden = !isAdmin() || ed.status === "hidden";
  off.textContent = ed.official ? "Make it one of your courses again" : "Make it a playendgames+ course";
}
async function savePositions(list, say){
  if (edBusy) return; edBusy = true;
  const before = ed.positions;
  ed.positions = list; drawEditor();
  try { await rpc("set_course_positions", {p_id: ed.id, p_positions: list.map(p => p.id)}); if (say) $("#pce-msg").textContent = say; mine = null; }
  catch (e) { ed.positions = before; drawEditor(); $("#pce-msg").textContent = sayErr(e, "Couldn’t save the order. Check you’re online and try again."); }
  edBusy = false;
}
// v8.6: a tip's first line of words, as the player reads it: codes ([board: …], [arrow: …]) left out, **bold** as plain text
export function tipLine(tip){
  for (const l of String(tip || "").split(/\n/)) {
    const t = l.replace(/\[[^\]]*\]/g, "").replace(/\*\*/g, "").replace(/\s+/g, " ").trim();
    if (t) return t;
  }
  return "";
}
// v8.6: Name, Description or "by" changed and not saved
const edDirtyC = () => !!ed && !ed.loading && ed.id && ($("#pce-title").value.trim() !== (ed.name || "") || $("#pce-desc").value.trim() !== (ed.description || "")
  || $("#pce-by").value.trim() !== (ed.by || ""));
let askThen = null;
function askC(then){ askThen = then; const b = $("#pce-ask"); b.hidden = !then; if (then) $("#pce-ask-y").focus(); }
// Leave Edit course (back, Escape, or the pencil on a position): asks first when there are unsaved changes
function leaveEditor(then){ if (edDirtyC()) askC(then); else then(); }
async function saveDetails(){
  const name = $("#pce-title").value.trim();
  if (!name) { $("#pce-msg").textContent = "A course needs a name."; $("#pce-title").focus(); return false; }
  try {
    await rpc("save_player_course", {p_id: ed.id, p_name: name, p_description: $("#pce-desc").value.trim(), p_by: $("#pce-by").value.trim()});
    ed.name = name; ed.description = $("#pce-desc").value.trim(); ed.by = $("#pce-by").value.trim() || ed.by;
    $("#pce-msg").textContent = "Saved"; mine = null;
    return true;
  } catch (e) { $("#pce-msg").textContent = sayErr(e, "Couldn’t save. Check you’re online and try again."); return false; }
}
function drawShare(){ $("#pce-share").innerHTML = shareHtml(ed, "pce"); }
async function setShared(on){
  try { ed.status = await rpc("share_player_course", {p_id: ed.id, p_share: on}); mine = null; drawEditor(); if (on) shareLinkOut(); }
  catch (e) { $("#pce-msg").textContent = sayErr(e, "Couldn’t change sharing. Check you’re online and try again."); }
}
export async function shareLinkOut(c = ed){
  const n = (c.positions || []).length;
  const text = ["Can you master this course?", c.name + " · " + n + " position" + (n === 1 ? "" : "s"), "https://" + courseLink(c.id)].join("\n");
  try { if (navigator.share) { await navigator.share({text}); return; } } catch (e) { if (e && e.name === "AbortError") return; }
  const out = isOpen("#pcshare") ? "#pcsh-msg" : isOpen("#pcpl") ? "#pcpl-msg" : isOpen("#pcp") ? "#pcp-msg" : "#pce-msg";
  try { await navigator.clipboard.writeText(text); $(out).textContent = "Link copied to the clipboard"; }
  catch (e) { $(out).textContent = "Couldn’t share. Try again."; }
}
const ago = d => {
  if (!d) return "Not played yet";
  const days = Math.round((Date.now() - new Date(d + "T12:00:00").getTime()) / 864e5);
  return days <= 0 ? "Today" : days === 1 ? "Yesterday" : days < 7 ? days + " days ago" : days < 14 ? "Last week" : new Date(d).toLocaleDateString("en-GB", {day: "numeric", month: "short"});
};
function drawPlayers(){
  const c = plId && cardOf(plId), box = $("#pcpl-list"); if (!c) return;
  const nd = c.doing || 0, ns = c.official ? null : c.sharing || 0;
  $("#pcpl-for").textContent = c.name;
  $("#pcpl-n").textContent = nd + " doing it" + (ns === null ? "" : " · " + ns + " sharing progress");
  $("#pcpl-off").hidden = !c.official;
  if (!players) { box.innerHTML = `<p class="crs-note">Loading…</p>`; $("#pcpl-filter").hidden = true; $("#pcpl-empty").hidden = true; return; }
  const all = players.players || [], f = $("#pcpl-filter").value.trim().toLowerCase(), others = c.official ? 0 : players.others || 0;
  const list = all.filter(p => !f || String(p.name).toLowerCase().includes(f)), none = !players.err && !all.length && !others && !nd;
  const titles = new Map((c.rows || []).map(p => [p.id, p.title || p.id]));
  $("#pcpl-filter").hidden = !all.length; $("#pcpl-empty").hidden = !none; $("#pcpl-tip").hidden = !all.length;
  box.hidden = none;
  box.innerHTML = players.err ? `<p class="crs-note">Couldn’t load the players. Check you’re online and try again.</p>` : list.map(p => {
    const st = stagesOf(p.positions || [], x => x.stage), n = (p.positions || []).length, open = openPlayer === p.name;
    return `<div class="pc-pl${open ? " open" : ""}"><button type="button" class="pc-plb" data-pl="${esc(p.name)}" aria-expanded="${open}">`
      + `<span class="pc-plh"><b>${esc(p.name)}</b><span>${ago(p.last)}</span></span>${stageBar(st, n)}`
      + `<span class="pc-plm"><b>${st[0]}</b> mastered of ${n}</span></button>`
      + (open ? `<div class="pc-pld">${(p.positions || []).map(x => `<div class="pc-pr">${ring(x.stage)}<span class="pc-prt">${esc(titles.get(x.id) || x.id)}</span>`
        + `<span>${x.tries ? x.tries + (x.tries === 1 ? " game" : " games") : "–"}</span><span>${x.tries ? Math.round(100 * x.wins / x.tries) + "%" : "–"}</span></div>`).join("")}</div>` : "")
      + `</div>`;
  }).join("")
    + (all.length && !list.length ? `<p class="crs-note">No players match.</p>` : "")
    + (!all.length && !none ? `<p class="crs-note">Nobody is sharing their progress yet.</p>` : "")
    + (others ? `<p class="crs-note">${others} player${others === 1 ? " hasn’t" : "s haven’t"} shared their progress.</p>` : "");
}
async function deleteCourse(){
  if (!confirm("Delete “" + ed.name + "”? Players doing it go back to King and pawn. This can’t be undone.")) return;
  try { await rpc("delete_player_course", {p_id: ed.id}); mine = null; S.at = null; ed = null; closeEditor(); await reloadMine(); }
  catch (e) { $("#pce-msg").textContent = "Couldn’t delete the course. Check you’re online and try again."; }
}
async function setOfficial(){
  const on = !ed.official;
  if (on && !confirm("Make “" + ed.name + "” a playendgames+ course? Everyone can then choose it in Courses. Every daily and own position in it becomes a training position (a copy; an existing training copy is used), so players start it fresh.")) return;
  if (!on && !confirm("Make it one of your courses again? Players doing it go back to King and pawn, unless they also have it as a shared course. The training positions stay in it.")) return;
  try {
    const r = await rpc("admin_set_course_official", {p_id: ed.id, p_on: on});
    mine = null; refreshCourses(courseChanged);
    await openEditor(ed.id);
    $("#pce-msg").textContent = on ? "Now a playendgames+ course" + (r && (r.made || r.reused) ? ": " + (r.made || 0) + " training position" + (r.made === 1 ? "" : "s") + " made" + (r.reused ? ", " + r.reused + " already had one" : "") : "") : "Back to one of your courses";
  } catch (e) { $("#pce-msg").textContent = sayErr(e, "Couldn’t change that. Check you’re online and try again."); }
}
/* v8.1: a daily or training board full size (view only): Previous / Next through the course, and Play */
let bigAt = 0;
function openBig(i){
  const list = ed.positions || []; if (!list.length) return;
  bigAt = Math.max(0, Math.min(i, list.length - 1));
  const p = list[bigAt];
  if (/^U/.test(p.id)) { hide("#pcbig"); openOwn(p); return; }
  $("#pcbig-t").textContent = p.title || p.id;
  $("#pcbig-s").textContent = [KIND(p.id), p.difficulty ? levelName(p.difficulty) : "", "position " + (bigAt + 1) + " of " + list.length].filter(Boolean).join(" · ");
  $("#pcbig-b").innerHTML = miniBoard(p.fen);
  $("#pcbig-prev").disabled = bigAt === 0; $("#pcbig-next").disabled = bigAt === list.length - 1;
  show("#pcbig"); $("#pcbig-x").focus({preventScroll: true});
}
// v8.1: your own position: Set up a position (title and tip only); Back returns here
function openOwn(p){ leaveEditor(() => goOwn(p)); }
function goOwn(p){
  const id = ed.id, at = (ed.positions || []).indexOf(p);
  hide("#pce"); const wasMine = isOpen("#pcs"); if (wasMine) hide("#pcs");
  editOwnPosition({id: p.id, fen: p.fen, title: p.title}, () => { if (wasMine) show("#pcs"); openEditor(id, at); });
}
function closeEditor(){ hide("#pce"); if (ed && ed.id) S.at = {id: ed.id}; if (isOpen("#pcs")) reloadMine(); if (edFrom && edFrom.isConnected) returnFocus(edFrom); }

/* ---------- The shared course page (?c=) ---------- */
let page = null, pageFrom = null;
export async function openSharedCourse(code){
  pageFrom = document.activeElement;
  page = {id: code, loading: true};
  $("#pcp-msg").textContent = "";
  drawPage();
  show("#pcp"); $("#pcp-x").focus({preventScroll: true});
  try { page = await anyone("player_course", {p_code: code}); if (page) page.id = page.id || code; }
  catch (e) { page = {id: code, status: "error"}; }
  for (const p of (page.positions || [])) knowId(p.fen, p.id);   // games here are saved against the position's code
  drawPage();
}
const stageOfRow = p => { const t = p.tries || 0, w = p.wins || 0, r = p.wins_in_row || 0; return !t ? 4 : r >= 3 && t >= 4 ? 0 : t >= 3 && w > 0 ? 1 : t > 1 ? 2 : 3; };
function drawPage(){
  const p = page, body = $("#pcp-body");
  if (!p || p.loading) { body.innerHTML = `<p class="crs-note">Loading the course…</p>`; return; }
  const sorry = {missing: "That course link isn’t right, or the course has been deleted.", unshared: "This course is no longer shared.",
    hidden: "This course isn’t available.", error: "Couldn’t open the course. Check you’re online and try the link again."}[p.status];
  if (sorry) { body.innerHTML = `<h2 class="hd"><span class="ht">Course</span></h2><p class="crs-note pc-sorry">${sorry}</p>`; return; }
  const list = p.positions || [], st = stagesOf(list, stageOfRow);
  const lead = p.mine ? `<button type="button" class="st-btn st-alt" id="pcp-edit">Edit your course</button>`
    : p.doing ? `<p class="pc-doing">You’re doing this course · <button type="button" class="pc-lnk" id="pcp-mc">Open My course ›</button></p>`
    : `<button type="button" class="st-btn st-play" id="pcp-do">Do this course</button>`
      + `<p class="crs-note pc-c">Your Recommended game will come from this course. ${proOrAdmin() ? "Your courses stay in your list to switch between." : "Pro keeps every course you do in your list to switch between."}</p>`;
  body.innerHTML = `<p class="pc-k">COURSE</p><h2 class="hd"><span class="ht">${esc(p.name)}</span></h2>`
    + `<p class="pc-meta">${[p.by ? "by " + esc(p.by) : "", list.length + (list.length === 1 ? " position" : " positions"), p.level ? esc(levelName(p.level)) : ""].filter(Boolean).join(" · ")}</p>`
    + (p.description ? `<p class="pc-desc">${esc(p.description)}</p>` : "")
    + (signedIn() ? `<section class="crs-box"><div class="crs-ph"><span class="crs-lab">YOUR PROGRESS</span><span class="crs-mm"><b>${st[0]}</b> mastered of ${list.length}</span></div>${stageBar(st, list.length, "big")}</section>` : "")
    + lead
    + `<section class="crs-box crs-tab pc-tab"><div class="crs-hd"><span>POSITION</span><span>GAMES</span><span>WON</span></div>`
    + list.map(x => `<button type="button" class="pc-prow" data-pfen="${esc(x.fen)}" data-pid="${esc(x.id)}" aria-label="Play ${esc(x.title || x.id)}">${progressRing(4 - stageOfRow(x))}`
      + `<span class="crs-tt">${esc(x.title || x.id)}</span><span>${x.tries || "–"}</span><span>${x.tries ? Math.round(100 * (x.wins || 0) / x.tries) + "%" : "–"}</span></button>`).join("")
    + `</section><p class="crs-note">Tap a position to play it, signed in or not. Tips show only when you tap Tip.</p>`
    + `<div class="pc-foot"><button type="button" class="pc-lnk" id="pcp-share">Share this course</button>`
    + `<a class="pc-lnk pc-rep" href="mailto:hello@playendgames.com?subject=${encodeURIComponent("Report course " + p.id)}">Report this course</a></div>`;
}
async function doCourse(){
  if (!signedIn()) { $("#pcp-msg").textContent = "Sign in to do this course: the account button on the start screen. Your progress is kept on your account."; return; }
  const before = currentCourse();
  try { await rpc("set_my_course", {p_course: page.id}); }
  catch (e) { $("#pcp-msg").textContent = sayErr(e, "Couldn’t start the course. Check you’re online and try again."); return; }
  page.doing = true; drawPage();
  refreshCourses(courseChanged);
  if (!page.mine) askShare(before);
}
function closePage(){ hide("#pcp"); if (pageFrom && pageFrom.isConnected) returnFocus(pageFrom); }

/* ---------- Share your progress? (after Do this course; Share / Not now, neither picked) ---------- */
let askFor = null;
function askShare(before){
  askFor = page;
  const by = page.by || "the course’s maker";
  $("#pcask-done").textContent = page.name + " is now your course." + (before && before.id !== page.id ? " It replaces " + before.name + "; your progress there is kept." : "");
  $("#pcask-t").textContent = "Share your progress with " + by + "?";
  $("#pcask-p").textContent = by[0].toUpperCase() + by.slice(1) + " made this course. If you share, they’ll see your public name and your progress on this course: each position’s stage, games played and % won. Nothing else.";
  const n = pname();
  $("#pcask-name").innerHTML = n ? `<b>${esc(n)}</b><span>Your public name</span>` : `<b>No public name yet</b><span>Set one in your profile to share</span>`;
  $("#pcask-msg").textContent = "";
  show("#pcask"); $("#pcask-yes").focus({preventScroll: true});
}
async function answerShare(yes){
  if (yes && !pname()) { $("#pcask-msg").textContent = "Set a public name first: tap your avatar on the start screen, then your name. Then share from My course."; return; }
  try { await rpc("set_course_sharing", {p_course: askFor.id, p_share: !!yes}); }
  catch (e) { $("#pcask-msg").textContent = sayErr(e, "Couldn’t save that. Check you’re online and try again."); return; }
  hide("#pcask"); refreshCourses();
  $("#pcp-msg").textContent = yes ? "You’re sharing your progress with " + (askFor.by || "the maker") + ". Change it any time on My course." : "Your progress isn’t shared. Change it any time on My course.";
}
// My course's line for a shared course you're doing (js/courses.js)
export async function setSharing(code, on){ await rpc("set_course_sharing", {p_course: code, p_share: on}); }

// Escape: the topmost of these; true if it closed one
export function escPc(){
  if (isOpen("#edit") && $("#edit").classList.contains("over")) return false;   // v9.1: Set up a position is on top
  if (isOpen("#pcshare")) { closeShare(); return true; }
  if (isOpen("#pcask")) { hide("#pcask"); return true; }
  if (isOpen("#pcbig")) { hide("#pcbig"); return true; }   // v8.1
  if (isOpen("#pcadd")) { closeAdd(); return true; }
  if (!$("#pce-ask").hidden) { askC(null); return true; }   // v8.6
  if (isOpen("#pcn")) { closeAddPage(); return true; }
  if (isOpen("#pcpl")) { closePlayers(); return true; }
  if (isOpen("#pce")) { leaveEditor(closeEditor); return true; }
  if (isOpen("#pcp")) { closePage(); return true; }
  if ($("#course").classList.contains("over") && isOpen("#course")) return false;   // a course's page, over Courses (js/courses.js)
  if (isOpen("#pcs")) { closeMine(); return true; }
  return false;
}
export function initPc(){
  $("#pcadd-x").addEventListener("click", closeAdd);
  $("#pcadd-done").addEventListener("click", closeAdd);
  $("#pcadd").addEventListener("click", e => { if (e.target.id === "pcadd") closeAdd(); });
  $("#pcadd-list").addEventListener("change", e => { if (e.target.dataset.c) tickAdd(e.target); });
  $("#pcadd-create").addEventListener("click", createFromSheet);
  $("#pcadd-name").addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); createFromSheet(); } });
  $("#pcs-x").addEventListener("click", closeMine);
  $("#pcs-create").addEventListener("click", newCourse);
  $("#pcs-name").addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); newCourse(); } });
  $("#pcs-list").addEventListener("click", e => {
    const card = e.target.closest("[data-card]"); if (!card) return;
    const id = card.dataset.card, on = s => e.target.closest(s); let b;
    if (on("[data-share]")) openShare(id);
    else if (on("[data-open]")) { S.at = {id}; openEditor(id); }
    else if (on("[data-name]")) openProgress(id);
    else if (on("[data-players]")) openPlayers(id);
    else if (on("[data-do]")) doFromCard(id);
    else if (on("[data-new]")) openAdd(id, "card");
    else if (b = on("[data-pen]")) editAt(id, +b.dataset.pen);
    else if (b = on("[data-at]")) playAt(id, +b.dataset.at);   // the board, its name or your progress there
  });
  $("#pcs").addEventListener("scroll", e => {   // where you are, and the boards coming into view
    if (!isOpen("#pcs")) return;
    if (e.target.id === "pcs") S.y = e.target.scrollTop;
    else if (e.target.dataset && e.target.dataset.strip) { S.left[e.target.dataset.strip] = e.target.scrollLeft; fillStrip(e.target); }
  }, true);
  document.addEventListener("pe-course", () => { if (isOpen("#pcs")) drawMine(); });
  $("#pcsh-x").addEventListener("click", closeShare);
  $("#pcshare").addEventListener("click", e => { if (e.target.id === "pcshare") closeShare(); });
  $("#pcsh-box").addEventListener("click", shareTap);
  $("#pcpl-x").addEventListener("click", closePlayers);
  $("#pcpl-sl").addEventListener("click", () => { const c = plId && cardOf(plId); if (c) shareLinkOut({id: c.id, name: c.name, positions: c.rows || []}); });
  $("#pcn-x").addEventListener("click", closeAddPage);
  $("#pcn").addEventListener("click", e => { if (e.target.closest("#pcn-new")) { setUpFor(); return; } const b = e.target.closest("[data-pick]"); if (b) pickTap(b.dataset.pick); });
  $("#pce-x").addEventListener("click", () => leaveEditor(closeEditor));   // v8.6: may ask "Save changes?"
  $("#pce-ask-y").addEventListener("click", async () => { const t = askThen; askC(null); if (await saveDetails() && t) t(); });
  $("#pce-ask-n").addEventListener("click", () => { const t = askThen; askC(null);
    $("#pce-title").value = ed.name || ""; $("#pce-desc").value = ed.description || ""; $("#pce-by").value = ed.by || ""; if (t) t(); });
  $("#pce-ask").addEventListener("click", e => { if (e.target.id === "pce-ask") askC(null); });
  $("#pce-save").addEventListener("click", saveDetails);
  $("#pce-del").addEventListener("click", deleteCourse);
  $("#pce-sort").addEventListener("click", () => savePositions([...ed.positions].map((p, i) => [p, i]).sort((a, b) => lvlRank(a[0].difficulty) - lvlRank(b[0].difficulty) || a[1] - b[1]).map(x => x[0]), "Sorted by level, easiest first"));
  $("#pce-add").addEventListener("click", () => leaveEditor(async () => { if (!ed || !ed.id) return; const id = ed.id; await loadMine(); openAdd(id, "editor"); }));   // v9.1
  $("#pce-off").addEventListener("click", setOfficial);   // v8.1
  $("#pcbig-x").addEventListener("click", () => hide("#pcbig"));
  $("#pcbig").addEventListener("click", e => { if (e.target.id === "pcbig") hide("#pcbig"); });
  $("#pcbig-prev").addEventListener("click", () => openBig(bigAt - 1));
  $("#pcbig-next").addEventListener("click", () => openBig(bigAt + 1));
  $("#pcbig-play").addEventListener("click", () => { const p = ed.positions[bigAt]; const wasMine = isOpen("#pcs"); S.at = {id: ed.id, i: bigAt}; knowId(p.fen, p.id); playFen(p.fen, {fen: p.fen, id: p.id, title: p.title, course: ed.name, from: wasMine ? "courses" : null}); });
  $("#pce-list").addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b || b.disabled || !ed) return;
    if (b.dataset.big != null) { const p = ed.positions[+b.dataset.big]; if (/^U/.test(p.id)) openOwn(p); else openBig(+b.dataset.big); return; }
    const l = [...ed.positions];
    if (b.dataset.up) { const i = +b.dataset.up; [l[i - 1], l[i]] = [l[i], l[i - 1]]; savePositions(l); }
    else if (b.dataset.down) { const i = +b.dataset.down; [l[i + 1], l[i]] = [l[i], l[i + 1]]; savePositions(l); }
    else if (b.dataset.rm) { const [x] = l.splice(+b.dataset.rm, 1); savePositions(l, "Took out " + (x.title || x.id)); }
  });
  $("#pce-share").addEventListener("click", e => {
    if (e.target.closest("#pce-go")) setShared(true);
    else if (e.target.closest("#pce-stop")) { if (confirm(STOP_ASK)) setShared(false); }
    else if (e.target.closest("#pce-sl")) shareLinkOut();
  });
  $("#pcpl-filter").addEventListener("input", drawPlayers);
  $("#pcpl-list").addEventListener("click", e => { const b = e.target.closest("[data-pl]"); if (b) { openPlayer = openPlayer === b.dataset.pl ? null : b.dataset.pl; drawPlayers(); } });
  $("#pcp-x").addEventListener("click", closePage);
  $("#pcp-body").addEventListener("click", e => {
    if (e.target.closest("#pcp-do")) { doCourse(); return; }
    if (e.target.closest("#pcp-edit")) { openEditor(page.id); return; }
    if (e.target.closest("#pcp-mc")) { openCourse(); return; }
    if (e.target.closest("#pcp-share")) { shareLinkOut(page); return; }
    const r = e.target.closest("[data-pfen]");
    if (r) { const x = (page.positions || []).find(y => y.id === r.dataset.pid);
      playFen(r.dataset.pfen, x ? {fen: x.fen, id: x.id, title: x.title, course: page.name} : null); }   // v8.9.1
  });
  $("#pcask-yes").addEventListener("click", () => answerShare(true));
  $("#pcask-no").addEventListener("click", () => answerShare(false));
  // v9.1: back from the admin page, or its own Back button
  if (location.hash === "#courses" && !(typeof PE_TEST !== "undefined" && PE_TEST)) { openPick(); coursesFromAddress(); pcsFrom = $("#pick-mc"); }
  addEventListener("pageshow", e => {
    if (!e.persisted || location.hash !== "#courses") return;
    try { history.replaceState(null, "", location.pathname + location.search); sessionStorage.removeItem("pe-courses-at"); } catch (x) {}
    if (isOpen("#pcs")) loadPage();
  });
  // A course link (?c=C1234567) opens its page over the start screen
  try {
    const params = new URLSearchParams(location.search), c = (params.get("c") || "").trim().toUpperCase();
    if (params.has("c") && (typeof PE_TEST === "undefined" || !PE_TEST)) {
      params.delete("c");
      history.replaceState(null, "", location.pathname + (params.toString() ? "?" + params : "") + location.hash);
      if (/^C\d{7}$/.test(c)) openSharedCourse(c);
    }
  } catch (e) {}
}
