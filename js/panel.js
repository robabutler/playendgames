/* playendgames+ – js/panel.js (from v10.10)
   v10.12: the panels slide up as they open (slideIn(), just after hidden comes off) and down however they're closed
   (slideOut(), just after hidden goes on). Hidden is set at once either way, so the clock, focus and Escape never wait
   for the movement; class "going" keeps a closing panel on the screen, and takes any tap meant for it, until it's down.
   No movement with Reduce Motion.
   Drag down to close, for every panel with a bar at the top: the five .pc-sheet panels (js/pcourses.js) and the Tip
   and Study card (js/training.js). Only the heading strip (.ph) drags, so scrolling what's under it can't close it.
   Let go after a quarter of the panel's height, or with a flick, and close() runs (the same as its ✕), sliding it down
   from there; less, or hold() true (something typed that would be lost), and it springs back. Its look: style.css .ph.
   It uses nothing from the app's other files. */
const START = 6;        // px before a touch counts as a drag, so taps on the ✕ still work
const FLICK = .5;       // px a ms
const SLIDE_MS = 200;   // springing back
const IN_MS = 260, OUT_MS = 220;
const still = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

const nowAt = card => new DOMMatrixReadOnly(getComputedStyle(card).transform).m42;   // how far down it is just now
const moving = new WeakMap();   // sheet → its animations: the card's, then the dark area's
function halt(sheet){ (moving.get(sheet) || []).forEach(a => a.cancel()); moving.delete(sheet); sheet.classList.remove("going"); }
// from where it is to y px down, and the dark area to shade; then() if nothing took over
function move(sheet, card, y0, y, bg0, bg, ms, easing, then){
  halt(sheet);
  const a = card.animate([{transform: `translateY(${y0}px)`}, {transform: `translateY(${y}px)`}], {duration: ms, easing, fill: "forwards"});
  const b = sheet.animate([{backgroundColor: bg0}, {backgroundColor: bg}], {duration: ms, easing: "linear", fill: "forwards"});
  moving.set(sheet, [a, b]);
  a.onfinish = () => { if ((moving.get(sheet) || [])[0] === a) then(); };
}
const below = card => Math.ceil(innerHeight - card.getBoundingClientRect().top + nowAt(card));   // px to just off the screen
export function slideIn(sheet, card){
  const back = sheet.classList.contains("going"), y = back ? nowAt(card) : null, bg = back ? getComputedStyle(sheet).backgroundColor : "transparent";
  halt(sheet);
  if (still() || !card.animate) return;
  move(sheet, card, y === null ? below(card) : y, 0, bg, getComputedStyle(sheet).backgroundColor, IN_MS, "cubic-bezier(.2,.8,.3,1)", () => halt(sheet));
}
export function slideOut(sheet, card){
  if (still() || !card.animate) { halt(sheet); return; }
  sheet.classList.add("going");   // on the screen again, still where it was
  const y = nowAt(card), bg = getComputedStyle(sheet).backgroundColor, to = below(card);
  move(sheet, card, y, to, bg, "transparent", OUT_MS, y > 0 ? "ease-out" : "ease-in", () => halt(sheet));
  sheet.classList.add("going");
}
// a second tap on the ✕ or the dark area while it goes down does nothing, and doesn't reach what's underneath
addEventListener("click", e => { if (e.target.closest && e.target.closest(".going")) { e.stopImmediatePropagation(); e.preventDefault(); } }, true);

// sheet: the panel with the dark area; card: the part that moves; both from one selector each
export function dragToClose(sheet, card, close, hold){
  const strip = card.querySelector(".ph");
  let id = null, x0 = 0, y0 = 0, at = 0, dy = 0, on = false, off = false, going = false, seen = [];
  const reset = () => { card.style.transition = card.style.transform = ""; };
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
      on = true; at = nowAt(card);   // v10.12: part-way through opening: carry on from there
      (moving.get(sheet) || []).slice(0, 1).forEach(a => a.cancel());
      card.style.transition = "none";
      try { strip.setPointerCapture(id); } catch (x) {}
    }
    dy = Math.max(0, at + y);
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
    if (shut) { close(); reset(); return; }   // v10.12: close() slides it down from where it is
    const done = () => { going = false; reset(); };
    if (still()) { done(); return; }
    going = true;
    card.style.transition = "transform " + SLIDE_MS + "ms ease-out";
    card.style.transform = "translateY(0)";
    setTimeout(done, SLIDE_MS + 20);
  };
  addEventListener("pointerup", end); addEventListener("pointercancel", end);
}
