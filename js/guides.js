/* playendgames+ – js/guides.js (from v11.0)
   The published guides for a course, on its screen (#course) and on its shared page (#pcp): a row each, between the
   description and Your progress, opening the guide's web page. Nothing shows if there are none, if they can't be loaded, or
   in a database from before v11.0. Asked for once a visit for each course. */
import { SB_URL, SB_KEY } from "./session.js";
import { BOOK } from "./tipfmt.js";
import { guideUrl, guideOpened } from "./guideurl.js";

const esc = t => String(t == null ? "" : t).replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"})[c]);
const got = new Map();
function guidesFor(code){
  if (!got.has(code)) got.set(code, fetch(SB_URL + "/rest/v1/rpc/guide_list", {method: "POST", body: JSON.stringify({p_course: code}),
    headers: {apikey: SB_KEY, Authorization: "Bearer " + SB_KEY, "Content-Type": "application/json"}})
    .then(r => r.ok ? r.json() : []).then(l => Array.isArray(l) ? l.filter(g => g && g.slug && g.title) : []).catch(() => { got.delete(code); return []; }));
  return got.get(code);
}
// v11.3: how many published guides each course has, for the cards in All courses: one request for them all, once a visit
let counts = null, asked = null;
export const guideCount = code => counts && counts.get(code) || 0;
export function loadGuideCounts(){
  if (!asked) asked = fetch(SB_URL + "/rest/v1/rpc/guide_list", {method: "POST", body: "{}", headers: {apikey: SB_KEY, Authorization: "Bearer " + SB_KEY, "Content-Type": "application/json"}})
    .then(r => r.ok ? r.json() : Promise.reject()).then(l => {
      const m = new Map();
      for (const g of Array.isArray(l) ? l : []) for (const c of new Set(g.courses || (g.course ? [g.course] : []))) m.set(c, (m.get(c) || 0) + 1);
      counts = m;
    }).catch(() => { asked = null; });
  return asked;
}
// from: {c: the course, me}, for the guide's back arrow (js/guideurl.js)
export async function drawGuides(el, code, from){
  if (!el) return;
  el.onclick = e => { const a = e.target.closest("[data-slug]"); if (a && !e.metaKey && !e.ctrlKey && !e.shiftKey) guideOpened(a.dataset.slug, from); };
  if (!/^[CP]\d{7}$/.test(code || "")) { el.hidden = true; el.dataset.code = ""; return; }
  if (el.dataset.code !== code) { el.dataset.code = code; el.hidden = true; el.innerHTML = ""; }
  const list = await guidesFor(code);
  if (el.dataset.code !== code) return;   // another course by now
  const html = list.map(g => `<a class="crs-guide" data-slug="${esc(g.slug)}" href="${esc(guideUrl(g.slug))}">${BOOK}<span><small>GUIDE</small>${esc(g.title)}</span><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg></a>`).join("");
  if (el.innerHTML !== html) el.innerHTML = html;
  el.hidden = !list.length;
}
