/* playendgames+ – js/account.js
   Accounts: sign in with a 6-digit code sent by email (from v4.15; a link until then), and
   sign out.
   One of the app's script files (modules): what it uses from the others is listed below.

   How it works
   - Sign-in is run by Supabase Auth. The app talks to it directly with fetch (no library),
     so nothing is loaded from any other site.
   - "Email me a sign-in code" asks Supabase to email a code (POST /otp, Supabase's
     "email OTP"). The Account box then shows six boxes; the code typed there is checked with
     POST /verify (type "email"), which answers with the sign-in, saved in this browser as
     "pe-auth". The same code works for a new account and an existing one.
   - The email's wording is Supabase's email templates (Authentication → Emails: "Magic link"
     for existing accounts, "Confirm signup" for new ones), which show {{ .Token }}. Codes
     last an hour (Email OTP Expiration) and must be 6 digits (Email OTP Length), to match
     CODE_LEN below. Supabase lets one email go to an address every 60 seconds.
   - While waiting for a code, the email address is kept in this browser as "pe-code-for"
     (for an hour), so the boxes are still there after going to Mail and back, even if the
     page reloads.
   - Older emails held a link instead (before v4.15). fromLink() still signs in from one:
     tapping it opens the page with the sign-in details after a "#" in the address
     (#access_token=…). The page reads them, saves them, and takes them out of the address.
     To remove once those emails have run out (an hour).
   - Supabase only sends people back to addresses on its list of Redirect URLs
     (Authentication → URL Configuration): playendgames.com, www.playendgames.com and
     uat.playendgames.com. Any other address goes to the Site URL (playendgames.com).
   - Until a sending service is connected in Supabase, its built-in emails only go to members
     of the Supabase team, at most a couple an hour.
   - Nothing is sent to Supabase when the page loads unless the address holds sign-in details:
     a signed-in player is shown from what is saved in this browser.

   The saved sign-in itself, renewing it, and rest() for the database are in js/session.js (from v10.1).

   Your profile (from v4.24; a page of its own, #profile, from v9.0): first name, public name and avatar.
   From v4.25 the account button on the start screen shows the avatar when signed in.

   First name (from v3.4)
   - Straight after the first sign-in on a device, the Account box asks "What should we call
     you?" (Save or Skip). It is kept in the player's profile (profiles.first_name) and in
     this browser as "pe-name", so the greeting ("Hey Rob") shows without asking Supabase.
   - Skip is remembered as "pe-name-asked", so the question isn't asked again on this device;
     "Change name" in the Account box brings it back. Signing out forgets both.

   Delete account (from v3.24)
   - "Delete account" at the bottom of your profile opens a box that asks first ("Delete my account" or
     Cancel). Yes calls delete_my_account in the database, which deletes the sign-in and,
     with it, the profile, saved tries and favourites; positions the player set up stay, with
     their name taken off (supabase/migrations/20261205_v3.24_delete_account.sql).
   - Then this browser forgets the sign-in as if signed out, and says the account is deleted.
     Settings kept in this browser stay, as after sign-out; its streak goes too (v9.4), so an account
     made next starts afresh.
   - playendgames.com/#delete-account opens your profile at the box (a web link for deleting an
     account, which Google Play asks for). Signed out, it says to sign in first.
   - Admin accounts are refused by the database, and the message is shown. */

import { MORE } from "./boards.js";   // v10.5: the avatar's colours
import { $ } from "./dom.js";
import { accountPage, backAccount, leaveProfile, onLeaveProfile, openAccount, profileAllowed } from "./menu.js";   // v9.0
import { PIMG } from "./pieces.js";
import { load, save, signedIn, session, rest, authCall } from "./session.js";   // v10.1
export { signedIn, session, rest };   // the other files get them from here

