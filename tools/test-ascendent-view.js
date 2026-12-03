/* DOM-facing calculator state-machine tests. No browser, network or third-party dependency. */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../js/ascendent-view.js'), 'utf8');

class Element {
  constructor() {
    this.value = ''; this.textContent = ''; this.hidden = false; this.children = [];
    this.handlers = {}; this.attributes = new Map();
  }
  addEventListener(type, cb) { (this.handlers[type] ||= []).push(cb); }
  emit(type, e = {}) { for (const fn of this.handlers[type] || []) fn({ preventDefault() {}, ...e }); }
  focus() { this.focused = true; }
  setCustomValidity(s) { this.validationMessage = s; }
  reportValidity() { this.reported = true; }
  setAttribute(n, v) { this.attributes.set(n, v); }
  removeAttribute(n) { this.attributes.delete(n); }
  replaceChildren() { this.children = []; }
  appendChild(el) { this.children.push(el); }
  get firstChild() { return this.children[0]; }
}
const point = { lat: 55.75, lon: 37.61, tz: 'Europe/Moscow', name: 'Москва' };
const utc = Date.UTC(2014, 9, 25, 21, 30);
const first = { utc, offsetSeconds: 14_400, source: 'tz' };
const second = { utc: utc + 3_600_000, offsetSeconds: 10_800, source: 'tz' };
function setup(resolver, opts = {}) {
  const elements = new Map();
  const doc = { createElement: () => new Element(), getElementById: (id) => {
    if (!elements.has(id)) elements.set(id, new Element()); return elements.get(id);
  } };
  const ctx = vm.createContext({ document: doc, console: { error() {} },
    ACG: { norm360: (x) => ((x % 360) + 360) % 360, norm180: (x) => x, formatZodiac: (x) => ({
      name: x < 150 ? 'Лев' : 'Дева', deg: Math.floor(x % 30), min: 0,
    }) } });
  ctx.window = ctx;
  const w = new Element();
  ctx.addEventListener = w.addEventListener.bind(w);
  vm.runInContext(source, ctx);
  const el = (id) => doc.getElementById(id);
  const applied = [], requests = [];
  let choose;
  const basis = { place: point, zone: point.tz, version: 'test-tzdata' };
  const app = {
    state: { example: false }, current: () => ({ date: '2014-10-26', time: '01:30:22', place: point, offsetSeconds: null }),
    chart: null, conv: null, placeLabel: (p) => p.name,
    makePlaceSearch(_el, _list, _get, onChoose) { choose = onChoose; },
    resolveBirth(x) { requests.push(x); return resolver(x, basis); },
    previewBirth(_result, candidate) { return { asc: opts.polar ? null : candidate.offsetSeconds === first.offsetSeconds ? 119.99 : 153, moon: 179.99 }; },
    async applyBirth(x) { applied.push(x); return !opts.polar; },
  };
  Object.assign(el('ascPlaceMode'), { value: 'city' });
  Object.assign(el('ascTzMode'), { value: 'auto' });
  for (const id of ['ascResult', 'ascChoice', 'ascError']) el(id).hidden = true;
  ctx.AscendentView.init(app);
  ctx.AscendentView.update();
  return { app, el, requests, applied, choose: (p) => choose(p), update: ctx.AscendentView.update,
    edit: (id, value) => { el(id).value = value; el('ascBirthForm').emit('input'); },
    submit: () => el('ascBirthForm').emit('submit') };
}
const flush = () => new Promise(setImmediate);

