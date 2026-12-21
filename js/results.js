/* playendgames+ – js/results.js
   End of game, Watch a solution and the share text.
   One of the app's script files (modules): what it uses from the others is listed below. */

import { strength, solutionWatchedToday, SOLUTION_COST } from "./train-core.js";
import { showRecords } from "./records.js";
import { $ } from "./dom.js";
import { POSITION_ID, TODAY } from "./positions.js";
import { flip, G, loadFen, over } from "./state.js";
import { gameResult, moveList, plusRating, render, updateStatus, whiteAccuracy } from "./screen.js";
import { tick } from "./clock.js";
import { uciMove } from "./moves.js";
import { Engine } from "./engine.js";
import { holdEnd, rateAt } from "./analysis.js";
import { ordinal, readStreak, recordAttempt, recordPlay, recordWin } from "./storage.js";
import { ratingAfter, saveTry, solutionWatched } from "./cloud.js";
import { endCourseCard } from "./courses.js";   // v6.16
import { signedIn } from "./account.js";
import { shareLink } from "./shared.js";
import { levelName, setBadge, weekdayName } from "./level.js";
import { updateMoments } from "./keymoments.js";
import { enginePlay } from "./tablebase.js";
import { slide } from "./slide.js";   // v8.4

// Today's position being played, with a known level (for the badge and the share text, from v4.3)
const dailyLevel = () => G.fen0 === TODAY.fen && TODAY.difficulty ? TODAY.difficulty : null;

/* =====================================================================
   8. END OF GAME
   Fills in the result screen and shows it 0.9 s after mate or a draw.
   ===================================================================== */