/* ---------- saved sign-in (js/session.js, from v10.1) ---------- */
function forget(){ profDirty = profFailed = goAfter = false; $("#pr-ask").hidden = true; document.dispatchEvent(new Event("pe-signed-out")); try { localStorage.removeItem("pe-auth"); localStorage.removeItem("pe-name"); localStorage.removeItem("pe-name-asked"); localStorage.removeItem("pe-unsent"); localStorage.removeItem("pe-favs"); localStorage.removeItem("pe-favs-arch"); localStorage.removeItem("pe-admin"); localStorage.removeItem("pe-acct-type"); localStorage.removeItem("pe-pname"); localStorage.removeItem("pe-avatar"); localStorage.removeItem("pe-av-html"); localStorage.removeItem("pe-acct-streak"); } catch (e) {} profDirty = false; profFetched = false; }

document.addEventListener("pe-session-over", () => { forget(); show(); });   // no longer valid: signed out here too

/* ---------- signing in ---------- */
// Where an emailed link brings the player back to: this page, on this address (live or UAT).
// Still sent with each code request, so a link works if a template still holds one.
const backTo = () => location.origin + location.pathname;
const CODE_LEN = 6;   // digits in a sign-in code (Supabase: Email OTP Length)

// A message a player can act on, from Supabase's error
function plain(e){
  const wait = /after (\d+) seconds?/i.exec(e.message);   // one email a minute per address
  if (wait) return "Please wait " + wait[1] + " seconds before asking for another code.";
  if (e.status === 429 || /rate limit/i.test(e.message)) return "Too many sign-in emails just now. Please wait a few minutes and try again.";
  if (/not authorized/i.test(e.message)) return "Sign-in emails can’t be sent to this address yet. Please try again later.";
  if (e instanceof TypeError) return "Couldn’t reach the sign-in service. Check you’re online and try again.";
  return "Something went wrong (" + e.message + "). Please try again.";
}

/* ---------- first name ---------- */
const NAME = "pe-name", ASKED = "pe-name-asked";
const ADMIN = "pe-admin";   // "1" when the account is an admin (from v3.12): shows the Admin page link
const ATYPE = "pe-acct-type";   // the account type, free, pro or admin (v6.5: Show archive in My endgames)
// Pro or admin (v6.5), as last fetched from the profile
export const proOrAdmin = () => !!load() && ["pro", "admin"].includes(getLocal(ATYPE));
export const isAdmin = () => !!load() && getLocal(ADMIN) === "1";   // v8.1: admin-only course options
const getLocal = k => { try { return localStorage.getItem(k) || ""; } catch (e) { return ""; } };
const setLocal = (k, v) => { try { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); } catch (e) {} };
const firstName = () => getLocal(NAME);

// After signing in: fetch the name from the profile (the question shows if there is none)
let fetching = false;   // waiting for the profile after signing in: don't ask yet
async function fetchName(){
  fetching = true; show();
  try {
    const s = load();
    const rows = await rest("profiles?select=first_name,account_type,player_name,avatar&id=eq." + encodeURIComponent(s.id));
    const r = (rows && rows[0]) || {};
    setLocal(NAME, r.first_name || "");
    setLocal(ADMIN, r.account_type === "admin" ? "1" : "");
    setLocal(ATYPE, r.account_type || "");
    setLocal(PNAME, r.player_name || ""); setLocal(AVATAR, r.avatar || "");   // v4.24
    profFetched = true;
  } catch (e) {}
  fetching = false; show();
}
async function saveName(){
  const box = $("#acct-name"), name = box.value.trim().replace(/\s+/g, " ").slice(0, 30);
  if (!name) { message("Please type a name, or tap Skip.", true); box.focus(); return; }
  const btn = $("#acct-name-save");
  btn.disabled = true; message("Saving…");
  try {
    await rest("profiles?id=eq." + encodeURIComponent(load().id), {method: "PATCH", body: {first_name: name}});
    setLocal(NAME, name); setLocal(ASKED, "1");
    editing = false; message(""); show();
  } catch (e) {
    message(e instanceof TypeError ? "Couldn’t save your name. Check you’re online and try again." : "Couldn’t save your name (" + e.message + "). Please try again.", true);
  } finally {
    btn.disabled = false;
  }
}
let profFetched = false, profDirty = false;   // the profile: fetched this visit; the form has unsaved changes
let profBusy = false, goAfter = false, goAt = 0, profFailed = false;   // v10.7: saving; go back once it's saved (asked for when); going back couldn't save
let editing = false;   // (before v4.24: "Change name" was tapped; now the profile form below)

