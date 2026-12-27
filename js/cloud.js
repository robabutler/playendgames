/* playendgames+ – js/cloud.js
   Saving tries to the player's account (from v3.4).
   One of the app's script files (modules): what it uses from the others is listed below.

   When a signed-in player finishes a game, or leaves one part-way (Restart, Home, Today's
   endgame, or starting again from the "Oh no…" box), the try is sent to the database with
   one call: record_try (supabase/migrations). The database does the counting (tries, wins,
   best score, streak), so nothing here can change those figures.
   - From v3.14 any position with a code is saved: today's position (against its own day,
     TODAY.day) and your favourites (against today's date), at the opponent strength chosen
     in Settings. A position with no code (set up on the board, not favourited) only keeps
     the streak going (record_play). The built-in fallback position and admin.html's test
     mode save nothing.
   - When a game starts, the number of tries today at that position is fetched (syncTries),
     so the restart badge, "2nd try" and the +score match across devices.
   - A finished game waits for its +score, which comes once Stockfish has rated every move
     (usually within a second or two). If the player starts another game first, it is saved
     without one, as 0.
   - A game left part-way counts as resigned: a loss with a +score of 0, as in the
     streak and tries count in this browser.
   - If saving fails because the player is offline, the try is kept in this browser
     ("pe-unsent", at most 20) and sent with the next one. The database only accepts tries
     from today or yesterday, so older ones are dropped.
   - A win also sends its time on the game clock (p_seconds, from v3.19), kept by the
     database as the fastest win for the position card in My endgames.
   - Every try also sends how many moves White made (p_moves, from v4.2), for the first-try,
     fewest and average (winning tries) move counts the database keeps (moves against par, and the monthly
     check of the difficulty scale).
   - Every try also sends the whole game as PGN (p_game, from v4.16: js/gamelog.js), taken-back
     moves, evaluations, clock times and move ratings included, kept in results.games.
   - From v6.2 every try also sends whether the position's tip was opened today (p_tip_opened,
     results.tip_opened), and syncTries reads it back, so the 5 off the +score follows the player
     to their other devices that day.
   - Signed out: the streak and tries stay in this browser. From v6.2 each finished or left game
     at a position with a code is also counted anonymously (record_anon_play, the anon_plays table):
     the position, the day, which try it was on this device, the result, and the kind of device
     (phone, tablet or computer) and website or app. Nothing that identifies the player or device. */

import { $ } from "./dom.js";
import { TODAY } from "./positions.js";
import { G } from "./state.js";
import { gameResult, plusRating, whiteAccuracy, updateUndo, updateStatus } from "./screen.js";
import { rest, signedIn } from "./account.js";
import { clearLocalStreak, dayKey, hasAcctCopy, keepAcctStreak, readAttempts, readLocalStreak, triesAtLeast, winsAtLeast } from "./storage.js";
import { startMeta } from "./controls.js";
import { gameRecord } from "./gamelog.js";
import { moveScore } from "./par.js";
import { fromTile, isTrainingId, refreshRecommended, strength } from "./training.js";   // v5.5
import { isTodays, markTipOpened, tipOpenedToday, updateTip } from "./train-core.js";   // v6.2
import { SB_URL, SB_KEY } from "./today.js";   // v6.2: the anonymous count

// The code of the position being played (null if none), and the day its tries count for
const gameId = () => G.idOf ? G.idOf(G.fen0) : null;
// White's moves in the game as it stands (taken-back moves don't count) (from v4.2)
const whiteMoves = () => G.chess.history({verbose: true}).filter(m => m.color === "w").length;
const dayFor = id => id === TODAY.id && TODAY.saved ? TODAY.day : dayKey(new Date());

// The latest evaluation known (White's view, in hundredths of a pawn; a mate is ±1000) is 0 or above
export function levelOrAhead(){
  if (G.leaveAs) return G.leaveAs === "draw";   // v7.2: what the "Leave this game?" box said when Leave was tapped
  const evs = G.evs || [], L = G.chess.history().length;
  for (let i = Math.min(L, evs.length - 1); i >= 0; i--) if (typeof evs[i] === "number") return evs[i] >= 0;
  return false;
}

const UNSENT = "pe-unsent";
const WAIT_MS = 20000;   // longest wait for a finished game's +score

