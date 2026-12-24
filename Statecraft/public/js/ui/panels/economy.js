// The treasury and the economy: budget, central bank, resources, projects and trade.

import { barrels } from './military.js';
import { h, flag, money, pct, nationName, regionName, spark, bar, RES_COLORS, RES_LETTERS } from '../dom.js';
import { RESOURCES, RESOURCE_INFO } from '../../engine/data/regions.js';
import { modal, numberField, confirmBox } from '../dialogs.js';
import { markets } from './markets.js';
import { pactsSpied } from './diplomacy.js';
import { RAIL, railCost } from '../../engine/rail.js';
import { dealDialog } from '../deal-dialog.js';
import { describeProposal, talksLines } from '../describe.js';
import { freeToCancel, volumeText, goodsText, scheduleText, paymentText, dealSentence } from '../../engine/deals.js';

const SPEND = [
  ['defence', 'Defence', 'Upkeep of the armed forces; any surplus buys equipment.'],
  ['infra', 'Infrastructure', 'Roads, rail, ports and power: raises growth and repairs war damage.'],
  ['edu', 'Education', 'Raises growth and speeds research.'],
  ['health', 'Health', 'Popular, and keeps approval up.'],
  ['research', 'Research & development', 'Funds new technology.'],
  ['welfare', 'Welfare & pensions', 'Popular, but does little for growth.'],
];

export function economy(ctx) {
  const tab = ctx.sub('economy', 'budget');
  const crisis = ctx.state.you.finance?.debtCrisis;
  // Agreements of ours the other side has let down lately (we can walk away from them for free)
  const letDown = (ctx.state.treaties ?? []).filter((t) => t.kind === 'deal' && (t.a === ctx.state.me || t.b === ctx.state.me) && freeToCancel(ctx.state, t, ctx.state.me)).length;
  const tabs = [['budget', 'Budget'], ['markets', crisis ? 'Markets ⚠' : 'Markets'], ['resources', 'Resources'], ['projects', 'Projects'], ['trade', letDown ? `Trade ⚠ ${letDown}` : 'Trade']];
  return h('div',
    h('div.panel-title', h('h2', 'Economy'), h('span.muted.small', `${money(ctx.state.you.gdp)} GDP`)),
    h('div.tabs', { role: 'tablist' }, tabs.map(([id, label]) => h('button', { role: 'tab', 'aria-selected': String(tab === id), onclick: () => ctx.setSub('economy', id) }, label))),
    ({ budget, markets, resources, projects, trade }[tab] ?? budget)(ctx));
}

/* ---------- Budget ---------- */

