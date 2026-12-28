/* playendgames+ – js/controls.js
   Buttons, screens (My endgames, board editor, How to play on a first visit, Settings' choices) and sharing.
   One of the app's script files (modules): what it uses from the others is listed below. */

import { returnFocus } from "./focus.js";
import { progressRing, tileBadge } from "./level.js";
import { $ } from "./dom.js";
import { PIMG } from "./pieces.js";
import { POSITION_ID, TODAY } from "./positions.js";
import { flip, G, loadFen, over } from "./state.js";
import { render, useHint } from "./screen.js";
import { stopPeek, usePeek } from "./peek.js";   // v6.19
import { click, undo, playHeld } from "./moves.js";
import { myLastPly, updateSlip } from "./analysis.js";
import { NL, shareText, showEnd, showStreak } from "./results.js";
import { positionLink, setShared } from "./shared.js";   // v6.6: Share on a favourite's tile
import { dayKey, readStreak, readWins, recordAttempt, recordPlay } from "./storage.js";
import { levelOrAhead, saveTry, settled } from "./cloud.js";
import { origin, setOrigin } from "./origin.js";   // v5.8
import { hideReports, showGames } from "./rpnav.js";   // v6.9: My games on this page
import { favourites, archive, refreshFavourites, renameFavourite, setFavourite, stageOf, favouriteFen, favouriteOf, savePosition, savedOf } from "./favourites.js";
import { kindOf, kindSvg } from "./kinds.js";   // v5.15
import { LADDER, recommendedTile, refreshRecommended, playingFromTile, playingAs, recDone, recCountText } from "./training.js";   // v5.5
import { courseLine, refreshCourses, openCourse, onPlay, onNextGame, onCourseChange, escCourses, heartedCourses, recCourse, stageBar, setHeart } from "./courses.js";   // v6.16
import { escPc, openMyCourses, openAddToCourse, courseable, COURSE_ICON, hideCourses, backToCourses, backToShared, underSetUp, shareCourse, courseShare } from "./pcourses.js";   // v8.0: player courses
import { rest, signedIn, proOrAdmin } from "./account.js";
import { needsAccount } from "./needacct.js";   // v10.0
import { escAccount, howtoFrom, onAccountHome, openAccount } from "./menu.js";   // v9.0
import { liveEval } from "./liveeval.js";   // v9.0
import { escHistory, onHistoryPlay } from "./history.js";   // v8.9
import { initTipBox, tipDraw, tipOk } from "./edtip.js";   // v6.5: the Tip box on Set up a position

/* =====================================================================
   10. BUTTONS AND CONTROLS
   ===================================================================== */
// Board and toolbar
$("#board").addEventListener("click", e => { if (G.peek) { stopPeek(); return; } const b = e.target.closest(".sq"); if (b) click(b.dataset.sq); });   // v6.19: a tap stops Watch
// Home: back to where the game was started from (v5.8, js/origin.js): the start screen, My
// endgames or My games. A game left with at least one move played (and no result yet) counts
// as a try, and the board goes back to the position's starting point. Leaving "Watch
// solution" stops it and resets the board (not a try).
// v6.13: part-way through a game (a move played, no result yet) Home asks first, as Restart used to:
// "Leave this game?" (it counts as a try). Before the first move, while watching a solution, or once
// the game is over it goes straight back
$("#home").addEventListener("click", () => {
  if (G.chess && G.chess.history().length && !G.endShown && !over()) {
    $("#slip").hidden = true;
    G.confirming = true; $("#rsc").hidden = false; $("#rsc-y").focus();
    leaveWords(); clearInterval(G.leaveT); G.leaveT = setInterval(leaveWords, 250);
    return;
  }
  leaveGame();
});
// v7.2: the box says how the try will be saved, by the rule js/cloud.js uses (levelOrAhead): a draw at
// 0.00 or better for White, a loss when behind or with no evaluation yet. Kept up to date while the box
// is open; Leave saves what it said (G.leaveAs), the same for positions with no code (not saved)
function leaveWords(){
  G.leaveAs = null;
  const draw = levelOrAhead();
  $("#rsc .sl-s").textContent = "It counts as a " + (draw ? "draw" : "loss") + ".";
  return (G.leaveShown = draw ? "draw" : "loss");
}
function leaveGame(){
  const said = G.confirming ? G.leaveShown : null;   // what the box shows at the tap (not worked out again)
  closeRestart();
  if (G.chess && G.chess.history().length && !G.endShown) {
    G.leaveAs = said; saveTry(true); G.leaveAs = null;
    recordAttempt();
    // v7.2: leaving counts towards the streak, signed in or out (once a day, as a finished game):
    // if it puts the streak up, the streak screen comes in first and a tap goes Home
    const was = readStreak();
    recordPlay();
    const sr = readStreak();
    loadFen(G.fen0 || TODAY.fen);
    if (sr.n >= 2 && sr.n > was.n && sr.last !== was.last) {
      showStreak({streak: sr.n, streakUp: true, dw: G.dw, winsUp: false, leave: true}, () => goBack(true));
      return;
    }
  }
  goBack();
}
// The same button on the result screen: close it and go back
$("#end-home").addEventListener("click", goBack);
let leaving = false;
function goBack(flipped){
  // v10.0: signed out, only to the start screen, or the shared course's own page
  const to = needsAccount() && origin() !== "home" ? (origin() === "course" && G.backShared ? "shared" : "home") : origin();
  if (to === "games") {   // My games: wait for the try to be saved first (at most 8 seconds), so it's in the list
    if (leaving) return;
    leaving = true;
    ["#home", "#end-home"].forEach(s => $(s).disabled = true);
    // v6.9: My games is on this page (js/rpnav.js), so it turns in like the other screens; the start
    // screen goes underneath, so Home in My games comes back to it
    settled().then(() => showGames(G.backKey, () => {
      $("#end").classList.remove("show");
      setOrigin("home");
      startMeta(); $("#start").classList.remove("gone");
    })).finally(() => { leaving = false; ["#home", "#end-home"].forEach(s => $(s).disabled = false); });
    return;
  }
  (flipped ? f => f() : flip)(() => {   // v7.2: straight under the streak screen's own flip
    $("#end").classList.remove("show");
    startMeta(); $("#start").classList.remove("gone");
    if (to === "shared") { if (!backToShared()) $("#st-play").focus(); return; }
    if (to !== "home") { $("#st-alt").focus({preventScroll: true}); openPick(); }   // closing it comes back to its button
    if (to === "courses") backToCourses();   // v9.1: over My endgames, where it was opened from
    else if (to === "course") { const b = G.backCourse; if (b) { if (b.from === "courses") backToCourses(); openCourse(b); } }   // v9.2: the course it was played from
    else if (to === "setup") { underSetUp(); $("#edit").classList.add("show", "over"); edRender(); $("#ed-x").focus({preventScroll: true}); }
    if (to !== "home") return;
    $("#st-play").focus();
  });
}
// Back on this page from another one (the browser's back button after going to My games):
// the page may come back as it was left, so let the buttons work again
addEventListener("pageshow", () => { leaving = false; ["#home", "#end-home"].forEach(s => $(s).disabled = false); });

// Start screen: "Monday 7 December · Tried 3 times" (today's day and tries at today's position;
// "Position D1 · …" before v4.3)
// v6.14: the start screen is simpler: the greeting only (the rating line, "set up by" and the day and
// tries lines went; the rating is on the streak screen, the rest on the game screen)
export function startMeta(){
  greeting();
  paintToday();
}
// v7.1: Today's endgame shows a calendar, or a plain tick once today's position has been won today
// (this browser's wins, "pe-wins", which the account's results top up: js/cloud.js winsAtLeast)
export function paintToday(){
  const won = !!TODAY.fen && readWins(TODAY.fen, TODAY.saved ? TODAY.id : null) > 0, b = $("#st-play");
  $("#st-cal").style.display = won ? "none" : "";
  $("#st-tick").style.display = won ? "" : "none";
  try { if (won) localStorage.setItem("pe-won-day", dayKey(new Date())); else if (TODAY.saved) localStorage.removeItem("pe-won-day"); } catch (e) {}   // v8.6: index.html shows the tick at once next time
  if (won) b.setAttribute("aria-label", "Today’s endgame, won"); else b.removeAttribute("aria-label");
}
export function ratingLine(){}   // v6.14: no rating line on the start screen (kept so callers still work)
// Greeting line (v4.4): "Hey Rob, you’re on a 4 day streak", just "Hey Rob" with no streak, or
// "You’re on a 4 day streak" when not signed in. The streak only counts from 2 days and while
// still alive (played today or yesterday). The name comes from js/account.js (data-name).
export function greeting(){
  const now = new Date(), t = dayKey(now), y = dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
  const r = readStreak(), live = r.last === t || r.last === y, streak = live && r.n >= 2;
  // v9.1: no streak: how many daily endgames you've won (the number under the shield), signed in
  const won = signedIn() && G.dw ? G.dw.n : 0;
  const el = $("#st-hello"), name = el.dataset.name || "";
  el.textContent = "";
  if (streak || won) {   // v5.15: "10 day" opens the streak screen, as on the result screen; a tap flips back here
    el.append((name ? "Hey " + name + ", you’" : "You’") + (streak ? "re on a " : "ve completed "));
    const b = document.createElement("button");
    b.type = "button"; b.className = "stk-link"; b.id = "st-stk"; b.textContent = streak ? r.n + " day" : won + " daily";
    b.setAttribute("aria-label", streak ? r.n + " day streak: show My scoreboard" : won + " daily endgame" + (won === 1 ? "" : "s") + " completed: show My scoreboard");
    b.addEventListener("click", () => showStreak({streak: live ? r.n : 0, streakUp: false, dw: G.dw, winsUp: false, again: true, home: true}, () => { const x = $("#st-stk"); if (x) x.focus(); }));
    el.append(b, streak ? " streak" : won === 1 ? " endgame" : " endgames");
  } else if (name) el.textContent = "Hey " + name;
  // v9.0: above the buttons, so its space is held from the first moment (index.html): kept as "pe-hello-h",
  // its height, for next time. An account's streak may still be on its way (no name, nothing to say yet)
  // v9.1: nor how many daily endgames, a longer line than the name alone: the space stays as it was last time
  if (!el.hidden && signedIn() && !G.acct && (!el.textContent || !streak)) return;
  el.style.minHeight = "";
  el.hidden = !el.textContent;
  try {
    if (el.hidden) localStorage.removeItem("pe-hello-h");
    else if (el.offsetHeight) localStorage.setItem("pe-hello-h", el.offsetHeight);
  } catch (e) {}
}
document.addEventListener("pe-name", greeting);
   // the name arrives or changes (js/account.js)
