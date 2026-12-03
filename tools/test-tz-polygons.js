/* node --test tools/test-tz-polygons.js */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const script = require('node:fs').readFileSync(path.resolve(__dirname, '../js/tz-polygons.js'), 'utf8');
const dir = path.resolve(__dirname, '..');
const hasDB = 'assets/tz-polygons-2026d/';
function setup(custom, browser = {}) {
  const calls = [];
  const ctx = vm.createContext({ atob, URL, ...browser, fetch: async (url, opts) => {
    calls.push(url);
    if (custom) return custom(url, calls, opts);
    return { ok: true, json: async () => JSON.parse(await fs.readFile(path.join(dir, url), 'utf8')) };
  } });
  vm.runInContext(script, ctx, { filename: 'tz-polygons.js' });
  return { lookup: ctx.TzPolygons.lookup, version: ctx.TzPolygons.version, calls };
}

test('Iberian border: Elvas uses Lisbon and Badajoz uses Madrid; no eager loads', async () => {
  const { lookup, version, calls } = setup();
  assert.equal(version, '2026d');
  assert.deepEqual(calls, []);
  const [pt, es] = await Promise.all([lookup(38.881, -7.162), lookup(38.8786, -6.9701)]);
  assert.deepEqual([pt, es], ['Europe/Lisbon', 'Europe/Madrid']);
  assert.deepEqual(calls, [hasDB + 'manifest.json', hasDB + '5-4.json']);
});

test('comprehensive IDs needed for historical timezone conversion across continents', async () => {
  const { lookup } = setup();
  const cases = [
    [54.6296, 39.7415, 'Europe/Moscow'],      // Ryazan
    [55.7558, 37.6173, 'Europe/Moscow'],
    [52.3676, 4.9041, 'Europe/Amsterdam'],
    [-13.8333, -171.7667, 'Pacific/Apia'],
    [27.7172, 85.3240, 'Asia/Kathmandu'],
    [35.6895, 139.6917, 'Asia/Tokyo'],
    [-31.95, 115.86, 'Australia/Perth'],
    [-47.7, -65.91, 'America/Argentina/Rio_Gallegos'],
    [-33.9249, 18.4241, 'Africa/Johannesburg'],
    [40.7128, -74.0060, 'America/New_York'],
    [-77.8419, 166.6863, 'Antarctica/McMurdo'],
    [36.275, -110.23, 'America/Denver'],     // Navajo Nation
    [35.81, -110.43, 'America/Phoenix'],     // Hopi enclave
  ];
  for (const [lat, lon, tz] of cases) assert.equal(await lookup(lat, lon), tz, `${lat}, ${lon}`);
});

test('ocean coordinates and degenerate/impossible inputs are unresolved, not UTC', async () => {
  const { lookup, calls } = setup();
  for (const pair of [[90, 0], [-90, 0], [91, 20], [0, 181], [0, -181], [Infinity, 12], [0, NaN], [null, 0], ['2', 17]]) {
    assert.equal(await lookup(...pair), null, JSON.stringify(pair));
  }
  assert.equal(calls.length, 0);
  assert.equal(await lookup(0, 0), null);
  assert.equal(await lookup(0, 180), null);
});

test('date-line Fijian polygon survives split and two spellings of its longitude', async () => {
  const { lookup } = setup();
  for (const lon of [179.97, -179.97, 180, -180]) assert.equal(await lookup(-16.82, lon), 'Pacific/Fiji');
  for (const lon of [-179.25, 179.25]) assert.equal(await lookup(66.15, lon), 'Asia/Anadyr');
});

test('tile seam in eastern Africa gives the same land zone on both sides', async () => {
  const { lookup } = setup();
  for (const lat of [-0.00001, 0, 0.00001]) {
    for (const lon of [29.99999, 30, 30.00001]) assert.equal(await lookup(lat, lon), 'Africa/Kampala');
  }
});

test('missing tile files fail closed and retries recover', async () => {
  const { lookup, calls } = setup(async (url, log) => {
    if (url.endsWith('5-4.json') && log.filter(x => x === url).length === 1) return { ok: false, status: 503 };
    return { ok: true, json: async () => JSON.parse(await fs.readFile(path.join(dir, url), 'utf8')) };
  });
  await assert.rejects(lookup(38.881, -7.162), /HTTP 503/);
  assert.equal(await lookup(38.881, -7.162), 'Europe/Lisbon');
  assert.equal(calls.filter(s => s.endsWith('manifest.json')).length, 1);
  assert.equal(calls.filter(s => s.endsWith('5-4.json')).length, 2);
});

function ring(vertices) {
  const bytes = [];
  let px = 0, py = 0;
  for (const [x, y] of vertices) {
    for (const d of [x - px, y - py]) {
      let u = d >= 0 ? 2 * d : -2 * d - 1;
      while (u >= 128) { bytes.push(u % 128 + 128); u = Math.floor(u / 128); }
      bytes.push(u);
    }
    px = x; py = y;
  }
  const xs = vertices.map(x => x[0]), ys = vertices.map(x => x[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys), Buffer.from(bytes).toString('base64')];
}

function square(a, b, c, d) { return ring([[a, b], [c, b], [c, d], [a, d]]); }

test('hole interior, source-edge guard and overlapping distinct zones are separate states', async () => {
  const { lookup } = setup(async u => ({ ok: true, json: async () => u.endsWith('manifest.json')
    ? { version: '2026d', scale: 100000, tileDegrees: 30, tiles: ['6-3'] }
    : [
      ['Zone/West', [[square(100000, 100000, 400000, 400000), square(200000, 200000, 300000, 300000)]]],
      ['Zone/East', [[square(350000, 100000, 500000, 400000)]]],
    ],
  }));
  assert.equal(await lookup(1.5, 1.5), 'Zone/West');
  assert.equal(await lookup(2.5, 2.5), null);
  assert.equal(await lookup(2.5, 3.00005), null);
  assert.equal(await lookup(1.5, 3.75), null);
  assert.equal(await lookup(2.5, 4.5), 'Zone/East');
});

test('all geographic IANA IDs are present in the pinned browser transition DB', async () => {
  require('../js/tz-history');
  const ruleZones = globalThis.TZ_HISTORY.zones;
  const manifest = JSON.parse(await fs.readFile(path.join(dir, hasDB, 'manifest.json'), 'utf8'));
  const unique = new Set();
  for (const id of manifest.tiles) {
    for (const [tz] of JSON.parse(await fs.readFile(path.join(dir, hasDB, id + '.json'), 'utf8'))) unique.add(tz);
  }
  assert.equal(unique.size, manifest.zones);
  for (const tz of unique) assert.ok(Object.hasOwn(ruleZones, tz), tz);
});

test('automatic lookup aborts a hung request instead of awaiting it indefinitely', async () => {
  let timeoutMs = 0, cleared = false;
  const { lookup } = setup((url, _calls, opts) => new Promise((_res, reject) => {
    assert.ok(url.endsWith('manifest.json'));
    opts.signal.addEventListener('abort', () => reject(new Error('aborted')));
  }), {
    AbortController,
    setTimeout(fn, ms) { timeoutMs = ms; queueMicrotask(fn); return 5; },
    clearTimeout(id) { assert.equal(id, 5); cleared = true; },
  });
  await assert.rejects(lookup(38.881, -7.162), /aborted/);
  assert.equal(timeoutMs, 12000);
  assert.equal(cleared, true);
});
