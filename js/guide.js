/* playendgames+ – js/guide.js (from v11.0)
   Guides: one-page guides to well-known endgames. This draws a guide, as a web page (guideHtml) and as a printed A4
   landscape sheet with the same words (sheetHtml), for guide.html, the previews on guides-admin.html and the job that
   makes the website's pages and PDFs (tools/guides). Its styles are in guide.css, which has nothing of the app's.

   A guide: {slug, title, subtitle, boxes: [{head, text} × 4], key_word, key_text, position: {id, fen, difficulty},
   course: {code, name} or null, others: [{slug, title}]}. A box's text is in the tip format (js/tipfmt.js): a board,
   its arrows and squares, then the words.
   The guides' words, pages and PDFs are not covered by the GPL; this file is. */
import { tipHtml, tipCheck } from "./tipfmt.js";
import { kwIcon, KEY_WORDS } from "./keywords.js";
import { qrSvg } from "./qr.js";
import { guideUrl } from "./guideurl.js";
export { guideUrl };

export const BOX_MAX = 250;   // characters a player reads in a box, as the database's guide_length() counts them
export const SITE = "https://playendgames.com";
export const ABOUT = "playendgames+ is a free chess endgame trainer. Play a new daily chess endgame, or practise chess endgames against the computer from any position.";
export const RIGHTS = "© playendgames+. Free to print and share for teaching. Please don’t change or sell it.";
const METHOD = "The playendgames+ approach to any endgame. Always start with <b>Evaluate</b>, then consider the other four words to find the best way forward.";
const LEVELS = {beginner: "Beginner", intermediate: "Intermediate", master: "Master", grandmaster: "Grandmaster"};

const esc = t => String(t == null ? "" : t).replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"})[c]);
export const slugOf = t => String(t || "").split(":")[0].toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f’']/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").replace(/^(the|a)-(?=.)/, "").slice(0, 60).replace(/-+$/, "");
export const boxLength = t => String(t || "").replace(/\*\*/g, "").replace(/\[[^\]]*\]/g, "").replace(/\s+/g, " ").trim().length;
export function boxCheck(text, fen){   // {ok, text}: as the tip box's check, and what a guide's box needs
  if (/\[\s*(study|show\s+more)\s*\]/i.test(text || "")) return {ok: false, text: "[study] and [show more] are for tips: take them out."};
  const c = tipCheck(text, fen);
  if (!c.ok) return {ok: false, text: c.text};
  const n = boxLength(text);
  if (n > BOX_MAX) return {ok: false, text: "Too long: shorten it by " + (n - BOX_MAX) + "."};
  return {ok: true, text: c.text};
}

const LOGO = `<span class="g-logo">play<b>endgames</b><i>+</i></span>`;
const ROW = {p: "pawn", n: "knight", b: "bishop", r: "rook", q: "queen", k: "king"};
// What's on a board, in words, for screen readers and Google
function says(board){
  const w = [], b = [];
  board.split("/").forEach((row, r) => { let f = 0; for (const ch of row) { if (/\d/.test(ch)) { f += +ch; continue; } (ch === ch.toUpperCase() ? w : b).push(ROW[ch.toLowerCase()] + " " + "abcdefgh"[f] + (8 - r)); f++; } });
  const by = l => l.sort((x, y) => "kqrbnp".indexOf(x[0] === "k" && x[1] === "n" ? "n" : x[0]) - "kqrbnp".indexOf(y[0] === "k" && y[1] === "n" ? "n" : y[0])).join(", ");
  return "White: " + by(w) + ". Black: " + by(b) + ".";
}
// A box → its board and its words. Boards are always slate blue here, whatever this player has chosen for the app
function box(b, fen){
  const root = document.documentElement, was = root.dataset.board; delete root.dataset.board;
  let html = ""; try { html = tipHtml(b.text || "", fen); } finally { if (was) root.dataset.board = was; }
  const m = /<figure class="tf-b">[\s\S]*?<\/figure>/.exec(html), at = /\[\s*board\s*:\s*([^\]]*)\]/i.exec(b.text || "");
  const pieces = at ? (/^current$/i.test(at[1].trim()) ? String(fen || "") : at[1].trim()).split(" ")[0] : "";
  return {board: m ? m[0].replace(/aria-label="A board for this tip[^"]*"/, () => `aria-label="${esc(says(pieces))}"`) : `<div class="g-none">No board yet</div>`,
    words: m ? html.replace(m[0], "") : html, head: esc(b.head)};
}
const boxesOf = g => [0, 1, 2, 3].map(i => box((g.boxes || [])[i] || {}, g.position && g.position.fen));
const playUrl = g => SITE + "/" + (g.position && g.position.id ? "?p=" + g.position.id : "");
const keyLine = g => g.key_word ? `Here the key word is <b>${esc(g.key_word)}</b>. ${esc(g.key_text)}` : esc(g.key_text);
const methodBoard = word => `<div class="g-kw" role="img" aria-label="The +Method: ${KEY_WORDS.map(w => w.word).join(", ")}">${Array.from({length: 9}, (_, i) => {
  const w = KEY_WORDS.find(x => x.at === i); return w ? `<div${w.word === word ? ' class="on"' : ""}>${kwIcon(w.word, 26)}<b>${w.word}</b></div>` : "<div class=\"d\"></div>"; }).join("")}</div>`;

