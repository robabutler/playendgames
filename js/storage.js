/* playendgames+ – js/storage.js
   Daily streak and tries (saved in this browser).
   One of the app's script files (modules): what it uses from the others is listed below. */

import { POSITION_ID } from "./positions.js";

/* =====================================================================
   9. DAILY STREAK  (saved in this browser's localStorage as "pe-streak")
   ===================================================================== */
export function dayKey(d){ return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); }

export function readStreak(){
  try { const r = JSON.parse(localStorage.getItem("pe-streak") || "null"); if (r && typeof r.n === "number" && r.last) return r; } catch (e) {}
  return {n: 0, last: null};
}

/* Tries: games at today's position that were finished or resigned, saved as
   "pe-tries" {day, pos, n}. Resets each day or when the position changes. */
export function readAttempts(){
  let r = null;
  try { r = JSON.parse(localStorage.getItem("pe-tries") || "null"); } catch (e) {}
  return r && r.day === dayKey(new Date()) && r.pos === POSITION_ID ? r.n : 0;
}
export function recordAttempt(){
  if (PE_TEST) return 1;   // admin.html's test mode: nothing saved (index.html)
  const t = dayKey(new Date());
  let r = null;
  try { r = JSON.parse(localStorage.getItem("pe-tries") || "null"); } catch (e) {}
  const n = r && r.day === t && r.pos === POSITION_ID ? r.n + 1 : 1;
  try { localStorage.setItem("pe-tries", JSON.stringify({day: t, pos: POSITION_ID, n: n})); } catch (e) {}
  return n;
}
/* Day's score: the best +rating of any try at today's position today, saved as
   "pe-day-best" {day, pos, score}. Resets each day or when the position changes. */
export function readDayBest(){
  let r = null;
  try { r = JSON.parse(localStorage.getItem("pe-day-best") || "null"); } catch (e) {}
  return r && r.day === dayKey(new Date()) && r.pos === POSITION_ID && typeof r.score === "number" ? r.score : null;
}
export function writeDayBest(score){
  if (PE_TEST) return;
  try { localStorage.setItem("pe-day-best", JSON.stringify({day: dayKey(new Date()), pos: POSITION_ID, score: score})); } catch (e) {}
}
export const ordinal = n => n + ((n % 100 >= 11 && n % 100 <= 13) ? "th" : ({1: "st", 2: "nd", 3: "rd"}[n % 10] || "th"));

// Called when a game finishes: +1 if you also played yesterday, otherwise start again at 1
export function recordPlay(){
  if (PE_TEST) return;
  const r = readStreak(), now = new Date(), t = dayKey(now);
  if (r.last === t) return;   // already counted today
  const y = dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
  const n = r.last === y ? r.n + 1 : 1;
  try { localStorage.setItem("pe-streak", JSON.stringify({n: n, last: t})); } catch (e) {}
}
