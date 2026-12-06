/* playendgames+ – js/level.js
   Level badges and the week strip (from v4.3).
   One of the app's script files (modules): what it uses from the others is listed below.

   Each position's difficulty (Beginner, Intermediate, Master, Grandmaster) is worked out by the
   engine rating every night, and daily positions are scheduled through the week by it:
   Beginner on Monday and Tuesday, Intermediate on Wednesday and Thursday, Master on Friday and
   Saturday, Grandmaster on Sunday. Shown as:
   - a badge on the start screen (in place of the position's title) and on the result screen
   - the week strip on the start screen: seven bars, Monday to Sunday, shaded by level, today ringed
   - a line in the share text: "📅 Sunday · Grandmaster"
   Colours: style.css (.lvl and .wk), shades of the dark blue accent, with dark-mode versions. */

const NAMES = {beginner: "Beginner", intermediate: "Intermediate", master: "Master", grandmaster: "Grandmaster"};
// The week, Monday first: the level each day is scheduled for
const WEEK = ["beginner", "beginner", "intermediate", "intermediate", "master", "master", "grandmaster"];
const LETTERS = ["M", "T", "W", "T", "F", "S", "S"];

export const levelName = d => NAMES[d] || null;

// 1 Monday … 7 Sunday, for a "YYYY-MM-DD" day (or today on this device when there's none)
export function isoDay(day){
  const d = day ? new Date(day + "T12:00:00Z") : new Date();
  const n = day ? d.getUTCDay() : d.getDay();
  return n === 0 ? 7 : n;
}
export function weekdayName(day){
  return ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"][isoDay(day) - 1];
}
// "Monday 7 December" for a "YYYY-MM-DD" day (or today on this device)
export function longDay(day){
  const d = day ? new Date(day + "T12:00:00Z") : new Date();
  return d.toLocaleDateString("en-GB", {weekday: "long", day: "numeric", month: "long", ...(day ? {timeZone: "UTC"} : {})});
}

// Make el a badge for difficulty d (hidden if the difficulty isn't known)
export function setBadge(el, d){
  const name = levelName(d);
  el.hidden = !name;
  el.className = "lvl" + (name ? " lvl-" + d : "");
  el.textContent = name || "";
}

/* Badge for a tile in My endgames (v4.5): the level, or for a position not rated yet
   "Rating tonight" (the ratings run every night at about 02:17 UK time), or "Not rated" if it has
   waited longer than UNRATED_AFTER hours (something stopped the rating). Nothing while the level is
   still being fetched (undefined). Returns the badge's HTML. */
export const UNRATED_AFTER = 48;
export function tileBadge(level, made){
  if (level === undefined) return "";
  const name = levelName(level);
  if (name) return `<span class="lvl lvl-${level}">${name}</span>`;
  const old = made && Date.now() - Date.parse(made) > UNRATED_AFTER * 3600 * 1000;
  return `<span class="lvl lvl-pending">${old ? "Not rated" : "Rating tonight"}</span>`;
}

// The week strip: seven bars Monday to Sunday, today's ringed, and the caption
export function weekStrip(el, day){
  const today = isoDay(day);
  el.innerHTML = "<div class=\"wk\" aria-hidden=\"true\">"
    + WEEK.map((lv, i) => "<div class=\"wk-" + lv + (i + 1 === today ? " now" : "") + "\"><i></i>" + LETTERS[i] + "</div>").join("")
    + "</div><div class=\"wk-cap\">Beginner on Monday · Grandmaster on Sunday</div>";
  el.setAttribute("aria-label", "Levels get harder through the week: Beginner on Monday, Grandmaster on Sunday. Today is " + weekdayName(day) + ".");
  el.hidden = false;
}
