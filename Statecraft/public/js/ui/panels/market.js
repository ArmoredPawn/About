// The market: the resource exchange (an order book per resource: buy or sell now, or post an order at our price,
// openly or anonymously, and what the exchange is doing to the world price), a summary of our trade, the cargoes at
// sea and on the road, the straits they pass through, oil and pipelines, and world prices.

import { h, flag, money, nationName, regionName, spark, svg, RES_COLORS, RES_LETTERS, num } from '../dom.js';
import { RESOURCES, RESOURCE_INFO, ARMS, NAVAL, GOODS, isArms } from '../../engine/data/regions.js';
import { CHOKEPOINTS } from '../../engine/data/world.js';
import { fmtQty, lotText, TOLLS, STRAIT_POLICIES, PATROL_MODES, SHUN_BELOW_REFUSE } from '../../engine/trade.js';
import { modal, numberField, confirmBox } from '../dialogs.js';
import { myFleets, patrolDialog, fleetMix } from './navy.js';
import { energy } from './energy.js';

export function market(ctx) {
  // The Buy and Sell tabs of old are the exchange now
  let tab = ctx.sub('market', 'exchange');
  if (tab === 'buy' || tab === 'sell') tab = 'exchange';
  const s = ctx.state;
  const mine = (s.shipments ?? []).filter((x) => x.buyer === s.me || x.seller === s.me).length;
  const open = s.market.exchange?.orders.length ?? 0;
  const tabs = [['exchange', `Exchange${open ? ` (${open})` : ''}`], ['summary', 'Trade summary'], ['ships', `Shipping${mine ? ` (${mine})` : ''}`], ['straits', 'Straits'], ['energy', 'Oil & pipelines'], ['prices', 'Prices']];
  return h('div',
    h('div.panel-title', h('h2', 'Market'), h('span.muted.small', `${money(s.you.treasury)} in reserves`)),
    h('div.tabs', { role: 'tablist' }, tabs.map(([id, label]) => h('button', { role: 'tab', 'aria-selected': String(tab === id), onclick: () => ctx.setSub('market', id) }, label))),
    ({ exchange, summary, ships, straits, energy, prices }[tab] ?? exchange)(ctx));
}

const resDot = (r) => h('span.res-dot', { style: { background: RES_COLORS[r], display: 'inline-grid', width: '16px', height: '16px', marginRight: '6px', verticalAlign: 'middle' } }, RES_LETTERS[r]);

function routeText(s, route) {
  if (!route) return 'no route open';
  if (route.mode === 'land') return `overland${route.transit?.length ? ` via ${route.transit.slice(0, 3).map((t) => nationName(s, t)).join(', ')}` : ''} · ${route.weeks} wk`;
  return `by sea${route.straits?.length ? ` via ${route.straits.map((k) => CHOKEPOINTS[k]?.name.replace(/^(Strait of |The )/, '')).join(', ')}` : ''} · ${route.weeks} wk`;
}

/* ---------- Exchange ---------- */

// Prices on the exchange are shown as an index, like world prices: 100 = a unit at 2025's price
const unitBase = (r) => RESOURCE_INFO[r].value / 52;
const idxOf = (r, price) => (price / unitBase(r)) * 100;
const priceOf = (r, idx) => (idx / 100) * unitBase(r);
// (weapons as the price of one)
const onePrice = (v) => (v >= 0.9995 ? money(v, 2) : `$${(v * 1000).toFixed(1).replace(/\.0$/, '')}M`);
const idxText = (r, price) => (isArms(r) ? onePrice(price) : Math.round(idxOf(r, price)).toLocaleString('en-US'));
// The world price as a share of 2025's (weapons have a fixed list price), and how much of it we have to trade: our
// stockpile, or the weapons not in use
const worldPrice = (s, r) => s.market.price[r] ?? 1;
const have = (me, r) => (isArms(r) ? me.free?.[r] : me.stock[r]) ?? 0;
const inUse = (me, r) => Math.max(0, Math.floor(me[r] ?? 0) - have(me, r));
const EXPIRY = [[0, 'Until cancelled'], [1, '1 week'], [4, '4 weeks'], [13, '13 weeks'], [52, 'A year']];

function exchange(ctx) {
  const s = ctx.state;
  const me = s.you;
  const ex = s.market.exchange;
  if (!me || !ex) return h('div.empty', 'The exchange is open to leaders of a country.');
  const r = GOODS.includes(ctx.ui.marketRes) ? ctx.ui.marketRes : RESOURCES.find((x) => (me.short[x] ?? 0) > 0.02) ?? 'oil';
  const book = ex.books[r];
  const pick = (list) => h('div.row.wrap.gap.ex-res', list.map((x) => h('button.btn.small', {
      class: x === r ? 'primary' : (me.short[x] ?? 0) > 0.02 ? 'danger' : '',
      'aria-pressed': String(x === r),
      onclick: () => { ctx.ui.marketRes = x; ctx.rerender(); },
    }, RES_LETTERS[x], ' ', RESOURCE_INFO[x].name)));
  return h('div.exchange',
    h('div.small.muted', 'Resources'), pick(RESOURCES),
    h('div.small.muted', 'Weapons'), pick(ARMS),
    exSummary(ctx, r, book),
    tradeCard(ctx, r, book),
    bookCard(ctx, r, book),
    ordersCard(ctx, ex),
    tapeCard(ctx, r, book));
}

// Where we stand in this resource, and its price over time
function exSummary(ctx, r, book) {
  const s = ctx.state;
  const me = s.you;
  const info = RESOURCE_INFO[r];
  const dem = me.demand[r] ?? 0;
  const weeks = dem > 0 ? (me.stock[r] ?? 0) / dem : null;
  const short = (me.short[r] ?? 0) > 0.02;
  const bestAsk = book.asks.find((x) => !x.mine && !x.why);
  const bestBid = book.bids.find((x) => !x.mine && !x.why);
  const last = book.tape[0];
  if (isArms(r)) {
    const busy = inUse(me, r);
    return h('div.section',
      h('div.kpis.ex-kpis',
        h('div.kpi', h('span', 'List price'), h('b', idxText(r, info.each)), h('small', last ? `last sold for ${idxText(r, last.p)}` : 'no trades yet')),
        h('div.kpi', h('span', 'Best offer · bid'), h('b', `${bestAsk ? idxText(r, bestAsk.to) : '—'} · ${bestBid ? idxText(r, bestBid.to) : '—'}`), h('small', `to us, for one ${info.one}`)),
        h('div.kpi', h('span', 'Our forces'), h('b', Math.floor(me[r] ?? 0).toLocaleString('en-US')), h('small', busy > 0 ? `${have(me, r).toLocaleString('en-US')} free to sell` : 'all free to sell'))),
      h('p.small.muted', `Bought ${info.unit} come out of the seller's own forces and join ours when they arrive${NAVAL.includes(r) ? ', in port. Warships are only delivered by sea' : ''}. They can be seized or sunk on the way. Countries sell only a small part of theirs a year, none while at war, and never to a country they distrust or one fighting their ally.`));
  }
  return h('div.section',
    h('div.kpis.ex-kpis',
      h('div.kpi', h('span', 'World price'), h('b', { class: s.market.price[r] > 1.3 ? 'bad' : s.market.price[r] < 0.8 ? 'good' : '' }, Math.round(s.market.price[r] * 100)), h('small', last ? `last trade ${idxText(r, last.p)}` : 'no trades yet')),
      h('div.kpi', h('span', 'Best offer · bid'), h('b', `${bestAsk ? idxText(r, bestAsk.to) : '—'} · ${bestBid ? idxText(r, bestBid.to) : '—'}`), h('small', 'to us, as an index')),
      h('div.kpi', h('span', 'Our reserves'), h('b', { class: short ? 'bad' : weeks != null && weeks < 4 ? 'warn' : '' }, short ? `short ${Math.round(me.short[r] * 100)}%` : weeks == null ? fmtQty(r, me.stock[r] ?? 0) : `${weeks.toFixed(0)} wk`),
        h('small', `we make ${fmt(me.prod[r])}, need ${fmt(dem)} ${info.unit}`))),
    moveLine(s, r, book),
    priceChart(s.market.history[r], book.exHist, RES_COLORS[r], info.name));
}

// Why the world price moved this week, in a few words
export const MOVE_WHY = {
  buying: 'heavy buying on the exchange',
  dumping: 'selling and dumping on the exchange',
  straits: 'closed straits, blockades and tolls',
  short: 'demand outstrips supply',
  recovering: 'buyers coming back after a fall',
  easing: 'easing back as supply catches up',
  glut: 'more on offer than the world wants',
  steady: 'supply and demand in balance',
};

