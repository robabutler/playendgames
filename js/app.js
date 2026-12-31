/* playendgames+ – js/app.js
   The app itself: js/main.js loads this file once today's position is in (from v3.5), and
   it loads the others.
   Each file says at its top what it uses from the others ("import") and marks what it shares
   ("export"), so the browser works out the loading order itself. They are listed here in the
   order they are set up; the last three set up the buttons, the start screen and sign-in. */

import "./dom.js";
import "./pieces.js";
import { TODAY } from "./positions.js";
import { G } from "./state.js";
import { plusRating } from "./screen.js";
import "./clock.js";
import "./moves.js";
import { Engine } from "./engine.js";
import "./analysis.js";
import { shareText } from "./results.js";
import "./storage.js";
import "./controls.js";
import "./startup.js";
import "./account.js";   // sign-in (Supabase)
import { initCloud } from "./cloud.js";   // saving tries to the account
import { initFavourites } from "./favourites.js";   // the heart and the favourites in My endgames
import { initShared } from "./shared.js";   // shared links: playendgames.com/?p=D1234567 (from v3.17)
import { gamePgn } from "./gamelog.js";   // the game record (from v4.16)
import { initPar } from "./par.js";   // par and the move score on the result screen (from v4.21)
import { initRecords } from "./records.js";   // Best / Fastest on the result screen (from v5.1)
import { initTraining } from "./training.js";   // training positions, the Recommended tile, tips (from v5.5)
import { initCourses } from "./courses.js";   // v6.16: courses for players (My course, a course’s page)
import { initPc } from "./pcourses.js";   // v8.0: player courses (the Courses page, the editor, ?c= links)
import { initHistory } from "./history.js";   // v8.9: Daily endgames, from the result screen
import "./keymoments.js";   // key moments on the result screen (from v4.16)
import { initReportsNav } from "./rpnav.js";   // My progress on this page (from v6.9; js/reports.js loads when it first opens)
import { initMenu } from "./menu.js";   // v9.0: the Account menu and its pages
import { initBoards } from "./boards.js";   // v10.2: Board colours, from Settings
import { initNeedAccount } from "./needacct.js";   // v10.0: My endgames and My progress need an account
import { initHold } from "./hold.js";   // v10.8: Hold the draw
import { initVersion } from "./version.js";   // v8.7: reloads an old page once a newer version is live

/* A few parts of the app, reachable from the browser's developer console and used by the
   automatic checks (tests/check.py): PE.G is the game in progress, PE.TODAY today's position,
   PE.Engine the engine, PE.shareText() the share text, PE.gamePgn() the game record as PGN (v4.16). */
// PE.plusRating(a) (v6.11): the +score for accuracy a
window.PE = { G, TODAY, Engine, shareText, gamePgn, plusRating };

initNeedAccount();   // first: the addresses below may ask for an account (js/needacct.js, from v10.0)
initFavourites();
initTraining(); // training positions, the Recommended tile and tips (js/training.js, from v5.5)
initCourses();  // v6.16: My course (js/courses.js)
initPc();       // v8.0: player courses (js/pcourses.js)
initHistory();  // v8.9: Daily endgames (js/history.js)
initCloud();   // tries today from the database, per position (js/cloud.js, from v3.14)
initHold();    // is this game one to draw? (js/hold.js, from v10.8)
initPar();     // par for the move score (js/par.js, from v4.21)
initRecords(); // your records at the position (js/records.js, from v5.1)
initShared();  // opens a position from a shared link, if the address has one
initReportsNav();   // My progress: the start screen button, Back and Home (js/rpnav.js, from v6.9)
initBoards();
initMenu();      // the Account menu (js/menu.js, from v9.0)
initVersion();   // js/version.js, from v8.7
