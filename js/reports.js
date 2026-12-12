/* =====================================================================
   playendgames+ — js/reports.js (from v4.30): My games (reports.html)
   =====================================================================
   - Reads the signed-in player's results (row-level security only returns their own) with
     each try's saved game (results.games, from v4.16: {try, played_at, result, termination,
     pgn}). Games from before then weren't saved, so they don't show.
   - The list: Today / Week (Monday to Sunday) / Month / All, with ‹ › to step back and
     forward (not past today). Times are this device's. Won, drawn and lost counts; a
     resignation is a loss and shows +0 (the game gives no +rating for resigning).
   - A game: its board at the start; step through it with the buttons, the arrow keys or the
     moves; ▶ plays it through (a move every 0.9 s). The verdict after each move comes from the
     saved game ([%eval], White's view). "Play again from the start" opens the position in the
     game by its code (./?p=D1234567), or by its FEN if it has none.
   - From v4.35 the heading is a drop-down: My games (the list) or My level (played, won and % won
     for each level in the same period). The choice is remembered on this device ("pe-report").
   - #g=<key> in the address is the game being looked at, so the phone's Back returns to the list.
   This page doesn't load the game's code (js/main.js), only the pieces (js/pieces.js) and
   chess.js, so its sign-in handling is a small copy of js/account.js's session() and rest().
   ===================================================================== */
import { PIMG } from "./pieces.js?v=4.35";

const $ = s => document.querySelector(s);
const SB_URL = "https://xsxnqamuvterdsabmdyt.supabase.co";
const SB_KEY = "sb_publishable_IbyPv6zW33ChyhF0IDfjng_e4s4lD81";   // public key; see js/account.js
const STORE = "pe-auth";
const PLAY_MS = 900;   // a move every 0.9 s when playing through
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const LEVELS = {beginner: "Beginner", intermediate: "Intermediate", master: "Master", grandmaster: "Grandmaster"};

/* ---------- sign-in (as js/account.js) ---------- */
function load(){
  try { const s = JSON.parse(localStorage.getItem(STORE) || "null"); if (s && s.access_token && s.refresh_token) return s; } catch (e) {}
  return null;
}
function expiry(s){
  let exp = +s.expires_at || 0;
  try {
    const part = s.access_token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const t = +JSON.parse(atob(part + "===".slice((part.length + 3) % 4))).exp;
    if (t && (!exp || t < exp)) exp = t;
  } catch (e) {}
  return exp;
}
async function session(force){
  const s = load();
  if (!s) return null;
  if (!force && Date.now() < (expiry(s) - 60) * 1000) return s;
  try {
    const r = await fetch(SB_URL + "/auth/v1/token?grant_type=refresh_token", {method: "POST",
      headers: {apikey: SB_KEY, "Content-Type": "application/json"}, body: JSON.stringify({refresh_token: s.refresh_token})});
    if (r.status >= 400 && r.status < 500) return null;   // the sign-in is no longer valid: sign in again on the main page
    if (!r.ok) return s;
    const d = await r.json();
    const n = {access_token: d.access_token, refresh_token: d.refresh_token,
               expires_at: d.expires_at || Math.floor(Date.now() / 1000) + (d.expires_in || 3600),
               email: (d.user && d.user.email) || s.email, id: (d.user && d.user.id) || s.id};
    try { localStorage.setItem(STORE, JSON.stringify(n)); } catch (e) {}
    return n;
  } catch (e) { return s; }   // offline: try with what we have
}
async function rest(path){
  let s = await session();
  if (!s) { const e = new Error("Not signed in"); e.status = 401; throw e; }
  const ask = t => fetch(SB_URL + "/rest/v1/" + path, {headers: {apikey: SB_KEY, Authorization: "Bearer " + t}});
  let r = await ask(s.access_token);
  if (r.status === 401) { const n = await session(true); if (!n) { const e = new Error("Not signed in"); e.status = 401; throw e; } r = await ask(n.access_token); }
  if (!r.ok) { const e = new Error("Error " + r.status); e.status = r.status; throw e; }
  return r.json();
}