// This week's move and why, and any campaign that has been pushing the price one way
function moveLine(s, r, book) {
  const m = book.move;
  if (!m) return null;
  const pct = Math.round(m.pct * 1000) / 10;
  const ex = Math.round(m.ex * 1000) / 10;
  const head = m.why === 'steady' ? 'Steady this week' : `${pct > 0 ? 'Up' : 'Down'} ${Math.abs(pct)}% this week`;
  const side = m.why !== 'buying' && m.why !== 'dumping' && Math.abs(ex) >= 0.5 ? `; buying and selling on the exchange ${ex > 0 ? 'pushed it up' : 'pushed it down'} ${Math.abs(ex)}%` : '';
  const d = book.drive;
  const who = d ? (d.mine ? (d.by === s.me ? 'us' : 'us and others') : d.by ? nationName(s, d.by) : d.dir > 0 ? 'an unknown buyer or many' : 'an unknown seller or many') : null;
  return h('div.ex-move', { class: m.why === 'buying' || m.why === 'short' || m.why === 'straits' ? 'up' : m.why === 'dumping' || m.why === 'glut' ? 'down' : '' },
    h('b', head), `: ${MOVE_WHY[m.why] ?? m.why}${side}.`,
    d && Math.abs(d.pct) >= 3 ? h('span.ex-drive', ` ${d.dir > 0 ? 'Driven up' : 'Driven down'} ${Math.abs(d.pct)}% since week ${d.since} by ${who}.`) : null);
}

// The world price over the last year, with the exchange's push each week as bars under it (up: buying; down:
// selling)
function priceChart(history, push, color, name) {
  const span = 52;
  const vals = (history ?? []).slice(-span);
  const bars = (push ?? []).slice(-vals.length);
  const el = svg('svg', { class: 'ex-price-chart', viewBox: '0 0 200 64', preserveAspectRatio: 'none', role: 'img', 'aria-label': `${name}: world price over the last year` });
  if (vals.length < 2) return h('div.ex-chart', el, h('div.ex-chart-legend.small.faint', 'The price history starts after the first week.'));
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const range = hi - lo || 0.01;
  const x = (i) => (i / (vals.length - 1)) * 200;
  const y = (v) => 42 - ((v - lo) / range) * 38;
  el.append(svg('polyline', { points: vals.map((v, i) => `${x(i)},${y(v)}`).join(' '), fill: 'none', stroke: color, 'stroke-width': 1.8, 'vector-effect': 'non-scaling-stroke' }));
  // The exchange's push, around a line at 56
  const most = Math.max(0.02, ...bars.map((b) => Math.abs(b)));
  el.append(svg('line', { x1: 0, x2: 200, y1: 56, y2: 56, class: 'ex-chart-zero', 'vector-effect': 'non-scaling-stroke' }));
  const off = vals.length - bars.length;
  bars.forEach((b, i) => {
    if (Math.abs(b) < 0.001) return;
    const hgt = (Math.abs(b) / most) * 7;
    el.append(svg('rect', { x: x(i + off) - 0.8, width: 1.6, y: b > 0 ? 56 - hgt : 56, height: hgt, class: b > 0 ? 'ex-push-up' : 'ex-push-down' }));
  });
  const idx = (v) => Math.round(v * 100);
  return h('div.ex-chart', { title: `${name}: world price over the last year; the bars below show how much buying (up) or selling (down) on the exchange pushed it each week` }, el,
    h('div.ex-chart-legend.small.faint', `${vals.length} weeks: from ${idx(vals[0])} to ${idx(vals.at(-1))} · low ${idx(lo)} · high ${idx(hi)}`, h('span', ' · bars: the exchange\'s push')));
}

// What a trade at once would come to, from the best orders in the book that we can take. Buying, `limit` is the most
// we pay a unit; selling, the least we take.
function quote(ctx, r, book, side, qty, { quiet, covert, limit = null }) {
  const ex = ctx.state.market.exchange;
  const rows = (side === 'buy' ? book.asks : book.bids).filter((x) => !x.mine && !x.why && x.route && (!x.covert || covert)
    && (limit == null || (side === 'buy' ? x.to <= limit * 1.000001 : x.to >= limit * 0.999999)));
  let left = qty;
  const fills = [];
  for (const x of rows) {
    if (left <= 1e-6) break;
    const q = Math.min(left, x.qty);
    fills.push({ x, q });
    left -= q;
  }
  const fee = (x) => (quiet && !x.covert && !x.shunned ? ex.fee : 0);
  const value = fills.reduce((n, f) => n + f.q * f.x.to * (side === 'buy' ? 1 + fee(f.x) : 1 - fee(f.x)), 0);
  const filled = qty - Math.max(0, left);
  // The average price before any fee for anonymity
  const avg = filled > 0 ? fills.reduce((n, f) => n + f.q * f.x.to, 0) / filled : null;
  return { fills, filled, left: Math.max(0, left), value, avg, worst: fills.at(-1)?.x.to ?? null };
}

const whoList = (s, fills) => {
  const names = [...new Set(fills.map((f) => (f.x.by ? nationName(s, f.x.by) : 'anonymous')))];
  return names.length > 3 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : names.join(', ');
};

