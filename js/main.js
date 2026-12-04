/* playendgames+ – js/main.js
   The app's starting point: index.html loads only this file.
   From v3.5 it first fetches today's position from the database (js/today.js), and only
   then loads the app itself (js/app.js, which loads the other files). That way every part
   of the app starts with today's position already in place. */

import { loadToday } from "./today.js";

await loadToday();
await import("./app.js");