function budget(ctx) {
  const me = ctx.state.you;
  const draft = ctx.draft('policy', () => ({ tax: me.tax, rate: me.rate, spend: { ...me.spend } }));
  const preview = h('div.budget');
  const outputs = {};

  const refresh = () => {
    const y = me.gdp;
    const revenue = (y * draft.tax) / 100;
    const lines = SPEND.map(([k, label]) => [label, (y * draft.spend[k]) / 100]);
    const interest = me.interest ?? 0;
    const spending = lines.reduce((t, [, v]) => t + v, 0) + interest;
    const deficit = spending - revenue;
    preview.replaceChildren(
      h('span', 'Tax revenue'), h('span.num', money(revenue)),
      ...lines.flatMap(([label, v]) => [h('span.muted', label), h('span.num', `−${money(v)}`)]),
      h('span.muted', 'Interest on debt'), h('span.num', `−${money(interest)}`),
      h('span.total', deficit > 0 ? 'Deficit (borrowed)' : 'Surplus'), h('span.num.total', { class: deficit > y * 0.06 ? 'bad' : deficit < 0 ? 'good' : '' }, `${money(Math.abs(deficit))} · ${pct(Math.abs(deficit / y) * 100)} of GDP`),
      runway(me, { weekly: deficit / 52, spendShare: (spending / y) * 100, tax: draft.tax }),
    );
  };
  let timer = null;
  const commit = () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const sent = { tax: draft.tax, rate: draft.rate, spend: { ...draft.spend } };
      const err = await ctx.send({ type: 'policy', ...sent });
      // A second slider can change the draft while the first request is in flight. Clear only the values we sent.
      if (!err && draft.tax === sent.tax && draft.rate === sent.rate && SPEND.every(([k]) => draft.spend[k] === sent.spend[k])) ctx.clearDraft('policy');
    }, 250);
  };
  const slider = (label, value, { min, max, step, hint, base, onInput, unit = '%' }) => {
    const out = h('output', `${value}${unit}`);
    const input = h('input', { type: 'range', min, max, step, value, 'aria-label': label });
    input.addEventListener('input', () => { onInput(Number(input.value)); out.textContent = `${input.value}${unit}`; refresh(); });
    input.addEventListener('change', commit);
    return h('div.slider', h('label', label), out, input, h('span.hint', hint, base != null ? ` Started at ${base}${unit}.` : ''));
  };

  refresh();
  return h('div',
    h('div.section',
      h('h3', 'Taxes'),
      slider('Tax revenue (% of GDP)', draft.tax, { min: 5, max: 70, step: 0.5, base: me.base.tax, hint: 'Higher taxes fund the budget but slow growth and cost approval.', onInput: (v) => { draft.tax = v; } })),
    h('div.section',
      h('h3', 'Spending (% of GDP)'),
      SPEND.map(([k, label, hint]) => slider(label, draft.spend[k], { min: 0, max: k === 'defence' ? 35 : 25, step: 0.1, base: me.base.spend[k], hint, onInput: (v) => { draft.spend[k] = v; } })),
      preview),
    h('div.section',
      h('h3', 'Central bank'),
      slider('Policy interest rate', draft.rate, { min: 0, max: Math.max(30, Math.ceil(me.base.rate * 1.6)), step: 0.25, base: me.base.rate, hint: `Inflation is ${pct(me.infl)}. Higher rates cool prices but slow growth.`, onInput: (v) => { draft.rate = v; } }),
      h('div.row.between.small', { style: { marginTop: '8px' } }, h('span.muted', `Average cost of government debt: ${me.bond.toFixed(1)}%`), h('span.muted', `Debt ${money(me.debt)}`))),
    h('div.section',
      h('h3', 'Measures'),
      h('div.list',
        action('Stimulus package', me.stimulus && me.stimulus.until > ctx.state.week ? `Running until week ${me.stimulus.until}` : 'Borrow to boost growth for six months. Adds to inflation.', 'Launch…', () => stimulus(ctx)),
        action('Pay down debt', `Use reserves (${money(me.treasury)}) to repay some of the ${money(me.debt)} debt.`, 'Repay…', () => repay(ctx)),
        toggle(ctx, 'Rationing', 'Cuts oil, gas and food use by 15%, at a cost in approval.', me.ration, (on) => ({ type: 'ration', on })),
      ),
      h('p.muted.small', { style: { marginTop: '8px' } }, 'Cutting schools, hospitals or pensions below their 2025 level brings the people affected onto the streets. Martial law, campaigns and elections are under Government.')),
  );
}

// What the budget means week to week: how long the reserves last before every shortfall goes on the debt.
// Worked out from the sliders as they move, so the leader sees the effect before letting go.
function runway(me, { weekly, spendShare, tax }) {
  const weeksText = (w) => (w >= 104 ? `${Math.floor(w / 52)} years` : `${w} week${w === 1 ? '' : 's'}`);
  if (weekly <= 0) {
    return h('div.runway.good',
      h('div.runway-head', h('span', 'Reserves'), h('b', `+${money(-weekly)} a week`)),
      bar(1, 1, 'good'),
      h('p', `The budget pays for itself: ${money(me.treasury)} in reserves and growing.`));
  }
  const empty = me.treasury <= 0;
  const weeks = empty ? 0 : Math.max(1, Math.round(me.treasury / weekly));
  const tone = weeks < 13 ? 'bad' : weeks < 52 ? 'warn' : 'good';
  const headline = empty ? 'Empty' : weeks > 520 ? 'Lasts 10+ years' : `${weeksText(weeks)} left`;
  return h('div.runway', { class: tone },
    h('div.runway-head', h('span', 'Reserves'), h('b', headline)),
    // Full bar: a year of shortfalls covered
    bar(empty ? 0 : weeks, 52, tone),
    h('p', empty
      ? `All ${money(weekly)} a week is borrowed, on top of ${money(me.debt)} of debt.`
      : `−${money(weekly)} a week from ${money(me.treasury)}. After that, every week's shortfall is borrowed and adds to the ${money(me.debt)} debt.`),
    tone === 'bad' && spendShare > tax + 6
      ? h('p.runway-tip', `Spending is ${Math.round(spendShare)}% of GDP against ${Math.round(tax)}% in tax. Bring the sliders down toward the tax line to stop the drain.`)
      : null);
}

