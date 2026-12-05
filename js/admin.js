/* playendgames+ – js/admin.js (from v3.13)
   Admin tools, only on admin.html (the game in test mode, js/testmode.js). Normal players
   never download this file.
   One of the app's script files (modules): what it uses from the others is listed below.

   - Under the board: every field of the daily position being tested. These can be changed
     and saved: title, date, difficulty (required), start evaluation, source, "Set up by" and
     notes. ID, FEN, material, category, based on, created by and created are shown only
     (the database sets them).
   - Set up a position gets a "New daily position" button: it puts the position on the board
     and opens a blank form under it. Save gives it a new D code.
   - The date can be left blank and picked later; the list at the top of admin.html includes
     daily positions with no date.
   - The date is picked from the page's own month calendar (from v3.21), not the browser's,
     so it can show which days already have a daily position: those days are tinted with a
     dot, and tapping one says which position it is instead of choosing it (one position per
     day). Days before today can't be chosen; today has a ring. "No date" clears it.
   - Under the form (from v3.22): Save, Edit position and Play.
       Edit position opens Set up a position with this position's pieces; "Use for D…" brings
       the new pieces back to the board and the form (other fields as you left them), and Save
       keeps them. The database only allows this while the position has never been the daily
       one and no player has played or favourited it.
       Play starts the position again from the beginning, to test it. Nothing is saved while
       testing (test mode: no tries, streak or day's best).
       Solution: the engine plays both sides from the start at full strength, as "Watch a
       solution" on the result screen, to check White wins. The line under the board gives
       the result when it ends.
   - Saving goes through the database function admin_save_position, which only admins can use
     and which checks the rules (one position per day, today or later, difficulty required,
     dates that have been used stay put). Its message is shown if it says no.
   - Everything here builds its own markup and styles, so index.html only has the one line
     that loads js/testmode.js. */

import { $ } from "./dom.js";
import { G, loadFen } from "./state.js";
import { toBoard, edFen, edProblem, edMsg, openEditor, edLoadFen } from "./controls.js";
import { rest } from "./account.js";
import { watchSolution } from "./results.js";

const DIFFS = [["beginner", "Beginner"], ["intermediate", "Intermediate"], ["master", "Master"], ["grandmaster", "Grandmaster"]];
const esc = t => String(t == null ? "" : t).replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"})[c]);

let ready = false, today = "", onSaved = () => {};
let dated = new Map();   // "2026-12-12" → the daily position on that day (from today on)
let current = null;   // the position shown (a row from the database), or {fen, new: true}

