/* playendgames+ – js/tipfmt.js (from v6.1)
   Richer tips: how a tip's text (positions.tip) is drawn, in the game's tip card (js/train-core.js)
   and in the live preview on admin.html (js/adminpage.js), so both always look the same.
   One of the app's script files (modules): what it uses from the others is listed below.

   A tip is plain text, with:
     **bold**                    bold words
     a line break                a new line; an empty line starts a new paragraph
     [board: FEN]                a small board, on a line of its own (the pieces part of a FEN is enough)
     [board: current]            the position's own starting pieces (from v6.2): follows any change to them
     [arrow: b5-b8 green]        an arrow on the board above it; colours green (default), orange, blue,
                                 red; add "dotted" for a dotted arrow, e.g. [arrow: g5-f6 orange dotted]
     [square: b5-e8 blue]        a shaded area from one corner square to the other (or one square,
                                 [square: e4]); same colours, blue by default
     [number: d6 1 green]        (v10.5) a number, 1 to 99, in a circle top left of a square, over the pieces; green by
                                 default; one to a square
   Text after an arrow, square or number code on the same line is its line in the key under the board:
     [arrow: b5-b8 green] Your pawn runs for b8
   Numbers of one colour with words only on the first share its line ("1–4").
   Arrows, squares and numbers belong to the board before them; with no board yet they are ignored.
   tipHtml(text, fen) gives the HTML; tipCheck(text, fen) gives {ok, text} for the admin page's line under
   the box. fen is the position the tip belongs to, for [board: current].
   From v8.8, each on a line of its own:
     [show more]                 what follows is hidden until Show more is tapped (more than one is fine: each tap
                                 opens as far as the next). An arrow or square after it needs a board of its own
     [study]                     on the first line: the button and the card say Study, with a book, not Tip
   From v8.9, in a study: a line with only **Evaluate**, **Attack**, **Defend**, **Weaken** or **Simplify** is a
   heading with its icon, and the app adds a "Good luck!" ending with the key words board (js/keywords.js).
   A daily position's tip gets a "Good luck!" ending of its own, and is never a study ([study] is ignored).
   A tip with none of this comes out exactly as before (its words, escaped).
   From v6.3: areas have a solid outline with rounded corners ("dotted" for a dotted one); the board shows
   its coordinates as the game board does; each square of the board carries data-sq (the admin page's
   preview lets you tap squares to add a code); tipCheck also returns the numbers of the lines with a
   mistake. */

import { PIMG } from "./pieces.js";
import { isKeyWord, kwHead, kwBoard } from "./keywords.js";   // v8.9

// The button's and card's icons (v8.8: here, for the game, admin.html and Set up a position)
const icon = d => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
export const BULB = icon('<path d="M9.5 18h5"/><path d="M10.3 21h3.4"/><path d="M12 3a6 6 0 0 0-3.7 10.7c.7.6 1.2 1.4 1.2 2.3V16h5v0c0-.9.5-1.7 1.2-2.3A6 6 0 0 0 12 3z"/>');
export const BOOK = icon('<path d="M2 4h6a4 4 0 0 1 4 4v13a3 3 0 0 0-3-3H2z"/><path d="M22 4h-6a4 4 0 0 0-4 4v13a3 3 0 0 1 3-3h7z"/>');

const COLOURS = {green: "#2F7D4F", orange: "#E08A00", blue: "#2F6FD6", red: "#B3261E"};   // v6.3: orange more yellow (was #C2410C, too close to red)
const esc = t => String(t).replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"})[c]);
const bold = t => esc(t).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");
const SQ = /^[a-h][1-8]$/;
const xy = s => [s.charCodeAt(0) - 97, 8 - +s[1]];   // a8 = [0, 0]

// v8.8: [study] and [show more]: alone on the line, or not
const ALONE = /^\[\s*(study|show\s+more)\s*\]$/i, INSIDE = /\[\s*(study|show\s+more)\s*\]/i;
const wordOf = m => /^study$/i.test(m[1]) ? "study" : "more";

