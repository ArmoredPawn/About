// Resource agreements: one-off and recurring deliveries, payment in money or goods, public or private, cancelling,
// the computer's answers, and agreements from old saves.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../public/js/engine/game.js';
import { dealTerms, termsProblem, upgradeDeal, marketValue, toVolume, fromVolume, volumeText } from '../public/js/engine/deals.js';
import { setRel } from '../public/js/engine/core.js';

function game(seed, ...leaders) {
  const g = Game.create({ seed });
  for (const id of leaders) g.setLeader(id, id.toUpperCase());
  return g;
}
const week = (g) => { for (let i = 0; i < 8; i++) g.step(0.125); g.tick(); };
const weeks = (g, n) => { for (let i = 0; i < n; i++) week(g); };
const told = (s, id, re) => s.countries[id].inbox.some((m) => re.test(m.text));
const convoys = (s, t) => (s.shipments ?? []).filter((x) => x.deal === t.id && !x.back);

// The seller (a) proposes, the buyer (b) accepts
function agree(g, a, b, terms) {
  assert.equal(g.command(a, { type: 'propose', to: b, kind: 'deal', terms: { seller: a, res: 'food', qty: 2, every: 'week', price: 0.05, ...terms } }), null);
  const p = Object.values(g.s.proposals).find((x) => x.from === a && x.to === b && x.kind === 'deal');
  assert.equal(g.command(b, { type: 'respond', id: p.id, accept: true }), null);
  return g.s.treaties.findLast((t) => t.kind === 'deal' && t.a === a && t.b === b);
}

test('terms: frequencies, lengths, barter and volumes are checked and cleaned up', () => {
  assert.equal(termsProblem(dealTerms({ res: 'oil', qty: 1, every: 'month', times: 12, price: 1 })), null);
  assert.match(termsProblem(dealTerms({ res: 'oil', qty: 1, every: 'fortnightly', price: 1 })), /how often/);
  assert.match(termsProblem(dealTerms({ res: 'oil', qty: 0, every: 'week', price: 1 })), /how much/);
  assert.match(termsProblem(dealTerms({ res: 'oil', qty: 1, every: 'year', times: 11, price: 1 })), /at most 10 years/);
  assert.match(termsProblem(dealTerms({ res: 'oil', qty: 1, every: 'week', pay: 'goods', payRes: 'oil', payQty: 1 })), /different/);
  assert.equal(dealTerms({ res: 'oil', qty: 1, every: 'once', times: 7, price: 1 }).times, 1, 'a one-off is one delivery');
  assert.equal(dealTerms({ res: 'oil', qty: 1, every: 'week', price: 1 }).times, null, 'no length: until cancelled');
  assert.equal(dealTerms({ res: 'oil', qty: 1, every: 'week', pay: 'goods', payRes: 'food', payQty: 3, price: 9 }).price, 0, 'barter has no money price');
  // The old shape: a yearly amount and price, for so many weeks
  assert.deepEqual(dealTerms({ seller: 'usa', res: 'oil', qty: 1, price: 26, weeks: 52 }), { seller: 'usa', res: 'oil', qty: 2, every: 'fortnight', times: 26, price: 1, pay: 'money', secret: false, exclusive: false });
  assert.ok(Math.abs(fromVolume('oil', toVolume('oil', 0.3)) - 0.3) < 1e-9);
  assert.equal(volumeText('oil', 1), '7 million barrels');
  assert.equal(volumeText('food', 52), '1 Mt');
});

