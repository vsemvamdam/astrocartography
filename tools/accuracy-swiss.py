#!/usr/bin/env python3
"""Offline, deterministic AstroSky-vs-Swiss benchmark (Python 3.10+ and Node).
Production never imports Swiss. Obtain the test binaries/data outside this repo;
see research/astrosky-swiss-accuracy.md for provenance and license information.
"""
import argparse
import collections
from datetime import datetime, timedelta, timezone
import hashlib
import json
import math
from pathlib import Path
import random
import statistics
import subprocess
import sys
import zoneinfo

import swisseph as swe

UTC = timezone.utc
ROOT = Path(__file__).resolve().parents[1]
ASSET_HASHES = {
    'semo_18.se1': '1ca07bd67c24374d77226180c20a4f9996cba013697894810518e7eb582ca4f7',
    'sepl_18.se1': '9f057b316b1890a7f9340d0bf92db96edbab4939dbcc54762b62f6a70a059eb0',
}
# Sidereal longitude is tropical; longitude east and latitude north are positive.
# Explicit cities including three high-latitude stations and fractional offsets.
PLACES = [
    ('Europe','Europe/Moscow',54.62,39.72), ('Europe','Europe/Amsterdam',52.37,4.90),
    ('Europe','Europe/Lisbon',38.881,-7.162), ('Europe','Europe/Paris',48.86,2.35),
    ('Europe','Europe/Oslo',78.22,15.65), ('Asia','Asia/Kathmandu',27.71,85.32),
    ('Asia','Asia/Kolkata',22.57,88.36), ('Asia','Asia/Tehran',35.69,51.39),
    ('Asia','Asia/Tokyo',35.68,139.76), ('Asia','Asia/Kabul',34.56,69.21),
    ('Africa','Africa/Cairo',30.04,31.24), ('Africa','Africa/Monrovia',6.30,-10.80),
    ('Africa','Africa/Nairobi',-1.29,36.82), ('Africa','Africa/Johannesburg',-26.20,28.04),
    ('North America','America/St_Johns',47.56,-52.71), ('North America','America/New_York',40.71,-74.01),
    ('North America','America/Anchorage',61.22,-149.90), ('North America','America/Edmonton',53.55,-113.49),
    ('South America','America/Lima',-12.05,-77.04), ('South America','America/Santiago',-33.45,-70.67),
    ('South America','America/Argentina/Buenos_Aires',-34.60,-58.38),
    ('Oceania','Australia/Lord_Howe',-31.55,159.08), ('Oceania','Pacific/Chatham',-43.95,-176.54),
    ('Oceania','Pacific/Apia',-13.83,-171.75), ('Oceania','Australia/Eucla',-31.68,128.88),
    ('Antarctica','Antarctica/Troll',-72.01,2.53), ('Antarctica','Antarctica/McMurdo',-77.85,166.67),
]
BASE_TRANSITIONS = [
    dict(name='Synthetic Ryazan',zone='Europe/Moscow',local=[1996,8,3,7,12,11],lat=54.62,lon=39.72,
         offsets=[14400],results=True),
    dict(name='Moscow fold',zone='Europe/Moscow',local=[2014,10,26,1,30,0],lat=55.75,lon=37.61,
         offsets=[14400,10800],results=True),
    dict(name='Amsterdam gap',zone='Europe/Amsterdam',local=[2024,3,31,2,30,0],offsets=[],gapSeconds=3600),
    dict(name='Samoa missing date',zone='Pacific/Apia',local=[2011,12,30,12,0,0],offsets=[],gapSeconds=86400),
    dict(name='Lord Howe 30-minute fold',zone='Australia/Lord_Howe',local=[2024,4,7,1,45,0],offsets=[39600,37800]),
    dict(name='Kathmandu quarter hour',zone='Asia/Kathmandu',local=[2024,6,21,12,0,37],offsets=[20700]),
    dict(name='Paris historical seconds',zone='Europe/Paris',local=[1890,1,1,12,0,21],offsets=[561]),
    dict(name='Elvas with Lisbon zone',zone='Europe/Lisbon',local=[2024,6,21,12,0,0],offsets=[3600]),
    dict(name='Manual historical seconds',zone='Bad/Missing',local=[1890,1,1,12,0,21],offsets=[19821],manual=19821),
    dict(name='Explicit zero',zone='Bad/Missing',local=[2001,3,14,12,0,29],offsets=[0],manual=0),
    dict(name='Invalid IANA zone',zone='Bad/Missing',local=[2001,3,14,12,0,0],offsets=[],unresolved=True),
]