// One line → a code ({kind, …, key, bad}) or null for ordinary text
function code(line, fen){
  const w = ALONE.exec(line.trim());
  if (w) return {kind: wordOf(w)};
  const inside = INSIDE.exec(line);
  if (inside) return {kind: wordOf(inside), bad: "put " + (wordOf(inside) === "study" ? "[study]" : "[show more]") + " on a line of its own"};
  const m = /^\[(board|arrow|square|number)\s*:\s*([^\]]*)\]\s*(.*)$/i.exec(line.trim());
  if (!m) return null;
  const kind = m[1].toLowerCase(), arg = m[2].trim(), key = m[3].trim();
  if (kind === "board") {
    const b = /^current$/i.test(arg) ? String(fen || "").split(" ")[0] : arg.split(/\s+/)[0];
    const rows = b.split("/");
    const ok = rows.length === 8 && rows.every(r => /^[pnbrqkPNBRQK1-8]+$/.test(r)
      && r.split("").reduce((n, ch) => n + (/\d/.test(ch) ? +ch : 1), 0) === 8);
    return ok ? {kind, board: b} : {kind, bad: "the board needs a FEN, e.g. [board: 8/8/8/1P4k1/8/8/8/7K]"};
  }
  const words = arg.toLowerCase().split(/[\s,]+/).filter(Boolean);
  const sqs = (words.shift() || "").split("-");
  if (kind === "number") {   // v10.5
    const n = words.shift() || "", other = words.find(w => !COLOURS[w]);
    if (sqs.length !== 1 || !SQ.test(sqs[0]) || !/^[1-9]\d?$/.test(n)) return {kind, bad: "a number needs a square and a number from 1 to 99, e.g. [number: d6 1 green]"};
    if (other) return {kind, bad: "“" + other + "” isn’t a colour (green, orange, blue, red)"};
    return {kind, from: sqs[0], to: sqs[0], n: +n, colour: words[0] || "green", key};
  }
  const colour = words.find(w => COLOURS[w]) || (kind === "arrow" ? "green" : "blue");
  const dotted = words.includes("dotted");
  const unknown = words.filter(w => !COLOURS[w] && w !== "dotted");
  if (kind === "arrow" && (sqs.length !== 2 || !sqs.every(s => SQ.test(s)) || sqs[0] === sqs[1]))
    return {kind, bad: "an arrow needs two squares, e.g. [arrow: b5-b8 green]"};
  if (kind === "square" && (sqs.length > 2 || !sqs.every(s => SQ.test(s))))
    return {kind, bad: "a square needs one square or two corners, e.g. [square: b5-e8]"};
  if (unknown.length) return {kind, bad: "“" + unknown[0] + "” isn’t a colour (green, orange, blue, red) or “dotted”"};
  return {kind, from: sqs[0], to: sqs[1] || sqs[0], colour, dotted, key};
}

// Split a tip into blocks: {text: [lines]} paragraphs and {board, marks: []} boards
function parse(text, fen){
  const blocks = [], bad = [], badLines = [];
  let para = null, board = null, study = false, any = false;   // any: a line with something on it has gone by
  String(text || "").replace(/\r/g, "").split("\n").forEach((line, i) => {
    const c = code(line, fen), first = !any;
    if (line.trim()) any = true;
    if (!c) {
      if (!line.trim()) { para = null; return; }
      if (!para) { para = {text: []}; blocks.push(para); }
      para.text.push(line.trim());
      return;
    }
    para = null;
    if (c.bad) { bad.push("Line " + (i + 1) + ": " + c.bad + "."); badLines.push(i + 1); return; }
    if (c.kind === "study") {
      if (first) study = true;
      else { bad.push("Line " + (i + 1) + ": move [study] to the top of the tip."); badLines.push(i + 1); }
      return;
    }
    if (c.kind === "more") { blocks.push({more: true}); board = null; return; }   // marks after it never land on a board already showing
    if (c.kind === "board") { board = {board: c.board, marks: []}; blocks.push(board); return; }
    if (!board) { bad.push("Line " + (i + 1) + ": put a [board: …] line before this " + c.kind + "."); badLines.push(i + 1); return; }
    if (c.kind === "number" && board.marks.some(m => m.kind === "number" && m.from === c.from)) { bad.push("Line " + (i + 1) + ": " + c.from + " already has a number."); badLines.push(i + 1); return; }
    board.marks.push(c);
  });
  return {blocks, bad, badLines, study};
}

