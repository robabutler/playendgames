/* playendgames+ – js/results.js
   End of game and the share text.
   One of the app's script files (modules): what it uses from the others is listed below. */

import { isTodays } from "./train-core.js";
import { showRecords } from "./records.js";
import { $ } from "./dom.js";
import { POSITION_ID, TODAY } from "./positions.js";
import { FLIP_MAX_W, flip, G } from "./state.js";
import { gameResult, moveList, plusRating, whiteAccuracy } from "./screen.js";
import { tick } from "./clock.js";
import { holdEnd, rateAt } from "./analysis.js";
import { ordinal, readStreak, recordAttempt, recordPlay, recordWin } from "./storage.js";
import { countDailyWin, ratingAfter, saveTry } from "./cloud.js";
import { endCourseCard } from "./courses.js";   // v6.16
import { signedIn } from "./account.js";
import { shareLink } from "./shared.js";
import { levelName, setBadge, weekdayName } from "./level.js";
import { held, HOLD_MOVES } from "./hold.js";   // v10.8
import { updateMoments } from "./keymoments.js";

// Today's position being played, with a known level (for the badge and the share text, from v4.3)
const dailyLevel = () => isTodays() && TODAY.difficulty ? TODAY.difficulty : null;

/* =====================================================================
   8. END OF GAME
   Fills in the result screen and shows it 0.9 s after mate or a draw.
   ===================================================================== */