/* ---------- your profile (v4.24) ----------
   Under "Signed in as", above Sign out: first name, public name and avatar, saved together to
   the player's row in profiles (players may change these columns; see
   supabase/migrations/20261204_v3.3_profiles_results.sql).
   - First name: private, up to 30 characters ("Hey Rob"). Empty is fine.
   - Public name (profiles.player_name): what other players will see (leaderboards, friends:
     not built yet). 3–20 letters, numbers or _, unique ignoring capitals. The database allows
     one change every 30 days (the first name chosen doesn't count) and says so if it's too soon.
   - Avatar (profiles.avatar): a white piece on a coloured circle, saved as "knight-blue". None
     chosen shows a pawn on grey. Shown beside "Hey Rob" too.
   The three are fetched with the first name after signing in, and again the first time
   Settings is opened on each visit (so a change on another device shows). Kept in this browser
   as "pe-pname" and "pe-avatar"; signing out forgets them.
   From v10.7 going back (the arrow, the phone's Back or Escape) saves as well: see leaving() below. */
const PNAME = "pe-pname", AVATAR = "pe-avatar";
export const AV_PIECES = [["king", "k", "King"], ["queen", "q", "Queen"], ["rook", "r", "Rook"], ["bishop", "b", "Bishop"], ["knight", "n", "Knight"], ["pawn", "p", "Pawn"]];
export const AV_COLOURS = [["blue", "#24507A", "Blue"], ["green", "#2E7D4F", "Green"], ["red", "#B3403A", "Red"], ["purple", "#6B4E9B", "Purple"], ["gold", "#9A6B12", "Gold"]];
const AV_NONE = "#5A6B7B";   // no avatar chosen: a pawn on grey
const PUBLIC_RE = /^[A-Za-z0-9_]{3,20}$/;
const esc = t => String(t).replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"})[c]);
/* v10.5: the colour: one of the first five ("blue"), or one of Board colours' 48 ("blue-4": the colour of its dark squares
   in light mode, --bd in style.css, whatever the mode, so an avatar looks the same to everyone) */