export function showEnd(c){
  const box = $("#end");
  // While the solution plays (and once it has finished) there is no result screen,
  // and no streak or try is counted. Restart, Home or Today's endgame leave it.
  if (G.watch) { clearTimeout(G.endT); box.classList.remove("show"); return; }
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

  // Streak (no full stop at the end)
  const was = readStreak();
  recordPlay();
  G.attempt = recordAttempt();   // 1 for the first try at today's position
  if (gameResult() === "win") recordWin();   // v6.14: "Try 3 (won 1)" on the status line
  const rWas = signedIn() && G.rating ? {...G.rating} : null;   // v6.10: the rating before this game
  saveTry(false);                // to the account, if signed in (js/cloud.js)
  endCourseCard();               // v6.16: after a training game in your course, the course card
  // v6.10: a game that may move the rating (the first try at this position today, at Master strength;
  // the database decides the rest): its new rating, once the game is saved (ratingAfter, js/cloud.js)
  const rateP = rWas && G.attempt === 1 && strength() === "2200" ? ratingAfter(rWas).catch(() => null) : null;
  const sr = readStreak();
  // The streak went up today (v4.9): played yesterday too, so the streak screen spins in first.
  // From 2 days, as the start screen's greeting; once a day (recordPlay only counts the first game)
  const up = sr.n >= 2 && sr.n > was.n && sr.last !== was.last ? sr.n : 0;
  // The streak ("4 days") opens the streak screen again (v4.11), signed in or not
  $("#ende").innerHTML = "You’re on a <button type=\"button\" class=\"stk-link\" id=\"ende-n\" aria-label=\"" + sr.n + " day streak: show the streak screen\">" + sr.n + " day</button> streak";   // "4 day streak" (v4.14)
  $("#ende-n").addEventListener("click", () => showStreak({streak: readStreak().n, streakUp: false, dw: G.dw, winsUp: false, again: true}, () => $("#ende-n").focus()));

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
  }
  $("#endt").innerHTML = t + " <span class=\"try\">" + ordinal(G.attempt) + " try</span>"; $("#endd").textContent = d;
  setBadge($("#end-lvl"), dailyLevel());   // "Grandmaster" at the top of the box, above +score, for today's position (v4.3; moved in v4.4)
  $("#endwatch").hidden = !watchAvailable();   // "Watch solution" link
  updateMoments();   // Key moments in Show insights (v4.16); filled in further as the analysis comes in
  setMore(false);    // the result screen always opens with the insights folded (v4.18)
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
  // Daily wins (v4.9): the first win of the day at today's daily position adds one. The count is
  // the account's (profiles.daily_wins, fetched when a game starts: js/cloud.js); the database adds
  // the same one itself when the try is saved (record_try)
  const wonDaily = t === "Win" && G.fen0 === TODAY.fen && TODAY.saved;
  let winsUp = false;
  if (G.dw && wonDaily && G.dw.last !== TODAY.day) { G.dw = {n: G.dw.n + 1, last: TODAY.day}; winsUp = true; }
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
   too) or the daily wins up (your first win of the day at today's daily position, signed in),
   so it can show twice in a day. The streak number grows for a moment if the streak went up;
   the next segment round the badge's ring fills in if the daily wins went up; or both.
   It stays until you tap anywhere (or press a key), then spins round to the result screen.
   ===================================================================== */
const NEW_BADGE_MS = 1700;       // a win that reaches a badge: the ring fills, then the new badge pops in
const RATE_WAIT_MS = 2500;       // v6.10: the longest the final position waits for a new rating (after the usual 900 ms)
const COUNT_MS = 800;            // v6.10: the rating counting to the new one

/* Daily wins badge (v4.9): daily positions won on their day, like parkrun's milestones, so it
   never goes back to 0. Badges at 5, 10, 25, then every 25 (50, 75, 100 …): a shield with the +
   at the top, the number, and a band in the badge's colour, inside a ring of one segment per win
   from this badge to the next. Signed in only. */
export function milestones(w){
  const at = m => m < 5 ? 5 : m < 10 ? 10 : m < 25 ? 25 : (Math.floor(m / 25) + 1) * 25;   // the next one after m
  let got = 0;
  for (let m = 5; m <= w; m = at(m)) got = m;
  return {got, next: at(w)};
}
const BAND = {5: "#5A6B7B", 10: "#2F7A86", 25: "#24507A", 50: "#6B4A8A", 75: "#8C3D4F"};   // 100+: ink with a gold edge
const SHIELD = "M50 6 L88 18 V48 C88 72 70 88 50 96 C30 88 12 72 12 48 V18 Z";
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
    else if (i < done) ring += `<path d="${d}" fill="none" stroke="var(--accent)" stroke-width="7"/>`;
  }
  const g = 'transform="translate(19.6 18.4) scale(0.608)"';
  if (!got) return ring + `<g ${g}><path d="${SHIELD}" fill="var(--panel)" stroke="var(--line)" stroke-width="4" stroke-dasharray="8 6"/>`
    + `<path d="M50 16v14M43 23h14" stroke="var(--muted)" stroke-width="4" stroke-linecap="round"/>`
    + `<text x="50" y="68" text-anchor="middle" font-family="Inter, system-ui, sans-serif" font-weight="800" font-size="34" fill="var(--muted)">5</text></g>`;
  const band = BAND[got] || "#1B2733", edge = got >= 100 ? "#C9A227" : band;
  return ring + `<g ${g}><clipPath id="stk-clip"><path d="${SHIELD}"/></clipPath><path d="${SHIELD}" fill="var(--panel)"/>`
    + `<rect width="100" height="34" fill="${band}" clip-path="url(#stk-clip)"/>`
    + `<path d="M50 13v16M42 21h16" stroke="#fff" stroke-width="5" stroke-linecap="round"/>`
    + `<path d="${SHIELD}" fill="none" stroke="${edge}" stroke-width="4.5"/>`
    + `<text x="50" y="72" text-anchor="middle" font-family="Inter, system-ui, sans-serif" font-weight="800" font-size="${got >= 100 ? 29 : 34}" letter-spacing="-1" fill="var(--ink)">${got}</text></g>`;
}
// The badge for w daily wins; up: this game added the last one (its segment fills in)
function drawBadge(w, up){
  const b = $("#stk-badge"), svg = $("#stk-svg"), {got, next} = milestones(w);
  // v6.10: "11 daily games won" (the "· 14 more to 25+" is only read out, in the card's label).
  // v6.11: the whole line is only read out (no line under the badge)
  const wl = w === 1 ? "1 daily game won" : w + " daily games won";
  const line = got && got === w && up ? "New badge! " + wl : wl;
  const more = (next - w) + " more to " + next + "+";
  $("#stk-wl").innerHTML = "<b>" + w + " won</b> · next badge at " + next;   // v7.0
  const now = () => svg.innerHTML = `<svg viewBox="0 0 100 100" width="170" height="170" aria-hidden="true">${badgeSvg(got, next - got, w - got, -1)}</svg>`;
  b.classList.remove("pop");
  if (up && got === w) {
    // Reached a badge: the last segment of the old ring fills in, then the new badge pops in
    const before = milestones(w - 1).got;
    svg.innerHTML = `<svg viewBox="0 0 100 100" width="170" height="170" aria-hidden="true">${badgeSvg(before, w - before, w - before - 1, w - before - 1)}</svg>`;
    const still = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
    const show = () => { now(); void b.offsetWidth; b.classList.add("pop"); };
    if (still) show(); else setTimeout(show, NEW_BADGE_MS);
    b.setAttribute("aria-label", got + "+ badge. " + line + ". " + more);
    b.hidden = false;
    return;
  } else if (up) {
    svg.innerHTML = `<svg viewBox="0 0 100 100" width="170" height="170" aria-hidden="true">${badgeSvg(got, next - got, w - got - 1, w - got - 1)}</svg>`;
  } else now();
  b.setAttribute("aria-label", (got ? got + "+ badge. " : "") + line + ". " + more);
  b.hidden = false;
}
/* o.home (v5.15): opened from the start screen's "10 day" link, so a tap anywhere flips back to the
   start screen (toRes) and the button says so */