/* ---------- reading a saved game ---------- */
// A PGN header's value, e.g. tag(pgn, "PlusRating")
const tag = (pgn, name) => { const m = new RegExp('\\[' + name + ' "([^"]*)"\\]').exec(pgn || ""); return m ? m[1] : ""; };
// The main line: [{san, eval}] (taken-back moves are side lines in brackets, and are skipped)
export function mainLine(pgn){
  const text = String(pgn || "").replace(/^\s*\[[^\]]*\]\s*$/gm, "");
  const out = [];
  let depth = 0;
  const re = /\{([^}]*)\}|(\()|(\))|([^\s(){}]+)/g;
  let m;
  while ((m = re.exec(text))) {
    if (m[1] !== undefined) {   // a comment: the verdict for the move just before it
      const ev = /\[%eval ([^\]]+)\]/.exec(m[1]);
      if (depth === 0 && ev && out.length) out[out.length - 1].eval = ev[1].trim();
    } else if (m[2]) depth++;
    else if (m[3]) depth = Math.max(0, depth - 1);
    else if (depth === 0) {
      const t = m[4];
      if (/^\d+\.+$/.test(t) || /^(1-0|0-1|1\/2-1\/2|\*)$/.test(t) || /^\$\d+$/.test(t)) continue;
      out.push({san: t.replace(/^\d+\.+/, ""), eval: ""});
    }
  }
  return out;
}
// "Mate in 14", "+8.9", "−1.2" from [%eval] (White's view; you always play White)
function evalWords(v){
  if (!v) return "";
  if (v[0] === "#") {
    const n = parseInt(v.slice(1), 10);
    if (!n) return "Checkmate";
    return n > 0 ? "Mate in " + n : "Mated in " + -n;
  }
  const x = parseFloat(v);
  if (isNaN(x)) return "";
  return (x > 0 ? "+" : x < 0 ? "−" : "") + Math.abs(x).toFixed(1);
}
// Win, draw or loss, and how it ended, for a saved game
function outcome(g){
  const res = g.result || tag(g.pgn, "Result"), term = (g.termination || tag(g.pgn, "Termination") || "").trim();
  const kind = res === "1-0" ? "win" : res === "0-1" ? "loss" : "draw";
  const how = {
    "Checkmate": kind === "loss" ? "Checkmated" : "Checkmate",
    "Resigned": "Resigned",
    "Insufficient material": "No mating material",
    "Stalemate": "Stalemate",
    "Threefold repetition": "Repetition",
    "Fifty-move rule": "50-move rule",
    "50-move rule": "50-move rule",
    "Time forfeit": "Out of time",
    "Time": "Out of time"
  }[term] || term || (kind === "win" ? "Won" : kind === "loss" ? "Lost" : "Draw");
  return {kind, how};
}

/* ---------- dates ---------- */
const dayStart = d => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const shortDay = d => DAYS[d.getDay()] + " " + d.getDate() + " " + MONTHS[d.getMonth()] + " " + d.getFullYear();
const hhmm = d => String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
// The period [from, to) for a span ("day", "week", "month", "all") stepped `back` times back from today
function period(span, back){
  const t = dayStart(new Date());
  if (span === "day") { const f = new Date(t); f.setDate(f.getDate() - back); const to = new Date(f); to.setDate(to.getDate() + 1); return {f, to, label: shortDay(f)}; }
  if (span === "week") {
    const f = new Date(t); f.setDate(f.getDate() - ((f.getDay() + 6) % 7) - 7 * back);   // Monday
    const to = new Date(f); to.setDate(to.getDate() + 7);
    const last = new Date(to); last.setDate(last.getDate() - 1);
    const label = (f.getMonth() === last.getMonth() ? f.getDate() : f.getDate() + " " + MONTHS[f.getMonth()]) + "–" + last.getDate() + " " + MONTHS[last.getMonth()] + " " + last.getFullYear();
    return {f, to, label};
  }
  if (span === "month") {
    const f = new Date(t.getFullYear(), t.getMonth() - back, 1), to = new Date(f.getFullYear(), f.getMonth() + 1, 1);
    return {f, to, label: MONTHS_LONG[f.getMonth()] + " " + f.getFullYear()};
  }
  return {f: null, to: null, label: ""};
}

