// The arms trade: tanks, aircraft, missiles and warships bought and sold like any resource, on the exchange and
// under agreements.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../public/js/engine/game.js';
import { ARMS, RESOURCE_INFO } from '../public/js/engine/data/regions.js';
import { held } from '../public/js/engine/arms.js';
import { hasLine } from '../public/js/engine/economy.js';
import { cargoRoute, stopShipment } from '../public/js/engine/trade.js';
import { startWar } from '../public/js/engine/diplomacy.js';

function game(seed, ...leaders) {
  const g = Game.create({ seed });
  for (const id of leaders) g.setLeader(id, id.toUpperCase());
  g.tick();
  for (const id of leaders) g.s.countries[id].treasury = 500;
  return g;
}
const each = (r) => RESOURCE_INFO[r].each;
const cargo = (s, from, to, r) => s.shipments.find((x) => x.seller === from && x.buyer === to && x.res === r);
// Lands a cargo next week
function land(g, sh) { sh.left = 1; sh.total = 1; g.tick(); }

test('every kind of weapon has sellers, and a leader can buy it; it joins the forces on arrival', () => {
  const g = game(71, 'aus');
  const s = g.s;
  const books = g.view('aus').market.exchange.books;
  for (const r of ARMS.filter((x) => x !== 'carriers')) {
    const row = books[r].asks.find((x) => !x.why && x.by);
    assert.ok(row, `someone sells ${r}`);
    assert.equal(row.qty, Math.floor(row.qty), 'whole units');
    const before = s.countries.aus[r];
    const theirs = s.countries[row.by][r];
    const cash = s.countries.aus.treasury;
    assert.equal(g.command('aus', { type: 'marketBuy', res: r, qty: 1, order: row.id }), null, r);
    assert.equal(s.countries[row.by][r], theirs - 1, 'out of the seller\'s forces');
    assert.ok(cash - s.countries.aus.treasury >= each(r) * 0.99, 'paid for');
    const sh = cargo(s, row.by, 'aus', r);
    assert.ok(sh && sh.qty === 1, 'on its way');
    assert.equal(s.countries.aus[r], before, 'not here yet');
  }
  const tanks = s.shipments.find((x) => x.buyer === 'aus' && x.res === 'missiles');
  const before = s.countries.aus.missiles;
  land(g, tanks);
  assert.ok(s.countries.aus.missiles >= before + 1, 'joined our forces');
});

