/* playendgames+ – js/dom.js
   $: finds one element on the page, e.g. $("#board").
   In a file of its own, with nothing to import, so it is ready before any other file needs it. */

export const $ = s => document.querySelector(s);