// "Oh no…" box button: take the move back even if the engine is still replying
// (its late reply is ignored), or start again when no takebacks are left (counts as a try, like Resign)
$("#slip-b").addEventListener("click", () => {
  if (G.undos > 0) { G.busy = false; G.forceEnd = false; undo(); return; }
  if (G.chess.history().length && !G.endShown) { saveTry(true); recordAttempt(); }   // a held-back result still counts as a try
  loadFen(G.fen0 || TODAY.fen);
});
// "Play on": close the box and carry on from here (if the game is already over, show the result).
// v6.11: Black then plays the reply it was holding (its arrow goes)
// v6.14: the Hint pill on the status line (js/screen.js useHint)
$("#status").addEventListener("click", () => { if (G.peek) stopPeek(); });   // v6.19: a tap stops Watch
// v6.20: Hint and Watch in the row under the board (Tip's own handler is in js/training.js)
$("#hint").addEventListener("click", () => { if (!$("#hint").disabled) useHint(); });
$("#watchp").addEventListener("click", () => { if (!$("#watchp").disabled) usePeek(); });
$("#slip-on").addEventListener("click", () => {
  G.slipOff = myLastPly();
  updateSlip();
  if (G.held) { playHeld(); return; }
  if (over() && !G.endShown) showEnd(G.chess);
});

/* Restart: top-left of the game screen. Asks first if a move has been played,
   then starts the position again. Counts as a try, like Resign did. */
export function restartGame(){
  closeRestart();
  if (G.chess.history().length && !G.endShown) { saveTry(true); recordAttempt(); }
  loadFen(G.fen0 || TODAY.fen);
}
export function closeRestart(){ G.confirming = false; $("#rsc").hidden = true; clearInterval(G.leaveT); G.leaveShown = null; }
// v6.12: the Restart button is gone (Home starts a position again); its confirm box (#rsc) is no longer opened
$("#rsc-y").addEventListener("click", leaveGame);   // v6.13: the box asks before Home ("Leave"); Restart's from v1.54 to v6.11
$("#rsc-n").addEventListener("click", () => { closeRestart(); updateSlip(); });

// Board colours: switch straight away and remember the choice in this browser
(function(){
  const sel = $("#board-col"), cur = document.documentElement.dataset.board || "slate";
  sel.value = [...sel.options].some(o => o.value === cur) ? cur : "slate";
  sel.addEventListener("change", () => {
    const v = sel.value;
    if (v === "slate") delete document.documentElement.dataset.board; else document.documentElement.dataset.board = v;
    try { if (v === "slate") localStorage.removeItem("pe-board"); else localStorage.setItem("pe-board", v); } catch (e) {}
  });
})();

// Appearance (from v3.16): Same as device (default), Light or Dark. Switches straight away and
// is remembered in this browser ("pe-theme"); style.css has the colours for data-theme.
(function(){
  const sel = $("#theme"), cur = document.documentElement.dataset.theme;
  sel.value = cur === "light" || cur === "dark" ? cur : "auto";
  sel.addEventListener("change", () => {
    const v = sel.value;
    if (v === "auto") delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = v;
    try { if (v === "auto") localStorage.removeItem("pe-theme"); else localStorage.setItem("pe-theme", v); } catch (e) {}
  });
})();

// v9.0: Opponent strength, Time and Show best are no longer settings: what was saved for them is forgotten
try { ["pe-clock", "pe-showbest", "pe-best"].forEach(k => localStorage.removeItem(k)); } catch (e) {}

// Share text (v5.15): Standard (the default) or Comprehensive, remembered in this browser ("pe-share" = "full")
(function(){
  const sel = $("#sharetxt");
  sel.value = "standard";
  try { if (localStorage.getItem("pe-share") === "full") sel.value = "full"; } catch (e) {}
  sel.addEventListener("change", () => {
    try { if (sel.value === "full") localStorage.setItem("pe-share", "full"); else localStorage.removeItem("pe-share"); } catch (e) {}
  });
})();

// Result screen
$("#endagain").addEventListener("click", () => flip(() => { $("#end").classList.remove("show"); loadFen(G.fen0 || TODAY.fen); }));
$("#end").addEventListener("click", e => { if (e.target.id === "end") $("#end").classList.remove("show"); });   // tap outside to close
document.addEventListener("keydown", e => {
  if (e.key !== "Escape") return;
  if (escHistory()) return;   // v8.9: Daily endgames, over the result screen
  if (escPc()) return;   // v8.0: player courses' screens and sheets sit on top
  if (escCourses()) return;   // v6.16: My course, or a course's page (v9.1)
  if (escAccount()) return;   // v9.0: the Account menu and its pages
  if ($("#howto").classList.contains("show")) closeHowto();   // a first visit's
  else if ($("#edit").classList.contains("show")) backEditor();   // v8.6: may ask "Save changes?"
  else if ($("#pick").classList.contains("show") && filtersOpen()) { showFilters(false); returnFocus($("#pick-fb")); }   // v8.3
  else if ($("#pick").classList.contains("show")) closePick();
  else $("#end").classList.remove("show");
});

export function toBoard(){ flip(() => { hideCourses(); $("#pick").classList.remove("show"); $("#edit").classList.remove("show"); $("#start").classList.add("gone"); }); }

/* Position picker (My endgames; "Choose endgame" before v3.8): the Set up a position card,
   which opens the board editor, then your favourites (from v3.6, js/favourites.js). The
   built-in example boards were removed in v3.8.
   Each favourite shows its title (never more than two lines), and "Set up by you" with a
   pencil after the title for positions you set up: the pencil opens a box on the tile to
   change the title (up to TITLE_MAX characters, so it fits in two lines).
   From v3.19 to v5.9 tapping a favourite opened its position card (stats, board and Share); from
   v5.10 every tile starts the game straight away (the card and js/poscard.js were removed: My games
   on reports.html has the stats). */
/* A small board drawn from a FEN, White at the bottom: My endgames tiles, the position card and
   (from v4.18) the Key moments on the result screen. marks (optional, v4.18) adds a class to
   some squares, e.g. {g1: "mv", h7: "chk"}: "mv" the move played, "bad" a slip or taken-back
   move, "chk" a king in check (styled where the board is used). */
export function miniBoard(fen, marks){
  let html = "", sq = 0;
  const cell = img => {
    const name = "abcdefgh"[sq % 8] + (8 - Math.floor(sq / 8)), m = marks && marks[name];
    html += `<i class="${(Math.floor(sq / 8) + sq) % 2 ? "d" : "l"}${m ? " " + m : ""}">${img}</i>`;
    sq++;
  };
  for (const ch of fen.split(" ")[0].replace(/\//g, "")) {
    if (/\d/.test(ch)) { for (let i = 0; i < +ch; i++) cell(""); }
    else cell(`<img src="${PIMG[(ch === ch.toUpperCase() ? "w" : "b") + ch.toLowerCase()]}" alt="">`);
  }
  return `<span class="mb" aria-hidden="true">${html}</span>`;
}
const esc = t => String(t).replace(/[&<>"]/g, ch => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"}[ch]));
const TITLE_MAX = 30;   // longest title a player can type: two lines on the narrowest tile
const PENCIL = `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/></svg>`;
/* A favourite's tile (v5.15, from the 13 December mock-up, board 14): the level badge, and the heart
   top right, which takes the position off My endgames (with Undo, see unFavourite); the board; the
   kind of position (calendar, target or person, js/kinds.js) before the title, and the pencil after
   it for positions you set up; then your progress ring and "Played 3 · won 67%" (before v5.15 the ring
   was top right, the heart before the title and "Set up by you" under it). The heart and the pencil are
   spans with role="button" (a button can't hold another button); the rest of the tile plays it. */
