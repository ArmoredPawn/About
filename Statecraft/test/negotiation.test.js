// Negotiation: counter-offers back and forth, the round limit, computer-run countries that bargain, package deals
// (goods, money, loans, weapons and treaties signed together), and proposals from old saves.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../public/js/engine/game.js';
import { MAX_ROUNDS, marketValue, packageTerms, packageSentence, packageBalance, balanceOf, packageChanges } from '../public/js/engine/deals.js';
import { setRel } from '../public/js/engine/core.js';
import { propose } from '../public/js/engine/diplomacy.js';

function game(seed, ...leaders) {
  const g = Game.create({ seed });
  for (const id of leaders) g.setLeader(id, id.toUpperCase());
  return g;
}
const week = (g) => { for (let i = 0; i < 8; i++) g.step(0.125); g.tick(); };
const weeks = (g, n) => { for (let i = 0; i < n; i++) week(g); };
// Weeks in which the world price of oil holds still (so offers can be compared with it)
const calm = (g, n) => {
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < 8; j++) g.step(0.125);
    g.s.market.price.oil = 1;
    g.tick();
    g.s.market.price.oil = 1;
  }
};
const told = (s, id, re) => s.countries[id].inbox.some((m) => re.test(m.text));
const between = (s, a, b) => Object.values(s.proposals).find((p) => (p.from === a && p.to === b) || (p.from === b && p.to === a));
const food = (seller, extra = {}) => ({ seller, res: 'food', qty: 2, every: 'month', times: 6, price: 0.05, pay: 'money', ...extra });

test('a counter-offer goes back to the other side, with the history of the talks, and can be countered again', () => {
  const g = game(71, 'usa', 'jpn');
  const s = g.s;
  s.countries.usa.stock.food = 50;
  assert.equal(g.command('usa', { type: 'propose', to: 'jpn', kind: 'deal', terms: food('usa', { price: 0.08 }) }), null);
  const p = between(s, 'usa', 'jpn');
  weeks(g, 2);
  const expires0 = p.expires;
  // Only the side it was sent to can counter, and only with something different
  assert.match(g.command('usa', { type: 'counter', id: p.id, kind: 'deal', terms: food('usa', { price: 0.06 }) }), /no longer open/);
  assert.match(g.command('jpn', { type: 'counter', id: p.id, kind: 'deal', terms: food('usa', { price: 0.08 }) }), /Change something/);
  assert.equal(g.command('jpn', { type: 'counter', id: p.id, kind: 'deal', terms: food('usa', { price: 0.06 }) }), null);
  assert.equal(s.proposals[p.id], p, 'the same proposal, sent back');
  assert.equal(p.from, 'jpn');
  assert.equal(p.to, 'usa');
  assert.equal(p.round, 1);
  assert.equal(p.terms.price, 0.06);
  assert.ok(p.expires > expires0, 'a fresh four weeks to answer');
  assert.deepEqual(p.talks.map((x) => [x.by, x.terms.price]), [['usa', 0.08], ['jpn', 0.06]]);
  assert.ok(told(s, 'usa', /counter-offer/));
  // Split the difference, and they accept
  assert.equal(g.command('usa', { type: 'counter', id: p.id, terms: food('usa', { price: 0.07, times: 4 }) }), null);
  assert.equal(p.kind, 'deal');
  assert.equal(p.round, 2);
  assert.equal(g.command('jpn', { type: 'respond', id: p.id, accept: true }), null);
  const t = s.treaties.findLast((x) => x.kind === 'deal' && x.a === 'usa' && x.b === 'jpn');
  assert.ok(t && t.price === 0.07 && t.times === 4, 'the last terms are the ones signed');
  // What changed, in words
  const name = (id) => s.countries[id].name;
  const money = (b) => `$${b}B`;
  const changes = packageChanges(packageTerms({ parts: [{ kind: 'goods', ...food('usa', { price: 0.08 }) }] }), packageTerms({ parts: [{ kind: 'goods', ...food('usa', { price: 0.07, times: 4 }) }, { kind: 'nap' }] }), { a: 'usa', b: 'jpn', name, money });
  assert.ok(changes.some((x) => /price \$0.08B → \$0.07B/.test(x)), changes.join('; '));
  assert.ok(changes.some((x) => /6 deliveries → .*4 deliveries/.test(x)));
  assert.ok(changes.some((x) => /adds: a non-aggression pact/.test(x)));
});