// The trading form: buy or sell, now or at our price
function tradeCard(ctx, r, book) {
  const s = ctx.state;
  const me = s.you;
  const ex = s.market.exchange;
  const info = RESOURCE_INFO[r];
  const dem = me.demand[r] ?? 0;
  const arms = isArms(r);
  const worldIdx = Math.round(worldPrice(s, r) * 100);
  const d = ctx.draft('exchange', () => ({ side: 'buy', how: 'now', amount: arms ? info.lot : 4, idx: worldIdx, res: r, quiet: false, covert: false, weeks: 0 }));
  if (d.res !== r) Object.assign(d, { res: r, idx: worldIdx, amount: arms ? info.lot : dem > 0 ? 4 : 1 });
  const byWeeks = dem > 0;
  const qtyOf = () => (arms ? Math.floor(Math.max(0, Number(d.amount) || 0)) : Math.max(0, Number(d.amount) || 0) * (byWeeks ? dem : 1));
  const listed = ex.orders.filter((o) => o.side === 'ask' && o.res === r).reduce((n, o) => n + o.qty, 0);
  const free = Math.max(0, have(me, r) - listed);
  const note = h('div.ex-note');
  const amountHint = h('div.small.muted');
  const amount = h('input', { type: 'number', min: 0, step: arms ? 1 : byWeeks ? 0.5 : 0.1, value: d.amount, inputmode: 'decimal', 'aria-label': 'Amount' });
  const idx = h('input', { type: 'number', min: Math.ceil(worldIdx * 0.1), max: Math.floor(worldIdx * 5), step: 1, value: d.idx, inputmode: 'decimal', 'aria-label': 'Price index' });
  const idxHint = h('span.small.muted');
  const go = h('button.btn.primary');
  const alt = h('button.btn');

  const update = () => {
    d.amount = Number(amount.value) || 0;
    d.idx = Math.round(Number(idx.value) || worldIdx);
    const qty = qtyOf();
    amountHint.textContent = qty > 0
      ? `${fmtQty(r, qty)}. ${d.side === 'sell' ? `${arms ? 'Free to sell' : 'In reserve'}: ${fmtQty(r, have(me, r))}${listed > 0 ? `, ${fmtQty(r, listed)} of it already on offer` : ''}.` : `Treasury ${money(me.treasury)}.`}`
      : 'Pick an amount.';
    const diff = d.idx - worldIdx;
    const base = arms ? 'the list price' : 'the world price';
    idxHint.textContent = `${diff === 0 ? base : `${diff > 0 ? '+' : '−'}${Math.round(Math.abs(diff) / worldIdx * 100)}% on ${base}`}${arms ? `: ${idxText(r, priceOf(r, d.idx))} each` : ''}`;
    note.className = 'ex-note';
    go.disabled = !(qty > 0);
    if (!(qty > 0)) { note.textContent = ''; return; }
    if (d.how === 'now') {
      if (d.side === 'buy') {
        const q = quote(ctx, r, book, 'buy', qty, d);
        go.textContent = 'Buy now…';
        if (!q.filled) { note.classList.add('bad'); note.textContent = 'Nobody in the book will sell to us right now. Place a bid at your price and wait for sellers.'; go.disabled = true; return; }
        note.textContent = `${q.left > 1e-6 ? `Only ${fmtQty(r, q.filled)} on offer to us now. ` : ''}${fmtQty(r, q.filled)} for about ${money(q.value)} (average price ${idxText(r, q.avg)}), from ${whoList(s, q.fills)}.`;
        if (q.value > me.treasury) { note.classList.add('bad'); note.textContent += ` The treasury has ${money(me.treasury)}.`; }
      } else if (arms) {
        const n = Math.min(qty, have(me, r));
        const q = quote(ctx, r, book, 'sell', n, d);
        go.textContent = 'Sell now…';
        if (!(n > 0)) { note.classList.add('bad'); note.textContent = `We have no ${info.unit} free to sell${busyNote(r)}.`; go.disabled = true; return; }
        if (!q.filled) { note.classList.add('bad'); note.textContent = 'Nobody is bidding for them right now. Offer them at our price and wait for a buyer.'; go.disabled = true; return; }
        note.textContent = `${fmtQty(r, q.filled)} to bidders (${whoList(s, q.fills)}) for about ${money(q.value)}, paid on delivery.${q.left > 1e-6 ? ' Nobody is bidding for the rest.' : ''}`;
      } else {
        const q = quote(ctx, r, book, 'sell', Math.min(qty, me.stock[r] ?? 0), { ...d, limit: priceOf(r, s.market.price[r] * 100 * ex.worldBid) });
        const rest = Math.max(0, Math.min(qty, me.stock[r] ?? 0) - q.filled);
        const worldGets = rest * priceOf(r, s.market.price[r] * 100) * ex.worldBid;
        go.textContent = 'Sell now…';
        if (!((me.stock[r] ?? 0) > 0)) { note.classList.add('bad'); note.textContent = 'We have none in reserve to sell.'; go.disabled = true; return; }
        note.textContent = `${q.filled > 0 ? `${fmtQty(r, q.filled)} to bidders (${whoList(s, q.fills)}) for about ${money(q.value)}, paid on delivery` : 'No bid beats the world market'}${rest > 1e-6 ? `${q.filled > 0 ? '; ' : ': '}${fmtQty(r, rest)} to the world market for ${money(worldGets)} at once (${Math.round(ex.worldBid * 100)}% of the price)` : ''}.`;
        if (qty > (me.stock[r] ?? 0) + 1e-6) note.textContent += ` We only have ${fmtQty(r, me.stock[r] ?? 0)}.`;
      }
      return;
    }
    // At our price: what trades at once, and what waits in the book
    const price = priceOf(r, d.idx);
    const q = quote(ctx, r, book, d.side, qty, { ...d, limit: price });
    go.textContent = d.side === 'buy' ? 'Place bid' : 'Offer to sell';
    const now = q.filled > 1e-6 ? `${fmtQty(r, q.filled)} trades at once with ${whoList(s, q.fills)}; ` : '';
    const rest = q.filled > 1e-6 ? (q.left > 1e-6 ? `the other ${fmtQty(r, q.left)} waits in the book.` : 'none waits.') : 'Nothing in the book crosses it now: it waits until someone takes it.';
    if (d.side === 'buy') {
      const held = qty * price * (1 + (d.quiet ? ex.fee : 0));
      note.textContent = `${now}${rest} Holds ${money(held)} from the treasury until it fills; cancel it to get back what is left.`;
      if (held > me.treasury) { note.classList.add('bad'); note.textContent = `Holding that bid takes ${money(held)}; the treasury has ${money(me.treasury)}.`; go.disabled = true; }
    } else {
      note.textContent = `${now}${rest} Paid on delivery${d.quiet ? `, less ${Math.round(ex.fee * 100)}% for selling anonymously` : ''}.`;
      if (qty > free + 1e-6) { note.classList.add('bad'); note.textContent = arms ? `We have ${free > 0 ? `only ${fmtQty(r, free)}` : `no ${info.unit}`} free to sell${busyNote(r)}.` : free > 1e-6 ? `We have only ${fmtQty(r, free)} in reserve that is not already on offer.` : 'Nothing in reserve to offer.'; go.disabled = true; }
    }
  };
  amount.addEventListener('input', update);
  idx.addEventListener('input', update);

  const seg = (key, options) => h('div.seg', options.map(([v, label, title]) => h('button', {
    type: 'button', title, 'aria-pressed': String(d[key] === v), onclick: () => { d[key] = v; ctx.rerender(); },
  }, label)));
  const step = (n) => h('button.btn.small.ghost', { type: 'button', onclick: () => { idx.value = Math.max(1, Math.round(Number(idx.value) || worldIdx) + n); update(); } }, n > 0 ? `+${n}` : `−${-n}`);
  const presets = d.side === 'buy'
    ? (byWeeks ? [1, 4, 8, 13].map((w) => [w, `${w} wk`]) : [])
    : arms ? [[0.1, 'A tenth'], [0.5, 'Half'], [1, 'All free']].map(([f, label]) => [Math.floor(free * f), label]).filter(([v]) => v > 0)
    : [[0.25, 'A quarter'], [0.5, 'Half'], [1, 'All spare']].map(([f, label]) => [Math.max(0, (byWeeks ? (free - dem * 6) / dem : free - dem * 6)) * f, label]).filter(([v]) => v > 0);

  go.addEventListener('click', () => submit(ctx, r, book, d, qtyOf()));
  const covertBox = h('input', { type: 'checkbox', checked: d.covert, onchange: (e) => { d.covert = e.target.checked; update(); } });
  const sanctioned = (book.asks.concat(book.bids)).some((x) => x.covert);
  const card = h('div.section.ex-trade',
    h('div.row.gap.wrap', seg('side', [['buy', 'Buy'], ['sell', 'Sell']]), seg('how', [['now', 'Now', 'At once, from the best orders in the book'], ['order', 'At my price', 'Post an order: it trades with whatever it crosses, and waits in the book for the rest']])),
    h('div.ex-form',
      h('label.field', h('span', byWeeks ? 'Weeks of our need' : arms ? 'How many' : `Amount (units of ${info.unit}·week)`), h('div.row.gap', amount, presets.map(([v, label]) => h('button.btn.small.ghost', { type: 'button', onclick: () => { amount.value = Math.round(v * 10) / 10; update(); } }, label)))),
      amountHint,
      d.how === 'order' ? h('label.field', h('span', arms ? 'Price (list price = ' : 'Price (world price = ', String(worldIdx), ')'),
        h('div.row.gap', step(-5), step(-1), idx, step(1), step(5), h('button.btn.small.ghost', { type: 'button', onclick: () => { idx.value = worldIdx; update(); } }, arms ? 'List' : 'World'), idxHint)) : null,
      h('div.row.gap.wrap', { style: { marginTop: '8px' } },
        h('div.seg.ex-privacy', [[false, 'Public', 'Our name is in the book and on the record; our cargoes fly our flag'], [true, `Private (+${Math.round(ex.fee * 100)}%)`, 'Anonymous in the book and on the record; cargoes sail unflagged and secret']].map(([v, label, title]) => h('button', {
          type: 'button', title, 'aria-pressed': String(d.quiet === v), onclick: () => { d.quiet = v; ctx.rerender(); },
        }, label))),
        d.how === 'order' ? h('label.row.gap.small', h('span.muted', 'Lasts'), h('select', { onchange: (e) => { d.weeks = Number(e.target.value); } }, EXPIRY.map(([v, label]) => h('option', { value: v, selected: d.weeks === v }, label)))) : null),
      h('p.small.muted', d.quiet
        ? `Private: we show as "anonymous" in the book and on the record, and the cargo sails unflagged, seen only by the two countries, spies inside either, spy satellites and warships that come very close. It costs ${Math.round(ex.fee * 100)}% (on top when buying, off the price when selling).`
        : 'Public: our name shows in the book and on the record, and the cargo flies our flag.'),
      sanctioned || d.covert ? h('label.row.gap.small', { style: { cursor: 'pointer' } }, covertBox, h('span', h('b', 'Also deal around sanctions'), h('span.muted', ' through intermediaries: about 35% dearer, always secret, and the cargo can be exposed and seized.'))) : null,
      note,
      h('div.actions', go, arms || (d.side === 'sell' && d.how === 'order') ? null : alt)));
  // The world market: the buyer of last resort
  if (d.side === 'sell') {
    alt.textContent = `Sell to the world market (${Math.round(ex.worldBid * 100)}%)`;
    alt.title = 'At once, for cash, at 8% under the world price';
    alt.addEventListener('click', () => sellDialog(ctx, r, Math.min(qtyOf(), me.stock[r] ?? 0)));
  } else {
    alt.textContent = 'Who sells it?';
    alt.className = 'btn ghost';
    alt.addEventListener('click', () => ctx.mapMode('resources', r));
  }
  update();
  return card;
}

// Why some of our weapons can't be sold
const busyNote = (r) => (r === 'tanks' ? ' (those with an army stay with it)' : r === 'aircraft' ? ' (those on campaigns are busy)' : NAVAL.includes(r) ? ' (ships in a fleet stay with it: send some back to port from its card first)' : '');