// Call when a try ends: resigned = true for a game left part-way
export function saveTry(resigned){
  if (PE_TEST || !G.chess) return;
  if (!signedIn()) { anonPlay(resigned); return; }   // v6.2
  const id = gameId();
  if (!id) {   // no code: just keep the streak going (from v3.14)
    track(send({fn: "record_play", body: {p_day: dayKey(new Date())}}));
    return;
  }
  const ver = G.ver;
  const base = {
    p_day: dayFor(id),
    p_position_id: id,
    p_strength: strength(),   // master for training positions (v5.5)
    p_takebacks: Math.max(0, Math.min(3, 3 - G.undos)),
    p_mistakes: (G.rated || []).filter(r => r.cls === "mist").length,
    p_blunders: (G.rated || []).filter(r => r.cls === "blun").length,
    p_moves: whiteMoves(),
    p_from_rec: fromTile(),   // v5.5: played straight from the Recommended tile
    p_tip_opened: tipOpenedToday(id)   // v6.2
  };
  if (resigned) {
    // v5.3: left part-way (Restart, Home …) while the evaluation is level or better for White
    // (0.00 or above, the latest one known): a draw, with no +score. Behind, or not known yet: a loss.
    if (levelOrAhead()) { track(send({...base, p_result: "draw", p_score: 0, p_accuracy: null, p_resigned: false, p_game: gameRecord("draw")})); return; }
    track(send({...base, p_result: "loss", p_score: 0, p_accuracy: null, p_resigned: true, p_game: gameRecord(true)})); return;
  }

  const result = gameResult() || "loss";
  // Time on the game clock (your own thinking time), for a win: the position card's
  // "Fastest win" (from v3.19)
  // (the clock starts on the first tick after your first move, so a win straight away is 0)
  const secs = result !== "win" ? null : G.t0 === null ? 0
             : Math.max(0, Math.floor(((G.tEnd === null ? Date.now() : G.tEnd) - G.t0) / 1000));   // whole seconds, as the Time figure shows them (v5.3; rounded before)
  const started = Date.now();
  const early = gameRecord(false);   // in case another game starts before the analysis is done
  let done; track(new Promise(r => done = r));   // still to be sent while the +score is worked out (v5.8)
  (function wait(){
    const same = G.ver === ver;
    const a = same ? whiteAccuracy() : null;
    if (a === null && same && Date.now() - started < WAIT_MS) { setTimeout(wait, 300); return; }
    const p = a === null ? null : plusRating(a);
    const counts = same ? {   // the move ratings may have filled in while waiting
      p_mistakes: (G.rated || []).filter(r => r.cls === "mist").length,
      p_blunders: (G.rated || []).filter(r => r.cls === "blun").length
    } : {};
    send({...base, ...counts, p_result: result,
          p_score: p === null ? 0 : round1(p),
          p_accuracy: a === null ? null : round1(Math.min(100, Math.max(0, a))),
          p_resigned: false,
          ...(secs === null ? {} : {p_seconds: secs}),
          p_game: same ? gameRecord(false, {plus: p, accuracy: a, moveScore: moveScore()}) : early}).finally(done);
  })();
}

/* ---------- signed-out games, counted anonymously (v6.2) ---------- */
// The kind of device, broadly: an iPad's Safari presents itself as a Mac, so a Mac with a touch screen is a tablet
export function deviceKind(){
  const ua = navigator.userAgent || "", touch = (navigator.maxTouchPoints || 0) > 1;
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && touch)) return "tablet";
  if (/Android/.test(ua) && !/Mobile/.test(ua)) return "tablet";
  if (/iPhone|iPod|Mobile|Android/.test(ua)) return "phone";
  return "computer";
}
// Website, or the iPhone or Android app (Capacitor, when the apps exist)
export function platformKind(){
  const c = window.Capacitor, p = c && c.getPlatform ? c.getPlatform() : "web";
  return p === "ios" ? "ios-app" : p === "android" ? "android-app" : "website";
}
function anonPlay(resigned){
  const id = gameId();
  if (!id || typeof fetch === "undefined") return;
  const result = resigned ? (levelOrAhead() ? "draw" : "loss") : (gameResult() || "loss");
  const body = {p_position_id: id, p_day: dayFor(id), p_try: Math.max(1, Math.min(999, G.attempt || 1)),
                p_result: result, p_device: deviceKind(), p_platform: platformKind()};
  track(fetch(SB_URL + "/rest/v1/rpc/record_anon_play", {method: "POST", keepalive: true,
    headers: {apikey: SB_KEY, "Content-Type": "application/json"}, body: JSON.stringify(body)}).catch(() => {}));
}

/* Tries still being sent (v5.8). Going back to My games leaves this page, which would stop a
   save part-way, so js/controls.js waits for them first (at most ms). */
const pending = new Set();
function track(p){ pending.add(p); p.finally(() => pending.delete(p)); return p; }
export function settled(ms = 8000){
  if (!pending.size) return Promise.resolve();
  return Promise.race([Promise.allSettled([...pending]), new Promise(r => setTimeout(r, ms))]);
}

const round1 = x => Math.round(x * 10) / 10;

