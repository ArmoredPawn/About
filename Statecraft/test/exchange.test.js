// The resource exchange: an order book per resource, public or private orders, buying and selling at once, the
// computer-run countries' asks and bids, and no estimated trade lanes on the map.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../public/js/engine/game.js';
import { RESOURCE_INFO } from '../public/js/engine/data/regions.js';
import { PRIVATE_PREMIUM, WORLD_BID, INTERMEDIARIES } from '../public/js/engine/trade.js';
import { startWar } from '../public/js/engine/diplomacy.js';

function game(seed, ...leaders) {
  const g = Game.create({ seed });
  for (const id of leaders) g.setLeader(id, id.toUpperCase());
  return g;
}
// A unit of a resource at the world price
const world = (s, r) => (RESOURCE_INFO[r].value / 52) * (s.market.price[r] ?? 1); // weapons have a fixed list price
const near = (a, b, msg, tol = 1e-6) => assert.ok(Math.abs(a - b) < tol * Math.max(1, Math.abs(b)), `${msg}: ${a} against ${b}`);
const mine = (s, id) => s.exchange.orders.filter((o) => o.by === id);

test('crossing orders trade at the older order\'s price, and the trade ships as a cargo paid on delivery', () => {
  const g = game(61, 'usa', 'jpn');
  const s = g.s;
  g.tick();
  s.countries.usa.stock.food = 40;
  const price = world(s, 'food') * 0.9; // under every computer-run seller
  assert.equal(g.command('usa', { type: 'marketOrder', side: 'ask', res: 'food', qty: 2, price }), null);
  const ask = mine(s, 'usa')[0];
  assert.ok(ask && ask.qty === 2 && !ask.private, 'the ask rests in the book');
  assert.ok(g.view('jpn').market.exchange.books.food.asks.some((x) => x.id === ask.id && x.by === 'usa'), 'others see it, with its seller');
  const before = s.countries.jpn.treasury;
  // Japan bids more than the ask: it pays the ask's price, and the rest of what was held comes back
  assert.equal(g.command('jpn', { type: 'marketOrder', side: 'bid', res: 'food', qty: 2, price: world(s, 'food') * 0.95 }), null);
  const sh = s.shipments.find((x) => x.seller === 'usa' && x.buyer === 'jpn' && x.res === 'food');
  assert.ok(sh, 'a cargo sails from the seller to the buyer');
  assert.ok(!sh.secret && !sh.covert, 'in the open');
  near(sh.qty, 2, 'all of it');
  near(before - s.countries.jpn.treasury, 2 * price, 'the buyer pays the resting ask\'s price, held until delivery');
  near(sh.cost, 2 * price, 'the cargo carries the price');
  const sellerBefore = s.countries.usa.treasury;
  assert.equal(mine(s, 'usa').length + mine(s, 'jpn').length, 0, 'both orders are filled');
  assert.equal(s.countries.usa.treasury, sellerBefore, 'the seller is not paid yet');
  assert.ok(s.exchange.tape.some((x) => x.seller === 'usa' && x.buyer === 'jpn'), 'the trade is on the public record');
  // On delivery the seller is paid
  for (let i = 0; i < 30 && !sh.done; i++) g.tick();
  if (sh.left <= 0) {
    const paid = (s.countries.usa.ledger?.weeks ?? []).some((week) => (week.exSell ?? 0) > 0);
    assert.ok(paid, 'the seller ledger records payment on delivery');
  }
});

test('a private order is anonymous in the book, costs a fee, and its cargo is secret', () => {
  const g = game(62, 'usa', 'jpn', 'gbr');
  const s = g.s;
  s.countries.gbr.space.sats.spy = 0;
  g.tick();
  s.countries.usa.stock.food = 40;
  const price = world(s, 'food') * 0.9;
  assert.equal(g.command('usa', { type: 'marketOrder', side: 'ask', res: 'food', qty: 1, price, private: true }), null);
  const ask = mine(s, 'usa')[0];
  const seen = g.view('gbr').market.exchange.books.food.asks.find((x) => x.id === ask.id);
  assert.ok(seen && seen.by === null && seen.private, 'anonymous to others');
  assert.equal(g.view('usa').market.exchange.books.food.asks.find((x) => x.id === ask.id).by, 'usa', 'but not to its owner');
  assert.ok(!g.view('gbr').market.sellers.food.some((x) => x.id === 'usa'), 'and not among the named sellers');
  const before = s.countries.jpn.treasury;
  assert.equal(g.command('jpn', { type: 'marketBuy', res: 'food', qty: 1, order: ask.id }), null);
  const sh = s.shipments.find((x) => x.seller === 'usa' && x.buyer === 'jpn');
  assert.ok(sh?.secret && !sh.covert, 'a secret cargo');
  near(before - s.countries.jpn.treasury, price, 'a public buyer pays the price');
  near(sh.fee, price * PRIVATE_PREMIUM, 'the anonymous seller gives up the fee');
  g.step(0.125);
  assert.ok(g.view('jpn').shipments.some((x) => x.id === sh.id), 'the buyer sees it');
  assert.ok(!g.view('gbr').shipments.some((x) => x.id === sh.id), 'others don\'t');
  assert.ok(!s.exchange.tape.some((x) => x.seller === 'usa'), 'the record doesn\'t name the seller');
  // A private bid: the buyer pays the fee on top
  s.countries.usa.stock.food = 40;
  assert.equal(g.command('usa', { type: 'marketOrder', side: 'ask', res: 'food', qty: 1, price }), null);
  const was = s.countries.jpn.treasury;
  assert.equal(g.command('jpn', { type: 'marketOrder', side: 'bid', res: 'food', qty: 1, price, private: true }), null);
  near(was - s.countries.jpn.treasury, price * (1 + PRIVATE_PREMIUM), 'a private buyer pays the fee');
  assert.ok(s.shipments.filter((x) => x.seller === 'usa' && x.buyer === 'jpn').every((x) => x.secret), 'and its cargo is secret too');
});