/* ---------- set-up (once) ---------- */
export function init(o){
  today = o.today || today;
  onSaved = o.saved || onSaved;
  if (o.positions) dated = new Map(o.positions.filter(p => p.daily_date).map(p => [p.daily_date, p]));
  if (ready) return;
  ready = true;

  const st = document.createElement("style");
  st.textContent = `
#adm{width:100%;box-sizing:border-box;margin-top:6px;padding:14px;border:1px solid var(--line);border-radius:14px;background:var(--panel);color:var(--ink);font-size:.9rem}
#adm[hidden]{display:none}
#adm h3{margin:0 0 2px;font-size:1rem}
#adm .adm-sub{margin:0 0 12px;color:var(--muted);font-size:.8rem}
#adm .adm-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px 12px}
#adm label,#adm .adm-lab{display:grid;gap:4px;font-weight:600;font-size:.8rem;color:var(--muted)}
#adm label.wide{grid-column:1/-1}
#adm input,#adm select,#adm textarea{width:100%;box-sizing:border-box;padding:8px 10px;border:1px solid var(--line);border-radius:8px;background:var(--bg);color:var(--ink);font:500 .9rem/1.3 Inter,system-ui,sans-serif}
#adm textarea{min-height:70px;resize:vertical}
#adm input:focus,#adm select:focus,#adm textarea:focus{outline:2px solid var(--accent);outline-offset:0}
#adm .adm-ev{display:flex;gap:6px}
#adm .adm-ev input{flex:1;min-width:0}
#adm dl{display:grid;grid-template-columns:auto 1fr;gap:4px 12px;margin:14px 0 0;padding-top:12px;border-top:1px solid var(--line);font-size:.8rem}
#adm dt{color:var(--muted);font-weight:600}
#adm dd{margin:0;overflow-wrap:anywhere}
#adm .adm-row{display:flex;flex-wrap:wrap;align-items:center;gap:10px;margin-top:14px}
#adm .adm-msg{margin:0;font-size:.8rem;color:var(--muted)}
#adm .adm-msg.bad{color:var(--err,#c62828);font-weight:600}
#adm .req{color:var(--accent)}
#ed-daily{margin-top:-4px}
#ed-use{margin-bottom:4px}
#ed-use[hidden]{display:none}
#adm .adm-row .btn{flex:1 1 auto;height:38px;padding:0 10px;font-size:.85rem;white-space:nowrap}
#adm .adm-row .adm-msg{flex-basis:100%}   /* the message on its own line, under the buttons */
#adm .adm-fix{margin:8px 0 0;font-size:.78rem;color:var(--muted)}
#adm .adm-new{color:var(--accent);font-weight:600}
#adm .adm-date{position:relative;display:block}
#adm .adm-dbtn{width:100%;height:auto;box-sizing:border-box;padding:8px 10px;border:1px solid var(--line);border-radius:8px;background:var(--bg);color:var(--ink);font:500 .9rem/1.3 Inter,system-ui,sans-serif;text-align:left;cursor:pointer}
#adm .adm-dbtn:disabled{opacity:.6;cursor:default}
#adm .adm-dbtn.none{color:var(--muted)}
#adm-cal{position:absolute;left:0;top:calc(100% + 6px);z-index:30;width:286px;box-sizing:border-box;padding:10px;border:1px solid var(--line);border-radius:12px;background:var(--panel);box-shadow:0 8px 24px rgba(0,0,0,.18);color:var(--ink);font-weight:500}
#adm-cal[hidden]{display:none}
#adm-cal .cal-h{display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;font:700 .9rem Inter,system-ui,sans-serif}
#adm-cal .cal-h button{width:32px;height:32px;border:1px solid var(--line);border-radius:8px;background:var(--bg);color:var(--ink);font:600 1rem Inter,system-ui,sans-serif;cursor:pointer}
#adm-cal .cal-g{display:grid;grid-template-columns:repeat(7,1fr);gap:3px}
#adm-cal .cal-w{padding:4px 0;text-align:center;font:600 .7rem Inter,system-ui,sans-serif;color:var(--muted)}
#adm-cal .cal-d{position:relative;height:34px;padding:0;border:1px solid transparent;border-radius:8px;background:none;color:var(--ink);font:600 .85rem Inter,system-ui,sans-serif;cursor:pointer}
#adm-cal .cal-d:hover{border-color:var(--line)}
#adm-cal .cal-d.past{color:var(--muted);opacity:.45;cursor:default}
#adm-cal .cal-d.past:hover{border-color:transparent}
#adm-cal .cal-d.today{border-color:var(--accent)}
#adm-cal .cal-d.taken{background:color-mix(in srgb,var(--accent) 16%,transparent);color:var(--accent)}
#adm-cal .cal-d.taken::after,#adm-cal .cal-k i{content:"";position:absolute;left:50%;bottom:4px;width:5px;height:5px;margin-left:-2.5px;border-radius:50%;background:var(--accent)}
#adm-cal .cal-d.sel{background:var(--accent);color:var(--onaccent);border-color:var(--accent)}
#adm-cal .cal-d.sel::after{background:var(--onaccent)}
#adm-cal .cal-k{display:flex;align-items:center;gap:6px;margin:8px 0 0;font-size:.75rem;color:var(--muted)}
#adm-cal .cal-k i{position:static;display:inline-block;margin:0;flex:none}
#adm-cal .cal-m{min-height:1.2em;margin:6px 0 0;font-size:.75rem;color:var(--ink)}
#adm-cal .cal-f{display:flex;justify-content:space-between;gap:8px;margin-top:8px}
#adm-cal .cal-f button{flex:1;height:32px;border:1px solid var(--line);border-radius:8px;background:var(--bg);color:var(--ink);font:600 .8rem Inter,system-ui,sans-serif;cursor:pointer}
`;
  document.head.appendChild(st);

  const box = document.createElement("section");
  box.id = "adm"; box.hidden = true; box.setAttribute("aria-label", "Admin: position details");
  $(".board-col").appendChild(box);   // under the board, status line and move squares

  // Set up a position: "New daily position" under Play
  const nb = document.createElement("button");
  nb.className = "st-btn st-alt"; nb.id = "ed-daily"; nb.type = "button"; nb.textContent = "New daily position";
  $("#ed-play").after(nb);
  // Edit position (v3.22): "Use for D…" brings the edited pieces back to the form
  const ub = document.createElement("button");
  ub.className = "st-btn st-play"; ub.id = "ed-use"; ub.type = "button"; ub.hidden = true;
  $("#ed-play").before(ub);
  ub.addEventListener("click", usePieces);
  // Leaving the editor any other way ends editing this position's pieces
  document.addEventListener("click", e => {
    if (e.target.closest("#ed-x, #ed-play, #ed-daily, #pick-edit")) setTimeout(stopEditing, 0);
  }, true);
  nb.addEventListener("click", () => {
    const fen = edFen(), pr = edProblem(fen);
    if (pr) { edMsg(pr, true); return; }
    loadFen(fen);
    if (G.err) { edMsg(G.err, true); return; }
    toBoard();
    showNew(G.chess.fen());
  });

  // Playing something else (Today's endgame, a board in My endgames, Play in the editor):
  // the form no longer matches the board, so hide it
  document.addEventListener("click", e => {
    if (e.target.closest("#st-play, #pick-grid .pk, #ed-play")) hide();
  }, true);
}