const parts = v => { const s = String(v || ""), i = s.indexOf("-"); return i < 0 ? [s, ""] : [s.slice(0, i), s.slice(i + 1)]; };
const isColour = c => AV_COLOURS.some(x => x[0] === c) || Object.prototype.hasOwnProperty.call(MORE, c);
const colourName = c => (AV_COLOURS.find(x => x[0] === c) || [])[2] || MORE[c] || "";
const colourAttr = c => MORE[c] ? `data-board="${c}" style="background:var(--bd)"` : `style="background:${(AV_COLOURS.find(x => x[0] === c) || [])[1] || AV_NONE}"`;
// The avatar as markup: "knight-blue", or "" for none
export function avatarHtml(v){
  const [pc, col] = parts(v), p = AV_PIECES.find(x => x[0] === pc);
  return `<span class="av" ${colourAttr(col)}><img src="${PIMG["w" + (p ? p[1] : "p")]}" alt=""></span>`;
}
let ACCT_ICON = "";   // the account button's person icon, for when signed out (v4.25)
const draft = {piece: "", colour: ""};
function drawAvatars(){
  const pc = draft.piece, col = draft.colour;
  $("#av-now").innerHTML = avatarHtml(pc && col ? pc + "-" + col : "");
  $("#av-pieces").innerHTML = AV_PIECES.map(([k, , label]) => `<button type="button" role="radio" data-piece="${k}" aria-checked="${pc === k}" aria-label="${label}">${avatarHtml(k + "-" + (col || "blue"))}</button>`).join("");
  const sel = $("#av-sel"), box = $("#av-cols"), open = !box.hidden;
  sel.innerHTML = `<i ${colourAttr(col)} aria-hidden="true"></i><span>${col ? colourName(col) : "Choose a colour"}</span><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${open ? "M6 15l6-6 6 6" : "M6 9l6 6 6-6"}"/></svg>`;
  sel.setAttribute("aria-expanded", String(open));
  sel.setAttribute("aria-label", "Avatar colour: " + (col ? colourName(col) : "none chosen"));
  const sw = (k, label) => `<button type="button" role="radio" data-colour="${k}" aria-checked="${col === k}" aria-label="${label}" title="${label}" ${colourAttr(k)}></button>`;
  box.innerHTML = `<div class="bd-g">${AV_COLOURS.map(([k, , label]) => sw(k, label)).join("")}</div><div class="bd-g av-more">${Object.keys(MORE).map(k => sw(k, MORE[k])).join("")}</div>`;
}
function fillProfile(){
  if (profDirty) return;
  $("#prof-first").value = firstName();
  $("#prof-public").value = getLocal(PNAME);
  const [pc, col] = parts(getLocal(AVATAR));
  draft.piece = AV_PIECES.some(x => x[0] === pc) ? pc : "";
  draft.colour = isColour(col) ? col : "";
  drawAvatars();
}
// What's different from what is saved, as columns of profiles; or what's wrong with it
function profChanges(){
  const first = $("#prof-first").value.trim().replace(/\s+/g, " ").slice(0, 30);
  const pub = $("#prof-public").value.trim();
  if (pub !== getLocal(PNAME) && pub && !PUBLIC_RE.test(pub)) return {bad: "Public names are 3–20 letters, numbers or _ (no spaces).", at: $("#prof-public")};
  if (!!draft.piece !== !!draft.colour) return {bad: draft.piece ? "Choose a colour for your avatar too." : "Choose a piece for your avatar too."};
  const av = draft.piece ? draft.piece + "-" + draft.colour : "";
  const body = {};
  if (first !== firstName()) body.first_name = first || null;
  if (pub !== getLocal(PNAME)) body.player_name = pub || null;
  if (av !== getLocal(AVATAR)) body.avatar = av || null;
  return {body, any: Object.keys(body).length > 0};
}
async function saveProfile(){
  if (profBusy) return;
  const c = profChanges(), body = c.body;
  if (c.bad) { notSaved(c.bad); if (c.at && !profFailed) c.at.focus(); return; }
  if (!c.any) { profDirty = false; message("Nothing to save: your profile is up to date."); if (goAfter) { goAfter = false; message(""); leaveProfile(); } return; }
  const btn = $("#prof-save"), id = load().id;
  profBusy = btn.disabled = true; message("Saving…");
  let ok = false;
  try {
    await rest("profiles?id=eq." + encodeURIComponent(id), {method: "PATCH", body});
    if (!load() || load().id !== id) return;   // signed out meanwhile
    if ("first_name" in body) { setLocal(NAME, body.first_name || ""); setLocal(ASKED, "1"); }
    if ("player_name" in body) setLocal(PNAME, body.player_name || "");
    if ("avatar" in body) setLocal(AVATAR, body.avatar || "");
    ok = true; profDirty = profFailed = false; show(); message("Profile saved.");
  } catch (e) {
    if (!load()) return;
    const t = String(e.message || "");
    notSaved(e instanceof TypeError ? "Couldn’t save your profile. Check you’re online and try again."
      : /30 days/.test(t) ? "You can only change your public name once every 30 days."
      : e.status === 409 || /duplicate|unique/i.test(t) ? "That public name is taken. Please try another."
      : "Couldn’t save your profile (" + t + "). Please try again.");
  } finally {
    profBusy = btn.disabled = false;
    if (ok && goAfter) { goAfter = false; leaveProfile(); }
  }
}
function notSaved(why){
  if (goAfter) { goAfter = false; profFailed = true; why += " Or tap back again to leave without saving."; }
  message(why, true);
  if (profFailed) $("#prof-msg").scrollIntoView({block: "nearest"});
}
/* v10.7: going back from Profile (js/menu.js asks): true to go now. With changes it saves them, then goes by itself; a
   different public name is asked about first, as it can only be changed once every 30 days (the first one, or
   taking it off, isn't held). If it can't save, it stays here saying why, and going back again leaves without saving. */