def check(condition, message):
    if not condition:
        raise AssertionError(message)

def epoch_ms(t):
    return round(t.timestamp() * 1000)

def parts(t):
    return [t.year,t.month,t.day,t.hour,t.minute,t.second]

def zoffset(t):
    return round(t.utcoffset().total_seconds())

def angular(s, t):
    return (s - t + 180) % 360 - 180

def abs_arcsec(a,b):
    return abs(angular(a,b)) * 3600

def from_ut(jd):
    return datetime(2000,1,1,12,tzinfo=UTC) + timedelta(days=jd - 2451545.0)

def moon_at(jd):
    values, flags = swe.calc_ut(jd, swe.MOON, swe.FLG_SWIEPH)
    check(flags & swe.FLG_SWIEPH, f'Swiss fallback flags {flags:#x} at JD {jd}')
    return values[0]

def asc_at(jd, lat, lon):
    # Porphyry is available at polar latitudes where Placidus cannot be defined.
    # Swiss ascmc[0] is the Ascendant, not house 1 for alternate house systems.
    return swe.houses_ex(jd, lat, lon, b'O')[1][0]

def candidates(parts_, zone):
    naive = datetime(*parts_)
    z = zoneinfo.ZoneInfo(zone)
    out = set()
    for fold in (0,1):
        att = naive.replace(tzinfo=z, fold=fold)
        t = att.astimezone(UTC)
        if t.astimezone(z).replace(tzinfo=None) == naive:
            out.add((epoch_ms(t), zoffset(att)))
    return sorted(map(list,out))

def reference(t, lat, lon, band, continent=None, zone=None, target=None):
    utc = epoch_ms(t)
    jd = utc/86400000 + 2440587.5
    delta = swe.deltat_ex(jd, swe.FLG_SWIEPH) * 86400
    asc = asc_at(jd,lat,lon)
    moon = moon_at(jd)
    arg = dict(utc=utc,lat=lat,lon=lon,delta=delta)
    # Secondary coordinate sensitivity is not a time-zone lookup test.
    perturb = None if abs(lat) > 85 else [
        abs_arcsec(asc_at(jd,lat+.01,lon),asc),
        abs_arcsec(asc_at(jd,lat,lon+.01),asc),
    ]
    if zone:
        local = t.astimezone(zoneinfo.ZoneInfo(zone))
        ps = parts(local)
        expected = candidates(ps,zone)
        check(utc in [r[0] for r in expected], f'round trip {t} / {zone}')
        arg.update(local=ps,zone=zone,offset=zoffset(local))
    else:
        expected = None
    return arg,dict(jd=jd,asc=asc,moon=moon,band=band,continent=continent,zone=zone,
                    year=t.year,tzExpected=expected,perturb=perturb,target=target)

def regular_rows():
    # 301 years each represented by exactly 34 random instants; 10,234 charts.
    rng = random.Random(481510)
    for year in range(1800,2101):
        start = datetime(year,1,1,tzinfo=UTC)
        days = (datetime(year+1,1,1,tzinfo=UTC) - start).days
        for n in range(34):
            continent,zone,lat,lon = PLACES[(year+n)%len(PLACES)]
            t = start + timedelta(seconds=rng.randrange(days*86400))
            yield reference(t,lat,lon,'polar' if abs(lat)>66.6 else 'ordinary',continent,zone)

