/* playendgames+ – js/slide.js (from v8.4)
   A piece glides to its new square instead of jumping: the game review (js/reports.js, forward and
   back), Watch a solution (js/results.js), the Watch pill (js/peek.js) and the admin page's Solution
   (js/adminpage.js). Your own moves and Black's replies in a game don't slide.
   Call it straight after drawing the board with the move made (or, with back, taken back): the board is
   already right, and the piece that moved starts from its old square. So drawing the board again
   mid-slide just finishes the move at once, and nothing is left behind.
   - A captured piece stays until the moving piece arrives; a promoting pawn turns when it arrives; in
     castling the rook slides too. Going back, the piece taken or the pawn is already on the board.
   - No slide with Reduce Motion, or in a browser without Web Animations. */

import { PIMG } from "./pieces.js";

export const SLIDE_MS = 200;
const still = () => !!(window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches);

// board: the element whose first 64 children are the squares, a8 first; mv: a chess.js verbose move
export function slide(board, mv, back = false){
  if (!board || !mv || still()) return;
  const at = sq => board.children[(8 - +sq[1]) * 8 + sq.charCodeAt(0) - 97];
  const go = (from, to) => {
    const a = at(from), b = at(to), im = b && b.querySelector("img");
    if (!a || !im || !im.animate) return null;
    im.style.zIndex = 3;   // over the other pieces on its way
    const an = im.animate([{transform: `translate(${a.offsetLeft - b.offsetLeft}px,${a.offsetTop - b.offsetTop}px)`}, {transform: "none"}],
      {duration: SLIDE_MS, easing: "cubic-bezier(.25,.6,.3,1)"});
    an.onfinish = () => { im.style.zIndex = ""; };
    return {im, an};
  };
  const [from, to] = back ? [mv.to, mv.from] : [mv.from, mv.to];
  const main = go(from, to);
  if (!main) return;
  if (/[kq]/.test(mv.flags)) {   // castling: the rook too
    const r = mv.to[1], k = mv.flags.includes("k"), rf = (k ? "h" : "a") + r, rt = (k ? "f" : "d") + r;
    if (back) go(rt, rf); else go(rf, rt);
  }
  if (back) return;
  const ends = [];
  if (mv.promotion) {
    const now = main.im.getAttribute("src");
    main.im.src = PIMG[mv.color + "p"];
    ends.push(() => { main.im.src = now; });
  }
  if (mv.captured) {
    const sq = at(mv.flags.includes("e") ? mv.to[0] + mv.from[1] : mv.to), g = main.im.cloneNode();
    g.src = PIMG[(mv.color === "w" ? "b" : "w") + mv.captured];
    g.classList.add("slide-cap");
    g.style.zIndex = 1;
    sq.appendChild(g);
    ends.push(() => g.remove());
  }
  main.an.addEventListener("finish", () => ends.forEach(f => f()));
}