function leaving(){
  if (!load()) return true;
  if (!$("#pr-ask").hidden) { askName(false); return false; }
  if (profBusy) {
    if (goAfter && Date.now() - goAt > 5000) { goAfter = false; return true; }   // taking too long: it goes on saving
    if (!goAfter) { goAfter = true; goAt = Date.now(); }
    return false;
  }
  if (!profDirty) return true;
  if (profFailed) { profDirty = profFailed = false; fillProfile(); message(""); return true; }
  const c = profChanges();
  if (!c.bad && !c.any) { profDirty = false; return true; }
  if (!c.bad && c.body.player_name && getLocal(PNAME)) { askName(true); return false; }
  goAfter = true; goAt = Date.now(); saveProfile();
  return false;
}
function askName(on){
  $("#pr-ask").hidden = !on;
  if (!on) { $("#pr-x").focus({preventScroll: true}); return; }
  $("#pr-ask-h").textContent = "Change your public name to " + $("#prof-public").value.trim() + "?";
  $("#pr-ask-n").textContent = "Keep " + getLocal(PNAME);
  $("#pr-ask .ed-dnote-in").focus({preventScroll: true});
}
function answerName(change){
  askName(false);
  if (!change) $("#prof-public").value = getLocal(PNAME);
  goAfter = true; goAt = Date.now(); saveProfile();
}

// v10.5: "Knight_Rider (Rob)" on your own card; once when they're the same. Other players only ever see the public name
const cardName = (pub, first) => pub && first && pub.toLowerCase() !== first.toLowerCase() ? pub + " (" + first + ")" : pub || first || "Your profile";

/* ---------- the Account menu's top (v9.0; the Account box in Settings before) ----------
   Signed out: the email form, or the code's boxes. Signed in: your card (avatar, public name, account
   type), which opens the Profile page; straight after a first sign-in the name question instead. */
const TYPES = {free: "Free account", pro: "Pro account", admin: "Admin account"};
profileAllowed(() => !!load());
function show(state){
  const s = load();
  const p = pending();
  const view = s ? "in" : (state || (p ? "sent" : "out"));
  $("#acct-form").hidden = view !== "out";
  $("#acct-out").hidden = view !== "out";
  $("#acct-sent").hidden = view !== "sent";
  if (view !== "in") $("#acct-del-box").hidden = true;
  if (view === "sent" && p) $("#acct-sent-to").textContent = p.email;
  // Admin page link in the menu (from v3.12): admins only, and not inside
  // admin.html itself. Only a link: the database decides what admin.html can see.
  $("#set-admin").hidden = !(s && getLocal(ADMIN) === "1");
  $("#ac-in").hidden = !s;   // v9.0: Admin page and Sign out
  if (!s && accountPage() === "profile") backAccount();   // signed out or deleted: back to the menu
  if (s) $("#acct-email-in").textContent = s.email || "your account";
  // Greeting and the name question
  const name = s ? firstName() : "";
  const ask = !!s && (editing || (!name && !getLocal(ASKED) && !fetching));
  $("#acct-in").hidden = $("#acct-name-form").hidden = !ask;
  $("#acct-card").hidden = !s || ask;
  $("#acct-box").classList.toggle("carded", !!s && !ask);
  if (s) {
    $("#acct-card-av").innerHTML = avatarHtml(getLocal(AVATAR));
    $("#acct-card-n").textContent = cardName(getLocal(PNAME), name);
    $("#acct-card-s").textContent = (TYPES[getLocal(ATYPE)] ? TYPES[getLocal(ATYPE)] + " · " : "") + "Edit profile";
  }
  if (s && !ask) fillProfile();
  $("#acct-name-skip").textContent = editing ? "Cancel" : "Skip";
  if (ask && !$("#acct-name").value) $("#acct-name").value = name;
  // Start screen: "Hey Rob, you’re on a 4 day streak" (the line is written by greeting() in js/controls.js)
  if (($("#st-hello").dataset.name || "") !== name) { $("#st-hello").dataset.name = name; document.dispatchEvent(new Event("pe-name")); }
  // The account button's label says whether someone is signed in
  $("#acct").setAttribute("aria-label", s ? "Account and settings (signed in)" : "Account and settings");
  // Signed in, the account button shows the player's avatar instead of the person icon (v4.25);
  // a pawn on grey until one is chosen. Signed out: the person icon again.
  const btn = $("#acct");
  if (!ACCT_ICON) ACCT_ICON = window.PE_ACCT_ICON || btn.innerHTML;   // v8.6: the page may already show the avatar (index.html)
  const want = s ? "av:" + getLocal(AVATAR) : "icon";
  if (s && btn.dataset.shows === want && !getLocal("pe-av-html")) setLocal("pe-av-html", avatarHtml(getLocal(AVATAR)));
  if (btn.dataset.shows !== want) {
    btn.dataset.shows = want;
    btn.innerHTML = s ? avatarHtml(getLocal(AVATAR)) : ACCT_ICON;
    if (s) setLocal("pe-av-html", btn.innerHTML);   // v8.6: for the next visit's first moment
    btn.classList.toggle("has-av", !!s);
  }
}
function message(text, bad){   // on the menu and on the Profile page: whichever is showing
  for (const id of ["#acct-msg", "#prof-msg"]) { const m = $(id); m.textContent = text || ""; m.classList.toggle("bad", !!bad); }
}

