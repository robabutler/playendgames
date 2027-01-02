/* playendgames+ – js/guide.js (from v11.0)
   Guides: one-page guides to well-known endgames. This draws a guide, as a web page (guideHtml) and as a printed A4
   landscape sheet with the same words (sheetHtml), for guide.html, the previews on guides-admin.html and the job that
   makes the website's pages and PDFs (tools/guides). Its styles are in guide.css, which has nothing of the app's.

   A guide: {slug, title, subtitle, boxes: [{head, text} × 4], key_word, key_text, position: {id, fen, difficulty},
   courses: up to three {code, name}, others: [{slug, title}]}. A box's text is in the tip format (js/tipfmt.js): a board,
   its arrows and squares, then the words.
   The guides' words, pages and PDFs are not covered by the GPL; this file is. */
import { tipHtml, tipCheck } from "./tipfmt.js";
import { tbSize } from "./tbask.js";
import { kwBoard } from "./keywords.js";
import { qrSvg } from "./qr.js";
import { guideUrl } from "./guideurl.js";
export { guideUrl };

export const BOX_MAX = 250;   // characters a player reads in a box, as the database's guide_length() counts them
export const SITE = "https://playendgames.com";
// v11.3: on the web page, for people who came from Google. The printed sheet has ABOUT
const DAILY = "playendgames+ is a free chess endgame trainer. Play a new daily chess endgame, easy on Monday and hardest on Sunday, or practise chess endgames against the computer. Today’s is free to play, with no account needed.";
export const ABOUT = "playendgames+ is a free chess endgame trainer. Play a new daily chess endgame, or practise chess endgames against the computer from any position.";
export const RIGHTS = "© playendgames+ guides are free to print and share for teaching. Please don’t change or sell them.";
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
// v11.4: a box's board as a position that can be played (js/guideplay.js): one king each, 7 pieces or fewer. Without a side
// to move in its FEN it's White's move
function playable(t, fen){
  const [b, side] = (/^current$/i.test(t) ? String(fen || "") : t).split(/\s+/), f = (b || "") + " " + (side === "b" ? "b" : "w") + " - - 0 1";
  return b && (b.match(/K/g) || []).length === 1 && (b.match(/k/g) || []).length === 1 && tbSize(f) ? f : "";
}
// A box → its board and its words. print: always the slate blue board; the web page has the player's own (v11.1)
function box(b, fen, print){
  const root = document.documentElement, was = root.dataset.board; if (print) delete root.dataset.board;
  let html = ""; try { html = tipHtml(b.text || "", fen); } finally { if (print && was) root.dataset.board = was; }
  const m = /<figure class="tf-b">[\s\S]*?<\/figure>/.exec(html), at = /\[\s*board\s*:\s*([^\]]*)\]/i.exec(b.text || "");
  const pieces = at ? (/^current$/i.test(at[1].trim()) ? String(fen || "") : at[1].trim()).split(" ")[0] : "";
  return {board: m ? m[0].replace(/aria-label="A board for this tip[^"]*"/, () => `aria-label="${esc(says(pieces))}"`) : `<div class="g-none">No board yet</div>`,
    fen: m && at ? playable(at[1].trim(), fen) : "", words: m ? html.replace(m[0], "") : html, head: esc(b.head)};
}
const boxesOf = (g, print) => [0, 1, 2, 3].map(i => box((g.boxes || [])[i] || {}, g.position && g.position.fen, print));
const playUrl = g => SITE + "/" + (g.position && g.position.id ? "?p=" + g.position.id : "");
const keyLine = g => g.key_word ? `Here the key word is <b>${esc(g.key_word)}</b>. ${esc(g.key_text)}` : esc(g.key_text);
const BACK = `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>`;

