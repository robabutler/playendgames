/* playendgames+ – js/edtip.js (from v6.5)
   The Tip box on Set up a position, in the same format as admin.html's (js/adminpage.js): the
   B / Board / Arrow / Dotted / Area buttons, the box with line numbers (a line with a mistake in red),
   the character count, the check line and the live preview of the game's tip card.
   The tip's format is js/tipfmt.js. fen() gives the position being set up, for [board: current].
   One of the app's script files (modules): what it uses from the others is listed below. */

import { $ } from "./dom.js";
import { tipHtml, tipCheck } from "./tipfmt.js";

export const TIP_MAX = 1000;   // positions.tip's limit, as on admin.html
const esc = t => String(t).replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"})[c]);
let fen = () => "";

// Redraw the count, the check, the line numbers and the preview
export function tipDraw(){
  const t = $("#ed-tip"); if (!t) return;
  const v = t.value, c = tipCheck(v, fen());
  $("#ed-tip-n").textContent = v.length + " of " + TIP_MAX + " characters";
  $("#ed-tip-c").textContent = v.trim() ? c.text : "";
  $("#ed-tip-c").classList.toggle("bad", !c.ok);
  $("#ed-tip-p").innerHTML = v.trim() ? tipHtml(v, fen()) : `<span class="empty">No tip: players won’t see Show tip.</span>`;
  lines(c.lines || []);
  more();
}
// Is the tip fine to save? {ok, text}
export function tipOk(){
  const v = ($("#ed-tip") || {}).value || "";
  if (v.length > TIP_MAX) return {ok: false, text: "Keep the tip to " + TIP_MAX + " characters."};
  const c = tipCheck(v, fen());
  return c.ok ? {ok: true, text: ""} : {ok: false, text: "The tip: " + c.text};
}
function more(){
  const t = $("#ed-tip-p"), m = $("#ed-tip-more"); if (!t || !m) return;
  const on = t.scrollHeight - t.clientHeight - t.scrollTop > 4;
  t.classList.toggle("more", on); m.hidden = !on;
}
// Line numbers, and a red band behind a line with a mistake, as on admin.html (the box grows with the text)
function lines(bad){
  const t = $("#ed-tip"), m = $("#ed-tip-m"), g = $("#ed-tip-g");
  if (!t || !m || !g) return;
  const ls = t.value.split("\n");
  m.innerHTML = ls.map((l, i) => `<div class="${bad.includes(i + 1) ? "bad" : ""}">${esc(l) || "&nbsp;"}</div>`).join("");
  t.style.height = "auto";
  t.style.height = Math.max(t.scrollHeight, m.scrollHeight + 2) + "px";
  const hs = [...m.children].map(d => d.getBoundingClientRect().height);
  g.innerHTML = ls.map((_, i) => `<div class="${bad.includes(i + 1) ? "bad" : ""}" style="height:${hs[i] || 23}px">${i + 1}</div>`).join("");
}
// The toolbar: wrap the selection in ** **, or add a code on a line of its own
function insert(kind){
  const t = $("#ed-tip"), a = t.selectionStart, z = t.selectionEnd, v = t.value;
  let text, pick = null;
  if (kind === "bold") {
    const inner = v.slice(a, z) || "words";
    text = "**" + inner + "**"; pick = [a + 2, a + 2 + inner.length];
  } else {
    const line = {board: "[board: current]", arrow: "[arrow: e2-e4 green] ", dotted: "[arrow: e7-e5 orange dotted] ", square: "[square: d4-e5 green] "}[kind];
    const before = a > 0 && v[a - 1] !== "\n" ? "\n" : "", after = kind === "board" ? "\n" : "";
    text = before + line + after;
    const s = a + before.length + line.indexOf(":") + 2, e = a + before.length + line.indexOf("]");
    pick = kind === "board" ? null : [s, e];
  }
  if (v.length - (z - a) + text.length > TIP_MAX) return;
  t.setRangeText(text, a, z, "end");
  if (pick) t.setSelectionRange(pick[0], pick[1]);
  t.focus();
  tipDraw();
}

export function initTipBox(getFen){
  fen = getFen;
  $("#ed-tip").addEventListener("input", tipDraw);
  document.querySelector("#edit .tbar").addEventListener("click", e => {
    const b = e.target.closest("button[data-ins]"); if (b) insert(b.dataset.ins);
  });
  $("#ed-tip-p").addEventListener("scroll", more);
  addEventListener("resize", () => { if ($("#edit").classList.contains("show")) tipDraw(); });
  tipDraw();
}