export function showEnd(c){
  const box = $("#end");
  if (!c.game_over()) { clearTimeout(G.endT); G.endShown = false; box.classList.remove("show"); return; }
  if (G.endShown) return;   // only fill it in once per game
  // The game ended on a move that threw away a win. Hold the result screen (and the
  // streak / try count) so the "Oh no…" box can offer a takeback; its Play on still opens it.
  // (v5.10: the See result button under the board was removed; the result screen opens by itself)
  if (holdEnd()) { clearTimeout(G.endT); box.classList.remove("show"); return; }
  G.endShown = true;
  showRecords();   // Best / Fastest under Accuracy and Time (v5.1)
  moveList();      // and a new fewest under Moves (v5.2)
  const nd = $("#end-nudge"); if (nd) nd.hidden = true;   // the account nudge only shows after sharing (v3.18)

  // Streak (v9.3: no longer on the result screen; the start screen and the streak screen have it)
  const was = readStreak();
  recordPlay();
  G.attempt = recordAttempt();   // 1 for the first try at today's position
  const good = gameResult() === "win" || held();   // v10.8: a held draw counts as a win
  if (good) recordWin();   // v6.14: "Try 3 (won 1)" on the status line
  const rWas = signedIn() && G.rating ? {...G.rating} : null;   // v6.10: the rating before this game
  saveTry(false);                // to the account, if signed in (js/cloud.js)
  endCourseCard(good);   // v9.3: the next recommended game, and Just mastered (js/courses.js)
  // v6.10: a game that may move the rating (the first try at this position today, at Master strength;
  // the database decides the rest): its new rating, once the game is saved (ratingAfter, js/cloud.js)
  const rateP = rWas && G.attempt === 1 && !G.hold ? ratingAfter(rWas).catch(() => null) : null;
  const sr = readStreak();
  // The streak went up today (v4.9): played yesterday too, so the streak screen spins in first.
  // From 2 days, as the start screen's greeting; once a day (recordPlay only counts the first game)
  const up = sr.n >= 2 && sr.n > was.n && sr.last !== was.last ? sr.n : 0;

  // Result and reason (no full stop at the end of the reason line)
  // Heading from your side (White), with the try number: "Win 3rd try"
  let t, d;
  const me = G.human;
  if (G.timeUp) { t = "Loss"; d = "Time ran out"; }
  else if (c.in_checkmate()) {
    t = c.turn() === me ? "Loss" : "Win"; d = "Checkmate";
    // A win says how many takebacks were used, e.g. "Checkmate with 2 takebacks"
    const tbu = 3 - G.undos;
    if (t === "Win" && tbu > 0) d = "Checkmate with " + tbu + (tbu === 1 ? " takeback" : " takebacks");
  }
  else {
    t = "Draw";
    d = c.in_stalemate() ? "Stalemate" : c.insufficient_material() ? "Insufficient material" : c.in_threefold_repetition() ? "Threefold repetition" : "Fifty-move rule";
    if (held()) { t = "Draw held"; if (G.holdDone) d = HOLD_MOVES + " moves"; }   // v10.8
  }
  $("#endt").innerHTML = t + " <span class=\"try\">" + ordinal(G.attempt) + " try</span>"; $("#endd").textContent = d;
  setBadge($("#end-lvl"), dailyLevel());   // "Grandmaster" at the top of the box, above +score, for today's position (v4.3; moved in v4.4)
  updateMoments();   // Key moments (v4.16); filled in further as the analysis comes in
  setMore(false);    // the result screen always opens with the key moments folded (v4.18)
  moveList();        // the move score in place of the move count, after a win with a par (v4.21)

  // Time taken (a hidden line, used by the share text)
  tick();
  const sec = G.t0 === null ? 0 : Math.floor(((G.tEnd === null ? Date.now() : G.tEnd) - G.t0) / 1000);
  const hh = Math.floor(sec / 3600), mm = Math.floor(sec % 3600 / 60), ss = String(sec % 60).padStart(2, "0");
  const time = !sec ? "–" : hh ? hh + ":" + String(mm).padStart(2, "0") + ":" + ss : mm + ":" + ss;   // "–" under a second, as on the clock
  $("#ends").textContent = "Time " + time;

  // Show after a short pause so you see the final move first
  clearTimeout(G.endT);
  const toRes = () => { box.classList.add("show"); $("#endshare").focus(); };
  // Daily wins (v4.9): the first win at today's daily position adds one, and from v9.6 at an earlier one tried on
  // its day. The count is the account's (profiles.daily_wins); the database adds the same one itself (record_try)
  const winsUp = t === "Win" && countDailyWin();
  const o = {streak: sr.n, streakUp: !!up, dw: G.dw, winsUp, rateP};
  // v6.10: the streak screen also comes in when the rating moves. The game has to be saved first
  // (after its +score is worked out), so with nothing else new it waits up to RATE_WAIT_MS for the
  // new rating; if the streak screen is up already, the rating card catches up when it comes
  const v = G.ver;
  G.endT = setTimeout(async () => {
    if (!G.chess.game_over() || holdEnd()) return;
    if (up || winsUp) { showStreak(o, toRes); return; }
    if (!rateP) { flip(toRes); return; }
    const rc = await Promise.race([rateP, new Promise(r => setTimeout(() => r(null), RATE_WAIT_MS))]);
    if (G.ver !== v || !G.chess.game_over() || box.classList.contains("show") || $("#streak").classList.contains("show")) return;   // left meanwhile
    if (rc) showStreak({...o, rc}, toRes); else flip(toRes);
  }, 900);
}

/* =====================================================================
   8b. STREAK SCREEN  (from v4.9)
   Spins in before the result screen when a game puts the streak up (you played yesterday
   too) or the daily wins up (your first win at a daily position you tried on its day, signed in),
   so it can show twice in a day. The streak number grows for a moment if the streak went up;
   then, if the daily wins went up, the next segment round the badge's ring fills in and the shield turns (v10.10).
   It stays until you tap anywhere (or press a key), then spins round to the result screen.
   ===================================================================== */
// v10.10: the shield turns when a daily win fills a segment. All in ms
const FLIP_WAIT = 900;           // once the screen has spun in
const NUMBERS_MS = 1400;         // the rating and the streak grow first (js countTo(), style.css stk-bump)
const SEG_MS = 600;              // the segment filling (style.css stk-seg)
const TURN_MS = 800, TURNS_MS = 1600;   // one turn for a segment; three for a new shield
const RATE_WAIT_MS = 2500;       // v6.10: the longest the final position waits for a new rating (after the usual 900 ms)
const COUNT_MS = 800;            // v6.10: the rating counting to the new one

