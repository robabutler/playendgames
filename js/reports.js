/* =====================================================================
   playendgames+ — js/reports.js (from v4.30): My games (reports.html until v6.8; from v6.9 #reports in index.html)
   =====================================================================
   - Reads the signed-in player's results (row-level security only returns their own) with
     each try's saved game (results.games, from v4.16: {try, played_at, result, termination,
     pgn}). Games from before then weren't saved, so they don't show.
   - The list: Today / Week (Monday to Sunday) / Month / All, with ‹ › to step back and
     forward (not past today). Times are this device's. Won, drawn and lost counts; a
     resignation is a loss and shows +0 (the game gives no +score for resigning).
   - A game: its board at the start; step through it with the buttons, the arrow keys or the
     moves; ▶ plays it through (a move every 0.9 s). The verdict after each move comes from the
     saved game ([%eval], White's view). "Play again from the start" opens the position in the
     game by its code (./?p=D1234567), or by its FEN if it has none.
   - From v4.35 the heading is a drop-down: My games (the list) or My level (played, won and % won
     for each level in the same period).
   - v10.3: opened from the start screen it's on Endgames, with no filters (startFresh()). While it's in use the report,
     period and filters stay, through games, reviews and a reload ("pe-rp", this tab only).
   - v10.3: Endgames and My games can show one group, Daily, Training, Shared or Mine (groupOf()), and favourites only;
     Endgames is a list or tiles (the choice is remembered on this device, "pe-ended-v").
   - From v5.3 each game in the list ends with an ⓘ mark; a game opens with a card flip on a phone (as
     the game's screens turn); under "Play again" it lists every game at that position, newest first;
     and the heart top right adds the position to your favourites (My endgames).
   - #g=<key> in the address is the game being looked at, so the phone's Back returns to the list.
   - From v6.9 My games is a screen on the main page (#reports in index.html), not a page of its
     own: js/rpnav.js opens and closes it, and loads this file the first time. Each step in it is a
     history entry carrying {rp: n} (n steps deep), so Home can go straight back to the start screen.
   ===================================================================== */
import { returnFocus } from "./focus.js";
import { load, rest } from "./session.js";   // v10.1 (a new file, so there is no older version of it)
import { PIMG } from "./pieces.js";
import { slide } from "./slide.js";   // v8.4
import { positionLink } from "./shared.js";   // v10.3 (older than v8.7)
import { kindOf, kindSvg as kindIcon } from "./kinds.js";
import { SHOW_GAMES, GO, chevron, rowHtml as endRow, rowSays, infoHtml } from "./endgame.js";   // v9.7 (a new file, so there is no older version of it)
import { insightSums, insightsHtml, barNote, tapBar, WEEKS } from "./insights.js";   // v10.6 (a new file)

import { progressRing } from "./level.js";   // v10.4 (older than v8.7)
import { favourites, archive, isFavourite, refreshFavourites, setFavourite, stageOf } from "./favourites.js";   // v9.8 (all three are older than v8.7)

/* v8.7: this file is fetched when a report first opens, so it can be newer than the page (a version went live
   while the page was open). A part the page doesn't have is stood in for by an empty element that isn't on
   the page: setting it does nothing, and the rest carries on. Don't import anything new here for the same
   reason: the page's other files may be the older version's. */
const $ = s => document.querySelector(s) || document.createElement("div");
const PLAY_MS = 900;   // a move every 0.9 s when playing through
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const LEVELS = {beginner: "Beginner", intermediate: "Intermediate", master: "Master", grandmaster: "Grandmaster"};

