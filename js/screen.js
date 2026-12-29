/* playendgames+ – js/screen.js
   Drawing the screen and every readout.
   One of the app's script files (modules): what it uses from the others is listed below. */

import { $ } from "./dom.js";
import { NAMES, PIMG } from "./pieces.js";
import { G, legal, over } from "./state.js";
import { tick } from "./clock.js";
import { preTargets } from "./moves.js";
import { anAt, bestBefore, oops, rateAt, recompute, requestAnalysis, updateSlip } from "./analysis.js";
import { moveRow, showEnd } from "./results.js";
import { readAttempts, readDayBest, readWins, writeDayBest } from "./storage.js";
import { moveScore } from "./par.js";
import { shownEval } from "./tablebase.js";
import { newFewest, showRecords } from "./records.js";
import { draw as peekDraw, peekFree, PEEK_COST } from "./peek.js";   // v6.19
import { slide, SLIDE_MS } from "./slide.js";   // v9.4
import { held, HOLD_MOVES, holding, holdLeft, paintHold } from "./hold.js";   // v10.8
import { showTitle } from "./gametitle.js";   // v5.12
import { updateTip, tipOpenedToday } from "./train-core.js";   // v5.5   // Best / Fastest / fewest on the result screen (v5.1, v5.2)

/* =====================================================================
   3. DRAWING THE SCREEN
   render() redraws the board and updates every readout. It runs after
   every move, selection, undo and reload.
   ===================================================================== */
export function render(){
  const c = G.chess, files = "abcdefgh", bd = c.board();

  // Find the king in check, if any
  let kingSq = null;
  if (c.in_check()) {
    for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
      const p = bd[r][f];
      if (p && p.type === "k" && p.color === c.turn()) kingSq = files[f] + (8 - r);
    }
  }

  // Build the 64 squares, top-left (a8) first
  const preOn = !c.game_over() && c.turn() !== G.human;   // premove shading only while the engine is to move
  const targets = G.sel ? legal(G.sel) : (preOn && G.preSel) ? preTargets(G.preSel) : [];
  const {mine, theirs} = lastMoves();
  let html = "";
  for (let ri = 0; ri < 8; ri++) {
    for (let fi = 0; fi < 8; fi++) {
      const rank = 8 - ri, file = fi;   // White at the bottom
      const sq = files[file] + rank, p = c.get(sq);
      const cls = ["sq", (file + rank) % 2 === 1 ? "d" : "l"];             // light or dark square
      if (p) cls.push(p.color, "t" + p.type);                                // piece colour and type
      // v6.12: Black's last move in pale yellow; your last move in its rating's colour (yellow until the
      // rating arrives, then paintMine() recolours it), kept after Black replies, until your next move.
      // Where the two moves share a square, Black's shows
      if (theirs && (theirs.from === sq || theirs.to === sq)) cls.push("lastb");
      else if (mine && (mine.from === sq || mine.to === sq)) cls.push("last", "mine", ...(mine.r ? ["r-" + mine.r.cls] : []));
      if (G.sel === sq) cls.push("sel");
      if (preOn && (G.preSel === sq || (G.pre && (G.pre.from === sq || G.pre.to === sq)))) cls.push(G.pre ? "pre" : "presel");   // premove
      if (kingSq === sq) cls.push("chk");
      const t = targets.find(m => m.to === sq);
      if (t) cls.push(p ? "cap" : "dot");                                    // legal-move marker
      const label = sq + (p ? " " + (p.color === "w" ? "white " : "black ") + NAMES[p.type] : " empty");
      html += `<button type="button" class="${cls.join(" ")}" data-sq="${sq}" aria-label="${label}">`
        + (fi === 7 ? `<span class="co r">${rank}</span>` : "")       // rank number on the right edge
        + (ri === 7 ? `<span class="co f">${files[file]}</span>` : "") // file letter on the bottom edge
        + (p ? `<img class="pc" src="${PIMG[p.color + p.type]}" alt="" draggable="false">` : "")
        + `</button>`;
    }
  }
  $("#board").innerHTML = html + slipArrow();
  if (G.peek) peekDraw(); else slideOn();   // v9.4
  if (!G.peek) $("#board").classList.remove("peeking");   // v6.19: Watch shows its line instead

  updateStatus();

  // Everything else that depends on the position
  requestAnalysis();   // analyse any new position in the background
  recompute();
  showEnd(c);
  updateTally();
  updateAcc();
  updateUndo();
  updateEval();
  tick();
  moveList();
  updateRow();
  updateSlip();
}

