// Railways: a national programme lays track out from the capital, and armies move much faster over their own side's
// railways, but never over the railways of a country they have invaded.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../public/js/engine/game.js';
import { createArmy } from '../public/js/engine/military.js';
import { startWar } from '../public/js/engine/diplomacy.js';
import { railBoost, provinceCell, capitalOf } from '../public/js/engine/land.js';
import { railPlan, railTick, startRail } from '../public/js/engine/rail.js';
import { GEO } from '../public/js/engine/data/geo.js';

function game(seed = 1, leader = 'deu') {
  const g = Game.create({ seed });
  g.setLeader(leader, 'Tester');
  return g;
}
const own = (s, cid) => Object.values(s.regions).filter((r) => r.owner === cid);

test('a railway programme lays track out from the capital, week by week, and is paid for as it goes', () => {
  const g = game(1, 'bra');
  const s = g.s;
  const c = s.countries.bra;
  const plan = railPlan(s, c, 1);
  assert.equal(plan.provinces, own(s, 'bra').length, 'every Brazilian province (Brazil starts with no railways) is waiting for track');
  assert.equal(g.command('bra', { type: 'railway', level: 1 }), null);
  assert.ok(c.railway, 'the programme is under way');
  const before = c.treasury;
  railTick(s, c);
  const laid = own(s, 'bra').filter((r) => r.rail === 1);
  assert.ok(laid.length >= 1 && laid.length < plan.provinces, `a few provinces a week (${laid.length})`);
  // The first laid are the ones nearest the capital
  const cap = GEO[capitalOf('bra')];
  const far = (r) => Math.hypot(GEO[r.id].x - cap.x, GEO[r.id].y - cap.y);
  const rest = own(s, 'bra').filter((r) => !r.rail);
  assert.ok(Math.max(...laid.map(far)) <= Math.min(...rest.map(far)) + 1e-9, 'nearest the capital first');
  assert.ok(c.treasury < before, 'it is paid for as it is laid');
  let weeks = 1;
  for (; weeks < 60 && c.railway; weeks++) railTick(s, c);
  assert.equal(c.railway, null, 'it finishes');
  assert.ok(weeks >= 20 && weeks <= 27, `about half a year, at an even pace (${weeks} weeks)`);
  assert.ok(own(s, 'bra').every((r) => r.rail === 1), 'every province has a railway');
  assert.ok(Math.abs(before - c.treasury - plan.cost) < 1e-6, `the whole network cost what was quoted (${plan.cost.toFixed(2)})`);
  assert.ok(c.inbox.some((m) => /Railway network complete/.test(m.text)), 'the leader is told');
  // High-speed rail next; stopping keeps what was laid
  assert.equal(startRail(s, c, 2), null);
  railTick(s, c);
  assert.equal(startRail(s, c, 0), null);
  assert.equal(c.railway, null);
  assert.ok(own(s, 'bra').some((r) => r.rail === 2), 'the high-speed track already laid stays');
});

test('an army marching over its own railways goes 2.5 times as fast, 4 times on high-speed rail', () => {
  const run = (level) => {
    const g = game(2);
    const s = g.s;
    for (const r of own(s, 'deu')) r.rail = level;
    assert.equal(createArmy(s, s.countries.deu, { region: 'deu-by', troops: 40 }), null);
    const a = Object.values(s.armies).filter((x) => x.owner === 'deu').at(-1);
    assert.equal(g.command('deu', { type: 'armyOrder', id: a.id, kind: 'go', target: 'deu-no' }), null);
    const [x0, y0] = [a.x, a.y];
    g.step(0.05);
    return Math.hypot(a.x - x0, a.y - y0);
  };
  const none = run(0);
  const rail = run(1);
  const fast = run(2);
  assert.ok(none > 0, 'it marches');
  assert.ok(rail / none > 2.2, `rail: ${(rail / none).toFixed(2)}× as far`);
  assert.ok(fast / none > 3.5, `high-speed rail: ${(fast / none).toFixed(2)}× as far`);
});

test('an invader cannot ride the railways of the country it invaded, and bombing the lines stops the trains', () => {
  const g = game(3);
  const s = g.s;
  startWar(s, 'deu', 'pol');
  const reg = s.regions['pol-wp'];
  reg.rail = 2;
  const cell = provinceCell('pol-wp');
  assert.equal(railBoost(s, 'pol', cell), 4, 'Poland rides its own high-speed rail');
  reg.ctrl = 'deu';
  assert.equal(railBoost(s, 'deu', cell), 1, 'Germany, holding the province, does not');
  reg.ctrl = 'pol';
  reg.interdict = { by: 'deu', power: 1, until: s.week + 2 };
  assert.equal(railBoost(s, 'pol', cell), 1, 'German bombers on the lines stop the trains');
});

test('countries with real railways start with them: high-speed in China, a network in America, none in Brazil', () => {
  const s = game(4).s;
  assert.ok(own(s, 'chn').every((r) => r.rail === 2), 'China: high-speed rail everywhere');
  assert.ok(own(s, 'usa').every((r) => r.rail === 1), 'the United States: a railway network');
  assert.ok(own(s, 'm-ukraine').every((r) => r.rail === 1), 'Ukraine too');
  assert.ok(own(s, 'bra').every((r) => !r.rail), 'Brazil: none to speak of');
  assert.equal(railPlan(s, s.countries.chn, 2).provinces, 0, 'China has nothing left to build');
});