/* ---------- show a position ---------- */
export function showPosition(p){ current = Object.assign({}, p); draw(); }
function showNew(fen){
  const me = (() => { try { return localStorage.getItem("pe-name") || ""; } catch (e) { return ""; } })();
  current = {new: true, fen, title: "", daily_date: null, difficulty: "", start_eval: null, source: "", notes: "", set_by_name: me};
  draw();
  $("#adm").scrollIntoView({behavior: "smooth", block: "start"});
}
function hide(){ current = null; stopEditing(); const b = $("#adm"); if (b) b.hidden = true; }

/* ---------- Edit position and Play (from v3.22) ---------- */
// Keep what's typed in the form, so it survives a trip to the editor
function readForm(){
  const f = $("#adm-form"); if (!f || !current) return;
  for (const k of ["title", "difficulty", "start_eval", "source", "notes", "set_by_name"]) current[k] = f[k].value;
  if (!f.daily_date.disabled) current.daily_date = f.daily_date.value || null;
}
export function stopEditing(){ const u = $("#ed-use"); if (u) u.hidden = true; }
function editPieces(){
  if (!current) return;
  readForm();
  window.scrollTo(0, 0);   // the editor opens at the top of the page
  openEditor();
  edLoadFen(current.fen);
  const u = $("#ed-use");
  u.textContent = current.new ? "Use these pieces" : "Use for " + current.id;
  u.hidden = false;
  edMsg("Change the pieces, then tap " + u.textContent + ". Save under the board keeps them.");
}
function usePieces(){
  const fen = edFen(), pr = edProblem(fen);
  if (pr) { edMsg(pr, true); return; }
  loadFen(fen);
  if (G.err) { edMsg(G.err, true); return; }
  stopEditing();
  toBoard();
  const nf = G.chess.fen();
  const changed = nf.split(" ").slice(0, 4).join(" ") !== String(current.fen).split(" ").slice(0, 4).join(" ");
  if (changed) { current.fen = nf; if (!current.new) current.fenChanged = true; }
  draw();
  say(changed ? "New pieces on the board. Tap Save to keep them." : "The pieces are the same as before.");
  setTimeout(() => $("#adm").scrollIntoView({behavior: "smooth", block: "start"}), 400);
}
function solution(){
  if (!current) return;
  loadFen(current.fen);
  if (G.err) { say(G.err, true); return; }
  toBoard();
  watchSolution();   // as on the result screen: starts again from G.fen0, which is now this position
  window.scrollTo({top: 0, behavior: "smooth"});
}
function playIt(){
  if (!current) return;
  loadFen(current.fen);
  if (G.err) { say(G.err, true); return; }
  toBoard();
  window.scrollTo({top: 0, behavior: "smooth"});
}

