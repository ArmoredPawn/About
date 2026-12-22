// Proposing an agreement, or answering one with a counter-offer. An agreement is one part or several, signed
// together: goods one way or the other (how much each time, how often, for how long, paid in money or in goods),
// money up front, a loan, weapons handed over, and treaties (free trade, a non-aggression pact, military access).
// For goods the dialog shows what we produce, use and hold of the resource, and what the other side produces, so the
// amount is easy to choose ("cover our shortfall"), and the world price, so the price is easy to judge. The whole
// package is summed up in a sentence and weighed at world prices (roughly fair, we give more, or they do), so a
// counter-offer is easy to make.

import { h, fill, flag, money, nationName } from './dom.js';
import { RESOURCES, RESOURCE_INFO, ARMS, NAVAL, GOODS, isArms } from '../engine/data/regions.js';
import { modal } from './dialogs.js';
import {
  FREQUENCIES, FREQUENCY_KEYS, periodOf, deliveriesAYear, toVolume, fromVolume, volumeUnit, volumeText, volumeNumber, goodsText,
  marketValue, dealTerms, dealSentence, termsProblem, MAX_DEAL_WEEKS, packageTerms, packageProblem, packageSentence, packageBalance, balanceOf,
  asPackage, fromPackage, TREATY_PARTS, WEAPON_VALUE, WEAPON_NAMES, MAX_ROUNDS, REF_RATE, loanGift,
} from '../engine/deals.js';
import { talksLines, ourWords } from './describe.js';

const LABELS = { once: 'Once', week: 'Weekly', fortnight: '2 weeks', month: 'Monthly', quarter: 'Quarterly', year: 'Yearly' };
const TREATY_LABELS = { nap: 'Non-aggression pact', fta: 'Free trade agreement', access: 'Military access' };
const resName = (r) => RESOURCE_INFO[r].name.toLowerCase();
const round4 = (v) => Math.round(v * 1e4) / 1e4;
const asksPrice = (p) => p?.kind === 'deal' && p.terms.pay !== 'goods' && (p.terms.price == null || p.terms.price === '');

// A row of toggle buttons; onPick(value) when one is pressed
function seg(options, value, onPick, label) {
  const buttons = options.map(([v, text, title]) => h('button', { type: 'button', 'aria-pressed': String(v === value), title, onclick: () => { for (const b of buttons) b.setAttribute('aria-pressed', String(b === btnOf(v))); onPick(v); } }, text));
  const btnOf = (v) => buttons[options.findIndex(([x]) => x === v)];
  return h('div.seg', { role: 'group', 'aria-label': label }, buttons);
}

// The goods a delivery can be of, resources first and then weapons
const goodsOptions = (list, chosen) => [['Resources', RESOURCES], ['Weapons', ARMS]].map(([label, keys]) => h('optgroup', { label },
  keys.filter((r) => list.includes(r)).map((r) => h('option', { value: r, selected: r === chosen }, RESOURCE_INFO[r].name))));

// What a country turns out of a resource, by the map (its fields and mines)
function outputOf(ctx, id, r) {
  const s = ctx.state;
  let out = 0;
  for (const [rid, res] of Object.entries(s.resources ?? {})) {
    if (!res[r]) continue;
    if (s.regions[ctx.regionIndex[rid]]?.[1] === id) out += res[r][0];
  }
  return out;
}

const number = (attrs) => h('input', { type: 'number', min: 0, step: 'any', inputmode: 'decimal', ...attrs });

/* ---------- Goods ---------- */

