/* playendgames+ – js/engine.js
   Stockfish and the built-in engine.
   One of the app's script files (modules): what it uses from the others is listed below. */

import { $ } from "./dom.js";

/* =====================================================================
   6. ENGINE
   Stockfish 18 (lite, single-threaded WebAssembly build) runs in two Web
   Workers, talking UCI:
     • "play"    – the opponent: limited to the chosen Elo (UCI_Elo) on Beginner,
                   Intermediate and Master, full strength on Grandmaster;
                   thinks for SF_PLAY_MS per move
     • "analyse" – full strength, for the evaluation and move ratings
   The files stockfish-18-lite-single.js / .wasm sit next to this page.
   If Stockfish can't start (for example when this file is opened on its
   own, not from the website), the small built-in engine is used instead.
   ===================================================================== */
export const SF_PLAY_MS = 1000;                      // opponent's thinking time per move (1 second)
export const SF_ANALYSE = "go depth 18 movetime 700";  // analysis per position (whichever limit comes first)

// One Stockfish worker with a simple queue: one search at a time
export function sfWorker(options){
  const w = new Worker(SF_FILE);
  let wait = null, lines = [], broken = false;
  w.onmessage = e => {
    const line = String(e.data);
    if (wait && wait.until.test(line)) { const f = wait.done; wait = null; f(line, lines); lines = []; }
    else if (wait) lines.push(line);
  };
  w.onerror = () => { broken = true; if (wait) { const f = wait.fail; wait = null; f(); } };   // file missing or wasm failed
  const send = s => w.postMessage(s);
  const expect = (re, ms) => new Promise((ok, fail) => {
    if (broken) { fail(new Error("Stockfish failed to load")); return; }
    const t = setTimeout(() => { wait = null; fail(new Error("Stockfish timed out")); }, ms);
    wait = {until: re,
            done: (l, ls) => { clearTimeout(t); ok({line: l, lines: ls}); },
            fail: () => { clearTimeout(t); fail(new Error("Stockfish failed to load")); }};
  });
  let chain = Promise.resolve()
    .then(() => { const p = expect(/^uciok/, 15000); send("uci"); return p; })
    .then(() => { options.forEach(send); const p = expect(/^readyok/, 15000); send("isready"); return p; });
  const ready = chain;
  // Run one search: send the commands, collect output until "bestmove"
  const run = cmds => {
    const job = chain.then(() => { const p = expect(/^bestmove/, 20000); cmds.forEach(send); return p; });
    chain = job.catch(() => {});
    return job;
  };
  return {ready, run, terminate: () => w.terminate()};
}

// Read the last score and the best move from a search's output (score from the side to move)
export function parseSearch(res){
  let s = 0, mate = null;
  for (const l of res.lines) {
    const m = l.match(/ score (cp|mate) (-?\d+)/);
    if (m && !/ multipv [2-9]/.test(l)) { if (m[1] === "cp") { s = +m[2]; mate = null; } else { mate = +m[2]; s = mate > 0 ? 100000 - mate : -100000 - mate; } }
  }
  const b = res.line.split(" ")[1];
  return {s, mate, best: b && b !== "(none)" ? b : null};
}

// A search limited to certain moves (v8.9.1): "searchmoves" has to come last in the command
const among = only => only && only.length ? " searchmoves " + only.join(" ") : "";

export const Engine = {kind: "starting", name: "Stockfish 18 (lite)"};
(function startEngine(){
  try {
    if (typeof Worker === "undefined" || location.protocol === "file:") throw new Error("no workers here");
    const play = sfWorker(["setoption name UCI_LimitStrength value true", "setoption name UCI_Elo value 2000"]);
    const an = sfWorker(["setoption name UCI_LimitStrength value false"]);
    Engine.ready = Promise.all([play.ready, an.ready]).then(() => { Engine.kind = "stockfish"; showEngine(); });
    // Beginner / Intermediate / Master: limited to the chosen Elo (Stockfish allows 1320–3190).
    // Grandmaster: no limit. Stockfish can't go below 1320, so Beginner (1200) plays at
    // 1320 with a tenth of the thinking time (100 ms), which makes it a little weaker again.
    // only (v8.9.1): the moves it may choose from (UCI), or none for any move
    Engine.play = (fen, elo, only) => Engine.ready.then(() => play.run((elo === Infinity
        ? ["setoption name UCI_LimitStrength value false"]
        : ["setoption name UCI_LimitStrength value true", "setoption name UCI_Elo value " + Math.max(1320, Math.min(3190, elo))])
      .concat(["position fen " + fen, "go movetime " + (elo < 1320 ? 100 : SF_PLAY_MS) + among(only)])))
      .then(r => parseSearch(r).best, () => builtinPlay(fen, elo, only));
    Engine.analyse = (fen, only) => Engine.ready.then(() => an.run(["position fen " + fen, SF_ANALYSE + among(only)]))
      .then(parseSearch, () => builtinAnalyse(fen, only));
    Engine.ready.catch(() => { play.terminate(); an.terminate(); useBuiltin(); });
  } catch (e) { useBuiltin(); }
})();