/* Daily wins badge (v4.9): daily positions won (v9.6: later too, if tried on their day), like parkrun's milestones, so it
   never goes back to 0. Badges at 5, 10, 25, then every 25 (50, 75, 100 …): a shield in the badge's colour with the +
   at the top and the number, inside a ring of one segment per win
   from this badge to the next. Signed in only. */
export function milestones(w){
  const at = m => m < 5 ? 5 : m < 10 ? 10 : m < 25 ? 25 : (Math.floor(m / 25) + 1) * 25;   // the next one after m
  let got = 0;
  for (let m = 5; m <= w; m = at(m)) got = m;
  return {got, next: at(w)};
}
// v10.5: the whole shield in its colour, [light mode, dark mode], a new colour every 100, lighter to darker; white + and
// number (at least 3:1 on every one). 500 and up: near-black with a gold edge
const SHADE = {0: ["#6495CB", "#6495CB"], 5: ["#5588C4", "#5C8FCA"], 10: ["#4079B8", "#4F84C0"], 25: ["#2F6399", "#4377B2"], 50: ["#24507A", "#396AA2"], 75: ["#163655", "#315D91"],
  100: ["#9A78CC", "#9A78CC"], 125: ["#8058BD", "#8B68C4"], 150: ["#633F9C", "#7C58B8"], 175: ["#432570", "#6C4AA6"],
  200: ["#3F9A5C", "#3F9A5C"], 225: ["#2F7F49", "#37894F"], 250: ["#236338", "#2F7843"], 275: ["#164A28", "#286839"],
  300: ["#DE6E1A", "#DE6E1A"], 325: ["#C25A12", "#CA6014"], 350: ["#9E440B", "#B25210"], 375: ["#743006", "#9A450C"],
  400: ["#BC8A00", "#BC8A00"], 425: ["#A07400", "#A67900"], 450: ["#805C04", "#906900"], 475: ["#604404", "#7B5900"]};
