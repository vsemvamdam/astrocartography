"""Browser acceptance for an isolated local checkout (no accounts, third-party calls or production writes).

Run python -m http.server 8768, then BROWSER_BIN=/path/to/chromium python tools/test-birth-browser.py.
Requires Playwright Python. ASTRO_TEST_BASE defaults to a localhost server.
Optional ASTRO_TEST_WEBKIT_BIN points to a Playwright WebKit executable (e.g. pw_run.sh).
That variant uses the iPhone 13 profile and DOM activation for buttons; it is not a physical iPhone test.
"""
import os
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect

BASE = os.environ.get('ASTRO_TEST_BASE', 'http://127.0.0.1:8768').rstrip('/')
WEBKIT = os.environ.get('ASTRO_TEST_WEBKIT_BIN')
if urlsplit(BASE).hostname not in {'localhost', '127.0.0.1', '::1'}:
    raise ValueError('This suite only runs on a local application server')


def open_page(page, path):
    response = page.goto(BASE + path, wait_until='domcontentloaded')
    assert response and response.ok, path
    page.wait_for_function('window.ACG_APP')


def activate(locator):
    # Linux WPE may not deliver a synthesized tap while a filled field retains focus.
    if WEBKIT:
        locator.evaluate('el => el.click()')
    else:
        locator.click()


def coords(page, date, time, lat, lon, *, seconds=None, manual=None):
    page.locator('#ascPlaceMode').select_option('coords')
    page.locator('#ascDate').fill(date)
    page.locator('#ascTime').fill(time)
    page.locator('#ascSecond').fill('' if seconds is None else str(seconds))
    page.locator('#ascLat').fill(str(lat))
    page.locator('#ascLon').fill(str(lon))
    page.locator('#ascTzMode').select_option('auto' if manual is None else 'manual')
    if manual is not None:
        page.locator('#ascOffset').fill(manual)
    activate(page.locator('#ascSubmit'))


def result(page):
    expect(page.locator('#ascResult')).to_be_visible(timeout=12000)


def draft_choices(page, count=2):
    expect(page.locator('#ascChoice')).to_be_visible(timeout=12000)
    expect(page.locator('#ascResult')).to_be_hidden()
    expect(page.locator('#ascChoices button')).to_have_count(count)