async function submit(ctx, r, book, d, qty) {
  const s = ctx.state;
  const ex = s.market.exchange;
  const info = RESOURCE_INFO[r];
  const what = info.name.toLowerCase();
  if (d.how === 'order') {
    const locked = d.side === 'buy' ? qty * priceOf(r, d.idx) : 0;
    if (!(await confirmBox(`${d.side === 'buy' ? 'Place bid' : 'Place offer'} for ${what}?`, h('div.stack',
      h('p', `${lotText(r, qty)} at ${isArms(r) ? `${idxText(r, priceOf(r, d.idx))} each` : `index ${d.idx}`}.`),
      d.side === 'buy' ? h('p', `Up to ${money(locked)} will be held from reserves until the bid fills or is cancelled.`) : h('p', `Up to ${fmtQty(r, qty)} will be committed from ${isArms(r) ? 'our forces' : 'current reserves'}.`),
      h('p.small.muted', 'The order enters the public book unless you chose private. Any crossing quantity trades immediately; the remainder waits under Our orders.')), { ok: d.side === 'buy' ? 'Place bid' : 'Place offer' }))) return;
    const err = await ctx.send({ type: 'marketOrder', side: d.side === 'buy' ? 'bid' : 'ask', res: r, qty, price: priceOf(r, d.idx), private: d.quiet, covert: d.covert, weeks: d.weeks });
    if (!err) ctx.toast(`${d.side === 'buy' ? 'Bid' : 'Offer'} placed: ${lotText(r, qty)} at ${isArms(r) ? `${idxText(r, priceOf(r, d.idx))} each` : d.idx}${d.quiet ? ', anonymously' : ''}. Anything that crossed has traded; the rest waits under Our orders.`, 'good');
    return;
  }
  if (d.side === 'buy') {
    const q = quote(ctx, r, book, 'buy', qty, d);
    if (!q.filled) return;
    const ok = await confirmBox(`Buy ${what} now?`, h('div.stack',
      h('p', `${lotText(r, q.filled)} for about ${money(q.value)}, an average price of ${idxText(r, q.avg)} (${isArms(r) ? `list price ${idxText(r, info.each)}` : `world ${Math.round(s.market.price[r] * 100)}`}).`),
      h('ul.small.ex-fills', q.fills.map((f) => h('li', f.x.by ? [flag(f.x.by), ' ', nationName(s, f.x.by)] : 'Anonymous seller', ` · ${fmtQty(r, f.q)} at ${idxText(r, f.x.to)} · ${routeText(s, f.x.route)}${f.x.covert ? ' · through intermediaries' : f.x.shunned ? ' · through middlemen' : ''}`))),
      h('p.small.muted', `Paid now and held until each cargo arrives; refunded if one is stopped on the way.${d.quiet ? ' Bought privately: the cargoes sail unflagged.' : ''}`)), { ok: 'Buy' });
    if (!ok) return;
    const err = await ctx.send({ type: 'marketNow', side: 'buy', res: r, qty: q.filled, private: d.quiet, covert: d.covert, limit: q.worst * 1.0001 });
    if (!err) ctx.toast(`Bought ${lotText(r, q.filled)}. Track it under Shipping.`, 'good');
    return;
  }
  const arms = isArms(r);
  const ours = Math.min(qty, have(s.you, r));
  const q = quote(ctx, r, book, 'sell', ours, arms ? d : { ...d, limit: priceOf(r, s.market.price[r] * 100 * ex.worldBid) });
  const rest = arms ? 0 : Math.max(0, ours - q.filled);
  const selling = arms ? q.filled : ours;
  if (!(selling > 0)) return;
  const ok = await confirmBox(`Sell ${what} now?`, h('div.stack',
    q.filled > 0 ? h('ul.small.ex-fills', q.fills.map((f) => h('li', f.x.by ? [flag(f.x.by), ' ', nationName(s, f.x.by)] : 'Anonymous buyer', ` · ${fmtQty(r, f.q)} at ${idxText(r, f.x.to)} · paid on delivery`))) : null,
    rest > 1e-6 ? h('p', `${fmtQty(r, rest)} to the world market for ${money(rest * priceOf(r, s.market.price[r] * 100) * ex.worldBid)} at once.`) : null), { ok: 'Sell' });
  if (!ok) return;
  const err = await ctx.send({ type: 'marketNow', side: 'sell', res: r, qty: selling, private: d.quiet, covert: d.covert });
  if (!err) ctx.toast(`Sold ${lotText(r, selling)}.`, 'good');
}

// The order book as it stands for us: who sells, who buys, at what price to us
function bookCard(ctx, r, book) {
  const s = ctx.state;
  const [askDepth, bidDepth] = book.depth;
  const row = (x, side) => {
    const who = x.by ? h('span.ex-who', flag(x.by), h('span.name', nationName(s, x.by))) : h('span.ex-who', h('span.ex-anon', { 'aria-hidden': 'true' }, '?'), h('span.name', 'Anonymous'));
    const chips = [
      x.mine ? h('span.chip.accent', 'ours') : null,
      x.private ? h('span.chip', { title: 'A private order: anonymous, and its cargoes sail unflagged' }, 'private') : null,
      x.covert ? h('span.chip.warn', { title: 'Around sanctions, through intermediaries: dearer, secret, and it can be exposed' }, 'intermediaries') : x.shunned ? h('span.chip.warn', { title: 'Its government won\'t be seen dealing with us: through middlemen, dearer and off the books' }, 'middlemen') : null,
    ];
    const price = x.to ?? x.price;
    return h('div.ex-row', { class: x.why ? 'off' : x.mine ? 'mine' : '' },
      h('div.ex-main', h('div.ex-line', who, chips), h('div.meta', fmtQty(r, x.qty), x.why ? ` · ${x.why}` : x.route ? ` · ${routeText(s, x.route)}` : '')),
      h('div.ex-price', { title: x.to != null && x.to !== x.price ? `${side === 'ask' ? 'Costs us' : 'Pays us'} ${idxText(r, x.to)}; its own price is ${idxText(r, x.price)}` : null }, idxText(r, price)),
      x.mine ? h('button.btn.small.ghost', { onclick: () => cancel(ctx, x.id) }, 'Cancel')
        : x.why ? h('span')
          : h('button.btn.small', { class: side === 'ask' ? 'primary' : '', onclick: () => takeDialog(ctx, r, x, side) }, side === 'ask' ? 'Buy…' : 'Sell…'));
  };
  const col = (title, side, rows, depth, empty) => h('div.ex-col',
    h('div.ex-col-head', h('b', title), h('span.small.muted', depth > 0 ? `${fmtQty(r, depth)} in all` : '')),
    rows.length ? rows.map((x) => row(x, side)) : h('div.empty.small', empty));
  return h('div.section',
    h('h3', 'Order book'),
    h('p.small.muted', isArms(r) ? 'Prices for one, as they stand for us' : `Prices as an index (world price = ${Math.round(s.market.price[r] * 100)}), as they stand for us`, ': sanctions, middlemen and a seller\'s dislike of us all add to them. Crossing orders trade at once, at the older order\'s price; every trade ships as a cargo, paid on delivery.'),
    h('div.ex-book',
      col('Selling to us', 'ask', book.asks, askDepth, noSellers(s)),
      col('Buying from us', 'bid', book.bids, bidDepth, 'Nobody is bidding.')));
}

// Take one order: buy from an ask, or sell into a bid
function takeDialog(ctx, r, x, side) {
  const s = ctx.state;
  const me = s.you;
  const ex = s.market.exchange;
  const info = RESOURCE_INFO[r];
  const dem = me.demand[r] ?? 0;
  const max = side === 'ask' ? x.qty : Math.min(x.qty, have(me, r));
  const arms = isArms(r);
  if (!(max > 0)) return ctx.hint(arms ? `We have no ${info.unit} free to sell${busyNote(r)}.` : 'We have none in reserve to sell.', 'bad');
  const f = arms
    ? numberField('How many', { value: Math.min(max, info.lot), min: 1, max, step: 1 })
    : dem > 0
    ? numberField('Weeks of our need', { value: Math.min(4, Math.floor((max / dem) * 10) / 10), min: 0.1, max: Math.floor((max / dem) * 10) / 10, step: 0.5 })
    : numberField(`Amount (units of ${info.unit}·week)`, { value: Math.min(max, 1), min: 0.01, max, step: 0.1 });
  const qtyOf = () => Math.min(max, arms ? Math.floor(Math.max(0, Number(f.input.value) || 0)) : Math.max(0, Number(f.input.value) || 0) * (dem > 0 ? dem : 1));
  const forced = x.covert || x.shunned;
  const quiet = h('input', { type: 'checkbox' });
  const note = h('p.small');
  const update = () => {
    const q = qtyOf();
    const fee = quiet.checked && !forced ? ex.fee : 0;
    const value = q * x.to * (side === 'ask' ? 1 + fee : 1 - fee);
    note.className = side === 'ask' && value > me.treasury ? 'small bad' : 'small muted';
    note.textContent = side === 'ask'
      ? `${fmtQty(r, q)} for ${money(value)} (treasury ${money(me.treasury)}), held until it arrives ${routeText(s, x.route)}.`
      : `${fmtQty(r, q)} for ${money(value)}, paid on delivery (${routeText(s, x.route)}).`;
  };
  f.input.addEventListener('input', update);
  quiet.addEventListener('change', update);
  update();
  const who = x.by ? nationName(s, x.by) : `an anonymous ${side === 'ask' ? 'seller' : 'buyer'}`;
  modal({
    title: `${side === 'ask' ? 'Buy' : 'Sell'} ${info.name.toLowerCase()} ${side === 'ask' ? 'from' : 'to'} ${who}`,
    body: h('div.stack', f.el, note,
      forced ? h('div.warning', x.covert ? 'This goes around sanctions, through intermediaries: it is secret, dearer, and if it is exposed the cargo is seized and the world will know.' : 'Through middlemen: dearer, and off the books.')
        : h('label.row.gap', { style: { alignItems: 'flex-start', cursor: 'pointer' } }, quiet,
          h('span', h('b', `Privately (${side === 'ask' ? `${Math.round(ex.fee * 100)}% dearer` : `${Math.round(ex.fee * 100)}% less`})`), h('span.muted.small', { style: { display: 'block' } }, 'Off the books, on unflagged ships: hidden from everyone but the other side, spies inside either country, spy satellites, and warships that come very close.')))),
    actions: [{ label: 'Cancel', kind: 'ghost' }, {
      label: side === 'ask' ? (x.covert ? 'Buy quietly' : 'Buy') : 'Sell', kind: 'primary', onClick: async () => {
        const cmd = side === 'ask'
          ? { type: 'marketBuy', res: r, qty: qtyOf(), order: x.id, covert: x.covert, private: quiet.checked }
          : { type: 'marketNow', side: 'sell', res: r, qty: qtyOf(), order: x.id, covert: x.covert, private: quiet.checked };
        const err = await ctx.send(cmd);
        if (err) return false;
        ctx.toast(`${side === 'ask' ? 'Bought' : 'Sold'} ${lotText(r, qtyOf())}. Track it under Shipping.`, 'good');
        return true;
      },
    }],
  });
}

