// Proposing a resource agreement: who sells what, how much each time, how often, for how long, for what (money or
// goods), and whether it is public or private. The dialog shows what we produce, use and hold of the resource, and
// what the other side produces, so the amount is easy to choose ("cover our shortfall"), and the world price, so
// the price is easy to judge.

import { h, fill, flag, money, nationName } from './dom.js';
import { RESOURCES, RESOURCE_INFO } from '../engine/data/regions.js';
import { modal } from './dialogs.js';
import {
  FREQUENCIES, FREQUENCY_KEYS, periodOf, deliveriesAYear, toVolume, fromVolume, volumeUnit, volumeText, volumeNumber, goodsText,
  marketValue, dealTerms, termsProblem, dealSentence, MAX_DEAL_WEEKS,
} from '../engine/deals.js';

const LABELS = { once: 'Once', week: 'Weekly', fortnight: '2 weeks', month: 'Monthly', quarter: 'Quarterly', year: 'Yearly' };
const resName = (r) => RESOURCE_INFO[r].name.toLowerCase();
const round4 = (v) => Math.round(v * 1e4) / 1e4;

// A row of toggle buttons; onPick(value) when one is pressed
function seg(options, value, onPick, label) {
  const buttons = options.map(([v, text, title]) => h('button', { type: 'button', 'aria-pressed': String(v === value), title, onclick: () => { for (const b of buttons) b.setAttribute('aria-pressed', String(b === btnOf(v))); onPick(v); } }, text));
  const btnOf = (v) => buttons[options.findIndex(([x]) => x === v)];
  return h('div.seg', { role: 'group', 'aria-label': label }, buttons);
}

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

