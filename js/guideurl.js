/* playendgames+ – js/guideurl.js (from v11.0): where a published guide is.
   Once the guides' own site answers at playendgames.com/guides/ (tools/guides/README.md), make GUIDES_SITE true: until
   then guide.html shows them. The test copy always uses guide.html. Imports nothing.
   v11.1: also where each guide was opened from, for its back arrow. */
const GUIDES_SITE = false;
export const guideUrl = slug => GUIDES_SITE && !/^uat\.|\.pages\.dev$/.test(location.hostname) ? "/guides/" + slug : "guide.html?g=" + encodeURIComponent(slug);

/* v11.1: kept for this tab only, newest last: {to: the guide, c: the course, me: how it was opened} or {to, g: the guide
   before}. me: "" the course's shared page, "1" its own screen, "courses" that screen from All courses. */
const KEY = "pe-guide-from", SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const list = () => { try { const l = JSON.parse(sessionStorage.getItem(KEY)); return Array.isArray(l) ? l : []; } catch (e) { return []; } };
const keep = l => { try { sessionStorage.setItem(KEY, JSON.stringify(l.slice(-20))); } catch (e) {} };
export const isSlug = s => SLUG.test(s || "");
export function guideOpened(slug, from){ keep((from.c ? [] : list()).concat({to: slug, ...from})); }
// v11.3: was it opened from a course or another guide? Only then is there a back arrow
export const guideFrom = slug => list().some(x => x && x.to === slug && (x.c || x.g));
// The back arrow on a guide: where it goes. Nothing known (Google, a QR code, a shared link): the home page
export function guideBack(slug, home){
  const l = list(), i = l.map(x => x && x.to).lastIndexOf(slug), x = l[i];
  if (!x) return home;
  keep(l.slice(0, i));
  if (x.g && SLUG.test(x.g)) return guideUrl(x.g);
  return x.c ? home + "?c=" + encodeURIComponent(x.c) + (x.me ? "&me=" + x.me : "") : home;
}