// v10.5: the numbers' key: one with words, then those of its colour after it without any, on one line
function numberKeys(marks){
  const last = {}, out = new Map();
  for (const m of marks) if (m.kind === "number") {
    if (m.key) { last[m.colour] = [m.n]; out.set(m, last[m.colour]); } else if (last[m.colour]) last[m.colour].push(m.n);
  }
  return out;
}
const run = ns => ns.length > 2 && ns.every((n, i) => !i || n === ns[i - 1] + 1) ? ns[0] + "–" + ns[ns.length - 1] : ns.join(", ");
const inkOn = c => c === "orange" ? "#1B2733" : "#fff";   // white is hard to read on orange
let uid = 0;   // marker ids must be unique on the page (the admin preview and the tip card can both be there)
function boardSvg(b){
  const n = ++uid;
  const news = document.documentElement.dataset.board === "news";   // v6.15: Newspaper board style
  let sq = "", pc = "", r = 0;
  for (const row of b.board.split("/")) {
    let f = 0;
    for (const ch of row) {
      const cell = ff => `<rect x="${ff}" y="${r}" width="1" height="1" data-sq="${"abcdefgh"[ff] + (8 - r)}" style="fill:${(ff + r) % 2 ? (news ? `url(#tfh${n})` : "var(--dark)") : "var(--light)"}"/>`;   // v6.15: Newspaper dark squares hatched
      if (/\d/.test(ch)) { for (let k = 0; k < +ch; k++, f++) sq += cell(f); continue; }
      sq += cell(f);
      pc += `<image href="${PIMG[(ch === ch.toUpperCase() ? "w" : "b") + ch.toLowerCase()]}" x="${f}" y="${r}" width="1" height="1"/>`;
      f++;
    }
    r++;
  }
  const used = new Set();
  let areas = "", arrows = "", nums = "";
  for (const m of b.marks) {
    const col = COLOURS[m.colour];
    if (m.kind === "number") {   // over the pieces and arrows
      const [x, y] = xy(m.from);
      nums += `<g class="tf-num"><circle cx="${x + .23}" cy="${y + .23}" r=".2" fill="${col}" stroke="#fff" stroke-width=".035"/><text x="${x + .23}" y="${y + (m.n > 9 ? .3 : .32)}" text-anchor="middle" fill="${inkOn(m.colour)}" style="font:700 ${m.n > 9 ? ".21" : ".26"}px Inter,system-ui,sans-serif">${m.n}</text></g>`;
      continue;
    }
    const [x1, y1] = xy(m.from), [x2, y2] = xy(m.to);
    if (m.kind === "square") {
      const x = Math.min(x1, x2), y = Math.min(y1, y2), w = Math.abs(x2 - x1) + 1, h = Math.abs(y2 - y1) + 1;
      areas += `<rect x="${x + .06}" y="${y + .06}" width="${w - .12}" height="${h - .12}" rx=".2" fill="${col}" fill-opacity=".2" stroke="${col}" stroke-width=".08"${m.dotted ? ` stroke-dasharray=".01 .16" stroke-linecap="round"` : ""}/>`;   // v6.3: solid, rounded
    } else {
      used.add(m.colour);
      const ax = x1 + .5, ay = y1 + .5, bx = x2 + .5, by = y2 + .5, len = Math.hypot(bx - ax, by - ay);
      const ex = bx - (bx - ax) / len * .32, ey = by - (by - ay) / len * .32;   // the head ends inside the square
      arrows += `<line x1="${ax}" y1="${ay}" x2="${ex.toFixed(3)}" y2="${ey.toFixed(3)}" stroke="${col}" stroke-width=".17" stroke-linecap="round" opacity=".9"${m.dotted ? ` stroke-dasharray=".02 .24"` : ""} marker-end="url(#tfm${n}${m.colour})"/>`;
    }
  }
  const hatch = news ? `<pattern id="tfh${n}" width=".11" height=".11" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width=".11" height=".11" style="fill:var(--dark)"/><rect width=".028" height=".11" style="fill:var(--hatch)"/></pattern>` : "";
  const defs = hatch + [...used].map(c => `<marker id="tfm${n}${c}" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="3" markerHeight="3" orient="auto"><path d="M0 0L10 5L0 10z" fill="${COLOURS[c]}"/></marker>`).join("");
  const nk = numberKeys(b.marks);
  const key = b.marks.filter(m => m.key).map(m => {
    const col = COLOURS[m.colour];
    if (m.kind === "number") return `<li><span class="tf-no" style="background:${col};color:${inkOn(m.colour)}">${run(nk.get(m))}</span><span>${bold(m.key)}</span></li>`;
    const sw = m.kind === "square"
      ? `<span class="tf-sw tf-sq${m.dotted ? " dot" : ""}" style="border-color:${col};background:${col}33"></span>`
      : `<span class="tf-sw" style="background:${m.dotted ? `repeating-linear-gradient(90deg,${col} 0 3px,transparent 3px 7px)` : col}"></span>`;
    return `<li>${sw}<span>${bold(m.key)}</span></li>`;
  }).join("");
  // Coordinates (v6.3), as on the game board: ranks top right of the h-file, files bottom left of rank 1
  let co = "";
  for (let i = 0; i < 8; i++) {
    co += `<text x="7.95" y="${i + .25}" text-anchor="end" class="tf-co" style="fill:var(--${news ? "hatch" : (7 + i) % 2 ? "light" : "dark"})">${8 - i}</text>`;
    co += `<text x="${i + .05}" y="7.95" class="tf-co" style="fill:var(--${news ? "hatch" : (i + 7) % 2 ? "light" : "dark"})">${"abcdefgh"[i]}</text>`;
  }
  const numSays = b.marks.filter(m => m.kind === "number").map(m => m.n + " on " + m.from).join(", ");
  return `<figure class="tf-b"><svg viewBox="0 0 8 8" role="img" aria-label="A board for this tip${numSays ? ". " + numSays : ""}">${defs ? `<defs>${defs}</defs>` : ""}${sq}${co}${areas}${pc}${arrows}${nums}</svg>${key ? `<ul class="tf-k">${key}</ul>` : ""}</figure>`;
}

// The blocks between the [show more] lines; a section with nothing in it is left out, so no empty buttons
function sections(blocks){
  const out = [[]];
  for (const b of blocks) { if (b.more) out.push([]); else out[out.length - 1].push(b); }
  return out.filter(x => x.length);
}
// v8.9: the text blocks of a study: lines that are just a key word in bold are headings with an icon
function textHtml(lines, study){
  let h = "", p = [];
  const end = () => { if (p.length) h += `<p class="tf-p">${p.map(bold).join("<br>")}</p>`; p = []; };
  for (const l of lines) {
    const m = study && /^\*\*\s*(\w+)\s*\*\*$/.exec(l);
    if (m && isKeyWord(m[1])) { end(); h += kwHead(m[1]); } else p.push(l);
  }
  end();
  return h;
}
// v8.9: the endings the app adds, the same on every study and daily tip (not counted in the characters)
const STUDY_END = `<div class="tf-end"><p class="tf-p"><b>Good luck!</b> Take your time. This advice is for the starting position, so it may change as the game moves on. Practise using the +Method as you play, and come back to Evaluate whenever something changes.</p>${kwBoard("m")}</div>`;
const dailyEnd = clock => `<div class="tf-end"><p class="tf-p"><b>Good luck!</b> Use the +Method as well as this tip. ${clock ? "You have 5 minutes. The clock starts after your first move." : "Take your time."} This tip is for the starting position, so look again as the game moves on.</p></div>`;
// opened (v8.8): how many Show mores have been tapped already (the live previews, while typing)
// daily (v8.9): a daily position's tip: "clock" when the game ends at 5 minutes, "free" when it doesn't
export function tipHtml(text, fen, opened = 0, daily = ""){
  const got = parse(text, fen), study = got.study && !daily;
  const secs = sections(got.blocks).map(x => x.map(b => b.text ? textHtml(b.text, study) : boardSvg(b)).join(""));
  if (!secs.length) return "";
  if (daily || study) secs[secs.length - 1] += daily ? dailyEnd(daily === "clock") : STUDY_END;   // after the last Show more
  if (secs.length < 2) return secs.join("");
  return secs.map((h, i) => (i ? `<button type="button" class="tf-more"${i === opened + 1 ? "" : " hidden"}>Show more</button>` : "")
    + `<div class="tf-s" tabindex="-1"${i > opened ? " hidden" : ""}>${h}</div>`).join("");
}
// v8.9: a tip without its [study] line (Copy as daily on the admin page)
export const tipPlain = text => String(text || "").replace(/^\s*\[\s*study\s*\][^\S\n]*\n?/i, "");
// Show the first `opened` + 1 sections of a drawn tip, and the button for the next
export function tipShow(el, opened){
  el.querySelectorAll(".tf-s").forEach((s, i) => { s.hidden = i > opened; });
  el.querySelectorAll(".tf-more").forEach((b, i) => { b.hidden = i !== opened; });
}
// A Show more button was tapped: opens its section where the button was. Gives how many have been opened now
export function tipMore(btn){
  const el = btn.parentElement, n = [...el.querySelectorAll(".tf-more")].indexOf(btn) + 1, top = el.scrollTop;
  tipShow(el, n);
  el.querySelectorAll(".tf-s")[n].focus({preventScroll: true});   // the button has gone: keyboards and screen readers carry on from the new section
  el.scrollTop = top;
  return n;
}
export const tipEmpty = text => !parse(text, "").blocks.some(b => !b.more) && !parse(text, "").bad.length;   // nothing but [study] or [show more]: no tip
export const tipStudy = text => parse(text, "").study;
// The heading of the card, or of a preview of it: Tip and the lightbulb, or Study and the book
export function tipHeading(head, study){
  const ic = head.querySelector(".tc-ic"), h = head.querySelector("h2,h3"), want = study ? "Study" : "Tip";
  if (!ic.dataset.is) { ic.dataset.is = "Tip"; if (!ic.innerHTML.trim()) ic.innerHTML = BULB; ic._tip = ic.innerHTML; }
  if (ic.dataset.is === want) return;
  ic.dataset.is = want; h.textContent = want; ic.innerHTML = study ? BOOK : ic._tip;
}

// For the admin page: what the codes came to, or what's wrong with them
export function tipCheck(text, fen){
  const {blocks, bad, badLines, study} = parse(text, fen);
  if (bad.length) return {ok: false, text: bad.join(" "), lines: badLines};
  const boards = blocks.filter(b => b.board), marks = boards.flatMap(b => b.marks);
  const arrows = marks.filter(m => m.kind === "arrow").length, nums = marks.filter(m => m.kind === "number").length, areas = marks.length - arrows - nums;
  const n = (k, w) => k + " " + w + (k === 1 ? "" : "s");
  const mores = Math.max(0, sections(blocks).length - 1);
  const extra = [study ? "Study" : "", mores ? mores + " Show more" : ""].filter(Boolean);   // v8.8
  if (!boards.length) return {ok: true, text: extra.length ? "Codes read fine · " + extra.join(", ") : "", lines: []};
  return {ok: true, lines: [], text: "Codes read fine · " + [n(boards.length, "board"), n(arrows, "arrow"), n(areas, "area"), ...(nums ? [n(nums, "number")] : []), ...extra].join(", ")};
}

// After which lines a code for the preview's nth board goes (v6.3, v6.6): before the next board, or (v8.8) the next [show more]
export function endOfBoard(ls, n){
  const at = ls.map((l, i) => /^\s*\[board\s*:/i.test(l) ? i : -1).filter(i => i >= 0);
  const next = ls.findIndex((l, i) => i > at[n] && (/^\s*\[board\s*:/i.test(l) || ALONE.test(l.trim())));
  let end = next < 0 ? ls.length : next;
  while (next >= 0 && end > 0 && !ls[end - 1].trim()) end--;   // before the blank lines ahead of it
  return end;
}

// v10.5: the next number for the preview's nth board (the Number button): one more than its highest
export function nextNumber(ls, n){
  const at = ls.map((l, i) => /^\s*\[board\s*:/i.test(l) ? i : -1).filter(i => i >= 0);
  const on = ls.slice(at[n], endOfBoard(ls, n)).map(l => /^\s*\[number\s*:\s*[a-h][1-8][\s,]+(\d+)/i.exec(l)).filter(Boolean).map(m => +m[1]);
  return Math.min(99, Math.max(0, ...on) + 1);
}