test('a leader sells only weapons not in use, and never to the world market', () => {
  const g = game(72, 'usa', 'jpn');
  const s = g.s;
  const usa = s.countries.usa;
  assert.equal(held(s, 'usa', 'ships'), 0, 'every ship is with a fleet');
  assert.match(g.command('usa', { type: 'marketOrder', side: 'ask', res: 'ships', qty: 1, price: each('ships') }), /in a fleet/);
  assert.match(g.command('usa', { type: 'marketSell', res: 'tanks', qty: 5 }), /doesn't buy weapons/);
  usa.ships += 3; // three new ones in port
  assert.equal(g.command('usa', { type: 'marketOrder', side: 'ask', res: 'ships', qty: 2.7, price: each('ships') }), null);
  assert.equal(s.exchange.orders.find((o) => o.by === 'usa').qty, 2, 'whole ships');
  assert.match(g.command('usa', { type: 'marketOrder', side: 'ask', res: 'ships', qty: 2, price: each('ships') }), /only 1 warship/);
  const had = s.countries.jpn.ships;
  assert.equal(g.command('jpn', { type: 'marketNow', side: 'buy', res: 'ships', qty: 2, order: s.exchange.orders.find((o) => o.by === 'usa').id }), null);
  const sh = cargo(s, 'usa', 'jpn', 'ships');
  assert.equal(sh.mode, 'sea');
  land(g, sh);
  assert.equal(s.countries.jpn.ships, had + 2);
  assert.ok(held(s, 'jpn', 'ships') >= 2, 'in port, ready for a fleet');
});

test('enemies and distrusted buyers get no weapons; warships need a sea lane; a seized cargo arms its captor', () => {
  const g = game(73, 'usa', 'che');
  const s = g.s;
  const row = g.view('usa').market.exchange.books.tanks.asks.find((x) => !x.why && x.by);
  s.rel[row.by < 'usa' ? `${row.by}|usa` : `usa|${row.by}`] = -20;
  assert.match(g.command('usa', { type: 'marketBuy', res: 'tanks', qty: 1, from: row.by }), /distrusts/);
  assert.equal(cargoRoute(s, 'fra', 'che', 'ships'), null, 'landlocked');
  assert.ok(cargoRoute(s, 'fra', 'che', 'tanks'), 'tanks go by road');
  const other = g.view('usa').market.exchange.books.tanks.asks.find((x) => !x.why && x.by);
  assert.equal(g.command('usa', { type: 'marketBuy', res: 'tanks', qty: 2, order: other.id }), null);
  const sh = cargo(s, other.by, 'usa', 'tanks');
  const thief = ['bra', 'ind'].find((x) => x !== other.by);
  const had = s.countries[thief].tanks;
  stopShipment(s, sh, thief, 'seize', 'at sea', null);
  assert.equal(s.countries[thief].tanks, had + 2);
  startWar(s, 'usa', 'mex');
  assert.ok(!g.view('usa').market.exchange.books.tanks.asks.some((x) => x.by === 'mex' && !x.why));
});

test('buying weapons does not bring the factories to build them', () => {
  const g = game(74, 'usa', 'irl');
  const s = g.s;
  const irl = s.countries.irl;
  irl.tanks = 0;
  delete irl.lines;
  s.countries.usa.edge = { tanks: 1.3 };
  assert.equal(g.command('usa', { type: 'marketOrder', side: 'ask', res: 'tanks', qty: 10, price: each('tanks') * 1.01 }), null);
  assert.equal(g.command('irl', { type: 'marketBuy', res: 'tanks', qty: 10, from: 'usa' }), null);
  land(g, cargo(s, 'usa', 'irl', 'tanks'));
  assert.ok(irl.tanks >= 10);
  assert.equal(irl.edge.tanks, 1.3, 'as good as their maker\'s');
  assert.equal(hasLine(irl, 'tanks'), false);
});

test('weapons can be ordered under an agreement, from a leader or a computer-run country', () => {
  const g = game(75, 'usa', 'jpn');
  const s = g.s;
  const offer = (to, terms) => g.command('jpn', { type: 'propose', to, kind: 'deal', terms: { seller: to, every: 'month', times: 2, pay: 'money', secret: false, exclusive: false, ...terms } });
  assert.equal(offer('usa', { res: 'tanks', qty: 9.6, price: 0.1 }), null);
  const p = Object.values(s.proposals).find((x) => x.from === 'jpn' && x.to === 'usa');
  assert.equal(g.command('usa', { type: 'respond', id: p.id, accept: true }), null);
  const us = s.countries.usa.tanks;
  g.tick();
  const sh = cargo(s, 'usa', 'jpn', 'tanks');
  assert.equal(sh.qty, 10, 'whole tanks');
  assert.ok(s.countries.usa.tanks <= us - 10 + 60);
  const had = s.countries.jpn.tanks;
  land(g, sh);
  assert.equal(s.countries.jpn.tanks, had + 10);
  // A computer-run seller takes a fair price for a few, and refuses to part with half its army
  const seller = g.view('jpn').market.exchange.books.tanks.asks.find((x) => !x.why && x.by && x.by !== 'usa' && x.qty >= 4);
  assert.equal(offer(seller.by, { res: 'tanks', qty: 4, every: 'once', price: each('tanks') * 4 * 1.2 }), null);
  for (let i = 0; i < 4; i++) g.tick();
  assert.ok(s.treaties.some((t) => t.kind === 'deal' && t.a === seller.by && t.b === 'jpn' && t.res === 'tanks') || cargo(s, seller.by, 'jpn', 'tanks'), 'agreed');
});

test('a year of arms trading leaves every force a sane whole, and no one sells itself bare', () => {
  const g = game(76, 'usa');
  const s = g.s;
  const start = Object.fromEntries(Object.values(s.countries).map((c) => [c.id, c.tanks]));
  let traded = 0;
  for (let i = 0; i < 52; i++) { g.tick(); traded += s.shipments.filter((x) => ARMS.includes(x.res) && x.since === s.week).length; }
  for (const c of Object.values(s.countries)) {
    for (const r of ARMS) assert.ok(Number.isFinite(c[r] ?? 0) && (c[r] ?? 0) >= 0, `${c.id} ${r}`);
    if (!s.wars.some((w) => w.a === c.id || w.b === c.id) && start[c.id] >= 100) assert.ok(c.tanks >= start[c.id] * 0.5, `${c.id} still has an army`);
  }
  assert.ok(traded > 0, 'countries trade weapons among themselves');
});