export const HEART = `<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true"><path d="M12 21s-7.5-4.6-9.6-9.2C1 8.6 3 5 6.6 5c2.1 0 3.6 1.2 4.4 2.6h2C13.8 6.2 15.3 5 17.4 5 21 5 23 8.6 21.6 11.8 19.5 16.4 12 21 12 21z"/></svg>`;
export function playedLine(o){   // also under the boards on Courses (v9.1)
  if (o.tries === undefined && !(o.stage >= 0)) return "";
  const says = o.tries === undefined ? "" : o.tries ? "Played " + o.tries + " · won " + Math.round(100 * (o.wins || 0) / o.tries) + "%" : "Not played yet";
  return `<span class="tm st">${progressRing(o.stage)}<span>${says}</span></span>`;
}
// v6.7: the result screen's Share icon (three connected dots), the one share icon everywhere
export const SHARE = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="18" cy="5.5" r="2.6"/><circle cx="6" cy="12" r="2.6"/><circle cx="18" cy="18.5" r="2.6"/><path d="M8.3 10.8 15.7 6.7M8.3 13.2l7.4 4.1"/></svg>`;
/* v6.6: Share top left and the heart top right; the level badge at the bottom of the tile, after the
   progress line (before v6.6 the badge was top left) */
const ownU = o => !!o.mine && /^U/.test(o.id);   // only U positions can be renamed (daily ones are fixed)
// Top left of a tile: Share and Add to course (v8.0: your own, daily and training positions). The archive's tiles too from v8.5
const tileTools = o => `<span class="pk-tl"><span class="fx sh" role="button" tabindex="0" data-share="${esc(o.id)}" aria-label="Share ${esc(o.title)}" title="Share">${SHARE}</span>`
  + (courseable(o) ? `<span class="fx sh" role="button" tabindex="0" data-addc="${esc(o.id)}" aria-label="Add ${esc(o.title)} to a course" title="Add to course">${COURSE_ICON}</span>` : "") + `</span>`;
const tilePencil = o => ownU(o) ? `<span class="pe" role="button" tabindex="0" data-edit="${esc(o.id)}" aria-label="Edit ${esc(o.title)} in Set up a position" title="Edit in Set up a position">${PENCIL}</span>` : "";
function favTile(o){
  return `<button class="pk" type="button" data-fen="${esc(o.fen)}" data-id="${esc(o.id)}">`
    + `<span class="pk-top">${tileTools(o)}`
    + `<span class="fx" role="button" tabindex="0" data-unfav="${esc(o.id)}" aria-label="Remove ${esc(o.title)} from My endgames" title="Remove from My endgames">${HEART}</span></span>`
    + miniBoard(o.fen)
    + `<span class="nm"><span class="ki">${kindSvg(kindOf(o.id))}</span>${esc(o.title)}${tilePencil(o)}</span>` + playedLine(o) + `<span class="pk-bot">${tileBadge(o.level, o.made)}</span></button>`;
}
/* Share a favourite (v6.6, the tile's top left): the phone's share sheet, or the link copied, with a
   line in the bar at the bottom */
const keptPos = id => favourites().find(x => x.id === id) || archive().find(x => x.id === id);   // v8.5: a tile's position, archive included
async function shareTile(id){
  const o = keptPos(id); if (!o) return;
  // v7.0: three lines, the title on its own (no title: two lines)
  const text = ["Can you win this position?", o.title || "", "https://" + positionLink(o.id, o.fen)].filter(Boolean).join(NL);
  const bar = $("#pick-undo"), say = t => {
    clearTimeout(undoT); $("#pick-undo-t").textContent = t; $("#pick-undo-b").hidden = true; bar.classList.add("show");
    undoT = setTimeout(() => bar.classList.remove("show"), 2600);
  };
  try { if (navigator.share) { await navigator.share({text}); return; } } catch (e) { if (e && e.name === "AbortError") return; }
  try { await navigator.clipboard.writeText(text); say("Link copied to the clipboard"); } catch (e) { say("Couldn’t share. Try again."); }
}
/* The heart on a tile (v5.15): the tile fades out and the others close up, and a bar at the bottom says
   "Removed from My endgames" with Undo for UNDO_MS. Undo puts it back. If the database says no, the
   tile comes back and the bar says why. */
const UNDO_MS = 5000;
let undoT = 0;
async function unFavourite(id){
  const o = favourites().find(x => x.id === id), t = $(`#pick-grid .pk[data-id="${CSS.escape(id)}"]`);
  if (!o) return;
  const bar = $("#pick-undo"), msg = $("#pick-undo-t"), btn = $("#pick-undo-b");
  const say = (text, undo) => {
    clearTimeout(undoT);
    msg.textContent = text; btn.hidden = !undo; bar.classList.add("show");
    undoT = setTimeout(() => bar.classList.remove("show"), UNDO_MS);
  };
  if (t) { t.classList.add("going"); await new Promise(r => setTimeout(r, 220)); }
  try { await setFavourite(o, false); }
  catch (e) { fillPick(); say("Couldn’t remove it. Check you’re online and try again.", false); return; }
  fillPick();
  say("Removed from My endgames", true);
  btn.onclick = async () => {
    btn.onclick = null; clearTimeout(undoT); bar.classList.remove("show");
    try { await setFavourite(o, true); } catch (e) { say("Couldn’t put it back. Check you’re online and try again.", false); }
    fillPick();
  };
}
/* Recommended (v4.21; from v5.5 spaced repetition, js/training.js): the tile after Set up a position
   (top right on a phone), outlined in green. The training position the database says is due today,
   most overdue first, then new ones easiest first; none due, no tile. Signed out: the Ladder mate. */
function recTile(o){
  // v7.3: a see-through green ▶ on the board; under it "1 of 3 today" in place of the title; the course strip as a button
  const under = recCountText() || (o.line || "");
  return `<button class="pk rec" type="button" data-fen="${esc(o.fen)}" data-id="${esc(o.id)}" data-title="${esc(o.title)}" data-rec="1" aria-label="Play the recommended position: ${esc(o.title)}">`
    + `<span class="rec-l">Recommended</span>${progressRing(o.stage)}<span class="rec-bd">${miniBoard(o.fen)}`
    + `<span class="rec-play" aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z"/></svg></span></span>`
    + (under ? `<span class="rec-n">${esc(under)}</span>` : "") + courseLine() + `</button>`;
}
/* v6.16: today's recommended positions all played (or none due): the tile stays, with a tick and
   "All today’s recommended positions completed" in place of the board, and the course line. Tapping it
   opens My course (nothing to play). v7.3: "Well played today!" under it. */
function doneTile(){
  return `<button class="pk rec rec-done" type="button" data-done="1"><span class="rec-l">Recommended</span>`
    + `<span class="rd-b"><span class="rd-t" aria-hidden="true"><svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></span>`
    + `<span class="rd-m">All today’s recommended positions completed</span></span>`
    + `<span class="rec-n">Well played today!</span>${courseLine()}</button>`;
}
/* v9.2: a hearted course's tile, after Recommended (the look: "playendgames+ shared tile mock-up"): Share, a Course
   pill and the heart; the next position not mastered yet, in the course's order, on a stack of boards; the name, the
   stage bar, "3 of 7 mastered" and the level. A tap anywhere but Share and the heart opens the course's screen. All
   mastered: a tick in place of the board */
function courseTile(c){
  const n = c.positions || 0, m = (c.stages || [])[0] || 0, sh = courseShare(c), nm = esc(c.name);
  return `<button class="pk ct" type="button" data-ctile="${esc(c.id)}" aria-label="${nm}, course: ${m} of ${n} mastered. Open it">`
    + `<span class="pk-top"><span class="pk-tl">` + (sh ? `<span class="fx sh${sh === "off" ? " off" : ""}" role="button" tabindex="0" data-cshare="${esc(c.id)}" aria-label="Share ${nm}${sh === "off" ? ", once it has 4 positions" : ""}" title="Share">${SHARE}</span>` : "") + `<span class="ct-l">Course</span></span>`
    + `<span class="fx" role="button" tabindex="0" data-cheart="${esc(c.id)}" aria-label="Remove ${nm} from My endgames" title="Remove from My endgames">${HEART}</span></span>`
    + `<span class="ct-b">` + (n && m >= n ? `<span class="rd-b"><span class="rd-t" aria-hidden="true"><svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></span><span class="rd-m">Course mastered</span></span>`
      : miniBoard(c.next ? c.next.fen : "8/8/8/8/8/8/8/8")) + `</span>`
    + `<span class="nm">${nm}</span>${stageBar(c.stages || [], n)}<span class="tm">${m} of ${n} mastered</span><span class="pk-bot">${c.level ? tileBadge(c.level) : ""}</span></button>`;
}
// The bar at the bottom of My endgames, with Undo when there's something to undo
function pickSay(t, undo){
  const bar = $("#pick-undo"), b = $("#pick-undo-b");
  clearTimeout(undoT); $("#pick-undo-t").textContent = t; b.hidden = !undo; bar.classList.add("show");
  b.onclick = undo ? () => { b.onclick = null; clearTimeout(undoT); bar.classList.remove("show"); undo(); } : null;
  undoT = setTimeout(() => bar.classList.remove("show"), UNDO_MS);
}
async function unheartCourse(id){
  const t = $(`#pick-grid [data-ctile="${CSS.escape(id)}"]`);
  if (t) { t.classList.add("going"); await new Promise(r => setTimeout(r, 220)); }
  const r = await setHeart(id, false); fillPick();
  if (r.busy) return;
  pickSay(r.say || "Removed from My endgames. Your progress is kept.", r.say ? null : async () => { const u = await setHeart(id, true); fillPick(); if (u.say) pickSay(u.say); });
}
// Share and the heart on a course's tile; true if it was one of them
function courseTool(fx){
  if (fx.dataset.cshare) shareCourse(fx.dataset.cshare, t => pickSay(t));
  else if (fx.dataset.cheart) unheartCourse(fx.dataset.cheart);
  else return false;
  return true;
}
const openRecCourse = () => { const c = recCourse(); openCourse(c ? {id: c.id} : null); };
/* Set up a position tile (v4.31, from the 12 December mock-ups): first in My endgames, the same
   shape as the other tiles. A "Create" pill, a faded board with a few faint pieces and a green +
   on top, then the title and how. The + and the pill use the Recommended tile's green (--green). */
const OWN_GHOST = "5k2/8/8/8/8/8/4R3/2K5 w - - 0 1";
export const ghostBoard = () => miniBoard(OWN_GHOST) + `<span class="own-plus" aria-hidden="true">`   // v9.1: also at the end of your courses
  + `<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg></span>`;
function ownTile(){
  return `<button class="pk own" type="button" id="pick-edit"><span class="own-l">Create</span>`
    + `<span class="own-b">${ghostBoard()}</span>`
    + `<span class="nm">Set up a position</span><span class="tm">Set up an endgame to add to favourites. Add a Title and tip and share with friends</span></button>`;
}
/* Filters (v6.6): level and category (the endgame type, positions.endgame_category), remembered on
   this device ("pe-pick-f"). They apply to your favourites, not to Set up a position or Recommended. */