const nice = d => d ? new Date(d + "T12:00:00").toLocaleDateString("en-GB", {weekday: "short", day: "numeric", month: "short", year: "numeric"}) : "";
const when = t => t ? new Date(t).toLocaleString("en-GB", {day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit"}) : "";

function draw(){
  const b = $("#adm"), p = current;
  if (!b || !p) return;
  const isNew = !!p.new;
  const used = !isNew && p.daily_date && p.daily_date <= today;   // already been a daily position: date fixed
  const myId = (() => { try { return JSON.parse(localStorage.getItem("pe-auth")).id; } catch (e) { return ""; } })();
  const by = !p.created_by ? "–" : p.created_by === myId ? "You" : "Another account (" + p.created_by.slice(0, 8) + "…)";
  b.innerHTML = `
    <h3>${isNew ? "New daily position" : esc(p.id) + " · " + esc(p.title || "")}</h3>
    <p class="adm-sub">${isNew ? "Fill in the details and save to give it a D code. The date can be picked later." : "Admin: change the details and save. Nothing you play here is saved."}</p>
    <form id="adm-form" novalidate>
      <div class="adm-grid">
        <label class="wide">Title <input name="title" maxlength="60" value="${esc(p.title)}" placeholder="Blank: made from the pieces"></label>
        <div class="adm-lab"><span id="adm-dlab">Date${used ? " (already used, can’t change)" : ""}</span>
          <span class="adm-date">
            <button type="button" class="adm-dbtn" id="adm-date" aria-labelledby="adm-dlab adm-date" aria-haspopup="dialog" aria-expanded="false" ${used ? "disabled" : ""}></button>
            <input type="hidden" name="daily_date" value="${esc(p.daily_date || "")}" ${used ? "disabled" : ""}>
            <span id="adm-cal" role="dialog" aria-label="Choose a date" hidden></span>
          </span></div>   <!-- not a <label>: a tap inside the calendar would press the date button -->
        <label><span>Difficulty <span class="req">(required)</span></span>
          <select name="difficulty" required>
            <option value="">Choose…</option>
            ${DIFFS.map(([v, t]) => `<option value="${v}"${p.difficulty === v ? " selected" : ""}>${t}</option>`).join("")}
          </select></label>
        <label>Start evaluation
          <span class="adm-ev"><input name="start_eval" type="number" step="0.01" inputmode="decimal" value="${p.start_eval == null ? "" : esc(p.start_eval)}" placeholder="e.g. 2.1">
          <button class="btn" type="button" id="adm-ev">From board</button></span></label>
        <label>Set up by <input name="set_by_name" maxlength="40" value="${esc(p.set_by_name)}" placeholder="First name"></label>
        <label class="wide">Source <input name="source" maxlength="100" value="${esc(p.source)}" placeholder="e.g. From a game Kasparov won (shown instead of Set up by)"></label>
        <label class="wide">Notes <textarea name="notes" maxlength="1000" placeholder="Only admins see these">${esc(p.notes)}</textarea></label>
      </div>
      <div class="adm-row">
        <button class="btn go" type="submit" id="adm-save">Save</button>
        <button class="btn" type="button" id="adm-edit"${used ? " disabled" : ""}>Edit position</button>
        <button class="btn" type="button" id="adm-play">Play</button>
        <button class="btn" type="button" id="adm-sol">Solution</button>
        <p class="adm-msg" id="adm-msg" aria-live="polite"></p>
      </div>
      ${used ? `<p class="adm-fix">Its date and pieces are fixed: it has already been the daily position.</p>` : ""}
    </form>
    <dl>
      ${isNew ? "" : `<dt>ID</dt><dd>${esc(p.id)}</dd>`}
      <dt>FEN</dt><dd>${esc(p.fen)}${p.fenChanged ? ` <span class="adm-new">(new pieces, not saved yet)</span>` : ""} <button class="btn" type="button" id="adm-copy" style="padding:3px 8px;font-size:.75rem">Copy</button></dd>
      ${isNew ? "" : `
      <dt>Material</dt><dd>${esc(p.material || "–")}</dd>
      <dt>Category</dt><dd>${esc(p.endgame_category || "–")}</dd>
      <dt>Date</dt><dd>${p.daily_date ? esc(nice(p.daily_date)) + (p.daily_date === today ? " (today)" : "") : "No date yet"}</dd>
      <dt>Based on</dt><dd>${esc(p.based_on || "–")}${p.based_on ? " (a player’s position)" : ""}</dd>
      <dt>Created by</dt><dd>${esc(by)}</dd>
      <dt>Created</dt><dd>${esc(when(p.created_at))}</dd>`}
    </dl>`;
  b.hidden = false;

  $("#adm-form").addEventListener("submit", e => { e.preventDefault(); save(); });
  dateText();
  $("#adm-edit").addEventListener("click", editPieces);
  $("#adm-play").addEventListener("click", playIt);
  $("#adm-sol").addEventListener("click", solution);
  $("#adm-date").addEventListener("click", e => { e.preventDefault(); $("#adm-cal").hidden ? openCal() : closeCal(); });
  $("#adm-ev").addEventListener("click", () => {
    const t = ($("#evn").textContent || "").replace("−", "-").trim();
    const n = parseFloat(t);
    if (/^[+-]?\d/.test(t) && !isNaN(n)) $("#adm-form").start_eval.value = n;
    else say("No evaluation on the board yet (or it’s a mate).", true);
  });
  $("#adm-copy").addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(p.fen); $("#adm-copy").textContent = "Copied"; }
    catch (e) { $("#adm-copy").textContent = "Couldn’t copy"; }
    setTimeout(() => { const c = $("#adm-copy"); if (c) c.textContent = "Copy"; }, 1500);
  });
}