// Send one try, and any kept from before (oldest first). An item is a record_try body, or
// {fn, body} for another function (record_play).
async function send(t){
  const list = readUnsent();
  list.push(t);
  writeUnsent([]);
  const keep = [];
  let sent = false;   // v6.7: a try was saved, so the rating may have moved
  for (const item of list) {
    try {
      if (item.fn) await rest("rpc/" + item.fn, {method: "POST", body: item.body});
      else {
        // A database from before v4.16 has no p_game, from before v4.2 no p_moves, and from
        // before v3.19 no p_seconds: if the try is refused, send it again without them, newest first
        let body = item;
        for (const drop of [null, "p_solution_watched", "p_tip_opened", "p_from_rec", "p_game", "p_moves", "p_seconds"]) {
          if (drop) {
            if (!(drop in body)) continue;
            const {[drop]: _, ...rest0} = body; body = rest0;
          }
          try {
            await rest("rpc/record_try", {method: "POST", body});
            if (isTrainingId(body.p_position_id) || body.p_from_rec) refreshRecommended();   // v8.0: a player course's position too   // its due day moved on: the next one for the tile (v5.5)
            sent = true;
            break;
          }
          catch (e) {
            const older = (e.status === 404 || e.status === 400) && ("p_solution_watched" in body || "p_tip_opened" in body || "p_from_rec" in body || "p_game" in body || "p_moves" in body || "p_seconds" in body);
            if (!older) throw e;
          }
        }
      }
    } catch (e) {
      // Offline, or the service is down: try again next time. A refusal (e.g. too old): drop it.
      if (e instanceof TypeError || !e.status || e.status >= 500 || e.status === 401) keep.push(item);
    }
  }
  if (keep.length) writeUnsent(readUnsent().concat(keep));
  if (sent) syncRating();
}
function readUnsent(){
  try { const a = JSON.parse(localStorage.getItem(UNSENT) || "[]"); return Array.isArray(a) ? a : []; } catch (e) { return []; }
}
function writeUnsent(a){
  try { if (a.length) localStorage.setItem(UNSENT, JSON.stringify(a.slice(-20))); else localStorage.removeItem(UNSENT); } catch (e) {}
}

/* ---------- tries today from the database (from v3.14) ---------- */
// When a game starts: fetch the tries today at this position (all opponent strengths) and,
// if there are more than this browser knows about, use that number: for the restart badge,
// which try this game is (and so its +score), and the start screen.
export async function syncTries(){
  if (PE_TEST || !signedIn() || !G.fen0) return;
  const id = gameId();
  if (!id) return;
  const fen = G.fen0, ver = G.ver;
  try {
    const q = "&position_id=eq." + encodeURIComponent(id) + "&day=eq." + dayFor(id);
    // v6.2: whether the tip was opened today too (a database from before v6.2 has no tip_opened)
    const rows = await rest("results?select=tries,wins,tip_opened" + q)
      .catch(() => rest("results?select=tries,tip_opened" + q)).catch(() => rest("results?select=tries" + q));
    const w = (rows || []).reduce((s, r) => s + (r.wins || 0), 0);   // v6.14: wins today, for the status line
    if (winsAtLeast(fen, w)) {
      if (G.ver === ver) updateStatus();
      if (!$("#start").classList.contains("gone")) startMeta();   // v7.1: Today's endgame's tick
    }
    if ((rows || []).some(r => r.tip_opened)) markTipOpened(id);
    const n = (rows || []).reduce((s, r) => s + (r.tries || 0), 0);
    if (!triesAtLeast(fen, n)) return;
    if (G.ver === ver && G.chess && !G.chess.history().length && !G.endShown) G.attempt = readAttempts() + 1;
    updateUndo(); updateTip(); updateStatus();   // v6.2: a daily position's tip shows from the second try
    if (!$("#start").classList.contains("gone")) startMeta();
  } catch (e) {}   // offline: this browser's count is used
}
/* ---------- streak and daily wins from the account (from v4.9; streak from v4.10) ---------- */
// profiles.streak / streak_last_day (G.acct: the streak shown everywhere while signed in) and
// profiles.daily_wins / daily_wins_last_day (G.dw: the streak screen's badge). Fetched when the
// page opens and when a game starts. An older copy than this page already has is ignored (a game
// still being saved), so a day is never counted twice.
const newer = (a, b) => !b || (a.last || "") > (b.last || "") || (a.last === b.last && a.n >= b.n);
let mixed = false;   // set in initCloud()
/* v9.6: a win at an earlier daily counts too, once, if you finished a try there on its own day (UK time). Whether
   this game's would is asked as it starts (daily_win_open): {id, open}. counted: added on this page, so a win still
   being saved isn't added twice. A database from before v9.6 has no answer: only today's, on the day, as before */
