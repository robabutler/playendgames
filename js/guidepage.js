/* playendgames+ – js/guidepage.js (from v11.1)
   What a guide's web page does when it's tapped: the back arrow, the other guides and printing. guide.html uses it, and so
   do the guides' own site's pages (tools/guides), which are on the same website. The +Method board's taps are js/keywords.js. */
import { guideBack, guideFrom, guideOpened, guideUrl } from "./guideurl.js";
import { playBoards } from "./guideplay.js";   // v11.4
import "./keywords.js";

/* iPhone and iPad always print on an upright page with margins of their own, whatever the page asks for, so there the
   sheet is turned on its side and made to fit (guide.css, .g-ios). Once Publish makes the PDFs this isn't needed */
export function printReady(){
  if (!/iP(hone|ad|od)/.test(navigator.userAgent) && !(/Mac/.test(navigator.platform) && navigator.maxTouchPoints > 1)) return;
  document.documentElement.classList.add("g-ios");
  const s = document.createElement("style"); s.textContent = "@page{size:A4 portrait;margin:0}"; document.head.append(s);
}
// v11.3: the guide's plain address, by the phone's own share screen; without one it's copied
async function share(slug, say){
  const url = new URL(guideUrl(slug), location.href).href, title = document.querySelector(".g-page h1").textContent;
  say.textContent = "";
  if (navigator.share) { try { await navigator.share({title, url}); return; } catch (e) { if (e && e.name === "AbortError") return; } }
  try { await navigator.clipboard.writeText(url); say.textContent = "Link copied"; } catch (e) { say.textContent = url; }
}
export function guidePage(slug, home){
  const page = document.querySelector(".g-page");
  // v11.3: a back arrow if it was opened from a course or another guide; from Google, a QR code or a shared link, Today's endgame
  const from = guideFrom(slug); page.querySelector(".g-back").hidden = !from; page.querySelector(".g-today").hidden = from;
  page.addEventListener("click", e => {
    const a = e.target.closest("a"), plain = !e.metaKey && !e.ctrlKey && !e.shiftKey;
    if (e.target.closest("[data-gshare]")) share(slug, page.querySelector(".g-said"));
    else if (e.target.closest("[data-print]")) print();
    else if (a && a.matches(".g-back") && plain) { e.preventDefault(); location.href = guideBack(slug, home); }
    else if (a && a.dataset.to && plain) guideOpened(a.dataset.to, {g: slug});
  });
  printReady();
  playBoards(page);
  // Back from a game: at the Play button it was started with
  const at = /^#(play|now)$/.exec(location.hash), b = at && document.getElementById(at[1]);
  if (b) {
    try { history.replaceState(null, "", location.pathname + location.search); } catch (e) {}
    b.scrollIntoView({block: "center"}); b.focus({preventScroll: true});
    b.classList.add("g-quiet");   // v11.3: no ring round it, until a key is used
    addEventListener("keydown", () => b.classList.remove("g-quiet"), {once: true});
  }
}
// The guides' own site: the page is already drawn
const own = typeof document !== "undefined" && document.body && document.body.dataset.guide;
if (own) guidePage(own, "/");