// Fall back to the built-in engine
export function useBuiltin(){
  Engine.kind = "builtin"; Engine.name = "built-in engine";
  Engine.ready = Promise.resolve();
  Engine.play = (fen, elo, only) => Promise.resolve(builtinPlay(fen, elo, only));
  Engine.analyse = (fen, only) => new Promise(r => setTimeout(() => r(builtinAnalyse(fen, only)), 0));
  showEngine();
}
export function showEngine(){ const e = $("#ab-eng"); if (e) e.textContent = Engine.kind === "builtin" ? "built-in (Stockfish not loaded)" : Engine.name; }

/* --- Built-in engine (fallback only) -------------------------------------
   A small minimax search with alpha-beta pruning. */
export const V = {p:100, n:320, b:330, r:500, q:900, k:0};   // piece values in centipawns

// Static score from White's side: material, a bonus for central pieces, and for advanced pawns
export function evalPos(c){
  let s = 0; const b = c.board();
  for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
    const p = b[r][f]; if (!p) continue;
    const d = Math.max(Math.abs(f - 3.5), Math.abs(r - 3.5));   // distance from the centre
    let v = V[p.type] + (3.5 - d) * (p.type === "n" || p.type === "b" ? 8 : p.type === "p" ? 4 : p.type === "k" ? 0 : 2);
    if (p.type === "p") v += (p.color === "w" ? 6 - r : r - 1) * 6;
    s += p.color === "w" ? v : -v;
  }
  return s;
}

// Negamax search to depth d (score from the side to move). Captures are tried first.
export function search(c, d, a, b){
  if (d === 0) return (c.turn() === "w" ? 1 : -1) * evalPos(c);
  const ms = c.moves({verbose:true});
  if (!ms.length) return c.in_check() ? -99999 - d : 0;   // mate or stalemate
  ms.sort((x, y) => (y.captured ? 1 : 0) - (x.captured ? 1 : 0));
  let best = -Infinity;
  for (const m of ms) {
    c.move({from:m.from, to:m.to, promotion:m.promotion});
    const s = -search(c, d - 1, -b, -a);
    c.undo();
    if (s > best) best = s;
    if (best > a) a = best;
    if (a >= b) break;
  }
  return best;
}

// Best move and score (side to move) at a given depth, with optional random noise
export function builtinSearch(fen, depth, noise, only){
  const c = new Chess(fen); let best = null, bs = -Infinity, raw = 0;
  for (const m of c.moves({verbose:true})) {
    if (only && only.length && !only.includes(m.from + m.to + (m.promotion || ""))) continue;   // v8.9.1
    c.move({from:m.from, to:m.to, promotion:m.promotion});
    const s = -search(c, depth - 1, -Infinity, Infinity);
    c.undo();
    const n = s + Math.random() * noise;
    if (n > bs) { bs = n; best = m; raw = s; }
  }
  return {s: raw, best: best ? best.from + best.to + (best.promotion || "") : null};
}
export function builtinAnalyse(fen, only){ return builtinSearch(fen, 3, 0, only); }
// Elo → depth and noise: under 1800 depth 1 (lots of noise), under 2300 depth 2, else depth 3
export function builtinPlay(fen, elo, only){ const d = elo < 1800 ? 1 : elo < 2300 ? 2 : 3; return builtinSearch(fen, d, [0, 160, 30, 0][d], only).best; }
