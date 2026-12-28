# playendgames+ – guide for Claude

A map of the code and the release routine, so a build doesn't start with searching. Keep it short and
up to date: add a line when a file's job changes. Not published on the site (.assetsignore).

## Working with Rob
- Tweaks arrive one at a time and go on a numbered project doc "playendgames – vX.Y list". "Build it"
  builds the whole list as one version; "merge it" merges into uat; "make it live" merges uat into main.
- After each build, write the project doc "playendgames vX.Y changes.txt" (same style as earlier ones).
- Database changes are applied only with Rob's go-ahead: UAT project playendgames-uat
  (abcuuwnytjmciszicwhh) first, live playendgames-live (xsxnqamuvterdsabmdyt) only when making it live.
- Design: Inter only, logo D, blue accent (var(--accent)). British English in the app's wording.
- Save tokens: few, large steps. Read only the files below that the change needs; batch edits; run
  only the relevant checks for small changes (GitHub runs the full suite on the PR); don't poll the
  Cloudflare deploy after merging; screenshot only for real layout changes.

## Branches and release
- Branches: `uat` (uat.playendgames.com) and `main` (playendgames.com), both deployed by Cloudflare
  Workers Builds. Build on a branch `uat-vX.Y`, PR into `uat`; "make it live" = PR `uat` into `main`.
- Clone: `git clone --depth 1 -b uat https://github.com/robabutler/playendgames`.
- PRs: GitHub GraphQL isn't available, so use `gh api repos/robabutler/playendgames/pulls -f ...` and
  `gh api -X PUT .../pulls/N/merge -f merge_method=merge`. Add the label `expected-visual-change`
  when players will see a difference (else the screen comparison fails).
- "Workers Builds" checks on PR branches always fail (only uat and main deploy): ignore them; the
  `checks` run must pass.
