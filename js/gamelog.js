/* playendgames+ – js/gamelog.js
   The game record (from v4.16): every move in the order it was played, taken-back moves
   included, turned into a PGN that is saved with the try (js/cloud.js → record_try's p_game,
   kept in results.games) and read by the key moments on the result screen (js/keymoments.js).
   One of the app's script files (modules): what it uses from the others is listed below.

   G.log, one entry per ply, oldest first (reset by loadFen):
     san, from, to, color ("w"/"b"), piece, captured, promotion
     before, after – FEN before and after the move (the analysis, G.an, is found by these)
     ms            – your clock time used when the move was made (milliseconds)
     taken         – 0, or the takeback (1, 2, 3) that took this move back
   Moves the Watch pill plays (js/peek.js) are not logged.

   The PGN:
     headers  – Event, Site, Date, White, Black, Result, Termination, SetUp, FEN, TimeControl,
                and our own: PositionId, Difficulty (today's position), Strength, Try,
                PlusRating, Accuracy, Takebacks, Moves, TimeUsed, BestMoveShown
     moves    – the game as it finished; each taken-back try is a side line in brackets, after
                the move that replaced it, marked {Taken back}
     comments – after each move: [%eval] (White's view, e.g. 2.35 or #3), and for your moves
                [%clk] (time left; past 5 minutes from v8.9, and with No clock until v8.9.1, [%used] time used instead) and [%rate] (the
                move rating: best, exc, good, inacc, mist, blun); ?! ? ?? after an
                inaccuracy, mistake or blunder. Chess apps ignore [%rate] and [%used]. */

import { isTodays, strength as opponentStrength, tipOpenedToday } from "./train-core.js";
import { $ } from "./dom.js";
import { G } from "./state.js";
import { TODAY } from "./positions.js";
import { fenKey, rateMove, anOf } from "./analysis.js";
import { levelName } from "./level.js";

const clockMs = () => G.t0 === null ? 0 : (G.tEnd === null ? Date.now() : G.tEnd) - G.t0;

// Called after every move is made on the board (js/moves.js)
export function logMove(mv, before, after){
  if (!mv || !G.log) return;
  G.log.push({san: mv.san, from: mv.from, to: mv.to, color: mv.color, piece: mv.piece,
              captured: mv.captured || null, promotion: mv.promotion || null,
              before, after, ms: clockMs(), taken: 0});
}
// Called when a takeback removes n plies (1 or 2) from the board (js/moves.js)
export function logUndo(n){
  if (!G.log) return;
  G.tbN = (G.tbN || 0) + 1;
  for (let i = G.log.length - 1; i >= 0 && n > 0; i--) if (!G.log[i].taken) { G.log[i].taken = G.tbN; n--; }
}

/* How the game ended, from White's side: {result: "1-0" | "0-1" | "1/2-1/2" | "*", termination}
   resigned: the game was left part-way (Home …), which counts as a loss; "draw" from v5.3
   when it was left while the evaluation was level or better for White */
export function gameEnd(resigned){
  const c = G.chess;
  if (resigned === "draw") return {result: "1/2-1/2", termination: "Restarted"};   // left while level or ahead (v5.3)
  if (resigned) return {result: "0-1", termination: "Resigned"};
  if (G.timeUp) return {result: "0-1", termination: "Time"};
  if (c.in_checkmate()) return {result: c.turn() === "w" ? "0-1" : "1-0", termination: "Checkmate"};
  if (G.holdDone && !c.rulesOver()) return {result: "1/2-1/2", termination: "Draw held"};   // v10.8: js/hold.js
  if (c.in_stalemate()) return {result: "1/2-1/2", termination: "Stalemate"};
  if (c.insufficient_material()) return {result: "1/2-1/2", termination: "Insufficient material"};
  if (c.in_threefold_repetition()) return {result: "1/2-1/2", termination: "Threefold repetition"};
  if (c.game_over()) return {result: "1/2-1/2", termination: "Fifty-move rule"};
  return {result: "*", termination: "Unfinished"};
}

// White's view of a position's evaluation, as PGN writes it ("2.35", "-0.40", "#3", "#-2"), or ""
export function evalText(fen){
  const a = anOf(fen);
  if (!a) return "";
  const c = new Chess(fen);
  if (c.game_over()) return "";   // mate or a draw on the board: the result says it
  const sign = fen.split(" ")[1] === "w" ? 1 : -1;
  if (typeof a.mate === "number" && a.mate !== 0) return "#" + sign * a.mate;
  if (Math.abs(a.s) > 90000) return "";   // a mate whose length isn't known (the small built-in engine)
  return (sign * a.s / 100).toFixed(2);
}