test(`the talks end after ${MAX_ROUNDS} counter-offers: then it is accept or decline`, () => {
  const g = game(72, 'usa', 'jpn');
  const s = g.s;
  assert.equal(g.command('usa', { type: 'propose', to: 'jpn', kind: 'deal', terms: food('usa', { price: 0.1 }) }), null);
  const p = between(s, 'usa', 'jpn');
  const sides = ['jpn', 'usa'];
  for (let i = 0; i < MAX_ROUNDS; i++) assert.equal(g.command(sides[i % 2], { type: 'counter', id: p.id, terms: food('usa', { price: 0.09 - i * 0.01 }) }), null);
  assert.equal(p.round, MAX_ROUNDS);
  assert.ok(told(s, p.to, /last counter-offer/));
  assert.match(g.command(p.to, { type: 'counter', id: p.id, terms: food('usa', { price: 0.01 }) }), /at an end/);
  assert.equal(p.talks.length, MAX_ROUNDS + 1);
  assert.equal(g.command(p.to, { type: 'respond', id: p.id, accept: false }), null);
  assert.ok(!s.proposals[p.id]);
  assert.ok(told(s, p.from, /walked away from the talks/));
});

test('a loan can be countered: the lender stays the lender', () => {
  const g = game(73, 'usa', 'jpn');
  const s = g.s;
  s.countries.usa.treasury = 100;
  assert.equal(g.command('usa', { type: 'propose', to: 'jpn', kind: 'loan', terms: { amount: 10, years: 5, rate: 8 } }), null);
  const p = between(s, 'usa', 'jpn');
  assert.equal(g.command('jpn', { type: 'counter', id: p.id, kind: 'loan', terms: { amount: 10, years: 10, rate: 4 } }), null);
  assert.equal(p.terms.lender, 'usa');
  const jpn0 = s.countries.jpn.treasury;
  assert.equal(g.command('usa', { type: 'respond', id: p.id, accept: true }), null);
  const loan = s.treaties.findLast((t) => t.kind === 'loan');
  assert.equal(loan.a, 'usa', 'the United States lends');
  assert.equal(loan.b, 'jpn');
  assert.ok(Math.abs(s.countries.jpn.treasury - jpn0 - 10) < 1e-9);
  assert.equal(loan.until - loan.since, 520, 'over the ten years countered');
});

test('a computer-run country counters a lowball offer, accepts a fair one, splits the difference, and walks away', () => {
  const g = game(57, 'jpn');
  const s = g.s;
  const sau = s.countries.sau;
  setRel(s, 'jpn', 'sau', 30);
  sau.stock.oil = Math.max(sau.stock.oil ?? 0, 200);
  const qty = Math.min(2, Math.max(0.1, ((sau.prod.oil ?? 0) - (sau.demand.oil ?? 0)) * 2));
  const value = marketValue(s, 'oil', qty);
  const oil = (price, every = 'month') => ({ seller: 'sau', res: 'oil', qty, every, times: 6, price });
  // A fair price: yes
  assert.equal(g.command('jpn', { type: 'propose', to: 'sau', kind: 'deal', terms: oil(value * 1.05) }), null);
  // Somewhat low: a counter-offer near what it wants
  assert.equal(g.command('jpn', { type: 'propose', to: 'sau', kind: 'deal', terms: oil(value * 0.8, 'quarter') }), null);
  calm(g, 2);
  assert.ok(s.treaties.some((t) => t.kind === 'deal' && t.a === 'sau' && t.b === 'jpn' && t.every === 'month'), 'the fair offer is accepted');
  const p = Object.values(s.proposals).find((x) => x.from === 'sau' && x.to === 'jpn' && x.terms.every === 'quarter');
  assert.ok(p, 'the low one comes back as a counter-offer');
  assert.equal(p.round, 1);
  const asked = p.terms.price / marketValue(s, 'oil', p.terms.qty);
  assert.ok(asked > 1 && asked < 1.3, `near the world price (${asked.toFixed(2)})`);
  assert.ok(told(s, 'jpn', /Saudi Arabia answers with a counter-offer/));
  // We come up a little: it meets us half way
  const ours = 0.9;
  assert.equal(g.command('jpn', { type: 'counter', id: p.id, terms: { ...p.terms, price: marketValue(s, 'oil', p.terms.qty) * ours } }), null);
  calm(g, 2);
  assert.equal(p.from, 'sau', 'it answers again');
  assert.equal(p.round, 3);
  const half = p.terms.price / marketValue(s, 'oil', p.terms.qty);
  assert.ok(half > ours && half < asked, `half way (${half.toFixed(2)} between ${ours} and ${asked.toFixed(2)})`);
  // We go back down to a lowball: it walks away
  assert.equal(g.command('jpn', { type: 'counter', id: p.id, terms: { ...p.terms, price: marketValue(s, 'oil', p.terms.qty) * 0.5 } }), null);
  calm(g, 2);
  assert.ok(!s.proposals[p.id], 'the talks are over');
  assert.ok(told(s, 'jpn', /walked away from the talks/));
  assert.ok(!s.treaties.some((t) => t.kind === 'deal' && t.a === 'sau' && t.every === 'quarter'));
});

