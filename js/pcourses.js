/* playendgames+ – js/pcourses.js (from v8.0)
   Player courses (Rob's v8.0 list; design doc "playendgames – player courses design"; mock-up "Player courses").
   One of the app's script files (modules): what it uses from the others is listed below.

   - Add to course (#pcadd, a sheet): your courses with a tick where the position is in it, and New course.
     Opened from Set up a position (your own saved position), a favourite tile (your own, daily and training
     positions; never another player's) and the result screen. add_to_course() in the database.
   - My courses (#pcs): the courses you've made (my_player_courses()), and New course.
   - Course editor (#pce): name, description and "by" name; the positions in your order (up/down, ×, Sort by
     level, Add positions from your favourites); Share once there are 4 (playendgames.com/?c=C1234567),
     Stop sharing; Players: those who chose to share their progress (course_players()), the rest counted.
   - The shared course page (#pcp), from a ?c= link: anyone can play its positions; Do this course makes it
     your course (set_my_course(): Free one shared course at a time, Pro and admins a list), then asks
     whether to share your progress with its maker (#pcask: Share / Not now, neither picked; off unless Share).
   - Tips in player courses only show when Tip is tapped (as everywhere from v7.2). */

import { $ } from "./dom.js";
import { G } from "./state.js";
import { rest, signedIn, proOrAdmin, isAdmin } from "./account.js";
import { SB_URL, SB_KEY } from "./today.js";
import { favourites } from "./favourites.js";
import { progressRing, levelName } from "./level.js";
import { returnFocus } from "./focus.js";
import { stageBar, refreshCourses, currentCourse, knowId, playFen, courseChanged, openCourse } from "./courses.js";
import { miniBoard, editOwnPosition } from "./controls.js";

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
  : /public name/.test(e.message) ? "Set a public name first: Settings, Your profile."
  : /1 to 30/.test(e.message) ? "A course name is 1 to 30 characters."
  : /hidden/.test(e.message) ? "This course has been hidden." : t;
const pname = () => { try { return localStorage.getItem("pe-pname") || ""; } catch (e) { return ""; } };
// The stage index of js/favourites.js stageOf (0 New … 4 Mastered) from the database's 0 Mastered … 4 New
const ring = dbStage => progressRing(4 - dbStage);
const stagesOf = (list, f) => [0, 1, 2, 3, 4].map(s => list.filter(x => f(x) === s).length);

let mine = null;   // my_player_courses()
// v8.3: have you made any courses? (null: not known yet), for My endgames' "Edit my courses ›" or "Make a course ›"
export const madeCourses = () => mine ? mine.length > 0 : null;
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
    $("#pcadd-list").innerHTML = `<p class="crs-note">Sign in to make courses: Settings, at the top.</p>`;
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
function closeAdd(){ hide("#pcadd"); if (addFrom && addFrom.isConnected) returnFocus(addFrom); if (isOpen("#pcs")) drawMine(); courseChanged(); }

