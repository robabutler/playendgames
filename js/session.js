/* playendgames+ – js/session.js (from v10.1)
   The saved sign-in, and asking the database as the signed-in player: the one copy, used by the game
   (js/account.js), My progress (js/reports.js) and the admin page (js/adminpage.js).
   - The sign-in is kept in this browser as "pe-auth": {access_token, refresh_token, expires_at, email, id}.
   - session(): the current sign-in, renewed when it has run out (about an hour); null if there is none, or it's
     no longer valid. Requests at the same moment share one renewal.
   - rest(path, …): a request to the database (row-level security says what each player can read or change).
   - authCall(path, …): a request to Supabase Auth (codes, sign out).
   - When a sign-in is no longer valid, "pe-session-over" is sent on the document: js/account.js then forgets it.
     The admin page doesn't listen, and shows its own message.
   It imports nothing: admin.html loads it without the game's code, and js/reports.js can be newer than the page. */

// The Supabase project. The publishable key is meant to be public: what each player can
// read or change in the database is controlled by the database's own rules (row-level
// security). Never put the secret key (sb_secret_…) in the site.
/* v6.8.1: the test copy (uat.playendgames.com, or a .pages.dev preview) has its own database,
   playendgames-uat, so testing never touches live players' data. Same rule as UAT in index.html. */
const SB_UAT = /^uat\./.test(location.hostname) || /\.pages\.dev$/.test(location.hostname);
export const SB_URL = SB_UAT ? "https://abcuuwnytjmciszicwhh.supabase.co" : "https://xsxnqamuvterdsabmdyt.supabase.co";
export const SB_KEY = SB_UAT ? "sb_publishable_-nOICM6Vh1ELQPmS_zJFnA_yYjlFjm0" : "sb_publishable_IbyPv6zW33ChyhF0IDfjng_e4s4lD81";
const STORE = "pe-auth";

/* ---------- saved sign-in ---------- */
export function load(){
  try { const s = JSON.parse(localStorage.getItem(STORE) || "null"); if (s && s.access_token && s.refresh_token) return s; } catch (e) {}
  return null;
}
export function save(s){ try { localStorage.setItem(STORE, JSON.stringify(s)); } catch (e) {} }
export const signedIn = () => !!load();

/* ---------- talking to Supabase Auth ---------- */
export async function authCall(path, {method = "GET", body, token} = {}){
  const headers = {apikey: SB_KEY};
  if (body) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = "Bearer " + token;
  const r = await fetch(SB_URL + "/auth/v1/" + path, {method, headers, body: body ? JSON.stringify(body) : undefined});
  let data = null;
  try { data = await r.json(); } catch (e) {}
  if (!r.ok) {
    const err = new Error((data && (data.msg || data.error_description || data.message || data.error)) || ("Error " + r.status));
    err.status = r.status; err.code = data && (data.error_code || data.code);
    throw err;
  }
  return data;
}

/* ---------- the signed-in player ---------- */
// When the sign-in's access token runs out (seconds): the earlier of the saved time and the
// time written inside the token itself, so a wrong saved time can't keep an expired token in use
function expiry(s){
  let exp = +s.expires_at || 0;
  try {
    const part = s.access_token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const t = +JSON.parse(atob(part + "===".slice((part.length + 3) % 4))).exp;
    if (t && (!exp || t < exp)) exp = t;
  } catch (e) {}
  return exp;
}
// force = true renews it even if it looks current (rest() does this when the database says it has expired)
let renewing = null;   // a renewal in progress, shared
export async function session(force){
  const s = load();
  if (!s) return null;
  if (!force && Date.now() < (expiry(s) - 60) * 1000) return s;
  if (renewing) return renewing;
  renewing = (async () => {
    try {
      const d = await authCall("token?grant_type=refresh_token", {method: "POST", body: {refresh_token: s.refresh_token}});
      const n = {access_token: d.access_token, refresh_token: d.refresh_token,
                 expires_at: d.expires_at || Math.floor(Date.now() / 1000) + (d.expires_in || 3600),
                 email: (d.user && d.user.email) || s.email, id: (d.user && d.user.id) || s.id};
      save(n); return n;
    } catch (e) {
      if (e.status >= 400 && e.status < 500) { document.dispatchEvent(new Event("pe-session-over")); return null; }   // no longer valid
      return s;   // offline or the service is down: keep the sign-in and try again later
    } finally { renewing = null; }
  })();
  return renewing;
}

/* ---------- the database, as the signed-in player ---------- */
// rest("profiles?select=first_name&id=eq.…") or rest("rpc/record_try", {method: "POST", body})
const notSignedIn = () => Object.assign(new Error("Not signed in"), {status: 401});
export async function rest(path, {method = "GET", body, prefer} = {}){
  const s = await session();
  if (!s) throw notSignedIn();
  const ask = tok => {
    const headers = {apikey: SB_KEY, Authorization: "Bearer " + tok};
    if (body) headers["Content-Type"] = "application/json";
    if (prefer) headers.Prefer = prefer;   // e.g. "return=representation": send back the changed rows
    return fetch(SB_URL + "/rest/v1/" + path, {method, headers, body: body ? JSON.stringify(body) : undefined});
  };
  let r = await ask(s.access_token);
  // The database says the token has run out: renew it and try once more
  if (r.status === 401) {
    const n = await session(true);
    if (!n) throw notSignedIn();
    if (n.access_token !== s.access_token) r = await ask(n.access_token);
  }
  let data = null;
  try { data = await r.json(); } catch (e) {}   // PATCH and DELETE answer with no body
  if (!r.ok) {
    const err = new Error((data && (data.message || data.msg)) || ("Error " + r.status));
    err.status = r.status;
    err.details = data && data.details;
    throw err;
  }
  return data;
}