/* ---------- reading a saved game ---------- */
// A PGN header's value, e.g. tag(pgn, "PlusRating")
const tag = (pgn, name) => { const m = new RegExp('\\[' + name + ' "([^"]*)"\\]').exec(pgn || ""); return m ? m[1] : ""; };
// The main line: [{san, eval, rate}] (taken-back moves are side lines in brackets, and are skipped).
// rate (v5.11): your move's rating from its [%rate] (best, exc, good, inacc, mist, blun), "" if none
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
      const rt = /\[%rate (best|exc|good|inacc|mist|blun)\]/.exec(m[1]);
      if (depth === 0 && rt && out.length) out[out.length - 1].rate = rt[1];
    } else if (m[2]) depth++;
    else if (m[3]) depth = Math.max(0, depth - 1);
    else if (depth === 0) {
      const t = m[4];
      if (/^\d+\.+$/.test(t) || /^(1-0|0-1|1\/2-1\/2|\*)$/.test(t) || /^\$\d+$/.test(t)) continue;
      out.push({san: t.replace(/^\d+\.+/, ""), eval: "", rate: ""});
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
  // v10.8: a draw that was the aim (js/hold.js), not one left part-way: "Held", under Won
  if (kind === "draw" && tag(g.pgn, "Goal") === "Hold" && term !== "Restarted")
    return {kind: "win", held: true, how: term === "Draw held" ? (tag(g.pgn, "Moves") || 15) + " moves" : how};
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
// v9.7: your record at each position, all time, by its code: {best: best +score, fast: quickest win in seconds, wins}
let recs = new Map();
let games = [];   // newest first: {key, at, id, fen, title, level, plus, kind, how, pgn}
const KEEP = "pe-rp", REPS = ["ended", "games", "level", "daily", "insights"];
const hasRep = r => REPS.includes(r) && !!document.querySelector(`#rp-rep option[value="${r}"]`);   // v8.7: only one this page has
const START = () => ({span: "day", back: 0, rep: hasRep("ended") ? "ended" : "games", level: "", cat: "", grp: "", fav: false, weeks: 8});
const view = START();
try { const k = JSON.parse(sessionStorage.getItem(KEEP) || "null");   // a reload while My progress was in use
  if (k) { Object.assign(view, {span: ["day", "week", "month", "all"].includes(k.span) ? k.span : "day", back: Math.max(0, k.back | 0), level: String(k.level || ""), cat: String(k.cat || ""),
    grp: ["daily", "training", "shared", "mine"].includes(k.grp) ? k.grp : "", fav: k.fav === true, weeks: WEEKS.includes(k.weeks) ? k.weeks : 8}); if (hasRep(k.rep)) view.rep = k.rep; } } catch (e) {}
try { ["pe-report", "pe-ended-f"].forEach(k => localStorage.removeItem(k)); } catch (e) {}   // kept on the device until v10.2
const keepView = () => { try { sessionStorage.setItem(KEEP, JSON.stringify(view)); } catch (e) {} };
// v10.3: opened from the start screen (js/rpnav.js)
export function startFresh(){
  Object.assign(view, START()); keepView(); closeRows(); showRpFilt(false); hideUndo();
  document.dispatchEvent(new Event("pe-rp-fresh"));   // Daily endgames' own (js/history.js)
  drawList();
}
// Every endgame is in one group, by its code: a daily, a training position, one you set up, or another player's
const groupOf = g => /^D\d/.test(g.id) ? "daily" : /^T\d/.test(g.id) ? "training" : g.mine ? "mine" : "shared";
// A daily position the player can no longer read (e.g. a past one on a Free account) is named
// as the database names it: "Fri 11 Dec 2026" (from v5.12; "Daily endgame Fri 11 Dec 2026" before)
function title(r, g){
  if (r.positions && r.positions.title) return r.positions.title;
  if (/^D/.test(r.position_id) && r.day) return shortDay(new Date(r.day + "T12:00:00"));   // v5.12: just the date, as the database names it
  return "Endgame";
}
async function fetchGames(){
  let rows;
  const prog = rest("rpc/my_progress", {method: "POST", body: {}}).catch(() => null);   // v10.4: which are mastered; without it the icons stop at the trophy
  const ask = cols => rest("results?select=day,position_id,strength,games,wins,best_score,fastest_win_secs,positions(" + cols + ")&order=updated_at.desc");
  try {   // v8.6: the category, for the Endgames report; v10.3: whether you set it up
    try { rows = await ask("title,difficulty,fen,endgame_category,is_mine"); }
    catch (e) { if (e.status !== 400) throw e; rows = await ask("title,difficulty,fen,endgame_category"); }
  }
  catch (e) {
    if (e.status !== 400) throw e;
    try { rows = await rest("results?select=day,position_id,strength,games,positions(title,difficulty,fen)&order=updated_at.desc"); }
    catch (e1) { if (e1.status !== 400) throw e1; rows = await rest("results?select=day,position_id,strength,games&order=updated_at.desc"); }   // without the positions link
  }
  const p = await prog; if (Array.isArray(p)) mastered = new Set(p.filter(x => stageOf(x) === 4).map(x => x.position_id));
  recs = new Map();
  (rows || []).forEach(r => {
    const x = recs.get(r.position_id) || {best: 0, fast: null, wins: 0};
    x.best = Math.max(x.best, +r.best_score || 0); x.wins += +r.wins || 0;
    if (r.fastest_win_secs != null) x.fast = x.fast === null ? r.fastest_win_secs : Math.min(x.fast, r.fastest_win_secs);
    recs.set(r.position_id, x);
  });
  const out = [];
  (rows || []).forEach(r => (Array.isArray(r.games) ? r.games : []).forEach(g => {
    if (!g || !g.pgn || !g.played_at) return;
    const at = new Date(g.played_at);
    if (isNaN(at)) return;
    const {kind, how, held} = outcome(g);
    const plus = kind === "loss" && how === "Resigned" ? 0 :   // v9.8: a loss has its real +score; only a resignation is 0
      Math.round(parseFloat(tag(g.pgn, "PlusRating")));
    const lv = (tag(g.pgn, "Difficulty") || (r.positions && r.positions.difficulty) || "").toLowerCase();
    out.push({key: [r.position_id, r.day, r.strength, g.try].join("."), at, id: r.position_id,
              fen: tag(g.pgn, "FEN") || (r.positions && r.positions.fen) || "", title: title(r, g),
              level: LEVELS[lv] ? lv : "", plus: isNaN(plus) ? null : plus, kind, how, held: !!held, hold: tag(g.pgn, "Goal") === "Hold", pgn: g.pgn, cat: (r.positions && r.positions.endgame_category) || "",
              mine: r.positions ? r.positions.is_mine !== false : !/^U\d/.test(r.position_id)});   // no code: a position you set up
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
// v10.8: a held draw has the trophy on the draw's yellow
ICON.held = ICON.win; WORD.held = "Held";
const look = g => g.held ? "held" : g.kind;
const lvlPill = lv => lv ? `<span class="lvl lvl-${lv}">${LEVELS[lv]}</span>` : "";
const plusText = p => p === null ? "–" : "+" + p;

// v8.7: the three reports share these: the round blue + and − (My course's), and a result icon
const PLUS_C = '<span class="crs-pl" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg></span>';
/* v10.4: an endgame's icon is your best result there (the last one until v10.3): the fallen king, ½, the trophy, and a star
   once it's mastered (js/level.js), whatever the period. list: its games; ever: all time (Endgames), so a win from before
   games were saved counts too */
let mastered = new Set();   // the codes of the positions you've mastered
function bestIcon(list, ever){
  if (!list.length) return progressRing(0);   // v10.5: a favourite you haven't played
  const id = list[0].id;
  if (mastered.has(id)) return progressRing(4);
  const wins = recordAt(id).wins - games.filter(g => g.id === id && g.held).length;   // v10.8: held draws are saved as wins
  const k = ever && wins > 0 ? "win" : ["win", "held", "draw", "loss"].find(x => list.some(g => look(g) === x));
  return `<span class="ic ${k}" role="img" aria-label="Best result: ${WORD[k].toLowerCase()}">${ICON[k]}</span>`;
}
// One game in a list: icon, title over level and how it ended, +score and the + mark; the whole row opens the game
function rowHtml(g, withDay, current){
  return `<button type="button" class="row" data-key="${esc(g.key)}"${current ? ' aria-current="true"' : ""} aria-label="${esc(g.title + ", " + WORD[look(g)] + ", " + g.how + ", " + (withDay ? shortDay(g.at) + " " : "") + hhmm(g.at) + ", +score " + (g.plus === null ? "none" : g.plus) + (current ? ", showing" : ", more information"))}">`
    + `<span class="ic ${look(g)}">${ICON[look(g)]}</span>`
    + `<span class="mid"><span class="nm" style="display:block">${esc(g.title)}</span>`
    + `<span class="meta">${lvlPill(g.level)}<span class="how">${esc((g.held ? "Held · " : "") + g.how)}</span></span></span>`
    + `<span class="pr">${plusText(g.plus)}</span>${PLUS_C}</button>`;   // v8.7: the +score level with the + (on the second row from v6.19)
}

/* v9.0: which part shows. Daily endgames (js/history.js draws it, in #daily-r) has its own day tabs and filter,
   and is there signed out too; the others need you signed in, and at least one game */
function paintRep(){
  const daily = view.rep === "daily", ins = view.rep === "insights", inn = !!load() && !signedOff, fresh = inn && loaded && !games.length && (ins || !favourites().length) && (ins || !notPlayed({grp: "mine"}).length);
  $("#rp-rep").value = view.rep;
  $("#list-v").dataset.rep = view.rep;
  $("#rp-out").hidden = daily || inn;
  $("#rp-new").hidden = daily || !fresh;
  $("#rp-in").hidden = daily || ins || !inn || fresh;
  $("#insights-r").hidden = !ins || !inn || fresh;
  $("#daily-r").hidden = !daily;
  if (daily || ins || !inn || fresh) { $("#rp-fb").hidden = true; showRpFilt(false); }
  paintName();
  document.dispatchEvent(new CustomEvent("pe-daily", {detail: daily}));
}
let loaded = false, signedOff = false;   // the games have been fetched; the sign-in turned out to have ended
function drawList(){
  if (view.rep === "daily") { paintRep(); return; }
  if (view.rep === "insights") { paintRep(); drawInsights(); return; }   // v10.6
  const ended = view.rep === "ended";   // v9.7: Endgames has no dates: every endgame you've played, and no Won, Drawn and Lost
  const {p, list} = inPeriod(), all = ended ? games : list, f = view, groups = view.rep !== "level";   // My level has no groups
  const shown = all.filter(g => (!f.level || (g.level || "none") === f.level) && (!f.cat || g.cat === f.cat)
    && (!groups || (!f.grp || groupOf(g) === f.grp) && (!f.fav || isFavourite(g.id))));   // v8.7: the filters, on all three reports
  $("#reports .seg").hidden = ended;
  $("#dstep").hidden = ended || view.span === "all";
  $("#d-label").textContent = p.label;
  $("#d-next").disabled = view.back === 0;
  const oldest = games.length ? games[games.length - 1].at : new Date();
  $("#d-prev").disabled = !p.f || p.f <= dayStart(oldest);
  document.querySelectorAll("#reports .seg button").forEach(b => b.setAttribute("aria-pressed", b.dataset.span === view.span ? "true" : "false"));
  const ends = new Set(shown.map(posKey));   // v8.7: as the reports group them
  const extra = ended && (f.fav || f.grp === "mine") ? notPlayed(f) : [];   // v10.5; v10.5.1: Mine too
  extra.forEach(x => ends.add(x.k));
  $("#rp-sub").textContent = shown.length === 1 && ends.size === 1 ? "1 game · 1 endgame" : shown.length + (shown.length === 1 ? " game · " : " games · ") + ends.size + (ends.size === 1 ? " endgame" : " endgames");
  $("#rp-g").hidden = !groups;
  // v10.4: the filter button is at the end of the first row: after the heart, or beside the period on My level
  const host = document.querySelector(groups ? "#rp-g .rp-two" : "#rp-fhost"), ff = document.querySelector("#rp-f");
  if (host && ff && ff.parentNode !== host) host.append(ff);
  document.querySelectorAll("#rp-grp button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.g === f.grp)));
  $("#rp-hb").setAttribute("aria-pressed", String(f.fav));
  const to = asTiles() ? "list" : "tiles", vw = $("#rp-vw"), says = to === "list" ? "Show as a list" : "Show as tiles";
  vw.hidden = !ended; vw.innerHTML = VIEWS[to]; vw.setAttribute("aria-label", says); vw.title = says;
  favSeen = favSig();
  paintFilters(f);
  paintRep();
  const none = !shown.length && !extra.length && all.length > 0;   // games in the period, but none match the filters
  $("#rp-none").hidden = !none;
  $("#rp-none-t").textContent = noneSays(f, groups, ended || view.span === "all");
  $("#games-r").hidden = none || view.rep !== "games";
  $("#level-r").hidden = none || view.rep !== "level";
  $("#ended-r").hidden = none || view.rep !== "ended";   // v8.6
  $("#rp-sum").hidden = view.rep !== "games";
  if (view.rep === "level") drawLevels(shown, f.level);
  if (view.rep === "ended") drawEnded(shown, extra);
  ["win", "draw", "loss"].forEach(k => { $("#n-" + k).textContent = shown.filter(g => g.kind === k).length; });
  $("#rp-list").innerHTML = shown.length ? shown.slice(0, ER.games).map(g => rowHtml(g, view.span !== "day", false)).join("")   // v8.9: 10 at a time, as Endgames
    + (shown.length > ER.games ? `<button type="button" class="crs-all" id="rl-more">Show ${Math.min(ER_STEP, shown.length - ER.games)} more</button>` : "")
    : `<p class="empty">${games.length ? "No games in this period." : "No games yet. Games are listed from 10 December 2026."}</p>`;
}

// v9.9: the report's name is ordinary text, with the drop-down lying unseen over it, so it always has the room it
// needs (until v9.8 the width was measured here, sometimes before Inter had loaded: "My le…"). An older page has no .rs-n
function paintName(){
  const sel = $("#rp-rep"), o = sel.options && sel.options[sel.selectedIndex];
  if (o) $("#reports .rs-n").textContent = o.text;
}

/* ---------- My insights (v10.6): js/insights.js adds up and draws; the rated games are fetched the first time it shows, and
   again after your games are ---------- */
let rated, ratedP = null;   // rated: undefined until they're fetched, null if they couldn't be
async function fetchRated(){
  const out = [], N = 1000;
  for (let i = 0; i < 20; i++) {   // the database sends at most 1,000 at a time
    const l = await rest(`rating_games?select=played_at,rating_before,rating_after,change&order=played_at.asc,id.asc&limit=${N}&offset=${i * N}`);
    (l || []).forEach(x => out.push({at: new Date(x.played_at), before: x.rating_before, after: x.rating_after, change: x.change}));
    if (!l || l.length < N) break;
  }
  return out;
}
function drawInsights(){
  document.querySelectorAll("#in-wk button").forEach(b => b.setAttribute("aria-pressed", String(+b.dataset.w === view.weeks)));
  $("#in-note").textContent = barNote(view.weeks / 8);
  if (!loaded || !games.length) { if (!loaded) $("#in-all").innerHTML = `<p class="empty">Loading your games…</p>`; return; }
  if (!ratedP) { const p = ratedP = fetchRated().catch(() => null).then(l => { if (ratedP !== p) return; rated = l; if (view.rep === "insights") drawInsights(); }); }
  const list = games.map(g => ({at: g.at, kind: g.kind, restart: g.how === "Restarted", cat: g.cat, level: g.level, group: groupOf(g)}));
  $("#in-all").innerHTML = insightsHtml(insightSums(list, rated || null, view.weeks), rated === undefined ? "loading" : "");
}
$("#in-wk").addEventListener("click", e => { const b = e.target.closest("[data-w]"); if (!b) return; view.weeks = +b.dataset.w; keepView(); drawInsights(); });
$("#in-all").addEventListener("click", tapBar);

/* ---------- Endgames (v8.6; "Endgames played" until v8.7) ----------
   Every endgame you've played (v9.7: all time, no dates), laid out like My course: your best result there (v10.4; bestIcon()), title, games (#), and v9.7: a chevron (the row opens the board, its details
   and YOUR GAMES; each game opens its review, and back comes here with it still open) and ▶, straight to the game.
   Latest game first, 10 at a time.
   The filters, level and category, cover all three reports from v8.7 and stay while My progress is in use (view, v10.3). */
const ER = {open: null, all: false, n: 10, games: 10}, ER_STEP = 10;
function setRpFilters(f){ Object.assign(view, f); keepView(); }
function erBoard(fen){
  let h = "", i = 0;
  for (const ch of String(fen).split(" ")[0].replace(/\//g, "")) {
    if (/\d/.test(ch)) { for (let k = 0; k < +ch; k++, i++) h += `<i class="${(Math.floor(i / 8) + i % 8) % 2 ? "d" : "l"}"></i>`; }
    else { h += `<i class="${(Math.floor(i / 8) + i % 8) % 2 ? "d" : "l"}"><img src="${PIMG[(ch === ch.toUpperCase() ? "w" : "b") + ch.toLowerCase()]}" alt=""></i>`; i++; }
  }
  return `<div class="crs-bd" role="img" aria-label="The position's board">${h}</div>`;
}
// The games by endgame, each {k, id, fen, title, games}; games are newest first, so in order of their latest game
function byEndgame(list){
  const by = new Map();
  list.forEach(g => { const k = posKey(g); if (!by.has(k)) by.set(k, {k, id: g.id, fen: g.fen, title: g.title, games: []}); by.get(k).games.push(g); });
  return [...by.values()];
}
// v9.7: ▶ at the end of an endgame's row: a link to the position, played on this page when it can be ("pe-play",
// js/controls.js), so back comes to the same place here
const playAttrs = x => { const code = /^[DUT]\d{7}$/.test(x.id);
  return `data-pid="${code ? esc(x.id) : ""}" data-fen="${esc(x.fen)}" data-title="${esc(x.title)}" href="${esc((code ? "./?p=" + x.id : "./?fen=" + String(x.fen).split(" ").slice(0, 2).join("_")) + "&from=games")}"`; };
const playLink = x => `<a class="crs-more crs-go" ${playAttrs(x)} aria-label="Play ${esc(x.title)}">${GO}</a>`;
function playAt(e){   // true if the tap was on a ▶
  const a = e.target.closest("a.crs-go,a.rt-b"); if (!a) return false;
  if (e.metaKey || e.ctrlKey || e.shiftKey) return true;   // a new tab: the link as it is
  if (!document.dispatchEvent(new CustomEvent("pe-play", {cancelable: true, detail: {id: a.dataset.pid, fen: a.dataset.fen, title: a.dataset.title}}))) e.preventDefault();
  return true;
}
// v8.7: an opened endgame, on Endgames and My level: the board, its details (v9.7), then your games as cards (My
// course's styles, style.css .crs-drawer): the first few, or all of them. Won is of the games given; the rest is all time
function drawer(x, all){
  const list = all ? x.games : x.games.slice(0, SHOW_GAMES), r = recordAt(x.id);
  const best = Math.max(r.best, ...x.games.map(g => g.plus || 0));   // from the games too, for a position with no code
  return `<div class="crs-drawer"><div class="crs-det">${erBoard(x.fen)}`
    + infoHtml({level: levelAt(x), fen: x.fen, won: x.games.filter(g => g.kind === "win").length, n: x.games.length, rec: {best, fast: r.fast},
        fav: {id: x.id, title: x.title || x.games[0].title, on: isFavourite(x.id)}}) + `</div>` + toolsHtml(x)
    + (!x.games.length ? "</div>" : `<p class="crs-glab">YOUR GAMES · ${x.games.length}</p><div class="crs-games">${list.map(g => gameLine(g, true)).join("")}`
    + (list.length < x.games.length ? `<button type="button" class="gl-all crs-gall">Show all ${x.games.length} games</button>` : "") + `</div></div>`);
}
// v10.3: nothing to show: which group is empty, or that no game matches when more than one filter is on
function noneSays(f, groups, ever){
  const on = groups ? (f.grp ? 1 : 0) + (f.fav ? 1 : 0) : 0;
  if (on !== 1 || f.level || f.cat) return view.rep === "ended" ? "No endgames match these filters." : "No games match these filters.";
  const what = f.fav ? "favourites" : f.grp === "mine" ? "endgames you set up yourself" : f.grp + " endgames";
  if (view.rep === "ended" && (f.fav || f.grp === "mine")) return "No " + what + " yet.";   // v10.5.1: they needn't have been played
  return "No " + what + " played " + (ever ? "yet." : "in this period.");
}

/* ---------- Endgames as tiles (v10.3) ----------
   As My endgames' tiles: Share and the heart, the board (a tap plays it), title, your best result with the number
   of games, and level. The ⌄ opens the same block as in the list, across the page under that row of tiles (the grid
   fills the gap beside it: reports.css .rt-g, dense). */
const svg = (d, w = 2.2) => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const VIEWS = {tiles: svg('<rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5"/>'),
               list: svg('<path d="M9 6.5h11M9 12h11M9 17.5h11M4.2 6.5h.1M4.2 12h.1M4.2 17.5h.1"/>', 2.4)};
const SHARE_I = svg('<circle cx="18" cy="5.5" r="2.6"/><circle cx="6" cy="12" r="2.6"/><circle cx="18" cy="18.5" r="2.6"/><path d="M8.3 10.8 15.7 6.7M8.3 13.2l7.4 4.1"/>');
const HEART_I = svg('<path d="M12 20.3s-7.8-4.6-7.8-10.3A4.4 4.4 0 0 1 12 7.4a4.4 4.4 0 0 1 7.8 2.6c0 5.7-7.8 10.3-7.8 10.3z"/>');
const ERV = "pe-ended-v";
let tiles = false; try { tiles = localStorage.getItem(ERV) === "tiles"; } catch (e) {}
const asTiles = () => tiles && !!document.querySelector("#rp-vw");   // an older page has only the list
function tileHtml(x, open){
  const t = esc(x.title), on = isFavourite(x.id), lv = levelAt(x), n = x.games.length;
  return `<article class="rt${open ? " open" : ""}"><div class="rt-t"><button type="button" data-shr="${esc(x.k)}" aria-label="Share ${t}" title="Share">${SHARE_I}</button>`
    + ((n || on) && /^[DUT]\d{7}$/.test(x.id) ? `<button type="button" class="ci-fav${on ? " on" : ""}" data-fav="${x.id}" data-fen="${esc(x.fen)}" data-title="${t}" data-level="${lv}" aria-label="${on ? "Remove" : "Add"} ${t} ${on ? "from" : "to"} favourites">${HEART_I}</button><span class="favmsg" role="status" hidden></span>` : "") + `</div>`
    + `<a class="rt-b" ${playAttrs(x)} aria-label="Play ${t}">${erBoard(x.fen)}</a><h3 class="rt-n">${t}</h3>`
    + `<button type="button" class="rt-o" data-er="${esc(x.k)}" aria-expanded="${open}" aria-label="${esc(rowSays(x.title, n, open))}">${bestIcon(x.games, true)}<span>${!n ? "Not played yet" : n === 1 ? "1 game" : n + " games"}</span>${chevron(open)}</button>`
    + (lvlPill(lv) || '<span class="lvl lvl-pending">Not rated</span>') + `</article>` + (open ? `<div class="rt-d">${drawer(x, ER.all)}</div>` : "");
}
// The line at the bottom of the screen: a link copied, or a favourite taken off with Undo
let undoT = 0;
function hideUndo(){ clearTimeout(undoT); $("#rp-undo").classList.remove("show"); }
function sayUndo(text, undo){
  const b = $("#rp-undo-b"); clearTimeout(undoT);
  $("#rp-undo-t").textContent = text; b.hidden = !undo; b.onclick = undo || null;
  $("#rp-undo").classList.add("show"); undoT = setTimeout(hideUndo, undo ? 5000 : 2600);
}
async function shareEnd(k){
  const x = byEndgame(games).concat(notPlayed({fav: true}), notPlayed({})).find(e => e.k === k); if (!x) return;
  const code = /^[DUT]\d{7}$/.test(x.id) ? x.id : null, text = [x.games.some(g => g.hold) ? "Can you hold this position?" : "Can you win this position?", x.title, "https://" + positionLink(code, x.fen)].join("\n");
  try { if (navigator.share) { await navigator.share({text}); return; } } catch (e) { if (e && e.name === "AbortError") return; }
  try { await navigator.clipboard.writeText(text); sayUndo("Link copied to the clipboard"); } catch (e) { sayUndo("Couldn’t share. Try again."); }
}
/* While only favourites show, a heart tapped off takes its endgame off the list, with Undo. "pe-favs" comes as soon as
   it's tapped, and again if the database says no: then it's back */
const favSig = () => { const s = new Set(); if (view.fav) favourites().forEach(o => s.add(o.id)); else if (view.grp === "mine") own().forEach(o => s.add(o.id)); return [...s].sort().join(); };
let favSeen = "", gone = null;
document.addEventListener("click", e => { const b = e.target.closest("#ended-r button.ci-fav");
  if (b) gone = view.fav && isFavourite(b.dataset.fav) ? {id: b.dataset.fav, title: b.dataset.title, fen: b.dataset.fen, level: b.dataset.level || null} : null; }, true);
document.addEventListener("pe-favs", () => {
  if (!loaded || favSig() === favSeen) return;
  drawList();
  if (!gone || !view.fav) return;
  const o = gone;
  if (isFavourite(o.id)) { gone = null; sayUndo("Couldn’t remove it. Check you’re online and try again."); return; }
  sayUndo("Removed from favourites", async () => {
    gone = null; hideUndo();
    try { await setFavourite(o, true); } catch (e) { sayUndo("Couldn’t put it back. Check you’re online and try again."); }
  });
});
function pick(){ keepView(); closeRows(); hideUndo(); drawList(); if ($("#reports").scrollTop > 0 && $("#rp-g").getBoundingClientRect().top <= 1) $("#reports").scrollTop = 0; }
$("#rp-grp").addEventListener("click", e => { const b = e.target.closest("button"); if (!b) return; view.grp = view.grp === b.dataset.g ? "" : b.dataset.g; pick(); });
$("#rp-hb").addEventListener("click", () => { view.fav = !view.fav; pick(); });
$("#rp-vw").addEventListener("click", () => {
  tiles = !tiles; try { if (tiles) localStorage.setItem(ERV, "tiles"); else localStorage.removeItem(ERV); } catch (e) {}
  drawList();
});
/* Endgames you've never played come after the rest, as not played: with the heart on, your favourites (v10.5); with Mine
   on, every position you've set up and saved (v10.5.1: they were in Saved positions, on Courses), newest first */
const own = () => favourites().concat(archive()).filter(o => o.mine && /^U/.test(o.id)).sort((a, b) => String(b.added || "").localeCompare(String(a.added || "")));
function notPlayed(f){
  const done = new Set(games.map(posKey));
  return (f.fav ? favourites() : own()).map(o => ({k: posKey(o), id: o.id, fen: o.fen, title: o.title || "Endgame", games: [], level: LEVELS[o.level] ? o.level : "", cat: o.cat || "", mine: o.mine}))
    .filter(x => !done.has(x.k) && (!f.level || (x.level || "none") === f.level) && (!f.cat || x.cat === f.cat) && (!f.grp || groupOf(x) === f.grp));
}
const levelAt = x => x.games.length ? x.games[0].level : x.level || "";
// v10.5: under the details: Add to course (a daily, a training position or your own) and the pencil on your own
const COURSE_I = svg('<path d="M4 6h11M4 12h7M4 18h7M17.5 13v8M13.5 17h8"/>'), PEN_I = svg('<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>');
function toolsHtml(x){
  if (!document.querySelector(".rp[data-tools]") || !/^[DUT]\d{7}$/.test(x.id)) return "";   // an older page can't do them
  const g = x.games[0] || x, own = /^U/.test(x.id), t = esc(x.title || g.title), data = `data-fen="${esc(g.fen || x.fen)}" data-title="${t}" data-level="${levelAt(x)}"`;
  if (own && !g.mine) return "";
  return `<div class="er-tools"><button type="button" data-er-add="${x.id}" ${data} aria-label="Add ${t} to a course">${COURSE_I}<span>Add to course</span></button>`
    + (own ? `<button type="button" data-er-edit="${x.id}" ${data} aria-label="Edit ${t} in Set up a position">${PEN_I}<span>Edit</span></button>` : "") + `</div>`;
}
document.addEventListener("click", e => {
  const b = e.target.closest("[data-er-add],[data-er-edit]"); if (!b) return;
  const id = b.dataset.erAdd || b.dataset.erEdit;
  document.dispatchEvent(new CustomEvent(b.dataset.erAdd ? "pe-addcourse" : "pe-editpos", {detail: {id, fen: b.dataset.fen, title: b.dataset.title, level: b.dataset.level || null, mine: /^U/.test(id)}}));
});
document.addEventListener("pe-edited", () => { if (!$("#reports").hidden) refresh(); });
function drawEnded(shown, extra = []){
  const ends = byEndgame(shown).concat(extra), tl = asTiles() && ends.length > 0;
  $("#er-tab").classList.toggle("rt-g", tl);
  if (!ends.length) {
    $("#er-tab").innerHTML = `<p class="crs-note">${games.length ? "No endgames yet." : "No games yet. Games are listed from 10 December 2026."}</p>`;
    return;
  }
  $("#er-tab").innerHTML = (tl ? "" : `<div class="crs-hd"><span>ENDGAME</span><span>#</span><span></span></div>`)
    + ends.slice(0, ER.n).map(x => { const open = ER.open === x.k;
      if (tl) return tileHtml(x, open);
      return endRow({attr: `data-er="${esc(x.k)}"`, icon: bestIcon(x.games, true), title: x.title, n: x.games.length, open, play: playLink(x), under: open ? drawer(x, ER.all) : ""}); }).join("")
    + (ends.length > ER.n ? `<button type="button" class="crs-all" id="er-more">Show ${Math.min(ER_STEP, ends.length - ER.n)} more</button>` : "");
}
const optText = (sel, v) => { const o = [...(sel.options || [])].find(x => x.value === v); return o ? o.textContent : ""; };
function paintFilters(f){
  const n = (f.level ? 1 : 0) + (f.cat ? 1 : 0), fb = $("#rp-fb");
  fb.hidden = false;   // v8.7: on all three reports
  fb.setAttribute("aria-label", n ? "Filters, " + n + " applied" : "Filters");
  $("#rpf-num").hidden = !n; $("#rpf-num").textContent = n || "";
  $("#rpf-clear").hidden = !n;
  $("#rpf-level").value = f.level; $("#rpf-cat").value = f.cat;
  // v8.7: the filters in words under the count: "Rook · Intermediate · Clear"
  $("#rp-fl").hidden = !n;
  $("#rp-fl-t").textContent = [f.cat && optText($("#rpf-cat"), f.cat), f.level && optText($("#rpf-level"), f.level)].filter(Boolean).join(" · ");
}
function showRpFilt(on){ $("#rp-filt").hidden = !on; $("#rp-fb").setAttribute("aria-expanded", on ? "true" : "false"); }
function rpFiltChange(){ setRpFilters({level: $("#rpf-level").value, cat: $("#rpf-cat").value}); closeRows(); drawList(); }
function rpClear(){ setRpFilters({level: "", cat: ""}); closeRows(); showRpFilt(false); drawList(); returnFocus($("#rp-fb")); }
$("#rpf-level").addEventListener("change", rpFiltChange);
$("#rpf-cat").addEventListener("change", rpFiltChange);
$("#rpf-clear").addEventListener("click", rpClear);
$("#rp-none-x").addEventListener("click", () => { Object.assign(view, {grp: "", fav: false}); rpClear(); });   // v10.3: the group and the heart too
$("#rp-fl-x").addEventListener("click", rpClear);
$("#rp-fb").addEventListener("click", () => showRpFilt($("#rp-filt").hidden));
document.addEventListener("click", e => { if (!$("#rp-filt").hidden && !e.target.closest("#rp-filt,#rp-fb")) showRpFilt(false); }, true);
document.addEventListener("keydown", e => { if (e.key === "Escape" && !$("#rp-filt").hidden) { showRpFilt(false); returnFocus($("#rp-fb")); } });
$("#ended-r").addEventListener("click", e => {
  if (playAt(e)) return;
  const sh = e.target.closest("[data-shr]"); if (sh) { shareEnd(sh.dataset.shr); return; }   // v10.3
  const g = e.target.closest(".gl"); if (g) { goTo("#g=" + encodeURIComponent(g.dataset.key)); return; }
  if (e.target.closest(".gl-all")) { ER.all = true; drawList(); return; }
  if (e.target.closest("#er-more")) { ER.n += ER_STEP; drawList(); return; }
  const b = e.target.closest("[data-er]"); if (!b) return;
  ER.open = ER.open === b.dataset.er ? null : b.dataset.er; ER.all = false;
  drawList();
  const nb = $(`#er-tab [data-er="${CSS.escape(b.dataset.er)}"]`); if (nb) returnFocus(nb);
});

/* ---------- My level (v4.35) ---------- */
// One row per level (always all four), then "Not rated" if any game has no level, then Total
const pct = (won, n) => n ? Math.round(won / n * 100) + "%" : "–";
/* v6.18 (Rob, 18 December 2026, mock-up "My level: open in place"): the rows open where they are, in place
   of the drill-down pages (v5.14–v5.15). v9.7: chevrons in place of the +, ▶ on each endgame, no % won. A level's row opens its endgames underneath (v8.7: how your last
   game there ended, title, played and won); an endgame's row opens the same block as Endgames
   (drawer(): v9.7: the board, its details and your games; a game opens its review and back comes here with the same rows
   open). Every row, button and card has the same sizes on the three reports (reports.css, v8.7).
   One level and one endgame open at a time; more than 3 games: the first 3, then "Show all".
   Changing the period or the report closes them. */
const open = {lv: null, end: null, all: false};
export function closeRows(){ open.lv = null; open.end = null; open.all = false; ER.open = null; ER.all = false; ER.n = ER.games = ER_STEP; }   // v8.6: Endgames too
const CHEV = '<svg class="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7" fill="none" stroke="var(--accent)" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
// One game under an endgame: result icon, how it ended, (day and) time, +score and ›
function gameLine(g, withDay){
  const when = (withDay ? DAYS[g.at.getDay()] + " " + g.at.getDate() + " " + MONTHS[g.at.getMonth()] + " · " : "") + hhmm(g.at);
  return `<button type="button" class="row gl" data-key="${esc(g.key)}" aria-label="${esc(WORD[look(g)] + ", " + g.how + ", " + when + ", +score " + (g.plus === null ? "none" : g.plus) + ". Open the game review")}">`
    + `<span class="ic ${look(g)}">${ICON[look(g)]}</span><span class="mid"><span class="nm" style="display:block">${esc(WORD[look(g)] + " · " + g.how)}</span>`
    + `<span class="meta">${esc(when)}</span></span><span class="pr">${plusText(g.plus)}</span>${CHEV}</button>`;
}
function drawLevels(shown, only){   // only (v8.7): the level filter: just that level's row
  const won = l => l.filter(g => g.kind === "win").length;
  const btn = (isOpen, say) => `<td class="go-c"><button type="button" class="crs-ch" aria-expanded="${isOpen}" aria-label="${esc(say)}">${chevron(isOpen)}</button></td>`;
  const row = (label, list, lv, name) => {
    const n = list.length, isOpen = !!lv && open.lv === lv && n > 0, go = n && lv, c = n ? "" : ' class="none"';
    let h = `<tr${go ? ` class="lt-go" data-lv="${lv}"` : ""}><td>${label}</td><td${c}>${n}</td><td${c}>${won(list)}</td>`
      + (go ? btn(isOpen, name + (isOpen ? ": hide its endgames" : ": show its endgames")) : `<td class="go-c"></td>`) + `<td class="go-p"></td></tr>`;
    if (!isOpen) return h;
    // the level's endgames, most played first
    const ends = byEndgame(list).sort((a, b) => b.games.length - a.games.length || a.title.localeCompare(b.title));
    for (const x of ends) {
      const eo = open.end === x.k;   // v9.7: one row again (two from v6.19): the title has the room % won took
      h += `<tr class="lt-go lt-end" data-end="${esc(x.k)}"><td class="en"><span class="enm">${bestIcon(x.games)}<span class="crs-tt">${esc(x.title)}</span></span></td>`
        + `<td class="pl">${x.games.length}</td><td class="pl">${won(x.games)}</td>${btn(eo, rowSays(x.title, x.games.length, eo))}<td class="go-p">${playLink(x)}</td></tr>`;
      if (eo) h += `<tr class="lt-gm"><td colspan="5">${drawer(x, open.all)}</td></tr>`;
    }
    return h;
  };
  const rows = Object.keys(LEVELS).filter(lv => !only || only === lv).map(lv => row(lvlPill(lv), shown.filter(g => g.level === lv), lv, LEVELS[lv]));
  const unrated = shown.filter(g => !g.level);
  if (unrated.length) rows.push(row("Not rated", unrated, "none", "Not rated"));
  $("#lt-body").innerHTML = rows.join("");
  $("#lt-foot").innerHTML = row("Total", shown);
}

/* ---------- one game ---------- */
const cur = {g: null, fens: [], line: [], ply: 0, timer: null};
function drawBoard(fen, from, to, rate){   // rate (v5.11): the squares in that rating's colour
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
    // v5.12: placed as on the game board: rank numbers top-right of the h-file, file letters bottom-left of the first rank
    const co = (f === 7 ? `<span class="c" style="right:3px;top:2px;color:var(--${dark ? "light" : "dark"})">${8 - ri}</span>` : "")
             + (ri === 7 ? `<span class="c" style="left:3px;bottom:1px;color:var(--${dark ? "light" : "dark"})">${files[f]}</span>` : "");
    return `<i class="${dark ? "d" : ""}${sq === from || sq === to ? " hl" + (rate ? " r-" + rate : "") : ""}">${key ? `<img src="${PIMG[key]}" alt="">` : ""}${co}</i>`;
  }
  $("#g-board").innerHTML = html;
}
// near (v8.4): when it is one move on or back from the move showing, the piece slides there
function show(ply, near){
  const was = cur.ply;
  cur.ply = Math.max(0, Math.min(cur.line.length, ply));
  const mv = cur.ply ? cur.line[cur.ply - 1] : null;
  drawBoard(cur.fens[cur.ply], mv && mv.from, mv && mv.to, mv && mv.rate);
  if (near && Math.abs(cur.ply - was) === 1) slide($("#g-board"), cur.line[Math.min(cur.ply, was)].mv, cur.ply < was);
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
  cur.timer = setInterval(() => show(cur.ply + 1, true), PLAY_MS);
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
    cur.line.push({san: mv.san, from: mv.from, to: mv.to, eval: m.eval, rate: m.rate, mv});
    cur.fens.push(c.fen());
  }
  $("#g-t").textContent = g.title;
  $("#g-info").innerHTML = lvlPill(g.level)
    + `<span class="res ${look(g)}"><span class="ic ${look(g)}" style="width:auto;height:auto;background:none">${g.kind === "draw" ? '<span class="half" aria-hidden="true">½</span>' : ICON[g.kind]}</span>${WORD[look(g)]} · ${esc(g.how.toLowerCase())}</span>`
    + `<span>${plusText(g.plus)} · ${esc(shortDay(g.at))} ${hhmm(g.at)}</span>`;
  let mv = "";
  cur.line.forEach((m, i) => {
    if (i % 2 === 0) mv += `<b>${i / 2 + 1}.</b>`;
    // v5.11: your move in its rating's colour, with the rating for screen readers
    const rw = {best: "Best", exc: "Excellent", good: "Good", inacc: "Inaccuracy", mist: "Mistake", blun: "Blunder"}[m.rate];
    mv += `<button type="button" data-ply="${i + 1}"${rw ? ` class="r-${m.rate}" aria-label="${esc(m.san)}, ${rw}"` : ""}>${esc(m.san)}</button>`;
  });
  $("#g-moves").innerHTML = mv || `<span style="color:var(--muted)">No moves</span>`;
  $("#g-again").href = (/^[DUT]\d{7}$/.test(g.id) ? "./?p=" + g.id : "./?fen=" + start.split(" ").slice(0, 2).join("_"))
    + "&from=games&g=" + encodeURIComponent(g.key);   // v5.8: the game's corner button comes back here
  // Every game at this position, newest first (v5.3): by its code, or its starting position
  const same = games.filter(x => /^[DUT]\d{7}$/.test(g.id) ? x.id === g.id : (x.fen || "").split(" ").slice(0, 2).join(" ") === start.split(" ").slice(0, 2).join(" "));
  $("#g-hh").textContent = same.length === 1 ? "Your only game at this position" : "Your " + same.length + " games at this position";
  $("#g-hist").innerHTML = same.map(x => rowHtml(x, true, x.key === g.key)).join("");
  drawHeart();
  $("#g-pgnbox").hidden = true; $("#g-pgn-t").textContent = "PGN"; $("#g-pgn").classList.remove("ok");   // v8.2
  if (!$("#list-v").hidden) listTop = $("#reports").scrollTop;
  $("#list-v").hidden = true; $("#game-v").hidden = false;
  $("#reports").scrollTop = 0;
  show(0);
}

/* ---------- the heart (v5.3) ---------- */
// v9.8: from js/favourites.js, so every heart agrees (until v9.7 a list of its own)
const favCode = () => cur.g && /^[DUT]\d{7}$/.test(cur.g.id) ? cur.g.id : null;
let favAt = 0;
function loadFavs(){ if (Date.now() - favAt < 60000) return; favAt = Date.now(); refreshFavourites(); }   // another device's changes
function drawHeart(){
  const b = $("#g-fav"), id = favCode();
  b.hidden = !id;
  const on = !!id && isFavourite(id);
  b.classList.toggle("on", on);
  b.setAttribute("aria-pressed", on ? "true" : "false");
  b.setAttribute("aria-label", on ? "Remove from favourites" : "Add to favourites");
  b.title = on ? "Remove from favourites" : "Add to favourites";
}
document.addEventListener("pe-favs", drawHeart);
let favBusy = false, favT = null;
function favNote(t){
  const m = $("#g-favmsg"); m.textContent = t; m.hidden = false;
  clearTimeout(favT); favT = setTimeout(() => { m.hidden = true; }, 2600);
}
async function toggleFav(){
  const id = favCode(), g = cur.g;
  if (!id || favBusy) return;
  favBusy = true;
  const was = isFavourite(id);
  try {
    await setFavourite({id, fen: g.fen, title: g.title, level: g.level || null}, !was);
    favNote(was ? "Removed from favourites" : "Added to favourites");
  } catch (e) {
    favNote(/favourites_limit/.test(e.message) ? e.details || "You’ve reached the most favourites for a Free account." : "Couldn’t update favourites. Check you’re online and try again.");
  } finally { favBusy = false; }
}

/* ---------- the card flip (v5.3), as the game's screens turn (js/state.js flip) ---------- */
const FLIP_MS = 320, FLIP_MAX_W = 600;
let flipping = false;
function flip(swap){
  const m = $("#reports .rp");
  const still = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const phone = window.matchMedia && matchMedia("(max-width: " + FLIP_MAX_W + "px)").matches;
  if (still || !phone || flipping || !m.animate) { swap(); return; }
  flipping = true;
  m.style.transformOrigin = "50% " + ($("#reports").scrollTop + window.innerHeight / 2) + "px";
  const turn = (a, z, ease) => m.animate([{transform: "perspective(1400px) rotateY(" + a + "deg)"},
                                          {transform: "perspective(1400px) rotateY(" + z + "deg)"}],
                                         {duration: FLIP_MS, easing: ease, fill: "forwards"}).finished;
  turn(0, -90, "ease-in")
    .then(() => { swap(); m.style.transformOrigin = "50% " + ($("#reports").scrollTop + window.innerHeight / 2) + "px"; return new Promise(r => requestAnimationFrame(() => r())); })
    .then(() => turn(90, 0, "ease-out"))
    .catch(() => {})
    .then(() => { m.getAnimations().forEach(a => a.cancel()); m.style.transformOrigin = ""; flipping = false; });
}
/* ---------- one level, one endgame (v5.14) ---------- */
// The same position: its code, or its starting position for one with no code (as backFromGame)
const posKey = x => x.id && /^[DUT]\d{7}$/.test(x.id) ? x.id : (x.fen || "").split(" ").slice(0, 2).join(" ");
// The kind before an endgame's name, as on the game screen (js/gametitle.js): calendar, target, person
const kindSvg = id => kindIcon(kindOf(id));   // daily, training or set up by a player (js/kinds.js; a person from v5.15)
// The report's period (Today, Week, Month, All, stepped back or not), as the lists above
function inPeriod(){
  const p = period(view.span, view.back);
  return {p, list: p.f ? games.filter(g => g.at >= p.f && g.at < p.to) : games};
}
const periodWords = p => view.span === "all" ? "All time" : (view.span === "day" && view.back === 0 ? "Today · " : "") + p.label;
// lv: a level (or "none" for games with no level); e: null for the level's endgames, or one endgame's key
function drawDrill(lv, e){
  const {p, list} = inPeriod();
  const atLevel = list.filter(g => lv === "none" ? !g.level : g.level === lv);
  const lvName = lv === "none" ? "Not rated" : LEVELS[lv] || "Level";
  const won = l => l.filter(g => g.kind === "win").length;
  if (e === null) {   // the endgames played at this level, most played first: games played (a grey number, no heading), % won and a + (v5.15: no Won column, so the name has more room)
    const by = new Map();
    atLevel.forEach(g => { const k = posKey(g); if (!by.has(k)) by.set(k, {k, id: g.id, fen: g.fen, title: g.title, games: []}); by.get(k).games.push(g); });
    const ends = [...by.values()].sort((a, b) => b.games.length - a.games.length || a.title.localeCompare(b.title));
    $("#dr-t .dk").innerHTML = "";
    $("#dr-t .ht").textContent = lvName;
    $("#dr-sub").textContent = periodWords(p) + " · " + (atLevel.length === 1 ? "1 game" : atLevel.length + " games")
      + " · " + (ends.length === 1 ? "1 endgame" : ends.length + " endgames");
    const row = x => `<tr class="lt-go" data-href="#lv=${lv}&e=${encodeURIComponent(x.k)}"><td class="en"><span class="enm">${kindSvg(x.id)}<span>${esc(x.title)}</span></span></td>`
      + `<td class="pl">${x.games.length}</td><td class="pc">${pct(won(x.games), x.games.length)}</td>`
      + `<td class="go-c"><button type="button" aria-label="${esc(x.title)}: see the games">${PLUS_C}</button></td></tr>`;
    $("#dr-body").innerHTML = ends.length
      ? `<table class="lt" aria-label="${esc(lvName)} endgames"><thead><tr><th scope="col">Endgame</th><th scope="col" class="pl"><span class="sr-only">Played</span></th><th scope="col">% won</th><th class="go-c"><span class="sr-only">Games</span></th></tr></thead>`
        + `<tbody>${ends.map(row).join("")}</tbody>`
        + `<tfoot><tr><td>Total</td><td class="pl">${atLevel.length}</td><td>${pct(won(atLevel), atLevel.length)}</td><td class="go-c"></td></tr></tfoot></table>`
        + `<p class="lt-note">The number is games played. Most played first. Draws and resignations count as played, not won.</p>`
      : `<p class="empty">No games at this level in this period.</p>`;
    return;
  }
  const mine = atLevel.filter(g => posKey(g) === e);   // the games at one endgame, in My games' format
  const first = mine[0], n = k => mine.filter(g => g.kind === k).length;
  $("#dr-t .dk").innerHTML = first ? kindSvg(first.id) : "";
  $("#dr-t .ht").textContent = first ? first.title : "Endgame";
  $("#dr-sub").textContent = lvName + " · " + periodWords(p) + " · " + (mine.length === 1 ? "1 game" : mine.length + " games");
  $("#dr-body").innerHTML = `<div class="sum">`
    + `<div class="chip"><span class="ic win">${ICON.win}</span><div class="n">${n("win")}</div><div class="l">Won</div></div>`
    + `<div class="chip"><span class="ic draw">${ICON.draw}</span><div class="n">${n("draw")}</div><div class="l">Drawn</div></div>`
    + `<div class="chip"><span class="ic loss">${ICON.loss}</span><div class="n">${n("loss")}</div><div class="l">Lost</div></div></div>`
    + `<div class="list" id="dr-list">${mine.length ? mine.map(g => rowHtml(g, view.span !== "day", false)).join("") : `<p class="empty">No games in this period.</p>`}</div>`;
}

let listTop = 0;   // v9.7: how far down the list was when a game's review opened: back comes to the same place
function closeGame(){
  stop();
  const back = !$("#game-v").hidden;
  $("#game-v").hidden = true; $("#drill-v").hidden = true; $("#list-v").hidden = false;
  if (back) { $("#reports").scrollTop = listTop; listTop = 0; }
}
const viewNow = () => !$("#game-v").hidden ? "game" : !$("#drill-v").hidden ? "drill:" + ($("#drill-v").dataset.at || "") : "list";
export function route(first){
  const m = /^#g=(.+)$/.exec(location.hash), d = /^#lv=([a-z]+)(?:&e=(.+))?$/.exec(location.hash);
  const to = m ? "game" : d ? "drill:" + location.hash : "list";   // #my-games: the list
  const go = () => {
    if (m) { $("#drill-v").hidden = true; openGame(decodeURIComponent(m[1])); return; }
    if (d) {   // v5.14: a level's endgames, or an endgame's games
      stop();
      $("#game-v").hidden = true; $("#list-v").hidden = true; $("#drill-v").hidden = false;
      $("#drill-v").dataset.at = location.hash;
      drawDrill(d[1], d[2] === undefined ? null : decodeURIComponent(d[2]));
      $("#reports").scrollTop = 0;
      return;
    }
    closeGame();
  };
  if (to !== viewNow() && !first) flip(go); else go();   // each change of screen turns the card (v5.3; the level lists from v5.14)
}
// v6.9: a step in My games is a new history entry, one deeper ({rp: n}; js/rpnav.js); replace: instead of this one
const depth = () => (history.state && +history.state.rp) || 0;
function goTo(hash, replace){
  try { replace ? history.replaceState({rp: Math.max(1, depth())}, "", hash) : history.pushState({rp: depth() + 1}, "", hash); }
  catch (e) { location.hash = hash; return; }
  route();
}

/* ---------- set-up ---------- */
document.querySelectorAll("#reports .seg button").forEach(b => b.addEventListener("click", () => { view.span = b.dataset.span; view.back = 0; keepView(); closeRows(); drawList(); }));
$("#rp-rep").addEventListener("change", e => {
  view.rep = REPS.includes(e.target.value) ? e.target.value : "games"; keepView(); closeRows(); hideUndo();
  drawList();
});
$("#d-prev").addEventListener("click", () => { view.back++; keepView(); closeRows(); drawList(); });
$("#d-next").addEventListener("click", () => { view.back = Math.max(0, view.back - 1); keepView(); closeRows(); drawList(); });
$("#rp-list").addEventListener("click", e => {
  if (e.target.closest("#rl-more")) { ER.games += ER_STEP; drawList(); return; }   // v8.9
  const b = e.target.closest(".row"); if (!b) return;
  goTo("#g=" + encodeURIComponent(b.dataset.key));
});
// v5.14: a level's row (or its +) opens its endgames; an endgame's opens its games; a game opens it
// v6.18: a level's row (or its +) opens its endgames in place; an endgame's opens its games; a game opens its review
$("#level-r").addEventListener("click", e => {
  if (playAt(e)) return;
  const g = e.target.closest(".gl"); if (g) { goTo("#g=" + encodeURIComponent(g.dataset.key)); return; }
  if (e.target.closest(".gl-all")) { open.all = true; drawList(); return; }
  const r = e.target.closest("tr.lt-go"); if (!r) return;
  if (r.dataset.end !== undefined) { open.end = open.end === r.dataset.end ? null : r.dataset.end; open.all = false; }
  else if (r.dataset.lv) { const was = open.lv === r.dataset.lv; open.lv = was ? null : r.dataset.lv; open.end = null; open.all = false; }
  drawList();
  const b = r.dataset.end !== undefined ? $(`#lt-body tr[data-end="${CSS.escape(r.dataset.end)}"] button.crs-ch`) : $(`#lt-body tr[data-lv="${r.dataset.lv}"] button`);
  if (b && e.target.closest("button")) returnFocus(b);
});
$("#dr-body").addEventListener("click", e => {
  const r = e.target.closest("tr.lt-go"); if (r) { goTo(r.dataset.href); return; }
  const b = e.target.closest(".row"); if (b) goTo("#g=" + encodeURIComponent(b.dataset.key));
});
// Back: one step back in the history when it came from a step in My games, otherwise up to the list
$("#dr-back").addEventListener("click", () => { if (/^#lv=/.test(location.hash) && depth() > 1) history.back(); else goTo("#my-games", true); });
// Another game at the same position, from the list under a game (v5.3): replaces the one showing
$("#g-hist").addEventListener("click", e => {
  const b = e.target.closest(".row"); if (!b || b.getAttribute("aria-current") === "true") return;
  goTo("#g=" + encodeURIComponent(b.dataset.key), true);
});
$("#g-fav").addEventListener("click", toggleFav);
// v8.2: Copy PGN. The saved PGN as it is; if the clipboard is refused, show it in a box, selected
/* v8.5: the PGN to copy: the moves as played (taken-back ones left out) with no notes, evaluations, clock
   times or marks, under the few headers a chess app needs (the FEN, as these games start from a set
   position). The saved record (g.pgn) keeps everything. */
const PGN_KEEP = ["Event", "Site", "Date", "White", "Black", "Result", "SetUp", "FEN"];
export function plainPgn(pgn, fen, sans){
  const hd = String(pgn || "").split("\n").filter(l => { const m = /^\[(\w+) ".*"\]\s*$/.exec(l); return m && PGN_KEEP.includes(m[1]); }).map(l => l.trim());
  const p = String(fen || "").split(" "), out = [];
  let n = parseInt(p[5], 10) || 1, white = p[1] !== "b";
  sans.forEach((san, i) => {
    if (white) out.push(n + ". " + san); else out.push((i ? "" : n + "... ") + san);
    if (!white) n++;
    white = !white;
  });
  out.push(tag(pgn, "Result") || "*");
  const lines = [""];   // under 80 characters a line, as PGN asks
  for (const w of out.join(" ").split(" ")) {
    const l = lines[lines.length - 1];
    if (l && l.length + 1 + w.length > 79) lines.push(w); else lines[lines.length - 1] = l ? l + " " + w : w;
  }
  return hd.join("\n") + "\n\n" + lines.join("\n");
}
let pgnT = 0;
$("#g-pgn").addEventListener("click", async () => {
  if (!cur.g || !cur.g.pgn) return;
  const pgn = plainPgn(cur.g.pgn, cur.fens[0], cur.line.map(m => m.san));
  const box = $("#g-pgnbox"), t = $("#g-pgn-t");
  try { await navigator.clipboard.writeText(pgn); box.hidden = true; t.textContent = "Copied ✓"; $("#g-pgn").classList.add("ok");
        clearTimeout(pgnT); pgnT = setTimeout(() => { t.textContent = "PGN"; $("#g-pgn").classList.remove("ok"); }, 2000); }
  catch (e) { box.value = pgn; box.hidden = false; box.focus(); box.select(); }
});
$("#g-back").addEventListener("click", () => {
  if (history.state && history.state.from === "course") { history.back(); return; }   // v7.1: back to My course, the row still open
  if (/^#g=/.test(location.hash) && depth() > 1) history.back(); else goTo("#my-games", true);
});
$("#g-moves").addEventListener("click", e => { const b = e.target.closest("button[data-ply]"); if (b) { stop(); show(+b.dataset.ply, true); } });
$("#s-start").addEventListener("click", () => { stop(); show(0); });
$("#s-back").addEventListener("click", () => { stop(); show(cur.ply - 1, true); });
$("#s-fwd").addEventListener("click", () => { stop(); show(cur.ply + 1, true); });
$("#s-end").addEventListener("click", () => { stop(); show(cur.line.length); });
$("#s-play").addEventListener("click", play);
document.addEventListener("keydown", e => {
  if ($("#reports").hidden || $("#game-v").hidden || e.altKey || e.ctrlKey || e.metaKey) return;
  if (e.key === "ArrowLeft") { stop(); show(cur.ply - 1, true); e.preventDefault(); }
  else if (e.key === "ArrowRight") { stop(); show(cur.ply + 1, true); e.preventDefault(); }
});

/* Back from a game started with "Play again" (v5.8): My games opens at the latest game at the same
   position as the one played again (usually the one just played), as if it had been tapped in the
   list, so the card's back arrow goes to the list (js/rpnav.js showGames). */
export function latestAt(k){
  const g = games.find(x => x.key === k);
  if (!g) return null;
  let to = g;
  for (const x of games) if (posKey(x) === posKey(g) && +new Date(x.at) > +new Date(to.at)) to = x;
  return to.key;
}

/* v7.1: your games at one position, newest first, for My course's open row (js/courses.js), and the
   line each one is drawn with there (the same as My level's game lines) */
export async function gamesAt(id){ await refresh(); return games.filter(g => g.id === id); }
// v9.7: your record there, once gamesAt() has them: {best, fast, wins}
export const recordAt = id => recs.get(id) || {best: 0, fast: null, wins: 0};
export const gameLineHtml = g => gameLine(g, true);

// Leaving My games: stop a game playing through
export function leave(){ stop(); listTop = 0; hideUndo(); document.dispatchEvent(new CustomEvent("pe-daily", {detail: false})); }

// v6.9: each time My games opens (js/rpnav.js) your games are fetched again: you may have played since
let loading = null;
export function refresh(){ return loading || (loading = fetchAll().finally(() => { loading = null; })); }
async function fetchAll(){
  signedOff = false;
  if (!load()) { games = []; loaded = false; rated = undefined; ratedP = null; paintRep(); return; }
  paintRep();
  if (!games.length) $("#rp-list").innerHTML = `<p class="empty">Loading your games…</p>`;
  try {
    games = await fetchGames(); loaded = true; ratedP = null;
  } catch (e) {
    if (e.status === 401) { signedOff = true; paintRep(); return; }
    if (!games.length) $("#rp-list").innerHTML = $("#in-all").innerHTML = `<p class="empty">Couldn’t load your games. Check you’re online and try again.</p>`;
    return;
  }
  drawList();
  loadFavs();
}