/* v6.10: the rating card. v6.11: "Your rating is" ("Your provisional rating is" for the first 20 rated
   games) over the rating with a comma (1,313); today's change is no longer shown. o.rc {from, to}: this game moved it, so it
   counts from the old rating to the new one, growing for a moment; o.rateP: this game may still move
   it once it's saved (the streak screen came in for the streak or a daily win), so the card catches up */
const fmt = n => Number(n).toLocaleString("en-GB");
function rateLabel(){ $("#stk-rl").textContent = "Your rating is"; }   // v7.0: "provisional" dropped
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
  rateLabel(now.n);
  $("#stk-rn").textContent = fmt(now.from);
  if (o.rc) setTimeout(() => countTo(o.rc.from, o.rc.to), 0);
  else if (o.rateP) o.rateP.then(rc => {
    if (rc && $("#streak").classList.contains("show")) { rateLabel(rc.n); countTo(rc.from, rc.to); deltaPill($("#stk-rd"), rc.to - rc.from); }
  });
  return ". Rating " + fmt(now.to) + (o.rc && o.rc.to !== o.rc.from ? ", " + (o.rc.to > o.rc.from ? "up " : "down ") + Math.abs(o.rc.to - o.rc.from) : "");
}
export function showStreak(o, toRes){
  const s = $("#streak");
  $("#stk-x").textContent = o.home || o.leave ? "Tap to go back" : "Tap to see your result";
  s.classList.toggle("home", !!o.home);   // above the start screen
  $("#stk-n").textContent = o.streak;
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
    if (o.dw) drawBadge(o.dw.n, o.winsUp);
    const rl = drawRating(o);
    $("#stk-t").textContent = "You’re on a " + o.streak + " day streak" + rl;   // for screen readers
    void s.offsetWidth; s.classList.toggle("bump", !!o.streakUp);   // the streak number grows for a moment
    s.focus();
  });
  document.addEventListener("click", go, true); addEventListener("keydown", go, true);   // a tap anywhere on the page
}

/* =====================================================================
   8a. WATCH SOLUTION  (link on the result screen under Play again)
   The board goes back to the starting position and Stockfish at full
   strength plays both White and Black, one move every WATCH_MS or so,
   until mate or a draw. You can't move meanwhile; it doesn't count as a
   try and doesn't touch the streak. Restart, Home or Today's endgame
   stop it.
   watchAvailable() decides whether the link is shown. From v4.18 to v6.10 it was hidden for today's
   endgame (so the day's solution wasn't one tap away). From v6.11 it shows for every position, but
   for today's it costs 10 off the +score of every later try at it that day (the game just played
   keeps its +score; the rating isn't touched, as only the day's first try counts towards it).
   ===================================================================== */