function action(title, text, label, onClick, disabledNote) {
  return h('div.item', h('div.item-head', h('span.name', title), h('button.btn.small', { disabled: Boolean(disabledNote), onclick: onClick }, disabledNote ?? label)), h('div.meta', text));
}

function toggle(ctx, title, text, on, cmd, danger = false) {
  return h('div.item', h('div.item-head', h('span.name', title), h('button.btn.small', { class: on ? (danger ? 'danger' : 'primary') : '', onclick: () => ctx.send(cmd(!on)) }, on ? 'On' : 'Off')), h('div.meta', text));
}

function stimulus(ctx) {
  const me = ctx.state.you;
  const f = numberField('Amount', { value: Math.round(me.gdp * 0.02), min: 1, max: Math.floor(me.gdp * 0.1), suffix: '$ billions' });
  modal({
    title: 'Stimulus package',
    body: h('div.stack', h('p.muted', `Up to ${money(me.gdp * 0.1)} (10% of GDP). Paid from reserves first, then borrowed. Growth gets a boost for 26 weeks.`), f.el),
    actions: [{ label: 'Cancel', kind: 'ghost' }, { label: 'Launch', kind: 'primary', onClick: async () => !(await ctx.send({ type: 'stimulus', amount: Number(f.input.value) })) || false }],
  });
}

function repay(ctx) {
  const me = ctx.state.you;
  const f = numberField('Amount', { value: Math.floor(me.treasury / 2), min: 1, max: Math.floor(me.treasury), suffix: '$ billions' });
  modal({
    title: 'Pay down debt',
    body: h('div.stack', h('p.muted', `Reserves: ${money(me.treasury)}. Debt: ${money(me.debt)}.`), f.el),
    actions: [{ label: 'Cancel', kind: 'ghost' }, { label: 'Repay', kind: 'primary', onClick: async () => !(await ctx.send({ type: 'repay', amount: Number(f.input.value) })) || false }],
  });
}

/* ---------- Resources ---------- */

function resources(ctx) {
  const s = ctx.state;
  const me = s.you;
  const rows = RESOURCES.map((r) => {
    const info = RESOURCE_INFO[r];
    const prod = me.prod[r] ?? 0;
    const dem = me.demand[r] ?? 0;
    const weeks = dem > 0 ? (me.stock[r] ?? 0) / dem : null;
    const short = me.short[r] ?? 0;
    const price = s.market.price[r];
    const held = r === 'oil' ? barrels(me.stock[r]) : `${fmt(me.stock[r] ?? 0)}`;
    return h('tr.clickable', { onclick: () => ctx.mapMode('resources', r), title: `Show ${info.name.toLowerCase()} on the map` },
      h('td', h('span.res-dot', { style: { background: RES_COLORS[r], display: 'inline-grid', width: '16px', height: '16px', marginRight: '6px', verticalAlign: 'middle' } }, RES_LETTERS[r]), info.name, h('div.tiny.faint', info.unit)),
      h('td.num', fmt(prod)), h('td.num', fmt(dem)), h('td.num', held),
      h('td.num', { class: short > 0.02 ? 'bad' : weeks != null && weeks < 4 ? 'warn' : '' }, short > 0.02 ? `short ${Math.round(short * 100)}%` : weeks == null ? '—' : `${weeks.toFixed(0)} wk`),
      h('td.num', { class: price > 1.3 ? 'bad' : price < 0.8 ? 'good' : '' }, `${Math.round(price * 100)}`));
  });
  return h('div',
    h('p.muted.small', 'Output and need are rates (oil in millions of barrels a day). Stock is what we hold (oil in barrels); it lasts as many weeks as shown at the current rate of use. Prices are an index (2025 = 100). Click a row to see where the resource is on the map.'),
    warFuel(me),
    h('table.tbl', { style: { marginTop: '10px' } }, h('thead', h('tr', h('th', 'Resource'), h('th.num', 'Output'), h('th.num', 'Need'), h('th.num', 'Stock'), h('th.num', 'Lasts'), h('th.num', 'Price'))), h('tbody', rows)),
    h('div.section',
      h('h3', 'Buy or sell'),
      h('p.muted.small', 'Buy from the country of your choice, or sell your surplus, in the Market. Cargoes travel by sea or land and can be stopped on the way. For regular supplies, agree a deal: once, or every week, month, quarter or year.'),
      h('div.row.gap', { style: { marginTop: '6px' } }, h('button.btn.small', { onclick: () => dealDialog(ctx) }, 'Set up a resource deal…')),
      h('div.row.wrap.gap', { style: { marginTop: '8px' } }, RESOURCES.filter((r) => (me.demand[r] ?? 0) > 0).map((r) => h('button.btn.small', { class: (me.short[r] ?? 0) > 0.02 ? 'danger' : '', onclick: () => { ctx.ui.marketRes = r; ctx.go('market', 'buy'); } }, RESOURCE_INFO[r].name)))),
    h('div.section',
      h('h3', 'World prices (two years)'),
      h('div.list', ['oil', 'gas', 'food', 'chip', 'rare'].map((r) => h('div', h('div.row.between.small', h('span', RESOURCE_INFO[r].name), h('span.mono', `${Math.round(s.market.price[r] * 100)}`)), spark(s.market.history[r], RES_COLORS[r]))))),
  );
}