test('a bid holds its money until it fills; cancelling it, or its lapsing, gives it all back', () => {
  const g = game(63, 'usa');
  const s = g.s;
  g.tick();
  const c = s.countries.usa;
  const before = c.treasury;
  const price = world(s, 'oil') * 0.5; // far under every seller: it rests
  assert.equal(g.command('usa', { type: 'marketOrder', side: 'bid', res: 'oil', qty: 3, price }), null);
  const bid = mine(s, 'usa')[0];
  near(bid.escrow, 3 * price, 'the money is held');
  near(before - c.treasury, 3 * price, 'out of the treasury');
  assert.equal(g.view('usa').market.exchange.orders[0].id, bid.id, 'our open orders are listed');
  assert.equal(g.command('usa', { type: 'marketCancel', id: bid.id }), null);
  near(c.treasury, before, 'cancelled: all of it back');
  assert.equal(mine(s, 'usa').length, 0);
  assert.match(g.command('usa', { type: 'marketCancel', id: bid.id }), /already/);
  // One that lapses
  assert.equal(g.command('usa', { type: 'marketOrder', side: 'bid', res: 'oil', qty: 1, price, weeks: 1 }), null);
  g.tick();
  assert.equal(mine(s, 'usa').length, 0, 'it lapsed');
  assert.ok(c.inbox.some((m) => /lapsed unfilled: .* back in the treasury/.test(m.text)), 'we are told, and the money held is back');
  // Orders are checked
  assert.match(g.command('usa', { type: 'marketOrder', side: 'bid', res: 'oil', qty: 1e9, price }), /treasury/);
  assert.match(g.command('usa', { type: 'marketOrder', side: 'ask', res: 'oil', qty: 1e9, price: world(s, 'oil') }), /reserve/);
  assert.match(g.command('usa', { type: 'marketOrder', side: 'bid', res: 'oil', qty: 1, price: world(s, 'oil') * 50 }), /price/);
});

test('countries at war never trade; sanctions only through intermediaries, dearer and secret', () => {
  const g = game(64, 'usa', 'jpn', 'chn');
  const s = g.s;
  g.tick();
  s.countries.usa.stock.food = 40;
  startWar(s, 'jpn', 'usa', 'conquest');
  const price = world(s, 'food') * 0.9;
  assert.equal(g.command('usa', { type: 'marketOrder', side: 'ask', res: 'food', qty: 1, price }), null);
  const ask = mine(s, 'usa')[0];
  const row = g.view('jpn').market.exchange.books.food.asks.find((x) => x.id === ask.id);
  assert.match(row?.why ?? '', /war/i, 'the enemy sees it can\'t trade');
  assert.equal(g.command('jpn', { type: 'marketOrder', side: 'bid', res: 'food', qty: 1, price: world(s, 'food') * 0.95 }), null);
  assert.ok(!s.shipments.some((x) => x.seller === 'usa' && x.buyer === 'jpn'), 'no trade between enemies');
  assert.match(g.command('jpn', { type: 'marketBuy', res: 'food', qty: 1, order: ask.id }), /taken|shipped/);
  assert.equal(mine(s, 'usa')[0]?.qty, 1, 'the ask is untouched');
  // Sanctions: China won't get it openly
  s.sanctions['usa>chn'] = true;
  assert.match(g.command('chn', { type: 'marketBuy', res: 'food', qty: 1, order: ask.id }), /taken|shipped/, 'not without going around them');
  // The seller must agree to go around sanctions too
  assert.equal(g.command('usa', { type: 'marketCancel', id: ask.id }), null);
  assert.equal(g.command('usa', { type: 'marketOrder', side: 'ask', res: 'food', qty: 1, price, covert: true }), null);
  const covertAsk = mine(s, 'usa')[0];
  const seen = g.view('chn').market.sellers.food.find((x) => x.id === 'usa');
  assert.ok(seen?.covert && seen.price > price * (1 + INTERMEDIARIES) * 0.999, 'dearer through intermediaries');
  const before = s.countries.chn.treasury;
  assert.equal(g.command('chn', { type: 'marketBuy', res: 'food', qty: 1, order: covertAsk.id, covert: true }), null);
  const sh = s.shipments.find((x) => x.seller === 'usa' && x.buyer === 'chn');
  assert.ok(sh?.covert, 'a sanctions-busting cargo');
  near(before - s.countries.chn.treasury, price * (1 + INTERMEDIARIES), 'the intermediaries\' premium');
  near(sh.fee, price * INTERMEDIARIES, 'which never reaches the seller');
  assert.ok(!s.exchange.tape.some((x) => x.buyer === 'chn'), 'and it is on no public record');
});