// One lot of goods, one way or the other. env: what the whole dialog knows (the partner, whether it is private,
// whether this is its only part) and changed() to redraw the summary.
function goodsPart(ctx, env, init = {}) {
  const s = ctx.state;
  const me = s.you;
  // Start with whatever we are shortest of (to buy) or have most to spare (to sell)
  const gap = (r) => ((me.prod[r] ?? 0) - (me.demand[r] ?? 0)) * RESOURCE_INFO[r].value;
  // (a second lot the same way starts with another resource)
  const want = (r) => (init.dir === 'sell' ? gap(r) : init.dir === 'buy' ? -gap(r) : Math.abs(gap(r)));
  const startRes = init.res ?? [...RESOURCES].filter((r) => !(init.avoid ?? []).includes(r)).sort((a, b) => want(b) - want(a))[0] ?? RESOURCES[0];
  const f = {
    dir: init.seller ? (init.seller === s.me ? 'sell' : 'buy') : init.dir ?? (gap(startRes) > 0 ? 'sell' : 'buy'),
    res: startRes, every: init.every ?? 'month', fixed: init.times !== null, pay: init.pay ?? 'money', payRes: init.payRes ?? null,
    exclusive: Boolean(init.exclusive), ask: false,
  };

  const title = h('b');
  const dirBox = h('div');
  const resSel = h('select', { 'aria-label': 'Goods', onchange: () => { f.res = resSel.value; suggestQty(); suggestPrice(); changed(); } },
    goodsOptions(GOODS, f.res));
  const facts = h('div.deal-facts');
  const everySeg = seg(FREQUENCY_KEYS.map((k) => [k, LABELS[k], FREQUENCIES[k].name]), f.every, (v) => { f.every = v; suggestQty(true); suggestPrice(); changed(); }, 'How often');
  const qtyIn = number({ 'aria-label': 'Amount each delivery' });
  const qtyUnit = h('span.deal-unit');
  const quick = h('div.row.wrap.gap.deal-quick');
  const totals = h('div.deal-totals');
  const paySeg = seg([['money', 'Money'], ['goods', 'Goods in return']], f.pay, (v) => { f.pay = v; if (v === 'goods') matchGoods(); changed(); }, 'Payment');
  const priceIn = number({ 'aria-label': 'Price each delivery' });
  const priceNote = h('div.deal-note');
  const askBox = h('input', { type: 'checkbox', onchange: () => { f.ask = askBox.checked; changed(); } });
  const askRow = h('label.row.gap.deal-check', askBox, h('span', h('b', 'Let them name the price'), h('span.muted.small', { style: { display: 'block' } }, 'In a private deal the seller can be asked for its price: they answer with it, and we accept, counter or decline.')));
  const payResSel = h('select', { 'aria-label': 'Goods in return', onchange: () => { f.payRes = payResSel.value; matchGoods(); changed(); } });
  const payQtyIn = number({ 'aria-label': 'Amount in return each delivery' });
  const payUnit = h('span.deal-unit');
  const goodsNote = h('div.deal-note');
  const timesIn = h('input', { type: 'number', min: 1, step: 1, value: init.times ?? 12, 'aria-label': 'Number of deliveries', style: { width: '90px' } });
  const lengthSeg = seg([[true, 'A number of deliveries'], [false, 'Until cancelled']], f.fixed, (v) => { f.fixed = v; changed(); }, 'Length');
  const lengthNote = h('div.deal-note');
  const exclBox = h('input', { type: 'checkbox', checked: f.exclusive, onchange: () => { f.exclusive = exclBox.checked; changed(); } });

  const moneyBlock = h('div.stack-sm',
    h('label.field', h('span', 'Price each delivery ($ billions)'), h('div.row.gap', priceIn,
      h('button.btn.small', { type: 'button', title: 'What a delivery fetches at world prices', onclick: () => { setPrice(value()); changed(); } }, 'Market price'),
      h('button.btn.small.ghost', { type: 'button', onclick: () => { setPrice(price() * 0.9); changed(); } }, '−10%'),
      h('button.btn.small.ghost', { type: 'button', onclick: () => { setPrice(price() * 1.1); changed(); } }, '+10%'))),
    priceNote, askRow);
  const goodsBlock = h('div.stack-sm',
    h('div.row.gap', h('label.field.grow', h('span', 'Given back'), payResSel), h('label.field.grow', h('span', 'Each delivery'), h('div.row.gap', payQtyIn, payUnit))),
    h('div.row.gap', h('button.btn.small', { type: 'button', title: 'As much in return as the delivery is worth at world prices', onclick: () => { matchGoods(true); changed(); } }, 'Match the value')),
    goodsNote);
  const lengthBlock = h('div.stack-sm', lengthSeg, h('div.row.gap', { style: { alignItems: 'center' } }, timesIn, h('span.small.muted', 'deliveries')), lengthNote);

  /* ----- Reading the form ----- */
  const partner = () => env.partner();
  const sellerId = () => (f.dir === 'sell' ? s.me : partner());
  // An amount filled in from the terms countered stays exact until it is changed (the box shows it rounded)
  const exact = (input, r) => (input.dataset.exact != null && input.value === input.dataset.shown ? Number(input.dataset.exact) : Math.max(0, fromVolume(r, Number(input.value) || 0)));
  const keepExact = (input, q) => { input.dataset.exact = String(q); input.dataset.shown = input.value; };
  const qty = () => exact(qtyIn, f.res);
  const value = () => marketValue(s, f.res, qty());
  const price = () => Math.max(0, Number(priceIn.value) || 0);
  const setPrice = (v) => { priceIn.value = String(round4(Math.max(0, v))); priceIn.dataset.touched = '1'; };
  const payQty = () => exact(payQtyIn, f.payRes);
  const setQty = (q) => { qtyIn.value = String(Number(volumeNumber(toVolume(f.res, Math.max(0, q))).replace(/,/g, ''))); delete qtyIn.dataset.exact; };
  const asking = () => env.single() && env.secret() && f.dir === 'buy' && f.pay === 'money' && f.ask;
  const period = () => periodOf(f.every);

  // The figures behind the quick amounts, a week's worth each (stock units)
  const mine = () => {
    const r = f.res;
    const out = me.prod[r] ?? 0;
    const need = me.demand[r] ?? 0;
    return { out, need, stock: (isArms(r) ? me.free?.[r] : me.stock[r]) ?? 0, short: Math.max(0, need - out), spare: Math.max(0, out - need), cut: me.short[r] ?? 0 };
  };
  const quickAmounts = () => {
    const m = mine();
    const p = period();
    if (isArms(f.res)) {
      const lot = RESOURCE_INFO[f.res].lot;
      return f.dir === 'buy' ? [[volumeText(f.res, lot), lot], [volumeText(f.res, lot * 2), lot * 2], [volumeText(f.res, lot * 5), lot * 5]]
        : [['A twentieth of ours', Math.floor(m.stock / 20)], ['A tenth', Math.floor(m.stock / 10)], ['All we have free', m.stock]];
    }
    if (f.dir === 'buy') {
      if (!p) return [['Cover a month\'s shortfall', m.short * 4, 'Four weeks of the gap between what we use and what we produce'], ['Refill reserves to 8 weeks', Math.max(0, m.need * 8 - m.stock), 'Enough to bring our stock up to eight weeks of use']];
      return [['Cover our shortfall', m.short * p, `The gap between what we use and what we produce, for each ${FREQUENCIES[f.every].each.replace('every ', '')}`], ['Half of it', m.short * p / 2]];
    }
    if (!p) return [['Our stock above 8 weeks\' use', Math.max(0, m.stock - m.need * 8), 'What we hold beyond eight weeks of our own use'], ['Half of that', Math.max(0, m.stock - m.need * 8) / 2]];
    return [['All our spare output', m.spare * p, 'What we produce beyond our own use, for each delivery'], ['Half of it', m.spare * p / 2]];
  };
  function suggestQty(keepIfTouched = false) {
    if (keepIfTouched && qtyIn.dataset.touched) {
      // Same weekly rate at the new frequency
      const prev = Number(qtyIn.dataset.period) || 4;
      const p = period() || 4;
      setQty(qty() * p / prev);
      qtyIn.dataset.period = String(p);
      return;
    }
    const [, amount] = quickAmounts()[0];
    setQty(amount > 0 ? amount : isArms(f.res) ? 1 : (me.demand[f.res] || me.prod[f.res] || 0.5) * (period() || 4) * 0.25);
    qtyIn.dataset.period = String(period() || 4);
    delete qtyIn.dataset.touched;
  }
  function suggestPrice() {
    if (!priceIn.dataset.touched) priceIn.value = String(round4(value()));
  }
  function matchGoods(force = false) {
    const options = GOODS.filter((r) => r !== f.res);
    if (!f.payRes || f.payRes === f.res) {
      // What the buyer has most to spare of
      const spare = (r) => (f.dir === 'buy' ? ((me.prod[r] ?? 0) - (me.demand[r] ?? 0)) * RESOURCE_INFO[r].value : outputOf(ctx, partner(), r) * RESOURCE_INFO[r].value);
      f.payRes = options.filter((r) => !isArms(r)).sort((a, b) => spare(b) - spare(a))[0];
    }
    fill(payResSel, ...goodsOptions(options, f.payRes));
    if (force || !payQtyIn.dataset.touched) {
      const per = marketValue(s, f.payRes, 1);
      const q = per > 0 ? value() / per : 0;
      payQtyIn.value = String(Number(volumeNumber(toVolume(f.payRes, q)).replace(/,/g, '')));
      delete payQtyIn.dataset.exact;
      if (force) delete payQtyIn.dataset.touched;
    }
  }

  const read = () => ({
    kind: 'goods', seller: sellerId(), res: f.res, qty: round4(qty()), every: f.every, times: f.every === 'once' ? 1 : f.fixed ? Math.max(1, Math.round(Number(timesIn.value) || 1)) : null,
    pay: f.pay, ...(f.pay === 'goods' ? { payRes: f.payRes, payQty: round4(payQty()) } : { price: round4(price()) }), exclusive: f.exclusive,
  });

  /* ----- Drawing what changes ----- */
  function refresh() {
    const r = f.res;
    const other = nationName(s, partner());
    const p = period();
    title.textContent = f.dir === 'sell' ? `Goods from us: we send ${other} ${resName(r)}` : `Goods from them: ${other} sends us ${resName(r)}`;
    // Who sells
    fill(dirBox, seg([['buy', `${other} sends us`], ['sell', `We send ${other}`]], f.dir, (v) => { f.dir = v; f.ask = false; askBox.checked = false; suggestQty(); suggestPrice(); changed(); }, 'Who sends'));
    // What each side has
    const m = mine();
    const theirOut = outputOf(ctx, partner(), r);
    const spied = s.countries[partner()]?.spied?.stock?.[r];
    const wk = (q) => `${volumeText(r, q)} a week`;
    const theirs = s.countries[partner()]?.mil?.[r];
    if (isArms(r)) fill(facts,
      h('div.deal-fact', h('span', 'We have'), h('b', volumeText(r, Math.floor(me[r] ?? 0)))),
      h('div.deal-fact', h('span', 'Free to sell'), h('b', { title: 'Not tanks with an army, aircraft on a campaign or ships in a fleet' }, volumeText(r, m.stock))),
      theirs != null ? h('div.deal-fact', h('span', `${other} has`), h('b', volumeText(r, theirs))) : null,
      h('div.deal-fact', h('span', 'List price'), h('b', `${money(RESOURCE_INFO[r].each)} each`)),
      NAVAL.includes(r) ? h('div.deal-fact', h('span', 'Delivery'), h('b', 'by sea only')) : null);
    else fill(facts,
      h('div.deal-fact', h('span', 'We produce'), h('b', wk(m.out))),
      h('div.deal-fact', h('span', 'We use'), h('b', wk(m.need))),
      h('div.deal-fact', h('span', 'We hold'), h('b', `${volumeText(r, m.stock)}${m.need > 0 ? ` · ${Math.round(m.stock / m.need)} wk` : ''}`)),
      m.short > 0
        ? h('div.deal-fact.bad', h('span', 'Our shortfall'), h('b', `${wk(m.short)}${m.cut > 0.02 ? ` · ${Math.round(m.cut * 100)}% unmet` : ''}`))
        : h('div.deal-fact.good', h('span', 'Our spare output'), h('b', wk(m.spare))),
      h('div.deal-fact', h('span', `${other} produces`), h('b', theirOut > 0 ? wk(theirOut) : 'none of its own')),
      spied != null ? h('div.deal-fact', h('span', `${other} holds (our spies)`), h('b', volumeText(r, spied))) : null);
    // Amount
    qtyUnit.textContent = volumeUnit(r);
    fill(quick, ...quickAmounts().map(([label, amount, tip]) => h('button.btn.small', { type: 'button', title: tip, disabled: !(amount > 0), onclick: () => { setQty(amount); qtyIn.dataset.touched = '1'; qtyIn.dataset.period = String(p || 4); suggestPrice(); changed(); } }, label)));
    const q = qty();
    const year = deliveriesAYear(f.every);
    fill(totals,
      h('span', h('b', volumeText(r, q)), p ? ` a delivery · ${volumeText(r, q * year)} a year` : ' in one delivery'),
      h('span.muted', ` · worth ${money(value())} at ${isArms(r) ? 'list' : 'world'} prices${p ? ` (${money(value() * year)} a year)` : ''}${isArms(r) ? '' : ` · price index ${Math.round((s.market.price[r] ?? 1) * 100)}`}`));
    // Payment
    moneyBlock.hidden = f.pay !== 'money';
    goodsBlock.hidden = f.pay !== 'goods';
    askRow.hidden = !(env.single() && env.secret() && f.dir === 'buy');
    priceIn.disabled = asking();
    if (asking()) priceNote.textContent = `${other} will answer with its price, for us to accept, counter or decline.`;
    else {
      const v = value();
      const ratio = v > 0 ? price() / v : 0;
      fill(priceNote,
        h('span', { class: ratio > 1.25 || (ratio < 0.8 && env.single()) ? 'warn' : '' }, v > 0 ? `${Math.round(ratio * 100)}% of the world price` : ''),
        p ? h('span.muted', ` · ${money(price() * year)} a year`) : null,
        h('span.muted', ` · paid as each delivery arrives${f.dir === 'sell' ? '; we pay the shipping' : ''}`),
        env.single() ? null : h('span.muted', '. Set 0 if the rest of the package pays for it.'));
    }
    if (f.pay === 'goods') {
      payUnit.textContent = volumeUnit(f.payRes);
      const back = marketValue(s, f.payRes, payQty());
      const v = value();
      fill(goodsNote,
        h('span', `${goodsText(f.payRes, payQty())} back each time, worth ${money(back)}`),
        h('span', { class: v > 0 && Math.abs(back / v - 1) > 0.2 ? 'warn' : 'muted' }, v > 0 ? ` (${Math.round(back / v * 100)}% of what it pays for)` : ''),
        h('span.muted', `. ${f.dir === 'buy' ? 'We ship' : `${other} ships`} it the other way, with each delivery, and pay${f.dir === 'buy' ? '' : 's'} its shipping.`));
    }
    // Length
    lengthBlock.hidden = f.every === 'once';
    timesIn.disabled = !f.fixed;
    const n = Math.max(1, Math.round(Number(timesIn.value) || 1));
    const tooLong = f.fixed && n * Math.max(1, p) > MAX_DEAL_WEEKS;
    fill(lengthNote, f.fixed
      ? h('span', { class: tooLong ? 'bad' : 'muted' }, tooLong ? `At most ${Math.floor(MAX_DEAL_WEEKS / Math.max(1, p))} deliveries ${FREQUENCIES[f.every].each} (10 years).` : `${volumeText(r, q * n)} in all${f.pay === 'money' && !asking() && price() > 0 ? ` for ${money(price() * n)}` : ''}; the last delivery sails about week ${s.week + 1 + (n - 1) * p}.`)
      : h('span.muted', 'It runs until either side cancels it. Cancelling costs goodwill (and standing, if public) unless the other side has let it down.'));
  }
  const changed = () => env.changed();

  qtyIn.addEventListener('input', () => { qtyIn.dataset.touched = '1'; qtyIn.dataset.period = String(period() || 4); suggestPrice(); if (f.pay === 'goods') matchGoods(); changed(); });
  priceIn.addEventListener('input', () => { priceIn.dataset.touched = '1'; changed(); });
  payQtyIn.addEventListener('input', () => { payQtyIn.dataset.touched = '1'; changed(); });
  timesIn.addEventListener('input', () => changed());

  // Filled in from the terms being countered, or suggested
  if (init.qty > 0) { setQty(init.qty); keepExact(qtyIn, init.qty); qtyIn.dataset.touched = '1'; qtyIn.dataset.period = String(period() || 4); } else suggestQty();
  if (init.price != null && init.pay !== 'goods') setPrice(init.price); else suggestPrice();
  matchGoods();
  if (init.payQty > 0 && f.pay === 'goods') { payQtyIn.value = String(Number(volumeNumber(toVolume(f.payRes, init.payQty)).replace(/,/g, ''))); keepExact(payQtyIn, init.payQty); payQtyIn.dataset.touched = '1'; }

  const row = (label, ...body) => h('div.deal-sub', h('div.deal-label', label), ...body);
  const el = h('div.stack-sm',
    row('Who sends what', dirBox, h('label.field', { style: { marginTop: '8px' } }, h('span', 'Goods'), resSel), facts),
    row('How often', everySeg),
    row('How much each delivery', h('div.row.gap', { style: { alignItems: 'center' } }, qtyIn, qtyUnit), quick, totals),
    row('Payment', paySeg, moneyBlock, goodsBlock),
    row('How long', lengthBlock),
    h('label.row.gap.deal-check', exclBox, h('span', h('b', 'Exclusive'), h('span.muted.small', { style: { display: 'block' } }, 'The seller sells these goods to no one else while it lasts: its whole surplus waits for these convoys.'))));
  return { kind: 'goods', title, el, read, refresh, asks: asking };
}

