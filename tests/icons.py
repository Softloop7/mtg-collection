import sys
from playwright.sync_api import sync_playwright
app=sys.argv[1]
with sync_playwright() as p:
    b=p.chromium.launch(executable_path="/usr/bin/google-chrome")
    for n in (192,512):
        pg=b.new_page(viewport={"width":n,"height":n})
        pg.set_content(f'<html><body style="margin:0;background:#1b1d24">{open(app+"/icon.svg").read().replace("<svg ",f"<svg width=\"{n}\" height=\"{n}\" ")}</body></html>')
        pg.screenshot(path=f"{app}/icon-{n}.png")
    b.close()
