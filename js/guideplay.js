/* playendgames+ – js/guideplay.js (from v11.4)
   The boards in a guide's boxes 2 to 4 can be played: tap a white piece, then a dot, and Black replies. Nothing is saved, and
   nothing goes through the game's code. Used on a guide's page (js/guidepage.js) and in the admin page's Web page preview.
   - Black's moves, and whether White is winning, drawing or losing, are the Lichess tablebase's (js/tbask.js), so only boards
     of 7 pieces or fewer can be played (js/guide.js gives those data-fen). One question a turn. Where it calls several moves
     equal, the built-in search picks the most sensible (js/search.js). Stockfish is never loaded (Rob: words, not a number).
   - Your move's squares: green keeps the win (or the draw, when you're the one defending), red lets it go, grey-blue keeps a
     draw. Black's are pale yellow.
   - The end: mate, or the best there was, turns the board over for a moment. Defending a draw for 15 moves counts, as in Hold
     the draw (js/hold.js). */

import { PIMG, NAMES } from "./pieces.js";
import { tbProbe, tbResult, tbKeep, tbBest } from "./tbask.js";
import { V, builtinSearch } from "./search.js";

const FILES = "abcdefgh", HOLD = 15, BACK_MS = 3200;
const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const SAY = {win: "(winning)", draw: "(draw)", loss: "(losing)"}, OTHER = {win: "loss", draw: "draw", loss: "win"};
const el = (tag, cls, text) => { const e = document.createElement(tag); e.className = cls; if (text) e.textContent = text; return e; };

// chess.js, the page's own copy or fetched once (beside this file's folder, at the same version)
let rules = null;
const chess = () => rules || (rules = typeof Chess !== "undefined" ? Promise.resolve() : new Promise((ok, no) => {
  const s = document.createElement("script"), u = new URL("../chess.js", import.meta.url); u.search = new URL(import.meta.url).search;
  s.src = u.href; s.onload = ok; s.onerror = () => { rules = null; no(new Error("chess.js")); }; document.head.append(s);
}));

// The result for White with best play, and Black's move when it's Black's turn; null if Lichess can't say
async function ask(fen){
  const j = await tbProbe(fen), r = tbResult(j); if (!r) return null;
  if (fen.split(" ")[1] === "w") return {r};
  const keep = tbKeep(j);
  return {r: OTHER[r], move: keep ? builtinSearch(fen, 3, 0, keep).best || keep[0] : tbBest(j)};
}

export async function playBoards(root){
  const steps = [...root.querySelectorAll(".g-step[data-fen]")]; if (!steps.length) return;
  try { await chess(); } catch (e) { return; }   // the boards stay as pictures
  steps.forEach(s => { if (s.isConnected && !s.querySelector(".gp-bar")) one(s); });
}