// What the armed forces burn in oil each week, and how long the stock lasts at that rate
function warFuel(me) {
  const f = me.fuel;
  if (!f) return null;
  const cut = Math.max(me.fuelShort ?? 0, (me.short?.oil ?? 0) * 0.4);
  const stock = me.stock?.oil ?? 0;
  const net = (me.prod?.oil ?? 0) - (me.demand?.oil ?? 0);
  const parts = [['armies in the field', f.armies], ['garrisons', f.garrisons], ['air campaigns', f.air], ['fleets', f.navy]].filter(([, v]) => v > 0.0005);
  return h('div.item', { style: { marginTop: '10px' }, class: cut >= 0.25 ? 'urgent' : '' },
    h('div.item-head', h('span.name', '⛽ Oil for the war machine'), h('span.mono', `${barrels(f.total)} a week`)),
    h('div.meta', parts.map(([k, v]) => `${k} ${barrels(v)}`).join(' · ')),
    h('div.meta', net >= 0
      ? `We pump more oil than we use (${barrels(net)} a week to spare). Stock: ${barrels(stock)}.`
      : `We use ${barrels(-net)} a week more than we pump: the difference has to be bought abroad. Stock: ${barrels(stock)}, about ${Math.max(0, Math.round(stock / Math.max(1e-6, -net)))} weeks if imports stop.`),
    cut >= 0.05 ? h('div.warning.bad', { style: { marginTop: '6px' } }, `Fuel crisis: our forces are getting ${Math.round((1 - cut) * 100)}% of the oil they need. Tanks stall, aircraft are grounded, armies crawl. Buy oil in the Market, take oil fields, or halt operations.`) : null);
}

function fmt(v) {
  if (!v) return '0';
  if (v >= 100) return Math.round(v).toLocaleString('en-US');
  if (v >= 10) return v.toFixed(0);
  if (v >= 1) return v.toFixed(1);
  return v.toFixed(2);
}

/* ---------- Projects ---------- */

function projects(ctx) {
  const me = ctx.state.you;
  const label = (p) => p.kind === 'develop' ? `Develop ${RESOURCE_INFO[p.res].name.toLowerCase()}` : p.kind === 'infra' ? 'Infrastructure' : 'Fortifications';
  return h('div',
    h('p.muted.small', 'Click any of your provinces on the map to develop untapped resources, build infrastructure or fortify it.'),
    h('div.list', { style: { marginTop: '10px' } }, me.projects.length ? me.projects.map((p) => h('div.item.clickable', { onclick: () => ctx.openRegion(p.region, true) },
      h('div.item-head', h('span.name', label(p)), h('span.muted.small', `${Math.ceil(p.left)} wk left`)),
      h('div.meta', regionName(p.region)),
      h('div', { style: { marginTop: '6px' } }, bar(p.total - p.left, p.total)),
      h('div.actions', h('button.btn.small.ghost', { onclick: (e) => { e.stopPropagation(); ctx.send({ type: 'cancelProject', id: p.id }); } }, 'Cancel (half refunded)')))) : [h('div.empty', 'No projects under way.')]),
    h('div.section', h('h3', 'Railways'), railways(ctx)),
    h('div.section', h('h3', 'Untapped resources at home'), untapped(ctx)));
}