/* ---------- sign in with a code (from v4.15) ---------- */
const PENDING = "pe-code-for";   // {email, at}: the address a code was sent to, and when
function pending(){
  try { const p = JSON.parse(localStorage.getItem(PENDING) || "null"); if (p && p.email && Date.now() - p.at < 3600e3) return p; } catch (e) {}
  return null;
}
const setPending = email => { try { if (email) localStorage.setItem(PENDING, JSON.stringify({email, at: Date.now()})); else localStorage.removeItem(PENDING); } catch (e) {} };

// Ask for a code: from the email box, or again (again = true: "send a new code")
async function sendCode(again){
  let email;
  if (again) email = (pending() || {}).email;
  else {
    const box = $("#acct-email"); email = box.value.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { message("Please enter your email address.", true); box.focus(); return; }
  }
  if (!email) { show("out"); message("Please enter your email address again.", true); return; }
  const btn = again ? $("#acct-resend") : $("#acct-send");
  btn.disabled = true; message(again ? "Sending a new code…" : "Sending…");
  try {
    await authCall("otp?redirect_to=" + encodeURIComponent(backTo()), {method: "POST", body: {email, create_user: true}});
    setPending(email);
    $("#acct-code").value = ""; paint();
    show("sent");
    message(again ? "We’ve sent a new code. Use the newest email." : "");
    $("#acct-code").focus({preventScroll: true});
  } catch (e) {
    message(plain(e), true);
  } finally {
    btn.disabled = false;
  }
}

// The six boxes show what's in the field (digits only; a pasted "482 913" is fine)
function paint(){
  const box = $("#acct-code"), digits = box.value.replace(/\D/g, "").slice(0, CODE_LEN);
  if (box.value !== digits) box.value = digits;
  $("#acct-box").querySelectorAll(".acct-boxes i").forEach((b, i) => {
    b.textContent = digits[i] || "";
    b.classList.toggle("on", i === Math.min(digits.length, CODE_LEN - 1));
  });
  return digits;
}

