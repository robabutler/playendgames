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
   Text after an arrow or square code on the same line is its line in the key under the board:
     [arrow: b5-b8 green] Your pawn runs for b8
   Arrows and squares belong to the board before them; with no board yet they are ignored.
   tipHtml(text, fen) gives the HTML; tipCheck(text, fen) gives {ok, text} for the admin page's line under
   the box. fen is the position the tip belongs to, for [board: current].
   A tip with none of this comes out exactly as before (its words, escaped).
   From v6.3: areas have a solid outline with rounded corners ("dotted" for a dotted one); the board shows
   its coordinates as the game board does; each square of the board carries data-sq (the admin page's
   preview lets you tap squares to add a code); tipCheck also returns the numbers of the lines with a
   mistake. */

import { PIMG } from "./pieces.js";

const COLOURS = {green: "#2F7D4F", orange: "#E08A00", blue: "#2F6FD6", red: "#B3261E"};   // v6.3: orange more yellow (was #C2410C, too close to red)
const esc = t => String(t).replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"})[c]);
const bold = t => esc(t).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");
const SQ = /^[a-h][1-8]$/;
const xy = s => [s.charCodeAt(0) - 97, 8 - +s[1]];   // a8 = [0, 0]

// One line → a code ({kind, …, key, bad}) or null for ordinary text
function code(line, fen){
  const m = /^\[(board|arrow|square)\s*:\s*([^\]]*)\]\s*(.*)$/i.exec(line.trim());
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
  let para = null, board = null;
  String(text || "").replace(/\r/g, "").split("\n").forEach((line, i) => {
    const c = code(line, fen);
    if (!c) {
      if (!line.trim()) { para = null; return; }
      if (!para) { para = {text: []}; blocks.push(para); }
      para.text.push(line.trim());
      return;
    }
    para = null;
    if (c.bad) { bad.push("Line " + (i + 1) + ": " + c.bad + "."); badLines.push(i + 1); return; }
    if (c.kind === "board") { board = {board: c.board, marks: []}; blocks.push(board); return; }
    if (!board) { bad.push("Line " + (i + 1) + ": put a [board: …] line before this " + c.kind + "."); badLines.push(i + 1); return; }
    board.marks.push(c);
  });
  return {blocks, bad, badLines};
}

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
  let areas = "", arrows = "";
  for (const m of b.marks) {
    const col = COLOURS[m.colour];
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
  const key = b.marks.filter(m => m.key).map(m => {
    const col = COLOURS[m.colour];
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
  return `<figure class="tf-b"><svg viewBox="0 0 8 8" role="img" aria-label="A board for this tip">${defs ? `<defs>${defs}</defs>` : ""}${sq}${co}${areas}${pc}${arrows}</svg>${key ? `<ul class="tf-k">${key}</ul>` : ""}</figure>`;
}

export function tipHtml(text, fen){
  const {blocks} = parse(text, fen);
  return blocks.map(b => b.text ? `<p class="tf-p">${b.text.map(bold).join("<br>")}</p>` : boardSvg(b)).join("");
}

// For the admin page: what the codes came to, or what's wrong with them
export function tipCheck(text, fen){
  const {blocks, bad, badLines} = parse(text, fen);
  if (bad.length) return {ok: false, text: bad.join(" "), lines: badLines};
  const boards = blocks.filter(b => b.board), marks = boards.flatMap(b => b.marks);
  const arrows = marks.filter(m => m.kind === "arrow").length, areas = marks.length - arrows;
  if (!boards.length) return {ok: true, text: "", lines: []};
  const n = (k, w) => k + " " + w + (k === 1 ? "" : "s");
  return {ok: true, lines: [], text: "Codes read fine · " + [n(boards.length, "board"), n(arrows, "arrow"), n(areas, "area")].join(", ")};
}