test('a computer-run country\'s own offer can be countered: it meets us half way', () => {
  const g = game(57, 'jpn');
  const s = g.s;
  const sau = s.countries.sau;
  setRel(s, 'jpn', 'sau', 30);
  sau.stock.oil = Math.max(sau.stock.oil ?? 0, 200);
  const qty = Math.min(2, Math.max(0.1, ((sau.prod.oil ?? 0) - (sau.demand.oil ?? 0)) * 2));
  const value = marketValue(s, 'oil', qty);
  // Saudi Arabia offers to sell, as it now and then does
  assert.equal(propose(s, 'sau', 'jpn', 'deal', { seller: 'sau', res: 'oil', qty, every: 'month', times: 12, price: value * 1.1, pay: 'money' }), null);
  const p = between(s, 'sau', 'jpn');
  assert.equal(g.command('jpn', { type: 'counter', id: p.id, terms: { ...p.terms, price: value * 0.9 } }), null);
  calm(g, 2);
  assert.equal(p.from, 'sau');
  assert.equal(p.round, 2);
  assert.ok(p.terms.price > value * 0.9 && p.terms.price < value * 1.1, 'between its offer and ours');
  assert.equal(g.command('jpn', { type: 'respond', id: p.id, accept: true }), null);
  assert.ok(s.treaties.some((t) => t.kind === 'deal' && t.a === 'sau' && t.b === 'jpn' && t.price === p.terms.price));
});

test('a computer-run country asked to name its price for a private deal answers with a counter-offer', () => {
  const g = game(57, 'jpn');
  const s = g.s;
  const sau = s.countries.sau;
  setRel(s, 'jpn', 'sau', 30);
  sau.stock.oil = Math.max(sau.stock.oil ?? 0, 200);
  const qty = Math.min(2, Math.max(0.1, ((sau.prod.oil ?? 0) - (sau.demand.oil ?? 0)) * 2));
  assert.equal(g.command('jpn', { type: 'propose', to: 'sau', kind: 'deal', terms: { seller: 'sau', res: 'oil', qty, every: 'month', times: 6, price: null, secret: true } }), null);
  calm(g, 2);
  const p = Object.values(s.proposals).find((x) => x.from === 'sau' && x.to === 'jpn');
  assert.ok(p && p.terms.price > marketValue(s, 'oil', qty), 'its price, above the world price');
  assert.ok(told(s, 'jpn', /named its price/));
  assert.equal(g.command('jpn', { type: 'respond', id: p.id, accept: true }), null);
  assert.ok(s.treaties.some((t) => t.kind === 'deal' && t.a === 'sau' && t.secret));
});