/* ---------- Money, loans, weapons, treaties ---------- */

// Which side gives a part: us or them
function sideSeg(ctx, env, f, [ours, theirs]) {
  const box = h('div');
  const draw = () => fill(box, seg([['us', ours], ['them', theirs(nationName(ctx.state, env.partner()))]], f.by, (v) => { f.by = v; env.changed(); }, 'Who gives it'));
  return { box, draw };
}

function moneyPart(ctx, env, init = {}) {
  const s = ctx.state;
  const f = { by: init.from && init.from !== s.me ? 'them' : 'us' };
  const title = h('b');
  const side = sideSeg(ctx, env, f, ['We pay', (n) => `${n} pays`]);
  const amountIn = number({ value: init.amount ?? 1, 'aria-label': 'Amount' });
  const note = h('div.deal-note');
  amountIn.addEventListener('input', () => env.changed());
  const from = () => (f.by === 'us' ? s.me : env.partner());
  const read = () => ({ kind: 'money', from: from(), amount: round4(Math.max(0, Number(amountIn.value) || 0)) });
  const refresh = () => {
    side.draw();
    title.textContent = f.by === 'us' ? `Money up front: we pay ${nationName(s, env.partner())}` : `Money up front: ${nationName(s, env.partner())} pays us`;
    note.textContent = `Paid once, as soon as it is signed.${f.by === 'us' ? ` We hold ${money(s.you.treasury)} in reserves.` : ''}`;
  };
  const el = h('div.stack-sm', side.box, h('label.field', h('span', 'Amount ($ billions)'), amountIn), note);
  return { kind: 'money', title, el, read, refresh };
}

