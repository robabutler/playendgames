/* playendgames+ – js/insights.js (from v10.6)
   My insights, the last report in My progress: a block of weeks at the top and six charts. js/reports.js shows it and gives
   it the games and the rated games; it uses nothing from the app's other files, as reports.js can be newer than its page.
   - insightSums() does all the adding up, apart from the drawing, so the database can take it over later.
   - Always 8 bars, whichever weeks are picked (8, 16, 32, 64: 1, 2, 4 or 8 weeks a bar), Monday to Sunday, the last one
     holding today; fewer only when the first game is more recent. A bar with no games keeps its place.
   - Won, drawn and lost leave out restarts; Games played counts them, as My games does.
   - Every bar is a button: a tap shows its figures in words under the chart (its name, for screen readers, says them too). */

export const WEEKS = [8, 16, 32, 64], BARS = 8;
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const TYPES = [["pawn", "Pawn"], ["rook", "Rook"], ["minor_piece", "Minor"], ["rook_minor", "Mixed"], ["queen", "Queen"]];
const LEVELS = [["beginner", "Beginner"], ["intermediate", "Intermediate"], ["master", "Master"], ["grandmaster", "Grandmaster"]];
const GROUPS = [["daily", "Daily"], ["training", "Training"], ["shared", "Shared"], ["mine", "Mine"]];
const RES = [["win", "won"], ["draw", "drawn"], ["loss", "lost"]];

