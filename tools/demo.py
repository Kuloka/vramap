#!/usr/bin/env python3
"""Packs web/ into one file with the simulation: docs/index.html, ready for GitHub Pages."""
import base64, pathlib, re
root = pathlib.Path(__file__).resolve().parent.parent
web = root / "web"
css = re.sub(r"url\((golos-[\w-]+\.woff2)\)",
             lambda m: "url(data:font/woff2;base64," + base64.b64encode((web / m[1]).read_bytes()).decode() + ")",
             (web / "style.css").read_text("utf-8"))
page = (web / "index.html").read_text("utf-8")
page = page.replace('<link rel="stylesheet" href="style.css">', "<style>\n" + css + "</style>")
page = page.replace('<script src="demo.js"></script>', "<script>\nwindow.GPUBOARD_DEMO = true;\n" + (web / "demo.js").read_text("utf-8") + "</script>")
page = page.replace('<script src="app.js"></script>', "<script>\n" + (web / "app.js").read_text("utf-8") + "</script>")
assert "href=\"style.css\"" not in page and "src=\"" not in page
(root / "docs").mkdir(exist_ok=True)
(root / "docs" / "index.html").write_text(page, "utf-8")
