/* playendgames+ – js/guidepage.js (from v11.1)
   What a guide's web page does when it's tapped: the back arrow, the other guides and printing. guide.html uses it, and so
   do the guides' own site's pages (tools/guides), which are on the same website. The +Method board's taps are js/keywords.js. */
import { guideBack, guideOpened } from "./guideurl.js";
import "./keywords.js";

/* iPhone and iPad always print on an upright page with margins of their own, whatever the page asks for, so there the
   sheet is turned on its side and made to fit (guide.css, .g-ios). Once Publish makes the PDFs this isn't needed */
export function printReady(){
  if (!/iP(hone|ad|od)/.test(navigator.userAgent) && !(/Mac/.test(navigator.platform) && navigator.maxTouchPoints > 1)) return;
  document.documentElement.classList.add("g-ios");
  const s = document.createElement("style"); s.textContent = "@page{size:A4 portrait;margin:0}"; document.head.append(s);
}
export function guidePage(slug, home){
  const page = document.querySelector(".g-page");
  page.addEventListener("click", e => {
    const a = e.target.closest("a"), plain = !e.metaKey && !e.ctrlKey && !e.shiftKey;
    if (e.target.closest("[data-print]")) print();
    else if (a && a.matches(".g-back") && plain) { e.preventDefault(); location.href = guideBack(slug, home); }
    else if (a && a.dataset.to && plain) guideOpened(a.dataset.to, {g: slug});
  });
  printReady();
  // Back from a game: at the Play button it was started with
  const at = /^#(play|now)$/.exec(location.hash), b = at && document.getElementById(at[1]);
  if (b) {
    try { history.replaceState(null, "", location.pathname + location.search); } catch (e) {}
    b.scrollIntoView({block: "center"}); b.focus({preventScroll: true});
  }
}
// The guides' own site: the page is already drawn
const own = typeof document !== "undefined" && document.body && document.body.dataset.guide;
if (own) guidePage(own, "/");