// v9.4: the move just played (G.sl, set by js/moves.js) slides to its square; drawn again part-way, it carries on
function slideOn(){
  const s = G.sl;
  if (!s) return;
  const at = performance.now() - s.t;
  if (s.ver !== G.ver || s.fen !== G.chess.fen() || at >= SLIDE_MS) { G.sl = null; return; }
  slide($("#board"), s.mv, false, at);
}

// v6.12: the last move on each side ({from, to}; yours also with k, its ply, and r, its rating once
// known): Black's only when it is the latest move, yours until your next move
function lastMoves(){
  const h = G.chess.history({verbose: true});
  let mine = null, theirs = null;
  for (let i = h.length - 1; i >= 0 && !mine; i--) {
    if (h[i].color === G.human) mine = {from: h[i].from, to: h[i].to, k: i + 1, r: rateAt(i + 1)};
    else if (i === h.length - 1) theirs = {from: h[i].from, to: h[i].to};
  }
  return {mine, theirs};
}
// v6.12: recolour your last move's squares when its rating arrives (js/analysis.js onAnalysis)
export function paintMine(){
  const sqs = document.querySelectorAll("#board .sq.mine");
  if (!sqs.length) return;
  const {mine} = lastMoves(), cls = mine && mine.r ? "r-" + mine.r.cls : "";
  sqs.forEach(b => {
    [...b.classList].filter(x => x.startsWith("r-") && x !== cls).forEach(x => b.classList.remove(x));
    if (cls) b.classList.add(cls);
  });
}

// v6.11: an arrow over the board while a box shows (js/analysis.js), drawn like the tip boards' arrows
// (js/tipfmt.js), plain (v6.12). The Oops box shows Black's held
// reply in orange; a hint is green
const AR_ORANGE = "#E08A00", AR_GREEN = "#2F7D4F";   // js/tipfmt.js COLOURS
function slipArrow(){
  const o = oops();
  if (!o) {   // v6.14: a hint's arrow, green
    const m = hintOn() ? bestBefore(G.fens.length) : null;
    return m ? arrowSvg(m.from, m.to, AR_GREEN, "hint") : "";
  }
  return arrowSvg(G.held.from, G.held.to, AR_ORANGE, o.kind);
}
function arrowSvg(from, to, col, id){
  const xy = sq => [sq.charCodeAt(0) - 97 + .5, 8 - +sq[1] + .5];
  const [ax, ay] = xy(from), [bx, by] = xy(to), len = Math.hypot(bx - ax, by - ay);
  const ex = bx - (bx - ax) / len * .32, ey = by - (by - ay) / len * .32;   // the head ends inside the square
  return `<svg class="held-ar" data-kind="${id}" viewBox="0 0 8 8" aria-hidden="true"><defs><marker id="held-mk-${id}" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="3" markerHeight="3" orient="auto"><path d="M0 0L10 5L0 10z" fill="${col}"/></marker></defs>`
    + `<line x1="${ax}" y1="${ay}" x2="${ex.toFixed(3)}" y2="${ey.toFixed(3)}" stroke="${col}" stroke-width=".17" stroke-linecap="round" opacity=".9" marker-end="url(#held-mk-${id})"/></svg>`;
}

// Move-rating squares under the status line (updated as each move's rating arrives)
export function updateRow(){
  const r = moveRow(), el = $("#mrow");
  if (el.textContent === r) return;
  el.textContent = r;
  const n = {"🟩": 0, "🟨": 0, "🟥": 0};
  for (const ch of r) if (ch in n) n[ch]++;
  el.setAttribute("aria-label", "Move ratings: " + n["🟩"] + " good, " + n["🟨"] + " inaccurate, " + n["🟥"] + " mistakes or blunders");
}

