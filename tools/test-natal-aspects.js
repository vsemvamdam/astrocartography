// node tools/test-natal-aspects.js
'use strict';
const assert = require('node:assert/strict');
globalThis.Astronomy = require('../js/vendor/astronomy.browser.min.js');
require('../js/acg-core.js');
require('../js/natal.js');
require('../js/interpret.js');

// Suwon, 11:54 local time. In whole-sign houses the horizon need not be a cusp.
const chart = ACG.computeChart(Date.UTC(1996, 0, 3, 2, 54));
const calculate = (options) => NATAL.computeNatal(chart, 37 + 16 / 60, 127 + 1 / 60, options);
for (const house of ['P', 'W']) {
  const nat = calculate({ house, descendant: true });
  const asc = nat.angles.find(p => p.id === 'ASC');
  const dsc = nat.angles.find(p => p.id === 'DSC');
  assert(Math.abs((dsc.lon - asc.lon + 360) % 360 - 180) < 1e-9);
  assert(!nat.aspects.some(x => x.A.angle && x.B.angle));
  const pluto = nat.aspects.filter(x => x.A.id === 'Pluto');
  assert(pluto.some(x => x.B === asc && x.asp.id === 'trine'));
  assert(pluto.some(x => x.B === dsc && x.asp.id === 'sext'));
  const reading = INTERP.natal(nat).find(section => section.key === 'aspects');
  assert(reading.items.some(item => item.head.includes(dsc.ru) && item.text.includes('партнёрстве')));

  for (const axis of [asc, dsc]) {
    const exact = NATAL.computeAspects([{ id: 'Sun', lon: axis.lon }, axis], false);
    assert.equal(exact.length, 1);
    assert.equal(exact[0].asp.id, 'conj');
    assert.equal(exact[0].orb, 0);
  }
}
assert(!calculate({ descendant: true, anglesAspects: false }).aspects.some(x => x.A.angle || x.B.angle));
assert(!calculate({}).angles.some(p => p.id === 'DSC'));
console.log('Natal horizon aspects, conjunctions, reading and angle settings passed.');