const PF = "pe-pick-f";
// v6.8: five categories, every position in one: Pawn, Rook, Minor, Mixed (v9.8: "Minor piece" and "Rook & minor" before; rooks with bishops or
// knights), Queen (any queen). Mixed is gone; a filter saved as Mixed falls back to All categories.
export const CATS = [["pawn", "Pawn"], ["rook", "Rook"], ["minor_piece", "Minor"], ["rook_minor", "Mixed"], ["queen", "Queen"]];
function pickFilters(){ try { const f = JSON.parse(localStorage.getItem(PF) || "{}"); return {level: f.level || "", cat: CATS.some(([k]) => k === f.cat) ? f.cat : ""}; } catch (e) { return {level: "", cat: ""}; } }
function setPickFilters(f){ try { if (f.level || f.cat) localStorage.setItem(PF, JSON.stringify(f)); else localStorage.removeItem(PF); } catch (e) {} }
const levelKey = o => LEVEL_ORDER.includes(o.level) ? o.level : "none";
const addcTile = id => { const o = keptPos(id); if (o) openAddToCourse(o); };   // v8.0
function showFilters(on){ $("#pick-filt").hidden = !on; $("#pick-fb").setAttribute("aria-expanded", on ? "true" : "false"); }   // v8.3
const filtersOpen = () => !$("#pick-filt").hidden;
export function fillPick(){
  const all = favourites(), rec = recommendedTile(stageOf), f = pickFilters();
  // v8.3: the filters are in a pop-up under an icon, with how many are applied on the icon
  const n = (f.level ? 1 : 0) + (f.cat ? 1 : 0), fb = $("#pick-fb");
  fb.hidden = !all.length; $("#pick").classList.toggle("has-fb", !fb.hidden);
  if (fb.hidden) showFilters(false);
  fb.setAttribute("aria-label", n ? "Filters, " + n + " applied" : "Filters");
  $("#pf-num").hidden = !n; $("#pf-num").textContent = n || "";
  $("#pf-clear").hidden = !n;
  $("#pf-level").value = f.level; $("#pf-cat").value = f.cat;
  const favs = all.filter(o => (!f.level || levelKey(o) === f.level) && (!f.cat || o.cat === f.cat));
  // v8.4: while a filter is on, always how many match, with Clear filters under it
  $("#pf-none").hidden = !(n && all.length);
  $("#pf-n").textContent = (favs.length || "No") + (favs.length === 1 ? " favourite matches " : " favourites match ") + (n === 1 ? "this filter." : "these filters.");
  $("#pick-sub").textContent = all.length ? "Tap the board to play… tap the heart to remove" : "Tap ♥ on any position to keep it here";
  $("#pick-grid").innerHTML = ownTile()
    + (rec ? recTile(rec) : recDone() ? doneTile() : "") + heartedCourses().map(courseTile).join("") + byLevel(favs.filter(o => !rec || o.id !== rec.id)).map(favTile).join("");
  fillArchive();
}
/* Show archive (v6.5): at the end of My endgames, the favourites you've removed and (v8.5) the positions
   you've saved without the heart, newest first, each with the dates it was added and removed, or saved.
   The tile plays it; the outline heart brings it to your favourites (for Free accounts it counts towards
   the 10). v8.5: Share, Add to course and the pencil, as on the tiles above. Pro and admin see all of
   it; Free players only the positions they set up themselves. */
let archOpen = false;
const shortDate = t => t ? new Date(t).toLocaleDateString("en-GB", {day: "numeric", month: "short", year: "numeric"}) : "–";
export const HEART_O = `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" aria-hidden="true"><path d="M12 21s-7.5-4.6-9.6-9.2C1 8.6 3 5 6.6 5c2.1 0 3.6 1.2 4.4 2.6h2C13.8 6.2 15.3 5 17.4 5 21 5 23 8.6 21.6 11.8 19.5 16.4 12 21 12 21z"/></svg>`;
function archTile(o){
  return `<button class="pk arch" type="button" data-fen="${esc(o.fen)}" data-id="${esc(o.id)}">`
    + `<span class="pk-top">${tileTools(o)}<span class="fx" role="button" tabindex="0" data-refav="${esc(o.id)}" aria-label="Bring ${esc(o.title)} back to My endgames" title="Bring back to My endgames">${HEART_O}</span></span>`
    + miniBoard(o.fen)
    + `<span class="nm"><span class="ki">${kindSvg(kindOf(o.id))}</span>${esc(o.title)}${tilePencil(o)}</span>`
    + `<span class="tm">${o.saved ? "Saved " + esc(shortDate(o.added)) : `Added ${esc(shortDate(o.added))}<br>Removed ${esc(shortDate(o.removed))}`}</span><span class="pk-bot">${tileBadge(o.level, o.made || o.added)}</span></button>`;
}
function fillArchive(){
  const b = $("#pick-arch-b"), box = $("#pick-arch"), mine = archive().filter(o => proOrAdmin() || ownU(o));   // v8.5
  const f = pickFilters(), list = mine.filter(o => (!f.level || levelKey(o) === f.level) && (!f.cat || o.cat === f.cat));   // v8.6: the filters too
  if (!b || !box) return;
  b.hidden = !signedIn();
  if (b.hidden) archOpen = false;
  b.textContent = archOpen ? "Hide saved positions" : "Show saved positions";   // v8.6: was the archive
  b.setAttribute("aria-expanded", archOpen ? "true" : "false");
  box.hidden = !archOpen;
  if (archOpen) $("#pick-arch-grid").innerHTML = list.length ? list.map(archTile).join("") : `<p class="pk-none">${mine.length ? "No saved positions match these filters." : "Nothing saved yet."}</p>`;
}
const archTool = fx => { if (fx.dataset.addc) addcTile(fx.dataset.addc); else if (fx.dataset.share) shareTile(fx.dataset.share); else reFavourite(fx.dataset.refav); };   // v8.5
async function reFavourite(id){
  const o = archive().find(x => x.id === id); if (!o) return;
  try { await setFavourite({id: o.id, fen: o.fen, title: o.title, mine: o.mine, level: o.level}, true); fillPick(); }
  catch (e) {
    fillPick();
    const bar = $("#pick-undo");
    $("#pick-undo-t").textContent = /favourites_limit/.test(e.message) ? (e.details || "You’ve reached the most favourites for a Free account.") : "Couldn’t bring it back. Check you’re online and try again.";
    $("#pick-undo-b").hidden = true; bar.classList.add("show");
    clearTimeout(undoT); undoT = setTimeout(() => bar.classList.remove("show"), UNDO_MS);
  }
}
// Order of the tiles: positions not rated yet first (v8.5; last in v4.14–v8.4), then by difficulty,
// Beginner, Intermediate, Master, Grandmaster; newest favourite first within each. (v4.6–v4.13: by progress.)
const LEVEL_ORDER = ["beginner", "intermediate", "master", "grandmaster"];
const levelRank = o => LEVEL_ORDER.indexOf(o.level);   // -1: not rated yet
export const byLevel = favs => favs.map((o, i) => [o, i]).sort((a, b) => (levelRank(a[0]) - levelRank(b[0])) || a[1] - b[1]).map(x => x[0]);
// The pencil (v6.6): opens Set up a position with the position, its title and its tip (before v6.6 a
// box on the tile)
function editTitle(id){
  const o = keptPos(id);
  if (o) openEditor(o);   // v8.5: from the archive too; it stays open underneath
}
let pickReady = false;
export function openPick(){
  const g = $("#pick-grid");
  fillPick();
  // The tile's training position may have changed since the last game (v5.5): ask, then redraw
  refreshRecommended(() => { if ($("#pick").classList.contains("show") && !$("#pick-grid .editing")) fillPick(); });
  refreshCourses(() => { if ($("#pick").classList.contains("show") && !$("#pick-grid .editing")) fillPick(); });   // v6.16: the course line
  if (!pickReady) {
    pickReady = true;
    const onFilt = () => { setPickFilters({level: $("#pf-level").value, cat: $("#pf-cat").value}); fillPick(); };
    $("#pf-level").addEventListener("change", onFilt); $("#pf-cat").addEventListener("change", onFilt);
    // v8.3: the icon opens and closes the pop-up; a tap outside only closes it (it doesn't start a game), except Home
    $("#pick-fb").addEventListener("click", () => showFilters(!filtersOpen()));
    const clear = () => { setPickFilters({level: "", cat: ""}); fillPick(); showFilters(false); returnFocus($("#pick-fb")); };
    $("#pf-clear").addEventListener("click", clear); $("#pf-clear2").addEventListener("click", clear);
    $("#pick").addEventListener("click", e => {
      if (!filtersOpen() || e.target.closest("#pick-filt,#pick-fb")) return;
      showFilters(false);
      if (!e.target.closest("#pick-x")) { e.preventDefault(); e.stopPropagation(); }
    }, true);
    $("#pick-arch-b").addEventListener("click", () => { archOpen = !archOpen; fillArchive(); if (archOpen) refreshFavourites().then(fillArchive); });
    $("#pick-arch-grid").addEventListener("click", e => {
      const pe = e.target.closest(".pe"), fx = e.target.closest(".fx");   // v8.5: the pencil, Share and Add to course
      if (pe) { e.preventDefault(); editTitle(pe.dataset.edit); return; }
      if (fx) { e.preventDefault(); archTool(fx); return; }
      const b = e.target.closest(".pk"); if (b) playTile(b);
    });
    $("#pick-arch-grid").addEventListener("keydown", e => {
      const pe = e.target.closest(".pe"), fx = e.target.closest(".fx");
      if ((pe || fx) && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); e.stopPropagation(); if (pe) editTitle(pe.dataset.edit); else archTool(fx); }
    });
    g.addEventListener("click", e => {
      if (e.target.closest("[data-course]") || e.target.closest("[data-done]")) { e.preventDefault(); openRecCourse(); return; }   // v6.16
      const pe = e.target.closest(".pe");
      if (pe) { e.preventDefault(); editTitle(pe.dataset.edit); return; }
      const fx = e.target.closest(".fx");   // the heart (v5.15), Share (v6.6)
      if (fx) { e.preventDefault(); if (courseTool(fx)) return; if (fx.dataset.addc) addcTile(fx.dataset.addc); else if (fx.dataset.share) shareTile(fx.dataset.share); else unFavourite(fx.dataset.unfav); return; }
      const b = e.target.closest(".pk"); if (!b || b.classList.contains("editing")) return;
      if (b.id === "pick-edit") { openEditor(); return; }
      if (b.dataset.ctile) { openCourse({id: b.dataset.ctile}); return; }   // v9.2
      playTile(b);   // straight to the game (training positions from v5.9, every tile from v5.10)
    });
    g.addEventListener("keydown", e => {   // the pencil and the heart from the keyboard
      if (e.target.closest("[data-course]") && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); e.stopPropagation(); openRecCourse(); return; }   // v6.16
      const pe = e.target.closest(".pe"), fx = e.target.closest(".fx");
      if (pe && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); e.stopPropagation(); editTitle(pe.dataset.edit); }
      if (fx && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); e.stopPropagation(); if (courseTool(fx)) return; if (fx.dataset.addc) addcTile(fx.dataset.addc); else if (fx.dataset.share) shareTile(fx.dataset.share); else unFavourite(fx.dataset.unfav); }
    });
    $("#pick-mc").addEventListener("click", () => openMyCourses());   // v8.0; Courses from v9.1, signed out too
  }
  // Fetch the latest favourites (e.g. added on another device) and redraw if they changed
  const before = JSON.stringify([favourites(), archive()]);
  refreshFavourites().then(() => { if ($("#pick").classList.contains("show") && !g.querySelector(".editing") && JSON.stringify([favourites(), archive()]) !== before) fillPick(); });
  showFilters(false);   // v8.3
  G.pickFrom = document.activeElement;
  $("#pick").classList.add("show"); $("#pick").scrollTop = 0;
  $("#pick-x").focus({preventScroll: true});
}
// A tile starts the game straight away (training positions from v5.9, favourites from v5.10, when the
// position card was removed), so the Show tip button is the first thing under the board
function playTile(b){
  G.fromRec = null; playingAs(null);
  { const c = b.dataset.rec ? recCourse() : null; G.courseAt = c ? c.id : null; }   // v9.2: for the result screen's course card
  setOrigin("pick");
  if (b.dataset.rec) playingFromTile(b.dataset.fen);   // saved as played from the Recommended tile
  loadFen(b.dataset.fen);
  if (G.err) return;
  toBoard();
  window.scrollTo(0, 0);
}
// v6.16: Play on My course (opened from My endgames or the result screen) starts the position; back goes to that course (v9.2)
// v8.9.1: p is the course's own position {fen, id, title, course}
onPlay((fen, p) => {
  G.fromRec = null; playingAs(p); G.backShared = !!p && p.from === "shared" && needsAccount();   // v10.0: a shared course, signed out
  setOrigin(G.backShared ? "course" : p && (p.from === "courses" || p.from === "course") ? p.from : needsAccount() ? "home" : "pick");   // v9.1; v9.2: "course", a course's screen
  G.courseAt = p && p.courseId || null;
  $("#end").classList.remove("show");
  loadFen(fen);
  if (G.err) return;
  toBoard(); window.scrollTo(0, 0);
});
// v9.3: the result screen's next recommended game: as its tile in My endgames, and back goes there too
onNextGame(fen => {
  G.fromRec = null; playingAs(null); setOrigin("pick");
  const c = recCourse(); G.courseAt = c ? c.id : null;
  playingFromTile(fen);
  $("#end").classList.remove("show");
  loadFen(fen);
  if (G.err) return;
  toBoard(); window.scrollTo(0, 0);
});
// v8.9: Play on Daily endgames: from the result screen, Home goes to the start screen, as for a shared link;
// from the reports (v9.0) the corner button goes back to them, with the row still open
onHistoryPlay(playFromList);
function playFromList(fen, reports){
  G.fromRec = null; playingAs(null); setOrigin(reports ? "games" : "home");
  $("#end").classList.remove("show");
  loadFen(fen);
  if (G.err) return;
  if (!reports) { toBoard(); window.scrollTo(0, 0); return; }
  flip(() => { hideReports(); $("#pick").classList.remove("show"); $("#start").classList.add("gone"); window.scrollTo(0, 0); });
}
// v9.7: ▶ on Endgames and My level (js/reports.js) plays on this page too, so back comes to the same place
document.addEventListener("pe-play", e => {
  const {id, fen, title} = e.detail;
  if (!fen) return;   // the link then opens it
  e.preventDefault();
  const today = TODAY.saved && id === TODAY.id;
  if (!today) setShared(id ? {id, fen, title} : null);   // as its link would: its code, so the try is saved, and its title
  playFromList(today ? TODAY.fen : fen, true);
});
// v6.16: a new course chosen: the Recommended tile follows it
onCourseChange(() => refreshRecommended(() => refreshCourses(() => { if ($("#pick").classList.contains("show") && !$("#pick-grid .editing")) fillPick(); })));
export function closePick(){
  clearTimeout(undoT); $("#pick-undo").classList.remove("show");
  const go = () => { $("#pick").classList.remove("show"); if (G.pickFrom) returnFocus(G.pickFrom); };
  // v5.11: back to the start screen the card turns over again (opened from it with a flip, js/startup.js)
  if (!$("#start").classList.contains("gone")) flip(go); else go();
}

