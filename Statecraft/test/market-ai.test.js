// A living market: buying and dumping on the exchange move world prices (and make the news), a quiet world stays
// quiet, each leader's trade ledger, and computer-run traders that stockpile for a war or dump a rival's export.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../public/js/engine/game.js';
import { setRel, rel } from '../public/js/engine/core.js';
import { STOCK_WEEKS } from '../public/js/engine/setup.js';
import { RESOURCE_INFO } from '../public/js/engine/data/regions.js';
import { dumpOnRival, readying, stopShipment, WAR_STOCK, DUMP_PRICE } from '../public/js/engine/trade.js';

function game(seed, ...leaders) {
  const g = Game.create({ seed });
  for (const id of leaders) g.setLeader(id, id.toUpperCase());
  return g;
}
const world = (s, r) => (RESOURCE_INFO[r].value / 52) * s.market.price[r];

// The same world twice, one where a leader trades `qty` of oil every week for `weeks` weeks, and one where it doesn't
function twin(seed, act, weeks = 4) {
  const a = game(seed, 'usa');
  const b = game(seed, 'usa');
  for (const g of [a, b]) { g.tick(); g.s.countries.usa.treasury = 5000; }
  for (let i = 0; i < weeks; i++) {
    act(a);
    a.tick();
    b.tick();
  }
  return [a, b];
}

