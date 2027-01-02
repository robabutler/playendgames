/* playendgames+ – js/boards.js (from v10.2)
   Board colours: the page #boards, opened from Settings. A preview board that stays in view, seven standard
   boards, and More colours: 6 rows of 8. A tap changes every board in the app and is kept in this browser
   ("pe-board": the board's id, none for Slate blue), so index.html and admin.html can set it before the page draws.
   - The colours themselves are in boards.css ([data-board="…"]), for light and dark mode: a swatch carries its own
     data-board, the same as <html> does for the app.
   - In More colours the one tapped is for the dark squares; the light squares are a pale match.
   - OLD: boards no longer offered. Anyone on one keeps it until they pick another.
   One of the app's script files (modules): what it uses from the others is listed below. */

import { $ } from "./dom.js";
import { PIMG } from "./pieces.js";
import { openAccount } from "./menu.js";

const STANDARD = {slate: "Slate blue", brown: "Wood brown", news: "Newspaper", turquoise: "Turquoise", tournament: "Tournament green", purple: "Purple", grey: "Grey"};
const HUES = ["Gold", "Red", "Purple", "Violet", "Blue", "Turquoise", "Green", "Stone"], ROWS = 6;
const OLD = {"teal-a": "Soft teal", "teal-b": "Deeper teal", green: "Green-grey"};
export const MORE = {};   // also the avatar's colours (js/account.js)
for (let i = 1; i <= ROWS; i++) for (const h of HUES) MORE[h.toLowerCase() + "-" + i] = h + " " + i;
const NAMES = {...OLD, ...MORE, ...STANDARD};

const now = () => { const b = document.documentElement.dataset.board; return NAMES[b] ? b : "slate"; };
// The preview: a few pieces, Black's last move and a best move of yours, so the highlights can be judged too
const FEN = "2r3k1/5ppp/3bp3/8/3N4/4P3/1R3PPP/6K1", MARK = {c8: "lastb", c7: "lastb", b1: "last r-best", b2: "last r-best"};
function preview(){
  let out = "";
  FEN.split("/").forEach((row, y) => { let x = 0; for (const ch of row) for (let k = 0; k < (+ch || 1); k++, x++) {
    const s = "abcdefgh"[x] + (8 - y), p = +ch ? "" : (ch < "a" ? "w" : "b") + ch.toLowerCase();
    out += `<span class="sq ${(x + y) % 2 ? "d" : "l"} ${MARK[s] || ""}">${p ? `<img class="pc" alt="" src="${PIMG[p]}">` : ""}${x === 7 ? `<span class="co r">${8 - y}</span>` : ""}${y === 7 ? `<span class="co f">${s[0]}</span>` : ""}</span>`;
  } });
  return out;
}
const swatch = (id, cls) => `<button type="button" class="${cls}" data-board="${id}" aria-label="${NAMES[id]}" title="${NAMES[id]}"></button>`;
function paint(){
  const b = now();
  $("#board-now").textContent = $("#bd-now").textContent = NAMES[b];
  $("#board-sw").dataset.board = b;
  document.querySelectorAll("#boards button[data-board]").forEach(x => x.setAttribute("aria-pressed", String(x.dataset.board === b)));
}
function choose(id){
  if (id === "slate") delete document.documentElement.dataset.board; else document.documentElement.dataset.board = id;
  try { if (id === "slate") localStorage.removeItem("pe-board"); else localStorage.setItem("pe-board", id); } catch (e) {}
  paint();
}
export function initBoards(){
  $("#bd-pv").innerHTML = preview();
  $("#bd-std").innerHTML = Object.keys(STANDARD).map(id => swatch(id, "bd-s")).join("");
  $("#bd-more").innerHTML = Object.keys(MORE).map(id => swatch(id, "bd-m")).join("");
  paint();
  $("#board-row").addEventListener("click", () => openAccount("boards"));
  $("#boards").addEventListener("click", e => { const b = e.target.closest("button[data-board]"); if (b) choose(b.dataset.board); });
}