function one(step){
  const start = step.dataset.fen, fig = step.querySelector(".tf-b"), svg = fig && fig.querySelector("svg"); if (!svg) return;
  const t0 = new Chess(); if (!t0.load(start) || t0.game_over()) return;
  // a king that could be taken: the side to move is the wrong one
  const turned = new Chess(); if (!turned.load(start.replace(/ ([wb]) /, (_, x) => x === "w" ? " b " : " w ")) || turned.in_check()) return;
  const first = svg.innerHTML, label = svg.getAttribute("aria-label") || "", whiteFirst = t0.turn() === "w";
  const sum = col => t0.board().flat().reduce((n, x) => n + (x && x.color === col ? V[x.type] : 0), 0), defending = sum("w") < sum("b");

  const bar = el("div", "gp-bar"), say = el("p", "gp-say"), go = el("button", "gp-go", "Play from here"), tb = el("button", "gp-tb", "Takeback"), re = el("button", "gp-re", "Reset"), at = el("p", "gp-at");
  [go, tb, re].forEach(b => { b.type = "button"; }); say.setAttribute("role", "status"); at.setAttribute("aria-live", "assertive");
  bar.append(say, go, tb, re); fig.after(bar, at);
  const back = el("div", "gp-well"); back.hidden = true; fig.append(back);
  svg.classList.add("gp-bd"); svg.setAttribute("role", "application"); svg.setAttribute("tabindex", "0");
  svg.setAttribute("aria-label", label + " Arrow keys move between squares, Enter picks a piece and a square.");

  let c, sel, last, mine, tag, on, busy, done, best, val, key = null, ver = 0;
  const line = (t, r) => { say.textContent = t; if (r) { const s = el("span", "", SAY[r]); say.append(" ", s); } };
  const whiteMoves = () => c.history().filter((_, i) => (i % 2 === 0) === whiteFirst).length;
  const over = () => c.in_checkmate() ? "Checkmate" : c.in_stalemate() ? "Stalemate" : c.insufficient_material() ? "Not enough pieces left to win" : c.in_threefold_repetition() ? "The same position three times" : c.in_draw() ? "50 moves without progress" : "";

  const clear = () => { back.hidden = true; svg.style.visibility = ""; };
  function well(head, text){   // over and back again
    back.replaceChildren(el("b", "", head), el("span", "", text));
    const v = ver, o = {duration: still() ? 1 : 260, easing: "ease-in-out"}, P = d => ({transform: `perspective(900px) rotateY(${d}deg)`});
    const vis = (e, yes) => { if (e === svg) svg.style.visibility = yes ? "" : "hidden"; else e.hidden = !yes; };
    const turn = (from, to, d) => {
      const show = () => { if (v !== ver) return; vis(from, false); vis(to, true); if (to.animate) to.animate([P(-d), P(0)], o); };
      if (from.animate) from.animate([P(0), P(d)], o).onfinish = show; else show();
    };
    let home = false; const again = () => { if (home || v !== ver) return; home = true; turn(back, svg, -90); };
    setTimeout(() => { if (v !== ver) return; turn(svg, back, 90); back.onclick = again; setTimeout(again, BACK_MS); }, still() ? 0 : 700);
  }
  function finish(end){
    done = true; const n = whiteMoves(), m = n + " move" + (n === 1 ? "" : "s");
    if (c.in_checkmate()) {
      if (c.turn() === "b") { line("Checkmate in " + m + "."); well("Well done!", "Checkmate in " + m); } else line("Checkmate. Black wins.");
    } else if (best === "draw" && defending) { line(end + ": a draw."); well("Well done!", "You held the draw"); }
    else if (best !== "win") { line(end + ": a draw."); well("It’s a draw", "That’s the best White can do here"); }
    else line(end + ": a draw. Take back a move, or try again.");
  }

  const box = (s, cls) => `<rect x="${FILES.indexOf(s[0])}" y="${8 - s[1]}" width="1" height="1" class="${cls}"/>`;
  function draw(mv){
    svg.querySelectorAll(":scope > :not(rect[data-sq]):not(.tf-co):not(defs)").forEach(e => e.remove());
    let h = "";
    if (last) h += last.map(s => box(s, "gp-last")).join("");
    if (mine) h += mine.filter(s => !last || !last.includes(s)).map(s => box(s, tag)).join("");
    if (sel) h += box(sel, "gp-sel");
    c.board().forEach((row, r) => row.forEach((x, f) => { if (x) h += `<image href="${PIMG[x.color + x.type]}" x="${f}" y="${r}" width="1" height="1" data-at="${FILES[f] + (8 - r)}"/>`; }));
    if (sel) h += [...new Set(c.moves({square: sel, verbose: true}).map(m => m.to))].map(s => `<circle cx="${FILES.indexOf(s[0]) + .5}" cy="${8.5 - s[1]}" r=".16" class="gp-dot"/>`).join("");
    svg.insertAdjacentHTML("beforeend", h); ring();
    const im = mv && !still() && svg.querySelector(`[data-at="${mv.to}"]`);
    if (im && im.animate) im.animate([{transform: `translate(${FILES.indexOf(mv.from[0]) - FILES.indexOf(mv.to[0])}px,${mv.to[1] - mv.from[1]}px)`}, {transform: "none"}], {duration: 200, easing: "cubic-bezier(.25,.6,.3,1)"});
  }
  function reset(){
    ver++; clear(); c = new Chess(start); sel = last = mine = val = best = null; tag = ""; on = busy = done = false;
    svg.innerHTML = first; ring(); go.hidden = false; re.hidden = tb.hidden = true;
    line(c.turn() === "b" ? "Black to move" : "White to move");
  }
  const begin = () => { if (on) return; on = true; go.hidden = true; re.hidden = tb.hidden = false; tb.disabled = true; };
  const LOST = "Couldn’t get the computer’s move. Check you’re online and try again.";
  // The result before the first move, once
  async function known(){
    if (val) return true;
    const v = ver, a = await ask(c.fen()); if (v !== ver) return false;
    if (!a) return false;
    val = best = a.r; return true;
  }
  const pause = ms => new Promise(r => setTimeout(r, ms));
  // Black's move, already asked for; slip: what your move let go
  async function black(move, slip, wait){
    const v = ver; await pause(wait); if (v !== ver) return;
    const m = c.move({from: move.slice(0, 2), to: move.slice(2, 4), promotion: move[4] || "q"}); busy = false; tb.disabled = !whiteMoves();
    last = [m.from, m.to]; draw(m);
    const end = over(); if (end) { finish(end); return; }
    if (best === "draw" && defending && val === "draw" && whiteMoves() >= HOLD) { finish("Held for " + HOLD + " moves"); return; }
    line(slip || (m.captured ? "Black took your " + NAMES[m.captured] + "." : c.in_check() ? "Check. Your move" : "Your move"), val);
  }
  async function play(m){
    const v = ver; busy = true; sel = null; begin();
    if (!await known()) { if (v === ver) { busy = false; if (!c.history().length) reset(); line(LOST); } return; }
    const was = val, hadLast = last, hadMine = mine, hadTag = tag, mv = c.move({from: m.from, to: m.to, promotion: "q"}), t = Date.now(), end = over();
    last = null; mine = [m.from, m.to]; tag = "gp-ok"; line("Black is thinking…");
    if (!end) draw(mv);
    const a = end ? {r: c.in_checkmate() ? "win" : "draw"} : await ask(c.fen()); if (v !== ver) return;
    if (!a) { c.undo(); last = hadLast; mine = hadMine; tag = hadTag; busy = false; draw(); tb.disabled = !whiteMoves(); line(LOST); return; }
    val = a.r; const worse = was === "win" && val !== "win" || was === "draw" && val === "loss";
    tag = worse ? "gp-bad" : val === "win" || val === "draw" && defending ? "gp-good" : "gp-ok";
    if (end) { draw(mv); busy = false; tb.disabled = false; finish(end); return; }
    svg.querySelectorAll(".gp-ok,.gp-good,.gp-bad").forEach(e => e.setAttribute("class", tag));
    black(a.move, worse ? val === "loss" ? "Oops, that loses." : "Oops, that let the win go." : "", Math.max(0, 550 - (Date.now() - t)));
  }
  function tap(s){
    if (busy || done || c.turn() !== "w") return;
    const p = c.get(s), m = sel && c.moves({square: sel, verbose: true}).find(x => x.to === s);
    if (m) { play(m); return; }
    const was = sel; sel = p && p.color === "w" && s !== sel ? s : null;
    if (sel || on) draw(); else if (was) { svg.innerHTML = first; ring(); }
    if (!on) line(sel ? "Now tap a square with a dot." : "White to move");
  }
  const clamp = n => Math.min(7, Math.max(0, Math.floor(n)));
  svg.addEventListener("click", e => {
    const r = svg.getBoundingClientRect(); key = null;
    tap(FILES[clamp((e.clientX - r.left) / r.width * 8)] + (8 - clamp((e.clientY - r.top) / r.height * 8)));
  });
  // By keyboard: a ring round the square you're on, and its name read out
  function ring(){ svg.querySelectorAll(".gp-ring").forEach(e => e.remove()); if (key) svg.insertAdjacentHTML("beforeend", `<rect x="${FILES.indexOf(key[0]) + .05}" y="${8 - key[1] + .05}" width=".9" height=".9" class="gp-ring"/>`); }
  svg.addEventListener("keydown", e => {
    const d = {ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1]}[e.key];
    if (d) { const k = key || "e1"; key = key ? FILES[clamp(FILES.indexOf(k[0]) + d[0])] + (clamp(+k[1] - 1 + d[1]) + 1) : k; ring(); const p = c.get(key); at.textContent = key + ", " + (p ? (p.color === "w" ? "white " : "black ") + NAMES[p.type] : "empty"); }
    else if ((e.key === "Enter" || e.key === " ") && key) tap(key);
    else return;
    e.preventDefault();
  });
  svg.addEventListener("blur", () => { key = null; ring(); });

  go.addEventListener("click", async () => {
    begin(); sel = null; draw(); busy = true; re.focus({preventScroll: true}); re.classList.add("g-quiet");
    const v = ver, white = c.turn() === "w"; line(white ? "Your move: tap a piece" : "Black is thinking…");
    if (white) { const ok = await known(); if (v !== ver) return; busy = false; if (ok && !sel && !whiteMoves()) line("Your move: tap a piece", val); else if (!ok) { reset(); line(LOST); } return; }
    const t = Date.now(), a = await ask(c.fen()); if (v !== ver) return;
    if (!a) { reset(); line(LOST); return; }
    val = best = a.r; black(a.move, "", Math.max(0, 550 - (Date.now() - t)));
  });
  re.addEventListener("click", reset);
  tb.addEventListener("click", async () => {   // your last move, and Black's reply to it
    if (busy || !whiteMoves()) return;
    const v = ++ver; clear(); done = false;
    if (c.turn() === "w") c.undo();
    c.undo(); sel = last = mine = null;
    const h = c.history({verbose: true});
    if (!h.length) { reset(); return; }
    const b = h[h.length - 1]; last = [b.from, b.to]; draw(); tb.disabled = !whiteMoves(); line("Your move"); busy = true;
    const a = await ask(c.fen()); if (v !== ver) return;
    busy = false; if (a) { val = a.r; line("Your move", val); } else { reset(); line(LOST); }
  });
  reset();
}
