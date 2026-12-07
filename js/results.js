/* playendgames+ – js/results.js
   End of game, Watch a solution and the share text.
   One of the app's script files (modules): what it uses from the others is listed below. */

import { $ } from "./dom.js";
import { POSITION_ID, TODAY } from "./positions.js";
import { flip, G, loadFen, over } from "./state.js";
import { plusRating, render, updateStatus, whiteAccuracy } from "./screen.js";
import { tick } from "./clock.js";
import { uciMove } from "./moves.js";
import { Engine } from "./engine.js";
import { holdEnd, rateAt } from "./analysis.js";
import { ordinal, readStreak, recordAttempt, recordPlay } from "./storage.js";
import { saveTry } from "./cloud.js";
import { shareLink } from "./shared.js";
import { levelName, setBadge, weekdayName } from "./level.js";
import { rest, signedIn } from "./account.js";

// Today's position being played, with a known level (for the badge and the share text, from v4.3)
const dailyLevel = () => G.fen0 === TODAY.fen && TODAY.difficulty ? TODAY.difficulty : null;

/* =====================================================================
   8. END OF GAME
   Fills in the result screen and shows it 0.9 s after mate or a draw.
   ===================================================================== */
export function showEnd(c){
  const box = $("#end"), see = $("#seeres");
  // While the solution plays (and once it has finished) there is no result screen,
  // and no streak or try is counted. Restart, Home or Today's endgame leave it.
  if (G.watch) { clearTimeout(G.endT); box.classList.remove("show"); see.hidden = true; return; }
  if (!c.game_over()) { clearTimeout(G.endT); G.endShown = false; box.classList.remove("show"); see.hidden = true; return; }
  see.hidden = false;
  if (G.endShown) return;   // only fill it in once per game
  // The game ended on a move that threw away a win. Hold the result screen (and the
  // streak / try count) so the "Oh no…" box can offer a takeback; "See result" still opens it.
  if (holdEnd()) { clearTimeout(G.endT); box.classList.remove("show"); return; }
  G.endShown = true;
  const nd = $("#end-nudge"); if (nd) nd.hidden = true;   // the account nudge only shows after sharing (v3.18)

  // Streak (no full stop at the end)
  const was = readStreak();
  recordPlay();
  G.attempt = recordAttempt();   // 1 for the first try at today's position
  saveTry(false);                // to the account, if signed in (js/cloud.js)
  const sr = readStreak();
  // The streak went up today (v4.9): played yesterday too, so the streak screen spins in first.
  // From 2 days, as the start screen's greeting; once a day (recordPlay only counts the first game)
  const up = sr.n >= 2 && sr.n > was.n && sr.last !== was.last ? sr.n : 0;
  $("#ende").innerHTML = "You’re on a <b>" + sr.n + (sr.n === 1 ? " day" : " days") + "</b> streak";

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
  setBadge($("#end-lvl"), dailyLevel());   // "Grandmaster" at the top of the box, above +rating, for today's position (v4.3; moved in v4.4)
  $("#endwatch").hidden = !watchAvailable();   // "Watch solution" link

  // Time taken (a hidden line, used by the share text)
  tick();
  const sec = G.t0 === null ? 0 : Math.floor(((G.tEnd === null ? Date.now() : G.tEnd) - G.t0) / 1000);
  const hh = Math.floor(sec / 3600), mm = Math.floor(sec % 3600 / 60), ss = String(sec % 60).padStart(2, "0");
  const time = !sec ? "–" : hh ? hh + ":" + String(mm).padStart(2, "0") + ":" + ss : mm + ":" + ss;   // "–" under a second, as on the clock
  $("#ends").textContent = "Time " + time;

  // Show after a short pause so you see the final move first
  clearTimeout(G.endT);
  const toRes = () => { box.classList.add("show"); $("#endshare").focus(); };
  // Daily wins badge on the streak screen (v4.9): wins before today from the account, plus this one
  const wonDaily = t === "Win" && G.fen0 === TODAY.fen && TODAY.saved;
  const wins = up ? dailyWins(wonDaily) : null;
  G.endT = setTimeout(() => { if (G.chess.game_over() && !holdEnd()) { if (up) showStreak(up, toRes, wins, wonDaily); else flip(toRes); } }, 900);
}

/* =====================================================================
   8b. STREAK SCREEN  (from v4.9)
   When a game puts the streak up (you played yesterday too), the screen spins round to
   "You're on a 7 day streak" for STREAK_MS, then spins round again to the result screen.
   A tap or a key goes straight on. Once a day: the streak only goes up with the first game.
   ===================================================================== */
export const STREAK_MS = 2400;

/* Daily wins badge (v4.9), under the streak: how many daily positions you've won on their day,
   like parkrun's milestones, so it never goes back to 0. Badges at 5, 10, 25, then every 25
   (50, 75, 100 …), shown as "10+" with the logo's +. Signed in only (the count comes from the
   account: my_daily_wins in the database); hidden if it can't be fetched. */
