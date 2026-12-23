/* playendgames+ – js/clock.js
   The game clock.
   One of the app's script files (modules): what it uses from the others is listed below. */

import { $ } from "./dom.js";
import { G } from "./state.js";
import { render, updatePlus } from "./screen.js";
import { TODAY } from "./positions.js";
import { isTraining } from "./train-core.js";
import { buzz } from "./haptics.js";

/* =====================================================================
   4. GAME CLOCK
   Starts on the first move, stops at game end, restarts after an undo.
   Counts down from CLOCK_LIMIT seconds (5:00). It runs while the engine
   thinks too, and pauses while the Oops box or the Restart question shows.
   At 0:00 Today's endgame ends as a loss on time. v8.9: every other game goes on, counting up as
   +0:01, +0:02 …, for 10 off the +score once (js/screen.js plusRating); Today's endgame, clockEnds(): the last minute shows in red (the last 30 seconds
   before v4.4). From v4.4 the phone also buzzes as time runs down: twice at 1:00, then once
   at 0:50, 0:40, 0:30, 0:20 and 0:10, then every 2 seconds (0:08, 0:06, 0:04, 0:02), see BUZZ_AT.
   No clock while "Watch solution" plays.
   COUNTDOWN ON / OFF
   The player chooses in Settings > Time: "With 5 minute clock" (the default)
   or "No clock" (no limit; the Time figure counts up).
   The choice is saved in this browser as "pe-clock" and is read when each game
   starts (G.limit), so changing it never affects a game in progress.
   To switch the countdown off for everyone, set CLOCK_LIMIT to 0: the Time setting
   is then ignored and every game has no limit. To change the length, change CLOCK_LIMIT
   (and the "With 5 minute clock" wording in Settings).
   ===================================================================== */
export const CLOCK_LIMIT = 300;   // seconds (300 = 5 minutes); 0 = countdown off for everyone
export const CLOCK_LOW = 60;      // seconds left when the clock turns red (30 before v4.4)
// Seconds left at which the phone buzzes (js/haptics.js). Empty list = no buzzes.
export const BUZZ_AT = [60, 50, 40, 30, 20, 10, 8, 6, 4, 2];
/* The clock stops while Black (the engine) is thinking, so it only counts your own
   thinking time. Applies to both Time settings. While stopped for any reason (Black's move,
   the Oops box, the Restart question) the label above the figure reads "Paused" and the
   figure is dimmed. Set to false to let the clock run during Black's moves again. */
