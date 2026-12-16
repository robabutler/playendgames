/* playendgames+ – js/today.js
   Today's position, from the database (from v3.5).
   Uses nothing from the other files, so js/main.js can run it before the rest of the app.

   loadToday() asks the positions table for the position whose daily_date is today (UK time).
   The database's own rules only let the site see today's position, so it simply asks for
   the latest dated one it is allowed to see. It fills in `today`, which js/positions.js
   shares with the rest of the app as TODAY:
     id    – the position's code, e.g. "D6759672": shown as "Position …" and in the share text
     name  – description under the buttons on the start screen (the title, or the material)
     fen   – the starting position (White to move; the computer plays Black)
     day   – the position's daily_date: tries are saved against this day
     saved – true when it came from the database, so tries can be saved to the account
     setBy – first name of the player who set it up (positions.set_by_name, from v3.8), shown
             as "Set up by …" on the start screen; null for none
     source – where it came from (positions.source, from v3.9), e.g. "From a game Kasparov
             won": shown on the start screen in place of "Set up by …"; null for none
     difficulty – beginner / intermediate / master / grandmaster (positions.difficulty, worked
             out from the engine rating): the level badge (from v4.3, js/level.js); null for none

   If the database has no position for today, or can't be reached within WAIT_MS, the
   built-in position below is played and tries aren't saved to the account. */

/* v6.8.1: the test copy (uat.playendgames.com, or a .pages.dev preview) has its own database,
   playendgames-uat, so testing never touches live players' data. Same rule as UAT in index.html. */
const SB_UAT = /^uat\./.test(location.hostname) || /\.pages\.dev$/.test(location.hostname);
export const SB_URL = SB_UAT ? "https://abcuuwnytjmciszicwhh.supabase.co" : "https://xsxnqamuvterdsabmdyt.supabase.co";
export const SB_KEY = SB_UAT ? "sb_publishable_-nOICM6Vh1ELQPmS_zJFnA_yYjlFjm0" : "sb_publishable_IbyPv6zW33ChyhF0IDfjng_e4s4lD81";   // public key; see js/account.js (also used by js/shared.js)
const WAIT_MS = 4000;

export const today = {
  id: "D1",
  name: "Knight+2 pawns vs Bishop",
  fen: "8/p5k1/1b6/8/6P1/4PNK1/5P2/8 w - - 0 1",
  day: null,
  saved: false,
  setBy: null,
  source: null,
  difficulty: null
};

export async function loadToday(){
  const ctl = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = ctl ? setTimeout(() => ctl.abort(), WAIT_MS) : null;
  try {
    const ask = cols => fetch(SB_URL + "/rest/v1/positions?select=" + cols
      + "&daily_date=not.is.null&order=daily_date.desc&limit=1",
      {headers: {apikey: SB_KEY}, signal: ctl ? ctl.signal : undefined});
    let r = await ask("id,fen,title,material,daily_date,set_by_name,source,difficulty");
    if (r.status === 400) r = await ask("id,fen,title,material,daily_date,set_by_name,source");   // database without difficulty
    if (r.status === 400) r = await ask("id,fen,title,material,daily_date");   // database without set_by_name yet
    if (!r.ok) return;
    const rows = await r.json();
    const p = Array.isArray(rows) && rows[0];
    if (!p || !p.id || !p.fen || !p.daily_date) return;
    Object.assign(today, {id: p.id, name: p.title || p.material || "Today’s endgame",
                          fen: p.fen, day: p.daily_date, saved: true,
                          setBy: (p.set_by_name || "").trim() || null,
                          source: (p.source || "").trim() || null,
                          difficulty: p.difficulty || null});
  } catch (e) {
    // offline, or too slow: keep the built-in position
  } finally {
    if (timer) clearTimeout(timer);
  }
}