test('heavy buying on the exchange raises the price, and dumping lowers it; the news names a public trader', () => {
  const [bought, calm] = twin(71, (g) => assert.equal(g.command('usa', { type: 'marketNow', side: 'buy', res: 'oil', qty: 10 }), null));
  const up = bought.s.market.price.oil / calm.s.market.price.oil - 1;
  assert.ok(up > 0.15, `buying a fifth of the world's oil trade every week sends it up (${(up * 100).toFixed(1)}%)`);
  assert.equal(bought.s.market.move.oil.why, 'buying', 'and the exchange is why');
  assert.ok(bought.s.market.move.oil.ex > 0, 'its part of the week\'s move is recorded');
  assert.ok(bought.s.news.some((n) => /United States's buying sends oil up \d+%/.test(n.text)), 'the news names the buyer');
  const v = bought.view('usa').market.exchange.books.oil;
  assert.equal(v.move.why, 'buying');
  assert.ok(v.drive?.dir === 1 && v.drive.by === 'usa' && v.drive.mine, 'the campaign is shown, and it is ours');
  assert.equal(v.exHist.length, bought.s.market.history.oil.length, 'a week-by-week record of the exchange\'s push');

  const [sold, calm2] = twin(71, (g) => {
    g.s.countries.usa.stock.oil += 10;
    assert.equal(g.command('usa', { type: 'marketNow', side: 'sell', res: 'oil', qty: 10 }), null);
  });
  const down = 1 - sold.s.market.price.oil / calm2.s.market.price.oil;
  assert.ok(down > 0.1, `dumping lowers it (${(down * 100).toFixed(1)}%)`);
  assert.ok(sold.s.market.exHist.oil.slice(-4).every((x) => x < 0), 'the exchange pushed it down every week');
});

test('private buying moves the price just the same, but the news names no one; a small buyer barely moves it', () => {
  // Bids at three times the world price, private: they take every ask in the book
  const [quiet, calm] = twin(72, (g) => {
    const err = g.command('usa', { type: 'marketOrder', side: 'bid', res: 'oil', qty: 10, price: world(g.s, 'oil') * 3, private: true, weeks: 1 });
    assert.equal(err, null);
  });
  assert.ok(quiet.s.market.price.oil > calm.s.market.price.oil * 1.1, 'up all the same');
  const told = quiet.s.news.filter((n) => /oil up \d+%/.test(n.text));
  assert.ok(told.length && told.every((n) => /unknown buyer/.test(n.text) && !/United States/.test(n.text)), 'an unknown buyer');
  assert.ok(quiet.s.countries.usa.inbox.some((m) => /nobody knows it was us/.test(m.text)), 'we are told our orders kept us hidden');
  // Half a week of Ireland's oil barely registers
  const [small, calm3] = twin(72, (g) => assert.equal(g.command('usa', { type: 'marketNow', side: 'buy', res: 'oil', qty: 0.3 }), null), 2);
  const moved = Math.abs(small.s.market.price.oil / calm3.s.market.price.oil - 1);
  assert.ok(moved < 0.02, `a small purchase barely moves it (${(moved * 100).toFixed(2)}%)`);
});

test('a squeeze angers the big importers, a crash the big exporters', () => {
  const [bought, calm] = twin(73, (g) => assert.equal(g.command('usa', { type: 'marketNow', side: 'buy', res: 'oil', qty: 10 }), null));
  const importer = Object.values(bought.s.countries).filter((c) => c.id !== 'usa' && (c.net?.oil ?? 0) < 0).sort((x, y) => x.net.oil - y.net.oil)[0];
  assert.ok(importer, 'someone imports oil');
  assert.ok(rel(bought.s, importer.id, 'usa') < rel(calm.s, importer.id, 'usa'), `${importer.id} resents the squeeze`);
  const [sold, calm2] = twin(73, (g) => {
    g.s.countries.usa.stock.oil += 12;
    assert.equal(g.command('usa', { type: 'marketNow', side: 'sell', res: 'oil', qty: 12 }), null);
  }, 6);
  assert.ok(sold.s.news.some((n) => /United States dumps oil on the exchange: the price falls \d+%/.test(n.text)), 'the news names the seller');
  const exporter = Object.values(sold.s.countries).filter((c) => c.id !== 'usa' && (c.net?.oil ?? 0) > 0).sort((x, y) => y.net.oil - x.net.oil)[0];
  assert.ok(rel(sold.s, exporter.id, 'usa') < rel(calm2.s, exporter.id, 'usa'), `${exporter.id} resents the crash`);
});

test('a quiet game stays quiet: no one drives a market, and prices stay believable', () => {
  const g = game(8, 'usa');
  for (let i = 0; i < 26; i++) g.tick();
  const { s } = g;
  for (const [r, p] of Object.entries(s.market.price)) assert.ok(p > 0.6 && p < 1.6, `${r} price ${p}`);
  assert.ok(!s.news.some((n) => /on the exchange/.test(n.text)), 'no market is cornered or crashed');
  for (const r of Object.keys(s.market.price)) {
    assert.ok(s.market.move[r] && typeof s.market.move[r].why === 'string', `${r}: why it moved this week`);
    assert.ok(s.market.exHist[r].every((x) => Math.abs(x) < 0.12), `${r}: the exchange never pushes it hard`);
  }
});

test('the ledger records exchange trades, world sales and stopped cargoes', () => {
  const g = game(74, 'usa', 'jpn');
  const s = g.s;
  g.tick();
  const c = s.countries.jpn;
  const before = c.treasury;
  assert.equal(g.command('jpn', { type: 'marketNow', side: 'buy', res: 'oil', qty: 1 }), null);
  const week = c.ledger.weeks.at(-1);
  assert.equal(week.w, s.week);
  assert.ok(Math.abs(week.exBuy - (before - c.treasury)) < 1e-9, 'what the purchase cost');
  assert.ok(Math.abs(week.q.oil - 1) < 1e-9, 'and what is coming in');
  // A sale to the world market
  c.stock.food = (c.stock.food ?? 0) + 5;
  const cash = c.treasury;
  assert.equal(g.command('jpn', { type: 'marketSell', res: 'food', qty: 2 }), null);
  assert.ok(Math.abs(c.ledger.weeks.at(-1).world - (c.treasury - cash)) < 1e-9, 'world sales');
  assert.ok(c.ledger.weeks.at(-1).q.food < 0, 'food went out');
  // A cargo of ours seized on the way: it is on the list, and the refund is booked
  const sh = s.shipments.find((x) => x.buyer === 'jpn' && !x.done);
  stopShipment(s, sh, 'chn', 'seize', 'in the East China Sea');
  assert.equal(c.ledger.lost.at(-1).how, 'seized');
  assert.equal(c.ledger.lost.at(-1).by, 'chn');
  assert.ok(Math.abs(c.ledger.weeks.at(-1).refund - sh.cost) < 1e-9, 'the refund');
  // Only leaders keep a ledger, and it is in their own view
  assert.ok(!s.countries.chn.ledger, 'not computer-run countries');
  assert.ok(g.view('jpn').you.ledger.weeks.length >= 1);
  // A seller is booked when its cargo arrives
  s.countries.usa.stock.food = 40;
  assert.equal(g.command('usa', { type: 'marketOrder', side: 'ask', res: 'food', qty: 1, price: world(s, 'food') * 0.9 }), null);
  assert.equal(g.command('jpn', { type: 'marketOrder', side: 'bid', res: 'food', qty: 1, price: world(s, 'food') * 0.95 }), null);
  const cargo = s.shipments.find((x) => x.seller === 'usa' && x.buyer === 'jpn' && x.res === 'food');
  for (let i = 0; i < 20 && !cargo.done; i++) g.tick();
  assert.ok(cargo.done);
  assert.ok(s.countries.usa.ledger.weeks.some((e) => e.exSell > 0 && e.q?.food < 0), 'the seller\'s income, on delivery');
  assert.ok(s.countries.usa.ledger.weeks.length <= 26, 'kept for half a year at most');
});

test('a computer-run country readying a war stockpiles fuel and food, quietly', () => {
  const g = game(75, 'usa');
  const s = g.s;
  g.tick();
  const c = s.countries.jpn;
  assert.ok(!c.human && (c.prod.oil ?? 0) < c.demand.oil, 'Japan imports its oil');
  c.stock.oil = c.demand.oil * 3;
  c.treasury = Math.max(c.treasury, 500);
  // Not yet: an ordinary reserve
  assert.ok(!readying(s, c));
  c.warCases = { kor: { ready: s.week + 5, until: s.week + 40, since: s.week } };
  assert.ok(readying(s, c), 'a case for war being made');
  const before = c.stock.oil;
  g.tick();
  const flow = s.market.flow?.oil?.who?.jpn;
  assert.ok(flow && flow[1] > 0, 'it buys oil, privately');
  const coming = s.shipments.filter((x) => x.buyer === 'jpn' && x.res === 'oil' && !x.done).reduce((n, x) => n + x.qty, 0);
  assert.ok(coming > 0, 'cargoes on the way');
  // Up to well above its usual reserve, never past it
  for (let i = 0; i < 12; i++) g.tick();
  const have = c.stock.oil + s.shipments.filter((x) => x.buyer === 'jpn' && x.res === 'oil' && !x.done).reduce((n, x) => n + x.qty, 0);
  assert.ok(have > before * 1.5, `it built up its stock (${before.toFixed(1)} to ${have.toFixed(1)})`);
  assert.ok(have < c.demand.oil * STOCK_WEEKS * WAR_STOCK * 1.6, 'not without end');
});

test('a hostile computer-run country dumps a rival\'s main export below the world price', () => {
  const [g, calm] = [game(76, 'usa'), game(76, 'usa')];
  for (const x of [g, calm]) x.tick();
  const s = g.s;
  // Iran, hostile to Saudi Arabia, which lives off its oil, and with oil to spare
  const irn = s.countries.irn;
  assert.ok(!irn.human && s.countries.sau.net.oil > 0, 'Saudi Arabia exports oil');
  for (const x of [g, calm]) setRel(x.s, 'irn', 'sau', -90);
  irn.stock.oil = irn.demand.oil * 40;
  irn.treasury = Math.max(irn.treasury, 400);
  const stock = irn.stock.oil;
  const cash = irn.treasury;
  const done = dumpOnRival(s, irn);
  assert.ok(done, 'it dumps');
  assert.equal(done.res, 'oil');
  assert.equal(done.against, 'sau', 'against Saudi Arabia');
  assert.ok(Math.abs(irn.stock.oil - (stock - done.qty)) < 1e-6, 'its stock goes');
  const got = irn.treasury - cash;
  assert.ok(got > 0 && got <= done.qty * world(s, 'oil') * DUMP_PRICE * 1.0001, 'at a loss, under the world price');
  assert.ok(s.market.flow.oil.who.irn[1] < 0, 'sold privately: they are not at war');
  g.tick();
  calm.tick();
  assert.ok(g.s.market.price.oil < calm.s.market.price.oil, 'the price falls');
  // Without a rival to hurt (or with no spare stock) it doesn't
  setRel(s, 'irn', 'sau', 0);
  for (const id of Object.keys(s.countries)) if (rel(s, 'irn', id) < -50) setRel(s, 'irn', id, 0);
  assert.equal(dumpOnRival(s, irn), null);
});