with sync_playwright() as pw:
    binary = os.environ.get('BROWSER_BIN')
    browser = (pw.webkit.launch(executable_path=WEBKIT) if WEBKIT else
               pw.chromium.launch(executable_path=binary, args=['--no-sandbox', '--disable-dev-shm-usage']))
    profile = pw.devices['iPhone 13'] if WEBKIT else dict(viewport={'width': 390, 'height': 844},
                                                         is_mobile=True, has_touch=True, device_scale_factor=2)
    context = browser.new_context(timezone_id='Pacific/Honolulu', **profile)
    context.route('**/*', lambda route: route.continue_() if route.request.url.startswith(BASE + '/') else route.abort())
    page = context.new_page()
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    open_page(page, '/ascendent/')
    expect(page.locator('#ascDate')).to_be_enabled()
    coords(page, '2014-10-26', '01:30', 55.75, 37.61)
    draft_choices(page)
    choices = page.locator('#ascChoices').inner_text()
    assert all(word in choices for word in ('04:00', '03:00', 'Лев', 'Дева')), choices
    activate(page.locator('#ascChoices button').nth(1))
    result(page)
    expect(page.locator('#ascSign')).to_have_text('Дева')
    assert page.evaluate('ACG_APP.conv.utc') == 1414276200000
    open_page(page, '/ascendent/')
    result(page)
    expect(page.locator('#ascSign')).to_have_text('Дева')
    print('PASS Moscow duplicate hour, both charts, choice survives reload')

    coords(page, '2024-03-31', '02:30', 52.37, 4.89)
    draft_choices(page)
    expect(page.locator('#ascChoiceTitle')).to_contain_text('не было')
    activate(page.locator('#ascChoices button').nth(1))
    result(page)
    expect(page.locator('#ascZoneNote')).to_contain_text('после подтверждения')
    coords(page, '2011-12-30', '12:00', -13.83, -171.76)
    draft_choices(page)
    assert all(d in page.locator('#ascChoice').inner_text() for d in ('29.12.2011', '31.12.2011'))
    print('PASS Amsterdam and Samoa gaps require explicit confirmation')

    coords(page, '2026-06-21', '12:00', 38.881, -7.162, seconds=17)
    result(page)
    expect(page.locator('#ascZone')).to_contain_text('Europe/Lisbon')
    expect(page.locator('#ascUtc')).to_contain_text('11:00:17')
    coords(page, '2026-06-21', '12:00', 38.881, -7.162, seconds=17, manual='+02:00:00')
    result(page)
    expect(page.locator('#ascZone')).to_contain_text('Europe/Lisbon')
    expect(page.locator('#ascUtc')).to_contain_text('10:00:17')
    coords(page, '1880-06-04', '12:00', 27.7, 85.32, seconds=20, manual='+05:41:16')
    result(page)
    expect(page.locator('#ascUtc')).to_contain_text('06:19:04')
    print('PASS Elvas polygons, birth seconds and second-resolution manual offset')

    coords(page, '2024-01-14', '03:29', 51.5, 0, manual='+00:00:00')
    result(page)
    expect(page.locator('#ascBoundary')).to_contain_text('Луна')
    assert page.evaluate('ACG_APP.conv.offsetSeconds') == 0
    coords(page, '2024-01-14', '03:29', 0, -30)
    expect(page.locator('#ascError')).to_be_visible(timeout=12000)
    expect(page.locator('#ascResult')).to_be_hidden()
    coords(page, '2024-01-14', '03:29', 90, 0, manual='+00:00:00')
    result(page)
    assert page.evaluate('ACG_APP.chart') is None
    expect(page.locator('#ascNatalLink')).to_be_hidden()
    print('PASS lunar cusp warning, explicit zero, ocean unresolved, polar Moon-only')

    coords(page, '1994-06-12', '13:04', 51.5, -0.12, seconds=17)
    result(page)
    for path, selector in (('/natalnaya-karta/', '#natPlanets tbody tr'),
                           ('/astrokartografiya/', '#utcOut'),
                           ('/relokaciya/', '#cityReloc'),
                           ('/solyar/', '#natSolarCard'),
                           ('/lunar/', '#natLunarCard'),
                           ('/ezhednevnik/', '#diaryDays button')):
        open_page(page, path)
        page.wait_for_function('ACG_APP.chart !== null', timeout=15000)
        expect(page.locator(selector).first).to_be_visible(timeout=15000)
    print('PASS natal, map, relocation, solar, lunar and personal diary')

    open_page(page, '/sovmestimost/')
    page.evaluate("""() => ACG_APP.setPartner({ date:'2024-10-27', time:'02:30',
        place:{name:'Example',country:'',lat:52.37,lon:4.89,tz:'Invalid/Unknown'} })""")
    expect(page.locator('#pStatus')).to_contain_text('Не удалось определить')
    assert page.evaluate('ACG_APP.partnerChart') is None
    page.locator('#pManualTz').check()
    page.locator('#pManualOffset').fill('+01:00:00')
    assert page.evaluate('ACG_APP.partnerConv.offsetSeconds') == 3600
    print('PASS compatibility fails closed and supports manual offset')
    assert not errors, errors
    # Fresh context, no polygon cache: leave the automatic fetch in flight.
    cold_context = browser.new_context(timezone_id='Pacific/Honolulu', **(profile if WEBKIT else {}))
    cold_context.route('**/*', lambda route: route.continue_() if route.request.url.startswith(BASE + '/') else route.abort())
    held = []
    cold_context.route('**/assets/tz-polygons-*/**', lambda route: held.append(route))
    cold = cold_context.new_page()
    open_page(cold, '/ascendent/')
    with cold.expect_request(lambda request: '/assets/tz-polygons-' in request.url, timeout=4000):
        coords(cold, '2024-01-14', '03:29', 51.5, 0)
    expect(cold.locator('#ascChoice')).to_be_hidden()
    expect(cold.locator('#ascResult')).to_be_hidden()
    coords(cold, '2024-01-14', '03:29', 51.5, 0, manual='+00:00:00')
    expect(cold.locator('#ascResult')).to_be_visible(timeout=3500)
    expect(cold.locator('#ascUtc')).to_contain_text('03:29:00')
    assert cold.evaluate('ACG_APP.conv.offsetSeconds') == 0
    coords(cold, '1880-06-04', '12:00', 51.5, 0, seconds=20, manual='+05:41:16')
    expect(cold.locator('#ascResult')).to_be_visible(timeout=3500)
    expect(cold.locator('#ascUtc')).to_contain_text('06:19:04')
    assert len(held) == 1, 'Manual calculation must not initiate or await polygon requests'
    for route in held:
        route.abort()
    cold_context.close()
    print('PASS explicit zero and seconds work while a polygon request is stalled')
    browser.close()
