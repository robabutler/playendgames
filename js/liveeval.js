/* playendgames+ – js/liveeval.js (from v9.0)
   The live evaluation while a position is being set up: on Set up a position (js/controls.js, in the line
   under the board) and on the admin page (js/adminpage.js, the Evaluation tile).
   liveEval(show) gives {ask(fen), stop()}. ask() after every change; show(x) is called with
     null                       nothing to evaluate (the board can't be played)
     {text, by, ok, num, done}  text: "…" while it's being worked out, "+2.4", "M14", "Draw", "White wins" or
                                "Black wins" (White's view); by: "Stockfish" or "Tablebase"; ok: White is still
                                winning (over +1.5, as the result screen's line); num: the figure in
                                centipawns, null for a forced mate; done: nothing better is on its way
   - 8 or more pieces: Stockfish, up to 0.7 seconds. 7 or fewer: the tablebase's answer (moves to mate where it
     has them: 5 pieces or fewer), asked after a short pause so not on every tap; Stockfish's figure until it
     answers, or if it doesn't.
   - One search at a time: a change while one runs waits for it, and only the last set-up is ever shown.
   Stockfish and the tablebase are loaded on the first ask (admin.html doesn't load them otherwise). */

const PAUSE = 120, PAUSE_TB = 350, WIN = 150;

export function liveEval(show){
  let n = 0, timer = null, running = null, last = null;
  const plain = (s, mate, by, done) => {   // Stockfish's answer, White to move
    const m = Math.abs(s) > 90000, p = Math.abs(s) / 100;
    return {text: m ? (s > 0 ? (mate ? "M" + Math.abs(mate) : "White wins") : "Black wins") : (s < 0 ? "−" : "+") + (p < 10 ? p.toFixed(1) : Math.round(p)),
            by, ok: s > WIN, num: m ? null : s, done};
  };
  async function work(fen, k){
    const {Engine} = await import("./engine.js"), tb = await import("./tablebase.js");
    if (k !== n) return;
    const small = tb.tbSize(fen);
    let j = null, sf = null;
    const paint = done => {
      if (k !== n) return;
      const r = tb.tbResult(j);
      if (r) {
        const m = tb.tbMate(j), a = sf ? tb.withTablebase(sf, j) : null;
        show({text: r === "draw" ? "Draw" : r === "loss" ? "Black wins" : m ? "M" + m : "White wins", by: "Tablebase", ok: r === "win",
              num: r === "draw" ? 0 : m || !a || a.mate || Math.abs(a.s) > 90000 ? null : a.s, done});
      } else if (sf) show(plain(sf.s, sf.mate, "Stockfish", done));
    };
    const ask = small ? tb.tbProbe(fen).then(x => { j = x; if (tb.tbResult(j)) paint(!!sf); }).catch(() => {}) : null;
    try { sf = await Engine.analyse(fen); } catch (e) {}
    paint(!small);
    if (small) { await ask; paint(true); }
  }
  function start(){
    timer = null;
    if (running || !last) return;   // the one running starts this one when it ends
    const fen = last, k = n;
    running = work(fen, k).catch(() => { if (k === n) show({text: "–", by: "", ok: true, num: null, done: true}); })
      .finally(() => { running = null; if (last && k !== n && !timer) start(); });
  }
  return {
    ask(fen){
      if (fen === last) return;
      n++; last = fen; clearTimeout(timer); timer = null;
      if (!fen) { show(null); return; }
      show({text: "…", by: "", ok: true, num: null, done: false});
      timer = setTimeout(start, fen.split(" ")[0].replace(/[^a-zA-Z]/g, "").length <= 7 ? PAUSE_TB : PAUSE);
    },
    stop(){ n++; last = null; clearTimeout(timer); timer = null; }
  };
}