let checking = false;
async function checkCode(){
  if (checking) return;
  const p = pending(), box = $("#acct-code"), token = paint();
  if (!p) { show("out"); message("That code has run out. Please ask for a new one.", true); return; }
  if (token.length !== CODE_LEN) { message("Please type the " + CODE_LEN + "-digit code from the email.", true); box.focus(); return; }
  const btn = $("#acct-verify");
  checking = true; btn.disabled = true; message("Signing in…");
  try {
    const d = await authCall("verify", {method: "POST", body: {type: "email", email: p.email, token}});
    setPending("");
    box.value = ""; paint();
    signedInWith({access_token: d.access_token, refresh_token: d.refresh_token,
                  expires_at: d.expires_at || Math.floor(Date.now() / 1000) + (d.expires_in || 3600),
                  email: (d.user && d.user.email) || p.email, id: d.user && d.user.id});
  } catch (e) {
    box.value = ""; paint();
    message(e.status === 403 || e.code === "otp_expired" || /expired|invalid/i.test(e.message)
            ? "That code isn’t right, or it has run out. Check the newest email, or send a new code."
            : plain(e), true);
    box.focus();
  } finally {
    checking = false; btn.disabled = false;
  }
}

// Signed in (by code, or by an older emailed link)
function signedInWith(s){
  save(s);
  show(); message("");
  fetchName();      // then "Hey Rob", or "What should we call you?" if there's no name yet
  document.dispatchEvent(new Event("pe-signed-in"));   // the account's streak, and a new account takes over this browser's (js/cloud.js, v4.10)
}

async function signOut(){
  const s = load();
  forget(); editing = false; show(); message("");   // forget() also tells js/cloud.js (pe-signed-out): back to this browser's streak (v4.10)
  // Tell Supabase too, so the sign-in can't be renewed (this device only)
  if (s) { try { await authCall("logout?scope=local", {method: "POST", token: s.access_token}); } catch (e) {} }
}

/* ---------- delete account (from v3.24) ---------- */
function askDelete(){
  $("#acct-del-box").hidden = false;
  $("#acct-del").hidden = true;
  message("");
  $("#acct-del-box").scrollIntoView({block: "nearest", behavior: "smooth"});
  $("#acct-del-no").focus({preventScroll: true});
}
function cancelDelete(){ $("#acct-del-box").hidden = true; $("#acct-del").hidden = false; message(""); }
async function deleteAccount(){
  const yes = $("#acct-del-yes"), no = $("#acct-del-no");
  yes.disabled = no.disabled = true; message("Deleting your account…");
  try {
    await rest("rpc/delete_my_account", {method: "POST", body: {}});
    try { localStorage.removeItem("pe-streak"); } catch (e) {}   // v9.4
    forget(); editing = false;
    $("#acct-del-box").hidden = true; $("#acct-del").hidden = false;
    show("out");
    message("Your account has been deleted.");
  } catch (e) {
    message(e instanceof TypeError ? "Couldn’t delete your account. Check you’re online and try again."
            : (e.details || "Couldn’t delete your account (" + e.message + "). Please try again, or email hello@playendgames.com."), true);
  } finally {
    yes.disabled = no.disabled = false;
  }
}
// playendgames.com/#delete-account: open your profile at the delete box
function fromDeleteLink(){
  if (location.hash !== "#delete-account") return;
  history.replaceState(null, "", location.pathname + location.search);
  show(); openAccount(load() ? "profile" : "");
  if (load()) askDelete();
  else { show("out"); message("Sign in first, then tap your name here: Delete account is at the bottom of your profile."); }
}

// Back from an older emailed link (before v4.15): the sign-in details (or an error) are after "#" in the address
async function fromLink(){
  const h = location.hash.slice(1);
  if (!/(^|&)(access_token|error|error_code)=/.test(h)) return;
  const p = new URLSearchParams(h);
  history.replaceState(null, "", location.pathname + location.search);   // take them out of the address
  if (p.get("error") || p.get("error_code")) {
    show("out");
    const why = (p.get("error_description") || "").replace(/\+/g, " ");
    message(/expired|invalid/i.test(why) ? "That sign-in link has expired or been used. Please ask for a new one." : "Couldn’t sign in" + (why ? " (" + why + ")" : "") + ". Please try again.", true);
    openAccount();
    return;
  }
  const s = {access_token: p.get("access_token"), refresh_token: p.get("refresh_token"),
             expires_at: +p.get("expires_at") || Math.floor(Date.now() / 1000) + (+p.get("expires_in") || 3600)};
  try {
    const u = await authCall("user", {token: s.access_token});
    s.email = u.email; s.id = u.id;
  } catch (e) {}
  setPending("");
  signedInWith(s);
  openAccount();   // your card, or the name question
}