def cusp_rows():
    # Both sides of all 12 sign boundaries for *each* body. Use exact UTC for
    # ephemeris math; subsecond probes are intentionally supplementary.
    begin = datetime(2024,1,14,3,29,tzinfo=UTC)
    jd0 = epoch_ms(begin)/86400000 + 2440587.5
    # Solve ASC by changing longitude at fixed UTC and latitude (monotone at equator).
    for sign in range(12):
        want = 30*sign
        lon = want - 180
        for _ in range(20):
            err = angular(asc_at(jd0,0,lon),want)
            if abs(err)<1e-10: break
            lon -= err
        check(abs(angular(asc_at(jd0,0,lon),want))<1e-7, f'ASC cusp {sign}')
        for eps in (-.01,-.0001,.0001,.01):
            yield reference(begin,0,(lon+eps+180)%360-180,'asc-cusp',target=want)
    # Scan up to 36d, unwrap motion into short monotonic segments, then bisect.
    seen = set()
    for i in range(72):
        lo,hi = jd0+i*.5,jd0+(i+1)*.5
        a,b = moon_at(lo),moon_at(hi)
        nxt = (math.floor(a/30)+1)*30
        if nxt-a > (b-a)%360: continue
        sign = int(nxt/30)%12
        if sign in seen: continue
        seen.add(sign)
        for _ in range(28):
            mid=(lo+hi)/2
            if angular(moon_at(mid),nxt)<0: lo=mid
            else: hi=mid
        for seconds in (-60,-1,1,60):
            t=from_ut((lo+hi)/2+seconds/86400)
            yield reference(t,40.71,-74.01,'moon-cusp',target=30*sign)
    check(len(seen)==12, f'only {len(seen)} lunar cusps found')

def transitions(private_fixtures):
    for src in [*BASE_TRANSITIONS,*private_fixtures]:
        f=src.copy()
        local=datetime(*f['local'],tzinfo=UTC)
        f['expected']=sorted([[epoch_ms(local-timedelta(seconds=o)),o] for o in f['offsets']])
        if 'manual' not in f and not f.get('unresolved'):
            check(candidates(f['local'],f['zone'])==f['expected'],f'independent TZ fixture: {f["name"]}')
        f['state']='unresolved' if f.get('unresolved') else 'gap' if not f['expected'] else 'overlap' if len(f['expected'])>1 else 'ok'
        if f.get('results'):
            f['delta']=swe.deltat_ex(epoch_ms(local)/86400000+2440587.5,swe.FLG_SWIEPH)*86400
            f['swissAngles']=[[
                asc_at(ms/86400000+2440587.5,f['lat'],f['lon']), moon_at(ms/86400000+2440587.5)
            ] for ms,_ in f['expected']]
        yield f

def stats(xs):
    if not xs: return None
    xs=sorted(xs)
    return dict(n=len(xs),median=round(statistics.median(xs),5),
                p95=round(xs[math.ceil(.95*len(xs))-1],5),max=round(xs[-1],5))

def near_boundary(angle, arcsec):
    return abs(angular(angle, round(angle/30)*30))*3600 <= arcsec + 1e-8

def zodiac(angle):
    return math.floor((angle%360)/30)

def degrees_and_minutes(angle):
    inside=angle%30
    return [int(inside),int((inside%1)*60)]

