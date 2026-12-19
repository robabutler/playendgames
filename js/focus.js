/* playendgames+ – js/focus.js (from v6.19)
   Handing focus back when a screen closes. On iPhone, Safari treats a scripted focus() as keyboard
   focus and draws the ring, so after a tap the button that opened a screen showed a ring once the
   screen closed. Keyboard use (Tab, Enter, Space, Escape) is tracked; a tap or click clears it.
   returnFocus(el): with keyboard use, focus el (no scrolling) as before; after a tap, blur whatever
   has focus and leave focus alone. */
let keys = false;
document.addEventListener("keydown", e => { if (["Tab", "Enter", " ", "Escape"].includes(e.key)) keys = true; }, true);
document.addEventListener("pointerdown", () => { keys = false; }, true);
export const usingKeys = () => keys;
export function returnFocus(el){
  if (keys) { if (el && el.focus) el.focus({preventScroll: true}); return; }
  const a = document.activeElement;
  if (a && a !== document.body && a.blur) a.blur();
}