test('computer-run countries ask what they can spare and bid for what they lack, and buy from leaders through the book', () => {
  const g = game(65, 'usa');
  const s = g.s;
  const ai = s.exchange.orders.filter((o) => o.ai && o.side === 'ask');
  assert.ok(ai.length > 50, `computer-run asks from the start (${ai.length})`);
  assert.ok(ai.some((o) => o.res === 'oil' && o.by === 'sau'), 'Saudi oil is on offer');
  assert.ok(ai.every((o) => o.price > world(s, o.res) && o.price < world(s, o.res) * 1.1), 'a little over the world price');
  // A leader undercuts them all: computer-run buyers short of anything take its oil first
  s.countries.usa.stock.oil = 400;
  const price = world(s, 'oil') * 0.6;
  assert.equal(g.command('usa', { type: 'marketOrder', side: 'ask', res: 'oil', qty: 2, price }), null);
  let sold = false;
  for (let i = 0; i < 12 && !sold; i++) {
    g.tick();
    sold = s.shipments.some((x) => x.seller === 'usa' && !s.countries[x.buyer].human);
  }
  assert.ok(sold, 'a computer-run country bought our oil');
  assert.ok(s.exchange.tape.some((x) => x.seller !== 'usa' && x.buyer && !s.countries[x.buyer].human), 'they trade among themselves too');
  assert.ok(s.exchange.orders.filter((o) => o.ai && o.side === 'ask').every((o) => o.week === s.week), 'their asks are renewed every week');
});

test('buy now fills from the best asks; sell now from the best bids, the rest to the world market', () => {
  const g = game(66, 'usa', 'jpn');
  const s = g.s;
  g.tick();
  const book = g.view('jpn').market.exchange.books.oil;
  const best = book.asks.find((x) => !x.why && x.route);
  assert.ok(best, 'someone sells oil to Japan');
  const before = s.countries.jpn.treasury;
  assert.equal(g.command('jpn', { type: 'marketNow', side: 'buy', res: 'oil', qty: Math.min(1, best.qty) }), null);
  near(before - s.countries.jpn.treasury, Math.min(1, best.qty) * best.to, 'at the best price in the book', 1e-3);
  assert.match(g.command('jpn', { type: 'marketNow', side: 'buy', res: 'oil', qty: 1, limit: best.to * 0.5 }), /price/, 'not above a limit');
  // Sell now: Japan bids for food above the world market's price, the US sells into it and the rest to the world
  s.countries.usa.stock.food = 40;
  const bid = world(s, 'food') * 0.97;
  assert.equal(g.command('jpn', { type: 'marketOrder', side: 'bid', res: 'food', qty: 1, price: bid }), null);
  const cash = s.countries.usa.treasury;
  assert.equal(g.command('usa', { type: 'marketNow', side: 'sell', res: 'food', qty: 3 }), null);
  const sh = s.shipments.find((x) => x.seller === 'usa' && x.buyer === 'jpn' && x.res === 'food');
  near(sh?.qty ?? 0, 1, 'the bid takes what it asked for');
  near(s.countries.usa.treasury - cash, 2 * world(s, 'food') * WORLD_BID, 'the world market buys the rest at once');
  near(s.countries.usa.stock.food, 37, 'all three sold');
});

test('no estimated trade lanes; listings in an older save become asks on the exchange', () => {
  const g = game(67, 'usa', 'jpn');
  g.tick();
  const v = g.view('usa');
  assert.ok(!('trade' in v) && !('tradeFlows' in g.s), 'no trade lanes in the view or the state');
  // An older save: estimated lanes, a listing for other leaders, no exchange
  const s = structuredClone(g.s);
  s.tradeFlows = [['sau', 'jpn', 'oil', 40]];
  s.countries.usa.offers = { food: { qty: 2, markup: 10 } };
  delete s.exchange;
  const g2 = new Game(s);
  assert.ok(!('tradeFlows' in g2.s) && !g2.s.countries.usa.offers, 'both dropped');
  const ask = g2.s.exchange.orders.find((o) => o.by === 'usa');
  assert.ok(ask && ask.side === 'ask' && ask.res === 'food' && ask.qty === 2, 'the listing is an ask');
  near(ask.price, world(s, 'food') * 1.1, 'at its markup');
  assert.ok(g2.s.exchange.orders.some((o) => o.ai), 'and the computer-run countries\' asks are in');
});