- Version bump: every `?v=X.Y"` and `APP_VERSION = "X.Y"` in index.html and admin.html
  (`sed -i 's/?v=6\.13"/?v=6.14"/g; s/"6\.13" + (UAT/"6.14" + (UAT/' index.html admin.html`),
  and version.json (v8.7: an open older page reloads itself once this says a newer version; the checks fail if it doesn't match).
- Database changes: a new file supabase/migrations/YYYYMMDD_vX.Y_name.sql. Only add things, so the
  version on live keeps working; the app falls back when a new parameter or column isn't there yet
  (see the drop list in js/cloud.js send()). record_try is changed by editing its definition with
  replace() (see the v6.2 and v6.11 migrations).

## Checks
- `python3 tests/check.py --site .` (Playwright, about 5 minutes, 170+ checks; output in tests/output/).
  Helpers: `app(page, expr)`, `record()`/`check()`, `mate_in_one(page)`; `window.PE` exposes G, TODAY,
  Engine, shareText, gamePgn, plusRating for the checks.

## Files
- index.html – every screen's markup (game, result #end, streak #streak, start, the Account menu #account and its
  pages .ac-scr (v9.0: #profile #settings #howto #words #about #privacy #credits), My endgames, Set up a position #edit, My progress #reports); version numbers at the bottom.
- style.css – all styles (streak screen ~#streak, result screen #end, board #board). reports.css: My games.
- admin.html + js/adminpage.js – the admin page (list, position page with v6.19's header figures statsHtml() and floating Save paintSave(), calendar, Confirm (v7.2: then the next Provisional, nextProvisional()), tips (above Details from v6.21), play stats; v6.21: Solution and Play on the page's own board tStart()/tStop()/tTap() (the game over the page, js/testmode.js, no longer used); v6.15: the Courses
  box openCourses() with Live / In development, and Copy as training / daily openCopy(), found by fen_key twinOf()).
  v9.5: "Tip comments:" under the tip's Save (#tip-com, loadTipCom()): position_tip_comments, one row per position, admins only, read-only on the page;
  no row shows "No comments". Whoever drafts a tip writes the row in SQL. The comments themselves never go in this public repo.
  v9.6: Notes are in position_notes (admins only), all loaded with the list (loadNotes()) and put on each row as r.notes; positions.notes goes with
  20261227_v9.6_after_live.sql. Never save a note that wasn't loaded: an empty p_notes deletes it. Player courses: Feature / Stop featuring / Keep featuring (admin_feature_course).
- js/main.js → js/app.js – start-up and the module list; app.js sets window.PE.
- js/state.js – G (shared game state, fields listed at the top) and loadFen() (a new game: resets G).
- js/moves.js – your moves, premoves, takeback undo(), Black's reply engineMove() (held after a slip
  from v6.11: G.held, playHeld()). v9.0: opponentElo() is always Infinity: full-strength Stockfish, 1 second a move, no strength setting.
- js/analysis.js – analysis, move ratings (rateAt, rateLoss), resultWorse(), and the two boxes (oops():
  only "oops", when the result got worse: "There was better…" and Show best went in v9.0; updateSlip()). v7.0: #slip sits under the board in
  #under, in place of #status and #helprow (.under.slipped), the area one height while playing (.under.fix).
- js/screen.js – render() (board, your move in its rating colour, the boxes' arrows slipArrow()), status
  line ("First try today: …" / "Try N (won n): …"), v6.20's Tip/Hint/Watch row under the board paintHelp() (Tip: train-core updateTip), useHint(), hintOn(), readouts,
  plusRating() (+score).
- js/results.js – result screen showEnd(), streak screen showStreak()/drawBadge()/drawRating() (v9.7: rating and
  streak side by side first, then the badge card "16 won · next badge at 25", then Close #stk-x; a tap anywhere closes it too; deltaPill() +8/+1),
  v9.6: its title is "My scoreboard"; a first win at an earlier daily counts if it was tried on its day: cloud.js syncLate() (daily_win_open) and countDailyWin(),
  private.count_daily_win and private.daily_wins_counted in the database,
  the share text (v7.2: plain +score, shieldLine() 🛡️10+).
- js/controls.js – buttons and screens (v7.1: Today's endgame's calendar or tick paintToday(); Oops box buttons, Home and its "Leave this game?" box #rsc (v7.2: says draw/loss by cloud.js levelOrAhead, saved as said via G.leaveAs; leaving can show the streak screen, then goBack(true)), Settings,
  My endgames, editor, sharing).
- js/cloud.js – saving tries (saveTry → record_try), syncTries, streak/daily wins/rating from the
  account, solutionWatched() went in v8.9.
- js/train-core.js – strength, tips (tipOpenedToday, 5 off; v7.2: every tip from the first try), v8.9: the solution's 10 off went with Watch a solution.
- js/endgame.js – v9.7: an endgame's row and its opened block, shared by a course's page, Endgames, Daily endgames and My level: rowHtml() (the row opens, chevron();
  the round ▶ GO or padlock LOCK .crs-go plays), infoHtml() (level, category(fen) from the pieces, Won / Best +score / Fastest win beside the board, in place of Play), SHOW_GAMES 3.
  Imports nothing (reports.js uses it, and can be newer than the page). The figures: reports.js recordAt(id) (all time, from results); Won on My level follows its period.
  v9.8: the heart top right of the details (infoHtml's fav: {id, title, on}; none on a locked daily, as a favourite can always be played): favourites.js tapHeart()/paintHearts(),
  which also sends "pe-favs" to a game's review; reports.js has no favourites list of its own now. A loss shows its real +score, only a resignation +0 (reports.js fetchGames()).
- v9.8: a first visit's How to play has "Start with an easy win" (controls.js #howto-easy: Ladder mate, G.easy; not signed in or at a link, startup.js) and "Go to the start page"
  (#howto-close, else "Got it"); won, the result screen's box is #end-today (courses.js endCourseCard(won)). How to play is four points (.ht-l).
- v9.9: About and Privacy use the same list (.ht-l); "Scoring and rules" went. Privacy's points must match "The short version" in privacy.html. The full repo address
  must stay in Credits under "Stockfish and this app" (GPL). The five key words' page and approach are "The + Method" (#words, address #account/words). The report's name on
  My progress is text (.rs-n, reports.js paintName()) under an unseen drop-down. .st-alt = the corner buttons' fill and blue.
  Category names (v9.8): Pawn, Rook, Minor, Mixed, Queen; the saved values stay minor_piece and rook_minor (index.html filters, controls.js and adminpage.js CATS, endgame.js category()).
  The ▶ in a circle is centred by its area: translateX(-2%), no margin.
- js/training.js – training positions, the Recommended tile (finished tile from v6.16: recDone(); v7.3: "1 of 3 today" recCountText() from my_recommended_count), the tip card. Tiles drawn in js/controls.js recTile()/doneTile().
- js/courses.js – v6.16: courses for players: the tile's course line (v7.3: a button, "MY TRAINING", courseLine()), My course #course (v9.1: any course's page, by its name on Courses: view; Change course went),
  my_courses, my_course_positions, set_my_course in the database; v9.3: endCourseCard() is the result screen's last box #end-course: the next recommended game
  (training.js recToday() "1 of 3"; a tap: controls.js onNextGame) or the thank you (v9.3.1: only games with p_from_rec count towards the 3 a day, private.position_reviews.rec_played_on), and "Just mastered" #endj beside the reason; v6.18: + opens the board boardHtml() and Play;
  v7.1: your games there under it (reports.js gamesAt/gameLineHtml), a game's review over it (rpnav.js openGameFrom, #reports.over).
- js/pcourses.js – v8.0: player courses: Add to course sheet #pcadd (openAddToCourse; from tiles' course icon, Set up a position #ed-course,
  not the result screen from v8.7), Courses #pcs, the editor #pce (order, Add positions, Share at 4), the ?c= page #pcp
  (Do this course, then Share / Not now #pcask). Database: player_courses, player_course_positions, player_course_saves and their
  functions (v8.0 migration); shown on Courses and My course (#crs-pc); admin "Player courses" (Hide).
  v9.1: Courses (was My courses): allCards() = yours (my_player_courses 'rows'), shared, playendgames+ by games (my_courses 'games', rows from loadRows()),
  signed out too (loadCourses(), guest). cardHtml(), boardItem() (tap = play, from: "courses" → origin "courses" → backToCourses()), pencils editable()
  (own U; admins T → admin.html?from=courses#p=…, back to ./#courses), the + board → Add a position #pcn (pickTap(), putIn()) → Set up a position for a course
  (controls.js newForCourse()/saveForCourse(), E.course, origin "setup"), share panel #pcshare (shareHtml(), also Edit course's), Players #pcpl.
  S keeps the order, scrolling and place while the page is open. Design: canvas "Player courses" 9b, 9c.
  v8.1: My courses cards with a sideways strip of 96px boards (.pc-strip) and Share ›; editor rows .pc-erow (× over ↑↓, pencil on U);
  full-size board #pcbig openBig(); your own position opens Set up a position locked (controls.js editOwnPosition, E.locked, #ed-code);
  Private not Draft ("Make it a playendgames+ course" went in v9.6: those are made only on the admin page).
  v8.2: every small board a fixed 156px (style.css --thumb: My courses .pc-sbb with the number .pc-num above it, editor .pc-eb
  with the number .pc-ii above the title, Add positions .pc-mb, My endgames tiles .pk .mb); `[hidden]{display:none !important}`.
  v8.3: My endgames' filters in a pop-up #pick-filt under the icon #pick-fb (count #pf-num); #pick-mc (v9.1: "Courses ›");
  no Edit course on My course.
  v8.4: "n favourites match" and Clear filters under the tiles while a filter is on (#pf-none, #pf-n); My course's open board is --thumb; --btnh is the usual 44px button height.
  v8.5: Set up a position's row Play / Save #ed-save / heart, Add to course #ed-course always under it (edSave(), edState(), edSaveBtn(): .off = greyed
  but tappable); Save = favourites.js savePosition() → save_position in the database (a favourites row with removed_at = created_at: "Saved", in the
  archive, never a favourite); savedOf()/edSaved() find a kept position; archive tiles have Share, Add to course and the pencil, Free players see their
  own positions there; not rated yet first in byLevel(); closing the editor redraws My endgames (redrawPick()).
  v8.6: "Archive" is now "Saved positions" in the wording (ids unchanged, #pick-arch), and follows the filters; "Save changes?" boxes #ed-ask
  (controls.js backEditor/edDirty; Save and ♥ need a title, needTitle()) and #pce-ask (pcourses.js leaveEditor/edDirtyC); Edit course shows each
  tip's first line (tipLine(), 'tip' from player_course for the owner); My course #crs-desc; avatar and Today's tick drawn by small scripts in
  index.html from "pe-av-html" and "pe-won-day" before the app loads.
  Any input, textarea or select needs text of 16px or more (iPhone zoom; checked).
- v9.2: hearts on courses, any number (Free: one shared at a time, #pcswap): database private.course_hearts, heart_course(); my_courses 'hearted', 'hearted_at', 'next'.
  courses.js setHeart()/isHearted()/heartedCourses()/recCourse() (the course the recommended position came from, my_recommended 'course'); pcourses.js heartTap() for
  every heart (card .pc-ht, course page #crs-heart, ?c= page #pcp-do), metaOf() the card's one line (v9.3: no players on playendgames+ courses; the "·" are drawn by style.css .pc-mt, never at a line's end). controls.js courseTile(): a tile per hearted course after Recommended;
  a tap opens the course. On a course's screen ▶ (.crs-go) plays at once and the row (.crs-op) opens the board; origin "course" + G.backCourse go back to it. "Do this course"/"Doing" went.
  v9.4: one top row on every page, scrolling with it (.ab-x absolute, .topbar relative; no solid or pinned bar): 20px down, in line with the board's edges, pages 8 squares wide (My progress and Set up a position too). Courses' corner button is a back arrow to My endgames (v9.3).
  Every position tile: board, title (two lines of room), progress, level. Design: "playendgames+ shared tile mock-up".
  v9.6: featured courses: the maker's tick #pce-feat (allow_course_feature), FEATURED COURSES on Courses (group "featured", S.feat), my_courses 'featured'/'saved';
  a database trigger takes one out when its name, description, "by" or sharing changes, and marks changed positions. Not counted in the Free limit.
  My endgames is three tiles across from 557px wide.
- js/account.js – sign-in (6-digit code), rest() for Supabase calls, signedIn(), account type.
- js/storage.js – this browser's streak (v9.4: "pe-streak" only days played signed out, handed to one new account; "pe-acct-streak" the account's copy for offline), tries, wins (v6.14) and day's best. js/clock.js – the clock and pauses.
- js/keywords.js – v8.9: the five key words: kwHead() (a study's icon headings), kwBoard("m"|"l") (the flip board: under every study; v9.0: on its own page
  #words), its clicks. js/tipfmt.js adds the "Good luck!" endings (STUDY_END, dailyEnd()); a daily's tip is never a study (tipHtml's daily argument).
- js/history.js – v8.9: Daily endgames #dhist (v9.3: nothing opens this screen now, #enddaily went; the list is the report in My progress): past_dailies() in the database, day tabs,
  category filter, who can Play (canPlay()). v9.1: today's is first and plays as from the start screen (isToday()). Uses courses.js call/boardHtml and reports.js gamesAt.
- v9.0: every game is saved with strength "2200" (train-core.js strength()), as the rating counts only those; no 10 for full strength. Settings are only
  Board colours, Appearance, Share text; the 5 minute clock is always on. clock.js clockEnds():
  only Today's endgame ends at 0:00, others count +0:01 … for 10 off; an open study holds the clock, and can be opened part-way through a game.
- v9.0: js/menu.js – the Account menu: openAccount(page), backAccount(), the addresses #account/<page> (history state {ac: n}, so the phone's Back goes a step
  back), howtoFrom(). js/liveeval.js – liveEval(show) → {ask(fen), stop()}: the evaluation while setting up (admin's Evaluation tile liveNow(); the line
  under the board on Set up a position). Daily endgames (js/history.js) is also a report: reports.js paintRep() sends "pe-daily" and history.js moves
  #dh-body into #daily-r (reports.js imports nothing new, so it still loads into an older page). The tip card's height is --tiph (style.css).
  Start screen (v9.1: with no streak, "you've completed 3 daily endgames", G.dw): #st-rep is the My progress button, #acct top right, #st-hello above the buttons (its height kept in pe-hello-h so nothing jumps).
  The result screen's link is "Show key moments".
- js/engine.js – Stockfish (one worker, a queue) and the built-in engine. js/tablebase.js – Lichess
  tablebase from 7 pieces, enginePlay().
  v8.9.1: with 6 or 7 pieces and lost or drawn, Stockfish picks among the moves that keep the result: tbKeep(), analyseBoth(), Engine.play/analyse(fen, …, only).
- v8.9.1: Play on a course is that course's own copy: train-core.js playingAs({fen, id, title, course}) sets G.playAs, idOf() gives its code; any new way of
  starting a game must call playingAs(null). isTodays() = today's endgame itself. Admin: status 'archived' for a played training position (archiveIt(),
  admin_archive_position; Restore = admin_confirm_position); players' lists use only 'confirmed', player courses keep archived ones.
- js/today.js, js/positions.js – today's position (TODAY). js/shared.js – ?p= share links.
- js/favourites.js – hearts, My endgames tiles, archive, stageOf() (stage rules from v6.17; v7.0: Mastered needs 4 games; Mastered stays: mastered_on). js/records.js – Best / Fastest on the result.
- js/gamelog.js – the game record and PGN. js/keymoments.js – Key moments. js/par.js – par.
- js/level.js – level badges, week strip. js/kinds.js – category icons. js/gametitle.js – v6.20: the heading (Today's endgame, Daily endgame, course name, Shared/My position) and the title under it (#setby unused).
- js/tipfmt.js – richer tips (boards, arrows, squares; Newspaper hatch pattern from v6.15). js/edtip.js – Tip box on Set up a position.
  v8.8: [show more] (sections .tf-s, buttons .tf-more; tipShow(), tipMore()) and [study] (tipStudy(), tipHeading(): Study and a book, the icons BULB and BOOK are here);
  tipEmpty() = only those codes, no tip; endOfBoard() places a tapped code. updateTip() draws the card only when the tip changes. Tips to 2000 characters (v8.9): TIP_MAX (edtip.js,
  adminpage.js), #ed-tip in index.html, favourites.js renameFavourite(), positions_tip_check.
- js/reports.js + js/rpnav.js – My games (v8.6: a third report, Endgames played #ended-r: drawEnded(), its filters #rp-filt "pe-ended-f", 10 at a time; v6.18: My level opens in place, drawLevels()/gameLine(); the old drill-down page is unused; v8.2: Copy PGN #g-pgn on a game (v8.5: plainPgn(), the moves only), #g-pgnbox if the clipboard is refused).
  v8.7: the reports are Endgames, My games, My level; one set of filters (rpFilters(), still "pe-ended-f", line #rp-fl, none #rp-none); an endgame's icon is its last result
  lastIcon(); drawer() is the opened endgame on Endgames and My level, with My course's styles (.crs-drawer in style.css: keep reports.css list rules under .list so they can't reach it).
  v9.7: Endgames has no dates or won-lost boxes (all games); no % won on My level; ▶ sends "pe-play", which controls.js plays on this page (playFromList(), shared.js setShared()),
  and back comes to the same place (rpnav.js keptTop; listTop for a review).
  reports.js can load into an older page: its $ stands in for missing parts, and it mustn't import names the other files didn't have before. js/testmode.js – admin's Play. js/origin.js – back button target.
- js/dom.js ($), js/pieces.js (piece images), js/haptics.js (buzz).
- js/peek.js – v6.19: the Watch pill (usePeek/stopPeek): plays the line on a copy of the game, draws only the board, 3 a game, 10 off.
- js/slide.js – v8.4: slide(board, move, back): a piece glides to its square, called after drawing the board (game review, Watch pill, admin Solution).
  v9.4: a game's own moves too: moves.js sliding() sets G.sl, screen.js slideOn() starts it and carries it on when render() draws mid-slide; admin Play.
- js/version.js – v8.7: version.json (newerLive()), reload at a safe moment (reloadIfSafe(): start screen or My endgames), the Reload line loadFailed().
- js/needacct.js – v10.0: signed out, My endgames, Courses and My progress need a free account: the pop-up #na (askAccount(), askAtAddress() for #my-games
  and #courses). Every rule goes through needsAccount(). Today's endgame and shared links (?p=, ?c=) stay open; signed out, the corner button only goes to the
  start page or the shared course's page (controls.js goBack(), G.backShared, pcourses.js backToShared()). Checks from before v10.0 are served with
  needsAccount() off (tests/check.py OPEN_TO_ALL); a new check of something signed out should turn it on, as v100_checks does.
- js/focus.js – v6.19: returnFocus(el): focus back to a button only with keyboard use (no ring after a tap on iPhone).
- supabase/migrations/ – every database change, by date and version.