test('a package deal: goods, money up front, weapons and a pact all take effect together', () => {
  const g = game(74, 'usa', 'jpn');
  const s = g.s;
  const usa = s.countries.usa;
  const jpn = s.countries.jpn;
  usa.stock.food = 50;
  jpn.stock.chip = 50;
  jpn.treasury = 50;
  const terms = {
    parts: [
      { kind: 'goods', seller: 'usa', res: 'food', qty: 2, every: 'month', times: 3, price: 0.05 },
      { kind: 'goods', seller: 'jpn', res: 'chip', qty: 0.5, every: 'quarter', times: 2, price: 0 },
      { kind: 'money', from: 'jpn', amount: 1.5 },
      { kind: 'arms', from: 'usa', tanks: 20, aircraft: 2, missiles: 0 },
      { kind: 'nap' },
    ],
    secret: false,
  };
  assert.equal(g.command('usa', { type: 'propose', to: 'jpn', kind: 'package', terms }), null);
  const p = between(s, 'usa', 'jpn');
  const name = (id) => s.countries[id].name;
  const text = packageSentence(packageTerms(terms), { a: 'usa', b: 'jpn', name, money: (b) => `$${b}B` });
  assert.match(text, /^United States sends Japan .* of grain every month, 3 deliveries, for \$0.05B a delivery; Japan sends United States .*chips every quarter, 2 deliveries; Japan pays United States \$1.5B up front; United States hands Japan 20 tanks and 2 combat aircraft; and the two sign a non-aggression pact$/, text);
  const bal = packageBalance(s, packageTerms(terms), 'jpn');
  assert.ok(bal.give > 0 && bal.get > 0);
  assert.ok(['fair', 'give', 'get'].includes(balanceOf(bal)));
  const tanks = { usa: usa.tanks, jpn: jpn.tanks };
  const cash = { usa: usa.treasury, jpn: jpn.treasury };
  assert.equal(g.command('jpn', { type: 'respond', id: p.id, accept: true }), null);
  const deals = s.treaties.filter((t) => t.kind === 'deal' && t.pkg);
  assert.equal(deals.length, 2, 'both lots of goods become agreements');
  assert.ok(deals.some((t) => t.a === 'usa' && t.b === 'jpn' && t.res === 'food' && t.every === 'month' && t.price === 0.05));
  assert.ok(deals.some((t) => t.a === 'jpn' && t.b === 'usa' && t.res === 'chip' && t.every === 'quarter' && t.price === 0));
  assert.equal(new Set(deals.map((t) => t.pkg)).size, 1, 'tied together');
  assert.ok(s.treaties.some((t) => t.kind === 'nap' && t.pkg === deals[0].pkg), 'the pact is signed');
  assert.ok(Math.abs(cash.jpn - jpn.treasury - 1.5) < 1e-9 && Math.abs(usa.treasury - cash.usa - 1.5) < 1e-9, 'the money changed hands');
  assert.equal(usa.tanks, tanks.usa - 20);
  assert.equal(jpn.tanks, tanks.jpn + 20);
  assert.ok(s.news.some((n) => /agree a package deal/.test(n.text)), 'one headline');
  // The deliveries run on their own schedules
  week(g);
  assert.ok(deals.every((t) => t.log.sent === 1), 'both first deliveries sail');
  // Cancelling one delivery cancels the package's others; the pact stands
  assert.equal(g.command('jpn', { type: 'dealCancel', id: deals[0].id }), null);
  assert.ok(!s.treaties.some((t) => t.kind === 'deal' && t.pkg), 'all its deliveries stop');
  assert.ok(s.treaties.some((t) => t.kind === 'nap' && t.a === 'usa'));
  assert.ok(told(s, 'usa', /cancelled our package/));
});