/* ---------- My courses ---------- */
let pcsFrom = null;
export async function openMyCourses(){
  pcsFrom = document.activeElement;
  $("#pcs-msg").textContent = signedIn() ? "" : "Sign in to make courses: Settings, at the top.";
  $("#pcs-newbox").hidden = !signedIn();
  drawMine();
  show("#pcs"); $("#pcs-x").focus({preventScroll: true});
  if (signedIn()) { await loadMine(); drawMine(); }
}
function drawMine(){
  if (!signedIn()) { $("#pcs-list").innerHTML = ""; return; }
  if (!mine) { $("#pcs-list").innerHTML = `<p class="crs-note">Loading your courses…</p>`; return; }
  // v8.1: every board at 96px in one row that scrolls sideways (numbered; a board opens Edit course at it);
  // Private / Shared; Share › on a Private course with 4 or more
  $("#pcs-list").innerHTML = mine.map(c => {
    const n = c.positions || 0, fens = c.fens || [];
    const ready = c.status === "draft" && n >= SHARE_MIN;
    const note = c.status === "hidden" ? "Hidden by playendgames+"
      : c.official ? "A playendgames+ course"
      : c.status === "shared" ? `${c.doing} doing it · ${c.sharing} sharing progress`
      : ready ? "Ready to share" : `Add ${SHARE_MIN - n} more position${SHARE_MIN - n === 1 ? "" : "s"} to share`;
    return `<div class="pc-card" data-card="${esc(c.id)}">`
      + `<button type="button" class="pc-ctop" data-open="${esc(c.id)}"><span class="pc-tt"><b>${esc(c.name)}</b><span>${n} position${n === 1 ? "" : "s"}${c.level ? " · " + esc(levelName(c.level)) : ""}</span></span>`
      + `<span class="pc-st ${c.official ? "shared" : c.status}">${c.official ? "playendgames+" : STATUS(c.status)}</span></button>`
      + (fens.length ? `<div class="pc-strip" role="list" aria-label="${esc(c.name)}: positions">${fens.map((f, i) =>
          `<button type="button" class="pc-sb" role="listitem" data-open="${esc(c.id)}" data-at="${i}" aria-label="Position ${i + 1}: open in Edit course"><span class="pc-num" aria-hidden="true">${i + 1}</span><span class="pc-sbb">${miniBoard(f)}</span></button>`).join("")}</div>` : "")
      + `<div class="pc-cbot"><span class="pc-note${c.status === "shared" ? " ok" : ""}">${note}</span>`
      + (ready ? `<button type="button" class="pc-sharep" data-share="${esc(c.id)}">Share ›</button>`
        : fens.length > 3 ? `<span class="pc-swipe">Swipe for all ${fens.length} ›</span>` : "") + `</div></div>`;
  }).join("") || `<p class="crs-note">No courses yet. Make one here, or from Add to course on a position.</p>`;
}
// v8.1: Share › on a My courses card: share it straight away (the link, then the share sheet)
async function shareFromCard(id){
  try {
    await rpc("share_player_course", {p_id: id, p_share: true});
    const c = (mine || []).find(x => x.id === id);
    if (c) { c.status = "shared"; drawMine(); shareLinkOut({id, name: c.name, positions: c.ids || []}); }
  } catch (e) { $("#pcs-msg").textContent = sayErr(e, "Couldn’t share the course. Check you’re online and try again."); }
}
async function newCourse(){
  const name = $("#pcs-name").value.trim();
  if (!name) { $("#pcs-msg").textContent = "Type a name for the course."; $("#pcs-name").focus(); return; }
  try {
    const id = await rpc("save_player_course", {p_id: null, p_name: name.slice(0, NAME_MAX)});
    $("#pcs-name").value = ""; $("#pcs-msg").textContent = "";
    await loadMine(); drawMine(); openEditor(id);
  } catch (e) { $("#pcs-msg").textContent = sayErr(e, "Couldn’t make the course. Check you’re online and try again."); }
}
function closeMine(){ hide("#pcs"); courseChanged(); if (pcsFrom && pcsFrom.isConnected) returnFocus(pcsFrom); }