const SHADE_TOP = ["#1B2733", "#0B1116"], GOLD = "#C9A227";
const SHIELD = "M50 6 L88 18 V48 C88 72 70 88 50 96 C30 88 12 72 12 48 V18 Z";
// The shield by itself, 100 x 100 (.shd in style.css picks the mode's colour). got: 0 = none yet, a dashed edge in the
// colour behind it (back) and the first badge's 5
export function shieldSvg(got, back = "var(--panel)"){
  const [l, d] = SHADE[got] || SHADE_TOP, edge = got >= 500 ? `stroke="${GOLD}" stroke-width="4.5"` : got ? "" : `stroke="${back}" stroke-width="4" stroke-dasharray="8 6"`;
  return `<path class="shd${edge ? "" : " e"}" style="--l:${l};--d:${d}" d="${SHIELD}" ${edge}/><path d="M50 13v16M42 21h16" stroke="#fff" stroke-width="5" stroke-linecap="round"/>`
    + `<text x="50" y="72" text-anchor="middle" font-family="Inter, system-ui, sans-serif" font-weight="800" font-size="${got >= 1000 ? 24 : got >= 100 ? 29 : 34}" letter-spacing="-1" fill="#fff">${got || 5}</text>`;
}
function arc(a0, a1){
  const p = a => [50 + 45 * Math.cos((a - 90) * Math.PI / 180), 50 + 45 * Math.sin((a - 90) * Math.PI / 180)].map(v => v.toFixed(2)).join(" ");
  return "M" + p(a0) + " A45 45 0 " + (a1 - a0 > 180 ? 1 : 0) + " 1 " + p(a1);
}
// got: the badge (0 = none yet), total: segments to the next, done: filled, fresh: index of the one that fills in now
export function badgeSvg(got, total, done, fresh){
  const gap = total > 12 ? 3.2 : 5, step = 360 / total;
  let ring = "";
  for (let i = 0; i < total; i++) {
    const d = arc(i * step + gap / 2, (i + 1) * step - gap / 2);
    ring += `<path d="${d}" fill="none" stroke="var(--line)" stroke-width="5"/>`;
    if (i === fresh) ring += `<path class="seg-new" d="${d}" pathLength="1" fill="none" stroke="var(--accent)" stroke-width="7"/>`;
    else if (i < done) ring += `<path class="seg-on" d="${d}" fill="none" stroke="var(--accent)" stroke-width="7"/>`;
  }
  return ring + `<g transform="translate(19.6 18.4) scale(0.608)"><g class="shg">${shieldSvg(got)}</g></g>`;
}
// v10.10: turns the shield like a coin: narrower, edge-on, wider again, so its number is never back to front. grow: how
// much bigger half-way; at the edge after `edge` turns, swap() changes what's on it. on(): false stops it
function turn(g, turns, ms, grow, on, edge, swap){
  return new Promise(ok => {
    let t0 = 0;
    requestAnimationFrame(function f(now){
      if (!on()) return;
      if (!t0) t0 = now;
      const k = Math.min(1, (now - t0) / ms), at = turns * (k < .5 ? 2 * k * k : 1 - 2 * (1 - k) * (1 - k)), s = 1 + grow * Math.sin(Math.PI * k);
      if (swap && at >= edge) { swap(); swap = null; }
      if (k === 1) { g.removeAttribute("transform"); ok(); return; }
      g.setAttribute("transform", `translate(50 50) scale(${Math.max(.03, Math.abs(Math.cos(2 * Math.PI * at))) * s} ${s}) translate(-50 -50)`);
      requestAnimationFrame(f);
    });
  });
}
/* The badge for w daily wins; up: this game added the last one. v10.10: once ready (the other numbers have grown) its
   segment fills in and, on phones, the shield turns once; for a new shield it turns three times and lands on the new
   number, the ring empties and the congratulations fade in. Bigger screens: the fill, and a new shield pops in */
let badgeRun = 0;
function drawBadge(w, up, ready){
  const b = $("#stk-badge"), svg = $("#stk-svg"), {got, next} = milestones(w), run = ++badgeRun;
  // v6.10: "11 daily games won" (the "· 14 more to 25+" is only read out, in the card's label).
  // v6.11: the whole line is only read out (no line under the badge)
  const wl = w === 1 ? "1 daily game won" : w + " daily games won", fresh = up && got === w;
  const line = fresh ? "New badge! " + wl : wl, more = (next - w) + " more to " + next + "+";
  const words = (n, to) => $("#stk-wl").innerHTML = "<b>" + n + " won</b> · next badge at " + to;   // v7.0
  const draw = (g, n, done, i) => svg.innerHTML = `<svg viewBox="0 0 100 100" width="170" height="170" aria-hidden="true">${badgeSvg(g, n - g, done, i)}</svg>`;
  const now = () => { draw(got, next, w - got, -1); words(w, next); };
  b.classList.remove("pop", "empty"); $("#stk-new").classList.remove("on"); $("#stk-new").hidden = !fresh;
  b.setAttribute("aria-label", (got ? got + "+ badge. " : "") + line + ". " + more);
  b.hidden = false;
  const mm = q => !!(window.matchMedia && matchMedia(q).matches);
  const congrats = () => { if (fresh) $("#stk-new").classList.add("on"); };
  if (!up || mm("(prefers-reduced-motion: reduce)")) { now(); congrats(); return; }
  const g0 = fresh ? milestones(w - 1).got : got, n0 = fresh ? w : next, phone = mm("(max-width: " + FLIP_MAX_W + "px)");
  const on = () => run === badgeRun && $("#streak").classList.contains("show");
  const wait = ms => new Promise(ok => setTimeout(() => { if (on()) ok(); }, ms));   // closed meanwhile: it ends there
  draw(g0, n0, w - g0 - 1, -1); words(fresh ? w - 1 : w, n0);
  (async () => {
    await ready; await wait(0);
    draw(g0, n0, w - g0 - 1, w - g0 - 1);   // the segment fills
    const g = svg.querySelector(".shg");
    if (!fresh) { if (phone) await turn(g, 1, TURN_MS, 0, on); return; }
    await wait(SEG_MS);
    if (phone) {
      await turn(g, 3, TURNS_MS, .25, on, 1.75, () => { g.innerHTML = shieldSvg(got); });
      b.classList.add("empty"); await wait(300); b.classList.remove("empty"); now();
    } else { now(); void b.offsetWidth; b.classList.add("pop"); }
    congrats();
  })();
}
// When the rating and the streak have grown: straight away if neither moves (o as in showStreak())
function numbersDone(o){
  const wait = ms => new Promise(ok => setTimeout(ok, ms));
  const first = wait(o.streakUp || o.rc ? NUMBERS_MS : FLIP_WAIT);
  if (o.rc || !o.rateP) return first;
  return Promise.all([first, Promise.race([o.rateP.then(rc => rc ? wait(NUMBERS_MS) : 0), wait(RATE_WAIT_MS + NUMBERS_MS)])]);
}
/* o.home (v5.15): opened from the start screen's "10 day" link, so a tap anywhere flips back to the
   start screen (toRes) and the button says so */
