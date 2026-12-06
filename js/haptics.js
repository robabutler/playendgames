/* playendgames+ – js/haptics.js
   A short buzz on the phone (from v4.4), used by the clock's time warnings.
   One of the app's script files (modules): it uses nothing from the others.

   Android phones (Chrome and others) use the Vibration API, navigator.vibrate.
   iPhone Safari has no Vibration API. From iOS 18 it gives a small tap when a
   switch-style checkbox (<input type="checkbox" switch>) is toggled, so on an iPhone
   we toggle a hidden one. iPhones with an older iOS, desktops, and phones on silent
   with system haptics turned off simply feel nothing; nothing else changes.
   Set HAPTICS to false to switch all buzzes off. */

export const HAPTICS = true;

let sw = null;   // the hidden switch, made on first use (iPhone only)
function iosTap(){
  if (!sw) {
    const lb = document.createElement("label");
    lb.setAttribute("aria-hidden", "true");
    lb.style.cssText = "position:fixed;left:-9999px;top:0;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none";
    const cb = document.createElement("input");
    cb.type = "checkbox"; cb.setAttribute("switch", ""); cb.tabIndex = -1;
    lb.appendChild(cb); document.body.appendChild(lb); sw = lb;
  }
  sw.click();
}

// taps: how many taps (1 normally, 2 for the one-minute warning)
export function buzz(taps = 1){
  if (!HAPTICS) return;
  try {
    if (typeof navigator.vibrate === "function") {
      navigator.vibrate(taps > 1 ? [60, 90, 60] : 50);
      return;
    }
    iosTap();
    if (taps > 1) setTimeout(iosTap, 150);
  } catch (e) {}
}
