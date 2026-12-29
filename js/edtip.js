/* playendgames+ – js/edtip.js (from v6.5)
   The Tip box on Set up a position, in the same format as admin.html's (js/adminpage.js): the
   B / Board / Arrow / Dotted / Area buttons, the box with line numbers (a line with a mistake in red),
   the character count, the check line and the live preview of the game's tip card.
   The tip's format is js/tipfmt.js. fen() gives the position being set up, for [board: current].
   From v6.6, as on admin.html: tap squares on a board in the preview (two for an arrow, one or two for
   an area), then Arrow, Dotted or Area adds the code after that board's lines; and "How to write a
   richer tip" under it (index.html). The preview is the game's tip card at its size on this screen.
   One of the app's script files (modules): what it uses from the others is listed below. */

import { $ } from "./dom.js";
import { tipHtml, tipCheck, tipMore, tipEmpty, tipStudy, tipHeading, endOfBoard, nextNumber } from "./tipfmt.js";

export const TIP_MAX = 2000;   // positions.tip's limit, as on admin.html
const esc = t => String(t).replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"})[c]);
let fen = () => "", changed = () => {};

// Redraw the count, the check, the line numbers and the preview
let opened = 0, last = "";   // v8.8: Show mores tapped in the preview: kept while typing, back to the start for another tip
export function tipDraw(typed){
  const t = $("#ed-tip"); if (!t) return;
  if (!t.value.trim() || (typed !== true && t.value !== last)) opened = 0;
  last = t.value;
  const v = t.value, c = tipCheck(v, fen());
  $("#ed-tip-n").textContent = v.length + " of " + TIP_MAX + " characters";
  $("#ed-tip-c").textContent = v.trim() ? c.text : "";
  $("#ed-tip-c").classList.toggle("bad", !c.ok);
  $("#ed-tip-p").innerHTML = !tipEmpty(v) ? tipHtml(v, fen(), opened) : `<span class="empty">No tip: players won’t see Show tip.</span>`;
  tipHeading(document.querySelector("#edit .tprev .tc-head"), tipStudy(v));   // v8.8
  lines(c.lines || []);
  showPicks();
  more();
  changed();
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
    const line = {board: "[board: current]", arrow: "[arrow: e2-e4 green] ", dotted: "[arrow: e7-e5 orange dotted] ", square: "[square: d4-e5 green] ", number: "[number: e4 1 green] "}[kind];
    const before = a > 0 && v[a - 1] !== "\n" ? "\n" : "", after = kind === "board" ? "\n" : "";
    text = before + line + after;
    const s = a + before.length + line.indexOf(":") + 2, e = a + before.length + line.indexOf("]");
    pick = kind === "board" ? null : [s, e];
  }
  if (v.length - (z - a) + text.length > TIP_MAX) return;
  t.setRangeText(text, a, z, "end");
  if (pick) t.setSelectionRange(pick[0], pick[1]);
  t.focus();
  tipDraw(true);
}
/* Tap squares on the preview's boards (v6.6, as on admin.html v6.3) */
let picks = [];   // squares tapped, in order: {board: which board in the preview (0 = the first), sq}
function showPicks(){
  const boards = document.querySelectorAll("#ed-tip-p .tf-b svg");
  boards.forEach((svg, bi) => {
    svg.querySelectorAll(".pick").forEach(x => x.remove());
    for (const p of picks.filter(p => p.board === bi)) {
      const r = svg.querySelector(`rect[data-sq="${p.sq}"]`); if (!r) continue;
      const h = document.createElementNS("http://www.w3.org/2000/svg", "rect");
      h.setAttribute("class", "pick"); for (const a of ["x", "y", "width", "height"]) h.setAttribute(a, r.getAttribute(a));
      svg.insertBefore(h, r.nextSibling);
    }
  });
  const hint = $("#ed-tip-pick");
  if (hint) hint.hidden = !boards.length;
}
function pickSquare(svg, sq){
  const board = [...document.querySelectorAll("#ed-tip-p .tf-b svg")].indexOf(svg);
  if (picks.length && picks[0].board !== board) picks = [];
  const i = picks.findIndex(p => p.sq === sq);
  if (i >= 0) picks.splice(i, 1);
  else { picks.push({board, sq}); if (picks.length > 2) picks.shift(); }
  showPicks();
}
// Add the code for the picked squares after the lines of their board (before the next [board: …])
function addPicked(kind){
  const t = $("#ed-tip"), sqs = picks.map(p => p.sq), hint = $("#ed-tip-pick");
  if (kind !== "square" && kind !== "number" && sqs.length < 2) { hint.textContent = "Tap a second square for the arrow."; return; }
  const ls = t.value.split("\n"), at = endOfBoard(ls, picks[0].board);
  const code = kind === "number" ? `[number: ${sqs[sqs.length - 1]} ${nextNumber(ls, picks[0].board)} green]`   // v10.5: on the last square tapped
    : kind === "square" ? `[square: ${sqs.join("-")} green]` : `[arrow: ${sqs[0]}-${sqs[1]} green${kind === "dotted" ? " dotted" : ""}]`;
  ls.splice(at, 0, code + " ");
  if (ls.join("\n").length > TIP_MAX) return;
  t.value = ls.join("\n").replace(/^\n/, "");
  picks = [];
  hint.textContent = "Added " + code + ". Type its line for the key after it.";
  tipDraw(true);
  const pos = t.value.split("\n").slice(0, at + 1).join("\n").length;
  t.focus({preventScroll: true}); t.setSelectionRange(pos, pos);
  setTimeout(() => { hint.textContent = "Tap two squares on the board above (one for an area or a number), then Arrow, Dotted, Area or Number."; }, 4000);
}

export function initTipBox(getFen, onChange){
  fen = getFen;
  if (onChange) changed = onChange;
  $("#ed-tip").addEventListener("input", () => tipDraw(true));
  document.querySelector("#edit .tbar").addEventListener("click", e => {
    const b = e.target.closest("button[data-ins]"); if (!b) return;
    const k = b.dataset.ins;
    if (picks.length && k !== "bold" && k !== "board") addPicked(k); else insert(k);
  });
  $("#ed-tip-p").addEventListener("click", e => {
    const m = e.target.closest(".tf-more"); if (m) { opened = tipMore(m); more(); return; }   // v8.8
    const r = e.target.closest("rect[data-sq]");
    if (r) pickSquare(r.ownerSVGElement, r.dataset.sq);
  });
  $("#ed-tip-p").addEventListener("scroll", more);
  addEventListener("resize", () => { if ($("#edit").classList.contains("show")) tipDraw(); });
  tipDraw();
}