const NAG = {inacc: "?!", mist: "?", blun: "??"};
const hms = ms => {
  const s = Math.max(0, Math.round(ms / 1000));
  return Math.floor(s / 3600) + ":" + String(Math.floor(s % 3600 / 60)).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0");
};
const q = t => String(t == null ? "" : t).replace(/\\/g, "\\\\").replace(/"/g, '\\"');
const moveNo = e => parseInt(e.before.split(" ")[5], 10) || 1;

// One move as PGN: "3. Kg5?! {[%eval #4] [%clk 0:04:29] [%rate inacc] Taken back}"
function moveText(e, takenBack){
  const r = rateMove(e.before, e.after);
  const mine = e.color === G.human;
  let t = moveNo(e) + (e.color === "w" ? ". " : "... ") + e.san + (mine && r && NAG[r.cls] ? NAG[r.cls] : "");
  const cm = [];
  const ev = evalText(e.after);
  if (ev) cm.push("[%eval " + ev + "]");
  if (mine) {
    cm.push(G.limit && e.ms <= G.limit * 1000 ? "[%clk " + hms(G.limit * 1000 - e.ms) + "]" : "[%used " + hms(e.ms) + "]");
    if (r) cm.push("[%rate " + r.cls + "]");
  }
  if (takenBack) cm.push("Taken back");
  return t + (cm.length ? " {" + cm.join(" ") + "}" : "");
}

/* The whole game as PGN. extra: figures worked out at the end of the game
   {plus, accuracy} (numbers or null). resigned: left part-way. */
export function gamePgn(resigned, extra){
  const log = G.log || [], end = gameEnd(resigned), x = extra || {};
  const main = log.filter(e => !e.taken);
  // Taken-back tries: the moves of each takeback, in the order they were played
  const groups = [];
  for (const e of log) if (e.taken) (groups[e.taken] = groups[e.taken] || []).push(e);
  // Each try goes after the main-line move made from the same position (the move that replaced it)
  const after = new Map(), loose = [];
  for (const g of groups) {
    if (!g) continue;
    const i = main.findIndex(m => fenKey(m.before) === fenKey(g[0].before));
    if (i < 0) { loose.push(g); continue; }
    if (!after.has(i)) after.set(i, []);
    after.get(i).push(g);
  }
  const tokens = [];
  main.forEach((e, i) => {
    tokens.push(moveText(e, false));
    for (const g of after.get(i) || []) tokens.push("(" + g.map(m => moveText(m, true)).join(" ") + ")");
  });
  // A takeback with nothing played after it (the game was left there): kept as a comment
  for (const g of loose) tokens.push("{Taken back: " + g.map(m => moveText(m, false).replace(/ \{.*\}$/, "")).join(" ") + "}");
  tokens.push(end.result);

  const now = new Date();
  const id = G.idOf ? G.idOf(G.fen0) : null;
  const daily = isTodays() && TODAY.saved;
  let name = "";
  try { name = localStorage.getItem("pe-name") || ""; } catch (e) {}
  const sec = Math.round(clockMs() / 1000);
  const hd = [
    ["Event", "playendgames+" + (daily ? " daily" : "")],
    ["Site", "https://playendgames.com/" + (id ? "?p=" + id : "")],
    ["Date", now.getFullYear() + "." + String(now.getMonth() + 1).padStart(2, "0") + "." + String(now.getDate()).padStart(2, "0")],
    ["White", name || "Player"],
    ["Black", "Stockfish"],   // v9.0: always at full strength; "Stockfish (Master)" and so on before
    ["Result", end.result],
    ["Termination", end.termination],
    ["SetUp", "1"],
    ["FEN", G.fen0],
    ["TimeControl", G.limit ? String(G.limit) : "-"],
    ["PositionId", id || ""],
    ["Difficulty", daily && TODAY.difficulty ? levelName(TODAY.difficulty) || "" : ""],
    ["Strength", opponentStrength()],
    ["Try", String(G.attempt || 1)],
    ["PlusRating", x.plus == null ? "" : String(Math.round(x.plus))],
    ["Accuracy", x.accuracy == null ? "" : String(Math.round(x.accuracy))],
    ["Takebacks", String(Math.max(0, 3 - (G.undos == null ? 3 : G.undos)))],
    ["Hints", String(G.hintsUsed || 0)],   // v6.14
    ["Watches", String(G.peeksUsed || 0)],   // v6.19
    ["Moves", String(main.filter(e => e.color === G.human).length)],
    ["Par", G.par ? String(G.par) : ""],   // v4.21
    ["MoveScore", x.moveScore == null ? "" : String(x.moveScore)],
    ["TimeUsed", String(sec)],
    ["Goal", G.hold ? "Hold" : ""],   // v10.8: a draw to hold; record_try and My progress read it
    ["TipOpened", tipOpenedToday() ? "Yes" : ""]   // v6.2: the tip was opened at this position today
  ].filter(([, v]) => v !== "");   // a figure that isn't known (e.g. no position code) is left out
  return hd.map(([k, v]) => "[" + k + " \"" + q(v) + "\"]").join("\n") + "\n\n" + wrap(tokens.join(" "));
}

// PGN lines are kept under 80 characters
function wrap(s){
  const out = []; let line = "";
  for (const w of s.split(" ")) {
    if (line && line.length + 1 + w.length > 79) { out.push(line); line = w; }
    else line = line ? line + " " + w : w;
  }
  if (line) out.push(line);
  return out.join("\n");
}

// What record_try keeps (p_game): {pgn, result, termination}
export function gameRecord(resigned, extra){
  if (!G.chess || !G.fen0) return null;
  const end = gameEnd(resigned);
  return {pgn: gamePgn(resigned, extra), result: end.result, termination: end.termination};
}
