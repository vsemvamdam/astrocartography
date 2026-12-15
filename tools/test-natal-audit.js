'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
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