async function cancel(ctx, id) {
  const err = await ctx.send({ type: 'marketCancel', id });
  if (!err) ctx.toast('Order cancelled. Any money it held is back in the treasury.', 'info');
}

// Our open orders, in every resource
function ordersCard(ctx, ex) {
  const s = ctx.state;
  const list = [...ex.orders].sort((a, b) => GOODS.indexOf(a.res) - GOODS.indexOf(b.res) || a.week - b.week);
  return h('div.section',
    h('h3', `Our orders${list.length ? ` (${list.length} of ${ex.limit})` : ''}`),
    list.length ? h('div.list', list.map((o) => h('div.item',
      h('div.item-head', resDot(o.res), h('span.name', `${o.side === 'bid' ? 'Buying' : 'Selling'} ${RESOURCE_INFO[o.res].name.toLowerCase()}`),
        o.private ? h('span.chip', 'private') : h('span.chip.good', 'public'), o.covert ? h('span.chip.warn', 'around sanctions') : null,
        h('span.mono', { title: isArms(o.res) ? 'Price for one' : 'Price as an index (world price = 100 in 2025)' }, idxText(o.res, o.price))),
      h('div.meta', `${fmtQty(o.res, o.qty)} left · ${o.expires == null ? 'until cancelled' : o.expires - s.week <= 1 ? 'lapses this week' : `lapses in ${o.expires - s.week} weeks`}${o.escrow != null ? ` · holds ${money(o.escrow)}` : ''}${o.side === 'ask' && have(s.you, o.res) < o.qty ? ' · more than we have free: only what we have can sell' : ''}`),
      h('div.actions', h('button.btn.small.ghost', { onclick: () => cancel(ctx, o.id) }, 'Cancel')))))
      : h('div.empty', 'No open orders. Buy or sell "At my price" to post one.'));
}

// The latest public trades in this resource
function tapeCard(ctx, r, book) {
  const s = ctx.state;
  if (!book.tape.length) return null;
  const who = (id, kind) => (id ? nationName(s, id) : `anonymous ${kind}`);
  return h('div.section',
    h('h3', 'Latest trades'),
    h('div.ex-tape', book.tape.map((x) => h('div.ex-tape-row',
      h('span.muted', `wk ${x.w}`), h('span', `${who(x.seller, 'seller')} → ${who(x.buyer, 'buyer')}`), h('span.muted', fmtQty(r, x.q)), h('span.mono', idxText(r, x.p))))),
    h('p.small.faint', 'Only public sides are named. Trade around sanctions is on no record.'));
}

function sellDialog(ctx, r, qty) {
  const s = ctx.state;
  const me = s.you;
  const info = RESOURCE_INFO[r];
  const have = me.stock[r] ?? 0;
  if (!(have > 0)) return ctx.hint('We have none in reserve to sell.', 'bad');
  const f = numberField('Amount to sell (units)', { value: Math.round(Math.min(have, qty > 0 ? qty : have / 2) * 100) / 100, min: 0.01, max: have, step: 0.1 });
  const note = h('p.small.muted');
  const update = () => { note.textContent = `${fmtQty(r, Number(f.input.value))} for about ${money(Number(f.input.value) * unitBase(r) * s.market.price[r] * s.market.exchange.worldBid)}, paid at once.`; };
  f.input.addEventListener('input', update);
  update();
  modal({
    title: `Sell ${info.name.toLowerCase()} to the world market`,
    body: h('div.stack', f.el, note, h('p.small.muted', 'The world market buys anything at once, for cash, at 8% under the price. A bid in the book may pay more: try Sell now.')),
    actions: [{ label: 'Cancel', kind: 'ghost' }, { label: 'Sell', kind: 'primary', onClick: async () => !(await ctx.send({ type: 'marketSell', res: r, qty: Number(f.input.value) })) || false }],
  });
}

// Why the list is empty: most often, the world has turned against us
function noSellers(s) {
  const others = Object.values(s.countries).filter((c) => c.id !== s.me && !c.human);
  const refuse = others.filter((c) => (s.rel?.[c.id] ?? 0) < SHUN_BELOW_REFUSE).length;
  if (others.length && refuse >= others.length / 2) return `Nobody will sell to us: ${refuse} countries think so badly of us (relations below ${SHUN_BELOW_REFUSE}) that they refuse to trade at all. Make peace, send aid or sign treaties to win some back.`;
  return 'Nobody has any to spare right now.';
}

/* ---------- Trade summary ---------- */

// Where trade money comes from and goes: [label, income key, spending key] in each week of our ledger (trade.js)
const LEDGER_ROWS = [
  ['Exchange', 'exSell', 'exBuy', 'Sales are paid when the cargo is delivered; purchases when they are made'],
  ['World market', 'world', 'worldBuy', 'Sold to the world market at once, and reserves bought from it'],
  ['Agreements', 'dealIn', 'dealOut', 'Paid on delivery, under each agreement\'s terms'],
  ['Strait tolls', 'tollIn', 'tollOut', 'Tolls on cargoes through a strait'],
  ['Pipeline transit fees', 'pipeIn', 'pipeOut', 'Fees for pipelines crossing other countries'],
  ['Refunds', 'refund', null, 'What came back when a cargo we paid for was stopped on the way'],
];
const SUMMARY_WEEKS = 12;

function summary(ctx) {
  const s = ctx.state;
  const me = s.you;
  const ex = s.market.exchange;
  if (!me || !ex) return h('div.empty', 'The trade summary is kept for leaders of a country.');
  const L = me.ledger ?? { weeks: [], lost: [] };
  const recent = L.weeks.filter((e) => e.w > s.week - SUMMARY_WEEKS);
  const now = L.weeks.find((e) => e.w === s.week) ?? {};
  const sum = (list, key) => (key ? list.reduce((n, e) => n + (e[key] ?? 0), 0) : 0);
  const totals = (list) => LEDGER_ROWS.reduce((t, [, inc, out]) => ({ in: t.in + sum(list, inc), out: t.out + sum(list, out) }), { in: 0, out: 0 });
  const week = totals([now]);
  const all = totals(recent);
  const held = ex.orders.reduce((n, o) => n + (o.escrow ?? 0), 0);
  const signed = (v) => (Math.abs(v) < 0.0005 ? '$0' : `${v > 0 ? '+' : ''}${money(v)}`);
  const cell = (v, kind) => h('td.num', { class: v > 0.0005 ? kind : 'faint' }, v > 0.0005 ? money(v) : '—');
  return h('div.trade-summary',
    h('div.kpis',
      h('div.kpi', h('span', 'This week'), h('b', { class: week.in - week.out >= 0 ? 'good' : 'bad' }, signed(week.in - week.out)), h('small', `${money(week.in)} in · ${money(week.out)} out`)),
      h('div.kpi', h('span', `Last ${SUMMARY_WEEKS} weeks`), h('b', { class: all.in - all.out >= 0 ? 'good' : 'bad' }, signed(all.in - all.out)), h('small', `${money(all.in)} in · ${money(all.out)} out`)),
      h('div.kpi', h('span', 'Open orders'), h('b', String(ex.orders.length)), h('small', held > 0 ? `${money(held)} held for bids` : 'no money held'))),
    ledgerBars(s, L.weeks),
    h('div.section',
      h('h3', 'Income and spending'),
      h('table.tbl.ledger-tbl',
        h('thead', h('tr', h('th', ''), h('th.num', 'This week in'), h('th.num', 'out'), h('th.num', `${SUMMARY_WEEKS} wk in`), h('th.num', 'out'))),
        h('tbody', LEDGER_ROWS.map(([label, inc, out, title]) => h('tr', { title },
          h('td', label), cell(sum([now], inc), 'good'), cell(sum([now], out), 'bad'), cell(sum(recent, inc), 'good'), cell(sum(recent, out), 'bad'))))),
      h('p.small.faint', 'Freight a seller pays to ship its agreements\' convoys is not counted here (see each agreement in Economy → Trade).')),
    cargoesCard(ctx, L),
    resourcesCard(ctx, recent),
    ordersCard(ctx, ex));
}