/* =====================================================================
   BOARD EDITOR
   E.b holds the pieces by square ("e1": "wk"); E.sel is the tray choice
   ("wq", or "x" for the eraser). Cleared every time the editor opens.
   ===================================================================== */
const E = {b: {}, sel: null, flip: false};
export const TRAY = ["wk","wq","wr","wb","wn","wp","x","bk","bq","br","bb","bn","bp","clear"];   // Clear sits under the eraser
export const PNAME = {k:"king", q:"queen", r:"rook", b:"bishop", n:"knight", p:"pawn"};
// v6.5: one thin line under the tray, shown only when there's something to say
// v9.0: with the evaluation after it, in bold, once the board can be played ("Tap to place the black king ·
// Evaluation +2.4"; by itself with no piece picked). A message about something wrong shows alone
const line = {t: "", bad: false, ev: null};
function edMsg(t, bad){ line.t = t || ""; line.bad = !!bad; edLine(); }
function edLine(){
  const m = $("#ed-msg"), ev = line.bad ? null : line.ev, t = ev && line.t === HINT ? "" : line.t;
  m.textContent = t;
  if (ev) { const b = document.createElement("b"); b.textContent = "Evaluation " + ev.text; m.append(t ? " · " : "", b); }
  m.hidden = !m.textContent; m.classList.toggle("bad", line.bad);
}
const live = liveEval(x => { line.ev = x; edLine(); });
const HINT = "Tap a piece, then the squares";
const placeMsg = () => !E.sel ? HINT : E.sel === "x" ? "Tap pieces on the board to remove them" : "Tap to place the " + (E.sel[0] === "w" ? "white " : "black ") + PNAME[E.sel[1]];
function edFen(){
  let rows = [];
  for (let r = 8; r >= 1; r--) {
    let row = "", e = 0;
    for (const f of "abcdefgh") {
      const k = E.b[f + r];
      if (!k) { e++; continue; }
      if (e) { row += e; e = 0; }
      row += k[0] === "w" ? k[1].toUpperCase() : k[1];
    }
    rows.push(row + (e ? e : ""));
  }
  return rows.join("/") + " w - - 0 1";   // all positions are White to move
}
// Why the position can't be played yet, or "" if it can
function edProblem(fen){
  const v = Object.values(E.b), n = k => v.filter(x => x === k).length;
  if (n("wk") !== 1 || n("bk") !== 1) return "Each side needs exactly one king.";
  for (const [sq, k] of Object.entries(E.b)) if (k[1] === "p" && (sq[1] === "1" || sq[1] === "8")) return "Pawns can't stand on the first or last rank.";
  const ks = Object.keys(E.b).filter(q => E.b[q][1] === "k");
  if (Math.abs(ks[0].charCodeAt(0) - ks[1].charCodeAt(0)) <= 1 && Math.abs(ks[0][1] - ks[1][1]) <= 1) return "The kings can’t stand next to each other.";
  const other = fen.replace(/ ([wb]) /, (m, t) => " " + (t === "w" ? "b" : "w") + " ");
  const c2 = new Chess(); if (c2.load(other) && c2.in_check()) return "Black is in check, but it’s White to move.";
  const c = new Chess(); if (!c.load(fen)) return "That position isn’t valid.";
  if (c.in_checkmate()) return "That position is already checkmate.";
  if (c.in_stalemate()) return "That position is already stalemate.";
  return "";
}
function edRender(){
  let html = "";
  for (let ri = 0; ri < 8; ri++) for (let fi = 0; fi < 8; fi++) {
    const rank = E.flip ? ri + 1 : 8 - ri, file = E.flip ? 7 - fi : fi, sq = "abcdefgh"[file] + rank, k = E.b[sq];
    html += `<button type="button" class="${(file + rank) % 2 ? "d" : "l"}" data-sq="${sq}" aria-label="${sq} ${k ? (k[0] === "w" ? "white " : "black ") + PNAME[k[1]] : "empty"}">`
      + (fi === 7 ? `<span class="co r">${rank}</span>` : "") + (ri === 7 ? `<span class="co f">${"abcdefgh"[file]}</span>` : "")
      + (k ? `<img src="${PIMG[k]}" alt="">` : "") + `</button>`;
  }
  $("#ed-board").innerHTML = html;
  $("#ed-tray").innerHTML = TRAY.map(k => k === "clear" ? `<button type="button" class="ed-clear" id="ed-clear" aria-label="Clear the board">Clear</button>`
    : `<button type="button" data-k="${k}" aria-pressed="${E.sel === k}" aria-label="${k === "x" ? "Eraser" : (k[0] === "w" ? "White " : "Black ") + PNAME[k[1]]}">`
      + (k === "x" ? `<svg viewBox="0 0 24 24" width="60%" height="60%" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 20H8.5L3.5 15a2 2 0 0 1 0-2.8l9-9a2 2 0 0 1 2.8 0l5 5a2 2 0 0 1 0 2.8L13 18.3"/><path d="M7 9.5l7.5 7.5"/></svg>` : `<img src="${PIMG[k]}" alt="">`)
      + `</button>`).join("");
  const fen = edFen(), pr = edProblem(fen);
  $("#ed-fen").value = fen;   // the board as a FEN (it can be copied from here; Copy FEN was removed in v6.5)
  $("#ed-play").disabled = !!pr;
  $("#ed-play").style.opacity = pr ? ".45" : "";
  edHeart(pr);
  edKnown(fen);
  edCode(fen, pr);   // v8.1: "Position U1234567", or not saved yet
  $("#edit").classList.toggle("ed-locked", !!E.locked);
  tipDraw();   // [board: current] follows the pieces
  live.ask(pr ? null : fen);   // v9.0
  return pr;
}
// v8.5: the board's position as kept on your account: a favourite, in the archive, or opened from a course
const edSaved = fen => savedOf(fen) || (E.own && key4(E.own.fen) === key4(fen) ? E.own : null);
/* v8.1: the position's code under the board when it's a saved position (a daily D…, training T… or
   your own U…); otherwise how to save it */
