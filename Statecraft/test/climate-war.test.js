// Winter and heat on the battlefield: an army abroad unready for the weather freezes or wilts, fights worse and
// marches slower; its own soldiers at home are used to it; gear bought for it takes the edge off.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../public/js/engine/game.js';
import { climateExposure, climateCombat, kitCost, marchSpeed } from '../public/js/engine/military.js';
import { weatherAt } from '../public/js/engine/climate.js';

function setup() {
  const g = Game.create({ seed: 3 });
  g.setLeader('deu', 'Tester');
  const s = g.s;
  s.week = 0; // early January
  const de = s.countries.deu;
  de.treasury += 100;
  assert.equal(g.command('deu', { type: 'armyCreate', region: 'deu-be', troops: 100, tanks: 0 }), null);
  assert.equal(g.command('deu', { type: 'armyCreate', region: 'deu-be', troops: 100, tanks: 0 }), null);
  const [a, b] = Object.values(s.armies).filter((x) => x.owner === 'deu');
  // Both marched deep into Russia
  for (const x of [a, b]) x.region = 'rus-mo';
  return { g, s, de, a, b };
}

test('the Russian winter hurts an unready foreign army, not the Russians at home', () => {
  const { s, a } = setup();
  const w = weatherAt(s, 'rus-mo');
  assert.equal(w.kind, 'winter');
  assert.ok(w.sev > 0.6, 'a Moscow January is severe');
  const de = climateExposure(s, a);
  assert.ok(de.prep > 0 && de.prep < 1, 'Germans know some winter, not a Russian one');
  assert.ok(de.exposure > 0.2);
  assert.ok(climateCombat(s, a, 'rus-mo') < 0.92, 'it fights worse');
  const ru = { owner: 'rus', troops: 100, region: 'rus-mo' };
  assert.equal(climateExposure(s, ru).exposure, 0, 'Russians at home are ready');
  // Summer: no winter to speak of
  assert.equal(weatherAt(s, 'rus-mo', 28).kind, null);
});

test('buying winter gear costs money, readies the army, and spares it the weekly losses', () => {
  const { g, s, de, a, b } = setup();
  const slowBefore = marchSpeed(s, a);
  const cost = kitCost(s, a, 'winter');
  assert.ok(cost > 0);
  const funds = de.milFunds + de.treasury;
  assert.equal(g.command('deu', { type: 'armyEquip', id: a.id, kind: 'winter' }), null);
  assert.ok(Math.abs(de.milFunds + de.treasury - (funds - cost)) < 1e-9, 'paid for');
  assert.equal(climateExposure(s, a).exposure, 0);
  assert.equal(climateCombat(s, a, 'rus-mo'), 1);
  assert.ok(marchSpeed(s, a) > slowBefore, 'it marches faster once ready');
  assert.match(g.command('deu', { type: 'armyEquip', id: a.id, kind: 'winter' }), /already/);
  assert.match(g.command('deu', { type: 'armyEquip', id: a.id, kind: 'snow' }), /winter or desert/);

  // A week in the cold: the unready army loses men to it, the equipped one doesn't
  const before = { a: a.troops, b: b.troops };
  g.tick();
  assert.ok((b.climateLost ?? 0) > 0, 'the unready army loses men to frostbite');
  assert.ok(!(a.climateLost > 0), 'the equipped army does not');
  assert.ok(s.countries.deu.inbox.some((m) => /freezing/.test(m.text)), 'the leader is warned');
  assert.ok(before.b - b.troops > 0);

  // The view shows the leader what they need
  const view = g.view('deu').armies.find((x) => x.id === b.id);
  assert.equal(view.weather.kind, 'winter');
  assert.ok(view.weather.exposure > 0);
  assert.ok(view.weather.kit.winter.cost > 0);
  assert.equal(g.view('deu').armies.find((x) => x.id === a.id).weather.kit.winter.share, 1);
});

test('new men arrive without the gear, and merged armies keep what they had', () => {
  const { g, s, a, b } = setup();
  assert.equal(g.command('deu', { type: 'armyEquip', id: a.id, kind: 'winter' }), null);
  a.troops += 100; // reinforced with men who have no winter clothing
  assert.ok(climateExposure(s, a).exposure > 0);
  assert.ok(kitCost(s, a, 'winter') > 0);
  a.troops -= 100;
  for (const x of [a, b]) x.region = 'deu-be';
  assert.equal(g.command('deu', { type: 'armyMerge', ids: [a.id, b.id] }), null);
  assert.ok(Math.abs(a.kit.winter - 100) < 1e-9, 'half the merged army is equipped');
});

test('computer-run countries equip armies caught in the cold', () => {
  const g2 = Game.create({ seed: 3 });
  g2.setLeader('usa', 'Tester');
  const s2 = g2.s;
  s2.week = 0;
  s2.countries.deu.treasury += 100;
  assert.equal(g2.command('deu', { type: 'armyCreate', region: 'deu-be', troops: 100, tanks: 0 }), null);
  const x = Object.values(s2.armies).find((y) => y.owner === 'deu');
  x.region = 'rus-mo';
  g2.tick();
  assert.ok(s2.armies[x.id], 'still there');
  assert.ok((x.kit?.winter ?? 0) > 0, 'Germany bought winter gear');
});