// Net trade money, week by week: income up, spending down
function ledgerBars(s, weeks) {
  const list = [];
  for (let w = s.week - SUMMARY_WEEKS + 1; w <= s.week; w++) {
    const e = weeks.find((x) => x.w === w) ?? {};
    let inc = 0;
    let out = 0;
    for (const [, a, b] of LEDGER_ROWS) { inc += e[a] ?? 0; out += b ? e[b] ?? 0 : 0; }
    list.push({ w, inc, out });
  }
  const most = Math.max(0.001, ...list.map((x) => Math.max(x.inc, x.out)));
  if (!list.some((x) => x.inc > 0 || x.out > 0)) return h('p.small.muted', { style: { marginTop: '8px' } }, 'No trade yet in the last few weeks. Buy or sell on the Exchange, or agree a resource deal.');
  const el = svg('svg', { class: 'ledger-bars', viewBox: `0 0 ${SUMMARY_WEEKS * 10} 50`, preserveAspectRatio: 'none', role: 'img', 'aria-label': 'Trade income and spending, week by week' });
  el.append(svg('line', { x1: 0, x2: SUMMARY_WEEKS * 10, y1: 25, y2: 25, class: 'ex-chart-zero', 'vector-effect': 'non-scaling-stroke' }));
  list.forEach((x, i) => {
    const up = (x.inc / most) * 23;
    const down = (x.out / most) * 23;
    if (up > 0) el.append(svg('rect', { x: i * 10 + 2, width: 6, y: 25 - up, height: up, class: 'ex-bar-up' }, svg('title', {}, `Week ${x.w}: ${money(x.inc)} in`)));
    if (down > 0) el.append(svg('rect', { x: i * 10 + 2, width: 6, y: 25, height: down, class: 'ex-bar-down' }, svg('title', {}, `Week ${x.w}: ${money(x.out)} out`)));
  });
  return h('div.ex-chart', el, h('div.ex-chart-legend.small.faint', `The last ${SUMMARY_WEEKS} weeks: income above the line, spending below (largest ${money(most)})`));
}

// Cargoes coming in soon, ours on their way out, and those late, lost or seized
function cargoesCard(ctx, L) {
  const s = ctx.state;
  const all = (s.shipments ?? []).filter((x) => x.buyer === s.me || x.seller === s.me);
  const coming = all.filter((x) => x.buyer === s.me).sort((a, b) => a.left - b.left);
  const going = all.filter((x) => x.seller === s.me);
  const late = all.filter((x) => x.late);
  const lost = [...(L.lost ?? [])].reverse();
  const row = (x) => h('div.item',
    h('div.item-head', resDot(x.res), h('span.name', `${lotText(x.res, x.qty)} from ${nationName(s, x.seller)}`),
      x.deal ? h('span.chip', 'agreement') : h('span.chip', 'exchange'), x.late ? h('span.chip.warn', { title: 'Later than first expected: a longer way round' }, 'late') : null,
      h('span.muted.small', { style: { marginLeft: 'auto' } }, x.left <= 1 ? 'arrives this week' : `${x.left} wk left`)),
    h('div.meta', `${x.mode === 'land' ? 'overland' : 'by sea'}${x.straits?.length ? ` through the ${x.straits.map((k) => CHOKEPOINTS[k]?.name).join(', ')}` : ''}${x.cost ? ` · ${money(x.cost)}` : ''}`));
  const goingValue = going.reduce((n, x) => n + (x.cost ?? 0), 0);
  return h('div.section',
    h('h3', `Cargoes coming in${coming.length ? ` (${coming.length})` : ''}`),
    coming.length ? h('div.list', coming.slice(0, 8).map(row)) : h('div.empty.small', 'Nothing on its way to us.'),
    coming.length > 8 ? h('p.small.muted', `And ${coming.length - 8} more under Shipping.`) : null,
    going.length ? h('p.small', { style: { marginTop: '8px' } }, `${going.length} cargo${going.length === 1 ? '' : 'es'} of ours on the way to buyers${goingValue > 0 ? `, ${money(goingValue)} to be paid on delivery` : ''}.`) : null,
    late.length || lost.length ? h('div', { style: { marginTop: '10px' } },
      h('b.small', 'Late, lost or seized'),
      h('div.list', { style: { marginTop: '6px' } },
        late.map((x) => h('div.item', h('div.item-head', resDot(x.res), h('span.name', `${RESOURCE_INFO[x.res].name} ${x.buyer === s.me ? `from ${nationName(s, x.seller)}` : `to ${nationName(s, x.buyer)}`}`), h('span.chip.warn', 'late')), h('div.meta', `Taking ${x.total} weeks, longer than first expected; ${x.left} to go.`))),
        lost.map((x) => h('div.item', h('div.item-head', resDot(x.res), h('span.name', `${lotText(x.res, x.qty)} ${x.to === s.me ? `from ${nationName(s, x.from)}` : `to ${nationName(s, x.to)}`}`), h('span.chip.bad', x.how), h('span.muted.small', { style: { marginLeft: 'auto' } }, `wk ${x.w}`)),
          h('div.meta', `${x.how === 'seized' ? 'Seized' : 'Sunk'} by ${nationName(s, x.by)}${x.where ? ` ${x.where}` : ''}${x.deal ? ' · an agreement convoy' : x.to === s.me ? ' · our payment was refunded' : ' · we were not paid'}.`)))))
      : null);
}

// Each resource: are we a net buyer or seller, what the exchange and agreements brought in or sent out lately, and
// how long our stock lasts
function resourcesCard(ctx, recent) {
  const s = ctx.state;
  const me = s.you;
  const rows = RESOURCES.map((r) => {
    const dem = me.demand[r] ?? 0;
    const prod = me.prod[r] ?? 0;
    const traded = recent.reduce((n, e) => n + (e.q?.[r] ?? 0), 0);
    // A week's trade: through the world market (+ sold) and our own trades (+ bought)
    const flow = (me.net?.[r] ?? 0) - traded / SUMMARY_WEEKS;
    const weeks = dem > 0 ? (me.stock[r] ?? 0) / dem : null;
    const role = Math.abs(flow) < Math.max(dem, prod, 0.001) * 0.03 ? ['Balanced', ''] : flow > 0 ? ['Net seller', 'good'] : ['Net buyer', 'warn'];
    const go = () => { ctx.ui.marketRes = r; ctx.setSub('market', 'exchange'); };
    return h('tr.clickable', { onclick: go, title: `Open ${RESOURCE_INFO[r].name.toLowerCase()} on the Exchange` },
      h('td', resDot(r), RESOURCE_INFO[r].name),
      h('td', h('span.chip', { class: role[1] }, role[0])),
      h('td.num', Math.abs(flow) > 1e-6 ? `${fmtQty(r, Math.abs(flow))}/wk` : '—'),
      h('td.num', Math.abs(traded) > 1e-6 ? `${traded > 0 ? 'in' : 'out'} ${fmtQty(r, Math.abs(traded))}` : '—'),
      h('td.num', { class: (me.short[r] ?? 0) > 0.02 ? 'bad' : weeks != null && weeks < 4 ? 'warn' : '' }, (me.short[r] ?? 0) > 0.02 ? `short ${Math.round(me.short[r] * 100)}%` : weeks == null ? '—' : `${Math.round(weeks)} wk`));
  });
  return h('div.section',
    h('h3', 'Each resource'),
    h('table.tbl.ledger-tbl',
      h('thead', h('tr', h('th', 'Resource'), h('th', 'We are'), h('th.num', 'A week'), h('th.num', `Our trades, ${SUMMARY_WEEKS} wk`), h('th.num', 'Stock lasts'))),
      h('tbody', rows)),
    h('p.small.faint', '"A week" is what we sell (or buy) each week through the world market and our own trades. Click a resource to trade it.'));
}

/* ---------- Shipping ---------- */

