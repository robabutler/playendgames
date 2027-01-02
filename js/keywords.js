/* playendgames+ – js/keywords.js (from v8.9)
   The +Method (its name from v9.9): the five key words (Rob's), in this order: Evaluate, Attack, Defend, Weaken, Simplify. Five ways of looking at a
   position, not steps, so nothing here is numbered. The wording and picture were agreed in the project
   doc "playendgames – Study key words (draft)".
     kwHead(word)    a study's heading: its icon in a white square, then the word (js/tipfmt.js)
     kwBoard(size)   the 3 × 3 board: "m" (icons and words, under every study) or "l" (each with a short
                     question too, in How to play and About). A tapped square turns over and grows to
                     fill the board: the question, and on "l" the description; Back (or a tap) returns
   The clicks are handled here for every board on the page, however often its HTML is drawn again.
   Icons: Tabler Icons (MIT licence), as inline SVG. Used by the game and admin.html. */

const WORDS = {
  Evaluate: {at: 4, d: "M7 20l10 0M6 6l6 -1l6 1M12 3l0 17M9 12l-3 -6l-3 6a3 3 0 0 0 6 0M21 12l-3 -6l-3 6a3 3 0 0 0 6 0",
    short: "Who’s better, and why?", full: "Who’s better, and why?",
    text: "Count the pieces, compare the kings and find the passed pawns. Then say in a few words what matters most."},
  Attack: {at: 0, d: "M20 4v5l-9 7l-4 4l-3 -3l4 -4l7 -9l5 0M6.5 11.5l6 6",
    short: "What can I go after?", full: "What can I go after now?",
    text: "Look for checks, captures and threats (CCT). Bring your king and pieces closer to the target."},
  Defend: {at: 2, d: "M12 3a12 12 0 0 0 8.5 3a12 12 0 0 1 -8.5 15a12 12 0 0 1 -8.5 -15a12 12 0 0 0 8.5 -3",
    short: "What do they want?", full: "What does my opponent want?",
    text: "Find their best check, pawn run or stalemate trick. Stop it before you carry on."},
  Weaken: {at: 6, d: "M3 7l6 6l4 -4l8 8M21 10l0 7l-7 0",
    short: "What’s hard to hold?", full: "What’s hard for them to protect?",
    text: "Find a weak pawn, square or piece, or make one. If you can, make a second one somewhere else."},
  Simplify: {at: 8, d: "M7 10h14l-4 -4M17 14h-14l4 4",
    short: "Would trades help?", full: "Would fewer pieces help me?",
    text: "Picture the position after a trade. Simplify when what’s left is easier to win. If it isn’t, keep the pieces on."}
};
// v11.0: for the Guides admin page (js/guidesadmin.js)
export const KEY_WORDS = Object.keys(WORDS).map(word => ({word, at: WORDS[word].at}));
export const isKeyWord = w => Object.prototype.hasOwnProperty.call(WORDS, w);
const icon = (w, n) => `<svg viewBox="0 0 24 24" width="${n}" height="${n}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${WORDS[w].d}"/></svg>`;
export const kwHead = w => `<h3 class="tf-h"><span class="tf-hi">${icon(w, 20)}</span>${w}</h3>`;

export function kwBoard(size, key){   // v11.1: key, a guide's key word, in light blue
  const at = {};
  Object.keys(WORDS).forEach(w => { at[WORDS[w].at] = w; });
  let h = "";
  for (let i = 0; i < 9; i++) h += at[i]
    ? `<button type="button" class="kw-q${at[i] === key ? " key" : ""}" data-kw="${at[i]}">${icon(at[i], 24)}<b>${at[i]}</b>${size === "l" ? `<span>${WORDS[at[i]].short}</span>` : ""}</button>` : "<i></i>";
  return `<div class="kw kw-${size}" role="group" aria-label="The Plus Method"><div class="kw-g">${h}</div></div>`;
}

const still = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
let uid = 0;
function open(kw, w){
  if (kw.querySelector(".kw-f")) return;
  const x = WORDS[w], n = ++uid, f = document.createElement("div");
  f.className = "kw-f" + (kw.querySelector(".kw-q.key[data-kw=\"" + w + "\"]") ? " key" : ""); f.dataset.of = w;
  f.style.setProperty("--kx", (x.at % 3 - 1) * 33.33 + "%"); f.style.setProperty("--ky", (Math.floor(x.at / 3) - 1) * 33.33 + "%");
  f.innerHTML = `<div class="kw-a" aria-hidden="true">${icon(w, 72)}<b>${w}</b></div>`
    + `<div class="kw-b" id="kw-${n}">${icon(w, 24)}<b>${w}</b><strong>${x.full}</strong>${kw.classList.contains("kw-l") ? `<span>${x.text}</span>` : ""}`
    + `<button type="button" class="kw-back" aria-describedby="kw-${n}">Back</button></div>`;
  kw.appendChild(f);
  kw.querySelector(".kw-g").inert = true;
  void f.offsetWidth;   // drawn on its own square first, then it turns and grows
  f.classList.add("on");
  f.querySelector(".kw-back").focus({preventScroll: true});
}
function shut(kw){
  const f = kw.querySelector(".kw-f"); if (!f || !f.classList.contains("on")) return;
  f.classList.remove("on");
  kw.querySelector(".kw-g").inert = false;
  kw.querySelector(`[data-kw="${f.dataset.of}"]`).focus({preventScroll: true});
  setTimeout(() => f.remove(), still() ? 0 : 520);
}
if (typeof document !== "undefined") document.addEventListener("click", e => {
  const kw = e.target.closest && e.target.closest(".kw"); if (!kw) return;
  const q = e.target.closest(".kw-q");
  if (q) open(kw, q.dataset.kw); else if (e.target.closest(".kw-f")) shut(kw);
});
