/* playendgames+ – js/tbask.js (from v11.4; until then part of js/tablebase.js)
   Asking the Lichess tablebase, and reading its answer. Imports nothing, and never starts Stockfish, so the boards in a
   guide (js/guideplay.js) use it as well as the game (js/tablebase.js, which passes on these names). */

export const TB_URL = "https://tablebase.lichess.ovh/standard?fen=";
export const TB_MAX_PIECES = 7;   // kings included
export const TB_WAIT_MS = 2500;   // the longest wait for an answer before Stockfish is used instead

const TB_CACHE = {};
export const tbKey = fen => fen.split(" ").slice(0, 4).join(" ");
export const tbPieces = fen => fen.split(" ")[0].replace(/[^a-zA-Z]/g, "").length;
export const tbSize = fen => tbPieces(fen) <= TB_MAX_PIECES;

let queue = Promise.resolve();   // one request at a time
function ask(fen){
  const run = () => new Promise(resolve => {
    const ctl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const t = setTimeout(() => { if (ctl) ctl.abort(); resolve(null); }, TB_WAIT_MS);
    fetch(TB_URL + encodeURIComponent(fen.replace(/_/g, " ")), ctl ? {signal: ctl.signal} : {})
      .then(r => r.ok ? r.json() : null)
      .then(j => { clearTimeout(t); resolve(j && j.category ? j : null); })
      .catch(() => { clearTimeout(t); resolve(null); });
  });
  const p = queue.then(run, run);
  queue = p.catch(() => {});
  return p;
}

// The tablebase's answer for a position (a Promise of the Lichess reply, or null), asked once
export function tbProbe(fen){
  if (typeof fetch === "undefined" || !tbSize(fen)) return Promise.resolve(null);
  const k = tbKey(fen);
  if (!(k in TB_CACHE)) TB_CACHE[k] = ask(fen).then(j => { if (j) j.men = tbPieces(fen); else delete TB_CACHE[k]; return j; });   // a failed ask is tried again next time
  return TB_CACHE[k];
}

// The result for the side to move: "win", "draw" or "loss" ("maybe" wins and losses count as
// such; cursed wins and blessed losses are draws by the fifty-move rule), or null if unknown
export function tbResult(j){
  if (!j) return null;
  const c = j.category;
  if (c === "win" || c === "maybe-win") return "win";
  if (c === "loss" || c === "maybe-loss") return "loss";
  if (c === "draw" || c === "cursed-win" || c === "blessed-loss") return "draw";
  return null;
}
// Moves to mate from the side to move's view (positive: mates; negative: is mated), or null
export function tbMate(j){
  if (!j || typeof j.dtm !== "number" || !j.dtm) return null;
  const n = Math.ceil(Math.abs(j.dtm) / 2);
  return j.dtm > 0 ? n : -n;
}
// The best move (UCI, e.g. "h7h8q"), or null. Lichess lists the moves best first.
export const tbBest = j => j && j.moves && j.moves.length ? j.moves[0].uci : null;

/* v8.9.1: the moves to choose from when the tablebase's first move isn't good enough by itself, or null
   to play its first move. With 6 or 7 pieces it has no distance to mate, only the result and how soon a
   pawn moves or a piece is taken, so in a lost or drawn position its first move can simply give a piece
   away (Rob, 23 December 2026: ...Re1, one of 16 moves that tied). These are all the moves that keep the
   best result: never a draw thrown away. Winning, or with 5 pieces or fewer (where it knows the distance to mate), its first move is right:
   the win always makes progress. v10.8: but not in a drawn position: there it has no distance to mate either, so
   Stockfish picks there too, whatever the number of pieces. A move's category is the other side's result after it. */
export function tbKeep(j){
  const r = tbResult(j);
  if (!r || r === "win" || (j.category !== "draw" && (tbMate(j) || !(j.men > 5))) || !j.moves || j.moves.length < 2) return null;
  const top = tbResult(j.moves[0]);
  if (!top) return null;
  const keep = j.moves.filter(m => tbResult(m) === top).map(m => m.uci);
  return keep.length > 1 ? keep : null;
}
