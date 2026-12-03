#!/usr/bin/env node
/* Generate a deterministic civil-time snapshot from verified upstream IANA tzdata.
   Usage: curl -fLO https://data.iana.org/time-zones/releases/tzdata2026f.tar.gz
          node tools/build_tz_history.js /path/to/tzdata2026f.tar.gz [--check]
   Requires GNU zic/zdump (tested glibc 2.41), GNU make, awk and tar. No network here. */
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const VERSION = '2026f';
const SHA256 = '01b4a91cec5167ed48c11e8ab78f2048cead78ce94b0cafcad0ae8c5a3044d3d';
const START_YEAR = 1799, END_YEAR = 2102, SPLIT_YEAR = 2027;
const epoch = (year) => Date.UTC(year, 0, 1) / 1000;
const START = epoch(START_YEAR), END = epoch(END_YEAR), SPLIT = epoch(SPLIT_YEAR);
const SOURCE = path.resolve(process.argv[2] || '');
const RU_EMPIRE = new Set(('Europe/Moscow Europe/Minsk Europe/Kiev Europe/Kyiv Europe/Zaporozhye Europe/Simferopol Europe/Chisinau Europe/Riga Europe/Tallinn ' +
  'Europe/Vilnius Europe/Samara Europe/Volgograd Europe/Saratov Europe/Kirov Europe/Astrakhan Europe/Ulyanovsk Asia/Yekaterinburg Asia/Omsk ' +
  'Asia/Novosibirsk Asia/Barnaul Asia/Tomsk Asia/Novokuznetsk Asia/Krasnoyarsk Asia/Irkutsk Asia/Chita Asia/Yakutsk Asia/Vladivostok Asia/Khandyga Asia/Ust-Nera ' +
  'Asia/Magadan Asia/Sakhalin Asia/Srednekolymsk Asia/Kamchatka Asia/Anadyr Asia/Tbilisi Asia/Baku Asia/Yerevan Asia/Almaty Asia/Tashkent Asia/Samarkand ' +
  'Asia/Bishkek Asia/Dushanbe Asia/Ashgabat Asia/Qyzylorda Asia/Aqtobe Asia/Aqtau Asia/Atyrau Asia/Oral Asia/Qostanay').split(' '));

function run(bin, args, cwd) {
  return execFileSync(bin, args, { cwd, encoding: 'utf8', env: { ...process.env, TZ: 'UTC', LC_ALL: 'C' }, maxBuffer: 8 * 1024 * 1024 });
}
function listDir(dir, prefix = '') {
  return fs.readdirSync(dir).flatMap((name) => {
    const location = path.join(dir, name), id = prefix + name;
    return fs.lstatSync(location).isDirectory() ? listDir(location, id + '/') : [id];
  });
}
function readOffset(s) {
  const match = /^([+-])(\d{2})(\d{2})?(\d{2})?$/.exec(s);
  if (!match) throw new Error('Malformed zdump offset: ' + s);
  return (match[1] === '-' ? -1 : 1) * (3600 * +match[2] + 60 * +(match[3] || 0) + +(match[4] || 0));
}
function readZone(zoneDir, zone) {
  const lines = run('zdump', ['-i', '-c', START_YEAR + ',' + END_YEAR, path.join(zoneDir, zone)]).trim().split('\n').slice(1);
  const periods = [];
  for (const line of lines) {
    const [day, clock, offset, abbr = '', dst] = line.split('\t');
    const off = readOffset(offset);
    const mean = +(dst !== '1' && (abbr === 'LMT' || (RU_EMPIRE.has(zone) && off % 900 !== 0)));
    const dateTime = clock === '-' ? null : clock.split(':').map(Number);
    const at = day === '-' ? START : Date.parse(day + 'T00:00:00Z') / 1000 + (dateTime[0] * 3600 + (dateTime[1] || 0) * 60 + (dateTime[2] || 0)) - off;
    if (!Number.isSafeInteger(at) || at < START || at >= END || Math.abs(off) > 86400) throw new Error('Invalid period: ' + zone + ': ' + line);
    const prev = periods[periods.length - 1];
    if (prev && at <= prev[0]) {
      if (at === prev[0]) { periods[periods.length - 1] = [at, off, mean]; continue; }
      throw new Error('Out-of-order transition: ' + zone);
    }
    if (!prev || prev[1] !== off || prev[2] !== mean) periods.push([at, off, mean]);
  }
  if (!periods.length || periods[0][0] !== START) throw new Error('No initial offset: ' + zone);
  return periods;
}
function encode(periods, start) {
  const bytes = [];
  function uint(value) {
    if (!Number.isSafeInteger(value) || value < 0) throw new Error('Invalid unsigned value: ' + value);
    while (value >= 128) { bytes.push(value % 128 + 128); value = Math.floor(value / 128); }
    bytes.push(value);
  }
  let prev = start;
  for (const [at, offset, mean] of periods) {
    uint(at - prev);
    uint((offset < 0 ? -offset * 2 - 1 : offset * 2) * 2 + mean);
    prev = at;
  }
  return Buffer.from(bytes).toString('base64');
}

if (!process.argv[2] || !fs.statSync(SOURCE).isFile()) throw new Error('Pass the tzdata' + VERSION + '.tar.gz archive.');
if (crypto.createHash('sha256').update(fs.readFileSync(SOURCE)).digest('hex') !== SHA256) throw new Error('IANA archive SHA-256 mismatch.');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'astrosky-tz-'));
try {
  const input = path.join(temp, 'src'), zoneDir = path.join(temp, 'zoneinfo');
  fs.mkdirSync(input); fs.mkdirSync(zoneDir);
  run('tar', ['xzf', SOURCE, '-C', input]);
  if (fs.readFileSync(path.join(input, 'version'), 'utf8').trim() !== VERSION) throw new Error('tzdata release mismatch.');
  // Use all IANA backzone definitions, not the Intl/ICU post-1970 merges.
  run('make', ['main.zi', 'PACKRATDATA=backzone', 'PACKRATLIST='], input);
  run('zic', ['-b', 'fat', '-d', zoneDir, 'main.zi'], input);
  const ids = listDir(zoneDir).filter((id) => id !== 'Factory').sort();
  const zones = Object.create(null), segments = [], index = new Map();
  function intern(value) {
    if (!index.has(value)) { index.set(value, segments.length); segments.push(value); }
    return index.get(value);
  }
  for (const zone of ids) {
    const periods = readZone(zoneDir, zone);
    const head = periods.filter(([at]) => at < SPLIT);
    const tail = periods.filter(([at]) => at >= SPLIT);
    if (!tail.length || tail[0][0] !== SPLIT) tail.unshift([SPLIT, ...head[head.length - 1].slice(1)]);
    zones[zone] = [intern(encode(head, START)), intern(encode(tail, SPLIT))];
  }
  const header = '/* IANA tzdata ' + VERSION + ' (public domain, with backzone); generated by tools/build_tz_history.js. Do not edit. */\n';
  const out = header + '(typeof window !== "undefined" ? window : globalThis).TZ_HISTORY = ' +
    JSON.stringify({ v: VERSION, from: START, until: END, split: SPLIT, zones, segments }) + ';\n';
  const output = path.join(ROOT, 'js', 'tz-history.js');
  if (process.argv.includes('--check')) {
    if (fs.readFileSync(output, 'utf8') !== out) throw new Error('Generated data differs: ' + output);
  } else fs.writeFileSync(output, out);
  console.log(`tzdata ${VERSION}: ${ids.length} identifiers, ${segments.length} unique transition sequences, ${Buffer.byteLength(out)} bytes`);
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