export const CLOCK_PAUSE_FOR_BLACK = true;
// Time limit for a new game, in seconds (0 = no limit), from Settings > Time
export function clockLimit(){ return $("#clockset").value === "off" ? 0 : CLOCK_LIMIT; }
// v8.9: only Today's endgame ends when the clock runs out
export const clockEnds = () => !!G.fen0 && G.fen0 === TODAY.fen && !isTraining();
// v8.9: a study is open over the game (not a tip): the clock waits
const studyOpen = () => { const c = $("#tipcard"), b = $("#tip-b"); return !!c && !c.hidden && !!b && b.dataset.is === "Study"; };
export function tick(){
  const c = G.chess; if (!c) return;
  // Is the clock stopped right now (game still going)? Black thinking, Oops box or Restart question
  const blackMove = CLOCK_PAUSE_FOR_BLACK && G.busy;
  const held = G.paused || G.confirming || blackMove || !!G.peek || studyOpen();   // v6.19: paused while Watch plays the line
  // Time's up. Stop the clock at exactly the limit, cancel any engine reply or premove, end the game.
  if (G.limit && clockEnds() && G.t0 !== null && G.tEnd === null && !G.timeUp && !c.rulesOver()
      && !held && Date.now() - G.t0 >= G.limit * 1000) {
    G.timeUp = true; G.tEnd = G.t0 + G.limit * 1000;
    G.ver++; G.busy = false; G.sel = null; G.pre = null; G.preSel = null;
    render();
  }
  if (G.t0 !== null) {
    if (c.game_over() || held) { if (G.tEnd === null) G.tEnd = Date.now(); }   // stopped at the end; paused while Black thinks, the Oops box or the Restart question shows
    else if (G.tEnd !== null) { G.t0 += Date.now() - G.tEnd; G.tEnd = null; }   // resume, skipping the paused time
  } else if (c.history().length) G.t0 = Date.now();
  const ms = G.t0 === null ? 0 : (G.tEnd === null ? Date.now() : G.tEnd) - G.t0;
  $("#clock").dataset.state = G.t0 === null ? "idle" : G.tEnd === null ? "run" : "end";
  // Show that the clock is paused (only once it has started, and not after the game ends)
  const showPaused = G.t0 !== null && held && !c.game_over();
  if (showPaused) $("#clock").dataset.paused = ""; else delete $("#clock").dataset.paused;
  $("#clk-lb").textContent = showPaused ? "Paused" : "Time";
  // Once the game is over (result screen, and the board behind it) the Time figure always
  // shows the time taken, never the time left, in the normal colour
  const over = Math.floor((ms - G.limit * 1000) / 1000);   // v8.9: whole seconds past the limit
  if (G.limit && over >= 0 && !clockEnds() && !c.game_over()) {   // v8.9: over time: red, no glow, pulses or buzzes
    $("#clk").textContent = over ? "+" + Math.floor(over / 60) + ":" + String(over % 60).padStart(2, "0") : "0:00";
    $("#clock").dataset.low = ""; delete $("#clock").dataset.final;
    if (over && G.overAt !== G.ver) { G.overAt = G.ver; updatePlus(); }   // the 10 off shows straight away
    return;
  }
  if (G.limit && !c.game_over()) {
    // Countdown: whole seconds left, rounded up so it shows 5:00 until a full second has gone
    const left = Math.max(0, Math.ceil((G.limit * 1000 - ms) / 1000));
    $("#clk").textContent = Math.floor(left / 60) + ":" + String(left % 60).padStart(2, "0");
    if (left <= CLOCK_LOW && G.t0 !== null) $("#clock").dataset.low = ""; else delete $("#clock").dataset.low;
    // Soft red glow round the Time box in the last 10 seconds, while the clock runs (v4.13)
    if (left <= 10 && G.t0 !== null && G.tEnd === null) $("#clock").dataset.final = ""; else delete $("#clock").dataset.final;
    // Time warning buzz: once per mark, only while the clock is running (not paused or before the first move)
    if (left > BUZZ_AT[0]) G.buzzed = null;
    else if (G.t0 !== null && G.tEnd === null && G.buzzed !== left && BUZZ_AT.includes(left)) {
      G.buzzed = left; buzz(left === BUZZ_AT[0] ? 2 : 1);
      pulse(left === BUZZ_AT[0] ? 2 : 1);   // and the figure pulses, which you can see on an iPhone too (v4.13)
    }
    return;
  }
  delete $("#clock").dataset.low; delete $("#clock").dataset.final;
  const s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), sec = String(s % 60).padStart(2, "0");
  $("#clk").textContent = s ? (h ? h + ":" + String(m).padStart(2, "0") + ":" : m + ":") + sec : "–";
}
setInterval(tick, 100);   // update the clock ten times a second

/* Clock pulse (v4.13): at each buzz mark the figure grows to about 1.3x and flashes a stronger
   red for about 0.3 s (twice at 1:00), as the iPhone can't buzz from Safari. With reduce
   motion on, it only flashes. G.pulses counts them (for the automatic checks). */
export const PULSE_GAP_MS = 380;
function pulse(times){
  const el = $("#clk");
  for (let i = 0; i < times; i++) setTimeout(() => {
    el.classList.remove("pulse"); void el.offsetWidth; el.classList.add("pulse");
    G.pulses = (G.pulses || 0) + 1;
  }, i * PULSE_GAP_MS);
}
$("#clk").addEventListener("animationend", e => e.target.classList.remove("pulse"));