const SHARE = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="6" cy="12" r="2.6"/><circle cx="17.5" cy="5.5" r="2.6"/><circle cx="17.5" cy="18.5" r="2.6"/><path d="M8.3 10.7l6.9-3.9M8.3 13.3l6.9 3.9"/></svg>`;

/* opts: play(id) and to(slug): other addresses for the links (the test copy, the website's own pages); pdf: a link to a
   PDF file in place of the Print button; home. What's tapped is in js/guidepage.js */
export function guideHtml(g, opts = {}){
  const [a, ...rest] = boxesOf(g), home = opts.home || SITE + "/", url = opts.play ? opts.play(g.position && g.position.id) : playUrl(g);
  // v11.1: the game comes back to this guide, at the button it was started with (js/shared.js)
  const play = at => esc(url + (url.includes("?p=") && g.slug ? "&from=guide&g=" + g.slug + (at ? "&at=" + at : "") : ""));
  const to = opts.to || guideUrl, lv = g.position && LEVELS[g.position.difficulty], courses = g.courses || (g.course ? [g.course] : []);
  const print = opts.pdf ? `<a class="g-print" href="${esc(opts.pdf)}">Print this page (PDF)</a>` : `<button type="button" class="g-print" data-print>Print this page</button>`;
  return `<div class="g-page"><header class="g-top"><a href="${esc(home)}" aria-label="playendgames+ home">${LOGO}</a><a class="g-today" href="${esc(home)}">Today’s endgame</a><a class="g-back" href="${esc(home)}" aria-label="Back" title="Back" hidden>${BACK}</a></header>
<main>
<section class="g-hero"><div class="g-intro"><h1>${esc(g.title)}</h1><p>${esc(g.subtitle)}</p>${lv ? `<p class="g-small">Level: ${lv}</p>` : ""}</div>
<div class="g-play"><h2>${a.head}</h2>${a.board}<a class="g-btn" id="play" href="${play("")}">Play this position</a><p class="g-small g-free">Free, no account needed.</p><div>${a.words}</div></div></section>
<section class="g-steps">${rest.map(b => `<div class="g-step"${b.fen ? ` data-fen="${esc(b.fen)}"` : ""}><h2>${b.head}</h2><div>${b.board}</div><div>${b.words}</div></div>`).join("")}</section>
<p class="g-watch">Stuck? Tap <b>Watch</b> in the game to see a solution played out.</p>
<section class="g-method"><div><h2>Use the +Method</h2><p>${METHOD}</p><p>${keyLine(g)}</p><p>Tap a word to see what it means.</p></div>${kwBoard("l", g.key_word)}</section>
<section class="g-now"><h2>Now play it yourself</h2><p>Try it against the computer, from the same position.</p><a class="g-btn" id="now" href="${play("now")}">Play this position</a><button type="button" class="g-share" data-gshare>${SHARE}Share this guide</button><p class="g-said" role="status"></p>${print}</section>
<section class="g-daily"><h2>A new endgame every day</h2><p>${DAILY}</p><a class="g-btn" href="${esc(home)}">See today’s endgame</a></section>
${courses.length ? `<section class="g-more"><h2>Practise more</h2>${courses.map(c => `<a href="${esc(home + "?c=" + c.code)}">${esc(c.name)}</a>`).join("")}</section>` : ""}
${(g.others || []).length ? `<section class="g-more"><h2>More endgames to learn</h2>${g.others.map(o => `<a href="${esc(to(o.slug))}" data-to="${esc(o.slug)}">${esc(o.title)}</a>`).join("")}</section>` : ""}
</main>
<footer class="g-foot"><p>${RIGHTS}</p></footer></div>`;
}
// The A4 landscape sheet: four boxes, then the +Method, the QR code and about playendgames+
export function sheetHtml(g){
  const id = g.position && g.position.id;
  return `<div class="g-sheet"><div class="s-main"><div class="s-head">${LOGO}<h1>${esc(g.title)}</h1><p>${esc(g.subtitle)}</p></div>
<div class="s-cols">${boxesOf(g, true).map(b => `<div class="s-col">${b.board}<h2>${b.head}</h2>${b.words}</div>`).join("")}</div>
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