test('a one-time deal sends one convoy as soon as it is signed, and ends once it arrives and is paid for', () => {
  const g = game(51, 'usa', 'jpn');
  const s = g.s;
  s.countries.usa.stock.food = 50;
  const t = agree(g, 'usa', 'jpn', { every: 'once', qty: 5, price: 0.2 });
  assert.equal(t.left, 1);
  week(g);
  assert.equal(convoys(s, t).length, 1, 'one convoy sails at once');
  assert.ok(t.done, 'and nothing more is due');
  const sh = convoys(s, t)[0];
  const voyage = sh.left;
  weeks(g, voyage + 2);
  assert.equal(convoys(s, t).length, 0);
  assert.ok(!s.treaties.includes(t), 'the agreement is over');
  assert.equal(t.log.delivered, 1);
  assert.equal(t.log.qty, 5);
  assert.ok(Math.abs(t.log.paid - 0.2) < 1e-9, 'paid on arrival');
  assert.ok(s.countries.usa.ledger.weeks.some((w) => Math.abs((w.dealIn ?? 0) - 0.2) < 1e-9), 'the seller ledger records the payment');
  assert.ok(told(s, 'jpn', /one-off grain agreement with United States is complete/));
});

test('a weekly deal sails every week, a monthly one every four weeks, for the number of deliveries agreed', () => {
  const g = game(52, 'usa', 'jpn', 'gbr');
  const s = g.s;
  s.countries.usa.stock.food = 80;
  s.countries.usa.stock.coal = 80;
  const weekly = agree(g, 'usa', 'jpn', { every: 'week', times: 3 });
  const monthly = agree(g, 'usa', 'gbr', { res: 'coal', every: 'month', times: 2, qty: 3, price: 0.01 });
  const sent = { w: [], m: [] };
  for (let i = 0; i < 10; i++) {
    const w0 = weekly.log.sent; const m0 = monthly.log.sent;
    week(g);
    if (weekly.log.sent > w0) sent.w.push(s.week);
    if (monthly.log.sent > m0) sent.m.push(s.week);
  }
  assert.equal(sent.w.length, 3, 'three weekly deliveries');
  assert.deepEqual(sent.w.slice(1).map((w, i) => w - sent.w[i]), [1, 1]);
  assert.equal(sent.m.length, 2, 'two monthly deliveries');
  assert.equal(sent.m[1] - sent.m[0], 4);
  assert.equal(weekly.left, 0);
  assert.ok(weekly.done && monthly.done);
});

test('a recurring deal runs until cancelled; a seller short of stock sends what it has and both are told', () => {
  const g = game(53, 'usa', 'jpn');
  const s = g.s;
  const t = agree(g, 'usa', 'jpn', { every: 'week', qty: 4 });
  assert.equal(t.left, null);
  // Deliveries go out before the week's output comes in: it has 1 of the 4 due
  s.countries.usa.stock.food = 1;
  week(g);
  const sh = convoys(s, t).at(-1);
  assert.equal(sh.qty, 1, 'it sends what it has');
  assert.equal(t.log.short, 3, 'the shortfall is tracked');
  assert.ok(told(s, 'jpn', /could only send/) && told(s, 'usa', /could only send/), 'both are told');
  assert.equal(t.lastFault.by, 'usa');
  weeks(g, 5);
  assert.ok(s.treaties.includes(t), 'still running');
  assert.ok(t.log.sent >= 5);
});

test('barter: the buyer pays in goods, shipped back the other way', () => {
  const g = game(54, 'usa', 'jpn');
  const s = g.s;
  s.countries.usa.stock.food = 50;
  s.countries.jpn.stock.chip = 50;
  const t = agree(g, 'usa', 'jpn', { every: 'month', times: 2, qty: 5, pay: 'goods', payRes: 'chip', payQty: 0.5, price: undefined });
  assert.equal(t.pay, 'goods');
  const usaChips = s.countries.usa.stock.chip ?? 0;
  const usaMoney = s.countries.usa.treasury;
  week(g);
  const back = (s.shipments ?? []).filter((x) => x.deal === t.id && x.back);
  assert.equal(back.length, 1, 'the buyer\'s goods sail too');
  assert.equal(back[0].seller, 'jpn');
  assert.equal(back[0].buyer, 'usa');
  assert.equal(back[0].res, 'chip');
  assert.equal(back[0].payment, 0);
  weeks(g, back[0].left + 1);
  assert.ok(t.log.got >= 0.5 - 1e-9, 'the goods in return arrived');
  assert.ok((s.countries.usa.stock.chip ?? 0) > usaChips - 1e-9);
  assert.equal(t.log.paid, 0, 'no money changes hands');
  void usaMoney;
});