/* ---------- the games ---------- */
let games = [];   // newest first: {key, at, id, fen, title, level, plus, kind, how, pgn}
const view = {span: "day", back: 0, rep: "games"};
try { if (localStorage.getItem("pe-report") === "level") view.rep = "level"; } catch (e) {}
// A daily position the player can no longer read (e.g. a past one on a Free account) is named
// as the database names it: "Daily endgame Fri 11 Dec 2026"
function title(r, g){
  if (r.positions && r.positions.title) return r.positions.title;
  if (/^D/.test(r.position_id) && r.day) return "Daily endgame " + shortDay(new Date(r.day + "T12:00:00"));
  return "Endgame";
}
async function fetchGames(){
  let rows;
  try { rows = await rest("results?select=day,position_id,strength,games,positions(title,difficulty,fen)&order=updated_at.desc"); }
  catch (e) {
    if (e.status !== 400) throw e;
    rows = await rest("results?select=day,position_id,strength,games&order=updated_at.desc");   // without the positions link
  }
  const out = [];
  (rows || []).forEach(r => (Array.isArray(r.games) ? r.games : []).forEach(g => {
    if (!g || !g.pgn || !g.played_at) return;
    const at = new Date(g.played_at);
    if (isNaN(at)) return;
    const {kind, how} = outcome(g);
    const plus = kind === "loss" ? 0 : Math.round(parseFloat(tag(g.pgn, "PlusRating")));
    const lv = (tag(g.pgn, "Difficulty") || (r.positions && r.positions.difficulty) || "").toLowerCase();
    out.push({key: [r.position_id, r.day, r.strength, g.try].join("."), at, id: r.position_id,
              fen: tag(g.pgn, "FEN") || (r.positions && r.positions.fen) || "", title: title(r, g),
              level: LEVELS[lv] ? lv : "", plus: isNaN(plus) ? null : plus, kind, how, pgn: g.pgn});
  }));
  return out.sort((a, b) => b.at - a.at);
}

const esc = t => String(t).replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"})[c]);
const ICON = {
  win: '<svg aria-hidden="true"><use href="#i-win"/></svg>',
  draw: '<span class="half" aria-hidden="true">½</span>',
  loss: '<svg aria-hidden="true"><use href="#i-loss"/></svg>'
};
const WORD = {win: "Won", draw: "Drawn", loss: "Lost"};
const lvlPill = lv => lv ? `<span class="lvl lvl-${lv}">${LEVELS[lv]}</span>` : "";
const plusText = p => p === null ? "–" : "+" + p;

function drawList(){
  const p = period(view.span, view.back);
  const shown = p.f ? games.filter(g => g.at >= p.f && g.at < p.to) : games;
  $("#dstep").hidden = view.span === "all";
  $("#d-label").textContent = p.label;
  $("#d-next").disabled = view.back === 0;
  const oldest = games.length ? games[games.length - 1].at : new Date();
  $("#d-prev").disabled = !p.f || p.f <= dayStart(oldest);
  document.querySelectorAll(".seg button").forEach(b => b.setAttribute("aria-pressed", b.dataset.span === view.span ? "true" : "false"));
  const ends = new Set(shown.map(g => g.id));
  $("#rp-sub").textContent = shown.length === 1 ? "1 game · 1 endgame" : shown.length + " games · " + ends.size + (ends.size === 1 ? " endgame" : " endgames");
  $("#rp-rep").value = view.rep;
  fitPicker();
  $("#games-r").hidden = view.rep !== "games";
  $("#level-r").hidden = view.rep !== "level";
  if (view.rep === "level") drawLevels(shown);
  ["win", "draw", "loss"].forEach(k => { $("#n-" + k).textContent = shown.filter(g => g.kind === k).length; });
  $("#rp-list").innerHTML = shown.length ? shown.map(g =>
    `<button type="button" class="row" data-key="${esc(g.key)}" aria-label="${esc(g.title + ", " + WORD[g.kind] + ", " + g.how + ", " + hhmm(g.at) + ", +rating " + (g.plus === null ? "none" : g.plus))}">`
    + `<span class="ic ${g.kind}">${ICON[g.kind]}</span>`
    + `<span class="mid"><span class="nm" style="display:block">${esc(g.title)}</span>`
    + `<span class="meta">${lvlPill(g.level)}${view.span === "day" ? "" : esc(DAYS[g.at.getDay()] + " " + g.at.getDate() + " " + MONTHS[g.at.getMonth()]) + " · "}${hhmm(g.at)} · ${esc(g.how)}</span></span>`
    + `<span class="pr">${plusText(g.plus)}</span></button>`).join("")
    : `<p class="empty">${games.length ? "No games in this period." : "No games yet. Games are listed from 10 December 2026."}</p>`;
}

// The drop-down is as wide as the report's name (plus room for the arrow), not its longest option
function fitPicker(){
  const sel = $("#rp-rep"), m = document.createElement("span");
  m.textContent = sel.options[sel.selectedIndex].text;
  m.style.cssText = "position:absolute;visibility:hidden;white-space:nowrap;font:" + getComputedStyle(sel).font + ";letter-spacing:" + getComputedStyle(sel).letterSpacing;
  document.body.appendChild(m);
  sel.style.width = Math.ceil(m.getBoundingClientRect().width) + 34 + "px";
  m.remove();
}

