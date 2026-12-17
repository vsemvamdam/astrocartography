"""Offline AstroSky audit smoke tests on Chromium and WebKit with fictional data."""
import functools
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import os
from pathlib import Path
import sys
import threading
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
engine = sys.argv[1]
assert engine in ("chromium", "webkit")

class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass

server = ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=root))
threading.Thread(target=server.serve_forever, daemon=True).start()
site = f"http://127.0.0.1:{server.server_port}/"
london = dict(name="Лондон", country="Великобритания", tz="Europe/London",
              lat=51.5074, lon=-0.1278, source="catalogue")
moscow = dict(name="Москва", country="Россия", tz="Europe/Moscow",
              lat=55.75, lon=37.62, source="catalogue")

with sync_playwright() as pw:
    browser = getattr(pw, engine).launch(executable_path=os.getenv("BROWSER_BIN") or None)
    ctx = browser.new_context(**pw.devices["iPhone 13"], service_workers="block")
    ctx.route("**/*", lambda route: route.continue_() if route.request.url.startswith(site) else route.abort())
    page = ctx.new_page()
    page.set_default_timeout(10000)
    exceptions = []
    page.on("pageerror", lambda error: exceptions.append(str(error)))
    loc = page.locator
    ev = page.evaluate

    def boot(path):
        page.goto(site + path, wait_until="domcontentloaded")
        page.wait_for_function("window.ACG_APP?.chart != null")
        if loc("#cookieBar").is_visible():
            loc("#cookieBar .cb-no").click()

    def load(place=london, date="1990-03-12", time="08:00", offset=None):
        assert ev("d=>ACG_APP.loadChart(d)", dict(place=place, date=date, time=time, offsetSeconds=offset))

    def invalid():
        page.wait_for_function("window.ACG_APP.chart === null")

    boot("natalnaya-karta/")
    load(offset=20476)
    loc("#manualOffset").fill("+99:99")
    invalid()
    assert ev("JSON.parse(localStorage.getItem('acg.v1')).offsetSeconds") == 20476
    page.reload(wait_until="domcontentloaded")
    page.wait_for_function("ACG_APP.conv?.offsetSeconds === 20476")
    assert loc("#manualTz").is_checked() and loc("#birthRestore").is_visible()
    print("PASS invalid manual UTC preserves confirmed seconds across reload")

    loc("#natEdit").click()
    snap = ev("""() => {
      const time = document.querySelector('#bTime'), button = document.querySelector('#natReturn');
      time.focus(); time.value = ''; time.dispatchEvent(new Event('input',{bubbles:true}));
      button.click();
      return [button.disabled, document.activeElement.id];
    }""")
    assert snap == [True, "bTime"], snap
    invalid()
    loc("#birthCancel").click()
    page.wait_for_function("ACG_APP.chart && ACG_APP.conv.offsetSeconds === 20476")
    print("PASS immediate return blocked and cancel restores the last accepted chart")

    load(london)
    loc("#natHouse").select_option("W")
    assert not any(term in loc("#natHouses tbody tr").first.inner_text() for term in ("ASC", "DSC"))
    assert "ASC" in loc("#natHouses .nat-axis-positions").inner_text()
    loc("#natAxisControls button[data-axis=ASC]").click()
    assert loc("#natAxisControls button[data-axis=ASC]").get_attribute("aria-pressed") == "true"
    assert loc("#wheel [data-id=ASC]").get_attribute("aria-pressed") == "true"
    assert loc("#natAxisControls button[data-axis=DSC]").bounding_box()["height"] >= 44
    print("PASS actual axes have separate positions and accessible 44px controls")

    load(moscow, "2014-10-26", "00:30")
    loc("#bTime").fill("01:30")
    invalid()
    assert loc("#bTimeChoices button").count() == 2
    loc("#bTimeChoices button").nth(1).click()
    page.wait_for_function("ACG_APP.conv?.offsetSeconds === 10800")
    page.reload(wait_until="domcontentloaded")
    page.wait_for_function("ACG_APP.conv?.offsetSeconds === 10800")
    print("PASS Moscow repeat keeps the explicitly selected second occurrence after reload")

    load()
    assert ev("""async () => {
      const original = window.TzPolygons;
      let complete;
      window.TzPolygons = { ...original, lookup: () => new Promise(resolve => { complete = resolve; }) };
      try {
        const pending = ACG_APP.loadChart({date:'1990-03-12', time:'09:15',
          place:{name:'Координаты',lat:38.881,lon:-7.162,source:'coordinates'}});
        const held = JSON.parse(localStorage.getItem('acg.v1'));
        const newer = ACG_APP.loadChart({date:'1990-03-12',time:'10:00',
          place:{name:'Токио',lat:35.68,lon:139.69,tz:'Asia/Tokyo',source:'catalogue'}});
        complete('Europe/Lisbon');
        const obsolete = await pending;
        const final = JSON.parse(localStorage.getItem('acg.v1'));
        return held.time==='08:00' && held.place.tz==='Europe/London'
          && newer === true && obsolete === false && final.time==='10:00'
          && final.place.tz==='Asia/Tokyo';
      } finally { window.TzPolygons = original; }
    }""")
    print("PASS stale polygon lookup cannot save over the newer confirmed chart")

    # An old labelled catalogue entry can be refreshed without mutating raw
    # coordinates, user-defined places or an explicit offset in seconds.
    lagos = dict(name="Лагос", country="Нигерия", lat=6.45, lon=3.39, tz="Europe/Athens")
    load(lagos, "2026-07-15", "12:00")
    assert ev("ACG_APP.state.place.tz") == "Africa/Lagos"
    assert ev("ACG_APP.conv.offsetSeconds") == 3600
    load(lagos, "2026-07-15", "12:00", 20476)
    assert ev("ACG_APP.conv.offsetSeconds") == 20476
    ev("""p => {
      const v = JSON.parse(localStorage.getItem('acg.v1'));
      v.place = p;
      localStorage.setItem('acg.v1', JSON.stringify(v));
    }""", dict(name="Якуиба", country="Аргентина", lat=-22.03, lon=-63.7,
               tz="America/La_Paz", source="catalogue"))
    page.reload(wait_until="domcontentloaded")
    page.wait_for_function("window.ACG_APP?.chart && ACG_APP.state.place.country === 'Боливия'")
    assert ev("[ACG_APP.state.place.lat,ACG_APP.state.place.lon,ACG_APP.conv.offsetSeconds]") == [-22.02, -63.68, 20476]
    assert loc("#bPlace").input_value() == "Якуиба, Боливия"
    assert ev("p=>ACG_APP.resolvePlace(p).tz", dict(lagos, source="custom")) == "Europe/Athens"
    assert ev("p=>ACG_APP.resolvePlace(p).tz", dict(lagos, lat=6.451)) == "Europe/Athens"
    assert ev("""() => ACG_DATA.cityMigrations.every(([i, country, y, x, tz]) => {
      const city = ACG_APP.cities[i];
      const p = ACG_APP.resolvePlace({name: city.ru, country: ACG_DATA.countries[country],
        lat: y/100, lon: x/100, tz: ACG_DATA.tzs[tz], source: 'catalogue'});
      return p.tz === city.tz && p.lat === city.lat && p.lon === city.lon && p.country === city.c;
    })""")
    print("PASS catalogue migrations, saved country, manual UTC and custom places")

    north = dict(name="Мурманск", country="Россия", lat=68.97, lon=33.10, tz="Europe/Moscow")
    load(north, "2015-05-12", "01:40")
    page.wait_for_function("document.querySelector('#natNote').textContent.includes('ASC и DSC')")
    assert "Стрелец" in loc("#natNote").inner_text() and "Близнецы" in loc("#natNote").inner_text()
    load(moscow, "2024-01-14", "06:29")
    page.wait_for_function("document.querySelector('#natNote').textContent.includes('Луна близка')")
    print("PASS polar grazing and lunar boundary notes on the natal chart")

    boot("ezhednevnik/")
    load()
    loc("#diaryBirthEdit").click()
    early = ev("""() => {
      const update = (id, value) => {
        const input = document.getElementById(id); input.value = value;
        input.dispatchEvent(new Event('input', {bubbles:true}));
      };
      update('bTime', '09:15'); update('bPlace', 'Токио');
      document.getElementById('diaryBirthDone').click();
      const p=JSON.parse(localStorage.getItem('acg.v1'));
      return [p.time,p.place.tz];
    }""")
    assert early == ["08:00", "Europe/London"], early
    invalid()
    assert loc("#diaryBirthSlot").is_visible() and loc("#bPlace").input_value() == "Токио"
    assert ev("JSON.parse(localStorage.getItem('acg.v1')).time") == "08:00"
    loc("#bPlace").fill("Токи")
    loc("#suggest li[data-i]").first.click()
    page.wait_for_function("ACG_APP.chart && ACG_APP.state.place.tz === 'Asia/Tokyo'")
    loc("#diaryBirthDone").click()
    loc("#diaryBirthSlot").wait_for(state="hidden")
    assert ev("JSON.parse(localStorage.getItem('acg.v1')).time") == "09:15"
    print("PASS diary rejects unconfirmed city and closes on the matching Tokyo chart")
    assert not exceptions, exceptions
    browser.close()