test('a private deal stays secret: no headlines, and its convoys are hidden from outsiders', () => {
  const g = game(55, 'usa', 'jpn', 'gbr');
  const s = g.s;
  s.countries.gbr.space.sats.spy = 0;
  for (const id of Object.keys(s.countries)) if (s.countries.gbr.spies?.[id]) delete s.countries.gbr.spies[id];
  s.countries.usa.stock.food = 50;
  const news0 = s.news.length;
  const t = agree(g, 'usa', 'jpn', { every: 'week', secret: true });
  week(g);
  assert.ok(!s.news.slice(news0).some((n) => /grain/.test(n.text)), 'no headline');
  const sh = convoys(s, t)[0];
  assert.ok(sh.secret);
  assert.ok(g.view('jpn').shipments.some((x) => x.id === sh.id), 'the buyer sees it');
  assert.ok(!g.view('gbr').shipments.some((x) => x.id === sh.id), 'an outsider doesn\'t');
  assert.ok(!g.view('gbr').spiedDeals.some((x) => x.id === t.id));
  assert.ok(g.view('usa').treaties.some((x) => x.id === t.id), 'both sides see the agreement');
});

test('cancelling costs goodwill (and standing if public), unless the other side broke the deal first', () => {
  const g = game(56, 'usa', 'jpn', 'gbr');
  const s = g.s;
  s.countries.usa.stock.food = 50;
  setRel(s, 'usa', 'jpn', 40);
  const t = agree(g, 'usa', 'jpn', { every: 'month' });
  week(g);
  const rel0 = s.rel['jpn|usa'];
  const rep0 = s.countries.jpn.rep;
  assert.match(g.command('gbr', { type: 'dealCancel', id: t.id }) ?? '', /ended|not/i);
  assert.equal(g.command('jpn', { type: 'dealCancel', id: t.id }), null);
  assert.ok(!s.treaties.includes(t));
  assert.ok(s.rel['jpn|usa'] < rel0 - 5, 'relations suffer');
  assert.ok(s.countries.jpn.rep < rep0, 'and standing');
  assert.ok(told(s, 'usa', /cancelled our grain agreement/));
  // A seller with nothing to send: the buyer walks away free
  const t2 = agree(g, 'usa', 'jpn', { every: 'month', qty: 3 });
  s.countries.usa.stock.food = 0;
  s.countries.usa.prod.food = 0;
  week(g);
  assert.ok(t2.faults.usa != null, 'nothing was sent');
  assert.ok(told(s, 'jpn', /had no grain to send/));
  const rel1 = s.rel['jpn|usa'];
  const rep1 = s.countries.jpn.rep;
  assert.equal(g.command('jpn', { type: 'dealCancel', id: t2.id }), null);
  assert.ok(Math.abs(s.rel['jpn|usa'] - rel1) < 1, 'no hard feelings');
  assert.equal(s.countries.jpn.rep, rep1);
});

