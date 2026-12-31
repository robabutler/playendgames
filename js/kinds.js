/* playendgames+ – js/kinds.js
   The kind of a position, shown as a plain icon before its title (v5.13 on the game screen and in
   the reports; from v5.15 also on the My endgames tiles), by its code's first letter:
   D a calendar (daily) · T a target (training) · anything else a person (set up by a player; a pencil
   before v5.15, now kept for the edit button). One place for all three, so they always match. */
export const KINDS = {
  daily: ["Daily", '<rect x="4" y="5" width="16" height="16" rx="2"/><path d="M16 3v4M8 3v4M4 11h16"/><rect x="8" y="14" width="3" height="3" rx=".5"/>'],
  training: ["Training", '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>'],
  own: ["Set up by a player", '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7"/>']
};
export const kindOf = id => /^D/.test(id || "") ? "daily" : /^T/.test(id || "") ? "training" : "own";
// The icon's SVG for a kind ("daily", "training" or "own"), labelled for screen readers
export function kindSvg(kind){
  const [label, paths] = KINDS[kind] || KINDS.own;
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" role="img" aria-label="${label}">${paths}</svg>`;
}
