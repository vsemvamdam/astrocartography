"""Local browser test of Telegram's PDF fallback and isolated browser preview.
Requires Python Playwright and pdftotext. Start python -m http.server 8768 from
the repo; set BROWSER_BIN if using an installed Chromium, or WEBKIT_BIN for
a Playwright WebKit executable and iPhone 13 emulation. No external requests.
"""
import json
import os
import re
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

BASE = "http://127.0.0.1:8768"
KEY = "acg.v1"
MOSCOW = dict(name="Тестовый город", lat=55.75, lon=37.61, tz="Europe/Moscow")
LONDON = dict(name="Другой город", lat=51.5, lon=-0.12, tz="Europe/London")
BIRTH = dict(date="2014-10-26", time="01:30:00", place=MOSCOW, example=False,
             birthChoice=dict(key=json.dumps(["2014-10-26", 1, 30, 0, 55.75, 37.61, "Europe/Moscow"],
                                          separators=(",", ":")), utc=1414276200000))
CHILD = dict(id="one", name="Тест Ребёнок", date="2021-01-31", time="09:17", place=LONDON, sex="f")
PARTNER = dict(name="Тест Партнёр", date="1991-02-21", time="03:46", place=LONDON)
PRIOR = dict(date="1990-01-03", time="05:10", place=LONDON, example=False,
             kids=dict(list=[dict(CHILD, id="browser")], cur="browser"),
             tools=dict(bioFamily=[dict(birth="2001-01-03", name="Браузер")]))
STUB = """window.Telegram={WebApp:{platform:'ios',ready(){},expand(){},
isVersionAtLeast(){return true},BackButton:{show(){},hide(){},onClick(){}},
showPopup(opt,cb){if(opt.buttons.some(b=>b.id==='open')) cb('open')},
openLink(url){window.testHandoff=url;}}};"""
CASES = [
    ("Натальная карта", "/", {}, "Тестовый город"),
    ("Гороскоп ребёнка", "/goroskop-rebenka/", dict(natal=dict(mode="child"),
      kids=dict(list=[CHILD, dict(CHILD, id="other")], cur="one")), "Тест Ребёнок"),
    ("Соляр 2027", "/solyar/", dict(natal=dict(mode="solar"), solar=dict(year=2027, place=LONDON)), "Другой город"),
    ("Лунар", "/lunar/", dict(natal=dict(mode="lunar"), lunar=dict(at=1780000000000, place=LONDON)), "Другой город"),
    ("Синастрия", "/sovmestimost/", dict(natal=dict(mode="synastry", syn="syn"), partner=PARTNER), "Тест Партнёр"),
    ("Композит", "/sovmestimost/", dict(natal=dict(mode="synastry", syn="comp"), partner=PARTNER), "Тест Партнёр"),
    ("Карта звезды", "/zvezdy/", dict(natal=dict(mode="stars")), None),
]


def seed(page, state):
    page.evaluate("v => localStorage.setItem('acg.v1', JSON.stringify(v))", state)


def extract(download, directory):
    pdf = Path(directory) / "doc.pdf"
    download.save_as(pdf)
    assert pdf.read_bytes().startswith(b"%PDF")
    return subprocess.check_output(["pdftotext", pdf, "-"], text=True)