export const WATCH_MS = 900;   // shortest gap between moves (the engine itself thinks for SF_PLAY_MS)
export function watchAvailable(){ return true; }
const isToday = () => !!TODAY.fen && G.fen0 === TODAY.fen;
// The cost line shows for today's position until its solution has been watched (it's paid once a day)
export function watchCosts(){ return isToday() && !solutionWatchedToday(); }

export function watchSolution(){
  if (isToday()) solutionWatched();   // v6.11: −10 +score in later tries today (js/cloud.js)
  flip(() => {
    $("#end").classList.remove("show");
    loadFen(G.fen0 || TODAY.fen);
    G.watch = true; G.endShown = true;   // endShown: leaving part-way never counts as a try
    render();
    watchStep(G.ver);
  });
}

// Play one engine move for the side to move, then the next, until the game is over
export function watchStep(v){
  if (G.ver !== v || !G.watch || !G.chess) return;
  if (over()) { G.busy = false; render(); return; }
  G.busy = true; updateStatus();
  const fen = G.chess.fen();
  Promise.all([enginePlay(fen, Infinity), new Promise(r => setTimeout(r, WATCH_MS))]).then(([uci]) => {   // the tablebase from 7 pieces (v4.20)
    if (G.ver !== v || !G.watch || G.chess.fen() !== fen) return;   // stopped or reloaded meanwhile
    const m = uci ? uciMove(G.chess, uci) : null;
    G.busy = false;
    if (!m) { render(); return; }
    const mv = G.chess.move({from: m.from, to: m.to, promotion: m.promotion});
    G.fens.push(G.chess.fen());
    G.last = [m.from, m.to];
    render();
    watchStep(v);   // after the last move this draws the board again, so the slide comes after it
    slide($("#board"), mv);   // v8.4
  });
}

// Text for "Share result". Comprehensive (Settings → Share text, v5.15; Standard is just above the return)
/* Example:
     playendgames.com
     +score 72              (a score out of 100: ‼️ added at 90 or more, ❗ at 80 or more)
     position D1 checkmate 🥇      (checkmate 🥇 on the 1st try, checkmate 🎉 after that · draw 🤦‍♂️ · loss 😱)
     🎯 accuracy 100%
     ⏱️ time 0:10
     🔁 2 ⬅️ 1 🎚️ 3           (🔁 which try this was at today's position · ⬅️ takebacks used ·
                              🎚️ opponent level: 1 Beginner · 2 Intermediate · 3 Master · 4 Grandmaster)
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
    return ["Can you win this position?", lost || pr === null ? "" : "My +score " + pr + flag, shieldLine(), "https://" + shareLink()].filter(Boolean).join(NL);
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
    "🔁 " + (G.attempt || 1) + " ⬅️ " + (3 - G.undos) + " 🎚️ " + levelNo(),
    moveRow(8)    // 8 squares per line, like a chessboard; fixed lines so every chat app shows them the same way
  ].filter(Boolean).join(NL);
}

// Share text style (v5.15): "standard" (the default) or "full" (Comprehensive), kept in this browser as "pe-share"
export function shareStyle(){ try { return localStorage.getItem("pe-share") === "full" ? "full" : "standard"; } catch (e) { return "standard"; } }

// Opponent level 1–4 for the share text, from Opponent strength in Settings
export function levelNo(){ return ({"1200": 1, "1700": 2, "2200": 3, "full": 4})[strength()] || 3; }   // master for training positions (v5.5)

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

/* "Show insights" / "Hide insights" on the result screen (v4.4 as "Show more" / "Show less";
   renamed in v4.18). Folded, the move-rating pills, the level badge, Today's best and the Key
   moments are hidden and a colour bar sums up the game; open, they show. From v4.18 every
   result screen opens folded (before, the choice was remembered as "pe-more").
   The game screen always shows the pills. */
const moreInfo = $("#tally").closest(".info");   // the info panel (moves into the result screen and back)
export function setMore(open){
  moreInfo.classList.toggle("more", open);
  $("#more-tog").setAttribute("aria-expanded", open ? "true" : "false");
  $("#more-lb").textContent = open ? "Hide insights" : "Show insights";
}
setMore(false);
try { localStorage.removeItem("pe-more"); } catch (e) {}   // no longer used (v4.18)
$("#more-tog").addEventListener("click", () => setMore(!moreInfo.classList.contains("more")));