/* Status line: "Your move", "Thinking…", the result, or what a box's arrow shows; from v6.12 with the
   try first ("Try 2: Your move"). "Show White's best move" and its wording went in v6.13. */
export function updateStatus(){
  const c = G.chess;
  let s;
  if (G.timeUp) s = "Time’s up. You lose on time.";
  else if (c.in_checkmate()) s = (c.turn() === "w" ? "Black" : "White") + " wins by checkmate.";
  else if (c.in_stalemate()) s = "Draw by stalemate.";
  else if (c.game_over()) s = "Draw by " + (c.insufficient_material() ? "insufficient material" : c.in_threefold_repetition() ? "repetition" : "the fifty-move rule") + ".";
  else s = "Your move" + (c.in_check() ? ", in check." : "");
  if (held()) s = G.holdDone ? "Draw held: you lasted " + HOLD_MOVES + " moves." : s.replace("Draw by", "Draw held by");   // v10.8
  if (G.busy) s = "Thinking…";
  else if (G.held) { const o = oops(); if (o) s = "Black’s reply is shown with an arrow"; }   // v6.11, v6.13
  // v6.19: Watch playing the line from here
  if (G.peek) { paintHold(); $("#status").textContent = G.peek.done ? "End of the line. Back to your position…" : "Watching the line from here… tap the board to stop"; paintHelp(); updateTip(); return; }
  if (G.pre) s += " Premove set.";
  // v6.12: "Try 4: Your move" – the try this game is (tries already made + 1), from the 2nd try (when the
  // Restart badge used to show); worked out before the first move, then kept for the game
  if (!c.history().length && !G.endShown) { G.tryNo = readAttempts() + 1; G.wonToday = readWins(); }
  // v6.14: on every game: "First try today: Your move", "Try 4: Your move" or "Try 4 (won 1): Your move"
  const pre = !G.tryNo ? "" : G.tryNo === 1 ? "First try today: " : "Try " + G.tryNo + (G.wonToday ? " (won " + G.wonToday + ")" : "") + ": ";
  const st = $("#status");
  paintHold();
  // v10.8: a draw to hold: "Hold the draw" (its message is under it), then "Hold the draw · 9 to go", Black's turns too
  if (holding() && !G.held) {
    st.textContent = G.tryNo > 1 ? pre : "";
    const b = document.createElement("b"); b.className = "ym"; b.textContent = "Hold the draw";
    st.append(b, (c.history().length ? " · " + holdLeft() + " to go" : "") + (!G.busy && c.in_check() ? " · in check" : "") + (G.pre ? " · premove set" : ""));
    paintHelp(); return;
  }
  // v6.21: "Your move" bold in the main text colour
  if (/^Your move/.test(s)) { st.textContent = pre; const b = document.createElement("b"); b.className = "ym"; b.textContent = "Your move"; st.append(b, s.slice(9)); }
  else st.textContent = pre + s;
  paintHelp();   // v6.20: the row under the board (v6.14–v6.19: pills on this line)
}
// v6.20: Hint and Watch in the row under the board (on the status line in v6.14–v6.19). Greyed out, never
// hidden, when they can't be used: none left, not your turn, Black thinking, a box showing, Watch playing
export function paintHelp(){
  const row = $("#helprow"); if (!row) return;
  row.hidden = !!G.endShown;
  const un = $("#under"); if (un) un.classList.toggle("fix", !G.endShown);   // v7.0: one height while playing
  const h = $("#hint"), w = $("#watchp");
  const on = hintOn(), hOk = on || (hintFree() && G.hints > 0), wOk = peekFree();
  h.disabled = !hOk; h.classList.toggle("on", on);
  h.querySelector("span").textContent = "Hint " + G.hints;
  h.setAttribute("aria-label", on ? "Hint shown: your best move is the green arrow (" + G.hints + " left)" : "Hint: show your best move as an arrow, 5 off the +score (" + G.hints + " left)");
  w.disabled = !wOk;
  w.querySelector("span").textContent = "Watch " + G.peeks;
  w.setAttribute("aria-label", "Watch: play the best line on from here, then come back, " + PEEK_COST + " off the +score (" + G.peeks + " left)");
}
// v6.14: a hint can be asked for on your turn, with nothing else on show
export function hintFree(){
  const c = G.chess;
  return !!c && !over() && c.turn() === G.human && !G.busy && !G.held && !G.peek && !G.confirming && !G.timeUp && !G.endShown;
}
// A hint is showing for the position on the board (until you move or take back)
export function hintOn(){ return G.hintAt !== null && G.hintAt === G.fens.length && hintFree(); }
// Tapped: 5 off the +score, the best move as a green arrow (now, or once the analysis is in)
export function useHint(){
  if (hintOn() || !hintFree() || !(G.hints > 0)) return;
  G.hints--; G.hintsUsed = (G.hintsUsed || 0) + 1; G.hintAt = G.fens.length;
  render();
}
// Redraw just the arrow when the analysis arrives (js/analysis.js)
export function refreshArrow(){
  const bd = $("#board"); if (!bd || G.peek) return;
  const old = bd.querySelector(".held-ar"), html = slipArrow();
  if (old) old.remove();
  if (html) bd.insertAdjacentHTML("beforeend", html);
}