/* ---------- My level (v4.35) ---------- */
// One row per level (always all four), then "Not rated" if any game has no level, then Total
const pct = (won, n) => n ? Math.round(won / n * 100) + "%" : "–";
function drawLevels(shown){
  const row = (label, list) => {
    const n = list.length, won = list.filter(g => g.kind === "win").length;
    return `<tr><td>${label}</td><td${n ? "" : ' class="none"'}>${n}</td><td${n ? "" : ' class="none"'}>${won}</td><td class="${n ? "pc" : "none"}">${pct(won, n)}</td></tr>`;
  };
  const rows = Object.keys(LEVELS).map(lv => row(lvlPill(lv), shown.filter(g => g.level === lv)));
  const unrated = shown.filter(g => !g.level);
  if (unrated.length) rows.push(row("Not rated", unrated));
  $("#lt-body").innerHTML = rows.join("");
  $("#lt-foot").innerHTML = row("Total", shown);
}

/* ---------- one game ---------- */
const cur = {g: null, fens: [], line: [], ply: 0, timer: null};
function drawBoard(fen, from, to){
  const files = "abcdefgh";
  const rows = fen.split(" ")[0].split("/");
  let html = "";
  rows.forEach((r, ri) => {
    let f = 0;
    for (const ch of r) {
      if (/\d/.test(ch)) { for (let k = 0; k < +ch; k++) html += cell(ri, f++, null); }
      else html += cell(ri, f++, ch);
    }
  });
  function cell(ri, f, ch){
    const sq = files[f] + (8 - ri), dark = (ri + f) % 2 === 1;
    const key = ch ? (ch === ch.toUpperCase() ? "w" : "b") + ch.toLowerCase() : null;
    const co = (f === 0 ? `<span class="c" style="left:3px;top:2px;color:var(--${dark ? "light" : "dark"})">${8 - ri}</span>` : "")
             + (ri === 7 ? `<span class="c" style="right:3px;bottom:1px;color:var(--${dark ? "light" : "dark"})">${files[f]}</span>` : "");
    return `<i class="${dark ? "d" : ""}${sq === from || sq === to ? " hl" : ""}">${key ? `<img src="${PIMG[key]}" alt="">` : ""}${co}</i>`;
  }
  $("#g-board").innerHTML = html;
}
function show(ply){
  cur.ply = Math.max(0, Math.min(cur.line.length, ply));
  const mv = cur.ply ? cur.line[cur.ply - 1] : null;
  drawBoard(cur.fens[cur.ply], mv && mv.from, mv && mv.to);
  const whole = Math.ceil(cur.line.length / 2), at = Math.ceil(cur.ply / 2);
  $("#g-cnt").innerHTML = cur.ply === 0 ? "Start <small>· " + whole + (whole === 1 ? " move" : " moves") + "</small>"
    : "Move " + at + " <small>of " + whole + "</small>";
  $("#g-ev").textContent = mv ? evalWords(mv.eval) : "";
  $("#g-board").setAttribute("aria-label", cur.ply === 0 ? "Starting position" : "After " + at + (cur.ply % 2 ? ". " : "... ") + mv.san);
  document.querySelectorAll("#g-moves button").forEach(b => {
    const on = +b.dataset.ply === cur.ply;
    b.setAttribute("aria-current", on ? "true" : "false");
    if (on) b.scrollIntoView({block: "nearest", inline: "center"});
  });
  $("#s-start").disabled = $("#s-back").disabled = cur.ply === 0;
  $("#s-fwd").disabled = $("#s-end").disabled = cur.ply === cur.line.length;
  if (cur.ply === cur.line.length) stop();
}
function stop(){
  clearInterval(cur.timer); cur.timer = null;
  $("#s-play-i").setAttribute("d", "M8 5.5v13l10.5-6.5z");
  $("#s-play").setAttribute("aria-label", "Play through");
}
function play(){
  if (cur.timer) { stop(); return; }
  if (cur.ply === cur.line.length) show(0);
  $("#s-play-i").setAttribute("d", "M7 5h3.5v14H7zM13.5 5H17v14h-3.5z");
  $("#s-play").setAttribute("aria-label", "Pause");
  cur.timer = setInterval(() => show(cur.ply + 1), PLAY_MS);
}
function openGame(key){
  const g = games.find(x => x.key === key);
  if (!g) { closeGame(); return; }
  stop();
  const c = new Chess();
  const start = g.fen || tag(g.pgn, "FEN");
  if (!start || !c.load(start)) { closeGame(); return; }
  cur.g = g; cur.fens = [c.fen()]; cur.line = [];
  for (const m of mainLine(g.pgn)) {
    const mv = c.move(m.san, {sloppy: true});
    if (!mv) break;
    cur.line.push({san: mv.san, from: mv.from, to: mv.to, eval: m.eval});
    cur.fens.push(c.fen());
  }
  $("#g-t").textContent = g.title;
  $("#g-info").innerHTML = lvlPill(g.level)
    + `<span class="res ${g.kind}"><span class="ic ${g.kind}" style="width:auto;height:auto;background:none">${g.kind === "draw" ? '<span class="half" aria-hidden="true">½</span>' : ICON[g.kind]}</span>${WORD[g.kind]} · ${esc(g.how.toLowerCase())}</span>`
    + `<span>${plusText(g.plus)} · ${esc(shortDay(g.at))} ${hhmm(g.at)}</span>`;
  let mv = "";
  cur.line.forEach((m, i) => {
    if (i % 2 === 0) mv += `<b>${i / 2 + 1}.</b>`;
    mv += `<button type="button" data-ply="${i + 1}">${esc(m.san)}</button>`;
  });
  $("#g-moves").innerHTML = mv || `<span style="color:var(--muted)">No moves</span>`;
  $("#g-again").href = /^[DU]\d{7}$/.test(g.id) ? "./?p=" + g.id : "./?fen=" + start.split(" ").slice(0, 2).join("_");
  $("#list-v").hidden = true; $("#game-v").hidden = false;
  window.scrollTo(0, 0);
  show(0);
}
function closeGame(){
  stop();
  $("#game-v").hidden = true; $("#list-v").hidden = false;
}
function route(){
  const m = /^#g=(.+)$/.exec(location.hash);
  if (m) openGame(decodeURIComponent(m[1])); else closeGame();
}