// The national railway programme: track laid province by province out from the capital, paid as it goes. Armies
// move much faster over our own ground where it runs.
function railways(ctx) {
  const s = ctx.state;
  const me = s.you;
  const mine = s.regions.filter((r) => r[0] === s.me);
  const held = mine.filter((r) => r[1] === s.me && !r[16]);
  const withRail = mine.filter((r) => (r[17] ?? 0) >= 1).length;
  const fast = mine.filter((r) => (r[17] ?? 0) >= 2).length;
  const plan = (level) => {
    const list = held.filter((r) => (r[17] ?? 0) < level);
    return { provinces: list.length, cost: list.reduce((t, r) => t + railCost({ gdp: r[9], rail: r[17] ?? 0 }, level), 0), weeks: RAIL[level].weeks };
  };
  const p = me.railway;
  const option = (level) => {
    const pl = plan(level);
    if (!pl.provinces) return null;
    return h('div.item',
      h('div.item-head', h('span.name', RAIL[level].name), h('span.muted.small', `${money(pl.cost)} over ${pl.weeks} wk`)),
      h('div.meta', `${RAIL[level].note} ${pl.provinces} province${pl.provinces === 1 ? '' : 's'} to lay, nearest the capital first, paid as each is finished. Only behind our lines: an invader can't use our railways, and bombing the lines stops the trains.`),
      h('div.actions', h('button.btn.small', {
        onclick: async () => {
          if (await confirmBox(`Build ${RAIL[level].name.toLowerCase()}?`, `About ${money(pl.cost)} over ${pl.weeks} week${pl.weeks === 1 ? '' : 's'} (${money(pl.cost / Math.max(1, pl.weeks))} a week), laid out from the capital. ${RAIL[level].note}`, { ok: 'Start building' })) ctx.send({ type: 'railway', level });
        },
      }, p ? 'Switch to this' : 'Start building')));
  };
  return h('div',
    h('div.meta', `${withRail} of ${mine.length} provinces have a railway${fast ? `, ${fast} high-speed` : ''}. Armies move 2.5× as fast over our own railways, 4× on high-speed rail.`),
    p ? h('div.item', { style: { marginTop: '8px' } },
      h('div.item-head', h('span.name', `${RAIL[p.level].name}: under way`), h('span.muted.small', `${p.laid} of ${p.total} provinces`)),
      h('div', { style: { marginTop: '6px' } }, bar(p.laid, p.total)),
      h('div.meta', `${money(p.spent)} spent so far.`),
      h('div.actions', h('button.btn.small.ghost', { onclick: () => ctx.send({ type: 'railway', level: 0 }) }, 'Stop (the track laid stays)'))) : null,
    h('div.list', { style: { marginTop: '8px' } }, [1, 2].filter((l) => l !== p?.level).map(option).filter(Boolean)));
}

function untapped(ctx) {
  const s = ctx.state;
  const list = [];
  for (const [id, res] of Object.entries(s.resources)) {
    const row = s.regions[ctx.regionIndex[id]];
    if (row[0] !== s.me || row[1] !== s.me) continue;
    for (const [r, [cur, pot]] of Object.entries(res)) if (pot > cur) list.push([id, r, cur, pot]);
  }
  if (!list.length) return h('div.empty', 'Every field and mine you hold is fully developed.');
  return h('div.list', list.map(([id, r, cur, pot]) => h('div.item.clickable', { onclick: () => ctx.openRegion(id, true) },
    h('div.item-head', h('span.res-dot', { style: { background: RES_COLORS[r] } }, RES_LETTERS[r]), h('span.name', regionName(id))),
    h('div.meta', `${RESOURCE_INFO[r].name}: ${cur} → ${pot} ${RESOURCE_INFO[r].unit}`))));
}

/* ---------- Trade ---------- */