/* ---------- the adding up ---------- */
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);   // by the calendar, so clock changes don't matter
const monday = d => addDays(d, -((d.getDay() + 6) % 7));
// Whole percentages that always add up to 100: rounded down, and what's left goes to the largest remainders
export function percents(list){
  const all = list.reduce((a, b) => a + b, 0); if (!all) return list.map(() => 0);
  const raw = list.map(v => v * 100 / all), out = raw.map(Math.floor);
  const order = raw.map((v, i) => [v - out[i], i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (let i = 0, left = 100 - out.reduce((a, b) => a + b, 0); i < left; i++) out[order[i][1]]++;
  return out;
}
const results = list => { const n = RES.map(([k]) => list.filter(g => g.kind === k).length); return {n: list.length, res: n, pc: percents(n)}; };
/* games: [{at, kind: win | draw | loss, restart, cat, level, group}]; rated: [{at, before, after, change}], oldest first, or
   null when they couldn't be fetched */
export function insightSums(games, rated, weeks, now = new Date()){
  const step = weeks / BARS, last = addDays(monday(now), -7 * (step - 1)), r = rated || [];
  const first = Math.min(...games.map(g => +g.at), ...r.map(x => +x.at));
  let bars = Array.from({length: BARS}, (_, i) => { const f = addDays(last, -7 * step * (BARS - 1 - i)); return {f, to: addDays(f, 7 * step)}; });
  bars = bars.filter((b, i) => i === BARS - 1 || +b.to > first);
  const from = bars[0].f, end = bars[bars.length - 1].to, within = (l, f, t) => l.filter(x => x.at >= f && x.at < t);
  const g = within(games, from, end), played = g.filter(x => !x.restart), rr = within(r, from, end);
  for (const b of bars) {
    const l = within(g, b.f, b.to), x = within(rr, b.f, b.to);
    Object.assign(b, {played: l.length, groups: GROUPS.map(([k]) => l.filter(y => y.group === k).length), result: results(l.filter(y => !y.restart)),
      rated: x.length, gained: x.reduce((a, y) => a + y.change, 0)});
  }
  const split = (list, key) => list.map(([k, name]) => Object.assign({name}, results(played.filter(x => x[key] === k)))).filter(x => x.n);
  const all = r.flatMap(x => [x.before, x.after]);
  return {weeks, step, bars, played: g.length, results: played.length,
    rating: rated && {now: r.length ? r[r.length - 1].after : null, best: r.length ? Math.max(...all) : null, games: rr.length, gained: rr.reduce((a, x) => a + x.change, 0),
      points: rr.length ? [{at: rr[0].at, v: rr[0].before}].concat(rr.map(x => ({at: x.at, v: x.after}))) : []},
    types: split(TYPES, "cat").sort((a, b) => b.res[0] / b.n - a.res[0] / a.n || b.n - a.n),
    levels: split(LEVELS, "level")};
}

/* ---------- the drawing ---------- */
const num = n => Math.abs(n).toLocaleString("en-GB"), signed = n => n > 0 ? "+" + num(n) : n < 0 ? "−" + num(n) : "0";
const day = d => d.getDate() + " " + MON[d.getMonth()], games = n => num(n) + (n === 1 ? " game" : " games");
const span = b => { const e = addDays(b.to, -1), y = b.f.getFullYear() !== e.getFullYear(); return day(b.f) + (y ? " " + b.f.getFullYear() : "") + " to " + day(e) + " " + e.getFullYear(); };
const resWords = r => !r.n ? "no games" : games(r.n) + ": " + RES.map(([, w], i) => `${num(r.res[i])} ${w} (${r.pc[i]}%)`).join(", ");
export const barNote = step => step === 1 ? "One bar a week" : `One bar every ${step} weeks`;
const card = (id, title, sub, body) => `<section class="in-cd" id="in-${id}" aria-labelledby="in-${id}-t"><h3 id="in-${id}-t">${title}</h3><p class="in-sb">${sub}</p>${body}<p class="in-say" role="status" hidden></p></section>`;
const none = t => `<p class="in-no">${t}</p>`;
const legend = l => `<p class="in-lg" aria-hidden="true">${l.map(([k, n]) => `<span><i class="in-${k}"></i>${n}</span>`).join("")}</p>`;
const WDL = legend([["win", "Won"], ["draw", "Drawn"], ["loss", "Lost"]]);
// One piece of an upright bar; its number shows only where it fits
const piece = (h, k, t) => h > 0 ? `<i class="in-${k}" style="height:${Math.max(2, h).toFixed(1)}px">${h >= 14 ? t : ""}</i>` : "";
// The upright bars: [html over the line, what it says, html under the line]
function uprights(bars, h, cell, low = 0){
  return `<div class="in-bs${bars.length > 5 ? " n" : ""}">${bars.map(b => { const [up, says, down] = cell(b);
    return `<button type="button" class="in-b" aria-pressed="false" data-say="${span(b)}, ${says}" aria-label="${span(b)}, ${says}"><span class="in-u" style="height:${h}px">${up}</span>`
      + (low ? `<span class="in-d" style="height:${low}px">${down || ""}</span>` : "") + `<span class="in-x">${b.f.getDate()} <span>${MON[b.f.getMonth()]}</span></span></button>`; }).join("")}</div>`;
}
function across(list){
  return `<div class="in-hb">${list.map(x => { const says = `${x.name}, ${resWords(x)}`;
    return `<button type="button" class="in-h" aria-pressed="false" data-say="${says}" aria-label="${says}"><span class="in-hn"><b>${x.name}</b><span>${games(x.n)}</span></span>`
      + `<span class="in-hr">${RES.map(([k], i) => x.res[i] ? `<i class="in-${k}" style="flex-grow:${x.res[i]}">${x.pc[i] >= 8 ? x.pc[i] + "%" : ""}</i>` : "").join("")}</span></button>`; }).join("")}</div>`;
}
function line(pts){
  const v = pts.map(p => p.v), lo0 = Math.min(...v), hi0 = Math.max(...v);
  const step = [10, 20, 50, 100, 200, 500, 1000].find(s => Math.ceil(hi0 / s) - Math.floor(lo0 / s) <= 4) || 1000;
  const lo = Math.floor(lo0 / step) * step, hi = Math.max(lo + step, Math.ceil(hi0 / step) * step), n = pts.length - 1;
  const X = i => i / n * 100, Y = x => (hi - x) / (hi - lo) * 100, ticks = [];
  for (let t = lo; t <= hi; t += step) ticks.push(t);
  const m = Math.round(n / 2), a = day(pts[0].at), z = day(pts[n].at), mid = day(pts[m].at);
  return `<div class="in-ln" role="img" aria-label="From ${num(v[0])} on ${a} to ${num(v[n])} on ${z}, ${n === 1 ? "1 rated game" : num(n) + " rated games"}">`
    + ticks.map(t => `<span class="in-gl" style="top:${Y(t)}%"><span>${num(t)}</span></span>`).join("")
    + `<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d="M${v.map((x, i) => X(i).toFixed(2) + " " + Y(x).toFixed(2)).join("L")}" vector-effect="non-scaling-stroke"/></svg>`
    + `<span class="in-dot" style="top:${Y(v[n])}%"></span></div>`
    + `<p class="in-lx" aria-hidden="true"><span>${a}</span>${mid !== a && mid !== z ? `<span>${mid}</span>` : ""}${z !== a ? `<span>${z}</span>` : ""}</p>`;
}
/* s: from insightSums(); state: "loading" while the rated games are being fetched */
export function insightsHtml(s, state){
  const r = s.rating, wait = state === "loading" ? "Loading…" : r ? "" : "Couldn’t load your rating. Check you’re online and try again.";
  const noRated = r && (r.now === null ? "No rated games yet." : "No rated games in this time."), pcSub = "% of your games, leaving out restarts", noGames = none("No games in this time.");
  const G = s.bars.map(b => b.gained), top = Math.max(0, ...G), low = Math.max(0, ...G.map(x => -x)), c = 105 / Math.max(1, top + low);
  const most = 220 / Math.max(1, ...s.bars.map(b => b.played));
  return card("rating", "My rating", wait ? wait : r.now === null ? noRated : `<b>${num(r.now)}</b> now, ${r.now >= r.best ? "your highest so far" : "highest " + num(r.best)}`,
      wait || r.now === null ? "" : r.points.length ? line(r.points) : none(noRated))
    + card("gained", "Rating gained", wait ? wait : r.games ? `<b>${signed(r.gained)}</b> in this time` : noRated,
      wait || !r.games ? "" : uprights(s.bars, Math.round(top * c) + 25, b => !b.rated ? ["<b class=\"no\">–</b>", "no rated games"]
        : [b.gained < 0 ? "" : `<b>${signed(b.gained)}</b>` + (b.gained ? `<i class="in-daily cap" style="height:${Math.max(2, b.gained * c).toFixed(1)}px"></i>` : ""),
          `rating ${signed(b.gained)} from ${num(b.rated)} rated ${b.rated === 1 ? "game" : "games"}`,
          b.gained < 0 ? `<i class="in-down" style="height:${Math.max(2, -b.gained * c).toFixed(1)}px"></i><b>${signed(b.gained)}</b>` : ""], low ? Math.round(low * c) + 25 : 0))
    + card("results", "Won, drawn and lost", pcSub, s.results ? WDL + uprights(s.bars, 200, b => { const x = b.result, u = s.bars.length > 5 ? "" : "%";
        return [x.n ? [2, 1, 0].map(i => piece(x.res[i] / x.n * 200, RES[i][0], x.pc[i] + u)).join("") : "<b class=\"no\">–</b>", resWords(x)]; }) : noGames)
    + card("types", "By type of endgame", pcSub, s.types.length ? WDL + across(s.types) : noGames)
    + card("levels", "By level", pcSub, s.levels.length ? WDL + across(s.levels) : noGames)
    + card("played", "Games played", `<b>${num(s.played)}</b> in this time`, s.played ? legend(GROUPS) + uprights(s.bars, 245, b => [(b.played ? `<b>${num(b.played)}</b>` : "<b class=\"no\">–</b>")
        + [3, 2, 1, 0].map(i => piece(b.groups[i] * most, GROUPS[i][0], num(b.groups[i]))).join(""),
        !b.played ? "no games" : games(b.played) + ": " + GROUPS.map(([, n], i) => b.groups[i] ? `${num(b.groups[i])} ${n}` : "").filter(Boolean).join(", ")]) : noGames);
}
// A tap on a bar: its figures under the chart; again, or another bar, closes it
export function tapBar(e){
  const b = e.target.closest("[data-say]"); if (!b) return;
  const box = b.closest(".in-cd"), say = box.querySelector(".in-say"), on = b.getAttribute("aria-pressed") !== "true";
  box.querySelectorAll("[data-say]").forEach(x => x.setAttribute("aria-pressed", String(on && x === b)));
  say.hidden = !on; say.textContent = on ? b.dataset.say : "";
}