/* ---------- The course editor (yours) ---------- */
let ed = null, edFrom = null, edBusy = false, players = null, openPlayer = null, adding = false;
export async function openEditor(id, at){
  edFrom = document.activeElement;
  ed = {id, loading: true}; players = null; openPlayer = null; adding = false;
  $("#pce-msg").textContent = ""; $("#pce-filter").value = "";
  drawEditor();
  show("#pce"); $("#pce-x").focus({preventScroll: true});
  try {
    const d = await rpc("player_course", {p_code: id});
    if (!d || !d.id) throw new Error("missing");
    ed = d;
    $("#pce-title").value = d.name || ""; $("#pce-desc").value = d.description || ""; $("#pce-by").value = d.by || "";
    drawEditor();
    if (at != null) { const r = $("#pce-list").children[at]; if (r) { r.scrollIntoView({block: "center"}); r.classList.add("pc-hl"); setTimeout(() => r.classList.remove("pc-hl"), 1600); } }   // v8.1
    if (d.status === "shared") loadPlayers();
  } catch (e) { ed = null; $("#pce-msg").textContent = "Couldn’t load the course. Check you’re online and try again."; drawEditor(); }
}
function drawEditor(){
  const has = ed && !ed.loading;
  $("#pce-form").hidden = !has;
  if (!has) { $("#pce-list").innerHTML = ed && ed.loading ? `<p class="crs-note">Loading the course…</p>` : ""; $("#pce-share").innerHTML = ""; $("#pce-pl").hidden = true; return; }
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
      + ("tip" in p ? `<span class="pc-tip"><i>Tip</i><span class="${p.tip ? "" : "pc-blank"}">${p.tip ? esc(tipLine(p.tip)) : "Blank"}</span></span>` : "") + `</span>`
      + `<span class="pc-col"><button type="button" class="pc-ic pc-x" data-rm="${i}" aria-label="Take ${t} out of the course">${CROSS}</button>`
      + `<span class="pc-ud"><button type="button" class="pc-ic" data-up="${i}" aria-label="Move ${t} up"${i ? "" : " disabled"}>${UP}</button>`
      + `<button type="button" class="pc-ic" data-down="${i}" aria-label="Move ${t} down"${i < list.length - 1 ? "" : " disabled"}>${DOWN}</button></span></span></div>`;
  }).join("")
    || `<p class="crs-note">No positions yet. Add some below, or from Add to course on a position.</p>`;
  drawAdding();
  drawShare();
  const off = $("#pce-off");   // v8.1: admins: make it a playendgames+ course, or one of yours again
  off.hidden = !isAdmin() || ed.status === "hidden";
  off.textContent = ed.official ? "Make it one of your courses again" : "Make it a playendgames+ course";
  $("#pce-pl").hidden = ed.status !== "shared";
  drawPlayers();
}
function candidates(){
  const inIt = new Set((ed.positions || []).map(p => p.id));
  return favourites().filter(o => courseable(o) && !inIt.has(o.id));
}
function drawAdding(){
  $("#pce-add").setAttribute("aria-expanded", adding ? "true" : "false");
  $("#pce-add").innerHTML = (adding ? "Hide" : PLUS + " Add positions");
  const box = $("#pce-cands"); box.hidden = !adding;
  if (!adding) return;
  const c = candidates();
  box.innerHTML = c.length ? c.map(o => `<button type="button" class="pc-row pc-cand" data-addid="${esc(o.id)}">`
    + `<span class="pc-mb">${miniBoard(o.fen)}</span><span class="pc-tt"><b>${esc(o.title || o.id)}</b><span>${KIND(o.id)}${o.level ? " · " + esc(levelName(o.level)) : ""}</span></span>`
    + `<span class="pc-addb">${PLUS}</span></button>`).join("")
    : `<p class="crs-note">Your favourites are all in this course, or you have none yet. Tap ♥ on a position to keep it in My endgames, then add it here.</p>`;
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
function drawShare(){
  const n = (ed.positions || []).length, box = $("#pce-share");
  if (ed.status === "hidden") { box.innerHTML = `<p class="crs-note">This course has been hidden by playendgames+, so its link doesn’t work. Email hello@playendgames.com if you think that’s a mistake.</p>`; return; }
  if (ed.official) {   // v8.1: a playendgames+ course: everyone can choose it; it stays shared
    box.innerHTML = `<div class="pc-shh"><b>A playendgames+ course</b><span class="pc-st shared">playendgames+</span></div>`
      + `<p class="pc-link">Everyone can choose it in Choose a course. Its link still works: ${esc(courseLink(ed.id))}</p>`
      + `<button type="button" class="st-btn st-play" id="pce-sl">Share link</button>`;
    return;
  }
  if (ed.status === "shared") {
    box.innerHTML = `<div class="pc-shh"><b>Shared by link</b><span class="pc-st shared">Shared</span></div>`
      + `<p class="pc-link">${esc(courseLink(ed.id))} · only people with the link can see it</p>`
      + `<div class="pc-two"><button type="button" class="st-btn st-play" id="pce-sl">Share link</button><button type="button" class="st-btn st-alt" id="pce-stop">Stop sharing</button></div>`;
    return;
  }
  box.innerHTML = `<div class="pc-shh"><b>Share this course</b><span class="pc-st draft">Private</span></div>`
    + `<p class="crs-note">${n >= SHARE_MIN ? "Anyone with the link can see and play it. Only you can change it." : `A course needs at least ${SHARE_MIN} positions to share: add ${SHARE_MIN - n} more.`}</p>`
    + `<button type="button" class="st-btn st-play" id="pce-go"${n >= SHARE_MIN ? "" : " disabled"}>Share course</button>`;
}
async function setShared(on){
  try { ed.status = await rpc("share_player_course", {p_id: ed.id, p_share: on}); mine = null; drawEditor(); if (on) { loadPlayers(); shareLinkOut(); } }
  catch (e) { $("#pce-msg").textContent = sayErr(e, "Couldn’t change sharing. Check you’re online and try again."); }
}
export async function shareLinkOut(c = ed){
  const n = (c.positions || []).length;
  const text = ["Can you master this course?", c.name + " · " + n + " position" + (n === 1 ? "" : "s"), "https://" + courseLink(c.id)].join("\n");
  try { if (navigator.share) { await navigator.share({text}); return; } } catch (e) { if (e && e.name === "AbortError") return; }
  const out = isOpen("#pcp") ? "#pcp-msg" : isOpen("#pce") ? "#pce-msg" : "#pcs-msg";
  try { await navigator.clipboard.writeText(text); $(out).textContent = "Link copied to the clipboard"; }
  catch (e) { $(out).textContent = "Couldn’t share. Try again."; }
}
async function loadPlayers(){
  try { players = await rpc("course_players", {p_code: ed.id}); } catch (e) { players = {players: [], others: 0, err: true}; }
  drawPlayers();
}
const ago = d => {
  if (!d) return "Not played yet";
  const days = Math.round((Date.now() - new Date(d + "T12:00:00").getTime()) / 864e5);
  return days <= 0 ? "Today" : days === 1 ? "Yesterday" : days < 7 ? days + " days ago" : days < 14 ? "Last week" : new Date(d).toLocaleDateString("en-GB", {day: "numeric", month: "short"});
};
function drawPlayers(){
  const box = $("#pce-players"); if (!box || !ed || ed.status !== "shared") return;
  if (!players) { box.innerHTML = `<p class="crs-note">Loading…</p>`; $("#pce-doing").textContent = ""; return; }
  const all = players.players || [], f = $("#pce-filter").value.trim().toLowerCase();
  const list = all.filter(p => !f || String(p.name).toLowerCase().includes(f));
  const titles = new Map((ed.positions || []).map(p => [p.id, p.title || p.id]));
  $("#pce-doing").textContent = all.length + (players.others || 0) ? (all.length + (players.others || 0)) + " doing it" : "";
  box.innerHTML = list.map(p => {
    const st = stagesOf(p.positions || [], x => x.stage), n = (p.positions || []).length, open = openPlayer === p.name;
    return `<div class="pc-pl${open ? " open" : ""}"><button type="button" class="pc-plb" data-pl="${esc(p.name)}" aria-expanded="${open}">`
      + `<span class="pc-plh"><b>${esc(p.name)}</b><span>${ago(p.last)}</span></span>${stageBar(st, n)}`
      + `<span class="pc-plm"><b>${st[0]}</b> mastered of ${n}</span></button>`
      + (open ? `<div class="pc-pld">${(p.positions || []).map(x => `<div class="pc-pr">${ring(x.stage)}<span class="pc-prt">${esc(titles.get(x.id) || x.id)}</span>`
        + `<span>${x.tries ? x.tries + (x.tries === 1 ? " game" : " games") : "–"}</span><span>${x.tries ? Math.round(100 * x.wins / x.tries) + "%" : "–"}</span></div>`).join("")}</div>` : "")
      + `</div>`;
  }).join("")
    + (all.length && !list.length ? `<p class="crs-note">No players match.</p>` : "")
    + (!all.length && !players.others ? `<p class="crs-note">Nobody is doing this course yet. Share the link with your players.</p>` : "")
    + (players.others ? `<p class="crs-note">${players.others} player${players.others === 1 ? " hasn’t" : "s haven’t"} shared their progress.</p>` : "");
}
async function deleteCourse(){
  if (!confirm("Delete “" + ed.name + "”? Players doing it go back to King and pawn. This can’t be undone.")) return;
  try { await rpc("delete_player_course", {p_id: ed.id}); mine = null; closeEditor(); await loadMine(); drawMine(); refreshCourses(courseChanged); }
  catch (e) { $("#pce-msg").textContent = "Couldn’t delete the course. Check you’re online and try again."; }
}
async function setOfficial(){
  const on = !ed.official;
  if (on && !confirm("Make “" + ed.name + "” a playendgames+ course? Everyone can then choose it in Choose a course. Every daily and own position in it becomes a training position (a copy; an existing training copy is used), so players start it fresh.")) return;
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
function closeEditor(){ hide("#pce"); if (isOpen("#pcs")) { loadMine().then(drawMine); } if (edFrom && edFrom.isConnected) returnFocus(edFrom); }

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
    + list.map(x => `<button type="button" class="pc-prow" data-pfen="${esc(x.fen)}" aria-label="Play ${esc(x.title || x.id)}">${progressRing(4 - stageOfRow(x))}`
      + `<span class="crs-tt">${esc(x.title || x.id)}</span><span>${x.tries || "–"}</span><span>${x.tries ? Math.round(100 * (x.wins || 0) / x.tries) + "%" : "–"}</span></button>`).join("")
    + `</section><p class="crs-note">Tap a position to play it, signed in or not. Tips show only when you tap Tip.</p>`
    + `<div class="pc-foot"><button type="button" class="pc-lnk" id="pcp-share">Share this course</button>`
    + `<a class="pc-lnk pc-rep" href="mailto:hello@playendgames.com?subject=${encodeURIComponent("Report course " + p.id)}">Report this course</a></div>`;
}
async function doCourse(){
  if (!signedIn()) { $("#pcp-msg").textContent = "Sign in to do this course: Settings, at the top. Your progress is kept on your account."; return; }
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
  $("#pcask-name").innerHTML = n ? `<b>${esc(n)}</b><span>Your public name</span>` : `<b>No public name yet</b><span>Set one in Settings, Your profile, to share</span>`;
  $("#pcask-msg").textContent = "";
  show("#pcask"); $("#pcask-yes").focus({preventScroll: true});
}
async function answerShare(yes){
  if (yes && !pname()) { $("#pcask-msg").textContent = "Set a public name first: Settings, Your profile. Then share from My course."; return; }
  try { await rpc("set_course_sharing", {p_course: askFor.id, p_share: !!yes}); }
  catch (e) { $("#pcask-msg").textContent = sayErr(e, "Couldn’t save that. Check you’re online and try again."); return; }
  hide("#pcask"); refreshCourses();
  $("#pcp-msg").textContent = yes ? "You’re sharing your progress with " + (askFor.by || "the maker") + ". Change it any time on My course." : "Your progress isn’t shared. Change it any time on My course.";
}
// My course's line for a shared course you're doing (js/courses.js)
export async function setSharing(code, on){ await rpc("set_course_sharing", {p_course: code, p_share: on}); }

// The result screen's Add to course (js/courses.js endCourseCard): a daily, training or your own position
function endPos(){
  const id = G.idOf && G.fen0 ? G.idOf(G.fen0) : null; if (!id) return null;
  const f = favourites().find(x => x.id === id);
  return {id, fen: G.fen0, title: f ? f.title : (G.title || ""), level: f ? f.level : null, mine: f ? !!f.mine : false};
}
export function paintEndAdd(){ const b = $("#end-addc"); if (b) b.hidden = !(signedIn() && courseable(endPos())); }

// Escape: the topmost of these; true if it closed one
export function escPc(){
  if (isOpen("#pcask")) { hide("#pcask"); return true; }
  if (isOpen("#pcbig")) { hide("#pcbig"); return true; }   // v8.1
  if (isOpen("#pcadd")) { closeAdd(); return true; }
  if (!$("#pce-ask").hidden) { askC(null); return true; }   // v8.6
  if (isOpen("#pce")) { leaveEditor(closeEditor); return true; }
  if (isOpen("#pcp")) { closePage(); return true; }
  if (isOpen("#pcs")) { closeMine(); return true; }
  return false;
}
export function initPc(){
  $("#end-addc").addEventListener("click", () => { const o = endPos(); if (o) openAddToCourse(o); });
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
    const sh = e.target.closest("[data-share]"); if (sh) { shareFromCard(sh.dataset.share); return; }   // v8.1
    const b = e.target.closest("[data-open]"); if (b) { openEditor(b.dataset.open, b.dataset.at != null ? +b.dataset.at : null); return; }
    const card = e.target.closest("[data-card]"); if (card && !e.target.closest(".pc-strip")) openEditor(card.dataset.card);   // anywhere else on the card
  });
  $("#pce-x").addEventListener("click", () => leaveEditor(closeEditor));   // v8.6: may ask "Save changes?"
  $("#pce-ask-y").addEventListener("click", async () => { const t = askThen; askC(null); if (await saveDetails() && t) t(); });
  $("#pce-ask-n").addEventListener("click", () => { const t = askThen; askC(null);
    $("#pce-title").value = ed.name || ""; $("#pce-desc").value = ed.description || ""; $("#pce-by").value = ed.by || ""; if (t) t(); });
  $("#pce-ask").addEventListener("click", e => { if (e.target.id === "pce-ask") askC(null); });
  $("#pce-save").addEventListener("click", saveDetails);
  $("#pce-del").addEventListener("click", deleteCourse);
  $("#pce-sort").addEventListener("click", () => savePositions([...ed.positions].map((p, i) => [p, i]).sort((a, b) => lvlRank(a[0].difficulty) - lvlRank(b[0].difficulty) || a[1] - b[1]).map(x => x[0]), "Sorted by level, easiest first"));
  $("#pce-add").addEventListener("click", () => { adding = !adding; drawAdding(); });
  $("#pce-cands").addEventListener("click", e => {
    const b = e.target.closest("[data-addid]"); if (!b) return;
    const o = favourites().find(x => x.id === b.dataset.addid); if (!o) return;
    savePositions([...ed.positions, {id: o.id, fen: o.fen, title: o.title, difficulty: o.level}], "Added " + (o.title || o.id));
  });
  $("#pce-off").addEventListener("click", setOfficial);   // v8.1
  $("#pcbig-x").addEventListener("click", () => hide("#pcbig"));
  $("#pcbig").addEventListener("click", e => { if (e.target.id === "pcbig") hide("#pcbig"); });
  $("#pcbig-prev").addEventListener("click", () => openBig(bigAt - 1));
  $("#pcbig-next").addEventListener("click", () => openBig(bigAt + 1));
  $("#pcbig-play").addEventListener("click", () => { const p = ed.positions[bigAt]; ["#pcbig", "#pce", "#pcs"].forEach(hide); knowId(p.fen, p.id); playFen(p.fen); });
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
    else if (e.target.closest("#pce-stop")) { if (confirm("Stop sharing? The link stops working and players doing it go back to King and pawn.")) setShared(false); }
    else if (e.target.closest("#pce-sl")) shareLinkOut();
  });
  $("#pce-filter").addEventListener("input", drawPlayers);
  $("#pce-players").addEventListener("click", e => { const b = e.target.closest("[data-pl]"); if (b) { openPlayer = openPlayer === b.dataset.pl ? null : b.dataset.pl; drawPlayers(); } });
  $("#pcp-x").addEventListener("click", closePage);
  $("#pcp-body").addEventListener("click", e => {
    if (e.target.closest("#pcp-do")) { doCourse(); return; }
    if (e.target.closest("#pcp-edit")) { openEditor(page.id); return; }
    if (e.target.closest("#pcp-mc")) { openCourse(); return; }
    if (e.target.closest("#pcp-share")) { shareLinkOut(page); return; }
    const r = e.target.closest("[data-pfen]");
    if (r) { ["#pcp", "#pcs", "#pce"].forEach(hide); playFen(r.dataset.pfen); }
  });
  $("#pcask-yes").addEventListener("click", () => answerShare(true));
  $("#pcask-no").addEventListener("click", () => answerShare(false));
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