// "Moves" stat: number of moves White has made (0 before the first move). From v4.21, on the result
// screen after a win with a known par, the move score instead ("94%"), with "17 · par 14" under it
// (js/par.js). From v5.10 only while the result screen is open (js/startup.js calls this when it opens
// and closes): the game screen keeps the move count, so its stats box doesn't grow and move the board
export function moveList(){
  updateTip();   // the Tip button only before the first move (v5.5)
  showTitle();   // the position's title, top-left (v5.12)
  const res = $("#end").classList.contains("show");
  const n = G.chess.history({verbose:true}).filter(x => x.color === "w").length, sc = res ? moveScore() : null;
  $("#wcn").textContent = sc === null ? n : sc + "%";
  const p = $("#wcp");
  // v5.2: a new fewest moves today marks the line in the accent: "4 · par 2!!", or "New fewest!!" with no par
  const nf = res && newFewest();
  if (p) {
    p.hidden = sc === null && !nf;
    p.textContent = sc !== null ? n + " · par " + G.par + (nf ? "!!" : "") : nf ? "New fewest!!" : "";
    p.classList.toggle("new", nf);
  }
  const w = $("#wcn").closest(".wc");
  if (w) w.setAttribute("aria-label", sc === null ? "Moves by White" : "Move score " + sc + " percent: " + n + " moves, par " + G.par);
}

/* Accuracy stat (White's moves only). Turns each move's score loss into a
   0–100% accuracy and averages them in the style of Lichess accuracy. */
export function whiteAccuracy(){
  const L = G.chess.history().length, evs = (G.evs || []).slice(0, L + 1);
  if (L < 1 || evs.length < L + 1) return null;
  for (let i = 0; i <= L; i++) if (evs[i] === undefined) return null;   // still analysing

  const winPct = cp => 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);   // centipawns → win chance %
  const wp = evs.map(winPct);
  const n = wp.length, size = Math.max(2, Math.min(8, Math.floor(n / 10)));
  const std = a => { const m = a.reduce((x, y) => x + y, 0) / a.length; return Math.sqrt(a.reduce((x, y) => x + (y - m) * (y - m), 0) / a.length); };

  // Sliding windows: sharper phases of the game count for more
  const wins = [];
  for (let i = 0; i + size <= n; i++) wins.push(wp.slice(i, i + size));
  const pad = Math.max(0, Math.min(n, size) - 2);
  const windows = [];
  for (let i = 0; i < pad; i++) windows.push(wins[0]);
  wins.forEach(w => windows.push(w));

  // Accuracy of each White move, with its weight
  const accs = [], wts = [];
  for (let i = 0; i < L; i++) {
    const mover = i % 2 === 0 ? G.st : (G.st === "w" ? "b" : "w");
    if (mover !== "w") continue;
    const sc = (G.scored || []).find(x => x.ply === i + 1);
    if (!sc) continue;
    const diff = winPct(sc.best) - winPct(sc.played);
    const a = Math.min(100, Math.max(0, 103.1668100711649 * Math.exp(-0.04354415386753951 * diff) - 3.166924740191411 + 1));
    accs.push(a);
    wts.push(Math.min(12, Math.max(0.5, std(windows[i] || wp))));
  }
  if (!accs.length) return null;

  // Final figure: average of the weighted mean and the harmonic mean
  const sw = wts.reduce((x, y) => x + y, 0);
  const wm = accs.reduce((s, a, i) => s + a * wts[i], 0) / sw;
  const hm = accs.length / accs.reduce((s, a) => s + 1 / Math.max(a, 0.01), 0);
  return (wm + hm) / 2;
}