/* opts: play(id) and to(slug): other addresses for the links (the test copy, the website's own pages); pdf: a link to a
   PDF file in place of the Print button; home */
export function guideHtml(g, opts = {}){
  const [a, ...rest] = boxesOf(g), play = opts.play ? opts.play(g.position && g.position.id) : playUrl(g), home = opts.home || SITE + "/";
  const to = opts.to || guideUrl, lv = g.position && LEVELS[g.position.difficulty];
  const print = opts.pdf ? `<a class="g-print" href="${esc(opts.pdf)}">Print this page (PDF)</a>` : `<button type="button" class="g-print" data-print>Print this page</button>`;
  return `<div class="g-page"><header class="g-top"><a href="${esc(home)}" aria-label="playendgames+ home">${LOGO}</a><a class="g-today" href="${esc(home)}">Today’s endgame</a></header>
<main>
<section class="g-hero"><div class="g-intro"><h1>${esc(g.title)}</h1><p>${esc(g.subtitle)}</p>${lv ? `<p class="g-small">Level: ${lv}</p>` : ""}</div>
<div class="g-play">${a.board}<a class="g-btn" href="${esc(play)}">Play this position</a><p class="g-small">Free, no account needed.</p></div></section>
<section class="g-first"><h2>${a.head}</h2>${a.words}</section>
<section class="g-steps">${rest.map(b => `<div class="g-step">${b.board}<h2>${b.head}</h2>${b.words}</div>`).join("")}</section>
<p class="g-watch">Stuck? Tap <b>Watch</b> in the game to see a solution played out.</p>
<section class="g-method"><div><h2>Use the +Method</h2><p>${METHOD}</p><p>${keyLine(g)}</p></div>${methodBoard(g.key_word)}</section>
<section class="g-now"><h2>Now play it yourself</h2><p>${ABOUT}</p><a class="g-btn" href="${esc(play)}">Play this position</a>${print}</section>
${g.course ? `<section class="g-more"><h2>Practise more</h2><a href="${esc(home + "?c=" + g.course.code)}">${esc(g.course.name)}</a></section>` : ""}
${(g.others || []).length ? `<section class="g-more"><h2>More endgames to learn</h2>${g.others.map(o => `<a href="${esc(to(o.slug))}">${esc(o.title)}</a>`).join("")}</section>` : ""}
</main>
<footer class="g-foot"><p>${RIGHTS}</p><p>Chess pieces by Colin M.L. Burnett (BSD licence). Key word icons by Tabler Icons (MIT licence).</p></footer></div>`;
}
// The A4 landscape sheet: four boxes, then the +Method, the QR code and about playendgames+
export function sheetHtml(g){
  const id = g.position && g.position.id;
  return `<div class="g-sheet"><div class="s-main"><div class="s-head">${LOGO}<h1>${esc(g.title)}</h1><p>${esc(g.subtitle)}</p></div>
<div class="s-cols">${boxesOf(g).map(b => `<div class="s-col">${b.board}<h2>${b.head}</h2>${b.words}</div>`).join("")}</div>
<p class="s-rights">${RIGHTS} Chess pieces by Colin M.L. Burnett (BSD licence).</p></div>
<div class="s-side"><div><h2>Use the +Method</h2><p>${METHOD}</p><p>${keyLine(g)}</p></div>
<div class="s-qr">${id ? qrSvg(playUrl(g), "QR code that opens this position on playendgames.com") : `<div class="g-none">No position yet</div>`}<p><b>Scan to play it</b> or watch a solution</p></div>
<div class="s-about"><p>${ABOUT}</p><b>playendgames.com</b></div></div></div>`;
}
// What doesn't fit on a drawn sheet: [] when it all does. Boxes are 1 to 4, "side" is the right-hand column
export function sheetOver(sheet){
  const end = el => el.getBoundingClientRect().bottom, out = [], lim = end(sheet.querySelector(".s-rights")) - sheet.querySelector(".s-rights").getBoundingClientRect().height;
  sheet.querySelectorAll(".s-col").forEach((c, i) => { if (end(c.lastElementChild) > lim + 1) out.push(i + 1); });
  const side = sheet.querySelector(".s-side"); if (side.scrollHeight > side.clientHeight + 1) out.push("side");
  return out;
}
