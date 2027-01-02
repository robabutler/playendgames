"""playendgames+ guides: makes the website's pages and PDFs (from v11.0). Run by the guides' own repository, see README.md.

    python tools/guides/build.py --site . --out dist          (every published guide on live)
    python tools/guides/build.py --site . --out dist --data guides.json      (from a file, for a test)

It opens the app's own js/guide.js in Chrome, so a page here is exactly what the admin page showed, and writes
dist/guides/: index.html, <address>.html and <address>.pdf for each guide, sitemap.xml, guide.css, boards.css and the fonts.
The back arrow, the player's board colour and the +Method board's taps use the app's own /js/guidepage.js, on the same website."""
import argparse, functools, html, http.server, json, os, re, shutil, threading, urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright

SITE = "https://playendgames.com"
ap = argparse.ArgumentParser(); ap.add_argument("--site", default="."); ap.add_argument("--out", default="dist"); ap.add_argument("--data")
a = ap.parse_args(); site = Path(a.site).resolve(); out = Path(a.out).resolve() / "guides"

def ask(fn, body):   # live's public address and key, as js/session.js has them
    src = (site / "js/session.js").read_text()
    url, key = re.search(r'SB_URL = .*?: "([^"]+)"', src).group(1), re.search(r'SB_KEY = .*?: "([^"]+)"', src).group(1)
    r = urllib.request.Request(f"{url}/rest/v1/rpc/{fn}", json.dumps(body).encode(), {"apikey": key, "Authorization": "Bearer " + key, "Content-Type": "application/json"})
    return json.load(urllib.request.urlopen(r, timeout=30))

guides = json.loads(Path(a.data).read_text()) if a.data else [ask("guide_page", {"p_slug": g["slug"]}) for g in ask("guide_list", {})]
guides = [g for g in guides if g]
for g in guides: assert re.fullmatch(r"[a-z0-9]+(-[a-z0-9]+)*", g["slug"]), "Not a web address: " + g["slug"]
if out.exists(): shutil.rmtree(out)
(out / "fonts").mkdir(parents=True)
shutil.copy(site / "guide.css", out); shutil.copy(site / "boards.css", out); shutil.copy(site / "favicon.png", out); shutil.copy(site / "og-image-v4.png", out)
for f in re.findall(r"fonts/([\w-]+\.woff)", (site / "guide.css").read_text()): shutil.copy(site / "fonts" / f, out / "fonts")

def page(title, about, slug, body):
    t, d, u = html.escape(title), html.escape(about, True), f"{SITE}/guides" + (f"/{slug}" if slug else "/")
    return f"""<!DOCTYPE html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>{t} · playendgames+</title>
<meta name="description" content="{d}">
<link rel="canonical" href="{u}">
<meta property="og:type" content="article"><meta property="og:site_name" content="playendgames+"><meta property="og:title" content="{t}"><meta property="og:description" content="{d}"><meta property="og:url" content="{u}"><meta property="og:image" content="{SITE}/guides/og-image-v4.png">
<link rel="icon" type="image/png" href="/guides/favicon.png">
<script>try{{var b=localStorage.getItem("pe-board");if(b&&b!=="news")document.documentElement.dataset.board=b;var t=localStorage.getItem("pe-theme");if(t==="light"||t==="dark")document.documentElement.dataset.theme=t}}catch(e){{}}</script>
<link rel="stylesheet" href="/guides/boards.css">
<link rel="stylesheet" href="/guides/guide.css">
<style>html{{-webkit-tap-highlight-color:transparent}}body{{margin:0;background:#E6EAEE}}@media (prefers-color-scheme:dark){{:root:not([data-theme="light"]) body{{background:#12181F}}}}:root[data-theme="dark"] body{{background:#12181F}}</style>
</head>
<body{f' data-guide="{slug}"' if slug else ""}>{body}{'<script type="module" src="/js/guidepage.js"></script>' if slug else ""}</body>
</html>
"""

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *x): pass
srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(site))); threading.Thread(target=srv.serve_forever, daemon=True).start()
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get("CHROME") or None); pg = b.new_page(viewport={"width": 1280, "height": 900})
    pg.goto(f"http://127.0.0.1:{srv.server_port}/guide.html?g=none"); pg.evaluate("import('./js/guide.js').then(m => { window.M = m; })")
    for g in guides:
        body = pg.evaluate("g => M.guideHtml(g, {to: s => '/guides/' + s, pdf: '/guides/' + g.slug + '.pdf'})", g)
        (out / f"{g['slug']}.html").write_text(page(g["title"], g["subtitle"], g["slug"], body))
        over = pg.evaluate("async g => { document.body.innerHTML = M.sheetHtml(g); await document.fonts.ready; return M.sheetOver(document.body.firstElementChild); }", g)
        assert not over, f"{g['slug']}: the sheet doesn't fit ({over})"
        pg.pdf(path=str(out / f"{g['slug']}.pdf"), prefer_css_page_size=True, print_background=True)
    rows = "".join(f'<a href="/guides/{g["slug"]}">{html.escape(g["title"])}</a>' for g in sorted(guides, key=lambda g: g["title"]))
    about = "One-page guides to the endgames worth knowing, each with boards, a page to print and the position to play against the computer."
    (out / "index.html").write_text(page("Chess endgame guides", about, "", f'<div class="g-page"><header class="g-top"><a href="{SITE}/" aria-label="playendgames+ home"><span class="g-logo">play<b>endgames</b><i>+</i></span></a></header><main><div class="g-intro"><h1>Chess endgame guides</h1><p>{about}</p></div><section class="g-more">{rows}</section><p>{pg.evaluate("M.ABOUT")}</p></main><footer class="g-foot"><p>{pg.evaluate("M.RIGHTS")}</p></footer></div>'))
    b.close()
day = lambda g: f"<lastmod>{g['published_at'][:10]}</lastmod>" if g.get("published_at") else ""
(out / "sitemap.xml").write_text('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + f"<url><loc>{SITE}/guides/</loc></url>\n" + "".join(f"<url><loc>{SITE}/guides/{g['slug']}</loc>{day(g)}</url>\n" for g in guides) + "</urlset>\n")
print(f"{len(guides)} guides in {out}")