/* v6.10: the rating card. "Rating" (v9.4; "Your rating is" before) over the rating with a comma (1,313); today's change is no longer shown. o.rc {from, to}: this game moved it, so it
   counts from the old rating to the new one, growing for a moment; o.rateP: this game may still move
   it once it's saved (the streak screen came in for the streak or a daily win), so the card catches up */
const fmt = n => Number(n).toLocaleString("en-GB");
// v7.0: a pill under a number for what this game changed: "+8" (green), "−5" (grey); none when nothing changed
function deltaPill(el, d){
  el.hidden = !d;
  if (!d) return;
  el.textContent = (d > 0 ? "+" : "−") + Math.abs(d);
  el.classList.toggle("dn", d < 0);
  el.setAttribute("aria-label", (d > 0 ? "up " : "down ") + Math.abs(d));
}
function countTo(from, to){
  const el = $("#stk-rn"), s = $("#streak");
  const still = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (still) { el.textContent = fmt(to); return; }
  s.classList.remove("rbump"); void s.offsetWidth; s.classList.add("rbump");
  const t0 = performance.now() + 500;   // with the grow (style.css: 0.5 s in)
  (function f(now){
    if (!s.classList.contains("show")) { el.textContent = fmt(to); return; }
    const k = Math.min(1, Math.max(0, (now - t0) / COUNT_MS)), e = 1 - Math.pow(1 - k, 3);
    el.textContent = fmt(Math.round(from + (to - from) * e));
    if (k < 1) requestAnimationFrame(f);
  })(performance.now());
}
function drawRating(o){
  const c = $("#stk-rc"), x = signedIn() ? G.rating : null;
  c.hidden = !x && !o.rc;
  deltaPill($("#stk-rd"), o.rc ? o.rc.to - o.rc.from : 0);
  if (c.hidden) return "";
  const now = o.rc || {from: x.r, to: x.r, n: x.n};
  $("#stk-rn").textContent = fmt(now.from);
  if (o.rc) setTimeout(() => countTo(o.rc.from, o.rc.to), 0);
  else if (o.rateP) o.rateP.then(rc => {
    if (rc && $("#streak").classList.contains("show")) { countTo(rc.from, rc.to); deltaPill($("#stk-rd"), rc.to - rc.from); }
  });
  return ". Rating " + fmt(now.to) + (o.rc && o.rc.to !== o.rc.from ? ", " + (o.rc.to > o.rc.from ? "up " : "down ") + Math.abs(o.rc.to - o.rc.from) : "");
}
export function showStreak(o, toRes){
  const s = $("#streak");
  s.classList.toggle("home", !!o.home);   // above the start screen
  $("#stk-n").textContent = o.streak; $("#stk-sw").textContent = o.streak === 1 ? "day" : "days";
  $("#stk-streak").hidden = false;   // v6.10: always the streak card (a 1-day streak too)
  deltaPill($("#stk-sd"), o.streakUp ? 1 : 0);   // v7.0: "+1" when this game added to the streak
  $("#stk-badge").hidden = true;
  s.classList.remove("bump", "rbump");
  let done = false;
  const go = () => {
    if (done || G.flipping) return; done = true;   // not while it's still spinning in
    document.removeEventListener("click", go, true); removeEventListener("keydown", go, true);
    flip(() => { s.classList.remove("show"); toRes(); });   // one flip: streak out, result in
  };
  flip(() => {
    s.classList.add("show");
    if (o.dw) drawBadge(o.dw.n, o.winsUp, o.winsUp ? numbersDone(o) : null);
    const rl = drawRating(o);
    $("#stk-t").textContent = (o.streak ? "You’re on a " + o.streak + " day streak" : "No streak at the moment") + rl;   // for screen readers
    void s.offsetWidth; s.classList.toggle("bump", !!o.streakUp);   // the streak number grows for a moment
    s.focus();
  });
  document.addEventListener("click", go, true); addEventListener("keydown", go, true);   // a tap anywhere on the page
}

