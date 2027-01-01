/* =====================================================================
   playendgames+ — js/adminpage.js (from v6.1): the admin page (admin.html)
   =====================================================================
   A page of its own: it doesn't load the game's code (js/main.js), only the piece images
   (js/pieces.js), chess.js, the tip format (js/tipfmt.js) and the kind icons (js/kinds.js).
   Stockfish (js/engine.js, js/tablebase.js) is loaded only when asked to work something out. The sign-in
   is js/session.js, as in the game (from v10.1).

   - The list: every daily (D) and training (T) position. Admins see them all (row-level security);
     anyone else gets a note. Filters: Daily / Training, level, theme and status, kept on this device
     ("pe-admin-f"). Order: today and the days after it, daily positions with no date, training
     positions, then the daily positions already used (newest first).
       Level: from the engine rating (position_ratings.overall_difficulty: 1–2 Beginner, 3–4
       Intermediate, 5–6 Master, 7 Grandmaster) when it was rated on the same pieces, otherwise the
       position's difficulty; neither, "Not rated".
       Theme: a training position's theme up to its colon ("Rook endings: Lucena" → "Rook endings");
       a daily position's endgame category, in the same words where they match.
       Status: Position to confirm ("provisional" in the database), Confirmed, Used (a daily position whose day has come: date and pieces fixed)
       (v8.9.1: Archived, a training position deleted after it was played: only under that filter),
       and Check failed (a check in the rating failed, or the rating was done on other pieces).
   - A position (#p=D1234567; #new for a new one): the board; Edit pieces (a tray of pieces, the
     eraser and Clear, or paste a FEN; a Black-to-move FEN with Black winning is turned round and the
     colours swapped, as from v4.23); Confirm (admin_confirm_position), Play and Solution (on the
     page's own board), Tip checked (v10.11) and Delete (asks first; admin_delete_position); the details;
     the tip, written with the richer format and shown in a live preview exactly as players will see
     it; the engine rating; private notes; more about the position; Save (admin_save_position, which
     checks the rules: one position per day, today or later, no duplicate pieces, dates and pieces
     fixed once used or played).
   ===================================================================== */
import { PIMG } from "./pieces.js";
import { load, rest } from "./session.js";   // v10.1
import { liveEval } from "./liveeval.js";   // v9.0
import { slide, SLIDE_MS } from "./slide.js";   // v8.4
import { tipHtml, tipCheck, tipMore, tipEmpty, tipStudy, tipHeading, tipPlain, endOfBoard, nextNumber } from "./tipfmt.js";
import { kindSvg } from "./kinds.js";

const $ = s => document.querySelector(s);
const FILTERS = "pe-admin-f";
// v6.21: Solution / Play on the page's own board (tStart, tStop, tTap below)
const T = {mode: null, c: null, last: null, sel: null, msg: "", ver: 0, t: null, start: "", busy: false};
const T_PACE = 900, T_MAX = 200;
const TIP_MAX = 2000;
const NO_STUDY = "Studies are for training positions. Take out [study] to save it as a tip.";   // v8.9
const TITLE_MAX = 30;   // v6.6: a typed title up to 30 characters everywhere (60 before); one made from the pieces can be longer
function titleCount(){
  const t = document.querySelector('#fm [name="title"]'), n = $("#title-n"); if (!t || !n) return;
  n.textContent = t.value.length + " of " + TITLE_MAX + " characters" + (t.value.length > TITLE_MAX ? " (made from the pieces: change it or leave it)" : "");
}   // positions.tip's limit (280 before v6.1)
const START_FEN = "4k3/8/8/8/8/8/8/4K3 w - - 0 1";   // a new position starts with the two kings
const STILL_WIN_CP = 150;   // as js/analysis.js: over +1.5 is winning