function edCode(fen, pr){
  const el = $("#ed-code"); if (!el) return;
  if (pr || Object.keys(E.b).length < 2) { el.hidden = true; tipHead(null); return; }
  const f = edSaved(fen), id = f && /^[DTU]\d{7}$/.test(f.id || "") ? f.id : null;
  el.hidden = false;
  el.textContent = id ? "Position " + id : "Not saved yet: tap Save to keep it";
  tipHead(id);
}
// v8.6: the Tip box's heading names the position: "TIP for U4244692" (the code as typed, not in capitals)
function tipHead(id){ const h = $("#ed-tip-h"); if (h) h.innerHTML = "Tip" + (id ? ` <span class="ed-hd-c">for ${esc(id)}</span>` : ""); }
/* v8.1: a saved position opened to edit (the pencil, or a course) keeps its pieces: only the title and tip change */
const LOCKED = "Saved positions keep their pieces: you can change the title and tip.";
const edLocked = () => { if (!E.locked) return false; edMsg(LOCKED); return true; };
/* The heart (v6.5): an outline until the position is one of your favourites, then filled, as on the
   game screen; greyed out while the position can't be played (e.g. a king missing). */
function edHeart(pr){
  const b = $("#ed-fav"); if (!b) return;
  const fen = edFen(), on = !pr && !!favouriteOf(fen), grey = !!pr || (!on && !savedOf(fen) && !$("#ed-title").value.trim());   // v8.6: a new position needs a title
  b.classList.toggle("on", on);
  b.classList.toggle("off", grey);
  b.setAttribute("aria-disabled", grey ? "true" : "false");
  b.setAttribute("aria-pressed", on ? "true" : "false");
  b.setAttribute("aria-label", on ? "Remove from favourites" : "Add to favourites");
  b.title = pr ? "Set up a position that can be played first" : on ? "Remove from favourites" : "Add to favourites";
}
/* A position that's already your own saved position (from v8.5 in the archive too): fill in its title and tip, if the boxes are empty */
let knownId = null, savedTT = null, ttFailed = false;   // savedTT (v6.6): the title and tip as saved, for Save
function edKnown(fen){
  const f = edSaved(fen), id = f && ownU(f) ? f.id : null;
  if (id === knownId) { edSaveBtn(); return; }
  knownId = id; savedTT = null; ttFailed = false;
  edSaveBtn();
  if (!id) return;
  const t0 = f.title && f.title !== "Favourite" ? f.title.slice(0, 30) : "";
  if (!$("#ed-title").value && t0) { $("#ed-title").value = t0; titleCount(); }
  rest("positions?id=eq." + encodeURIComponent(id) + "&select=tip").then(r => {
    if (knownId !== id) return;
    const tip = Array.isArray(r) && r[0] && r[0].tip || "";
    if (tip && !$("#ed-tip").value) { $("#ed-tip").value = tip; tipDraw(); }
    savedTT = {title: t0, tip};
    edSaveBtn();
  }).catch(() => { if (knownId === id) { ttFailed = true; edSaveBtn(); } });
}
/* Save and Add to course (always there from v8.5; from v6.6 Save was only for a favourite of your own, to
   keep a change to its title or tip). Save keeps the position without the heart; once it's kept, it
   saves changes to the title and tip, and says "Saved ✓" when there are none. Greyed out (.off, still
   tappable: the message says why) while the position can't be played or can't be yours. */
const NOT_YOURS = "Only your own, daily and training positions can go in a course.";
function edSaveBtn(){
  const b = $("#ed-save"), c = $("#ed-course"); if (!b) return;
  const fen = edFen(), pr = edProblem(fen), f = pr ? null : edSaved(fen);
  if (E.course) {   // v9.1: Save puts it in the course, a kept position too
    const no = !!pr || E.course.has(fen) || (f ? !courseable(f) : !$("#ed-title").value.trim());
    b.textContent = "Save"; b.disabled = !!E.course.busy; b.classList.toggle("off", no); b.setAttribute("aria-disabled", no ? "true" : "false");
    return;
  }
  const changed = knownId ? (savedTT ? savedTT.title !== $("#ed-title").value.trim() || savedTT.tip !== $("#ed-tip").value.trim() : ttFailed) : true;
  const kept = !!knownId && !changed;
  const off = (el, on) => { el.classList.toggle("off", on); el.setAttribute("aria-disabled", on ? "true" : "false"); };
  b.textContent = kept && !pr ? "Saved ✓" : "Save";
  b.disabled = kept && !pr;
  const noTitle = !$("#ed-title").value.trim();   // v8.6: a title is needed to save
  off(b, !!pr || (!!f && !knownId) || noTitle);
  off(c, !!pr || (!!f && !courseable(f)));
}
const titleCount = () => { $("#ed-title-n").textContent = $("#ed-title").value.length + " of 30 characters"; edSaveBtn(); edHeart(edProblem(edFen())); };
// The pieces of a FEN as E.b ({e1: "wk", …}); flipped: White and Black swapped (a Black-to-move FEN)
function fenBoard(f, flipped){
  const b = {};
  f.split(" ")[0].split("/").forEach((row, i) => {
    let fi = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) { fi += +ch; continue; }
      const white = ch === ch.toUpperCase();
      if (flipped) b["abcdefgh"[fi] + (i + 1)] = (white ? "b" : "w") + ch.toLowerCase();   // swapped: rank 8 becomes rank 1
      else b["abcdefgh"[fi] + (8 - i)] = (white ? "w" : "b") + ch.toLowerCase();
      fi++;
    }
  });
  return b;
}
/* Open Set up a position: an empty board, or (v6.6, the pencil in My endgames) one of your own
   favourites with its title and tip filled in */
function openEditor(o){
  G.edFrom = document.activeElement;
  E.locked = !!(o && o.fen && o.id);   // v8.1: a saved position of yours: pieces locked
  E.own = E.locked ? {id: o.id, fen: o.fen, title: o.title, mine: true} : null;   // v8.5
  existing = null; $("#ed-exist").hidden = true;
  E.back = o && o.back || null;        // v8.1: where Back goes (the course editor)
  // v9.1: for a course (newForCourse): named under the heading, and no Add to course; over: above the Courses page
  E.course = o && o.course || null; E.over = !!(o && (o.over || o.course));
  $("#edit").classList.toggle("over", E.over);
  $("#ed-for").hidden = !E.course; $("#ed-for").textContent = E.course ? "For " + E.course.name : "";
  $("#ed-course").hidden = !!E.course;
  E.b = o && o.fen ? fenBoard(o.fen, false) : {}; E.sel = null;   // otherwise always an empty board
  $("#ed-title").value = o && o.title && o.title !== "Favourite" ? o.title.slice(0, 30) : "";
  $("#ed-tip").value = ""; knownId = null; savedTT = null; titleCount(); $("#ed-favmsg").hidden = true;
  $("#edit").classList.add("show"); $("#edit").scrollTop = 0;
  edRender();
  edMsg(E.locked ? LOCKED : o && o.fen ? "Change the title and tip, then Save" : HINT);
  $("#ed-x").focus({preventScroll: true});
}
/* v8.6: back with something not saved asks "Save changes?": a new, playable position of your own not saved yet,
   or a change to your own saved position's title or tip. Yes saves (a title needed) and leaves; No leaves. */
function edDirty(){
  if (!signedIn() || edBusy || E.locked && !knownId) return false;   // a save already under way finishes by itself
  const fen = edFen(); if (edProblem(fen) || Object.keys(E.b).length < 2) return false;
  if (E.course) return !E.course.busy && !E.course.has(fen);   // v9.1
  const f = edSaved(fen);
  if (!f) return true;
  if (!ownU(f) || !knownId) return false;
  return !savedTT ? false : savedTT.title !== $("#ed-title").value.trim() || savedTT.tip !== $("#ed-tip").value.trim();
}
const edAskOpen = () => !$("#ed-ask").hidden;
function edAsk(on){ $("#ed-ask").hidden = !on; if (on) $("#ed-ask-y").focus(); }
export function backEditor(){
  if (edAskOpen()) { edAsk(false); return; }
  if (!$("#ed-exist").hidden || !$("#ed-note").hidden) return;
  if (edDirty()) { edAsk(true); return; }
  closeEditor();
}
$("#ed-ask-y").addEventListener("click", async () => { edAsk(false); if (E.course) saveForCourse(false); else if (await edSave()) closeEditor(); });
$("#ed-ask-n").addEventListener("click", () => { edAsk(false); closeEditor(); });
$("#ed-ask").addEventListener("click", e => { if (e.target.id === "ed-ask") edAsk(false); });
export function closeEditor(){
  edAsk(false); live.stop();
  $("#edit").classList.remove("show", "over");
  const back = E.back; E.back = null; E.locked = false; E.own = null; E.course = null; E.over = false;
  redrawPick();   // v8.5: what was added, saved, renamed or taken off shows straight away
  if (back) { back(); return; }   // v8.1: back to the course editor
  const f = G.edFrom;
  if (f) (f.isConnected || !f.id ? f : document.getElementById(f.id) || f).focus({preventScroll: true});   // the tile was redrawn
}
// v8.5: My endgames under the editor, redrawn; also when a save finishes after going back
const redrawPick = () => { if ($("#pick").classList.contains("show")) fillPick(); };
// v8.1: open Set up a position on a saved position of yours from a course (js/pcourses.js); back() on closing
export function editOwnPosition(o, back){ openEditor(Object.assign({}, o, {back})); }
/* v9.1: Set up a position for a course (js/pcourses.js, its + board): c = {id, name, has(fen): in it already,
   add(position): put it in, done(): once it is, back(): left without}. Save, or the heart, keeps the position and
   puts it in the course in one go. One you already have, or a daily or training position with the same pieces, is
   simply put in. If putting it in fails it stays saved, and Save tries that again. */