function ships(ctx) {
  const s = ctx.state;
  const me = s.you;
  const all = s.shipments ?? [];
  const mine = all.filter((x) => x.buyer === s.me || x.seller === s.me);
  const allies = new Set(s.alliances.filter((a) => a.kind === 'military' && a.members.includes(s.me)).flatMap((a) => a.members));
  // Other countries' cargoes, leaving out the trickles worth less than $10M
  const others = all.filter((x) => x.buyer !== s.me && x.seller !== s.me && (x.cost ?? 0) >= 0.01);
  const ledgerLog = [...(me.ledger?.tradeLog ?? [])].reverse();
  const enemies = new Set(s.wars.filter((w) => w.a === s.me || w.b === s.me).map((w) => (w.a === s.me ? w.b : w.a)));
  others.sort((a, b) => (enemies.has(b.buyer) || enemies.has(b.seller)) - (enemies.has(a.buyer) || enemies.has(a.seller)) || b.cost - a.cost);
  const card = (x, canStop) => h('div.item',
    h('div.item-head', resDot(x.res), h('span.name', `${nationName(s, x.seller)} → ${nationName(s, x.buyer)}`),
      x.private ? h('span.chip.warn', { title: 'A private cargo: hidden from everyone but the two countries, spies inside either, spy satellites and warships very close to it' }, x.covert ? 'private: around sanctions' : 'private deal') : x.exposed ? h('span.chip', 'exposed') : x.deal ? h('span.chip', 'deal convoy') : null,
      x.seen ? h('span.chip', { title: 'How we know about it' }, { spies: 'our spies saw it', satellite: 'seen from orbit', ships: 'our warships saw it' }[x.seen]) : null,
      enemies.has(x.buyer) || enemies.has(x.seller) ? h('span.chip.bad', 'enemy trade') : null, h('span.muted.small', { style: { marginLeft: 'auto' } }, `${x.left} wk left`)),
    h('div.meta', `${lotText(x.res, x.qty)} worth ${money(x.cost)} · ${x.mode === 'land' ? `overland${x.transit?.length ? ` through ${x.transit.map((t) => nationName(s, t)).join(', ')}` : ''}` : `by sea${x.straits?.length ? ` through the ${x.straits.map((k) => CHOKEPOINTS[k].name).join(', ')}` : ''}`}`),
    x.hunter ? h('div.hunt-status',
      h('span', h('b', x.hunter.land
        ? `${x.hunter.name} are waiting to ${x.hunter.how === 'sink' ? 'destroy' : 'seize'} it`
        : `${x.hunter.name} is ${x.hunter.waiting ? 'lying in wait' : 'on its way'} to ${x.hunter.how} it`),
        x.hunter.land ? ' at the border.' : (x.hunter.weeks != null ? `: they meet in about ${daysText(x.hunter.weeks)}.` : ': it can no longer catch it.')),
      !x.hunter.land && x.hunter.fleet ? h('button.btn.small.ghost', { style: { marginLeft: 'auto' }, onclick: () => ctx.send({ type: 'huntCancel', fleet: x.hunter.fleet }) }, 'Call off') : null)
      : canStop && x.mode === 'sea' ? huntSummary(s, x) : null,
    (canStop && !x.hunter && (x.mode !== 'sea' || (x.hunt ?? []).some((o) => o.weeks != null) || x.spawn)) || (x.private && x.seen) ? h('div.actions',
      canStop && !x.hunter && (x.mode !== 'sea' || (x.hunt ?? []).some((o) => o.weeks != null) || x.spawn) ? [
        h('button.btn.small', { onclick: () => stop(ctx, x, 'seize') }, 'Seize it'),
        h('button.btn.small.danger', { onclick: () => stop(ctx, x, 'sink') }, x.mode === 'land' ? 'Destroy it' : 'Sink it')] : null,
      // A secret only we (and few others) know: tell the world, and every country sees it from then on
      x.private && x.seen ? h('button.btn.small.ghost', { title: 'Make it public: every country sees this cargo and its route. Both countries will resent it. To warn only one country, use the chat.', onclick: async () => {
        if (await confirmBox('Tell the world about this cargo?', `${nationName(s, x.seller)} is shipping ${RESOURCE_INFO[x.res].name.toLowerCase()} to ${nationName(s, x.buyer)} in secret. Broadcasting it puts it on every map and in the news; both countries will hold it against us.`, { ok: 'Broadcast it' })) ctx.send({ type: 'cargoExpose', id: x.id });
      } }, 'Broadcast it') : null) : null);
  // A cargo picked on the map comes first, picked out
  const picked = ctx.ui.cargo && others.find((x) => x.id === ctx.ui.cargo);
  if (picked) others.splice(others.indexOf(picked), 1), others.unshift(picked);
  return h('div',
    h('div.section', h('h3', 'Our cargoes'), mine.length ? h('div.list', mine.map((x) => card(x, false))) : h('div.empty', 'Nothing in transit. Buy something on the Exchange.')),
    h('div.section', h('h3', 'Shipping lanes'),
      h('div.section', h('h3', `Trade log${ledgerLog.length ? ` (${ledgerLog.length})` : ''}`), ledgerLog.length ? h('div.list', ledgerLog.slice(0, 40).map((x) => h('div.item',
        h('div.item-head', resDot(x.res), h('span.name', `${nationName(s, x.from)} → ${nationName(s, x.to)}`), h('span.chip', x.private ? 'discovered private' : 'public'), h('span.muted.small', { style: { marginLeft: 'auto' } }, `wk ${x.w}`)),
        h('div.meta', `${lotText(x.res, x.qty)} · ${x.status}${x.by ? ` by ${nationName(s, x.by)}` : ''}${x.where ? ` ${x.where}` : ''}`)))) : h('div.empty.small', 'Seen public and discovered private shipments will appear here.')),
      h('div.how-it-works',
        h('div', h('b', 'How stopping a cargo works')),
        h('ol',
          h('li', 'Pick a ship below (or click one on the map) and choose Seize or Sink. The closest fleet that can reach it in time (or a new fleet from our port nearest its route) sails straight out to intercept it.'),
          h('li', 'The fleet sails to a point on the ship\'s route ahead of it and waits there. A fleet too far away can\'t get there before the ship docks. To catch every enemy cargo crossing a sea, send a fleet to hunt shipping there (click it, then click the sea).'),
          h('li', 'An explicit Seize or Sink order stops the shipment once intercepted. Fleets hunting on their own fight nearby escorts under the odds shown.')),
        h('div', h('b', 'Seize'), ': board it and bring the cargo home. It goes into our stockpile, but a prize can slip away, so the odds are lower.'),
        h('div', h('b', 'Sink'), ': surer, but the cargo is lost to everyone. Their trade is starved all the same.'),
        h('div.faint', 'In peacetime either one is piracy: both countries turn hostile (sinking more so). Fleets at war with the buyer or seller, blockades and strait patrols stop cargoes on their own, seizing or sinking as each fleet is set to (its card). Overland, a cargo can be stopped where it crosses our territory.')),
      h('p.muted.small', { style: { marginTop: '8px' } }, 'Private cargoes (secret deals, and purchases around sanctions) are hidden. We see them only through spies inside the seller or buyer, a spy satellite, or a warship of ours that comes very close: its captain reports it, and we choose to seize it, sink it, broadcast it or let it pass.'),
      others.length ? h('div.list', { style: { marginTop: '8px' } }, others.slice(0, 40).map((x) => card(x, !allies.has(x.buyer) && !allies.has(x.seller) && (x.mode === 'land' ? x.transit?.includes(s.me) : myFleets(s).length > 0 || Boolean(x.spawn))))) : h('div.empty', 'No cargoes in sight.')));
}

async function stop(ctx, x, how) {
  const s = ctx.state;
  const verb = how === 'sink' ? 'sink' : 'seize';
  if (x.mode !== 'sea') {
    const prev = x.hunter ?? null;
    x.hunter = { fleet: null, name: 'Our border forces', how, weeks: x.left, waiting: true, land: true };
    ctx.rerender();
    const err = await ctx.send({ type: 'intercept', id: x.id, how });
    if (err) {
      x.hunter = prev;
      ctx.rerender();
      ctx.toast(err, 'bad');
      return;
    }
    ctx.toast(`Orders sent: it will be ${how === 'sink' ? 'destroyed' : 'seized'} where it crosses our territory.`, 'info');
    return;
  }
  const pick = closestChoice(s, x, how);
  if (!pick) return ctx.hint(myFleets(s).length ? 'None of our fleets can reach it before it docks, and no warships are waiting in port. A fleet nearer its route might catch the next one.' : 'We have no warships to send. Build some in Military → Weapons.', 'bad', 7000);
  const prev = x.hunter ?? null;
  x.hunter = {
    fleet: pick.kind === 'new' ? null : pick.id,
    name: pick.kind === 'new' ? `A new fleet from ${regionName(pick.o.port)}` : pick.f.name,
    how,
    weeks: pick.o.weeks,
    waiting: false,
  };
  ctx.rerender();
  const err = await ctx.send({ type: 'intercept', id: x.id, fleet: pick.id, how });
  if (err) {
    x.hunter = prev;
    ctx.rerender();
    ctx.toast(err, 'bad');
    return;
  }
  ctx.toast(pick.kind === 'new' ? `A new fleet is putting to sea from ${regionName(pick.o.port)} to ${verb} it.` : `${pick.f.name} is on its way to ${verb} it.`, 'info');
}

