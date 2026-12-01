# UAT (test) copy of playendgames+

Each new version goes here first for testing, at **playendgames.com/UAT/**, before it replaces the live `index.html`.

- Same page as the live site, with three differences: the Stockfish files and home-screen icon are loaded from the folder above (`../`), the version shows "(UAT)" on the About screen, and the page tells search engines not to list it.
- It shares the live site's browser storage (streak, tries, board colours), so test games count towards your streak on that device.
- To make a tested version live: copy it to the top-level `index.html`, removing the three UAT differences.
