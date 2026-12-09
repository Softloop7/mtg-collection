import json, base64, subprocess, time, sys
from playwright.sync_api import sync_playwright
srv = subprocess.Popen(["python3","-m","http.server","8765","-d","/tmp/serve"],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
time.sleep(1)
remote = {"sha": None, "content": None}
puts = []
def gh_route(route):
    req = route.request
    if "bad" in (req.headers.get("authorization") or ""):
        return route.fulfill(status=401, content_type="application/json", body='{"message":"Bad credentials"}')
    if req.method == "GET" and not req.url.endswith("collection.json"):
        return route.fulfill(status=200, content_type="application/json", body='{"full_name":"Softloop7/mtg-collection-data"}')
    if req.method == "GET":
        if remote["content"] is None:
            return route.fulfill(status=404, content_type="application/json", body='{"message":"This repository is empty."}')
        return route.fulfill(status=200, content_type="application/json", body=json.dumps({"sha": remote["sha"], "content": base64.b64encode(remote["content"].encode()).decode()}))
    body = json.loads(req.post_data)
    remote["content"] = base64.b64decode(body["content"]).decode(); remote["sha"] = "sha%d" % len(puts)
    puts.append(body)
    return route.fulfill(status=200, content_type="application/json", body="{}")
errors=[]
try:
  with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome")
    ctx = b.new_context(viewport={"width":390,"height":844}, device_scale_factor=2, is_mobile=True, has_touch=True)
    ctx.route("https://api.github.com/**", gh_route)
    ctx.route("https://cards.scryfall.io/**", lambda r: r.fulfill(status=404, body=""))
    pg = ctx.new_page()
    pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.on("console", lambda m: m.type=="error" and errors.append(m.text))
    pg.on("dialog", lambda d: d.accept())
    pg.goto("http://localhost:8765/#/collection"); pg.wait_for_selector("#clist")
    assert "Nothing here yet" in pg.inner_text("#clist")
    # Products -> commander precon
    pg.click("#tabs a[data-tab=products]"); pg.wait_for_selector("#plist .row")
    print("products:", pg.inner_text("#plist"))
    pg.click("text=Lorehold Legacies"); pg.wait_for_selector("#padd")
    pg.screenshot(path="/tmp/tests/s_product.png")
    pg.click("#padd"); pg.wait_for_selector("#toast:not([hidden])")
    print("toast:", pg.inner_text("#toast"))
    pg.click("#tabs a[data-tab=collection]"); pg.wait_for_selector("#clist .row")
    print("stats:", pg.inner_text("#cstats"))
    # Quick add Path to Exile twice
    pg.click("#tabs a[data-tab=add]"); pg.fill("#aq", "path"); pg.wait_for_selector("#alist .plus")
    pg.click("#alist .plus"); pg.click("#alist .plus")
    print("add list:", pg.inner_text("#alist li"))
    pg.screenshot(path="/tmp/tests/s_add.png")
    pg.click("#alist .main"); pg.wait_for_selector(".card-head")
    btns = pg.query_selector_all(".add-fin.f"); btns[-1].click()
    pg.wait_for_timeout(200)
    print("card owned:", pg.inner_text(".owned"))
    pg.select_option("select.cond >> nth=0", "LP"); pg.wait_for_timeout(100)
    pg.screenshot(path="/tmp/tests/s_card.png", full_page=True)
    # Collection sorting/filtering
    pg.click("#tabs a[data-tab=collection]"); pg.select_option("#csort","qty"); pg.wait_for_timeout(100)
    print("top row:", pg.inner_text("#clist li >> nth=0").replace("\n"," | "))
    pg.click(".pipchip[data-c=W]"); pg.wait_for_timeout(100); print("white:", pg.inner_text("#cstats"))
    pg.click(".pipchip[data-c=W]")
    pg.screenshot(path="/tmp/tests/s_collection.png")
    # Sync
    pg.click("#gear"); pg.fill("#stoken","github_pat_bad"); pg.click("#ssave")
    pg.wait_for_function("document.querySelector('#sync-badge').textContent.includes('problem')", timeout=10000)
    print("bad token:", pg.get_attribute("#sync-badge","title"))
    pg.fill("#stoken","github_pat_test"); pg.click("#ssave")
    pg.wait_for_function("document.querySelector('#sync-badge').textContent.includes('Synced')", timeout=10000)
    print("puts:", len(puts)); doc=json.loads(remote["content"]); print("remote entries:", len(doc["entries"]), "places:", [v["name"] for v in doc["places"].values()])
    pg.screenshot(path="/tmp/tests/s_settings.png")
    # Another device edits remotely: add a new entry with newer time
    k=list(doc["entries"])[0]; doc["entries"][k]["q"]=7; doc["entries"][k]["t"]=int(time.time()*1000)+60000
    remote["content"]=json.dumps(doc); remote["sha"]="other"
    pg.evaluate("Store.Sync.run()"); pg.wait_for_timeout(1500)
    print("local after pull:", pg.evaluate(f"Store.state.entries[{json.dumps(k)}].q"))
    # Offline reload
    pg.goto("http://localhost:8765/#/collection"); pg.reload(); pg.wait_for_selector("#clist .row"); pg.wait_for_timeout(800)
    ctx.set_offline(True)
    pg.reload(); pg.wait_for_selector("#clist .row", timeout=10000)
    print("offline stats:", pg.inner_text("#cstats"), "| badge:", pg.inner_text("#sync-badge"))
    pg.click("#tabs a[data-tab=add]"); pg.fill("#aq","sol"); pg.wait_for_selector("#alist .plus"); pg.click("#alist .plus")
    pg.wait_for_timeout(300); print("offline badge:", pg.inner_text("#sync-badge"))
    n=len(puts); ctx.set_offline(False); pg.evaluate("window.dispatchEvent(new Event('online'))"); pg.wait_for_timeout(2500)
    print("puts after reconnect:", len(puts)-n)
    b.close()
finally:
    srv.kill()
print("ERRORS:", errors)

# ---- Step 3: set checklists, place pages, moving ----
srv = subprocess.Popen(["python3","-m","http.server","8765","-d","/tmp/serve"],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
time.sleep(1)
errors=[]
try:
  with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome")
    ctx = b.new_context(viewport={"width":390,"height":844}, device_scale_factor=2, is_mobile=True, has_touch=True)
    ctx.route("https://cards.scryfall.io/**", lambda r: r.fulfill(status=404, body=""))
    pg = ctx.new_page()
    pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.on("dialog", lambda d: d.accept("Trade binder"))
    pg.goto("http://localhost:8765/#/sets"); pg.wait_for_selector("#slist .row")
    pg.click(".chip[data-g=commander]"); pg.click("#slist .row >> nth=0"); pg.wait_for_selector("#setlist .row")
    plus = pg.query_selector_all(".mini.n button[data-d='1']")
    plus[0].click(); plus = pg.query_selector_all(".mini.n button[data-d='1']"); plus[0].click()
    pg.query_selector_all(".mini.f button[data-d='1']")[1].click()
    print("set stats:", pg.inner_text("#sstats"))
    pg.query_selector_all(".mini.n button[data-d='-1']")[0].click()
    print("after minus:", pg.inner_text("#sstats"))
    pg.click(".chip.show[data-s=owned]"); print("owned rows:", len(pg.query_selector_all("#setlist .row")))
    pg.screenshot(path="/tmp/tests/s_set.png")
    # Place page: select all in Unsorted, move to a new place
    pg.goto("http://localhost:8765/#/locations"); pg.click("text=Unsorted"); pg.wait_for_selector("#pllist")
    print("unsorted:", pg.inner_text("#plstats"))
    pg.click("#plall"); pg.click("#plmove"); pg.wait_for_selector("dialog.sheet[open]")
    pg.screenshot(path="/tmp/tests/s_move.png")
    pg.select_option("#mvto", "__new"); pg.click("#mvok"); pg.wait_for_timeout(300)
    print("toast:", pg.inner_text("#toast")); print("unsorted after:", pg.inner_text("#plstats"))
    pg.goto("http://localhost:8765/#/locations"); pg.wait_for_selector(".rows"); print("places:", pg.inner_text(".rows").replace("\n"," | "))
    # Single move with quantity from card page
    pg.click("text=Trade binder"); pg.wait_for_selector("#pllist .row"); pg.click("#pllist [data-move] >> nth=0"); pg.wait_for_selector("dialog.sheet[open]")
    pg.select_option("#mvto", Store_id := pg.evaluate("Object.keys(Store.state.places).find(k=>k==='unsorted')")); pg.click("#mvok"); pg.wait_for_timeout(300)
    print("trade after single move:", pg.inner_text("#plstats"))
    pg.goto("http://localhost:8765/#/collection"); pg.wait_for_selector("#clist .row"); pg.screenshot(path="/tmp/tests/s_coll2.png")
    b.close()
finally:
    srv.kill()
print("ERRORS2:", errors)

# ---- Step 4: deck editing ----
srv = subprocess.Popen(["python3","-m","http.server","8765","-d","/tmp/serve"],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
time.sleep(1)
errors=[]
answers = []
try:
  with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome")
    ctx = b.new_context(viewport={"width":390,"height":844}, device_scale_factor=2, is_mobile=True, has_touch=True)
    ctx.grant_permissions(["clipboard-read","clipboard-write"], origin="http://localhost:8765")
    ctx.route("https://cards.scryfall.io/**", lambda r: r.fulfill(status=404, body=""))
    pg = ctx.new_page()
    pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.on("dialog", lambda d: d.accept(answers.pop(0) if answers else ""))
    pg.goto("http://localhost:8765/#/products"); pg.wait_for_selector("#plist .row")
    pg.click("text=Lorehold Legacies"); pg.click("#padd"); pg.wait_for_timeout(200)
    # two loose Sol Rings
    pg.goto("http://localhost:8765/#/add"); pg.fill("#aq","sol ring"); pg.wait_for_selector("#alist .plus"); pg.click("#alist .plus"); pg.click("#alist .plus")
    pg.goto("http://localhost:8765/#/locations"); pg.click("text=Lorehold Legacies"); pg.wait_for_selector(".deck-head")
    print("deck head:", pg.inner_text(".deck-stats").replace("\n"," | "))
    pg.fill("#dq","sol ring"); pg.wait_for_selector("#dsearch .plus"); print("search:", pg.inner_text("#dsearch .sub")); pg.click("#dsearch .plus"); pg.wait_for_timeout(100)
    print("toast:", pg.inner_text("#toast")); print("search after:", pg.inner_text("#dsearch .sub"))
    pg.fill("#dq","test creature 180"); pg.wait_for_selector("#dsearch .plus"); pg.click("#dsearch .plus"); pg.wait_for_timeout(100)
    print("toast:", pg.inner_text("#toast")); pg.fill("#dq","")
    print("count:", pg.inner_text(".deck-stats p >> nth=0"))
    # remove a physical card
    pg.click("li.row:has-text('Arcane Signet') [data-rm]"); pg.wait_for_timeout(100); print("toast:", pg.inner_text("#toast"))
    # import
    pg.click("#dimport"); pg.wait_for_selector("dialog.sheet[open]")
    pg.fill("#imtext","Commander\n1 Path to Exile\n\nDeck\n1 Lightning Bolt (C21) 7\n2x Test Creature 150\n1 Sol Ring *F*\n1 Fake Card\n"); pg.dispatch_event("#imtext","input")
    print("preview:", pg.inner_text("#imprev")); pg.click("dialog button.primary"); pg.wait_for_timeout(200)
    print("import toast:", pg.inner_text("#toast"))
    print("count:", pg.inner_text(".deck-stats p >> nth=0"))
    pg.screenshot(path="/tmp/tests/s_deck.png", full_page=True)
    pg.click("#dexport"); pg.wait_for_timeout(200)
    clip = pg.evaluate("navigator.clipboard.readText()"); print("export head:", clip.splitlines()[:4], "lines:", len(clip.splitlines()))
    # second deck wanting a card that lives in deck 1
    pg.goto("http://localhost:8765/#/locations"); answers.append("Deck Two"); pg.click("#newdeck"); pg.wait_for_selector(".deck-head")
    pg.fill("#dq","lightning bolt"); pg.wait_for_selector("#dsearch .plus"); print("search2:", pg.inner_text("#dsearch .sub")); pg.click("#dsearch .plus"); pg.fill("#dq",""); pg.wait_for_timeout(100)
    print("row:", pg.inner_text("#dbody li").replace("\n"," | "))
    pg.click("[data-steal]"); pg.wait_for_timeout(100); print("after take:", pg.inner_text("#dbody li").replace("\n"," | "))
    pg.goto("http://localhost:8765/#/place/"+pg.evaluate("Object.entries(Store.state.places).find(([k,v])=>v.name==='Deck Two')[0]")+"/list"); pg.wait_for_selector("#pllist"); print("list view:", pg.inner_text("#plstats"))
    b.close()
finally:
    srv.kill()
print("ERRORS3:", errors)