let late = null;
const counted = new Set();
const ukDay = () => new Intl.DateTimeFormat("en-CA", {timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit"}).format(new Date());
async function syncLate(){
  late = null;
  const id = G.fen0 ? gameId() : null;
  if (PE_TEST || !signedIn() || !/^D/.test(id || "")) return;
  const me = late = {id, open: false};
  try { me.open = await rest("rpc/daily_win_open", {method: "POST", body: {p_position: id}}) === true; } catch (e) {}
}
// A game just won (js/results.js): adds one to the daily wins if it should; true if it did. The database does the same (record_try)
export function countDailyWin(){
  const id = gameId();
  if (!G.dw || !id || counted.has(id)) return false;
  const today = isTodays() && TODAY.saved && TODAY.day === ukDay();   // a page left open past midnight still has yesterday's: an earlier day's
  if (today ? G.dw.last === TODAY.day : !(late && late.id === id && late.open)) return false;
  counted.add(id);
  G.dw = {n: G.dw.n + 1, last: today ? TODAY.day : G.dw.last};
  return true;
}
export async function syncAccount(){
  if (PE_TEST || !signedIn()) { G.acct = null; G.dw = null; return; }
  try {
    const r = await rest("profiles?select=streak,streak_last_day,daily_wins,daily_wins_last_day");
    const p = r && r[0];
    if (!p) return;
    if (typeof p.streak === "number") {
      const a = {n: p.streak, last: p.streak_last_day};
      if (newer(a, G.acct)) G.acct = a;
      // v9.4: signed in since before v9.4, when this browser's streak also went up on days played signed in:
      // the account has those days, so they aren't left for the next new account to take
      if (mixed && a.n >= readLocalStreak().n) clearLocalStreak();
      mixed = false;
      keepAcctStreak(G.acct);
    }
    if (typeof p.daily_wins === "number" && (!G.dw || p.daily_wins >= G.dw.n)) G.dw = {n: p.daily_wins, last: p.daily_wins_last_day};
    if (!$("#start").classList.contains("gone")) startMeta();   // the greeting's streak
  } catch (e) {}   // offline: this browser's streak is shown, and no badge
  syncRating();
}
/* ---------- player rating (v6.7) ---------- */
// profiles.rating and rated_games (G.rating: shown on the start screen). The database works it out
// when a try is saved (record_try), so it's fetched again after each try is sent. Fetched on its own,
// so a database without it doesn't stop the streak above.
export async function syncRating(){
  if (PE_TEST || !signedIn()) { G.rating = null; return; }
  try {
    const r = await rest("profiles?select=rating,rated_games");
    const p = r && r[0];
    G.rating = p && typeof p.rating === "number" ? {r: p.rating, n: p.rated_games || 0} : null;
  } catch (e) { return; }   // offline: keep what's shown
  if (!$("#start").classList.contains("gone")) startMeta();
}
// v6.10: today's rating change for the streak screen ("+8 increase today"): the rated games since
// midnight on this device's clock (rating_games, the player's own rows). Null when it can't be told.
export async function ratingToday(){
  if (PE_TEST || !signedIn()) return null;
  const d = new Date(); d.setHours(0, 0, 0, 0);
  try {
    const r = await rest("rating_games?select=change&played_at=gte." + encodeURIComponent(d.toISOString()));
    return (r || []).reduce((s, x) => s + (x.change || 0), 0);
  } catch (e) { return null; }
}
// v6.10: after a game that may be rated (js/results.js): once it's saved, the rating again, and how it
// moved: {from, to, n}, or null if it didn't move (or couldn't be told)
export async function ratingAfter(was){
  await settled(WAIT_MS + 5000);
  await syncRating();
  if (!was || !G.rating || G.rating.r === was.r) return null;
  return {from: was.r, to: G.rating.r, n: G.rating.n};
}
// A new account takes over this browser's streak (from v4.10): once, on the first sign-in of an
// account made in the last day, if the streak is still going (played today or yesterday) and
// longer than the account's. The database checks all of that (adopt_streak).
async function adoptStreak(){
  const r = readLocalStreak();
  if (PE_TEST || !signedIn() || !r.last || r.n < 1) return;
  try {
    const n = await rest("rpc/adopt_streak", {method: "POST", body: {p_n: r.n, p_last: r.last}});
    if (n === r.n || n === r.n + 1) clearLocalStreak();   // v9.4: taken (+1: the account had played today too), so only once
  } catch (e) {}
}
document.addEventListener("pe-signed-in", () => { G.acct = null; G.dw = null; adoptStreak().then(syncAccount); });
document.addEventListener("pe-signed-out", () => { late = null; counted.clear(); G.acct = null; G.dw = null; G.rating = null; if (!$("#start").classList.contains("gone")) startMeta(); });
// Set-up: called by js/app.js after initFavourites (which sets G.onLoad)
export function initCloud(){
  const before = G.onLoad;
  G.onLoad = () => { if (before) before(); syncTries(); syncLate(); syncAccount(); };
  mixed = signedIn() && !hasAcctCopy();
  syncTries(); syncLate(); syncAccount();
}