function trade(ctx) {
  const s = ctx.state;
  const me = s.me;
  const ftas = s.treaties.filter((t) => t.kind === 'fta' && (t.a === me || t.b === me)).map((t) => (t.a === me ? t.b : t.a));
  const blocs = s.alliances.filter((a) => a.kind === 'economic' && a.members.includes(me));
  const deals = s.treaties.filter((t) => t.kind === 'deal' && (t.a === me || t.b === me)).sort((x, y) => Number(Boolean(x.done)) - Number(Boolean(y.done)) || (x.next ?? 0) - (y.next ?? 0));
  const money_ = s.treaties.filter((t) => (t.kind === 'loan' || t.kind === 'reparations') && (t.a === me || t.b === me));
  const asked = s.proposals.filter((p) => ['deal', 'package'].includes(p.kind) && p.from === me);
  const sanctionsOnMe = s.sanctions.filter((k) => k.endsWith(`>${me}`)).map((k) => k.split('>')[0]);
  const mySanctions = s.sanctions.filter((k) => k.startsWith(`${me}>`)).map((k) => k.split('>')[1]);
  const tariffs = Object.entries(s.tariffs).filter(([k]) => k.startsWith(`${me}>`) || k.endsWith(`>${me}`));
  const flagList = (ids) => ids.length ? h('div.row.wrap.gap', ids.map((id) => h('span.chip', { style: { cursor: 'pointer' }, onclick: () => ctx.openCountry(id) }, flag(id), nationName(s, id)))) : h('div.empty', 'None.');
  return h('div',
    h('div.section',
      h('div.row.between', { style: { alignItems: 'center' } }, h('h3', 'Resource agreements'), h('button.btn.small.primary', { onclick: () => dealDialog(ctx) }, 'New agreement…')),
      h('p.muted.small', 'Buy or sell a resource with another country: once, or every week, two weeks, month, quarter or year, for a set number of deliveries or until cancelled, paid in money or in goods. Public or private. Add more parts to make it a package: goods the other way, money up front, a loan, weapons, a treaty. Offers can be countered, and countered back.'),
      deals.length ? h('div.list', { style: { marginTop: '8px' } }, deals.map((t) => dealCard(ctx, t))) : h('div.empty', { style: { marginTop: '8px' } }, 'No agreements yet. Start one here, or from a country\'s page in Diplomacy.'),
      asked.length ? h('div', { style: { marginTop: '8px' } }, h('div.faint.small', 'Waiting for an answer'), h('div.list', { style: { marginTop: '4px' } }, asked.map((p) => h('div.item', h('div.meta', { style: { color: 'var(--ink)' } }, describeProposal(s, p)), h('div.meta', `${p.round ? `Our counter-offer ${p.round}: ` : ''}${nationName(s, p.to)} has until week ${p.expires} to answer.`), talksLines(s, p).length ? h('ol.deal-talks', talksLines(s, p).map((x) => h('li', x))) : null)))) : null),
    h('div.section', h('h3', 'Trade blocs'), blocs.length ? h('div.list', blocs.map((b) => h('div.item', h('div.item-head', h('span.name', b.name), h('span.muted.small', `${b.members.length} members`))))) : h('div.empty', 'Not in a trade bloc. Create one from Diplomacy.')),
    h('div.section', h('h3', 'Free trade agreements'), flagList(ftas)),
    h('div.section', h('h3', 'Loans and reparations'), money_.length ? h('div.list', money_.map((t) => h('div.item', h('div.meta', { style: { color: 'var(--ink)' } }, dealText(s, t)), h('div.meta', `until week ${t.until}`)))) : h('div.empty', 'None. Offer a loan from a country\'s page in Diplomacy.')),
    (s.spiedPacts ?? []).length ? h('div.section', h('h3', 'Secret agreements our spies have found'), pactsSpied(ctx, s.spiedPacts)) : null,
    (s.spiedDeals ?? []).length ? h('div.section', h('h3', 'Private resource agreements our spies have found'),
      h('p.muted.small', 'Our spies inside these countries found these agreements. We see their convoys and routes; we can keep quiet, or broadcast them.'),
      h('div.list', s.spiedDeals.map((t) => h('div.item', h('div.meta', { style: { color: 'var(--ink)' } }, dealText(s, t)), h('div.meta', t.exposed ? 'now public' : 'still secret'), t.exposed ? null : h('div.actions', h('button.btn.small.ghost', { title: t.neutral ? 'As a neutral country we can broadcast it: it makes the news and every country sees its convoys. Both countries will resent it. To warn just one country, use the chat.' : 'Broadcast it: it makes the news and every country sees its convoys. Both countries will resent it.', onclick: async () => { if (await confirmBox('Broadcast this secret deal?', `${nationName(s, t.a)} is secretly selling ${RESOURCE_INFO[t.res].name.toLowerCase()} to ${nationName(s, t.b)}. Broadcasting it puts it in the news and its convoys on every map; both countries will hold it against us.`, { ok: 'Broadcast it' })) ctx.send({ type: 'dealExpose', id: t.id }); } }, 'Broadcast it')))))) : null,
    h('div.section', h('h3', 'Tariffs'), tariffs.length ? h('div.list', tariffs.map(([k, v]) => { const [a, b] = k.split('>'); return h('div.item', h('div.meta', { style: { color: 'var(--ink)' } }, `${nationName(s, a)} charges ${v}% on goods from ${nationName(s, b)}`)); })) : h('div.empty', 'No tariffs.')),
    h('div.section', h('h3', 'Sanctions against us'), flagList(sanctionsOnMe)),
    h('div.section', h('h3', 'Our sanctions'), flagList(mySanctions)),
  );
}