function closestChoice(s, x, how) {
  const fleets = new Map(myFleets(s).map((f) => [f.id, f]));
  const reachable = (x.hunt ?? [])
    .filter((o) => o.weeks != null && fleets.has(o.fleet))
    .sort((a, b) => a.weeks - b.weeks);
  if (reachable.length) {
    const o = reachable[0];
    return { kind: 'fleet', id: o.fleet, f: fleets.get(o.fleet), o, chance: o[how] };
  }
  if (x.spawn) return { kind: 'new', id: 'new', o: x.spawn, chance: x.spawn[how] };
  return null;
}

// Every way we could go after a cargo at sea, the best first: our fleets that can reach it in time, a new fleet
// from the port nearest its route (if warships are waiting in port). Best = the surest to succeed, then the soonest;
// fleets already on a mission sort last.
export function huntChoices(s, x, how) {
  const odds = new Map((x.hunt ?? []).map((o) => [o.fleet, o]));
  const out = [];
  for (const f of myFleets(s)) {
    const o = odds.get(f.id);
    if (!o || o.weeks == null) { out.push({ kind: 'fleet', id: f.id, f, o: null, chance: -1 }); continue; }
    out.push({ kind: 'fleet', id: f.id, f, o, chance: o[how], busy: o.busy });
  }
  if (x.spawn) out.push({ kind: 'new', id: 'new', o: x.spawn, chance: x.spawn[how] });
  const score = (c) => (c.chance < 0 ? -1e9 : c.chance * 10 - (c.o?.weeks ?? 0) * 4 - (c.busy ? 60 : 0) - (c.kind === 'new' ? 8 : 0));
  return out.sort((a, b) => score(b) - score(a));
}

// Days, for anything under a couple of weeks
function daysText(weeks) {
  const d = Math.max(1, Math.round(weeks * 7));
  return d < 14 ? `${d} day${d === 1 ? '' : 's'}` : `${Math.round(weeks)} weeks`;
}

// What our best way of going after a cargo at sea could do
function huntSummary(s, x) {
  const best = huntChoices(s, x, 'sink').find((c) => c.chance >= 0);
  if (!best) return h('div.meta.faint', 'None of our fleets can reach it before it docks, and no warships are waiting in port.');
  const who = best.kind === 'new' ? `A new fleet from ${regionName(best.o.port)}` : best.f.name;
  if (best.o.sink === 0) return h('div.meta.faint', `${who} could meet it in ${daysText(best.o.weeks)}, but its escorts are stronger: it would get through.`);
  return h('div.meta', `${who} could meet it in ${daysText(best.o.weeks)}: ${best.o.seize}% to seize it, ${best.o.sink}% to sink it.`);
}

/* ---------- Straits ---------- */

function straits(ctx) {
  const s = ctx.state;
  const me = s.you;
  return h('div',
    h('p.muted.small', 'Most of the world\'s trade squeezes through a few straits. Hold a shore and you can close it, charge a toll, or attack enemy cargoes. Any fleet can sail to one and patrol it, to escort friendly ships or stop others. A toll or a closure lasts until its holder lifts it or loses the shore.'),
    h('p.small', { style: { marginTop: '6px' } }, `Our fleets: ${myFleets(s).length}. Tolls collected: ${money(me.tollIncome ?? 0)}; paid: ${money(me.tollsPaid ?? 0)}.`),
    h('div.list', { style: { marginTop: '10px' } }, Object.entries(CHOKEPOINTS).map(([key, cp]) => straitCard(ctx, key, cp))));
}

function straitCard(ctx, key, cp) {
  const s = ctx.state;
  const st = s.chokepoints[key] ?? {};
  const holders = [...new Set(cp.regions.map((r) => s.regions[ctx.regionIndex[r]]?.[1]).filter(Boolean))];
  const mine = holders.includes(s.me);
  const patrols = Object.entries(st.patrols ?? {});
  const myPatrol = st.patrols?.[s.me];
  const status = st.closedBy ? h('span.chip.bad', `Closed by ${nationName(s, st.closedBy)}`)
    : patrols.some(([, p]) => p.mode === 'all') ? h('span.chip.bad', 'Blockaded')
      : st.toll ? h('span.chip.warn', `${st.toll.rate}% toll`) : h('span.chip.good', 'Open');
  return h('div.item',
    h('div.item-head', h('span.name', cp.name), status),
    h('div.meta', cp.note),
    h('div.meta', `Shores held by ${holders.map((x) => nationName(s, x)).join(', ')}${st.toll ? ` · ${nationName(s, st.toll.by)} charges ${st.toll.rate}%` : ''}${st.policy ? ` · ${nationName(s, st.policy.by)}: ${STRAIT_POLICIES[st.policy.kind].toLowerCase()}` : ''}`),
    patrols.length ? h('div.meta', 'Navies on patrol: ', patrols.map(([o, p]) => `${nationName(s, o)} ${num(p.ships)} ships${p.carriers ? ` and ${num(p.carriers)} carriers` : ''} (${PATROL_MODES[p.mode].toLowerCase()})`).join('; ')) : null,
    mine ? h('div', { style: { marginTop: '8px' } },
      h('div.row.gap.small', h('span', 'Toll'), h('div.seg.grow', TOLLS.map((t) => h('button', { 'aria-pressed': String((st.toll?.by === s.me ? st.toll.rate : 0) === t), onclick: () => ctx.send({ type: 'toll', key, rate: t }) }, `${t}%`)))),
      h('div.row.gap.small', { style: { marginTop: '6px' } }, h('span', 'Enemy ships'), h('div.seg.grow', Object.entries(STRAIT_POLICIES).map(([k, label]) => h('button', { 'aria-pressed': String((st.policy?.by === s.me ? st.policy.kind : 'pass') === k), onclick: () => ctx.send({ type: 'straitPolicy', key, policy: k }) }, label.split(' ')[0])))),
      h('div.actions', st.closedBy === s.me
        ? h('button.btn.small', { onclick: () => ctx.send({ type: 'strait', key, close: false }) }, 'Reopen')
        : st.closedBy ? null : h('button.btn.small.danger', { onclick: async () => { if (await confirmBox(`Close the ${cp.name}?`, `${cp.note} Prices will spike worldwide, trading partners will be furious and standing will fall.`, { ok: 'Close it', danger: true })) ctx.send({ type: 'strait', key, close: true }); } }, 'Close it'))) : null,
    h('div.actions',
      myPatrol ? h('button.btn.small.ghost', { onclick: () => ctx.send({ type: 'patrol', key }) }, `End our patrol (${num(myPatrol.ships)} ships)`) : null,
      h('button.btn.small', { disabled: !myFleets(s).length, onclick: () => patrolDialog(ctx, key) }, myPatrol ? 'Send another fleet…' : 'Send a fleet to patrol…')));
}

/* ---------- Prices ---------- */

function prices(ctx) {
  const s = ctx.state;
  return h('div',
    h('p.muted.small', 'World prices, as an index where 2025 = 100. Shortages, wars, blockades, tolls and closed straits push them up, and so does heavy buying on the exchange; dumping pushes them down. Click one to see where it is found.'),
    h('div.list', { style: { marginTop: '10px' } }, RESOURCES.map((r) => h('div.item.clickable', { onclick: () => ctx.mapMode('resources', r) },
      h('div.item-head', resDot(r), h('span.name', RESOURCE_INFO[r].name), h('span.mono', { class: s.market.price[r] > 1.3 ? 'bad' : s.market.price[r] < 0.8 ? 'good' : '' }, Math.round(s.market.price[r] * 100))),
      priceNote(s.market.exchange?.books?.[r]?.move),
      spark(s.market.history[r], RES_COLORS[r])))));
}

// One line on this week's move
function priceNote(m) {
  if (!m || m.why === 'steady') return null;
  const pct = Math.round(m.pct * 1000) / 10;
  return h('div.meta', `${pct > 0 ? 'Up' : 'Down'} ${Math.abs(pct)}% this week: ${MOVE_WHY[m.why] ?? m.why}.`);
}

function fmt(v) {
  if (!v) return '0';
  if (v >= 100) return Math.round(v).toLocaleString('en-US');
  if (v >= 10) return v.toFixed(0);
  if (v >= 1) return v.toFixed(1);
  return v.toFixed(2);
}
