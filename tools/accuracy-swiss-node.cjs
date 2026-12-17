/*
 * AstroSky side of the offline accuracy benchmark. It never imports or ships Swiss
 * Ephemeris. Read a generated reference input from stdin and write results to stdout.
 */
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

async function main() {
  const checkout = path.resolve(process.argv[2] || '.');
  const js = (file) => path.join(checkout, 'js', file);
  const A = globalThis.Astronomy = require(js('vendor/astronomy.browser.min.js'));
  globalThis.window = globalThis;
  require(js('tz-history.js'));
  require(js('acg-core.js'));
  require(js('natal.js'));
  const {ACG, NATAL} = globalThis;
  const input = JSON.parse(fs.readFileSync(0, 'utf8'));
  // Diagnostic at identical TT must use the same lunar model as the chart.
  const readMoon = ACG.moonLongitude || ((t) => A.Ecliptic(A.GeoVector(A.Body.Moon, t, true)).elon);

  function angles(utc, lat, lon, swissDelta) {
    const chart = ACG.computeChart(utc);
    const ramc = ACG.norm360(chart.gast + lon);
    const result = NATAL.angleStatus
      ? NATAL.angleStatus(ramc, chart.eps, lat)
      : { valid: true, asc: NATAL.computeHouses('P', ramc, chart.eps, lat).asc };
    const t = A.MakeTime(new Date(utc));
    const sameTt = new A.AstroTime(t);
    sameTt.tt = sameTt.ut + swissDelta / 86400;
    return {
      asc: result.valid ? result.asc : null,
      moon: chart.bodies.find((b) => b.id === 'Moon').elon,
      moonSameTt: readMoon(sameTt),
      delta: (t.tt - t.ut) * 86400,
      gast: chart.gast,
      eps: chart.eps,
    };
  }

  function legacy([y, mo, d, h, m, s], zone, offsetSeconds) {
    try {
      const o = ACG.localToUtc(y, mo, d, h, m, zone, offsetSeconds == null ? null : offsetSeconds / 60);
      return {
        candidates: o.gap ? [] : [[o.utc, Math.round(o.offset * 60)]],
        provisional: o.gap ? [o.utc, Math.round(o.offset * 60)] : null,
        // Published app recompute() previously proceeded on the normalized UTC.
        finalWithoutConsent: Boolean(o.gap),
        state: o.gap ? 'gap' : o.ambiguous ? 'overlap' : 'ok',
      };
    } catch (e) {
      return {candidates: [], state: 'unresolved', finalWithoutConsent: true};
    }
  }

  function wall(parts, zone, manual = null) {
    if (!ACG.resolveLocalTime) return legacy(parts, zone, manual);
    const [year, month, day, hour, minute, second] = parts;
    const r = ACG.resolveLocalTime({year, month, day, hour, minute, second, zone, offsetSeconds: manual});
    return {
      state: r.status === 'ambiguous' ? 'overlap' : r.status,
      candidates: r.candidates.map((c) => [c.utc, c.offsetSeconds]),
      gapSeconds: r.gap?.seconds ?? null,
      finalWithoutConsent: r.status === 'gap' && r.candidates.length > 0,
    };
  }

  function show(results, fixture) {
    return results.candidates.map(([utc, offset]) => ({
      utc, offset, ...angles(utc, fixture.lat, fixture.lon, fixture.delta),
    }));
  }

  const results = [];
  for (const row of input.rows) {
    const out = angles(row.utc, row.lat, row.lon, row.delta);
    if (row.local) {
      out.wall = wall(row.local, row.zone);
      out.manual = wall(row.local, row.zone, row.offset);
    }
    results.push(out);
  }
  const transitions = input.transitions.map((fixture) => {
    const result = wall(fixture.local, fixture.zone, fixture.manual ?? null);
    return {...result, results: fixture.results ? show(result, fixture) : undefined};
  });
  const singular = NATAL.angleStatus ? [
    [0, 23.44, 90], [0, 23.44, -90],
    [270, 23.44, 90-23.44], [90, 23.44, -90+23.44],
    [NaN, 23.44, 20], [0, 23.44, 91],
  ].map((a) => NATAL.angleStatus(...a).valid) : null;
  assert.equal(results.length, input.rows.length);
  process.stdout.write(JSON.stringify({
    results, transitions, singular,
    tzVersion: globalThis.TZ_HISTORY?.v || null,
    angleStatus: Boolean(NATAL.angleStatus),
  }));
}
main().catch((err) => { console.error(err); process.exitCode = 1; });