function loanPart(ctx, env, init = {}) {
  const s = ctx.state;
  const f = { by: init.from && init.from !== s.me ? 'them' : 'us' };
  const title = h('b');
  const side = sideSeg(ctx, env, f, ['We lend', (n) => `${n} lends`]);
  const amountIn = number({ value: init.amount ?? 5, 'aria-label': 'Amount lent' });
  const yearsIn = h('input', { type: 'number', min: 1, max: 30, step: 1, value: init.years ?? 10, 'aria-label': 'Years', style: { width: '90px' } });
  const rateIn = number({ value: init.rate ?? Math.round((s.you.bond ?? REF_RATE) * 10) / 10, max: 25, 'aria-label': 'Interest rate' });
  const note = h('div.deal-note');
  for (const i of [amountIn, yearsIn, rateIn]) i.addEventListener('input', () => env.changed());
  const read = () => ({ kind: 'loan', from: f.by === 'us' ? s.me : env.partner(), amount: round4(Math.max(0, Number(amountIn.value) || 0)), years: Math.round(Number(yearsIn.value) || 0), rate: Number(rateIn.value) || 0 });
  const refresh = () => {
    side.draw();
    const x = read();
    title.textContent = f.by === 'us' ? `Loan: we lend ${nationName(s, env.partner())}` : `Loan: ${nationName(s, env.partner())} lends us`;
    const yearly = x.amount * (x.rate / 100) / (1 - Math.pow(1 + x.rate / 100, -x.years)) || x.amount / Math.max(1, x.years);
    const gift = loanGift(x);
    note.textContent = `Paid out at signing, repaid at ${money(yearly)} a year for ${x.years} years. Our own bonds pay ${Math.round((s.you.bond ?? REF_RATE) * 10) / 10}%.${Math.abs(gift) > 0.01 ? ` Against a going rate of about ${REF_RATE}%, it is worth about ${money(Math.abs(gift))} to the ${gift > 0 ? 'borrower' : 'lender'}.` : ''}`;
  };
  const el = h('div.stack-sm', side.box,
    h('div.row.gap.wrap', h('label.field', h('span', 'Amount ($ billions)'), amountIn), h('label.field', h('span', 'Years'), yearsIn), h('label.field', h('span', 'Interest (%)'), rateIn)),
    note);
  return { kind: 'loan', title, el, read, refresh };
}

