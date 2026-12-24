#!/usr/bin/env python3
"""Packs web/ into one file with the simulation: docs/demo/index.html. The landing page docs/index.html shows it.

Run "npm run build" in ui/ first, build.sh does both."""
import base64, pathlib, re
root = pathlib.Path(__file__).resolve().parent.parent
web = root / "web"
css = re.sub(r"url\(\./(golos-[\w-]+\.woff2)\)",
             lambda m: "url(data:font/woff2;base64," + base64.b64encode((web / m[1]).read_bytes()).decode() + ")",
             (web / "index.css").read_text("utf-8"))
js = (web / "app.js").read_text("utf-8").replace("</script", "<\\/script")
assert "<!--" not in js, "an HTML comment inside the script would break the page"
page = (web / "index.html").read_text("utf-8")


def put(tag, text):
    global page
    page, n = re.subn(tag, lambda _: text, page)
    assert n == 1, f"{tag} was found {n} times in web/index.html"


put(r'<link rel="stylesheet"[^>]*>', "<style>\n" + css + "</style>")
put(r'<script type="module"[^>]*></script>',
    "<script>window.GPUBOARD_DEMO = true;</script>\n<script type=\"module\">\n" + js + "</script>")
assert css.count("url(data:") == 2 and "./app.js" not in page and "./index.css" not in page
(root / "docs" / "demo").mkdir(parents=True, exist_ok=True)
(root / "docs" / "demo" / "index.html").write_text(page, "utf-8", newline="\n")
for f in ("golos-latin.woff2", "golos-cyrillic.woff2", "FONT-LICENSE.txt"):
    (root / "docs" / f).write_bytes((web / f).read_bytes())