export const WATCH_MS = 900;   // shortest gap between moves when Watch plays the line (js/peek.js)

// Text for "Share result". Comprehensive (Settings → Share text, v5.15; Standard is just above the return)
/* Example:
     playendgames.com
     +score 72              (a score out of 100: ‼️ added at 90 or more, ❗ at 80 or more)
     position D1 checkmate 🥇      (checkmate 🥇 on the 1st try, checkmate 🎉 after that · draw 🤦‍♂️ · loss 😱)
     🎯 accuracy 100%
     ⏱️ time 0:10
     🔁 2 ⬅️ 1                (🔁 which try this was at today's position · ⬅️ takebacks used)
     ✅🟩✅🟨✅🟥✅           (one square per move you made, 8 to a line, see moveRow) */
// POSITION_ID and POSITION_NAME: today's position, from js/positions.js
export const SITE = "playendgames.com";
/* Line break for the share text: CR LF, the standard for email, so line breaks
   survive when the text is pasted or shared into a mail app. */
export const NL = "\r\n";
// v7.2: the daily wins badge in the share text, "🛡️10+", once there's one (5 daily wins; signed in, as the badge)
function shieldLine(){
  const got = G.dw && typeof G.dw.n === "number" ? milestones(G.dw.n).got : 0;
  return got ? "🛡️" + got + "+" : "";
}
export function shareText(){
  // Result from your side (White); the side to move is the side mated
  const c = G.chess, me = G.human;
  let res = "";
  if (G.timeUp) res = "loss on time 😱";
  else if (c.in_checkmate()) res = c.turn() === me ? "loss 😱" : "checkmate " + ((G.attempt || 1) === 1 ? "🥇" : "🎉");
  else if (held()) res = "draw held " + ((G.attempt || 1) === 1 ? "🥇" : "🎉");   // v10.8
  else if (c.game_over()) res = "draw 🤦‍♂️";
  const a = whiteAccuracy(), p = plusRating(a);
  const pr = p === null ? null : Math.round(p);
  const ar = a === null ? null : Math.round(a);
  const flag = pr === null ? "" : pr >= 90 ? " ‼️" : pr >= 80 ? " ❗" : "";
  /* Standard share text (v5.15, the default; Settings → Share text): a challenge, your +score
     (left out after a loss, and when there isn't one) and the full link to the position, with
     https:// so every app makes it tappable (v6.7):
       Can you win this position?
       My +score 86 ❗
       https://playendgames.com/?p=D2527276
     Comprehensive is the full text below, as before. */
  if (shareStyle() !== "full") {
    const lost = G.timeUp || (c.in_checkmate() && c.turn() === me);
    return [G.hold ? "Can you hold this position?" : "Can you win this position?", lost || pr === null ? "" : "My +score " + pr + flag, shieldLine(), "https://" + shareLink()].filter(Boolean).join(NL);
  }
  return [
    shareLink(),   // from v3.17: links to the position played, e.g. playendgames.com/?p=D1234567 (js/shared.js)
    // From v4.3, today's position: its day and level, e.g. "📅 Sunday · Grandmaster"
    dailyLevel() ? "📅 " + weekdayName(TODAY.day) + " · " + levelName(dailyLevel()) : "",
    "+score " + (pr === null ? "–" : pr) + flag,
    shieldLine(),
    // The position played (from v3.14: a favourite's own code, not always today's)
    ((G.idOf && G.idOf(G.fen0)) ? "position " + G.idOf(G.fen0) : G.fen0 === TODAY.fen ? "position " + POSITION_ID : "own position") + (res ? " " + res : ""),
    "🎯 accuracy " + (ar === null ? "–" : ar + "%"),
    "⏱️ time " + $("#ends").textContent.replace(/^Time /, ""),
    "🔁 " + (G.attempt || 1) + " ⬅️ " + (3 - G.undos),
    moveRow(8)    // 8 squares per line, like a chessboard; fixed lines so every chat app shows them the same way
  ].filter(Boolean).join(NL);
}

