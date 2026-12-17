// "Attack with everything": one click forms an army from every free soldier and tank and sends it at a province.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../public/js/engine/game.js';
import { freeForces, attackBase } from '../public/js/engine/military.js';
import { atWar } from '../public/js/engine/core.js';
import { GEO } from '../public/js/engine/data/geo.js';

function setup(seed = 7) {
  const g = Game.create({ seed });
  g.setLeader('deu', 'Tester');
  const s = g.s;
  const c = s.countries.deu;
  const justify = () => { c.warCases = { ...(c.warCases ?? {}), pol: { ready: 0, until: 99999, since: 0 } }; };
  const mine = () => Object.values(s.armies).filter((a) => a.owner === 'deu');
  return { g, s, c, justify, mine };
}

test('attack with everything forms one army of all free troops and tanks near the target and sends it in', () => {
  const { g, s, c, justify, mine } = setup();
  justify();
  const free = freeForces(s, c);
  const before = new Set(mine().map((a) => a.id));
  assert.equal(g.command('deu', { type: 'armyAttackAll', target: 'pol-wp', declare: true }), null);
  const made = mine().filter((a) => !before.has(a.id));
  assert.equal(made.length, 1, 'exactly one new army');
  const a = made[0];
  assert.equal(a.troops, Math.floor(free.troops), 'every free soldier');
  assert.equal(a.tanks, Math.floor(free.tanks), 'every free tank');
  assert.ok(freeForces(s, c).troops < 1, 'nobody left free at home');
  assert.ok(GEO[a.region].adj.some((n) => s.regions[n]?.ctrl === 'pol'), `it forms up on the Polish border (${a.region})`);
  assert.ok(atWar(s, 'deu', 'pol'), 'war is declared');
  assert.equal(a.op.target, 'pol-wp', 'it is sent at the province');
  assert.equal(a.op.kind, 'advance', 'on the attack');
  assert.ok(a.path.length, 'over land');
});

test('the army forms in the province nearest the target over land', () => {
  const { s } = setup();
  const base = attackBase(s, 'deu', 'pol-wp');
  assert.equal(s.regions[base].ctrl, 'deu');
  // Nothing of ours on the Polish border is much closer to Western Poland than the chosen province
  const km = (id) => Math.hypot(GEO[id].x - GEO['pol-wp'].x, GEO[id].y - GEO['pol-wp'].y);
  const front = Object.values(s.regions).filter((r) => r.ctrl === 'deu' && GEO[r.id].adj.some((n) => s.regions[n]?.ctrl === 'pol'));
  assert.ok(front.length);
  assert.ok(front.every((r) => km(base) <= km(r.id) * 1.6), `${base} is among the nearest`);
});

test('without a case for war it fails cleanly: no army, no war', () => {
  const { g, s, mine } = setup();
  const count = mine().length;
  const ids = s.nextId;
  const generals = s.countries.deu.generalsUsed;
  assert.match(g.command('deu', { type: 'armyAttackAll', target: 'pol-wp', declare: true }), /justify a war on Poland/);
  assert.equal(mine().length, count, 'no army left behind');
  assert.equal(s.nextId, ids);
  assert.equal(s.countries.deu.generalsUsed, generals);
  assert.ok(!atWar(s, 'deu', 'pol'));
  // Not declaring: no war, no army either
  const { g: g2, s: s2, justify, mine: mine2 } = setup();
  justify();
  const n2 = mine2().length;
  assert.match(g2.command('deu', { type: 'armyAttackAll', target: 'pol-wp' }), /not at war with Poland/);
  assert.equal(mine2().length, n2);
  assert.ok(!atWar(s2, 'deu', 'pol'));
});

test('with too few free troops it fails cleanly and says how many are free', () => {
  const { g, s, c, justify, mine } = setup();
  justify();
  const count = mine().length;
  c.troops = mine().reduce((t, a) => t + a.troops, 0) + 3;
  assert.match(g.command('deu', { type: 'armyAttackAll', target: 'pol-wp', declare: true }), /Only 3K troops are free, and an army needs at least 5,000\. Draft reservists in Military → Troops\./);
  assert.equal(mine().length, count, 'no army left behind');
  assert.ok(!atWar(s, 'deu', 'pol'), 'no war declared');
});

test('our own ground and allies\' ground are not attacked', () => {
  const { g, mine } = setup();
  const count = mine().length;
  assert.match(g.command('deu', { type: 'armyAttackAll', target: 'deu-be', declare: true }) ?? '', /on our side/);
  assert.equal(mine().length, count);
});

test('a failed order undoes the army it formed', () => {
  const { g, s, c, justify, mine } = setup();
  justify();
  const count = mine().length;
  const snap = { seed: s.seed, ids: s.nextId, generals: c.generalsUsed, troops: freeForces(s, c).troops };
  // An army at sea can't take orders: make every new army be at sea, so the order after forming it fails
  const real = s.armies;
  s.armies = new Proxy(real, { set(t, k, v) { t[k] = v; if (v && typeof v === 'object' && v.owner === 'deu') v.sea = { at: 'test' }; return true; } });
  const err = g.command('deu', { type: 'armyAttackAll', target: 'pol-wp', declare: true });
  s.armies = real;
  assert.match(err ?? '', /at sea/);
  assert.equal(mine().length, count, 'no army left behind');
  assert.equal(s.nextId, snap.ids);
  assert.equal(s.seed, snap.seed);
  assert.equal(c.generalsUsed, snap.generals);
  assert.equal(freeForces(s, c).troops, snap.troops, 'the troops are back home');
  assert.ok(!atWar(s, 'deu', 'pol'), 'no war declared for an attack that never went');
});
