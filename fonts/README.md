# Inter font files

The site's only typeface, served from here instead of from Google Fonts (from v2.9).

- `inter-300.woff` … `inter-800.woff`: Inter 4.0 by Rasmus Andersson, one file per weight used
  (300 light, 400 regular, 500 medium, 600 semibold, 700 bold, 800 extrabold).
- Cut down to Google Fonts' "latin" character set and the standard features plus tabular figures
  (`tnum`, for the clock and counters), so each file is about 30 KB.
- Converted to TrueType outlines (as Google serves Inter) so it draws the same.
- `LICENSE.txt`: the SIL Open Font License 1.1, which allows this. The font files keep their
  copyright and licence notices.

The `@font-face` rules that load them are at the top of `style.css`. If the files are ever
replaced, change the `?v=` on their addresses there so browsers fetch the new ones.