// Share text style (v5.15): "standard" (the default) or "full" (Comprehensive), kept in this browser as "pe-share"
export function shareStyle(){ try { return localStorage.getItem("pe-share") === "full" ? "full" : "standard"; } catch (e) { return "standard"; } }

/* One square per move you made, first move first:
   ✅ Best (the engine's move, or one just as good; also Only move) · 🟩 Excellent / Good · 🟨 Inaccuracy ·
   🟥 Mistake / Blunder · ⬜ not yet rated. Your (White's) moves only. */
export function moveRow(perRow){
  const out = [];
  for (let k = 1; k < G.fens.length; k++) {
    const mover = G.fens[k - 1].split(" ")[1];
    if (mover !== G.human) continue;
    const r = rateAt(k);
    out.push(!r ? "⬜" : r.cls === "best" ? "✅" : r.cls === "inacc" ? "🟨" : r.cls === "mist" || r.cls === "blun" ? "🟥" : "🟩");
  }
  if (!perRow) return out.join("");
  const rows = [];
  for (let i = 0; i < out.length; i += perRow) rows.push(out.slice(i, i + perRow).join(""));
  return rows.join(NL);
}

/* "Show key moments" / "Hide key moments" on the result screen ("Show more" from v4.4, "Show insights"
   from v4.18, renamed in v9.0). Folded, the move-rating pills, the level badge, Today's best and the Key
   moments are hidden and a colour bar sums up the game; open, they show. From v4.18 every
   result screen opens folded (before, the choice was remembered as "pe-more").
   The game screen always shows the pills. */
const moreInfo = $("#tally").closest(".info");   // the info panel (moves into the result screen and back)
export function setMore(open){
  moreInfo.classList.toggle("more", open);
  $("#more-tog").setAttribute("aria-expanded", open ? "true" : "false");
  $("#more-lb").textContent = open ? "Hide key moments" : "Show key moments";
}
setMore(false);
try { localStorage.removeItem("pe-more"); } catch (e) {}   // no longer used (v4.18)
$("#more-tog").addEventListener("click", () => setMore(!moreInfo.classList.contains("more")));