def describe(items, got, ref, floors, strict):
    by=collections.defaultdict(list)
    mismatch=collections.defaultdict(list)
    zone=collections.Counter()
    sign_breaks=collections.Counter()
    moon_disagreement_instants=set()
    moon_above_60=collections.Counter()
    for args, row, r in zip(items, ref, got['results']):
        band=row['band']
        asc,moon=row['asc'],row['moon']
        moon_at_app_dt=swe.calc(row['jd']+r['delta']/86400,swe.MOON,swe.FLG_SWIEPH)[0][0]
        if r['asc'] is None:
            mismatch['unexpectedNull'].append(dict(args=args,ref=row))
        else:
            av=abs_arcsec(r['asc'],asc)
            by[f'{band}.asc'].append(av)
            by['all.asc'].append(av)
            if av > floors['polarAsc' if band=='polar' else 'ordinaryAsc']:
                mismatch['astroAsc'].append(dict(args=args, expected=asc, actual=r['asc'], arcsec=av))
            if zodiac(r['asc']) != zodiac(asc):
                sign_breaks[band+'.asc']+=1
                if not (near_boundary(r['asc'],300) and near_boundary(asc,300)):
                    mismatch['ascSignAway'].append(dict(args=args,expected=asc,actual=r['asc']))
        mv=abs_arcsec(r['moon'],moon)
        by[f'{band}.moon'].append(mv)
        by['all.moon'].append(mv)
        if mv>60: moon_above_60[row['year']]+=1
        if mv>floors['moon']:
            mismatch['astroMoon'].append(dict(args=args,expected=moon,actual=r['moon'],arcsec=mv))
        if zodiac(r['moon']) != zodiac(moon):
            sign_breaks[band+'.moon']+=1
            moon_disagreement_instants.add(args['utc'])
            if not (near_boundary(r['moon'],120) and near_boundary(moon,120)):
                mismatch['moonSignAway'].append(dict(args=args,expected=moon,actual=r['moon']))
        year=row['year']
        era='1800–1969' if year<1970 else '1970–2026' if year<=2026 else '2027–2100'
        by[f'{era}.moon'].append(mv)
        by[f'{era}.deltaSeconds'].append(abs(args['delta']-r['delta']))
        by['deltaSeconds'].append(abs(args['delta']-r['delta']))
        by['moonDeltaOnlyArcsec'].append(abs_arcsec(moon,moon_at_app_dt))
        by['moonSameDeltaArcsec'].append(abs_arcsec(moon,r['moonSameTt']))
        if row['perturb']:
            by['coordinateLatPlus0.01Arcsec'].append(row['perturb'][0])
            by['coordinateLonPlus0.01Arcsec'].append(row['perturb'][1])
        if row['zone']:
            zone['checked']+=1
            zone['pre1970' if row['year']<1970 else 'from1970']+=1
            exp=row['tzExpected']
            if r['wall']['candidates'] != exp:
                zone['autoDiff']+=1
                # Independent original vs pinned tzdb may legitimately disagree.
                same_min=[[x-args['local'][-1]*1000,o] for x,o in exp]
                if r['wall']['candidates'] != same_min:
                    zone['autoDiffIgnoringInputSeconds']+=1
                if len(mismatch['zoneExamples']) < 8:
                    mismatch['zoneExamples'].append(dict(zone=args['zone'],local=args['local'],
                        expected=exp,actual=r['wall']['candidates']))
            target=[[args['utc'],args['offset']]]
            if r['manual']['candidates'] != target:
                zone['manualDiff']+=1
    moon_fixture_idx=len(ref)-1
    moon_actual=got['results'][moon_fixture_idx]
    moon_ref=ref[moon_fixture_idx]
    check(moon_ref['band']=='explicit-moon', 'fixture ordering')
    explicit=dict(utc='2024-01-14T03:29:00Z',astroMoon=moon_actual['moon'],swissMoon=moon_ref['moon'],
                  cuspDistanceAstroArcsec=abs_arcsec(moon_actual['moon'],330),
                  cuspDistanceSwissArcsec=abs_arcsec(moon_ref['moon'],330))
    failed={k:len(v) for k,v in mismatch.items() if k != 'zoneExamples'}
    report=dict(count=len(ref), angularThresholdsArcsec=floors,
                coverage=dict(continents=sorted({x['continent'] for x in ref if x['continent']}),
                              years=[min(x['year'] for x in ref),max(x['year'] for x in ref)],
                              distinctIanaZones=len({x['zone'] for x in ref if x['zone']}),
                              ascCusps=len({x['target'] for x in ref if x['band']=='asc-cusp'}),
                              moonCusps=len({x['target'] for x in ref if x['band']=='moon-cusp'})),
                distributions={k:stats(v) for k,v in sorted(by.items())}, signDisagreements=dict(sign_breaks),
                signWarningBandsArcsec={'asc':300,'moon':120},
                moonDisagreementUniqueUtc=len(moon_disagreement_instants),
                moonOver60ArcsecondCount=sum(moon_above_60.values()),
                moonOver60ArcsecondByYear=dict(sorted(moon_above_60.items())),
                timezone=dict(zone), examples={k:v[:5] for k,v in mismatch.items()}, angularFailures=failed,
                explicitMoon=explicit, appTzVersion=got['tzVersion'], singular=got['singular'])
    if strict:
        report['strictFailures']=sum(failed.values())+zone['autoDiff']+zone['manualDiff']
    return report

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--checkout',type=Path,default=ROOT)
    parser.add_argument('--ephe-dir',type=Path,required=True)
    parser.add_argument('--zoneinfo',type=Path,help='Independent Python TZif directory; use the pinned IANA version')
    parser.add_argument('--json',type=Path)
    parser.add_argument('--private-fixtures',type=Path,help='Optional local JSON fixtures; never commit them or their detailed output')
    parser.add_argument('--assert',dest='strict',action='store_true',help='Gate candidate, not informational historical baseline')
    parser.add_argument('--moon-limit-arcsec',type=float,default=120,
                        help='Operational warning-band tolerance; set 60 to run the separate one-arcminute diagnostic')

    opts=parser.parse_args()
    ephe=opts.ephe_dir.resolve()
    check(swe.version=='2.10.03',f'Unexpected Swiss build: {swe.version}')
    for file,want in ASSET_HASHES.items():
        check(hashlib.sha256((ephe/file).read_bytes()).hexdigest()==want,f'Swiss data hash mismatch: {file}')
    swe.set_ephe_path(str(ephe))
    if opts.zoneinfo:
        zoneinfo.reset_tzpath([str(opts.zoneinfo.resolve())])
    rows,refs=map(list,zip(*[*regular_rows(),*cusp_rows(),
                             reference(datetime(2024,1,14,3,29,tzinfo=UTC),0,0,'explicit-moon')]))
    private=json.loads(opts.private_fixtures.read_text()) if opts.private_fixtures else []
    fixtures=list(transitions(private))
    proc=subprocess.run(['node',str(ROOT/'tools/accuracy-swiss-node.cjs'),str(opts.checkout)],
                        input=json.dumps(dict(rows=rows,transitions=fixtures)),text=True,check=True,capture_output=True)
    got=json.loads(proc.stdout)
    # Engineering verification at fixed UTC and fixed observer geometry. The
    # one-arcminute lunar diagnostic remains separately reported even when the
    # operational ±2 arcminute warning-band gate passes.
    check(math.isfinite(opts.moon_limit_arcsec) and 0 < opts.moon_limit_arcsec <= 120,'Bad Moon tolerance')
    report=describe(rows,got,refs,{'moon':opts.moon_limit_arcsec,'ordinaryAsc':60,'polarAsc':120},opts.strict)
    transition_rows=[]
    for expected,actual in zip(fixtures,got['transitions']):
        passed=(actual['state']==expected['state'] and actual['candidates']==expected['expected'])
        if expected['state'] in ('gap','unresolved'):
            passed &= not actual.get('finalWithoutConsent',False)
        if 'gapSeconds' in expected:
            passed &= actual.get('gapSeconds')==expected['gapSeconds']
        entry=dict(name=expected['name'],expectedState=expected['state'],actualState=actual['state'],
                   expected=expected['expected'],actual=actual['candidates'],pass_=passed)
        if expected.get('results'):
            entry.update(swissAngles=expected['swissAngles'],astroAngles=[
                [v['asc'],v['moon']] for v in actual.get('results',[])])
            if passed:
                for a,b in zip(entry['astroAngles'],entry['swissAngles']):
                    passed &= abs_arcsec(a[0],b[0])<60 and abs_arcsec(a[1],b[1])<60
                if 'expectedZodiac' in expected:
                    asc,moon=entry['astroAngles'][0]
                    passed &= [[zodiac(x),*degrees_and_minutes(x)] for x in (asc,moon)] == expected['expectedZodiac']
                if expected['name']=='Moscow fold':
                    passed &= len({zodiac(x[0]) for x in entry['astroAngles']})==2
        entry['pass_']=bool(passed)
        transition_rows.append(entry)
    report['timeZoneFixtures']=transition_rows
    report['reference']=dict(swiss=swe.version,backend='SWIEPH (hashed compressed files; fallback rejected)',
                             pythonTimezonePath=list(zoneinfo.TZPATH),seed=481510)
    check(report['count']>=10000 and report['coverage']['ascCusps']==report['coverage']['moonCusps']==12,
          'coverage invariant')
    if opts.strict:
        report['strictFailures']+=sum(not x['pass_'] for x in transition_rows)
        report['strictFailures']+=not (got['singular'] is not None and not any(got['singular']))
    if opts.json:
        opts.json.write_text(json.dumps(report,indent=2,ensure_ascii=False)+'\n')
    print(json.dumps({k:v for k,v in report.items() if k not in ('examples','timeZoneFixtures')},indent=2))
    if opts.strict and report['strictFailures']:
        print('Accuracy gate failed; inspect the JSON report.',file=sys.stderr)
        return 1
    return 0

if __name__ == '__main__':
    sys.exit(main())