function armsPart(ctx, env, init = {}) {
  const s = ctx.state;
  const f = { by: init.from && init.from !== s.me ? 'them' : 'us' };
  const title = h('b');
  const side = sideSeg(ctx, env, f, ['We hand over', (n) => `${n} hands over`]);
  const inputs = Object.fromEntries(['tanks', 'aircraft', 'missiles'].map((k) => [k, h('input', { type: 'number', min: 0, step: 1, value: init[k] ?? 0, 'aria-label': WEAPON_NAMES[k][1], style: { width: '100px' } })]));
  for (const i of Object.values(inputs)) i.addEventListener('input', () => env.changed());
  const note = h('div.deal-note');
  const read = () => ({ kind: 'arms', from: f.by === 'us' ? s.me : env.partner(), ...Object.fromEntries(Object.entries(inputs).map(([k, i]) => [k, Math.max(0, Math.round(Number(i.value) || 0))])) });
  const refresh = () => {
    side.draw();
    title.textContent = f.by === 'us' ? `Weapons: we hand ${nationName(s, env.partner())}` : `Weapons: ${nationName(s, env.partner())} hands us`;
    const x = read();
    const worth = x.tanks * WEAPON_VALUE.tanks + x.aircraft * WEAPON_VALUE.aircraft + x.missiles * WEAPON_VALUE.missiles;
    const withArmies = Object.values(s.armies ?? {}).filter((a) => a.owner === s.me).reduce((t, a) => t + (a.tanks ?? 0), 0);
    const free = Math.max(0, Math.floor((s.you.tanks ?? 0) - withArmies));
    note.textContent = `Handed over at signing, worth about ${money(worth)}.${f.by === 'us' ? ` We have ${free.toLocaleString('en')} tanks not with an army, ${Math.floor(s.you.aircraft ?? 0).toLocaleString('en')} combat aircraft and ${Math.floor(s.you.missiles ?? 0).toLocaleString('en')} missiles.` : ''}`;
  };
  const el = h('div.stack-sm', side.box,
    h('div.row.gap.wrap', ...['tanks', 'aircraft', 'missiles'].map((k) => h('label.field', h('span', WEAPON_NAMES[k][1][0].toUpperCase() + WEAPON_NAMES[k][1].slice(1)), inputs[k]))),
    note);
  return { kind: 'arms', title, el, read, refresh };
}

