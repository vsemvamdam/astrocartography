"""End-to-end quick save and offset selector against a demo Firebase emulator.

Install firebase@10.12.2 and firebase-tools@14.27.0 into .test/; copy firestore.rules
there and configure 127.0.0.1 Auth port 19099 and Firestore port 18080.
Serve this checkout on 127.0.0.1:8768. From .test/, run:
  ./node_modules/.bin/firebase emulators:exec --only auth,firestore \
    --project demo-astrosky-persistence 'python -u ../tools/test-quick-save.py'
Requires Python Playwright, with BROWSER_BIN if using system Chromium.
All third-party browser requests are blocked; no production writes or real emails.
"""
import os, json, urllib.request, time
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
ROOT=Path(__file__).resolve().parents[1]
BASE='http://127.0.0.1:8768'
AUTH='http://127.0.0.1:19099'
PROJ='demo-astrosky-persistence'
DB='http://127.0.0.1:18080/v1/projects/'+PROJ+'/databases/(default)/documents'
EMAIL=f'fixture-{time.time_ns()}@example.invalid'
PW='LocalOnly-alpha-92'
def req(url, body=None, token=None):
    headers={'Content-Type':'application/json'}
    if token: headers['Authorization']='Bearer '+token
    with urllib.request.urlopen(urllib.request.Request(url, data=None if body is None else json.dumps(body).encode(),headers=headers),timeout=10) as r:
        return json.load(r)
def field(v):
    if isinstance(v,str): return {'stringValue':v}
    if isinstance(v,int): return {'integerValue':str(v)}
    if isinstance(v,float): return {'doubleValue':v}
    return {'mapValue':{'fields':{k:field(x) for k,x in v.items()}}}
u=req(AUTH+'/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key',{'email':EMAIL,'password':PW,'returnSecureToken':True})
charts=DB+'/users/'+u['localId']+'/charts'
place={'name':'Test city','lat':27.7,'lon':85.32,'tz':'Asia/Kathmandu','country':'NP','source':'coords'}
req(charts+'?documentId=legacy', {'fields': {**{k:field(v) for k,v in {'name':'Legacy','date':'1975-06-05','time':'12:00','manualOffset':345,'place':place}.items()},'createdAt':{'timestampValue':'2026-01-01T00:00:00Z'}}},u['idToken'])
ACCOUNT=(ROOT/'js/account.js').read_text()
TEST=ACCOUNT.replace('db = fb.firestore();',f"auth.useEmulator('{AUTH}', {{disableWarnings:true}}); db = fb.firestore(); db.useEmulator('127.0.0.1',18080);")
assert TEST!=ACCOUNT
SDK=(ROOT/'.test/node_modules/firebase').resolve()
def route(r):
    url=r.request.url
    if url.startswith(BASE+'/') and '/js/firebase-config.js?' in url:
        return r.fulfill(content_type='application/javascript',body=f'window.FIREBASE_CONFIG={{apiKey:"demo-key",projectId:"{PROJ}",appId:"demo-app"}};')
    if url.startswith(BASE+'/') and '/js/account.js?' in url:
        return r.fulfill(content_type='application/javascript',body=TEST)
    if url.startswith('https://www.gstatic.com/firebasejs/10.12.2/'):
        p=SDK/url.rsplit('/',1)[1]
        assert p.is_file(),p
        return r.fulfill(content_type='application/javascript',path=p)
    if url.startswith((BASE+'/',AUTH+'/','http://127.0.0.1:18080/')): return r.continue_()
    return r.abort()
def login(b):
    ctx=b.new_context(viewport={'width':390,'height':844})
    ctx.route('**/*',route)
    p=ctx.new_page()
    p.on('pageerror',lambda e: print('Page error',e,flush=True))
    p.goto(BASE+'/ascendent/',wait_until='domcontentloaded')
    p.wait_for_function('window.ACG_APP')
    p.locator('#accBtn').click()
    p.locator('#accEmail').fill(EMAIL)
    p.locator('#accPass').fill(PW)
    p.locator('[data-form=login] button[type=submit]').click()
    expect(p.get_by_role('heading',name='Личный кабинет')).to_be_visible(timeout=12000)
    expect(row(p,'Legacy')).to_be_visible(timeout=12000)
    return ctx,p
def row(p,name): return p.locator('.acc-dlg li').filter(has=p.locator('.al-n',has_text=name))
def choose(p,name,act='open'):
    if not p.locator('.acc-dlg[open]').is_visible(): p.locator('#accBtn').click()
    row(p,name).locator(f'[data-act={act}]').click()
def waitutc(p,expected, partner=False):
    key='partnerConv' if partner else 'conv'
    p.wait_for_function(f'expected => ACG_APP.{key}?.utc === expected',arg=expected,timeout=14000)
def coords(p,date,t,s,lat,lon,offset=None):
    p.locator('#ascPlaceMode').select_option('coords')
    for id,val in [('Date',date),('Time',t),('Second',str(s)),('Lat',str(lat)),('Lon',str(lon))]:
        p.locator('#asc'+id).fill(val)
    p.locator('#ascTzMode').select_option('manual' if offset else 'auto')
    if offset: p.locator('#ascOffset').fill(offset)
    p.locator('#ascSubmit').click()
def save(p,name):
    expect(p.locator('#ascResult')).to_be_visible(timeout=14000)
    p.locator('#accBtn').click()
    p.locator('#accSaveName').fill(name)
    p.locator('[data-form=save] button[type=submit]').click()
    expect(row(p,name)).to_be_visible(timeout=12000)
    p.locator('[data-act=close]').click()
