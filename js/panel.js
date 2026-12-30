/* playendgames+ – js/panel.js (from v10.10)
   Drag down to close, for every panel with a bar at the top: the five .pc-sheet panels (js/pcourses.js) and the Tip
   and Study card (js/training.js). Only the heading strip (.ph) drags, so scrolling what's under it can't close it.
   Let go after a quarter of the panel's height, or with a flick, and it slides away and close() runs (the same as its
   ✕); less, or hold() true (something typed that would be lost), and it springs back. Its look: style.css .ph.
   It uses nothing from the app's other files. */
const START = 6;        // px before a touch counts as a drag, so taps on the ✕ still work
const FLICK = .5;       // px a ms
const SLIDE_MS = 200;
const still = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

// sheet: the panel with the dark area; card: the part that moves; both from one selector each
export function dragToClose(sheet, card, close, hold){
  const strip = card.querySelector(".ph");
  let id = null, x0 = 0, y0 = 0, dy = 0, on = false, off = false, going = false, seen = [];
  const reset = () => { card.style.transition = card.style.transform = sheet.style.transition = sheet.style.backgroundColor = ""; };
  strip.addEventListener("pointerdown", e => {
    if (id !== null || going || e.button || sheet.hidden) return;
    id = e.pointerId; x0 = e.clientX; y0 = e.clientY; dy = 0; on = off = false; seen = [];
  });
  addEventListener("pointermove", e => {
    if (e.pointerId !== id || off) return;
    if (sheet.hidden) { id = null; reset(); return; }
    const x = e.clientX - x0, y = e.clientY - y0;
    if (!on) {
      if (Math.hypot(x, y) < START) return;
      if (y < Math.abs(x)) { off = true; return; }   // sideways or up: not a drag
      on = true; card.style.transition = "none";
      try { strip.setPointerCapture(id); } catch (x) {}
    }
    dy = Math.max(0, y);
    seen.push([e.timeStamp, dy]); seen = seen.filter(p => e.timeStamp - p[0] < 100);
    card.style.transform = "translateY(" + dy + "px)";
  });
  const end = e => {
    if (e.pointerId !== id) return;
    id = null; if (!on && !off) return;
    // the click that follows a drag (or a mouse let go over the dark area) is neither the ✕'s nor the dark area's
    const eat = c => { c.stopPropagation(); c.preventDefault(); };
    addEventListener("click", eat, {capture: true, once: true}); setTimeout(() => removeEventListener("click", eat, true), 50);
    if (off) return;
    on = false;
    if (sheet.hidden) { reset(); return; }
    const a = seen[0], fast = a && e.timeStamp - seen[seen.length - 1][0] < 60 && e.timeStamp > a[0] ? (dy - a[1]) / (e.timeStamp - a[0]) : 0;
    const shut = e.type === "pointerup" && (dy > card.offsetHeight / 4 || (fast > FLICK && dy > 20)) && !(hold && hold());
    const done = () => { going = false; reset(); if (shut && !sheet.hidden) close(); };
    if (still()) { done(); return; }
    going = true;
    card.style.transition = "transform " + SLIDE_MS + "ms ease-out";
    if (shut) { sheet.style.transition = "background-color " + SLIDE_MS + "ms"; sheet.style.backgroundColor = "transparent"; }
    card.style.transform = shut ? "translateY(" + Math.ceil(dy + innerHeight - card.getBoundingClientRect().top) + "px)" : "translateY(0)";
    setTimeout(done, SLIDE_MS + 20);
  };
  addEventListener("pointerup", end); addEventListener("pointercancel", end);
}