function treatyPart(ctx, env, init = {}) {
  const f = { kind: init.kind && TREATY_PARTS[init.kind] ? init.kind : 'nap' };
  const title = h('b');
  const sel = h('select', { 'aria-label': 'Treaty', onchange: () => { f.kind = sel.value; env.changed(); } },
    Object.entries(TREATY_LABELS).map(([k, label]) => h('option', { value: k, selected: k === f.kind }, label)));
  const note = h('div.deal-note');
  const read = () => ({ kind: f.kind });
  const refresh = () => {
    title.textContent = `Treaty: ${TREATY_LABELS[f.kind].toLowerCase()}`;
    note.textContent = { nap: 'Neither side may attack the other while it stands.', fta: 'Lower barriers to trade between the two of us.', access: 'Each side\'s troops may cross the other\'s land.' }[f.kind];
  };
  return { kind: 'treaty', title, el: h('div.stack-sm', sel, note), read, refresh };
}

const MAKERS = { goods: goodsPart, money: moneyPart, loan: loanPart, arms: armsPart, treaty: treatyPart };

/* ---------- The dialog ---------- */

// partner: the other country (or null to pick one); seller and res: a starting point for one lot of goods;
// proposal: a proposal sent to us, to answer with a counter-offer (the dialog starts from its terms); empty: start
// with no parts (a package built from scratch)
export function dealDialog(ctx, { partner = null, seller = null, res = null, proposal = null, empty = false } = {}) {
  const s = ctx.state;
  const atWar = (id) => s.wars.some((w) => (w.a === s.me && w.b === id) || (w.b === s.me && w.a === id));
  const partners = Object.entries(s.countries).filter(([id, c]) => id !== s.me && !c.exile && !atWar(id)).sort((a, b) => a[1].name.localeCompare(b[1].name));
  if (proposal) partner = proposal.from;
  if (!partner && !partners.length) return ctx.toast('There is no one to trade with.', 'warn');
  const start = proposal ? asPackage(proposal.kind, proposal.terms, proposal.from) : null;
  const f = { partner: partner ?? partners[0][0], secret: Boolean(start?.secret) };
  const parts = [];

  const env = { partner: () => f.partner, secret: () => f.secret, single: () => parts.length === 1, changed: () => refresh() };
  const list = h('div.stack.deal-parts');
  const summary = h('div.deal-summary');
  const visNote = h('div.deal-note');

  function add(kind, init) {
    const part = MAKERS[kind](ctx, env, init);
    const remove = h('button.icon-btn', { type: 'button', 'aria-label': 'Remove this part', title: 'Remove this part', onclick: () => { parts.splice(parts.indexOf(part), 1); part.card.remove(); refresh(); } }, '✕');
    part.card = h('div.deal-part', h('div.deal-part-head', part.title, remove), part.el);
    parts.push(part);
    list.append(part.card);
    return part;
  }

  // Start from the terms countered, or from one lot of goods
  if (start) {
    for (const x of start.parts) {
      if (x.kind === 'goods') add('goods', asksPrice(proposal) ? { ...x, price: null } : x);
      else add(TREATY_PARTS[x.kind] ? 'treaty' : x.kind, x);
    }
  } else if (!empty) add('goods', { seller, res });

  // Resources one side already sends in this package
  const used = (by) => parts.filter((x) => x.kind === 'goods').map((x) => x.read()).filter((x) => x.seller === by).map((x) => x.res);
  const adders = h('div.row.wrap.gap.deal-add',
    h('span.small.muted', '+ Add a part:'),
    h('button.btn.small', { type: 'button', onclick: () => { add('goods', { dir: 'sell', avoid: used(s.me) }); refresh(); } }, 'Goods from us'),
    h('button.btn.small', { type: 'button', onclick: () => { add('goods', { dir: 'buy', avoid: used(f.partner) }); refresh(); } }, 'Goods from them'),
    h('button.btn.small', { type: 'button', onclick: () => { add('money'); refresh(); } }, 'Money'),
    h('button.btn.small', { type: 'button', onclick: () => { add('loan'); refresh(); } }, 'Loan'),
    h('button.btn.small', { type: 'button', onclick: () => { add('arms'); refresh(); } }, 'Weapons'),
    h('button.btn.small', { type: 'button', onclick: () => { add('treaty', { kind: ['nap', 'fta', 'access'].find((k) => !parts.some((x) => x.kind === 'treaty' && x.read().kind === k)) }); refresh(); } }, 'Treaty'));

  const partnerSel = partner ? null : h('select', { 'aria-label': 'Country', onchange: (e) => { f.partner = e.target.value; partnerSel.parentElement.firstChild.replaceWith(flag(f.partner)); refresh(); } },
    partners.map(([id, c]) => h('option', { value: id, selected: id === f.partner }, `${c.name}${c.human ? ` (${c.human})` : ''}`)));
  const visSeg = seg([[false, 'Public'], [true, 'Private']], f.secret, (v) => { f.secret = v; refresh(); }, 'Public or private');

  /* ----- The whole thing ----- */
  const pkgOf = () => packageTerms({ parts: parts.map((x) => x.read()), secret: f.secret });
  const asking = () => parts.length === 1 && Boolean(parts[0].asks?.());
  // The simplest proposal that says it: one lot of goods is a resource agreement, one loan a loan, one treaty
  // that treaty (a counter-offer is always an agreement, a loan or a package)
  function proposalOf() {
    const pkg = pkgOf();
    const out = fromPackage(pkg);
    if (out.kind === 'deal' && asking()) out.terms = { ...out.terms, price: null };
    if (!proposal && pkg.parts.length === 1 && TREATY_PARTS[pkg.parts[0].kind]) return { kind: pkg.parts[0].kind, terms: { secret: pkg.secret } };
    return out;
  }
  function problem() {
    const pkg = pkgOf();
    if (!pkg.parts.length) return 'Add at least one part.';
    const bad = packageProblem(pkg, s.me, f.partner);
    if (bad) return bad;
    const out = proposalOf();
    return out.kind === 'deal' ? termsProblem(dealTerms(out.terms)) : null;
  }

  function refresh() {
    for (const x of parts) x.refresh();
    const other = nationName(s, f.partner);
    visNote.textContent = f.secret
      ? 'No announcement. Convoys are hidden: only spies inside either country, spy satellites, and warships that come very close can see them. A neutral country whose spies find out may broadcast it.'
      : 'Announced in the news. Convoys and their routes are on every map.';
    const pkg = pkgOf();
    const err = problem();
    const name = (id) => (id === s.me ? 'we' : nationName(s, id));
    const sentence = !pkg.parts.length ? 'Nothing yet: add a part.'
      : asking() ? ourWords(dealSentence(dealTerms({ ...pkg.parts[0], price: null, secret: true }), { seller: f.partner, buyer: s.me, name, money }))
        : ourWords(packageSentence(pkg, { a: s.me, b: f.partner, name, money }));
    const bal = packageBalance(s, pkg, s.me);
    const word = balanceOf(bal);
    const openEnded = pkg.parts.some((x) => x.kind === 'goods' && x.times == null && x.every !== 'once');
    const treaties = pkg.parts.some((x) => TREATY_PARTS[x.kind]);
    fill(summary,
      h('div', sentence, '.'),
      pkg.parts.length && !asking() ? h('div.deal-balance', { class: word },
        h('b', word === 'fair' ? 'Roughly fair' : word === 'give' ? 'We give more' : 'They give more'),
        h('span.muted', ` · at world prices we give about ${money(bal.give)} and get about ${money(bal.get)}${openEnded ? ' (a year of the deliveries that run until cancelled)' : ''}${treaties ? '; treaties are not counted' : ''}.`)) : null,
      err ? h('div.bad.small', err) : null,
      s.countries[f.partner]?.human ? null : h('div.faint.small', `${other} is run by the computer: it weighs what it gives against what it gets at world prices, whether it needs (or can spare) the goods, and how it feels about us. Close but not good enough, and it answers with a counter-offer.`));
  }
  refresh();

  const section = (title, ...body) => h('div.deal-section', h('div.deal-label', title), ...body);
  const round = proposal?.round ?? 0;
  const talks = proposal ? talksLines(s, proposal) : [];
  const other = nationName(s, f.partner);
  modal({
    title: proposal ? `Counter-offer to ${other}` : partner ? `Agreement with ${other}` : 'New agreement',
    body: h('div.deal-dialog',
      proposal ? section('Their offer',
        h('div.small', `Round ${round + 1} of ${MAX_ROUNDS + 1}: ${MAX_ROUNDS - round - 1 > 0 ? `after ours, ${MAX_ROUNDS - round - 1} more counter-offer${MAX_ROUNDS - round - 1 === 1 ? '' : 's'} can be made` : 'ours is the last counter-offer: they can only accept or decline it'}.`),
        talks.length ? h('ol.deal-talks', talks.map((x) => h('li', x))) : null,
        h('div.faint.small', 'Change what you like below, add or remove parts, and send it back.')) : null,
      partnerSel ? section('With', h('div.row.gap', flag(f.partner), partnerSel)) : null,
      section('What each side gives', list, adders),
      section('Public or private', visSeg, visNote),
      summary,
      h('p.faint.small', 'Goods sail as convoys from the sender\'s stock along the shortest open way (the sender can change the route in Economy, Trade). Convoys can be escorted, seized or sunk. A sender short of stock sends what it has. Every part takes effect together when it is agreed.')),
    actions: [
      { label: 'Cancel', kind: 'ghost' },
      { label: proposal ? 'Send counter-offer' : 'Propose', kind: 'primary', onClick: async () => {
        const err = problem();
        if (err) { ctx.toast(err, 'warn'); return false; }
        const out = proposalOf();
        const fail = proposal
          ? await ctx.send({ type: 'counter', id: proposal.id, kind: out.kind, terms: out.terms })
          : await ctx.send({ type: 'propose', to: f.partner, kind: out.kind, terms: out.terms });
        if (fail) return false;
        const human = s.countries[f.partner]?.human;
        ctx.toast(`${proposal ? 'Counter-offer sent' : 'Proposed'} to ${nationName(s, f.partner)}. ${human ? 'They answer from their inbox.' : 'It answers within a week or so.'}`, 'info');
        return true;
      } },
    ],
  });
}
