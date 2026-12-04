// Destroyers: a warship built to sink other warships, three times as strong in a fight between fleets. And the
// market: a country that thinks badly of a buyer still sells through middlemen; only one that hates it refuses.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../public/js/engine/game.js';
import { navyStep, inPort, NODES, fleetStrength, DESTROYER_WEIGHT } from '../public/js/engine/navy.js';
import { marketView, sellerTerms, SHUN_BELOW_REFUSE } from '../public/js/engine/trade.js';
import { setRel } from '../public/js/engine/core.js';

function game(seed = 1, leader = 'usa') {
  const g = Game.create({ seed });
  g.setLeader(leader, 'Tester');
  return g;
}

test('navies start with their real destroyers, at sea in their fleets', () => {
  const g = game();
  const s = g.s;
  g.tick();
  const usa = s.countries.usa;
  assert.equal(usa.destroyers, 75);
  assert.equal(usa.ships, 290 - 75, 'destroyers come out of the warship count');
  assert.equal(s.countries.deu.destroyers, 0);
  const atSea = Object.values(s.fleets).filter((f) => f.owner === 'usa').reduce((t, f) => t + f.destroyers, 0);
  assert.equal(atSea + inPort(s, usa).destroyers, 75);
  assert.ok(atSea > 0, 'some are at sea');
  assert.ok(g.view('usa').fleets.some((f) => f.owner === 'usa' && f.destroyers > 0), 'the leader sees them');
});

test('destroyers are built after naval research level 4, and go to sea in a fleet', () => {
  const g = game(2, 'usa');
  const s = g.s;
  g.tick();
  const usa = s.countries.usa;
  usa.milFunds = 500;
  assert.equal(g.command('usa', { type: 'build', kind: 'destroyers', batches: 2 }), null);
  assert.equal(usa.queue.filter((o) => o.kind === 'destroyers').length, 2);
  const egy = s.countries.egy;
  egy.tech.naval = 3;
  egy.milFunds = 500;
  assert.match(g.command('egy', { type: 'build', kind: 'destroyers', batches: 1 }), /Destroyers need/);
  // Ships in port put to sea as a fleet with destroyers in it
  for (const f of Object.values(s.fleets)) if (f.owner === 'usa') delete s.fleets[f.id];
  assert.equal(g.command('usa', { type: 'fleetForm', ships: 10, destroyers: 6, carriers: 0 }), null);
  const f = Object.values(s.fleets).find((x) => x.owner === 'usa');
  assert.equal(f.destroyers, 6);
  assert.equal(f.ships, 10);
  assert.equal(inPort(s, usa).destroyers, 69);
  assert.match(g.command('usa', { type: 'fleetForm', ships: 0, destroyers: 500 }), /In port/);
});

test('in a fight between fleets, destroyers beat the same number of warships', () => {
  const g = game(3, 'gbr');
  const s = g.s;
  g.tick();
  const [x, y] = [NODES.atl.x, NODES.atl.y];
  for (const f of Object.values(s.fleets)) if (['gbr', 'fra'].includes(f.owner)) delete s.fleets[f.id];
  for (const id of ['gbr', 'fra']) { s.countries[id].tech.naval = 8; s.countries[id].edge = {}; }
  s.countries.gbr.destroyers = 20;
  s.countries.fra.ships = 20;
  assert.equal(g.command('gbr', { type: 'fleetForm', ships: 0, destroyers: 20 }), null);
  assert.equal(g.command('fra', { type: 'fleetForm', ships: 20, destroyers: 0 }), null);
  const dd = Object.values(s.fleets).find((f) => f.owner === 'gbr');
  const ww = Object.values(s.fleets).find((f) => f.owner === 'fra');
  for (const f of [dd, ww]) Object.assign(f, { x, y, route: [], org: 90, mission: 'hold' });
  assert.ok(Math.abs(fleetStrength(s, dd) / fleetStrength(s, ww) - DESTROYER_WEIGHT) < 0.01, 'three times as strong');
  s.wars.push({ id: 'wsea', a: 'gbr', b: 'fra', since: s.week, goal: 'conquest', lossA: 0, lossB: 0 });
  for (let i = 0; i < 32 && s.fleets[ww.id] && !s.fleets[ww.id].retreating; i++) navyStep(s, 0.125);
  const ddLost = 20 - (s.fleets[dd.id]?.destroyers ?? 0);
  const wwLost = 20 - (s.fleets[ww.id]?.ships ?? 0);
  assert.ok(wwLost > ddLost * 2, `the warships lose far more (${wwLost.toFixed(1)} against ${ddLost.toFixed(1)} destroyers)`);
  assert.ok(s.countries.gbr.destroyers < 20, 'destroyers can be sunk too');
  assert.ok(!s.fleets[ww.id] || s.fleets[ww.id].retreating, 'the warships break off');
  assert.ok(s.fleets[dd.id] && !s.fleets[dd.id].retreating, 'the destroyers hold the sea');
});

test('countries that dislike a buyer still sell through middlemen; only those that hate it refuse', () => {
  const g = game(1, 'deu');
  const s = g.s;
  g.tick();
  const others = Object.keys(s.countries).filter((id) => id !== 'deu');
  for (const id of others) setRel(s, id, 'deu', -50);
  const view = marketView(s, 'deu');
  assert.ok(view.oil.length >= 3, 'someone sells oil');
  const seller = view.oil.find((x) => s.countries[x.id] && x.shunned);
  assert.ok(seller, 'through middlemen');
  const open = sellerTerms(s, 'fra', seller.id, 'oil');
  assert.ok(seller.price > open.price * 1.15, 'dearer than to a friend');
  // A purchase through middlemen is off the books
  const before = s.shipments.length;
  assert.equal(g.command('deu', { type: 'marketBuy', res: 'oil', qty: Math.min(seller.qty, 0.5), from: seller.id }), null);
  const sh = s.shipments[before];
  assert.ok(sh.secret && !sh.covert, 'private, not sanctions-busting');
  // Hatred: no deal at all
  setRel(s, seller.id, 'deu', SHUN_BELOW_REFUSE - 5);
  assert.equal(sellerTerms(s, 'deu', seller.id, 'oil').qty, 0);
});