export function newForCourse(c){ openEditor({course: c, back: c.back}); }
async function saveForCourse(heart){
  const c = E.course, fen = edFen(), pr = edProblem(fen);
  if (!c || c.busy) return;
  if (pr) { edFavMsg(pr); return; }
  if (c.has(fen)) { edFavMsg("It’s already in this course."); return; }
  let f = edSaved(fen); const isNew = !f;
  if (f && !courseable(f)) { edFavMsg(NOT_YOURS); return; }
  if (isNew && !$("#ed-title").value.trim()) { needTitle(); return; }
  if (isNew || ownU(f)) { const t = tipOk(); if (!t.ok) { edFavMsg(t.text); $("#ed-tip").focus(); return; } }
  const tt = typedTT(), changed = !!savedTT && (savedTT.title !== tt.title || savedTT.tip !== tt.tip);
  c.busy = true; edSaveBtn();
  const stop = t => { c.busy = false; if (E.course === c) { edState(); edFavMsg(t); } };
  try {
    if (heart ? !favouriteOf(fen) : isNew) f = await (heart ? favouriteFen(fen) : savePosition(fen)) || edSaved(fen);
    if (!/^[DT]/.test(f.id) && !(edSaved(fen) || f).mine) { stop("This is another player’s position, so it can’t go in a course. Change the pieces to make your own."); return; }
    if (/^U/.test(f.id) && (isNew || changed)) {
      try { await saveTitleTip(fen, true, tt); }
      catch (e) { stop("Saved, but the title and tip weren’t, so it isn’t in the course yet. " + (/title_long/.test(e.message) ? "Keep the title to 30 characters." : "Tap Save to try again.")); return; }
    }
  } catch (e) {
    stop(/favourites_limit/.test(e.message) ? e.details || "You’ve reached the most favourites for a Free account. Save keeps it without the heart." : /invalid_fen/.test(e.message) ? e.details || "That position can’t be saved." : "Couldn’t save. Check you’re online and try again.");
    return;
  }
  try { await c.add(edSaved(fen) || f); }
  catch (e) { stop("Saved, but it isn’t in the course yet. Tap Save to try again."); return; }
  c.busy = false;
  if (E.course !== c) return;   // gone back already: it's in the course all the same
  E.back = null; closeEditor(); c.done();
}
$("#ed-x").addEventListener("click", backEditor);
$("#ed-tray").addEventListener("click", e => {
  if (edLocked()) return;   // v8.1
  if (e.target.closest("#ed-clear")) { E.b = {}; edRender(); edMsg("Board cleared"); return; }
  const b = e.target.closest("button[data-k]"); if (!b) return;
  E.sel = E.sel === b.dataset.k ? null : b.dataset.k;
  edRender();
  edMsg(placeMsg());
});
$("#ed-board").addEventListener("click", e => {
  const b = e.target.closest("button[data-sq]"); if (!b) return;
  if (edLocked()) return;   // v8.1
  const sq = b.dataset.sq;
  if (!E.sel) { if (E.b[sq]) { delete E.b[sq]; edRender(); } else edMsg(HINT); return; }   // no tray choice: tapping a piece removes it
  if (E.sel === "x" || E.b[sq] === E.sel) delete E.b[sq];                      // eraser, or tap the same piece again: remove
  else if (E.sel[1] === "p" && (sq[1] === "1" || sq[1] === "8")) { edMsg("Pawns can't go on the first or last rank", true); return; }
  else {
    if (E.sel[1] === "k") for (const s2 in E.b) if (E.b[s2] === E.sel) delete E.b[s2];   // one king per side: move it
    E.b[sq] = E.sel;
  }
  const pr = edRender();
  edMsg(pr && Object.keys(E.b).length > 1 ? pr : placeMsg(), !!pr && Object.keys(E.b).length > 1);
});
/* Paste a FEN onto the editor board. Accepts a full FEN or just the piece placement.
   The pieces go on the board so they can be checked or changed before Play; positions are
   always White to move, so from v6.5 a Black-to-move FEN has White and Black swapped (the board
   turned round, the colours changed), so Black's side becomes White's (before v6.5 only the side
   to move was changed). */
function edLoadFen(raw){
  if (edLocked()) { $("#ed-fen").value = edFen(); return; }   // v8.1
  let f = String(raw || "").trim().replace(/\s+/g, " ");
  if (!f) { edMsg("Paste a FEN first.", true); return; }
  const parts = f.split(" ");
  if (parts.length === 1) f += " w - - 0 1";
  else if (parts.length === 2) f += " - - 0 1";
  else if (parts.length === 3) f += " - 0 1";
  else if (parts.length === 4) f += " 0 1";
  else if (parts.length === 5) f += " 1";
  const v = new Chess().validate_fen(f);
  if (!v.valid) { edMsg("That FEN isn’t valid. Check it and try again.", true); return; }
  const black = f.split(" ")[1] === "b";
  E.b = fenBoard(f, black); E.sel = null;
  $("#ed-fen").blur();
  const pr = edRender();
  if (pr) edMsg(pr, true);
  else edMsg(black ? "Loaded, with White and Black swapped" : "Loaded");
}
$("#ed-load").addEventListener("click", () => edLoadFen($("#ed-fen").value));
$("#ed-fen").addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); edLoadFen($("#ed-fen").value); } });
$("#ed-fen").addEventListener("paste", () => setTimeout(() => edLoadFen($("#ed-fen").value), 0));   // load as soon as it's pasted
$("#ed-fen").addEventListener("focus", () => $("#ed-fen").select());   // tap the box to replace what's there

$("#ed-play").addEventListener("click", () => {
  const fen = edFen(), pr = edProblem(fen);
  if (pr) { edMsg(pr, true); return; }
  saveTitleTip(fen).catch(() => {});   // a favourite of your own: keep any change to its title and tip
  setOrigin(E.course ? "setup" : E.over ? "courses" : "pick");   // where it was opened from (v5.8; v9.1: Courses)
  playingAs(null);   // v8.9.1
  loadFen(fen);
  if (!G.err) { live.stop(); toBoard(); } else edMsg(G.err, true);
});
const key4 = f => String(f || "").trim().split(/\s+/).slice(0, 4).join(" ");
/* v6.6: the heart found the position already saved (by another player, or as a daily position), so the
   title and tip typed here can't be used. Load existing position keeps it as a favourite and fills in
   its own title and tip; Amend this position takes it off again (nothing kept) and goes back to the
   board, keeping what's typed. */
let existing = null;
function askExisting(p, archived, viaSave){
  if (!$("#edit").classList.contains("show")) return;   // v8.5: gone back before the answer came
  existing = {p, archived, viaSave};
  const daily = /^D/.test(p.id);
  $("#ed-ex-t").textContent = (p.title ? "“" + p.title + "”" : "This position") + (daily ? " is already a daily position" : " was already saved by another player")
    + ", so your title and tip can’t be used.";
  $("#ed-exist").hidden = false; $("#ed-ex-load").focus();
}
async function existingChoice(load){
  const x = existing; existing = null; $("#ed-exist").hidden = true;
  if (!x) return;
  if (load && x.viaSave) {   // v8.5: Save kept nothing: loading it adds it to favourites, as the heart does
    try { await favouriteFen(x.p.fen); }
    catch (e) { edFavMsg(/favourites_limit/.test(e.message) ? e.details || "You’ve reached the most favourites for a Free account." : "Couldn’t load it. Check you’re online and try again."); return; }
  }
  if (load) {
    $("#ed-title").value = x.p.title ? x.p.title.slice(0, 30) : ""; titleCount();
    $("#ed-tip").value = "";
    try {
      const t = await rest("rpc/position_tip", {method: "POST", body: {p_id: x.p.id}});
      $("#ed-tip").value = typeof t === "string" ? t : "";
    } catch (e) {}
    tipDraw();
    edFavMsg("Added to My endgames");
  } else {
    try {
      if (x.viaSave) {}   // nothing was kept
      else if (x.archived) await setFavourite(favouriteOf(edFen()) || {id: x.p.id, fen: x.p.fen}, false);
      else { await rest("favourites?position_id=eq." + encodeURIComponent(x.p.id), {method: "DELETE"}); await refreshFavourites(); }
    } catch (e) {}
    edMsg("Not saved: change the pieces to make your own position");
    $("#ed-board").scrollIntoView({behavior: "smooth", block: "start"});
  }
  edState();
}
// The buttons and the code under the board after a save (v8.5), without redrawing the board
function edState(){ const fen = edFen(), pr = edProblem(fen); edHeart(pr); edKnown(fen); edCode(fen, pr); }
$("#ed-ex-load").addEventListener("click", () => existingChoice(true));
$("#ed-ex-amend").addEventListener("click", () => existingChoice(false));
const NEED_TITLE = "Add a title to save this position.";
function needTitle(){ edFavMsg(NEED_TITLE); $("#ed-title").focus(); }
/* Save (v8.5): resolves with the position kept on your account, or null (the message says why) */
async function edSave(){
  const fen = edFen(), pr = edProblem(fen);
  if (pr) { edFavMsg(pr); return null; }
  if (!signedIn()) { edFavMsg("You’ve been signed out. Sign in again from the start page to save positions."); return null; }
  if (edBusy) return null;
  const f = edSaved(fen);
  if (f && !ownU(f)) { edFavMsg(/^[DT]/.test(f.id) ? "This position is already saved. Its title and tip can’t be changed." : "This is another player’s position, so its title and tip can’t be changed."); return null; }
  if (!$("#ed-title").value.trim()) { needTitle(); return null; }   // v8.6
  const t = tipOk(); if (!t.ok) { edFavMsg(t.text); $("#ed-tip").focus(); return null; }
  const tt = typedTT();
  edBusy = true; $("#ed-save").disabled = true;
  try {
    const p = f || await savePosition(fen);
    if (!f && !p.mine) { askExisting(p, false, true); return null; }
    try { await saveTitleTip(fen, !!f, tt); }
    catch (e) { edFavMsg((f ? "" : "Saved, but the title and tip weren’t. ") + (/title_long/.test(e.message) ? "Keep the title to 30 characters." : "Couldn’t save them. Check you’re online and try again.")); return null; }
    edFavMsg(f ? "Saved" : "Saved: it’s in Saved positions, at the end of My endgames");
    return edSaved(fen) || p;
  } catch (e) {
    edFavMsg(e.status === 404 ? "Saving isn’t ready yet. Tap ♥ to keep this position." : /invalid_fen/.test(e.message) ? e.details || "That position can’t be saved." : "Couldn’t save. Check you’re online and try again.");
    return null;
  } finally { edBusy = false; edAfter(); }
}
$("#ed-save").addEventListener("click", () => { if (E.course) saveForCourse(false); else edSave(); });
// After a save: the editor's buttons, or My endgames if you've gone back already (v8.5)
function edAfter(){ if ($("#edit").classList.contains("show")) edState(); else redrawPick(); }
const typedTT = () => ({title: $("#ed-title").value.trim(), tip: $("#ed-tip").value.trim()});
// The board's position has just been kept with this title and tip (a blank title: the one made from the pieces)
function takeSaved(id, title, tip){
  const f = $("#edit").classList.contains("show") && edSaved(edFen());
  if (!f || f.id !== id) return;   // gone back, or the pieces have changed since
  if (!$("#ed-title").value.trim() && title) $("#ed-title").value = title.slice(0, 30);
  knownId = id; savedTT = {title: title ? title.slice(0, 30) : "", tip}; ttFailed = false;
  titleCount();
}

