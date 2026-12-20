// Gas crosses the sea only as LNG: the exchange and deal convoys need an export terminal at the seller and an import
// terminal at the buyer for gas by sea (overland and by pipeline it needs neither).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../public/js/engine/game.js';
import { RESOURCE_INFO } from '../public/js/engine/data/regions.js';
import { cargoRoute, routeFor } from '../public/js/engine/trade.js';

function game(seed, ...leaders) {
  const g = Game.create({ seed });
  for (const id of leaders) g.setLeader(id, id.toUpperCase());
  return g;
}
const world = (s, r) => (RESOURCE_INFO[r].value / 52) * s.market.price[r];

test('gas sells across the sea on the exchange only between LNG terminals', () => {
  const g = game(61, 'usa', 'jpn');
  const s = g.s;
  g.tick();
  assert.equal(routeFor(s, 'usa', 'jpn')?.mode, 'sea');
  assert.ok(cargoRoute(s, 'usa', 'jpn', 'gas'), 'American LNG can reach Japan');
  assert.ok(cargoRoute(s, 'usa', 'jpn', 'oil'), 'oil needs no terminal');

  s.countries.usa.stock.gas = 40;
  const price = world(s, 'gas') * 0.5; // under every computer-run seller
  // Japan loses its import terminals: the gas can't be shipped, so nothing matches
  const terminals = s.lng.jpn;
  s.lng.jpn = [];
  assert.equal(cargoRoute(s, 'usa', 'jpn', 'gas'), null, 'no import terminal, no gas by sea');
  assert.ok(cargoRoute(s, 'usa', 'jpn', 'oil'), 'oil still goes');
  assert.equal(g.command('usa', { type: 'marketOrder', side: 'ask', res: 'gas', qty: 2, price }), null);
  assert.equal(g.command('jpn', { type: 'marketOrder', side: 'bid', res: 'gas', qty: 2, price: price * 1.1 }), null);
  assert.ok(!s.shipments.some((x) => x.seller === 'usa' && x.buyer === 'jpn' && x.res === 'gas'), 'no gas cargo sails');
  const row = g.view('jpn').market.exchange.books.gas.asks.find((x) => x.by === 'usa');
  if (row) assert.match(row.why ?? '', /LNG/, 'the book says why');
  assert.match(g.command('jpn', { type: 'marketBuy', res: 'gas', qty: 1, from: 'usa' }) ?? '', /LNG|Nobody/);

  // With its terminals back, the resting orders can trade
  s.lng.jpn = terminals;
  for (const o of s.exchange.orders.filter((x) => x.by === 'jpn')) g.command('jpn', { type: 'marketCancel', id: o.id });
  assert.equal(g.command('jpn', { type: 'marketOrder', side: 'bid', res: 'gas', qty: 2, price: price * 1.1 }), null);
  assert.ok(s.shipments.some((x) => x.seller === 'usa' && x.buyer === 'jpn' && x.res === 'gas'), 'the gas sails as LNG');
});

test('a gas agreement by sea waits for LNG terminals before its convoys sail', () => {
  const g = game(61, 'usa', 'jpn');
  const s = g.s;
  g.tick();
  s.lng.jpn = [];
  assert.equal(cargoRoute(s, 'usa', 'jpn', 'gas'), null);
  s.countries.usa.stock.gas = 40;
  assert.equal(g.command('usa', { type: 'propose', to: 'jpn', kind: 'deal', terms: { seller: 'usa', res: 'gas', qty: 1, every: 'week', price: 0.01, count: 4 } }), null);
  const p = Object.values(s.proposals).find((x) => x.from === 'usa' && x.to === 'jpn');
  assert.ok(p, 'proposed');
  assert.equal(g.command('jpn', { type: 'respond', id: p.id, accept: true }), null);
  const deal = s.treaties.find((t) => t.kind === 'deal' && t.a === 'usa' && t.b === 'jpn' && t.res === 'gas');
  assert.ok(deal, 'signed');
  for (let i = 0; i < 3; i++) g.tick();
  assert.ok(!s.shipments.some((x) => x.deal === deal.id), 'no convoy without an import terminal');
  assert.ok(s.countries.jpn.inbox.some((x) => /LNG/.test(x.text)), 'Japan is told why');
});