export function updateAcc(){
  const a = whiteAccuracy();
  // 100% before White's first move (nothing lost yet); "–" only while a move is still being analysed
  const none = !G.chess.history({verbose:true}).some(x => x.color === "w");
  $("#acc").innerHTML = "<span class=\"lb\">Accuracy</span><span class=\"vv\">" + (a === null ? (none ? "100%" : "–") : a.toFixed(0) + "%") + "</span><span id=\"acc-r\" hidden></span>";
  G.lastAcc = a === null && none ? 100 : a;
  showRecords(G.lastAcc);   // "Best 92%" / "New best!!" on the result screen (v5.1)
  updatePlus(a);
}

/* +score: overall score for the game, a number from 0 to 100 (shown without a % sign).
   Starts from Accuracy, then:
     result           0 win · −20 draw · −40 loss (a loss on time is a loss)
     takebacks        −5 each
     moves over par   −1 for each of your moves over par, in a win with a known par (v5.3)
     time             −10 if the game took more than 5 minutes (from v8.9 with the clock on too, in
                      the games that go on past 0:00: all but Today's endgame)
     earlier tries    −1 for each earlier try at today's position (none on the 1st try)
   Never below 0 or above 100. The result only counts once the game is over.
   The day's score is the best +score of any try at today's position (see saveDayBest). */
export const PLUS_RESULT = {win: 0, draw: -20, loss: -40};
// Result of a finished game from your side ("win", "draw" or "loss"), or null while it's still going
export function gameResult(){
  const c = G.chess;
  if (G.timeUp) return "loss";
  if (!c.game_over()) return null;
  if (c.in_checkmate()) return c.turn() === G.human ? "loss" : "win";
  return "draw";
}
export function plusRating(a){
  if (a === null || a === undefined) return null;
  if (G.hold) { if (gameResult() === "loss") return 0; a = 100; }   // v10.8: a draw to hold: from 100, whatever the accuracy; a loss is 0
  const takebacksUsed = 3 - G.undos;
  const sec = G.t0 === null ? 0 : ((G.tEnd === null ? Date.now() : G.tEnd) - G.t0) / 1000;
  const earlierTries = Math.max(0, (G.attempt || 1) - 1);
  const res = gameResult();
  // v5.3: 1 off for each move over par, in a win with a known par (js/par.js)
  const overPar = res === "win" && G.par && !G.hold ? Math.max(0, G.chess.history({verbose: true}).filter(m => m.color === "w").length - G.par) : 0;
  const p = a + (res && !G.hold ? PLUS_RESULT[res] : 0) - 5 * takebacksUsed - 5 * (G.hintsUsed || 0)   // v6.14: 5 off for each hint
          - PEEK_COST * (G.peeksUsed || 0)   // v6.19: 10 off for each Watch
          - (sec > 300 ? 10 : 0)   // v8.9: with the 5 minute clock too (Today's endgame ends at 5:00)
          - earlierTries - overPar
          - (tipOpenedToday() ? 5 : 0)   // v6.2: the tip was opened at this position today;
  return Math.min(100, Math.max(0, p));
}
export function updatePlus(a){
  const p = plusRating(a === undefined ? whiteAccuracy() : a);
  $("#plusn").textContent = p === null ? "–" : p.toFixed(0);
  // "!!" for 90 or more, "!" for 80 or more (from v3.15): as ‼️ and ❗ in the share text
  const r = p === null ? null : Math.round(p), mark = r === null ? "" : r >= 90 ? "!!" : r >= 80 ? "!" : "";
  $("#plusf").textContent = mark; $("#plusf").hidden = !mark;
  $(".plus").setAttribute("aria-label", "Plus score " + $("#plusn").textContent + (mark === "!!" ? ", brilliant" : mark ? ", excellent" : ""));
  if (p !== null && G.endShown) saveDayBest(p);
  showDayBest();
}

