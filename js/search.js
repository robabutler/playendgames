/* playendgames+ – js/search.js (from v11.4; until then part of js/engine.js)
   The built-in engine's small minimax search with alpha-beta pruning. Imports nothing (chess.js is a script of the page).
   Used by js/engine.js when Stockfish can't start, and by js/guideplay.js to choose between moves the tablebase calls equal. */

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