test('a computer-run country weighs the price against the market and its needs', () => {
  const g = game(57, 'jpn');
  const s = g.s;
  const sau = s.countries.sau;
  setRel(s, 'jpn', 'sau', 30);
  sau.stock.oil = Math.max(sau.stock.oil ?? 0, 200);
  const qty = Math.min(2, Math.max(0.1, ((sau.prod.oil ?? 0) - (sau.demand.oil ?? 0)) * 2));
  const value = marketValue(s, 'oil', qty);
  // A fair price: yes. A fraction of it: no.
  assert.equal(g.command('jpn', { type: 'propose', to: 'sau', kind: 'deal', terms: { seller: 'sau', res: 'oil', qty, every: 'month', times: 6, price: value * 1.05 } }), null);
  assert.equal(g.command('jpn', { type: 'propose', to: 'sau', kind: 'deal', terms: { seller: 'sau', res: 'oil', qty, every: 'week', times: 6, price: value * 0.3 } }), null);
  weeks(g, 2);
  const deals = s.treaties.filter((t) => t.kind === 'deal' && t.a === 'sau' && t.b === 'jpn');
  assert.ok(deals.some((t) => t.every === 'month'), 'the fair offer is accepted');
  assert.ok(!deals.some((t) => t.every === 'week'), 'the lowball is refused');
});

test('agreements from old saves (a yearly amount and price, a convoy every two weeks) keep working', () => {
  const g = game(58, 'usa', 'jpn');
  const s = g.s;
  s.countries.usa.stock.food = 50;
  const old = { id: 't-old', kind: 'deal', a: 'usa', b: 'jpn', res: 'food', qty: 1, price: 2.6, since: s.week, until: s.week + 20, secret: false, exclusive: false, route: null, lastConvoy: s.week - 1 };
  s.treaties.push(old);
  s.proposals['p-old'] = { id: 'p-old', from: 'usa', to: 'jpn', kind: 'deal', terms: { seller: 'usa', res: 'food', qty: 1, price: 2.6, weeks: 20 }, week: s.week, expires: s.week + 4 };
  // Saved and loaded again
  const g2 = new Game(structuredClone(s));
  const t = g2.s.treaties.find((x) => x.id === 't-old');
  assert.equal(t.every, 'fortnight');
  assert.equal(t.qty, 2, 'two weeks\' worth a delivery');
  assert.ok(Math.abs(t.price - 0.1) < 1e-9, 'a year\'s price over 26 deliveries');
  assert.equal(t.left, 10, 'the deliveries it had left');
  assert.equal(g2.s.proposals['p-old'].terms.every, 'fortnight', 'a waiting proposal is converted too');
  weeks(g2, 2);
  assert.ok(t.log.sent >= 1, 'its convoys sail');
  // One never loaded through a save is converted on the fly
  const raw = upgradeDeal({ kind: 'deal', a: 'usa', b: 'jpn', res: 'oil', qty: 0.5, price: 13, since: 0, until: 52 }, 0);
  assert.equal(raw.every, 'fortnight');
  assert.equal(raw.left, 26);
});

test('a computer-run country with a shortfall now and then offers a leader with plenty a deal, rarely', () => {
  const g = game(59, 'sau');
  const s = g.s;
  const h = s.countries.sau;
  let offers = 0;
  for (let i = 0; i < 52; i++) {
    week(g);
    offers += Object.values(s.proposals).filter((p) => p.to === 'sau' && p.kind === 'deal' && p.week === s.week).length;
  }
  assert.ok(offers <= 5, `not spammy (${offers} offers in a year)`);
  void h;
});

test('what a seller has promised under a recurring deal is kept back from the market, so its convoys sail full', () => {
  const g = game(61, 'usa', 'jpn');
  const s = g.s;
  g.tick();
  const spare = s.countries.usa.prod.food - s.countries.usa.demand.food;
  assert.ok(spare > 0);
  // Nothing in store at first: the first delivery has nothing to carry
  s.countries.usa.stock.food = 0;
  const t = agree(g, 'usa', 'jpn', { every: 'month', qty: spare * 2, price: 1 });
  for (let i = 0; i < 14; i++) g.tick();
  assert.equal(t.history[0].what, 'missed');
  assert.ok(t.log.sent >= 3, 'later deliveries sail');
  assert.ok(t.history.slice(1).every((x) => x.what === 'delivered' && Math.abs(x.qty - spare * 2) < 1e-3), 'full each time, from output kept back for them');
});