// partner: the other country (or null to pick one); seller and res: a starting point
export function dealDialog(ctx, { partner = null, seller = null, res = null } = {}) {
  const s = ctx.state;
  const me = s.you;
  const atWar = (id) => s.wars.some((w) => (w.a === s.me && w.b === id) || (w.b === s.me && w.a === id));
  const partners = Object.entries(s.countries).filter(([id, c]) => id !== s.me && !c.exile && !atWar(id)).sort((a, b) => a[1].name.localeCompare(b[1].name));
  if (!partner && !partners.length) return ctx.toast('There is no one to trade with.', 'warn');
  // Start with whatever we are shortest of (to buy) or have most to spare (to sell)
  const gap = (r) => ((me.prod[r] ?? 0) - (me.demand[r] ?? 0)) * RESOURCE_INFO[r].value;
  const startRes = res ?? [...RESOURCES].sort((a, b) => Math.abs(gap(b)) - Math.abs(gap(a)))[0];
  const f = {
    partner: partner ?? partners[0][0],
    dir: seller ? (seller === s.me ? 'sell' : 'buy') : gap(startRes) > 0 ? 'sell' : 'buy',
    res: startRes, every: 'month', fixed: true, times: 12, pay: 'money', payRes: null, secret: false, exclusive: false, ask: false,
  };

  /* ----- Controls ----- */
  const partnerSel = partner ? null : h('select', { 'aria-label': 'Country', onchange: (e) => { f.partner = e.target.value; refresh(); } },
    partners.map(([id, c]) => h('option', { value: id, selected: id === f.partner }, `${c.name}${c.human ? ` (${c.human})` : ''}`)));
  const dirBox = h('div');
  const resSel = h('select', { 'aria-label': 'Resource', onchange: () => { f.res = resSel.value; suggestQty(); suggestPrice(); refresh(); } },
    RESOURCES.map((r) => h('option', { value: r, selected: r === f.res }, RESOURCE_INFO[r].name)));
  const facts = h('div.deal-facts');
  const everySeg = seg(FREQUENCY_KEYS.map((k) => [k, LABELS[k], FREQUENCIES[k].name]), f.every, (v) => { f.every = v; suggestQty(true); suggestPrice(); refresh(); }, 'How often');
  const qtyIn = h('input', { type: 'number', min: 0, step: 'any', inputmode: 'decimal', 'aria-label': 'Amount each delivery' });
  const qtyUnit = h('span.deal-unit');
  const quick = h('div.row.wrap.gap.deal-quick');
  const totals = h('div.deal-totals');
  const paySeg = seg([['money', 'Money'], ['goods', 'Goods in return']], f.pay, (v) => { f.pay = v; if (v === 'goods') matchGoods(); refresh(); }, 'Payment');
  const priceIn = h('input', { type: 'number', min: 0, step: 'any', inputmode: 'decimal', 'aria-label': 'Price each delivery' });
  const priceNote = h('div.deal-note');
  const askBox = h('input', { type: 'checkbox', onchange: () => { f.ask = askBox.checked; refresh(); } });
  const askRow = h('label.row.gap.deal-check', askBox, h('span', h('b', 'Let them name the price'), h('span.muted.small', { style: { display: 'block' } }, 'In a private deal the seller can be asked for its price: they answer with it, and we accept or not.')));
  const payResSel = h('select', { 'aria-label': 'Goods in return', onchange: () => { f.payRes = payResSel.value; matchGoods(); refresh(); } });
  const payQtyIn = h('input', { type: 'number', min: 0, step: 'any', inputmode: 'decimal', 'aria-label': 'Amount in return each delivery' });
  const payUnit = h('span.deal-unit');
  const goodsNote = h('div.deal-note');
  const timesIn = h('input', { type: 'number', min: 1, step: 1, value: f.times, 'aria-label': 'Number of deliveries', style: { width: '90px' } });
  const lengthSeg = seg([[true, 'A number of deliveries'], [false, 'Until cancelled']], f.fixed, (v) => { f.fixed = v; refresh(); }, 'Length');
  const lengthNote = h('div.deal-note');
  const visSeg = seg([[false, 'Public'], [true, 'Private']], f.secret, (v) => { f.secret = v; refresh(); }, 'Public or private');
  const visNote = h('div.deal-note');
  const exclBox = h('input', { type: 'checkbox', onchange: () => { f.exclusive = exclBox.checked; refresh(); } });
  const summary = h('div.deal-summary');

  const moneyBlock = h('div.stack-sm',
    h('label.field', h('span', 'Price each delivery ($ billions)'), h('div.row.gap', priceIn,
      h('button.btn.small', { type: 'button', title: 'What a delivery fetches at world prices', onclick: () => { setPrice(value()); refresh(); } }, 'Market price'),
      h('button.btn.small.ghost', { type: 'button', onclick: () => { setPrice(price() * 0.9); refresh(); } }, '−10%'),
      h('button.btn.small.ghost', { type: 'button', onclick: () => { setPrice(price() * 1.1); refresh(); } }, '+10%'))),
    priceNote, askRow);
  const goodsBlock = h('div.stack-sm',
    h('div.row.gap', h('label.field.grow', h('span', 'They give'), payResSel), h('label.field.grow', h('span', 'Each delivery'), h('div.row.gap', payQtyIn, payUnit))),
    h('div.row.gap', h('button.btn.small', { type: 'button', title: 'As much in return as the delivery is worth at world prices', onclick: () => { matchGoods(true); refresh(); } }, 'Match the value')),
    goodsNote);
  const lengthBlock = h('div.stack-sm', lengthSeg, h('div.row.gap', { style: { alignItems: 'center' } }, timesIn, h('span.small.muted', 'deliveries')), lengthNote);

  /* ----- Reading the form ----- */
  const sellerId = () => (f.dir === 'sell' ? s.me : f.partner);
  const buyerId = () => (f.dir === 'sell' ? f.partner : s.me);
  const qty = () => Math.max(0, fromVolume(f.res, Number(qtyIn.value) || 0));
  const value = () => marketValue(s, f.res, qty());
  const price = () => Math.max(0, Number(priceIn.value) || 0);
  const setPrice = (v) => { priceIn.value = String(round4(Math.max(0, v))); priceIn.dataset.touched = '1'; };
  const payQty = () => Math.max(0, fromVolume(f.payRes, Number(payQtyIn.value) || 0));
  const setQty = (q) => { qtyIn.value = String(Number(volumeNumber(toVolume(f.res, Math.max(0, q))).replace(/,/g, ''))); };
  const asking = () => f.secret && f.dir === 'buy' && f.pay === 'money' && f.ask;
  const period = () => periodOf(f.every);

  // The figures behind the quick amounts, a week's worth each (stock units)
  const mine = () => {
    const r = f.res;
    const out = me.prod[r] ?? 0;
    const need = me.demand[r] ?? 0;
    return { out, need, stock: me.stock[r] ?? 0, short: Math.max(0, need - out), spare: Math.max(0, out - need), cut: me.short[r] ?? 0 };
  };
  const quickAmounts = () => {
    const m = mine();
    const p = period();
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
    setQty(amount > 0 ? amount : (me.demand[f.res] || me.prod[f.res] || 0.5) * (period() || 4) * 0.25);
    qtyIn.dataset.period = String(period() || 4);
    delete qtyIn.dataset.touched;
  }
  function suggestPrice() {
    if (!priceIn.dataset.touched) priceIn.value = String(round4(value()));
  }
  function matchGoods(force = false) {
    const options = RESOURCES.filter((r) => r !== f.res);
    if (!f.payRes || f.payRes === f.res) {
      // What the buyer has most to spare of
      const spare = (r) => (f.dir === 'buy' ? ((me.prod[r] ?? 0) - (me.demand[r] ?? 0)) * RESOURCE_INFO[r].value : outputOf(ctx, f.partner, r) * RESOURCE_INFO[r].value);
      f.payRes = [...options].sort((a, b) => spare(b) - spare(a))[0];
    }
    fill(payResSel, ...options.map((r) => h('option', { value: r, selected: r === f.payRes }, RESOURCE_INFO[r].name)));
    if (force || !payQtyIn.dataset.touched) {
      const per = marketValue(s, f.payRes, 1);
      const q = per > 0 ? value() / per : 0;
      payQtyIn.value = String(Number(volumeNumber(toVolume(f.payRes, q)).replace(/,/g, '')));
      if (force) delete payQtyIn.dataset.touched;
    }
  }

  const terms = () => ({
    seller: sellerId(), res: f.res, qty: round4(qty()), every: f.every, times: f.every === 'once' ? 1 : f.fixed ? Math.max(1, Math.round(Number(timesIn.value) || 1)) : null,
    pay: f.pay, ...(f.pay === 'goods' ? { payRes: f.payRes, payQty: round4(payQty()) } : { price: asking() ? null : round4(price()) }),
    secret: f.secret, exclusive: f.exclusive,
  });

  // The agreement in one sentence, from our side: "We send Japan ...", "Japan sends us ..."
  const sentence = (t) => dealSentence(t, { seller: sellerId(), buyer: buyerId(), name: (id) => (id !== s.me ? nationName(s, id) : id === sellerId() ? 'we' : 'us'), money })
    .replace(/\bwe sends\b/g, 'we send').replace(/\bwe sells\b/g, 'we sell').replace(/\bwe names\b/g, 'we name').replace(/^./, (c) => c.toUpperCase());

  /* ----- Drawing what changes ----- */
  function refresh() {
    const r = f.res;
    const other = nationName(s, f.partner);
    const p = period();
    // Who sells
    fill(dirBox, seg([['buy', `${other} sells to us`], ['sell', `We sell to ${other}`]], f.dir, (v) => { f.dir = v; f.ask = false; askBox.checked = false; suggestQty(); suggestPrice(); refresh(); }, 'Who sells'));
    // What each side has
    const m = mine();
    const theirOut = outputOf(ctx, f.partner, r);
    const spied = s.countries[f.partner]?.spied?.stock?.[r];
    const wk = (q) => `${volumeText(r, q)} a week`;
    fill(facts, 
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
    fill(quick, ...quickAmounts().map(([label, amount, title]) => h('button.btn.small', { type: 'button', title, disabled: !(amount > 0), onclick: () => { setQty(amount); qtyIn.dataset.touched = '1'; qtyIn.dataset.period = String(p || 4); suggestPrice(); refresh(); } }, label)));
    const q = qty();
    const year = deliveriesAYear(f.every);
    fill(totals, 
      h('span', h('b', volumeText(r, q)), p ? ` a delivery · ${volumeText(r, q * year)} a year` : ' in one delivery'),
      h('span.muted', ` · worth ${money(value())} at world prices${p ? ` (${money(value() * year)} a year)` : ''} · price index ${Math.round((s.market.price[r] ?? 1) * 100)}`));
    // Payment
    moneyBlock.hidden = f.pay !== 'money';
    goodsBlock.hidden = f.pay !== 'goods';
    askRow.hidden = !(f.secret && f.dir === 'buy');
    priceIn.disabled = asking();
    if (asking()) priceNote.textContent = `${other} will answer with its price, for us to accept or decline.`;
    else {
      const v = value();
      const ratio = v > 0 ? price() / v : 0;
      fill(priceNote, 
        h('span', { class: ratio > 1.25 ? 'warn' : ratio < 0.8 ? 'warn' : '' }, v > 0 ? `${Math.round(ratio * 100)}% of the world price` : ''),
        p ? h('span.muted', ` · ${money(price() * year)} a year`) : null,
        h('span.muted', ` · paid as each delivery arrives${f.dir === 'sell' ? '; we pay the shipping' : ''}`));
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
      ? h('span', { class: tooLong ? 'bad' : 'muted' }, tooLong ? `At most ${Math.floor(MAX_DEAL_WEEKS / Math.max(1, p))} deliveries ${FREQUENCIES[f.every].each} (10 years).` : `${volumeText(r, q * n)} in all${f.pay === 'money' && !asking() ? ` for ${money(price() * n)}` : ''}; the last delivery sails about week ${s.week + 1 + (n - 1) * p}.`)
      : h('span.muted', 'It runs until either side cancels it. Cancelling costs goodwill (and standing, if public) unless the other side has let it down.'));
    // Public or private
    visNote.textContent = f.secret
      ? 'No announcement. Its convoys are hidden: only spies inside either country, spy satellites, and warships that come very close can see them. A neutral country whose spies find out may broadcast it.'
      : 'Announced in the news. Its convoys and their route are on every map.';
    // The whole thing, in one sentence
    const t = dealTerms(terms());
    const err = termsProblem(t) ?? (f.pay === 'goods' && !(payQty() > 0) ? 'Set how much is given in return.' : null);
    fill(summary, 
      h('div', sentence(t), '.'),
      err ? h('div.bad.small', err) : null,
      s.countries[f.partner]?.human ? null : h('div.faint.small', `${other} is run by the computer: it weighs the price against world prices, whether it needs (or can spare) the ${resName(r)}, and how it feels about us.`));
  }

  qtyIn.addEventListener('input', () => { qtyIn.dataset.touched = '1'; qtyIn.dataset.period = String(period() || 4); suggestPrice(); if (f.pay === 'goods') matchGoods(); refresh(); });
  priceIn.addEventListener('input', () => { priceIn.dataset.touched = '1'; refresh(); });
  payQtyIn.addEventListener('input', () => { payQtyIn.dataset.touched = '1'; refresh(); });
  timesIn.addEventListener('input', () => refresh());

  suggestQty();
  suggestPrice();
  matchGoods();
  refresh();

  const section = (title, ...body) => h('div.deal-section', h('div.deal-label', title), ...body);
  modal({
    title: partner ? `Resource agreement with ${nationName(s, partner)}` : 'New resource agreement',
    body: h('div.deal-dialog',
      partnerSel ? section('With', h('div.row.gap', flag(f.partner), partnerSel)) : null,
      section('Who sells what', dirBox, h('label.field', { style: { marginTop: '8px' } }, h('span', 'Resource'), resSel), facts),
      section('How often', everySeg),
      section('How much each delivery', h('div.row.gap', { style: { alignItems: 'center' } }, qtyIn, qtyUnit), quick, totals),
      section('Payment', paySeg, moneyBlock, goodsBlock),
      section('How long', lengthBlock),
      section('Public or private', visSeg, visNote,
        h('label.row.gap.deal-check', exclBox, h('span', h('b', 'Exclusive'), h('span.muted.small', { style: { display: 'block' } }, 'The seller sells this resource to no one else while it lasts: its whole surplus waits for these convoys.')))),
      summary,
      h('p.faint.small', 'Each delivery sails as a convoy from the seller\'s stock along the shortest open way (the seller can change the route in Economy, Trade). Convoys can be escorted, seized or sunk. A seller short of stock sends what it has.')),
    actions: [
      { label: 'Cancel', kind: 'ghost' },
      { label: 'Propose', kind: 'primary', onClick: async () => {
        const t = terms();
        const err = termsProblem(dealTerms(t));
        if (err) { ctx.toast(err, 'warn'); return false; }
        const fail = await ctx.send({ type: 'propose', to: f.partner, kind: 'deal', terms: t });
        if (fail) return false;
        ctx.toast(`Proposed to ${nationName(s, f.partner)}. ${s.countries[f.partner]?.human ? 'They answer from their inbox.' : 'It answers within a week or so.'}`, 'info');
        return true;
      } },
    ],
  });
  // Refresh the partner's flag when it changes
  if (partnerSel) partnerSel.addEventListener('change', () => { const box = partnerSel.parentElement; box.firstChild.replaceWith(flag(f.partner)); });
}