const HISTORY_MARKS = { delivered: ['✓', 'good', 'Delivered'], short: ['½', 'warn', 'Sent short'], lost: ['✕', 'bad', 'Stopped on the way'], missed: ['–', 'bad', 'Nothing sent'], unpaid: ['$', 'bad', 'Held back: the buyer could not pay'], blocked: ['⊘', 'warn', 'No open route'] };

// One of our resource agreements: the terms, when the next delivery sails, what has been delivered and paid, the
// route its convoys take, and buttons to cancel it or (as the seller) change the route
function dealCard(ctx, t) {
  const s = ctx.state;
  const selling = t.a === s.me;
  const other = selling ? t.b : t.a;
  const what = RESOURCE_INFO[t.res].name.toLowerCase();
  const r = t.route;
  const secret = t.secret && !t.exposed;
  const l = t.log ?? {};
  const free = freeToCancel(s, t, s.me);
  const theirFault = free;
  const ourFault = freeToCancel(s, t, other);
  const schedule = t.done
    ? (t.sailing?.length ? 'The last delivery is on its way.' : 'Complete.')
    : `${t.next <= s.week ? 'Next delivery sails this week' : `Next delivery in ${t.next - s.week} week${t.next - s.week === 1 ? '' : 's'} (week ${t.next})`}${t.every === 'once' ? '' : t.left == null ? ' · runs until cancelled' : ` · ${t.left} of ${t.times} to go`}`;
  const record = [
    `${l.delivered ?? 0} delivered${l.qty ? ` (${volumeText(t.res, l.qty)})` : ''}`,
    t.pay === 'goods' ? (l.got ? `${goodsText(t.payRes, l.got)} back` : null) : l.paid ? `${money(l.paid)} ${selling ? 'received' : 'paid'}` : null,
    l.last != null ? `last arrived week ${l.last}` : null,
    t.sailing?.filter((x) => !x.back).length ? `${t.sailing.filter((x) => !x.back).length} at sea` : null,
    l.lost ? `${l.lost} lost on the way` : null,
    l.short ? `${volumeText(t.res, l.short)} short so far` : null,
    l.owed ? `${goodsText(t.payRes, l.owed)} still owed in return` : null,
  ].filter(Boolean).join(' · ');
  return h('div.item.deal-card', { class: theirFault ? 'urgent' : '' },
    h('div.item-head', flag(other), h('span.name', selling ? `We sell ${nationName(s, other)} ${what}` : `${nationName(s, other)} sells us ${what}`),
      h('span.chip', { class: secret ? 'warn' : '', title: secret ? 'Private: only spies inside either country, spy satellites, and warships that come very close can see its convoys' : t.exposed ? 'It was private, until someone told the world' : 'Public: announced, and its convoys are on every map' }, secret ? 'Private' : t.exposed ? 'Exposed' : 'Public'),
      t.exclusive ? h('span.chip.accent', { title: 'The seller sells this resource to no one else while it lasts' }, 'Exclusive') : null,
      t.pay === 'goods' ? h('span.chip', 'Barter') : null,
      t.pkg ? h('span.chip', { title: 'Part of a package deal: cancelling it cancels the package\'s other deliveries too' }, 'Package') : null),
    h('div.meta', { style: { color: 'var(--ink)' } }, `${goodsText(t.res, t.qty)} ${scheduleText(t)}, ${paymentText(t, money, nationName(s, t.a))}.`),
    h('div.meta', schedule),
    h('div.meta', record),
    t.history?.length ? h('div.deal-history', { 'aria-label': 'Recent deliveries' }, t.history.map((x) => {
      const [mark, kind, label] = HISTORY_MARKS[x.what] ?? ['•', '', x.what];
      return h('span.deal-mark', { class: kind, title: `Week ${x.w}: ${x.back ? 'goods in return ' : ''}${label.toLowerCase()}${x.qty ? `, ${volumeText(x.back ? t.payRes : t.res, x.qty)}` : ''}` }, mark);
    })) : null,
    theirFault ? h('div.warning.warn', { style: { marginTop: '6px' } }, `${nationName(s, other)} ${t.faultWhy?.[other] === 'unpaid' ? 'has not paid its part' : 'fell short on a delivery'} (week ${t.faults[other]}): we can cancel without penalty.`) : null,
    ourFault ? h('div.meta.warn', `We ${t.faultWhy?.[s.me] === 'unpaid' ? 'could not pay our part' : 'fell short'} in week ${t.faults[s.me]}: ${nationName(s, other)} can cancel without penalty for a while.`) : null,
    r ? h('div.meta', `Route: ${r.km.toLocaleString('en')} km ${r.mode === 'land' ? 'overland' : 'by sea'}, about ${r.weeks} week${r.weeks === 1 ? '' : 's'} a voyage, ${r.auto ? 'the shortest way' : `${r.pts.length - 2} checkpoint${r.pts.length === 3 ? '' : 's'} we planned`}${selling ? ` · shipping ${money(r.cost)} a convoy${t.freight ? ` (${money(t.freight)} so far)` : ''}` : ''}`)
      : h('div.meta.warn', 'No open way between us right now: the convoys sail as soon as there is one.'),
    t.done ? null : h('div.actions',
      h('button.btn.small', { class: free ? '' : 'ghost', onclick: () => cancelDeal(ctx, t, free) }, 'Cancel agreement…'),
      selling ? h('button.btn.small', { onclick: () => ctx.planRoute(t.id) }, 'Change the route…') : null,
      r ? h('button.btn.small.ghost', { onclick: () => { ctx.previewRoute({ pts: r.pts, bad: 0 }, true); ctx.hint('The route our convoys sail.', 'info', 5000); setTimeout(() => ctx.previewRoute(null), 6000); } }, 'Show on the map') : null));
}

