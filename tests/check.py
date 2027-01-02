#!/usr/bin/env python3
"""
playendgames+ – automatic checks

Runs on every pull request (see .github/workflows/checks.yml), and can be run by hand:

    pip install playwright pillow
    python -m playwright install chromium
    python tests/check.py --site .                   # checks only
    python tests/check.py --site NEW --base OLD      # checks + compare screens with OLD
    (--page / --base-page: where the page is within each site, if not at the top, e.g. /UAT/)

What it checks
  1. Screens: takes a screenshot of every screen (start, How to play, game, Settings,
     My endgames, Set up a position, About) at phone and laptop sizes and, if --base
     is given, compares each one pixel by pixel with the same screen in the base version.
     The version number, the engine name and the evaluation figure are set to the same
     fixed text in both first, since they are expected to change. Differences of a shade or two, too small to
     see, are ignored. Any other difference fails the check,
     unless ALLOW_VISUAL_CHANGES=1 is set (the pull request has the label
     "expected-visual-change"), in which case differences are reported but allowed.
  2. Play-throughs: moves and the Moves / Accuracy figures, Restart, a checkmate and the
     result screen, the share text, Watch a solution, the Oops box and its takeback,
     My endgames, Today's endgame after another position, premoves, and
     Set up a position with a pasted Black-to-move FEN.
     From v3.19, signed in (Supabase stood in for): a favourite's position card opens with
     its stats, closes, and Play starts the position; a win sends its time.
     From v3.21, admin.html's date calendar marks days that already have a daily position;
     from v3.22, Edit position sends new pieces with Save, Play starts the position, and
     Solution plays it to the end. From v6.1 admin.html is a page of its own: the list and its
     filters, a position's page, the calendar, Edit pieces, the richer tip's live preview, Save,
     Play and Solution over the page, Confirm, Delete, a new training position. From v3.24, Delete account asks first, deletes and signs out.
     From v4.16, the game record keeps taken-back moves, its PGN has them and the outcome, a try
     sends it, and the result screen's Show more has Key moments. From v4.18: Show key moments (always
     folded at first), no Watch a solution for today's endgame, the position card's Share.
  3. Engine: Stockfish starts (About shows "Stockfish").
  Any error in the page fails the check.

The screens and play-throughs use the small built-in engine (Stockfish is blocked), which is
faster; check 3 then makes sure Stockfish itself loads.

Results are printed, written to the GitHub summary when run there, and screenshots of any
differences are saved in tests/output/ (uploaded with the run on GitHub).
"""
import re
import argparse, functools, http.server, os, sys, threading
from pathlib import Path

from playwright.sync_api import sync_playwright
from PIL import Image, ImageChops

SIZES = [("phone", 390, 844), ("laptop", 1366, 900)]
# Texts that change between versions or from run to run: set to the same fixed text in both
# versions just before each screenshot. (Covering them with a box isn't enough: with the Inter
# font "2.7" is a pixel wider than "2.6", so the box itself would differ.)
STEADY = {"#st-about": "About", "#ab-ver": "0", "#ab-eng": "engine", "#evn": "+0.0"}
# Screens, in order: (name, clicks to get there from the previous screen). "a||b": whichever the version has;
# "?a": only if it has it (the base version may be from before a change)
SCREENS = [
    ("how-to-play", []),                 # opens by itself on a first visit
    ("start", ["#howto-close"]),
    ("game", ["#st-play"]),
    ("settings", ["#home", "#acct", "?#account [data-ac=settings]"]),
    ("choose-endgame", ["#set-x", "?#ac-x", "#st-alt"]),
    ("set-up-a-position", ["#pick-edit"]),
    ("about", ["#ed-x", "#pick-x", "#st-about||#acct", "?#account [data-ac=about]"]),
]
SUPABASE_HOST = "xsxnqamuvterdsabmdyt.supabase.co"   # the site's own database
IGNORED_ERRORS = ("fonts.googleapis", "fonts.gstatic", "ERR_TUNNEL_CONNECTION_FAILED", "net::ERR_FAILED")

ROOT = Path(__file__).resolve().parent.parent
OUT = Path(__file__).parent / "output"
results = []          # (ok, name, detail)


def record(ok, name, detail=""):
    results.append((ok, name, detail))
    print(("PASS " if ok else "FAIL ") + name + (f" – {detail}" if detail else ""), flush=True)


# v10.0: signed out, My endgames, Courses and My progress need an account (js/needacct.js). Many checks from before
# then look at those screens signed out, as the quickest way in (tiles, layout, filters, going back). They still
# matter signed in, so for them the page is served with needsAccount() saying no. The rule itself is checked with
# the real file, in v100_checks. Nothing in the app can switch it off.
OPEN_TO_ALL = {"on": True}
NEEDS = re.compile(r"export const needsAccount = \(\) => [^\n]*;")   # any version's: the screens are compared with the one before


def serve(directory):
    """Serve a folder on a free local port; returns the base address."""
    class Quiet(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a): pass
        def do_GET(self):
            if self.path.split("?")[0].endswith("/js/needacct.js") and OPEN_TO_ALL["on"]:
                src = Path(self.translate_path(self.path)).read_text(encoding="utf-8")
                assert NEEDS.search(src), "js/needacct.js: needsAccount() has changed; update NEEDS in tests/check.py"
                body = NEEDS.sub("export const needsAccount = () => false;", src).encode()
                self.send_response(200); self.send_header("Content-Type", "text/javascript"); self.send_header("Content-Length", str(len(body))); self.end_headers()
                self.wfile.write(body); return
            super().do_GET()
    handler = functools.partial(Quiet, directory=directory)
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return f"http://127.0.0.1:{httpd.server_address[1]}"


def layout_v512(browser, url):
    """v5.12: the game screen's title and top bar, headings without the logo, blue corner buttons,
    readable rating pills at 0, and the tip card's wording."""
    name = "layout"
    page = open_page(browser, url, 390, 844)
    try:
        if page.is_visible("#howto"):
            hx = page.evaluate("(() => { const h = document.querySelector('#howto-t').getBoundingClientRect(), x = document.querySelector('#howto-x').getBoundingClientRect(); return [Math.abs((h.top + h.bottom) / 2 - (x.top + x.bottom) / 2) < 4, document.querySelectorAll('#howto .logo').length, document.querySelector('#howto-x').getAttribute('aria-label')]; })()")
            record(hx == [True, 0, "Home"], name + ": How to play: heading level with the house, no logo, no cross (v5.12)", str(hx))
            page.click("#howto-x"); page.wait_for_timeout(300)
        page.click("#acct"); page.wait_for_timeout(400); page.click("#account [data-ac=settings]"); page.wait_for_timeout(300)
        st = page.evaluate("""(() => { const h = document.querySelector('#set-t'), r = h.getBoundingClientRect(), x = document.querySelector('#set-x').getBoundingClientRect(), cs = getComputedStyle(h);
            return [Math.abs((r.top + r.bottom) / 2 - (x.top + x.bottom) / 2) < 4, cs.fontSize, cs.textAlign, document.querySelectorAll('#settings .logo').length,
                    getComputedStyle(document.querySelector('#set-x')).borderTopColor === getComputedStyle(document.querySelector('#st-play')).backgroundColor]; })()""")
        record(st == [True, "28px", "left", 0, True], name + ": Settings: heading top-left, level with Home, 28px, no logo; blue corner button (v5.12)", str(st))
        sh0 = page.input_value("#sharetxt")
        page.select_option("#sharetxt", "full"); sh1 = page.evaluate("localStorage.getItem('pe-share')")
        page.select_option("#sharetxt", "standard"); sh2 = page.evaluate("localStorage.getItem('pe-share')")
        record(sh0 == "standard" and sh1 == "full" and sh2 is None, name + ": Settings: Share text is Standard by default, Comprehensive remembered on this device (v5.15)", f"{sh0} {sh1} {sh2}")
        page.click("#set-x"); page.wait_for_timeout(300); page.click("#ac-x"); page.wait_for_timeout(300)
        page.click("#st-play"); page.wait_for_timeout(1500)
        top = page.evaluate("""(() => { const t = document.querySelector('#gt'), r = t.getBoundingClientRect(),
            h = document.querySelector('#home').getBoundingClientRect(), f = document.querySelector('#fav'), fr = f.getBoundingClientRect();
            const shown = f.offsetParent !== null;
            return [t.textContent.trim().length > 0, Math.round(r.left) < Math.round(h.left), Math.abs((r.top + r.bottom) / 2 - (h.top + h.bottom) / 2) < 4,
                    getComputedStyle(t.querySelector('.ht')).whiteSpace, !document.querySelector('#rs'),
                    !shown || (!!f.closest('.topbar') && fr.right <= h.left && Math.abs(fr.top - h.top) < 4)]; })()""")
        record(top == [True, True, True, "nowrap", True, True], name + ": game screen: the title top-left, the heart (when shown) then Home on the right, no Restart (v6.12)", f"{top} {page.inner_text('#gt')!r}")
        pill = page.evaluate("(() => { const z = document.querySelector('#tally .rt.zero'); return z ? getComputedStyle(z).color : ''; })()")
        record(pill not in ("", "rgb(255, 255, 255)"), name + ": rating pills at 0 have dark text (v5.12)", pill)
        gi = page.evaluate("""(() => { const g = document.querySelector('#gt .gi'), t = document.querySelector('#gt .ht');
            return [g.dataset.kind, getComputedStyle(g).color === getComputedStyle(t).color, Math.round(g.getBoundingClientRect().right) <= Math.round(t.getBoundingClientRect().left)]; })()""")
        record(gi == ["daily", True, True], name + ": today's position has the calendar before its title, in the title's colour (v5.13)", str(gi))
        record(page.evaluate("!!document.querySelector('#tipcard .tc-head #tip-x')") and "Tap to close" not in page.evaluate("document.querySelector('#tipcard').textContent"),
               name + ": the tip card has an X at the top right (v10.10; Tap to close before)")
        record(not real_errors(page), name + ": no errors in the page", str(real_errors(page)[:2]))
        # v5.14: how long game history is kept, in the privacy policy and About's short version
        about = page.evaluate("document.querySelector('#privacy .ht-l').textContent")
        page.goto(url.split("?")[0].rstrip("/") + "/privacy.html"); page.wait_for_timeout(500)
        pol = page.inner_text("body")
        record("at least 3 months on a Free account" in pol and "at least 12 months on a Pro account" in pol and "27 December 2026" in pol and "allow playendgames+ to feature it" in pol and "Courses you make and do" in pol
               and "at least 3 months" in about, name + ": privacy policy and About say how long game history is kept (v5.14); v9.6: featured courses, updated 27 December 2026")
    except Exception as e:
        record(False, name + " stopped with an error", str(e).splitlines()[0][:200])
    page.close()


def open_page(browser, url, w, h, stockfish=False):
    page = browser.new_page(viewport={"width": w, "height": h})
    page.errors = []
    page.on("pageerror", lambda e: page.errors.append(str(e) + " @ " + (e.stack or "")[:300]))
    page.on("console", lambda m: page.errors.append(m.text) if m.type == "error" else None)
    if not stockfish:
        page.route("**/stockfish-*", lambda route: route.abort())
    # Always play the built-in position (from v3.5 today's comes from the database, and changes
    # every day): the play-throughs below use its moves
    page.route("**/rest/v1/positions*", lambda route: route.abort())
    # The Lichess tablebase (v4.20): not reached from the checks (Stockfish's answer is used, as
    # offline); tablebase() below stands it in
    page.route("**/tablebase.lichess.ovh/**", lambda route: route.abort())
    # Fresh browser storage each time, so How to play opens as on a first visit
    page.add_init_script("try { if (!sessionStorage.getItem('t')) { localStorage.clear(); sessionStorage.setItem('t', '1'); } } catch (e) {}")
    page.goto(url)
    page.wait_for_timeout(700)
    # From v3.5 the app starts once today's position has come from the database (or the
    # built-in one after a few seconds): wait until it is running
    try:
        page.wait_for_function("typeof PE !== 'undefined' || typeof G !== 'undefined'", timeout=10000)
    except Exception:
        pass
    return page


# The app's parts the checks look at: window.PE from v2.7 (modules), plain names before that
ARGS = "(typeof PE !== 'undefined' ? [PE.G, PE.TODAY, PE.Engine, PE.shareText] : [G, TODAY, Engine, shareText])"
def app(page, expr):
    return page.evaluate(f"((G, TODAY, Engine, shareText) => {expr})(...{ARGS})")


def real_errors(page):
    return [e for e in page.errors if not any(x in e for x in IGNORED_ERRORS)]


# Differences of up to this many shades (out of 255) are ignored: they can't be seen, and the
# browser's smoothing of rounded corners varies by a shade or so from one run to the next.
SHADE_TOLERANCE = 2


def changed_area(a, b):
    """The box around pixels that differ by more than SHADE_TOLERANCE, or None."""
    if a.size != b.size:
        return (0, 0) + b.size
    d = ImageChops.difference(a, b).convert("L").point(lambda v: 255 if v > SHADE_TOLERANCE else 0)
    return d.getbbox()


def shoot_all(browser, url, tag, w, h):
    page = open_page(browser, url, w, h)
    shots = {}
    for name, clicks in SCREENS:
        for sel in clicks:
            sel = next((x for x in sel.lstrip("?").split("||") if page.locator(x).count()), None if sel[0] == "?" else sel)
            if not sel: continue
            page.click(sel)
            page.wait_for_timeout(900)   # long enough for the card flip on phones
        page.wait_for_timeout(500 if name == "game" else 150)
        path = OUT / f"{tag}-{w}-{name}.png"
        page.evaluate("(t) => { for (const [sel, txt] of Object.entries(t)) { const e = document.querySelector(sel); if (e) e.textContent = txt; } }", STEADY)
        page.screenshot(path=str(path))
        shots[name] = path
    errs = real_errors(page)
    page.close()
    return shots, errs


def compare_screens(browser, base_url, new_url):
    allow = os.environ.get("ALLOW_VISUAL_CHANGES") == "1"
    for size, w, h in SIZES:
        diff_names = None
        for attempt in range(3):           # take again if different: rules out a one-off rendering glitch
            old, e1 = shoot_all(browser, base_url, "base", w, h)
            new, e2 = shoot_all(browser, new_url, "new", w, h)
            diffs = {}
            for name, _ in SCREENS:
                a = Image.open(old[name]).convert("RGB")
                b = Image.open(new[name]).convert("RGB")
                box = changed_area(a, b)
                if box:
                    diffs[name] = box
            if not diffs:
                break
            diff_names = diffs
        if e2:
            record(False, f"screens ({size}): errors in the page", "; ".join(e2[:3]))
        if not diffs:
            record(True, f"screens ({size}): all {len(SCREENS)} identical to the base version")
        else:
            for name, box in diffs.items():
                side = OUT / f"diff-{size}-{name}.png"
                a = Image.open(old[name]); b = Image.open(new[name])
                canvas = Image.new("RGB", (a.width + b.width + 20, max(a.height, b.height)), "white")
                canvas.paste(a, (0, 0)); canvas.paste(b, (a.width + 20, 0)); canvas.save(side)
                record(allow, f"screens ({size}): {name} changed" + (" (allowed: expected-visual-change)" if allow else ""),
                       f"area {box}; before and after in {side.name}")


def shoot_only(browser, url):
    for size, w, h in SIZES:
        _, errs = shoot_all(browser, url, "new", w, h)
        record(not errs, f"screens ({size}): all {len(SCREENS)} open without errors", "; ".join(errs[:3]))


# The back-rank mate in one, loaded through Set up a position (from v3.8 there are no built-in
# boards in My endgames). Starts from My endgames being open.
MATE_IN_ONE = "6k1/5ppp/8/8/8/8/8/R3K3 w - - 0 1"
# v6.13: mate in one with a knight on b3: Ra5?? loses the rook (Nxa5), so the result drops from a win to
# a loss (the Oops box); Ra2 in MATE_IN_ONE misses the mate but stays winning ("There was better…")
MATE_IN_ONE_N = "6k1/5ppp/8/8/8/1n6/8/R3K3 w - - 0 1"
def mate_in_one(page, fen=MATE_IN_ONE):
    page.click("#pick-edit"); page.wait_for_timeout(200)
    page.fill("#ed-fen", fen); page.click("#ed-load"); page.wait_for_timeout(200)
    page.click("#ed-play"); page.wait_for_timeout(500)
# v6.13: Home asks first part-way through a game ("Leave this game?"): leave
def go_home(page):
    page.click("#home"); page.wait_for_timeout(150)
    if page.is_visible("#rsc"):
        page.click("#rsc-y")
        page.wait_for_timeout(900)
        if page.is_visible("#streak"):   # v7.2: leaving put the streak up: a tap goes Home
            page.mouse.click(20, 20); page.wait_for_timeout(900)

def play_throughs(browser, url):
    page = open_page(browser, url, 1366, 900)
    def play_on():
        # The "Oh no…" box can close by itself between seeing it and tapping Play on (for
        # example when the engine's reply changes the evaluation): tap it only if it's still
        # there, instead of waiting 30 s for it (the cause of an occasional "stopped with an error")
        try:
            page.click("#slip-on", timeout=1500)
        except Exception:
            pass
    def mv(a, b):
        page.click(f'[data-sq="{a}"]'); page.click(f'[data-sq="{b}"]')
    def check(name, cond, detail=""):
        record(bool(cond), "play: " + name, "" if cond else detail)
    try:
        page.click("#howto-close")
        page.click("#st-play"); page.wait_for_timeout(500)
        check("before the first move: Moves 0, Accuracy 100%",
              page.inner_text("#wcn") == "0" and page.inner_text("#acc .vv") == "100%",
              f'Moves {page.inner_text("#wcn")}, Accuracy {page.inner_text("#acc .vv")}')
        mv("g3", "f4"); page.wait_for_timeout(2500)
        if page.is_visible("#slip"):
            play_on(); page.wait_for_timeout(300)
        check("a move is played and counted", page.inner_text("#wcn") == "1", f'Moves {page.inner_text("#wcn")}')
        # v6.12: your last move in its rating's colour, kept after Black replies
        mine = page.evaluate("[...document.querySelectorAll('#board .sq.mine')].map(b => [b.dataset.sq, [...b.classList].some(c => c.startsWith('r-'))])")
        check("your last move's squares take its rating's colour after Black replies (v6.12)",
              sorted(x[0] for x in mine) == ["f4", "g3"] and all(x[1] for x in mine), str(mine))
        check("v6.14: First try today on the status line", page.inner_text("#status").startswith("First try today: Your move"), page.inner_text("#status"))
        # v6.14: the Hint pill: the best move as a green arrow, 5 off the +score, 3 a game
        before = app(page, "PE.plusRating(90)")
        pill = page.is_visible("#hint") and page.inner_text("#hint").strip() == "Hint 3" and page.inner_text("#watchp").strip() == "Watch 3"   # v6.19: both pills, short labels
        page.click("#hint"); page.wait_for_timeout(2500)
        arrow = page.is_visible('#board .held-ar[data-kind="hint"]')
        after = app(page, "PE.plusRating(90)")
        check("v6.14: Hint pill after Your move; tapped, a green arrow, 2 left and 5 off the +score",
              pill and arrow and page.inner_text("#hint").strip() == "Hint 2" and before - after == 5, f"pill {pill}, arrow {arrow}, {page.inner_text('#status')!r}, +score {before} → {after}")
        # v6.19: the Watch pill plays the line on from here, then the same position and clock come back; −10 +score, 3 a game
        fen_b = app(page, "PE.G.chess.fen()"); n_b = app(page, "PE.G.chess.history().length")
        # v6.20: Tip, Hint and Watch in one row of three equal buttons under the status line
        pills_row = page.evaluate("""(() => { const b = ['#tip-b', '#hint', '#watchp'].map(q => document.querySelector(q).getBoundingClientRect()), s = document.querySelector('#status').getBoundingClientRect();
            const h = getComputedStyle(document.querySelector('#hint')), y = document.querySelector('#status .ym');   // v6.21: outlined (accent border and text), "Your move" bold
            return b.every(r => Math.abs(r.top - b[0].top) < 1 && Math.abs(r.width - b[0].width) < 1 && r.height >= 44 && r.top >= s.bottom - 1) && !document.querySelector('#status button')
              && h.color === h.borderTopColor && h.backgroundColor !== h.color && (!y || +getComputedStyle(y).fontWeight >= 700) })()""")
        before = app(page, "PE.plusRating(90)")
        page.click("#watchp"); page.wait_for_timeout(2600)
        playing = app(page, "!!PE.G.peek") and "Watching the line" in page.inner_text("#status") and page.is_disabled("#hint") and page.is_disabled("#watchp")
        paused = page.inner_text("#clk-lb") == "Paused"
        moved = app(page, "PE.G.peek && PE.G.peek.n") or 0
        same_game = app(page, "PE.G.chess.fen()") == fen_b and app(page, "PE.G.chess.history().length") == n_b
        page.click("#board .sq[data-sq='a1']"); page.wait_for_timeout(300)   # a tap stops it
        back = app(page, "!PE.G.peek") and app(page, "PE.G.chess.fen()") == fen_b and page.inner_text("#watchp").strip() == "Watch 2"
        after = app(page, "PE.plusRating(90)")
        pgn = app(page, "PE.gamePgn()") or ""
        check("v6.19: Watch plays the line on (clock paused, game untouched), a tap goes back to the same position; 2 left, 10 off the +score",
              playing and paused and moved >= 1 and same_game and back and before - after == 10 and '[Watches "1"]' in pgn and pills_row,
              f"playing {playing}, paused {paused}, moves shown {moved}, untouched {same_game}, back {back}, +score {before} → {after}, pgn header {'[Watches' in pgn}, fits {pills_row}")
        # v6.12: no Restart; Home part-way counts a try, and the next game's status line says "Try 2: Your move"
        page.click("#home"); page.wait_for_timeout(300)
        asked = page.is_visible("#rsc") and page.inner_text("#rsc .sl-h") == "Leave this game?"
        page.click("#rsc-n"); page.wait_for_timeout(300)
        kept = not page.is_visible("#rsc") and page.inner_text("#wcn") == "1" and page.is_visible("#board")
        check("v6.13: Home part-way asks first; Keep playing keeps the game", asked and kept, f"asked {asked}, kept {kept}")
        go_home(page); page.wait_for_timeout(1200)
        page.click("#st-play"); page.wait_for_timeout(1200)
        check("Home part-way counts a try: Try 2 on the status line (v6.12)",
              page.inner_text("#wcn") == "0" and page.inner_text("#status").startswith("Try 2: Your move"), page.inner_text("#status"))

        # My endgames (Choose endgame before v3.8): Set up a position comes first, and there are
        # no built-in boards any more (signed out, so no favourites either)
        go_home(page); page.wait_for_timeout(300)
        page.click("#st-alt"); page.wait_for_timeout(200)
        first = page.eval_on_selector("#pick-grid .pk", "el => el.id")
        n = page.eval_on_selector_all("#pick-grid .pk[data-fen]:not(.rec)", "els => els.length")
        check("My endgames: Set up a position first, no built-in boards", first == "pick-edit" and n == 0,
              f"first card {first}, {n} boards")
        # v4.21: the Recommended tile comes next, outlined in green; signed out it's the Ladder mate
        rec = page.eval_on_selector_all("#pick-grid .pk", "els => els.slice(0, 2).map(e => e.id || (e.classList.contains('rec') ? 'rec:' + e.dataset.title : ''))")
        check("My endgames: Recommended tile second, the Ladder mate (a training position from v5.5) when signed out (v4.21)", rec == ["pick-edit", "rec:Ladder mate"], str(rec))
        page.click("#pick-x"); page.wait_for_timeout(300)
        page.click("#st-play"); page.wait_for_timeout(500)   # back to the game screen for the next check

        # Today's endgame after another position
        go_home(page); page.wait_for_timeout(300); page.click("#st-play"); page.wait_for_timeout(500)
        check("Today's endgame starts today's position", app(page, "G.chess.fen() === TODAY.fen"))
        check("v5.8: Today's endgame keeps the Home button", page.get_attribute("#home", "aria-label") == "Home", page.get_attribute("#home", "aria-label"))

        # Premove while the engine thinks (made reliable in v3.25). It used to fail now and then
        # because (1) a slow run took longer than a fixed 3.5 s wait, or (2) the engine's reply
        # was a check (e.g. ...Bc7+), which rightly cancels Nf3-d4. Now: wait until the move is
        # actually played (up to 15 s), and if the reply cancelled the premove, start again
        # (up to 3 tries). Failing all three is a real failure.
        result, tries = "", 0
        for tries in range(1, 4):
            if tries > 1:
                go_home(page); page.wait_for_timeout(300); page.click("#st-play"); page.wait_for_timeout(500)
            mv("g3", "f4"); page.wait_for_timeout(50)
            mv("f3", "d4"); page.wait_for_timeout(50)
            if not app(page, "!!G.pre"):
                result = "premove not set"; continue
            for _ in range(75):   # up to 15 s
                page.wait_for_timeout(200)
                if page.is_visible("#slip"):
                    play_on(); page.wait_for_timeout(200)
                if page.inner_text("#wcn") == "2":
                    result = "played"; break
                if app(page, "!G.busy && !G.pre && G.chess.history().length >= 2"):
                    result = "cancelled by the engine's reply " + app(page, "G.chess.history()[1]"); break
            else:
                result = "not played within 15 s"
            if result == "played":
                break
        check("a premove is set and played", result == "played", f"{result} (try {tries})")

        # Checkmate, result screen and share text
        go_home(page); page.wait_for_timeout(300); page.click("#st-alt"); page.wait_for_timeout(200)
        mate_in_one(page)
        mv("a1", "a8"); page.wait_for_timeout(2500)
        check("checkmate shows the result screen",
              page.is_visible("#end") and page.inner_text("#endt").startswith("Win") and page.inner_text("#endd") == "Checkmate",
              f'{page.inner_text("#endt")} / {page.inner_text("#endd")}')
        share = app(page, "shareText()")
        lines = share.split("\r\n")
        check("share text: Standard by default (v5.15; v6.7 wording and https:// link)", len(lines) in (2, 3) and lines[0] == "Can you win this position?"
              and lines[-1].startswith("https://playendgames.com") and (len(lines) == 2 or lines[1].startswith("My +score ")), share[:120])
        lost = app(page, "(() => { G.timeUp = true; const t = shareText(); G.timeUp = false; return t; })()")
        check("share text: Standard leaves out the +score after a loss (v5.15)", "score" not in lost and len(lost.split("\r\n")) == 2, lost[:120])
        page.evaluate("localStorage.setItem('pe-share', 'full')")
        share = app(page, "shareText()")
        check("share text: Comprehensive", share.startswith("playendgames.com") and "checkmate" in share and "🎯 accuracy" in share, share[:80])
        page.evaluate("localStorage.removeItem('pe-share')")

        # v9.3: no Daily endgames link or streak line; Share and Play again side by side; signed out, no next game
        row = page.evaluate("(() => { const a = document.querySelector('#endshare').getBoundingClientRect(), b = document.querySelector('#endagain').getBoundingClientRect(); return [Math.abs(a.top - b.top) < 1, Math.abs(a.width - b.width) < 1, b.left > a.right]; })()")
        check("result screen: Share and Play again side by side, no Daily endgames link, no next game signed out (v9.3)", row == [True] * 3 and page.locator("#enddaily, #ende, #endwatch").count() == 0 and not page.is_visible("#end-course"), str(row))
        page.click("#endagain"); page.wait_for_timeout(1000)

        # v5.8: the game was set up from My endgames, so the corner button goes back there
        label = page.get_attribute("#home", "aria-label")
        go_home(page); page.wait_for_timeout(400)
        check("v5.8: a game started from My endgames goes back to My endgames", label == "Back to Courses"
              and page.is_visible("#pick") and not page.is_visible("#pd"), f"label {label}, My endgames shown {page.is_visible('#pick')}")

        # Oops box and takeback (v6.13: only when the result gets worse): Ra5?? loses the rook
        mate_in_one(page, MATE_IN_ONE_N)
        mv("a1", "a5"); page.wait_for_timeout(4000)
        shown = page.is_visible("#slip") and page.inner_text("#slip-h") == "Oops loss… game paused" and page.inner_text("#slip-s") == "Take a moment to review"
        buttons = [page.is_visible("#slip-b"), page.is_visible("#slip-on")]
        # v7.0: the box sits under the board, in place of the status line and the row, keeping the area's height
        below = page.evaluate("""(() => { const b = document.querySelector('#board').getBoundingClientRect(), s = document.querySelector('#slip').getBoundingClientRect(),
            u = document.querySelector('#under').getBoundingClientRect();
            return [s.top >= b.bottom - 1, getComputedStyle(document.querySelector('#status')).display, getComputedStyle(document.querySelector('#helprow')).display, Math.round(u.height)]; })()""")
        # Black hasn't replied: its move is an orange arrow over the board
        held = app(page, "G.chess.history().length") == 1 and page.is_visible('#board .held-ar[data-kind="oops"]')
        if shown:
            page.click("#slip-b"); page.wait_for_timeout(1500)
        check("v6.14: Oops box when the result gets worse: Oops loss… game paused, Takeback and Play on", shown and buttons == [True, True], f"{shown} {buttons} {page.inner_text('#slip-h')!r}")
        h_after = round(page.evaluate("document.querySelector('#under').getBoundingClientRect().height"))
        check("v7.0: the Oops box is under the board in place of the status line and the row; the area keeps its height", shown and below[0] and below[1] == "none" and below[2] == "none"
              and abs(below[3] - h_after) <= 1 and page.is_visible("#status") and page.is_visible("#helprow"), f"{below}, after {h_after}")
        check("Oops box takeback takes back only your move; Black's reply was held as an orange arrow", held
              and app(page, "G.chess.history().length") == 0 and app(page, "G.undos") == 2 and not page.is_visible("#board .held-ar"),
              f"held {held}, moves {app(page, 'G.chess.history().length')}, takebacks left {app(page, 'G.undos')}")
        # v9.0: a slip that keeps the win (Ra2 misses the mate) never stops the game: no "There was better…" box
        go_home(page); page.wait_for_timeout(400)
        mate_in_one(page)
        mv("a1", "a2"); page.wait_for_timeout(4000)
        check("v9.0: no There was better… box: a slip that keeps the win, and Black replies", not page.is_visible("#slip") and app(page, "G.chess.history().length") == 2,
              f"box {page.is_visible('#slip')}, moves {app(page, 'G.chess.history().length')}")
        tick = page.evaluate("""async () => { const C = await import('./js/controls.js'), S = await import('./js/storage.js'), P = await import('./js/positions.js');
            C.paintToday(); const before = [getComputedStyle(document.querySelector('#st-cal')).display, getComputedStyle(document.querySelector('#st-tick')).display];
            S.winsAtLeast(P.TODAY.fen, 1); C.paintToday();
            const after = [getComputedStyle(document.querySelector('#st-cal')).display, getComputedStyle(document.querySelector('#st-tick')).display, document.querySelector('#st-play').getAttribute('aria-label')];
            localStorage.removeItem('pe-wins'); C.paintToday(); return [before, after]; }""")
        check("v7.1: Today's endgame has a calendar until today's position is won, then a plain tick",
              tick[0][0] != "none" and tick[0][1] == "none" and tick[1][0] == "none" and tick[1][1] != "none" and tick[1][2] == "Today’s endgame, won", str(tick))

        # Set up a position: a pasted Black-to-move FEN is switched to White, then played
        go_home(page); page.wait_for_timeout(400)   # back to My endgames (v5.8)
        page.click("#pick-edit"); page.wait_for_timeout(200)
        page.fill("#ed-fen", "8/8/8/4k3/8/8/4P3/4K3 b - - 0 1"); page.click("#ed-load"); page.wait_for_timeout(200)
        msg = page.inner_text("#ed-msg")
        page.click("#ed-play"); page.wait_for_timeout(600)
        # v6.5: a Black-to-move FEN has White and Black swapped (before v6.5 only the side to move changed)
        check("Set up a position with a pasted Black-to-move FEN: White and Black swapped (v6.5)", "swapped" in msg
              and app(page, "G.chess.fen()") == "4k3/4p3/8/8/4K3/8/8/8 w - - 0 1" and not page.is_visible("#edit"), msg)
    except Exception as e:
        record(False, "play: stopped with an error", " ".join(str(e).split())[:300])
    errs = real_errors(page)
    record(not errs, "play: no errors in the page", "; ".join(errs[:3]))
    page.close()


# Position card (from v3.19): a favourite in My endgames opens a card with your stats, the
# board and Play; Close shrinks it back, Play starts the position. Signed in, with Supabase
# stood in for (one favourite, two rows of results), so no real account is needed.
def mine_list(page, group="mine"):
    """My progress > Endgames with Mine on (or the heart): where the positions you've set up are (v10.5.1)"""
    if page.is_visible("#pick"): page.click("#pick-x"); page.wait_for_timeout(1000)
    page.click("#st-rep"); page.wait_for_timeout(1700)
    page.click("#rp-hb" if group == "fav" else '#rp-grp [data-g="mine"]'); page.wait_for_timeout(250)
def mine_ids(page): return page.eval_on_selector_all("#er-tab [data-er]", "e => e.map(x => x.dataset.er)")
def mine_edit(page, i):
    if not page.locator(f'[data-er-edit="{i}"]').count(): page.click(f'#er-tab [data-er="{i}"]'); page.wait_for_timeout(200)
    page.click(f'[data-er-edit="{i}"]'); page.wait_for_timeout(700)
def to_courses(page): page.click("#rp-home"); page.wait_for_timeout(1200); page.click("#st-alt"); page.wait_for_timeout(900)


def position_card(browser, url):
    page = open_page(browser, url, 390, 844)
    sent = []
    import datetime, json
    today = datetime.date.today().isoformat()
    now = datetime.datetime.now(datetime.timezone.utc)
    fav = json.dumps([
        {"position_id": "U1234567", "created_at": "2026-12-05T10:00:00Z", "positions":
         {"id": "U1234567", "fen": MATE_IN_ONE, "title": "Rook mate", "is_mine": True, "difficulty": "master", "created_at": "2026-12-01T10:00:00Z"}},
        {"position_id": "U1234568", "created_at": "2026-12-05T10:00:00Z", "positions":
         {"id": "U1234568", "fen": "8/8/8/4k3/8/8/4P3/4K3 w - - 0 1", "title": "Pawn ending", "is_mine": True, "difficulty": None,
          "created_at": (now - datetime.timedelta(hours=3)).isoformat()}},
        {"position_id": "U1234569", "created_at": "2026-12-05T10:00:00Z", "positions":
         {"id": "U1234569", "fen": "8/8/8/4k3/8/8/3PP3/4K3 w - - 0 1", "title": "Two pawns", "is_mine": True, "difficulty": None,
          "created_at": (now - datetime.timedelta(days=4)).isoformat()}}])
    # Progress (v4.6): Rook mate mastered, Pawn ending started, Two pawns never played (new)
    prog = json.dumps([{"position_id": "U1234567", "tries": 6, "wins": 4, "wins_in_row": 3},
                       {"position_id": "U1234568", "tries": 1, "wins": 0, "wins_in_row": 0}])
    res = ('[{"day":"2026-12-01","tries":3,"wins":2,"best_score":92.2,"fastest_win_secs":64,"fewest_moves":1,"best_accuracy":100},'
           '{"day":"' + today + '","tries":2,"wins":1,"best_score":81.4,"fastest_win_secs":95,"fewest_moves":3,"best_accuracy":71.6}]')
    def supabase(route):
        u = route.request.url
        if "/rest/v1/favourites" in u:
            if route.request.method == "DELETE": sent.append(("favourites DELETE", u.rsplit("=", 1)[1]))
            if route.request.method == "POST": sent.append(("favourites POST", route.request.post_data or ""))
            route.fulfill(status=200, content_type="application/json", body=fav)
        elif "/rest/v1/results" in u and "fastest_win_secs" in u:
            rows = json.loads(res)
            if "day=eq." in u:   # v5.2: the result screen's records ask for today's tries only
                d = u.split("day=eq.", 1)[1].split("&", 1)[0]
                rows = [r for r in rows if r["day"] == d]
            route.fulfill(status=200, content_type="application/json", body=json.dumps(rows))
        elif "/rest/v1/rpc/my_progress" in u:
            route.fulfill(status=200, content_type="application/json", body=prog)
        elif "/rest/v1/rpc/my_recommended" in u:   # v5.5: the training position due today
            route.fulfill(status=200, content_type="application/json", body=json.dumps([{
                "id": "T1234567", "fen": "8/8/8/3k4/8/8/8/4K2Q w - - 0 1", "title": "Training: Queen mate", "theme": "Basic mates",
                "tip": None, "difficulty": "beginner", "due_on": today, "is_new": True, "tries": 0, "wins": 0, "wins_in_row": 0, "best": None}]))
        elif "/rest/v1/rpc/position_par" in u:   # v4.21: par 1 (mate in one)
            route.fulfill(status=200, content_type="application/json", body="1")
        elif "/rest/v1/rpc/" in u:
            sent.append((u.rsplit("/", 1)[1], route.request.post_data or ""))
            route.fulfill(status=200, content_type="application/json", body="{}")
        else:
            route.fulfill(status=200, content_type="application/json", body="[]")
    page.route("**/*.supabase.co/**", supabase)
    name = "favourite tile"
    try:
        page.evaluate("""() => { localStorage.setItem("pe-auth", JSON.stringify({access_token: "t.e30.x", refresh_token: "r1",
            expires_at: Math.floor(Date.now() / 1000) + 3600, email: "t@example.com", id: "u1"}));
            localStorage.setItem("pe-howto", "1"); localStorage.setItem("pe-name-asked", "1"); }""")
        page.reload(); page.wait_for_function("typeof PE !== 'undefined'", timeout=10000); page.wait_for_timeout(800)
        if page.is_visible("#howto"):
            page.click("#howto-close"); page.wait_for_timeout(200)
        page.click("#st-alt"); page.wait_for_timeout(500)
        # From v4.32 the Recommended tile has no level badge: the favourites keep theirs. From v5.5 the
        # tile is the training position the database says is due (here new, "New: Basic mates")
        page.wait_for_timeout(300);
        badges = page.eval_on_selector_all("#pick .pk[data-id]", "els => els.map(e => [e.dataset.id, e.classList.contains('rec'), e.querySelector('.lvl') ? e.querySelector('.lvl').innerText.trim().toLowerCase() : ''])")
        line = page.locator("#pick-grid .pk.rec .tm").count() if page.locator("#pick-grid .pk.rec").count() else -1   # v7.0: no line under the title
        record(badges == [["T1234567", True, ""]]
               and line == 0,
               "my endgames: no favourite positions (v10.5); the Recommended tile is the training position due, no badge (v4.5, v4.32, v5.5)", f"{badges}, line {line!r}")
        own = page.inner_text("#pick-grid .pk.own .tm").strip()
        record(own == "Set up an endgame to play. Add a title and tip, and share it with friends.",
               "my endgames: the Create tile's wording (v9.2, v10.5)", own)
        stages = page.evaluate("""async () => { const m = await import('./js/favourites.js');
            return [null, {tries: 1, wins: 0, wins_in_row: 0}, {tries: 3, wins: 0, wins_in_row: 0},
                    {tries: 5, wins: 2, wins_in_row: 0}, {tries: 5, wins: 3, wins_in_row: 2}, {tries: 4, wins: 4, wins_in_row: 4}, {tries: 3, wins: 3, wins_in_row: 3},
                    {tries: 1, wins: 1, wins_in_row: 1}, {tries: 2, wins: 2, wins_in_row: 2}, {tries: 3, wins: 1, wins_in_row: 0}].map(m.stageOf); }""")
        # v6.17: a first-try win is Started, 2 games Learning (won or not), Winning needs 3 games and a win
        # v7.0: Mastered needs at least 4 games (3 wins in 3 games is Winning)
        record(stages == [0, 1, 2, 3, 3, 4, 3, 1, 2, 3], "my endgames: progress stages New, Started, Learning, Winning, Mastered (v4.6; rules from v6.17; 4 games from v7.0)", str(stages))
        page.screenshot(path=str(OUT / "my-endgames-badges-phone.png"))
        # v5.11: the heading top-left, level with Home, one line, the same size as My games; the start
        # screen's My endgames button has the 2×2 icon before its words
        head = page.evaluate("""(() => { const h = document.querySelector('#pick-t'), x = document.querySelector('#pick-x').getBoundingClientRect(),
            t = h.querySelector('.ht'), r = t.getBoundingClientRect(), cs = getComputedStyle(h);
            return [Math.round(r.left), Math.abs((r.top + r.bottom) / 2 - (x.top + x.bottom) / 2) < 4, cs.fontSize, getComputedStyle(t).whiteSpace, cs.textAlign]; })()""")
        icon = page.evaluate("document.querySelector('#st-alt').firstElementChild && document.querySelector('#st-alt').firstElementChild.tagName.toLowerCase()")
        record(head[0] < 40 and head[1] and head[2] == "28px" and head[3] == "nowrap" and head[4] == "left" and icon == "svg",
               "my endgames: heading top-left, level with Home, 28px, one line; 2×2 icon on the start screen's button (v5.11)", f"{head}, icon {icon}")
        # v5.10: the position card was removed: tapping a favourite starts the game straight away
        mine_list(page, "fav"); n0 = len(sent); page.click('#er-tab [data-er="U1234568"]'); page.wait_for_timeout(200)
        page.click("#er-tab .ci-fav"); page.wait_for_timeout(600); gone = "U1234568" not in mine_ids(page); page.click("#rp-undo-b"); page.wait_for_timeout(900)
        calls = [(c[0], json.loads(c[1])) for c in sent[n0:] if c[0] == "set_favourite"]
        record(gone and "U1234568" in mine_ids(page) and calls[:2] == [("set_favourite", {"p_id": "U1234568", "p_on": False}), ("set_favourite", {"p_id": "U1234568", "p_on": True})],
               "Endgames: the heart takes a favourite off the list, with Undo to put it back (v5.15; v10.5: here)", f"{gone} {calls}")
        page.click('#er-tab .crs-go[data-pid="U1234567"]'); page.wait_for_timeout(1200)
        started = (app(page, "G.chess.fen()") == MATE_IN_ONE and page.locator("#pd").count() == 0
                   and not page.is_visible("#pick") and page.is_visible("#board"))
        record(started, "play: tapping a favourite starts the game straight away, no position card (v5.10)")
        kind = page.get_attribute("#gt .gi", "data-kind")
        record(kind == "own" and page.locator("#gt .gi svg").count() == 1,
               "play: a position set up by a player has the person before its title (v5.13, a person from v5.15)", str(kind))
        page.screenshot(path=str(OUT / "favourite-straight-to-game-phone.png"))
        rect = "s => { const r = document.querySelector(s).getBoundingClientRect(); return [r.left, r.top, r.width].map(Math.round); }"
        board_before = page.evaluate(f"({rect})('#board')")
        page.click('[data-sq="a1"]'); page.wait_for_timeout(150)
        page.click('[data-sq="a8"]'); page.wait_for_timeout(400)   # Ra8 mate; the result screen opens 0.9 s later
        # v5.10: in the moment before the result screen, the game screen keeps the move count and no lines
        # under Moves, Accuracy and Time, so the stats box doesn't grow and the board doesn't move
        board_after = page.evaluate(f"({rect})('#board')")
        before_res = (page.inner_text("#wcn"), page.is_visible("#wcp"), page.is_visible("#acc-r"), page.is_visible("#clk-r"),
                      page.is_visible("#end"), page.locator("#seeres").count())
        record(before_res == ("1", False, False, False, False, 0) and board_after == board_before,
               "play: at the end of the game the stats box and board stay still until the result screen; no See result (v5.10)",
               f"Moves, lines shown, result screen, See result: {before_res}; board {board_before} → {board_after}")
        page.wait_for_timeout(3600)
        tries = [b for f, b in sent if f == "record_try"]
        record(any('"p_seconds"' in b and '"p_result":"win"' in b for b in tries),
               "play: a win at a favourite sends its time", (tries[-1][:160] if tries else "nothing sent"))
        # v4.21: after a win with a par, the move score in place of the move count
        record(page.inner_text("#wcn") == "100%" and page.inner_text("#wcp").rstrip("!") == "1 · par 1",   # "!!" from v5.2 when it is a new fewest
               "play: the result screen shows the move score against par (v4.21)", f"{page.inner_text('#wcn')} / {page.inner_text('#wcp')}")
        # v5.1, v5.2: your records at the position against today's earlier tries only (best accuracy
        # 72%, fastest win 1:35, fewest moves 3; an earlier day had 100%, 1:04 and 1, which don't count):
        # 100% is a new best, a win in a second or two a new fastest, mate in one a new fewest
        recs = (page.inner_text("#acc-r") if page.is_visible("#acc-r") else "", page.inner_text("#clk-r") if page.is_visible("#clk-r") else "",
                page.inner_text("#wcp"), page.get_attribute("#wcp", "class") or "")
        tops = page.evaluate("['#endbox .wc .lb', '#endbox #acc .lb', '#endbox #clk-lb'].map(s => Math.round(document.querySelector(s).getBoundingClientRect().top))")
        record(recs == ("New best!!", "New fastest!!", "1 · par 1!!", "new") and len(set(tops)) == 1,
               "play: result screen records against today's tries: New best!!, New fastest!!, 1 · par 1!!, labels lined up (v5.1, v5.2)", f"{recs}, label tops {tops}")
        page.screenshot(path=str(OUT / "result-records-phone.png"))
        firsts = page.evaluate("['#endshare', '#endagain'].map(s => (document.querySelector(s).firstElementChild || {}).tagName)")
        record([str(f).lower() for f in firsts] == ["svg", "svg"] and page.inner_text("#endagain").strip() == "Play again",
               "play: the result screen's Share and Play again have their icons first (v5.11)", str(firsts))
        # From v4.2 every try sends White's move count (mate in one: 1 move)
        record(any('"p_moves":1' in b and '"p_result":"win"' in b for b in tries),
               "play: a try sends White's move count", (tries[-1][:200] if tries else "nothing sent"))
        # From v4.16 every try sends the whole game as PGN, with its outcome
        record(any('"p_game"' in b and 'Ra8#' in b and '[Result \\"1-0\\"]' in b
                   and '"termination":"Checkmate"' in b for b in tries),
               "play: a try sends the game as PGN (v4.16)", (tries[-1][-260:] if tries else "nothing sent"))
        # v5.10: closing the result screen leaves the game screen as it was: move count, no lines, no See result
        page.evaluate("document.querySelector('#end').classList.remove('show')"); page.wait_for_timeout(300)
        closed = (page.inner_text("#wcn"), page.is_visible("#wcp"), page.is_visible("#acc-r"), page.is_visible("#clk-r"))
        record(closed == ("1", False, False, False),
               "play: closing the result screen goes back to the move count, with no lines under the stats (v5.10)", str(closed))
        page.evaluate("document.querySelector('#end').classList.add('show')"); page.wait_for_timeout(300)
        if page.is_visible("#streak"): page.mouse.click(60, 780); page.wait_for_timeout(1200)
        label = page.get_attribute("#end-home", "aria-label")
        page.click("#end-home"); page.wait_for_timeout(1200)
        record(label == "Back to My progress" and page.is_visible("#reports"),
               "play: " + name + " the result screen goes back to where it was opened (v5.8)", f"label {label}, My progress shown {page.is_visible('#reports')}")
    except Exception as e:
        record(False, "play: " + name + " stopped with an error", str(e).splitlines()[0][:200])
    errs = real_errors(page)
    record(not errs, "play: " + name + ": no errors in the page", "; ".join(errs[:3]))
    page.close()


# Level badge and week strip (from v4.3): today's position from the database with a difficulty
# shows its level badge (not its title) and the week strip with today ringed; the result screen
# shows the badge, and the share text says "📅 Sunday · Grandmaster".
# v5.8: "Play again" in My games opens the game with from=games; its corner button shows the
# My games icon and goes back to My games (from v6.9 on the same page, #reports, with the card turn)
def back_to_games(browser, url):
    page = open_page(browser, url + "?fen=8/8/8/4k3/8/8/4P3/4K3_w&from=games&g=U1234567.2026-12-12.1600.1", 390, 844)
    try:
        page.wait_for_timeout(800)
        if page.is_visible("#howto"): page.click("#howto-close"); page.wait_for_timeout(300)
        label = page.get_attribute("#home", "aria-label")
        clean = "from=" not in page.url and "fen=" not in page.url
        go_home(page); page.wait_for_timeout(1500)
        inpage = page.is_visible("#reports") and page.url.endswith("#my-games") and "reports.html" not in page.url
        record(label == "Back to My progress" and clean and inpage,
               "back: a game from My games goes back to My games, on the same page (v5.8, v6.9)", f"label {label}, address cleaned {clean}, went to {page.url}, shown {inpage}")
    except Exception as e:
        record(False, "back: stopped with an error", str(e).splitlines()[0][:200])
    page.close()


def level_badges(browser, url):
    import datetime, json
    name = "level badge"
    t = datetime.date.today()
    day_name = t.strftime("%A")
    row = {"id": "D2527276", "fen": MATE_IN_ONE, "title": "Rook mate", "material": "KR v KPPP", "daily_date": t.isoformat(),
           "set_by_name": "Rob", "source": None, "difficulty": "grandmaster"}
    ctx = browser.new_context(viewport={"width": 390, "height": 844})
    page = ctx.new_page(); page.errors = []
    page.on("pageerror", lambda e: page.errors.append(str(e) + " @ " + (e.stack or "")[:300]))
    ctx.route("**/stockfish-*", lambda route: route.abort())
    ctx.route("**/*.supabase.co/**", lambda route: route.fulfill(status=200, content_type="application/json",
              body=json.dumps([row]) if "/rest/v1/positions" in route.request.url and "daily_date=not.is.null" in route.request.url else "[]"))
    streak = json.dumps({"n": 4, "last": t.isoformat()})
    ctx.add_init_script('localStorage.setItem("pe-howto", "1"); localStorage.setItem("pe-name-asked", "1"); localStorage.setItem("pe-streak", ' + json.dumps(streak) + ');')
    try:
        page.goto(url); page.wait_for_function("typeof PE !== 'undefined'", timeout=10000); page.wait_for_timeout(800)
        record(not page.query_selector("#start .lvl") and not page.is_visible("#st-date"),
               "level: the start screen has no level badge or title (v4.4)", page.inner_text("#st-date"))
        record(page.inner_text("#st-hello").strip() == "You’re on a 4 day streak",
               "start: the greeting line carries the streak (v4.4)", page.inner_text("#st-hello"))
        bars = page.eval_on_selector_all("#st-week .wk > div", "els => els.map(e => e.className)")
        record(page.is_visible("#st-week") and len(bars) == 7 and "now" in bars[t.isoweekday() - 1]
               and "wk-beginner" in bars[0] and "wk-grandmaster" in bars[6],
               "level: the week strip shows Monday to Sunday with today ringed", str(bars))
        record("Beginner Monday · Grandmaster Sunday" in page.inner_text("#st-week"), "level: week strip caption (v4.11)", page.inner_text("#st-week")[-60:])
        record(page.evaluate("!document.querySelector('#st-by') && !document.querySelector('#st-no') && !document.querySelector('#st-rating')"),
               "start: no set-up, day and tries, or rating lines (v6.14)")
        page.screenshot(path=str(OUT / "level-start-phone.png"))
        page.click("#st-play"); page.wait_for_timeout(1500)
        # v6.20: the heading says what you're playing; the date and who set it up on the line under it (#setby before)
        sb = page.evaluate("""(() => [document.querySelector('#gt .ht').textContent, document.querySelector('#gt .hs').textContent, document.querySelector('#setby').offsetParent === null,
            !!document.querySelector('#tally') && document.querySelector('#tally').offsetParent === null])()""")
        record(sb[0] == "Today’s endgame" and sb[1].endswith(" · Set up by Rob") and sb[2] and sb[3],
               "game: heading Today’s endgame, the date and Set up by Rob under it; no rating pills on the game screen (v6.20)", str(sb))
        page.click('[data-sq="a1"]'); page.click('[data-sq="a8"]'); page.wait_for_timeout(2500)
        # v4.13: the badge is in the Show key moments part (Show more before v4.18; hidden while folded), below the figures
        folded_hidden = not page.is_visible("#endbox #end-lvl")
        if page.inner_text("#more-lb").strip() == "Show key moments": page.click("#more-tog"); page.wait_for_timeout(200)
        record(folded_hidden and page.is_visible("#endbox #end-lvl") and page.inner_text("#end-lvl").strip().lower() == "grandmaster",
               "level: the level badge is in Show key moments on the result screen (v4.13)", page.inner_text("#end-lvl") if page.is_visible("#end-lvl") else "hidden")
        record(page.evaluate("document.querySelector('#end-lvl').getBoundingClientRect().top >= document.querySelector('#endbox .irow').getBoundingClientRect().bottom"),
               "level: the badge sits below the figures, above the move ratings (v4.13)")
        page.click("#more-tog"); page.wait_for_timeout(200)   # folded again, as the next checks expect
        # "Show key moments" (v4.4 as "Show more"): pills folded away, colour bar showing; tap to open.
        # From v4.18 the choice isn't remembered: every result screen opens folded
        segs = page.eval_on_selector_all("#more-bar i", "els => els.length")
        record(not page.is_visible("#tally") and page.is_visible("#more-tog") and segs >= 1
               and page.inner_text("#more-lb").strip() == "Show key moments",
               "result: move ratings folded behind Show key moments, with the colour bar", f"{segs} segments")
        page.click("#more-tog"); page.wait_for_timeout(200)
        record(page.is_visible("#tally") and not page.is_visible("#more-bar") and page.inner_text("#more-lb").strip() == "Hide key moments"
               and page.evaluate("localStorage.getItem('pe-more')") is None,
               "result: Show key moments opens the move ratings, not remembered (v4.18)",
               f"tally {page.is_visible('#tally')}, bar {page.is_visible('#more-bar')}, label {page.inner_text('#more-lb')!r}, saved {page.evaluate('localStorage.getItem(`pe-more`)')}")
        page.screenshot(path=str(OUT / "level-result-phone.png"))
        page.evaluate("localStorage.setItem('pe-share', 'full')")   # v5.15: the day and level are in the Comprehensive text
        share = app(page, "shareText()")
        page.evaluate("localStorage.removeItem('pe-share')")
        record(("📅 " + day_name + " · Grandmaster") in share, "level: the share text says the day and level", share[:120])
    except Exception as e:
        record(False, "play: " + name + " stopped with an error", str(e).splitlines()[0][:200])
    errs = real_errors(page)
    record(not errs, "play: " + name + ": no errors in the page", "; ".join(errs[:3]))
    ctx.close()


# Streak screen (v4.9): spins in when a game puts the streak up or the daily wins up (first win of
# the day at today's daily position, signed in), then the result screen; the streak number grows
# if the streak went up, the next segment round the badge fills in if the daily wins did. Phone size.
# v5.15: on the start screen "3 day" in "You're on a 3 day streak" opens the streak screen over it;
# its button says "Close", and a tap anywhere flips back to the start screen
def streak_from_start(browser, url):
    import datetime, json
    y = (datetime.date.today() - datetime.timedelta(days=1)).isoformat()
    name = "streak from the start screen"
    ctx = browser.new_context(viewport={"width": 390, "height": 844})
    page = ctx.new_page(); page.errors = []
    page.on("pageerror", lambda e: page.errors.append(str(e) + " @ " + (e.stack or "")[:300]))
    ctx.route("**/stockfish-*", lambda route: route.abort())
    ctx.route("**/*.supabase.co/**", lambda route: route.abort())
    ctx.add_init_script('localStorage.setItem("pe-howto", "1"); localStorage.setItem("pe-name-asked", "1"); localStorage.setItem("pe-streak", ' + json.dumps(json.dumps({"n": 3, "last": y})) + ');')
    try:
        page.goto(url); page.wait_for_function("typeof PE !== 'undefined'", timeout=10000); page.wait_for_timeout(1200)
        line = page.inner_text("#st-hello").strip()
        link = page.inner_text("#st-stk").strip() if page.query_selector("#st-stk") else ""
        u = page.evaluate("getComputedStyle(document.querySelector('#st-stk')).textDecorationLine") if link else ""
        page.click("#st-stk"); page.wait_for_timeout(1200)
        shown = page.is_visible("#streak") and page.inner_text("#stk-n").strip() == "3"
        top = page.evaluate("document.elementFromPoint(195, 300).closest('#streak, #start')?.id")
        tap = page.inner_text("#stk-x").strip()
        page.screenshot(path=str(OUT / "streak-from-start-phone.png"))
        page.mouse.click(60, 780); page.wait_for_timeout(1200)
        back = not page.is_visible("#streak") and page.is_visible("#st-play")
        page.click("#st-stk"); page.wait_for_timeout(1200)
        page.click("#stk-x"); page.wait_for_timeout(1200)
        back2 = not page.is_visible("#streak") and page.is_visible("#st-play")
        record(line == "You’re on a 3 day streak" and link == "3 day" and "underline" in u and shown and top == "streak" and tap == "Close" and back and back2,
               name + ": \"3 day\" is a link to the streak screen, and a tap goes back (v5.15)",
               f"line {line!r}, link {link!r} {u}, shown {shown}, top {top}, button {tap!r}, back {back} {back2}")
    except Exception as e:
        record(False, name + " stopped with an error", str(e).splitlines()[0][:200])
    errs = real_errors(page)
    record(not errs, name + ": no errors in the page", "; ".join(errs[:3]))
    ctx.close()


def streak_screen(browser, url):
    import datetime, json
    t = datetime.date.today(); y = (t - datetime.timedelta(days=1)).isoformat()
    row = {"id": "D2527276", "fen": MATE_IN_ONE, "title": "Rook mate", "material": "KR v KPPP", "daily_date": t.isoformat(),
           "set_by_name": None, "source": None, "difficulty": "grandmaster"}
    def run(name, streak, wins, checks, rating=None):   # rating (v6.10): {"r": before, "after": after a save, "n": rated games}
        ctx = browser.new_context(viewport={"width": 390, "height": 844})
        page = ctx.new_page(); page.errors = []
        page.on("pageerror", lambda e: page.errors.append(str(e) + " @ " + (e.stack or "")[:300]))
        ctx.route("**/stockfish-*", lambda route: route.abort())
        def supabase(route):
            u = route.request.url
            if rating and "/rpc/record_try" in u: rating["r"] = rating["after"]   # the database moves the rating as it saves
            body = (json.dumps([row]) if "/rest/v1/positions" in u and "daily_date=not.is.null" in u
                    else json.dumps([wins]) if "/rest/v1/profiles" in u and "daily_wins" in u
                    else json.dumps([{"rating": rating["r"], "rated_games": rating["n"]}]) if rating and "/rest/v1/profiles" in u and "rating" in u
                    else json.dumps([{"change": 5}, {"change": rating["after"] - rating["before"]}]) if rating and "/rest/v1/rating_games" in u
                    else "[]")
            route.fulfill(status=200, content_type="application/json", body=body)
        ctx.route("**/*.supabase.co/**", supabase)
        ctx.add_init_script('if (!sessionStorage.getItem("seeded")) { sessionStorage.setItem("seeded", "1"); localStorage.setItem("pe-howto", "1"); localStorage.setItem("pe-name-asked", "1"); localStorage.setItem("pe-streak", ' + json.dumps(json.dumps(streak)) + '); '
            + 'localStorage.setItem("pe-auth", JSON.stringify({access_token: "t.e30.x", refresh_token: "r1", expires_at: Math.floor(Date.now() / 1000) + 3600, email: "t@example.com", id: "u1"})); }')
        try:
            page.goto(url); page.wait_for_function("typeof PE !== 'undefined'", timeout=10000); page.wait_for_timeout(1000)
            page.click("#st-play"); page.wait_for_timeout(600)
            page.click('[data-sq="a1"]'); page.click('[data-sq="a8"]')
            checks(page)
        except Exception as e:
            record(False, "play: " + name + " stopped with an error", str(e).splitlines()[0][:200])
        errs = real_errors(page)
        record(not errs, "play: " + name + ": no errors in the page", "; ".join(errs[:3]))
        ctx.close()

    def both(page):   # streak 3 → 4 and daily wins 9 → 10: a new badge
        page.wait_for_selector("#stk-svg .seg-new", state="attached", timeout=6000)
        shown = page.is_visible("#streak") and page.inner_text("#stk-n").strip() == "4" and not page.is_visible("#end")
        bump = page.evaluate("document.querySelector('#streak').classList.contains('bump')")
        fresh = page.eval_on_selector_all("#stk-svg .seg-new", "els => els.length")   # v10.10: once the streak has grown
        page.screenshot(path=str(OUT / "streak-phone.png"))
        record(shown and bump and fresh == 1 and not page.query_selector("#stk-dots"),
               "streak: streak and daily wins up: the number grows, the last segment fills (v4.9)", f"shown {shown}, bump {bump}, new segments {fresh}")
        page.wait_for_timeout(3000)
        badge = page.text_content("#stk-svg text") if page.query_selector("#stk-svg text") else ""
        bl = page.get_attribute("#stk-badge", "aria-label") or ""
        record(badge == "10" and "New badge! 10 daily games won" in bl and not page.query_selector("#stk-bl"),
               "streak: then the new 10+ badge pops in, its line only read out (v4.9, v6.11)", f"badge {badge!r}, label {bl!r}")
        page.screenshot(path=str(OUT / "streak-new-badge-phone.png"))
        page.wait_for_timeout(2600)
        stays = page.is_visible("#streak") and not page.is_visible("#end")
        # v5.12: no logo on the streak and result screens, nor a cross on the streak screen
        nologo = page.locator("#streak .logo, #end .logo, #streak .lg-tag, #end .lg-tag").count() == 0
        page.mouse.click(60, 780); page.wait_for_timeout(1200)   # a tap anywhere
        record(nologo, "streak and result screens: no logo (v5.12)", str(nologo))
        record(stays and page.is_visible("#end") and not page.is_visible("#streak") and "day streak" not in page.inner_text("#end"),
               "streak: stays until a tap anywhere, then the result screen, with no streak line (v9.3)", f"stayed {stays}, end {page.is_visible('#end')}, streak {page.is_visible('#streak')}")
        page.click("#endagain"); page.wait_for_timeout(1200)
        page.click('[data-sq="a1"]'); page.click('[data-sq="a8"]'); page.wait_for_timeout(2600)
        record(page.is_visible("#end") and not page.is_visible("#streak"), "streak: a second win the same day goes straight to the result",
               f"end {page.is_visible('#end')}, streak {page.is_visible('#streak')}")
    run("streak screen", {"n": 3, "last": y}, {"daily_wins": 9, "daily_wins_last_day": y}, both)

    def wins_only(page):   # streak already counted today; first daily win today: 8 → 9
        page.wait_for_selector("#stk-svg .seg-new", state="attached", timeout=6000)
        shown = page.is_visible("#streak") and page.inner_text("#stk-n").strip() == "4"
        bump = page.evaluate("document.querySelector('#streak').classList.contains('bump')")
        fresh = page.eval_on_selector_all("#stk-svg .seg-new", "els => els.length")
        bl = page.get_attribute("#stk-badge", "aria-label") or ""
        record(shown and not bump and fresh == 1 and "9 daily games won" in bl,
               "streak: daily wins up on its own: the screen shows again, the next segment fills (v4.9)",
               f"shown {shown}, bump {bump}, new segments {fresh}, label {bl!r}")
        page.screenshot(path=str(OUT / "streak-wins-only-phone.png"))
    run("streak screen (daily wins only)", {"n": 4, "last": t.isoformat()}, {"daily_wins": 8, "daily_wins_last_day": y}, wins_only)

    def neither(page):   # streak and daily win both already counted today
        page.wait_for_timeout(2400)
        record(page.is_visible("#end") and not page.is_visible("#streak"), "streak: nothing new today: straight to the result",
               f"end {page.is_visible('#end')}, streak {page.is_visible('#streak')}")
    run("streak screen (nothing new)", {"n": 4, "last": t.isoformat()}, {"daily_wins": 9, "daily_wins_last_day": t.isoformat()}, neither)

    # v6.10: nothing new but the rating moves (a first try today at Master strength): the streak screen
    # comes in with the three cards, the rating counting from 1,300 to 1,313, and today's change
    def rating_only(page):
        page.wait_for_function("document.querySelector('#streak').classList.contains('show')", timeout=6000)
        page.wait_for_timeout(2200)
        label = page.inner_text("#stk-rl").strip(); num = page.inner_text("#stk-rn").strip()
        grew = page.evaluate("document.querySelector('#streak').classList.contains('rbump')")
        cards = page.eval_on_selector_all("#streak .stk-c:not([hidden])", """els => els.map(e => { const r = e.getBoundingClientRect();
                                            return [Math.round(r.width), Math.round(r.height), Math.round(r.top)]; })""")
        gaps = [cards[i + 1][2] - cards[i][2] - cards[i][1] for i in range(len(cards) - 1)]
        record(page.is_visible("#stk-rc") and label == "Rating" and num == "1,313" and grew
               and page.inner_text("#stk-streak").split("\n")[0].strip() == "Streak"
               and len(cards) == 3 and cards[0][2] == cards[1][2] and cards[0][0] == cards[1][0] and cards[2][2] > cards[0][2]
               and page.inner_text("#stk-rd").strip() == "+13" and "won · next badge at" in page.inner_text("#stk-wl") and not page.is_visible("#end"),
               "streak: the rating moving brings the streak screen in, counting to the new rating; rating and streak side by side, the badge under them (v9.7), +13 under the rating (v6.10, v7.0)",
               f"label {label!r}, rating {num!r}, grew {grew}, cards {cards}, gaps {gaps}")
        page.screenshot(path=str(OUT / "streak-rating-phone.png"))
    run("streak screen (rating only)", {"n": 4, "last": t.isoformat()}, {"daily_wins": 9, "daily_wins_last_day": t.isoformat()}, rating_only,
        {"r": 1300, "before": 1300, "after": 1313, "n": 25})
    # provisional: the first 20 rated games
    def provisional(page):
        page.wait_for_function("document.querySelector('#streak').classList.contains('show')", timeout=6000)
        page.wait_for_timeout(2200)
        label = page.inner_text("#stk-rl").strip()
        record(label == "Rating" and page.inner_text("#stk-rn").strip() == "620" and page.inner_text("#stk-rd").strip() == "−20",
               "streak: no \"provisional\"; a rating that went down shows −20 (v7.0)", f"label {label!r}")
    run("streak screen (provisional rating)", {"n": 4, "last": t.isoformat()}, {"daily_wins": 9, "daily_wins_last_day": t.isoformat()}, provisional,
        {"r": 640, "before": 640, "after": 620, "n": 3})

    # v4.10: signed in, the account's streak is shown (9 on the account, 2 in this browser); a win
    # takes it to 10; and a sign-in hands this browser's streak to adopt_streak
    def account(page):
        page.wait_for_timeout(2000)
        n = page.inner_text("#stk-n").strip() if page.is_visible("#streak") else "hidden"
        record(n == "10", "streak: signed in, the account's streak is shown and goes up (v4.10)", f"streak screen says {n!r}")
        sent = page.evaluate("""async () => { const sent = []; const f = window.fetch; window.fetch = (u, o) => { if (String(u).includes("adopt_streak")) sent.push(o && o.body); return f(u, o); };
            localStorage.setItem("pe-streak", JSON.stringify(%s));   // v9.4: days played signed out
            document.dispatchEvent(new Event("pe-signed-in")); await new Promise(r => setTimeout(r, 800)); window.fetch = f; return sent; }""" % json.dumps({"n": 3, "last": t.isoformat()}))
        body = json.loads(sent[0]) if sent else {}
        record(body.get("p_n") == 3 and body.get("p_last") == t.isoformat(), "streak: signing in offers this browser's streak to the account (v4.10)", str(body))
    run("streak screen (account streak)", {"n": 2, "last": y}, {"streak": 9, "streak_last_day": y, "daily_wins": 9, "daily_wins_last_day": t.isoformat()}, account)


# No jump at the end of a card flip (v4.12): on iPhone Safari 100vh is the height with the toolbars
# hidden, taller than what you see. Made to happen here, then the streak screen's content must be
# in the same place on the last frame of the turn as once it has settled.
def flip_no_jump(browser, url):
    import datetime, json
    name = "flip: no jump at the end"
    t = datetime.date.today(); y = (t - datetime.timedelta(days=1)).isoformat()
    row = {"id": "D2527276", "fen": MATE_IN_ONE, "title": "Rook mate", "material": "KR v KPPP", "daily_date": t.isoformat(),
           "set_by_name": None, "source": None, "difficulty": "grandmaster"}
    ctx = browser.new_context(viewport={"width": 390, "height": 760})
    page = ctx.new_page(); page.errors = []
    page.on("pageerror", lambda e: page.errors.append(str(e) + " @ " + (e.stack or "")[:300]))
    ctx.route("**/stockfish-*", lambda route: route.abort())
    ctx.route("**/*.supabase.co/**", lambda route: route.fulfill(status=200, content_type="application/json",
              body=json.dumps([row]) if "daily_date=not.is.null" in route.request.url else "[]"))
    ctx.add_init_script('localStorage.setItem("pe-howto", "1"); localStorage.setItem("pe-name-asked", "1"); if (!sessionStorage.getItem("s")) { sessionStorage.setItem("s", "1"); localStorage.setItem("pe-streak", ' + json.dumps(json.dumps({"n": 3, "last": y})) + '); }')
    ctx.add_init_script("document.addEventListener('DOMContentLoaded', () => { const s = document.createElement('style'); s.textContent = 'html.flipping body{min-height:900px}'; document.head.appendChild(s); });")
    sample = """sel => new Promise(res => { const out = [], t0 = performance.now();
      (function f(){ const e = document.querySelector(sel), box = e && e.closest('#end, #streak');
        if (box && getComputedStyle(box).display !== 'none') out.push([PE.G.flipping ? 1 : 0, e.getBoundingClientRect().top]);
        if (performance.now() - t0 < 1600) requestAnimationFrame(f); else res(out); })(); })"""
    try:
        page.goto(url); page.wait_for_function("typeof PE !== 'undefined'", timeout=10000); page.wait_for_timeout(800)
        page.click("#st-play"); page.wait_for_timeout(600)
        page.click('[data-sq="a1"]'); page.click('[data-sq="a8"]')
        s = page.evaluate(sample, "#streak .card")
        turning, settled = [x[1] for x in s if x[0]], [x[1] for x in s if not x[0]]
        ok = bool(turning and settled) and abs(turning[-1] - settled[-1]) < 2
        record(ok, name + " (v4.12)", f"last frame turning {turning[-1] if turning else None:.1f}, settled {settled[-1] if settled else None:.1f}" if turning and settled else str(s[-3:]))
    except Exception as e:
        record(False, name + " stopped with an error", str(e).splitlines()[0][:200])
    errs = real_errors(page)
    record(not errs, name + ": no errors in the page", "; ".join(errs[:3]))
    ctx.close()


# Clock warnings (v4.4): the figure turns red from 1:00; the phone buzzes twice at 1:00, once at
# 0:50 … 0:10, then every 2 seconds. navigator.vibrate is stood in for to count the buzzes.
def clock_warnings(browser, url):
    name = "clock warnings"
    page = open_page(browser, url, 390, 844, stockfish=True)
    page.evaluate("() => { window.__final = 0; new MutationObserver(() => { if (document.querySelector('#clock').hasAttribute('data-final')) window.__final++; }).observe(document.querySelector('#clock'), {attributes: true}); }")
    page.evaluate("() => { window.__buzz = []; navigator.vibrate = p => { window.__buzz.push([Math.ceil((PE.G.limit * 1000 - (Date.now() - PE.G.t0)) / 1000), p]); return true; }; }")
    try:
        if page.is_visible("#howto"):
            page.click("#howto-close"); page.wait_for_timeout(200)
        page.click("#st-alt"); page.wait_for_timeout(400)
        page.click("#pick-edit"); page.wait_for_timeout(200)
        page.fill("#ed-fen", "7k/8/8/8/8/8/8/1Q2K3 w - - 0 1"); page.click("#ed-load"); page.wait_for_timeout(200)
        page.click("#ed-play"); page.wait_for_timeout(800)
        page.click('[data-sq="e1"]'); page.click('[data-sq="e2"]')
        page.wait_for_function("!PE.G.busy && PE.G.chess.history().length === 2", timeout=20000)
        record(app(page, "G.limit") == 300, "clock: a 5 minute game", str(app(page, "G.limit")))
        app(page, "G.t0 = Date.now() - 238500")   # 61.5 seconds left
        page.wait_for_timeout(1000)
        low = page.evaluate("document.querySelector('#clock').hasAttribute('data-low')")
        page.wait_for_timeout(1200)
        record(not low and page.evaluate("document.querySelector('#clock').hasAttribute('data-low')") and page.inner_text("#clk") == "1:00",
               "clock: red from 1:00 (not before)", page.inner_text("#clk"))
        page.wait_for_timeout(10000)
        app(page, "G.t0 = Date.now() - 288500")   # 11.5 seconds left
        page.wait_for_timeout(12500)
        got = page.evaluate("window.__buzz")
        marks = [b[0] for b in got]
        record(marks == [60, 50, 10, 8, 6, 4, 2] and isinstance(got[0][1], list) and not isinstance(got[1][1], list),
               "clock: buzzes twice at 1:00, then at 0:50, 0:10 and every 2 seconds", str(got))
        record(app(page, "G.pulses") == 8 and page.evaluate("window.__final") > 0,
               "clock: the figure pulses at each mark (twice at 1:00) and glows in the last 10 s (v4.13)", f"pulses {app(page, 'G.pulses')}, glow seen {page.evaluate('window.__final')}")
        # v8.9: this position isn't today's, so it goes on past 0:00, for 10 off once
        app(page, "G.t0 = Date.now() - 290000"); page.wait_for_timeout(200); p0 = app(page, "PE.plusRating(95)")
        app(page, "G.t0 = Date.now() - 311500"); page.wait_for_timeout(1300)
        up = [page.inner_text("#clk"), app(page, "G.timeUp"), page.is_visible("#end"), page.evaluate("[...document.querySelector('#clock').attributes].map(a => a.name).filter(n => /low|final/.test(n)).join()"), p0 - app(page, "PE.plusRating(95)")]
        buzzes = page.evaluate("window.__buzz.length"); mv = app(page, "G.chess.history().length")
        page.click('[data-sq="e2"]'); page.click('[data-sq="d3"]'); page.wait_for_function("n => !PE.G.busy && PE.G.chess.history().length > n + 1", arg=mv, timeout=20000)
        page.click("#undo") if page.locator("#undo").count() else None; page.wait_for_timeout(300)
        app(page, "G.t0 = Date.now() - 900000"); page.wait_for_timeout(200)
        record(up == ["+0:12", False, False, "data-low", 10] and page.evaluate("window.__buzz.length") == buzzes and p0 - app(page, "PE.plusRating(95)") - 5 * app(page, "3 - G.undos") == 10,
               "clock: past 0:00 any other game goes on: +0:12, red, no glow or buzz, 10 off the +score once, moves and takebacks work (v8.9)", str(up))
        pgn = page.evaluate("PE.gamePgn(false)"); record("[%used" in pgn and "clk -" not in pgn, "clock: the PGN has the time used past 5 minutes, never a negative clock (v8.9)", pgn[-300:])
        # Today's endgame still ends
        page.evaluate("import('./js/state.js').then(m => m.loadFen(PE.TODAY.fen))"); page.wait_for_timeout(500)
        app(page, "G.t0 = Date.now() - 299500"); page.wait_for_timeout(2500)
        record(page.is_visible("#end") and "Time ran out" in page.inner_text("#endd"), "clock: Today's endgame ends on time",
               f"{page.inner_text('#clk')} {app(page, 'G.timeUp')} end shown {page.is_visible('#end')} {page.inner_text('#endd')!r}")
    except Exception as e:
        record(False, "play: " + name + " stopped with an error", str(e).splitlines()[0][:200])
    errs = real_errors(page)
    record(not errs, "play: " + name + ": no errors in the page", "; ".join(errs[:3]))
    page.context.close()


# The admin page (a page of its own from v6.1; the date calendar from v3.21, Edit / Play /
# Solution from v3.22, the buttons from v4.7, the Black-to-move FEN from v4.23).
# Signed in as an admin, with Supabase stood in for.
def admin_page(browser, base):
    import datetime, json
    t = datetime.date.today()
    d = lambda n: (t + datetime.timedelta(days=n)).isoformat()
    row = {"id": "D1000001", "fen": "8/5k2/8/3K4/8/8/4P3/8 w - - 0 1", "title": "Today's one", "difficulty": "master",
           "daily_date": d(0), "start_eval": None, "source": None, "notes": "", "set_by_name": "Rob", "material": "",
           "endgame_category": "pawn", "based_on": None, "created_by": "u1", "created_at": "2026-12-01T10:00:00Z",
           "status": "confirmed", "num": None, "fen_key": None, "is_daily": True, "theme": None, "tip": None}
    pos = [row, dict(row, id="D1000002", title="Rook ending", daily_date=d(1), status="provisional", endgame_category="rook",
                     fen="8/5k2/8/3K4/8/8/R5r1/4P3 w - - 0 1".replace("4P3", "8")),
           dict(row, id="D1000003", title="Lucena", daily_date=d(4), status="provisional"),
           dict(row, id="T1000004", title="Opposition", daily_date=None, status="confirmed", is_daily=False,
                theme="King and pawn: opposition", fen="8/8/3k4/8/3K4/3P4/8/8 w - - 0 1", difficulty="beginner", training_course="kp-beginner")]
    for x in pos: x.setdefault("training_course", None)
    courses = [{"id": "kp-beginner", "name": "King and pawn beginner", "description": "The first king and pawn ideas."}]
    played = {"daily_date": d(1), "signed_in": {"all": {"players": 12, "games": 30, "wins": 18, "rows": 14, "first_won": 7, "avg_best": 61.5, "tip_opened": 3}, "day": None},
              "signed_out": {"all": {"games": 43, "devices": 12, "wins": 18, "phone": 30, "tablet": 5, "computer": 8, "website": 43, "ios_app": 0, "android_app": 0}, "day": None}}
    rating = {"position_id": "D1000002", "fen": pos[1]["fen"], "method": "v1", "overall_difficulty": 5, "white_moves": 12,
              "weighted": 4.6, "measures": {"length": {"rating": 5, "moves": 12}, "margin": {"eval": 5.08, "rating": 4},
              "narrow": {"rating": 1}, "material": {"rating": 7}, "forgiveness": {"rating": 2}},
              "checks": {"sound": {"level": "pass", "reason": "the line ends in mate"}, "point": {"level": "fail", "reason": "a reason that is quite long and has to wrap inside the box on a phone without making it wider"},
                         "single": {"level": "info", "reason": "never a single only move"}, "fussy": {"level": "warn", "reason": "many quiet moves in a row"}},
              "details": {}, "rated_at": "2026-12-06T17:00:00Z"}
    saved = []; calls = []; tcom = {"on": True}
    pcx = [{"id": "C1000001", "name": "Rook endings for juniors", "description": "", "status": "shared", "by": "Rob", "owner": "Rob_B", "positions": 8, "doing": 3}]
    def supabase(route):
        u = route.request.url
        if "/rest/v1/position_tip_comments" in u:   # v9.5
            if not tcom["on"]: route.fulfill(status=404, content_type="application/json", body='{"message":"no table"}'); return
            route.fulfill(status=200, content_type="application/json", body=json.dumps([{"comment": "Look at <b>board 2</b>"}] if "D1000002" in u else [])); return
        if "/rest/v1/rpc/admin_player_courses" in u:   # v8.0
            route.fulfill(status=200, content_type="application/json", body=json.dumps(pcx)); return
        if "/rest/v1/rpc/admin_hide_player_course" in u:
            a = json.loads(route.request.post_data or "{}"); calls.append(("hide", a.get("p_hide")))
            route.fulfill(status=200, content_type="application/json", body=json.dumps("hidden" if a.get("p_hide") else "shared")); return
        if "/rest/v1/rpc/admin_save_position" in u:
            saved.append(route.request.post_data or "{}")
            sent = json.loads(saved[-1])
            base_row = next((x for x in pos if x["id"] == sent.get("p_id")), pos[1])
            out = dict(base_row, fen=sent.get("p_fen") or base_row["fen"], daily_date=sent.get("p_daily_date"), tip=sent.get("p_tip"))
            if not sent.get("p_id"): out["id"] = "T1000099"
            route.fulfill(status=200, content_type="application/json", body=json.dumps(out)); return
        for f in ("admin_confirm_position", "admin_delete_position"):
            if "/rest/v1/rpc/" + f in u:
                calls.append(f)
                pid = json.loads(route.request.post_data or "{}").get("p_id")
                if f == "admin_confirm_position":
                    r = next(x for x in pos if x["id"] == pid); r["status"] = "confirmed"
                    route.fulfill(status=200, content_type="application/json", body=json.dumps(r)); return
                pos[:] = [x for x in pos if x["id"] != pid]
                route.fulfill(status=204, body=""); return
        if "/rest/v1/training_courses" in u:
            route.fulfill(status=200, content_type="application/json", body=json.dumps(courses)); return
        if "/rest/v1/rpc/admin_position_stats" in u:
            route.fulfill(status=200, content_type="application/json", body=json.dumps(played)); return
        if "/rest/v1/position_ratings" in u:
            route.fulfill(status=200, content_type="application/json",
                          body=json.dumps([rating] if ("D1000002" in u or "position_id=eq" not in u) else [])); return
        body = ('[{"account_type":"admin"}]' if "/rest/v1/profiles" in u and "account_type" in u
                else json.dumps(pos) if "/rest/v1/positions" in u and "or=" in u else "[]")
        route.fulfill(status=200, content_type="application/json", body=body)
    ctx = browser.new_context(viewport={"width": 390, "height": 844})
    page = ctx.new_page(); errors = []; loaded = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("request", lambda r: loaded.append(r.url))
    ctx.route("**/stockfish-*", lambda route: route.abort())
    ctx.route("**/tablebase.lichess.ovh/**", lambda route: route.abort())
    ctx.route("**/*.supabase.co/**", supabase)
    ctx.add_init_script("""localStorage.setItem("pe-auth", JSON.stringify({access_token: "t.e30.x", refresh_token: "r1",
        expires_at: Math.floor(Date.now() / 1000) + 3600, email: "t@example.com", id: "u1"}));
        localStorage.setItem("pe-howto", "1"); localStorage.setItem("pe-name-asked", "1");""")
    name = "admin"
    try:
        page.goto(base + "admin.html")
        page.wait_for_selector("#grid .ad-t[data-id]", timeout=15000)
        page.screenshot(path=str(OUT / "admin-list-phone.png"))
        # The list: a page of its own (no game in a frame), tiles in order, filters
        own = not any("/js/main.js" in u or "/js/app.js" in u for u in loaded) and page.locator("iframe").count() == 0
        ids = page.locator("#grid .ad-t[data-id]").evaluate_all("els => els.map(e => e.dataset.id)")
        bg = page.evaluate("getComputedStyle(document.body).backgroundColor")
        tag = page.is_visible("#list-v .adm-tag")
        plus = page.evaluate("() => { const p = document.querySelector('#ad-newbtn .ad-plus').getBoundingClientRect(), b = document.querySelector('#ad-newbtn .mb2').getBoundingClientRect(); return Math.abs((p.left + p.right) / 2 - (b.left + b.right) / 2) < 3; }")
        record(own and ids == ["D1000002", "D1000003", "D1000001"] and page.locator("#ad-newbtn").count() == 1 and bg == "rgb(242, 236, 225)" and tag and plus,
               name + ": a page of its own; Daily first, in order (coming days, then used); sand background and ADMIN tag (v6.2); New position's + in the middle", f"own {own}, {ids}, bg {bg}, tag {tag}, plus centred {plus}")
        # v8.0: Player courses, with Hide
        page.once("dialog", lambda d: d.accept())
        page.click("#crs-top"); page.click("#pcx-open"); page.wait_for_selector("#pcx-o [data-hide]", timeout=5000)
        lst = page.inner_text("#pcx-o")
        page.click("#pcx-o [data-hide]"); page.wait_for_timeout(300)
        after = page.inner_text("#pcx-o")
        page.click("#pcx-x"); page.click("#crs-x")
        record("Rook endings for juniors" in lst and "3 players" in lst and ("hide", True) in calls and "HIDDEN" in after.upper() and "Show" in after and page.is_hidden("#pcx-o"),
               name + ": Player courses (v8.0): the list, and Hide", f"{lst[:120]!r} / {after[:160]!r}")
        warn = page.locator('.ad-t[data-id="D1000002"] .ad-warn').inner_text()
        lvl = page.locator('.ad-t[data-id="D1000002"] .pill').inner_text().strip().lower()
        course_off = page.locator("#f-course").is_disabled()
        status_opts = page.locator("#f-status option").evaluate_all("els => els.map(e => e.value)")
        page.select_option("#f-status", "provisional"); page.wait_for_timeout(100)
        pv = page.locator("#grid .ad-t[data-id]").evaluate_all("els => els.map(e => e.dataset.id)")
        conf = page.inner_text("#f-conf")
        page.select_option("#f-status", "all"); page.select_option("#f-theme", "Rook endings"); page.wait_for_timeout(100)
        th = page.locator("#grid .ad-t[data-id]").evaluate_all("els => els.map(e => e.dataset.id)")
        page.click("#f-clear"); page.wait_for_timeout(100)
        page.click('#f-type button[data-v="training"]'); page.wait_for_timeout(100)
        tr = page.locator("#grid .ad-t[data-id]").evaluate_all("els => els.map(e => e.dataset.id)")
        tr_status = page.locator("#f-status option").evaluate_all("els => els.map(e => e.value)")
        page.select_option("#f-course", "none"); page.wait_for_timeout(100)
        no_course = page.locator("#grid .ad-t[data-id]").count()
        page.select_option("#f-course", "kp-beginner"); page.wait_for_timeout(100)
        in_course = page.locator("#grid .ad-t[data-id]").evaluate_all("els => els.map(e => e.dataset.id)")
        page.click("#f-clear"); page.click('#f-type button[data-v="daily"]'); page.wait_for_timeout(100)
        kept = page.evaluate("localStorage.getItem('pe-admin-f')")
        record(tr == ["T1000004"] and pv == ["D1000002", "D1000003"] and "2 to confirm" in conf and th == ["D1000002"]
               and "Check failed" in warn and lvl == "master" and '"daily"' in kept and course_off and "used" in status_opts and "used" not in tr_status
               and no_course == 0 and in_course == ["T1000004"],
               name + ": filters (Daily / Training, status by type, theme, course; v6.2), level from the rating, a failed check on the tile",
               f"{tr} {pv} {conf!r} {th} {warn!r} {lvl!r} course off {course_off} {status_opts} {tr_status} {no_course} {in_course}")
        # A position: the edit page
        page.click('.ad-t[data-id="D1000002"]'); page.wait_for_selector("#edit-v:not([hidden]) #bd", timeout=5000)
        page.wait_for_timeout(400)
        head = (page.inner_text("#edit-v .ad-eh") + " " + page.inner_text("#edit-v .ad-eh2"))
        rated = "of 7" in page.inner_text("#rating") and "Master" in page.inner_text("#rating")
        wide = page.evaluate("() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]")
        page.screenshot(path=str(OUT / "admin-edit-phone.png"), full_page=True)
        badges = page.evaluate("() => [...document.querySelectorAll('#rating .lv')].map(b => Math.round(b.getBoundingClientRect().width))")
        record(badges and max(badges) < 80 and len(badges) == 4, name + ": the check badges (PASS, FAIL, INFO, WARN) stay small (v6.2: INFO took the game's .info style)", str(badges))
        pl = page.inner_text("#played") if page.locator("#played").count() else ""
        order = page.evaluate("() => { const s = [...document.querySelectorAll('#edit-v section.card')].map(x => x.id || x.getAttribute('aria-labelledby')); return s.indexOf('played') === s.indexOf('h-notes') - 1; }")
        record("43 games" in pl and "12 devices" in pl and "30 phone" in pl and "60%" in pl and order,
               name + ": the Played box, just above Notes (v6.2)", f"{pl[:120]!r} order {order}")
        record("D1000002" in head and "position to confirm" in head.lower() and location_hash(page) == "#p=D1000002" and rated and wide[0] <= wide[1] + 1,
               name + ": tapping a tile opens the position, its rating, and fits the phone", f"{head[:60]!r} {location_hash(page)} rated {rated} {wide}")
        # The date calendar: days already taken are marked and can't be chosen; a free one can
        page.click("#d-btn"); page.wait_for_timeout(200)
        marked = page.locator("#cal .cal-d.taken").evaluate_all("els => els.map(e => e.dataset.d)")
        def day(x):
            for _ in range(2):
                if page.locator(f'#cal .cal-d[data-d="{x}"]').count(): break
                first = page.locator("#cal .cal-d[data-d]").first.get_attribute("data-d")   # v10.0: back a month too (d(3) after d(4) at a month's end)
                page.click('#cal [data-step="%s"]' % ("-1" if x < first else "1")); page.wait_for_timeout(100)
            return page.locator(f'#cal .cal-d[data-d="{x}"]')
        day(d(4)).click(); page.wait_for_timeout(100)
        said = page.inner_text("#cal-m")
        day(d(3)).click(); page.wait_for_timeout(100)
        chosen = page.inner_text("#d-btn")
        want = [x for x in (d(0), d(4)) if x[:7] == d(1)[:7]]
        record(marked == want and "Lucena" in said and page.locator("#cal").is_hidden() and str(int(d(3)[8:])) in chosen,
               name + ": the date calendar marks days already taken", f"marked {marked}, {said[:50]!r}, chosen {chosen!r}")
        # Edit pieces: paste a FEN, use the pieces, Save sends them with the date
        new_fen = "8/8/4k3/8/8/3K4/3PP3/8 w - - 0 1"
        page.click("#ed-pieces"); page.wait_for_timeout(100)
        page.fill("#ed-fen", new_fen); page.press("#ed-fen", "Enter"); page.wait_for_timeout(200)
        page.click("#ed-use"); page.wait_for_timeout(200)
        page.fill("#tip", "Push the **pawns** together.\n[board: 8/8/4k3/8/8/3K4/3PP3/8]\n[arrow: d2-d4 green] The d-pawn first\n[square: d5-e6] Where the king goes")
        page.wait_for_timeout(200)
        prev = page.evaluate("() => [document.querySelectorAll('#tip-p svg line').length, document.querySelectorAll('#tip-p .tf-k li').length, document.querySelector('#tip-p b').textContent, document.querySelector('#tip-c').textContent]")
        # v6.3: line numbers, a mistake's line in red, tapping squares on the preview board adds a code
        page.fill("#tip", page.input_value("#tip") + "\n[arrow: z9-b8]")
        page.wait_for_timeout(200)
        gut = page.evaluate("() => [document.querySelectorAll('#tip-g div').length, [...document.querySelectorAll('#tip-g div.bad')].map(d => d.textContent), document.querySelectorAll('#tip-m div.bad').length]")
        page.fill("#tip", page.input_value("#tip").rsplit("\n", 1)[0]); page.wait_for_timeout(200)
        page.click('#tip-p rect[data-sq="e2"]'); page.click('#tip-p rect[data-sq="e4"]')
        lit = page.evaluate("document.querySelectorAll('#tip-p .pick').length")
        page.click('.tbar [data-ins="dotted"]'); page.wait_for_timeout(200)
        page.click('#tip-p rect[data-sq="f6"]'); page.click('.tbar [data-ins="square"]'); page.wait_for_timeout(200)
        tv = page.input_value("#tip")
        coords = page.evaluate("document.querySelectorAll('#tip-p .tf-co').length")
        solid = page.evaluate("() => { const r = [...document.querySelectorAll('#tip-p svg rect:not([data-sq])')].filter(x => x.getAttribute('fill-opacity')); return r.length ? [r[0].getAttribute('stroke-dasharray'), +r[0].getAttribute('rx')] : null; }")
        two_saves = page.locator("#save-tip").count() == 1
        record(gut[0] == 5 and gut[1] == ["5"] and gut[2] == 1 and lit == 2 and "[arrow: e2-e4 green dotted]" in tv and "[square: f6 green]" in tv
               and tv.index("[arrow: e2-e4 green dotted]") < tv.index("[square: f6 green]") and coords == 16 and solid and solid[0] is None and solid[1] >= .2 and two_saves,
               name + ": tip box line numbers and a mistake in red; tap squares then Dotted or Area adds the code (green); coordinates; solid rounded areas; Save under the preview (v6.3)",
               f"gutter {gut}, lit {lit}, tip {tv[-80:]!r}, coords {coords}, area {solid}, second save {two_saves}")
        # v9.5: Tip comments, straight under Save: the words as plain text, "No comments" with none, and it says so if they can't load
        com = [page.inner_text("#tip-com"), page.evaluate("document.querySelector('#save-tip').parentElement.nextElementSibling.id")]
        com += page.evaluate("""async () => { const b = document.querySelector('#tip-com'); return [b.querySelectorAll('b').length, b.scrollWidth <= b.clientWidth]; }""")
        p2 = ctx.new_page(); p2.goto(base + "admin.html#p=D1000003"); p2.wait_for_selector("#tip-com"); p2.wait_for_timeout(600); com.append(p2.inner_text("#tip-com"))
        tcom["on"] = False; p2.reload(); p2.wait_for_selector("#tip-com"); p2.wait_for_timeout(600); com.append(p2.inner_text("#tip-com")); tcom["on"] = True; p2.close()
        record(com == ["Tip comments: Look at <b>board 2</b>", "tip-com", 1, True, "Tip comments: No comments", "Tip comments: Couldn’t load the comments."],
               name + ": Tip comments under the tip's Save; No comments with none (v9.5)", str(com))
        page.click("#save-tip"); page.wait_for_timeout(600)
        body = json.loads(saved[-1]) if saved else {}
        record(body.get("p_id") == "D1000002" and body.get("p_fen") == new_fen and body.get("p_daily_date") == d(3) and "[arrow: d2-d4 green]" in (body.get("p_tip") or "") and "[arrow: e2-e4 green dotted]" in (body.get("p_tip") or "")
               and prev[:3] == [1, 2, "pawns"] and "1 board, 1 arrow, 1 area" in prev[3] and "Saved" in page.inner_text("#msg"),
               name + ": Edit pieces and the richer tip (live preview) are sent with Save", f"preview {prev}, sent {str(body)[:140]}")
        # v6.21: Solution and Play on the page's own board (the game over the page v3.10–v6.20)
        page.click("#t-sol"); page.wait_for_timeout(5000)
        sol = page.evaluate("""() => [document.querySelectorAll('#bd .lastm').length, (document.querySelector('#tmsg') || {}).textContent || '', document.querySelector('#t-sol').textContent.trim(),
            document.querySelector('#t-play').disabled, document.querySelector('#ed-pieces').disabled, document.querySelector('#t-del').disabled, !document.querySelector('#game-o iframe')]""")
        page.click("#bd [data-tsq='a1']"); page.wait_for_timeout(300)   # a tap on the board stops it
        back = page.input_value("#ed-fenro") == new_fen and not page.is_visible("#tmsg") and page.locator("#bd .lastm").count() == 0 and page.inner_text("#t-sol").strip() == "Solution"
        record(sol[0] >= 2 and sol[1].startswith("Solution") and sol[2] == "Stop" and all(sol[3:]) and back,
               name + ": v6.21: Solution plays the line on the page's own board (Stop; editing greyed out); a tap goes back to the start", f"{sol}, back {back}")
        page.click("#t-play"); page.wait_for_timeout(300)
        mv = page.evaluate("(f) => { const c = new Chess(f); const m = c.moves({verbose: true})[0]; return [m.from, m.to]; }", new_fen)
        page.click(f"#bd [data-tsq='{mv[0]}']"); page.click(f"#bd [data-tsq='{mv[1]}']"); page.wait_for_timeout(3500)
        played = page.evaluate("() => [document.querySelector('#t-play').textContent.trim(), (document.querySelector('#tmsg') || {}).textContent || '', document.querySelectorAll('#bd .lastm').length, document.querySelector('#t-sol').disabled]")
        page.click("#t-play"); page.wait_for_timeout(300)   # Reset: the start again
        reset = page.locator("#bd .lastm").count() == 0 and page.is_visible("#tmsg")
        page.click("#t-play"); page.wait_for_timeout(300)   # Reset at the start ends Play
        ended = not page.is_visible("#tmsg") and page.inner_text("#t-play").strip() == "Play" and page.input_value("#ed-fenro") == new_fen
        record(played[0] == "Reset" and (played[1] == "Your move." or "mates" in played[1] or "Draw" in played[1]) and played[2] >= 2 and played[3],
               name + ": v6.21: Play on the page's own board: your move, then Black replies (Reset)", str(played))
        record(reset and ended, name + ": v6.21: Reset puts the start back; Reset at the start ends Play, the position unchanged", f"reset {reset}, ended {ended}")
        # Confirm, then Delete asks first and deletes
        page.click("#t-conf"); page.wait_for_timeout(800)
        moved = location_hash(page) == "#p=D1000003" and "D1000003" in page.inner_text("#edit-v .ad-eh") and "Confirmed D1000002" in page.inner_text("#msg")
        record(moved, name + ": v7.2: Confirm opens the next Provisional position (D1000002 → D1000003)", f"hash {location_hash(page)}")
        page.evaluate("history.replaceState(null, '', '#p=D1000002'); dispatchEvent(new HashChangeEvent('hashchange'))"); page.wait_for_timeout(600)
        filled = page.locator("#t-conf").evaluate("b => b.classList.contains('on')")
        record("admin_confirm_position" in calls and filled and "confirmed" in (page.inner_text("#edit-v .ad-eh") + " " + page.inner_text("#edit-v .ad-eh2")).lower(),
               name + ": Confirm fills the circle", f"filled {filled}")
        page.click("#t-del"); page.wait_for_timeout(200)
        asked = page.is_visible("#ask") and "admin_delete_position" not in calls
        page.click("#ask-yes"); page.wait_for_timeout(800)
        gone = location_hash(page) == "#p=D1000003" and "Deleted D1000002" in page.inner_text("#msg")   # v10.11: on to the next one
        page.click("#ed-back"); page.wait_for_timeout(400); gone = gone and page.locator('.ad-t[data-id="D1000002"]').count() == 0 and page.is_visible("#list-v")
        record(asked and "admin_delete_position" in calls and gone,
               name + ": Delete asks first, deletes and goes on to the next one", f"asked {asked}, gone {gone}")
        # New position: a training one, set up on the board; a Black-to-move FEN with Black winning is turned round (v4.23)
        page.click("#f-type button[data-v=\"training\"]"); page.click("#ad-newbtn"); page.wait_for_selector("#ed-fen", timeout=5000)
        page.fill("#ed-fen", "4k3/8/8/8/8/8/3q4/K7 b - - 0 1"); page.press("#ed-fen", "Enter")
        page.wait_for_function("() => document.querySelector('#ed-msg').textContent.includes('Black was winning')", timeout=20000)
        flipped = page.input_value("#ed-fen")
        page.fill("input[name=title]", "Queen mate")
        page.click('.tbar [data-ins="board"]'); page.wait_for_timeout(100)
        board_current = "[board: current]" in page.input_value("#tip") and page.evaluate("document.querySelectorAll('#tip-p svg rect').length") >= 64
        cs = page.locator('select[name="training_course"] option').evaluate_all("els => els.map(e => e.value)")
        page.select_option('select[name="training_course"]', "kp-beginner")
        page.click("#save"); page.wait_for_timeout(600)
        body = json.loads(saved[-1]) if saved else {}
        record(board_current and cs == ["", "kp-beginner"] and body.get("p_course") == "kp-beginner",
               name + ": the Board button adds [board: current], drawn in the preview; a training position's Course is saved (v6.2)", f"board {board_current}, courses {cs}, sent course {body.get('p_course')!r}")
        record(flipped == "k7/3Q4/8/8/8/8/8/4K3 w - - 0 1" and body.get("p_kind") == "training" and body.get("p_fen") == flipped
               and location_hash(page) == "#p=T1000099",
               name + ": a new training position; a Black-to-move FEN with Black winning is flipped to White (v4.23)", f"flipped {flipped!r}, sent {str(body)[:120]}")
    except Exception as e:
        record(False, name + " stopped with an error", str(e).splitlines()[0][:200])
    errs = [e for e in errors if not any(x in e for x in IGNORED_ERRORS)]
    record(not errs, name + ": no errors in the page", "; ".join(errs[:3]))
    ctx.close()


def location_hash(page):
    return page.evaluate("location.hash")


# Delete account (from v3.24): Settings → Delete account asks first, then calls
# delete_my_account and signs out; playendgames.com/#delete-account opens the same box.
# Signed in, with Supabase stood in for.
def delete_account(browser, url):
    page = open_page(browser, url, 390, 844)
    calls = []
    def supabase(route):
        u = route.request.url
        if "/rest/v1/rpc/delete_my_account" in u:
            calls.append("delete")
            route.fulfill(status=204, body=""); return
        route.fulfill(status=200, content_type="application/json", body="[]")
    page.route("**/*.supabase.co/**", supabase)
    name = "account: delete"
    try:
        page.evaluate("""() => { localStorage.setItem("pe-auth", JSON.stringify({access_token: "t.e30.x", refresh_token: "r1",
            expires_at: Math.floor(Date.now() / 1000) + 3600, email: "t@example.com", id: "u1"}));
            localStorage.setItem("pe-howto", "1"); localStorage.setItem("pe-name-asked", "1"); }""")
        page.goto(url + "#delete-account")
        page.wait_for_function("typeof PE !== 'undefined'", timeout=10000); page.wait_for_timeout(800)
        linked = page.is_visible("#profile") and page.is_visible("#acct-del-box")
        if page.is_visible("#howto"):   # How to play, from the first visit, sits on top
            page.click("#howto-close"); page.wait_for_timeout(200)
        page.click("#acct-del-no"); page.wait_for_timeout(100)
        cancelled = not page.is_visible("#acct-del-box") and not calls
        page.click("#acct-del"); page.wait_for_timeout(100)
        page.screenshot(path=str(OUT / "delete-account-phone.png"))
        page.click("#acct-del-yes"); page.wait_for_timeout(800)
        gone = page.evaluate("() => !localStorage.getItem('pe-auth')")
        msg = page.inner_text("#acct-msg")
        ok = linked and cancelled and calls == ["delete"] and gone and page.is_visible("#acct-out") and "deleted" in msg
        record(ok, name + ": asks first, deletes, signs out", f"link opens box {linked}, cancel {cancelled}, calls {calls}, signed out {gone}, message {msg!r}")
    except Exception as e:
        record(False, name + " stopped with an error", str(e).splitlines()[0][:200])
    errs = real_errors(page)
    record(not errs, name + ": no errors in the page", "; ".join(errs[:3]))
    page.close()


# Your profile (from v4.24): Settings, signed in, shows first name, public name and avatar from
# the profile; changing them sends one PATCH with only what changed; a public name that's taken
# says so. Signed in, with Supabase stood in for.
def profile_form(browser, url):
    import json
    page = open_page(browser, url, 390, 844)
    sent, taken = [], {"on": False}
    def supabase(route):
        u, m = route.request.url, route.request.method
        if "/rest/v1/profiles" in u and m == "PATCH":
            if taken["on"]:
                route.fulfill(status=409, content_type="application/json",
                              body='{"code":"23505","message":"duplicate key value violates unique constraint"}'); return
            sent.append(json.loads(route.request.post_data or "{}"))
            route.fulfill(status=204, body=""); return
        if "/rest/v1/profiles" in u and "player_name" in u:
            route.fulfill(status=200, content_type="application/json",
                          body='[{"first_name":"Rob","account_type":"free","player_name":"Rob_F","avatar":"knight-blue"}]'); return
        route.fulfill(status=200, content_type="application/json", body="[]")
    page.route("**/*.supabase.co/**", supabase)
    name = "account: profile"
    try:
        page.evaluate("""() => { localStorage.setItem("pe-auth", JSON.stringify({access_token: "t.e30.x", refresh_token: "r1",
            expires_at: Math.floor(Date.now() / 1000) + 3600, email: "t@example.com", id: "u1"}));
            localStorage.setItem("pe-howto", "1"); localStorage.setItem("pe-name", "Rob"); }""")
        page.reload(); page.wait_for_function("typeof PE !== 'undefined'", timeout=10000); page.wait_for_timeout(300)
        page.click("#acct"); page.wait_for_timeout(800)
        hi_av = page.locator("#acct-card .av").count() == 1 and page.inner_text("#acct-card-n") == "Rob_F (Rob)" and page.inner_text("#acct-card-s") == "Free account · Edit profile"
        page.click("#acct-card"); page.wait_for_timeout(300)
        filled = (page.input_value("#prof-first"), page.input_value("#prof-public"),
                  page.locator('#av-pieces button[aria-checked="true"]').get_attribute("data-piece"),
                  page.locator('#av-cols button[aria-checked="true"]').get_attribute("data-colour"))
        page.locator("#acct-prof").scroll_into_view_if_needed()
        page.screenshot(path=str(OUT / "profile-phone.png"))
        page.click('#av-pieces button[data-piece="rook"]'); page.click("#av-sel"); page.click('#av-cols button[data-colour="green"]')
        page.fill("#prof-public", "bad name")
        page.click("#prof-save"); page.wait_for_timeout(300)
        bad = "3–20" in page.inner_text("#prof-msg") and not sent
        page.fill("#prof-public", "Rob_Farsley")
        page.click("#prof-save"); page.wait_for_timeout(600)
        saved = page.inner_text("#prof-msg")
        stored = page.evaluate("() => [localStorage.getItem('pe-pname'), localStorage.getItem('pe-avatar')]")
        button_av = page.evaluate("() => document.querySelector('#acct').dataset.shows")   # v4.25: the account button shows it
        taken["on"] = True
        page.fill("#prof-public", "Someone_Else"); page.click("#prof-save"); page.wait_for_timeout(600)
        clash = "taken" in page.inner_text("#prof-msg")
        ok = (filled == ("Rob", "Rob_F", "knight", "blue") and hi_av and bad
              and sent == [{"player_name": "Rob_Farsley", "avatar": "rook-green"}] and "saved" in saved
              and stored == ["Rob_Farsley", "rook-green"] and clash and button_av == "av:rook-green")
        record(ok, name + ": shows, checks and saves first name, public name and avatar (v4.24)",
               f"filled {filled}, greeting avatar {hi_av}, bad name caught {bad}, sent {sent}, message {saved!r}, stored {stored}, taken {clash}, account button {button_av!r}")
    except Exception as e:
        record(False, name + " stopped with an error", str(e).splitlines()[0][:200])
    errs = [e for e in real_errors(page) if "409" not in e]
    record(not errs, name + ": no errors in the page", "; ".join(errs[:3]))
    page.close()



# My games (from v4.30): reports.html lists the signed-in player's saved games, counts them, and
# opens one to step through and play again. Signed out it asks to sign in. Supabase stood in for.
REPORT_WIN = """[Event "playendgames+ daily"]
[Result "1-0"]
[Termination "Checkmate"]
[FEN "8/4r1k1/8/1K6/3P4/8/8/R7 w - - 0 1"]
[Difficulty "Master"]
[PlusRating "99"]

1. Kc5 {[%eval #29] [%rate best]} 1... Rc7+ {[%eval #29]} 2. Kd6 {[%eval #28]} 2... Rf7 3. d5 3... Rf6+ 4. Kc5 4... Rf5 5. Kc6 5... Rf2 6. Rc1 6... Kf7 7. d6 7... Ke8 8. Kc7 8... Rd2 9. Re1+ 9... Kf7 10. d7 10... Rc2+ 11. Kd8 11... Rc3 12. Rf1+ 12... Kg7 13. Rf5 13... Kg6 14. Rf4 14... Rc1 15. Ke7 15... Re1+ 16. Kd6 16... Ra1 17. d8=Q {[%eval #14]} 17... Rd1+ 18. Kc7 18... Rxd8 19. Kxd8 19... Kg5 20. Rf1 20... Kg4 21. Ke7 21... Kg5 22. Ke6 22... Kg4 23. Ke5 23... Kg3 24. Ke4 24... Kg2 25. Rf8 25... Kh1 26. Rg8 26... Kh2 27. Kf3 27... Kh1 28. Kf2 28... Kh2 29. Rh8# 1-0"""
def training(browser, url):
    """v5.5: the Recommended tile shows the training position the database says is due; playing it
    from the tile is at master strength (whatever Settings says) and saved as played from the tile;
    the Tip button shows before the first move and goes after it."""
    name = "training"
    import datetime as _dt, json
    today = _dt.date.today().isoformat()
    sent = []
    page = open_page(browser, url, 390, 844)
    def supabase(route):
        u = route.request.url
        if "/rest/v1/rpc/my_recommended" in u:
            route.fulfill(status=200, content_type="application/json", body=json.dumps([{
                "id": "T7777777", "fen": "7k/5Q2/6K1/8/8/8/8/8 w - - 0 1", "title": "Training: Queen test", "theme": "Basic mates",
                "tip": "Mate on the back rank", "difficulty": "beginner", "due_on": today, "is_new": False,
                "tries": 2, "wins": 1, "wins_in_row": 1, "best": 71}])); return
        if "/rest/v1/rpc/position_tip" in u:
            route.fulfill(status=200, content_type="application/json", body='"Mate on the back rank"'); return
        if "/rest/v1/favourites" in u and route.request.method == "GET":   # v5.7: the same pieces as a daily favourite
            route.fulfill(status=200, content_type="application/json", body=json.dumps([{"position_id": "D7777777", "created_at": today + "T09:00:00Z",
                "positions": {"id": "D7777777", "fen": "7k/5Q2/6K1/8/8/8/8/8 w - - 0 1", "title": "Daily endgame", "created_by": None, "difficulty": "beginner", "created_at": today + "T09:00:00Z"}}])); return
        if "/rest/v1/rpc/record_try" in u:
            sent.append(json.loads(route.request.post_data or "{}"))
            route.fulfill(status=200, content_type="application/json", body="{}"); return
        route.fulfill(status=200, content_type="application/json", body="[]")
    page.route("**/*.supabase.co/**", supabase)
    try:
        page.evaluate("""() => { localStorage.setItem("pe-auth", JSON.stringify({access_token: "t.e30.x", refresh_token: "r1",
            expires_at: Math.floor(Date.now() / 1000) + 3600, email: "t@example.com", id: "u1"}));
            localStorage.setItem("pe-howto", "1"); }""")
        page.reload(); page.wait_for_function("typeof PE !== 'undefined'", timeout=10000); page.wait_for_timeout(500)
        page.click("#st-alt"); page.wait_for_timeout(800)
        tile = (page.get_attribute("#pick-grid .pk.rec", "data-title"), page.locator("#pick-grid .pk.rec .tm, #pick-grid .pk.rec .nm").count())   # v7.3: no title under the board
        page.click("#pick-grid .pk.rec"); page.wait_for_timeout(1200)   # v5.9: straight to the game, no card
        straight = not page.is_visible("#pd") and not page.is_visible("#pick") and app(page, "G.chess.fen()") == "7k/5Q2/6K1/8/8/8/8/8 w - - 0 1" and page.get_attribute("#gt .gi", "data-kind") == "training"   # v5.13: the target before the title
        tipbar = not page.is_disabled("#tip-b") and page.inner_text("#tip-b").strip() == "Tip"   # v6.20: in the row under the board
        tipbar = tipbar and page.evaluate("document.querySelector('#tip-b').getBoundingClientRect().height") >= 44   # v5.10: start-screen size
        # v5.11: as wide as the start screen's buttons (230px), in the middle under the board
        tipw = page.evaluate("""(() => { const b = document.querySelector('#tip-b').getBoundingClientRect(), d = document.querySelector('#board').getBoundingClientRect();
            return [Math.round(b.width), Math.round(Math.abs((b.left + b.right) / 2 - (d.left + d.right) / 2))]; })()""")
        tipbar = tipbar and tipw[0] >= 100   # v6.20: a third of the row under the board (230px wide and centred v5.11–v6.19)
        page.click("#tip-b"); page.wait_for_timeout(200)
        # v5.10: the tip opens in a card near the bottom of the screen, no taller than 70% of it;
        # tapping anywhere closes it and Show tip stays until the first move
        tip = page.inner_text("#tip-t") if page.is_visible("#tipcard") else "(no tip card)"
        card = page.evaluate("(() => { const r = document.querySelector('#tipcard .tc-in').getBoundingClientRect(); return [Math.round(r.bottom), Math.round(r.height)]; })()")
        card_ok = card[0] > 844 * .8 and card[1] <= 844 - 56 + 1 and page.is_visible("#tip-x")   # v9.0: up to 56px less than the screen
        page.screenshot(path=str(OUT / "training-tip-phone.png"))
        page.mouse.click(195, 12); page.wait_for_timeout(450)
        card_ok = card_ok and not page.is_visible("#tipcard") and page.is_visible("#tip-b")
        # a long tip scrolls inside the card, which stays within 70% of the screen
        page.evaluate("() => { document.querySelector('#tip-t').textContent = 'A long tip. '.repeat(150); }")
        page.click("#tip-b"); page.wait_for_timeout(200)
        long_h = page.evaluate("(() => { const t = document.querySelector('#tip-t'); return [Math.round(document.querySelector('#tipcard .tc-in').getBoundingClientRect().height), t.scrollHeight > t.clientHeight]; })()")
        more = page.evaluate("() => [!document.querySelector('#tip-more').hidden, document.querySelector('#tip-t').classList.contains('more')]")
        page.evaluate("() => { const t = document.querySelector('#tip-t'); t.scrollTop = t.scrollHeight; t.dispatchEvent(new Event('scroll')); }"); page.wait_for_timeout(100)
        end = page.evaluate("() => [document.querySelector('#tip-more').hidden, document.querySelector('#tip-t').classList.contains('more')]")
        card_ok = card_ok and long_h[0] <= 844 - 56 + 1 and long_h[1] and more == [True, True] and end == [True, False]   # v6.4: More below, gone at the end
        page.mouse.click(195, 12); page.wait_for_timeout(200)
        page.click('[data-sq="f7"]'); page.wait_for_timeout(200)
        page.click('[data-sq="f8"]'); page.wait_for_timeout(2500)   # Qf8 mate
        after = not page.is_disabled("#tip-b")
        for _ in range(60):
            if sent: break
            page.wait_for_timeout(500)
        got = [(x.get("p_position_id"), x.get("p_strength"), x.get("p_result"), x.get("p_from_rec")) for x in sent]
        record(tile == ("Training: Queen test", 0) and straight and tipbar and tip == "Mate on the back rank" and card_ok and not after
               and got == [("T7777777", "2200", "win", True)] and not real_errors(page),
               name + ": the tile shows the position due and goes straight to the game (v5.9); a large Show tip before the first move opens the tip card (up to 70% high, scrolls, tap anywhere to close; v5.10); saved at master strength, from the tile, as the training position even when a favourite has the same pieces (v5.5, v5.7)",
               f"tile {tile}, straight {straight}, tip shown {tipbar} {tipw} {tip!r}, card {card_ok} {card} {long_h}, tip after a move {after}, sent {got}, errors {real_errors(page)[:2]}")
        record(bool(sent) and sent[0].get("p_tip_opened") is True, name + ": opening the tip is sent with the try (p_tip_opened, v6.2)", str(sent[0].get("p_tip_opened") if sent else None))
    except Exception as e:
        record(False, name + ": the tile, tip and saving (v5.5)", str(e))
    page.close()



def daily_tip_and_count(browser, url):
    """v6.2: a daily position's tip only from the second try; opening it is remembered for the day
    (5 off the +score); [board: current] draws the position; signed-out games are counted
    anonymously (record_anon_play: position, day, try, result, device, platform)."""
    name = "daily tip and signed-out count"
    import json
    plays = []
    fen = "7k/5Q2/6K1/8/8/8/8/8 w - - 0 1"
    def supabase(route):
        u = route.request.url
        if "/rest/v1/rpc/shared_position" in u:
            route.fulfill(status=200, content_type="application/json", body=json.dumps([{"id": "D7777777", "fen": fen, "title": "Fri 4 Dec 2026"}])); return
        if "/rest/v1/rpc/position_tip" in u:
            route.fulfill(status=200, content_type="application/json", body=json.dumps("Mate on the **back rank**.\n[board: current]\n[arrow: f7-f8 green] The queen goes here")); return
        if "/rest/v1/rpc/record_anon_play" in u:
            plays.append(json.loads(route.request.post_data or "{}"))
            route.fulfill(status=204, body=""); return
        route.fulfill(status=200, content_type="application/json", body="[]")
    page = open_page(browser, url + "?p=D7777777", 390, 844)
    page.route("**/*.supabase.co/**", supabase)
    try:
        page.evaluate("localStorage.setItem('pe-howto', '1')")
        page.goto(url + "?p=D7777777"); page.wait_for_function("typeof PE !== 'undefined'", timeout=10000); page.wait_for_timeout(1500)
        first_hidden = not page.is_disabled("#tip-b") and page.is_visible("#tip-b") and app(page, "G.chess.fen()") == fen   # v7.2: usable on the first try (v6.2–v7.1: greyed out)
        import datetime as _d
        yr = _d.date.today().year
        shown_title = page.inner_text("#gt .hs").split(" · ")[0]   # v6.20: on the line under the heading
        record(shown_title == "Fri 4 Dec" if yr == 2026 else shown_title == "Fri 4 Dec 2026", name + ": a daily title from this year is shown without its year (v6.4)", shown_title)
        page.click('[data-sq="f7"]'); page.wait_for_timeout(200); page.click('[data-sq="f8"]'); page.wait_for_timeout(2500)
        for _ in range(20):
            if plays: break
            page.wait_for_timeout(300)
        page.goto(url + "?p=D7777777"); page.wait_for_function("typeof PE !== 'undefined'", timeout=10000); page.wait_for_timeout(1500)
        second_shown = not page.is_disabled("#tip-b")
        page.click("#tip-b"); page.wait_for_timeout(300)
        drawn = page.evaluate("() => [document.querySelectorAll('#tip-t svg rect').length >= 64, document.querySelectorAll('#tip-t svg line').length, document.querySelector('#tip-t b') ? document.querySelector('#tip-t b').textContent : '']")
        page.screenshot(path=str(OUT / "daily-tip-board-phone.png"))
        page.mouse.click(195, 12); page.wait_for_timeout(200)
        remembered = "D7777777" in (page.evaluate("localStorage.getItem('pe-tip-open')") or "")
        page.click('[data-sq="f7"]'); page.wait_for_timeout(200); page.click('[data-sq="f8"]'); page.wait_for_timeout(2500)
        for _ in range(20):
            if len(plays) >= 2: break
            page.wait_for_timeout(300)
        got = [(x.get("p_position_id"), x.get("p_try"), x.get("p_result"), x.get("p_device"), x.get("p_platform")) for x in plays]
        record(first_hidden and second_shown and drawn == [True, 1, "back rank"] and remembered
               and got == [("D7777777", 1, "win", "computer", "website"), ("D7777777", 2, "win", "computer", "website")]
               and not real_errors(page),
               name + ": v7.2: a daily position's tip usable from the first try (and the second); [board: current] drawn; opening it remembered for the day; signed-out games counted anonymously (v6.2)",
               f"first hidden {first_hidden}, second shown {second_shown}, drawn {drawn}, remembered {remembered}, counted {got}, errors {real_errors(page)[:2]}")
        # The 5 off: the game knows the tip was opened at this position today (js/screen.js plusRating uses it)
        opened = page.evaluate("() => import('./js/train-core.js').then(m => [m.tipOpenedToday('D7777777'), m.tipOpenedToday('D1111111')])")
        record(opened == [True, False], name + ": the tip counts as opened for the rest of the day at that position only (5 off the +score)", str(opened))
    except Exception as e:
        record(False, name + " stopped with an error", str(e).splitlines()[0][:200])
    page.close()

def reports_page(browser, url):
    import json, datetime
    base = url.rsplit("/", 1)[0] + "/"
    page_url = base + "reports.html"   # v6.9: sends you to ./#my-games, My games on the main page
    name = "my games"
    day = datetime.datetime.utcnow().strftime("%Y-%m-%d")
    games = [
        {"try": 1, "played_at": day + "T00:01:00Z", "result": "1/2-1/2", "termination": "Insufficient material",
         "pgn": '[Result "1/2-1/2"]\n[FEN "8/4r1k1/8/1K6/3P4/8/8/R7 w - - 0 1"]\n[Difficulty "Master"]\n[PlusRating "23"]\n\n1. Kc5 Rc7+ 1/2-1/2'},
        {"try": 2, "played_at": day + "T00:02:00Z", "result": "1-0", "termination": "Checkmate", "pgn": REPORT_WIN},
        {"try": 3, "played_at": day + "T00:03:00Z", "result": "0-1", "termination": "Resigned",
         "pgn": '[Result "0-1"]\n[FEN "8/4r1k1/8/1K6/3P4/8/8/R7 w - - 0 1"]\n[Difficulty "Master"]\n\n1. Kc5 (1. Kb6 {Taken back}) 1... Rc7+ 0-1'}]
    rows = json.dumps([{"day": day, "position_id": "D5412935", "strength": "2200", "games": games,
                        "positions": {"title": "Fri 11 Dec 2026", "difficulty": "master", "fen": "8/4r1k1/8/1K6/3P4/8/8/R7 w - - 0 1"}}])
    page = browser.new_page(viewport={"width": 390, "height": 844})
    page.errors = []
    page.on("pageerror", lambda e: page.errors.append(str(e) + " @ " + (e.stack or "")[:300]))
    page.on("console", lambda m: page.errors.append(m.text) if m.type == "error" else None)
    # v6.9: My games is on the main page, so the rest of the app asks the database too: today's
    # position is left out (the built-in one), anything else but the games answers empty
    def sb(r):
        u = r.request.url
        if "/rest/v1/positions" in u: r.abort()
        elif "/rest/v1/results" in u and "games" in u: r.fulfill(status=200, content_type="application/json", body=rows)
        elif "/rest/v1/favourites" in u and r.request.method == "GET": r.fulfill(status=200, content_type="application/json", body='[{"position_id": "D5412935", "created_at": "2026-12-01T00:00:00Z", "removed_at": null, "positions": {"id": "D5412935", "fen": "4k3/8/8/8/8/8/4P3/4K3 w - - 0 1", "title": "Favourite"}}]')
        else: r.fulfill(status=200, content_type="application/json", body="[]")
    page.route("**/*.supabase.co/**", sb)
    page.route("**/stockfish-*", lambda r: r.abort())
    # Count the card turns: the page (body) turning is the main page's flip (js/state.js)
    page.add_init_script("""try { localStorage.setItem('pe-howto', '1'); } catch (e) {}
        const _an = Element.prototype.animate; window.__turns = [];
        Element.prototype.animate = function(k, o) { window.__turns.push(this.tagName + (this.id ? '#' + this.id : '') + (this.className && typeof this.className === 'string' ? '.' + this.className.split(' ')[0] : '')); return _an.call(this, k, o); };""")
    turns = lambda: page.evaluate("window.__turns.splice(0)")
    try:
        page.goto(page_url); page.wait_for_timeout(1500)
        redirected = page.url == base + "#my-games" and page.is_visible("#reports")
        out = page.is_visible("#rp-out") and not page.is_visible("#rp-in")
        record(redirected and out, name + ": reports.html opens My games on the main page; signed out it asks to sign in (v6.9)", f"at {page.url}, shown {redirected}, signed out {out}")
        page.evaluate("""() => localStorage.setItem("pe-auth", JSON.stringify({access_token: "t.e30.x", refresh_token: "r1",
            expires_at: Math.floor(Date.now() / 1000) + 3600, email: "t@example.com", id: "u1"}))""")
        # v6.9: from the start screen's button, My games turns in on the same page (no new page)
        page.goto(base); page.wait_for_function("typeof PE !== 'undefined'", timeout=10000); page.wait_for_timeout(800)
        page.evaluate("window.__same = 1"); turns()
        page.click("#st-rep"); page.wait_for_timeout(1200)
        same = page.evaluate("window.__same === 1")
        t_in = turns()
        record(same and page.url == base + "#my-games" and page.is_visible("#reports") and "BODY" in t_in,
               name + ": the start screen's My games button turns to My games on the same page (v6.9)", f"same page {same}, at {page.url}, turns {t_in}")
        page.click("#er-tab .crs-op"); page.wait_for_timeout(200)
        pluses = page.eval_on_selector_all("#er-tab .gl .pr", "els => els.map(e => e.textContent)")
        hows = page.eval_on_selector_all("#er-tab .gl .nm", "els => els.map(e => e.textContent)")
        page.screenshot(path=str(OUT / "my-games-phone.png"), full_page=True)
        record(out and pluses == ["+0", "+99", "+23"] and "Resigned" in hows[0], name + ": Endgames: a row opens its games, newest first, with +score (resignation +0)", f"signed out {out}, +score {pluses}, {hows}")
        no_logo = page.locator("#reports .logo").count() == 0   # v5.10: no logo on the report pages
        page.locator("#er-tab .gl").nth(1).click(); page.wait_for_timeout(1000)   # the card turns on a phone (v5.3)
        # v6.19: title alone on the first row; level, how it ended and the +score at the right end on the second; no time
        row2 = page.evaluate("""(() => { const r = document.querySelector('#g-hist .row'); if (!r) return 'none'; const m = r.querySelector('.meta'), nm = r.querySelector('.nm');
          const mid = s => { const b = r.querySelector(s).getBoundingClientRect(); return (b.top + b.bottom) / 2; }, near = (a, b) => Math.abs(mid(a) - mid(b)) < 1;
          const right = near('.pr', '.crs-pl') && near('.pr', '.ic') && near('.lvl', '.how') && r.querySelector('.pr').getBoundingClientRect().left >= nm.getBoundingClientRect().right; const noTime = !/\d\d:\d\d/.test(m.textContent);
          return right && noTime && getComputedStyle(nm).whiteSpace === 'nowrap' ? 'ok' : 'right ' + right + ', no time ' + noTime })()""")
        record(row2 == "ok", name + ": v8.7: the games under a review: +score level with the + and the result icon, the pill level with how it ended; no time, title on one row, before the score", row2)
        start = page.inner_text("#g-cnt"); pieces = page.locator("#g-board img").count()
        # v5.3: under the game, every game at the position (newest first, this one marked); the heart
        info = page.locator("#g-hist .row .crs-pl").count()
        hist = page.eval_on_selector_all("#g-hist .row", "els => els.map(e => e.querySelector('.pr').textContent + (e.getAttribute('aria-current') === 'true' ? '*' : ''))")
        heart = page.is_visible("#g-fav") and page.get_attribute("#g-fav", "aria-pressed") == "true"
        record(info == 3 and no_logo and hist == ["+0", "+99*", "+23"] and heart,
               name + ": a blue + on each game and no logo (v5.10); a game lists your games at the position and shows the heart (v5.3)", f"+ {info}, no logo {no_logo}, history {hist}, heart {heart}")
        # v8.2: Copy PGN beside the game's info, its right edge lined up with the back button's
        pg = page.evaluate("""(() => { const p = document.querySelector('#g-pgn').getBoundingClientRect(), b = document.querySelector('#g-back').getBoundingClientRect();
            return [Math.abs(p.right - b.right) < 2, p.top >= b.bottom]; })()""")
        page.click("#g-pgn"); page.wait_for_timeout(300)
        pgt = page.inner_text("#g-pgn-t"); box = page.is_visible("#g-pgnbox")
        boxv = page.evaluate("document.querySelector('#g-pgnbox').value") if box else ""
        record(pg == [True, True] and (pgt.startswith("Copied") or (box and boxv.startswith("[Event"))),
               "v8.2: Copy PGN sits under the back button; a tap copies the PGN (\"Copied\") or shows it in a box to copy", f"{pg} {pgt!r} box {box}")
        page.click("#s-end"); page.wait_for_timeout(200)
        end = page.inner_text("#g-cnt")
        page.click('#g-moves button[data-ply="33"]'); page.wait_for_timeout(200)
        at17 = (page.inner_text("#g-cnt"), page.inner_text("#g-ev"))
        page.screenshot(path=str(OUT / "my-games-game-phone.png"))
        # v5.11: the game's title top-left, level with the corner buttons, the size of My games, one line
        # ending "…"; Play again (no "from the start") at the start screen's width; your moves coloured
        # by their rating, and the board's squares with them
        gh = page.evaluate("""(() => { const h = document.querySelector('#g-t'), r = h.getBoundingClientRect(), b = document.querySelector('#g-back').getBoundingClientRect(),
            cs = getComputedStyle(h), a = document.querySelector('#g-again').getBoundingClientRect();
            return [Math.abs((r.top + r.bottom) / 2 - (b.top + b.bottom) / 2) < 4, cs.fontSize, cs.whiteSpace, cs.textOverflow,
                    Math.abs(a.left - document.querySelector('#s-start').getBoundingClientRect().left) < 1 && a.right <= document.querySelector('#s-play').getBoundingClientRect().right + 1,
                    document.querySelector('#g-again').textContent.trim()]; })()""")
        page.click('#g-moves button[data-ply="1"]'); page.wait_for_timeout(200)
        rated = page.evaluate("""(() => { const b = document.querySelector('#g-moves button[data-ply="1"]');
            return [b.className, document.querySelectorAll('#g-board i.hl.r-best').length, getComputedStyle(b).backgroundColor]; })()""")
        # v5.12: coordinates as on the game board (rank numbers on the h-file, letters on the first rank); 44px moves
        coord = page.evaluate("""(() => { const c = document.querySelectorAll('#g-board i'); const t = s => (s.querySelector('.c') || {}).textContent || '';
            return [t(c[7]), t(c[0]), t(c[56]), Math.round(document.querySelector('#g-moves button').getBoundingClientRect().height)]; })()""")
        record(coord[:3] == ["8", "", "a"] and coord[3] >= 44, name + ": game board coordinates as on the game board; moves 44px tall (v5.12)", str(coord))
        record(gh == [True, "28px", "nowrap", "ellipsis", True, "Play again"] and rated[0] == "r-best" and rated[1] == 2,
               name + ": game title level with the buttons, one line; Play again on the left, no further than ▶ (v8.5); moves and squares in their rating's colour (v5.11)", f"{gh}, {rated}")
        page.click('#g-moves button[data-ply="33"]'); page.wait_for_timeout(200)
        again = page.get_attribute("#g-again", "href")
        page.click("#s-start"); page.click("#s-play"); page.wait_for_timeout(2000)
        played = page.inner_text("#g-cnt")
        page.click("#s-play")
        page.click("#g-back"); page.wait_for_timeout(1000)
        back = page.is_visible("#list-v") and not page.is_visible("#game-v")
        record(start.startswith("Start") and pieces == 5 and end.startswith("Move 29") and at17[0].startswith("Move 17") and at17[1] == "Mate in 14"
               and again == "./?p=D5412935&from=games&g=" + "D5412935." + day + ".2200.2" and played.startswith("Move 1") and back,
               name + ": a game opens at the start, steps, plays through, plays again and goes back", f"{start!r}, pieces {pieces}, {end!r}, {at17}, again {again}, played {played!r}, back {back}")
        page.locator('#er-tab .gl').first.click(); page.wait_for_timeout(1000)
        side = page.eval_on_selector_all("#g-moves button", "els => els.map(e => e.textContent)")
        record(side == ["Kc5", "Rc7+"], name + ": a taken-back move isn't in the replay", str(side))
        page.click("#g-back"); page.wait_for_timeout(1000)
        page.reload(); page.wait_for_timeout(1500); page.evaluate("window.__same = 1")   # a new page; from here it should stay this one
        # v6.9: Home turns back to the start screen on the same page, past every step in My games
        turns()
        page.click("#rp-home"); page.wait_for_timeout(1200)
        home = page.is_visible("#start") and not page.is_visible("#reports") and page.url == base and page.evaluate("window.__same === 1")
        t_out = turns()
        record(home and "BODY" in t_out, name + ": Home turns back to the start screen on the same page (v6.9)", f"home {home} at {page.url}, turns {t_out}")
        # v6.19: after a tap no button keeps a focus ring; by keyboard, focus comes back to the My games button
        ring = page.evaluate("(() => { const a = document.activeElement; return a && a !== document.body && a.matches(':focus-visible') ? (a.id || a.className) : '' })()")
        page.focus("#st-rep"); page.keyboard.press("Enter"); page.wait_for_timeout(1200)
        opts = page.locator("#rp-rep option").evaluate_all("els => els.map(e => e.value)")
        page.focus("#rp-home"); page.keyboard.press("Enter"); page.wait_for_timeout(1400)
        kb = page.evaluate("document.activeElement && document.activeElement.id")
        record(ring == "" and kb == "st-rep" and opts == ["ended", "daily", "insights"],
               name + ": v6.19: no focus ring after a tap, focus back on My progress by keyboard; the three reports in the list (v10.12)", f"ring {ring!r}, keyboard focus {kb!r}, options {opts}")
        page.mouse.click(5, 5)
        # The phone's Back: from a game to the list, then to the start screen
        page.click("#st-rep"); page.wait_for_timeout(1200); page.click("#er-tab .crs-op"); page.wait_for_timeout(200)
        page.locator("#er-tab .gl").nth(1).click(); page.wait_for_timeout(1000)
        page.go_back(); page.wait_for_timeout(1000)
        b1 = page.is_visible("#list-v") and not page.is_visible("#game-v") and page.url.endswith("#my-games")
        page.go_back(); page.wait_for_timeout(1200)
        b2 = page.is_visible("#start") and not page.is_visible("#reports") and page.evaluate("window.__same === 1")
        record(b1 and b2, name + ": the phone's Back goes from a game to the list, then to the start screen (v6.9)", f"list {b1}, start {b2} at {page.url}")
        # v5.8: back from a game played with "Play again": My games opens at the card of the latest game
        # at that position (try 3 here), and its back arrow goes to the list; from v6.9 on the same page
        page.goto(base + "?fen=8/4r1k1/8/1K6/3P4/8/8/R7_w&from=games&g=D5412935." + day + ".2200.1"); page.wait_for_timeout(2500)
        if page.is_visible("#howto"): page.click("#howto-close"); page.wait_for_timeout(300)
        go_home(page); page.wait_for_timeout(2500)
        card = page.is_visible("#game-v") and page.url.endswith("#g=D5412935." + day + ".2200.3")
        page.click("#g-back"); page.wait_for_timeout(1000)
        listed = page.is_visible("#list-v") and page.url.endswith("#my-games")
        page.click("#rp-home"); page.wait_for_timeout(1200)
        start_after = page.is_visible("#start") and not page.is_visible("#reports") and not page.is_visible("#end")
        record(card and listed and start_after, name + ": back from Play again opens the latest game's card, its back arrow goes to the list, Home to the start screen (v5.8, v6.9)",
               f"card {card}, list {listed} at {page.url}, start {start_after}")
    except Exception as e:
        record(False, name + " stopped with an error", str(e).splitlines()[0][:200])
    errs = real_errors(page)
    record(not errs, name + ": no errors in the page", "; ".join(errs[:3]))
    page.close()

# Sign-in (from v3.11): an expired sign-in is renewed with Supabase, and the database is then
# asked with the new one. Supabase is stood in for here, so no real account is needed.
def sign_in_renews(browser, url):
    page = open_page(browser, url, 1366, 900)
    calls = []
    def supabase(route):
        u = route.request.url
        if "/auth/v1/token" in u:
            calls.append("renew")
            route.fulfill(status=200, content_type="application/json",
                          body='{"access_token":"new.e30.x","refresh_token":"r2","expires_in":3600,"user":{"id":"u1","email":"t@example.com"}}')
        else:
            calls.append("rest " + route.request.headers.get("authorization", ""))
            route.fulfill(status=200, content_type="application/json", body="[]")
    page.route("**/*.supabase.co/**", supabase)
    try:
        out = page.evaluate("""async () => {
          localStorage.setItem("pe-auth", JSON.stringify({access_token: "old.e30.x", refresh_token: "r1",
            expires_at: Math.floor(Date.now() / 1000) - 600, email: "t@example.com", id: "u1"}));
          const m = await import("./js/account.js");
          await m.rest("profiles?select=first_name");
          return JSON.parse(localStorage.getItem("pe-auth")).access_token;
        }""")
        ok = out == "new.e30.x" and "renew" in calls and "rest Bearer new.e30.x" in calls
        record(ok, "sign-in: an expired sign-in is renewed", "" if ok else f"token {out}, calls {calls}")
    except Exception as e:
        record(False, "sign-in: an expired sign-in is renewed", str(e)[:200])
    page.close()

# Game record and key moments (from v4.16): miss the mate in one, take it back from the Oops box,
# then mate. The game record keeps the taken-back moves; the PGN has them as a side line marked
# "Taken back" and the outcome in its headers; the result screen's Show more has Key moments,
# the taken-back move first, then the mate.
def key_moments(browser, url):
    page = open_page(browser, url, 390, 844)
    def mv(a, b):
        page.click(f'[data-sq="{a}"]'); page.click(f'[data-sq="{b}"]')
    try:
        page.click("#howto-close")
        page.click("#st-alt"); page.wait_for_timeout(200)
        mate_in_one(page, MATE_IN_ONE_N)   # v6.13: Ra5?? (the Oops box, so a takeback), then mate
        mv("a1", "a5"); page.wait_for_timeout(4000)
        if page.is_visible("#slip"):
            page.click("#slip-b"); page.wait_for_timeout(1500)
        mv("a1", "a8"); page.wait_for_timeout(3000)
        log = app(page, "G.log.map(e => e.san + (e.taken ? '*' : ''))")
        # v6.11: Black didn't reply to the slip (its move was held), so only Ra5 was taken back
        record(len(log) == 2 and log[0] == "Ra5*" and log[1] == "Ra8#",
               "play: the game record keeps taken-back moves (v4.16)", str(log))
        pgn = page.evaluate("PE.gamePgn(false, {})")
        record('[Result "1-0"]' in pgn and '[Termination "Checkmate"]' in pgn and "(1. Ra5" in pgn
               and "Taken back" in pgn and pgn.rstrip().endswith("1-0") and '[FEN "' + MATE_IN_ONE_N + '"]' in pgn,
               "play: the PGN has the side line and the outcome (v4.16)", " ".join(pgn.split())[-200:])
        if not page.evaluate("document.querySelector('#endbox .info').classList.contains('more')"):
            page.click("#more-tog")
        page.wait_for_timeout(1500)
        items = page.eval_on_selector_all("#km .km-i", "els => els.map(e => e.querySelector('.km-mv').textContent + '|' + (e.querySelector('.km-p') || {}).textContent)")
        record(page.is_visible("#km") and len(items) == 2 and items[0].startswith("1. Ra5") and "Taken back" in items[0]
               and items[1].startswith("1. Ra8#") and page.inner_text("#km .km-i:last-child .km-ti") == "Checkmate",
               "play: Key moments in Show key moments, the takeback first (v4.16)", str(items))
        # From v4.17 the boards are bigger (up to 280 px) with the words under them, not beside
        lay = page.evaluate("""() => { const b = document.querySelector('#km .km-b').getBoundingClientRect(),
                                         t = document.querySelector('#km .km-t').getBoundingClientRect();
                                       return [Math.round(b.width), Math.round(t.top - b.bottom)]; }""")
        record(lay[0] >= 240 and lay[1] >= 0, "play: Key moments boards bigger, words underneath (v4.17)", f"board {lay[0]} px, gap {lay[1]} px")
        page.click("#more-tog"); page.wait_for_timeout(300)
        record(not page.is_visible("#km"), "play: Key moments hidden while the section is folded (v4.16)")
        page.click("#endagain"); page.wait_for_timeout(1200)
        record(not page.is_visible("#km") and app(page, "G.log.length") == 0, "play: no key moments on the game screen (v4.16)")
        record(page.inner_text("#status").startswith("Try 2 (won 1): Your move"), "play: the status line counts today's wins: Try 2 (won 1) (v6.14)", page.inner_text("#status"))
    except Exception as e:
        record(False, "play: key moments stopped with an error", " ".join(str(e).split())[:300])
    errs = real_errors(page)
    record(not errs, "play: key moments: no errors in the page", "; ".join(errs[:3]))
    page.close()


# Endgame tablebase (from v4.20), stood in for: with 7 or fewer pieces, Black plays
# the tablebase's best move (not the engine's), and the evaluation shows its mate count.
def tablebase(browser, url):
    tablebase_at(browser, url, "7 pieces or fewer")
    tablebase_at(browser, url, "long mate", dtm=55)   # v4.22: mate in 28 shows Stockfish's figure


def tablebase_at(browser, url, name, dtm=19):
    import json, urllib.parse
    page = open_page(browser, url, 390, 844)
    asked = []
    def tb(route):
        fen = urllib.parse.parse_qs(urllib.parse.urlparse(route.request.url).query).get("fen", [""])[0]
        asked.append(fen)
        if fen.split(" ")[1] == "b":   # Black to move: losing, the tablebase's defence is Kf5
            body = {"category": "loss", "dtm": -18, "moves": [{"uci": "e5f5", "san": "Kf5", "category": "win", "dtm": 17}]}
        else:
            body = {"category": "win", "dtm": dtm, "moves": [{"uci": "a4a5", "san": "Ra5+", "category": "loss", "dtm": -(dtm - 1)}]}
        route.fulfill(status=200, content_type="application/json", headers={"Access-Control-Allow-Origin": "*"}, body=json.dumps(body))
    page.unroute("**/tablebase.lichess.ovh/**")
    page.route("**/tablebase.lichess.ovh/**", tb)
    try:
        page.click("#howto-close")
        page.click("#st-alt"); page.wait_for_timeout(200)
        page.click("#pick-edit"); page.wait_for_timeout(200)
        page.fill("#ed-fen", "8/8/8/4k3/8/8/8/R3K3 w - - 0 1"); page.click("#ed-load"); page.wait_for_timeout(200)
        page.click("#ed-play"); page.wait_for_timeout(600)
        page.click('[data-sq="a1"]'); page.click('[data-sq="a4"]'); page.wait_for_timeout(3000)
        hist = app(page, "G.chess.history()")
        record(hist[:2] == ["Ra4", "Kf5"] and len(asked) > 0, f"tablebase: {name} plays the tablebase's move (v4.20)", f"{hist}, {len(asked)} asked")
        ev = page.inner_text("#evn")
        if dtm <= 21:
            record(ev == "+M10", f"tablebase: the evaluation shows its mate count ({name}, v4.20)", ev)
        else:
            record(ev.startswith("+") and "M" not in ev and ev != "+M28",
                   f"tablebase: a mate longer than 10 shows the engine's evaluation ({name}, v4.22)", ev)
    except Exception as e:
        record(False, f"tablebase ({name}): stopped with an error", " ".join(str(e).split())[:300])
    errs = real_errors(page)
    record(not errs, f"tablebase ({name}): no errors in the page", "; ".join(errs[:3]))
    page.close()


def stockfish_loads(browser, url):
    page = open_page(browser, url, 1366, 900, stockfish=True)
    engine = ""
    for _ in range(40):
        engine = app(page, "Engine.kind")
        if engine != "starting":
            break
        page.wait_for_timeout(500)
    record(engine == "stockfish", "engine: Stockfish starts", f"engine is '{engine}'")
    page.close()


def own_files_only(browser, url):
    """From v2.9: Inter comes from the site's own fonts/ folder, and nothing is fetched from other sites
    (except the site's own database, Supabase, which from v3.5 gives today's position, and from v4.20
    the Lichess endgame tablebase, asked with 7 or fewer pieces on the board)."""
    page = browser.new_page(viewport={"width": 1366, "height": 900})
    host = url.split("/")[2]
    others = []
    page.on("request", lambda r: others.append(r.url) if r.url.split("/")[2:3] != [host] and not r.url.startswith(("data:", "blob:")) and "://" + SUPABASE_HOST + "/" not in r.url and "://tablebase.lichess.ovh/" not in r.url else None)
    page.route("**/stockfish-*", lambda route: route.abort())
    page.goto(url)
    page.wait_for_timeout(1500)
    weights = page.evaluate("""async () => { await document.fonts.ready;
        return [...document.fonts].filter(f => f.family.replace(/"/g, '') === 'Inter' && f.status === 'loaded').map(f => f.weight); }""")
    record(len(weights) > 0, "fonts: Inter loads from the site", "weights loaded: " + (", ".join(sorted(set(weights))) or "none"))
    record(not others, "fonts: nothing fetched from other sites", "; ".join(others[:3]))
    page.close()


# v6.5: Set up a position (design D): one screen wide, Paste FEN at the top, the board and tray, one
# message line, the Title and Tip boxes (live preview), then Play and the heart (greyed out until the
# position can be played, outline, filled once a favourite; a one-off note the first time it's
# tapped). The favourites archive (Show archive, Pro and admin) and the steady replay buttons on
# My games' game card.
def v65_checks(browser, url):
    import json
    name = "v6.5"
    page = open_page(browser, url, 390, 844)
    sent = []
    favs = [{"position_id": "U1234567", "created_at": "2026-12-01T10:00:00Z", "removed_at": None,
             "positions": {"id": "U1234567", "fen": "8/8/8/4k3/8/8/8/R3K3 w - - 0 1", "title": "Rook mate", "is_mine": True, "difficulty": "beginner", "created_at": "2026-12-01T10:00:00Z"}},
            {"position_id": "U7654321", "created_at": "2026-12-02T10:00:00Z", "removed_at": "2026-12-14T09:00:00Z",
             "positions": {"id": "U7654321", "fen": "8/8/8/4k3/8/8/8/Q3K3 w - - 0 1", "title": "Queen mate", "is_mine": False, "difficulty": "beginner", "created_at": "2026-12-02T10:00:00Z"}}]
    def supabase(route):
        u = route.request.url
        if "/rest/v1/favourites" in u:
            route.fulfill(status=200, content_type="application/json", body=json.dumps(favs))
        elif "/rest/v1/profiles" in u:
            route.fulfill(status=200, content_type="application/json", body='[{"account_type":"pro","first_name":"Rob"}]')
        elif "/rest/v1/rpc/favourite_position" in u:
            sent.append(("favourite_position", route.request.post_data or ""))
            if not any(f["position_id"] == "U5555555" for f in favs):
                favs.insert(0, {"position_id": "U5555555", "created_at": "2026-12-15T07:00:00Z", "removed_at": None,
                                "positions": {"id": "U5555555", "fen": "7k/8/8/8/8/8/8/1Q2K3 w - - 0 1", "title": "Queen v king", "is_mine": True, "difficulty": None, "created_at": "2026-12-15T07:00:00Z"}})
            route.fulfill(status=200, content_type="application/json", body='[{"id":"U5555555","fen":"7k/8/8/8/8/8/8/1Q2K3 w - - 0 1","title":"Queen v king"}]')
        elif "/rpc/my_progress" in u:   # v10.4: a heart only on one you've played
            route.fulfill(status=200, content_type="application/json", body='[{"position_id":"U7654321","tries":2,"wins":1,"wins_in_row":0}]')
        elif "/rest/v1/rpc/" in u:
            sent.append((u.rsplit("/", 1)[1].split("?")[0], route.request.post_data or ""))
            route.fulfill(status=200, content_type="application/json", body="[]")
        elif "/rest/v1/positions" in u and route.request.method == "PATCH":
            sent.append(("positions PATCH", route.request.post_data or ""))
            route.fulfill(status=200, content_type="application/json", body='[{"id":"U5555555","title":"My queen"}]')
        else:
            route.fulfill(status=200, content_type="application/json", body="[]")
    page.route("**/*.supabase.co/**", supabase)
    try:
        page.evaluate("""() => { localStorage.setItem("pe-auth", JSON.stringify({access_token: "t.e30.x", refresh_token: "r1",
            expires_at: Math.floor(Date.now() / 1000) + 3600, email: "t@example.com", id: "u1"}));
            localStorage.setItem("pe-howto", "1"); localStorage.setItem("pe-name-asked", "1"); localStorage.setItem("pe-acct-type", "pro"); }""")
        page.reload(); page.wait_for_function("typeof PE !== 'undefined'", timeout=10000); page.wait_for_timeout(800)
        if page.is_visible("#howto"):
            page.click("#howto-close"); page.wait_for_timeout(200)
        page.click("#st-alt"); page.wait_for_timeout(600)
        page.click("#pick-edit"); page.wait_for_timeout(300)
        order = page.evaluate("""() => ['.ed-sub', '.ed-fenrow', '#ed-board', '#ed-tray', '#ed-title', '#ed-tip', '#ed-tip-p', '#ed-play', '#ed-course']
            .map(q => document.querySelector(q).getBoundingClientRect().top)""")
        wide = page.evaluate("() => document.querySelector('#edit').scrollWidth <= document.querySelector('#edit').clientWidth + 1")
        gone = page.locator("#ed-copy").count() == 0 and page.locator("#edit .ed-note").count() == 0
        grey = page.evaluate("document.querySelector('#ed-save').classList.contains('off')") and page.locator('#ed-fav').count() == 0   # v10.4: no heart here
        hint = page.inner_text("#ed-msg")
        record(order == sorted(order) and wide and gone and grey and hint == "Tap a piece, then the squares",
               name + ": Set up a position: intro, Paste FEN, board, tray, Title, Tip with live preview, Play and Add to course; one screen wide; no Copy FEN, daily note or heart (v10.4); Save greyed out on an empty board",
               f"order {[round(x) for x in order]}, wide {wide}, gone {gone}, grey {grey}, hint {hint!r}")
        page.screenshot(path=str(OUT / "set-up-v65-phone.png"), full_page=True)
        page.fill("#ed-fen", "7k/8/8/8/8/8/8/1Q2K3 w - - 0 1"); page.click("#ed-load"); page.wait_for_timeout(200)
        page.fill("#ed-title", "My queen")   # v8.6: a new position needs a title before ♥
        outline = not page.evaluate("document.querySelector('#ed-save').classList.contains('off')")
        page.fill("#ed-tip", "Use your **king**.\n[board: current]\n[arrow: b1-b7 green] Cut off the king")
        page.dispatch_event("#ed-tip", "input"); page.wait_for_timeout(200)
        prev = page.evaluate("[!!document.querySelector('#ed-tip-p b'), !!document.querySelector('#ed-tip-p .tf-b svg'), document.querySelectorAll('#ed-tip-g div').length, document.querySelector('#ed-tip-n').textContent]")
        record(outline and prev[0] and prev[1] and prev[2] == 3 and prev[3].endswith("of 2000 characters"),
               name + ": a playable position with a title can be saved; the tip box numbers its lines and the preview draws bold and the board", f"outline {outline}, preview {prev}")
        page.click("#ed-x"); page.wait_for_timeout(300)
        if page.is_visible("#ed-ask"): page.click("#ed-ask-n"); page.wait_for_timeout(200)
    except Exception as e:
        record(False, name + ": Set up a position stopped with an error", str(e).splitlines()[0][:200])
    try:
        page.evaluate("PE.G && 0")
        if not page.is_visible("#pick"):
            page.goto(url); page.wait_for_timeout(900); page.click("#st-alt"); page.wait_for_timeout(600)
        record(page.is_visible("#pick") and page.locator("#pick-arch-b, #pick-fb").count() == 0, name + ": no saved positions or filters at the end of Courses (v10.5.1)")
    except Exception as e:
        record(False, name + ": the archive stopped with an error", str(e).splitlines()[0][:200])
    errs = real_errors(page)
    record(not errs, name + ": no errors in the page", "; ".join(errs[:3]))
    page.close()
    # The replay row on My games keeps its height with and without "Mate in …"
    page = browser.new_page(viewport={"width": 390, "height": 844})
    try:
        page.add_init_script("try { localStorage.setItem('pe-howto', '1'); } catch (e) {}")
        page.goto(url.rsplit("/", 1)[0] + "/reports.html")   # v6.9: sends you to ./#my-games
        page.wait_for_function("(() => { const r = document.querySelector('#reports'); return !!r && r.getClientRects().length > 0 && !!r.querySelector('.ctr'); })()", timeout=20000); page.wait_for_timeout(500)   # v8.9.1: a slow run needed more than 1.5 s
        h = page.evaluate("""() => { const c = document.querySelector('#reports .ctr'), e = document.querySelector('#g-ev'), g = document.querySelector('#game-v');
            if (g) g.hidden = false; e.textContent = ''; const a = c.getBoundingClientRect().height; e.textContent = 'Mate in 1'; const b = c.getBoundingClientRect().height; return [a, b]; }""")
        record(h[0] == h[1] and h[0] > 0, name + ": My games: the move row keeps its height with and without Mate in …, so the replay buttons never move", str(h))
    except Exception as e:
        record(False, name + ": replay row stopped with an error", str(e).splitlines()[0][:200])
    page.close()


# v6.6: My endgames filters (level, category), Share top left and the level badge at the bottom of a
# tile, the pencil opening Set up a position (Save), the back arrow scrolling with the page, the tip
# preview at the tip card's size, tapping squares in the preview, "How to write a richer tip", and the
# choice when the heart finds a position someone else saved.
def v66_checks(browser, url):
    import json
    name = "v6.6"
    page = open_page(browser, url, 390, 844)
    sent = []
    favs = [{"position_id": "U1234567", "created_at": "2026-12-01T10:00:00Z", "removed_at": None,
             "positions": {"id": "U1234567", "fen": "8/8/8/4k3/8/8/8/R3K3 w - - 0 1", "title": "Rook mate", "is_mine": True, "difficulty": "beginner",
                           "created_at": "2026-12-01T10:00:00Z", "endgame_category": "rook"}},
            {"position_id": "U2345678", "created_at": "2026-12-02T10:00:00Z", "removed_at": None,
             "positions": {"id": "U2345678", "fen": "8/8/8/4k3/8/8/4P3/4K3 w - - 0 1", "title": "Pawn ending", "is_mine": True, "difficulty": "master",
                           "created_at": "2026-12-02T10:00:00Z", "endgame_category": "pawn"}}]
    def supabase(route):
        u, m = route.request.url, route.request.method
        if "/rest/v1/favourites" in u:
            if m == "DELETE": sent.append(("favourites DELETE", u.rsplit("=", 1)[1]))
            route.fulfill(status=200, content_type="application/json", body=json.dumps(favs) if m == "GET" else "[]")
        elif "/rest/v1/profiles" in u:
            route.fulfill(status=200, content_type="application/json", body='[{"account_type":"free","first_name":"Rob"}]')
        elif "/rest/v1/rpc/favourite_position" in u:
            sent.append(("favourite_position", route.request.post_data or ""))
            if not any(f["position_id"] == "U9999999" for f in favs):
                favs.insert(0, {"position_id": "U9999999", "created_at": "2026-12-15T07:00:00Z", "removed_at": None,
                                "positions": {"id": "U9999999", "fen": "7k/8/8/8/8/8/8/1R2K3 w - - 0 1", "title": "Someone's rook", "is_mine": False,
                                              "difficulty": None, "created_at": "2026-12-10T07:00:00Z", "endgame_category": "rook"}})
            route.fulfill(status=200, content_type="application/json", body='[{"id":"U9999999","fen":"7k/8/8/8/8/8/8/1R2K3 w - - 0 1","title":"Someone\'s rook"}]')
        elif "/rpc/save_position" in u:
            route.fulfill(status=200, content_type="application/json", body='[{"id":"U9999999","fen":"7k/8/8/8/8/8/8/1R2K3 w - - 0 1","title":"Someone\'s rook","mine":false}]')
        elif "/rest/v1/rpc/" in u:
            sent.append((u.rsplit("/", 1)[1].split("?")[0], route.request.post_data or ""))
            route.fulfill(status=200, content_type="application/json", body="[]")
        elif "/rest/v1/positions" in u and m == "PATCH":
            sent.append(("positions PATCH", route.request.post_data or ""))
            route.fulfill(status=200, content_type="application/json", body='[{"id":"U1234567","title":"Rook ladder"}]')
        elif "/rest/v1/positions" in u and "select=tip" in u:
            route.fulfill(status=200, content_type="application/json", body='[{"tip":"Cut off the king"}]')
        else:
            route.fulfill(status=200, content_type="application/json", body="[]")
    page.route("**/*.supabase.co/**", supabase)
    try:
        page.evaluate("""() => { localStorage.setItem("pe-auth", JSON.stringify({access_token: "t.e30.x", refresh_token: "r1",
            expires_at: Math.floor(Date.now() / 1000) + 3600, email: "t@example.com", id: "u1"}));
            localStorage.setItem("pe-howto", "1"); localStorage.setItem("pe-name-asked", "1"); localStorage.setItem("pe-ed-daily-note", "1"); }""")
        page.reload(); page.wait_for_function("typeof PE !== 'undefined'", timeout=10000); page.wait_for_timeout(800)
        if page.is_visible("#howto"):
            page.click("#howto-close"); page.wait_for_timeout(200)
        page.click("#st-alt"); page.wait_for_timeout(700)
        # the pencil opens Set up a position with the position, its title and tip; Save keeps a change
        mine_list(page); mine_edit(page, "U1234567")
        opened = (page.is_visible("#edit"), app(page, "0") == 0, page.input_value("#ed-fen").startswith("8/8/8/4k3/8/8/8/R3K3"),
                  page.input_value("#ed-title"), page.input_value("#ed-tip"), page.is_visible("#ed-save"), page.is_disabled("#ed-save"))
        page.fill("#ed-title", "Rook ladder"); page.wait_for_timeout(100)
        en = not page.is_disabled("#ed-save")
        page.click("#ed-save"); page.wait_for_timeout(600)
        patch = next((json.loads(c[1]) for c in sent if c[0] == "positions PATCH"), {})
        record(opened[0] and opened[2] and opened[3] == "Rook mate" and opened[4] == "Cut off the king" and opened[5] and opened[6] and en
               and patch.get("title") == "Rook ladder",
               name + ": the pencil opens Set up a position with the position, its title and tip; Save keeps a change", f"{opened}, enabled {en}, patch {patch}")
        # the back arrow scrolls away with the page; the preview is the tip card's size; richer tip help
        page.evaluate("document.querySelector('#edit').scrollTop = 700"); page.wait_for_timeout(150)
        arrow = page.evaluate("document.querySelector('#ed-x').getBoundingClientRect().bottom")
        size = page.evaluate("""() => { const p = document.querySelector('#edit .tprev').getBoundingClientRect(),
            d = document.createElement('div'); d.style.cssText = 'position:absolute;width:calc(var(--sq) * 8 + 32px)'; document.body.appendChild(d);
            const w = d.getBoundingClientRect().width; d.remove();
            return [Math.round(p.width), Math.round(p.height), Math.round(Math.min(innerWidth - 32, w)), innerHeight - 56]; }""")
        help_ = page.locator("#edit details.more summary").inner_text().strip() if page.locator("#edit details.more summary").count() else ""
        record(arrow < 0 and abs(size[0] - size[2]) <= 1 and abs(size[1] - size[3]) <= 1 and help_ == "How to write a richer tip",
               name + ": the back arrow scrolls away; the preview is the tip card's size (v9.0: 56px less than the screen); How to write a richer tip", f"arrow bottom {arrow}, size {size}, help {help_!r}")
        page.fill("#ed-tip", "[board: current]"); page.dispatch_event("#ed-tip", "input"); page.wait_for_timeout(200)
        page.evaluate("""() => { const c = q => document.querySelector('#ed-tip-p rect[data-sq="' + q + '"]').dispatchEvent(new MouseEvent('click', {bubbles: true})); c('a1'); c('a7'); }""")
        page.wait_for_timeout(100)
        page.click('#edit .tbar [data-ins="arrow"]'); page.wait_for_timeout(200)
        tip = page.input_value("#ed-tip")
        record("[arrow: a1-a7 green]" in tip, name + ": tapping two squares on the preview's board, then Arrow, adds the arrow", repr(tip))
        page.click("#ed-x"); page.wait_for_timeout(400)
        if page.is_visible("#ed-ask"): page.click("#ed-ask-n"); page.wait_for_timeout(300)   # v8.6: the tip changed, not saved
        # Save finds the position already kept by another player: Amend keeps the typing and nothing else (v10.4: Save, not the heart)
        to_courses(page); page.click("#pick-edit"); page.wait_for_timeout(300)
        page.fill("#ed-fen", "7k/8/8/8/8/8/8/1R2K3 w - - 0 1"); page.click("#ed-load"); page.wait_for_timeout(200)
        page.fill("#ed-title", "My rook"); page.wait_for_timeout(50)
        page.click("#ed-save"); page.wait_for_timeout(1200)
        dlg = page.is_visible("#ed-exist") and "another player" in page.inner_text("#ed-ex-t")
        page.click("#ed-ex-amend"); page.wait_for_timeout(800)
        dels = [c for c in sent if "favourite" in c[0]]
        record(dlg and not dels and page.input_value("#ed-title") == "My rook" and not page.is_visible("#ed-exist"),
               name + ": Save finds the position already there: Load existing or Amend; Amend keeps the typing", f"dialog {dlg}, calls {dels}")
    except Exception as e:
        record(False, name + ": stopped with an error", " / ".join(str(e).splitlines()[:4])[:400])
    errs = real_errors(page)
    record(not errs, name + ": no errors in the page", "; ".join(errs[:3]))
    page.close()


def v67_checks(browser, url):
    """v6.7: the player rating on the start screen (signed in), one back icon and one share icon,
    the Home Screen icon by address, and the share preview tags."""
    name = "v6.7"
    page = open_page(browser, url, 390, 844)
    prof = {"rating": 640, "rated_games": 3}
    def supabase(route):
        u = route.request.url
        if "/rest/v1/profiles" in u and "select=rating" in u:
            route.fulfill(status=200, content_type="application/json", body='[{"rating":%d,"rated_games":%d}]' % (prof["rating"], prof["rated_games"]))
        elif "/rest/v1/profiles" in u:
            route.fulfill(status=200, content_type="application/json", body='[{"account_type":"free","first_name":"Rob"}]')
        else:
            route.fulfill(status=200, content_type="application/json", body="[]")
    try:
        out = page.is_visible("#st-rating")
        page.route("**/*.supabase.co/**", supabase)
        page.evaluate("""() => { localStorage.setItem("pe-auth", JSON.stringify({access_token: "t.e30.x", refresh_token: "r1",
            expires_at: Math.floor(Date.now() / 1000) + 3600, email: "t@example.com", id: "u1"}));
            localStorage.setItem("pe-howto", "1"); localStorage.setItem("pe-name-asked", "1"); }""")
        page.reload(); page.wait_for_function("typeof PE !== 'undefined'", timeout=10000); page.wait_for_timeout(900)
        if page.is_visible("#howto"):
            page.click("#howto-close"); page.wait_for_timeout(200)
        first = page.inner_text("#st-rating") if page.is_visible("#st-rating") else ""
        prof.update(rating=1350, rated_games=20)
        page.evaluate("document.dispatchEvent(new Event('pe-signed-in'))"); page.wait_for_timeout(900)
        later = page.inner_text("#st-rating") if page.is_visible("#st-rating") else ""
        record(not out and first == "" and later == "",
               name + ": no rating line on the start screen, signed in or out (v6.14; the streak screen has it)", f"signed out shown {out}, {first!r}, {later!r}")
        page.screenshot(path=str(OUT / "start-v67-rating-phone.png"))
        icons = page.evaluate("""() => {
            const back = document.querySelector('#ed-x path').getAttribute('d');
            const arrows = [...document.querySelectorAll('path')].filter(p => p.getAttribute('d') === 'M19 12H5' && !p.closest('#slip-i1')).length;
            return [back, arrows, document.getElementById('touch-icon').getAttribute('href'),
                    document.querySelector('meta[property="og:image"]').content, document.querySelector('meta[property="og:title"]').content]; }""")
        record(icons[0] == "M15 5l-7 7 7 7" and icons[1] == 0 and icons[2] == "apple-touch-icon.png"
               and icons[3].endswith("/og-image-v4.png") and icons[4] == "playendgames+ master chess endgames",
               name + ": back chevron, no ← arrows, the usual Home Screen icon off UAT, the new share preview", str(icons))
    except Exception as e:
        record(False, name + ": stopped with an error", " / ".join(str(e).splitlines()[:4])[:400])
    errs = real_errors(page)
    record(not errs, name + ": no errors in the page", "; ".join(errs[:3]))
    page.close()


def v68_checks(browser, base):
    """v6.8: the five categories in My endgames' filter (Mixed gone, a saved Mixed filter falls back to
    All categories); the admin page lets a 2026 back-catalogue position (dated before 4 December 2026) be
    confirmed and deleted, while a used day stays locked."""
    import json
    name = "v6.8"
    page = open_page(browser, base, 390, 844)
    try:
        opts = page.locator("#rpf-cat option").evaluate_all("els => els.map(e => e.value)")
        record(opts == ["", "pawn", "rook", "minor_piece", "rook_minor", "queen"],
               name + ": My endgames categories are Pawn, Rook, Minor, Mixed, Queen", str(opts))
    except Exception as e:
        record(False, name + ": categories stopped with an error", str(e).splitlines()[0][:200])
    page.close()

    row = {"id": "D2000001", "fen": "8/5k2/8/3K4/8/8/4P3/8 w - - 0 1", "title": "Mon 2 Mar 2026", "difficulty": "beginner",
           "daily_date": "2026-03-02", "start_eval": None, "source": "Lichess 2100 vs 2050", "notes": "", "set_by_name": None, "material": "KP v K",
           "endgame_category": "pawn", "based_on": None, "created_by": None, "created_at": "2026-12-17T02:30:00Z",
           "status": "provisional", "num": None, "fen_key": None, "is_daily": True, "theme": None, "tip": None, "training_course": None}
    pos = [row, dict(row, id="D2000002", title="Fri 4 Dec 2026", daily_date="2026-12-04", status="confirmed", endgame_category="rook_minor",
                     fen="8/5k2/8/3K4/8/8/R1b5/8 w - - 0 1")]
    calls = []
    def supabase(route):
        u = route.request.url
        for f in ("admin_confirm_position", "admin_delete_position"):
            if "/rest/v1/rpc/" + f in u:
                calls.append(f)
                pid = json.loads(route.request.post_data or "{}").get("p_id")
                if f == "admin_confirm_position":
                    r = next(x for x in pos if x["id"] == pid); r["status"] = "confirmed"
                    route.fulfill(status=200, content_type="application/json", body=json.dumps(r)); return
                pos[:] = [x for x in pos if x["id"] != pid]
                route.fulfill(status=204, body=""); return
        body = ('[{"account_type":"admin"}]' if "/rest/v1/profiles" in u and "account_type" in u
                else json.dumps(pos) if "/rest/v1/positions" in u and "or=" in u else "[]")
        route.fulfill(status=200, content_type="application/json", body=body)
    ctx = browser.new_context(viewport={"width": 390, "height": 844})
    page = ctx.new_page(); errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    ctx.route("**/stockfish-*", lambda route: route.abort())
    ctx.route("**/tablebase.lichess.ovh/**", lambda route: route.abort())
    ctx.route("**/*.supabase.co/**", supabase)
    ctx.add_init_script("""localStorage.setItem("pe-auth", JSON.stringify({access_token: "t.e30.x", refresh_token: "r1",
        expires_at: Math.floor(Date.now() / 1000) + 3600, email: "t@example.com", id: "u1"}));
        localStorage.setItem("pe-howto", "1"); localStorage.setItem("pe-name-asked", "1");""")
    try:
        page.goto(base + "admin.html")
        page.wait_for_selector("#grid .ad-t[data-id]", timeout=15000)
        page.select_option("#f-status", "provisional"); page.wait_for_timeout(100)
        prov = page.locator("#grid .ad-t[data-id]").evaluate_all("els => els.map(e => e.dataset.id)")
        page.select_option("#f-status", "all"); page.wait_for_timeout(100)
        page.click('#grid .ad-t[data-id="D2000002"]'); page.wait_for_timeout(500)
        used = (page.is_disabled("#t-conf"), page.is_disabled("#t-del"))
        page.evaluate("location.hash = ''"); page.wait_for_timeout(300)
        page.click('#grid .ad-t[data-id="D2000001"]'); page.wait_for_timeout(500)
        back = (page.is_disabled("#t-conf"), page.is_disabled("#t-del"), page.locator(".ad-eh2 .pill").first.inner_text().strip())
        page.click("#t-conf"); page.wait_for_timeout(800)
        to_list = page.is_visible("#list-v") and not page.is_visible("#edit-v")
        record(to_list, name + ": v7.2: Confirm on the last Provisional position goes back to the list", f"list {to_list}")
        page.evaluate("location.hash = '#p=D2000001'"); page.wait_for_timeout(600)
        record(prov == ["D2000001"] and used == (True, True) and back[:2] == (False, False) and back[2].lower() == "position to confirm" and calls == ["admin_confirm_position"],
               name + ": admin: a 2026 back-catalogue position is Provisional and can be confirmed or deleted; a used day stays locked",
               f"provisional {prov}, used day disabled {used}, back-catalogue {back}, calls {calls}")
        # v6.19: Weighted, Evaluation and Moves in the header; Save floats top right, grey until something changes
        labels = page.locator("#ed-stats .k").all_inner_texts()
        grey = page.is_visible("#fsave") and "on" not in (page.get_attribute("#fsave", "class") or "")
        page.evaluate("window.scrollTo(0, document.body.scrollHeight)"); page.wait_for_timeout(200)
        box = page.locator("#fsave").bounding_box()
        page.fill('#fm [name="source"]', "From a test"); page.wait_for_timeout(100)
        lit = "on" in (page.get_attribute("#fsave", "class") or "")
        record([t.strip().lower() for t in labels] == ["weighted", "evaluation", "moves"] and grey and box and 0 <= box["y"] < 80 and box["x"] > 300 and lit,
               name + ": v6.19: admin header shows Weighted, Evaluation and Moves; Save stays top right when scrolled, lit after a change",
               f"labels {labels}, grey at first {grey}, save at {box}, lit {lit}")
    except Exception as e:
        record(False, name + ": admin stopped with an error", str(e).splitlines()[0][:200])
    record(not errors, name + ": no errors on the admin page", "; ".join(errors[:3]))
    ctx.close()


# v6.15: Newspaper hatching on the small boards; the week strip under the greeting; the admin page's
# Courses box (add a course, Live / In development) and Copy as training / Copy as daily.
def v615_checks(browser, base):
    import datetime, json
    name = "v6.15"
    # 1. Newspaper: a My endgames tile's dark square is hatched, a light one isn't
    ctx = browser.new_context(viewport={"width": 390, "height": 844})
    page = ctx.new_page(); errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    ctx.route("**/stockfish-*", lambda route: route.abort())
    ctx.route("**/*.supabase.co/**", lambda route: route.abort())
    ctx.add_init_script("""localStorage.setItem("pe-board", "news"); localStorage.setItem("pe-howto", "1");""")
    try:
        page.goto(base); page.wait_for_timeout(1500)
        hatch = page.evaluate("""() => {
          const w = document.createElement("div"); w.className = "pk";
          w.innerHTML = '<span class="mb"><i class="d"></i><i class="l"></i></span>'; document.body.appendChild(w);
          const [d, l] = w.querySelectorAll("i"), g = e => getComputedStyle(e).backgroundImage;
          const r = [document.documentElement.dataset.board, g(d), g(l)]; w.remove(); return r; }""")
        record(hatch[0] == "news" and "repeating-linear-gradient" in hatch[1] and hatch[2] == "none",
               name + ": Newspaper: a My endgames tile's dark squares are hatched, light ones plain", str(hatch)[:160])
        # 2. v9.0: the greeting is above the buttons (v90_checks), the week strip under the last one
        gap = page.evaluate("""() => {
          const sw = document.querySelector("#st-week"), b = document.querySelector("#st-rep");
          document.querySelector("#st-date").hidden = true;   // the title only shows when there's no strip
          if (sw.hidden || !sw.querySelector(".wk")) { sw.innerHTML = '<div class="wk"><div><i></i>M</div></div><div class="wk-cap">Beginner Monday</div>'; sw.hidden = false; }
          return Math.round(sw.querySelector(".wk").getBoundingClientRect().top - b.getBoundingClientRect().bottom); }""")
        record(16 <= gap <= 48, name + ": start screen: the week strip is under My progress (v9.0)", f"{gap}px")
    except Exception as e:
        record(False, name + ": start screen stopped with an error", str(e).splitlines()[0][:200])
    record(not errors, name + ": no errors on the start screen (Newspaper)", "; ".join(errors[:3]))
    ctx.close()

    # 3. the admin page: Courses box and Copy as training
    t = datetime.date.today()
    d = lambda n: (t + datetime.timedelta(days=n)).isoformat()
    row = {"id": "D1000002", "fen": "8/5k2/8/3K4/8/8/4P3/8 w - - 0 1", "title": "Pawn ending", "difficulty": "master",
           "daily_date": d(1), "start_eval": 2.5, "source": "From a game", "notes": "", "set_by_name": "Rob", "material": "",
           "endgame_category": "pawn", "based_on": None, "created_by": "u1", "created_at": "2026-12-01T10:00:00Z",
           "status": "provisional", "num": None, "fen_key": None, "is_daily": True, "theme": None, "tip": "Use the opposition.", "training_course": None}
    pos = [row, dict(row, id="T1000004", title="Opposition", daily_date=None, status="confirmed", is_daily=False,
                     theme="King and pawn: opposition", fen="8/8/3k4/8/3K4/3P4/8/8 w - - 0 1", difficulty="beginner", training_course="kp-beginner")]
    courses = [{"id": "kp-beginner", "name": "King and pawn beginner", "description": "The first king and pawn ideas.", "status": "live"}]
    saved = []; sent_courses = []
    def supabase(route):
        u, m = route.request.url, route.request.method
        if "/rest/v1/rpc/admin_save_position" in u:
            b = json.loads(route.request.post_data or "{}"); saved.append(b)
            out = dict(row, id="T1000099" if b.get("p_kind") == "training" else "D1000099", fen=b.get("p_fen"), title=b.get("p_title"),
                       daily_date=b.get("p_daily_date"), is_daily=b.get("p_kind") == "daily", theme=b.get("p_theme"), tip=b.get("p_tip"),
                       training_course=b.get("p_course") or None, status="confirmed")
            pos.append(out)
            route.fulfill(status=200, content_type="application/json", body=json.dumps(out)); return
        if "/rest/v1/training_courses" in u:
            if m == "POST":
                b = json.loads(route.request.post_data or "{}"); sent_courses.append(b); courses.append(b)
                route.fulfill(status=201, content_type="application/json", body=json.dumps([b])); return
            route.fulfill(status=200, content_type="application/json", body=json.dumps(courses)); return
        if "/rest/v1/rpc/admin_position_stats" in u:
            route.fulfill(status=200, content_type="application/json", body="null"); return
        body = ('[{"account_type":"admin"}]' if "/rest/v1/profiles" in u and "account_type" in u
                else json.dumps(pos) if "/rest/v1/positions" in u and "or=" in u else "[]")
        route.fulfill(status=200, content_type="application/json", body=body)
    ctx = browser.new_context(viewport={"width": 390, "height": 844})
    page = ctx.new_page(); errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    ctx.route("**/stockfish-*", lambda route: route.abort())
    ctx.route("**/tablebase.lichess.ovh/**", lambda route: route.abort())
    ctx.route("**/*.supabase.co/**", supabase)
    ctx.add_init_script("""localStorage.setItem("pe-auth", JSON.stringify({access_token: "t.e30.x", refresh_token: "r1",
        expires_at: Math.floor(Date.now() / 1000) + 3600, email: "t@example.com", id: "u1"}));
        localStorage.setItem("pe-howto", "1"); localStorage.setItem("pe-name-asked", "1");""")
    try:
        page.goto(base + "admin.html#p=D1000002"); page.wait_for_selector("#cp-open", timeout=10000)
        pill = page.inner_text("#cp-open")
        page.click("#cp-open"); page.wait_for_selector("#cp-title", timeout=5000)
        page.click("#cp-go"); page.wait_for_timeout(200)
        needs_title = "title" in page.inner_text("#cp-msg").lower() and not saved
        page.fill("#cp-title", "Opposition 2"); page.fill("#cp-theme", "King and pawn: opposition")
        # add a course from the copy box: it's picked in the copy box
        page.click("#cp-crs"); page.wait_for_selector("#cr-add", timeout=5000)
        page.screenshot(path=str(OUT / "v6.15-courses.png"))
        page.click("#cr-add"); page.fill("#cr-name", "Rook endings"); page.click("#cr-save"); page.wait_for_timeout(400)
        added = sent_courses[:1] == [{"id": "rook-endings", "name": "Rook endings", "description": "", "status": "development"}]
        listed = "in development" in page.inner_text("#crs-o").lower()
        page.click("#crs-x"); page.wait_for_timeout(200)
        picked = page.input_value("#cp-course")
        opt = page.locator('#cp-course option[value="rook-endings"]').inner_text()
        page.screenshot(path=str(OUT / "v6.15-copy.png"))
        page.click("#cp-go"); page.wait_for_function("() => location.hash === '#p=T1000099'", timeout=10000); page.wait_for_timeout(500)
        b = saved[-1] if saved else {}
        sent_ok = (b.get("p_id") is None and b.get("p_kind") == "training" and b.get("p_fen") == row["fen"] and b.get("p_title") == "Opposition 2"
                   and b.get("p_tip") == row["tip"] and b.get("p_source") == row["source"] and b.get("p_course") == "rook-endings")
        msg = page.inner_text("#msg")
        linked = page.locator('#edit-v .hint a[href="#p=D1000002"]').count() >= 1 and page.locator('a.pl-btn[href="#p=D1000002"]').count() == 1
        record(pill.strip() == "Copy as training" and needs_title and added and listed and picked == "rook-endings" and "(in development)" in opt
               and sent_ok and "created from D1000002" in msg and linked,
               name + ": admin: Copy as training needs a title, Add/edit course adds a course (In development) and picks it, the copy is saved and both link",
               f"pill {pill!r}, title asked {needs_title}, added {added} {listed}, picked {picked} {opt!r}, sent {sent_ok}, msg {msg!r}, linked {linked}")
        # the daily now offers to open its training copy
        page.goto(base + "admin.html#p=D1000002"); page.wait_for_timeout(800)
        record(page.locator('a.pl-btn[href="#p=T1000099"]').count() == 1, name + ": admin: a daily with a training copy offers Open the training copy", "")
    except Exception as e:
        record(False, name + ": admin stopped with an error", str(e).splitlines()[0][:200])
    record(not errors, name + ": no errors on the admin page", "; ".join(errors[:3]))
    ctx.close()


# v6.16: courses for players. The Recommended tile stays when today's are done, with the course line;
# My course (progress box, positions in course order, Show all, + for more and Play); Change course
# (set_my_course); the course card on the result screen.
def v616_checks(browser, base):
    import json
    name = "v6.16"
    st = {"current": "kp-beginner", "picked": []}
    rows = [{"id": "T10000%02d" % i, "fen": "4k3/8/4K3/4P3/8/8/8/8 w - - 0 1" if i else "8/8/8/8/8/8/4k3/K3R3 w - - 0 1",
             "title": "Position %d" % (i + 1), "theme": "King and pawn: opposition", "difficulty": "beginner",
             "tries": 4 if i < 2 else (1 if i == 2 else 0), "wins": 4 if i < 2 else 0, "wins_in_row": 4 if i < 2 else 0} for i in range(14)]   # v7.0: Mastered needs 4 games
    def courses():
        kp = {"id": "kp-beginner", "name": "King and pawn beginner", "description": "Opposition and key squares.", "status": "live",
              "level": "beginner", "positions": 14, "stages": [2, 0, 0, 1, 11]}
        re = {"id": "rook-endings", "name": "Rook endings", "description": "Lucena and Philidor.", "status": "live",
              "level": "intermediate", "positions": 3, "stages": [0, 0, 0, 0, 3]}
        for c in (kp, re): c.update(hearted=c["id"] == st["current"], hearted_at="2026-12-20T10:00:00Z", next=None)   # v9.2
        return {"current": st["current"], "courses": [kp, re]}
    def supabase(route):
        u = route.request.url
        if "/rest/v1/rpc/my_recommended" in u: route.fulfill(status=200, content_type="application/json", body="[]"); return
        if "/rest/v1/rpc/my_courses" in u: route.fulfill(status=200, content_type="application/json", body=json.dumps(courses())); return
        if "/rest/v1/rpc/my_course_positions" in u:
            c = json.loads(route.request.post_data or "{}").get("p_course")
            body = rows if c == "kp-beginner" else [dict(rows[5], id="T2000001", title="Lucena")]
            route.fulfill(status=200, content_type="application/json", body=json.dumps(body)); return
        if "/rest/v1/results" in u:   # v7.1: games at T1000000 for My course's open row
            gs = [{"try": i + 1, "played_at": "2026-12-19T2%d:10:00Z" % i, "result": "1-0", "termination": "Checkmate",
                   "pgn": '[FEN "8/8/8/8/8/8/4k3/K3R3 w - - 0 1"]\n[Result "1-0"]\n[PlusRating "80"]\n\n1. Re2+ 1-0'} for i in range(3)]
            route.fulfill(status=200, content_type="application/json", body=json.dumps([{"day": "2026-12-19", "position_id": "T1000000", "strength": "2200", "games": gs,
                "positions": {"title": "Position 1", "difficulty": "beginner", "fen": "8/8/8/8/8/8/4k3/K3R3 w - - 0 1"}}])); return
        if "/rest/v1/rpc/heart_course" in u:   # v9.2 (set_my_course before)
            c = json.loads(route.request.post_data or "{}").get("p_course"); st["picked"].append(c); st["current"] = c
            route.fulfill(status=200, content_type="application/json", body=json.dumps({"hearted": True})); return
        route.fulfill(status=200, content_type="application/json", body="[]")
    page = open_page(browser, base, 390, 844); errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.route("**/*.supabase.co/**", supabase)
    try:
        page.evaluate("""() => { localStorage.setItem("pe-auth", JSON.stringify({access_token: "t.e30.x", refresh_token: "r1",
            expires_at: Math.floor(Date.now() / 1000) + 3600, email: "t@example.com", id: "u1"}));
            localStorage.setItem("pe-howto", "1"); }""")
        page.reload(); page.wait_for_function("typeof PE !== 'undefined'", timeout=10000); page.wait_for_timeout(500)
        page.click("#st-alt"); page.wait_for_selector("#pick-grid .rec-done .crs-l", timeout=8000)
        done = page.inner_text("#pick-grid .rec-done")
        page.screenshot(path=str(OUT / "v6.16-tile-done.png"))
        record("All today’s recommended positions completed" in done and "King and pawn beginner" in done and "Well played today!" in done and "mastered of" not in done,   # v7.3
               name + ": the Recommended tile stays when today's are done, with the course line", done.replace("\n", " | ")[:160])
        page.click("#pick-grid .rec-done .crs-l"); page.wait_for_selector("#course.show .crs-row", timeout=8000)
        first = page.inner_text("#crs-name"), page.locator("#course .crs-row").count(), page.inner_text("#crs-meta"), page.inner_text("#crs-prog")
        page.screenshot(path=str(OUT / "v6.16-my-course.png"))
        page.click("#crs-all"); page.wait_for_timeout(100)
        n_all = page.locator("#course .crs-row").count()
        nowon = page.locator("#course .crs-w").count() == 0 and "% WON" not in page.inner_text("#crs-tab")   # v7.0
        record(first[0] == "King and pawn beginner" and first[1] == 12 and n_all == 14 and "14 positions" in first[2] and "9 games" in first[2]
               and "2 mastered of 14" in first[3] and nowon,
               name + ": My course: the course, its progress, the first 12 positions, then Show all", f"{first[:3]} all {n_all}")
        page.click('#course [data-row="T1000000"]'); page.wait_for_timeout(100)
        det = page.inner_text("#course .crs-r.open .crs-det").strip() if page.locator("#course .crs-r.open").count() else ""
        board = page.locator("#course .crs-r.open .crs-bd i").count()   # v6.18: the board and Play, no text
        # v7.1: your games at the position under the board; one opens its review over My course, back returns with the row open
        try: page.wait_for_selector("#course .crs-r.open .crs-games .row.gl", timeout=6000)
        except Exception: pass
        glines = page.locator("#course .crs-r.open .crs-games .row.gl").count()
        gtext = page.inner_text("#course .crs-r.open .crs-games") if glines else ""
        drawer = page.evaluate("(() => { const d = document.querySelector('#course .crs-drawer'); return d ? [getComputedStyle(d).backgroundColor, !!d.querySelector('.crs-glab')] : null; })()")
        record(bool(drawer) and drawer[0] not in ("rgba(0, 0, 0, 0)", "transparent") and drawer[1], "v8.1: My course: the open position sits in a tinted drawer with a YOUR GAMES label", str(drawer))
        rev = back_open = False
        if glines:
            page.click("#course .crs-r.open .crs-games .row.gl"); page.wait_for_timeout(1500)
            rev = page.is_visible("#reports") and page.is_visible("#game-v")
            page.click("#g-back"); page.wait_for_timeout(1500)
            back_open = not page.is_visible("#reports") and page.is_visible("#course") and page.locator("#course .crs-r.open .crs-games").count() == 1
        record(glines == 3 and "Won · Checkmate" in gtext and "+80" in gtext and rev and back_open,
               name + ": My course's open row lists your games there; one opens the review, back returns with the row open (v7.1)", f"lines {glines}, review {rev}, back {back_open}, {gtext[:80]!r}")
        sizes = []
        for w in (390, 375):   # v8.4: the small board size, and Play beside it at the usual button height
            page.set_viewport_size({"width": w, "height": 844}); page.wait_for_timeout(100)
            sizes.append(page.evaluate("""() => { const q = s => document.querySelector('#course .crs-r.open ' + s).getBoundingClientRect(), b = q('.crs-bd'), p = q('.crs-info'), d = q('.crs-det');
                return [Math.round(b.width), Math.round(b.height), Math.round(p.height), Math.round(p.left - b.right), Math.round(d.right - p.right), Math.abs((p.top + p.bottom) - (b.top + b.bottom)) < 2]; }"""))
        page.set_viewport_size({"width": 390, "height": 844})
        record(sizes == [[156, 156, 156, 12, 12, True]] * 2, "v8.4: My course: the open board is 156px, with its details (v9.7) filling the space beside it", str(sizes))
        minus = page.get_attribute("#course .crs-r.open .crs-op", "aria-expanded") == "true" and "hide" in page.get_attribute("#course .crs-r.open .crs-op", "aria-label")   # v9.2: the row itself
        page.screenshot(path=str(OUT / "v6.18-course-row.png"))
        gone = page.locator("#crs-chg").count() == 0; page.click("#crs-x"); page.wait_for_timeout(200)   # v9.1: on Courses, not Choose a course
        page.click("#pick-mc"); page.wait_for_selector("#pcs-rest .pc-card", timeout=5000); page.wait_for_timeout(400)
        cards = page.locator("#pcs .pc-card").count(); doing = page.inner_text('#pcs .pc-card:has(.pc-ht[aria-pressed="true"]) .pc-cn')
        page.click('#pcs [data-heart="rook-endings"]'); page.wait_for_timeout(500)
        now = page.locator('#pcs .pc-card:has(.pc-ht[aria-pressed="true"]) .pc-cn').all_inner_texts()[-1]
        page.keyboard.press("Escape"); page.wait_for_timeout(500); page.click("#pick-grid .crs-l"); page.wait_for_timeout(800)
        after = page.inner_text("#crs-name")
        record("Won" in det and "Best +score" in det and "Fastest win" in det and "Play" not in det and board == 64 and minus and gone and cards == 2 and doing == "King and pawn beginner" and st["picked"] == ["rook-endings"]
               and now == "Rook endings" and after == "Rook endings",
               name + ": a row shows the board and its details (v6.18, v9.7); a heart on Courses (v9.2) saves the course and the strip follows it",
               f"det {det!r}, board {board}, minus {minus}, cards {cards}, {doing} → {now}, picked {st['picked']}, after {after}")
        page.click('#course .crs-go[data-pid="T2000001"]'); page.wait_for_timeout(1500)
        played = not page.is_visible("#course") and not page.is_visible("#pick") and app(page, "G.chess.fen()") == rows[5]["fen"]
        known = app(page, "G.idOf(G.fen0)") if played else None
        record(played and known == "T2000001", name + ": Play on My course starts the position, known as its training code so the try is saved to it (v6.17.1)", f"code {known}")
    except Exception as e:
        record(False, name + ": stopped with an error", " / ".join(str(e).splitlines()[:4])[:400])
    record(not errors, name + ": no errors", "; ".join(errors[:3]))
    page.context.close()


# v7.2: leaving part-way puts the streak up signed out too (streak screen, then Home); the "Leave this
# game?" box says draw or loss and the saved try matches it; the share text's plain + and shield line


# v8.0: player courses: Add to course on tiles (not another player's position), a new course from the sheet,
# My courses, the editor (order, Add positions, Share at 4, Players with a filter), the ?c= page (Do this
# course, then Share / Not now with neither picked), signed out, an unshared link, Choose a course's sections
def v80_checks(browser, base):
    import json
    name = "v8.0"
    F = ["8/8/4k3/8/4P3/4K3/8/8 w - - 0 1", "8/8/8/8/8/2k5/8/K1R5 w - - 0 1", "8/8/8/3k4/8/8/3K4/3Q4 w - - 0 1",
         "6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1", "8/5k2/8/4PK2/8/8/r7/7R w - - 0 1"]
    favs = [("U1000001", F[0], "My pawn ending", True, "beginner"), ("D1000002", F[1], "Rook mate", False, "beginner"),
            ("T1000003", F[2], "Queen mate", False, "beginner"), ("D1000004", F[3], "Back-rank mate", False, "intermediate"),
            ("U1000005", F[4], "Someone else's", False, "master")]
    db = {"courses": {}, "calls": [], "current": "kp-beginner"}
    def pos(i): return {"id": i[0], "fen": i[1], "title": i[2], "difficulty": i[4], "tries": 0, "wins": 0, "wins_in_row": 0}
    def course_json(c, mine=True):
        return dict(c, mine=mine, doing=db["current"] == c["id"], saved=False, share=False, level="beginner",
                    positions=[pos(next(f for f in favs if f[0] == x)) for x in c["ids"]])
    def mine_list():
        return [dict(id=c["id"], name=c["name"], description=c.get("description"), by="Rob", status=c["status"], level="beginner",
                     positions=len(c["ids"]), fens=[next(f for f in favs if f[0] == x)[1] for x in c["ids"]], ids=c["ids"], official=c.get("official", False),
                     doing=3 if c["status"] == "shared" else 0, sharing=1 if c["status"] == "shared" else 0) for c in db["courses"].values()]
    def ok(route, body): route.fulfill(status=200, content_type="application/json", body=json.dumps(body))
    def supabase(route):
        u = route.request.url
        try: a = json.loads(route.request.post_data or "{}")
        except Exception: a = {}
        fn = u.split("/rest/v1/rpc/")[1].split("?")[0] if "/rest/v1/rpc/" in u else None
        if fn: db["calls"].append((fn, a))
        if "/rest/v1/favourites" in u:
            return ok(route, [{"position_id": f[0], "created_at": "2026-12-1%dT10:00:00Z" % k, "removed_at": None,
                               "positions": {"id": f[0], "fen": f[1], "title": f[2], "is_mine": f[3], "difficulty": f[4], "created_at": None, "endgame_category": "pawn"}}
                              for k, f in enumerate(favs)])
        if fn == "my_player_courses": return ok(route, mine_list())
        if fn == "save_player_course":
            cid = a.get("p_id") or "C%07d" % (1000000 + len(db["courses"]))
            c = db["courses"].setdefault(cid, {"id": cid, "ids": [], "status": "draft", "by": "Rob"})
            c["name"] = a["p_name"]; c["description"] = a.get("p_description")
            return ok(route, cid)
        if fn == "add_to_course":
            c = db["courses"][a["p_id"]]
            if a["p_position"] == "U1000005":
                return route.fulfill(status=400, content_type="application/json", body=json.dumps({"message": "That position can't go in a course"}))
            if a.get("p_add", True):
                if a["p_position"] not in c["ids"]: c["ids"].append(a["p_position"])
            elif a["p_position"] in c["ids"]: c["ids"].remove(a["p_position"])
            return ok(route, len(c["ids"]))
        if fn == "set_course_positions": db["courses"][a["p_id"]]["ids"] = list(a["p_positions"]); return ok(route, len(a["p_positions"]))
        if fn == "share_player_course":
            c = db["courses"][a["p_id"]]
            if a["p_share"] and len(c["ids"]) < 4:
                return route.fulfill(status=400, content_type="application/json", body=json.dumps({"message": "A course needs at least 4 positions to share"}))
            c["status"] = "shared" if a["p_share"] else "draft"; return ok(route, c["status"])
        if fn == "course_players":
            return ok(route, {"players": [{"name": "KnightOwl_12", "avatar": None, "last": "2026-12-19", "positions": [{"id": x, "tries": 3, "wins": 2, "stage": 1} for x in db["courses"][a["p_code"]]["ids"]]},
                                          {"name": "PawnStorm", "avatar": None, "last": None, "positions": [{"id": x, "tries": 0, "wins": 0, "stage": 4} for x in db["courses"][a["p_code"]]["ids"]]}], "others": 2})
        if fn == "player_course":
            code = a["p_code"]
            if code == "C9999999": return ok(route, {"status": "unshared"})
            if code in db["courses"]: return ok(route, course_json(db["courses"][code]))
            return ok(route, dict(id=code, name="Rook endings for juniors", description="Lucena and Philidor.", by="Rob", status="shared", mine=False,
                                  doing=db["current"] == code, saved=False, share=False, level="intermediate", positions=[pos(favs[1]), pos(favs[3])]))
        if fn == "heart_course": db["current"] = a["p_course"] if a["p_on"] else "kp-beginner"; return ok(route, {"hearted": a["p_on"]})
        if fn == "set_course_sharing": return ok(route, a["p_share"])
        if fn == "my_courses":
            return ok(route, {"current": db["current"], "courses": [
                {"id": "kp-beginner", "name": "King and pawn", "description": "", "status": "live", "kind": "official", "level": "beginner", "positions": 5, "stages": [0, 0, 0, 0, 5]},
                {"id": "C7000001", "name": "Rook endings for juniors", "description": "", "status": "shared", "kind": "player", "mine": False, "by": "Rob", "share": False,
                 "level": "intermediate", "positions": 2, "stages": [0, 0, 0, 0, 2]}]
                + [{"id": c["id"], "name": c["name"], "description": "", "status": c["status"], "kind": "player", "mine": True, "by": "Rob", "share": False,
                    "level": "beginner", "positions": len(c["ids"]), "stages": [0, 0, 0, 0, len(c["ids"])]} for c in db["courses"].values()]})
        return ok(route, [])
    page = open_page(browser, base, 390, 844); errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.route("**/*.supabase.co/**", supabase)
    try:
        page.evaluate("""() => { localStorage.setItem("pe-auth", JSON.stringify({access_token: "t.e30.x", refresh_token: "r1",
            expires_at: Math.floor(Date.now() / 1000) + 3600, email: "t@example.com", id: "u1"}));
            localStorage.setItem("pe-howto", "1"); localStorage.setItem("pe-name-asked", "1"); localStorage.setItem("pe-pname", "Rob_B"); }""")
        page.reload(); page.wait_for_function("typeof PE !== 'undefined'", timeout=10000); page.wait_for_timeout(500)
        page.click("#st-alt"); page.wait_for_timeout(900);
        none_yet = page.inner_text("#pick-mc").strip()
        record(page.is_visible("#pick-mc") and page.locator("#pick-arch-b").count() == 0, name + ": Courses: All courses; no saved positions (v10.5.1)")
        page.evaluate("import('./js/pcourses.js').then(m => m.openAddToCourse({id: 'D1000002', title: 'Daily', mine: false}))"); page.wait_for_selector("#pcadd:not([hidden])", timeout=5000)
        page.fill("#pcadd-name", "Club drills"); page.click("#pcadd-create"); page.wait_for_selector("#pcadd-list .pc-tick.on", timeout=5000)
        made = page.inner_text("#pcadd-list")
        page.screenshot(path=str(OUT / "v8.0-add-to-course.png"))
        cid = next(iter(db["courses"]))
        record("Club drills" in made and db["courses"][cid]["ids"] == ["D1000002"], name + ": Add to course: a new course made from the sheet, with the position ticked", f"{made!r} {db['courses']}")
        page.click("#pcadd-done")
        page.click("#pick-mc"); page.wait_for_selector("#pcs-list .pc-card", timeout=5000)
        card = page.inner_text("#pcs-list")
        record("Club drills" in card and "Private" in card and "Draft" not in card and page.locator("#pcs-mine [data-share].off").count() == 1, name + ": My courses: the course, Private (v8.1), Share greyed out (v9.2)", card)
        page.click("#pcs-list [data-open]"); page.wait_for_selector("#pce-list .pc-erow", timeout=5000)
        page.click("#pce-add"); page.wait_for_selector("#pcn.show [data-pick]", timeout=3000)   # v9.1: Add a position, a page of its own
        cands = page.eval_on_selector_all("#pcn [data-pick]", "e => e.map(x => x.dataset.pick)")
        for i in ["U1000001", "T1000003", "D1000004"]:
            page.click('#pcn [data-pick="%s"]' % i); page.wait_for_timeout(350)
        page.click("#pcn-x"); page.wait_for_selector("#pce-list .pc-erow:nth-child(4)", timeout=5000); page.wait_for_timeout(200)
        page.click('#pce-list [data-down="0"]'); page.wait_for_timeout(300)
        order = db["courses"][cid]["ids"]
        go = page.locator("#pce-go")
        record("U1000005" not in cands and order == ["U1000001", "D1000002", "T1000003", "D1000004"] and go.is_enabled(),
               name + ": editor: Add positions (never another player's), order with up/down, Share once there are 4", f"cands {cands}, order {order}")
        # v8.1: 96px boards; × above the arrows in one column; a pencil on your own position only
        lay = page.evaluate("""() => { const r = document.querySelectorAll('#pce-list .pc-erow')[1], b = r.querySelector('.pc-eb').getBoundingClientRect(),
            x = r.querySelector('[data-rm]').getBoundingClientRect(), u = r.querySelector('[data-up]').getBoundingClientRect();
            return [Math.round(b.width), x.bottom <= u.top + 1, Math.abs((x.left + x.right) / 2 - (u.left + u.right) / 2) < 3,
                    document.querySelectorAll('#pce-list .pc-pen').length, !!document.querySelector('#pce-list .pc-erow .pc-pen')]; }""")
        page.click('#pce-list [data-big="1"]'); page.wait_for_selector("#pcbig:not([hidden])", timeout=3000)
        big = [page.inner_text("#pcbig-t"), page.inner_text("#pcbig-s")]
        page.click("#pcbig-next"); page.wait_for_timeout(150)
        big.append(page.inner_text("#pcbig-s")); page.click("#pcbig-x"); page.wait_for_timeout(150)
        record(lay[0] == 156 and lay[1] and lay[2] and lay[3] == 1 and "Rook mate" in big[0] and "position 2 of 4" in big[1] and "position 3 of 4" in big[2],
               "v8.1/v8.2: editor: 156px boards, × above the arrows in one column, a pencil only on your own position; a daily board opens full size with Next", f"{lay} {big}")
        page.click('#pce-list [data-big="0"]'); page.wait_for_selector("#edit.show", timeout=3000); page.wait_for_timeout(200)
        locked = page.evaluate("document.querySelector('#edit').classList.contains('ed-locked')")
        before = page.evaluate("document.querySelector('#ed-fen').value")
        page.click('#ed-board [data-sq="a1"]'); page.wait_for_timeout(150)
        after = page.evaluate("document.querySelector('#ed-fen').value"); msg = page.inner_text("#ed-msg"); code = page.inner_text("#ed-code")
        page.click("#ed-x"); page.wait_for_selector("#pce.show", timeout=3000)
        record(locked and before == after and "keep their pieces" in msg and code == "Position U1000001" and page.is_hidden("#edit.show"),
               "v8.1: your own position opens Set up a position with its pieces locked and \"Position U1000001\"; Back returns to the course editor", f"{locked} {msg!r} {code!r}")
        page.click("#pce-x"); page.wait_for_selector("#pcs-list .pc-sb", timeout=5000); page.wait_for_timeout(200)
        nums = page.evaluate("""(() => { const n = document.querySelector('#pcs-list .pc-nm').getBoundingClientRect(), bb = document.querySelector('#pcs-list .pc-sbb').getBoundingClientRect();
            return [n.top >= bb.bottom - 1, Math.abs(n.left - bb.left) < 2]; })()""")
        record(nums == [True, True], "v8.2: My courses: each number sits just under its board (v9.2), at its left edge", str(nums))
        strip = page.evaluate("[document.querySelectorAll('#pcs-list .pc-sb').length, Math.round(document.querySelector('#pcs-list .pc-sbb').getBoundingClientRect().width), getComputedStyle(document.querySelector('#pcs-list .pc-strip')).overflowX]")
        shp = page.locator("#pcs-mine [data-share]").count()
        page.click("#pcs-mine [data-share]"); page.wait_for_timeout(200); page.click("#pcsh-go"); page.wait_for_timeout(500)   # v9.1: the share panel
        link = page.inner_text("#pcsh-box"); page.click("#pcsh-x"); page.wait_for_timeout(200)
        card2 = page.inner_text("#pcs-mine")
        record(strip == [5, 156, "auto"] and shp == 1 and db["courses"][cid]["status"] == "shared" and "Shared" in card2,
               "v8.1/v8.2: Courses: every board (and the +) 156px in a row that scrolls sideways; a Private course with 4 can be shared", f"{strip} {shp} {card2[:120]!r}")
        page.click("#pcs-list [data-players]"); page.wait_for_selector("#pcpl-list .pc-pl", timeout=5000); page.wait_for_timeout(200)   # v9.1: a page of its own
        pl = page.inner_text("#pcpl")
        page.fill("#pcpl-filter", "knight"); page.wait_for_timeout(150)
        filt = page.locator("#pcpl-list .pc-pl").count()
        page.click("#pcpl-list [data-pl]"); page.wait_for_timeout(150)
        det = page.locator("#pcpl-list .pc-pr").count()
        page.screenshot(path=str(OUT / "v8.0-editor.png"), full_page=True)
        record(db["courses"][cid]["status"] == "shared" and "KnightOwl_12" in pl and "2 players haven’t shared" in pl and filt == 1 and det == 4
               and "/?c=" + cid in link,
               name + ": shared: the link, Players listed with a filter and each position's detail, the rest counted", f"{pl!r}, filter {filt}, detail {det}")
        page.click("#pcpl-x"); page.keyboard.press("Escape"); page.wait_for_timeout(200)
        gap = page.evaluate("(() => { const p = document.querySelector('#pick-mc').getBoundingClientRect(), l = document.querySelector('#pick-grid').getBoundingClientRect(); return Math.round(l.top - p.bottom); })()")
        page.wait_for_timeout(300); some = page.inner_text("#pick-mc").strip()
        record(none_yet == "All courses ›" and some == "All courses ›", "v9.1: My endgames: Courses ›, with none made and after", f"{none_yet!r} {some!r}")
        # v8.3: no text box under 16px on any screen (an iPhone zooms the page in on a tap)
        small = page.evaluate("""() => [...document.querySelectorAll('input:not([type=checkbox]):not([type=radio]),textarea,select')].filter(e => parseFloat(getComputedStyle(e).fontSize) < 16).map(e => e.id || e.name)""")
        record(small == [], "v8.3: every box you type in or pick from has text of 16px or more", str(small))
        record(gap >= 8, "v8.1: My endgames: space under My courses", str(gap))
        # A shared course from someone else, by its link
        page.goto(base.split("?")[0] + "?c=C7000001"); page.wait_for_selector("#pcp-do", timeout=8000)
        top = page.inner_text("#pcp-body")
        page.click("#pcp-do"); page.wait_for_selector("#pcask:not([hidden])", timeout=5000)
        ask = page.inner_text("#pcask")
        yes, no = page.locator("#pcask-yes"), page.locator("#pcask-no")
        same = page.evaluate("[getComputedStyle(document.querySelector('#pcask-yes')).backgroundColor, getComputedStyle(document.querySelector('#pcask-no')).backgroundColor]")
        page.screenshot(path=str(OUT / "v8.0-share-ask.png"))
        no.click(); page.wait_for_timeout(300)
        sh = [c for c in db["calls"] if c[0] == "set_course_sharing"]
        record("by Rob" in top and db["current"] == "C7000001" and "Share your progress?" in ask and "With Rob" in ask and "is now in Courses" in ask
               and same[0] == same[1] and sh and sh[-1][1].get("p_share") is False and page.is_hidden("#pcask"),
               name + ": ?c= page: Add to My endgames (v9.2: the heart) adds it, then Share / Not now (alike, neither picked); Not now saves no sharing", f"{ask!r} {same} {sh}")
        page.click("#pcp-x"); page.wait_for_timeout(200)
        page.click("#st-alt"); page.wait_for_selector("#pick-grid .crs-l", timeout=8000)
        page.click("#pick-grid .crs-l"); page.wait_for_selector("#course.show", timeout=5000); page.wait_for_timeout(500)
        mc = page.inner_text("#crs-pc")
        page.click("#crs-x"); page.wait_for_timeout(200); page.click("#pick-mc"); page.wait_for_selector("#pcs-rest .pc-card", timeout=5000); page.wait_for_timeout(500)
        secs = page.inner_text("#pcs-list")
        order = [secs.find(x) for x in ("MY COURSES", "Club drills", "SHARED WITH ME", "Pro keeps every shared course", "playendgames+ COURSES", "King and pawn")]
        record("by Rob" in mc and "Share" in mc and -1 not in order and order == sorted(order) and "YOUR " not in secs,
               name + ": My course says who made it and the share switch; Courses (v9.1) has My courses, Shared with me, then playendgames+", f"{mc!r} / {order} {secs[:200]!r}")
        page.click('#pcs [data-heart="%s"]' % cid); page.wait_for_timeout(500); page.keyboard.press("Escape"); page.wait_for_timeout(300); page.click("#pick-grid .crs-l"); page.wait_for_timeout(600)
        own = [page.inner_text("#crs-name"), page.is_hidden("#crs-pc"), "Edit course" not in page.inner_text("#course"), page.locator("#crs-chg").count() == 0]
        page.screenshot(path=str(OUT / "v8.3-my-course.png"))
        record(own == ["Club drills", True, True, True], "v8.3: My course on your own has no Your course line or Edit course; no Change course (v9.1)", str(own))
    except Exception as e:
        record(False, name + ": stopped with an error", " / ".join(str(e).splitlines()[:4])[:400])
    record(not errors, name + ": no errors", "; ".join(errors[:3]))
    # Signed out: the page opens, Do this course asks to sign in; an unshared link says so
    db["current"] = "kp-beginner"
    page = open_page(browser, base, 390, 844); errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.route("**/*.supabase.co/**", supabase)
    try:
        page.goto(base.split("?")[0] + "?c=C7000001"); page.wait_for_selector("#pcp-do", timeout=8000)
        page.click("#pcp-do"); page.wait_for_timeout(200)
        out1 = page.inner_text("#pcp-msg")
        page.goto(base.split("?")[0] + "?c=C9999999"); page.wait_for_selector("#pcp.show", timeout=8000); page.wait_for_timeout(600)
        out2 = page.inner_text("#pcp-body")
        record("Sign in" in out1 and "no longer shared" in out2, name + ": signed out: Do this course asks to sign in; an unshared course's link says so", f"{out1!r} {out2!r}")
    except Exception as e:
        record(False, name + ": signed out: stopped with an error", str(e).splitlines()[0][:200])
    record(not errors, name + ": signed out: no errors", "; ".join(errors[:3]))

# v7.3: the Recommended tile: a ▶ on the board, "1 of 3 today" in place of the title, the course strip
# as a button ("MY TRAINING", up to two lines, no "mastered of"); the finished tile's "Well played today!"
# is checked in v6.16; the About screen's new paragraph.
def v73_checks(browser, base):
    import json
    name = "v7.3"
    longname = "Rook and pawn against rook: Lucena and Philidor positions for club players"
    rec = [{"id": "T1000000", "fen": "7k/5Q2/6K1/8/8/8/8/8 w - - 0 1", "title": "Queen mate", "theme": "Basic mates", "tip": None,
            "difficulty": "beginner", "due_on": "2026-12-20", "is_new": True, "tries": 0, "wins": 0, "wins_in_row": 0, "best": None}]
    def supabase(route):
        u = route.request.url
        if "/rest/v1/rpc/my_recommended_count" in u:
            route.fulfill(status=200, content_type="application/json", body=json.dumps([{"played": 1, "due_left": 2}])); return
        if "/rest/v1/rpc/my_recommended" in u: route.fulfill(status=200, content_type="application/json", body=json.dumps(rec)); return
        if "/rest/v1/rpc/my_courses" in u:
            route.fulfill(status=200, content_type="application/json", body=json.dumps({"current": "c1", "courses": [{"id": "c1", "name": longname,
                "description": "", "status": "live", "level": "master", "positions": 5, "stages": [1, 0, 1, 0, 3]}]})); return
        route.fulfill(status=200, content_type="application/json", body="[]")
    page = open_page(browser, base, 390, 844); errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.route("**/*.supabase.co/**", supabase)
    try:
        page.evaluate("""() => { localStorage.setItem("pe-auth", JSON.stringify({access_token: "t.e30.x", refresh_token: "r1",
            expires_at: Math.floor(Date.now() / 1000) + 3600, email: "t@example.com", id: "u1"}));
            localStorage.setItem("pe-howto", "1"); localStorage.setItem("pe-name-asked", "1"); }""")
        page.reload(); page.wait_for_function("typeof PE !== 'undefined'", timeout=10000); page.wait_for_timeout(500)
        page.click("#st-alt"); page.wait_for_selector("#pick-grid .pk.rec .crs-l .crs-k", timeout=8000); page.wait_for_timeout(300)
        t = "#pick-grid .pk.rec"
        play = page.is_visible(t + " .rec-play")
        under = page.inner_text(t + " .rec-n").strip()
        strip = page.inner_text(t + " .crs-l")
        lines = page.evaluate("""(() => { const n = document.querySelector('#pick-grid .pk.rec .crs-l .crs-n');
            return Math.round(n.getBoundingClientRect().height / parseFloat(getComputedStyle(n).lineHeight)); })()""")
        page.screenshot(path=str(OUT / "v7.3-tile.png"))
        record(play and under == "2 of 3 today" and page.locator(t + " .nm").count() == 0 and "MY COURSE" in strip
               and "mastered of" not in strip and page.locator(t + " .crs-lv").count() == 0 and lines <= 2,
               name + ": Recommended tile: ▶ on the board, \"2 of 3 today\" with no title, the strip says MY COURSE (v8.2), no mastered line or level pill, name up to 2 lines",
               f"play {play}, under {under!r}, strip {strip!r}, lines {lines}")
        page.click(t + " .crs-l"); page.wait_for_timeout(600)
        opened = page.is_visible("#course")
        if opened:
            page.click("#crs-x"); page.wait_for_timeout(400)
        page.wait_for_selector(t + " .rec-bd", state="visible", timeout=8000)
        page.click(t + " .rec-bd"); page.wait_for_timeout(1200)
        started = app(page, "G.chess.fen()") == rec[0]["fen"]
        record(opened and started, name + ": the strip opens My course; tapping the board starts the game", f"course {opened}, game {started}")
        about = page.evaluate("document.querySelector('#about .ht-l p').textContent")
        record(about.startswith("Endgames are won at the board, not from memory.") and "On playendgames+ you play" in about and "Load any position" not in about,
               name + ": About opens with the new text", about[:80])
    except Exception as e:
        record(False, name + ": stopped with an error", " / ".join(str(e).splitlines()[:4])[:400])
    record(not errors, name + ": no errors", "; ".join(errors[:3]))

def v72_checks(browser, url):
    import datetime, json
    name = "v7.2"
    y = (datetime.date.today() - datetime.timedelta(days=1)).isoformat()
    plays = []
    fen = "7k/5Q2/6K1/8/8/8/8/8 w - - 0 1"
    def supabase(route):
        u = route.request.url
        if "/rest/v1/rpc/shared_position" in u:
            route.fulfill(status=200, content_type="application/json", body=json.dumps([{"id": "D7777777", "fen": fen, "title": "Fri 4 Dec 2026"}])); return
        if "/rest/v1/rpc/record_anon_play" in u:
            plays.append(json.loads(route.request.post_data or "{}")); route.fulfill(status=204, body=""); return
        route.fulfill(status=200, content_type="application/json", body="[]")
    ctx = browser.new_context(viewport={"width": 390, "height": 844})
    page = ctx.new_page(); page.errors = []
    page.on("pageerror", lambda e: page.errors.append(str(e) + " @ " + (e.stack or "")[:300]))
    ctx.route("**/stockfish-*", lambda route: route.abort())
    ctx.route("**/*.supabase.co/**", supabase)
    ctx.add_init_script('if (!sessionStorage.getItem("s")) { sessionStorage.setItem("s", "1"); localStorage.setItem("pe-howto", "1"); localStorage.setItem("pe-name-asked", "1"); localStorage.setItem("pe-streak", ' + json.dumps(json.dumps({"n": 3, "last": y})) + '); }')
    def start():
        page.goto(url + "?p=D7777777"); page.wait_for_function("typeof PE !== 'undefined'", timeout=10000); page.wait_for_timeout(1500)
        page.click('[data-sq="f7"]'); page.wait_for_timeout(150); page.click('[data-sq="e7"]'); page.wait_for_timeout(1500)
    try:
        start()
        page.click("#home"); page.wait_for_timeout(300)
        app(page, "(G.evs = [0.4, 0.2], 0)"); page.wait_for_timeout(400)
        w_draw = page.inner_text("#rsc .sl-s").strip()
        app(page, "(G.evs = [0.4, -1.5], 0)"); page.wait_for_timeout(400)
        w_loss = page.inner_text("#rsc .sl-s").strip()
        app(page, "(G.evs = [], 0)"); page.wait_for_timeout(400)
        w_none = page.inner_text("#rsc .sl-s").strip()
        app(page, "(G.evs = [0.4, 0, 0], 0)"); page.wait_for_timeout(400)
        w_level = page.inner_text("#rsc .sl-s").strip()
        record(w_draw == "It counts as a draw." and w_loss == "It counts as a loss." and w_none == "It counts as a loss." and w_level == "It counts as a draw.",
               name + ": the Leave box says draw at 0.00 or better, loss when behind or with no evaluation, and updates while open",
               f"{w_draw!r} {w_loss!r} {w_none!r} {w_level!r}")
        said1 = page.evaluate("() => { const t = document.querySelector('#rsc .sl-s').textContent.trim(); document.querySelector('#rsc-y').click(); return t; }"); page.wait_for_timeout(1300)
        stk = page.is_visible("#streak") and page.inner_text("#stk-n").strip() == "4" and page.inner_text("#stk-x").strip() == "Close"
        for _ in range(15):
            if plays: break
            page.wait_for_timeout(200)
        saved = plays[-1].get("p_result") if plays else None
        page.mouse.click(60, 780); page.wait_for_timeout(1300)
        home = not page.is_visible("#streak") and page.is_visible("#st-play")
        streak = json.loads(page.evaluate("localStorage.getItem('pe-streak')") or "{}").get("n")
        record(stk and home and streak == 4 and saved == {"It counts as a draw.": "draw", "It counts as a loss.": "loss"}.get(said1),
               name + ": leaving part-way signed out puts the streak up: streak screen, a tap goes Home; the try saved as the box said",
               f"streak screen {stk}, home {home}, streak {streak}, said {said1!r}, saved {saved}")
        start()
        page.click("#home"); page.wait_for_timeout(300)
        app(page, "(G.evs = [0.4, -2], 0)"); page.wait_for_timeout(400)
        n = len(plays)
        said = page.evaluate("() => { const t = document.querySelector('#rsc .sl-s').textContent.trim(); document.querySelector('#rsc-y').click(); return t; }"); page.wait_for_timeout(1300)
        for _ in range(15):
            if len(plays) > n: break
            page.wait_for_timeout(200)
        again = not page.is_visible("#streak") and page.is_visible("#st-play")
        saved2 = plays[-1].get("p_result") if len(plays) > n else None
        record(again and saved2 == {"It counts as a draw.": "draw", "It counts as a loss.": "loss"}.get(said),
               name + ": a second leave the same day goes straight Home; the try saved as the box said",
               f"home {again}, said {said!r}, saved {saved2}")
        # Share text: a plain + and the daily wins shield (signed in: G.dw)
        page.click("#st-alt"); page.wait_for_timeout(300)
        mate_in_one(page)
        page.click('[data-sq="a1"]'); page.wait_for_timeout(150); page.click('[data-sq="a8"]'); page.wait_for_timeout(2500)
        t12 = app(page, "(G.dw = {n: 12, last: null}, shareText())")
        t4 = app(page, "(G.dw = {n: 4, last: null}, shareText())")
        t0 = app(page, "(G.dw = null, shareText())")
        l12 = t12.split("\r\n")
        record("➕" not in t12 and "🛡️10+" in l12 and l12[-2] == "🛡️10+" and "🛡" not in t4 and "🛡" not in t0 and (len(l12) < 4 or l12[1].startswith("My +score ")),
               name + ": share text uses a plain +, a 🛡️10+ line with 12 daily wins, none under 5", repr(t12)[:160])
    except Exception as e:
        record(False, name + " stopped with an error", str(e).splitlines()[0][:200])
    errs = real_errors(page)
    record(not errs, name + ": no errors in the page", "; ".join(errs[:3]))
    ctx.close()


# v8.4: pieces slide from square to square in the game review, Watch a solution and the Watch pill;
# "Mate in 5" sits in the middle of its pill. The game has an en passant capture, both castlings, a
# promotion with a capture and an ordinary capture.
SLIDE_PGN = '[Result "1-0"]\n[FEN "r3k2r/1P6/8/3pP3/8/8/8/R3K2R w KQkq d6 0 1"]\n[Difficulty "Master"]\n[PlusRating "80"]\n\n1. exd6 {[%eval 8.9]} O-O {[%eval #5]} 2. bxa8=Q Rxa8 3. O-O-O Kf8 1-0'
def v84_checks(browser, base_url):
    import datetime, json
    name = "v8.4"
    base = base_url.rsplit("/", 1)[0] + "/"
    day = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d")
    fen = "r3k2r/1P6/8/3pP3/8/8/8/R3K2R w KQkq d6 0 1"
    rows = json.dumps([{"day": day, "position_id": "D5412935", "strength": "2200",
                        "games": [{"try": 1, "played_at": day + "T00:01:00Z", "result": "1-0", "termination": "Checkmate", "pgn": SLIDE_PGN}],
                        "positions": {"title": "Slides", "difficulty": "master", "fen": fen}}])
    def sb(r):
        u = r.request.url
        if "/rest/v1/positions" in u: r.abort()
        elif "/rest/v1/results" in u and "games" in u: r.fulfill(status=200, content_type="application/json", body=rows)
        else: r.fulfill(status=200, content_type="application/json", body="[]")
    for reduced in (False, True):
        ctx = browser.new_context(viewport={"width": 390, "height": 844}, reduced_motion="reduce" if reduced else "no-preference")
        page = ctx.new_page(); page.errors = []
        page.on("pageerror", lambda e: page.errors.append(str(e) + " @ " + (e.stack or "")[:300]))
        page.route("**/*.supabase.co/**", sb)
        page.add_init_script("""try { localStorage.setItem('pe-howto', '1'); localStorage.setItem('pe-name-asked', '1');
            localStorage.setItem('pe-auth', JSON.stringify({access_token: 't.e30.x', refresh_token: 'r1', expires_at: Math.floor(Date.now() / 1000) + 3600, email: 't@example.com', id: 'u1'})); } catch (e) {}
            // every piece that starts sliding: the board, the square it ends on, and the pieces on the board then
            const _an = Element.prototype.animate; window.__sl = [];
            Element.prototype.animate = function(k, o) { const b = this.tagName === 'IMG' && this.closest('#g-board, #board');
              if (b) window.__sl.push([b.id, [...b.children].indexOf(this.parentElement)]); return _an.call(this, k, o); };""")
        try:
            page.goto(base + "#my-games"); page.wait_for_selector("#er-tab .crs-r", timeout=8000); page.click("#er-tab .crs-op"); page.wait_for_selector("#er-tab .gl")
            page.locator("#er-tab .gl").first.click(); page.wait_for_timeout(1200)
            # Steps the review on and back; after each, one piece at most on a square and the board as the game has it
            res = page.evaluate("""async ({fen, reduced}) => {
              const q = s => document.querySelector(s), wait = ms => new Promise(r => setTimeout(r, ms)), P = (await import('./js/pieces.js')).PIMG, bad = [];
              const c = new Chess(fen), sans = ['exd6', 'O-O', 'bxa8=Q', 'Rxa8', 'O-O-O', 'Kf8'], fens = [c.fen()]; sans.forEach(s => { c.move(s); fens.push(c.fen()); });
              const want = f => { const d = new Chess(f), o = []; for (let r = 8; r; r--) for (const x of 'abcdefgh') { const p = d.get(x + r); o.push(p ? p.color + p.type : ''); } return o.join(); };
              const has = () => [...q('#g-board').children].map(i => [...i.querySelectorAll('img')].map(m => Object.keys(P).find(k => P[k] === m.getAttribute('src'))).join('+')).join();
              const n = () => window.__sl.splice(0).length, slides = [], extra = [];
              const y = q('.steps').getBoundingClientRect().top; let still = true;
              n();
              for (let i = 1; i <= 6; i++) { q('#s-fwd').click(); slides.push(n()); extra.push(q('#g-board').querySelectorAll('.slide-cap').length); still = still && q('.steps').getBoundingClientRect().top === y; await wait(320); if (has() !== want(fens[i])) bad.push('on ' + i + ' ' + has()); }
              const back = [];
              for (let i = 5; i >= 0; i--) { q('#s-back').click(); back.push(n()); await wait(320); if (has() !== want(fens[i])) bad.push('back ' + i); }
              for (let i = 0; i < 5; i++) q('#s-fwd').click();   // quick taps
              if (q('#g-board').querySelectorAll('.slide-cap').length || q('#g-moves [aria-current=true]').dataset.ply !== '5') bad.push('quick');
              await wait(320); if (has() !== want(fens[5])) bad.push('quick end');
              n(); q('#s-start').click(); q('#s-end').click(); q('#g-moves [data-ply="2"]').click(); const jumps = n();
              q('#g-moves [data-ply="3"]').click(); const next = n(); await wait(320);
              // the words in the middle of their pill
              const mid = []; for (const p of [1, 2]) { q('#g-moves [data-ply="' + p + '"]').click(); const e = q('#g-ev'), r = document.createRange(); r.selectNodeContents(e); const a = r.getBoundingClientRect(), b = e.getBoundingClientRect(); mid.push([e.textContent, Math.abs((a.top - b.top) - (b.bottom - a.bottom)) <= 2 /* the line's box; the letters are within 1px */, Math.abs((a.left - b.left) - (b.right - a.right)) <= 1]); }
              return {bad, slides, back, extra, jumps, next, mid, still}; }""", {"fen": fen, "reduced": reduced})
            if reduced:
                record(not res["bad"] and sum(res["slides"]) == 0 and sum(res["back"]) == 0 and sum(res["extra"]) == 0, name + ": no slides with Reduce Motion", str(res))
            else:
                record(not res["bad"] and res["slides"] == [1, 2, 1, 1, 2, 1] and res["back"] == [1, 2, 1, 1, 2, 1] and res["extra"] == [1, 0, 1, 1, 0, 0]
                       and res["jumps"] == 0 and res["next"] == 1 and res["still"],
                       name + ": the game review slides each move on and back (captures, castling, promotion), quick taps included; start, end and far moves jump", str(res))
                record([m[0] for m in res["mid"]] == ["+8.9", "Mate in 5"] and all(m[1] and m[2] for m in res["mid"]), name + ": Mate in … in the middle of its pill", str(res["mid"]))
                page.screenshot(path=str(OUT / "v8.4-review.png"))
                # The Watch pill: each move slides, then your position again (Watch a solution went in v8.9)
                page.goto(base); page.reload(); page.wait_for_function("typeof PE !== 'undefined'", timeout=10000); page.wait_for_timeout(1000)
                page.click("#st-play"); page.wait_for_timeout(1200)
                page.evaluate("f => import('./js/state.js').then(m => m.loadFen(f))", "4k3/8/8/8/8/8/4P3/4K3 w - - 0 1"); page.wait_for_timeout(500); page.evaluate("window.__sl = []")
                page.click("#watchp"); page.wait_for_function("window.__sl.length > 1", timeout=20000)
                page.click("#board .sq[data-sq='a1']"); page.wait_for_timeout(300)
                n = page.evaluate("window.__sl.length")
                back = app(page, "!G.peek && G.chess.fen()") == "4k3/8/8/8/8/8/4P3/4K3 w - - 0 1" and page.locator("#board img.pc").count() == 3 and n == page.evaluate("window.__sl.length")
                page.evaluate("window.__sl = []"); page.click("#board .sq[data-sq='e1']"); page.click("#board .sq[data-sq='d2']"); page.wait_for_function("PE.G.chess.history().length > 1", timeout=25000); page.wait_for_timeout(300)
                own = raw = page.evaluate("window.__sl.map(x => x[1])"); mine = own.count(51)   # d2 is child 51; e4 would throw the win away, and Black's reply would be held
                own = (own == [] if reduced else mine >= 1 and any(i != 51 for i in own))
                record(back and own,
                       name + ": the Watch pill slides; so do your own moves and Black's replies (v9.4)", f"back {back}, own {own} {raw}")
        except Exception as e:
            record(False, name + ": the slides stopped with an error", str(e).splitlines()[0][:300])
        record(not page.errors, name + ": no errors in the page", "; ".join(page.errors[:3]))
        ctx.close()


def v85_checks(browser, base_url):
    """v8.5: not rated yet first; Set up a position's Play, Save, heart and Add to course, with My endgames right on
    going back; saved positions, Share, Add to course and the pencil in the archive; the play triangle; Copy PGN."""
    import json, datetime
    name = "v8.5"; base = base_url.rsplit("/", 1)[0] + "/"
    NEW, OTHER, SLOW = "7k/8/8/8/8/8/8/1Q2K3 w - - 0 1", "7k/8/8/8/8/8/8/1R2K3 w - - 0 1", "7k/8/8/8/8/8/8/2Q1K3 w - - 0 1"
    def row(i, fen, title, mine=True, level=None, added="2026-12-01T10:00:00Z", removed=None):
        return {"position_id": i, "created_at": added, "removed_at": removed,
                "positions": {"id": i, "fen": fen, "title": title, "is_mine": mine, "difficulty": level, "created_at": added, "endgame_category": "queen"}}
    def run(acct, has_fn=True):
        db = {"sent": [], "slow": 0, "favs": [
            row("U1000001", "8/8/8/4k3/8/8/8/R3K3 w - - 0 1", "Unrated new", added="2026-12-09T10:00:00Z"),
            row("U1000002", "8/8/8/4k3/8/8/8/RR2K3 w - - 0 1", "Hard", level="grandmaster", added="2026-12-08T10:00:00Z"),
            row("U1000003", "8/8/8/4k3/8/8/8/Q3K3 w - - 0 1", "Unrated old", added="2026-12-07T10:00:00Z"),
            row("U1000004", "8/8/8/4k3/8/8/8/1NQ1K3 w - - 0 1", "Easy", level="beginner", added="2026-12-06T10:00:00Z"),
            row("U1000005", "8/8/8/4k3/8/8/8/3RK3 w - - 0 1", "Someone's", mine=False, level="beginner", removed="2026-12-14T09:00:00Z"),
            row("D1000006", "8/8/8/4k3/8/8/8/3QK3 w - - 0 1", "A daily", mine=False, level="beginner", removed="2026-12-13T09:00:00Z"),
            row("U1000007", "8/8/8/4k3/8/8/8/1B1QK3 w - - 0 1", "Mine once", level="beginner", removed="2026-12-12T09:00:00Z")]}
        def find(k, v): return next((f for f in db["favs"] if (f["position_id"] if k == "id" else f["positions"]["fen"]) == v), None)
        def sb(route):
            u, m = route.request.url, route.request.method
            ok = lambda b, st=200: route.fulfill(status=st, content_type="application/json", body=json.dumps(b))
            try: a = json.loads(route.request.post_data or "{}")
            except Exception: a = {}
            fn = u.split("/rpc/")[1].split("?")[0] if "/rpc/" in u else None
            if fn or m == "PATCH": db["sent"].append((fn or "PATCH " + u.split("id=eq.")[1][:8], a))
            if "/rest/v1/favourites" in u: return ok(sorted(db["favs"], key=lambda f: f["created_at"], reverse=True))
            if "/rest/v1/profiles" in u: return ok([{"account_type": acct, "first_name": "Rob"}])
            if fn == "save_position":
                if not has_fn: return ok({"message": "Could not find the function"}, 404)
                if a["p_fen"] == OTHER: return ok([{"id": "U9999999", "fen": OTHER, "title": "Theirs", "mine": False}])
                f = find("fen", a["p_fen"])
                if not f: f = row("U5555555", a["p_fen"], "Queen vs King", added="2026-12-21T19:00:00Z", removed="2026-12-21T19:00:00Z"); db["favs"].append(f)
                return ok([{"id": f["position_id"], "fen": a["p_fen"], "title": f["positions"]["title"], "mine": True}])
            if fn == "favourite_position":
                if db["slow"]: page.wait_for_timeout(0); import time; time.sleep(db["slow"])
                f = find("fen", a["p_fen"])
                if not f: f = row("U6666666", a["p_fen"], "Queen slow", added="2026-12-21T19:05:00Z"); db["favs"].append(f)
                f["removed_at"] = None
                return ok([{"id": f["position_id"], "fen": a["p_fen"], "title": f["positions"]["title"]}])
            if fn == "set_favourite":
                f = find("id", a["p_id"]); f["removed_at"] = None if a["p_on"] else "2026-12-21T19:10:00Z"; return ok(None)
            if fn == "my_player_courses": return ok([{"id": "C1000001", "name": "Drills", "status": "draft", "positions": 0, "ids": [], "fens": [], "doing": 0}])
            if fn == "add_to_course": return ok(1)
            if "/rest/v1/positions" in u and m == "PATCH":
                f = find("id", u.split("id=eq.")[1][:8]); f["positions"]["title"] = a.get("title") or f["positions"]["title"]
                return ok([{"id": f["position_id"], "title": f["positions"]["title"]}])
            if "/rest/v1/positions" in u and "select=tip" in u: return ok([{"tip": None}])
            return ok([])
        page = open_page(browser, base_url, 390, 844)
        page.route("**/*.supabase.co/**", sb)
        page.evaluate("""a => { localStorage.setItem("pe-auth", JSON.stringify({access_token: "t.e30.x", refresh_token: "r1",
            expires_at: Math.floor(Date.now() / 1000) + 3600, email: "t@example.com", id: "u1"}));
            for (const [k, v] of [["pe-howto", "1"], ["pe-name-asked", "1"], ["pe-ed-daily-note", "1"], ["pe-acct-type", a]]) localStorage.setItem(k, v); }""", acct)
        page.reload(); page.wait_for_function("typeof PE !== 'undefined'", timeout=10000); page.wait_for_timeout(800)
        page.click("#st-alt"); page.wait_for_timeout(700)
        return page, db
    ids = lambda pg, g="#pick-grid": pg.eval_on_selector_all(g + " .pk[data-id]:not(.rec)", "e => e.map(x => x.dataset.id)")
    on = lambda pg, q, c: pg.evaluate("([q, c]) => document.querySelector(q).classList.contains(c)", [q, c])
    load = lambda pg, fen: (pg.fill("#ed-fen", fen), pg.click("#ed-load"), pg.wait_for_timeout(200))
    tap = lambda pg, q: (pg.evaluate("q => document.querySelector(q).click()", q), pg.wait_for_timeout(700))   # greyed-out buttons still answer a tap
    names = lambda db: [c[0] for c in db["sent"]]
    page = None
    try:
        page, db = run("free")
        order = ids(page)
        record(order == [], name + ": Courses: no favourite positions on the page (v10.5)", str(order))
        page.click("#pick-edit"); page.wait_for_timeout(300)
        lay = {}
        for w in (375, 390):
            page.set_viewport_size({"width": w, "height": 844}); page.wait_for_timeout(100)
            lay[w] = page.evaluate("""() => { const b = q => document.querySelector(q).getBoundingClientRect(), p = b('#ed-play'), s = b('#ed-save'), c = b('#ed-course'), e = document.querySelector('#ed-save');
                return p.right < s.left && !document.querySelector('#ed-fav') && Math.abs(p.top - s.top) < 1 && Math.abs(p.height - s.height) < 1 && c.top >= p.bottom && e.scrollWidth <= e.clientWidth + 1 && document.querySelector('#edit').scrollWidth <= innerWidth; }""")
        grey = [on(page, q, "off") for q in ("#ed-save", "#ed-course")]
        tap(page, "#ed-course"); why = page.inner_text("#ed-favmsg")
        page.evaluate("document.querySelector('#ed-course').scrollIntoView()"); page.screenshot(path=str(OUT / "v8.5-editor-empty.png"))
        record(all(lay.values()) and all(grey) and "king" in why and "save_position" not in names(db),
               name + ": Set up a position: Play and Save in a row, Add to course under them; greyed out on an empty board, a tap says why", f"{lay} {grey} {why!r}")
        load(page, NEW); c0 = page.inner_text("#ed-code")
        page.fill("#ed-title", "My queen"); page.click("#ed-save"); page.wait_for_timeout(900)
        st = [page.inner_text("#ed-save"), page.is_disabled("#ed-save"), False, page.inner_text("#ed-code"), page.inner_text("#ed-favmsg")]
        page.screenshot(path=str(OUT / "v8.5-editor-saved.png"))
        page.fill("#ed-title", "My queen 2"); again = page.inner_text("#ed-save"); page.click("#ed-save"); page.wait_for_timeout(500)
        ttl = [c[1].get("title") for c in db["sent"] if c[0] == "PATCH U5555555"]
        record(c0 == "Not saved yet: tap Save to keep it" and st[:4] == ["Saved ✓", True, False, "Position U5555555"] and "under Mine" in st[4] and again == "Save"
               and ttl == ["My queen", "My queen 2"] and "favourite_position" not in names(db),
               name + ": Save keeps a position with its title without the heart, then only changes to the title and tip", f"{c0!r} {st} {again} {ttl}")
        page.click("#ed-x"); page.wait_for_timeout(200)
        cur = ids(page); mine_list(page); arch = mine_ids(page); page.screenshot(path=str(OUT / "v8.5-archive.png"))
        record(cur == [] and arch[0] == "U5555555" and sorted(arch[1:]) == ["U1000001", "U1000002", "U1000003", "U1000004", "U1000007"] and "My queen 2" in page.inner_text("#er-tab"),
               name + ": every position you set up is in Endgames under Mine (v10.5.1), the newest first", f"{arch}")
        mine_edit(page, "U5555555"); lock = on(page, "#edit", "ed-locked"); page.fill("#ed-title", "Renamed"); page.click("#ed-save"); page.wait_for_timeout(500); page.click("#ed-x"); page.wait_for_timeout(700)
        said = page.inner_text("#er-tab"); heart = page.locator("#er-tab .ci-fav").count()   # v10.4: not played, so no heart
        page.click('[data-er-add="U5555555"]'); page.wait_for_timeout(500)
        sheet = page.is_visible("#pcadd"); page.click("#pcadd-list input"); page.wait_for_timeout(400); page.click("#pcadd-done"); page.wait_for_timeout(200)
        stay = "U5555555" in mine_ids(page) and page.is_visible("#reports")
        record(lock and "Renamed" in said and sheet and ("add_to_course", {"p_id": "C1000001", "p_position": "U5555555", "p_add": True}) in db["sent"] and stay and heart == 0,
               name + ": a saved position's Edit and Add to course (it stays there); no heart until it's played", f"{lock} {said!r} {sheet} {stay} {heart}")
        # Add to course on a new position saves it first, without the heart; another player's asks
        db["favs"] = [f for f in db["favs"] if f["position_id"] != "U5555555"]; to_courses(page)
        page.click("#pick-edit"); page.wait_for_timeout(200); load(page, NEW); page.fill("#ed-title", "Queen vs King"); db["sent"].clear(); page.click("#ed-course"); page.wait_for_timeout(1000)
        add = [page.is_visible("#pcadd"), False, "save_position" in names(db), "favourite_position" in names(db)]
        page.click("#pcadd-done"); page.wait_for_timeout(200); db["sent"].clear(); page.click("#ed-course"); page.wait_for_timeout(500); add += [page.is_visible("#pcadd"), "save_position" in names(db)]
        page.click("#pcadd-done"); page.wait_for_timeout(200); load(page, OTHER); page.fill("#ed-title", "Theirs"); page.click("#ed-save"); page.wait_for_timeout(600)
        ask = page.is_visible("#ed-exist"); page.click("#ed-ex-amend"); page.wait_for_timeout(300)
        record(add == [True, False, True, False, True, False] and ask and "favourite_position" not in names(db),
               name + ": Add to course saves a new position first, without the heart; Save on another player's position asks", f"{add} ask {ask}")
        errs = real_errors(page); record(not errs, name + ": no errors in the page", "; ".join(errs[:3])); page.close()
        page, db = run("pro", has_fn=False)
        page.click("#pick-edit"); page.wait_for_timeout(200); load(page, NEW); page.fill("#ed-title", "Queen"); page.click("#ed-save"); page.wait_for_timeout(500); m404 = page.inner_text("#ed-favmsg")
        record("isn’t ready" in m404,
               name + ": Save says so before the database is ready", m404)
        page.click("#ed-x"); page.wait_for_timeout(200)
        if page.is_visible("#ed-ask"): page.click("#ed-ask-n"); page.wait_for_timeout(200)
    except Exception as e:
        record(False, name + ": Set up a position and the archive stopped with an error", " ".join(str(e).split())[:400])
    if page: page.close()
    # The play triangle is the + sign's colour; Copy PGN is the moves alone (a promotion, castling, takebacks)
    page = open_page(browser, base_url, 390, 844)
    try:
        page.click("#howto-close") if page.is_visible("#howto") else None
        page.click("#st-alt"); page.wait_for_timeout(600); cols = []
        for t in ("light", "dark"):
            page.evaluate("t => document.documentElement.dataset.theme = t", t)
            cols.append(page.evaluate("['.rec-play', '.own-plus'].map(q => getComputedStyle(document.querySelector('#pick-grid ' + q)).color)"))
        record(cols[0] == ["rgb(255, 255, 255)"] * 2 and cols[1][0] == cols[1][1] != cols[0][0], name + ": the Recommended tile's triangle is the + sign's colour, white in light mode", str(cols))
        out = page.evaluate("""async full => { const m = await import('./js/reports.js'), L = m.mainLine(full), fen = /\\[FEN "([^"]+)"/.exec(full)[1];
            const c = new Chess(fen); const sans = L.map(x => c.move(x.san, {sloppy: true}).san), t = m.plainPgn(full, fen, sans), d = new Chess();
            return {t, ok: !!d.load_pgn(t), same: d.fen() === c.fen(), n: d.history().length === sans.length}; }""", SLIDE_PGN.replace("\n\n", '\n[SetUp "1"]\n[TimeUsed "12"]\n[Accuracy "90"]\n[PlusRating "80"]\n\n', 1).replace("exd6", "exd6?! {[%eval 1.0] [%clk 0:04:29] [%rate inacc]} (1. Kf1 {Taken back})", 1))
        body = out["t"].split("\n\n", 1)[1]; head = out["t"].split("\n\n", 1)[0]
        record(out["ok"] and out["same"] and out["n"] and not any(x in body for x in "{}()%?!") and "1..." not in body and "[FEN " in head and not any(x in head for x in ("TimeUsed", "Accuracy", "PlusRating")),
               name + ": Copy PGN: only the moves that stood, with the FEN; chess apps can load it", f"{out}")
    except Exception as e:
        record(False, name + ": the triangle and Copy PGN stopped with an error", str(e).splitlines()[0][:300])
    page.close()


def v86_checks(browser, base_url):
    """v8.6: the filters on Saved positions; the avatar and tick from the first moment; Wood brown second; "Save changes?"
    and a title on Set up a position and Edit course; TIP for U…; tips in Edit course; My course's description; Endgames."""
    import json, datetime
    name = "v8.6"; base = base_url.rsplit("/", 1)[0] + "/"
    signin = """a => { localStorage.setItem("pe-auth", JSON.stringify({access_token: "t.e30.x", refresh_token: "r1",
        expires_at: Math.floor(Date.now() / 1000) + 3600, email: "t@example.com", id: "u1"}));
        for (const [k, v] of Object.entries(a)) localStorage.setItem(k, v); }"""
    ok = lambda route, b: route.fulfill(status=200, content_type="application/json", body=json.dumps(b))
    # 2, 3: before the app's scripts run
    page = open_page(browser, base_url, 390, 844)
    try:
        d = datetime.date.today().isoformat()
        page.evaluate(signin, {"pe-howto": "1", "pe-av-html": '<span class="av" style="background:#24507A"></span>', "pe-avatar": "rook-blue", "pe-won-day": d})
        page.route("**/js/main.js*", lambda r: r.abort())
        page.reload(); page.wait_for_timeout(500)
        first = page.evaluate("[document.querySelector('#acct').classList.contains('has-av'), !!document.querySelector('#acct .av'), getComputedStyle(document.querySelector('#st-tick')).display !== 'none', getComputedStyle(document.querySelector('#st-cal')).display]")
        page.evaluate("localStorage.setItem('pe-won-day', '2020-01-01'); localStorage.removeItem('pe-auth')"); page.reload(); page.wait_for_timeout(500)
        none = page.evaluate("[document.querySelector('#acct').classList.contains('has-av'), getComputedStyle(document.querySelector('#st-tick')).display]")
        record(first == [True, True, True, "none"] and none == [False, "none"],
               name + ": the avatar and today's tick show before the app has loaded (not signed out, not another day)", f"{first} {none}")
    except Exception as e:
        record(False, name + ": the first moment stopped with an error", " ".join(str(e).split())[:300])
    page.close()
    # 1, 5, 8, 10: My endgames and Set up a position
    favs = [{"position_id": "U1000001", "created_at": "2026-12-09T10:00:00Z", "removed_at": None,
             "positions": {"id": "U1000001", "fen": "8/8/8/4k3/8/8/8/R3K3 w - - 0 1", "title": "Mine", "is_mine": True, "difficulty": "beginner", "created_at": "2026-12-09T10:00:00Z", "endgame_category": "rook"}},
            {"position_id": "U1000002", "created_at": "2026-12-08T10:00:00Z", "removed_at": "2026-12-08T10:00:00Z",
             "positions": {"id": "U1000002", "fen": "8/8/8/4k3/8/8/8/Q3K3 w - - 0 1", "title": "Saved queen", "is_mine": True, "difficulty": "master", "created_at": "2026-12-08T10:00:00Z", "endgame_category": "queen"}},
            {"position_id": "U1000003", "created_at": "2026-12-07T10:00:00Z", "removed_at": "2026-12-12T10:00:00Z",
             "positions": {"id": "U1000003", "fen": "8/8/8/4k3/8/8/4P3/4K3 w - - 0 1", "title": "Old pawn", "is_mine": True, "difficulty": "beginner", "created_at": "2026-12-07T10:00:00Z", "endgame_category": "pawn"}}]
    sent = []
    def sb(route):
        u, m = route.request.url, route.request.method
        fn = u.split("/rpc/")[1].split("?")[0] if "/rpc/" in u else None
        if fn or m == "PATCH": sent.append(fn or "PATCH")
        if "/rest/v1/favourites" in u: return ok(route, favs)
        if "/rest/v1/profiles" in u: return ok(route, [{"account_type": "free", "first_name": "Rob"}])
        if fn == "save_position": return ok(route, [{"id": "U5555555", "fen": "7k/8/8/8/8/8/8/1Q2K3 w - - 0 1", "title": "Mine new", "mine": True}])
        if "select=tip" in u: return ok(route, [{"tip": "Old tip"}])
        if "/rest/v1/positions" in u and m == "PATCH": return ok(route, [{"id": "U1000001", "title": "Mine"}])
        return ok(route, [])
    page = open_page(browser, base_url, 390, 844); page.route("**/*.supabase.co/**", sb)
    try:
        page.evaluate(signin, {"pe-howto": "1", "pe-name-asked": "1", "pe-ed-daily-note": "1", "pe-acct-type": "free"})
        page.reload(); page.wait_for_function("typeof PE !== 'undefined'", timeout=10000); page.wait_for_timeout(800)
        page.click("#st-alt"); page.wait_for_timeout(800)
        page.click("#pick-edit"); page.wait_for_timeout(300)
        page.fill("#ed-fen", "7k/8/8/8/8/8/8/1Q2K3 w - - 0 1"); page.click("#ed-load"); page.wait_for_timeout(200)
        head0 = page.inner_text("#ed-tip-h"); shown = page.locator("#edit", has_text="Shown before the first move").count()
        grey = [page.evaluate("q => document.querySelector(q).classList.contains('off')", q) for q in ("#ed-save",)]
        page.evaluate("document.querySelector('#ed-save').click()"); page.wait_for_timeout(300); need = page.inner_text("#ed-favmsg")
        page.click("#ed-x"); page.wait_for_timeout(200); ask = page.is_visible("#ed-ask")
        page.click("#ed-ask-y"); page.wait_for_timeout(300); stay = page.is_visible("#edit") and "Add a title" in page.inner_text("#ed-favmsg")
        n0 = len(sent); page.fill("#ed-title", "Mine new"); page.click("#ed-x"); page.wait_for_timeout(200); page.click("#ed-ask-y"); page.wait_for_timeout(900)
        saved = "save_position" in sent[n0:] and not page.is_visible("#edit")
        page.screenshot(path=str(OUT / "v8.6-saved-positions.png"))
        record(head0.upper() == "TIP" and shown == 0 and grey == [True] and need == "Add a title to save this position." and ask and stay and saved and "save_position" not in sent[:n0],
               name + ": Set up a position: Save needs a title; back asks Save changes?, Yes without a title stays, with one saves and leaves", f"{head0!r} {shown} {grey} {need!r} {ask} {stay} {saved}")
        mine_list(page); mine_edit(page, "U1000001")
        head = page.inner_html("#ed-tip-h")
        page.click("#ed-x"); page.wait_for_timeout(300); quiet = not page.is_visible("#ed-edit") and not page.is_visible("#ed-ask") and not page.is_visible("#edit")
        mine_edit(page, "U1000001")
        page.fill("#ed-tip", "New tip"); page.dispatch_event("#ed-tip", "input"); page.click("#ed-x"); page.wait_for_timeout(200)
        ask2 = page.is_visible("#ed-ask"); page.keyboard.press("Escape"); page.wait_for_timeout(150); esc = not page.is_visible("#ed-ask") and page.is_visible("#edit")
        n1 = len(sent); page.click("#ed-x"); page.click("#ed-ask-n"); page.wait_for_timeout(300)
        record("Tip" in head and "for U1000001" in head and "ed-hd-c" in head and quiet and ask2 and esc and not page.is_visible("#edit") and "PATCH" not in sent[n1:],
               name + ": TIP for U1000001; nothing changed leaves at once; a changed tip asks, Escape stays, No leaves without saving", f"{head!r} {quiet} {ask2} {esc}")
    except Exception as e:
        record(False, name + ": Set up a position stopped with an error", " ".join(str(e).split())[:300])
    errs = real_errors(page); record(not errs, name + ": no errors in the page (Set up a position)", "; ".join(errs[:3])); page.close()
    # 6, 7, 9: Edit course and My course
    course = {"id": "C1000001", "name": "Drills", "description": "Basic patterns", "by": "Rob", "status": "draft", "official": False, "mine": True, "level": "beginner",
              "positions": [{"id": "U1000001", "fen": "8/8/8/4k3/8/8/8/R3K3 w - - 0 1", "title": "Rook mate", "difficulty": "beginner", "tries": 0, "wins": 0, "wins_in_row": 0, "tip": "[board: current]\n**Cut off** the king"},
                            {"id": "D1000002", "fen": "8/8/8/4k3/8/8/8/Q3K3 w - - 0 1", "title": "Queen", "difficulty": "beginner", "tries": 0, "wins": 0, "wins_in_row": 0, "tip": None}]}
    def sb2(route):
        u = route.request.url
        fn = u.split("/rpc/")[1].split("?")[0] if "/rpc/" in u else None
        if fn: sent.append(fn)
        if fn == "player_course": return ok(route, course)
        if fn == "my_player_courses": return ok(route, [{"id": "C1000001", "name": "Drills", "status": "draft", "positions": 2, "ids": ["U1000001", "D1000002"], "fens": [p["fen"] for p in course["positions"]], "doing": 0, "sharing": 0, "level": "beginner"}])
        if fn == "save_player_course": return ok(route, "C1000001")
        if fn == "my_courses": return ok(route, {"current": "C1000001", "courses": [{"id": "C1000001", "name": "Drills", "description": "Basic patterns for juniors", "status": "draft", "kind": "player", "mine": True, "level": "beginner", "positions": 2, "stages": [0, 0, 0, 0, 2]}]})
        if fn == "my_course_positions": return ok(route, [{"id": p["id"], "fen": p["fen"], "title": p["title"], "tries": 0, "wins": 0, "wins_in_row": 0} for p in course["positions"]])
        if "/rest/v1/profiles" in u: return ok(route, [{"account_type": "free", "first_name": "Rob"}])
        return ok(route, [])
    page = open_page(browser, base_url, 390, 844); page.route("**/*.supabase.co/**", sb2)
    try:
        page.evaluate(signin, {"pe-howto": "1", "pe-name-asked": "1", "pe-pname": "Rob_B"})
        page.reload(); page.wait_for_function("typeof PE !== 'undefined'", timeout=10000); page.wait_for_timeout(800)
        page.click("#st-alt"); page.wait_for_timeout(600); page.click("#pick-mc"); page.wait_for_selector("#pcs-list .pc-card", timeout=5000)
        page.click("#pcs-list [data-open]"); page.wait_for_selector("#pce-list .pc-erow", timeout=5000); page.wait_for_timeout(200)
        tips = page.eval_on_selector_all("#pce-list .pc-tip", "e => e.map(x => x.innerText.replace(/\s+/g, ' ').trim())")
        top = page.evaluate("(() => { const r = document.querySelector('#pce-list .pc-erow'), b = r.querySelector('.pc-eb').getBoundingClientRect(), t = r.querySelector('.pc-ii').getBoundingClientRect(); return Math.abs(t.top - b.top) < 6; })()")
        page.screenshot(path=str(OUT / "v8.6-edit-course.png"))
        page.click("#pce-x"); page.wait_for_timeout(200); noask = not page.is_visible("#pce-ask") and not page.is_visible("#pce")
        page.click("#pcs-list [data-open]"); page.wait_for_selector("#pce-list .pc-erow", timeout=5000); page.wait_for_timeout(200)
        page.fill("#pce-title", "Drills 2"); page.click("#pce-x"); page.wait_for_timeout(200); ask = page.is_visible("#pce-ask")
        n0 = len(sent); page.click("#pce-ask-y"); page.wait_for_timeout(500)
        yes = "save_player_course" in sent[n0:] and not page.is_visible("#pce")
        record(tips == ["TIP Cut off the king", "TIP Blank"] and top and noask and ask and yes,
               name + ": Edit course: text at the top beside the board, each tip's first line or Blank; back asks Save changes? only after a change, Yes saves", f"{tips} {top} {noask} {ask} {yes}")
        page.keyboard.press("Escape"); page.wait_for_timeout(200); page.click("#pick-x"); page.wait_for_timeout(500)
        page.evaluate("import('./js/courses.js').then(m => m.openCourse())"); page.wait_for_selector("#course.show", timeout=5000); page.wait_for_timeout(800)
        dpos = page.evaluate("(() => { const m = document.querySelector('#crs-meta').getBoundingClientRect(), d = document.querySelector('#crs-desc'), c = document.querySelector('#crs-prog').getBoundingClientRect(); const r = d.getBoundingClientRect(); return [d.textContent, r.top >= m.bottom - 1, c.top >= r.bottom - 1]; })()")
        record(dpos == ["Basic patterns for juniors", True, True], name + ": My course: the description under the meta line, above Your progress", str(dpos))
    except Exception as e:
        record(False, name + ": Edit course stopped with an error", " ".join(str(e).split())[:300])
    errs = real_errors(page); record(not errs, name + ": no errors in the page (courses)", "; ".join(errs[:3])); page.close()
    # 11: Endgames (Endgames until v8.7)
    now = datetime.datetime.now(datetime.timezone.utc)
    rows = []
    for i in range(13):
        pid = "U%07d" % (2000000 + i); fen = "7k/8/8/8/8/8/%dP%d/4K3 w - - 0 1" % (i % 7, 7 - i % 7) if i < 7 else "7k/8/8/8/8/8/8/%dQ%dK w - - 0 1" % (i - 7, 6 - (i - 7))
        at = (now - datetime.timedelta(minutes=10 * i)).strftime("%Y-%m-%dT%H:%M:%SZ")
        res = "1-0" if i % 3 else "0-1"
        pgn = '[Result "%s"]\n[Termination "%s"]\n[FEN "%s"]\n[PlusRating "70"]\n\n1. Kd2 %s' % (res, "Checkmate" if res == "1-0" else "Resigned", fen, res)
        rows.append({"day": now.strftime("%Y-%m-%d"), "position_id": pid, "strength": "2200", "games": [{"try": 1, "played_at": at, "result": res, "termination": "Checkmate", "pgn": pgn}],
                     "positions": {"title": "End %d" % i, "difficulty": "beginner" if i % 2 else "master", "fen": fen, "endgame_category": "pawn" if i < 7 else "queen"}})
    def sb3(route):
        u = route.request.url
        if "/rest/v1/positions" in u: return route.abort()
        if "/rest/v1/results" in u: return ok(route, rows)
        if "my_progress" in u: return ok(route, [{"position_id": "U2000000", "tries": 5, "wins": 4, "wins_in_row": 3}])
        return ok(route, [])
    page = browser.new_page(viewport={"width": 390, "height": 844}); page.errors = []
    page.on("pageerror", lambda e: page.errors.append(str(e) + " @ " + (e.stack or "")[:300]))
    page.route("**/*.supabase.co/**", sb3); page.route("**/stockfish-*", lambda r: r.abort())
    page.add_init_script("""try { localStorage.setItem('pe-howto', '1'); localStorage.setItem('pe-name-asked', '1'); localStorage.setItem('pe-report', 'ended');
        localStorage.setItem('pe-auth', JSON.stringify({access_token: 't.e30.x', refresh_token: 'r1', expires_at: Math.floor(Date.now() / 1000) + 3600, email: 't@example.com', id: 'u1'})); } catch (e) {}""")
    try:
        page.goto(base + "#my-games"); page.wait_for_selector("#rp-in:not([hidden])", timeout=8000); page.wait_for_timeout(300)
        page.wait_for_selector("#er-tab .crs-r", timeout=8000); page.wait_for_timeout(300)   # v9.7: no dates on Endgames
        titles = lambda: page.eval_on_selector_all("#er-tab .crs-tt", "e => e.map(x => x.textContent)")
        first = titles(); opts = page.eval_on_selector_all("#rp-rep option", "o => o.map(x => x.textContent)")
        ring = page.evaluate("[document.querySelectorAll('#er-tab .prog').length, ...[...document.querySelectorAll('#er-tab .crs-row .ic')].slice(0, 2).map(e => e.getAttribute('aria-label'))]")   # v8.7: the last result, no rings
        more = page.inner_text("#er-more"); page.click("#er-more"); page.wait_for_timeout(200); after = len(titles())
        page.click('#er-tab [data-er="U2000001"]'); page.wait_for_timeout(200)
        drawer = [page.locator("#er-tab .crs-drawer .crs-bd img").count(), page.get_attribute('#er-tab .crs-go[data-pid="U2000001"]', "href"), page.inner_text("#er-tab .crs-glab")]
        page.screenshot(path=str(OUT / "v8.6-endgames-played.png"))
        page.click("#rp-fb"); page.select_option("#rpf-cat", "queen"); page.wait_for_timeout(200)
        q = titles(); num = page.inner_text("#rpf-num")
        page.select_option("#rpf-level", "grandmaster"); page.wait_for_timeout(200); none = page.is_visible("#rp-none") and page.inner_text("#rp-none-t") == "No endgames match these filters."
        page.click("#rp-none-x"); page.wait_for_timeout(200); back = len(titles())
        record(opts == ["Played", "Daily endgames", "My insights"] and first[:3] == ["End 0", "End 1", "End 2"] and len(first) == 10 and more == "Show 3 more" and after == 13
               and ring == [1, "Best result: won", "Best result: won"] and drawer[0] == 3 and drawer[1].startswith("./?p=U2000001") and drawer[2] == "YOUR GAMES · 1"
               and q == ["End %d" % i for i in range(7, 13)] and num == "1" and none and back == 10,
               name + ": Endgames: latest first, 10 then Show 3 more, the best result on each, a star once mastered (v10.4), the board and your games, level and category filters",
               f"{opts} {first[:3]} {len(first)} {more!r} {after} {ring} {drawer} {q} {num} {none} {back}")
    except Exception as e:
        record(False, name + ": Endgames stopped with an error", " ".join(str(e).split())[:300])
    record(not page.errors, name + ": no errors in the page (reports)", "; ".join(page.errors[:3]))
    page.close()


def v87_checks(browser, base_url):
    """v8.7: an old page and new code (version.json, the reload, a failed load); a tip opens at its start; one set of
    filters and one style on the three reports; no Add to course on the result screen."""
    import json, re, datetime
    name = "v8.7"; base = base_url.rsplit("/", 1)[0] + "/"
    ok = lambda route, body: route.fulfill(status=200, content_type="application/json", body=json.dumps(body))
    # The games: Alpha (rook, beginner) won then lost last; Beta (rook, intermediate) drawn last; Gamma (queen, beginner) won
    now = datetime.datetime.now(datetime.timezone.utc)
    ends = [("T3000001", "Alpha with a very long title indeed", "beginner", "rook", "7k/8/8/8/8/8/8/R3K3 w - - 0 1", ["0-1", "1-0", "1-0", "1-0", "1-0", "1-0", "1-0"]),
            ("U3000002", "Beta", "intermediate", "rook", "7k/8/8/8/8/8/8/1R2K3 w - - 0 1", ["1/2-1/2", "1-0"]),
            ("D3000003", "Gamma", "beginner", "queen", "7k/8/8/8/8/8/8/Q3K3 w - - 0 1", ["1-0"])]
    rows, mins = [], 0
    for pid, title, lv, cat, fen, res in ends:
        gs = []
        for i, r in enumerate(res):
            term = {"1-0": "Checkmate", "0-1": "Resigned", "1/2-1/2": "Stalemate"}[r]
            gs.append({"try": len(res) - i, "played_at": (now - datetime.timedelta(minutes=mins)).strftime("%Y-%m-%dT%H:%M:%SZ"), "result": r, "termination": term,
                       "pgn": '[Result "%s"]\n[Termination "%s"]\n[FEN "%s"]\n[PlusRating "70"]\n\n1. Kd2 %s' % (r, term, fen, r)}); mins += 1
        rows.append({"day": now.strftime("%Y-%m-%d"), "position_id": pid, "strength": "2200", "games": gs, "positions": {"title": title, "difficulty": lv, "fen": fen, "endgame_category": cat}})
    def sb(route):
        u = route.request.url
        if "/rest/v1/positions" in u: return route.abort()
        if "/rest/v1/results" in u and "games" in u: return ok(route, rows)
        if "/rpc/my_courses" in u: return ok(route, {"current": "c1", "courses": [{"id": "c1", "name": "Rooks", "status": "live", "kind": "official", "mine": False, "level": "beginner", "positions": 1, "stages": [0, 1, 0, 0, 0]}]})
        if "/rpc/my_course_positions" in u: return ok(route, [{"id": "T3000001", "fen": ends[0][4], "title": ends[0][1], "tries": 7, "wins": 6, "wins_in_row": 0}])
        return ok(route, [])
    def new_page(theme="light", signed=True, w=390):
        page = browser.new_page(viewport={"width": w, "height": 844}); page.errors = []
        page.on("pageerror", lambda e: page.errors.append(str(e) + " @ " + (e.stack or "")[:300]))
        page.route("**/*.supabase.co/**", sb); page.route("**/stockfish-*", lambda r: r.abort()); page.route("**/tablebase.lichess.ovh/**", lambda r: r.abort())
        page.add_init_script("try { localStorage.setItem('pe-howto', '1'); localStorage.setItem('pe-name-asked', '1'); localStorage.setItem('pe-theme', '%s');" % theme
            + ("localStorage.setItem('pe-auth', JSON.stringify({access_token: 't.e30.x', refresh_token: 'r1', expires_at: Math.floor(Date.now() / 1000) + 3600, email: 't@example.com', id: 'u1'}));" if signed else "") + "} catch (e) {}")
        return page
    def ready(page, url=base):
        page.goto(url); page.wait_for_function("typeof PE !== 'undefined'", timeout=10000); page.wait_for_timeout(700)

    # 1: version.json matches APP_VERSION
    page = new_page()
    try:
        ready(page)
        got = page.evaluate("fetch('version.json').then(r => r.json()).then(d => [d.version, APP_VERSION.split(' ')[0]])")
        stale = [x for x in set(re.findall(r"\?v=([\d.]+)", page.evaluate("fetch('index.html').then(r => r.text())") + page.evaluate("fetch('admin.html').then(r => r.text())"))) if x != got[1]]
        after = page.evaluate("import('./js/version.js').then(m => [m.isAfter('8.10', '8.9'), m.isAfter('9.0', '8.10'), m.isAfter('8.7', '8.7'), m.isAfter('8.6', '8.7'), m.isAfter('x', '8.7')])")
        record(got[0] == got[1] and not stale and after == [True, True, False, False, False], name + ": version.json matches APP_VERSION and every ?v=", f"{got} {stale} {after}")
        # a newer version live: not in a game; back on the start screen it reloads, once
        page.route("**/version.json*", lambda r: ok(r, {"version": "99.0"}))
        page.evaluate("window.__same = 1")
        page.click("#st-play"); page.wait_for_timeout(900)
        page.evaluate("import('./js/version.js').then(m => m.newerLive())"); page.wait_for_timeout(1300)
        in_game = page.evaluate("window.__same === 1")
        page.click("#home"); page.wait_for_timeout(500)
        if page.is_visible("#rsc"): page.evaluate("document.querySelector('#rsc button').click()")
        page.wait_for_function("window.__same !== 1", timeout=6000); page.wait_for_function("typeof PE !== 'undefined'", timeout=10000); page.wait_for_timeout(500)
        on_start = page.is_visible("#start"); page.evaluate("window.__same = 1")
        page.evaluate("import('./js/version.js').then(m => m.newerLive())"); page.wait_for_timeout(1200)
        once = page.evaluate("window.__same === 1")
        # My endgames: it reloads there, and opens there again; not while typing in Settings
        page.evaluate("sessionStorage.removeItem('pe-reloaded')")
        page.click("#acct"); page.wait_for_timeout(500)
        page.evaluate("import('./js/version.js').then(m => m.newerLive())"); page.wait_for_timeout(1200)
        in_set = page.evaluate("window.__same === 1")
        page.evaluate("sessionStorage.setItem('pe-reloaded', '99.0')"); page.click("#ac-x"); page.wait_for_timeout(100)
        ready(page); page.click("#st-alt"); page.wait_for_timeout(900)
        page.evaluate("sessionStorage.removeItem('pe-reloaded'); window.__same = 1")
        page.evaluate("import('./js/version.js').then(m => { m.newerLive(); })")
        page.wait_for_function("window.__same !== 1", timeout=6000); page.wait_for_function("typeof PE !== 'undefined'", timeout=10000); page.wait_for_timeout(1200)
        pick = page.is_visible("#pick")
        # the reports button on an older page: it reloads, straight into the reports
        page.evaluate("sessionStorage.removeItem('pe-reloaded')"); page.click("#pick-x"); page.wait_for_timeout(500)
        page.evaluate("window.__same = 1"); page.click("#st-rep")
        page.wait_for_function("window.__same !== 1", timeout=6000); page.wait_for_selector("#er-tab .crs-r", timeout=10000, state="attached"); page.wait_for_timeout(300)
        rep = page.is_visible("#reports")
        record(in_game and on_start and once and in_set and pick and rep, name + ": a newer version live: no reload in a game or Settings; reloads on the start screen, My endgames (and opens there again) and the reports button, once a version",
               f"game {in_game} start {on_start} once {once} settings {in_set} pick {pick} reports {rep}")
        # coming back into view: asks only after 10 minutes
        asks = []; page.unroute("**/version.json*"); page.route("**/version.json*", lambda r: (asks.append(1), ok(r, {"version": got[0]})))
        page.evaluate("document.dispatchEvent(new Event('visibilitychange'))"); page.wait_for_timeout(300); a0 = len(asks)
        page.evaluate("(() => { const n = Date.now.bind(Date); Date.now = () => n() + 11 * 60000; document.dispatchEvent(new Event('visibilitychange')); })()"); page.wait_for_timeout(400)
        record(a0 == 0 and len(asks) == 1, name + ": back in view, the live version is asked for at most every 10 minutes", f"{a0} {len(asks)}")
    except Exception as e:
        record(False, name + ": the version check stopped with an error", " ".join(str(e).split())[:300])
    record(not real_errors(page), name + ": no errors in the page (version)", "; ".join(page.errors[:3])); page.close()

    # 1: this version's reports code on an older page (without the parts v8.6 and v8.7 added), and a load that fails
    page = new_page()
    try:
        html = (Path(__file__).parent.parent / "index.html").read_text(encoding="utf8")
        # v10.12: a page from before My games and My level went, with their parts and drop-down entries
        for a, b in (('<option value="daily">', '<option value="games">My games</option><option value="level">My level</option><option value="daily">'),
                     ('<div class="rp-cnt">', '<div class="rp-row"><div class="seg"><button type="button" data-span="day">Today</button></div><span id="rp-fhost"></span></div><div class="dstep" id="dstep"></div><div class="rp-cnt">'),
                     ('<div id="ended-r">', '<div class="sum" id="rp-sum"></div><div id="games-r"><div class="list" id="rp-list"></div></div><div id="level-r" hidden></div><div id="ended-r" hidden>')):
            assert html.count(a) == 1, a; html = html.replace(a, b)
        html, n = re.subn(r'<p class="rp-fl".*?</p>', "", html, flags=re.S); assert n == 1
        page.route(base, lambda r: r.fulfill(status=200, content_type="text/html", body=html))
        ready(page); page.click("#st-rep"); page.wait_for_timeout(1500)
        n = page.locator("#er-tab .crs-r").count(); left = page.locator("#rp-fhost, #dstep, #rp-sum, #games-r, #level-r").count(); opts = page.eval_on_selector_all("#rp-rep option", "o => o.map(x => x.value)")
        record(n == 3 and left == 0 and opts == ["ended", "daily", "insights"] and page.is_visible("#ended-r") and not real_errors(page), name + ": this version's reports code on an older page: the reports open without errors, My games and My level gone (v10.12)", f"{n} {left} {opts} {page.errors[:2]}")
    except Exception as e:
        record(False, name + ": an older page stopped with an error", " ".join(str(e).split())[:300])
    page.close()
    page = new_page()
    try:
        ready(page); page.route("**/js/reports.js*", lambda r: r.abort())
        page.click("#st-rep"); page.wait_for_selector("#pe-upd", timeout=5000)
        said = page.inner_text("#pe-upd span"); btn = page.inner_text("#pe-upd button")
        page.screenshot(path=str(OUT / "v8.7-reload-line.png"))
        record(said == "playendgames+ has been updated: reload to carry on" and btn == "Reload" and page.is_visible("#start"), name + ": the reports code can't load: the Reload line", f"{said!r} {btn!r}")
    except Exception as e:
        record(False, name + ": a failed load stopped with an error", " ".join(str(e).split())[:300])
    page.close()

    # 2: a tip opens at its start, every time
    page = new_page(signed=False)
    tip = "Cut it off\n[board: current]\n" + "\n".join("A line of the tip, number %d, long enough to wrap on a phone." % i for i in range(14))
    page.route("**/rest/v1/rpc/position_tip*", lambda r: ok(r, tip))
    try:
        ready(page); page.click("#st-play"); page.wait_for_timeout(900)
        def fill():
            page.evaluate("t => import('./js/tipfmt.js').then(() => { const b = document.querySelector('#tip-b'); b.disabled = false; document.querySelector('#tip-t').innerHTML = '<p>' + t.replace(/\\n/g, '</p><p>') + '</p>'.repeat(1) + '<svg viewBox=\"0 0 8 8\" style=\"display:block;width:300px\"></svg><p>The end</p>'; })", tip)
        look = lambda: page.evaluate("[document.querySelector('#tip-t').scrollTop, !document.querySelector('#tip-more').hidden, document.querySelector('#tip-t').scrollHeight > document.querySelector('#tip-t').clientHeight]")
        fill(); page.evaluate("document.querySelector('#tip-b').click()"); page.wait_for_timeout(200); a = look()
        page.evaluate("(() => { const t = document.querySelector('#tip-t'); t.scrollTop = t.scrollHeight; })()"); page.wait_for_timeout(150); end = look()
        page.mouse.click(195, 12); page.wait_for_timeout(450); shut = not page.is_visible("#tipcard")
        page.evaluate("document.querySelector('#tip-b').click()"); page.wait_for_timeout(250); b = look()
        record(a == [0, True, True] and end[0] > 0 and not end[1] and shut and b == [0, True, True], name + ": a tip scrolled to its end opens at its start again, with More below", f"{a} {end} {shut} {b}")
    except Exception as e:
        record(False, name + ": the tip stopped with an error", " ".join(str(e).split())[:300])
    page.close()

    # 3 to 8: the reports
    card_js = """sel => { const r = document.querySelector(sel); if (!r) return null; const d = r.getBoundingClientRect(), g = r.querySelectorAll('.row.gl'), w = r.querySelector('.crs-info').getBoundingClientRect(), b = r.querySelector('.crs-bd').getBoundingClientRect();
        return {n: g.length, h: Math.round(d.height), board: [Math.round(b.left - d.left), Math.round(b.width)], play: [Math.round(d.right - w.right), Math.round(w.height)], label: r.querySelector('.crs-glab').textContent, lab: getComputedStyle(r.querySelector('.crs-glab')).font,
          cards: [...g].slice(0, 2).map(c => { const s = getComputedStyle(c), x = c.getBoundingClientRect(), i = c.querySelector('.ic').getBoundingClientRect(), nm = getComputedStyle(c.querySelector('.nm')), me = getComputedStyle(c.querySelector('.meta')), pr = getComputedStyle(c.querySelector('.pr'));
            return [s.backgroundColor, s.borderTop, s.borderBottom, s.borderLeft, s.borderRadius, s.padding, Math.round(x.left - d.left), Math.round(d.right - x.right), Math.round(x.height), Math.round(i.left - x.left), Math.round(i.width), nm.font, me.font, pr.font].join(' | '); })}; }"""
    for theme in ("light", "dark"):
        page = new_page(theme)
        try:
            ready(page)
            page.evaluate("import('./js/courses.js').then(m => m.openCourse())"); page.wait_for_selector("#crs-tab .crs-more", timeout=6000); page.wait_for_timeout(500)
            page.click("#crs-tab .crs-op"); page.wait_for_selector("#crs-tab .crs-games .row", timeout=6000)
            mine = page.evaluate(card_js, "#course .crs-drawer"); ring = page.locator("#crs-tab .prog").count()
            page.screenshot(path=str(OUT / f"v8.7-my-course-{theme}.png"))
            page.click("#crs-x"); page.wait_for_timeout(200)
            page.evaluate("document.querySelector('#st-rep').click()"); page.wait_for_timeout(1500); page.select_option("#rp-rep", "ended")
            page.wait_for_selector("#er-tab .crs-r"); page.wait_for_timeout(200)
            icons = page.eval_on_selector_all("#er-tab .crs-row .ic", "e => e.map(x => x.getAttribute('aria-label') + ' ' + x.className)")
            page.click("#er-tab .crs-op"); page.wait_for_timeout(200)
            er = page.evaluate(card_js, "#er-tab .crs-drawer")
            page.screenshot(path=str(OUT / f"v8.7-endgames-{theme}.png"))
            same = lambda a, b: all(a[k] == b[k] for k in ("board", "play", "lab", "cards"))
            record(bool(er) and same(mine, er) and ring == 1 and icons == ["Best result: won ic win"] * 3,
                   name + f": Endgames ({theme}): the best result on each row (v10.4); an opened row's cards, board and details are My course's", f"{icons} mine {mine} report {er}")
        except Exception as e:
            record(False, name + f": the reports ({theme}) stopped with an error", " ".join(str(e).split())[:300])
        record(not real_errors(page), name + f": no errors in the page (reports, {theme})", "; ".join(page.errors[:3])); page.close()

    # 4 and 5: the heading in full, the filters on all three
    page = new_page(w=360)
    try:
        ready(page); page.click("#st-rep"); page.wait_for_timeout(1500); page.wait_for_timeout(200)
        head = page.evaluate("(() => { const s = document.querySelector('#rp-rep'), h = s.closest('h2'); return [s.options[s.selectedIndex].text, h.scrollWidth <= h.clientWidth + 1, s.getBoundingClientRect().right <= document.querySelector('#rp-fb').getBoundingClientRect().left]; })()")
        nogap = not page.is_visible("#rp-fl")
        page.click("#rp-fb"); page.select_option("#rpf-cat", "rook"); page.wait_for_timeout(150); page.keyboard.press("Escape")
        see = lambda: [page.inner_text("#rp-sub"), page.inner_text("#rp-fl").replace("\xa0", " "), page.is_visible("#rp-fb"), page.inner_text("#rpf-num")]
        rook = see()
        page.reload(); page.wait_for_function("typeof PE !== 'undefined'", timeout=10000); page.wait_for_timeout(1200)
        kept = see()
        page.click("#rp-fb"); page.select_option("#rpf-level", "intermediate"); page.wait_for_timeout(150); page.keyboard.press("Escape")
        two = see()
        page.click("#rp-fb"); page.select_option("#rpf-level", "master"); page.wait_for_timeout(150); page.keyboard.press("Escape")
        said = page.inner_text("#rp-none-t") if page.is_visible("#rp-none") and page.is_visible("#rp-none-x") else ""
        page.click("#rp-fl-x"); page.wait_for_timeout(150); off = [page.is_visible("#rp-fl"), page.inner_text("#rp-sub"), page.is_visible("#rp-none"), page.evaluate("localStorage.getItem('pe-ended-f')")]
        want = ["9 games · 2 endgames", "Rook · Clear", True, "1"]
        record(head == ["Played", True, True] and nogap and rook == want and kept == want and two[1] == "Rook · Intermediate · Clear"
               and said == "No endgames match these filters." and off == [False, "10 games · 3 endgames", False, None],
               name + ": the filters on Endgames, in words with Clear, kept after a reload; the heading in full on a narrow phone",
               f"{head} {nogap} {rook} {kept} {two} {said} {off}")
        ready(page); page.wait_for_timeout(100)
        gone = page.evaluate("!document.querySelector('#end-addc')")
        record(gone, name + ": no Add to course on the result screen", str(gone))
    except Exception as e:
        record(False, name + ": the filters stopped with an error", " ".join(str(e).split())[:300])
    record(not real_errors(page), name + ": no errors in the page (filters)", "; ".join(page.errors[:3])); page.close()


def v88_checks(browser, base_url):
    """v8.8: 28px row icons; [show more] and [study] in tips (the game, both previews, Edit course); tips to 1,500 characters."""
    import json, datetime
    name = "v8.8"; base = base_url.rsplit("/", 1)[0] + "/"
    ok = lambda route, body: route.fulfill(status=200, content_type="application/json", body=json.dumps(body))
    now = datetime.datetime.now(datetime.timezone.utc)
    LONG = "Pawn on 6th, king beside it"
    long_lines = "\n".join("A line of the tip, number %d, long enough to wrap on a phone." % i for i in range(9))
    TIP3 = ("[study]\nFirst **part**\n[board: current]\n[arrow: a1-a8 green] Cut it off\n\n[show more]\n[show more]\n**Next**\n" + long_lines
            + "\n[board: 8/8/8/4k3/8/8/8/R3K3]\n[square: e4 blue] Key square\n[show more]\n**The finish**\nMate\n[show more]")
    tip_now = {"t": TIP3}; saved = []
    rows = [{"day": now.strftime("%Y-%m-%d"), "position_id": "T300000%d" % i, "strength": "2200",
             "games": [{"try": 1, "played_at": now.strftime("%Y-%m-%dT%H:%M:%SZ"), "result": r, "termination": t, "pgn": '[Result "%s"]\n[Termination "%s"]\n[FEN "%s"]\n[PlusRating "70"]\n\n1. Kd2 %s' % (r, t, f, r)}],
             "positions": {"title": LONG if i == 1 else "Game %d" % i, "difficulty": "beginner", "fen": f, "endgame_category": "rook"}}
            for i, r, t, f in ((1, "1-0", "Checkmate", "7k/8/8/8/8/8/8/R3K3 w - - 0 1"), (2, "1/2-1/2", "Stalemate", "7k/8/8/8/8/8/8/1R2K3 w - - 0 1"), (3, "0-1", "Resigned", "7k/8/8/8/8/8/8/2R1K3 w - - 0 1"))]
    row = {"id": "T1000002", "fen": "8/5k2/8/3K4/8/8/4P3/8 w - - 0 1", "title": "Pawn ending", "difficulty": "master", "daily_date": None,
           "start_eval": 2.5, "source": "", "notes": "", "set_by_name": "Rob", "material": "", "endgame_category": "pawn", "based_on": None, "created_by": "u1", "created_at": "2026-12-01T10:00:00Z",
           "status": "provisional", "num": None, "fen_key": None, "is_daily": False, "theme": "", "tip": "Use the opposition.", "training_course": None}
    course = {"id": "C1000001", "name": "Drills", "description": "", "by": "Rob", "status": "draft", "official": False, "mine": True, "level": "beginner", "positions": [
        {"id": "U100000%d" % i, "fen": "8/8/8/4k3/8/8/8/%s3K3 w - - 0 1" % pc, "title": "P%d" % i, "difficulty": "beginner", "tries": 0, "wins": 0, "wins_in_row": 0, "tip": t}
        for i, pc, t in ((1, "R", "[study]\n[board: current]\n**Cut off** the king\n[show more]\nMore"), (2, "Q", "Plain"), (3, "N", "[study]"), (4, "B", None))]}
    def sb(route):
        u = route.request.url
        if "/rpc/position_tip" in u: return ok(route, tip_now["t"])
        if "/rpc/admin_save_position" in u or ("/rest/v1/positions" in u and route.request.method == "PATCH"):
            b = json.loads(route.request.post_data or "{}"); saved.append(b.get("p_tip", b.get("tip"))); return ok(route, dict(row, tip=b.get("p_tip")) if "p_tip" in b else [{"id": "U1", "title": "x"}])
        if "/rpc/admin_position_stats" in u: return ok(route, None)
        if "/rest/v1/positions" in u and "or=" in u: return ok(route, [row])
        if "/rest/v1/profiles" in u: return ok(route, [{"account_type": "admin", "first_name": "Rob"}])
        if "/rest/v1/results" in u and "games" in u: return ok(route, rows)
        if "/rpc/player_course" in u: return ok(route, course)
        if "/rpc/my_player_courses" in u: return ok(route, [{"id": "C1000001", "name": "Drills", "status": "draft", "positions": 4, "ids": [p["id"] for p in course["positions"]], "fens": [p["fen"] for p in course["positions"]], "doing": 0, "sharing": 0, "level": "beginner"}])
        if "/rpc/my_courses" in u: return ok(route, {"current": "c1", "courses": [{"id": "c1", "name": "Rooks", "status": "live", "kind": "official", "mine": False, "level": "beginner", "positions": 5, "stages": [1, 1, 1, 1, 1]}]})
        if "/rpc/my_course_positions" in u:
            return ok(route, [{"id": "T300000%d" % i, "fen": rows[0]["positions"]["fen"].replace("R3K3", "R3K%d" % 3) if i == 1 else "7k/8/8/8/8/8/P7/%dK%d w - - 0 1" % (i, 7 - i), "title": LONG, "tries": t, "wins": w, "wins_in_row": s} for i, t, w, s in ((1, 0, 0, 0), (2, 1, 0, 0), (3, 2, 0, 0), (4, 3, 1, 0), (5, 5, 4, 3))])
        return ok(route, [])
    def new_page(theme="light", signed=True, w=393, h=844):
        page = browser.new_page(viewport={"width": w, "height": h}); page.errors = []
        page.on("pageerror", lambda e: page.errors.append(str(e) + " @ " + (e.stack or "")[:300]))
        page.route("**/*.supabase.co/**", sb); page.route("**/stockfish-*", lambda r: r.abort()); page.route("**/tablebase.lichess.ovh/**", lambda r: r.abort())
        page.add_init_script("try { localStorage.setItem('pe-howto', '1'); localStorage.setItem('pe-name-asked', '1'); localStorage.setItem('pe-theme', '%s');" % theme
            + ("localStorage.setItem('pe-auth', JSON.stringify({access_token: 't.e30.x', refresh_token: 'r1', expires_at: Math.floor(Date.now() / 1000) + 3600, email: 't@example.com', id: 'u1'}));" if signed else "") + "} catch (e) {}")
        return page
    def ready(page):
        page.goto(base); page.wait_for_function("typeof PE !== 'undefined'", timeout=10000); page.wait_for_timeout(700)

    # 1: the icons, centred in rows of the same height as before
    icons = """([row, ic]) => [...document.querySelectorAll(row)].map(r => { const a = r.getBoundingClientRect(), b = r.querySelector(ic).getBoundingClientRect(), t = r.querySelector('.crs-tt,.nm');
        return [Math.round(b.width), Math.round(b.height), Math.abs((a.top + a.bottom) / 2 - (b.top + b.bottom) / 2) < 1.5, Math.round(a.height), t.scrollWidth <= t.clientWidth, t.clientWidth, (() => { const g = document.createRange(); g.selectNodeContents(t); return Math.round(g.getBoundingClientRect().width * 10) / 10; })()]; })"""
    for theme in ("light", "dark"):
        page = new_page(theme)
        try:
            ready(page)
            page.evaluate("import('./js/courses.js').then(m => m.openCourse())"); page.wait_for_selector("#crs-tab .crs-more", timeout=6000); page.wait_for_timeout(400)
            mine = page.evaluate(icons, ["#crs-tab .crs-row", ".prog"]); page.screenshot(path=str(OUT / f"v8.8-my-course-{theme}.png"))
            page.click("#crs-x"); page.wait_for_timeout(200); page.evaluate("document.querySelector('#st-rep').click()"); page.wait_for_timeout(1500)
            page.select_option("#rp-rep", "ended"); page.wait_for_timeout(200); er = page.evaluate(icons, ["#er-tab .crs-row", ".ic"])
            record(len(mine) == 5 and all(x[:4] == [28, 28, True, 54] or x[:4] == [28, 28, True, 55] for x in mine + er) and all(x[4] for x in mine) and len(er) == 3,
                   name + f": 28px icons on My course and Endgames ({theme}), centred, rows no taller, a long title in full", f"{mine} {er}")
        except Exception as e:
            record(False, name + f": the icons ({theme}) stopped with an error", " ".join(str(e).split())[:300])
        record(not real_errors(page), name + f": no errors in the page (icons, {theme})", "; ".join(page.errors[:3])); page.close()

    # 3 and 5: the tip card
    look = """() => { const t = document.querySelector('#tip-t'), vis = e => e.offsetParent !== null; return {secs: [...t.querySelectorAll('.tf-s')].map(vis), btns: [...t.querySelectorAll('.tf-more')].filter(vis).length,
        top: t.scrollTop, more: !document.querySelector('#tip-more').hidden, over: t.scrollHeight - t.clientHeight - t.scrollTop > 4, code: /\\[/.test(t.textContent),
        marks: [...t.querySelectorAll('.tf-b')].map(b => b.querySelectorAll('line').length + b.querySelectorAll('rect[rx]').length), h: document.querySelector('#tip-h').textContent, b: document.querySelector('#tip-b').innerText.trim(), a: document.querySelector('#tip-b').getAttribute('aria-label'), i: document.querySelector('#tip-b svg').innerHTML === document.querySelector('#tipcard .tc-ic svg').innerHTML && document.querySelector('#tip-b svg').innerHTML.includes('M22 4h-6')}; }"""
    for theme in ("light", "dark"):
        page = new_page(theme, signed=False, w=360, h=700)
        try:
            tip_now["t"] = TIP3; ready(page); page.click("#st-play"); page.wait_for_timeout(900)
            page.evaluate("f => Promise.all([import('./js/courses.js'), import('./js/state.js')]).then(([c, s]) => { c.knowId(f, 'T1234567'); s.loadFen(f); })", "7k/8/8/8/8/8/8/R3K3 w - - 0 1"); page.wait_for_timeout(500)   # v8.9: a daily is never a study
            row1 = page.evaluate("(() => { const b = [...document.querySelectorAll('#helprow .hb,.helprow .hb')].map(x => x.getBoundingClientRect()); return b.every(x => Math.abs(x.top - b[0].top) < 1 && x.height < 60) && document.querySelector('#tip-b').scrollWidth <= document.querySelector('#tip-b').clientWidth; })()")
            page.screenshot(path=str(OUT / f"v8.8-study-row-{theme}.png"))
            page.click("#tip-b"); page.wait_for_timeout(250); a = page.evaluate(look); page.screenshot(path=str(OUT / f"v8.8-study-1-{theme}.png"))
            page.evaluate("document.querySelector('#tip-t').scrollTop = 9999"); page.wait_for_timeout(100); t0 = page.evaluate("document.querySelector('#tip-t').scrollTop")
            page.click("#tip-t .tf-more:visible"); page.wait_for_timeout(150); b = page.evaluate(look); open1 = page.is_visible("#tipcard"); page.screenshot(path=str(OUT / f"v8.8-study-2-{theme}.png"))
            page.evaluate("PE.G.onLoad && 0; import('./js/train-core.js').then(m => m.updateTip())"); page.wait_for_timeout(100); keep = page.evaluate(look)["secs"]
            foc = page.evaluate("document.activeElement.classList.contains('tf-s')"); page.keyboard.press("Tab"); page.keyboard.press("Enter"); page.wait_for_timeout(200); c = page.evaluate(look)
            page.evaluate("document.querySelector('#tip-t').scrollTop = 9999"); page.wait_for_timeout(100); end = page.evaluate(look)
            page.mouse.click(180, 12); page.wait_for_timeout(450); shut = not page.is_visible("#tipcard")
            page.click("#tip-b"); page.wait_for_timeout(250); again = page.evaluate(look); page.keyboard.press("Escape")
            record(a["secs"] == [True, False, False] and a["btns"] == 1 and a["more"] == a["over"] and b["secs"] == [True, True, False] and b["btns"] == 1 and abs(b["top"] - t0) < 2 and b["more"] == b["over"] == True and open1 and keep == b["secs"] and foc
                   and c["secs"] == [True] * 3 and c["btns"] == 0 and c["more"] == c["over"] and not end["more"] and shut and again["secs"] == a["secs"] and again["btns"] == 1 and again["top"] == 0 and a["marks"] == [1, 1],
                   name + f": [show more] ({theme}): one section a tap, no empty buttons, the card stays put, More below right, by keyboard too, back to the start when opened again", f"{a} | {b} t0 {t0} | {keep} {foc} | {c} | {end['more']} {shut} | {again}")
            record(a["h"] == a["b"] == "Study" and a["a"] == "Show study" and a["i"] and not a["code"] and row1, name + f": [study] ({theme}): Study and the book on the button and card, the code never shown, one line at 360px", f"{a} {row1}")
            # another game with an ordinary tip, and one with only [study]
            tip_now["t"] = "Plain words\nand more"; page.evaluate("PE.G.onLoad()"); page.wait_for_timeout(400); p1 = page.evaluate("[document.querySelector('#tip-b').innerText.trim(), document.querySelector('#tip-h').textContent, document.querySelector('#tip-t').innerHTML, document.querySelector('#tip-b').getAttribute('aria-label'), document.querySelector('#tip-b svg').innerHTML.includes('M9.5 18h5')]")
            tip_now["t"] = "[study]\n"; page.evaluate("PE.G.onLoad()"); page.wait_for_timeout(400); p2 = [page.is_disabled("#tip-b"), page.inner_text("#tip-b").strip()]
            tip_now["t"] = TIP3; page.evaluate("PE.G.onLoad()"); page.wait_for_timeout(400); p3 = page.inner_text("#tip-b").strip()
            record(p1 == ["Tip", "Tip", '<p class="tf-p">Plain words<br>and more</p>', "Show tip", True] and p2 == [True, "Tip"] and p3 == "Study", name + f": Tip and Study change both ways; a tip without the codes as before; only [study] is no tip ({theme})", f"{p1} {p2} {p3}")
        except Exception as e:
            record(False, name + f": the tip card ({theme}) stopped with an error", " ".join(str(e).split())[:300])
        record(not real_errors(page), name + f": no errors in the page (tip card, {theme})", "; ".join(page.errors[:3])); page.close()

    # 4: a 2000-character tip (v8.9) scrolls to its end in the card; the two boxes: 2000 at most, saved whole, previews
    full = ("[study]\nStart\n[show more]\n" + "Word and " * 300)[:1995] + "final"; assert len(full) == 2000
    page = new_page(signed=False)
    try:
        tip_now["t"] = full; ready(page); page.click("#st-play"); page.wait_for_timeout(900)
        page.evaluate("f => Promise.all([import('./js/courses.js'), import('./js/state.js')]).then(([c, s]) => { c.knowId(f, 'T1234567'); s.loadFen(f); })", "7k/8/8/8/8/8/8/R3K3 w - - 0 1"); page.wait_for_timeout(500); page.click("#tip-b"); page.click("#tip-t .tf-more"); page.wait_for_timeout(200)
        m0 = page.evaluate(look)["more"]; page.evaluate("document.querySelector('#tip-t').scrollTop = 9999"); page.wait_for_timeout(100)
        record(m0 and not page.evaluate(look)["more"] and "final" in page.inner_text("#tip-t"), name + ": a 2,000-character tip scrolls to its end, with More below until then", str(m0))
    except Exception as e:
        record(False, name + ": the long tip stopped with an error", " ".join(str(e).split())[:300])
    page.close()
    page = new_page()
    try:
        for where in ("admin", "edit"):
            if where == "admin": page.goto(base + "admin.html#p=T1000002"); page.wait_for_selector("#tip", timeout=15000); box, prev, cnt, chk, wrap = "#tip", "#tip-p", "#tip-n", "#tip-c", "#fm"
            else: ready(page); page.click("#st-alt"); page.wait_for_timeout(500); page.click("#pick-edit"); page.wait_for_timeout(300); box, prev, cnt, chk, wrap = "#ed-tip", "#ed-tip-p", "#ed-tip-n", "#ed-tip-c", "#edit"
            head = lambda: page.inner_text(wrap + " .tprev h3").strip()
            shown = lambda: page.eval_on_selector_all(prev + " .tf-s", "e => e.map(x => !x.hidden)")
            page.fill(box, full); page.focus(box); page.evaluate("s => { const t = document.querySelector(s); t.setSelectionRange(t.value.length, t.value.length); }", box); page.keyboard.type("x")
            n = page.evaluate("s => document.querySelector(s).value.length", box); said = page.inner_text(cnt)
            if where == "admin":
                page.click("#save-tip"); page.wait_for_timeout(500); whole = saved[-1:] == [full]
            else:
                whole = page.evaluate("t => import('./js/favourites.js').then(m => m.renameFavourite('U1', 'x', t)).catch(() => {})", full) is not False and saved[-1:] == [full]
            page.fill(box, TIP3); page.wait_for_timeout(150); h1, s1 = head(), shown()
            page.click(prev + " .tf-more:visible"); page.wait_for_timeout(100); s2 = shown()
            page.focus(box); page.evaluate("s => { const t = document.querySelector(s); t.setSelectionRange(t.value.length, t.value.length); }", box); page.keyboard.type("z"); page.wait_for_timeout(100); s3 = shown()
            page.locator(prev).screenshot(path=str(OUT / f"v8.8-preview-{where}.png"))
            # a tapped square's code goes before the next [show more], with its own board
            page.fill(box, "One\n[board: current]\n\n[show more]\nTwo\n[board: 8/8/8/4k3/8/8/8/R3K3]"); page.wait_for_timeout(100)
            page.locator(prev + ' .tf-b').first.locator('rect[data-sq="e4"]').dispatch_event("click"); page.click(wrap + ' .tbar [data-ins="square"]'); page.wait_for_timeout(100)
            ls = page.input_value(box).split("\n")
            page.fill(box, "Words\n[study]"); page.wait_for_timeout(100); bad = page.inner_text(chk); page.fill(box, "Words [show more]"); page.wait_for_timeout(100); bad2 = page.inner_text(chk)
            page.fill(box, "[show more]\nWords\n[show more]\n[arrow: a1-a2]"); page.wait_for_timeout(100); bad3 = page.inner_text(chk)
            page.fill(box, "Plain"); page.wait_for_timeout(100); h2 = head(); page.fill(box, "[study]"); page.wait_for_timeout(100); none = page.inner_text(prev)
            helps = page.evaluate("w => { const t = document.querySelector(w + ' details.more').textContent; return t.includes('[show more]') && t.includes('[study]'); }", wrap)
            record(n == 2000 and said.startswith("2000 of 2000 characters") and whole, name + f": tips to 2,000 characters ({where}): a 2,001st isn't taken, saved whole", f"{n} {said!r} {whole} {[len(x or '') for x in saved]}")
            record(h1 == "Study" and h2 == "Tip" and s1 == [True, False, False] and s2 == s3 == [True, True, False] and ls[2].startswith("[square: e4") and "move [study] to the top" in bad and "line of its own" in bad2 and "put a [board" in bad3 and "No tip" in none and helps,
                   name + f": the live preview ({where}): Study, Show more works and typing keeps it open; codes land before [show more]; mistakes named; the help explains both", f"{h1} {h2} {s1} {s2} {s3} {ls} {bad!r} {bad2!r} {bad3!r} {none!r} {helps}")
            if where == "admin": page.evaluate("window.onbeforeunload = null"); page.on("dialog", lambda d: d.accept())
    except Exception as e:
        record(False, name + ": the tip boxes stopped with an error", " ".join(str(e).split())[:400])
    record(not real_errors(page), name + ": no errors in the page (tip boxes)", "; ".join(page.errors[:3])); page.close()

    # 5: Edit course
    page = new_page()
    try:
        ready(page); page.click("#st-alt"); page.wait_for_timeout(600); page.click("#pick-mc"); page.wait_for_selector("#pcs-list .pc-card", timeout=5000)
        page.click("#pcs-list [data-open]"); page.wait_for_selector("#pce-list .pc-erow", timeout=5000); page.wait_for_timeout(200)
        tips = page.eval_on_selector_all("#pce-list .pc-tip", "e => e.map(x => x.innerText.replace(/\\s+/g, ' ').trim())")
        record(tips == ["STUDY Cut off the king", "TIP Plain", "TIP Blank", "TIP Blank"], name + ": Edit course says Study, without the codes; only [study] is Blank", str(tips))
    except Exception as e:
        record(False, name + ": Edit course stopped with an error", " ".join(str(e).split())[:300])
    record(not real_errors(page), name + ": no errors in the page (Edit course)", "; ".join(page.errors[:3])); page.close()

def v89_checks(browser, base_url):
    """v8.9: key words (study headings, endings, boards), daily tips, the clock and studies, Master, Settings, My games 10 at a time, Daily endgames."""
    import json, datetime
    name = "v8.9"; base = base_url.rsplit("/", 1)[0] + "/"
    ok = lambda route, body: route.fulfill(status=200, content_type="application/json", body=json.dumps(body))
    now = datetime.datetime.now(datetime.timezone.utc); D0 = now.date()
    FEN = "7k/8/8/8/8/8/8/R3K3 w - - 0 1"
    days = [D0 - datetime.timedelta(days=i + 1) for i in range(23)]
    cats = ["pawn", "rook", "queen"]
    lv = ["beginner", "beginner", "intermediate", "intermediate", "master", "master", "grandmaster"]
    dailies = lambda signed: [{"id": "D%07d" % (1000000 + i), "day": d.isoformat(), "title": d.strftime("%a ") + str(d.day) + d.strftime(" %b %Y"), "fen": "7k/8/8/8/8/P7/8/%dK%d w - - 0 1" % (i % 6 + 1, 6 - i % 6),
        "level": lv[d.weekday()], "category": cats[i % 3], "tries": 2 if signed and i == 1 else 0, "last_result": "win" if signed and i == 1 else None} for i, d in enumerate(days)]
    def games(n, pid):
        return [{"day": D0.isoformat(), "position_id": pid, "strength": "2200", "games": [{"try": k + 1, "played_at": (now - datetime.timedelta(seconds=60 * k)).strftime("%Y-%m-%dT%H:%M:%SZ"), "result": "1-0", "termination": "Checkmate",
                 "pgn": '[Result "1-0"]\n[Termination "Checkmate"]\n[FEN "%s"]\n[PlusRating "%d"]\n\n1. Kd2 1-0' % (FEN, 50 + k)} for k in range(n)], "positions": {"title": "Endgame", "difficulty": "beginner", "fen": FEN, "endgame_category": "rook"}}]
    st = {"tip": None, "acct": "free", "rows": [], "saved": []}
    STUDY = "[study]\n**Evaluate**\nYou are **better**.\n[board: current]\n**Simplify**\nTrade.\n**Weaken**\nFix.\n**Attack**\nGo.\n[show more]\n**Defend**\nNo real chance to **Defend** here."
    prow = lambda pid: {"id": pid, "fen": "8/5k2/8/3K4/8/8/%s/8 w - - 0 1" % ("4P3" if pid[0] == "D" else "3P4"), "title": "Pawn", "difficulty": "master", "daily_date": (D0 + datetime.timedelta(days=1)).isoformat() if pid[0] == "D" else None, "start_eval": 2.5, "source": "", "notes": "", "set_by_name": "Rob", "material": "",
        "endgame_category": "pawn", "based_on": None, "created_by": "u1", "created_at": "2026-12-01T10:00:00Z", "status": "provisional", "num": None, "fen_key": None, "is_daily": pid[0] == "D", "theme": "", "tip": "Plain", "training_course": None}
    def sb(route):
        u = route.request.url
        if "/rpc/position_tip" in u: return ok(route, st["tip"])
        if "/rpc/past_dailies" in u: return ok(route, dailies("Bearer t." in route.request.headers.get("authorization", "")))
        if "/rpc/admin_save_position" in u: b = json.loads(route.request.post_data); st["saved"].append(b); return ok(route, dict(prow("D1000009" if b["p_kind"] == "daily" else "T1000009"), tip=b["p_tip"]))
        if "/rest/v1/positions" in u and "or=" in u: return ok(route, [prow("D1000002"), prow("T1000002") | {"tip": STUDY}])
        if "/rest/v1/profiles" in u: return ok(route, [{"account_type": st["acct"], "first_name": "Rob"}])
        if "/rest/v1/results" in u and "games" in u: return ok(route, st["rows"])
        return ok(route, [])
    def new_page(signed=True, theme="light", w=393, h=844, still=False):
        page = browser.new_page(viewport={"width": w, "height": h}, reduced_motion="reduce" if still else "no-preference"); page.errors = []
        page.on("pageerror", lambda e: page.errors.append(str(e) + " @ " + (e.stack or "")[:300]))
        page.route("**/*.supabase.co/**", sb); page.route("**/stockfish-*", lambda r: r.abort()); page.route("**/tablebase.lichess.ovh/**", lambda r: r.abort())
        page.add_init_script("try { localStorage.setItem('pe-howto', '1'); localStorage.setItem('pe-name-asked', '1'); localStorage.setItem('pe-theme', '%s'); localStorage.setItem('pe-acct-type', '%s');" % (theme, st["acct"])
            + ("localStorage.setItem('pe-auth', JSON.stringify({access_token: 't.e30.x', refresh_token: 'r1', expires_at: Math.floor(Date.now() / 1000) + 3600, email: 't@example.com', id: 'u1'}));" if signed else "") + "} catch (e) {}")
        page.goto(base); page.wait_for_function("typeof PE !== 'undefined'", timeout=10000); page.wait_for_timeout(700)
        return page
    def done(page, what):
        record(not real_errors(page), name + ": no errors in the page (" + what + ")", "; ".join(page.errors[:3])); page.close()
    load = lambda page, fen, pid: (page.evaluate("([f, id]) => Promise.all([import('./js/courses.js'), import('./js/state.js')]).then(([c, s]) => { if (id) c.knowId(f, id); s.loadFen(f); })", [fen, pid]), page.wait_for_timeout(500))
    fits = "s => { const k = document.querySelector(s), b = k.querySelector('.kw-b'), r = b.getBoundingClientRect(); return b.scrollHeight <= b.clientHeight + 1 && [...b.children].every(c => { const q = c.getBoundingClientRect(); return q.top >= r.top + 7 && q.bottom <= r.bottom - 7 && q.left >= r.left + 7 && q.right <= r.right - 7; }) ? '' : [b.scrollHeight, b.clientHeight].join(); }"

    # 1, 2, 7: a study in the game, light and dark, at 360px too
    for theme, w in (("light", 360), ("dark", 393)):
        st["tip"] = STUDY; page = new_page(False, theme, w)
        try:
            page.click("#st-play"); page.wait_for_timeout(800); load(page, FEN, "T1234567"); page.click("#tip-b"); page.wait_for_timeout(300)
            a = page.evaluate("({h: [...document.querySelectorAll('#tip-t .tf-h')].map(x => x.textContent.trim() + x.querySelectorAll('svg').length), bold: [...document.querySelectorAll('#tip-t .tf-p > b')].map(b => b.textContent), end: !!document.querySelector('#tip-t .tf-end').offsetParent, wide: document.querySelector('#tip-t').scrollWidth <= document.querySelector('#tip-t').clientWidth})")
            page.screenshot(path=str(OUT / f"v8.9-study-{theme}.png"))
            page.click("#tip-t .tf-more"); page.wait_for_timeout(200)
            end = page.inner_text("#tip-t .tf-end .tf-p"); page.evaluate("document.querySelector('#tip-t').scrollTop = 9999"); page.wait_for_timeout(150); page.screenshot(path=str(OUT / f"v8.9-study-end-{theme}.png"))
            bad = []
            for k in ("Evaluate", "Simplify", "Weaken", "Attack", "Defend"):
                page.focus(f"#tip-t [data-kw={k}]"); page.keyboard.press("Enter"); page.wait_for_timeout(650)
                if page.evaluate(fits, "#tip-t .kw") or page.inner_text("#tip-t .kw-b b") != k or page.evaluate("document.activeElement.className") != "kw-back": bad.append(k + page.evaluate(fits, "#tip-t .kw"))
                if k == "Weaken": page.screenshot(path=str(OUT / f"v8.9-study-flip-{theme}.png"))
                page.click("#tip-t .kw-back"); page.wait_for_timeout(650)
                if page.locator("#tip-t .kw-f").count() or not page.is_visible("#tipcard"): bad.append(k + " back")
            page.mouse.click(10, 10); page.wait_for_timeout(450); shut = not page.is_visible("#tipcard")
            record(a["h"] == [k + "1" for k in ("Evaluate", "Simplify", "Weaken", "Attack", "Defend")] and a["bold"][:1] == ["better"] and "Defend" in a["bold"] and not a["end"] and a["wide"] and end.startswith("Good luck! Take your time.") and not bad and shut,
                   name + f": a study ({theme}, {w}px): icon headings, plain bold elsewhere, the ending and board after the last Show more, each word turns and goes back, by keyboard, the card stays", f"{a} {end[:40]!r} {bad} shut {shut}")
            # part-way through a game: the clock waits
            page.click('[data-sq="a1"]'); page.click('[data-sq="a4"]'); page.wait_for_function("!PE.G.busy && PE.G.chess.history().length === 2", timeout=20000); page.wait_for_timeout(500)
            app(page, "G.t0 = Date.now() - 20400"); page.click("#tip-b"); page.wait_for_timeout(300); c1 = [page.inner_text("#clk"), page.inner_text("#clk-lb")]
            page.wait_for_timeout(2300); c2 = page.inner_text("#clk"); page.keyboard.press("Escape"); page.wait_for_timeout(300); c3 = [page.inner_text("#clk-lb"), page.inner_text("#clk")]; page.wait_for_timeout(2200); c4 = page.inner_text("#clk")
            record(c1[1].lower() == "paused" and c1[0] == c2 and c3[0].lower() == "time" and c4 != c2, name + f": the clock waits while a study is open and carries on after ({theme})", f"{c1} {c2} {c3} {c4}")
            # an ordinary tip: no icons, no ending, doesn't pause; a daily's: its own ending, never a study
            st["tip"] = "Plain\n**Attack**\nnow"; load(page, "7k/8/8/8/8/8/8/1R2K3 w - - 0 1", "T1234568"); p1 = page.evaluate("[document.querySelector('#tip-t').innerHTML, document.querySelector('#tip-b').textContent]")
            st["tip"] = "[study]\n**Evaluate**\nWords"; load(page, "7k/8/8/8/8/8/8/2R1K3 w - - 0 1", "D1234568"); p2 = page.evaluate("[document.querySelector('#tip-t').innerText, document.querySelector('#tip-b').textContent.trim(), document.querySelector('#tip-h').textContent, document.querySelectorAll('#tip-t .kw,#tip-t .tf-h').length]")
            load(page, page.evaluate("PE.TODAY.fen"), None); p3 = page.evaluate("document.querySelector('#tip-t').innerText")
            load(page, "7k/8/8/8/8/8/8/3RK3 w - - 0 1", "D1234569"); p4 = page.evaluate("document.querySelector('#tip-t').innerText")
            record(p1 == ['<p class="tf-p">Plain<br><b>Attack</b><br>now</p>', "Tip"] and p2[1:] == ["Tip", "Tip", 0] and "Good luck!</b> Use the +Method as well as this tip. Take your time. This tip" in p2[0].replace("Good luck! Use", "Good luck!</b> Use") and "Use the +Method as well as this tip. You have 5 minutes. The clock starts after your first move. This tip" in p3 and "Take your time." in p4 and "5 minutes" not in p4,
                   name + f": ordinary tips as before; a daily is a Tip with its own ending: 5 minutes for today's, Take your time for earlier days and No clock ({theme})", f"{p1} {p2} {p3!r} {p4!r}")
        except Exception as e:
            record(False, name + f": the study ({theme}) stopped with an error", " ".join(str(e).split())[:400])
        done(page, "study " + theme)

    # 11, 8, 9, 10: the large board in both places; Settings and Master
    st["tip"] = None
    for w, theme in ((360, "light"), (393, "dark")):
        page = new_page(False, theme, w, still=w == 393)
        try:
            bad = []
            for where in ("#words",):
                page.click("#acct"); page.wait_for_timeout(200); page.click("#account [data-ac=words]"); page.wait_for_timeout(200)
                page.evaluate("s => document.querySelector(s + ' .kw').scrollIntoView({block: 'center'})", where); page.wait_for_timeout(100)
                if where == "#words": page.screenshot(path=str(OUT / f"v8.9-about-{theme}.png"))
                if page.evaluate("s => [...document.querySelectorAll(s + ' .kw-q')].some(b => b.scrollHeight > b.clientHeight || b.scrollWidth > b.clientWidth)", where): bad.append(where + " cut off")
                for k in ("Evaluate", "Simplify", "Weaken", "Attack", "Defend"):
                    page.click(f"{where} [data-kw={k}]"); page.wait_for_timeout(600); f = page.evaluate(fits, where + " .kw")
                    if k == "Simplify" and where == "#words": page.screenshot(path=str(OUT / f"v8.9-about-flip-{theme}.png"))
                    if f or not page.inner_text(where + " .kw-b span"): bad.append(f"{where} {k} {f}")
                    page.keyboard.press("Enter"); page.wait_for_timeout(600)
                    if page.locator(where + " .kw-f").count() or not page.is_visible(where): bad.append(where + " " + k + " back")
            record(not bad, name + f": the five key words board on its own page (v9.0) ({theme}, {w}px): nothing cut off, each word turns and goes back", str(bad))
            page.click("#kw-x"); page.wait_for_timeout(200); page.click("#ac-x"); page.wait_for_timeout(200)
            elo = page.evaluate("Promise.all([import('./js/moves.js'), import('./js/train-core.js')]).then(([m, t]) => [m.opponentElo() === Infinity, t.strength()])")
            load(page, FEN, None); pgn = page.evaluate("PE.gamePgn(false)"); how = page.evaluate("document.querySelector('#howto').textContent + document.querySelector('#about').textContent")
            record(elo == [True, "2200"] and '[Black "Stockfish"]' in pgn and '[Strength "2200"]' in pgn and "Grandmaster" not in how and "Change Time" not in how and page.locator("#lvl,#clockset,#showbest").count() == 0,
                   name + ": v9.0: full strength in every game, still kept as 2200, no strength, time or Show best setting", f"{elo} {pgn[:200]!r}")
        except Exception as e:
            record(False, name + ": the key words board stopped with an error", " ".join(str(e).split())[:400])
        done(page, "About " + theme)

    # 6: the admin page
    st["acct"] = "admin"; page = new_page()
    try:
        page.goto(base + "admin.html#p=D1000002"); page.wait_for_selector("#tip", timeout=15000)
        page.fill("#tip", "\n" + STUDY); page.wait_for_timeout(150); said = page.inner_text("#tip-c"); n0 = len(st["saved"]); page.click("#save-tip"); page.wait_for_timeout(400); no = len(st["saved"]) == n0
        page.fill("#tip", "Words"); page.wait_for_timeout(150); dp = page.inner_text("#tip-p"); page.click("#save-tip"); page.wait_for_timeout(500); yes = st["saved"][-1]["p_tip"] == "Words"
        page.goto(base + "admin.html#p=T1000002"); page.reload(); page.wait_for_selector("#tip", timeout=15000); page.wait_for_timeout(300)
        tp = [page.locator("#tip-p .tf-h").count(), page.locator("#tip-p .kw").count(), page.inner_text("#fm .tprev h3")]; page.locator("#tip-p").screenshot(path=str(OUT / "v8.9-admin-preview.png"))
        page.click("#cp-open"); page.wait_for_timeout(300); page.click('input[name="cp-mode"][value="none"]'); page.click("#cp-go"); page.wait_for_function("!document.querySelector('#cp-go') || document.querySelector('#cp-o').hidden", timeout=40000)
        c = st["saved"][-1]
        record(said.startswith("Studies are for training positions.") and no and yes and "You have 5 minutes" in dp and tp == [5, 1, "Study"] and c["p_kind"] == "daily" and c["p_tip"] == STUDY[len("[study]\n"):],
               name + ": admin: a study is refused on a daily and fine on a training position; copied as a daily it's a tip", f"{said!r} {no} {yes} {dp!r} {tp} {c.get('p_kind')} {c.get('p_tip', '')[:30]!r}")
    except Exception as e:
        record(False, name + ": the admin page stopped with an error", " ".join(str(e).split())[:400])
    done(page, "admin"); st["acct"] = "free"

    # 13: Daily endgames, signed out, Free and Pro
    for who, theme, w in (("out", "light", 360), ("free", "light", 393), ("pro", "dark", 393)):
        st["acct"] = "free" if who == "out" else who; st["rows"] = games(2, "D1000001"); page = new_page(who != "out", theme, w)
        try:
            page.click("#st-rep"); page.wait_for_timeout(1500); page.select_option("#rp-rep", "daily"); page.wait_for_selector("#dh-tab .crs-r", timeout=5000); page.wait_for_timeout(200)
            q = lambda: [page.locator("#dh-tab .crs-r").count(), page.inner_text("#dh-more") if page.locator("#dh-more").count() else "", page.inner_text("#dh-sub")]
            a = q(); wide = page.evaluate("document.querySelector('#reports').scrollWidth <= innerWidth && document.querySelector('#reports').getBoundingClientRect().height === innerHeight"); page.screenshot(path=str(OUT / f"v8.9-history-{who}.png"))
            page.click("#dh-more"); b = q(); page.click('#dh-days [data-d="1"]'); page.wait_for_timeout(100)
            mon = page.eval_on_selector_all("#dh-tab .crs-tt", "e => e.map(x => x.textContent.slice(0, 3))"); page.click('#dh-days [data-d="1"]'); c = q()
            page.click("#dh-fb"); page.select_option("#dh-cat", "rook"); page.wait_for_timeout(100); f = [q()[2], page.is_visible("#dh-fl"), page.is_visible("#dh-num")]; page.screenshot(path=str(OUT / f"v8.9-history-filter-{who}.png")); page.click("#dh-sub", position={"x": 2, "y": 2}); f.append(not page.is_visible("#dh-filt")); page.click("#dh-fl-x"); page.wait_for_timeout(100)
            n = sum(d.weekday() == 0 for d in days)
            record(a == [10, "Show 10 more", "23 endgames"] and b[:2] == [20, "Show 3 more"] and mon == ["Mon"] * n and c == a and f == ["8 endgames", True, True, True] and wide,
                   name + f": Daily endgames ({who}, {w}px): 10 at a time, a day's tab on and off, the category filter", f"{a} {b} {mon} {c} {f} wide {wide}")
            row = lambda i: f'#dh-tab [data-row="D{1000000 + i}"]'
            page.click(row(0)); page.wait_for_timeout(200); lock0 = page.locator("#dh-tab .crs-r.open .crs-go.locked").count(); say = ""
            if lock0: page.click("#dh-tab .crs-r.open .crs-go"); page.wait_for_timeout(100); say = page.inner_text("#dh-tab .dh-say")
            page.screenshot(path=str(OUT / f"v8.9-history-open-{who}.png"))
            page.click(row(1)); page.wait_for_timeout(1200); lock1 = page.locator("#dh-tab .crs-r.open .crs-go.locked").count(); gl = page.locator("#dh-tab .row.gl").count(); back = True
            page.screenshot(path=str(OUT / f"v8.9-history-played-{who}.png"))
            if gl:
                page.click("#dh-tab .row.gl"); page.wait_for_timeout(1500); back = page.is_visible("#game-v"); page.click("#g-back"); page.wait_for_timeout(1500); back = back and page.is_visible("#dh-tab .row.gl") and not page.is_visible("#game-v")
            want = {"out": (1, 1, 0, "Sign in to replay"), "free": (1, 0, 2, "Playing earlier daily endgames is part of Pro."), "pro": (0, 0, 2, "")}[who]
            if who == "out": page.keyboard.press("Escape"); page.wait_for_timeout(200); go = page.is_visible("#dh-tab")
            else: page.click("#dh-tab .crs-r.open .crs-go"); page.wait_for_timeout(1300); go = not page.is_visible("#reports") and not page.is_visible("#end") and app(page, "G.idOf(G.fen0)") == "D1000001" and page.get_attribute("#home", "aria-label") == "Back to My progress"
            record((lock0, lock1, gl) == want[:3] and say.startswith(want[3]) and bool(say) == bool(want[3]) and back and go, name + f": Daily endgames ({who}): who can Play, the padlock's words, your games and their review, then back or the game", f"{lock0} {lock1} {gl} {say!r} back {back} go {go}")
        except Exception as e:
            record(False, name + f": Daily endgames ({who}) stopped with an error", " ".join(str(e).split())[:400])
        done(page, "Daily endgames " + who)


def v90_checks(browser, base_url):
    """v9.0: the Account menu and its pages, the start screen, Daily endgames in the reports, the live evaluation, the tip card's height."""
    import json, datetime
    name = "v9.0"; base = base_url.rsplit("/", 1)[0] + "/"
    ok = lambda route, body: route.fulfill(status=200, content_type="application/json", headers={"Access-Control-Allow-Origin": "*"}, body=json.dumps(body))
    D0 = datetime.date.today(); days = [D0 - datetime.timedelta(days=i + 1) for i in range(12)]
    F = "7k/5Q2/6K1/8/8/8/8/8 w - - 0 1"; st = {"acct": "admin", "rows": [], "tb": None}
    game = {"day": days[1].isoformat(), "position_id": "D1000001", "strength": "2200", "positions": {"title": "Endgame", "difficulty": "beginner", "fen": F, "endgame_category": "queen"},
        "games": [{"try": 1, "played_at": D0.isoformat() + "T00:00:01Z", "result": "1-0", "termination": "Checkmate", "pgn": '[Result "1-0"]\n[Termination "Checkmate"]\n[FEN "%s"]\n[PlusRating "90"]\n\n1. Qg7# 1-0' % F}]}
    def sb(route):
        u = route.request.url; signed = "Bearer t." in route.request.headers.get("authorization", "")
        if "/rpc/past_dailies" in u: return ok(route, [{"id": "D%07d" % (1000000 + i), "day": d.isoformat(), "title": d.strftime("%a %d %b %Y"), "fen": F if i == 1 else "7k/8/8/8/8/P7/8/%dK%d w - - 0 1" % (i % 6 + 1, 6 - i % 6),
            "level": "beginner", "category": "rook" if i % 2 else "pawn", "tries": 1 if signed and i == 1 else 0, "last_result": "win" if signed and i == 1 else None} for i, d in enumerate(days)])
        if "/rest/v1/profiles" in u: return ok(route, [{"account_type": st["acct"], "first_name": "Rob", "player_name": "Rob_F", "avatar": "rook-gold"}])
        if "/rest/v1/results" in u and "games" in u: return ok(route, st["rows"])
        return ok(route, [])
    def tb(route):
        if st["tb"] is None: return route.abort()
        ok(route, st["tb"])
    def new_page(signed=True, w=393, h=700, theme="light", extra="", path=""):
        page = browser.new_page(viewport={"width": w, "height": h}); page.errors = []
        page.on("pageerror", lambda e: page.errors.append(str(e) + " @ " + (e.stack or "")[:300]))
        page.route("**/*.supabase.co/**", sb); page.route("**/stockfish-*", lambda r: r.abort()); page.route("**/tablebase.lichess.ovh/**", tb)
        page.add_init_script("try { localStorage.setItem('pe-howto', '1'); localStorage.setItem('pe-name-asked', '1'); localStorage.setItem('pe-theme', '%s');" % theme
            + ("localStorage.setItem('pe-name', 'Rob'); localStorage.setItem('pe-auth', JSON.stringify({access_token: 't.e30.x', refresh_token: 'r1', expires_at: Math.floor(Date.now() / 1000) + 3600, email: 't@example.com', id: 'u1'}));" if signed else "") + extra + "} catch (e) {}")
        page.goto(base + path); page.wait_for_function("typeof PE !== 'undefined'", timeout=10000); page.wait_for_timeout(700); return page
    def done(page, what): record(not real_errors(page), name + ": no errors in the page (" + what + ")", "; ".join(page.errors[:3])); page.close()

    PAGES = {"settings": "#set-x", "howto": "#howto-x", "words": "#kw-x", "about": "#about-x", "privacy": "#pv-x", "credits": "#cr-x"}
    # 1: the menu, each page and back, signed out, Free and admin
    for who, w, theme in (("out", 360, "dark"), ("free", 360, "light"), ("admin", 393, "light")):
        st["acct"] = who; page = new_page(who != "out", w, 700, theme, "localStorage.setItem('pe-clock', 'off'); localStorage.setItem('pe-showbest', 'yes');")
        try:
            page.click("#acct"); page.wait_for_timeout(600)
            seen = [page.is_visible(x) for x in ("#acct-form", "#acct-card", "#set-admin", "#acct-signout")]
            fit = page.evaluate("(() => { const a = document.querySelector('#account'); return [a.scrollWidth <= innerWidth, a.scrollHeight <= innerHeight]; })()"); page.screenshot(path=str(OUT / f"v9.0-menu-{who}.png"))
            bad = []
            for i, (p, x) in enumerate(PAGES.items()):
                page.click(f"#account [data-ac={p}]"); page.wait_for_timeout(200)
                if not page.is_visible("#" + p) or not page.url.endswith("#account/" + p) or page.evaluate("s => document.querySelector(s).scrollWidth > innerWidth", "#" + p): bad.append(p)
                if who == "out": page.screenshot(path=str(OUT / f"v9.0-{p}.png"))
                page.click(x) if i % 3 == 0 else page.go_back() if i % 3 == 1 else page.keyboard.press("Escape")
                page.wait_for_timeout(250)
                if page.is_visible("#" + p) or not page.is_visible("#account"): bad.append(p + " back")
            page.focus("#account [data-ac=settings]"); page.keyboard.press("Enter"); page.wait_for_timeout(200); page.keyboard.press("Enter"); page.wait_for_timeout(300)
            kb = page.evaluate("document.activeElement.dataset.ac") == "settings"
            page.click("#account [data-ac=settings]"); page.wait_for_timeout(200)
            opts = page.eval_on_selector_all("#settings select", "e => e.map(x => x.id)"); kept = page.evaluate("[localStorage.getItem('pe-clock'), localStorage.getItem('pe-showbest')]")
            page.click("#board-row"); page.wait_for_timeout(200); page.click("#bd-std [data-board=news]"); page.click("#bd-x"); page.wait_for_timeout(300); page.select_option("#theme", "dark"); page.select_option("#sharetxt", "full")
            saved = page.evaluate("['pe-board', 'pe-theme', 'pe-share'].map(k => localStorage.getItem(k))")
            page.reload(); page.wait_for_timeout(1200); again = page.is_visible("#settings"); page.go_back(); page.wait_for_timeout(300); page.click("#ac-x"); page.wait_for_timeout(400)
            home = page.is_visible("#st-play") and not page.is_visible("#account") and "#" not in page.url
            want = {"out": [True, False, False, False], "free": [False, True, False, True], "admin": [False, True, True, True]}[who]
            record(seen == want and fit[0] and (fit[1] or who != "admin") and not bad and kb and opts == ["theme", "sharetxt"] and kept == [None, None] and saved == ["news", "dark", "full"] and again and home,
                   name + f": the Account menu ({who}, {w}px): its rows, every page and back (arrow, the phone's Back, Escape, by keyboard), three settings that save, a reload, Home", f"{seen} fit {fit} {bad} kb {kb} {opts} {kept} {saved} reload {again} home {home}")
        except Exception as e: record(False, name + f": the menu ({who}) stopped with an error", " ".join(str(e).split())[:300])
        done(page, "menu " + who)

    # 7: the start screen: the greeting above the buttons, nothing moves as it loads, a small phone
    today = D0.isoformat()
    for who, first, w, h in (("in", "Rob", 393, 700), ("long", "Christopher-Alexander", 360, 640), ("out", "", 375, 553)):
        page = new_page(who != "out", w, h, extra=(f"localStorage.setItem('pe-name', '{first}');" if first else "") + (f"localStorage.setItem('pe-streak', JSON.stringify({{n: 121, last: '{today}'}}));" if who != "out" else ""))
        try:
            page.reload(); page.wait_for_timeout(900)
            y = page.evaluate("(() => { const t = s => document.querySelector(s).getBoundingClientRect(), h = document.querySelector('#st-hello'); return {hello: h.hidden ? null : t('#st-hello').bottom <= t('#st-play').top && t('#st-hello').top >= t('.lg-tag').bottom, btns: ['#st-play', '#st-alt', '#st-rep'].map(s => [Math.round(t(s).left), Math.round(t(s).width), Math.round(t(s).height)].join()), right: t('#acct').left > innerWidth / 2, fits: document.querySelector('#start').scrollHeight <= innerHeight && document.querySelector('#start').scrollWidth <= innerWidth, top: t('#st-play').top}; })()")
            page.screenshot(path=str(OUT / f"v9.0-start-{who}.png"))
            # before the app's code runs: the page alone, with what was kept last time
            page.route("**/js/main.js*", lambda r: r.abort()); page.reload(); page.wait_for_timeout(300); first_top = page.evaluate("document.querySelector('#st-play').getBoundingClientRect().top")
            record(y["hello"] is (None if who == "out" else True) and len(set(y["btns"])) == 1 and y["right"] and y["fits"] and abs(first_top - y["top"]) <= 1,
                   name + f": the start screen ({who}, {w}x{h}): the greeting above three buttons alike, the account top right, nothing moves as it loads, no scrolling", f"{y} before {first_top}")
        except Exception as e: record(False, name + f": the start screen ({who}) stopped with an error", " ".join(str(e).split())[:300])
        page.close()

    # 4: Daily endgames in the reports
    for who, w in (("out", 360), ("free", 393)):
        st["acct"] = "free"; st["rows"] = [game]; page = new_page(who != "out", w)
        try:
            page.click("#st-rep"); page.wait_for_timeout(1500); asks = page.is_visible("#rp-out")
            page.select_option("#rp-rep", "daily"); page.wait_for_selector("#daily-r .crs-r", timeout=5000); page.wait_for_timeout(200)
            head = page.evaluate("(() => { const s = document.querySelector('#rp-rep').getBoundingClientRect(), f = document.querySelector('#dh-fb').getBoundingClientRect(), h = document.querySelector('#rp-home').getBoundingClientRect(), x = document.querySelector('#rp-rep'); return [s.right <= h.left, f.top > h.bottom && Math.abs(f.right - h.right) < 1.5, h.right <= innerWidth, x.scrollWidth <= x.clientWidth, document.querySelectorAll('#reports .rp-fb').length && getComputedStyle(document.querySelector('#rp-fb')).display === 'none', getComputedStyle(document.querySelector('#rp-in')).display === 'none']; })()")
            page.screenshot(path=str(OUT / f"v9.0-daily-{who}.png"))
            page.click("#dh-fb"); page.select_option("#dh-cat", "rook"); page.wait_for_timeout(100); sub = page.inner_text("#dh-sub"); page.keyboard.press("Escape"); page.wait_for_timeout(100); shut = not page.is_visible("#dh-filt") and page.is_visible("#reports")
            page.click('#dh-tab [data-row="D1000001"]'); page.wait_for_timeout(900)
            if who == "out":
                page.click("#dh-tab .crs-r.open .crs-go"); page.wait_for_timeout(100); back = page.inner_text("#dh-tab .dh-say").startswith("Sign in to replay")
            else:
                page.click("#dh-tab .row.gl"); page.wait_for_timeout(1100); g = page.is_visible("#game-v"); page.click("#g-back"); page.wait_for_timeout(1100); g = g and page.is_visible("#dh-tab .row.gl")
                page.click("#dh-tab .crs-r.open .crs-go"); page.wait_for_timeout(1200); p = [app(page, "G.idOf(G.fen0)"), page.is_visible("#reports"), page.is_visible("#start"), page.get_attribute("#home", "aria-label")]
                page.click("#home"); page.wait_for_timeout(2200); r = [page.input_value("#rp-rep"), page.is_visible("#dh-tab .row.gl"), page.inner_text("#dh-sub")]
                back = g and p == ["D1000001", False, False, "Back to My progress"] and r == ["daily", True, sub] or f"{g} {p} {r}"
            page.select_option("#rp-rep", "ended"); page.wait_for_timeout(300); other = not page.is_visible("#daily-r") and (page.is_visible("#rp-out") if who == "out" else page.is_visible("#rp-fb") and page.is_visible("#rp-in"))
            page.select_option("#rp-rep", "daily"); page.wait_for_timeout(300); page.click("#rp-home"); page.wait_for_timeout(1200); start = page.is_visible("#st-play")
            page.click("#st-rep"); page.wait_for_timeout(1500); kept = page.input_value("#rp-rep") == "ended"   # v10.3: from the start screen, always Endgames
            record(asks == (who == "out") and head == [True] * 6 and sub == "6 endgames" and shut and back is True and other and start and kept,
                   name + f": Daily endgames in the reports ({who}, {w}px): the heading in full, its own filter, play and back with the row open, the others unchanged, and Endgames next time", f"asks {asks} {head} {sub} {shut} back {back} other {other} start {start} kept {kept}")
        except Exception as e: record(False, name + f": Daily endgames in the reports ({who}) stopped with an error", " ".join(str(e).split())[:300])
        done(page, "reports " + who)
    st["rows"] = []; page = new_page()
    try:
        page.click("#st-rep"); page.wait_for_timeout(1500)
        record(page.is_visible("#rp-new") and not page.is_visible("#rp-in"), name + ": My progress with no games yet: a friendly line")
    except Exception as e: record(False, name + ": no games yet stopped with an error", " ".join(str(e).split())[:300])
    done(page, "no games")

    # 2: the live evaluation on Set up a position
    page = new_page(False, 360)
    try:
        page.click("#st-alt"); page.wait_for_timeout(900); page.click("#pick-edit"); page.wait_for_timeout(300); msg = lambda: page.inner_text("#ed-msg")
        def fen(f, wait="document.querySelector('#ed-msg').textContent.includes('Evaluation') && !document.querySelector('#ed-msg').textContent.includes('…')"):
            page.fill("#ed-fen", f); page.click("#ed-load"); page.wait_for_function(wait, timeout=15000); page.wait_for_timeout(1500); return msg()
        one = page.evaluate("import('./js/controls.js').then(c => c.TRAY.length)"); lines = []
        st["tb"] = {"category": "win", "dtm": 27, "moves": []}; a = fen("8/8/5k2/8/8/8/K7/1Q6 w - - 0 1")
        for k in ("wk", "bk", "wn", "bn", "wb", "wp"):
            page.click(f'#ed-tray [data-k="{k}"]'); page.wait_for_timeout(60); lines.append([msg(), page.evaluate("document.querySelector('#ed-msg').getBoundingClientRect().height < 24")])
        page.click('#ed-tray [data-k="wp"]'); page.wait_for_timeout(60); alone = msg()
        page.locator("#ed-msg").scroll_into_view_if_needed(); page.screenshot(path=str(OUT / "v9.0-set-up.png"))
        st["tb"] = {"category": "draw", "moves": []}; b = fen("8/8/5k2/8/8/8/K7/1N6 w - - 0 1"); st["tb"] = {"category": "loss", "dtm": -30, "moves": []}; c = fen("8/8/5K2/8/8/8/k7/1Q6 b - - 0 1"); page.wait_for_timeout(1500)
        st["tb"] = None; d = fen("4k3/pppp4/8/8/8/8/PPPP4/3RK3 w - - 0 1")
        page.click('#ed-tray [data-k="x"]'); page.click('#ed-board [data-sq="e8"]'); page.wait_for_timeout(200); no = [msg(), page.is_disabled("#ed-play")]
        record(a == "Loaded · Evaluation M14" and all(t.startswith("Tap to place the ") and t.endswith(" · Evaluation M14") and one_line for t, one_line in lines) and alone == "Evaluation M14" and b.endswith("Evaluation Draw") and "swapped" in c and c.endswith("Black wins")
               and " · Evaluation +" in d and no == ["Each side needs exactly one king.", True], name + ": Set up a position (360px): the evaluation after the line, on one line; mate, Draw, Black wins, Stockfish's figure; a problem shows alone", f"{a!r} {lines} {alone!r} {b!r} {c!r} {d!r} {no}")
    except Exception as e: record(False, name + ": the live evaluation stopped with an error", " ".join(str(e).split())[:300])
    done(page, "Set up a position")

    # 2: and on the admin page
    st["acct"] = "admin"; st["tb"] = None; page = new_page(path="", extra="localStorage.setItem('pe-admin', '1');")
    try:
        page.goto(base + "admin.html"); page.wait_for_timeout(1500)
        page.evaluate("[...document.querySelectorAll('button')].find(b => /new/i.test(b.textContent + (b.getAttribute('aria-label') || ''))).click()"); page.wait_for_timeout(400)
        if page.locator("#ed-stats").count() == 0: page.evaluate("[...document.querySelectorAll('button')].filter(b => /daily/i.test(b.textContent) && b.offsetParent).pop().click()"); page.wait_for_timeout(500)
        tile = lambda: page.evaluate("(() => { const s = document.querySelectorAll('#ed-stats .st')[1]; return [s.querySelector('.v').textContent, s.querySelector('.by').textContent.trim(), s.classList.contains('bad'), document.querySelector('#fm').start_eval.value]; })()")
        def put(f, w=3000):
            page.fill("#ed-fen", f); page.keyboard.press("Enter"); page.wait_for_timeout(w); return tile()
        a = put("4k3/pppp4/8/8/8/8/PPPP4/3RK3 w - - 0 1"); page.screenshot(path=str(OUT / "v9.0-admin-live.png"))
        b = put("3rk3/pppp4/8/8/8/8/PPPP4/4K3 w - - 0 1")
        st["tb"] = {"category": "win", "dtm": 27, "moves": []}; c = put("8/8/5k2/8/8/8/K7/1Q6 w - - 0 1"); st["tb"] = {"category": "draw", "moves": []}; d = put("8/8/5k2/8/8/8/K7/1N6 w - - 0 1")
        page.fill("#fm [name=start_eval]", "3.3"); st["tb"] = None; e_ = put("4k3/pppp4/8/8/8/8/PPPP4/2R1K3 w - - 0 1")
        record(a[0].startswith("+") and a[1:3] == ["Stockfish", False] and float(a[3]) > 1.5 and b[0].startswith("−") and b[2] and c == ["M14", "Tablebase", False, ""] and d[:3] == ["Draw", "Tablebase", True] and float(d[3]) == 0 and e_[3] == "3.3",
               name + ": admin: the Evaluation tile follows the board, red when White isn't winning; Start evaluation fills in unless typed", f"{a} {b} {c} {d} {e_}")
    except Exception as e: record(False, name + ": the admin tile stopped with an error", " ".join(str(e).split())[:300])
    done(page, "admin")


def v891_checks(browser, base_url):
    """v8.9.1: Black's toughest defence with 6 or 7 pieces, a course's own copy of a position, the admin Tip heading, archiving."""
    import json, datetime, urllib.parse
    name = "v8.9.1"; base = base_url.rsplit("/", 1)[0] + "/"
    ok = lambda route, body, s=200: route.fulfill(status=s, content_type="application/json", headers={"Access-Control-Allow-Origin": "*"}, body=json.dumps(body))
    D0 = datetime.date.today().isoformat(); AT = D0 + "T09:00:00Z"
    auth = "localStorage.setItem('pe-auth', JSON.stringify({access_token: 't.e30.x', refresh_token: 'r1', expires_at: Math.floor(Date.now() / 1000) + 3600, email: 't@example.com', id: 'u1'}));"
    def start(url, sb, signed=True, sf=False, tb=None):
        page = browser.new_page(viewport={"width": 360, "height": 800}); page.errors = []
        page.on("pageerror", lambda e: page.errors.append(str(e) + " @ " + (e.stack or "")[:300]))
        page.route("**/*.supabase.co/**", sb); page.route("**/tablebase.lichess.ovh/**", tb or (lambda r: r.abort()))
        if not sf: page.route("**/stockfish-*", lambda r: r.abort())
        page.add_init_script("try { localStorage.setItem('pe-howto', '1'); localStorage.setItem('pe-name-asked', '1');" + (auth if signed else "") + "} catch (e) {}")
        page.goto(url); return page

    # 1: a tied list goes to Stockfish, limited to the moves that keep the result
    LOST = "8/6k1/4r1p1/8/7Q/3P4/3K3P/8 b - - 0 1"; DRAWN = "8/8/4k3/8/3r4/3P1K2/3R3P/8 b - - 0 1"; WON = "8/6k1/4r1p1/8/8/3P4/3K3P/8 b - - 0 1"; FIVE = "8/6k1/4r3/8/7Q/8/3K3P/8 b - - 0 1"; WHITE = "8/8/8/3k4/3R4/3p1K2/3r3p/8 w - - 0 1"
    down = [False]
    def tb(route):
        if down[0]: return route.abort()
        fen = urllib.parse.parse_qs(urllib.parse.urlparse(route.request.url).query)["fen"][0]; k = fen.split(" ")[0]
        mv = lambda c, *us: [{"uci": u, "san": u, "category": c, "dtm": None, "dtz": 1} for u in us]
        if k == LOST.split(" ")[0]: return ok(route, {"category": "loss", "dtm": None, "moves": mv("win", "e6e1", "e6e2", "e6e3", "g7f7", "g7f8", "g7g8", "e6a6", "e6f6", "e6e5", "e6e4", "e6d6", "e6c6", "e6b6", "e6e7", "e6e8", "g6g5")})
        if k == DRAWN.split(" ")[0]: return ok(route, {"category": "draw", "dtm": None, "moves": mv("draw", "d4d8", "d4d7") + mv("win", "e6e5", "d4d3")})
        if k == WON.split(" ")[0]: return ok(route, {"category": "win", "dtm": None, "moves": mv("loss", "g6g5", "e6e5")})
        if k == FIVE.split(" ")[0]: return ok(route, {"category": "loss", "dtm": -20, "moves": [{"uci": "e6e1", "san": "Re1", "category": "win", "dtm": 19}, {"uci": "g7f7", "san": "Kf7", "category": "win", "dtm": 15}]})
        if k == WHITE.split(" ")[0]: return ok(route, {"category": "draw", "dtm": None, "moves": mv("draw", "d4d8", "d4d7") + mv("win", "d4d3")})
        return ok(route, {"category": "unknown", "moves": []})
    page = start(base, lambda r: ok(r, []), False, True, tb)
    try:
        page.wait_for_function("typeof PE !== 'undefined' && PE.Engine.kind === 'stockfish'", timeout=30000)
        play = lambda fen, elo: page.evaluate("([f, e]) => import('./js/tablebase.js').then(t => t.enginePlay(f, e === 'full' ? Infinity : e))", [fen, elo])
        an = lambda fen: page.evaluate("f => import('./js/tablebase.js').then(t => t.analyseBoth(f))", fen)
        lost = [play(LOST, 2800), play(LOST, "full")]; safe = ("g7f7", "e6a6", "e6f6", "e6e5", "e6d6", "e6c6", "e6b6", "g7g8", "g7f8")
        record(all(m in safe for m in lost), name + ": 7 pieces and lost: Black doesn't give the rook away with the tablebase's first move, at Master and Grandmaster", str(lost))
        dr = [play(DRAWN, 2800), play(DRAWN, "full")]; w = an(WHITE)
        record(all(m in ("d4d8", "d4d7") for m in dr) and w["best"] in ("d4d8", "d4d7") and w["s"] == 0, name + ": a draw is never thrown away: only the moves that keep it, for Black and for your hints", f"{dr} {w}")
        rest = [play(WON, 2800), play(FIVE, 2800), an(FIVE)["best"], an(LOST)["best"]]
        record(rest[:3] == ["g6g5", "e6e1", "e6e1"] and rest[3] in safe, name + ": winning, or 5 pieces, plays the tablebase's own move; the analysis follows the same rule", str(rest))
        down[0] = True; off = play("8/6k1/4r1p1/8/6Q1/3P4/3K3P/8 b - - 0 1", 2800)
        record(bool(off), name + ": without the tablebase, Stockfish still moves", str(off))
    except Exception as e: record(False, name + ": the tablebase and Stockfish stopped with an error", " ".join(str(e).split())[:300])
    record(not real_errors(page), name + ": no errors in the page (tablebase)", "; ".join(page.errors[:3])); page.close()

    # 2: a course's own copy, with the same pieces as a favourite daily, or as today's endgame
    F = "7k/5Q2/6K1/8/8/8/8/8 w - - 0 1"; TF = "4k3/8/8/8/8/K7/2R5/3R4 w - - 0 1"
    st = {"today": TF, "sent": [], "tips": [], "fav": []}
    pos = lambda i, t: {"id": i, "fen": F, "title": t, "theme": "", "difficulty": "grandmaster", "tries": 0, "wins": 0, "wins_in_row": 0}
    def sb(route):
        u = route.request.url; body = json.loads(route.request.post_data or "{}") if route.request.method == "POST" and "/rpc/" in u else {}
        if "/rpc/my_courses" in u: return ok(route, {"current": "tough", "courses": [{"id": "tough", "name": "Tough ones", "description": "", "status": "live", "kind": "official", "level": "grandmaster", "positions": 1, "stages": [0, 0, 0, 0, 1]}]})
        if "/rpc/my_course_positions" in u: return ok(route, [pos("T8000001", "Course copy")])
        if "/rpc/player_course" in u: return ok(route, {"id": "C1000001", "name": "Shared set", "by": "Rob", "status": "shared", "mine": False, "level": "master", "positions": [pos("T8000001", "Course copy")]})
        if "/rpc/position_tip" in u: st["tips"].append(body.get("p_id")); return ok(route, "[study]\n**Evaluate**\nLook." if str(body.get("p_id")).startswith("T") else "A short tip")
        if "/rpc/record_try" in u: st["sent"].append(body); return ok(route, {})
        if "/rpc/set_favourite" in u: st["fav"].append((body.get("p_id"), body.get("p_on"))); return ok(route, None)
        if "/rest/v1/favourites" in u: return ok(route, [{"position_id": "D8000001", "created_at": AT, "removed_at": None, "positions": {"id": "D8000001", "fen": F, "title": "Sun 20 Dec 2026", "is_mine": False, "difficulty": "grandmaster", "created_at": AT, "endgame_category": "queen"}}])
        if "/rest/v1/positions" in u: return ok(route, [{"id": "D8000002" if st["today"] == TF else "D8000001", "fen": st["today"], "title": "Today", "daily_date": D0, "difficulty": "master", "set_by_name": "Rob", "source": None}])
        if "/rest/v1/profiles" in u: return ok(route, [{"account_type": "free", "first_name": "Rob"}])
        return ok(route, [])
    look = "() => ({head: document.querySelector('#gt .ht').textContent, sub: document.querySelector('#gt .hs').textContent, kind: document.querySelector('#gt .gi').dataset.kind, tip: document.querySelector('#tip-b').textContent.trim(), id: PE.G.idOf(PE.G.fen0), heart: document.querySelector('#fav').getAttribute('aria-pressed')})"
    COPY = {"head": "Tough ones", "sub": "Course copy", "kind": "training", "tip": "Study", "id": "T8000001", "heart": "false"}
    def mate(page):
        page.click('[data-sq="f7"]'); page.click('[data-sq="f8"]')
    for today in (TF, F):
        st.update(today=today, sent=[], tips=[], fav=[]); what = "a favourite daily" if today == TF else "today's endgame"
        page = start(base, sb)
        try:
            page.wait_for_function("typeof PE !== 'undefined'", timeout=10000); page.wait_for_timeout(700)
            page.click("#st-alt"); page.wait_for_selector("#pick-grid .crs-l", timeout=8000); page.click("#pick-grid .crs-l"); page.wait_for_selector('#course [data-row="T8000001"]', timeout=8000)
            page.click('#course .crs-go[data-pid="T8000001"]'); page.wait_for_timeout(900)
            one = page.evaluate(look); page.screenshot(path=str(OUT / f"v8.9.1-course-{'fav' if today == TF else 'today'}.png"))
            daily = page.evaluate("import('./js/clock.js').then(c => c.clockEnds())")
            mate(page)
            for _ in range(60):
                if st["sent"]: break
                page.wait_for_timeout(500)
            s = [(x.get("p_position_id"), x.get("p_strength"), x.get("p_result")) for x in st["sent"]]
            pgn = page.evaluate("PE.gamePgn ? 1 : 0")
            page.wait_for_selector("#endagain", state="visible", timeout=15000) if not page.is_visible("#streak") else page.click("#streak")
            page.wait_for_timeout(600); page.evaluate("document.querySelector('#endagain').click()"); page.wait_for_timeout(1500); again = page.evaluate(look)
            page.click("#fav"); page.wait_for_timeout(400)
            record(one == COPY and again == dict(COPY) and s == [("T8000001", "2200", "win")] and daily is False and st["fav"][:1] == [("T8000001", True)] and pgn,
                   name + f": Play on a course opens the course's own copy when the pieces are also {what}: heading, Study, Master, saved result, Play again, heart", f"{one} again {again} sent {s} clock ends {daily} fav {st['fav']}")
            page.click("#home"); page.wait_for_timeout(900)
            if page.is_visible("#course"): page.click("#crs-x"); page.wait_for_timeout(300)   # v9.2: back to the course first
            if page.is_visible("#pick"): page.click("#pick-x"); page.wait_for_timeout(900)
            tick = page.evaluate("import('./js/storage.js').then(s => [s.readWins(PE.TODAY.fen, PE.TODAY.id), localStorage.getItem('pe-won-day')])")
            page.click("#st-play"); page.wait_for_timeout(1300); t = page.evaluate(look)
            record(tick == [0, None] and t["head"] == "Today’s endgame" and t["kind"] == "daily" and t["id"] == ("D8000002" if today == TF else "D8000001") and t["tip"] == "Tip", name + f": Today's endgame afterwards is still the daily, not ticked by the course game ({what})", f"{tick} {t}")
            page.click("#home"); page.wait_for_timeout(900); page.click("#st-rep"); page.wait_for_timeout(1500); page.click("#rp-hb"); page.wait_for_timeout(200); page.click('#er-tab .crs-go[data-pid="D8000001"]'); page.wait_for_timeout(900); f = page.evaluate(look)
            record(f["id"] == "D8000001" and f["kind"] == "daily" and f["heart"] == "true", name + f": the favourite still opens the daily ({what})", str(f))
        except Exception as e: record(False, name + f": a course's own copy ({what}) stopped with an error", " ".join(str(e).split())[:300])
        record(not real_errors(page), name + f": no errors in the page ({what})", "; ".join(page.errors[:3])); page.close()
    for signed in (True, False):
        page = start(base + "?c=C1000001", sb, signed)
        try:
            page.wait_for_selector("#pcp .pc-prow", timeout=10000); page.wait_for_timeout(500); page.click("#pcp .pc-prow"); page.wait_for_timeout(1200); one = page.evaluate(look)
            record((one["head"], one["sub"], one["id"], one["tip"]) == ("Shared set", "Course copy", "T8000001", "Study"), name + f": the same from a shared course's page ({'signed in' if signed else 'signed out'})", str(one))
        except Exception as e: record(False, name + ": a shared course's page stopped with an error", " ".join(str(e).split())[:300])
        record(not real_errors(page), name + ": no errors in the page (shared course)", "; ".join(page.errors[:3])); page.close()

    # 3, 4: the admin page
    row = lambda i, t, **k: {**{"id": i, "fen": "8/5k2/8/3K4/8/8/3P4/8 w - - 0 1", "title": t, "difficulty": "master", "daily_date": None, "start_eval": None, "source": None, "notes": "", "set_by_name": None, "material": "", "endgame_category": "pawn", "based_on": None,
        "created_by": "u1", "created_at": "2026-12-01T10:00:00Z", "status": "confirmed", "num": None, "fen_key": None, "is_daily": i[0] == "D", "theme": "", "tip": None, "training_course": None}, **k}
    ROWS = [row("D1000001", "Day", daily_date=(datetime.date.today() + datetime.timedelta(days=2)).isoformat()), row("T1000001", "Played"), row("T1000002", "Fresh"), row("T1000003", "Other")]
    calls = []; has = [True]
    def adm(route):
        u = route.request.url; b = json.loads(route.request.post_data or "{}") if route.request.method == "POST" and "/rpc/" in u else {}
        fn = u.split("/rpc/")[1].split("?")[0] if "/rpc/" in u else ""
        if fn: calls.append((fn, b.get("p_id")))
        if fn == "admin_delete_position":
            if b["p_id"] in ("T1000001", "D1000001"): return ok(route, {"code": "P0001", "message": "in_use", "details": "Someone has already played this position, so it can’t be deleted."}, 400)
            return route.fulfill(status=204, body="")
        if fn == "admin_archive_position": return ok(route, row(b["p_id"], "Played", status="archived")) if has[0] else ok(route, {"message": "not there"}, 404)
        if fn == "admin_confirm_position": return ok(route, row(b["p_id"], "Played"))
        if "/rest/v1/positions" in u and "or=" in u: return ok(route, ROWS)
        if "/rest/v1/profiles" in u: return ok(route, [{"account_type": "admin"}])
        return ok(route, [])
    page = start(base + "admin.html", adm)
    try:
        ids = lambda: page.locator("#grid .ad-t[data-id]").evaluate_all("e => e.map(x => x.dataset.id)")
        def go(i): page.evaluate("i => { location.hash = '#p=' + i; }", i); page.wait_for_timeout(400)
        def delete(): page.click("#t-del"); a = page.inner_text("#ask-t"); page.click("#ask-yes"); page.wait_for_timeout(600); return a
        page.wait_for_selector("#grid .ad-t[data-id]", timeout=15000); page.click('#f-type button[data-v="training"]')
        heads = []
        for i in ("D1000001", "T1000001"):
            go(i); heads.append(page.evaluate("(() => { const h = document.querySelector('#h-tip'); return [h.textContent, h.parentNode.textContent.includes('Shown before'), h.getClientRects().length, h.offsetHeight < 30]; })()"))
        page.screenshot(path=str(OUT / "v8.9.1-admin-tip.png"), full_page=True)
        page.evaluate("location.hash = '#new-training'"); page.wait_for_timeout(400); heads.append(page.text_content("#h-tip"))
        record(heads == [["Tip for D1000001", False, 1, True], ["Tip for T1000001", False, 1, True], "Tip"], name + ": admin: Tip for and the position's code, nothing to its right; Tip for a new one", str(heads))
        has[0] = False; go("T1000001"); delete(); old = page.inner_text("#msg"); has[0] = True
        asked = delete(); said = page.inner_text("#msg"); page.click("#ed-back"); page.wait_for_timeout(300); left = ids()   # v10.11: on to the next one
        page.select_option("#f-status", "archived"); page.wait_for_timeout(100); arch = ids(); page.screenshot(path=str(OUT / "v8.9.1-admin-archived.png"))
        go("T1000001"); pill = [page.inner_text("#edit-v .ad-eh2 .pill").lower(), page.inner_text("#t-conf").strip(), page.is_disabled("#t-del")]; page.screenshot(path=str(OUT / "v8.9.1-admin-restore.png"))
        page.click("#t-conf"); page.wait_for_timeout(500); back = [page.inner_text("#msg"), page.inner_text("#edit-v .ad-eh2 .pill").lower(), page.inner_text("#t-conf").strip()]
        page.click("#ed-back"); page.wait_for_timeout(300); page.select_option("#f-status", "all"); page.wait_for_timeout(100); all3 = ids()
        record("archived instead" in asked and said == "T1000001 has been played, so it was archived, not deleted." and left == ["T1000002", "T1000003"] and arch == ["T1000001"] and pill == ["archived", "Restore", True]
               and back == ["Restored T1000001.", "confirmed", "Position confirmed"] and all3 == ["T1000001", "T1000002", "T1000003"] and "can’t be deleted" in old,
               name + ": admin: deleting a played training position archives it (only under Archived), Restore brings it back; before the database change, the message as before", f"{asked!r} {said!r} {left} {arch} {pill} {back} {all3} {old!r}")
        go("T1000002"); delete(); gone = [page.inner_text("#msg")]; page.click("#ed-back"); page.wait_for_timeout(300); gone.append(ids())
        page.click('#f-type button[data-v="daily"]'); opts = page.locator("#f-status option").evaluate_all("e => e.map(x => x.value)"); go("D1000001"); calls.clear(); delete(); d = page.inner_text("#msg")
        record(gone == ["Deleted T1000002.", ["T1000001", "T1000003"]] and "archived" not in opts and "can’t be deleted" in d and not any(c[0] == "admin_archive_position" for c in calls), name + ": admin: an unplayed one is deleted; a played daily is still refused", f"{gone} {opts} {d!r} {calls}")
    except Exception as e: record(False, name + ": admin stopped with an error", " ".join(str(e).split())[:300])
    record(not real_errors(page), name + ": no errors in the page (admin)", "; ".join(page.errors[:3])); page.close()


# v9.1: the Courses page (tap a board to play, names, pencils, progress, + board and Add a position, every course in
# order, Do this course, Share, Players, a course's page), Change course gone; today's endgame in the Daily
# endgames list; "you've completed 3 daily endgames" with no streak.
def v91_checks(browser, base_url):
    import json, re
    from datetime import datetime, timedelta
    try:
        from zoneinfo import ZoneInfo
        today = datetime.now(ZoneInfo("Europe/London")).date()
    except Exception:
        today = datetime.now().date()
    TF = "6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1"   # today's endgame: Ra8 mates
    F = ["8/8/4k3/8/4P3/4K3/8/8 w - - 0 1", "8/8/8/8/8/1k6/8/K1R5 w - - 0 1", "8/8/8/3k4/8/8/3K4/3Q4 w - - 0 1", "8/5k2/8/4PK2/8/8/r7/7R w - - 0 1",
         "8/8/8/8/8/k7/2R5/2K5 w - - 0 1", "8/8/8/4k3/8/3Q4/3K4/8 w - - 0 1", "8/8/3k4/8/8/3BB3/3K4/8 w - - 0 1", "6k1/8/6K1/8/8/8/8/R7 w - - 0 1"]
    def P(id, f, t, tries=0, wins=0, run=0): return {"id": id, "fen": f, "title": t, "difficulty": "beginner", "theme": None, "tries": tries, "wins": wins, "wins_in_row": run}
    def world(kind, wins=0, streak=0, sl=None, name="Rob", empty=False):
        tough = [P("T1%06d" % i, F[i], ["Trade into a won pawn ending", "Rook", "Queen mates", "Hold on", "Ladder", "Two", "Bishops"][i], *[(5, 4, 3), (3, 1, 0), (2, 0, 0), (1, 0, 0), (0, 0, 0), (0, 0, 0), (0, 0, 0)][i]) for i in range(7)]
        return {"kind": kind, "calls": [], "sent": [], "current": "kp", "hearts": ["kp"], "swap": None, "wins": wins, "streak": streak, "sl": sl, "name": name, "fail": set(), "new": 0,
            "mine": [] if empty else [
                {"id": "C1000001", "name": "Ted’s tough simplification", "description": "For a rainy day", "status": "shared", "official": False, "doing": 12, "sharing": 1, "level": "grandmaster", "rows": tough},
                {"id": "C1000002", "name": "Rook endgames intermediate xyz", "description": None, "status": "draft", "official": False, "doing": 0, "sharing": 0, "level": "master",
                 "rows": [P("U2000001", F[3], "Active rook, extra pawn on the h", 3, 2, 1), P("D2000002", F[1], "Mon 7 Dec 2026"), P("T2000003", F[2], "Queen")]},
                {"id": "C1000003", "name": "Club night", "description": None, "status": "shared", "official": False, "doing": 2, "sharing": 1, "level": "beginner", "rows": [P("U300000%d" % i, F[i], "Club %d" % i) for i in range(4)]},
                {"id": "C1000004", "name": "Gone", "description": None, "status": "hidden", "official": False, "doing": 0, "sharing": 0, "level": None, "rows": [P("U3000009", F[4], "Hid")]}],
            "others": [{"id": "kp", "name": "King and pawn", "description": "Every player needs these", "status": "live", "kind": "official", "level": "beginner", "rows": [P("T4%06d" % i, F[i % 8], "KP %d" % i, *((4, 3, 3) if i == 0 and kind != "out" else (0, 0, 0))) for i in range(30)]},
                       {"id": "C5000001", "name": "Ann’s mates", "description": "", "status": "shared", "official": True, "kind": "official", "level": "beginner", "by": "Ann", "rows": [P("T5000001", F[1], "Mate one", *((9, 9, 3) if kind != "out" else (0, 0, 0)))]},
                       {"id": "C5000002", "name": "Aaa untouched", "description": "", "status": "shared", "official": True, "kind": "official", "level": "beginner", "by": "Ann", "rows": [P("T5000002", F[2], "Mate two")]},
                       {"id": "C6000001", "name": "Sam’s rook lessons", "description": "Rooks", "status": "shared", "official": False, "kind": "player", "level": "intermediate", "by": "Sam", "share": False, "rows": [P("U6000001", F[7], "Cut off", 2, 1, 1)]}],
            "favs": [("U2000001", F[3], "Active rook, extra pawn on the h", True), ("D2000002", F[1], "Mon 7 Dec 2026", False), ("T9000001", F[6], "Two bishops", False), ("U9999999", F[7], "Someone else’s", False)],
            "saved": [("U9000002", F[5], "Queen and king", True)], "pl": True}
    HW = [None]   # the world being asked (v9.2: its hearts)
    def stage(r): return 0 if r["tries"] >= 4 and r["wins_in_row"] >= 3 else 1 if r["tries"] >= 3 and r["wins"] else 2 if r["tries"] > 1 else 3 if r["tries"] else 4
    def cj(c, mine):
        return {"id": c["id"], "name": c["name"], "description": c["description"], "status": c["status"], "kind": "official" if c.get("official") or c.get("kind") == "official" else "player", "official": c.get("official", False), "mine": mine,
                "by": c.get("by", "Rob"), "share": c.get("share", False), "level": c["level"], "positions": len(c["rows"]), "stages": [sum(stage(r) == s for r in c["rows"]) for s in range(5)], "games": sum(r["tries"] for r in c["rows"]), "hearted": c["id"] in HW[0]["hearts"], "hearted_at": "2026-12-%02dT10:00:00Z" % (10 + HW[0]["hearts"].index(c["id"])) if c["id"] in HW[0]["hearts"] else None,
                "next": next(({"id": r["id"], "fen": r["fen"], "title": r["title"]} for r in c["rows"] if stage(r)), None)}
    def handler(w):
        def h(route):
            u = route.request.url; ok = lambda b: route.fulfill(status=200, content_type="application/json", body=json.dumps(b))
            try: a = json.loads(route.request.post_data or "{}")
            except Exception: a = {}
            fn = u.split("/rpc/")[1].split("?")[0] if "/rpc/" in u else None
            HW[0] = w
            if fn: w["calls"].append((fn, a))
            if fn in w["fail"]: return route.fulfill(status=500, content_type="application/json", body='{"message":"no"}')
            out = "Bearer t." not in route.request.headers.get("authorization", "")
            by = {c["id"]: c for c in w["mine"] + w["others"]}
            if "/rest/v1/positions" in u:
                if "daily_date" in u: return ok([{"id": "D7000001", "fen": TF, "title": today.strftime("%a %d %b %Y"), "material": "", "daily_date": today.isoformat(), "set_by_name": "Rob", "source": None, "difficulty": "master"}])
                return ok([{"tip": None}])
            if "/rest/v1/profiles" in u:
                return ok([{"streak": w["streak"], "streak_last_day": w["sl"], "daily_wins": w["wins"], "daily_wins_last_day": None, "rating": 700, "rated_games": 3, "first_name": w["name"], "player_name": "Rob_B", "account_type": "admin" if w["kind"] == "admin" else "free", "avatar": None}])
            if "/rest/v1/favourites" in u and route.request.method == "GET":
                f = lambda x, gone: {"position_id": x[0], "created_at": "2026-12-10T10:00:00Z", "removed_at": "2026-12-10T10:00:00Z" if gone else None, "positions": {"id": x[0], "fen": x[1], "title": x[2], "is_mine": x[3], "difficulty": "beginner", "created_at": None, "endgame_category": "rook"}}
                return ok([f(x, False) for x in w["favs"]] + [f(x, True) for x in w["saved"]])
            if fn == "past_dailies":
                return ok([{"id": "D70000%02d" % (i + 1), "day": (today - timedelta(days=i)).isoformat(), "title": (today - timedelta(days=i)).strftime("%a %d %b %Y"), "fen": TF if i == 0 else F[i % 8], "level": "master", "category": "rook", "tries": 0, "last_result": None} for i in range(12)])
            if fn == "my_courses": return ok({"current": "kp-beginner" if out else w["current"], "courses": [cj(c, False) for c in w["others"] if (not out or c.get("kind") == "official") and c["id"] not in w.get("unseen", ())] + ([] if out else [cj(c, True) for c in w["mine"] if c["status"] != "hidden"])})
            if fn == "my_player_courses": return ok([dict(id=c["id"], name=c["name"], description=c["description"], by="Rob", status=c["status"], official=c["official"], level=c["level"], positions=len(c["rows"]), fens=[r["fen"] for r in c["rows"]], ids=[r["id"] for r in c["rows"]], rows=c["rows"], doing=c["doing"], sharing=c["sharing"]) for c in w["mine"]])
            if fn == "my_course_positions": return ok(by[a["p_course"]]["rows"] if a["p_course"] in by else [])
            if fn == "player_course": c = by[a["p_code"]]; return ok(dict(cj(c, c in w["mine"]), positions=c["rows"], doing=False))
            if fn == "heart_course":
                if a["p_on"] and w["swap"] and not a["p_swap"]: return ok({"hearted": False, "swap": w["swap"]})
                if a["p_on"]: w.get("unseen", set()).discard(a["p_course"])
                w["hearts"] = [x for x in w["hearts"] if x != a["p_course"] and not (a["p_swap"] and w["swap"] and x == w["swap"]["id"])] + ([a["p_course"]] if a["p_on"] else [])
                w["current"] = w["hearts"][-1] if w["hearts"] else "kp"; return ok({"hearted": a["p_on"]})
            if fn == "share_player_course": by[a["p_id"]]["status"] = "shared" if a["p_share"] else "draft"; return ok(by[a["p_id"]]["status"])
            if fn == "course_players":
                return ok({"players": [{"name": "KnightOwl_12", "avatar": None, "last": today.isoformat(), "positions": [{"id": r["id"], "tries": 3, "wins": 2, "stage": 1} for r in by[a["p_code"]]["rows"]]}] if w["pl"] else [], "others": 1 if w["pl"] else 0})
            if fn == "add_to_course":
                c = by[a["p_id"]]; know = {x[0]: x for x in w["favs"] + w["saved"]}
                c["rows"] = [r for r in c["rows"] if r["id"] != a["p_position"]]
                if a["p_add"]: x = know[a["p_position"]]; c["rows"].append(P(x[0], x[1], x[2]))
                return ok(len(c["rows"]))
            if fn == "save_position":
                w["new"] += 1; x = ("U77%05d" % w["new"], a.get("p_fen"), "Position", True); w["saved"].append(x)
                return ok([{"id": x[0], "fen": x[1], "title": x[2], "mine": True}])
            if fn == "record_try":
                w["sent"].append(a)
                if w.get("live"):   # v9.3: a won try counts, and a recommended one is done for today
                    for c in w["mine"] + w["others"]:
                        for r in c["rows"]:
                            if r["id"] == a.get("p_position_id"): r["tries"] += 1; r["wins"] += 1; r["wins_in_row"] += 1
                    if any(r["id"] == a.get("p_position_id") for r in w["rec"]): w["rec"] = [r for r in w["rec"] if r["id"] != a["p_position_id"]]; w["played"] += 1
                return ok(None)
            if fn == "my_recommended": return ok((w.get("rec") or [])[:1])
            if fn == "my_recommended_count": return ok([{"played": w["played"], "due_left": len(w["rec"])}] if w.get("live") else [{"played": 0, "due_left": 3}])
            if fn == "set_course_sharing": w["shared_with"] = a; return ok(a["p_share"])
            if fn: return ok(None)
            return ok([])
        return h
    def start(w, wide=390, tall=844, theme=None, path=""):
        page = browser.new_page(viewport={"width": wide, "height": tall}); page.errors = []
        page.on("pageerror", lambda e: page.errors.append(str(e)))
        page.route("**/stockfish-*", lambda r: r.abort()); page.route("**/tablebase.lichess.ovh/**", lambda r: r.abort())
        page.route("**/*.supabase.co/**", handler(w))
        nm = 'localStorage.setItem("pe-name", "%s");' % w["name"] if w["name"] and w["kind"] != "out" else ""
        auth = "" if w["kind"] == "out" else """localStorage.setItem("pe-auth", JSON.stringify({access_token: "t.e30.x", refresh_token: "r1", expires_at: Math.floor(Date.now() / 1000) + 3600, email: "t@example.com", id: "u1"}));
            localStorage.setItem("pe-name-asked", "1"); localStorage.setItem("pe-pname", "Rob_B"); localStorage.setItem("pe-ed-daily-note", "1");"""
        page.add_init_script("""if (!sessionStorage.getItem("t91")) { sessionStorage.setItem("t91", "1"); localStorage.clear(); localStorage.setItem("pe-howto", "1"); %s %s }
            Object.defineProperty(navigator, "share", {configurable: true, value: async o => { window.shared = (window.shared || []).concat(o.text); }});""" % (auth + nm, 'localStorage.setItem("pe-theme", "%s");' % theme if theme else ""))
        page.goto(base_url + path); page.wait_for_function("typeof PE !== 'undefined'", timeout=15000); page.wait_for_timeout(700)
        return page
    def courses(page):
        page.click("#st-alt"); page.wait_for_selector("#pick.show"); page.wait_for_timeout(700)
        page.click("#pick-mc"); page.wait_for_selector("#pcs-rest .pc-card", timeout=8000); page.wait_for_timeout(500)
    card = lambda id: '#pcs-list [data-card="%s"] ' % id
    def at(page): return page.evaluate("""() => { const o = {on: document.querySelector('#pcs').classList.contains('show')};
        for (const s of document.querySelectorAll('.pc-strip')) o[s.dataset.strip] = Math.round(s.scrollLeft); o.y = Math.round(document.querySelector('#pcs').scrollTop); return o; }""")
    n = "v9.1"
    def part(name, f):
        if os.environ.get("PART", name) != name: return   # PART="the next recommended game": just that one
        try: f()
        except Exception as e: record(False, f"{n}: {name} stopped with an error", " / ".join(str(e).splitlines()[:4])[:300])

    def looks():
        for wide, theme in ((390, "light"), (360, "light"), (390, "dark"), (1366, "light")):
            w = world("admin"); page = start(w, wide, 844 if wide < 1000 else 900, theme); courses(page)
            page.screenshot(path=str(OUT / f"v9.1-courses-{wide}-{theme}.png"))
            r = page.evaluate("""() => { const q = (e, s) => [...e.querySelectorAll(s)], R = e => e.getBoundingClientRect(), bad = [], gaps = [];
                for (const c of q(document, '#pcs .pc-card')) { const cr = R(c), nm = c.querySelector('.pc-cn');
                    if (R(nm).height > 32) bad.push('name ' + nm.textContent);
                    for (const b of q(c, '.pc-ctop > *, .pc-cnr > *, .pc-cmeta > *')) if (R(b).right > cr.right + .5 || R(b).left < cr.left) bad.push('out ' + b.className);
                    const kids = q(c, '.pc-ctop > *'); kids.slice(1).forEach((k, i) => { if (R(k).left < R(kids[i]).right - .5) bad.push('overlap ' + k.className); });
                    const t = q(c, '.pc-sbb').map(b => Math.round(R(b).top)); if (new Set(t).size > 1) bad.push('boards ' + t);
                    const p = q(c, '.pc-sb:not(.pc-new1) .prog').map(b => Math.round(R(b).top)); if (new Set(p).size > 1) bad.push('rings ' + p);
                    for (const s of q(c, '.pc-nt')) if (R(s).height > 38.5) bad.push('title ' + s.textContent);
                    gaps.push(Math.round(t[0] - R(c.querySelector('.pc-cmeta')).bottom)); }
                if (new Set(gaps).size > 1) bad.push('gaps ' + gaps);
                return {bad, wide: document.querySelector('#pcs').scrollWidth <= innerWidth, size: Math.round(R(document.querySelector('.pc-sbb')).width),
                    ted: document.querySelector('[data-name="C1000001"]').scrollWidth <= document.querySelector('[data-name="C1000001"]').clientWidth}; }""")
            record(not r["bad"] and r["wide"] and r["size"] == 156 and (r["ted"] or wide < 390) and not page.errors, f"{n}: Courses at {wide}px, {theme}: names on one line, boards and rings level, nothing overlaps", f"{r} {page.errors[:2]}")
            page.close()
    part("the page", looks)

    def cards():
        w = world("admin"); page = start(w); label = None
        page.click("#st-alt"); page.wait_for_timeout(700); label = page.inner_text("#pick-mc").strip(); page.click("#pick-mc"); page.wait_for_selector("#pcs-rest .pc-card", timeout=8000); page.wait_for_timeout(500)
        order = page.eval_on_selector_all("#pcs-list .pc-card", "e => e.map(x => x.dataset.card)"); heads = page.eval_on_selector_all("#pcs-list .crs-sec", "e => e.map(x => x.textContent)")
        record(order == ["C1000003", "C1000004", "C1000002", "C1000001", "C6000001", "C5000002", "C5000001", "kp"] and heads == ["MY COURSES", "SHARED WITH ME", "playendgames+ COURSES"] and label == "All courses ›" and page.inner_text("#pcs-t") == "All courses"
               and page.evaluate("!!(document.querySelector('#pcs-newbox').compareDocumentPosition(document.querySelector('#pcs-mine')) & 4)"), f"{n}: Courses: yours, shared with you, then playendgames+, each A to Z (v10.5), none twice", f"{order} {heads} {label}")
        meta = {i: page.eval_on_selector(card(i) + ".pc-cmeta", "e => e.textContent.replace(/\\s+/g, ' ').trim()") for i in order}
        record(meta == {"C1000001": "Grandmaster 7 positions Shared 12 players ›", "C1000002": "Master 3 positions Private", "C1000003": "Beginner 4 positions Shared 2 players ›", "C1000004": "1 position Hidden by playendgames+",
               "C6000001": "Intermediate 1 position by Sam 0 mastered", "C5000001": "Beginner 1 position 1 mastered", "kp": "Beginner 30 positions 1 mastered", "C5000002": "Beginner 1 position 0 mastered"}, f"{n}: each course's details on one line, no players on playendgames+ ones (v9.2, v9.3)", str(meta))
        pens = {i: [page.locator(card(i) + "[data-open]").count(), page.locator(card(i) + "[data-pen]").count(), page.locator(card(i) + "[data-new]").count(), page.locator(card(i) + "[data-share]:not(.off)").count(), page.locator(card(i) + "[data-share].off").count(), page.locator(card(i) + '[data-heart][aria-pressed="false"]').count(), page.locator(card(i) + '[data-heart][aria-pressed="true"]').count()] for i in order}
        record(pens == {"C1000001": [1, 7, 1, 1, 0, 1, 0], "C1000002": [1, 2, 1, 0, 1, 1, 0], "C1000003": [1, 4, 1, 1, 0, 1, 0], "C1000004": [1, 1, 1, 0, 0, 0, 0], "C6000001": [0, 0, 0, 1, 0, 1, 0], "C5000001": [0, 1, 0, 1, 0, 1, 0], "kp": [0, 30, 0, 1, 0, 0, 1], "C5000002": [0, 1, 0, 1, 0, 1, 0]},
               f"{n}: pencils, + board, Share (greyed out under 4 positions) and hearts where they should be (admin)", str(pens))
        lines = page.locator(card("C1000001") + ".pc-sb .tm.st").all_inner_texts(); rings = page.eval_on_selector_all(card("C1000001") + ".pc-sb .prog", "e => e.map(x => x.getAttribute('class'))")
        record(lines[:5] == ["Played 5 · won 80%", "Played 3 · won 33%", "Played 2 · won 0%", "Played 1 · won 0%", "Not played yet"] and len(lines) == 7 and rings[:5] == ["prog st4", "prog st3", "prog st2", "prog st1", "prog st0"], f"{n}: your progress under each board, nothing under the +", f"{lines} {rings}")
        lazy = page.evaluate("[...document.querySelectorAll('[data-strip=kp] .pc-sbb')].filter(b => b.firstChild).length"); page.evaluate("document.querySelector('[data-strip=kp]').scrollLeft = 3000"); page.wait_for_timeout(300)
        more = page.evaluate("(() => { const s = document.querySelector('[data-strip=kp]').getBoundingClientRect(); return [...document.querySelectorAll('[data-strip=kp] .pc-sbb')].filter(b => { const r = b.getBoundingClientRect(); return r.right > s.left && r.left < s.right && !b.firstChild; }).length; })()")
        record(lazy < 15 and more == 0, f"{n}: a long course's boards are drawn as you swipe to them", f"{lazy} {more}")
        free = start(world("free")); courses(free); fp = [free.locator("#pcs [data-pen]").count(), free.locator(card("C1000001") + "[data-pen]").count(), free.locator(card("C1000002") + "[data-pen]").count()]
        record(fp == [6, 0, 1], f"{n}: training positions have a pencil for admins only, daily ones for nobody", str(fp)); free.close()
        new = start(world("free", empty=True)); courses(new); top = new.evaluate("(() => { const b = document.querySelector('#pcs-newbox').getBoundingClientRect(), c = document.querySelector('#pcs .pc-card').getBoundingClientRect(); return b.bottom < c.top; })()"); hs = new.locator("#pcs .crs-sec").all_inner_texts()
        record(top and "MY COURSES" not in hs, f"{n}: with none made, New course comes first", f"{top} {hs}"); new.close(); page.close()
    part("the cards", cards)

    def play():
        w = world("admin"); page = start(w); courses(page)
        page.evaluate("document.querySelector('[data-strip=C1000001]').scrollLeft = 996"); page.wait_for_timeout(300); b4 = at(page)
        page.click(card("C1000001") + '[data-play="6"]'); page.wait_for_timeout(1300)
        g = [app(page, "G.idOf(G.fen0)"), page.is_visible("#pcs"), page.is_visible("#pick"), page.get_attribute("#home", "aria-label"), "Ted’s tough" in page.inner_text("body")]
        page.click("#home"); page.wait_for_timeout(1500); aft = at(page)
        record(g == ["T1000006", False, False, "Back to All courses", True] and aft["on"] and abs(aft["C1000001"] - b4["C1000001"]) < 3 and w["sent"] == [], f"{n}: the 7th board plays the 7th position; going back returns to the same course and board", f"{g} {b4} {aft} {len(w['sent'])}")
        page.click(card("C1000002") + '[data-at="1"] .pc-nt'); page.wait_for_timeout(1300); d = app(page, "G.idOf(G.fen0)"); page.click("#home"); page.wait_for_timeout(1500)
        page.click(card("C1000002") + '[data-play="0"]'); page.wait_for_timeout(1300); own = app(page, "G.idOf(G.fen0)")
        page.evaluate("document.querySelector('[data-sq=h1]').click()"); page.wait_for_timeout(100); page.evaluate("document.querySelector('[data-sq=h7]').click()"); page.wait_for_timeout(700)
        for r in w["mine"][1]["rows"]:
            if r["id"] == "U2000001": r["tries"], r["wins"] = 4, 2
        page.click("#home"); page.wait_for_timeout(300); ask = page.is_visible("#rsc")
        if ask: page.click("#rsc-y")
        page.wait_for_timeout(2500)
        if page.is_visible("#streak"): page.mouse.click(200, 300); page.wait_for_timeout(1500)
        page.wait_for_timeout(800); line = page.locator(card("C1000002") + ".tm.st").first.inner_text()
        record(d == "D2000002" and own == "U2000001" and at(page)["on"] and line == "Played 4 · won 50%" and any(s.get("p_position_id", s.get("p_position")) == "U2000001" for s in w["sent"]), f"{n}: a daily and an own position play from their boards; leaving part-way counts and the ring's line follows", f"{d} {own} {ask} {line} {[list(s)[:4] for s in w['sent']]}")
        page.keyboard.press("Escape"); page.wait_for_timeout(200); shut = not page.is_visible("#pcs") and page.is_visible("#pick")
        record(shut and not page.errors, f"{n}: Escape closes Courses, back to My endgames", f"{shut} {page.errors[:2]}"); page.close()
    part("playing", play)

    def edit():
        w = world("admin"); page = start(w); courses(page)
        page.click(card("C1000002") + '[data-pen="0"]'); page.wait_for_timeout(400); e = [page.is_visible("#edit"), page.input_value("#ed-title"), page.is_visible("#ed-for")]
        w["mine"][1]["rows"][0]["title"] = "New name"; page.keyboard.press("Escape"); page.wait_for_timeout(900)
        nm = page.locator(card("C1000002") + ".pc-nt").first.inner_text()
        record(e == [True, "Active rook, extra pawn on the h"[:30], False] and "New name" in nm and at(page)["on"], f"{n}: your own position's pencil opens Set up a position; the new title shows on going back", f"{e} {nm}")
        page.evaluate("document.querySelector('[data-strip=C1000001]').scrollLeft = 500"); page.wait_for_timeout(200)
        page.route("**/admin.html*", lambda r: r.fulfill(status=200, content_type="text/html", body="<p>admin</p>"))
        page.click(card("C1000001") + '[data-pen="3"]'); page.wait_for_timeout(500); u = page.url
        page.goto(base_url + "#courses"); page.wait_for_function("typeof PE !== 'undefined'", timeout=15000); page.wait_for_selector("#pcs-rest .pc-card", timeout=8000); page.wait_for_timeout(900); a = at(page)
        record("from=courses#p=T1000003" in u and a["on"] and abs(a["C1000001"] - 500) < 5 and "#courses" not in page.url, f"{n}: a training position's pencil opens it on the admin page; back comes to the same course and board", f"{u} {a} {page.url}")
        page.keyboard.press("Escape"); page.wait_for_timeout(200); page.click("#pick-mc"); page.wait_for_timeout(700)
        page.click(card("C1000002") + "[data-open]"); page.wait_for_selector("#pce-list .pc-erow"); ed = [page.input_value("#pce-title"), page.locator("#pce-players").count()]; page.click("#pce-x"); page.wait_for_timeout(500)
        record(ed == ["Rook endgames intermediate xyz", 0] and at(page)["on"] and not page.errors, f"{n}: the course's pencil opens Edit course, which has no Players", f"{ed} {page.errors[:2]}"); page.close()
    part("the pencils", edit)

    def add():
        w = world("admin"); page = start(w); courses(page); c2 = w["mine"][1]; ids = lambda c: [r["id"] for r in c["rows"]]
        page.click(card("C1000002") + "[data-new]"); page.wait_for_timeout(500)
        t = page.eval_on_selector_all("#pcn [data-pick]", "e => e.map(x => [x.dataset.pick, x.getAttribute('aria-pressed')])"); top = page.inner_text("#pcn-for"); page.screenshot(path=str(OUT / "v9.1-add-a-position.png"))
        record(top == "Add to Rook endgames intermediate xyz" and dict(t) == {"U2000001": "true", "D2000002": "true", "T9000001": "false", "U9000002": "false"} and page.is_visible("#pcn-svt"), f"{n}: Add a position: favourites and saved positions, ticked when in the course, never another player's", f"{top} {t}")
        page.click('#pcn [data-pick="T9000001"]'); page.click('#pcn [data-pick="U9000002"]'); page.wait_for_timeout(900); two = ids(c2)
        page.click('#pcn [data-pick="T9000001"]'); page.click('#pcn [data-pick="T9000001"]'); page.click('#pcn [data-pick="T9000001"]'); page.wait_for_timeout(1300); one = ids(c2); tick = page.get_attribute('#pcn [data-pick="T9000001"]', "aria-pressed")
        w["fail"] = {"add_to_course"}; page.click('#pcn [data-pick="D2000002"]'); page.wait_for_timeout(700); bad = [page.get_attribute('#pcn [data-pick="D2000002"]', "aria-pressed"), page.inner_text("#pcn-msg")]; w["fail"] = set()
        record(two == ["U2000001", "D2000002", "T2000003", "T9000001", "U9000002"] and one == ["U2000001", "D2000002", "T2000003", "U9000002"] and tick == "false" and bad[0] == "true" and bad[1].startswith("Couldn’t"), f"{n}: taps add at the end and take out, in turn; a failed one goes back", f"{two} {one} {tick} {bad}")
        page.click("#pcn-x"); page.wait_for_timeout(500); sh = [page.locator(card("C1000002") + "[data-share]:not(.off)").count(), "4 positions" in page.inner_text(card("C1000002") + ".pc-cmeta")]
        record(sh == [1, True], f"{n}: a 4th position makes Share work", str(sh))
        # a new one, set up for the course
        page.click(card("C1000002") + "[data-new]"); page.wait_for_timeout(300); page.click("#pcn-new"); page.wait_for_timeout(300)
        s = [page.inner_text("#ed-for"), page.is_visible("#ed-course"), page.locator("#ed-board img").count()]
        def fen(f): page.fill("#ed-fen", f); page.click("#ed-load"); page.wait_for_timeout(200)
        fen("8/8/8/8/3k4/8/3P4/3K4 w - - 0 1"); page.click("#ed-play"); page.wait_for_timeout(1300); back = page.get_attribute("#home", "aria-label"); page.click("#home"); page.wait_for_timeout(1500)
        kept = [page.is_visible("#edit"), page.input_value("#ed-fen")[:20], page.inner_text("#ed-for")]
        page.click("#ed-x"); page.wait_for_timeout(200); asked = page.is_visible("#ed-ask"); page.click("#ed-ask-n"); page.wait_for_timeout(300); no = [page.is_visible("#pcn"), page.is_visible("#edit"), len(ids(c2))]
        record(s == ["For Rook endgames intermediate xyz", False, 0] and back == "Back to Set up a position" and kept == [True, "8/8/8/8/3k4/8/3P4/3K", "For Rook endgames intermediate xyz"] and asked and no == [True, False, 4], f"{n}: Set up a position for the course: named, playable and back to it; Save changes? No adds nothing", f"{s} {back} {kept} {asked} {no}")
        page.click("#pcn-new"); page.wait_for_timeout(200); fen(F[1]); page.click("#ed-save", force=True); page.wait_for_timeout(300); already = page.inner_text("#ed-favmsg")
        fen("8/8/8/8/3k4/8/3P4/3K4 w - - 0 1"); page.click("#ed-save", force=True); page.wait_for_timeout(200); need = page.inner_text("#ed-favmsg"); page.fill("#ed-title", "Mine")
        w["fail"] = {"add_to_course"}; page.click("#ed-save", force=True); page.wait_for_timeout(900); half = page.inner_text("#ed-favmsg"); w["fail"] = set(); saves = sum(c[0] == "save_position" for c in w["calls"])
        page.click("#ed-save", force=True); page.wait_for_timeout(1200); done = [page.is_visible("#edit"), page.is_visible("#pcn"), at(page)["on"], ids(c2)[-1][:3], len(ids(c2)), sum(c[0] == "save_position" for c in w["calls"]) - saves]
        seen = page.evaluate("(() => { const s = document.querySelector('[data-strip=C1000002]').getBoundingClientRect(), b = document.querySelector('[data-strip=C1000002] .pc-sb:nth-child(5)').getBoundingClientRect(); return b.left >= s.left - 1 && b.right <= s.right + 1; })()")
        record("already in this course" in already and "title" in need and "isn’t in the course yet" in half and done == [False, False, True, "U77", 5, 0] and seen, f"{n}: Save keeps it and puts it in, once, then back to Courses with it in view; a failure can be tried again", f"{already} / {need} / {half} / {done} {seen}")
        page.click(card("C1000001") + "[data-new]"); page.wait_for_timeout(300); page.click('#pcn [data-pick="U9000002"]'); page.wait_for_timeout(300)
        page.click('#pcn [data-pick="D2000002"]'); page.wait_for_timeout(700); page.click('#pcn [data-pick="D2000002"]'); page.wait_for_timeout(1000); off = ids(w["mine"][0])
        record("D2000002" in off and not any("official" in c[0] for c in w["calls"]), f"{n}: a daily position put in an admin's own course stays a daily (v9.6)", str(off))
        page.click("#pcn-x"); page.wait_for_timeout(300); page.click(card("C1000002") + "[data-open]"); page.wait_for_selector("#pce-list .pc-erow"); page.click("#pce-add"); page.wait_for_timeout(700); p1 = page.is_visible("#pcn"); page.click("#pcn-x"); page.wait_for_timeout(700)
        record(p1 and page.is_visible("#pce") and page.locator("#pce-list .pc-erow").count() == 5, f"{n}: Add positions in Edit course opens the same page and comes back", str(p1))
        page.click("#pce-x"); page.wait_for_timeout(300); page.keyboard.press("Escape"); page.wait_for_timeout(200); page.click("#pick-edit"); page.wait_for_timeout(200)
        record(not page.is_visible("#ed-for") and page.is_visible("#ed-course") and not page.errors, f"{n}: Set up a position from My endgames has no course picked", str(page.errors[:2])); page.close()
    part("adding positions", add)

    def rest():
        w = world("free"); page = start(w); courses(page)
        on = lambda: page.eval_on_selector_all('#pcs [data-heart][aria-pressed="true"]', "e => e.map(x => x.dataset.heart)")
        page.click(card("C1000003") + "[data-heart]"); page.wait_for_timeout(500); now = on(); say = page.inner_text("#pcs-say")
        w["fail"] = {"heart_course"}; page.click(card("kp") + "[data-heart]"); page.wait_for_timeout(500); f = [on(), page.inner_text("#pcs-say")]; w["fail"] = set()
        record(now == ["C1000003", "kp"] and w["hearts"] == ["kp", "C1000003"] and say == "Added to Courses." and f[0] == now and f[1].startswith("Couldn’t"), f"{n}: hearts (v9.2): any number of courses; a failure goes back", f"{now} {say} {f}")
        page.click(card("kp") + "[data-heart]"); page.wait_for_timeout(500); page.click(card("C1000002") + "[data-share]", force=True); page.wait_for_timeout(200); few = [page.inner_text("#pcs-say"), page.is_visible("#pcshare"), w["hearts"]]
        record(few == ["Add 1 more position to share this course.", False, ["C1000003"]], f"{n}: Share under 4 positions says how many more (v9.2)", str(few))
        page.click(card("C1000001") + "[data-share]"); page.wait_for_timeout(200); off = page.inner_text("#pcshare"); stop0 = page.locator("#pcsh-stop").count(); page.keyboard.press("Escape"); page.wait_for_timeout(150)
        page.click(card("C6000001") + "[data-share]"); page.wait_for_timeout(200); sam = page.inner_text("#pcshare"); page.click("#pcsh-sl"); page.wait_for_timeout(150); page.click("#pcsh-x")
        w["mine"][1]["rows"].append(P("T9000009", F[6], "Fourth")); page.keyboard.press("Escape"); page.wait_for_timeout(200); page.click("#pick-mc"); page.wait_for_timeout(900)
        page.click(card("C1000002") + "[data-share]"); page.wait_for_timeout(200); priv = [page.inner_text("#pcsh-box"), w["mine"][1]["status"]]; page.click("#pcsh-go"); page.wait_for_timeout(500)
        shd = [w["mine"][1]["status"], "Shared" in page.inner_text(card("C1000002") + ".pc-cmeta"), page.is_visible("#pcsh-stop")]; page.on("dialog", lambda d: d.accept()); page.click("#pcsh-stop"); page.wait_for_timeout(500); un = w["mine"][1]["status"]; page.click("#pcsh-x")
        sent = page.evaluate("window.shared || []")
        record("only people with the link" in off and stop0 == 1 and "by Sam" in sam and "Stop" not in sam and "Anyone with the link" in priv[0] and priv[1] == "draft" and shd == ["shared", True, True] and un == "draft" and len(sent) == 2 and "?c=C6000001" in sent[0] and "?c=C1000002" in sent[1],
               f"{n}: the share panel for each kind of course; opening it shares nothing", f"{off!r} {sam!r} {priv} {shd} {un} {sent}")
        page.click(card("C1000003") + "[data-players]"); page.wait_for_timeout(500); pl = page.inner_text("#pcpl"); cv = lambda: page.eval_on_selector_all("#pcpl-list .pc-plm .crs-cv path", "e => e.map(x => x.getAttribute('d')[3])"); cv0 = cv(); page.click("#pcpl-list [data-pl]"); page.wait_for_timeout(100); cv1 = cv(); record(cv0 and set(cv0) == {"4"} and cv1[0] == "9" and "9" not in cv1[1:] and page.evaluate("document.activeElement.dataset.pl") is not None, "v10.10: Players: a down chevron after each player's number, up when open", f"{cv0} {cv1}"); det = page.locator("#pcpl .pc-pr").count(); page.screenshot(path=str(OUT / "v9.1-players.png")); page.click("#pcpl-x")
        offp = page.locator(card("C1000001") + "[data-players]").count(); w["pl"] = False; w["mine"][2]["doing"] = 0; page.wait_for_timeout(100)
        page.keyboard.press("Escape"); page.wait_for_timeout(200); page.click("#pick-mc"); page.wait_for_timeout(900); none = [page.locator(card("C1000003") + "[data-players]").count() == 0, "No players yet" in page.inner_text(card("C1000003") + ".pc-cmeta")]
        record("2 players · 1 sharing progress" in pl and "KnightOwl_12" in pl and "1 player hasn’t shared" in pl and det == 4 and offp == 1 and none == [True, True] and page.locator(card("kp") + "[data-players]").count() == 0,
               f"{n}: Players opens from your own courses' line, with the same numbers", f"{pl!r} {det} {offp} {none}")
        page.click(card("kp") + "[data-name]"); page.wait_for_timeout(700); c = [page.inner_text("#crs-name"), page.inner_text("#crs-desc"), page.get_attribute("#crs-heart", "aria-pressed")]; page.screenshot(path=str(OUT / "v9.2-course-page.png"))
        page.click("#crs-heart"); page.wait_for_timeout(500); c += [page.get_attribute("#crs-heart", "aria-pressed"), w["hearts"], page.inner_text("#crs-pcm")]
        page.click("#crs-tab .crs-go"); page.wait_for_timeout(1300); c += [app(page, "G.idOf(G.fen0)"), page.get_attribute("#home", "aria-label")]; page.click("#home"); page.wait_for_timeout(1500); c += [at(page)["on"], page.is_visible("#course"), page.inner_text("#crs-name")]
        page.click("#crs-x"); page.wait_for_timeout(300); c += [at(page)["on"], page.is_visible("#course")]
        record(c == ["King and pawn", "Every player needs these", "false", "true", ["C1000003", "kp"], "Added to Courses.", "T4000000", "Back to the course", True, True, "King and pawn", True, False], f"{n}: a course's page: description, heart, ▶ straight to the game and back to it, then Courses (v9.2)", str(c))
        page.click(card("C6000001") + "[data-name]"); page.wait_for_timeout(500); by = page.inner_text("#crs-pc"); page.keyboard.press("Escape"); page.wait_for_timeout(200); still = at(page)["on"] and not page.is_visible("#course")
        page.keyboard.press("Escape"); page.wait_for_timeout(300); page.click("#pick-grid .crs-l"); page.wait_for_timeout(600); mc = [page.inner_text("#crs-name"), page.is_visible("#crs-heart")]
        record(by == "by Sam" and still and mc == ["King and pawn", True] and not page.errors, f"{n}: a shared course's page; from the tile it's the one you're doing", f"{by} {still} {mc} {page.errors[:2]}"); page.close()
        o = start(world("out")); courses(o); o.screenshot(path=str(OUT / "v9.1-courses-out.png")); ids = o.eval_on_selector_all("#pcs .pc-card", "e => e.map(x => x.dataset.card)"); o.click(card("kp") + "[data-heart]"); o.wait_for_timeout(200); s1 = o.inner_text("#pcs-say"); o.click(card("kp") + '[data-play="0"]'); o.wait_for_timeout(1300); g = o.is_visible("#board") and not o.is_visible("#pcs")
        record(ids == ["C5000002", "C5000001", "kp"] and "Sign in" in s1 and g and not o.errors, f"{n}: signed out: the playendgames+ courses, to play; a heart asks to sign in", f"{ids} {s1} {g} {o.errors[:2]}"); o.close()
    part("doing, sharing and players", rest)

    # v9.2: course tiles in My endgames, hearts, the solid top bar, the shared tile, Recommended naming its course
    def tiles():
        v = "v9.2"
        for wide, theme in ((390, "dark"), (360, "light"), (1366, "light")):
            w = world("free"); w["hearts"] = ["kp", "C1000001", "C5000001", "C1000002"]
            w["rec"] = [{"id": "T1000004", "fen": F[4], "title": "Ladder", "theme": "x", "tip": None, "difficulty": "beginner", "due_on": today.isoformat(), "is_new": True, "tries": 0, "wins": 0, "wins_in_row": 0, "best": None, "course": "C1000001"}]
            page = start(w, wide, 844 if wide < 1000 else 900, theme); page.click("#st-alt"); page.wait_for_selector("#pick-grid .ct", timeout=8000); page.wait_for_timeout(600)
            page.screenshot(path=str(OUT / f"v9.2-my-endgames-{wide}-{theme}.png"))
            order = page.eval_on_selector_all("#pick-grid > .pk", "e => e.map(x => x.dataset.ctile || (x.id ? 'own' : x.classList.contains('rec') ? 'rec' : 'fav'))")
            t = page.eval_on_selector('[data-ctile="C1000001"]', "e => [e.innerText.replace(/\\s+/g, ' ').trim(), e.querySelectorAll('.sbar').length, !!e.querySelector('.mb img'), e.querySelectorAll('.rd-t').length]")
            done = page.eval_on_selector('[data-ctile="C5000001"]', "e => [e.innerText.includes('Course mastered'), e.querySelectorAll('.mb').length]")
            strip = page.inner_text("#pick-grid .rec .crs-n")
            row = page.evaluate("""() => { const R = e => e.getBoundingClientRect(), bad = [], rows = {};
                for (const e of document.querySelectorAll('#pick-grid > .pk:not(.own):not(.rec)')) { const nm = e.querySelector('.nm'), b = e.querySelector('.pk-bot .lvl');
                    if (R(nm).height < 37.5) bad.push('title ' + nm.textContent); for (const k of e.querySelectorAll('.nm,.mb,.sbar,.lvl,.ct-l,.fx svg')) if (R(k).right > R(e).right || R(k).left < R(e).left) bad.push('wide ' + nm.textContent);
                    if (b) (rows[Math.round(R(e).top)] = rows[Math.round(R(e).top)] || []).push(Math.round(R(e).bottom - R(b).bottom)); }
                return [bad, Object.values(rows).every(l => Math.max(...l) - Math.min(...l) <= 2)]; }""")
            record(order[:6] == ["own", "rec", "C1000002", "C5000001", "C1000001", "kp"] and not order[6:] and "Course" in t[0] and "1 of 7 mastered" in t[0] and "GRANDMASTER" in t[0].upper() and t[1:] == [1, True, 0] and done == [True, 0]
                   and strip == "Ted’s tough simplification" and row == [[], True] and not page.errors, f"{v}: My endgames at {wide}px, {theme}: a tile for each hearted course after Recommended, which names the position's course; titles have two lines, levels line up", f"{order} {t} {done} {strip} {row} {page.errors[:2]}")
            bars = []
            for scr in ("#pick", "#pcs"):
                if scr == "#pcs": page.click("#pick-mc") if page.evaluate("document.querySelector('#pick').scrollTo(0, 0) || true") else None; page.wait_for_selector("#pcs-rest .pc-card", timeout=8000); page.wait_for_timeout(500)
                page.evaluate(f"document.querySelector('{scr}').scrollTo(0, 400)"); page.wait_for_timeout(150)
                bars.append(page.evaluate("""s => { const p = document.querySelector(s), h = p.querySelector('h2.hd .ht').getBoundingClientRect(), x = p.querySelector('.ab-x').getBoundingClientRect(), out = [];
                    for (let i = 4; i < innerWidth; i += 12) { const e = document.elementFromPoint(i, 40); if (e && e.closest('.pk,.pc-card,.pk-sub,.pk-mc')) out.push(i); }
                    return [p.scrollTop > 100 || p.scrollHeight - p.clientHeight < 100, Math.abs((h.top + h.bottom) - (x.top + x.bottom)) < 6, x.bottom < 0 || p.scrollHeight - p.clientHeight < 100, p.scrollWidth <= innerWidth]; }""", scr))
                page.screenshot(path=str(OUT / f"v9.2-bar-{scr[1:]}-{wide}-{theme}.png"))
            home = page.get_attribute("#pcs-x", "aria-label"); page.click("#pcs-x"); page.wait_for_timeout(500)
            record(bars == [[True, True, True, True]] * 2 and home == "Back to Courses" and page.is_visible("#pick") and not page.is_visible("#pcs"), f"{v}: the top row scrolls with the page (v9.4) on both pages at {wide}px; Courses goes back to My endgames (v9.3)", f"{bars} {home}")
            page.close()
        w = world("free"); w["hearts"] = ["C1000001"]; page = start(w); page.click("#st-alt"); page.wait_for_selector("#pick-grid .ct", timeout=8000); page.wait_for_timeout(500)
        page.click('[data-ctile="C1000001"] .ct-b'); page.wait_for_timeout(700); o = [page.inner_text("#crs-name"), page.is_visible("#board") and not page.is_visible("#pick")]
        page.click('#crs-tab [data-row="T1000003"]'); page.wait_for_timeout(200); o += [page.locator("#crs-tab .crs-drawer .crs-bd").count()]
        page.click('#crs-tab .crs-go[data-pid="T1000004"]'); page.wait_for_timeout(1300); o += [app(page, "G.idOf(G.fen0)"), page.inner_text("#gt .ht")]
        page.click("#home"); page.wait_for_timeout(1500); o += [page.is_visible("#course"), page.locator("#crs-tab .crs-drawer").count()]; page.click("#crs-x"); page.wait_for_timeout(300); o += [page.is_visible("#pick"), page.is_visible("#pcs")]
        record(o == ["Ted’s tough simplification", False, 1, "T1000004", "Ted’s tough simplification", True, 1, True, False], f"{v}: a tap on a course's tile opens the course; ▶ plays, and back goes to the course as it was, then My endgames", str(o))
        page.click('[data-cshare="C1000001"]'); page.wait_for_timeout(400); sh = page.is_visible("#pcshare") and "?c=C1000001" in page.inner_text("#pcshare"); page.click("#pcsh-x"); page.wait_for_timeout(200)
        page.click('[data-cheart="C1000001"]'); page.wait_for_timeout(900); off = [w["hearts"], page.locator("#pick-grid .ct").count(), page.inner_text("#pick-undo-t")]; page.click("#pick-undo-b"); page.wait_for_timeout(700)
        record(sh and off == [[], 0, "Removed from Courses. Your progress is kept."] and w["hearts"] == ["C1000001"] and page.locator("#pick-grid .ct").count() == 1, f"{v}: the tile's Share and heart, with Undo", f"{sh} {off} {w['hearts']}")
        css = page.evaluate("[...document.styleSheets].flatMap(s => { try { return [...s.cssRules]; } catch (e) { return []; } }).some(r => r.selectorText === '.pk:hover')")
        record(not css, f"{v}: a tile's blue border on hover isn't used on phones", str(css))
        # Free: a second shared course offers a swap; another player's course asks about sharing, once it's in
        w["swap"] = {"id": "C6000009", "name": "Old lessons"}; page.click("#pick-mc"); page.wait_for_selector("#pcs-rest .pc-card", timeout=8000); page.wait_for_timeout(500)
        page.click(card("C6000001") + "[data-heart]"); page.wait_for_timeout(500); q = [page.is_visible("#pcswap"), page.inner_text("#pcswap-s"), list(w["hearts"])]; page.screenshot(path=str(OUT / "v9.2-swap.png")); page.click("#pcswap-no"); page.wait_for_timeout(450); no = [page.is_visible("#pcswap"), list(w["hearts"])]
        page.click(card("C6000001") + "[data-heart]"); page.wait_for_timeout(500); page.click("#pcswap-yes"); page.wait_for_timeout(600); yes = [list(w["hearts"]), page.is_visible("#pcask"), page.inner_text("#pcask-s")]; page.click("#pcask-no"); page.wait_for_timeout(300)
        record(q == [True, "Old lessons for Sam’s rook lessons", ["C1000001"]] and no == [False, ["C1000001"]] and yes == [["C1000001", "C6000001"], True, "With Sam"] and w.get("shared_with") == {"p_course": "C6000001", "p_share": False} and not page.errors,
               f"{v}: Free: a second shared course offers a swap, then asks whether to share progress", f"{q} {no} {yes} {w.get('shared_with')} {page.errors[:2]}")
        page.close()
        one = start(world("free"), path="?c=C6000001"); one.wait_for_selector("#pcp-do", timeout=8000); b0 = one.inner_text("#pcp-do"); one.click("#pcp-do"); one.wait_for_timeout(900); ask = one.is_visible("#pcask"); one.click("#pcask-no"); one.wait_for_timeout(300); b1 = one.inner_text("#pcp-do"); one.screenshot(path=str(OUT / "v9.2-shared-page.png"))
        one.click("#pcp-mc"); one.wait_for_timeout(900); cp = [one.inner_text("#crs-name"), one.is_visible("#pcp")]; one.click("#crs-x"); one.wait_for_timeout(300)
        record(b0.strip() == "Add to Courses" and ask and b1.strip() == "In Courses" and cp == ["Sam’s rook lessons", False] and one.is_visible("#pick") and not one.errors, f"{v}: a shared link's page has the heart too", f"{b0} {ask} {b1} {cp} {one.errors[:2]}"); one.close()
        # v9.5.1: as in the real database, a shared course isn't in my_courses until it has been hearted (the heart did nothing)
        got = []
        for swap in (None, {"id": "C6000009", "name": "Old lessons"}):
            w = world("free"); w["unseen"] = {"C6000001"}; w["swap"] = swap; w["fail"] = {"heart_course"}
            f = start(w, path="?c=C6000001"); f.wait_for_selector("#pcp-do", timeout=8000); f.wait_for_timeout(500); f.click("#pcp-do"); f.wait_for_timeout(700); bad = f.inner_text("#pcp-msg"); w["fail"] = set()
            f.click("#pcp-do"); f.wait_for_timeout(700)
            if swap: f.click("#pcswap-yes"); f.wait_for_timeout(700)
            ask = [f.is_visible("#pcask"), f.inner_text("#pcask-s")]; f.click("#pcask-no"); f.wait_for_timeout(400); on = f.inner_text("#pcp-do").strip(); h = list(w["hearts"])
            f.click("#pcp-do"); f.wait_for_timeout(700)
            got.append([bad[:8], ask, on, "C6000001" in h, f.inner_text("#pcp-do").strip(), "C6000001" in w["hearts"], f.errors[:1]]); f.close()
        record(got == [["Couldn’t", [True, "With Sam"], "In Courses", True, "Add to Courses", False, []]] * 2, "v9.5.1: a shared link's heart works for someone who has never had the course: it's added, asks about sharing, and comes off again", str(got))
    part("course tiles and hearts", tiles)

    def nextgame():   # v9.3: the next recommended game on the result screen, after every game
        v = "v9.3"; MATE = "7k/5Q2/6K1/8/8/8/8/8 w - - 0 1"
        def rec(r, c): return dict(r, stage="learning", due_on=today.isoformat(), is_new=False, tip=None, course=c)
        def info(page): return page.evaluate("""() => { const q = s => document.querySelector(s), b = q('#end-course'), R = s => q(s).getBoundingClientRect(), t = (b.innerText || '').replace(/\\s+/g, ' ').trim();
            return {on: !b.hidden, t, play: !!q('#end-next'), last: !b.hidden && R('#end-course').top > R('#endagain').bottom, wide: q('#end').scrollWidth <= innerWidth, fits: b.hidden || R('#end-course').bottom <= innerHeight,
                board: b.querySelectorAll('.mb img').length, sq: b.querySelector('.mb') ? Math.round(b.querySelector('.mb').getBoundingClientRect().width) + 'x' + Math.round(b.querySelector('.mb').getBoundingClientRect().height) : '', bar: b.querySelectorAll('.sbar').length, jm: !q('#endj').hidden}; }""")
        def win(page):
            page.evaluate("document.querySelector('[data-sq=a1]').click()"); page.wait_for_timeout(100); page.evaluate("document.querySelector('[data-sq=a8]').click()"); page.wait_for_timeout(2500)
            if page.is_visible("#streak"): page.mouse.click(60, 780)
            page.wait_for_timeout(1500)
        for wide, tall, theme in ((390, 844, "light"), (360, 740, "dark")):
            w = world("free"); w["live"] = True; w["played"] = 0; w["hearts"] = ["C1000001", "kp"]; T = w["mine"][0]["rows"]
            T[1].update(fen=TF[:-1] + "1", tries=3, wins=2, wins_in_row=2); T[1]["fen"] = "6k1/5ppp/8/8/8/7P/5PP1/R5K1 w - - 0 1"
            K = w["others"][0]["rows"]; K[5]["fen"] = "7k/6pp/8/8/8/8/6PP/R5K1 w - - 0 1"
            w["rec"] = [rec(T[1], "C1000001"), rec(K[5], "kp")]
            page = start(w, wide, tall, theme); page.click("#st-play"); page.wait_for_timeout(1200); win(page); a = info(page); page.screenshot(path=str(OUT / f"v9.3-next-{wide}-{theme}.png"))
            page.click("#end-next .mb" if wide == 390 else "#end-next .nx-n"); page.wait_for_timeout(1300); g = [app(page, "G.idOf(G.fen0)"), page.is_visible("#end"), page.get_attribute("#home", "aria-label"), page.inner_text("#gt .ht")]
            win(page); b = info(page); page.screenshot(path=str(OUT / f"v9.3-mastered-{wide}-{theme}.png"))
            page.click("#end-next"); page.wait_for_timeout(1300); win(page); c = info(page); page.screenshot(path=str(OUT / f"v9.3-done-{wide}-{theme}.png"))
            page.click("#endagain"); page.wait_for_timeout(1000); win(page); d = info(page)
            record(a["on"] and a["t"] == "Ted’s tough simplification Rook 1 of 7 mastered 0 of 2 recommended games played today" and a["play"] and a["last"] and a["wide"] and a["board"] > 3 and a["sq"] == "84x84" and a["bar"] == 1 and not a["jm"],
                   f"{v}: after Today's endgame at {wide}px, {theme}: the next recommended game under Share and Play again", str(a))
            level = page.evaluate("(() => { document.querySelector('#wcp').hidden = false; document.querySelector('#wcp').textContent = '14 · par 11'; return ['#wcp', '#acc-r', '#clk-r'].map(q => Math.round(document.querySelector(q).getBoundingClientRect().top)); })()")
            fr = [(x["p_position_id"], x["p_from_rec"]) for x in w["sent"]]
            record(fr[:3] == [("D7000001", False), ("T1000001", True), ("T4000005", True)] and len(set(level)) == 1, f"{v}.1: games from the box are saved as recommended ones, Today's endgame isn't; the lines under the figures are level ({wide}px)", f"{fr} {level}")
            record(g == ["T1000001", False, "Back to Courses", "Ted’s tough simplification"], f"{v}: a tap anywhere on it plays the game ({wide}px)", str(g))
            record(b["t"] == "King and pawn KP 5 1 of 30 mastered 1 of 2 recommended games played today" and b["jm"] and b["wide"], f"{v}: then the next one, never the one just played; Just mastered beside the reason ({wide}px)", str(b))
            record(c["on"] and not c["play"] and c["t"] == d["t"] == "Great work, you’ve played all today’s recommended games" and not c["jm"] and c["wide"] and not page.errors, f"{v}: all played: the thank you, after another game too ({wide}px)", f"{c} {d} {page.errors[:2]}")
            page.close()
        # Courses on a narrow phone: no "·" shows at the start or end of a line (each part's dot is left of it, cut off at the line's start)
        page = start(world("admin"), 320, 700); courses(page)
        m = page.evaluate("""() => [...document.querySelectorAll('.pc-cmeta')].map(e => { const L = e.getBoundingClientRect().left + 13, p = [...e.children].map(x => x.getBoundingClientRect()); return [new Set(p.map(r => Math.round((r.top + r.bottom) / 2 / 6))).size, p.every(r => r.left >= L - 13.5), e.textContent.includes('·')]; })""")
        page.locator(card("C1000003")).screenshot(path=str(OUT / "v9.3-meta-320.png")); page.locator(card("C1000001")).screenshot(path=str(OUT / "v9.3-meta-official-320.png"))
        record(all(x[1] and not x[2] for x in m) and not page.errors, f"{v}: no stray dot when a course's details wrap", f"{m} {page.errors[:2]}"); page.close()
    part("the next recommended game", nextgame)

    def daily():
        for who in ("out", "free", "admin"):
            w = world(who, wins=3); page = start(w); page.click("#st-rep"); page.wait_for_timeout(1500); page.select_option("#rp-rep", "daily") if page.is_visible("#rp-rep") else None; page.wait_for_timeout(900)
            if not page.is_visible("#dh-tab .crs-r"): record(who == "out", f"{n}: Daily endgames in My progress ({who})", "not shown"); page.close(); continue
            first = page.locator("#dh-tab .crs-tt").first.inner_text(); page.locator("#dh-tab [data-row]").first.click(); page.wait_for_timeout(300); l0 = page.locator("#dh-tab .crs-r.open .crs-go.locked").count()
            page.locator("#dh-tab [data-row]").nth(1).click(); page.wait_for_timeout(300); l1 = page.locator("#dh-tab .crs-r.open .crs-go.locked").count(); page.locator("#dh-tab [data-row]").first.click(); page.wait_for_timeout(300)
            page.click("#dh-tab .crs-r.open .crs-go"); page.wait_for_timeout(1300); t = app(page, "[G.fen0 === TODAY.fen, G.idOf(G.fen0) || TODAY.id, G.playAs || null]")
    
            page.evaluate("document.querySelector('[data-sq=a1]').click()"); page.wait_for_timeout(100); page.evaluate("document.querySelector('[data-sq=a8]').click()"); page.wait_for_timeout(1800); dw = app(page, "G.dw && G.dw.n")
            record(first == today.strftime("%a %d %b %Y") and l0 == 0 and l1 == (0 if who == "admin" else 1) and t == [True, "D7000001", None] and dw == (None if who == "out" else 4) and not page.errors, f"{n}: Daily endgames starts with today's, free to play, and it counts as today's ({who})", f"{first} {l0} {l1} {t} {dw} {page.errors[:2]}"); page.close()
    part("daily endgames", daily)

    def hello():
        d = lambda k: (today - timedelta(days=k)).isoformat(); got = []
        for wins, st, last, name, want in ((0, 0, None, "Rob", "Hey Rob"), (1, 0, None, "Rob", "Hey Rob, you’ve completed 1 daily endgame"), (3, 1, d(0), "Rob", "Hey Rob, you’ve completed 3 daily endgames"), (100, 9, d(5), "Rob", "Hey Rob, you’ve completed 100 daily endgames"),
                                           (3, 0, None, "", "You’ve completed 3 daily endgames"), (3, 2, d(1), "Rob", "Hey Rob, you’re on a 2 day streak")):
            page = start(world("free", wins=wins, streak=st, sl=last, name=name), 360); page.wait_for_timeout(400); t = re.sub(r"\s+", " ", page.inner_text("#st-hello")).strip()
            y0 = page.evaluate("document.querySelector('#st-play').getBoundingClientRect().top"); page.reload(); page.wait_for_function("typeof PE !== 'undefined'"); y1 = page.evaluate("document.querySelector('#st-play').getBoundingClientRect().top"); page.wait_for_timeout(700)
            n1 = None
            if wins: page.click("#st-stk"); page.wait_for_timeout(1200); n1 = page.inner_text("#stk-n"); page.mouse.click(180, 400); page.wait_for_timeout(1200)
            got.append([t == want, n1 is None or n1 == str(st if last in (d(0), d(1)) else 0), abs(y0 - y1) < 1.5, page.is_visible("#st-play"), t, n1, y0, y1]); page.close()
        record(all(all(g[:4]) for g in got), f"{n}: start page: how many daily endgames you've completed when there's no streak; an ended streak is 0; nothing jumps", str(got))
    part("the start page's line", hello)


# v9.4: one top row on every page, scrolling with it; the streak screen's title; whose streak is whose; premoves slide
TOP_JS = """id => {
    const all = '#start,.ac-scr,.crs-scr,#pick,#edit,#end,#streak,#reports';
    document.querySelectorAll(all).forEach(e => { e.classList.remove('show'); e.style.display = 'none'; });
    const out = [], R = e => e.getBoundingClientRect(), sq = R(document.querySelector('#board')), sc = id === 'game' ? document.scrollingElement : document.getElementById(id);
    if (id !== 'game') { sc.hidden = false; sc.style.display = id === 'reports' ? 'block' : 'flex'; }
    const at = id === 'game' ? document.body : id === 'reports' ? sc.querySelector('#list-v') : sc.querySelector('.card, .st-in');
    if (id === 'reports') at.hidden = false;
    const sp = document.createElement('div'); sp.style.cssText = 'height:3000px;flex:none;width:1px'; at.appendChild(sp);
    const b = id === 'game' ? document.querySelector('#home') : id === 'reports' ? document.querySelector('#rp-home') : id === 'start' ? document.querySelector('#acct') : sc.querySelector(':scope > .ab-x');
    const t = id === 'game' ? document.querySelector('#gt') : ['start', 'end', 'pcp'].includes(id) ? null : sc.querySelector('h2');
    sc.scrollTop = 0; const a = R(b), h = t && R(t).left; sc.scrollTop = 200; const moved = Math.round(a.top - R(b).top), by = sc.scrollTop; sc.scrollTop = 0; sp.remove();
    return [Math.round(a.top), Math.abs(a.right - sq.right) <= 1, h === null || Math.abs(h - sq.left) <= 1, moved === Math.round(by) && by > 100, Math.round(a.width)]; }"""
def v94_checks(browser, base_url):
    import datetime, json
    name = "v9.4"; base = base_url.rsplit("/", 1)[0] + "/"
    screens = "game start pick edit account profile settings words about privacy credits howto end course pcs pcn pcpl pce pcp reports".split()
    for w, h in ((1158, 756), (820, 1106), (390, 760), (360, 640)):
        page = open_page(browser, base_url, w, h); bad = {}
        page.evaluate("document.querySelectorAll('#start').forEach(e => e.classList.add('gone'))")
        for s in screens:
            try: got = page.evaluate(TOP_JS, s)
            except Exception as e: got = str(e)[:120]
            if got != [20, True, True, True, 44]: bad[s] = got
        record(not bad, f"{name}: every page at {w}x{h}: the last button 20px down, in line with the board's edges as the name is, and scrolling with the page", str(bad)); page.close()
    t = datetime.date.today(); y = t - datetime.timedelta(days=1)
    k = lambda n, d: json.dumps({"n": n, "last": d.isoformat()})
    def go(auth, store, acct=None, down=False):
        ctx = browser.new_context(viewport={"width": 390, "height": 844}); page = ctx.new_page(); sent = []; st = {"acct": acct, "adopted": False}
        def sb(r):
            u = r.request.url
            if "/rest/v1/positions" in u: return r.abort()
            if down: return r.abort()
            j = lambda b: r.fulfill(status=200, content_type="application/json", body=json.dumps(b))
            if "adopt_streak" in u:
                b = json.loads(r.request.post_data); sent.append(b["p_n"]); st["acct"] = [b["p_n"], b["p_last"]]; return j(b["p_n"])
            if "delete_my_account" in u: return r.fulfill(status=204, body="")
            if "/profiles" in u and "streak" in u: a = st["acct"] or [0, None]; return j([{"streak": a[0], "streak_last_day": a[1], "daily_wins": 0, "daily_wins_last_day": None}])
            j([])
        page.route("**/stockfish-*", lambda r: r.abort()); page.route("**/tablebase.lichess.ovh/**", lambda r: r.abort()); page.route("**/*.supabase.co/**", sb)
        a = {"access_token": "t.e30.x", "refresh_token": "r1", "expires_at": 4102444800, "email": "t@example.com", "id": "u1"}
        store = {"pe-howto": "1", "pe-name-asked": "1", **({"pe-auth": json.dumps(a)} if auth else {}), **store}
        page.add_init_script("if (!sessionStorage.getItem('s')) { sessionStorage.setItem('s', '1'); const o = " + json.dumps(store) + "; for (const k in o) localStorage.setItem(k, o[k]); }")
        page.goto(base); page.wait_for_function("typeof PE !== 'undefined'", timeout=10000); page.wait_for_timeout(900)
        page.auth = json.dumps(a); page.sent = sent; return page
    kept = lambda p, n="pe-streak": json.loads(p.evaluate(f"localStorage.getItem('{n}')") or "{}").get("n")
    play = lambda p: p.evaluate("import('./js/storage.js').then(m => { m.recordPlay(); return m.readStreak().n; })")
    signin = lambda p: (p.evaluate("a => { localStorage.setItem('pe-auth', a); document.dispatchEvent(new Event('pe-signed-in')); }", p.auth), p.wait_for_timeout(700))
    try:
        p = go(True, {"pe-streak": k(12, y)}, [12, y.isoformat()])
        a = [kept(p), play(p), kept(p), kept(p, "pe-acct-streak")]
        p.evaluate("import('./js/account.js').then(m => 0)"); p.evaluate("document.querySelector('#acct-del-yes').click()"); p.wait_for_timeout(700)
        a += [kept(p), kept(p, "pe-acct-streak"), p.evaluate("localStorage.getItem('pe-auth')")]; signin(p); a.append(p.sent)
        record(a == [None, 13, None, 13, None, None, None, []], f"{name}: played signed in: only the account's streak goes up; after deleting the account a new one takes nothing", str(a)); p.context.close()
        p = go(False, {"pe-streak": k(2, y)})
        b = [play(p), kept(p)]; signin(p); b += [list(p.sent), kept(p), p.evaluate("PE.G.acct && PE.G.acct.n")]
        p.evaluate("localStorage.removeItem('pe-auth'); localStorage.removeItem('pe-acct-streak'); document.dispatchEvent(new Event('pe-signed-out'))"); signin(p); b.append(list(p.sent))
        record(b == [3, 3, [3], None, 3, [3]], f"{name}: played signed out, then a first account keeps the streak; a second one gets none", str(b)); p.context.close()
        p = go(True, {"pe-acct-streak": k(7, y)}, down=True); c = [p.inner_text("#st-stk"), play(p), kept(p)]
        record(c == ["7 day", 8, None], f"{name}: signed in and offline: the account's streak still shows and goes up", str(c)); p.context.close()
        p = go(False, {"pe-streak": k(1, t)})
        for n, want in ((1, "day"), (5, "days")):
            p.evaluate("n => import('./js/results.js').then(m => m.showStreak({streak: n, streakUp: true, dw: {n: 16, last: null}, winsUp: false, home: true, rc: {from: 1300, to: 1308, n: 30}}, () => {}))", n); p.wait_for_timeout(2200)
            d = p.evaluate("""() => { const q = s => document.querySelector('#streak ' + s), R = s => q(s).getBoundingClientRect(), s = document.querySelector('#streak');
                return [q('.stk-h').innerText, q('#stk-rl').innerText, q('#stk-sw').innerText, Math.abs(R('#stk-rc').height - R('#stk-streak').height) < 1, Math.abs(R('#stk-rn').top - R('#stk-n').top) < 1,
                    R('#stk-sd').left > R('#stk-sw').right && R('#stk-sd').right < R('#stk-streak').right, s.scrollHeight <= s.clientHeight]; }""")
            record(d == ["My scoreboard", "Rating", want, True, True, True, True], f"{name}: the streak screen: its title, Rating and Streak, \"{want}\" beside the +1, the cards level, no scrolling", str(d))
            p.screenshot(path=str(OUT / f"v9.4-streak-{n}.png")); p.mouse.click(180, 20); p.wait_for_timeout(1200)
        p.context.close()
        # A premove, a fast reply and drawing the board part-way: one piece on each square, on the right one
        p = go(False, {}); p.click("#st-play"); p.wait_for_timeout(900)
        p.evaluate("f => import('./js/state.js').then(m => m.loadFen(f))", "4k3/8/8/8/8/8/4P3/4K3 w - - 0 1"); p.wait_for_timeout(500)
        e = p.evaluate("""async () => { const q = s => document.querySelector(s), tap = s => q('#board [data-sq=' + s + ']').click(), wait = ms => new Promise(r => setTimeout(r, ms)), G = PE.G;
            const run = () => document.getAnimations().filter(a => a.effect.target.closest && a.effect.target.closest('#board')).length;
            tap('e2'); tap('e4'); const now = run(); await wait(60); const S = await import('./js/screen.js'); S.render(); const again = run(); await wait(260); const after = run();
            tap('e1'); tap('e2'); const seen = new Set(); let max = 0;
            for (let i = 0; i < 300 && G.chess.history().length < 3; i++) { await wait(20); }
            await wait(500);
            const board = [...q('#board').querySelectorAll('.sq')].every(b => { const x = G.chess.get(b.dataset.sq), n = b.querySelectorAll('img').length; return n === (x ? 1 : 0); });
            return [now, again, after, G.chess.history().length >= 3 && G.chess.history()[2] === 'Ke2', board]; }""")
        record(e == [1, 1, 0, True, True], f"{name}: your move slides, carries on when the board is drawn again, and a premove follows Black's move", str(e)); p.context.close()
    except Exception as x: record(False, name + " stopped with an error", " ".join(str(x).split())[:400])


# v9.6: late daily wins, My scoreboard, featured courses, no convert button, Notes in a table of their own, three tiles across
def v96_checks(browser, base_url):
    import datetime, json
    name = "v9.6"; base = base_url.rsplit("/", 1)[0] + "/"
    t = datetime.date.today(); y = (t - datetime.timedelta(days=1)).isoformat()
    TF, LF = "7k/8/8/8/8/3K4/3P4/8 w - - 0 1", MATE_IN_ONE   # today's; an earlier daily, mated by Ra8
    F = ["8/8/4k3/8/4P3/4K3/8/8 w - - 0 1", "8/8/8/8/8/1k6/8/K1R5 w - - 0 1", "8/8/8/3k4/8/8/3K4/3Q4 w - - 0 1", "8/5k2/8/4PK2/8/8/r7/7R w - - 0 1"]
    P = lambda i, k: {"id": i, "fen": F[k % 4], "title": "Rook and pawn against rook %d" % k, "difficulty": "beginner", "theme": None, "tries": 0, "wins": 0, "wins_in_row": 0}
    def go(w=390, h=844, signed=True, kind="free", wins=9, last=y, open_=True, page_="", scheme="light", feat=True, streak=4):
        ctx = browser.new_context(viewport={"width": w, "height": h}, color_scheme=scheme); page = ctx.new_page(); page.errors = []
        page.on("pageerror", lambda e: page.errors.append(str(e)))
        st = page.st = {"calls": [], "wins": wins, "hearts": [], "saved": [], "ok": False, "featured": False, "name": "Club night", "status": "shared", "notes404": False, "row": None, "adm": [
            {"id": "C1000003", "name": "Club night", "description": "", "status": "shared", "official": False, "by": "Ann", "owner": "Ann", "positions": 4, "doing": 1, "feature_ok": True, "featured": False, "feature_changed": False},
            {"id": "C1000005", "name": "Not allowed", "description": "", "status": "shared", "official": False, "by": "Bo", "owner": "Bo", "positions": 4, "doing": 0, "feature_ok": False, "featured": False, "feature_changed": False},
            {"id": "C1000006", "name": "Moved since", "description": "", "status": "shared", "official": False, "by": "Cy", "owner": "Cy", "positions": 4, "doing": 0, "feature_ok": True, "featured": True, "feature_changed": True}]}
        def sb(r):
            u = r.request.url; ok = lambda b: r.fulfill(status=200, content_type="application/json", body=json.dumps(b))
            try: a = json.loads(r.request.post_data or "{}")
            except Exception: a = {}
            fn = u.split("/rpc/")[1].split("?")[0] if "/rpc/" in u else None
            if fn: st["calls"].append((fn, a))
            out = "Bearer t." not in r.request.headers.get("authorization", "")
            if "/position_notes" in u: return r.fulfill(status=404, content_type="application/json", body='{"message":"no table"}') if st["notes404"] else ok([{"position_id": "D1000001", "note": "https://lichess.org/abc#61 · A v B"}])
            if "/rest/v1/positions" in u:
                if "or=" in u: return ok([{"id": "D1000001", "fen": F[0], "title": "One", "daily_date": t.isoformat(), "notes": "old place" if st["notes404"] else None, "status": "confirmed", "is_daily": True, "difficulty": "master", "tip": None, "source": None, "set_by_name": None, "created_at": "2026-12-01T10:00:00Z", "endgame_category": "pawn"}])
                return ok([{"id": "D7000001", "fen": TF, "title": "Today", "material": "", "daily_date": t.isoformat(), "set_by_name": None, "source": None, "difficulty": "beginner"}] if "daily_date" in u else [{"tip": None}])
            if "/rest/v1/profiles" in u: return ok([{"streak": streak, "streak_last_day": t.isoformat(), "daily_wins": st["wins"], "daily_wins_last_day": last, "rating": 700, "rated_games": 30, "first_name": "Rob", "player_name": "Rob_B", "account_type": kind, "avatar": None}])
            if "/rest/v1/favourites" in u and r.request.method == "GET":
                return ok([{"position_id": "U200000%d" % i, "created_at": "2026-12-10T10:0%d:00Z" % i, "removed_at": None, "positions": {"id": "U200000%d" % i, "fen": F[i % 4], "title": ["Two lines of a title: rook and pawn", "Short"][i % 2], "is_mine": True, "difficulty": "grandmaster", "created_at": None, "endgame_category": "rook"}} for i in range(4)])
            if fn == "daily_win_open": return r.fulfill(status=404, content_type="application/json", body='{"message":"no function"}') if open_ is None else ok(open_)
            if fn == "past_dailies": return ok([{"id": "D7000001", "day": t.isoformat(), "title": "Today", "fen": TF, "level": "beginner", "category": "pawn", "tries": 0, "last_result": None}, {"id": "D7000002", "day": y, "title": "Yesterday", "fen": LF, "level": "master", "category": "rook", "tries": 9, "last_result": "loss"}])
            cj = lambda i, n, k, by=None, f=False: {"id": i, "name": n, "description": "", "status": "shared" if k == "player" else "live", "kind": k, "official": False, "mine": False, "by": by, "share": False, "level": "beginner", "positions": 4, "stages": [0, 0, 0, 0, 4], "games": 0,
                "hearted": i in st["hearts"], "hearted_at": "2026-12-20T10:00:00Z" if i in st["hearts"] else None, "next": None, "featured": f, "saved": i in st["saved"]}
            if fn == "my_courses":
                l = [cj("kp", "King and pawn", "official")] + ([cj("C6000001", "Ann’s rooks", "player", "Ann", True)] if feat else []) + ([cj("C6000002", "Sam’s course", "player", "Sam")] if not out else [])
                return ok({"current": "kp", "courses": l})
            if fn == "my_course_positions": return ok([P(("T4%06d" if a["p_course"] == "kp" else "U60000%02d") % i, i) for i in range(4)])
            mine = {"id": "C1000003", "name": st["name"], "description": "", "by": "Rob", "status": st["status"], "official": False, "level": "beginner", "feature_ok": st["ok"], "featured": st["featured"]}
            if fn == "my_player_courses": return ok([dict(mine, positions=4, ids=[], fens=[], rows=[P("U300000%d" % i, i) for i in range(4)], doing=0, sharing=0)] if kind != "free" else [])
            if fn == "player_course": return ok(dict(mine, mine=True, doing=False, saved=False, share=False, positions=[P("U300000%d" % i, i) for i in range(4)]))
            if fn == "allow_course_feature": st["ok"] = a["p_ok"]; return ok(a["p_ok"])
            if fn == "share_player_course": st["status"] = "shared" if a["p_share"] else "draft"; return ok(st["status"])
            if fn == "save_player_course": st["name"] = a["p_name"]; return ok("C1000003")
            if fn == "heart_course": st["hearts"].append(a["p_course"]); st["saved"].append(a["p_course"]); return ok({"hearted": True})
            if fn == "admin_player_courses": return ok(st["adm"])
            if fn == "admin_feature_course": return ok(a["p_on"])
            if fn == "admin_save_position": return ok({"id": "D1000001", "fen": F[0], "title": "One", "daily_date": t.isoformat(), "notes": None, "status": "confirmed", "is_daily": True, "difficulty": "master", "tip": None, "source": None, "set_by_name": None, "created_at": "2026-12-01T10:00:00Z", "endgame_category": "pawn"})
            return ok(None if fn else [])
        ctx.route("**/stockfish-*", lambda r: r.abort()); ctx.route("**/tablebase.lichess.ovh/**", lambda r: r.abort()); ctx.route("**/*.supabase.co/**", sb)
        a = json.dumps({"access_token": "t.e30.x", "refresh_token": "r1", "expires_at": 4102444800, "email": "t@example.com", "id": "u1"})
        page.add_init_script("localStorage.setItem('pe-howto', '1'); localStorage.setItem('pe-name-asked', '1'); localStorage.setItem('pe-pname', 'Rob_B'); localStorage.setItem('pe-streak', " + json.dumps(json.dumps({"n": streak, "last": t.isoformat()})) + ");" + ("localStorage.setItem('pe-auth', " + json.dumps(a) + ");" if signed else ""))
        page.goto(base + page_)
        if not page_: page.wait_for_function("typeof PE !== 'undefined'", timeout=10000)
        page.wait_for_timeout(1000); return page
    def late(page):   # yesterday's daily, from the Daily endgames list
        page.click("#st-rep"); page.wait_for_timeout(700)
        page.select_option("#rp-rep", "daily")
        page.wait_for_timeout(700); page.click('#dh-tab [data-row="D7000002"]'); page.wait_for_timeout(300); page.click('#dh-tab [data-play="D7000002"]'); page.wait_for_timeout(1400); mate(page)
    def mate(page): page.click('[data-sq="a1"]'); page.click('[data-sq="a8"]'); page.wait_for_timeout(5500)
    try:
        # A late win at yesterday's: the next segment, once
        for o, wins, want in ((True, 9, "10 won"), (True, 20, "21 won"), (False, 9, None), (None, 9, None)):
            p = go(open_=o, wins=wins); late(p)
            got = p.inner_text("#stk-wl").split(" ·")[0] if p.is_visible("#streak") else None
            asked = [a for f, a in p.st["calls"] if f == "daily_win_open"]
            record(got == want and {"p_position": "D7000002"} in asked and not p.errors, f"{name}: a win at yesterday's daily: " + {True: "tried on its day, it counts", False: "not tried on its day, it doesn't", None: "an older database, it doesn't"}[o], f"{got} {p.errors[:2]}")
            if o and wins == 9:
                rows = [p.inner_text("#streak .stk-h"), p.inner_text("#stk-n"), p.evaluate("document.querySelector('#stk-sd').hidden"), "New badge!" in (p.get_attribute("#stk-badge", "aria-label") or "")]
                p.mouse.click(60, 780); p.wait_for_timeout(1200); p.click("#endagain"); p.wait_for_timeout(1200); mate(p)
                rows += [p.is_visible("#end") and not p.is_visible("#streak"), app(p, "G.dw.n"), app(p, "G.dw.last") == y]
                record(rows == ["My scoreboard", "4", True, True, True, 10, True], f"{name}: … titled My scoreboard, the streak unmoved, the new badge; won again it doesn't count twice, and today's is still to win", str(rows))
            p.context.close()
        # Left open past midnight: the page's "today" is yesterday
        for o in (True, False):
            p = go(open_=o); p.evaluate("([d, f]) => { Object.assign(PE.TODAY, {id: 'D7000002', fen: f, day: d}); PE.G.dw = {n: 9, last: null}; return import('./js/state.js').then(m => m.loadFen(f)); }", [y, LF])
            p.evaluate("document.querySelector('#start').classList.add('gone')"); p.wait_for_timeout(900); mate(p)
            got = p.is_visible("#streak"); record(got == o, f"{name}: won just after midnight: " + ("counts after a try on the day" if o else "doesn't as the only game"), str(got)); p.context.close()
        p = go(streak=0, wins=3); lab = p.get_attribute("#st-stk", "aria-label"); p.click("#st-stk"); p.wait_for_timeout(1500)
        record(lab == "3 daily endgames completed: show My scoreboard" and p.inner_text("#streak .stk-h") == "My scoreboard", f"{name}: My scoreboard from the start screen, read out so too", str(lab)); p.context.close()

        # Featured courses
        heads = lambda p: p.eval_on_selector_all("#pcs-list .crs-sec", "e => e.map(x => x.textContent)")
        def courses(p): p.click("#st-alt"); p.wait_for_timeout(600); p.click("#pick-mc"); p.wait_for_timeout(1200)
        for w, h, scheme in ((390, 844, "light"), (360, 740, "dark")):
            p = go(w, h, signed=False, scheme=scheme); courses(p)
            m = p.inner_text('[data-card="C6000001"] .pc-cmeta'); wide = p.evaluate("document.querySelector('#pcs').scrollWidth <= innerWidth")
            record(heads(p) == ["FEATURED COURSES", "playendgames+ COURSES"] and "by Ann" in m and wide and not p.errors, f"{name}: signed out at {w}px, {scheme}: featured courses, by their maker, above playendgames+ ones", f"{heads(p)} {m!r} {p.errors[:2]}")
            p.screenshot(path=str(OUT / f"v9.6-courses-{w}.png")); p.context.close()
        p = go(); courses(p); a = heads(p)
        p.click('[data-card="C6000001"] [data-heart]'); p.wait_for_timeout(900)
        b = [p.is_visible("#pcask"), p.inner_text("#pcask-s")]; p.click("#pcask-no"); p.wait_for_timeout(700); c = heads(p)
        p.click("#pcs-x"); p.wait_for_timeout(400); p.click("#pick-mc"); p.wait_for_timeout(1200); d = p.eval_on_selector_all("#pcs-list [data-card]", "e => e.map(x => x.dataset.card)")
        record(a == c == ["SHARED WITH ME", "FEATURED COURSES", "playendgames+ COURSES"] and b == [True, "With Ann"] and heads(p) == ["SHARED WITH ME", "playendgames+ COURSES"] and d.count("C6000001") == 1,
               f"{name}: hearting a featured course asks about sharing and doesn't move it; next time it's under SHARED WITH ME, once", f"{a} {b} {c} {heads(p)} {d}"); p.context.close()
        p = go(feat=False); courses(p); record("FEATURED COURSES" not in heads(p), f"{name}: nothing featured: no section", str(heads(p))); p.context.close()

        # Edit course: the maker's tick; nothing to make it a playendgames+ course
        p = go(kind="admin"); courses(p); dlg = []; p.on("dialog", lambda x: (dlg.append(x.message), x.accept()))
        p.click('[data-open="C1000003"]'); p.wait_for_timeout(700)
        a = [p.is_checked("#pce-feat"), p.is_visible("#pce-fn"), "Make it" in p.inner_text("#pce"), p.query_selector("#pce-off") is None]
        p.locator("#pce-share").scroll_into_view_if_needed(); p.click("#pce-feat"); p.wait_for_timeout(500)
        a += [("allow_course_feature", {"p_id": "C1000003", "p_ok": True}) in p.st["calls"], p.is_checked("#pce-feat")]
        p.locator("#pce-share").screenshot(path=str(OUT / "v9.6-feature-tick.png"))
        record(a == [False, False, False, True, True, True], f"{name}: Edit course: the feature tick is off at first and saves; no convert button, for an admin too", str(a))
        p.click("#pce-stop"); p.wait_for_timeout(500); record(p.query_selector("#pce-feat") is None and p.is_visible("#pce-go"), f"{name}: a Private course has no feature tick"); p.context.close()
        p = go(kind="admin"); p.st["ok"] = p.st["featured"] = True; courses(p); p.click('[data-open="C1000003"]'); p.wait_for_timeout(700)
        a = [p.is_visible("#pce-fn"), "everyone can see it" in p.inner_text("#pce-share")]
        p.fill("#pce-title", "Club evening"); p.screenshot(path=str(OUT / "v9.6-edit-featured.png")); p.click("#pce-x"); p.wait_for_timeout(300); a.append(p.is_visible("#pce-ask-fn")); p.evaluate("document.querySelector('#pce-ask').click()"); p.wait_for_timeout(200)
        p.click("#pce-save"); p.wait_for_timeout(500); a += [p.inner_text("#pce-msg"), p.is_visible("#pce-fn")]
        record(a == [True, True, True, "Saved. It’s out of Featured until playendgames+ has checked it.", False], f"{name}: a featured course says a new name takes it out, before and after saving", str(a)); p.context.close()

        # Admin: Feature / Stop featuring / Keep featuring, and Notes
        p = go(kind="admin", page_="admin.html"); p.on("dialog", lambda x: x.accept()); p.wait_for_selector("#grid .ad-t[data-id]", timeout=15000); p.evaluate("document.querySelector('#crs-top').click(); document.querySelector('#pcx-open').click()"); p.wait_for_timeout(600)
        btn = lambda i: p.eval_on_selector_all(f"#pcx-o li:nth-child({i}) button", "e => e.map(x => x.textContent.trim())")
        a = [btn(1), btn(2), btn(3), "Changed since featured" in p.text_content("#pcx-o li:nth-child(3)")]; p.screenshot(path=str(OUT / "v9.6-admin-courses.png"))
        p.click("#pcx-o li:nth-child(1) [data-feat]"); p.wait_for_timeout(400); p.click("#pcx-o li:nth-child(3) [data-feat]"); p.wait_for_timeout(400); a += [btn(1), btn(3), [c[1] for c in p.st["calls"] if c[0] == "admin_feature_course"]]
        record(a == [["Feature", "Hide"], ["Hide"], ["Keep featuring", "Stop featuring", "Hide"], True, ["Stop featuring", "Hide"], ["Stop featuring", "Hide"], [{"p_id": "C1000003", "p_on": True}, {"p_id": "C1000006", "p_on": True}]],
               f"{name}: admin: Feature only once the maker allows it; Keep featuring clears Changed since featured", str(a)); p.click("#pcx-x"); p.click("#crs-x")
        def notes(p, put=None):
            p.goto(base + "admin.html#p=D1000001"); p.reload(); p.wait_for_selector("textarea[name=notes]", timeout=15000); v = p.input_value("textarea[name=notes]")
            if put is not None: p.fill("textarea[name=notes]", put)
            else: p.fill("input[name=source]", "x")
            p.click("#save"); p.wait_for_timeout(700); s = [c[1]["p_notes"] for c in p.st["calls"] if c[0] == "admin_save_position"][-1]; return [v, s, p.input_value("textarea[name=notes]")]
        N = "https://lichess.org/abc#61 · A v B"; a = [notes(p), notes(p, "Mine")]; p.st["notes404"] = True; a.append(notes(p))
        record(a == [[N, N, N], [N, "Mine", "Mine"], ["old place"] * 3] and not p.errors, f"{name}: Notes come from their own table and are kept by a Save; an older database's still work", f"{a} {p.errors[:2]}"); p.context.close()

        # My endgames: three across at the full width, two on a phone
        for w, h, n, scheme in ((1158, 756, 3, "light"), (756, 1158, 3, "dark"), (820, 1106, 3, "light"), (1366, 900, 3, "light"), (390, 844, 2, "light"), (360, 740, 2, "dark")):
            p = go(w, h, scheme=scheme); p.click("#st-alt"); p.wait_for_timeout(1000)
            p.evaluate("(() => { const g = document.querySelector('#pick-grid'), l = g.lastElementChild; for (let i = 0; i < 3; i++) g.append(l.cloneNode(true)); })()")   # v10.5: fewer tiles now
            g = p.evaluate("""() => { const R = e => e.getBoundingClientRect(), t = [...document.querySelectorAll('#pick-grid > *')].map(e => [e, R(e)]), top = t[0][1].top, row = t.filter(x => Math.abs(x[1].top - top) < 2), x = R(document.querySelector('#pick-x')), bad = [];
                for (const [e, r] of t) { const b = [...e.querySelectorAll('.fx,.pe')].filter(k => k.offsetParent).map(R); b.forEach((p, i) => { if (p.left < r.left - 1 || p.right > r.right + 1 || b.some((q, j) => j > i && p.left < q.right - 1 && q.left < p.right - 1 && p.top < q.bottom - 1 && q.top < p.bottom - 1)) bad.push(e.dataset.id || e.className); });
                    for (const k of e.querySelectorAll('.mb,.nm,.tm,.lvl,.crs-l')) { const q = R(k); if (q.width && q.right > r.right + 1) bad.push('wide ' + (e.dataset.id || e.className)); } }
                return [row.length, Math.abs(row[row.length - 1][1].right - x.right) <= 1, new Set(row.map(r => Math.round(r[1].height))).size, new Set(t.map(r => Math.round(r[1].width))).size, bad]; }""")
            record(g[0] == n and (n == 2 or g[1]) and g[2:4] == [1, 1] and not g[4], f"{name}: My endgames at {w}x{h}: {n} across, " + ("in line with the page's buttons, " if n == 3 else "") + "one height a row, nothing overlapping", str(g))
            p.screenshot(path=str(OUT / f"v9.6-tiles-{w}.png")); p.context.close()
    except Exception as x: record(False, name + " stopped with an error", " ".join(str(x).split())[:500])


# v9.7: chevrons and ▶ on a course's page, Endgames, Daily endgames and My level; the details beside the board; 3 games
# first; Endgames without dates; the scoreboard's order and Close
def v97_checks(browser, base_url):
    import datetime, json
    name = "v9.7"; base = base_url.rsplit("/", 1)[0] + "/"
    now = datetime.datetime.now(datetime.timezone.utc); day = lambda k: (now - datetime.timedelta(days=k)).strftime("%Y-%m-%d")
    LONG = "Pawn on 6th, king beside it"
    ENDS = [("T9000001", LONG, "grandmaster", "r6k/8/8/8/8/8/8/R2BK3 w - - 0 1", ["1-0", "0-1", "1-0", "1-0"], 91.6, 47, 0, "Mixed"),   # today
            ("T9000002", "Rook mate", "beginner", "7k/8/8/8/8/8/8/R3K3 w - - 0 1", ["1/2-1/2"], 0, None, 40, "Rook"),   # 40 days ago, never won
            ("T9000003", "Pawns", "beginner", "7k/8/8/8/8/8/P7/4K3 w - - 0 1", ["1-0", "1-0", "1-0"], 100, 125, 41, "Pawn")]
    ENDS += [("T90001%02d" % i, "Filler %d" % i, "master", "7k/8/8/8/8/8/P7/%dK%d w - - 0 1" % (i % 6 + 1, 6 - i % 6), ["1-0"], 50, 60, 50 + i, "Pawn") for i in range(12)]
    rows = []
    for pid, title, lv, fen, res, best, fast, ago, cat in ENDS:
        gs = [{"try": len(res) - k, "played_at": (now - datetime.timedelta(days=ago, seconds=20 * k)).strftime("%Y-%m-%dT%H:%M:%SZ"), "result": x, "termination": "Checkmate" if x == "1-0" else "Resigned" if x == "0-1" else "Stalemate",
               "pgn": '[Result "%s"]\n[FEN "%s"]\n\n1. Kd2 %s' % (x, fen, x)} for k, x in enumerate(res)]
        rows.append({"day": day(ago), "position_id": pid, "strength": "2200", "games": gs, "wins": res.count("1-0"), "best_score": best, "fastest_win_secs": fast,
                     "positions": {"title": title, "difficulty": lv, "fen": fen, "endgame_category": "pawn"}})
    dl = [{"id": "D9000001", "day": day(1), "title": "Yesterday", "fen": ENDS[0][3], "level": "grandmaster", "category": "rook_minor", "tries": 0, "last_result": None}]
    cp = [{"id": e[0], "fen": e[3], "title": e[1], "difficulty": e[2], "theme": None, "tries": len(e[4]), "wins": e[4].count("1-0"), "wins_in_row": 0} for e in ENDS[:3]] + [{"id": "T9000009", "fen": "7k/8/8/8/8/8/8/Q3K3 w - - 0 1", "title": "Never played", "difficulty": "beginner", "theme": None, "tries": 0, "wins": 0, "wins_in_row": 0}]
    def sb(r):
        u = r.request.url; ok = lambda b: r.fulfill(status=200, content_type="application/json", body=json.dumps(b))
        if "/rest/v1/results" in u: return ok(rows if "games" in u else [])
        if "past_dailies" in u: return ok(dl)
        if "/rest/v1/profiles" in u: return ok([{"account_type": "free", "first_name": "Rob"}])
        if "my_courses" in u: return ok({"current": "c1", "courses": [{"id": "c1", "name": "Rooks", "status": "live", "kind": "official", "mine": False, "level": "beginner", "positions": 4, "stages": [0, 1, 1, 1, 1], "hearted": True, "hearted_at": None}]})
        if "my_course_positions" in u: return ok(cp)
        return ok([])
    def go(w=360, scheme="dark"):
        page = browser.new_context(viewport={"width": w, "height": 740}, color_scheme=scheme).new_page(); page.errors = []
        page.on("pageerror", lambda e: page.errors.append(str(e)))
        page.route("**/*.supabase.co/**", sb); page.route("**/stockfish-*", lambda r: r.abort()); page.route("**/tablebase.lichess.ovh/**", lambda r: r.abort())
        page.add_init_script("localStorage.setItem('pe-howto', '1'); localStorage.setItem('pe-name-asked', '1'); if (!localStorage.getItem('pe-report')) localStorage.setItem('pe-report', 'games'); localStorage.setItem('pe-auth', JSON.stringify({access_token: 't.e30.x', refresh_token: 'r1', expires_at: 4102444800, email: 't@example.com', id: 'u1'}))")
        page.goto(base); page.wait_for_function("typeof PE !== 'undefined'", timeout=10000); page.wait_for_timeout(800); return page
    info = lambda page, box: " ".join(page.inner_text(box + " .crs-info").split())
    # nothing past the row or the details' edge, the # over the numbers, one-line rows alike
    fits = """box => { const R = e => e.getBoundingClientRect(), b = document.querySelector(box), bad = [];
        b.querySelectorAll('.crs-info').forEach(i => i.querySelectorAll('.lvl,.ci-c,.ci-l,.ci-l b').forEach(x => { if (R(x).right > R(i).right + 1 || R(x).left < R(i).left - 1 || x.scrollWidth > x.clientWidth + 1 && x.clientWidth) bad.push(x.className + x.textContent); }));
        b.querySelectorAll('.crs-info').forEach(i => { if (i.scrollHeight > 157) bad.push('tall ' + i.scrollHeight); });
        const cv = [...b.querySelectorAll('.crs-cv')].map(x => Math.round(R(x).left)), go = [...b.querySelectorAll('.crs-go .crs-pl')].map(x => Math.round(R(x).left)), n = [...b.querySelectorAll('.crs-op .crs-g')].map(x => Math.round(R(x).right)), h = b.querySelector('.crs-hd span:nth-child(2)');
        return [bad, new Set(cv).size, new Set(go).size, !h || Math.abs(R(h).right - n[0]) < 4, document.scrollingElement.scrollWidth <= innerWidth]; }"""
    for w, scheme in ((360, "dark"), (393, "light")):
        page = go(w, scheme); v = f"{name} ({w}px, {scheme})"; shot = lambda n: page.screenshot(path=str(OUT / f"v9.7-{n}-{w}.png"))
        try:
            page.click("#st-rep"); page.wait_for_timeout(1300); page.wait_for_timeout(250)
            a = [page.inner_text("#rp-sub"), page.locator("#er-tab .crs-r").count()]
            page.click('#er-tab [data-er="T9000001"]'); page.wait_for_timeout(150); shot("endgames")
            a += [info(page, "#er-tab"), page.locator("#er-tab .row.gl").count(), page.inner_text("#er-tab .gl-all"), page.evaluate(fits, "#er-tab")]
            page.click("#er-tab .gl-all"); page.wait_for_timeout(100); a.append(page.locator("#er-tab .row.gl").count())
            for x in ("T9000002", "T9000003"): page.click(f'#er-tab [data-er="{x}"]'); page.wait_for_timeout(120); a += [info(page, "#er-tab"), page.locator("#er-tab .gl-all").count()]
            record(a == ["20 games · 15 endgames", 10, "GRANDMASTER Mixed Won 3 of 4 Best +score 92 Fastest win 0:47", 3, "Show all 4 games", [[], 1, 1, True, True], 4,
                         "BEGINNER Rook Won 0 of 1 Best +score – Fastest win –", 0, "BEGINNER Pawn Won 3 of 3 Best +score 100 Fastest win 2:05", 0],
                   f"{v}: Endgames: no dates, everything played, the details beside the board, 3 games then all", str(a))
            # ▶ straight to the game, on this page, and back to the same place; a review too
            page.select_option("#rp-rep", "ended"); page.wait_for_timeout(150); page.click("#er-more"); page.evaluate("window.__same = 1"); page.wait_for_timeout(150)
            page.click('#er-tab [data-er="T9000103"]'); page.wait_for_timeout(150); page.evaluate("document.querySelector('#reports').scrollTop = 330"); page.wait_for_timeout(100); y = page.evaluate("document.querySelector('#reports').scrollTop")
            page.evaluate("document.querySelector('#er-tab .crs-r.open .row.gl').click()"); page.wait_for_timeout(1200); b = [page.is_visible("#game-v")]; page.click("#g-back"); page.wait_for_timeout(1200)
            b += [page.evaluate("document.querySelector('#reports').scrollTop") == y]
            page.evaluate("document.querySelector('#er-tab [data-pid=T9000103]').click()"); page.wait_for_timeout(1400); b += [app(page, "G.idOf(G.fen0)"), page.is_visible("#reports"), page.inner_text("#gt .hs"), page.get_attribute("#home", "aria-label")]
            page.click("#home"); page.wait_for_timeout(2300); b += [page.evaluate("window.__same"), page.input_value("#rp-rep"), page.locator('#er-tab .crs-r.open [data-er="T9000103"]').count(), page.evaluate("document.querySelector('#reports').scrollTop") == y]
            record(y == 330 and b == [True, True, "T9000103", False, "Filler 3", "Back to My progress", 1, "ended", 1, True], f"{v}: ▶ on Endgames plays the position without a reload; back from it, and from a review, comes to the same place", f"{y} {b}")
            # Daily endgames: a padlock in place of ▶, its words under the row, and not played yet
            page.select_option("#rp-rep", "daily"); page.wait_for_selector("#dh-tab .crs-r", timeout=5000); page.click("#dh-tab .crs-go"); page.wait_for_timeout(100); d = [page.inner_text("#dh-tab .dh-say"), page.locator("#dh-tab .crs-drawer").count(), page.is_visible("#reports")]
            page.click("#dh-tab .crs-op"); page.wait_for_timeout(150); shot("daily"); d += [info(page, "#dh-tab"), page.locator("#dh-tab .crs-glab").count(), page.locator("#dh-tab .crs-row .lvl").count(), page.evaluate(fits, "#dh-tab")]
            record(d == ["Playing earlier daily endgames is part of Pro.", 0, True, "GRANDMASTER Mixed Not played yet", 0, 0, [[], 1, 1, True, True]], f"{v}: Daily endgames: the padlock says why without opening the row; the level beside the board; not played yet", str(d))
            page.click("#rp-home"); page.wait_for_timeout(1200)
            # A course's page
            page.evaluate("import('./js/courses.js').then(m => m.openCourse({id: 'c1'}))"); page.wait_for_selector("#crs-tab .crs-go", timeout=6000); page.wait_for_timeout(400); e = []
            for part in (".prog", ".crs-tt", ".crs-g", ".crs-cv"):
                page.click(f'#crs-tab [data-row="T9000001"] {part}'); page.wait_for_timeout(120); e.append(page.locator("#crs-tab .crs-drawer").count())
            page.click('#crs-tab [data-row="T9000001"]'); page.wait_for_selector("#crs-tab .row.gl", timeout=6000); page.wait_for_timeout(150); shot("course")
            e += [info(page, "#crs-tab"), page.locator("#crs-tab .row.gl").count(), page.get_attribute('#crs-tab [data-row="T9000001"]', "aria-label"), page.evaluate(fits, "#crs-tab")]
            tt = page.evaluate("(() => { const t = document.querySelector('#crs-tab [data-row=T9000001] .crs-tt'); return t.scrollWidth <= t.clientWidth; })()")
            page.click('#crs-tab [data-row="T9000009"]'); page.wait_for_timeout(150); e.append(info(page, "#crs-tab"))
            page.click('#crs-tab [data-pid="T9000009"]'); page.wait_for_timeout(1000); e.append(app(page, "G.idOf(G.fen0)"))
            record(e == [1, 0, 1, 0, "GRANDMASTER Mixed Won 3 of 4 Best +score 92 Fastest win 0:47", 3, LONG + ", 4 games: hide the board and your games", [[], 1, 1, True, True], "BEGINNER Queen Not played yet", "T9000009"] and (tt or w < 393),
                   f"{v}: a course's page: the ring, title, number and chevron each open and close the row; the details; ▶ plays", f"{e} title {tt}")
        except Exception as x: record(False, f"{v} stopped with an error", " ".join(str(x).split())[:400])
        record(not page.errors, f"{v}: no errors in the page", "; ".join(page.errors[:3])); page.context.close()
    # The scoreboard
    for w, h in ((360, 640), (393, 852), (820, 1180)):
        page = go(w, "dark" if w == 360 else "light"); page.set_viewport_size({"width": w, "height": h})
        try:
            got = []
            for how in ("button", "tap", "key"):
                page.evaluate("home => import('./js/results.js').then(m => { window.__n = 0; m.showStreak({streak: 21, streakUp: true, dw: {n: 21, last: null}, winsUp: true, home, rc: {from: 1300, to: 1308, n: 30}}, () => { window.__n++; }); })", how == "button"); page.wait_for_timeout(2300)
                g = page.evaluate("""() => { const q = s => document.querySelector('#streak ' + s), R = s => q(s).getBoundingClientRect(), s = document.querySelector('#streak'), b = R('#stk-x');
                    return [R('#stk-rc').bottom <= R('#stk-badge').top, Math.abs(R('#stk-rc').top - R('#stk-streak').top) < 1, Math.round(R('.stk-row').top - R('.stk-h').bottom), q('#stk-x').textContent, Math.round(b.width), Math.round(b.height), s.scrollHeight <= s.clientHeight, Math.round(b.top - R('#stk-badge').bottom) === 32]; }""")
                if how == "button": page.screenshot(path=str(OUT / f"v9.7-scoreboard-{w}.png")); page.click("#stk-x")
                elif how == "tap": page.mouse.click(w / 2, 30)
                else: page.focus("#stk-x"); page.keyboard.press("Enter")
                page.wait_for_timeout(1200); got.append(g + [page.evaluate("window.__n"), page.is_visible("#streak")])
            record(got == [[True, True, 28 if h < 700 else 36, "Close", 230, 48, True, True, 1, False]] * 3, f"{name}: My scoreboard ({w}x{h}): Rating and Streak, then the badge, then Close (once: button, a tap anywhere, by keyboard); no scrolling", str(got))
        except Exception as x: record(False, f"{name}: the scoreboard stopped with an error", " ".join(str(x).split())[:300])
        page.context.close()


# v9.8: the heart beside the board, a loss's real +score, the play triangles centred, the first visit's easy win, How to play
def v98_checks(browser, base_url):
    import datetime, json, io
    from PIL import Image
    name = "v9.8"; base = base_url.rsplit("/", 1)[0] + "/"
    now = datetime.datetime.now(datetime.timezone.utc); day = lambda k: (now - datetime.timedelta(days=k)).strftime("%Y-%m-%d")
    T, D, FEN = "T9000001", "D9000001", "r6k/8/8/8/8/8/8/R2BK3 w - - 0 1"
    DF = "7k/8/8/8/8/8/8/R3K3 w - - 0 1"
    def games(ends): return [{"try": len(ends) - k, "played_at": (now - datetime.timedelta(minutes=k)).strftime("%Y-%m-%dT%H:%M:%SZ"), "result": x, "termination": t,
                              "pgn": '[Result "%s"]\n[FEN "%s"]\n%s\n1. Kd2 %s' % (x, FEN, '[PlusRating "%s"]\n' % p if p else "", x)} for k, (x, t, p) in enumerate(ends)]
    rows = [{"day": day(0), "position_id": T, "strength": "2200", "games": games([("0-1", "Time", "45"), ("0-1", "Checkmate", "31"), ("0-1", "Resigned", "0")]), "wins": 0, "best_score": 45, "fastest_win_secs": None, "positions": {"title": "King on the sixth", "difficulty": "grandmaster", "fen": FEN, "endgame_category": "rook_minor"}},
            {"day": day(1), "position_id": D, "strength": "2200", "games": games([("0-1", "Resigned", "12"), ("0-1", "Time", ""), ("1/2-1/2", "Restarted", "")]), "wins": 0, "best_score": 0, "fastest_win_secs": None, "positions": {"title": "Yesterday", "difficulty": "beginner", "fen": DF, "endgame_category": "rook"}}]
    dl = [{"id": D, "day": day(1), "title": "Yesterday", "fen": DF, "level": "beginner", "category": "rook", "tries": 3, "last_result": "loss"}, {"id": "D9000002", "day": day(2), "title": "Locked", "fen": "7k/8/8/8/8/8/P7/4K3 w - - 0 1", "level": "master", "category": "pawn", "tries": 0, "last_result": None}]
    st = {"favs": set(), "err": None, "calls": []}
    def sb(r):
        u = r.request.url; ok = lambda b: r.fulfill(status=200, content_type="application/json", body=json.dumps(b))
        if "set_favourite" in u:
            b = json.loads(r.request.post_data); st["calls"].append((b["p_id"], b["p_on"]))
            if st["err"]: return r.fulfill(status=400, content_type="application/json", body=json.dumps(st["err"]))
            (st["favs"].add if b["p_on"] else st["favs"].discard)(b["p_id"]); return ok(None)
        if "/rest/v1/favourites" in u: return ok([{"position_id": i, "created_at": "2026-12-01T00:00:00Z", "removed_at": None, "positions": {"id": i, "fen": FEN if i == T else DF, "title": "King on the sixth", "is_mine": False, "difficulty": "grandmaster"}} for i in st["favs"]])
        if "/rest/v1/results" in u: return ok(rows if "games" in u else [])
        if "past_dailies" in u: return ok(dl)
        if "/rest/v1/profiles" in u: return ok([{"account_type": "free", "first_name": "Rob"}])
        if "my_courses" in u: return ok({"current": "c1", "courses": [{"id": "c1", "name": "Rooks", "status": "live", "kind": "official", "mine": False, "level": "beginner", "positions": 1, "stages": [0, 1, 0, 0, 0], "hearted": True, "hearted_at": None}]})
        if "my_course_positions" in u: return ok([{"id": T, "fen": FEN, "title": "King on the sixth", "difficulty": "grandmaster", "theme": None, "tries": 3, "wins": 0, "wins_in_row": 0}])
        return ok([])
    AUTH = "localStorage.setItem('pe-auth', JSON.stringify({access_token: 't.e30.x', refresh_token: 'r1', expires_at: 4102444800, email: 't@example.com', id: 'u1'}));"
    def go(w=360, h=740, scheme="dark", auth=True, first=False, path=""):
        page = browser.new_context(viewport={"width": w, "height": h}, color_scheme=scheme).new_page(); page.errors = []
        page.on("pageerror", lambda e: page.errors.append(str(e)))
        page.route("**/*.supabase.co/**", sb); page.route("**/stockfish-*", lambda r: r.abort()); page.route("**/tablebase.lichess.ovh/**", lambda r: r.abort())
        page.add_init_script(("" if first else "localStorage.setItem('pe-howto', '1');") + "localStorage.setItem('pe-name-asked', '1'); localStorage.setItem('pe-report', 'ended');" + (AUTH if auth else ""))
        page.goto(base + path); page.wait_for_function("typeof PE !== 'undefined'", timeout=10000); page.wait_for_timeout(900); return page
    def area(page, sel):   # how far a triangle's (or padlock's) centre of area is from its circle's centre, in px
        el = page.locator(sel).first; el.scroll_into_view_if_needed()
        page.evaluate("s => { const c = document.querySelector(s); c.style.cssText += ';background:#000 !important;color:#fff !important;box-shadow:none !important'; c.parentElement.style.background = '#000'; }", sel); page.wait_for_timeout(250)
        b = page.evaluate("s => { const r = document.querySelector(s).getBoundingClientRect(), v = document.querySelector(s + ' svg').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2, v.left, v.top, v.width, v.height]; }", sel)
        x0, y0 = int(b[2]) - 1, int(b[3]) - 1
        im = Image.open(io.BytesIO(page.screenshot(clip={"x": x0, "y": y0, "width": int(b[4]) + 3, "height": int(b[5]) + 3}))).convert("L")
        q = [(x, y, im.getpixel((x, y))) for x in range(im.width) for y in range(im.height)]; t = sum(a[2] for a in q) or 1
        return [round(x0 + sum((a[0] + .5) * a[2] for a in q) / t - b[0], 2), round(y0 + sum((a[1] + .5) * a[2] for a in q) / t - b[1], 2)]
    near = lambda a: abs(a[0]) <= .5 and abs(a[1]) <= .5
    geo = """box => { const R = e => e.getBoundingClientRect(), i = document.querySelector(box + ' .crs-info'), h = i.querySelector('.ci-fav'), p = R(h.querySelector('path')), l = R(i.querySelector('.lvl')), b = R(h), n = i.querySelector('.ci-l b');
        return [Math.abs((p.top + p.bottom) / 2 - (l.top + l.bottom) / 2) <= 1.5, Math.abs(p.right - R(n || i).right) <= 2, l.right < p.left, i.querySelector('.lvl').scrollWidth <= i.querySelector('.lvl').clientWidth + 1, b.width, b.height, document.scrollingElement.scrollWidth <= innerWidth]; }"""
    state = lambda page, box: [page.get_attribute(box + " .ci-fav", "aria-label"), page.evaluate("b => document.querySelector(b + ' .ci-fav').classList.contains('on')", box)]
    ADD, REM, GOOD = "Add King on the sixth to favourites", "Remove King on the sixth from favourites", [True, True, True, True, 44, 44, True]
    for w, scheme in ((360, "dark"), (393, "light")):
        st.update(favs=set(), err=None, calls=[]); v = f"{name} ({w}px, {scheme})"; page = go(w, scheme=scheme); shot = lambda n: page.screenshot(path=str(OUT / f"v9.8-{n}-{w}.png"))
        try:
            page.click("#st-rep"); page.wait_for_timeout(1500); page.click('#er-tab [data-er]'); page.wait_for_timeout(150)
            a = [page.evaluate(geo, "#er-tab"), state(page, "#er-tab"), page.locator("#er-tab .row.gl .pr").all_inner_texts()]; shot("endgames")
            page.click("#er-tab .ci-fav"); page.wait_for_timeout(400); a += [state(page, "#er-tab"), page.inner_text("#er-tab .favmsg"), page.locator("#er-tab .crs-drawer").count()]; shot("heart-on")
            page.evaluate("document.querySelector('#er-tab .row.gl').click()"); page.wait_for_timeout(1300); a += [page.get_attribute("#g-fav", "aria-pressed"), page.inner_text("#g-info").count("+45"), page.locator("#g-hist .pr").all_inner_texts()]
            page.click("#g-fav"); page.wait_for_timeout(300); page.click("#g-back"); page.wait_for_timeout(1300); a += [state(page, "#er-tab")]
            record(a == [GOOD, [ADD, False], ["+45", "+31", "+0"], [REM, True], "Added to favourites", 1, "true", 1, ["+45", "+31", "+0"], [ADD, False]],
                   f"{v}: Endgames: the heart level with the level badge, a tap fills it, a game's review agrees; a loss shows its real +score, a resignation +0", str(a))
            page.focus("#er-tab .ci-fav"); page.keyboard.press("Enter"); page.wait_for_timeout(300); b = [state(page, "#er-tab")[1]]
            st["err"] = {"message": "favourites_limit", "details": "Free accounts can have 10 favourites."}; page.click("#er-tab .ci-fav"); page.wait_for_timeout(300); b += [state(page, "#er-tab")[1], page.inner_text("#er-tab .favmsg")]
            st["err"] = {"message": "x"}; page.click("#er-tab .ci-fav"); page.wait_for_timeout(300); b += [state(page, "#er-tab")[1], page.inner_text("#er-tab .favmsg")]; shot("heart-message"); st["err"] = None
            page.click("#er-tab .ci-fav"); page.wait_for_timeout(300)   # off again, for the steps below
            record(b == [True, True, "Free accounts can have 10 favourites.", True, "Couldn’t update favourites. Check you’re online and try again."], f"{v}: the heart by keyboard; a refused save puts it back and says so", str(b))
            page.select_option("#rp-rep", "daily"); page.wait_for_selector("#dh-tab .crs-r", timeout=5000); page.click("#dh-tab .crs-r:nth-of-type(2) .crs-op"); page.wait_for_selector("#dh-tab .row.gl", timeout=5000); page.wait_for_timeout(150)
            c = [page.evaluate(geo, "#dh-tab"), page.locator("#dh-tab .row.gl .pr").all_inner_texts()]; page.click("#dh-tab .ci-fav"); page.wait_for_timeout(300); c += [state(page, "#dh-tab")]; shot("daily")
            page.click('#dh-tab [data-row="D9000002"]'); page.wait_for_timeout(200); c += [page.locator("#dh-tab .crs-info").count(), page.locator("#dh-tab .ci-fav").count()]
            lock, tri = area(page, "#dh-tab .crs-go.locked .crs-pl"), area(page, "#dh-tab .crs-go:not(.locked) .crs-pl")
            record(c == [GOOD, ["+0", "–", "–"], ["Remove Yesterday from favourites", True], 1, 0], f"{v}: Daily endgames: the heart, none on a locked endgame; a loss with no +score saved shows –", str(c))
            page.click("#rp-home"); page.wait_for_timeout(1200)
            page.evaluate("import('./js/courses.js').then(m => m.openCourse({id: 'c1'}))"); page.wait_for_selector("#crs-tab .crs-go", timeout=6000); page.click("#crs-tab [data-row]"); page.wait_for_selector("#crs-tab .row.gl", timeout=6000); page.wait_for_timeout(200)
            d = [page.evaluate(geo, "#crs-tab"), state(page, "#crs-tab")]; page.click("#crs-tab .ci-fav"); page.wait_for_timeout(300); shot("course"); d += [state(page, "#crs-tab"), st["calls"][-1]]
            page.click("#crs-tab .crs-go"); page.wait_for_timeout(1300); d += [page.get_attribute("#fav", "aria-pressed")]
            record(d == [GOOD, [ADD, False], [REM, True], (T, True), "true"], f"{v}: a course's page: the heart, and the game's own heart agrees", str(d))
            page.evaluate("""() => { const b = document.createElement('div'); b.className = 'pk'; b.id = 'tri-t'; b.style.cssText = 'position:fixed;inset:0;z-index:999;background:#000'; const s = document.querySelector('#crs-tab .crs-go svg').outerHTML;
                b.innerHTML = '<div style="position:absolute;left:20px;top:20px;width:100px;height:100px"><span class="rec-play">' + s.replace(/"18"/g, '"22"') + '</span></div><div style="position:absolute;left:150px;top:20px"><span class="nx-p">' + s.replace(/"18"/g, '"20"') + '</span></div>'; document.body.append(b); }""")
            g1, g2 = area(page, "#tri-t .rec-play"), area(page, "#tri-t .nx-p")
            record(all(near(x) for x in (tri, g1, g2)) and abs(lock[0]) <= .5, f"{v}: the ▶ is centred in its circle by its area (blue, the Recommended tile's, the next game's); the padlock too", f"{tri} {g1} {g2} padlock {lock}")
        except Exception as x: record(False, f"{v} stopped with an error", " ".join(str(x).split())[:400])
        record(not page.errors, f"{v}: no errors in the page", "; ".join(page.errors[:3])); page.context.close()
    # Item 7: the category names; the saved values are as they were
    page = go(393, scheme="light"); NAMES = ["All categories", "Pawn", "Rook", "Minor", "Mixed", "Queen"]
    try:
        page.reload(); page.wait_for_function("typeof PE !== 'undefined'"); page.wait_for_timeout(700)
        a = [page.evaluate("s => [...document.querySelector(s).options].map(o => o.textContent)", x) == NAMES for x in ("#dh-cat", "#rpf-cat")]
        page.click("#st-rep"); page.wait_for_timeout(1500); page.click("#rp-fb"); page.select_option("#rpf-cat", "rook_minor"); page.keyboard.press("Escape"); page.wait_for_timeout(150); a += [page.inner_text("#rp-fl-t"), page.locator("#er-tab .crs-r").count()]
        page.click("#er-tab [data-er]"); page.wait_for_timeout(150); a += [page.inner_text("#er-tab .ci-c")]; page.screenshot(path=str(OUT / "v9.8-mixed.png"))
        a += [page.evaluate("import('./js/endgame.js').then(m => ['7k/8/8/8/8/8/P7/4K3', '7k/8/8/8/8/8/8/R3K3', '7k/8/8/8/8/8/8/2B1K3', '6nk/8/8/8/8/8/8/R3K3', 'r6k/8/8/8/8/8/8/Q1B1K3'].map(m.category))"), page.evaluate("fetch('./js/adminpage.js').then(r => r.text()).then(t => /minor_piece: \"Minor\", rook_minor: \"Mixed\"/.test(t))"),
              page.evaluate("Promise.all([fetch('./').then(r => r.text()), fetch('./js/controls.js').then(r => r.text())]).then(t => t.some(x => />Minor piece<|Rook &amp; minor/.test(x)))")]
        record(a == [True] * 2 + ["Mixed", 1, "Mixed", NAMES[1:], True, False], name + ": categories are Pawn, Rook, Minor, Mixed and Queen in every filter, beside the board and on the admin page; the filter works", str(a))
    except Exception as x: record(False, f"{name}: the category names stopped with an error", " ".join(str(x).split())[:400])
    page.context.close()
    # First visit and How to play
    POINTS = ["Know your goal", "Tap to move", "Help is here", "Keep improving"]
    btns = lambda page: [page.inner_text(x).strip() for x in ("#howto-easy", "#howto-close") if page.is_visible(x)]
    EASY, GOT = ["Start with an easy win", "Go to the start page"], ["Got it"]
    for w, h, scheme in ((390, 844, "dark"), (360, 740, "light")):
        page = go(w, h, scheme, auth=False, first=True); v = f"{name} first visit ({w}px, {scheme})"
        try:
            page.screenshot(path=str(OUT / f"v9.8-howto-{w}.png"))
            a = [page.locator("#howto .ht-l h3").all_inner_texts(), btns(page), page.evaluate("(() => { const h = document.querySelector('#howto'); return [h.scrollHeight <= h.clientHeight, h.scrollWidth <= h.clientWidth]; })()")]
            ha = page.evaluate("document.querySelector('#howto .hd').getBoundingClientRect().top")
            page.focus("#howto-easy"); page.keyboard.press("Enter"); page.wait_for_timeout(1300)
            a += [page.is_visible("#howto"), page.is_visible("#start"), app(page, "G.idOf(G.fen0)")]
            # won: on to today's endgame
            page.evaluate("""async () => { const s = await import('./js/state.js'), r = await import('./js/results.js'); const e = s.G.easy; s.loadFen('4k3/R7/8/8/8/K7/8/3R4 w - - 0 1'); s.G.fen0 = '4k3/8/8/8/8/K7/2R5/3R4 w - - 0 1'; s.G.chess.load('R3k3/8/8/8/8/K7/8/8 b - - 0 1'); s.G.chess.load('R5k1/5ppp/8/8/8/K7/8/8 b - - 0 1'); r.showEnd(s.G.chess); }"""); page.wait_for_selector("#end.show", timeout=6000); page.wait_for_timeout(900)
            page.screenshot(path=str(OUT / f"v9.8-easy-won-{w}.png")); a += [" ".join(page.inner_text("#end-course").split())]
            page.click("#end-today"); page.wait_for_timeout(1300); a += [app(page, "G.fen0 === PE.TODAY.fen"), page.is_visible("#end"), page.is_visible("#start"), app(page, "G.easy")]
            record(a == [POINTS, EASY, [True if h > 800 else a[2][0], True], False, False, "T7671630", "Nice work. Ready for today’s endgame?", True, False, False, None], f"{v}: four points and two buttons; the easy win is Ladder mate; won, a tap plays today's endgame", str(a))
            page.reload(); page.wait_for_function("typeof PE !== 'undefined'"); page.wait_for_timeout(700); b = [page.is_visible("#howto")]
            page.click("#acct"); page.wait_for_timeout(400); page.click('#account [data-ac="howto"]'); page.wait_for_timeout(300); b += [btns(page), abs(page.evaluate("document.querySelector('#howto .hd').getBoundingClientRect().top") - ha) < 1, page.locator("#howto .ht-l li").count(), page.locator("#howto a").count()]
            page.click("#howto-x"); page.wait_for_timeout(300); page.click('#account [data-ac="about"]'); page.wait_for_timeout(300); page.screenshot(path=str(OUT / f"v9.9-about-{w}.png")); b += [page.locator("#ab-rules").count(), page.locator("#about .ab-cred").count()]
            page.click("#about-x"); page.wait_for_timeout(300); b += [page.is_visible("#account"), page.is_visible("#about")]
            record(b == [False, [], True, 4, 0, 0, 0, True, False], f"{v}: not offered again; from the Account menu the title is in the same place and there are no buttons; Scoring and rules is gone from About", str(b))
        except Exception as x: record(False, f"{v} stopped with an error", " ".join(str(x).split())[:400])
        record(not page.errors, f"{v}: no errors in the page", "; ".join(page.errors[:3])); page.context.close()
    got = []
    for kw in ({"auth": True}, {"auth": False, "path": "?p=T7671630"}, {"auth": False, "path": "?c=C1234567"}):
        page = go(390, 844, first=True, **kw); got.append(btns(page)); page.context.close()
    page = go(390, 844, auth=False, first=True); page.click("#howto-close"); page.wait_for_timeout(400); got.append([page.is_visible("#howto"), page.is_visible("#start")]); page.click("#st-play"); page.wait_for_timeout(1200)
    got.append([app(page, "G.fen0 === PE.TODAY.fen"), app(page, "G.easy || null")]); page.context.close()
    page = go(390, 844, auth=False, first=True); page.click("#howto-easy"); page.wait_for_timeout(1200); page.click("#home"); page.wait_for_timeout(1300); got.append([page.is_visible("#start"), page.is_visible("#howto")]); page.context.close()
    record(got == [GOT, GOT, GOT, [False, True], [True, None], [True, False]], f"{name}: Got it when signed in or at a shared link; Go to the start page; leaving the easy win goes to the start page", str(got))


def v99_checks(browser, base_url):
    """v9.9: the Account pages in one style, The +Method, the light buttons, the report's name never cut short"""
    name = "v9.9"
    LV = """s => [...document.querySelectorAll(s + ' .ht-l li')].map(l => { const m = q => { const r = l.querySelector(q).getBoundingClientRect(); return r.top + r.height / 2; }; return Math.abs(m('.ht-i') - m('h3')) < 1; })"""
    STY = "s => { const c = getComputedStyle(document.querySelector(s)); return [c.fontFamily.split(',')[0], c.fontSize, c.fontWeight, c.lineHeight, c.color].join(); }"
    ROOM = "s => { const e = document.querySelector(s); return [e.scrollHeight <= e.clientHeight, e.scrollWidth <= e.clientWidth]; }"
    for w, h, scheme in ((393, 693, "light"), (360, 640, "dark")):
        ctx = browser.new_context(viewport={"width": w, "height": h}, device_scale_factor=2, color_scheme=scheme, has_touch=True)
        ctx.route("**/stockfish-*", lambda r: r.abort()); ctx.route("**/tablebase.lichess.ovh/**", lambda r: r.abort()); ctx.route("**/*.supabase.co/**", lambda r: r.abort())
        ctx.add_init_script("try { localStorage.setItem('pe-howto', '1'); } catch (e) {}")
        page = ctx.new_page(); v = f"{name} ({w}px, {scheme})"
        try:
            page.goto(base_url + "#account"); page.wait_for_function("typeof PE !== 'undefined'"); page.wait_for_timeout(700)
            row = page.evaluate("(() => { const s = document.querySelector('#account [data-ac=words] > span').cloneNode(true); s.querySelector('[aria-hidden]').remove(); return s.textContent; })()")
            got = {}
            for k in ("howto", "words", "about", "privacy", "credits"):
                page.click(f"#account [data-ac={k}]"); page.wait_for_timeout(250); page.screenshot(path=str(OUT / f"v9.9-{k}-{w}.png"))
                got[k] = [page.evaluate(LV, "#" + k), page.evaluate(ROOM, "#" + k)]
                if k == "howto": want = page.evaluate(STY, "#howto .ht-l p")
                if k in ("about", "privacy"): got[k].append(page.evaluate(STY, f"#{k} .ht-l p") == want)
                if k == "words": got[k] += [page.evaluate(STY, "#words .ab-lead") == want, page.locator("#words .ab-lead").all_inner_texts()]
                if k == "about": got[k] += [page.inner_text("#ab-ver") != "", page.get_attribute("#about .ab-ft a", "href"), page.evaluate("document.querySelector('#about .card').lastElementChild.className")]
                if k == "credits": got[k] = [page.evaluate("[...document.querySelectorAll('#credits dd')].at(-1).textContent"), page.evaluate("document.querySelector('#credits').textContent.includes('https://github.com/robabutler/playendgames')")]
                page.go_back(); page.wait_for_timeout(250)
            record(got["howto"][0] == [True] * 4 and got["about"][0] == [True] * 4 and got["privacy"][0] == [True] * 5, f"{v}: every heading is level with its icon on How to play, About and Privacy", str(got))
            fit = [got[k][1] for k in ("howto", "words", "about", "privacy")]
            record(all(f[1] for f in fit) and (w < 393 or all(fit[i][0] for i in (0, 1, 3))) and fit[0][0] and fit[1][0], f"{v}: nothing too wide; How to play, The +Method and Privacy fit at 393 x 693 (About scrolls a little since v10.11’s quote), How to play and The +Method at 360 x 640", str(fit))
            record(got["about"][2] and got["privacy"][2] and got["words"][2] and got["about"][3:] == [True, "mailto:hello@playendgames.com", "ab-ft"], f"{v}: the same text style on all four; About ends with the version, engine and email", str(got))
            record(got["words"][3] == ["The playendgames+ approach to reviewing any endgame position.", "Always start with Evaluate. Consider the other four words to identify the best way forward.", "Tap a word to see what it means."] and row == "The Plus Method" and "Five key words" not in page.evaluate("document.body.innerText"), f"{v}: The +Method, its text, and read out as The Plus Method", f"{row!r} {got['words'][3]}")
            record(got["credits"] == ["Source code at github.com · GNU GPL v3", True], f"{v}: the shorter This app line; the full address is still in the licence text", str(got["credits"]))
            same = page.evaluate("""fetch('./privacy.html').then(r => r.text()).then(t => { const d = new DOMParser().parseFromString(t, 'text/html'), u = [...d.querySelectorAll('p')].find(p => p.textContent.trim() === 'The short version').nextElementSibling;
                return JSON.stringify([...u.children].map(x => x.textContent)) === JSON.stringify([...document.querySelectorAll('#privacy .ht-l p')].map(x => x.textContent)); })""")
            ic = page.evaluate("[document.querySelector('#howto .ht-l li:last-child svg').innerHTML, document.querySelector('#st-rep svg').innerHTML].map(x => (x.match(/M[^\"]+/g) || []).join(''))")
            record(same and ic[0] == ic[1] != "", f"{v}: Privacy's points match the full policy's short version; Keep improving has My progress's icon", f"{same} {ic}")
            page.click("#ac-x"); page.wait_for_timeout(400)
            b = page.evaluate("(() => { const f = s => { const c = getComputedStyle(document.querySelector(s)); return [c.backgroundColor, c.borderTopColor, c.color].join(); }; return ['#ac-x', '#st-alt', '#st-rep', '#stk-x', '#endagain', '#ed-ex-amend', '#pce-save', '#slip-on'].map(f); })()")
            record(len(set(b)) == 1 and "rgba(0, 0, 0, 0)" not in b[0], f"{v}: the light buttons have the corner buttons' fill and blue", str(b)); page.screenshot(path=str(OUT / f"v9.9-start-{w}.png"))
            # The report's name: Inter held back, then let in
            page.click("#st-rep"); page.wait_for_timeout(1500); bad = []
            for font in ("Arial", ""):
                page.evaluate("f => { document.querySelector('#reports .rsel').style.fontFamily = f; }", font)
                for o, n in (("ended", "Played"), ("daily", "Daily endgames"), ("insights", "My insights")):
                    page.select_option("#rp-rep", o); page.wait_for_timeout(80)
                    r = page.evaluate("(() => { const h = document.querySelector('#reports .rsel'), n = h.querySelector('.rs-n'), s = h.querySelector('select').getBoundingClientRect(), b = h.getBoundingClientRect(), c = h.querySelector('.chev').getBoundingClientRect(); return [n.textContent, h.scrollWidth <= h.clientWidth, n.getBoundingClientRect().right <= c.left + 1, Math.abs(s.width - b.width) < 1 && s.height >= 36 || [s.width, b.width, s.height], b.right <= innerWidth]; })()")
                    if r != [n, True, True, True, True]: bad.append([font, r])
                    if not font: page.screenshot(path=str(OUT / f"v9.9-report-{o}-{w}.png"))
            page.focus("#rp-home"); page.keyboard.press("Shift+Tab"); page.keyboard.press("Tab"); page.focus("#rp-rep")
            ring = page.evaluate("getComputedStyle(document.querySelector('#reports .rsel')).outlineStyle"); lab = page.evaluate("document.querySelector('#rp-rep').labels[0].textContent")
            record(not bad and ring == "solid" and lab == "Report", f"{v}: all four report names show in full, with the stand-in font and with Inter; a focus ring by keyboard", f"{bad} {ring} {lab}")
            # an older page has no .rs-n: the drop-down still works
            page.evaluate("document.querySelector('.rs-n').remove(); document.querySelector('.rsel').classList.remove('rs-t')"); page.select_option("#rp-rep", "insights"); page.wait_for_timeout(100)
            record(page.evaluate("getComputedStyle(document.querySelector('#rp-rep')).opacity") == "1" and page.evaluate("document.querySelector('#list-v').dataset.rep") == "insights", f"{v}: the reports still work in an older page")
            end = page.evaluate("import('./js/tipfmt.js').then(m => { const d = document.createElement('div'); d.innerHTML = m.tipHtml('[study]\\nx', '8/8/8/4k3/8/4K3/4P3/8 w - - 0 1'); return [d.querySelector('.tf-end .tf-p').textContent, d.querySelector('.kw').getAttribute('aria-label')]; })")
            record(end == ["Good luck! Take your time. This advice is for the starting position, so it may change as the game moves on. Practise using the +Method as you play, and come back to Evaluate whenever something changes.", "The Plus Method"], f"{v}: a study's ending names the +Method", str(end))
        except Exception as x: record(False, f"{v} stopped with an error", " ".join(str(x).split())[:500])
        ctx.close()


def v100_checks(browser, base_url):
    """v10.0: signed out, My endgames and My progress ask for a free account; shared links stay open"""
    OPEN_TO_ALL["on"] = False
    name = "v10.0"
    SAY = "Sign in or create an account, it’s free and no passwords are required."
    FEN = "8/8/8/4k3/8/8/4P3/4K3 w - - 0 1"
    COURSE = {"id": "C7000001", "status": "ok", "name": "King and pawn", "by": "Rob", "level": "beginner", "description": "", "mine": False, "doing": False,
              "positions": [{"id": f"T700000{i}", "fen": f"8/8/8/{i}k{7 - i}/8/8/4P3/4K3 w - - 0 1", "title": f"Position {i}", "tries": 0, "wins": 0} for i in range(1, 5)]}
    def supabase(route):
        u = route.request.url
        if "/rpc/player_course" in u and "players" not in u: route.fulfill(json=COURSE)
        elif "/rpc/shared_position" in u: route.fulfill(json=[{"id": "U7000001", "fen": FEN, "title": "Shared one"}])
        elif "/auth/v1/token" in u: route.abort()   # a renewal that can't be reached: still signed in
        elif "/rpc/" in u or "/rest/" in u: route.fulfill(json=[])
        else: route.abort()
    def go(w=390, h=844, scheme="light", auth=None, at="", howto=True):
        ctx = browser.new_context(viewport={"width": w, "height": h}, color_scheme=scheme, device_scale_factor=2)
        ctx.route("**/stockfish-*", lambda r: r.abort()); ctx.route("**/tablebase.lichess.ovh/**", lambda r: r.abort()); ctx.route("**/*.supabase.co/**", supabase)
        if howto: ctx.add_init_script("localStorage.setItem('pe-howto', '1'); localStorage.setItem('pe-name-asked', '1');")
        if auth is not None: ctx.add_init_script("localStorage.setItem('pe-auth', JSON.stringify({access_token: 't.e30.x', refresh_token: 'r1', expires_at: Math.floor(Date.now() / 1000) + (%d), email: 't@example.com', id: 'u1'}));" % auth)
        page = ctx.new_page(); page.errs = []; page.on("pageerror", lambda e: page.errs.append(str(e)))
        page.goto(base_url + at); page.wait_for_function("typeof PE !== 'undefined'", timeout=15000); page.wait_for_timeout(900)
        return page
    LOOK = """() => ({na: !document.querySelector('#na').hidden, pick: document.querySelector('#pick').classList.contains('show'), rp: !document.querySelector('#reports').hidden,
      pcs: document.querySelector('#pcs').classList.contains('show'), pcp: document.querySelector('#pcp').classList.contains('show'), start: !document.querySelector('#start').classList.contains('gone'),
      acct: document.querySelector('#account').classList.contains('show'), hash: location.hash, focus: document.activeElement && document.activeElement.id})"""
    look = lambda p: p.evaluate(LOOK)
    only = lambda a, *on: all(a[k] == (k in on) for k in ("na", "pick", "rp", "pcs", "pcp", "acct"))
    def part(what, fn):
        try: fn()
        except Exception as e: record(False, f"{name}: {what}", str(e)[:300])
    # the two buttons, every way of closing, light and dark
    def buttons():
        for w, h, scheme in ((390, 844, "light"), (360, 640, "dark"), (1366, 900, "light")):
            p = go(w, h, scheme); bad = []; v = f"{name} ({w}px, {scheme})"
            for b in ("#st-alt", "#st-rep"):
                closes = {"not now": lambda: p.click("#na-no"), "Escape": lambda: p.keyboard.press("Escape"), "Back": lambda: p.go_back(), "outside": lambda: p.mouse.click(8, h - 8)}
                for how, shut in closes.items():
                    n = p.evaluate("history.length"); p.click(b); p.wait_for_timeout(250); a = look(p); t = " ".join(p.inner_text("#na-p").split())
                    inside = p.evaluate("document.querySelector('#na').contains(document.activeElement)")
                    if not (only(a, "na") and a["start"] and t == SAY and inside): bad.append((b, how, "open", a, t))
                    if b == "#st-alt" and how == "not now": p.screenshot(path=str(OUT / f"v10.0-signed-out-{w}.png"))
                    shut(); p.wait_for_timeout(300); a = look(p)
                    if not (only(a) and a["start"] and a["hash"] == ""): bad.append((b, how, "closed", a))
            record(not bad and not p.errs, f"{v}: My endgames and My progress show the pop-up over the start page; Not now, Escape, Back and a tap outside close it", str(bad or p.errs)[:400])
            fits = p.evaluate("""() => { document.querySelector('#st-alt').click(); const r = document.querySelector('#na .ed-dnote-in').getBoundingClientRect(), t = document.elementFromPoint(innerWidth / 2, r.top + 12);
              return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight && document.querySelector('#na').contains(t); }""")
            record(fits, f"{v}: the pop-up fits and is on top"); p.context.close()
    part("the pop-up", buttons)
    def keys():
        p = go(); p.focus("#st-alt"); p.keyboard.press("Enter"); p.wait_for_timeout(250); order = []
        for k in ("Tab", "Tab", "Tab", "Shift+Tab"): p.keyboard.press(k); order.append(look(p)["focus"])
        p.keyboard.press("Escape"); p.wait_for_timeout(300); back = look(p)["focus"]
        label = p.inner_text("#na-go")
        record(order == ["na-go", "na-no", "na-go", "na-no"] and back == "st-alt" and label == "Sign in", f"{name}: Tab stays in the pop-up, the focus goes back to the button, and the button says Sign in", f"{order} {back} {label}")
        p.click("#st-rep"); p.wait_for_timeout(250); p.click("#na-go"); p.wait_for_timeout(500); a = look(p); box = p.is_visible("#acct-h")
        p.go_back(); p.wait_for_timeout(400); b = look(p)
        record(only(a, "acct") and box and only(b) and b["start"], f"{name}: Sign in opens the sign-in box; Back from it is the start page", f"{a} {box} {b}"); p.context.close()
    part("keys and Sign in", keys)
    def addresses():
        bad = []
        for at in ("#courses", "#my-games", "#g=abc", "#lv=beginner"):
            p = go(at=at); a = look(p); p.click("#na-no"); p.wait_for_timeout(300); b = look(p)
            if not (only(a, "na") and a["start"] and a["hash"] == "" and only(b) and b["hash"] == ""): bad.append((at, a, b))
            p.evaluate("h => { location.hash = h; }", at); p.wait_for_timeout(500); a = look(p)
            if not (only(a, "na") and a["hash"] == ""): bad.append((at, "typed", a))
            if p.errs: bad.append(p.errs)
            p.context.close()
        record(not bad, f"{name}: the addresses for Courses and My progress show the start page with the pop-up, signed out", str(bad)[:400])
    part("addresses", addresses)
    def signed_in():
        bad = []
        for what, left in (("signed in", 3600), ("a sign-in being renewed", -60)):
            p = go(auth=left); p.click("#st-alt"); p.wait_for_timeout(900); a = look(p)
            if not only(a, "pick"): bad.append((what, a))
            p.context.close(); p = go(auth=left); p.click("#st-rep"); p.wait_for_timeout(1600); a = look(p)
            if not only(a, "rp"): bad.append((what, a))
            p.context.close()
        p = go(auth=3600, at="#courses"); a = look(p); p.context.close()
        if not a["pcs"] or a["na"]: bad.append(("#courses", a))
        record(not bad, f"{name}: no pop-up signed in, or while a sign-in is being renewed", str(bad)[:400])
        p = go(auth=3600); p.click("#st-rep"); p.wait_for_timeout(1500); p.evaluate("localStorage.removeItem('pe-auth')")
        p.evaluate("import('./js/reports.js').then(m => m.refresh())"); p.wait_for_timeout(500)
        t = " ".join((p.text_content("#rp-out p") or "").split())
        record(t == SAY, f"{name}: My progress has the same words for a sign-in that has run out", t); p.context.close()
    part("signed in", signed_in)
    def shared():
        MOVE = "() => { const g = PE.G.chess, m = g.moves({verbose: true})[0]; return [m.from, m.to]; }"
        def play_and_leave(p):
            for q in p.evaluate(MOVE): p.click(f'#board [data-sq="{q}"]'); p.wait_for_timeout(150)
            p.wait_for_timeout(500); p.click("#home"); p.wait_for_timeout(300)
            asked = p.is_visible("#rsc")
            if asked: p.click("#rsc-y")
            p.wait_for_timeout(1200); return asked
        for at, what in (("?p=U7000001", "a shared position"), ("?fen=" + FEN.replace(" ", "_"), "a position shared by its pieces")):
            p = go(at=at); p.wait_for_timeout(900); a = look(p); label = p.get_attribute("#home", "aria-label"); asked = play_and_leave(p); b = look(p)
            record(only(a) and not a["start"] and label == "Home" and asked and only(b) and b["start"] and not p.errs, f"{name}: {what} plays signed out with no pop-up, and leaving it goes to the start page", f"{a} {label} {asked} {b} {p.errs}"); p.context.close()
        p = go(at="?c=C7000001"); a = look(p); p.click("#pcp-body [data-pid=T7000002]"); p.wait_for_timeout(1000); g = look(p); label = p.get_attribute("#home", "aria-label")
        p.click("#home"); p.wait_for_timeout(1000); b = look(p)
        p.click("#pcp-body [data-pid=T7000003]"); p.wait_for_timeout(1000); asked = play_and_leave(p); c = look(p)
        p.click("#pcp-body [data-pid=T7000004]"); p.wait_for_timeout(1000); p.evaluate("document.querySelector('#end').classList.add('show')"); p.wait_for_timeout(200); p.evaluate("document.querySelector('#end-home').click()"); p.wait_for_timeout(1000); d = look(p)
        p.click("#pcp-do"); p.wait_for_timeout(300); say = p.inner_text("#pcp-msg"); p.click("#pcp-x"); p.wait_for_timeout(400); e = look(p)
        p.click("#st-play"); p.wait_for_timeout(1000); p.click("#home"); p.wait_for_timeout(1000); f = look(p)
        record(only(a, "pcp") and only(g) and not g["start"] and label == "Back to the course" and only(b, "pcp") and asked and only(c, "pcp") and only(d, "pcp") and not p.errs,
               f"{name}: a shared course plays signed out with no pop-up; leaving a game (before a move, part-way, from the result) comes back to the course's page", f"{a} {g} {label} {b} {asked} {c} {d} {p.errs}"[:700])
        record("Sign in" in say and only(e) and e["start"] and only(f) and f["start"], f"{name}: its page closes to the start page, and Today's endgame after it goes back there too", f"{say} {e} {f}"); p.context.close()
        p = go(auth=3600, at="?c=C7000001"); p.click("#pcp-body [data-pid=T7000002]"); p.wait_for_timeout(1000); p.click("#home"); p.wait_for_timeout(1200); a = look(p)
        record(a["pick"] and not a["na"], f"{name}: signed in, a shared course's game goes back to My endgames, as before", str(a)); p.context.close()
    part("shared links", shared)
    def first_visit():
        p = go(howto=False); easy = p.is_visible("#howto-easy"); p.click("#howto-easy"); p.wait_for_timeout(1000); a = look(p); p.click("#home"); p.wait_for_timeout(900); b = look(p)
        record(easy and only(a) and not a["start"] and only(b) and b["start"], f"{name}: Start with an easy win still plays signed out, and goes back to the start page", f"{easy} {a} {b}"); p.context.close()
    part("first visit", first_visit)
    OPEN_TO_ALL["on"] = True


def v101_checks(browser, base_url):
    """v10.1: one copy of the sign-in (js/session.js), used by the game, My progress and the admin page"""
    name = "v10.1"; base = base_url.rsplit("/", 1)[0] + "/"
    def go(at, left, answer):
        """left: seconds the sign-in has; answer: how a renewal goes (ok, bad, offline)"""
        ctx = browser.new_context(viewport={"width": 390, "height": 844}); page = ctx.new_page(); page.n = 0; page.toks = []; page.errs = []
        page.on("pageerror", lambda e: page.errs.append(str(e)))
        def supabase(route):
            u = route.request.url
            if "/auth/v1/token" in u:
                page.n += 1
                if answer == "offline": route.abort()
                elif answer == "bad": route.fulfill(status=400, json={"error_code": "refresh_token_not_found", "msg": "Invalid Refresh Token"})
                else: route.fulfill(json={"access_token": "new.e30.x", "refresh_token": "r2", "expires_in": 3600, "user": {"id": "u1", "email": "t@example.com"}})
                return
            tok = (route.request.headers.get("authorization") or "").replace("Bearer ", "")
            if tok and not tok.startswith("sb_"): page.toks.append(tok)
            if answer == "offline": route.abort(); return
            if tok == "old.e30.x": route.fulfill(status=401, json={"message": "JWT expired"})
            else: route.fulfill(json=[])
        ctx.route("**/stockfish-*", lambda r: r.abort()); ctx.route("**/*.supabase.co/**", supabase)
        ctx.add_init_script("localStorage.setItem('pe-howto', '1'); localStorage.setItem('pe-name-asked', '1'); if (!sessionStorage.getItem('in')) { sessionStorage.setItem('in', '1'); localStorage.setItem('pe-auth', JSON.stringify({access_token: 'old.e30.x', refresh_token: 'r1', expires_at: Math.floor(Date.now() / 1000) + (%d), email: 't@example.com', id: 'u1'})); }" % left)
        page.goto(base + at); page.wait_for_timeout(1800); return page
    kept = lambda p: p.evaluate("(JSON.parse(localStorage.getItem('pe-auth') || 'null') || {}).access_token || null")
    BOTH = """async () => { const s = await import('./js/session.js'), a = await import('./js/account.js'), r = await import('./js/reports.js');
      const got = await Promise.all([s.session(true), a.session(true), s.session(true), a.rest('profiles?select=x'), r.refresh()].map(p => Promise.resolve(p).then(x => x && x.access_token || 'ok', e => e.status || e.message)));
      return got; }"""
    try:
        for left, what in ((-60, "run out"), (3600, "refused by the database")):
            p = go("", left, "ok"); p.click("#st-rep"); p.wait_for_timeout(1500)
            record(p.n == 1 and kept(p) == "new.e30.x" and p.toks[-1] == "new.e30.x" and not p.errs, f"{name}: a sign-in that has {what} is renewed once, for the game and My progress together", f"{p.n} {kept(p)} {p.toks} {p.errs}")
            n = p.n; got = p.evaluate(BOTH); record(p.n == n + 1 and got[:3] == ["new.e30.x"] * 3, f"{name}: requests at the same moment share one renewal ({what})", f"{p.n - n} {got}"); p.context.close()
        p = go("", -60, "offline"); p.click("#st-rep"); p.wait_for_timeout(1500); record(kept(p) == "old.e30.x" and p.is_visible("#reports") and not p.is_visible("#rp-out") and not p.errs, f"{name}: offline keeps you signed in", f"{kept(p)} {p.errs}"); p.context.close()
        p = go("", 3600, "ok"); p.click("#st-rep"); p.wait_for_timeout(1500)
        p.context.route("**/auth/v1/token*", lambda r: r.fulfill(status=400, json={"msg": "Invalid Refresh Token"})); p.evaluate("() => { const s = JSON.parse(localStorage.getItem('pe-auth')); s.expires_at = 1; localStorage.setItem('pe-auth', JSON.stringify(s)); return import('./js/reports.js').then(m => m.refresh()); }"); p.wait_for_timeout(900)
        record(kept(p) is None and p.is_visible("#rp-out") and not p.errs, f"{name}: a sign-in that's no longer valid, in My progress: signed out, with the words to sign in", f"{kept(p)} {p.errs}"); p.context.close()
        for left, answer, want in ((3600, "ok", "new.e30.x"), (-60, "ok", "new.e30.x"), (-60, "bad", "old.e30.x")):
            p = go("admin.html", left, answer); say = p.inner_text("#ad-out") if p.is_visible("#ad-out") else ""
            game = p.evaluate("performance.getEntriesByType('resource').some(e => /js\\/(account|main|app)\\.js/.test(e.name))")
            ok = kept(p) == want and p.n == 1 and not game and not p.errs and (answer != "bad" or "sign-in has run out" in say)
            record(ok, f"{name}: the admin page renews the sign-in, or says it has run out, without the game's code ({left}, {answer})", f"{kept(p)} {p.n} {say!r} game {game} {p.errs}"); p.context.close()
    except Exception as e: record(False, f"{name}: the sign-in checks stopped with an error", " ".join(str(e).split())[:400])
    left = [f"{f.name}: {w}" for f in [*(ROOT / "js").glob("*.js"), ROOT / "index.html", ROOT / "admin.html"] for w in ("PE_TEST", "testmode", "dhist") if w in f.read_text(encoding="utf-8")]
    urls = [f.name for f in (ROOT / "js").glob("*.js") if "supabase.co" in f.read_text(encoding="utf-8")]
    record(not left and urls == ["session.js"], f"{name}: the old test mode has gone, and the database's address is written once", f"{left} {urls}")


def v102_checks(browser, base_url):
    """v10.2: Board colours' own page, Courses' labels and three buttons, playendgames+ courses' links, links that became buttons"""
    import json
    name = "v10.2"; base = base_url.rsplit("/", 1)[0] + "/"
    fen = lambda i: f"8/8/8/{i}k{7 - i}/8/8/4P3/4K3 w - - 0 1"
    def crs(id, nm, kind, by=None, own=False, status="live"):
        return {"id": id, "name": nm, "kind": kind, "level": "beginner", "description": "", "status": status, "positions": 4, "won": 0, "mastered": 0, "own": own, "mine": own, "by": by, "hearted": False, "doing": 0, "sharing": 0, "seen": 1, "featured": kind == "featured"}
    ROWS = lambda c: [{"course": c, "id": f"T70000{i:02d}", "fen": fen(i), "title": f"Position {i}", "tries": 0, "wins": 0, "pos": i, "position": i} for i in range(1, 5)]
    def go(w=390, h=844, scheme="light", at="", signed=True, store=""):
        ctx = browser.new_context(viewport={"width": w, "height": h}, color_scheme=scheme, device_scale_factor=2)
        calls = []
        def supabase(route):
            u = route.request.url; fn = u.split("/rpc/")[1].split("?")[0] if "/rpc/" in u else ""; body = json.loads(route.request.post_data or "{}") if route.request.post_data else {}
            if fn: calls.append((fn, body))
            if fn == "my_courses": route.fulfill(json={"courses": [crs("rook-endgames-beginner", "Rook endgames", "training"), crs("pawn-endgames-beginner", "Pawn endgames", "training")], "current": None})
            elif fn == "my_course_positions": route.fulfill(json=ROWS(body.get("p_course")))
            elif fn == "player_course": route.fulfill(json={"status": "hidden"})
            elif "/auth/v1/token" in u: route.abort()
            else: route.fulfill(json=[])
        ctx.route("**/stockfish-*", lambda r: r.abort()); ctx.route("**/tablebase.lichess.ovh/**", lambda r: r.abort()); ctx.route("**/*.supabase.co/**", supabase)
        ctx.add_init_script("if (!sessionStorage.getItem('v102')) { sessionStorage.setItem('v102', '1'); localStorage.setItem('pe-howto', '1'); localStorage.setItem('pe-name-asked', '1');" + store
            + ("localStorage.setItem('pe-auth', JSON.stringify({access_token: 't.e30.x', refresh_token: 'r1', expires_at: Math.floor(Date.now() / 1000) + 3600, email: 't@example.com', id: 'u1'}));" if signed else "")
            + "} Object.defineProperty(navigator, 'share', {configurable: true, value: async o => { window.shared = (window.shared || []).concat(o.text); }});")
        p = ctx.new_page(); p.calls = calls; p.errs = []; p.on("pageerror", lambda e: p.errs.append(str(e)))
        p.goto(base + at); p.wait_for_function("typeof PE !== 'undefined'", timeout=15000); p.wait_for_timeout(900); return p
    def part(what, fn):
        try: fn()
        except Exception as e: record(False, f"{name}: {what} stopped with an error", " ".join(str(e).split())[:400])
    sq = "e => { const c = getComputedStyle(e); return [c.getPropertyValue('--light').trim().toUpperCase(), c.getPropertyValue('--dark').trim().toUpperCase()]; }"
    def boards():
        for w, h, scheme in ((390, 844, "light"), (360, 640, "dark"), (1366, 900, "light")):
            p = go(w, h, scheme, "#account/settings"); v = f"{name} ({w}px, {scheme})"
            p.click("#board-row"); p.wait_for_timeout(300)
            start = [p.is_visible("#boards"), p.url.endswith("#account/boards"), p.inner_text("#bd-now")]
            std = p.eval_on_selector_all("#bd-std button", "e => e.map(b => b.getAttribute('aria-label'))")
            n = [p.locator("#bd-std button").count(), p.locator("#bd-more button").count()]
            looks = p.eval_on_selector_all("#boards button[data-board]", "e => new Set(e.map(b => getComputedStyle(b).getPropertyValue('--light') + getComputedStyle(b).getPropertyValue('--dark'))).size")
            square = p.evaluate("(() => { const h = [...document.querySelectorAll('#bd-pv .sq')].map(s => s.getBoundingClientRect().height); return Math.max(...h) - Math.min(...h) < 1; })()"); small = p.eval_on_selector_all("#boards button[data-board]", "e => e.filter(b => b.getBoundingClientRect().height < 44 || b.getBoundingClientRect().width < 34).length")
            wide = p.evaluate("document.querySelector('#boards').scrollWidth <= innerWidth")
            p.screenshot(path=str(OUT / f"v10.2-boards-{w}.png"))
            p.click("#bd-more [data-board=blue-4]"); p.wait_for_timeout(150)
            got = [p.inner_text("#bd-now"), p.evaluate("localStorage.getItem('pe-board')"), p.get_attribute("#bd-more [data-board=blue-4]", "aria-pressed"), p.locator("#boards [aria-pressed=true]").count()]
            same = p.eval_on_selector("#bd-pv", sq) == p.eval_on_selector("#board", sq) == p.eval_on_selector("#bd-more [data-board=blue-4]", sq)
            p.click("#bd-more [data-board=stone-6]"); p.wait_for_timeout(150); top = p.evaluate("(() => { const r = document.querySelector('#bd-pv').getBoundingClientRect(); return r.top >= 0 && r.bottom < innerHeight; })()")
            p.focus("#bd-std [data-board=turquoise]"); p.keyboard.press("Enter"); key = p.inner_text("#bd-now")
            p.focus("#bd-x"); p.keyboard.press("Enter"); p.wait_for_timeout(300); back = [p.is_visible("#settings"), p.is_visible("#boards"), p.inner_text("#board-now"), p.evaluate("document.activeElement.id")]
            record(start == [True, True, "Slate blue"] and n == [7, 48] and std == ["Slate blue", "Wood brown", "Newspaper", "Turquoise", "Tournament green", "Purple", "Grey"] and looks == 55 and square and not small and wide, f"{v}: Board colours has its own page: 55 different boards, easy to tap, nothing sideways", f"{start} {n} {looks} small {small} {wide}")
            record(got == ["Blue 4", "blue-4", "true", 1] and same and top and key == "Turquoise", f"{v}: a tap changes and saves every board, the preview stays in view, and the keyboard works", f"{got} {same} {top} {key}")
            record(back == [True, False, "Turquoise", "board-row"] and not p.errs, f"{v}: Back goes to Settings, which names the board", f"{back} {p.errs[:2]}")
            p.context.close()
        p = go(at="#account/boards"); p.click("#bd-x"); p.wait_for_timeout(300); a = p.is_visible("#settings"); p.click("#set-x"); p.wait_for_timeout(300); b = p.is_visible("#account"); p.click("#ac-x"); p.wait_for_timeout(300)
        record(a and b and p.is_visible("#st-play") and "#" not in p.url, f"{name}: Board colours opened at its address: Back is Settings, then Account, then Home", f"{a} {b} {p.url}"); p.context.close()
        p = go(at="#account/boards", store="localStorage.setItem('pe-board', 'teal-a');"); a = [p.inner_text("#bd-now"), p.locator("#boards [aria-pressed=true]").count(), p.eval_on_selector("#board", sq)]
        record(a == ["Soft teal", 0, ["#DCEAEC", "#5E9CA2"]], f"{name}: a board no longer offered is kept until another is picked", str(a)); p.context.close()
        ctx = browser.new_context(viewport={"width": 390, "height": 844}); ctx.route("**/*.supabase.co/**", lambda r: r.abort()); ctx.route("**/js/**", lambda r: r.abort()); ctx.add_init_script("localStorage.setItem('pe-board', 'green-5')")
        p = ctx.new_page(); seen = []
        for u in ("", "admin.html"): p.goto(base + u); seen.append(p.eval_on_selector("html", sq))
        record(seen[0] == seen[1] and seen[0][1] != "#6F8CA8", f"{name}: the chosen board is there before the app loads, on the admin page too", str(seen)); ctx.close()
    part("Board colours", boards)
    def outline():
        p = go(); p.evaluate("import('./js/state.js').then(m => m.loadFen('%s'))" % fen(3)); p.evaluate("document.querySelector('#start').classList.add('gone')"); p.wait_for_timeout(700)
        p.evaluate("document.querySelector('#board .sq').classList.add('last')"); got = p.evaluate("getComputedStyle(document.querySelector('#board .sq.last'), '::before').boxShadow")
        record("inset" in got, f"{name}: highlighted squares have a thin outline", got); p.context.close()
    part("the outline", outline)
    def filters():
        for w, h, scheme in ((390, 844, "light"), (320, 640, "light"), (360, 740, "dark"), (393, 852, "light")):
            p = go(w, h, scheme, "#courses"); p.wait_for_timeout(700); v = f"{name} ({w}px, {scheme})"
            out = p.evaluate("""() => [...document.querySelectorAll('#pcs-f button')].filter(b => { const r = b.getBoundingClientRect(), t = document.createRange(); t.selectNodeContents(b); const q = t.getBoundingClientRect();
                return r.right > innerWidth || q.left < r.left + 4 || q.right > r.right - 4 || r.height < 38; }).length""")
            on = lambda: p.eval_on_selector_all("#pcs-f [aria-pressed=true]", "e => e.map(b => b.textContent)"); cards = lambda: p.eval_on_selector_all("#pcs-list .pc-card", "e => e.map(c => c.dataset.card)")
            first = [on(), len(cards()), p.is_visible("#pcs-newbox"), p.evaluate("document.querySelector('#pcs-f').getBoundingClientRect().bottom <= document.querySelector('#pcs-newbox').getBoundingClientRect().top + 1 && document.querySelector('#pcs-newbox').getBoundingClientRect().bottom < document.querySelector('.pc-card').getBoundingClientRect().top")]
            if w != 393: p.screenshot(path=str(OUT / f"v10.2-courses-{w}.png"))
            p.click("#pcs-f [data-g=own]"); a = [on(), cards(), p.is_visible("#pcs-newbox"), "You haven’t made a course yet." in p.inner_text("#pcs-list")]
            p.click("#pcs-f [data-g=shared]"); b = [on(), cards(), p.is_visible("#pcs-newbox"), "No courses shared with you yet." in p.inner_text("#pcs-list")]
            p.click("#pcs-f [data-g=official]"); c = [on(), len(cards()), p.is_visible("#pcs-newbox")]; p.click("#pcs-f [data-g=official]"); d = [on(), len(cards()), p.is_visible("#pcs-newbox")]
            tag = p.inner_text("[data-card=rook-endgames-beginner] .pc-tag")
            record(not out and first == [[], 2, True, True] and a == [["Mine"], [], True, True] and b == [["Shared"], [], False, True] and c == [["playendgames+"], 2, False] and d == [[], 2, True] and tag == "playendgames+" and not p.errs,
                   f"{v}: Courses: New course first; Mine, Shared and playendgames+ show one group, a second tap all of them; the words fit", f"{out} {first} {a} {b} {c} {d} {tag} {p.errs[:2]}")
            p.context.close()
    part("the Courses buttons", filters)
    def keeps():
        p = go(at="#courses"); p.wait_for_timeout(700); p.click("#pcs-f [data-g=official]"); p.wait_for_timeout(200)
        state = lambda: [p.eval_on_selector_all("#pcs-f [aria-pressed=true]", "e => e.map(b => b.textContent)"), p.is_visible("#pcs"), p.is_visible("#pcs-newbox")]
        p.click("[data-card=rook-endgames-beginner] [data-name]"); p.wait_for_timeout(900); open_ = p.is_visible("#course"); p.click("#crs-x"); p.wait_for_timeout(700); a = state()
        p.click("[data-card=rook-endgames-beginner] [data-play='1']"); p.wait_for_timeout(1200); game = not p.is_visible("#pcs"); p.click("#home"); p.wait_for_timeout(900); b = state()
        record(open_ and game and a == b == [["playendgames+"], True, False] and not p.errs, f"{name}: back from a course and from a game, Courses still shows the same group", f"{open_} {game} {a} {b} {p.errs[:2]}"); p.context.close()
    part("coming back to Courses", keeps)
    def share():
        p = go(at="#courses"); p.wait_for_timeout(700); p.click("[data-card=pawn-endgames-beginner] [data-share]"); p.wait_for_timeout(500); t = p.inner_text("#pcshare")
        p.click("#pcshare .st-play" if p.locator("#pcshare .st-play").count() else "#pcshare .st-btn"); p.wait_for_timeout(400); sent = p.evaluate("window.shared || []")
        record("by playendgames+" in t and "c=pawn-endgames-beginner" in t and sent and sent[0].endswith("?c=pawn-endgames-beginner") and "Players" not in t, f"{name}: a playendgames+ course can be shared, by its own link", f"{t!r} {sent}"); p.context.close()
        OPEN_TO_ALL["on"] = False
        try:
            for signed in (False, True):
                p = go(at="?c=Rook-endgames-beginner", signed=signed); p.wait_for_timeout(700); t = p.inner_text("#pcp"); n = [x[0] for x in p.calls]
                p.screenshot(path=str(OUT / f"v10.2-shared-ours-{'in' if signed else 'out'}.png"))
                ok = "Rook endgames" in t and "by playendgames+" in t and "Position 4" in t and "Report this course" not in t and "player_course" not in n
                p.click("#pcp .pc-prow"); p.wait_for_timeout(900)
                game = [p.is_visible("#pcp"), p.evaluate("PE.G.fen0").split(" ")[0]]
                record(ok and not p.is_visible("#pcp") and game[1].endswith("4P3/4K3") and not p.errs, f"{name}: its link opens the course and its games ({'signed in' if signed else 'signed out'})", f"{t[:200]!r} {n} {game} {p.errs[:2]}"); p.context.close()
            for c in ("no-such-course", "C9999999"):
                p = go(at="?c=" + c, signed=False); p.wait_for_timeout(600); t = p.inner_text("#pcp") if p.is_visible("#pcp") else ""; record("This course isn’t available." in t, f"{name}: a link to {c} says the course isn't available", repr(t)); p.context.close()
        finally: OPEN_TO_ALL["on"] = True
    part("playendgames+ links", share)
    def buttons():
        p = go(at="#my-games", signed=False); p.wait_for_timeout(500); a = [p.inner_text("#rp-out p"), p.inner_text("#rp-out a"), round(p.locator("#rp-out a").bounding_box()["height"])]
        p.click("#rp-out a"); p.wait_for_timeout(1300); box = p.is_visible("#acct-h"); left = [f.name for f in [*(ROOT / "js").glob("*.js"), ROOT / "index.html"] if "Click here" in f.read_text(encoding="utf-8")]
        record(a == ["Sign in or create an account, it’s free and no passwords are required.", "Sign in", 44] and box and not left, f"{name}: My progress signed out has a Sign in button; no Click here left", f"{a} {box} {left}"); p.context.close()
        p = go(); p.click("#st-alt"); p.wait_for_timeout(700)
        look = lambda s: p.eval_on_selector(s, "e => { const c = getComputedStyle(e); return [Math.round(e.getBoundingClientRect().height), c.textDecorationLine, parseFloat(c.borderRadius) > 20]; }")
        got = [look("#pick-mc")]; p.screenshot(path=str(OUT / "v10.2-my-endgames.png"))
        record(got == [[44, "none", True]], f"{name}: All courses is a button", str(got)); p.context.close()
    part("the new buttons", buttons)
    def adminbox():
        p = browser.new_page(viewport={"width": 390, "height": 844}); p.route("**/*.supabase.co/**", lambda r: r.abort()); p.goto(base + "admin.html"); p.wait_for_timeout(500)
        got = p.evaluate("""() => { const o = document.createElement('div'); o.className = 'sh-o'; o.innerHTML = '<div class="sh"><h2>Courses</h2><ul class="cr-list"></ul><button>New course</button></div>'; document.body.append(o); const l = o.querySelector('.cr-list'), s = l.closest('.sh'); l.innerHTML = '<li style="height:64px">x</li>'.repeat(12); s.scrollTop = 1e5; const a = l.lastElementChild.getBoundingClientRect(), b = s.getBoundingClientRect(); return [l.scrollHeight <= l.clientHeight + 1, a.bottom <= b.bottom + 1, b.height <= innerHeight]; }""")
        record(got == [True, True, True], f"{name}: admin: twelve courses in the Courses box, the last can be reached", str(got)); p.close()
    part("the admin Courses box", adminbox)


def v103_checks(browser, base_url):
    """v10.3: My progress: one group and the heart, fresh from the start screen, Endgames as a list or tiles"""
    import datetime, json
    name = "v10.3"; base = base_url.rsplit("/", 1)[0] + "/"
    now = datetime.datetime.now(datetime.timezone.utc)
    # code, title, level, category, is_mine, favourite, games
    ENDS = [("D9000001", "Mon 28 Dec 2026", "beginner", "pawn", True, True, 3), ("D9000002", "Sun 27 Dec 2026", "master", "rook", False, False, 1), ("T9000001", "Pawn on 6th, king beside it", "beginner", "pawn", True, True, 6),
            ("T9000002", "Queen vs pawn", "intermediate", "queen", False, False, 2), ("U9000001", "Mine alone", "intermediate", "pawn", True, True, 4), ("U9000002", "From another player", "", "rook", False, False, 2), ("U9000003", "Mine too", "master", "rook", True, False, 1)]
    ENDS += [("T90001%02d" % i, "Filler %d" % i, "master", "pawn", False, False, 1) for i in range(6)]
    fen = lambda i: f"7k/8/8/8/8/8/P7/{i % 6 + 1}K{6 - i % 6} w - - 0 1"
    rows = [{"day": (now - datetime.timedelta(days=i)).strftime("%Y-%m-%d"), "position_id": e[0], "strength": "2200", "wins": 1, "best_score": 80, "fastest_win_secs": 60,
             "games": [{"try": k + 1, "played_at": (now - datetime.timedelta(minutes=i * 60 * 24 + k)).strftime("%Y-%m-%dT%H:%M:%SZ"), "result": "1-0", "termination": "Checkmate", "pgn": f'[Result "1-0"]\n[FEN "{fen(i)}"]\n\n1. a3 1-0'} for k in range(e[6])],
             "positions": {"title": e[1], "difficulty": e[2] or None, "fen": fen(i), "endgame_category": e[3], "is_mine": e[4]}} for i, e in enumerate(ENDS)]
    def go(w=390, h=844, scheme="light", at="", favs=None, old=False, store="", full=False):
        ctx = browser.new_context(viewport={"width": w, "height": h}, color_scheme=scheme, device_scale_factor=2)
        fv = {e[0] for e in ENDS if e[5]}
        def sb(r):
            u = r.request.url; ok = lambda b: r.fulfill(json=b); body = json.loads(r.request.post_data or "{}") if r.request.post_data else {}
            if "/rest/v1/results" in u:
                if "is_mine" in u and old: return r.fulfill(status=400, json={"message": "no is_mine"})
                return ok([dict(r0, positions={k: v for k, v in r0["positions"].items() if k != "is_mine" or not old}) for r0 in rows] if "games" in u else [])
            if "set_favourite" in u:
                if full: return r.fulfill(status=400, json={"message": "x"})
                (fv.add if body.get("p_on") else fv.discard)(body["p_id"]); return ok(None)
            if "/rest/v1/favourites" in u: return ok([{"position_id": e[0], "created_at": "2026-12-01T10:00:00Z", "removed_at": None, "positions": {"id": e[0], "fen": fen(i), "title": e[1], "is_mine": e[4], "difficulty": e[2] or None, "created_at": "2026-12-01T10:00:00Z", "endgame_category": e[3]}} for i, e in enumerate(ENDS) if e[0] in fv])
            if "past_dailies" in u: return ok([{"id": "D9000002", "day": "2026-12-27", "title": "Sun 27 Dec 2026", "fen": fen(1), "level": "master", "category": "rook", "tries": 1, "last_result": "win"}])
            if "/rest/v1/profiles" in u: return ok([{"account_type": "pro", "first_name": "Rob"}])
            if "my_courses" in u: return ok({"current": None, "courses": []})
            return ok([])
        ctx.route("**/stockfish-*", lambda r: r.abort()); ctx.route("**/tablebase.lichess.ovh/**", lambda r: r.abort()); ctx.route("**/*.supabase.co/**", sb)
        ctx.add_init_script("if (!sessionStorage.getItem('v103')) { sessionStorage.setItem('v103', '1'); localStorage.setItem('pe-howto', '1'); localStorage.setItem('pe-name-asked', '1'); localStorage.setItem('pe-auth', JSON.stringify({access_token: 't.e30.x', refresh_token: 'r1', expires_at: 4102444800, email: 't@example.com', id: 'u1'}));"
            + store + "} Object.defineProperty(navigator, 'share', {configurable: true, value: async o => { window.shared = (window.shared || []).concat(o.text); }});")
        p = ctx.new_page(); p.errs = []; p.on("pageerror", lambda e: p.errs.append(str(e)))
        p.goto(base + at); p.wait_for_function("typeof PE !== 'undefined'", timeout=15000); p.wait_for_timeout(900)
        if not at: p.click("#st-rep"); p.wait_for_timeout(1500)
        return p
    def part(what, fn):
        try: fn()
        except Exception as e: record(False, f"{name}: {what} stopped with an error", " ".join(str(e).split())[:400])
    on = lambda p: p.eval_on_selector_all("#rp-g [aria-pressed=true]", "e => e.map(b => b.dataset.g || 'heart')")
    titles = lambda p: p.eval_on_selector_all("#er-tab .crs-tt, #er-tab .rt-n", "e => e.map(x => x.textContent)")
    sub = lambda p: p.inner_text("#rp-sub"); tap = lambda p, g: (p.click(f"#rp-grp [data-g={g}]" if g != "heart" else "#rp-hb"), p.wait_for_timeout(120))
    def groups():
        for w, scheme in ((390, "light"), (320, "light"), (360, "dark"), (393, "light"), (1366, "light")):
            p = go(w, scheme=scheme); v = f"{name} ({w}px, {scheme})"
            first = [p.input_value("#rp-rep"), on(p), sub(p)]; n = {}
            for g in ("daily", "training", "shared", "mine"): tap(p, g); n[g] = sub(p)
            mine = titles(p); tap(p, "heart"); both = [on(p), titles(p)]; tap(p, "mine"); hearts = titles(p); tap(p, "daily"); fd = titles(p); tap(p, "daily"); tap(p, "heart"); back = [on(p), sub(p)]
            fit = p.evaluate("""() => { const R = e => e.getBoundingClientRect(); return [document.querySelector('#reports').scrollWidth <= document.querySelector('#reports').clientWidth, R(document.querySelector('#rp-hb')).right <= R(document.querySelector('#er-tab')).right + 1,
                [...document.querySelectorAll('#rp-grp button')].every(b => { const t = document.createRange(); t.selectNodeContents(b); const q = R(t); return q.left >= R(b).left && q.right <= R(b).right && R(b).right <= R(document.querySelector('#rp-grp')).right; })]; }""")
            record(first == ["ended", [], "25 games · 13 endgames"] and n == {"daily": "4 games · 2 endgames", "training": "14 games · 8 endgames", "shared": "2 games · 1 endgame", "mine": "5 games · 2 endgames"} and mine == ["Mine alone", "Mine too"],
                   f"{v}: every endgame is in one of Daily, Training, Shared and Mine", f"{first} {n} {mine}")
            record(both == [["mine", "heart"], ["Mine alone"]] and hearts == ["Mon 28 Dec 2026", "Pawn on 6th, king beside it", "Mine alone"] and fd == ["Mon 28 Dec 2026"] and back == [[], "25 games · 13 endgames"], f"{v}: the heart works with any of them or alone; a second tap clears", f"{both} {hearts} {fd} {back}")
            record(fit == [True, True, True] and not p.errs, f"{v}: the bar and heart fit", f"{fit} {p.errs[:2]}")
            tap(p, "daily"); p.click("#rp-fb"); p.select_option("#rpf-cat", "queen"); p.keyboard.press("Escape"); none = p.inner_text("#rp-none-t"); p.click("#rp-none-x"); p.wait_for_timeout(100); clear = [on(p), sub(p)]
            record(none == "No endgames match these filters." and clear == [[], "25 games · 13 endgames"], f"{v}: with the other filters", f"{none} {clear}")
            p.context.close()
        p = go(old=True); tap(p, "mine"); record(sub(p) == "7 games · 3 endgames" and not p.errs, f"{name}: a database without is_mine still shows the reports", f"{sub(p)} {p.errs[:2]}"); p.context.close()
    part("the groups", groups)
    def fresh():
        p = go(store="localStorage.setItem('pe-report', 'level'); localStorage.setItem('pe-ended-f', JSON.stringify({level: 'master', cat: ''}));")
        a = [p.input_value("#rp-rep"), sub(p), p.evaluate("[localStorage.getItem('pe-report'), localStorage.getItem('pe-ended-f')]")]
        tap(p, "training"); tap(p, "heart"); p.click("#rp-fb"); p.select_option("#rpf-level", "beginner"); p.keyboard.press("Escape"); p.click("#er-tab [data-er]"); p.wait_for_timeout(150)
        state = lambda: [p.input_value("#rp-rep"), on(p), p.inner_text("#rp-fl-t"), titles(p), p.locator("#er-tab .crs-drawer").count()]; was = state()
        p.click("#er-tab .crs-games .row"); p.wait_for_timeout(1200); rev = p.is_visible("#game-v"); p.click("#g-back"); p.wait_for_timeout(1200); b = state()
        p.click("#er-tab .crs-go"); p.wait_for_timeout(1500); game = not p.is_visible("#reports"); p.click("#home"); p.wait_for_timeout(2500); c = state()
        p.reload(); p.wait_for_function("typeof PE !== 'undefined'"); p.wait_for_timeout(1800); d = state()
        record(a == ["ended", "25 games · 13 endgames", [None, None]] and was[4] == 1 and rev and game and b == was and c == was and d == was[:4] + [0], f"{name}: the report and filters stay through a review, a game and a reload", f"{a} {was} {rev} {game} {b} {c} {d}")
        p.select_option("#rp-rep", "daily"); p.wait_for_timeout(700); p.click("#dh-days [data-d='0']"); p.wait_for_timeout(100); p.select_option("#rp-rep", "ended"); p.select_option("#rp-rep", "daily"); p.wait_for_timeout(500); kept = p.locator("#dh-days [aria-pressed=true]").count()
        p.click("#rp-home"); p.wait_for_timeout(1200); p.click("#st-rep"); p.wait_for_timeout(1500); e = [p.input_value("#rp-rep"), on(p), p.is_visible("#rp-fl"), sub(p)]
        p.select_option("#rp-rep", "daily"); p.wait_for_timeout(700); e.append(p.locator("#dh-days [aria-pressed=true]").count())
        record(kept == 1 and e == ["ended", [], False, "25 games · 13 endgames", 0] and not p.errs, f"{name}: opened from the start screen, My progress is on Endgames with no filters", f"{kept} {e} {p.errs[:2]}"); p.context.close()
    part("starting fresh", fresh)
    def tiles():
        for w, scheme in ((390, "light"), (320, "light"), (360, "dark"), (1366, "light")):
            p = go(w, scheme=scheme); v = f"{name} ({w}px, {scheme})"; lab = p.get_attribute("#rp-vw", "aria-label"); p.click("#rp-vw"); p.wait_for_timeout(200)
            cols = p.evaluate("getComputedStyle(document.querySelector('#er-tab')).gridTemplateColumns.split(' ').length"); n = p.locator("#er-tab .rt").count(); p.screenshot(path=str(OUT / f"v10.3-tiles-{w}.png"))
            geo = """k => { const R = e => e.getBoundingClientRect(), t = [...document.querySelectorAll('#er-tab .rt')], d = R(document.querySelector('.rt-d')), g = R(document.querySelector('#er-tab')); const o = R(document.querySelector('.rt.open'));
                return [Math.abs(d.width - g.width) < 2, d.top >= o.bottom, t.filter(x => Math.abs(R(x).top - o.top) < 2).length, document.querySelector('#reports').scrollWidth <= document.querySelector('#reports').clientWidth]; }"""
            opened = []
            for k in (0, 1): p.locator("#er-tab .rt-o").nth(k).click(); p.wait_for_timeout(150); opened.append(p.evaluate(geo, k) + [p.locator(".rt-d").count()])
            seen = p.evaluate("""() => { const R = e => e.getBoundingClientRect(), i = document.querySelector('.rt-d .crs-info'), n = document.querySelector('.rt-n'); return [getComputedStyle(n).color === getComputedStyle(document.querySelector('#reports')).color,
                [...i.querySelectorAll('.ci-l b')].every(b => R(b).right <= R(i).right + 1)]; }""")
            p.screenshot(path=str(OUT / f"v10.3-tiles-open-{w}.png")); p.locator("#er-tab .rt-o").nth(1).click(); p.click("#er-more"); p.wait_for_timeout(150); more = p.locator("#er-tab .rt").count()
            C = 3 if w > 557 else 2
            record(lab == "Show as tiles" and p.get_attribute("#rp-vw", "aria-label") == "Show as a list" and cols == C and n == 10 and more == 13 and opened == [[True, True, C, True, 1]] * 2 and seen == [True, True] and not p.errs, f"{v}: Endgames as tiles; ⌄ opens the games across the page under its row", f"{lab} {cols} {n} {more} {opened} {seen} {p.errs[:2]}")
            p.context.close()
        p = go(); p.click("#rp-vw"); p.wait_for_timeout(100); p.locator("#er-tab [data-shr]").first.click(); p.wait_for_timeout(200); sh = p.evaluate("window.shared || []")
        tap(p, "heart"); p.locator("#er-tab .rt .ci-fav").first.click(); p.wait_for_timeout(400); a = [titles(p), p.inner_text("#rp-undo-t"), p.is_visible("#rp-undo-b")]; p.screenshot(path=str(OUT / "v10.3-undo.png")); p.click("#rp-undo-b"); p.wait_for_timeout(500); b = sorted(titles(p))
        tap(p, "heart"); p.locator("#er-tab .rt .ci-fav").nth(1).click(); p.wait_for_timeout(400); c = [len(titles(p)), "on" in p.locator("#er-tab .rt .ci-fav").nth(1).get_attribute("class")]
        p.locator("#er-tab .rt-b").nth(2).click(); p.wait_for_timeout(1500); game = [p.is_visible("#reports"), p.evaluate("PE.G.idOf(PE.G.fen0)")]; p.click("#home"); p.wait_for_timeout(2500); back = p.locator("#er-tab .rt").count()
        p.click("#rp-home"); p.wait_for_timeout(1000); p.click("#st-rep"); p.wait_for_timeout(1500); again = p.locator("#er-tab .rt").count()
        record(len(sh) == 1 and "Mon 28 Dec 2026" in sh[0] and sh[0].endswith("?p=D9000001") and a == [["Pawn on 6th, king beside it", "Mine alone"], "Removed from favourites", True] and b == ["Mine alone", "Mon 28 Dec 2026", "Pawn on 6th, king beside it"] and c == [10, True], f"{name}: tiles: Share, and the heart with Undo while only favourites show", f"{sh} {a} {b} {c}")
        record(game == [False, "T9000001"] and back == 10 and again == 10 and not p.errs, f"{name}: a tap on a tile's board plays it; tiles are remembered", f"{game} {back} {again} {p.errs[:2]}"); p.context.close()
        p = go(full=True); tap(p, "heart"); p.click("#rp-vw"); p.wait_for_timeout(100); p.locator("#er-tab .rt .ci-fav").first.click(); p.wait_for_timeout(600); t = [len(titles(p)), p.inner_text("#rp-undo-t")]
        record(t == [3, "Couldn’t remove it. Check you’re online and try again."], f"{name}: a heart that couldn't be taken off comes back", str(t)); p.context.close()
    part("the tiles", tiles)


def v104_checks(browser, base_url):
    """v10.4: the heart once you've played, the filter button in the row, best result icons, blue outlines, the star"""
    import json
    name = "v10.4"; base = base_url.rsplit("/", 1)[0] + "/"
    MATE = "7k/8/5K2/8/8/8/8/6R1 w - - 0 1"; fen = lambda i: f"7k/8/8/8/8/8/P7/{i % 6 + 1}K{6 - i % 6} w - - 0 1"
    # code, title, results in order, wins in a row, tries (all time)
    ENDS = [("D9000001", "Won then drawn", ["1-0", "1/2-1/2"], 0, 2), ("D9000002", "Only drawn", ["0-1", "1/2-1/2", "0-1"], 0, 3), ("T9000001", "Only lost", ["0-1"], 0, 1), ("T9000002", "Three wins", ["1-0"] * 3, 3, 3), ("U9000001", "Mastered then lost", ["1-0"] * 4 + ["0-1"], 3, 5)]
    KIND = {"1-0": "win", "0-1": "loss", "1/2-1/2": "draw"}
    rows = [{"day": "2026-12-28", "position_id": e[0], "strength": "2200", "wins": e[2].count("1-0"), "best_score": 80, "fastest_win_secs": 60, "best_result": sorted((KIND[r] for r in e[2]), key=["loss", "draw", "win"].index)[-1],
             "games": [{"try": k + 1, "played_at": f"2026-12-28T10:{i:02d}:{k:02d}Z", "result": r, "termination": "Checkmate", "pgn": f'[Result "{r}"]\n[FEN "{fen(i)}"]\n\n1. a3 {r}'} for k, r in enumerate(e[2])],
             "positions": {"title": e[1], "difficulty": "master", "fen": fen(i), "endgame_category": "pawn", "is_mine": e[0][0] == "U"}} for i, e in enumerate(ENDS)]
    def go(w=390, h=844, scheme="light", at="", favs=(), arch=(), store="", noprog=False):
        ctx = browser.new_context(viewport={"width": w, "height": h}, color_scheme=scheme, device_scale_factor=2)
        fv = set(favs); calls = []
        POS = {"U9000001": (fen(4), "Mastered then lost"), "U9000009": (MATE, "Mine, not played"), "D9000001": (fen(0), "Won then drawn")}
        def sb(r):
            u = r.request.url; ok = lambda b: r.fulfill(json=b); body = json.loads(r.request.post_data or "{}") if r.request.post_data else {}; fn = u.split("/rpc/")[1].split("?")[0] if "/rpc/" in u else ""
            if fn: calls.append((fn, body))
            if "/rest/v1/results" in u: return ok(rows if "games" in u or "best_result" in u else [])
            if fn == "my_progress": return r.fulfill(status=500, json={}) if noprog else ok([{"position_id": e[0], "tries": e[4], "wins": e[2].count("1-0"), "wins_in_row": e[3]} for e in ENDS])
            if fn == "set_favourite": (fv.add if body.get("p_on") else fv.discard)(body["p_id"]); return ok(None)
            if fn == "save_position": return ok([{"id": "D9000001", "fen": body["p_fen"], "title": "A daily one", "mine": False}])
            if fn == "position_tip": return ok("Its own tip")
            if "/rest/v1/favourites" in u:
                return ok([{"position_id": i, "created_at": "2026-12-01T10:00:00Z", "removed_at": None if i in fv else "2026-12-01T10:00:00Z", "positions": {"id": i, "fen": POS[i][0], "title": POS[i][1], "is_mine": i[0] == "U", "difficulty": None, "created_at": "2026-12-01T10:00:00Z", "endgame_category": "pawn"}} for i in sorted(fv | set(arch))])
            if fn == "past_dailies": return ok([{"id": e[0], "day": f"2026-12-2{7 - i}", "title": e[1], "fen": fen(i), "level": "master", "category": "pawn", "tries": len(e[2]), "last_result": KIND[e[2][-1]]} for i, e in enumerate(ENDS[:2])] + [{"id": "D9000003", "day": "2026-12-20", "title": "Not played", "fen": fen(5), "level": "master", "category": "pawn", "tries": 0, "last_result": None}])
            if "/rest/v1/profiles" in u: return ok([{"account_type": "pro", "first_name": "Rob"}])
            if fn == "my_courses": return ok({"current": "c1", "courses": [{"id": "c1", "name": "Course", "status": "live", "kind": "official", "mine": False, "level": "beginner", "positions": 3, "stages": [1, 0, 0, 1, 1], "hearted": True}]})
            if fn == "my_course_positions": return ok([{"id": "U9000001", "fen": fen(4), "title": "Mastered", "difficulty": "beginner", "tries": 5, "wins": 4, "wins_in_row": 3}, {"id": "T9000001", "fen": fen(2), "title": "Played", "difficulty": "beginner", "tries": 1, "wins": 0, "wins_in_row": 0}, {"id": "T9000008", "fen": MATE, "title": "New one", "difficulty": "beginner", "tries": 0, "wins": 0, "wins_in_row": 0}])
            return ok([])
        ctx.route("**/stockfish-*", lambda r: r.abort()); ctx.route("**/tablebase.lichess.ovh/**", lambda r: r.abort()); ctx.route("**/*.supabase.co/**", sb)
        ctx.add_init_script("if (!sessionStorage.getItem('v104')) { sessionStorage.setItem('v104', '1'); localStorage.setItem('pe-howto', '1'); localStorage.setItem('pe-name-asked', '1'); localStorage.setItem('pe-auth', JSON.stringify({access_token: 't.e30.x', refresh_token: 'r1', expires_at: 4102444800, email: 't@example.com', id: 'u1'}));" + store + "}")
        p = ctx.new_page(); p.errs = []; p.calls = calls; p.on("pageerror", lambda e: p.errs.append(str(e)))
        p.goto(base + at); p.wait_for_function("typeof PE !== 'undefined'", timeout=15000); p.wait_for_timeout(1000); return p
    def part(what, fn):
        try: fn()
        except Exception as e: record(False, f"{name}: {what} stopped with an error", " ".join(str(e).split())[:400])
    says = lambda p, box: p.eval_on_selector_all(box, "e => e.map(x => x.getAttribute('aria-label'))")
    def icons():
        want = {"Won then drawn": "Best result: won", "Only drawn": "Best result: drawn", "Only lost": "Best result: lost", "Three wins": "Best result: won", "Mastered then lost": "Mastered"}
        for scheme in ("light", "dark"):
            p = go(scheme=scheme); p.click("#st-rep"); p.wait_for_timeout(1500)
            read = "([r, t]) => Object.fromEntries([...document.querySelectorAll(r)].map(x => [x.querySelector(t).textContent, x.querySelector('.ic,.prog').getAttribute('aria-label')]))"
            a = p.evaluate(read, ["#er-tab .crs-r", ".crs-tt"]); star = p.evaluate("(() => { const s = document.querySelector('#er-tab .prog.st4'), r = s.getBoundingClientRect(); return [Math.round(r.width), getComputedStyle(s.querySelector('.full')).fill]; })()"); p.screenshot(path=str(OUT / f"v10.4-endgames-{scheme}.png"))
            p.click("#rp-vw"); p.wait_for_timeout(150); b = p.evaluate(read, ["#er-tab .rt", ".rt-n"]); p.screenshot(path=str(OUT / f"v10.4-tiles-{scheme}.png"))
            p.select_option("#rp-rep", "daily"); p.wait_for_selector("#dh-tab .crs-r"); p.wait_for_timeout(300); d = p.evaluate(read, ["#dh-tab .crs-r", ".crs-tt"]); p.screenshot(path=str(OUT / f"v10.4-daily-{scheme}.png"))
            record(a == b == want and star == [28, "rgb(27, 90, 53)"] and d == {"Won then drawn": "Best result: won", "Only drawn": "Best result: drawn", "Not played": "Not played"} and not p.errs, f"{name} ({scheme}): an endgame's icon is the best result, a star once mastered, on every report", f"{a} {b} {d} {star} {p.errs[:2]}"); p.context.close()
        p = go(noprog=True); p.click("#st-rep"); p.wait_for_timeout(1500); a = says(p, "#er-tab .ic, #er-tab .prog"); record("Mastered" not in a and a.count("Best result: won") == 3 and not p.errs, f"{name}: without the progress the icons stop at the trophy", f"{a} {p.errs[:2]}"); p.context.close()
    part("the icons", icons)
    def row():
        look = """() => { const R = e => e.getBoundingClientRect(), v = e => e && e.offsetParent, rep = document.querySelector('#rp-rep').value, bar = [...document.querySelectorAll('.rp-seg,.dh-days')].find(v), f = [...document.querySelectorAll('.rp-f .gear')].find(v), hb = v(document.querySelector('#rp-hb')) ? document.querySelector('#rp-hb') : null, home = document.querySelector('#rp-home'), line = getComputedStyle(home).borderTopColor;
            const words = [...document.querySelectorAll('.rp-seg button,.dh-days button')].filter(v).every(b => { const t = document.createRange(); t.selectNodeContents(b); const q = R(t), s = R(b.parentNode); return q.left >= s.left + 1 && q.right <= s.right - 1; });
            return {words, one: Math.abs(R(bar).top - R(f).top) < 2, two: !hb || Math.abs(R(hb).top - R(f).top) < 1 && R(hb).right < R(f).left, edge: Math.abs(R(f).right - R(home).right) < 1.5, top: R(f).top > R(home).bottom, side: document.querySelector('#reports').scrollWidth <= document.querySelector('#reports').clientWidth, blue: [...document.querySelectorAll('.rp-seg,.dh-days')].filter(v).every(b => getComputedStyle(b).borderTopColor === line), high: Math.round(R(bar).height) === 46 && Math.round(R(f).height) === 46}; }"""
        big = "k => { const l = [...document.querySelectorAll('#reports *')].map(e => [e, parseFloat(getComputedStyle(e).fontSize)]); l.forEach(([e, f]) => { e.style.fontSize = f * k + 'px'; }); }"
        for w, scheme in ((320, "light"), (360, "dark"), (390, "light"), (393, "light"), (1366, "light")):
            p = go(w, scheme=scheme); p.click("#st-rep"); p.wait_for_timeout(1500); got = {}
            for rep in ("ended", "daily"):
                p.select_option("#rp-rep", rep); p.wait_for_timeout(500 if rep == "daily" else 120); got[rep] = p.evaluate(look)
                if w in (320, 390): p.screenshot(path=str(OUT / f"v10.4-row-{rep}-{w}.png"))
            bad = {k: [x for x, y in v.items() if not y] for k, v in got.items() if not all(v.values())}
            pops = []
            for rep, b, box in (("daily", "#dh-fb", "#dh-filt"), ("ended", "#rp-fb", "#rp-filt")):
                p.select_option("#rp-rep", rep); p.wait_for_timeout(200); p.click(b); p.wait_for_timeout(80)
                pops.append(p.evaluate("([b, x]) => { const R = q => document.querySelector(q).getBoundingClientRect(), a = R(b), c = R(x), s = document.querySelector(x + ' select').getBoundingClientRect(), t = document.elementFromPoint(s.left + 20, s.top + 10); return c.top > a.bottom && Math.abs(c.right - a.right) < 2 && c.left >= 0 && c.bottom <= innerHeight && !!t && !!t.closest(x); }", [b, box]))
                if rep == "ended": p.screenshot(path=str(OUT / f"v10.4-filter-{w}.png"))
                p.keyboard.press("Escape"); p.wait_for_timeout(80); pops.append(not p.is_visible(box) and p.is_visible("#reports"))
            record(not bad and all(pops) and not p.errs, f"{name} ({w}px, {scheme}): the filter button is in the first row on both lists, outlined like the bar; its pop-up opens under it", f"{bad} {pops} {p.errs[:2]}")
            if w < 1000:
                for k in (1.25, 1.2):   # 125%, then 150%
                    p.evaluate(big, k); res = []
                    for rep in ("ended", "daily"): p.select_option("#rp-rep", rep); p.wait_for_timeout(200); x = p.evaluate(look); res.append(x["words"] and x["two"] and x["edge"] and x["side"])
                    record(all(res), f"{name} ({w}px): with text at {'125' if k == 1.25 else '150'}% the bars' words stay inside", str(res))
            p.context.close()
    part("the filter row", row)
    def hearts():
        p = go(at="?p=U9000009&fen=" + MATE.split(" ")[0] + "_w", arch=["U9000009"]); p.evaluate("import('./js/state.js').then(m => m.loadFen('%s'))" % MATE); p.evaluate("document.querySelector('#start').classList.add('gone')"); p.wait_for_timeout(500)
        see = lambda: p.evaluate("(() => { const b = document.querySelector('#fav'); return [!b.hidden, b.classList.contains('off'), b.classList.contains('on'), b.getAttribute('aria-disabled')]; })()")
        a = see(); p.click("#fav", force=True); p.wait_for_timeout(300); why = p.inner_text("#favmsg"); none = [c[0] for c in p.calls if "favourite" in c[0]]; p.screenshot(path=str(OUT / "v10.4-heart-off.png"))
        p.click('[data-sq="g1"]'); p.click('[data-sq="h1"]'); p.wait_for_timeout(300)
        p.evaluate("document.querySelector('#home').click()"); p.wait_for_timeout(500)
        if p.is_visible("#rsc"): p.evaluate("[...document.querySelectorAll('#rsc button')].find(b => /Leave|draw|Resign/i.test(b.textContent)).click()"); p.wait_for_timeout(900)
        left = see()
        p.evaluate("document.querySelector('#start').classList.add('gone')"); p.wait_for_timeout(900); p.evaluate("document.querySelector('#fav').click()"); p.wait_for_timeout(300); note = p.is_visible("#ed-note"); p.screenshot(path=str(OUT / "v10.4-daily-note.png"))
        before = [c for c in p.calls if c[0] == "set_favourite"]; p.keyboard.press("Escape"); p.wait_for_timeout(700); b = see(); sent = [c[1] for c in p.calls if c[0] == "set_favourite"]
        record(a == [True, True, False, "true"] and why == "Finish a game here first, then you can add it." and not none and left == [True, False, False, "false"], f"{name}: in a first game the heart is greyed out and says why; once left after a move it works", f"{a} {why!r} {none} {left}")
        record(note and not before and b[2] and sent == [{"p_id": "U9000009", "p_on": True}] and p.evaluate("localStorage.getItem('pe-ed-daily-note')") == "1" and not p.errs, f"{name}: the first position of your own you favourite: the note about daily endgames first", f"{note} {before} {b} {sent} {p.errs[:2]}"); p.context.close()
        p = go(); p.click("#st-alt"); p.wait_for_timeout(700); p.click("#pick-grid .crs-l"); p.wait_for_selector("#course [data-row]"); got = {}
        for i in ("U9000001", "T9000001", "T9000008"): p.click(f'#course [data-row="{i}"]'); p.wait_for_timeout(300); got[i] = p.locator("#course .crs-r.open .ci-fav").count()
        ring = says(p, "#crs-tab .prog"); p.screenshot(path=str(OUT / "v10.4-course.png")); p.click("#crs-x"); p.wait_for_timeout(300); p.evaluate("document.querySelector('#pick-x').click()"); p.wait_for_timeout(900)
        p.click("#st-rep"); p.wait_for_timeout(1500); p.select_option("#rp-rep", "daily"); p.wait_for_selector("#dh-tab .crs-r"); d = {}
        for i in ("D9000001", "D9000003"): p.click(f'#dh-tab [data-row="{i}"]'); p.wait_for_timeout(500); d[i] = p.locator("#dh-tab .ci-fav").count()
        record(got == {"U9000001": 1, "T9000001": 1, "T9000008": 0} and d == {"D9000001": 1, "D9000003": 0} and ring[0] == "Mastered" and not p.errs, f"{name}: on a course and Daily endgames only a position you've played has a heart", f"{got} {d} {ring} {p.errs[:2]}"); p.context.close()
        p = go(arch=["U9000001", "U9000009"], favs=[]); mine_list(p); a = [sorted(mine_ids(p))]
        for i in ("U9000001", "U9000009"): p.click(f'#er-tab [data-er="{i}"]'); p.wait_for_timeout(200); a.append(p.locator("#er-tab .ci-fav").count())
        record(a == [["U9000001", "U9000009"], 1, 0] and not p.errs, f"{name}: a position you've set up has a heart only once you've played it (v10.5.1: Endgames, Mine)", f"{a} {p.errs[:2]}"); p.context.close()
    part("the hearts", hearts)
    def setup():
        for w in (360, 390):
            p = go(w); p.click("#st-alt"); p.wait_for_timeout(700); p.click("#pick-edit"); p.wait_for_timeout(400); p.fill("#ed-fen", MATE); p.click("#ed-load"); p.fill("#ed-title", "Mine"); p.click("#ed-save"); p.wait_for_timeout(500); ask = p.is_visible("#ed-exist"); p.click("#ed-ex-load"); p.wait_for_timeout(600)
            got = [p.input_value("#ed-title"), p.input_value("#ed-tip"), p.inner_text("#ed-code"), p.inner_text("#ed-favmsg"), p.locator("#ed-fav").count()]; fv = [c for c in p.calls if "favourite" in c[0]]; p.locator("#ed-play").scroll_into_view_if_needed(); p.screenshot(path=str(OUT / f"v10.4-setup-{w}.png"))
            p.click("#ed-play"); p.wait_for_timeout(1000); id = p.evaluate("import('./js/shared.js').then(m => m.sharedId(PE.G.fen0))")
            record(ask and got == ["A daily one", "Its own tip", "Position D9000001", "Loaded", 0] and not fv and id == "D9000001" and not p.errs, f"{name} ({w}px): Set up a position has no heart; Load existing position doesn't make it a favourite, and its games are saved there", f"{ask} {got} {fv} {id} {p.errs[:2]}"); p.context.close()
    part("Set up a position", setup)


def v105_checks(browser, base_url):
    """v10.5: Courses and All courses, favourites in My progress, shields, avatar colours, numbers on tip boards, +Method"""
    import json
    name = "v10.5"; base = base_url.rsplit("/", 1)[0] + "/"
    fen = lambda i: f"7k/8/8/8/8/8/P7/{i % 6 + 1}K{6 - i % 6} w - - 0 1" if i < 6 else f"6k1/8/8/8/8/8/P7/{i % 6 + 1}K{6 - i % 6} w - - 0 1"
    P = {"D9000001": (0, "A daily", False), "T9000001": (1, "A training one", False), "U9000001": (2, "Mine, played", True), "U9000002": (3, "Someone else’s", False), "D9000009": (4, "Daily, not played", False), "U9000009": (5, "Mine, not played", True), "U9000008": (6, "Mine, saved", True)}
    PLAYED = ["D9000001", "T9000001", "U9000001", "U9000002"]
    pos = lambda i, titles: {"id": i, "title": titles.get(i, P[i][1]), "difficulty": "beginner", "fen": fen(P[i][0]), "endgame_category": "pawn", "is_mine": P[i][2], "created_at": "2026-12-01T10:00:00Z"}
    def crs(id, nm, kind="official", mine=False, **k):
        return dict({"id": id, "name": nm, "kind": kind, "level": "beginner", "description": "", "status": "live", "positions": 4, "stages": [0, 0, 0, 1, 3], "mine": mine, "by": None, "hearted": False, "games": 0, "featured": False}, **k)
    LIST = [crs("rook10", "Rook 10", games=90), crs("pawn-b", "Pawn endgames: Beginner", games=50), crs("rook2", "rook 2", games=1), crs("pawn", "Pawn endgames ♟️", games=2, hearted=True), crs("C8000001", "Été", "player", by="Sam", status="shared"), crs("C8000002", "Zoo", "player", by="Al", status="shared"), crs("C8000003", "eagle", "player", by="Al", status="shared")]
    MINE = [{"id": f"C100000{i}", "name": n, "status": "draft", "positions": 1, "level": "beginner", "ids": ["U9000001"], "fens": [fen(2)], "doing": 0} for i, n in enumerate(["Zebra", "apple", "Mango 12", "mango 3"])]
    def go(w=390, h=844, scheme="light", at="", favs=("U9000001", "D9000009", "U9000009"), arch=("U9000008",), wins=16, store="", signed=True, prof=None, hold=False):
        ctx = browser.new_context(viewport={"width": w, "height": h}, color_scheme=scheme, device_scale_factor=2)
        fv = set(favs); calls = []; titles = {}
        me = dict({"account_type": "pro", "first_name": "Rob", "player_name": "Knight_Rider", "avatar": "rook-blue", "streak": 5, "streak_last_day": "2099-01-01", "daily_wins": wins, "daily_wins_last_day": "2026-12-01"}, **(prof or {}))
        def sb(r):
            q = r.request; u = q.url; ok = lambda b: r.fulfill(json=b); body = json.loads(q.post_data or "{}") if q.post_data else {}; fn = u.split("/rpc/")[1].split("?")[0] if "/rpc/" in u else ""
            if fn or q.method == "PATCH": calls.append((fn or "PATCH " + u.split("/rest/v1/")[1].split("?")[0], body))
            if hold and "/rest/v1/profiles" in u: return r.abort()
            if "/rest/v1/results" in u: return ok([{"day": "2026-12-28", "position_id": i, "strength": "2200", "wins": 1, "best_score": 80, "fastest_win_secs": 60, "games": [{"try": 1, "played_at": f"2026-12-28T10:0{k}:00Z", "result": "1-0", "termination": "Checkmate", "pgn": f'[Result "1-0"]\n[FEN "{fen(P[i][0])}"]\n[PlusRating "80"]\n\n1. a3 1-0'}], "positions": pos(i, titles)} for k, i in enumerate(PLAYED)] if "games" in u else [])
            if fn == "my_progress": return ok([{"position_id": i, "tries": 1, "wins": 1, "wins_in_row": 1} for i in PLAYED])
            if fn == "set_favourite": (fv.add if body.get("p_on") else fv.discard)(body["p_id"]); return ok(None)
            if "/rest/v1/positions" in u and q.method == "PATCH": i = u.split("id=eq.")[1].split("&")[0]; titles[i] = body["title"]; return ok([{"id": i, "title": body["title"]}])
            if fn == "position_tip": return ok("")
            if "/rest/v1/favourites" in u: return ok([{"position_id": i, "created_at": f"2026-12-0{P[i][0] + 1}T10:00:00Z", "removed_at": None if i in fv else f"2026-12-0{P[i][0] + 1}T10:00:00Z", "positions": pos(i, titles)} for i in sorted(fv | set(arch))])
            if "/rest/v1/profiles" in u:
                if q.method == "PATCH": me.update(body)
                return ok([me])
            if fn == "my_courses": return ok({"current": None, "courses": LIST})
            if fn == "my_player_courses": return ok(MINE)
            if fn == "my_course_positions": return ok([{"id": f"T70000{i:02d}", "fen": fen(i), "title": f"Position {i}", "difficulty": "beginner", "tries": 0, "wins": 0, "wins_in_row": 0} for i in range(4)])
            return ok([])
        ctx.route("**/stockfish-*", lambda r: r.abort()); ctx.route("**/tablebase.lichess.ovh/**", lambda r: r.abort()); ctx.route("**/*.supabase.co/**", sb)
        auth = "localStorage.setItem('pe-auth', JSON.stringify({access_token: 't.e30.x', refresh_token: 'r1', expires_at: 4102444800, email: 't@example.com', id: 'u1'}));" if signed else ""
        ctx.add_init_script("if (!sessionStorage.getItem('v105')) { sessionStorage.setItem('v105', '1'); localStorage.setItem('pe-howto', '1'); localStorage.setItem('pe-name-asked', '1');" + auth + store + "}")
        p = ctx.new_page(); p.errs = []; p.calls = calls; p.on("pageerror", lambda e: p.errs.append(str(e)))
        p.goto(base + at); p.wait_for_function("typeof PE !== 'undefined'", timeout=15000); p.wait_for_timeout(1000); return p
    def part(what, fn):
        try: fn()
        except Exception as e: record(False, f"{name}: {what} stopped with an error", " ".join(str(e).split())[:400])
    shot = lambda p, n: p.screenshot(path=str(OUT / f"v10.5-{n}.png"))
    def names():
        p = go(); a = p.inner_text("#st-alt").strip(); p.click("#st-alt"); p.wait_for_timeout(900)
        b = [p.inner_text("#pick-t"), p.inner_text("#pick-mc"), p.locator("#pick-sub").count(), p.eval_on_selector_all("#pick-grid .pk", "e => e.map(x => x.id || x.dataset.ctile || x.dataset.id || 'done')"), p.is_visible("#pick-fb")]; shot(p, "courses")
        words = p.inner_text("#pick-edit .tm")
        p.click("#pick-mc"); p.wait_for_timeout(900); c = p.inner_text("#pcs-t"); left = p.evaluate("document.body.innerText.includes('My endgames') || [...document.querySelectorAll('[aria-label],[title]')].some(e => /My endgames/.test(e.getAttribute('aria-label') + e.title))")
        cards = p.eval_on_selector_all("#pcs-list .pc-card", "e => e.map(x => x.querySelector('.pc-cn').textContent)")
        record(a == "Courses" and b[:3] == ["Courses", "All courses ›", 0] and b[3][0] == "pick-edit" and b[3][-1] == "pawn" and not any(x[1:].isdigit() and x in P for x in b[3]) and not b[4] and c == "All courses" and not left and words == "Set up an endgame to play. Add a title and tip, and share it with friends." and not p.errs, f"{name}: My endgames is Courses, with no favourite positions; the page with every course is All courses", f"{a} {b} {c} {left} {words} {p.errs[:2]}")
        record(cards == ["apple", "mango 3", "Mango 12", "Zebra", "eagle", "Été", "Zoo", "Pawn endgames ♟️", "Pawn endgames: Beginner", "rook 2", "Rook 10"], f"{name}: All courses: A to Z in each group; capitals, accents and emoji make no difference, 2 before 10", str(cards)); p.context.close()
    part("the names and the order", names)
    def bar():
        for w, h, scheme in ((320, 640, "light"), (390, 844, "light"), (390, 844, "dark"), (1366, 900, "light")):
            p = go(w, h, scheme, "#courses"); p.wait_for_timeout(900)
            look = "s => { const b = document.querySelector(s), c = getComputedStyle(b), r = b.getBoundingClientRect(); return [Math.round(r.height), c.borderRadius, c.borderTopWidth, c.borderTopColor]; }"
            a = p.evaluate(look, ".pcs-b"); wide = p.evaluate("(() => { const b = document.querySelector('.pcs-b').getBoundingClientRect(), c = document.querySelector('.pc-card').getBoundingClientRect(); return Math.abs(b.left - c.left) < 1.5 && Math.abs(b.right - c.right) < 1.5; })()")
            p.evaluate("document.querySelector('#pcs').scrollTop = 500"); p.wait_for_timeout(200); shot(p, f"all-courses-{w}-{scheme}")
            top = p.evaluate("(() => { const f = document.querySelector('.pcs-f').getBoundingClientRect(), x = document.elementFromPoint(innerWidth / 2, 2); return [Math.round(f.top), !!x.closest('.pcs-f')]; })()")
            fits = []
            for k in (1, 1.25, 1.2):
                p.evaluate("k => document.querySelectorAll('.pcs-b button').forEach(b => { b.style.fontSize = parseFloat(getComputedStyle(b).fontSize) * k + 'px'; })", k)
                fits.append(p.evaluate("[...document.querySelectorAll('.pcs-b button')].every(b => { const t = document.createRange(); t.selectNodeContents(b); const q = t.getBoundingClientRect(), s = b.parentNode.getBoundingClientRect(); return q.left >= s.left + 1 && q.right <= s.right - 1; })"))
            errs = p.errs; p.context.close()
            p = go(w, h, scheme); p.click("#st-rep"); p.wait_for_timeout(1500); b = p.evaluate(look, "#rp-grp"); p.context.close()
            p = go(w, h, scheme, "#account/boards"); p.evaluate("document.querySelector('#boards').scrollTop = 200"); p.wait_for_timeout(150); bt = p.evaluate("[Math.round(document.querySelector('.bd-top').getBoundingClientRect().top), document.querySelector('#boards').scrollTop > 60]"); p.context.close()
            record(a == b and wide and top == [0, True] and all(fits) and (bt[0] == 0 or not bt[1]) and not errs, f"{name} ({w}px, {scheme}): Mine, Shared and playendgames+ are one bar, as on Endgames; nothing shows above it while scrolling (nor above Board colours' preview); larger text fits", f"{a} {b} {wide} {top} {fits} {bt} {errs[:2]}")
    part("the bar", bar)
    def favs():
        for view in ("list", "tiles"):
            p = go(store="localStorage.setItem('pe-ended-v', 'tiles');" if view == "tiles" else ""); p.click("#st-rep"); p.wait_for_timeout(1500)
            row = (lambda i: f'#er-tab [data-er="{i}"]'); ids = lambda: p.eval_on_selector_all("#er-tab [data-er]", "e => e.map(x => x.dataset.er)")
            every = ids(); p.click("#rp-hb"); p.wait_for_timeout(200); on = ids(); sub = p.inner_text("#rp-sub")
            p.click(row("D9000009")); p.wait_for_timeout(200); d = [p.locator("[data-er-add]").count(), p.locator("[data-er-edit]").count(), "Not played yet" in p.inner_text("#er-tab"), p.locator("#er-tab .ci-fav.on").count() > 0]; shot(p, f"favourites-{view}")
            p.click(row("U9000001")); p.wait_for_timeout(200); u = [p.locator("[data-er-add]").count(), p.locator("[data-er-edit]").count()]; shot(p, f"favourites-mine-{view}")
            p.click("[data-er-add]"); p.wait_for_timeout(500); add = [p.is_visible("#pcadd"), p.inner_text("#pcadd-sub")]; p.click("#pcadd-x"); p.wait_for_timeout(200)
            p.click("[data-er-edit]"); p.wait_for_timeout(500); ed = [p.is_visible("#edit"), p.input_value("#ed-title")]; p.fill("#ed-title", "New name"); p.click("#ed-save"); p.wait_for_timeout(600); p.click("#ed-x"); p.wait_for_timeout(900)
            back = [p.is_visible("#edit"), p.is_visible("#reports"), "New name" in p.inner_text("#er-tab"), p.locator("[data-er-edit]").count()]
            p.click("[data-er-edit]"); p.wait_for_timeout(500); p.click("#ed-play"); p.wait_for_timeout(1100); g = [p.is_visible("#reports"), p.is_visible("#edit"), p.is_visible("#board"), p.get_attribute("#home", "aria-label")]; p.click("#home"); p.wait_for_timeout(1600); g.append(p.is_visible("#reports"))
            record(sorted(every) == sorted(PLAYED) and on[0] == "U9000001" and sorted(on[1:]) == ["D9000009", "U9000009"] and sub == "1 game · 3 endgames" and d == [1, 0, True, True] and u == [1, 1], f"{name} ({view}): Endgames with the heart on has every favourite, those not played too; Add to course, and Edit on your own", f"{every} {on} {sub} {d} {u}")
            record(add == [True, "Mine, played · Beginner"] and ed == [True, "Mine, played"] and back == [False, True, True, 1] and g == [False, False, True, "Back to My progress", True] and not p.errs, f"{name} ({view}): Add to course and Edit open from there and come back to the same place; so does a game from Edit", f"{add} {ed} {back} {g} {p.errs[:2]}")
            if view == "list":
                p.click(row("U9000002")) if p.locator(row("U9000002")).count() else None
            p.context.close()
        p = go(); p.click("#st-rep"); p.wait_for_timeout(1500); p.click('#er-tab [data-er="U9000002"]'); p.wait_for_timeout(200); a = p.locator("[data-er-add],[data-er-edit]").count()
        p.click("#rp-hb"); p.wait_for_timeout(150); p.click('#er-tab [data-er="U9000009"]'); p.wait_for_timeout(150); p.click("#er-tab .ci-fav"); p.wait_for_timeout(500); gone = p.locator('#er-tab [data-er="U9000009"]').count(); p.click("#rp-undo-b"); p.wait_for_timeout(700); again = p.locator('#er-tab [data-er="U9000009"]').count()
        record(a == 0 and gone == 0 and again == 1 and not p.errs, f"{name}: another player's position has neither button; the heart off a favourite never played takes it away, with Undo", f"{a} {gone} {again} {p.errs[:2]}"); p.context.close()
    part("favourites in My progress", favs)
    def saved():   # v10.5.1: Saved positions went from Courses; Endgames has them under Mine
        p = go(); p.click("#st-alt"); p.wait_for_timeout(900); shot(p, "courses-end"); a = p.locator("#pick-arch-b, #pick-arch, #pick-fb, #pick-filt").count(); p.click("#pick-x"); p.wait_for_timeout(900)
        for view in ("list", "tiles"):
            if view == "list": p.click("#st-rep"); p.wait_for_timeout(1500)
            else: p.click("#rp-vw"); p.wait_for_timeout(200)
            every = mine_ids(p); p.click('#rp-grp [data-g="mine"]'); p.wait_for_timeout(200); on = mine_ids(p); sub = p.inner_text("#rp-sub"); shot(p, f"mine-{view}")
            hearts = p.locator("#er-tab .ci-fav").count(); p.click('#er-tab [data-er="U9000008"]'); p.wait_for_timeout(200)
            d = [p.locator("[data-er-add]").count(), p.locator("[data-er-edit]").count(), "Not played yet" in p.inner_text("#er-tab"), p.locator("#er-tab .ci-fav").count() - hearts]; shot(p, f"mine-open-{view}")
            p.click("#rp-fb"); p.select_option("#rpf-cat", "rook"); p.wait_for_timeout(150); n = [len(mine_ids(p))]; p.select_option("#rpf-cat", ""); p.wait_for_timeout(150); p.keyboard.press("Escape"); p.click('#rp-grp [data-g="mine"]'); p.wait_for_timeout(200); n.append(mine_ids(p) == every)
            record(a == 0 and "U9000008" not in every and on[0] == "U9000001" and sorted(on) == ["U9000001", "U9000008", "U9000009"] and "3 endgames" in sub and d == [1, 1, True, 0] and n == [0, True] and not p.errs, f"{name}.1 ({view}): Mine has every position you've set up, those never played too, with Add to course and Edit, no heart; Courses has no saved positions", f"{a} {every} {on} {sub} {d} {n} {p.errs[:2]}")
        p.click("#rp-vw"); p.wait_for_timeout(150); p.click('#rp-grp [data-g="mine"]'); p.wait_for_timeout(200); mine_edit(p, "U9000008") if p.locator('#er-tab [data-er="U9000008"]').count() else None
        t = p.input_value("#ed-title"); p.click("#ed-x"); p.wait_for_timeout(700); back = [p.is_visible("#reports"), "U9000008" in mine_ids(p)]; p.click('#er-tab .crs-go[data-pid="U9000008"]'); p.wait_for_timeout(1300); g = [p.is_visible("#board"), p.is_visible("#reports"), p.evaluate("import('./js/favourites.js').then(m => m.idOf(PE.G.fen0))")]
        record(bool(t) and back == [True, True] and g == [True, False, "U9000008"] and not p.errs, f"{name}.1: a saved position never played is edited and played from there", f"{t!r} {back} {g} {p.errs[:2]}"); p.context.close()
    part("Saved positions", saved)
    def shields():
        lum = "h => { const v = h.match(/[\\d.]+/g).slice(0, 3).map(x => { x /= 255; return x <= .03928 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4; }); return .2126 * v[0] + .7152 * v[1] + .0722 * v[2]; }"
        want = {"light": "6495CB 5588C4 4079B8 2F6399 24507A 163655 9A78CC 8058BD 633F9C 432570 3F9A5C 2F7F49 236338 164A28 DE6E1A C25A12 9E440B 743006 BC8A00 A07400 805C04 604404 1B2733 1B2733 1B2733", "dark": "6495CB 5C8FCA 4F84C0 4377B2 396AA2 315D91 9A78CC 8B68C4 7C58B8 6C4AA6 3F9A5C 37894F 2F7843 286839 DE6E1A CA6014 B25210 9A450C BC8A00 A67900 906900 7B5900 0B1116 0B1116 0B1116"}
        for scheme in ("light", "dark"):
            p = go(scheme=scheme); got = p.evaluate("""async lum => { const m = await import('./js/results.js'), L = eval(lum), out = [], box = document.createElement('div'); box.id = 'all'; box.style.cssText = 'position:fixed;inset:0;z-index:999;background:var(--bg);display:grid;grid-template-columns:repeat(5,1fr);gap:4px;overflow:auto'; document.body.append(box);
                for (const g of [0, 5, 10, 25, 50, 75, ...Array.from({length: 17}, (_, i) => 100 + i * 25), 525, 1000]) { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 100 100'); s.innerHTML = m.badgeSvg(g, 25, 10, -1); box.append(s);
                  const e = s.querySelector('.shd'), c = getComputedStyle(e).fill, t = s.querySelector('text'), b = t.getBBox(); out.push([c.match(/\\d+/g).map(x => (+x).toString(16).padStart(2, '0')).join('').toUpperCase(), 1.05 / (L(c) + .05) >= 3, b.width < 70, t.textContent === String(g || 5), getComputedStyle(e).stroke]); }
                return out; }""", lum); shot(p, f"shields-{scheme}")
            record([g[0] for g in got] == want[scheme].split() and all(g[1] and g[2] and g[3] for g in got) and [g[4] for g in got[22:]] == ["rgb(201, 162, 39)"] * 3 and not p.errs, f"{name} ({scheme}): every shield has its colour, white readable on it, and the number fits; gold edge from 500", f"{[g for g in got if not all(g[1:4])]} {[g[0] for g in got]} {p.errs[:2]}"); p.context.close()
    part("the shields", shields)
    def start():
        geo = "(() => { const R = s => document.querySelector(s).getBoundingClientRect(), s = document.querySelector('#st-sh svg').getBoundingClientRect(), w = R('#st-week').height ? R('#st-week') : R('#st-date'), b = document.querySelector('#start'); return {h: Math.round(s.height), up: Math.round(innerHeight - s.bottom), mid: Math.abs((s.left + s.right) / 2 - innerWidth / 2) < 1.5, clear: s.top >= w.bottom + 8, scroll: b.scrollHeight > b.clientHeight + 1, side: b.scrollWidth <= b.clientWidth, top: Math.round(R('#st-play').top)}; })()"
        for w, h, scheme in ((390, 844, "light"), (390, 844, "dark"), (393, 852, "light"), (375, 667, "light"), (360, 740, "dark"), (320, 568, "light"), (1366, 900, "light"), (844, 390, "light")):
            p = go(w, h, scheme); g = p.evaluate(geo); shot(p, f"start-{w}x{h}-{scheme}"); lab = p.get_attribute("#st-sh", "aria-label"); txt = p.text_content("#st-sh text"); p.context.close()
            q = go(w, h, scheme, signed=False); none = q.is_visible("#st-sh"); q.context.close()
            ok = g["h"] == (90 if h > 700 else 76) and g["mid"] and g["clear"] and g["side"] and (g["scroll"] or g["up"] == (32 if h > 700 else 24))
            record(ok and not none and lab == "10 plus badge, 16 daily endgames won. Open My scoreboard" and txt == "10", f"{name} ({w}x{h}, {scheme}): the shield is at the bottom centre of the start screen, clear of everything; none signed out", f"{g} {none} {lab}")
        p = go(); p.click("#st-sh"); p.wait_for_timeout(900); a = [p.is_visible("#streak"), p.locator("#stk-svg .shd").count(), "16 won" in p.inner_text("#streak")]; shot(p, "scoreboard"); p.mouse.click(195, 600); p.wait_for_timeout(1000); a += [p.is_visible("#streak"), p.is_visible("#st-sh")]
        p.evaluate("PE.G.dw = {n: 25, last: ''}"); p.evaluate("import('./js/controls.js').then(m => m.startMeta())"); p.wait_for_timeout(100); a.append(p.text_content("#st-sh text")); kept = p.evaluate("[localStorage.getItem('pe-dw'), !!localStorage.getItem('pe-sh-html')]")
        p.evaluate("document.querySelector('#acct').click()"); p.wait_for_timeout(300); p.click("#acct-signout"); p.wait_for_timeout(700); out = p.evaluate("[localStorage.getItem('pe-dw'), localStorage.getItem('pe-sh-html'), document.querySelector('#st-sh').hidden]")
        record(a == [True, 1, True, False, True, "25"] and kept == ["25", True] and out == [None, None, True] and not p.errs, f"{name}: a tap on the shield opens My scoreboard and Close comes back; it follows the count, and signing out clears it", f"{a} {kept} {out} {p.errs[:2]}"); p.context.close()
        p = go(wins=3); a = [p.text_content("#st-sh text"), p.get_attribute("#st-sh .shd", "stroke-dasharray"), p.get_attribute("#st-sh", "aria-label")]; shot(p, "start-3-wins"); p.context.close()
        p = go(hold=True, store="localStorage.setItem('pe-dw', '110');"); a.append(p.text_content("#st-sh text")); p.context.close(); p = go(hold=True); a.append(p.is_visible("#st-sh")); p.context.close()
        record(a == ["5", "8 6", "3 daily endgames won, the first badge is at 5. Open My scoreboard", "100", False], f"{name}: before 5 wins a dashed shield with 5; offline, the last count; none when it isn't known", str(a))
    part("the start screen's shield", start)
    def profile():
        for w, scheme in ((320, "light"), (390, "light"), (390, "dark"), (1366, "light")):
            p = go(w, 844, scheme, "#account"); n0 = p.inner_text("#acct-card-n"); shot(p, f"account-{w}"); p.click("#acct-card"); p.wait_for_timeout(400)
            a = [p.inner_text("#av-sel").strip(), p.get_attribute("#av-sel", "aria-expanded"), p.is_visible("#av-cols")]; p.click("#av-sel"); p.wait_for_timeout(150)
            b = [p.locator("#av-cols button").count(), p.eval_on_selector_all("#av-cols button", "e => new Set(e.map(x => getComputedStyle(x).backgroundColor)).size"), p.evaluate("document.querySelector('#profile').scrollWidth <= innerWidth")]
            p.click('#av-cols [data-colour="turquoise-4"]'); p.wait_for_timeout(150); shot(p, f"profile-{w}-{scheme}"); bg = lambda s: p.eval_on_selector(s, "e => getComputedStyle(e).backgroundColor")
            c = [p.inner_text("#av-sel").strip(), bg("#av-now .av"), bg("#av-pieces .av"), p.is_visible("#av-cols"), p.locator('#av-cols [aria-checked="true"]').count()]
            p.click('#av-pieces [data-piece="knight"]'); p.click("#prof-save"); p.wait_for_timeout(500); sent = [x[1].get("avatar") for x in p.calls if x[0] == "PATCH profiles"]
            p.click("#pr-x"); p.wait_for_timeout(300); d = [bg("#acct-card-av .av")]; p.click("#acct-card"); p.wait_for_timeout(300); d += [p.is_visible("#av-cols"), p.inner_text("#av-sel").strip()]; p.evaluate("document.querySelector('#pr-x').click()"); p.wait_for_timeout(200); p.click("#ac-x"); p.wait_for_timeout(400); d.append(bg("#acct .av"))
            T = "rgb(59, 152, 143)"
            record(n0 == "Knight_Rider (Rob)" and a == ["Blue", "false", False] and b == [53, 53, True] and c == ["Turquoise 4", T, T, True, 1] and sent == ["knight-turquoise-4"] and d == [T, False, "Turquoise 4", T] and not p.errs, f"{name} ({w}px, {scheme}): Profile's colour chart opens from the colour, stays open, and is saved and shown everywhere", f"{n0} {a} {b} {c} {sent} {d} {p.errs[:2]}"); p.context.close()
        got = []
        for f, pub in (("Rob", "rob"), ("Rob", None), (None, "Knight_Rider"), (None, None), ("Bartholomew Montgomery-Smythe", "ABCDEFGHIJKLMNOPQRST")):
            p = go(320, 640, at="#account", prof={"first_name": f, "player_name": pub, "avatar": None}); got.append(p.inner_text("#acct-card-n")); wide = p.evaluate("document.querySelector('#acct-card-n').scrollWidth <= document.querySelector('#acct-card-n').clientWidth + 1")
            if f is None and pub is None: p.click("#acct-card"); p.wait_for_timeout(300); got.append(p.inner_text("#av-sel").strip())
            p.context.close()
        record(got == ["rob", "Rob", "Knight_Rider", "Your profile", "Choose a colour", "ABCDEFGHIJKLMNOPQRST (Bartholomew Montgomery-Smythe)"] and wide, f"{name}: Account: the public name with the first name in brackets, once when they're the same, wrapping when long", f"{got} {wide}")
    part("Profile and Account", profile)
    def tips():
        TIP = "Go\n[board: 4k3/8/3K4/8/8/8/8/R6R]\n[number: d6 1 green] King first\n[number: a1 2]\n[number: e5 3 green]\n[number: h1 12 orange] Rook\n[number: a8 4 red] End\n[arrow: a1-a8 blue]\n[square: d6 red]"
        for scheme in ("light", "dark"):
            p = go(scheme=scheme); r = p.evaluate("""async t => { const m = await import('./js/tipfmt.js'), d = document.createElement('div'); d.id = 'tt'; d.style.cssText = 'position:fixed;inset:0;z-index:999;background:var(--panel);padding:20px'; d.innerHTML = m.tipHtml(t, ''); document.body.append(d);
                const s = d.querySelector('svg'), last = [...s.children].slice(-5).every(x => x.matches('.tf-num')), fit = [...s.querySelectorAll('.tf-num')].every(g => g.querySelector('text').getBBox().width < .36);
                const bad = ['[number: d6 0]', '[number: d6 100]', '[number: d6-e5 1]', '[number: d6 1 pink]', '[number: d6 1]\\n[number: d6 2]'].map(x => m.tipCheck('[board: current]\\n' + x, '8/8/8/8/8/8/8/K6k w - - 0 1').ok);
                return {nums: [...s.querySelectorAll('.tf-num text')].map(x => [x.textContent, x.getAttribute('fill')]), keys: [...d.querySelectorAll('.tf-k li')].map(x => x.innerText.replace(/\\s+/g, ' ').trim()), last, fit, bad, says: s.getAttribute('aria-label'), ok: m.tipCheck(t, '').text, old: m.tipCheck('[board: current]\\n[arrow: a1-a2]', '8/8/8/8/8/8/8/K6k w - - 0 1').text, next: m.nextNumber(t.split('\\n'), 0)}; }""", TIP); shot(p, f"tip-numbers-{scheme}")
            record(r["nums"] == [["1", "#fff"], ["2", "#fff"], ["3", "#fff"], ["12", "#1B2733"], ["4", "#fff"]] and r["keys"] == ["1–3 King first", "12 Rook", "4 End"] and r["last"] and r["fit"] and not any(r["bad"]) and r["says"] == "A board for this tip. 1 on d6, 2 on a1, 3 on e5, 12 on h1, 4 on a8" and "5 numbers" in r["ok"] and r["old"] == "Codes read fine · 1 board, 1 arrow, 0 areas" and r["next"] == 13, f"{name} ({scheme}): a number on a square, over the pieces, sharing its key line; mistakes are flagged", str(r)); p.context.close()
        p = go(); p.click("#st-alt"); p.wait_for_timeout(700); p.click("#pick-edit"); p.wait_for_timeout(300); p.fill("#ed-fen", fen(0)); p.click("#ed-load"); p.fill("#ed-tip", "[board: current]\n"); p.wait_for_timeout(200)
        for s in ("a2", "h8"): p.click(f'#ed-tip-p rect[data-sq="{s}"]', force=True); p.click('#edit .tbar [data-ins="number"]'); p.wait_for_timeout(150)
        t = p.input_value("#ed-tip"); p.locator("#ed-tip-p").scroll_into_view_if_needed(); shot(p, "tip-box"); record("[number: a2 1 green]" in t and "[number: h8 2 green]" in t and not p.errs, f"{name}: Set up a position's Number button adds the next number on the square tapped", f"{t!r} {p.errs[:2]}"); p.context.close()
    part("numbers on a tip's board", tips)
    def method():
        for w, scheme in ((320, "light"), (390, "light"), (390, "dark")):
            p = go(w, scheme=scheme, at="#account/words"); a = [p.inner_text("#kw-t .ht > [aria-hidden]"), p.inner_text('#account [data-ac="words"] span[aria-hidden]') if p.is_visible('#account [data-ac="words"]') else "+Method"]
            q = p.eval_on_selector_all("#words .kw-q", "e => e.map(x => { const r = x.getBoundingClientRect(), g = x.closest('.kw-g').getBoundingClientRect(); return [x.dataset.kw, Math.round((r.left - g.left) / g.width * 3), Math.round((r.top - g.top) / g.height * 3)]; })"); shot(p, f"method-{w}-{scheme}")
            p.click('#words [data-kw="Attack"]'); p.wait_for_timeout(700); o = "checks, captures and threats" in p.inner_text("#words .kw-f"); p.click("#words .kw-back"); p.wait_for_timeout(700)
            ends = p.evaluate("import('./js/tipfmt.js').then(m => [m.tipHtml('[study]\\n**Simplify**\\nx', ''), m.tipHtml('x', '', 0, 'free')])")
            record(a == ["+Method", "+Method"] and q == [["Attack", 0, 0], ["Defend", 2, 0], ["Evaluate", 1, 1], ["Weaken", 0, 2], ["Simplify", 2, 2]] and o and all("the +Method" in e for e in ends) and "tf-h" in ends[0] and not p.errs, f"{name} ({w}px, {scheme}): The +Method, no space; Attack top left, Simplify bottom right", f"{a} {q} {o} {p.errs[:2]}"); p.context.close()
        import re as _re
        root = Path(__file__).resolve().parent.parent; bad = []
        for f in [root / "index.html", root / "admin.html", root / "privacy.html", *sorted((root / "js").glob("*.js"))]:
            if _re.search(r"\+ Method|\+method|\+Score|\+ score", f.read_text(encoding="utf8")): bad.append(f.name)
        record(not bad, f"{name}: always +Method and +score", str(bad))
    part("The +Method", method)
    def pgn():
        for w, scheme in ((320, "light"), (360, "light"), (390, "dark")):
            p = go(w, scheme=scheme); p.click("#st-rep"); p.wait_for_timeout(1500); p.click('#er-tab [data-er="D9000001"]'); p.wait_for_timeout(200); p.click("#er-tab .gl"); p.wait_for_timeout(700); shot(p, f"review-{w}")
            m = "(() => { const R = s => document.querySelector(s).getBoundingClientRect(), h = R('#g-fav'), b = R('#g-back'), g = R('#g-pgn'), i = R('#g-info'), d = R('#g-board'); return [Math.abs(g.left - h.left) < 1, Math.abs(g.right - b.right) < 1, Math.round(g.height) === Math.round(b.height), Math.abs((g.top - b.bottom) - (b.left - h.right)) < 1.5, i.right <= g.left, d.top >= g.bottom, getComputedStyle(document.querySelector('#g-pgn')).borderRadius === getComputedStyle(document.querySelector('#g-back')).borderRadius]; })()"
            a = p.evaluate(m); p.evaluate("Object.defineProperty(navigator, 'clipboard', {value: {writeText: async () => {}}, configurable: true})"); p.click("#g-pgn"); p.wait_for_timeout(150); b = [p.inner_text("#g-pgn-t"), all(p.evaluate(m)), p.evaluate("(() => { const b = document.querySelector('#g-pgn'); return b.scrollWidth <= b.clientWidth; })()")]
            record(all(a) and b == ["Copied ✓", True, True] and not p.errs, f"{name} ({w}px, {scheme}): PGN is as wide as the heart and back buttons together, and as tall", f"{a} {b} {p.errs[:2]}"); p.context.close()
    part("the PGN button", pgn)


def v106_checks(browser, base_url):
    """v10.6: My insights: the adding up, the weeks, the six charts, a tap on a bar"""
    import datetime
    import json
    name = "v10.6"; base = base_url.rsplit("/", 1)[0] + "/"
    fen = "7k/8/8/8/8/8/P7/1K6 w - - 0 1"; now = datetime.datetime.now(); mon = (now - datetime.timedelta(days=now.weekday())).replace(hour=0, minute=0, second=0, microsecond=0)
    iso = lambda d: d.strftime("%Y-%m-%dT%H:%M:%SZ")
    # (days back, result, how it ended, group letter, category, level, mine)
    def games(weeks):
        out = []
        for w in range(weeks):
            for k, (r, how, g, cat, lv, mine) in enumerate([("1-0", "Checkmate", "D", "pawn", "beginner", False), ("1-0", "Checkmate", "T", "rook", "beginner", False), ("1/2-1/2", "Restarted", "D", "rook", "master", False),
                                                           ("0-1", "Resigned", "U", "rook_minor", "grandmaster", True), ("1/2-1/2", "Stalemate", "U", "queen", "master", False)]):
                at = mon - datetime.timedelta(days=7 * w) + datetime.timedelta(minutes=k); out.append((at, r, how, f"{g}{w * 10 + k:07d}", cat, lv, mine))
        return out
    def go(w=390, h=844, scheme="light", weeks=4, rated=None, font=None, fail=False, at="", signed=True):
        ctx = browser.new_context(viewport={"width": w, "height": h}, color_scheme=scheme, device_scale_factor=2, timezone_id="UTC"); G = games(weeks); asks = []
        R = rated if rated is not None else [(mon - datetime.timedelta(days=7 * i), 600 + 10 * (weeks - 1 - i), 610 + 10 * (weeks - 1 - i)) for i in range(weeks - 1, -1, -1)]
        def sb(r):
            u = r.request.url
            if "/rest/v1/results" in u: return r.fulfill(json=[{"day": a.strftime("%Y-%m-%d"), "position_id": i, "strength": "2200", "wins": int(res == "1-0"), "best_score": 50, "fastest_win_secs": None,
                "games": [{"try": 1, "played_at": iso(a), "result": res, "termination": how, "pgn": f'[Result "{res}"]\n[FEN "{fen}"]\n\n1. a3 {res}'}], "positions": {"title": i, "difficulty": lv, "fen": fen, "endgame_category": cat, "is_mine": mine}} for a, res, how, i, cat, lv, mine in G] if "games" in u else [])
            if "/rest/v1/rating_games" in u:
                asks.append(u); off = int(u.split("offset=")[1])
                return r.fulfill(status=500, json={"message": "x"}) if fail else r.fulfill(json=[{"played_at": iso(a), "rating_before": b, "rating_after": c, "change": c - b} for a, b, c in R[off:off + 1000]])
            if "/rest/v1/profiles" in u: return r.fulfill(json=[{"account_type": "free", "first_name": "Rob"}])
            return r.fulfill(json=[])
        ctx.route("**/stockfish-*", lambda r: r.abort()); ctx.route("**/tablebase.lichess.ovh/**", lambda r: r.abort()); ctx.route("**/*.supabase.co/**", sb)
        ctx.add_init_script("localStorage.setItem('pe-howto', '1'); localStorage.setItem('pe-name-asked', '1');" + ("localStorage.setItem('pe-auth', JSON.stringify({access_token: 't.e30.x', refresh_token: 'r1', expires_at: 4102444800, email: 't@example.com', id: 'u1'}));" if signed else ""))
        p = ctx.new_page(); p.errs = []; p.asks = asks; p.on("pageerror", lambda e: p.errs.append(str(e))); p.goto(base + at); p.wait_for_function("typeof PE !== 'undefined'", timeout=15000); p.wait_for_timeout(1000)
        if font: p.add_style_tag(content=f"html{{font-size:{font}%!important}}")
        p.click("#st-rep"); p.wait_for_timeout(1500); p.asked0 = len(asks); p.select_option("#rp-rep", "insights"); p.wait_for_timeout(500); return p
    def part(what, fn):
        try: fn()
        except Exception as e: record(False, f"{name}: {what} stopped with an error", " ".join(str(e).split())[:400])
    says = lambda p, c: p.eval_on_selector_all(f"#in-{c} [data-say]", "e => e.map(x => x.dataset.say)")
    def sums():
        p = go(); got = p.evaluate("""async () => { const m = await import('./js/insights.js'), D = (y, mo, d, h = 12) => new Date(y, mo - 1, d, h), day = d => [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours()].join('-');
            const g = (at, o = {}) => Object.assign({at, kind: 'win', restart: false, cat: 'pawn', level: 'beginner', group: 'daily'}, o), now = D(2027, 1, 6), n = (k, w) => m.insightSums([g(new Date(2027, 0, 6 - 7 * (k - 1)))], [], w, now).bars.length;
            const y = m.insightSums([g(D(2025, 1, 1)), g(D(2027, 1, 3, 23)), g(D(2027, 1, 4, 0))], [], 8, now), l = m.insightSums([g(D(2025, 1, 1))], [], 64, now), dst = m.insightSums([g(D(2026, 1, 1)), g(D(2026, 3, 29, 23)), g(D(2026, 3, 30, 0))], [], 8, D(2026, 4, 1));
            const f = m.insightSums([g(D(2027, 1, 5))], [{at: D(2027, 1, 4), before: 700, after: 690, change: -10}, {at: D(2027, 1, 5), before: 690, after: 680, change: -10}], 8, now);
            return {pc: [[1, 1, 1], [8, 10, 21], [14, 7, 3], [0, 0, 5], [0, 0, 0], [199, 1, 0]].map(m.percents), n: [[1, 8], [4, 8], [8, 8], [9, 8], [70, 8], [1, 16], [3, 16], [70, 16], [70, 32], [9, 32], [70, 64], [9, 64]].map(a => n(...a)),
              y: [y.bars.map(b => day(b.f)).slice(-2), y.bars.map(b => b.played).slice(-2)], l: [day(l.bars[0].f), day(l.bars[7].f), day(l.bars[7].to), l.step], dst: [dst.bars.map(b => b.played).slice(-2), day(dst.bars[7].f)], f: [f.rating.now, f.rating.best, f.rating.gained, f.rating.points.map(x => x.v)]}; }""")
        want = {"pc": [[34, 33, 33], [20, 26, 54], [58, 29, 13], [0, 0, 100], [0, 0, 0], [100, 0, 0]], "n": [1, 4, 8, 8, 8, 1, 2, 8, 8, 3, 8, 2],
                "y": [["2026-12-28-0", "2027-1-4-0"], [1, 1]], "l": ["2025-10-20-0", "2026-11-16-0", "2027-1-11-0", 8], "dst": [[1, 1], "2026-3-30-0"], "f": [680, 700, -20, [700, 690, 680]]}
        got["pc"][5] = [100, 0, 0] if sum(got["pc"][5]) == 100 else got["pc"][5]
        record(got == want, f"{name}: the adding up: percentages make 100, never more than 8 bars and fewer for a new player, weeks across the new year and a clock change, a rating that falls", str({k: got[k] for k in want if got[k] != want[k]})); p.context.close()
    part("the adding up", sums)
    def page():
        p = go(weeks=4); a = [p.inner_text("#reports .rs-n"), p.asked0, p.inner_text("#in-note"), p.is_visible("#rp-in"), p.is_visible("#rp-fb"), p.eval_on_selector_all("#in-all h3", "e => e.map(x => x.textContent)")]
        record(a == ["My insights", 0, "One bar a week", False, False, ["My rating", "Rating gained", "Won, drawn and lost", "By type of endgame", "By level", "Games played"]] and len(p.asks) == 1, f"{name}: My insights is in the reports' list, with its six charts; the rating is asked for only when it shows", f"{a} {p.asks}")
        r, t, l, g, pl = (says(p, c) for c in ("results", "types", "levels", "gained", "played")); sub = [p.inner_text(f"#in-{c} .in-sb") for c in ("rating", "gained", "played")]
        record(len(r) == 4 and all(x.endswith("4 games: 2 won (50%), 1 drawn (25%), 1 lost (25%)") for x in r) and t == ["Rook, 4 games: 4 won (100%), 0 drawn (0%), 0 lost (0%)", "Pawn, 4 games: 4 won (100%), 0 drawn (0%), 0 lost (0%)", "Queen, 4 games: 0 won (0%), 4 drawn (100%), 0 lost (0%)", "Mixed, 4 games: 0 won (0%), 0 drawn (0%), 4 lost (100%)"] or t[0].startswith("Pawn") and t[1].startswith("Rook") and len(t) == 4,
               f"{name}: won, drawn and lost and the types leave out restarts, best first", f"{r} {t}")
        record([x.split(",")[0] for x in l] == ["Beginner", "Master", "Grandmaster"] and all(x.endswith("rating +10 from 1 rated game") for x in g) and all(x.endswith("5 games: 2 Daily, 1 Training, 1 Shared, 1 Mine") for x in pl) and sub == ["640 now, your highest so far", "+40 in this time", "20 in this time"], f"{name}: the levels in order, the rating gained, and the games with restarts in", f"{l} {g} {pl} {sub}")
        p.click("#in-results .in-b >> nth=1"); b = [p.inner_text("#in-results .in-say") == r[1], p.locator('#in-all [aria-pressed="true"]').count()]; p.click("#in-results .in-b >> nth=2"); b.append(p.inner_text("#in-results .in-say") == r[2]); p.click("#in-results .in-b >> nth=2"); b.append(p.is_visible("#in-results .in-say")); p.focus("#in-types .in-h"); p.keyboard.press("Enter"); b.append(p.inner_text("#in-types .in-say") == t[0])
        record(b == [True, 1, True, False, True], f"{name}: a tap on a bar shows its figures, a second tap hides them; by keyboard too", str(b))
        p.click('#in-wk [data-w="32"]'); p.wait_for_timeout(100); c = [p.inner_text("#in-note"), len(says(p, "played"))]; p.reload(); p.wait_for_timeout(2500); p.select_option("#rp-rep", "insights"); p.wait_for_timeout(500); c.append(p.get_attribute('#in-wk [data-w="32"]', "aria-pressed"))
        p.click("#rp-home"); p.wait_for_timeout(1300); p.click("#st-rep"); p.wait_for_timeout(1500); c.append(p.input_value("#rp-rep")); p.select_option("#rp-rep", "insights"); p.wait_for_timeout(300); c.append(p.get_attribute('#in-wk [data-w="8"]', "aria-pressed"))
        record(c == ["One bar every 4 weeks", 1, "true", "ended", "true"] and not p.errs, f"{name}: the weeks are kept while My progress is in use, 8 weeks from the start screen", f"{c} {p.errs[:2]}"); p.context.close()
    part("the page", page)
    def states():
        p = go(weeks=0); a = [p.is_visible("#rp-new"), p.is_visible("#insights-r")]; p.context.close()
        p = go(weeks=2, rated=[]); a += [p.inner_text("#in-rating .in-sb"), p.inner_text("#in-gained .in-sb"), len(says(p, "played")), len(p.errs)]; p.context.close()
        p = go(weeks=2, fail=True); a += [p.inner_text("#in-rating .in-sb"), len(says(p, "played")), len(p.errs)]; p.context.close()
        many = [(mon - datetime.timedelta(minutes=2300 - i), 600 + i % 7, 600 + (i + 1) % 7) for i in range(2300)]
        p = go(weeks=70, rated=many); a += [len(p.asks), p.inner_text("#in-gained .in-sb"), len(p.errs)]; p.context.close()
        record(a == [True, False, "No rated games yet.", "No rated games yet.", 2, 0, "Couldn’t load your rating. Check you’re online and try again.", 2, 0, 3, "+4 in this time", 0], f"{name}: no games yet, no rated games, the rating not loading, and more than 1,000 rated games", str(a))
    part("no games and errors", states)
    def look():
        geo = """() => { const R = e => e.getBoundingClientRect(), bad = [], sc = document.querySelector('#reports');
            for (const c of document.querySelectorAll('#in-all .in-cd')) { const q = R(c); if (q.right > innerWidth || q.left < 0) bad.push('card ' + c.id); for (const e of c.querySelectorAll('h3,p,button,b,i,.in-x,.in-hn span,.in-gl span')) { const r = R(e); if (r.width && (r.right > q.right + 1 || r.left < q.left - 1)) bad.push(c.id + ' ' + (e.className || e.tagName) + ' ' + e.textContent.slice(0, 20)); } for (const e of c.querySelectorAll('.in-b i,.in-hr i')) if (e.textContent && e.scrollWidth > e.clientWidth + 1) bad.push(c.id + ' in the bar ' + e.textContent);
              const w = [...c.querySelectorAll('.in-b b:not(.no)')].map(R); w.forEach((r, i) => { if (i && r.left < w[i - 1].right - .5 && Math.abs(r.top - w[i - 1].top) < 12) bad.push(c.id + ' numbers touch'); }); }
            for (const b of document.querySelectorAll('#in-wk button')) if (b.scrollWidth > b.clientWidth + 1) bad.push(b.textContent); return [bad, sc.scrollWidth <= sc.clientWidth]; }"""
        up = [(mon - datetime.timedelta(days=7 * i), 1500 if i % 3 else 1200, 1200 if i % 3 else 1500) for i in range(69, -1, -1)]
        for w, h, scheme, font in ((390, 844, "light", None), (390, 844, "dark", None), (360, 740, "dark", None), (320, 568, "light", None), (360, 740, "light", 150), (1366, 900, "light", None)):
            p = go(w, h, scheme, weeks=70, rated=up, font=font); res = []
            for k in (8, 64): p.click(f'#in-wk [data-w="{k}"]'); p.wait_for_timeout(120); res.append(p.evaluate(geo)); p.click("#in-played .in-b >> nth=7"); res.append(p.evaluate(geo))
            p.evaluate("document.querySelector('#reports').scrollTop = 900"); p.wait_for_timeout(100); top = p.evaluate("(() => { const r = document.querySelector('#in-wk').getBoundingClientRect(), e = document.elementFromPoint(r.left + 40, 3); return [Math.round(r.top), !e.closest('.in-cd')]; })()")
            p.evaluate("document.querySelector('#reports').scrollTop = 0"); p.screenshot(path=str(OUT / f"v10.6-insights-{w}-{scheme}{font or ''}.png"))
            record(all(x == [[], True] for x in res) and top == [8, True] and not p.errs, f"{name} ({w}px, {scheme}{', larger text' if font else ''}): everything fits, 8 bars a chart; the weeks stay at the top with nothing above them", f"{res} {top} {p.errs[:2]}"); p.context.close()
    part("the look", look)


def v107_checks(browser, base_url):
    """v10.7: going back from Profile saves it; the start screen's shield stays put when the address bar shrinks"""
    import json
    name = "v10.7"; base = base_url.rsplit("/", 1)[0] + "/"
    def go(w=390, h=844, scheme="light", prof=None, mode="ok", at="", font=None):
        ctx = browser.new_context(viewport={"width": w, "height": h}, color_scheme=scheme, device_scale_factor=2); sent = []; S = {"mode": mode}
        me = dict({"account_type": "pro", "first_name": "Rob", "player_name": "Rob_F", "avatar": "rook-blue", "streak": 5, "streak_last_day": "2099-01-01", "daily_wins": 16, "daily_wins_last_day": "2026-12-01"}, **(prof or {}))
        def sb(r):
            q = r.request
            if "/rest/v1/profiles" in q.url:
                if q.method == "PATCH":
                    m = S["mode"]; b = json.loads(q.post_data or "{}")
                    if m == "offline": return r.abort()
                    if m == "taken": return r.fulfill(status=409, json={"code": "23505", "message": "duplicate key value violates unique constraint"})
                    if m == "30": return r.fulfill(status=400, json={"code": "P0001", "message": "Your player name can only be changed once every 30 days."})
                    if m == "slow": p.wait_for_timeout(700)
                    sent.append(b); me.update(b)
                    return r.fulfill(status=204, body="")
                return r.fulfill(json=[me])
            return r.fulfill(json=[])
        ctx.route("**/stockfish-*", lambda r: r.abort()); ctx.route("**/tablebase.lichess.ovh/**", lambda r: r.abort()); ctx.route("**/*.supabase.co/**", sb)
        ctx.add_init_script("if (!sessionStorage.getItem('v107')) { sessionStorage.setItem('v107', '1'); localStorage.setItem('pe-howto', '1'); localStorage.setItem('pe-name-asked', '1'); localStorage.setItem('pe-auth', JSON.stringify({access_token: 't.e30.x', refresh_token: 'r1', expires_at: 4102444800, email: 't@example.com', id: 'u1'})); }")
        p = ctx.new_page(); p.errs = []; p.sent = sent; p.S = S; p.on("pageerror", lambda e: p.errs.append(str(e)))
        p.goto(base + at); p.wait_for_function("typeof PE !== 'undefined'", timeout=15000); p.wait_for_timeout(900)
        if font: p.add_style_tag(content=f"html{{font-size:{font}%!important}}")
        return p
    def prof(**k):
        p = go(**k); p.click("#acct"); p.wait_for_timeout(500); p.click("#acct-card"); p.wait_for_timeout(300); return p
    def back(p, how="arrow"):
        if how == "arrow": p.click("#pr-x")
        elif how == "swipe": p.evaluate("history.back()")
        else: p.keyboard.press("Escape")
        p.wait_for_timeout(500)
    here = lambda p: "profile" if p.is_visible("#profile") else "account" if p.is_visible("#account") else "start"
    where = lambda p: [here(p), p.evaluate("location.hash"), p.evaluate("(history.state || {}).ac || 0")]
    ACC, PRO = ["account", "#account", 1], ["profile", "#account/profile", 2]
    shot = lambda p, n: p.screenshot(path=str(OUT / f"v10.7-{n}.png"))
    def part(what, fn):
        try: fn()
        except Exception as e: record(False, f"{name}: {what} stopped with an error", " ".join(str(e).split())[:400])
    def end(p): e = p.errs[:2]; p.context.close(); return e
    def saves():
        for how in ("arrow", "swipe", "escape"):
            p = prof(); back(p, how); a = [where(p) == ACC, p.sent == []]
            p.click("#acct-card"); p.wait_for_timeout(300); p.fill("#prof-first", "Robert"); p.click('#av-pieces [data-piece="knight"]'); p.click("#av-sel"); p.click('#av-cols [data-colour="turquoise-4"]'); back(p, how)
            a += [where(p) == ACC, p.sent == [{"first_name": "Robert", "avatar": "knight-turquoise-4"}], p.inner_text("#acct-card-n") == "Rob_F (Robert)", p.is_visible("#pr-ask")]
            p.click("#ac-x"); p.wait_for_timeout(500); a += [where(p) == ["start", "", 0], "Robert" in p.inner_text("#st-hello"), p.evaluate("document.querySelector('#acct').dataset.shows")]
            record(a == [True, True, True, True, True, False, True, True, "av:knight-turquoise-4"] and not p.errs, f"{name} ({how}): going back from Profile saves what changed, and only goes back when nothing did", f"{a} {p.sent} {end(p)}")
        p = prof(); p.fill("#prof-first", "Al"); p.click("#prof-save"); p.wait_for_timeout(400); m = p.inner_text("#prof-msg"); back(p); record(m == "Profile saved." and where(p) == ACC and p.sent == [{"first_name": "Al"}], f"{name}: Save profile, then back: saved once", f"{m} {p.sent} {end(p)}")
        p = prof(mode="slow"); p.fill("#prof-first", "Al"); p.evaluate("for (let i = 0; i < 2; i++) document.querySelector('#pr-x').click()"); p.wait_for_timeout(1500); record(where(p) == ACC and p.sent == [{"first_name": "Al"}], f"{name}: the arrow tapped twice quickly saves once and goes back one step", f"{where(p)} {p.sent} {end(p)}")
    part("going back saves", saves)
    def asks():
        for how in ("arrow", "swipe"):
            a = []
            for ans in ("#pr-ask-y", "#pr-ask-n"):
                p = prof(); p.fill("#prof-first", "Al"); p.fill("#prof-public", "Knight_Rider"); back(p, how); a += [p.is_visible("#pr-ask"), p.inner_text("#pr-ask-h"), p.inner_text("#pr-ask-n"), where(p) == PRO, len(p.sent)]
                p.click(ans); p.wait_for_timeout(500); a += [where(p) == ACC, p.sent[0], p.inner_text("#acct-card-n")]; e = end(p)
            q = [True, "Change your public name to Knight_Rider?", "Keep Rob_F", True, 0, True]
            record(a == q + [{"first_name": "Al", "player_name": "Knight_Rider"}, "Knight_Rider (Al)"] + q + [{"first_name": "Al"}, "Rob_F (Al)"] and not e, f"{name} ({how}): a different public name is asked about first; the other changes save either way", f"{a} {e}")
        p = prof(); p.fill("#prof-public", "Knight_Rider"); a = []
        for how in ("escape", "swipe"): back(p); a.append(p.is_visible("#pr-ask")); back(p, how); a += [p.is_visible("#pr-ask"), where(p) == PRO, p.input_value("#prof-public")]
        back(p); p.mouse.click(10, 830); p.wait_for_timeout(200); a += [p.is_visible("#pr-ask"), p.sent]; record(a == [True, False, True, "Knight_Rider"] * 2 + [False, []], f"{name}: Escape, Back or a tap outside closes the question and stays on Profile", f"{a} {end(p)}")
        p = prof(prof={"player_name": None}); p.fill("#prof-public", "Knight_Rider"); back(p); a = [where(p) == ACC, p.sent]; e = end(p); p = prof(); p.fill("#prof-public", ""); back(p); a += [where(p) == ACC, p.sent]; record(a == [True, [{"player_name": "Knight_Rider"}]] + [True, [{"player_name": None}]], f"{name}: no question for a first public name, or taking it off", f"{a} {e} {end(p)}")
        for w, h, scheme, font in ((320, 568, "light", None), (390, 844, "light", None), (390, 844, "dark", None), (390, 844, "light", 150), (1366, 900, "light", None)):
            p = prof(w=w, h=h, scheme=scheme, font=font, prof={"player_name": "WWWWWWWWWWWWWWWWWWWW"}); p.fill("#prof-public", "MMMMMMMMMMMMMMMMMMMM"); back(p); shot(p, f"ask-{w}-{scheme}-{font or 100}")
            ok = p.evaluate("(() => { const b = document.querySelector('#pr-ask .ed-dnote-in'), r = b.getBoundingClientRect(); return b.scrollWidth <= b.clientWidth && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && [...b.querySelectorAll('button')].every(x => x.scrollWidth <= x.clientWidth && x.getBoundingClientRect().height >= 44); })()"); record(ok, f"{name} ({w}px, {scheme}, text {font or 100}%): the question fits with the longest names", str(end(p)))
    part("the public name question", asks)
    def fails():
        for mode, word in (("taken", "taken"), ("30", "30 days"), ("offline", "online"), ("short", "3–20")):
            for how in ("arrow", "swipe"):
                p = prof(mode=mode, prof={"player_name": None}); p.fill("#prof-public", "Al" if mode == "short" else "Knight_Rider"); back(p, how); m = p.inner_text("#prof-msg")
                a = [where(p) == PRO, word in m and "back again" in m, p.input_value("#prof-public") != ""]; shot(p, f"fail-{mode}"); back(p, how); a += [where(p) == ACC, p.sent == []]
                p.click("#acct-card"); p.wait_for_timeout(300); a.append(p.input_value("#prof-public")); record(a == [True, True, True, True, True, ""], f"{name} ({mode}, {how}): it can't save, so it stays and says why; back again leaves without saving", f"{a} {m!r} {end(p)}")
        p = prof(mode="offline"); p.fill("#prof-first", "Al"); back(p); p.S["mode"] = "ok"; p.fill("#prof-first", "Ali"); back(p); record(where(p) == ACC and p.sent == [{"first_name": "Ali"}], f"{name}: after a failed save, another change is saved by going back", f"{where(p)} {p.sent} {end(p)}")
        p = prof(); p.fill("#prof-first", "Al"); p.evaluate("document.querySelector('#acct-signout').click()"); p.wait_for_timeout(500); a = [p.is_visible("#profile"), p.sent, p.is_visible("#pr-ask")]; record(a == [False, [], False], f"{name}: signing out with unsaved changes saves nothing", f"{a} {end(p)}")
        p = go(at="#account/profile"); p.fill("#prof-first", "Al"); back(p); record(here(p) == "account" and p.sent == [{"first_name": "Al"}], f"{name}: opened at its own address, back saves and shows the menu", f"{where(p)} {p.sent} {end(p)}")
    part("when it can't save", fails)
    def shield():
        # The test browser has no address bar that shrinks: the start screen is made 60px taller instead, as Safari does
        top = "['#st-sh svg', '#st-play', '#st-week'].map(s => Math.round(document.querySelector(s).getBoundingClientRect().top))"
        for w, h in ((390, 844), (390, 664), (375, 667), (320, 568), (844, 390), (1366, 900)):
            p = go(w=w, h=h); a = p.evaluate(top); gap = p.evaluate("innerHeight - document.querySelector('#st-sh svg').getBoundingClientRect().bottom"); p.add_style_tag(content="#start{bottom:-60px!important}"); b = p.evaluate(top); tall = p.evaluate("document.querySelector('#start').clientHeight - innerHeight")
            record(a == b and tall == 60, f"{name} ({w}x{h}): the shield stays where it is when the address bar shrinks", f"{a} {b} {tall} {gap} {end(p)}")
    part("the shield", shield)


def v108_checks(browser, base_url):
    """v10.8: Hold the draw. The tablebase is stood in for in the page: every position is a draw, except that White is lost with the
    king on the h-file, and the starts in WON are won"""
    import datetime
    import json
    import urllib.parse
    name = "v10.8"; base = base_url.rsplit("/", 1)[0] + "/"
    RR, KP = "8/8/4k3/8/r7/8/6K1/3R4 w - - 0 1", "8/8/8/4k3/8/8/4P3/6K1 w - - 0 1"   # 4 pieces, 3 pieces
    SEVEN, EIGHT = "8/5p2/4k1p1/8/r7/6P1/6K1/3R4 w - - 0 1", "8/5p2/4k1p1/8/r7/6P1/5PK1/3R4 w - - 0 1"
    TB = """(() => { const real = window.fetch, side = f => f.split(' ')[1];
      const cat = f => { const c = new Chess(f); let v = 'draw';
        const kh = f.split(' ')[0].split('/').some(r => { let n = 0; for (const ch of r) { if (/\\d/.test(ch)) n += +ch; else { n++; if (ch === 'K' && n === 8) return true; } } return false; });
        if (window.TBWON) v = side(f) === 'w' ? 'win' : 'loss'; else if (kh) v = side(f) === 'w' ? 'loss' : 'win';
        return v; };
      window.TBASKS = 0;
      window.fetch = (u, o) => { const s = String(u && u.url || u); if (!s.includes('tablebase.lichess')) return real(u, o);
        if (window.TBOFF) return Promise.reject(new TypeError('offline'));
        window.TBASKS++; const f = decodeURIComponent(s.split('fen=')[1]).replace(/_/g, ' '), c = new Chess(f);
        const rank = {loss: 0, draw: 1, win: 2};
        const moves = c.moves({verbose: true}).map(m => { c.move(m); const k = cat(c.fen()); c.undo(); return {uci: m.from + m.to + (m.promotion || ''), san: m.san, category: k}; }).sort((a, b) => rank[a.category] - rank[b.category]);
        return Promise.resolve(new Response(JSON.stringify({category: cat(f), dtm: null, moves}), {status: 200, headers: {'Content-Type': 'application/json'}})); }; })()"""
    def go(fen=None, w=390, h=844, scheme="light", signed=False, pos=None, won=False, off=False, rows=None, font=None, prog=None, keep=False):
        ctx = browser.new_context(viewport={"width": w, "height": h}, color_scheme=scheme, device_scale_factor=2); sent = []
        def sb(r):
            u = r.request.url
            if "/rpc/record_try" in u: sent.append(json.loads(r.request.post_data)); return r.fulfill(json={})
            if "/rpc/shared_position" in u and pos: return r.fulfill(json=[pos])
            if "/rpc/my_progress" in u: return r.fulfill(json=prog or [])
            if "/rest/v1/results" in u: return r.fulfill(json=rows or [])
            if "/rest/v1/profiles" in u: return r.fulfill(json=[{"account_type": "free", "first_name": "Rob", "rating": 900, "rated_games": 30}])
            return r.fulfill(json=[])
        ctx.route("**/stockfish-*", lambda r: r.abort()); ctx.route("**/*.supabase.co/**", sb)
        ctx.add_init_script("localStorage.setItem('pe-howto', '1'); localStorage.setItem('pe-name-asked', '1');" + ("localStorage.setItem('pe-auth', JSON.stringify({access_token: 't.e30.x', refresh_token: 'r1', expires_at: 4102444800, email: 't@example.com', id: 'u1'}));" if signed else "")
                            + f"window.TBWON = {json.dumps(won)}; window.TBOFF = {json.dumps(off)};" + TB)
        p = ctx.new_page(); p.errs = []; p.sent = sent; p.on("pageerror", lambda e: p.errs.append(str(e)))
        p.goto(base + (("?p=" + pos["id"]) if pos else "?fen=" + urllib.parse.quote(fen.replace(" ", "_")) if fen else "")); p.wait_for_function("typeof PE !== 'undefined'", timeout=15000); p.wait_for_timeout(1300)
        if font: p.add_style_tag(content=f"html{{font-size:{font}%!important}}")
        if not keep and p.is_visible("#hold-x"): p.click("#hold-x")   # v10.9: the message is a box
        return p
    def end(p): e = p.errs[:2]; p.context.close(); return e
    G = lambda p, x: p.evaluate("(() => { const G = PE.G; return " + x + "; })()")
    st = lambda p: p.inner_text("#status").strip()
    def mv(p, a, b, wait=True):
        n = G(p, "G.fens.length"); p.click(f'#board [data-sq="{a}"]'); p.click(f'#board [data-sq="{b}"]')
        if wait: p.wait_for_function(f"PE.G.held || PE.G.chess.game_over() || (PE.G.fens.length >= {n + 2} && !PE.G.busy)", timeout=20000)
    # a move that keeps the draw: no capture, no king to the h-file, nothing left to be taken, not a position seen before
    SAFE = """(() => { const G = PE.G, c = new Chess(G.chess.fen()), k = f => f.split(' ').slice(0, 4).join(' '), had = new Set(G.fens.map(k));
      const ok = c.moves({verbose: true}).filter(m => { if (m.captured || m.promotion || (m.piece === 'k' && m.to[0] === 'h')) return false; c.move(m); const f = k(c.fen()), bad = c.game_over() || c.moves({verbose: true}).some(x => x.captured); c.undo(); return !bad && !had.has(f); });
      const m = ok.find(x => x.piece === 'k' && !'gh'.includes(x.to[0])) || ok[0]; return m ? [m.from, m.to] : null; })()"""
    def play(p, n):
        for _ in range(n):
            m = p.evaluate(SAFE)
            if not m or G(p, "G.chess.game_over()"): return
            mv(p, *m)
    shot = lambda p, n: p.screenshot(path=str(OUT / f"v10.8-{n}.png"))
    def part(what, fn):
        try: fn()
        except Exception as e: record(False, f"{name}: {what} stopped with an error", " ".join(str(e).split())[:400])
    MSG = "Your aim is to last 15 moves or finish the game with a draw."
    def starts():
        for what, k, yes in (("3 pieces", dict(fen=KP), True), ("4 pieces", dict(fen=RR), True), ("7 pieces", dict(fen=SEVEN), True), ("8 pieces", dict(fen=EIGHT), False), ("a won start", dict(fen=RR, won=True), False), ("no tablebase", dict(fen=RR, off=True), False),
                             ("a training position", dict(pos={"id": "T1234567", "fen": RR, "title": "Rooks"}), True), ("a daily", dict(pos={"id": "D1234567", "fen": RR, "title": "Rooks"}), False)):
            p = go(**k, keep=True); a = [G(p, "G.fen0.split(' ')[0]") == (k.get("fen") or RR).split(" ")[0], G(p, "!!G.hold"), p.is_visible("#hold-box"), st(p)]
            if yes: a.append(p.inner_text("#hold-p"))
            record(a == ([True, True, True, "Hold the draw · 15 to go", MSG] if yes else [True, False, False, "First try today: Your move"]) and not p.errs, f"{name}: {what}: " + ("a draw to hold" if yes else "a normal game"), f"{a} {end(p)}")
        for w, h, scheme, font in ((320, 568, "light", None), (390, 844, "light", None), (390, 844, "dark", None), (390, 844, "light", 130), (1366, 900, "light", None)):
            p = go(fen=RR, w=w, h=h, scheme=scheme, font=font, keep=True); b = "(s => { const r = document.querySelector(s).getBoundingClientRect(); return [r.top, r.left, r.right, r.bottom].map(Math.round); })"
            shot(p, f"start-{w}-{scheme}-{font or 100}"); B = lambda s: p.evaluate(b + f"('{s}')"); one, bd, x = B("#hold-box .ed-dnote-in"), B("#board"), B("#hold-x"); p.click("#hold-x"); p.wait_for_timeout(100); two = B("#board"); shut = not p.is_visible("#hold-box"); mv(p, "g2", "f2")
            shot(p, f"count-{w}-{scheme}-{font or 100}")
            record(one[1] >= 0 and one[2] <= w and one[0] >= 0 and one[3] <= h and x[3] <= one[3] and x[3] - x[0] >= 44 and bd == two and shut and st(p).startswith("Hold the draw · 14 to go"), f"{name}: {w}px {scheme} {font or 100}%: the message box fits, and the board doesn't move when it closes", f"{one} {x} {bd} {two} {shut} {st(p)} {end(p)}")
    part("how it starts", starts)
    def holds():
        p = go(signed=True, pos={"id": "T1234567", "fen": RR, "title": "Rooks"}); seen = []
        play(p, 14); seen = [st(p), G(p, "G.chess.game_over()"), G(p, "new Set(G.fens.map(f => f.split(' ').slice(0, 4).join(' '))).size === G.fens.length")]
        play(p, 1); p.wait_for_timeout(3500); shot(p, "held")
        a = seen + [G(p, "G.holdDone"), G(p, "G.fens.length"), p.is_visible("#end"), p.inner_text("#endt"), p.inner_text("#endd"), p.inner_text("#plusn"), p.evaluate("PE.shareText().split('\\r\\n')[0]")]
        s = p.sent[-1] if p.sent else {}; pgn = (s.get("p_game") or {}).get("pgn", "")
        a += [len(p.sent), s.get("p_result"), s.get("p_score"), "p_moves" in s, "p_seconds" in s, '[Goal "Hold"]' in pgn, '[Termination "Draw held"]' in pgn, '[Result "1/2-1/2"]' in pgn, '[Moves "15"]' in pgn]
        record(a == ["Hold the draw · 1 to go", False, True, True, 30, True, "Draw held 1st try", "15 moves", "100", "Can you hold this position?", 1, "win", 100, False, False, True, True, True, True] and not p.errs, f"{name}: still a draw after the 15th move: held, 100, saved as a win with no time or moves, and Black never repeated a position", f"{a} {end(p)}")
    part("holding for 15 moves", holds)
    def slips():
        p = go(signed=True, pos={"id": "T1234567", "fen": RR, "title": "Rooks"}); mv(p, "g2", "h2"); p.wait_for_timeout(300); a = [p.is_visible("#slip"), p.inner_text("#slip-h"), p.is_visible("#hold-box")]
        p.click("#slip-b"); p.wait_for_timeout(300); a += [st(p), G(p, "G.fens.length")]; mv(p, "g2", "h2"); p.click("#slip-on"); p.wait_for_function("!PE.G.busy && !PE.G.held && PE.G.chess.turn() === 'w'", timeout=20000); p.wait_for_timeout(300); a += [st(p)]
        record(a == [True, "Oops loss… game paused", False, "Hold the draw · 15 to go", 1, "First try today: Your move"], f"{name}: losing the draw shows the Oops box; Takeback puts the count back; Play on in a lost position has no count", f"{a}")
        # Still lost at the 15th move: the game goes on
        p.evaluate("(() => { const c = PE.G.chess, o = c.history; c.history = x => { const h = o.call(c, x); return x && x.verbose ? h.concat(Array(30).fill({color: 'w', from: 'a1', to: 'a1'})) : h; }; })()")
        m = p.evaluate("(() => { const m = PE.G.chess.moves({verbose: true}).find(m => m.piece === 'k' && m.to[0] === 'h' && !m.captured) || PE.G.chess.moves({verbose: true}).find(m => m.piece === 'r' && !m.captured); return [m.from, m.to]; })()")
        p.click(f'#board [data-sq="{m[0]}"]'); p.click(f'#board [data-sq="{m[1]}"]'); p.wait_for_timeout(3000); record(not G(p, "!!G.holdDone"), f"{name}: lasting 15 moves in a lost position doesn't hold it", f"{m} {end(p)}")
        # The 15th move itself loses the draw
        p = go(fen=RR); play(p, 14); k = G(p, "(() => { for (const f of 'abcdefgh') for (let r = 1; r < 9; r++) { const x = G.chess.get(f + r); if (x && x.type === 'k' && x.color === 'w') return f + r; } })()")
        a = [G(p, "G.hold"), G(p, "G.chess.game_over()"), st(p)]; record(a == [True, False, "Hold the draw · 1 to go"], f"{name}: 14 moves aren't enough", f"{a} {k} {end(p)}")
        # Left part-way while level: a draw, not held
        p = go(signed=True, pos={"id": "T1234567", "fen": RR, "title": "Rooks"}); mv(p, "g2", "f2"); p.click("#home"); p.wait_for_timeout(400); w = p.inner_text("#rsc .sl-s"); p.click("#rsc-y"); p.wait_for_timeout(1200); s = p.sent[-1] if p.sent else {}
        a = [w, s.get("p_result"), s.get("p_score"), '[Termination "Restarted"]' in (s.get("p_game") or {}).get("pgn", "")]; record(a == ["It counts as a draw.", "draw", 0, True] and not p.errs, f"{name}: leaving part-way while level is a draw, not a hold", f"{a} {end(p)}")
    part("losing the draw and leaving", slips)
    def early():
        # Not enough pieces: White takes the last pawn. Stalemate: Black's move. Repetition: White's
        p = go(signed=True, pos={"id": "T1234567", "fen": "8/8/8/8/8/2k5/6p1/6K1 w - - 0 1", "title": "Pawn"}); p.click('#board [data-sq="g1"]'); p.click('#board [data-sq="g2"]'); p.wait_for_timeout(3000); s = p.sent[-1] if p.sent else {}
        a = [p.inner_text("#endt"), p.inner_text("#endd"), s.get("p_result"), s.get("p_score"), '[Termination "Insufficient material"]' in (s.get("p_game") or {}).get("pgn", "")]
        record(a == ["Draw held 1st try", "Insufficient material", "win", 100, True] and not p.errs, f"{name}: a draw before the 15 moves is held too", f"{a} {end(p)}")
        # A normal game that ends in a draw is still a draw
        p = go(signed=True, won=True, pos={"id": "T1234567", "fen": "8/8/8/8/8/2k5/6p1/6K1 w - - 0 1", "title": "Pawn"}); p.click('#board [data-sq="g1"]'); p.click('#board [data-sq="g2"]'); p.wait_for_timeout(3000); s = p.sent[-1] if p.sent else {}
        a = [p.inner_text("#endt"), s.get("p_result"), "[Goal" in (s.get("p_game") or {}).get("pgn", "")]; record(a == ["Draw 1st try", "draw", False], f"{name}: a draw in a game that started as a win is a draw", f"{a} {end(p)}")
    part("an early draw", early)
    def black():
        p = go(fen=RR)
        a = p.evaluate("""(async () => { const T = await import('./js/tablebase.js'), M = (u, c) => ({uci: u, category: c}), E = PE.Engine, was = E.play, out = [];
          const j = (men, category, moves, dtm) => ({men, category, dtm: dtm || null, moves});
          out.push(T.tbKeep(j(4, 'draw', [M('a', 'draw'), M('b', 'draw'), M('c', 'win')])), T.tbKeep(j(4, 'loss', [M('a', 'win'), M('b', 'win')], -20)), T.tbKeep(j(5, 'cursed-win', [M('a', 'blessed-loss'), M('b', 'draw')], 90)), T.tbKeep(j(7, 'draw', [M('a', 'draw'), M('b', 'draw')])));
          const f = '8/8/8/8/k7/8/r7/5K1R b - - 0 1'; let only = null; E.play = (x, e, o) => { only = o; return Promise.resolve(o[0]); };
          const c = new Chess(f), all = c.moves({verbose: true}), after = m => { c.move(m); const z = c.fen(); c.undo(); return z; };
          await T.enginePlay(f, Infinity); const n = only.length; await T.enginePlay(f, Infinity, [f, after(all[0])]); const m = only.length, gone = !only.includes(all[0].from + all[0].to);
          await T.enginePlay(f, Infinity, all.map(after)); const back = only.length; E.play = was; out.push(n - m, gone, back === n); return out; })()""")
        record(a == [["a", "b"], None, None, ["a", "b"], 1, True, True] and not p.errs, f"{name}: Black picks from every move that keeps a draw with 5 pieces or fewer too, and leaves out one that repeats unless they all do", f"{a} {end(p)}")
    part("Black's moves", black)
    def reports():
        now = datetime.datetime.now(datetime.timezone.utc); n = [0]
        def g(res, how, goal=False, moves=15):
            n[0] += 1; return {"try": n[0], "played_at": (now - datetime.timedelta(seconds=n[0])).strftime("%Y-%m-%dT%H:%M:%SZ"), "result": res, "termination": how, "pgn": f'[Result "{res}"]\n[FEN "{RR}"]\n[PlusRating "90"]\n[Moves "{moves}"]\n' + ('[Goal "Hold"]\n' if goal else "") + f"\n1. Kf2 {res}"}
        def row(i, title, wins, *gs): return {"day": now.strftime("%Y-%m-%d"), "position_id": i, "strength": "2200", "wins": wins, "best_score": 90, "fastest_win_secs": None, "games": list(gs), "positions": {"title": title, "difficulty": "beginner", "fen": RR, "endgame_category": "rook", "is_mine": False}}
        rows = [row("T0000001", "Held", 1, g("1/2-1/2", "Draw held", True)), row("T0000002", "Stale", 1, g("1/2-1/2", "Stalemate", True)), row("T0000003", "Left", 0, g("1/2-1/2", "Restarted", True)), row("T0000004", "Won", 2, g("1-0", "Checkmate", True), g("1/2-1/2", "Draw held", True)),
                row("T0000005", "Drawn", 0, g("1/2-1/2", "Stalemate")), row("T0000006", "Starred", 4, g("1/2-1/2", "Draw held", True))]
        for scheme in ("light", "dark"):
            p = go(signed=True, rows=rows, scheme=scheme, prog=[{"position_id": "T0000006", "tries": 4, "wins": 4, "wins_in_row": 4}]); p.click("#st-rep") if p.query_selector("#st-rep") else p.evaluate("location.hash = '#my-games'"); p.wait_for_timeout(1500)
            icon = "[...document.querySelectorAll('#reports [data-er]')].filter(x => x.offsetParent).map(x => { const i = x.querySelector('.ic, .prog'); return [(x.querySelector('.crs-tt') || {}).textContent, i.classList.contains('prog') ? 'star' : i.className]; })"
            ends = dict(map(tuple, p.evaluate(icon))); shot(p, f"endgames-{scheme}")
            p.click('#er-tab [data-er="T0000004"]'); p.wait_for_timeout(200); shot(p, f"games-{scheme}")
            ls = p.evaluate("[...document.querySelectorAll('#er-tab .gl')].map(x => [x.querySelector('.nm').textContent, x.querySelector('.ic').className])"); p.click('#er-tab [data-er="T0000005"]'); p.click('#er-tab [data-er="T0000004"]'); p.wait_for_timeout(100)
            want = [["Won · Checkmate", "ic win"], ["Held · 15 moves", "ic held"]]
            col = p.evaluate("(() => { const s = getComputedStyle(document.querySelector('#er-tab .gl .ic.held')), w = getComputedStyle(document.querySelector('#er-tab .gl .ic.win')), d = getComputedStyle(document.querySelector('#er-tab .crs-row .ic.draw')); return [s.color === w.color, s.backgroundColor === d.backgroundColor]; })()")
            record(ends == {"Held": "ic held", "Stale": "ic held", "Left": "ic draw", "Won": "ic win", "Drawn": "ic draw", "Starred": "star"} and ls == want and col == [True, True] and not p.errs, f"{name} ({scheme}): My progress shows a held draw as the green cup on yellow, under Won; a win and the star come first", f"{ends} {ls} {col} {end(p)}")
    part("My progress", reports)


def v109_checks(browser, base_url):
    """v10.9: Hold the draw's box, the Courses box from the admin list with a course's positions in order, the richer tip guide, Great work…, Mine's blue"""
    import json
    import urllib.parse
    name = "v10.9"; base = base_url.rsplit("/", 1)[0] + "/"
    RR = "8/8/4k3/8/r7/8/6K1/3R4 w - - 0 1"
    AUTH = "localStorage.setItem('pe-howto', '1'); localStorage.setItem('pe-name-asked', '1'); localStorage.setItem('pe-auth', JSON.stringify({access_token: 't.e30.x', refresh_token: 'r1', expires_at: 4102444800, email: 't@example.com', id: 'u1'}));"
    shot = lambda p, n: p.screenshot(path=str(OUT / f"v10.9-{n}.png"))
    def part(what, fn):
        try: fn()
        except Exception as e: record(False, f"{name}: {what} stopped with an error", " ".join(str(e).split())[:400])
    def end(p): e = p.errs[:2]; p.context.close(); return e
    def new(w=390, h=844, scheme="light", route=None, init=""):
        ctx = browser.new_context(viewport={"width": w, "height": h}, color_scheme=scheme, device_scale_factor=2)
        ctx.route("**/stockfish-*", lambda r: r.abort()); ctx.route("**/*.supabase.co/**", route or (lambda r: r.fulfill(json=[])))
        ctx.add_init_script(init); p = ctx.new_page(); p.errs = []; p.on("pageerror", lambda e: p.errs.append(str(e))); return p
    # the tablebase says draw, after TBWAIT ms
    TB = """(() => { const real = window.fetch; window.TBWAIT = window.TBWAIT || 0;
      window.fetch = (u, o) => { const s = String(u && u.url || u); if (!s.includes('tablebase.lichess')) return real(u, o);
        const c = new Chess(decodeURIComponent(s.split('fen=')[1]).replace(/_/g, ' ')), moves = c.moves({verbose: true}).map(m => ({uci: m.from + m.to + (m.promotion || ''), san: m.san, category: 'draw'}));
        return new Promise(ok => setTimeout(() => ok(new Response(JSON.stringify({category: 'draw', dtm: null, moves}), {status: 200, headers: {'Content-Type': 'application/json'}})), window.TBWAIT)); }; })()"""
    def box():
        def go(wait=0):
            p = new(init="localStorage.setItem('pe-howto', '1');" + f"window.TBWAIT = {wait};" + TB); p.goto(base + "?fen=" + urllib.parse.quote(RR.replace(" ", "_"))); p.wait_for_function("typeof PE !== 'undefined'", timeout=15000); return p
        up = lambda p: p.is_visible("#hold-box")
        p = go(); p.wait_for_selector("#hold-box:not([hidden])", timeout=5000); shot(p, "hold-box"); a = [p.inner_text("#hold-h"), p.inner_text("#hold-p"), p.evaluate("!!document.activeElement.closest('#hold-box')")]
        p.keyboard.press("Tab"); a.append(p.evaluate("document.activeElement.id")); p.keyboard.press("Tab"); a.append(p.evaluate("document.activeElement.id")); p.keyboard.press("Escape"); a += [up(p), p.is_visible("#board"), p.evaluate("PE.G.chess.history().length")]
        p.wait_for_timeout(700); a.append(up(p)); p.evaluate("import('./js/state.js').then(m => m.loadFen(PE.G.fen0))"); p.wait_for_timeout(700); a.append(up(p)); p.mouse.click(12, 60); a.append(up(p))
        record(a == ["Hold the draw", "Your aim is to last 15 moves or finish the game with a draw.", True, "hold-x", "hold-x", False, True, 0, False, True, False], f"{name}: Hold the draw's box: focus stays in it; Escape and a tap outside close it, once a game; the next game shows it again", f"{a} {end(p)}")
        p = go(1500); p.wait_for_timeout(300); p.click('#board [data-sq="g2"]'); p.click('#board [data-sq="f2"]'); p.wait_for_timeout(2500); a = [up(p), p.evaluate("!!PE.G.hold")]
        record(a == [False, True], f"{name}: a move made before the tablebase answers: no box, still a draw to hold", f"{a} {end(p)}")
        p = go(2300); p.wait_for_timeout(900); p.evaluate("document.querySelector('#start').classList.remove('gone')"); p.wait_for_timeout(2600); a = [up(p), p.is_visible('#start'), p.evaluate('!!PE.G.hold')]; p.evaluate("document.querySelector('#start').classList.add('gone')"); p.wait_for_timeout(700); a.append(up(p))
        p2 = go(2300); p2.wait_for_timeout(1000); p2.evaluate("PE.G.flipping = true"); p2.wait_for_timeout(2400); a += [up(p2), p2.evaluate("!!PE.G.hold")]; p2.evaluate("PE.G.flipping = false"); p2.wait_for_timeout(500); a.append(up(p2)); p2.context.close()
        record(a == [False, True, True, True, False, True, True], f"{name}: the box never comes over another screen; it waits for the board", f"{a} {end(p)}")
    part("the box", box)
    def admin():
        def pos(i, title, course="c1", place=None, status="confirmed", fen=None): return {"id": f"T000000{i}", "fen": fen or f"8/8/4k3/8/8/8/{i}P{7 - i}/4K3 w - - 0 1".replace("/0P", "/P").replace("P0/", "P/"), "title": title, "status": status, "training_course": course, "course_place": place, "difficulty": "beginner", "created_at": f"2026-12-0{i}T00:00:00Z", "endgame_category": "pawn"}
        def go(w=390, scheme="light", fail=False, places=False):
            P = [pos(1, "One", place=3 if places else None), pos(2, "Two", place=1 if places else None), pos(3, "Three", place=2 if places else None), pos(4, "Four", status="provisional"), pos(5, "Five", course="c2")]
            W = {1: 3.0, 2: 2.5, 3: 4.0}; calls = []; st = {"fail": fail}
            def sb(r):
                u = r.request.url
                if "/rpc/admin_order_course" in u: calls.append(json.loads(r.request.post_data)); return r.fulfill(status=500 if st["fail"] else 200, json={"message": "no"} if st["fail"] else 3)
                if "/training_courses" in u and r.request.method == "PATCH": return r.fulfill(json=[{"id": "c1", **json.loads(r.request.post_data)}])
                if "/training_courses" in u and r.request.method == "POST": return r.fulfill(json=[json.loads(r.request.post_data)])
                if "/training_courses" in u: return r.fulfill(json=[{"id": "c1", "name": "Pawn endings", "description": "", "status": "live"}, {"id": "c2", "name": "Rooks", "description": "", "status": "development"}])
                if "/position_ratings" in u: return r.fulfill(json=[{"position_id": f"T000000{i}", "overall_difficulty": 2, "weighted": x, "checks": {}, "fen": P[i - 1]["fen"]} for i, x in W.items()])
                if "/rpc/admin_player_courses" in u: return r.fulfill(json=[])
                if "/profiles" in u: return r.fulfill(json=[{"account_type": "admin"}])
                if "/rest/v1/positions" in u and "or=" in u: return r.fulfill(json=P)
                return r.fulfill(json=[])
            p = new(w, 844, scheme, sb, AUTH); p.calls = calls; p.st = st; p.goto(base + "admin.html"); p.wait_for_selector("#ad-in:not([hidden])", timeout=15000); p.wait_for_timeout(300); return p
        names = lambda p: p.eval_on_selector_all(".cr-ps li .cr-nm", "e => e.map(x => x.textContent.trim())")
        ids = lambda *n: [f"T000000{i}" for i in n]
        for w, scheme in ((390, "light"), (320, "dark")):
            p = go(w, scheme); a = [p.inner_text("#crs-top"), p.evaluate("(() => { const b = document.querySelector('#crs-top').getBoundingClientRect(), h = document.querySelector('.ad-top .gear').getBoundingClientRect(); return document.documentElement.scrollWidth <= innerWidth && (b.right <= h.left || b.top >= h.bottom); })()")]; shot(p, f"admin-top-{w}"); p.click("#crs-top"); shot(p, f"courses-{w}")
            p.click("#pcx-open"); p.wait_for_timeout(200); a.append(p.evaluate("(() => { const r = document.querySelector('#pcx-x').getBoundingClientRect(); return !!document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2).closest('#pcx-x'); })()")); p.keyboard.press("Escape"); a += [p.is_visible("#pcx-o"), p.is_visible("#crs-o")]
            p.click('[data-ed="c1"]'); a += [names(p), p.is_disabled("#cr-sort"), p.evaluate("(() => { const s = document.querySelector('#crs-o .sh'); return s.scrollWidth <= s.clientWidth; })()")]; shot(p, f"order-{w}")
            record(a == ["Add/edit course", True, True, False, True, ["1. Two", "2. One", "3. Three", "4. Four Position to confirm"], True, True] and not p.errs, f"{name}: admin at {w}px, {scheme}: Add/edit course at the top, Player courses in it, a course's positions easiest first", f"{a} {end(p)}")
        p = go(); p.click("#crs-top"); p.click('[data-ed="c1"]'); p.fill("#cr-name", "Pawns"); p.click('[data-i="3"][data-mv="-1"]'); a = [names(p), p.input_value("#cr-name"), p.evaluate("document.activeElement.getAttribute('aria-label')")]
        p.click('[data-i="2"][data-mv="-1"]'); p.click('[data-i="1"][data-mv="-1"]'); p.wait_for_timeout(500); a += [names(p)[0], p.evaluate("document.activeElement.getAttribute('aria-label')"), p.calls[-1], p.inner_text("#cr-msg"), p.is_disabled("#cr-sort")]
        p.click("#cr-sort"); p.wait_for_timeout(400); a += [names(p)[0], p.calls[-1], p.inner_text("#cr-msg"), p.is_disabled("#cr-sort")]
        record(a == [["1. Two", "2. One", "3. Four Position to confirm", "4. Three"], "Pawns", "Move Four up", "1. Four Position to confirm", "Move Four down", {"p_course": "c1", "p_positions": ids(4, 2, 1, 3)}, "Order saved.", False, "1. Two", {"p_course": "c1", "p_positions": None}, "Back to easiest first.", True] and not p.errs,
               f"{name}: up and down save the order at once, keep a name being typed and the focus; Sort by difficulty puts it back", f"{a}")
        p.st["fail"] = True; p.click('[data-i="0"][data-mv="1"]'); p.wait_for_timeout(500); record(names(p)[0] == "1. Two" and "Couldn’t save" in p.inner_text("#cr-msg"), f"{name}: an order that can't be saved goes back, and says so", f"{names(p)} {end(p)}")
        p = go(places=True); p.click("#crs-top"); p.click('[data-ed="c1"]'); a = [names(p)]; p.click("#cr-cancel"); p.click("#cr-add"); p.fill("#cr-name", "Minor"); p.click("#cr-save"); p.wait_for_timeout(400); p.click("#crs-x"); p.click('#f-type button[data-v="training"]'); a.append("Minor (in development)" in p.eval_on_selector_all("#f-course option", "e => e.map(x => x.textContent)"))
        record(a == [["1. Two", "2. Three", "3. One", "4. Four Position to confirm"], True], f"{name}: a course in Rob's order, with a new position last; a course added from the list is in the filter", f"{a} {end(p)}")
        GUIDE = "(() => { const d = [...document.querySelectorAll('details.more')].find(x => /richer tip/.test(x.textContent)), o = d.nextElementSibling; return [/live preview/i.test(o.textContent), d.open, d.textContent.replace(/\\s+/g, ' ')]; })()"
        WORDS = ["green · your plan, the winning moves", "orange · the opponent’s best try, a threat", "blue · key squares or key zones to highlight", "red · a mistake, squares to avoid", "[board: 8/8/8/8/3kp3/R7/7r/4K3]", "[number: d6 1] a green 1", "[number: a3 1] Your rook’s route"]
        EX = "[board: 8/8/8/8/3kp3/R7/7r/4K3]\n[number: a3 1] Your rook’s route\n[number: b3 2]\n[number: b8 3]\n[number: e4 2 orange]\n[number: d6 1]"
        for w in (390, 320):
            p = go(w); p.goto(base + "admin.html#p=T0000001"); p.wait_for_selector("#tip", timeout=10000); g = p.evaluate(GUIDE); p.click("details.more summary"); p.wait_for_timeout(150); fits = p.evaluate("document.documentElement.scrollWidth <= innerWidth"); p.locator("details.more").first.screenshot(path=str(OUT / f"v10.9-guide-admin-{w}.png"))
            p.fill("#tip", EX); p.wait_for_timeout(400); c = p.inner_text("#tip-c"); key = p.inner_text("#tip-p")
            record(g[:2] == [True, False] and all(x in g[2] for x in WORDS) and fits and "Codes read fine" in c and "Your rook’s route" in key and not p.errs, f"{name}: admin at {w}px: the richer tip guide is above the preview, with Rob's colours and examples that work", f"{g[:2]} {[x for x in WORDS if x not in g[2]]} {fits} {c!r} {end(p)}")
            p = new(w, init=AUTH); p.goto(base); p.wait_for_function("typeof PE !== 'undefined'", timeout=15000); p.wait_for_timeout(600); p.evaluate("(document.querySelector('#start').classList.add('gone'), document.querySelector('#edit').classList.add('show'))"); p.wait_for_timeout(300); g = p.evaluate(GUIDE); p.evaluate("document.querySelector('#edit details.more').open = true"); fits = p.evaluate("(() => { const e = document.querySelector('#edit'); return e.scrollWidth <= e.clientWidth; })()"); p.locator("#edit details.more").screenshot(path=str(OUT / f"v10.9-guide-app-{w}.png"))
            record(g[:2] == [True, False] and all(x in g[2] for x in WORDS) and fits and not p.errs, f"{name}: Set up a position at {w}px: the same guide above the preview", f"{g[:2]} {[x for x in WORDS if x not in g[2]]} {fits} {end(p)}")
    part("admin", admin)
    def looks():
        p = new(); p.goto(base); p.wait_for_function("typeof PE !== 'undefined'", timeout=15000)
        w = p.evaluate("(() => { const d = document.createElement('div'); d.innerHTML = '<div class=\"nx nx-d\"><p>Great work</p></div><button class=\"nx\"><span class=\"nx-t\">T</span></button>'; document.body.append(d); return [getComputedStyle(d.querySelector('p')).fontWeight, getComputedStyle(d.querySelector('.nx-t')).fontWeight]; })()")
        record(w == ["400", "700"], f"{name}: Great work… isn't bold; the next game's title is", f"{w} {end(p)}")
        for scheme in ("light", "dark"):
            p = new(scheme=scheme); p.goto(base); p.wait_for_function("typeof PE !== 'undefined'", timeout=15000)
            c = p.evaluate("""(() => { const s = document.querySelector('#insights-r') || document.createElement('div'); if (!s.id) { s.id = 'insights-r'; document.querySelector('#reports').append(s); }
              const d = document.createElement('div'); s.append(d); const lum = c => { const v = c.match(/[\d.]+/g).slice(0, 3).map(x => { x /= 255; return x <= .03928 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4; }); return .2126 * v[0] + .7152 * v[1] + .0722 * v[2]; };
              const o = {}; for (const k of ['daily', 'training', 'shared', 'mine', 'win']) { const i = document.createElement('i'); i.className = 'in-' + k; d.append(i); const g = getComputedStyle(i), a = lum(g.backgroundColor), b = lum(g.color); o[k] = [g.backgroundColor, (Math.max(a, b) + .05) / (Math.min(a, b) + .05)]; } d.remove(); return o; })()""")
            bg = [c[k][0] for k in ("daily", "training", "shared", "mine", "win")]
            record(len(set(bg)) == 5 and c["mine"][1] >= 4.5, f"{name} ({scheme}): Mine is a blue of its own, not a win's green, and its numbers are easy to read", f"{c} {end(p)}")
    part("the look", looks)


def v1010_checks(browser, base_url):
    """v10.10: one heading for the six panels, drag down to close, the shield's turns, the chevron on Players"""
    import datetime, json
    name = "v10.10"; base = base_url.rsplit("/", 1)[0] + "/"
    AUTH = "localStorage.setItem('pe-howto', '1'); localStorage.setItem('pe-name-asked', '1'); localStorage.setItem('pe-auth', JSON.stringify({access_token: 't.e30.x', refresh_token: 'r1', expires_at: 4102444800, email: 't@example.com', id: 'u1'}));"
    shot = lambda p, n: p.screenshot(path=str(OUT / f"v10.10-{n}.png"))
    def part(what, fn):
        try: fn()
        except Exception as e: record(False, f"{name}: {what} stopped with an error", " ".join(str(e).split())[:400])
    def new(w=390, h=844, scheme="light", route=None, **kw):
        ctx = browser.new_context(viewport={"width": w, "height": h}, color_scheme=scheme, device_scale_factor=2, **kw)
        ctx.route("**/stockfish-*", lambda r: r.abort()); ctx.route("**/*.supabase.co/**", route or (lambda r: r.fulfill(json=[])))
        ctx.add_init_script(AUTH); p = ctx.new_page(); p.errs = []; p.on("pageerror", lambda e: p.errs.append(str(e)))
        p.goto(base); p.wait_for_function("typeof PE !== 'undefined'", timeout=15000); p.wait_for_timeout(500); return p
    LONG = "Rook and pawn against rook now"   # 30 characters, the longest a course's name can be
    # every panel, filled as the app fills it, and the tip
    OPEN = """([id, long]) => { const q = s => document.querySelector(s), rows = n => Array.from({length: n}, (_, i) => `<label class="pc-tick"><input type="checkbox"><span class="pc-tt"><b>Course ${i}</b><span>4 positions</span></span></label>`).join('');
      if (id === 'tipcard') { q('#tip-t').innerHTML = '<p class="tf-p">' + 'Keep checking and bring your queen closer. '.repeat(40) + '</p>'; q('#start').classList.add('gone'); const b = q('#tip-b'); b.disabled = false; b.click(); return; }
      if (id === 'pcadd') { q('#pcadd-sub').textContent = 'Wed 30 Dec 2026 · Intermediate'; q('#pcadd-list').innerHTML = rows(20); q('#pcadd-newbox').hidden = false; }
      if (id === 'pcshare') { q('#pcsh-s').textContent = long; q('#pcsh-box').innerHTML = '<b>Shared by link</b>'; }
      if (id === 'pcbig') { q('#pcbig-t').textContent = 'Wed 30 Dec 2026'; q('#pcbig-s').textContent = 'Daily · Intermediate · position 2 of 4'; }
      if (id === 'pcswap') { q('#pcswap-s').textContent = long + ' for ' + long; q('#pcswap-p').textContent = 'Free players can do one shared course at a time.'; }
      if (id === 'pcask') { q('#pcask-s').textContent = 'With Rob'; q('#pcask-p').textContent = 'Rob made this course.'; }
      const el = q('#' + id); el.hidden = false; el.classList.add('show'); }"""
    IDS = ["tipcard", "pcadd", "pcshare", "pcbig", "pcswap", "pcask"]
    up = lambda p, i: p.is_visible("#" + i)
    def heading():
        LOOK = """id => { const s = document.querySelector('#' + id), c = s.querySelector('.tc-in, .pc-sh'), R = q => c.querySelector(q).getBoundingClientRect(), k = c.getBoundingClientRect(), i = R('.ph-i'), h = R('h2'), x = R('.gear'), g = R('.ph-g'), body = c.querySelector('.ph-b, #tip-t'), t0 = h.top; body.scrollTop = 9999;
          return [Math.round(g.top - k.top) <= 12, i.width === 44 && x.width === 44 && x.height === 44, i.right < h.left && h.left < x.left, Math.abs((i.top + i.bottom) / 2 - (x.top + x.bottom) / 2) < 1, R('h2').top === t0, getComputedStyle(c.querySelector('h2')).fontSize, k.top >= 0 && k.bottom <= innerHeight + 1, body.scrollWidth <= body.clientWidth && c.scrollWidth <= c.clientWidth, x.right <= k.right - 14, c.querySelector('h2').textContent]; }"""
        for w, h, scheme in ((390, 844, "light"), (320, 568, "dark"), (1200, 800, "light")):
            p = new(w, h, scheme); got = {}
            for i in IDS:
                p.evaluate(OPEN, [i, LONG]); p.wait_for_timeout(450); shot(p, f"{i}-{w}"); got[i] = p.evaluate(LOOK, i); p.click(f"#{i} .ph .gear"); p.wait_for_timeout(450); got[i].append(up(p, i))
            want = lambda t: [True] * 5 + ["21.6px"] + [True] * 3 + [t, False]
            record(all(got[i] == want(t) for i, t in zip(IDS, ["Tip", "Add to course", "Share course", "Wed 30 Dec 2026", "Swap courses?", "Share your progress?"])) and not p.errs, f"{name}: at {w}px, {scheme}: the six panels have the same heading, it stays put, and their X closes them", f"{ {k: v for k, v in got.items() if v[:9] != want('')[:9] or v[10]} } {p.errs[:2]}"); p.context.close()
    part("the heading", heading)
    def drag():
        def pull(p, i, dy, dx=0, steps=12, wait=0, at=(60, 30), slow=12):
            r = p.evaluate("i => { const r = document.querySelector('#' + i + ' :is(.tc-in,.pc-sh)').getBoundingClientRect(); return [r.x, r.y, r.height]; }", i); x, y = r[0] + at[0], r[1] + at[1]
            p.mouse.move(x, y); p.mouse.down()
            for n in range(1, steps + 1): p.mouse.move(x + dx * n / steps, y + dy * n / steps); p.wait_for_timeout(slow)
            p.wait_for_timeout(wait); mid = p.evaluate("i => document.querySelector('#' + i + ' :is(.tc-in,.pc-sh)').style.transform", i); p.mouse.up(); p.wait_for_timeout(400); return [mid, up(p, i), p.evaluate("i => document.querySelector('#' + i + ' :is(.tc-in,.pc-sh)').style.transform", i)]
        for rm in ("no-preference", "reduce"):
            p = new(reduced_motion=rm); bad = []
            for i in IDS:
                p.evaluate(OPEN, [i, LONG]); p.wait_for_timeout(450); h = p.evaluate("i => document.querySelector('#' + i + ' :is(.tc-in,.pc-sh)').offsetHeight", i)
                a = pull(p, i, 40, wait=200); b = pull(p, i, -60, wait=200); c = pull(p, i, 5, dx=120, wait=200); d = pull(p, i, h * .3, wait=200)
                if a != ["translateY(40px)", True, ""] or not b[1] or b[0] or not c[1] or c[0] or d[1:] != [False, ""]: bad.append([i, a, b, c, d])
            record(not bad and not p.errs, f"{name}: each panel ({'reduced motion' if rm == 'reduce' else 'usual'}): a short pull springs back, up and sideways do nothing, over a quarter closes it", f"{bad} {p.errs[:2]}")
            p.evaluate(OPEN, ["pcadd", LONG]); a = pull(p, "pcadd", 70, steps=4, slow=5); record(not a[1], f"{name}: a flick closes it ({rm})", str(a))
            p.evaluate(OPEN, ["pcadd", LONG]); p.fill("#pcadd-name", "Club"); a = pull(p, "pcadd", 400, wait=200); p.fill("#pcadd-name", " "); b = pull(p, "pcadd", 400, wait=200)
            record(a[1] and not b[1], f"{name}: a course name typed but not made: it springs back ({rm})", f"{a} {b}")
            p.evaluate(OPEN, ["pcadd", LONG]); a = pull(p, "pcadd", 400, wait=100, at=(60, 200)); x = p.evaluate("(() => { const r = document.querySelector('#pcadd-x').getBoundingClientRect(), k = document.querySelector('#pcadd .pc-sh').getBoundingClientRect(); return [r.x + 20 - k.x, r.y + 20 - k.y]; })()"); b = pull(p, "pcadd", 40, wait=200, at=x); p.click("#pcadd-x"); p.wait_for_timeout(450)
            record(a[1] and a[0] == "" and b[1] and not up(p, "pcadd") and not p.errs, f"{name}: the list doesn't drag it; a pull that starts on the X isn't a tap on it ({rm})", f"{a} {b} {p.errs[:2]}"); p.context.close()
        # with a finger
        p = new(has_touch=True, is_mobile=True); p.evaluate(OPEN, ["tipcard", LONG]); p.wait_for_timeout(200); c = p.context.new_cdp_session(p); y = p.evaluate("document.querySelector('#tipcard .tc-in').getBoundingClientRect().y") + 30
        def touch(dy, y0):
            c.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": 150, "y": y0}]})
            for n in range(1, 11): c.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": 150, "y": y0 + dy * n / 10}]}); p.wait_for_timeout(16)
            c.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []}); p.wait_for_timeout(500)
        touch(-150, y + 400); a = [up(p, "tipcard"), p.evaluate("document.querySelector('#tip-t').scrollTop > 0")]; touch(300, y); a.append(up(p, "tipcard"))
        record(a == [True, True, False] and not p.errs, f"{name}: with a finger: the tip's text scrolls, its heading drags it shut", f"{a} {p.errs[:2]}"); p.context.close()
    part("dragging", drag)
    def tip():
        p = new(); p.evaluate(OPEN, ["tipcard", LONG]); p.wait_for_timeout(450); r = p.evaluate("(() => { const r = document.querySelector('#tipcard .tc-in').getBoundingClientRect(); return [r.x, r.y, r.bottom]; })()"); a = []
        for y in (r[1] + 30, r[1] + 200, r[2] - 8): p.mouse.click(r[0] + 120, y); p.wait_for_timeout(450); a.append(up(p, "tipcard"))
        p.mouse.click(195, r[1] - 15); p.wait_for_timeout(450); a.append(up(p, "tipcard"))
        p.evaluate("document.querySelector('#tip-b').click()"); p.keyboard.press("Tab"); a.append(p.evaluate("document.activeElement.id")); p.keyboard.press("Enter"); p.wait_for_timeout(450); a += [up(p, "tipcard"), p.evaluate("document.activeElement.id")]
        p.evaluate("document.querySelector('#tip-b').click()"); p.keyboard.press("Escape"); p.wait_for_timeout(450); a.append(up(p, "tipcard")); p.evaluate("document.querySelector('#tip-b').click(); window.dispatchEvent(new PopStateEvent('popstate'))"); p.wait_for_timeout(450); a.append(up(p, "tipcard"))
        record(a == [True, True, True, False, "tip-x", False, "tip-b", False, False] and not p.errs, f"{name}: a tap on the tip itself does nothing; the dark area, X, Escape and Back close it", f"{a} {p.errs[:2]}")
        p.evaluate("(document.querySelector('#edit').classList.add('show'), document.querySelector('#ed-tip').value = 'Cut the king off', document.querySelector('#ed-tip').dispatchEvent(new Event('input', {bubbles: true})))"); p.wait_for_timeout(300); d = p.evaluate("[document.querySelectorAll('#edit .tprev .ph :is(.ph-g,.ph-i,.gear)').length, document.querySelectorAll('#edit .tprev .ph button').length, /Tap to close/.test(document.body.textContent)]"); p.locator("#edit .tprev").screenshot(path=str(OUT / "v10.10-preview.png"))
        record(d == [3, 0, False], f"{name}: Set up a position's preview has the same heading, with nothing to press", str(d)); p.context.close()
    part("the tip", tip)
    def shield():
        t = datetime.date.today().isoformat(); y = (datetime.date.today() - datetime.timedelta(days=1)).isoformat()
        row = {"id": "D2527276", "fen": MATE_IN_ONE, "title": "Rook mate", "material": "KR v KPPP", "daily_date": t, "set_by_name": None, "source": None, "difficulty": "grandmaster"}
        # frames: what's on the shield, how wide it is, the ring and the message, at every frame from the win
        SPY = r"""() => { window.F = []; const t0 = performance.now(); (function f(){ const g = document.querySelector('#stk-svg .shg'), m = g && (g.getAttribute('transform') || '').match(/scale\(([-\d.]+) ([\d.]+)/);
          if (g) F.push([Math.round(performance.now() - t0), g.querySelector('text').textContent, m ? +m[1] : 1, m ? +m[2] : 1, document.querySelectorAll('#stk-svg .seg-new').length, document.querySelectorAll('#stk-svg .seg-on').length, document.querySelector('#stk-new').classList.contains('on'), document.querySelector('#stk-wl').textContent, document.querySelector('#stk-n').getAnimations().some(a => a.playState === 'running')]); requestAnimationFrame(f); })(); }"""
        def go(wins, w=390, h=844, scheme="light", streak=1, stop=None, **kw):
            def sb(r):
                u = r.request.url
                if "/rest/v1/positions" in u and "daily_date=not.is.null" in u: return r.fulfill(json=[row])
                if "/rest/v1/profiles" in u and "daily_wins" in u: return r.fulfill(json=[{"streak": streak, "streak_last_day": y, "daily_wins": wins, "daily_wins_last_day": y}])
                return r.fulfill(json=[])
            p = new(w, h, scheme, sb, **kw); p.wait_for_timeout(700); p.click("#st-play"); p.wait_for_timeout(700); p.evaluate(SPY); p.click('[data-sq="a1"]'); p.click('[data-sq="a8"]'); p.wait_for_selector("#streak.show", timeout=6000)
            if stop: p.wait_for_timeout(stop); p.mouse.click(60, 20); p.wait_for_timeout(1500); return p
            p.wait_for_timeout(5500); p.F = p.evaluate("F"); return p
        turns = lambda F: sum(1 for a, b in zip(F, F[1:]) if a[2] > .5 >= b[2])
        p = go(12); F = p.F; first = next(f for f in F if f[4]); still = all(f[2] == 1 for f in F if f[0] < first[0]); bumps = [f[0] for f in F if f[8]]
        record(turns(F) == 2 and min(f[2] for f in F) > 0 and F[-1][1:8] == ["10", 1, 1, 1, 2, False, "13 won · next badge at 25"] and not any(f[6] for f in F) and still and bumps and first[0] >= bumps[-1] - 40 and p.is_hidden("#stk-new") and not p.errs,
               f"{name}: a segment: once the streak has grown, it fills and the shield turns once, never back to front", f"{turns(F)} {F[-1]} {still} {bumps[-1:]} {first[0]} {p.errs[:2]}"); shot(p, "segment"); p.context.close()
        for wins, w, h, scheme, was in ((4, 390, 844, "light", "5"), (9, 390, 844, "dark", "5"), (24, 390, 844, "light", "10"), (49, 320, 568, "dark", "25")):
            p = go(wins, w, h, scheme); F = p.F; now = str(wins + 1); first = next(f for f in F if f[4]); msg = next((f for f in F if f[6]), None)
            swap = next((f for f in F if f[1] == now and f[0] > first[0]), None); nxt = {5: 10, 10: 25, 25: 50, 50: 75}[wins + 1]
            ok = turns(F) == 6 and first[1] == was and first[7].startswith(f"{wins} won") and swap and (swap[2] < .45 or was == now) and max(f[3] for f in F) > 1.2 and msg and msg[0] - first[0] < 3600 and F[-1][1:8] == [now, 1, 1, 0, 0, True, f"{wins + 1} won · next badge at {nxt}"]
            fit = p.evaluate("[document.querySelector('#streak').scrollWidth <= innerWidth, document.querySelector('#stk-new').innerText]"); shot(p, f"shield-{now}-{w}")
            record(ok and fit == [True, "Congratulations, a new shield!"] and not p.errs, f"{name}: a new shield at {now} ({w}px, {scheme}): three turns, lands on {now}, the ring empties, congratulations", f"{turns(F)} first {first} swap {swap} msg {msg} last {F[-1]} {fit} {p.errs[:2]}"); p.context.close()
        p = go(24, reduced_motion="reduce"); F = p.F; record(turns(F) == 0 and F[-1][1:8] == ["25", 1, 1, 0, 0, True, "25 won · next badge at 50"], f"{name}: reduced motion: the new shield and its message, no turning", str(F[-1])); p.context.close()
        p = go(24, 1200, 800); F = p.F; record(turns(F) == 0 and F[-1][1:8] == ["25", 1, 1, 0, 0, True, "25 won · next badge at 50"] and p.evaluate("document.querySelector('#stk-badge').classList.contains('pop')"), f"{name}: a laptop: the fill and the pop as before, and the message", str(F[-1])); shot(p, "shield-laptop"); p.context.close()
        p = go(24, stop=2600); a = [p.is_visible("#streak"), p.is_visible("#end")]; p.click("#endhome" if p.locator("#endhome").count() else "#home", force=True); p.wait_for_timeout(1500)
        record(a == [False, True] and not p.errs, f"{name}: a tap part-way goes on to the result", f"{a} {p.errs[:2]}")
        if p.is_visible("#st-sh"):
            p.click("#st-sh"); p.wait_for_timeout(1500); b = [p.is_visible("#streak"), p.is_hidden("#stk-new"), p.evaluate("document.querySelectorAll('#stk-svg .seg-new').length")]; record(b == [True, True, 0], f"{name}: opened from the start screen: no turn, no congratulations", str(b))
        else: record(False, f"{name}: couldn't get back to the start screen")
        p.context.close()
    part("the shield", shield)


def v1011_checks(browser, base_url):
    """v10.11: Know your goal, the quote on About, and the admin page: Tip checked, the courses in order, Delete goes on"""
    import json, re
    name = "v10.11"; base = base_url.rsplit("/", 1)[0] + "/"
    AUTH = "localStorage.setItem('pe-howto', '1'); localStorage.setItem('pe-name-asked', '1'); localStorage.setItem('pe-auth', JSON.stringify({access_token: 't.e30.x', refresh_token: 'r1', expires_at: 4102444800, email: 't@example.com', id: 'u1'}));"
    shot = lambda p, n: p.screenshot(path=str(OUT / f"v10.11-{n}.png"))
    def part(what, fn):
        try: fn()
        except Exception as e: record(False, f"{name}: {what} stopped with an error", " ".join(str(e).split())[:400])
    def new(w=390, h=844, scheme="light", route=None, init=AUTH):
        ctx = browser.new_context(viewport={"width": w, "height": h}, color_scheme=scheme, device_scale_factor=2)
        ctx.route("**/stockfish-*", lambda r: r.abort()); ctx.route("**/*.supabase.co/**", route or (lambda r: r.fulfill(json=[]))); ctx.add_init_script(init)
        p = ctx.new_page(); p.errs = []; p.on("pageerror", lambda e: p.errs.append(str(e))); return p
    def words():
        for w, h, scheme in ((390, 844, "light"), (320, 568, "dark")):
            p = new(w, h, scheme, init=""); p.goto(base); p.wait_for_selector("#howto.show", timeout=15000); p.wait_for_timeout(300); shot(p, f"howto-{w}")
            a = p.evaluate("(() => { const l = document.querySelector('#howto .ht-l li'); return [l.querySelector('h3').textContent, l.querySelector('p').textContent, /Stockfish|Win the endgame/.test(document.querySelector('#howto').textContent)]; })()")
            p.evaluate("(document.querySelector('#howto').classList.remove('show'), document.querySelector('#about').hidden = false, document.querySelector('#about').classList.add('show'))"); p.wait_for_timeout(300); shot(p, f"about-{w}")
            b = p.evaluate("(() => { const q = document.querySelector('#about .ab-q'), r = q.getBoundingClientRect(), n = document.querySelector('#about .ht-l').getBoundingClientRect(), s = document.querySelector('#about'); return [q.tagName, q.innerText.replace(/\s+/g, ' '), r.bottom < n.top, r.left >= 0 && r.right <= innerWidth && s.scrollWidth <= s.clientWidth]; })()")
            record(a == ["Know your goal", "You always play White. In daily endgames, your goal is to convert a winning position. In training, it’s either to convert a winning position or to hold a drawn one.", False]
                   and b == ["BLOCKQUOTE", "A book can only be a guide: “the rest must be learned by experience.” Capablanca, Chess Fundamentals", True, True] and not p.errs, f"{name}: at {w}px, {scheme}: How to play starts with Know your goal; the quote is at the top of About", f"{a} {b} {p.errs[:2]}"); p.context.close()
    part("the words", words)
    F = lambda i: f"8/8/4k3/8/8/8/{i}P{7 - i}/4K3 w - - 0 1".replace("/0P", "/P").replace("P0/", "P/")
    def pos(i, tip="Go.", at=None, status="confirmed", course=None): return {"id": f"T000000{i}", "fen": F(i), "title": f"Pos {i}", "status": status, "training_course": course, "course_place": None, "difficulty": "beginner", "created_at": f"2026-12-0{i}T10:00:00Z", "theme": "", "tip": tip, "tip_checked_at": at, "is_daily": False, "daily_date": None, "start_eval": None, "source": None, "set_by_name": None, "endgame_category": "pawn"}
    def admin(P, C=(), w=390, scheme="light", at="", h=844):
        calls = []; st = {"fail": "", "played": ""}
        def sb(r):
            u, m = r.request.url, r.request.method; fn = (re.search(r"/rpc/(\w+)", u) or [0, ""])[1]; b = json.loads(r.request.post_data) if m in ("POST", "PATCH") and r.request.post_data else {}
            if fn.startswith("admin_") and fn not in ("admin_position_stats", "admin_player_courses"): calls.append([fn, b])
            if fn and fn == st["fail"]: return r.fulfill(status=400, json={"message": "tip_changed", "details": "The tip has changed since you opened this page."})
            x = next((q for q in P if q["id"] == b.get("p_id")), None)
            if fn == "admin_check_tip": x["tip_checked_at"] = "2026-12-31T10:00:00Z" if b["p_on"] else None; return r.fulfill(json=x)
            if fn == "admin_save_position":
                if x["tip"] != b["p_tip"]: x["tip_checked_at"] = None
                x["tip"] = b["p_tip"]; x["title"] = b["p_title"]; return r.fulfill(json=x)
            if fn == "admin_confirm_position": x["status"] = "confirmed"; return r.fulfill(json=x)
            if fn == "admin_delete_position": return r.fulfill(status=400, json={"message": "position_in_use", "details": "Played."}) if b["p_id"] == st["played"] else r.fulfill(json=None)
            if fn == "admin_archive_position": return r.fulfill(json={**x, "status": "archived"})
            if fn: return r.fulfill(json=[] if fn == "admin_player_courses" else {} if fn != "admin_order_courses" else 3)
            if "/training_courses" in u and m == "PATCH": return r.fulfill(json=[{**next(c for c in C if "eq." + c["id"] in u), **b}])
            if "/training_courses" in u and m == "POST": return r.fulfill(json=[{**b, "place": None}])
            if "/training_courses" in u: return r.fulfill(json=list(C))
            if "/profiles" in u: return r.fulfill(json=[{"account_type": "admin"}])
            if "/rest/v1/positions" in u and "or=" in u: return r.fulfill(json=P)
            return r.fulfill(json=[])
        p = new(w, h, scheme, sb, AUTH + "localStorage.setItem('" + KEEP + "', JSON.stringify({type: 'training'}));"); p.calls = calls; p.st = st
        p.goto(base + "admin.html" + at); p.wait_for_selector("#ad-in:not([hidden])", state="attached", timeout=15000); p.wait_for_timeout(300); return p
    KEEP = re.search(r'FILTERS = "([^"]+)"', (Path(__file__).resolve().parent.parent / "js/adminpage.js").read_text(encoding="utf-8"))[1]
    row = lambda p: p.eval_on_selector_all(".acts button", "e => e.map(b => b.textContent.trim())")
    look = lambda p, i: p.evaluate("i => { const b = document.querySelector(i); return [b.textContent.trim(), b.className.replace(/btn2|tipck/g, '').trim(), b.disabled, b.getAttribute('aria-pressed')]; }", i)
    TODO, DONE, NONE = ["Tip to check", "todo", False, "false"], ["Tip checked", "on", False, "true"], ["No tip", "", True, "false"]
    code = lambda p: p.evaluate("location.hash.slice(3)")
    def tip():
        for w, scheme in ((390, "light"), (320, "dark")):
            p = admin([pos(1, status="provisional")], w=w, scheme=scheme, at="#p=T0000001"); a = [row(p), look(p, "#t-tip"), look(p, "#tip-ck"), look(p, "#t-conf")[:2], p.inner_text(".ad-eh2 .pill").lower()]
            fit = p.evaluate("[...document.querySelectorAll('.acts button,.save button,.ad-eh2>*')].every(b => b.scrollWidth <= b.clientWidth + 1) && document.documentElement.scrollWidth <= innerWidth"); shot(p, f"tip-{w}"); p.locator("#tip-ck").scroll_into_view_if_needed(); shot(p, f"tip-save-{w}")
            col = p.evaluate("[getComputedStyle(document.querySelector('#t-tip')).color, getComputedStyle(document.querySelector('#t-del')).color]")
            record(a == [["Position to confirm", "Tip to check", "Play", "Solution", "Delete"], TODO, TODO, ["Position to confirm", "todo"], "position to confirm"] and fit and col[0] != col[1] and not p.errs, f"{name}: admin at {w}px, {scheme}: Position to confirm and Tip to check, in the row and by Save; Rate now has gone", f"{a} {fit} {col} {p.errs[:2]}"); p.context.close()
        P = [pos(1), pos(2, tip=None), pos(3, at="2026-12-30T10:00:00Z"), pos(4, tip="[study]\n**Evaluate**\nGood."), pos(5, status="archived"), pos(6)]
        p = admin(P, at="#p=T0000001"); p.click("#t-tip"); p.wait_for_timeout(300); a = [code(p), p.inner_text("#msg"), p.calls[-1], look(p, "#t-tip")]
        p.locator("#tip-ck").click(); p.wait_for_timeout(300); a += [code(p)]; p.click("#t-tip"); p.wait_for_timeout(500); a += [p.is_visible("#list-v"), p.inner_text("#list-msg")]
        record(a == ["T0000004", "Tip checked for T0000001.", ["admin_check_tip", {"p_id": "T0000001", "p_on": True, "p_tip": "Go."}], TODO, "T0000006", True, "Tip checked for T0000006. None left to check after it."] and not p.errs, f"{name}: Tip checked goes on to the next tip to check, past those with none, checked or archived; then the list", f"{a} {p.errs[:2]}"); p.context.close()
        p = admin([dict(x) for x in P], at="#p=T0000003"); a = [look(p, "#t-tip"), look(p, "#tip-ck")]; shot(p, "tip-done"); p.click("#t-tip"); p.wait_for_timeout(300); a += [code(p), look(p, "#t-tip"), p.calls[-1][1]["p_on"], p.inner_text("#msg")]
        p.evaluate("location.hash = '#p=T0000002'"); p.wait_for_timeout(200); a += [look(p, "#t-tip")]; p.fill("#tip", "New words"); a += [look(p, "#t-tip")]; p.fill("#tip", " "); a += [look(p, "#tip-ck")]
        record(a == [DONE, DONE, "T0000003", TODO, False, "Tip for T0000003 is to check again.", NONE, TODO, NONE] and not p.errs, f"{name}: a second tap takes the mark off and stays; no tip: grey, until something is typed", f"{a} {p.errs[:2]}"); p.context.close()
        P2 = [pos(1, at="2026-12-30T10:00:00Z"), pos(2)]; p = admin(P2, at="#p=T0000001"); p.fill("#tip", "Better words"); a = [look(p, "#t-tip")]; p.fill("#tip", "Go."); a += [look(p, "#t-tip")]; p.fill("#tip", "Better words"); p.click("#tip-ck"); p.wait_for_timeout(500)
        a += [[c[0] for c in p.calls], p.calls[-1][1]["p_tip"], code(p)]; p.st["fail"] = "admin_check_tip"; p.click("#t-tip"); p.wait_for_timeout(300); a += [code(p), look(p, "#t-tip"), p.inner_text("#msg")]
        record(a == [TODO, DONE, ["admin_save_position", "admin_check_tip"], "Better words", "T0000002", "T0000002", TODO, "The tip has changed since you opened this page."] and not p.errs, f"{name}: changed words are to check again; a tap saves them first; one that changed meanwhile isn't marked", f"{a} {p.errs[:2]}"); p.context.close()
        P3 = [pos(1), pos(2, tip=None), pos(3, at="x"), pos(4), pos(5, status="provisional")]; p = admin(P3); p.select_option("#f-status", "tips"); p.wait_for_timeout(100); ids = lambda: p.eval_on_selector_all("#grid [data-id]", "e => e.map(x => x.dataset.id.slice(-1)).join('')"); a = [ids(), p.locator("#ad-newbtn").count(), p.eval_on_selector_all("#f-status option", "e => e.map(x => x.textContent)")]
        p.click('[data-id="T0000004"]'); p.wait_for_timeout(200); p.click("#t-tip"); p.wait_for_timeout(300); a += [code(p)]; p.click("#ed-back"); p.wait_for_timeout(300); a += [ids()]
        record(a == ["145", 0, ["All", "Position to confirm", "Confirmed", "Tip to check", "Check failed", "Archived"], "T0000005", "15"] and not p.errs, f"{name}: the Tip to check filter", f"{a} {p.errs[:2]}"); p.context.close()
    part("Tip checked", tip)
    def delete():
        P = [pos(1), pos(2, course="c1"), pos(3), pos(4, course="c1")]; p = admin(P, [{"id": "c1", "name": "C", "description": "", "status": "live", "place": None}]); rm = lambda: (p.click("#t-del"), p.click("#ask-yes"), p.wait_for_timeout(400))
        p.select_option("#f-course", "c1"); p.click('[data-id="T0000002"]'); p.wait_for_timeout(200); p.click("#t-del"); a = [p.inner_text("#ask-t")[:16]]; p.click("#ask-yes"); p.wait_for_timeout(400); a += [code(p), p.inner_text("#msg"), p.is_visible("#ask")]
        p.st["played"] = "T0000004"; rm(); a += [p.is_visible("#list-v"), p.inner_text("#list-msg")]; p.select_option("#f-course", "all"); p.click('[data-id="T0000001"]'); p.wait_for_timeout(200); p.st["fail"] = "admin_delete_position"; rm(); a += [code(p), p.inner_text("#msg")]
        p.st["fail"] = ""; rm(); a += [code(p)]; p.go_back(); p.wait_for_timeout(300); a += [p.is_visible("#list-v")]
        record(a == ["Delete T0000002?", "T0000004", "Deleted T0000002.", False, True, "T0000004 has been played, so it was archived, not deleted.", "T0000001", "The tip has changed since you opened this page.", "T0000003", True] and not p.errs, f"{name}: Delete goes on to the next one with the filters, the last one to the list; a failed one stays; Back is the list", f"{a} {p.errs[:2]}"); p.context.close()
    part("Delete", delete)
    def courses():
        C = [{"id": x, "name": n, "description": "What it teaches", "status": s, "place": None} for x, n, s in (("a", "Pawn: Basics", "live"), ("b", "Must know 1", "live"), ("c", "Rook: Beginner", "development"))]
        names = lambda p: p.eval_on_selector_all(".cr-list .cr-nm", "e => e.map(x => x.firstChild.textContent.trim())"); opt = lambda p: p.eval_on_selector_all("#f-course option", "e => e.slice(1, 4).map(x => x.value).join('')")
        for w, scheme in ((390, "light"), (320, "dark")):
            p = admin([pos(1)], [dict(c) for c in C], w=w, scheme=scheme); p.click("#crs-top"); a = [names(p), p.is_disabled("#cr-az"), p.evaluate("(() => { const s = document.querySelector('#crs-o .sh'); return s.scrollWidth <= s.clientWidth; })()")]; shot(p, f"courses-{w}")
            p.click('[data-ci="2"][data-cm="-1"]'); p.click('[data-ci="1"][data-cm="-1"]'); p.wait_for_timeout(500); a += [names(p), p.evaluate("document.activeElement.getAttribute('aria-label')"), p.calls[-1], p.inner_text("#cr-msg"), opt(p)]
            p.st["fail"] = "admin_order_courses"; p.click('[data-ci="0"][data-cm="1"]'); p.wait_for_timeout(400); a += [names(p)[0], p.inner_text("#cr-msg")[:22]]; p.st["fail"] = ""; p.click("#cr-add"); p.fill("#cr-name", "Bishops"); p.click("#cr-save"); p.wait_for_timeout(400); a += [names(p)[-1]]
            p.click("#cr-az"); p.wait_for_timeout(400); a += [names(p), p.calls[-1][1], p.inner_text("#cr-msg"), p.is_disabled("#cr-az")]
            record(a == [["Must know 1", "Pawn: Basics", "Rook: Beginner"], True, True, ["Rook: Beginner", "Must know 1", "Pawn: Basics"], "Move Rook: Beginner down", ["admin_order_courses", {"p_courses": ["c", "b", "a"]}], "Order saved.", "cba", "Rook: Beginner", "Couldn’t save the orde", "Bishops",
                         ["Bishops", "Must know 1", "Pawn: Basics", "Rook: Beginner"], {"p_courses": None}, "Back to A to Z.", True] and not p.errs, f"{name}: admin at {w}px, {scheme}: the courses in order: up and down, put back if it fails, a new one last, Sort A to Z", f"{a} {p.errs[:2]}"); p.context.close()
        # the app's Courses page
        for places, want in ((None, "Alpha,Beta 2,Beta 10"), ({"b10": 1, "a": 2}, "Beta 10,Alpha,Beta 2")):
            cs = [{"id": i, "name": n, "kind": "official", "status": "live", "positions": 1, "games": 0, "stages": [0, 0, 0, 0, 1], "place": (places or {}).get(i)} for i, n in (("b10", "Beta 10"), ("a", "Alpha"), ("b2", "Beta 2"))]
            p = new(route=lambda r: r.fulfill(json={"current": "a", "courses": cs}) if "/rpc/my_courses" in r.request.url else r.fulfill(json=[])); p.goto(base + "#courses"); p.wait_for_function("typeof PE !== 'undefined'", timeout=15000); p.wait_for_timeout(1200)
            if not p.is_visible("#pcs"): p.evaluate("import('./js/pcourses.js').then(m => (m.openMyCourses || m.openCourses || m.openPcs)())"); p.wait_for_timeout(900)
            g = p.evaluate("[...document.querySelectorAll('#pcs-rest [data-card]')].map(c => c.dataset.card)"); order = [dict((c["id"], c["name"]) for c in cs)[x] for x in g]
            record(",".join(order) == want and not p.errs, f"{name}: players see the playendgames+ courses {'in that order, the rest A to Z after them' if places else 'A to Z until one is moved'}", f"{order} {p.errs[:2]}"); p.context.close()
    part("the courses", courses)


def v1012_checks(browser, base_url):
    """v10.12: the panels slide up and down; My games and My level gone, their addresses open Endgames"""
    import json, datetime
    name = "v10.12"; base = base_url.rsplit("/", 1)[0] + "/"
    AUTH = "localStorage.setItem('pe-howto', '1'); localStorage.setItem('pe-name-asked', '1'); localStorage.setItem('pe-auth', JSON.stringify({access_token: 't.e30.x', refresh_token: 'r1', expires_at: 4102444800, email: 't@example.com', id: 'u1'}));"
    now = datetime.datetime.now(datetime.timezone.utc); FEN = "7k/8/8/8/8/8/8/R3K3 w - - 0 1"
    rows = [{"day": "2026-12-30", "position_id": i, "strength": "2200", "wins": 2, "best_score": 90, "fastest_win_secs": 60, "positions": {"title": t, "difficulty": "beginner", "fen": f, "endgame_category": "rook", "is_mine": True},
             "games": [{"try": k, "played_at": (now - datetime.timedelta(minutes=10 * n + k)).strftime("%Y-%m-%dT%H:%M:%SZ"), "result": "1-0", "termination": "Checkmate", "pgn": f'[Result "1-0"]\n[FEN "{f}"]\n[PlusRating "90"]\n\n1. Kd2 1-0'} for k in (1, 2)]}
            for n, (i, t, f) in enumerate((("T0000001", "Rook mate", FEN), ("D0000002", "Mon 28 Dec 2026", FEN.replace("R3K3", "1R2K3"))))]
    def part(what, fn):
        try: fn()
        except Exception as e: record(False, f"{name}: {what} stopped with an error", " ".join(str(e).split())[:400])
    def api(r):
        u = r.request.url
        if "/rest/v1/results" in u and "games" in u: return r.fulfill(json=rows)
        if "past_dailies" in u: return r.fulfill(json=[{"id": "D0000002", "day": "2026-12-28", "title": "Mon 28 Dec 2026", "fen": rows[1]["positions"]["fen"], "level": "beginner", "category": "rook", "tries": 2, "last_result": "win"}])
        r.fulfill(json=[])
    def new(at="", w=390, h=844, scheme="light", init="", **kw):
        ctx = browser.new_context(viewport={"width": w, "height": h}, color_scheme=scheme, device_scale_factor=2, **kw)
        ctx.route("**/stockfish-*", lambda r: r.abort()); ctx.route("**/*.supabase.co/**", api); ctx.add_init_script(AUTH + init)
        p = ctx.new_page(); p.errs = []; p.on("pageerror", lambda e: p.errs.append(str(e))); p.goto(base + at); p.wait_for_function("typeof PE !== 'undefined'", timeout=15000); p.wait_for_timeout(1500 if at else 600); return p
    # The panels. The movement is stopped at set moments (its own clock), so a slow machine can't change the figures
    LIB = """window.T = { ids: ['tipcard', 'pcadd', 'pcshare', 'pcbig', 'pcswap', 'pcask'], q: s => document.querySelector(s), wait: ms => new Promise(r => setTimeout(r, ms)),
      el: i => T.q('#' + i), card: i => T.q('#' + i + ' :is(.tc-in,.pc-sh)'), y: i => Math.round(new DOMMatrixReadOnly(getComputedStyle(T.card(i)).transform).m42), seen: i => getComputedStyle(T.el(i)).display !== 'none',
      an: i => [...T.card(i).getAnimations(), ...T.el(i).getAnimations()], at: (i, t) => T.an(i).forEach(a => { a.pause(); a.currentTime = t; }), end: i => T.an(i).forEach(a => a.finish()), alpha: i => { const c = getComputedStyle(T.el(i)).backgroundColor.match(/[\\d.]+/g); return +(c[3] === undefined ? 1 : c[3]); },
      open: async i => { if (i === 'tipcard') { T.q('#start').classList.add('gone'); T.q('#tip-t').innerHTML = '<p>Bring the king closer.</p>'; const b = T.q('#tip-b'); b.disabled = false; b.click(); return; }
        const P = await import('./js/panel.js'); const e = T.el(i); if (i === 'pcadd') { const m = await import('./js/pcourses.js'); m.openAddToCourse({id: 'D1000002', title: 'Daily', mine: false}); while (e.hidden) await T.wait(4); return; } e.hidden = false; e.classList.add('show'); P.slideIn(e, T.card(i)); },
      dark: i => T.el(i).dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true})) };"""
    def slides():
        for w, h, scheme in ((390, 844, "light"), (320, 568, "dark"), (1200, 800, "light")):
            p = new(w=w, h=h, scheme=scheme); p.evaluate(LIB); bad = {}
            for i in ("tipcard", "pcadd", "pcshare", "pcbig", "pcswap", "pcask"):
                got = p.evaluate("""async i => { const r = []; await T.open(i); T.at(i, 0); r.push(T.card(i).getBoundingClientRect().top >= innerHeight - 1, T.alpha(i) === 0); T.at(i, 130); const m = T.y(i); r.push(m > 0, T.alpha(i) > 0);
                    T.at(i, 259); r.push(T.y(i) < m); T.end(i); await T.wait(60); r.push(T.y(i) === 0, T.an(i).length === 0); const full = T.alpha(i);
                    T.q('#' + i + ' .ph .gear').click(); r.push(T.el(i).hidden, T.seen(i)); T.at(i, 110); r.push(T.y(i) > 0, T.alpha(i) < full); T.end(i); await T.wait(60); r.push(!T.seen(i), !T.el(i).classList.contains('going')); return r; }""", i)
                if not all(got): bad[i] = got
            record(not bad and not p.errs, f"{name} ({w}px, {scheme}): all six panels slide up from the bottom and down again, the dark area fading with them", f"{bad} {p.errs[:2]}"); p.context.close()
        p = new(); p.evaluate(LIB)
        a = p.evaluate("""async () => { const r = [], i = 'tipcard';
            await T.open(i); T.at(i, 100); const y = T.y(i); T.q('#tip-x').click(); T.at(i, 0); r.push(Math.abs(T.y(i) - y) <= 1, T.el(i).hidden);   // closed part-way: from there
            T.at(i, 100); const z = T.y(i); T.q('#tip-b').click(); T.at(i, 0); r.push(Math.abs(T.y(i) - z) <= 1, !T.el(i).hidden, !T.el(i).classList.contains('going')); T.end(i); await T.wait(60); r.push(T.y(i) === 0, T.seen(i));   // and opened again on its way down
            T.dark(i); r.push(T.el(i).hidden && T.seen(i)); T.end(i); await T.wait(60); r.push(!T.seen(i));
            T.q('#tip-b').click(); T.end(i); document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true})); r.push(T.el(i).hidden && T.seen(i), document.activeElement.id === 'tip-b'); T.end(i); await T.wait(60);
            T.q('#tip-b').click(); T.end(i); dispatchEvent(new PopStateEvent('popstate')); r.push(T.el(i).hidden && T.seen(i)); T.end(i); await T.wait(60); r.push(!T.seen(i)); return r; }""")
        record(all(a) and not p.errs, f"{name}: closed part-way through opening, and opened again while closing, it carries on from there; the dark area, Escape and Back slide it down too; the focus goes back", f"{a} {p.errs[:2]}")
        # a double tap on the X: the second one doesn't reach the button underneath
        p.evaluate("(async () => { await T.open('tipcard'); T.end('tipcard'); })()"); p.wait_for_timeout(100); r = p.locator("#tip-x").bounding_box(); p.evaluate("(window.hits = 0, addEventListener('click', e => { if (!e.target.closest('#tipcard')) hits++; }))"); p.mouse.dblclick(r["x"] + 20, r["y"] + 20); p.wait_for_timeout(500)
        b = [p.evaluate("hits"), p.is_visible("#tipcard")]
        # pulled down while it's still opening
        p.evaluate("(async () => { await T.open('tipcard'); T.an('tipcard').forEach(a => { a.pause(); a.currentTime = 150; }); })()"); p.wait_for_timeout(50); y0 = p.evaluate("T.y('tipcard')"); r = p.evaluate("(() => { const k = T.card('tipcard').getBoundingClientRect(); return [k.x + 90, k.y + 20]; })()")
        p.mouse.move(*r); p.mouse.down(); p.mouse.move(r[0], r[1] + 10); p.mouse.move(r[0], r[1] + 20); y1 = p.evaluate("T.y('tipcard')"); p.mouse.move(r[0], r[1] + 600); p.mouse.up(); p.wait_for_timeout(500); b += [y0 > 0 and abs(y1 - y0 - 20) <= 2, p.is_visible("#tipcard"), p.evaluate("T.card('tipcard').style.transform")]
        record(b == [0, False, True, False, ""] and not p.errs, f"{name}: a double tap on the X stays there; it can be pulled down while it's still opening", f"{b} {y0} {y1} {p.errs[:2]}"); p.context.close()
        p = new(reduced_motion="reduce"); p.evaluate(LIB); c = p.evaluate("""async () => { const r = []; for (const i of T.ids) { await T.open(i); r.push(T.an(i).length === 0 && T.y(i) === 0 && T.seen(i)); T.q('#' + i + ' .ph .gear').click(); r.push(!T.seen(i)); } return r; }""")
        record(all(c) and not p.errs, f"{name}: no movement with Reduce Motion", f"{c} {p.errs[:2]}"); p.context.close()
    part("the panels", slides)
    def links():
        rep = lambda p: [p.is_visible("#reports"), p.input_value("#rp-rep"), p.inner_text("#rp-rep >> xpath=preceding-sibling::span"), p.locator("#er-tab .crs-r").count(), p.url.split("/")[-1]]
        want = [True, "ended", "Played", 2, "#my-games"]; got = {}
        for at in ("#my-games", "#lv=beginner", "#lv=beginner&e=T0000001", "reports.html", "reports.html#lv=master"):
            p = new(at); got[at] = rep(p); p.context.close() if at != "#my-games" else None
            if at == "#my-games":
                got["errs"] = p.errs; p.click("#rp-home"); p.wait_for_timeout(1200); got["home"] = p.is_visible("#start") and not p.is_visible("#reports"); p.context.close()
        for r in ("games", "level"): p = new("#my-games", init=f"sessionStorage.setItem('pe-rp', JSON.stringify({{span: 'week', back: 2, rep: '{r}', level: '', cat: '', grp: '', fav: false, weeks: 8}}));"); got[r] = rep(p); p.context.close()
        p = new("#my-games", init="sessionStorage.setItem('pe-rp', JSON.stringify({rep: 'daily'}));"); p.evaluate("location.hash = '#lv=master'"); p.wait_for_timeout(600); got["in use"] = rep(p); p.context.close()
        ok = all(v == want for k, v in got.items() if k not in ("errs", "home")) and not got["errs"] and got["home"]
        record(ok, f"{name}: old links to My games and My level, reports.html and a page reloaded on either open Endgames", str({k: v for k, v in got.items() if v != want}))
        key = "T0000001.2026-12-30.2200.1"; a = []
        for at in ("#g=" + key, "reports.html?g=" + key): p = new(at); a.append([p.is_visible("#game-v"), p.inner_text("#g-t")]); p.click("#g-back"); p.wait_for_timeout(1100); a.append(rep(p)); p.context.close()
        record(a == [[True, "Rook mate"], want] * 2, f"{name}: a link to one game still opens its review, and Back goes to Endgames", str(a))
    part("old links", links)
    def reviews():
        p = new(); p.click("#st-rep"); p.wait_for_timeout(1500); p.click('#er-tab [data-er="T0000001"]'); p.locator("#er-tab .gl").nth(1).click(); p.wait_for_timeout(1100); a = [p.is_visible("#game-v")]; p.go_back(); p.wait_for_timeout(1100); a += [p.locator("#er-tab .gl").count()]
        p.locator("#er-tab .gl").first.click(); p.wait_for_timeout(1100); p.click("#g-back"); p.wait_for_timeout(1100); a += [p.locator("#er-tab .gl").count()]; p.click("#rp-fb"); p.select_option("#rpf-cat", "rook"); p.keyboard.press("Escape")
        p.select_option("#rp-rep", "daily"); p.wait_for_selector("#dh-tab .crs-r"); p.click("#dh-tab .crs-op"); p.wait_for_selector("#dh-tab .gl"); p.locator("#dh-tab .gl").first.click(); p.wait_for_timeout(1100); a += [p.is_visible("#game-v")]; p.click("#g-back"); p.wait_for_timeout(1100); a += [p.input_value("#rp-rep"), p.locator("#dh-tab .gl").count()]
        p.select_option("#rp-rep", "ended"); p.wait_for_timeout(200); a += [p.inner_text("#rp-fl-t")]
        record(a == [True, 2, 2, True, "daily", 2, "Rook"] and not p.errs, f"{name}: reviews open from Endgames and Daily endgames and come back to the open row; the filters stay between reports", f"{a} {p.errs[:2]}")
        t = p.evaluate("[document.body.innerHTML, ...document.querySelectorAll('[aria-label],[title]')].map(x => typeof x === 'string' ? '' : x.getAttribute('aria-label') + ' ' + x.title).join(' ') + document.body.textContent"); pv = p.evaluate("fetch('privacy.html').then(r => r.text())"); record("My games" not in t and "My level" not in t and "My games" not in pv, f"{name}: neither report is named anywhere", ""); p.context.close()
    part("reviews", reviews)


def v1013_checks(browser, base_url):
    """v10.13: the report is called Played; boards on Courses in older Chrome; no blue flash on Android"""
    import json
    name = "v10.13"; base = base_url.rsplit("/", 1)[0] + "/"
    AUTH = "localStorage.setItem('pe-howto', '1'); localStorage.setItem('pe-name-asked', '1'); localStorage.setItem('pe-auth', JSON.stringify({access_token: 't.e30.x', refresh_token: 'r1', expires_at: 4102444800, email: 'a@b.c'}));"
    course = {"id": "kp", "name": "Ted’s tough simplification", "description": "", "status": "live", "kind": "official", "mine": False, "hearted": True, "level": "beginner", "positions": 5, "stages": [4, 1, 0, 0, 0]}
    def api(r):
        u = r.request.url
        if "/rpc/my_courses" in u: return r.fulfill(json={"current": "kp", "courses": [course]})
        if "/rpc/my_recommended_count" in u: return r.fulfill(json=[{"played": 1, "due_left": 2}])
        if "/rpc/my_recommended" in u: return r.fulfill(json=[{"id": "T0000001", "title": "Rook mate", "fen": "7k/8/8/8/8/8/8/R3K3 w - - 0 1", "difficulty": "beginner", "stage": 1, "course": "kp", "course_name": course["name"]}])
        r.fulfill(json=[])
    def new(at="", w=390, scheme="light", css=""):
        ctx = browser.new_context(viewport={"width": w, "height": 844}, color_scheme=scheme, device_scale_factor=2, has_touch=True)
        ctx.route("**/stockfish-*", lambda r: r.abort()); ctx.route("**/*.supabase.co/**", api); ctx.add_init_script(AUTH)
        p = ctx.new_page(); p.errs = []; p.on("pageerror", lambda e: p.errs.append(str(e))); p.goto(base + at); p.wait_for_function("typeof PE !== 'undefined'", timeout=15000); p.wait_for_timeout(1200)
        if css: p.add_style_tag(content=css)
        return p
    try:   # 1: the name, in full on every phone, larger text included
        bad = []
        for w in (320, 360, 390, 393):
            for scheme in ("light", "dark"):
                p = new("#my-games", w, scheme)
                for size in (100, 125, 150):
                    p.evaluate("s => { document.documentElement.style.fontSize = s + '%'; }", size); p.wait_for_timeout(80)
                    r = p.evaluate("(() => { const h = document.querySelector('#reports .rsel'), n = h.querySelector('.rs-n'), c = h.querySelector('.chev').getBoundingClientRect(); return [n.textContent, h.scrollWidth <= h.clientWidth && n.scrollWidth <= n.clientWidth, n.getBoundingClientRect().right <= c.left + 1, c.right <= innerWidth]; })()")
                    if r != ["Played", True, True, True]: bad.append([w, scheme, size, r])
                if p.errs: bad.append(p.errs[:2])
                p.evaluate("document.documentElement.style.fontSize = ''"); p.screenshot(path=str(OUT / f"v10.13-played-{w}-{scheme}.png"))
                opts = p.eval_on_selector_all("#rp-rep option", "o => o.map(x => x.textContent)"); say = p.get_attribute("#er-tab", "aria-label"); p.context.close()
        record(not bad and opts == ["Played", "Daily endgames", "My insights"] and say == "Played", f"{name}: the report is called Played, in full from 320px with text up to 150%", f"{bad} {opts} {say}")
    except Exception as e: record(False, f"{name}: Played stopped with an error", " ".join(str(e).split())[:400])
    try:   # 2: older Chrome's own button rule stood in for by a layer, which any rule of ours beats, as it beats the browser's
        got = []
        for w in (320, 360, 412):
            for scheme in ("light", "dark"):
                p = new("", w, scheme, "@layer old{button{align-items:flex-start}}"); p.click("#st-alt"); p.wait_for_selector("#pick-grid .pk.rec .crs-l", timeout=8000); p.wait_for_timeout(700)
                got.append(p.evaluate("""(() => { const b = s => document.querySelector('#pick-grid ' + s).getBoundingClientRect(), mid = (x, y) => Math.abs(x.x + x.width / 2 - y.x - y.width / 2) < 1.5 && Math.abs(x.y + x.height / 2 - y.y - y.height / 2) < 1.5;
                  return ['.own', '.rec'].map(t => { const m = b('.pk' + t + ' .mb'), i = b(t === '.own' ? '.own-plus' : '.rec-play'), k = b('.pk' + t); return m.width >= Math.min(156, k.width - 22) && Math.abs(m.width - m.height) < 1.5 && mid(m, i); }).concat(b('.pk.rec .crs-l').width > b('.pk.rec').width - 24); })()""") + p.errs[:2])
                p.screenshot(path=str(OUT / f"v10.13-courses-{w}-{scheme}.png")); p.context.close()
        record(all(g == [True, True, True] for g in got), f"{name}: Courses in older Chrome: both tiles have their board, with the + and the play circle in its middle, and the course strip is full width", str(got))
    except Exception as e: record(False, f"{name}: the tiles stopped with an error", " ".join(str(e).split())[:400])
    try:   # 3: every element, on each page
        n = []
        for at in ("", "admin.html", "privacy.html"):
            ctx = browser.new_context(viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True); ctx.route("**/stockfish-*", lambda r: r.abort()); ctx.route("**/*.supabase.co/**", api)
            p = ctx.new_page(); p.goto(base + at); p.wait_for_timeout(1200)
            n.append(p.evaluate("[...document.querySelectorAll('*')].filter(e => getComputedStyle(e).webkitTapHighlightColor !== 'rgba(0, 0, 0, 0)').length")); ctx.close()
        record(n == [0, 0, 0], f"{name}: nothing flashes when tapped (the app, the admin page, the privacy policy)", str(n))
    except Exception as e: record(False, f"{name}: the tap colour stopped with an error", " ".join(str(e).split())[:400])


def v110_checks(browser, base_url):
    """v11.0: P codes for our courses; Guides: the admin page, the web page, the A4 sheet, and the rows on a course's screen"""
    import json, copy
    name = "v11.0"; base = base_url.rsplit("/", 1)[0] + "/"
    AUTH = "localStorage.setItem('pe-howto', '1'); localStorage.setItem('pe-name-asked', '1'); localStorage.setItem('pe-auth', JSON.stringify({access_token: 't.e30.x', refresh_token: 'r1', expires_at: 4102444800, email: 'a@b.c'}));"
    LUC = "1K1k4/1P6/8/8/8/8/r7/2R5 w - - 0 1"
    pos = {"T5799893": {"id": "T5799893", "title": "Lucena position", "fen": LUC, "difficulty": "intermediate"}}
    words = ["Your own king is in the pawn’s way, and it can’t get out.", "If you hurry out, Black’s rook checks from behind again and again.", "Check on d1, then put your rook on d4. It’s ready to block.", "Walk your king down to b5. Your rook blocks the last check on **b4**."]
    codes = ["[board: current]\n[square: a7-a8 orange]\n", "[board: 8/1P2k3/1K6/8/8/8/1r6/3R4 w - - 0 1]\n[arrow: b2-b6 orange]\n", "[board: 1K6/1P2k3/8/8/8/8/r7/3R4 w - - 0 1]\n[arrow: d1-d4 green]\n", "[board: 8/1P2k3/8/1K6/3R4/8/8/1r6 w - - 0 1]\n[arrow: d4-b4 green]\n"]
    heads = ["White to move and win", "Don’t rush out", "1. Check, then d4", "2. Build the bridge"]
    G = {"id": "G1000001", "title": "The Lucena position: how to build a bridge", "subtitle": "The most useful win to know in rook endings.", "slug": "lucena-position", "position_id": "T5799893", "course": "P1234567", "courses": ["P1234567"],
         "boxes": [{"head": h, "text": c + w} for h, c, w in zip(heads, codes, words)], "key_word": "Defend", "key_text": "Get your block ready first.", "status": "draft", "published": None, "first_published_at": None}
    OTHER = {**copy.deepcopy(G), "id": "G1000002", "title": "The Philidor position: how to hold the draw", "slug": "philidor-position", "status": "published", "first_published_at": "2027-01-01"}
    snap = lambda g: {k: g[k] for k in ("id", "slug", "title", "subtitle", "boxes", "key_word", "key_text", "courses")} | {"position": pos.get(g["position_id"])}
    OTHER["published"] = snap(OTHER)
    course = {"id": "rooks", "code": "P1234567", "name": "Rook endings", "description": "Rooks", "status": "live", "kind": "official", "mine": False, "hearted": True, "level": "beginner", "positions": 1, "stages": [0, 0, 0, 0, 1]}
    names = {"P1234567": "Rook endings", "P2222222": "Pawn endings", "P3333333": "Queen endings", "P4444444": "Bishop endings"}
    def world(guides=(), old=False):
        return {"g": {g["id"]: copy.deepcopy(g) for g in guides}, "old": old, "asked": []}
    def api(w):
        def go(r):
            u = r.request.url; body = json.loads(r.request.post_data or "{}") if r.request.method == "POST" else {}
            def err(d): return r.fulfill(status=400, json={"message": "x", "details": d})
            if w["old"] and ("guide" in u or "select=code" in u or ",code" in u): return r.fulfill(status=404, json={"message": "not found"})
            if "/profiles?select=account_type" in u: return r.fulfill(json=[{"account_type": "admin"}])
            if "/training_courses" in u: return r.fulfill(json=[{"id": c, "code": c, "name": n, "status": "live"} for c, n in names.items()])
            if "/rpc/my_courses" in u: return r.fulfill(json={"current": "rooks", "courses": [{k: v for k, v in course.items() if k != "code" or not w["old"]}]})
            if "/rpc/my_course_positions" in u: w["asked"].append(body.get("p_course")); return r.fulfill(json=[{**pos["T5799893"], "tries": 0, "wins": 0}])
            if "/guides?select" in u: return r.fulfill(json=list(w["g"].values()))
            if "/positions?select=id,title" in u: return r.fulfill(json=[p for k, p in pos.items() if u.endswith(k)])
            if "/rpc/admin_save_guide" in u:
                d = body["p_guide"]
                if any(g["slug"] == d["slug"] and g["id"] != body["p_id"] for g in w["g"].values()): return err("Another guide already has that web address.")
                g = w["g"].setdefault(body["p_id"] or "G1000009", {"id": body["p_id"] or "G1000009", "status": "draft", "published": None, "first_published_at": None}); g.update(d); return r.fulfill(json=g)
            if "/rpc/admin_publish_guide" in u:
                g = w["g"][body["p_id"]]; on = body["p_on"]; g.update(status="published" if on else "draft", published=snap(g) if on else None, first_published_at="2027-01-01"); return r.fulfill(json=g)
            if "/rpc/admin_delete_guide" in u: w["g"].pop(body["p_id"]); return r.fulfill(json=True)
            if "/rpc/guide_list" in u: return r.fulfill(json=[{k: g["published"][k] for k in ("id", "slug", "title", "subtitle")} for g in w["g"].values() if g["status"] == "published" and body["p_course"] in g["published"]["courses"]])
            if "/rpc/guide_page" in u:
                g = next((g for g in w["g"].values() if g["status"] == "published" and g["slug"] == body["p_slug"]), None)
                return r.fulfill(content_type="application/json", body=json.dumps({**g["published"], "courses": [{"code": c, "name": names[c]} for c in g["published"]["courses"]], "others": [{"slug": "x", "title": "Another one"}]} if g else None))
            r.fulfill(json=[])
        return go
    def new(w, at="", width=390, scheme="light", auth=True):
        ctx = browser.new_context(viewport={"width": width, "height": 844}, color_scheme=scheme, device_scale_factor=2); ctx.route("**/stockfish-*", lambda r: r.abort()); ctx.route("**/*.supabase.co/**", api(w))
        ctx.add_init_script(AUTH if auth else AUTH.split("localStorage.setItem('pe-auth'")[0])
        p = ctx.new_page(); p.errs = []; p.on("pageerror", lambda e: p.errs.append(str(e))); p.goto(base + at); p.wait_for_timeout(1300); return p
    wide = "document.documentElement.scrollWidth <= innerWidth"
    try:   # 1: the admin page: write, save, publish, change, take off, delete
        w = world([OTHER]); p = new(w, "guides-admin.html"); p.click("text=New guide"); p.fill('[name="title"]', "The Lucena position: how to build a bridge"); slug = p.input_value('[name="slug"]')
        p.fill('[name="subtitle"]', G["subtitle"]); p.fill('[name="position_id"]', "t5799893"); p.wait_for_timeout(400); found = p.inner_text("#g-pos"); p.select_option('[name="course0"]', "P1234567")
        for i, b in enumerate(G["boxes"]):
            if i: p.click(f'[data-box="{i}"] .ga-bh')
            p.fill(f'[data-box="{i}"] [data-k="head"]', b["head"]); p.fill(f'[data-box="{i}"] [data-k="text"]', b["text"])
        p.click('[data-kw="Defend"]'); p.fill('[name="key_text"]', G["key_text"]); none = len(w["g"]); p.screenshot(path=str(OUT / "v11.0-edit.png"), full_page=True)
        p.click("#g-save"); p.wait_for_timeout(500); saved = [w["g"]["G1000009"]["status"], p.inner_text("#g-msg"), p.inner_text("#g-st"), "#g=G1000009" in p.url]
        p.click('[data-v="web"]'); p.wait_for_timeout(200); web = p.evaluate("[document.querySelectorAll('.ga-web .tf-b').length, document.querySelector('.ga-web h1').textContent, " + wide + "]")
        p.click('[data-v="pdf"]'); p.wait_for_timeout(200); fit = p.inner_text("#g-fit"); p.screenshot(path=str(OUT / "v11.0-pdf-view.png"))
        p.click("#g-pub"); p.wait_for_timeout(600); pub = [w["g"]["G1000009"]["status"], p.inner_text("#g-st")]
        p.click('[data-v="edit"]'); p.fill('[name="subtitle"]', "Changed."); p.click("#g-save"); p.wait_for_timeout(500); later = [w["g"]["G1000009"]["published"]["subtitle"] == G["subtitle"], p.inner_text("#g-st"), p.evaluate("document.querySelector('[name=slug]').readOnly")]
        record(slug == "lucena-position" and found.startswith("Lucena position") and none == 1 and saved == ["draft", "Draft saved. Only admins can see it.", "Not on the website yet", True] and web == [4, G["title"], True] and fit == "Fits on one A4 page"
               and pub == ["published", "On the website"] and later == [True, "Changes not published", True] and not p.errs, f"{name}: a guide is written, saved as a draft, seen both ways and published; a later draft leaves the website alone", f"{slug} {found} {none} {saved} {web} {fit} {pub} {later} {p.errs[:2]}")
        p.click('[data-box="1"] .ga-bh'); p.fill('[data-box="1"] [data-k="text"]', codes[1] + "word " * 60); long = p.evaluate("[document.querySelector('[data-box=\"1\"]').classList.contains('bad'), document.querySelector('[data-box=\"1\"] .tcheck').textContent]")
        p.click("#g-pub"); p.wait_for_timeout(300); stop = p.inner_text("#g-msg"); p.click("#g-back"); p.wait_for_timeout(200); asked = p.inner_text("#g-ask-t"); p.click("#g-no"); stay = p.is_visible("#g-fm")
        p.click("#g-back"); p.wait_for_timeout(200); p.click("#g-yes"); p.wait_for_timeout(300); rows = p.inner_text("#ga-list"); p.screenshot(path=str(OUT / "v11.0-list.png"))
        p.click('a[href="#g=G1000009"]'); p.wait_for_timeout(300); p.click("#g-off"); p.click("#g-yes"); p.wait_for_timeout(500); off = w["g"]["G1000009"]["status"]; p.click("#g-del"); p.click("#g-yes"); p.wait_for_timeout(500)
        record(long == [True, "Too long: shorten it by 49."] and "Box 2" in stop and asked.startswith("Leave without saving") and stay and "Changes not published" in rows and off == "draft" and "G1000009" not in w["g"] and p.is_visible("#ga-list") and not p.errs,
               f"{name}: a box that's too long can't be published; leaving with changes asks; taken off the website, then deleted", f"{long} {stop} {asked} {stay} {rows!r} {off} {p.errs[:2]}"); p.context.close()
    except Exception as e: record(False, f"{name}: the Guides admin page stopped with an error", " ".join(str(e).split())[:400])
    try:   # 2: the published page, each width, light and dark; its printed sheet is one A4 landscape page
        bad = []
        for width in (320, 360, 390, 1280):
            for scheme in ("light", "dark"):
                p = new(world([OTHER]), "guide.html?g=philidor-position", width, scheme, auth=False)
                r = p.evaluate("[document.title, document.querySelectorAll('.g-page .tf-b svg').length, document.querySelector('.g-btn').getAttribute('href'), document.querySelector('.g-more a').getAttribute('href'), " + wide + ", getComputedStyle(document.querySelector('#sheet')).display]")
                if r != [OTHER["title"] + " · playendgames+", 4, "./?p=T5799893&from=guide&g=philidor-position", "./?c=P1234567", True, "none"] or p.errs: bad.append([width, scheme, r, p.errs[:2]])
                p.screenshot(path=str(OUT / f"v11.0-guide-{width}-{scheme}.png"), full_page=True)
                if width == 1280 and scheme == "light":
                    pdf = p.pdf(path=str(OUT / "v11.0-guide.pdf"), prefer_css_page_size=True, print_background=True); pages = pdf.count(b"/Type /Page") - pdf.count(b"/Type /Pages")
                p.context.close()
        p = new(world([G]), "guide.html?g=lucena-position", auth=False); draft = p.inner_text(".say"); p.context.close()
        record(not bad and pages == 1 and draft.startswith("That guide isn’t here"), f"{name}: a published guide's page at every width, light and dark, and one printed page; a draft isn't shown", f"{bad} {pages} {draft}")
    except Exception as e: record(False, f"{name}: the guide's page stopped with an error", " ".join(str(e).split())[:400])
    try:   # 3: P code links, old links, and a course's guides, here and in a database from before v11.0
        got = []
        for at, old in (("?c=P1234567", False), ("?c=p1234567", False), ("?c=rooks", False), ("?c=rooks", True)):
            w = world([OTHER], old); p = new(w, at, auth=False); got.append(p.evaluate("[document.querySelector('#pcp').classList.contains('show'), document.querySelector('#pcp-body .ht').textContent, [...document.querySelectorAll('#pcp-gd a')].map(a => a.getAttribute('href'))]") + [w["asked"][-1:], p.errs[:1]]); p.screenshot(path=str(OUT / f"v11.0-shared-{old}.png")); p.context.close()
        g = ["guide.html?g=philidor-position"]
        p = new(world([OTHER])); p.evaluate("import('./js/courses.js').then(m => m.openCourse({id: 'rooks'}))"); p.wait_for_timeout(1200)
        own = p.evaluate("(() => { const a = document.querySelector('#crs-gd a'), b = a.getBoundingClientRect(), y = s => document.querySelector(s).getBoundingClientRect().y; return [a.getAttribute('href'), b.height >= 44, y('#crs-desc') < b.y && b.bottom < y('#crs-prog')]; })()"); p.screenshot(path=str(OUT / "v11.0-course.png")); p.context.close()
        link = []
        for old in (False, True):
            p = new(world([], old)); p.evaluate("import('./js/pcourses.js').then(m => { navigator.share = undefined; Object.defineProperty(navigator, 'clipboard', {value: {writeText: t => { window._t = t; return Promise.resolve(); }}}); return m.shareLinkOut(" + json.dumps({"id": "rooks", "name": "Rook endings", "positions": [1], **({} if old else {"code": "P1234567"})}) + "); })"); link.append(p.evaluate("window._t").split("?c=")[-1]); p.context.close()
        record(got == [[True, "Rook endings", g, ["rooks"], []]] * 3 + [[True, "Rook endings", [], ["rooks"], []]] and own == [g[0], True, True] and link == ["P1234567", "rooks"],
               f"{name}: a P code link and the old worded one open the course with its guides; Share gives the P code; fine in an older database", f"{got} {own} {link}")
    except Exception as e: record(False, f"{name}: course links stopped with an error", " ".join(str(e).split())[:400])


def v111_checks(browser, base_url):
    """v11.1: a guide's back arrow, board colours, headings, +Method board, courses and iPhone print; the game comes back to it"""
    import json
    name = "v11.1"; base = base_url.rsplit("/", 1)[0] + "/"
    AUTH = "localStorage.setItem('pe-howto', '1'); localStorage.setItem('pe-name-asked', '1');"
    IN = "localStorage.setItem('pe-auth', JSON.stringify({access_token: 't.e30.x', refresh_token: 'r1', expires_at: 4102444800, email: 'a@b.c'}));"
    LUC = "1K1k4/1P6/8/8/8/8/r7/2R5 w - - 0 1"; POS = {"id": "T5799893", "title": "Lucena position", "fen": LUC, "difficulty": "intermediate"}
    names = {"P1234567": "Rook endings", "P2222222": "Pawn endings", "P3333333": "Queen endings", "P4444444": "Bishop endings"}
    def guide(slug, title, heads):
        return {"id": "G1000001", "slug": slug, "title": title, "subtitle": "The most useful win to know.", "key_word": "Defend", "key_text": "Get your block ready first.", "position": POS,
                "courses": [{"code": "P1234567", "name": "Rook endings"}, {"code": "P2222222", "name": "Pawn endings"}], "boxes": [{"head": h, "text": "[board: current]\n[arrow: c1-d1 green]\nSome words about it."} for h in heads]}
    GS = {"lucena-position": {**guide("lucena-position", "The Lucena position: how to build a bridge", ["White to move and win", "Don’t rush out of the corner too soon here", "1. Check", "2. Build"]), "others": [{"slug": "philidor-position", "title": "The Philidor position"}]},
          "philidor-position": {**guide("philidor-position", "The Philidor position: how to hold", ["Hold", "Two", "Three", "Four"]), "others": [{"slug": "lucena-position", "title": "The Lucena position"}]}}
    course = {"id": "rooks", "code": "P1234567", "name": "Rook endings", "description": "Rooks", "status": "live", "kind": "official", "mine": False, "hearted": True, "level": "beginner", "positions": 1, "stages": [0, 0, 0, 0, 1]}
    def api(r):
        u = r.request.url; body = json.loads(r.request.post_data or "{}") if r.request.method == "POST" else {}
        if "/profiles?select=account_type" in u: return r.fulfill(json=[{"account_type": "admin"}])
        if "/training_courses" in u: return r.fulfill(json=[{"id": c, "code": c, "name": n, "status": "live"} for c, n in names.items()])
        if "/rpc/my_courses" in u: return r.fulfill(json={"current": "rooks", "courses": [course]})
        if "/rpc/my_course_positions" in u: return r.fulfill(json=[{**POS, "tries": 0, "wins": 0}])
        if "/rpc/guide_list" in u: return r.fulfill(json=[{"id": "G1000001", "slug": "lucena-position", "title": "The Lucena position"}])
        if "/rpc/guide_page" in u: return r.fulfill(content_type="application/json", body=json.dumps(GS.get(body["p_slug"])))
        if "/rpc/shared_position" in u: return r.fulfill(json=[POS])
        if "/rpc/admin_save_guide" in u: saved.append(body["p_guide"]); return r.fulfill(json={**body["p_guide"], "id": "G1000009", "status": "draft", "published": None, "first_published_at": None})
        r.fulfill(json=[])
    saved = []
    def new(at, width=390, scheme="light", auth=False, board=None, **kw):
        ctx = browser.new_context(viewport={"width": width, "height": 844}, color_scheme=scheme, device_scale_factor=2, **kw); ctx.route("**/stockfish-*", lambda r: r.abort()); ctx.route("**/*.supabase.co/**", api)
        ctx.add_init_script(AUTH + (IN if auth else "") + (f"localStorage.setItem('pe-board', '{board}');" if board else ""))
        p = ctx.new_page(); p.errs = []; p.on("pageerror", lambda e: p.errs.append(str(e))); p.goto(base + at); p.wait_for_timeout(1300); return p
    at = lambda p: p.url.split("/")[-1]
    def tap(p, s, ms=1300): p.click(s); p.wait_for_timeout(ms)
    G1 = "guide.html?g=lucena-position"
    try:   # 1: course → guide → game → guide → another guide → back to each, then the course; from both buttons, signed in and out
        bad = []
        for auth in (True, False):
            for btn in ("#play", "#now"):
                p = new("" if auth else "?c=P1234567", auth=auth)
                if auth: p.evaluate("import('./js/courses.js').then(m => m.openCourse({id: 'rooks'}))"); p.wait_for_timeout(900)
                got = []; tap(p, "#crs-gd a" if auth else "#pcp-gd a"); got.append(at(p)); tap(p, btn, 2200)
                got.append(p.evaluate("[document.querySelector('#home').getAttribute('aria-label'), document.querySelector('#end-home').getAttribute('aria-label'), document.querySelector('#start').classList.contains('gone'), location.search]"))
                if btn == "#now":   # leaving part-way asks first
                    p.evaluate("import('./js/state.js').then(m => { m.G.chess.move('Rd1+'); })"); p.wait_for_timeout(100); tap(p, "#home", 300); got.append(p.is_visible("#rsc")); tap(p, "#rsc-y", 1800)
                else: got.append(True); tap(p, "#home", 1800)
                got += [at(p), p.evaluate("(() => { const b = document.activeElement.getBoundingClientRect(); return ['#' + document.activeElement.id, b.top > 0 && b.bottom < innerHeight]; })()")]
                tap(p, ".g-more a[data-to]"); got.append(at(p)); tap(p, ".g-back"); got.append(at(p)); tap(p, ".g-back", 1800)
                got.append(p.evaluate("[document.querySelector('#course').classList.contains('show') ? document.querySelector('#crs-name').textContent : '', document.querySelector('#pcp').classList.contains('show') ? document.querySelector('#pcp-body .ht').textContent : '', location.search]"))
                want = [G1, ["Back to the guide", "Back to the guide", True, ""], True, G1, [btn, True], "guide.html?g=philidor-position", G1, ["Rook endings", "", ""] if auth else ["", "Rook endings", ""]]
                if got != want or p.errs: bad.append([auth, btn, got, p.errs[:2]])
                p.context.close()
        p = new(G1); tap(p, ".g-today"); direct = p.url.rstrip("#") == base; p.context.close()
        p = new("?p=T5799893"); link = p.get_attribute("#home", "aria-label"); p.context.close()
        record(not bad and direct and link == "Home", f"{name}: back from a game goes to its guide, at the button tapped, then to the guide before and the course; opened directly, Home; a shared link keeps its house", f"{bad} {direct} {link}")
    except Exception as e: record(False, f"{name}: the ways back stopped with an error", " ".join(str(e).split())[:400])
    try:   # 2: the look: order, lined-up boards, the player's board, the +Method board, courses and footer
        bad = []
        look = """(() => { const q = s => document.querySelector(s), y = e => e.getBoundingClientRect(), bds = [...document.querySelectorAll('.g-step')].map(s => [y(s.querySelector('h2')).bottom <= y(s.querySelector('svg')).top, y(s.querySelector('svg')).bottom <= y(s.querySelector('.tf-p')).top]),
          f = q('.g-play'); return {order: bds.flat().every(Boolean) && y(f.querySelector('h2')).bottom <= y(f.querySelector('svg')).top && y(q('#play')).bottom <= y(f.querySelector('.tf-p')).top,
          tops: new Set([...document.querySelectorAll('.g-step svg')].map(s => Math.round(y(s).top))).size, back: [q('.g-back').hidden, y(q('.g-today')).height, y(q('.g-today')).right <= innerWidth - 19 || [y(q('.g-today')).left, y(q('.g-today')).right, innerWidth, document.documentElement.clientWidth]], wide: document.documentElement.scrollWidth <= innerWidth,
          dark: getComputedStyle(q('.g-play rect[data-sq=b8]')).fill, sheet: getComputedStyle(q('#sheet .g-sheet')).getPropertyValue('--dark').trim(), key: [...document.querySelectorAll('.kw-q.key')].map(k => k.dataset.kw), kws: document.querySelectorAll('.kw-q span').length,
          more: [...document.querySelectorAll('.g-more a:not([data-to])')].map(a => a.textContent), foot: q('.g-foot').textContent, rights: q('.s-rights').textContent}; })()"""
        LINE = "© playendgames+ guides are free to print and share for teaching. Please don’t change or sell them."
        for width, scheme, board, dark in ((320, "light", None, "rgb(111, 140, 168)"), (390, "light", "brown", "rgb(181, 136, 99)"), (390, "dark", "brown", "rgb(154, 114, 82)"), (768, "light", "news", None), (1280, "light", "tournament", "rgb(110, 154, 85)"), (1280, "dark", None, "rgb(86, 114, 142)")):
            p = new(G1, width, scheme, board=board); r = p.evaluate(look); p.screenshot(path=str(OUT / f"v11.1-guide-{width}-{scheme}-{board}.png"), full_page=True)
            ok = r["order"] and r["tops"] == (1 if width == 1280 else r["tops"]) and r["back"] == [True, 44, True] and r["wide"] and (r["dark"] == dark if dark else "url(" in r["dark"]) and r["sheet"] == "#6F8CA8" and r["key"] == ["Defend"] and r["kws"] == 5 and r["more"] == ["Rook endings", "Pawn endings"] and r["foot"] == LINE and r["rights"] == LINE + " Chess pieces by Colin M.L. Burnett (BSD licence)."
            if not ok or p.errs: bad.append([width, scheme, board, r, p.errs[:2]])
            if width == 390:
                for w in ("Attack", "Defend"):
                    p.click(f'.kw-q[data-kw="{w}"]'); p.wait_for_timeout(700); up = p.inner_text(".kw-b strong"); p.screenshot(path=str(OUT / f"v11.1-kw-{scheme}-{w}.png")); p.keyboard.press("Enter"); p.wait_for_timeout(700)
                    if not up.startswith("What") or p.locator(".kw-f").count() or p.evaluate("document.activeElement.dataset.kw") != w: bad.append([scheme, w, up])
            p.context.close()
        record(not bad, f"{name}: each heading is over its board and the boards line up; the player's board colour, slate blue in print; the +Method board turns over, with the key word marked; the new footer", str(bad)[:900])
    except Exception as e: record(False, f"{name}: the guide's look stopped with an error", " ".join(str(e).split())[:400])
    try:   # 3: iPhone: on its side, all on one upright page with Safari's margins (A4 and US Letter); a computer's print is as it was
        ua = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.6 Mobile/15E148 Safari/604.1"; got = []
        for w, h, size, sc in (("210mm", "297mm", "a4", 182 / 232), ("8.5in", "11in", "letter", 187.9 / 232)):   # v11.2: as Safari does it: shrunk to the width, 30mm taken at the foot
            p = new(G1, user_agent=ua); p.add_style_tag(content="@page{margin:14mm 14mm 30mm!important;size:auto!important}")
            pdf = p.pdf(path=str(OUT / f"v11.1-iphone-{size}.pdf"), width=w, height=h, margin={"top": "14mm", "left": "14mm", "right": "14mm", "bottom": "30mm"}, scale=sc, print_background=True)
            p.emulate_media(media="print"); got.append([pdf.count(b"/Type /Page") - pdf.count(b"/Type /Pages"), p.evaluate("(() => { const s = document.querySelector('#sheet').getBoundingClientRect(), g = document.querySelector('#sheet .g-sheet').getBoundingClientRect(); return g.height > g.width && g.left >= s.left - 1 && g.right <= s.right + 1 && [...document.querySelectorAll('#sheet .g-sheet *')].every(e => { const r = e.getBoundingClientRect(); return r.top >= s.top - 1 && r.bottom <= s.bottom + 1; }); })()")]); p.context.close()
        p = new(G1, 1280); pdf = p.pdf(prefer_css_page_size=True, print_background=True); comp = [pdf.count(b"/Type /Page") - pdf.count(b"/Type /Pages"), p.evaluate("document.documentElement.classList.contains('g-ios')")]; p.context.close()
        record(got == [[1, True], [1, True]] and comp == [1, False], f"{name}: an iPhone prints the whole sheet on its side on one page; a computer as before", f"{got} {comp}")
    except Exception as e: record(False, f"{name}: printing stopped with an error", " ".join(str(e).split())[:400])
    try:   # 4: the admin page: up to three courses, each once; the previews' back arrow and +Method board change nothing
        p = new("guides-admin.html#new", auth=True); n = lambda: p.locator("#g-crs select").count(); steps = [n()]
        for i, c in enumerate(("P1234567", "P2222222", "P3333333")): p.select_option(f'[name="course{i}"]', c); steps.append(n())
        twice = p.locator('[name="course1"] option[value="P1234567"]').count(); p.screenshot(path=str(OUT / "v11.1-courses.png"), full_page=True)
        p.select_option('[name="course0"]', ""); left = p.evaluate("[...document.querySelectorAll('#g-crs select')].map(s => s.value)"); p.fill('[name="title"]', "A guide"); p.click('.ga-kw [data-kw="Weaken"]')
        p.click('[data-v="web"]'); p.wait_for_timeout(200); p.click(".ga-web .g-today"); p.click('.ga-web .kw-q[data-kw="Attack"]'); p.wait_for_timeout(700); turned = p.locator(".ga-web .kw-f.on").count(); stay = "guides-admin" in p.url
        p.click("#g-save"); p.wait_for_timeout(500); d = saved[-1] if saved else {}
        record(steps == [1, 2, 3, 3] and twice == 0 and left == ["P2222222", "P3333333", ""] and turned == 1 and stay and d.get("courses") == ["P2222222", "P3333333"] and d.get("course") == "P2222222" and d.get("key_word") == "Weaken" and not p.errs,
               f"{name}: a guide can have up to three courses, each once; its previews can be tapped safely", f"{steps} {twice} {left} {turned} {stay} {d.get('courses')} {d.get('key_word')} {p.errs[:2]}"); p.context.close()
    except Exception as e: record(False, f"{name}: a guide's courses stopped with an error", " ".join(str(e).split())[:400])


def v113_checks(browser, base_url):
    """v11.3: a guide opens its game, and its course, without the start screen; guides counted on the course cards; Today's endgame, the daily box and Share"""
    import json, time
    name = "v11.3"; base = base_url.rsplit("/", 1)[0] + "/"
    AUTH = "localStorage.setItem('pe-howto', '1'); localStorage.setItem('pe-name-asked', '1');"
    IN = "localStorage.setItem('pe-auth', JSON.stringify({access_token: 't.e30.x', refresh_token: 'r1', expires_at: 4102444800, email: 'a@b.c'}));"
    LUC = "1K1k4/1P6/8/8/8/8/r7/2R5 w - - 0 1"; POS = {"id": "T5799893", "title": "Lucena position", "fen": LUC, "difficulty": "intermediate"}
    names = {"P1234567": "Rook endings", "P2222222": "Pawn endings", "P3333333": "Queen endings", "P4444444": "Bishop endings"}
    def guide(slug, title, heads):
        return {"id": "G1000001", "slug": slug, "title": title, "subtitle": "The most useful win to know.", "key_word": "Defend", "key_text": "Get your block ready first.", "position": POS,
                "courses": [{"code": "P1234567", "name": "Rook endings"}, {"code": "P2222222", "name": "Pawn endings"}], "boxes": [{"head": h, "text": "[board: current]\n[arrow: c1-d1 green]\nSome words about it."} for h in heads]}
    GS = {"lucena-position": {**guide("lucena-position", "The Lucena position: how to build a bridge", ["White to move and win", "Don’t rush out of the corner too soon here", "1. Check", "2. Build"]), "others": [{"slug": "philidor-position", "title": "The Philidor position"}]},
          "philidor-position": {**guide("philidor-position", "The Philidor position: how to hold", ["Hold", "Two", "Three", "Four"]), "others": [{"slug": "lucena-position", "title": "The Lucena position"}]}}
    course = {"id": "rooks", "code": "P1234567", "name": "Rook endings", "description": "Rooks", "status": "live", "kind": "official", "mine": False, "hearted": True, "level": "beginner", "positions": 1, "stages": [0, 0, 0, 0, 1]}
    def api(r):
        u = r.request.url; body = json.loads(r.request.post_data or "{}") if r.request.method == "POST" else {}
        if "/profiles?select=account_type" in u: return r.fulfill(json=[{"account_type": "admin"}])
        if "/training_courses" in u: return r.fulfill(json=[{"id": c, "code": c, "name": n, "status": "live"} for c, n in names.items()])
        if "/rpc/my_courses" in u: return r.fulfill(json={"current": "rooks", "courses": [course]})
        if "/rpc/my_course_positions" in u: return r.fulfill(json=[{**POS, "tries": 0, "wins": 0}])
        if "/rpc/guide_list" in u: return (r.abort() if state.get("off") else r.fulfill(json=[{"id": "G1", "slug": "a", "title": "A", "courses": ["P1234567", "P2222222"]}, {"id": "G2", "slug": "b", "title": "B", "courses": ["P1234567"]}] if "p_course" not in body else [{"id": "G1000001", "slug": "lucena-position", "title": "The Lucena position"}]))
        if "/rpc/guide_page" in u: return r.fulfill(content_type="application/json", body=json.dumps(GS.get(body["p_slug"])))
        if "/rpc/shared_position" in u:
            if state.get("none"): return r.abort()
            time.sleep(.6); return r.fulfill(json=[POS])
        if "/rpc/admin_save_guide" in u: saved.append(body["p_guide"]); return r.fulfill(json={**body["p_guide"], "id": "G1000009", "status": "draft", "published": None, "first_published_at": None})
        r.fulfill(json=[])
    saved = []; state = {}
    def new(at, width=390, scheme="light", auth=False, board=None, **kw):
        ctx = browser.new_context(viewport={"width": width, "height": 844}, color_scheme=scheme, device_scale_factor=2, **kw); ctx.route("**/stockfish-*", lambda r: r.abort()); ctx.route("**/*.supabase.co/**", api)
        ctx.add_init_script(AUTH + (IN if auth else "") + (f"localStorage.setItem('pe-board', '{board}');" if board else ""))
        p = ctx.new_page(); p.errs = []; p.on("pageerror", lambda e: p.errs.append(str(e))); p.goto(base + at); p.wait_for_timeout(1300); return p
    at = lambda p: p.url.split("/")[-1]
    def tap(p, s, ms=1300): p.click(s); p.wait_for_timeout(ms)
    G1 = "guide.html?g=lucena-position"
    # what could be seen, and when: the start screen, every 20 ms from the first paint
    WATCH = """window.__seen = []; setInterval(() => { const s = document.querySelector('#start'); if (!s || !document.body) return; const v = getComputedStyle(document.body).visibility === 'visible';
      const over = ['#course', '#pick'].some(q => { const e = document.querySelector(q); return e && e.classList.contains('show'); });
      if (v && !s.classList.contains('gone') && getComputedStyle(s).display !== 'none' && !over) window.__seen.push(Math.round(performance.now())); }, 20);"""
    try:   # 1: no start screen on the way to the game or back to the course; a shared link, and no connection, as before
        bad = []
        for auth in (False, True):
            p = new(G1, auth=auth); p.add_init_script(WATCH); tap(p, "#play", 2000)
            got = p.evaluate("[window.__seen.length, document.querySelector('#start').classList.contains('gone'), getComputedStyle(document.body).visibility, document.querySelector('#home').getAttribute('aria-label')]")
            p.click("#home"); p.wait_for_timeout(1500); ring = p.evaluate("[document.activeElement.id, getComputedStyle(document.activeElement).outlineWidth, getComputedStyle(document.activeElement).outlineStyle]"); p.keyboard.press("Shift"); key = p.evaluate("getComputedStyle(document.activeElement).outlineStyle")
            if got != [0, True, "visible", "Back to the guide"] or ring[0] != "play" or ring[2] != "none" and ring[1] != "0px" or key != "solid" or p.errs: bad.append([auth, got, ring, key, p.errs[:2]])
            p.context.close()
        for me in ("1", "courses"):
            p = new("privacy.html", auth=True); p.add_init_script(WATCH); p.goto(base + "?c=rooks&me=" + me); p.wait_for_timeout(1500)
            got = p.evaluate("[window.__seen.length, document.querySelector('#course').classList.contains('show'), getComputedStyle(document.body).visibility, location.search]")
            if got != [0, True, "visible", ""] or p.errs: bad.append([me, got, p.errs[:2]])
            p.context.close()
        p = new("privacy.html"); p.goto(base + "?c=P1234567&me=1"); p.wait_for_timeout(900); out = p.evaluate("[getComputedStyle(document.body).visibility, ['#pcp', '#course'].some(q => document.querySelector(q).classList.contains('show'))]"); p.context.close()
        p = new("privacy.html"); p.add_init_script(WATCH); p.goto(base + "?p=T5799893"); p.wait_for_timeout(2000); link = p.evaluate("window.__seen.length") > 0; p.context.close()
        state["none"] = 1; p = new("?p=T5799893&from=guide&g=lucena-position"); none = p.evaluate("[getComputedStyle(document.body).visibility, document.querySelector('#start').classList.contains('gone')]"); p.context.close(); state.clear()
        ctx = browser.new_context(viewport={"width": 390, "height": 844}); ctx.route("**/*.supabase.co/**", api); p = ctx.new_page(); p.goto(base + "?p=T5799893&from=guide&g=lucena-position"); p.wait_for_timeout(2000)
        first = p.evaluate("[document.querySelector('#howto').classList.contains('show'), localStorage.getItem('pe-howto'), document.querySelector('#start').classList.contains('gone')]"); ctx.close()
        record(not bad and out == ["visible", True] and link and none == ["visible", False] and first == [False, None, True], f"{name}: a guide's Play opens the game, and its back arrow the course, without the start screen; no connection and shared links as before", f"{bad} {out} {link} {none} {first}")
    except Exception as e: record(False, f"{name}: straight to the game stopped with an error", " ".join(str(e).split())[:400])
    try:   # 2: the guides on the course cards
        line = lambda p: p.evaluate("[...document.querySelectorAll('#pcs-list [data-card]')].map(c => [c.dataset.card, [...c.querySelectorAll('.pc-mt')].map(m => m.textContent).join('|')])"); res = []
        for off in (False, True):
            if off: state["off"] = 1
            p = new("", 320, auth=True); p.evaluate("import('./js/pcourses.js').then(m => m.openMyCourses())"); p.wait_for_timeout(1300); res.append(dict(line(p))); wide = p.evaluate("document.querySelector('#pcs').scrollWidth <= innerWidth")
            if not off: p.screenshot(path=str(OUT / "v11.3-cards-320.png"))
            errs = p.errs[:2]; p.context.close()
        state.clear(); a, z = res
        record("2 guides" in a.get("rooks", "") and a["rooks"].split("|")[:2] == ["1 position", "2 guides"] and not any("guide" in v for v in z.values()) and wide and not errs, f"{name}: a course's card says how many guides it has; none, or no answer, and the line is as it was", f"{a} {z} {wide} {errs}")
    except Exception as e: record(False, f"{name}: the course cards stopped with an error", " ".join(str(e).split())[:400])
    try:   # 3, 4: the top right, the daily box and Share
        bad = []
        for width, scheme in ((320, "light"), (390, "dark"), (1280, "light")):
            p = new(G1, width, scheme); p.evaluate("window.__sh = []; Object.defineProperty(navigator, 'share', {configurable: true, value: d => { window.__sh.push(d); return Promise.resolve(); }})")
            top = p.evaluate("[document.querySelector('.g-today').hidden, document.querySelector('.g-back').hidden, document.documentElement.scrollWidth <= innerWidth, document.querySelector('.g-daily .g-btn').textContent, document.querySelector('.g-daily').textContent.includes('daily chess endgame') && document.querySelector('.g-daily').textContent.includes('practise chess endgames against the computer') && document.querySelector('.g-daily').textContent.includes('chess endgame trainer')]")
            tap(p, "[data-gshare]", 200); sh = p.evaluate("window.__sh")
            p.evaluate("Object.defineProperty(navigator, 'share', {configurable: true, value: undefined}); Object.defineProperty(navigator, 'clipboard', {configurable: true, value: {writeText: t => { window.__cp = t; return Promise.resolve(); }}})"); tap(p, "[data-gshare]", 200); said = p.evaluate("[window.__cp, document.querySelector('.g-said').textContent]")
            p.evaluate("Object.defineProperty(navigator, 'clipboard', {configurable: true, value: {writeText: () => Promise.reject()}})"); tap(p, "[data-gshare]", 200); shown = p.inner_text(".g-said")
            p.locator(".g-now").scroll_into_view_if_needed(); p.screenshot(path=str(OUT / f"v11.3-guide-{width}.png"), full_page=True)
            if top != [False, True, True, "See today’s endgame", True] or sh != [{"title": "The Lucena position: how to build a bridge", "url": base + G1}] or said != [base + G1, "Link copied"] or shown != base + G1 or p.errs: bad.append([width, top, sh, said, shown, p.errs[:2]])
            p.context.close()
        p = new("?c=P1234567"); tap(p, "#pcp-gd a"); arrow = p.evaluate("[document.querySelector('.g-today').hidden, document.querySelector('.g-back').hidden]"); p.context.close()
        record(not bad and arrow == [True, False], f"{name}: Today's endgame at the top of a guide opened directly, the arrow from a course; the daily box; Share, or the link copied", f"{bad} {arrow}"[:900])
    except Exception as e: record(False, f"{name}: the guide's links stopped with an error", " ".join(str(e).split())[:400])


def v114_checks(browser, base_url):
    """v11.4: a guide's boards can be played, against the tablebase's answers; nothing saved and no Stockfish"""
    import json
    from urllib.parse import unquote
    name = "v11.4"; base = base_url.rsplit("/", 1)[0] + "/"
    AUTH = "localStorage.setItem('pe-howto', '1');"; IN = "localStorage.setItem('pe-auth', JSON.stringify({access_token: 't.e30.x', refresh_token: 'r1', expires_at: 4102444800, email: 'a@b.c'}));"
    KP = "8/8/3k4/8/2K5/8/3P4/8 w - - 0 1"; POS = {"id": "T6105548", "title": "King in front of the pawn", "fen": KP, "difficulty": "beginner"}
    def guide(slug, boards): return {"id": "G1000001", "slug": slug, "title": "King and pawn: " + slug, "subtitle": "Sub.", "key_word": "Attack", "key_text": "Why.", "position": POS, "courses": [], "others": [],
        "boxes": [{"head": str(i + 1), "text": f"[board: {b}]\n[square: d5 green]\nSome words."} for i, b in enumerate(["current"] + boards)]}
    GS = {"one": guide("one", ["8/8/4k3/8/3K4/8/3P4/8 w - - 0 1", "3k4/8/3K4/8/8/Q7/8/8", "8/8/8/8/4p3/4k3/7r/R3K3 b - - 0 1"]),
          "two": guide("two", ["8/8/8/8/3kp3/R7/7r/4K3 b - - 0 1", "8/8/2k5/8/2KP4/8/8/8 w - - 0 1", "rnb1k3/ppp5/8/8/8/8/PPP5/4K3 w - - 0 1"]),
          "three": guide("three", ["4k3/8/8/8/8/8/4R3/4K3 w - - 0 1", "8/8/8/8/8/8/8/4K3 w - - 0 1", "7k/5K2/8/6Q1/8/8/8/8 b - - 0 1"])}
    asked, sf, state, saved = [], [], {}, []
    TB = {"8/8/4k3/8/3K4/8/3P4/8 w": ("win", "d4c5"), "8/8/4k3/2K5/8/8/3P4/8 b": ("loss", "e6d7"), "8/3k4/8/2K5/8/8/3P4/8 w": ("win", "c5d5"), "8/3k4/8/2K5/3P4/8/8/8 b": ("draw", "d7c7"), "8/2k5/8/2K5/3P4/8/8/8 w": ("draw", "c5d5"),
          "3k4/8/3K4/8/8/Q7/8/8 w": ("win", "a3a8"), "8/8/8/8/4p3/4k3/7r/R3K3 b": ("win", "h2h1")}
    def tb(r):
        fen = unquote(r.request.url.split("fen=")[1]); asked.append(fen); k = " ".join(fen.split(" ")[:2])
        if state.get("off"): return r.abort()
        cat, mv = TB.get(k) or ("draw", ("h2g2" if "/7r/" in k else "g2h2") if "r" in k.split(" ")[0] else "c6d6" if "/2k5/" in k else "d6c6")
        r.fulfill(json={"category": cat, "dtm": None, "moves": [{"uci": mv, "category": {"win": "loss", "loss": "win", "draw": "draw"}[cat]}]}, headers={"Access-Control-Allow-Origin": "*"})
    def api(r):
        u = r.request.url; body = json.loads(r.request.post_data or "{}") if r.request.method == "POST" else {}
        if "/profiles?select=account_type" in u: return r.fulfill(json=[{"account_type": "admin"}])
        if "/positions?select=" in u: return r.fulfill(json=[POS])
        if "/rpc/guide_page" in u: return r.fulfill(content_type="application/json", body=json.dumps(GS.get(body["p_slug"])))
        if "/rpc/" in u and "guide" not in u and r.request.method == "POST": saved.append(u)
        r.fulfill(json=[])
    def new(at, width=390, auth=False, **kw):
        ctx = browser.new_context(viewport={"width": width, "height": 844}, device_scale_factor=2, **kw); ctx.route("**/stockfish-*", lambda r: (sf.append(1), r.abort())); ctx.route("**/*.supabase.co/**", api); ctx.route("**/tablebase.lichess.ovh/**", tb)
        ctx.add_init_script(AUTH + (IN if auth else "")); p = ctx.new_page(); p.errs = []; p.on("pageerror", lambda e: p.errs.append(str(e))); p.goto(base + at); p.wait_for_timeout(900); return p
    B = lambda n: f".g-step:nth-child({n - 1})"
    def tap(p, n, *sqs, wait=850):
        for q in sqs:
            r = p.evaluate(f"(() => {{ const e = document.querySelector('{B(n)} svg.gp-bd'); e.scrollIntoView({{block: 'center'}}); const r = e.getBoundingClientRect(); return [r.left, r.top, r.width / 8]; }})()")
            p.mouse.click(r[0] + ("abcdefgh".index(q[0]) + .5) * r[2], r[1] + (8 - int(q[1]) + .5) * r[2]); p.wait_for_timeout(40)
        p.wait_for_timeout(wait)
    say = lambda p, n: p.inner_text(f"{B(n)} .gp-say").strip()
    men = lambda p, n: " ".join(sorted(p.evaluate(f"[...document.querySelectorAll('{B(n)} [data-at]')].map(i => i.dataset.at)")))
    marks = lambda p, n: p.locator(f"{B(n)} svg rect[rx]").count()
    btns = lambda p, n: p.evaluate(f"[...document.querySelectorAll('{B(n)} .gp-bar button')].filter(b => !b.hidden).map(b => b.textContent + (b.disabled ? '-' : ''))")
    well = lambda p, n: p.evaluate(f"(() => {{ const w = document.querySelector('{B(n)} .gp-well'); return w.hidden ? '' : w.innerText.replace(/\\s+/g, ' '); }})()")
    try:   # 1: a win kept, let go and taken back; mate; Black's mate; Reset
        p = new("guide.html?g=one"); got = [[say(p, n) for n in (2, 3, 4)], btns(p, 2), len(asked), p.locator(".g-play .gp-bar").count()]
        p.click(f"{B(2)} .gp-go"); p.wait_for_timeout(300); got.append([say(p, 2), btns(p, 2), marks(p, 2)])
        tap(p, 2, "d4", "c5"); got.append([say(p, 2), men(p, 2), p.locator(f"{B(2)} .gp-good").count(), p.locator(f"{B(2)} .gp-last").count(), btns(p, 2)])
        tap(p, 2, "d2", "d4"); got.append([say(p, 2), men(p, 2), p.locator(f"{B(2)} .gp-bad").count()]); p.locator(B(2)).screenshot(path=str(OUT / "v11.4-slip.png"))
        p.click(f"{B(2)} .gp-tb"); p.wait_for_timeout(200); got.append([say(p, 2), men(p, 2)]); p.click(f"{B(2)} .gp-tb"); p.wait_for_timeout(200); got.append([say(p, 2), btns(p, 2), marks(p, 2)])
        tap(p, 3, "a3", "a8", wait=1500); a = [say(p, 3), well(p, 3)]; p.locator(B(3)).screenshot(path=str(OUT / "v11.4-well.png")); p.wait_for_timeout(3400); got.append(a + [well(p, 3), p.evaluate(f"document.querySelector('{B(3)} svg').style.visibility")])
        p.click(f"{B(4)} .gp-go"); p.wait_for_timeout(1000); got.append([say(p, 4), well(p, 4)]); p.click(f"{B(4)} .gp-re"); got.append([say(p, 4), btns(p, 4)])
        want = [["White to move", "White to move", "Black to move"], ["Play from here"], 0, 0, ["Your move: tap a piece (winning)", ["Takeback-", "Reset"], 0], ["Your move (winning)", "c5 d2 d7", 2, 2, ["Takeback", "Reset"]],
                ["Oops, that let the win go. (draw)", "c5 c7 d4", 2], ["Your move (winning)", "c5 d2 d7"], ["White to move", ["Play from here"], 1], ["Checkmate in 1 move.", "Well done! Checkmate in 1 move", "", ""], ["Checkmate. Black wins.", ""], ["Black to move", ["Play from here"]]]
        print_ok = p.evaluate("document.querySelectorAll('#sheet image').length") > 0
        record(got == want and not sf and not saved and not p.errs and print_ok, f"{name}: a guide's boards play on: green, red, Takeback, Well done and Reset; no Stockfish, nothing saved", f"{[g for g, w in zip(got, want) if g != w]} {len(sf)} {saved[:2]} {p.errs[:2]}"); p.context.close()
    except Exception as e: record(False, f"{name}: playing a guide's board stopped with an error", " ".join(str(e).split())[:400])
    try:   # 2: a draw held, the best there was, boards that can't be played
        p = new("guide.html?g=two", 320); p.click(f"{B(2)} .gp-go"); p.wait_for_timeout(900); got = [say(p, 2)]
        for i in range(8):
            tap(p, 2, *(("a3", "b3") if i % 2 == 0 else ("b3", "a3")))
            if "draw." in say(p, 2): break
        p.wait_for_timeout(500); got += [say(p, 2), well(p, 2)]
        for i in range(8):
            tap(p, 3, *(("c4", "c3") if i % 2 == 0 else ("c3", "c4")))
            if "draw." in say(p, 3): break
        p.wait_for_timeout(1100); got += [say(p, 3), well(p, 3), p.locator(f"{B(4)} .gp-bar").count(), p.evaluate("document.documentElement.scrollWidth <= innerWidth"), p.errs[:2]]; p.screenshot(path=str(OUT / "v11.4-320.png")); p.context.close()
        p = new("guide.html?g=three"); none = [p.locator(B(n) + " .gp-bar").count() for n in (2, 3, 4)]; p.context.close()
        want = ["Your move (draw)", "The same position three times: a draw.", "Well done! You held the draw", "The same position three times: a draw.", "It’s a draw That’s the best White can do here", 0, True, []]
        record(got == want and none == [0, 0, 1], f"{name}: a draw held, and a draw that was the best there was; more than 7 pieces, or a side to move that can't be, stays a picture", f"{got} {none}")
    except Exception as e: record(False, f"{name}: a guide's drawn boards stopped with an error", " ".join(str(e).split())[:400])
    try:   # 3: no connection; the keyboard; Reduce Motion
        state["off"] = 1; p = new("guide.html?g=one"); p.click(f"{B(2)} .gp-go"); p.wait_for_timeout(300); got = [say(p, 2)[:14], btns(p, 2)]; tap(p, 2, "d4", "c5", wait=300); got += [say(p, 2)[:14], btns(p, 2), marks(p, 2)]
        state.clear(); tap(p, 2, "d4", "c5"); got.append(say(p, 2)); state["off"] = 1; tap(p, 2, "d2", "d4", wait=300); got += [say(p, 2)[:14], men(p, 2)]; state.clear(); tap(p, 2, "d2", "d4"); got.append(say(p, 2)); errs = p.errs[:2]; p.context.close()
        p = new("guide.html?g=one", reduced_motion="reduce"); p.focus(f"{B(3)} svg")
        for k in ("ArrowUp", "ArrowUp", "ArrowUp", "ArrowLeft", "ArrowLeft", "ArrowLeft", "ArrowLeft"): p.keyboard.press(k)
        read = p.inner_text(f"{B(3)} .gp-at"); p.keyboard.press("Enter")
        for _ in range(5): p.keyboard.press("ArrowUp")
        p.keyboard.press("Enter"); p.wait_for_timeout(300); got += [read, say(p, 3), well(p, 3), errs + p.errs[:2]]; p.context.close()
        want = ["Couldn’t get t", ["Play from here"], "Couldn’t get t", ["Play from here"], 1, "Your move (winning)", "Couldn’t get t", "c5 d2 d7", "Oops, that let the win go. (draw)", "a3, white queen", "Checkmate in 1 move.", "Well done! Checkmate in 1 move", []]
        record(got == want, f"{name}: with no connection the move is put back and it says so; by keyboard; without movement", f"{got}")
    except Exception as e: record(False, f"{name}: a guide's board offline stopped with an error", " ".join(str(e).split())[:400])
    try:   # 4: the admin page's preview
        p = new("guides-admin.html#new", auth=True); p.fill('[name="title"]', "A guide"); p.fill('[name="position_id"]', "T6105548"); p.wait_for_timeout(300)
        p.locator(".ga-box").nth(1).evaluate("e => e.open = true") if p.locator("details.ga-box").count() else None
        p.evaluate("t => { const a = document.querySelectorAll('textarea[data-k=text]')[1]; a.value = t; a.dispatchEvent(new Event('input', {bubbles: true})); }", "[board: 8/8/4k3/8/3K4/8/3P4/8 w - - 0 1]\nWords")
        p.click('[data-v="web"]'); p.wait_for_timeout(500); b = ".ga-web " + B(2); had = p.locator(b + " .gp-go").count(); p.click(b + " .gp-go"); p.wait_for_timeout(400); got = [had, p.inner_text(b + " .gp-say").strip(), "#new" in p.url, p.errs[:2]]; p.context.close()
        record(got == [1, "Your move: tap a piece (winning)", True, []], f"{name}: the admin page's preview can be played", f"{got}")
    except Exception as e: record(False, f"{name}: the preview's boards stopped with an error", " ".join(str(e).split())[:400])


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--site", required=True, help="folder with the version being checked (served as the site root)")
    ap.add_argument("--base", help="folder with the version to compare screens with")
    ap.add_argument("--page", default="/", help="address of the page within the site being checked")
    ap.add_argument("--base-page", help="address of the page within the base site (default: same as --page)")
    args = ap.parse_args()
    OUT.mkdir(parents=True, exist_ok=True)
    new_url = serve(args.site) + args.page
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.environ.get('CHROME') or None)
        if args.base:
            compare_screens(browser, serve(args.base) + (args.base_page or args.page), new_url)
        else:
            shoot_only(browser, new_url)
        play_throughs(browser, new_url)
        position_card(browser, new_url)
        back_to_games(browser, new_url)
        level_badges(browser, new_url)
        streak_screen(browser, new_url)
        streak_from_start(browser, new_url)
        flip_no_jump(browser, new_url)
        clock_warnings(browser, new_url)
        admin_page(browser, new_url)
        delete_account(browser, new_url)
        profile_form(browser, new_url)
        reports_page(browser, new_url)
        layout_v512(browser, new_url)
        training(browser, new_url)
        daily_tip_and_count(browser, new_url)
        sign_in_renews(browser, new_url)
        key_moments(browser, new_url)
        tablebase(browser, new_url)
        stockfish_loads(browser, new_url)
        v65_checks(browser, new_url)
        v66_checks(browser, new_url)
        v67_checks(browser, new_url)
        v68_checks(browser, new_url)
        v615_checks(browser, new_url)
        v616_checks(browser, new_url)
        v72_checks(browser, new_url)
        v73_checks(browser, new_url)
        v80_checks(browser, new_url)
        v84_checks(browser, new_url)
        v85_checks(browser, new_url)
        v86_checks(browser, new_url)
        v87_checks(browser, new_url)
        v88_checks(browser, new_url)
        v89_checks(browser, new_url)
        v891_checks(browser, new_url)
        v90_checks(browser, new_url)
        v91_checks(browser, new_url)
        v94_checks(browser, new_url)
        v96_checks(browser, new_url)
        v97_checks(browser, new_url)
        v98_checks(browser, new_url)
        v99_checks(browser, new_url)
        v100_checks(browser, new_url)
        v101_checks(browser, new_url)
        v102_checks(browser, new_url)
        v103_checks(browser, new_url)
        v104_checks(browser, new_url)
        v105_checks(browser, new_url)
        v106_checks(browser, new_url)
        v107_checks(browser, new_url)
        v108_checks(browser, new_url)
        v109_checks(browser, new_url)
        v1010_checks(browser, new_url)
        v1011_checks(browser, new_url)
        v1012_checks(browser, new_url)
        v1013_checks(browser, new_url)
        v110_checks(browser, new_url)
        v111_checks(browser, new_url)
        v113_checks(browser, new_url)
        v114_checks(browser, new_url)
        own_files_only(browser, new_url)
        browser.close()

    failed = [r for r in results if not r[0]]
    lines = [f"## playendgames+ checks: {'all passed' if not failed else f'{len(failed)} failed'}", "",
             "| | Check | Detail |", "|---|---|---|"]
    lines += [f"| {'✅' if ok else '❌'} | {name} | {detail} |" for ok, name, detail in results]
    summary = "\n".join(lines) + "\n"
    print("\n" + summary)
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as f:
            f.write(summary)
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()