export function milestones(w){
  const at = m => m < 5 ? 5 : m < 10 ? 10 : m < 25 ? 25 : (Math.floor(m / 25) + 1) * 25;   // the next one after m
  let got = 0;
  for (let m = 5; m <= w; m = at(m)) got = m;
  return {got, next: at(w)};
}
function dailyWins(wonDaily){
  if (PE_TEST || !signedIn()) return null;
  const today = TODAY.saved ? TODAY.day : null;
  return rest("rpc/my_daily_wins", {method: "POST", body: {p_before: today || new Date().toISOString().slice(0, 10)}})
    .then(n => typeof n === "number" ? n + (wonDaily ? 1 : 0) : null)
    .catch(() => null);
}
function drawBadge(w, wonDaily){
  const {got, next} = milestones(w), b = $("#stk-badge");
  const fresh = wonDaily && got && got === w;   // reached a badge with this win
  const wl = w === 1 ? "1 daily win" : w + " daily wins";
  b.querySelector(".bdg").classList.toggle("none", !got);
  $("#stk-bn").textContent = got || 5;
  $("#stk-bl").textContent = fresh ? "New badge! " + wl : wl + " · " + (next - w) + " more to " + next + "+";
  b.setAttribute("aria-label", (got ? got + "+ badge. " : "") + $("#stk-bl").textContent);
  b.classList.toggle("fresh", !!fresh);
  b.hidden = false;
}   // how long it stays, after it has spun in
function showStreak(n, toRes, wins, wonDaily){
  const s = $("#streak");
  $("#stk-n").textContent = n;
  $("#stk-t").textContent = "You’re on a " + n + " day streak";
  $("#stk-badge").hidden = true;
  if (wins) wins.then(w => { if (w != null) drawBadge(w, wonDaily); });
  // The week's dots: the last seven days of the streak, today's last (it pops in)
  $("#stk-dots").innerHTML = Array.from({length: 7}, (_, i) => `<i class="${i >= 7 - Math.min(n, 7) ? "on" : ""}${i === 6 ? " now" : ""}"></i>`).join("");
  let done = false, t = null;
  const go = () => {
    if (done) return; done = true; clearTimeout(t);
    s.removeEventListener("click", go); removeEventListener("keydown", go, true);
    flip(() => { s.classList.remove("show"); toRes(); });   // one flip: streak out, result in
  };
  flip(() => { s.classList.remove("pop"); s.classList.add("show"); void s.offsetWidth; s.classList.add("pop"); s.focus(); });
  t = setTimeout(go, STREAK_MS + 2 * 320);   // + the flip in (two halves, FLIP_MS)
  s.addEventListener("click", go); addEventListener("keydown", go, true);
}

/* =====================================================================
   8a. WATCH SOLUTION  (link on the result screen under Play again)
   The board goes back to the starting position and Stockfish at full
   strength plays both White and Black, one move every WATCH_MS or so,
   until mate or a draw. You can't move meanwhile; it doesn't count as a
   try and doesn't touch the streak. Restart, Home or Today's endgame
   stop it.
   watchAvailable() decides whether the link is shown. Always true for now:
   the rules for when it is and isn't offered will go in here.
   ===================================================================== */
export const WATCH_MS = 900;   // shortest gap between moves (the engine itself thinks for SF_PLAY_MS)
export function watchAvailable(){ return true; }

export function watchSolution(){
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
  Promise.all([Engine.play(fen, Infinity), new Promise(r => setTimeout(r, WATCH_MS))]).then(([uci]) => {
    if (G.ver !== v || !G.watch || G.chess.fen() !== fen) return;   // stopped or reloaded meanwhile
    const m = uci ? uciMove(G.chess, uci) : null;
    G.busy = false;
    if (!m) { render(); return; }
    G.chess.move({from: m.from, to: m.to, promotion: m.promotion});
    G.fens.push(G.chess.fen());
    G.last = [m.from, m.to];
    render();
    watchStep(v);
  });
}

// Text for "Share result"
/* Example:
     playendgames.com
     ➕rating 72              (a score out of 100: ‼️ added at 90 or more, ❗ at 80 or more)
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
  return [
    shareLink(),   // from v3.17: links to the position played, e.g. playendgames.com/?p=D1234567 (js/shared.js)
    // From v4.3, today's position: its day and level, e.g. "📅 Sunday · Grandmaster"
    dailyLevel() ? "📅 " + weekdayName(TODAY.day) + " · " + levelName(dailyLevel()) : "",
    "➕rating " + (pr === null ? "–" : pr) + flag,
    // The position played (from v3.14: a favourite's own code, not always today's)
    ((G.idOf && G.idOf(G.fen0)) ? "position " + G.idOf(G.fen0) : G.fen0 === TODAY.fen ? "position " + POSITION_ID : "own position") + (res ? " " + res : ""),
    "🎯 accuracy " + (ar === null ? "–" : ar + "%"),
    "⏱️ time " + $("#ends").textContent.replace(/^Time /, ""),
    "🔁 " + (G.attempt || 1) + " ⬅️ " + (3 - G.undos) + " 🎚️ " + levelNo(),
    moveRow(8)    // 8 squares per line, like a chessboard; fixed lines so every chat app shows them the same way
  ].filter(Boolean).join(NL);
}

// Opponent level 1–4 for the share text, from Opponent strength in Settings
export function levelNo(){ return ({"1200": 1, "1700": 2, "2200": 3, "full": 4})[$("#lvl").value] || 3; }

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

/* "Show more" / "Show less" on the result screen (v4.4). Folded, the move-rating pills are hidden
   and a colour bar sums up the game; open, the pills show. The choice is saved in this browser
   as "pe-more" ("1" = open) and used for every result screen. The game screen always shows the pills. */
const moreInfo = $("#tally").closest(".info");   // the info panel (moves into the result screen and back)
function setMore(open){
  moreInfo.classList.toggle("more", open);
  $("#more-tog").setAttribute("aria-expanded", open ? "true" : "false");
  $("#more-lb").textContent = open ? "Show less" : "Show more";
}
(function(){
  let open = false;
  try { open = localStorage.getItem("pe-more") === "1"; } catch (e) {}
  setMore(open);
  $("#more-tog").addEventListener("click", () => {
    const now = !moreInfo.classList.contains("more");
    setMore(now);
    try { localStorage.setItem("pe-more", now ? "1" : "0"); } catch (e) {}
  });
})();