/* ---------- set-up ---------- */
$("#acct-form").addEventListener("submit", e => { e.preventDefault(); sendCode(false); });
$("#acct-sent").addEventListener("submit", e => { e.preventDefault(); checkCode(); });
$("#acct-code").addEventListener("input", () => { if (paint().length === CODE_LEN) checkCode(); });   // all six typed (or filled in from Mail): sign in
$("#acct-code").addEventListener("focus", paint);
$("#acct-resend").addEventListener("click", () => sendCode(true));
$("#acct-again").addEventListener("click", () => { setPending(""); $("#acct-code").value = ""; paint(); show("out"); message(""); $("#acct-email").focus(); });
$("#acct-signout").addEventListener("click", () => { cancelDelete(); signOut(); });
$("#acct-del").addEventListener("click", askDelete);
$("#acct-del-no").addEventListener("click", cancelDelete);
$("#acct-del-yes").addEventListener("click", deleteAccount);
$("#acct-name-form").addEventListener("submit", e => { e.preventDefault(); saveName(); });
$("#acct-name-skip").addEventListener("click", () => { if (!editing) setLocal(ASKED, "1"); editing = false; $("#acct-name").value = ""; message(""); show(); });
// Your profile (v4.24)
$("#acct-prof").addEventListener("submit", e => { e.preventDefault(); saveProfile(); });
$("#acct-prof").addEventListener("input", () => { profDirty = true; profFailed = false; });
onLeaveProfile(leaving);
$("#pr-ask-y").addEventListener("click", () => answerName(true));
$("#pr-ask-n").addEventListener("click", () => answerName(false));
$("#pr-ask").addEventListener("click", e => { if (e.target.id === "pr-ask") askName(false); });
$("#pr-ask").addEventListener("keydown", e => {   // Tab stays inside the box; Escape closes it (leaving())
  if (e.key !== "Tab") return;
  const y = $("#pr-ask-y"), n = $("#pr-ask-n"), at = document.activeElement;
  e.preventDefault();
  (at === y || at !== n && e.shiftKey ? n : y).focus();
});
$("#av-pieces").addEventListener("click", e => {
  const b = e.target.closest("button[data-piece]"); if (!b) return;
  draft.piece = b.dataset.piece; if (!draft.colour) draft.colour = "blue";
  profDirty = true; profFailed = false; drawAvatars(); $(`#av-pieces button[data-piece="${draft.piece}"]`).focus();
});
$("#av-cols").addEventListener("click", e => {
  const b = e.target.closest("button[data-colour]"); if (!b) return;   // the chart stays open, to try several
  draft.colour = b.dataset.colour; if (!draft.piece) draft.piece = "pawn";
  profDirty = true; profFailed = false; drawAvatars(); $(`#av-cols button[data-colour="${draft.colour}"]`).focus();
});
$("#av-sel").addEventListener("click", () => { const box = $("#av-cols"); box.hidden = !box.hidden; drawAvatars(); });
document.addEventListener("pe-account-page", () => { if (!$("#av-cols").hidden) { $("#av-cols").hidden = true; drawAvatars(); } });   // closed each time Profile opens
// The first time the Account menu opens on a visit, fetch the profile again (a change on another device)
document.addEventListener("pe-account-open", () => { if (load() && !profFetched && !fetching) fetchName(); });
show();
fromLink();
window.addEventListener("hashchange", () => { fromLink(); fromDeleteLink(); });
setTimeout(fromDeleteLink, 0);   // once every file has loaded (it opens your profile)
// Signed in already: check the account type (from v3.12), for the Admin page link
(async () => {
  if (!load()) return;
  try {
    const rows = await rest("profiles?select=account_type");
    setLocal(ADMIN, rows && rows[0] && rows[0].account_type === "admin" ? "1" : "");
    setLocal(ATYPE, (rows && rows[0] && rows[0].account_type) || "");
    show();
  } catch (e) {}
})();   // in case the link opens in a tab that already has the page
