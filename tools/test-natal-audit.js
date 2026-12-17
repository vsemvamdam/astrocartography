'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
globalThis.Astronomy = require('../js/vendor/astronomy.browser.min.js');
require('../js/acg-core.js');
require('../js/natal.js');

test('near an exact sign cusp, format and whole-sign start agree', () => {
  for (let n = 0; n < 12; n++) {
    const cusp = n * 30;
    for (const offset of [-1 / 3600, -2e-12, 0, 2e-12, 1 / 3600]) {
      const expected = (n + (offset < -1e-10 ? 11 : 0)) % 12;
      const pos = ACG.zodiacPosition(cusp + offset);
      assert.equal(pos.sign, expected);
      assert.ok(pos.deg < 30);
      assert.equal(ACG.formatZodiac(cusp + offset).name, pos.name);
    }
  }
  for (const lat of [54, 65]) {
    const h = NATAL.computeHouses('W', 270, 23.44, lat);
    assert.equal(h.asc, 0);
    assert.equal(h.cusps[1], 0);
  }
  // 0.0001 arcsecond before Aries is real, not floating-point noise.
  assert.equal(ACG.zodiacPosition(-0.0001 / 3600).sign, 11);
});

test('orb cutoffs include the floating-point boundary in both orders, not a second outside', () => {
  const mars = { id: 'Mars', lon: 256.10 }, dsc = { id: 'DSC', angle: true, lon: 68.10 };
  for (const [a, b] of [[mars, dsc], [dsc, mars]]) {
    assert.equal(NATAL.computeAspects([a, b], false)[0]?.asp.id, 'opp');
  }
  assert.equal(NATAL.computeAspects([mars, { ...dsc, lon: dsc.lon - 1 / 3600 }], false).length, 0);
});

// Reference longitudes from Swiss Ephemeris 2.10.03 (SWIEPH, tropical).
// These are real times on opposite sides of a sign boundary or a polar tangency.
test('ASC, DSC and Moon stay on the correct branch at the audited boundaries', () => {
  const cases = [
    ['1976-10-27T12:07:00Z', 51.73, 39.27, 330.000037148, false],
    ['2024-01-05T08:23:22Z', 54.62, 39.72, 359.999995224, false],
    ['1976-08-08T06:22:00Z', 55.75, 37.61, 180.000003193, false],
    ['2015-05-11T22:40:00Z', 68.97, 33.10, 244.464952972, true],
    ['2024-03-16T06:00:25Z', 68.97, 33.10, 115.554270164, true],
    ['2020-02-13T09:17:00Z', 69.64, 18.99, 298.984266428, true],
    ['2024-01-30T04:17:10Z', 78.22, 15.55, 30.880784358, true],
  ];
  for (const [utc, lat, lon, expected, polar] of cases) {
    const chart = ACG.computeChart(Date.parse(utc));
    const n = NATAL.computeNatal(chart, lat, lon, { descendant: true });
    assert.ok(Math.abs(ACG.norm180(n.asc - expected)) * 3600 < 0.01, utc);
    assert.equal(Math.floor(n.asc / 30), Math.floor(expected / 30), utc);
    const dsc = n.angles.find((p) => p.id === 'DSC').lon;
    assert.ok(Math.abs(ACG.norm180(dsc - n.asc - 180)) < 1e-9);
    assert.equal(n.note.includes('ASC и DSC'), polar);
  }
  const moon = ACG.computeChart(Date.parse('2024-01-14T03:29:00Z')).bodies.find((b) => b.id === 'Moon');
  assert.ok(moon.elon < 330 && Math.abs(moon.elon - 329.999610789) * 3600 < 0.1);
});

test('polar day and night, Fortune and directed house intervals', () => {
  for (const [utc, day] of [['2024-06-21T22:00:00Z', true], ['2024-12-21T08:00:00Z', false]]) {
    const chart = ACG.computeChart(Date.parse(utc));
    for (const house of 'PKORCEW') {
      const n = NATAL.computeNatal(chart, 68.97, 33.10, { house });
      const point = (id) => n.points.find((p) => p.id === id);
      assert.equal(n.isDay, day);
      const arc = point('Moon').lon - point('Sun').lon;
      assert.ok(Math.abs(ACG.norm180(point('Fortune').lon - n.asc - (day ? arc : -arc))) < 1e-9);
      if (day && house === 'R') assert.equal(point('Sun').house, 10);
      if (day && house === 'C') assert.equal(point('Sun').house, 11);
      let total = 0;
      for (let h = 1; h <= 12; h++) {
        const a = n.cusps[h], b = n.cusps[h % 12 + 1], span = ACG.norm180(b - a);
        total += Math.abs(span);
        assert.equal(NATAL.houseOf(a, n.cusps), h);
        assert.equal(NATAL.houseOf(ACG.norm360(a + span / 2), n.cusps), h);
      }
      assert.ok(Math.abs(total - 360) < 1e-8);
    }
  }
});

test('all reviewed settlements retain their civil zone, country and coordinates', async () => {
  const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
  const read = (file) => fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8');
  const ctx = vm.createContext({ atob, URL, setTimeout, clearTimeout, AbortController,
    fetch: async (url) => ({ ok: true, json: async () => JSON.parse(read(url)) }) });
  ctx.window = ctx;
  for (const name of ['data', 'tz-history', 'acg-core', 'tz-polygons']) {
    vm.runInContext(read('js/' + name + '.js'), ctx);
  }
  const d = ctx.ACG_DATA, cities = new Map(d.cities.split('\n').map((line) => {
    const f = line.split('|');
    return [JSON.stringify([f[0], d.countries[f[2]], f[3] / 100, f[4] / 100]), d.tzs[f[5]]];
  }));
  const records = read('tools/city-zones.csv').trim().split(/\r?\n/).slice(1);
  assert.equal(records.length, 192);
  for (const line of records) {
    const [name, country, y, x, oldZone, zone, corrected, lat, lon] = line.split(',');
    const a = +(lat || y), b = +(lon || x);
    assert.equal(cities.get(JSON.stringify([name, corrected || country, a, b])), zone, name);
    assert.ok(ctx.ACG.isTimeZone(zone) && ctx.ACG.isTimeZone(oldZone), name);
    assert.equal(await ctx.TzPolygons.lookup(a, b), zone, name);
  }
  // Corrections for civil settlements must not leak into adjacent points.
  assert.equal(await ctx.TzPolygons.lookup(76.021, -65.11), 'America/Thule');
  assert.equal(ctx.ACG.tzOffsetSeconds('America/Anchorage', Date.UTC(1976, 0, 15)), -36000);
  assert.equal(ctx.ACG.tzOffsetSeconds('Asia/Ust-Nera', Date.UTC(1976, 0, 15)), 32400);
});