async function cancelDeal(ctx, t, free) {
  const s = ctx.state;
  const other = t.a === s.me ? t.b : t.a;
  const open = !t.secret || t.exposed;
  const siblings = t.pkg ? s.treaties.filter((x) => x.kind === 'deal' && x.pkg === t.pkg && x !== t && !x.done) : [];
  const text = `${free
    ? `${nationName(s, other)} let the agreement down lately, so we can walk away without penalty. Convoys already on their way still arrive.`
    : `${nationName(s, other)} will resent it (relations fall)${open ? ', and breaking a public agreement costs us some standing' : ''}. Convoys already on their way still arrive.`}${siblings.length ? ` It is part of a package: its other deliveries (${siblings.map((x) => `${RESOURCE_INFO[x.res].name.toLowerCase()} from ${x.a === s.me ? 'us' : nationName(s, x.a)}`).join(', ')}) stop too. Money, weapons, loans and treaties already signed stand.` : ''}`;
  if (await confirmBox(`Cancel our ${RESOURCE_INFO[t.res].name.toLowerCase()} agreement with ${nationName(s, other)}?`, text, { ok: 'Cancel the agreement', danger: !free })) ctx.send({ type: 'dealCancel', id: t.id });
}

function dealText(s, t) {
  if (t.kind === 'deal') return `${dealSentence(t, { seller: t.a, buyer: t.b, name: (id) => nationName(s, id), money })}.`;
  if (t.kind === 'loan') return `${nationName(s, t.b)} repays ${nationName(s, t.a)} ${money(t.payment * 52)} a year`;
  return `${nationName(s, t.a)} pays ${nationName(s, t.b)} reparations of ${money(t.payment * 52)} a year`;
}