with sync_playwright() as pw, TemporaryDirectory() as temp:
    launch = dict(args=["--no-sandbox", "--disable-dev-shm-usage", "--no-zygote"])
    if os.environ.get("BROWSER_BIN"):
        launch["executable_path"] = os.environ["BROWSER_BIN"]
    webkit = os.environ.get("WEBKIT_BIN")
    browser = pw.webkit.launch(executable_path=webkit) if webkit else pw.chromium.launch(**launch)
    profile = pw.devices["iPhone 13"] if webkit else dict(viewport=dict(width=390, height=844), is_mobile=True, has_touch=True)
    sender = browser.new_context(**profile)
    receiver = browser.new_context(**profile)
    for ctx in (sender, receiver):
        ctx.route("**/*", lambda route: route.continue_() if route.request.url.startswith(BASE + "/") else route.abort())
    sender.route("**/js/vendor/telegram-web-app.js*", lambda route: route.fulfill(
        content_type="text/javascript", body=STUB))
    sender.add_init_script("Object.defineProperty(navigator,'canShare',{value:()=>false});")
    external = []
    receiver.on("request", lambda req: external.append(req.url) if not req.url.startswith(BASE + "/") else None)
    tg, prefs, tab = sender.new_page(), receiver.new_page(), receiver.new_page()
    for p in (tg, prefs):
        p.goto(BASE + "/")
        p.wait_for_function("window.ACG_APP")
    for kind, path, opts, marker in CASES:
        seed(tg, dict(BIRTH, **opts))
        tg.goto(BASE + path + "?tg=1#natal")
        tg.wait_for_function("window.TG && ACG_APP.conv?.utc === 1414276200000")
        expect(tg.locator("#natPdf")).to_be_visible()
        if kind == "Натальная карта":
            tg.locator("#natPdf").click()
            tg.wait_for_function("window.testHandoff")
        else:
            tg.evaluate("TG.openInBrowser('Fixture')")
        handoff = tg.evaluate("window.testHandoff")
        assert "#s=" in handoff and handoff.endswith("&v=natal")
        seed(prefs, PRIOR)
        prefs.evaluate("localStorage.setItem('astrosky.cookies','yes')")
        prior = prefs.evaluate("localStorage.getItem('acg.v1')")
        external.clear()
        tab.goto(handoff.replace("?tg=1", ""))
        tab.wait_for_function("window.ACG_APP?.conv?.utc === 1414276200000")
        expect(tab.locator("#pdfPreviewBanner")).to_be_visible()
        expect(tab.locator("#accBtn")).to_be_hidden()
        expect(tab.locator("#natSave")).to_be_hidden()
        expect(tab.locator("#natPdf")).to_be_visible()
        assert not re.search(r"[#&]s=", tab.url), tab.url
        assert tab.evaluate("typeof window.TG === 'undefined' && !window.__astroskyPdfPreview")
        if kind == "Гороскоп ребёнка":
            assert tab.evaluate("ACG_APP.state.kids.list.length") == 1
            expect(tab.locator("#natSub")).to_contain_text("UTC 09:17:00")
        if kind == "Натальная карта":
            expect(tab.locator("#natSub")).to_contain_text("UTC 22:30:00")
        if kind in ("Карта звезды", "Лунар"):
            expect(tab.locator("#natTitle")).not_to_be_empty()
        with tab.expect_download(timeout=25000) as pending:
            tab.locator("#natPdf").click()
        pdf_text = extract(pending.value, temp)
        if marker:
            assert marker in pdf_text, (marker, pdf_text[:500])
        assert kind.casefold() in pdf_text.casefold(), (kind, pdf_text[:500])
        if kind == "Натальная карта":
            assert "UTC 22:30:00" in pdf_text, pdf_text[:500]
        tab.evaluate("ACG_APP.save()")
        assert prefs.evaluate("localStorage.getItem('acg.v1')") == prior
        assert prefs.evaluate("localStorage.getItem('astrosky.cookies')") == "yes"
        assert not any("yandex" in url or "firebase" in url for url in external), external
        nav = tab.locator("#pdfPreviewExit")
        with tab.expect_navigation(wait_until="domcontentloaded"):
            nav.click()
        tab.wait_for_function("window.ACG_APP?.state.date === '1990-01-03'")
        expect(tab.locator("#pdfPreviewBanner")).to_be_hidden()
        assert tab.evaluate("ACG_APP.state.kids.cur") == "browser"
        assert tab.evaluate("ACG_APP.state.tools.bioFamily[0].birth") == "2001-01-03"
        print(f"PASS {kind}: real PDF, browser data intact, exit restores prior data", flush=True)

    for fragment in ("#s=e30&v=natal", "#s=broken&v=natal"):
        tab.goto(BASE + "/" + fragment)
        tab.wait_for_function("window.ACG_APP?.state.date === '1990-01-03'")
        expect(tab.locator("#pdfPreviewBanner")).to_be_hidden()
    print("PASS incomplete/malformed handoff preserves browser chart", flush=True)
    browser.close()