/* The heart on Set up a position (v6.5). The first time it's ever tapped, a one-off note says favourites
   may be chosen as a daily endgame (before v6.5 that was a line at the top of the page). Then it adds
   the position to your favourites (the database finds or makes its code, js/favourites.js
   favouriteFen), with the title and tip typed above when it's your own position; tapped again it
   takes it off (kept in the archive). */
const NOTE_SEEN = "pe-ed-daily-note";
let edBusy = false;
function edFavMsg(t){
  const m = $("#ed-favmsg"); m.textContent = t; m.hidden = !t;
  clearTimeout(edFavMsg.t); if (t) edFavMsg.t = setTimeout(() => { m.hidden = true; }, 4000);
}
// Save the title and tip typed above on a saved position of your own (U code). Resolves true if saved.
async function saveTitleTip(fen, always, typed){
  const f = edSaved(fen), {title, tip} = typed || typedTT();
  if (!f || !ownU(f) || (!always && !title && !tip) || !tipOk().ok) return false;
  if (knownId === f.id && savedTT && savedTT.title === title && savedTT.tip === tip) return true;   // nothing changed
  const t = await renameFavourite(f.id, title, tip);
  takeSaved(f.id, t || title, tip);
  return true;
}
async function edFav(){
  const fen = edFen(), pr = edProblem(fen);
  if (pr) { edMsg(pr, true); return; }
  if (!signedIn()) { edFavMsg("You’ve been signed out. Sign in again from the start page to keep favourites."); return; }
  if (edBusy) return;
  if (!favouriteOf(fen) && !savedOf(fen) && !$("#ed-title").value.trim()) { needTitle(); return; }   // v8.6
  let seen = ""; try { seen = localStorage.getItem(NOTE_SEEN) || ""; } catch (e) {}
  if (!seen) {
    try { localStorage.setItem(NOTE_SEEN, "1"); } catch (e) {}
    $("#ed-note").hidden = false; $("#ed-note-ok").focus();
    return;   // OK on the note carries on
  }
  if (E.course) { saveForCourse(true); return; }   // v9.1
  const was = favouriteOf(fen), archived = archive().some(x => x.id && key4(x.fen) === key4(fen));
  if (!was && !savedOf(fen) && !$("#ed-title").value.trim()) { needTitle(); return; }   // v8.6: a new position needs a title
  if (!was) { const t = tipOk(); if (!t.ok) { edFavMsg(t.text); $("#ed-tip").focus(); return; } }
  const tt = typedTT();   // as typed now: the boxes may have been cleared before the database answers
  edBusy = true;
  $("#ed-fav").classList.toggle("on", !was);   // shown straight away
  try {
    if (was) { await setFavourite(was, false); edFavMsg("Removed from favourites"); }
    else {
      const p = await favouriteFen(fen);
      let note = "Added to My endgames";
      if (tt.title || tt.tip) {
        const f = favouriteOf(fen);
        if (f && f.mine && /^U/.test(f.id)) {
          try { await saveTitleTip(fen, false, tt); } catch (e) { note = /title_long/.test(e.message) ? "Added to My endgames, but keep the title to 30 characters, then Save." : "Added to My endgames, but the title and tip couldn’t be saved. Try again."; }
        } else { askExisting(p, archived); return; }   // v6.6: load it, or change the pieces
      }
      edFavMsg(note);
    }
  } catch (e) {
    if (/favourites_limit/.test(e.message)) edFavMsg(e.details || "You’ve reached the most favourites for a Free account.");
    else if (/invalid_fen/.test(e.message)) edFavMsg(e.details || "That position can’t be saved.");
    else edFavMsg("Couldn’t update favourites. Check you’re online and try again.");
  } finally {
    edBusy = false;
    edAfter();
  }
}
$("#ed-fav").addEventListener("click", edFav);
$("#ed-note-ok").addEventListener("click", () => { $("#ed-note").hidden = true; $("#ed-fav").focus(); edFav(); });
$("#ed-note").addEventListener("click", e => { if (e.target.id === "ed-note") { $("#ed-note").hidden = true; $("#ed-fav").focus(); edFav(); } });
$("#ed-title").addEventListener("input", titleCount);
// Add to course (v8.0; always there from v8.5): a position not kept yet is saved first, without the heart
$("#ed-course").addEventListener("click", async () => {
  const fen = edFen(), pr = edProblem(fen);
  if (pr) { edFavMsg(pr); return; }
  if (!signedIn()) { edFavMsg("You’ve been signed out. Sign in again from the start page to make courses."); return; }
  const f = edSaved(fen);
  if (f && !courseable(f)) { edFavMsg(NOT_YOURS); return; }
  const p = f || await edSave();
  if (p && $("#edit").classList.contains("show")) openAddToCourse(p);
});
initTipBox(() => edFen(), edSaveBtn);

/* Home on My endgames and on the Account menu (js/menu.js): closes every screen opened from the start
   screen and shows the start screen. Set up a position has a back arrow instead (back to My endgames). */
export function goHome(){
  const go = () => {
    ["#howto", "#edit", "#pick"].forEach(id => $(id).classList.remove("show"));
    if ($("#start").classList.contains("gone")) { startMeta(); $("#start").classList.remove("gone"); }
    returnFocus($("#st-play"));
  };
  // v5.12: from My endgames the card turns over to the start screen (v5.11 only turned it for Escape
  // and tapping outside), whether My endgames was opened from the start screen or from a game
  if ($("#pick").classList.contains("show")) flip(go); else go();
}
$("#pick-x").addEventListener("click", goHome);
$("#pick").addEventListener("click", e => { if (e.target.id === "pick") closePick(); });
// v9.0: Home on the Account menu when it was opened over the result screen: on to the start screen
onAccountHome(() => { if ($("#start").classList.contains("gone")) { $("#end").classList.remove("show"); goHome(); } });

/* How to play on a first visit, over the start screen: Home, Got it (v9.8: "Go to the start page" under "Start with an
   easy win", when easy), Escape or tapping outside closes it.
   Opening it marks it as seen in this browser ("pe-howto"). From the Account menu it's js/menu.js's. */
export function openHowto(easy){
  howtoFrom(false);
  $("#howto-easy").hidden = !easy;
  const b = $("#howto-close");
  b.textContent = easy ? "Go to the start page" : "Got it"; b.classList.toggle("st-alt", !!easy); b.classList.toggle("st-play", !easy);
  G.howFrom = document.activeElement;
  try { localStorage.setItem("pe-howto", "seen"); } catch (e) {}
  $("#howto").classList.add("show");
  $("#howto").scrollTop = 0;
  $("#howto-x").focus({preventScroll: true});
}
export function closeHowto(){
  $("#howto").classList.remove("show");
  returnFocus(G.howFrom && G.howFrom !== document.body ? G.howFrom : $("#st-play"));
}
const firstHowto = () => !$("#account").classList.contains("show");   // not the menu's
$("#howto-x").addEventListener("click", () => { if (firstHowto()) closeHowto(); });
$("#howto-close").addEventListener("click", closeHowto);
// v9.8: the easy win: Ladder mate, straight to the board. Won, the result screen offers today's endgame (js/courses.js, G.easy)
$("#howto-easy").addEventListener("click", () => {
  G.fromRec = null; playingAs(null); setOrigin("home");
  loadFen(LADDER.fen);
  if (G.err) { closeHowto(); return; }
  G.easy = LADDER.fen.split(" ").slice(0, 4).join(" ");
  flip(() => { $("#howto").classList.remove("show"); $("#start").classList.add("gone"); window.scrollTo(0, 0); });
});
$("#howto").addEventListener("click", e => { if (e.target.id === "howto" && firstHowto()) closeHowto(); });

// Share result: phone share sheet if available, otherwise copy to clipboard
// Signed out, after sharing (from v3.18): suggest an account, at most once a day
function nudge(){
  if (signedIn() || PE_TEST) return;
  const t = dayKey(new Date());
  try { if (localStorage.getItem("pe-nudge") === t) return; localStorage.setItem("pe-nudge", t); } catch (e) {}
  $("#end-nudge").hidden = false;
  $("#end-nudge").scrollIntoView({behavior: "smooth", block: "nearest"});
}
$("#nudge-no").addEventListener("click", () => { $("#end-nudge").hidden = true; $("#endshare").focus(); });
$("#nudge-yes").addEventListener("click", () => {
  $("#end-nudge").hidden = true;
  openAccount();
  setTimeout(() => { const e = $("#acct-email"); if (e && !e.closest("[hidden]")) e.focus(); }, 50);
});
/* Share some text: the phone's share sheet if there is one, otherwise copy it (as plain text and
   as HTML with <br> line breaks, so mail apps keep the lines). btn shows "Copied to clipboard"
   for 2 s, then its own label again. after() runs once shared or copied (e.g. the account nudge).
   Used by the result screen's Share and, from v4.18, the position card's Share. */
export async function shareOut(text, btn, after){
  const label = btn.innerHTML;   // "Share" and its icon, put back after a message
  const ok = () => { if (after) after(); };
  const done = msg => { btn.textContent = msg; setTimeout(() => { btn.innerHTML = label; }, 2000); if (msg !== "Couldn’t share") ok(); };
  try { if (navigator.share) { await navigator.share({text: text}); ok(); return; } } catch (e) { if (e && e.name === "AbortError") return; }
  try {
    if (window.ClipboardItem && navigator.clipboard.write) {
      const esc = t => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      const html = text.split(NL).map(esc).join("<br>");
      await navigator.clipboard.write([new ClipboardItem({
        "text/plain": new Blob([text], {type: "text/plain"}),
        "text/html": new Blob([html], {type: "text/html"})
      })]);
      done("Copied to clipboard"); return;
    }
  } catch (e) {}
  try { await navigator.clipboard.writeText(text); done("Copied to clipboard"); return; } catch (e) {}
  try {   // older browsers
    const ta = document.createElement("textarea"); ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.appendChild(ta); ta.select(); document.execCommand("copy"); ta.remove(); done("Copied to clipboard");
  } catch (e) { done("Couldn’t share"); }
}
$("#endshare").addEventListener("click", () => shareOut(shareText(), $("#endshare"), nudge));
