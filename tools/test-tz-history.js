#!/usr/bin/env node
'use strict';
const assert = require('node:assert/strict');
require('../js/acg-core.js');
const { resolveLocalTime: resolve, localToUtc: legacy, tzOffsetSeconds, timeZoneVersion, isTimeZone } = globalThis.ACG;
const at = (zone, year, month, day, hour, minute, second = 0, extra = {}) =>
  resolve({ zone, year, month, day, hour, minute, second, ...extra });
const iso = (candidate) => new Date(candidate.utc).toISOString();
const times = (r) => r.candidates.map((candidate) => [iso(candidate), candidate.offsetSeconds]);

// Runtime-independent results, even with no browser/Node ICU formatter.
const dtf = Intl.DateTimeFormat;
Intl.DateTimeFormat = () => { throw new Error('test: host tzdb must not be used'); };
try {
  assert.equal(timeZoneVersion(), '2026f');
  for (const id of ['UTC', 'Europe/Kiev', 'Europe/Kyiv', 'Asia/Katmandu', 'Asia/Kathmandu', 'Pacific/Enderbury']) {
    assert.equal(isTimeZone(id), true);
  }
  for (const id of [null, '', 'Invalid/Zone', 'Factory', 'constructor', '__proto__']) {
    assert.equal(isTimeZone(id), false);
    assert.equal(at(id, 2024, 1, 1, 12, 0).status, 'unresolved');
    assert.throws(() => legacy(2024, 1, 1, 12, 0, id), /unknown_zone/);
  }

  const summer95 = at('Europe/Moscow', 1995, 8, 12, 12, 0);
  assert.deepEqual(times(summer95), [['1995-08-12T08:00:00.000Z', 14400]]);
  const moscow = at('Europe/Moscow', 2014, 10, 26, 1, 30, 47);
  assert.equal(moscow.status, 'ambiguous');
  assert.deepEqual(times(moscow), [['2014-10-25T21:30:47.000Z', 14400], ['2014-10-25T22:30:47.000Z', 10800]]);
  assert.equal(at('Europe/Moscow', 2014, 10, 26, 0, 59, 59).candidates.length, 1);
  assert.equal(at('Europe/Moscow', 2014, 10, 26, 1, 0, 0).candidates.length, 2);
  assert.equal(at('Europe/Moscow', 2014, 10, 26, 2, 0, 0).candidates.length, 1);
  assert.equal(legacy(2014, 10, 26, 1, 30, 'Europe/Moscow', null, null, 47).utc, moscow.candidates[0].utc);

  const amsterdam = at('Europe/Amsterdam', 2024, 3, 31, 2, 30, 11);
  assert.equal(amsterdam.status, 'gap');
  assert.deepEqual(amsterdam.candidates, []);
  assert.equal(amsterdam.gap.seconds, 3600);
  assert.deepEqual([amsterdam.gap.before, amsterdam.gap.after], [3600, 7200]);
  assert.deepEqual([iso(amsterdam.gap.earlier), iso(amsterdam.gap.later)], ['2024-03-31T00:30:11.000Z', '2024-03-31T01:30:11.000Z']);
  assert.deepEqual([amsterdam.gap.earlier.shiftSeconds, amsterdam.gap.later.shiftSeconds], [-3600, 3600]);
  assert.equal(legacy(2024, 3, 31, 2, 30, 'Europe/Amsterdam', null, null, 11).utc, amsterdam.gap.later.utc);

  for (const [hour, minute, sec] of [[0, 0, 0], [12, 0, 0], [23, 59, 59]]) {
    const samoa = at('Pacific/Apia', 2011, 12, 30, hour, minute, sec);
    assert.equal(samoa.status, 'gap');
    assert.deepEqual(samoa.candidates, []);
    assert.deepEqual([samoa.gap.seconds, samoa.gap.before, samoa.gap.after], [86400, -36000, 50400]);
    assert.deepEqual([samoa.gap.earlier.shiftSeconds, samoa.gap.later.shiftSeconds], [-86400, 86400]);
  }
  assert.equal(at('Pacific/Apia', 2011, 12, 29, 23, 59, 59).status, 'ok');
  assert.equal(at('Pacific/Apia', 2011, 12, 31, 0, 0, 0).status, 'ok');

  const lordHowe = at('Australia/Lord_Howe', 2024, 4, 7, 1, 45);
  assert.equal(lordHowe.status, 'ambiguous');
  assert.deepEqual(times(lordHowe), [['2024-04-06T14:45:00.000Z', 39600], ['2024-04-06T15:15:00.000Z', 37800]]);
  assert.deepEqual(times(at('Asia/Kathmandu', 2024, 6, 21, 12, 0)), [['2024-06-21T06:15:00.000Z', 20700]]);
  assert.deepEqual(times(at('Europe/Lisbon', 2024, 6, 21, 12, 0)), [['2024-06-21T11:00:00.000Z', 3600]]);
  assert.deepEqual(times(at('Europe/Madrid', 2024, 6, 21, 12, 0)), [['2024-06-21T10:00:00.000Z', 7200]]);
  assert.deepEqual(times(at('Europe/Amsterdam', 1860, 3, 1, 12, 0, 30, { longitude: 10 })), [['1860-03-01T11:40:58.000Z', 1172]]);
  assert.deepEqual(times(at('Europe/Moscow', 1850, 1, 1, 12, 0, 30, { longitude: 39.7167 })), [['1850-01-01T09:21:38.000Z', 9532]]);
  assert.equal(at('Europe/Moscow', 1850, 1, 1, 12, 0, 30, { longitude: 39.7167 }).candidates[0].source, 'lmt');

  for (const offsetSeconds of [0, -1172, 1172, -86400, 86400]) {
    const manual = at('Invalid/Zone', 1900, 1, 1, 0, 0, 59, { offsetSeconds });
    assert.equal(manual.status, 'ok');
    assert.equal(manual.candidates[0].offsetSeconds, offsetSeconds);
    assert.equal(manual.candidates[0].source, 'manual');
    assert.equal(manual.candidates[0].utc, Date.UTC(1900, 0, 1, 0, 0, 59) - offsetSeconds * 1000);
  }
  for (const offsetSeconds of [86401, -86401, 1.5, '3600', NaN]) {
    assert.equal(at('UTC', 1900, 1, 1, 0, 0, 0, { offsetSeconds }).status, 'invalid');
  }
  for (const input of [[1799, 12, 31, 23, 59, 59], [2101, 1, 1, 0, 0, 0], [1900, 2, 29, 1, 0, 0], [2000, 4, 31, 1, 0, 0], [2024, 1, 1, 24, 0, 0], [2024, 1, 1, 1, 0, 60]]) {
    assert.equal(at('UTC', ...input).status, 'invalid');
  }
  assert.equal(at('UTC', 2000, 2, 29, 1, 0, 0).status, 'ok');
  assert.equal(at('Pacific/Kiritimati', 1800, 1, 1, 0, 0).status, 'ok');
  assert.equal(at('America/Adak', 2100, 12, 31, 23, 59, 59).status, 'ok');
  assert.equal(legacy(2101, 1, 1, 0, 0, 'America/Adak').utc, Date.parse('2101-01-01T10:00:00Z'));

  // Exercise explicit future POSIX-rule expansion, not a last-observed-offset guess.
  assert.equal(tzOffsetSeconds('Pacific/Auckland', Date.UTC(2100, 0, 1)), 46800);
  assert.equal(tzOffsetSeconds('Pacific/Auckland', Date.UTC(2100, 6, 1)), 43200);
  assert.equal(tzOffsetSeconds('America/Havana', Date.UTC(2026, 10, 2, 12)), -14400);
} finally {
  Intl.DateTimeFormat = dtf;
}
console.log('Pinned tzdata: validation, seconds, overlaps, gaps, full calendar skip, aliases, historical and future rules: PASS');
