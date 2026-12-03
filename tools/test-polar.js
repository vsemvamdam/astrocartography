/* node tools/test-polar.js — geometric checks independent of ephemerides. */
'use strict';
const assert = require('node:assert/strict');
globalThis.Astronomy = require('../js/vendor/astronomy.browser.min.js');
require('../js/acg-core.js');
require('../js/natal.js');
const N = globalThis.NATAL;
const rad = Math.PI / 180;
const deg = 1 / rad;
const eps = 23.436;
const diff = (a, b) => ((a - b + 540) % 360) - 180;
const sin = x => Math.sin(x * rad);
const cos = x => Math.cos(x * rad);

function altitudeDot(ramc, obliquity, latitude, longitude) {
  // Scalar product of the observer's zenith with a unit ecliptic vector,
  // rotated separately into the equatorial frame.
  const zenith = [cos(latitude) * cos(ramc), cos(latitude) * sin(ramc), sin(latitude)];
  const point = [cos(longitude), sin(longitude) * cos(obliquity), sin(longitude) * sin(obliquity)];
  return zenith.reduce((alt, v, i) => alt + v * point[i], 0);
}

const cap = 90 - eps;
assert.equal(N.angleStatus(270, eps, cap).reason, 'coincident-horizon');
assert.equal(N.angleStatus(90, eps, -cap).reason, 'coincident-horizon');
assert.equal(N.angleStatus(123, eps, 90).reason, 'geographic-pole');
assert.equal(N.angleStatus(345, eps, -90).reason, 'geographic-pole');
assert.equal(N.angleStatus(0, eps, -90.00001).reason, 'invalid-coordinates');
assert.equal(N.angleStatus(0, 0, 0).reason, 'invalid-coordinates');
assert.equal(N.angleStatus(Infinity, eps, 0).reason, 'invalid-coordinates');
for (const latitude of [-85, -70, 70, 85]) {
  const critical = Math.asin(-cos(latitude) * cos(eps) / (sin(latitude) * sin(eps))) * deg;
  for (const exact of [critical, 180 - critical]) {
    const ambiguous = N.computeHouses('P', exact, eps, latitude);
    assert.deepEqual([ambiguous.valid, ambiguous.reason, ambiguous.asc, ambiguous.cusps], [false, 'grazing-horizon', null, null]);
    const before = N.angleStatus(exact - 1e-5, eps, latitude);
    const after = N.angleStatus(exact + 1e-5, eps, latitude);
    assert(before.valid && after.valid);
    assert(Math.abs(diff(before.asc, after.asc)) > 179.999);
  }
}
let horizonChecks = 0, houseChecks = 0;
for (const latitude of [-89.999, -85, -75, -cap - 1e-5, -cap + 1e-5, -54.63, 0, 54.63, cap - 1e-5, cap + 1e-5, 75, 85, 89.999]) {
  for (let ramc = 0.123; ramc < 360; ramc += 0.625) {
    const a = N.angleStatus(ramc, eps, latitude);
    assert(a.valid, JSON.stringify({ ramc, latitude, a }));
    assert(Math.abs(altitudeDot(ramc, eps, latitude, a.asc)) < 2e-14);
    const before = altitudeDot(ramc - 1e-5, eps, latitude, a.asc);
    const after = altitudeDot(ramc + 1e-5, eps, latitude, a.asc);
    assert(after > before, JSON.stringify({ ramc, latitude, a, after, before }));
    horizonChecks++;
    for (const hs of N.HOUSE_SYSTEMS.map(h => h.id)) {
      const h = N.computeHouses(hs, ramc, eps, latitude);
      assert(h.valid);
      assert(h.cusps.slice(1).length === 12 && h.cusps.slice(1).every(Number.isFinite));
      assert(Math.abs(diff(h.asc, a.asc)) < 1e-12);
      if (['P', 'K'].includes(hs) && Math.abs(latitude) >= cap) {
        assert.equal(h.used, 'O');
        assert.match(h.note, /Порфирию/);
      }
      houseChecks++;
    }
  }
}
const polar = N.computeHouses('P', 17, eps, 90);
assert.equal(polar.asc, null);
assert.equal(polar.cusps, null);
console.log(`Polar geometry: ${horizonChecks} rising horizon intersections, ${houseChecks} finite house-system cases, explicit pole/coincidence/grazing rejection.`);

// Cross-module contract: normal charts, fallback house system, valid map lines,
// a major city, and a polar destination in a month with known return instants.
require('../js/cycles.js');
require('../js/features.js');
require('../js/diary.js');
const { ACG, FEAT, DIARY } = globalThis;
const utc = Date.UTC(2000, 0, 1, 12);
const chart = ACG.computeChart(utc);
const place = { name: 'London', lat: 51.5074, lon: -0.1278, tz: 'Europe/London' };
const normal = N.computeNatal(chart, place.lat, place.lon);
const subPolar = N.computeNatal(chart, 78.2232, 15.6469);
assert.equal(subPolar.used, 'O');
assert(normal.points.length > 10 && normal.points.every(p => Number.isFinite(p.lon) && p.house > 0));
assert(Number.isFinite(subPolar.asc));
assert.throws(() => N.computeNatal(chart, 90, 0), /geographic-pole/);
assert.throws(() => N.computeNatal(chart, 40, 181), /longitude/);
assert.equal(FEAT.scoreSolarPlace(chart, 90, 0, 'P'), null);
assert.equal(FEAT.rankSolarCities(chart, [place, { name: 'Pole', lat: 90, lon: 0 }], 'P').length, 1);
assert(Number.isFinite(FEAT.composite(normal, subPolar, 'P').asc));
for (const b of chart.bodies) assert(Number.isFinite(b.mc) && Number.isFinite(b.ic));
const cfg = { date: '2000-01-01', place, natal: { house: 'P' }, nodeMode: 'true' };
const first = DIARY.dayNumber('2026-03-01');
const withOrdinaryReturns = DIARY.month(chart, cfg, first);
const withPolarReturns = DIARY.month(chart, {
  ...cfg, solar: { place: { name: 'North pole', lat: 90, lon: 0 } },
  lunar: { place: { name: 'South pole', lat: -90, lon: 0 } },
}, first);
assert.equal(withOrdinaryReturns.days.size, 31);
assert.equal(withPolarReturns.days.size, 31);
for (const [d, x] of withPolarReturns.days) {
  const ordinary = withOrdinaryReturns.days.get(d);
  assert(ordinary.solar.house && ordinary.lunar.house);
  assert.equal(x.solar.utc, ordinary.solar.utc);
  assert.equal(x.lunar.utc, ordinary.lunar.utc);
  assert.equal(x.solar.house, null);
  assert.equal(x.lunar.topic, null);
  assert(x.focus && x.caution);
}
console.log('Integrated checks: natal (London/Svalbard), map angles, polar solar-place ranking, composite, 31 ordinary and 31 polar-location diary days.');
