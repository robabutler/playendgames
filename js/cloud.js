/* playendgames+ – js/cloud.js
   Saving tries to the player's account (from v3.4).
   One of the app's script files (modules): what it uses from the others is listed below.

   When a signed-in player finishes a game of today's position, or leaves one part-way
   (Restart, Home, Today's endgame, or starting again from the "Oh no…" box), the try is
   sent to the database with one call: record_try (supabase/migrations). The database does
   the counting (tries, wins, best score, streak), so nothing here can change those figures.
   - Only today's position counts, at the opponent strength chosen in Settings, and only when
     it came from the database (from v3.5: TODAY.saved, see js/positions.js). The try is saved
     against the position's own day (TODAY.day), so it always matches the positions table.
     My endgames boards, and the built-in fallback position, aren't saved.
   - A finished game waits for its +rating, which comes once Stockfish has rated every move
     (usually within a second or two). If the player starts another game first, it is saved
     without one, as 0.
   - A game left part-way counts as resigned: a loss with a +rating of 0, as in the
     streak and tries count in this browser.
   - If saving fails because the player is offline, the try is kept in this browser
     ("pe-unsent", at most 20) and sent with the next one. The database only accepts tries
     from today or yesterday, so older ones are dropped.
   - Signed out: nothing is sent. The streak and tries in this browser work as before. */

import { $ } from "./dom.js";
import { TODAY } from "./positions.js";
import { G } from "./state.js";
import { gameResult, plusRating, whiteAccuracy } from "./screen.js";
import { rest, signedIn } from "./account.js";

const UNSENT = "pe-unsent";
const WAIT_MS = 20000;   // longest wait for a finished game's +rating

// Call when a try ends: resigned = true for a game left part-way
export function saveTry(resigned){
  if (PE_TEST || !signedIn() || !TODAY.saved || !G.chess || G.watch || G.fen0 !== TODAY.fen) return;
  const ver = G.ver;
  const base = {
    p_day: TODAY.day,
    p_position_id: TODAY.id,
    p_strength: $("#lvl").value,
    p_takebacks: Math.max(0, Math.min(3, 3 - G.undos)),
    p_mistakes: (G.rated || []).filter(r => r.cls === "mist").length,
    p_blunders: (G.rated || []).filter(r => r.cls === "blun").length
  };
  if (resigned) { send({...base, p_result: "loss", p_score: 0, p_accuracy: null, p_resigned: true}); return; }

  const result = gameResult() || "loss";
  const started = Date.now();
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
          p_resigned: false});
  })();
}

const round1 = x => Math.round(x * 10) / 10;

// Send one try, and any kept from before (oldest first)
async function send(t){
  const list = readUnsent();
  list.push(t);
  writeUnsent([]);
  const keep = [];
  for (const item of list) {
    try {
      await rest("rpc/record_try", {method: "POST", body: item});
    } catch (e) {
      // Offline, or the service is down: try again next time. A refusal (e.g. too old): drop it.
      if (e instanceof TypeError || !e.status || e.status >= 500 || e.status === 401) keep.push(item);
    }
  }
  if (keep.length) writeUnsent(readUnsent().concat(keep));
}
function readUnsent(){
  try { const a = JSON.parse(localStorage.getItem(UNSENT) || "[]"); return Array.isArray(a) ? a : []; } catch (e) { return []; }
}
function writeUnsent(a){
  try { if (a.length) localStorage.setItem(UNSENT, JSON.stringify(a.slice(-20))); else localStorage.removeItem(UNSENT); } catch (e) {}
}
