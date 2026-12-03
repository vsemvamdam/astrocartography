#!/usr/bin/env python3
"""Compare the bundled resolver with Python zoneinfo reading freshly compiled IANA 2026f full backzone TZif."""
from datetime import datetime, timedelta, timezone
from pathlib import Path
import json
import random
import subprocess
import sys
from zoneinfo import ZoneInfo

UTC = timezone.utc
ROOT = Path(__file__).resolve().parents[1]
START = datetime(1800, 1, 1, tzinfo=UTC)
END = datetime(2101, 1, 1, tzinfo=UTC)
DELTA = timedelta(seconds=1)
NODE = """
const fs = require('node:fs');
require('./js/acg-core.js');
const A = globalThis.ACG;
const checks = JSON.parse(fs.readFileSync(0,'utf8'));
const out = checks.map(([z, kind, value]) => {
 if (kind === 0) return A.tzOffsetSeconds(z, value);
 const [year, month, day, hour, minute, second] = value;
 const r = A.resolveLocalTime({ zone:z, year,month,day,hour,minute,second });
 return r.candidates.map(c => [c.utc,c.offsetSeconds]);
});
console.log(JSON.stringify(out));
"""


def fields(d):
    return [d.year, d.month, d.day, d.hour, d.minute, d.second]


def clock_candidates(local, zone):
    candidates = {}
    for fold in [0, 1]:
        dt = local.replace(tzinfo=zone, fold=fold)
        instant = dt.astimezone(UTC)
        if instant.astimezone(zone).replace(tzinfo=None) == local:
            candidates[int(instant.timestamp()) * 1000] = int(dt.utcoffset().total_seconds())
    return sorted([utc, offset] for utc, offset in candidates.items())


def transition_instants(zone_file):
    report = subprocess.check_output(
        ['zdump', '-i', '-c', '1800,2101', str(zone_file)], text=True,
    )
    for line in report.strip().splitlines()[2:]:
        date, clock, off, *_ = line.split('\t')
        digits = off[1:].ljust(6, '0')
        offset = (1 if off[0] == '+' else -1) * (
            int(digits[:2]) * 3600 + int(digits[2:4]) * 60 + int(digits[4:])
        )
        t = [int(n) for n in clock.split(':')]
        start = datetime.fromisoformat(date).replace(tzinfo=UTC)
        utc = start + timedelta(seconds=t[0] * 3600 + (t[1] if len(t) >= 2 else 0) * 60
                                + (t[2] if len(t) == 3 else 0) - offset)
        yield utc


def main():
    if len(sys.argv) != 2:
        raise SystemExit('Pass the compiled 2026f full-backzone zoneinfo directory.')
    db = Path(sys.argv[1]).resolve()
    ids = json.loads(subprocess.check_output(
        ['node', '-e', "require('./js/tz-history');console.log(JSON.stringify(Object.keys(TZ_HISTORY.zones)))"],
        cwd=ROOT, text=True,
    ))
    rng = random.Random(2026)
    count_utc = count_wall = count_gaps = count_repeats = 0
    checks, expectations = [], []
    for zid in ids:
        with (db / zid).open('rb') as f:
            zone = ZoneInfo.from_file(f, key=zid)

        def compare_offset(utc):
            nonlocal count_utc
            checks.append([zid, 0, int(utc.timestamp()) * 1000])
            expectations.append(int(utc.astimezone(zone).utcoffset().total_seconds()))
            count_utc += 1

        def compare_wall(wall):
            nonlocal count_wall, count_gaps, count_repeats
            if not 1800 <= wall.year <= 2100:
                return
            checks.append([zid, 1, fields(wall)])
            expect = clock_candidates(wall, zone)
            expectations.append(expect)
            count_wall += 1
            count_gaps += len(expect) == 0
            count_repeats += len(expect) > 1

        for yr in [1800, 1850, 1900, 1950, 1969, 1970, 2026, 2038, 2050, 2075, 2100]:
            utc = datetime(yr, rng.randrange(1, 13), rng.randrange(1, 29), rng.randrange(24),
                           rng.randrange(60), rng.randrange(60), tzinfo=UTC)
            compare_offset(utc)
            compare_wall(utc.astimezone(zone).replace(tzinfo=None))

        for utc in transition_instants(db / zid):
            if not START <= utc < END:
                continue
            before, after = (utc - DELTA).astimezone(zone), utc.astimezone(zone)
            compare_offset(utc - DELTA)
            compare_offset(utc)
            old_offset, new_offset = before.utcoffset(), after.utcoffset()
            if old_offset != new_offset:
                wall = utc.replace(tzinfo=None) + old_offset + timedelta(seconds=int((new_offset - old_offset).total_seconds()) // 2)
                compare_wall(wall)

    proc = subprocess.run(['node', '-e', NODE], cwd=ROOT, input=json.dumps(checks, separators=(',', ':')),
                          capture_output=True, check=True, text=True)
    actual = json.loads(proc.stdout)
    assert len(actual) == len(expectations)
    mismatches = [(checks[i], a, b) for i, (a, b) in enumerate(zip(actual, expectations)) if a != b]
    if mismatches:
        print(json.dumps(mismatches[:15], ensure_ascii=False))
        raise SystemExit(f'{len(mismatches)} mismatches out of {len(checks)} comparisons')
    print(f'{len(ids)} IANA names; {count_utc} UTC offset comparisons and {count_wall} local conversions; '
          f'{count_gaps} gap, {count_repeats} repeated wall-time samples; no differences.')


if __name__ == '__main__':
    main()