(async () => {
  {
    const v = setup(async (x, b) => ({ ...b, status: 'ok', candidates: [{ ...first, offsetSeconds: x.offsetSeconds, source: 'manual' }] }));
    v.edit('ascTzMode', 'manual'); v.edit('ascOffset', '+00:00:00'); v.submit(); await flush();
    assert.equal(v.requests[0].offsetSeconds, 0); assert.equal(v.requests[0].time, '01:30:22');
    assert.equal(v.el('ascResult').hidden, false); assert.match(v.el('ascZone').textContent, /UTC\+00:00 .*вручную/);
    assert.match(v.el('ascUtc').textContent, /21:30:00 UTC/);
    assert.match(v.el('ascBoundary').textContent, /Луна/);
    v.edit('ascOffset', '−07:16:08'); v.submit(); await flush();
    assert.equal(v.requests[1].offsetSeconds, -26168); assert.match(v.el('ascZone').textContent, /UTC−07:16:08/);
    v.edit('ascOffset', '+24:01:00'); v.submit(); await flush();
    assert.equal(v.requests.length, 2); assert.equal(v.el('ascOffset').reported, true);
    assert.equal(v.el('ascResult').hidden, true);
  }
  {
    const v = setup(async (_x, b) => ({ ...b, status: 'ambiguous', candidates: [first, second] }));
    v.submit(); await flush();
    assert.equal(v.applied.length, 0); assert.equal(v.el('ascChoice').focused, true);
    const [a, b] = v.el('ascChoices').children;
    assert.match(a.children[2].textContent, /Лев/); assert.match(b.children[2].textContent, /Дева/);
    b.children.at(-1).emit('click'); await flush();
    assert.equal(v.applied[0].candidate.utc, second.utc);
    assert.equal(v.el('ascChoice').hidden, true); assert.equal(v.el('ascSign').textContent, 'Дева');
  }
  {
    const earlier = { ...first, shiftSeconds: -3600 }, later = { ...second, shiftSeconds: 3600 };
    const v = setup(async (_x, b) => ({ ...b, status: 'gap', candidates: [], gap: { earlier, later } }));
    v.submit(); await flush();
    assert.equal(v.applied.length, 0); assert.equal(v.el('ascResult').hidden, true);
    const choices = v.el('ascChoices').children;
    assert.equal(choices.length, 2);
    assert.doesNotMatch(choices[0].children.map((el) => el.textContent).join(' '), /Асцендент|Луна/);
    choices[1].children.at(-1).emit('click'); await flush();
    assert.equal(v.applied[0].candidate.shiftSeconds, 3600);
    assert.match(v.el('ascZoneNote').textContent, /после подтверждения/);
  }
  {
    const v = setup(async (x, b) => ({ ...b, place: { ...x.place, tz: null }, status: 'unresolved', candidates: [] }));
    v.edit('ascPlaceMode', 'coords'); v.edit('ascLat', '38,881'); v.edit('ascLon', '−7.162'); v.submit(); await flush();
    assert.deepEqual([v.requests[0].place.lat, v.requests[0].place.lon], [38.881, -7.162]);
    assert.match(v.el('ascError').textContent, /Вручную/); assert.equal(v.el('ascResult').hidden, true);
    v.edit('ascLat', '90.1'); v.submit(); await flush();
    assert.equal(v.requests.length, 1); assert.equal(v.el('ascLat').reported, true);
  }
  {
    const v = setup(async (_x, b) => ({ ...b, status: 'ok', candidates: [first] }), { polar: true });
    v.submit(); await flush();
    assert.equal(v.el('ascSign').textContent, 'Не определён');
    assert.equal(v.el('ascResult').hidden, false); assert.equal(v.el('ascNatalLink').hidden, true);
    assert.equal(v.el('ascMoonSign').textContent, 'Дева');
  }
  {
    let finish;
    const v = setup(async (_x, b) => new Promise((resolve) => {
      finish = () => resolve({ ...b, status: 'ok', candidates: [first] });
    }));
    v.submit(); v.edit('ascSecond', '45'); finish(); await flush();
    assert.equal(v.applied.length, 0); assert.equal(v.el('ascResult').hidden, true);
  }
  {
    let finish;
    const v = setup(async (_x, b) => new Promise((resolve) => {
      finish = () => resolve({ ...b, status: 'ambiguous', candidates: [first, second] });
    }));
    v.edit('ascPlaceMode', 'coords'); v.edit('ascLat', '55.75'); v.edit('ascLon', '37.61');
    v.submit();
    // WebKit can deliver the final input's blur/change after submit has already read its value.
    v.el('ascBirthForm').emit('change');
    finish(); await flush();
    assert.equal(v.el('ascChoice').hidden, false);
    assert.equal(v.el('ascChoices').children.length, 2);
    v.el('ascBirthForm').emit('change');
    assert.equal(v.el('ascChoice').hidden, false);
  }
  {
    const v = setup(async (_x, b) => ({ ...b, status: 'ok', candidates: [first] }));
    v.app.current = () => ({ date: '1900-06-01', time: '02:33:08', place: point, offsetSeconds: 0 });
    v.app.chart = {};
    v.app.conv = { ...first, offsetSeconds: 0, zone: point.tz, source: 'manual', version: 'test-tzdata' };
    v.update();
    assert.equal(v.el('ascTzMode').value, 'manual');
    assert.equal(v.el('ascSecond').value, '08');
    assert.equal(v.el('ascOffset').value, '+00:00');
    assert.match(v.el('ascZone').textContent, /Europe\/Moscow/);
    assert.match(v.el('ascZoneNote').textContent, /test-tzdata/);
    v.edit('ascDate', '1900-06-02'); v.update();
    assert.equal(v.el('ascDate').value, '1900-06-02');
    assert.equal(v.el('ascResult').hidden, true);
  }
  {
    const v = setup(async (x, b) => ({ ...b, status: 'ok', candidates: [{ ...first, offsetSeconds: x.offsetSeconds, source: 'manual' }] }));
    v.edit('ascTzMode', 'manual');
    const picker = v.el('ascOffsetPreset'), form = v.el('ascBirthForm');
    assert.equal(picker.value, ''); assert.equal(picker.disabled, false);
    assert.ok(picker.children.some(o => o.value === '20700' && o.textContent === 'UTC+05:45'));
    picker.value = '20700'; form.emit('input', {target: picker, type: 'input'});
    assert.equal(v.el('ascOffset').value, '');
    form.emit('change', {target: picker, type: 'change'});
    assert.equal(v.el('ascOffset').value, '+05:45'); v.submit(); await flush();
    assert.equal(v.requests.at(-1).offsetSeconds, 20700);
    v.edit('ascOffset', '+05:41:16');
    assert.equal(picker.value, '');
    v.submit(); await flush(); assert.equal(v.requests.at(-1).offsetSeconds, 20476);
    picker.value = '0'; form.emit('change', {target: picker, type: 'change'});
    assert.equal(v.el('ascOffset').value, '+00:00'); v.submit(); await flush();
    assert.equal(v.requests.at(-1).offsetSeconds, 0);
    v.edit('ascTzMode', 'auto'); assert.equal(picker.disabled, true);
  }
  {
    const v = setup(async (_x, b) => ({ ...b, status: 'ok', candidates: [first] }));
    v.submit(); await flush();
    assert.equal(v.el('ascSave').hidden, false);
    v.el('ascSave').emit('click');
    assert.match(v.el('ascSaveStatus').textContent, /недоступно/);
  }
  console.log('ascendent view: 10 scenarios passed (manual seconds/zero/range, overlap, gap, unresolved coordinates, undefined ASC, stale async result, delayed unchanged change, saved-state restoration, UTC presets, save button fallback)');
})().catch(err => { console.error(err); process.exitCode = 1; });