/* ---------- small helpers ---------- */
const esc = t => String(t == null ? "" : t).replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"})[c]);
const localDay = () => { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };
const today = localDay();
const nice = d => d ? new Date(d + "T12:00:00").toLocaleDateString("en-GB", {weekday: "short", day: "numeric", month: "short", year: "numeric"}).replace(",", "") : "";   // "Fri 4 Dec 2026", as the daily titles
const when = t => t ? new Date(t).toLocaleString("en-GB", {day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit"}) : "";
const key = f => String(f || "").split(" ").slice(0, 4).join(" ");
const LEVELS = {beginner: "Beginner", intermediate: "Intermediate", master: "Master", grandmaster: "Grandmaster"};
const levelOf = n => n <= 2 ? "beginner" : n <= 4 ? "intermediate" : n <= 6 ? "master" : "grandmaster";
// v6.8: five categories (private.fen_endgame_category): pawns only; rooks only; bishops and knights only;
// rooks with minor pieces; anything with a queen
const CATS = {pawn: "King and pawn", rook: "Rook endings", minor_piece: "Minor", rook_minor: "Mixed", queen: "Queen endings"};   // v9.8: Minor and Mixed, as players see; the others match training themes, which the list groups with them
const MEASURES = [["length", "Length"], ["margin", "Margin"], ["narrow", "Narrow path"], ["material", "Material"], ["forgiveness", "Forgiveness"]];
const nm = k => String(k).replace(/_/g, " ").replace(/^./, c => c.toUpperCase());
const val = v => v == null ? "–" : typeof v === "object" ? JSON.stringify(v) : typeof v === "boolean" ? (v ? "yes" : "no") : String(v);
const TICK = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5 9-10"/></svg>`;
const WARN = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3 2.5 20h19z"/><path d="M12 10v4.5M12 17.5v.1"/></svg>`;
const BULB = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.4 1 1.1 1 1.8V16h5v-.3c0-.7.4-1.4 1-1.8A6 6 0 0 0 12 3z"/></svg>`;
const COPY = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/></svg>`;
const XICON = `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>`;
const LOCK = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>`;

/* ---------- the data ---------- */
let all = [];   // positions (D and T), as from the database
const ratings = new Map();   // position ID → {overall_difficulty, checks, fen} (for the tiles)
const fullRatings = new Map();
let courses = [];   // training_courses rows {id, name, description, status, place} (v6.2; status Live / In development from v6.15)
// v10.11: in Rob's order, then those with no place (all of them until one is moved) A to Z, as the app has them
const courseAZ = new Intl.Collator("en-GB", {numeric: true, sensitivity: "base"});
function sortCourses(){ const pl = c => c.place == null ? Infinity : c.place; courses.sort((a, b) => (pl(a) === pl(b) ? 0 : pl(a) - pl(b)) || courseAZ.compare(a.name, b.name)); }
const stats = new Map();   // position ID → admin_position_stats(), for the Played box (v6.2)   // position ID → its whole position_ratings row, or null (for the edit page)

const kindOf = p => p.new ? p.kind : /^T/.test(p.id) ? "training" : "daily";
const isUsed = p => !p.new && kindOf(p) === "daily" && !!p.daily_date && p.daily_date <= today;
/* v6.8: the 2026 back-catalogue, daily positions dated before the site's first daily day (4 December 2026),
   filled by the nightly gap filler. Their date and pieces are fixed like a used day's, but they were never
   anyone's daily position, so they can still be confirmed or deleted (nobody played → the database allows it). */
const SITE_START = "2026-12-04";
const isBack = p => !p.new && kindOf(p) === "daily" && !!p.daily_date && p.daily_date < SITE_START;
// v6.15: a course's name as the pick-lists show it
const courseLabel = c => c.name + (c.status === "development" ? " (in development)" : "");
const usedBy = id => all.filter(x => x.training_course === id).length;
function courseOptions(sel){
  return `<option value="">No course</option>` + courses.map(c => `<option value="${esc(c.id)}"${sel === c.id ? " selected" : ""}>${esc(courseLabel(c))}</option>`).join("");
}
// v6.15: the same pieces as the other type (D ↔ T), found by the pieces (fen_key)
const twinOf = p => p.new ? null : all.find(x => x.id !== p.id && kindOf(x) !== kindOf(p) && key(x.fen) === key(p.fen)) || null;
function facts(p){
  const kind = kindOf(p), r = ratings.get(p.id), rated = !!r && key(r.fen) === key(p.fen);
  const n = rated ? +r.overall_difficulty : null;
  const level = n ? levelOf(n) : (p.difficulty || null);
  const theme = kind === "training" ? ((p.theme || "").split(":")[0].trim() || "No theme") : (CATS[p.endgame_category] || "Other");
  const fails = rated ? Object.entries(r.checks || {}).filter(([, o]) => o && o.level === "fail").map(([k]) => nm(k)) : [];
  const warn = fails.length ? (fails.length === 1 ? "Check failed: " + fails[0] : fails.length + " checks failed")
             : r && !rated ? "Rated on other pieces" : "";
  const status = isUsed(p) && !isBack(p) ? "used" : (p.status || "confirmed");
  const name = kind === "training" ? (p.title || p.id) : p.daily_date ? nice(p.daily_date) : "No date";
  return {kind, n, level, theme, warn, status, name};
}
function order(a, b){
  const g = p => { const k = kindOf(p); return k === "training" ? 2 : isUsed(p) ? 3 : p.daily_date ? 0 : 1; };
  const ga = g(a), gb = g(b);
  if (ga !== gb) return ga - gb;
  if (ga === 0) return a.daily_date < b.daily_date ? -1 : 1;
  if (ga === 3) return a.daily_date > b.daily_date ? -1 : 1;
  return String(a.created_at || "") < String(b.created_at || "") ? -1 : 1;
}

/* ---------- start ---------- */
/* v9.6: Notes are in position_notes, which only admins can read. All of them come in with the list, and the page stops
   with an error if they can't, so a Save can never clear a note that wasn't seen. A database from before v9.6 (no such
   table: 404): they're still on the positions */
async function loadNotes(){
  const out = new Map();
  try {
    for (let at = 0; ; at += 1000) {
      const r = await rest("position_notes?select=position_id,note&order=position_id&limit=1000&offset=" + at);
      (r || []).forEach(x => out.set(x.position_id, x.note));
      if (!r || r.length < 1000) return out;
    }
  } catch (e) { if (e.status === 404) return null; throw e; }
}
async function boot(){
  const out = t => { $("#ad-out").innerHTML = t; $("#ad-out").hidden = false; $("#ad-in").hidden = true; };
  if (!load()) { out(`Sign in with an admin account on the main page first, then come back. <a href="./">Sign in on playendgames+</a>`); return; }
  try {
    const me = await rest("profiles?select=account_type");
    if (!me || !me[0] || me[0].account_type !== "admin") { out("This account isn’t an admin. Only admins can use this page."); return; }
    const [rows, rs, cs, notes] = await Promise.all([
      rest("positions?select=*&or=(id.like.D*,id.like.T*)&order=daily_date.asc.nullslast,created_at.asc"),
      rest("position_ratings?select=position_id,overall_difficulty,weighted,checks,fen").catch(() => []),
      rest("training_courses?select=id,name,description,status,place,code&order=name")   // v11.0: its P code; v10.11: place; without them before those database changes
        .catch(() => rest("training_courses?select=id,name,description,status,place&order=name")).catch(() => rest("training_courses?select=id,name,description,status&order=name")).catch(() => []),
      loadNotes()
    ]);
    courses = cs || []; sortCourses();
    all = rows || [];
    if (notes) all.forEach(x => { x.notes = notes.get(x.id) || ""; });
    for (const r of rs || []) ratings.set(r.position_id, r);
  } catch (e) {
    out(e && e.status === 401 ? `Your sign-in has run out. <a href="./">Sign in on playendgames+</a>, then come back.` : "Couldn’t load the positions. Check you’re online and reload the page.");
    return;
  }
  $("#ad-out").hidden = true; $("#ad-in").hidden = false;
  readFilters(); drawList(); route();
}

/* ---------- the list ---------- */
const NO_FILTERS = {level: "all", theme: "all", status: "all", course: "all"};
let F = {type: "daily", ...NO_FILTERS};   // v6.2: Daily or Training (no All), Daily first
function readFilters(){
  try { Object.assign(F, JSON.parse(localStorage.getItem(FILTERS) || "{}")); } catch (e) {}
  if (F.type !== "training") F.type = "daily";   // v6.1's "All" falls back to Daily
  if (!F.course) F.course = "all";
}
function keepFilters(){ try { localStorage.setItem(FILTERS, JSON.stringify(F)); } catch (e) {} }
// The drop-downs offer only what fits the chosen type (v6.2)
function themes(){
  const of = all.filter(p => kindOf(p) === F.type && (F.status === "archived") === (p.status === "archived"));
  const s = $("#f-theme"), have = [...new Set(of.map(p => facts(p).theme))].sort();
  s.innerHTML = `<option value="all">All</option>` + have.map(t => `<option value="${esc(t)}">${esc(t)}</option>`).join("");
  if (F.theme !== "all" && !have.includes(F.theme)) F.theme = "all";
  const st = F.type === "daily"
    ? [["all", "All"], ["provisional", "Position to confirm"], ["confirmed", "Confirmed"], ["tips", "Tip to check"], ["used", "Used"], ["check", "Check failed"]]
    : [["all", "All"], ["provisional", "Position to confirm"], ["confirmed", "Confirmed"], ["tips", "Tip to check"], ["check", "Check failed"], ["archived", "Archived"]];   // v8.9.1: a played training position that was deleted
  $("#f-status").innerHTML = st.map(([v, t]) => `<option value="${v}">${t}</option>`).join("");
  if (!st.some(([v]) => v === F.status)) F.status = "all";
  const c = $("#f-course");
  c.innerHTML = F.type === "daily" ? `<option value="all">–</option>`
    : `<option value="all">All</option>` + courses.map(x => `<option value="${esc(x.id)}">${esc(courseLabel(x))}</option>`).join("") + `<option value="none">No course</option>`;
  c.disabled = F.type === "daily";   // daily positions have no course
  if (F.type === "daily" || (F.course !== "none" && F.course !== "all" && !courses.some(x => x.id === F.course))) F.course = "all";
}
/* v10.11: a tip is checked once an admin has said so (positions.tip_checked_at); the database takes the mark off when its
   words change. "" no tip, "todo", "done". On the page being edited, words typed but not saved are still to check */
const tipState = p => !String(p.tip || "").trim() ? "" : p.tip_checked_at ? "done" : "todo";
function tipNow(){
  const was = cur.new ? null : all.find(x => x.id === cur.id);
  return tipState(Object.assign({}, cur, was && String(was.tip || "").trim() !== String(cur.tip || "").trim() ? {tip_checked_at: null} : {}));
}
// In the list with the filters as they are; status: another status than the filter's
function listed(p, status = F.status){
  const f = facts(p);
  return f.kind === F.type
    && (F.type !== "training" || F.course === "all" || (F.course === "none" ? !p.training_course : p.training_course === F.course))
    && (F.level === "all" || (F.level === "none" ? !f.level : f.level === F.level))
    && (F.theme === "all" || f.theme === F.theme)
    && (status === "archived") === (f.status === "archived")   // v8.9.1: archived ones only under Archived
    && (status === "all" || (status === "check" ? !!f.warn : status === "tips" ? tipState(p) === "todo" : f.status === status));
}
const shown = () => all.slice().sort(order).filter(p => listed(p));
// The next one after this that ok() says yes to, in the list's order. v7.2: after Confirm, the next position to confirm;
// v10.11: after Tip checked, the next tip to check; after Delete, the next in the list
function nextOf(id, ok){
  const list = all.slice().sort(order), i = list.findIndex(p => p.id === id);
  return list.slice(i + 1).find(ok) || null;
}
// The filter's own status, unless it's one the position being done has just left
const also = (p, mine) => F.status === "all" || F.status === mine || listed(p);
const nextProvisional = id => nextOf(id, p => listed(p, "provisional") && also(p, "provisional"));
const nextTip = id => nextOf(id, p => listed(p, "tips") && also(p, "tips"));
function goNext(next, msg){ flash = msg; history.replaceState(null, "", "#p=" + next.id); route(); window.scrollTo(0, 0); }
function miniBoard(fen){
  let html = "", sq = 0;
  for (const ch of String(fen).split(" ")[0].replace(/\//g, "")) {
    const n = /\d/.test(ch) ? +ch : 1;
    for (let i = 0; i < n; i++, sq++) {
      const img = /\d/.test(ch) ? "" : `<img src="${PIMG[(ch === ch.toUpperCase() ? "w" : "b") + ch.toLowerCase()]}" alt="">`;
      html += `<i class="${(Math.floor(sq / 8) + sq) % 2 ? "d" : "l"}">${img}</i>`;
    }
  }
  return `<span class="mb2" aria-hidden="true">${html}</span>`;
}
function tile(p){
  const f = facts(p);
  const mark = f.status === "used" ? `<span class="mk-used">${p.daily_date === today ? "TODAY" : "USED"}</span>`
    : f.status === "provisional" ? `<span class="mk prov" title="Position to confirm" aria-label="Position to confirm">${TICK}</span>`
    : f.status === "archived" ? `<span class="mk-used">ARCHIVED</span>`
    : `<span class="mk conf" title="Confirmed" aria-label="Confirmed">${TICK}</span>`;
  const sub = [p.id, f.n ? "rating " + f.n : "", kindOf(p) === "training" ? (p.theme || "") : f.theme].filter(Boolean).join(" · ");
  return `<button type="button" class="ad-t" data-id="${esc(p.id)}">
    <span class="ad-th"><span class="pill${f.level ? "" : " none"}">${f.level ? LEVELS[f.level] : "Not rated"}</span><span class="sp"></span>${mark}</span>
    ${miniBoard(p.fen)}
    <span class="ad-tn">${kindSvg(f.kind)}<span>${esc(f.name)}</span></span>
    <span class="ad-ts">${esc(sub)}</span>
    ${f.warn ? `<span class="ad-warn">${WARN}${esc(f.warn)}</span>` : ""}
  </button>`;
}
function drawList(){
  for (const b of document.querySelectorAll("#f-type button")) b.setAttribute("aria-pressed", String(b.dataset.v === F.type));
  themes();
  $("#f-level").value = F.level; $("#f-theme").value = F.theme; $("#f-status").value = F.status; $("#f-course").value = F.course;
  const list = shown(), prov = list.filter(p => facts(p).status === "provisional").length;
  $("#f-n").textContent = list.length + (list.length === 1 ? " position" : " positions");
  $("#f-conf").textContent = "· " + (prov ? prov + " to confirm" : "none to confirm");
  $("#f-clear").hidden = F.level === "all" && F.theme === "all" && F.status === "all" && F.course === "all";
  const add = F.status === "all" || F.status === "provisional" || F.status === "confirmed";
  $("#grid").innerHTML = (add ? `<button type="button" class="ad-t ad-new" id="ad-newbtn">
      <span class="ad-th"><span class="pill green">Create</span></span>
      <span class="mb2" aria-hidden="true"><span class="ad-plus"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg></span></span>
      <span class="ad-tn"><span>New position</span></span>
      <span class="ad-ts">${F.type === "training" ? "Training" : "Daily"}</span>
    </button>` : "") + list.map(tile).join("")
    + (list.length ? "" : `<p class="ad-note" style="grid-column:1/-1">No positions match these filters.</p>`);
}
$("#f-type").addEventListener("click", e => { const b = e.target.closest("button"); if (!b) return; F.type = b.dataset.v; keepFilters(); drawList(); });
for (const [id, k] of [["#f-level", "level"], ["#f-theme", "theme"], ["#f-status", "status"], ["#f-course", "course"]])
  $(id).addEventListener("change", e => { F[k] = e.target.value; keepFilters(); drawList(); });
$("#f-clear").addEventListener("click", () => { F = {type: F.type, ...NO_FILTERS}; keepFilters(); drawList(); });
let listY = 0;
$("#grid").addEventListener("click", e => {
  const t = e.target.closest(".ad-t"); if (!t) return;
  listY = window.scrollY; fromList = true;
  location.hash = t.id === "ad-newbtn" ? "#new" + (F.type === "training" ? "-training" : "") : "#p=" + t.dataset.id;
});

/* ---------- the two pages (the address after #) ---------- */
function route(){
  const h = location.hash;
  const m = /^#p=([DT]\d{7})$/.exec(h);
  if (fromCourses && h !== fromCourses) fromCourses = null;   // gone on to something else here: Back is this page's again
  if (m) {
    const p = all.find(x => x.id === m[1]);
    if (p) { openEdit(p); return; }
    $("#list-msg").textContent = m[1] + " wasn’t found.";
  } else if (/^#new/.test(h)) { openNew(/training/.test(h) ? "training" : "daily"); return; }
  showList();
}
function showList(){
  cur = null; $("#edit-v").hidden = true; $("#list-v").hidden = false;
  document.title = "Admin · playendgames+";
  drawList();
  requestAnimationFrame(() => window.scrollTo(0, listY));
}
addEventListener("hashchange", () => { if (all.length || !$("#ad-in").hidden) route(); });

/* ---------- one position ---------- */
let cur = null;   // the position being edited: a copy of its row (with what's typed), or {new: true, kind, …}
let E = {on: false, b: {}, sel: "wk", msg: "", bad: false};   // the pieces editor
let dirty = false;

let flash = "";   // v6.15: said once on the next position page opened (after Copy as …)
function openEdit(p){
  tStop(); cur = Object.assign({}, p); dirty = false; E.on = false; E.msg = ""; picks = [];
  showEdit();
  if (flash) { say(flash, "good"); flash = ""; }
  loadRating(p.id); loadStats(p.id); loadTipCom(p.id);
}
function openNew(kind){
  const me = (() => { try { return localStorage.getItem("pe-name") || ""; } catch (e) { return ""; } })();
  cur = {new: true, kind, id: "", fen: START_FEN, title: "", daily_date: null, start_eval: null, source: "", notes: "",
         set_by_name: kind === "training" ? "" : me, theme: "", tip: "", status: ""};
  dirty = false; picks = [];
  startEditing("Place the pieces (White to move), or paste a FEN.");
  showEdit();
}
function showEdit(){
  $("#list-v").hidden = true; $("#edit-v").hidden = false;
  drawEdit();
  window.scrollTo(0, 0);
}

function boardFrom(fen){
  const b = {}; let r = 8;
  for (const row of String(fen).split(" ")[0].split("/")) {
    let f = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) { f += +ch; continue; }
      b["abcdefgh"[f] + r] = (ch === ch.toUpperCase() ? "w" : "b") + ch.toLowerCase();
      f++;
    }
    r--;
  }
  return b;
}
function fenFrom(b){
  let s = "";
  for (let r = 8; r >= 1; r--) {
    let empty = 0;
    for (let f = 0; f < 8; f++) {
      const k = b["abcdefgh"[f] + r];
      if (!k) { empty++; continue; }
      if (empty) { s += empty; empty = 0; }
      s += k[0] === "w" ? k[1].toUpperCase() : k[1];
    }
    if (empty) s += empty;
    if (r > 1) s += "/";
  }
  return s + " w - - 0 1";
}
// As js/controls.js's edProblem: what's wrong with the pieces, or ""
function problem(b){
  const v = Object.values(b), n = k => v.filter(x => x === k).length;
  if (n("wk") !== 1 || n("bk") !== 1) return "Each side needs exactly one king.";
  for (const [sq, k] of Object.entries(b)) if (k[1] === "p" && (sq[1] === "1" || sq[1] === "8")) return "Pawns can’t stand on the first or last rank.";
  const ks = Object.keys(b).filter(q => b[q][1] === "k");
  if (Math.abs(ks[0].charCodeAt(0) - ks[1].charCodeAt(0)) <= 1 && Math.abs(ks[0][1] - ks[1][1]) <= 1) return "The kings can’t stand next to each other.";
  const fen = fenFrom(b);
  const c2 = new Chess(); if (c2.load(fen.replace(" w ", " b ")) && c2.in_check()) return "Black is in check, but it’s White to move.";
  const c = new Chess(); if (!c.load(fen)) return "That position isn’t valid.";
  if (c.in_checkmate()) return "That position is already checkmate.";
  if (c.in_stalemate()) return "That position is already stalemate.";
  return "";
}
function startEditing(msg){ E.on = true; E.b = boardFrom(cur.fen); E.msg = msg || "Tap a piece below, then the squares. Or paste a FEN."; E.bad = false; }
// What the pieces on the board are now (the editor's while editing a new position)
const liveFen = () => cur.new && E.on ? fenFrom(E.b) : cur.fen;

function boardHtml(b, editing){
  let html = "";
  for (let r = 8; r >= 1; r--) for (let f = 0; f < 8; f++) {
    const sq = "abcdefgh"[f] + r, k = b[sq], cls = (f + r) % 2 ? "d" : "l";   // a1 dark
    const co = (f === 7 ? `<span class="ad-co r">${r}</span>` : "") + (r === 1 ? `<span class="ad-co f">${"abcdefgh"[f]}</span>` : "");
    const img = k ? `<img src="${PIMG[k]}" alt="">` : "";
    html += editing
      ? `<button type="button" class="${cls}" data-sq="${sq}" aria-label="${sq} ${k ? (k[0] === "w" ? "white " : "black ") + PN[k[1]] : "empty"}">${co}${img}</button>`
      : `<span class="${cls}">${co}${img}</span>`;
  }
  return html;
}
const PN = {k: "king", q: "queen", r: "rook", b: "bishop", n: "knight", p: "pawn"};
const TRAY = ["wk", "wq", "wr", "wb", "wn", "wp", "x", "bk", "bq", "br", "bb", "bn", "bp", "clear"];

// v10.11: Tip to check / Tip checked, in the row under the board and beside the tip's Save
const TICKB = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle class="tick-bg" cx="12" cy="12" r="9"/><path class="tick" d="M8 12.4l2.8 2.8L16.2 9.6"/></svg>`;
const TIPW = {"": "No tip", todo: "Tip to check", done: "Tip checked"}, TIPC = {"": "", todo: "todo", done: "on"};
function tipBtn(id, cls = ""){ const s = tipNow(); return `<button type="button" id="${id}" class="${cls}tipck ${TIPC[s]}"${tipOff(s) ? " disabled" : ""} aria-pressed="${s === "done"}">${TICKB}<span>${TIPW[s]}</span></button>`; }
const tipOff = s => !s || cur.new || !!T.mode || cur.status === "archived";
function paintTip(){
  const s = tipNow();
  for (const b of document.querySelectorAll("#edit-v .tipck")) {
    b.classList.toggle("todo", s === "todo"); b.classList.toggle("on", s === "done"); b.disabled = tipOff(s);
    b.setAttribute("aria-pressed", String(s === "done")); b.lastElementChild.textContent = TIPW[s];
  }
}
function statusPill(){
  if (cur.new) return `<span class="pill green">New</span>`;
  if (isUsed(cur) && !isBack(cur)) return `<span class="pill none">${cur.daily_date === today ? "Today" : "Used"}</span>`;
  if (cur.status === "archived") return `<span class="pill none">Archived</span>`;   // v8.9.1
  return cur.status === "provisional" ? `<span class="pill">Position to confirm</span>` : `<span class="pill solid">Confirmed</span>`;
}
function heading(){
  const kind = kindOf(cur);
  if (kind === "training") return cur.title || (cur.new ? "New training position" : cur.id);
  return cur.daily_date ? nice(cur.daily_date) : cur.new ? "New daily position" : "No date yet";
}

function drawEdit(){ drawEdit0(); paintSave(); if (E.on) askLive(); else { live.stop(); liveNow = null; } }
function drawEdit0(){
  const p = cur, kind = kindOf(p), used = isUsed(p), f = facts(p);
  const r = ratings.get(p.id), rated = !p.new && !!r && key(r.fen) === key(p.fen);
  const levelLine = p.new ? "Rated overnight once saved" : rated ? "From the engine rating, " + r.overall_difficulty + " of 7"
    : r ? "Rated on other pieces: re-rated overnight" : "Not rated yet: rated overnight";
  const trainingThemes = [...new Set(all.filter(x => /^T/.test(x.id) && x.theme).map(x => x.theme))].sort();
  const sel = E.sel, twin = twinOf(p);
  $("#edit-v").innerHTML = `
  <div class="ad-eh">
    <button class="gear" type="button" id="ed-back" aria-label="Back to the positions" title="Back to the positions"><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg></button>
    <div class="tt"><div class="code">${p.new ? "New" : esc(p.id)} · ${kind === "training" ? "Training" : "Daily"}</div><h1 id="ed-title">${esc(heading())}</h1></div>
    <span class="ad-fsp" aria-hidden="true"></span>
    <button type="button" class="ad-fsave" id="fsave" aria-label="Save (no changes)"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 3h11l4 4v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a1 1 0 0 1 1-2z"/><path d="M8 3v5h7V3"/><rect x="7" y="13" width="10" height="6" rx="1"/></svg><span class="dot" aria-hidden="true"></span></button>
  </div>
  <div class="ad-eh2">${statusPill()}<span class="adm-tag">ADMIN</span><span class="ad-lv">${p.new ? "" : rated && f.level ? "Level " + esc(r.overall_difficulty) + " · " + LEVELS[f.level] : "Not rated"}</span></div>
  <div class="ad-stats" id="ed-stats">${statsHtml()}</div>

  <div class="bd" id="bd">${T.mode ? tBoardHtml() : boardHtml(E.on ? E.b : boardFrom(p.fen), E.on)}</div>
  ${T.mode ? `<p class="msg ad-tmsg" id="tmsg" aria-live="polite">${esc(T.msg)}</p>` : ""}
  ${E.on ? `
  <div class="tray" role="group" aria-label="Pieces">${TRAY.map(k => k === "clear"
      ? `<button type="button" data-k="clear" aria-label="Clear the board">Clear</button>`
      : `<button type="button" data-k="${k}" aria-pressed="${sel === k}" aria-label="${k === "x" ? "Eraser" : (k[0] === "w" ? "White " : "Black ") + PN[k[1]]}">${k === "x"
        ? `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 20H8.5L3.5 15a2 2 0 0 1 0-2.8l9-9a2 2 0 0 1 2.8 0l5 5a2 2 0 0 1 0 2.8L13 18.3"/><path d="M7 9.5l7.5 7.5"/></svg>`
        : `<img src="${PIMG[k]}" alt="">`}</button>`).join("")}</div>
  <div class="ad-fen"><label class="sr-only" for="ed-fen">FEN</label><input id="ed-fen" value="${esc(fenFrom(E.b))}" spellcheck="false" autocomplete="off" enterkeyhint="done"></div>
  <p class="msg${E.bad ? " bad" : ""}" id="ed-msg" aria-live="polite" style="margin:8px 0 0">${esc(E.msg)}</p>
  ${p.new ? "" : `<div class="ad-edrow"><button class="btn2 main" type="button" id="ed-use">Use these pieces</button><button class="btn2" type="button" id="ed-cancel">Cancel</button></div>`}`
  : `
  <div class="ad-fen">
    <button class="btn2" type="button" id="ed-pieces"${T.mode ? " disabled" : used ? ` disabled title="Its pieces are fixed: it has already been the daily position"` : ""}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20l4-1 11-11-3-3L5 16z"/></svg>Edit pieces</button>
    <label class="sr-only" for="ed-fenro">FEN</label><input id="ed-fenro" value="${esc(p.fen)}" readonly${T.mode ? " disabled" : ""}>
  </div>`}

  <div class="acts" role="toolbar" aria-label="This position">
    <button type="button" id="t-conf" class="${p.new ? "" : p.status === "confirmed" ? "on" : p.status === "provisional" ? "todo" : ""}"${p.new || T.mode || (used && !isBack(p)) ? " disabled" : ""} aria-pressed="${p.status === "confirmed" && !p.new}">${TICKB}${p.new ? "Position to confirm" : p.status === "confirmed" ? "Position confirmed" : p.status === "archived" ? "Restore" : "Position to confirm"}</button>
    ${tipBtn("t-tip")}
    <button type="button" id="t-play"${T.mode === "sol" ? " disabled" : ""}>${T.mode === "play" ? `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4.5V9h4.5"/></svg>Reset` : `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>Play`}</button>
    <button type="button" id="t-sol"${T.mode === "play" ? " disabled" : ""}>${T.mode === "sol" ? `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>Stop` : `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.5 18h5"/><path d="M10.3 21h3.4"/><path d="M12 3a6 6 0 0 0-3.7 10.7c.7.6 1.2 1.4 1.2 2.3V16h5c0-.9.5-1.7 1.2-2.3A6 6 0 0 0 12 3z"/></svg>Solution`}</button>
    <button type="button" id="t-del" class="del"${p.new || T.mode || p.status === "archived" || (used && !isBack(p)) ? " disabled" : ""}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16"/><path d="M9.5 7V4.5h5V7"/><path d="M6 7l1 12.2A2 2 0 0 0 9 21h6a2 2 0 0 0 2-1.8L18 7"/></svg>Delete</button>
  </div>
  <div class="ask" id="ask" role="alertdialog" aria-labelledby="ask-t" hidden><span id="ask-t"></span><button class="btn2 yes" type="button" id="ask-yes"></button><button class="btn2" type="button" id="ask-no">Cancel</button></div>
  <p class="msg" id="msg" aria-live="polite"></p>

  <form id="fm" novalidate>
  <!-- v6.21: the Tip box first, above Details -->
  <section class="card" aria-labelledby="h-tip">
    <div class="hr"><h2 id="h-tip">Tip${p.new ? "" : " for " + esc(p.id)}</h2></div>
    <div class="tbar" role="toolbar" aria-label="Add to the tip">
      <button type="button" class="b" data-ins="bold" aria-label="Bold" title="Bold: **words**">B</button>
      <button type="button" data-ins="board" title="A board with this position’s pieces: [board: current]"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M3 15h18M9 3v18M15 3v18"/></svg>Board</button>
      <button type="button" data-ins="arrow" title="An arrow"><i style="width:14px;height:4px;border-radius:2px;background:#2F7D4F"></i>Arrow</button>
      <button type="button" data-ins="dotted" title="A dotted arrow"><i style="width:14px;height:4px;border-radius:2px;background:repeating-linear-gradient(90deg,#E08A00 0 3px,transparent 3px 6px)"></i>Dotted</button>
      <button type="button" data-ins="square" title="A shaded area"><i style="width:12px;height:12px;box-sizing:border-box;border:1.5px solid #2F6FD6;background:rgba(47,111,214,.18);border-radius:4px"></i>Area</button>
      <button type="button" data-ins="number" title="A number on a square"><i style="width:16px;height:16px;border-radius:50%;background:#2F7D4F;color:#fff;font:700 10px/16px Inter,system-ui,sans-serif;text-align:center">1</i>Number</button>
    </div>
    <div class="f"><label class="sr-only" for="tip">Tip text</label>
      <div class="tbox"><div class="tgut" id="tip-g" aria-hidden="true"></div><div class="tw"><div class="tmir" id="tip-m" aria-hidden="true"></div><textarea name="tip" id="tip" rows="7" maxlength="${TIP_MAX}" spellcheck="true" placeholder="Shown to players behind Show tip, before the first move. Blank: no tip.">${esc(p.tip)}</textarea></div></div>
      <span class="hint" id="tip-n"></span></div>
    <p class="tcheck" id="tip-c" aria-live="polite"></p>
    <details class="more"><summary>How to write a richer tip</summary>
      <dl>
        <dt>**words**</dt><dd>bold</dd>
        <dt>[board: FEN]</dt><dd>a small board, on its own line (Board adds the pieces above)</dd>
        <dt>[board: current]</dt><dd>this position’s own starting pieces (follows any change to them)</dd>
        <dt>[arrow: b5-b8 green]</dt><dd>an arrow from one square to another</dd>
        <dt>[square: b5-e8 blue]</dt><dd>a shaded area between two corners, or one square: [square: b5]</dd>
        <dt>[number: d6 1 green]</dt><dd>a number on a square, 1 to 99, for the order of moves; numbers of one colour with words only on the first share a line in the key</dd>
        <dt>Key</dt><dd>words after an arrow, square or number code are its line in the key</dd>
        <dt>[show more]</dt><dd>on its own line: what follows is hidden until Show more is tapped (use as many as you like)</dd>
        <dt>[study]</dt><dd>on the first line: the button and heading say Study, with a book, for a longer walk-through (training positions; a daily has a tip)</dd>
        <dt>**Evaluate**</dt><dd>in a study, on its own line: a heading with its icon. The same for **Attack**, **Defend**, **Weaken** and **Simplify**</dd>
      </dl>
      <h4 class="cols-h">Colours</h4>
      <ul class="cols">
        <li><i style="background:#2F7D4F"></i><b>green</b> · your plan, the winning moves</li>
        <li><i style="background:#E08A00"></i><b>orange</b> · the opponent’s best try, a threat</li>
        <li><i style="background:#2F6FD6"></i><b>blue</b> · key squares or key zones to highlight</li>
        <li><i style="background:#B3261E"></i><b>red</b> · a mistake, squares to avoid</li>
        <li><i style="background:repeating-linear-gradient(90deg,var(--ink) 0 3px,transparent 3px 7px)"></i><b>dotted</b> · with any colour, on arrows and squares</li>
      </ul>
      <h4 class="cols-h">Examples</h4>
      <ul class="cols ex">
        <li><code>[board: 8/8/8/8/3kp3/R7/7r/4K3]</code> a board of its own (only the pieces part of a FEN is needed)</li>
        <li><code>[arrow: b5-b8]</code> a green arrow</li>
        <li><code>[arrow: g5-f6 orange dotted]</code></li>
        <li><code>[square: b5-e8]</code> a blue area</li>
        <li><code>[square: e4 red]</code> one square</li>
        <li><code>[square: c6-e6 green dotted]</code></li>
        <li><code>[number: d6 1]</code> a green 1</li>
        <li><code>[number: e4 2 orange]</code> an orange 2</li>
        <li><code style="white-space:pre-line">[number: a3 1] Your rook’s route\n[number: b3 2]\n[number: b8 3]</code> three squares, one line in the key: “1–3 Your rook’s route”</li>
      </ul>
      <p class="ad-note" style="margin:6px 0 0;font-size:.82rem">Any other word (e.g. yellow) is shown in red under the tip box, and the tip won’t save until it’s fixed.</p>
    </details>
    <div class="tlab">LIVE PREVIEW</div>
    <div class="tprev"><div class="tc-head ph"><span class="ph-g" aria-hidden="true"></span><div class="ph-r"><span class="tc-ic ph-i">${BULB}</span><h3>Tip</h3><span class="gear" aria-hidden="true"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></span></div></div><div class="tbody" id="tip-p"></div><p class="tc-more" id="tip-pmore" hidden aria-hidden="true">More below <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg></p></div>
    <p class="hint" id="tip-pick" style="margin:-4px 0 0;font-size:.78rem;color:var(--muted)">Tap two squares on the board above (one for an area or a number), then Arrow, Dotted, Area or Number.</p>
    <div class="save"><button class="btn2 main" type="submit" id="save-tip">Save</button>${tipBtn("tip-ck", "btn2 ")}</div>
    <p class="tcom" id="tip-com">${tipComHtml()}</p>
    <p class="msg" id="msg3" aria-live="polite"></p>
  </section>

  <section class="card" aria-labelledby="h-det">
    <h2 id="h-det">Details</h2>
    <label class="f">Title<input name="title" maxlength="${TITLE_MAX}" value="${esc(p.title)}" placeholder="${kind === "training" ? "e.g. Lucena position" : "Blank: made from the pieces"}">
      <span class="hint" id="title-n"></span>
      <span class="hint">${kind === "training" ? "The game shows a target before training titles." : "Once it has a date, the title is set from it, e.g. “Fri 11 Dec 2026”."}</span></label>
    <div class="f"><span class="f-hd"><span>Type</span>${p.new ? "" : twin
        ? `<a class="pl-btn" href="#p=${esc(twin.id)}">${kind === "daily" ? "Open the training copy" : "Open the daily"} ›</a>`
        : `<button type="button" class="pl-btn" id="cp-open">${COPY}${kind === "daily" ? "Copy as training" : "Copy as daily"}</button>`}</span>
      <div class="seg2" role="group" aria-label="Type" id="ed-kind">
        <button type="button" data-v="daily" aria-pressed="${kind === "daily"}"${p.new ? "" : " disabled"}>Daily</button>
        <button type="button" data-v="training" aria-pressed="${kind === "training"}"${p.new ? "" : " disabled"}>Training</button>
      </div>${p.new ? "" : `<span class="hint">Fixed once saved (the code’s letter).${twin
        ? ` Also a ${kind === "daily" ? "training" : "daily"} position: <a href="#p=${esc(twin.id)}">${esc(facts(twin).name)} (${esc(twin.id)})</a>. Same pieces; each is edited on its own.`
        : ` ${kind === "daily" ? "Copy as training" : "Copy as daily"} makes a separate position with the same pieces.`}</span>`}</div>
    ${kind === "daily" ? `
    <div class="f2">
      <div class="f"><span id="d-lab">Date${used ? " (fixed)" : ""}</span>
        <div class="dwrap"><button type="button" class="dbtn" id="d-btn" aria-labelledby="d-lab d-btn" aria-haspopup="dialog" aria-expanded="false"${used ? " disabled" : ""}></button><div id="cal" role="dialog" aria-label="Choose a date" hidden></div></div></div>
      <label class="f">Set up by<input name="set_by_name" maxlength="40" value="${esc(p.set_by_name)}" placeholder="First name"></label>
    </div>` : ""}
    <div class="f2">
      <div class="f">Level<div class="ro">${LOCK}${f.level ? LEVELS[f.level] : "Not rated"}</div><span class="hint">${esc(levelLine)}</span></div>
      ${kind === "training"
        ? `<label class="f">Theme<input name="theme" maxlength="60" list="themes" value="${esc(p.theme)}" placeholder="e.g. Rook endings: Lucena"><datalist id="themes">${trainingThemes.map(t => `<option value="${esc(t)}">`).join("")}</datalist></label>`
        : `<div class="f">Category<div class="ro">${LOCK}${esc(f.theme)}</div><span class="hint">From the pieces</span></div>`}
    </div>
    ${kind === "training" ? `<div class="f"><span class="f-hd"><label for="ed-course">Course</label><button type="button" class="pl-btn" id="crs-open">Add/edit course</button></span><select name="training_course" id="ed-course">${courseOptions(p.training_course)}</select>
      <span class="hint" id="ed-course-h">${courseHint(p.training_course)}</span></div>` : ""}
    ${kind === "daily" ? `
    <div class="f" style="gap:12px">
      <label class="f">Start evaluation<span class="evr"><input name="start_eval" type="number" step="0.01" inputmode="decimal" value="${p.start_eval == null ? "" : esc(p.start_eval)}" placeholder="e.g. 2.1"><button class="btn2" type="button" id="ev-go">Work out</button></span><span class="hint">White’s evaluation at the start; Work out asks Stockfish</span></label>
      <label class="f">Source<input name="source" maxlength="100" value="${esc(p.source)}" placeholder="e.g. From a game Kasparov won"></label>
    </div>` : `<label class="f">Source<input name="source" maxlength="100" value="${esc(p.source)}" placeholder="e.g. Classic study"></label>`}
  </section>

  <section class="card" aria-labelledby="h-rat" id="rating">${ratingHtml()}</section>

  ${p.new ? "" : `<section class="card" aria-labelledby="h-played" id="played">${playedHtml()}</section>`}

  <section class="card" aria-labelledby="h-notes">
    <div class="hr"><h2 id="h-notes">Notes</h2><span>Private, never shown to players</span></div>
    <label class="f"><span class="sr-only">Notes</span><textarea name="notes" rows="3" maxlength="1000" placeholder="e.g. the Lichess game and players">${esc(p.notes)}</textarea></label>
  </section>

  ${p.new ? "" : `<section class="card"><details class="more"><summary>More about this position</summary><dl>
    <dt>ID</dt><dd>${esc(p.id)}</dd>
    <dt>Status</dt><dd>${esc(nm(p.status || "–"))}</dd>
    <dt>Num</dt><dd>${esc(p.num || "–")}</dd>
    <dt>FEN</dt><dd>${esc(p.fen)}${p.fenChanged ? " (new pieces, not saved yet)" : ""}</dd>
    <dt>FEN key</dt><dd>${esc(p.fen_key || "–")}</dd>
    <dt>Material</dt><dd>${esc(p.material || "–")}</dd>
    <dt>Category</dt><dd>${esc(p.endgame_category || "–")}</dd>
    <dt>Date</dt><dd>${p.daily_date ? esc(nice(p.daily_date)) : "–"}</dd>
    <dt>Is daily</dt><dd>${p.is_daily === true ? "Yes" : p.is_daily === false ? "No" : "–"}</dd>
    <dt>Based on</dt><dd>${esc(p.based_on || "–")}</dd>
    <dt>Created</dt><dd>${esc(when(p.created_at))}</dd>
  </dl></details></section>`}

  <div class="save"><button class="btn2 main" type="submit" id="save">Save</button><button class="btn2" type="button" id="ed-close">Cancel</button></div>
  <p class="msg" id="msg2" aria-live="polite" style="margin-top:10px"></p>
  </form>`;
  document.title = (p.new ? "New position" : p.id) + " · Admin · playendgames+";
  if (kind === "daily") dateText();
  tipDraw();
  titleCount();
}

/* the engine rating (position_ratings) */
function ratingHtml(){
  const p = cur;
  const head = `<div class="hr"><h2 id="h-rat">Engine rating</h2><span>${(() => { const r = fullRatings.get(p.id); return r && r.rated_at ? "Rated " + esc(when(r.rated_at)) : ""; })()}</span></div>`;
  if (p.new) return head + `<p class="ad-note" style="margin:0">Rated overnight once it’s saved.</p>`;
  if (!fullRatings.has(p.id)) return head + `<p class="ad-note" style="margin:0">Loading…</p>`;
  const r = fullRatings.get(p.id);
  if (!r) return head + `<p class="ad-note" style="margin:0">Not rated yet: positions are rated overnight.</p>`;
  if (r.error) return head + `<p class="ad-note" style="margin:0">Couldn’t load the rating.</p>`;
  const n = +r.overall_difficulty, m = r.measures || {}, c = r.checks || {};
  const extra = Object.keys(m).filter(k => !MEASURES.some(([x]) => x === k)).map(k => [k, nm(k)]);
  const restOf = o => Object.entries(o || {}).filter(([k]) => !["rating", "level", "reason"].includes(k)).map(([k, v]) => nm(k) + ": " + val(v)).join(" · ");
  return head + `
    ${key(r.fen) !== key(p.fen) ? `<p class="stale">Rated on different pieces from these: it’s rated again overnight.</p>` : ""}
    <div class="big"><b>${esc(n)}</b><span>of 7 · ${LEVELS[levelOf(n)]}</span></div>
    <div class="ms">${MEASURES.concat(extra).filter(([k]) => m[k]).map(([k, t]) => `<span>${t}</span><span>${esc(val(m[k].rating))}</span>`).join("")}</div>
    <div class="ck">${Object.entries(c).map(([k, o]) => `<div><span class="lv lv-${esc((o && o.level) || "none")}">${esc((o && o.level) || "–")}</span><span><b>${esc(nm(k))}</b>${o && o.reason ? ": " + esc(o.reason) : ""}</span></div>`).join("") || "<div>No checks</div>"}</div>
    <details class="more"><summary>More</summary><dl>
      <dt>White moves</dt><dd>${esc(val(r.white_moves))}</dd>
      <dt>Weighted</dt><dd>${esc(val(r.weighted))}</dd>
      <dt>Method</dt><dd>${esc(val(r.method))}</dd>
      <dt>Rated FEN</dt><dd>${esc(r.fen)}</dd>
      ${MEASURES.concat(extra).filter(([k]) => m[k] && restOf(m[k])).map(([k, t]) => `<dt>${t}</dt><dd>${esc(restOf(m[k]))}</dd>`).join("")}
    </dl></details>`;
}
/* v6.19: the header's figures (Weighted, Evaluation, Moves) and the floating Save */
function statsHtml(){
  const p = cur, r = p && !p.new ? fullRatings.get(p.id) : null, ok = !!r && !r.error && key(r.fen) === key(p.fen);
  const ev = String(p && p.start_eval != null ? p.start_eval : "").trim();
  const evT = ev === "" || isNaN(+ev) ? "–" : (+ev > 0 ? "+" : "") + (+ev).toFixed(2);
  const w = ok && r.weighted != null && !isNaN(+r.weighted) ? (+r.weighted).toFixed(2) : "–";
  const mv = ok && r.white_moves != null ? String(r.white_moves) : "–";
  const lv = E.on ? liveNow || {text: "–", by: "", ok: true} : null;   // v9.0
  return [["Weighted", w], ["Evaluation", lv ? lv.text : evT, lv], ["Moves", mv]].map(([t, v, l]) => `<div class="st${l && !l.ok ? " bad" : ""}"><span class="k">${t}</span><span class="v">${esc(v)}</span>${l ? `<span class="by">${esc(l.by) || "&nbsp;"}</span>` : ""}</div>`).join("");
}
/* v9.0: while the pieces are being placed, the Evaluation tile follows the board (js/liveeval.js): the figure, who
   says so, and red when White isn't winning. On a new daily the same answer fills in Start evaluation,
   unless one has been typed; a forced mate leaves it blank, as Work out does */
let liveNow = null;
const live = liveEval(x => {
  liveNow = x;
  if (!cur || !E.on) return;
  const typed = cur.evTyped, inp = $("#fm") && $("#fm").start_eval;
  if (cur.new && kindOf(cur) === "daily" && !typed) {
    const v = x && x.done && x.num != null ? (x.num / 100).toFixed(2) : "";
    cur.start_eval = v === "" ? null : v;
    if (inp) inp.value = v;
  }
  drawStats();
});
function askLive(){ live.ask(E.on && !problem(E.b) ? fenFrom(E.b) : null); }
function drawStats(){ const s = $("#ed-stats"); if (s) s.innerHTML = statsHtml(); }
function paintSave(){
  const b = $("#fsave"); if (!b || !cur) return;
  const on = !!((dirty || cur.new) && !E.on);
  b.classList.toggle("on", on); b.disabled = busy;
  b.setAttribute("aria-label", on ? "Save changes" : "Save (no changes)");
}
async function loadRating(id){
  if (!fullRatings.has(id)) {
    try { const r = await rest("position_ratings?select=*&position_id=eq." + encodeURIComponent(id)); fullRatings.set(id, (r && r[0]) || null); }
    catch (e) { fullRatings.set(id, {error: true}); }
  }
  if (cur && cur.id === id && $("#rating")) $("#rating").innerHTML = ratingHtml();
  if (cur && cur.id === id) drawStats();   // v6.19
}

/* the Played box (v6.2): admin_position_stats() – totals only, never who played */
const pct = (a, b) => b ? Math.round(100 * a / b) + "%" : "–";
function playedHtml(){
  const p = cur;
  const head = `<h2 id="h-played">Played</h2>`;
  if (!stats.has(p.id)) return head + `<p class="ad-note" style="margin:0">Loading…</p>`;
  const st = stats.get(p.id);
  if (!st || st.error) return head + `<p class="ad-note" style="margin:0">Couldn’t load the figures.</p>`;
  const part = (label, i, o) => {
    i = i || {}; o = o || {};
    const dev = [["phone", "phone"], ["tablet", "tablet"], ["computer", "computer"]].filter(([k]) => o[k]).map(([k, t]) => o[k] + " " + t).join(", ");
    const plat = [["ios_app", "iPhone app"], ["android_app", "Android app"]].filter(([k]) => o[k]).map(([k, t]) => o[k] + " " + t).join(", ");
    return `<div class="pl-h">${label}</div>
      <div class="pl-g">
        <div><b>${i.players || 0}</b><span>Players</span></div>
        <div><b>${i.games || 0}</b><span>Games</span></div>
        <div><b>${pct(i.wins || 0, i.games || 0)}</b><span>Won</span></div>
        <div><b>${pct(i.first_won || 0, i.rows || 0)}</b><span>Won 1st try</span></div>
        <div><b>${i.avg_best == null ? "–" : Math.round(i.avg_best)}</b><span>Avg best +score</span></div>
        <div><b>${i.tip_opened || 0}</b><span>Opened the tip</span></div>
      </div>
      <p class="pl-o"><b>Signed out:</b> ${o.games || 0} games, ${o.devices || 0} devices, ${o.wins || 0} wins${dev ? " · " + dev : ""}${plat ? " · " + plat : ""}</p>`;
  };
  const si = st.signed_in || {}, so = st.signed_out || {};
  let html = head;
  if (st.daily_date && si.day) html += part("Its day, " + esc(nice(st.daily_date)), si.day, so.day);
  html += part(st.daily_date ? "All time" : "All time", si.all, so.all);
  if (st.training) html += `<p class="pl-o"><b>Recommended tile:</b> recommended to ${st.training.recommended} player${st.training.recommended === 1 ? "" : "s"}, played from the tile ${st.training.from_tile} time${st.training.from_tile === 1 ? "" : "s"}, mastered by ${st.training.mastered}</p>`;
  return html + `<p class="hint" style="margin:0;font-size:.75rem;color:var(--muted)">Signed in: players with an account. Signed out: counted anonymously, one row per game; a device is a first try on that device that day.</p>`;
}
async function loadStats(id){
  if (!id) return;
  try { stats.set(id, await rest("rpc/admin_position_stats", {method: "POST", body: {p_id: id}})); }
  catch (e) { stats.set(id, {error: true}); }
  if (cur && cur.id === id && $("#played")) $("#played").innerHTML = playedHtml();
}

/* v9.5: Tip comments, under the tip's Save: what whoever drafted the tip wants Rob to know when reviewing it
   (position_tip_comments, admins only; read-only here). No row: "No comments" */
const tipComs = new Map();   // position ID → the comment, "" for none, or null if it couldn't load
function tipComHtml(){
  const c = cur.new ? "" : tipComs.get(cur.id);
  return `<b>Tip comments:</b> ` + (c === undefined ? "Loading…" : c === null ? "Couldn’t load the comments." : c ? esc(c) : "No comments");
}
async function loadTipCom(id){
  if (!id) return;
  try { const r = await rest("position_tip_comments?select=comment&position_id=eq." + encodeURIComponent(id)); tipComs.set(id, ((r && r[0] && r[0].comment) || "").trim()); }
  catch (e) { tipComs.set(id, null); }
  if (cur && cur.id === id && $("#tip-com")) $("#tip-com").innerHTML = tipComHtml();
}

/* the tip: counter, check and the live preview */
let opened = 0, openedIn = null;   // v8.8: Show mores tapped in the preview: kept while typing, back to the start for another position
function tipDraw(){
  const t = $("#tip"); if (!t) return;
  if (openedIn !== t || !t.value.trim()) { openedIn = t; opened = 0; }
  const v = t.value, daily = kindOf(cur) !== "training";
  if (cur.tip === v) paintTip();
  let c = tipCheck(v, liveFen());
  if (c.ok && daily && tipStudy(v)) c = {ok: false, text: NO_STUDY, lines: [1 + v.split("\n").findIndex(l => l.trim())]};   // v8.9
  $("#tip-n").textContent = v.length + " of " + TIP_MAX + " characters";
  $("#tip-c").textContent = c.text; $("#tip-c").classList.toggle("bad", !c.ok);
  $("#tip-p").innerHTML = !tipEmpty(v) ? tipHtml(v, liveFen(), opened, daily ? "clock" : "") : `<span class="empty">No tip: players won’t see Show tip.</span>`;
  tipHeading(document.querySelector("#fm .tprev .tc-head"), !daily && tipStudy(v));   // v8.8
  lines(c.lines || []);
  showPicks();
  previewMore();
}
// v6.4: the preview is the game's tip card at this screen's size; "More below" and the fade as there
function previewMore(){
  const t = $("#tip-p"), m = $("#tip-pmore"); if (!t || !m) return;
  const more = t.scrollHeight - t.clientHeight - t.scrollTop > 4;
  t.classList.toggle("more", more); m.hidden = !more;
}
/* Line numbers and mistakes in red (v6.3). The box grows with the text (no scrolling inside it).
   A copy of the text sits behind it, wrapped the same way, one block per line: it gives each line
   number its height and shows a red band behind a line with a mistake. */
function lines(bad){
  const t = $("#tip"), m = $("#tip-m"), g = $("#tip-g");
  if (!t || !m || !g) return;
  const ls = t.value.split("\n");
  m.innerHTML = ls.map((l, i) => `<div class="${bad.includes(i + 1) ? "bad" : ""}">${esc(l) || "&nbsp;"}</div>`).join("");
  t.style.height = "auto";
  t.style.height = Math.max(t.scrollHeight, m.scrollHeight + 2) + "px";
  const hs = [...m.children].map(d => d.getBoundingClientRect().height);
  g.innerHTML = ls.map((_, i) => `<div class="${bad.includes(i + 1) ? "bad" : ""}" style="height:${hs[i]}px">${i + 1}</div>`).join("");
}
/* Tap squares on the preview's board to add a code (v6.3): two squares for an arrow, one or two for an
   area; then Arrow, Dotted or Area. Green unless changed by hand. */
let picks = [];   // squares tapped, in order: {board: which board in the preview (0 = the first), sq}
function showPicks(){
  const boards = document.querySelectorAll("#tip-p .tf-b svg");
  boards.forEach((svg, bi) => {
    svg.querySelectorAll(".pick").forEach(x => x.remove());
    for (const p of picks.filter(p => p.board === bi)) {
      const r = svg.querySelector(`rect[data-sq="${p.sq}"]`); if (!r) continue;
      const h = document.createElementNS("http://www.w3.org/2000/svg", "rect");
      h.setAttribute("class", "pick"); for (const a of ["x", "y", "width", "height"]) h.setAttribute(a, r.getAttribute(a));
      svg.insertBefore(h, r.nextSibling);
    }
  });
  const hint = $("#tip-pick");
  if (hint) hint.hidden = !boards.length;
}
function pickSquare(svg, sq){
  const board = [...document.querySelectorAll("#tip-p .tf-b svg")].indexOf(svg);
  if (picks.length && picks[0].board !== board) picks = [];
  const i = picks.findIndex(p => p.sq === sq);
  if (i >= 0) picks.splice(i, 1);
  else { picks.push({board, sq}); if (picks.length > 2) picks.shift(); }
  showPicks();
}
// Add the code for the picked squares after the lines of their board (before the next [board: …])
function addPicked(kind){
  const t = $("#tip"), sqs = picks.map(p => p.sq);
  if (kind !== "square" && kind !== "number" && sqs.length < 2) { say(sqs.length ? "Tap a second square for the arrow." : "", sqs.length ? "bad" : ""); return; }
  const ls = t.value.split("\n"), at = endOfBoard(ls, picks[0].board);
  const code = kind === "number" ? `[number: ${sqs[sqs.length - 1]} ${nextNumber(ls, picks[0].board)} green]`   // v10.5: on the last square tapped
    : kind === "square" ? `[square: ${sqs.join("-")} green]` : `[arrow: ${sqs[0]}-${sqs[1]} green${kind === "dotted" ? " dotted" : ""}]`;
  ls.splice(at, 0, code + " ");
  t.value = ls.join("\n").replace(/^\n/, "");
  picks = [];
  cur.tip = t.value; dirty = true; tipDraw();
  const pos = t.value.split("\n").slice(0, at + 1).join("\n").length;
  t.focus({preventScroll: true}); t.setSelectionRange(pos, pos);
  say("Added " + code + ". Type its line for the key after it.");
}
function insert(kind){
  const t = $("#tip"), a = t.selectionStart, z = t.selectionEnd, v = t.value;
  let text, pick = null;
  if (kind === "bold") {
    const inner = v.slice(a, z) || "words";
    text = "**" + inner + "**"; pick = [a + 2, a + 2 + inner.length];
  } else {
    const line = {board: "[board: current]", arrow: "[arrow: e2-e4 green] ", dotted: "[arrow: e7-e5 orange dotted] ", square: "[square: d4-e5 green] ", number: "[number: e4 1 green] "}[kind];
    const before = a > 0 && v[a - 1] !== "\n" ? "\n" : "", after = kind === "board" ? "\n" : "";
    text = before + line + after;
    const s = a + before.length + line.indexOf(":") + 2, e = kind === "board" ? s : a + before.length + line.indexOf("]");
    pick = kind === "board" ? null : [s, e];
  }
  t.setRangeText(text, a, z, "end");
  if (pick) t.setSelectionRange(pick[0], pick[1]);
  t.focus();
  cur.tip = t.value; dirty = true; tipDraw();
}

/* the date: the page's own month calendar (as from v3.21) */
const iso = (y, m, d) => y + "-" + String(m + 1).padStart(2, "0") + "-" + String(d).padStart(2, "0");
let calY = 0, calM = 0;
const other = d => { const o = all.find(x => x.daily_date === d); return o && (!cur || o.id !== cur.id) ? o : null; };
function dateText(){
  const b = $("#d-btn"); if (!b) return;
  const v = cur.daily_date;
  b.textContent = v ? nice(v) + (v === today ? " (today)" : "") : "No date";
  b.classList.toggle("none", !v);
}
function drawCal(){
  const c = $("#cal"); if (!c) return;
  const v = cur.daily_date;
  const first = new Date(calY, calM, 1), days = new Date(calY, calM + 1, 0).getDate(), lead = (first.getDay() + 6) % 7;
  let cells = ["M", "T", "W", "T", "F", "S", "S"].map(w => `<span class="cal-w" aria-hidden="true">${w}</span>`).join("");
  for (let i = 0; i < lead; i++) cells += "<span></span>";
  let taken = 0;
  for (let d = 1; d <= days; d++) {
    const k = iso(calY, calM, d), o = other(k), past = k < today;
    if (o && !past) taken++;
    const cls = ["cal-d", past ? "past" : "", k === today ? "today" : "", o ? "taken" : "", k === v ? "sel" : ""].filter(Boolean).join(" ");
    const lab = nice(k) + (o ? ": " + (o.title || o.id) + " (" + o.id + ")" : "") + (past ? ", before today" : "");
    cells += `<button type="button" class="${cls}" data-d="${k}" aria-label="${esc(lab)}"${past ? " disabled" : ""}${k === v ? ' aria-pressed="true"' : ""}>${d}</button>`;
  }
  const free = Array.from({length: days}, (_, i) => iso(calY, calM, i + 1)).filter(k => k >= today && !other(k)).length;
  c.innerHTML = `<div class="cal-h"><button type="button" data-step="-1" aria-label="Previous month">‹</button><span>${esc(first.toLocaleDateString("en-GB", {month: "long", year: "numeric"}))}</span><button type="button" data-step="1" aria-label="Next month">›</button></div>
    <div class="cal-g">${cells}</div>
    <p class="cal-k"><i></i>Has a daily position · ${taken} taken, ${free} free this month</p>
    <p class="cal-m" id="cal-m" aria-live="polite"></p>
    <div class="cal-f"><button type="button" data-clear>No date</button><button type="button" data-close>Close</button></div>`;
}
function openCal(){
  const v = cur.daily_date || today;
  calY = +v.slice(0, 4); calM = +v.slice(5, 7) - 1;
  drawCal();
  $("#cal").hidden = false; $("#d-btn").setAttribute("aria-expanded", "true");
  const s = $("#cal .cal-d.sel") || $("#cal .cal-d.today") || $("#cal .cal-d:not([disabled])");
  if (s) s.focus({preventScroll: true});
}
function closeCal(){ const c = $("#cal"); if (!c || c.hidden) return; c.hidden = true; $("#d-btn").setAttribute("aria-expanded", "false"); }

/* messages */
function say(t, how){
  for (const id of ["#msg", "#msg2", "#msg3"]) { const m = $(id); if (m) { m.textContent = t; m.classList.toggle("bad", how === "bad"); m.classList.toggle("good", how === "good"); } }
}
let asking = null;
function ask(text, yes, then){
  const a = $("#ask"); if (!a) return;
  $("#ask-t").textContent = text; $("#ask-yes").textContent = yes; asking = then;
  a.hidden = false; $("#ask-no").focus();
  a.scrollIntoView({block: "nearest", behavior: "smooth"});
}
function closeAsk(){ const a = $("#ask"); if (a) a.hidden = true; asking = null; }
function leave(){
  if (dirty) { ask("Leave without saving your changes?", "Leave", () => { dirty = false; back(); }); return; }
  back();
}
let fromList = false;   // opened from a tile here: Back goes back in the history, so the phone's Back matches
// v9.1: opened by a pencil on the app's Courses page (admin.html?from=courses#p=T…): Back returns there
let fromCourses = new URLSearchParams(location.search).get("from") === "courses" ? location.hash : null;
function back(){ tStop(); if (fromCourses) { dirty = false; location.href = "./#courses"; return; } if (fromList) { fromList = false; history.back(); } else location.hash = ""; }

/* the pieces editor */
function editorClick(sq){
  if (E.sel === "x") delete E.b[sq];
  else if (E.b[sq] === E.sel) delete E.b[sq];   // tapping the same piece again takes it off
  else {
    if (E.sel[1] === "k") for (const q of Object.keys(E.b)) if (E.b[q] === E.sel) delete E.b[q];   // one king a side
    E.b[sq] = E.sel;
  }
  afterEdit();
}
function afterEdit(){
  const pr = problem(E.b);
  E.msg = pr || (cur.new ? "Pieces ready." : "Tap Use these pieces to keep them, then Save."); E.bad = !!pr;
  if (cur.new) { if (!pr) cur.fen = fenFrom(E.b); dirty = true; }
  redrawBoard();
}
function redrawBoard(){
  $("#bd").innerHTML = boardHtml(E.b, true);
  for (const b of document.querySelectorAll(".tray [data-k]")) if (b.dataset.k !== "clear") b.setAttribute("aria-pressed", String(b.dataset.k === E.sel));
  const f = $("#ed-fen"); if (f) f.value = fenFrom(E.b);
  const m = $("#ed-msg"); if (m) { m.textContent = E.msg; m.classList.toggle("bad", E.bad); }
  askLive();   // v9.0
}
// A FEN typed or pasted into the editor
let bCheck = 0;
async function pasteFen(text){
  const t = String(text || "").trim().replace(/\s+/g, " ");
  if (!t) return;
  const parts = t.split(" ");
  const full = parts.length >= 2 ? t : t + " w - - 0 1";
  const c = new Chess();
  const fixed = full.split(" ").length === 4 ? full + " 0 1" : full.split(" ").length === 5 ? full + " 1" : full;
  if (!/^([pnbrqkPNBRQK1-8]+\/){7}[pnbrqkPNBRQK1-8]+$/.test(fixed.split(" ")[0])) { E.msg = "That isn’t a FEN."; E.bad = true; redrawBoard(); return; }
  E.b = boardFrom(fixed);
  const black = fixed.split(" ")[1] === "b";
  if (!black) { afterEdit(); return; }
  // Black to move (v4.23): if Black is winning, turn the board round and swap the colours
  const n = ++bCheck, was = JSON.stringify(E.b);
  E.msg = "Black to move: checking whether Black is winning…"; E.bad = false; redrawBoard();
  try {
    const bfen = fenFrom(E.b).replace(" w ", " b ");
    if (!c.load(bfen)) throw new Error("invalid");
    const {Engine} = await import("./engine.js");
    const tb = await import("./tablebase.js");
    const a = tb.tbSize(bfen) ? tb.withTablebase(await Engine.analyse(bfen), await tb.tbProbe(bfen)) : await Engine.analyse(bfen);
    if (n !== bCheck || JSON.stringify(E.b) !== was || !E.on) return;
    const s = a ? a.s : 0;
    if (s > STILL_WIN_CP) {
      const m = {};
      for (const [sq, k] of Object.entries(E.b)) m[sq[0] + (9 - +sq[1])] = (k[0] === "w" ? "b" : "w") + k[1];
      E.b = m;
      afterEdit();
      if (!E.bad) E.msg = "Black was winning, so the board has been turned round and the colours swapped: now White to move and winning.";
    } else {
      afterEdit();
      if (!E.bad) E.msg = "Black isn’t winning (" + (s > 0 ? "+" : "") + (s / 100).toFixed(1) + " for Black), so it’s only been changed to White to move.";
    }
    redrawBoard();
  } catch (e) {
    if (n !== bCheck) return;
    afterEdit();
    if (!E.bad) { E.msg = "Couldn’t check who’s winning. Changed to White to move."; redrawBoard(); }
  }
}

/* Start evaluation: Stockfish (and the tablebase with 7 or fewer pieces) */
async function workOut(){
  const b = $("#ev-go"); b.disabled = true; b.textContent = "Working…";
  try {
    const fen = liveFen();
    const {Engine} = await import("./engine.js");
    const tb = await import("./tablebase.js");
    const a = tb.tbSize(fen) ? tb.withTablebase(await Engine.analyse(fen), await tb.tbProbe(fen)) : await Engine.analyse(fen);
    const inp = $("#fm") && $("#fm").start_eval;
    if (!inp) return;
    if (!a || a.mate != null || Math.abs(a.s) >= 90000) say("It’s a forced mate, so there’s no number to put in.");
    else { inp.value = (a.s / 100).toFixed(2); cur.start_eval = inp.value; cur.evTyped = true; dirty = true; say("Start evaluation worked out: " + (a.s >= 0 ? "+" : "") + (a.s / 100).toFixed(2) + "."); }
  } catch (e) { say("Couldn’t work it out. Try again.", "bad"); }
  finally { const x = $("#ev-go"); if (x) { x.disabled = false; x.textContent = "Work out"; } }
}

function courseHint(id){
  if (!courses.length) return "No courses yet: add one with Add/edit course.";
  const c = courses.find(x => x.id === id);
  return esc(c ? (c.description || c.name) + (c.status === "development" ? " · In development: players don’t see it yet." : "") : "Training positions can be grouped into courses.");
}

/* Save, Confirm, Delete */
let busy = false;
async function save(){
  if (busy || !cur) return;
  tStop();   // v6.21: Solution / Play stop first
  if (E.on && !cur.new) { say("Tap Use these pieces (or Cancel) first.", "bad"); return; }
  if (cur.new && E.on) { const pr = problem(E.b); if (pr) { say(pr, "bad"); return; } cur.fen = fenFrom(E.b); }
  const tr = kindOf(cur) === "training";
  const ev = String(cur.start_eval == null ? "" : cur.start_eval).trim();
  if (!tr && ev !== "" && isNaN(+ev)) { say("Start evaluation should be a number, e.g. 2.1", "bad"); return; }
  if (String(cur.tip || "").length > TIP_MAX) { say("Keep the tip to " + TIP_MAX + " characters.", "bad"); return; }
  const tc = tipCheck(cur.tip || "", liveFen());
  if (!tc.ok) { say("The tip: " + tc.text, "bad"); return; }
  if (!tr && tipStudy(cur.tip || "")) { say(NO_STUDY, "bad"); return; }   // v8.9
  const body = {
    p_id: cur.new ? null : cur.id,
    p_fen: cur.new || cur.fenChanged ? cur.fen : null,
    p_title: cur.title || "", p_daily_date: tr ? null : (cur.daily_date || null), p_difficulty: null,
    p_start_eval: tr || ev === "" ? null : +ev,
    p_source: cur.source || "", p_notes: cur.notes || "", p_set_by_name: tr ? null : (cur.set_by_name || ""),
    p_kind: tr ? "training" : "daily", p_theme: tr ? (cur.theme || "") : null, p_tip: cur.tip || ""
  };
  if (tr) body.p_course = cur.training_course || "";   // v6.2 ("" = no course)
  busy = true; say("Saving…"); $("#save").disabled = true;
  try {
    const r = await rest("rpc/admin_save_position", {method: "POST", body});
    const row = Array.isArray(r) ? r[0] : r;
    row.notes = body.p_notes.trim();   // v9.6
    const i = all.findIndex(x => x.id === row.id);
    if (i >= 0) all[i] = row; else all.push(row);
    const wasNew = !!cur.new;
    cur = Object.assign({}, row); dirty = false; E.on = false;
    themes();
    if (wasNew) { history.replaceState(null, "", "#p=" + row.id); }
    drawEdit(); loadRating(row.id); loadStats(row.id); loadTipCom(row.id);
    say(wasNew ? "Saved as " + row.id + "." : "Saved.", "good");
    return true;
  } catch (e) {
    say(e.details || e.message || "Couldn’t save. Check you’re online and try again.", "bad");
  } finally { busy = false; const s = $("#save"); if (s) s.disabled = false; paintSave(); }
}
async function confirmIt(){
  if (busy || !cur || cur.new) return;
  if (cur.status === "confirmed") { say("Already confirmed."); return; }
  const back0 = cur.status === "archived";   // v8.9.1: Restore
  busy = true; say(back0 ? "Restoring…" : "Confirming…");
  try {
    const r = await rest("rpc/admin_confirm_position", {method: "POST", body: {p_id: cur.id}});
    const row = Array.isArray(r) ? r[0] : r;
    const i = all.findIndex(x => x.id === cur.id);
    if (i >= 0) all[i].status = row.status;
    cur.status = row.status;
    const keep = dirty;
    if (back0) {   // v8.9.1: stay here, with anything typed kept
      themes(); drawEdit(); dirty = keep;
      say("Restored " + cur.id + "." + (keep ? " Other changes aren’t saved yet: tap Save." : ""), "good");
      return;
    }
    // v7.2: on to the next position to confirm in the list's order and filters (unless there are
    // unsaved changes here); none left: back to the list
    const next = keep ? null : nextProvisional(cur.id);
    if (!keep) {
      busy = false;
      if (next) goNext(next, "Confirmed " + cur.id + "."); else back();
      return;
    }
    drawEdit(); dirty = keep;
    say("Confirmed " + cur.id + "." + (keep ? " Other changes aren’t saved yet: tap Save." : ""), "good");
  } catch (e) {
    say(e.details || e.message || "Couldn’t confirm. Check you’re online and try again.", "bad");
  } finally { busy = false; paintSave(); }
}
/* v10.11: Tip checked. Anything typed is saved first; then the mark goes on and it's on to the next tip to check in the
   list's order and filters (none left: back to the list). A second tap takes the mark off, and stays */
async function checkTip(){
  if (busy || !cur || cur.new) return;
  const on = tipNow() === "todo", id = cur.id;
  if (dirty && !(await save())) return;
  if (!cur || cur.id !== id || busy) return;
  busy = true; say("Saving…");
  try {
    const r = await rest("rpc/admin_check_tip", {method: "POST", body: {p_id: id, p_on: on, p_tip: cur.tip || ""}});
    const row = Array.isArray(r) ? r[0] : r, x = all.find(y => y.id === id);
    if (x) x.tip_checked_at = row.tip_checked_at;
    if (!cur || cur.id !== id) return;
    cur.tip_checked_at = row.tip_checked_at; paintTip();
    if (!on) { say("Tip for " + id + " is to check again.", "good"); return; }
    const next = nextTip(id); busy = false;
    if (dirty) { say("Tip checked for " + id + ". Other changes aren’t saved yet: tap Save.", "good"); return; }   // typed meanwhile
    if (next) goNext(next, "Tip checked for " + id + ".");
    else { back(); $("#list-msg").textContent = "Tip checked for " + id + ". None left to check after it."; }
  } catch (e) { say(e.details || e.message || "Couldn’t save that. Check you’re online and try again.", "bad"); }
  finally { busy = false; paintSave(); }
}
// v8.9.1: a training position someone has played can't be deleted (its games would go), so it's archived:
// out of its playendgames+ course and not recommended, with players' games, results and favourites kept
async function archiveIt(id){
  try {
    const r = await rest("rpc/admin_archive_position", {method: "POST", body: {p_id: id}});
    const row = Array.isArray(r) ? r[0] : r, x = all.find(y => y.id === id);
    const next = nextOf(id, p => listed(p));
    if (x) x.status = (row && row.status) || "archived";
    gone(next, id + " has been played, so it was archived, not deleted.");
    return true;
  } catch (e) { return false; }   // a database without it yet: the message as before
}
// v10.11: after Delete, on to the next position in the list; the last one: back to the list, as before
function gone(next, msg){
  dirty = false; themes();
  if (next) { busy = false; goNext(next, msg); return; }
  location.hash = ""; $("#list-msg").textContent = msg;
}
async function deleteIt(){
  if (busy || !cur || cur.new) return;
  const id = cur.id;
  busy = true; say("Deleting…");
  try {
    await rest("rpc/admin_delete_position", {method: "POST", body: {p_id: id}});
    const next = nextOf(id, p => listed(p));
    all = all.filter(x => x.id !== id); ratings.delete(id); fullRatings.delete(id);
    gone(next, "Deleted " + id + ".");
  } catch (e) {
    if (/in_use/.test(e.message || "") && /^T/.test(id) && await archiveIt(id)) return;   // v8.9.1
    say(e.details || e.message || "Couldn’t delete. Check you’re online and try again.", "bad");
  } finally { busy = false; }
}

/* v6.21: Solution and Play on the page's own board.
   T.mode "sol": the best line for both sides (full strength, the tablebase from 7 pieces) at Watch
   solution's pace; Stop or a tap on the board goes back. "play": you play White, Black replies at Master
   (2200); Reset goes back. Nothing is saved; the position itself never changes. */
function tBoardHtml(){
  const b = boardFrom(T.c.fen()), play = T.mode === "play";
  let html = "";
  for (let r = 8; r >= 1; r--) for (let f = 0; f < 8; f++) {
    const sq = "abcdefgh"[f] + r, k = b[sq], cls = ((f + r) % 2 ? "d" : "l") + (T.last && T.last.includes(sq) ? " lastm" : "") + (T.sel === sq ? " selm" : "");
    const co = (f === 7 ? `<span class="ad-co r">${r}</span>` : "") + (r === 1 ? `<span class="ad-co f">${"abcdefgh"[f]}</span>` : "");
    const img = k ? `<img src="${PIMG[k]}" alt="">` : "";
    const lab = sq + " " + (k ? (k[0] === "w" ? "white " : "black ") + PN[k[1]] : "empty");
    html += play ? `<button type="button" class="${cls}" data-tsq="${sq}" aria-label="${lab}">${co}${img}</button>`
                 : `<button type="button" class="${cls}" data-tsq="${sq}" aria-label="${lab}: tap to stop">${co}${img}</button>`;
  }
  return html;
}
function tPaint(){ const bd = $("#bd"); if (bd) bd.innerHTML = tBoardHtml(); const m = $("#tmsg"); if (m) m.textContent = T.msg; }
const whiteMoves = c => Math.ceil(c.history().length / 2);
function tOver(c){
  if (c.in_checkmate()) return c.turn() === "b" ? "White mates in " + whiteMoves(c) + "." : "Black mates.";
  if (c.in_stalemate()) return "Draw by stalemate.";
  if (c.game_over()) return "Draw by " + (c.insufficient_material() ? "insufficient material" : c.in_threefold_repetition() ? "repetition" : "the fifty-move rule") + ".";
  return "";
}
function tStart(mode){
  const fen = liveFen(), pr = problem(boardFrom(fen));
  if (pr) { say(pr, "bad"); return; }
  clearTimeout(T.t);
  Object.assign(T, {mode, c: new Chess(fen), last: null, sel: null, ver: T.ver + 1, start: fen, busy: false,
    msg: mode === "sol" ? "Solution: working out the first move…" : "Your move. Black replies at full strength. Reset here to stop playing."});
  drawEdit();
  if (mode === "sol") tStep(T.ver);
}
function tStop(){
  if (!T.mode) return;
  clearTimeout(T.t); T.ver++; T.mode = null; T.c = null; T.last = T.sel = null; T.msg = ""; T.busy = false;
  if (cur) drawEdit();
}
async function tReply(c, elo){
  const tb = await import("./tablebase.js");
  return tb.enginePlay(c.fen(), elo);
}
function tMove(c, uci){
  if (!uci) return null;
  return c.move({from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || "q"});
}
async function tStep(v){
  if (T.ver !== v || T.mode !== "sol") return;
  const c = T.c, end = tOver(c);
  if (end || c.history().length >= T_MAX) { T.msg = "Solution: " + (end || "the line goes on; stopped here.") + " Tap Stop to go back."; tPaint(); return; }
  let uci = null;
  try { [uci] = await Promise.all([tReply(c, Infinity), new Promise(r => setTimeout(r, T_PACE))]); } catch (e) {}
  if (T.ver !== v || T.mode !== "sol") return;
  const m = tMove(c, uci);
  if (!m) { T.msg = "Solution: couldn’t work out the next move. Tap Stop to go back."; tPaint(); return; }
  T.last = [m.from, m.to];
  const r = fullRatings.get(cur && cur.id), total = r && !r.error && key(r.fen) === key(T.start) && r.white_moves ? " of " + r.white_moves : "";
  T.msg = "Solution: move " + whiteMoves(c) + total;
  tPaint();
  slide($("#bd"), m);   // v8.4; the last move finishes its slide before the result redraws the board
  T.t = setTimeout(() => tStep(v), tOver(c) ? SLIDE_MS + 50 : 0);
}
async function tTap(sq){
  if (T.mode === "sol") { tStop(); return; }
  const c = T.c;
  if (!c || T.busy || c.turn() !== "w" || tOver(c)) return;
  const p = c.get(sq);
  if (!T.sel || (p && p.color === "w")) { T.sel = p && p.color === "w" ? sq : null; tPaint(); return; }
  const m = c.moves({square: T.sel, verbose: true}).find(x => x.to === sq);
  if (!m) { T.sel = null; tPaint(); return; }
  const mine = c.move({from: m.from, to: m.to, promotion: "q"});
  T.sel = null; T.last = [m.from, m.to];
  let end = tOver(c);
  if (end) { T.msg = end + " Tap Reset to start again."; tPaint(); slide($("#bd"), mine); return; }   // v9.4: both sides' moves slide
  T.msg = "Thinking…"; T.busy = true; tPaint(); slide($("#bd"), mine);
  const v = T.ver;
  let uci = null;
  try { [uci] = await Promise.all([tReply(c, Infinity), new Promise(r => setTimeout(r, 350))]); } catch (e) {}
  T.busy = false;
  if (T.ver !== v || T.mode !== "play") return;
  const r = tMove(c, uci);
  if (r) T.last = [r.from, r.to];
  end = tOver(c);
  T.msg = end ? end + " Tap Reset to start again." : r ? "Your move." : "Black couldn’t find a move.";
  tPaint(); slide($("#bd"), r);
}

/* ---------- the edit page's taps and typing (one set of listeners) ---------- */
const ev = $("#edit-v");
ev.addEventListener("click", e => {
  const t = e.target;
  const c = $("#cal");
  if (c && !c.hidden && !t.closest(".dwrap")) closeCal();
  if (t.closest("#ed-back") || t.closest("#ed-close")) { leave(); return; }
  if (t.closest("#ask-no")) { closeAsk(); return; }
  if (t.closest("#ask-yes")) { const f = asking; closeAsk(); if (f) f(); return; }
  if (t.closest("#ed-pieces")) { startEditing(); drawEdit(); return; }
  if (t.closest("#ed-cancel")) { E.on = false; drawEdit(); say(""); return; }
  if (t.closest("#ed-use")) {
    const pr = problem(E.b);
    if (pr) { E.msg = pr; E.bad = true; redrawBoard(); return; }
    const nf = fenFrom(E.b), changed = key(nf) !== key(cur.fen);
    if (changed) { cur.fen = nf; cur.fenChanged = true; dirty = true; }
    E.on = false; drawEdit();
    say(changed ? "New pieces on the board. Tap Save to keep them." : "The pieces are the same as before.");
    return;
  }
  const sq = t.closest("#bd button[data-sq]");
  if (sq && E.on) { editorClick(sq.dataset.sq); return; }
  const tk = t.closest(".tray [data-k]");
  if (tk) {
    if (tk.dataset.k === "clear") { const kings = Object.fromEntries(Object.entries(E.b).filter(([, k]) => k[1] === "k")); E.b = kings; afterEdit(); }
    else { E.sel = tk.dataset.k; redrawBoard(); }
    return;
  }
  const kd = t.closest("#ed-kind button");
  if (kd && cur.new && !kd.disabled) {
    if (kd.dataset.v !== cur.kind) { cur.kind = kd.dataset.v; if (cur.kind === "training") { cur.daily_date = null; cur.set_by_name = ""; } dirty = true; drawEdit(); }
    return;
  }
  if (t.closest("#t-conf")) { closeAsk(); confirmIt(); return; }
  if (t.closest(".tipck")) { closeAsk(); checkTip(); return; }   // v10.11
  // v6.21: on the page's own board
  // Play; while playing, Reset puts the start back, and Reset at the start ends Play
  if (t.closest("#t-play")) { if (T.mode === "play" && !T.c.history().length) tStop(); else if (T.mode !== "sol") tStart("play"); return; }
  if (t.closest("#t-sol")) { if (T.mode === "sol") tStop(); else if (!T.mode) tStart("sol"); return; }
  const tq = t.closest("#bd [data-tsq]");
  if (tq) { tTap(tq.dataset.tsq); return; }
  if (t.closest("#t-del")) { ask("Delete " + cur.id + "? This can’t be undone." + (kindOf(cur) === "training" ? " If anyone has played it, it’s archived instead." : ""), "Delete", deleteIt); return; }
  if (t.closest("#ev-go")) { workOut(); return; }
  if (t.closest("#crs-open")) { openCourses("edit"); return; }
  if (t.closest("#cp-open")) { openCopy(); return; }
  const ins = t.closest(".tbar [data-ins]");
  if (ins) { if (picks.length && ins.dataset.ins !== "bold" && ins.dataset.ins !== "board") addPicked(ins.dataset.ins); else insert(ins.dataset.ins); return; }
  const tm = t.closest("#tip-p .tf-more"); if (tm) { opened = tipMore(tm); previewMore(); return; }   // v8.8
  const tsq = t.closest("#tip-p rect[data-sq]");
  if (tsq) { pickSquare(tsq.ownerSVGElement, tsq.dataset.sq); return; }
  if (t.closest("#d-btn")) { $("#cal").hidden ? openCal() : closeCal(); return; }
  if (c && c.contains(t)) {
    const step = t.closest("[data-step]"), day = t.closest(".cal-d");
    if (step) { calM += +step.dataset.step; if (calM < 0) { calM = 11; calY--; } if (calM > 11) { calM = 0; calY++; } drawCal(); return; }
    if (t.closest("[data-clear]")) { cur.daily_date = null; dirty = true; dateText(); closeCal(); return; }
    if (t.closest("[data-close]")) { closeCal(); return; }
    if (day && !day.disabled) {
      const o = other(day.dataset.d);
      if (o) { $("#cal-m").textContent = nice(day.dataset.d) + " already has " + (o.title || o.id) + " (" + o.id + "). Choose a free day."; return; }
      cur.daily_date = day.dataset.d; dirty = true; dateText(); closeCal();
      $("#ed-title").textContent = heading();
    }
  }
});
ev.addEventListener("input", e => {
  const t = e.target;
  if (!cur || !t.name) return;
  if (["title", "set_by_name", "theme", "start_eval", "source", "tip", "notes", "training_course"].includes(t.name)) {
    cur[t.name] = t.value; dirty = true;
    if (t.name === "start_eval") cur.evTyped = t.value !== "";   // v9.0: the live figure leaves it alone
    if (t.name === "tip") { tipDraw(); paintTip(); }
    if (t.name === "title") { $("#ed-title").textContent = heading(); titleCount(); }
    if (t.name === "training_course") { const h = $("#ed-course-h"); if (h) h.innerHTML = courseHint(t.value); }
  }
});
ev.addEventListener("change", e => { if (e.target.id === "ed-fen") pasteFen(e.target.value); });
ev.addEventListener("paste", e => {
  if (e.target.id !== "ed-fen") return;
  e.preventDefault();
  const t = (e.clipboardData || window.clipboardData).getData("text");
  e.target.value = t; pasteFen(t);
});
ev.addEventListener("keydown", e => {
  if (e.target.id === "ed-fen" && e.key === "Enter") { e.preventDefault(); pasteFen(e.target.value); }
  if (e.key === "Escape") { closeCal(); closeAsk(); }
});
ev.addEventListener("submit", e => { e.preventDefault(); save(); });
// v6.19: the floating Save does what the form's Save does; it shows when there's something to save
ev.addEventListener("click", e => {
  if (e.target.closest("#fsave")) { if (!busy && !E.on && (dirty || cur.new)) save(); return; }
  setTimeout(paintSave);
});
["input", "change"].forEach(t => ev.addEventListener(t, e => { if (e.target.name === "start_eval") drawStats(); setTimeout(paintSave); }));
ev.addEventListener("scroll", e => { if (e.target.id === "tip-p") previewMore(); }, true);   // v6.4
addEventListener("resize", () => { if ($("#tip-p")) previewMore(); });
addEventListener("beforeunload", e => { if (dirty && cur) { e.preventDefault(); e.returnValue = ""; } });

/* ---------- v6.15: the Courses box (Add/edit course) ---------- */
/* v10.9: from the button at the top of the list too ("list"). A course being edited shows its positions in order, with up
   and down (admin_order_course: positions.course_place) and Sort by difficulty, which takes the places away again. The order
   is the database's private.course_positions(): place, then the unrounded difficulty, then title. Positions with no place (added since)
   come last. Positions to confirm and archived ones show here too, with their label. */
const TIL = [`<path d="M6 15l6-6 6 6"/>`, `<path d="M6 9l6 6 6-6"/>`].map(d => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`);
const placed = id => all.some(p => p.training_course === id && p.course_place != null);
function coursePositions(id){
  const w = p => { const r = ratings.get(p.id); return r && r.fen === p.fen && r.weighted != null ? +r.weighted : Infinity; };
  const pl = p => p.course_place == null ? Infinity : p.course_place, cmp = (a, b) => a === b ? 0 : a < b ? -1 : 1;
  return all.filter(p => p.training_course === id).sort((a, b) => cmp(pl(a), pl(b)) || cmp(w(a), w(b)) || cmp(a.title || "", b.title || "") || cmp(a.id, b.id));
}
function positionsHtml(id){
  const l = coursePositions(id); if (!l.length) return "";
  return `<div class="cr-ps"><div class="cr-ph"><h3>Positions · ${l.length}</h3><button type="button" class="btn2" id="cr-sort"${placed(id) ? "" : " disabled"}>Sort by difficulty</button></div>
    <span class="hint">${placed(id) ? "In your order. Positions added later go at the end." : "Easiest first. Move one to set your own order."}</span>
    <ol>${l.map((p, i) => { const f = facts(p), t = esc(p.title || p.id), st = p.status === "provisional" ? "Position to confirm" : p.status === "archived" ? "Archived" : "";
      return `<li>${miniBoard(p.fen)}<span class="cr-tx"><span class="cr-nm">${i + 1}. ${t}${st ? ` <span class="pill">${st}</span>` : ""}</span><span class="cr-ds">${esc(f.level ? f.level[0].toUpperCase() + f.level.slice(1) : "Not rated")} · ${esc(p.id)}</span></span>
        <span class="cr-ud"><button type="button" data-mv="-1" data-i="${i}" aria-label="Move ${t} up"${i ? "" : " disabled"}>${TIL[0]}</button><button type="button" data-mv="1" data-i="${i}" aria-label="Move ${t} down"${i < l.length - 1 ? "" : " disabled"}>${TIL[1]}</button></span></li>`; }).join("")}</ol></div>`;
}
let ordQ = Promise.resolve(), ordN = 0, ordWas = null;   // saves go one after another; ordWas: the places last saved, put back if one fails
function setOrder(id, ids){
  const mine = all.filter(p => p.training_course === id), n = ++ordN;
  if (!ordWas) ordWas = new Map(mine.map(p => [p.id, p.course_place]));
  mine.forEach(p => { const i = ids ? ids.indexOf(p.id) : -1; p.course_place = i < 0 ? null : i + 1; });
  drawCoursesKeep("");
  ordQ = ordQ.then(async () => {
    if (n !== ordN) return;   // a newer one is waiting
    try {
      await rest("rpc/admin_order_course", {method: "POST", body: {p_course: id, p_positions: ids}});
      if (n === ordN) { ordWas = null; say(ids ? "Order saved." : "Back to easiest first."); }
      else ordWas = new Map(mine.map(p => { const i = ids ? ids.indexOf(p.id) : -1; return [p.id, i < 0 ? null : i + 1]; }));
    } catch (e) {
      if (n !== ordN) return;
      mine.forEach(p => { p.course_place = ordWas.has(p.id) ? ordWas.get(p.id) : null; }); ordWas = null;
      if (crsEd && crsEd.id === id && $("#cr-name")) drawCoursesKeep("Couldn’t save the order. Check you’re online and try again.", true);
    }
  });
  function say(t){ const m = $("#cr-msg"); if (m && crsEd && crsEd.id === id) { m.textContent = t; m.className = "msg good"; } }
}
function moveBy(i, by){
  const id = crsEd.id, ids = coursePositions(id).map(p => p.id), at = ids[i];
  if (!at || i + by < 0 || i + by >= ids.length) return;
  ids.splice(i, 1); ids.splice(i + by, 0, at);
  const top = $("#crs-o .sh").scrollTop;
  setOrder(id, ids);
  $("#crs-o .sh").scrollTop = top;
  // the focus stays with the position moved (on its other arrow at the top or bottom)
  const bs = [...document.querySelectorAll(`#crs-o [data-i="${i + by}"]`)], b = bs.find(x => +x.dataset.mv === by && !x.disabled) || bs.find(x => !x.disabled);
  if (b) b.focus({preventScroll: false});
}
// v10.11: the courses themselves (admin_order_courses: training_courses.place); saves go one after another, as above
let cQ = Promise.resolve(), cN = 0, cWas = null;
function setCourses(ids){
  const n = ++cN, places = () => new Map(courses.map(c => [c.id, c.place]));
  if (!cWas) cWas = places();
  courses.forEach(c => { const i = ids ? ids.indexOf(c.id) : -1; c.place = i < 0 ? null : i + 1; });
  sortCourses(); redrawCourses(""); const now = places();
  cQ = cQ.then(async () => {
    if (n !== cN) return;   // a newer one is waiting
    try {
      await rest("rpc/admin_order_courses", {method: "POST", body: {p_courses: ids}});
      if (n !== cN) { cWas = now; return; }
      cWas = null; afterCourses(null);
      const m = $("#cr-msg"); if (m && !crsEd) { m.textContent = ids ? "Order saved." : "Back to A to Z."; m.className = "msg good"; }
    } catch (e) {
      if (n !== cN) return;
      courses.forEach(c => { c.place = cWas.has(c.id) ? cWas.get(c.id) : null; }); cWas = null;
      sortCourses(); redrawCourses("Couldn’t save the order. Check you’re online and try again.", true);
    }
  });
}
function redrawCourses(msg, bad){
  if (crsEd || $("#crs-o").hidden) return;
  const y = $("#crs-o .sh").scrollTop; drawCourses(msg, bad); $("#crs-o .sh").scrollTop = y;
}
function moveCourse(i, by){
  const ids = courses.map(c => c.id), at = ids[i];
  if (!at || i + by < 0 || i + by >= ids.length) return;
  ids.splice(i, 1); ids.splice(i + by, 0, at);
  setCourses(ids);
  const bs = [...document.querySelectorAll(`#crs-o [data-ci="${i + by}"]`)], b = bs.find(x => +x.dataset.cm === by && !x.disabled) || bs.find(x => !x.disabled);
  if (b) b.focus({preventScroll: false});
}
let crsFrom = "edit", crsEd = null;   // where it was opened from; the course being edited ({} for a new one)
const slugOf = name => String(name).toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "course";
function openCourses(from){
  crsFrom = from; crsEd = null;
  const o = $("#crs-o"); o.hidden = false; document.body.style.overflow = "hidden";
  drawCourses(); requestAnimationFrame(() => { const b = $("#crs-x"); if (b) b.focus(); });
}
function closeCourses(){
  const o = $("#crs-o"); if (o.hidden) return;
  o.hidden = true; if ($("#cp-o").hidden) document.body.style.overflow = "";
  const b = crsFrom === "copy" ? $("#cp-crs") : crsFrom === "list" ? $("#crs-top") : $("#crs-open"); if (b) b.focus({preventScroll: true});
}
function drawCourses(msg, bad){
  const e = crsEd;
  const form = e ? `
    <div class="cr-form">
      <label class="f">Name<input id="cr-name" maxlength="${TITLE_MAX}" value="${esc(e.name || "")}" placeholder="e.g. Rook endings" autocomplete="off"></label>
      <label class="f">Description<textarea id="cr-desc" rows="3" maxlength="200" placeholder="Optional: what the course teaches">${esc(e.description || "")}</textarea></label>
      <div class="f">Status
        <div class="seg2" role="group" aria-label="Status" id="cr-st">
          <button type="button" data-v="live" aria-pressed="${e.status === "live"}">Live</button>
          <button type="button" data-v="development" aria-pressed="${e.status !== "live"}">In development</button>
        </div><span class="hint">Players only ever see Live courses.</span></div>
      <div class="cr-btns">${e.id ? `<button type="button" class="btn2 cr-del" id="cr-del"${usedBy(e.id) ? " disabled" : ""}>Delete</button>` : ""}<span class="sp"></span>
        <button type="button" class="btn2" id="cr-cancel">Cancel</button><button type="button" class="btn2 main" id="cr-save">${e.id ? "Save" : "Add course"}</button></div>
      ${e.id && usedBy(e.id) ? `<p class="hint cr-used">Used by ${usedBy(e.id)} position${usedBy(e.id) === 1 ? "" : "s"}, so it can’t be deleted.</p>` : ""}
    </div>${e.id ? positionsHtml(e.id) : ""}` : "";
  $("#crs-o").innerHTML = `<div class="sh" role="document">
    <div class="sh-hd"><h2 id="crs-h">${e ? (e.id ? "Edit course" : "Add a course") : "Courses"}</h2><button type="button" class="gear" id="crs-x" aria-label="Close">${XICON}</button></div>
    ${form || `${courses.length > 1 ? `<div class="cr-ph"><span class="hint">${courses.some(c => c.place != null) ? "In your order, for players too. New courses go at the end." : "A to Z. Move one to set your own order, for players too."}</span><button type="button" class="btn2" id="cr-az"${courses.some(c => c.place != null) ? "" : " disabled"}>Sort A to Z</button></div>` : ""}
    <ul class="cr-list">${courses.map((c, i) => `<li>
        <span class="cr-tx"><span class="cr-nm">${esc(c.name)} <span class="pill${c.status === "live" ? " solid" : ""}">${c.status === "live" ? "Live" : "In development"}</span></span>
        ${c.description ? `<span class="cr-ds">${esc(c.description)}</span>` : ""}<span class="cr-ds">${c.code ? esc(c.code) + " · " : ""}${usedBy(c.id)} position${usedBy(c.id) === 1 ? "" : "s"}</span></span>
        ${courses.length > 1 ? `<span class="cr-ud"><button type="button" data-cm="-1" data-ci="${i}" aria-label="Move ${esc(c.name)} up"${i ? "" : " disabled"}>${TIL[0]}</button><button type="button" data-cm="1" data-ci="${i}" aria-label="Move ${esc(c.name)} down"${i < courses.length - 1 ? "" : " disabled"}>${TIL[1]}</button></span>` : ""}
        <button type="button" class="gear cr-ed" data-ed="${esc(c.id)}" aria-label="Edit ${esc(c.name)}"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20l4-1 11-11-3-3L5 16z"/></svg></button></li>`).join("")
      || `<li class="cr-none">No courses yet.</li>`}</ul>
    <div class="cr-foot"><button type="button" class="btn2 main cr-add" id="cr-add">Add a course</button><button type="button" class="btn2" id="pcx-open">Player courses</button></div>`}
    <p class="msg${bad ? " bad" : msg ? " good" : ""}" id="cr-msg" aria-live="polite">${esc(msg || "")}</p>
  </div>`;
  $("#crs-o").setAttribute("aria-labelledby", "crs-h");
}
async function saveCourse(){
  const e = crsEd, name = $("#cr-name").value.trim(), description = $("#cr-desc").value.trim();
  const status = $("#cr-st [aria-pressed=true]").dataset.v;
  if (!name) { drawCoursesKeep("Give the course a name.", true); return; }
  if (courses.some(c => c.id !== e.id && c.name.toLowerCase() === name.toLowerCase())) { drawCoursesKeep("There’s already a course called that.", true); return; }
  try {
    let row;
    if (e.id) {
      const r = await rest("training_courses?id=eq." + encodeURIComponent(e.id), {method: "PATCH", body: {name, description, status}, prefer: "return=representation"});
      row = Array.isArray(r) ? r[0] : r;
    } else {
      let id = slugOf(name), n = 2;
      while (courses.some(c => c.id === id)) id = slugOf(name) + "-" + n++;
      const r = await rest("training_courses", {method: "POST", body: {id, name, description, status}, prefer: "return=representation"});
      row = Array.isArray(r) ? r[0] : r;
    }
    if (!row) throw new Error("Not saved");
    if (row.status == null) row.status = status;
    courses = courses.filter(c => c.id !== row.id).concat(row); sortCourses();
    crsEd = null;
    afterCourses(e.id ? null : row.id);
    drawCourses((e.id ? "Saved " : "Added ") + row.name + ".");
  } catch (err) { drawCoursesKeep(err.message || "Couldn’t save the course. Check you’re online and try again.", true); }
}
async function deleteCourse(){
  const e = crsEd; if (!e || !e.id || usedBy(e.id)) return;
  try {
    await rest("training_courses?id=eq." + encodeURIComponent(e.id), {method: "DELETE"});
    courses = courses.filter(c => c.id !== e.id); crsEd = null;
    afterCourses(null);
    drawCourses("Deleted " + e.name + ".");
  } catch (err) { drawCoursesKeep(err.message || "Couldn’t delete the course.", true); }
}
// redraw the form with what's typed kept, and a message
function drawCoursesKeep(msg, bad){
  crsEd = Object.assign({}, crsEd, {name: $("#cr-name").value, description: $("#cr-desc").value, status: $("#cr-st [aria-pressed=true]").dataset.v});
  drawCourses(msg, bad);
}
// after a course is added, changed or deleted: the pick-lists, and a new course picked where it was added from
function afterCourses(newId){
  if (newId && crsFrom === "copy") cp.course = newId;
  if (newId && crsFrom === "edit" && cur && kindOf(cur) === "training") { cur.training_course = newId; dirty = true; }
  if (cur && !courses.some(c => c.id === cur.training_course)) cur.training_course = cur.training_course && null;
  const s = $("#ed-course");
  if (s && cur) { s.innerHTML = courseOptions(cur.training_course); const h = $("#ed-course-h"); if (h) h.innerHTML = courseHint(cur.training_course); }
  const c = $("#cp-course"); if (c) c.innerHTML = courseOptions(cp.course);
  themes();   // the list page's Course filter
  if (crsFrom === "list") drawList();   // v10.9
}
const crsO = $("#crs-o");
crsO.addEventListener("click", e => {
  const t = e.target;
  if (t === crsO || t.closest("#crs-x")) { if (crsEd) { crsEd = null; drawCourses(); } else closeCourses(); return; }
  if (t.closest("#pcx-open")) { openPcx(); return; }   // v10.9: here from the list page
  const mb = t.closest("[data-mv]"); if (mb) { moveBy(+mb.dataset.i, +mb.dataset.mv); return; }
  const cm = t.closest("[data-cm]"); if (cm) { moveCourse(+cm.dataset.ci, +cm.dataset.cm); return; }   // v10.11
  if (t.closest("#cr-az")) { setCourses(null); $("#crs-x").focus({preventScroll: true}); return; }
  if (t.closest("#cr-sort")) { setOrder(crsEd.id, null); return; }
  if (t.closest("#cr-add")) { crsEd = {status: "development"}; drawCourses(); $("#cr-name").focus(); return; }
  const ed = t.closest("[data-ed]");
  if (ed) { crsEd = Object.assign({}, courses.find(c => c.id === ed.dataset.ed)); drawCourses(); $("#cr-name").focus(); return; }
  const st = t.closest("#cr-st button");
  if (st) { for (const b of document.querySelectorAll("#cr-st button")) b.setAttribute("aria-pressed", String(b === st)); return; }
  if (t.closest("#cr-cancel")) { crsEd = null; drawCourses(); return; }
  if (t.closest("#cr-save")) { saveCourse(); return; }
  if (t.closest("#cr-del")) { deleteCourse(); return; }
});

/* ---------- v6.15: Copy as training / Copy as daily ---------- */
let cp = {};
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const ladderDay = n => n ? n % 7 : null;   // weekday ladder: 1 Monday … 7 Sunday (Date.getDay: Sunday 0)
const dayOf = d => new Date(d + "T12:00:00").getDay();
function nextFreeDay(n){
  const wd = ladderDay(n); if (wd === null) return null;
  const d = new Date(today + "T12:00:00");
  for (let i = 1; i < 400; i++) {
    d.setDate(d.getDate() + 1);
    const iso = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
    if (d.getDay() === wd && !all.some(x => x.daily_date === iso)) return iso;
  }
  return null;
}
function openCopy(){
  if (dirty) { say("Save your changes first (or leave them), then copy.", "bad"); return; }
  const src = all.find(x => x.id === cur.id) || cur, f = facts(src);
  const me = (() => { try { return localStorage.getItem("pe-name") || ""; } catch (e) { return ""; } })();
  const next = nextFreeDay(f.n);
  cp = {src, to: kindOf(src) === "daily" ? "training" : "daily", title: "", theme: "", course: "",
        mode: next ? "next" : "none", next, pick: "", setBy: me, busy: false, msg: "", bad: false};
  $("#cp-o").hidden = false; document.body.style.overflow = "hidden";
  drawCopy(); requestAnimationFrame(() => { const b = $("#cp-x"); if (b) b.focus(); });
}
function closeCopy(){
  const o = $("#cp-o"); if (o.hidden) return;
  o.hidden = true; document.body.style.overflow = "";
  const b = $("#cp-open"); if (b) b.focus({preventScroll: true});
}
function drawCopy(){
  const src = cp.src, f = facts(src), tr = cp.to === "training";
  const lvl = f.level ? LEVELS[f.level] : "Not rated";
  const themesT = [...new Set(all.filter(x => /^T/.test(x.id) && x.theme).map(x => x.theme))].sort();
  const pickWarn = cp.pick ? (all.some(x => x.daily_date === cp.pick) ? "That day already has a position."
    : f.n && dayOf(cp.pick) !== ladderDay(f.n) ? `Its level fits a ${DAYS[ladderDay(f.n)]}; ${nice(cp.pick)} is a ${DAYS[dayOf(cp.pick)]}.` : "") : "";
  const opt = (v, t, sub, dis) => `<label class="cp-opt${cp.mode === v ? " on" : ""}${dis ? " dis" : ""}"><input type="radio" name="cp-mode" value="${v}"${cp.mode === v ? " checked" : ""}${dis ? " disabled" : ""}><span><b>${t}</b><span>${sub}</span></span></label>`;
  $("#cp-o").innerHTML = `<div class="sh" role="document">
    <div class="sh-hd"><h2 id="cp-h">${tr ? "Copy as a training position" : "Copy as a daily position"}</h2><button type="button" class="gear" id="cp-x" aria-label="Close">${XICON}</button></div>
    <div class="cp-top">${miniBoard(src.fen)}<p>Makes a <b>new ${tr ? "training" : "daily"} position</b> with the same pieces, tip, source and notes. ${esc(f.name)} (${esc(src.id)}) stays exactly as it is.</p></div>
    ${tr ? `
    <label class="f">Title<input id="cp-title" maxlength="${TITLE_MAX}" value="${esc(cp.title)}" placeholder="e.g. King and pawn: opposition" autocomplete="off"><span class="hint">Needed: a daily’s title is its date. Up to ${TITLE_MAX} characters.</span></label>
    <label class="f">Theme<input id="cp-theme" maxlength="60" list="cp-themes" value="${esc(cp.theme)}" placeholder="e.g. Pawn endings: opposition"><datalist id="cp-themes">${themesT.map(t => `<option value="${esc(t)}">`).join("")}</datalist></label>
    <div class="f"><span class="f-hd"><label for="cp-course">Course</label><button type="button" class="pl-btn" id="cp-crs">Add/edit course</button></span><select id="cp-course">${courseOptions(cp.course)}</select></div>
    <div class="f2"><div class="f">Level<div class="ro">${LOCK}${lvl}</div><span class="hint">Same pieces; the copy is re-rated overnight</span></div>
      <div class="f">New code<div class="ro">${LOCK}T…</div><span class="hint">Given on saving</span></div></div>
    <div class="cp-note"><span><b>Copied:</b> pieces · tip · source${src.source ? " (" + esc(src.source) + ")" : ""} · notes</span><span><b>Not copied:</b> date, Set up by, players’ results</span><span>Players can open the tip from the first try.</span></div>`
    : `
    <div class="f" role="radiogroup" aria-label="Date">Date
      ${opt("next", cp.next ? nice(cp.next) : "No free day found", f.n ? `Next free ${lvl} day (${DAYS[ladderDay(f.n)]})` : "Not rated yet, so no suggestion", !cp.next)}
      ${opt("pick", "Choose a date…", cp.mode === "pick" ? `<input type="date" id="cp-date" min="${today}" value="${esc(cp.pick)}">` : "Any free day; other weekdays show a warning")}
      ${cp.mode === "pick" && pickWarn ? `<span class="hint cp-warn">${esc(pickWarn)}</span>` : ""}
      ${opt("none", "Undated", "Kept for later")}
    </div>
    <div class="f2"><label class="f">Set up by<input id="cp-setby" maxlength="40" value="${esc(cp.setBy)}" placeholder="First name"></label>
      <div class="f">Level · Category<div class="ro">${LOCK}${lvl} · ${esc(CATS[src.endgame_category] || "From the pieces")}</div></div></div>
    <div class="cp-note"><span><b>Copied:</b> pieces · tip · source${src.source ? " (" + esc(src.source) + ")" : ""} · notes</span><span><b>Not copied:</b> title (set from the date), theme, course, players’ results</span><span>The start evaluation is worked out by Stockfish when you create it.</span></div>`}
    <p class="msg${cp.bad ? " bad" : ""}" id="cp-msg" aria-live="polite">${esc(cp.msg)}</p>
    <div class="cp-btns"><button type="button" class="btn2" id="cp-cancel">Cancel</button><button type="button" class="btn2 main" id="cp-go"${cp.busy ? " disabled" : ""}>${cp.busy ? "Creating…" : tr ? "Create training position" : "Create daily position"}</button></div>
  </div>`;
  $("#cp-o").setAttribute("aria-labelledby", "cp-h");
}
function readCopy(){
  const v = id => { const el = $(id); return el ? el.value : null; };
  if (cp.to === "training") { cp.title = v("#cp-title"); cp.theme = v("#cp-theme"); cp.course = v("#cp-course"); }
  else { cp.setBy = v("#cp-setby"); const d = $("#cp-date"); if (d) cp.pick = d.value; }
}
async function createCopy(){
  if (cp.busy) return;
  readCopy();
  const src = cp.src, tr = cp.to === "training";
  const fail = t => { cp.msg = t; cp.bad = true; drawCopy(); };
  if (tr && !cp.title.trim()) { fail("Give the training position a title."); return; }
  const date = tr ? null : cp.mode === "next" ? cp.next : cp.mode === "pick" ? cp.pick : null;
  if (!tr && cp.mode === "pick" && !date) { fail("Choose a date, or pick Undated."); return; }
  if (date && all.some(x => x.daily_date === date)) { fail(nice(date) + " already has a position. Choose a free day."); return; }
  cp.busy = true; cp.msg = tr ? "" : "Working out the start evaluation…"; cp.bad = false; drawCopy();
  let ev = null;
  if (!tr) {
    try {
      const {Engine} = await import("./engine.js");
      const tb = await import("./tablebase.js");
      const go = async () => tb.tbSize(src.fen) ? tb.withTablebase(await Engine.analyse(src.fen), await tb.tbProbe(src.fen)) : await Engine.analyse(src.fen);
      const a = await Promise.race([go(), new Promise(r => setTimeout(() => r(null), 25000))]);
      if (a && a.mate == null && Math.abs(a.s) < 90000) ev = +(a.s / 100).toFixed(2);
    } catch (e) { ev = null; }   // left blank: Work out on the new page
  }
  const body = {
    p_id: null, p_fen: src.fen, p_title: tr ? cp.title.trim() : "", p_daily_date: date, p_difficulty: null,
    p_start_eval: ev, p_source: src.source || "", p_notes: src.notes || "", p_set_by_name: tr ? null : (cp.setBy || "").trim(),
    p_kind: cp.to, p_theme: tr ? (cp.theme || "").trim() : null, p_tip: tr ? src.tip || "" : tipPlain(src.tip)   // v8.9: a study is copied to a daily as a tip
  };
  if (tr) body.p_course = cp.course || "";
  try {
    const r = await rest("rpc/admin_save_position", {method: "POST", body});
    const row = Array.isArray(r) ? r[0] : r;
    row.notes = body.p_notes.trim();   // v9.6
    all.push(row); themes();
    flash = (tr ? "Training" : "Daily") + " position created from " + src.id + "." + (!tr && ev === null ? " Its start evaluation couldn’t be worked out: tap Work out." : "");
    cp.busy = false; closeCopy();
    fromList = false; location.hash = "#p=" + row.id;
  } catch (e) {
    cp.busy = false; fail(e.details || e.message || "Couldn’t create it. Check you’re online and try again.");
  }
}
const cpO = $("#cp-o");
cpO.addEventListener("click", e => {
  const t = e.target;
  if (t === cpO || t.closest("#cp-x") || t.closest("#cp-cancel")) { if (!cp.busy) closeCopy(); return; }
  if (t.closest("#cp-go")) { createCopy(); return; }
  if (t.closest("#cp-crs")) { readCopy(); openCourses("copy"); return; }
});
cpO.addEventListener("input", () => { if (cp.bad) { cp.msg = ""; cp.bad = false; const m = $("#cp-msg"); if (m) { m.textContent = ""; m.classList.remove("bad"); } } });
cpO.addEventListener("change", e => {
  const t = e.target;
  if (t.name === "cp-mode") { readCopy(); cp.mode = t.value; cp.msg = ""; drawCopy(); if (cp.mode === "pick") { const d = $("#cp-date"); if (d) d.focus(); } return; }
  if (t.id === "cp-date") { readCopy(); drawCopy(); }
});
addEventListener("keydown", e => {
  if (e.key !== "Escape" || !$("#pcx-o").hidden) return;   // v10.9: Player courses is over the Courses box
  if (!$("#crs-o").hidden) { if (crsEd) { crsEd = null; drawCourses(); } else closeCourses(); }
  else if (!$("#cp-o").hidden && !cp.busy) closeCopy();
});

boot();


/* ---------- v8.0: player courses (made by players, shared by link): the list, with Hide; v9.6: Feature, once the maker allows it ---------- */
let pcx = null;
async function openPcx(){
  const o = $("#pcx-o"); o.hidden = false; document.body.style.overflow = "hidden";
  pcx = null; drawPcx();
  try { pcx = await rest("rpc/admin_player_courses", {method: "POST", body: {}}); } catch (e) { pcx = []; drawPcx("Couldn’t load player courses: " + (e.message || "error"), true); return; }
  drawPcx();
}
function closePcx(){ $("#pcx-o").hidden = true; if ($("#crs-o").hidden) document.body.style.overflow = ""; const b = $("#pcx-open"); if (b) b.focus({preventScroll: true}); }
function drawPcx(msg, bad){
  const st = {shared: "Shared", draft: "Private", hidden: "Hidden"};   // v8.1: Private, not Draft
  $("#pcx-o").innerHTML = `<div class="sh" role="document">
    <div class="sh-hd"><h2 id="pcx-h">Player courses</h2><button type="button" class="gear" id="pcx-x" aria-label="Close">${XICON}</button></div>
    ${pcx === null ? `<p class="hint">Loading…</p>` : `<ul class="pcx-list">${pcx.map(c => `<li>
      <span class="cr-tx"><span class="cr-nm">${esc(c.name)} <span class="pill${c.status === "shared" ? " solid" : ""}">${st[c.status] || c.status}</span>${c.official ? ` <span class="pill solid">playendgames+</span>` : ""}${c.featured ? ` <span class="pill solid">Featured</span>` : c.feature_ok ? ` <span class="pill">Can be featured</span>` : ""}${c.featured && c.feature_changed ? ` <span class="pill pcx-chg">Changed since featured</span>` : ""}</span>
      <span class="cr-ds">${esc(c.id)} · by ${esc(c.by || "–")} (${esc(c.owner)}) · ${c.positions} position${c.positions === 1 ? "" : "s"} · ${c.doing} player${c.doing === 1 ? "" : "s"}</span>
      ${c.description ? `<span class="cr-ds">${esc(c.description)}</span>` : ""}
      ${c.status === "shared" ? `<a href="./?c=${esc(c.id)}" target="_blank" rel="noopener">Open its page</a>` : ""}</span>
      <span class="pcx-bs">${c.featured && c.feature_changed ? `<button type="button" class="btn2" data-feat="${esc(c.id)}" data-on="1">Keep featuring</button>` : ""}${c.featured || (c.feature_ok && c.status === "shared") ? `<button type="button" class="btn2" data-feat="${esc(c.id)}" data-on="${c.featured ? "0" : "1"}">${c.featured ? "Stop featuring" : "Feature"}</button>` : ""}
      <button type="button" class="btn2" data-hide="${esc(c.id)}" data-on="${c.status === "hidden" ? "0" : "1"}">${c.status === "hidden" ? "Show" : "Hide"}</button></span></li>`).join("") || `<li class="cr-none">No player courses yet.</li>`}</ul>`}
    <p class="msg${bad ? " bad" : msg ? " good" : ""}" aria-live="polite">${esc(msg || "")}</p>
  </div>`;
}
$("#crs-top").addEventListener("click", () => openCourses("list"));   // v10.9
$("#pcx-o").addEventListener("click", async e => {
  if (e.target.closest("#pcx-x") || e.target.id === "pcx-o") { closePcx(); return; }
  const f = e.target.closest("[data-feat]");   // v9.6: Feature / Stop featuring; Keep featuring: its changes have been looked at
  if (f) {
    const on = f.dataset.on === "1", c = pcx.find(x => x.id === f.dataset.feat), was = c && c.featured;
    if (on && !was && !confirm("Feature “" + c.name + "”? Every player will see it in Courses, “by " + (c.by || "–") + "”.")) return;
    f.disabled = true;
    try { await rest("rpc/admin_feature_course", {method: "POST", body: {p_id: f.dataset.feat, p_on: on}}); }
    catch (err) { drawPcx(err.message || "Couldn’t change it.", true); return; }
    if (c) { c.featured = on; c.feature_changed = false; }
    drawPcx(on ? (was ? "Still featured: " : "Featured: ") + c.name : "No longer featured: " + c.name);
    return;
  }
  const b = e.target.closest("[data-hide]"); if (!b) return;
  const hide = b.dataset.on === "1";
  if (hide && !confirm("Hide this course? Its link will say it isn’t available, and it goes from players’ Courses.")) return;
  try {
    const s2 = await rest("rpc/admin_hide_player_course", {method: "POST", body: {p_id: b.dataset.hide, p_hide: hide}});
    const c = pcx.find(x => x.id === b.dataset.hide); if (c) { c.status = s2; if (hide) c.featured = c.feature_changed = false; }
    drawPcx((hide ? "Hidden " : "Shown again: ") + (c ? c.name : ""));
  } catch (err) { drawPcx(err.message || "Couldn’t change it.", true); }
});
addEventListener("keydown", e => { if (e.key === "Escape" && !$("#pcx-o").hidden) closePcx(); });
