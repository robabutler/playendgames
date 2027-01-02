/* playendgames+ – js/guidesadmin.js (from v11.0): the Guides admin page (guides-admin.html), linked from the admin page.
   The list of guides, and one guide (#g=G1234567, or #new): Edit, Web page and PDF. Save draft keeps it where only admins
   can see it (admin_save_guide); Publish saves it, then copies it to the website (admin_publish_guide), which checks it's
   finished; a change to a published guide doesn't show until it's published again. js/guide.js draws both previews. */
import { load, rest } from "./session.js";
import { guideHtml, sheetHtml, sheetOver, boxCheck, boxLength, slugOf, guideUrl, BOX_MAX } from "./guide.js";
import { printReady } from "./guidepage.js";
import { playBoards } from "./guideplay.js";   // v11.4
import { KEY_WORDS } from "./keywords.js";
import { tipHtml } from "./tipfmt.js";

const $ = s => document.querySelector(s);
const esc = t => String(t == null ? "" : t).replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"})[c]);
const rpc = (fn, body) => rest("rpc/" + fn, {method: "POST", body});
const CHEV = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>`;
const BACK = `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>`;

let guides = [], courses = [], cur = null, view = "edit", openBox = 0, dirty = false, pos = null, posAsk = 0, busy = false, flash = "";
const blank = () => ({id: null, title: "", subtitle: "", slug: "", position_id: "", courses: [], boxes: [{}, {}, {}, {}].map(() => ({head: "", text: ""})), key_word: "", key_text: "", status: "draft", own: false});
const coursesOf = g => g.courses || (g.course ? [g.course] : []);   // v11.1: up to three
const draftOf = g => JSON.stringify([g.title, g.subtitle, g.slug, g.position_id || "", coursesOf(g), g.boxes.map(b => [b.head || "", b.text || ""]), g.key_word || "", g.key_text]);
// A published guide with a saved draft that's different
const behind = g => g.status === "published" && !!g.published && draftOf(g) !== draftOf(Object.assign({}, g.published, {position_id: g.published.position && g.published.position.id}));
const why = e => e && e.status === 401 ? "Your sign-in has run out. Sign in again on the main page, then come back." : (e && (e.details || (e.status < 500 && e.message))) || "Couldn’t do that. Check you’re online and try again.";

async function boot(){
  const out = t => { $("#ga-out").innerHTML = t; $("#ga-out").hidden = false; $("#ga-in").hidden = true; };
  if (!load()) { out(`Sign in with an admin account on the main page first, then come back. <a href="./">Sign in on playendgames+</a>`); return; }
  try {
    const me = await rest("profiles?select=account_type");
    if (!me || !me[0] || me[0].account_type !== "admin") { out("This account isn’t an admin. Only admins can use this page."); return; }
    const [g, c, pc] = await Promise.all([rest("guides?select=*&order=title"), rest("training_courses?select=code,name,status&order=name"),
      rest("rpc/admin_player_courses", {method: "POST", body: {}}).catch(() => [])]);
    guides = g || [];
    courses = (c || []).map(x => ({code: x.code, name: x.name + (x.status === "live" ? "" : " (in development)")}))
      .concat((pc || []).filter(x => x.status === "shared" || x.official).map(x => ({code: x.id, name: x.name + " (player course)"})));
  } catch (e) {
    out(e && e.status === 404 ? "Guides need the v11.0 database change, which isn’t in place here yet." : e && e.status === 401 ? `Your sign-in has run out. <a href="./">Sign in on playendgames+</a>, then come back.` : "Couldn’t load the guides. Check you’re online and reload the page.");
    return;
  }
  $("#ga-out").hidden = true; $("#ga-in").hidden = false;
  route();
}

/* ---------- the list, and going between the two ---------- */
function drawList(){
  $("#ga-list").innerHTML = guides.slice().sort((a, b) => a.title.localeCompare(b.title, "en-GB")).map(g => `<li><a href="#g=${g.id}"><span class="ga-t">${esc(g.title)}</span>
    <span class="ga-s"><span class="pill${g.status === "published" ? " green" : ""}">${g.status === "published" ? "Published" : "Draft"}</span> ${g.id}${behind(g) ? " · Changes not published" : ""}</span></a></li>`).join("")
    || `<li class="ga-none">No guides yet.</li>`;
  $("#ga-msg").textContent = flash; flash = "";
}
let at = "";   // the address shown, to go back to when leaving is cancelled
function route(){
  const h = location.hash;
  if (h === at && cur) return;
  if (cur && dirty) { history.replaceState(null, "", at || "#"); ask("Leave without saving your changes?", "Leave", () => { dirty = false; location.hash = h; if (!h) route(); }); return; }
  const m = /^#g=(G\d{7})$/.exec(h), g = m && guides.find(x => x.id === m[1]);
  at = h; view = "edit"; openBox = 0; pos = null;
  if (g || h === "#new") {
    cur = g ? Object.assign({}, g, {boxes: [0, 1, 2, 3].map(i => Object.assign({head: "", text: ""}, (g.boxes || [])[i])), position_id: g.position_id || "", courses: coursesOf(g).slice(), key_word: g.key_word || "", own: true}) : blank();
    dirty = false; $("#ga-lv").hidden = true; $("#ga-ev").hidden = false; drawGuide(); findPos(); window.scrollTo(0, 0);
  } else { cur = null; at = ""; $("#ga-ev").hidden = true; $("#ga-ev").innerHTML = ""; $("#ga-lv").hidden = false; drawList(); }
}
addEventListener("hashchange", route);
addEventListener("beforeunload", e => { if (dirty) { e.preventDefault(); e.returnValue = ""; } });

/* ---------- one guide ---------- */
const fen = () => pos && pos.fen || "";
const shownGuide = () => ({slug: cur.slug, title: cur.title || "Title", subtitle: cur.subtitle, boxes: cur.boxes, key_word: cur.key_word, key_text: cur.key_text,
  position: pos, courses: cur.courses.map(k => ({code: k, name: (courses.find(c => c.code === k) || {name: k}).name})),
  others: guides.filter(g => g.status === "published" && g.id !== cur.id).map(g => ({slug: g.published.slug, title: g.published.title}))});
// v11.1: the next list shows once the one before is filled; a course chosen in one isn't offered in the others
function coursePicks(){
  return ["Course", "Second course (optional)", "Third course (optional)"].slice(0, cur.courses.length + 1).map((t, i) => `<label class="f">${t}<select name="course${i}"><option value="">None</option>${
    courses.filter(c => c.code === cur.courses[i] || !cur.courses.includes(c.code)).map(c => `<option value="${c.code}"${c.code === cur.courses[i] ? " selected" : ""}>${esc(c.name)}</option>`).join("")}</select></label>`).join("");
}
function drawGuide(){
  const live = cur.status === "published";
  $("#ga-ev").innerHTML = `
  <div class="ga-eh"><button type="button" class="gear" id="g-back" aria-label="All guides" title="All guides">${BACK}</button>
    <div class="tt"><span class="code">${cur.id || "New guide"}</span><h1 id="g-h"></h1></div><span class="adm-tag">ADMIN</span></div>
  <p class="ga-st"><span class="pill${live ? " green" : ""}">${live ? "Published" : "Draft"}</span><span id="g-st"></span></p>
  <div class="seg2 ga-seg" role="group" aria-label="View" id="g-view">${[["edit", "Edit"], ["web", "Web page"], ["pdf", "PDF"]].map(([v, t]) => `<button type="button" data-v="${v}" aria-pressed="${view === v}">${t}</button>`).join("")}</div>
  <div class="ask" id="g-ask" role="alertdialog" aria-labelledby="g-ask-t" hidden><span id="g-ask-t"></span><button type="button" class="btn2 yes" id="g-yes"></button><button type="button" class="btn2" id="g-no">Cancel</button></div>
  <form id="g-fm" novalidate>
  <section class="card" aria-labelledby="h-d"><h2 id="h-d">Details</h2>
    <label class="f">Title<textarea name="title" rows="2" maxlength="80" placeholder="e.g. The Lucena position: how to build a bridge">${esc(cur.title)}</textarea></label>
    <label class="f">Subtitle<textarea name="subtitle" rows="3" maxlength="200" placeholder="One or two sentences. Google may show this too">${esc(cur.subtitle)}</textarea></label>
    <label class="f">Web address<span class="ga-url">playendgames.com/guides/</span><input name="slug" maxlength="60" value="${esc(cur.slug)}" autocapitalize="none" autocorrect="off" spellcheck="false"${cur.first_published_at ? " readonly" : ""}>
      <span class="hint">${cur.first_published_at ? "Fixed, as the guide has been published." : "Made from the title. Fixed once published, so links don’t break."}</span></label></section>
  <section class="card" aria-labelledby="h-l"><h2 id="h-l">Links</h2>
    <label class="f">Training position<input name="position_id" maxlength="8" value="${esc(cur.position_id)}" placeholder="e.g. T5799893" autocapitalize="characters" autocorrect="off" spellcheck="false"><span class="hint" id="g-pos" aria-live="polite"></span></label>
    <div class="ga-crs" id="g-crs">${coursePicks()}</div><span class="hint">Practise more lists them in this order, and the guide shows on each course’s screen.</span></section>
  <h2 class="ga-h">The four boxes</h2>
  ${cur.boxes.map((b, i) => `<section class="card ga-box" data-box="${i}"><button type="button" class="ga-bh" aria-expanded="${openBox === i}"><span class="ga-mini"></span><span class="ga-bt"><span>Box ${i + 1}</span><b></b><small></small></span>${CHEV}</button>
    <div class="ga-bd"${openBox === i ? "" : " hidden"}>
      <label class="f">Heading<input data-k="head" maxlength="40" value="${esc(b.head)}"></label>
      <div class="tbar" role="toolbar" aria-label="Add to box ${i + 1}"><button type="button" class="b" data-ins="bold" aria-label="Bold">B</button><button type="button" data-ins="board">Board</button><button type="button" data-ins="arrow">Arrow</button><button type="button" data-ins="dotted">Dotted</button><button type="button" data-ins="square">Area</button></div>
      <label class="f">Board and text<textarea data-k="text" rows="8" maxlength="1000" placeholder="[board: current]">${esc(b.text)}</textarea></label>
      <p class="tcheck" aria-live="polite"></p><div class="ga-prev"></div></div></section>`).join("")}
  <section class="card" aria-labelledby="h-k"><h2 id="h-k" class="asis">+Method key word</h2>
    <div class="ga-kw" role="group" aria-label="Key word">${KEY_WORDS.map(w => `<button type="button" data-kw="${w.word}" aria-pressed="${cur.key_word === w.word}">${w.word}</button>`).join("")}</div>
    <label class="f">Why this word<textarea name="key_text" rows="3" maxlength="160">${esc(cur.key_text)}</textarea><span class="hint" id="g-kw"></span></label></section>
  <section class="card" aria-labelledby="h-g"><h2 id="h-g">In Google</h2><div class="ga-goo"><span id="g-g1"></span><b id="g-g2"></b><span id="g-g3"></span></div><span class="hint">Filled in from the title and subtitle. Google may choose its own wording.</span></section>
  </form>
  <div id="g-web" hidden><p class="ga-note">The web page, as it will look when published.</p><div class="ga-web"></div></div>
  <div id="g-pdf" hidden><p class="tcheck" id="g-fit"></p><div class="ga-pdf"></div><button type="button" class="btn2 ga-w" id="g-print">Print or save as a PDF</button></div>
  <p class="msg" id="g-msg" aria-live="polite"></p>
  <div class="ga-btns"><button type="button" class="btn2" id="g-save">Save draft</button><button type="button" class="btn2 main" id="g-pub">Publish</button></div>
  <p class="ga-note" id="g-link"></p>
  <div class="ga-btns ga-min">${live ? `<button type="button" class="btn2" id="g-off">Take off the website</button>` : cur.id ? `<button type="button" class="btn2 ga-del" id="g-del">Delete</button>` : ""}</div>`;
  paint(); showView();
  if (flash) { msg(flash, "good"); flash = ""; }
}
function msg(t, kind){ const m = $("#g-msg"); if (m) { m.textContent = t; m.className = "msg" + (kind ? " " + kind : ""); } }
function ask(t, yes, then){
  const b = $("#g-ask"); $("#g-ask-t").textContent = t; $("#g-yes").textContent = yes; b.hidden = false; b.then = then; $("#g-yes").focus(); b.scrollIntoView({block: "center"});
}
// The parts that follow what's typed
function paint(){
  const s = shownGuide(), live = cur.status === "published";
  $("#g-h").textContent = cur.title.split(":")[0] || "New guide";
  $("#g-st").textContent = dirty ? "Not saved" : !live ? "Not on the website yet" : behind(cur) ? "Changes not published" : "On the website";
  $("#g-g1").textContent = "playendgames.com › guides › " + (cur.slug || "…"); $("#g-g2").textContent = cur.title || "Title"; $("#g-g3").textContent = cur.subtitle;
  $("#g-kw").textContent = cur.key_word ? `Starts with “Here the key word is ${cur.key_word}.”` : "Choose a key word above.";
  $("#g-link").innerHTML = live && !dirty ? `<a href="${esc(guideUrl(cur.published.slug))}" target="_blank" rel="noopener">Open the published guide</a>` : "";
  document.querySelectorAll(".ga-box").forEach((el, i) => {
    const b = cur.boxes[i], c = boxCheck(b.text, fen()), n = boxLength(b.text), html = tipHtml(b.text, fen()), fig = /<figure class="tf-b">[\s\S]*?<\/figure>/.exec(html);
    el.classList.toggle("bad", !c.ok);
    el.querySelector(".ga-bt b").textContent = b.head || "No heading yet"; el.querySelector(".ga-bt small").textContent = n + " of " + BOX_MAX + " characters";
    el.querySelector(".ga-mini").innerHTML = fig ? fig[0].replace(/<ul[\s\S]*<\/ul>/, "").replace(/role="img" aria-label="[^"]*"/, 'aria-hidden="true"') : "";
    const t = el.querySelector(".tcheck"); t.textContent = c.text; t.classList.toggle("bad", !c.ok);
    el.querySelector(".ga-prev").innerHTML = fig ? fig[0] : "";
  });
  if (view === "web") $("#g-web .ga-web").innerHTML = guideHtml(s, {home: "./", play: id => id ? "./?p=" + id : "./", to: guideUrl}), playBoards($("#g-web .ga-web"));
  if (view === "pdf") drawSheet(s);
}
function drawSheet(s){
  const box = $("#g-pdf .ga-pdf"); box.innerHTML = sheetHtml(s);
  const sh = box.firstElementChild, over = sheetOver(sh), f = $("#g-fit"), k = box.clientWidth / sh.offsetWidth;
  sh.style.transformOrigin = "0 0"; sh.style.transform = "scale(" + k + ")"; box.style.height = sh.offsetHeight * k + "px";
  f.classList.toggle("bad", !!over.length);
  f.textContent = over.length ? "Doesn’t fit on one page: shorten " + over.map(x => x === "side" ? "why this key word" : "box " + x).join(" and ") + "." : "Fits on one A4 page";
  $("#g-sheet").innerHTML = sheetHtml(s);   // what's printed
}
// Measured out of sight, for Publish
function fitNow(){
  const d = document.createElement("div"); d.style.cssText = "position:absolute;left:-9999px;top:0"; d.innerHTML = sheetHtml(shownGuide()); document.body.append(d);
  const over = sheetOver(d.firstElementChild); d.remove(); return over;
}
function showView(){
  $("#g-fm").hidden = view !== "edit"; $("#g-web").hidden = view !== "web"; $("#g-pdf").hidden = view !== "pdf";
  document.querySelectorAll("#g-view button").forEach(b => b.setAttribute("aria-pressed", b.dataset.v === view));
  if (view !== "edit") paint();
}
function changed(){ dirty = true; msg(""); paint(); }
// The position's title under its code, and its pieces for [board: current]
async function findPos(){
  const code = cur.position_id.trim().toUpperCase(), h = $("#g-pos"), n = ++posAsk, g = cur;
  const say = (t, c) => { h.textContent = t; h.className = "hint" + (c ? " " + c : ""); };
  if (!/^[TD]\d{7}$/.test(code)) { pos = null; say(code ? "A code is T (or D for a past daily) and 7 digits." : "The Play button and QR code open this.", code ? "bad" : ""); paint(); return; }
  say("Looking…");
  try {
    const r = await rest("positions?select=id,title,fen,difficulty&id=eq." + code);
    if (n !== posAsk || cur !== g) return;
    pos = r && r[0] || null; say(pos ? (pos.title || pos.id) + ". The Play button and QR code open this." : "There’s no position with that code.", pos ? "good" : "bad");
  } catch (e) { if (n !== posAsk || cur !== g) return; pos = null; say("Couldn’t look it up. Check you’re online.", "bad"); }
  paint();
}
async function save(){
  const g = {title: cur.title, subtitle: cur.subtitle, slug: cur.slug, position_id: cur.position_id.trim().toUpperCase(), course: cur.courses[0] || "", courses: cur.courses, boxes: cur.boxes, key_word: cur.key_word, key_text: cur.key_text};
  const r = await rpc("admin_save_guide", {p_id: cur.id || "", p_guide: g});
  took(r);
  return r;
}
function took(r){   // a row back from the database
  guides = guides.filter(x => x.id !== r.id).concat(r); dirty = false;
  const keep = {view, openBox};
  cur = Object.assign({}, r, {position_id: r.position_id || "", courses: coursesOf(r).slice(), key_word: r.key_word || "", own: true});
  ({view, openBox} = keep); at = "#g=" + r.id; history.replaceState(null, "", at);
}
async function act(what, then){
  if (busy) return; busy = true;
  document.querySelectorAll(".ga-btns button").forEach(b => { b.disabled = true; }); msg(what);
  const y = scrollY;
  try { const t = await then(); if (cur && t) { flash = t; drawGuide(); findPos(); window.scrollTo(0, y); } }
  catch (e) { msg(why(e), "bad"); paint(); }
  finally { busy = false; document.querySelectorAll(".ga-btns button").forEach(b => { b.disabled = false; }); }
}
const doSave = () => act("Saving…", async () => { await save(); return cur.status === "published" ? "Draft saved. The website still has the last published version." : "Draft saved. Only admins can see it."; });
function doPublish(){
  const bad = cur.boxes.findIndex(b => !boxCheck(b.text, fen()).ok);
  if (bad >= 0) { view = "edit"; openBox = bad; drawGuide(); findPos(); msg("Box " + (bad + 1) + " needs a look before it can be published.", "bad"); return; }
  const over = fitNow();
  if (over.length) { view = "pdf"; showView(); msg("It doesn’t fit on one page yet, so it can’t be published.", "bad"); return; }
  act("Publishing…", async () => { await save(); took(await rpc("admin_publish_guide", {p_id: cur.id, p_on: true})); return "Published."; });
}

/* ---------- taps and typing ---------- */
const INS = {board: "[board: current]", arrow: "[arrow: e2-e4 green]", dotted: "[arrow: e7-e5 orange dotted]", square: "[square: e4 orange]"};
function insert(ta, kind){
  const v = ta.value, a = ta.selectionStart, b = ta.selectionEnd; let t, s, e;
  if (kind === "bold") { const w = v.slice(a, b) || "words"; t = v.slice(0, a) + "**" + w + "**" + v.slice(b); s = a + 2; e = s + w.length; }
  else { const from = v.lastIndexOf("\n", a - 1) + 1; t = v.slice(0, from) + INS[kind] + "\n" + v.slice(from); s = from + INS[kind].indexOf(":") + 2; e = from + INS[kind].length - 1; }
  if (t.length > 1000) return;
  ta.value = t; ta.focus(); ta.setSelectionRange(s, e); ta.dispatchEvent(new Event("input", {bubbles: true}));
}
const ev = $("#ga-ev");
ev.addEventListener("input", e => {
  const t = e.target, box = t.closest(".ga-box");
  if (box && t.dataset.k) cur.boxes[+box.dataset.box][t.dataset.k] = t.value;
  else if (/^course\d$/.test(t.name)) {
    cur.courses[+t.name.slice(6)] = t.value; cur.courses = cur.courses.filter(Boolean);
    $("#g-crs").innerHTML = coursePicks(); const s = ev.querySelector(`[name="${t.name}"]`); if (s) s.focus();
  }
  else if (!t.name) return;
  else {
    const follow = t.name === "title" && !cur.first_published_at && cur.slug === slugOf(cur.title);
    cur[t.name] = t.name === "slug" ? t.value.toLowerCase().replace(/[^a-z0-9-]+/g, "-") : t.value;
    if (t.name === "slug" && t.value !== cur.slug) t.value = cur.slug;
    if (follow) { cur.slug = slugOf(cur.title); ev.querySelector('[name="slug"]').value = cur.slug; }
    if (t.name === "position_id") { cur.position_id = cur.position_id.toUpperCase(); if (t.value !== cur.position_id) { const c = t.selectionStart; t.value = cur.position_id; t.setSelectionRange(c, c); } dirty = true; findPos(); return; }
  }
  changed();
});
ev.addEventListener("submit", e => e.preventDefault());
ev.addEventListener("click", e => {
  if (e.target.closest(".g-back,.g-today,.g-daily a")) { e.preventDefault(); return; }   // the previews: it does nothing here
  if (e.target.closest(".kw,.g-step")) return;   // … and the +Method board turns over, as on the web page
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.v) { view = b.dataset.v; showView(); return; }
  if (b.dataset.kw) { cur.key_word = b.dataset.kw; ev.querySelectorAll("[data-kw]").forEach(x => x.setAttribute("aria-pressed", x === b)); changed(); return; }
  if (b.dataset.ins) { insert(b.closest(".ga-box").querySelector("textarea"), b.dataset.ins); return; }
  if (b.classList.contains("ga-bh")) {
    const i = +b.closest(".ga-box").dataset.box; openBox = openBox === i ? -1 : i;
    ev.querySelectorAll(".ga-box").forEach((x, n) => { x.querySelector(".ga-bd").hidden = n !== openBox; x.querySelector(".ga-bh").setAttribute("aria-expanded", n === openBox); }); return;
  }
  const id = b.id;
  if (id === "g-back") location.hash = "";
  else if (id === "g-save") doSave();
  else if (id === "g-pub") doPublish();
  else if (id === "g-print" || b.dataset.print !== undefined) { if (!$("#g-sheet").innerHTML || view === "web") $("#g-sheet").innerHTML = sheetHtml(shownGuide()); print(); }
  else if (id === "g-no") $("#g-ask").hidden = true;
  else if (id === "g-yes") { const f = $("#g-ask").then; $("#g-ask").hidden = true; f(); }
  else if (id === "g-off") ask("Take this guide off the website? The draft stays.", "Take it off", () => act("Taking it off…", async () => { took(await rpc("admin_publish_guide", {p_id: cur.id, p_on: false})); return "Off the website."; }));
  else if (id === "g-del") ask("Delete this guide? This can’t be undone.", "Delete", () => act("Deleting…", async () => { const g = cur; await rpc("admin_delete_guide", {p_id: g.id}); guides = guides.filter(x => x.id !== g.id); dirty = false; flash = "Deleted " + g.title + "."; location.hash = ""; return ""; }));
});
addEventListener("resize", () => { if (cur && view === "pdf") paint(); });
printReady();
boot();