/* ---------- set-up ---------- */
document.querySelectorAll(".seg button").forEach(b => b.addEventListener("click", () => { view.span = b.dataset.span; view.back = 0; drawList(); }));
$("#rp-rep").addEventListener("change", e => {
  view.rep = e.target.value === "level" ? "level" : "games";
  try { localStorage.setItem("pe-report", view.rep); } catch (e2) {}
  drawList();
});
$("#d-prev").addEventListener("click", () => { view.back++; drawList(); });
$("#d-next").addEventListener("click", () => { view.back = Math.max(0, view.back - 1); drawList(); });
$("#rp-list").addEventListener("click", e => {
  const b = e.target.closest(".row"); if (!b) return;
  location.hash = "g=" + encodeURIComponent(b.dataset.key);
});
$("#g-back").addEventListener("click", () => { if (/^#g=/.test(location.hash)) history.back(); else closeGame(); });
$("#g-moves").addEventListener("click", e => { const b = e.target.closest("button[data-ply]"); if (b) { stop(); show(+b.dataset.ply); } });
$("#s-start").addEventListener("click", () => { stop(); show(0); });
$("#s-back").addEventListener("click", () => { stop(); show(cur.ply - 1); });
$("#s-fwd").addEventListener("click", () => { stop(); show(cur.ply + 1); });
$("#s-end").addEventListener("click", () => { stop(); show(cur.line.length); });
$("#s-play").addEventListener("click", play);
document.addEventListener("keydown", e => {
  if ($("#game-v").hidden || e.altKey || e.ctrlKey || e.metaKey) return;
  if (e.key === "ArrowLeft") { stop(); show(cur.ply - 1); e.preventDefault(); }
  else if (e.key === "ArrowRight") { stop(); show(cur.ply + 1); e.preventDefault(); }
});
window.addEventListener("hashchange", route);

(async function start(){
  if (!load()) { $("#rp-out").hidden = false; return; }
  $("#rp-in").hidden = false;
  $("#rp-list").innerHTML = `<p class="empty">Loading your games…</p>`;
  try {
    games = await fetchGames();
  } catch (e) {
    if (e.status === 401) { $("#rp-in").hidden = true; $("#rp-out").hidden = false; return; }
    $("#rp-list").innerHTML = `<p class="empty">Couldn’t load your games. Check you’re online and try again.</p>`;
    return;
  }
  drawList();
  route();
  if (document.fonts) document.fonts.ready.then(fitPicker);   // again once Inter has loaded
})();