/* Day's score: the best +score of any try at this position today, kept in this browser
   ("pe-day-best", per position from v3.14: today's position and any other).
   Shown on the result screen under +score from the 2nd try. */
export function saveDayBest(p){
  const best = readDayBest();
  if (best === null || Math.round(p) > best) writeDayBest(Math.round(p));
}
export function showDayBest(){
  const el = $("#dbest");
  if (!el) return;
  const best = readDayBest();
  const show = G.endShown && best !== null && (G.attempt || 1) > 1;
  el.hidden = !show;
  if (show) el.textContent = "Today’s best " + best;
}

// Rating tally pills. Only redrawn when a count changes, so the "pop" plays once.
export function updateTally(){
  const n = {};
  (G.rated || []).forEach(r => n[r.cls] = (n[r.cls] || 0) + 1);
  const L = [["best","Best"],["exc","Excellent"],["good","Good"],["inacc","Inaccuracy"],["mist","Mistake"],["blun","Blunder"]];
  const key = L.map(([k]) => n[k] || 0).join(",");
  if (G.tkey === key) return;
  const prev = G.tcount || {};
  $("#tally").innerHTML = L.map(([k, t]) => `<span class="rt ${k}${n[k] ? "" : " zero"}${(n[k] || 0) > (prev[k] || 0) ? " pop" : ""}">${t} ${n[k] || 0}</span>`).join("");
  G.tkey = key; G.tcount = n;
  // Colour bar for the folded result screen (v4.4): one segment per rating, sized by its count
  $("#more-bar").innerHTML = L.filter(([k]) => n[k]).map(([k]) => `<i class="${k}" style="flex:${n[k]}"></i>`).join("");
}

/* Evaluation stat: the engine's score for the current position from White's point of view,
   shown as +1.2 / −0.5 / +M3 (mate in 3) / 1–0 / ½, or "…" while it is still being worked out. */
export function updateEval(){
  const c = G.chess, a = shownEval(anAt(G.fens.length - 1)); let txt = "…";   // long tablebase mates: Stockfish's figure (v4.22)
  if (c.in_checkmate()) txt = c.turn() === "b" ? "1–0" : "0–1";
  else if (G.timeUp) txt = "0–1";   // Lost on time (you play White)
  else if (c.game_over()) txt = "½";
  else if (a) {
    const s = c.turn() === "w" ? a.s : -a.s;
    if (Math.abs(s) > 90000) {
      // Forced mate: show the number of moves, e.g. +M3 (White mates in 3) or −M2 (Black mates in 2).
      // Stockfish gives the count from the side to move; the built-in engine doesn't, so it shows "Mate".
      const m = typeof a.mate === "number" && a.mate !== 0 ? Math.abs(a.mate) : null;
      txt = m === null ? "Mate" : (s > 0 ? "+" : "−") + "M" + m;
    }
    else {
      const p = Math.abs(s) / 100;
      txt = (s >= 0 ? "+" : "−") + (p < 10 ? p.toFixed(1) : Math.round(p));
    }
  }

  $("#evn").textContent = txt;
}

// The Restart button and its tries badge (v3.14–v6.11) are gone from v6.12: the try is on the status
// line ("Try 4: Your move", updateStatus()), and Home starts a position again. Kept so callers still work
export function updateUndo(){}