test('a package is checked part by part: money and loans each side can find, weapons it has, treaties it lacks', () => {
  const g = game(75, 'usa', 'jpn');
  const s = g.s;
  s.countries.jpn.treasury = 20;
  const offer = (parts) => g.command('usa', { type: 'propose', to: 'jpn', kind: 'package', terms: { parts } });
  assert.match(offer([{ kind: 'loan', from: 'jpn', amount: 30, years: 5, rate: 3 }]), /Japan can't find \$30\.0 billion at signing/);
  assert.match(offer([{ kind: 'money', from: 'jpn', amount: 15 }, { kind: 'loan', from: 'jpn', amount: 10, years: 5, rate: 3 }]), /can't find/, 'money and loans together');
  assert.match(offer([{ kind: 'loan', from: 'jpn', amount: 10, years: 50, rate: 3 }]), /1 to 30 years/);
  assert.match(offer([{ kind: 'arms', from: 'jpn', tanks: 1e7, aircraft: 0, missiles: 0 }]), /tanks to hand over/);
  assert.match(offer([]), /at least one part/);
  assert.match(offer([{ kind: 'nap' }, { kind: 'nap' }]), /twice/);
  assert.equal(offer([{ kind: 'nap' }, { kind: 'loan', from: 'jpn', amount: 10, years: 5, rate: 3 }]), null);
  const p = between(s, 'usa', 'jpn');
  // By the time it is accepted, Japan has spent the money: it can't go ahead
  s.countries.jpn.treasury = 2;
  assert.equal(g.command('jpn', { type: 'respond', id: p.id, accept: true }), null);
  assert.ok(!s.treaties.some((t) => t.kind === 'nap' && (t.a === 'usa' || t.b === 'usa')), 'nothing is signed');
  assert.ok(told(s, 'jpn', /can no longer go ahead/));
  // A treaty they already have
  s.treaties.push({ id: 'tx', kind: 'nap', a: 'usa', b: 'jpn', since: 0, until: 99999 });
  assert.match(offer([{ kind: 'nap' }]), /already have a non-aggression pact/);
});

test('a computer-run country asked for more than it gets counters a package with money up front', () => {
  const g = game(57, 'jpn');
  const s = g.s;
  const sau = s.countries.sau;
  setRel(s, 'jpn', 'sau', 30);
  sau.stock.oil = Math.max(sau.stock.oil ?? 0, 200);
  s.countries.jpn.treasury = Math.max(s.countries.jpn.treasury, 100);
  const qty = Math.min(2, Math.max(0.1, ((sau.prod.oil ?? 0) - (sau.demand.oil ?? 0)) * 2));
  const value = marketValue(s, 'oil', qty);
  const terms = { parts: [{ kind: 'goods', seller: 'sau', res: 'oil', qty, every: 'month', times: 6, price: r(value * 0.75) }, { kind: 'nap' }] };
  assert.equal(g.command('jpn', { type: 'propose', to: 'sau', kind: 'package', terms }), null);
  calm(g, 2);
  const p = Object.values(s.proposals).find((x) => x.from === 'sau' && x.to === 'jpn');
  assert.ok(p, 'a counter-offer');
  assert.equal(p.kind, 'package');
  const money = p.terms.parts.find((x) => x.kind === 'money');
  assert.ok(money && money.from === 'jpn' && money.amount > 0, 'Japan is asked for money up front');
  assert.ok(p.terms.parts.some((x) => x.kind === 'nap'), 'the pact stays in');
  assert.equal(g.command('jpn', { type: 'respond', id: p.id, accept: true }), null);
  assert.ok(s.treaties.some((t) => t.kind === 'deal' && t.a === 'sau' && t.pkg));
  assert.ok(s.treaties.some((t) => t.kind === 'nap' && t.pkg));
});
const r = (v) => Math.round(v * 1e4) / 1e4;

test('proposals waiting in old saves still work: accepted, priced, or countered', () => {
  const g = game(76, 'usa', 'jpn');
  const s = g.s;
  s.countries.usa.stock.food = 50;
  // A private deal in which the buyer asked the seller to name the price, saved before counter-offers
  s.proposals['p-ask'] = { id: 'p-ask', from: 'jpn', to: 'usa', kind: 'deal', terms: { seller: 'usa', res: 'food', qty: 1, price: null, weeks: 20, secret: true }, week: s.week, expires: s.week + 4 };
  s.proposals['p-old'] = { id: 'p-old', from: 'usa', to: 'jpn', kind: 'deal', terms: { seller: 'usa', res: 'coal', qty: 1, price: 2.6, weeks: 20 }, week: s.week, expires: s.week + 4 };
  const g2 = new Game(structuredClone(s));
  const s2 = g2.s;
  assert.equal(s2.proposals['p-ask'].terms.price, null, 'still asking');
  assert.equal(g2.command('usa', { type: 'respond', id: 'p-ask', accept: true, price: 0.2 }), null);
  const ask = s2.proposals['p-ask'];
  assert.equal(ask.from, 'usa');
  assert.equal(ask.terms.price, 0.2);
  assert.equal(ask.round, 1);
  assert.equal(g2.command('jpn', { type: 'respond', id: 'p-ask', accept: true }), null);
  assert.ok(s2.treaties.some((t) => t.kind === 'deal' && t.secret && t.price === 0.2 && t.every === 'fortnight'));
  // The other is countered
  assert.equal(g2.command('jpn', { type: 'counter', id: 'p-old', terms: { ...s2.proposals['p-old'].terms, price: 0.05 } }), null);
  assert.equal(s2.proposals['p-old'].talks[0].terms.price, 0.1, 'the first offer, as converted');
  assert.equal(g2.command('usa', { type: 'respond', id: 'p-old', accept: true }), null);
  assert.ok(s2.treaties.some((t) => t.kind === 'deal' && t.res === 'coal' && t.price === 0.05));
});