/* ---------- the date: the page's own month calendar (from v3.21) ---------- */
const iso = (y, m, d) => y + "-" + String(m + 1).padStart(2, "0") + "-" + String(d).padStart(2, "0");
let calY = 0, calM = 0;   // the month showing (calM: 0 = January)
function dateText(){
  const b = $("#adm-date"), v = $("#adm-form").daily_date.value;
  b.textContent = v ? nice(v) + (v === today ? " (today)" : "") : "No date";
  b.classList.toggle("none", !v);
}
// The position on a day, if it isn't the one shown here
const other = d => { const o = dated.get(d); return o && (!current || o.id !== current.id) ? o : null; };
function drawCal(){
  const c = $("#adm-cal"); if (!c) return;
  const v = $("#adm-form").daily_date.value;
  const first = new Date(calY, calM, 1), days = new Date(calY, calM + 1, 0).getDate();
  const lead = (first.getDay() + 6) % 7;   // weeks start on Monday
  const title = first.toLocaleDateString("en-GB", {month: "long", year: "numeric"});
  let cells = ["M", "T", "W", "T", "F", "S", "S"].map(w => `<span class="cal-w" aria-hidden="true">${w}</span>`).join("");
  for (let i = 0; i < lead; i++) cells += "<span></span>";
  let taken = 0;
  for (let d = 1; d <= days; d++) {
    const k = iso(calY, calM, d), o = other(k), past = k < today;
    if (o && !past) taken++;
    const cls = ["cal-d", past ? "past" : "", k === today ? "today" : "", o ? "taken" : "", k === v ? "sel" : ""].filter(Boolean).join(" ");
    const lab = nice(k) + (o ? ": " + (o.title || o.id) + " (" + o.id + ")" : "") + (past ? ", before today" : "");
    cells += `<button type="button" class="${cls}" data-d="${k}" aria-label="${esc(lab)}" title="${esc(o ? (o.title || o.id) + " · " + o.id : "")}"${past ? " disabled" : ""}${k === v ? ' aria-pressed="true"' : ""}>${d}</button>`;
  }
  const free = Array.from({length: days}, (_, i) => iso(calY, calM, i + 1)).filter(k => k >= today && !other(k)).length;
  c.innerHTML = `<div class="cal-h"><button type="button" data-step="-1" aria-label="Previous month">‹</button><span>${esc(title)}</span><button type="button" data-step="1" aria-label="Next month">›</button></div>
    <div class="cal-g">${cells}</div>
    <p class="cal-k"><i></i>Has a daily position · ${taken} taken, ${free} free this month</p>
    <p class="cal-m" id="adm-calm" aria-live="polite"></p>
    <div class="cal-f"><button type="button" data-clear>No date</button><button type="button" data-close>Close</button></div>`;
}
function openCal(){
  const v = $("#adm-form").daily_date.value || today;
  calY = +v.slice(0, 4); calM = +v.slice(5, 7) - 1;
  drawCal();
  const c = $("#adm-cal");
  c.hidden = false; $("#adm-date").setAttribute("aria-expanded", "true");
  const s = c.querySelector(".cal-d.sel") || c.querySelector(".cal-d.today") || c.querySelector(".cal-d:not([disabled])");
  if (s) s.focus({preventScroll: true});
  c.scrollIntoView({block: "nearest", behavior: "smooth"});
}
function closeCal(){
  const c = $("#adm-cal"); if (!c || c.hidden) return;
  c.hidden = true; $("#adm-date").setAttribute("aria-expanded", "false"); $("#adm-date").focus({preventScroll: true});
}
function pickDate(v){ $("#adm-form").daily_date.value = v; dateText(); closeCal(); }
// One set of listeners for the calendar, whichever position is showing
document.addEventListener("click", e => {
  const c = $("#adm-cal"); if (!c || c.hidden) return;
  if (!e.target.closest(".adm-date")) { closeCal(); return; }
  if (!c.contains(e.target)) return;
  e.preventDefault();
  const step = e.target.closest("[data-step]"), day = e.target.closest(".cal-d");
  if (step) { calM += +step.dataset.step; if (calM < 0) { calM = 11; calY--; } if (calM > 11) { calM = 0; calY++; } drawCal(); return; }
  if (e.target.closest("[data-clear]")) { pickDate(""); return; }
  if (e.target.closest("[data-close]")) { closeCal(); return; }
  if (day && !day.disabled) {
    const o = other(day.dataset.d);
    if (o) { $("#adm-calm").textContent = nice(day.dataset.d) + " already has " + (o.title || o.id) + " (" + o.id + "). Choose a free day."; return; }
    pickDate(day.dataset.d);
  }
});
document.addEventListener("keydown", e => {
  const c = $("#adm-cal");
  if (e.key === "Escape" && c && !c.hidden) { e.preventDefault(); e.stopPropagation(); closeCal(); }
}, true);