def ms(p,s): return p.evaluate('s=>Date.parse(s)',s)

with sync_playwright() as pw:
    b=pw.chromium.launch(executable_path=os.environ.get('BROWSER_BIN'),args=['--no-sandbox','--disable-dev-shm-usage'])
    c=b.new_context(viewport={'width':390,'height':844},has_touch=True,is_mobile=True)
    c.route('**/*',route)
    p=c.new_page()
    p.goto(BASE+'/ascendent/',wait_until='domcontentloaded')
    p.wait_for_function('window.ACG_APP')
    coords(p,'2014-10-26','01:30',0,55.75,37.61)
    expect(p.locator('#ascSave')).to_be_hidden()
    p.locator('#ascChoices button').nth(1).click(timeout=15000)
    expect(p.locator('#ascSave')).to_be_visible(timeout=12000)
    waitutc(p,ms(p,'2014-10-25T22:30:00Z'))
    p.locator('#ascSave').click()
    expect(p.get_by_role('heading',name='Вход')).to_be_visible()
    p.locator('#accEmail').fill(EMAIL)
    p.locator('#accPass').fill(PW)
    p.locator('[data-form=login] button[type=submit]').click()
    expect(p.get_by_role('heading',name='Сохранить карту')).to_be_visible(timeout=14000)
    expect(p.get_by_role('heading',name='Личный кабинет')).to_have_count(0)
    p.locator('#accQuickName').fill('Quick-Overlap')
    p.locator('[data-form=quickSave] button[type=submit]').click()
    expect(p.get_by_role('status').filter(has_text='Карта сохранена.')).to_be_visible(timeout=12000)
    p.get_by_role('button',name='Готово').click()
    stored=req(charts,token=u['idToken'])['documents']
    match=[d['fields'] for d in stored if d['fields']['name']['stringValue']=='Quick-Overlap']
    assert len(match)==1
    assert match[0]['birthChoice']['mapValue']['fields']['utc']['integerValue']=='1414276200000'
    print('PASS guest login returns to direct save and preserves the exact repeated-hour choice',flush=True)
    coords(p,'2024-01-14','03:29',16,51.5,0,'+00:00:00')
    expect(p.locator('#ascOffsetPreset')).to_have_value('0')
    p.locator('#ascOffsetPreset').select_option('20700')
    expect(p.locator('#ascOffset')).to_have_value('+05:45')
    p.locator('#ascSubmit').click()
    waitutc(p,ms(p,'2024-01-13T21:44:16Z'))
    p.locator('#ascOffset').fill('+05:41:16')
    expect(p.locator('#ascOffsetPreset')).to_have_value('')
    p.locator('#ascSubmit').click()
    waitutc(p,ms(p,'2024-01-13T21:48:00Z'))
    expect(p.locator('#ascSave')).to_be_visible()
    p.locator('#ascSave').click()
    expect(p.get_by_role('heading',name='Сохранить карту')).to_be_visible()
    p.locator('#accQuickName').fill('Quick-Seconds')
    p.locator('[data-form=quickSave] button[type=submit]').click()
    expect(p.get_by_role('status').filter(has_text='Карта сохранена.')).to_be_visible(timeout=12000)
    p.get_by_role('button',name='Готово').click()
    c.close()
    c,p=login(b)
    choose(p,'Quick-Seconds'); waitutc(p,ms(p,'2024-01-13T21:48:00Z'))
    assert p.evaluate('ACG_APP.current().offsetSeconds')==20476
    choose(p,'Quick-Overlap','asPartner'); waitutc(p,ms(p,'2014-10-25T22:30:00Z'),True)
    print('PASS native offset selector, precise seconds, signed-in quick save and fresh-context reopening',flush=True)
    p.goto(BASE+'/natalnaya-karta/',wait_until='domcontentloaded')
    waitutc(p,ms(p,'2024-01-13T21:48:00Z'))
    expect(p.locator('#natSave')).to_be_visible(timeout=12000)
    assert p.locator('#natPdf + #natSave').count()==1
    assert p.locator('#natSave').bounding_box()['height']>=44
    assert p.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
    p.locator('#natSave').click()
    expect(p.get_by_role('heading',name='Сохранить карту')).to_be_visible(timeout=12000)
    expect(p.get_by_role('heading',name='Личный кабинет')).to_have_count(0)
    p.locator('#accQuickName').fill('Quick-Natal')
    p.locator('[data-form=quickSave] button[type=submit]').click()
    expect(p.get_by_role('status').filter(has_text='Карта сохранена.')).to_be_visible(timeout=12000)
    p.get_by_role('button',name='Готово').click()
    p.locator('#natMode button[data-m=solar]').click()
    expect(p.locator('#natSave')).to_be_hidden()
    p.locator('#natMode button[data-m=natal]').click()
    expect(p.locator('#natSave')).to_be_visible()
    c.close()
    c,p=login(b)
    choose(p,'Quick-Natal')
    waitutc(p,ms(p,'2024-01-13T21:48:00Z'))
    assert p.evaluate('ACG_APP.current().offsetSeconds')==20476
    c.close()
    c=b.new_context(viewport={'width':390,'height':844})
    c.route('**/*',route)
    p=c.new_page()
    p.goto(BASE+'/natalnaya-karta/',wait_until='domcontentloaded')
    p.wait_for_function('window.ACG_APP')
    assert p.evaluate('ACG_APP.state.example')
    expect(p.locator('#natSave')).to_be_hidden()
    print('PASS natal direct save in mobile layout, fresh-context reopening, no save on sample or Solar',flush=True)
    c.close()
    b.close()

