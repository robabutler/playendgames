# playendgames+ – guide for Claude

A map of the code and the release routine, so a build doesn't start with searching. It says how things
work now, a line or two a file: when a job changes, change its line. No version history here (that's in
the project's "changes" docs and git). Not published on the site (.assetsignore).

## Working with Rob
- Tweaks arrive one at a time and go on a numbered project doc "playendgames – vX.Y list". "Build it"
  builds the whole list as one version; "merge it" merges into uat; "make it live" merges uat into main.
- After each build, write the project doc "playendgames vX.Y changes.txt" (same style as earlier ones).
- Database changes are applied only with Rob's go-ahead: UAT project playendgames-uat
  (abcuuwnytjmciszicwhh) first, live playendgames-live (xsxnqamuvterdsabmdyt) only when making it live.
- Names: always "+Method" (capital M) and "+score" (small s), no space after the +, headings and labels too.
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
  and version.json (an open older page reloads itself once this says a newer version; the checks fail if it doesn't match).
  A new js file needs a line in the import map of each page that loads it (index.html, admin.html).
- Database changes: a new file supabase/migrations/YYYYMMDD_vX.Y_name.sql. Only add things, so the
  version on live keeps working; the app falls back when a new parameter or column isn't there yet
  (see the drop list in js/cloud.js send()). record_try is changed by editing its definition with
  replace() (see the v6.2 and v6.11 migrations).

## Checks
- `python3 tests/check.py --site .` (Playwright, about 30 minutes, GitHub stops it at 45; output in tests/output/). One set only: call its
  function, e.g. v101_checks(browser, url), from a small script.
  Helpers: `app(page, expr)`, `record()`/`check()`, `mate_in_one(page)`; `window.PE` exposes G, TODAY,
  Engine, shareText, gamePgn, plusRating for the checks.
- Checks from before v10.0 are served with needsAccount() off (OPEN_TO_ALL in tests/check.py); a new check of
  something signed out should turn it on, as v100_checks does.

## Must
- Any new way of starting a game calls playingAs(null) (js/train-core.js), or playingAs({fen, id, title, course}) for a course's copy.
- Never save an admin note that wasn't loaded: an empty p_notes deletes it. Tip comments never go in this public repo.
- Any input, textarea or select has text of 16px or more (iPhone zoom; checked).
- The full repo address stays in Credits, under "Stockfish and this app" (GPL). Privacy's points match "The short version" in privacy.html.
- js/reports.js can load into an older open page: its $ stands in for missing parts, and it only imports names
  that the other files already had, or files that are new.
- Everything that depends on being signed out goes through needsAccount() (js/needacct.js).
- The database's address, the saved sign-in and rest() are only in js/session.js.

## Pages
- index.html: every screen's markup, the import map and the version. Screens: game, #end (result), #streak ("My scoreboard"),
  #start, #account (the Account menu; its pages .ac-scr: #profile #settings #boards #howto #words #about #privacy #credits),
  #pick (Courses; "My endgames" until v10.4), #edit (Set up a position), #reports (My progress), #pcs (All courses), #course (one course), #pce (Edit course),
  #pcp (a shared course, ?c=), #pcn (Add a position), #pcpl (Players); panels #pcadd #pcshare #pcbig #pcswap #pcask, boxes #rsc #ed-ask #pce-ask #na.
  Small scripts draw the avatar and Today's tick ("pe-av-html", "pe-won-day") before the app loads.
- admin.html + js/adminpage.js: the admin page, a page of its own without the game's code. The list and its filters; a position
  (Position confirmed then the next to confirm, Tip checked then the next tip to check, Delete then the next one: goNext(); Solution and Play on its own board tStart()/tStop()/tTap(), date calendar, tip with live
  preview and Tip comments, rating, play stats, notes from position_notes, floating Save); Courses (openCourses(); up and down, sortCourses(): training_courses.place), Copy as
  training or daily (openCopy()), Player courses (Hide, Feature). Deleting a played training position archives it (archiveIt()).
- guides-admin.html + js/guidesadmin.js (v11.0): Guides, linked from admin.html: the list; one guide (#g=G1234567, #new) as Edit, Web page and PDF; Save draft,
  Publish (copies the draft to guides.published, so later drafts don't show), Take off the website, Delete.
- guide.html: one published guide (?g=slug), printed as its A4 sheet; its taps are in js/guidepage.js (back arrow, or Today's endgame if it wasn't opened from a course or guide; share, print; iPhone prints it on its side: .g-ios). guide.css: both, with nothing from style.css.
- boards.css (v11.1): the board colours ([data-board]) and the +Method board (.kw), for the app, admin pages and guides; loaded after style.css.
- reports.html: only sends old links to #my-games. privacy.html: the full policy.
- style.css: all styles (page basics near the top: no tap flash; button{align-items:normal} for Chrome before about 138); reports.css: My progress (keep its list rules under .list, so they can't reach .crs-drawer).
  --thumb small board (156px), --btnh button height (44px), --tiph tip card, .st-alt light button, .gear .ab-x corner button.
  Every page: the top row 20px down, scrolling with it, in line with the board's edges, 8 squares wide.

## js: start-up and shared
- main.js → app.js: the module list and start-up; sets window.PE. startup.js: the start screen. dom.js ($), pieces.js, haptics.js,
  focus.js (returnFocus(): only with keyboard use), panel.js (dragToClose(), slideIn(), slideOut(): the panels and the tip card; .going: closed, still sliding down), slide.js (a piece glides, called after drawing the board).
- state.js: G, the shared game state (fields listed at its top), and loadFen() (a new game).
- session.js: the saved sign-in "pe-auth", session() (renews it, shared), rest(), authCall(). Used by the game, My progress and admin;
  imports nothing. "pe-session-over": no longer valid (account.js then forgets it).
- account.js: signing in (6-digit code), profile (going back saves it: leaving(), asked by menu.js; #pr-ask before a new public name), account type (proOrAdmin(), isAdmin()), deleting the account; passes on session.js's names.
- needacct.js: signed out, Courses, All courses and My progress show the pop-up #na (askAccount(); askAtAddress() for #my-games and
  #courses). Today's endgame and shared links stay open; a shared course's game goes back to that course (G.backShared).
- boards.js: Board colours (#boards, opened from Settings, so Back is Settings): the swatches; the colours are in boards.css ([data-board]).
- menu.js: the Account menu and its addresses #account/<page> (history state {ac: n}). version.js: version.json, reload at a safe moment, loadFailed().
- storage.js: this browser's tries, wins, best, and the streak ("pe-streak" signed out only, handed to one new account; "pe-acct-streak" the account's copy).

## js: the game
- controls.js: buttons and screens: Home and "Leave this game?" (#rsc), goBack(), Settings (Appearance, Share text),
  Courses' tiles (fillPick()), the start screen's shield (paintShield()), Set up a position (E; edSave(), edState(), newForCourse(), editOwnPosition()), sharing,
  playFromList() (▶ in a report). origin.js: what the corner button goes back to.
- moves.js: your moves, premoves, takeback, Black's reply engineMove() (full strength, 1 second; held after a slip: G.held).
- engine.js: Stockfish (one worker, a queue; importing it starts it) and the built-in engine (its search: search.js). tablebase.js: Lichess from 7 pieces; analyseBoth(); the asking and
  tbKeep() are in tbask.js. search.js and tbask.js never start Stockfish (guides use them).
- analysis.js: move ratings and the Oops box (only when the result got worse). screen.js: render(), status line, Tip / Hint / Watch, plusRating() (+score).
- hold.js: Hold the draw: a start the tablebase calls a draw, 7 pieces or fewer, never a daily (G.hold, G.holdDone after 15 moves, held()); saved as a win with
  [Goal "Hold"] in the PGN, which record_try (no rating) and reports.js (Held) read. Its message is the pop-up #hold-box (v10.9), once the board shows.
- peek.js: Watch (plays the line on a copy; 3 a game, 10 off). clock.js: only Today's endgame ends at 0:00, others count up for 10 off; an open study holds it.
- results.js: result screen, My scoreboard (rating, streak, daily wins badge), share text. keymoments.js, records.js (Best, Fastest), par.js, gamelog.js (PGN).
- cloud.js: saving tries (record_try; every game with strength "2200"), what's not sent yet, streak, daily wins and rating from the account.
  A later win at a daily counts if it was tried on its day (syncLate()).
- train-core.js: a position's code (idOf(), playingAs()), tips opened (5 off). training.js: Recommended and the tip card.
- tipfmt.js: the richer tip format: [board: …], [arrow: …], [square: …], [number: …], [show more], [study]; the endings. A daily's tip is never a study.
  edtip.js: the Tip box. Tips to 2000 characters: TIP_MAX (edtip.js, adminpage.js), #ed-tip, favourites.js, positions_tip_check.
- guide.js (v11.0): draws a guide as a page (guideHtml()) and an A4 landscape sheet (sheetHtml(), sheetOver(): what doesn't fit); boxes are in the tip format,
  250 characters each (BOX_MAX, boxLength(); the database's private.guide_length() counts the same). qr.js: the sheet's QR code. guideurl.js: where a guide is (GUIDES_SITE), and where it was
  opened from (guideOpened(), guideBack(); "pe-guide-from", sessionStorage). A guide's Play links add from=guide&g=slug: origin "guide" comes back to it. Up to three courses (guides.courses).
  guideplay.js (v11.4): a guide's boxes 2 to 4 can be played (data-fen: 7 pieces or fewer): Black from the tablebase, nothing saved.
  guides.js: a course's guides on #course and #pcp. tools/guides/: makes playendgames.com/guides/ (README.md there). Guides' words aren't under the GPL.
- keywords.js: the five key words (The +Method, #words; order Evaluate, Attack, Defend, Weaken, Simplify). liveeval.js: the evaluation while setting up.
- today.js, positions.js: TODAY. shared.js: ?p= and ?fen= links. gametitle.js, level.js (badges), kinds.js (icons).

## js: Courses, All courses, reports
- favourites.js: hearts (only on a position you've played: hasPlayed(), "pe-played"; dailyNote() the first time it's your own), saved positions (a favourites row with removed_at = created_at), stageOf() (Mastered: 4 games and 3 wins in a row, then stays; a star, progressRing(4)).
- courses.js: a course's page #course, hearted courses, Recommended's course; the result screen's last box endCourseCard() (3 recommended a day).
- pcourses.js: All courses, A to Z, ours in the admin's order (allCards(), ordered(), cardHtml()), player courses: Add to course, Edit course, Share (4 positions or more), Players, featured courses,
  labels on the cards (TAG) and the Mine / Shared / playendgames+ buttons (S.g), links (?c=C1234567; ours ?c=P1234567 from v11.0, training_courses.code, and still by id: ourCourse(), linkOf()),
  a shared course's page. Free: one shared course at a time (#pcswap); featured ones don't count.
- endgame.js: an endgame's row and opened block, shared by courses and reports (rowHtml(), infoHtml(), category()). Imports nothing.
- reports.js + rpnav.js: My progress: Played ("Endgames" until v10.13), a game's review, Copy PGN. Opened from the start
  screen it's on Played with no filters (startFresh()); in use, the report and filters are kept ("pe-rp", sessionStorage). My games and My level went in v10.12 (#lv=… opens Played). Played:
  Daily, Training, Shared, Mine (groupOf()) and the heart; a list or tiles ("pe-ended-v"); with the heart on, favourites never played too, and with Mine on every saved position of yours (notPlayed()); Add to course and Edit in an open one (toolsHtml(), done by controls.js). An endgame's icon is your best result there, or the star (bestIcon(); history.js does the same). rpnav.js opens
  and closes it and loads reports.js the first time. "pe-play" asks controls.js to play. history.js: Daily endgames, its second report (#daily-r),
  shown on "pe-daily"; canPlay() says who can play what. insights.js: My insights, the last report (#insights-r): insightSums() adds up, insightsHtml() draws.
- Category names: Pawn, Rook, Minor, Mixed, Queen; saved as pawn, rook, minor_piece, rook_minor, queen.

## Database
- supabase/migrations/: every change, by date and version. Main tables: positions, position_ratings, results, favourites, profiles,
  player_courses, player_course_positions, training_courses, private.course_hearts, private.position_reviews, rating_games.
- positions.tip_checked_at: an admin has checked the tip (admin_check_tip); a trigger clears it when the tip or the pieces change.
  training_courses.place: the order of our courses (admin_order_courses; null: A to Z), sent by my_courses().
- training_courses.code: a P code, set by a trigger and never changed; the worded id is still the key everywhere (an id starting with C is a player's course).
- guides (v11.0): admins read it; written only by admin_save_guide, admin_publish_guide, admin_delete_guide. Anyone: guide_list(course code), guide_page(slug), published only.
- Players' lists use only status 'confirmed'; player courses keep archived ones. Rows are protected by row-level security.