function say(t, bad){ const m = $("#adm-msg"); if (m) { m.textContent = t; m.classList.toggle("bad", !!bad); } }

/* ---------- save ---------- */
let saving = false;
async function save(){
  if (saving || !current) return;
  const f = $("#adm-form"), isNew = !!current.new;
  if (!f.difficulty.value) { say("Choose a difficulty.", true); f.difficulty.focus(); return; }
  const ev = f.start_eval.value.trim();
  if (ev !== "" && isNaN(+ev)) { say("Start evaluation should be a number, e.g. 2.1", true); f.start_eval.focus(); return; }
  const date = f.daily_date.disabled ? (current.daily_date || null) : (f.daily_date.value || null);
  const body = {
    p_id: isNew ? null : current.id,
    p_fen: isNew || current.fenChanged ? current.fen : null,   // new pieces from Edit position (v3.22)
    p_title: f.title.value, p_daily_date: date, p_difficulty: f.difficulty.value,
    p_start_eval: ev === "" ? null : +ev,
    p_source: f.source.value, p_notes: f.notes.value, p_set_by_name: f.set_by_name.value
  };
  saving = true; $("#adm-save").disabled = true; say("Saving…");
  try {
    const r = await rest("rpc/admin_save_position", {method: "POST", body});
    const row = Array.isArray(r) ? r[0] : r;
    current = Object.assign({}, row);
    draw();
    say(isNew ? "Saved as " + row.id + "." : "Saved.");
    onSaved(row.id);
  } catch (e) {
    say(e.details || e.message || "Couldn’t save. Check you’re online and try again.", true);
  } finally {
    saving = false; const s = $("#adm-save"); if (s) s.disabled = false;
  }
}
